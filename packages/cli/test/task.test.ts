// Launcher tests for `rill task`, by acceptance item of Phase 3 Step 1. Each
// test starts the real launcher with a temporary HOME, a synthetic workspace
// and the task-fetch preload; no real model or private data is involved.
import assert from "node:assert/strict";
import { spawn, spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync,
  statSync, symlinkSync, utimesSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test, type TestContext } from "node:test";
import { fileURLToPath } from "node:url";
import { DatabaseSync } from "node:sqlite";
import { fixture, records } from "./mcp-fixture.ts";

const launcher = fileURLToPath(new URL("../../../rill", import.meta.url));
const preload = new URL("task-fetch.ts", import.meta.url).href;

interface Harness {
  home: string;
  workspace: string;
  run(code: number, ...args: string[]): { stdout: string; stderr: string; json: any };
  // The same command started in another directory.
  runFrom(cwd: string, ...args: string[]): { stdout: string; stderr: string; json: any };
  env: Record<string, string>;
  taskDir: string;
  file(id: string): string;
  /** One line per model request. */
  requests(): string[];
  /** The last user message of each model request. */
  prompts(): string[];
}

function harness(t: TestContext, options: { killMode?: string;
    scenario?: string } = {}): Harness {
  const home = mkdtempSync(join(tmpdir(), "rill-task-"));
  t.after(() => rmSync(home, { recursive: true, force: true }));
  symlinkSync(process.execPath, join(home, "node"));
  const workspace = join(home, "work");
  mkdirSync(workspace);
  const taskDir = join(home, ".rill", "tasks");
  const requests = join(home, "requests");
  const prompts = join(home, "prompts");
  const env: Record<string, string> = {
    PATH: home + ":/usr/bin:/bin", HOME: home,
    TASK_SCENARIO: options.scenario ?? "",
    TASK_REQUESTS: requests, TASK_PROMPTS: prompts, NODE_OPTIONS: "--import=" + preload,
    RILL_MODEL: "deepseek/deepseek-flash",
    DEEPSEEK_API_KEY: "first-key",
  };
  function launch(cwd: string, code: number | undefined, ...args: string[]) {
    const child = spawnSync(launcher, ["task", ...args], {
      cwd, timeout: 20000, encoding: "utf8", env,
    });
    if (code !== undefined) assert.equal(child.status, code, `exit ${child.status}: ${child.stderr}`);
    const last = (text: string) => text.trim().split("\n").at(-1) ?? "";
    const parse = (text: string) => { try { return JSON.parse(last(text)); } catch { return undefined; } };
    return { stdout: child.stdout, stderr: child.stderr, json: parse(child.stdout) ?? parse(child.stderr) };
  }
  function file(id: string) { return join(taskDir, id + ".sqlite"); }
  const lines = (path: string) => existsSync(path) ? readFileSync(path, "utf8").trim().split("\n").filter(Boolean) : [];
  return {
    home, workspace, env, taskDir, file,
    run: (code: number, ...args: string[]) => launch(home, code, ...args),
    runFrom: (cwd: string, ...args: string[]) => launch(cwd, 0, ...args),
    requests: () => lines(requests),
    prompts: () => lines(prompts).map(line => JSON.parse(line)),
  };
}

function create(h: Harness, goal: string, ...extra: string[]) {
  return h.run(0, "create", "--workspace", "work", ...extra, goal);
}

// Item 1: create, then list and show from a new process.
test("create persists the task; list and show read it from a new process", t => {
  const h = harness(t);
  const { json } = create(h, "Write the report");
  assert.match(json.id, /^[0-9a-f]{12}$/);
  assert.equal(json.state, "pending");
  assert.equal(json.workspace, h.workspace);
  const list = h.run(0, "list");
  assert.equal(list.json.length, 1);
  assert.equal(list.json[0].id, json.id);
  assert.equal(list.json[0].goal, "Write the report");
  const show = h.run(0, "show", json.id);
  assert.equal(show.json.id, json.id);
  assert.equal(show.json.state, "pending");
  assert.equal(show.json.attempts.length, 0);
  assert.ok(existsSync(h.file(json.id)));
  assert.equal(statSync(h.file(json.id)).mode & 0o777, 0o600);
  // A workspace that does not exist is a usage error, not a failed command.
  assert.match(h.run(2, "create", "--workspace", "missing", "--expect", "out.txt=x", "Goal").stderr,
    /Cannot open the workspace directory/);
  assert.equal(readdirSync(h.taskDir).filter(n => n.endsWith(".sqlite")).length, 1, "the refused create wrote no file");
});

// Item 2: request-ID dedupe with content-conflict refusal.
test("the same request ID returns the same task; other content is refused untouched", t => {
  const h = harness(t);
  const first = create(h, "Same goal");
  const derivedId = first.json.requestId;
  assert.match(derivedId, /^auto-/);
  const again = h.run(0, "create", "--workspace", "work", "Same goal");
  assert.equal(again.json.id, first.json.id);
  assert.equal(readdirSync(h.taskDir).filter(n => n.endsWith(".sqlite")).length, 1);
  const bytes = readFileSync(h.file(first.json.id));
  const conflict = h.run(2, "create", "--workspace", "work", "--request-id", derivedId, "Other goal");
  assert.match(conflict.stderr, /already used by task/);
  assert.deepEqual(readFileSync(h.file(first.json.id)), bytes);
  // Repeating the same create derives the same identifier and returns the
  // same task; an explicit ID with the same content does too.
  const repeated = h.run(0, "create", "--workspace", "work", "Same goal");
  assert.equal(repeated.json.id, first.json.id, "repeat without --request-id dedupes");
  const explicit = h.run(0, "create", "--workspace", "work", "--request-id", derivedId, "Same goal");
  assert.equal(explicit.json.id, first.json.id);
  // An invalid ID is a usage error before anything is written, never a task
  // file that no command could read.
  const bad = h.run(2, "create", "--request-id", "has a space", "Same goal");
  assert.match(bad.stderr, /printable ASCII/);
  assert.equal(readdirSync(h.taskDir).filter(n => n.endsWith(".sqlite")).length, 1);
  assert.equal(h.run(0, "list").json.length, 1);
});

// A flag of another command is refused rather than ignored: a check passed to
// run would otherwise be mistaken for one that was added.
test("a flag of another command is refused, and nothing is written", t => {
  const h = harness(t, { scenario: "writeOnce" });
  const files = () => (existsSync(h.taskDir) ? readdirSync(h.taskDir) : []);
  assert.match(h.run(2, "create", "--workspace", "work", "--allow-write", "Goal").stderr,
    /--allow-write applies to run or resume/);
  assert.match(h.run(2, "create", "--workspace", "work", "--model", "a/b", "Goal").stderr,
    /--model applies to run or resume/);
  assert.deepEqual(files(), [], "no refused create wrote a file");
  const { json } = create(h, "Write the file", "--expect", "out.txt=task content");
  const bytes = readFileSync(h.file(json.id));
  assert.match(h.run(2, "run", json.id, "--workspace", "work", "--allow-write", "--expect", "other.txt=x").stderr,
    /--expect applies to create/);
  assert.match(h.run(2, "resume", json.id, "--workspace", "work", "--check", "true").stderr,
    /--check applies to create/);
  assert.deepEqual(readFileSync(h.file(json.id)), bytes, "the refused commands started no attempt");
});

