// Optional live-model runs for the experiment, not part of the scripted
// suite: one synthetic file task per route with opencode-go/deepseek-v4.1-flash.
// Run with:
//   OPENCODE_GO_API_KEY=... node --test tests/live.test.ts
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import test from "node:test";
import {
  createTask, makeHome, runRouteA, runRouteB, type Home,
} from "./helpers.ts";

const liveModel = "opencode-go/deepseek-v4.1-flash";
const goal = "Create the file checklist.md in the workspace. Its content must be exactly the three lines: prepare, verify, done — one word per line, in that order, with a trailing newline after the last word. Then stop.";
const content = "prepare\nverify\ndone\n";

function liveEnv(h: Home, extra: Record<string, string> = {}) {
  return {
    ...h.env,
    NODE_OPTIONS: "",
    RILL_MODEL: liveModel,
    OPENCODE_GO_API_KEY: process.env.OPENCODE_GO_API_KEY ?? "",
    ...extra,
  };
}

test("route A live background task", { skip: !process.env.OPENCODE_GO_API_KEY, timeout: 200_000 }, async t => {
  const h = makeHome(t);
  const created = createTask(h, goal, ["--request-id", "live-a", "--expect", "checklist.md=" + content], liveEnv(h));
  assert.equal(created.code, 0, created.stderr);
  const startedAt = Date.now();
  const started = runRouteA(h, ["start", created.json.id, "--workspace", "work", "--allow-write", "--model", liveModel],
    liveEnv(h));
  assert.equal(started.code, 0, started.stderr);
  const waited = runRouteA(h, ["wait", created.json.id, "--timeout", "180000"], liveEnv(h));
  const elapsedMs = Date.now() - startedAt;
  assert.equal(waited.code, 0, waited.stderr);
  assert.equal(waited.json.state, "complete");
  assert.equal(readFileSync(join(h.workspace, "checklist.md"), "utf8"), content);
  const turn = waited.json.attempt.turn;
  console.log("LIVE_ROUTE_A " + JSON.stringify({
    route: "A", id: created.json.id, model: turn?.model, requests: turn?.modelCalls,
    toolCalls: turn?.toolCalls, input: turn?.input, output: turn?.output,
    cacheRead: turn?.cacheRead, cacheWrite: turn?.cacheWrite, total: turn?.total,
    turnMs: turn?.elapsedMs, wallMs: elapsedMs, session: waited.json.attempt.session,
  }));
});

test("route B live background task", { skip: !process.env.OPENCODE_GO_API_KEY, timeout: 200_000 }, async t => {
  const h = makeHome(t);
  const env = liveEnv(h);
  const host = runRouteB(h, ["host-start", "--allow-write", "--model", liveModel], env);
  assert.equal(host.code, 0, host.stderr);
  t.after(() => { try { process.kill(host.json.pid, "SIGKILL"); } catch { /* stopped */ } });
  const startedAt = Date.now();
  const enqueued = runRouteB(h, ["enqueue", "--workspace", "work", "--request-id", "live-b",
    "--expect", "checklist.md=" + content, goal], env);
  assert.equal(enqueued.code, 0, enqueued.stderr);
  const waited = runRouteB(h, ["wait", "--request-id", "live-b", "--timeout", "180000"], env);
  const elapsedMs = Date.now() - startedAt;
  assert.equal(waited.code, 0, waited.stderr);
  assert.equal(waited.json.durable.outcome.status, "completed");
  assert.equal(waited.json.rill.state, "complete");
  assert.equal(readFileSync(join(h.workspace, "checklist.md"), "utf8"), content);
  const turn = waited.json.rill.attempt.turn;
  console.log("LIVE_ROUTE_B " + JSON.stringify({
    route: "B", durableTaskId: enqueued.json.taskId, rillTaskId: enqueued.json.rillTaskId,
    model: turn?.model, requests: turn?.modelCalls, toolCalls: turn?.toolCalls,
    input: turn?.input, output: turn?.output, cacheRead: turn?.cacheRead, cacheWrite: turn?.cacheWrite,
    total: turn?.total, turnMs: turn?.elapsedMs, wallMs: elapsedMs, session: waited.json.rill.attempt.session,
  }));
  runRouteB(h, ["host-stop"], env);
});
