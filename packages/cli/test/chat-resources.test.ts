import assert from "node:assert/strict";
import { identity } from "../../midi/identity.ts";
import { delegationInstructions } from "../../agent/src/system-prompt.ts";
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { test, type TestContext } from "node:test";
import { setTimeout } from "node:timers/promises";
import { deepseek, hasTmux, sessionId, terminal } from "./chat-pty.ts";

function addSkill(dir: string, spec: { name: string; description: string; body: string; files?: Record<string, string> }) {
  mkdirSync(dir, { recursive: true });
  writeFileSync(join(dir, "SKILL.md"),
    `---\nname: ${JSON.stringify(spec.name)}\ndescription: ${JSON.stringify(spec.description)}\n---\n\n${spec.body}\n`);
  for (const [relative, content] of Object.entries(spec.files ?? {})) {
    const file = join(dir, relative);
    mkdirSync(dirname(file), { recursive: true });
    writeFileSync(file, content);
  }
}

function scripted(t: TestContext, extraEnv: NodeJS.ProcessEnv = {}) {
  const run = terminal(t, {
    NODE_OPTIONS: "--import=" + new URL("./resources-fetch.ts", import.meta.url).href,
    DEEPSEEK_API_KEY: "sample-ds", OPENCODE_GO_API_KEY: "sample-go", ...extraEnv,
  });
  const requestFile = join(run.home, "resource-requests");
  return {
    ...run,
    requests() {
      if (!existsSync(requestFile)) return [];
      return readFileSync(requestFile, "utf8").split("\n").filter(Boolean).flatMap(line => {
        try { return [JSON.parse(line)]; } catch { return []; }
      });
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
      // Wait while the terminal redraw or log append settles.
    }
    await setTimeout(30);
  }
  assert.fail(message);
}

function waitForRequests(run: ReturnType<typeof scripted>, predicate: (list: any[]) => boolean, timeout = 8000) {
  return waitUntil(() => {
    const list = run.requests();
    return predicate(list) ? list : undefined;
  }, "Waiting for provider requests", timeout) as Promise<any[]>;
}

function setupWorkspace(run: ReturnType<typeof scripted>) {
  writeFileSync(join(run.workspace, "AGENTS.md"), "RULE_ALPHA\n");
  addSkill(join(run.workspace, ".agents", "skills", "alpha"), {
    name: "alpha", description: "Alpha project procedure", body: "BODY_ALPHA",
  });
  addSkill(join(run.workspace, ".agents", "skills", "beta"), {
    name: "beta", description: "Beta project procedure", body: "BODY_BETA",
  });
  addSkill(join(run.home, ".agents", "skills", "user-skill"), {
    name: "user-skill", description: "User procedure", body: "BODY_USER",
  });
}

test("both clients send the current Rill identity and ordered instructions to the model", { skip: !hasTmux }, async t => {
  const run = scripted(t, { RILL_SYSTEM_PROMPT: "Use concise answers." });
  writeFileSync(join(run.workspace, "AGENTS.md"), "RULE_SYNTHETIC\n");
  addSkill(join(run.workspace, ".agents", "skills", "calendar"), {
    name: "calendar", description: "Guide to calendar events", body: "BODY_CALENDAR",
  });
  const args = ["--model", deepseek, "--trust-project", "--skill", "calendar"];
  const headless = run.model(run.workspace, "--workspace", run.workspace, ...args, "PLAIN");
  assert.equal(headless.status, 0, headless.stderr);
  const pane = run.start("same-prompt", ["--model", deepseek, "--trust-project", "--no-suggestions"]);
  await pane.waitFor(/Ready/);
  pane.send("/skill calendar");
  await pane.waitFor(/Skill "calendar" selected/);
  pane.send("PLAIN");
  await pane.waitFor(/ACK PLAIN[\s\S]*Ready/);
  const [model, chat] = run.requests();
  assert.equal(chat.system.split(identity).length, 2);
  assert.equal(chat.system, model.system + "\n\n" + delegationInstructions);
  assert.match(chat.system, /^You are Rill[\s\S]*Use concise answers\.[\s\S]*authorized workspace[^]*read-only this turn[^]*RULE_SYNTHETIC[\s\S]*<available_skills>[\s\S]*<selected_skill[^>]*>[\s\S]*BODY_CALENDAR/);
  assert.deepEqual(chat.tools.map((tool: any) => tool.name), ["echo", "read", "skill", "delegate"]);
  pane.send("/exit");
  await pane.waitFor(/Terminal restored, exit 0/);
});

