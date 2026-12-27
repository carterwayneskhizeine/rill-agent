import { SessionManager } from "@earendil-works/pi-coding-agent";
import type { Api, Message, Model } from "@earendil-works/pi-ai";
import { closeSync, existsSync, fstatSync, lstatSync, mkdirSync, openSync, readdirSync, readSync, realpathSync } from "node:fs";
import { homedir } from "node:os";
import { dirname, isAbsolute, join, relative, resolve, sep } from "node:path";
import lockfile from "proper-lockfile";
import type { ModelResult } from "../../ai/src/model.ts";

export type ConversationMessage = Exclude<Message, { role: "system" }>;

export type Session = Awaited<ReturnType<typeof openSession>>;

export class SessionError extends Error {}

const turnEntry = "rill.turn";
const sessionId = /^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/;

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

export async function listSessions() {
  const sessions = await SessionManager.list(process.cwd(), directory());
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

export async function openSession(id?: string, workspace?: string) {
  if (id !== undefined && !sessionId.test(id)) throw new SessionError("Use a full ID from --list-sessions.");
  const dir = directory(workspace);
  const cwd = process.cwd();
  const created = id ? undefined : SessionManager.create(cwd, dir);
  const file = id ? SessionManager.findById(cwd, id, dir) : created?.getSessionFile();
  if (!file) throw new SessionError("Unknown session. Run --list-sessions in the original directory.");

  // Lock before loading the active leaf and keep the lock through the last append.
  const close = await lockfile.lock(file, { realpath: false });
  try {
    const manager = created ?? resume(file, dir, id!);
    const { messages, model } = manager.buildSessionContext();
    const history = messages.filter((m): m is ConversationMessage =>
      m.role === "user" || m.role === "assistant" || m.role === "toolResult");
    const savedModel = model && model.provider + "/" + model.modelId;
    let userId: string | undefined;
    return {
      id: manager.getSessionId(), savedModel, history, close,
      append(message: ConversationMessage, selected: Model<Api>) {
        if (message.role === "user") {
          if (model?.provider !== selected.provider || model.modelId !== selected.id) {
            manager.appendModelChange(selected.provider, selected.id);
          }
          userId = manager.appendMessage(message);
        } else {
          manager.appendMessage(message);
        }
      },
      finish(turn: string, reason: ModelResult["reason"]) {
        if (!userId) return;
        // An unanswered request must not become a new instruction on resume.
        if (manager.getLeafId() === userId) manager.appendContextEdit(userId, null);
        manager.appendCustomEntry(turnEntry, { turn, reason });
      },
    };
  } catch (error) {
    await close();
    throw error;
  }
}
