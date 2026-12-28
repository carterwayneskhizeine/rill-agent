import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtempSync, mkdirSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { createAssistantMessageEventStream, type AssistantMessage, type Model } from "@earendil-works/pi-ai";
import { estimateTextTokens } from "@earendil-works/pi-ai/utils/estimate";
import { contextSnapshot } from "../packages/agent/src/context.ts";
import { sessionHistory, type ConversationMessage } from "../packages/agent/src/session.ts";
import {
  SUGGESTION_MAX_INPUT_TOKENS, sanitizeSuggestion, suggestNextMessage, suggestionPrompt,
} from "../packages/agent/src/suggestion.ts";
import type { ModelAdapter, ModelRequest } from "../packages/ai/src/model.ts";
import { renderBrand, rillVersion } from "../packages/cli/src/brand.ts";
import {
  displayPath, formatContext, formatTurn, permissionSummary, readGitBranch, reasoningSummary, statusLines, statusReport,
  type ChatStatus,
} from "../packages/cli/src/status.ts";
import { visibleWidth } from "@earendil-works/pi-tui";

test("brand renders the Rill mark, wordmark, real version and compact narrow variants", () => {
  const version = rillVersion();
  const packageVersion = JSON.parse(readFileSync(new URL("../package.json", import.meta.url), "utf8")).version;
  assert.equal(version, packageVersion);
  assert.match(packageVersion, /^\d{2}\.\d{4}\.\d+$/);
  const wide = renderBrand(100, { color: false, version: "9.8.7" }).join("\n");
  assert.match(wide, /████████/);
  assert.match(wide, /Rill v9\.8\.7/);
  assert.match(wide, /██████▄   ▀▀   ██   ██\n.*██    ██       ██   ██/);
  assert.match(wide, /v9\.8\.7/);
  assert.match(wide, /Enter send/);
  assert.doesNotMatch(wide, /\x1b/);
  const narrow = renderBrand(30, { color: false, version: "9.8.7" }).join("\n");
  assert.match(narrow, /▐██ Rill v9\.8\.7/);
  assert.doesNotMatch(narrow, /████████/);
  const compact = renderBrand(100, { mode: "compact", color: false, version: "9.8.7" });
  assert.equal(compact.length, 1);
  assert.match(compact[0], /▐██ Rill v9\.8\.7/);
  assert.match(renderBrand(100, { color: true, version: "9.8.7" }).join("\n"), /\x1b\[1m/);
});

test("status helpers describe paths, permissions, reasoning and reliable turn speed", () => {
  assert.equal(displayPath("/home/me", "/home/me"), "~");
  assert.equal(displayPath("/home/me/project/", "/home/me"), "~/project");
  assert.equal(displayPath("/tmp/project", "/home/me"), "/tmp/project");
  assert.equal(permissionSummary(false, []), "Read-only");
  assert.equal(permissionSummary(true, []), "Write enabled");
  assert.match(permissionSummary(true, ["node check.mjs", "grep -x green sample.txt"]),
    /Write enabled · Bash allowed \(node check\.mjs, grep -x green sample\.txt\)/);
  assert.equal(permissionSummary(false, ["echo ok\x1b[31m\n"]), "Bash allowed (echo ok [31m)");
  assert.equal(reasoningSummary(undefined), undefined);
  assert.equal(reasoningSummary({ contextWindow: 100, maxTokens: 10, reasoning: false, thinkingLevels: ["off"] }),
    "Reasoning: unsupported");
  assert.equal(reasoningSummary({ contextWindow: 100, maxTokens: 10, reasoning: true, thinkingLevels: ["off", "low", "high"] }),
    "Reasoning: default (supports low, high)");
  const usage = { input: 4, output: 10, cacheRead: 0, cacheWrite: 0, total: 14 };
  assert.equal(formatTurn({ usage, elapsedMs: 2000, reason: "stop", modelCalls: 1, toolCalls: 0 }),
    "Turn tokens: 14 (in 4, out 10) · 2.0s · 5.0 tok/s");
  assert.doesNotMatch(formatTurn({ usage, elapsedMs: 2000, reason: "stop", modelCalls: 2, toolCalls: 0 }), /tok\/s/);
  assert.doesNotMatch(formatTurn({ usage, elapsedMs: 2000, reason: "aborted", modelCalls: 1, toolCalls: 0 }), /tok\/s/);
  assert.match(formatContext(undefined), /Context window unknown left · input budget unknown left/);
});

test("context estimates use the shared budget and distinguish window from input budget", () => {
  const messages = [{ role: "user" as const, content: "x".repeat(35), timestamp: 0 }];
  const snapshot = contextSnapshot(messages, 1000, 200, 800);
  assert.deepEqual(snapshot.limits, { window: 800, outputLimit: 200, margin: 80, inputLimit: 520 });
  assert.equal(snapshot.tokens, 18);
  assert.equal(snapshot.windowPercentLeft, 97);
  assert.equal(snapshot.inputPercentLeft, 96);
  const capped = contextSnapshot(messages, 1000, 200, 2000);
  assert.equal(capped.limits.window, 1000);
  assert.equal(capped.limits.outputLimit, 200);
  assert.equal(capped.limits.inputLimit, 700);
  const status = {
    workspace: "/home/me/project", branch: "main", write: false, commands: [], tools: ["echo", "read"],
    model: "deepseek/deepseek-flash",
    capabilities: { contextWindow: 1000, maxTokens: 200, reasoning: true, thinkingLevels: ["off", "high"] },
    context: snapshot, session: "abc", suggestions: true,
    turn: { usage: { input: 4, output: 2, cacheRead: 0, cacheWrite: 0, total: 6 }, elapsedMs: 20, reason: "stop",
      modelCalls: 1, toolCalls: 0 },
  } as const;
  const pretty = statusReport({ ...status, capabilities: { ...status.capabilities, thinkingLevels: ["off", "high"] } });
  assert.match(pretty, /\/home\/me\/project/);
  assert.match(pretty, /⎇ main/);
  assert.match(pretty, /Read-only/);
  assert.match(pretty, /Session: abc/);
  assert.match(pretty, /Model: deepseek\/deepseek-flash · Reasoning: default \(supports high\)/);
  assert.match(pretty, /Context window 97% left · input budget 96% left/);
  assert.match(pretty, /Tools: echo, read │ Turn tokens: 6 \(in 4, out 2\) · 20ms/);
  for (const width of [40, 60, 80, 120]) {
    const rows = statusLines({
      ...status, workspace: "/home/me/项目🙂/工具箱", write: true, commands: ["echo private"],
      capabilities: { ...status.capabilities, name: "DeepSeek Flash", thinkingLevels: ["off", "high"] },
    }, width);
    assert.ok(rows.length <= 2 && rows.every(line => visibleWidth(line) <= width));
    assert.match(rows.join("\n"), /Write.*Bash[\s\S]*96%/);
    assert.doesNotMatch(rows.join("\n"), /Session|Suggestions|private/);
    if (width === 120) assert.match(rows.join("\n"), /⎇ main.*DeepSeek Flash · Effort default/);
  }
});

test("suggestions include only bounded recent user and assistant text", () => {
  const messages: ConversationMessage[] = [];
  for (let index = 0; index < 4; index++) {
    messages.push({ role: "user", content: `USER_${index} ` + "u".repeat(1600), timestamp: index * 2 });
    messages.push({ role: "assistant", api: "openai-responses", provider: "deepseek", model: "mock", stopReason: "stop",
      content: [{ type: "text", text: `ASSISTANT_${index} ` + "a".repeat(1600) }], timestamp: index * 2 + 1,
      usage: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, totalTokens: 0,
        cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 } } });
  }
  messages.push({ role: "toolResult", toolCallId: "call", toolName: "read", content: [{ type: "text", text: "FILE_SECRET" }],
    isError: false, timestamp: 99 });
  const prompt = suggestionPrompt(messages);
  assert.ok(prompt);
  assert.doesNotMatch(prompt, /FILE_SECRET|USER_0|ASSISTANT_0/);
  assert.match(prompt, /USER_3/);
  assert.match(prompt, /ASSISTANT_3/);
  assert.ok(estimateTextTokens(prompt) <= SUGGESTION_MAX_INPUT_TOKENS);
  const history = sessionHistory({ messages: [{ role: "user", content: "recent", timestamp: 1 }], summary: "SUMMARY" });
  assert.equal(history[0].role, "user");
  assert.match(JSON.stringify(history), /SUMMARY/);
  assert.match(JSON.stringify(history), /recent/);
});

