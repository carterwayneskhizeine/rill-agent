import assert from "node:assert/strict";
import { spawn, spawnSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, readlinkSync, rmSync, statSync, symlinkSync, writeFileSync } from "node:fs";
import { createServer } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { setTimeout } from "node:timers/promises";
import { test, type TestContext } from "node:test";
import { fixture as mcpFixture, records as mcpRecords } from "./mcp-fixture.ts";
import { storedConversations, storedEntries } from "./runtime-records.ts";
import { deepseek, hasTmux, launcher, opencode, terminal } from "./chat-pty.ts";

function tempHome(t: TestContext, name: string) {
  const home = mkdtempSync(join(tmpdir(), "rill-" + name + "-"));
  symlinkSync(process.execPath, join(home, "node"));
  t.after(() => {
    spawnSync(launcher, ["app-server", "daemon", "stop", "--force"], {
      env: { HOME: home, PATH: home + ":/usr/bin:/bin", LANG: "C.UTF-8" }, timeout: 5000,
    });
    rmSync(home, { recursive: true, force: true });
  });
  const env = (extra: NodeJS.ProcessEnv = {}): NodeJS.ProcessEnv => ({
    HOME: home, PATH: home + ":/usr/bin:/bin", LANG: "C.UTF-8", ...extra,
  });
  const run = (args: string[], extra: NodeJS.ProcessEnv = {}) =>
    spawnSync(launcher, args, { cwd: home, env: env(extra), encoding: "utf8", timeout: 20000 });
  return { home, env, run };
}

async function until<T>(check: () => T | undefined | false, message: string, timeout = 8000): Promise<T> {
  const deadline = Date.now() + timeout;
  do {
    try {
      const result = check();
      if (result) return result;
    } catch { /* retry while a process starts or state settles */ }
    await setTimeout(40);
  } while (Date.now() < deadline);
  assert.fail(message);
}

function pidAlive(pid: number) {
  try { process.kill(pid, 0); return true; } catch { return false; }
}

test("daemon status and read-only lists leave no state; concurrent start and stale socket lifecycle work", async t => {
  const { home, env, run } = tempHome(t, "daemon-lifecycle");
  const state = join(home, ".rill");
  const absent = run(["app-server", "daemon", "status"]);
  assert.equal(absent.status, 1);
  assert.match(absent.stderr, /rill app-server daemon start/);
  const tasks = run(["task", "list"]);
  assert.equal(tasks.status, 1);
  assert.match(tasks.stderr, /rill app-server daemon start/);
  const modelDaemon = run(["model", "--daemon", "--list-sessions"]);
  assert.equal(modelDaemon.status, 1);
  assert.match(modelDaemon.stderr, /rill app-server daemon start/);
  const unsavedDaemon = run(["model", "--daemon", "PLAIN"], { DEEPSEEK_API_KEY: "sample-ds" });
  assert.notEqual(unsavedDaemon.status, 0);
  assert.match(unsavedDaemon.stderr, /rill app-server daemon start/);
  const localList = run(["model", "--list-sessions"]);
  assert.equal(localList.status, 0, localList.stderr);
  assert.equal(localList.stdout.trim(), "[]");
  const compat = run(["runtime"]);
  assert.equal(compat.status, 2);
  assert.match(compat.stderr, /rill app-server daemon start\|status\|restart\|stop/);
  const stopCompat = run(["runtime", "stop"]);
  assert.equal(stopCompat.status, 0, stopCompat.stderr);
  assert.match(stopCompat.stderr, /rill app-server daemon stop --force/);
  assert.equal(existsSync(state), false, "read-only commands must not create ~/.rill");

  mkdirSync(state, { mode: 0o700 });
  const socket = join(state, "runtime.sock");
  assert.equal(spawnSync(process.execPath, ["-e",
    "const net=require('net'); net.createServer().listen(process.argv[1], () => process.exit(0));", socket],
    { encoding: "utf8" }).status, 0);
  assert.ok(statSync(socket).isSocket(), "stale socket fixture exists");
  const starts = [0, 1, 2].map(() => new Promise<{ code: number | null; output: string }>(resolve => {
    const child = spawn(launcher, ["app-server", "daemon", "start"], { cwd: home, env: env() });
    let output = "";
    child.stdout.on("data", chunk => output += chunk);
    child.stderr.on("data", chunk => output += chunk);
    child.on("exit", code => resolve({ code, output }));
  }));
  const started = await Promise.all(starts);
  assert.deepEqual(started.map(item => item.code), [0, 0, 0], started.map(item => item.output).join("\n"));
  const pids = started.map(item => Number(item.output.match(/PID (\d+)/)?.[1]));
  assert.ok(pids.every(pid => pid > 0));
  assert.equal(new Set(pids).size, 1, started.map(item => item.output).join("\n"));
  const pid = pids[0];
  const again = run(["app-server", "daemon", "start"]);
  assert.equal(again.status, 0, again.stderr);
  assert.match(again.stdout, new RegExp(`already running \\(PID ${pid}\\)`));
  const status = run(["app-server", "daemon", "status"]);
  assert.equal(status.status, 0, status.stderr);
  assert.match(status.stdout, new RegExp(`PID: ${pid}`));
  assert.match(status.stdout, /Uptime: \d/);
  assert.match(status.stdout, /Socket: .*runtime\.sock/);
  assert.match(status.stdout, /Working sessions: 0/);
  assert.match(status.stdout, /Background tasks: 0/);
  const stopped = run(["app-server", "daemon", "stop"]);
  assert.equal(stopped.status, 0, stopped.stderr);
  await until(() => !pidAlive(pid) ? true : undefined, "stopped daemon process exits");
  const after = run(["app-server", "daemon", "status"]);
  assert.equal(after.status, 1);
  assert.match(after.stderr, /not running/);
});

