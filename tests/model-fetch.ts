// Loaded only in the test child. Exercise the real provider SDK without network access.
let requests = 0;
globalThis.fetch = async (url, init) => {
  const request = new Request(url, init);
  const body = await request.json();
  const openCode = body.model === "deepseek-v4.1-flash";
  const key = openCode ? "second-key" : "first-key";
  if (request.headers.get("authorization") !== "Bearer " + key ||
      (openCode && !request.headers.get("x-opencode-session")) ||
       body.messages[0].content !== "private prompt") {
    throw new Error("Unexpected request");
  }
  if (process.env.SCENARIO === "error") {
    return new Response("first-key private prompt", { status: 401 });
  }
  const scenario = process.env.SCENARIO;
  requests++;
  if (requests > 1) {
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
          choices: [{ index: 0, delta: { content }, finish_reason: finish ? "stop" : null }],
          usage: finish ? { prompt_tokens: 4, completion_tokens: 2, total_tokens: 6 } : undefined,
        };
        controller.enqueue(Buffer.from("data: " + JSON.stringify(data) + "\n\n"));
      }
      if (scenario && ["echo", "repeat", "truncated", "invalid", "limit", "interrupt"].includes(scenario)
          && (requests === 1 || scenario === "repeat" || scenario === "limit")) {
        if (body.tools[0].function.name !== "echo") throw new Error("Missing echo");
        const value = "value-" + (scenario === "repeat" ? 1 : requests);
        const args = scenario === "invalid" ? '{"value":"partial"' : JSON.stringify({ value });
        const call = { index: 0, type: "function", id: "id-" + requests,
          function: { name: "echo", arguments: args } };
        const data = { id: "response", model: body.model, choices: [{
          index: 0, delta: { role: "assistant", tool_calls: [call] },
          finish_reason: scenario === "truncated" ? "length" : scenario === "interrupt" ? null : "tool_calls",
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
      send(" second", true);
      controller.enqueue(Buffer.from("data: [DONE]\n\n"));
      controller.close();
    },
  });
  return new Response(stream, { headers: { "Content-Type": "text/event-stream" } });
};
