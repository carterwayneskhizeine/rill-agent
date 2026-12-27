import { contextWindowLimit, executeTurn, prepareWorkspace } from "../../agent/src/execute.ts";
import { parseArgs } from "node:util";
import { text } from "node:stream/consumers";
import { piAdapter } from "../../ai/src/pi-model.ts";

const help = `Usage: rill model --list
       rill model --list-sessions
       rill model [--new-session | --session ID] [--model provider/id] [--workspace DIR [--allow-write] [--allow-bash COMMAND]...] [prompt]

Default: deepseek/deepseek-flash. Override with RILL_MODEL. Set <PROVIDER>_API_KEY
using uppercase letters and underscores, e.g. DEEPSEEK_API_KEY.
Save a conversation with --new-session. Resume by full ID from the same directory.
--model overrides the saved model. Without session flags, no conversation is saved.
RILL_SYSTEM_PROMPT supplies optional instructions for this turn.
RILL_CONTEXT_WINDOW can lower the model context window in tokens.
Only echo is enabled by default. --workspace allows reading files and sending results to the model.
--allow-write enables write and edit. Repeat --allow-bash for each exact read-only check (requires bwrap).
Pipe a prompt on stdin or pass one argument. Ctrl+C cancels the request.
Reply text goes to stdout and turn details go to stderr.`;

async function main() {
  let args;
  try {
    args = parseArgs({ allowPositionals: true, options: {
      model: { type: "string" }, list: { type: "boolean" }, help: { type: "boolean", short: "h" },
      "new-session": { type: "boolean" }, session: { type: "string" }, "list-sessions": { type: "boolean" },
      workspace: { type: "string" }, "allow-write": { type: "boolean" },
      "allow-bash": { type: "string", multiple: true },
    } });
  } catch {
    console.error(help);
    return 2;
  }
  if (args.values.help) {
    console.log(help);
    return 0;
  }
  const { "new-session": create, session: id, "list-sessions": list } = args.values;
  if ((create && id !== undefined) || ((list || args.values.list) &&
      (args.positionals.length || Object.keys(args.values).length > 1))) {
    console.error(help);
    return 2;
  }
  if (list) {
    try {
      const { listSessions } = await import("../../agent/src/session.ts");
      console.log(JSON.stringify(await listSessions()));
      return 0;
    } catch {
      console.error("Cannot list sessions. Check the session directory and permissions.");
      return 1;
    }
  }
  const adapter = piAdapter();
  if (args.values.list) {
    console.log(adapter.list().join("\n"));
    return 0;
  }
  const { workspace, "allow-write": write = false, "allow-bash": commands = [] } = args.values;
  if ((!workspace && (write || commands.length)) || workspace === "" || commands.some(c => !c.trim())) {
    console.error("Supply --workspace DIR and a nonempty command for each --allow-bash.");
    return 2;
  }
  const prompt = args.positionals[0] ?? (process.stdin.isTTY ? "" : await text(process.stdin));
  if (!prompt.trim() || args.positionals.length > 1) {
    console.error(help);
    return 2;
  }

  let limit;
  try {
    limit = contextWindowLimit();
  } catch (error) {
    console.error((error as Error).message);
    return 2;
  }
  let access;
  try {
    if (workspace) access = await prepareWorkspace(workspace, write, commands);
  } catch {
    console.error("Cannot open workspace. Use an existing Linux directory.");
    return 2;
  }
  const controller = new AbortController();
  const cancel = () => controller.abort();
  let exitCode = 1;
  process.on("SIGINT", cancel);
  try {
    await executeTurn(adapter, {
      model: args.values.model, prompt, signal: controller.signal, windowLimit: limit, workspace: access,
      session: create || id !== undefined ? { id } : undefined,
    }, event => {
      if (event.type === "text") process.stdout.write(event.delta);
      if (event.type === "rejected") {
        console.error(event.error);
        exitCode = event.exitCode;
      }
      if (event.type === "finish") {
        console.error(JSON.stringify(event.report));
        exitCode = event.report.reason === "stop" ? 0 : event.report.reason === "aborted" ? 130 : 1;
      }
    });
    return exitCode;
  } finally {
    process.off("SIGINT", cancel);
    await access?.root.close();
  }
}

process.exitCode = await main();
