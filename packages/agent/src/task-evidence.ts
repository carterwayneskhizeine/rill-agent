import { createHash } from "node:crypto";
import { normalize } from "node:path";
import { unlink, type FileHandle } from "node:fs/promises";
import { arr, bool, compile, int, lit, nullable, obj, oneOf, opt, str, union, type Static } from "@earendil-works/pi-schema";
import { digestOf, relativeFile, withFile, type WriteHooks } from "../../tools/src/workspace.ts";
import type { ToolJournal } from "./turn.ts";
import type { TurnReport } from "./execute.ts";

export class TaskStoreError extends Error {
  kind: "usage" | "refused" | "damaged" | "failed";
  constructor(message: string, kind: TaskStoreError["kind"] = "failed") {
    super(message);
    this.kind = kind;
  }
}

const text = str({ minLength: 1 });
const digest = str({ pattern: "^[0-9a-f]{64}$" });
const input = obj({
  workline: opt(str({ minLength: 1, maxLength: 80 })), readOnly: opt(bool()),
  requestId: str({ pattern: "^[!-~]{1,128}$" }), goal: text, cwd: text, workspace: nullable(text),
  created: text, check: nullable(obj({
    expect: arr(obj({ path: text, content: str() }), { maxItems: 16 }), command: nullable(text),
  })),
});
export type TaskInput = Static<typeof input>;
export const validInput = compile(input).check;
export const hash = (value: string) => createHash("sha256").update(value).digest("hex");

export function validateInput(task: TaskInput) {
  const { goal, check, requestId } = task;
  const usage = (reason: string) => { throw new TaskStoreError(reason, "usage"); };
  if (task.workline !== undefined && (!task.workline.trim() || task.workline !== task.workline.trim() ||
      /[\x00-\x1f\x7f]/.test(task.workline) || task.workline.length > 80)) usage("Use a workline name of 1 to 80 characters without surrounding whitespace.");
  if (!goal.trim() || Buffer.byteLength(goal) > 32768) usage("Use a nonempty goal of at most 32 KiB.");
  if (!/^[!-~]{1,128}$/.test(requestId)) usage("Use 1 to 128 printable ASCII characters without spaces.");
  if (check) {
    if (!task.workspace) usage("A check needs a workspace.");
    if (check.expect.length > 16) usage("A task can check at most 16 files.");
    if (!check.expect.length && check.command === null) usage("Supply a check.");
    if (check.command !== null && (!check.command.trim() || check.command.length > 1024)) {
      usage("Use a check command that is not empty and fits in 1024 characters.");
    }
    for (const item of check.expect) {
      if (Buffer.byteLength(item.content) > 65536) usage("Expected content exceeds 64 KiB.");
      try { relativeFile(item.path); } catch { usage("Use a file path relative to the workspace."); }
    }
  }
}

const checkEntry = union([
  obj({ kind: lit("expect"), path: text, matches: bool() }),
  obj({ kind: lit("command"), exitCode: nullable(int()), passed: bool() }),
]);
const effect = obj({
  id: text, tool: oneOf(["write", "edit"]), path: text, temp: str({ pattern: "^\\.rill-[0-9a-f-]{36}$" }),
  before: nullable(union([digest, lit("unreadable")])), after: digest, phase: oneOf(["intent", "saved"]),
  outcome: nullable(oneOf(["applied", "not-applied", "unknown"])), observed: nullable(digest),
  note: str(), accepted: bool(),
});
const call = obj({
  id: text, tool: text, phase: oneOf(["started", "ended"]), status: nullable(oneOf(["ok", "error"])),
  fingerprint: opt(digest), exitCode: nullable(int()), outcome: nullable(lit("unknown")), accepted: bool(),
});
const turn = obj({
  reason: text, model: text, modelCalls: int(), toolCalls: int(), input: int(), output: int(),
  cacheRead: int(), cacheWrite: int(), total: int(), elapsedMs: int(),
});
const attempt = obj({
  attempt: int({ minimum: 1 }), started: text, session: opt(str({ pattern: "^[1-9][0-9]*$" })),
  effects: arr(effect), calls: arr(call), turn: nullable(turn), check: nullable(arr(checkEntry)),
  outcome: opt(oneOf(["interrupted", "failed", "unverified", "unknown", "passed", "cancelled"])), reason: opt(str()),
  answer: opt(str({ maxLength: 4000 })),
});
export type Attempt = Static<typeof attempt>;
export type WorkerModel = { model: string; thinking?: string };
export type Evidence = { attempts: Attempt[]; conversation: number; worker?: WorkerModel; waiting?: string };
export const validEvidence = compile(obj({ attempts: arr(attempt) })).check;

