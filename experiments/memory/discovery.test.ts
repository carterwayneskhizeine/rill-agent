import assert from "node:assert/strict";
import { join } from "node:path";
import { unlinkSync, writeFileSync } from "node:fs";
import { test } from "node:test";
import { sandbox, episode } from "./fixtures.ts";
import { Store } from "./store.ts";
import { questions, sample } from "./sample.ts";
import { supported } from "./discovery.ts";
import { endpoint, startPi } from "./pi.ts";

test("inventory, scoped search, bilingual questions and source checks", t => {
  const { root, dir, cleanup } = sandbox();
  const library = sample(root);
  const store = new Store(dir, undefined, library);
  t.after(() => { store.close(); cleanup(); });
  store.remember(episode);
  const { page, ref } = store.overview(0, 3);
  assert.deepEqual([page.total, page.files, page.scopes, page.next], [10, 8, 2, 3]);
  assert.equal(store.overview(3).page.entries.length, 8);
  assert.ok(!JSON.stringify(store.overview()).includes("PRIVATE723"));
  assert.ok(store.current([ref]));
  assert.ok(page.entries.some(e => "directory" in e && e.directory === "topics" && e.count === 7));
  assert.ok(Buffer.byteLength(JSON.stringify(store.overview(0, 10, 240).page)) <= 240);
  for (const [q, expected] of [
    [questions[1], "INFP"], [questions[2], "展览设计师"], [questions[3], "PaperMoon"],
    [questions[4], "展览设计师"], ["林雾", "INFP"], ["Mistfox", "INFP"],
    ["Where did I work in Shanghai?", "展览设计师"], ["What are my projects?", "PaperMoon"],
    ["我的偏好是什么？", "乌龙茶"], ["What is my career?", "展览设计师"],
  ]) assert.ok(store.automatic(q)[0]?.text.includes(expected), q);
  assert.equal(store.recall(undefined, "林雾")[0].file, "topics/bio.md");
  assert.equal(store.recall("Atlas", "林雾").length, 0);
  assert.equal(store.recall("library", "来源索引")[0].file, "sources.md");
  assert.deepEqual(store.automatic(questions[5]), []);
  assert.deepEqual(store.automatic("Which beverage would I order?"), []);
  const rows = store.read(undefined, "topics/bio.md");
  assert.deepEqual(store.read(rows[0].id), rows);
  assert.equal(store.read(undefined, "topics/build.md", 1)[0].source, "topics/build.md#L4");
  assert.equal(store.read(undefined, "topics/build.md").length, 1);
  assert.equal(store.recall(undefined, "上海 工作 详情")[0].file, "topics/jobs.md");
  assert.ok(supported("`topic notes.md#L3`", [{ ...rows[0], source: "topic notes.md#L3" }]));
  assert.deepEqual(store.read(undefined, "../topics/bio.md"), []);
  assert.ok(supported("INFP (topics/bio.md#L2)", rows));
  for (const bad of ["fake.md", "topics/bio.md#L5", "topics/bio.md#L2-L9", "“假的”", "1999-01-01"]) assert.ok(!supported(bad, rows));
  unlinkSync(join(library, "topics/bio.md"));
  assert.deepEqual(store.read(rows[0].id), []);
  assert.notEqual(store.revisions().get(ref.id), ref.revision);
});

test("Pi sends bounded discovery results and filters fabricated references", async t => {
  const { root, cleanup } = sandbox();
  const library = sample(root);
  const model = await endpoint(root);
  const pi = startPi(root, true, undefined, true);
  t.after(async () => { await pi.close(); model.close(); cleanup(); });
  async function ask(prompt: string) {
    await pi.command("prompt", prompt);
    const requests = model.requests.splice(0);
    assert.doesNotMatch(JSON.stringify(requests), /PRIVATE723|OTHER937|fake\.md/);
    return requests;
  }
  const overview = await ask(questions[0]);
  assert.ok(!overview[0].tools?.some(t => t.function.name === "memory_read"));
  assert.match(JSON.stringify(overview), /topics\/jobs.md/);
  assert.doesNotMatch(JSON.stringify(overview), /INFP/);
  model.answer("你是 INFP，来源 fake.md#L8");
  await ask(questions[1]);
  assert.match((await pi.command("get_messages")).messages.at(-1).content[0].text, /核实/);
  model.schedule({ name: "recall", args: { query: "mbti" } });
  const duplicate = await ask(questions[1]);
  assert.match(JSON.stringify(duplicate.at(-1)?.messages.at(-1)), /Already supplied/);
  writeFileSync(join(library, "topics/bio.md"), "# 简介\nMBTI 是 ISTJ。");
  model.schedule({ name: "memory_read", args: { file: "topics/bio.md" } });
  const read = await ask("查阅档案");
  assert.match(JSON.stringify(read), /ISTJ/);
  assert.doesNotMatch(JSON.stringify(read), /INFP/);
  model.schedule({ name: "memory_overview", args: { limit: 2 } });
  assert.match(JSON.stringify((await ask("列目录")).at(-1)?.messages.at(-1)), /next/);
  const miss = { name: "recall", args: { query: "独角兽" } };
  model.schedule(miss, miss, miss, miss);
  const empty = await ask(questions[5]);
  assert.equal(empty.length, 4);
  assert.match(JSON.stringify(empty.at(-1)?.messages.at(-1)), /No match/);
  assert.ok(!empty.at(-1)?.tools?.some(t => t.function.name === "recall"));
});
