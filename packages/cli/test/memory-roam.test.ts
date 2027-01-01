import assert from "node:assert/strict";
import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { createHash, randomUUID } from "node:crypto";
import { homedir, tmpdir } from "node:os";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import test from "node:test";
import { stagePluginRepository } from "../src/midi-compat.ts";

function roamRoot() {
  const candidates = [
    process.env.RILL_PI_ROAM_ROOT,
    join(homedir(), ".local/share/rill-midi-patched/lib/node_modules/@earendil-works/pi-roam"),
    join(homedir(), ".local/share/rill-midi/lib/node_modules/@earendil-works/pi-roam"),
  ].filter((path): path is string => !!path);
  return candidates.find(path => existsSync(join(path, "dist/src/api/v1/index.js")));
}

function messageText(message: any) {
  if (typeof message.content === "string") return message.content;
  return (message.content ?? []).filter((part: any) => part.type === "text").map((part: any) => part.text).join("");
}

function toolResults(messages: readonly any[]) {
  return messages.filter(message => message.role === "toolResult").map(message => ({
    tool: message.toolName,
    isError: message.isError === true,
    text: messageText(message),
  }));
}

async function waitFor<T>(check: () => Promise<T | undefined | false>, timeoutMs = 5000): Promise<T> {
  const started = Date.now();
  for (;;) {
    const value = await check();
    if (value) return value;
    if (Date.now() - started > timeoutMs) throw Error("Timed out waiting for background memory work");
    await new Promise(resolve => setTimeout(resolve, 20));
  }
}

// Late background work can outlive a fixture; keep it inside a disposable root, never the real HOME.
const processRoot = mkdtempSync(join(tmpdir(), "rill-memory-roam-root-"));
const processMemoryRoot = join(processRoot, "memory");
mkdirSync(processMemoryRoot, { recursive: true, mode: 0o700 });
process.env.RILL_MEMORY_ROOT = processMemoryRoot;
process.env.RILL_MEMORY_QUIET_MS = "0";
process.env.RILL_MEMORY_SWEEP_START_MS = "600000";
process.env.RILL_MEMORY_SWEEP_MS = "600000";
process.once("exit", () => {
  try { rmSync(processRoot, { recursive: true, force: true }); } catch {}
});

async function fixture(t: test.TestContext, options: { extraPlugins?: string[]; followed?: boolean } = {}) {
  const root = roamRoot();
  if (!root) return undefined;
  const api = await import(pathToFileURL(join(root, "dist/src/api/v1/index.js")).href);
  const testing = await import(pathToFileURL(join(root, "dist/src/api/v1/testing.js")).href);
  const worker = await import(pathToFileURL(join(root, "dist/src/api/v1/worker.js")).href);
  const tmp = mkdtempSync(join(tmpdir(), "rill-memory-roam-"));
  const memoryRoot = join(tmp, "memory");
  mkdirSync(memoryRoot, { mode: 0o700 });
  const envKeys = ["RILL_MEMORY_ROOT", "RILL_MEMORY_QUIET_MS", "RILL_MEMORY_SWEEP_START_MS", "RILL_MEMORY_SWEEP_MS", "RILL_MEMORY_RETRY_MS"] as const;
  const previousEnv = Object.fromEntries(envKeys.map(key => [key, process.env[key]]));
  process.env.RILL_MEMORY_ROOT = memoryRoot;
  process.env.RILL_MEMORY_QUIET_MS = "0";
  process.env.RILL_MEMORY_SWEEP_START_MS = "600000";
  process.env.RILL_MEMORY_SWEEP_MS = "600000";
  process.env.RILL_MEMORY_RETRY_MS = "20";
  t.after(() => {
    for (const key of envKeys) {
      if (previousEnv[key] === undefined) delete process.env[key];
      else process.env[key] = previousEnv[key];
    }
    rmSync(tmp, { recursive: true, force: true });
  });
  const plugin = join(tmp, "plugin");
  stagePluginRepository(plugin, root);
  const tools = join(tmp, "probe-tools");
  mkdirSync(tools, { recursive: true, mode: 0o700 });
  writeFileSync(join(tools, "plugin.json"), JSON.stringify({
    name: "rill.probe", version: "0.0.0", title: "Probe tools", description: "Synthetic ordinary tool for memory tests.",
  }));
  writeFileSync(join(tools, "plugin.ts"), 'import { plugin } from "@earendil-works/pi-roam/v1";\nexport const probePlugin = plugin("rill.probe");\n');
  writeFileSync(join(tools, "worker.ts"), `import { defineFacet, obj, str } from "@earendil-works/pi-roam/v1";
import { defineExtension } from "@earendil-works/pi-roam/v1/worker";
import { HarnessPlugins, defineTool } from "@earendil-works/pi-roam/v1/worker/harness";
import { probePlugin } from "./plugin.ts";
export default defineFacet((_host, self) => {
  self.contribute(HarnessPlugins, [defineExtension({
    name: probePlugin.id("tools"),
    tools: [defineTool({
      name: "probe_read", direct: true, scope: "main",
      description: "Read a synthetic local file.",
      parameters: obj({ path: str() }),
      execute: async ({ path }) => ({ output: [{ type: "text", text: "ordinary tool read " + path }] }),
    })],
  })]);
});
`);
  const { memory, recall, learning, memoryWorker } = await import(pathToFileURL(join(plugin, "contract.ts")).href);
  const { openMemory } = await import(pathToFileURL(join(plugin, "memory.ts")).href);
  const { openNodeSqliteDatabase } = await import(pathToFileURL(join(root, "dist/src/api/v1/server.js")).href);
  const server = await testing.testServer({
    plugins: [plugin, tools, ...(options.extraPlugins ?? []), testing.TEST_PLACES, testing.TEST_MODEL_PROVIDER],
  }, api.BACKGROUND_CONTEXT);
  t.after(() => server.close(api.BACKGROUND_CONTEXT));
  const by = await testing.owner(server, api.BACKGROUND_CONTEXT);
  const client = await server.client(by, api.BACKGROUND_CONTEXT);
  const harness = await testing.testHarness(server, { plugins: [plugin, tools], ...(options.followed ? { settings: "agent thing" } : {}) }, api.BACKGROUND_CONTEXT);
  t.after(() => harness.close(api.BACKGROUND_CONTEXT));
  const context = api.BACKGROUND_CONTEXT;
  const setPrivate = async (h: any, value: boolean) => server.host.root(async (ctx: any) => {
    const workspace = await ctx.get(api.Workspace, { workspace: h.workspace });
    await api.withTicks(workspace, "share").setPrivate({ private: value }, ctx);
  }, context, { principal: { kind: "server" } });
  await setPrivate(harness, true);
  const manage = async (args: Record<string, unknown> = {}) => {
    const raw = await client.root(async (ctx: any) =>
      (await ctx.get(memory, {})).manage({
        action: "files", path: "", title: "", description: "", content: "", links: "",
        expectedVersion: "", changeId: "", side: "before", query: "", paused: "", text: "", limit: "100",
        newPath: "", sha: "", remote: "", commitPath: "", ...args,
      }, ctx), context);
    return JSON.parse(raw);
  };
  const owner = createHash("sha256").update(by.person).digest("hex");
  const withStore = async <T>(fn: (store: any) => Promise<T>) => {
    const store = await openMemory(join(memoryRoot, owner), openNodeSqliteDatabase);
    try { return await fn(store); } finally { await store.close(); }
  };
  return {
    setPrivate, tmp, api, testing, worker, plugin, tools, server, by, client, harness, context,
    memoryRoot, owner, openMemory, openNodeSqliteDatabase, withStore,
    memory, recall, learning, memoryWorker, manage, ownerHash: owner,
    fauxAssistantMessage: worker.fauxAssistantMessage,
    fauxText: worker.fauxText,
    fauxToolCall: worker.fauxToolCall,
  };
}

