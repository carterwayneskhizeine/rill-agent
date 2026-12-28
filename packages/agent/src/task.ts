import { createHash } from "node:crypto";
import { realpathSync } from "node:fs";
import type { FileHandle } from "node:fs/promises";
import { unlink } from "node:fs/promises";
import { readMcpConfig } from "./mcp.ts";
import { withFile, readFile, type WriteHooks } from "../../tools/src/workspace.ts";
import { piAdapter } from "../../ai/src/pi-model.ts";
import { prepareWorkspace, executeTurn, type TurnReport, type TurnEvent, type TurnWorkspace } from "./execute.ts";
import { isBatchRefusal } from "./turn.ts";
import { readTask, updateTask, createTask, listTasks, processOwner, quotePath, tempArtifact,
  TaskStoreError, type TaskRecordPlan, type TaskView, type AttemptView, type CheckEntry, type TaskCheck,
  type TaskRecord, type TaskListing, type EffectOutcome } from "./task-store.ts";

// The task runner: one attempt of a saved task through the existing harness
// (`prepareWorkspace`, `executeTurn`, the same tools and grants as
// `rill model`). The store (task-store.ts) owns the records; this module
// owns claiming, the journal hooks around tool calls, recovery, the check
// and the prompts. Grants come from this invocation's command line only;
// the task record is never read as a permission, and the linked session's
// saved model is not inherited.

export { createTask, listTasks, readTask, type TaskView, type TaskListing };

export interface TaskGrants {
  // `run` starts a task that has not started; `resume` continues the others.
  command: "run" | "resume";
  workspace: string | null;
  write: boolean;
  commands: readonly string[];
  model?: string;
  thinking?: string;
  mcpConfig?: string;
  trustProject?: boolean;
  acceptUnknown?: boolean;
}

export interface TaskRunOutcome {
  state: TaskView["state"];
  outcome: "passed" | "failed" | "unverified" | "cancelled" | "unknown" | "interrupted";
  reason: string;
  check: CheckEntry[] | null;
  turn: ReturnType<typeof turnSummary> | null;
  session: string | null;
  attempt: number;
  exitCode: number;
}

// `rill task run ID` and `rill task resume ID [grants] [--accept-unknown]`.
// The refusal messages are plain sentences a person can act on.
export async function runTask(id: string, grants: TaskGrants, emit: (event: TurnEvent) => void): Promise<TaskRunOutcome> {
  const controller = new AbortController();
  let cancelled = false;
  const onSigint = () => { cancelled = true; controller.abort(); };
  process.on("SIGINT", onSigint);
  try {
    return await runTaskInner(id, grants, emit, controller, () => cancelled);
  } finally {
    process.off("SIGINT", onSigint);
  }
}

async function runTaskInner(id: string, grants: TaskGrants, emit: (event: TurnEvent) => void,
    controller: AbortController, cancelledNow: () => boolean): Promise<TaskRunOutcome> {
  const view = readTask(id);
  // Grants are validated before anything is written. A task with a workspace
  // needs the same directory again; a task with a check command needs that
  // exact command granted again. The stored workspace is the resolved path,
  // so the flag is resolved the same way before comparing.
  if (view.workspace !== null) {
    if (grants.workspace === null) {
      throw refuse("The task has a workspace; pass --workspace again to run it.");
    }
    let resolved: string;
    try {
      resolved = realpathSync(grants.workspace);
    } catch {
      throw refuse("Cannot open the workspace directory. Use an existing Linux directory.");
    }
    if (resolved !== view.workspace) {
      throw refuse("The workspace must resolve to the same directory the task was created with.");
    }
  } else if (grants.workspace !== null) {
    let resolved: string;
    try {
      resolved = realpathSync(grants.workspace);
    } catch {
      throw refuse("Cannot open the workspace directory. Use an existing Linux directory.");
    }
    if (resolved !== view.cwd) {
      throw refuse(`The task was created without a workspace. Pass --workspace ${view.cwd} to grant file access, or leave the flag out.`);
    }
  }
  if (view.check?.command != null && !grants.commands.includes(view.check.command)) {
    throw refuse(`This task's check runs ${JSON.stringify(view.check.command)}; grant it again with --allow-bash.`);
  }
  switch (view.state) {
    case "pending":
      if (grants.command === "resume") throw refuse(`The task has not started. Use rill task run ${id} to start it.`);
      return startAttempt(id, grants, view, emit, controller, cancelledNow);
    case "running":
      throw refuse("The task is running in another process.");
    case "complete":
    case "cancelled":
      throw refuse(`The task is ${view.state}. Use rill task show ${id} to inspect it.`);
    case "interrupted":
    case "unknown":
    case "failed":
    case "unverified":
      if (grants.command === "run") throw refuse(`The task is ${view.state}. Use rill task resume ${id} to continue it.`);
      return recoverAndRun(id, grants, view, emit, controller, cancelledNow);
  }
}

function refuse(message: string): TaskStoreError {
  return new TaskStoreError(message, "refused");
}

// ---------------------------------------------------------------- attempt runner

// Claim a pending task and run attempt 1.
async function startAttempt(id: string, grants: TaskGrants, view: TaskView, emit: (event: TurnEvent) => void,
    controller: AbortController, cancelledNow: () => boolean): Promise<TaskRunOutcome> {
  const owner = processOwner();
  interface Claim { claimed: boolean; why?: string }
  const claim = await updateTask<Claim>(id, current => current.state === "pending"
    ? { records: [{ type: "started", attempt: 1, owner }], value: { claimed: true } }
    : { records: [], value: { claimed: false, why: `The task is ${current.state}.` } });
  if (!claim.claimed) throw refuse(claim.why!);
  return runAttempt(id, 1, grants, firstPrompt(readTask(id)), { id: undefined }, emit, controller, cancelledNow);
}

