import assert from "node:assert/strict";
import { spawn, spawnSync } from "node:child_process";
import { once } from "node:events";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { setTimeout } from "node:timers/promises";
import { test, type TestContext } from "node:test";
import { launcher, hasTmux, startDaemon, terminal } from "./chat-pty.ts";
import { fixture as mcpFixture, records } from "./mcp-fixture.ts";
import { storedEntries } from "./runtime-records.ts";

const fixtureEnvironment = {
  NODE_OPTIONS: "--import=" + new URL("task-fetch.ts", import.meta.url).href,
  RILL_MODEL: "deepseek/deepseek-flash", DEEPSEEK_API_KEY: "synthetic-worker-key", TASK_SCENARIO: "background",
};

async function until<T>(read: () => T | undefined) {
  const deadline = Date.now() + 9000;
  do {
    const result = read();
    if (result !== undefined) return result;
    await setTimeout(40);
  } while (Date.now() < deadline);
  assert.fail("Timed out waiting for the background task.");
}

function fixture(t: TestContext, crash = false, scenario = "background") {
  const home = mkdtempSync(join(tmpdir(), "rill-worker-"));
  const workspace = join(home, "work");
  mkdirSync(workspace);
  const requests = join(home, "requests");
  const release = join(home, "release");
  const releaseMain = join(home, "release-main");
  const killed = join(home, "killed");
  const env = {
    ...process.env, ...fixtureEnvironment, HOME: home, TASK_SCENARIO: scenario,
    TASK_REQUESTS: requests, TASK_HOLD: release, TASK_HOLD_MAIN: releaseMain,
    TASK_KILL_MODE: crash ? "after-rename" : "", TASK_SIGNAL_FILE: killed,
  };
  const invoke = (...args: string[]) => spawnSync(launcher, args, { cwd: workspace, env, encoding: "utf8", timeout: 10000 });
  t.after(() => {
    invoke("app-server", "daemon", "stop", "--force");
    rmSync(home, { recursive: true, force: true });
  });
  const started = invoke("app-server", "daemon", "start");
  assert.equal(started.status, 0, started.stderr);
  function json(command: string, ...args: string[]) {
    const result = invoke("task", command, ...args);
    assert.equal(result.status, 0, result.stderr || result.error?.message);
    return JSON.parse(result.stdout);
  }
  function model(...args: string[]) {
    const result = invoke("model", "--daemon", "--workspace", workspace, ...args);
    assert.equal(result.status, 0, result.stderr || result.error?.message);
    return { reply: result.stdout, session: JSON.parse(result.stderr.trim().split("\n").at(-1)!).sessionId as string };
  }
  const reports = (id: string) => storedEntries(home, id).filter(entry => entry.kind === "rill.task-result");
  const calls = () => existsSync(requests) ? readFileSync(requests, "utf8").trim().split("\n").map(line => JSON.parse(line)) : [];
  return { env, home, workspace, release, releaseMain, killed, invoke, json, model, reports, calls };
}

