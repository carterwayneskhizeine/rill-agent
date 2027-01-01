import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { openNodeSqliteDatabase } from "@earendil-works/chord/sqlite/node";
import { openMemory } from "../../midi/memory.ts";
import {
  buildReviewPrompt, checkCandidate, looksConfirmation, looksSecret, redactSecrets, sanitizeTurns, sourceMap, WITHHELD_TOOL_TEXT,
} from "../../midi/review.ts";

const base = Date.parse("2027-01-01T12:00:00.000Z");
const today = "2027-01-01";

function reviewPolicy(save: "auto" | "review", scopes = ["Personal"], providers = ["faux"]) {
  const raw = JSON.stringify({
    mode: "disabled", scopes: [], providers,
    learning: { scopes, provider: "faux", model: "faux-1", save, since: 1 },
  });
  return { raw, digest: createHash("sha256").update(raw).digest("hex") };
}

async function reviewStore(t: test.TestContext) {
  const root = mkdtempSync(join(tmpdir(), "rill-memory-stability-"));
  const store = await openMemory(join(root, "store"), openNodeSqliteDatabase);
  t.after(async () => {
    try { await store.close(); } catch {}
    rmSync(root, { recursive: true, force: true });
  });
  const claim = async (turn: any, options: { save?: "auto" | "review"; session?: string; owner?: string; policy?: ReturnType<typeof reviewPolicy>; leaseMs?: number; now?: number } = {}) => {
    const save = options.save ?? "auto";
    const policy = options.policy ?? reviewPolicy(save);
    await store.policy(policy.raw);
    const result = await store.reviewClaim({
      session: options.session ?? "session-a", owner: options.owner ?? "owner-a", policyDigest: policy.digest,
      provider: "faux", model: "faux-1", scopes: ["Personal"], save, since: base - 1000, turns: [turn],
      batch: 3, cooldownMs: 60000, leaseMs: options.leaseMs ?? 120000, now: options.now ?? base,
    });
    return { result, digest: policy.digest };
  };
  const commit = async (claimed: { result: any; digest: string }, output: unknown, options: Record<string, unknown> = {}) =>
    await store.reviewCommit({
      runId: claimed.result.run.id, session: "session-a", owner: "owner-a", policyDigest: claimed.digest,
      allowed: true, status: "ok", rawOutput: typeof output === "string" ? output : JSON.stringify(output),
      durationMs: 5, leaseMs: 120000, now: base + 10, ...options,
    } as any);
  return { store, claim, commit };
}

test("a reviewer model missing in one session does not delay review in another", async t => {
  const { store, claim, commit } = await reviewStore(t);
  const turn = { inputEntry: "1", at: base - 100, user: "I prefer tea.", assistant: [], tools: [], signal: true };
  const unavailable = await claim(turn);
  assert.ok(unavailable.result.run);
  const failure = await commit(unavailable, "", { status: "error", errorCode: "model_unavailable" });
  assert.equal(failure.status, "failed");

  const offer = (session: string, now = base + 20) => store.reviewOffer({
    session, since: base - 1000, turns: [turn], batch: 3, cooldownMs: 60000, leaseMs: 120000, now,
  });
  assert.equal((await offer("session-a")).cooldown, true);
  assert.equal((await offer("session-b")).due, true);
  const loaded = await claim(turn, { session: "session-b", now: base + 20 });
  assert.ok(loaded.result.run);
  const success = await commit(loaded, { candidates: [] }, { session: "session-b", now: base + 30 });
  assert.equal(success.status, "completed");
  assert.equal((await offer("session-a", base + 40)).cooldown, true);

  await store.reviewManual({ at: base + 40, session: "session-a" });
  const retry = await claim(turn, { now: base + 50 });
  assert.ok(retry.result.run);
  await commit(retry, { candidates: [] }, { now: base + 60 });
  assert.equal((await offer("session-a", base + 70)).cooldown, false);
});

test("a verdict with a mismatched source cannot make a proposed preference active", async t => {
  const { store, claim, commit } = await reviewStore(t);
  const user = "I prefer tea over coffee.";
  const run = await claim({ inputEntry: "1", at: base - 100, user, assistant: [], tools: [], signal: true });
  assert.ok(run.result.run);
  const result = await commit(run, { candidates: [{
    kind: "preference", scope: "Personal", date: today, text: "Owner prefers tea over coffee.",
    quote: user, sourceEntry: "1", basis: "owner_statement",
  }] }, { rawVerification: JSON.stringify([{ index: 0, sourceEntry: "2", verdict: "supported" }]) });
  assert.equal(result.saved, 0);
  assert.equal(result.pending, 1);
  assert.equal((await store.reviewStatus()).pendingCandidates[0]?.reason, "needs_verification");
  assert.deepEqual(await store.list(), []);
});