// Verify the earlier attempt's effects, then report the recovered result or
// claim the next attempt.
async function recoverAndRun(id: string, grants: TaskGrants, view: TaskView, emit: (event: TurnEvent) => void,
    controller: AbortController, cancelledNow: () => boolean): Promise<TaskRunOutcome> {
  const latest = view.attempts.at(-1)!;
  const location = { cwd: view.cwd, workspace: view.workspace ?? undefined };
  const { withSessionRepair, hasSessionFile } = await import("./session.ts");
  const checkCurrent = (current: TaskView) => {
    if (current.cancelled) throw refuse("The task was cancelled while Rill was recovering it.");
    if (cancelledNow()) throw refuse("Recovery was interrupted. Use rill task resume to try again.");
    if (current.lastSeq !== view.lastSeq || current.state === "running") {
      throw refuse("The task changed while Rill was checking the earlier attempt. Inspect rill task show.");
    }
  };
  const workspace = view.workspace ?? grants.workspace ?? view.cwd;
  const requireCurrent = () => checkCurrent(readTask(id));
  const settled = await withSessionRepair(latest.session, location, requireCurrent, async repair => {
    requireCurrent();
    const access = await prepareWorkspace(workspace, false, []);
    try {
      // Wait for the session lock, clean up and run the granted command
      // before taking the task lock and reading the final file evidence.
      await removeTempArtifacts(access.root, latest);
      const command = await runCheckCommand(view, access.root, commandGranted(view, grants));
      return await updateTask(id, async fresh => {
        checkCurrent(fresh);
        const observe = recoveryFileReader(access.root);
        const observations = await observeEffects(observe, latest);
        const entries = await checkFiles(fresh, observe);
        if (command !== undefined) entries.push(command);
        const check = checkOutcome(fresh, entries);
        const plan = settleRecovery(latest, observations, check, grants.acceptUnknown === true);
        return {
          ...plan,
          beforeAppend: () => {
            checkCurrent(fresh);
            repair(recoveryResults(observations, latest));
          },
        };
      });
    } finally {
      await access.root.close();
    }
  });
  if (settled.outcome === "passed") {
    return {
      state: "complete", outcome: "passed", reason: settled.reason,
      check: settled.check.entries, turn: null, session: latest.session ?? null,
      attempt: latest.attempt, exitCode: 0,
    };
  }
  if (!settled.startNext) {
    return {
      state: "unknown", outcome: "unknown", reason: settled.reason,
      check: settled.check.entries, turn: null, session: latest.session ?? null,
      attempt: latest.attempt, exitCode: 1,
    };
  }
  const fresh = readTask(id);
  // The prompt describes the attempts before the one just claimed.
  const prompt = continuationPrompt(fresh, fresh.attempts.filter(attempt => attempt.attempt <= latest.attempt));
  // A process that exited before the session's first entry left an ID
  // without a file. The next attempt starts a new session in that case.
  const continued = latest.session !== undefined && hasSessionFile(latest.session, location)
    ? latest.session : undefined;
  return runAttempt(id, latest.attempt + 1, grants, prompt, { id: continued }, emit, controller, cancelledNow);
}

function settleRecovery(latest: AttemptView, observations: Observation[], check: CheckOutcome, acceptUnknown: boolean) {
  const open = latest.outcome === undefined;
  const records: TaskPlan[] = [];
  const unknowns: string[] = [];
  for (const item of observations) {
    const entry = latest.effects.find(effect => effect.id === item.id) ??
      latest.calls.find(call => call.id === item.id);
    // Append the settlement when none exists, or when new evidence
    // upgrades an earlier unknown. Re-appending the same unknown would
    // damage the record.
    if (entry === undefined || entry.outcome === undefined ||
        entry.outcome === "unknown" && item.outcome !== "unknown") {
      records.push(settledRecord(latest.attempt, item));
    }
    if (item.outcome === "unknown") {
      if (acceptUnknown) {
        if (!entry?.accepted) records.push({ type: "accepted", attempt: latest.attempt, id: item.id, by: "owner" });
      } else {
        unknowns.push(item.path === null ? item.description : item.description + " " + item.note);
      }
    }
  }
  let outcome: TaskRunOutcome["outcome"];
  let reason: string;
  let startNext = false;
  if (unknowns.length) {
    outcome = "unknown";
    reason = unknowns.join(" ");
  } else if (open) {
    if (check.entries !== null && check.passed) {
      outcome = "passed";
      reason = "verified after the process exited";
    } else {
      outcome = "interrupted";
      reason = check.entries === null
        ? "The attempt was interrupted and has no check that can verify its files."
        : "The attempt was interrupted and its check did not pass.";
      startNext = true;
    }
  } else {
    // A finished attempt (failed, unverified or unknown): its own outcome
    // stands; the settlements above are the only new records. An attempt
    // that ended unknown continues only with --accept-unknown, so no
    // attempt is claimed that this command will not run.
    outcome = latest.outcome ?? "interrupted";
    reason = latest.reason ?? "";
    startNext = outcome !== "unknown" || acceptUnknown;
  }
  if (startNext) records.push({ type: "started", attempt: latest.attempt + 1, owner: processOwner() });
  // The finished record for the old attempt, unless it has one already.
  if (open) {
    records.push({ type: "finished", attempt: latest.attempt, outcome, reason,
      check: check.entries, turn: latest.turn ?? null });
  }
  return { records, value: { outcome, reason, startNext, check } };
}

