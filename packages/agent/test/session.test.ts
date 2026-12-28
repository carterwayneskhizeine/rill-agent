import assert from "node:assert/strict";
import { test } from "node:test";
import { BACKGROUND_CONTEXT as ctx } from "@earendil-works/chord/context";
import { MemoryStorage } from "@earendil-works/pi-durable";
import { openConversations } from "../src/conversation.ts";

test("main is stable, workspace defaults are independent, and /new gets a fresh conversation", async () => {
  const runtime = await openConversations(new MemoryStorage());
  try {
    const primary = await runtime.open({ cwd: "/project/one", workspace: "/project/one" }, false);
    const next = await runtime.open({ cwd: "/project/two", workspace: "/project/two" }, false);
    const fresh = await runtime.open({ cwd: "/project/one", workspace: "/project/one" }, true);
    assert.equal(primary.id, (await runtime.harness.root(ctx)).id);
    assert.equal(next.id, (await runtime.open({ cwd: "/project/two", workspace: "/project/two" }, false)).id);
    assert.equal(new Set([primary.id, next.id, fresh.id]).size, 3);
    assert.equal((await runtime.view(fresh)).messages.length, 0);
    await assert.rejects(runtime.find(String(primary.id), { cwd: "/project/two", workspace: "/project/two" }), /Unknown conversation/);
    await assert.rejects(runtime.find("11111111-1111-1111-1111-111111111111", {}), /archived/);
  } finally { await runtime.harness.close(ctx); }
});
