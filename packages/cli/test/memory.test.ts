import assert from "node:assert/strict";
import { mkdtempSync, readdirSync, rmSync, writeFileSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { openMemory } from "../../midi/memory.ts";

test("offline memory checks scope, external edits, corrections and restore exclusions", async t => {
  const root = mkdtempSync(join(tmpdir(), "rill-memory-"));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const dir = join(root, "store");
  const store = await openMemory(dir);
  const input = { kind: "fact", scope: "Port", date: "2023-01-01" } as const;
  const old = await store.remember({ ...input, text: "income 20" });
  const now = await store.remember({ ...input, date: "2026-01-01", text: "income 40" });
  await store.remember({ ...input, scope: "Port West", text: "income 99" });
  assert.deepEqual((await store.search("Port", ["income"])).map(r => r.text), ["income 40", "income 20"]);
  assert.equal((await store.catalog("Port")).length, 2);
  assert.equal(await store.read("Port West", now), undefined);
  assert.deepEqual(await store.read("Port", now), now);
  const backup = await store.snapshot();
  const corrected = await store.correct(now, "income 42");
  await assert.rejects(store.correct(now, "stale"));
  await store.forget(old);
  assert.equal(await store.read("Port", now), undefined);
  assert.equal(await store.read("Port", old), undefined);
  const file = join(root, "source.md");
  writeFileSync(file, "码头 Alpha");
  const link = await store.fromFile(input, file, "link");
  writeFileSync(file, "船班 Beta");
  assert.equal((await store.search("Port", ["船班"]))[0]?.version, 2);
  await assert.rejects(store.correct(link, "stale"));
  const imported = await store.fromFile({ ...input, kind: "note" }, file, "import");
  const note = join(dir, readdirSync(dir).find(f => f.endsWith(".md"))!);
  writeFileSync(note, "日记 Gamma");
  await assert.rejects(store.correct(imported, "overwrite"));
  assert.equal((await store.search("Port", ["日记"]))[0]?.id, imported.id);
  assert.equal(readFileSync(file, "utf8"), "船班 Beta");
  rmSync(file);
  await assert.rejects(store.read("Port", link));
  const latest = JSON.parse(JSON.stringify(await store.snapshot()));
  assert.deepEqual(latest.omitted, [link.id]);
  assert.doesNotMatch(JSON.stringify(latest), /income 20|income 40|船班/);
  await store.close();
  const restored = await openMemory(join(root, "restored"));
  await restored.restore(backup, latest);
  assert.deepEqual(await restored.search("Port", ["income"]), []);
  await restored.close();
  const fresh = await openMemory(join(root, "fresh"));
  await fresh.restore(latest, latest);
  assert.deepEqual(await fresh.search("Port", ["income"]), [corrected]);
  await fresh.close();
});

test("Midi does not load offline memory or register model memory hooks", () => {
  for (const name of ["server.ts", "worker.ts", "contract.ts", "web.tsx"]) {
    assert.doesNotMatch(readFileSync(new URL("../../midi/" + name, import.meta.url), "utf8"),
      /memory\.ts|openMemory|beforeProviderRequest|beforeRequest|defineTool/);
  }
});
