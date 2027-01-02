import { call, launchSettings, RuntimeNotRunningError } from "./runtime-client.ts";
import { contextWindowLimit } from "../../agent/src/execute.ts";
import { type TaskGrants, type TaskRunOutcome } from "../../agent/src/task.ts";
import { TaskStoreError } from "../../agent/src/task-evidence.ts";
import { randomUUID } from "node:crypto";
import { parseArgs } from "node:util";
import { text } from "node:stream/consumers";
import { realpathSync, statSync } from "node:fs";

const help = `Usage: rill task create [--request-id ID] [--workspace DIR] [--expect PATH=CONTENT]... [--check COMMAND] GOAL
       rill task dispatch [--workline NAME] [--request-id ID] [--workspace DIR] [--expect PATH=CONTENT]... [run flags] GOAL
       rill task list [--workline NAME]
       rill task wait ID... | --workline NAME
       rill task show ID
       rill task run ID [--workspace DIR] [--allow-write] [--allow-bash COMMAND]... [--model provider/id] [--thinking LEVEL] [--mcp-config FILE] [--trust-project]
       rill task resume ID [same flags as run] [--accept-unknown]
       rill task cancel ID

Tasks require the Rill app server. Start it first with: rill app-server daemon start.
A saved task keeps the goal, workspace and check. Each run records its attempt
in ~/.rill/runtime.sqlite and links to its conversation.
dispatch starts a background task and returns its ID. A background resume also
returns immediately. Use show or list to check the outcome.
wait returns current reports when selected attempts stop or need attention.
Use task wait --workline NAME for a group or task wait ID... for specific tasks.
run starts attempt 1 of a pending foreground task. resume continues an interrupted,
failed, unverified or unknown task after checking what the earlier attempt
actually changed. cancel stops a task at any point.
--expect PATH=CONTENT checks a file's exact content after the run.
For foreground tasks, --check COMMAND runs in the sandbox if granted with --allow-bash.
Foreground run and resume exit 0 complete, 1 failed/unverified/unknown,
2 not started, or 130 cancelled or interrupted by Ctrl+C. Background dispatch
and resume exit 0 when the launch request succeeds.`;

interface ExpectInput { path: string; content: string }

// A flag of another command is refused, not ignored: a check passed to `run`
// would otherwise be mistaken for one that was added.
const createFlags = ["request-id", "expect", "check"];
const runFlags = ["allow-write", "allow-bash", "model", "thinking", "mcp-config", "trust-project"];

function strayFlag(values: Record<string, unknown>, names: string[]): string | undefined {
  return names.find(name => values[name] !== undefined);
}

function parseExpect(value: string): ExpectInput {
  const eq = value.indexOf("=");
  if (eq <= 0) throw new TaskStoreError("Use --expect PATH=CONTENT with a relative path.", "usage");
  return { path: value.slice(0, eq), content: value.slice(eq + 1) };
}

function grantsFor(values: {
  workspace?: string; "allow-write"?: boolean; "allow-bash"?: string[]; "trust-project"?: boolean;
  model?: string; thinking?: string; "mcp-config"?: string;
}, command: TaskGrants["command"]): TaskGrants {
  const { "allow-write": write = false, "allow-bash": commands = [], "trust-project": trustProject = false } = values;
  if ((!values.workspace && (write || commands.length || trustProject)) || values.workspace === "" ||
      commands.some(c => !c.trim())) {
    throw new TaskStoreError("Supply --workspace DIR with --allow-write, --allow-bash or --trust-project, and nonempty commands.", "usage");
  }
  return { command, workspace: values.workspace === undefined ? null : resolveWorkspace(values.workspace),
    write, commands, model: values.model, thinking: values.thinking, mcpConfig: values["mcp-config"], trustProject };
}