test("headless model sends a Rill identity without optional instructions or resources", t => {
  const run = scripted(t);
  const result = run.model(run.otherCwd, "--model", deepseek, "PLAIN");
  assert.equal(result.status, 0, result.stderr);
  const [request] = run.requests();
  assert.match(request.system, /^You are Rill, an independent personal AI assistant\./);
  assert.doesNotMatch(request.system, /Additional instructions:|authorized workspace|<project_instructions|<available_skills>/);
  assert.deepEqual(request.tools.map((tool: any) => tool.name), ["echo"]);
});

test("chat shows instructions and Skill sources, selects manually, refreshes edits and switches sessions", { skip: !hasTmux }, async t => {
  const run = scripted(t);
  setupWorkspace(run);
  const pane = run.start("res-skills", ["--model", deepseek, "--trust-project", "--no-suggestions"]);
  const start = await pane.status(/Project instructions: AGENTS\.md loaded \(11 B\)[\s\S]*?Skills: 3/);
  assert.match(start, /Skills: 3/);

  const initialId = sessionId(start);
  pane.keys("C-c");
  await pane.waitFor(/Ctrl\+C cancels a running turn\. Use \/exit to leave chat\./);
  assert.equal(sessionId(pane.screen()), initialId);
  assert.match(pane.screen(), /Ready/);

  pane.send("/skills");
  const listed = await pane.waitFor(/Skills \(3\):[\s\S]*?user-skill \[user\]/, { scrollback: true });
  assert.match(listed, /alpha \[project\].*\/\.agents\/skills\/alpha\/SKILL\.md/);
  assert.match(listed, /beta \[project\]/);
  assert.match(listed, /user-skill \[user\].*\/\.agents\/skills\/user-skill\/SKILL\.md/);
  assert.match(listed, /Alpha project procedure/);
  assert.match(listed, /Project instructions: AGENTS\.md loaded \(11 B\) · ~\/knowledge\/AGENTS\.md/);
  assert.doesNotMatch(listed, /BODY_ALPHA|BODY_BETA|BODY_USER/);

  pane.send("PLAIN");
  await pane.waitFor(/ACK PLAIN/);
  await pane.waitFor(/Ready/);
  let logged = await waitForRequests(run, list => list.length >= 1);
  assert.equal(logged.length, 1);
  assert.equal(logged[0].kind, "turn");
  assert.deepEqual(logged[0].tools.map((tool: any) => tool.name), ["echo", "read", "skill", "delegate"]);
  assert.match(logged[0].system, /RULE_ALPHA/);
  assert.match(logged[0].system, /<name>alpha<\/name>[\s\S]*<name>beta<\/name>[\s\S]*<name>user-skill<\/name>/);
  assert.doesNotMatch(logged[0].system, /BODY_ALPHA|BODY_BETA|BODY_USER/);
  assert.doesNotMatch(pane.screen(), /Tool skill/);
  const firstId = sessionId(await pane.status(/Session: [1-9][0-9]*/));
  assert.equal(firstId, initialId);

  writeFileSync(join(run.workspace, "AGENTS.md"), "RULE_BETA_UPDATED\n");
  addSkill(join(run.workspace, ".agents", "skills", "gamma"), {
    name: "gamma", description: "Gamma project procedure", body: "BODY_GAMMA",
  });
  pane.send("/skills");
  const refreshed = await pane.waitFor(/Skills \(4\):[\s\S]*?gamma \[project\]/, { scrollback: true });
  assert.match(refreshed, /Project instructions: AGENTS\.md loaded \(18 B\)/);

  pane.send("/skill beta");
  await pane.waitFor(/Skill "beta" selected \(project\)/);
  await pane.status(/Selected Skill: beta/);
  pane.send("MANUAL");
  await pane.waitFor(/ACK MANUAL/);
  await pane.waitFor(/Ready/);
  logged = run.requests();
  assert.equal(logged.length, 2);
  const manualTurn = logged[1];
  assert.match(manualTurn.system, /RULE_BETA_UPDATED/);
  assert.match(manualTurn.system, /BODY_BETA/);
  assert.doesNotMatch(manualTurn.system, /BODY_ALPHA|BODY_GAMMA|BODY_USER/);
  assert.match(manualTurn.system, /<name>alpha<\/name>[\s\S]*<name>beta<\/name>[\s\S]*<name>gamma<\/name>/);
  assert.equal((manualTurn.system.match(/BODY_BETA/g) ?? []).length, 1);
  assert.doesNotMatch(JSON.stringify(run.entries(firstId)), /RULE_ALPHA|RULE_BETA_UPDATED|BODY_BETA/);

  pane.send("/skill missing");
  await pane.waitFor(/Skill "missing" is not available/);
  pane.send("/skill alpha");
  await pane.waitFor(/Skill "alpha" selected/);
  pane.send("/skill beta");
  await pane.waitFor(/Replaced "alpha"/);

  rmSync(join(run.workspace, ".agents", "skills", "beta"), { recursive: true, force: true });
  pane.send("AFTER DELETE");
  await pane.waitFor(/The selected Skill is unavailable/);
  await pane.waitFor(/Ready/);
  pane.keys("C-u");
  await waitUntil(() => /› Ask Rill anything/.test(pane.screen()) ? true : undefined, "Draft restored after rejection cleared");

  pane.send("/skill alpha");
  await pane.status(/Selected Skill: alpha/);
  pane.send("/new");
  await pane.status(/Session: new/);
  await pane.status(/Skills: 3/);
  pane.send("PLAIN 2");
  await pane.waitFor(/ACK PLAIN 2/);
  await pane.waitFor(/Ready/);
  const secondId = sessionId(await pane.status(/Session: [1-9][0-9]*/));
  assert.ok(secondId && secondId !== firstId);
  logged = run.requests();
  assert.equal(logged.length, 3);
  assert.match(logged[2].system, /RULE_BETA_UPDATED/);
  assert.doesNotMatch(logged[2].system, /RULE_ALPHA|BODY_ALPHA|BODY_BETA|BODY_GAMMA/);

  pane.send("/resume");
  await pane.waitFor(/Resume a session/);
  pane.keys("Down", "Enter");
  await pane.status(new RegExp(`Session: ${firstId}`));
  await pane.status(/Project instructions: AGENTS\.md loaded \(18 B\)[\s\S]*?Skills: 3/);
  pane.send("RESUMED");
  await pane.waitFor(/ACK RESUMED/);
  await pane.waitFor(/Ready/);
  logged = run.requests();
  assert.equal(logged.length, 4);
  assert.match(logged[3].system, /RULE_BETA_UPDATED/);
  assert.doesNotMatch(logged[3].system, /RULE_ALPHA|BODY_/);
  const history = JSON.stringify(logged[3].messages.filter((message: { role: string }) => message.role !== "system"));
  assert.match(history, /MANUAL/);
  assert.doesNotMatch(history, /RULE_ALPHA|RULE_BETA_UPDATED/);

  pane.send("/exit");
  await pane.waitFor(/Terminal restored, exit 0/);
});

