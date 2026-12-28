// In-process test of the check before session writes. The launcher tests in
// task.test.ts start `rill task` in child processes; this one runs the task
// runner here with the scripted provider, so the moment another process
// takes the attempt over is exact: between one model request and the next.
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { runTask } from "../../agent/src/task.ts";
import { createTask, processOwner, updateTask } from "../../agent/src/task-store.ts";
import type { TurnEvent } from "../../agent/src/execute.ts";
import { scriptedProvider } from "./task-provider.ts";

test("a process that lost the attempt writes nothing more to the session or the task record", async t => {
  const home = mkdtempSync(join(tmpdir(), "rill-task-owner-"));
  const umask = process.umask(0o077);
  const names = ["HOME", "DEEPSEEK_API_KEY", "TASK_SCENARIO", "TASK_REQUESTS", "TASK_HOLD"] as const;
  const saved = Object.fromEntries(names.map(name => [name, process.env[name]]));
  const realFetch = globalThis.fetch;
  t.after(() => {
    for (const name of names) {
      if (saved[name] === undefined) delete process.env[name];
      else process.env[name] = saved[name];
    }
    globalThis.fetch = realFetch;
    process.umask(umask);
    rmSync(home, { recursive: true, force: true });
  });
  // The store and the session directory read HOME at call time.
  process.env.HOME = home;
  process.env.DEEPSEEK_API_KEY ??= "test-key";
  process.env.TASK_SCENARIO = "writeOnce";
  delete process.env.TASK_REQUESTS;
  delete process.env.TASK_HOLD;
  const workspace = join(home, "work");
  mkdirSync(workspace);
  const { id } = await createTask({
    goal: "Write the file", workspace, cwd: home,
    check: { expect: [{ path: "out.txt", content: "task content" }], command: null },
  });
  // The second model request follows the write. Park it, so the takeover
  // happens between the tool result and the model's final reply.
  const provider = scriptedProvider();
  const parked = Promise.withResolvers<void>();
  const released = Promise.withResolvers<void>();
  let requests = 0;
  globalThis.fetch = async (url, init) => {
    if (++requests === 2) { parked.resolve(); await released.promise; }
    return provider(url, init);
  };
  const events: TurnEvent[] = [];
  const running = runTask(id, { command: "run", workspace, write: true, commands: [], model: "deepseek/deepseek-flash" },
    event => { events.push(event); });
  await Promise.race([parked.promise, running.then(outcome => {
    throw new Error("The turn ended before its second model request: " + JSON.stringify(outcome));
  })]);
  const sessions = join(home, ".rill", "sessions");
  const name = readdirSync(sessions).find(item => item.endsWith(".jsonl"))!;
  const taskFile = join(home, ".rill", "tasks", id + ".jsonl");
  const sessionBefore = readFileSync(join(sessions, name));
  // The turn saved its prompt, the tool call and the tool result so far.
  assert.ok(sessionBefore.toString().trim().split("\n").length >= 5);
  // Another process ends attempt 1 and starts attempt 2, as a resume does.
  await updateTask(id, () => ({ records: [
    { type: "finished", attempt: 1, outcome: "interrupted",
      reason: "The attempt was interrupted and its check did not pass.", check: null, turn: null },
    { type: "started", attempt: 2, owner: processOwner() },
  ], value: undefined }));
  const taskAfter = readFileSync(taskFile);
  // The model's final reply reaches the process that lost the attempt.
  released.resolve();
  const outcome = await running;
  assert.deepEqual(readFileSync(join(sessions, name)), sessionBefore, "the session got no entry after the takeover");
  assert.deepEqual(readFileSync(taskFile), taskAfter, "the task record got no entry after the takeover");
  const refusals = events.flatMap(event => event.type === "rejected" ? [event.error] : []);
  assert.deepEqual(refusals, ["Rill no longer owns this task attempt. Stop and inspect rill task show."]);
  assert.equal(events.some(event => event.type === "finish"), false);
  // The command reports the task as its records stand: attempt 2 is running
  // elsewhere, and this process's attempt ended interrupted, which is 130.
  assert.equal(outcome.attempt, 1);
  assert.equal(outcome.state, "running");
  assert.equal(outcome.outcome, "interrupted");
  assert.equal(outcome.exitCode, 130);
});