// ---------------------------------------------------------------- observations

interface Observation {
  id: string;
  outcome: EffectOutcome;
  observed: string | null;
  note: string;
  path: string | null;
  description: string; // Plain sentence for reasons and prompts.
}

// Re-check every effect of the old attempt whose settlement is missing or
// was unknown: the file may now hold the intended bytes, and new evidence
// settles what an earlier process could not verify. An effect settled
// `applied` or `not-applied` stands. An MCP call that started and never
// ended can never be re-checked: it stays unknown.
async function observeEffects(observe: FileReader, attempt: AttemptView): Promise<Observation[]> {
  const out: Observation[] = [];
  for (const effect of attempt.effects) {
    if (effect.phase === "saved") continue;
    if (effect.outcome === "applied" || effect.outcome === "not-applied") continue;
    const observed = await observe(effect.path);
    const verdict = classify(effect.before, effect.after, observed);
    out.push({ id: effect.id, path: effect.path, ...verdict,
      description: describeEffect(effect.tool, effect.path, verdict.outcome) });
  }
  for (const call of attempt.calls) {
    // An MCP call has a settled outcome once it returned a result and was
    // recorded as ok or an error. A call that started and never ended, and a
    // call settled unknown (it returned no result), can never be checked.
    if (!call.tool.startsWith("mcp__")) continue;
    if (call.outcome === "applied" || call.outcome === "not-applied") continue;
    if (call.phase === "ended" && call.outcome === undefined) continue;
    out.push({ id: call.id, path: null, outcome: "unknown", observed: null, note: call.outcome === "unknown"
      ? mcpUnknownNote
      : "The process exited before this call's result was recorded. Rill cannot ask the MCP server what happened.",
      description: `The MCP call ${quotePath(call.tool)} could not be verified.` });
  }
  return out;
}

function describeEffect(tool: string, path: string, outcome: EffectOutcome): string {
  if (outcome === "applied") return `The ${tool} on ${quotePath(path)} was applied and will not be repeated.`;
  if (outcome === "not-applied") return `The ${tool} on ${quotePath(path)} was not applied; the file still holds its earlier content.`;
  return `The ${tool} on ${quotePath(path)} could not be verified.`;
}

type FileEvidence = string | null;
type FileReader = (path: string) => Promise<FileEvidence>;

// Use one observation per path in the journal, session and expected-file
// check, even if another process changes that path between those steps.
function recoveryFileReader(root: FileHandle): FileReader {
  const evidence = new Map<string, Promise<FileEvidence>>();
  return path => {
    const previous = evidence.get(path);
    if (previous !== undefined) return previous;
    const current = observePath(root, path);
    evidence.set(path, current);
    return current;
  };
}

// Hash the current bytes through the workspace reader. Return null when the
// path is missing and "unreadable" when the reader cannot verify it.
async function observePath(root: FileHandle, path: string): Promise<FileEvidence> {
  try {
    return await withFile(root, path, false, undefined, file =>
      readFile(file, async handle => createHash("sha256").update(await handle.readFile()).digest("hex")));
  } catch (error) {
    const message = (error as { message?: string }).message ?? "";
    if (message.includes("does not exist")) return null;
    return "unreadable";
  }
}

// The three recovery rules for one effect.
function classify(before: string | null | "unreadable", after: string, observed: string | null | "unreadable"): {
    outcome: EffectOutcome; observed: string | null; note: string } {
  if (observed === after) {
    return { outcome: "applied", observed, note: "The file now holds the intended content." };
  }
  if (observed === "unreadable") {
    return { outcome: "unknown", observed: null, note: before === "unreadable"
      ? "The earlier and current contents of the file cannot be read."
      : "The current content of the file cannot be read." };
  }
  if (observed === before) {
    return { outcome: "not-applied", observed, note: observed === null
      ? "The file does not exist now and did not exist before."
      : "The file still holds its earlier content." };
  }
  if (before === "unreadable") {
    return { outcome: "unknown", observed, note: "The earlier content of the file could not be read, and the file does not hold the intended content." };
  }
  if (observed === null) {
    return { outcome: "unknown", observed: null, note: "The file is gone now but existed before the attempt." };
  }
  return { outcome: "unknown", observed, note: "The file holds content that matches neither the intended nor the earlier bytes." };
}

function settledRecord(attempt: number, item: Observation): TaskPlan {
  return { type: "settled", attempt, id: item.id, path: item.path, outcome: item.outcome,
    observed: item.observed, note: item.note };
}

// Remove the `.rill-<uuid>` temporary files a crash between intent and
// rename may have left. The temp name recorded with each unsettled effect
// names the file; it holds the intended content, never user data, and only
// Rill writes such names. Removing one restores the state the record
// describes.
async function removeTempArtifacts(root: FileHandle, attempt: AttemptView) {
  for (const effect of attempt.effects) {
    if (effect.phase === "saved" || !tempArtifact(effect.temp)) continue;
    // The temporary file sits next to the target under the same directory,
    // so its own relative path resolves through the same safe reader.
    const cut = effect.path.lastIndexOf("/");
    const relative = cut === -1 ? effect.temp : effect.path.slice(0, cut + 1) + effect.temp;
    await withFile(root, relative, false, undefined, async file => {
      await unlink(file).catch(() => {});
    }).catch(() => {});
  }
}

// ---------------------------------------------------------------- check

