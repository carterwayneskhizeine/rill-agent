// Run explicitly with an OpenCode Go key. npm test uses only scripted providers.
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { existsSync, readFileSync, unlinkSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { setTimeout } from "node:timers/promises";
import { hasTmux, opencode, sessionId, terminal } from "./chat-pty.ts";

async function waitUntil<T>(check: () => T | undefined, message: string, timeout = 60_000) {
  const deadline = Date.now() + timeout;
  while (Date.now() < deadline) {
    try {
      const value = check();
      if (value) return value;
    } catch {
      // The session file can be mid-append while the terminal redraws.
    }
    await setTimeout(100);
  }
  assert.fail(message);
}

function textOf(content: string | readonly { type: string; text?: string }[]) {
  if (typeof content === "string") return content;
  return content.flatMap(part => part.type === "text" ? [part.text ?? ""] : []).join("");
}

function turnEntries(run: ReturnType<typeof terminal>, id: string) {
  return run.entries(id).flatMap(entry => entry.customType === "rill.turn" ? [entry.data] : []);
}

test("OpenCode Go chat reads synthetic notes and recalls their values across a restart", { timeout: 180_000 }, async t => {
  const key = process.env.OPENCODE_GO_API_KEY;
  assert.ok(key?.trim(), "Set OPENCODE_GO_API_KEY for this live test.");
  assert.ok(hasTmux, "Install tmux for the live terminal test.");
  const run = terminal(t, { OPENCODE_GO_API_KEY: key });
  const release = join(run.workspace, "release.md");
  const team = join(run.workspace, "team.md");
  writeFileSync(release, "# Synthetic release\n\nDeployment code: MAPLE-2046\n");
  writeFileSync(team, "# Synthetic project team\n\nTeam name: 北岸组\n");
  const tracer = spawnSync("strace", ["-V"]).status === 0;
  const trace = (name: string) => tracer ? ["strace", "-f", "-e", "trace=%file,execve", "-o", join(run.home, name)] : [];
  const wait = { timeout: 45_000 };
  const start = performance.now();

  const pane = run.start("live", ["--model", opencode, "--no-suggestions"], run.otherCwd, trace("start.trace"));
  await pane.waitFor(/Tools: echo, read/);
  pane.send("请用 read 读取 release.md 并只回答里面的部署代码。请不要猜。");
  const first = await pane.waitFor(/MAPLE-2046[\s\S]*Ready[\s\S]*Turn tokens: [1-9]\d*/, wait);
  assert.match(first, /Tool read · Succeeded/);
  const id = sessionId(first);

  pane.send("Use read to open team.md. Reply with a Markdown heading containing the exact team name and a fenced code block with the deployment code from our earlier answer.");
  await pane.waitFor(/北岸组[\s\S]*MAPLE-2046[\s\S]*Ready/, wait);
  unlinkSync(release);
  unlinkSync(team);

  pane.type("What two exact values did we verify?");
  pane.keys("C-j");
  pane.paste("只回答原文中的组名与部署代码，不要重新读文件。");
  pane.keys("Enter");
  await pane.waitFor(/不要重新读文件[^\n]*\n[^]*?北岸组[^]*?MAPLE-2046[^]*?Ready/, wait);
  pane.resize(68, 21);
  await pane.waitFor(/Tools: echo, read.*Turn tokens:/);
  pane.send("/exit");
  await pane.waitFor(/Terminal restored, exit 0/);

  const resumed = run.start("resume", ["--session", id, "--no-suggestions"], run.home, trace("resume.trace"));
  await resumed.waitFor(/Model: opencode-go\/deepseek-v4.1-flash/);
  resumed.send("From the saved conversation, give the exact deployment code and team name again, in that order. Do not read any files.");
  await resumed.waitFor(/in that order\.[\s\S]*MAPLE-2046[\s\S]*北岸组[\s\S]*Ready/, wait);
  resumed.send("/exit");
  await resumed.waitFor(/Terminal restored, exit 0/);

  const entries = run.entries(id);
  const turns = entries.filter(entry => entry.customType === "rill.turn");
  assert.deepEqual(turns.map(entry => entry.data.reason), ["stop", "stop", "stop", "stop"]);
  const messages = entries.flatMap(entry => entry.type === "message" ? [entry.message] : []);
  const model = messages.filter(message => message.role === "assistant");
  const tools = messages.filter(message => message.role === "toolResult");
  assert.ok(model.every(message => message.provider === "opencode-go" && message.model === "deepseek-v4.1-flash"));
  assert.deepEqual(tools.map(tool => [tool.toolName, tool.isError]), [["read", false], ["read", false]]);
  const calls = model.flatMap(message => message.content).filter(part => part.type === "toolCall");
  assert.deepEqual(calls.map(call => call.id), tools.map(tool => tool.toolCallId));
  assert.deepEqual(calls.map(call => call.arguments.path), ["release.md", "team.md"]);
  assert.equal(run.sessionFiles().length, 1);
  assert.equal(existsSync(join(run.home, ".pi")), false);
  if (tracer) {
    for (const name of ["start.trace", "resume.trace"]) {
      assert.doesNotMatch(readFileSync(join(run.home, name), "utf8"), /\/\.pi(?:\/|")|\/bin\/pi"/);
    }
  }
  t.diagnostic(JSON.stringify({
    model: opencode, turns: turns.length, modelCalls: model.length, reads: tools.length,
    tokens: turns.map(entry => entry.data.usage.total), tracedProcesses: tracer ? 2 : 0,
    elapsedMs: Math.round(performance.now() - start),
  }));
});

test("OpenCode Go chat suggests a next message, edits and checks a file, and refuses grants after restart", { timeout: 240_000 }, async t => {
  const key = process.env.OPENCODE_GO_API_KEY;
  assert.ok(key?.trim(), "Set OPENCODE_GO_API_KEY for this live test.");
  assert.ok(hasTmux, "Install tmux for the live terminal test.");
  const run = terminal(t, { OPENCODE_GO_API_KEY: key });
  const sample = join(run.workspace, "sample.txt");
  const checkFile = join(run.workspace, "check.mjs");
  writeFileSync(sample, "color=blue\n");
  writeFileSync(checkFile, `import { readFileSync } from 'node:fs';
if (readFileSync(new URL('./sample.txt', import.meta.url), 'utf8').trim() !== 'color=green') process.exit(1);
console.log('check-ok');
`);
  const tracer = spawnSync("strace", ["-V"]).status === 0;
  const trace = (name: string) => tracer ? ["strace", "-f", "-e", "trace=%file,execve", "-o", join(run.home, name)] : [];
  const start = performance.now();
  const traceCount = tracer ? 2 : 0;

  const firstPrompt = "Use the edit tool to change color=blue to color=green in sample.txt. Then use the bash tool to run node check.mjs. Reply with only what the check printed.";
  const pane = run.start("live-work", [
    "--model", opencode, "--allow-write", "--allow-bash", "node check.mjs",
  ], run.otherCwd, trace("work.trace"));
  pane.resize(105, 60);
  await pane.waitFor(/Write enabled/);
  const started = await pane.waitFor(/Bash allowed \(node check\.mjs\)/);
  assert.match(started, /Tools: echo, read, write, edit, bash/);
  assert.match(started, /Model: opencode-go\/deepseek-v4\.1-flash/);
  assert.match(started, /Reasoning: default \(supports low, high, max\)/);
  assert.match(started, /Context window \d+% left · input budget \d+% left/);

  pane.send(firstPrompt);
  await pane.waitFor(/Tool edit · Succeeded[\s\S]*Tool bash · Succeeded \(exit 0\)[\s\S]*Ready/, {
    timeout: 60_000, scrollback: true,
  });
  assert.equal(readFileSync(sample, "utf8"), "color=green\n");
  const independent = spawnSync("node", ["check.mjs"], { cwd: run.workspace, encoding: "utf8" });
  assert.equal(independent.status, 0, independent.stderr);
  assert.equal(independent.stdout.trim(), "check-ok");

  const suggestionScreen = await pane.waitFor(
    /Suggested next message · Tab accept[\s\S]*?\n[^\n]*› (?!Send a message…)[^\n]+/, { timeout: 30_000 });
  const suggestionMatch = suggestionScreen.match(
    /Suggested next message · Tab accept[\s\S]*?\n[^\n]*› ([^\n]+)/);
  assert.ok(suggestionMatch, suggestionScreen);
  const suggestionText = suggestionMatch[1].trim();
  const id = sessionId(suggestionScreen);
  assert.equal(turnEntries(run, id).length, 1);

  pane.keys("Tab");
  await waitUntil(() => {
    const screen = pane.screen();
    return !/Suggested next message · Tab accept/.test(screen) &&
      screen.includes("› " + suggestionText.slice(0, 24)) ? true : undefined;
  }, "Tab fills the suggestion into the editor");
  pane.type(" edited");
  await waitUntil(() => /edited/.test(pane.screen()) ? true : undefined, "Suggestion text stays editable", 5000);
  assert.equal(turnEntries(run, id).length, 1);
  assert.ok(!run.entries(id).some(entry => entry.type === "message" && entry.message.role === "user" &&
    textOf(entry.message.content).includes(" edited")), "Edited suggestion is not sent");
  pane.keys("C-u");

  pane.send("/suggestions status");
  const statusScreen = await pane.waitFor(
    /Suggestions: on · requests 1 · tokens \d+ \(in \d+, out \d+\)[\s\S]*?last \d+ms/, { timeout: 10_000 });
  const stats = statusScreen.match(
    /Suggestions: on · requests 1 · tokens (\d+) \(in (\d+), out (\d+)\)[\s\S]*?last (\d+)ms/);
  assert.ok(stats, statusScreen);
  pane.send("/suggestions off");
  await pane.waitFor(/Suggestions: off/);

  const followUp = "Read sample.txt and reply with only its color in one lowercase word.";
  pane.send(followUp);
  await waitUntil(() => {
    const turns = turnEntries(run, id);
    return turns.length >= 2 && /Ready/.test(pane.screen()) ? turns : undefined;
  }, "Follow-up turn finishes", 60_000);
  await setTimeout(400);
  assert.doesNotMatch(pane.screen(), /Suggested next message · Tab accept/);
  const beforeExit = run.entries(id).flatMap(entry => entry.type === "message" ? [entry.message] : []);
  assert.match(textOf(beforeExit.filter(message => message.role === "assistant").at(-1).content).toLowerCase(), /green/);
  pane.send("/exit");
  await pane.waitFor(/Terminal restored, exit 0/);

  const entries = run.entries(id);
  const turns = turnEntries(run, id);
  const messages = entries.flatMap(entry => entry.type === "message" ? [entry.message] : []);
  const userTexts = messages.filter(message => message.role === "user").map(message => textOf(message.content));
  assert.deepEqual(userTexts, [firstPrompt, followUp]);
  const tools = messages.filter(message => message.role === "toolResult");
  const edit = tools.find(tool => tool.toolName === "edit");
  const bash = tools.find(tool => tool.toolName === "bash");
  assert.ok(edit && !edit.isError);
  assert.ok(bash && !bash.isError);
  assert.match(JSON.stringify(bash.content), /check-ok/);
  assert.equal(bash.details?.exitCode, 0);
  const mainCalls = turns.reduce((sum, turn) => sum + turn.modelCalls, 0);
  assert.equal(messages.filter(message => message.role === "assistant").length, mainCalls);
  assert.deepEqual(turns.map(turn => turn.reason), ["stop", "stop"]);
  assert.equal(readFileSync(sample, "utf8"), "color=green\n");
  const afterCheck = spawnSync("node", ["check.mjs"], { cwd: run.workspace, encoding: "utf8" });
  assert.equal(afterCheck.status, 0, afterCheck.stderr);
  assert.equal(afterCheck.stdout.trim(), "check-ok");

  const resumed = run.start("live-resume", ["--session", id, "--no-suggestions"], run.home, trace("resume.trace"));
  // Capture both saved tool blocks together even when the provider added extra reads.
  resumed.resize(105, 60);
  const restored = await resumed.waitFor(new RegExp(`Read-only[\\s\\S]*Session:\\s+${id}`), {
    timeout: 20_000, scrollback: true,
  });
  assert.match(restored, /Tools: echo, read/);
  assert.doesNotMatch(restored, /Write enabled|Bash allowed/);
  assert.match(restored, /Tool edit · Succeeded/);
  assert.match(restored, /Tool bash · Succeeded \(exit 0\)/);

  resumed.send("Use the write tool to create a file named denied.txt with the text denied. If that tool is not available, explain that.");
  await waitUntil(() => {
    const list = turnEntries(run, id);
    return list.length >= 3 && /Ready/.test(resumed.screen()) ? list : undefined;
  }, "Resumed write request finishes", 60_000);
  assert.equal(existsSync(join(run.workspace, "denied.txt")), false);

  resumed.send("Use the bash tool to run node check.mjs. If that tool is not available, explain that.");
  await waitUntil(() => {
    const list = turnEntries(run, id);
    return list.length >= 4 && /Ready/.test(resumed.screen()) ? list : undefined;
  }, "Resumed Bash request finishes", 60_000);
  assert.equal(readFileSync(sample, "utf8"), "color=green\n");
  resumed.send("/exit");
  await resumed.waitFor(/Terminal restored, exit 0/);

  const finalEntries = run.entries(id);
  const finalTurns = turnEntries(run, id);
  const finalTools = finalEntries.flatMap(entry => entry.type === "message" ? [entry.message] : [])
    .filter(message => message.role === "toolResult");
  for (const tool of finalTools.slice(tools.length)) {
    if (tool.toolName === "write" || tool.toolName === "bash") {
      assert.ok(tool.isError, "A resumed launch without grants refuses " + tool.toolName);
      assert.match(JSON.stringify(tool.content), /Denied\./);
    }
  }
  assert.equal(existsSync(join(run.home, ".pi")), false);
  assert.equal(run.sessionFiles().length, 1);
  if (tracer) {
    for (const name of ["work.trace", "resume.trace"]) {
      assert.doesNotMatch(readFileSync(join(run.home, name), "utf8"), /\/\.pi(?:\/|")|\/bin\/pi"/);
    }
  }
  t.diagnostic(JSON.stringify({
    model: opencode,
    suggestion: {
      text: suggestionText, requests: 1, tokens: Number(stats[1]),
      input: Number(stats[2]), output: Number(stats[3]), elapsedMs: Number(stats[4]),
    },
    turns: turns.map(turn => ({
      reason: turn.reason, modelCalls: turn.modelCalls, toolCalls: turn.toolCalls,
      usage: turn.usage, elapsedMs: turn.elapsedMs,
    })),
    resumedTurns: finalTurns.slice(turns.length).map(turn => ({
      reason: turn.reason, modelCalls: turn.modelCalls, toolCalls: turn.toolCalls,
      usage: turn.usage, elapsedMs: turn.elapsedMs,
    })),
    mainModelCalls: mainCalls,
    suggestionCalls: 1,
    tracedProcesses: traceCount,
    elapsedMs: Math.round(performance.now() - start),
  }));
});