async function main() {
  let args;
  try {
    args = parseArgs({ allowPositionals: true, options: {
      workline: { type: "string" }, "request-id": { type: "string" }, workspace: { type: "string" },
      expect: { type: "string", multiple: true }, check: { type: "string" },
      "accept-unknown": { type: "boolean" }, "allow-write": { type: "boolean" },
      "allow-bash": { type: "string", multiple: true }, model: { type: "string" },
      thinking: { type: "string" }, "mcp-config": { type: "string" }, "trust-project": { type: "boolean" },
      help: { type: "boolean", short: "h" },
    } });
  } catch {
    console.error(help);
    return 2;
  }
  if (args.values.help) {
    console.log(help);
    return 0;
  }
  const [command, ...positionals] = args.positionals;
  const values = args.values;
  try {
    if (values.workline !== undefined && !["dispatch", "list", "wait"].includes(command)) {
      throw new TaskStoreError("--workline applies to dispatch, list or wait.", "usage");
    }
    switch (command) {
      case "create":
      case "dispatch": {
        if (positionals.length > 1) throw new TaskStoreError("Pass the goal as one argument or on stdin.", "usage");
        const goal = positionals[0] ?? (process.stdin.isTTY ? "" : await text(process.stdin));
        if (!goal.trim()) throw new TaskStoreError("Pass the goal as one argument or on stdin.", "usage");
        const createStray = strayFlag(values, command === "create" ? [...runFlags, "accept-unknown"] : ["accept-unknown", "check"]);
        if (createStray !== undefined) {
          throw new TaskStoreError(`--${createStray} is unavailable for ${command}. See rill task --help.`, "usage");
        }
        const expects = (values.expect ?? []).map(parseExpect);
        const needsWorkspace = expects.length > 0 || values.check !== undefined;
        const workspace = values.workspace === undefined ? null : resolveWorkspace(values.workspace);
        if (needsWorkspace && workspace === null) {
          throw new TaskStoreError("Use --workspace DIR with --expect or --check.", "usage");
        }
        const submission = {
          ...(values.workline !== undefined ? { workline: values.workline } : {}),
          requestId: values["request-id"], goal, workspace,
          cwd: command === "dispatch" && workspace ? workspace : process.cwd(),
          check: expects.length || values.check !== undefined
            ? { expect: expects, command: values.check ?? null }
            : null,
        };
        if (command === "dispatch") {
          if (values["request-id"] === undefined) submission.requestId = randomUUID();
          const grants = grantsFor(values, "run");
          console.log(JSON.stringify(await call("dispatchTask", [submission,
            { grants, settings: launchSettings(), windowLimit: contextWindowLimit() }])));
          return 0;
        }
        const { view, created } = await call("createTask", [submission]);
        console.log(JSON.stringify({
          id: view.id, state: view.state, requestId: view.requestId, workspace: view.workspace,
          cwd: view.cwd, check: view.check, created: view.created, ...(created ? {} : { existing: true }),
        }));
        return 0;
      }
      case "wait":
      case "list": {
        if (command === "wait" || values.workline !== undefined) {
          if (Object.keys(values).some(key => key !== "workline") ||
              (values.workline !== undefined ? !values.workline.trim() || positionals.length : !positionals.length)) {
            throw new TaskStoreError("Use task wait ID... or task list/wait --workline NAME.", "usage");
          }
          console.log(JSON.stringify(await call("workerStatus", [{ workline: values.workline, ids: positionals }, command === "wait"])));
          return 0;
        }
        if (positionals.length || unknownFlags(values)) throw new TaskStoreError("rill task list takes no arguments.", "usage");
        console.log(JSON.stringify(await call("listTasks", [])));
        return 0;
      }
      case "show": {
        if (positionals.length !== 1 || unknownFlags(values)) {
          throw new TaskStoreError("Use rill task show ID.", "usage");
        }
        console.log(JSON.stringify(await call("readTask", [positionals[0]])));
        return 0;
      }
      case "cancel": {
        if (positionals.length !== 1 || unknownFlags(values)) {
          throw new TaskStoreError("Use rill task cancel ID.", "usage");
        }
        const id = positionals[0];
        const view = await call("cancelTask", [id]);
        console.log(JSON.stringify({ id: view.id, state: view.state }));
        return 0;
      }
      case "run":
      case "resume": {
        if (positionals.length !== 1) throw new TaskStoreError(`Use rill task ${command} ID [flags].`, "usage");
        const id = positionals[0];
        const runStray = strayFlag(values, createFlags);
        if (runStray !== undefined) {
          throw new TaskStoreError(`--${runStray} applies to create. The check is fixed when the task is created.`, "usage");
        }
        const grants = { ...grantsFor(values, command), acceptUnknown: values["accept-unknown"] === true };
        if (command === "run" && values["accept-unknown"]) {
          throw new TaskStoreError("--accept-unknown applies to resume only.", "usage");
        }
        if (command === "resume" && (await call("readTask", [id])).worker) {
          console.log(JSON.stringify(await call("resumeWorker", [id,
            { grants, settings: launchSettings(), windowLimit: contextWindowLimit() }])));
          return 0;
        }
        let final: TaskRunOutcome;
        const controller = new AbortController();
        const cancel = () => controller.abort();
        process.on("SIGINT", cancel);
        process.on("SIGTERM", cancel);
        try {
          final = await call("runTask", [id, grants, launchSettings(), contextWindowLimit()], { signal: controller.signal, emit: event => {
            if (event.type === "text") process.stdout.write(event.delta);
            if (event.type === "rejected") console.error(event.error);
          } });
        } finally {
          process.off("SIGINT", cancel);
          process.off("SIGTERM", cancel);
        }
        // Model text goes to stdout; the final report is one JSON line on stderr.
        console.error(JSON.stringify({
          id, attempt: final.attempt, state: final.state, outcome: final.outcome,
          reason: final.reason, check: final.check, turn: final.turn, session: final.session,
        }));
        return final.exitCode;
      }
      default:
        console.error(help);
        return 2;
    }
  } catch (error) {
    if (error instanceof TaskStoreError) {
      console.error(error.message);
      return error.kind === "usage" || error.kind === "refused" ? 2 : 1;
    }
    if (error instanceof RuntimeNotRunningError) {
      console.error(error.message);
      return 1;
    }
    console.error("Cannot complete the task command. Check the task directory and workspace.");
    return 1;
  }
}

function resolveWorkspace(path: string): string {
  try {
    if (!statSync(path).isDirectory()) throw new Error();
    return realpathSync(path);
  } catch {
    throw new TaskStoreError("Cannot open the workspace directory. Use an existing Linux directory.", "usage");
  }
}

function unknownFlags(values: Record<string, unknown>): boolean {
  return Object.keys(values).length > 0;
}

process.exitCode = await main();