export function summary(report: TurnReport) {
  return {
    reason: report.reason, model: report.model, modelCalls: report.modelCalls, toolCalls: report.toolCalls,
    input: report.usage?.input ?? 0, output: report.usage?.output ?? 0,
    cacheRead: report.usage?.cacheRead ?? 0, cacheWrite: report.usage?.cacheWrite ?? 0,
    total: report.usage?.total ?? 0, elapsedMs: Math.round(report.elapsedMs),
  };
}

type Effect = Static<typeof effect>;
async function observe(root: FileHandle, path: string) {
  try {
    return await withFile(root, path, false, undefined, digestOf);
  } catch (error) {
    return (error as Error).message === "File or directory does not exist." ? null : "unreadable";
  }
}

function compare(change: Effect, current: string | null) {
  change.observed = current === "unreadable" ? null : current;
  if (current === change.after) {
    change.outcome = "applied";
    change.note = "The file now holds the intended content.";
  } else if (current !== "unreadable" && current === change.before && change.phase !== "saved" &&
      change.outcome !== "applied") {
    change.outcome = "not-applied";
    change.note = current === null ? "The file did not exist before and is still missing." : "The file still holds its earlier content.";
  } else {
    change.outcome = "unknown";
    change.note = current === "unreadable"
      ? change.before === "unreadable" ? "The earlier and current contents of the file cannot be read."
        : "The current content of the file cannot be read."
      : change.before === "unreadable" ? "The earlier content of the file could not be read."
        : change.phase === "saved" ? "The verified file changed or disappeared after the write."
        : "The file changed or disappeared. Its content matches neither the intended nor the earlier bytes.";
  }
}

// A journal is bound to one Durable invocation. The caller commits the evidence
// before control returns to a tool. A failed commit must block the effect.
export function journal(attempt: Attempt, prior: Attempt[], save: () => Promise<void>, guard: () => void) {
  // A new model call can ask for the same operation under a new call ID.
  // Compare actual bytes and request arguments across attempts.
  const previousWrites = new Map(prior.flatMap(a => a.effects.map(e => [normalize(e.path), e] as const)));
  const completed = new Set(prior.flatMap(a => a.calls.filter(c => c.status === "ok").map(c => c.fingerprint)));
  const pending = new Map<string, { tool: "write" | "edit"; path: string }>();
  const hooks: WriteHooks = {
    forCall(id) {
      let change: Effect;
      return {
        async intent({ content, previous, temp }) {
          guard();
          const target = pending.get(id);
          if (!target) throw new Error("Missing write request.");
          const after = hash(content);
          const earlier = previousWrites.get(normalize(target.path));
          if (earlier && !earlier.accepted) {
            if (earlier.outcome === "applied" && earlier.after === after && previous === after) {
              throw new Error("This write already succeeded. Check the other requirements.");
            }
            if (previous !== earlier.observed) throw new Error("The target changed after recovery. Inspect it before continuing.");
          }
          change = { id, ...target, temp, before: previous, after, phase: "intent",
            observed: null, outcome: null, note: "", accepted: false };
          attempt.effects.push(change);
          await save();
          guard();
        },
        beforeReplace: guard,
        async saved() {
          change.phase = "saved";
          previousWrites.delete(normalize(change.path));
          compare(change, change.after);
          await save();
        },
      };
    },
  };
  const tools: ToolJournal = {
    async beforeCall({ id, name, args }) {
      guard();
      if (attempt.effects.some(item => item.phase === "intent") || doubts(attempt).length) {
        return { block: true, reason: "Check the unfinished operation before continuing." };
      }
      if (name === "write" || name === "edit") {
        const path = (args as { path?: unknown })?.path;
        if (typeof path === "string") pending.set(id, { tool: name, path });
      }
      if (name.startsWith("mcp__") || name === "bash" || pending.has(id)) {
        const external = name.startsWith("mcp__") || name === "bash";
        const argumentsForEffect = name === "bash" ? (args as { command?: unknown }).command : canonical(args);
        const fingerprint = external ? hash(JSON.stringify([name, argumentsForEffect])) : undefined;
        if (fingerprint && (completed.has(fingerprint) || completed.has(hash(JSON.stringify([name, args]))))) {
          return { block: true, reason: "An earlier attempt already received a successful result for this request." };
        }
        attempt.calls.push({ id, tool: name, ...(fingerprint ? { fingerprint } : {}), phase: "started", status: null, exitCode: null, outcome: null, accepted: false });
        if (external) await save();
      }
      guard();
      return undefined;
    },
    async afterCall({ id }, result) {
      const entry = attempt.calls.find(item => item.id === id);
      if (!entry) return;
      entry.phase = "ended";
      entry.status = result.status === "ok" ? "ok" : "error";
      entry.exitCode = result.exitCode ?? null;
      const lostShellResult = entry.tool === "bash" && result.status === "error" && result.exitCode === undefined && !result.denied;
      if (result.unknown || lostShellResult) entry.outcome = "unknown";
      await save();
    },
  };
  return { hooks, tools };
}

