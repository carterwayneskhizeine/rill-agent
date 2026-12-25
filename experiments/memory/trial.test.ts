import assert from "node:assert/strict";
import { appendFileSync, readFileSync, unlinkSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { sandbox, note, correction, episode, unrelated, otherProject } from "./fixtures.ts";
import { startPi, endpoint, type Call } from "./pi.ts";
import { Store, type Memory } from "../../src/memory/store.ts";

const question = "Atlas 项目简历用什么样式，导出测试结果如何？请注明来源。";
const recall = { name: "recall", args: { scope: "Atlas", query: "Atlas 简历" } };
const searches = ["memory_overview", "memory_read", "recall"];

test("installed Pi CLI with a loopback model and disposable sessions", async t => {
  const { root, dir, cleanup } = sandbox();
  const store = new Store(dir);
  const model = await endpoint(root);
  const sessions = new Set<ReturnType<typeof startPi>>();
  function open(enabled = true, file?: string) {
    const pi = startPi(root, enabled, file);
    sessions.add(pi);
    return pi;
  }
  t.after(async () => {
    await Promise.all([...sessions].map(pi => pi.close()));
    model.close();
    store.close();
    cleanup();
  });
  for (const item of [episode, unrelated, otherProject]) store.remember(item);
  const forbidden = ["FERN678", "diary.md", "海棠", "draft.md", "summary-only"];
  let checked = 0;

  async function ask(pi: ReturnType<typeof startPi>, prompt: string, call?: Call,
                     mutation?: Call, retired: string[] = []) {
    model.schedule(call ?? recall, mutation);
    await pi.command("prompt", prompt);
    const sent = model.requests.splice(0);
    assert.equal(sent.length, call ? 2 : 1, "unexpected provider request count");
    for (const payload of sent) {
      const body = JSON.stringify(payload);
      assert.ok(forbidden.every(word => !body.includes(word)), "unexpected data in provider request");
      const action = mutation ?? call;
      const tools = action && !searches.includes(action.name) ? [...searches, action.name].sort() : searches;
      assert.deepEqual((payload.tools ?? []).map(tool => tool.function.name).sort(), call ? tools : []);
      if (!call) {
        assert.ok(["青藤", "ZK745", note.source, episode.source].every(word => !body.includes(word)),
          "stock Pi received memory");
      }
      checked++;
    }
    if (mutation) {
      const last = (await pi.command("get_messages")).messages.at(-1);
      assert.equal(last.role, "toolResult");
      assert.equal(last.toolName, mutation.name);
      assert.ok(!last.isError);
      assert.match(last.content[0].text, mutation.name === "update" ? /已更新/ : /已从当前记忆中删除/);
      forbidden.push(...retired);
      assert.ok(forbidden.every(word => !JSON.stringify(last.content).includes(word)));
    }
    assert.ok(JSON.stringify(sent[0].messages).includes(prompt));
    assert.ok(!sent[0].messages.some(m => m.role === "tool"));
    if (!call) return;
    const response = sent[1].messages.at(-1)!;
    assert.equal(response.role, "tool");
    assert.ok(response.tool_call_id);
    assert.ok(typeof response.content === "string");
    return response.content;
  }

  async function check(pi: ReturnType<typeof startPi>, expected: object[]) {
    const response = JSON.parse((await ask(pi, question, recall))!);
    const rows: Memory[] = response.matches ?? response;
    assert.equal(rows.length, expected.length);
    for (const record of expected) {
      assert.ok(rows.some(row => Object.entries(record).every(([key, val]) => row[key as keyof Memory] === val)),
        "missing expected record or attribution");
    }
    return rows;
  }

  const baseline = open(false);
  const old = open();
  const saved = JSON.parse((await ask(old, "请记住这条简历要求 " + note.text, { name: "remember", args: note }))!);
  assert.equal(saved.id, note.id);
  await check(old, [note, episode]);
  const original = await old.command("get_state");
  const prior = (await old.command("get_messages")).messages;
  assert.ok(prior.some((m: { role: string }) => m.role === "toolResult" &&
    JSON.stringify(m).includes("青藤") && JSON.stringify(m).includes("ZK745")));

  await ask(baseline, question);
  assert.equal((await baseline.command("get_messages")).messages.at(-1).content[0].text, "No result");
  await baseline.close();
  sessions.delete(baseline);
  const fresh = open();
  assert.notEqual((await fresh.command("get_state")).sessionId, original.sessionId);
  const rows = await check(fresh, [note, episode]);
  const event = rows.find(r => r.id === episode.id)!;
  t.diagnostic("Stock Pi has zero tools. Fresh Pi retrieves layout and export with dates and sources.");

  // Seed a real Pi session with the documented retain-none compaction entry.
  // Check that Pi projects the stale summary before relying on this fixture.
  const file = (await fresh.command("get_state")).sessionFile;
  await fresh.close();
  sessions.delete(fresh);
  const last = JSON.parse(readFileSync(file, "utf8").trim().split("\n").at(-1)!);
  appendFileSync(file, JSON.stringify({
    type: "compaction", id: "abcde123", parentId: last.id, timestamp: new Date().toISOString(),
    firstKeptEntryId: "abcde123", tokensBefore: 5000, summary: "summary-only " + note.text + episode.text,
  }) + "\n");
  const compacted = open(true, file);
  const history = (await compacted.command("get_messages")).messages;
  assert.ok(history.some((m: { role: string; summary: string }) =>
    m.role === "compactionSummary" && m.summary.includes("summary-only")));

  const writer = open();
  async function checkNew(expected: object[]) {
    const previous = (await writer.command("get_state")).sessionId;
    assert.equal((await writer.command("new_session")).cancelled, false);
    assert.notEqual((await writer.command("get_state")).sessionId, previous);
    await check(writer, expected);
  }
  const lookup = (id: string) => ({ name: "recall", args: { scope: "Atlas", query: id } });
  await ask(writer, "更正青藤简历样式 " + correction.text, lookup(note.id),
    { name: "update", args: correction }, ["青藤", note.source]);
  assert.ok(!store.current([saved]));
  const updated = { ...note, ...correction };
  await check(old, [updated, episode]);
  await checkNew([updated, episode]);

  await ask(writer, "忘记导出记录 ZK745", lookup(event.id),
    { name: "forget", args: {} }, ["ZK745", episode.source, "导出测试通过"]);
  assert.ok(!store.current([event]));
  await check(writer, [updated]);
  await check(old, [updated]);
  await check(compacted, [updated]);
  const attempt = { date: "2026-04-02", text: "obsolete write", source: "old.md" };
  for (const { id, revision } of [saved, event]) {
    const rejection = await ask(old, "更正记忆，使用旧版本", {
      name: "update", args: { id, revision, ...attempt },
    });
    assert.match(rejection!, /stale/);
  }
  assert.match((await ask(old, "请记住这条已删除的记录", {
    name: "remember", args: { ...attempt, id: event.id, kind: "episode", scope: "Atlas" },
  }))!, /removed/);
  await checkNew([updated]);
  t.diagnostic("Live, new and resumed sessions exclude superseded text, deleted event and summary.");

  store.rebuild();
  await check(old, [updated]);
  await checkNew([updated]);
  assert.deepEqual(store.recall("Atlas", "ZK745"), []);
  const path = join(dir, "layout.md");
  writeFileSync(path, readFileSync(path, "utf8").replace("白桦", "流云"));
  forbidden.push("白桦");
  const edited = { ...updated, text: updated.text.replace("白桦", "流云") };
  await check(old, [edited]);
  await checkNew([edited]);
  unlinkSync(path);
  forbidden.push("流云", correction.source);
  await check(old, []);
  await checkNew([]);
  store.rebuild();
  await check(old, []);
  await checkNew([]);
  assert.equal((await old.command("get_state")).sessionId, original.sessionId);
  assert.equal(store.recall("Atlas", "私人")[0].id, unrelated.id);
  t.diagnostic("Stale writes rejected. Direct Markdown edits and removal survive a rebuild.");
  assert.equal(model.requests.length, 0);
  t.diagnostic(`Checked ${checked} HTTP requests including initial prompts and all follow-ups.`);
});
