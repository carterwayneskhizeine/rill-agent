import { createTask, listTasks, readTask, runTask, type TaskGrants, type TaskRunOutcome } from "../../agent/src/task.ts";
import { TaskStoreError } from "../../agent/src/task-store.ts";
import { parseArgs } from "node:util";
import { text } from "node:stream/consumers";
import { realpathSync } from "node:fs";

const help = `Usage: rill task create [--request-id ID] [--workspace DIR] [--expect PATH=CONTENT]... [--check COMMAND] GOAL
       rill task list
       rill task show ID
       rill task run ID [--workspace DIR] [--allow-write] [--allow-bash COMMAND]... [--model provider/id] [--thinking LEVEL] [--mcp-config FILE] [--trust-project]
       rill task resume ID [same flags as run] [--accept-unknown]
       rill task cancel ID

A saved task keeps the goal, the workspace and the check; each run is one
attempt recorded in ~/.rill/tasks/ID.jsonl and linked to the session that
holds its transcript.
run starts attempt 1 of a pending task. resume continues an interrupted,
failed, unverified or unknown task after checking what the earlier attempt
actually changed. cancel stops a task at any point.
--expect PATH=CONTENT checks a file's exact content after the run;
--check COMMAND runs that command in the sandbox when granted with --allow-bash.
run and resume exit 0 complete, 1 failed/unverified/unknown, 2 not started,
130 cancelled or interrupted by Ctrl+C.`;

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

async function main() {
  let args;
  try {
    args = parseArgs({ allowPositionals: true, options: {
      "request-id": { type: "string" }, workspace: { type: "string" },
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
    switch (command) {
      case "create": {
        if (positionals.length > 1) throw new TaskStoreError("Pass the goal as one argument or on stdin.", "usage");
        const goal = positionals[0] ?? (process.stdin.isTTY ? "" : await text(process.stdin));
        if (!goal.trim()) throw new TaskStoreError("Pass the goal as one argument or on stdin.", "usage");
        const createStray = strayFlag(values, [...runFlags, "accept-unknown"]);
        if (createStray !== undefined) {
          throw new TaskStoreError(`--${createStray} applies to run or resume. A task is run with the flags of that command.`, "usage");
        }
        const expects = (values.expect ?? []).map(parseExpect);
        const needsWorkspace = expects.length > 0 || values.check !== undefined;
        const workspace = values.workspace === undefined ? null : resolveWorkspace(values.workspace);
        if (needsWorkspace && workspace === null) {
          throw new TaskStoreError("Use --workspace DIR with --expect or --check.", "usage");
        }
        const { id, created } = await createTask({
          requestId: values["request-id"], goal, workspace,
          cwd: process.cwd(),
          check: expects.length || values.check !== undefined
            ? { expect: expects, command: values.check ?? null }
            : null,
        });
        const view = readTask(id);
        console.log(JSON.stringify({
          id: view.id, state: view.state, requestId: view.requestId, workspace: view.workspace,
          cwd: view.cwd, check: view.check, created: view.created, ...(created ? {} : { existing: true }),
        }));
        return 0;
      }
      case "list": {
        if (positionals.length || unknownFlags(values)) throw new TaskStoreError("rill task list takes no arguments.", "usage");
        // A task Rill cannot read is listed with its file and the reason, so
        // the owner can find and inspect it.
        console.log(JSON.stringify(listTasks().map(item => item.state === "damaged"
          ? { id: item.id, state: item.state, file: item.file, reason: item.reason }
          : { id: item.id, state: item.state, created: item.created, updated: item.updated,
              attempts: item.attempts, goal: item.goal })));
        return 0;
      }
      case "show": {
        if (positionals.length !== 1 || unknownFlags(values)) {
          throw new TaskStoreError("Use rill task show ID.", "usage");
        }
        console.log(JSON.stringify(showView(readTask(positionals[0]))));
        return 0;
      }
      case "cancel": {
        if (positionals.length !== 1 || unknownFlags(values)) {
          throw new TaskStoreError("Use rill task cancel ID.", "usage");
        }
        const id = positionals[0];
        await cancelTask(id);
        const view = readTask(id);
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
        const { "allow-write": write = false, "allow-bash": commands = [], "trust-project": trustProject = false } = values;
        if ((!values.workspace && (write || commands.length || trustProject)) || values.workspace === "" ||
            commands.some(c => !c.trim())) {
          throw new TaskStoreError("Supply --workspace DIR with --allow-write, --allow-bash or --trust-project, and nonempty commands.", "usage");
        }
        const grants: TaskGrants = {
          command,
          workspace: values.workspace === undefined ? null : resolveWorkspace(values.workspace),
          write, commands, model: values.model, thinking: values.thinking,
          mcpConfig: values["mcp-config"], trustProject,
          ...(command === "resume" ? { acceptUnknown: values["accept-unknown"] === true } : {}),
        };
        if (command === "run" && values["accept-unknown"]) {
          throw new TaskStoreError("--accept-unknown applies to resume only.", "usage");
        }
        let final: TaskRunOutcome;
        try {
          final = await runTask(id, grants, event => {
            if (event.type === "text") process.stdout.write(event.delta);
            if (event.type === "rejected") console.error(event.error);
          });
        } finally {
          process.removeAllListeners("SIGINT");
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
    console.error("Cannot complete the task command. Check the task directory and workspace.");
    return 1;
  }
}

function resolveWorkspace(path: string): string {
  try {
    return realpathSync(path);
  } catch {
    throw new TaskStoreError("Cannot open the workspace directory. Use an existing Linux directory.", "usage");
  }
}

function unknownFlags(values: Record<string, unknown>): boolean {
  return Object.keys(values).length > 0;
}

function showView(view: ReturnType<typeof readTask>) {
  return {
    id: view.id, state: view.state, requestId: view.requestId, goal: view.goal,
    workspace: view.workspace, cwd: view.cwd, check: view.check, created: view.created, updated: view.updated,
    cancelled: view.cancelled, remaining: view.remaining,
    attempts: view.attempts.map(attempt => ({
      attempt: attempt.attempt, started: attempt.started, owner: attempt.owner, live: attempt.live,
      session: attempt.session ?? null, outcome: attempt.outcome ?? null, reason: attempt.reason ?? null,
      check: attempt.check ?? null, turn: attempt.turn ?? null,
      effects: attempt.effects.map(effect => ({
        path: effect.path, tool: effect.tool, phase: effect.phase,
        outcome: effect.outcome ?? null, observed: effect.observed ?? null, accepted: effect.accepted ?? false,
      })),
      calls: attempt.calls.map(call => ({
        tool: call.tool, status: call.status ?? null, exitCode: call.exitCode ?? null,
        outcome: call.outcome ?? null, accepted: call.accepted ?? false,
      })),
    })),
  };
}

async function cancelTask(id: string): Promise<void> {
  // Import lazily to avoid a static dependency cycle in the launcher.
  const { cancelTask: cancel } = await import("../../agent/src/task-cancel.ts");
  await cancel(id);
}

process.exitCode = await main();