const skip = roamRoot() ? false : "Pi Roam is not installed; run the Roam memory checks where Midi Rill's installer is available";

function stage(f: any, edits: any[]) {
  return f.fauxAssistantMessage(edits.map(edit => f.fauxToolCall("stage_memory", edit)), { stopReason: "toolUse" });
}

function commitDraft(f: any) {
  return (request: any) => {
    const results = toolResults(request.messages);
    assert.ok(results.some(row => row.tool === "stage_memory" && !row.isError));
    return f.fauxAssistantMessage([f.fauxToolCall("commit_memory", {})], { stopReason: "toolUse" });
  };
}

function reflectionPrompt(request: any) {
  const messages = request?.messages ?? [];
  const user = [...messages].reverse().find((message: any) => message.role === "user");
  const content = typeof user?.content === "string" ? user.content : messageText(user);
  return JSON.parse(content);
}

test("two new private chats need no setup: background learning saves memory and a fresh chat uses it", { skip }, async t => {
  const f = (await fixture(t))!;
  const { harness: h, fauxAssistantMessage: message, fauxText: text, fauxToolCall: call } = f;
  const requests: any[] = [];
  h.respond([
    message([text("Hello. I will remember that.")], { stopReason: "stop" }),
    (request: any) => {
      requests.push(request);
      assert.deepEqual(request.messages[0].toolsAdded.map((t: any) => t.name), ["read_memory", "stage_memory", "commit_memory"]);
      const prompt = reflectionPrompt(request);
      assert.match(JSON.stringify(prompt.newConversation), /Chengdu/);
      assert.match(JSON.stringify(prompt.newConversation), /concise replies/);
      assert.match(String(request.messages[0]?.content ?? ""), /edits/);
      return stage(f, [
          { op: "put", path: "human.md", title: "Profile", description: "Owner profile", content: "Lives in Chengdu.", links: ["preferences/replies.md"], summary: "Recorded location", evidence: "I live in Chengdu" },
          { op: "put", path: "preferences/replies.md", title: "Reply style", description: "How the owner likes answers", content: "Prefers concise replies.", summary: "Recorded reply preference", evidence: "I prefer concise replies" },
        ]);
    }, commitDraft(f)
  ]);
  const first = await h.ask("I live in Chengdu and I prefer concise replies.", f.context);
  assert.equal(first.status, "done");
  const files = await waitFor(async () => {
    const value = await f.manage({ action: "files" });
    const paths = value.docs.map((doc: any) => doc.path);
    return paths.includes("human.md") && paths.includes("preferences/replies.md") ? value : undefined;
  });
  assert.ok(files.docs.some((doc: any) => doc.path === "human.md"));
  assert.ok(files.docs.some((doc: any) => doc.path === "preferences/replies.md"));
  const profile = await f.manage({ action: "file", path: "human.md" });
  assert.match(profile.doc.content, /Lives in Chengdu/);
  assert.ok(profile.doc.links.includes("preferences/replies.md"));
  assert.equal(profile.changes[0].author, "assistant");
  assert.equal(profile.changes[0].session, h.session);
  assert.equal(profile.changes[0].evidence, "I live in Chengdu");
  assert.equal(requests.length, 1);
  assert.equal(JSON.stringify(requests[0]).includes("RILL_SECRET_SHOULD_NOT_EXIST"), false);

  const second = await f.testing.testHarness(f.server, { plugins: [f.plugin, f.tools] }, f.context);
  t.after(() => second.close(f.context));
  await f.setPrivate(second, true);
  let captured: any[] = [];
  second.respond([
    message([call("memory_search", { query: "Chengdu|住所" })], { stopReason: "toolUse" }),
    (request: any) => { captured = request.messages; return message([text("You live in Chengdu and prefer concise answers.")], { stopReason: "stop" }); },
    message([f.fauxToolCall("commit_memory", {})], { stopReason: "toolUse" }),
  ]);
  const answer = await second.ask("Where do I live and how do you answer me?", f.context);
  assert.equal(answer.status, "done");
  assert.match(second.sections().get("rill_memory_core") ?? "", /Lives in Chengdu/);
  const results = toolResults(captured);
  assert.match(results.find(row => row.tool === "memory_search")!.text, /human\.md|preferences\/replies\.md/);
  assert.match(JSON.stringify(captured), /Chengdu/);
  const history = await f.manage({ action: "history", path: "human.md" });
  assert.equal(history.length, 1);
  assert.equal(history[0].author, "assistant");
});

