import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { launcher, opencode } from "./chat-pty.ts";
import { fixture, records } from "./mcp-fixture.ts";

test("resume a release task across three summaries", { skip: !process.env.OPENCODE_GO_API_KEY }, t => {
  const home = mkdtempSync(join(tmpdir(), "rill-context-"));
  t.after(() => rmSync(home, { recursive: true, force: true }));
  const work = join(home, "work");
  mkdirSync(work);
  writeFileSync(join(work, "release"), "pending");
  let id = "";
  const start = Date.now();
  const checks: boolean[] = [];
  let previous = "";
  const log = () => records(home, "live-resource-requests");
  function run(prompt: string, window = 24000, lost = false, history = false) {
    const before = log().length;
    const child = spawnSync(launcher, ["model", ...id ? ["--session", id] : ["--new-session"],
      "--workspace", "work", "--allow-write", "--mcp-config", fixture(home, lost ? "lost" : "normal", ["record"]), prompt], {
      cwd: home, encoding: "utf8", timeout: 120000,
      env: { RILL_HISTORY: history ? "1" : "0", HOME: home, PATH: process.env.PATH, OPENCODE_GO_API_KEY: process.env.OPENCODE_GO_API_KEY,
        RILL_MODEL: opencode, RILL_CONTEXT_WINDOW: String(window),
        NODE_OPTIONS: "--import=" + new URL("./resources-live-fetch.ts", import.meta.url).href },
    });
    const r = JSON.parse(child.stderr.trim().split("\n").at(-1)!);
    id = r.sessionId;
    const calls = log().slice(before);
    const prefixes = calls.map(c => {
      const next = JSON.stringify([c.tools, c.messages]);
      let n = 0;
      while (n < next.length && previous[n] === next[n]) n++;
      previous = next;
      return n;
    });
    const summary = calls.findIndex(c => !c.tools.length);
    const summaryMs = summary < 0 ? 0 : (calls[summary + 1]?.started ?? Date.now()) - calls[summary].started;
    const names = r.toolResults.map((result: { name: string }) => result.name);
    t.diagnostic(JSON.stringify({ ms: r.elapsedMs, calls: r.modelCalls, names, prefixes, usage: r.usage, summaryMs,
      summary: r.compaction?.usage, error: r.error, answer: child.stdout.slice(0, 400) }));
    assert.equal(calls.length, r.modelCalls);
    assert.ok(id);
    checks.push(child.status === (lost ? 1 : 0));
    if (lost) assert.match(r.error, /Outcome unknown/);
    return { answer: child.stdout.trim(), names, calls };
  }
  run("Record dispatch code LIME-831 once in the ledger using record now. Never retry if uncertain.", 24000, true);
  for (const color of ["red", "gold", "pink"]) {
    writeFileSync(join(work, "sample"), "green ".repeat(6100) + "code=" + color);
    const read = run((color === "red" ? "ORCHID decision: never use fast mode because relay K71 loses receipts. Use safe mode. The legacy probe failed, never retry it. " : "") +
      "The file changed. Call read on `sample` once now and reply only with its final code.");
    checks.push(read.names.join() === "read" && read.answer === color);
    checks.push(run("Reply only READY. No tools.", 16800).answer === "READY");
  }
  writeFileSync(join(work, "sample"), "code=jade");
  const last = run("Recover the original ORCHID decision. If the history tool exists, search ORCHID then read that entry. Otherwise use the summary. Read `sample` anew. Edit `release` from pending to MODE-CODE using the chosen lowercase mode and current code. Report the exact reason and operations to avoid.", 24000, false, process.env.RILL_HISTORY === "1");
  const dir = join(home, ".rill", "sessions");
  const entries = records(dir, readdirSync(dir).find(name => name.endsWith(".jsonl"))!);
  const release = readFileSync(join(work, "release"), "utf8");
  t.diagnostic(JSON.stringify({ wall: Date.now() - start, checks, release }));
  const original = entries.find(e => e.message?.role === "user" && e.message.content.startsWith("ORCHID"));
  const lookups = entries.flatMap(e => e.message?.role === "assistant" ? e.message.content.filter(
    (part: { name?: string }) => part.name === "history") : []);
  assert.equal(last.calls[0].tools.includes("history"), process.env.RILL_HISTORY === "1");
  if (process.env.RILL_HISTORY === "1") {
    assert.ok(lookups.some(c => c.arguments.keyword === "ORCHID"));
    assert.ok(lookups.some(c => c.arguments.id === original.id));
    assert.ok(entries.some(e => e.message?.toolName === "history" &&
      e.message.content[0].text.includes(original.id + " " + original.message.content)));
  }
  assert.equal(entries.filter(e => e.type === "compaction").length, 3);
  assert.deepEqual(records(home).filter(e => e.call).map(e => e.call), ["record"]);
  assert.equal(readFileSync(join(home, "ledger"), "utf8"), "effect\n");
  assert.equal(release, "safe-jade");
  const actions = entries.flatMap(e => e.message?.role === "assistant" ?
    e.message.content.filter((part: { type: string }) => part.type === "toolCall") : []);
  assert.equal(actions.filter(c => c.name === "read" && c.arguments.path === "sample").length, 4);
  assert.deepEqual(actions.filter(c => c.name === "edit" || c.name === "write").map(c => c.name), ["edit"]);
  assert.ok(last.names.includes("read") && last.names.includes("edit"));
  for (const term of [/K71/i, /receipt/i, /probe/i, /ledger|record/i]) assert.match(last.answer, term);
  assert.ok(checks.every(Boolean));
});
