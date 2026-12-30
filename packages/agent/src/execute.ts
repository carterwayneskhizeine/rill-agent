import type { BashCommands } from "../../tools/src/bash.ts";
import type { PermissionMode } from "../../tools/src/permissions.ts";
import { modeGrant } from "../../tools/src/permissions.ts";
import { checkWorkspace } from "../../ai/src/auth.ts";
import { realpathSync } from "node:fs";
import type { FileHandle } from "node:fs/promises";
import type { Tool } from "@earendil-works/pi-ai";
import type { AgentTool } from "@earendil-works/pi-agent-core";
import type { ModelResult, TokenUsage } from "../../ai/src/model.ts";
import { openWorkspace } from "../../tools/src/workspace.ts";
import type { SessionView } from "./session.ts";
import type { ResourceSummary } from "./resources.ts";
import type { McpStatus } from "./mcp.ts";
import type { CompactionReport, ContextLimits } from "./context.ts";
import type { ToolOutcome, TurnProgress } from "./turn.ts";

export interface TurnWorkspace {
  root: FileHandle;
  tools: readonly AgentTool<any>[];
  write: boolean;
  commands: BashCommands;
  permissionMode?: PermissionMode;
}

export interface TurnReport extends ModelResult {
  turn: string;
  sessionId?: string;
  model: string;
  elapsedMs: number;
  resources?: ResourceSummary;
  mcp?: McpStatus;
  modelCalls: number;
  toolCalls: number;
  toolResults: { name: string; status: ToolOutcome; exitCode?: number; detail?: string }[];
  usage?: TokenUsage;
  context?: ContextLimits & { estimates: number[] };
  compaction?: CompactionReport;
}

type TurnEnd =
  | { type: "finish"; report: TurnReport; session?: SessionView }
  | { type: "rejected"; error: string; exitCode: 1 | 2 };

export type TurnEvent = TurnProgress | TurnEnd |
  { type: "mcp"; status: McpStatus; declarations: Tool[] } |
  { type: "start"; model: string; session?: SessionView };

export const modelSelectionError = "Select a model from ./rill model --list with --model provider/id or RILL_MODEL.";

export function selectModel(model?: string, savedModel?: string) {
  return model ?? savedModel ?? process.env.RILL_MODEL ?? "deepseek/deepseek-flash";
}

export function modelProvider(model?: string) {
  return model?.split("/", 1)[0] ?? null;
}

export function contextWindowLimit() {
  const limit = process.env.RILL_CONTEXT_WINDOW;
  if (limit === undefined) return;
  if (!/^[1-9][0-9]*$/.test(limit) || !Number.isSafeInteger(Number(limit))) {
    throw new Error("Set RILL_CONTEXT_WINDOW to a positive integer.");
  }
  return Number(limit);
}

export function workspacePath(root: FileHandle) {
  return realpathSync("/proc/self/fd/" + root.fd);
}

export async function prepareWorkspace(path: string, write = false, commands: BashCommands = [],
    hooks?: import("../../tools/src/workspace.ts").WriteHooks,
    options: { permissionMode?: PermissionMode } = {}): Promise<TurnWorkspace> {
  const root = await openWorkspace(path);
  try {
    checkWorkspace(workspacePath(root));
    const mode = options.permissionMode;
    const granted = mode === undefined ? { write, commands } : modeGrant(mode, { write, commands });
    const { workspaceTools } = await import("../../tools/src/index.ts");
    return { root, tools: workspaceTools(root, granted.write, granted.commands, hooks),
      write: granted.write, commands: granted.commands,
      ...(mode === undefined ? {} : { permissionMode: mode }) };
  } catch (error) {
    await root.close();
    throw error;
  }
}