test("reflection consolidates only owner-approved current records from its scoped snapshot", async t => {
  for (const change of ["none", "target edited", "outside scope"] as const) {
    const { store, claim, commit } = await reviewStore(t);
    const first = await store.remember({ kind: "fact", scope: "Personal", date: today, text: "I live near the northern pier." });
    const second = await store.remember({
      kind: "fact", scope: change === "outside scope" ? "Work" : "Personal", date: today, text: "My home is near the northern pier.",
    });
    const text = "I live near the southern pier.";
    const run = await claim({ inputEntry: "10", at: base - 100, user: text, assistant: [], tools: [], signal: true });
    assert.ok(run.result.run);
    const targets = [first, second].map(({ id, version, revision }) => ({ id, version, revision }));
    const result = await commit(run, { candidates: [{
      kind: "fact", scope: "Personal", date: today, text, quote: text, sourceEntry: "10", basis: "owner_statement", targets,
    }] }, { rawVerification: JSON.stringify([{ index: 0, sourceEntry: "10", verdict: "supported" }]) });
    assert.equal(result.saved, 0);
    if (change === "outside scope") {
      assert.equal(result.rejected, 1);
      continue;
    }
    assert.equal(result.pending, 1);
    const [candidate] = (await store.reviewStatus()).pendingCandidates;
    assert.deepEqual(candidate!.targets?.map(record => record.text), [first.text, second.text]);
    if (change === "target edited") {
      await store.correct(second, "My home is near the library.");
      await assert.rejects(store.approveCandidate(candidate!.id), /Memory changed/);
      assert.equal((await store.list()).length, 2);
      continue;
    }
    await store.approveCandidate(candidate!.id);
    const [record] = await store.list();
    assert.equal(record?.id, first.id);
    assert.equal(record?.version, first.version + 1);
    assert.equal(record?.text, text);
    assert.equal((await store.list()).length, 1);
    assert.ok((await store.state()).excluded.some(item => item.id === second.id));
    const [changeRecord] = (await store.reviewStatus()).recentChanges;
    assert.equal(changeRecord?.reason, "approved_merge");
    assert.equal(changeRecord?.targets?.length, 2);
    await store.forget(record!);
    assert.deepEqual((await store.reviewStatus()).recentChanges, []);
  }
});

test("a quote spanning sentences uses those sentences rather than unrelated trailing text", () => {
  const turns = sanitizeTurns([{
    inputEntry: "1", at: base - 100,
    user: "I prefer ruled notebooks. That is my standing notebook preference and replaces my previous dot-grid notebook preference. For this reply just acknowledge the update and do not call tools.",
    assistant: [], tools: [], signal: true,
  }]);
  const quote = "I prefer ruled notebooks. That is my standing notebook preference and replaces my previous dot-grid notebook preference.";
  const candidate = checkCandidate({
    kind: "preference", scope: "Personal", date: today, text: "Prefers ruled notebooks.", quote, sourceEntry: "1", basis: "owner_statement",
  }, turns, ["Personal"], sourceMap(turns).get("1"));
  assert.equal(candidate.ok, true);
  assert.equal(candidate.ok && candidate.autoSave, true);
  assert.equal(candidate.ok && candidate.pendingReason, undefined);
});

test("history returns only the active owner quote of a conversation-learned record", async t => {
  const { store, claim, commit } = await reviewStore(t);
  const user = "I prefer tea over coffee.";
  const run = await claim({ inputEntry: "1", at: base - 100, user, assistant: [], tools: [], signal: true });
  const result = await commit(run, { candidates: [{
    kind: "preference", scope: "Personal", date: today, text: "Owner prefers tea over coffee.",
    quote: user, sourceEntry: "1", basis: "owner_statement",
  }] }, { rawVerification: JSON.stringify([{ index: 0, sourceEntry: "1", verdict: "supported" }]) });
  assert.equal(result.saved, 1);
  const [record] = await store.list();
  const found = await store.history("Personal", record!.id);
  assert.equal(found?.source, "conversation:session-a:1");
  assert.equal(found?.quote, user);
  assert.equal(found?.version, 1);
  assert.equal(await store.history("Work", record!.id), undefined);

  const manual = await store.remember({ kind: "preference", scope: "Personal", date: today, text: "Owner prefers short notes." });
  assert.equal(await store.history("Personal", manual.id), undefined);

  const correction = "I prefer cocoa over tea.";
  const next = await claim({ inputEntry: "2", at: base - 50, user: correction, assistant: [], tools: [], signal: true }, { now: base + 20 });
  const staged = await commit(next, { candidates: [{
    kind: "preference", scope: "Personal", date: today, text: "Owner prefers cocoa over tea.",
    quote: correction, sourceEntry: "2", basis: "owner_statement",
    targets: [{ id: record!.id, version: record!.version, revision: record!.revision }],
  }] }, { rawVerification: JSON.stringify([{ index: 0, sourceEntry: "2", verdict: "supported" }]), now: base + 30 });
  assert.equal(staged.pending, 1);
  const [pending] = (await store.reviewStatus()).pendingCandidates;
  await store.approveCandidate(pending!.id);
  const corrected = await store.byId("Personal", record!.id);
  assert.ok(corrected);
  const updated = await store.history("Personal", corrected.id);
  assert.equal(updated?.source, "conversation:session-a:2");
  assert.equal(updated?.quote, correction);
  assert.equal(updated?.version, corrected.version);
  await store.forget(corrected);
  assert.equal(await store.history("Personal", corrected.id), undefined);
});

