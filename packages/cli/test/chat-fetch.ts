// This preload replaces the network only in scripted test children.
import assert from "node:assert/strict";
import { appendFileSync, existsSync, readFileSync } from "node:fs";
import { join } from "node:path";

if (process.argv[1]?.endsWith("/chat.ts")) {
  process.once("SIGUSR2", () => { throw new Error("synthetic terminal fault"); });
}

let requests = 0;
const usage = { prompt_tokens: 4, completion_tokens: 2, total_tokens: 6 };
const suggestionUsage = { prompt_tokens: 20, completion_tokens: 5, total_tokens: 25 };
const suggestionMarker = "You suggest the next message";

function suggestionMode() {
  try {
    return readFileSync(join(process.env.HOME!, "suggestion-mode"), "utf8").trim();
  } catch {
    return "default";
  }
}

globalThis.fetch = async (url, init) => {
  const request = new Request(url, init);
  const body = await request.json();
  const { model, messages, tools: declared, reasoning_effort, thinking } = body;
  assert.doesNotMatch(JSON.stringify(body), /sample-go|sample-ds/);
  const tools = (declared ?? []).map((tool: { function: { name: string } }) => tool.function.name);
  const session = request.headers.get("x-opencode-session");
  const openCode = model === "deepseek-v4.1-flash" || model === "grok-4.7";
  assert.equal(request.headers.get("authorization"), "Bearer " + (openCode ? "sample-go" : "sample-ds"));
  if (openCode) assert.ok(session);
  const prompt = String(messages.findLast((message: { role: string }) => message.role === "user")?.content);
  const suggestion = !tools.length && prompt.startsWith(suggestionMarker);
  const kind = tools.length ? "turn" : suggestion ? "suggestion" : "summary";
  appendFileSync(join(process.env.HOME!, "requests"), JSON.stringify({ model, messages, tools, session, kind, reasoning_effort, thinking }) + "\n");

  const last = messages.at(-1);
  const id = "scripted-" + ++requests;
  if (prompt === "PROVIDER ERROR") return new Response("sample-ds private provider response", { status: 503 });

  let closed = false;
  const stream = new ReadableStream({
    start(controller) {
      const replyUsage = suggestion ? suggestionUsage : usage;
      function enqueue(data: object | string) {
        if (closed) return;
        try {
          controller.enqueue(typeof data === "string" ? Buffer.from(data) : Buffer.from("data: " + JSON.stringify(data) + "\n\n"));
        } catch {
          closed = true;
        }
      }
      function chunk(delta: object, stop: string | null = null) {
        enqueue({ id, model, choices: [{ index: 0, delta, finish_reason: stop }], usage: stop ? replyUsage : undefined });
      }
      function finish(text?: string) {
        if (text !== undefined) chunk({ content: text }, "stop");
        enqueue("data: [DONE]\n\n");
        if (closed) return;
        try {
          controller.close();
        } catch {
          closed = true;
        }
      }
      function fail(reason: unknown) {
        if (closed) return;
        try {
          controller.error(reason);
        } catch {
          closed = true;
        }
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
          fail(request.signal.reason);
        }, { once: true });
      }
      if (suggestion) {
        const mode = suggestionMode();
        if (mode === "error") {
          fail(new Error("suggestion failed"));
        } else if (mode === "hang") {
          whenReleased("release-suggestion", "STALE_SUGGESTION");
        } else if (mode === "late") {
          const timer = setInterval(() => {
            if (!existsSync(join(process.env.HOME!, "release-suggestion"))) return;
            clearInterval(timer);
            finish("STALE_SUGGESTION");
          }, 20);
        } else if (mode === "tool") {
          tool("write", { path: "sample.txt", content: "SUGGESTION TOOL" });
        } else if (mode === "garbage") {
          finish("  \x1b[31mIgnored\x1b[0m\nsecond line  ");
        } else if (mode === "long") {
          finish("x".repeat(150));
        } else if (mode === "custom") {
          finish(readFileSync(join(process.env.HOME!, "suggestion-text"), "utf8"));
        } else {
          finish("Check the next detail");
        }
      } else if (!tools.length) {
        whenReleased("release-summary", "SUMMARY_MARKER");
      } else if (prompt === "THINK") {
        chunk({ reasoning_content: "Visible " });
        chunk({ reasoning_content: "stream" });
        whenReleased("release-thinking", "**Final only**");
      } else if (prompt === "RANGE" && last?.role !== "tool") {
        tool("read", { path: "notes.txt", offset: 2, limit: 12 });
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
          setTimeout(() => fail(request.signal.reason), 225);
        }, { once: true });
      } else if (last?.role === "tool") {
        const pair = messages.at(-2).tool_calls[0];
        assert.equal(last.tool_call_id, pair.id);
        if (prompt === "READ twice") {
          if (pair.function.arguments.includes("sample.txt")) tool("read", { path: "second.txt" });
          else finish("Both files read");
        } else if (prompt === "READ next") finish("Read result: " + last.content);
        else if (prompt === "READ FILE") finish("Read: " + last.content);
        else if (prompt === "MCP") finish("MCP_DONE " + last.content);
        else if (prompt.startsWith("WORKER WRITE")) finish("Worker report");
        else if (prompt === "DELEGATE WRITE") finish("Delegated " + last.content);
        else if (prompt === "DOUBLE WRITE") {
          const results = messages.filter((message: { role: string }) => message.role === "toolResult").length;
          if (results <= 1) tool("write", { path: "sample.txt", content: "written by chat\n" });
          else finish("Double finished");
        }
        else if (prompt === "STALE WRITE") { assert.match(last.content, /Denied/); finish("Write was refused"); }
        else if (prompt === "FAIL READ") { assert.match(last.content, /does not exist/); finish("Read failed"); }
        else if (prompt === "EDIT CHECK") {
          if (pair.function.name === "edit") tool("bash", { command: "node check.mjs" });
          else finish("Edited and checked: " + last.content);
        } else finish("Tool finished");
      } else if (prompt === "MCP") {
        tool("mcp__demo__lookup", { parcel: "P7" });
      } else if (prompt === "MCP WAIT") {
        tool("mcp__demo__wait", {});
      } else if (prompt === "LONG BASH") {
        tool("bash", { command: "sh -c 'echo $$ > bash.pid; exec sleep 30'" });
      } else if (prompt === "READ next" || prompt === "READ twice" || prompt === "READ FILE") {
        tool("read", { path: "sample.txt" });
      } else if (prompt === "FAIL READ") {
        tool("read", { path: "missing.txt" });
      } else if (prompt === "STALE WRITE" || prompt === "SEED WRITE") {
        tool("write", { path: "sample.txt", content: prompt === "SEED WRITE" ? "seeded" : "must-not-write" });
      } else if (prompt === "WRITE FILE") {
        tool("write", { path: "sample.txt", content: "written by chat\n" });
      } else if (prompt === "DOUBLE WRITE") {
        tool("write", { path: "sample.txt", content: "written by chat\n" });
      } else if (prompt === "WRITE OUTSIDE") {
        tool("write", { path: "../outside.txt", content: "escaped\n" });
      } else if (prompt === "BASH WRITE") {
        tool("bash", { command: "echo bash-written > bash.txt" });
      } else if (prompt === "BASH OUTSIDE") {
        tool("bash", { command: "echo escaped > ../outside.txt && echo escaped-done" });
      } else if (prompt === "BASH RM") {
        tool("bash", { command: "rm -f sample.txt" });
      } else if (prompt === "HOST CHECK") {
        tool("bash", { command: "test -e /etc/passwd && test -d /proc/self && test -d /root && test -d /tmp && test -c /dev/null && echo host-ok" });
      } else if (prompt.startsWith("WORKER WRITE")) {
        tool("write", { path: "worker.txt", content: "worker-written\n" });
      } else if (prompt === "DELEGATE WRITE") {
        tool("delegate", { goal: "WORKER WRITE",
          expect: [{ path: "worker.txt", content: "worker-written\n" }] });
      } else if (prompt === "EDIT CHECK") {
        tool("edit", { path: "sample.txt", edits: [{ oldText: "blue", newText: "green" }] });
      } else if (prompt === "BAD BASH") {
        tool("bash", { command: "exit 7" });
      } else if (prompt === "DENIED BASH") {
        tool("bash", { command: "echo forbidden" });
      } else {
        finish("ACK " + prompt.split(" ", 1)[0]);
      }
    },
    cancel() {
      closed = true;
    },
  });
  return new Response(stream, { headers: { "Content-Type": "text/event-stream" } });
};
