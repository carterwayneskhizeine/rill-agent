import assert from "node:assert/strict";
import { createServer } from "node:http";
import { once } from "node:events";
import { spawnSync } from "node:child_process";
import { existsSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { test, type TestContext } from "node:test";
import { setTimeout } from "node:timers/promises";
import { deepseek, hasTmux, sessionId, terminal, type Pane } from "./chat-pty.ts";

const version = JSON.parse(readFileSync(new URL("../../../package.json", import.meta.url), "utf8")).version as string;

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
      const result: any[] = [];
      for (const line of readFileSync(requestFile, "utf8").trim().split("\n")) {
        if (!line) continue;
        try { result.push(JSON.parse(line)); } catch { /* The next poll reads the completed line. */ }
      }
      return result;
    },
    suggestionMode(mode: string, text?: string) {
      writeFileSync(join(run.home, "suggestion-mode"), mode);
      if (text !== undefined) writeFileSync(join(run.home, "suggestion-text"), text);
    },
    release(name = "suggestion") {
      writeFileSync(join(run.home, "release-" + name), "");
    },
    clearRelease(name = "suggestion") {
      rmSync(join(run.home, "release-" + name), { force: true });
    },
  };
}

async function waitUntil(check: () => unknown, message: string, timeout = 6000) {
  const deadline = Date.now() + timeout;
  while (Date.now() < deadline) {
    try {
      const value = check();
      if (value) return value;
    } catch {
      // Retry while a terminal redraw or log append settles.
    }
    await setTimeout(30);
  }
  assert.fail(message);
}

function waitForRequests(run: ReturnType<typeof scripted>, predicate: (requests: any[]) => boolean, timeout = 6000) {
  return waitUntil(() => {
    const requests = run.requests();
    return predicate(requests) ? requests : undefined;
  }, "Waiting for provider requests", timeout) as Promise<any[]>;
}

function userText(request: any) {
  return request.messages.findLast((message: { role: string }) => message.role === "user")?.content;
}

test("chat starts with branded wide and narrow layouts, shows truthful state, and handles Chinese input", { skip: !hasTmux }, async t => {
  const run = scripted(t);
  writeFileSync(join(run.workspace, "sample.txt"), "fixture");
  const pane = run.start("brand", ["--model", deepseek, "--no-suggestions"]);
  const wide = await pane.waitFor(/Rill[\s\S]*Ready/);
  assert.match(wide, /████████/);
  assert.match(wide, new RegExp("v" + version.replaceAll(".", "\\.")));
  assert.match(wide, /Enter send · Ctrl\+J newline/);
  assert.match(wide, /~\/knowledge/);
  assert.match(wide, /Read-only/);
  assert.doesNotMatch(wide, /Session:|Tools:|Turn tokens:|Suggestions:/);
  const details = await pane.status(/Suggestions: off/);
  assert.match(details, /Tools: echo, read/);
  assert.match(details, /Model: deepseek\/deepseek-flash/);
  assert.match(details, /Reasoning: default \(supports low, high, max\)/);
  assert.match(details, /Context window \d+% left · input budget \d+% left/);
  assert.ok(sessionId(details));
  assert.match(details, /Suggestions: off/);
  assert.doesNotMatch(wide, /⎇|Full access/);

  pane.resize(34, 24);
  const narrow = await pane.waitFor(/▐██ Rill/);
  assert.match(narrow, new RegExp("v" + version.replaceAll(".", "\\.")));
  assert.doesNotMatch(narrow, /████████/);
  pane.resize(105, 30);

  const prompt = "请读取 sample.txt mixed";
  pane.type(prompt);
  pane.keys("Enter");
  const mixed = await pane.waitFor(/ACK 请读取/);
  assert.match(mixed, new RegExp(prompt));
  const requests = await waitForRequests(run, list => list.some(request => request.kind === "turn"));
  assert.equal(userText(requests.find(request => request.kind === "turn")), prompt);
  assert.equal(existsSync(join(run.home, ".pi")), false);
  pane.send("/exit");
  await pane.waitFor(/Terminal restored, exit 0/);

  const plainRun = scripted(t, { NO_COLOR: "1", TERM: "screen" });
  const plain = plainRun.start("plain", ["--model", deepseek, "--no-suggestions"]);
  const plainScreen = await plain.waitFor(/Rill[\s\S]*Ready/);
  assert.match(plainScreen, /Read-only/);
  assert.doesNotMatch(plainScreen, /Tools:/);
  plain.send("/exit");
  await plain.waitFor(/Terminal restored, exit 0/);
});