test("a saved conversation delegates, keeps talking, and receives one verified report after clients exit", async t => {
  const f = fixture(t);
  const other = f.model("--new-session", "An unrelated conversation");
  const seed = f.model("--new-session", "PRIVATE MAIN HISTORY");
  const dispatch = f.model("--session", seed.session, "--allow-write", "Delegate a report");
  assert.equal(dispatch.reply, "Background assignment accepted.");
  const [task] = f.json("list");
  assert.equal(task.origin, seed.session);
  assert.equal(task.state, "running");
  assert.equal(f.model("--session", seed.session, "Unrelated question").reply, "Main conversation answer.");
  assert.deepEqual(f.reports(seed.session), []);
  const firstWorker = await until(() => f.calls().find(call => call.worker));
  assert.ok(!JSON.stringify(firstWorker.details).includes("PRIVATE MAIN HISTORY"));
  assert.ok(!firstWorker.tools.includes("delegate"));
  assert.ok(!firstWorker.tools.includes("bash"));
  assert.ok(!firstWorker.tools.some((tool: string) => tool.startsWith("mcp__")));
  const otherTurn = spawn(launcher, ["model", "--daemon", "--workspace", f.workspace, "--session", seed.session, "hold main"],
    { cwd: f.workspace, env: f.env, stdio: "ignore" });
  const finished = once(otherTurn, "exit");
  t.after(() => { if (otherTurn.exitCode === null) otherTurn.kill(); });
  await until(() => f.calls().find(call => call.user === "hold main"));
  writeFileSync(f.release, "");
  const report = await until(() => f.reports(seed.session)[0]);
  assert.equal(otherTurn.exitCode, null, "delivery leaves the running main turn alone");
  assert.equal((report.data as { outcome: string }).outcome, "complete");
  assert.match(JSON.stringify(report.data), /Worker report about synthetic files/);
  assert.equal(report.model, undefined);
  assert.deepEqual(f.reports(other.session), []);
  assert.equal(readFileSync(join(f.workspace, "out.txt"), "utf8"), "task content");
  assert.equal(f.calls().length, 8, "delivery made no additional model request");
  writeFileSync(f.releaseMain, "");
  assert.deepEqual(await finished, [0, null]);
  const stopped = f.invoke("app-server", "daemon", "stop", "--force");
  assert.equal(stopped.status, 0, stopped.stderr);
  const restarted = f.invoke("app-server", "daemon", "start");
  assert.equal(restarted.status, 0, restarted.stderr);
  assert.equal(f.json("show", task.id).state, "complete");
  assert.equal(f.reports(seed.session).length, 1);
  const database = join(f.home, ".rill", "runtime.sqlite");
  for (const file of [database, database + "-wal"]) {
    if (existsSync(file)) assert.ok(!readFileSync(file).includes(f.env.DEEPSEEK_API_KEY));
  }
});

test("cancelling a main request leaves its admitted worker running, and cancelling the worker leaves chat available", async t => {
  const f = fixture(t);
  const main = f.model("--new-session", "Start here");
  const process = spawn(launcher, ["model", "--daemon", "--workspace", f.workspace, "--session", main.session, "--allow-write",
    "Delegate and hold main"], { cwd: f.workspace, env: f.env, stdio: "ignore" });
  const exited = once(process, "exit");
  t.after(() => { if (process.exitCode === null) process.kill(); });
  await until(() => f.calls().find(call => call.worker));
  const [task] = f.json("list");
  process.kill("SIGINT");
  assert.deepEqual(await exited, [130, null]);
  assert.equal(f.json("show", task.id).state, "running");
  const nextTurn = spawn(launcher, ["model", "--daemon", "--workspace", f.workspace, "--session", main.session, "hold main"],
    { cwd: f.workspace, env: f.env, stdio: "ignore" });
  const finished = once(nextTurn, "exit");
  t.after(() => { if (nextTurn.exitCode === null) nextTurn.kill(); });
  await until(() => f.calls().find(call => call.user === "hold main"));
  assert.equal(f.json("cancel", task.id).state, "cancelled");
  assert.equal(nextTurn.exitCode, null);
  writeFileSync(f.releaseMain, "");
  assert.deepEqual(await finished, [0, null]);
  assert.equal(f.model("--session", main.session, "Still there?").reply, "Main conversation answer.");
  assert.match(JSON.stringify(f.reports(main.session)[0]?.data), /cancelled/);
  assert.ok(!existsSync(join(f.workspace, "out.txt")));
});

for (const changed of [false, true]) {
  test(changed ? "a changed file stays unknown after a background worker crashes" :
    "background CLI dispatch survives exit, and recovery verifies an applied write without replay", async t => {
    const f = fixture(t, true);
    const args = ["--workspace", f.workspace, "--allow-write", "--request-id", "report",
      "--expect", "out.txt=task content", "Make a report for the CLI"];
    const task = f.json("dispatch", ...args);
    assert.equal(task.state, "running");
    assert.deepEqual(f.json("dispatch", ...args), { ...task, created: false });
    writeFileSync(f.release, "");
    await until(() => existsSync(f.killed) ? true : undefined);
    const restarted = f.invoke("app-server", "daemon", "start");
    assert.equal(restarted.status, 0, restarted.stderr);
    const path = join(f.workspace, "out.txt");
    if (changed) writeFileSync(path, "externally changed");
    const interrupted = f.json("show", task.id);
    assert.equal(interrupted.state, "interrupted");
    assert.equal(f.invoke("task", "resume", task.id).status, 2);
    assert.equal(f.json("resume", task.id, "--workspace", f.workspace).id, task.id);
    const expected = changed ? "unknown" : "complete";
    await until(() => f.json("show", task.id).state === expected ? true : undefined);
    assert.equal(f.calls().length, 1);
    assert.equal(readFileSync(path, "utf8"), changed ? "externally changed" : "task content");
    assert.equal(f.reports(interrupted.origin).length, 1);
    assert.equal(f.json("dispatch", ...args).state, expected);
    if (changed) {
      f.json("resume", task.id, "--workspace", f.workspace);
      await until(() => f.json("show", task.id).state === "unknown" ? true : undefined);
      assert.equal(f.calls().length, 1);
      assert.equal(f.reports(interrupted.origin).length, 1);
    }
  });
}

