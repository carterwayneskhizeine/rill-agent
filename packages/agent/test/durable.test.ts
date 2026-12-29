import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test, type TestContext } from "node:test";
import { BACKGROUND_CONTEXT as ctx } from "@earendil-works/chord/context";
import { openRuntime } from "../../cli/src/runtime-server.ts";
import { doubts, hash, journal, markUnfinishedCalls, type Attempt } from "../src/task-evidence.ts";

function setup(t: TestContext) {
  const home = mkdtempSync(join(tmpdir(), "rill-durable-db-"));
  const old = process.env.HOME;
  process.env.HOME = home;
  t.after(() => {
    if (old === undefined) delete process.env.HOME;
    else process.env.HOME = old;
    rmSync(home, { recursive: true, force: true });
  });
  const dir = join(home, ".rill", "tasks");
  const input = { goal: "Test", requestId: "test", cwd: home, workspace: null, check: null };
  return { home, dir, input, db: join(home, "runtime.sqlite") };
}

test("simultaneous admissions deduplicate and atomically assign a separate worker conversation", async t => {
  const { input, db } = setup(t);
  const runtime = await openRuntime(db);
  const { tasks, conversations } = runtime;
  try {
    const replies = await Promise.all(Array.from({ length: 4 }, () => tasks.createTask(input)));
    assert.equal(replies.filter(reply => reply.created).length, 1);
    assert.equal(new Set(replies.map(reply => reply.view.id)).size, 1);
    const { id, conversation } = replies[0].view;
    const root = await conversations.harness.root(ctx);
    assert.notEqual(conversation, String(root.id));
    const counts = await conversations.harness.commit(async tx => ({
      workers: (await tx.scanConversations({ ownerConversationId: root.id }, 10)).items.length,
      generation: (await tx.scanTasks({ kind: "pi.generation" }, 10)).items.length,
    }), ctx);
    assert.deepEqual(counts, { workers: 1, generation: 0 });
    assert.equal((await tasks.cancelTask(id)).durable.outcome, "aborted");
  } finally {
    await conversations.harness.close(ctx);
  }
  const reopened = await openRuntime(db);
  try {
    assert.equal((await reopened.tasks.createTask(input)).view.state, "cancelled");
  } finally { await reopened.conversations.harness.close(ctx); }
});

test("legacy JSONL and SQLite prevent repeated admission and remain untouched", async t => {
  const { input, dir, db } = setup(t);
  mkdirSync(dir, { recursive: true, mode: 0o700 });
  const path = join(dir, "aaaa00001111.jsonl");
  const bytes = JSON.stringify({ type: "task", ...input }) + "\n";
  writeFileSync(path, bytes, { mode: 0o600 });
  const oldId = "old-sqlite-id";
  const oldSqlite = join(dir, hash(oldId).slice(0, 12) + ".sqlite");
  writeFileSync(oldSqlite, "archival placeholder", { mode: 0o600 });
  const runtime = await openRuntime(db);
  try {
    await assert.rejects(runtime.tasks.createTask(input), /Archived task/);
    await assert.rejects(runtime.tasks.createTask({ ...input, requestId: oldId }), /Archived task/);
    assert.deepEqual((await runtime.tasks.listTasks()).map(task => task.state), ["legacy", "legacy"]);
    assert.equal(readFileSync(oldSqlite, "utf8"), "archival placeholder");
    assert.ok((await runtime.tasks.createTask({ ...input, requestId: "other" })).created);
    assert.equal(readFileSync(path, "utf8"), bytes);
  } finally { await runtime.conversations.harness.close(ctx); }
});

test("a fresh call ID cannot repeat the same successful MCP operation", async () => {
  const attempt: Attempt = { attempt: 1, started: "now", check: null, effects: [], calls: [], turn: null };
  const current = journal(attempt, [], async () => {}, () => {}).tools;
  const request = { id: "first", name: "mcp__demo__record", args: { code: "secret text" } };
  await current.beforeCall!(request);
  await current.afterCall!(request, { status: "ok" });
  assert.ok(!JSON.stringify(attempt).includes("secret text"));
  const next = journal({ ...attempt, calls: [], attempt: 2 }, [attempt], async () => {}, () => {}).tools;
  assert.equal((await next.beforeCall!({ ...request, id: "second" }))?.block, true);
});


test("task evidence keeps interrupted shell calls unknown and blocks a confirmed command even with a new timeout", async () => {
  const attempt: Attempt = { attempt: 1, started: "now", check: null, effects: [], calls: [], turn: null };
  let saved: Attempt | undefined;
  const { tools } = journal(attempt, [], async () => { saved = structuredClone(attempt); }, () => {});
  const request = { id: "first", name: "bash", args: { command: "cat report.txt", timeout: 3 } };
  await tools.beforeCall!(request);
  assert.equal(saved?.calls[0].phase, "started");
  assert.ok(saved);
  markUnfinishedCalls(saved);
  assert.match(doubts(saved)[0], /shell command/);
  await tools.afterCall!(request, { status: "ok" });
  const next = journal({ ...attempt, calls: [], attempt: 2 }, [attempt], async () => {}, () => {}).tools;
  assert.equal((await next.beforeCall!({ ...request, id: "second", args: { ...request.args, timeout: 5 } }))?.block, true);
  const denied = { id: "denied", name: "bash", args: { command: "cat another-file.txt" } };
  await tools.beforeCall!(denied);
  await tools.afterCall!(denied, { status: "error", denied: true });
  assert.deepEqual(doubts(attempt), []);
});
