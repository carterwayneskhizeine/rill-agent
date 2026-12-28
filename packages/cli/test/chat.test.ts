import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { test, type TestContext } from "node:test";
import { deepseek, hasTmux, launcher, opencode, sessionId, terminal, type Pane } from "./chat-pty.ts";

function scripted(t: TestContext, window?: string) {
  const run = terminal(t, {
    NODE_OPTIONS: "--import=" + new URL("./chat-fetch.ts", import.meta.url).href,
    DEEPSEEK_API_KEY: "sample-ds", OPENCODE_GO_API_KEY: "sample-go", RILL_CONTEXT_WINDOW: window,
  });
  return {
    ...run,
    requests: () => readFileSync(join(run.home, "requests"), "utf8").trim().split("\n").map(line => JSON.parse(line)),
    release: (name: string) => writeFileSync(join(run.home, "release-" + name), ""),
  };
}

function users(request: { messages: { role: string; content: string }[] }) {
  return request.messages.filter(message => message.role === "user").map(message => message.content);
}

async function chooseModel(pane: Pane, search: string) {
  await pane.waitFor(/Choose a model/);
  pane.type(search);
  await pane.waitFor(/Filter: (opencode-go|deepseek)/);
  pane.keys("Enter");
  await pane.waitFor(/history to .* on the next turn/);
}

test("chat requires a workspace and a terminal and accepts only valid launch-time grants", t => {
  const { workspace, otherCwd, env } = scripted(t);
  const call = (...args: string[]) => spawnSync(launcher, ["chat", ...args], { cwd: otherCwd, env, encoding: "utf8" });
  assert.equal(call("--help").status, 0);
  assert.match(call().stderr, /--workspace DIR/);
  const pipe = call("--workspace", workspace);
  assert.equal(pipe.status, 2);
  assert.match(pipe.stderr, /needs an interactive terminal/);
  for (const args of [["--allow-write"], ["--allow-bash", "echo synthetic"]]) {
    const accepted = call("--workspace", workspace, ...args);
    assert.equal(accepted.status, 2);
    assert.match(accepted.stderr, /needs an interactive terminal/);
  }
  for (const args of [["--unknown"], ["--allow-bash", " "]]) {
    const rejected = call("--workspace", workspace, ...args);
    assert.equal(rejected.status, 2);
  }
});

