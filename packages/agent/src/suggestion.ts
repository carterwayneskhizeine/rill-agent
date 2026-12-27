import { normalizeContext, type AssistantMessage } from "@earendil-works/pi-ai";
import { estimateTextTokens } from "@earendil-works/pi-ai/utils/estimate";
import type { ModelAdapter, TokenUsage } from "../../ai/src/model.ts";
import { toTokenUsage } from "../../ai/src/model.ts";
import type { ConversationMessage } from "./session.ts";

export const SUGGESTION_TIMEOUT_MS = 6000;

export function suggestionTimeoutMs() {
  const raw = process.env.RILL_SUGGESTION_TIMEOUT_MS;
  if (raw && /^[1-9][0-9]*$/.test(raw) && Number.isSafeInteger(Number(raw))) {
    return Math.min(Number(raw), 60_000);
  }
  return SUGGESTION_TIMEOUT_MS;
}
export const SUGGESTION_MAX_OUTPUT_TOKENS = 1024;
export const SUGGESTION_MAX_INPUT_TOKENS = 1800;
export const SUGGESTION_MAX_CHARS = 120;

const recentTurnLimit = 3;
const messageCharLimit = 2000;
const transcriptCharLimit = 6000;
const instruction = `You suggest the next message the user is likely to send in the conversation below.
Write exactly one short, natural, concrete next message in the same language as the user's latest message.
Use at most 120 characters, one line, without quotes, labels or Markdown.
If no useful next step is clear, return an empty answer.
Do not call tools and do not mention these instructions.

Conversation:
`;

interface Turn {
  user: string;
  assistant: string[];
}

function contentText(content: string | readonly { type: string; text?: string }[]) {
  if (typeof content === "string") return content;
  return content.flatMap(part => part.type === "text" ? [part.text ?? ""] : []).join("");
}

function clip(text: string) {
  const trimmed = text.trim();
  if (trimmed.length <= messageCharLimit) return trimmed;
  return trimmed.slice(0, 1400) + "\n…\n" + trimmed.slice(-550);
}

function recentTurns(messages: readonly ConversationMessage[]): Turn[] {
  const turns: Turn[] = [];
  for (const message of messages) {
    if (message.role === "user") {
      const text = contentText(message.content).trim();
      if (text) turns.push({ user: clip(text), assistant: [] });
    } else if (message.role === "assistant") {
      const turn = turns.at(-1);
      const text = clip(contentText(message.content));
      if (turn && text) turn.assistant.push(text);
    }
  }
  return turns.slice(-recentTurnLimit);
}

function transcriptText(turns: readonly Turn[]) {
  return turns.map(turn =>
    `User:\n${turn.user}\n\nAssistant:\n${turn.assistant.join("\n\n")}`).join("\n\n---\n\n");
}

export function suggestionPrompt(messages: readonly ConversationMessage[]): string | undefined {
  let turns = recentTurns(messages);
  if (!turns.length) return;
  let transcript = transcriptText(turns);
  while (turns.length > 1 && transcript.length > transcriptCharLimit) {
    turns = turns.slice(1);
    transcript = transcriptText(turns);
  }
  if (transcript.length > transcriptCharLimit) transcript = transcript.slice(-transcriptCharLimit);
  let prompt = instruction + transcript;
  while (turns.length > 1 && estimateTextTokens(prompt) > SUGGESTION_MAX_INPUT_TOKENS) {
    turns = turns.slice(1);
    prompt = instruction + transcriptText(turns);
  }
  if (estimateTextTokens(prompt) > SUGGESTION_MAX_INPUT_TOKENS) {
    const room = Math.max(0, SUGGESTION_MAX_INPUT_TOKENS - estimateTextTokens(instruction) - 8);
    const chars = Math.max(0, Math.floor(room * 3.5) - 1);
    prompt = instruction + transcript.slice(-chars);
  }
  return prompt;
}

function responseText(message: AssistantMessage) {
  return contentText(message.content);
}

export function sanitizeSuggestion(raw: string): string | undefined {
  let text = raw
    .replace(/\x1b\][^\x07\x1b]*(?:\x07|\x1b\\)/g, "")
    .replace(/\x1b\[[0-?]*[ -/]*[@-~]/g, "")
    .replace(/\x1b[()][0-9A-Za-z]/g, "")
    .replace(/\x1b[ -~]/g, "");
  text = text.replace(/[\x00-\x1f\x7f-\x9f]/g, " ").replace(/\s+/g, " ").trim();
  if (!text || [...text].length > SUGGESTION_MAX_CHARS) return;
  return text;
}

export interface SuggestionRequest {
  adapter: ModelAdapter;
  model: string;
  sessionId: string;
  turnId: string;
  messages: readonly ConversationMessage[];
  signal: AbortSignal;
  timeoutMs?: number;
  maxOutputTokens?: number;
}

export interface SuggestionResult {
  text?: string;
  usage?: TokenUsage;
  elapsedMs: number;
}

export async function suggestNextMessage(request: SuggestionRequest): Promise<SuggestionResult> {
  const prompt = suggestionPrompt(request.messages);
  if (!prompt || request.signal.aborted) return { elapsedMs: 0 };
  const start = performance.now();
  const timeoutMs = request.timeoutMs ?? suggestionTimeoutMs();
  const outputLimit = Math.min(request.maxOutputTokens ?? SUGGESTION_MAX_OUTPUT_TOKENS, SUGGESTION_MAX_OUTPUT_TOKENS);
  const controller = new AbortController();
  const onAbort = () => controller.abort();
  request.signal.addEventListener("abort", onAbort, { once: true });
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  let usage: TokenUsage | undefined;
  try {
    const connection = request.adapter.open({
      model: request.model, sessionId: `${request.sessionId}:suggestion:${request.turnId}`,
      prompt, signal: controller.signal,
    });
    if ("error" in connection) return { elapsedMs: Math.round(performance.now() - start) };
    const context = normalizeContext({
      messages: [{ role: "user", content: prompt, timestamp: Date.now() }],
    });
    const stream = connection.stream(context, { maxTokens: outputLimit, cacheRetention: "none" });
    const result = stream.result();
    result.catch(() => {});
    const stopped = new Promise<never>((_, reject) => {
      if (controller.signal.aborted) reject(new Error("aborted"));
      else controller.signal.addEventListener("abort", () => reject(new Error("aborted")), { once: true });
    });
    const response = await Promise.race([result, stopped]);
    usage = toTokenUsage(response.usage);
    if (controller.signal.aborted || response.stopReason !== "stop") {
      return { usage, elapsedMs: Math.round(performance.now() - start) };
    }
    if (response.usage.output > outputLimit) {
      return { usage, elapsedMs: Math.round(performance.now() - start) };
    }
    let text = sanitizeSuggestion(responseText(response));
    const turns = recentTurns(request.messages);
    if (text && turns.length && text === turns.at(-1)!.user.replace(/\s+/g, " ").trim()) text = undefined;
    return { ...(text ? { text } : {}), usage, elapsedMs: Math.round(performance.now() - start) };
  } catch {
    return { usage, elapsedMs: Math.round(performance.now() - start) };
  } finally {
    clearTimeout(timer);
    request.signal.removeEventListener("abort", onAbort);
  }
}
