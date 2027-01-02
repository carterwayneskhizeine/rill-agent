import { spawn } from "node:child_process";
import { setTimeout } from "node:timers/promises";
import { fileURLToPath } from "node:url";
import { call, RuntimeNotRunningError, stopRuntime } from "./runtime-client.ts";
import { runtimePaths } from "./runtime-path.ts";

const help = `Usage: rill app-server daemon start
       rill app-server daemon status
       rill app-server daemon restart [--force]
       rill app-server daemon stop [--force]

The Rill app server is the explicit Durable backend for saved chats used with
--daemon, background tasks, and cross-client work. It is scoped to this HOME
and ~/.rill. Plain rill, rill chat and rill model run locally without it.
stop and restart refuse while sessions or background tasks are active unless
--force is given.`;

type Status = Awaited<ReturnType<typeof call<"status">>>;

function formatDuration(ms: number) {
  const seconds = Math.max(0, Math.floor(ms / 1000));
  if (seconds < 60) return `${seconds}s`;
  const minutes = Math.floor(seconds / 60);
  if (minutes < 60) return `${minutes}m ${seconds % 60}s`;
  const hours = Math.floor(minutes / 60);
  return `${hours}h ${minutes % 60}m`;
}

async function currentStatus(): Promise<Status | undefined> {
  try {
    return await call("status", []);
  } catch (error) {
    if (error instanceof RuntimeNotRunningError) return undefined;
    throw error;
  }
}

function printStatus(status: Status) {
  console.log("Rill app server is running.");
  console.log(`PID: ${status.pid}`);
  console.log(`Uptime: ${formatDuration(status.uptimeMs)}`);
  console.log(`Socket: ${runtimePaths().socket}`);
  console.log(`Working sessions: ${status.workingSessions.length}`);
  for (const session of status.workingSessions) console.log(`  - ${session}`);
  console.log(`Background tasks: ${status.backgroundTasks.length}`);
  for (const task of status.backgroundTasks) {
    const goal = task.goal ? " · " + task.goal.replace(/\s+/g, " ").slice(0, 100) : "";
    console.log(`  - #${task.id} · ${task.state}${goal}`);
  }
}

function activeSummary(status: Status) {
  const parts = [
    status.workingSessions.length ? `${status.workingSessions.length} working session(s)` : "",
    status.backgroundTasks.length ? `${status.backgroundTasks.length} background task(s)` : "",
  ].filter(Boolean).join(" and ");
  return `The Rill app server has ${parts}.`;
}

async function start() {
  const existing = await currentStatus();
  if (existing) {
    console.log(`Rill app server is already running (PID ${existing.pid}).`);
    return 0;
  }
  const env = Object.fromEntries(Object.entries(process.env).filter(([key]) =>
    !/(?:API_KEY|TOKEN|SECRET|PASSWORD)$/i.test(key)));
  const child = spawn(process.execPath, [fileURLToPath(new URL("runtime-server.ts", import.meta.url))],
    { detached: true, stdio: "ignore", env });
  let spawnError: Error | undefined;
  let exitCode: number | null | undefined;
  child.once("error", error => { spawnError = error; });
  child.once("exit", code => { exitCode = code; });
  child.unref();
  const deadline = Date.now() + 20_000;
  let status: Status | undefined;
  while (Date.now() < deadline) {
    try {
      status = await call("status", []);
      break;
    } catch (error) {
      if (!(error instanceof RuntimeNotRunningError)) {
        if (spawnError) throw spawnError;
        throw error;
      }
    }
    if (spawnError) throw spawnError;
    if (exitCode !== undefined && exitCode !== 0) {
      throw new Error(`Cannot start the Rill app server (server exited with code ${exitCode}). Check ~/.rill permissions.`);
    }
    await setTimeout(50);
  }
  if (!status) throw new Error("Cannot start the Rill app server. Check ~/.rill permissions and links.");
  console.log(`Rill app server started (PID ${status.pid}). Socket: ${runtimePaths().socket}`);
  return 0;
}

async function stop(force: boolean) {
  const status = await currentStatus();
  if (!status) {
    console.log("Rill app server is not running.");
    return 0;
  }
  if (status.active && !force) {
    console.error(activeSummary(status) + " Use rill app-server daemon stop --force to stop it and interrupt active work.");
    return 1;
  }
  try {
    await stopRuntime(force);
  } catch (error) {
    if (error instanceof RuntimeNotRunningError) {
      console.log("Rill app server is not running.");
      return 0;
    }
    console.error(error instanceof Error ? error.message : "Cannot stop the Rill app server.");
    return 1;
  }
  console.log("Rill app server stopped.");
  return 0;
}

async function restart(force: boolean) {
  const status = await currentStatus();
  if (status) {
    if (status.active && !force) {
      console.error(activeSummary(status) + " Use rill app-server daemon restart --force to restart it and interrupt active work.");
      return 1;
    }
    try {
      await stopRuntime(force);
    } catch (error) {
      if (!(error instanceof RuntimeNotRunningError)) {
        console.error(error instanceof Error ? error.message : "Cannot stop the Rill app server.");
        return 1;
      }
    }
  }
  return start();
}

async function main() {
  let args: string[];
  try {
    args = process.argv.slice(2);
  } catch {
    console.error(help);
    return 2;
  }
  if (args.length === 1 && (args[0] === "--help" || args[0] === "-h" || args[0] === "help")) {
    console.log(help);
    return 0;
  }
  if (args[0] !== "daemon") {
    console.error(help);
    return 2;
  }
  const [action, ...rest] = args.slice(1);
  if (rest.some(arg => arg !== "--force") || (rest.includes("--force") && !["stop", "restart"].includes(action))) {
    console.error(help);
    return 2;
  }
  const force = rest.includes("--force");
  try {
    switch (action) {
      case "start":
        return await start();
      case "status": {
        const status = await currentStatus();
        if (!status) {
          console.error("Rill app server is not running. Start it with: rill app-server daemon start");
          return 1;
        }
        printStatus(status);
        return 0;
      }
      case "stop":
        return await stop(force);
      case "restart":
        return await restart(force);
      default:
        console.error(help);
        return 2;
    }
  } catch (error) {
    console.error(error instanceof Error ? error.message : "The Rill app server command failed.");
    return 1;
  }
}

process.exitCode = await main();