test("delegation inherits the actual tool and workspace limits", async t => {
  const f = fixture(t);
  writeFileSync(join(f.home, "private.txt"), "outside-workspace-data");
  const main = f.model("--new-session", "Delegate escape");
  const [escape] = f.json("list");
  const escaped = await until(() => {
    const task = f.json("show", escape.id);
    return task.state === "failed" ? task : undefined;
  });
  assert.equal(escaped.attempts[0].turn.reason, "error");
  assert.ok(!JSON.stringify(f.calls()).includes("outside-workspace-data"));
  f.model("--session", main.session, "Delegate write without permission");
  const denied = f.json("list").find((task: { id: string }) => task.id !== escape.id);
  await until(() => f.json("show", denied.id).state === "failed" ? true : undefined);
  const call = f.calls().find(call => call.worker && call.user.startsWith("Try to write"));
  assert.ok(!call.tools.includes("write"));
  assert.ok(!existsSync(join(f.workspace, "out.txt")));
});

test("a background MCP call with a lost reply keeps its uncertainty across restart", async t => {
  const f = fixture(t, false, "mcpWait");
  const config = mcpFixture(f.home, "lost", ["wait"]);
  writeFileSync(f.release, "");
  const task = f.json("dispatch", "--mcp-config", config, "Check the synthetic parcel queue");
  await until(() => f.json("show", task.id).state === "unknown" ? true : undefined);
  const view = f.json("show", task.id);
  const stopped = f.invoke("app-server", "daemon", "stop", "--force");
  assert.equal(stopped.status, 0, stopped.stderr);
  const restarted = f.invoke("app-server", "daemon", "start");
  assert.equal(restarted.status, 0, restarted.stderr);
  f.json("resume", task.id);
  await until(() => f.json("show", task.id).state === "unknown" ? true : undefined);
  assert.equal(records(f.home).filter(event => event.call).length, 1);
  assert.equal(readFileSync(join(f.home, "ledger"), "utf8"), "effect\n");
  assert.equal(f.reports(view.origin).length, 1);
});

test("a worker without a provider key waits for an explicitly authorized resume", async t => {
  const f = fixture(t);
  const local = f.env.DEEPSEEK_API_KEY;
  f.env.DEEPSEEK_API_KEY = "";
  const task = f.json("dispatch", "--workspace", f.workspace, "--allow-write", "Make a report");
  await until(() => f.json("show", task.id).remaining.some((reason: string) => reason.includes("DEEPSEEK_API_KEY"))
    ? true : undefined);
  assert.deepEqual(f.calls(), []);
  f.env.DEEPSEEK_API_KEY = local;
  writeFileSync(f.release, "");
  f.json("resume", task.id, "--workspace", f.workspace, "--allow-write");
  await until(() => f.json("show", task.id).state === "unverified" ? true : undefined);
  assert.equal(f.calls().length, 2);
  assert.equal(readFileSync(join(f.workspace, "out.txt"), "utf8"), "task content");
});

