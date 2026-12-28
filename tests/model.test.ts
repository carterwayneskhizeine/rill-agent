import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, symlinkSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { normalizeContext } from "@earendil-works/pi-ai";
import { piAdapter } from "../packages/ai/src/pi-model.ts";

test("the adapter binds the key at open and passes through the caller's transcript", async t => {
  const home = mkdtempSync(join(tmpdir(), "rill-adapter-"));
  const previous = process.env.HOME;
  process.env.HOME = home;
  t.after(() => {
    process.env.HOME = previous;
    rmSync(home, { recursive: true, force: true });
  });
  const variable = "DEEPSEEK_API_KEY";
  const original = process.env[variable];
  t.after(() => {
    if (original === undefined) delete process.env[variable];
    else process.env[variable] = original;
  });
  process.env[variable] = "example-at-open";
  const requests: Request[] = [];
  t.mock.method(globalThis, "fetch", async (url: string | URL | Request, init?: RequestInit) => {
    requests.push(new Request(url, init));
    return new Response("scripted failure", { status: 401 });
  });
  const connection = piAdapter().open({
    model: "deepseek/deepseek-flash", prompt: "unused", sessionId: "test", signal: new AbortController().signal,
  });
  assert.ok("stream" in connection);
  process.env[variable] = "example-after-open";
  const stream = connection.stream(normalizeContext({
    systemPrompt: "Follow the project rules.",
    messages: ["earlier", "current"].map(content => ({ role: "user", content, timestamp: 0 })),
    tools: [{ name: "inspect", description: "Inspect", parameters: { type: "object", properties: {} } }],
  }));
  assert.equal((await stream.result()).stopReason, "error");
  assert.equal(requests.length, 1);
  assert.equal(requests[0].headers.get("authorization"), "Bearer example-at-open");
  const body = await requests[0].json();
  assert.deepEqual(body.messages.map((m: { content: string }) => m.content),
    ["Follow the project rules.", "earlier", "current"]);
  assert.equal(body.tools[0].function.name, "inspect");
});

async function run(scenario: string, ...args: string[]) {
  const home = mkdtempSync(join(tmpdir(), "rill-model-"));
  try {
    symlinkSync(process.execPath, join(home, "node"));
    const workspace = join(home, "work");
    if (args.includes("--workspace")) mkdirSync(workspace);
    const child = spawn(fileURLToPath(new URL("../rill", import.meta.url)), ["model", ...args], {
      cwd: home, timeout: 10000,
      env: {
        PATH: home + ":/usr/bin:/bin", HOME: home, SCENARIO: scenario, RILL_MAX_CALLS: scenario === "limit" ? "4" : undefined,
        RILL_SYSTEM_PROMPT: scenario === "echo" ? "synthetic rules" : "",
        NODE_OPTIONS: "--import=" + new URL("./model-fetch.ts", import.meta.url).href,
        DEEPSEEK_API_KEY: scenario === "missing" ? "" : "first-key",
        OPENCODE_GO_API_KEY: scenario === "missingSecond" ? "  " : "second-key",
      },
    });
    let out = "", err = "";
    child.stderr.on("data", part => err += part);
    child.stdout.on("data", part => {
      out += part;
      if (scenario === "cancel") child.kill("SIGINT");
    });
    child.stdin.end("private prompt");
    const code = await new Promise(resolve => child.on("close", resolve));
    assert.doesNotMatch(err + out, /first-key|second-key|private prompt|synthetic rules/);
    if (args.includes("--workspace")) {
      assert.deepEqual(readdirSync(home), ["node", "work"]);
      assert.deepEqual(readdirSync(workspace), scenario === "workspace" ? ["sample.txt"] : []);
      if (scenario === "workspace") assert.equal(readFileSync(join(workspace, "sample.txt"), "utf8"), "green");
      assert.doesNotMatch(err, /sample.txt|blue|green/);
    } else {
      assert.deepEqual(readdirSync(home), ["node"]);
    }
    return { code, out, err };
  } finally {
    rmSync(home, { recursive: true, force: true });
  }
}

test("both providers stream text and report usage without Pi or a memory store", async () => {
  const second = "opencode-go/deepseek-v4.1-flash";
  for (const args of [[], ["--model", second]]) {
    const { code, out, err } = await run("ok", ...args);
    assert.equal(code, 0, err);
    assert.equal(out, "first second");
    const report = JSON.parse(err);
    assert.equal(report.model, args[1] ?? "deepseek/deepseek-flash");
    assert.ok(report.turn && report.elapsedMs >= 0);
    assert.equal(report.modelCalls, 1);
    assert.equal(report.toolCalls, 0);
    assert.equal(report.reason, "stop");
    assert.equal(report.usage.total, 6);
  }
});

