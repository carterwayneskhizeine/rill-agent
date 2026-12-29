// Loaded only in the test child. Exercise the real provider SDK without network access.
import { appendFileSync } from "node:fs";

let requests = 0;
const path = "sample.txt";
const write = { name: "write", args: { path, content: "blue" }, result: /Successfully wrote/ };
const scripts: Record<string, { name: string; args: object; result: RegExp }[][]> = {
  history: [
    [{ name: "history", args: { keyword: "OLDER_RECORD" }, result: /offset 0/ }],
    [{ name: "history", args: { id: process.env.ENTRY }, result: /OLDER_RECORD/ }],
  ],
  badHistory: [[{ name: "history", args: { id: process.env.ENTRY }, result: /Invalid/ }]],
  savedWrite: [[write]],
  errorAfterWrite: [[write]],
  interruptAfterWrite: [[write]],
  staleWrite: [[{ ...write, result: /Denied\. Tool not enabled for this turn/ }]],
  largeRead: [[{ name: "read", args: { path }, result: /^WORK_RESULT/ }]],
  workspace: [
    [write],
    [{ name: "read", args: { path }, result: /^blue$/ }],
    [{ name: "edit", args: { path, edits: [{ oldText: "blue", newText: "green" }] }, result: /Successfully replaced/ }],
    [{ name: "read", args: { path }, result: /^green$/ }],
    [{ name: "bash", args: { command: "grep -x green sample.txt" }, result: /^green\s*$/ }],
  ],
  invalidTimeout: [[
    { ...write, result: /Invalid/ },
    { name: "bash", args: { command: "echo ok", timeout: 61 }, result: /Invalid/ },
  ]],
  invalidEdit: [[
    { ...write, result: /Invalid/ },
    { name: "edit", args: { path, edits: [{ oldText: "", newText: "x" }] }, result: /Invalid/ },
  ]],
  invalidRange: [[
    { ...write, result: /Invalid/ },
    { name: "read", args: { path, offset: 1.5 }, result: /Invalid/ },
  ]],
  unauthorized: [[
    { name: "bash", args: { command: "echo ok; echo more" }, result: /Denied/ },
    { ...write, result: /An earlier tool in this batch failed/ },
  ]],
  partialWrite: [[write]],
  denied: [[{ ...write, result: /Denied/ }]],
  traversal: [[{ ...write, args: { ...write.args, path: "../escape" }, result: /Denied/ }]],
  malformed: [[
    { ...write, result: /Invalid/ },
    { name: "read", args: { path, offset: "2" }, result: /Invalid/ },
  ]],
  failed: [[
    { name: "bash", args: { command: "exit 7" }, result: /exited with code 7/ },
    { ...write, result: /An earlier tool in this batch failed/ },
  ]],
};
globalThis.fetch = async (url, init) => {
  const request = new Request(url, init);
  const body = await request.json();
  if (process.env.CAPTURE) {
    appendFileSync(process.env.CAPTURE, JSON.stringify({
      messages: body.messages, maxTokens: body.max_tokens ?? body.max_completion_tokens,
      declarations: body.tools, tools: (body.tools ?? []).map((t: { function: { name: string } }) => t.function.name),
      session: request.headers.get("x-opencode-session"),
    }) + "\n");
  }
  if (process.env.SCENARIO === "workspace") {
    for (const { function: tool } of body.tools) {
      // Pi strict sampling can turn omitted numbers into required nulls.
      if (tool.name !== "read" && tool.name !== "bash") continue;
      const expected = tool.name === "read" ? "path" : "command";
      const required = tool.parameters.required;
      if (required.length !== 1 || required[0] !== expected) throw new Error("Optional tool fields became required");
    }
  }
  const openCode = body.model === "deepseek-v4.1-flash";
  const key = openCode ? "second-key" : "first-key";
  if (request.headers.get("authorization") !== "Bearer " + key ||
      (openCode && !request.headers.get("x-opencode-session")) ||
       (process.env.SCENARIO === "echo" && (body.messages[0].role !== "system" ||
         !body.messages[0].content.endsWith("Additional instructions:\nsynthetic rules"))) ||
       (!process.env.CAPTURE &&
        body.messages.find((message: { role: string }) => message.role === "user")?.content !== "private prompt")) {
    throw new Error("Unexpected request");
  }
  if (process.env.SCENARIO === "error") {
    return new Response("first-key private prompt", { status: 401 });
  }
  const scenario = process.env.SCENARIO;
  const summary = !body.tools?.length;
  if (summary && scenario === "summaryCancel") {
    setImmediate(() => process.kill(process.pid, "SIGINT"));
    return new Promise((_, reject) => {
      const timeout = setTimeout(() => reject(new Error("No cancellation")), 5000);
      request.signal.addEventListener("abort", () => {
        clearTimeout(timeout);
        reject(request.signal.reason);
      });
    });
  }
  if ((summary && scenario === "summaryError") || (!summary && scenario === "afterSummaryError")) {
    return new Response("first-key private prompt", { status: 401 });
  }
  const script = scripts[scenario ?? ""];
  if (!summary) requests++;
  if (scenario === "errorAfterWrite" && requests > 1) {
    return new Response("first-key private prompt", { status: 503 });
  }
  if (!summary && script && requests > 1) {
    const batch = script[requests - 2];
    const calls = body.messages.at(-1 - batch.length).tool_calls;
    for (const [index, expected] of batch.entries()) {
      const result = body.messages.at(index - batch.length);
      if (result.role !== "tool" || result.tool_call_id !== calls[index].id ||
          calls[index].function.name !== expected.name || /Received arguments:/.test(result.content) ||
          !expected.result.test(result.content)) {
        throw new Error("Mismatched workspace result");
      }
    }
  } else if (!summary && requests > 1) {
    const result = body.messages.at(-1);
    const call = body.messages.at(-2).tool_calls[0];
    if (result.role !== "tool" || result.tool_call_id !== call.id ||
        call.id !== "id-" + (requests - 1) || result.content !== "value-" + (requests - 1)) {
      throw new Error("Unpaired result");
    }
  }
  const stream = new ReadableStream({
    start(controller) {
      function send(content: string, finish: boolean) {
        const data = {
          id: "response", model: body.model,
          choices: [{ index: 0, delta: { content }, finish_reason: finish ? (summary && scenario === "summaryLength" ? "length" : "stop") : null }],
          usage: finish ? { prompt_tokens: 4, completion_tokens: 2, total_tokens: 6 } : undefined,
        };
        controller.enqueue(Buffer.from("data: " + JSON.stringify(data) + "\n\n"));
      }
      if (summary) {
        const checkpoint = scenario === "summaryLong" ? "s".repeat(9000) :
          scenario === "summaryFull" ? "s".repeat(1600) : "HISTORICAL_RULES and verified blue";
        send(checkpoint, true);
        controller.enqueue(Buffer.from("data: [DONE]\n\n"));
        controller.close();
        return;
      }
      const batch = script?.[requests - 1];
      if (batch || (scenario && ["echo", "repeat", "truncated", "invalid", "limit", "interrupt"].includes(scenario)
          && (requests === 1 || scenario === "repeat" || scenario === "limit"))) {
        if (body.tools[0].function.name !== "echo") throw new Error("Missing echo");
        if (scenario === "denied" && body.tools.length !== 2) throw new Error("Unexpected write access");
        const value = "value-" + (scenario === "repeat" ? 1 : requests);
        const args = scenario === "invalid" ? '{"value":"partial"' : JSON.stringify({ value });
        const call = { index: 0, type: "function", id: "id-" + requests,
          function: { name: "echo", arguments: args } };
        const tool_calls = batch?.map(({ name, args }, index) => ({
          index, type: "function", id: "call-" + requests + "-" + index,
          function: { name, arguments: JSON.stringify(args) },
        })) ?? [call];
        const data = { id: "response", model: body.model, choices: [{
          index: 0, delta: { role: "assistant", tool_calls },
          finish_reason: scenario === "truncated" || scenario === "partialWrite" ? "length" : scenario === "interrupt" ? null : "tool_calls",
        }], usage: { prompt_tokens: 4, completion_tokens: 2, total_tokens: 6 } };
        controller.enqueue(Buffer.from("data: " + JSON.stringify(data) + "\n\ndata: [DONE]\n\n"));
        controller.close();
        return;
      }
      if (scenario === "cancel") {
        // A complete-looking argument fragment must wait for the terminal event.
        const call = { index: 0, type: "function", id: "cancelled",
          function: { name: "echo", arguments: '{"value":"cancelled"}' } };
        const chunk = { id: "response", model: body.model,
          choices: [{ index: 0, delta: { content: "first", tool_calls: [call] }, finish_reason: null }] };
        controller.enqueue(Buffer.from("data: " + JSON.stringify(chunk) + "\n\n"));
        const timeout = setTimeout(() => controller.error(new Error("No cancellation")), 5000);
        request.signal.addEventListener("abort", () => {
          clearTimeout(timeout);
          controller.error(request.signal.reason);
        });
        return;
      }
      send("first", false);
      if (scenario !== "interruptAfterWrite") send(" second", true);
      controller.enqueue(Buffer.from("data: [DONE]\n\n"));
      controller.close();
    },
  });
  return new Response(stream, { headers: { "Content-Type": "text/event-stream" } });
};