test("chat streams three turns, edits and pastes Chinese, resizes, switches providers and restores a session", { skip: !hasTmux }, async t => {
  const run = scripted(t);
  writeFileSync(join(run.workspace, "sample.txt"), "fixture-value");
  const pane = run.start("chat", ["--model", deepseek, "--no-suggestions"]);
  await pane.status(/Tools: echo, read/);
  pane.type("FIRST 中文");
  pane.keys("C-j");
  pane.paste("pasted English\n第三行");
  pane.keys("Enter");
  const streaming = await pane.waitFor(/Stream head 中文/);
  assert.doesNotMatch(streaming, /REPLY-ONE|Turn tokens: 6|\{"turn"/);
  run.release("first");
  const first = await pane.status(/Turn tokens: 6 \(in 4, out 2\)/);
  assert.match(first, /REPLY-ONE/);
  assert.match(first, /const 结果 = 7/);
  assert.doesNotMatch(first, /## Stream|\*\*REPLY/);
  assert.match(first, /```ts\n {3}const 结果 = 7;\n ```/);
  assert.equal(first.match(/REPLY-ONE/g)?.length, 1);
  const firstPrompt = "FIRST 中文\npasted English\n第三行";
  assert.deepEqual(users(run.requests()[0]), [firstPrompt]);
  const id = sessionId(first);

  pane.send("READ next");
  await pane.waitFor(/Read result: fixture-value[\s\S]*Ready/);
  const read = await pane.status(/Turn tokens: 12 \(in 8, out 4\)/);
  assert.equal(read.match(/Tool read · Succeeded/g)?.length, 1);
  assert.match(read, /Read result: fixture-value/);
  assert.doesNotMatch(read, /\{"turn"/);
  pane.send("RECALL");
  await pane.waitFor(/Recall matched[\s\S]*Ready/);
  assert.equal(sessionId(await pane.status(new RegExp(`Session: ${id}`))), id);
  assert.deepEqual(users(run.requests().at(-1)), [firstPrompt, "READ next", "RECALL"]);
  assert.ok(run.requests().every(request => request.tools.join() === "echo,read"));

  pane.keys("Up");
  await pane.waitFor(/Ready[^\n]*\n[^\n]*\n\s*›?\s*RECALL/);
  pane.keys("End", "C-u");
  pane.resize(54, 18);
  const narrow = await pane.waitFor(/Ready[^\n]*\n[-─]{54}\n[^]*Ctx \d+%/);
  assert.match(narrow, /Ctx \d+%/);
  assert.match(narrow, /Read-only/);
  pane.resize(105, 30);

  pane.type("/mo");
  await pane.waitFor(/model\s+Choose a model/);
  pane.keys("Tab");
  await pane.waitFor(/\/model/);
  pane.keys("Enter");
  await chooseModel(pane, opencode);
  pane.keys("Enter");
  await pane.waitFor(/DeepSeek V4\.1 Flash ·/);
  assert.equal(run.requests().length, 4);

  pane.send("/model");
  await chooseModel(pane, opencode);
  pane.keys("Down", "Enter");
  await pane.waitFor(/DeepSeek V4\.1 Flash 1214 ·/);
  assert.equal(run.requests().length, 4);
  pane.send("SWITCH");
  await pane.waitFor(/ACK SWITCH[\s\S]*Ready/);
  assert.equal(run.requests().at(-1).model, "deepseek-v4.1-flash");
  assert.equal(run.requests().at(-1).session, id);
  assert.deepEqual(users(run.requests().at(-1)), [firstPrompt, "READ next", "RECALL", "SWITCH"]);

  pane.send("/new");
  const fresh = await pane.status(/Session: new/);
  assert.doesNotMatch(fresh, /REPLY-ONE|ACK SWITCH/);
  pane.keys("Up");
  assert.doesNotMatch(pane.screen(), /SWITCH|RECALL/);
  pane.send("RECALL");
  await pane.waitFor(/No earlier answer[\s\S]*Ready/);
  assert.notEqual(sessionId(await pane.status(/Session: [0-9a-f-]{36}/)), id);
  assert.deepEqual(users(run.requests().at(-1)), ["RECALL"]);
  assert.equal(run.sessionFiles().length, 2);

  pane.send("/resume " + id);
  await pane.waitFor(/Resume a session/);
  pane.keys("Enter");
  const selected = await pane.waitFor(/ACK SWITCH[\s\S]*Ready/);
  assert.equal(sessionId(await pane.status(new RegExp(`Session: ${id}`))), id);
  assert.doesNotMatch(selected, /No earlier answer/);
  pane.send("/exit");
  await pane.waitFor(/Terminal restored, exit 0/);

  const restored = run.start("restore", ["--session", id, "--no-suggestions"], run.home);
  const savedView = await restored.waitFor(/ACK SWITCH[\s\S]*Ready/);
  assert.match(savedView, /Tool read · Succeeded/);
  assert.match(savedView, /DeepSeek V4\.1 Flash 1214/);
  await restored.status(/Turn tokens: 6/);
  const saved = run.entries(id);
  assert.deepEqual(saved.filter(entry => entry.type === "model_change").map(entry => entry.provider), ["deepseek", "opencode-go"]);
  assert.equal(saved.filter(entry => entry.customType === "rill.turn").length, 4);
  assert.equal(saved.filter(entry => entry.message?.role === "toolResult").length, 1);
  restored.send("/exit");
  await restored.waitFor(/Terminal restored, exit 0/);
  assert.equal(existsSync(join(run.home, ".pi")), false);
});

test("chat displays compaction and uses the saved summary on the next turn", { skip: !hasTmux }, async t => {
  const run = scripted(t, "4800");
  const older = "OLDER_RECORD " + "blue ".repeat(1580).trim();
  const initial = run.model(run.workspace, "--new-session", older);
  assert.equal(initial.status, 0, initial.stderr);
  const id = JSON.parse(initial.stderr).sessionId;
  const pane = run.start("compaction", ["--session", id, "--no-suggestions"]);
  await pane.waitFor(/Ready/);
  pane.paste("COMPACT " + "red ".repeat(750).trim());
  pane.keys("Enter");
  await pane.waitFor(/Compacting earlier turns/);
  run.release("summary");
  const after = await pane.status(/Turn tokens: 12 \(in 8, out 4\)/);
  assert.match(after, /Compacted earlier turns \(\d+ → \d+ estimated tokens\)/);
  assert.match(after, /ACK COMPACT/);
  pane.send("CONTINUE");
  await pane.waitFor(/ACK CONTINUE[\s\S]*Ready/);
  const next = await pane.status(/Turn tokens: 6/);
  assert.equal(next.match(/Compacted earlier turns/g)?.length, 1);
  const [, summary, compacted, continued] = run.requests();
  assert.deepEqual(summary.tools, []);
  assert.match(JSON.stringify(summary.messages), /OLDER_RECORD/);
  for (const request of [compacted, continued]) {
    assert.match(JSON.stringify(request.messages), /SUMMARY_MARKER/);
    assert.doesNotMatch(JSON.stringify(request.messages), /OLDER_RECORD/);
  }
  const entries = run.entries(id);
  assert.equal(entries.filter(entry => entry.type === "compaction").length, 1);
  const report = entries.find(entry => entry.customType === "rill.turn" && entry.data.compaction).data;
  assert.ok(report.compaction.tokensBefore > report.compaction.tokensAfter);
  assert.equal(report.usage.total, 12);
  pane.send("/exit");
  await pane.waitFor(/Terminal restored, exit 0/);
});

test("chat shows provider and tool failures, cancels without replay, and reloads a contended session", { skip: !hasTmux }, async t => {
  const run = scripted(t);
  const first = run.model(run.workspace, "--new-session", "--workspace", run.workspace, "--allow-write", "SEED WRITE");
  assert.equal(first.status, 0, first.stderr);
  const id = JSON.parse(first.stderr).sessionId;
  const pane = run.start("failures", ["--session", id, "--no-suggestions"]);
  await pane.waitFor(/Tool write · Succeeded/);
  pane.send("STALE WRITE");
  await pane.waitFor(/Tool write · Denied[\s\S]*A tool failed or was denied[\s\S]*Ready/);
  await pane.status(/Turn tokens: 12/);
  assert.equal(readFileSync(join(run.workspace, "sample.txt"), "utf8"), "seeded");
  pane.send("FAIL READ");
  await pane.waitFor(/Tool read · Failed[\s\S]*Ready/);
  const beforeError = run.requests().length;
  pane.send("PROVIDER ERROR");
  const rejected = await pane.waitFor(/Model request failed\.[\s\S]*Ready/);
  assert.doesNotMatch(rejected, /private provider response|sample-ds/);
  assert.equal(run.requests().length, beforeError + 1);

  pane.send("CANCEL ESC");
  await pane.waitFor(/Waiting in CANCEL ESC/);
  pane.send("QUEUED INPUT");
  pane.keys("Enter", "Enter");
  pane.keys("Escape");
  await pane.waitFor(/Turn cancelled\.[\s\S]*Ready/);
  const beforeBusy = run.requests().length;
  assert.ok(run.requests().every(request => !users(request).includes("QUEUED INPUT")));
  pane.keys("C-u");

  const competing = run.start("competing", ["--session", id, "--no-suggestions"]);
  await competing.waitFor(/Ready/);
  pane.send("CANCEL CTRL");
  await pane.waitFor(/Waiting in CANCEL CTRL/);
  competing.send("BUSY TARGET");
  await competing.waitFor(/Session is busy[\s\S]*Ready/);
  assert.equal(run.requests().length, beforeBusy + 1);
  pane.keys("C-c");
  await pane.waitFor(/Waiting in CANCEL CTRL[\s\S]*Turn cancelled\.[\s\S]*Ready/);

  pane.send("EXTERNAL ADVANCE");
  await pane.waitFor(/ACK EXTERNAL[\s\S]*Ready/);
  competing.keys("Enter");
  await competing.waitFor(/ACK BUSY[\s\S]*Ready/);
  const reloaded = run.requests().at(-1);
  assert.deepEqual(users(reloaded), ["SEED WRITE", "STALE WRITE", "FAIL READ", "EXTERNAL ADVANCE", "BUSY TARGET"]);
  assert.deepEqual(reloaded.tools, ["echo", "read"]);
  assert.match(competing.screen(), /ACK EXTERNAL/);
  assert.equal(readFileSync(join(run.workspace, "sample.txt"), "utf8"), "seeded");

  const switched = run.model(run.workspace, "--session", id, "--model", opencode, "PROVIDER ADVANCE");
  assert.equal(switched.status, 0, switched.stderr);
  const beforeSwitch = run.requests().length;
  competing.send("RACE");
  await competing.waitFor(/saved session changed provider[\s\S]*Ready/);
  assert.equal(run.requests().length, beforeSwitch);
  competing.keys("C-u");
  competing.send("/resume " + id);
  await competing.waitFor(/Resume a session/);
  competing.keys("Enter");
  await competing.waitFor(/DeepSeek V4\.1 Flash 1214 ·/);
  competing.send("AFTER RACE");
  await competing.waitFor(/ACK AFTER[\s\S]*Ready/);
  assert.equal(run.requests().at(-1).session, id);
  const saved = run.entries(id);
  assert.equal(saved.filter(entry => entry.data?.reason === "aborted").length, 2);
  assert.equal(saved.filter(entry => entry.message?.toolName === "echo").length, 0);
  assert.equal(saved.filter(entry => entry.message?.toolName === "write" && !entry.message.isError).length, 1);
  for (const client of [competing, pane]) {
    client.send("/exit");
    await client.waitFor(/Terminal restored, exit 0/);
  }
});

test("chat restores terminal modes after an active termination signal or uncaught exception", { skip: !hasTmux }, async t => {
  const run = scripted(t);
  const signalled = run.start("signal", ["--model", deepseek, "--no-suggestions"]);
  await signalled.waitFor(/Ready/);
  signalled.send("CANCEL SIGNAL");
  await signalled.waitFor(/Waiting in CANCEL SIGNAL/);
  signalled.signal("SIGTERM");
  await signalled.waitFor(/Terminal restored, exit 143/);
  const crashed = run.start("exception", ["--model", deepseek, "--no-suggestions"]);
  await crashed.waitFor(/Ready/);
  crashed.send("FATAL EXIT");
  const fatal = await crashed.waitFor(/Terminal restored, exit 1/);
  assert.match(fatal, /Interactive terminal stopped unexpectedly/);
  assert.doesNotMatch(fatal, /synthetic terminal fault/);
  assert.equal(run.sessionFiles().length, 2);
  assert.ok(run.sessionFiles().every(name => !existsSync(join(run.dir, name + ".lock"))));
});

test("visible thinking and tool regions stream, toggle, scroll and replay", { skip: !hasTmux }, async t => {
  const run = terminal(t, { NODE_OPTIONS: "--import=" + new URL("./chat-fetch.ts", import.meta.url).href,
    DEEPSEEK_API_KEY: "sample-ds", OTHER_API_KEY: "fixture-secret" });
  const file = join(run.workspace, "notes.txt");
  writeFileSync(file, ["skip", "Authorization: Bearer private-value", "fixture-secret", "\x1b[31mclean",
    ...Array.from({ length: 9 }, (_, i) => "row-" + i)].join("\n"));
  writeFileSync(join(run.workspace, "sample.txt"), "blue\n");
  writeFileSync(join(run.workspace, "check.mjs"), "console.log('check-ok')");
  const pane = run.start("details", ["--model", deepseek, "--no-suggestions", "--allow-write", "--allow-bash", "node check.mjs"]);
  pane.resize(120, 58);
  await pane.waitFor(/Ready/);
  function click(label: string) {
    const y = pane.screen().split("\n").findIndex(line => line.includes(label)) + 1;
    assert.ok(y > 0);
    pane.type(`\x1b[<0;5;${y}M\x1b[<0;5;${y}m`);
  }
  pane.send("THINK");
  await pane.waitFor(/Thinking……/);
  click("Thinking……");
  assert.doesNotMatch(await pane.waitFor(/Visible stream/), /Final only/);
  writeFileSync(join(run.home, "release-thinking"), "");
  await pane.waitFor(/Final only[\s\S]*Ready/);
  const id = run.sessionFiles()[0].slice(-42, -6);
  click("Visible stream");
  await pane.waitFor(/Thinking…… ▸ Expand/);
  pane.send("RANGE");
  const collapsed = await pane.waitFor(/notes.txt · lines 2–13[\s\S]*more lines[\s\S]*Tool finished[\s\S]*Ready/);
  assert.doesNotMatch(collapsed, /row-8|private-value|fixture-secret|Authorization/);
  click("Tool read");
  assert.match(await pane.waitFor(/row-8/), /Thinking……/);
  pane.keys("C-o");
  await pane.waitFor(/Visible stream[\s\S]*row-8/);
  pane.keys("C-o");
  await pane.waitFor(/Thinking……[\s\S]*more lines/);
  pane.send("EDIT CHECK");
  await pane.waitFor(/Edited and checked: check-ok[\s\S]*Ready/);
  for (const width of [40, 60, 80, 120]) {
    pane.resize(width, 58);
    if (width === 40) await pane.waitFor(/default │ Ctx/);
    const frame = await pane.waitFor(new RegExp("^─{" + width + "}$", "m"));
    assert.match(frame, /Thinking……[\s\S]*Tool read[\s\S]*Tool edit[\s\S]*-\s*1 blue[\s\S]*\+\s*1 green/);
    const styled = pane.styled();
    assert.match(styled, /\x1b\[38;[^m]+m-1 [^\n]*blue/);
    assert.match(styled, /\x1b\[38;[^m]+m\+1 [^\n]*green/);
    pane.keys("C-o");
    await pane.waitFor(/Visible stream[\s\S]*row-8/);
    pane.keys("C-o");
    await pane.waitFor(/Thinking……[\s\S]*more lines/);
  }
  pane.resize(40, 18);
  await pane.waitFor(/default │ Ctx/);
  pane.keys("PageUp");
  assert.doesNotMatch(await pane.waitFor(/8 more lines/), /Ready/);
  pane.keys("PageDown");
  await pane.waitFor(/Ready/);
  pane.send("/exit");
  await pane.waitFor(/Terminal restored/);
  const before = readFileSync(join(run.home, "requests"), "utf8").length;
  writeFileSync(file, "changed");
  const replay = run.start("replay", ["--session", id, "--no-suggestions"]);
  replay.resize(120, 58);
  await replay.waitFor(/Thinking……[\s\S]*more lines[\s\S]*green[\s\S]*Ready/);
  replay.keys("C-o");
  assert.doesNotMatch(await replay.waitFor(/Visible stream[\s\S]*row-8/), /private-value|fixture-secret|changed/);
  assert.equal(readFileSync(join(run.home, "requests"), "utf8").length, before);
});
