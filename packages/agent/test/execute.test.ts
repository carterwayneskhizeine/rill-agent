import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { MemoryStorage } from "@earendil-works/pi-durable";
import { BACKGROUND_CONTEXT as ctx } from "@earendil-works/chord/context";
import { openConversations } from "../src/conversation.ts";
import type { TurnEvent } from "../src/execute.ts";
import { scriptedProvider } from "../../cli/test/task-provider.ts";

test("native generation streams the reply and persists it before the final event", async t => {
  const originalHome = process.env.HOME;
  const home = mkdtempSync(join(tmpdir(), "rill-turn-"));
  process.env.HOME = home;
  t.after(() => {
    if (originalHome === undefined) delete process.env.HOME;
    else process.env.HOME = originalHome;
    rmSync(home, { recursive: true, force: true });
  });
  t.mock.method(globalThis, "fetch", scriptedProvider());
  const runtime = await openConversations(new MemoryStorage());
  const conversation = await runtime.open({ cwd: "/tmp" }, false);
  const events: TurnEvent[] = [];
  try {
    const report = await runtime.run(conversation, {
      prompt: "Synthetic prompt", cwd: "/tmp", settings: { keys: { deepseek: "synthetic" },
        history: false, skillDirs: "", systemPrompt: "Synthetic instructions" },
    }, event => events.push(event), AbortSignal.timeout(5000));
    assert.equal(report.reason, "stop");
    assert.equal(report.modelCalls, 1);
    assert.equal(events.filter(event => event.type === "finish").length, 1);
    assert.match(events.flatMap(event => event.type === "text" ? [event.delta] : []).join(""), /Done/);
    assert.deepEqual((await runtime.view(conversation)).messages.map(message => message.role), ["user", "assistant"]);
  } finally { await runtime.harness.close(ctx); }
});