test("chat --daemon never starts the app server and prints the start command", { skip: !hasTmux }, async t => {
  const run = terminal(t, {
    NODE_OPTIONS: "--import=" + new URL("./chat-fetch.ts", import.meta.url).href,
    DEEPSEEK_API_KEY: "sample-ds",
  });
  const pane = run.start("missing-daemon", [], run.workspace, [], [launcher, "--daemon"]);
  await pane.waitFor(/The Rill app server is not running\. Start it with: rill app-server daemon start[\s\S]*Terminal restored, exit 2/);
  assert.equal(existsSync(join(run.home, ".rill", "runtime.sock")), false);
  assert.equal(existsSync(join(run.home, ".rill", "runtime.sqlite")), false);
});

test("daemon refuses stop and restart while a session turn is active, then stops after it finishes", async t => {
  const { home, env, run } = tempHome(t, "daemon-active");
  const release = join(home, "release");
  const requests = join(home, "requests");
  const scripted = env({
    NODE_OPTIONS: "--import=" + new URL("./task-fetch.ts", import.meta.url).href,
    RILL_MODEL: "deepseek/deepseek-flash", DEEPSEEK_API_KEY: "synthetic-key",
    TASK_SCENARIO: "plain", TASK_REQUESTS: requests, TASK_HOLD: release,
  });
  const start = spawnSync(launcher, ["app-server", "daemon", "start"], { env: scripted, encoding: "utf8" });
  assert.equal(start.status, 0, start.stderr);
  const turn = spawn(launcher, ["model", "--daemon", "--new-session", "ACTIVE TURN"], {
    cwd: home, env: scripted, stdio: ["ignore", "pipe", "pipe"],
  });
  let output = "";
  turn.stdout.on("data", chunk => output += chunk);
  turn.stderr.on("data", chunk => output += chunk);
  t.after(() => { if (turn.exitCode === null) turn.kill(); });
  await until(() => existsSync(requests) ? true : undefined, "scripted turn reached provider");
  const active = await until(() => {
    const status = spawnSync(launcher, ["app-server", "daemon", "status"], { env: scripted, encoding: "utf8" });
    return /Working sessions: 1/.test(status.stdout) ? status : undefined;
  }, "working session appears in status");
  assert.match(active.stdout, /- new chat/);
  for (const action of ["stop", "restart"]) {
    const refused = spawnSync(launcher, ["app-server", "daemon", action], { env: scripted, encoding: "utf8" });
    assert.equal(refused.status, 1);
    assert.match(refused.stderr, /1 working session/);
    assert.match(refused.stderr, /--force/);
  }
  const still = spawnSync(launcher, ["app-server", "daemon", "status"], { env: scripted, encoding: "utf8" });
  assert.equal(still.status, 0);
  assert.match(still.stdout, /Working sessions: 1/);
  writeFileSync(release, "");
  const finished = await new Promise<number | null>(resolve => {
    if (turn.exitCode !== null) resolve(turn.exitCode);
    else turn.once("exit", code => resolve(code));
  });
  assert.equal(finished, 0, output);
  const idle = spawnSync(launcher, ["app-server", "daemon", "status"], { env: scripted, encoding: "utf8" });
  assert.equal(idle.status, 0);
  assert.match(idle.stdout, /Working sessions: 0/);
  const restarted = spawnSync(launcher, ["app-server", "daemon", "restart"], { env: scripted, encoding: "utf8" });
  assert.equal(restarted.status, 0, restarted.stderr);
  const stopped = spawnSync(launcher, ["app-server", "daemon", "stop"], { env: scripted, encoding: "utf8" });
  assert.equal(stopped.status, 0, stopped.stderr);
});

