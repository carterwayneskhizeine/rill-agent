import { existsSync } from "node:fs";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import type { EntryRecord, SubmissionRecord } from "@earendil-works/pi-durable";
import { toTokenUsage } from "../../ai/src/model.ts";

function rows<T>(home: string, query: string, id?: string): T[] {
  const path = join(home, ".rill", "runtime.sqlite");
  if (!existsSync(path)) return [];
  const db = new DatabaseSync(path, { readOnly: true });
  try {
    const parsed = db.prepare(query).all(...id === undefined ? [] : [Number(id)]);
    return parsed.map(row => JSON.parse(String(row.record)));
  } finally { db.close(); }
}

export function storedEntries(home: string, id?: string) {
  return rows<EntryRecord>(home, id === undefined
    ? "SELECT record FROM entries ORDER BY id"
    : "SELECT record FROM entries WHERE conversation_id = ? ORDER BY id", id);
}

export function storedConversations(home: string) {
  return [...new Set(storedEntries(home).filter(entry => entry.kind === "pi.user").map(entry => String(entry.conversationId)))];
}

export function storedProviderSession(home: string, id: string) {
  return rows<{ sessionId: string }>(home, `SELECT r.content AS record FROM documents d
    JOIN document_revisions r ON r.document_id=d.id WHERE d.kind='pi.provider' AND d.owner_id=?
    ORDER BY r.seq DESC LIMIT 1`, id)[0]?.sessionId;
}

export function storedTurns(home: string, id: string) {
  const inputs = rows<SubmissionRecord>(home, `SELECT record FROM submissions
    WHERE conversation_id=? ORDER BY id`, id).filter(record => record.type === "input" && record.entry !== undefined);
  const entries = storedEntries(home, id);
  return inputs.flatMap((input, index) => {
    if (input.status !== "done" && input.status !== "unanswered") return [];
    const limit = inputs[index + 1]?.entry ?? Infinity;
    const messages = entries.filter(entry => entry.id >= input.entry! && entry.id < limit).flatMap(entry => entry.model ?? []);
    const replies = messages.filter(message => message.role === "assistant");
    const tools = messages.filter(message => message.role === "toolResult");
    const usage = replies.map(reply => toTokenUsage(reply.usage)).reduce((total, value) => ({
      input: total.input + value.input, output: total.output + value.output,
      cacheRead: total.cacheRead + value.cacheRead, cacheWrite: total.cacheWrite + value.cacheWrite,
      total: total.total + value.total,
    }), { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 });
    return [{
      reason: input.status === "unanswered" ? input.reason : tools.some(tool => tool.isError) ? "error" : "stop",
      modelCalls: replies.length, toolCalls: tools.filter(tool => !tool.isError).length, usage,
      elapsedMs: (messages.at(-1)?.timestamp ?? 0) - (messages[0]?.timestamp ?? 0),
    }];
  });
}