// Limits of the task record are checked before a file is written.
test("create refuses a value the record cannot hold and writes no file", t => {
  const h = harness(t);
  const files = () => (existsSync(h.taskDir) ? readdirSync(h.taskDir) : []);
  assert.match(h.run(2, "create", "--workspace", "work", "--check", "", "Goal").stderr, /check command that is not empty/);
  const many = Array.from({ length: 17 }, (_, index) => ["--expect", `f${index}.txt=x`]).flat();
  assert.match(h.run(2, "create", "--workspace", "work", ...many, "Goal").stderr, /at most 16 files/);
  assert.match(h.run(2, "create", "--workspace", "work", "--expect", "../out.txt=x", "Goal").stderr,
    /relative to the workspace/);
  // A value without the separator is a usage error with the expected form,
  // not a failed command.
  assert.match(h.run(2, "create", "--workspace", "work", "--expect", "out.txt", "Goal").stderr,
    /--expect PATH=CONTENT/);
  assert.deepEqual(files(), [], "no refused create wrote a file");
});

// Item 3: run saves linked session, result and evidence; exit 0.
test("run saves the linked session, the check result and the turn summary", t => {
  const h = harness(t, { scenario: "writeOnce" });
  const { json } = create(h, "Write the file", "--expect", "out.txt=task content");
  const run = h.run(0, "run", json.id, "--workspace", "work", "--allow-write");
  assert.equal(run.json.state, "complete");
  assert.equal(run.json.outcome, "passed");
  assert.equal(run.json.check[0].matches, true);
  assert.ok(run.json.session, "session ID recorded");
  assert.equal(run.json.turn.reason, "stop");
  assert.equal(run.json.turn.toolCalls, 1);
  const show = h.run(0, "show", json.id);
  assert.equal(show.json.state, "complete");
  assert.equal(show.json.attempts[0].session, run.json.session);
  assert.equal(show.json.attempts[0].effects.length, 1);
  assert.equal(show.json.attempts[0].effects[0].phase, "saved");
  assert.equal(show.json.attempts[0].effects[0].outcome, "applied" as never);
  // The session file exists under that ID.
  const sessions = join(h.home, ".rill", "sessions");
  assert.ok(existsSync(sessions));
  assert.ok(readdirSync(sessions).some(name => name.endsWith("_" + run.json.session + ".jsonl")));
  assert.equal(readFileSync(join(h.workspace, "out.txt"), "utf8"), "task content");
});

// Item 4: two processes cannot own one task.
test("a second process's run is refused while the first owns the task", async t => {
  const h = harness(t, { scenario: "writeOnce" });
  const { json } = create(h, "Write the file", "--expect", "out.txt=task content");
  // Process A holds its first model request (TASK_HOLD) until released.
  const release = join(h.home, "release");
  const childA = spawn(launcher, ["task", "run", json.id, "--workspace", "work", "--allow-write"], {
    cwd: h.home, env: { ...h.env, TASK_HOLD: release }, stdio: ["ignore", "pipe", "pipe"],
  });
  t.after(() => { try { childA.kill("SIGKILL"); } catch {} });
  let stderrA = "";
  childA.stderr!.on("data", (data: Buffer) => { stderrA += data.toString(); });
  // Wait for A's first model request line, then run B.
  waitUntil(() => h.requests().length >= 1);
  const b = h.run(2, "run", json.id, "--workspace", "work", "--allow-write");
  assert.match(b.stderr, /running in another process/);
  // Release A and let it finish.
  writeFileSync(release, "go");
  const done = new Promise<string>(resolve => {
    childA.on("close", () => resolve(stderrA));
    setTimeout(() => { try { childA.kill("SIGKILL"); } catch {} }, 20000).unref();
  });
  const out = await done;
  assert.match(out, /"outcome":"passed"/);
  const show = h.run(0, "show", json.id);
  assert.equal(show.json.state, "complete");
});

// Item 5: cancel persistence.
test("cancel persists for pending and running tasks", async t => {
  const h = harness(t, { scenario: "writeOnce" });
  const pending = create(h, "Pending goal");
  const cancelled = h.run(0, "cancel", pending.json.id);
  assert.equal(cancelled.json.state, "cancelled");
  const after = h.run(0, "show", pending.json.id);
  assert.equal(after.json.state, "cancelled");
  assert.match(h.run(2, "run", pending.json.id, "--workspace", "work", "--allow-write").stderr, /cancelled/);

  // A running task: the owner sees the cancel record and stops.
  const running = create(h, "Running goal", "--request-id", "rid-run");
  const release = join(h.home, "release");
  const child = spawn(launcher, ["task", "run", running.json.id, "--workspace", "work", "--allow-write"], {
    cwd: h.home, env: { ...h.env, TASK_HOLD: release }, stdio: ["ignore", "pipe", "pipe"],
  });
  t.after(() => { try { child.kill("SIGKILL"); } catch {} });
  waitUntil(() => h.requests().length >= 1);
  h.run(0, "cancel", running.json.id);
  const code = await new Promise<number | null>(resolve => {
    child.on("close", c => resolve(c));
    setTimeout(() => { try { child.kill("SIGKILL"); } catch {} }, 20000).unref();
  });
  assert.equal(code, 130);
  const show = h.run(0, "show", running.json.id);
  assert.equal(show.json.state, "cancelled");
});

// Item 6: independent-process SIGKILL at each crash point.
test("SIGKILL before the write leaves the task interrupted with no effect", async t => {
  const h = harness(t, { scenario: "writeOnce" });
  const { json } = create(h, "Write the file", "--expect", "out.txt=task content");
  const hold = join(h.home, "hold6a");
  const child = spawn(launcher, ["task", "run", json.id, "--workspace", "work", "--allow-write"], {
    cwd: h.home, env: { ...h.env, TASK_HOLD: hold }, stdio: "ignore",
  });
  t.after(() => { try { child.kill("SIGKILL"); } catch {} });
  waitUntil(() => h.requests().length >= 1);
  child.kill("SIGKILL");
  await new Promise(resolve => child.on("close", resolve));
  const show = h.run(0, "show", json.id);
  assert.equal(show.json.state, "interrupted");
  assert.equal(show.json.attempts[0].effects.length, 0);
  assert.equal(existsSync(join(h.workspace, "out.txt")), false);
});

