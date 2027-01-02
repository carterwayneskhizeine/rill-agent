import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { existsSync, readFileSync, symlinkSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { test, type TestContext } from "node:test";
import { deepseek, hasTmux, launcher, opencode, sessionId, terminal } from "./chat-pty.ts";

function scripted(t: TestContext, extraEnv: NodeJS.ProcessEnv = {}) {
  const run = terminal(t, {
    NODE_OPTIONS: "--import=" + new URL("./chat-fetch.ts", import.meta.url).href,
    DEEPSEEK_API_KEY: "sample-ds", OPENCODE_GO_API_KEY: "sample-go", ...extraEnv,
  });
  const requestFile = join(run.home, "requests");
  return {
    ...run,
    requests() {
      if (!existsSync(requestFile)) return [];
      return readFileSync(requestFile, "utf8").trim().split("\n").filter(Boolean).map(line => JSON.parse(line));
    },
    install() {
      symlinkSync(launcher, join(run.home, "rill"));
    },
  };
}

test("global rill starts chat in the current directory, keeps the saved model and resumes in Chinese", { skip: !hasTmux }, async t => {
  const run = scripted(t);
  run.install();
  writeFileSync(join(run.workspace, "sample.txt"), "fixture\n");
  const first = run.start("global-first", [], run.workspace, [],
    ["rill", "--model", opencode, "--no-suggestions"]);
  await first.waitFor(/Ready[\s\S]*~\/knowledge[\s\S]*DeepSeek V4\.1 Flash/);
  first.send("第一轮 中文");
  await first.waitFor(/ACK 第一轮/);
  first.send("第二轮 中文");
  await first.waitFor(/ACK 第二轮/);
  const id = sessionId(await first.status(/Session: (?!new)[^\s]+/));
  first.send("/exit");
  await first.waitFor(/Terminal restored, exit 0/);
  assert.ok(run.requests().filter(request => request.kind === "turn").every(request => request.model === "deepseek-v4.1-flash"));

  const second = run.start("global-resume", ["--no-suggestions"], run.workspace, [],
    ["rill", "--no-suggestions"]);
  const resumed = await second.waitFor(/ACK 第二轮[\s\S]*Ready/);
  assert.match(resumed, /~\/knowledge/);
  assert.match(resumed, /DeepSeek V4\.1 Flash/);
  assert.match(resumed, /Read-only/);
  second.send("第三轮 中文");
  await second.waitFor(/ACK 第三轮/);
  assert.equal(run.requests().at(-1).model, "deepseek-v4.1-flash");
  second.send("/exit");
  await second.waitFor(/Terminal restored, exit 0/);
  assert.equal(existsSync(join(run.home, ".pi")), false);
  assert.equal(existsSync(join(run.workspace, ".pi")), false);
  assert.ok(id);
});

test("bare global rill starts chat while help flags only print usage", { skip: !hasTmux }, async t => {
  const run = scripted(t);
  run.install();
  for (const flag of ["-h", "--help"]) {
    const help = spawnSync(join(run.home, "rill"), [flag], { cwd: run.workspace, env: run.env, encoding: "utf8", timeout: 5000 });
    assert.equal(help.status, 0);
    assert.match(help.stdout, /Usage: rill/);
  }
  const pane = run.start("global-bare", [], run.workspace, [], ["rill"]);
  const started = await pane.waitFor(/Ready[\s\S]*~\/knowledge/);
  assert.match(started, /Read-only/);
  pane.send("/quit");
  await pane.waitFor(/Terminal restored, exit 0/);
  assert.equal(run.requests().length, 0);
});

test("global rill --trust-project --allow-all loads project instructions with Full Access", { skip: !hasTmux }, async t => {
  const run = scripted(t);
  run.install();
  writeFileSync(join(run.workspace, "AGENTS.md"), "Follow the synthetic project rule.\n");
  writeFileSync(join(run.workspace, "sample.txt"), "blue\n");
  const pane = run.start("global-full", [], run.workspace, [],
    ["rill", "--trust-project", "--allow-all", "--model", deepseek, "--no-suggestions"]);
  const started = await pane.status(/Full Access[\s\S]*Project instructions: AGENTS\.md loaded/);
  assert.match(started, /Tools: echo, read, write, edit, bash/);
  assert.doesNotMatch(started, /Read-only|Write enabled/);
  pane.send("WRITE FILE");
  await pane.waitFor(/Tool write · Succeeded[\s\S]*Ready/);
  assert.equal(readFileSync(join(run.workspace, "sample.txt"), "utf8"), "written by chat\n");
  pane.send("BASH WRITE");
  await pane.waitFor(/Tool bash · Succeeded \(exit 0\)[\s\S]*Ready/);
  assert.equal(readFileSync(join(run.workspace, "bash.txt"), "utf8"), "bash-written\n");
  assert.match(pane.screen(), /Full Access/);
  pane.send("/exit");
  await pane.waitFor(/Terminal restored, exit 0/);
  const request = run.requests().find(item => item.kind === "turn");
  assert.match(JSON.stringify(request.messages), /Follow the synthetic project rule/);
});

test("Ask for approval denies, approves once and cancels from the keyboard", { skip: !hasTmux }, async t => {
  const run = scripted(t);
  writeFileSync(join(run.workspace, "sample.txt"), "blue\n");
  const pane = run.start("ask", ["--permissions", "ask", "--model", deepseek, "--no-suggestions"]);
  await pane.waitFor(/Ready[\s\S]*Ask for approval/);
  pane.send("WRITE FILE");
  const dialog = await pane.waitFor(/Write file\?[\s\S]*sample\.txt[\s\S]*Approve once[\s\S]*Deny[\s\S]*Cancel turn/);
  assert.match(dialog, /Ask for approval mode requires confirmation/);
  pane.keys("Down", "Enter");
  await pane.waitFor(/Tool write · Denied[\s\S]*Ready/);
  assert.equal(readFileSync(join(run.workspace, "sample.txt"), "utf8"), "blue\n");

  pane.send("WRITE FILE");
  await pane.waitFor(/Write file\?/);
  pane.keys("Enter");
  await pane.waitFor(/Tool write · Succeeded[\s\S]*Ready/);
  assert.equal(readFileSync(join(run.workspace, "sample.txt"), "utf8"), "written by chat\n");

  pane.send("BASH WRITE");
  const bashDialog = await pane.waitFor(/Run Bash command\?[\s\S]*echo bash-written > bash\.txt/);
  assert.match(bashDialog, /Ask for approval mode requires confirmation before Bash/);
  pane.keys("Down", "Enter");
  await pane.waitFor(/Tool bash · Denied[\s\S]*Ready/);
  assert.equal(existsSync(join(run.workspace, "bash.txt")), false);

  pane.send("BASH WRITE");
  await pane.waitFor(/Run Bash command\?/);
  pane.keys("Enter");
  await pane.waitFor(/Tool bash · Succeeded \(exit 0\)[\s\S]*Ready/);
  assert.equal(readFileSync(join(run.workspace, "bash.txt"), "utf8"), "bash-written\n");

  pane.send("DOUBLE WRITE");
  await pane.waitFor(/Write file\?/);
  pane.keys("Enter");
  await pane.waitFor(/Repeated tool request[\s\S]*Ready/);
  assert.equal(readFileSync(join(run.workspace, "sample.txt"), "utf8"), "written by chat\n");
  const screen = await pane.waitFor(/Ready/);
  assert.ok((screen.match(/Repeated tool request/g) ?? []).length >= 1);
  pane.send("/exit");
  await pane.waitFor(/Terminal restored, exit 0/);
});

test("permissions selector switches modes, applies rules and Esc cancels", { skip: !hasTmux }, async t => {
  const run = scripted(t);
  writeFileSync(join(run.workspace, "sample.txt"), "blue\n");
  const outside = join(run.home, "outside.txt");
  writeFileSync(outside, "outside\n");
  const pane = run.start("modes", ["--permissions", "ask", "--model", deepseek, "--no-suggestions"]);
  await pane.waitFor(/Ready[\s\S]*Ask for approval/);

  pane.send("/permissions");
  const selector = await pane.waitFor(/Permission mode · current: Ask for approval[\s\S]*Ask for approval[\s\S]*Approve for me[\s\S]*Full Access[\s\S]*Read Only/);
  assert.match(selector, /Read freely|confirm writes/);
  pane.keys("Escape");
  await pane.waitFor(/Ready/);
  pane.send("/session");
  await pane.waitFor(/Ask for approval/);

  pane.send("/permissions");
  await pane.waitFor(/Permission mode · current: Ask for approval/);
  pane.keys("Down", "Enter");
  await pane.waitFor(/Permission mode: Approve for me\.[\s\S]*Approve for me/);
  await pane.waitFor(/Ready/);
  pane.send("WRITE FILE");
  await pane.waitFor(/Tool write · Succeeded[\s\S]*Ready/);
  assert.equal(readFileSync(join(run.workspace, "sample.txt"), "utf8"), "written by chat\n");
  pane.send("BASH WRITE");
  await pane.waitFor(/Tool bash · Succeeded \(exit 0\)[\s\S]*Ready/);
  assert.equal(readFileSync(join(run.workspace, "bash.txt"), "utf8"), "bash-written\n");

  pane.send("BASH OUTSIDE");
  const outsideDialog = await pane.waitFor(/Run Bash command\?[\s\S]*echo escaped > \.\.\/outside\.txt[\s\S]*outside the workspace/);
  assert.match(outsideDialog, /Approve once/);
  pane.keys("Down", "Enter");
  await pane.waitFor(/Tool bash · Denied[\s\S]*Ready/);
  assert.equal(readFileSync(outside, "utf8"), "outside\n");

  pane.send("BASH RM");
  await pane.waitFor(/Run Bash command\?[\s\S]*rm -f sample\.txt/);
  pane.keys("Down", "Enter");
  await pane.waitFor(/Tool bash · Denied[\s\S]*Ready/);
  assert.equal(readFileSync(join(run.workspace, "sample.txt"), "utf8"), "written by chat\n");

  pane.send("/permissions");
  await pane.waitFor(/Permission mode · current: Approve for me/);
  pane.keys("Down", "Enter");
  await pane.waitFor(/Permission mode: Full Access\.[\s\S]*Ready/);
  assert.match(pane.screen(), /Full Access/);
  pane.send("HOST CHECK");
  await pane.waitFor(/Tool bash · Succeeded \(exit 0\)[\s\S]*host-ok[\s\S]*Ready/);
  pane.send("BASH OUTSIDE");
  await pane.waitFor(/escaped-done[\s\S]*Ready/);
  assert.equal(readFileSync(outside, "utf8"), "escaped\n");

  pane.send("/permissions");
  await pane.waitFor(/Permission mode · current: Full Access/);
  pane.keys("Down", "Enter");
  await pane.waitFor(/Permission mode: Read Only\.[\s\S]*Ready/);
  assert.match(pane.screen(), /Read Only/);
  pane.send("WRITE FILE");
  await pane.waitFor(/Tool write · Denied[\s\S]*A tool failed or its result is unknown[\s\S]*Ready/);
  assert.equal(readFileSync(join(run.workspace, "sample.txt"), "utf8"), "written by chat\n");
  pane.send("BASH WRITE");
  await pane.waitFor(/Tool bash · Denied[\s\S]*Ready/);
  pane.send("READ FILE");
  await pane.waitFor(/Tool read · Succeeded[\s\S]*Read: written by chat[\s\S]*Ready/);
  pane.send("/exit");
  await pane.waitFor(/Terminal restored, exit 0/);
});

test("Read Only launch prohibits file and Bash side effects", { skip: !hasTmux }, async t => {
  const run = scripted(t);
  writeFileSync(join(run.workspace, "sample.txt"), "blue\n");
  const pane = run.start("readonly", ["--permissions", "read-only", "--model", deepseek, "--no-suggestions"]);
  const started = await pane.status(/Tools: echo, read/);
  assert.match(started, /Read Only/);
  pane.send("WRITE FILE");
  await pane.waitFor(/Tool write · Denied[\s\S]*Ready/);
  assert.equal(readFileSync(join(run.workspace, "sample.txt"), "utf8"), "blue\n");
  pane.send("BASH WRITE");
  await pane.waitFor(/Tool bash · Denied[\s\S]*Ready/);
  assert.equal(existsSync(join(run.workspace, "bash.txt")), false);
  pane.send("/exit");
  await pane.waitFor(/Terminal restored, exit 0/);
});

test("waiting for approval does not block Ctrl+C or exit, and a restored session cannot inherit Full Access", { skip: !hasTmux }, async t => {
  const run = scripted(t);
  writeFileSync(join(run.workspace, "sample.txt"), "blue\n");
  const pane = run.start("cancel", ["--allow-all", "--model", deepseek, "--no-suggestions"]);
  await pane.waitFor(/Ready[\s\S]*Full Access/);
  pane.send("WRITE FILE");
  await pane.waitFor(/Tool write · Succeeded[\s\S]*Ready/);
  pane.send("/exit");
  await pane.waitFor(/Terminal restored, exit 0/);

  const restored = run.start("restored", ["--no-suggestions"]);
  const status = await restored.status(/Session: /);
  assert.match(status, /Read-only/);
  restored.send("WRITE FILE");
  await restored.waitFor(/Tool write · Denied[\s\S]*Ready/);
  assert.equal(readFileSync(join(run.workspace, "sample.txt"), "utf8"), "written by chat\n");
  restored.send("/exit");
  await restored.waitFor(/Terminal restored, exit 0/);

  const ask = run.start("ask-cancel", ["--permissions", "ask", "--model", deepseek, "--no-suggestions"]);
  await ask.waitFor(/Ready[\s\S]*Ask for approval/);
  ask.send("WRITE FILE");
  await ask.waitFor(/Write file\?/);
  ask.keys("C-c");
  await ask.waitFor(/Turn cancelled\.[\s\S]*Ready/);
  assert.equal(readFileSync(join(run.workspace, "sample.txt"), "utf8"), "written by chat\n");
  ask.send("/exit");
  await ask.waitFor(/Terminal restored, exit 0/);

  const term = run.start("ask-term", ["--permissions", "ask", "--model", deepseek, "--no-suggestions"]);
  await term.waitFor(/Ready[\s\S]*Ask for approval/);
  term.send("WRITE FILE");
  await term.waitFor(/Write file\?/);
  term.signal("SIGTERM");
  await term.waitFor(/Terminal restored, exit 143/);
});

test("background workers follow the current permission mode instead of silently gaining Full Access", { skip: !hasTmux }, async t => {
  const run = scripted(t);
  assert.equal(run.daemon("start").status, 0);
  const full = run.start("worker-full", ["--permissions", "full", "--daemon", "--model", deepseek, "--no-suggestions"]);
  await full.waitFor(/Ready[\s\S]*Full Access/);
  full.send("DELEGATE WRITE");
  await full.waitFor(/Delegated/);
  await full.waitFor(/Task \d+ · complete/);
  assert.equal(readFileSync(join(run.workspace, "worker.txt"), "utf8"), "worker-written\n");
  full.send("/exit");
  await full.waitFor(/Terminal restored, exit 0/);

  const limitedRun = scripted(t);
  assert.equal(limitedRun.daemon("start").status, 0);
  const limited = limitedRun.start("worker-readonly", ["--permissions", "read-only", "--daemon", "--model", deepseek, "--no-suggestions"]);
  await limited.waitFor(/Ready[\s\S]*Read Only/);
  limited.send("DELEGATE WRITE");
  await limited.waitFor(/Delegated/);
  await limited.waitFor(/Task \d+ · failed/);
  assert.equal(existsSync(join(limitedRun.workspace, "worker.txt")), false);
  limited.send("/exit");
  await limited.waitFor(/Terminal restored, exit 0/);
});

test("chat rejects combining --permissions with old grants and keeps old flag priority", t => {
  const run = scripted(t);
  const call = (...args: string[]) =>
    spawnSync(launcher, ["chat", "--workspace", run.workspace, ...args], { env: run.env, encoding: "utf8" });
  const combined = call("--permissions", "ask", "--allow-write");
  assert.equal(combined.status, 2);
  assert.match(combined.stderr, /Cannot combine --permissions/);
  const bad = call("--permissions", "sometimes");
  assert.equal(bad.status, 2);
  assert.match(bad.stderr, /Use --permissions/);
});
