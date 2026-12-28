import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { homedir, tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";

const rill = fileURLToPath(new URL("../../../rill", import.meta.url));
const model = "opencode-go/deepseek-v4.1-flash";

function addSkill(dir: string, name: string, description: string, body: string, files: Record<string, string> = {}) {
  mkdirSync(dir, { recursive: true });
  writeFileSync(join(dir, "SKILL.md"),
    `---\nname: ${JSON.stringify(name)}\ndescription: ${JSON.stringify(description)}\n---\n\n${body}\n`);
  for (const [relative, content] of Object.entries(files)) {
    const file = join(dir, relative);
    mkdirSync(dirname(file), { recursive: true });
    writeFileSync(file, content);
  }
}

function parseReport(stderr: string) {
  const line = stderr.trim().split("\n").findLast(entry => entry.startsWith("{"));
  return line ? JSON.parse(line) : undefined;
}

function escapeRegExp(value: string) {
  return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

test("OpenCode Go live acceptance follows project rules, selects a Skill, edits a file, reloads rules and restores a session", {
  timeout: 300_000, skip: !process.env.OPENCODE_GO_API_KEY?.trim(),
}, async t => {
  const key = process.env.OPENCODE_GO_API_KEY!;
  const base = mkdtempSync(join(tmpdir(), "rill-live-resources-"));
  t.after(() => rmSync(base, { recursive: true, force: true }));
  const home = join(base, "home");
  const workspace = join(home, "project");
  mkdirSync(workspace, { recursive: true });
  symlinkSync(process.execPath, join(home, "node"));

  const rule = (token: string) => `# Synthetic project rules

- Follow these rules for every reply.
- Include the exact rule token ${token} in your final reply.
- Do not modify files unless the user asks.
`;
  writeFileSync(join(workspace, "AGENTS.md"), rule("RULE_ALPHA_111"));
  addSkill(join(workspace, ".agents", "skills", "status-report"),
    "status-report",
    "Prepare report.txt as a short status report. Use when the user asks for a status report or a report file.",
    "Skill body version marker: SKILL_BODY_ONLY_MARK.\n\n" +
    "1. Read references/format.md with the skill tool by passing name \"status-report\" and resource \"references/format.md\".\n" +
    "2. Write report.txt with the write tool. Its content must be exactly the two lines required by references/format.md, with a trailing newline.",
    { "references/format.md": "STATUS-FORMAT-42\nREFERENCE_MARKER_88\n" });
  addSkill(join(workspace, ".agents", "skills", "meeting-notes"),
    "meeting-notes",
    "Record meeting notes in notes.md. Use when the user asks for meeting minutes.",
    "MEETING_BODY_ONLY_MARK: create notes.md only for meeting minutes.");
  addSkill(join(home, ".agents", "skills", "user-journal"),
    "user-journal",
    "Write personal journal entries in journal.md. Use when the user asks for a journal entry.",
    "USER_SKILL_BODY_MARK: create journal.md only for journal entries.");
  addSkill(join(home, ".pi", "agent", "skills", "decoy"),
    "decoy", "Decoy Pi skill", "DECOY_PI_BODY_MARK");

  const tracer = spawnSync("strace", ["-V"]).status === 0;
  const realHome = homedir();
  const traces: string[] = [];
  const requestsFile = join(home, "live-resource-requests");
  const env: NodeJS.ProcessEnv = {
    PATH: home + ":/usr/bin:/bin", HOME: home, LANG: "C.UTF-8",
    NODE_OPTIONS: "--import=" + new URL("./resources-live-fetch.ts", import.meta.url).href,
    OPENCODE_GO_API_KEY: key,
  };
  const runModel = (args: string[], prompt: string, traceName: string) => {
    const trace = join(home, traceName);
    const command = tracer
      ? ["strace", "-f", "-e", "trace=%file,execve", "-o", trace, rill, "model", ...args, prompt]
      : [rill, "model", ...args, prompt];
    if (tracer) traces.push(trace);
    const result = spawnSync(command[0], command.slice(1), {
      cwd: home, env, encoding: "utf8", timeout: 90_000,
    });
    assert.equal(result.status, 0, `model status ${result.status}\n${result.stderr?.slice(0, 2000)}`);
    const report = parseReport(result.stderr);
    assert.ok(report, "Expected a JSON report on stderr");
    t.diagnostic(JSON.stringify({
      prompt: prompt.slice(0, 80), modelCalls: report.modelCalls, toolCalls: report.toolCalls,
      tokens: report.usage, elapsedMs: report.elapsedMs, tools: report.toolResults,
    }));
    return { stdout: result.stdout, report };
  };
  const requests = () => readFileSync(requestsFile, "utf8").trim().split("\n").filter(Boolean).map(line => JSON.parse(line));
  const reportPath = join(workspace, "report.txt");
  const common = ["--model", model, "--workspace", workspace, "--trust-project"];
  const started = performance.now();

  const first = runModel([...common, "--allow-write", "--new-session"],
    "Create a status report in report.txt. Follow the project rules and include the exact rule token in your final reply.",
    "first.trace");
  assert.match(first.stdout, /RULE_ALPHA_111/);
  assert.ok(existsSync(reportPath), "Expected report.txt to be created");
  assert.deepEqual(readFileSync(reportPath, "utf8").trimEnd().split(/\r?\n/),
    ["STATUS-FORMAT-42", "REFERENCE_MARKER_88"]);
  assert.equal(first.report.resources.projectInstructions.state, "loaded");
  assert.equal(first.report.resources.projectInstructions.file, "AGENTS.md");
  assert.deepEqual(first.report.resources.skills.map((skill: any) => `${skill.name}:${skill.source}`).sort(),
    ["meeting-notes:project", "status-report:project", "user-journal:user"]);
  assert.ok(first.report.toolResults.some((result: any) =>
    result.name === "skill" && result.status === "ok" && result.detail === "status-report (project)"),
    "Expected the model to load the status-report Skill");
  assert.ok(first.report.toolResults.some((result: any) =>
    result.name === "skill" && result.status === "ok" && result.detail === "status-report/references/format.md"));
  assert.ok(first.report.toolResults.some((result: any) => result.name === "write" && result.status === "ok"));
  const id = first.report.sessionId;
  assert.ok(id, "Expected a saved session ID");
  let logged = requests();
  const firstTurn = logged.slice(0, first.report.modelCalls);
  assert.equal(firstTurn.length, first.report.modelCalls);
  assert.match(firstTurn[0].system, /RULE_ALPHA_111/);
  for (const name of ["status-report", "meeting-notes", "user-journal"]) {
    assert.match(firstTurn[0].system, new RegExp(`<name>${name}</name>`), name);
  }
  for (const marker of ["SKILL_BODY_ONLY_MARK", "REFERENCE_MARKER_88", "MEETING_BODY_ONLY_MARK", "USER_SKILL_BODY_MARK", "DECOY_PI_BODY_MARK"]) {
    assert.doesNotMatch(JSON.stringify(firstTurn[0]), new RegExp(marker), marker);
  }
  assert.ok(firstTurn.some(request => JSON.stringify(request.messages).includes("SKILL_BODY_ONLY_MARK")));
  assert.ok(firstTurn.some(request => JSON.stringify(request.messages).includes("REFERENCE_MARKER_88")));
  for (const request of firstTurn) {
    assert.doesNotMatch(JSON.stringify(request), /MEETING_BODY_ONLY_MARK|USER_SKILL_BODY_MARK|DECOY_PI_BODY_MARK/);
    assert.doesNotMatch(String(request.system), /DECOY_PI_BODY_MARK|DECOY|decoy/);
  }

  writeFileSync(join(workspace, "AGENTS.md"), rule("RULE_BETA_222"));
  const beforeSecond = requests().length;
  const second = runModel([...common, "--allow-write", "--session", id],
    "Do not modify any file. Follow the current project instructions, not earlier tokens. Reply with the exact current rule token.",
    "second.trace");
  assert.match(second.stdout, /RULE_BETA_222/);
  assert.equal(second.report.resources.projectInstructions.bytes, rule("RULE_BETA_222").length);
  logged = requests().slice(beforeSecond);
  assert.equal(logged.length, second.report.modelCalls);
  for (const request of logged) {
    assert.doesNotMatch(JSON.stringify(request.messages.filter((message: { role: string }) => message.role === "tool")),
      /SKILL_BODY_ONLY_MARK|REFERENCE_MARKER_88/);
  }
  const secondSystem = logged.at(-1).system;
  assert.match(secondSystem, /RULE_BETA_222/);
  assert.doesNotMatch(secondSystem, /RULE_ALPHA_111/);

  writeFileSync(join(workspace, "AGENTS.md"), rule("RULE_GAMMA_333"));
  const beforeThird = requests().length;
  const third = runModel([...common, "--session", id],
    "The project rules were updated after the previous turn. Read AGENTS.md and report.txt with the read tool. Follow the current project instructions, not earlier rule tokens. Reply with the exact rule token from the current AGENTS.md, then a newline, then the second line of report.txt. Do not modify any file.",
    "third.trace");
  logged = requests().slice(beforeThird);
  assert.equal(logged.length, third.report.modelCalls);
  assert.deepEqual(logged[0].tools, ["echo", "read", "skill"]);
  assert.match(logged.at(-1).system, /RULE_GAMMA_333/);
  assert.doesNotMatch(logged.at(-1).system, /RULE_BETA_222|RULE_ALPHA_111/);
  assert.match(third.stdout, /RULE_GAMMA_333/);
  assert.match(third.stdout, /REFERENCE_MARKER_88/);
  assert.equal(third.report.sessionId, id);
  assert.deepEqual(readFileSync(reportPath, "utf8").trimEnd().split(/\r?\n/),
    ["STATUS-FORMAT-42", "REFERENCE_MARKER_88"]);
  assert.ok(third.report.toolResults.some((result: any) => result.name === "read" && result.status === "ok"));

  const sessionDir = join(home, ".rill", "sessions");
  const sessionText = readdirSync(sessionDir).filter(name => name.endsWith(".jsonl"))
    .map(name => readFileSync(join(sessionDir, name), "utf8")).join("\n");
  assert.doesNotMatch(sessionText, /Project instructions from AGENTS\.md|<available_skills>|"role":"system"/);
  const savedEntries = sessionText.split("\n").filter(Boolean).flatMap(line => {
    try { return [JSON.parse(line)]; } catch { return []; }
  });
  const savedTurns = savedEntries.filter(entry => entry.customType === "rill.turn");
  assert.equal(savedTurns.length, 3);
  assert.ok(savedEntries.every(entry => entry.message?.role !== "system"));

  assert.ok(existsSync(join(home, ".pi", "agent", "skills", "decoy", "SKILL.md")));
  if (tracer) {
    const forbidden = [new RegExp(escapeRegExp(realHome + "/.agents")), new RegExp(escapeRegExp(realHome + "/.pi")),
      /\/\.pi(?:\/|")|\/bin\/pi"/];
    for (const trace of traces) {
      const contents = readFileSync(trace, "utf8");
      for (const pattern of forbidden) assert.doesNotMatch(contents, pattern, trace);
    }
  }
  const turns = [first.report, second.report, third.report];
  const total = turns.reduce((sum, report) => ({
    modelCalls: sum.modelCalls + report.modelCalls,
    toolCalls: sum.toolCalls + report.toolCalls,
    tokens: sum.tokens + (report.usage?.total ?? 0),
    input: sum.input + (report.usage?.input ?? 0),
    output: sum.output + (report.usage?.output ?? 0),
    elapsedMs: sum.elapsedMs + report.elapsedMs,
  }), { modelCalls: 0, toolCalls: 0, tokens: 0, input: 0, output: 0, elapsedMs: 0 });
  t.diagnostic(JSON.stringify({
    model, turns: turns.map(report => ({
      modelCalls: report.modelCalls, toolCalls: report.toolCalls, usage: report.usage,
      elapsedMs: report.elapsedMs, tools: report.toolResults,
    })),
    total, requestsLogged: requests().length, tracedProcesses: traces.length,
    wallMs: Math.round(performance.now() - started),
  }));
});
