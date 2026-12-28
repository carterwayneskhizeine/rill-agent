// Route B command-line client. It talks to the persistent scheduler over
// the Unix socket; it never opens the Durable SQLite storage itself.
import { spawn } from "node:child_process";
import { closeSync, existsSync, mkdirSync, openSync, readFileSync, realpathSync } from "node:fs";
import net from "node:net";
import { parseArgs } from "node:util";
import { fileURLToPath } from "node:url";
import { hostLogPath, logDirectory, socketPath, stateDirectory } from "./paths.ts";

const schedulerScript = fileURLToPath(new URL("./scheduler.ts", import.meta.url));

interface SocketResponse { ok: boolean; result?: unknown; error?: string }

function send(request: Record<string, unknown>, timeoutMs = 20_000): Promise<any> {
  return new Promise((resolve, reject) => {
    const socket = net.connect(socketPath());
    let buffer = "";
    let settled = false;
    const finish = (fn: () => void) => {
      if (settled) return;
      settled = true;
      socket.end();
      fn();
    };
    socket.on("connect", () => {
      socket.write(JSON.stringify(request) + "\n");
    });
    socket.on("data", chunk => {
      buffer += chunk.toString();
      const cut = buffer.indexOf("\n");
      if (cut === -1) return;
      try {
        const response = JSON.parse(buffer.slice(0, cut)) as SocketResponse;
        finish(() => response.ok ? resolve(response.result) : reject(new Error(response.error ?? "Scheduler error.")));
      } catch (error) {
        finish(() => reject(error));
      }
    });
    socket.on("error", error => finish(() => reject(error)));
    socket.setTimeout(timeoutMs, () => finish(() => reject(new Error("The scheduler did not answer."))));
  });
}

function pidAlive(pid: number): boolean {
  try { process.kill(pid, 0); return true; } catch { return false; }
}

const sleep = (ms: number) => new Promise<void>(resolve => setTimeout(resolve, ms));

async function startHost(flags: string[]) {
  mkdirSync(stateDirectory(), { recursive: true, mode: 0o700 });
  mkdirSync(logDirectory(), { recursive: true, mode: 0o700 });
  const log = hostLogPath();
  const fd = openSync(log, "a", 0o600);
  let child;
  try {
    child = spawn(process.execPath, [schedulerScript, ...flags], {
      cwd: process.cwd(), env: process.env, detached: true, stdio: ["ignore", fd, fd],
    });
  } finally {
    closeSync(fd);
  }
  child.unref();
  const deadline = Date.now() + 10_000;
  for (;;) {
    if (!pidAlive(child.pid!)) {
      let tail = "";
      try { tail = readFileSync(log, "utf8").trim().split("\n").slice(-3).join(" "); } catch { /* no log */ }
      throw new Error(`The scheduler exited during startup. ${tail}`);
    }
    try {
      const ping = await send({ command: "ping" }, 1000);
      if (ping.pid === child.pid) {
        console.log(JSON.stringify({ started: true, pid: child.pid, socket: socketPath(), log, ...ping }));
        return 0;
      }
    } catch { /* not ready yet */ }
    if (Date.now() > deadline) throw new Error("The scheduler did not become ready within 10 seconds.");
    await sleep(100);
  }
}

async function stopHost() {
  const result = await send({ command: "shutdown" });
  const deadline = Date.now() + 5000;
  while (Date.now() < deadline) {
    try {
      await send({ command: "ping" }, 300);
      await sleep(100);
    } catch {
      console.log(JSON.stringify({ stopped: true, result }));
      return 0;
    }
  }
  throw new Error("The scheduler did not stop.");
}

function queryFrom(values: Record<string, unknown>) {
  const query: Record<string, string> = {};
  if (typeof values["durable-id"] === "string") query.durableId = values["durable-id"];
  if (typeof values["request-id"] === "string") query.requestId = values["request-id"];
  if (typeof values["rill-id"] === "string") query.rillId = values["rill-id"];
  if (Object.keys(query).length === 0) throw new Error("Pass --durable-id, --request-id or --rill-id.");
  return query;
}

function resolveWorkspace(path: string): string {
  try { return realpathSync(path); } catch {
    throw new Error("Cannot open the workspace directory. Use an existing Linux directory.");
  }
}

function parseExpect(value: string) {
  const eq = value.indexOf("=");
  if (eq <= 0) throw new Error("Use --expect PATH=CONTENT with a relative path.");
  return { path: value.slice(0, eq), content: value.slice(eq + 1) };
}

