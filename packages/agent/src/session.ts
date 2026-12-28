import { convertToLlm } from "@earendil-works/pi-coding-agent";
import type { Message } from "@earendil-works/pi-ai";
import type { TokenUsage } from "../../ai/src/model.ts";

export type ConversationMessage = Exclude<Message, { role: "system" }>;

export interface SessionLocation {
  cwd?: string;
  workspace?: string;
}

export interface SessionState {
  id: string;
  revision: string | null;
  savedModel?: string;
}

export interface SessionView extends SessionState {
  messages: ConversationMessage[];
  summary?: string;
  usage?: TokenUsage;
  reason?: string;
  elapsedMs?: number;
  modelCalls?: number;
  toolCalls?: number;
}

export interface TurnMetrics {
  elapsedMs?: number;
  modelCalls?: number;
  toolCalls?: number;
}

// Keep original tool output for local history and the TUI. Only the current
// turn may send loaded Skill text to the model; preserve historical call pairs.
export function historicalMessage(message: ConversationMessage): ConversationMessage {
  if (message.role !== "toolResult") return message;
  const text = message.toolName === "history" ? "Earlier history lookup omitted." :
    message.toolName === "skill" && !message.isError
      ? "Skill content from an earlier turn is omitted. Load the current Skill again if needed." : undefined;
  if (!text || (message.content.length === 1 && message.content[0].type === "text" &&
      message.content[0].text === text)) return message;
  return { ...message, content: [{ type: "text", text }] };
}

export function sessionHistory(view: Pick<SessionView, "messages" | "summary">): Message[] {
  const summary = view.summary === undefined ? undefined : {
    role: "compactionSummary" as const, summary: view.summary, tokensBefore: 0, timestamp: 0,
  };
  const history = view.messages.map(historicalMessage);
  return convertToLlm(summary ? [summary, ...history] : history);
}
