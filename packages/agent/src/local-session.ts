import { convertToLlm, findCutPoint, SessionManager, type SessionMessageEntry } from "@earendil-works/pi-coding-agent";
import type { Api, Message, Model, Usage } from "@earendil-works/pi-ai";
import fs, { closeSync, existsSync, fstatSync, lstatSync, mkdirSync, openSync, readdirSync, readSync, realpathSync, statSync } from "node:fs";
import { homedir } from "node:os";
import { basename, dirname, isAbsolute, join, relative, resolve, sep } from "node:path";
import lockfile from "proper-lockfile";
import { historyTools } from "./history.ts";
import type { CompactionReport } from "./context.ts";
import type { ModelResult, TokenUsage } from "../../ai/src/model.ts";
import {
  historicalMessage, type ConversationMessage, type SessionLocation, type SessionView, type TurnMetrics,
} from "./session.ts";

export type Session = Awaited<ReturnType<typeof openSession>>;

export class SessionError extends Error {}

export interface LocalSessionSummary {
  id: string;
  name?: string;
  modified: Date;
  messageCount: number;
  parent?: { conversationId: string };
}

export interface LocalTranscriptRow {
  at: string;
  role: ConversationMessage["role"];
  time: number;
  tool?: string;
  text: string;
  boundary?: boolean;
}

// Only shorten successful reads already selected for a summary. Pi otherwise
// keeps the beginning of a large result and loses the end.
function summaryMessage({ id, message }: { id: string; message: ConversationMessage }): ConversationMessage {
  if (message.role === "user" && typeof message.content === "string") {
    return { ...message, content: "[entry " + id + "] " + message.content };
  }
  if (message.role !== "toolResult" || message.toolName !== "read" || message.isError) return message;
  const [part] = message.content;
  if (message.content.length !== 1 || part?.type !== "text" || part.text.length <= 2000) return message;
  const text = "Past read succeeded (session entry " + id + "). " + part.text.slice(0, 192) +
    "\n[Middle omitted]\n" + part.text.slice(-192);
  return { ...message, content: [{ type: "text", text }] };
}

const turnEntry = "rill.turn";
const sessionId = /^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/;

// The file system the session lock uses. proper-lockfile removes whatever
// directory is at the lock path when a lock is released, at process exit
// included. A process that was stopped while another one took its session
// over must not remove that other lock: the other process would then stop
// with a lock error on its next check. This view remembers the modification
// time this process last set on each lock directory and lets a removal
// through only while the directory keeps that time. A stale directory this
// process never refreshed has no remembered time and is removed, as the
// library's stale check needs.
const lockFs = (() => {
  const remembered = new Map<string, number>();
  const remember = (path: string) => {
    try { remembered.set(path, statSync(path).mtimeMs); } catch { remembered.delete(path); }
  };
  const ours = (path: string): boolean => {
    const time = remembered.get(path);
    if (time === undefined) return true;
    try { return statSync(path).mtimeMs === time; } catch { return false; }
  };
  return {
    ...fs,
    mkdir(path: string, callback: (error: NodeJS.ErrnoException | null) => void) {
      fs.mkdir(path, error => { if (!error) remember(path); callback(error); });
    },
    utimes(path: string, atime: fs.TimeLike, mtime: fs.TimeLike,
        callback: (error: NodeJS.ErrnoException | null) => void) {
      fs.utimes(path, atime, mtime, error => { if (!error) remember(path); callback(error); });
    },
    rmdir(path: string, callback: (error: NodeJS.ErrnoException | null) => void) {
      if (!ours(path)) { queueMicrotask(() => callback(null)); return; }
      fs.rmdir(path, error => { if (!error) remembered.delete(path); callback(error); });
    },
    rmdirSync(path: string) {
      if (!ours(path)) return;
      fs.rmdirSync(path);
      remembered.delete(path);
    },
  };
})();

function contains(parent: string, path: string) {
  const part = relative(parent, path);
  return part !== ".." && !part.startsWith(".." + sep) && !isAbsolute(part);
}