test("owner explicit remember, correct and forget tools take effect immediately and forgetting blocks restore", { skip }, async t => {
  const f = (await fixture(t))!;
  const { harness: h, fauxAssistantMessage: message, fauxText: text, fauxToolCall: call } = f;
  const noop = () => message([f.fauxToolCall("commit_memory", {})], { stopReason: "toolUse" });
  let captured: any[] = [];
  h.respond([
    message([call("memory_remember", { query: "notes/preferences.md|Prefers short replies." })], { stopReason: "toolUse" }),
    (request: any) => { captured = request.messages; return message([text("Saved that preference.")], { stopReason: "stop" }); },
    noop,
  ]);
  assert.equal((await h.ask("Remember that I prefer short replies.", f.context)).status, "done");
  let detail = await f.manage({ action: "file", path: "notes/preferences.md" });
  assert.equal(detail.doc.content, "Prefers short replies.");
  assert.equal(detail.changes[0].author, "assistant");
  assert.equal(detail.changes[0].operation, "create");
  assert.match(JSON.stringify(toolResults(captured)), /notes\/preferences\.md/);

  h.respond([
    message([call("memory_correct", { query: "notes/preferences.md|Prefers detailed replies." })], { stopReason: "toolUse" }),
    message([text("Updated that preference.")], { stopReason: "stop" }),
    noop,
  ]);
  await h.ask("Correct that: I prefer detailed replies.", f.context);
  detail = await f.manage({ action: "file", path: "notes/preferences.md" });
  assert.equal(detail.doc.content, "Prefers detailed replies.");
  assert.equal(detail.doc.version, 2);
  assert.equal(detail.changes[0].operation, "update");

  h.respond([
    message([call("memory_forget", { query: "notes/preferences.md" })], { stopReason: "toolUse" }),
    message([text("Forgot that preference.")], { stopReason: "stop" }),
    noop,
  ]);
  await h.ask("Forget my reply preference.", f.context);
  const files = await f.manage({ action: "files" });
  assert.equal(files.docs.some((doc: any) => doc.path === "notes/preferences.md"), false);
  const history = await f.manage({ action: "history", path: "notes/preferences.md" });
  assert.equal(history[0].operation, "delete");
  await assert.rejects(f.manage({ action: "restore-change", changeId: String(history[0].id), side: "before" }), /forgotten/);

  h.respond([
    message([call("memory_search", { query: "replies|preference" })], { stopReason: "toolUse" }),
    (request: any) => { captured = request.messages; return message([text("I do not have that preference saved.")], { stopReason: "stop" }); },
    noop,
  ]);
  await h.ask("What reply style do I prefer?", f.context);
  const latest = toolResults(captured).filter(row => row.tool === "memory_search").at(-1)!;
  assert.match(latest.text, /status: empty/);
  assert.doesNotMatch(JSON.stringify(captured.filter((m: any) => m.role === "toolResult")), /Prefers short replies|Prefers detailed replies/);
});

test("pausing blocks memory and other tools, and resuming summarizes the old backlog", { skip }, async t => {
  const f = (await fixture(t))!;
  const { harness: h, fauxAssistantMessage: message, fauxText: text, fauxToolCall: call } = f;
  await f.withStore(async store => {
    await store.saveDoc({ path: "human.md", content: "Private owner profile is Harbor House.", author: "owner" });
  });
  await f.manage({ action: "set-paused", paused: "1" });
  let captured: any[] = [];
  h.respond([
    message([call("memory_search", { query: "Harbor" })], { stopReason: "toolUse" }),
    message([call("probe_read", { path: "/tmp/paused" })], { stopReason: "toolUse" }),
    (request: any) => { captured = request.messages; return message([text("Memory is paused.")], { stopReason: "stop" }); },
  ]);
  await h.ask("What is my private profile?", f.context);
  const pausedResults = toolResults(captured);
  assert.match(pausedResults.find(row => row.tool === "memory_search")!.text, /blocked/);
  const pausedProbe = pausedResults.find(row => row.tool === "probe_read")!;
  assert.equal(pausedProbe.isError, true);
  assert.match(pausedProbe.text, /paused or unavailable/);
  assert.doesNotMatch(JSON.stringify(captured), /Harbor House/);
  assert.equal(h.sections().has("rill_memory_core"), false);
  assert.match(h.sections().get("rill_memory_access") ?? "", /paused or unavailable/);

  await f.manage({ action: "set-paused", paused: "0" });
  h.respond([
    message([call("memory_search", { query: "Harbor" })], { stopReason: "toolUse" }),
    (request: any) => { captured = request.messages; return message([text("You live at Harbor House.")], { stopReason: "stop" }); },
    message([f.fauxToolCall("commit_memory", {})], { stopReason: "toolUse" }),
  ]);
  await h.ask("What is my private profile now?", f.context);
  assert.match(toolResults(captured).filter(row => row.tool === "memory_search").at(-1)!.text, /Harbor House/);
  assert.match(h.sections().get("rill_memory_core") ?? "", /Harbor House/);

  // Two turns while paused are learned together when the session wakes later.
  await f.manage({ action: "set-paused", paused: "1" });
  h.respond([message([text("Noted one.")], { stopReason: "stop" })]);
  await h.ask("I keep my bicycle in the garden shed.", f.context);
  h.respond([message([text("Noted two.")], { stopReason: "stop" })]);
  await h.ask("My sister lives in Kunming near the lake.", f.context);
  await f.manage({ action: "set-paused", paused: "0" });
  let promptSeen: any;
  h.respond([(request: any) => {
    promptSeen = reflectionPrompt(request);
    return stage(f, [
        { op: "put", path: "possessions/bicycle.md", title: "Bicycle", description: "Bicycle storage", content: "Keeps the bicycle in the garden shed.", summary: "Bicycle", evidence: "I keep my bicycle in the garden shed" },
        { op: "put", path: "people/sister.md", title: "Sister", description: "Sister location", content: "Sister lives in Kunming near the lake.", summary: "Sister", evidence: "My sister lives in Kunming near the lake" },
      ]);
  }, commitDraft(f)
  ]);
  const wake = await h.host.root(async (ctx: any) =>
    (await ctx.get(f.memoryWorker, { session: h.session })).catchUp({ person: f.by.person }, ctx),
    f.context, { principal: { kind: "server" } as any });
  const wakeValue = JSON.parse(wake);
  assert.ok(wakeValue.queued === true || wakeValue.reason === "active", JSON.stringify(wakeValue));
  const learned = await waitFor(async () => {
    const value = await f.manage({ action: "files" });
    const paths = value.docs.map((doc: any) => doc.path);
    return paths.includes("possessions/bicycle.md") && paths.includes("people/sister.md") ? value : undefined;
  });
  assert.ok(learned.docs.length >= 5);
  const users = promptSeen.newConversation.map((turn: any) => turn.user);
  assert.ok(users.some((value: string) => value.includes("bicycle")), "old paused turn is included");
  assert.ok(users.some((value: string) => value.includes("sister")), "second old paused turn is included");
});

