import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtempSync, readdirSync, readFileSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import { test, type TestContext } from "node:test";
import { connectMcp, readMcpConfig } from "../../agent/src/mcp.ts";
import { deepseek, hasTmux, launcher, terminal } from "./chat-pty.ts";
import { fixture, records } from "./mcp-fixture.ts";
import { storedEntries } from "./runtime-records.ts";

const env = {
  NODE_OPTIONS: "--import=" + new URL("./resources-fetch.ts", import.meta.url).href,
  DEEPSEEK_API_KEY: "synthetic-key", PRIVATE_VALUE: "hidden-host-value",
};
function entries(home: string, id: string) {
  if (/^[1-9][0-9]*$/.test(id)) return storedEntries(home, id);
  const dir = join(home, ".rill", "sessions");
  for (const name of readdirSync(dir)) {
    if (!name.endsWith(".jsonl")) continue;
    const lines = readFileSync(join(dir, name), "utf8").trim().split("\n");
    let header: { type?: string; id?: string };
    try { header = JSON.parse(lines[0]); } catch { continue; }
    if (header.type !== "session" || header.id !== id) continue;
    return lines.slice(1).map(line => JSON.parse(line));
  }
  return [];
}
function stopped(home: string) {
  for (const { pid } of records(home)) if (pid) assert.throws(() => process.kill(pid, 0), { code: "ESRCH" });
}
function setup(t: TestContext) {
  const home = mkdtempSync(join(tmpdir(), "rill-mcp-"));
  symlinkSync(process.execPath, join(home, "node"));
  t.after(() => {
    spawnSync(launcher, ["runtime", "stop"], { env: { HOME: home, PATH: home + ":/usr/bin:/bin" }, timeout: 5000 });
    rmSync(home, { recursive: true, force: true });
  });
  const config = join(home, "mcp.json");
  const run = (prompt: string, code = 0, args: string[] = [], enabled = true, window?: string) => {
    const result = spawnSync(launcher, ["model", "--model", deepseek, ...(enabled ? ["--mcp-config", config] : []),
      ...args, prompt], { cwd: home, encoding: "utf8", timeout: 20000, env: {
        HOME: home, PATH: home + ":/usr/bin:/bin", LANG: "C.UTF-8", ...env, RILL_CONTEXT_WINDOW: window,
      } });
    assert.equal(result.status, code, result.stderr);
    assert.doesNotMatch(result.stderr, /hidden-config-value|private server diagnostic|synthetic-key/);
    stopped(home);
    return JSON.parse(result.stderr.trim().split("\n").at(-1)!);
  };
  return { home, config, run, requests: () => records(home, "resource-requests") };
}

test("MCP requires explicit configuration and a bounded local allowlist", t => {
  const { home, config, run, requests } = setup(t);
  fixture(home);
  run("PLAIN", 0, [], false);
  assert.equal(readMcpConfig(), undefined);
  assert.throws(() => readMcpConfig("mcp.json"));
  const entry = JSON.parse(readFileSync(config, "utf8")).mcpServers.demo;
  for (const servers of [{}, { demo: entry, more: entry }, { demo: { url: "https://example.invalid" } },
    ...[{ command: "node" }, { allowedTools: [] }, { enabled: false }, { allowedTools: ["*"] },
      { allowedTools: ["lookup", "lookup"] }, { inheritEnv: true }, { timeout: 100 }, { args: ["x".repeat(33000)] }]
      .map(extra => ({ demo: { ...entry, ...extra } }))]) {
    writeFileSync(config, JSON.stringify({ mcpServers: servers }));
    assert.throws(() => readMcpConfig(config), /Invalid MCP/);
  }
  writeFileSync(config, JSON.stringify({ mcpServers: { demo: { ...entry, allowedTools: [] } } }));
  const invalid = spawnSync(launcher, ["model", "--mcp-config", config, "MCP"], {
    cwd: home, env: { ...env, HOME: home, PATH: home + ":/usr/bin:/bin" }, encoding: "utf8",
  });
  assert.equal(invalid.status, 2);
  assert.match(invalid.stderr, /Invalid MCP config/);
  assert.equal(requests().length, 1);
  assert.deepEqual(records(home), []);
});

