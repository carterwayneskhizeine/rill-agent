// A scripted model provider for the task tests: it answers like an
// OpenAI-compatible chat endpoint and issues the tool calls of a scenario,
// so no real model and no private data is involved.
//
// - TASK_SCENARIO names the scenario. A scenario is a list of batches of tool
//   calls: the first model request gets the first batch, the next the next,
//   and a request past the last batch gets a final text.
// - TASK_REQUESTS, when set, receives one line per model request.
// - TASK_PROMPTS, when set, receives the last user message of each request,
//   one JSON string per line.
// - TASK_HOLD, when set, holds each request until the file it names exists.
import { appendFileSync, existsSync } from "node:fs";

const scripts: Record<string, { name: string; args: object }[][]> = {
  writeOnce: [[{ name: "write", args: { path: "out.txt", content: "task content" } }]],
  // The model reads the target before it exists, sees the error, then writes.
  writeAfterFailedRead: [[{ name: "read", args: { path: "out.txt" } }],
    [{ name: "write", args: { path: "out.txt", content: "task content" } }]],
  mcpWait: [[{ name: "mcp__demo__wait", args: {} }]],
  // The first write is refused by the path check, so the call after it in
  // the same batch never runs.
  deniedBatch: [[{ name: "write", args: { path: "../evil.txt", content: "x" } },
    { name: "mcp__demo__wait", args: {} }]],
};

export function scriptedProvider(): typeof fetch {
  let requests = 0;
  return async (url, init) => {
    const request = new Request(url, init);
    const body = await request.json();
    const user = body.messages.findLast((message: { role: string }) => message.role === "user")?.content ?? "";
    const background = process.env.TASK_SCENARIO === "background";
    const worker = background && user.includes("You are working in a separate Rill conversation.");
    const worked = body.messages.at(-1)?.role === "tool";
    const path = process.env.TASK_REQUESTS;
    if (path) {
      appendFileSync(path, JSON.stringify(background ? { user, worker, details: body.messages,
        tools: body.tools?.map((tool: { function: { name: string } }) => tool.function.name) } :
        { model: body.model, tools: body.tools?.length ?? 0 }) + "\n");
    }
    if (process.env.TASK_PROMPTS) {
      const last = body.messages.filter((message: { role: string }) => message.role === "user").at(-1);
      appendFileSync(process.env.TASK_PROMPTS, JSON.stringify(last?.content ?? null) + "\n");
    }
    const hold = background
      ? worker && user.startsWith("Plan tests") ? process.env.TASK_HOLD_MAIN
        : worker && user.startsWith("Make a report") && !worked ? process.env.TASK_HOLD :
        (user.includes("hold main") && (worked || !user.startsWith("Delegate"))) ? process.env.TASK_HOLD_MAIN : undefined
      : process.env.TASK_HOLD;
    if (hold) {
      // The held request must still respect cancellation: resolve when the
      // release file appears or the request is aborted, whichever comes first.
      await new Promise<void>((resolve, reject) => {
        const timer = setInterval(() => {
          if (existsSync(hold)) { cleanup(); resolve(); }
        }, 25);
        const onAbort = () => { cleanup(); reject(request.signal.reason); };
        function cleanup() {
          clearInterval(timer);
          request.signal.removeEventListener("abort", onAbort);
        }
        if (request.signal.aborted) { cleanup(); reject(request.signal.reason); return; }
        request.signal.addEventListener("abort", onAbort);
      });
    }
    const script = scripts[process.env.TASK_SCENARIO ?? ""];
    const summary = !body.tools?.length;
    if (!summary) requests++;
    // Assert the paired results of earlier batches, as model-fetch does.
    if (!summary && script && requests > 1) {
      const batch = script[requests - 2];
      if (batch) {
        const calls = body.messages.at(-1 - batch.length).tool_calls;
        for (const [index, expected] of batch.entries()) {
          const result = body.messages.at(index - batch.length);
          if (result.role !== "tool" || result.tool_call_id !== calls[index].id ||
              calls[index].function.name !== expected.name) {
            throw new Error("Mismatched task tool result");
          }
        }
      }
    }
    const stream = new ReadableStream({
      start(controller) {
        function done() {
          controller.enqueue(Buffer.from("data: [DONE]\n\n"));
          controller.close();
        }
        function send(content: string, finish: string) {
          const data = {
            id: "response", model: body.model,
            choices: [{ index: 0, delta: { content }, finish_reason: finish }],
            usage: finish === "stop" ? { prompt_tokens: 4, completion_tokens: 2, total_tokens: 6 } : undefined,
          };
          controller.enqueue(Buffer.from("data: " + JSON.stringify(data) + "\n\n"));
        }
        if (summary) {
          send("summary text", "stop");
          done();
          return;
        }
        const batch = background && !worked && !summary
          ? user === "Lookup group" ? [{ name: "task_status", args: { workline: "Project" } }]
            : user === "Delegate two" ? [
            { name: "delegate", args: { goal: "Make a report in out.txt", workline: "Project",
              expect: [{ path: "out.txt", content: "task content" }] } },
            { name: "delegate", args: { goal: "Plan tests", workline: "Project", readOnly: true } },
          ] : worker && user.startsWith("Plan tests") ? undefined
            : user.startsWith("Delegate") ? [{
            name: "delegate", args: user.includes("escape") ? { goal: "Try to read outside" } :
              user.includes("write without permission") ? { goal: "Try to write" } :
              { goal: "Make a report about synthetic files.", expect: [{ path: "out.txt", content: "task content" }] },
          }] : worker && user.startsWith("Try to read") ? [{ name: "read", args: { path: "../private.txt" } }]
            : worker ? [{ name: "write", args: { path: "out.txt", content: "task content" } }] : undefined
          : script?.[requests - 1];
        if (batch) {
          const tool_calls = batch.map(({ name, args }, index) => ({
            index, type: "function", id: "call-" + requests + "-" + index,
            function: { name, arguments: JSON.stringify(args) },
          }));
          const data = { id: "response", model: body.model, choices: [{
            index: 0, delta: { role: "assistant", tool_calls }, finish_reason: "tool_calls",
          }], usage: { prompt_tokens: 4, completion_tokens: 2, total_tokens: 6 } };
          controller.enqueue(Buffer.from("data: " + JSON.stringify(data) + "\n\ndata: [DONE]\n\n"));
          controller.close();
          return;
        }
        send(background ? worker
          ? user.startsWith("Plan tests") ? "Plan for testing." : user.startsWith("Try") ? "The restricted tool did not provide access." : "Worker report about synthetic files."
          : user.startsWith("Delegate") ? "Background assignment accepted." : "Main conversation answer."
          : "Done. The file was written.", "stop");
        done();
      },
    });
    return new Response(stream, { headers: { "Content-Type": "text/event-stream" } });
  };
}
