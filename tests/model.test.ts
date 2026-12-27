import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { mkdtempSync, readdirSync, rmSync, symlinkSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";

async function run(scenario: string, ...args: string[]) {
  const home = mkdtempSync(join(tmpdir(), "rill-model-"));
  try {
    symlinkSync(process.execPath, join(home, "node"));
    const child = spawn(fileURLToPath(new URL("../rill", import.meta.url)), ["model", ...args], {
      cwd: home, timeout: 10000,
      env: {
        PATH: home + ":/usr/bin:/bin", HOME: home, SCENARIO: scenario,
        NODE_OPTIONS: "--import=" + new URL("./model-fetch.ts", import.meta.url).href,
        DEEPSEEK_API_KEY: scenario === "missing" ? "" : "first-key",
        OPENCODE_GO_API_KEY: "second-key",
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
    assert.doesNotMatch(err + out, /first-key|second-key|private prompt/);
    assert.deepEqual(readdirSync(home), ["node"]);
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

test("a missing DeepSeek key never falls back to the other provider's key", async () => {
  const { code, err } = await run("missing");
  assert.equal(code, 1);
  assert.match(err, /Set DEEPSEEK_API_KEY/);
  assert.equal((await run("ok", "--model", "unknown/model")).code, 2);
});

test("the next request carries the matching echo result and usage accumulates", async () => {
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
