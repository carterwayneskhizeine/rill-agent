import { readFileSync } from "node:fs";
import { exportMarkdown, projectTrust } from "./chat-files.ts";
import { call, RuntimeNotRunningError } from "./runtime-client.ts";
import { launchSettings } from "./settings.ts";
import { createLocalBackend } from "./local-backend.ts";
import { createDaemonBackend } from "./daemon-backend.ts";
import type { ChatBackend, PermissionTransport } from "./backend.ts";
import { buildTurnSystemPrompt, delegationInstructions, delegationTool, statusTool } from "../../agent/src/system-prompt.ts";
import { readMcpConfig, type McpConfig, type McpStatus } from "../../agent/src/mcp.ts";
import { parseArgs } from "node:util";
import { createInitialSystemMessage, toToolDeclaration } from "@earendil-works/pi-ai";
import { ProcessTerminal, TuiAltScreen, isKeyRelease, matchesKey } from "@earendil-works/pi-tui";
import { contextSnapshot } from "../../agent/src/context.ts";
import {
  contextWindowLimit, modelProvider, modelSelectionError, prepareWorkspace, selectModel, workspacePath,
} from "../../agent/src/execute.ts";
import { historyTools } from "../../agent/src/history.ts";
import {
  sessionHistory,
  type SessionView, type TurnMetrics,
} from "../../agent/src/session.ts";
import {
  configuredSkillDirs, loadSkillBody, loadTurnResources, type DiscoveredSkill, type TurnResources,
} from "../../agent/src/resources.ts";
import { createSkillTool } from "../../agent/src/skill-tool.ts";
import { suggestNextMessage } from "../../agent/src/suggestion.ts";
import { toolNames, turnToolDeclarations } from "../../agent/src/turn.ts";
import { sources, updateKey } from "../../ai/src/auth.ts";
import type { TokenUsage } from "../../ai/src/model.ts";
import { piAdapter } from "../../ai/src/pi-model.ts";
import { resultText } from "../../agent/src/task-results.ts";
import { workspaceTools } from "../../tools/src/index.ts";
import {
  modeDescriptions, modeGrant, modeLabels, parsePermissionMode, permissionChoices,
  type ApprovalDecision, type PermissionMode, type PermissionRequest, type SelectablePermissionMode,
} from "../../tools/src/permissions.ts";
import type { BashCommands } from "../../tools/src/bash.ts";
import { ChatView, commands, displayFilter } from "./chat-view.ts";
import {
  displayPath, formatProjectInstructions, permissionSummary, readGitBranch, statusReport,
  type ChatStatus, type TurnStatus,
} from "./status.ts";

const help = `Usage: rill chat [--daemon] --workspace DIR [--model provider/id | --session ID] [--trust-project] [--mcp-config FILE] [--permissions MODE] [--allow-all] [--allow-write] [--allow-bash COMMAND]... [--no-suggestions]

Chat runs locally in this process by default with Pi native sessions under ~/.rill/sessions for this workspace.
--daemon uses the explicit Durable Rill app server; start it first with rill app-server daemon start.
Use /login or set <PROVIDER>_API_KEY for the selected model.
Local chat has no background tasks or delegation; start the app server and use --daemon for those.
Workspace access starts read-only unless you choose a mode or launch grants.
--permissions MODE selects ask (Ask for approval), approve (Approve for me), full (Full Access) or read-only (Read Only).
--allow-all selects Full Access: workspace read, write, edit and host Bash. Bash starts in the workspace and sees the host filesystem and network.
--allow-write enables write and edit. Repeat --allow-bash for each exact command.
--permissions cannot be combined with --allow-all, --allow-write or --allow-bash; --allow-all takes precedence over the older flags.
A mode or approval lasts only for this process; resuming a saved conversation does not restore it.
--mcp-config FILE starts a trusted local server outside the workspace tools. Use an absolute path.
--trust-project loads workspace AGENTS.md (or CLAUDE.md) and workspace .agents/skills.
Skills come from DIR/.agents/skills, RILL_SKILLS_DIRS, ~/.rill/skills and ~/.agents/skills. Use /skills to list them.
Use /permissions to choose a mode, and confirm or deny operations that need approval.
Enter sends the prompt. Shift+Enter or Ctrl+J adds a line. Up recalls a prompt. Tab accepts a suggested next message. Type @ to select a workspace file.
Thinking opens expanded. Ctrl+O toggles all thinking and tool regions. Page Up and Page Down scroll.
Esc or Ctrl+C cancels a turn. Ctrl+C at idle leaves chat open; use /exit or /quit to leave.
Suggested next messages are on by default. --no-suggestions or /suggestions off turns them off.
They use the selected model once after a successful turn and are never saved unless entered.

${commands.map(command => `/${command.name}  ${command.description}`).join("\n")}`;

type PermissionState =
  | { kind: "legacy"; write: boolean; commands: BashCommands }
  | { kind: "mode"; mode: SelectablePermissionMode };

function stateGrants(state: PermissionState) {
  return state.kind === "legacy" ? { write: state.write, commands: state.commands } :
    modeGrant(state.mode, { write: false, commands: [] });
}

function stateMode(state: PermissionState) {
  return state.kind === "mode" ? state.mode : "legacy";
}

function stateLabel(state: PermissionState) {
  return state.kind === "mode" ? modeLabels[state.mode] : permissionSummary(state.write, state.commands);
}

