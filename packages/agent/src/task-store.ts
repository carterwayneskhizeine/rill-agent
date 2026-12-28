import { createHash, randomBytes } from "node:crypto";
import {
  closeSync, existsSync, fstatSync, fsyncSync, ftruncateSync, lstatSync, mkdirSync, openSync, readFileSync,
  readdirSync, realpathSync, renameSync, rmdirSync, statSync, unlinkSync, writeFileSync, writeSync,
} from "node:fs";
import { homedir } from "node:os";
import { basename, dirname, join } from "node:path";
import { arr, bool, compile, int, lit, nullable, obj, oneOf, opt, str, union, type Static } from "@earendil-works/pi-schema";

// The saved-task store: one append-only file of records per task, plus the
// state every command derives from those records. This module owns the file
// layout, record validation, locking and the derived view. It never calls a
// model or a tool. See docs/architecture.md "Saved tasks".

export const taskFormatVersion = 1;

const digest = str({ pattern: "^[0-9a-f]{64}$" });
const idText = str({ pattern: "^[0-9a-f]{12}$" });
const requestIdText = "^[!-~]{1,128}$";
const requestIdPattern = new RegExp(requestIdText);
// Limits a task header must respect; `createTask` refuses other input before
// anything is written.
const limits = { goal: 32 * 1024, content: 64 * 1024, command: 1024, file: 16 * 1024 * 1024, expect: 16 };
const sessionText = str({ pattern: "^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$" });
const stamp = str({ pattern: "^\\d{4}-\\d\\d-\\d\\dT\\d\\d:\\d\\d:\\d\\d" });
const owner = obj({ pid: int({ minimum: 1 }), start: str({ minLength: 1 }), boot: str({ minLength: 1 }) });
const checkSpec = obj({
  expect: arr(obj({ path: str({ minLength: 1 }), content: str() }), { maxItems: limits.expect }),
  command: nullable(str({ minLength: 1 })),
});
const checkEntry = union([
  obj({ kind: lit("expect"), path: str(), matches: bool() }),
  obj({ kind: lit("command"), exitCode: nullable(int()), passed: bool() }),
]);
const turnSummary = obj({
  reason: str(), model: str(), modelCalls: int({ minimum: 0 }), toolCalls: int({ minimum: 0 }),
  input: int({ minimum: 0 }), output: int({ minimum: 0 }), cacheRead: int({ minimum: 0 }),
  cacheWrite: int({ minimum: 0 }), total: int({ minimum: 0 }), elapsedMs: int({ minimum: 0 }),
});
const common = { seq: int({ minimum: 1 }), time: stamp };

const recordSchema = union([
  obj({ ...common, type: lit("task"), version: int({ minimum: 0 }), id: idText,
    requestId: str({ pattern: requestIdText }), goal: str({ minLength: 1 }), workspace: nullable(str()),
    cwd: str({ minLength: 1 }), check: nullable(checkSpec) }),
  obj({ ...common, type: lit("started"), attempt: int({ minimum: 1 }), owner }),
  obj({ ...common, type: lit("session"), attempt: int({ minimum: 1 }), session: sessionText }),
  obj({ ...common, type: lit("effect"), attempt: int({ minimum: 1 }), id: str({ minLength: 1 }),
    tool: oneOf(["write", "edit"]), path: str({ minLength: 1 }), temp: str({ minLength: 1 }),
    before: nullable(union([digest, lit("unreadable")])), after: digest, phase: oneOf(["intent", "saved"]) }),
  obj({ ...common, type: lit("call"), attempt: int({ minimum: 1 }), id: str({ minLength: 1 }),
    tool: str({ minLength: 1 }), phase: oneOf(["started", "ended"]),
    status: opt(oneOf(["ok", "error"])), exitCode: opt(int()) }),
  obj({ ...common, type: lit("settled"), attempt: int({ minimum: 1 }), id: str({ minLength: 1 }),
    path: nullable(str()), outcome: oneOf(["applied", "not-applied", "unknown"]), observed: nullable(digest),
    note: str() }),
  obj({ ...common, type: lit("accepted"), attempt: int({ minimum: 1 }), id: str({ minLength: 1 }), by: lit("owner") }),
  obj({ ...common, type: lit("cancel"), attempt: nullable(int({ minimum: 1 })) }),
  obj({ ...common, type: lit("finished"), attempt: int({ minimum: 1 }),
    outcome: oneOf(["passed", "failed", "unverified", "cancelled", "unknown", "interrupted"]), reason: str(),
    check: nullable(arr(checkEntry)), turn: nullable(turnSummary) }),
]);
const validRecord = compile(recordSchema).check;

// One format upgrade: it receives every record of a file in an older format,
// in order, and returns the same number of records in a newer format.
export type TaskUpgrade = (records: TaskRecord[]) => TaskRecord[];

// The registered upgrades, keyed by the format version each one starts from.
// Format 1 is the first format, so none is registered yet.
const upgrades: Record<number, TaskUpgrade> = {};