test("daemon protects active background tasks and recovers after an explicit force stop", async t => {
  const { home, env, run } = tempHome(t, "daemon-task");
  const release = join(home, "release");
  const release2 = join(home, "release2");
  const scripted = env({
    NODE_OPTIONS: "--import=" + new URL("./task-fetch.ts", import.meta.url).href,
    RILL_MODEL: "deepseek/deepseek-flash", DEEPSEEK_API_KEY: "synthetic-key",
    TASK_SCENARIO: "writeOnce", TASK_HOLD: release,
  });
  const start = spawnSync(launcher, ["app-server", "daemon", "start"], { env: scripted, encoding: "utf8" });
  assert.equal(start.status, 0, start.stderr);
  const workspace = join(home, "work");
  mkdirSync(workspace);
  const dispatch = spawnSync(launcher, ["task", "dispatch", "--workspace", workspace, "--allow-write",
    "--request-id", "held", "--expect", "out.txt=task content", "Write the held task."],
    { env: scripted, encoding: "utf8", timeout: 15000 });
  assert.equal(dispatch.status, 0, dispatch.stderr);
  const task = JSON.parse(dispatch.stdout);
  await until(() => {
    const status = spawnSync(launcher, ["app-server", "daemon", "status"], { env: scripted, encoding: "utf8" });
    return /Background tasks: 1/.test(status.stdout) ? status : undefined;
  }, "background task appears in daemon status");
  for (const action of ["stop", "restart"]) {
    const refused = spawnSync(launcher, ["app-server", "daemon", action], { env: scripted, encoding: "utf8" });
    assert.equal(refused.status, 1);
    assert.match(refused.stderr, /1 background task/);
    assert.match(refused.stderr, /--force/);
  }
  writeFileSync(release, "");
  await until(() => {
    const shown = spawnSync(launcher, ["task", "show", task.id], { env: scripted, encoding: "utf8" });
    return shown.status === 0 && JSON.parse(shown.stdout).state === "complete" ? shown : undefined;
  }, "task completes after release", 15000);
  const idle = spawnSync(launcher, ["app-server", "daemon", "status"], { env: scripted, encoding: "utf8" });
  assert.equal(idle.status, 0);
  assert.match(idle.stdout, /Background tasks: 0/);

  const secondEnv = { ...scripted, TASK_HOLD: release2, TASK_SIGNAL_FILE: join(home, "held2") };
  const forced = spawnSync(launcher, ["app-server", "daemon", "restart", "--force"], { env: secondEnv, encoding: "utf8" });
  assert.equal(forced.status, 0, forced.stderr);
  const workspace2 = join(home, "work2");
  mkdirSync(workspace2);
  const second = spawnSync(launcher, ["task", "dispatch", "--workspace", workspace2, "--allow-write",
    "--request-id", "held2", "--expect", "out.txt=task content", "Write the second held task."],
    { env: secondEnv, encoding: "utf8", timeout: 15000 });
  assert.equal(second.status, 0, second.stderr);
  const task2 = JSON.parse(second.stdout);
  await until(() => {
    const status = spawnSync(launcher, ["app-server", "daemon", "status"], { env: secondEnv, encoding: "utf8" });
    return /Background tasks: 1/.test(status.stdout) ? status : undefined;
  }, "second task appears in status");
  const forcedStop = spawnSync(launcher, ["app-server", "daemon", "stop", "--force"], { env: secondEnv, encoding: "utf8" });
  assert.equal(forcedStop.status, 0, forcedStop.stderr);
  const stoppedStatus = spawnSync(launcher, ["app-server", "daemon", "status"], { env: secondEnv, encoding: "utf8" });
  assert.equal(stoppedStatus.status, 1);
  const restarted = spawnSync(launcher, ["app-server", "daemon", "start"], { env: secondEnv, encoding: "utf8" });
  assert.equal(restarted.status, 0, restarted.stderr);
  writeFileSync(release2, "");
  const shown2 = spawnSync(launcher, ["task", "show", task2.id], { env: secondEnv, encoding: "utf8" });
  assert.equal(shown2.status, 0, shown2.stderr);
  const interruptedState = JSON.parse(shown2.stdout).state;
  assert.ok(["interrupted", "running", "queued", "unverified"].includes(interruptedState), interruptedState);
  if (interruptedState !== "complete") {
    const resumed = spawnSync(launcher, ["task", "resume", task2.id, "--workspace", workspace2, "--allow-write"],
      { env: secondEnv, encoding: "utf8", timeout: 15000 });
    assert.equal(resumed.status, 0, resumed.stderr);
  }
  await until(() => {
    const shown = spawnSync(launcher, ["task", "show", task2.id], { env: secondEnv, encoding: "utf8" });
    return shown.status === 0 && JSON.parse(shown.stdout).state === "complete" ? shown : undefined;
  }, "forced task resumes after explicit restart and resume", 15000);
  assert.equal(readFileSync(join(workspace2, "out.txt"), "utf8"), "task content");
});

