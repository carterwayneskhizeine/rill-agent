import { randomUUID } from "node:crypto";
import type { Context } from "@earendil-works/chord/context";
import { defineDoc, defineSignal, defineTask, type TaskRuntime, type Tx } from "@earendil-works/pi-durable";
import { bool } from "@earendil-works/pi-schema";
import type { TurnEvent } from "./execute.ts";
import { doubts, journal, repairResults, summary, validEvidence, verify,
  type Attempt, type Evidence, type TaskInput } from "./task-evidence.ts";

export type TaskGrants = {
  command: "run" | "resume";
  workspace: string | null;
  write: boolean;
  commands: readonly string[];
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
  check: () => void;
  cancelled: () => boolean;
};

// Keep evidence available even when Durable retires the live checkpoint.
export const EvidenceDoc = defineDoc<Evidence>({
  kind: "rill.evidence", version: 1, scope: "session",
  initial: () => ({ attempts: [] }),
  checkpointWhen: (_, __, info) => info.deltasSinceBase >= 16,
});
export const Continue = defineSignal({ name: "rill.continue", version: 1, schema: bool() });
export type Checkpoint = { phase: "start" } | { phase: "recover"; key: string };
type Runtime = TaskRuntime<TaskInput, Checkpoint, number, object>;

async function record(tx: Tx, attempt: Attempt) {
  if (!validEvidence({ attempts: [attempt] })) throw new Error("Invalid task evidence.");
  const doc = await tx.doc(EvidenceDoc);
  doc.attempts[attempt.attempt - 1] = structuredClone(attempt);
}

export function definition(launch?: Launch) {
  return defineTask<TaskInput, Checkpoint, number>({
    name: "rill.task", version: 1,
    initial: () => ({ phase: "start" }),
    phases: {
      start: (task, runtime, ctx) => work(task.input, runtime, ctx, launch, []),
      recover: async (task, runtime, ctx) => {
        const doc = await runtime.snapshot(EvidenceDoc, ctx);
        if (!doc?.attempts.length) throw new Error("Missing recovery evidence.");
        await work(task.input, runtime, ctx, launch, structuredClone(doc.attempts));
      },
    },
    abort: async (_, runtime, ctx) => {
      await runtime.commit(async tx => {
        const doc = await tx.doc(EvidenceDoc);
        const last = doc.attempts.at(-1);
        if (last && !last.outcome) {
          last.outcome = "cancelled";
          last.reason = "Cancelled. Check any operation that was in progress.";
          for (const item of last.effects) item.outcome ??= "unknown";
          for (const item of last.calls) {
            if (item.phase === "started" && item.tool.startsWith("mcp__")) item.outcome = "unknown";
          }
        }
        return { status: "terminal", outcome: { status: "aborted" } };
      }, ctx);
    },
  });
}