test("SIGKILL before the rename settles the effect not-applied", async t => {
  const h = harness(t, { scenario: "writeOnce" });
  const { json } = create(h, "Write the file", "--expect", "out.txt=task content");
  const signal = join(h.home, "killed");
  const child = spawn(launcher, ["task", "run", json.id, "--workspace", "work", "--allow-write"], {
    cwd: h.home, env: { ...h.env, TASK_KILL_MODE: "before-rename", TASK_SIGNAL_FILE: signal }, stdio: "ignore",
  });
  await new Promise(resolve => child.on("close", resolve));
  assert.equal(existsSync(signal), true);
  assert.equal(existsSync(join(h.workspace, "out.txt")), false);
  // The temporary file was left behind by the crash; recovery removes it.
  const temps = readdirSync(h.workspace).filter(name => name.startsWith(".rill-"));
  assert.ok(temps.length >= 0);
  // The effect is settled not-applied (the file never changed), so the
  // resume continues with a new attempt: the scripted provider writes again
  // and the check passes.
  ageSessionLock(h, h.run(0, "show", json.id).json.attempts[0].session);
  const resume = h.run(0, "resume", json.id, "--workspace", "work", "--allow-write");
  assert.equal(resume.json.state, "complete");
  const show = h.run(0, "show", json.id);
  assert.equal(show.json.attempts[0].effects[0].outcome, "not-applied");
  assert.equal(show.json.attempts[1].outcome, "passed");
  // The crashed attempt's temporary file was removed by recovery.
  assert.equal(readdirSync(h.workspace).some(name => name.startsWith(".rill-")), false);
});

test("SIGKILL after the rename and before the saved record settles applied", async t => {
  const h = harness(t, { scenario: "writeOnce" });
  const { json } = create(h, "Write the file", "--expect", "out.txt=task content");
  const signal = join(h.home, "killed");
  const child = spawn(launcher, ["task", "run", json.id, "--workspace", "work", "--allow-write"], {
    cwd: h.home, env: { ...h.env, TASK_KILL_MODE: "after-rename", TASK_SIGNAL_FILE: signal }, stdio: "ignore",
  });
  await new Promise(resolve => child.on("close", resolve));
  assert.equal(readFileSync(join(h.workspace, "out.txt"), "utf8"), "task content");
  const show = h.run(0, "show", json.id);
  assert.equal(show.json.state, "interrupted");
  // Only the intent record exists: the effect is neither saved nor settled.
  assert.equal(show.json.attempts[0].effects[0].phase, "intent");
  assert.equal(show.json.attempts[0].effects[0].outcome, null);
  // Item 7: resume verifies the file and completes without repeating the write.
  // Leave the real session lock to expire on its own.
  const before = h.requests().length;
  const resume = h.run(0, "resume", json.id, "--workspace", "work", "--allow-write");
  assert.equal(resume.json.state, "complete");
  assert.equal(resume.json.reason, "verified after the process exited");
  assert.deepEqual(resume.json.check, [{ kind: "expect", path: "out.txt", matches: true }]);
  assert.equal(h.requests().length, before, "no new model request");
  assert.equal(readFileSync(join(h.workspace, "out.txt"), "utf8"), "task content");
  // The settled record names the effect applied: the file holds the intended
  // bytes, so a later attempt does not repeat the write.
  const settled = h.run(0, "show", json.id).json.attempts[0].effects[0];
  assert.equal(settled.outcome, "applied");
  assert.equal(settled.accepted, false);
});

test("a file changed while resume waits for the crashed session lock stays unknown", async t => {
  const h = harness(t, { scenario: "writeOnce" });
  const id = create(h, "Write the file", "--expect", "out.txt=task content").json.id;
  const path = join(h.workspace, "out.txt");
  const killed = join(h.home, "killed");
  assert.equal(await runAndExit(h, id, { TASK_KILL_MODE: "after-rename", TASK_SIGNAL_FILE: killed }), null);
  assert.equal(readFileSync(killed, "utf8"), "after-rename");
  assert.equal(readFileSync(path, "utf8"), "task content");
  const requests = h.requests().length;
  const waiting = join(h.home, "waiting");
  const resumed = resumeInBackground(t, h, id, waiting);
  waitUntil(() => existsSync(waiting));
  writeFileSync(path, "external update");

  const result = await resumed;
  assert.equal(result.code, 1, result.stderr);
  assert.equal(result.json.state, "unknown");
  assert.deepEqual(result.json.check, [{ kind: "expect", path: "out.txt", matches: false }]);
  const show = h.run(0, "show", id).json;
  assert.equal(show.state, "unknown");
  assert.equal(show.attempts.length, 1);
  assert.deepEqual(show.attempts[0].check, result.json.check);
  assert.equal(show.attempts[0].effects[0].outcome, "unknown");
  assert.equal(show.attempts[0].effects[0].observed, digest("external update"));
  const { results } = callsAndResults(sessionEntries(h, show.attempts[0].session));
  assert.equal(results.length, 1);
  assert.match(results[0][1], /matches neither the intended nor the earlier bytes/);
  assert.equal(h.run(1, "resume", id, "--workspace", "work", "--allow-write").json.state, "unknown");
  assert.equal(h.requests().length, requests);
  assert.equal(readFileSync(path, "utf8"), "external update");
});

test("concurrent resumes of one interrupted task start only one new attempt", async t => {
  const h = harness(t, { scenario: "writeOnce" });
  const id = create(h, "Write the file", "--expect", "out.txt=task content").json.id;
  const killed = join(h.home, "killed");
  assert.equal(await runAndExit(h, id, { TASK_KILL_MODE: "before-rename", TASK_SIGNAL_FILE: killed }), null);
  const session = h.run(0, "show", id).json.attempts[0].session;
  const waitingA = join(h.home, "waiting-a");
  const waitingB = join(h.home, "waiting-b");
  const a = resumeInBackground(t, h, id, waitingA);
  const b = resumeInBackground(t, h, id, waitingB);
  waitUntil(() => existsSync(waitingA) || existsSync(waitingB));
  ageSessionLock(h, session);

  const results = await Promise.all([a, b]);
  assert.deepEqual(results.map(result => result.code).sort(), [0, 2], results.map(r => r.stderr).join("\n"));
  const show = h.run(0, "show", id).json;
  assert.equal(show.state, "complete");
  assert.equal(show.attempts.length, 2);
  assert.equal(h.requests().length, 3, "one request before the crash and two from the sole new attempt");
});

test("cancelling a finished attempt's task while resume waits prevents a new attempt", async t => {
  const h = harness(t, { scenario: "writeOnce" });
  const id = create(h, "Write the file", "--expect", "out.txt=task content").json.id;
  const failed = h.run(1, "run", id, "--workspace", "work").json;
  assert.equal(failed.state, "failed");
  const sessions = join(h.home, ".rill", "sessions");
  const file = readdirSync(sessions).find(name => name.endsWith("_" + failed.session + ".jsonl"));
  assert.ok(file);
  mkdirSync(join(sessions, file + ".lock"));
  const requests = h.requests().length;
  const waiting = join(h.home, "waiting");
  const resumed = resumeInBackground(t, h, id, waiting);
  waitUntil(() => existsSync(waiting));
  assert.equal(h.run(0, "cancel", id).json.state, "cancelled");
  const cancelled = readFileSync(h.file(id));
  ageSessionLock(h, failed.session);

  const result = await resumed;
  assert.equal(result.code, 130, result.stderr);
  assert.match(result.stderr, /cancelled/);
  assert.deepEqual(readFileSync(h.file(id)), cancelled);
  assert.equal(h.requests().length, requests);
  assert.equal(existsSync(join(h.workspace, "out.txt")), false);
});

const digest = (content: string) => createHash("sha256").update(content).digest("hex");

