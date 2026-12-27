import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { createAssistantMessageEventStream, type AssistantMessage, type Model, type TranscriptContext } from "@earendil-works/pi-ai";
import type { ModelAdapter } from "../packages/ai/src/model.ts";
import { executeTurn, prepareWorkspace, type TurnEvent } from "../packages/agent/src/execute.ts";
import { readSession, type SessionView } from "../packages/agent/src/session.ts";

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
  const selected: Model<"openai-responses"> = {
    id: "mock", name: "Mock", api: "openai-responses", provider: "openai", baseUrl: "https://example.invalid",
    reasoning: false, input: ["text"], cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 },
    contextWindow: 8192, maxTokens: 2048,
  };
  const model = "openai/mock";
  const replies: AssistantMessage["content"][] = [
    [{ type: "text", text: "Checking. " }, { type: "toolCall", name: "read", id: "value", arguments: { path: "sample.txt" } }],
    [{ type: "text", text: "Verified." }],
  ];
  const transcripts: TranscriptContext[] = [];
  const adapter: ModelAdapter = {
    list: () => [model],
    open: () => ({
      selected,
      stream: transcript => {
        transcripts.push(transcript);
        const stream = createAssistantMessageEventStream();
        const content = replies[transcripts.length - 1];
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
  };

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
