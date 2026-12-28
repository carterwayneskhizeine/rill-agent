import type { Api, AssistantMessage, AssistantMessageEventStream, Model, TranscriptContext, Usage } from "@earendil-works/pi-ai";

export interface ModelRequest {
  model: string;
  sessionId: string;
  prompt: string;
  signal: AbortSignal;
}

export interface TokenUsage {
  input: number;
  output: number;
  cacheRead: number;
  cacheWrite: number;
  reasoning?: number;
  total: number;
}

export type ModelResult = {
  reason: "stop" | "length" | "toolUse" | "deferred" | "aborted" | "error";
  usage?: TokenUsage;
  error?: string;
};

export interface ModelConnection {
  selected: Model<Api>;
  reasoning?: Exclude<AssistantMessage["thinkingLevel"], "off">;
  stream(context: TranscriptContext, options?: {
    maxTokens: number;
    cacheRetention?: "none";
  }): AssistantMessageEventStream;
}

export interface ModelCapabilities {
  name?: string;
  contextWindow: number;
  maxTokens: number;
  reasoning: boolean;
  thinkingLevels: string[];
}

export function toTokenUsage(usage: Usage): TokenUsage {
  return {
    input: usage.input,
    output: usage.output,
    cacheRead: usage.cacheRead,
    cacheWrite: usage.cacheWrite,
    ...(usage.reasoning === undefined ? {} : { reasoning: usage.reasoning }),
    total: usage.totalTokens,
  };
}

export interface ModelAdapter {
  list(): string[];
  capabilities?(model: string): ModelCapabilities | undefined;
  open(request: ModelRequest): { error: string } | ModelConnection;
}
