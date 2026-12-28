// Scripted latency and count measurements for the experiment report.
// Run with: node tests/measure.ts
import { existsSync } from "node:fs";
import { join } from "node:path";
import {
  clearWorkerConfig, createTask, makeHome, runRouteA, runRouteB, waitUntil, writeWorkerConfig,
  type Home, type Scenario,
} from "./helpers.ts";

const writeOnce: Scenario = { batches: [[{ name: "write", args: { path: "out.txt", content: "task content" } }]] };
const cleanups: (() => void)[] = [];
const fakeT = { after(fn: () => void) { cleanups.push(fn); } } as never;

function median(values: number[]): number {
  const sorted = [...values].sort((a, b) => a - b);
  return sorted[Math.floor(sorted.length / 2)];
}

function observe(h: Home, mode: "A" | "B", runs: number) {
  const results: { startMs: number; requests: number; toolCalls: number; tokens: number }[] = [];
  for (let index = 0; index < runs; index++) {
    const requestId = `measure-${mode}-${index}`;
    const created = createTask(h, `Write the file ${index}`, ["--request-id", requestId, "--expect", "out.txt=task content"]);
    if (created.code !== 0) throw new Error(created.stderr);
    const started = Date.now();
    let waited;
    if (mode === "A") {
      const start = runRouteA(h, ["start", created.json.id, "--workspace", "work", "--allow-write"]);
      if (start.code !== 0) throw new Error(start.stderr);
      waited = runRouteA(h, ["wait", created.json.id, "--timeout", "20000"]);
    } else {
      const enqueue = runRouteB(h, ["enqueue", "--workspace", "work", "--request-id", requestId,
        "--expect", "out.txt=task content", `Write the file ${index}`]);
      if (enqueue.code !== 0) throw new Error(enqueue.stderr);
      waited = runRouteB(h, ["wait", "--request-id", requestId, "--timeout", "20000"]);
    }
    const elapsed = Date.now() - started;
    if (waited.code !== 0) throw new Error(waited.stderr);
    const turn = mode === "A" ? waited.json.attempt.turn : waited.json.rill.attempt.turn;
    results.push({ startMs: elapsed, requests: turn?.modelCalls ?? 0, toolCalls: turn?.toolCalls ?? 0, tokens: turn?.total ?? 0 });
  }
  return {
    runs: results,
    medianStartMs: median(results.map(item => item.startMs)),
    requests: results[0]?.requests ?? 0,
    toolCalls: results[0]?.toolCalls ?? 0,
    tokens: results[0]?.tokens ?? 0,
  };
}

const output: Record<string, unknown> = {};

{
  const h = makeHome(fakeT, writeOnce);
  output.routeA = observe(h, "A", 3);
}
{
  const h = makeHome(fakeT, writeOnce);
  const hostStart = Date.now();
  const host = runRouteB(h, ["host-start", "--allow-write"]);
  if (host.code !== 0) throw new Error(host.stderr);
  output.routeB = {
    hostStartMs: Date.now() - hostStart,
    hostPid: host.json.pid,
    ...observe(h, "B", 3),
  };
  runRouteB(h, ["host-stop"]);
}
{
  // Recovery after the real lock wait: kill after rename, resume, complete.
  const h = makeHome(fakeT, writeOnce);
  const created = createTask(h, "Recovery", ["--request-id", "measure-rec-a", "--expect", "out.txt=task content"]);
  if (created.code !== 0) throw new Error(created.stderr);
  const signal = join(h.home, "killed");
  writeWorkerConfig(h, { killMode: "after-rename", signalFile: signal });
  const start = runRouteA(h, ["start", created.json.id, "--workspace", "work", "--allow-write"]);
  if (start.code !== 0) throw new Error(start.stderr);
  waitUntil(() => existsSync(signal), 20_000, "kill signal");
  clearWorkerConfig(h);
  const resumed = Date.now();
  const again = runRouteA(h, ["start", created.json.id, "--workspace", "work", "--allow-write"]);
  if (again.code !== 0) throw new Error(again.stderr);
  const waited = runRouteA(h, ["wait", created.json.id, "--timeout", "40000"]);
  if (waited.code !== 0) throw new Error(waited.stderr);
  output.routeARecovery = { resumeToCompleteMs: Date.now() - resumed, state: waited.json.state, reason: waited.json.reason };
}
{
  const h = makeHome(fakeT, writeOnce);
  const host = runRouteB(h, ["host-start", "--allow-write"]);
  if (host.code !== 0) throw new Error(host.stderr);
  const signal = join(h.home, "killed");
  writeWorkerConfig(h, { killMode: "after-rename", signalFile: signal });
  const enqueued = runRouteB(h, ["enqueue", "--workspace", "work", "--request-id", "measure-rec-b",
    "--expect", "out.txt=task content", "Recovery"]);
  if (enqueued.code !== 0) throw new Error(enqueued.stderr);
  waitUntil(() => existsSync(signal), 20_000, "kill signal");
  const recoveredAt = Date.now();
  const waited = runRouteB(h, ["wait", "--request-id", "measure-rec-b", "--timeout", "40000"]);
  if (waited.code !== 0) throw new Error(waited.stderr);
  output.routeBRecovery = {
    killToTerminalMs: Date.now() - recoveredAt,
    outcome: waited.json.durable.outcome.status,
    state: waited.json.rill.state,
    requests: waited.json.rill.attempt.turn?.modelCalls ?? 0,
  };
  runRouteB(h, ["host-stop"]);
}
for (const cleanup of cleanups) cleanup();
console.log(JSON.stringify(output, null, 2));