test("candidate checks distinguish explicit preferences from one-off requests, negation, questions, third parties, unconfirmed wording and fake dates", () => {
  const at = base - 100;
  const turns = sanitizeTurns([
    {
      inputEntry: "1", at,
      user: "This time only, reply in French. My cat is named Miso.",
      assistant: [{ entryId: "2", text: "Sure." }], tools: [], signal: true,
    },
    {
      inputEntry: "3", at,
      user: "I prefer concise answers.",
      assistant: [{ entryId: "4", text: "OK." }], tools: [], signal: true,
    },
    {
      inputEntry: "5", at,
      user: "Maybe I prefer tea.",
      assistant: [{ entryId: "6", text: "OK." }], tools: [], signal: true,
    },
    {
      inputEntry: "7", at,
      user: "If I move to France, I prefer replies in French.",
      assistant: [{ entryId: "8", text: "OK." }], tools: [], signal: true,
    },
    {
      inputEntry: "9", at,
      user: "I don't prefer long answers.",
      assistant: [{ entryId: "10", text: "OK." }], tools: [], signal: true,
    },
    {
      inputEntry: "11", at,
      user: "My friend said \"I prefer replies in French.\"",
      assistant: [{ entryId: "12", text: "OK." }], tools: [], signal: true,
    },
    {
      inputEntry: "13", at,
      user: "Do I prefer short replies?",
      assistant: [{ entryId: "14", text: "Maybe." }], tools: [], signal: true,
    },
    {
      inputEntry: "15", at,
      user: "On 2026-02-01 I visited 码头 Alpha.",
      assistant: [{ entryId: "16", text: "Noted." }], tools: [], signal: true,
    },
  ]);
  const sources = sourceMap(turns);
  const check = (candidate: any) => checkCandidate(candidate, turns, ["Personal"], sources.get(candidate.sourceEntry));

  const unrelated = check({ kind: "preference", scope: "Personal", date: today, text: "Owner prefers long answers in English.", quote: "My cat is named Miso.", sourceEntry: "1", basis: "owner_statement" });
  assert.equal(unrelated.ok, false);
  const oneOffFrench = check({ kind: "preference", scope: "Personal", date: today, text: "Owner prefers replies in French.", quote: "reply in French", sourceEntry: "1", basis: "owner_statement" });
  assert.equal(oneOffFrench.ok, false);
  assert.equal(oneOffFrench.ok ? "" : oneOffFrench.reason, "one_off");
  const fakeEventDate = check({ kind: "event", scope: "Personal", date: "2099-12-31", text: "Owner visited 码头 Alpha.", quote: "visited 码头 Alpha", sourceEntry: "15", basis: "owner_statement" });
  assert.equal(fakeEventDate.ok, false);
  assert.equal(fakeEventDate.ok ? "" : fakeEventDate.reason, "unsupported_date");
  const fakeStatementDate = check({ kind: "preference", scope: "Personal", date: "2099-12-31", text: "Owner prefers concise answers.", quote: "I prefer concise answers.", sourceEntry: "3", basis: "owner_statement" });
  assert.equal(fakeStatementDate.ok, false);
  assert.equal(fakeStatementDate.ok ? "" : fakeStatementDate.reason, "unsupported_date");
  const catFact = check({ kind: "fact", scope: "Personal", date: today, text: "Owner's cat is named Miso.", quote: "My cat is named Miso.", sourceEntry: "1", basis: "owner_statement" });
  assert.equal(catFact.ok, true);
  assert.equal(catFact.ok && catFact.autoSave, false);

  const clear = check({ kind: "preference", scope: "Personal", date: today, text: "Owner prefers concise replies.", quote: "I prefer concise answers.", sourceEntry: "3", basis: "owner_statement" });
  assert.equal(clear.ok, true);
  assert.equal(clear.ok && clear.autoSave, true);
  assert.equal(clear.ok && clear.pendingReason, undefined);

  const uncertain = check({ kind: "preference", scope: "Personal", date: today, text: "Owner prefers tea.", quote: "Maybe I prefer tea.", sourceEntry: "5", basis: "owner_statement" });
  assert.equal(uncertain.ok, true);
  assert.equal(uncertain.ok && uncertain.autoSave, false);
  assert.equal(uncertain.ok && uncertain.pendingReason, "needs_confirmation");

  const hypothetical = check({ kind: "preference", scope: "Personal", date: today, text: "Owner prefers replies in French.", quote: "I prefer replies in French", sourceEntry: "7", basis: "owner_statement" });
  assert.equal(hypothetical.ok, true);
  assert.equal(hypothetical.ok && hypothetical.autoSave, false);
  assert.equal(hypothetical.ok && hypothetical.pendingReason, "hypothetical");

  const negatedMismatch = check({ kind: "preference", scope: "Personal", date: today, text: "Owner prefers long answers.", quote: "I don't prefer long answers.", sourceEntry: "9", basis: "owner_statement" });
  assert.equal(negatedMismatch.ok, false);
  assert.equal(negatedMismatch.ok ? "" : negatedMismatch.reason, "negated");
  const negatedMatch = check({ kind: "preference", scope: "Personal", date: today, text: "Owner does not prefer long answers.", quote: "I don't prefer long answers.", sourceEntry: "9", basis: "owner_statement" });
  assert.equal(negatedMatch.ok, true);
  assert.equal(negatedMatch.ok && negatedMatch.autoSave, false);
  assert.equal(negatedMatch.ok && negatedMatch.pendingReason, "negated_statement");

  const thirdParty = check({ kind: "preference", scope: "Personal", date: today, text: "Owner prefers replies in French.", quote: "I prefer replies in French", sourceEntry: "11", basis: "owner_statement" });
  assert.equal(thirdParty.ok, false);
  assert.equal(thirdParty.ok ? "" : thirdParty.reason, "third_party");
  const question = check({ kind: "preference", scope: "Personal", date: today, text: "Owner prefers short replies.", quote: "prefer short replies", sourceEntry: "13", basis: "owner_statement" });
  assert.equal(question.ok, false);
  assert.equal(question.ok ? "" : question.reason, "question");

  assert.equal(looksConfirmation("Confirmed, that worked."), true);
  assert.equal(looksConfirmation("Not correct, that failed."), false);
  assert.equal(looksConfirmation("That did not work."), false);
});