test("chat auto-selects a Skill, replays its loaded detail and loads no body on plain turns", { skip: !hasTmux }, async t => {
  const run = scripted(t);
  setupWorkspace(run);
  const pane = run.start("res-auto", ["--model", deepseek, "--trust-project", "--no-suggestions"]);
  await pane.status(/Project instructions: AGENTS\.md loaded \(11 B\)[\s\S]*?Skills: 3/);
  pane.send("AUTO");
  await pane.waitFor(/AUTO_DONE HAS_BODY/);
  await pane.waitFor(/Tool skill · Succeeded · alpha \(project\)/);
  await pane.waitFor(/Ready/);
  let logged = await waitForRequests(run, list => list.length >= 2);
  assert.equal(logged.length, 2);
  assert.doesNotMatch(logged[0].system, /BODY_ALPHA|BODY_BETA/);
  assert.doesNotMatch(logged[1].system, /BODY_ALPHA|BODY_BETA/);
  assert.match(JSON.stringify(logged[1].messages), /BODY_ALPHA/);
  assert.doesNotMatch(JSON.stringify(logged), /BODY_BETA/);
  const id = sessionId(await pane.status(/Session: [1-9][0-9]*/));
  assert.ok(id);
  const entries = run.entries(id);
  const toolResults = entries.flatMap(entry => entry.type === "message" && entry.message.role === "toolResult"
    ? [entry.message] : []);
  assert.deepEqual(toolResults.map(message => [message.toolName, message.details]), [["skill", { skill: "alpha", source: "project" }]]);
  pane.send("/exit");
  await pane.waitFor(/Terminal restored, exit 0/);

  const resumed = run.start("res-auto-resume", ["--session", id, "--trust-project", "--no-suggestions"]);
  await resumed.waitFor(/Tool skill · Succeeded · alpha \(project\)/, { scrollback: true });
  const restored = await resumed.status(new RegExp(`Session: ${id}`));
  assert.match(restored, /Project instructions: AGENTS\.md loaded \(11 B\)[\s\S]*?Skills: 3/);
  assert.equal(run.requests().length, 2);
  resumed.send("PLAIN");
  await resumed.waitFor(/ACK PLAIN/);
  await resumed.waitFor(/Ready/);
  logged = await waitForRequests(run, list => list.length >= 3);
  assert.equal(logged.length, 3);
  assert.doesNotMatch(logged[2].system, /BODY_ALPHA|BODY_BETA/);
  assert.match(logged[2].system, /<name>alpha<\/name>/);
  assert.doesNotMatch(JSON.stringify(logged[2].messages), /BODY_ALPHA/);
  assert.match(JSON.stringify(logged[2].messages), /earlier turn/i);
  assert.equal(run.turns(id).at(-1)?.toolCalls, 0);
  resumed.send("/exit");
  await resumed.waitFor(/Terminal restored, exit 0/);
});

