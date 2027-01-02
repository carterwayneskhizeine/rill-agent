import { BACKGROUND_CONTEXT as ctx } from "@earendil-works/chord/context";
import { createRegistry, defineExtension, type TaskId } from "@earendil-works/pi-durable";
import { openNodeSqliteStorage } from "@earendil-works/pi-durable/storage/sqlite/node";
import { spawn } from "node:child_process";
import { closeSync, constants, fstatSync, lstatSync, openSync, unlinkSync } from "node:fs";
import { createServer, type Socket } from "node:net";
import { pathToFileURL } from "node:url";
import { createInterface } from "node:readline";
import { openConversations } from "../../agent/src/conversation.ts";
import { definition, type Launch } from "../../agent/src/task-phase.ts";
import { Workline } from "../../agent/src/workline.ts";
import { taskCommands } from "../../agent/src/task.ts";
import { TaskStoreError } from "../../agent/src/task-evidence.ts";
import type { TurnEvent } from "../../agent/src/execute.ts";
import { parsePermissionMode, type ApprovalDecision, type PermissionMode, type PermissionRequest } from "../../tools/src/permissions.ts";
import { runtimePaths } from "./runtime-path.ts";

export async function openRuntime(database: string) {
  const registry = createRegistry();
  const launches = new Map<TaskId, Launch>();
  let conversations: Awaited<ReturnType<typeof openConversations>>;
  const task = definition(() => conversations, launches);
  registry.install(defineExtension({ name: "rill-tasks", tasks: [task, Workline] }));
  const storage = await openNodeSqliteStorage(database);
  conversations = await openConversations(storage, registry);
  const { harness } = conversations;
  try {
    await harness.root(ctx);
    const recovery = await harness.inspect(ctx);
    // An interrupted interactive or worker turn lost its live capabilities.
    // Abort those native runs before accepting requests. The task phase retains
    // its evidence and waits for an explicit launch with fresh grants.
    const ids = new Set(recovery.tasks.map(item => item.record).filter(task => task.kind.startsWith("pi.")).map(task => task.conversationId));
    await Promise.all([...ids].map(async id => (await harness.conversation(id, ctx))?.abort(ctx)));
    for (const pending of recovery.submissions) {
      if (pending.type !== "input" || pending.entry === undefined) continue;
      const receipt = await (await harness.submission(pending.id, ctx))?.status(ctx);
      if (receipt?.status !== "unanswered") continue;
      const conversation = await harness.conversation(pending.conversationId, ctx);
      await conversation?.submit({ type: "write", entry: { kind: "rill.context",
        edits: [{ target: pending.entry, action: "omit" }] } }, ctx);
    }
    harness.resume();
    return { conversations, tasks: taskCommands(conversations, task, launches) };
  } catch (error) {
    await harness.close(ctx);
    throw error;
  }
}