export interface CheckOutcome {
  entries: CheckEntry[] | null;
  passed: boolean;
}

function commandGranted(view: TaskView, grants: TaskGrants): boolean {
  const command = view.check?.command;
  return command !== undefined && command !== null && grants.commands.includes(command);
}

// Run the task's check on the current files: byte compare for every expected
// file, then the granted command in the sandbox. Rill's code runs the check,
// never the model. Only the verdict is stored, never the output.
export async function runCheck(view: TaskView, root: FileHandle, commandGranted: boolean): Promise<CheckOutcome> {
  const entries = await checkFiles(view, path => observePath(root, path));
  const command = await runCheckCommand(view, root, commandGranted);
  if (command !== undefined) entries.push(command);
  return checkOutcome(view, entries);
}

async function checkFiles(view: TaskView, observe: FileReader): Promise<CheckEntry[]> {
  const entries: CheckEntry[] = [];
  for (const item of view.check?.expect ?? []) {
    const observed = await observe(item.path);
    const expected = createHash("sha256").update(Buffer.from(item.content, "utf8")).digest("hex");
    const matches = observed === expected;
    entries.push({ kind: "expect", path: item.path, matches });
  }
  return entries;
}

async function runCheckCommand(view: TaskView, root: FileHandle, granted: boolean): Promise<CheckEntry | undefined> {
  const command = view.check?.command;
  if (!granted || command == null) return undefined;
  const { createBashTool } = await import("../../tools/src/bash.ts");
  const bash = createBashTool(root, [command]);
  const result = await bash.execute("check", { command, timeout: 30 }, undefined);
  const exitCode = (result.details as { exitCode?: number }).exitCode ?? null;
  return { kind: "command", exitCode, passed: exitCode === 0 };
}

function checkOutcome(view: TaskView, entries: CheckEntry[]): CheckOutcome {
  if (view.check === null) return { entries: null, passed: false };
  return { entries, passed: entries.every(entry => entry.kind === "expect" ? entry.matches : entry.passed) };
}

// ---------------------------------------------------------------- prompts

function checkSentence(check: TaskCheck | null): string {
  if (check === null) return "Rill has no check for this task, so state exactly how to verify the result.";
  const parts: string[] = []
  if (check.expect.length) {
    parts.push(`Rill checks the result after you stop: ${check.expect.map(i => quotePath(i.path)).join(", ")} must contain exactly the expected content.`);
  }
  if (check.command !== null) {
    parts.push(`Rill runs ${JSON.stringify(check.command)} after you stop; it must exit with status 0.`);
  }
  return parts.join(" ");
}

function firstPrompt(view: TaskView): string {
  return `${view.goal}

This is a saved Rill task. ${checkSentence(view.check)}`;
}

function continuationPrompt(view: TaskView, attempts: readonly AttemptView[]): string {
  const lines = [view.goal, "", "This is a saved Rill task that continues earlier attempts."];
  for (const attempt of attempts) {
    lines.push(attempt.outcome === undefined
      ? `Attempt ${attempt.attempt} was interrupted before its result was recorded.`
      : `Attempt ${attempt.attempt} ended ${attempt.outcome}.${attempt.reason ? ` ${attempt.reason}` : ""}`);
    lines.push(...interruptedLines(attempt));
  }
  lines.push(checkSentence(view.check));
  lines.push("Read the current files before changing them.");
  return lines.join("\n");
}

function interruptedLines(attempt: AttemptView): string[] {
  const lines: string[] = [];
  for (const effect of attempt.effects) {
    const path = quotePath(effect.path);
    if (effect.phase === "saved" || effect.outcome === "applied") {
      lines.push(`The ${effect.tool} on ${path} was applied and will not be repeated.`);
    } else if (effect.outcome === "not-applied") {
      lines.push(`The ${effect.tool} on ${path} was not applied; the file still holds its earlier content.`);
    } else if (effect.outcome === "unknown" && effect.accepted) {
      lines.push(`The ${effect.tool} on ${path} could not be verified and the owner accepted continuing anyway.`);
    } else if (effect.outcome === "unknown") {
      lines.push(`The ${effect.tool} on ${path} could not be verified.`);
    } else {
      lines.push(`The ${effect.tool} on ${path} was interrupted before its result was recorded.`);
    }
  }
  for (const call of attempt.calls) {
    if (!call.tool.startsWith("mcp__")) continue;
    const name = quotePath(call.tool);
    if (call.phase === "started") {
      lines.push(`The MCP call ${name} was interrupted before its result was recorded.`);
    } else if (call.outcome === "unknown" && call.accepted) {
      lines.push(`The MCP call ${name} could not be verified and the owner accepted continuing anyway.`);
    } else if (call.outcome === "unknown") {
      lines.push(`The MCP call ${name} could not be verified.`);
    }
  }
  return lines;
}

// ---------------------------------------------------------------- journal

type TaskPlan = TaskRecordPlan;

// The journal binds the store to one live attempt. The write hooks carry the
// call ID; the tool journal carries the ownership and cancel checks.
interface Journal {
  hooks: WriteHooks;
  beforeCall: (call: { id: string; name: string; args?: unknown }) =>
    Promise<{ block: true; reason: string } | undefined>;
  afterCall: (call: { id: string; name: string; args?: unknown },
    result: { status: string; exitCode?: number; unknown?: boolean }) => Promise<void>;
  sessionOpened: (sessionId: string) => Promise<void>;
  // True once the check before a session write refused: another process
  // ended this attempt while the turn ran.
  readonly lost: boolean;
  beforeSessionWrite: () => void;
}

