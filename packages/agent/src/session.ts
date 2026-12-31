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
  name?: string;
  revision: string | null;
  savedModel?: string;
}

export interface SessionView extends SessionState {
  messages: ConversationMessage[];
  summary?: string;
  hasTasks?: boolean;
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

export function historicalMessage(message: ConversationMessage): ConversationMessage {
  // An output limit can leave valid-looking arguments for a call that never ran.
  // Keep these fragments out of projections that pair calls with tool results.
  if (message.role === "assistant" && message.stopReason === "length" &&
      message.content.some(part => part.type === "toolCall")) {
    return { ...message, content: message.content.filter(part => part.type !== "toolCall") };
  }
  // Keep local tool output and call pairs, but send Skill bodies only during the current turn.
  if (message.role !== "toolResult") return message;
  const text = message.toolName === "history" ? "Earlier history lookup omitted." :
    message.toolName === "task_status" ? "Earlier task snapshot omitted. Check current task status." :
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
