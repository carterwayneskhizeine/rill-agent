import { buildTurnSystemPrompt } from "./system-prompt.ts";
import { checkWorkspace } from "../../ai/src/auth.ts";
import { randomUUID } from "node:crypto";
import { realpathSync } from "node:fs";
import type { FileHandle } from "node:fs/promises";
import { toToolDeclaration } from "@earendil-works/pi-ai";
import type { AgentTool } from "@earendil-works/pi-agent-core";
import type { ModelAdapter } from "../../ai/src/model.ts";
import { openWorkspace } from "../../tools/src/workspace.ts";
import type { Session, SessionView } from "./session.ts";
import {
  loadSkillBody, loadTurnResources, resourceSummary, type ResourceSummary, type SelectedSkill,
} from "./resources.ts";
import { createSkillTool } from "./skill-tool.ts";
import { connectMcp, type McpConfig, type McpStatus } from "./mcp.ts";
import { runTurn, type ToolJournal, type TurnProgress } from "./turn.ts";

export interface TurnWorkspace {
  root: FileHandle;
  tools: readonly AgentTool<any>[];
  write: boolean;
  commands: readonly string[];
}

export interface ExecuteSession {
  id?: string;
  cwd?: string;
  expectedProvider?: string | null;
  // Called once after the linked session opens and before the first model
  // request, so a saved task can record the session ID before any effect.
  onOpen?: (id: string) => Promise<void>;
  // False for saved tasks: their grants come from the command line only, so
  // a later attempt without --model uses the default model instead of the
  // session's saved one. Chat and model keep the saved model.
  useSavedModel?: boolean;
  // A resumed task may briefly share a session lock with another recovery
  // process that is about to see it lost the task claim.
  waitForLock?: boolean;
  // Called before each write to the linked session: the messages the turn
  // saves, the turn outcome and a compaction entry. A saved task uses it to
  // stop a process that no longer owns the attempt, before its late write
  // forks the session. A thrown error ends the turn as a rejected one.
  beforeSessionWrite?: () => void;
}

interface ExecuteRequest {
  prompt: string;
  model?: string;
  signal: AbortSignal;
  windowLimit?: number;
  workspace?: TurnWorkspace;
  mcp?: McpConfig;
  trustProject?: boolean;
  selectedSkill?: string;
  session?: ExecuteSession;
  toolJournal?: ToolJournal;
}

export type TurnReport = Awaited<ReturnType<typeof runTurn>> & {
  turn: string;
  sessionId?: string;
  model: string;
  elapsedMs: number;
  resources: ResourceSummary;
  mcp?: McpStatus;
};

type TurnEnd =
  | { type: "finish"; report: TurnReport; session?: SessionView }
  | { type: "rejected"; error: string; exitCode: 1 | 2 };

export type TurnEvent = TurnProgress | TurnEnd |
  { type: "mcp"; status: McpStatus; declarations: ReturnType<typeof toToolDeclaration>[] } |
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

export async function prepareWorkspace(path: string, write = false, commands: readonly string[] = [],
    hooks?: import("../../tools/src/workspace.ts").WriteHooks): Promise<TurnWorkspace> {
  const root = await openWorkspace(path);
  try {
    checkWorkspace(workspacePath(root));
    const { workspaceTools } = await import("../../tools/src/index.ts");
    return { root, tools: workspaceTools(root, write, commands, hooks), write, commands };
  } catch (error) {
    await root.close();
    throw error;
  }
}

