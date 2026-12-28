import assert from "node:assert/strict";
import { chmodSync, existsSync, linkSync, mkdirSync, mkdtempSync, readFileSync, readdirSync,
  rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { test, type TestContext } from "node:test";
import { CURRENT_SQLITE_SCHEMA_VERSION } from "@earendil-works/pi-durable/storage/sqlite";
import { cancelTask, createTask, listTasks, readTask, runTask } from "../src/task.ts";
import { journal, type Attempt } from "../src/task-evidence.ts";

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
  return { home, dir, input, file: (id: string) => join(dir, id + ".sqlite") };
}

test("simultaneous identical submissions publish one custom task and no generation", async t => {
  const { input, dir, file } = setup(t);
  const replies = await Promise.all(Array.from({ length: 10 }, () => createTask(input)));
  assert.equal(replies.filter(r => r.created).length, 1);
  assert.equal(new Set(replies.map(r => r.view.id)).size, 1);
  const { id } = replies[0].view;
  assert.equal(readdirSync(dir).filter(n => n.endsWith(".sqlite")).length, 1);
  const db = new DatabaseSync(file(id), { readOnly: true });
  assert.deepEqual(db.prepare("SELECT kind FROM tasks").all().map(row => row.kind), ["rill.task"]);
  assert.equal(db.prepare("SELECT count(*) AS n FROM entries").get()!.n, 0);
  db.close();
  assert.equal((await cancelTask(id)).durable.outcome, "aborted");
  assert.equal((await createTask(input)).view.state, "cancelled");
});

test("a schema 2 database migrates on the first writer and preserves its task", async t => {
  const { input, file } = setup(t);
  const { view } = await createTask(input);
  const path = file(view.id);
  // Version 2 stores the indexed strings as JSON string literals.
  const db = new DatabaseSync(path);
  db.exec(`UPDATE tasks SET kind=json_quote(kind);
    UPDATE documents SET kind=json_quote(kind), key_value=CASE WHEN key_value IS NULL THEN NULL ELSE json_quote(key_value) END;
    UPDATE durable_schema SET version=2`);
  db.close();
  const bytes = readFileSync(path);
  assert.deepEqual(await readTask(view.id), view);
  assert.deepEqual(readFileSync(path), bytes);
  assert.equal((await cancelTask(view.id)).requestId, input.requestId);
  const migrated = new DatabaseSync(path, { readOnly: true });
  assert.equal(migrated.prepare("SELECT version FROM durable_schema").get()!.version, CURRENT_SQLITE_SCHEMA_VERSION);
  migrated.close();
  assert.equal((await readTask(view.id)).state, "cancelled");
});

for (const [scenario, damage] of [
  ["newer SQLite schema", "UPDATE durable_schema SET version=9000"],
  ["failed migration", "UPDATE durable_schema SET version=2; UPDATE tasks SET kind='invalid JSON'"],
  ["invalid input", "UPDATE tasks SET record=json_set(record,'$.input.goal',42)"],
  ["invalid checkpoint", "UPDATE tasks SET record=json_set(record,'$.state.checkpoint.phase','broken')"],
  ["missing record", "DELETE FROM tasks"],
] as const) {
  test(scenario + " blocks execution and leaves the original bytes intact", async t => {
    const { input, file } = setup(t);
    const { view: { id } } = await createTask(input);
    const db = new DatabaseSync(file(id));
    db.exec(damage);
    db.close();
    const bytes = readFileSync(file(id));
    await assert.rejects(readTask(id));
    await assert.rejects(runTask(id, { command: "run", workspace: null, commands: [], write: false }, () => assert.fail()));
    assert.equal((await listTasks())[0].state, "damaged");
    assert.deepEqual(readFileSync(file(id)), bytes);
  });
}

test("a development JSONL task reserves its request ID without running old code", async t => {
  const { input, dir } = setup(t);
  mkdirSync(dir, { recursive: true, mode: 0o700 });
  const path = join(dir, "aaaa00001111.jsonl");
  const bytes = JSON.stringify({ type: "task", ...input }) + "\n";
  writeFileSync(path, bytes, { mode: 0o600 });
  await assert.rejects(createTask(input), /Legacy task/);
  assert.equal((await listTasks())[0].state, "legacy");
  assert.ok((await createTask({ ...input, requestId: "other" })).created);
  assert.equal(readFileSync(path, "utf8"), bytes);
});

test("private modes and unlinked databases are required", async t => {
  const { input, dir, file } = setup(t);
  const { view: { id } } = await createTask(input);
  chmodSync(dir, 0o755);
  await assert.rejects(readTask(id), /private/);
  chmodSync(dir, 0o700);
  chmodSync(file(id), 0o644);
  await assert.rejects(readTask(id), /private/);
  chmodSync(file(id), 0o600);
  symlinkSync(file(id), file("aaaaaaaaaaaa"));
  await assert.rejects(readTask("aaaaaaaaaaaa"), /links/);
  linkSync(file(id), file("bbbbbbbbbbbb"));
  await assert.rejects(readTask(id), /links/);
  await assert.rejects(readTask("../tasks"), /ID/);
});

test("an interrupted transaction never publishes a partial task update", async t => {
  const { input, file } = setup(t);
  const { view } = await createTask(input);
  const db = new DatabaseSync(file(view.id));
  db.exec("BEGIN IMMEDIATE; DELETE FROM tasks");
  db.close();
  assert.deepEqual(await readTask(view.id), view);
  assert.ok(existsSync(file(view.id)));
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
