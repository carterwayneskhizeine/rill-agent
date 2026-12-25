import assert from "node:assert/strict";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { supported } from "../../src/memory/discovery.ts";
import { sandbox } from "./fixtures.ts";
import { endpoint, startPi } from "./pi.ts";
import { Store } from "../../src/memory/store.ts";

function accounts(root: string) {
  const library = join(root, "library");
  mkdirSync(library);
  writeFileSync(join(library, "account.md"), [
    "# 账户", "2023-02-01 我的存款总额是 120 元，那时我很困难。", "",
    "## 2026-05-01 资金快照", "| 项目 | 金额 |", "| --- | --- |",
    "| 旅行预算 | 913 元 |", "| 余额合计 | 875 元 |", "",
    "## 2024-01-01", "存款总额为 420 元。", "", "## 其他", "私人代号 FERN678。",
    "", "2026-06-01 贷款余额合计 314 元。", "", "存款总额为 115 元。", "",
    "2026-05-32 存款总额为 999 元。",
  ].join("\n"));
  return library;
}

const current = "2026-05-01 的余额合计是 875 元 (`account.md#L8`)。";
const past = "2023-02-01 的存款总额是 120 元 (`account.md#L2`)。";

test("dated totals use the matching row, not a file date, table header or old keyword hit", t => {
  const { root, dir, cleanup } = sandbox();
  const store = new Store(dir, undefined, accounts(root));
  t.after(() => { store.close(); cleanup(); });
  for (const query of ["我的存款总额是多少？", "我目前有多少存款？", "我的余额合计是多少？", "存款总额"]) {
    const rows = store.recall(undefined, query);
    assert.deepEqual(rows.map(r => r.source), ["account.md#L8"], query);
    assert.match(rows[0].text, /2026-05-01.*875 元/s);
    assert.doesNotMatch(rows[0].text, /913|120|420|FERN678/);
    assert.ok(store.current(rows));
  }
  assert.deepEqual(store.recall("other", "存款总额"), []);
  assert.deepEqual(store.automatic("我的存款总额在 2025-02-01 是多少？"), []);
  const rows = [...store.automatic("我的存款总额是多少？"), ...store.automatic("我在 2023-02-01 的存款总额是多少？")];
  assert.ok(supported(current, rows));
  assert.ok(supported(past, rows));
  for (const wrong of [current.replace("875", "120"), current.replace("875", "913"),
    current.replace("875", "75"), past.replace("120", "875"), current.replace("#L8", "#L5"),
    current.replace("2026-05-01", "2023-02-01")]) assert.equal(supported(wrong, rows), false, wrong);
});

test("Pi checks the dated amount against its source and preserves ordinary follow-ups", async t => {
  const { root, cleanup } = sandbox();
  accounts(root);
  const model = await endpoint(root);
  const pi = startPi(root, true, undefined, true);
  t.after(async () => { await pi.close(); model.close(); cleanup(); });

  async function ask(prompt: string, reply: string) {
    model.answer(reply);
    await pi.command("prompt", prompt);
    const requests = model.requests.splice(0);
    const sent = JSON.stringify(requests);
    assert.doesNotMatch(sent, /FERN678|913 元|引用无法核实/);
    const file = (await pi.command("get_state")).sessionFile;
    const last = JSON.parse(readFileSync(file, "utf8").trim().split("\n").at(-1)!).message;
    assert.deepEqual(last, (await pi.command("get_messages")).messages.at(-1));
    return { sent, text: last.content[0].text, result: requests.at(-1)?.messages.at(-1) };
  }

  const first = await ask("我目前有多少存款？", current);
  assert.match(first.sent, /account.md#L8.*2026-05-01.*875 元/);
  assert.doesNotMatch(first.sent, /120 元|420 元/);
  assert.equal(first.text, current);
  const chat = await ask("在吗？", "在，接着聊吧。");
  assert.match(chat.sent, /875 元/);
  assert.doesNotMatch(chat.sent, /Current memory/);
  assert.equal(chat.text, "在，接着聊吧。");
  const history = await ask("我在 2023-02-01 的存款总额是多少？", past);
  assert.match(history.sent, /account.md#L2.*120 元/);
  assert.equal(history.text, past);
  model.schedule({ name: "memory_read", args: { file: "account.md", offset: 0 } });
  const stale = await ask("我的存款总额是多少？", past);
  assert.equal(stale.result?.role, "tool");
  assert.match(String(stale.result?.content), /account.md#L2.*120 元/);
  assert.match(stale.text, /引用无法核实/);
  assert.doesNotMatch(stale.text, /120 元/);
  const wrong = await ask("我的存款总额是多少？", current.replace("875", "120"));
  assert.match(wrong.text, /引用无法核实/);
  assert.doesNotMatch(wrong.text, /120/);
  assert.match((await ask("我的存款总额是多少？", "有 120 元。")).text, /引用无法核实/);
  const miss = await ask("我的存款总额在 2025-02-01 是多少？", "");
  assert.doesNotMatch(miss.sent, /Current memory/);
  assert.match(miss.text, /没查到/);
  assert.equal((await ask("说个笑话吧", "程序员最怕漏掉一个括号。")).text, "程序员最怕漏掉一个括号。");
});
