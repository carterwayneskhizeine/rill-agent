import type { BashCommands } from "../../tools/src/bash.ts";
import type { PermissionMode } from "../../tools/src/permissions.ts";
import { randomUUID } from "node:crypto";
import type { Context } from "@earendil-works/chord/context";
import { defineDocFamily, defineSignal, defineTask, type PhaseHandler, type TaskRuntime, type Tx, type TaskId, type ConversationId } from "@earendil-works/pi-durable";
import { bool } from "@earendil-works/pi-schema";
import type { LaunchSettings, openConversations } from "./conversation.ts";
import { contentText } from "@earendil-works/pi-ai";
import type { McpConfig } from "./mcp.ts";
import { credential } from "../../ai/src/auth.ts";
import { deliverResult, workerResult } from "./task-results.ts";
import type { TurnEvent } from "./execute.ts";
import { doubts, journal, markUnfinishedCalls, summary, validEvidence, verify,
  type Attempt, type Evidence, type TaskInput, type WorkerModel } from "./task-evidence.ts";

export type TaskGrants = {
  command: "run" | "resume";
  workspace: string | null;
  write: boolean;
  commands: BashCommands;
  permissionMode?: PermissionMode;
  model?: string;
  thinking?: string;
  mcpConfig?: string;
  trustProject?: boolean;
  acceptUnknown?: boolean;
};

export type Launch = {
  grants: TaskGrants;
  emit: (event: TurnEvent) => void;
  interrupt: AbortSignal;
  settings: LaunchSettings;
  windowLimit?: number;
  mcp?: McpConfig;
  apiKey?: string;
  background?: boolean;
  queued?: boolean;
};

// Keep evidence available even when Durable retires the live checkpoint.
export const EvidenceDoc = defineDocFamily<Evidence, null>({
  kind: "rill.evidence", version: 1, scope: "session", family: true,
  initial: () => ({ attempts: [], conversation: 0 }),
  checkpointWhen: (_, __, info) => info.deltasSinceBase >= 16,
});
export const Continue = defineSignal({ name: "rill.continue", version: 1, schema: bool() });
export type Checkpoint = { phase: "start" | "recover"; key: string };
type Runtime = TaskRuntime<TaskInput, Checkpoint, number, object>;

async function record(tx: Tx, id: TaskId, attempt: Attempt) {
  if (!validEvidence({ attempts: [attempt] })) throw new Error("Invalid task evidence.");
  const doc = await tx.doc(EvidenceDoc, String(id), null);
  doc.attempts[attempt.attempt - 1] = structuredClone(attempt);
}

type Conversations = Awaited<ReturnType<typeof openConversations>>;
type Phase = PhaseHandler<TaskInput, Checkpoint, Checkpoint, number, object>;

export function definition(conversations: () => Conversations, launches: ReadonlyMap<TaskId, Launch>) {
  // Limit only background work. A queued invocation belongs to Durable and
  // can be aborted before it opens a workspace or contacts a provider.
  let available = 2;
  const queue = new Set<() => void>();
  async function acquire(signal: AbortSignal) {
    signal.throwIfAborted();
    if (available) {
      available--;
      return;
    }
    const slot = Promise.withResolvers<void>();
    queue.add(slot.resolve);
    const cancel = () => { queue.delete(slot.resolve); slot.reject(signal.reason); };
    signal.addEventListener("abort", cancel, { once: true });
    try { await slot.promise; }
    finally { signal.removeEventListener("abort", cancel); }
  }

  const run: Phase = async (task, runtime, ctx) => {
    const doc = await runtime.snapshot(EvidenceDoc, String(runtime.taskId), ctx);
    if (!doc?.conversation) throw new Error("Missing task conversation.");
    const launch = launches.get(runtime.taskId);
    if (!launch) {
      // Opening the shared scheduler never restores a client's grants.
      const key = randomUUID();
      await runtime.commit(() => ({
        status: "sleeping", checkpoint: { phase: task.state.checkpoint.phase, key },
        signals: [Continue.key(key)],
      }), ctx);
      return;
    }
    if (doc.worker) {
      launch.queued = available === 0;
      await acquire(runtime.signal);
      launch.queued = false;
    }
    try {
      await work(task.input, runtime, ctx, launch, structuredClone(doc.attempts), doc.conversation, conversations(), doc.worker, task.conversationId);
    } finally {
      if (doc.worker) {
        const next = queue.values().next().value;
        if (next) { queue.delete(next); next(); }
        else available++;
      }
    }
  };
  return defineTask<TaskInput, Checkpoint, number>({
    name: "rill.task", version: 1,
    initial: () => ({ phase: "start", key: "start" }),
    phases: { start: run, recover: run },
    abort: async (task, runtime, ctx) => {
      const origin = await runtime.conversation(task.conversationId, ctx);
      await runtime.commit(async tx => {
        const doc = await tx.doc(EvidenceDoc, String(runtime.taskId), null);
        const last = doc.attempts.at(-1);
        if (last && !last.outcome) {
          last.outcome = "cancelled";
          last.reason = "Cancelled. Check any operation that was in progress.";
          for (const item of last.effects) item.outcome ??= "unknown";
          markUnfinishedCalls(last);
        }
        if (doc.worker && origin) {
          const result = workerResult(runtime.taskId, doc.conversation, last, task.input.workline);
          await deliverResult(tx, origin, { ...result, outcome: "cancelled", answer: "",
            verification: last?.outcome === "cancelled" ? result.verification : "Cancelled. See the task for earlier evidence." });
        }
        return { status: "terminal", outcome: { status: "aborted" } };
      }, ctx);
    },
  });
}

