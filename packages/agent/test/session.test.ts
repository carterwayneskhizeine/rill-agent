import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { appendFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync,
  statSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test, type TestContext } from "node:test";
import { fileURLToPath } from "node:url";
import lockfile from "proper-lockfile";
import { estimateTextTokens } from "@earendil-works/pi-ai/utils/estimate";

const launcher = fileURLToPath(new URL("../../../rill", import.meta.url));
const second = "opencode-go/deepseek-v4.1-flash";

function terminal(t: TestContext) {
  const env: Record<string, string> = {};
  const home = mkdtempSync(join(tmpdir(), "rill-session-"));
  t.after(() => rmSync(home, { recursive: true, force: true }));
  symlinkSync(process.execPath, join(home, "node"));
  const workspace = join(home, "work");
  mkdirSync(workspace);
  const dir = join(home, ".rill", "sessions");
  const capture = join(home, "requests");
  function run(scenario: string, code: number, ...args: string[]) {
    const child = spawnSync(launcher, ["model", ...args], {
      cwd: home, timeout: 15000, encoding: "utf8", input: "private prompt",
      env: {
        ...env, PATH: home + ":/usr/bin:/bin", HOME: home, SCENARIO: scenario, CAPTURE: capture,
        NODE_OPTIONS: "--import=" + new URL("../../ai/test/model-fetch.ts", import.meta.url).href,
        RILL_SYSTEM_PROMPT: scenario === "savedWrite" ? "old rules" : "current rules",
        RILL_MODEL: "deepseek/deepseek-flash",
        DEEPSEEK_API_KEY: "first-key", OPENCODE_GO_API_KEY: "second-key",
      },
    });
    assert.equal(child.status, code, child.stderr);
    assert.doesNotMatch(child.stderr + child.stdout, /first-key|second-key|private prompt|old rules|sample.txt|HISTORICAL_RULES/);
    assert.equal(existsSync(join(home, ".pi")), false);
    return args.includes("--list-sessions") ? JSON.parse(child.stdout) :
      code === 2 ? child.stderr : JSON.parse(child.stderr);
  }
  function checkBudget(window: number, count: number) {
    const lines = readFileSync(capture, "utf8").trim().split("\n").slice(-count);
    assert.equal(lines.length, count);
    for (const line of lines) {
      const { messages, declarations, maxTokens } = JSON.parse(line);
      // Independently estimate the wire payload, including provider-wrapped schemas.
      const input = estimateTextTokens(JSON.stringify({ messages, tools: declarations }));
      assert.ok(maxTokens > 0 && input + maxTokens <= window, `${input} + ${maxTokens} exceeds ${window}`);
    }
  }
  return {
    run, dir, workspace, env, checkBudget,
    requests: () => readFileSync(capture, "utf8").trim().split("\n").map(line => JSON.parse(line)),
    file: (id: string) => join(dir, readdirSync(dir).find(name => name.endsWith("_" + id + ".jsonl"))!),
  };
}