test("lesson evidence requires a real confirmation or directly supported tool text", () => {
  const at = base - 100;
  const turns = sanitizeTurns([
    {
      inputEntry: "1", at, user: "Not correct, that failed. Remember this lesson: use printf.",
      assistant: [{ entryId: "2", text: "OK." }], tools: [], signal: true,
    },
    {
      inputEntry: "3", at,
      user: "Confirmed, that worked. Remember this reusable lesson: after writing a file, read it back before reporting the path.",
      assistant: [{ entryId: "4", text: "OK." }], tools: [], signal: true,
    },
    {
      inputEntry: "5", at, user: "Inspect the synthetic tool output.",
      assistant: [{ entryId: "6", text: "Checked." }],
      tools: [{ entryId: "7", name: "probe_read", isError: false, text: "ordinary tool read /tmp/verify" }], signal: true,
    },
  ]);
  const sources = sourceMap(turns);
  const check = (candidate: any) => checkCandidate(candidate, turns, ["Personal"], sources.get(candidate.sourceEntry));

  const notConfirmed = check({ kind: "lesson", scope: "Personal", date: today, text: "Use printf for literal lines.", quote: "Remember this lesson: use printf.", sourceEntry: "1", basis: "user_confirmation" });
  assert.equal(notConfirmed.ok, false);
  assert.equal(notConfirmed.ok ? "" : notConfirmed.reason, "not_confirmation");

  const confirmed = check({ kind: "lesson", scope: "Personal", date: today, text: "After writing a file, read it back before reporting the path.", quote: "after writing a file, read it back before reporting the path", sourceEntry: "3", basis: "user_confirmation" });
  assert.equal(confirmed.ok, true);
  assert.equal(confirmed.ok && confirmed.autoSave, true);

  const unrelatedToolLesson = check({ kind: "lesson", scope: "Personal", date: today, text: "Owner prefers jasmine tea.", quote: "ordinary tool read /tmp/verify", sourceEntry: "7", basis: "tool_result" });
  assert.equal(unrelatedToolLesson.ok, false);
  assert.equal(unrelatedToolLesson.ok ? "" : unrelatedToolLesson.reason, "unsupported_content");

  const summarizedToolLesson = check({ kind: "lesson", scope: "Personal", date: today, text: "probe_read returns the synthetic content of a path.", quote: "ordinary tool read /tmp/verify", sourceEntry: "7", basis: "tool_result" });
  assert.equal(summarizedToolLesson.ok, true);
  assert.equal(summarizedToolLesson.ok && summarizedToolLesson.autoSave, false);
  assert.equal(summarizedToolLesson.ok && summarizedToolLesson.pendingReason, "needs_verification");
});

