import assert from "node:assert/strict";
import { join } from "node:path";
import { existsSync, readFileSync, unlinkSync, writeFileSync } from "node:fs";
import { test } from "node:test";
import { sandbox, episode } from "./fixtures.ts";
import { Store } from "../../src/memory/store.ts";
import { questions, sample } from "./sample.ts";
import { intent, supported } from "../../src/memory/discovery.ts";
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
  for (const bad of ["fake.md", "topics/bio.md#L5", "topics/bio.md#L2-L9", "原文是“假的”", "记录显示 1999-01-01"]) assert.ok(!supported(bad, rows));
  assert.ok(supported("我把“明天”写成 1999-01-01。", rows));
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

test("Pi keeps conversation separate from inventory, failed lookups and citations", async t => {
  const { root, cleanup } = sandbox();
  const library = sample(root);
  const model = await endpoint(root);
  let pi = startPi(root, true, undefined, true);
  t.after(async () => { await pi.close(); model.close(); cleanup(); });
  async function ask(prompt: string, reply: string, calls = 1) {
    model.answer(reply);
    await pi.command("prompt", prompt);
    const sent = model.requests.splice(0);
    assert.equal(sent.length, calls);
    const body = JSON.stringify(sent);
    assert.doesNotMatch(body, /PRIVATE723|OTHER937|fake\.md|引用无法核实|当前记忆中未找到/);
    const file = (await pi.command("get_state")).sessionFile;
    const last = JSON.parse(readFileSync(file, "utf8").trim().split("\n").at(-1)!).message;
    assert.deepEqual(last, (await pi.command("get_messages")).messages.at(-1));
    assert.equal(last.role, "assistant");
    const text = last.content[0].text;
    assert.ok(text.trim());
    return { file, text, sent, body };
  }
  const overview = "有 9 条记忆，8 个文件，包括“简介”和「任职记录」。";
  const first = await ask(questions[0], overview);
  assert.equal(first.text, overview);
  assert.match(first.body, /Memory overview/);
  assert.doesNotMatch(first.body, /INFP/);
  for (const [prompt, reply] of [
    ["不是兄弟，你不是搜索到了吗？", "对，刚才看到的是“目录”。"],
    ["在吗？", "在呀！"],
    ["为什么不回复我？", "我在呢，我们接着聊。"],
  ]) {
    model.schedule({ name: "recall", args: { query: "MBTI" } });
    const chat = await ask(prompt, reply);
    assert.equal(chat.text, reply);
    assert.match(chat.body, /任职记录/);
    assert.doesNotMatch(chat.body, /Memory overview|Current memory|INFP|Cite each fact/);
    assert.equal(chat.sent[0].tools?.length ?? 0, 0);
  }
  const markup = '<｜DSML｜ calls><｜DSML｜ invoke name="bash"></｜DSML｜ invoke></｜DSML｜ calls>';
  assert.match((await ask("在吗？", markup)).text, /我在/);
  const partial = await ask("还在吗？", "在的。" + markup);
  assert.equal(partial.text, "在的。");
  assert.doesNotMatch(partial.body, /DSML/);
  const broken = join(root, "data", "broken.md");
  writeFileSync(broken, "invalid note");
  const failure = await ask(questions[1], "没有记录");
  assert.match(failure.text, /程序出错/);
  assert.doesNotMatch(failure.body, /INFP|任职记录/);
  unlinkSync(broken);
  const fact = "你是 INFP (topics/bio.md#L2)。";
  const bad = await ask(questions[1], fact + "\n错误引用 fake.md#L3");
  assert.match(bad.text, /INFP.*\n.*引用无法核实/);
  assert.doesNotMatch(bad.text, /fake/);
  const lookup = { name: "recall", args: { query: "MBTI" } };
  model.schedule(lookup);
  const blank = await ask("请查资料", "", 2);
  assert.match(blank.text, /INFP.*topics\/bio.md#L2/);
  model.schedule({ name: "recall", args: { query: "独角兽" } });
  assert.match((await ask("请查资料", "  ", 2)).text, /没查到/);
  model.schedule({ name: "recall", args: { query: "" } });
  assert.match((await ask("请查资料", "", 2)).text, /出错/);
  assert.match((await ask("在吗？", "")).text, /我在/);
  const empty = await ask(questions[0], "");
  assert.match(empty.text, /9 条记忆.*8 个文件.*简介/);
  await pi.close();
  pi = startPi(root, true, undefined, true);
  const fresh = await ask(questions[1], fact);
  assert.notEqual(fresh.file, first.file);
  assert.match(fresh.body, /INFP/);
  assert.equal(fresh.text, fact);
  await pi.close();
  writeFileSync(join(library, "topics/bio.md"), "# 简介\nMBTI 是 ESTJ。");
  pi = startPi(root, true, first.file, true);
  const corrected = await ask(questions[1], fact.replace("INFP", "ESTJ"));
  assert.match(corrected.body, /ESTJ/);
  assert.doesNotMatch(corrected.body, /INFP/);
  assert.match(corrected.text, /ESTJ/);
});

test("identity lookup stays read-only even after all three searches", async t => {
  const { root, dir, cleanup } = sandbox();
  const library = sample(root);
  const model = await endpoint(root);
  const pi = startPi(root, true, undefined, true);
  t.after(async () => { await pi.close(); model.close(); cleanup(); });
  for (const prompt of ["你记住我了吗？", "不要删除记忆", "Do you remember my name?", "Forget me?", "我是林雾"]) {
    assert.ok(!["remember", "update", "forget"].includes(intent(prompt)));
  }
  const miss = { name: "recall", args: { query: "独角兽" } };
  model.schedule(miss, miss, { name: "memory_overview", args: {} });
  model.force({ name: "remember", args: {
    id: "stray", scope: "library", kind: "note", source: "test", text: "stray", date: "2026-01-01",
  } });
  await pi.command("prompt", "你知道我是谁吗？");
  const requests = model.requests.splice(0);
  assert.equal(requests.length, 4);
  assert.match(JSON.stringify(requests[0]), /林雾/);
  assert.doesNotMatch(JSON.stringify(requests), /PRIVATE723|OTHER937/);
  for (const request of requests) {
    assert.ok(!request.tools?.some(t => ["remember", "update", "forget"].includes(t.function.name)));
  }
  assert.equal(requests.at(-1)?.tools?.length ?? 0, 0);
  const last = (await pi.command("get_messages")).messages.at(-1);
  assert.equal(last.isError, true);
  assert.equal(existsSync(join(dir, "stray.md")), false);
  model.answer("");
  await pi.command("prompt", "我是林雾");
  assert.equal(model.requests.length, 1);
  assert.equal(model.requests[0].tools?.length ?? 0, 0);
  assert.match((await pi.command("get_messages")).messages.at(-1).content[0].text, /认识你/);
  const store = new Store(dir, join(root, "memory.sqlite"), library);
  try {
    assert.equal(store.overview().page.total, 9);
    assert.equal(store.recall(undefined, "who am I")[0].file, "topics/bio.md");
  } finally {
    store.close();
  }
});