test("restart, switch sessions and switch providers without inheriting instructions or grants", t => {
  const { run, dir, workspace, requests, file } = terminal(t);
  const first = run("savedWrite", 0, "--new-session", "--model", second, "--workspace", "work",
    "--allow-write", "--allow-bash", "echo grant-only");
  const id = first.sessionId;
  assert.ok(id && first.turn !== id);
  assert.equal(readFileSync(join(workspace, "sample.txt"), "utf8"), "blue");
  assert.equal(statSync(dir).mode & 0o777, 0o700);
  assert.equal(statSync(file(id)).mode & 0o777, 0o600);
  assert.doesNotMatch(readFileSync(file(id), "utf8"), /old rules|first-key|second-key|grant-only|toolsAdded/);
  assert.equal(requests()[0].session, id);

  const fresh = run("ok", 0, "--new-session", "unrelated");
  assert.notEqual(fresh.sessionId, id);
  assert.equal(fresh.model, "deepseek/deepseek-flash");
  assert.deepEqual(requests().at(-1).tools, ["echo"]);
  assert.match(requests().at(-1).messages[0].content, /^You are Rill[\s\S]*current rules$/);
  assert.deepEqual(requests().at(-1).messages.slice(1).map((m: { content: string }) => m.content), ["unrelated"]);

  const resumed = run("ok", 0, "--session", id, "what changed?");
  assert.equal(resumed.sessionId, id);
  assert.notEqual(resumed.turn, first.turn);
  assert.equal(resumed.model, second);
  assert.equal(resumed.toolCalls, 0);
  const request = requests().at(-1);
  assert.equal(request.session, id);
  assert.deepEqual(request.tools, ["echo"]);
  const messages = request.messages;
  assert.deepEqual(messages.map((m: { role: string }) => m.role),
    ["system", "user", "assistant", "tool", "assistant", "user"]);
  assert.match(messages[0].content, /^You are Rill[\s\S]*Additional instructions:\ncurrent rules$/);
  assert.equal(messages[1].content, "private prompt");
  assert.equal(messages[2].tool_calls[0].function.name, "write");
  assert.equal(messages[3].tool_call_id, messages[2].tool_calls[0].id);
  assert.match(messages[3].content, /Successfully wrote/);
  assert.equal(messages[4].content, "first second");
  assert.equal(messages[5].content, "what changed?");

  const list = run("ok", 0, "--list-sessions");
  assert.deepEqual(list.map((s: { id: string }) => s.id).sort(), [id, fresh.sessionId].sort());
  assert.equal(list.find((s: { id: string }) => s.id === id).messageCount, 6);
  assert.equal(requests().length, 4);
  run("ok", 0, "--session", fresh.sessionId, "--model", second, "again");
  assert.doesNotMatch(JSON.stringify(requests().at(-1)), /sample.txt|what changed/);
  assert.equal(run("ok", 0, "--session", fresh.sessionId, "next").model, second);
});

for (const scenario of ["errorAfterWrite", "interruptAfterWrite"]) {
  test(scenario + " keeps the completed write without replaying it on restart", t => {
    const { run, requests, workspace, file } = terminal(t);
    const failed = run(scenario, 1, "--new-session", "--workspace", "work", "--allow-write", "save blue");
    const id = failed.sessionId;
    const path = join(workspace, "sample.txt");
    assert.equal(failed.reason, "error");
    assert.equal(failed.modelCalls, 2);
    assert.deepEqual(failed.toolResults, [{ name: "write", status: "ok" }]);
    assert.equal(requests().length, 2);
    const pair = requests()[1].messages.slice(-2);
    assert.equal(pair[0].tool_calls[0].function.name, "write");
    assert.equal(pair[1].tool_call_id, pair[0].tool_calls[0].id);
    assert.match(pair[1].content, /Successfully wrote/);
    assert.equal(readFileSync(path, "utf8"), "blue");
    assert.doesNotMatch(readFileSync(file(id), "utf8"), /first-key|private prompt|"text":"first"/);

    // A new process may encounter a file changed by somebody else since the write.
    writeFileSync(path, "changed elsewhere");
    const resumed = run("ok", 0, "--session", id, "--workspace", "work", "--allow-write", "report only");
    assert.equal(resumed.toolCalls, 0);
    assert.equal(requests().length, 3);
    assert.deepEqual(requests()[2].messages.slice(2, -1), pair);
    assert.equal(readFileSync(path, "utf8"), "changed elsewhere");
  });
}

test("a model that requests a previous write without a new grant receives a paired refusal", t => {
  const { run, requests, workspace } = terminal(t);
  const { sessionId } = run("savedWrite", 0, "--new-session", "--workspace", "work", "--allow-write");
  const path = join(workspace, "sample.txt");
  writeFileSync(path, "keep this");
  const denied = run("staleWrite", 1, "--session", sessionId, "try again");
  assert.equal(denied.reason, "error");
  assert.equal(denied.toolCalls, 0);
  assert.deepEqual(denied.toolResults, [{ name: "unknown", status: "blocked" }]);
  const [initial, followup] = requests().slice(-2);
  assert.deepEqual(initial.tools, ["echo"]);
  assert.deepEqual(followup.tools, ["echo"]);
  assert.match(initial.messages[3].content, /Successfully wrote/);
  const [call, result] = followup.messages.slice(-2);
  assert.equal(call.tool_calls[0].function.name, "write");
  assert.equal(result.tool_call_id, call.tool_calls[0].id);
  assert.match(result.content, /Denied/);
  const next = run("ok", 0, "--session", sessionId, "what happened?");
  assert.equal(next.toolCalls, 0);
  assert.match(requests().at(-1).messages.at(-3).content, /Denied/);
  assert.equal(readFileSync(path, "utf8"), "keep this");
});