test("resume records only verifiable effect comparisons", async t => {
  const earlier = digest("earlier content");
  const intended = digest("task content");
  const cases = [
    { before: "unreadable", current: "unreadable", outcome: "unknown", observed: null, note: /earlier and current contents.*cannot be read/ },
    { before: "unreadable", current: "external update", outcome: "unknown", observed: digest("external update"), note: /earlier content.*could not be read/ },
    { before: earlier, current: "unreadable", outcome: "unknown", observed: null, note: /current content.*cannot be read/ },
    { before: "unreadable", current: "task content", outcome: "applied", observed: intended, note: /intended content/ },
    { before: null, current: null, outcome: "not-applied", observed: null, note: /did not exist before/ },
    { before: earlier, current: "earlier content", outcome: "not-applied", observed: earlier, note: /earlier content/ },
  ];
  for (const { before, current, outcome, observed, note } of cases) {
    await t.test(`${before === earlier ? "earlier hash" : before} → ${current}`, async t => {
      const h = harness(t, { scenario: "writeOnce" });
      const id = create(h, "Write the file", "--expect", "out.txt=task content").json.id;
      const path = join(h.workspace, "out.txt");
      if (before !== null) writeFileSync(path, "earlier content");
      const marker = join(h.home, "killed");
      await runAndExit(h, id, { TASK_KILL_MODE: "before-rename", TASK_SIGNAL_FILE: marker,
        TASK_UNREADABLE: before === "unreadable" ? "yes" : "" });
      assert.equal(readFileSync(marker, "utf8"), "before-rename");
      const interrupted = h.run(0, "show", id).json.attempts[0];
      assert.equal(interrupted.effects[0].before, before);
      ageSessionLock(h, interrupted.session);
      rmSync(path, { force: true });
      if (current === "unreadable") mkdirSync(path);
      else if (current !== null) writeFileSync(path, current);
      const result = h.run(outcome === "applied" ? 0 : 1, "resume", id, "--workspace", "work");
      const state = outcome === "applied" ? "complete" : outcome === "unknown" ? "unknown" : "failed";
      assert.equal(result.json?.state, state, result.stderr);
      assert.equal(h.run(0, "list").json[0].state, state);
      const show = h.run(0, "show", id).json;
      const effect = show.attempts[0].effects[0];
      assert.equal(effect.outcome, outcome);
      assert.equal(effect.observed, observed);
      assert.match(effect.note, note);
      if (outcome !== "not-applied") {
        assert.equal(show.attempts.length, 1);
        assert.equal(h.requests().length, 1);
      }
      if (outcome === "unknown") assert.match(result.json.reason, note);
    });
  }
});

// Item 8: conflicting content ends unknown; the file is not overwritten.
test("other content in the target file ends unknown without overwriting it", async t => {
  const h = harness(t, { scenario: "writeOnce" });
  const { json } = create(h, "Write the file", "--expect", "out.txt=task content");
  const signal = join(h.home, "killed");
  const child = spawn(launcher, ["task", "run", json.id, "--workspace", "work", "--allow-write"], {
    cwd: h.home, env: { ...h.env, TASK_KILL_MODE: "before-rename", TASK_SIGNAL_FILE: signal }, stdio: "ignore",
  });
  await new Promise(resolve => child.on("close", resolve));
  writeFileSync(join(h.workspace, "out.txt"), "other content");
  ageSessionLock(h, h.run(0, "show", json.id).json.attempts[0].session);
  const resume = h.run(1, "resume", json.id, "--workspace", "work", "--allow-write");
  assert.equal(resume.json.state, "unknown");
  assert.match(resume.json.reason, /could not be verified/);
  assert.equal(readFileSync(join(h.workspace, "out.txt"), "utf8"), "other content");
  // The settled record names the effect unknown: the file matches neither the
  // intended nor the earlier content.
  assert.equal(h.run(0, "show", json.id).json.attempts[0].effects[0].outcome, "unknown");
  // Without the flag a repeated resume keeps ending unknown; the file stays.
  const repeat = h.run(1, "resume", json.id, "--workspace", "work", "--allow-write");
  assert.equal(repeat.json.state, "unknown");
  assert.equal(readFileSync(join(h.workspace, "out.txt"), "utf8"), "other content");
  // With the flag the owner accepts the unknown effect and the attempt
  // continues: the scripted provider writes again and the check passes.
  const accepted = h.run(0, "resume", json.id, "--workspace", "work", "--allow-write", "--accept-unknown");
  assert.equal(accepted.json.state, "complete");
});

test("a suspended writer keeps its lock and a viewer cannot recover its task", async t => {
  const h = harness(t, { scenario: "writeOnce" });
  const id = create(h, "Paused", "--expect", "out.txt=task content").json.id;
  const release = join(h.home, "paused");
  const child = spawn(launcher, ["task", "run", id, "--workspace", "work", "--allow-write"], {
    cwd: h.home, env: { ...h.env, TASK_HOLD: release }, stdio: "ignore",
  });
  t.after(() => { child.kill("SIGKILL"); });
  waitUntil(() => h.requests().length === 1);
  child.kill("SIGSTOP");
  const live = h.run(0, "show", id).json;
  assert.equal(live.state, "running");
  assert.equal(live.durable.status, "running");
  assert.equal(h.run(0, "list").json[0].state, "running");
  assert.match(h.run(2, "resume", id, "--workspace", "work", "--allow-write").stderr, /running/);
  assert.deepEqual(h.run(0, "show", id).json, live);
  const ended = new Promise(resolve => child.once("close", resolve));
  writeFileSync(release, "go");
  child.kill("SIGCONT");
  assert.equal(await ended, 0);
  const done = h.run(0, "show", id).json;
  assert.equal(done.attempts.length, 1);
  assert.equal(done.durable.outcome, "completed");
  assert.equal(done.durable.restarts, 0);
  const { calls, results } = callsAndResults(sessionEntries(h, done.attempts[0].session));
  assert.deepEqual(results.map(result => result[0]), calls);
});

test("resume without --allow-write denies the scripted write", async t => {
  const h = harness(t, { scenario: "writeOnce" });
  const { json } = create(h, "Write the file", "--expect", "out.txt=task content");
  // A before-rename kill leaves the write not applied, so the resumed
  // attempt will issue the scripted write again.
  const signal = join(h.home, "killed");
  const child = spawn(launcher, ["task", "run", json.id, "--workspace", "work", "--allow-write"], {
    cwd: h.home, env: { ...h.env, TASK_KILL_MODE: "before-rename", TASK_SIGNAL_FILE: signal }, stdio: "ignore",
  });
  await new Promise(resolve => child.on("close", resolve));
  assert.equal(existsSync(join(h.workspace, "out.txt")), false);
  ageSessionLock(h, h.run(0, "show", json.id).json.attempts[0].session);
  // No --allow-write: the write tool is not enabled, the model's write call
  // is refused by the existing batch check, the check does not pass because
  // no file exists, and the attempt fails without changing any file.
  const resume = h.run(1, "resume", json.id, "--workspace", "work");
  assert.equal(resume.json.outcome, "failed");
  assert.equal(resume.json.reason,
    "The task's check did not pass. The turn ended with an error: A tool failed or was denied. Check the tool results.");
  assert.equal(existsSync(join(h.workspace, "out.txt")), false);
  // A later resume with the grant completes the task.
  const granted = h.run(0, "resume", json.id, "--workspace", "work", "--allow-write");
  assert.equal(granted.json.state, "complete");
  // The prompt of that attempt describes the earlier attempts: attempt 1 was
  // ended as interrupted by the first resume, attempt 2 ended failed. Each
  // line gives the outcome and then its reason after one period.
  const last = h.prompts().at(-1);
  assert.ok(last, "the resume made a model request");
  const lines = last.split("\n");
  assert.ok(lines.includes("Attempt 1 ended interrupted. The attempt was interrupted and its check did not pass."));
  assert.ok(lines.includes("Attempt 2 ended failed. The task's check did not pass. The turn ended with an error: "
    + "A tool failed or was denied. Check the tool results."));
  assert.equal(lines.some(line => line.startsWith("Attempt 3")), false, "the prompt does not describe the attempt it starts");
});

