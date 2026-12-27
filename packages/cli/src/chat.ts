import { parseArgs } from "node:util";
import { ProcessTerminal, TuiMainScreen, isKeyRelease, matchesKey } from "@earendil-works/pi-tui";
import {
  contextWindowLimit, executeTurn, modelProvider, modelSelectionError, prepareWorkspace, selectModel, workspacePath,
} from "../../agent/src/execute.ts";
import { listSessions, readSession, sessionErrorMessage, type SessionState, type SessionView } from "../../agent/src/session.ts";
import { toolNames } from "../../agent/src/turn.ts";
import type { ModelAdapter, TokenUsage } from "../../ai/src/model.ts";
import { piAdapter } from "../../ai/src/pi-model.ts";
import { ChatView, commands } from "./chat-view.ts";

const help = `Usage: rill chat --workspace DIR [--model provider/id | --session ID]

Chat associates saved conversations with the workspace. Set <PROVIDER>_API_KEY for the selected model.
Enter sends the prompt. Shift+Enter or Ctrl+J adds a line. Up recalls a prompt.
Esc or Ctrl+C cancels a turn. Ctrl+C while idle exits chat.

${commands.map(command => `/${command.name}  ${command.description}`).join("\n")}`;

async function chat(adapter: ModelAdapter, access: Awaited<ReturnType<typeof prepareWorkspace>>, path: string,
    model: string | undefined, initial: SessionView | undefined, windowLimit?: number) {
  const terminal = new ProcessTerminal();
  const screen = new TuiMainScreen(terminal, true);
  const view = new ChatView(screen, path, toolNames(access.tools), submit);
  const location = () => ({ cwd: path, workspace: workspacePath(access.root) });
  let session: SessionState | undefined = initial;
  let override = model;
  let usage: TokenUsage | undefined = initial?.usage;
  let controller: AbortController | undefined;
  let pending: Promise<void> | undefined;
  let closing = false;
  const exit = Promise.withResolvers<number>();
  const shutdown = new AbortController();

  const selectedModel = () => selectModel(override, session?.savedModel);
  const updateFooter = () => view.setFooter(selectedModel(), session?.id, usage);

  function stop(code: number) {
    if (closing) return;
    closing = true;
    shutdown.abort();
    controller?.abort();
    exit.resolve(code);
  }

  function interrupt(idleCode: number) {
    if (!controller) stop(idleCode);
    else if (!closing && !controller.signal.aborted) {
      controller.abort();
      view.busy("Cancelling turn…");
    }
  }

  function perform(message: string, action: () => Promise<void>) {
    view.setSubmitting(false);
    view.busy(message);
    pending = Promise.resolve().then(action).catch(() => stop(1)).finally(() => {
      pending = undefined;
      controller = undefined;
      if (!closing) {
        view.setSubmitting(true);
        view.ready();
      }
    });
  }

  function showSession(next?: SessionView) {
    session = next;
    usage = next?.usage;
    view.showSession(next);
    updateFooter();
    screen.requestRender(true);
  }

  function chooseModel(filter: string) {
    view.choose("Choose a model · filter by provider/id", adapter.list().map(id => ({ value: id, label: id })), item => {
      const choose = () => { override = item.value; updateFooter(); };
      const provider = modelProvider(item.value);
      if (provider === modelProvider(selectedModel())) choose();
      else view.choose(`Rill will send this session’s history to ${provider} on the next turn. Switch provider?`, [
        { value: "cancel", label: "Cancel" }, { value: "switch", label: `Switch to ${provider}` },
      ], choice => { if (choice.value === "switch") choose(); });
    }, filter);
  }

  function chooseSession(filter: string) {
    perform("Looking up sessions…", async () => {
      try {
        const sessions = await listSessions(location(), shutdown.signal);
        if (closing) return;
        if (!sessions.length) {
          view.notice("There are no saved conversations for this workspace.");
          return;
        }
        view.choose("Resume a session · filter by ID", sessions.map(({ id, modified, messageCount }) => ({
          value: id, label: id, description: `${modified.toISOString().slice(0, 16)}Z · ${messageCount} messages`,
        })), item => {
          perform("Opening session…", async () => {
            try {
              const next = await readSession(item.value, location());
              if (closing) return;
              override = undefined;
              showSession(next);
            } catch (error) {
              if (!closing) view.notice(sessionErrorMessage(error));
            }
          });
        }, filter);
      } catch (error) {
        if (!closing) view.notice("Cannot list sessions. " + sessionErrorMessage(error));
      }
    });
  }

  async function send(prompt: string, signal: AbortSignal) {
    let started = false;
    await executeTurn(adapter, {
      prompt, model: override, signal, windowLimit, workspace: access,
      session: { id: session?.id, cwd: path, expectedProvider: modelProvider(session?.savedModel) },
    }, event => {
      if (closing) return;
      switch (event.type) {
        case "start":
          started = true;
          if (event.session?.revision && event.session.revision !== session?.revision) showSession(event.session);
          usage = undefined;
          view.addPrompt(prompt);
          view.setFooter(event.model, session?.id, usage);
          break;
        case "usage":
          usage = event.usage;
          updateFooter();
          break;
        case "rejected":
          if (!started) view.restoreDraft(prompt);
          view.settle();
          view.notice(event.error);
          break;
        case "finish": {
          view.settle();
          if (event.session) {
            session = event.session;
            override = undefined;
          }
          usage = event.report.usage;
          updateFooter();
          const { reason, error } = event.report;
          if (reason === "aborted") view.notice("Turn cancelled.");
          else if (reason !== "stop") view.notice(error ?? "Turn ended before the model completed its answer.");
          break;
        }
        default:
          view.progress(event, signal.aborted);
      }
    });
  }

  function submit(text: string) {
    if (!text || pending || closing) return;
    if (!text.startsWith("/")) {
      controller = new AbortController();
      const signal = controller.signal;
      perform("Waiting for the model…", () => send(text, signal));
      return;
    }
    const [command, ...args] = text.split(/\s+/);
    if (command === "/model") chooseModel(args.join(" "));
    else if (command === "/resume") chooseSession(args.join(" "));
    else if (command === "/new" && !args.length) {
      override = selectedModel();
      showSession();
    } else if (command === "/help" && !args.length) view.notice(help);
    else if (command === "/exit" && !args.length) stop(0);
    else view.notice("Unknown command. Use /help to see the available commands.");
  }

  view.showSession(initial);
  view.ready();
  updateFooter();
  screen.addInputListener(key => {
    if (closing || isKeyRelease(key)) return { consume: true };
    if (matchesKey(key, "ctrl+c")) {
      interrupt(0);
      return { consume: true };
    }
    if (controller && matchesKey(key, "escape")) {
      interrupt(0);
      return { consume: true };
    }
  });

  const onInterrupt = () => interrupt(130);
  const onHangup = () => stop(129);
  const onTerminate = () => stop(143);
  const onQuit = () => stop(131);
  const onFatal = () => stop(1);
  process.on("SIGINT", onInterrupt);
  process.on("SIGHUP", onHangup);
  process.on("SIGTERM", onTerminate);
  process.on("SIGQUIT", onQuit);
  process.on("uncaughtException", onFatal);
  const wasRaw = process.stdin.isRaw;
  let code: number;
  try {
    screen.start();
    code = await exit.promise;
  } finally {
    view.stopProgress();
    try {
      try {
        await terminal.drainInput(250);
      } finally {
        screen.stop();
      }
    } finally {
      if (process.stdin.isRaw !== wasRaw) process.stdin.setRawMode(wasRaw);
      await pending?.catch(() => {});
      process.off("SIGINT", onInterrupt);
      process.off("SIGHUP", onHangup);
      process.off("SIGTERM", onTerminate);
      process.off("SIGQUIT", onQuit);
      process.off("uncaughtException", onFatal);
    }
  }
  if (code === 1) console.error("Interactive terminal stopped unexpectedly.");
  return code;
}

