// Route A acceptance tests: the existing Rill task runner in a detached
// background process. Every test uses a temporary home, a synthetic
// workspace and the scripted model. Session locks are left to expire on
// their own; no test shortens the real lock wait.
import assert from "node:assert/strict";
import { appendFileSync, existsSync, mkdirSync, readFileSync, readdirSync, statSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import {
  clearWorkerConfig, createTask, digest, envFor, makeHome, pidAlive, readSessionText, requestsOf,
  runModel, runRillTask, runRouteA, startRouteA, waitUntil, waitUntilAsync, writeScenario, writeWorkerConfig,
} from "./helpers.ts";

const writeOnce = { batches: [[{ name: "write", args: { path: "out.txt", content: "task content" } }]] };

test("normal background task, main chat isolation, reconnect and independent result check", { timeout: 60_000 }, async t => {
  const h = makeHome(t);
  const release = join(h.home, "release");
  const marker = join(h.home, "held");
  writeScenario(h, "worker", { ...writeOnce, hold: [1], holdRelease: release, holdMarker: marker });
  const created = createTask(h, "Write the file", ["--expect", "out.txt=task content"]);
  assert.equal(created.code, 0, created.stderr);
  const id = created.json.id;

  const started = runRouteA(h, ["start", id, "--workspace", "work", "--allow-write"]);
  assert.equal(started.code, 0, started.stderr);
  assert.equal(started.json.started, true);
  const pid = started.json.pid as number;
  assert.ok(pidAlive(pid), "the detached worker runs after the start command exits");
  waitUntil(() => existsSync(marker), 20_000, "the worker's held model request");

  const status = runRouteA(h, ["status", id]);
  assert.equal(status.code, 0);
  assert.equal(status.json.state, "running");
  assert.equal(status.json.attempt.live, true);
  assert.equal(status.json.attempt.pid, pid);
  assert.equal(status.json.progress.effects, 0);

  // The primary terminal holds a separate conversation while the worker waits.
  const mainScenario = writeScenario(h, "main", { final: "Main reply." });
  const mainLog = join(h.home, "main-requests.jsonl");
  const main = runModel(h, ["--new-session", "--model", "deepseek/deepseek-flash", "hello main"],
    envFor(h, mainScenario, mainLog));
  assert.equal(main.code, 0, main.stderr);
  assert.match(main.stdout, /Main reply\./);
  const mainSession = main.json?.sessionId as string;
  assert.ok(mainSession, "the main turn saved its own session");
  const taskSession = status.json.attempt.session as string;
  assert.ok(taskSession, "the task attempt recorded its session");
  assert.notEqual(taskSession, mainSession);
  assert.match(readSessionText(h.home, taskSession), /Write the file/);
  assert.doesNotMatch(readSessionText(h.home, taskSession), /hello main/);
  assert.match(readSessionText(h.home, mainSession), /hello main/);
  assert.doesNotMatch(readSessionText(h.home, mainSession), /Write the file/);
  assert.equal(existsSync(release), false, "the worker was still held when the main turn finished");

  writeFileSync(release, "go");
  const waited = runRouteA(h, ["wait", id, "--timeout", "20000"]);
  assert.equal(waited.code, 0, waited.stderr);
  assert.equal(waited.json.state, "complete");
  assert.equal(readFileSync(join(h.workspace, "out.txt"), "utf8"), "task content");
  assert.equal(pidAlive(pid), false);
  const show = runRillTask(h, ["show", id]).json;
  assert.equal(show.attempts.length, 1);
  assert.equal(show.attempts[0].outcome, "passed");
  assert.equal(show.attempts[0].check[0].matches, true);
  assert.equal(show.attempts[0].effects[0].phase, "saved");
  assert.equal(requestsOf(h.requests).length, 2);
});

test("repeated start with one request ID creates one task and one executor", { timeout: 40_000 }, async t => {
  const h = makeHome(t);
  const release = join(h.home, "release");
  const marker = join(h.home, "held");
  writeScenario(h, "worker", { ...writeOnce, hold: [1], holdRelease: release, holdMarker: marker });
  const first = createTask(h, "Write the file", ["--request-id", "rid-repeat", "--expect", "out.txt=task content"]);
  assert.equal(first.code, 0, first.stderr);
  const id = first.json.id;
  const repeat = createTask(h, "Write the file", ["--request-id", "rid-repeat", "--expect", "out.txt=task content"]);
  assert.equal(repeat.code, 0);
  assert.equal(repeat.json.id, id);
  assert.equal(readdirSync(h.taskDir).filter(name => name.endsWith(".jsonl")).length, 1);

  const started = runRouteA(h, ["start", id, "--workspace", "work", "--allow-write"]);
  assert.equal(started.code, 0, started.stderr);
  waitUntil(() => existsSync(marker), 20_000, "the first worker request");
  const second = runRouteA(h, ["start", id, "--workspace", "work", "--allow-write"]);
  assert.equal(second.code, 0, second.stderr);
  assert.equal(second.json.started, false);
  assert.match(second.json.reason, /already running/);
  assert.equal(requestsOf(h.requests).length, 1, "a second start started no second model request");
  assert.equal(runRillTask(h, ["show", id]).json.attempts.length, 1);

  writeFileSync(release, "go");
  const waited = runRouteA(h, ["wait", id, "--timeout", "20000"]);
  assert.equal(waited.code, 0, waited.stderr);
  assert.equal(requestsOf(h.requests).length, 2);
  assert.equal(readFileSync(join(h.workspace, "out.txt"), "utf8"), "task content");
});

test("two processes competing for one pending task produce one executor", { timeout: 40_000 }, async t => {
  const h = makeHome(t);
  const release = join(h.home, "release");
  const marker = join(h.home, "held");
  writeScenario(h, "worker", { ...writeOnce, hold: [1], holdRelease: release, holdMarker: marker });
  const created = createTask(h, "Write the file", ["--expect", "out.txt=task content"]);
  assert.equal(created.code, 0, created.stderr);
  const id = created.json.id;

  const a = startRouteA(h, ["start", id, "--workspace", "work", "--allow-write"]);
  const b = startRouteA(h, ["start", id, "--workspace", "work", "--allow-write"]);
  const [ra, rb] = await Promise.all([a.done, b.done]);
  assert.equal(ra.code, 0, ra.stderr);
  assert.equal(rb.code, 0, rb.stderr);
  waitUntil(() => existsSync(marker), 20_000, "the claimed worker request");
  await waitUntilAsync(() => {
    const show = runRillTask(h, ["show", id]).json;
    return show.attempts.length >= 1 && show.state === "running";
  }, 10_000, "the task claim");
  await new Promise<void>(resolve => setTimeout(resolve, 500));
  const during = runRillTask(h, ["show", id]).json;
  assert.equal(during.attempts.length, 1, "one attempt claimed the task");
  assert.equal(requestsOf(h.requests).length, 1, "only one executor reached the model");

  writeFileSync(release, "go");
  const waited = runRouteA(h, ["wait", id, "--timeout", "20000"]);
  assert.equal(waited.code, 0, waited.stderr);
  assert.equal(runRillTask(h, ["show", id]).json.attempts.length, 1);
  assert.equal(requestsOf(h.requests).length, 2);
  assert.equal(readFileSync(join(h.workspace, "out.txt"), "utf8"), "task content");
});

test("SIGKILL before the write resumes through the existing recovery", { timeout: 60_000 }, async t => {
  const h = makeHome(t);
  writeScenario(h, "worker", writeOnce);
  const created = createTask(h, "Write the file", ["--expect", "out.txt=task content"]);
  assert.equal(created.code, 0, created.stderr);
  const id = created.json.id;
  const signal = join(h.home, "killed");
  writeWorkerConfig(h, { killMode: "before-rename", signalFile: signal });

  const started = runRouteA(h, ["start", id, "--workspace", "work", "--allow-write"]);
  assert.equal(started.code, 0, started.stderr);
  waitUntil(() => existsSync(signal), 20_000, "the worker's before-rename kill");
  assert.equal(readFileSync(signal, "utf8"), "before-rename");
  assert.equal(existsSync(join(h.workspace, "out.txt")), false);
  const status = runRouteA(h, ["status", id]);
  assert.equal(status.json.state, "interrupted");
  assert.equal(status.json.attempt.live, false);
  const first = runRillTask(h, ["show", id]).json;
  assert.equal(first.attempts.length, 1);
  assert.equal(first.attempts[0].effects.length, 1);
  assert.equal(first.attempts[0].effects[0].phase, "intent");
  assert.equal(first.attempts[0].effects[0].outcome, null);
  clearWorkerConfig(h);

  const resumed = runRouteA(h, ["start", id, "--workspace", "work", "--allow-write"]);
  assert.equal(resumed.code, 0, resumed.stderr);
  assert.equal(resumed.json.action, "resume");
  const waited = runRouteA(h, ["wait", id, "--timeout", "40000"]);
  assert.equal(waited.code, 0, waited.stderr);
  const show = runRillTask(h, ["show", id]).json;
  assert.equal(show.state, "complete");
  assert.equal(show.attempts.length, 2);
  assert.equal(show.attempts[0].effects[0].outcome, "not-applied");
  assert.equal(show.attempts[1].outcome, "passed");
  assert.equal(readFileSync(join(h.workspace, "out.txt"), "utf8"), "task content");
  assert.equal(readdirSync(h.workspace).some(name => name.startsWith(".rill-")), false,
    "recovery removed the temporary file");
  assert.equal(requestsOf(h.requests).length, 3);
});

test("SIGKILL after the write before the saved record verifies the file without rewriting", { timeout: 60_000 }, async t => {
  const h = makeHome(t);
  writeScenario(h, "worker", writeOnce);
  const created = createTask(h, "Write the file", ["--expect", "out.txt=task content"]);
  assert.equal(created.code, 0, created.stderr);
  const id = created.json.id;
  const signal = join(h.home, "killed");
  writeWorkerConfig(h, { killMode: "after-rename", signalFile: signal });

  const started = runRouteA(h, ["start", id, "--workspace", "work", "--allow-write"]);
  assert.equal(started.code, 0, started.stderr);
  waitUntil(() => existsSync(signal), 20_000, "the worker's after-rename kill");
  assert.equal(readFileSync(signal, "utf8"), "after-rename");
  const path = join(h.workspace, "out.txt");
  assert.equal(readFileSync(path, "utf8"), "task content");
  const beforeStat = statSync(path, { bigint: true });
  const mid = runRillTask(h, ["show", id]).json;
  assert.equal(mid.state, "interrupted");
  assert.equal(mid.attempts[0].effects[0].phase, "intent");
  assert.equal(mid.attempts[0].effects[0].outcome, null);
  const requestsBefore = requestsOf(h.requests).length;
  clearWorkerConfig(h);

  const resumed = runRouteA(h, ["start", id, "--workspace", "work", "--allow-write"]);
  assert.equal(resumed.code, 0, resumed.stderr);
  const waited = runRouteA(h, ["wait", id, "--timeout", "40000"]);
  assert.equal(waited.code, 0, waited.stderr);
  assert.equal(waited.json.reason, "verified after the process exited");
  const show = runRillTask(h, ["show", id]).json;
  assert.equal(show.state, "complete");
  assert.equal(show.attempts.length, 1);
  assert.equal(show.attempts[0].effects[0].outcome, "applied");
  assert.equal(requestsOf(h.requests).length, requestsBefore, "no new model request or write");
  const afterStat = statSync(path, { bigint: true });
  assert.equal(afterStat.ino, beforeStat.ino);
  assert.equal(afterStat.mtimeNs, beforeStat.mtimeNs);
  assert.equal(readFileSync(path, "utf8"), "task content");
});

test("a file changed while resume waits for the crashed session lock stays unknown", { timeout: 70_000 }, async t => {
  const h = makeHome(t);
  writeScenario(h, "worker", writeOnce);
  const created = createTask(h, "Write the file", ["--expect", "out.txt=task content"]);
  assert.equal(created.code, 0, created.stderr);
  const id = created.json.id;
  const path = join(h.workspace, "out.txt");
  const signal = join(h.home, "killed");
  writeWorkerConfig(h, { killMode: "after-rename", signalFile: signal });
  const started = runRouteA(h, ["start", id, "--workspace", "work", "--allow-write"]);
  assert.equal(started.code, 0, started.stderr);
  waitUntil(() => existsSync(signal), 20_000, "the after-rename kill");
  assert.equal(readFileSync(path, "utf8"), "task content");
  const requestsBefore = requestsOf(h.requests).length;

  // Resume with the real session lock wait; change the file while it waits.
  const waiting = join(h.home, "waiting");
  writeWorkerConfig(h, { sessionWait: waiting });
  const resumeStart = runRouteA(h, ["start", id, "--workspace", "work", "--allow-write"]);
  assert.equal(resumeStart.code, 0, resumeStart.stderr);
  waitUntil(() => existsSync(waiting), 10_000, "the resume wait on the session lock");
  writeFileSync(path, "external update");

  const waited = runRouteA(h, ["wait", id, "--timeout", "40000"]);
  assert.equal(waited.code, 1, waited.stderr);
  assert.equal(waited.json.state, "unknown");
  assert.match(waited.json.reason, /could not be verified/);
  assert.deepEqual(waited.json.check, [{ kind: "expect", path: "out.txt", matches: false }]);
  const show = runRillTask(h, ["show", id]).json;
  assert.equal(show.attempts.length, 1);
  assert.equal(show.attempts[0].effects[0].outcome, "unknown");
  assert.equal(show.attempts[0].effects[0].observed, digest("external update"));
  assert.equal(requestsOf(h.requests).length, requestsBefore);
  assert.equal(readFileSync(path, "utf8"), "external update");

  // Without --accept-unknown a repeated resume keeps the unknown result and
  // sends no model request and writes nothing.
  clearWorkerConfig(h);
  const again = runRouteA(h, ["start", id, "--workspace", "work", "--allow-write"]);
  assert.equal(again.code, 0, again.stderr);
  const repeat = runRouteA(h, ["wait", id, "--timeout", "20000"]);
  assert.equal(repeat.code, 1, repeat.stderr);
  assert.equal(repeat.json.state, "unknown");
  assert.equal(requestsOf(h.requests).length, requestsBefore);
  assert.equal(readFileSync(path, "utf8"), "external update");
});

test("an unreadable result is reported unknown and is not retried automatically", { timeout: 30_000 }, async t => {
  const h = makeHome(t);
  const created = createTask(h, "Write the file", ["--expect", "out.txt=task content"]);
  assert.equal(created.code, 0, created.stderr);
  const id = created.json.id;
  // A directory at the target path cannot be read as a regular file.
  mkdirSync(join(h.workspace, "out.txt"));
  const time = new Date().toISOString();
  appendFileSync(join(h.taskDir, id + ".jsonl"), [
    { type: "started", seq: 2, time, attempt: 1, owner: { pid: 2147483647, start: "0", boot: "fixture" } },
    { type: "effect", seq: 3, time, attempt: 1, id: "write-1", tool: "write", path: "out.txt",
      temp: ".rill-00000000-0000-4000-8000-000000000000",
      before: "unreadable", after: digest("task content"), phase: "intent" },
  ].map(record => JSON.stringify(record) + "\n").join(""));

  const started = runRouteA(h, ["start", id, "--workspace", "work"]);
  assert.equal(started.code, 0, started.stderr);
  const waited = runRouteA(h, ["wait", id, "--timeout", "20000"]);
  assert.equal(waited.code, 1, waited.stderr);
  assert.equal(waited.json.state, "unknown");
  assert.match(waited.json.reason, /could not be verified/);
  const show = runRillTask(h, ["show", id]).json;
  assert.equal(show.attempts.length, 1);
  assert.equal(show.attempts[0].effects[0].outcome, "unknown");
  assert.equal(show.attempts[0].effects[0].observed, null);
  assert.equal(requestsOf(h.requests).length, 0);

  const again = runRouteA(h, ["start", id, "--workspace", "work"]);
  assert.equal(again.code, 0, again.stderr);
  const repeat = runRouteA(h, ["wait", id, "--timeout", "20000"]);
  assert.equal(repeat.json.state, "unknown");
  assert.equal(requestsOf(h.requests).length, 0);
  assert.equal(statSync(join(h.workspace, "out.txt")).isDirectory(), true);
});

test("cancelling a held task starts no later tool and leaves the main conversation untouched", { timeout: 40_000 }, async t => {
  const h = makeHome(t);
  const marker = join(h.home, "held");
  const release = join(h.home, "never");
  writeScenario(h, "worker", {
    batches: [
      [{ name: "write", args: { path: "a.txt", content: "one" } }],
      [{ name: "write", args: { path: "b.txt", content: "two" } }],
    ],
    hold: [2], holdRelease: release, holdMarker: marker,
  });
  const created = createTask(h, "Write two files");
  assert.equal(created.code, 0, created.stderr);
  const id = created.json.id;
  const started = runRouteA(h, ["start", id, "--workspace", "work", "--allow-write"]);
  assert.equal(started.code, 0, started.stderr);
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

  const cancelled = runRouteA(h, ["cancel", id]);
  assert.equal(cancelled.code, 0, cancelled.stderr);
  const waited = runRouteA(h, ["wait", id, "--timeout", "20000"]);
  assert.equal(waited.code, 130, waited.stderr);
  assert.equal(waited.json.state, "cancelled");
  assert.equal(readFileSync(join(h.workspace, "a.txt"), "utf8"), "one");
  assert.equal(existsSync(join(h.workspace, "b.txt")), false, "the later tool was not started");
  const workerRequests = requestsOf(h.requests);
  assert.equal(workerRequests.length, 2, "the held second request was aborted, no later request ran");
  const show = runRillTask(h, ["show", id]).json;
  assert.equal(show.attempts[0].outcome, "cancelled");
  assert.equal(show.attempts[0].effects.length, 1);
  assert.deepEqual(readFileSync(mainFile), mainBytes, "the main conversation file is unchanged");

  // The main client still accepts a later turn in the same session.
  const next = runModel(h, ["--session", mainSession, "--model", "deepseek/deepseek-flash", "second main"],
    envFor(h, mainScenario, mainLog));
  assert.equal(next.code, 0, next.stderr);
  assert.match(next.stdout, /Main reply\./);
});

test("resume without --allow-write denies the write; granting it again completes", { timeout: 60_000 }, async t => {
  const h = makeHome(t);
  writeScenario(h, "worker", writeOnce);
  const created = createTask(h, "Write the file", ["--expect", "out.txt=task content"]);
  assert.equal(created.code, 0, created.stderr);
  const id = created.json.id;
  const signal = join(h.home, "killed");
  writeWorkerConfig(h, { killMode: "before-rename", signalFile: signal });
  const started = runRouteA(h, ["start", id, "--workspace", "work", "--allow-write"]);
  assert.equal(started.code, 0, started.stderr);
  waitUntil(() => existsSync(signal), 20_000, "the before-rename kill");
  assert.equal(existsSync(join(h.workspace, "out.txt")), false);
  clearWorkerConfig(h);

  const noGrant = runRouteA(h, ["start", id, "--workspace", "work"]);
  assert.equal(noGrant.code, 0, noGrant.stderr);
  const denied = runRouteA(h, ["wait", id, "--timeout", "40000"]);
  assert.equal(denied.code, 1, denied.stderr);
  assert.equal(denied.json.state, "failed");
  assert.match(denied.json.reason, /A tool failed or was denied/);
  assert.equal(existsSync(join(h.workspace, "out.txt")), false);
  assert.equal(runRillTask(h, ["show", id]).json.attempts.length, 2);

  const granted = runRouteA(h, ["start", id, "--workspace", "work", "--allow-write"]);
  assert.equal(granted.code, 0, granted.stderr);
  const completed = runRouteA(h, ["wait", id, "--timeout", "30000"]);
  assert.equal(completed.code, 0, completed.stderr);
  assert.equal(completed.json.state, "complete");
  assert.equal(readFileSync(join(h.workspace, "out.txt"), "utf8"), "task content");
  const show = runRillTask(h, ["show", id]).json;
  assert.equal(show.attempts.length, 3);
  assert.equal(show.attempts[1].outcome, "failed");
  assert.equal(show.attempts[2].outcome, "passed");
});