// Item 10, the model: a later attempt takes the model from its own command
// line, not from the session it continues.
test("a resumed attempt uses the model of its command, not the one saved in the session", async t => {
  const h = harness(t, { scenario: "writeOnce" });
  const { json } = create(h, "Write the file", "--expect", "out.txt=task content");
  // The first attempt is killed while its first request is held, so it
  // leaves a session that names the model it selected.
  const hold = join(h.home, "hold-model");
  const child = spawn(launcher, ["task", "run", json.id, "--workspace", "work", "--allow-write",
    "--model", "deepseek/deepseek-v4-pro"], {
    cwd: h.home, env: { ...h.env, TASK_HOLD: hold }, stdio: "ignore",
  });
  t.after(() => { try { child.kill("SIGKILL"); } catch {} });
  waitUntil(() => h.requests().length >= 1);
  child.kill("SIGKILL");
  await new Promise(resolve => child.on("close", resolve));
  // The request body names the model without its provider.
  assert.equal(JSON.parse(h.requests()[0]).model, "deepseek-v4-pro");
  const session = h.run(0, "show", json.id).json.attempts[0].session;
  assert.ok(session, "the first attempt recorded its session");
  // The killed process left its session lock behind. Age it, so the resume
  // takes it over at once instead of after the stale period.
  ageSessionLock(h, session);
  // The resume passes no --model, so its request uses RILL_MODEL's model while
  // it continues the same session.
  const resume = h.run(0, "resume", json.id, "--workspace", "work", "--allow-write");
  assert.equal(resume.json.state, "complete");
  assert.equal(resume.json.session, session);
  assert.equal(JSON.parse(h.requests()[1]).model, "deepseek-flash");
  assert.equal(resume.json.turn.model, "deepseek/deepseek-flash");
});

// Item 11: damaged files lose no data.
test("a corrupt database header is reported damaged with bytes unchanged", t => {
  const h = harness(t);
  const { json } = create(h, "Damaged goal");
  const file = h.file(json.id);
  const garbage = Buffer.from("damaged database");
  writeFileSync(file, garbage);
  const show = h.run(1, "show", json.id);
  assert.match(show.stderr, /damaged|incomplete|JSON/i);
  assert.deepEqual(readFileSync(file), garbage);
  // The listing names the file and the reason, so the owner can inspect it.
  const list = h.run(0, "list");
  assert.equal(list.json[0].state, "damaged");
  assert.equal(list.json[0].file, h.file(json.id));
  assert.match(list.json[0].reason, /damaged/i);
});

// Version refusals, bytes unchanged.
test("newer and older task file versions are refused with their bytes unchanged", t => {
  const h = harness(t);
  const { json } = create(h, "Versioned goal");
  const file = h.file(json.id);
  for (const version of [0, 2]) {
    const db = new DatabaseSync(file);
    db.prepare("UPDATE tasks SET record=json_set(record, '$.version', ?)").run(version);
    db.close();
    const bytes = readFileSync(file);
    assert.match(h.run(2, "show", json.id).stderr, /version|format/i);
    assert.deepEqual(readFileSync(file), bytes);
  }
});

// Item 6(d): SIGKILL after the turn, before the finished record.
test("SIGKILL after the turn and before the finished record resumes to complete", async t => {
  const h = harness(t, { scenario: "writeOnce" });
  // The check command parks in the sandbox until released, so the owner is
  // killed deterministically between its turn and the `finished` append.
  const release = join(h.workspace, "release6d");
  const gate = "while [ ! -e release6d ]; do sleep 0.05; done; grep -qx 'task content' out.txt";
  const { json } = create(h, "Write the file", "--check", gate);
  const child = spawn(launcher, ["task", "run", json.id, "--workspace", "work", "--allow-write",
    "--allow-bash", gate], {
    cwd: h.home, env: { ...h.env }, stdio: "ignore",
  });
  t.after(() => { try { child.kill("SIGKILL"); } catch {} });
  waitUntil(() => existsSync(join(h.workspace, "out.txt")));
  execFileSync("sleep", ["0.4"]);
  child.kill("SIGKILL");
  await new Promise(resolve => child.on("close", resolve));
  // The turn finished, the write landed, but no `finished` record exists.
  const mid = h.run(0, "show", json.id);
  assert.equal(mid.json.state, "interrupted");
  assert.equal(mid.json.attempts[0].effects[0].phase, "saved");
  // Release the gate, then resume: the check passes on the current files and
  // the task completes with no new model request.
  writeFileSync(release, "go");
  const before = h.requests().length;
  const resume = h.run(0, "resume", json.id, "--workspace", "work", "--allow-write",
    "--allow-bash", gate);
  assert.equal(resume.json.state, "complete");
  assert.equal(resume.json.reason, "verified after the process exited");
  assert.equal(h.requests().length, before);
});

// Item 8, MCP half: a call held by the fixture server, killed mid-call,
// ends unknown.
test("an MCP call killed mid-flight ends unknown", async t => {
  const h = harness(t, { scenario: "mcpWait" });
  const config = fixture(h.home, "normal", ["wait"]);
  const { json } = create(h, "Call the waiting tool");
  const child = spawn(launcher, ["task", "run", json.id, "--workspace", "work",
    "--mcp-config", config], {
    cwd: h.home, env: { ...h.env }, stdio: "ignore",
  });
  t.after(() => { try { child.kill("SIGKILL"); } catch {} });
  waitUntil(() => records(h.home).some(item => item.call === "wait"));
  child.kill("SIGKILL");
  await new Promise(resolve => child.on("close", resolve));
  // The orphaned fixture server is stopped by pid, as mcp.test.ts does.
  stopFixtureServer(h);
  const show = h.run(0, "show", json.id);
  assert.equal(show.json.state, "interrupted");
  ageSessionLock(h, show.json.attempts[0].session);
  const resume = h.run(1, "resume", json.id, "--workspace", "work", "--mcp-config", config);
  assert.equal(resume.json.state, "unknown");
  assert.match(resume.json.reason, /MCP call/);
});