function mockAdapter(behavior: "ok" | "error" | "hang" | "long" | "duplicate" | "tool" | "length") {
  const model: Model<"openai-responses"> = {
    id: "mock", name: "Mock", api: "openai-responses", provider: "openai", baseUrl: "https://example.invalid",
    reasoning: false, input: ["text"], cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 },
    contextWindow: 8192, maxTokens: 2048,
  };
  const requests: ModelRequest[] = [];
  const transcripts: unknown[] = [];
  const adapter: ModelAdapter = {
    list: () => ["openai/mock"],
    open(request) {
      requests.push(request);
      if (behavior === "error") return { error: "synthetic" };
      return {
        selected: model,
        stream(context, options) {
          transcripts.push({ context, options });
          if (behavior === "hang") return createAssistantMessageEventStream();
          const stream = createAssistantMessageEventStream();
          const stopReason = behavior === "length" ? "length" : behavior === "tool" ? "toolUse" : "stop";
          const content: AssistantMessage["content"] = behavior === "tool"
            ? [{ type: "toolCall", id: "call", name: "write", arguments: { path: "sample.txt", content: "SHOULD-NOT" } }]
            : [{ type: "text", text: behavior === "long" ? "x".repeat(150) :
              behavior === "duplicate" ? "USER QUESTION" : "Check the next detail" }];
          const message: AssistantMessage = {
            role: "assistant", api: model.api, provider: model.provider, model: model.id, content,
            stopReason, timestamp: Date.now(), usage: {
              input: 4, output: 2, cacheRead: 0, cacheWrite: 0, totalTokens: 6,
              cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 },
            },
          };
          stream.push({ type: "start", partial: message });
          stream.push({ type: "done", reason: stopReason, message });
          return stream;
        },
      };
    },
  };
  return { adapter, model, requests, transcripts };
}

