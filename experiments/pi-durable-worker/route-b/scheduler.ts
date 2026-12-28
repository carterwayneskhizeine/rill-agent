// Route B persistent scheduler process. It is the only writer of the
// Pi Durable SQLite storage: it takes its own file lock, opens the Harness,
// serves a small JSON-lines Unix socket and runs the custom Rill task phases.
// The socket and the lock are the extra host machinery Durable does not
// provide: Durable itself has no cross-process locking and runs no task code
// without a host process.
import { existsSync, mkdirSync, readFileSync, rmSync, unlinkSync, writeFileSync } from "node:fs";
import net from "node:net";
import { parseArgs } from "node:util";
import { fileURLToPath } from "node:url";
import type { SchedulerGrants } from "./rill-task.ts";
import {
  closeRuntime, enqueueTask, findDurableIdByRill, findRillIdByRequest, listTaskStatuses,
  openDurableRuntime, resolveTaskId, runtimeContext, taskStatus, type DurableRuntime,
} from "./durable-runtime.ts";
import { databasePath, hostLogPath, lockDirectory, logDirectory, socketPath, stateDirectory } from "./paths.ts";

interface LockOwner { pid: number; start: string; boot: string }

function procStart(pid: number): string {
  const stat = readFileSync(`/proc/${pid}/stat`, "utf8");
  return stat.slice(stat.lastIndexOf(")") + 2).split(" ")[19];
}

function bootId(): string {
  return readFileSync("/proc/sys/kernel/random/boot_id", "utf8").trim();
}

function currentOwner(): LockOwner {
  return { pid: process.pid, start: procStart(process.pid), boot: bootId() };
}

function ownerAlive(owner: LockOwner): boolean {
  try {
    return procStart(owner.pid) === owner.start && bootId() === owner.boot;
  } catch (error) {
    return (error as { code?: string }).code !== "ENOENT";
  }
}

const sleep = (ms: number) => new Promise<void>(resolve => setTimeout(resolve, ms));

async function acquireSchedulerLock(): Promise<() => void> {
  mkdirSync(stateDirectory(), { recursive: true, mode: 0o700 });
  const dir = lockDirectory();
  const owner = currentOwner();
  for (let attempt = 0; attempt < 3; attempt++) {
    try {
      mkdirSync(dir, 0o700);
      writeFileSync(`${dir}/owner`, JSON.stringify(owner), { mode: 0o600 });
      return () => {
        try {
          const stored = JSON.parse(readFileSync(`${dir}/owner`, "utf8")) as LockOwner;
          if (stored.pid === owner.pid && stored.start === owner.start) {
            unlinkSync(`${dir}/owner`);
            rmSync(dir, { recursive: true, force: true });
          }
        } catch { /* a missing or foreign lock is left alone */ }
      };
    } catch (error) {
      if ((error as { code?: string }).code !== "EEXIST") throw error;
      let existing: LockOwner | undefined;
      for (let wait = 0; wait < 5 && existing === undefined; wait++) {
        try { existing = JSON.parse(readFileSync(`${dir}/owner`, "utf8")) as LockOwner; }
        catch { await sleep(20); }
      }
      if (existing !== undefined && ownerAlive(existing)) {
        throw new Error(`Another scheduler process (pid ${existing.pid}) already owns ${databasePath()}.`);
      }
      rmSync(dir, { recursive: true, force: true });
    }
  }
  throw new Error("Could not acquire the scheduler lock.");
}

function parseHostArgs(argv: string[]): { grants: SchedulerGrants; pollMs: number; maxResumes: number } {
  const values = parseArgs({ args: argv, allowPositionals: false, options: {
    "allow-write": { type: "boolean" }, "allow-bash": { type: "string", multiple: true },
    model: { type: "string" }, thinking: { type: "string" }, "mcp-config": { type: "string" },
    "trust-project": { type: "boolean" }, "accept-unknown": { type: "boolean" },
    "poll-ms": { type: "string" }, "max-resumes": { type: "string" }, help: { type: "boolean", short: "h" },
  } }).values;
  if (values.help) {
    console.log("Usage: scheduler.ts [--allow-write] [--allow-bash CMD]... [--model M] [--thinking L] " +
      "[--mcp-config FILE] [--trust-project] [--accept-unknown]");
    process.exit(0);
  }
  return {
    grants: {
      write: values["allow-write"] === true,
      commands: values["allow-bash"] ?? [],
      ...(values.model === undefined ? {} : { model: values.model }),
      ...(values.thinking === undefined ? {} : { thinking: values.thinking }),
      ...(values["mcp-config"] === undefined ? {} : { mcpConfig: values["mcp-config"] }),
      trustProject: values["trust-project"] === true,
      acceptUnknown: values["accept-unknown"] === true,
    },
    pollMs: values["poll-ms"] === undefined ? 200 : Number(values["poll-ms"]),
    maxResumes: values["max-resumes"] === undefined ? 3 : Number(values["max-resumes"]),
  };
}

interface Request { command: string; [key: string]: unknown }

