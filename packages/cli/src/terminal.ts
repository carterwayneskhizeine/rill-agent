import { closeSync, openSync } from "node:fs";
import { contextWindowLimit, prepareWorkspace, workspacePath } from "../../agent/src/execute.ts";
import { readMcpConfig } from "../../agent/src/mcp.ts";
import { parseArgs } from "node:util";
import { text } from "node:stream/consumers";
import { piAdapter } from "../../ai/src/pi-model.ts";
import { createDaemonBackend } from "./daemon-backend.ts";
import { createLocalBackend } from "./local-backend.ts";
import { RuntimeNotRunningError } from "./runtime-client.ts";

const help = `Usage: rill model --list
       rill model --list-sessions [--daemon]
       rill model [--daemon] [--new-session | --session ID] [--model provider/id] [--thinking LEVEL] [--mcp-config FILE] [--workspace DIR [--trust-project] [--allow-write] [--allow-bash COMMAND]...] [--skill NAME] [prompt]

Runs locally by default in the current process with Pi native session files under
~/.rill/sessions. --daemon uses the explicit Durable Rill app server and requires
it to be running already (rill app-server daemon start).
Default: deepseek/deepseek-flash. Override with RILL_MODEL. Set <PROVIDER>_API_KEY
using uppercase letters and underscores, e.g. DEEPSEEK_API_KEY, or use /login in chat.
--thinking LEVEL applies a supported reasoning level to this invocation.
Save a conversation with --new-session. Resume by ID from the same directory and workspace.
--model overrides the saved model. Without session flags, no conversation is saved.
RILL_SYSTEM_PROMPT supplies optional instructions for this turn.
RILL_CONTEXT_WINDOW can lower the model context window in tokens.
With no Skills or MCP server, echo is the default tool. --workspace allows reading files and sending results to the model.
--allow-write enables write and edit. Repeat --allow-bash for each exact command.
--mcp-config FILE starts a trusted local server outside the workspace tools. Use an absolute path.
--trust-project loads workspace AGENTS.md (or CLAUDE.md) and workspace .agents/skills.
Skills come from DIR/.agents/skills, RILL_SKILLS_DIRS, ~/.rill/skills and ~/.agents/skills. --skill NAME loads one for this turn.
Pipe a prompt on stdin or pass one argument. Ctrl+C cancels the request.
Reply text goes to stdout and turn details go to stderr.`;

async function main() {
  let args;
  try {
    args = parseArgs({ allowPositionals: true, options: {
      model: { type: "string" }, thinking: { type: "string" }, list: { type: "boolean" }, help: { type: "boolean", short: "h" },
      "new-session": { type: "boolean" }, session: { type: "string" }, "list-sessions": { type: "boolean" },
      workspace: { type: "string" }, "allow-write": { type: "boolean" },
      "allow-bash": { type: "string", multiple: true }, daemon: { type: "boolean" },
      "mcp-config": { type: "string" }, "trust-project": { type: "boolean" }, skill: { type: "string" },
    } });
  } catch {
    console.error(help);
    return 2;
  }
  if (args.values.help) {
    console.log(help);
    return 0;
  }
  const { "new-session": create, session: id, "list-sessions": list, daemon = false } = args.values;
  const extraKeys = Object.keys(args.values).filter(key => key !== "daemon");
  if ((create && id !== undefined) || ((list || args.values.list) &&
      (args.positionals.length || extraKeys.length > 1))) {
    console.error(help);
    return 2;
  }
  if (list) {
    try {
      const location = { cwd: process.cwd() };
      const sessions = daemon
        ? await createDaemonBackend().list(location)
        : await createLocalBackend().list(location);
      console.log(JSON.stringify(sessions));
      return 0;
    } catch (error) {
      console.error(error instanceof RuntimeNotRunningError ? error.message :
        "Cannot list sessions. Check the session directory and permissions.");
      return 1;
    }
  }
  const adapter = piAdapter(args.values.thinking);
  if (args.values.list) {
    console.log(adapter.list().join("\n"));
    return 0;
  }
  const { workspace, "allow-write": write = false, "allow-bash": commands = [],
    "trust-project": trustProject = false, skill } = args.values;
  if ((!workspace && (write || commands.length || trustProject)) || workspace === "" ||
      commands.some(c => !c.trim()) || (skill !== undefined && !skill.trim())) {
    console.error("Supply --workspace DIR with --allow-write, --allow-bash or --trust-project, and nonempty names.");
    return 2;
  }
  const prompt = args.positionals[0] ?? (process.stdin.isTTY ? "" : await text(process.stdin));
  if (!prompt.trim() || args.positionals.length > 1) {
    console.error(help);
    return 2;
  }

  let limit, mcp;
  try {
    mcp = readMcpConfig(args.values["mcp-config"]);
    limit = contextWindowLimit();
  } catch (error) {
    console.error((error as Error).message);
    return 2;
  }
  let access;
  let requestWorkspace = workspace;
  if (daemon && workspace) {
    try {
      access = await prepareWorkspace(workspace, write, commands);
      requestWorkspace = workspacePath(access.root);
    } catch {
      console.error("Cannot open workspace. Use an existing Linux directory that does not contain ~/.rill.");
      return 2;
    }
  }
  const backend = daemon ? createDaemonBackend() : createLocalBackend(adapter);
  const controller = new AbortController();
  const cancel = () => controller.abort();
  let exitCode = 1;
  process.on("SIGINT", cancel);
  if (mcp) process.on("SIGTERM", cancel);
  try {
    await backend.run({
      model: args.values.model, thinking: args.values.thinking, prompt, windowLimit: limit,
      cwd: process.cwd(), ...(requestWorkspace === undefined ? {} : { workspace: requestWorkspace }),
      write, commands,
      mcp, trustProject, ...(skill === undefined ? {} : { selectedSkill: skill }),
      id, fresh: create,
    }, controller.signal, event => {
      if (event.type === "text") process.stdout.write(event.delta);
      if (event.type === "rejected") {
        console.error(event.error);
        exitCode = controller.signal.aborted ? 130 : event.exitCode;
      }
      if (event.type === "finish") {
        console.error(JSON.stringify(event.report));
        exitCode = event.report.reason === "stop" ? 0 : event.report.reason === "aborted" ? 130 : 1;
      }
    }, !!create || id !== undefined);
    return exitCode;
  } finally {
    process.off("SIGINT", cancel);
    if (mcp) process.off("SIGTERM", cancel);
    await access?.root.close();
  }
}

process.exitCode = await main();
