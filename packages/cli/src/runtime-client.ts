import { spawn } from "node:child_process";
import { createConnection, type Socket } from "node:net";
import { createInterface } from "node:readline";
import { setTimeout } from "node:timers/promises";
import { fileURLToPath } from "node:url";
import type { LaunchSettings, TurnOptions } from "../../agent/src/conversation.ts";
import type { TurnEvent } from "../../agent/src/execute.ts";
import type { PermissionApprover, PermissionRequest } from "../../tools/src/permissions.ts";
import { TaskStoreError } from "../../agent/src/task-evidence.ts";
import { piAdapter } from "../../ai/src/pi-model.ts";
import { runtimePaths } from "./runtime-path.ts";
import type { Operations } from "./runtime-server.ts";

function connect(path: string) {
  return new Promise<Socket>((resolve, reject) => {
    const socket = createConnection(path);
    socket.on("error", reject);
    socket.once("connect", () => resolve(socket));
  });
}

async function request<T>(op: string, args: unknown[], options: {
  signal?: AbortSignal; emit?: (event: TurnEvent) => void; start?: boolean;
  approve?: PermissionApprover; onOpen?: (send: (frame: unknown) => void) => void;
} = {}): Promise<T> {
  const { socket: path } = runtimePaths();
  let socket;
  try {
    socket = await connect(path);
  } catch (error) {
    if (options.start === false || !["ENOENT", "ECONNREFUSED"].includes((error as NodeJS.ErrnoException).code ?? "")) throw error;
    const env = Object.fromEntries(Object.entries(process.env).filter(([key]) =>
      !/(?:API_KEY|TOKEN|SECRET|PASSWORD)$/i.test(key)));
    const child = spawn(process.execPath, [fileURLToPath(new URL("runtime-server.ts", import.meta.url))],
      { detached: true, stdio: "ignore", env });
    let failed = false;
    let exited = false;
    child.once("error", () => { failed = true; });
    child.once("exit", () => { exited = true; });
    child.unref();
    for (let tries = 0; tries < 1200 && !failed && !exited && !socket; tries++) {
      await setTimeout(50, undefined, { signal: options.signal });
      try { socket = await connect(path); } catch { /* Another launcher may hold the lock while opening SQLite. */ }
    }
    if (!socket) throw new Error("Cannot connect to Rill. Run ./rill runtime in a terminal to see startup errors.");
  }
  const connection = socket;
  const { signal, emit } = options;
  const lines = createInterface({ input: connection, crlfDelay: Infinity });
  const cancel = () => { if (!connection.destroyed) connection.write("cancel\n"); };
  const send = (frame: unknown) => {
    if (!connection.destroyed && !connection.writableEnded) connection.write(JSON.stringify(frame) + "\n");
  };
  try {
    signal?.throwIfAborted();
    const result = Promise.withResolvers<T>();
    connection.once("error", result.reject);
    connection.once("close", () => result.reject(new Error("Rill runtime disconnected. Check the saved state before retrying.")));
    const handled = new Set<string>();
    lines.on("line", line => {
      try {
        const frame = JSON.parse(line);
        if (frame.approval) {
          const approval = frame.approval as PermissionRequest;
          if (handled.has(approval.id)) return;
          handled.add(approval.id);
          const reply = (decision: "approve" | "deny" | "cancel") =>
            send({ approval: { id: approval.id, decision } });
          Promise.resolve(options.approve?.(approval, signal)).then(decision => reply(decision ?? "deny"),
            () => reply("cancel"));
        }
        else if (frame.event) emit?.(frame.event);
        else if (frame.error) result.reject(frame.kind ? new TaskStoreError(frame.error, frame.kind) : new Error(frame.error));
        else if (Object.hasOwn(frame, "result")) result.resolve(frame.result);
      } catch (error) { result.reject(error); }
    });
    connection.write(JSON.stringify({ op, args }) + "\n");
    options.onOpen?.(send);
    signal?.addEventListener("abort", cancel, { once: true });
    if (signal?.aborted) cancel();
    return await result.promise;
  } finally {
    signal?.removeEventListener("abort", cancel);
    lines.close();
    connection.destroy();
  }
}

export function call<K extends keyof Operations>(op: K, args: Parameters<Operations[K]>,
    options?: { signal?: AbortSignal; emit?: (event: TurnEvent) => void; start?: boolean;
      approve?: PermissionApprover; onOpen?: (send: (frame: unknown) => void) => void }) {
  return request<Awaited<ReturnType<Operations[K]>>>(op, args, options);
}

export function stopRuntime() { return request<boolean>("stop", [], { start: false }); }

export function launchSettings(): LaunchSettings {
  const keys: Record<string, string> = Object.create(null);
  for (const provider of piAdapter().providers) {
    const value = process.env[provider.toUpperCase().replace(/-/g, "_") + "_API_KEY"];
    if (value) keys[provider] = value;
  }
  const maxCalls = process.env.RILL_MAX_CALLS;
  if (maxCalls !== undefined && (!/^[1-9]\d*$/.test(maxCalls) || !Number.isSafeInteger(Number(maxCalls)))) {
    throw new Error("Set RILL_MAX_CALLS to a positive integer.");
  }
  return { keys, maxCalls: maxCalls === undefined ? undefined : Number(maxCalls), model: process.env.RILL_MODEL,
    systemPrompt: process.env.RILL_SYSTEM_PROMPT ?? "", skillDirs: process.env.RILL_SKILLS_DIRS ?? "",
    history: process.env.RILL_HISTORY === "1" };
}

export async function runTurn(options: Omit<TurnOptions, "settings">, signal: AbortSignal,
    emit: (event: TurnEvent) => void, saved = true,
    permission?: { approve?: PermissionApprover; onOpen?: (send: (frame: unknown) => void) => void }) {
  try {
    const request = { ...options, settings: launchSettings() };
    if (saved) await call("turn", [request], { signal, emit, ...permission });
    else {
      const { BACKGROUND_CONTEXT: ctx } = await import("@earendil-works/chord/context");
      const { MemoryStorage } = await import("@earendil-works/pi-durable");
      const { openConversations } = await import("../../agent/src/conversation.ts");
      const runtime = await openConversations(new MemoryStorage());
      try {
        const conversation = await runtime.open(request, false);
        await runtime.run(conversation, request, event => {
          // A one-shot command has no durable ID to reopen.
          if (event.type === "finish") {
            const { sessionId: _, ...report } = event.report;
            emit({ type: "finish", report });
          } else if (event.type === "start") emit({ type: "start", model: event.model });
          else emit(event);
        }, signal);
      } finally { await runtime.harness.close(ctx); }
    }
  } catch (error) {
    emit({ type: "rejected", error: error instanceof Error ? error.message : "The turn ended unexpectedly.", exitCode: 2 });
  }
}