test("chat status shows git branch, detached head, launch grants and model reasoning", { skip: !hasTmux }, async t => {
  const run = scripted(t);
  writeFileSync(join(run.workspace, "sample.txt"), "blue\n");
  const git = (cwd: string, ...args: string[]) => {
    const result = spawnSync("git", ["-C", cwd, ...args], { encoding: "utf8" });
    assert.equal(result.status, 0, result.stderr);
    return result.stdout.trim();
  };
  git(run.workspace, "init", "-q", "-b", "main");
  const pane = run.start("status", [
    "--model", deepseek, "--allow-write", "--allow-bash", "node check.mjs",
    "--allow-bash", "echo extra", "--no-suggestions",
  ]);
  pane.resize(135, 34);
  await pane.waitFor(/⎇ main.*Write enabled · Bash allowed/);
  const started = await pane.status(/Tools: echo, read, write, edit, bash/);
  assert.match(started, /~\/knowledge/);
  assert.match(started, /Bash allowed \(node check\.mjs, echo extra\)/);
  assert.match(started, /Tools: echo, read, write, edit, bash/);
  assert.match(started, /Model: deepseek\/deepseek-flash/);
  assert.doesNotMatch(started, /Read-only|Full access/);

  git(run.workspace, "-c", "user.name=Test", "-c", "user.email=test@example.com", "commit", "--allow-empty", "-m", "initial");
  git(run.workspace, "checkout", "-q", "--detach", "HEAD");
  pane.send("CHECK");
  const detached = await pane.waitFor(/ACK CHECK[\s\S]*⎇ detached @[0-9a-f]+/);
  assert.match(detached, /Write enabled/);

  pane.send("/model");
  await pane.waitFor(/Choose a model/);
  pane.type("opencode-go/grok-4.7");
  await pane.waitFor(/Filter: opencode-go\/grok-4\.7/);
  pane.keys("Enter");
  await pane.waitFor(/history to opencode-go on the next turn/);
  pane.keys("Down", "Enter");
  await pane.waitFor(/Grok 4\.7 · Effort default/);
  const switched = await pane.status(/Model: opencode-go\/grok-4\.7/);
  assert.match(switched, /Reasoning: default \(supports low, medium, high, xhigh\)/);
  assert.match(switched, /Context window \d+% left · input budget \d+% left/);
  assert.equal(run.requests().filter(request => request.kind === "turn").length, 1);
  pane.send("/exit");
  await pane.waitFor(/Terminal restored, exit 0/);
});

