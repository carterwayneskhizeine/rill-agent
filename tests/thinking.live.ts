import assert from "node:assert/strict";
import test from "node:test";
import { piAdapter } from "../packages/ai/src/pi-model.ts";
import { runTurn } from "../packages/agent/src/turn.ts";
import { opencode } from "./chat-pty.ts";

test("OpenCode Go DeepSeek reasoning request and visible stream", { skip: !process.env.OPENCODE_GO_API_KEY }, async t => {
  const fetch = globalThis.fetch;
  const configs: object[] = [];
  t.mock.method(globalThis, "fetch", async (url: RequestInfo | URL, init?: RequestInit) => {
    const request = new Request(url, init);
    const { reasoning_effort, thinking, reasoning } = await request.clone().json();
    configs.push({ reasoning_effort, thinking, reasoning });
    return fetch(request);
  });
  for (const level of ["high", "off"]) {
    let savedLevel;
    let deltas = 0;
    let visible = 0;
    const report = await runTurn(piAdapter(level), {
      model: level === "high" ? opencode : "opencode-go/deepseek-v4-pro", sessionId: crypto.randomUUID(), signal: AbortSignal.timeout(60000),
      prompt: "What is 37 times 23? Reply only with the number.",
      onMessage(message) {
        if (message.role === "assistant") {
          savedLevel = message.thinkingLevel;
          visible += message.content.filter(c => c.type === "thinking" && !c.redacted && c.thinking).length;
        }
      },
    }, event => { if (event.type === "thinking") deltas++; });
    const config = configs.pop();
    t.diagnostic(JSON.stringify({ level, config, deltas, visible, usage: report.usage, reason: report.reason }));
    assert.equal(report.reason, "stop");
    assert.equal(savedLevel, level);
    assert.deepEqual(config, {
      reasoning: undefined, reasoning_effort: level === "high" ? level : undefined,
      thinking: { type: level === "high" ? "enabled" : "disabled" },
    });
    assert.equal(deltas > 0, visible > 0);
    if (level === "off") {
      assert.equal(visible, 0);
      assert.equal(report.usage?.reasoning, 0);
    }
  }
});