export type Runtime = Awaited<ReturnType<typeof openRuntime>>;
type Signal = AbortSignal;
type Emit = (event: TurnEvent) => void;
type Channel = {
  mode: () => PermissionMode;
  setMode: (mode: PermissionMode) => void;
  ask: (request: PermissionRequest, signal?: AbortSignal) => Promise<ApprovalDecision>;
  decide: (id: string, decision: ApprovalDecision) => boolean;
  close: () => void;
};
function createChannel(send: (frame: unknown) => void): Channel {
  let mode: PermissionMode = "legacy";
  const pending = new Map<string, (decision: ApprovalDecision) => void>();
  return {
    mode: () => mode,
    setMode(next) { mode = next; },
    ask(request, signal) {
      return new Promise(resolve => {
        if (signal?.aborted) return resolve("cancel");
        const id = request.id;
        const finish = (decision: ApprovalDecision) => {
          if (!pending.has(id)) return;
          pending.delete(id);
          signal?.removeEventListener("abort", onAbort);
          resolve(decision);
        };
        const onAbort = () => finish("cancel");
        pending.set(id, finish);
        signal?.addEventListener("abort", onAbort, { once: true });
        send({ approval: request });
      });
    },
    decide(id, decision) {
      const finish = pending.get(id);
      if (!finish) return false;
      finish(decision);
      return true;
    },
    close() {
      for (const finish of [...pending.values()]) finish("cancel");
      pending.clear();
    },
  };
}
type DaemonInfo = {
  pid: number;
  startedAt: number;
  active: () => { op: string; session?: string }[];
};
export function operations(runtime: Runtime, signal: Signal, emit: Emit, channel: Channel, daemon?: DaemonInfo) {
  const { conversations, tasks } = runtime;
  return {
    status: async () => {
      const workingSessions = daemon?.active().map(item =>
        item.op === "turn" || item.op === "compact" ? item.session ?? "new chat" :
        item.op === "runTask" ? "task " + (item.session ?? "") : item.op) ?? [];
      const activeTasks = (await tasks.listTasks())
        .filter(task => ["running", "queued", "waiting"].includes(task.state))
        .map(task => ({ id: task.id, state: task.state, goal: "goal" in task ? task.goal : undefined }));
      return {
        pid: daemon?.pid ?? process.pid,
        startedAt: daemon?.startedAt ?? Date.now(),
        uptimeMs: Date.now() - (daemon?.startedAt ?? Date.now()),
        workingSessions,
        backgroundTasks: activeTasks,
        active: workingSessions.length > 0 || activeTasks.length > 0,
      };
    },
    list: conversations.list,
    rename: conversations.rename,
    transcript: conversations.transcript,
    branch: conversations.branch,
    compact: async (id: string, request: Parameters<typeof conversations.run>[1]) => {
      const chat = await conversations.find(id, request);
      const report = await conversations.run(chat, { ...request, manualCompact: true }, emit, signal);
      if (report.error) throw new Error(report.error);
      return { session: await conversations.view(chat), usage: report.compaction };
    },
    read: async (id: string, location: Parameters<typeof conversations.find>[1]) =>
      conversations.view(await conversations.find(id, location)),
    main: async (location: Parameters<typeof conversations.open>[0]) =>
      conversations.view(await conversations.open(location, false)),
    turn: async (request: Parameters<typeof conversations.run>[1]) => {
      if (request.permissionMode !== undefined && parsePermissionMode(request.permissionMode) === undefined) {
        throw new Error("Unknown permission mode.");
      }
      channel.setMode(request.permissionMode ?? "legacy");
      const conversation = request.id
        ? await conversations.find(request.id, request)
        : await conversations.open(request, request.fresh ?? false);
      await conversations.run(conversation, request, emit, signal, undefined,
        (submission, launch, admissionSignal) => tasks.dispatchTask(submission, launch, conversation, admissionSignal),
        tasks.coordination(conversation),
        { getMode: channel.mode, approve: (approval, approvalSignal) => channel.ask(approval, approvalSignal) });
    },
    createTask: (submission: Parameters<typeof tasks.createTask>[0]) => tasks.createTask(submission),
    dispatchTask: async (submission: Parameters<typeof tasks.dispatchTask>[0],
        launch: Parameters<typeof tasks.dispatchTask>[1]) => {
      const origin = await conversations.open({ cwd: submission.cwd, workspace: submission.workspace ?? undefined }, false);
      return tasks.dispatchTask(submission, launch, origin, signal);
    },
    acknowledge: async (id: string, location: Parameters<typeof conversations.find>[1], entry: number) =>
      tasks.acknowledge(await conversations.find(id, location), entry),
    activity: async (id: string, location: Parameters<typeof conversations.find>[1], after?: number) =>
      tasks.activity(await conversations.find(id, location), after),
    resumeWorker: (id: string, launch: Parameters<typeof tasks.resumeWorker>[1]) => tasks.resumeWorker(id, launch),
    resumeChatTask: async (id: string, location: Parameters<typeof conversations.find>[1], conversation: string,
        launch: Parameters<typeof tasks.resumeWorker>[1]) =>
      tasks.resumeWorker(id, launch, await conversations.find(conversation, location)),
    chatTask: async (id: string, location: Parameters<typeof conversations.find>[1], conversation: string,
        cancel = false) => {
      const origin = await conversations.find(conversation, location);
      const view = await tasks.readTask(id);
      if (!view.worker || view.origin !== String(origin.id)) throw new TaskStoreError("Unknown background task in this conversation.", "refused");
      return cancel ? tasks.cancelTask(id) : view;
    },
    workerStatus: (selection: Parameters<typeof tasks.workerStatus>[0], wait: boolean) =>
      tasks.workerStatus(selection, undefined, wait ? signal : undefined),
    listTasks: () => tasks.listTasks(),
    listChatTasks: async (id: string, location: Parameters<typeof conversations.find>[1]) =>
      tasks.listTasks(await conversations.find(id, location)),
    readTask: tasks.readTask,
    cancelTask: tasks.cancelTask,
    runTask: (id: string, grants: Parameters<typeof tasks.runTask>[1],
        settings: Launch["settings"], windowLimit?: number) =>
      tasks.runTask(id, grants, emit, signal, settings, windowLimit),
  };
}

