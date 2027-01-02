import assert from "node:assert/strict";
import { spawn, spawnSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { once } from "node:events";
import { setTimeout } from "node:timers/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { test, type TestContext } from "node:test";
import { fileURLToPath } from "node:url";

const launcher = fileURLToPath(new URL("../../../rill", import.meta.url));

function fixture(t: TestContext, kill?: "after-rename", hold = false) {
  const home = mkdtempSync(join(tmpdir(), "rill-task-"));
  const workspace = join(home, "work");
  const requests = join(home, "requests");
  const marker = join(home, "killed");
  mkdirSync(workspace);
  const env = {
    ...process.env, HOME: home, TASK_SCENARIO: "writeOnce", TASK_REQUESTS: requests,
    TASK_KILL_MODE: kill ?? "", TASK_SIGNAL_FILE: marker, TASK_HOLD: hold ? join(home, "release") : "",
    NODE_OPTIONS: "--import=" + new URL("task-fetch.ts", import.meta.url).href,
    RILL_MODEL: "deepseek/deepseek-flash", DEEPSEEK_API_KEY: "synthetic-key",
  };
  const invoke = (...args: string[]) => spawnSync(launcher, args, { cwd: home, env, encoding: "utf8", timeout: 15000 });
  t.after(() => {
    invoke("app-server", "daemon", "stop", "--force");
    rmSync(home, { recursive: true, force: true });
  });
  const started = invoke("app-server", "daemon", "start");
  assert.equal(started.status, 0, started.stderr);
  const create = () => {
    const result = invoke("task", "create", "--request-id", "synthetic", "--workspace", workspace,
      "--expect", "out.txt=task content", "Write the exact file.");
    assert.equal(result.status, 0, result.stderr);
    return JSON.parse(result.stdout);
  };
  return { home, workspace, requests, marker, invoke, create, env };
}

test("the launcher stores admission, worker transcript and one verified receipt in the app server database", t => {
  const { create, invoke, home, workspace } = fixture(t);
  const { id } = create();
  assert.match(id, /^[1-9][0-9]*$/);
  assert.equal(create().id, id);
  const run = invoke("task", "run", id, "--workspace", workspace, "--allow-write");
  assert.equal(run.status, 0, run.stderr);
  assert.equal(readFileSync(join(workspace, "out.txt"), "utf8"), "task content");
  const result = JSON.parse(invoke("task", "show", id).stdout);
  assert.equal(result.state, "complete");
  assert.equal(result.attempts[0].effects[0].outcome, "applied");
  const db = new DatabaseSync(join(home, ".rill", "runtime.sqlite"), { readOnly: true });
  try {
    const [receipt] = db.prepare("SELECT conversation_id, status FROM submissions WHERE request_id=?").all("rill.result:" + id);
    assert.equal(receipt.conversation_id, 1);
    assert.equal(receipt.status, "done");
    const [input] = db.prepare("SELECT conversation_id FROM submissions WHERE request_id=?").all(`rill.attempt:${id}:1`);
    assert.equal(input.conversation_id, Number(result.conversation));
    assert.notEqual(input.conversation_id, receipt.conversation_id);
    assert.equal(existsSync(join(home, ".rill", "tasks")), false);
    assert.equal(existsSync(join(home, ".rill", "sessions")), false);
  } finally { db.close(); }
});

for (const changed of [false, true]) {
  test(changed ? "a changed target remains unknown after a runtime crash" :
    "a runtime crash after replacement can finish with no second model call", t => {
    const { create, invoke, marker, requests, workspace } = fixture(t, "after-rename");
    const { id } = create();
    const crashed = invoke("task", "run", id, "--workspace", workspace, "--allow-write");
    assert.equal(crashed.status, 1, crashed.stderr);
    assert.equal(readFileSync(marker, "utf8"), "after-rename");
    const path = join(workspace, "out.txt");
    assert.equal(readFileSync(path, "utf8"), "task content");
    if (changed) writeFileSync(path, "external change");
    const restarted = invoke("app-server", "daemon", "start");
    assert.equal(restarted.status, 0, restarted.stderr);
    const refused = invoke("task", "resume", id);
    assert.equal(refused.status, 2, refused.stderr);
    const resumed = invoke("task", "resume", id, "--workspace", workspace);
    assert.equal(resumed.status, changed ? 1 : 0, resumed.stderr);
    assert.equal(JSON.parse(resumed.stderr.trim().split("\n").at(-1)!).outcome, changed ? "unknown" : "passed");
    assert.equal(readFileSync(requests, "utf8").trim().split("\n").length, 1);
    assert.equal(readFileSync(path, "utf8"), changed ? "external change" : "task content");
  });
}

test("a separate client can inspect and permanently cancel an active task", async t => {
  const { create, invoke, env, home, workspace, requests } = fixture(t, undefined, true);
  const { id } = create();
  const runner = spawn(launcher, ["task", "run", id, "--workspace", workspace, "--allow-write"],
    { cwd: home, env, stdio: "ignore" });
  const exit = once(runner, "exit");
  t.after(() => { if (runner.exitCode === null) runner.kill(); });
  const deadline = Date.now() + 5000;
  while (!existsSync(requests) && Date.now() < deadline) await setTimeout(25);
  assert.ok(existsSync(requests), "the scripted request started");
  assert.equal(JSON.parse(invoke("task", "show", id).stdout).state, "running");
  const cancelled = invoke("task", "cancel", id);
  assert.equal(cancelled.status, 0, cancelled.stderr);
  assert.deepEqual(await exit, [130, null]);
  assert.equal(JSON.parse(invoke("task", "show", id).stdout).state, "cancelled");
  assert.equal(existsSync(join(workspace, "out.txt")), false);
});