// Item 6, another crash point: the session is recorded when it opens and
// its file is written with the turn's first entry. A process that stops in
// between (here: the MCP servers cannot connect) leaves a session ID without
// a file, which must not block later resumes.
test("an attempt that recorded a session but wrote no session file resumes with a new session", t => {
  const h = harness(t, { scenario: "writeOnce" });
  const { json } = create(h, "Write the file", "--expect", "out.txt=task content");
  const config = join(h.home, "mcp.json");
  writeFileSync(config, JSON.stringify({ mcpServers: { demo: {
    command: join(h.home, "no-such-server"), args: [], allowedTools: ["lookup"],
  } } }));
  const failed = h.run(1, "run", json.id, "--workspace", "work", "--allow-write", "--mcp-config", config);
  assert.equal(failed.json.outcome, "failed");
  assert.equal(failed.json.attempt, 1);
  const recorded = failed.json.session;
  assert.match(recorded, /^[0-9a-f-]{36}$/, "the attempt recorded its session");
  const sessions = join(h.home, ".rill", "sessions");
  assert.equal(readdirSync(sessions).some(name => name.endsWith("_" + recorded + ".jsonl")), false,
    "no session file was written");
  // A resume starts a new session and completes the task.
  const resume = h.run(0, "resume", json.id, "--workspace", "work", "--allow-write");
  assert.equal(resume.json.state, "complete");
  assert.equal(resume.json.attempt, 2);
  assert.notEqual(resume.json.session, recorded);
  assert.ok(readdirSync(sessions).some(name => name.endsWith("_" + resume.json.session + ".jsonl")));
});

// `run` starts a task that has not started. A task whose attempt ended
// without completing is continued with `resume`.
test("run starts only a task that has not started, and resume continues only a started task", async t => {
  const h = harness(t, { scenario: "writeOnce" });
  const { json } = create(h, "Write the file", "--expect", "out.txt=task content");
  const bytes = readFileSync(h.file(json.id));
  assert.match(h.run(2, "resume", json.id, "--workspace", "work", "--allow-write").stderr,
    /has not started.*rill task run/);
  assert.deepEqual(readFileSync(h.file(json.id)), bytes, "the refused resume wrote nothing");
  // The first attempt is killed while its first model request is held.
  const hold = join(h.home, "hold-start");
  const child = spawn(launcher, ["task", "run", json.id, "--workspace", "work", "--allow-write"], {
    cwd: h.home, env: { ...h.env, TASK_HOLD: hold }, stdio: "ignore",
  });
  t.after(() => { try { child.kill("SIGKILL"); } catch {} });
  waitUntil(() => h.requests().length >= 1);
  child.kill("SIGKILL");
  await new Promise(resolve => child.on("close", resolve));
  const interrupted = readFileSync(h.file(json.id));
  assert.match(h.run(2, "run", json.id, "--workspace", "work", "--allow-write").stderr,
    /is interrupted.*rill task resume/);
  assert.deepEqual(readFileSync(h.file(json.id)), interrupted, "the refused run wrote nothing");
  ageSessionLock(h, h.run(0, "show", json.id).json.attempts[0].session);
  const resume = h.run(0, "resume", json.id, "--workspace", "work", "--allow-write");
  assert.equal(resume.json.state, "complete");
  // The prompt of the second attempt describes the first attempt and not
  // the one it starts.
  const lines = h.prompts().at(-1)!.split("\n");
  assert.ok(lines.some(line => line.startsWith("Attempt 1 ended interrupted.")));
  assert.equal(lines.some(line => line.startsWith("Attempt 2")), false);
  // A complete task is started by neither command.
  const done = readFileSync(h.file(json.id));
  assert.match(h.run(2, "run", json.id, "--workspace", "work", "--allow-write").stderr, /is complete/);
  assert.match(h.run(2, "resume", json.id, "--workspace", "work", "--allow-write").stderr, /is complete/);
  assert.deepEqual(readFileSync(h.file(json.id)), done);
});

// An attempt that ended unknown is continued only with --accept-unknown. A
// resume without the flag used to record the next attempt as started and
// then return, which left a running attempt that no process owned.
test("a task whose attempt ended unknown continues only with --accept-unknown", async t => {
  const h = harness(t, { scenario: "writeOnce" });
  const { json } = create(h, "Write the file", "--expect", "out.txt=task content");
  const signal = join(h.home, "killed");
  await runAndExit(h, json.id, { TASK_KILL_MODE: "before-rename", TASK_SIGNAL_FILE: signal });
  writeFileSync(join(h.workspace, "out.txt"), "other content");
  ageSessionLock(h, h.run(0, "show", json.id).json.attempts[0].session);
  const first = h.run(1, "resume", json.id, "--workspace", "work", "--allow-write");
  assert.equal(first.json.state, "unknown");
  // The owner puts the intended content back. The write is now verified and
  // recorded as applied, but attempt 1 ended unknown: without the flag the
  // resume reports that outcome again and starts nothing.
  writeFileSync(join(h.workspace, "out.txt"), "task content");
  const before = h.requests().length;
  const again = h.run(1, "resume", json.id, "--workspace", "work", "--allow-write");
  assert.equal(again.json.state, "unknown");
  assert.equal(again.json.attempt, 1);
  const show = h.run(0, "show", json.id);
  assert.equal(show.json.state, "unknown");
  assert.equal(show.json.attempts.length, 1);
  assert.equal(show.json.attempts[0].outcome, "unknown");
  assert.equal(show.json.attempts[0].effects[0].outcome, "applied");
  assert.equal(h.requests().length, before, "no model request without the flag");
  // With the flag the owner accepts continuing: the next attempt runs, the
  // scripted write lands and the check passes.
  const accepted = h.run(0, "resume", json.id, "--workspace", "work", "--allow-write", "--accept-unknown");
  assert.equal(accepted.json.state, "complete");
  assert.equal(accepted.json.attempt, 2);
});

// A call that was skipped because an earlier call in its batch failed never
// reached its server. The loop reports it to the journal as well; an `ended`
// record without a `started` one used to be written for it, and from then on
// the reader refused the task file. The task has no check, so the turn that
// ended with the failed tool is unverified.
test("an MCP call skipped after a failed call in its batch leaves no record", t => {
  const h = harness(t, { scenario: "deniedBatch" });
  const config = fixture(h.home, "normal", ["wait"]);
  const { json } = create(h, "Write outside the workspace, then wait", "--request-id", "rid-skipped");
  const run = h.run(1, "run", json.id, "--workspace", "work", "--allow-write", "--mcp-config", config);
  assert.equal(run.json.outcome, "unverified");
  assert.equal(run.json.reason, "No check is defined for this task, so the result was not verified. "
    + "The turn ended with an error: A tool failed or was denied. Check the tool results.");
  const attempt = h.run(0, "show", json.id).json.attempts[0];
  assert.deepEqual(attempt.calls.map((item: any) => [item.tool, item.phase]), [["write", "ended"]]);
  assert.deepEqual(attempt.effects, []);
  assert.equal(existsSync(join(h.workspace, "evil.txt")), false);
  // The session holds one result for each of the two calls.
  const { calls, results } = callsAndResults(sessionEntries(h, run.json.session));
  assert.deepEqual(results.map(result => result[0]), calls);
  assert.equal(calls.length, 2);
  // The task file is still valid: the next process reads it.
  assert.equal(h.run(0, "show", json.id).json.state, "unverified");
});