test("chat recalculates context status after compaction, a new conversation and session restore", { skip: !hasTmux }, async t => {
  const run = scripted(t, { RILL_CONTEXT_WINDOW: "4800" });
  const older = "OLDER_RECORD " + "blue ".repeat(1580).trim();
  const initial = run.model(run.workspace, "--new-session", older);
  assert.equal(initial.status, 0, initial.stderr);
  const id = JSON.parse(initial.stderr).sessionId;
  const pane = run.start("context", ["--session", id, "--no-suggestions"]);
  const beforeScreen = await pane.status(/Context window (\d+)% left · input budget (\d+)% left/);
  assert.match(beforeScreen, /Turn tokens: 6/);
  const before = beforeScreen.match(/Context window (\d+)% left · input budget (\d+)% left/)!;
  assert.match(beforeScreen, new RegExp(`Context ${before[2]}% left`));

  pane.paste("COMPACT " + "red ".repeat(750).trim());
  pane.keys("Enter");
  await pane.waitFor(/Compacting earlier turns/);
  run.release("summary");
  await pane.waitFor(/Compacted earlier turns[\s\S]*Ready/);
  const afterScreen = await pane.status(/Turn tokens: 12 \(in 8, out 4\)/);
  const after = [...afterScreen.matchAll(/Context window (\d+)% left · input budget (\d+)% left/g)].at(-1)!;
  assert.ok(Number(after[1]) > Number(before[1]), `${after[1]} > ${before[1]}`);
  assert.ok(Number(after[2]) > Number(before[2]), `${after[2]} > ${before[2]}`);
  assert.match(afterScreen, new RegExp(`Context ${after[2]}% left`));

  pane.send("/new");
  const fresh = await pane.status(/Session: new[\s\S]*Turn tokens: —/);
  const freshContext = fresh.match(/Context window (\d+)% left · input budget (\d+)% left/)!;
  assert.ok(Number(freshContext[1]) >= Number(after[1]));
  assert.ok(Number(freshContext[2]) >= Number(after[2]));
  pane.send("/exit");
  await pane.waitFor(/Terminal restored, exit 0/);

  const restored = run.start("context-restore", ["--session", id, "--no-suggestions"], run.home);
  const restoredScreen = await restored.status(new RegExp(`Session: ${id}[\\s\\S]*Turn tokens: 12`));
  const restoredContext = restoredScreen.match(/Context window (\d+)% left · input budget (\d+)% left/)!;
  assert.equal(Number(restoredContext[1]), Number(after[1]));
  assert.equal(Number(restoredContext[2]), Number(after[2]));
  restored.send("/exit");
  await restored.waitFor(/Terminal restored, exit 0/);
});

test("suggested next messages appear after a successful turn and Tab only fills the editor", { skip: !hasTmux }, async t => {
  const run = scripted(t);
  const pane = run.start("suggest", ["--model", deepseek]);
  await pane.waitFor(/Ready/);
  pane.send("SUGGEST ME");
  await pane.waitFor(/ACK SUGGEST/);
  const shown = await pane.waitFor(/Suggested next message · Tab accept[\s\S]*Check the next detail/);
  assert.match(shown, /› Check the next detail/);
  const requests = await waitForRequests(run, list => list.some(request => request.kind === "suggestion"));
  const suggestion = requests.find(request => request.kind === "suggestion");
  const id = run.conversationIds()[0];
  assert.deepEqual(suggestion.tools, []);
  assert.equal(suggestion.messages.length, 1);
  assert.match(String(suggestion.messages[0].content), /You suggest the next message/);
  assert.ok(!JSON.stringify(run.entries(id)).includes("Check the next detail"));

  pane.keys("Tab");
  await waitUntil(() => !/Suggested next message · Tab accept/.test(pane.screen()) ? true : undefined,
    "Suggestion header hidden after Tab");
  assert.equal(run.requests().length, requests.length);
  pane.type(" edited");
  await pane.waitFor(/› Check the next detail edited/);
  assert.ok(!JSON.stringify(run.entries(id)).includes("Check the next detail edited"));
  pane.keys("Enter");
  const secondTurn = await waitForRequests(run, list =>
    list.filter(request => request.kind === "turn").length >= 2);
  const turns = secondTurn.filter(request => request.kind === "turn");
  assert.equal(userText(turns[1]), "Check the next detail edited");
  await pane.waitFor(/ACK Check/);
  pane.send("/exit");
  await pane.waitFor(/Terminal restored, exit 0/);
  const saved = run.entries(id);
  assert.equal(saved.flatMap(entry => entry.type === "message" && entry.message.role === "user" ? [entry.message.content] : [])
    .at(-1), "Check the next detail edited");
});