function canonical(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(canonical);
  if (value !== null && typeof value === "object") {
    return Object.fromEntries(Object.entries(value).sort(([a], [b]) => a < b ? -1 : a > b ? 1 : 0)
      .map(([key, item]) => [key, canonical(item)]));
  }
  return value;
}

export function markUnfinishedCalls(attempt: Attempt) {
  for (const call of attempt.calls) {
    if (call.phase === "started" && (call.tool === "bash" || call.tool.startsWith("mcp__"))) call.outcome = "unknown";
  }
}

export function doubts(attempt: Attempt) {
  return [
    ...attempt.effects.filter(e => e.outcome === "unknown" && !e.accepted)
      .map(e => `The ${e.tool} on ${JSON.stringify(e.path)} could not be verified. ${e.note}`),
    ...attempt.calls.filter(c => c.outcome === "unknown" && !c.accepted)
      .map(c => `The ${c.tool === "bash" ? "shell command" : "MCP call " + JSON.stringify(c.tool)} could not be verified.`),
  ];
}

// The caller holds the session lock during recovery. Run the read-only check
// first, then share a fresh observation between the verdict and session repair.
export async function verify(task: TaskInput, root: FileHandle | undefined, attempt: Attempt, signal: AbortSignal,
    clean: boolean) {
  markUnfinishedCalls(attempt);
  if (!root) {
    if (task.check || attempt.effects.length) throw new Error("File verification requires the workspace.");
    return false;
  }
  const changes = new Map<string, Effect>();
  for (const change of attempt.effects) {
    changes.set(normalize(change.path), change);
    if (clean && change.phase === "intent") {
      const temp = change.path.slice(0, change.path.lastIndexOf("/") + 1) + change.temp;
      await withFile(root, temp, false, signal, async file => {
        if (await digestOf(file) === change.after) await unlink(file);
      }).catch(() => {});
    }
  }
  const entries: Static<typeof checkEntry>[] = [];
  const command = task.check?.command;
  if (command) {
    const { createBashTool } = await import("../../tools/src/bash.ts");
    signal.throwIfAborted();
    let exitCode: number | null = null;
    try {
      const result = await createBashTool(root, [command]).execute("check", { command, timeout: 30 }, signal);
      exitCode = (result.details as { exitCode?: number }).exitCode ?? null;
    } catch { signal.throwIfAborted(); }
    entries.push({ kind: "command", exitCode, passed: exitCode === 0 });
  }
  const files = new Map<string, Promise<string | null>>();
  const read = (path: string) => {
    path = normalize(path);
    if (!files.has(path)) files.set(path, observe(root, path));
    return files.get(path)!;
  };
  for (const change of changes.values()) compare(change, await read(change.path));
  const expects = await Promise.all((task.check?.expect ?? []).map(async ({ path, content }) =>
    ({ kind: "expect" as const, path, matches: await read(path) === hash(content) })));
  attempt.check = task.check ? [...expects, ...entries] : null;
  return !!attempt.check?.every(item => item.kind === "expect" ? item.matches : item.passed);
}
