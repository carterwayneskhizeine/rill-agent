import assert from "node:assert/strict";
import { readFileSync, writeFileSync, unlinkSync, symlinkSync } from "node:fs";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { test, type TestContext } from "node:test";
import { sandbox, note, correction, episode, unrelated, otherProject } from "./fixtures.ts";
import { Store } from "../../src/memory/store.ts";

function setup(t: TestContext) {
  const { dir, cleanup } = sandbox();
  const store = new Store(dir);
  const db = new DatabaseSync(join(dir, "memory.sqlite"));
  t.after(() => { db.close(); store.close(); cleanup(); });
  const saved = store.remember(note);
  for (const item of [episode, unrelated, otherProject]) store.remember(item);
  return { store, db, dir, saved, path: join(dir, "layout.md") };
}

test("trigrams, short Chinese substrings, dates, IDs and scoped mixed queries", t => {
  const { store, db } = setup(t);
  const ids = (q: string) => store.recall("Atlas", q).map(r => r.id).sort();
  const both = ["export", "layout"];
  assert.equal(db.prepare("SELECT id FROM search WHERE search MATCH '简历'").all().length, 0);
  assert.deepEqual(ids("简历"), both);
  assert.deepEqual(ids("atlas 简历"), both);
  assert.deepEqual(ids("项目简历"), both);
  assert.deepEqual(ids("藤"), ["layout"]);
  assert.deepEqual(ids("2026-03-05"), ["export"]);
  assert.deepEqual(ids("ZK745"), ["export"]);
  assert.deepEqual(ids("layout"), ["layout"]);
  assert.deepEqual(ids("不存在"), []);
  assert.deepEqual(ids('" OR *'), []);
  assert.throws(() => ids("  "));
});

test("a structured metric survives reopening and needs a current revision", t => {
  const { store, dir } = setup(t);
  const metric = store.remember({ ...episode, kind: "metric", id: "pages", text: "页数", value: 12 });
  const second = new Store(dir);
  t.after(() => second.close());
  const [hit] = second.recall("Atlas", "12");
  assert.equal(hit.value, 12);
  const change = { ...correction, text: "页数", value: 15 };
  const next = second.update(hit.id, hit.revision, change);
  assert.throws(() => store.update(hit.id, metric.revision, change), /stale/);
  assert.throws(() => store.forget(hit.id, metric.revision), /stale/);
  assert.equal(store.recall("Atlas", "页数")[0].value, 15);
  store.forget(next.id, next.revision);
  store.rebuild();
  assert.deepEqual(second.recall("Atlas", "页数"), []);
});

test("file edits win over stale writes and deleted text stays out of a rebuilt index", t => {
  const { store, path, saved, db } = setup(t);
  writeFileSync(path, readFileSync(path, "utf8").replace(note.text, correction.text));
  assert.throws(() => store.update(saved.id, saved.revision, note), /stale/);
  assert.throws(() => store.forget(saved.id, saved.revision), /stale/);
  assert.deepEqual(store.recall("Atlas", "青藤"), []);
  const [current] = store.recall("Atlas", "白桦");
  assert.notEqual(current.revision, saved.revision);
  db.prepare("INSERT INTO search VALUES (?, ?)").run("diary", correction.text);
  assert.deepEqual(store.recall("Atlas", "白桦"), [current]);
  db.exec("DELETE FROM search");
  store.rebuild();
  assert.deepEqual(store.recall("Atlas", "白桦"), [current]);
  const backup = readFileSync(path);
  unlinkSync(path);
  assert.throws(() => store.update(current.id, current.revision, note), /stale/);
  writeFileSync(path, backup);
  assert.throws(() => store.remember(note), /removed/);
  assert.deepEqual(store.recall("Atlas", "白桦"), []);
  store.rebuild();
  assert.equal(db.prepare("SELECT 1 FROM search WHERE id='layout'").get(), undefined);
  assert.deepEqual({ ...db.prepare("SELECT * FROM versions WHERE id='layout'").get() },
    { id: "layout", digest: null, revision: null });
  assert.equal(store.recall("Atlas", "私人")[0].text, unrelated.text);
});

test("reject path traversal, duplicate IDs, malformed files and symlinks", t => {
  const { store, path, dir } = setup(t);
  assert.throws(() => store.remember({ ...note, id: "../escape" }));
  assert.throws(() => store.remember(note), /Existing/);
  writeFileSync(path, "broken");
  assert.throws(() => store.recall("Atlas", "简历"), /header/);
  unlinkSync(path);
  symlinkSync(join(dir, "diary.md"), path);
  assert.throws(() => store.recall("Atlas", "简历"), /regular/);
});