test("suggestions yield to typing, slash completion and menus, and can be turned off", { skip: !hasTmux }, async t => {
  const run = scripted(t);
  const pane = run.start("priority", ["--model", deepseek]);
  await pane.waitFor(/Ready/);
  pane.send("PRIORITY SUGGEST");
  await pane.waitFor(/ACK PRIORITY/);
  await pane.waitFor(/Suggested next message · Tab accept[\s\S]*Check the next detail/);

  pane.type("x");
  await waitUntil(() => {
    const screen = pane.screen();
    return /› x/.test(screen) && !/Suggested next message · Tab accept/.test(screen) ? true : undefined;
  }, "Typing hides the suggestion");
  pane.keys("C-u");
  await pane.waitFor(/Suggested next message · Tab accept[\s\S]*Check the next detail/);

  pane.type("/mo");
  await pane.waitFor(/› \/mo/);
  pane.keys("Tab");
  await waitUntil(() => /› \/model/.test(pane.screen()) ? true : undefined, "Slash completion");
  pane.keys("Enter");
  await pane.waitFor(/Choose a model/);
  await waitUntil(() => {
    const screen = pane.screen();
    return /Choose a model/.test(screen) && !/Suggested next message · Tab accept/.test(screen) ? true : undefined;
  }, "Selector hides the suggestion");
  pane.keys("Tab");
  await setTimeout(80);
  assert.doesNotMatch(pane.screen(), /Suggested next message · Tab accept/);
  pane.keys("Escape");
  await waitUntil(() => !/Choose a model/.test(pane.screen()) ? true : undefined, "Selector closed");
  await pane.waitFor(/Ready/);
  assert.doesNotMatch(pane.screen(), /Suggested next message · Tab accept/);

  pane.send("/suggestions off");
  await pane.waitFor(/Suggested next messages are off/);
  const beforeOffTurn = run.requests().length;
  pane.send("OFF TURN");
  await pane.waitFor(/ACK OFF/);
  await waitForRequests(run, list => list.some(request => request.kind === "turn" && userText(request) === "OFF TURN"));
  await setTimeout(150);
  assert.equal(run.requests().length, beforeOffTurn + 1);
  assert.equal(run.requests().filter(request => request.kind === "suggestion").length, 1);
  assert.doesNotMatch(pane.screen(), /Suggested next message · Tab accept/);

  pane.send("/suggestions status");
  const status = await pane.waitFor(/Suggestions: off · requests 1 · tokens 25 \(in 20, out 5\)/);
  assert.match(status, /tracked separately, never saved\s+unless you send them/);
  pane.send("/suggestions on");
  await pane.waitFor(/Suggested next messages are on/);
  pane.send("ON TURN");
  await pane.waitFor(/ACK ON/);
  await pane.waitFor(/Suggested next message · Tab accept[\s\S]*Check the next detail/);
  await waitForRequests(run, list => list.filter(request => request.kind === "suggestion").length >= 2);
  pane.send("/exit");
  await pane.waitFor(/Terminal restored, exit 0/);
});

test("failed, timed-out and tool-like suggestions stay silent and do not change files", { skip: !hasTmux }, async t => {
  const run = scripted(t, { RILL_SUGGESTION_TIMEOUT_MS: "500" });
  writeFileSync(join(run.workspace, "sample.txt"), "safe\n");
  run.suggestionMode("error");
  const pane = run.start("failures", ["--model", deepseek]);
  await pane.waitFor(/Ready/);
  pane.send("FAIL SUGGEST");
  await pane.waitFor(/ACK FAIL/);
  await waitForRequests(run, list => list.some(request => request.kind === "suggestion"));
  await setTimeout(180);
  const afterFailure = pane.screen();
  assert.doesNotMatch(afterFailure, /Suggested next message · Tab accept|suggestion failed|Model request failed/);

  run.suggestionMode("default");
  pane.send("AFTER FAIL");
  await pane.waitFor(/ACK AFTER/);
  await pane.waitFor(/Suggested next message · Tab accept[\s\S]*Check the next detail/);

  run.suggestionMode("hang");
  pane.send("TIMEOUT TURN");
  await pane.waitFor(/ACK TIMEOUT/);
  await waitForRequests(run, list => list.filter(request => request.kind === "suggestion").length >= 3);
  await setTimeout(750);
  assert.doesNotMatch(pane.screen(), /Suggested next message · Tab accept|STALE_SUGGESTION/);
  run.suggestionMode("tool");
  pane.send("TOOL TURN");
  await pane.waitFor(/ACK TOOL/);
  await waitForRequests(run, list => list.filter(request => request.kind === "suggestion").length >= 4);
  await setTimeout(180);
  assert.equal(readFileSync(join(run.workspace, "sample.txt"), "utf8"), "safe\n");
  assert.doesNotMatch(pane.screen(), /Suggested next message · Tab accept|Tool write/);
  const requests = run.requests();
  assert.ok(requests.filter(request => request.kind === "suggestion").every(request => request.tools.length === 0));
  const id = sessionId(await pane.status(/Session: [1-9][0-9]*/));
  assert.ok(!JSON.stringify(run.entries(id)).includes("SUGGESTION TOOL"));
  pane.send("/exit");
  await pane.waitFor(/Terminal restored, exit 0/);
});