const ownerGoneMessage = "Rill no longer owns this task attempt. Stop and inspect rill task show.";
const mcpUnknownNote = "The MCP call returned no result. Rill cannot ask the server what happened.";

// One journal write's worth of information about a write call: the call ID,
// the tool's name, and the arguments (path, content) the model supplied.
interface WriteInfo {
  callId: string;
  tool: "write" | "edit";
  path: string;
}

// The journal binds the store to one live attempt.
//
// Ownership: every append checks, under the lock, that the latest `started`
// record is this attempt and has no `finished`; a cancel record waiting for
// an answer blocks every append except the answering `finished (cancelled)`
// appended together with the records that settle the in-flight write.
//
// The write hooks (forCall) and the tool journal (beforeCall/afterCall) share
// the `pending` map: the hooks know the call's arguments but not that the
// batch checks passed; beforeCall knows that but not the arguments.
function createJournal(id: string, attempt: number, root: FileHandle, signal: AbortSignal): Journal {
  // The write calls beforeCall has cleared for execution: callId -> info.
  const pending = new Map<string, WriteInfo>();
  // The write whose intent record exists and whose saved record is owed.
  let inflight: { info: WriteInfo; temp: string; before: string | null | "unreadable"; after: string } | null = null;
  // A live-settled unknown stops the attempt: set after the settling records
  // are appended, checked by beforeCall to block the next tool call.
  let stopped = false;
  // Set when the check before a session write refused.
  let lost = false;
  // The MCP calls whose `started` record was appended. Only they get an
  // `ended` record: a call that was blocked before it ran never reached the
  // server and leaves no record.
  const startedMcp = new Set<string>();

  // The refusal that stops the attempt when an append is refused. Every
  // refusal means this process no longer owns the attempt.
  const ownerGone = (message: string) =>
    Object.assign(new Error(message), { code: "RILL_TASK_OWNER_GONE" });

  // Append records under the lock; refuse when this attempt no longer owns
  // the task or a cancel waits for an answer.
  interface AppendResult { refused?: string; cancelledAnswer?: boolean }
  async function ownerAppend(records: TaskPlan[], allowCancel = false): Promise<AppendResult> {
    return updateTask<AppendResult>(id, view => {
      const target = view.attempts.at(-1);
      if (target === undefined || target.attempt !== attempt || target.outcome !== undefined) {
        return { records: [], value: { refused: ownerGoneMessage } };
      }
      if (view.cancelled && !allowCancel) {
        // A cancel waits for an answer: settle the in-flight effect and answer
        // together, or simply answer when nothing is in flight.
        return { records: [], value: { cancelledAnswer: true } };
      }
      return { records, value: {} };
    });
  }

  // Run before each write to the linked session. The record is read without
  // the lock because the session write is synchronous and must not wait.
  // Another process can take the session over only after this process stops
  // refreshing the session lock, so a process that resumes after a takeover
  // finds the new attempt recorded here.
  function beforeSessionWrite(): void {
    const current = readTask(id);
    const target = current.attempts.at(-1);
    if (target === undefined || target.attempt !== attempt || target.outcome !== undefined) {
      lost = true;
      throw ownerGone(ownerGoneMessage);
    }
  }

  // Settle the in-flight effect with the three recovery rules and append the
  // records plus the answering `finished (cancelled)` when a cancel landed.
  async function settleLive(): Promise<void> {
    if (inflight === null) return;
    const { info, before, after } = inflight;
    inflight = null;
    const observed = await observePath(root, info.path);
    const verdict = classify(before, after, observed);
    const settled: TaskPlan = { type: "settled", attempt, id: info.callId, path: info.path,
      outcome: verdict.outcome, observed: verdict.observed, note: verdict.note };
    // A cancel that landed during the write is answered together with the
    // settled records, so the landed effect never stays unsettled.
    const cancelled = readTask(id).cancelled;
    const finished: TaskPlan[] = cancelled ? [{ type: "finished", attempt, outcome: "cancelled",
      reason: "Cancelled by the owner. The interrupted file operation is settled above.",
      check: null, turn: null }] : [];
    await ownerAppend([settled, ...finished], true);
    if (verdict.outcome === "unknown") stopped = true;
  }

  const hooks: WriteHooks = {
    forCall(callId: string) {
      return {
        async intent({ content, previous, temp }) {
          if (inflight !== null) await settleLive();
          const info = pending.get(callId);
          if (info === undefined) throw ownerGone("The task record could not be updated for this write.");
          const after = createHash("sha256").update(Buffer.from(content, "utf8")).digest("hex");
          const record: TaskPlan = { type: "effect", attempt, id: callId, tool: info.tool,
            path: info.path, temp, before: previous, after, phase: "intent" };
          const outcome = await ownerAppend([record]);
          if (outcome.refused !== undefined) throw ownerGone(outcome.refused);
          if (outcome.cancelledAnswer) throw ownerGone(cancelledRefusal);
          inflight = { info, temp, before: previous, after };
        },
        async saved() {
          if (inflight === null) throw ownerGone("The task record has no intent for this write.");
          const { info, temp, before, after } = inflight;
          inflight = null;
          const record: TaskPlan = { type: "effect", attempt, id: info.callId, tool: info.tool,
            path: info.path, temp, before, after, phase: "saved" };
          const outcome = await ownerAppend([record]);
          if (outcome.refused !== undefined) throw ownerGone(outcome.refused);
          if (outcome.cancelledAnswer) throw ownerGone(cancelledRefusal);
        },
      };
    },
  };

  const cancelledRefusal = "Cancelled. The task was cancelled by the owner.";

  interface Gate { refused?: string; blocked?: string }
  // Ownership, cancel and the MCP `call started` record, all under the lock
  // in one short critical section. `blocked` refuses the tool call; the
  // attempt itself keeps running so the loop can pair the refused call.
  async function gateCall(callId: string, name: string): Promise<Gate> {
    return updateTask<Gate>(id, current => {
      const target = current.attempts.at(-1);
      if (target === undefined || target.attempt !== attempt || target.outcome !== undefined) {
        return { records: [], value: { refused: ownerGoneMessage } };
      }
      if (current.cancelled) return { records: [], value: { blocked: cancelledRefusal } };
      if (name.startsWith("mcp__")) {
        return { records: [{ type: "call", attempt, id: callId, tool: name, phase: "started" }], value: {} };
      }
      return { records: [], value: {} };
    });
  }

  const journal: Journal = {
    hooks,
    async beforeCall(call) {
      if (stopped) {
        return { block: true, reason: "The task was stopped: a file operation could not be verified." };
      }
      const isWrite = call.name === "write" || call.name === "edit";
      const isMcp = call.name.startsWith("mcp__");
      // Every tool that can change something outside the model's own
      // messages is gated: write, edit, bash and every MCP tool. Read-only
      // tools (read, echo, skill, history) are not recorded.
      if (!isWrite && !isMcp && call.name !== "bash") return undefined;
      const path = isWrite ? (call.args as { path?: unknown } | undefined)?.path : undefined;
      if (isWrite && typeof path !== "string") return undefined; // The batch check rejects the arguments.
      const gate = await gateCall(call.id, call.name);
      if (gate.refused !== undefined) return { block: true, reason: gate.refused };
      if (gate.blocked !== undefined) return { block: true, reason: gate.blocked };
      if (isMcp) startedMcp.add(call.id);
      if (isWrite) pending.set(call.id, { callId: call.id, tool: call.name as "write" | "edit", path: path as string });
      return undefined;
    },
    async afterCall(call, result) {
      const isWrite = call.name === "write" || call.name === "edit";
      const isMcp = call.name.startsWith("mcp__");
      if (!isWrite && !isMcp && call.name !== "bash") return undefined; // read, echo, skill, history: nothing recorded.
      // The loop reports a blocked MCP call here as well. It never started,
      // and the reader refuses an `ended` record without a `started` one.
      if (isMcp && !startedMcp.has(call.id)) return undefined;
      if (isMcp) startedMcp.delete(call.id);
      if (isWrite) {
        pending.delete(call.id);
        // A write whose saved record never landed (the tool failed between
        // intent and rename) is settled live with the same three rules as
        // recovery. The settlement appends before `call ended`.
        await settleLive();
      }
      const records: TaskPlan[] = [{ type: "call", attempt, id: call.id, tool: call.name, phase: "ended",
        status: result.status === "ok" ? "ok" : "error",
        ...(call.name === "bash" && result.exitCode !== undefined ? { exitCode: result.exitCode } : {}) }];
      // An MCP call that returned no result may still have run on the server.
      // It is settled unknown in the same append, so the task is unknown and a
      // resume needs the owner's --accept-unknown.
      if (isMcp && result.unknown === true) {
        records.push({ type: "settled", attempt, id: call.id, path: null, outcome: "unknown", observed: null,
          note: mcpUnknownNote });
      }
      const outcome = await ownerAppend(records);
      if (outcome.refused !== undefined) throw ownerGone(outcome.refused);
      return undefined;
    },
    async sessionOpened(sessionId) {
      const outcome = await ownerAppend([{ type: "session", attempt, session: sessionId }]);
      if (outcome.refused !== undefined) throw outcome.refused;
      if (outcome.cancelledAnswer) return; // The finalizer answers the cancel.
    },
    get lost() { return lost; },
    beforeSessionWrite,
  };
  return journal;
}

