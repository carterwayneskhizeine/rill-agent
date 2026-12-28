import assert from "node:assert/strict";
import test from "node:test";
import { runTurn } from "../src/runtime-client.ts";
import type { TurnReport } from "../../agent/src/execute.ts";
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
    let report: TurnReport | undefined;
    await runTurn({
      model: level === "high" ? opencode : "opencode-go/deepseek-v4-pro", thinking: level,
      prompt: "What is 37 times 23? Reply only with the number.",
    }, AbortSignal.timeout(60000), event => {
      if (event.type === "thinking") deltas++;
      if (event.type === "finish") report = event.report;
      if (event.type === "reply_end") {
        savedLevel = event.message.thinkingLevel;
        visible += event.message.content.filter(c => c.type === "thinking" && !c.redacted && c.thinking).length;
      }
    }, false);
    assert.ok(report);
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