test("suggestions use the selected model with bounded output and separate usage", async () => {
  const { adapter, requests, transcripts } = mockAdapter("ok");
  const result = await suggestNextMessage({
    adapter, model: "openai/mock", sessionId: "session", turnId: "turn",
    messages: [{ role: "user", content: "USER QUESTION", timestamp: 1 }],
    signal: new AbortController().signal, timeoutMs: 1000,
  });
  assert.equal(result.text, "Check the next detail");
  assert.equal(result.usage?.total, 6);
  assert.ok(result.elapsedMs >= 0);
  assert.equal(requests.length, 1);
  assert.equal(requests[0].model, "openai/mock");
  assert.equal(requests[0].sessionId, "session:suggestion:turn");
  assert.match(requests[0].prompt, /You suggest the next message/);
  const transcript = transcripts[0] as { context: { messages: { role: string; content: string }[] }; options: { maxTokens: number } };
  assert.equal(transcript.context.messages.length, 1);
  assert.equal(transcript.context.messages[0].role, "user");
  assert.match(transcript.context.messages[0].content, /USER QUESTION/);
  assert.equal(transcript.options.maxTokens, 1024);
  assert.deepEqual(sanitizeSuggestion("\x1b[31mRed\x1b[0m\nnext\x1b]0;title\x07"), "Red next");
  assert.equal(sanitizeSuggestion("x".repeat(121)), undefined);
  assert.equal(sanitizeSuggestion("\x1b[31m\x1b[0m\n"), undefined);
});

test("suggestion failures, invalid answers, aborts and timeouts stay silent", async () => {
  for (const behavior of ["error", "long", "tool", "length", "duplicate"] as const) {
    const { adapter, requests } = mockAdapter(behavior);
    const result = await suggestNextMessage({
      adapter, model: "openai/mock", sessionId: "session", turnId: "turn",
      messages: [{ role: "user", content: "USER QUESTION", timestamp: 1 }],
      signal: new AbortController().signal, timeoutMs: 1000,
    });
    assert.equal(result.text, undefined, behavior);
    if (behavior === "error") assert.equal(requests.length, 1);
    else assert.equal(result.usage?.total, 6, behavior);
  }
  const hang = mockAdapter("hang");
  const started = performance.now();
  const timedOut = await suggestNextMessage({
    adapter: hang.adapter, model: "openai/mock", sessionId: "session", turnId: "turn",
    messages: [{ role: "user", content: "USER QUESTION", timestamp: 1 }],
    signal: new AbortController().signal, timeoutMs: 30,
  });
  assert.equal(timedOut.text, undefined);
  assert.ok(performance.now() - started < 1000);
  assert.equal(hang.requests[0].signal.aborted, true);
  const abort = new AbortController();
  abort.abort();
  const cancelled = await suggestNextMessage({
    adapter: hang.adapter, model: "openai/mock", sessionId: "session", turnId: "turn",
    messages: [{ role: "user", content: "USER QUESTION", timestamp: 1 }],
    signal: abort.signal, timeoutMs: 1000,
  });
  assert.equal(cancelled.text, undefined);
});

test("git branch status reports branches, detached heads and non-git directories", { skip: spawnSync("git", ["--version"]).status !== 0 }, t => {
  const temp = mkdtempSync(join(tmpdir(), "rill-status-"));
  t.after(() => rmSync(temp, { recursive: true, force: true }));
  const plain = join(temp, "plain");
  mkdirSync(plain);
  assert.equal(readGitBranch(plain), undefined);
  const repo = join(temp, "repo");
  mkdirSync(repo);
  const git = (...args: string[]) => {
    const result = spawnSync("git", ["-C", repo, ...args], { encoding: "utf8" });
    assert.equal(result.status, 0, result.stderr);
    return result.stdout.trim();
  };
  git("init", "-b", "feature-工作");
  assert.equal(readGitBranch(repo), "feature-工作");
  git("-c", "user.name=Test", "-c", "user.email=test@example.com", "commit", "--allow-empty", "-m", "initial");
  const head = git("rev-parse", "--short", "HEAD");
  git("checkout", "--detach", "HEAD");
  assert.equal(readGitBranch(repo), `detached @${head}`);
});
