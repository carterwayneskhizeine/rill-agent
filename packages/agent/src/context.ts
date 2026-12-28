import type { Message } from "@earendil-works/pi-ai";
import { estimateContextTokens, estimateMessageTokens } from "@earendil-works/pi-ai/utils/estimate";
import type { TokenUsage } from "../../ai/src/model.ts";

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
