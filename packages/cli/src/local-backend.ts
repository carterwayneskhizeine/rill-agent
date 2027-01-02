import { randomUUID } from "node:crypto";
import {
  existsSync, lstatSync, mkdirSync, readFileSync, realpathSync, renameSync, writeFileSync,
} from "node:fs";
import { dirname, join, resolve } from "node:path";
import { DEFAULT_COMPACTION_SETTINGS, generateSummaryWithUsage } from "@earendil-works/pi-coding-agent";
import { estimateTextTokens } from "@earendil-works/pi-ai/utils/estimate";
import type { ModelAdapter } from "../../ai/src/model.ts";
import { piAdapter } from "../../ai/src/pi-model.ts";
import { toTokenUsage } from "../../ai/src/model.ts";
import { contextSnapshot } from "../../agent/src/context.ts";
import type { SessionLocation, SessionView } from "../../agent/src/session.ts";
import {
  branchSession, hasSessionFile, listSessions, openSession, readSession, renameSession, sessionErrorMessage,
  transcriptSession, draftView,
} from "../../agent/src/local-session.ts";
import { executeLocalTurn } from "../../agent/src/local-execute.ts";
import { launchSettings } from "./settings.ts";
import { runtimePaths } from "./runtime-path.ts";
import type { ChatBackend, CompactRequest, PermissionTransport, TranscriptRow, TurnInput } from "./backend.ts";

type Draft = { id: string; name: string };
type WorkspaceRecord = { sessionId?: string; draft?: Draft };
type LocalState = { version: 1; workspaces: Record<string, WorkspaceRecord> };

function workspaceKey(location: SessionLocation) {
  return resolve(location.workspace ?? location.cwd ?? process.cwd());
}

function statePath() {
  return join(dirname(runtimePaths().database), "local-workspaces.json");
}

function readState(): LocalState {
  const file = statePath();
  const info = lstatSync(file, { throwIfNoEntry: false });
  if (!info) return { version: 1, workspaces: {} };
  if (!info.isFile() || info.nlink !== 1 || info.uid !== process.getuid?.() || info.mode & 0o077) {
    throw new Error("Use a private local workspace state file without links and with mode 600.");
  }
  try {
    const parsed = JSON.parse(readFileSync(file, "utf8")) as LocalState;
    if (parsed.version !== 1 || !parsed.workspaces || typeof parsed.workspaces !== "object") throw new Error();
    return parsed;
  } catch {
    throw new Error("Cannot read the local workspace session state.");
  }
}

function writeState(state: LocalState) {
  const file = statePath();
  const tmp = file + "." + process.pid + "." + randomUUID().slice(0, 8);
  const dir = dirname(file);
  if (!existsSync(dir)) mkdirSync(dir, { recursive: true, mode: 0o700 });
  writeFileSync(tmp, JSON.stringify(state), { mode: 0o600, flag: "wx" });
  renameSync(tmp, file);
}

function record(location: SessionLocation) {
  return readState().workspaces[workspaceKey(location)];
}

function updateRecord(location: SessionLocation, update: (current: WorkspaceRecord) => WorkspaceRecord) {
  const state = readState();
  const key = workspaceKey(location);
  state.workspaces[key] = update(state.workspaces[key] ?? {});
  writeState(state);
}

function remember(location: SessionLocation, sessionId: string) {
  updateRecord(location, () => ({ sessionId }));
}

function rememberDraft(location: SessionLocation, draft: Draft) {
  updateRecord(location, current => ({ ...current, draft }));
}

function clearDraft(location: SessionLocation) {
  updateRecord(location, current => {
    const { draft: _draft, ...rest } = current;
    return rest;
  });
}

function providerOf(model?: string) {
  return model?.split("/", 1)[0] ?? null;
}

function selectLocalModel(model: string | undefined, saved: string | undefined, settingsModel?: string) {
  return model ?? saved ?? settingsModel ?? process.env.RILL_MODEL ?? "deepseek/deepseek-flash";
}