// ---------------------------------------------------------------- live attempt

async function runAttempt(id: string, attempt: number, grants: TaskGrants, prompt: string,
    session: { id: string | undefined },
    emit: (event: TurnEvent) => void, controller: AbortController, cancelledNow: () => boolean): Promise<TaskRunOutcome> {
  const view = readTask(id);
  const signal = controller.signal;
  const adapter = piAdapter(grants.thinking);
  const mcp = readMcpConfig(grants.mcpConfig);
  const access = await prepareWorkspace(view.workspace ?? grants.workspace ?? view.cwd,
    grants.write, grants.commands);
  const stopPoll = startCancelPoll(id, controller);
  let report: TurnReport | null = null;
  let rejection: { error: string; exitCode: number } | undefined;
  let journal: Journal | undefined;
  try {
    journal = createJournal(id, attempt, access.root, signal);
    // The journal's write hooks reach the tools through a rebuilt tool list.
    const tools = await withWriteHooks(access, journal.hooks);
    await executeTurn(adapter, {
      model: grants.model, prompt, signal, workspace: { ...access, tools }, mcp,
      trustProject: grants.trustProject,
      session: {
        ...(session.id === undefined ? {} : { id: session.id }),
        cwd: view.cwd, onOpen: journal.sessionOpened, useSavedModel: false,
        waitForLock: session.id !== undefined,
        beforeSessionWrite: journal.beforeSessionWrite,
      },
      toolJournal: { beforeCall: journal.beforeCall, afterCall: journal.afterCall },
    }, event => {
      if (event.type === "rejected" && journal?.lost) {
        // Another process took the attempt over during this turn. The
        // turn's own refusal asks for a retry, which is wrong here.
        emit({ type: "rejected", error: ownerGoneMessage, exitCode: event.exitCode });
        return;
      }
      emit(event);
      if (event.type === "rejected") rejection = { error: event.error, exitCode: event.exitCode };
      if (event.type === "finish") report = event.report;
    });
  } finally {
    stopPoll();
    await access.root.close();
  }
  if (journal?.lost) {
    // The attempt belongs to another process now: nothing of this turn is
    // recorded, not even the check.
    return recordedOutcome(id, attempt);
  }
  // The attempt's outcome comes from the records and the check, never from
  // the model's text alone.
  return finalizeAttempt(id, attempt, report, rejection, signal, cancelledNow(), grants);
}

