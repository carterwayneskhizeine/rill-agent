// Route A: run an existing Rill saved task in a detached background process.
// The wrapper only chooses `run` or `resume`, starts the existing
// `rill task` entry point, and reads the task record for status. The task
// record, session, turn entry point and check remain Rill's own.
//
// Usage:
//   node background.ts start ID [rill task flags...]
//   node background.ts status ID
//   node background.ts wait ID [--timeout MS]
//   node background.ts cancel ID
//   node background.ts list
import { spawn } from "node:child_process";
import { closeSync, existsSync, mkdirSync, openSync, readFileSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { listTasks, readTask, TaskStoreError, type TaskView } from "../../../packages/agent/src/task-store.ts";
import { cancelTask } from "../../../packages/agent/src/task-cancel.ts";

const launcher = fileURLToPath(new URL("../../../rill", import.meta.url));
const logDirectory = join(homedir(), ".rill", "background");

function logFile(id: string): string {
  return join(logDirectory, id + ".log");
}

function workerFile(id: string): string {
  return join(logDirectory, id + ".json");
}

interface WorkerRecord { pid: number; started: string; action: string; log: string }

function readWorker(id: string): WorkerRecord | undefined {
  const file = workerFile(id);
  if (!existsSync(file)) return undefined;
  try { return JSON.parse(readFileSync(file, "utf8")) as WorkerRecord; } catch { return undefined; }
}

function pidAlive(pid: number): boolean {
  try { process.kill(pid, 0); return true; } catch { return false; }
}

// The background wrapper keeps one small file beside the log for the worker
// process it started. The task record stays the authority for task state;
// this file only says which OS process the wrapper launched and whether it
// still exists.
function workerStatus(id: string) {
  const record = readWorker(id);
  return record === undefined ? null : {
    pid: record.pid, started: record.started, action: record.action, log: record.log,
    live: pidAlive(record.pid),
  };
}

function statusOf(view: TaskView) {
  const latest = view.attempts.at(-1);
  return {
    id: view.id, requestId: view.requestId, state: view.state, goal: view.goal.split("\n")[0],
    workspace: view.workspace, taskCheck: view.check, check: latest?.check ?? null,
    outcome: latest?.outcome ?? null, reason: latest?.reason ?? null,
    cancelled: view.cancelled, remaining: view.remaining, attempts: view.attempts.length,
    attempt: latest === undefined ? null : {
      attempt: latest.attempt, started: latest.started, pid: latest.owner.pid, live: latest.live,
      session: latest.session ?? null, outcome: latest.outcome ?? null, reason: latest.reason ?? null,
      check: latest.check ?? null, turn: latest.turn ?? null,
    },
    progress: latest === undefined ? { effects: 0, savedEffects: 0, calls: 0, endedCalls: 0 } : {
      effects: latest.effects.length,
      savedEffects: latest.effects.filter(effect => effect.phase === "saved").length,
      calls: latest.calls.length,
      endedCalls: latest.calls.filter(call => call.phase === "ended").length,
    },
    log: existsSync(logFile(view.id)) ? logFile(view.id) : null,
    worker: workerStatus(view.id),
  };
}

function start(id: string, flags: string[]) {
  const view = readTask(id);
  if (view.state === "running") {
    const current = statusOf(view);
    console.log(JSON.stringify({ ...current, started: false, reason: "already running" }));
    return 0;
  }
  if (view.state === "complete" || view.state === "cancelled") {
    console.log(JSON.stringify({ ...statusOf(view), started: false, reason: `the task is ${view.state}` }));
    return 0;
  }
  const action = view.state === "pending" ? "run" : "resume";
  mkdirSync(logDirectory, { recursive: true, mode: 0o700 });
  const log = logFile(id);
  const fd = openSync(log, "a", 0o600);
  let child;
  try {
    child = spawn(launcher, ["task", action, id, ...flags], {
      cwd: process.cwd(), env: process.env, detached: true, stdio: ["ignore", fd, fd],
    });
  } finally {
    closeSync(fd);
  }
  child.unref();
  const record: WorkerRecord = { pid: child.pid!, started: new Date().toISOString(), action, log };
  writeFileSync(workerFile(id), JSON.stringify(record), { mode: 0o600 });
  console.log(JSON.stringify({
    id, requestId: view.requestId, state: view.state, action, started: true, pid: child.pid, log,
  }));
  return 0;
}

async function wait(id: string, timeoutMs: number) {
  const deadline = Date.now() + timeoutMs;
  for (;;) {
    const view = readTask(id);
    const worker = workerStatus(id);
    const workerLive = worker?.live === true;
    // A worker that was just started may still be opening the task; a worker
    // that finished may still be exiting. Wait for the wrapper's process and
    // the task record to agree, while a derived `running` state is never
    // final even when the record came from another process.
    if (!workerLive && view.state !== "running") {
      const output = statusOf(view);
      console.log(JSON.stringify(output));
      return view.state === "complete" ? 0 : view.state === "cancelled" || view.state === "interrupted" ? 130 : 1;
    }
    if (Date.now() > deadline) {
      console.log(JSON.stringify({ ...statusOf(view), timedOut: true }));
      return 124;
    }
    await new Promise<void>(resolve => setTimeout(resolve, 150));
  }
}

function parseWait(args: string[]): number {
  let timeout = 30_000;
  for (let index = 0; index < args.length; index++) {
    if (args[index] === "--timeout") {
      timeout = Number(args[index + 1]);
      index++;
    }
  }
  if (!Number.isSafeInteger(timeout) || timeout < 1) throw new TaskStoreError("Use --timeout with a positive number of milliseconds.", "usage");
  return timeout;
}

async function main() {
  const [command, id, ...rest] = process.argv.slice(2);
  try {
    switch (command) {
      case "start":
        if (!id) throw new TaskStoreError("Use background.ts start ID [flags].", "usage");
        return start(id, rest);
      case "status":
        if (!id) throw new TaskStoreError("Use background.ts status ID.", "usage");
        console.log(JSON.stringify(statusOf(readTask(id))));
        return 0;
      case "wait":
        if (!id) throw new TaskStoreError("Use background.ts wait ID [--timeout MS].", "usage");
        return await wait(id, parseWait(rest));
      case "cancel":
        if (!id) throw new TaskStoreError("Use background.ts cancel ID.", "usage");
        await cancelTask(id);
        console.log(JSON.stringify(statusOf(readTask(id))));
        return 0;
      case "list":
        console.log(JSON.stringify(listTasks()));
        return 0;
      default:
        console.error("Usage: background.ts start|status|wait|cancel|list ...");
        return 2;
    }
  } catch (error) {
    if (error instanceof TaskStoreError) {
      console.error(error.message);
      return error.kind === "usage" || error.kind === "refused" ? 2 : 1;
    }
    console.error(error instanceof Error ? error.message : "Cannot complete the background command.");
    return 1;
  }
}

process.exitCode = await main();