test("provider errors and incomplete calls stay out of the next request", t => {
  const { run, file, requests } = terminal(t);
  const { sessionId } = run("ok", 0, "--new-session", "before");
  run("error", 1, "--session", sessionId, "failed prompt");
  run("partialWrite", 1, "--session", sessionId, "--workspace", "work", "--allow-write", "partial prompt");
  const saved = readFileSync(file(sessionId), "utf8");
  assert.doesNotMatch(saved, /first-key|sample.txt|private prompt/);
  assert.match(saved, /"reason":"error"/);
  run("ok", 0, "--session", sessionId, "after");
  assert.deepEqual(requests().at(-1).messages.slice(1).map((m: { content: string }) => m.content),
    ["before", "first second", "after"]);
});

test("denials remain paired on resume and the next turn has its own outcome", t => {
  const { run, requests, file } = terminal(t);
  const { sessionId } = run("malformed", 1, "--new-session", "--workspace", "work", "--allow-write");
  assert.doesNotMatch(readFileSync(file(sessionId), "utf8"), /Received arguments:/);
  const report = run("ok", 0, "--session", sessionId, "explain");
  assert.deepEqual(report.toolResults, []);
  const messages = requests().at(-1).messages;
  for (const index of [0, 1]) {
    assert.equal(messages[3 + index].tool_call_id, messages[2].tool_calls[index].id);
    assert.match(messages[3 + index].content, /Invalid tool arguments/);
  }
});

test("busy, missing, linked and incomplete sessions fail before requesting or appending", async t => {
  const { run, dir, file, requests } = terminal(t);
  const { sessionId } = run("ok", 0, "--new-session");
  const path = file(sessionId);
  const saved = readFileSync(path, "utf8");
  run("ok", 2, "--session", "../bad");
  run("ok", 2, "--session", "00000000-0000-0000-0000-000000000000");
  run("ok", 2, "--new-session", "--session", sessionId);
  run("ok", 2, "--new-session", "--workspace", ".");
  const release = await lockfile.lock(path);
  try {
    assert.match(run("ok", 2, "--session", sessionId), /busy/);
  } finally {
    await release();
  }
  assert.equal(readFileSync(path, "utf8"), saved);
  appendFileSync(path, '{"type":');
  run("ok", 2, "--session", sessionId);
  assert.equal(readFileSync(path, "utf8"), saved + '{"type":');
  const interrupted = saved.slice(0, saved.lastIndexOf('{"type":"custom"'));
  writeFileSync(path, interrupted);
  run("ok", 2, "--session", sessionId);
  assert.equal(readFileSync(path, "utf8"), interrupted);
  const damaged = saved.replace(/.*"role":"assistant".*\n/, "bad record\n");
  writeFileSync(path, damaged);
  run("ok", 2, "--session", sessionId);
  assert.equal(readFileSync(path, "utf8"), damaged);
  writeFileSync(path, saved);
  symlinkSync(path, join(dir, "alias.jsonl"));
  run("ok", 2, "--session", sessionId);
  assert.equal(requests().length, 1);
});

const older = "OLDER_RECORD " + "blue ".repeat(1840);