// The write/edit tool list with the journal's hooks bound to this attempt.
// The tools index is imported dynamically, as execute.ts does.
async function withWriteHooks(access: TurnWorkspace, hooks: WriteHooks): Promise<TurnWorkspace["tools"]> {
  if (!access.write) return access.tools;
  const { workspaceTools } = await import("../../tools/src/index.ts");
  return workspaceTools(access.root, true, access.commands, hooks);
}

// Read the task file every 500 ms and abort the turn when a cancel record
// appears. A read error is not a cancel: the attempt continues on the last
// known state. Errors never propagate out of the timer.
function startCancelPoll(id: string, controller: AbortController): () => void {
  const timer = setInterval(() => {
    if (controller.signal.aborted) return;
    let cancelled = false;
    try {
      cancelled = readTask(id).cancelled;
    } catch {
      return;
    }
    if (cancelled) controller.abort();
  }, 500);
  return () => clearInterval(timer);
}

// ---------------------------------------------------------------- finalizer

// The turn's summary as the task record stores it: counts, model, usage,
// elapsed time. No model text and no tool output.
function turnSummary(report: TurnReport): Extract<TaskRecord, { type: "finished" }>["turn"] {
  return {
    reason: report.reason, model: report.model,
    modelCalls: report.modelCalls, toolCalls: report.toolCalls,
    input: report.usage?.input ?? 0, output: report.usage?.output ?? 0,
    cacheRead: report.usage?.cacheRead ?? 0, cacheWrite: report.usage?.cacheWrite ?? 0,
    total: report.usage?.total ?? 0, elapsedMs: report.elapsedMs,
  };
}

// Decide the attempt's outcome after the turn: cancel first, then rejection,
// then the report's reason and the tool results, then the effects, then the
// check. The model's word alone never completes a task; the check does, or
// nothing does.
async function finalizeAttempt(id: string, attempt: number, report: TurnReport | null,
    rejection: { error: string; exitCode: number } | undefined, signal: AbortSignal,
    cancelled: boolean, grants: TaskGrants): Promise<TaskRunOutcome> {
  const view = readTask(id);
  const latest = view.attempts.find(item => item.attempt === attempt);
  if (latest === undefined) throw new Error("The attempt disappeared from the task record.");
  // A cancel record in the file is the only thing that makes this attempt
  // `cancelled`. A plain Ctrl+C aborts the turn; the attempt then ends
  // `interrupted` and the task can be resumed.
  const cancelRecorded = view.cancelled;
  // A read-only handle for settling a live effect that ended without `saved`
  // and for the check.
  const access = await prepareWorkspace(view.workspace ?? grants.workspace ?? view.cwd, false, []);
  let observations: Observation[];
  let check: CheckOutcome;
  try {
    // Live settlement inputs: every effect whose intent has no saved record
    // and no settled outcome, every effect still unknown, and every MCP call
    // that started and never ended. The same three rules as recovery; an
    // already-settled applied/not-applied stands.
    observations = [];
    for (const effect of latest.effects) {
      if (effect.phase === "saved") continue;
      if (effect.outcome === "applied" || effect.outcome === "not-applied") continue;
      const observed = await observePath(access.root, effect.path);
      const verdict = classify(effect.before, effect.after, observed);
      observations.push({ id: effect.id, path: effect.path, ...verdict,
        description: describeEffect(effect.tool, effect.path, verdict.outcome) });
    }
    for (const call of latest.calls) {
      if (!call.tool.startsWith("mcp__")) continue;
      if (call.outcome === "applied" || call.outcome === "not-applied") continue;
      // An ended call with a recorded result stands; a started call without
      // an end, and a call settled unknown, stay unknown.
      if (call.phase === "ended" && call.outcome === undefined) continue;
      observations.push({ id: call.id, path: null, outcome: "unknown", observed: null, note:
        "The MCP call never recorded a result.",
        description: `The MCP call ${quotePath(call.tool)} could not be verified.` });
    }
    check = await runCheck(view, access.root, commandGranted(view, grants));
  } finally {
    await access.root.close();
  }
  const decision = decideOutcome(latest, report, rejection, cancelRecorded, signal, check,
    observations.filter(item => item.outcome === "unknown"));
  const written = await updateTask<{ written: boolean; message: string }>(id, fresh => {
    const target = fresh.attempts.find(item => item.attempt === attempt);
    if (target === undefined || target.outcome !== undefined) {
      return { records: [], value: { written: false as const, message: "The attempt is already finished." } };
    }
    // A cancel that landed while the turn was ending is answered here,
    // together with the settled records of the still-open effects.
    const answering = fresh.cancelled && decision.outcome !== "cancelled";
    if (answering) {
      const records: TaskPlan[] = [];
      for (const item of observations) {
        const entry = target.effects.find(effect => effect.id === item.id) ??
          target.calls.find(call => call.id === item.id);
        if (entry === undefined || entry.outcome === undefined ||
            entry.outcome === "unknown" && item.outcome !== "unknown") {
          records.push(settledRecord(attempt, item));
        }
      }
      records.push({ type: "finished", attempt, outcome: "cancelled", reason: cancelledMessage,
        check: null, turn: report === null ? null : turnSummary(report) });
      return { records, value: { written: true as const, message: "" } };
    }
    const records: TaskPlan[] = [];
    for (const item of observations) {
      const entry = target.effects.find(effect => effect.id === item.id) ??
        target.calls.find(call => call.id === item.id);
      if (entry === undefined || entry.outcome === undefined ||
          entry.outcome === "unknown" && item.outcome !== "unknown") {
        records.push(settledRecord(attempt, item));
      }
    }
    records.push({ type: "finished", attempt, outcome: decision.outcome, reason: decision.reason,
      check: check.entries, turn: report === null ? null : turnSummary(report) });
    return { records, value: { written: true as const, message: "" } };
  });
  if (!written.written) return recordedOutcome(id, attempt);
  const after = readTask(id);
  return { state: after.state, outcome: decision.outcome, reason: decision.reason,
    check: check.entries, turn: report === null ? null : turnSummary(report),
    session: after.session, attempt, exitCode: exitOf(decision.outcome, after.state) };
}

