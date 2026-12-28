import assert from "node:assert/strict";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { createAssistantMessageEventStream, type AssistantMessage, type Model } from "@earendil-works/pi-ai";
import type { ModelAdapter } from "../../ai/src/model.ts";
import { executeTurn, prepareWorkspace, type TurnEvent } from "../src/execute.ts";
import { readSession, type SessionView } from "../src/session.ts";
import type { ToolJournal } from "../src/turn.ts";

// A model that answers with the given replies, in order: one per request.
function mockAdapter(replies: AssistantMessage["content"][]): { model: string; adapter: ModelAdapter } {
  const selected: Model<"openai-responses"> = {
    id: "mock", name: "Mock", api: "openai-responses", provider: "openai", baseUrl: "https://example.invalid",
    reasoning: false, input: ["text"], cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 },
    contextWindow: 8192, maxTokens: 2048,
  };
  const model = "openai/mock";
  let requests = 0;
  return {
    model,
    adapter: {
      list: () => [model],
      open: () => ({
        selected,
        stream: () => {
          const stream = createAssistantMessageEventStream();
          const content = replies[requests++];
          const stopReason = content.some(part => part.type === "toolCall") ? "toolUse" : "stop";
          const message: AssistantMessage = {
            role: "assistant", api: selected.api, provider: selected.provider, model: selected.id, content,
            stopReason, timestamp: Date.now(), usage: {
              input: 4, output: 2, cacheRead: 0, cacheWrite: 0, totalTokens: 6,
              cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 },
            },
          };
          stream.push({ type: "start", partial: message });
          for (const [contentIndex, part] of content.entries()) {
            if (part.type === "text") stream.push({ type: "text_delta", delta: part.text, contentIndex, partial: message });
          }
          stream.push({ type: "done", reason: stopReason, message });
          return stream;
        },
      }),
    },
  };
}

const replies: AssistantMessage["content"][] = [
  [{ type: "text", text: "Checking. " }, { type: "toolCall", name: "read", id: "value", arguments: { path: "sample.txt" } }],
  [{ type: "text", text: "Verified." }],
];

test("shared execution publishes the turn once, saves its results and unlocks before completion", async t => {
  const temp = mkdtempSync(join(tmpdir(), "rill-execute-"));
  const original = process.env.RILL_SESSION_DIR;
  const umask = process.umask(0o077);
  process.env.RILL_SESSION_DIR = join(temp, "sessions");
  const workspace = join(temp, "work");
  mkdirSync(workspace);
  writeFileSync(join(workspace, "sample.txt"), "fixture");
  const access = await prepareWorkspace(workspace);
  t.after(async () => {
    if (original === undefined) delete process.env.RILL_SESSION_DIR;
    else process.env.RILL_SESSION_DIR = original;
    process.umask(umask);
    await access.root.close();
    rmSync(temp, { recursive: true, force: true });
  });
  const { model, adapter } = mockAdapter(replies);

  const events: TurnEvent[] = [];
  let saved: Promise<SessionView> | undefined;
  await executeTurn(adapter, {
    model, prompt: "Verify one value", signal: new AbortController().signal, workspace: access, session: { cwd: workspace },
  }, event => {
    events.push(event);
    if (event.type === "finish" && event.session) saved = readSession(event.session.id, { cwd: workspace, workspace });
  });
  assert.deepEqual(events.map(event => event.type), [
    "start", "text", "usage", "reply_end", "tool", "tool", "tool", "text", "usage", "reply_end", "finish",
  ]);
  assert.deepEqual(events.flatMap(event => event.type === "text" ? [event.delta] : []), ["Checking. ", "Verified."]);
  assert.deepEqual(events.flatMap(event => event.type === "usage" ? [event.usage.total] : []), [6, 12]);
  assert.deepEqual(events.flatMap(event => event.type === "tool" ? [[event.id, event.name, event.status]] : []),
    [["value", "read", "checking"], ["value", "read", "running"], ["value", "read", "ok"]]);
  assert.ok(saved);
  const session = await saved;
  assert.equal(session.savedModel, model);
  assert.equal(session.usage?.total, 12);
  assert.deepEqual(session.messages.map(message => message.role), ["user", "assistant", "toolResult", "assistant"]);
  const result = session.messages[2];
  assert.ok(result.role === "toolResult" && result.toolCallId === "value" && !result.isError);
  assert.deepEqual(result.content, [{ type: "text", text: "fixture" }]);
});