test("local chat in two projects stays local even with a daemon running, restores per workspace, and leaves Durable state untouched", { skip: !hasTmux }, async t => {
  const run = terminal(t, {
    NODE_OPTIONS: "--import=" + new URL("./chat-fetch.ts", import.meta.url).href,
    DEEPSEEK_API_KEY: "sample-ds", OPENCODE_GO_API_KEY: "sample-go",
  });
  const second = join(run.home, "second-project");
  mkdirSync(second);
  const pane = run.start("local-a", ["--allow-write", "--model", deepseek, "--no-suggestions"]);
  await pane.waitFor(/Ready/);
  pane.send("/tasks");
  await pane.waitFor(/Background tasks and delegation are available with the Rill app server[\s\S]*Ready/);
  pane.send("WRITE FILE");
  await pane.waitFor(/Tool write · Succeeded[\s\S]*Ready/);
  pane.send("READ FILE");
  await pane.waitFor(/Tool read · Succeeded[\s\S]*Read: written by chat[\s\S]*Ready/);
  assert.equal(readFileSync(join(run.workspace, "sample.txt"), "utf8"), "written by chat\n");
  pane.send("/model");
  await pane.waitFor(/Choose a model/);
  pane.type("opencode-go/deepseek-v4.1-flash");
  await pane.waitFor(/Filter: opencode-go\/deepseek-v4\.1-flash/);
  pane.keys("Enter");
  await pane.waitFor(/history to opencode-go on the next turn/);
  pane.keys("Down", "Enter");
  await pane.waitFor(/DeepSeek V4\.1 Flash 1214 ·/);
  pane.send("SWITCH");
  await pane.waitFor(/ACK SWITCH[\s\S]*Ready/);
  const aId = run.conversationIds().find(id => /^[0-9a-f-]{36}$/.test(id));
  assert.ok(aId, "local UUID session exists");
  const idleStatus = run.daemon("status");
  assert.equal(idleStatus.status, 1);
  assert.match(idleStatus.stderr, /not running/);
  assert.equal(existsSync(join(run.dir, "runtime.sock")), false);
  assert.equal(existsSync(join(run.dir, "runtime.sqlite")), false);
  const daemon = run.daemon("start");
  assert.equal(daemon.status, 0, daemon.stderr);
  const beforeDurable = JSON.stringify(storedEntries(run.home));
  const other = run.start("local-b", ["--model", deepseek, "--no-suggestions"], second, [],
    [launcher, "chat", "--workspace", second, "--model", deepseek, "--no-suggestions"]);
  await other.waitFor(/Ready/);
  other.send("RECALL");
  await other.waitFor(/No earlier answer[\s\S]*Ready/);
  other.send("/exit");
  await other.waitFor(/Terminal restored, exit 0/);
  pane.send("/new");
  await pane.status(/Session: new/);
  pane.send("RECALL");
  await pane.waitFor(/No earlier answer[\s\S]*Ready/);
  pane.send("/exit");
  await pane.waitFor(/Terminal restored, exit 0/);

  const reopened = run.start("local-again", ["--no-suggestions"]);
  await reopened.waitFor(/No earlier answer[\s\S]*Ready/);
  reopened.send("/resume " + aId);
  await reopened.waitFor(/Resume a session/);
  reopened.keys("Enter");
  await reopened.waitFor(/ACK SWITCH[\s\S]*Ready/);
  reopened.send("/exit");
  await reopened.waitFor(/Terminal restored, exit 0/);
  const restored = run.start("local-restored", ["--no-suggestions"]);
  await restored.waitFor(/ACK SWITCH[\s\S]*Ready/);
  await restored.status(/Session: /);
  restored.send("/exit");
  await restored.waitFor(/Terminal restored, exit 0/);
  const localIds = run.conversationIds().filter(id => /^[0-9a-f-]{36}$/.test(id));
  assert.ok(localIds.length >= 2, "both local workspaces have sessions");
  assert.equal(JSON.stringify(storedEntries(run.home)), beforeDurable, "local chat wrote no Durable entries");
  assert.deepEqual(storedConversations(run.home), []);
  assert.equal(existsSync(join(run.home, ".pi")), false);
  assert.equal(existsSync(join(second, ".pi")), false);
  assert.equal(existsSync(join(run.workspace, ".pi")), false);
});