test("compact prior turns once and restore the summary and recent tool pair after restart", t => {
  const { run, requests, file, workspace, env, checkBudget } = terminal(t);
  const first = run("ok", 0, "--new-session", older);
  assert.equal(first.compaction, undefined);
  const id = first.sessionId;
  run("error", 1, "--session", id, "EXCLUDED");
  run("savedWrite", 0, "--session", id, "--workspace", "work", "--allow-write", "RECENT");
  writeFileSync(join(workspace, "sample.txt"), "changed");
  env.RILL_CONTEXT_WINDOW = "4096";
  const report = run("ok", 0, "--session", id, "--model", second, "CURRENT_GOAL");
  assert.equal(report.modelCalls, 2);
  assert.equal(report.toolCalls, 0);
  assert.equal(report.usage.total, 12);
  assert.equal(report.compaction.usage.total, 6);
  assert.equal(report.compaction.modelCalls, 1);
  assert.ok(report.compaction.tokensBefore > report.context.inputLimit);
  assert.equal(report.compaction.tokensAfter, report.context.estimates[0]);
  checkBudget(4096, 2);
  const [summary, next] = requests().slice(-2);
  assert.equal(summary.session, id);
  assert.deepEqual(summary.tools, []);
  assert.match(JSON.stringify(summary.messages), /OLDER_RECORD/);
  assert.doesNotMatch(JSON.stringify(summary.messages), /EXCLUDED|RECENT|CURRENT_GOAL|old rules|You are Rill/);
  assert.equal(summary.maxTokens, report.compaction.outputLimit);
  assert.ok(report.compaction.inputTokens + summary.maxTokens <= 4096);
  assert.equal(next.maxTokens, report.context.outputLimit);
  assert.ok(report.compaction.tokensAfter + next.maxTokens <= 4096);
  const saved = readFileSync(file(id), "utf8");
  assert.match(saved, /OLDER_RECORD/);
  assert.equal(saved.match(/"type":"compaction"/g)?.length, 1);
  const resumed = run("ok", 0, "--session", id, "CONTINUE");
  assert.equal(resumed.modelCalls, 1);
  assert.equal(resumed.compaction, undefined);
  for (const request of [next, requests().at(-1)]) {
    assert.deepEqual(request.tools, ["echo"]);
    assert.match(request.messages[0].content, /^You are Rill[\s\S]*Additional instructions:\ncurrent rules$/);
    assert.equal(request.messages[1].role, "user");
    assert.match(JSON.stringify(request.messages[1].content), /HISTORICAL_RULES/);
    assert.equal(request.messages[2].content, "RECENT");
    assert.equal(request.messages[3].tool_calls[0].id, request.messages[4].tool_call_id);
    assert.equal(request.messages[6].content, "CURRENT_GOAL");
    const body = JSON.stringify(request.messages);
    assert.doesNotMatch(body, /EXCLUDED|OLDER_RECORD|old rules/);
    for (const term of ["current rules", "HISTORICAL_RULES", "RECENT", "CURRENT_GOAL"]) {
      assert.equal(body.split(term).length, 2);
    }
  }
  assert.equal(readFileSync(join(workspace, "sample.txt"), "utf8"), "changed");
  run("ok", 0, "--new-session", "ISOLATED");
  assert.doesNotMatch(JSON.stringify(requests().at(-1)), /HISTORICAL_RULES|CURRENT_GOAL|RECENT/);
});

test("check again after read and keep the current tool batch across compaction", t => {
  const { run, requests, workspace, env, checkBudget } = terminal(t);
  const { sessionId } = run("ok", 0, "--new-session", "OLDER_READ " + "blue ".repeat(1200));
  const result = "WORK_RESULT " + "green ".repeat(700);
  writeFileSync(join(workspace, "sample.txt"), result);
  env.RILL_CONTEXT_WINDOW = "4096";
  const report = run("largeRead", 0, "--session", sessionId, "--workspace", "work", "READ_GOAL");
  assert.equal(report.modelCalls, 3);
  assert.equal(report.toolCalls, 1);
  assert.equal(report.context.estimates.length, 2);
  checkBudget(4096, 3);
  const [initial, summary, next] = requests().slice(-3);
  assert.match(JSON.stringify(initial.messages), /OLDER_READ/);
  assert.deepEqual(initial.tools, ["echo", "read"]);
  assert.deepEqual(summary.tools, []);
  assert.doesNotMatch(JSON.stringify(summary.messages), /WORK_RESULT|READ_GOAL/);
  assert.equal(next.messages.at(-3).content, "READ_GOAL");
  assert.equal(next.messages.at(-1).content, result);
  assert.equal(next.messages.at(-1).tool_call_id, next.messages.at(-2).tool_calls[0].id);
  assert.doesNotMatch(JSON.stringify(next.messages), /OLDER_READ/);
  run("ok", 0, "--session", sessionId, "continue");
  const replay = requests().at(-1);
  assert.deepEqual(replay.tools, ["echo"]);
  assert.equal(replay.messages.filter((m: { role: string }) => m.role === "tool").length, 1);
  writeFileSync(join(workspace, "sample.txt"), result.repeat(3));
  const before = requests().length;
  const stopped = run("largeRead", 1, "--workspace", "work", "too much output");
  assert.equal(stopped.toolCalls, 1);
  assert.match(stopped.error, /input budget/);
  assert.equal(requests().length, before + 1);
});

