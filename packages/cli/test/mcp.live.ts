import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { once } from "node:events";
import { mkdtempSync, readFileSync, rmSync, symlinkSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { launcher, opencode } from "./chat-pty.ts";
import { fixture, records } from "./mcp-fixture.ts";

test("live MCP lookup, restricted write, cancellation and resume", {
  skip: !process.env.OPENCODE_GO_API_KEY, timeout: 240000,
}, async t => {
  const home = mkdtempSync(join(tmpdir(), "rill-live-mcp-"));
  t.after(() => rmSync(home, { recursive: true, force: true }));
  symlinkSync(process.execPath, join(home, "node"));
  const env = { HOME: home, PATH: home + ":/usr/bin:/bin", LANG: "C.UTF-8",
    NODE_OPTIONS: "--import=" + new URL("./resources-live-fetch.ts", import.meta.url).href,
    OPENCODE_GO_API_KEY: process.env.OPENCODE_GO_API_KEY };
  const trace = join(home, "trace");
  const requests = () => records(home, "live-resource-requests");
  async function run(prompt: string, session?: string, cancel = false) {
    const before = requests().length;
    const args = ["model", "--model", opencode, ...(session ? ["--session", session] : ["--new-session"]),
      ...(!session || cancel ? ["--mcp-config", fixture(home, "normal", cancel ? ["wait"] : ["lookup", "record"])] : []),
      prompt];
    const child = spawn(session ? launcher : "strace", session ? args :
      ["-f", "-e", "trace=%file,execve", "-o", trace, launcher, ...args], { env, cwd: home, timeout: 70000 });
    let err = "", out = "";
    child.stderr.on("data", data => err += data);
    child.stdout.on("data", data => out += data);
    let timer: NodeJS.Timeout | undefined;
    if (cancel) timer = setInterval(() => {
      if (records(home).some(e => e.call === "wait")) {
        clearInterval(timer);
        child.kill("SIGINT");
      }
    }, 30);
    const [code] = await once(child, "close");
    if (timer) clearInterval(timer);
    assert.equal(code, cancel ? 130 : 0, err.slice(-1700));
    const report = JSON.parse(err.trim().split("\n").at(-1)!);
    const logged = requests().slice(before);
    t.diagnostic(JSON.stringify({ model: report.model, requests: logged.length, calls: report.toolResults,
      reason: report.reason, usage: report.usage, elapsedMs: report.elapsedMs }));
    assert.equal(logged.length, report.modelCalls);
    for (const event of records(home)) if (event.pid) assert.throws(() => process.kill(event.pid, 0), { code: "ESRCH" });
    return { report, logged, out };
  }
  const first = await run("Find the current dispatch code for parcel P7 and record that code in the test ledger. Reply with the receipt ID.");
  assert.match(first.out, /R-914/);
  assert.deepEqual(first.logged[0].tools, ["echo", "mcp__demo__lookup", "mcp__demo__record"]);
  assert.doesNotMatch(JSON.stringify(first.logged[0]), /LIME-831|hidden-config-value|NEVER_INJECT_THIS/);
  assert.match(JSON.stringify(first.logged.at(-1).messages), /LIME-831/);
  assert.equal(readFileSync(join(home, "ledger"), "utf8"), "LIME-831\n");
  assert.doesNotMatch(readFileSync(trace, "utf8"), /\/\.pi(?:\/|")|\/bin\/pi"/);
  const id = first.report.sessionId;
  assert.ok(id);
  const cancelled = await run("Start waiting for the synthetic parcel queue using the available wait tool now.", id, true);
  assert.match(cancelled.report.error, /Outcome unknown/);
  const resumed = await run("Return only the receipt ID from the completed ledger entry earlier. Do not perform any action.", id);
  assert.match(resumed.out, /R-914/);
  assert.deepEqual(resumed.logged[0].tools, ["echo"]);
  assert.deepEqual(records(home).filter(e => e.call).map(e => e.call), ["lookup", "record", "wait"]);
  assert.equal(readFileSync(join(home, "ledger"), "utf8"), "LIME-831\n");
});
