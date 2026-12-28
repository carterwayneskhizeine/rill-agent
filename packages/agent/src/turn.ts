import type { AssistantMessage, ToolResultMessage, Usage } from "@earendil-works/pi-ai";
import { toToolDeclaration } from "@earendil-works/pi-ai";
import { compile, equal, obj, str } from "@earendil-works/pi-schema";
import type { ModelAdapter, ModelConnection, ModelRequest, ModelResult, TokenUsage } from "../../ai/src/model.ts";
import { toTokenUsage } from "../../ai/src/model.ts";
import { runAgentLoop, type AgentTool, type AgentToolCall } from "@earendil-works/pi-agent-core";
import { ContextError, createContext, type CompactionReport, type CompactionStatus, type ContextOptions } from "./context.ts";
import type { ConversationMessage, Session } from "./session.ts";
import { MCP_ARGUMENT_MAX_BYTES } from "./mcp.ts";
import { skillToolDetail } from "./resources.ts";

interface TurnRequest extends ModelRequest, ContextOptions {
  maxCalls?: number;
  systemPrompt?: string;
  onMessage?: Session["append"];
  // The saved-task journal. Without it nothing changes: `rill model` and
  // `rill chat` pass no journal. `beforeCall` runs only for a call the batch
  // checks passed, before the tool executes; `afterCall` runs once for every
  // call that reached `tool_execution_end`, including blocked and failed
  // ones, before the tool result reaches the model.
  toolJournal?: ToolJournal;
}

export interface ToolJournalCall {
  id: string;
  name: string;
  /** Validated arguments at `beforeCall`; not carried by the end event. */
  args?: unknown;
}

export interface ToolJournal {
  beforeCall?(call: ToolJournalCall): Promise<{ block: true; reason: string } | undefined>;
  // `unknown` is true for an MCP call that did not return a result: the
  // server may or may not have performed the effect.
  afterCall?(call: ToolJournalCall, result: { status: ToolOutcome; exitCode?: number; unknown?: boolean }): Promise<void>;
}

// The error a turn reports when the model's turn ended normally but a tool
// call failed or was refused during it. The model saw the result and stopped.
export const toolFailureError = "A tool failed or was denied. Check the tool results.";

// The errors the batch check returns when it refuses the model's request
// before any tool of the batch runs.
export const batchRefusalErrors = {
  incomplete: "Incomplete tool request.",
  limit: "Call limit reached.",
  invalid: "Invalid tool request.",
  repeated: "Repeated tool request.",
} as const;
const refusedTurnErrors: ReadonlySet<string> = new Set(Object.values(batchRefusalErrors));
export function isBatchRefusal(error: string | undefined): boolean {
  return error !== undefined && refusedTurnErrors.has(error);
}

const parameters = obj({ value: str() });
const echoName = "echo";

export type ToolOutcome = "ok" | "error" | "blocked";
export type ToolStatus = "checking" | "running" | ToolOutcome;

export type TurnProgress =
  | { type: "text" | "thinking"; delta: string; message: AssistantMessage }
  | { type: "thinking_end" }
  | { type: "reply_end"; message: AssistantMessage }
  | ToolProgress
  | { type: "usage"; usage: TokenUsage }
  | { type: "compaction"; status: CompactionStatus; report: CompactionReport };

export const echoTool: AgentTool<typeof parameters> = {
  name: echoName, label: "Echo", description: "Return the supplied value unchanged.",
  parameters,
  async execute(_id, { value }) {
    return { content: [{ type: "text", text: value }], details: {} };
  },
};

export function turnTools(workspaceTools: readonly AgentTool<any>[] = [],
    harnessTools: readonly AgentTool<any>[] = []) {
  return [echoTool, ...workspaceTools, ...harnessTools];
}

export function turnToolDeclarations(workspaceTools: readonly AgentTool<any>[] = [],
    harnessTools: readonly AgentTool<any>[] = []) {
  return turnTools(workspaceTools, harnessTools).map(toToolDeclaration);
}

export function toolNames(workspaceTools: readonly AgentTool<any>[], harnessTools: readonly AgentTool<any>[] = []) {
  return [echoName, ...workspaceTools.map(tool => tool.name), ...harnessTools.map(tool => tool.name)];
}