test("failed summaries stop without replacing history or replaying unanswered prompts", t => {
  const { run, file, requests, env } = terminal(t);
  const { sessionId } = run("ok", 0, "--new-session", older);
  env.RILL_CONTEXT_WINDOW = "4096";
  for (const [scenario, error] of [
    ["summaryError", /failed/], ["summaryCancel", /cancelled/],
    ["summaryLength", /output budget/], ["summaryLong", /output budget/],
    ["summaryFull", /still exceeds/],
  ] as const) {
    const before = requests().length;
    const prompt = "UNANSWERED " + (scenario === "summaryFull" ? "x".repeat(6500) : scenario);
    const report = run(scenario, scenario === "summaryCancel" ? 130 : 1, "--session", sessionId, prompt);
    assert.match(report.compaction.error, error);
    assert.equal(report.modelCalls, 1);
    assert.equal(report.reason, scenario === "summaryCancel" ? "aborted" : "error");
    if (scenario === "summaryLength") assert.equal(report.usage.total, 6);
    assert.equal(requests().length, before + 1);
    assert.deepEqual(requests().at(-1).tools, []);
    assert.doesNotMatch(JSON.stringify(requests().at(-1)), /UNANSWERED/);
    assert.doesNotMatch(readFileSync(file(sessionId), "utf8"), /"type":"compaction"/);
  }
  delete env.RILL_CONTEXT_WINDOW;
  run("ok", 0, "--session", sessionId, "TRY_AGAIN");
  assert.match(JSON.stringify(requests().at(-1)), /OLDER_RECORD/);
  assert.doesNotMatch(JSON.stringify(requests().at(-1)), /UNANSWERED/);
  env.RILL_CONTEXT_WINDOW = "4096";
  const report = run("afterSummaryError", 1, "--session", sessionId, "AFTER_SUMMARY");
  assert.equal(report.modelCalls, 2);
  run("ok", 0, "--session", sessionId, "try again");
  assert.match(JSON.stringify(requests().at(-1)), /HISTORICAL_RULES/);
  assert.doesNotMatch(JSON.stringify(requests().at(-1)), /AFTER_SUMMARY|OLDER_RECORD/);
});

test("reject oversized active inputs and summary requests before sending", t => {
  const { run, env, requests } = terminal(t);
  const { sessionId } = run("ok", 0, "--new-session", older.repeat(2));
  env.RILL_CONTEXT_WINDOW = "4096";
  const blocked = run("ok", 1, "--session", sessionId, "next");
  assert.match(blocked.error, /Summary request exceeds/);
  assert.equal(blocked.compaction.modelCalls, 0);
  assert.equal(blocked.modelCalls, 0);
  assert.equal(run("ok", 1, older.repeat(2)).modelCalls, 0);
  env.RILL_CONTEXT_WINDOW = "invalid";
  assert.match(run("ok", 2, "invalid"), /positive integer/);
  assert.equal(requests().length, 1);
});

test("switching to a smaller catalog window triggers compaction even with a higher override", t => {
  const { run, env, requests } = terminal(t);
  const first = run("ok", 0, "--new-session", "ORIGINAL " + "blue ".repeat(7500));
  env.RILL_CONTEXT_WINDOW = "20000";
  env.OPENROUTER_API_KEY = "first-key";
  const next = run("ok", 0, "--session", first.sessionId, "--model", "openrouter/rekaai/reka-edge", "SWITCHED");
  assert.equal(next.context.window, 16384);
  assert.ok(first.context.window > next.context.window);
  assert.equal(next.compaction.modelCalls, 1);
  assert.doesNotMatch(JSON.stringify(requests().at(-1)), /ORIGINAL/);
});

test("a second compaction updates only the active history and respects the model call limit", t => {
  const { run, requests, env, file, checkBudget } = terminal(t);
  const { sessionId } = run("ok", 0, "--new-session", older);
  env.RILL_CONTEXT_WINDOW = "4096";
  run("ok", 0, "--session", sessionId, "first compaction");
  delete env.RILL_CONTEXT_WINDOW;
  run("ok", 0, "--session", sessionId, "NEWER_RECORD " + "blue ".repeat(3700));
  env.RILL_CONTEXT_WINDOW = "8192";
  env.RILL_MAX_CALLS = "4";
  const report = run("limit", 1, "--session", sessionId, "limited");
  assert.equal(report.modelCalls, 4);
  assert.equal(report.compaction.modelCalls, 1);
  assert.equal(report.toolCalls, 2);
  assert.match(report.error, /Call limit/);
  checkBudget(8192, 4);
  const [summary, ...replies] = requests().slice(-4);
  const prompt = JSON.stringify(summary.messages);
  assert.match(prompt, /previous-summary/);
  assert.match(prompt, /NEWER_RECORD/);
  assert.doesNotMatch(prompt, /OLDER_RECORD/);
  assert.equal(readFileSync(file(sessionId), "utf8").match(/"type":"compaction"/g)?.length, 2);
  run("ok", 0, "--session", sessionId, "resume");
  for (const request of [...replies, requests().at(-1)]) {
    const body = JSON.stringify(request.messages);
    assert.equal(body.split("HISTORICAL_RULES").length, 2);
    assert.doesNotMatch(body, /OLDER_RECORD|NEWER_RECORD/);
  }
});