async function main() {
  const { grants, pollMs, maxResumes } = parseHostArgs(process.argv.slice(2));
  const releaseLock = await acquireSchedulerLock();
  let runtime: DurableRuntime | undefined;
  let server: net.Server | undefined;
  let closing = false;

  const shutdown = async () => {
    if (closing) return;
    closing = true;
    try { server?.close(); } catch { /* already closed */ }
    try { if (existsSync(socketPath())) unlinkSync(socketPath()); } catch { /* best effort */ }
    try { if (runtime !== undefined) await closeRuntime(runtime); } catch { /* report via stderr below */ }
    releaseLock();
    process.exit(0);
  };

  try {
    const launcher = fileURLToPath(new URL("../../../rill", import.meta.url));
    runtime = await openDurableRuntime({ launcher, grants, logDirectory: logDirectory(), pollMs, maxResumes, maxSpawns: 2 });
  } catch (error) {
    releaseLock();
    console.error(error instanceof Error ? error.message : String(error));
    process.exit(1);
  }

  const hostInfo = () => ({
    pid: process.pid, database: databasePath(), socket: socketPath(), log: hostLogPath(),
    grants: { write: grants.write, commands: grants.commands, model: grants.model ?? null,
      thinking: grants.thinking ?? null, mcpConfigured: grants.mcpConfig !== undefined,
      trustProject: grants.trustProject === true, acceptUnknown: grants.acceptUnknown === true },
    pollMs, maxResumes,
  });

  async function handle(request: Request): Promise<unknown> {
    const rt = runtime!;
    switch (request.command) {
      case "ping":
        return { ok: true, ...hostInfo() };
      case "host": {
        const input = request.input as Parameters<typeof enqueueTask>[1];
        let rillTaskId = input.rillTaskId;
        if (input.mode === "resume" && rillTaskId === undefined && input.requestId !== undefined) {
          rillTaskId = await findRillIdByRequest(rt, input.requestId);
          if (rillTaskId === undefined) throw new Error("No Rill task matches that request ID.");
        }
        const result = await enqueueTask(rt, {
          requestId: input.requestId, goal: input.goal, workspace: input.workspace ?? null,
          cwd: input.cwd, check: input.check ?? null, mode: input.mode, rillTaskId,
        });
        return { ...result, host: hostInfo() };
      }
      case "status": {
        const query = request.query as { durableId?: string; requestId?: string; rillId?: string };
        const id = await resolveTaskId(rt, query);
        if (id === undefined) throw new Error("No Durable task matches the query.");
        const status = await taskStatus(rt, id);
        if (status === null) throw new Error("No Durable task matches the query.");
        return { ...status, host: hostInfo() };
      }
      case "list":
        return { tasks: await listTaskStatuses(rt), host: hostInfo() };
      case "cancel": {
        const query = request.query as { durableId?: string; requestId?: string; rillId?: string };
        let id: number | undefined = await resolveTaskId(rt, query);
        if (id === undefined && query.requestId !== undefined) {
          const rillId = await findRillIdByRequest(rt, query.requestId);
          if (rillId !== undefined) id = await findDurableIdByRill(rt, rillId);
        }
        if (id === undefined) throw new Error("No Durable task matches the query.");
        const abort = await rt.harness.abortTask(id as import("@earendil-works/pi-durable").TaskId, runtimeContext);
        rt.harness.resume();
        // Wait briefly for the abort handler to commit its terminal receipt.
        for (let round = 0; round < 80; round++) {
          const status = await taskStatus(rt, id);
          if (status?.durable?.status === "terminal") return { abort, ...status };
          await sleep(100);
        }
        throw new Error("The abort was marked but the task did not reach a terminal state in time.");
      }
      case "shutdown":
        setImmediate(() => void shutdown());
        return { ok: true };
      default:
        throw new Error(`Unknown scheduler command: ${request.command}`);
    }
  }

  let queue: Promise<void> = Promise.resolve();
  function serialized<T>(work: () => Promise<T>): Promise<T> {
    const next = queue.then(work, work);
    queue = next.then(() => undefined, () => undefined);
    return next;
  }

  server = net.createServer(socket => {
    let buffer = "";
    socket.on("data", chunk => {
      buffer += chunk.toString();
      for (;;) {
        const cut = buffer.indexOf("\n");
        if (cut === -1) break;
        const line = buffer.slice(0, cut);
        buffer = buffer.slice(cut + 1);
        if (!line.trim()) continue;
        void serialized(async () => {
          let response: Record<string, unknown>;
          try {
            const request = JSON.parse(line) as Request;
            response = { ok: true, result: await handle(request) };
          } catch (error) {
            response = { ok: false, error: error instanceof Error ? error.message : String(error) };
          }
          socket.write(JSON.stringify(response) + "\n");
        });
      }
    });
    socket.on("error", () => {});
  });

  if (existsSync(socketPath())) unlinkSync(socketPath());
  await new Promise<void>((resolve, reject) => {
    server!.once("error", reject);
    server!.listen(socketPath(), () => resolve());
  });
  server.on("error", error => { console.error(error.message); });

  process.on("SIGTERM", () => { void shutdown(); });
  process.on("SIGINT", () => { void shutdown(); });

  runtime.harness.resume();
  console.error(JSON.stringify({ ready: true, ...hostInfo() }));
}

main().catch(error => {
  console.error(error instanceof Error ? error.message : String(error));
  process.exit(1);
});