test("current memory edits revalidate and withhold stale tool results and answers", { skip }, async t => {
  const f = (await fixture(t))!;
  const { harness: h, fauxAssistantMessage: message, fauxText: text, fauxToolCall: call } = f;
  await f.manage({ action: "save", path: "work/office.md", title: "Office", description: "Office location", content: "Office is at North Pier.", expectedVersion: "" });
  const noop = () => message([f.fauxToolCall("commit_memory", {})], { stopReason: "toolUse" });
  let captured: any[] = [];
  h.respond([
    message([call("memory_read", { query: "work/office.md" })], { stopReason: "toolUse" }),
    (request: any) => { captured = request.messages; return message([text("Your office is at North Pier.")], { stopReason: "stop" }); },
    noop,
  ]);
  await h.ask("Where is my office?", f.context);
  assert.match(toolResults(captured).find(row => row.tool === "memory_read")!.text, /North Pier/);
  await waitFor(async () => {
    const status = await f.manage({ action: "status" });
    return !status.syncing && status.pendingCount === 0 && status.runs.length > 0 ? status : undefined;
  });

  await f.manage({ action: "save", path: "work/office.md", title: "Office", description: "Office location", content: "Office is at South Pier.", expectedVersion: "1" });
  h.respond([
    (request: any) => { captured = request.messages; return message([text("Your office is now at South Pier.")], { stopReason: "stop" }); },
    noop,
  ]);
  await h.ask("Where is my office now?", f.context);
  const historical = toolResults(captured).find(row => row.tool === "memory_read")!;
  assert.match(historical.text, /Earlier memory result revalidated live/);
  assert.match(JSON.stringify(captured), /withheld because its memory evidence/);
  assert.doesNotMatch(JSON.stringify(captured), /North Pier/);
  assert.match(h.sections().get("rill_memory_core") ?? "", /work\/office\.md/, "external files stay in the index, not core content");
});

test("a failed model call leaves the batch pending and a retry succeeds without duplication", { skip }, async t => {
  const f = (await fixture(t))!;
  const { harness: h, fauxAssistantMessage: message, fauxText: text } = f;
  let calls = 0;
  h.respond([
    message([text("Okay.")], { stopReason: "stop" }),
    () => { calls++; return message([text("")], { stopReason: "error", errorMessage: "provider unavailable" }); },
    () => {
      calls++;
      return stage(f, [{ op: "put", path: "preferences/tea.md", title: "Tea", description: "Tea preference", content: "Prefers jasmine tea in the afternoon.", summary: "Tea", evidence: "I prefer jasmine tea in the afternoon" }]);
    }, commitDraft(f)
  ]);
  assert.equal((await h.ask("I prefer jasmine tea in the afternoon.", f.context)).status, "done");
  const files = await waitFor(async () => {
    const value = await f.manage({ action: "files" });
    return value.docs.some((doc: any) => doc.path === "preferences/tea.md") ? value : undefined;
  });
  assert.ok(files.docs.some((doc: any) => doc.path === "preferences/tea.md"));
  assert.equal(calls, 2);
  const status = await f.manage({ action: "status" });
  const teaRuns = status.runs.filter((run: any) => run.trigger === "turn" || run.trigger === "retry");
  assert.ok(teaRuns.some((run: any) => run.status === "error" && run.error === "model_error"));
  assert.ok(teaRuns.some((run: any) => run.status === "ok" && run.changes === 1));
  assert.equal(status.pendingCount, 0);
  const history = await f.manage({ action: "history", path: "preferences/tea.md" });
  assert.equal(history.filter((row: any) => row.operation !== "migrate").length, 1);
});

test("a shared session denies memory, blocks other tools, and never learns the other person's input", { skip }, async t => {
  const f = (await fixture(t))!;
  const { fauxAssistantMessage: message, fauxText: text, fauxToolCall: call } = f;
  await f.withStore(async store => {
    await store.saveDoc({ path: "human.md", content: "Private owner profile is Cedar House.", author: "owner" });
  });
  const shared = await f.testing.testHarness(f.server, { plugins: [f.plugin, f.tools] }, f.context);
  t.after(() => shared.close(f.context));
  const other = await f.testing.person(f.server, { name: "Other", in: [shared.workspace], role: "editor" }, f.context);
  let captured: any[] = [];
  shared.respond([
    message([call("memory_search", { query: "Cedar" })], { stopReason: "toolUse" }),
    message([call("probe_read", { path: "/tmp/shared" })], { stopReason: "toolUse" }),
    (request: any) => { captured = request.messages; return message([text("Memory is not available here.")], { stopReason: "stop" }); },
  ]);
  await shared.ask("What is my private profile?", f.context);
  const results = toolResults(captured);
  assert.match(results.find(row => row.tool === "memory_search")!.text, /denied/);
  const probe = results.find(row => row.tool === "probe_read")!;
  assert.equal(probe.isError, true);
  assert.match(probe.text, /Private memory is only available/);
  assert.doesNotMatch(JSON.stringify(captured), /Cedar House/);
  assert.equal(shared.sections().has("rill_memory_core"), false);
  assert.match(shared.sections().get("rill_memory_access") ?? "", /not available/);

  shared.respond([message([text("Hello other person.")], { stopReason: "stop" })]);
  const opened = await shared.harness(f.context);
  const submitted = await opened.submit(undefined, {
    text: "My other-person fact is Durian Garden.", requestId: randomUUID(),
    author: { kind: "person", person: other.person, name: "Other" },
  }, f.context);
  await (await opened.durable.submission(submitted, f.context)).wait(f.context);
  await new Promise(resolve => setTimeout(resolve, 100));
  const files = await f.manage({ action: "files" });
  assert.ok(files.docs.some((doc: any) => doc.path === "human.md"));
  assert.doesNotMatch(JSON.stringify(files), /Durian Garden/);
});