test("beforeSessionWrite runs before each session write, and a refusal leaves the session as it was", async t => {
  const temp = mkdtempSync(join(tmpdir(), "rill-execute-"));
  const original = process.env.RILL_SESSION_DIR;
  const umask = process.umask(0o077);
  const workspace = join(temp, "work");
  mkdirSync(workspace);
  writeFileSync(join(workspace, "sample.txt"), "fixture");
  const access = await prepareWorkspace(workspace);
  t.after(async () => {
    if (original === undefined) delete process.env.RILL_SESSION_DIR;
    else process.env.RILL_SESSION_DIR = original;
    process.umask(umask);
    await access.root.close();
    rmSync(temp, { recursive: true, force: true });
  });
  // Each turn below gets its own session directory. The session file is
  // created by the first write; until then only its lock directory exists.
  const sessionFile = () => {
    const dir = process.env.RILL_SESSION_DIR!;
    return join(dir, readdirSync(dir).find(item => item.endsWith(".jsonl")) ?? "none.jsonl");
  };
  // The entries of a session file with the byte offset each one starts at.
  const entries = (file: string) => {
    const lines = readFileSync(file, "utf8").trim().split("\n");
    let offset = Buffer.byteLength(lines[0] + "\n");
    return lines.slice(1).map(line => {
      const entry = { offset, ...JSON.parse(line) };
      offset += Buffer.byteLength(line + "\n");
      return entry;
    });
  };
  const turn = async (name: string, beforeSessionWrite: () => void) => {
    process.env.RILL_SESSION_DIR = join(temp, "sessions-" + name);
    const { model, adapter } = mockAdapter(replies);
    const events: TurnEvent[] = [];
    await executeTurn(adapter, {
      model, prompt: "Verify one value", signal: new AbortController().signal, workspace: access,
      session: { cwd: workspace, beforeSessionWrite },
    }, event => { events.push(event); });
    return { events, file: sessionFile() };
  };

  // The file size at each check equals the offset of the entry written next,
  // so every write followed a check: the tool call, the tool result, the
  // reply and the turn outcome. The first check sees no file: the header,
  // the model entry and the prompt are written together after it.
  const sizes: number[] = [];
  const checked = await turn("checked", () => {
    const file = sessionFile();
    sizes.push(existsSync(file) ? statSync(file).size : 0);
  });
  const written = entries(checked.file).filter(entry => entry.type !== "model_change");
  assert.deepEqual(sizes, [0, ...written.slice(1).map(entry => entry.offset)]);
  assert.equal(written.at(-1)!.type, "custom", "the last write is the turn outcome");
  assert.equal(checked.events.at(-1)?.type, "finish");

  // A check that refuses once the final reply is saved: the turn outcome is
  // not written and the session keeps the bytes it had at the refusal.
  let atRefusal = 0;
  const refused = await turn("refused", () => {
    const file = sessionFile();
    if (!existsSync(file)) return;
    const last = JSON.parse(readFileSync(file, "utf8").trim().split("\n").at(-1)!);
    if (last.type === "message" && last.message.role === "assistant" && last.message.stopReason === "stop") {
      atRefusal = statSync(file).size;
      throw new Error("Stopped before the session write.");
    }
  });
  assert.equal(refused.events.at(-1)?.type, "rejected");
  assert.equal(statSync(refused.file).size, atRefusal);
  const kept = entries(refused.file);
  assert.equal(kept.at(-1)!.type, "message");
  assert.equal(kept.some(entry => entry.type === "custom"), false, "no turn outcome was written");
});