test("late suggestions are rejected after a new turn, session switch and model switch", { skip: !hasTmux }, async t => {
  const run = scripted(t);
  const pane = run.start("stale", ["--model", deepseek]);
  await pane.waitFor(/Ready/);

  run.suggestionMode("late");
  pane.send("TURN ONE");
  await pane.waitFor(/ACK TURN/);
  await waitForRequests(run, list => list.some(request => request.kind === "suggestion"));
  const id = sessionId(await pane.status(/Session: [1-9][0-9]*/));
  const lockFree = run.model(run.workspace, "--session", id, "--model", deepseek, "LOCKFREE");
  assert.equal(lockFree.status, 0, lockFree.stderr);

  run.suggestionMode("default");
  pane.send("TURN TWO");
  await pane.waitFor(/ACK TURN/);
  await pane.waitFor(/Suggested next message · Tab accept[\s\S]*Check the next detail/);
  run.release();
  await setTimeout(180);
  assert.doesNotMatch(pane.screen(), /STALE_SUGGESTION/);
  assert.match(pane.screen(), /Check the next detail/);
  run.clearRelease();

  run.suggestionMode("late");
  pane.send("TURN THREE");
  await pane.waitFor(/ACK TURN/);
  await waitForRequests(run, list => list.filter(request => request.kind === "suggestion").length >= 3);
  pane.send("/new");
  await pane.status(/Session: new/);
  run.release();
  await setTimeout(180);
  assert.doesNotMatch(pane.screen(), /STALE_SUGGESTION|Suggested next message · Tab accept/);
  run.clearRelease();

  run.suggestionMode("late");
  pane.send("TURN FOUR");
  await pane.waitFor(/ACK TURN/);
  await waitForRequests(run, list => list.filter(request => request.kind === "suggestion").length >= 4);
  pane.send("/model");
  await pane.waitFor(/Choose a model/);
  pane.type("opencode-go/grok-4.7");
  await pane.waitFor(/Filter: opencode-go\/grok-4\.7/);
  pane.keys("Enter");
  await pane.waitFor(/history to opencode-go on the next turn/);
  pane.keys("Down", "Enter");
  await pane.waitFor(/Grok 4\.7 · Effort default/);
  run.release();
  await setTimeout(180);
  assert.doesNotMatch(pane.screen(), /STALE_SUGGESTION|Suggested next message · Tab accept/);
  assert.match(pane.screen(), /Grok 4\.7 · Effort default/);
  const requests = run.requests();
  assert.ok(requests.filter(request => request.kind === "suggestion").every(request => request.tools.length === 0));
  assert.ok(!JSON.stringify(run.entries(id)).includes("STALE_SUGGESTION"));
  pane.send("/exit");
  await pane.waitFor(/Terminal restored, exit 0/);
});

test("/copy sends only the latest completed reply to the clipboard and follows session changes", { skip: !hasTmux }, async t => {
  const run = scripted(t, { WAYLAND_DISPLAY: "test" });
  const clipboard = join(run.home, "clipboard");
  writeFileSync(join(run.home, "wl-copy"), '#!/bin/sh\ncat > "$HOME/clipboard"\n', { mode: 0o700 });
  const pane = run.start("copy", ["--model", deepseek, "--no-suggestions"]);
  await pane.waitFor(/Ready/);
  run.release("first");
  pane.send("FIRST");
  await pane.waitFor(/REPLY-ONE[\s\S]*Ready/);
  const id = sessionId(await pane.status(/Session: [1-9][0-9]*/));
  pane.send("/copy");
  await pane.waitFor(/Sent the last reply to the clipboard/);
  assert.equal(readFileSync(clipboard, "utf8"), "## Stream head 中文\n\n**REPLY-ONE**\n\n```ts\nconst 结果 = 7;\n```");
  run.release("thinking");
  pane.send("THINK");
  await pane.waitFor(/Final only[\s\S]*Ready/);
  pane.send("/new");
  await pane.waitFor(/Ready/);
  pane.send("/copy");
  await pane.waitFor(/No reply to copy/);
  rmSync(clipboard);
  pane.send("/resume " + id);
  await pane.waitFor(/Resume a session/);
  pane.keys("Enter");
  await pane.waitFor(/Final only[\s\S]*Ready/);
  pane.send("/copy");
  await pane.waitFor(/Sent the last reply to the clipboard/);
  assert.equal(readFileSync(clipboard, "utf8"), "**Final only**");
  rmSync(join(run.home, "wl-copy"));
  pane.send("/copy");
  await pane.waitFor(/Could not copy the reply[\s\S]*Ready/);
  assert.equal(run.requests().length, 2);
});

