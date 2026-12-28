import { convertToLlm, findCutPoint, SessionManager, type SessionMessageEntry } from "@earendil-works/pi-coding-agent";
import type { Api, Message, Model, Usage } from "@earendil-works/pi-ai";
import fs, { closeSync, existsSync, fstatSync, lstatSync, mkdirSync, openSync, readdirSync, readSync, realpathSync, statSync } from "node:fs";
import { homedir } from "node:os";
import { dirname, isAbsolute, join, relative, resolve, sep } from "node:path";
import lockfile from "proper-lockfile";
import { historyTools } from "./history.ts";
import type { CompactionReport } from "./context.ts";
import type { ModelResult, TokenUsage } from "../../ai/src/model.ts";

export type ConversationMessage = Exclude<Message, { role: "system" }>;

export type Session = Awaited<ReturnType<typeof openSession>>;

export interface SessionLocation {
  cwd?: string;
  workspace?: string;
}

export interface SessionState {
  id: string;
  revision: string | null;
  savedModel?: string;
}

export interface SessionView extends SessionState {
  messages: ConversationMessage[];
  summary?: string;
  usage?: TokenUsage;
  reason?: string;
  elapsedMs?: number;
  modelCalls?: number;
  toolCalls?: number;
}

export interface TurnMetrics {
  elapsedMs?: number;
  modelCalls?: number;
  toolCalls?: number;
}

export class SessionError extends Error {}

