// Scripted OpenAI-compatible provider for the experiment. It answers with
// the tool-call batches listed in EXPERIMENT_SCENARIO_FILE and records each
// request in EXPERIMENT_PROVIDER_LOG. No live model or private data is used.
//
// Scenario file (JSON):
//   batches: [{ name, args }][]      one batch of tool calls per model request
//   final: string                    text returned after the batches
//   hold: number[]                   request numbers held until holdRelease exists
//   holdRelease: string              file whose appearance releases a held request
//   holdMarker: string               file written when a held request is waiting
//
// A request that supplies no tools is a summary request and is answered
// without advancing the scripted request count.
import { appendFileSync, existsSync, readFileSync, writeFileSync } from "node:fs";

interface Batch { name: string; args: Record<string, unknown> }
interface Scenario {
  batches?: Batch[][];
  final?: string;
  hold?: number[];
  holdRelease?: string;
  holdMarker?: string;
}

function scenario(): Scenario {
  const file = process.env.EXPERIMENT_SCENARIO_FILE;
  if (!file || !existsSync(file)) return {};
  return JSON.parse(readFileSync(file, "utf8")) as Scenario;
}

export function scriptedProvider(): typeof fetch {
  let requests = 0;
  return async (url, init) => {
    const request = new Request(url, init);
    const body = await request.json() as {
      model: string;
      tools?: unknown[];
      messages: { role: string; content?: unknown; tool_calls?: unknown[] }[];
    };
    const script = scenario();
    const summary = !body.tools?.length;
    const index = summary ? requests : ++requests;
    const lastUser = body.messages.filter(message => message.role === "user").at(-1);
    const logFile = process.env.EXPERIMENT_PROVIDER_LOG;
    if (logFile) {
      appendFileSync(logFile, JSON.stringify({
        request: index, summary, model: body.model, tools: body.tools?.length ?? 0,
        lastUser: lastUser?.content ?? null,
      }) + "\n");
    }
    if (!summary && script.hold?.includes(index)) {
      if (script.holdMarker) writeFileSync(script.holdMarker, String(index));
      await new Promise<void>((resolve, reject) => {
        const target = script.holdRelease;
        const timer = setInterval(() => {
          if (target && existsSync(target)) { cleanup(); resolve(); }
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
    if (summary) {
      return stream(script.final ?? "summary text", body.model, "stop", true);
    }
    const batch = script.batches?.[index - 1];
    if (batch) {
      const toolCalls = batch.map(({ name, args }, callIndex) => ({
        index: callIndex, type: "function", id: `call-${index}-${callIndex}`,
        function: { name, arguments: JSON.stringify(args) },
      }));
      const data = {
        id: "response", model: body.model,
        choices: [{ index: 0, delta: { role: "assistant", tool_calls: toolCalls }, finish_reason: "tool_calls" }],
        usage: { prompt_tokens: 10, completion_tokens: 5, total_tokens: 15 },
      };
      const response = new ReadableStream({ start(controller) {
        controller.enqueue(Buffer.from("data: " + JSON.stringify(data) + "\n\ndata: [DONE]\n\n"));
        controller.close();
      } });
      return new Response(response, { headers: { "Content-Type": "text/event-stream" } });
    }
    return stream(script.final ?? "Done. The file was written.", body.model, "stop", false);
  };
}

function stream(content: string, model: string, finish: string, summary: boolean): Response {
  const data = {
    id: "response", model,
    choices: [{ index: 0, delta: { content }, finish_reason: finish }],
    usage: summary ? undefined : { prompt_tokens: 10, completion_tokens: 5, total_tokens: 15 },
  };
  const response = new ReadableStream({ start(controller) {
    controller.enqueue(Buffer.from("data: " + JSON.stringify(data) + "\n\ndata: [DONE]\n\n"));
    controller.close();
  } });
  return new Response(response, { headers: { "Content-Type": "text/event-stream" } });
}