export interface ToolProgress {
  type: "tool";
  id: string;
  name: string;
  status: ToolStatus;
  args?: unknown;
  output?: string;
  diff?: string;
  durationMs?: number;
  unknown?: boolean;
  exitCode?: number;
  denied?: boolean;
  detail?: string;
}

export function completedTool(name: string, id: string, isError: boolean, durationMs: number | undefined,
    result: Pick<ToolResultMessage, "content" | "details">) {
  const status: ToolOutcome = !isError ? "ok" : durationMs === undefined ? "blocked" : "error";
  const details = result.details as { exitCode?: number; mcp?: string; unknown?: boolean; diff?: string } | undefined;
  const output = result.content.flatMap(part => part.type === "text" ? [part.text] : []).join("\n");
  const mcp = name.startsWith("mcp__");
  const detail = name === "skill" ? skillToolDetail(details) :
    mcp && typeof details?.mcp === "string" ? details.mcp : undefined;
  return {
    type: "tool" as const, id, name, status, durationMs, output, detail,
    exitCode: name === "bash" ? details?.exitCode : undefined,
    diff: name === "edit" && !isError ? details?.diff : undefined,
    denied: !mcp && isError && /\bDenied\./.test(output),
    unknown: mcp && details?.unknown === true,
  };
}

function addUsage(previous: TokenUsage | undefined, usage: Usage): TokenUsage {
  const next = toTokenUsage(usage);
  const sum = {
    input: (previous?.input ?? 0) + next.input,
    output: (previous?.output ?? 0) + next.output,
    cacheRead: (previous?.cacheRead ?? 0) + next.cacheRead,
    cacheWrite: (previous?.cacheWrite ?? 0) + next.cacheWrite,
    total: (previous?.total ?? 0) + next.total,
    reasoning: previous?.reasoning,
  };
  if (next.reasoning !== undefined) sum.reasoning = (sum.reasoning ?? 0) + next.reasoning;
  return sum;
}

