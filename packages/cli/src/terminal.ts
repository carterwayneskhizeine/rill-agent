import { runTurn } from "../../agent/src/turn.ts";
import { randomUUID } from "node:crypto";
import { parseArgs } from "node:util";
import { text } from "node:stream/consumers";
import { piAdapter } from "../../ai/src/pi-model.ts";
import { openWorkspace } from "../../tools/src/workspace.ts";

const help = `Usage: rill model --list
       rill model [--model provider/id] [--workspace DIR [--allow-write] [--allow-bash COMMAND]...] [prompt]

Default: deepseek/deepseek-flash. Override with RILL_MODEL. Set <PROVIDER>_API_KEY
using uppercase letters and underscores, e.g. DEEPSEEK_API_KEY.
RILL_SYSTEM_PROMPT supplies optional instructions for this turn.
Only echo is enabled by default. --workspace allows reading files and sending results to the model.
--allow-write enables write and edit. Repeat --allow-bash for each exact read-only check (requires bwrap).
Pipe a prompt on stdin or pass one argument. Ctrl+C cancels the request.
Reply text goes to stdout and turn details go to stderr.`;

async function main() {
  let args;
  try {
    args = parseArgs({ allowPositionals: true, options: {
      model: { type: "string" }, list: { type: "boolean" }, help: { type: "boolean", short: "h" },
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
  const adapter = piAdapter();
  const catalog = adapter.list();
  if (args.values.list) {
    console.log(catalog.join("\n"));
    return 0;
  }
  const model = args.values.model ?? process.env.RILL_MODEL ?? "deepseek/deepseek-flash";
  if (!model || !catalog.includes(model)) {
    console.error("Select a model from ./rill model --list with --model provider/id or RILL_MODEL.");
    return 2;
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

  let root;
  try {
    if (workspace) root = await openWorkspace(workspace);
  } catch {
    console.error("Cannot open workspace. Use an existing Linux directory.");
    return 2;
  }
  const turn = randomUUID();
  const start = performance.now();
  const controller = new AbortController();
  const cancel = () => controller.abort();
  process.on("SIGINT", cancel);
  try {
    const tools = root ? (await import("../../tools/src/index.ts")).workspaceTools(root, write, commands) : [];
    const result = await runTurn(adapter, { model, prompt, systemPrompt: process.env.RILL_SYSTEM_PROMPT, sessionId: turn, signal: controller.signal },
      delta => process.stdout.write(delta), tools);
    console.error(JSON.stringify({ turn, model, elapsedMs: Math.round(performance.now() - start), ...result }));
    return result.reason === "stop" ? 0 : result.reason === "aborted" ? 130 : 1;
  } finally {
    process.off("SIGINT", cancel);
    await root?.close();
  }
}

process.exitCode = await main();
