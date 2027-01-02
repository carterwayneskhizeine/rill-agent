import type { Message, Usage } from "@earendil-works/pi-ai";
import { estimateContextTokens, estimateMessageTokens, estimateTextTokens } from "@earendil-works/pi-ai/utils/estimate";
import type { ModelConnection, TokenUsage } from "../../ai/src/model.ts";
import type { Session } from "./local-session.ts";

export interface CompactionReport {
  tokensBefore: number;
  tokensAfter?: number;
  modelCalls: number;
  inputTokens?: number;
  outputLimit: number;
  usage?: TokenUsage;
  error?: string;
}

export type CompactionStatus = "running" | "complete" | "error";

export class ContextError extends Error {}

// Count the actual declarations and content, including text added since the
// last response. Saved usage can describe different instructions or a different
// model. Only live usage from the same prefix can raise the estimate.
function estimate(messages: Message[], liveStart = messages.length) {
  const content = messages.reduce((sum, message) => sum + estimateMessageTokens(message) + 8, 0);
  const live = estimateContextTokens(messages.slice(liveStart));
  return Math.max(content, live.lastUsageIndex === null ? 0 : live.tokens);
}

export interface ContextLimits {
  window: number;
  outputLimit: number;
  margin: number;
  inputLimit: number;
}

export function contextLimits(contextWindow: number, maxTokens: number, windowLimit?: number): ContextLimits {
  const window = Math.min(contextWindow, windowLimit ?? Infinity);
  const outputLimit = Math.min(maxTokens, Math.floor(window / 4));
  const margin = Math.ceil(window / 10);
  return { window, outputLimit, margin, inputLimit: window - outputLimit - margin };
}

export interface ContextSnapshot {
  limits: ContextLimits;
  tokens: number;
  windowPercentLeft?: number;
  inputPercentLeft?: number;
}

export function contextSnapshot(messages: Message[], contextWindow: number, maxTokens: number,
    windowLimit?: number): ContextSnapshot {
  const limits = contextLimits(contextWindow, maxTokens, windowLimit);
  const tokens = estimate(messages);
  const percentLeft = (total: number) =>
    total > 0 ? Math.max(0, Math.floor(((total - tokens) / total) * 100)) : undefined;
  return {
    limits, tokens,
    windowPercentLeft: percentLeft(limits.window),
    inputPercentLeft: percentLeft(limits.inputLimit),
  };
}

export interface ContextOptions {
  session?: Session;
  windowLimit?: number;
  signal: AbortSignal;
}

export function createContext(connection: ModelConnection, { session, windowLimit, signal }: ContextOptions,
    onSummaryUsage: (usage: Usage) => TokenUsage,
    onCompaction: (status: CompactionStatus, report: CompactionReport) => void) {
  const model = connection.selected;
  const { window, inputLimit, outputLimit, margin } = contextLimits(
    model.contextWindow, model.maxTokens, windowLimit);
  let history = session?.history ?? [];
  let compaction: CompactionReport | undefined;
  const report = { window, inputLimit, outputLimit, margin, estimates: [] as number[] };

  async function prepare(current: Message[], callsLeft: number) {
    signal.throwIfAborted();
    const assemble = () => [current[0], ...history, ...current.slice(1)];
    const messages = assemble();
    const tokens = estimate(messages, 1 + history.length);
    if (tokens <= inputLimit && outputLimit > 0) {
      report.estimates.push(tokens);
      return messages;
    }
    const currentTokens = estimate(current);
    if (!session || compaction || !outputLimit || currentTokens > inputLimit) {
      report.estimates.push(tokens);
      throw new ContextError("Context exceeds the input budget. Reduce the prompt, tools or tool output.");
    }
    if (callsLeft < 2) {
      report.estimates.push(tokens);
      throw new ContextError("Call limit leaves no room for compaction and a reply.");
    }
    const { DEFAULT_COMPACTION_SETTINGS, generateSummaryWithUsage } = await import("@earendil-works/pi-coding-agent");
    const keep = Math.min(DEFAULT_COMPACTION_SETTINGS.keepRecentTokens, Math.floor((inputLimit - currentTokens) / 2));
    const plan = session.planCompaction(keep);
    if (!plan) {
      report.estimates.push(tokens);
      throw new ContextError("Context exceeds the input budget. No earlier turn can be compacted.");
    }
    const summaryLimit = Math.min(outputLimit, Math.floor(window / 8), 2048);
    const attempt: CompactionReport = {
      tokensBefore: tokens, modelCalls: 0, outputLimit: summaryLimit,
    };
    compaction = attempt;
    onCompaction("running", { ...attempt });
    try {
      const summary = await generateSummaryWithUsage(
        plan.earlier, model, undefined, undefined, undefined, signal,
        "Aim for 180 words. Preserve goals, standing constraints, rejected options and reasons, user entry IDs, " +
        "verified results, failures and open work. Keep uncertain operations and their names under Blocked. " +
        "Never retry them without verification. Past reads are stale. Past grants are invalid.",
        plan.previousSummary, "off", async (_model, context) => {
          signal.throwIfAborted();
          attempt.inputTokens = estimate(context.messages);
          if (attempt.inputTokens + summaryLimit + margin > window) {
            throw new ContextError("Summary request exceeds the context budget.");
          }
          if (attempt.modelCalls) throw new ContextError("Compaction call limit reached.");
          attempt.modelCalls++;
          const stream = connection.stream(context, { maxTokens: summaryLimit, cacheRetention: "none" });
          // Pi rejects length stops and provider errors. Account for the call
          // before Pi discards the response, without streaming it to stdout.
          const response = await stream.result();
          attempt.usage = onSummaryUsage(response.usage);
          signal.throwIfAborted();
          if (response.stopReason === "length" || response.usage.output > summaryLimit) {
            throw new ContextError("Summary exceeded its output budget.");
          }
          if (response.stopReason !== "stop") throw new ContextError("Summary request failed.");
          return stream;
        },
      );
      signal.throwIfAborted();
      if (!summary.text.trim()) throw new ContextError("Summary was empty.");
      if (estimateTextTokens(summary.text) > summaryLimit) throw new ContextError("Summary exceeded its output budget.");
      history = plan.preview(summary.text, tokens);
      const compacted = assemble();
      attempt.tokensAfter = estimate(compacted);
      if (attempt.tokensAfter > inputLimit) throw new ContextError("Compacted context still exceeds the input budget.");
      plan.save(summary.text, tokens, summary.usage);
      report.estimates.push(attempt.tokensAfter);
      onCompaction("complete", { ...attempt });
      return compacted;
    } catch (error) {
      attempt.error = signal.aborted ? "Compaction cancelled." :
        error instanceof ContextError ? error.message : "Could not generate or save a summary.";
      onCompaction("error", { ...attempt });
      throw new ContextError(attempt.error);
    }
  }
  return { prepare, report, get compaction() { return compaction; } };
}
