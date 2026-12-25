import assert from "node:assert/strict";
import { execFile, execFileSync, spawn } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, readdirSync, unlinkSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { test, type TestContext } from "node:test";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";
import { correction, note, sandbox } from "../experiments/memory/fixtures.ts";
import { endpoint, rpc } from "../experiments/memory/pi.ts";
import { check, skill } from "../experiments/memory/integration/sample.ts";

const launcher = fileURLToPath(new URL("../rill", import.meta.url));
const read = (path: string) => readFileSync(path, "utf8");

async function setup(t: TestContext) {
  const { root, cleanup } = sandbox();
  const cwd = join(root, "work");
  const profile = join(root, "config");
  const home = join(root, "Rill state");
  const library = join(root, "library");
  const db = join(root, "index", "custom.sqlite");
  const other = join(root, ".pi/agent");
  mkdirSync(other, { recursive: true });
  writeFileSync(join(other, "settings.json"), "{}");
  mkdirSync(library);
  writeFileSync(join(library, "unrelated.md"), "Private marker FERN678");
  const model = await endpoint(root);
  const env = {
    PATH: process.env.PATH, HOME: root, TMPDIR: root,
    PI_CODING_AGENT_DIR: other, PI_CODING_AGENT_SESSION_DIR: other,
    RILL_CLI_HOME: home, RILL_CLI_PROFILE: profile, RILL_CLI_KNOWLEDGE: library, RILL_CLI_DB: db,
  };
  let pi: ReturnType<typeof rpc>;
  let count = 0;
  t.after(async () => {
    await pi?.close();
    model.close();
    try {
      assert.deepEqual(readdirSync(other), ["settings.json"]);
      assert.equal(read(join(other, "settings.json")), "{}");
      t.diagnostic(count + " loopback requests");
    } finally {
      cleanup();
    }
  });
  function start(...args: string[]) {
    pi = rpc(spawn(launcher, ["--offline", "--no-approve", "--no-context-files",
      "--mode", "rpc", "--provider", "trial", "--model", "script", ...args], { cwd, env }));
    return pi;
  }
  function rebuild() {
    return execFileSync(launcher, ["rebuild"], { cwd, env, encoding: "utf8" }).trim();
  }
  function sent() {
    const requests = model.requests.splice(0);
    count += requests.length;
    assert.ok(requests.length);
    assert.doesNotMatch(JSON.stringify(requests), /FERN678/);
    return requests;
  }
  async function ask(prompt: string, answer: string, ...steps: Parameters<typeof model.schedule>) {
    model.schedule(...steps);
    model.answer(answer);
    await pi.command("prompt", prompt);
    const requests = sent();
    const state = await pi.command("get_state");
    assert.equal(dirname(state.sessionFile), join(home, "sessions"));
    const last = JSON.parse(read(state.sessionFile).trim().split("\n").at(-1)!).message;
    assert.deepEqual(last, (await pi.command("get_messages")).messages.at(-1));
    return { requests, state, last, text: last.content[0].text,
      tools: requests[0].tools?.map(t => t.function.name) ?? [] };
  }
  return { root, cwd, home, library, profile, db, start, rebuild, ask, model, sent };
}