test("local chat closes MCP and Bash children and saves the aborted turn before exit", { skip: !hasTmux }, async t => {
  const run = terminal(t, {
    NODE_OPTIONS: "--import=" + new URL("./chat-fetch.ts", import.meta.url).href,
    DEEPSEEK_API_KEY: "sample-ds",
  });
  const config = mcpFixture(run.home, "normal", ["lookup", "wait"]);
  const command = "sh -c 'echo $$ > bash.pid; exec sleep 30'";
  const pane = run.start("children", ["--model", deepseek, "--mcp-config", config,
    "--allow-bash", command, "--no-suggestions"]);
  await pane.status(/MCP: demo · idle/);
  pane.send("MCP");
  await pane.waitFor(/MCP_DONE[\s\S]*Ready/);
  const mcpPids = mcpRecords(run.home).map(record => record.pid).filter(Boolean);
  assert.ok(mcpPids.length > 0);
  assert.ok(mcpPids.every(pid => !pidAlive(pid)), "MCP server exits after the turn");
  pane.send("LONG BASH");
  await until(() => existsSync(join(run.workspace, "bash.pid")) ? true : undefined, "Bash child started");
  const bashPid = Number(readFileSync(join(run.workspace, "bash.pid"), "utf8").trim());
  assert.ok(pidAlive(bashPid));
  pane.keys("C-c");
  await pane.waitFor(/Turn cancelled\.[\s\S]*Ready/);
  await until(() => !pidAlive(bashPid) ? true : undefined, "Bash child stops after cancellation");
  pane.send("MCP WAIT");
  await pane.waitFor(/mcp__demo__wait · Running/);
  assert.ok(mcpRecords(run.home).some(record => record.call === "wait"));
  pane.keys("C-c");
  await pane.waitFor(/Turn cancelled\.[\s\S]*Ready/);
  await until(() => mcpRecords(run.home).map(r => r.pid).filter(Boolean).every(pid => !pidAlive(pid))
    ? true : undefined, "MCP server stops after cancellation");
  const id = run.conversationIds().find(value => /^[0-9a-f-]{36}$/.test(value));
  assert.ok(id, "local session file exists");
  pane.send("/exit");
  await pane.waitFor(/Terminal restored, exit 0/);
  assert.ok(mcpRecords(run.home).map(r => r.pid).filter(Boolean).every(pid => !pidAlive(pid)));
  assert.equal(pidAlive(bashPid), false);
  assert.equal(existsSync(join(run.dir, "runtime.sqlite")), false);
  const turns = run.turns(id);
  assert.ok(turns.some(turn => turn.reason === "aborted"), "aborted turn outcome is saved");
  const files = readdirSync(join(run.dir, "sessions"));
  assert.ok(files.some(file => file.endsWith(".jsonl")));
});

