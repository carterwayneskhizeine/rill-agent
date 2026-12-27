// This preload replaces the network only in scripted test children.
import assert from "node:assert/strict";
import { appendFileSync, existsSync } from "node:fs";
import { join } from "node:path";

let requests = 0;
const usage = { prompt_tokens: 4, completion_tokens: 2, total_tokens: 6 };

globalThis.fetch = async (url, init) => {
  const request = new Request(url, init);
  const { model, messages, tools: declared } = await request.json();
  const tools = (declared ?? []).map((tool: { function: { name: string } }) => tool.function.name);
  const session = request.headers.get("x-opencode-session");
  assert.equal(request.headers.get("authorization"), "Bearer " + (model === "deepseek-v4.1-flash" ? "sample-go" : "sample-ds"));
  if (model === "deepseek-v4.1-flash") assert.ok(session);
  appendFileSync(join(process.env.HOME!, "requests"), JSON.stringify({ model, messages, tools, session }) + "\n");

  const prompt = String(messages.findLast((message: { role: string }) => message.role === "user")?.content);
  const last = messages.at(-1);
  const id = "scripted-" + ++requests;
  if (prompt === "PROVIDER ERROR") return new Response("sample-ds private provider response", { status: 503 });

  const stream = new ReadableStream({
    start(controller) {
      function chunk(delta: object, stop: string | null = null) {
        const data = { id, model, choices: [{ index: 0, delta, finish_reason: stop }], usage: stop ? usage : undefined };
        controller.enqueue(Buffer.from("data: " + JSON.stringify(data) + "\n\n"));
      }
      function finish(text?: string) {
        if (text !== undefined) chunk({ content: text }, "stop");
        controller.enqueue(Buffer.from("data: [DONE]\n\n"));
        controller.close();
      }
      function tool(name: string, args: object, stop: string | null = "tool_calls") {
        chunk({ role: "assistant", tool_calls: [{ index: 0, type: "function", id,
          function: { name, arguments: JSON.stringify(args) } }] }, stop);
        if (stop) finish();
      }
      function whenReleased(name: string, text: string) {
        const timer = setInterval(() => {
          if (!existsSync(join(process.env.HOME!, name))) return;
          clearInterval(timer);
          finish(text);
        }, 20);
        request.signal.addEventListener("abort", () => {
          clearInterval(timer);
          controller.error(request.signal.reason);
        }, { once: true });
      }
      if (!tools.length) {
        whenReleased("release-summary", "SUMMARY_MARKER");
      } else if (prompt.startsWith("FIRST")) {
        chunk({ content: "## Stream head 中文\n\n" });
        whenReleased("release-first", "**REPLY-ONE**\n\n```ts\nconst 结果 = 7;\n```");
      } else if (prompt === "RECALL") {
        finish(messages.some((message: { role: string; content: string }) =>
          message.role === "user" && String(message.content).startsWith("FIRST")) ? "Recall matched" : "No earlier answer");
      } else if (prompt.startsWith("CANCEL") || prompt === "FATAL EXIT") {
        chunk({ content: "Waiting in " + prompt });
        tool("echo", { value: "never run" }, null);
        request.signal.addEventListener("abort", () => {
          setTimeout(() => controller.error(request.signal.reason), 225);
        }, { once: true });
        if (prompt === "FATAL EXIT") setTimeout(() => { throw new Error("synthetic terminal fault"); }, 150);
      } else if (last?.role === "tool") {
        const pair = messages.at(-2).tool_calls[0];
        assert.equal(last.tool_call_id, pair.id);
        if (prompt === "READ next") finish("Read result: " + last.content);
        else if (prompt === "STALE WRITE") { assert.match(last.content, /Denied/); finish("Write was refused"); }
        else if (prompt === "FAIL READ") { assert.match(last.content, /does not exist/); finish("Read failed"); }
        else finish("Tool finished");
      } else if (prompt === "READ next") {
        tool("read", { path: "sample.txt" });
      } else if (prompt === "FAIL READ") {
        tool("read", { path: "missing.txt" });
      } else if (prompt === "STALE WRITE" || prompt === "SEED WRITE") {
        tool("write", { path: "sample.txt", content: prompt === "SEED WRITE" ? "seeded" : "must-not-write" });
      } else {
        finish("ACK " + prompt.split(" ", 1)[0]);
      }
    },
  });
  return new Response(stream, { headers: { "Content-Type": "text/event-stream" } });
};
