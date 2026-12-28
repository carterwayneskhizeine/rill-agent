// Scripted provider and one fault point for the real runtime launcher tests.
import { writeFileSync } from "node:fs";
import { basename } from "node:path";
import { syncBuiltinESMExports } from "node:module";
import { scriptedProvider } from "./task-provider.ts";

if (process.env.TASK_KILL_MODE === "after-rename") {
  const { promises: fs } = (await import("node:fs")).default;
  const rename = fs.rename.bind(fs);
  fs.rename = async (oldPath, newPath) => {
    await rename(oldPath, newPath);
    if (basename(String(oldPath)).startsWith(".rill-")) {
      writeFileSync(process.env.TASK_SIGNAL_FILE!, "after-rename");
      process.kill(process.pid, "SIGKILL");
    }
  };
  syncBuiltinESMExports();
}

globalThis.fetch = scriptedProvider();
