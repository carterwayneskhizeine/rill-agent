// Unit tests for the task store: create/dedupe, damage rules, fencing,
// concurrency, lock takeover and state derivation. No model, no tool, no
// child process — the launcher tests in packages/cli/test/task.test.ts cover
// the end-to-end behavior.
import assert from "node:assert/strict";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, statSync,
  writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { tmpdir } from "node:os";
import { basename, dirname, join } from "node:path";
import { test } from "node:test";
import { createTask, listTasks, processOwner, readTask, registerTaskUpgrade, taskFormatVersion, TaskStoreError,
  tempArtifact, updateTask, type TaskRecord, type TaskUpgrade } from "../src/task-store.ts";

// The store reads HOME at call time, so each test points it at a fresh
// directory before calling in.
function fresh(t: typeof test extends never ? never : { after(cb: () => void): void }) {
  const home = mkdtempSync(join(tmpdir(), "rill-store-"));
  t.after(() => { process.env.HOME = undefined; rmSync(home, { recursive: true, force: true }); });
  process.env.HOME = home;
  return {
    home,
    dir: join(home, ".rill", "tasks"),
    file: (id: string) => join(home, ".rill", "tasks", id + ".jsonl"),
    goal: (n: number) => `Goal number ${n}`,
  };
}

test("create writes one header, and the same request ID returns the same task", async t => {
  const { dir, goal } = fresh(t);
  const first = await createTask({ requestId: "rid", goal: goal(1), workspace: null, cwd: dir, check: null });
  const again = await createTask({ requestId: "rid", goal: goal(1), workspace: null, cwd: dir, check: null });
  assert.equal(again.id, first.id);
  assert.equal(again.created, false);
  assert.equal(readdirSync(dir).length, 1);
  await assert.rejects(
    createTask({ requestId: "rid", goal: goal(2), workspace: null, cwd: dir, check: null }),
    (error: TaskStoreError) => error instanceof TaskStoreError && /other content/.test(error.message));
  // Nothing was written by the refusal.
  const records = readFileSync(join(dir, first.id + ".jsonl"), "utf8").trim().split("\n");
  assert.equal(records.length, 1);
  assert.equal(statSync(join(dir, first.id + ".jsonl")).mode & 0o777, 0o600);
});

test("a derived request ID makes repeated identical creates idempotent", async t => {
  const { home, dir } = fresh(t);
  const a = await createTask({ goal: "Same", workspace: null, cwd: dir, check: null });
  const b = await createTask({ goal: "Same", workspace: null, cwd: dir, check: null });
  assert.equal(b.id, a.id);
  assert.equal(b.created, false);
  const c = await createTask({ goal: "Other", workspace: null, cwd: dir, check: null });
  assert.notEqual(c.id, a.id);
  // The check is part of the content.
  const d = await createTask({ goal: "Same", workspace: null, cwd: dir,
    check: { expect: [{ path: "f", content: "x" }], command: null } });
  assert.notEqual(d.id, a.id);
});

// A task without a workspace is created for one directory: its files are
// relative to that directory. The same goal in another directory is another
// task, and an explicit request ID is refused when only the directory differs.
test("a task without a workspace belongs to the directory it was created in", async t => {
  const { home, dir } = fresh(t);
  const elsewhere = join(home, "elsewhere");
  mkdirSync(elsewhere);
  const here = await createTask({ goal: "Same", workspace: null, cwd: dir, check: null });
  const there = await createTask({ goal: "Same", workspace: null, cwd: elsewhere, check: null });
  assert.notEqual(there.id, here.id);
  assert.equal(readTask(here.id).cwd, dir);
  // An explicit request ID with the same goal from another directory.
  await assert.rejects(createTask({ requestId: "rid", goal: "Same", workspace: null, cwd: dir, check: null })
    .then(() => createTask({ requestId: "rid", goal: "Same", workspace: null, cwd: elsewhere, check: null })),
    (error: TaskStoreError) => error instanceof TaskStoreError && error.kind === "refused" &&
      /belongs to one directory/.test(error.message));
  // With a workspace the directory of the command does not matter: the task
  // runs against the workspace.
  const workspace = join(home, "work");
  mkdirSync(workspace);
  const first = await createTask({ requestId: "rid-w", goal: "Same", workspace, cwd: dir, check: null });
  const second = await createTask({ requestId: "rid-w", goal: "Same", workspace, cwd: elsewhere, check: null });
  assert.equal(second.id, first.id);
  assert.equal(second.created, false);
});

