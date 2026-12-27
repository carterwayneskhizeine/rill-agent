import type { Api, AssistantMessageEventStream, Model, TranscriptContext } from "@earendil-works/pi-ai";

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

export interface ModelAdapter {
  list(): string[];
  open(request: ModelRequest): { error: string } | {
    selected: Model<Api>;
    stream(context: TranscriptContext): AssistantMessageEventStream;
  };
}