async function execute(adapter: ModelAdapter, request: ExecuteRequest, emit: (event: TurnEvent) => void): Promise<TurnEnd> {
  const turn = randomUUID();
  const start = performance.now();
  let session: Session | undefined;
  let mcp: Awaited<ReturnType<typeof connectMcp>> | undefined;
  let status: McpStatus | undefined;
  const workspace = request.workspace && {
    root: request.workspace.root, path: workspacePath(request.workspace.root), write: request.workspace.write,
  };
  try {
    if (request.session) {
      const { openSession, sessionErrorMessage } = await import("./session.ts");
      try {
        session = await openSession(request.session.id, {
          cwd: request.session.cwd,
          workspace: workspace?.path,
          waitForLock: request.session.waitForLock,
        });
      } catch (error) {
        return { type: "rejected", error: sessionErrorMessage(error), exitCode: 2 };
      }
      // A different client can switch the saved provider while chat is idle.
      // Require chat to reopen that history before sending any of it again.
      if (request.session.expectedProvider !== undefined &&
          request.session.expectedProvider !== modelProvider(session.view.savedModel)) {
        return { type: "rejected", error: "The saved session changed provider. Use /resume before sending again.", exitCode: 2 };
      }
      if (request.session.onOpen !== undefined) {
        try {
          await request.session.onOpen(session.view.id);
        } catch {
          await session.close();
          return { type: "rejected", error: "Could not record the linked session for the task.", exitCode: 1 };
        }
      }
      if (request.session.beforeSessionWrite !== undefined) {
        session = checkedSession(session, request.session.beforeSessionWrite);
      }
    }
    const model = selectModel(request.model, request.session?.useSavedModel === false ? undefined : session?.view.savedModel);
    if (!adapter.list().includes(model)) return { type: "rejected", error: modelSelectionError, exitCode: 2 };
    const resources = loadTurnResources({ workspace, trustProject: request.trustProject === true });
    let selected: SelectedSkill | undefined;
    if (request.selectedSkill !== undefined) {
      const skill = resources.skills.skills.find(item => item.name === request.selectedSkill);
      if (!skill) {
        return {
          type: "rejected",
          error: `Skill "${request.selectedSkill}" is not available. Check the skills directories and --trust-project.`,
          exitCode: 2,
        };
      }
      try {
        selected = { skill, body: loadSkillBody(skill) };
      } catch (error) {
        const reason = error instanceof Error ? error.message : "Invalid skill file.";
        return { type: "rejected", error: `Cannot load Skill "${request.selectedSkill}": ${reason}`, exitCode: 2 };
      }
    }
    const skillTools = resources.skills.skills.length
      ? [createSkillTool({ skills: resources.skills.skills, ...(selected ? { preloaded: selected.skill.name } : {}) })]
      : [];
    const systemPrompt = buildTurnSystemPrompt(model, resources, selected, workspace);
    if (request.mcp) {
      try {
        mcp = await connectMcp(request.mcp, request.signal, (next, tools) => {
          status = next;
          emit({ type: "mcp", status: next, declarations: tools?.map(toToolDeclaration) ?? [] });
        });
      } catch {
        return { type: "rejected", error: status?.error ?? "MCP connection failed.", exitCode: 1 };
      }
    }
    emit({ type: "start", model, session: session?.view });
    const result = await runTurn(adapter, {
      model, prompt: request.prompt, systemPrompt,
      maxCalls: process.env.RILL_MAX_CALLS === undefined ? undefined : Number(process.env.RILL_MAX_CALLS),
      sessionId: session?.view.id ?? turn, signal: request.signal, session, windowLimit: request.windowLimit,
      toolJournal: request.toolJournal,
    }, emit, request.workspace?.tools, [...skillTools, ...(session?.historyTools ?? []), ...(mcp?.tools ?? [])]);
    await mcp?.close();
    mcp = undefined;
    const elapsedMs = Math.round(performance.now() - start);
    const saved = session?.finish(turn, result.reason, result.compaction, result.usage, {
      elapsedMs, modelCalls: result.modelCalls, toolCalls: result.toolCalls,
    });
    return { type: "finish", session: saved, report: {
      turn, sessionId: result.modelCalls ? session?.view.id : undefined, model,
      elapsedMs, ...result, ...(status ? { mcp: status } : {}), resources: resourceSummary(resources, selected?.skill.name),
    } };
  } finally {
    try { await mcp?.close(); } finally { await session?.close(); }
  }
}

// The same session with a check before each of its writes.
function checkedSession(session: Session, beforeWrite: () => void): Session {
  return {
    ...session,
    append(message, selected) {
      beforeWrite();
      session.append(message, selected);
    },
    finish(...args) {
      beforeWrite();
      return session.finish(...args);
    },
    planCompaction(keepRecentTokens) {
      const plan = session.planCompaction(keepRecentTokens);
      return plan === undefined ? undefined : {
        ...plan,
        save(summary, tokensBefore, usage) {
          beforeWrite();
          plan.save(summary, tokensBefore, usage);
        },
      };
    },
  };
}

export async function executeTurn(adapter: ModelAdapter, request: ExecuteRequest, emit: (event: TurnEvent) => void) {
  const end = await execute(adapter, request, emit).catch((): TurnEnd => ({
    type: "rejected", error: "Turn interrupted. Check the session and workspace before retrying.", exitCode: 1,
  }));
  emit(end);
}
