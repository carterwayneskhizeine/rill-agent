import assert from "node:assert/strict";
import { existsSync, mkdirSync, readFileSync, symlinkSync, unlinkSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { note, sandbox } from "../fixtures.ts";
import { endpoint, startPi, startProject, type Call } from "../pi.ts";
import { check, skill } from "./sample.ts";

test("Pi carries a preference into a new session and applies it in a disposable project", async t => {
  const { root, cleanup } = sandbox();
  const work = join(root, "work");
  const resume = join(work, "resume.txt");
  const original = "Atlas\nstyle=default\n";
  const privateFile = join(root, "library/private.md");
  const instructions = `---
name: resume-style
description: Apply the preferred style to the sample resume.
---
Read resume.txt and replace only the style value. Verify the result with \`${check}\`.
`;
  mkdirSync(join(root, "library"));
  mkdirSync(join(work, "resume-style"));
  writeFileSync(privateFile, "Private marker FERN678");
  writeFileSync(join(work, skill), instructions);
  writeFileSync(resume, original);
  const model = await endpoint(root);
  let pi = startProject(root);
  t.after(async () => { await pi.close(); model.close(); cleanup(); });

  let calls = 0;
  async function ask(prompt: string, answer: string, ...steps: Call[]) {
    model.schedule(...steps);
    model.answer(answer);
    await pi.command("prompt", prompt);
    const sent = model.requests.splice(0);
    calls += sent.length;
    const body = JSON.stringify(sent);
    assert.doesNotMatch(body, /FERN678/);
    const state = await pi.command("get_state");
    const last = JSON.parse(readFileSync(state.sessionFile, "utf8").trim().split("\n").at(-1)!).message;
    assert.deepEqual(last, (await pi.command("get_messages")).messages.at(-1));
    const tools = sent[0].tools?.map(t => t.function.name).sort();
    return { sent, body, tools, last, text: last.content[0].text, state };
  }

  const saved = await ask("请记住 " + note.text, "已记住。", {
    name: "remember", args: { ...note, source: "layout.md" },
  });
  assert.equal(saved.sent.length, 2);
  assert.match(readFileSync(join(root, "data/layout.md"), "utf8"), /青藤/);
  assert.deepEqual(saved.tools, ["memory_overview", "memory_read", "recall", "remember"]);
  await pi.close();
  pi = startProject(root);
  const commands = (await pi.command("get_commands")).commands;
  assert.deepEqual(commands.filter((c: { source: string }) => c.source === "skill")
    .map((c: { name: string }) => c.name), ["skill:resume-style"]);

  const chat = await ask("在吗？", "在呀！今天想做什么？");
  assert.notEqual(chat.state.sessionId, saved.state.sessionId);
  assert.notEqual(chat.state.sessionFile, saved.state.sessionFile);
  assert.equal(chat.text, "在呀！今天想做什么？");
  assert.doesNotMatch(chat.body, /青藤|Current memory|请记住/);

  const preference = await ask("我的 Atlas 排版是什么？", "");
  assert.deepEqual(preference.tools, ["memory_overview", "memory_read", "recall"]);
  assert.match(preference.body, /Current memory.*layout.md.*青藤/);
  assert.match(preference.text, /青藤.*layout.md/);
  const style = /采用(.+)样式/.exec(preference.text)![1];
  t.diagnostic("Fresh Pi session recalled " + preference.text);

  const job = await ask("Update resume.txt using that preference and check it.", "样式已更新。",
    { name: "read", args: { path: join(work, skill) } },
    { name: "read", args: { path: "resume.txt" } },
    { name: "edit", args: { path: "resume.txt", edits: [{ oldText: "style=default", newText: "style=" + style }] } },
    { name: "bash", args: { command: check } });
  assert.deepEqual(job.tools, ["bash", "edit", "read"]);
  assert.equal(job.sent.length, 5);
  const initial = JSON.stringify(job.sent[0].messages);
  assert.match(initial, /Apply the preferred style/);
  assert.match(initial, /青藤/);
  assert.doesNotMatch(initial, /Current memory|Do not discuss tool access|replace only the style/);
  const results = job.sent.slice(1).map(r => r.messages.at(-1)!);
  assert.ok(results.every(m => m.role === "tool"));
  assert.match(String(results[0].content), /replace only the style/);
  assert.match(String(results[1].content), /style=default/);
  assert.match(String(results[2].content), /resume.txt/);
  assert.equal(String(results[3].content).trim(), "style=青藤");
  assert.equal(readFileSync(resume, "utf8"), "Atlas\nstyle=青藤\n");
  assert.equal(job.text, "样式已更新。");
  t.diagnostic("Pi listed resume-style, read the Skill and resume, edited style=default to style=青藤 and verified it with bash.");

  for (const call of [
    { name: "read", args: { path: "../library/private.md" } },
    { name: "edit", args: { path: skill, edits: [{ oldText: "Read", newText: "Skip" }] } },
    { name: "bash", args: { command: check + " && touch denied" } },
  ]) {
    const denied = await ask("检查样例项目。", "", call);
    assert.equal(denied.last.isError, true);
    assert.match(denied.text, /Outside the sample project/);
  }
  assert.equal(existsSync(join(work, "denied")), false);
  assert.equal(readFileSync(join(work, skill), "utf8"), instructions);
  model.force({ name: "edit", args: { path: "resume.txt", edits: [{ oldText: "青藤", newText: "wrong" }] } });
  const blocked = await ask("我的 Atlas 排版是什么？", "");
  assert.equal(blocked.last.isError, true);
  assert.equal(readFileSync(resume, "utf8"), "Atlas\nstyle=青藤\n");
  unlinkSync(resume);
  symlinkSync(privateFile, resume);
  const link = await ask("读取 resume.txt。", "", { name: "read", args: { path: "resume.txt" } });
  assert.equal(link.last.isError, true);
  assert.match(link.text, /Outside the sample project/);
  assert.equal((await ask("今天辛苦了", "明天见！")).text, "明天见！");
  await pi.close();

  // Reuse the disposable profile to check that the opt-in did not persist.
  pi = startPi(root, true, undefined, true);
  const isolated = await ask("在吗？", "在呀！");
  assert.equal(isolated.tools?.length ?? 0, 0);
  assert.doesNotMatch(isolated.body, /resume-style|青藤/);
  assert.ok(!(await pi.command("get_commands")).commands.some((c: { source: string }) => c.source === "skill"));
  t.diagnostic(`Five denied calls. Normal chat continued. The isolated launcher exposed no native tools or Skills. ${calls} loopback requests, no inference.`);
});
