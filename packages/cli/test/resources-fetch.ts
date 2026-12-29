// Loaded only in resource test children. Records requests and replaces the network.
import { appendFileSync } from "node:fs";
import { join } from "node:path";

let requests = 0;
const usage = { prompt_tokens: 4, completion_tokens: 2, total_tokens: 6 };
const suggestionMarker = "You suggest the next message";

function writeRequest(body: any, declared: any[], kind: string) {
  appendFileSync(join(process.env.HOME!, "resource-requests"), JSON.stringify({
    kind,
    model: body.model,
    system: body.messages?.find((message: { role: string }) => message.role === "system")?.content ?? "",
    messages: body.messages ?? [],
    tools: (declared ?? []).map((tool: { function: { name: string; parameters: unknown } }) => ({
      name: tool.function.name, parameters: tool.function.parameters,
    })),
  }) + "\n");
}

function toolCallsIn(messages: any[]) {
  return messages.flatMap((message: { role: string; tool_calls?: { function: { name: string; arguments: string } }[] }) =>
    message.role === "assistant" ? message.tool_calls ?? [] : []);
}

globalThis.fetch = async (url, init) => {
  const request = new Request(url, init);
  const body = await request.json();
  const declared = body.tools ?? [];
  const tools = declared.map((tool: { function: { name: string } }) => tool.function.name);
  const prompt = String(body.messages.findLast((message: { role: string }) => message.role === "user")?.content ?? "");
  const suggestion = !tools.length && prompt.startsWith(suggestionMarker);
  const kind = tools.length ? "turn" : suggestion ? "suggestion" : "summary";
  writeRequest(body, declared, kind);

  const last = body.messages.at(-1);
  const id = "resource-" + ++requests;
  const stream = new ReadableStream({
    start(controller) {
      let closed = false;
      function enqueue(data: object | string) {
        if (closed) return;
        try {
          controller.enqueue(typeof data === "string" ? Buffer.from(data) : Buffer.from("data: " + JSON.stringify(data) + "\n\n"));
        } catch {
          closed = true;
        }
      }
      function chunk(delta: object, stop: string | null = null) {
        enqueue({ id, model: body.model, choices: [{ index: 0, delta, finish_reason: stop }], usage: stop ? usage : undefined });
      }
      function finish(text?: string) {
        if (text !== undefined) chunk({ content: text }, "stop");
        enqueue("data: [DONE]\n\n");
        if (closed) return;
        try { controller.close(); } catch { closed = true; }
      }
      function fail(reason: unknown) {
        if (closed) return;
        try { controller.error(reason); } catch { closed = true; }
      }
      function tool(name: string, args: object, stop = "tool_calls") {
        chunk({ role: "assistant", tool_calls: [{ index: 0, type: "function", id,
          function: { name, arguments: JSON.stringify(args) } }] }, stop);
        finish();
      }
      function hang(text: string) {
        chunk({ content: text });
        const timeout = setTimeout(() => fail(new Error("No cancellation")), 5000);
        request.signal.addEventListener("abort", () => {
          clearTimeout(timeout);
          fail(request.signal.reason);
        }, { once: true });
      }
      if (suggestion) {
        finish("NEXT_STEP");
        return;
      }
      if (!tools.length) {
        finish("SUMMARY_MARKER");
        return;
      }
      const calls = toolCallsIn(body.messages);
      if (prompt === "TRUNCATED WRITE") {
        tool("write", { path: "out.txt", content: "must not write\n" }, "length");
        return;
      }
      if (prompt.startsWith("MCP")) {
        if (last?.role !== "user") finish("MCP_DONE");
        else if (prompt === "MCP WAIT") tool("mcp__demo__wait", {});
        else if (prompt === "MCP PRIVATE") tool("mcp__demo__private", { parcel: "P7" });
        else if (prompt === "MCP INVALID") tool("mcp__demo__lookup", { parcel: 7 });
        else tool("mcp__demo__lookup", { parcel: prompt === "MCP HUGE" ? "x".repeat(17000) : "P7" });
        return;
      }
      if (prompt.startsWith("AUTO")) {
        if (last?.role === "user") tool("skill", { name: "alpha" });
        else finish("AUTO_DONE " + (String(last?.content).includes("BODY_ALPHA") ? "HAS_BODY" : "NO_BODY"));
        return;
      }
      if (prompt.startsWith("RESOURCE")) {
        if (last?.role === "user") tool("skill", { name: "alpha" });
        else if (calls.length === 1) tool("skill", { name: "alpha", resource: "references/note.md" });
        else finish("RESOURCE_DONE " + (String(last?.content).includes("NOTE_ALPHA") ? "HAS_NOTE" : "NO_NOTE"));
        return;
      }
      if (prompt.startsWith("ESCAPE")) {
        if (last?.role === "user") tool("skill", { name: "alpha" });
        else if (calls.length === 1) tool("skill", { name: "alpha", resource: "../secret.txt" });
        else finish("ESCAPE_DONE " + String(last?.content).slice(0, 120));
        return;
      }
      if (prompt.startsWith("WRITE")) {
        if (last?.role === "user") tool("write", { path: "out.txt", content: "model-write\n" });
        else finish("WRITE_DONE " + String(last?.content));
        return;
      }
      if (prompt.startsWith("BASH")) {
        if (last?.role === "user") tool("bash", { command: "echo pwned" });
        else finish("BASH_DONE " + String(last?.content));
        return;
      }
      if (prompt.startsWith("CANCEL")) {
        hang("CANCELLED_PARTIAL");
        return;
      }
      if (prompt.startsWith("FILL")) {
        finish("ACK_FILL");
        return;
      }
      finish("ACK " + (prompt.length > 80 ? prompt.slice(0, 80) : prompt));
    },
  });
  return new Response(stream, { status: 200, headers: { "content-type": "text/event-stream" } });
};