test("Ctrl+C after the first delta cancels the pending request", async () => {
  const { code, out, err } = await run("cancel");
  assert.equal(out, "first");
  assert.equal(code, 130, err);
  assert.equal(JSON.parse(err).reason, "aborted");
  assert.equal(JSON.parse(err).toolCalls, 0);
  assert.equal(JSON.parse(err).modelCalls, 1);
});

test("provider errors omit the private response body", async () => {
  const { code, out, err } = await run("error");
  assert.equal(code, 1);
  assert.equal(out, "");
  assert.equal(JSON.parse(err).reason, "error");
});

test("a missing or blank key never falls back to the other provider's key", async () => {
  const { code, err } = await run("missing");
  assert.equal(code, 1);
  assert.match(err, /Set DEEPSEEK_API_KEY/);
  assert.equal(JSON.parse(err).modelCalls, 0);
  const second = await run("missingSecond", "--model", "opencode-go/deepseek-v4.1-flash");
  assert.equal(second.code, 1);
  assert.match(second.err, /Set OPENCODE_GO_API_KEY/);
  assert.equal(JSON.parse(second.err).modelCalls, 0);
  assert.equal((await run("ok", "--model", "unknown/model")).code, 2);
});

test("system instructions persist across the paired echo turn and usage accumulates", async () => {
  const { code, err, out } = await run("echo");
  assert.equal(code, 0, err);
  assert.equal(out, "first second");
  const report = JSON.parse(err);
  assert.equal(report.modelCalls, 2);
  assert.equal(report.toolCalls, 1);
  assert.equal(report.usage.total, 12);
});

for (const [scenario, modelCalls, toolCalls, diagnostic] of [
  ["repeat", 2, 1, /Repeated/],
  ["limit", 4, 3, /limit/],
  ["truncated", 1, 0, /Incomplete/],
  ["invalid", 1, 0, /Invalid/],
  ["interrupt", 1, 0, /failed/],
] as const) {
  test(scenario + " stops before another tool starts", async () => {
    const { code, err } = await run(scenario);
    const report = JSON.parse(err);
    assert.equal(code, 1, err);
    assert.equal(report.reason, "error");
    assert.equal(report.modelCalls, modelCalls);
    assert.equal(report.toolCalls, toolCalls);
    assert.match(report.error, diagnostic);
  });
}

test("a truncated response cannot write even when its final JSON looks complete", async () => {
  const { code, err } = await run("partialWrite", "--workspace", "work", "--allow-write");
  assert.equal(code, 1, err);
  const report = JSON.parse(err);
  assert.equal(report.toolCalls, 0);
  assert.deepEqual(report.toolResults, []);
  assert.match(report.error, /Incomplete/);
});

const sandbox = { skip: !existsSync("/usr/bin/bwrap") && "Bubblewrap unavailable" };
test("the terminal pairs write, read, edit, read again and bash with verified results", sandbox, async () => {
  const { code, err, out } = await run("workspace", "--workspace", "work", "--allow-write",
    "--allow-bash", "grep -x green sample.txt");
  assert.equal(code, 0, err);
  assert.equal(out, "first second");
  const report = JSON.parse(err);
  assert.equal(report.modelCalls, 6);
  assert.equal(report.toolCalls, 5);
  assert.deepEqual(report.toolResults.at(-1), { name: "bash", status: "ok", exitCode: 0 });
});

for (const [scenario, statuses, args] of [
  ["denied", ["blocked"], []],
  ["traversal", ["error"], ["--allow-write"]],
  ["malformed", ["blocked", "blocked"], ["--allow-write"]],
  ["invalidTimeout", ["blocked", "blocked"], ["--allow-write", "--allow-bash", "echo ok"]],
  ["invalidEdit", ["blocked", "blocked"], ["--allow-write"]],
  ["invalidRange", ["blocked", "blocked"], ["--allow-write"]],
  ["unauthorized", ["error", "blocked"], ["--allow-write", "--allow-bash", "echo ok"]],
  ["failed", ["error", "blocked"], ["--allow-write", "--allow-bash", "exit 7"]],
] as const) {
  test(scenario + " returns paired errors without a successful write", scenario === "failed" ? sandbox : {}, async () => {
    const { code, err, out } = await run(scenario, "--workspace", "work", ...args);
    assert.equal(code, 1, err);
    assert.equal(out, "first second", err);
    const report = JSON.parse(err);
    assert.equal(report.reason, "error");
    assert.equal(report.modelCalls, 2);
    assert.equal(report.toolCalls, 0);
    assert.deepEqual(report.toolResults.map((r: { status: string }) => r.status), statuses);
    if (scenario === "failed") assert.equal(report.toolResults[0].exitCode, 7);
  });
}

test("write or bash grants without a workspace are rejected before contacting a model", async () => {
  assert.equal((await run("ok", "--allow-write")).code, 2);
  assert.equal((await run("ok", "--allow-bash", "echo ok")).code, 2);
});