test("live source verification confirms a quote belongs to the owner's private chat", { skip }, async t => {
  const f = (await fixture(t))!;
  const { harness: h, fauxAssistantMessage: message, fauxText: text } = f;
  h.respond([
    message([text("Noted.")], { stopReason: "stop" }),
    stage(f, [{ op: "put", path: "human.md", content: "Lives in Chengdu.", summary: "City", evidence: "I live in Chengdu" }]), commitDraft(f)
  ]);
  await h.ask("I live in Chengdu and work on Rill.", f.context);
  await waitFor(async () => (await f.manage({ action: "files" })).docs.some((doc: any) => doc.path === "human.md" && doc.version > 1));
  const detail = await f.manage({ action: "file", path: "human.md" });
  const entry = detail.changes[0].entry;
  const verify = async (entryValue: string, quote: string) => await h.host.root(async (ctx: any) =>
    (await ctx.get(f.memoryWorker, { session: h.session })).verifySource({ person: f.by.person, entry: entryValue, quote }, ctx),
    f.context, { principal: { kind: "server" } as any });
  assert.equal(await verify(entry, "I live in Chengdu"), "true");
  assert.equal(await verify(entry, "I live in Paris"), "false");
  assert.equal(await verify(entry, "api_key: sk-abcdefghijklmnop1234"), "false");
});

test("a worker restart during reflection keeps the batch and finishes it after restart without duplicates", { skip }, async t => {
  const f = (await fixture(t))!;
  const { harness: h, fauxAssistantMessage: message, fauxText: text } = f;
  let started = false;
  let released = false;
  h.respond([
    message([text("Okay.")], { stopReason: "stop" }),
    async (_request: any, options: any) => {
      started = true;
      await new Promise<void>((resolve, reject) => {
        const signal = options?.signal as AbortSignal | undefined;
        const stop = () => { released = true; reject(new Error("aborted")); };
        if (signal?.aborted) stop();
        else signal?.addEventListener("abort", stop, { once: true });
      });
      return message([f.fauxToolCall("commit_memory", {})], { stopReason: "toolUse" });
    },
    () => stage(f, [{ op: "put", path: "travel/chengdu.md", title: "Chengdu trip", description: "Chengdu travel plan", content: "Plans a Chengdu trip in April.", summary: "Trip plan", evidence: "I plan a Chengdu trip in April" }]), commitDraft(f)
  ]);
  await h.ask("I plan a Chengdu trip in April.", f.context);
  await waitFor(async () => {
    if (!started) return false;
    const status = await f.manage({ action: "status" });
    return status.runs.some((run: any) => run.status === "running");
  });
  await h.restart(f.context);
  assert.equal(released, true, "the in-flight model request was cancelled by the restart");
  const files = await waitFor(async () => {
    const value = await f.manage({ action: "files" });
    return value.docs.some((doc: any) => doc.path === "travel/chengdu.md") ? value : undefined;
  }, 8000);
  assert.equal(files.docs.filter((doc: any) => doc.path === "travel/chengdu.md").length, 1);
  const history = await f.manage({ action: "history", path: "travel/chengdu.md" });
  assert.equal(history.length, 1);
  const status = await f.manage({ action: "status" });
  const travelRuns = status.runs.filter((run: any) => run.toCursor > 0);
  assert.ok(travelRuns.some((run: any) => run.status === "expired" && run.error === "interrupted"), JSON.stringify(status.runs));
  assert.ok(travelRuns.some((run: any) => run.status === "ok" && run.changes === 1), JSON.stringify(status.runs));
  assert.equal(status.pendingCount, 0);
});

test("an interrupted reflection restores its saved draft after restart without staging it twice", { skip }, async t => {
  const f = (await fixture(t))!;
  const { harness: h, fauxAssistantMessage: message, fauxText: text } = f;
  let stageCalls = 0;
  let resumedStarted = false;
  let resumedPrompt: any;
  let released = false;
  const edit = {
    op: "put", path: "preferences/seat.md", title: "Seat", description: "Seat preference",
    content: "Prefers aisle seats.", summary: "Seat preference", evidence: "I prefer aisle seats",
  };
  h.respond([
    message([text("Okay.")], { stopReason: "stop" }),
    () => { stageCalls++; return stage(f, [edit]); },
    async (_request: any, options: any) => {
      await new Promise<void>((_resolve, reject) => {
        const signal = options?.signal as AbortSignal | undefined;
        const stop = () => { released = true; reject(new Error("aborted")); };
        if (signal?.aborted) stop();
        else signal?.addEventListener("abort", stop, { once: true });
      });
      return message([f.fauxToolCall("commit_memory", {})], { stopReason: "toolUse" });
    },
    (request: any) => {
      resumedStarted = true;
      resumedPrompt = reflectionPrompt(request);
      assert.equal(stageCalls, 1, "the staged edit was restored instead of staged again");
      assert.ok(Array.isArray(resumedPrompt.existingDraft));
      assert.equal(resumedPrompt.existingDraft[0].path, "preferences/seat.md");
      assert.match(resumedPrompt.existingDraft[0].content, /aisle seats/);
      return message([f.fauxToolCall("commit_memory", {})], { stopReason: "toolUse" });
    },
  ]);
  await h.ask("I prefer aisle seats.", f.context);
  await waitFor(async () => {
    if (!stageCalls) return false;
    const status = await f.manage({ action: "status" });
    return status.runs.some((run: any) => run.status === "running");
  });
  await h.restart(f.context);
  assert.equal(released, true, "the in-flight model request was cancelled by the restart");
  const files = await waitFor(async () => {
    const value = await f.manage({ action: "files" });
    return value.docs.some((doc: any) => doc.path === "preferences/seat.md") ? value : undefined;
  }, 8000);
  assert.equal(resumedStarted, true);
  assert.equal(stageCalls, 1);
  assert.equal(files.docs.filter((doc: any) => doc.path === "preferences/seat.md").length, 1);
  const history = await f.manage({ action: "history", path: "preferences/seat.md" });
  assert.equal(history.length, 1);
  assert.equal((await f.manage({ action: "file", path: "preferences/seat.md" })).doc.content, "Prefers aisle seats.");
  const status = await f.manage({ action: "status" });
  const batch = status.runs.filter((run: any) => run.toCursor > 0);
  assert.equal(batch.filter((run: any) => run.status === "ok").length, 1, JSON.stringify(batch));
  assert.equal(batch.filter((run: any) => run.status === "ok").reduce((sum: number, run: any) => sum + run.changes, 0), 1);
  assert.ok(batch.some((run: any) => run.status !== "ok"), "the interrupted attempt remains recorded");
  assert.equal(status.pendingCount, 0);
});

