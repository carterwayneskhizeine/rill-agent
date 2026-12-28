// One real-model run of a saved task, by hand, not part of npm test: the
// owner's acceptance list asks for a synthetic file task executed with
// opencode-go/deepseek-v4.1-flash and an independent verification. The test
// reads the result file itself and reports model requests, tool calls, token
// use and elapsed time.
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";

const launcher = fileURLToPath(new URL("../../../rill", import.meta.url));
const opencode = "opencode-go/deepseek-v4.1-flash";
const goal = "Create the file checklist.md in the workspace. Its content must be exactly the three lines: prepare, verify, done — one word per line, in that order, with a trailing newline after the last word. Then stop.";

test("a saved file task completes with the real model and an --expect check", { skip: !process.env.OPENCODE_GO_API_KEY }, t => {
  const home = mkdtempSync(join(tmpdir(), "rill-task-live-"));
  t.after(() => {
    spawnSync(launcher, ["runtime", "stop"], { env: { HOME: home, PATH: process.env.PATH }, timeout: 5000 });
    rmSync(home, { recursive: true, force: true });
  });
  const work = join(home, "work");
  mkdirSync(work);
  const content = "prepare\nverify\ndone\n";
  const created = spawnSync(launcher, ["task", "create", "--workspace", "work",
    "--expect", "checklist.md=" + content, goal], {
    cwd: home, encoding: "utf8", timeout: 30000, env: { HOME: home, PATH: process.env.PATH },
  });
  assert.equal(created.status, 0, created.stderr);
  const id = JSON.parse(created.stdout).id;

  const start = Date.now();
  const run = spawnSync(launcher, ["task", "run", id, "--workspace", "work", "--allow-write",
    "--model", opencode], {
    cwd: home, encoding: "utf8", timeout: 180000,
    env: { HOME: home, PATH: process.env.PATH, OPENCODE_GO_API_KEY: process.env.OPENCODE_GO_API_KEY },
  });
  const elapsed = Date.now() - start;
  const report = JSON.parse(run.stderr.trim().split("\n").at(-1)!);
  assert.equal(run.status, 0, run.stderr);
  assert.equal(report.state, "complete");
  assert.equal(report.outcome, "passed");

  // Independent verification: the test reads the file itself.
  assert.equal(readFileSync(join(work, "checklist.md"), "utf8"), content);

  // The record links the session and the turn summary.
  assert.ok(report.session);
  assert.ok(report.turn);
  console.log(JSON.stringify({
    id, model: report.turn.model, requests: report.turn.modelCalls,
    toolCalls: report.turn.toolCalls, tokens: report.turn.total,
    elapsedMs: elapsed, turnMs: report.turn.elapsedMs, input: report.turn.input, output: report.turn.output,
    cacheRead: report.turn.cacheRead, cacheWrite: report.turn.cacheWrite,
  }, null, 1));
});
