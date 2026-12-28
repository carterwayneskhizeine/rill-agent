// Loaded only in a test child of the task tests (through NODE_OPTIONS). It
// installs the scripted provider of task-provider.ts and offers, through
// environment variables, the switches the task tests need; the product code
// has no test hooks:
//
// - TASK_KILL_MODE, for a write's crash points; the process is SIGKILLed at
//   that point and the reason is written to TASK_SIGNAL_FILE:
//   - "before-rename" / "after-rename": around the rename of the temporary
//     `.rill-*` file a write creates.
//   - "after-saved": after the write's `saved` record and before the tool
//     result reaches the session file.
// - TASK_LIVENESS_PATCH: make every process except this one look gone to the
//   synchronous liveness probe (the probe reads /proc/<pid>/stat).
// - TASK_SESSION_WAIT: signal when proper-lockfile stats an existing session
//   lock during acquisition, without changing the lock or the retry time.
import { writeFileSync } from "node:fs";
import { basename } from "node:path";
import { scriptedProvider } from "./task-provider.ts";

const killMode = process.env.TASK_KILL_MODE;
const livenessPatch = process.env.TASK_LIVENESS_PATCH === "1";
const sessionWait = process.env.TASK_SESSION_WAIT;

if (killMode || livenessPatch || sessionWait) {
  // syncBuiltinESMExports makes the patched fs visible to modules that
  // import from "node:fs" / "node:fs/promises" — verified in a scratch
  // experiment on this machine.
  const { syncBuiltinESMExports } = await import("node:module");
  // The default export is the mutable CJS exports object; the namespace of
  // an await import is frozen. Patch the object, then
  // syncBuiltinESMExports makes it visible to named imports.
  const fs = (await import("node:fs")).default;

  if (sessionWait) {
    const realStat = fs.stat;
    let signalled = false;
    fs.stat = ((path: unknown, ...args: unknown[]) => {
      if (!signalled && args.length === 1 && typeof args[0] === "function" &&
          String(path).endsWith(".jsonl.lock") && String(path).includes("/.rill/sessions/")) {
        const callback = args[0];
        return realStat(path as string, (error, info) => {
          if (!error) {
            signalled = true;
            writeFileSync(sessionWait, "waiting");
          }
          callback(error, info);
        });
      }
      return Reflect.apply(realStat, fs, [path, ...args]);
    }) as typeof fs.stat;
  }

  if (livenessPatch) {
    const own = fs.readFileSync("/proc/self/stat", "utf8");
    const realRead = fs.readFileSync;
    fs.readFileSync = ((path: unknown, ...rest: unknown[]) => {
      if (typeof path === "string" && /^\/proc\/\d+\/stat$/.test(path)) {
        const pid = Number(path.split("/")[2]);
        if (pid === process.pid) return own;
        // Every other process looks gone.
        const err = new Error("enoent") as NodeJS.ErrnoException;
        err.code = "ENOENT";
        throw err;
      }
      return (realRead as (p: unknown, ...r: unknown[]) => unknown)(path, ...rest);
    }) as typeof fs.readFileSync;
  }

  // One-shot: the first .rill- rename in this process dies at the chosen
  // point. A resumed child runs with the same env, so after the kill fires
  // once the patch removes itself and later renames behave normally.
  let killArmed = killMode !== undefined;
  const signalFile = () => process.env.TASK_SIGNAL_FILE ?? "/tmp/task-killed";
  if (killArmed && killMode === "after-saved") {
    // The session file receives the tool result through fs.appendFileSync.
    const realAppend = fs.appendFileSync;
    fs.appendFileSync = ((path: unknown, data: unknown, ...rest: unknown[]) => {
      if (killArmed && /\.jsonl$/.test(String(path)) && String(data).includes('"role":"toolResult"')) {
        killArmed = false;
        writeFileSync(signalFile(), "after-saved");
        process.kill(process.pid, "SIGKILL");
      }
      return (realAppend as (p: unknown, d: unknown, ...r: unknown[]) => unknown)(path, data, ...rest);
    }) as typeof fs.appendFileSync;
  }
  if (killArmed && killMode !== "after-saved") {
    // fs.promises is a mutable object on the default fs export; the
    // fs/promises module namespace is frozen. Patch the object, then
    // syncBuiltinESMExports above makes it visible to modules that import
    // { rename } from "node:fs/promises" — verified in a scratch experiment.
    const fspObj = fs.promises;
    const realRename: typeof fspObj.rename = fspObj.rename.bind(fspObj);
    const patched: typeof fspObj.rename = async (oldPath, newPath) => {
      if (killArmed && basename(String(oldPath)).startsWith(".rill-")) {
        killArmed = false;
        if (killMode === "before-rename") {
          writeFileSync(signalFile(), "before-rename");
          process.kill(process.pid, "SIGKILL");
        }
        // after-rename: rename first, then die before the saved record.
        const result = await realRename(oldPath, newPath);
        writeFileSync(signalFile(), "after-rename");
        process.kill(process.pid, "SIGKILL");
        return result;
      }
      return realRename(oldPath, newPath);
    };
    fspObj.rename = patched;
  }

  syncBuiltinESMExports();
}

globalThis.fetch = scriptedProvider();