test("a new owner message cancels active reflection and the next batch includes both turns once", { skip }, async t => {
  const f = (await fixture(t))!;
  const { harness: h, fauxAssistantMessage: message, fauxText: text } = f;
  let firstStarted = false;
  let promptSeen: any;
  h.respond([
    message([text("Hello.")], { stopReason: "stop" }),
    async (_request: any, options: any) => {
      firstStarted = true;
      await new Promise<void>((_resolve, reject) => {
        const signal = options?.signal as AbortSignal | undefined;
        if (signal?.aborted) reject(new Error("aborted"));
        else signal?.addEventListener("abort", () => reject(new Error("aborted")), { once: true });
      });
      return message([f.fauxToolCall("commit_memory", {})], { stopReason: "toolUse" });
    },
    message([text("Good to know.")], { stopReason: "stop" }),
    (request: any) => {
      promptSeen = reflectionPrompt(request);
      return stage(f, [
          { op: "put", path: "human.md", title: "Profile", description: "Home city", content: "Lives in Dali.", summary: "Home", evidence: "I live in Dali" },
          { op: "put", path: "preferences/food.md", title: "Food", description: "Favorite food", content: "Favorite food is noodles.", summary: "Food", evidence: "My favorite food is noodles" },
        ]);
    }, commitDraft(f)
  ]);
  assert.equal((await h.ask("I live in Dali.", f.context)).status, "done");
  await waitFor(async () => firstStarted);
  const second = await h.ask("My favorite food is noodles.", f.context);
  assert.equal(second.status, "done");
  const files = await waitFor(async () => {
    const value = await f.manage({ action: "files" });
    const paths = value.docs.map((doc: any) => doc.path);
    return paths.includes("human.md") && paths.includes("preferences/food.md") && value.status !== "x" ? value : undefined;
  }, 8000);
  assert.ok(files.docs.some((doc: any) => doc.path === "human.md"));
  assert.ok(files.docs.some((doc: any) => doc.path === "preferences/food.md"));
  const users = promptSeen.newConversation.map((turn: any) => turn.user);
  assert.ok(users.some((value: string) => value.includes("Dali")));
  assert.ok(users.some((value: string) => value.includes("noodles")));
  const status = await f.manage({ action: "status" });
  assert.equal(status.runs.filter((run: any) => run.status === "ok").length, 1);
  assert.equal(status.pendingCount, 0);
});

test("memory management exposes Git history, rename and only authorized skill nodes", { skip }, async t => {
  const f = (await fixture(t))!;
  const skillRoot = join(f.tmp, "skills-authorized");
  mkdirSync(join(skillRoot, "weekly-review"), { recursive: true, mode: 0o700 });
  writeFileSync(join(skillRoot, "weekly-review", "SKILL.md"), "---\nname: weekly-review\ndescription: Review the week.\n---\n\nPrivate skill instructions stay outside memory.\n");
  const piRoot = join(f.tmp, ".pi", "skills");
  mkdirSync(join(piRoot, "forbidden-skill"), { recursive: true, mode: 0o700 });
  writeFileSync(join(piRoot, "forbidden-skill", "SKILL.md"), "---\nname: forbidden-skill\ndescription: Must never appear.\n---\n\nNope.\n");
  const previous = process.env.PI_ROAM_DISCOVERY;
  process.env.PI_ROAM_DISCOVERY = JSON.stringify({ skills: { roots: [{ path: skillRoot, source: "user" }, { path: piRoot, source: "user" }] } });
  t.after(() => { if (previous === undefined) delete process.env.PI_ROAM_DISCOVERY; else process.env.PI_ROAM_DISCOVERY = previous; });
  await f.manage({ action: "save", path: "notes/skills.md", title: "Skills note", description: "Authorized skills only", content: "Graph shows real files and skills.", expectedVersion: "" });
  const data = await f.manage({ action: "files" });
  assert.deepEqual(data.skills.map((skill: any) => skill.name), ["weekly-review"]);
  assert.ok(data.git.head, "files response includes Git status");
  assert.ok(Array.isArray(data.commits) && data.commits.length >= 1);
  const renamed = await f.manage({ action: "rename", path: "notes/skills.md", newPath: "guides/skills.md", expectedVersion: "1" });
  assert.equal(renamed.path, "guides/skills.md");
  assert.equal(renamed.previousPath, "notes/skills.md");
  const history = await f.manage({ action: "git-history", path: "guides/skills.md", limit: "10" });
  assert.ok(history.commits.some((commit: any) => /Renamed/.test(commit.subject)));
  const commit = await f.manage({ action: "git-commit", sha: history.commits[0].sha });
  assert.ok(commit.commit.files.some((file: any) => file.path === "guides/skills.md"));
});

test("read-only recall finds an unsaved private input and excludes shared sources", { skip }, async t => {
  const f = (await fixture(t, { followed: true }))!;
  const { harness: h, fauxAssistantMessage: message, fauxText: text, fauxToolCall: call } = f;
  const { SessionControl } = await import(pathToFileURL(join(roamRoot()!, "dist/plugins/sessions/contract.js")).href);
  await f.server.host.root(async (ctx: any) => {
    const control = await ctx.get(SessionControl, { session: h.session });
    await control.send({ text: "Yesterday the ferry stopped at Cedar Pier.", requestId: randomUUID(),
      author: { kind: "person", person: f.by.person, name: "Owner" } }, ctx);
  }, f.context, { principal: { kind: "server" } });
  await waitFor(async () => f.withStore(async store => (await store.privateInputs()).length > 0), 15000);
  await waitFor(async () => !(await f.server.workers(f.context))[h.session], 15000);
  const second = await f.testing.testHarness(f.server, { plugins: [f.plugin, f.tools] }, f.context);
  t.after(() => second.close(f.context));
  await f.setPrivate(second, true);
  let captured: any[] = [];
  second.respond([
    message([call("memory_recall", { query: "渡轮|orange ferry" })], { stopReason: "toolUse" }),
    (request: any) => {
      assert.match(request.messages[0].content, /read-only recall/);
      assert.match(JSON.stringify(request.messages), /Cedar Pier/);
      return message([text("0")], { stopReason: "stop" });
    },
    (request: any) => { captured = request.messages; return message([text("Cedar Pier")], { stopReason: "stop" }); },
    message([call("commit_memory", {})], { stopReason: "toolUse" }),
  ]);
  assert.equal((await second.ask("昨天渡轮停在哪里？", f.context)).status, "done");
  const result = toolResults(captured).find(row => row.tool === "memory_recall");
  assert.match(result?.text ?? "", /Cedar Pier/);
  assert.ok(result?.text.includes(h.session));
  await f.setPrivate(h, false);
  await waitFor(async () => f.withStore(async store => !(await store.privateInputs()).some((item: any) => item.session === h.session)));
  await f.setPrivate(h, true);
  await waitFor(async () => (await f.manage({ action: "status" })).runs.some((r: any) => r.session === second.session && r.status === "ok"));
  second.respond([
    message([call("memory_recall", { query: "ferry" })], { stopReason: "toolUse" }),
    (request: any) => { captured = request.messages; return message([text("Unknown.")], { stopReason: "stop" }); },
    message([call("commit_memory", {})], { stopReason: "toolUse" }),
  ]);
  await second.ask("Which ferry terminal was that?", f.context);
  assert.doesNotMatch(JSON.stringify(captured), /Cedar Pier/);
});