// A header the reader would refuse must never be written: the file would be
// damaged from its first line and no command could read it again.
test("create refuses an invalid request ID or an empty goal and writes nothing", async t => {
  const { dir } = fresh(t);
  const refused = (error: TaskStoreError) => error instanceof TaskStoreError && error.kind === "usage";
  await assert.rejects(createTask({ requestId: "has a space", goal: "G", workspace: null, cwd: dir, check: null }), refused);
  await assert.rejects(createTask({ requestId: "", goal: "G", workspace: null, cwd: dir, check: null }), refused);
  await assert.rejects(createTask({ requestId: "x".repeat(129), goal: "G", workspace: null, cwd: dir, check: null }), refused);
  await assert.rejects(createTask({ requestId: "标识-1", goal: "G", workspace: null, cwd: dir, check: null }), refused);
  await assert.rejects(createTask({ goal: "   \n", workspace: null, cwd: dir, check: null }), refused);
  // The header's own limits are checked here too: more expected files than a
  // record can hold, and an empty check command, would write an unreadable file.
  const expects = Array.from({ length: 17 }, (_, index) => ({ path: `f${index}.txt`, content: "x" }));
  await assert.rejects(createTask({ goal: "G", workspace: dir, cwd: dir, check: { expect: expects, command: null } }),
    (error: TaskStoreError) => error instanceof TaskStoreError && /at most 16 files/.test(error.message));
  await assert.rejects(createTask({ goal: "G", workspace: dir, cwd: dir, check: { expect: [], command: "  " } }),
    (error: TaskStoreError) => error instanceof TaskStoreError && /not empty/.test(error.message));
  await assert.rejects(createTask({ goal: "G", workspace: dir, cwd: dir,
    check: { expect: [], command: "x".repeat(1025) } }), refused);
  assert.equal(existsSync(dir) ? readdirSync(dir).length : 0, 0, "no refused create wrote a file");
  // The longest valid ID is accepted and the file reads back.
  const { id } = await createTask({ requestId: "x".repeat(128), goal: "G", workspace: null, cwd: dir, check: null });
  assert.equal(readTask(id).requestId, "x".repeat(128));
});

test("damaged files are refused without changing bytes: bad JSON, gaps, unknown type, wrong ID", async t => {
  const { dir, file } = fresh(t);
  const { id } = await createTask({ requestId: "rid", goal: "G", workspace: null, cwd: dir, check: null });
  const path = file(id);
  const good = readFileSync(path);
  const damaged: [string, string][] = [
    ["bad JSON", "{not json\n"],
    ["gap in seq", (good.toString().trim() + "\n" + JSON.stringify({ type: "started", attempt: 1,
      owner: processOwner(), seq: 3, time: "2026-01-01T00:00:00Z" }) + "\n")],
    ["unknown type", (good.toString().trim() + "\n" + JSON.stringify({ type: "mystery", seq: 2,
      time: "2026-01-01T00:00:00Z" }) + "\n")],
  ];
  for (const [name, bytes] of damaged) {
    writeFileSync(path, bytes);
    const before = readFileSync(path);
    assert.throws(() => readTask(id), (error: TaskStoreError) =>
      error instanceof TaskStoreError && error.kind === "damaged", name);
    assert.deepEqual(readFileSync(path), before, `${name}: bytes unchanged`);
  }
  // An ID that does not match the file name is refused.
  const other = join(dir, "0123456789ab.jsonl");
  writeFileSync(other, good.toString().replace(`"id":"${id}"`, '"id":"ffffffffffff"'));
  assert.throws(() => readTask("0123456789ab"), (error: TaskStoreError) =>
    error instanceof TaskStoreError && error.kind === "damaged");
  // A file that cannot be parsed at all is listed as damaged.
  writeFileSync(path, "{\n");
  const listing = listTasks();
  const entry = listing.find(item => item.id === id);
  assert.ok(entry);
  assert.equal(entry.state, "damaged");
  assert.ok(entry.file);
});