// Register the upgrade from one older format. The returned function removes
// the registration again.
export function registerTaskUpgrade(from: number, upgrade: TaskUpgrade): () => void {
  if (!Number.isInteger(from) || from < 0 || from >= taskFormatVersion || upgrades[from] !== undefined) {
    throw new Error(`Rill cannot add an upgrade from task file format ${from}.`);
  }
  upgrades[from] = upgrade;
  return () => { delete upgrades[from]; };
}

export type TaskRecord = Static<typeof recordSchema>;
export type Owner = Static<typeof owner>;
export type TaskCheck = Static<typeof checkSpec>;
export type CheckEntry = Static<typeof checkEntry>;
export type TurnSummary = Static<typeof turnSummary>;
export type TaskState =
  | "pending" | "running" | "interrupted" | "unknown" | "complete" | "failed" | "unverified" | "cancelled";
export type AttemptOutcome = "passed" | "failed" | "unverified" | "cancelled" | "unknown" | "interrupted";
export type EffectOutcome = "applied" | "not-applied" | "unknown";

export interface EffectView {
  id: string; tool: "write" | "edit"; path: string; temp: string;
  before: string | null | "unreadable"; after: string; phase: "intent" | "saved";
  outcome?: EffectOutcome; observed?: string | null; note?: string; accepted?: boolean;
}
export interface CallView {
  id: string; tool: string; phase: "started" | "ended";
  status?: "ok" | "error"; exitCode?: number;
  outcome?: EffectOutcome; observed?: string | null; note?: string; accepted?: boolean;
}
export interface AttemptView {
  attempt: number; started: string; owner: Owner; live: boolean; session?: string;
  outcome?: AttemptOutcome; reason?: string; check?: CheckEntry[] | null; turn?: TurnSummary | null;
  effects: EffectView[]; calls: CallView[];
}
export interface TaskView {
  id: string; version: number; requestId: string; goal: string; workspace: string | null; cwd: string;
  check: TaskCheck | null; created: string; updated: string; state: TaskState;
  lastSeq: number; session: string | null; cancelled: boolean; attempts: AttemptView[]; remaining: string[];
}

export class TaskStoreError extends Error {
  kind: "usage" | "refused" | "damaged" | "failed";
  constructor(message: string, kind: TaskStoreError["kind"] = "failed") {
    super(message);
    this.name = "TaskStoreError";
    this.kind = kind;
  }
}

const lockStaleMs = 10_000;
const lockWaitMs = 15_000;

function damaged(line: number, reason: string): TaskStoreError {
  return new TaskStoreError(`Record ${line} is damaged: ${reason}. Inspect the file before retrying.`, "damaged");
}