// The task as its records stand, for an attempt that another process
// ended: a takeover, or a cancel the canceller answered.
function recordedOutcome(id: string, attempt: number): TaskRunOutcome {
  const after = readTask(id);
  const target = after.attempts.find(item => item.attempt === attempt);
  return { state: after.state, outcome: target?.outcome ?? "unknown", reason: target?.reason ?? "",
    check: target?.check ?? null, turn: null, session: after.session, attempt,
    exitCode: exitOf(target?.outcome ?? "unknown", after.state) };
}

const cancelledMessage = "Cancelled by the owner. The interrupted file operations were not checked.";

function exitOf(outcome: TaskRunOutcome["outcome"], state: TaskView["state"]): number {
  if (outcome === "passed" && state === "complete") return 0;
  if (outcome === "cancelled" || state === "cancelled") return 130;
  // A Ctrl+C interruption leaves the task resumable; the shell sees the
  // usual 130.
  if (outcome === "interrupted") return 130;
  return 1;
}

// The decision after the turn. The model's text, the stop reason, a tool error
// the model worked around and the turn's error never decide the outcome: the
// check does. Unknown covers what cannot be verified, whatever the check says.
function decideOutcome(latest: AttemptView, report: TurnReport | null,
    rejection: { error: string; exitCode: number } | undefined, cancelRecorded: boolean, signal: AbortSignal,
    check: CheckOutcome, unknownEffects: Observation[]): { outcome: TaskRunOutcome["outcome"]; reason: string } {
  if (cancelRecorded) return { outcome: "cancelled", reason: cancelledMessage };
  if (rejection !== undefined) return { outcome: "failed", reason: rejection.error };
  if (signal.aborted) return { outcome: "interrupted", reason: "The turn was interrupted. Use rill task resume to continue." };
  if (report === null) {
    return { outcome: "unknown", reason: "The turn produced no report; the attempt cannot be judged." };
  }
  if (report.reason === "aborted") return { outcome: "cancelled", reason: cancelledMessage };
  // A change or MCP call that could not be verified makes the attempt
  // unknown, whatever the check says: Rill cannot tell whether it happened,
  // and only the owner's --accept-unknown continues past it.
  if (unknownEffects.length) {
    return { outcome: "unknown", reason: unknownEffects.map(item => item.description).join(" ") };
  }
  // The batch check refused the model's request before its tools ran. Rill
  // refused the turn, not the check: the attempt failed.
  if (report.reason === "error" && isBatchRefusal(report.error)) {
    return { outcome: "failed", reason: report.error! };
  }
  // The turn has ended, normally or with an error such as a tool failure, a
  // refusal of a tool call or a provider failure. The check decides.
  const turnError = report.reason === "error" ? report.error ?? "unknown error" : undefined;
  if (check.entries === null) {
    return { outcome: "unverified", reason: turnError === undefined
      ? "No check is defined for this task, so the result was not verified."
      : `No check is defined for this task, so the result was not verified. The turn ended with an error: ${turnError}` };
  }
  if (check.passed) return { outcome: "passed", reason: "The turn ended and the task's check passed." };
  return { outcome: "failed", reason: turnError === undefined
    ? "The task's check did not pass."
    : `The task's check did not pass. The turn ended with an error: ${turnError}` };
}

// The text of a repaired session's appended tool results.
function recoveryResults(observations: Observation[], attempt: AttemptView) {
  const byId = new Map(observations.map(item => [item.id, item]));
  return {
    result(callId: string): string | undefined {
      const observed = byId.get(callId);
      if (observed !== undefined) return observed.path === null
        ? observed.note : "Rill checked the file during recovery. " + observed.note;
      // A write that reached its saved record, or was settled applied, is
      // not observed again: its result must still say that the file changed.
      const effect = attempt.effects.find(item => item.id === callId);
      if (effect !== undefined && (effect.phase === "saved" || effect.outcome === "applied")) {
        return "The write was applied and the saved file was read back and matched.";
      }
      return undefined;
    },
    ended(callId: string): boolean {
      return attempt.calls.find(call => call.id === callId)?.phase === "ended";
    },
  };
}