test("the fold derives every state rule", async t => {
  const { dir } = fresh(t);
  const { id } = await createTask({ requestId: "rid", goal: "G", workspace: null, cwd: dir, check: null });
  assert.equal(readTask(id).state, "pending");
  // A live owner: running.
  await updateTask(id, () => ({ records: [{ type: "started", attempt: 1, owner: processOwner() }],
    value: undefined }));
  assert.equal(readTask(id).state, "running");
  // Cancel with the owner live: still running until answered.
  await updateTask(id, () => ({ records: [{ type: "cancel", attempt: 1 }], value: undefined }));
  assert.equal(readTask(id).state, "running");
  await updateTask(id, () => ({ records: [{ type: "finished", attempt: 1, outcome: "cancelled",
    reason: "test", check: null, turn: null }], value: undefined }));
  assert.equal(readTask(id).state, "cancelled");
  // Dead owner (a PID that cannot exist): interrupted.
  const { id: second } = await createTask({ requestId: "rid2", goal: "G2", workspace: null, cwd: dir, check: null });
  await updateTask(second, () => ({ records: [{ type: "started", attempt: 1,
    owner: { pid: 4_000_000, start: "1", boot: "not-this-boot" } }], value: undefined }));
  assert.equal(readTask(second).state, "interrupted");
  // Outcomes map to states.
  await updateTask(second, () => ({ records: [{ type: "finished", attempt: 1, outcome: "passed",
    reason: "test", check: null, turn: null }], value: undefined }));
  assert.equal(readTask(second).state, "complete");
});

test("an unknown effect makes the state unknown until accepted", async t => {
  const { dir } = fresh(t);
  const { id } = await createTask({ requestId: "rid", goal: "G", workspace: null, cwd: dir, check: null });
  await updateTask(id, () => ({ records: [
    { type: "started", attempt: 1, owner: processOwner() },
    { type: "effect", attempt: 1, id: "call-1", tool: "write", path: "a.txt",
      temp: ".rill-x", before: null, after: "a".repeat(64), phase: "intent" },
    { type: "settled", attempt: 1, id: "call-1", path: "a.txt", outcome: "unknown",
      observed: null, note: "test" },
  ], value: undefined }));
  const view = readTask(id);
  assert.equal(view.attempts[0].effects[0].phase, "intent");
  assert.equal(view.attempts[0].effects[0].outcome, "unknown");
  assert.equal(view.remaining.length, 1);
  await updateTask(id, () => ({ records: [{ type: "finished", attempt: 1, outcome: "unknown",
    reason: "test", check: null, turn: null }], value: undefined }));
  assert.equal(readTask(id).state, "unknown");
  // Accepting the unknown effect does not rewrite the attempt's outcome; it
  // unblocks resume, which settles the state with a new attempt.
  await updateTask(id, () => ({ records: [{ type: "accepted", attempt: 1, id: "call-1", by: "owner" }],
    value: undefined }));
  assert.equal(readTask(id).state, "unknown");
  assert.equal(readTask(id).attempts[0].effects[0].accepted, true);
  assert.equal(readTask(id).remaining.length, 0, "no remaining line for an accepted effect");
});

test("fencing: an append for a finished attempt or another attempt is refused", async t => {
  const { dir } = fresh(t);
  const { id } = await createTask({ requestId: "rid", goal: "G", workspace: null, cwd: dir, check: null });
  const owner = processOwner();
  await updateTask(id, () => ({ records: [
    { type: "started", attempt: 1, owner },
    { type: "finished", attempt: 1, outcome: "failed", reason: "test", check: null, turn: null },
    { type: "started", attempt: 2, owner },
  ], value: undefined }));
  // A second `finished` for the same attempt is refused before anything is
  // written, because the fold of records-plus-plan fails. This is the rule
  // that stops a stale owner from overwriting a newer attempt's result.
  const bytes = readFileSync(join(dir, id + ".jsonl"));
  await assert.rejects(
    updateTask(id, () => ({ records: [{ type: "finished", attempt: 1, outcome: "passed",
      reason: "stale owner", check: null, turn: null }], value: undefined })),
    (error: TaskStoreError) => error instanceof TaskStoreError);
  assert.deepEqual(readFileSync(join(dir, id + ".jsonl")), bytes);
  // Appending a `finished` for the latest attempt works.
  await updateTask(id, () => ({ records: [{ type: "finished", attempt: 2, outcome: "passed",
    reason: "test", check: null, turn: null }], value: undefined }));
  assert.equal(readTask(id).state, "complete");
});