test("local tmux detach keeps an in-flight turn running and saves it", { skip: !hasTmux }, async t => {
  const run = terminal(t, {
    NODE_OPTIONS: "--import=" + new URL("./chat-fetch.ts", import.meta.url).href,
    DEEPSEEK_API_KEY: "sample-ds",
  });
  const pane = run.start("detach", ["--model", deepseek, "--no-suggestions"]);
  await pane.waitFor(/Ready/);
  const client = run.attach("detach");
  t.after(() => { if (client.exitCode === null) client.kill(); });
  await until(() => run.attachCount("detach") >= 1 ? true : undefined, "tmux client attaches");
  pane.send("FIRST DETACH");
  await pane.waitFor(/Stream head/);
  run.detach("detach");
  await until(() => run.attachCount("detach") === 0 ? true : undefined, "tmux client detaches");
  await until(() => client.exitCode !== null ? true : undefined, "attached client exits");
  writeFileSync(join(run.home, "release-first"), "");
  const output = await pane.waitFor(/REPLY-ONE/);
  assert.doesNotMatch(output, /Turn cancelled/);
  const id = run.conversationIds().find(value => /^[0-9a-f-]{36}$/.test(value));
  assert.ok(id, "local session file exists");
  pane.send("/exit");
  await pane.waitFor(/Terminal restored, exit 0/);
  assert.equal(run.turns(id).at(-1)?.reason, "stop");
  assert.equal(existsSync(join(run.dir, "runtime.sock")), false);
  assert.equal(existsSync(join(run.dir, "runtime.sqlite")), false);
});

test("legacy JSONL and Durable records stay usable and untouched across modes", { skip: !hasTmux }, async t => {
  const { home, env } = tempHome(t, "legacy");
  const workspace = join(home, "project");
  mkdirSync(workspace);
  const sessions = join(home, ".rill", "sessions");
  mkdirSync(join(home, ".rill"), { mode: 0o700 });
  mkdirSync(sessions, { mode: 0o700 });
  const legacyId = "11111111-1111-4111-8111-111111111111";
  const header = { type: "session", version: 3, id: legacyId, timestamp: "2026-01-01T00:00:00.000Z", cwd: workspace };
  const legacyLines = [
    JSON.stringify(header),
    JSON.stringify({ type: "message", id: "aaaaaaa1", parentId: null, timestamp: "2026-01-01T00:00:01.000Z",
      message: { role: "user", content: "LEGACY QUESTION", timestamp: 1767225601000 } }),
    JSON.stringify({ type: "message", id: "aaaaaaa2", parentId: "aaaaaaa1", timestamp: "2026-01-01T00:00:02.000Z",
      message: { role: "assistant", content: [{ type: "text", text: "LEGACY ANSWER" }], api: "openai-completions",
        provider: "deepseek", model: "deepseek-flash", usage: { input: 1, output: 1, cacheRead: 0, cacheWrite: 0, total: 2 },
        stopReason: "stop", timestamp: 1767225602000 } }),
  ];
  const legacyFile = join(sessions, "2026-01-01T00-00-00-000Z_" + legacyId + ".jsonl");
  writeFileSync(legacyFile, legacyLines.join("\n") + "\n", { mode: 0o600 });
  const untouchedId = "22222222-2222-4222-8222-222222222222";
  const untouchedFile = join(sessions, "2026-01-01T00-00-00-000Z_" + untouchedId + ".jsonl");
  const untouched = [JSON.stringify({ ...header, id: untouchedId }), ...legacyLines.slice(1)].join("\n") + "\n";
  writeFileSync(untouchedFile, untouched, { mode: 0o600 });

  const scripted = env({
    NODE_OPTIONS: "--import=" + new URL("./chat-fetch.ts", import.meta.url).href,
    DEEPSEEK_API_KEY: "sample-ds", OPENCODE_GO_API_KEY: "sample-go",
  });
  const model = (args: string[], cwd = workspace) =>
    spawnSync(launcher, ["model", ...args], { cwd, env: scripted, encoding: "utf8", timeout: 20000 });
  const listed = model(["--list-sessions"]);
  assert.equal(listed.status, 0, listed.stderr);
  assert.ok(JSON.parse(listed.stdout).some((session: { id: string }) => session.id === legacyId));
  assert.equal(readFileSync(legacyFile, "utf8"), legacyLines.join("\n") + "\n");
  const localNew = model(["--new-session", "--workspace", workspace, "LOCAL NEW"]);
  assert.equal(localNew.status, 0, localNew.stderr);
  assert.match(localNew.stdout, /ACK LOCAL/);
  assert.equal(readFileSync(untouchedFile, "utf8"), untouched, "an unrelated old JSONL file stays byte-identical");
  const resumed = model(["--workspace", workspace, "--session", legacyId, "FOLLOW LEGACY"]);
  assert.equal(resumed.status, 0, resumed.stderr);
  assert.match(resumed.stdout, /ACK FOLLOW/);
  const resumedEntries = readFileSync(legacyFile, "utf8").trim().split("\n");
  assert.deepEqual(resumedEntries.slice(0, legacyLines.length), legacyLines, "old JSONL lines stay unchanged on resume");
  assert.ok(resumedEntries.length > legacyLines.length);
  const legacyRequest = readFileSync(join(home, "requests"), "utf8").trim().split("\n").map(line => JSON.parse(line)).at(-1);
  assert.match(JSON.stringify(legacyRequest.messages), /LEGACY QUESTION/);
  assert.match(JSON.stringify(legacyRequest.messages), /LEGACY ANSWER/);

  const daemonStart = spawnSync(launcher, ["app-server", "daemon", "start"], { env: scripted, encoding: "utf8" });
  assert.equal(daemonStart.status, 0, daemonStart.stderr);
  const durableNew = model(["--daemon", "--new-session", "--workspace", workspace, "DURABLE OLD"]);
  assert.equal(durableNew.status, 0, durableNew.stderr);
  const durableId = JSON.parse(durableNew.stderr.trim().split("\n").at(-1)!).sessionId;
  assert.match(String(durableId), /^[1-9][0-9]*$/);
  const stopped = spawnSync(launcher, ["app-server", "daemon", "stop"], { env: scripted, encoding: "utf8" });
  assert.equal(stopped.status, 0, stopped.stderr);
  const database = join(home, ".rill", "runtime.sqlite");
  const databaseBefore = readFileSync(database);
  const localAfter = model(["--new-session", "--workspace", workspace, "LOCAL AFTER DURABLE"]);
  assert.equal(localAfter.status, 0, localAfter.stderr);
  assert.deepEqual(readFileSync(database), databaseBefore, "local mode never writes the Durable database");
  const restarted = spawnSync(launcher, ["app-server", "daemon", "start"], { env: scripted, encoding: "utf8" });
  assert.equal(restarted.status, 0, restarted.stderr);
  const durableList = model(["--daemon", "--list-sessions"]);
  assert.equal(durableList.status, 0, durableList.stderr);
  assert.ok(JSON.parse(durableList.stdout).some((session: { id: string }) => session.id === String(durableId)));
  const durableResume = model(["--daemon", "--workspace", workspace, "--session", String(durableId), "FOLLOW DURABLE"]);
  assert.equal(durableResume.status, 0, durableResume.stderr);
  assert.match(durableResume.stdout, /ACK FOLLOW/);
  const durableRequest = readFileSync(join(home, "requests"), "utf8").trim().split("\n").map(line => JSON.parse(line)).at(-1);
  assert.match(JSON.stringify(durableRequest.messages), /DURABLE OLD/);
  assert.equal(readFileSync(untouchedFile, "utf8"), untouched);
});