test("one project request recalls a saved preference, uses a Skill, edits and verifies", async t => {
  const { start, ask, home, profile, cwd, db, model, rebuild, sent } = await setup(t);
  const resume = join(cwd, "resume.txt");
  const instructions = join(profile, "skills", skill);
  mkdirSync(dirname(instructions), { recursive: true });
  writeFileSync(instructions, [
    "---", "name: resume-style", "description: Apply the preferred layout to a résumé.", "---",
    "Replace only the style field. Check with " + check,
  ].join("\n"));
  writeFileSync(resume, "Atlas\nstyle=default\n");
  let pi = start();
  const saved = await ask("请记住：" + note.text, "已保存。", {
    name: "remember", args: { ...note, source: "layout.md" },
  });
  assert.ok(saved.tools.includes("remember"));
  const file = join(home, "notes/layout.md");
  assert.match(read(file), /青藤/);
  assert.ok(existsSync(db));
  await pi.close();

  pi = start();
  const commands = (await pi.command("get_commands")).commands;
  assert.ok(commands.some((c: { name: string }) => c.name === "skill:resume-style"));
  const lookup = { name: "recall", args: { query: "Atlas 排版" } };
  const job = await ask("请按记忆里的 Atlas 简历排版偏好修改 resume.txt，用对应的 Skill 检查结果。", "青藤排版已验证，README.md 没改。",
    lookup,
    { name: "read", args: { path: instructions } },
    { name: "read", args: { path: "resume.txt" } },
    requests => {
      const result = String(requests[1].messages.at(-1)?.content);
      const style = /采用(.+?)样式/.exec(result)?.[1] ?? "missing";
      return { name: "edit", args: { path: "resume.txt", edits: [{ oldText: "style=default", newText: "style=" + style }] } };
    },
    { name: "bash", args: { command: check } });
  assert.notEqual(job.state.sessionId, saved.state.sessionId);
  for (const name of ["read", "write", "edit", "bash", "recall"]) assert.ok(job.tools.includes(name), name);
  for (const name of ["remember", "update", "forget"]) assert.ok(!job.tools.includes(name), name);
  const first = JSON.stringify(job.requests[0].messages);
  assert.match(first, /Apply the preferred layout/);
  assert.doesNotMatch(first, /青藤|Replace only the style|请记住/);
  assert.equal(job.requests.length, 6);
  const results = job.requests.slice(1).map(r => r.messages.at(-1)!);
  assert.ok(results.every(m => m.role === "tool"));
  assert.match(String(results[0].content), /layout.md.*青藤/);
  assert.match(String(results[1].content), /Replace only the style/);
  assert.match(String(results[2].content), /style=default/);
  assert.match(String(results[3].content), /resume.txt/);
  assert.equal(String(results[4].content).trim(), "style=青藤");
  assert.equal(read(resume), "Atlas\nstyle=青藤\n");
  assert.equal(job.text, "青藤排版已验证，README.md 没改。");
  await pi.close();

  pi = start("--continue");
  const follow = await ask("在吗？", "在，接着聊吧。");
  assert.equal(follow.state.sessionId, job.state.sessionId);
  assert.match(JSON.stringify(follow.requests), /青藤排版已验证/);
  assert.equal(follow.text, "在，接着聊吧。");
  await pi.close();
  writeFileSync(file, read(file).replace("青藤", "白桦"));
  assert.equal(rebuild(), "Indexed records 2");
  pi = start("--session", job.state.sessionId);
  const question = "我的 Atlas 排版是什么？";
  const current = await ask(question, "白桦 (layout.md)");
  assert.match(JSON.stringify(current.requests), /Current memory.*白桦/);
  assert.doesNotMatch(JSON.stringify(current.requests), /青藤/);
  assert.equal(current.text, "白桦 (layout.md)");
  const bad = await ask(question, "虚构 (fake.md#L9)");
  assert.doesNotMatch(bad.text, /虚构/);
  assert.match(bad.text, /引用/);
  unlinkSync(file);
  assert.equal(rebuild(), "Indexed records 1");
  const missing = await ask("Update resume.txt using my saved memory.", "No preference found.", lookup);
  assert.ok(missing.tools.includes("edit"));
  assert.match(JSON.stringify(missing.requests), /No match for this query/);
  assert.doesNotMatch(JSON.stringify(missing.requests), /青藤|白桦|fake.md/);
  await ask("闲聊 " + "hello ".repeat(150), "嗯。");
  model.answer("Project summary A19");
  await pi.command("compact");
  assert.doesNotMatch(JSON.stringify(sent()), /青藤|白桦|fake.md/);
  assert.match(JSON.stringify((await ask("继续", "好的。")).requests), /Project summary A19/);
  assert.equal((await pi.command("new_session")).cancelled, false);
  const fresh = await ask("你好", "你好！可以聊 README.md。");
  assert.notEqual(fresh.state.sessionId, job.state.sessionId);
  assert.doesNotMatch(JSON.stringify(fresh.requests), /A19|青藤|白桦|Current memory/);
  assert.equal(fresh.text, "你好！可以聊 README.md。");
});