// A read-only workspace with one file and a private session directory.
async function fixture(t: { after(cb: () => void): void }) {
  const temp = mkdtempSync(join(tmpdir(), "rill-execute-"));
  const original = process.env.RILL_SESSION_DIR;
  const umask = process.umask(0o077);
  process.env.RILL_SESSION_DIR = join(temp, "sessions");
  const workspace = join(temp, "work");
  mkdirSync(workspace);
  writeFileSync(join(workspace, "sample.txt"), "fixture");
  const access = await prepareWorkspace(workspace);
  t.after(async () => {
    if (original === undefined) delete process.env.RILL_SESSION_DIR;
    else process.env.RILL_SESSION_DIR = original;
    process.umask(umask);
    await access.root.close();
    rmSync(temp, { recursive: true, force: true });
  });
  const sessionEntries = () => {
    const dir = process.env.RILL_SESSION_DIR!;
    const file = join(dir, readdirSync(dir).find(item => item.endsWith(".jsonl"))!);
    return readFileSync(file, "utf8").trim().split("\n").map(line => JSON.parse(line));
  };
  return { workspace, access, sessionEntries };
}

test("a failed tool journal write ends the turn with its reason and leaves one result per call", async t => {
  const { workspace, access, sessionEntries } = await fixture(t);
  // The model asks for two reads in one batch.
  const { model, adapter } = mockAdapter([[
    { type: "toolCall", name: "read", id: "first", arguments: { path: "sample.txt" } },
    // A different range, so the batch check does not refuse a repeated call.
    { type: "toolCall", name: "read", id: "second", arguments: { path: "sample.txt", limit: 1 } },
  ]]);
  const journalFailure = "Could not update the task record. Check the task file and workspace.";
  const seen: string[] = [];
  const journal: ToolJournal = {
    beforeCall: async call => { seen.push("before " + call.id); },
    afterCall: async call => { seen.push("after " + call.id); throw new Error("The task record could not be written."); },
  };
  const events: TurnEvent[] = [];
  await executeTurn(adapter, {
    model, prompt: "Read the value twice", signal: new AbortController().signal,
    workspace: access, session: { cwd: workspace }, toolJournal: journal,
  }, event => { events.push(event); });
  const end = events.at(-1);
  assert.equal(end?.type, "finish");
  if (end?.type !== "finish") return;
  // The first read ran and its record failed. The second was refused before
  // it ran, so no further effect follows a record that could not be written.
  assert.equal(end.report.reason, "error");
  assert.equal(end.report.error, journalFailure);
  assert.deepEqual(seen, ["before first", "after first", "after second"]);
  assert.deepEqual(end.report.toolResults.map(item => item.status), ["ok", "blocked"]);
  // The session holds one result for each of the two calls, and the refused
  // one says why.
  assert.ok(end.session);
  const { messages } = await readSession(end.session.id, { cwd: workspace, workspace });
  const calls = messages.flatMap(message =>
    message.role === "assistant" ? message.content.flatMap(part => part.type === "toolCall" ? [part.id] : []) : []);
  const results = messages.flatMap(message => {
    if (message.role !== "toolResult") return [];
    const text = message.content.flatMap(part => part.type === "text" ? [part.text] : []).join("");
    return [[message.toolCallId, message.isError, text] as const];
  });
  assert.deepEqual(results.map(result => result[0]), calls);
  assert.deepEqual(results[1], ["second", true, journalFailure]);
});

test("a call the tool journal refuses gets the journal's reason as its result", async t => {
  const { workspace, access, sessionEntries } = await fixture(t);
  const { model, adapter } = mockAdapter(replies);
  const reason = "Rill no longer owns this task attempt.";
  const journal: ToolJournal = { beforeCall: async () => ({ block: true, reason }) };
  const events: TurnEvent[] = [];
  await executeTurn(adapter, {
    model, prompt: "Verify one value", signal: new AbortController().signal,
    workspace: access, session: { cwd: workspace }, toolJournal: journal,
  }, event => { events.push(event); });
  // The loop pairs the refused call with the journal's reason.
  assert.equal(events.at(-1)?.type, "finish");
  assert.equal(events.flatMap(event => event.type === "tool" ? [event.status] : []).at(-1), "blocked");
  const results = sessionEntries().flatMap(entry => entry.type === "message" && entry.message.role === "toolResult"
    ? [entry.message] : []);
  assert.equal(results.length, 1);
  assert.equal(results[0].toolCallId, "value");
  assert.equal(results[0].isError, true);
  assert.deepEqual(results[0].content, [{ type: "text", text: reason }]);
});