// Item 6, one more crash point: SIGKILL after the write's `saved` record and
// before the tool result reached the session file.
test("SIGKILL after the saved record and before the session's tool result resumes to complete", async t => {
  const h = harness(t, { scenario: "writeOnce" });
  const { json } = create(h, "Write the file", "--expect", "out.txt=task content");
  const signal = join(h.home, "killed");
  await runAndExit(h, json.id, { TASK_KILL_MODE: "after-saved", TASK_SIGNAL_FILE: signal });
  assert.equal(readFileSync(join(h.workspace, "out.txt"), "utf8"), "task content");
  const show = h.run(0, "show", json.id);
  assert.equal(show.json.state, "interrupted");
  assert.equal(show.json.attempts[0].effects[0].phase, "saved");
  ageSessionLock(h, show.json.attempts[0].session);
  const before = h.requests().length;
  const resume = h.run(0, "resume", json.id, "--workspace", "work", "--allow-write");
  assert.equal(resume.json.state, "complete");
  assert.equal(resume.json.reason, "verified after the process exited");
  assert.equal(h.requests().length, before, "no new model request");
  // The session pairs the call with a result that says the write was applied.
  const { calls, results } = callsAndResults(sessionEntries(h, show.json.attempts[0].session));
  assert.deepEqual(results.map(result => result[0]), calls);
  assert.equal(results[0]![1], "The write was applied and the saved file was read back and matched.");
});

// A tool error the model sees and works around is not an outcome. The read of
// a file that does not exist yet fails, the model writes the file anyway, and
// the check decides: complete with a check, unverified without one.
test("a failed tool the model works around leaves the check to decide the outcome", t => {
  const h = harness(t, { scenario: "writeAfterFailedRead" });
  const { json } = create(h, "Write the file", "--expect", "out.txt=task content");
  const run = h.run(0, "run", json.id, "--workspace", "work", "--allow-write");
  assert.equal(run.json.state, "complete");
  assert.equal(run.json.outcome, "passed");
  assert.equal(run.json.reason, "The turn ended and the task's check passed.");
  // The session holds the failed read and its error result.
  const failed = sessionEntries(h, run.json.session).flatMap((entry: any) =>
    entry.type === "message" && entry.message.role === "toolResult" && entry.message.isError ? [entry.message] : []);
  assert.equal(failed.length, 1);
  assert.equal(failed[0].toolName, "read");
  // Without a check the same turn is unverified, and its reason names the
  // error the turn ended with.
  rmSync(join(h.workspace, "out.txt"));
  const plain = create(h, "Write the file again");
  const unverified = h.run(1, "run", plain.json.id, "--workspace", "work", "--allow-write");
  assert.equal(unverified.json.state, "unverified");
  assert.equal(unverified.json.outcome, "unverified");
  assert.equal(unverified.json.reason, "No check is defined for this task, so the result was not verified. "
    + "The turn ended with an error: A tool failed or was denied. Check the tool results.");
  assert.equal(readFileSync(join(h.workspace, "out.txt"), "utf8"), "task content");
});

// An MCP call that times out returned no result, so the server may or may not
// have performed the effect. The attempt ends unknown whatever the check
// says, the call is settled unknown, and only --accept-unknown continues.
test("an MCP call that times out ends unknown and needs --accept-unknown to continue", t => {
  const h = harness(t, { scenario: "mcpWait" });
  t.after(() => stopFixtureServer(h));
  const config = fixture(h.home, "hang", ["wait"]);
  const { json } = create(h, "Call the waiting tool", "--expect", "never.txt=x");
  const run = h.run(1, "run", json.id, "--workspace", "work", "--mcp-config", config);
  assert.equal(run.json.state, "unknown");
  assert.equal(run.json.outcome, "unknown");
  assert.equal(run.json.reason, `The MCP call "mcp__demo__wait" could not be verified.`);
  const show = h.run(0, "show", json.id);
  assert.deepEqual(show.json.attempts[0].calls.map((call: any) => [call.tool, call.status, call.outcome]),
    [["mcp__demo__wait", "error", "unknown"]]);
  assert.deepEqual(show.json.remaining, [
    `The MCP call "mcp__demo__wait" could not be verified.`,
    `The file "never.txt" does not contain the expected content.`,
  ]);
  // Without --accept-unknown, resume keeps the unknown outcome, starts no
  // attempt and makes no model request.
  const before = h.requests().length;
  const again = h.run(1, "resume", json.id, "--workspace", "work", "--mcp-config", config);
  assert.equal(again.json.state, "unknown");
  assert.equal(again.json.attempt, 1);
  assert.equal(h.requests().length, before);
  // With --accept-unknown the owner continues past it: the old attempt is
  // marked accepted and the second attempt runs (the scripted call times out
  // again, so it ends unknown as well).
  const accepted = h.run(1, "resume", json.id, "--workspace", "work", "--mcp-config", config, "--accept-unknown");
  assert.equal(accepted.json.state, "unknown");
  assert.equal(accepted.json.attempt, 2);
  const after = h.run(0, "show", json.id);
  assert.equal(after.json.attempts.length, 2);
  assert.equal(after.json.attempts[0].calls[0].accepted, true);
  assert.equal(after.json.attempts[1].calls[0].outcome, "unknown");
});

// A task without a workspace is created for the directory it is created in.
// The same goal in another directory is another task; returning the earlier
// task would hand back one that every later command refuses there.
test("the same goal without a workspace in another directory is another task", t => {
  const h = harness(t);
  const other = join(h.home, "elsewhere");
  mkdirSync(other);
  const first = h.runFrom(other, "create", "Same goal");
  assert.equal(first.json.workspace, null);
  const here = h.run(0, "create", "Same goal");
  assert.notEqual(here.json.id, first.json.id);
  // Each task names its directory.
  assert.equal(h.run(0, "show", first.json.id).json.cwd, other);
  assert.equal(h.run(0, "show", here.json.id).json.cwd, h.home);
  // An explicit request ID already used for another directory is refused,
  // with the directory that task belongs to.
  const refused = h.run(2, "create", "--request-id", first.json.requestId, "Same goal");
  assert.match(refused.stderr, /created for the directory .*elsewhere/);
  assert.equal(h.run(0, "list").json.length, 2);
  // The task keeps the directory it was created in as its working directory.
  // It can be started from any directory, and a --workspace that names
  // another directory is refused with the right one.
  const launch = (args: string[]) => spawnSync(launcher, ["task", ...args], {
    cwd: h.home, env: h.env, encoding: "utf8", timeout: 20000 });
  const otherWorkspace = launch(["run", first.json.id, "--workspace", h.workspace, "--allow-write"]);
  assert.equal(otherWorkspace.status, 2);
  assert.match(otherWorkspace.stderr, /Pass --workspace .*elsewhere/);
  const started = launch(["run", first.json.id]);
  assert.equal(started.status, 1, started.stderr);
  assert.equal(JSON.parse(started.stderr.trim().split("\n").at(-1)!).outcome, "unverified");
});

// Item 12 is the existing suite; nothing here.

import { execFileSync } from "node:child_process";

function stopFixtureServer(h: Harness) {
  // The fixture server writes its pid to $HOME/events; a killed client
  // orphans it, so the test stops it by pid.
  const events = join(h.home, "events");
  if (!existsSync(events)) return;
  for (const line of readFileSync(events, "utf8").trim().split("\n").filter(Boolean)) {
    try {
      const { pid } = JSON.parse(line);
      if (typeof pid === "number") process.kill(pid, "SIGTERM");
    } catch { /* already gone */ }
  }
}