test("chat notices when project instructions are untrusted and does not offer project Skills", { skip: !hasTmux }, async t => {
  const run = scripted(t);
  writeFileSync(join(run.workspace, "AGENTS.md"), "RULE_ALPHA\n");
  addSkill(join(run.workspace, ".agents", "skills", "alpha"), {
    name: "alpha", description: "Alpha project procedure", body: "BODY_ALPHA",
  });
  const pane = run.start("res-untrusted", ["--model", deepseek, "--no-suggestions"]);
  await pane.status(/Project instructions: AGENTS\.md not loaded \(use --trust-project\)[\s\S]*?Skills: 0/);
  pane.send("/skills");
  const listed = await pane.waitFor(/Project skills are not loaded\. Start with --trust-project to allow them\./,
    { scrollback: true });
  assert.match(listed, /Skills: none found/);
  assert.match(listed, /not loaded \(use --trust-project\)/);
  pane.send("/skill alpha");
  await pane.waitFor(/Skill "alpha" is not available/);
  pane.send("PLAIN");
  await pane.waitFor(/ACK PLAIN/);
  await pane.waitFor(/Ready/);
  const logged = await waitForRequests(run, list => list.length >= 1);
  assert.deepEqual(logged[0].tools.map((tool: any) => tool.name), ["echo", "read", "delegate"]);
  assert.doesNotMatch(logged[0].system, /RULE_ALPHA|alpha|BODY_ALPHA/);
  pane.send("/exit");
  await pane.waitFor(/Terminal restored, exit 0/);
});

test("chat cancels a manually selected Skill turn without keeping the Skill or permissions", { skip: !hasTmux }, async t => {
  const run = scripted(t);
  writeFileSync(join(run.workspace, "AGENTS.md"), "RULE_ALPHA\n");
  addSkill(join(run.workspace, ".agents", "skills", "alpha"), {
    name: "alpha", description: "Alpha procedure", body: "BODY_ALPHA",
  });
  const pane = run.start("res-cancel", ["--model", deepseek, "--trust-project", "--no-suggestions"]);
  await pane.status(/Project instructions: AGENTS\.md loaded \(11 B\)[\s\S]*?Skills: 1/);
  pane.send("/skill alpha");
  await pane.status(/Selected Skill: alpha/);
  pane.send("CANCEL");
  await pane.waitFor(/CANCELLED_PARTIAL/);
  pane.keys("C-c");
  await pane.waitFor(/Turn cancelled\.[\s\S]*Ready/);
  const logged = await waitForRequests(run, list => list.length >= 1);
  assert.match(logged[0].system, /RULE_ALPHA[\s\S]*BODY_ALPHA/);
  const id = sessionId(await pane.status(/Session: [1-9][0-9]*/));
  assert.ok(id);
  const saved = run.entries(id);
  assert.ok(run.turns(id).some(turn => turn.reason === "aborted"));
  assert.doesNotMatch(JSON.stringify(saved), /RULE_ALPHA|BODY_ALPHA/);
  pane.send("PLAIN");
  await pane.waitFor(/ACK PLAIN/);
  await pane.waitFor(/Ready/);
  const after = await waitForRequests(run, list => list.length >= 2);
  assert.match(after[1].system, /RULE_ALPHA/);
  assert.doesNotMatch(after[1].system, /BODY_ALPHA/);
  pane.send("/exit");
  await pane.waitFor(/Terminal restored, exit 0/);
});