interface SuggestionSeed {
  sessionId: string;
  turnId: string;
  model: string;
  messages: SessionView["messages"];
}

interface PendingSkill {
  info: DiscoveredSkill;
  body: string;
}

interface SuggestionStats {
  requests: number;
  tokens: number;
  input: number;
  output: number;
  lastElapsedMs?: number;
}

function suggestionTurn(turn?: TurnMetrics, usage?: TokenUsage, reason?: string): TurnStatus | undefined {
  if (!turn && !usage && reason === undefined) return undefined;
  return {
    usage, elapsedMs: turn?.elapsedMs, reason, modelCalls: turn?.modelCalls, toolCalls: turn?.toolCalls,
  };
}

async function chat(adapter: ReturnType<typeof piAdapter>, access: Awaited<ReturnType<typeof prepareWorkspace>>, path: string,
    model: string | undefined, initial: SessionView | undefined, windowLimit: number | undefined,
    suggestionsEnabledInitially: boolean, trustProject: boolean, mcp: McpConfig | undefined, backend: ChatBackend,
    initialPermission: PermissionState = { kind: "legacy", write: access.write, commands: access.commands }) {
  const local = backend.kind === "local";
  const terminal = new ProcessTerminal();
  const screen = new TuiAltScreen(terminal, true, undefined, { mouse: true, copyOnSelect: false });
  const view = new ChatView(screen, path, submit, access.root);
  let launchTrust = trustProject;
  trustProject ||= projectTrust(path);
  const location = () => ({ cwd: path, workspace: workspacePath(access.root) });
  let session: SessionView | undefined = initial;
  let fresh = false;
  let deliveryCursor: number | undefined;
  let deliveryLoading = false;
  let deliveryScope = 0;
  let runningTasks = 0;
  let override = model;
  let turn: TurnStatus | undefined = initial
    ? suggestionTurn({ elapsedMs: initial.elapsedMs, modelCalls: initial.modelCalls, toolCalls: initial.toolCalls },
      initial.usage, initial.reason)
    : undefined;
  let branch = readGitBranch(path);
  let controller: AbortController | undefined;
  let pending: Promise<void> | undefined;
  let closing = false;
  let suggestionsEnabled = suggestionsEnabledInitially;
  let suggestionSeed: SuggestionSeed | undefined;
  let suggestionScope: { sessionId: string; turnId: string; model: string } | undefined;
  let suggestionController: AbortController | undefined;
  let suggestionTask: Promise<void> | undefined;
  let latestTurnId: string | undefined;
  const suggestionStats: SuggestionStats = { requests: 0, tokens: 0, input: 0, output: 0 };
  const exit = Promise.withResolvers<number>();
  const shutdown = new AbortController();

  let permission: PermissionState = initialPermission;
  let activeSend: ((frame: unknown) => void) | undefined;
  const selectedModel = () => selectModel(override, session?.savedModel);
  const currentGrants = () => stateGrants(permission);
  const workspaceView = () => ({ root: access.root, path, write: currentGrants().write });
  const currentTools = () => permission.kind === "legacy" ? access.tools :
    workspaceTools(access.root, currentGrants().write, currentGrants().commands);
  let mcpStatus: McpStatus | undefined = mcp && { server: mcp.name, state: "idle", tools: [] };
  let mcpDeclarations: ReturnType<typeof turnToolDeclarations> = [];
  let resources: TurnResources = loadTurnResources({
    workspace: workspaceView(), trustProject, extraDirs: configuredSkillDirs(),
  });
  let pendingSkill: PendingSkill | undefined;

  function refreshResources() {
    if (workspacePath(access.root) !== path) throw new Error("Workspace moved. Reopen chat.");
    trustProject = launchTrust || projectTrust(path);
    resources = loadTurnResources({
      workspace: workspaceView(), trustProject, extraDirs: configuredSkillDirs(),
    });
  }

  function skillTools(preloaded?: string) {
    return resources.skills.skills.length
      ? [createSkillTool({ skills: resources.skills.skills, ...(preloaded ? { preloaded } : {}) })]
      : [];
  }

  function updateStatus() {
    const current = selectedModel();
    const capabilities = adapter.capabilities?.(current);
    const thinking = adapter.thinking();
    if (thinking && (!capabilities?.reasoning || !capabilities.thinkingLevels.includes(thinking))) {
      adapter.setThinking();
      view.notice("The selected model does not support that thinking level. Using its default.");
    }
    const selected = pendingSkill ? { skill: pendingSkill.info, body: pendingSkill.body } : undefined;
    const harness = [...skillTools(pendingSkill?.info.name), ...historyTools(session?.summary)];
    const background = local ? [] : session?.hasTasks ? [delegationTool, statusTool] : [delegationTool];
    const tools = currentTools();
    const system = createInitialSystemMessage(
      buildTurnSystemPrompt(current, resources, selected, workspaceView()) +
        (local ? "" : "\n\n" + delegationInstructions),
      [...turnToolDeclarations(tools, harness), ...mcpDeclarations, ...background.map(tool => toToolDeclaration(tool))],
    );
    const history = sessionHistory({
      messages: session?.messages ?? [], ...(session?.summary === undefined ? {} : { summary: session.summary }),
    });
    const context = capabilities ? contextSnapshot(
      system ? [system, ...history] : history, capabilities.contextWindow, capabilities.maxTokens, windowLimit,
    ) : undefined;
    const grants = currentGrants();
    const status: ChatStatus = {
      thinking: adapter.thinking(), workspace: path, runningTasks, ...(branch === undefined ? {} : { branch }),
      write: grants.write, commands: grants.commands, permissionMode: stateMode(permission),
      tools: [...toolNames(tools, harness), ...background.map(tool => tool.name)], model: current, ...(capabilities ? { capabilities } : {}),
      ...(context ? { context } : {}), ...(session ? { session: session.id } : {}),
      ...(turn ? { turn } : {}), suggestions: suggestionsEnabled,
      mcp: mcpStatus, projectInstructions: resources.instructions, skills: resources.skills.skills.length,
      ...(pendingSkill ? { selectedSkill: pendingSkill.info.name } : {}),
    };
    view.setStatus(status);
    return status;
  }

  async function refreshTasks() {
    if (local || closing || pending || deliveryLoading || !session) return;
    const scope = deliveryScope;
    deliveryLoading = true;
    try {
      const activity = await call("activity", [session.id, location(), deliveryCursor], { signal: shutdown.signal });
      if (scope !== deliveryScope || closing || pending) return;
      for (const { result } of activity.results) view.notice(resultText(result));
      deliveryCursor = activity.latest;
      if (activity.results.length) {
        await call("acknowledge", [session.id, location(), deliveryCursor], { signal: shutdown.signal });
        if (scope !== deliveryScope || closing) return;
      }
      if (runningTasks !== activity.running) {
        runningTasks = activity.running;
        updateStatus();
      }
    } catch {
      // A later refresh can read persisted results after the connection returns.
    } finally { deliveryLoading = false; }
  }

  function taskCommand(args: string[]) {
    if (local) {
      view.notice("Background tasks and delegation are available with the Rill app server. " +
        "Start it with: rill app-server daemon start, then open rill chat --daemon.");
      return;
    }
    if (!session) return view.notice("There are no background tasks for this conversation.");
    const id = session.id;
    perform("Looking up tasks…", async () => {
      try {
        if (!args.length || (args[0] === "group" && args.length > 1)) {
          const tasks = await call("listChatTasks", [id, location()], { signal: shutdown.signal });
          const selected = args.length ? tasks.filter(task => "workline" in task && task.workline === args.slice(1).join(" ")) : tasks;
          view.notice(selected.length ? selected.map(task => "goal" in task && task.goal
            ? `#${task.id} · ${task.state} · ${task.workline ? task.workline + " · " : ""}${task.goal.replace(/\s+/g, " ").slice(0, 100)}`
            : `#${task.id} · ${task.state}`).join("\n") : "There are no background tasks for this conversation.");
        } else if (args.length === 1 && /^[1-9][0-9]*$/.test(args[0])) {
          const task = await call("chatTask", [args[0], location(), id], { signal: shutdown.signal });
          const last = task.attempts.at(-1);
          view.notice([
            `Task ${task.id} · ${task.state} · worker conversation ${task.conversation}`,
            task.workline, task.goal, `${task.worker?.model} · attempt ${last?.attempt ?? 0}`,
            last?.answer, last?.reason, ...task.remaining,
            ...last?.effects.map(effect => `${effect.path} · ${effect.outcome ?? effect.phase}`) ?? [],
          ].filter(Boolean).join("\n"));
        } else if (args.length === 2 && args[0] === "cancel") {
          await call("chatTask", [args[1], location(), id, true], { signal: shutdown.signal });
        } else if (args.length === 2 && args[0] === "resume") {
          refreshResources();
          const task = await call("resumeChatTask", [args[1], location(), id, {
            grants: { command: "resume", workspace: path, write: currentGrants().write, commands: currentGrants().commands,
              ...(permission.kind === "mode" ? { permissionMode: permission.mode } : {}), trustProject },
            settings: launchSettings(), mcp, windowLimit,
          }], { signal: shutdown.signal });
          view.notice(`Task ${task.id} · ${task.state}`);
        } else view.notice("Use /tasks, /tasks group NAME, /tasks ID, /tasks cancel ID or /tasks resume ID.");
      } catch (error) {
        if (!closing) view.notice((error as Error).message);
      }
    });
  }

  function invalidateSuggestion() {
    suggestionScope = undefined;
    latestTurnId = undefined;
    suggestionSeed = undefined;
    suggestionController?.abort();
    suggestionController = undefined;
    view.clearSuggestion();
  }

  function stop(code: number) {
    if (closing) return;
    closing = true;
    invalidateSuggestion();
    view.cancelChoice();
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
    pending = Promise.resolve().then(action).catch(() => stop(1)).finally(async () => {
      pending = undefined;
      controller = undefined;
      if (!closing) {
        view.setSubmitting(true);
        view.ready();
        updateStatus();
        void refreshTasks();
        const seed = suggestionSeed;
        suggestionSeed = undefined;
        if (seed) startSuggestion(seed);
      }
    });
  }

  function showSession(next?: SessionView, keepSkill = false) {
    invalidateSuggestion();
    if (!keepSkill) pendingSkill = undefined;
    refreshResources();
    session = next;
    if (next) fresh = false;
    turn = next
      ? suggestionTurn({ elapsedMs: next.elapsedMs, modelCalls: next.modelCalls, toolCalls: next.toolCalls },
        next.usage, next.reason)
      : undefined;
    branch = readGitBranch(path);
    view.showSession(next);
    deliveryScope++;
    deliveryCursor = undefined;
    runningTasks = 0;
    updateStatus();
    screen.requestRender(true);
  }

  function chooseThinking(level: string) {
    const capabilities = adapter.capabilities?.(selectedModel());
    const levels = capabilities?.thinkingLevels;
    if (!capabilities?.reasoning || !levels?.some(item => item !== "off")) {
      view.notice("This model does not support thinking settings.");
      return;
    }
    if (!level) {
      view.choose("Thinking · current: " + (adapter.thinking() ?? "default"),
        levels.map(value => ({ value, label: value })), item => chooseThinking(item.value));
    } else if (levels.includes(level) || level === "default") {
      adapter.setThinking(level === "default" ? undefined : level);
      updateStatus();
    } else view.notice("Choose a thinking level from " + levels.join(", ") + ".");
  }

  function applyPermission(mode: SelectablePermissionMode) {
    permission = { kind: "mode", mode };
    activeSend?.({ permission: { mode } });
    updateStatus();
    view.notice(`Permission mode: ${modeLabels[mode]}. ${modeDescriptions[mode]} ` +
      "Applies to subsequent tool calls in this chat; resuming a conversation does not restore it.");
  }

  function choosePermissions(level?: string) {
    if (level !== undefined) {
      const mode = parsePermissionMode(level);
      if (!mode) view.notice("Use /permissions ask, approve, full or read-only.");
      else applyPermission(mode);
      return;
    }
    view.choose(`Permission mode · current: ${stateLabel(permission)}`,
      permissionChoices.map(({ value, label, description }) => ({ value, label, description })),
      item => applyPermission(item.value as SelectablePermissionMode), undefined, undefined,
      permission.kind === "mode" ? permission.mode : permission.write || permission.commands.length ? undefined : "read-only");
  }

  function requestApproval(request: PermissionRequest, signal: AbortSignal): Promise<ApprovalDecision> {
    if (closing || signal.aborted) return Promise.resolve("cancel");
    return new Promise(resolve => {
      let done = false;
      const finish = (decision: ApprovalDecision, abortTurn = false) => {
        if (done) return;
        done = true;
        signal.removeEventListener("abort", onAbort);
        if (abortTurn && controller && !controller.signal.aborted) controller.abort();
        resolve(decision);
      };
      const onAbort = () => {
        view.cancelChoice();
        finish("cancel");
      };
      signal.addEventListener("abort", onAbort, { once: true });
      const kind = request.kind === "bash" ? "Run Bash command" : request.kind === "write" ? "Write file" :
        request.kind === "edit" ? "Edit file" : "Run MCP tool";
      const detail = request.kind === "bash" ? request.command ?? "(missing command)" :
        request.kind === "write" || request.kind === "edit" ? request.target ?? "(missing path)" :
        [request.target ?? request.tool, request.preview].filter(Boolean).join(" ");
      const preview = request.kind === "write" && request.preview ? `\nContent preview: ${request.preview}` : "";
      const title = view.safeText(`${kind}?\n${detail}${preview}\n${request.reason}`);
      view.choose(title, [
        { value: "approve", label: "Approve once", description: `Run this ${request.tool} operation once.` },
        { value: "deny", label: "Deny", description: "Skip the operation and return the denial to the model." },
        { value: "cancel", label: "Cancel turn", description: "Stop this turn without running the operation." },
      ], item => finish(item.value as ApprovalDecision, item.value === "cancel"), undefined,
        () => finish("cancel", true));
    });
  }

  function manageKey(login: boolean, configured: Map<string, string>) {
    const providers = login ? adapter.providers : [...configured.keys()];
    if (!providers.length) return view.notice("No configured providers. Use /login.");
    view.choose(login ? "Choose a provider" : "Remove a local API key", providers.map(value => ({
      value, label: value, description: configured.get(value),
    })), ({ value }) => {
      const save = (key?: string) => {
        try {
          updateKey(value, key);
          const source = sources([value]).get(value);
          view.notice(login ? `Saved a local API key for ${value}. Use /model to choose a model.` :
            `Removed the local key for ${value}.` + (source ? ` Still available via ${source}.` : " Use /login to reconnect."));
        } catch (error) { view.notice((error as Error).message); }
      };
      if (login) view.secret(value, save);
      else if (configured.get(value) !== "local") view.notice(`${value} is still available via ${configured.get(value)}. No local key to remove.`);
      else save();
    }, "");
  }

  function chooseModel(filter: string, configured: Map<string, string>) {
    const switchTo = (id: string) => {
      const choose = () => { override = id; invalidateSuggestion(); updateStatus(); };
      const provider = modelProvider(id);
      if (provider === modelProvider(selectedModel())) choose();
      else view.choose(`Rill will send this session’s history to ${provider} on the next turn. Switch provider?`, [
        { value: "cancel", label: "Cancel" }, { value: "switch", label: `Switch to ${provider}` },
      ], choice => { if (choice.value === "switch") choose(); });
    };
    const models = adapter.list();
    if (filter.includes("/")) {
      if (!models.includes(filter)) return view.notice("Unknown model. Use /model.");
      const provider = modelProvider(filter)!;
      if (!configured.has(provider)) return view.notice(`${provider} is not configured. Use /login.`);
      return switchTo(filter);
    }
    if (!configured.size) return view.notice("No configured providers. Use /login.");
    const items = models.flatMap(value => {
      const source = configured.get(modelProvider(value)!);
      return source ? [{ value, label: value + " · " + source }] : [];
    });
    view.choose("Choose a model · filter by provider/id", items, item => switchTo(item.value), filter);
  }

  function chooseSession(filter: string) {
    perform("Looking up sessions…", async () => {
      try {
        const sessions = await backend.list(location(), shutdown.signal);
        if (closing) return;
        if (!sessions.length) {
          view.notice("There are no saved conversations for this workspace.");
          return;
        }
        const hide = displayFilter();
        view.choose("Resume a session · filter by ID or name", sessions.map(({ id, name, modified, messageCount }) => ({
          value: id, label: name ? hide(name) + " · " + id : id, description: `${modified.slice(0, 16)}Z · ${messageCount} messages`,
        })), item => {
          perform("Opening session…", async () => {
            try {
              const next = await backend.read(item.value, location(), shutdown.signal);
              if (closing) return;
              override = undefined;
              showSession(next);
            } catch (error) {
              if (!closing) view.notice((error as Error).message);
            }
          });
        }, filter, undefined, undefined, true);
      } catch (error) {
        if (!closing) view.notice("Cannot list sessions. " + (error as Error).message);
      }
    });
  }

  function suggestionStatus() {
    const last = suggestionStats.lastElapsedMs === undefined ? "" : ` · last ${suggestionStats.lastElapsedMs}ms`;
    return `Suggestions: ${suggestionsEnabled ? "on" : "off"} · requests ${suggestionStats.requests} · ` +
      `tokens ${suggestionStats.tokens} (in ${suggestionStats.input}, out ${suggestionStats.output})${last} · ` +
      "tracked separately, never saved unless you send them.";
  }

  function startSuggestion(seed: SuggestionSeed) {
    if (!suggestionsEnabled || closing) return;
    invalidateSuggestion();
    const scope = { sessionId: seed.sessionId, turnId: seed.turnId, model: seed.model };
    suggestionScope = scope;
    latestTurnId = seed.turnId;
    const suggestionAbort = new AbortController();
    suggestionController = suggestionAbort;
    suggestionStats.requests++;
    const task = (async () => {
      const result = await suggestNextMessage({
        adapter, model: seed.model, sessionId: seed.sessionId, turnId: seed.turnId,
        messages: seed.messages, signal: suggestionAbort.signal,
      });
      suggestionStats.lastElapsedMs = result.elapsedMs;
      if (result.usage) {
        suggestionStats.tokens += result.usage.total;
        suggestionStats.input += result.usage.input;
        suggestionStats.output += result.usage.output;
      }
      if (suggestionController === suggestionAbort) suggestionController = undefined;
      if (closing || !suggestionsEnabled || !result.text) return;
      if (suggestionScope !== scope || suggestionAbort.signal.aborted) return;
      if (session?.id !== scope.sessionId || latestTurnId !== scope.turnId) return;
      view.setSuggestion(result.text);
    })().catch(() => {}).finally(() => {
      if (suggestionController === suggestionAbort) suggestionController = undefined;
      if (suggestionTask === task) suggestionTask = undefined;
    });
    suggestionTask = task;
  }

  async function send(prompt: string, signal: AbortSignal, selectedSkill?: string) {
    let started = false;
    const grants = currentGrants();
    const mode = permission.kind === "mode" ? permission.mode : undefined;
    const transport: PermissionTransport = {
      getMode: () => stateMode(permission),
      approve: (request, approvalSignal) => requestApproval(request, approvalSignal ?? signal),
      onOpen: send => {
        activeSend = send;
        if (permission.kind === "mode") send({ permission: { mode: permission.mode } });
      },
    };
    try {
    await backend.run({
      prompt, model: override, thinking: adapter.thinking(), windowLimit, ...location(),
      write: grants.write, commands: grants.commands, ...(mode === undefined ? {} : { permissionMode: mode }),
      trustProject, mcp,
      ...(selectedSkill === undefined ? {} : { selectedSkill }),
      id: session?.id, fresh, expectedProvider: modelProvider(session?.savedModel),
    }, signal, event => {
      if (closing) return;
      switch (event.type) {
        case "mcp":
          mcpStatus = event.status;
          mcpDeclarations = event.declarations;
          updateStatus();
          break;
        case "start":
          started = true;
          if (event.session?.revision && event.session.revision !== session?.revision) showSession(event.session, true);
          turn = undefined;
          view.addPrompt(prompt, true);
          updateStatus();
          break;
        case "usage":
          turn = { ...turn, usage: event.usage };
          updateStatus();
          break;
        case "rejected":
          if (!started) view.restoreDraft(prompt);
          view.settle();
          view.notice(event.error);
          updateStatus();
          break;
        case "finish": {
          view.settle();
          if (!started && event.report.reason === "error") view.restoreDraft(prompt);
          if (event.session) {
            session = event.session;
            override = undefined;
          }
          turn = {
            usage: event.report.usage ?? event.session?.usage,
            elapsedMs: event.report.elapsedMs,
            reason: event.report.reason,
            modelCalls: event.report.modelCalls,
            toolCalls: event.report.toolCalls,
          };
          branch = readGitBranch(path);
          refreshResources();
          updateStatus();
          if (event.report.reason === "stop" && suggestionsEnabled && event.session) {
            latestTurnId = event.report.turn;
            suggestionSeed = {
              sessionId: event.session.id, turnId: event.report.turn,
              model: event.report.model, messages: event.session.messages,
            };
          }
          const { reason, error } = event.report;
          if (reason === "aborted") view.notice(error ? "Turn cancelled. " + error : "Turn cancelled.");
          else if (reason !== "stop") view.notice(error ?? "Turn ended before the model completed its answer.");
          break;
        }
        default:
          view.progress(event, signal.aborted);
      }
    }, true, transport);
    } finally {
      activeSend = undefined;
      if (selectedSkill !== undefined && pendingSkill?.info.name === selectedSkill) {
        pendingSkill = undefined;
        if (!closing) updateStatus();
      }
    }
  }

  function skillsReport() {
    const instructions = resources.instructions;
    const lines = [formatProjectInstructions(instructions) + (instructions.path ? ` · ${displayPath(instructions.path)}` : "")];
    const { skills, diagnostics, projectSkipped } = resources.skills;
    if (!skills.length) lines.push("Skills: none found.");
    else {
      lines.push(`Skills (${skills.length}):`);
      for (const skill of skills) {
        const selected = pendingSkill?.info.name === skill.name ? " · selected for next message" : "";
        lines.push("");
        lines.push(`  ${skill.name} [${skill.source}] ${displayPath(skill.displayPath)}${selected}\n  ${skill.description}`);
      }
    }
    if (projectSkipped) lines.push("Project skills are not loaded. Start with --trust-project to allow them.");
    for (const diagnostic of diagnostics) lines.push(`Ignored: ${diagnostic.message}`);
    return lines.join("\n");
  }

  function selectSkill(name: string) {
    refreshResources();
    const info = resources.skills.skills.find(skill => skill.name === name);
    if (!info) {
      updateStatus();
      view.notice(`Skill "${name}" is not available. Use /skills to see available Skills.`);
      return;
    }
    let body: string;
    try {
      body = loadSkillBody(info);
    } catch (error) {
      updateStatus();
      view.notice(`Cannot load Skill "${name}": ${error instanceof Error ? error.message : "Invalid skill file."}`);
      return;
    }
    const replaced = pendingSkill && pendingSkill.info.name !== name ? pendingSkill.info.name : undefined;
    pendingSkill = { info, body };
    updateStatus();
    view.notice(`Skill "${name}" selected (${info.source}) from ${displayPath(info.displayPath)}. It will be loaded with your next message.` +
      (replaced ? ` Replaced "${replaced}".` : ""));
  }

  function settings() {
    view.choose("Settings · this process unless marked saved", [
      { value: "/model", label: "Model · " + selectedModel() },
      { value: "/thinking", label: "Thinking · " + (adapter.thinking() ?? "default") },
      { value: "/suggestions " + (suggestionsEnabled ? "off" : "on"), label: "Suggestions · " + (suggestionsEnabled ? "on" : "off") },
      { value: "/permissions", label: "Permissions · " + stateLabel(permission) },
      { value: "trust", label: "Project trust (saved) · " + (trustProject ? "on" : "off") },
      { value: "thinkingExpanded", label: "Thinking expanded · " + view.thinkingExpanded },
      { value: "toolExpanded", label: "Tool results expanded · " + view.toolExpanded },
    ], ({ value }) => {
      if (value === "thinkingExpanded" || value === "toolExpanded") {
        view[value] = !view[value];
        view.refreshDetails();
        view.notice("Updated display for this chat process.");
      } else if (value === "trust") {
        view.choose("Save trust for " + path + "?", [
          { value: "off", label: "Revoke trust" }, { value: "on", label: "Trust this project" },
        ], item => submit("/trust " + item.value));
      } else submit(value);
    });
  }

  function sessionAction(message: string, action: (signal: AbortSignal) => Promise<void>) {
    controller = new AbortController();
    const signal = controller.signal;
    perform(message, async () => {
      try { await action(signal); }
      catch (error) { if (!closing) view.notice((error as Error).message); }
    });
  }

  function fork(id: string, at?: string | number) {
    sessionAction("Creating branch…", async signal => {
      const next = await backend.branch(id, location(), at, signal);
      showSession(next);
      view.notice("Opened branch " + next.id + " from " + id + ".");
    });
  }

  function messages(id: string, selecting: boolean) {
    sessionAction("Reading history…", async signal => {
      const rows = await backend.transcript(id, location(), signal);
      const hide = displayFilter();
      const items = rows.filter(row => !selecting || row.boundary).map(row => ({
        value: String(row.at), label: `#${row.at} ${row.tool ?? row.role} · ${hide(row.text).replace(/\s+/g, " ").slice(0, 96)}`,
      }));
      if (!items.length) return view.notice("No matching messages yet.");
      view.choose(selecting ? "Fork after reply" : "Messages · Enter opens conversation " + id, items, item => {
        if (selecting) {
          const row = rows.find(row => String(row.at) === item.value);
          fork(id, row?.at);
        } else sessionAction("Opening conversation…", async signal => {
          const next = await backend.read(id, location(), signal);
          override = undefined;
          showSession(next);
          const row = rows.find(row => String(row.at) === item.value);
          if (row) view.notice(row.text);
        });
      });
    });
  }

  function tree() {
    sessionAction("Reading branches…", async signal => {
      const sessions = await backend.list(location(), signal);
      const hide = displayFilter();
      const children = Map.groupBy(sessions, chat =>
        chat.parent === undefined ? undefined : String(chat.parent.conversationId));
      const items: { value: string; label: string }[] = [];
      function append(parent?: string, indent = "") {
        for (const chat of children.get(parent) ?? []) {
          const edge = chat.parent
            ? "└ " + (chat.parent.at !== undefined ? "#" + chat.parent.at + " " : "") + "→ " : "";
          items.push({ value: chat.id, label: indent + edge + chat.id + " " + hide(chat.name ?? "") });
          append(chat.id, indent.length < 16 ? indent + "  " : indent);
        }
      }
      append();
      view.choose("Conversations · Enter browses messages", items, item => messages(item.value, false));
    });
  }

  function submit(text: string) {
    if (!text || pending || closing) return;
    invalidateSuggestion();
    if (!text.startsWith("/")) {
      controller = new AbortController();
      const signal = controller.signal;
      const selectedSkill = pendingSkill?.info.name;
      refreshResources();
      updateStatus();
      perform("Waiting for the model…", () => send(text, signal, selectedSkill));
      return;
    }
    const [command, ...args] = text.split(/\s+/);
    const argument = text.slice(command.length).trim();
    const current = session;
    if (command === "/settings" && !argument) settings();
    else if (command === "/trust" || command === "/reload") {
      try {
        if (command === "/trust" && argument) {
          if (!["on", "off"].includes(argument)) return view.notice("Use /trust [on|off].");
          projectTrust(path, argument === "on");
          launchTrust = false;
        } else if (argument) return view.notice("Use /reload without arguments.");
        if (argument || command === "/reload") {
          pendingSkill = undefined;
          view.reloadFiles();
        }
        refreshResources();
        updateStatus();
        view.notice(`Project trust: ${trustProject ? "on" : "off"} · ${path}` +
          (command === "/reload" ? "\nReloaded instructions, Skills and file suggestions. Restart chat for MCP or environment changes." : ""));
      } catch (error) { view.notice((error as Error).message); }
    } else if (command === "/changelog" && !argument) {
      try { view.notice(readFileSync(new URL("../../../CHANGELOG.md", import.meta.url), "utf8")); }
      catch { view.notice("The local Rill changelog is unavailable."); }
    } else if (command === "/name" || command === "/rename") {
      if (displayFilter()(argument) !== argument) return view.notice("Choose a name without credentials or control characters.");
      sessionAction("Saving name…", async signal => {
        const next = await backend.rename(current?.id, location(), argument, signal);
        showSession(next);
        view.notice("Session name: " + next.name);
      });
    } else if (command === "/tree" && !argument) tree();
    else if (["/fork", "/clone", "/export", "/compact"].includes(command)) {
      if (!current) return view.notice("Send a message or name the conversation first.");
      const id = current.id;
      if (command === "/fork" || command === "/clone") {
        if (argument) return view.notice("Use " + command + " without arguments.");
        if (command === "/clone") fork(id);
        else messages(id, true);
      } else if (command === "/export") {
        sessionAction("Exporting Markdown…", async signal => {
          const rows = await backend.transcript(id, location(), signal);
          view.notice("Saved " + exportMarkdown(current, rows, argument));
        });
      } else sessionAction("Compacting history · Esc cancels…", async signal => {
        const result = await backend.compact(id, location(), {
          prompt: argument, model: selectedModel(), expectedProvider: modelProvider(current.savedModel),
          windowLimit, settings: launchSettings(),
        }, signal);
        showSession(result.session);
        const usage = result.usage;
        if (!usage) return view.notice("No earlier messages to compact.");
        view.notice(`Compacted context: ${usage.tokensBefore} → ${usage.tokensAfter} estimated tokens. Summary: ${usage.usage?.total ?? "unknown"} tokens.`);
      });
    } else if (command === "/thinking") chooseThinking(args.join(" "));
    else if (command === "/permissions") {
      if (args.length > 1) view.notice("Use /permissions [ask|approve|full|read-only].");
      else choosePermissions(args[0]);
    }
    else if (command === "/model" || command === "/login" || command === "/logout") {
      try {
        const configured = sources(adapter.providers);
        if (command === "/model") chooseModel(args.join(" "), configured);
        else if (args.length) view.notice("Use /login or /logout without arguments.");
        else manageKey(command === "/login", configured);
      } catch (error) { view.notice((error as Error).message); }
    }
    else if (command === "/copy" && !args.length) perform("Copying reply…", () => view.copyLastReply(session));
    else if (command === "/tasks") taskCommand(args);
    else if (command === "/resume") chooseSession(args.join(" "));
    else if (command === "/new" && !args.length) {
      override = selectedModel();
      if (backend.newChat) void backend.newChat(location()).catch(() => {});
      showSession();
      fresh = true;
    } else if (command === "/suggestions") {
      const action = args[0];
      if (args.length > 1 || (action !== undefined && !["on", "off", "status"].includes(action))) {
        view.notice("Use /suggestions [on|off|status].");
      } else if (action === "off") {
        suggestionsEnabled = false;
        invalidateSuggestion();
        updateStatus();
        view.notice("Suggested next messages are off.");
      } else if (action === "on") {
        suggestionsEnabled = true;
        updateStatus();
        view.notice("Suggested next messages are on.");
      } else {
        view.notice(suggestionStatus());
      }
    } else if (command === "/session" && !args.length) {
      refreshResources();
      branch = readGitBranch(path);
      view.notice(statusReport(updateStatus()) + (session?.name ? "\nName: " + session.name : ""));
    } else if (command === "/mcp" && !args.length) {
      if (!mcp || !mcpStatus) view.notice("MCP disabled.");
      else view.notice([
        `MCP ${mcp.name} · ${mcpStatus.state} · trusted program outside the workspace tools`,
        ...(mcpStatus.error ? [mcpStatus.error] : []),
        ...(mcpStatus.tools.length
          ? mcpStatus.tools.map(tool => `${tool.original} → ${tool.name}`)
          : [`Allowed at launch (unverified): ${mcp.allowedTools.join(", ")}`]),
      ].join("\n"));
    } else if (command === "/skills" && !args.length) {
      refreshResources();
      updateStatus();
      view.notice(skillsReport());
    } else if (command === "/skill") {
      if (args.length !== 1) view.notice("Use /skill <name>.");
      else selectSkill(args[0]);
    } else if (command === "/help" && !args.length) view.notice(help);
    else if ((command === "/exit" || command === "/quit") && !args.length) stop(0);
    else view.notice("Unknown command. Use /help to see the available commands.");
  }

  view.showSession(initial);
  try {
    if (!sources(adapter.providers).has(modelProvider(selectedModel())!)) {
      view.notice("The current provider has no usable key. Use /login or /model.");
    }
  } catch (error) { view.notice((error as Error).message); }
  view.ready();
  updateStatus();
  screen.addInputListener(key => {
    if (closing || isKeyRelease(key)) return { consume: true };
    if (matchesKey(key, "ctrl+o")) {
      view.toggleDetails();
      return { consume: true };
    }
    if (matchesKey(key, "ctrl+c")) {
      if (controller) interrupt(0);
      else if (!closing) view.notice("Ctrl+C cancels a running turn. Use /exit to leave chat.");
      return { consume: true };
    }
    if (controller && matchesKey(key, "escape")) {
      interrupt(0);
      return { consume: true };
    }
    if (matchesKey(key, "tab") && view.canAcceptSuggestion()) {
      view.acceptSuggestion();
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
  const taskPoll = local ? undefined : setInterval(refreshTasks, 1000);
  let code: number;
  try {
    screen.start();
    void refreshTasks();
    code = await exit.promise;
  } finally {
    if (taskPoll) clearInterval(taskPoll);
    view.stopProgress();
    invalidateSuggestion();
    try {
      try {
        await terminal.drainInput(250);
      } finally {
        screen.stop();
        process.stdout.write("\x1b[0m");
      }
    } finally {
      if (process.stdin.isRaw !== wasRaw) process.stdin.setRawMode(wasRaw);
      await pending?.catch(() => {});
      await suggestionTask?.catch(() => {});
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
      permissions: { type: "string" }, daemon: { type: "boolean" },
      "allow-all": { type: "boolean" }, "allow-write": { type: "boolean" }, "allow-bash": { type: "string", multiple: true },
      "mcp-config": { type: "string" }, "trust-project": { type: "boolean" }, "no-suggestions": { type: "boolean" },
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
  const commands = values["allow-bash"] ?? [];
  if (commands.some(command => !command.trim())) {
    console.error("Supply a nonempty command for each --allow-bash.");
    return 2;
  }
  const permissionFlag = values.permissions;
  let selectedMode: SelectablePermissionMode | undefined;
  if (permissionFlag !== undefined) {
    selectedMode = parsePermissionMode(permissionFlag);
    if (!selectedMode) {
      console.error("Use --permissions ask, approve, full or read-only.");
      return 2;
    }
    if ((values["allow-all"] ?? false) || (values["allow-write"] ?? false) || commands.length) {
      console.error("Cannot combine --permissions with --allow-all, --allow-write or --allow-bash.");
      return 2;
    }
  }
  const all = values["allow-all"] ?? false;
  const initialPermission: PermissionState = selectedMode !== undefined ? { kind: "mode", mode: selectedMode } :
    all ? { kind: "mode", mode: "full" } :
    { kind: "legacy", write: values["allow-write"] ?? false, commands };
  if (!process.stdin.isTTY || !process.stdout.isTTY) {
    console.error("rill chat needs an interactive terminal. Use rill model for piped input or output.");
    return 2;
  }
  const adapter = piAdapter();
  if (values.session === undefined && !adapter.list().includes(selectModel(values.model))) {
    console.error(modelSelectionError);
    return 2;
  }
  let limit, mcp;
  try {
    mcp = readMcpConfig(values["mcp-config"]);
    limit = contextWindowLimit();
  } catch (error) {
    console.error((error as Error).message);
    return 2;
  }
  let access;
  try {
    access = await prepareWorkspace(values.workspace, initialPermission.kind === "legacy" && initialPermission.write,
      initialPermission.kind === "legacy" ? initialPermission.commands : [],
      undefined, initialPermission.kind === "mode" ? { permissionMode: initialPermission.mode } : {});
  } catch {
    console.error("Cannot open workspace. Use an existing Linux directory that does not contain ~/.rill.");
    return 2;
  }
  const backend = values.daemon ? createDaemonBackend() : createLocalBackend(adapter);
  try {
    const path = workspacePath(access.root);
    let initial;
    try {
      initial = values.session !== undefined
        ? await backend.read(values.session, { cwd: path, workspace: path })
        : await backend.main({ cwd: path, workspace: path });
    } catch (error) {
      console.error(error instanceof RuntimeNotRunningError ? error.message : (error as Error).message);
      return 2;
    }
    return await chat(adapter, access, path, values.model, initial, limit, !values["no-suggestions"],
      values["trust-project"] ?? false, mcp, backend, initialPermission);
  } catch {
    console.error("Interactive terminal stopped unexpectedly.");
    return 1;
  } finally {
    await access.root.close();
  }
}

process.exitCode = await main();
