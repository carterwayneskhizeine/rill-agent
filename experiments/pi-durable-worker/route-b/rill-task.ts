// Route B custom task: Pi Durable schedules one durable task per Rill task
// run, while the existing Rill `rill task` process performs the execution,
// check and recovery. The Rill task record stays the authority for whether a
// write happened, which attempt ran and whether the check passed.
import { spawn, type ChildProcess } from "node:child_process";
import { closeSync, mkdirSync, openSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { defineTask } from "@earendil-works/pi-durable";
import { readTask, type TaskView } from "../../../packages/agent/src/task-store.ts";

export interface RillTaskInput {
  rillTaskId: string;
  requestId: string;
  mode: "start" | "resume";
}

export interface RillTaskStep {
  phase: "run";
  resumes: number;
  spawns: number;
  action?: { command: "run" | "resume"; beforeSeq: number };
}

export interface RillTaskResult {
  rillTaskId: string;
  rillState: string;
  outcome: string | null;
  reason: string;
  attempt: number | null;
  session: string | null;
  check: unknown;
  remaining: string[];
}

export interface SchedulerGrants {
  write: boolean;
  commands: readonly string[];
  model?: string;
  thinking?: string;
  mcpConfig?: string;
  trustProject?: boolean;
  acceptUnknown?: boolean;
}

export interface SchedulerDeps {
  launcher: string;
  grants: SchedulerGrants;
  logDirectory: string;
  pollMs: number;
  maxResumes: number;
  maxSpawns: number;
}

function readView(id: string): TaskView | undefined {
  try {
    return readTask(id);
  } catch {
    return undefined;
  }
}

export function rillSnapshot(view: TaskView): RillTaskResult {
  const latest = view.attempts.at(-1);
  return {
    rillTaskId: view.id, rillState: view.state, outcome: latest?.outcome ?? null,
    reason: latest?.reason ?? "", attempt: latest?.attempt ?? null, session: view.session,
    check: latest?.check ?? null, remaining: view.remaining,
  };
}

function isTerminal(view: TaskView): boolean {
  return ["complete", "failed", "unverified", "unknown", "cancelled"].includes(view.state);
}

function terminalOutcome(view: TaskView) {
  const result = rillSnapshot(view);
  if (view.state === "complete") return { status: "completed" as const, result };
  if (view.state === "cancelled") {
    return {
      status: "aborted" as const,
      reason: result.reason || "Cancelled by the owner.",
      result,
    };
  }
  return {
    status: "failed" as const,
    error: {
      message: result.reason || `The Rill task ended ${view.state}.`,
      detail: result as unknown as Record<string, never>,
    },
    result,
  };
}

function grantArgs(deps: SchedulerDeps, command: "run" | "resume", view: TaskView): string[] {
  const args: string[] = [];
  const workspace = view.workspace;
  if (workspace !== null) args.push("--workspace", workspace);
  if (workspace !== null && deps.grants.write) args.push("--allow-write");
  if (workspace !== null) {
    for (const commandText of deps.grants.commands) args.push("--allow-bash", commandText);
  }
  if (deps.grants.model) args.push("--model", deps.grants.model);
  if (deps.grants.thinking) args.push("--thinking", deps.grants.thinking);
  if (deps.grants.mcpConfig) args.push("--mcp-config", deps.grants.mcpConfig);
  if (workspace !== null && deps.grants.trustProject) args.push("--trust-project");
  if (command === "resume" && deps.grants.acceptUnknown) args.push("--accept-unknown");
  return args;
}

function logTail(path: string): string {
  try {
    return readFileSync(path, "utf8").trim().split("\n").slice(-2).join(" ").slice(0, 400);
  } catch {
    return "";
  }
}

function spawnWorker(deps: SchedulerDeps, command: "run" | "resume", view: TaskView) {
  mkdirSync(deps.logDirectory, { recursive: true, mode: 0o700 });
  const log = join(deps.logDirectory, view.id + ".log");
  const fd = openSync(log, "a", 0o600);
  let child: ChildProcess;
  try {
    child = spawn(deps.launcher, ["task", command, view.id, ...grantArgs(deps, command, view)], {
      cwd: process.cwd(), env: process.env, detached: true, stdio: ["ignore", fd, fd],
    });
  } finally {
    closeSync(fd);
  }
  child.unref();
  return { child, log };
}

interface WorkerExit { code: number | null; signal: NodeJS.Signals | null }

function waitForWorker(child: ChildProcess, signal: AbortSignal): Promise<WorkerExit> {
  return new Promise((resolve, reject) => {
    let finished = false;
    const cleanup = () => {
      child.removeListener("exit", onExit);
      signal.removeEventListener("abort", onAbort);
    };
    const onExit = (code: number | null, exitSignal: NodeJS.Signals | null) => {
      if (finished) return;
      finished = true;
      cleanup();
      resolve({ code, signal: exitSignal });
    };
    const onAbort = () => {
      if (finished) return;
      finished = true;
      cleanup();
      reject(new Error("The Rill worker wait was interrupted."));
    };
    child.once("exit", onExit);
    if (signal.aborted) { onAbort(); return; }
    signal.addEventListener("abort", onAbort, { once: true });
  });
}

function delay(ms: number) {
  return new Promise<void>(resolve => setTimeout(resolve, ms));
}

async function waitWhileRunning(id: string, signal: AbortSignal, pollMs: number) {
  for (;;) {
    const view = readView(id);
    if (view?.state !== "running") return;
    if (signal.aborted) throw new Error("The Rill worker wait was interrupted.");
    await delay(pollMs);
  }
}

export function makeRillTask(deps: SchedulerDeps) {
  return defineTask<RillTaskInput, RillTaskStep, RillTaskResult>({
    name: "rill.saved-task",
    version: 1,
    initial: () => ({ phase: "run", resumes: 0, spawns: 0 }),
    phases: {
      async run(task, runtime, context) {
        const id = task.input.rillTaskId;
        let checkpoint = task.state.checkpoint;
        for (;;) {
          const view = readView(id);
          if (view === undefined) {
            await runtime.commit(() => ({
              status: "terminal",
              outcome: { status: "failed", error: { message: `The linked Rill task ${id} could not be read.` } },
            }), context);
            return;
          }
          if (runtime.signal.aborted) throw new Error("The Rill worker wait was interrupted.");

          if (view.state === "running") {
            await waitWhileRunning(id, runtime.signal, deps.pollMs);
            continue;
          }

          if (isTerminal(view)) {
            // An owner-created resume Durable task starts a new Rill attempt
            // even when the Rill task currently holds an earlier failed or
            // unverified attempt's outcome.
            if (checkpoint.action === undefined && task.input.mode === "resume" &&
                ["failed", "unverified", "unknown"].includes(view.state)) {
              const next: RillTaskStep = {
                phase: "run", resumes: checkpoint.resumes, spawns: 1,
                action: { command: "resume", beforeSeq: view.lastSeq },
              };
              await runtime.commit(() => ({ status: "running", checkpoint: next }), context);
              checkpoint = next;
              const { child, log } = spawnWorker(deps, "resume", view);
              const exit = await waitForWorker(child, runtime.signal);
              const after = readView(id);
              if (after !== undefined && after.lastSeq === view.lastSeq && after.state === view.state &&
                  (exit.code !== 0 || exit.signal !== null)) {
                await runtime.commit(() => ({
                  status: "terminal",
                  outcome: {
                    status: "failed",
                    error: {
                      message: `The Rill worker exited (${exit.code ?? exit.signal}) without changing the task. ${logTail(log)}`,
                      detail: rillSnapshot(after) as unknown as Record<string, never>,
                    },
                    result: rillSnapshot(after),
                  },
                }), context);
                return;
              }
              continue;
            }
            // A committed launch whose Rill record never progressed is retried
            // a bounded number of times; every other terminal result is final.
            if (checkpoint.action !== undefined && view.lastSeq === checkpoint.action.beforeSeq &&
                checkpoint.spawns < deps.maxSpawns) {
              const command = checkpoint.action.command;
              const next: RillTaskStep = {
                phase: "run", resumes: checkpoint.resumes, spawns: checkpoint.spawns + 1,
                action: { command, beforeSeq: view.lastSeq },
              };
              await runtime.commit(() => ({ status: "running", checkpoint: next }), context);
              checkpoint = next;
              const { child, log } = spawnWorker(deps, command, view);
              const exit = await waitForWorker(child, runtime.signal);
              const after = readView(id);
              if (after !== undefined && after.lastSeq === view.lastSeq && after.state === view.state &&
                  (exit.code !== 0 || exit.signal !== null)) {
                await runtime.commit(() => ({
                  status: "terminal",
                  outcome: {
                    status: "failed",
                    error: {
                      message: `The Rill worker exited (${exit.code ?? exit.signal}) without changing the task. ${logTail(log)}`,
                      detail: rillSnapshot(after) as unknown as Record<string, never>,
                    },
                    result: rillSnapshot(after),
                  },
                }), context);
                return;
              }
              continue;
            }
            await runtime.commit(() => ({ status: "terminal", outcome: terminalOutcome(view) }), context);
            return;
          }

          let command: "run" | "resume";
          if (view.state === "pending") {
            if (task.input.mode === "resume" && checkpoint.action === undefined) {
              await runtime.commit(() => ({
                status: "terminal",
                outcome: {
                  status: "failed",
                  error: { message: "The Rill task has not started; use a start task to run it." },
                },
              }), context);
              return;
            }
            command = "run";
          } else if (view.state === "interrupted") {
            if (checkpoint.action !== undefined && view.lastSeq !== checkpoint.action.beforeSeq) {
              // The worker wrote records and then died: count the crash, clear
              // the launch intent, and resume through Rill's recovery below.
              const resumes = checkpoint.resumes + 1;
              if (resumes > deps.maxResumes) {
                await runtime.commit(() => ({
                  status: "terminal",
                  outcome: {
                    status: "failed",
                    error: {
                      message: `The Rill worker was interrupted ${resumes} times without finishing.`,
                      detail: rillSnapshot(view) as unknown as Record<string, never>,
                    },
                    result: rillSnapshot(view),
                  },
                }), context);
                return;
              }
              const next: RillTaskStep = { phase: "run", resumes, spawns: 0 };
              await runtime.commit(() => ({ status: "running", checkpoint: next }), context);
              checkpoint = next;
              continue;
            }
            if (checkpoint.action === undefined && checkpoint.resumes >= deps.maxResumes) {
              await runtime.commit(() => ({
                status: "terminal",
                outcome: {
                  status: "failed",
                  error: {
                    message: `The Rill worker was interrupted ${checkpoint.resumes} times without finishing.`,
                    detail: rillSnapshot(view) as unknown as Record<string, never>,
                  },
                  result: rillSnapshot(view),
                },
              }), context);
              return;
            }
            command = "resume";
          } else {
            await runtime.commit(() => ({
              status: "terminal",
              outcome: {
                status: "failed",
                error: { message: `Unexpected Rill task state ${view.state}.`, detail: rillSnapshot(view) as unknown as Record<string, never> },
              },
            }), context);
            return;
          }

          // Retry a committed launch that never reached the Rill record.
          if (checkpoint.action !== undefined) {
            if (view.lastSeq === checkpoint.action.beforeSeq) {
              if (checkpoint.spawns >= deps.maxSpawns) {
                await runtime.commit(() => ({
                  status: "terminal",
                  outcome: {
                    status: "failed",
                    error: {
                      message: `The Rill worker did not start after ${checkpoint.spawns} launches.`,
                      detail: rillSnapshot(view) as unknown as Record<string, never>,
                    },
                    result: rillSnapshot(view),
                  },
                }), context);
                return;
              }
              command = checkpoint.action.command;
            } else if (view.state === "interrupted") {
              // Handled above only when the record progressed; this branch is
              // a defensive stop for an inconsistent record.
              await runtime.commit(() => ({
                status: "terminal",
                outcome: { status: "failed", error: { message: "The Rill task record changed unexpectedly." } },
              }), context);
              return;
            }
          }
          const next: RillTaskStep = {
            phase: "run", resumes: checkpoint.resumes,
            spawns: checkpoint.action?.command === command && view.lastSeq === checkpoint.action.beforeSeq
              ? checkpoint.spawns + 1 : 1,
            action: { command, beforeSeq: view.lastSeq },
          };
          await runtime.commit(() => ({ status: "running", checkpoint: next }), context);
          checkpoint = next;
          const { child, log } = spawnWorker(deps, command, view);
          const exit = await waitForWorker(child, runtime.signal);
          const after = readView(id);
          if (after !== undefined && after.lastSeq === view.lastSeq && after.state === view.state &&
              (exit.code !== 0 || exit.signal !== null)) {
            await runtime.commit(() => ({
              status: "terminal",
              outcome: {
                status: "failed",
                error: {
                  message: `The Rill worker exited (${exit.code ?? exit.signal}) without changing the task. ${logTail(log)}`,
                  detail: rillSnapshot(after) as unknown as Record<string, never>,
                },
                result: rillSnapshot(after),
              },
            }), context);
            return;
          }
        }
      },
    },
    async abort(task, runtime, context) {
      const id = task.input.rillTaskId;
      const { cancelTask } = await import("../../../packages/agent/src/task-cancel.ts");
      let view = readView(id);
      if (view !== undefined && !["complete", "cancelled"].includes(view.state)) {
        await cancelTask(id).catch(() => {});
        // Give the Rill worker's 500 ms cancel poll time to end its turn and
        // answer the cancel record before the Durable task reports aborted.
        for (let round = 0; round < 60; round++) {
          view = readView(id);
          if (view === undefined) break;
          const live = view.attempts.some(attempt => attempt.outcome === undefined && attempt.live);
          if (!live && view.cancelled) break;
          await delay(100);
        }
      }
      view = readView(id);
      await runtime.commit(() => ({
        status: "terminal",
        outcome: {
          status: "aborted",
          reason: "Cancelled by the owner.",
          ...(view === undefined ? {} : { result: rillSnapshot(view) }),
        },
      }), context);
    },
  });
}