export function sessionDirectory(workspace?: string, create = true) {
  const path = process.env.RILL_SESSION_DIR ?? join(homedir(), ".rill", "sessions");
  if (!isAbsolute(path)) throw new SessionError("Use an absolute path for RILL_SESSION_DIR.");
  const dir = resolve(path);
  if (!create && !existsSync(dir)) return dir;
  if (workspace && (contains(workspace, dir) || contains(dir, workspace))) {
    throw new SessionError("Use separate directories for sessions and the workspace.");
  }
  // Check the existing parent before mkdir can follow a link into another store.
  let parent = dir;
  while (!existsSync(parent) && parent !== dirname(parent)) parent = dirname(parent);
  if (realpathSync(parent) !== parent) throw new SessionError("Use a session directory without links.");
  if (create) mkdirSync(dir, { recursive: true, mode: 0o700 });
  const info = lstatSync(dir);
  if (!info.isDirectory() || realpathSync(dir) !== dir || info.uid !== process.getuid?.() || (info.mode & 0o077)) {
    throw new SessionError("Use a private session directory without links and with mode 700.");
  }
  // Pi discovery reads headers before filtering by ID. Never follow links or open a FIFO.
  for (const name of readdirSync(dir)) {
    if (!name.endsWith(".jsonl")) continue;
    const file = lstatSync(join(dir, name));
    if (!file.isFile() || file.nlink !== 1 || file.uid !== info.uid || (file.mode & 0o077)) {
      throw new SessionError("Use private session files without links and with mode 600.");
    }
  }
  return dir;
}

function parentSessionId(path?: string) {
  if (!path) return undefined;
  const match = basename(path).match(/([0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12})\.jsonl$/i);
  return match?.[1];
}

export async function listSessions({ cwd = process.cwd(), workspace }: SessionLocation = {},
    signal?: AbortSignal): Promise<LocalSessionSummary[]> {
  const dir = sessionDirectory(workspace, false);
  if (!existsSync(dir)) return [];
  const sessions = await SessionManager.list(cwd, dir, undefined, signal);
  return sessions.filter(s => sessionId.test(s.id)).map(({ id, name, modified, messageCount, parentSessionPath }) => {
    const parent = parentSessionId(parentSessionPath);
    return {
      id, ...(name ? { name } : {}), modified, messageCount,
      ...(parent ? { parent: { conversationId: parent } } : {}),
    };
  });
}

function conversational(entry: { type?: string; message?: { role?: string } }) {
  if (entry.type !== "message" || entry.message === undefined) return false;
  const role = entry.message.role;
  return role === "user" || role === "assistant" || role === "toolResult";
}

function checkedHistory(file: string, dir: string, id: string, interrupted = false) {
  // Pi accepts partial lines and skips malformed JSON. Never append to a torn
  // line or reconstruct a disconnected branch as a complete conversation.
  const fd = openSync(file, "r");
  try {
    const end = Buffer.alloc(1);
    const size = fstatSync(fd).size;
    if (!size || !readSync(fd, end, 0, 1, size - 1) || end[0] !== 10) {
      throw new SessionError("Incomplete session file. Check the transcript before retrying.");
    }
  } finally {
    closeSync(fd);
  }
  const manager = SessionManager.open(file, dir);
  if (manager.getSessionId() !== id) {
    throw new SessionError("Missing turn outcome. Check the transcript and workspace before retrying.");
  }
  const entries = manager.getEntries();
  if (!interrupted) {
    let lastTurn = -1;
    let lastMessage = -1;
    let firstMessage: { role?: string; stopReason?: string } | undefined;
    let hasTurn = false;
    for (let index = 0; index < entries.length; index++) {
      const entry = entries[index];
      if (entry.type === "custom" && entry.customType === turnEntry) { hasTurn = true; lastTurn = index; }
      if (conversational(entry)) {
        if (firstMessage === undefined) firstMessage = (entry as { message?: { role?: string; stopReason?: string } }).message;
        lastMessage = index;
      }
    }
    if (lastMessage >= 0 && lastTurn < lastMessage) {
      // A native Pi session written before Rill added turn outcomes is still
      // readable when it ends at a completed assistant reply or tool result.
      const message = (entries[lastMessage] as { message?: { role?: string; stopReason?: string } }).message;
      const cleanLegacy = !hasTurn && firstMessage !== undefined &&
        (message?.role === "toolResult" || (message?.role === "assistant" &&
          message.stopReason !== "toolUse" && message.stopReason !== "error" &&
          message.stopReason !== "aborted" && message.stopReason !== "pending"));
      if (!cleanLegacy) {
        throw new SessionError("Missing turn outcome. Check the transcript and workspace before retrying.");
      }
    }
  }
  let parent: string | null = null;
  for (const entry of entries) {
    if (entry.parentId !== parent || manager.getEntry(entry.id) !== entry) {
      throw new SessionError("Broken session history. Check the transcript before retrying.");
    }
    parent = entry.id;
  }
  return manager;
}