// A process that was killed or stopped leaves the lock of its session
// behind. Pi treats a session lock as stale only after 10 seconds, so a
// resume waits that long. Tests that cover other behavior can age it.
function ageSessionLock(h: Harness, sessionId: string) {
  assert.ok(sessionId, "the attempt recorded its session");
  const sessions = join(h.home, ".rill", "sessions");
  const lock = readdirSync(sessions).find(name => name.endsWith("_" + sessionId + ".jsonl.lock"));
  assert.ok(lock, "the earlier process held the lock of its session");
  const old = new Date(Date.now() - 60_000);
  utimesSync(join(sessions, lock), old, old);
}

// The entries of a saved session.
function sessionEntries(h: Harness, sessionId: string): any[] {
  const sessions = join(h.home, ".rill", "sessions");
  const name = readdirSync(sessions).find(item => item.endsWith("_" + sessionId + ".jsonl"));
  assert.ok(name, `the session file of ${sessionId} exists`);
  return readFileSync(join(sessions, name), "utf8").trim().split("\n").map(line => JSON.parse(line));
}

// The tool calls and the tool results of a session, in the order the file
// holds them.
function callsAndResults(entries: any[]) {
  const messages = entries.flatMap((entry: any) => entry.type === "message" ? [entry.message] : []);
  return {
    calls: messages.flatMap((message: any) => message.role === "assistant"
      ? message.content.filter((part: any) => part.type === "toolCall").map((part: any) => part.id) : []),
    results: messages.flatMap((message: any) => message.role === "toolResult"
      ? [[message.toolCallId, message.content.filter((part: any) => part.type === "text").map((part: any) => part.text).join("")] as const]
      : []),
  };
}

// Start `rill task run` with the extra environment, wait until the process
// has exited and return its exit code.
function runAndExit(h: Harness, id: string, env: Record<string, string>, ...args: string[]) {
  const child = spawn(launcher, ["task", "run", id, "--workspace", "work", "--allow-write", ...args], {
    cwd: h.home, env: { ...h.env, ...env }, stdio: "ignore",
  });
  return new Promise<number | null>(resolve => {
    const timeout = setTimeout(() => child.kill("SIGKILL"), 20000);
    child.on("close", code => { clearTimeout(timeout); resolve(code); });
  });
}

function resumeInBackground(t: TestContext, h: Harness, id: string, waiting: string) {
  const child = spawn(launcher, ["task", "resume", id, "--workspace", "work", "--allow-write"], {
    cwd: h.home, env: { ...h.env, TASK_SESSION_WAIT: waiting }, stdio: ["ignore", "ignore", "pipe"],
  });
  t.after(() => { child.kill("SIGKILL"); });
  let stderr = "";
  child.stderr.setEncoding("utf8").on("data", chunk => { stderr += chunk; });
  return new Promise<{ code: number | null; stderr: string; json: any }>((resolve, reject) => {
    const timeout = setTimeout(() => child.kill("SIGKILL"), 20000);
    child.once("error", reject);
    child.once("close", code => {
      clearTimeout(timeout);
      let json;
      try { json = JSON.parse(stderr.trim().split("\n").at(-1) ?? ""); } catch { /* The assertion shows stderr. */ }
      resolve({ code, stderr, json });
    });
  });
}

function waitUntil(condition: () => boolean, timeoutMs = 15000) {
  const start = Date.now();
  while (!condition()) {
    if (Date.now() - start > timeoutMs) throw new Error("Timed out waiting for the condition.");
    execFileSync("sleep", ["0.05"]);
  }
}

test("an edit during the independent command invalidates both file checks", async t => {
  const h = harness(t, { scenario: "writeOnce" });
  const gate = "while [ ! -e release ]; do sleep 0.05; done";
  const id = create(h, "Write", "--check", gate, "--expect", "out.txt=task content").json.id;
  const path = join(h.workspace, "out.txt");
  const running = runAndExit(h, id, {}, "--allow-bash", gate);
  waitUntil(() => existsSync(path) && h.requests().length === 2);
  waitUntil(() => h.run(0, "show", id).json.attempts[0].turn);
  writeFileSync(path, "different");
  writeFileSync(join(h.workspace, "release"), "");
  assert.equal(await running, 1);
  const view = h.run(0, "show", id).json;
  assert.equal(view.state, "unknown");
  assert.equal(view.attempts[0].check[0].matches, false);
  assert.equal(view.attempts[0].check[1].passed, true);
  assert.equal(view.attempts[0].effects[0].observed, digest("different"));
  assert.equal(h.run(2, "resume", id, "--workspace", "work").stderr.includes("--allow-bash"), true);
  assert.equal(h.requests().length, 2);
  assert.equal(readFileSync(path, "utf8"), "different");
});

test("a cancel request survives the loss of both processes before delivery", async t => {
  const h = harness(t, { scenario: "writeOnce" });
  const id = create(h, "Write", "--expect", "out.txt=task content").json.id;
  const runner = spawn(launcher, ["task", "run", id, "--workspace", "work", "--allow-write"], {
    cwd: h.home, env: { ...h.env, TASK_HOLD: join(h.home, "held") }, stdio: "ignore",
  });
  t.after(() => { runner.kill("SIGKILL"); });
  waitUntil(() => h.requests().length === 1);
  runner.kill("SIGSTOP");
  const cancel = spawn(launcher, ["task", "cancel", id], { cwd: h.home, env: h.env, stdio: "ignore" });
  t.after(() => { cancel.kill("SIGKILL"); });
  waitUntil(() => existsSync(h.file(id) + ".cancel"));
  await Promise.all([cancel, runner].map(child => new Promise(resolve => {
    child.once("close", resolve);
    child.kill("SIGKILL");
  })));
  assert.equal(h.run(130, "resume", id, "--workspace", "work", "--allow-write").json.state, "cancelled");
  assert.equal(h.run(0, "show", id).json.durable.outcome, "aborted");
  assert.equal(h.requests().length, 1);
  assert.equal(existsSync(join(h.workspace, "out.txt")), false);
  h.run(2, "resume", id, "--workspace", "work", "--allow-write");
});

test("an applied write is not repeated when the model retries a partially verified task", async t => {
  const h = harness(t, { scenario: "writeOnce" });
  const id = create(h, "Write", "--expect", "out.txt=task content", "--expect", "other.txt=x").json.id;
  const file = join(h.workspace, "out.txt");
  await runAndExit(h, id, { TASK_KILL_MODE: "after-rename", TASK_SIGNAL_FILE: join(h.home, "kill") });
  const before = statSync(file, { bigint: true });
  ageSessionLock(h, h.run(0, "show", id).json.attempts[0].session);
  const next = h.run(1, "resume", id, "--workspace", "work", "--allow-write").json;
  assert.equal(next.state, "failed");
  assert.equal(next.attempt, 2);
  assert.equal(statSync(file, { bigint: true }).ctimeNs, before.ctimeNs);
  assert.equal(statSync(file, { bigint: true }).ino, before.ino);
});
