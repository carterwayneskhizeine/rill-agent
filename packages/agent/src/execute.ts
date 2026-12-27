import { randomUUID } from "node:crypto";
import { realpathSync } from "node:fs";
import type { FileHandle } from "node:fs/promises";
import type { AgentTool } from "@earendil-works/pi-agent-core";
import type { ModelAdapter } from "../../ai/src/model.ts";
import { openWorkspace } from "../../tools/src/workspace.ts";
import type { Session, SessionView } from "./session.ts";
import { runTurn, type TurnProgress } from "./turn.ts";

export interface TurnWorkspace {
  root: FileHandle;
  tools: readonly AgentTool<any>[];
  write: boolean;
  commands: readonly string[];
}

interface ExecuteRequest {
  prompt: string;
  model?: string;
  signal: AbortSignal;
  windowLimit?: number;
  workspace?: TurnWorkspace;
  session?: { id?: string; cwd?: string; expectedProvider?: string | null };
}

export type TurnReport = Awaited<ReturnType<typeof runTurn>> & {
  turn: string;
  sessionId?: string;
  model: string;
  elapsedMs: number;
};

type TurnEnd =
  | { type: "finish"; report: TurnReport; session?: SessionView }
  | { type: "rejected"; error: string; exitCode: 1 | 2 };

export type TurnEvent = TurnProgress | TurnEnd | { type: "start"; model: string; session?: SessionView };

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

export async function prepareWorkspace(path: string, write = false, commands: readonly string[] = []): Promise<TurnWorkspace> {
  const root = await openWorkspace(path);
  try {
    const { workspaceTools } = await import("../../tools/src/index.ts");
    return { root, tools: workspaceTools(root, write, commands), write, commands };
  } catch (error) {
    await root.close();
    throw error;
  }
}

async function execute(adapter: ModelAdapter, request: ExecuteRequest, emit: (event: TurnEvent) => void): Promise<TurnEnd> {
  const turn = randomUUID();
  const start = performance.now();
  let session: Session | undefined;
  try {
    if (request.session) {
      const { openSession, sessionErrorMessage } = await import("./session.ts");
      try {
        session = await openSession(request.session.id, {
          cwd: request.session.cwd,
          workspace: request.workspace && workspacePath(request.workspace.root),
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
    }
    const model = selectModel(request.model, session?.view.savedModel);
    if (!adapter.list().includes(model)) return { type: "rejected", error: modelSelectionError, exitCode: 2 };
    emit({ type: "start", model, session: session?.view });
    const result = await runTurn(adapter, {
      model, prompt: request.prompt, systemPrompt: process.env.RILL_SYSTEM_PROMPT,
      sessionId: session?.view.id ?? turn, signal: request.signal, session, windowLimit: request.windowLimit,
    }, emit, request.workspace?.tools);
    const elapsedMs = Math.round(performance.now() - start);
    const saved = session?.finish(turn, result.reason, result.compaction, result.usage, {
      elapsedMs, modelCalls: result.modelCalls, toolCalls: result.toolCalls,
    });
    return { type: "finish", session: saved, report: {
      turn, sessionId: result.modelCalls ? session?.view.id : undefined, model,
      elapsedMs, ...result,
    } };
  } finally {
    await session?.close();
  }
}

export async function executeTurn(adapter: ModelAdapter, request: ExecuteRequest, emit: (event: TurnEvent) => void) {
  const end = await execute(adapter, request, emit).catch((): TurnEnd => ({
    type: "rejected", error: "Turn interrupted. Check the session and workspace before retrying.", exitCode: 1,
  }));
  emit(end);
}