function prompt(input: TaskInput, prior: Attempt[]) {
  const lines = [input.goal, "", "This is a saved Rill task."];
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

async function work(input: TaskInput, runtime: Runtime, ctx: Context, launch: Launch | undefined, prior: Attempt[]) {
  if (!launch) throw new Error("Task execution needs current permissions.");
  const { grants, emit } = launch;
  const { prepareWorkspace, executeTurn } = await import("./execute.ts");
  const signal = AbortSignal.any([runtime.signal, launch.interrupt]);
  const guard = () => {
    signal.throwIfAborted();
    launch.check();
  };
  const location = { cwd: input.cwd, workspace: grants.workspace ?? undefined };
  let attempt = prior.at(-1);
  const finish = async (item: Attempt) => {
    const key = randomUUID();
    await runtime.commit(async tx => {
      await record(tx, item);
      if (item.outcome === "passed") {
        return { status: "terminal", outcome: { status: "completed", result: item.attempt } };
      }
      return { status: "sleeping", checkpoint: { phase: "recover", key }, signals: [Continue.key(key)] };
    }, ctx);
  };
  try {
    guard();
    let session: string | undefined;
    if (attempt) {
      const last = attempt;
      const { withSessionRepair, hasSessionFile } = await import("./session.ts");
      const done = await withSessionRepair(last.session, location, guard, async repair => {
        guard();
        const access = grants.workspace ? await prepareWorkspace(grants.workspace) : undefined;
        try {
          const passed = await verify(input, access?.root, last, signal, grants.write);
          guard();
          repair(repairResults(last));
          const unresolved = doubts(last);
          if (unresolved.length || last.outcome === "unknown") {
            last.outcome = "unknown";
            if (unresolved.length) last.reason = unresolved.join(" ");
            if (!grants.acceptUnknown) return true;
            for (const entry of [...last.effects, ...last.calls]) {
              if (entry.outcome === "unknown") entry.accepted = true;
            }
          } else if (passed && (!last.outcome || last.outcome === "interrupted")) {
            last.outcome = "passed";
            last.reason = "verified after the process exited";
            return true;
          }
          if (!last.outcome) {
            last.outcome = "interrupted";
            last.reason = "The attempt was interrupted and its check did not pass.";
          }
          return false;
        } finally { await access?.root.close(); }
      });
      guard();
      if (done) return await finish(last);
      if (last.session && hasSessionFile(last.session, location)) session = last.session;
    }

    const item: Attempt = { attempt: prior.length + 1, started: new Date().toISOString(),
      effects: [], calls: [], check: null, turn: null, ...(session ? { session } : {}) };
    // Commit the recovery path BEFORE a model request. A restart never enters
    // the middle of executeTurn, even when the process died inside a tool.
    await runtime.commit(async tx => {
      guard();
      if (attempt) await record(tx, attempt);
      await record(tx, item);
      return { status: "running", checkpoint: { phase: "recover", key: randomUUID() } };
    }, ctx);
    attempt = item;
    const save = async () => {
      guard();
      await runtime.commit(async tx => { await record(tx, item); return undefined; }, ctx);
    };
    const { piAdapter } = await import("../../ai/src/pi-model.ts");
    const { readMcpConfig } = await import("./mcp.ts");
    const { isBatchRefusal } = await import("./turn.ts");
    const { hooks, tools } = journal(item, prior, save, guard);
    const access = grants.workspace ? await prepareWorkspace(grants.workspace, grants.write, grants.commands, hooks) : undefined;
    try {
      guard();
      let rejection: string | undefined;
      let error: string | undefined;
      await executeTurn(piAdapter(grants.thinking), {
        model: grants.model, prompt: prompt(input, prior), signal, workspace: access,
        mcp: readMcpConfig(grants.mcpConfig), trustProject: grants.trustProject,
        session: {
          cwd: input.cwd, id: session, useSavedModel: false, waitForLock: !!session,
          beforeSessionWrite: guard, onOpen: async id => { item.session = id; await save(); guard(); },
        },
        toolJournal: tools,
      }, event => {
        if (event.type === "finish") {
          item.turn = summary(event.report);
          if (event.report.reason === "error") error = event.report.error ?? "unknown error";
        }
        if (event.type === "rejected") rejection = event.error;
        emit(event);
      });
      guard();
      await save();
      const passed = await verify(input, access?.root, item, signal, false);
      guard();
      const unknown = doubts(item);
      const detail = error ? " The turn ended with an error: " + error : "";
      if (unknown.length) {
        item.outcome = "unknown";
        item.reason = unknown.join(" ");
      } else if (rejection || isBatchRefusal(error)) {
        item.outcome = "failed";
        item.reason = rejection ?? error!;
      } else if (!input.check) {
        item.outcome = "unverified";
        item.reason = "No check is defined for this task, so the result was not verified." + detail;
      } else {
        item.outcome = passed ? "passed" : "failed";
        item.reason = passed ? "The turn ended and the task's check passed." : "The task's check did not pass." + detail;
      }
      await finish(item);
    } finally { await access?.root.close(); }
  } catch (error) {
    // abortTask joins this phase. Let Durable signal it and run the abort
    // handler instead of committing a competing result during cancellation.
    if (launch.cancelled() && !runtime.signal.aborted) {
      await new Promise(resolve => runtime.signal.addEventListener("abort", resolve, { once: true }));
    }
    if (runtime.signal.aborted) throw error;
    // A busy transcript or failed setup cannot authorize another turn.
    // Preserve unresolved effects and park until an explicit resume.
    if (!attempt) {
      if (!signal.aborted) throw error;
      attempt = { attempt: 1, started: new Date().toISOString(), effects: [], calls: [], check: null, turn: null };
    }
    if (attempt.outcome !== "unknown") attempt.outcome = "interrupted";
    attempt.reason = signal.aborted ? "The turn was interrupted." : "Could not finish the task. Check the workspace and linked session.";
    await finish(attempt);
  }
}
