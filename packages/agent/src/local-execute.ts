import { randomUUID } from "node:crypto";
import { toToolDeclaration } from "@earendil-works/pi-ai";
import type { ModelAdapter } from "../../ai/src/model.ts";
import {
  createPermissionGate, type PermissionApprover, type PermissionMode,
} from "../../tools/src/permissions.ts";
import { buildTurnSystemPrompt } from "./system-prompt.ts";
import {
  modelSelectionError, prepareWorkspace, workspacePath,
  type TurnEvent, type TurnReport, type TurnWorkspace,
} from "./execute.ts";
import { openSession, sessionErrorMessage, type Session } from "./local-session.ts";
import {
  configuredSkillDirs, loadSkillBody, loadTurnResources, resourceSummary,
  type SelectedSkill,
} from "./resources.ts";
import { createSkillTool } from "./skill-tool.ts";
import { connectMcp, type McpStatus } from "./mcp.ts";
import { isBatchRefusal, runTurn } from "./local-turn.ts";
import type { LaunchSettings, TurnOptions } from "./conversation.ts";
import type { SessionView } from "./session.ts";

export interface LocalTurnOptions extends Omit<TurnOptions, "settings"> {
  settings: LaunchSettings;
  signal: AbortSignal;
  saved?: boolean;
  useSavedModel?: boolean;
  waitForLock?: boolean;
  createId?: string;
  createName?: string;
}

export interface LocalPermission {
  getMode?: () => PermissionMode;
  approve?: PermissionApprover;
}

async function execute(adapter: ModelAdapter, request: LocalTurnOptions,
    permission: LocalPermission, emit: (event: TurnEvent) => void): Promise<{ type: "finish"; report: TurnReport; session?: SessionView } |
    { type: "rejected"; error: string; exitCode: 1 | 2 }> {
  const turn = randomUUID();
  const start = performance.now();
  let workspace: TurnWorkspace | undefined;
  let session: Session | undefined;
  let mcp: Awaited<ReturnType<typeof connectMcp>> | undefined;
  let status: McpStatus | undefined;
  try {
    if (request.workspace) {
      try {
        workspace = await prepareWorkspace(request.workspace, request.write ?? false, request.commands ?? [],
          undefined, request.permissionMode === undefined ? {} : { permissionMode: request.permissionMode });
      } catch {
        return { type: "rejected", error: "Cannot open workspace. Use an existing Linux directory that does not contain ~/.rill.", exitCode: 2 };
      }
    }
    const workspaceView = workspace && {
      root: workspace.root, path: workspacePath(workspace.root), write: workspace.write,
    };
    const saved = request.saved !== false;
    if (saved) {
      try {
        session = await openSession(request.createId ? undefined : request.id, {
          cwd: request.cwd ?? process.cwd(),
          workspace: workspaceView?.path,
          waitForLock: request.waitForLock,
          ...(request.createId === undefined ? {} : { createId: request.createId }),
          ...(request.createName === undefined ? {} : { name: request.createName }),
        });
      } catch (error) {
        return { type: "rejected", error: sessionErrorMessage(error), exitCode: 2 };
      }
      if (request.expectedProvider !== undefined &&
          request.expectedProvider !== modelProviderOf(session.view.savedModel)) {
        return { type: "rejected", error: "The saved conversation changed provider. Use /resume before sending again.", exitCode: 2 };
      }
    }
    const model = optionsModel(request, session?.view.savedModel);
    if (!adapter.list().includes(model)) return { type: "rejected", error: modelSelectionError, exitCode: 2 };
    const resources = loadTurnResources({
      ...(workspaceView ? { workspace: workspaceView } : {}),
      trustProject: request.trustProject === true,
      extraDirs: configuredSkillDirs(request.settings.skillDirs),
    });
    let selected: SelectedSkill | undefined;
    if (request.selectedSkill !== undefined) {
      const skill = resources.skills.skills.find(item => item.name === request.selectedSkill);
      if (!skill) {
        return { type: "rejected", error: "The selected Skill is unavailable.", exitCode: 2 };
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
    const systemPrompt = buildTurnSystemPrompt(model, resources, selected, workspaceView, request.settings.systemPrompt);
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
    const gate = createPermissionGate({
      initial: request.permissionMode ?? "legacy",
      legacy: { write: request.write ?? false, commands: request.commands ?? [] },
      ...(permission.getMode ? { getMode: permission.getMode } : {}),
      ...(permission.approve ? { approve: permission.approve } : {}),
    });
    const result = await runTurn(adapter, {
      model, prompt: request.prompt, systemPrompt,
      maxCalls: request.settings.maxCalls,
      sessionId: session?.view.id ?? turn, signal: request.signal, session, windowLimit: request.windowLimit,
      gate, onStart: () => emit({ type: "start", model, session: session?.view }),
    }, emit, workspace?.tools ?? [],
    [...skillTools, ...(session?.historyTools ?? []), ...(mcp?.tools ?? [])]);
    await mcp?.close();
    mcp = undefined;
    const elapsedMs = Math.round(performance.now() - start);
    const savedView = session?.finish(turn, result.reason, result.compaction, result.usage, {
      elapsedMs, modelCalls: result.modelCalls, toolCalls: result.toolCalls,
    }, { keepPrompt: isBatchRefusal(result.error) });
    return {
      type: "finish", session: savedView,
      report: {
        turn, sessionId: result.modelCalls ? session?.view.id : undefined,
        model, elapsedMs, ...result, ...(status ? { mcp: status } : {}),
        resources: resourceSummary(resources, selected?.skill.name),
      },
    };
  } finally {
    try { await mcp?.close(); } finally {
      try { await session?.close(); } finally { await workspace?.root.close(); }
    }
  }
}

function optionsModel(request: LocalTurnOptions, savedModel?: string) {
  return request.model ?? (request.useSavedModel === false ? undefined : savedModel) ??
    request.settings.model ?? process.env.RILL_MODEL ?? "deepseek/deepseek-flash";
}

function modelProviderOf(model?: string) {
  return model?.split("/", 1)[0] ?? null;
}

export async function executeLocalTurn(adapter: ModelAdapter, request: LocalTurnOptions,
    permission: LocalPermission, emit: (event: TurnEvent) => void) {
  let end: Awaited<ReturnType<typeof execute>>;
  try {
    end = await execute(adapter, request, permission, emit);
  } catch {
    end = { type: "rejected", error: "Turn interrupted. Check the session and workspace before retrying.", exitCode: 1 };
  }
  emit(end);
}
