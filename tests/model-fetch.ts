// Loaded only in the test child. Exercise the real provider SDK without network access.
globalThis.fetch = async (url, init) => {
  const request = new Request(url, init);
  const body = await request.json();
  const openCode = body.model === "deepseek-v4.1-flash";
  const key = openCode ? "second-key" : "first-key";
  if (request.headers.get("authorization") !== "Bearer " + key ||
      (openCode && !request.headers.get("x-opencode-session")) ||
      body.messages.length !== 1 || body.messages[0].content !== "private prompt") {
    throw new Error("Unexpected request");
  }
  if (process.env.SCENARIO === "error") {
    return new Response("first-key private prompt", { status: 401 });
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
      send("first", false);
      if (process.env.SCENARIO === "cancel") {
        const timeout = setTimeout(() => controller.error(new Error("No cancellation")), 5000);
        request.signal.addEventListener("abort", () => {
          clearTimeout(timeout);
          controller.error(request.signal.reason);
        });
        return;
      }
      send(" second", true);
      controller.enqueue(Buffer.from("data: [DONE]\n\n"));
      controller.close();
    },
  });
  return new Response(stream, { headers: { "Content-Type": "text/event-stream" } });
};