// Keep original tool output for local history and the TUI. Only the current
// turn may send loaded Skill text to the model; preserve historical call pairs.
function historicalMessage(message: ConversationMessage): ConversationMessage {
  if (message.role === "toolResult" && message.toolName === "history") {
    return { ...message, content: [{ type: "text", text: "Earlier history lookup omitted." }] };
  }
  if (message.role !== "toolResult" || message.toolName !== "skill" || message.isError) return message;
  return {
    ...message,
    content: [{ type: "text", text: "Skill content from an earlier turn is omitted. Load the current Skill again if needed." }],
  };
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

export function sessionHistory(view: Pick<SessionView, "messages" | "summary">): Message[] {
  const summary = view.summary === undefined ? undefined : {
    role: "compactionSummary" as const, summary: view.summary, tokensBefore: 0, timestamp: 0,
  };
  const history = view.messages.map(historicalMessage);
  return convertToLlm(summary ? [summary, ...history] : history);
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

function directory(workspace?: string) {
  const path = process.env.RILL_SESSION_DIR ?? join(homedir(), ".rill", "sessions");
  if (!isAbsolute(path)) throw new SessionError("Use an absolute path for RILL_SESSION_DIR.");
  const dir = resolve(path);
  if (workspace && (contains(workspace, dir) || contains(dir, workspace))) {
    throw new SessionError("Use separate directories for sessions and the workspace.");
  }
  // Check the existing parent before mkdir can follow a link into another store.
  let parent = dir;
  while (!existsSync(parent) && parent !== dirname(parent)) parent = dirname(parent);
  if (realpathSync(parent) !== parent) throw new SessionError("Use a session directory without links.");
  mkdirSync(dir, { recursive: true, mode: 0o700 });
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

export async function listSessions({ cwd = process.cwd(), workspace }: SessionLocation = {}, signal?: AbortSignal) {
  const sessions = await SessionManager.list(cwd, directory(workspace), undefined, signal);
  return sessions.filter(s => sessionId.test(s.id)).map(({ id, modified, messageCount }) =>
    ({ id, modified, messageCount }));
}

function resume(file: string, dir: string, id: string) {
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
  const last = manager.getLeafEntry();
  if (manager.getSessionId() !== id || last?.type !== "custom" || last.customType !== turnEntry) {
    throw new SessionError("Missing turn outcome. Check the transcript and workspace before retrying.");
  }
  let parent: string | null = null;
  for (const entry of manager.getEntries()) {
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
    return "Session is busy. Wait for the current turn to finish.";
  }
  return "Cannot open session. Check permissions and transcript integrity.";
}

export async function readSession(id: string, location: SessionLocation) {
  const session = await openSession(id, location);
  try {
    return session.view;
  } finally {
    await session.close();
  }
}

// ---------------------------------------------------------------- task repair

// The recovery result for one interrupted tool call, keyed by call ID.
export interface RecoveryResults {
  /** The text the repaired session shows as the call's result. */
  result(callId: string, toolName: string): string | undefined;
  /** True when the call had ended normally before the process exited. */
  ended(callId: string): boolean;
}

// Take the session lock with bounded retries. A lock left by a process that
// died mid-turn stops refreshing and is taken over by the library's own
// stale check once its age passes the stale time; retrying until then
// avoids failing a repair that races a just-killed owner. A live holder
// keeps refreshing, so the retries end with ELOCKED and the caller reports
// a busy session instead of taking a live lock over.
async function waitForSessionLock(file: string, requireCurrent?: () => void) {
  const deadline = Date.now() + 12_000;
  for (;;) {
    requireCurrent?.();
    try {
      return await lockfile.lock(file, { realpath: false, fs: lockFs });
    } catch (error) {
      if ((error as { code?: string }).code !== "ELOCKED" || Date.now() > deadline) throw error;
      await new Promise(resolve => setTimeout(resolve, 250));
    }
  }
}

// True when the file of a saved session exists. A process records the
// session when it opens and writes the file with the turn's first entry: a
// process that exits in between leaves a session ID without a file, which no
// later attempt can open.
export function hasSessionFile(id: string, { cwd = process.cwd(), workspace }: SessionLocation = {}): boolean {
  return sessionFile(id, { cwd, workspace }) !== undefined;
}

function sessionFile(id: string, { cwd = process.cwd(), workspace }: SessionLocation): string | undefined {
  if (!sessionId.test(id)) return undefined;
  const file = SessionManager.findById(cwd, id, directory(workspace));
  return file !== undefined && existsSync(file) ? file : undefined;
}

// Repair the linked session of a task whose process exited mid-turn, so the
// next attempt can open it through the ordinary `openSession` path. Appends
// one result per unanswered tool call of the interrupted turn, omits the
// turn's prompt when it received no reply, and closes the turn with an
// `error` outcome. Nothing is changed when the session is already clean: a
// last entry that is a turn outcome means the process exited after the turn,
// and a second repair must not append a duplicate outcome.
export async function withSessionRepair<T>(id: string | undefined, location: SessionLocation,
    requireCurrent: () => void,
    use: (repair: (results: RecoveryResults) => void) => Promise<T>): Promise<T> {
  if (id !== undefined && !sessionId.test(id)) throw new SessionError("Use a full session ID from the task record.");
  const file = id === undefined ? undefined : sessionFile(id, location);
  if (id === undefined || file === undefined) return use(() => {});
  const release = await waitForSessionLock(file, requireCurrent);
  try {
    return await use(results => repairInterruptedSession(file, id, location, results));
  } finally {
    await release();
  }
}

function repairInterruptedSession(file: string, id: string, location: SessionLocation, results: RecoveryResults) {
  const manager = SessionManager.open(file, directory(location.workspace));
  if (manager.getSessionId() !== id) throw new SessionError("The session file holds another ID.");
  const entries = manager.getEntries();
  let parent: string | null = null;
  for (const entry of entries) {
    if (entry.parentId !== parent || manager.getEntry(entry.id) !== entry) {
      throw new SessionError("Broken session history. Check the transcript before repairing.");
    }
    parent = entry.id;
  }
  const leaf = manager.getLeafEntry();
  if (leaf?.type === "custom" && leaf.customType === turnEntry) return; // Already clean.
  // Entries after the last turn outcome all belong to the interrupted turn.
  let outcomeIndex = -1;
  for (let index = entries.length - 1; index >= 0; index--) {
    const entry = entries[index];
    if (entry.type === "custom" && entry.customType === turnEntry) { outcomeIndex = index; break; }
  }
  const openEntries = entries.slice(outcomeIndex + 1);
  const answered = new Set(entries.map(entry =>
    entry.type === "message" && entry.message.role === "toolResult" ? entry.message.toolCallId : undefined));
  const pairs = new Map<string, { name: string; ended: boolean }>();
  let promptId: string | undefined;
  let replied = false;
  for (const entry of openEntries) {
    if (entry.type !== "message") continue;
    const message = entry.message;
    if (message.role === "assistant") {
      replied = true;
      for (const part of message.content) {
        if (part.type === "toolCall") pairs.set(part.id, { name: part.name, ended: false });
      }
    }
    if (message.role === "toolResult") {
      replied = true;
      const pair = pairs.get(message.toolCallId);
      if (pair) pair.ended = true;
    }
    if (message.role === "user" && promptId === undefined) promptId = entry.id;
  }
  // finish() omits a prompt only when nothing answered it. The same rule
  // here: a crash after the assistant's tool-use message was saved keeps
  // the prompt, and the appended results extend that turn.
  if (promptId !== undefined && !replied) manager.appendContextEdit(promptId, null);
  for (const [callId, call] of pairs) {
    if (answered.has(callId)) continue; // A result already reached the file.
    const text = results.result(callId, call.name) ??
      "The process exited before this call changed any file.";
    manager.appendMessage({
      role: "toolResult", toolCallId: callId, toolName: call.name,
      content: [{ type: "text", text }], isError: !results.ended(callId), timestamp: Date.now(),
    });
  }
  manager.appendCustomEntry(turnEntry, { turn: "recovery", reason: "error", interrupted: true });
}

export async function openSession(id?: string, { cwd = process.cwd(), workspace, waitForLock = false }:
    SessionLocation & { waitForLock?: boolean } = {}) {
  if (id !== undefined && !sessionId.test(id)) throw new SessionError("Use a full ID from --list-sessions.");
  const dir = directory(workspace);
  const created = id ? undefined : SessionManager.create(cwd, dir);
  const file = id ? SessionManager.findById(cwd, id, dir) : created?.getSessionFile();
  if (!file) throw new SessionError("Unknown session. Run --list-sessions in the original directory.");

  // Lock before loading the active leaf and keep the lock through the last append.
  const close = waitForLock ? await waitForSessionLock(file) :
    await lockfile.lock(file, { realpath: false, fs: lockFs });
  try {
    const manager = created ?? resume(file, dir, id!);
    // Snapshot only the projected history before the loop appends this turn.
    // Keep entry IDs for the cut without reviving omitted or replaced content.
    const build = () => {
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
      const view: SessionView = {
        id: manager.getSessionId(), revision: manager.getLeafId(), savedModel,
        messages: active, summary: previous?.summary, usage: turn?.usage,
        ...(turn?.reason === undefined ? {} : { reason: turn.reason }),
        ...(turn?.elapsedMs === undefined ? {} : { elapsedMs: turn.elapsedMs }),
        ...(turn?.modelCalls === undefined ? {} : { modelCalls: turn.modelCalls }),
        ...(turn?.toolCalls === undefined ? {} : { toolCalls: turn.toolCalls }),
      };
      return { view, history, previous, active, model };
    };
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
        if (!userId || !history.length) return;
        // Pi's cut can be inside a turn. Advance past the turn that crosses
        // the retention budget so every retained batch starts with its user.
        let cut = findCutPoint(history, 0, history.length, keepRecentTokens).firstKeptEntryIndex;
        do { cut++; } while (cut < history.length && history[cut].message.role !== "user");
        const firstKeptId = history[cut]?.id ?? userId;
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
          usage?: TokenUsage, metrics: TurnMetrics = {}): SessionView | undefined {
        if (!userId) return;
        // An unanswered request must not become a new instruction on resume.
        if (!answered) manager.appendContextEdit(userId, null);
        manager.appendCustomEntry(turnEntry, { turn, reason, compaction, usage, ...metrics });
        return build().view;
      },
    };
  } catch (error) {
    await close();
    throw error;
  }
}
