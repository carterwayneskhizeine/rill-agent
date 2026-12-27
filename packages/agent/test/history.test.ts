import assert from "node:assert/strict";
import test from "node:test";
import type { SessionMessageEntry } from "@earendil-works/pi-coding-agent";
import { historyTool } from "../src/history.ts";

function user(id: string, content: string): SessionMessageEntry {
  return { type: "message", id, parentId: null, timestamp: "", message: { role: "user", content, timestamp: 0 } };
}

test("history reads bounded pages and never searches tool output or filesystem paths", async () => {
  const entries = Array.from({ length: 510 }, (_, i) => user(i.toString(16).padStart(8, "0"), "same"));
  entries.unshift(user("cccccccc", "outside"));
  entries.push(user("aaaaaaaa", "a".repeat(768) + "second page" + "b".repeat(65536) + "outside"));
  entries.push({ ...user("bbbbbbbb", ""), message: {
    role: "toolResult", toolName: "skill", toolCallId: "1", isError: false, timestamp: 0,
    content: [{ type: "text", text: "outside" }],
  } });
  const tool = historyTool(entries);
  const query = async (args: Parameters<typeof tool.execute>[1]) =>
    JSON.stringify((await tool.execute("test", args)).content);
  assert.match(await query({ keyword: "outside" }), /No matches/);
  assert.equal((await query({ keyword: "same" })).match(/offset 0/g)?.length, 5);
  assert.doesNotMatch(await query({ id: "aaaaaaaa" }), /second page/);
  assert.match(await query({ id: "aaaaaaaa", offset: 768 }), /second page/);
  await assert.rejects(query({ keyword: "more" }), /limit/);
  for (const id of ["bbbbbbbb", "cccccccc", "../AGENTS.md"]) {
    await assert.rejects(historyTool(entries).execute("test", { id }), /Invalid history/);
  }
});