test("MCP discovers pages, filters names and keeps current permissions on resume", t => {
  const { home, run, requests } = setup(t);
  fixture(home, "reverse", ["lookup", "a-b", "a_b", "x".repeat(90)]);
  const first = run("MCP", 0, ["--new-session"]);
  const [start, reply] = requests();
  const names = start.tools.map((tool: any) => tool.name);
  assert.deepEqual(names.slice(0, 3), ["echo", "mcp__demo__lookup", "mcp__demo__a_b"]);
  assert.equal(new Set(names).size, 5);
  assert.ok(names.every((n: string) => /^[a-zA-Z0-9_]{1,64}$/.test(n)));
  assert.doesNotMatch(JSON.stringify(start), /"private"|NEVER_INJECT_THIS|hidden-config-value|LIME-831/);
  assert.deepEqual(start.tools[1].parameters.required, ["parcel"]);
  assert.equal(start.tools[1].parameters.additionalProperties, false);
  assert.equal(reply.messages.at(-1).tool_call_id, reply.messages.at(-2).tool_calls[0].id);
  assert.match(reply.messages.at(-1).content, /LIME-831/);
  assert.doesNotMatch(reply.system, /LIME-831/);
  const events = records(home);
  assert.equal(events[0].cwd, "/");
  assert.equal(events[0].literal, "$(echo literal)");
  assert.deepEqual(events[0].keys.sort(), ["FIXTURE", "LANG", "PATH"]);
  assert.deepEqual(events.filter(e => e.page).map(e => e.page), ["first", "second"]);
  assert.deepEqual(events.filter(e => e.rejected).map(e => e.code), Array(8).fill(-32601));
  assert.equal(first.mcp.state, "closed");
  run("MCP", 1, ["--session", first.sessionId], false);
  assert.deepEqual(requests()[2].tools.map((t: any) => t.name), ["echo"]);
  assert.match(requests().at(-1).messages.at(-1).content, /Denied/);
  assert.equal(records(home).filter(e => e.call).length, 1);
});

test("MCP rejects unavailable names, invalid arguments and oversized arguments before dispatch", t => {
  const { home, run } = setup(t);
  fixture(home);
  for (const prompt of ["MCP PRIVATE", "MCP INVALID", "MCP HUGE"]) {
    assert.notEqual(run(prompt, 1).toolResults[0].status, "ok");
  }
  assert.equal(records(home).filter(e => e.call).length, 0);
});

test("MCP fails closed on malformed transport, discovery limits and unsupported schemas", async t => {
  const { home } = setup(t);
  await assert.rejects(connectMcp({ name: "demo", command: join(home, "missing"), allowedTools: ["lookup"] },
    new AbortController().signal, () => {}), /connection failed/);
  for (const mode of ["exit", "bad", "oversize", "pages", "many", "duplicate", "schema", "stall"]) {
    const config = readMcpConfig(fixture(home, mode, ["lookup"]))!;
    await assert.rejects(connectMcp(config, new AbortController().signal, () => {}), /MCP/, mode);
    stopped(home);
  }
  assert.equal(records(home).filter(e => e.page && /^\d+$/.test(e.page)).length, 7);
});

test("MCP bounds output and returns errors and links as tool data", t => {
  const { home, run, requests } = setup(t);
  for (const mode of ["error", "large", "link"]) {
    fixture(home, mode);
    const report = run("MCP", mode === "error" ? 1 : 0);
    const text = requests().at(-1).messages.at(-1).content;
    if (mode === "error") {
      assert.equal(report.toolResults[0].status, "error");
      assert.match(text, /parcel missing/);
    } else if (mode === "large") {
      assert.match(text, /truncated output[\s\S]*END/);
      assert.ok(Buffer.byteLength(text) < 21000);
    } else {
      assert.match(text, /omitted/);
      assert.doesNotMatch(text, /secret/);
    }
  }
});