test("reflection reads existing memory, updates one principle across sessions, and keeps procedures inert", { skip }, async t => {
  const f = (await fixture(t))!;
  const { harness: h, fauxAssistantMessage: message, fauxText: text, fauxToolCall: call } = f;
  const skillRoot = join(f.tmp, "skills-principle");
  mkdirSync(join(skillRoot, "weekly-review"), { recursive: true, mode: 0o700 });
  writeFileSync(join(skillRoot, "weekly-review", "SKILL.md"), "---\nname: weekly-review\ndescription: Review the week.\n---\n\nPrivate skill instructions.\n");
  const previous = process.env.PI_ROAM_DISCOVERY;
  process.env.PI_ROAM_DISCOVERY = JSON.stringify({ skills: { roots: [{ path: skillRoot, source: "user" }] } });
  t.after(() => { if (previous === undefined) delete process.env.PI_ROAM_DISCOVERY; else process.env.PI_ROAM_DISCOVERY = previous; });
  const initialPersona = "Verify the resulting state before reporting success. A running process does not prove a deployment; check the HTTP response first.\n\nEarlier mistake: reporting a site live while its public page returned 502.";
  const beforePersona = await f.manage({ action: "file", path: "persona.md" });
  const startVersion = beforePersona.doc.version;
  await f.manage({
    action: "save", path: "persona.md", title: "persona", description: "Continuity and working style",
    content: initialPersona, expectedVersion: String(startVersion),
  });
  const firstCorrection = "You again reported deployed from a running process. Check the HTTP response first, then tell me. Also write down the repeatable deployment check.";
  const updatedPersona = "Verify the resulting state before reporting success. A running process does not prove a deployment; check the HTTP response first.\n\nEarlier mistake: reporting a site live while its public page returned 502. Example: check the public HTTP response before saying a deployment succeeded.";
  const procedureContent = "1. Confirm the running process.\n2. Request the public page and check the HTTP response.\n3. Compare the response with the expected version before reporting success.";
  let firstPrompt: any;
  let sawReadResult = false;
  let sawDraft = false;
  h.respond([
    message([text("Understood — I will check the response first.")], { stopReason: "stop" }),
    (request: any) => {
      firstPrompt = reflectionPrompt(request);
      assert.ok(firstPrompt.existingMemory.some((doc: any) => doc.path === "persona.md" && doc.content.includes("running process")));
      return message([call("read_memory", { path: "persona.md" })], { stopReason: "toolUse" });
    },
    (request: any) => {
      const results = toolResults(request.messages);
      sawReadResult = results.some(row => row.tool === "read_memory" && !row.isError && row.text.includes("running process"));
      return message([
        call("stage_memory", {
          op: "put", path: "persona.md", content: updatedPersona,
          summary: "Updated the deployment verification principle", evidence: "You again reported deployed from a running process",
        }),
        call("stage_memory", {
          op: "put", path: "procedures/deployment-check.md", title: "Deployment check", description: "Verify a deployment before reporting success",
          content: procedureContent, summary: "Added a deployment check procedure", evidence: "write down the repeatable deployment check",
        }),
      ], { stopReason: "toolUse" });
    },
    (request: any) => {
      const results = toolResults(request.messages);
      assert.ok(results.some(row => row.tool === "stage_memory" && !row.isError && row.text.includes("procedures/deployment-check.md")));
      return message([call("read_memory", { path: "procedures/deployment-check.md" })], { stopReason: "toolUse" });
    },
    (request: any) => {
      const last = request.messages.at(-1);
      sawDraft = last.toolName === "read_memory" && !last.isError && JSON.stringify(last.content).includes("Request the public page");
      return message([f.fauxToolCall("commit_memory", {})], { stopReason: "toolUse" });
    },
  ]);
  assert.equal((await h.ask(firstCorrection, f.context)).status, "done");
  const learned = await waitFor(async () => {
    const value = await f.manage({ action: "files" });
    const procedure = value.docs.find((doc: any) => doc.path === "procedures/deployment-check.md");
    const persona = value.docs.find((doc: any) => doc.path === "persona.md");
    return procedure && persona && persona.version > 1 ? value : undefined;
  });
  assert.ok(sawReadResult, "the agent read the existing memory before editing");
  assert.ok(sawDraft, "the agent inspected its staged draft before committing");
  assert.equal(learned.docs.filter((doc: any) => doc.path === "persona.md").length, 1);
  assert.equal(learned.docs.filter((doc: any) => doc.path.startsWith("procedures/") && doc.path !== "procedures/MEMORY.md").length, 1);
  assert.equal(learned.docs.some((doc: any) => /principle|lesson/i.test(doc.path)), false, "no duplicate principle note was created");
  assert.deepEqual(learned.skills.map((skill: any) => skill.name), ["weekly-review"], "the learned procedure is not a registered Skill");
  const persona = await f.manage({ action: "file", path: "persona.md" });
  assert.match(persona.doc.content, /check the public HTTP response/);
  assert.equal(persona.doc.version, startVersion + 2);
  assert.ok(persona.changes.some((change: any) => change.author === "assistant" && change.evidence === "You again reported deployed from a running process"));
  const procedure = await f.manage({ action: "file", path: "procedures/deployment-check.md" });
  assert.equal(procedure.doc.content, procedureContent);
  assert.doesNotMatch(procedure.doc.content, /```|#!/u);
  const procedureChange = procedure.changes[0];
  assert.equal(procedureChange.author, "assistant");
  assert.equal(procedureChange.session, h.session);
  assert.ok(procedureChange.entry);
  assert.equal(procedureChange.evidence, "write down the repeatable deployment check");

  const second = await f.testing.testHarness(f.server, { plugins: [f.plugin, f.tools] }, f.context);
  t.after(() => second.close(f.context));
  await f.setPrivate(second, true);
  const secondUpdated = updatedPersona + "\n\nExample: on another site, a passed process check still required a successful public HTTP response before reporting success.";
  let secondPrompt: any;
  second.respond([
    message([text("I will check the response first.")], { stopReason: "stop" }),
    (request: any) => {
      secondPrompt = reflectionPrompt(request);
      return message([call("read_memory", { path: "persona.md" })], { stopReason: "toolUse" });
    },
    (request: any) => {
      const results = toolResults(request.messages);
      assert.ok(results.some(row => row.tool === "read_memory" && row.text.includes("Earlier mistake")));
      return stage(f, [{
        op: "put", path: "persona.md", content: secondUpdated,
        summary: "Added another deployment example to the existing principle", evidence: "Once more you called it deployed",
      }]);
    },
    commitDraft(f),
  ]);
  await second.ask("Once more you called it deployed just because the process was running. Check the response page first.", f.context);
  await waitFor(async () => (await f.manage({ action: "file", path: "persona.md" })).doc.version === startVersion + 3);
  assert.ok(secondPrompt.existingMemory.some((doc: any) => doc.path === "persona.md"));
  const merged = await f.manage({ action: "file", path: "persona.md" });
  assert.match(merged.doc.content, /on another site/);
  assert.match(merged.doc.content, /Earlier mistake/);
  assert.equal(merged.changes.filter((change: any) => change.author === "assistant").length, 2);
  const after = await f.manage({ action: "files" });
  assert.equal(after.docs.filter((doc: any) => doc.path === "persona.md").length, 1);
  assert.equal(after.docs.filter((doc: any) => doc.path.startsWith("procedures/") && doc.path !== "procedures/MEMORY.md").length, 1);
  assert.equal((await f.manage({ action: "file", path: "procedures/deployment-check.md" })).doc.version, 1);
  assert.deepEqual(after.skills.map((skill: any) => skill.name), ["weekly-review"]);

  const third = await f.testing.testHarness(f.server, { plugins: [f.plugin, f.tools] }, f.context);
  t.after(() => third.close(f.context));
  await f.setPrivate(third, true);
  let taskRequest: any;
  third.respond([
    (request: any) => {
      taskRequest = request;
      const sections = String(request.messages[0]?.content ?? "");
      assert.match(sections, /check the public HTTP response/);
      return message([text("Before I report success, I will check the public HTTP response.")], { stopReason: "stop" });
    },
    message([f.fauxToolCall("commit_memory", {})], { stopReason: "toolUse" }),
  ]);
  await third.ask("A different site was deployed. Tell me whether it is live.", f.context);
  assert.match(JSON.stringify(taskRequest), /check the public HTTP response/);
  assert.match(third.sections().get("rill_memory_core") ?? "", /check the public HTTP response/);
});

test("a late reflection result yields to the owner's edit and retries from the new memory", { skip }, async t => {
  const f = (await fixture(t))!;
  const { harness: h, fauxAssistantMessage: message, fauxText: text } = f;
  await f.withStore(async store => {
    await store.saveDoc({ path: "human.md", title: "Profile", description: "Owner profile", content: "Lives in Shanghai.", author: "owner" });
  });
  let release: () => void = () => {};
  const gate = new Promise<void>(resolve => { release = resolve; });
  let firstStarted = false;
  let retryPrompt: any;
  h.respond([
    message([text("Okay.")], { stopReason: "stop" }),
    async () => {
      firstStarted = true;
      await gate;
      return stage(f, [{
        op: "put", path: "human.md", content: "Lives in Chengdu.",
        summary: "Recorded Chengdu", evidence: "I live in Chengdu",
      }]);
    },
    commitDraft(f),
    (request: any) => {
      retryPrompt = reflectionPrompt(request);
      const persona = retryPrompt.existingMemory.find((doc: any) => doc.path === "human.md");
      assert.match(String(persona?.content ?? ""), /Lives in Dali/);
      return stage(f, [{
        op: "put", path: "human.md", content: "Lives in Dali and Chengdu.",
        summary: "Merged Chengdu with the owner's latest location", evidence: "I live in Chengdu",
      }]);
    },
    commitDraft(f),
  ]);
  assert.equal((await h.ask("I live in Chengdu.", f.context)).status, "done");
  await waitFor(async () => firstStarted);
  await f.withStore(async store => {
    await store.saveDoc({ path: "human.md", title: "Profile", description: "Owner profile", content: "Lives in Dali.", author: "owner" });
  });
  release();
  const merged = await waitFor(async () => {
    const value = await f.manage({ action: "file", path: "human.md" });
    return /Lives in Dali and Chengdu/.test(value.doc.content) ? value : undefined;
  }, 8000);
  assert.match(merged.doc.content, /Lives in Dali/);
  const assistantChanges = merged.changes.filter((change: any) => change.author === "assistant");
  assert.equal(assistantChanges.length, 1);
  assert.equal(assistantChanges[0].after, "Lives in Dali and Chengdu.");
  assert.equal(merged.changes.some((change: any) => change.after === "Lives in Chengdu."), false, "the stale edit never replaced the owner's edit");
  const status = await f.manage({ action: "status" });
  assert.ok(status.runs.some((run: any) => run.status === "error" && run.error === "conflict"));
  assert.ok(status.runs.some((run: any) => run.status === "ok" && run.changes === 1));
  assert.equal(status.pendingCount, 0);
  assert.match(String(retryPrompt.existingMemory.find((doc: any) => doc.path === "human.md")?.content ?? ""), /Lives in Dali/);
});