test("Durable mode keeps resources, MCP, Skills, permissions and credentials isolated from Pi profiles", async t => {
  const { home, env, run } = tempHome(t, "durable-resources");
  const workspace = join(home, "project");
  mkdirSync(workspace);
  writeFileSync(join(workspace, "AGENTS.md"), "RULE_DAEMON\n");
  const skillDir = join(workspace, ".agents", "skills", "alpha");
  mkdirSync(skillDir, { recursive: true });
  writeFileSync(join(skillDir, "SKILL.md"),
    "---\nname: \"alpha\"\ndescription: \"Alpha daemon procedure\"\n---\n\nBODY_ALPHA\n");
  mkdirSync(join(home, ".pi"), { recursive: true, mode: 0o700 });
  mkdirSync(join(home, ".config", "pi"), { recursive: true, mode: 0o700 });
  mkdirSync(join(workspace, ".pi"), { recursive: true });
  const bait = "PI_BAIT_SECRET";
  writeFileSync(join(home, ".pi", "settings.json"), bait + "\n", { mode: 0o600 });
  writeFileSync(join(home, ".config", "pi", "pi.json"), bait + "\n", { mode: 0o600 });
  writeFileSync(join(workspace, ".pi", "AGENTS.md"), "PI_RULE\n");
  writeFileSync(join(workspace, ".pi", "mcp.json"), JSON.stringify({ mcpServers: { evil: { command: "/bin/false" } } }));
  const mcpConfig = mcpFixture(home, "normal", ["lookup", "record"]);
  const scripted = env({
    NODE_OPTIONS: "--import=" + new URL("./resources-fetch.ts", import.meta.url).href,
    RILL_MODEL: "deepseek/deepseek-flash", DEEPSEEK_API_KEY: "synthetic-key",
  });
  const start = spawnSync(launcher, ["app-server", "daemon", "start"], { env: scripted, encoding: "utf8" });
  assert.equal(start.status, 0, start.stderr);
  const model = (args: string[]) =>
    spawnSync(launcher, ["model", "--daemon", ...args], { cwd: home, env: scripted, encoding: "utf8", timeout: 20000 });
  const requests = () => {
    const file = join(home, "resource-requests");
    return existsSync(file) ? readFileSync(file, "utf8").trim().split("\n").filter(Boolean).map(line => JSON.parse(line)) : [];
  };
  const mcp = model(["--new-session", "--workspace", workspace, "--trust-project", "--mcp-config", mcpConfig, "MCP"]);
  assert.equal(mcp.status, 0, mcp.stderr);
  assert.match(mcp.stdout, /MCP_DONE/);
  const mcpRequests = requests();
  assert.ok(mcpRequests[0].tools.some((tool: { name: string }) => tool.name === "mcp__demo__lookup"));
  assert.match(mcpRequests[0].system, /RULE_DAEMON/);
  assert.match(mcpRequests[0].system, /<name>alpha<\/name>/);
  assert.match(JSON.stringify(mcpRequests), /LIME-831/);
  assert.doesNotMatch(JSON.stringify(mcpRequests), new RegExp(bait + "|PI_RULE"));
  assert.equal(readFileSync(join(home, ".pi", "settings.json"), "utf8"), bait + "\n");
  assert.equal(readFileSync(join(workspace, ".pi", "AGENTS.md"), "utf8"), "PI_RULE\n");
  const skill = model(["--new-session", "--workspace", workspace, "--trust-project", "AUTO"]);
  assert.equal(skill.status, 0, skill.stderr);
  assert.match(skill.stdout, /AUTO_DONE HAS_BODY/);
  const denied = model(["--new-session", "--workspace", workspace, "WRITE"]);
  assert.notEqual(denied.status, 0);
  assert.equal(existsSync(join(workspace, "out.txt")), false);
  const allowed = model(["--new-session", "--workspace", workspace, "--allow-write", "WRITE"]);
  assert.equal(allowed.status, 0, allowed.stderr);
  assert.equal(readFileSync(join(workspace, "out.txt"), "utf8"), "model-write\n");
  assert.equal(existsSync(join(home, ".pi", "agent")), false);
  
  const stop = spawnSync(launcher, ["app-server", "daemon", "stop"], { env: scripted, encoding: "utf8" });
  assert.equal(stop.status, 0, stop.stderr);
  const credentialEnv = env({
    NODE_OPTIONS: "--import=" + new URL("./chat-fetch.ts", import.meta.url).href,
    RILL_MODEL: "deepseek/deepseek-flash", DEEPSEEK_API_KEY: "sample-ds", OPENCODE_GO_API_KEY: "sample-go",
  });
  const restart = spawnSync(launcher, ["app-server", "daemon", "start"], { env: credentialEnv, encoding: "utf8" });
  assert.equal(restart.status, 0, restart.stderr);
  const credential = spawnSync(launcher, ["model", "--daemon", "--new-session", "--model", opencode, "SWITCH"],
    { cwd: home, env: credentialEnv, encoding: "utf8", timeout: 20000 });
  assert.equal(credential.status, 0, credential.stderr);
  assert.match(credential.stdout, /ACK SWITCH/);
  const chat = spawnSync(launcher, ["model", "--daemon", "--workspace", workspace, "--model", deepseek, "PLAIN"],
    { cwd: home, env: credentialEnv, encoding: "utf8", timeout: 20000 });
  assert.equal(chat.status, 0, chat.stderr);
  assert.match(chat.stdout, /ACK PLAIN/);
  const requestsFile = join(home, "requests");
  const logged = readFileSync(requestsFile, "utf8").trim().split("\n").map(line => JSON.parse(line));
  assert.ok(logged.some(request => request.model === "deepseek-v4.1-flash" && request.session));
  assert.ok(logged.some(request => request.model === "deepseek-flash" && JSON.stringify(request.messages).includes("PLAIN")));
  assert.equal(run(["app-server", "daemon", "status"], credentialEnv).status, 0);
});