test("review prompt construction redacts credentials, withholds risky tool output, drops assistant text and filters existing records", async t => {
  const rawTurn = {
    inputEntry: "1", at: base - 100,
    user: "I prefer concise answers. My API key is sk-abcdefghijklmnop and password=EXAMPLE_NOT_REAL.",
    assistant: [{ entryId: "2", text: "UNRELATED-ASSISTANT-REPLY" }],
    tools: [
      { entryId: "3", name: "bash", isError: false, text: "FULL BASH OUTPUT\npassword=EXAMPLE_NOT_REAL\n-----BEGIN RSA PRIVATE KEY-----\nMIIEsecretbody\n-----END RSA PRIVATE KEY-----" },
      { entryId: "4", name: "mcp_calendar__list", isError: false, text: "Private calendar entries 9911" },
      { entryId: "5", name: "probe_read", isError: false, text: "ordinary tool read /tmp/verify" },
    ],
    signal: true,
  };
  const turns = sanitizeTurns([rawTurn]);
  assert.equal(turns.length, 1);
  assert.deepEqual(turns[0]!.assistant, []);
  assert.doesNotMatch(turns[0]!.user, /sk-abcdefghijklmnop|EXAMPLE_NOT_REAL|password=/);
  assert.match(turns[0]!.user, /concise answers/);
  assert.equal(turns[0]!.tools[0]!.text, WITHHELD_TOOL_TEXT);
  assert.equal(turns[0]!.tools[1]!.text, WITHHELD_TOOL_TEXT);
  assert.equal(turns[0]!.tools[2]!.text, "ordinary tool read /tmp/verify");

  const existing = [
    { kind: "preference", scope: "Personal", date: today, text: "Owner prefers tea." },
    { kind: "preference", scope: "Work", date: today, text: "Owner prefers coffee." },
    { kind: "fact", scope: "Personal", date: today, text: "password=EXAMPLE_NOT_REAL" },
  ];
  const prompt = buildReviewPrompt(turns, existing, ["Personal"]);
  const body = prompt.user;
  assert.doesNotMatch(body, /sk-abcdefghijklmnop|EXAMPLE_NOT_REAL|MIIEsecretbody|BEGIN RSA PRIVATE KEY/);
  assert.doesNotMatch(body, /FULL BASH OUTPUT|Private calendar entries 9911|UNRELATED-ASSISTANT-REPLY/);
  assert.doesNotMatch(body, /Owner prefers coffee/);
  assert.match(body, /Owner prefers tea/);
  assert.match(body, /"date":"2027-01-01"/);

  assert.equal(looksSecret("password=EXAMPLE_NOT_REAL"), true);
  assert.equal(looksSecret("-----BEGIN PRIVATE KEY-----\nabc\n-----END PRIVATE KEY-----"), true);
  assert.equal(looksSecret("My API key is sk-abcdefghijklmnop."), true);
  assert.equal(looksSecret("A password policy should exist."), false);
  assert.equal(redactSecrets("api_key=abc123456").hidden, false);
  assert.doesNotMatch(redactSecrets("api_key=abc123456").text, /abc123456/);

  const fixture = await reviewStore(t);
  await fixture.store.remember({ kind: "preference", scope: "Personal", date: today, text: "Owner prefers tea." });
  await fixture.store.remember({ kind: "preference", scope: "Work", date: today, text: "Owner prefers coffee." });
  const claimed = await fixture.claim(rawTurn);
  assert.ok(claimed.result.run);
  assert.doesNotMatch(JSON.stringify(claimed.result.turns), /sk-abcdefghijklmnop|EXAMPLE_NOT_REAL|FULL BASH OUTPUT|Private calendar entries 9911|UNRELATED-ASSISTANT-REPLY|MIIEsecretbody/);
  assert.equal(claimed.result.existing.length, 1);
});

