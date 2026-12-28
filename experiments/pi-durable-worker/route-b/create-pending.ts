// Create a Durable task and close the runtime without starting scheduler
// work. The process proves that a background task is only a durable record:
// no work runs until a scheduler process opens the same storage and calls
// resume(). Only run this while no scheduler holds the storage lock.
import { realpathSync } from "node:fs";
import { parseArgs } from "node:util";
import { closeRuntime, enqueueTask, openDurableRuntime } from "./durable-runtime.ts";
import { logDirectory } from "./paths.ts";
import { fileURLToPath } from "node:url";

function parseExpect(value: string) {
  const eq = value.indexOf("=");
  if (eq <= 0) throw new Error("Use --expect PATH=CONTENT with a relative path.");
  return { path: value.slice(0, eq), content: value.slice(eq + 1) };
}

const parsed = parseArgs({ args: process.argv.slice(2), allowPositionals: true, options: {
  "request-id": { type: "string" }, workspace: { type: "string" },
  expect: { type: "string", multiple: true }, check: { type: "string" },
} });
const goal = parsed.positionals[0];
if (!goal) throw new Error("Pass a goal.");
const expects = (parsed.values.expect ?? []).map(parseExpect);
const workspace = parsed.values.workspace === undefined ? null : realpathSync(parsed.values.workspace);
if ((expects.length || parsed.values.check !== undefined) && workspace === null) throw new Error("Use --workspace DIR.");
const check = expects.length || parsed.values.check !== undefined
  ? { expect: expects, command: parsed.values.check ?? null } : null;
const launcher = fileURLToPath(new URL("../../../rill", import.meta.url));
const runtime = await openDurableRuntime({
  launcher, grants: { write: false, commands: [] }, logDirectory: logDirectory(),
  pollMs: 200, maxResumes: 3, maxSpawns: 2,
});
try {
  const result = await enqueueTask(runtime, {
    requestId: parsed.values["request-id"], goal, workspace, cwd: process.cwd(), check, mode: "start",
  }, { startScheduler: false });
  console.log(JSON.stringify(result));
} finally {
  await closeRuntime(runtime);
}