test("three compactions preserve original entries and restrict history to this session's user text", t => {
  const { run, env, file, workspace, requests } = terminal(t);
  const foreign = run("ok", 0, "--new-session", "FOREIGN");
  function entries(id: string) {
    return readFileSync(file(id), "utf8").trim().split("\n").map(line => JSON.parse(line));
  }
  const { sessionId } = run("ok", 0, "--new-session", older);
  const resume = ["--session", sessionId];
  const original = entries(sessionId).find(e => e.message?.role === "user");
  run("error", 1, ...resume, "UNANSWERED");
  for (let i = 0; i < 3; i++) {
    if (i) {
      delete env.RILL_CONTEXT_WINDOW;
      run("ok", 0, ...resume, "green ".repeat(3200));
    }
    env.RILL_CONTEXT_WINDOW = i ? "8192" : "4096";
    assert.equal(run("ok", 0, ...resume, "continue").compaction.modelCalls, 1);
  }
  delete env.RILL_CONTEXT_WINDOW;
  run("ok", 0, ...resume, "check defaults");
  assert.deepEqual(requests().at(-1).tools, ["echo"]);
  env.RILL_HISTORY = "1";
  env.ENTRY = original.id;
  const report = run("history", 0, ...resume, "find decision");
  assert.equal(report.modelCalls, 3);
  assert.equal(report.toolCalls, 2);
  assert.equal(report.usage.total, 18);
  const [first, search, read] = requests().slice(-3);
  assert.deepEqual(first.tools, ["echo", "history"]);
  assert.doesNotMatch(JSON.stringify(first), /OLDER_RECORD/);
  assert.match(search.messages.at(-1).content, new RegExp(original.id));
  assert.ok(read.messages.at(-1).content.length < 900);
  assert.equal(entries(sessionId).filter(e => e.type === "compaction").length, 3);
  assert.deepEqual(entries(sessionId).find(e => e.id === original.id), original);
  for (const entry of [entries(foreign.sessionId).find(e => e.message?.role === "user"),
      entries(sessionId).find(e => e.message?.content === "UNANSWERED")]) {
    env.ENTRY = entry.id;
    const failed = run("badHistory", 1, ...resume, "--workspace", workspace, "attempt");
    assert.equal(failed.modelCalls, 1);
    assert.match(failed.error, /History lookup failed/);
    assert.doesNotMatch(JSON.stringify(requests().at(-1)), /FOREIGN|UNANSWERED|OLDER_RECORD blue/);
  }
});

test("only the summary sees a shortened past read with its source and final line", t => {
  const { run, workspace, env, requests, file } = terminal(t);
  const value = "WORK_RESULT " + "green ".repeat(2000) + "FINAL_VALUE";
  writeFileSync(join(workspace, "sample.txt"), value);
  const { sessionId } = run("largeRead", 0, "--new-session", "--workspace", workspace, "Read");
  assert.equal(requests().at(-1).messages.at(-1).content, value);
  env.RILL_CONTEXT_WINDOW = "4096";
  run("ok", 0, "--session", sessionId, "continue");
  const original = readFileSync(file(sessionId), "utf8").split("\n").filter(Boolean)
    .map(line => JSON.parse(line)).find(e => e.message?.role === "toolResult");
  assert.equal(original.message.content[0].text, value);
  const summary = JSON.stringify(requests().at(-2).messages);
  assert.match(summary, new RegExp(original.id));
  assert.match(summary, /WORK_RESULT.*Middle omitted.*FINAL_VALUE/);
  assert.doesNotMatch(summary, /(?:green ){100}/);
});