export function sessionErrorMessage(error: unknown) {
  if (error instanceof SessionError) return error.message;
  if (error instanceof Error && "code" in error && error.code === "ELOCKED") {
    return "This conversation already has a running turn.";
  }
  return "Cannot open session. Check permissions and transcript integrity.";
}

function sessionFile(id: string, { cwd = process.cwd(), workspace }: SessionLocation): string | undefined {
  if (!sessionId.test(id)) return undefined;
  const file = SessionManager.findById(cwd, id, sessionDirectory(workspace));
  return file !== undefined && existsSync(file) ? file : undefined;
}

export function hasSessionFile(id: string, location: SessionLocation = {}): boolean {
  return sessionFile(id, location) !== undefined;
}

function transcriptRows(manager: SessionManager): LocalTranscriptRow[] {
  const rows: LocalTranscriptRow[] = [];
  for (const entry of manager.getEntries()) {
    if (entry.type !== "message") continue;
    const message = entry.message;
    if (message.role !== "user" && message.role !== "assistant" && message.role !== "toolResult") continue;
    const safe = historicalMessage(message);
    const text = typeof safe.content === "string" ? safe.content :
      safe.content.flatMap(part => part.type === "text" ? [part.text] : []).join("\n");
    const assistant = message.role === "assistant";
    const boundary = assistant && !message.content.some(part => part.type === "toolCall") &&
      (message.stopReason === "stop" || message.stopReason === "length");
    rows.push({
      at: entry.id, role: message.role, time: message.timestamp,
      ...(message.role === "toolResult" ? { tool: message.toolName } : {}),
      text, ...(boundary ? { boundary: true } : {}),
    });
  }
  return rows;
}

export async function readSession(id: string, location: SessionLocation): Promise<SessionView> {
  if (id !== undefined && !sessionId.test(id)) throw new SessionError("Use a full ID from --list-sessions.");
  const dir = sessionDirectory(location.workspace);
  const file = sessionFile(id, location);
  if (!file) throw new SessionError("Unknown session. Run --list-sessions in the original directory.");
  const manager = checkedHistory(file, dir, id, true);
  return buildView(manager).view;
}

function buildView(manager: SessionManager) {
  const { entries, messages, model } = manager.buildSessionProjection();
  const previous = messages.find(m => m.role === "compactionSummary");
  const history: (SessionMessageEntry & { message: ConversationMessage })[] = [];
  for (const { sourceEntry, messages } of entries) {
    if (sourceEntry.type !== "message") continue;
    for (const message of messages) {
      if (message.role === "user" || message.role === "assistant" || message.role === "toolResult") {
        history.push({ ...sourceEntry, message });
      }
    }
  }
  const active = history.map(entry => entry.message);
  const savedModel = model ? model.provider + "/" + model.modelId : undefined;
  const last = manager.getLeafEntry();
  const turn = last?.type === "custom" && last.customType === turnEntry
    ? last.data as { usage?: TokenUsage; reason?: string; elapsedMs?: number;
      modelCalls?: number; toolCalls?: number } | undefined : undefined;
  const name = manager.getSessionName();
  const view: SessionView = {
    id: manager.getSessionId(), ...(name ? { name } : {}), revision: manager.getLeafId() ?? null, savedModel,
    messages: active, summary: previous?.summary, usage: turn?.usage,
    ...(turn?.reason === undefined ? {} : { reason: turn.reason }),
    ...(turn?.elapsedMs === undefined ? {} : { elapsedMs: turn.elapsedMs }),
    ...(turn?.modelCalls === undefined ? {} : { modelCalls: turn.modelCalls }),
    ...(turn?.toolCalls === undefined ? {} : { toolCalls: turn.toolCalls }),
  };
  return { view, history, previous, active, model };
}

