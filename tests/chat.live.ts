// Run explicitly with an OpenCode Go key. npm test uses only scripted providers.
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { existsSync, readFileSync, unlinkSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { hasTmux, opencode, sessionId, terminal } from "./chat-pty.ts";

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

  const pane = run.start("live", ["--model", opencode], run.otherCwd, trace("start.trace"));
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

  const resumed = run.start("resume", ["--session", id], run.home, trace("resume.trace"));
  await resumed.waitFor(/Model: opencode-go\/deepseek-v4.1-flash/);
  resumed.send("From the saved conversation, give the exact deployment code and team name again, in that order. Do not read any files.");
  await resumed.waitFor(/in that order\.[\s\S]*MAPLE-2046[\s\S]*北岸组[\s\S]*Ready/, wait);
  resumed.keys("C-c");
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
