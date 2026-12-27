import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { appendFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync,
  statSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test, type TestContext } from "node:test";
import { fileURLToPath } from "node:url";
import lockfile from "proper-lockfile";

const launcher = fileURLToPath(new URL("../rill", import.meta.url));
const second = "opencode-go/deepseek-v4.1-flash";

function terminal(t: TestContext) {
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
        PATH: home + ":/usr/bin:/bin", HOME: home, SCENARIO: scenario, CAPTURE: capture,
        NODE_OPTIONS: "--import=" + new URL("./model-fetch.ts", import.meta.url).href,
        RILL_SYSTEM_PROMPT: scenario === "savedWrite" ? "old rules" : "current rules",
        RILL_MODEL: "deepseek/deepseek-flash",
        DEEPSEEK_API_KEY: "first-key", OPENCODE_GO_API_KEY: "second-key",
      },
    });
    assert.equal(child.status, code, child.stderr);
    assert.doesNotMatch(child.stderr + child.stdout, /first-key|second-key|private prompt|old rules|sample.txt/);
    assert.equal(existsSync(join(home, ".pi")), false);
    return args.includes("--list-sessions") ? JSON.parse(child.stdout) :
      code === 2 ? child.stderr : JSON.parse(child.stderr);
  }
  return {
    run, dir, workspace,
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
  assert.deepEqual(requests().at(-1).messages.map((m: { content: string }) => m.content), ["current rules", "unrelated"]);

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
  assert.equal(messages[0].content, "current rules");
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

test("provider errors and incomplete calls stay out of the next request", t => {
  const { run, file, requests } = terminal(t);
  const { sessionId } = run("ok", 0, "--new-session", "before");
  run("error", 1, "--session", sessionId, "failed prompt");
  run("partialWrite", 1, "--session", sessionId, "--workspace", "work", "--allow-write", "partial prompt");
  const saved = readFileSync(file(sessionId), "utf8");
  assert.doesNotMatch(saved, /first-key|sample.txt|private prompt/);
  assert.match(saved, /"reason":"error"/);
  run("ok", 0, "--session", sessionId, "after");
  assert.deepEqual(requests().at(-1).messages.map((m: { content: string }) => m.content),
    ["current rules", "before", "first second", "after"]);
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
