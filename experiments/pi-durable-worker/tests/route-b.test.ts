// Route B acceptance tests: Pi Durable schedules and recovers custom tasks
// while the existing Rill task runner executes, checks and recovers each
// attempt. Every test uses a temporary home, a synthetic workspace and the
// scripted provider; session lock waits are left real.
import assert from "node:assert/strict";
import { existsSync, mkdirSync, readFileSync, readdirSync, statSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { spawnSync } from "node:child_process";
import { test } from "node:test";
import {
  clearWorkerConfig, createTask, digest, envFor, makeHome, pidAlive, readSessionText,
  requestsOf, runModel, runRillTask, runRouteA, runRouteB, startRouteB,
  waitUntil, writeScenario, writeWorkerConfig, type Home,
} from "./helpers.ts";

const writeOnce = { batches: [[{ name: "write", args: { path: "out.txt", content: "task content" } }]] };

function hostHarness(t: { after(fn: () => void): void }) {
  const pids: number[] = [];
  t.after(() => {
    for (const pid of pids) { try { process.kill(pid, "SIGKILL"); } catch { /* already gone */ } }
  });
  function start(h: Home, flags: string[] = [], env: Record<string, string> = {}) {
    const result = runRouteB(h, ["host-start", ...flags], env);
    assert.equal(result.code, 0, result.stderr + result.stdout);
    pids.push(result.json.pid);
    return result.json as { pid: number; socket: string; grants: Record<string, unknown> };
  }
  return { start, pids };
}

function sqliteTasks(h: Home): any[] {
  const db = new DatabaseSync(join(h.home, ".rill", "pi-durable-experiment", "scheduler.sqlite"), { readOnly: true });
  try {
    return db.prepare("SELECT record FROM tasks ORDER BY id").all()
      .map(row => JSON.parse(String((row as { record: string }).record)));
  } finally {
    db.close();
  }
}

test("normal background task, main chat isolation and independent result check", { timeout: 60_000 }, async t => {
  const h = makeHome(t);
  const hosts = hostHarness(t);
  const release = join(h.home, "release");
  const marker = join(h.home, "held");
  writeScenario(h, "worker", { ...writeOnce, hold: [1], holdRelease: release, holdMarker: marker });
  hosts.start(h, ["--allow-write"]);

  const enqueued = runRouteB(h, ["enqueue", "--workspace", "work", "--request-id", "rid-normal",
    "--expect", "out.txt=task content", "Write the file"]);
  assert.equal(enqueued.code, 0, enqueued.stderr);
  assert.equal(enqueued.json.durableCreated, true);
  assert.equal(enqueued.json.rillCreated, true);
  const durableId = enqueued.json.taskId as string;
  const rillId = enqueued.json.rillTaskId as string;
  assert.match(rillId, /^[0-9a-f]{12}$/);
  waitUntil(() => existsSync(marker), 20_000, "the held worker request");

  const status = runRouteB(h, ["status", "--durable-id", durableId]);
  assert.equal(status.code, 0, status.stderr);
  assert.equal(status.json.durable.kind, "rill.saved-task");
  assert.equal(status.json.durable.status, "running");
  assert.equal(status.json.durable.checkpoint.action.command, "run");
  assert.equal(status.json.rill.state, "running");
  assert.equal(status.json.worker.live, true);
  const workerPid = status.json.worker.pid as number;

  const mainScenario = writeScenario(h, "main", { final: "Main reply." });
  const mainLog = join(h.home, "main-requests.jsonl");
  const main = runModel(h, ["--new-session", "--model", "deepseek/deepseek-flash", "hello main"],
    envFor(h, mainScenario, mainLog));
  assert.equal(main.code, 0, main.stderr);
  assert.match(main.stdout, /Main reply\./);
  const mainSession = main.json.sessionId as string;
  const taskSession = status.json.rill.attempt.session as string;
  assert.notEqual(taskSession, mainSession);
  assert.match(readSessionText(h.home, taskSession), /Write the file/);
  assert.doesNotMatch(readSessionText(h.home, taskSession), /hello main/);
  assert.match(readSessionText(h.home, mainSession), /hello main/);
  assert.doesNotMatch(readSessionText(h.home, mainSession), /Write the file/);
  assert.equal(existsSync(release), false, "the worker stayed held while the main turn ran");

  writeFileSync(release, "go");
  const waited = runRouteB(h, ["wait", "--durable-id", durableId, "--timeout", "20000"]);
  assert.equal(waited.code, 0, waited.stderr);
  assert.equal(waited.json.durable.status, "terminal");
  assert.equal(waited.json.durable.outcome.status, "completed");
  assert.equal(waited.json.durable.outcome.result.rillState, "complete");
  assert.equal(waited.json.rill.state, "complete");
  assert.equal(waited.json.rill.attempts, 1);
  assert.equal(readFileSync(join(h.workspace, "out.txt"), "utf8"), "task content");
  assert.equal(pidAlive(workerPid), false);
  const kinds = new Set(sqliteTasks(h).map(record => record.kind));
  assert.deepEqual([...kinds], ["rill.saved-task"], "Durable ran the custom task, not its generation loop");

  // A new process can query the saved result by request ID.
  const later = runRouteB(h, ["status", "--request-id", "rid-normal"]);
  assert.equal(later.code, 0, later.stderr);
  assert.equal(later.json.durable.status, "terminal");
  assert.equal(later.json.rill.state, "complete");
  runRouteB(h, ["host-stop"]);
});

test("repeated enqueue with one request ID creates one task and one executor", { timeout: 40_000 }, async t => {
  const h = makeHome(t);
  const hosts = hostHarness(t);
  const release = join(h.home, "release");
  const marker = join(h.home, "held");
  writeScenario(h, "worker", { ...writeOnce, hold: [1], holdRelease: release, holdMarker: marker });
  hosts.start(h, ["--allow-write"]);

  const first = runRouteB(h, ["enqueue", "--workspace", "work", "--request-id", "rid-repeat",
    "--expect", "out.txt=task content", "Write the file"]);
  assert.equal(first.code, 0, first.stderr);
  waitUntil(() => existsSync(marker), 20_000, "the held request");
  const second = runRouteB(h, ["enqueue", "--workspace", "work", "--request-id", "rid-repeat",
    "--expect", "out.txt=task content", "Write the file"]);
  assert.equal(second.code, 0, second.stderr);
  assert.equal(second.json.taskId, first.json.taskId);
  assert.equal(second.json.rillTaskId, first.json.rillTaskId);
  assert.equal(second.json.durableCreated, false);
  assert.equal(second.json.rillCreated, false);
  assert.equal(readdirSync(h.taskDir).filter(name => name.endsWith(".jsonl")).length, 1);
  assert.equal(requestsOf(h.requests).length, 1, "no second worker started");
  assert.equal(sqliteTasks(h).length, 1);

  writeFileSync(release, "go");
  const waited = runRouteB(h, ["wait", "--request-id", "rid-repeat", "--timeout", "20000"]);
  assert.equal(waited.code, 0, waited.stderr);
  assert.equal(waited.json.rill.attempts, 1);
  assert.equal(requestsOf(h.requests).length, 2);
  assert.equal(readFileSync(join(h.workspace, "out.txt"), "utf8"), "task content");
  runRouteB(h, ["host-stop"]);
});

test("single writer lock refuses a second scheduler; background task waits without a host", { timeout: 40_000 }, async t => {
  const h = makeHome(t, writeOnce);
  const hosts = hostHarness(t);
  hosts.start(h, ["--allow-write"]);
  const second = runRouteB(h, ["host-start", "--allow-write"]);
  assert.notEqual(second.code, 0);
  assert.match(second.stderr + second.stdout, /Another scheduler process/);
  const ping = runRouteB(h, ["list"]);
  assert.equal(ping.code, 0, ping.stderr);
  runRouteB(h, ["host-stop"]);

  // A separate home proves a Durable task marked background is only stored
  // work: no OS process runs it until a scheduler opens the storage.
  const idle = makeHome(t, writeOnce);
  const pendingScript = new URL("../route-b/create-pending.ts", import.meta.url);
  const created = spawnSync(process.execPath, [pendingScript.pathname, "--workspace", "work",
    "--request-id", "rid-idle", "--expect", "out.txt=task content", "Write the file"], {
    cwd: idle.home, encoding: "utf8", env: idle.env, timeout: 20_000,
  });
  assert.equal(created.status, 0, created.stderr);
  const createdJson = JSON.parse(created.stdout.trim().split("\n").at(-1)!);
  const idleHosts = hostHarness(t);
  await new Promise<void>(resolve => setTimeout(resolve, 800));
  assert.equal(existsSync(join(idle.workspace, "out.txt")), false, "nothing ran without a host process");
  assert.equal(runRillTask(idle, ["show", createdJson.rillTaskId]).json.state, "pending");
  const stored = sqliteTasks(idle);
  assert.equal(stored.length, 1);
  assert.equal(stored[0].state.status, "pending");
  assert.equal(stored[0].background, true);

  idleHosts.start(idle, ["--allow-write"]);
  const waited = runRouteB(idle, ["wait", "--request-id", "rid-idle", "--timeout", "20000"]);
  assert.equal(waited.code, 0, waited.stderr);
  assert.equal(waited.json.rill.state, "complete");
  assert.equal(readFileSync(join(idle.workspace, "out.txt"), "utf8"), "task content");
  runRouteB(idle, ["host-stop"]);
});

test("SIGKILL before the write recovers through Rill and Durable", { timeout: 70_000 }, async t => {
  const h = makeHome(t);
  const hosts = hostHarness(t);
  writeScenario(h, "worker", writeOnce);
  const signal = join(h.home, "killed");
  writeWorkerConfig(h, { killMode: "before-rename", signalFile: signal });
  hosts.start(h, ["--allow-write"]);

  const enqueued = runRouteB(h, ["enqueue", "--workspace", "work", "--request-id", "rid-before",
    "--expect", "out.txt=task content", "Write the file"]);
  assert.equal(enqueued.code, 0, enqueued.stderr);
  waitUntil(() => existsSync(signal), 20_000, "the before-rename kill");
  assert.equal(readFileSync(signal, "utf8"), "before-rename");
  const waited = runRouteB(h, ["wait", "--request-id", "rid-before", "--timeout", "45000"]);
  assert.equal(waited.code, 0, waited.stderr);
  assert.equal(waited.json.durable.outcome.status, "completed");
  assert.equal(waited.json.rill.state, "complete");
  assert.equal(waited.json.rill.attempts, 2);
  assert.equal(readFileSync(join(h.workspace, "out.txt"), "utf8"), "task content");
  const show = runRillTask(h, ["show", enqueued.json.rillTaskId]).json;
  assert.equal(show.attempts[0].effects[0].outcome, "not-applied");
  assert.equal(show.attempts[1].outcome, "passed");
  assert.equal(readdirSync(h.workspace).some(name => name.startsWith(".rill-")), false);
  assert.equal(requestsOf(h.requests).length, 3);
  assert.equal(waited.json.durable.restarts, 0, "the scheduler recovered the worker without a scheduler crash");
  runRouteB(h, ["host-stop"]);
});

test("SIGKILL after the write before the saved record verifies the file without rewriting", { timeout: 70_000 }, async t => {
  const h = makeHome(t);
  const hosts = hostHarness(t);
  writeScenario(h, "worker", writeOnce);
  const signal = join(h.home, "killed");
  writeWorkerConfig(h, { killMode: "after-rename", signalFile: signal });
  hosts.start(h, ["--allow-write"]);

  const enqueued = runRouteB(h, ["enqueue", "--workspace", "work", "--request-id", "rid-after",
    "--expect", "out.txt=task content", "Write the file"]);
  assert.equal(enqueued.code, 0, enqueued.stderr);
  waitUntil(() => existsSync(signal), 20_000, "the after-rename kill");
  const path = join(h.workspace, "out.txt");
  assert.equal(readFileSync(path, "utf8"), "task content");
  const before = statSync(path, { bigint: true });
  const requestsBefore = requestsOf(h.requests).length;
  const waited = runRouteB(h, ["wait", "--request-id", "rid-after", "--timeout", "45000"]);
  assert.equal(waited.code, 0, waited.stderr);
  assert.equal(waited.json.durable.outcome.status, "completed");
  assert.equal(waited.json.durable.outcome.result.rillState, "complete");
  assert.equal(waited.json.rill.attempts, 1);
  assert.equal(waited.json.rill.reason, "verified after the process exited");
  const after = statSync(path, { bigint: true });
  assert.equal(after.ino, before.ino);
  assert.equal(after.mtimeNs, before.mtimeNs);
  assert.equal(requestsOf(h.requests).length, requestsBefore, "no model request or rewrite after recovery");
  assert.equal(runRillTask(h, ["show", enqueued.json.rillTaskId]).json.attempts[0].effects[0].outcome, "applied");
  runRouteB(h, ["host-stop"]);
});

test("a file changed during the real lock wait stays unknown and is not retried", { timeout: 70_000 }, async t => {
  const h = makeHome(t);
  const hosts = hostHarness(t);
  writeScenario(h, "worker", writeOnce);
  const created = createTask(h, "Write the file", ["--request-id", "rid-unknown", "--expect", "out.txt=task content"]);
  assert.equal(created.code, 0, created.stderr);
  const rillId = created.json.id;
  const signal = join(h.home, "killed");
  writeWorkerConfig(h, { killMode: "after-rename", signalFile: signal });
  const killed = runRouteA(h, ["start", rillId, "--workspace", "work", "--allow-write"]);
  assert.equal(killed.code, 0, killed.stderr);
  waitUntil(() => existsSync(signal), 20_000, "the outer crash");
  clearWorkerConfig(h);
  const path = join(h.workspace, "out.txt");
  assert.equal(readFileSync(path, "utf8"), "task content");
  const requestsBefore = requestsOf(h.requests).length;

  hosts.start(h, ["--allow-write"]);
  const waiting = join(h.home, "waiting");
  writeWorkerConfig(h, { sessionWait: waiting });
  const enqueued = runRouteB(h, ["enqueue", "--workspace", "work", "--request-id", "rid-unknown",
    "--expect", "out.txt=task content", "Write the file"]);
  assert.equal(enqueued.code, 0, enqueued.stderr);
  assert.equal(enqueued.json.rillTaskId, rillId);
  waitUntil(() => existsSync(waiting), 15_000, "the real session lock wait");
  writeFileSync(path, "external update");
  clearWorkerConfig(h);

  const waited = runRouteB(h, ["wait", "--request-id", "rid-unknown", "--timeout", "45000"]);
  assert.equal(waited.code, 0, waited.stderr);
  assert.equal(waited.json.durable.status, "terminal");
  assert.equal(waited.json.durable.outcome.status, "failed");
  assert.match(waited.json.durable.outcome.error.message, /could not be verified/);
  assert.equal(waited.json.rill.state, "unknown");
  assert.equal(waited.json.rill.attempts, 1);
  const show = runRillTask(h, ["show", rillId]).json;
  assert.equal(show.attempts[0].effects[0].outcome, "unknown");
  assert.equal(show.attempts[0].effects[0].observed, digest("external update"));
  assert.equal(requestsOf(h.requests).length, requestsBefore);
  assert.equal(readFileSync(path, "utf8"), "external update");
  runRouteB(h, ["host-stop"]);
});

test("an unreadable result is reported unknown and is not retried automatically", { timeout: 30_000 }, async t => {
  const h = makeHome(t);
  const hosts = hostHarness(t);
  const created = createTask(h, "Write the file", ["--request-id", "rid-unreadable", "--expect", "out.txt=task content"]);
  assert.equal(created.code, 0, created.stderr);
  const rillId = created.json.id;
  mkdirSync(join(h.workspace, "out.txt"));
  const time = new Date().toISOString();
  const file = join(h.taskDir, rillId + ".jsonl");
  const existing = readFileSync(file, "utf8");
  writeFileSync(file, existing + [
    { type: "started", seq: 2, time, attempt: 1, owner: { pid: 2147483647, start: "0", boot: "fixture" } },
    { type: "effect", seq: 3, time, attempt: 1, id: "write-1", tool: "write", path: "out.txt",
      temp: ".rill-00000000-0000-4000-8000-000000000000", before: "unreadable",
      after: digest("task content"), phase: "intent" },
  ].map(record => JSON.stringify(record) + "\n").join(""));
  hosts.start(h, []);
  const enqueued = runRouteB(h, ["enqueue", "--workspace", "work", "--request-id", "rid-unreadable",
    "--expect", "out.txt=task content", "Write the file"]);
  assert.equal(enqueued.code, 0, enqueued.stderr);
  assert.equal(enqueued.json.rillTaskId, rillId);
  const waited = runRouteB(h, ["wait", "--request-id", "rid-unreadable", "--timeout", "20000"]);
  assert.equal(waited.code, 0, waited.stderr);
  assert.equal(waited.json.durable.outcome.status, "failed");
  assert.match(waited.json.durable.outcome.error.message, /could not be verified/);
  assert.equal(waited.json.rill.state, "unknown");
  assert.equal(waited.json.rill.attempts, 1);
  assert.equal(requestsOf(h.requests).length, 0);
  assert.equal(statSync(join(h.workspace, "out.txt")).isDirectory(), true);
  runRouteB(h, ["host-stop"]);
});

test("cancel through Durable stops the Rill worker before our later tool and leaves the main session alone", { timeout: 50_000 }, async t => {
  const h = makeHome(t);
  const hosts = hostHarness(t);
  const marker = join(h.home, "held");
  const release = join(h.home, "never");
  writeScenario(h, "worker", {
    batches: [
      [{ name: "write", args: { path: "a.txt", content: "one" } }],
      [{ name: "write", args: { path: "b.txt", content: "two" } }],
    ],
    hold: [2], holdRelease: release, holdMarker: marker,
  });
  hosts.start(h, ["--allow-write"]);
  const enqueued = runRouteB(h, ["enqueue", "--workspace", "work", "--request-id", "rid-cancel", "Write two files"]);
  assert.equal(enqueued.code, 0, enqueued.stderr);
  waitUntil(() => existsSync(marker), 20_000, "the second request hold");
  assert.equal(readFileSync(join(h.workspace, "a.txt"), "utf8"), "one");

  const mainScenario = writeScenario(h, "main", { final: "Main reply." });
  const mainLog = join(h.home, "main-requests.jsonl");
  const main = runModel(h, ["--new-session", "--model", "deepseek/deepseek-flash", "hello main"],
    envFor(h, mainScenario, mainLog));
  assert.equal(main.code, 0, main.stderr);
  const mainSession = main.json.sessionId as string;
  const mainFile = join(h.home, ".rill", "sessions",
    readdirSync(join(h.home, ".rill", "sessions")).find(name => name.endsWith("_" + mainSession + ".jsonl"))!);
  const mainBytes = readFileSync(mainFile);

  const cancelled = runRouteB(h, ["cancel", "--request-id", "rid-cancel"]);
  assert.equal(cancelled.code, 0, cancelled.stderr);
  assert.equal(cancelled.json.durable.status, "terminal");
  assert.equal(cancelled.json.durable.outcome.status, "aborted");
  assert.equal(cancelled.json.rill.state, "cancelled");
  assert.equal(cancelled.json.rill.outcome, "cancelled");
  assert.equal(cancelled.json.rill.attempts, 1);
  assert.equal(readFileSync(join(h.workspace, "a.txt"), "utf8"), "one");
  assert.equal(existsSync(join(h.workspace, "b.txt")), false, "the later tool was not started");
  assert.equal(requestsOf(h.requests).length, 2);
  assert.equal(readRillTaskEffects(h, enqueued.json.rillTaskId).length, 1);
  assert.deepEqual(readFileSync(mainFile), mainBytes);
  const next = runModel(h, ["--session", mainSession, "--model", "deepseek/deepseek-flash", "second main"],
    envFor(h, mainScenario, mainLog));
  assert.equal(next.code, 0, next.stderr);
  assert.match(next.stdout, /Main reply\./);
  runRouteB(h, ["host-stop"]);
});

function readRillTaskEffects(h: Home, id: string) {
  return runRillTask(h, ["show", id]).json.attempts[0].effects;
}

test("competing schedulers and concurrent starts of one task produce one executor", { timeout: 40_000 }, async t => {
  const h = makeHome(t);
  const hosts = hostHarness(t);
  const release = join(h.home, "release");
  const marker = join(h.home, "held");
  writeScenario(h, "worker", { ...writeOnce, hold: [1], holdRelease: release, holdMarker: marker });

  const [hostA, hostB] = await Promise.all([
    startRouteB(h, ["host-start", "--allow-write"]).done,
    startRouteB(h, ["host-start", "--allow-write"]).done,
  ]);
  assert.deepEqual([hostA.code, hostB.code].sort(), [0, 1], hostA.stderr + hostB.stderr);
  const winner = hostA.code === 0 ? hostA : hostB;
  const hostJson = JSON.parse(winner.stdout.trim().split("\n").at(-1)!);
  hosts.pids.push(hostJson.pid);

  const [startA, startB] = await Promise.all([
    startRouteB(h, ["enqueue", "--workspace", "work", "--request-id", "rid-race",
      "--expect", "out.txt=task content", "Write the file"]).done,
    startRouteB(h, ["enqueue", "--workspace", "work", "--request-id", "rid-race",
      "--expect", "out.txt=task content", "Write the file"]).done,
  ]);
  assert.equal(startA.code, 0, startA.stderr);
  assert.equal(startB.code, 0, startB.stderr);
  const jsonA = JSON.parse(startA.stdout.trim().split("\n").at(-1)!);
  const jsonB = JSON.parse(startB.stdout.trim().split("\n").at(-1)!);
  assert.equal(jsonA.taskId, jsonB.taskId);
  assert.equal(jsonA.rillTaskId, jsonB.rillTaskId);
  assert.equal(readdirSync(h.taskDir).filter(name => name.endsWith(".jsonl")).length, 1);
  waitUntil(() => existsSync(marker), 20_000, "the single held request");
  await new Promise<void>(resolve => setTimeout(resolve, 400));
  assert.equal(requestsOf(h.requests).length, 1, "only one executor reached the model");
  assert.equal(sqliteTasks(h).length, 1);
  const show = runRillTask(h, ["show", jsonA.rillTaskId]).json;
  assert.equal(show.attempts.length, 1);

  writeFileSync(release, "go");
  const waited = runRouteB(h, ["wait", "--request-id", "rid-race", "--timeout", "20000"]);
  assert.equal(waited.code, 0, waited.stderr);
  assert.equal(waited.json.rill.attempts, 1);
  assert.equal(requestsOf(h.requests).length, 2);
  assert.equal(readFileSync(join(h.workspace, "out.txt"), "utf8"), "task content");
  runRouteB(h, ["host-stop"]);
});

test("restart without --allow-write denies the resumed write; granting it again completes", { timeout: 70_000 }, async t => {
  const h = makeHome(t);
  const hosts = hostHarness(t);
  writeScenario(h, "worker", writeOnce);
  const created = createTask(h, "Write the file", ["--request-id", "rid-perm", "--expect", "out.txt=task content"]);
  assert.equal(created.code, 0, created.stderr);
  const rillId = created.json.id;
  const signal = join(h.home, "killed");
  writeWorkerConfig(h, { killMode: "before-rename", signalFile: signal });
  const killed = runRouteA(h, ["start", rillId, "--workspace", "work", "--allow-write"]);
  assert.equal(killed.code, 0, killed.stderr);
  waitUntil(() => existsSync(signal), 20_000, "the before-rename kill");
  assert.equal(existsSync(join(h.workspace, "out.txt")), false);
  clearWorkerConfig(h);

  // A fresh scheduler process without the write grant resumes the task; the
  // write is denied and no file appears.
  hosts.start(h, []);
  const first = runRouteB(h, ["enqueue", "--workspace", "work", "--request-id", "rid-perm",
    "--expect", "out.txt=task content", "Write the file"]);
  assert.equal(first.code, 0, first.stderr);
  assert.equal(first.json.rillTaskId, rillId);
  const denied = runRouteB(h, ["wait", "--request-id", "rid-perm", "--timeout", "45000"]);
  assert.equal(denied.code, 0, denied.stderr);
  assert.equal(denied.json.durable.outcome.status, "failed");
  assert.match(denied.json.durable.outcome.error.message, /A tool failed or was denied/);
  assert.equal(denied.json.rill.state, "failed");
  assert.equal(denied.json.rill.attempts, 2);
  assert.equal(existsSync(join(h.workspace, "out.txt")), false);
  runRouteB(h, ["host-stop"]);

  // The owner restarts the scheduler with the grant and asks to resume again.
  hosts.start(h, ["--allow-write"]);
  const resumed = runRouteB(h, ["resume", "--request-id", "rid-perm"]);
  assert.equal(resumed.code, 0, resumed.stderr);
  assert.equal(resumed.json.durableCreated, true);
  const completed = runRouteB(h, ["wait", "--request-id", "rid-perm", "--timeout", "30000"]);
  assert.equal(completed.code, 0, completed.stderr);
  assert.equal(completed.json.durable.outcome.status, "completed");
  assert.equal(completed.json.rill.state, "complete");
  assert.equal(completed.json.rill.attempts, 3);
  assert.equal(readFileSync(join(h.workspace, "out.txt"), "utf8"), "task content");
  assert.equal(sqliteTasks(h).filter(record => record.kind === "rill.saved-task").length, 2,
    "the owner resume created a second durable scheduling record for the same Rill task");
  runRouteB(h, ["host-stop"]);
});

test("a scheduler killed and restarted distinguishes a live worker and does not start a second one", { timeout: 50_000 }, async t => {
  const h = makeHome(t);
  const hosts = hostHarness(t);
  const release = join(h.home, "release");
  const marker = join(h.home, "held");
  writeScenario(h, "worker", { ...writeOnce, hold: [1], holdRelease: release, holdMarker: marker });
  const firstHost = hosts.start(h, ["--allow-write"]);
  const enqueued = runRouteB(h, ["enqueue", "--workspace", "work", "--request-id", "rid-live",
    "--expect", "out.txt=task content", "Write the file"]);
  assert.equal(enqueued.code, 0, enqueued.stderr);
  waitUntil(() => existsSync(marker), 20_000, "the held worker request");
  const before = runRouteB(h, ["status", "--request-id", "rid-live"]).json;
  const workerPid = before.worker.pid as number;
  assert.equal(before.rill.state, "running");
  assert.equal(requestsOf(h.requests).length, 1);

  process.kill(firstHost.pid, "SIGKILL");
  waitUntil(() => !pidAlive(firstHost.pid), 5000, "the old scheduler exit");
  assert.equal(pidAlive(workerPid), true, "the Rill worker survives the scheduler exit");

  hosts.start(h, ["--allow-write"]);
  const after = runRouteB(h, ["status", "--request-id", "rid-live"]);
  assert.equal(after.code, 0, after.stderr);
  assert.equal(after.json.rill.state, "running");
  assert.equal(after.json.worker.live, true);
  assert.equal(after.json.worker.pid, workerPid);
  assert.equal(after.json.rill.attempts, 1, "the restarted scheduler started no second attempt");
  assert.equal(requestsOf(h.requests).length, 1, "no second worker reached the model");
  assert.ok(after.json.durable.restarts >= 1, "Durable counted the interrupted scheduler invocation");
  assert.equal(after.json.durable.status, "running");
  assert.equal(after.json.durable.checkpoint.action.command, "run");

  writeFileSync(release, "go");
  const waited = runRouteB(h, ["wait", "--request-id", "rid-live", "--timeout", "20000"]);
  assert.equal(waited.code, 0, waited.stderr);
  assert.equal(waited.json.durable.outcome.status, "completed");
  assert.equal(waited.json.rill.attempts, 1);
  assert.equal(requestsOf(h.requests).length, 2);
  assert.equal(readFileSync(join(h.workspace, "out.txt"), "utf8"), "task content");
  runRouteB(h, ["host-stop"]);
});

test("a scheduler restarted after its worker finished reports the saved result without a new attempt", { timeout: 50_000 }, async t => {
  const h = makeHome(t);
  const hosts = hostHarness(t);
  const release = join(h.home, "release");
  const marker = join(h.home, "held");
  writeScenario(h, "worker", { ...writeOnce, hold: [1], holdRelease: release, holdMarker: marker });
  const firstHost = hosts.start(h, ["--allow-write"]);
  const enqueued = runRouteB(h, ["enqueue", "--workspace", "work", "--request-id", "rid-ended",
    "--expect", "out.txt=task content", "Write the file"]);
  assert.equal(enqueued.code, 0, enqueued.stderr);
  waitUntil(() => existsSync(marker), 20_000, "the held worker request");
  process.kill(firstHost.pid, "SIGKILL");
  waitUntil(() => !pidAlive(firstHost.pid), 5000, "the old scheduler exit");
  // The detached worker finishes while no scheduler process exists.
  writeFileSync(release, "go");
  waitUntil(() => runRillTask(h, ["show", enqueued.json.rillTaskId]).json.state === "complete", 15_000,
    "the detached worker completion");
  assert.equal(requestsOf(h.requests).length, 2);

  hosts.start(h, ["--allow-write"]);
  const waited = runRouteB(h, ["wait", "--request-id", "rid-ended", "--timeout", "15000"]);
  assert.equal(waited.code, 0, waited.stderr);
  assert.equal(waited.json.durable.outcome.status, "completed");
  assert.equal(waited.json.rill.state, "complete");
  assert.equal(waited.json.rill.attempts, 1);
  assert.equal(requestsOf(h.requests).length, 2, "no new worker or model request after restart");
  assert.equal(readFileSync(join(h.workspace, "out.txt"), "utf8"), "task content");
  runRouteB(h, ["host-stop"]);
});