for (const exit of ["/exit", "/quit"]) test(`chat shows the running count, task details and one result after ${exit} and reopening`, { skip: !hasTmux }, async t => {
  const h = terminal(t, fixtureEnvironment);
  startDaemon({ ...h.env, TASK_HOLD: join(h.home, "release") });
  const first = h.start("worker", ["--daemon", "--no-suggestions", "--allow-write"], undefined,
    ["env", `TASK_HOLD=${join(h.home, "release")}`]);
  await first.waitFor(/Ready/);
  first.send("Delegate a report");
  await first.waitFor(/1 task running|1 running/);
  first.send("/tasks");
  const listing = await first.waitFor(/#\d+ · running/);
  const task = listing.match(/#(\d+) · running/)![1];
  first.send(`/tasks ${task}`);
  await first.waitFor(/worker conversation/);
  first.send(exit);
  await first.waitFor(/Terminal restored, exit 0/);
  writeFileSync(join(h.home, "release"), "");
  const reopened = h.start("reopened", ["--daemon", "--no-suggestions"]);
  const screen = await reopened.waitFor(/Worker report about synthetic files/);
  assert.equal(screen.match(/Worker report about synthetic files/g)?.length, 1);
  reopened.send("/exit");
  await reopened.waitFor(/Terminal restored, exit 0/);
});


test("chat resumes a waiting worker with fresh grants and cancels it without closing chat", { skip: !hasTmux }, async t => {
  const h = terminal(t, fixtureEnvironment);
  startDaemon(h.env);
  const env = { ...h.env, TASK_HOLD: join(h.home, "release") };
  const dispatch = spawnSync(launcher, ["task", "dispatch", "--workspace", h.workspace, "Make a report"],
    { env: { ...env, DEEPSEEK_API_KEY: "" }, cwd: h.workspace, encoding: "utf8", timeout: 10000 });
  assert.equal(dispatch.status, 0, dispatch.stderr);
  const { id } = JSON.parse(dispatch.stdout);
  const pane = h.start("resume-worker", ["--daemon", "--no-suggestions", "--allow-write"]);
  await pane.waitFor(/Ready/);
  pane.send(`/tasks ${id}`);
  await pane.waitFor(/Supply DEEPSEEK_API_KEY/);
  pane.send(`/tasks resume ${id}`);
  await pane.waitFor(/1 task running|1 running/);
  pane.send(`/tasks cancel ${id}`);
  await pane.waitFor(new RegExp(`Task ${id} · cancelled`));
  pane.send("Unrelated question");
  await pane.waitFor(/Main conversation answer[\s\S]*Ready/);
  pane.send("/exit");
  await pane.waitFor(/Terminal restored, exit 0/);
});

test("one turn starts two workline children with independent tools, waits and results", async t => {
  const f = fixture(t);
  const main = f.model("--new-session", "--allow-write", "Delegate two");
  const group = ["--workline", "Project"];
  const rows = f.json("list", ...group);
  assert.equal(rows.length, 2);
  const [code, plan] = rows.map((row: { id: string }) => f.json("show", row.id));
  assert.notEqual(code.id, plan.id);
  assert.notEqual(code.requestId, plan.requestId);
  assert.notEqual(code.conversation, plan.conversation);
  assert.ok(code.durable.owner);
  assert.equal(code.durable.owner, plan.durable.owner);
  assert.equal(code.state, "running");
  assert.equal(plan.state, "running");
  const workers = f.calls().filter(call => call.worker);
  assert.equal(workers.length, 2);
  assert.ok(workers.every(call => !call.tools.includes("delegate")));
  assert.ok(workers.find(call => call.user.startsWith("Make")).tools.includes("write"));
  assert.ok(!workers.find(call => call.user.startsWith("Plan")).tools.includes("write"));
  assert.equal(f.model("--session", main.session, "Unrelated question").reply, "Main conversation answer.");
  const waiter = spawn(launcher, ["task", "wait", ...group], { cwd: f.workspace, env: f.env });
  const finished = once(waiter, "exit");
  let output = "";
  waiter.stdout.on("data", chunk => output += chunk);
  t.after(() => { if (waiter.exitCode === null) waiter.kill(); });
  writeFileSync(f.release, "");
  assert.equal(f.json("wait", code.id)[0].state, "complete");
  assert.equal(f.json("show", plan.id).state, "running");
  assert.equal(waiter.exitCode, null);
  writeFileSync(f.releaseMain, "");
  assert.deepEqual(await finished, [0, null]);
  assert.deepEqual(JSON.parse(output).map((row: { state: string }) => row.state), ["complete", "unverified"]);
  assert.equal(f.calls().length, 6);
  const stopped = f.invoke("app-server", "daemon", "stop", "--force");
  assert.equal(stopped.status, 0, stopped.stderr);
  const restarted = f.invoke("app-server", "daemon", "start");
  assert.equal(restarted.status, 0, restarted.stderr);
  assert.deepEqual(f.json("list", ...group), JSON.parse(output));
  assert.equal(f.reports(main.session).length, 2);
  f.model("--session", main.session, "Summarize");
  const request = JSON.stringify(f.calls().at(-1).details);
  assert.match(request, /Plan for testing/);
  assert.match(request, /Worker report about synthetic files/);
  assert.doesNotMatch(request, /You are working in a separate/);
  f.model("--session", main.session, "Lookup group");
  const lookup = f.calls().at(-1).details.at(-1);
  assert.equal(lookup.role, "tool");
  assert.match(lookup.content, /Plan for testing/);
  assert.match(lookup.content, /unverified/);
  f.json("cancel", plan.id);
  f.model("--session", main.session, "Check again");
  assert.doesNotMatch(JSON.stringify(f.calls().at(-1).details), /Plan for testing/);
});

test("queued work respects the worker limit and cancelling one child frees a slot", async t => {
  const f = fixture(t);
  const args = ["--workline", "Reports", "--workspace", f.workspace];
  const dispatch = (name: string) => f.json("dispatch", ...args, "--request-id", name, "Make a report " + name);
  const first = dispatch("one");
  assert.equal(dispatch("one").created, false);
  const second = dispatch("two");
  const third = dispatch("three");
  const fourth = dispatch("four");
  const rows = f.json("list", "--workline", "Reports");
  assert.deepEqual(rows.map((row: { state: string }) => row.state), ["running", "running", "queued", "queued"]);
  assert.equal(f.calls().length, 2);
  assert.equal(f.json("cancel", fourth.id).state, "cancelled");
  assert.equal(f.json("cancel", first.id).state, "cancelled");
  await until(() => f.calls().find(call => call.user.startsWith("Make a report three")));
  assert.equal(f.json("show", second.id).state, "running");
  assert.equal(f.json("show", third.id).state, "running");
  assert.equal(f.calls().length, 3);
  f.json("cancel", second.id);
  f.json("cancel", third.id);
});

test("a workline survives a runtime crash between a verified write and a planning reply", async t => {
  const f = fixture(t, true);
  const main = f.model("--new-session", "--allow-write", "Delegate two");
  writeFileSync(f.release, "");
  await until(() => existsSync(f.killed) ? true : undefined);
  const restarted = f.invoke("app-server", "daemon", "start");
  assert.equal(restarted.status, 0, restarted.stderr);
  const group = ["--workline", "Project"];
  const [code, plan] = f.json("list", ...group);
  assert.equal(code.state, "interrupted");
  assert.equal(plan.state, "interrupted");
  const before = f.calls().length;
  f.json("resume", code.id, "--workspace", f.workspace);
  assert.equal(f.json("wait", code.id)[0].state, "complete");
  assert.equal(f.calls().length, before);
  writeFileSync(f.releaseMain, "");
  f.json("resume", plan.id, "--workspace", f.workspace, "--allow-write");
  assert.equal(f.json("wait", ...group)[1].state, "unverified");
  assert.ok(!f.calls().at(-1).tools.includes("write"));
  assert.equal(f.reports(main.session).length, 2);
});

test("chat filters a workline and acknowledges each notice across reconnects", { skip: !hasTmux }, async t => {
  const h = terminal(t, fixtureEnvironment);
  const release = join(h.home, "release");
  startDaemon({ ...h.env, TASK_HOLD: release, TASK_HOLD_MAIN: release });
  const chat = h.start("pair", ["--daemon", "--no-suggestions", "--allow-write"], undefined,
    ["env", `TASK_HOLD=${release}`, `TASK_HOLD_MAIN=${release}`]);
  await chat.waitFor(/Ready/);
  chat.send("Delegate two");
  await chat.waitFor(/2 tasks running|2 running/);
  chat.send("/tasks group Project");
  await chat.waitFor(/running · Project · Make a report[\s\S]*running · Project · Plan tests/);
  chat.send("/exit");
  await chat.waitFor(/Terminal restored, exit 0/);
  writeFileSync(release, "");
  const reopened = h.start("reports", ["--daemon", "--no-suggestions"]);
  await reopened.waitFor(/Worker report about synthetic files/);
  await reopened.waitFor(/Plan for testing/);
  reopened.send("/exit");
  await reopened.waitFor(/Terminal restored, exit 0/);
  const again = h.start("again", ["--daemon", "--no-suggestions"]);
  await again.waitFor(/Ready/);
  again.send("/tasks group Project");
  const screen = await again.waitFor(/complete · Project[\s\S]*unverified · Project/);
  assert.doesNotMatch(screen, /Worker report about synthetic files|Plan for testing/);
  again.send("/exit");
  await again.waitFor(/Terminal restored, exit 0/);
});