test("same-batch duplicates and conflicts are compared, and forgotten paraphrases wait for explicit review", async t => {
  const fixture = await reviewStore(t);
  const { store, claim, commit } = fixture;

  const duplicateTurn = {
    inputEntry: "1", at: base - 100, user: "I prefer concise replies.",
    assistant: [{ entryId: "2", text: "OK" }], tools: [], signal: true,
  };
  const duplicateRun = await claim(duplicateTurn);
  const duplicateDone = await commit(duplicateRun, { candidates: [
    { kind: "preference", scope: "Personal", date: today, text: "Owner prefers concise replies.", quote: "I prefer concise replies.", sourceEntry: "1", basis: "owner_statement" },
    { kind: "preference", scope: "Personal", date: today, text: "Owner prefers brief replies.", quote: "I prefer concise replies.", sourceEntry: "1", basis: "owner_statement" },
  ] }, { rawVerification: JSON.stringify([
    { index: 0, sourceEntry: "1", verdict: "supported" },
    { index: 1, sourceEntry: "1", verdict: "supported" },
  ]) });
  assert.equal(duplicateDone.saved, 1);
  assert.equal(duplicateDone.duplicates, 1);
  assert.equal((await store.list()).filter(row => row.kind === "preference").length, 1);

  // A fresh store for same-batch conflicts.
  const root2 = mkdtempSync(join(tmpdir(), "rill-memory-stability-"));
  const store2 = await openMemory(join(root2, "store"), openNodeSqliteDatabase);
  t.after(async () => { try { await store2.close(); } catch {} rmSync(root2, { recursive: true, force: true }); });
  const policy = reviewPolicy("auto");
  await store2.policy(policy.raw);
  const conflictTurn = {
    inputEntry: "1", at: base - 100, user: "Please always reply in English. Please always reply in Chinese.",
    assistant: [{ entryId: "2", text: "OK" }], tools: [], signal: true,
  };
  const conflictClaim = await store2.reviewClaim({
    session: "s", owner: "o", policyDigest: policy.digest, provider: "faux", model: "faux-1", scopes: ["Personal"],
    save: "auto", since: base - 1000, turns: [conflictTurn], batch: 3, cooldownMs: 60000, leaseMs: 120000, now: base,
  });
  assert.ok(conflictClaim.run);
  const conflictDone = await store2.reviewCommit({
    runId: conflictClaim.run.id, session: "s", owner: "o", policyDigest: policy.digest, allowed: true, status: "ok",
    rawOutput: JSON.stringify({ candidates: [
      { kind: "preference", scope: "Personal", date: today, text: "Always answer in English.", quote: "Please always reply in English.", sourceEntry: "1", basis: "owner_statement" },
      { kind: "preference", scope: "Personal", date: today, text: "Always answer in Chinese.", quote: "Please always reply in Chinese.", sourceEntry: "1", basis: "owner_statement" },
    ] }), durationMs: 1, leaseMs: 120000, now: base + 1,
  });
  assert.equal(conflictDone.saved, 0);
  assert.equal(conflictDone.pending, 2);
  assert.equal((await store2.list()).filter(row => row.kind === "preference").length, 0);
  const pendingConflicts = (await store2.reviewStatus()).pendingCandidates;
  assert.equal(pendingConflicts.every(item => item.reason === "conflict"), true);
  const firstApproved = await store2.approveCandidate(pendingConflicts[0]!.id);
  assert.equal(firstApproved.status, "saved");
  await assert.rejects(store2.approveCandidate(pendingConflicts[1]!.id), /conflicts with a current record/);
  assert.equal((await store2.list()).filter(row => row.kind === "preference").length, 1);

  // A fresh store verifies forgotten paraphrase and exact-source replay handling.
  const root3 = mkdtempSync(join(tmpdir(), "rill-memory-stability-"));
  const store3 = await openMemory(join(root3, "store"), openNodeSqliteDatabase);
  t.after(async () => { try { await store3.close(); } catch {} rmSync(root3, { recursive: true, force: true }); });
  const forgetPolicy = reviewPolicy("auto");
  await store3.policy(forgetPolicy.raw);
  const remembered = await store3.remember({ kind: "preference", scope: "Personal", date: today, text: "Owner prefers concise answers." });
  await store3.forget(remembered);
  const paraphraseTurn = {
    inputEntry: "20", at: base - 50, user: "I prefer short replies.",
    assistant: [{ entryId: "21", text: "OK" }], tools: [], signal: true,
  };
  const paraphraseClaim = await store3.reviewClaim({
    session: "session-a", owner: "owner-a", policyDigest: forgetPolicy.digest, provider: "faux", model: "faux-1",
    scopes: ["Personal"], save: "auto", since: base - 1000, turns: [paraphraseTurn], batch: 3, cooldownMs: 60000,
    leaseMs: 120000, now: base,
  });
  assert.ok(paraphraseClaim.run);
  const paraphraseDone = await store3.reviewCommit({
    runId: paraphraseClaim.run.id, session: "session-a", owner: "owner-a", policyDigest: forgetPolicy.digest, allowed: true,
    status: "ok", rawOutput: JSON.stringify({ candidates: [
      { kind: "preference", scope: "Personal", date: today, text: "Owner prefers brief replies.", quote: "I prefer short replies.", sourceEntry: "20", basis: "owner_statement" },
    ] }), durationMs: 1, leaseMs: 120000, now: base + 1,
  });
  assert.equal(paraphraseDone.saved, 0);
  assert.equal(paraphraseDone.pending, 1);
  assert.equal((await store3.list()).filter(row => row.kind === "preference").length, 0);
  const forgottenCandidate = (await store3.reviewStatus()).pendingCandidates.find(item => item.reason === "possibly_forgotten")!;
  assert.ok(forgottenCandidate);
  const restored = await store3.approveCandidate(forgottenCandidate.id);
  assert.equal(restored.status, "saved");
  assert.equal((await store3.list()).filter(row => row.kind === "preference").length, 1);

  // Replaying the exact old source session and entry is rejected even from an old in-flight run.
  const sourceRecord = await store3.remember({
    kind: "fact", scope: "Personal", date: today, text: "Old source fact.",
    provenance: { session: "old-session", entry: "77", basis: "owner_statement" },
  });
  await store3.forget(sourceRecord);
  const sourceTurn = {
    inputEntry: "77", at: base - 40, user: "I prefer oolong tea in the evening.",
    assistant: [{ entryId: "78", text: "OK" }], tools: [], signal: true,
  };
  const sourcePolicy = reviewPolicy("auto");
  await store3.policy(sourcePolicy.raw);
  const sourceClaim = await store3.reviewClaim({
    session: "old-session", owner: "owner-a", policyDigest: sourcePolicy.digest, provider: "faux", model: "faux-1",
    scopes: ["Personal"], save: "auto", since: base - 1000, turns: [sourceTurn], batch: 3, cooldownMs: 60000,
    leaseMs: 120000, now: base,
  });
  assert.ok(sourceClaim.run);
  const sourceDone = await store3.reviewCommit({
    runId: sourceClaim.run.id, session: "old-session", owner: "owner-a", policyDigest: sourcePolicy.digest, allowed: true,
    status: "ok", rawOutput: JSON.stringify({ candidates: [
      { kind: "preference", scope: "Personal", date: today, text: "Owner prefers oolong tea in the evening.", quote: "I prefer oolong tea in the evening.", sourceEntry: "77", basis: "owner_statement" },
    ] }), durationMs: 1, leaseMs: 120000, now: base + 1,
  });
  assert.equal(sourceDone.rejected, 1);
  assert.equal(sourceDone.saved, 0);
  assert.equal(sourceDone.pending, 0);
});