export async function runTurn(adapter: ModelAdapter, request: TurnRequest,
    emit: (event: TurnProgress) => void,
    workspaceTools: readonly AgentTool<any>[] = [],
    harnessTools: readonly AgentTool<any>[] = []) {
  const { signal, prompt, systemPrompt = "" } = request;
  const maxCalls = request.maxCalls ?? Infinity;
  const counts = { modelCalls: 0, toolCalls: 0 };
  const toolResults: { name: string; status: ToolOutcome; exitCode?: number; detail?: string }[] = [];
  let usage: TokenUsage | undefined;
  let context: ReturnType<typeof createContext> | undefined;
  function finish(reason: ModelResult["reason"], error?: string) {
    return { ...counts, toolResults, usage, reason, error, context: context?.report, compaction: context?.compaction };
  }

  const echo: AgentTool<typeof parameters> = {
    ...echoTool,
    async execute(id, input, ...rest) {
      signal.throwIfAborted();
      return echoTool.execute(id, input, ...rest);
    },
  };
  const tools: AgentTool<any>[] = [echo, ...workspaceTools, ...harnessTools];
  const validators = new Map(tools.map(tool => [tool.name, compile(tool.parameters)]));
  const executingTools = tools.map(tool => ({
    ...tool,
    execute(...args: Parameters<typeof tool.execute>) {
      emit({ type: "tool", id: args[0], name: tool.name, status: "running",
        ...(tool.name.startsWith("mcp__") ? { detail: tool.label } : {}) });
      return tool.execute(...args);
    },
  }));
  // The common bookkeeping after a tool call ends: refusal text for blocked
  // calls, the skip marker after a failure, and the progress event.
  function noteToolEnd(progress: ToolProgress) {
    if (progress.status === "blocked") {
      // A reason the task journal gave this call comes before the batch's.
      progress.output = signal.aborted ? "Operation aborted"
        : refusals.get(progress.id) ?? blocked ?? "Invalid tool arguments.";
      refusals.set(progress.id, progress.output);
    }
    if (progress.type === "tool" && progress.status !== "ok") blocked ??= "Skipped because a previous tool in this batch failed.";
    else counts.toolCalls++;
    emit(progress);
  }

  const ids = new Set<string>();
  let previous: AgentToolCall[] = [];
  const refusals = new Map<string, string>();
  let blocked: string | undefined;
  let unknownOutcome: string | undefined;
  let historyFailed = false;
  // Set when a task-journal write fails. The loop then refuses the calls
  // that remain in the batch and stops before another model request, like an
  // unknown MCP outcome, instead of continuing.
  let journalFailed = false;
  const journalFailure = "Could not update the task record. Check the task file and workspace.";
  // Check the complete batch before Pi dispatches its first call.
  function checkBatch(message: AssistantMessage) {
    const calls = message.content.filter(c => c.type === "toolCall");
    if (!calls.length && message.stopReason !== "toolUse") return;
    if (!calls.length || message.stopReason !== "toolUse") return batchRefusalErrors.incomplete;
    if (counts.modelCalls >= maxCalls || ids.size + calls.length > maxCalls) return batchRefusalErrors.limit;
    blocked = undefined;
    for (const call of calls) {
      if (!call.id || call.argumentsError) return batchRefusalErrors.invalid;
      if (ids.has(call.id)) return batchRefusalErrors.repeated;
      ids.add(call.id);
      // Validate raw JSON before Pi's provider-friendly coercion. Refuse the whole
      // batch if any member is unavailable or malformed, including a later call.
      const validator = validators.get(call.name);
      if (!validator) blocked = "Denied. Tool not enabled for this turn.";
      else if (call.name.startsWith("mcp__") && Buffer.byteLength(JSON.stringify(call.arguments)) > MCP_ARGUMENT_MAX_BYTES) {
        blocked = "MCP arguments exceed 16 KiB.";
      } else if (!validator.check(call.arguments)) blocked = "Invalid tool arguments. Check the tool schema.";
      if (previous.some(c => c.name === call.name && equal(c.arguments, call.arguments))) {
        return "Repeated tool request.";
      }
      if (call.name === "write" || call.name === "edit") {
        // A mutation can change the output of a subsequent read or check.
        previous = previous.filter(c => c.name !== "read" && c.name !== "bash");
      }
      previous.push(call);
    }
  }

  // Pi can include raw arguments in a schema error. Use the same safe
  // refusal for the live request and for the saved transcript.
  function toolResult(message: ToolResultMessage): ToolResultMessage {
    const text = refusals.get(message.toolCallId);
    return text ? { ...message, content: [{ type: "text", text }] } : message;
  }

  const saveFailure = new Error("Could not save the session.");
  const failure = "Model request failed. Check credentials, connectivity and provider availability.";
  let result: ModelResult = { reason: "error", error: failure };
  try {
    signal.throwIfAborted();
    if (request.maxCalls !== undefined && (!Number.isSafeInteger(maxCalls) || maxCalls < 1)) {
      return finish("error", "RILL_MAX_CALLS must be a positive integer.");
    }
    const connection = adapter.open(request);
    if ("error" in connection) return finish("error", connection.error);
    const stream: ModelConnection["stream"] = (transcript, options) => {
      signal.throwIfAborted();
      counts.modelCalls++;
      return connection.stream(transcript, options);
    };
    const budget = createContext({ selected: connection.selected, stream }, request, summary => {
      usage = addUsage(usage, summary);
      emit({ type: "usage", usage });
      return addUsage(undefined, summary);
    }, (status, report) => emit({ type: "compaction", status, report }));
    context = budget;
    const save = (message: ConversationMessage) => {
      try {
        (request.session?.append ?? request.onMessage)?.(message, connection.selected);
      } catch {
        throw saveFailure;
      }
    };
    await runAgentLoop(
      [
        { role: "system", content: systemPrompt, timestamp: Date.now() },
        { role: "user", content: prompt, timestamp: Date.now() },
      ],
      { messages: [], tools: executingTools },
      {
        model: connection.selected, reasoning: connection.reasoning,
        // Insert history after this turn's system message and tool declarations.
        // Prior call IDs never participate in this turn's refusal or budget checks.
        convertToLlm: messages => {
          const current = messages.filter(m =>
            m.role === "system" || m.role === "user" || m.role === "assistant" || m.role === "toolResult")
            .map(m => m.role === "toolResult" ? toolResult(m) : m);
          return budget.prepare(current, maxCalls - counts.modelCalls);
        },
        identity: { client: "rill" }, sessionId: request.sessionId,
        toolExecution: "sequential",
        // Let Pi pair every call in a cancelled batch before stopping the loop.
        finishTurn: async () => signal.aborted || unknownOutcome || historyFailed || journalFailed ? { action: "end" } : undefined,
        missingToolError: () => "Denied. Tool not enabled for this turn.",
        // The batch check runs first; the task journal runs only for a call
        // that passed it, so a blocked call records nothing before execution.
        beforeToolCall: async context => {
          if (blocked) return { block: true, reason: blocked };
          if (journalFailed) {
            refusals.set(context.toolCall.id, journalFailure);
            return { block: true, reason: journalFailure };
          }
          if (request.toolJournal?.beforeCall === undefined || context.args === undefined) return undefined;
          const decision = await request.toolJournal.beforeCall({
            id: context.toolCall.id, name: context.toolCall.name, args: context.args,
          });
          if (decision !== undefined) {
            // The same safe refusal for the live request and the saved transcript.
            refusals.set(context.toolCall.id, decision.reason);
            return { block: true, reason: decision.reason };
          }
          return undefined;
        },
      },
      event => {
        if (event.type === "tool_execution_start") {
          emit({ type: "tool", id: event.toolCallId, name: event.toolName, status: "checking", args: event.args });
        }
        if (event.type === "tool_execution_end") {
          const progress = completedTool(event.toolName, event.toolCallId, event.isError, event.durationMs, event.result);
          const { status, exitCode, detail } = progress;
          const name = validators.has(event.toolName) ? event.toolName : "unknown";
          if (name === "history" && event.isError) historyFailed = true;
          if (progress.unknown) unknownOutcome = progress.output;
          toolResults.push({ name, status, exitCode, ...(detail ? { detail } : {}) });
          const journal = request.toolJournal?.afterCall;
          if (journal !== undefined && name !== "unknown") {
            // Runs once for every call that reached this point, including
            // blocked and failed ones, before the result reaches the model.
            // A failed journal write ends the turn after Pi has paired this
            // batch, so the session keeps one result per call.
            return journal({ id: event.toolCallId, name: event.toolName, args: undefined },
              { status, exitCode, ...(progress.unknown ? { unknown: true } : {}) })
              .catch(() => { journalFailed = true; })
              .then(() => { noteToolEnd(progress); });
          }
          noteToolEnd(progress);
          return;
        }
        if (event.type === "message_end") {
          if (event.message.role === "user") save(event.message);
          if (event.message.role === "toolResult") save(toolResult(event.message));
        }
        if (signal.aborted) return;
        if (event.type === "message_update") {
          const update = event.assistantMessageEvent;
          if (update.type === "text_delta") emit({ type: "text", delta: update.delta, message: update.partial });
          if (update.type === "thinking_end") emit({ type: "thinking_end" });
          if (update.type === "thinking_delta") {
            const block = update.partial.content[update.contentIndex];
            if (block?.type === "thinking" && !block.redacted) {
              emit({ type: "thinking", delta: update.delta, message: update.partial });
            }
          }
          return;
        }
        if (event.type !== "message_end" || event.message.role !== "assistant") return;
        const message = event.message;
        usage = addUsage(usage, message.usage);
        emit({ type: "usage", usage });
        emit({ type: "reply_end", message });
        if (message.stopReason === "aborted") {
          result = { reason: "aborted" };
          return;
        }
        if (message.stopReason === "error" || message.stopReason === "pending") return;
        const error = checkBatch(message);
        if (error) {
          result = { reason: "error", error };
          throw new Error(error);
        }
        if (message.stopReason === "stop" || message.stopReason === "toolUse") {
          const { diagnostics, errorMessage, ...reply } = message;
          save(reply);
        }
        result = { reason: message.stopReason };
      },
      signal,
      (_model, transcript) => {
        result = { reason: "error", error: failure };
        return stream(transcript, { maxTokens: budget.report.outputLimit });
      },
    );
  } catch (error) {
    if (error === saveFailure) throw error;
    // Provider exceptions can include credentials and private request bodies.
    if (signal.aborted) return finish("aborted", unknownOutcome);
    return finish("error", error instanceof ContextError ? error.message : result.error ?? failure);
  }
  if (signal.aborted) return finish("aborted", unknownOutcome);
  if (unknownOutcome) return finish("error", unknownOutcome);
  if (historyFailed) return finish("error", "History lookup failed.");
  if (journalFailed) return finish("error", journalFailure);
  if (result.reason === "stop" && toolResults.some(r => r.status !== "ok")) {
    return finish("error", toolFailureError);
  }
  return finish(result.reason, result.error);
}
