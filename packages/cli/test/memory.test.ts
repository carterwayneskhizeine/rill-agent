import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { mkdtempSync, readdirSync, rmSync, writeFileSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { openNodeSqliteDatabase } from "@earendil-works/chord/sqlite/node";
import { openMemory } from "../../midi/memory.ts";
import { buildReviewPrompt, checkCandidate, hasPreferenceSignal, looksConfirmation, sanitizeTurns } from "../../midi/review.ts";

test("review signal recognizes durable lesson wording without treating ordinary requests as preferences", () => {
  assert.equal(hasPreferenceSignal("I prefer replies with a short bullet summary first."), true);
  assert.equal(hasPreferenceSignal("Confirmed, that worked. Remember this reusable lesson: in this sandbox, print literal lines with printf '%s\\n' instead of printf --."), true);
  assert.equal(hasPreferenceSignal("记住这个可复用的经验：先验证再总结。"), true);
  assert.equal(hasPreferenceSignal("Summarize this page in three lines."), false);
  assert.equal(hasPreferenceSignal("Hello"), false);
});

test("memory checks scope, external edits, corrections and restore exclusions", async t => {
  const root = mkdtempSync(join(tmpdir(), "rill-memory-"));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const dir = join(root, "store");
  const store = await openMemory(dir, openNodeSqliteDatabase);
  const input = { kind: "fact", scope: "Port", date: "2023-01-01" } as const;
  const old = await store.remember({ ...input, text: "income 20" });
  const now = await store.remember({ ...input, date: "2026-01-01", text: "income 40" });
  await store.remember({ ...input, scope: "Port West", text: "income 99" });
  assert.deepEqual((await store.search("Port", ["income"])).hits.map(r => r.text), ["income 40", "income 20"]);
  assert.equal((await store.catalog("Port")).length, 2);
  assert.equal(await store.read("Port West", now), undefined);
  assert.deepEqual(await store.read("Port", now), now);
  const backup = await store.snapshot();
  assert.equal(backup.schema, 2);
  assert.equal(backup.kind, "memory-backup");
  const corrected = await store.correct(now, "income 42");
  await assert.rejects(store.correct(now, "stale"));
  await store.forget(old);
  assert.equal(await store.read("Port", now), undefined);
  assert.equal(await store.read("Port", old), undefined);
  assert.equal(await store.byId("Port", old.id), undefined);
  assert.deepEqual(await store.byId("Port", now.id), corrected);
  assert.equal(await store.byId("Port West", now.id), undefined);
  const file = join(root, "source.md");
  writeFileSync(file, "码头 Alpha");
  const link = await store.fromFile(input, file, "link");
  writeFileSync(file, "船班 Beta");
  assert.equal((await store.search("Port", ["船班"])).hits[0]?.version, 2);
  await assert.rejects(store.correct(link, "stale"));
  await assert.rejects(store.fromFile(input, file, "import"), /already in memory/);
  const other = join(root, "import.md");
  writeFileSync(other, "船班 Beta");
  const imported = await store.fromFile({ ...input, kind: "note" }, other, "import");
  const note = join(dir, readdirSync(dir).find(f => f.endsWith(".md"))!);
  writeFileSync(note, "日记 Gamma");
  await assert.rejects(store.correct(imported, "overwrite"));
  assert.equal((await store.search("Port", ["日记"])).hits[0]?.id, imported.id);
  assert.equal(readFileSync(file, "utf8"), "船班 Beta");
  rmSync(file);
  assert.equal(await store.read("Port", link), undefined);
  assert.equal((await store.entry("Port", link.id)).status, "missing");
  const latest = JSON.parse(JSON.stringify(await store.snapshot()));
  assert.deepEqual(latest.omitted.map((item: { id: string }) => item.id), [link.id]);
  assert.doesNotMatch(JSON.stringify(latest.omitted), /船班|码头/);
  assert.doesNotMatch(JSON.stringify(latest), /income 20|income 40|船班/);
  const state = JSON.parse(JSON.stringify(await store.state()));
  assert.equal(state.kind, "memory-state");
  await store.close();
  const restored = await openMemory(join(root, "restored"), openNodeSqliteDatabase);
  await restored.restore(backup, state);
  assert.deepEqual((await restored.search("Port", ["income"])).hits, []);
  await restored.close();
  const fresh = await openMemory(join(root, "fresh"), openNodeSqliteDatabase);
  await fresh.restore(latest, state);
  assert.deepEqual((await fresh.search("Port", ["income"])).hits, [corrected]);
  assert.equal((await fresh.entry("Port", link.id)).status, "missing");
  await fresh.close();
});

test("missing or damaged sources do not hide remaining memory records", async t => {
  const root = mkdtempSync(join(tmpdir(), "rill-memory-"));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const store = await openMemory(join(root, "store"), openNodeSqliteDatabase);
  const input = { kind: "fact", scope: "Projects", date: "2026-01-01" } as const;
  const good = join(root, "good.md");
  const missing = join(root, "missing.md");
  writeFileSync(good, "Blue松塔 排期周二");
  writeFileSync(missing, "Blue松塔 旧排期周一");
  await store.fromFile(input, good, "link");
  const broken = await store.fromFile(input, missing, "link");
  await store.remember({ ...input, text: "Blue松塔 Pro 排期周四" });
  rmSync(missing);
  const search = await store.search("Projects", ["Blue松塔"]);
  assert.equal(search.hits.length, 2);
  assert.deepEqual(search.unavailable, [broken.id]);
  const listed = await store.list();
  const unavailable = listed.find(row => row.id === broken.id);
  assert.equal(unavailable?.unavailable, true);
  assert.equal(unavailable?.text, "");
  assert.equal((await store.entry("Projects", broken.id)).status, "missing");
  assert.equal((await store.entry("Projects", "missing-id")).status, "empty");
  assert.equal((await store.entry("Projects", "does-not-exist")).status, "empty");
  const onlyBroken = await store.search("Projects", ["旧排期"]);
  assert.deepEqual(onlyBroken.hits, []);
  assert.deepEqual(onlyBroken.unavailable, [broken.id]);
  await store.close();
});

test("restore requires an independent latest state and blocks stale or unverifiable backups", async t => {
  const root = mkdtempSync(join(tmpdir(), "rill-memory-"));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const store = await openMemory(join(root, "source"), openNodeSqliteDatabase);
  const input = { kind: "fact", scope: "Personal", date: "2024-01-01" } as const;
  const kept = await store.remember({ ...input, text: "income 40" });
  const changed = await store.remember({ ...input, text: "plan 摄影" });
  const removed = await store.remember({ ...input, text: "old secret" });
  const backup = JSON.parse(JSON.stringify(await store.snapshot()));
  const corrected = await store.correct(changed, "plan 摄影 新版");
  await store.forget(removed);
  const latest = JSON.parse(JSON.stringify(await store.state()));
  await store.close();

  const blocked = await openMemory(join(root, "blocked"), openNodeSqliteDatabase);
  await assert.rejects(blocked.restore(backup), /Restore blocked/);
  assert.equal((await blocked.verify()).ok, false);
  assert.match(String(await blocked.state().catch(e => String(e))), /review/i);
  await assert.rejects(blocked.restore(backup, backup as never), /not valid/);
  const reviewed = await blocked.confirmReview();
  assert.equal(reviewed.generation > 0, true);
  assert.equal((await blocked.verify()).ok, true);
  await blocked.close();

  const restored = await openMemory(join(root, "restored"), openNodeSqliteDatabase);
  const report = await restored.restore(backup, latest);
  const ids = (await restored.list()).map(row => row.id).sort();
  assert.deepEqual(ids, [kept.id]);
  assert.equal(report.skipped.some(item => item.id === changed.id && item.reason === "superseded"), true);
  assert.equal(report.skipped.some(item => item.id === removed.id && item.reason === "withdrawn"), true);
  assert.equal(await restored.byId("Personal", changed.id), undefined);
  assert.equal(await restored.byId("Personal", corrected.id), undefined);
  assert.equal(await restored.byId("Personal", removed.id), undefined);
  assert.deepEqual(await restored.byId("Personal", kept.id), kept);
  await assert.rejects(restored.restore(backup, latest), /empty memory collection/);
  await restored.close();
});

test("only the owner service opens memory and workers resolve references per request", () => {
  const source = (file: string) => readFileSync(new URL("../../midi/" + file, import.meta.url), "utf8");
  assert.doesNotMatch(source("worker.ts"), /memory\.ts|openMemory|node:fs/);
  assert.match(source("server.ts"), /admit: admitOwner/);
  assert.match(source("server.ts"), /principal.kind === "worker"/);
  assert.match(source("worker.ts"), /beforeRequest/);
  assert.match(source("worker.ts"), /beforeTool/);
  assert.match(source("worker.ts"), /beforeCompact/);
});

test("an inference never becomes a confirmed search hit and grants are not exported", async t => {
  const root = mkdtempSync(join(tmpdir(), "rill-memory-"));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const store = await openMemory(root, openNodeSqliteDatabase);
  const hint = await store.remember({ kind: "inference", scope: "A", date: "2025-03-01", text: "unknown" });
  assert.deepEqual(await store.search("A", ["unknown"]), { hits: [], unavailable: [] });
  assert.equal(await store.read("A", hint), undefined);
  const backup = await store.snapshot();
  assert.deepEqual(Object.keys(backup).sort(), ["excluded", "generation", "kind", "omitted", "records", "schema"]);
  assert.doesNotMatch(JSON.stringify(backup), /grant|granted|permission|token/);
  await store.close();
});

test("review commits ground preferences and lessons, deduplicates, and never revives forgotten values", async t => {
  const root = mkdtempSync(join(tmpdir(), "rill-memory-"));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const store = await openMemory(join(root, "store"), openNodeSqliteDatabase);
  const base = Date.parse("2027-01-01T12:00:00.000Z");
  const since = base - 1000;
  const today = "2027-01-01";
  const setPolicy = async (save: "auto" | "review") => {
    const raw = JSON.stringify({
      mode: "disabled", scopes: [], providers: ["faux"],
      learning: { scopes: ["Personal"], provider: "faux", model: "faux-1", save, since: 1 },
    });
    await store.policy(raw);
    return createHash("sha256").update(raw).digest("hex");
  };
  const claim = async (turn: any, save: "auto" | "review" = "auto") => {
    const digest = await setPolicy(save);
    const claimResult = await store.reviewClaim({
      session: "session-a", owner: "owner-1", policyDigest: digest, provider: "faux", model: "faux-1",
      scopes: ["Personal"], save, since, turns: [turn], batch: 3, cooldownMs: 60000, leaseMs: 120000, now: base,
    });
    assert.ok(claimResult.run, "review run was claimed");
    return { ...claimResult, digest };
  };
  const commit = async (claimed: any, output: string, options: Record<string, unknown> = {}) =>
    await store.reviewCommit({
      runId: claimed.run!.id, session: "session-a", owner: "owner-1", policyDigest: claimed.digest,
      allowed: true, status: "ok", rawOutput: output, durationMs: 5, leaseMs: 120000, now: base + 10,
      ...options,
    } as any);
  const turn1 = {
    inputEntry: "10", at: base - 100, user: "I prefer a one-line summary first.", assistant: [{ entryId: "11", text: "OK" }],
    tools: [], signal: true,
  };
  const run1 = await claim(turn1);
  const output1 = JSON.stringify({ candidates: [{
    kind: "preference", scope: "Personal", date: today, text: "Owner prefers a one-line summary first.",
    quote: "I prefer a one-line summary first.", sourceEntry: "10", basis: "owner_statement",
  }] });
  const done1 = await commit(run1, output1, {
    rawVerification: JSON.stringify([{ index: 0, sourceEntry: "10", verdict: "supported" }]),
    usage: { input: 12, output: 5, cacheRead: 2, cacheWrite: 1 }, durationMs: 34, now: base + 10,
  });
  assert.deepEqual(done1, { status: "completed", saved: 1, pending: 0, rejected: 0, duplicates: 0 });
  const learned = (await store.list()).find(row => row.kind === "preference")!;
  assert.equal(learned.source, "conversation:session-a:10");
  assert.equal(learned.provenance?.session, "session-a");
  assert.equal(learned.provenance?.entry, "10");
  assert.equal(learned.provenance?.quote, "I prefer a one-line summary first.");
  assert.equal(learned.provenance?.recorded, today);
  assert.equal(learned.provenance?.run, run1.run!.id);
  const status = await store.reviewStatus();
  assert.equal(status.recentRuns[0]?.input, 12);
  assert.equal(status.recentRuns[0]?.saved, 1);
  assert.equal(status.totals.input, 12);

  // A new source with the same preference is a duplicate, not a second record.
  const run2 = await claim({ ...turn1, inputEntry: "20", at: base - 50 });
  const done2 = await commit(run2, JSON.stringify({ candidates: [{
    kind: "preference", scope: "Personal", date: today, text: "Owner prefers a one-line summary first.",
    quote: "I prefer a one-line summary first.", sourceEntry: "20", basis: "owner_statement",
  }] }), { durationMs: 5, now: base + 20 });
  assert.equal(done2.duplicates, 1);
  assert.equal((await store.list()).filter(row => row.kind === "preference").length, 1);

  // Correcting the record tombstones its old value so old evidence cannot resurrect it.
  const corrected = await store.correct(learned, "Owner prefers a short summary first.");
  const run3 = await claim({ ...turn1, inputEntry: "30", at: base - 20 });
  const done3 = await commit(run3, JSON.stringify({ candidates: [{
    kind: "preference", scope: "Personal", date: today, text: "Owner prefers a one-line summary first.",
    quote: "I prefer a one-line summary first.", sourceEntry: "30", basis: "owner_statement",
  }] }), { durationMs: 5, now: base + 30 });
  assert.equal(done3.rejected, 1);
  assert.equal(done3.saved, 0);
  assert.deepEqual((await store.list()).find(row => row.id === corrected.id), corrected);

  // A summarized lesson from a successful tool result waits for review instead of auto-saving.
  const run4 = await claim({
    inputEntry: "40", at: base - 10, user: "Check the scratch file with probe_read.",
    assistant: [{ entryId: "43", text: "Checked." }],
    tools: [{ entryId: "42", name: "probe_read", isError: false, text: "ordinary tool read /tmp/verify" }], signal: true,
  });
  const done4 = await commit(run4, JSON.stringify({ candidates: [{
    kind: "lesson", scope: "Personal", date: today, text: "probe_read returns the synthetic content of a path.",
    quote: "ordinary tool read /tmp/verify", sourceEntry: "42", basis: "tool_result",
  }] }), { durationMs: 5, now: base + 40 });
  assert.equal(done4.saved, 0);
  assert.equal(done4.pending, 1);
  const pendingLesson = (await store.reviewStatus()).pendingCandidates.find(item => item.kind === "lesson")!;
  assert.equal(pendingLesson.reason, "needs_verification");
  const approvedLesson = await store.approveCandidate(pendingLesson.id);
  assert.equal((approvedLesson as any).status, "saved");
  const lesson = (await store.list()).find(row => row.kind === "lesson")!;
  assert.equal(lesson.provenance?.tool, "probe_read");
  assert.equal(lesson.provenance?.entry, "42");

  // Forgetting a record tombstones its value; a new conversation cannot re-create it.
  const lessonCopy = await store.remember({ kind: "fact", scope: "Personal", date: today, text: "Kept record 保留" });
  const backup = JSON.parse(JSON.stringify(await store.snapshot()));
  await store.forget(corrected);
  const run5 = await claim({ ...turn1, inputEntry: "50", at: base - 5 });
  const done5 = await commit(run5, JSON.stringify({ candidates: [{
    kind: "preference", scope: "Personal", date: today, text: "Owner prefers a short summary first.",
    quote: "I prefer a one-line summary first.", sourceEntry: "50", basis: "owner_statement",
  }] }), { durationMs: 5, now: base + 50 });
  assert.equal(done5.rejected, 1);
  assert.equal((await store.list()).some(row => row.id === corrected.id), false);
  const latest = JSON.parse(JSON.stringify(await store.state()));
  assert.ok(latest.excluded.some((item: any) => item.id.startsWith("tombstone:")));
  await store.close();

  const restored = await openMemory(join(root, "restored"), openNodeSqliteDatabase);
  const report = await restored.restore(backup, latest);
  assert.ok(report.restored.includes(lessonCopy.id));
  const restoredKept = await restored.byId("Personal", lessonCopy.id);
  assert.equal(restoredKept?.provenance?.basis, "owner");
  assert.equal(restoredKept?.provenance?.recorded, today);
  assert.equal((await restored.list()).some(row => row.id === corrected.id), false);
  const restoredStatus = await restored.reviewStatus();
  assert.ok(restoredStatus.recentRuns.length === 0, "review runs are temporary authorization state, not restored");
  assert.equal(restoredStatus.pendingCandidates.length, 0);
  await restored.close();
});

test("review keeps dated events separate and stages conflicting candidates for owner review", async t => {
  const root = mkdtempSync(join(tmpdir(), "rill-memory-"));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const store = await openMemory(join(root, "store"), openNodeSqliteDatabase);
  const base = Date.parse("2027-01-01T12:00:00.000Z");
  const today = "2027-01-01";
  const since = base - 1000;
  const setPolicy = async (save: "auto" | "review") => {
    const raw = JSON.stringify({
      mode: "disabled", scopes: [], providers: ["faux"],
      learning: { scopes: ["Personal"], provider: "faux", model: "faux-1", save, since: 1 },
    });
    await store.policy(raw);
    return createHash("sha256").update(raw).digest("hex");
  };
  const claim = async (turn: any, save: "auto" | "review") => {
    const digest = await setPolicy(save);
    const result = await store.reviewClaim({
      session: "s", owner: "owner-2", policyDigest: digest, provider: "faux", model: "faux-1",
      scopes: ["Personal"], save, since, turns: [turn], batch: 3, cooldownMs: 60000, leaseMs: 120000, now: base,
    });
    assert.ok(result.run);
    return { ...result, digest };
  };
  const commit = async (claimed: any, output: string, now: number) =>
    await store.reviewCommit({
      runId: claimed.run!.id, session: "s", owner: "owner-2", policyDigest: claimed.digest,
      allowed: true, status: "ok", rawOutput: output, durationMs: 1, leaseMs: 120000, now,
    });
  const eventTurn = {
    inputEntry: "1", at: base - 50,
    user: "On 2026-02-01 I visited 码头 Alpha. On 2026-02-02 I visited 码头 Alpha.",
    assistant: [{ entryId: "2", text: "Noted." }], tools: [], signal: true,
  };
  const eventRun = await claim(eventTurn, "auto");
  const eventOutput = JSON.stringify({ candidates: [
    { kind: "event", scope: "Personal", date: "2026-02-01", text: "Owner visited 码头 Alpha.", quote: "visited 码头 Alpha", sourceEntry: "1", basis: "owner_statement" },
    { kind: "event", scope: "Personal", date: "2026-02-02", text: "Owner visited 码头 Alpha.", quote: "visited 码头 Alpha", sourceEntry: "1", basis: "owner_statement" },
  ] });
  const eventDone = await commit(eventRun, eventOutput, base + 1);
  assert.equal(eventDone.pending, 2);
  let pending = (await store.reviewStatus()).pendingCandidates;
  assert.equal(pending.length, 2);
  for (const candidate of pending) await store.approveCandidate(candidate.id);
  const events = (await store.list()).filter(row => row.kind === "event");
  assert.deepEqual(events.map(row => row.date).sort(), ["2026-02-01", "2026-02-02"]);

  // Same event on the same date is a duplicate; different dates stay separate.
  const sameRun = await claim({ ...eventTurn, inputEntry: "3", at: base - 40 }, "review");
  const sameDone = await commit(sameRun, JSON.stringify({ candidates: [
    { kind: "event", scope: "Personal", date: "2026-02-01", text: "Owner visited 码头 Alpha.", quote: "visited 码头 Alpha", sourceEntry: "3", basis: "owner_statement" },
  ] }), base + 2);
  assert.equal(sameDone.duplicates, 1);

  await store.remember({ kind: "preference", scope: "Personal", date: "2026-02-01", text: "Always answer in Chinese" });
  const conflictRun = await claim({
    inputEntry: "4", at: base - 30, user: "Please always reply in English.", assistant: [{ entryId: "5", text: "OK" }], tools: [], signal: true,
  }, "auto");
  const conflictDone = await commit(conflictRun, JSON.stringify({ candidates: [
    { kind: "preference", scope: "Personal", date: today, text: "Always answer in English", quote: "Please always reply in English.", sourceEntry: "4", basis: "owner_statement" },
  ] }), base + 3);
  assert.equal(conflictDone.pending, 1);
  pending = (await store.reviewStatus()).pendingCandidates;
  assert.equal(pending[0]?.reason, "conflict");
  assert.match(pending[0]?.existing?.text ?? "", /Chinese/);
  const approved = await store.approveCandidate(pending[0]!.id);
  assert.equal((approved as any).corrected, true);
  const preference = (await store.list()).find(row => row.kind === "preference")!;
  assert.equal(preference.text, "Always answer in English");
  assert.equal(preference.version, 2);
  // Old value is tombstoned after the approved correction.
  const replayRun = await claim({
    inputEntry: "6", at: base - 20, user: "Always answer in Chinese is my preference.", assistant: [{ entryId: "7", text: "OK" }], tools: [], signal: true,
  }, "auto");
  const replayDone = await commit(replayRun, JSON.stringify({ candidates: [
    { kind: "preference", scope: "Personal", date: today, text: "Always answer in Chinese", quote: "Always answer in Chinese is my preference.", sourceEntry: "6", basis: "owner_statement" },
  ] }), base + 4);
  assert.equal(replayDone.rejected, 1);
  await store.close();
});

test("review auto-saves an unrelated preference that shares only common words with an existing one", async t => {
  const root = mkdtempSync(join(tmpdir(), "rill-memory-"));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const store = await openMemory(join(root, "store"), openNodeSqliteDatabase);
  const base = Date.parse("2027-01-01T12:00:00.000Z");
  const today = "2027-01-01";
  await store.remember({ kind: "preference", scope: "Personal", date: today, text: "Prefers replies to start with a short bullet summary." });
  const turn = {
    inputEntry: "1", at: base - 10, user: "I prefer synthetic logs to include a run label first.",
    assistant: [{ entryId: "2", text: "OK" }], tools: [], signal: true,
  };
  const raw = JSON.stringify({
    mode: "disabled", scopes: [], providers: ["faux"],
    learning: { scopes: ["Personal"], provider: "faux", model: "faux-1", save: "auto", since: 1 },
  });
  await store.policy(raw);
  const digest = createHash("sha256").update(raw).digest("hex");
  const claimed = await store.reviewClaim({
    session: "s1", owner: "owner-3", policyDigest: digest, provider: "faux", model: "faux-1", scopes: ["Personal"], save: "auto",
    since: base - 1000, turns: [turn], batch: 3, cooldownMs: 60000, leaseMs: 120000, now: base,
  });
  assert.ok(claimed.run);
  const done = await store.reviewCommit({ runId: claimed.run!.id, session: "s1", owner: "owner-3", policyDigest: digest, allowed: true, status: "ok", rawOutput: JSON.stringify({ candidates: [
    { kind: "preference", scope: "Personal", date: today, text: "Prefers synthetic logs to include a run label first.",
      quote: "I prefer synthetic logs to include a run label first.", sourceEntry: "1", basis: "owner_statement" },
  ] }), rawVerification: JSON.stringify([{ index: 0, sourceEntry: "1", verdict: "supported" }]),
  durationMs: 1, leaseMs: 120000, now: base + 1 });
  assert.equal(done.saved, 1);
  assert.equal(done.pending, 0);
  assert.equal((await store.list()).filter(row => row.kind === "preference").length, 2);
  await store.close();
});