test("commit rechecks the current policy, lease, session, owner and duplicate delivery", async t => {
  const fixture = await reviewStore(t);
  const { store, claim, commit } = fixture;
  const turn = {
    inputEntry: "1", at: base - 100, user: "I prefer jasmine tea in the afternoon.",
    assistant: [{ entryId: "2", text: "OK" }], tools: [], signal: true,
  };
  const candidate = {
    kind: "preference", scope: "Personal", date: today, text: "Owner prefers jasmine tea in the afternoon.",
    quote: "I prefer jasmine tea in the afternoon.", sourceEntry: "1", basis: "owner_statement",
  };

  // Authorization revoked after the claim and before commit.
  const revokedRun = await claim(turn);
  await store.policy(JSON.stringify({ mode: "disabled", scopes: [], providers: [] }));
  const revokedDone = await commit(revokedRun, { candidates: [candidate] }, { policyDigest: revokedRun.digest });
  assert.equal(revokedDone.status, "rejected");
  assert.equal(revokedDone.error, "revoked");
  assert.equal((await store.list()).length, 0);

  // Changed provider/scope or save policy also revokes the stale run.
  const changedRun = await claim(turn);
  const changedPolicy = reviewPolicy("review");
  await store.policy(changedPolicy.raw);
  const changedDone = await commit(changedRun, { candidates: [candidate] }, { policyDigest: changedRun.digest });
  assert.equal(changedDone.status, "rejected");
  assert.equal(changedDone.error, "revoked");
  assert.equal((await store.list()).length, 0);

  // Authorize reports revocation and lease expiry without sending a request.
  const authRun = await claim(turn);
  assert.deepEqual(await store.reviewAuthorize({ runId: authRun.result.run!.id, session: "session-a", owner: "owner-a", leaseMs: 120000, now: base + 1 }), { ok: true });
  const saveReview = reviewPolicy("review");
  await store.policy(saveReview.raw);
  assert.deepEqual(await store.reviewAuthorize({ runId: authRun.result.run!.id, session: "session-a", owner: "owner-a", leaseMs: 120000, now: base + 2 }), { ok: false, reason: "revoked" });
  await commit(authRun, { candidates: [] }, { status: "cancelled", errorCode: "revoked" });
  const leaseRun = await claim(turn, { leaseMs: 1000 });
  assert.deepEqual(await store.reviewAuthorize({ runId: leaseRun.result.run!.id, session: "session-a", owner: "owner-a", leaseMs: 1000, now: base + 2000 }), { ok: false, reason: "lease_expired" });
  const leaseDone = await commit(leaseRun, { candidates: [candidate] }, { leaseMs: 1000, now: base + 2000 });
  assert.equal(leaseDone.status, "failed");
  assert.equal(leaseDone.error, "lease_expired");
  assert.equal((await store.list()).length, 0);

  // Another session or owner cannot commit this run.
  const guardedRun = await claim(turn);
  const wrongSession = await commit(guardedRun, { candidates: [candidate] }, { session: "other-session" });
  assert.equal(wrongSession.status, "rejected");
  assert.equal(wrongSession.error, "session_mismatch");
  const wrongOwner = await commit(guardedRun, { candidates: [candidate] }, { owner: "other-owner" });
  assert.equal(wrongOwner.status, "rejected");
  assert.equal(wrongOwner.error, "session_mismatch");
  assert.equal((await store.list()).length, 0);
  const accepted = await commit(guardedRun, { candidates: [candidate] }, {
    rawVerification: JSON.stringify([{ index: 0, sourceEntry: candidate.sourceEntry, verdict: "supported" }]),
  });
  assert.equal(accepted.status, "completed");
  assert.equal(accepted.saved, 1);
  // Duplicate completion returns the existing outcome and writes nothing further.
  const second = { kind: "preference", scope: "Personal", date: today, text: "Owner prefers green tea in the morning.", quote: "I prefer green tea in the morning.", sourceEntry: "1", basis: "owner_statement" };
  const duplicate = await commit(guardedRun, { candidates: [second] });
  assert.equal(duplicate.duplicate, true);
  assert.equal(duplicate.status, "completed");
  assert.equal(duplicate.saved, 1);
  assert.equal((await store.list()).length, 1);
  const status = await store.reviewStatus();
  assert.equal(status.recentRuns.find(run => run.id === guardedRun.result.run!.id)?.saved, 1);

  // Claim refuses after the policy changed and manual review markers are tied to their session.
  const before = await claim(turn);
  const stalePolicy = reviewPolicy("auto");
  await store.policy(stalePolicy.raw);
  // The policy differs only by its same raw value; change the provider list to force a stale digest.
  const rawStale = JSON.stringify({ mode: "all", scopes: ["Personal"], providers: ["faux"], learning: { scopes: ["Personal"], provider: "faux", model: "faux-1", save: "auto", since: 1 } });
  await store.policy(rawStale);
  const staleClaim = await store.reviewClaim({
    session: "session-a", owner: "owner-a", policyDigest: before.digest, provider: "faux", model: "faux-1",
    scopes: ["Personal"], save: "auto", since: base - 1000, turns: [turn], batch: 3, cooldownMs: 60000, leaseMs: 120000, now: base,
  });
  assert.equal(staleClaim.reason, "policy_changed");

  const manualPolicy = reviewPolicy("review");
  await store.policy(manualPolicy.raw);
  await store.reviewManual({ at: base, session: "session-b" });
  const quietTurn = {
    inputEntry: "50", at: base - 50, user: "This is an ordinary statement of fact.",
    assistant: [{ entryId: "51", text: "OK" }], tools: [], signal: false,
  };
  const sessionAClaim = await store.reviewClaim({
    session: "session-a", owner: "owner-a", policyDigest: manualPolicy.digest, provider: "faux", model: "faux-1",
    scopes: ["Personal"], save: "review", since: base - 1000, turns: [quietTurn], batch: 3, cooldownMs: 60000,
    leaseMs: 120000, now: base,
  });
  assert.equal(sessionAClaim.reason, "not_due");
  assert.equal((await store.reviewStatus()).manualPending, true);
  const sessionBClaim = await store.reviewClaim({
    session: "session-b", owner: "owner-a", policyDigest: manualPolicy.digest, provider: "faux", model: "faux-1",
    scopes: ["Personal"], save: "review", since: base - 1000, turns: [quietTurn], batch: 3, cooldownMs: 60000,
    leaseMs: 120000, now: base,
  });
  assert.ok(sessionBClaim.run);
  assert.equal((await store.reviewStatus()).manualPending, false);
});

