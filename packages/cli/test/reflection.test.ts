import test from "node:test";
import assert from "node:assert/strict";
import { reflect } from "../../midi/reflection.ts";

test("reflection stages inert procedures, pairs calls and requires a separate commit", async () => {
  const path = "procedures/release.md";
  const evidence = "Check the public page after each release.";
  const edit = { op: "put", path, name: "Release", description: "After a release", summary: "Verify availability", evidence, content: evidence };
  const calls = [
    ["read_memory", { path: "../outside" }],
    ["stage_memory", { ...edit, content: "#!/bin/sh\necho unsafe" }],
    ["stage_memory", edit],
    ["read_memory", { path }],
    ["commit_memory", {}],
  ] as const;
  let count = 0;
  const models = { async completeSimple(_model: unknown, request: any) {
    if (count) {
      const last = request.messages.at(-1);
      assert.equal(last.toolCallId, String(count));
      assert.equal(last.isError, count <= 2);
      if (count === 4) assert.match(last.content[0].text, /Check the public page/);
    }
    const [name, args] = calls[count++]!;
    return { stopReason: "toolUse", usage: { input: 200 }, content: [{ type: "toolCall", id: String(count), name, arguments: args }] };
  } };
  const usage = { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 };
  const user = JSON.stringify({ existingMemory: [], otherFiles: [], newConversation: [{ user: evidence }] });
  const result = await reflect({ models, now: Date.now }, {}, { id: "test", prompt: { system: "", user } }, new AbortController().signal, usage);
  assert.equal(usage.input, 1000);
  assert.deepEqual(JSON.parse(result.rawOutput).edits.map((item: any) => item.path), [path]);
});