test("twenty concurrent claims of one task: exactly one wins", async t => {
  const { dir } = fresh(t);
  const { id } = await createTask({ requestId: "rid", goal: "G", workspace: null, cwd: dir, check: null });
  const owner = processOwner();
  interface Claim { claimed: boolean }
  const claims = await Promise.all(Array.from({ length: 20 }, () =>
    updateTask<Claim>(id, view => view.state === "pending"
      ? { records: [{ type: "started", attempt: 1, owner }], value: { claimed: true } }
      : { records: [], value: { claimed: false } })));
  assert.equal(claims.filter(claim => claim.claimed).length, 1);
  assert.equal(readTask(id).attempts.length, 1);
});

test("two-phase updates refuse when the seq moved", async t => {
  const { dir } = fresh(t);
  const { id } = await createTask({ requestId: "rid", goal: "G", workspace: null, cwd: dir, check: null });
  const owner = processOwner();
  await updateTask(id, () => ({ records: [{ type: "started", attempt: 1, owner }], value: undefined }));
  // Read outside the lock, another writer appends, then the two-phase decide
  // sees a changed view and must refuse.
  const before = readTask(id).lastSeq;
  await updateTask(id, () => ({ records: [{ type: "session", attempt: 1,
    session: "01234567-89ab-cdef-0123-456789abcdef" }], value: undefined }));
  const stale = readTask(id);
  assert.equal(stale.lastSeq, before + 1);
  const outcome = await updateTask<{ refused: boolean }>(id, view =>
    view.lastSeq !== before
      ? { records: [], value: { refused: true } }
      : { records: [], value: { refused: false } });
  assert.equal(outcome.refused, true);
});

test("a stale lock directory is taken over; the release removes only the own directory", async t => {
  const { dir } = fresh(t);
  const { id } = await createTask({ requestId: "rid", goal: "G", workspace: null, cwd: dir, check: null });
  // Forge a stale lock: a directory older than the stale time.
  const lockDir = join(dir, id + ".jsonl.lock");
  mkdirSync(lockDir, { recursive: true });
  writeFileSync(join(lockDir, "owner"), "somebody-elses-token");
  const past = new Date(Date.now() - 60_000);
  const info = statSync(lockDir);
  // utimes is not imported; the store reads mtime only, so set it via the file API.
  const { utimesSync } = await import("node:fs");
  utimesSync(lockDir, past, past);
  void info;
  // The takeover happens inside updateTask: the stale directory is removed
  // and the update proceeds.
  const owner = processOwner();
  await updateTask(id, () => ({ records: [{ type: "started", attempt: 1, owner }], value: undefined }));
  assert.equal(readTask(id).attempts.length, 1);
  // The lock directory is gone after the release.
  assert.equal(existsSync(lockDir), false);
});

test("records that the fold would refuse are never written", async t => {
  const { dir } = fresh(t);
  const { id } = await createTask({ requestId: "rid", goal: "G", workspace: null, cwd: dir, check: null });
  const bytes = readFileSync(join(dir, id + ".jsonl"));
  // A settle for an id that never existed.
  await assert.rejects(
    updateTask(id, () => ({ records: [{ type: "settled", attempt: 1, id: "ghost", path: null,
      outcome: "applied", observed: null, note: "test" }], value: undefined })),
    (error: TaskStoreError) => error instanceof TaskStoreError);
  assert.deepEqual(readFileSync(join(dir, id + ".jsonl")), bytes);
});

// The files beside one task file: the copies of incomplete records.
const tornCopies = (path: string) =>
  readdirSync(dirname(path)).filter(name => name.startsWith(basename(path) + ".torn-"));