test("only explicit requests can change managed records, with revision checks", async t => {
  const { start, ask, home, model, rebuild } = await setup(t);
  start();
  const file = join(home, "notes/layout.md");
  const save = { name: "remember", args: { ...note, scope: undefined } };
  model.force(save);
  const blocked = await ask("Can you remember this?", "");
  assert.equal(blocked.last.isError, true);
  assert.ok(!existsSync(file));
  await ask("Remember: " + note.text, "Saved", save);
  assert.match(read(file), /^Scope: personal/);
  const lookup = { name: "recall", args: { query: "layout" } };
  const updated = await ask("更新记忆：" + correction.text, "", lookup, { name: "update", args: correction });
  assert.equal(updated.last.toolName, "update");
  assert.equal(updated.last.isError, false);
  assert.match(read(file), /白桦/);
  const old = JSON.parse(String(updated.requests[1].messages.at(-1)?.content))[0];
  const stale = await ask("Update memory: replace the layout", "Rejected", {
    name: "update", args: { id: old.id, revision: old.revision, ...correction, text: "obsolete" },
  });
  assert.match(String(stale.requests[1].messages.at(-1)?.content), /stale/);
  assert.doesNotMatch(JSON.stringify(stale.requests), /青藤/);
  assert.match(read(file), /白桦/);
  const forgotten = await ask("忘记：Atlas 排版", "", lookup, { name: "forget", args: {} });
  assert.equal(forgotten.last.toolName, "forget");
  assert.equal(forgotten.last.isError, false);
  assert.ok(!existsSync(file));
  assert.equal(rebuild(), "Indexed records 1");
  const next = await ask("再查一次", "没查到。", lookup);
  assert.doesNotMatch(JSON.stringify(next.requests), /青藤|白桦/);
  assert.match(JSON.stringify(next.requests), /No match for this query/);
});

