import type { AgentTool } from "@earendil-works/pi-agent-core";
import { toToolDeclaration, type AssistantMessage, type ToolResultMessage } from "@earendil-works/pi-ai";
import { obj, str } from "@earendil-works/pi-schema";
import type { TokenUsage } from "../../ai/src/model.ts";
import type { CompactionReport, CompactionStatus } from "./context.ts";
import { skillToolDetail } from "./resources.ts";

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
  afterCall?(call: ToolJournalCall, result: { status: ToolOutcome; exitCode?: number; denied?: boolean; unknown?: boolean }): Promise<void>;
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
