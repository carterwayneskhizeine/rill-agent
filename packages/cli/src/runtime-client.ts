import { createConnection, type Socket } from "node:net";
import { createInterface } from "node:readline";
import type { TurnOptions } from "../../agent/src/conversation.ts";
import type { TurnEvent } from "../../agent/src/execute.ts";
import type { PermissionApprover, PermissionRequest } from "../../tools/src/permissions.ts";
import { TaskStoreError } from "../../agent/src/task-evidence.ts";
import { runtimePaths } from "./runtime-path.ts";
import type { Operations } from "./runtime-server.ts";
import { launchSettings } from "./settings.ts";

export { launchSettings };

export class RuntimeNotRunningError extends Error {
  readonly code = "RUNTIME_NOT_RUNNING";
  constructor() {
    super("The Rill app server is not running. Start it with: rill app-server daemon start");
  }
}

function connect(path: string) {
  return new Promise<Socket>((resolve, reject) => {
    const socket = createConnection(path);
    socket.on("error", reject);
    socket.once("connect", () => resolve(socket));
  });
}

export interface RequestOptions {
  signal?: AbortSignal;
  emit?: (event: TurnEvent) => void;
  approve?: PermissionApprover;
  onOpen?: (send: (frame: unknown) => void) => void;
}

export async function request<T>(op: string, args: unknown[], options: RequestOptions = {}): Promise<T> {
  const { socket: path } = runtimePaths(false);
  let socket: Socket;
  try {
    socket = await connect(path);
  } catch (error) {
    const code = (error as NodeJS.ErrnoException).code;
    if (code === "ENOENT" || code === "ECONNREFUSED") throw new RuntimeNotRunningError();
    throw error;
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
    connection.once("close", () => result.reject(new Error("Rill app server disconnected. Check the saved state before retrying.")));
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
    options?: RequestOptions) {
  return request<Awaited<ReturnType<Operations[K]>>>(op, args, options);
}

export function stopRuntime(force = false) {
  return request<boolean>("stop", [{ force }]);
}

export async function runTurn(options: Omit<TurnOptions, "settings">, signal: AbortSignal,
    emit: (event: TurnEvent) => void, saved = true,
    permission?: { approve?: PermissionApprover; onOpen?: (send: (frame: unknown) => void) => void }) {
  try {
    const request = { ...options, settings: launchSettings() };
    if (saved) await call("turn", [request], { signal, emit, ...permission });
    else {
      // One-shot --daemon mode still connects to the explicit service, while
      // keeping the turn out of the Durable store.
      await call("status", [], { signal });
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
