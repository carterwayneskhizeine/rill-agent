// Test preload loaded through NODE_OPTIONS by every Rill and experiment
// process in the scripted tests. It installs the scripted provider and,
// when EXPERIMENT_WORKER_CONFIG names a JSON file, arms one fault-injection
// action for the first process that reaches the matching point. The config
// file is consumed when used, so a later recovery process does not inject
// the same failure again.
//
// Config fields:
//   killMode: "before-rename" | "after-rename" | "after-saved"
//   signalFile: file written just before the process kills itself
//   sessionWait: file written when the process waits on a session lock
import { existsSync, readFileSync, unlinkSync, writeFileSync } from "node:fs";
import { basename } from "node:path";
import { scriptedProvider } from "./provider.ts";

const configPath = process.env.EXPERIMENT_WORKER_CONFIG;

function readConfig(): Record<string, string> | undefined {
  if (!configPath || !existsSync(configPath)) return undefined;
  try {
    return JSON.parse(readFileSync(configPath, "utf8")) as Record<string, string>;
  } catch {
    return undefined;
  }
}

function consumeConfig() {
  if (configPath) unlinkSync(configPath);
}

const { syncBuiltinESMExports } = await import("node:module");
const fs = (await import("node:fs")).default;

// Session lock wait marker: only a process acquiring a session lock sees it.
const realStat = fs.stat;
fs.stat = ((path: unknown, ...args: unknown[]) => {
  if (args.length === 1 && typeof args[0] === "function" && typeof path === "string" &&
      path.endsWith(".jsonl.lock") && path.includes("/.rill/sessions/")) {
    const config = readConfig();
    if (config?.sessionWait) {
      consumeConfig();
      writeFileSync(config.sessionWait, "waiting");
    }
  }
  return Reflect.apply(realStat, fs, [path, ...args]);
}) as typeof fs.stat;

// after-saved: wait until the session file receives a tool result, then die
// before the task record gets the turn's outcome.
const realAppend = fs.appendFileSync;
fs.appendFileSync = ((path: unknown, data: unknown, ...rest: unknown[]) => {
  if (/\.jsonl$/.test(String(path)) && String(data).includes('"role":"toolResult"')) {
    const config = readConfig();
    if (config?.killMode === "after-saved") {
      consumeConfig();
      writeFileSync(config.signalFile ?? "/tmp/experiment-killed", "after-saved");
      process.kill(process.pid, "SIGKILL");
    }
  }
  return (realAppend as (p: unknown, d: unknown, ...r: unknown[]) => unknown)(path, data, ...rest);
}) as typeof fs.appendFileSync;

// before-rename / after-rename: die around the rename of the atomic temporary
// file that a write creates.
const fsp = fs.promises;
const realRename: typeof fsp.rename = fsp.rename.bind(fsp);
const patchedRename: typeof fsp.rename = async (oldPath, newPath) => {
  if (basename(String(oldPath)).startsWith(".rill-")) {
    const config = readConfig();
    if (config?.killMode === "before-rename") {
      consumeConfig();
      writeFileSync(config.signalFile ?? "/tmp/experiment-killed", "before-rename");
      process.kill(process.pid, "SIGKILL");
    }
    if (config?.killMode === "after-rename") {
      consumeConfig();
      const result = await realRename(oldPath, newPath);
      writeFileSync(config.signalFile ?? "/tmp/experiment-killed", "after-rename");
      process.kill(process.pid, "SIGKILL");
      return result;
    }
  }
  return realRename(oldPath, newPath);
};
fsp.rename = patchedRename;

syncBuiltinESMExports();
globalThis.fetch = scriptedProvider();