test("Full Access runs host Bash with network access and a later launch returns read only", { skip: !hasTmux }, async t => {
  const server = createServer((_request, response) => response.end("check-ok"));
  server.listen(0, "127.0.0.1");
  t.after(() => server.close());
  await once(server, "listening");
  const address = server.address();
  assert.ok(address && typeof address !== "string");
  const run = scripted(t, { RILL_TEST_PORT: String(address.port) });
  writeFileSync(join(run.workspace, "sample.txt"), "blue\n");
  writeFileSync(join(run.workspace, "check.mjs"), `import { existsSync, writeFileSync } from 'node:fs';
import { get } from 'node:http';
if (!existsSync('/etc/passwd') || !existsSync('/proc/self')) process.exit(1);
get('http://127.0.0.1:${address.port}', async response => {
  let result = '';
  for await (const chunk of response) result += chunk;
  writeFileSync('result.txt', result);
  console.log(result);
});
`);
  const pane = run.start("all", ["--model", deepseek, "--allow-all", "--no-suggestions"]);
  await pane.status(/Full Access/);
  pane.send("EDIT CHECK");
  await pane.waitFor(/Tool bash · Succeeded [\s\S]*check-ok[\s\S]*Ready/);
  assert.equal(readFileSync(join(run.workspace, "sample.txt"), "utf8"), "green\n");
  assert.equal(readFileSync(join(run.workspace, "result.txt"), "utf8"), "check-ok");
  assert.equal(existsSync(join(run.home, "result.txt")), false);
  const id = sessionId(await pane.status(/Session: [1-9][0-9]*/));
  pane.send("/exit");
  await pane.waitFor(/Terminal restored, exit 0/);
  const resumed = run.start("restricted", ["--session", id, "--no-suggestions"]);
  const status = await resumed.status(/Tools: echo, read/);
  assert.match(status, /Read-only/);
  assert.doesNotMatch(status, /Full Access|Tools: echo, read, write/);
});