test("opted-in Markdown, on-demand recall and project work after the lookup limit", async t => {
  const { start, ask, library, rebuild } = await setup(t);
  const source = join(library, "Atlas.md");
  writeFileSync(source, "# Atlas\n排版采用青藤样式。");
  assert.equal(rebuild(), "Indexed records 2");
  start();
  const answer = await ask("我的 Atlas 排版是什么？", "青藤 (Atlas.md#L2)");
  assert.match(JSON.stringify(answer.requests), /Atlas.md#L2.*青藤/);
  assert.equal(answer.text, "青藤 (Atlas.md#L2)");
  writeFileSync(source, "# Atlas\n排版采用白桦样式。");
  const updated = await ask("我的 Atlas 排版是什么？", "白桦 (Atlas.md#L2)");
  assert.match(JSON.stringify(updated.requests), /白桦/);
  assert.doesNotMatch(JSON.stringify(updated.requests), /青藤/);
  unlinkSync(source);
  const lookup = { name: "recall", args: { query: "Atlas" } };
  const job = await ask("Remember to check memory usage in the résumé project.", "Checked README.md.",
    lookup, lookup, lookup, { name: "bash", args: { command: "printf verified" } });
  assert.doesNotMatch(JSON.stringify(job.requests), /白桦|青藤|Current memory/);
  assert.ok(!job.tools.includes("remember"));
  assert.equal(job.requests.length, 5);
  assert.ok(!job.requests[3].tools?.some(t => t.function.name === "recall"));
  assert.equal(job.requests[4].messages.at(-1)?.content, "verified");
  assert.equal(job.text, "Checked README.md.");
  const files = await ask("我的项目里和 memory 有关的文件有哪些？", "memory.md");
  assert.ok(files.tools.includes("read"));
  assert.equal(files.text, "memory.md");
});

test("Pi discovers and calls only the opted-in local stdio MCP fixture", async t => {
  const { root, start, ask, profile } = await setup(t);
  const server = join(root, "sample.mjs");
  const log = join(root, "calls");
  writeFileSync(server, `
    import { createInterface } from "node:readline";
    import { appendFileSync } from "node:fs";
    for await (const line of createInterface({ input: process.stdin })) {
      const { method, id, params } = JSON.parse(line);
      if (id === undefined) continue;
      appendFileSync(process.argv[2], method + " " + (params?.name ?? "") + "\\n");
      let result;
      if (method === "initialize") result = {
        protocolVersion: params.protocolVersion, capabilities: { tools: {} },
        serverInfo: { name: "sample", version: "test" },
      };
      if (method === "tools/list") result = { tools: [{
        name: "status", description: "Get sample project status", inputSchema: { type: "object", properties: {} },
      }] };
      if (method === "tools/call" && params.name === "status")
        result = { content: [{ type: "text", text: "local-status-B73" }] };
      console.log(JSON.stringify({ jsonrpc: "2.0", id, result: result ?? {} }));
    }
  `);
  writeFileSync(join(profile, "mcp.json"), JSON.stringify({ mcpServers: {
    sample: { command: process.execPath, args: [server, log], exposure: "direct" },
  } }));
  const name = "mcp__sample__status";
  const off = start();
  assert.ok(!(await ask("Hello", "Hi")).tools.includes(name));
  await off.close();
  assert.ok(!existsSync(log));
  start("--mcp");
  const result = await ask("Check the sample status", "Checked", { name, args: {} });
  assert.ok(result.tools.includes(name));
  assert.match(read(log), /tools\/list[\s\S]*tools\/call status/);
  assert.match(String(result.requests[1].messages.at(-1)?.content), /local-status-B73/);
});

test("repo launcher defaults ignore trial paths and inherited Pi state", async t => {
  const { root, cleanup } = sandbox();
  const cwd = dirname(launcher);
  const trial = join(root, ".local/share/rill-memory-trial");
  mkdirSync(trial, { recursive: true });
  writeFileSync(join(trial, "secret.md"), "FERN678");
  const db = join(trial, "memory.sqlite");
  writeFileSync(db, "untouched");
  const env = { PATH: process.env.PATH, HOME: root, TMPDIR: root,
    RILL_HOME: trial, RILL_DB: db, RILL_KNOWLEDGE: trial, RILL_TRIAL_DIR: trial,
    PI_CODING_AGENT_DIR: trial, PI_CODING_AGENT_SESSION_DIR: trial };
  const run = (...args: string[]) => execFileSync("./rill", args, { cwd, env, encoding: "utf8", stdio: "pipe" });
  assert.match(run("--help"), /rill rebuild/);
  assert.match(run("rebuild"), /Indexed records 0/);
  assert.ok(existsSync(join(root, ".local/share/rill/memory.sqlite")));
  assert.equal(read(db), "untouched");
  assert.throws(() => run("--session", join(trial, "private.jsonl")), /session ID/);
  assert.throws(() => run("--agent-dir", trial), /RILL_CLI_PROFILE/);
  assert.throws(() => run("--session-dir", trial), /RILL_CLI_HOME/);
  const agent = join(root, ".local/share/rill/agent");
  mkdirSync(agent, { recursive: true });
  const model = await endpoint(root, agent);
  const pi = rpc(spawn("./rill", ["--model", "trial/script", "--mode", "rpc",
    "--offline", "--no-approve", "--no-extensions", "--no-skills", "--no-context-files"], { cwd, env }));
  t.after(async () => { await pi.close(); model.close(); cleanup(); });
  model.answer("Ready");
  await pi.command("prompt", "Hello");
  const state = await pi.command("get_state");
  assert.equal(dirname(state.sessionFile), join(root, ".local/share/rill/sessions"));
  assert.ok(model.requests[0].tools?.some(t => t.function.name === "recall"));
  assert.doesNotMatch(JSON.stringify(model.requests), /FERN678/);
  model.answer("Terminal reply");
  const printed = promisify(execFile)("./rill", [
    "--offline", "--no-approve", "--no-extensions", "--no-skills", "--no-context-files",
    "--model", "trial/script", "--no-session", "-p", "Hello again",
  ], { cwd, env, timeout: 15000 });
  printed.child.stdin!.end();
  assert.equal((await printed).stdout.trim(), "Terminal reply");
  assert.doesNotMatch(JSON.stringify(model.requests), /FERN678/);
  assert.deepEqual(readdirSync(trial).sort(), ["memory.sqlite", "secret.md"]);
});