test("explicit owner restatement works, unrelated facts do not conflict, and stale correction targets are rejected", async t => {
  const fixture = await reviewStore(t);
  const { store, claim, commit } = fixture;

  // Unrelated facts in the same batch both reach review instead of matching on one broad word.
  const turn = {
    inputEntry: "1", at: base - 100, user: "I drink jasmine tea and I bought a kettle.",
    assistant: [{ entryId: "2", text: "OK" }], tools: [], signal: true,
  };
  const run = await claim(turn);
  const unrelated = await commit(run, { candidates: [
    { kind: "fact", scope: "Personal", date: today, text: "Owner drinks jasmine tea.", quote: "I drink jasmine tea", sourceEntry: "1", basis: "owner_statement" },
    { kind: "fact", scope: "Personal", date: today, text: "Owner bought a kettle.", quote: "I bought a kettle", sourceEntry: "1", basis: "owner_statement" },
  ] }, { rawVerification: JSON.stringify([
    { index: 0, sourceEntry: "1", verdict: "supported" },
    { index: 1, sourceEntry: "1", verdict: "supported" },
  ]) });
  assert.equal(unrelated.rejected, 0, JSON.stringify(unrelated));
  assert.equal(unrelated.saved, 0);
  assert.equal(unrelated.pending, 2);
  for (const candidate of (await store.reviewStatus()).pendingCandidates) {
    assert.equal(candidate.reason, "manual_review");
    const result = await store.approveCandidate(candidate.id);
    assert.equal(result.status, "saved");
  }
  const records = await store.list();
  assert.equal(records.filter(row => row.kind === "fact").length, 2);

  // An owner can explicitly restate a forgotten value through the manual remember path.
  const remembered = await store.remember({ kind: "preference", scope: "Personal", date: today, text: "Owner prefers concise answers." });
  await store.forget(remembered);
  const restoredByOwner = await store.remember({ kind: "preference", scope: "Personal", date: today, text: "Owner prefers concise answers." });
  assert.equal(restoredByOwner.text, "Owner prefers concise answers.");
  assert.equal((await store.list()).some(row => row.text === restoredByOwner.text), true);

  // A pending candidate whose existing target changed cannot be approved against the old snapshot.
  const root2 = mkdtempSync(join(tmpdir(), "rill-memory-stability-"));
  const store2 = await openMemory(join(root2, "store"), openNodeSqliteDatabase);
  t.after(async () => { try { await store2.close(); } catch {} rmSync(root2, { recursive: true, force: true }); });
  const policy = reviewPolicy("auto");
  await store2.policy(policy.raw);
  const original = await store2.remember({ kind: "preference", scope: "Personal", date: today, text: "Owner prefers concise replies." });
  const changeTurn = {
    inputEntry: "9", at: base - 100, user: "I prefer long replies.",
    assistant: [{ entryId: "10", text: "OK" }], tools: [], signal: true,
  };
  const changeClaim = await store2.reviewClaim({
    session: "s", owner: "o", policyDigest: policy.digest, provider: "faux", model: "faux-1", scopes: ["Personal"],
    save: "auto", since: base - 1000, turns: [changeTurn], batch: 3, cooldownMs: 60000, leaseMs: 120000, now: base,
  });
  assert.ok(changeClaim.run);
  const staged = await store2.reviewCommit({
    runId: changeClaim.run.id, session: "s", owner: "o", policyDigest: policy.digest, allowed: true, status: "ok",
    rawOutput: JSON.stringify({ candidates: [
      { kind: "preference", scope: "Personal", date: today, text: "Owner prefers long replies.", quote: "I prefer long replies.", sourceEntry: "9", basis: "owner_statement" },
    ] }), durationMs: 1, leaseMs: 120000, now: base + 1,
  });
  assert.equal(staged.pending, 1);
  const pending = (await store2.reviewStatus()).pendingCandidates[0]!;
  assert.equal(pending.reason, "conflict");
  const latest = (await store2.list()).find(row => row.id === original.id)!;
  await store2.correct(latest, "Owner prefers detailed answers.");
  await assert.rejects(store2.approveCandidate(pending.id), /Memory changed/);
  assert.equal((await store2.list()).filter(row => row.kind === "preference").length, 1);
});