function prompt(input: TaskInput, prior: Attempt[], worker?: WorkerModel) {
  const lines = [input.goal, "", worker
    ? "You are working in a separate Rill conversation. Your final reply will be delivered to the user. In a few sentences, report the useful result, any files you produced and what remains."
    : "This is a saved Rill task."];
  for (const attempt of prior) {
    lines.push(`Attempt ${attempt.attempt} ended ${attempt.outcome}. ${attempt.reason}`);
    for (const effect of attempt.effects) lines.push(`${JSON.stringify(effect.path)} — ${effect.note}`);
  }
  if (prior.length) lines.push("Check current files first. Do not repeat completed actions.");
  if (!input.check) lines.push("State how to verify the result.");
  else {
    for (const { path } of input.check.expect) lines.push(`Rill will check the exact content of ${JSON.stringify(path)}.`);
    if (input.check.command) lines.push(`Rill will run ${JSON.stringify(input.check.command)} after you stop.`);
  }
  return lines.join("\n");
}

async function work(input: TaskInput, runtime: Runtime, ctx: Context, launch: Launch, prior: Attempt[],
    conversationId: number, conversations: Conversations, worker: WorkerModel | undefined, originId: ConversationId) {
  const { grants, emit } = launch;
  const { modelProvider, prepareWorkspace, workspacePath } = await import("./execute.ts");
  const { readMcpConfig } = await import("./mcp.ts");
  const signal = AbortSignal.any([runtime.signal, launch.interrupt]);
  const guard = () => signal.throwIfAborted();
  const location = { cwd: input.cwd, workspace: grants.workspace ?? undefined };
  let attempt = prior.at(-1);
  const waitForAccess = async (reason: string) => {
    const key = randomUUID();
    await runtime.commit(async tx => {
      (await tx.doc(EvidenceDoc, String(runtime.taskId), null)).waiting = reason;
      return { status: "sleeping", checkpoint: { phase: "recover", key }, signals: [Continue.key(key)] };
    }, ctx);
  };
  const finish = async (item: Attempt) => {
    const key = randomUUID();
    const origin = await runtime.conversation(originId, ctx);
    if (!origin) throw new Error("The task origin is missing.");
    await runtime.commit(async tx => {
      if (worker) {
        await deliverResult(tx, origin, workerResult(runtime.taskId, conversationId, item, input.workline));
      } else if (item.outcome === "passed") {
        await origin.admit(tx, { type: "write", requestId: `rill.result:${runtime.taskId}`,
          entry: { kind: "rill.task-result", data: { task: runtime.taskId, conversation: conversationId,
            attempt: item.attempt, outcome: item.outcome } } });
      }
      delete (await tx.doc(EvidenceDoc, String(runtime.taskId), null)).waiting;
      await record(tx, runtime.taskId, item);
      return item.outcome === "passed"
        ? { status: "terminal", outcome: { status: "completed", result: item.attempt } }
        : { status: "sleeping", checkpoint: { phase: "recover", key }, signals: [Continue.key(key)] };
    }, ctx);
  };
  try {
    guard();
    const conversation = await conversations.harness.conversation(conversationId as ConversationId, ctx);
    if (!conversation) throw new Error("The task conversation is missing.");
    if (attempt) {
      const access = grants.workspace ? await prepareWorkspace(grants.workspace) : undefined;
      try {
        if (access && workspacePath(access.root) !== location.workspace) throw new Error("The workspace path changed.");
        const passed = await verify(input, access?.root, attempt, signal, grants.write);
        guard();
        const unresolved = doubts(attempt);
        if (unresolved.length || attempt.outcome === "unknown") {
          attempt.outcome = "unknown";
          if (unresolved.length) attempt.reason = unresolved.join(" ");
          if (!grants.acceptUnknown) return await finish(attempt);
          for (const entry of [...attempt.effects, ...attempt.calls]) {
            if (entry.outcome === "unknown") entry.accepted = true;
          }
        } else if (passed && (!attempt.outcome || attempt.outcome === "interrupted")) {
          attempt.outcome = "passed";
          attempt.reason = "Verified after the interruption.";
          return await finish(attempt);
        }
        if (!attempt.outcome) {
          attempt.outcome = "interrupted";
          attempt.reason = "The attempt was interrupted and its check did not pass.";
        }
      } finally { await access?.root.close(); }
    }

    if (worker && !launch.apiKey) {
      const provider = modelProvider(grants.model ?? worker.model)!;
      const auth = credential(provider, launch.settings.keys[provider] ?? "");
      if (!auth.apiKey) return await waitForAccess(`Supply ${auth.variable} or use /login, then resume the task.`);
      launch = { ...launch, apiKey: auth.apiKey };
    }
    if (worker && !launch.mcp &&
        prior.some(item => item.calls.some(call => call.tool.startsWith("mcp__")))) {
      return await waitForAccess("Supply the authorized MCP configuration again, then resume the task.");
    }
    const item: Attempt = { attempt: prior.length + 1, started: new Date().toISOString(),
      effects: [], calls: [], check: null, turn: null, session: String(conversation.id) };
    await runtime.commit(async tx => {
      guard();
      delete (await tx.doc(EvidenceDoc, String(runtime.taskId), null)).waiting;
      if (attempt) await record(tx, runtime.taskId, attempt);
      await record(tx, runtime.taskId, item);
      return { status: "running", checkpoint: { phase: "recover", key: randomUUID() } };
    }, ctx);
    attempt = item;
    const save = async () => {
      guard();
      await runtime.commit(async tx => { await record(tx, runtime.taskId, item); return undefined; }, ctx);
    };
    const { hooks, tools } = journal(item, prior, save, guard);
    const access = grants.workspace ? await prepareWorkspace(grants.workspace, grants.write, grants.commands, hooks,
      { ...(grants.permissionMode ? { permissionMode: grants.permissionMode } : {}) }) : undefined;
    try {
      if (access && workspacePath(access.root) !== location.workspace) throw new Error("The workspace path changed.");
      let rejection: string | undefined;
      let report;
      let answer: string | undefined;
      const capture: Launch["emit"] = event => {
        if (worker && event.type === "reply_end" && event.message.stopReason === "stop") {
          answer = contentText(event.message.content).trim();
          for (const secret of [launch.apiKey, ...Object.values(launch.settings.keys)]) {
            if (secret) answer = answer.replaceAll(secret, "[hidden]");
          }
          answer = answer.slice(0, 4000);
        }
        emit(event);
      };
      try {
        report = await conversations.run(conversation, {
          ...location, prompt: prompt(input, prior, worker), model: grants.model, thinking: grants.thinking,
          write: grants.write, commands: grants.commands, trustProject: grants.trustProject,
          ...(grants.permissionMode ? { permissionMode: grants.permissionMode } : {}),
          mcp: launch.mcp ?? readMcpConfig(grants.mcpConfig), settings: launch.settings, windowLimit: launch.windowLimit,
        }, capture, signal, { journal: tools, hooks, requestId: `rill.attempt:${runtime.taskId}:${item.attempt}`, access, apiKey: launch.apiKey });
      } catch (error) { rejection = (error as Error).message; }
      guard();
      if (report) item.turn = summary(report);
      if (answer) item.answer = answer;
      if (rejection) emit({ type: "rejected", error: rejection, exitCode: 1 });
      await save();
      const passed = await verify(input, access?.root, item, signal, false);
      guard();
      const unknown = doubts(item);
      if (unknown.length) {
        item.outcome = "unknown";
        item.reason = unknown.join(" ");
      } else if (rejection || (worker && report?.reason !== "stop" && !passed) || report?.error === "Call limit reached." ||
          report?.error === "Repeated tool request." || report?.error === "Repeated tool call ID.") {
        item.outcome = "failed";
        item.reason = rejection ?? report?.error ?? "The worker ended before returning a complete answer.";
      } else if (!input.check) {
        item.outcome = "unverified";
        item.reason = "No independent check is defined for this task.";
      } else {
        item.outcome = passed ? "passed" : "failed";
        item.reason = passed ? "The task's check passed." : "The task's check did not pass.";
      }
      await finish(item);
    } finally { await access?.root.close(); }
  } catch (error) {
    if (runtime.signal.aborted) throw error;
    if (!attempt) {
      if (!worker && !signal.aborted) throw error;
      attempt = { attempt: 1, started: new Date().toISOString(), effects: [], calls: [], check: null, turn: null };
    }
    if (attempt.outcome !== "unknown") attempt.outcome = worker && !signal.aborted ? "failed" : "interrupted";
    attempt.reason = signal.aborted ? "The turn was interrupted." : "Could not finish the task. Check the workspace.";
    await finish(attempt);
  }
}