test("a final record a crash cut short is reported, kept beside the file, then removed by the next writer", async t => {
  const { dir, file } = fresh(t);
  const { id } = await createTask({ requestId: "rid", goal: "目标 with multi-byte characters", workspace: null, cwd: dir, check: null });
  const path = file(id);
  const good = readFileSync(path);
  const owner = processOwner();
  // A crash part-way through an append. The cut falls inside a multi-byte
  // character, so the file cannot be decoded as text.
  const record = Buffer.from(JSON.stringify({ type: "cancel", reason: "停止这个任务" }));
  const tail = record.subarray(0, record.length - 4);
  assert.ok(tail.at(-1)! >= 0xe0, "the cut leaves the first byte of a three-byte character");
  writeFileSync(path, Buffer.concat([good, tail]));
  const before = readFileSync(path);
  // Reading reports the incomplete record after the 200 ms re-read window
  // and changes nothing.
  assert.throws(() => readTask(id), (error: TaskStoreError) =>
    error instanceof TaskStoreError && /incomplete/i.test(error.message));
  assert.deepEqual(readFileSync(path), before);
  const entry = listTasks().find(item => item.id === id);
  assert.equal(entry?.state, "damaged");
  assert.match(entry?.reason ?? "", /incomplete/i);
  // Another task's incomplete record does not block a new task: the scan for
  // the request ID reads only the header. The same request ID cannot be
  // checked against an unreadable task, so that create is refused.
  const other = await createTask({ requestId: "rid-2", goal: "G", workspace: null, cwd: dir, check: null });
  assert.notEqual(other.id, id);
  await assert.rejects(
    createTask({ requestId: "rid", goal: "目标 with multi-byte characters", workspace: null, cwd: dir, check: null }),
    (error: TaskStoreError) => error instanceof TaskStoreError && /incomplete/i.test(error.message));
  // The next writer copies the incomplete bytes beside the file, removes
  // them from the file and appends on a complete line.
  await updateTask(id, () => ({ records: [{ type: "started", attempt: 1, owner }], value: undefined }));
  const copies = tornCopies(path);
  assert.equal(copies.length, 1);
  assert.deepEqual(readFileSync(join(dir, copies[0]!)), tail);
  const lines = readFileSync(path, "utf8").trimEnd().split("\n");
  assert.equal(lines.length, 2);
  assert.equal(lines[0], good.toString("utf8").trimEnd());
  assert.equal(JSON.parse(lines[1]!).type, "started");
  const view = readTask(id);
  assert.equal(view.attempts.length, 1);
  assert.equal(view.lastSeq, 2);
});

test("a complete record with bytes that are not UTF-8 is refused and left as it is", async t => {
  const { dir, file } = fresh(t);
  const { id } = await createTask({ requestId: "rid", goal: "G", workspace: null, cwd: dir, check: null });
  const path = file(id);
  const good = readFileSync(path);
  // A whole line with a byte no text has. This is not a cut record, so Rill
  // does not guess what it meant and writes nothing.
  const bad = Buffer.concat([good, Buffer.from([0xff, 0xfe, 0x0a])]);
  writeFileSync(path, bad);
  const refused = (error: TaskStoreError) =>
    error instanceof TaskStoreError && error.kind === "damaged" && /UTF-8/.test(error.message);
  assert.throws(() => readTask(id), refused);
  await assert.rejects(updateTask(id, () => ({ records: [{ type: "started", attempt: 1, owner: processOwner() }], value: undefined })), refused);
  assert.deepEqual(readFileSync(path), bad);
  assert.deepEqual(tornCopies(path), []);
});

test("a file with no complete record is never emptied by a writer", async t => {
  const { dir, file } = fresh(t);
  const { id } = await createTask({ requestId: "rid", goal: "G", workspace: null, cwd: dir, check: null });
  const path = file(id);
  // The header itself, without its last bytes.
  const headless = readFileSync(path).subarray(0, 20);
  writeFileSync(path, headless);
  await assert.rejects(updateTask(id, () => ({ records: [], value: undefined })),
    (error: TaskStoreError) => error instanceof TaskStoreError && /no complete record/.test(error.message));
  assert.deepEqual(readFileSync(path), headless);
  assert.deepEqual(tornCopies(path), []);
});