// A crash between the intent and the rename leaves the temporary file
// behind. It holds the intended content, never user data, and only Rill
// writes such names, so removing one restores the state the record
// describes. The name must match what writeText creates.
export function tempArtifact(path: string): boolean {
  return /^\.rill-[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/.test(basename(path));
}

function taskDirectory(create: boolean): string | undefined {
  const dir = join(homedir(), ".rill", "tasks");
  if (!create && !existsSync(dir)) return undefined;
  // Check the existing parent before mkdir can follow a link into another store.
  let parent = dir;
  while (!existsSync(parent)) parent = dirname(parent);
  if (realpathSync(parent) !== parent) throw new TaskStoreError("Use a task directory without links.", "usage");
  mkdirSync(dir, { recursive: true, mode: 0o700 });
  const info = lstatSync(dir);
  if (!info.isDirectory() || realpathSync(dir) !== dir || info.uid !== process.getuid?.() || info.mode & 0o077) {
    throw new TaskStoreError("Use a private task directory without links and with mode 700.", "usage");
  }
  return dir;
}

function taskFile(id: string, dir: string): string {
  if (!/^[0-9a-f]{12}$/.test(id)) throw new TaskStoreError("Use a task ID from rill task list.", "usage");
  const file = join(dir, id + ".jsonl");
  if (!existsSync(file)) throw new TaskStoreError("Unknown task.", "refused");
  const info = lstatSync(file);
  if (!info.isFile() || info.nlink !== 1 || info.uid !== process.getuid?.() || info.mode & 0o077) {
    throw new TaskStoreError("Use private task files without links and with mode 600.", "damaged");
  }
  return file;
}

// The bytes of one task file, within the size limit.
function readBytes(file: string): Buffer {
  const bytes = readFileSync(file);
  if (bytes.length > limits.file) throw new TaskStoreError("The task file is larger than 16 MiB.", "damaged");
  return bytes;
}

// True when the file does not end on a complete record. A complete record
// ends with a newline, so the check works on bytes: a crash can cut the last
// record inside a multi-byte character, and such a file cannot be decoded.
function tornTail(bytes: Buffer): boolean {
  return bytes.length > 0 && bytes[bytes.length - 1] !== 0x0a;
}

function decode(bytes: Buffer): string {
  try {
    return new TextDecoder("utf-8", { fatal: true }).decode(bytes);
  } catch {
    throw new TaskStoreError("The task file is not valid UTF-8.", "damaged");
  }
}

// ---------------------------------------------------------------- liveness

// The recorded owner is alive only when this is the same boot and the same
// process start time. A reused PID has a different start time. Any other
// read error leaves the owner undecided, and undecided counts as alive so
// nothing takes a live attempt over.
function readStart(pid: number): string {
  const stat = readFileSync(`/proc/${pid}/stat`, "utf8");
  return stat.slice(stat.lastIndexOf(")") + 2).split(" ")[19];
}

function ownerAlive(owner: Owner): boolean {
  try {
    return readStart(owner.pid) === owner.start &&
      readFileSync("/proc/sys/kernel/random/boot_id", "utf8").trim() === owner.boot;
  } catch (error) {
    return (error as { code?: string }).code !== "ENOENT";
  }
}

export function processOwner(): Owner {
  const boot = readFileSync("/proc/sys/kernel/random/boot_id", "utf8").trim();
  return { pid: process.pid, start: readStart(process.pid), boot };
}

// ---------------------------------------------------------------- lock

// Rill's own directory lock for task files. proper-lockfile decides staleness
// from the directory mtime alone, releases by removing whatever directory is
// present, and refreshes its mtime with a timer that can outlive the lock —
// so a process frozen and taken over can remove another process's lock, and
// the orphaned timer then kills the holder with an exception. This lock uses
// the same atomic mkdir, adds an owner file the taker cannot reproduce,
// removes only its own directory, and runs no timers: every critical section
// is short. Recovery can read file evidence under the lock, with the token
// checked again before any write.
export interface LockHandle { dir: string; token: string }

function takeLockDir(dir: string): LockHandle | undefined {
  const token = randomBytes(16).toString("hex");
  try {
    mkdirSync(dir, 0o700);
  } catch (error) {
    if ((error as { code?: string }).code !== "EEXIST") throw error;
    return undefined;
  }
  try {
    writeFileSync(join(dir, "owner"), token, { flag: "wx", mode: 0o600 });
    return { dir, token };
  } catch (error) {
    if ((error as { code?: string }).code === "EEXIST") return undefined;
    throw error;
  }
}

function removeStaleLockDir(dir: string) {
  try {
    const names = readdirSync(dir);
    for (const name of names) unlinkSync(join(dir, name));
  } catch (error) {
    if ((error as { code?: string }).code !== "ENOENT") throw error;
  }
  try {
    rmdirSync(dir);
  } catch (error) {
    if ((error as { code?: string }).code !== "ENOENT") throw error;
  }
}

async function acquireLock(file: string): Promise<LockHandle> {
  const dir = file + ".lock";
  const deadline = Date.now() + lockWaitMs;
  const sleep = (ms: number) => new Promise<void>(resolve => setTimeout(resolve, ms));
  for (;;) {
    const handle = takeLockDir(dir);
    if (handle !== undefined) return handle;
    try {
      const info = lstatSync(dir);
      if (Date.now() - info.mtimeMs > lockStaleMs) {
        removeStaleLockDir(dir);
        continue;
      }
    } catch (error) {
      if ((error as { code?: string }).code === "ENOENT") continue;
      throw error;
    }
    if (Date.now() > deadline) throw new TaskStoreError("Another process holds the task file. Try again.", "refused");
    await sleep(25 + Math.random() * 75);
  }
}

function lockIsOurs(handle: LockHandle): boolean {
  try {
    return readFileSync(join(handle.dir, "owner"), "utf8") === handle.token;
  } catch {
    return false;
  }
}

function releaseLock(handle: LockHandle) {
  if (!lockIsOurs(handle)) return;
  try {
    unlinkSync(join(handle.dir, "owner"));
    rmdirSync(handle.dir);
  } catch (error) {
    if ((error as { code?: string }).code !== "ENOENT") throw error;
  }
}

async function waitOutForeignLock(handle: LockHandle) {
  // Another process owns the lock directory now. Wait for it to go, then take
  // the lock back so the next round reads and decides afresh.
  const deadline = Date.now() + lockWaitMs;
  while (existsSync(handle.dir)) {
    if (Date.now() > deadline) throw new TaskStoreError("Another process holds the task file. Try again.", "refused");
    await new Promise<void>(resolve => setTimeout(resolve, 50));
  }
}

// ---------------------------------------------------------------- records

// Every record is checked for valid JSON and the right record number. The
// record schema is checked after an older format is upgraded, because an
// older format can hold records the current schema does not know. The text
// is complete: the caller has already dealt with a final record that a
// crash cut short.
function parseRecords(text: string, id: string): { records: TaskRecord[]; upgradedFrom: number | null } {
  const parsed: unknown[] = [];
  const lines = text.split("\n");
  // The text ends with a newline, so the last element is always empty.
  lines.pop();
  for (const [index, line] of lines.entries()) {
    let record: unknown;
    try {
      record = JSON.parse(line);
    } catch {
      throw damaged(index + 1, "the line is not valid JSON");
    }
    if (typeof record !== "object" || record === null || (record as { seq?: unknown }).seq !== index + 1) {
      throw damaged(index + 1, "the record number does not match the line");
    }
    parsed.push(record);
  }
  const header = parsed[0] as TaskRecord;
  if (header === undefined || header.type !== "task") throw damaged(1, "the first record is not a task header");
  if (header.id !== id) throw damaged(1, "the task ID does not match the file name");
  const version = header.version;
  if (version === taskFormatVersion) {
    for (const [index, record] of parsed.entries()) {
      if (!validRecord(record)) throw damaged(index + 1, "the record has an unknown type or an invalid field");
    }
    return { records: parsed as TaskRecord[], upgradedFrom: null };
  }
  if (typeof version !== "number" || !Number.isInteger(version) || version < 0) {
    throw damaged(1, "the header has an invalid format version");
  }
  if (version > taskFormatVersion) {
    throw new TaskStoreError(`The task file uses format ${version}, which this Rill cannot read.`, "refused");
  }
  // Reading upgrades in memory and leaves the file as it is; the next writer
  // rewrites it in the current format.
  const upgraded = upgradeRecords(parsed as TaskRecord[], version, id);
  return { records: upgraded, upgradedFrom: version };
}

// Run the registered upgrades, one format at a time, and check the result
// as a whole. Any failure refuses the file; nothing has been changed.
function upgradeRecords(records: TaskRecord[], from: number, id: string): TaskRecord[] {
  let current: TaskRecord[] = records;
  try {
    for (let version = from; version < taskFormatVersion;) {
      if (upgrades[version] === undefined) {
        throw new TaskStoreError(`This Rill cannot upgrade task file format ${version}. Nothing was changed.`, "refused");
      }
      current = upgrades[version](current);
      if (!Array.isArray(current)) throw new Error("the upgrade returned no records");
      const next = (current[0] as { version?: unknown } | undefined)?.version;
      if (typeof next !== "number" || !Number.isInteger(next) || next <= version || next > taskFormatVersion) {
        throw new Error(`the upgrade from format ${version} did not reach a newer format`);
      }
      version = next;
    }
  } catch (error) {
    if (error instanceof TaskStoreError) throw error;
    throw new TaskStoreError(
      `Upgrading the task file failed: ${error instanceof Error ? error.message : "unknown error"}. Nothing was changed.`,
      "damaged");
  }
  const upgradedHeader = current[0];
  if (upgradedHeader === undefined || upgradedHeader.type !== "task" || upgradedHeader.id !== id ||
      current.length !== records.length || !current.every((record, index) => record.seq === index + 1 && validRecord(record))) {
    throw new TaskStoreError("Upgrading the task file failed: the result is not a valid current-format file. Nothing was changed.",
      "damaged");
  }
  return current;
}

const outcomeState: Record<AttemptOutcome, TaskState> = {
  passed: "complete", failed: "failed", unverified: "unverified", cancelled: "cancelled", unknown: "unknown",
  interrupted: "interrupted",
};

export function quotePath(path: string): string {
  // Paths come from the model. Everywhere a path reaches a prompt or a
  // printed reason it is quoted data, never prose.
  return JSON.stringify(path);
}

// Fold the records into the view every command uses. Cross-record rules are
// enforced here: attempt numbers grow by one, records name an attempt that
// started, an id is settled or accepted once, an attempt has one `started`
// and at most one `finished`. A violation means two processes wrote at once
// or the file was edited by hand; refuse it loudly.

function foldRecords(records: TaskRecord[]): TaskView {
  const header = records[0];
  if (header.type !== "task") throw damaged(1, "the first record is not a task header");
  const attempts: AttemptView[] = [];
  let cancelled = false;
  const attemptOf = (record: TaskRecord & { attempt: number }, line: number): AttemptView => {
    const attempt = attempts[record.attempt - 1];
    if (attempt === undefined || attempt.attempt !== record.attempt) throw damaged(line, "no such attempt");
    return attempt;
  };
  const entryOf = (attempt: AttemptView, id: string, line: number): EffectView | CallView => {
    const entry = attempt.effects.find(effect => effect.id === id) ??
      attempt.calls.find(call => call.id === id);
    if (entry === undefined) throw damaged(line, "no such call");
    return entry;
  };
  for (const [index, record] of records.entries()) {
    const line = index + 1;
    switch (record.type) {
      case "task": break;
      case "started": {
        if (record.attempt !== attempts.length + 1) throw damaged(line, "the attempt number does not grow by one");
        attempts.push({ attempt: record.attempt, started: record.time, owner: record.owner,
          live: ownerAlive(record.owner), effects: [], calls: [] });
        break;
      }
      case "session": {
        const attempt = attemptOf(record, line);
        if (attempt.session !== undefined) throw damaged(line, "the attempt has two session records");
        attempt.session = record.session;
        break;
      }
      case "effect": {
        const attempt = attemptOf(record, line);
        const existing = attempt.effects.find(effect => effect.id === record.id);
        if (record.phase === "intent") {
          if (existing !== undefined) throw damaged(line, "the same effect record appears twice");
          attempt.effects.push({ id: record.id, tool: record.tool, path: record.path, temp: record.temp,
            before: record.before, after: record.after, phase: "intent" });
        } else {
          if (existing === undefined) throw damaged(line, "the saved record has no intent");
          if (existing.phase === "saved") throw damaged(line, "the saved record appears twice");
          existing.phase = "saved";
          // A write that reached `saved` is applied: the tool verified the
          // written bytes before recording it.
          existing.outcome ??= "applied";
          existing.note ??= "The write was verified by reading the file back.";
        }
        break;
      }
      case "call": {
        const attempt = attemptOf(record, line);
        const mcp = record.tool.startsWith("mcp__");
        const call = attempt.calls.find(item => item.id === record.id);
        if (record.phase === "started") {
          if (call !== undefined || !mcp) throw damaged(line, "the call started twice or is not an MCP call");
          attempt.calls.push({ id: record.id, tool: record.tool, phase: "started" });
        } else if (call === undefined) {
          if (mcp) throw damaged(line, "the call ended before it started");
          attempt.calls.push({ id: record.id, tool: record.tool, phase: "ended", status: record.status,
            exitCode: record.exitCode });
        } else if (call.phase === "ended") {
          throw damaged(line, "the call ended twice");
        } else {
          call.phase = "ended";
          call.status = record.status;
          call.exitCode = record.exitCode;
        }
        break;
      }
      case "settled": {
        const entry = entryOf(attemptOf(record, line), record.id, line);
        if (entry.outcome !== undefined && entry.outcome !== "unknown") {
          throw damaged(line, "the call was settled twice");
        }
        // A later settlement may upgrade an unknown one — new evidence settles
        // what an earlier process could not verify — but a settled outcome is
        // never downgraded back to unknown.
        if (entry.outcome === "unknown" && record.outcome === "unknown") {
          throw damaged(line, "the call was settled twice");
        }
        entry.outcome = record.outcome;
        entry.observed = record.observed;
        entry.note = record.note;
        break;
      }
      case "accepted": {
        const entry = entryOf(attemptOf(record, line), record.id, line);
        if (entry.accepted === true) throw damaged(line, "the call was accepted twice");
        entry.accepted = true;
        break;
      }
      case "cancel": {
        if (cancelled) throw damaged(line, "the task was cancelled twice");
        cancelled = true;
        break;
      }
      case "finished": {
        const attempt = attemptOf(record, line);
        if (attempt.outcome !== undefined) throw damaged(line, "the attempt has two outcome records");
        attempt.outcome = record.outcome;
        attempt.reason = record.reason;
        attempt.check = record.check === null ? null : [...record.check];
        attempt.turn = record.turn === null ? null : { ...record.turn };
        break;
      }
    }
  }
  const latest = attempts.at(-1);
  const unfinished = latest !== undefined && latest.outcome === undefined;
  let state: TaskState;
  if (cancelled && !attempts.some(a => a.outcome === undefined && a.live)) state = "cancelled";
  else if (unfinished && latest.live) state = "running";
  else if (unfinished) state = "interrupted";
  else if (attempts.some(a => [...a.effects, ...a.calls].some(e => e.outcome === "unknown" && !e.accepted))) state = "unknown";
  else state = latest === undefined ? "pending" : outcomeState[latest.outcome!];
  const remaining: string[] = [];
  if (latest !== undefined) {
    for (const effect of latest.effects) {
      if (effect.phase === "intent" && (effect.outcome === undefined || effect.outcome !== "applied" && !effect.accepted)) {
        if (effect.outcome === "unknown" && !effect.accepted) {
          remaining.push(`The ${effect.tool} on ${quotePath(effect.path)} could not be verified.`);
        } else if (effect.outcome === undefined) {
          remaining.push(`The ${effect.tool} on ${quotePath(effect.path)} was interrupted before its result was recorded.`);
        }
      }
    }
    for (const call of latest.calls) {
      if (call.tool.startsWith("mcp__")) {
        if (call.phase === "started") {
          remaining.push(`The MCP call ${quotePath(call.tool)} was interrupted before its result was recorded.`);
        } else if (call.outcome === "unknown" && !call.accepted) {
          remaining.push(`The MCP call ${quotePath(call.tool)} could not be verified.`);
        }
      }
    }
    for (const entry of latest.check ?? []) {
      if (entry.kind === "expect" && !entry.matches) {
        remaining.push(`The file ${quotePath(entry.path)} does not contain the expected content.`);
      }
      if (entry.kind === "command" && !entry.passed) {
        remaining.push(`The check command exited with status ${entry.exitCode === null ? "unknown" : entry.exitCode}.`);
      }
    }
    if (latest.outcome === "unverified" && !remaining.length) {
      remaining.push("No check is defined for this task, so the result was not verified.");
    }
  }
  return {
    id: header.id, version: header.version, requestId: header.requestId, goal: header.goal,
    workspace: header.workspace, cwd: header.cwd,
    check: header.check === null ? null : { expect: header.check.expect.map(e => ({ ...e })), command: header.check.command },
    created: header.time, updated: records.at(-1)!.time, state, lastSeq: records.length,
    session: attempts.at(-1)?.session ?? null, cancelled, attempts,
    remaining: remaining.length ? remaining : [],
  };
}

// ---------------------------------------------------------------- reading

// Reading never writes. A final record without its newline can be a writer
// part-way through an append, so the file is read again for up to 200 ms.
// Still incomplete afterwards means a crash cut the record short: the file
// is reported as damaged, so nothing silently ignores the loss. The next
// writer keeps the incomplete bytes beside the file and then removes them.
function readView(file: string, id: string): TaskView {
  let bytes = readBytes(file);
  if (!tornTail(bytes)) return foldRecords(parseRecords(decode(bytes), id).records);
  const deadline = Date.now() + 200;
  for (;;) {
    sleepSync(40);
    bytes = readBytes(file);
    if (!tornTail(bytes)) return foldRecords(parseRecords(decode(bytes), id).records);
    if (Date.now() >= deadline) {
      throw new TaskStoreError(
        `The task file's last record is incomplete. Inspect ${file} before retrying; the records before it are intact.`,
        "damaged");
    }
  }
}

function sleepSync(ms: number) {
  const shared = new SharedArrayBuffer(4);
  Atomics.wait(new Int32Array(shared), 0, 0, ms);
}

// Reading never writes.
export function readTask(id: string): TaskView {
  const dir = taskDirectory(false);
  if (dir === undefined) throw new TaskStoreError("Unknown task.", "refused");
  return readView(taskFile(id, dir), id);
}

export interface TaskListing {
  id: string | null; state: TaskState | "damaged"; reason?: string;
  created?: string; updated?: string; attempts?: number; goal?: string; file?: string;
}

export function listTasks(): TaskListing[] {
  const dir = taskDirectory(false);
  if (dir === undefined) return [];
  const listings: TaskListing[] = [];
  for (const name of readdirSync(dir).sort()) {
    if (!/^[0-9a-f]{12}\.jsonl$/.test(name)) continue;
    const id = name.slice(0, 12);
    try {
      const view = readView(join(dir, name), id);
      listings.push({
        id, state: view.state, created: view.created, updated: view.updated,
        attempts: view.attempts.length, goal: view.goal.split("\n")[0].slice(0, 160),
      });
    } catch (error) {
      listings.push({
        id, state: "damaged", file: join(dir, name),
        reason: error instanceof Error ? error.message : "Cannot read the task file.",
      });
    }
  }
  return listings.sort((a, b) => (a.created ?? "") < (b.created ?? "") ? 1 : -1);
}

// ---------------------------------------------------------------- updates

// A final record that a crash cut short cannot be read or completed. Before
// it is removed, its bytes are copied beside the file, so nothing a process
// wrote is lost. A file with no complete record is left as it is.
function removeIncompleteTail(file: string, bytes: Buffer): Buffer {
  const end = bytes.lastIndexOf(0x0a) + 1;
  if (end === 0) {
    throw new TaskStoreError(`The task file has no complete record. Nothing was changed. Inspect ${file}.`, "damaged");
  }
  const kept = file + ".torn-" + randomBytes(4).toString("hex");
  const copy = openSync(kept, "wx", 0o600);
  try {
    writeBytes(copy, bytes.subarray(end));
    fsyncSync(copy);
  } finally {
    closeSync(copy);
  }
  syncDirectory(dirname(file));
  const fd = openSync(file, "r+");
  try {
    ftruncateSync(fd, end);
    fsyncSync(fd);
  } finally {
    closeSync(fd);
  }
  return bytes.subarray(0, end);
}

// Omit does not distribute over the record union; this keeps each plan's
// exact variant.
type DistriOmit<T, K extends keyof never> = T extends unknown ? Omit<T, K> : never;
export type TaskRecordPlan = DistriOmit<TaskRecord, "seq" | "time">;

export interface TaskUpdate<T> {
  records?: TaskRecordPlan[];
  value: T;
  beforeAppend?: () => void;
}

// Decide may read evidence but must leave writes to the commit step. If the
// lock was taken over, discard the plan and decide again on a fresh read.
// BeforeAppend runs synchronously with the validated records and lock, so a
// failed session repair can stop the append that depends on it.
export async function updateTask<T>(id: string,
    decide: (view: TaskView) => TaskUpdate<T> | Promise<TaskUpdate<T>>): Promise<T> {
  const file = taskFile(id, taskDirectory(true)!);
  const handle = await acquireLock(file);
  try {
    for (let round = 0; ; round++) {
      let bytes = readBytes(file);
      if (tornTail(bytes)) bytes = removeIncompleteTail(file, bytes);
      const parsed = parseRecords(decode(bytes), id);
      const { records } = parsed;
      const view = foldRecords(records);
      const decision = decide(view);
      const plan = decision instanceof Promise ? await decision : decision;
      if (plan.records !== undefined && plan.records.length > 0) {
        // Stamp and validate before anything is written: a record the fold
        // would refuse must never reach the file.
        const time = new Date().toISOString();
        const stamped = plan.records.map((record, index) =>
          ({ ...record, seq: view.lastSeq + 1 + index, time } as TaskRecord));
        for (const record of stamped) {
          if (!validRecord(record)) {
            throw new TaskStoreError("Rill tried to append an invalid task record. Nothing was written.", "failed");
          }
        }
        foldRecords([...records, ...stamped]);
        if (!lockIsOurs(handle)) {
          if (round >= 4) throw new TaskStoreError("Rill lost the task file lock. Try again.", "failed");
          await waitOutForeignLock(handle);
          await acquireLockAgain(handle, file);
          continue;
        }
        if (parsed.upgradedFrom !== null) upgradeFile(file, dirname(file), bytes, records, parsed.upgradedFrom);
        if (plan.beforeAppend !== undefined) {
          plan.beforeAppend();
          if (!lockIsOurs(handle)) throw new TaskStoreError("Rill lost the task file lock. Try again.", "failed");
        }
        appendRecords(file, stamped);
      }
      return plan.value;
    }
  } finally {
    releaseLock(handle);
  }
}

async function acquireLockAgain(handle: LockHandle, file: string) {
  const fresh = await acquireLock(file);
  handle.dir = fresh.dir;
  handle.token = fresh.token;
}

function appendRecords(file: string, records: TaskRecord[]) {
  const fd = openSync(file, "a");
  try {
    const buffer = Buffer.from(records.map(record => JSON.stringify(record) + "\n").join(""));
    for (let written = 0; written < buffer.length;) {
      written += writeSync(fd, buffer, written, buffer.length - written);
    }
    fsyncSync(fd);
  } finally {
    closeSync(fd);
  }
}

function syncDirectory(dir: string) {
  const fd = openSync(dir, "r");
  try { fsyncSync(fd); } finally { closeSync(fd); }
}

// Rewrite an older file in the current format. The original bytes are copied
// to a backup first; an existing backup with other content stops the
// upgrade. A crash after the rename leaves the upgraded file, so a later
// retry finds nothing left to do and keeps the backup.
function upgradeFile(file: string, dir: string, original: Buffer, records: TaskRecord[], from: number) {
  const backup = file + ".v" + from;
  if (existsSync(backup)) {
    if (!readFileSync(backup).equals(original)) {
      throw new TaskStoreError(`The backup ${backup} holds other content. Nothing was changed.`, "refused");
    }
  } else {
    const fd = openSync(backup, "wx", 0o600);
    try {
      writeBytes(fd, original);
      fsyncSync(fd);
    } finally {
      closeSync(fd);
    }
    syncDirectory(dir);
  }
  const temp = file + ".upgrade-" + randomBytes(6).toString("hex");
  const out = openSync(temp, "wx", 0o600);
  try {
    writeBytes(out, Buffer.from(records.map(record => JSON.stringify(record) + "\n").join("")));
    fsyncSync(out);
  } finally {
    closeSync(out);
  }
  renameSync(temp, file);
  syncDirectory(dir);
}

function writeBytes(fd: number, buffer: Buffer) {
  for (let written = 0; written < buffer.length;) {
    written += writeSync(fd, buffer, written, buffer.length - written);
  }
}

// ---------------------------------------------------------------- create

export interface NewTask {
  requestId?: string;
  goal: string;
  workspace: string | null;
  cwd: string;
  check: TaskCheck | null;
}

// The submission identifier. The caller may pass --request-id; without one
// the identifier is derived from the task content, so repeating the same
// create command returns the same task instead of a duplicate. A task
// without a workspace is created for one directory, so that directory is
// part of the content: the same goal in another directory is another task.
function requestIdOf(input: NewTask): string {
  if (input.requestId !== undefined) return input.requestId;
  const hash = createHash("sha256");
  hash.update(JSON.stringify({ goal: input.goal, workspace: input.workspace,
    directory: input.workspace ?? input.cwd, check: input.check }));
  return "auto-" + hash.digest("hex").slice(0, 32);
}

function checkRelativePath(path: string) {
  const parts = path.split("/");
  const leaf = parts.at(-1);
  if (!path.isWellFormed() || path.startsWith("/") || path.startsWith("file://") || path.startsWith("~/") ||
      path === "~" || path.includes("\0") || leaf === undefined || leaf === "" || leaf === "." || leaf === ".." ||
      parts.includes("..")) {
    throw new TaskStoreError("Use a file path relative to the workspace without '..'.", "usage");
  }
}

// Create a task, or return the task that already holds this request ID. The
// same content resubmitted returns the same task; the same request ID with
// other content is refused without writing anything.
export async function createTask(input: NewTask): Promise<{ id: string; created: boolean }> {
  const { goal, workspace, cwd, check } = input;
  if (!goal.trim()) throw new TaskStoreError("Pass a goal that is not empty.", "usage");
  if (Buffer.byteLength(goal) > limits.goal) throw new TaskStoreError("The goal is longer than 32 KiB.", "usage");
  if (input.requestId !== undefined && !requestIdPattern.test(input.requestId)) {
    throw new TaskStoreError("Use a request ID of 1 to 128 printable ASCII characters without spaces.", "usage");
  }
  if (check !== null) {
    if (check.expect.some(item => Buffer.byteLength(item.content) > limits.content)) {
      throw new TaskStoreError("One expected content is longer than 64 KiB.", "usage");
    }
    if (check.command !== null && check.command.length > limits.command) {
      throw new TaskStoreError("The check command is longer than 1,024 characters.", "usage");
    }
    if (check.expect.length > limits.expect) {
      throw new TaskStoreError("A task can check at most 16 files.", "usage");
    }
    if (check.command !== null && !check.command.trim()) {
      throw new TaskStoreError("Use a check command that is not empty.", "usage");
    }
    for (const item of check.expect) checkRelativePath(item.path);
  }
  const requestId = requestIdOf(input);
  const dir = taskDirectory(true)!;
  // The create lock sits beside the tasks directory, not inside it: a listing
  // of tasks must never present lock directories, and an upgrade or a future
  // sweeper must never have to skip them.
  const handle = await acquireLock(join(homedir(), ".rill", "tasks.lock"));
  try {
    for (;;) {
      const existing = scanForRequestId(dir, requestId, goal, workspace, cwd, check);
      if (existing !== null && "id" in existing) return { id: existing.id, created: false };
      if (existing !== null) throw new TaskStoreError(existing.refusal, "refused");
      if (!lockIsOurs(handle)) {
        await waitOutForeignLock(handle);
        await acquireLockAgain(handle, join(homedir(), ".rill", "tasks.lock"));
        continue;
      }
      const id = randomBytes(6).toString("hex");
      const file = join(dir, id + ".jsonl");
      const header: TaskRecord = {
        type: "task", version: taskFormatVersion, id, requestId, goal, workspace, cwd,
        check: check === null ? null : { expect: check.expect.map(e => ({ ...e })), command: check.command },
        seq: 1, time: new Date().toISOString(),
      };
      // The header is checked before anything is written: a file that fails
      // its own validation could never be read again.
      if (!validRecord(header)) {
        throw new TaskStoreError("Rill cannot save this task: one of its fields is invalid. Nothing was written.", "usage");
      }
      // The header is written through a synchronized temporary file and one
      // rename, so a task either exists complete or not at all.
      const temp = file + ".create-" + randomBytes(6).toString("hex");
      const fd = openSync(temp, "wx", 0o600);
      try {
        writeBytes(fd, Buffer.from(JSON.stringify(header) + "\n"));
        fsyncSync(fd);
      } finally {
        closeSync(fd);
      }
      if (!lockIsOurs(handle)) { unlinkSync(temp); continue; }
      renameSync(temp, file);
      syncDirectory(dir);
      return { id, created: true };
    }
  } finally {
    releaseLock(handle);
  }
}

// One scan under the create lock: the ID of the task that holds this request
// ID with the same content, a refusal when the content differs or a file
// blocks the scan, or nothing when the request ID is free.
type RequestIdScan = { id: string } | { refusal: string } | null;
function scanForRequestId(dir: string, requestId: string, goal: string, workspace: string | null, cwd: string,
    check: TaskCheck | null): RequestIdScan {
  const sameGoal = (view: { goal: string; workspace: string | null; check: TaskCheck | null }) =>
    view.goal === goal && view.workspace === workspace && JSON.stringify(view.check) === JSON.stringify(check);
  const sameContent = (view: { goal: string; workspace: string | null; cwd: string; check: TaskCheck | null }) =>
    sameGoal(view) && (workspace !== null || view.cwd === cwd);
  for (const name of readdirSync(dir).sort()) {
    if (!/^[0-9a-f]{12}\.jsonl$/.test(name)) continue;
    const file = join(dir, name);
    let header: TaskRecord;
    try {
      // Only the header is needed, so an incomplete final record of another
      // task does not block this scan.
      const end = readBytes(file).indexOf(0x0a);
      if (end === -1) throw new Error("incomplete");
      header = JSON.parse(decode(readBytes(file).subarray(0, end))) as TaskRecord;
    } catch {
      return { refusal: `An existing task file could not be read while checking the request ID. Inspect ${file} first.` };
    }
    if (header.type !== "task" || header.requestId !== requestId) continue;
    const view = readView(file, name.slice(0, 12));
    if (sameContent(view)) return { id: view.id };
    // Only the directory differs: the task cannot be run from this one, so
    // returning it would hand back a task every later command refuses.
    const otherDirectory = workspace === null && sameGoal(view);
    return { refusal: otherDirectory
      ? `The request ID ${requestId} is already used by task ${view.id}, which was created for the directory ${view.cwd}. A task without a workspace belongs to one directory; pass another --request-id for ${cwd}.`
      : `The request ID ${requestId} is already used by task ${view.id} with other content.` };
  }
  return null;
}
