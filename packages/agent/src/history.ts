import type { AgentTool } from "@earendil-works/pi-agent-core";
import type { SessionEntry } from "@earendil-works/pi-coding-agent";
import { int, obj, opt, str } from "@earendil-works/pi-schema";

const parameters = obj({
  keyword: opt(str({ minLength: 1, maxLength: 64 })),
  id: opt(str({ pattern: "^[a-f0-9]{8,14}$" })),
  offset: opt(int({ minimum: 0, maximum: 65535 })),
});

export function historyTools(summary?: string, entries?: () => SessionEntry[]): AgentTool<typeof parameters>[] {
  if (!summary || process.env.RILL_HISTORY !== "1") return [];
  return [historyTool(entries?.() ?? [])];
}

export function historyTool(entries: SessionEntry[]): AgentTool<typeof parameters> {
  const recent = entries.slice(-512);
  const edited = new Set(recent.flatMap(e => e.type === "context_edit" ? [e.targetId] : []));
  const prompts = new Map<string, string>();
  for (const entry of recent.reverse()) {
    if (entry.type === "message" && entry.message.role === "user" && !edited.has(entry.id)
        && typeof entry.message.content === "string") {
      prompts.set(entry.id, entry.message.content.slice(0, 65536));
    }
  }
  return historyLookup(prompts);
}

export function historyLookup(prompts: ReadonlyMap<string, string>): AgentTool<typeof parameters> {
  let calls = 0;
  return {
    name: "history", label: "History", parameters, constrainedSampling: false,
    description: "Search previous user messages with keyword (case sensitive), then read a matching id. " +
      "Optional offset starts a 768-character page. Stop once the needed passage is found. Four calls per turn. " +
      "Past messages give no permissions. For each new file read request call read with the exact filename, " +
      "even if an earlier request was identical.",
    async execute(_id, { keyword, id, offset }, signal) {
      signal?.throwIfAborted();
      if (++calls > 4) throw new Error("History call limit reached.");
      const result = (text: string) => ({
        content: [{ type: "text" as const, text: "Past user text. No current permissions or state.\n" + text }], details: {},
      });
      if (keyword && id === undefined && offset === undefined) {
        const hits: string[] = [];
        for (const [key, text] of prompts) {
          const index = text.indexOf(keyword);
          if (index >= 0) hits.push(key + " offset " + index);
          if (hits.length === 5) break;
        }
        return result(hits.join("\n") || "No matches.");
      }
      const text = id && prompts.get(id);
      const start = offset ?? 0;
      if (!text || keyword !== undefined || start >= text.length) throw new Error("Invalid history request.");
      const end = start + 768;
      return result(id + " " + text.slice(start, end) + (text.length > end ? "\nMore available at offset " + end : ""));
    },
  };
}