function emptyView(id: string, name?: string): SessionView {
  return { id, ...(name ? { name } : {}), revision: null, messages: [] };
}

export async function draftView(id: string, name?: string) {
  return emptyView(id, name);
}

export async function renameSession(id: string, location: SessionLocation, name: string) {
  if (id !== undefined && !sessionId.test(id)) throw new SessionError("Use a full ID from --list-sessions.");
  const dir = sessionDirectory(location.workspace);
  const file = sessionFile(id, location);
  if (!file) throw new SessionError("Unknown session. Run --list-sessions in the original directory.");
  const release = await lockfile.lock(file, { realpath: false, fs: lockFs });
  try {
    const manager = checkedHistory(file, dir, id);
    manager.appendSessionInfo(name);
    return buildView(manager).view;
  } finally {
    await release();
  }
}

export async function transcriptSession(id: string, location: SessionLocation): Promise<LocalTranscriptRow[]> {
  if (id !== undefined && !sessionId.test(id)) throw new SessionError("Use a full ID from --list-sessions.");
  const dir = sessionDirectory(location.workspace);
  const file = sessionFile(id, location);
  if (!file) throw new SessionError("Unknown session. Run --list-sessions in the original directory.");
  const manager = checkedHistory(file, dir, id);
  return transcriptRows(manager);
}

export async function branchSession(id: string, location: SessionLocation, at?: string): Promise<SessionView> {
  if (!sessionId.test(id)) throw new SessionError("Use a full ID from --list-sessions.");
  const dir = sessionDirectory(location.workspace);
  const file = sessionFile(id, location);
  if (!file) throw new SessionError("Unknown session. Run --list-sessions in the original directory.");
  const release = await lockfile.lock(file, { realpath: false, fs: lockFs });
  try {
    const manager = checkedHistory(file, dir, id);
    const rows = transcriptRows(manager);
    const candidates = at === undefined ? rows.filter(row => row.boundary) : rows.filter(row => row.at === at && row.boundary);
    const selected = at === undefined ? candidates.at(-1) : candidates[0];
    if (!selected) throw new SessionError("Choose a completed assistant reply.");
    const sourceEntries = manager.getEntries();
    const sourceIndex = sourceEntries.findIndex(entry => entry.id === selected.at);
    const sourceTurn = sourceEntries.slice(sourceIndex + 1).find(entry =>
      entry.type === "custom" && entry.customType === turnEntry) as { data?: unknown } | undefined;
    const branchFile = manager.createBranchedSession(selected.at);
    if (!branchFile) throw new SessionError("Cannot create a branch from this reply.");
    const branch = SessionManager.open(branchFile, dir);
    branch.appendCustomEntry(turnEntry, sourceTurn?.data ?? { turn: "branch", reason: "stop" });
    return buildView(branch).view;
  } finally {
    await release();
  }
}

