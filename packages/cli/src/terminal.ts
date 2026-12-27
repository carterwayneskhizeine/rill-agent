import type { Session } from "../../agent/src/session.ts";
import { runTurn } from "../../agent/src/turn.ts";
import { realpathSync } from "node:fs";
import { randomUUID } from "node:crypto";
import { parseArgs } from "node:util";
import { text } from "node:stream/consumers";
import { piAdapter } from "../../ai/src/pi-model.ts";
import { openWorkspace } from "../../tools/src/workspace.ts";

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
  const catalog = adapter.list();
  if (args.values.list) {
    console.log(catalog.join("\n"));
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

  const limit = process.env.RILL_CONTEXT_WINDOW;
  if (limit !== undefined && (!/^[1-9][0-9]*$/.test(limit) || !Number.isSafeInteger(Number(limit)))) {
    console.error("Set RILL_CONTEXT_WINDOW to a positive integer.");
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
  let session: Session | undefined;
  process.on("SIGINT", cancel);
  try {
    if (create || id !== undefined) {
      const { openSession, SessionError } = await import("../../agent/src/session.ts");
      try {
        session = await openSession(id, root && realpathSync("/proc/self/fd/" + root.fd));
      } catch (error) {
        if (error instanceof SessionError) console.error(error.message);
        else if (error instanceof Error && "code" in error && error.code === "ELOCKED") {
          console.error("Session is busy. Wait for the current turn to finish.");
        } else console.error("Cannot open session. Check permissions and transcript integrity.");
        return 2;
      }
    }
    const model = args.values.model ?? session?.savedModel ?? process.env.RILL_MODEL ?? "deepseek/deepseek-flash";
    if (!model || !catalog.includes(model)) {
      console.error("Select a model from ./rill model --list with --model provider/id or RILL_MODEL.");
      return 2;
    }
    const tools = root ? (await import("../../tools/src/index.ts")).workspaceTools(root, write, commands) : [];
    const result = await runTurn(adapter, {
      model, prompt, systemPrompt: process.env.RILL_SYSTEM_PROMPT,
      sessionId: session?.id ?? turn, signal: controller.signal,
      session, windowLimit: limit ? Number(limit) : undefined,
    }, delta => process.stdout.write(delta), tools);
    session?.finish(turn, result.reason, result.compaction);
    console.error(JSON.stringify({
      turn, sessionId: result.modelCalls ? session?.id : undefined, model,
      elapsedMs: Math.round(performance.now() - start), ...result,
    }));
    return result.reason === "stop" ? 0 : result.reason === "aborted" ? 130 : 1;
  } catch {
    console.error("Turn interrupted. Check the session and workspace before retrying.");
    return 1;
  } finally {
    process.off("SIGINT", cancel);
    await root?.close();
    await session?.close();
  }
}

process.exitCode = await main();