// ---------------------------------------------------------------- format upgrades

// No older format exists yet, so these tests use a stand-in: the current
// header marked as format 0 and a record type the current schema does not
// know. The registered upgrade maps both into the current format.
const stamp = "2026-12-28T10:00:00.000Z";
const gone = { pid: 4_000_000, start: "1", boot: "not-this-boot" };

function olderFile(id: string): string {
  return [
    { type: "task", version: 0, id, requestId: "rid", goal: "G", workspace: null, cwd: "/somewhere", check: null, seq: 1, time: stamp },
    { type: "old_started", attempt: 1, seq: 2, time: stamp },
  ].map(record => JSON.stringify(record) + "\n").join("");
}

const fromZero: TaskUpgrade = records => {
  const [header, ...rest] = records;
  return [
    { ...header, version: taskFormatVersion },
    ...rest.map(record => {
      const old = record as { type: string; attempt: number; seq: number; time: string };
      return old.type === "old_started"
        ? { type: "started", attempt: old.attempt, owner: gone, seq: old.seq, time: old.time }
        : record;
    }),
  ] as TaskRecord[];
};

const storeError = (kind: TaskStoreError["kind"], pattern: RegExp) =>
  (error: TaskStoreError) => error instanceof TaskStoreError && error.kind === kind && pattern.test(error.message);
// `readTask` throws synchronously; this wraps it for `assert.rejects`.
const readFails = (id: string, expected: (error: TaskStoreError) => boolean) =>
  assert.rejects(async () => readTask(id), expected);

test("an older format is upgraded on read and rewritten on the first append, with a backup of the original", async t => {
  const { dir, file } = fresh(t);
  const { id } = await createTask({ requestId: "rid", goal: "G", workspace: null, cwd: dir, check: null });
  const path = file(id);
  const older = olderFile(id);
  writeFileSync(path, older);
  // Without an upgrade for that format the file is refused and stays as it is.
  await readFails(id, storeError("refused", /cannot upgrade task file format 0/));
  assert.equal(readFileSync(path, "utf8"), older);
  assert.equal(listTasks()[0].state, "damaged");

  const remove = registerTaskUpgrade(0, fromZero);
  // Reading upgrades in memory only: the old record reads as an attempt
  // whose owner is gone, and the file is not rewritten.
  const view = readTask(id);
  assert.equal(view.version, 1);
  assert.equal(view.state, "interrupted");
  assert.equal(view.attempts.length, 1);
  assert.equal(readFileSync(path, "utf8"), older);

  // The first append rewrites the file in the current format.
  await updateTask(id, () => ({ records: [{ type: "finished", attempt: 1, outcome: "interrupted",
    reason: "test", check: null, turn: null }], value: undefined }));
  const lines = readFileSync(path, "utf8").trim().split("\n").map(line => JSON.parse(line));
  assert.equal(lines.length, 3);
  assert.equal(lines[0].version, 1);
  assert.equal(lines[1].type, "started");
  assert.equal(lines[1].seq, 2);
  assert.equal(lines[2].type, "finished");
  // The original bytes are kept beside the file.
  assert.equal(readFileSync(path + ".v0", "utf8"), older);
  // The rewritten file needs no upgrade any more, and the backup stays.
  remove();
  const after = readTask(id);
  assert.equal(after.state, "interrupted");
  assert.equal(after.lastSeq, 3);
  assert.equal(existsSync(path + ".v0"), true);
});

test("a failed upgrade leaves the file as it was and writes no backup", async t => {
  const { dir, file } = fresh(t);
  const { id } = await createTask({ requestId: "rid", goal: "G", workspace: null, cwd: dir, check: null });
  const path = file(id);
  const older = olderFile(id);
  writeFileSync(path, older);
  const remove = registerTaskUpgrade(0, () => { throw new Error("stand-in failure"); });
  t.after(remove);
  const failed = storeError("damaged", /Upgrading the task file failed: stand-in failure\. Nothing was changed\./);
  await readFails(id, failed);
  await assert.rejects(
    updateTask(id, () => ({ records: [{ type: "cancel", attempt: null }], value: undefined })), failed);
  assert.equal(readFileSync(path, "utf8"), older);
  assert.deepEqual(readdirSync(dir), [id + ".jsonl"], "no backup and no temporary file was left");
});