test("chat compaction keeps current instructions and selected Skill body in the prompt source only", { skip: !hasTmux }, async t => {
  const run = scripted(t, { RILL_CONTEXT_WINDOW: "3450" });
  writeFileSync(join(run.workspace, "AGENTS.md"), "RULE_ALPHA\n");
  addSkill(join(run.workspace, ".agents", "skills", "alpha"), {
    name: "alpha", description: "Alpha procedure", body: "BODY_ALPHA",
  });
  const pane = run.start("res-compact", ["--model", deepseek, "--trust-project", "--no-suggestions"]);
  await pane.status(/Project instructions: AGENTS\.md loaded \(11 B\)[\s\S]*?Skills: 1/);
  pane.send("FILL " + "a".repeat(1600));
  await pane.waitFor(/ACK_FILL/);
  await pane.waitFor(/Ready/);
  const id = sessionId(await pane.status(/Session: [1-9][0-9]*/));
  assert.ok(id);
  pane.send("/skill alpha");
  await pane.status(/Selected Skill: alpha/);
  pane.send("FILL " + "b".repeat(1600));
  await pane.waitFor(/Compacted earlier turns/, { timeout: 8000, scrollback: true });
  await pane.waitFor(/ACK_FILL[\s\S]*Ready/);
  const logged = await waitForRequests(run, list => list.some(request => request.kind === "summary"));
  const summary = logged.find(request => request.kind === "summary");
  const lastTurn = logged.at(-1);
  assert.equal(lastTurn.kind, "turn");
  assert.match(lastTurn.system, /RULE_ALPHA/);
  assert.match(lastTurn.system, /BODY_ALPHA/);
  assert.match(lastTurn.system, /<available_skills>/);
  const nonSystem = lastTurn.messages.filter((message: { role: string }) => message.role !== "system");
  assert.match(JSON.stringify(nonSystem), /SUMMARY_MARKER/);
  assert.doesNotMatch(JSON.stringify(nonSystem), /RULE_ALPHA|BODY_ALPHA/);
  assert.doesNotMatch(JSON.stringify(summary.messages), /RULE_ALPHA|BODY_ALPHA|You are Rill/);
  const saved = run.entries(id);
  assert.ok(saved.some(entry => entry.type === "compaction"));
  assert.doesNotMatch(JSON.stringify(saved), /RULE_ALPHA|BODY_ALPHA/);
  pane.send("/exit");
  await pane.waitFor(/Terminal restored, exit 0/);
});

test("chat shows the context budget when a long selected Skill does not fit", { skip: !hasTmux }, async t => {
  const run = scripted(t, { RILL_CONTEXT_WINDOW: "2400" });
  writeFileSync(join(run.workspace, "AGENTS.md"), "RULE_ALPHA\n");
  addSkill(join(run.workspace, ".agents", "skills", "long-skill"), {
    name: "long-skill", description: "Long procedure", body: "L".repeat(20 * 1024),
  });
  const pane = run.start("res-budget", ["--model", deepseek, "--trust-project", "--no-suggestions"]);
  await pane.status(/Project instructions: AGENTS\.md loaded[\s\S]*?Skills: 1/);
  pane.send("/skill long-skill");
  await pane.status(/Selected Skill: long-skill/);
  await pane.waitFor(/Context 0% left/);
  pane.send("hi");
  await pane.waitFor(/Context exceeds the input budget[\s\S]*Ready[\s\S]*› hi/);
  const count = run.requests().length;
  assert.equal(count, 0);
  pane.keys("C-u");
  pane.send("/new");
  await pane.status(/Session: new/);
  await pane.waitFor(/Context [1-9]\d*% left/);
  pane.send("PLAIN");
  await pane.waitFor(/ACK PLAIN/);
  await pane.waitFor(/Ready/);
  const logged = await waitForRequests(run, list => list.length >= 1);
  assert.doesNotMatch(logged[0].system, /LLLLLLLLLLLLLLLL/);
  assert.match(logged[0].system, /<name>long-skill<\/name>/);
  pane.send("/exit");
  await pane.waitFor(/Terminal restored, exit 0/);
});