async function main() {
  const [command, ...rest] = process.argv.slice(2);
  try {
    switch (command) {
      case "host-start":
        return await startHost(rest);
      case "host-stop":
        return await stopHost();
      case "enqueue": {
        const parsed = parseArgs({ args: rest, allowPositionals: true, options: {
          "request-id": { type: "string" }, workspace: { type: "string" },
          expect: { type: "string", multiple: true }, check: { type: "string" }, help: { type: "boolean", short: "h" },
        } });
        if (parsed.values.help || parsed.positionals.length !== 1) throw new Error("Usage: enqueue [--request-id ID] [--workspace DIR] [--expect PATH=CONTENT]... [--check COMMAND] GOAL");
        const goal = parsed.positionals[0];
        if (!goal.trim()) throw new Error("Pass a goal that is not empty.");
        const expects = (parsed.values.expect ?? []).map(parseExpect);
        const needsWorkspace = expects.length > 0 || parsed.values.check !== undefined;
        const workspace = parsed.values.workspace === undefined ? null : resolveWorkspace(parsed.values.workspace);
        if (needsWorkspace && workspace === null) throw new Error("Use --workspace DIR with --expect or --check.");
        const check = expects.length || parsed.values.check !== undefined
          ? { expect: expects, command: parsed.values.check ?? null } : null;
        const result = await send({ command: "host", input: {
          requestId: parsed.values["request-id"], goal, workspace, cwd: process.cwd(), check, mode: "start",
        } });
        console.log(JSON.stringify(result));
        return 0;
      }
      case "resume": {
        const parsed = parseArgs({ args: rest, allowPositionals: false, options: {
          "request-id": { type: "string" }, "rill-id": { type: "string" }, help: { type: "boolean", short: "h" },
        } });
        if (parsed.values.help || (parsed.values["request-id"] === undefined && parsed.values["rill-id"] === undefined)) {
          throw new Error("Usage: resume (--request-id ID | --rill-id ID)");
        }
        const result = await send({ command: "host", input: {
          requestId: parsed.values["request-id"], rillTaskId: parsed.values["rill-id"], mode: "resume",
        } });
        console.log(JSON.stringify(result));
        return 0;
      }
      case "status": {
        const parsed = parseArgs({ args: rest, allowPositionals: false, options: {
          "durable-id": { type: "string" }, "request-id": { type: "string" }, "rill-id": { type: "string" },
          help: { type: "boolean", short: "h" },
        } });
        if (parsed.values.help) throw new Error("Usage: status (--durable-id ID | --request-id ID | --rill-id ID)");
        const result = await send({ command: "status", query: queryFrom(parsed.values) });
        console.log(JSON.stringify(result));
        return 0;
      }
      case "wait": {
        const parsed = parseArgs({ args: rest, allowPositionals: false, options: {
          "durable-id": { type: "string" }, "request-id": { type: "string" }, "rill-id": { type: "string" },
          timeout: { type: "string" }, help: { type: "boolean", short: "h" },
        } });
        if (parsed.values.help) throw new Error("Usage: wait (--durable-id ID | --request-id ID | --rill-id ID) [--timeout MS]");
        const query = queryFrom(parsed.values);
        const timeout = parsed.values.timeout === undefined ? 30_000 : Number(parsed.values.timeout);
        const deadline = Date.now() + timeout;
        for (;;) {
          const result = await send({ command: "status", query });
          if (result.durable.status === "terminal") {
            console.log(JSON.stringify(result));
            return 0;
          }
          if (Date.now() > deadline) {
            console.log(JSON.stringify({ ...result, timedOut: true }));
            return 124;
          }
          await sleep(150);
        }
      }
      case "cancel": {
        const parsed = parseArgs({ args: rest, allowPositionals: false, options: {
          "durable-id": { type: "string" }, "request-id": { type: "string" }, "rill-id": { type: "string" },
          help: { type: "boolean", short: "h" },
        } });
        if (parsed.values.help) throw new Error("Usage: cancel (--durable-id ID | --request-id ID | --rill-id ID)");
        const result = await send({ command: "cancel", query: queryFrom(parsed.values) });
        console.log(JSON.stringify(result));
        return 0;
      }
      case "list": {
        const result = await send({ command: "list" });
        console.log(JSON.stringify(result));
        return 0;
      }
      default:
        console.error("Usage: client.ts host-start|host-stop|enqueue|resume|status|wait|cancel|list ...");
        return 2;
    }
  } catch (error) {
    console.error(error instanceof Error ? error.message : String(error));
    return 1;
  }
}

process.exitCode = await main();