export async function openSession(id?: string, { cwd = process.cwd(), workspace, waitForLock = false, createId, name }:
    SessionLocation & { waitForLock?: boolean; createId?: string; name?: string } = {}) {
  if (id !== undefined && !sessionId.test(id)) throw new SessionError("Use a full ID from --list-sessions.");
  const dir = sessionDirectory(workspace);
  const created = id ? undefined : SessionManager.create(cwd, dir, createId ? { id: createId } : undefined);
  if (created && name) created.appendSessionInfo(name);
  const file = id ? sessionFile(id, { cwd, workspace }) : created?.getSessionFile();
  if (!file) throw new SessionError("Unknown session. Run --list-sessions in the original directory.");

  // Lock before loading the active leaf and keep the lock through the last append.
  const close = waitForLock ? await waitForSessionLock(file) :
    await lockfile.lock(file, { realpath: false, fs: lockFs });
  try {
    const manager = created ?? checkedHistory(file, dir, id!);
    // Snapshot only the projected history before the loop appends this turn.
    // Keep entry IDs for the cut without reviving omitted or replaced content.
    const build = () => buildView(manager);
    const initial = build();
    const { view, previous, model } = initial;
    const history = initial.history.map(entry => ({ ...entry, message: historicalMessage(entry.message) }));
    const active = history.map(entry => entry.message);
    let userId: string | undefined;
    let answered = false;
    return {
      view, close,
      historyTools: historyTools(view.summary, () => manager.getEntries()),
      history: convertToLlm(previous ? [previous, ...active] : active),
      planCompaction(keepRecentTokens: number) {
        if (!history.length) return;
        // Pi's cut can be inside a turn. Advance past the turn that crosses
        // the retention budget so every retained batch starts with its user.
        let cut = findCutPoint(history, 0, history.length, keepRecentTokens).firstKeptEntryIndex;
        do { cut++; } while (cut < history.length && history[cut].message.role !== "user");
        const firstKeptId = history[cut]?.id ?? manager.getLeafId() ?? userId;
        if (!firstKeptId) return;
        return {
          earlier: history.slice(0, cut).map(summaryMessage), previousSummary: previous?.summary,
          preview(summary: string, tokensBefore: number) {
            return convertToLlm([
              { role: "compactionSummary", summary, tokensBefore, timestamp: Date.now() },
              ...active.slice(cut),
            ]);
          },
          save(summary: string, tokensBefore: number, usage: Usage) {
            manager.appendCompaction(summary, firstKeptId, tokensBefore, undefined, false, usage);
          },
        };
      },
      append(message: ConversationMessage, selected: Model<Api>) {
        if (message.role === "user") {
          if (model?.provider !== selected.provider || model.modelId !== selected.id) {
            manager.appendModelChange(selected.provider, selected.id);
          }
          userId = manager.appendMessage(message);
        } else {
          manager.appendMessage(message);
          answered = true;
        }
      },
      finish(turn: string, reason: ModelResult["reason"], compaction?: CompactionReport,
          usage?: TokenUsage, metrics: TurnMetrics = {}, options: { keepPrompt?: boolean } = {}): SessionView | undefined {
        if (!userId) return;
        // An unanswered request must not become a new instruction on resume,
        // except a batch refusal where the prompt remains the visible cause.
        if (!answered && !options.keepPrompt) manager.appendContextEdit(userId, null);
        manager.appendCustomEntry(turnEntry, { turn, reason, compaction, usage, ...metrics });
        return build().view;
      },
      finalizeCompaction(summary: string, tokensBefore: number, usage: Usage): SessionView {
        manager.appendCustomEntry(turnEntry, { turn: "compact", reason: "stop" });
        return build().view;
      },
    };
  } catch (error) {
    await close();
    throw error;
  }
}

export async function withSessionLock<T>(id: string, location: SessionLocation, use: (file: string, dir: string) => Promise<T>):
    Promise<T> {
  if (!sessionId.test(id)) throw new SessionError("Use a full ID from --list-sessions.");
  const dir = sessionDirectory(location.workspace);
  const file = sessionFile(id, location);
  if (!file) throw new SessionError("Unknown session. Run --list-sessions in the original directory.");
  const release = await lockfile.lock(file, { realpath: false, fs: lockFs });
  try {
    return await use(file, dir);
  } finally {
    await release();
  }
}

async function waitForSessionLock(file: string) {
  const deadline = Date.now() + 12_000;
  for (;;) {
    try {
      return await lockfile.lock(file, { realpath: false, fs: lockFs });
    } catch (error) {
      if ((error as { code?: string }).code !== "ELOCKED" || Date.now() > deadline) throw error;
      await new Promise(resolve => setTimeout(resolve, 250));
    }
  }
}