export type Operations = ReturnType<typeof operations>;
const maxPacket = 8 * 1024 * 1024;

async function serve() {
  process.umask(0o077);
  const paths = runtimePaths();
  const stopping = new Set<Socket>();
  let closed = false;
  const fd = openSync(paths.lock, constants.O_CREAT | constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK, 0o600);
  try {
    const stat = fstatSync(fd);
    if (!stat.isFile() || stat.nlink !== 1 || stat.uid !== process.getuid?.() || stat.mode & 0o077) {
      throw new Error("Use a private runtime lock file without links.");
    }
    const locked = await new Promise<number | null>(resolve => {
      const helper = spawn("/usr/bin/flock", ["-n", "3"], { stdio: ["ignore", "ignore", "ignore", fd] });
      helper.once("error", () => resolve(null));
      helper.once("close", resolve);
    });
    if (locked === 1) return;
    if (locked !== 0) throw new Error("The runtime requires Linux util-linux flock.");
    for (const file of [paths.database, ...["-wal", "-shm", "-journal"].map(suffix => paths.database + suffix)]) {
      const info = lstatSync(file, { throwIfNoEntry: false });
      if (info && (!info.isFile() || info.nlink !== 1 || info.uid !== process.getuid?.() || info.mode & 0o077)) {
        throw new Error("Use private runtime database files without links.");
      }
    }
    const stale = lstatSync(paths.socket, { throwIfNoEntry: false });
    if (stale) {
      if (!stale.isSocket() || stale.uid !== process.getuid?.()) throw new Error("The runtime socket path is occupied.");
      unlinkSync(paths.socket);
    }
    const runtime = await openRuntime(paths.database);
    const sockets = new Set<Socket>();
    const pending = new Set<Promise<void>>();
    const activeWork = new Map<number, { op: string; session?: string }>();
    let workId = 0;
    const startedAt = Date.now();
    const daemonInfo: DaemonInfo = { pid: process.pid, startedAt, active: () => [...activeWork.values()] };
    const trackedOps = new Set(["turn", "compact", "runTask", "dispatchTask"]);
    function workLabel(op: unknown, args: unknown): { op: string; session?: string } | undefined {
      if (typeof op !== "string" || !trackedOps.has(op)) return undefined;
      const first = Array.isArray(args) ? args[0] as Record<string, unknown> | undefined : undefined;
      if (op === "turn") {
        const id = first?.id;
        return { op, session: typeof id === "string" ? "session " + id : "new chat" };
      }
      if (op === "compact" || op === "runTask") {
        return { op, session: typeof first === "string" ? first : undefined };
      }
      return { op };
    }
    async function activeWorkSummary() {
      const workingSessions = [...activeWork.values()];
      const activeTasks = (await runtime.tasks.listTasks())
        .filter(task => ["running", "queued", "waiting"].includes(task.state));
      return { workingSessions, activeTasks };
    }
    const shutdown = Promise.withResolvers<void>();
    const stop = () => shutdown.resolve();
    const server = createServer(socket => {
      sockets.add(socket);
      const controller = new AbortController();
      socket.on("error", () => socket.destroy());
      const channel = createChannel(frame => {
        if (!socket.destroyed && !socket.writableEnded) socket.write(JSON.stringify(frame) + "\n");
      });
      socket.on("close", () => {
        sockets.delete(socket);
        channel.close();
        controller.abort();
      });
      socket.setEncoding("utf8");
      const lines = createInterface({ input: socket, crlfDelay: Infinity });
      let admitted = false;
      let size = 0;
      const send = (message: unknown) => {
        if (socket.destroyed || socket.writableEnded) return;
        if (socket.writableLength > maxPacket) socket.destroy();
        else socket.write(JSON.stringify(message) + "\n");
      };
      socket.on("data", (chunk: string) => {
        size += Buffer.byteLength(chunk);
        if (size > maxPacket) socket.destroy();
      });
      lines.on("line", line => {
        if (Buffer.byteLength(line) > maxPacket || socket.destroyed) return socket.destroy();
        if (admitted) {
          if (line === "cancel") { controller.abort(); channel.close(); return; }
          try {
            const frame = JSON.parse(line);
            if (frame?.permission && typeof frame.permission.mode === "string") {
              const mode = parsePermissionMode(frame.permission.mode);
              if (!mode) throw new Error("Unknown permission mode.");
              channel.setMode(mode);
            } else if (frame?.approval && typeof frame.approval.id === "string" &&
                ["approve", "deny", "cancel"].includes(frame.approval.decision)) {
              channel.decide(frame.approval.id, frame.approval.decision);
            } else socket.destroy();
          } catch { socket.destroy(); }
          return;
        }
        admitted = true;
        const work = (async () => {
          let tracked: number | undefined;
          try {
            const { op, args } = JSON.parse(line);
            if (op === "stop") {
              const force = Array.isArray(args) && args[0]?.force === true;
              const { workingSessions, activeTasks } = await activeWorkSummary();
              if (!force && (workingSessions.length || activeTasks.length)) {
                const parts = [
                  workingSessions.length ? `${workingSessions.length} working session(s)` : "",
                  activeTasks.length ? `${activeTasks.length} background task(s)` : "",
                ].filter(Boolean).join(" and ");
                throw new Error(`The Rill app server has ${parts}. Use rill app-server daemon stop --force to stop it and interrupt active work.`);
              }
              stopping.add(socket);
              sockets.delete(socket);
              stop();
              return;
            }
            const api = operations(runtime, controller.signal, event => send({ event }), channel, daemonInfo);
            if (typeof op !== "string" || !Object.hasOwn(api, op) || !Array.isArray(args)) throw new Error("Unknown runtime request.");
            const method = api[op as keyof Operations] as (...args: unknown[]) => unknown;
            const label = workLabel(op, args);
            if (label) {
              tracked = ++workId;
              activeWork.set(tracked, label);
            }
            const result = await method(...args);
            send({ result: result ?? null });
          } catch (error) {
            send({ error: (error as Error).message ?? "The runtime request failed.",
              kind: error instanceof TaskStoreError ? error.kind : undefined });
          } finally {
            if (tracked !== undefined) activeWork.delete(tracked);
            if (!socket.writableEnded && !stopping.has(socket)) socket.end();
            lines.close();
          }
        })();
        pending.add(work);
        void work.finally(() => pending.delete(work));
      });
    });
    process.on("SIGINT", stop);
    process.on("SIGTERM", stop);
    try {
      await new Promise<void>((resolve, reject) => {
        server.once("error", reject);
        server.listen(paths.socket, resolve);
      });
      await shutdown.promise;
    } finally {
      server.close();
      for (const socket of sockets) socket.destroy();
      await Promise.allSettled([...pending]);
      await runtime.conversations.harness.close(ctx);
      closed = true;
      process.off("SIGINT", stop);
      process.off("SIGTERM", stop);
    }
  } finally {
    closeSync(fd);
    for (const socket of stopping) socket.end(JSON.stringify(closed ? { result: true } :
      { error: "The runtime could not close cleanly." }) + "\n");
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  try { await serve(); }
  catch (error) {
    console.error("Cannot start the Rill app server. " + (error as Error).message);
    process.exitCode = 1;
  }
}
