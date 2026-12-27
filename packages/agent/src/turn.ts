import type { AssistantMessage, Usage } from "@earendil-works/pi-ai";
import { obj, str } from "@earendil-works/pi-schema";
import type { ModelAdapter, ModelRequest, ModelResult, TokenUsage } from "../../ai/src/model.ts";
import { runAgentLoop } from "./agent-loop.ts";
import type { AgentTool } from "./types.ts";

const parameters = obj({ value: str() });
const maxCalls = 4;

function addUsage(previous: TokenUsage | undefined, usage: Usage): TokenUsage {
  const sum = {
    input: (previous?.input ?? 0) + usage.input,
    output: (previous?.output ?? 0) + usage.output,
    cacheRead: (previous?.cacheRead ?? 0) + usage.cacheRead,
    cacheWrite: (previous?.cacheWrite ?? 0) + usage.cacheWrite,
    total: (previous?.total ?? 0) + usage.totalTokens,
    reasoning: previous?.reasoning,
  };
  if (usage.reasoning !== undefined) sum.reasoning = (sum.reasoning ?? 0) + usage.reasoning;
  return sum;
}

export async function runTurn(adapter: ModelAdapter, request: ModelRequest, onText: (text: string) => void) {
  const { signal, prompt } = request;
  const counts = { modelCalls: 0, toolCalls: 0 };
  let usage: TokenUsage | undefined;
  function finish(reason: ModelResult["reason"], error?: string) {
    return { ...counts, usage, reason, error };
  }

  const echo: AgentTool<typeof parameters> = {
    name: "echo", label: "Echo", description: "Return the supplied value unchanged.",
    parameters,
    async execute(_id, { value }) {
      signal.throwIfAborted();
      counts.toolCalls++;
      return { content: [{ type: "text", text: value }], details: {} };
    },
  };

  const ids = new Set<string>();
  const values = new Set<string>();
  // Check the complete batch before Pi dispatches its first call.
  function checkBatch(message: AssistantMessage) {
    const calls = message.content.filter(c => c.type === "toolCall");
    if (!calls.length && message.stopReason !== "toolUse") return;
    if (!calls.length || message.stopReason !== "toolUse") return "Incomplete tool request.";
    if (counts.modelCalls >= maxCalls || ids.size + calls.length > maxCalls) return "Call limit reached.";
    for (const call of calls) {
      const value = call.arguments.value;
      if (!call.id || call.argumentsError || call.name !== echo.name ||
          typeof value !== "string" || Object.keys(call.arguments).length !== 1) {
        return "Invalid echo request.";
      }
      if (ids.has(call.id) || values.has(value)) return "Repeated tool request.";
      ids.add(call.id);
      values.add(value);
    }
  }

  const failure = "Model request failed. Check credentials, connectivity and provider availability.";
  let result: ModelResult = { reason: "error", error: failure };
  try {
    signal.throwIfAborted();
    const connection = adapter.open(request);
    if ("error" in connection) return finish("error", connection.error);
    await runAgentLoop(
      [{ role: "user", content: prompt, timestamp: Date.now() }],
      { messages: [], tools: [echo] },
      {
        model: connection.selected, convertToLlm: messages => messages,
        toolExecution: "sequential",
        finishTurn: async ({ toolResults }) => {
          if (toolResults.some(r => r.isError)) {
            result = { reason: "error", error: "Tool execution failed." };
            return { action: "end" };
          }
        },
      },
      event => {
        signal.throwIfAborted();
        if (event.type === "message_update" && event.assistantMessageEvent.type === "text_delta") {
          onText(event.assistantMessageEvent.delta);
        }
        if (event.type !== "message_end" || event.message.role !== "assistant") return;
        const message = event.message;
        usage = addUsage(usage, message.usage);
        if (message.stopReason === "error" || message.stopReason === "pending") return;
        const error = checkBatch(message);
        if (error) {
          result = { reason: "error", error };
          throw new Error(error);
        }
        result = { reason: message.stopReason };
      },
      signal,
      (_model, context) => {
        signal.throwIfAborted();
        counts.modelCalls++;
        result = { reason: "error", error: failure };
        return connection.stream(context);
      },
    );
  } catch {
    // Provider exceptions can include credentials and private request bodies.
    if (signal.aborted) return finish("aborted");
    return finish("error", result.error ?? failure);
  }
  return finish(result.reason, result.error);
}