test("MCP tools and results both count against the input budget", t => {
  const { home, run, requests } = setup(t);
  fixture(home, "large");
  const narrow = run("MCP", 1, ["--new-session"], true, "900");
  assert.equal(narrow.modelCalls, 0);
  assert.ok(narrow.context.estimates[0] > narrow.context.inputLimit);
  assert.equal(requests().length, 0);
  const plain = run("PLAIN", 0, ["--new-session"], false, "900");
  assert.ok(plain.context.estimates[0] <= plain.context.inputLimit);
  const large = run("MCP", 1, ["--new-session"], true, "2600");
  assert.deepEqual(requests().map(request => request.kind), ["turn", "turn"]);
  assert.equal(large.modelCalls, 1);
  assert.equal(large.toolCalls, 1);
  const [initial, withResult] = large.context.estimates;
  assert.ok(initial <= large.context.inputLimit && withResult > large.context.inputLimit);
  assert.equal(records(home).filter(e => e.call).length, 1);
});

test("MCP never retries after timeout, protocol failure or losing a completed effect", t => {
  const { home, run, requests } = setup(t);
  for (const [index, mode] of ["rpc", "malformed", "hang", "lost"].entries()) {
    fixture(home, mode);
    const report = run("MCP", 1, ["--new-session"]);
    assert.equal(report.error, "An MCP call may have run without returning a result.");
    assert.equal(records(home).filter(e => e.call).length, index + 1);
    assert.match(JSON.stringify(entries(home, report.sessionId)),
      mode === "hang" ? /timed out\. Outcome unknown/ : /connection or protocol failure\. Outcome unknown/);
    assert.equal(report.modelCalls, 1);
    assert.equal(report.toolResults[0].status, "error");
    if (mode === "lost") {
      run("PLAIN", 0, ["--session", report.sessionId], false);
      assert.match(JSON.stringify(requests().at(-1).messages), /Outcome unknown/);
      assert.equal(readFileSync(join(home, "ledger"), "utf8"), "effect\n");
    }
  }
  assert.equal(records(home).filter(e => e.call).length, 4);
});

test("chat shows MCP scope, cancellation, recovery and session switches", { skip: !hasTmux }, async t => {
  const ui = terminal(t, env);
  const config = fixture(ui.home, "normal", ["lookup", "wait"]);
  const pane = ui.start("mcp", ["--model", deepseek, "--no-suggestions", "--mcp-config", config]);
  await pane.status(/MCP: demo · idle/);
  pane.send("/mcp");
  await pane.waitFor(/unverified.*lookup/);
  writeFileSync(config, "{}");
  pane.send("MCP WAIT");
  await pane.waitFor(/mcp__demo__wait · Running/);
  for (let i = 0; i < 100 && !records(ui.home).some(e => e.call === "wait"); i++) await delay(25);
  assert.ok(records(ui.home).some(e => e.call === "wait"));
  pane.keys("C-c");
  await pane.waitFor(/Tool mcp__demo__wait · Outcome unknown[\s\S]*Turn cancelled\.[\s\S]*Ready/);
  await pane.status(/closed · 2 tool/);
  stopped(ui.home);
  assert.equal(records(ui.home).filter(e => e.call === "wait").length, 1);
  pane.send("MCP");
  const output = await pane.waitFor(/mcp__demo__lookup · Succeeded[\s\S]*MCP_DONE[\s\S]*Ready/);
  assert.match(output, /demo\/lookup.*"parcel":"P7"[\s\S]*LIME-831/);
  assert.doesNotMatch(output, /hidden-config-value|synthetic-key/);
  pane.send("/mcp");
  await pane.waitFor(/lookup → mcp__demo__lookup/);
  pane.send("/new");
  await pane.status(/Session: new/);
  stopped(ui.home);
  pane.send("/exit");
  await pane.waitFor(/Terminal restored, exit 0/);
});
