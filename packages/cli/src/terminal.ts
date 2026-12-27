import { runTurn } from "../../agent/src/turn.ts";
import { randomUUID } from "node:crypto";
import { parseArgs } from "node:util";
import { text } from "node:stream/consumers";
import { piAdapter } from "../../ai/src/pi-model.ts";

const help = `Usage: rill model --list
       rill model [--model provider/id] [prompt]

Default: deepseek/deepseek-flash. Override with RILL_MODEL. Set <PROVIDER>_API_KEY
using uppercase letters and underscores, e.g. DEEPSEEK_API_KEY.
Use the echo tool to repeat a value. Pipe a prompt on stdin or pass one argument. Ctrl+C cancels the request.
Reply text goes to stdout and turn details go to stderr.`;

async function main() {
  let args;
  try {
    args = parseArgs({ allowPositionals: true, options: {
      model: { type: "string" }, list: { type: "boolean" }, help: { type: "boolean", short: "h" },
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
  const prompt = args.positionals[0] ?? (process.stdin.isTTY ? "" : await text(process.stdin));
  if (!prompt.trim() || args.positionals.length > 1) {
    console.error(help);
    return 2;
  }

  const turn = randomUUID();
  const start = performance.now();
  const controller = new AbortController();
  const cancel = () => controller.abort();
  process.on("SIGINT", cancel);
  try {
    const result = await runTurn(adapter, { model, prompt, sessionId: turn, signal: controller.signal },
      delta => process.stdout.write(delta));
    console.error(JSON.stringify({ turn, model, elapsedMs: Math.round(performance.now() - start), ...result }));
    return result.reason === "stop" ? 0 : result.reason === "aborted" ? 130 : 1;
  } finally {
    process.off("SIGINT", cancel);
  }
}

process.exitCode = await main();