test("chat edits a file and runs an authorized check, then a launch without grants refuses both", { skip: !hasTmux }, async t => {
  const run = scripted(t);
  writeFileSync(join(run.workspace, "sample.txt"), "blue\n");
  writeFileSync(join(run.workspace, "check.mjs"), `import { readFileSync } from 'node:fs';
if (readFileSync(new URL('./sample.txt', import.meta.url), 'utf8').trim() !== 'green') process.exit(1);
console.log('check-ok');
`);
  const pane = run.start("work", [
    "--model", deepseek, "--allow-write", "--allow-bash", "node check.mjs", "--no-suggestions",
  ]);
  await pane.waitFor(/Write enabled|Write\+Bash/);
  await pane.status(/Tools: echo, read, write, edit, bash/);
  pane.send("EDIT CHECK");
  // The final text can stream before the harness saves the turn and publishes its session ID.
  await pane.waitFor(/Tool edit · Succeeded[\s\S]*Tool bash · Succeeded \(exit 0\)[\s\S]*Edited and checked: check-ok[\s\S]*Ready/);
  const id = sessionId(await pane.status(/Session: [1-9][0-9]*/));
  assert.equal(readFileSync(join(run.workspace, "sample.txt"), "utf8"), "green\n");
  const independent = spawnSync("node", ["check.mjs"], { cwd: run.workspace, encoding: "utf8" });
  assert.equal(independent.status, 0, independent.stderr);
  assert.equal(independent.stdout.trim(), "check-ok");
  const entries = run.entries(id);
  const toolResults = entries.flatMap(entry => entry.message?.role === "toolResult" ? [entry.message] : []);
  assert.deepEqual(toolResults.map(message => [message.toolName, message.isError]), [["edit", false], ["bash", false]]);
  assert.match(JSON.stringify(toolResults), /check-ok/);
  const turnRequest = run.requests().find(request => request.kind === "turn");
  assert.equal(turnRequest.tools.join(), "echo,read,write,edit,bash,delegate");
  pane.send("/exit");
  await pane.waitFor(/Terminal restored, exit 0/);

  const beforeResume = run.requests().length;
  const resumed = run.start("no-grants", ["--session", id, "--no-suggestions"]);
  const readOnly = await resumed.status(/Session: /);
  assert.match(readOnly, /Read-only/);
  assert.match(readOnly, /Tools: echo, read/);
  assert.doesNotMatch(readOnly, /Write enabled|Bash allowed/);
  assert.match(readOnly, /Tool edit · Succeeded[\s\S]*Tool bash · Succeeded \(exit 0\)/);
  resumed.send("WRITE FILE");
  await resumed.waitFor(/Tool write · Denied[\s\S]*A tool failed or its result is unknown[\s\S]*Ready/);
  assert.equal(readFileSync(join(run.workspace, "sample.txt"), "utf8"), "green\n");
  resumed.send("DENIED BASH");
  await resumed.waitFor(/Tool bash · Denied[\s\S]*Ready/);
  assert.equal(readFileSync(join(run.workspace, "sample.txt"), "utf8"), "green\n");
  const resumedRequests = run.requests().slice(beforeResume);
  assert.ok(resumedRequests.length >= 2);
  for (const request of resumedRequests) assert.equal(request.tools.join(), "echo,read,delegate");
  resumed.send("/exit");
  await resumed.waitFor(/Terminal restored, exit 0/);
});

test("chat shows failed checks and denied commands, and a provider failure after a write does not replay it", { skip: !hasTmux }, async t => {
  const run = scripted(t);
  writeFileSync(join(run.workspace, "sample.txt"), "start\n");
  const pane = run.start("outcomes", [
    "--model", deepseek, "--allow-write", "--allow-bash", "exit 7", "--no-suggestions",
  ]);
  await pane.waitFor(/Write enabled|Write\+Bash/);
  pane.send("BAD BASH");
  await pane.waitFor(/Tool bash · Failed \(exit 7\)[\s\S]*A tool failed or its result is unknown[\s\S]*Ready/);
  pane.send("DENIED BASH");
  await pane.waitFor(/Tool bash · Denied[\s\S]*A tool failed or its result is unknown[\s\S]*Ready/);
  pane.send("WRITE FILE");
  await pane.waitFor(/Tool write · Succeeded[\s\S]*Tool finished[\s\S]*Ready/);
  assert.equal(readFileSync(join(run.workspace, "sample.txt"), "utf8"), "written by chat\n");
  const before = run.requests().length;
  pane.send("PROVIDER ERROR");
  const providerFailure = await pane.waitFor(/Model request failed\.[\s\S]*Ready/);
  assert.doesNotMatch(providerFailure, /private provider response|sample-ds/);
  assert.equal(run.requests().length, before + 1);
  assert.equal(readFileSync(join(run.workspace, "sample.txt"), "utf8"), "written by chat\n");

  pane.send("CANCEL AFTER WRITE");
  await pane.waitFor(/Waiting in CANCEL AFTER WRITE/);
  pane.keys("Escape");
  const cancelled = await pane.waitFor(/Turn cancelled\.[\s\S]*Ready/);
  assert.equal(readFileSync(join(run.workspace, "sample.txt"), "utf8"), "written by chat\n");
  const turns = run.requests().filter(request => request.kind === "turn");
  const writeRequests = turns.filter(request => userText(request) === "WRITE FILE" && request.messages.at(-1)?.role === "user");
  assert.equal(writeRequests.length, 1);
  assert.ok(!JSON.stringify(cancelled).includes("must-not-write"));
  pane.send("/exit");
  await pane.waitFor(/Terminal restored, exit 0/);
});