export function createLocalBackend(adapter: ModelAdapter = piAdapter()): ChatBackend {
  function locationFor(options: TurnInput): SessionLocation {
    return {
      ...(options.cwd === undefined ? {} : { cwd: options.cwd }),
      ...(options.workspace === undefined || options.workspace === null ? {} : { workspace: options.workspace }),
    };
  }

  return {
    kind: "local",

    async main(location, signal) {
      signal?.throwIfAborted();
      const key = workspaceKey(location);
      const state = readState();
      const saved = state.workspaces[key];
      if (saved?.draft) return draftView(saved.draft.id, saved.draft.name);
      let id = saved?.sessionId;
      if (!id) {
        const sessions = await listSessions(location, signal);
        id = sessions[0]?.id;
        if (id) remember(location, id);
      }
      if (!id) return undefined;
      if (!hasSessionFile(id, location)) {
        const sessions = await listSessions(location, signal);
        const fallback = sessions[0]?.id;
        if (!fallback) return undefined;
        id = fallback;
        remember(location, id);
      }
      signal?.throwIfAborted();
      return readSession(id, location);
    },

    async list(location, signal) {
      return (await listSessions(location, signal)).map(session => ({
        ...session, modified: session.modified.toISOString(),
      }));
    },

    async read(id, location, signal) {
      signal?.throwIfAborted();
      const saved = record(location);
      if (saved?.draft?.id === id) return draftView(saved.draft.id, saved.draft.name);
      const view = await readSession(id, location);
      signal?.throwIfAborted();
      remember(location, id);
      return view;
    },

    async rename(id, location, name, signal) {
      signal?.throwIfAborted();
      if (id === undefined) {
        const draft = { id: randomUUID(), name };
        rememberDraft(location, draft);
        return draftView(draft.id, draft.name);
      }
      const saved = record(location);
      if (saved?.draft?.id === id) {
        const draft = { id, name };
        rememberDraft(location, draft);
        return draftView(draft.id, draft.name);
      }
      try {
        const view = await renameSession(id, location, name);
        signal?.throwIfAborted();
        remember(location, id);
        return view;
      } catch (error) {
        if (signal?.aborted) throw error;
        throw new Error(sessionErrorMessage(error));
      }
    },

    async transcript(id, location, signal): Promise<TranscriptRow[]> {
      signal?.throwIfAborted();
      try {
        const rows = await transcriptSession(id, location);
        signal?.throwIfAborted();
        return rows;
      } catch (error) {
        if (signal?.aborted) throw error;
        throw new Error(sessionErrorMessage(error));
      }
    },

    async branch(id, location, at, signal) {
      signal?.throwIfAborted();
      if (typeof at === "number") throw new Error("Use an entry ID from this local session.");
      try {
        const view = await branchSession(id, location, at);
        signal?.throwIfAborted();
        remember(location, view.id);
        return view;
      } catch (error) {
        if (signal?.aborted) throw error;
        throw new Error(sessionErrorMessage(error));
      }
    },

    async compact(id, location, request: CompactRequest, signal) {
      const settings = request.settings ?? launchSettings();
      let session;
      try {
        session = await openSession(id, location);
      } catch (error) {
        throw new Error(sessionErrorMessage(error));
      }
      try {
        const current = session.view;
        if (request.expectedProvider !== undefined &&
            request.expectedProvider !== providerOf(current.savedModel)) {
          throw new Error("The saved conversation changed provider. Use /resume before sending again.");
        }
        const model = selectLocalModel(request.model, current.savedModel, settings.model);
        const connection = adapter.open({ model, prompt: "", signal, sessionId: id });
        if ("error" in connection) throw new Error(connection.error);
        const plan = session.planCompaction(DEFAULT_COMPACTION_SETTINGS.keepRecentTokens);
        if (!plan) return { session: current, usage: undefined };
        const tokensBefore = contextSnapshot(current.messages, connection.selected.contextWindow,
          connection.selected.maxTokens, request.windowLimit).tokens;
        const window = Math.min(connection.selected.contextWindow, request.windowLimit ?? Infinity);
        const outputLimit = Math.min(connection.selected.maxTokens, Math.floor(window / 4));
        const summaryLimit = Math.min(outputLimit, Math.floor(window / 8), 2048);
        const instructions = request.prompt?.trim() ||
          "Aim for 180 words. Preserve goals, standing constraints, rejected options and reasons, user entry IDs, " +
          "verified results, failures and open work. Keep uncertain operations and their names under Blocked. " +
          "Never retry them without verification. Past reads are stale. Past grants are invalid.";
        let calls = 0;
        let inputTokens: number | undefined;
        let summaryUsage;
        try {
          const summary = await generateSummaryWithUsage(
            plan.earlier, connection.selected, undefined, undefined, undefined, signal,
            instructions, plan.previousSummary, "off", async (_model, context) => {
              signal.throwIfAborted();
              if (calls) throw new Error("Compaction call limit reached.");
              calls++;
              inputTokens = contextSnapshot(context.messages, connection.selected.contextWindow,
                connection.selected.maxTokens, request.windowLimit).tokens;
              if (inputTokens + summaryLimit + Math.ceil(window / 10) > window) {
                throw new Error("Summary request exceeds the context budget.");
              }
              const stream = connection.stream(context, { maxTokens: summaryLimit, cacheRetention: "none" });
              const response = await stream.result();
              summaryUsage = toTokenUsage(response.usage);
              signal.throwIfAborted();
              if (response.stopReason === "length" || response.usage.output > summaryLimit) {
                throw new Error("Summary exceeded its output budget.");
              }
              if (response.stopReason !== "stop") throw new Error("Summary request failed.");
              return stream;
            },
          );
          signal.throwIfAborted();
          if (!summary.text.trim()) throw new Error("Summary was empty.");
          if (estimateTextTokens(summary.text) > summaryLimit) throw new Error("Summary exceeded its output budget.");
          plan.save(summary.text, tokensBefore, summary.usage);
          const view = session.finalizeCompaction(summary.text, tokensBefore, summary.usage);
          const tokensAfter = contextSnapshot(view.messages, connection.selected.contextWindow,
            connection.selected.maxTokens, request.windowLimit).tokens + estimateTextTokens(summary.text);
          return {
            session: view,
            usage: {
              tokensBefore, tokensAfter, modelCalls: calls,
              ...(inputTokens === undefined ? {} : { inputTokens }),
              outputLimit: summaryLimit, ...(summaryUsage ? { usage: summaryUsage } : {}),
            },
          };
        } catch (error) {
          if (signal.aborted) throw new Error("Compaction cancelled.");
          const message = error instanceof Error && /^(Summary|Compaction)/.test(error.message)
            ? error.message : "Could not generate or save a summary.";
          throw new Error(message);
        }
      } finally {
        await session.close();
      }
    },

    async run(options: TurnInput, signal, emit, saved = true, permission?: PermissionTransport) {
      let settings;
      try {
        settings = launchSettings();
      } catch (error) {
        emit({
          type: "rejected", error: error instanceof Error ? error.message : "Invalid settings.", exitCode: 2,
        });
        return;
      }
      const location = locationFor(options);
      const current = saved ? record(location) : undefined;
      let id = options.fresh ? undefined : options.id;
      let createId: string | undefined;
      let createName: string | undefined;
      if (saved && id !== undefined && current?.draft?.id === id && !hasSessionFile(id, location)) {
        createId = current.draft.id;
        createName = current.draft.name;
        id = undefined;
      }
      let finished: SessionView | undefined;
      const wrapped = (event: Parameters<typeof emit>[0]) => {
        if (event.type === "finish" && event.session) finished = event.session;
        emit(event);
      };
      await executeLocalTurn(adapter, {
        ...options, id, settings, saved, signal,
        ...(createId === undefined ? {} : { createId }),
        ...(createName === undefined ? {} : { createName }),
      }, {
        ...(permission?.getMode ? { getMode: permission.getMode } : {}),
        ...(permission?.approve ? { approve: permission.approve } : {}),
      }, wrapped);
      if (saved && finished) remember(location, finished.id);
    },

    async newChat(location) {
      clearDraft(location);
    },
  };
}