test("an upgrade with an invalid result is refused", async t => {
  const { dir, file } = fresh(t);
  const { id } = await createTask({ requestId: "rid", goal: "G", workspace: null, cwd: dir, check: null });
  const older = olderFile(id);
  writeFileSync(file(id), older);
  const refused = storeError("damaged", /Upgrading the task file failed/);
  const cases: [string, TaskUpgrade][] = [
    ["leaves the format unchanged", records => records],
    ["returns no records", () => undefined as unknown as TaskRecord[]],
    ["drops a record", records => fromZero(records).slice(0, 1)],
    ["keeps a record the current schema does not know", records => [{ ...records[0], version: 1 }, ...records.slice(1)]],
    ["reaches past the current format", records => [{ ...records[0], version: 2 }, ...records.slice(1)]],
  ];
  for (const [why, upgrade] of cases) {
    const remove = registerTaskUpgrade(0, upgrade);
    await readFails(id, refused).catch(error => { remove(); throw error; });
    remove();
  }
  assert.equal(readFileSync(file(id), "utf8"), older);
});

test("a backup with other content stops the rewrite and leaves the file unchanged", async t => {
  const { dir, file } = fresh(t);
  const { id } = await createTask({ requestId: "rid", goal: "G", workspace: null, cwd: dir, check: null });
  const path = file(id);
  const older = olderFile(id);
  writeFileSync(path, older);
  writeFileSync(path + ".v0", "other bytes");
  const remove = registerTaskUpgrade(0, fromZero);
  t.after(remove);
  // Reading still upgrades in memory.
  assert.equal(readTask(id).state, "interrupted");
  await assert.rejects(
    updateTask(id, () => ({ records: [{ type: "cancel", attempt: null }], value: undefined })),
    storeError("refused", /holds other content\. Nothing was changed\./));
  assert.equal(readFileSync(path, "utf8"), older);
  assert.equal(readFileSync(path + ".v0", "utf8"), "other bytes");
});

test("an older file with an incomplete final record is repaired before it is rewritten", async t => {
  const { dir, file } = fresh(t);
  const { id } = await createTask({ requestId: "rid", goal: "G", workspace: null, cwd: dir, check: null });
  const path = file(id);
  const older = olderFile(id);
  const tail = Buffer.from('{"type":"old_settled","atte');
  writeFileSync(path, Buffer.concat([Buffer.from(older), tail]));
  const remove = registerTaskUpgrade(0, fromZero);
  t.after(remove);
  // Reading reports the incomplete record, and nothing is rewritten.
  await readFails(id, storeError("damaged", /incomplete/i));
  assert.equal(existsSync(path + ".v0"), false);
  await updateTask(id, () => ({ records: [{ type: "cancel", attempt: null }], value: undefined }));
  // The incomplete bytes are kept beside the file. The backup of the rewrite
  // holds the complete old records only, and the file is in the current
  // format.
  const copies = tornCopies(path);
  assert.equal(copies.length, 1);
  assert.deepEqual(readFileSync(join(dir, copies[0]!)), tail);
  assert.deepEqual(readFileSync(path + ".v0"), Buffer.from(older));
  const lines = readFileSync(path, "utf8").trim().split("\n").map(line => JSON.parse(line));
  assert.deepEqual(lines.map(line => line.type), ["task", "started", "cancel"]);
  assert.equal(readTask(id).state, "cancelled");
});

test("an upgrade can be registered for an older format only, once at a time", async t => {
  const { dir } = fresh(t);
  void dir;
  assert.throws(() => registerTaskUpgrade(taskFormatVersion, fromZero), /cannot add an upgrade/);
  assert.throws(() => registerTaskUpgrade(-1, fromZero), /cannot add an upgrade/);
  assert.throws(() => registerTaskUpgrade(1.5, fromZero), /cannot add an upgrade/);
  const remove = registerTaskUpgrade(0, fromZero);
  assert.throws(() => registerTaskUpgrade(0, fromZero), /cannot add an upgrade/);
  remove();
  const again = registerTaskUpgrade(0, fromZero);
  again();
});

void homedir;