async function main() {
  let values;
  try {
    ({ values } = parseArgs({ options: {
      model: { type: "string" }, session: { type: "string" }, workspace: { type: "string" },
      help: { type: "boolean", short: "h" },
    } }));
  } catch {
    console.error(help);
    return 2;
  }
  if (values.help) { console.log(help); return 0; }
  if (!values.workspace || (values.model !== undefined && values.session !== undefined)) {
    console.error(help);
    return 2;
  }
  if (!process.stdin.isTTY || !process.stdout.isTTY) {
    console.error("rill chat needs an interactive terminal. Use rill model for piped input or output.");
    return 2;
  }
  const adapter = piAdapter();
  if (values.session === undefined && !adapter.list().includes(selectModel(values.model))) {
    console.error(modelSelectionError);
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
    access = await prepareWorkspace(values.workspace);
  } catch {
    console.error("Cannot open workspace. Use an existing Linux directory.");
    return 2;
  }
  try {
    const path = workspacePath(access.root);
    let initial;
    try {
      if (values.session !== undefined) initial = await readSession(values.session, { cwd: path, workspace: path });
    } catch (error) {
      console.error(sessionErrorMessage(error));
      return 2;
    }
    return await chat(adapter, access, path, values.model, initial, limit);
  } catch {
    console.error("Interactive terminal stopped unexpectedly.");
    return 1;
  } finally {
    await access.root.close();
  }
}

process.exitCode = await main();
