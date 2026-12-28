# Pi-Harness

[Public repository](https://github.com/wangmiaozero/pi-harness). Pi-Harness is an Electron desktop workspace and control plane around [Pi Coding Agent](https://github.com/earendil-works/pi). It does not provide another agent loop: native Pi runs the agent, and Pi-Harness adds project workspaces, run history, policy, checkpoints, recovery, evaluation, multi-agent orchestration, and operational plugins around it.

This note was written on 2026-12-28 from the local clone at `/root/Code/pi-harness`, commit `36975af77c80acf5ee0cde382bb03cf4e88ec77a` on `main`, one commit after tag `v2.5.4`. The checkout was clean and matched `origin/main` when cloned. The root manifest declares version `2.5.4`, license `AGPL-3.0-only`, and private package status. The repository history starts on 2026-08-13 as "Initial open-source release of Pi-Switch 0.3.0"; the product and many code identifiers still use the earlier Pi-Switch name. Paths below are relative to the repository root.

The investigation was static source reading. I did not build the app, run its unit tests or Electron end-to-end tests, start Pi, send model requests, or inspect private configuration, credentials, logs, or conversations. Statements labeled "code" describe source branches and persisted state; "documented" means README, docs, or comments say so without an independent runtime check.

**License notice.** The `LICENSE` file is GNU AGPL-3.0-only, and the local `@pi-harness/plugin-sdk` package also declares `AGPL-3.0-only`. Separately, the README begins with a "使用与转让 / Use and transfer" notice saying the project may not be used for commercial purposes, may not be tampered with, forged, or impersonated, and offers purchase contact information (`README.md:1-17`). That notice adds restrictions or ambiguity beyond the AGPL text in `LICENSE`. Treat it as a reason not to copy Pi-Harness source, or its SDK, into Rill or another MIT project without the owner's explicit legal decision.

## 1. Project positioning and studied version

Pi-Harness is an Electron application with a Vue 3 renderer and a Node main process. It targets desktop use on macOS, Windows, and Linux; the README says community installers bundle Pi and Node.js (`README.md:102`). The implementation uses Electron 45, Vue 3.5, Pinia, electron-vite, TypeScript, Vitest, and Playwright. `package.json` requires Node `>=24.22.1 <25` and pins pnpm `9.12.1`.

Its scope has four layers:

| Layer | What it contains |
|---|---|
| Native agent | Pi runs the turn, model call, context and compaction, tool loop, session tree, providers, Skills, extensions, packages, and MCP. Pi-Harness explicitly forbids a second agent loop (`AGENTS.md:7`, `docs/plugins/architecture.md:3`). |
| Desktop workspace | Project folders, file browsing and editing, text and image preview, search, Git status/diff/history/commits, and worktrees; standalone chats or project sessions; model and provider management; multi-language UI. |
| Harness control plane | Run records, traces, replay, run comparison, deterministic post-run evaluation, policy decisions, budgets, checkpoints, file undo, and recovery controls. |
| Coordination and operations | Agent templates, teams, task dependencies, review gates, worktree isolation, handoffs, shared artifacts, Harness Plugins, remote host client, universal read-only session history, project architecture map, realtime voice, SkyDive desktop sharing, desktop pet, and themes. |

This is a "superset" in feature count, not a new harness core. Its [own capability table](https://github.com/wangmiaozero/pi-harness/blob/36975af77c80acf5ee0cde382bb03cf4e88ec77a/README.md#L184-L225) assigns agent runtime, loop, sessions, context, compaction, steering, follow-up, models, thinking, tools, Skills, extensions, packages, and MCP to native Pi, and lists Runs, Trace, Replay, Policy, Budget, Checkpoints, Recovery, Diagnostics, Multi-Agent, Task DAG, Handoff, Review Gates, and worktree isolation as Pi-Harness additions.

The checkout is large for a desktop product: it tracks about 1,322 files under `src/`, 514 files matching `*.test.*` or `*.spec.*`, and 110 tracked files under `e2e/` including fixtures and screenshot helpers. I counted these with `git ls-files`; I did not run them.

## 2. Relationship with Pi

### 2.1 How Pi is embedded or launched

Pi-Harness is not a fork of Pi and contains no second agent loop. `package.json` pins `@earendil-works/pi-coding-agent`, `pi-agent-core`, `pi-ai`, `pi-mcp`, and `pi-tui` at `1.12.0` (`package.json:89-93`). It has two runtime adapters around those packages and selects one at startup:

1. **Default RPC adapter.** `PiRpcRuntime` starts a Pi executable with `['--mode', 'rpc', '--extension', extensionPath]` (`src/main/agent/pi-rpc-runtime.ts:488-501`), adding `--session` or `--session-id`, `--provider`, `--model`, and `--thinking` as needed. `PiRpcClient` speaks newline-delimited JSON over the child's stdin and stdout, correlates replies by request ID, bounds output to 32 MiB, keeps only the last 8 KiB of stderr, and on close rejects pending requests and notifies exit listeners (`src/main/agent/pi-rpc-client.ts:8-146`). The child runs one Pi session. The adapter starts it with the app's chosen Pi runtime and environment, including `PI_CODING_AGENT_DIR` pointing at the Pi config directory (`src/main/agent/pi-rpc-runtime.ts:483-548`).

2. **Optional in-process SDK adapter.** When the environment variable `PI_HARNESS_AGENT_MODE=sdk`, the main process constructs `AgentRuntimeService` instead of using `PiRpcRuntime`; `HarnessRuntime` then receives `PiHarnessAdapter` wrapping that service (`src/main/index.ts:561-605`). The SDK adapter lazily imports `@earendil-works/pi-coding-agent` (`src/main/agent/pi-sdk.ts:24-37`), creates Pi services and a session with `sdk.createAgentSessionServices` and `sdk.createAgentSessionFromServices`, and wraps the result in `sdk.AgentSessionRuntime` (`src/main/agent/agent-runtime-service.ts:1262-1402`). It registers the same desktop extension as an extension factory (`src/main/agent/agent-runtime-service.ts:1267-1316`). The RPC path is therefore the production default; the SDK path is a compatibility mode selected explicitly.

Both adapters establish a separate authenticated local IPC socket between the app and the Pi-side extension. `DesktopBridge` creates a temporary `0700` directory, listens on a Unix socket or Windows named pipe, requires a random token as the first line, and invokes only the fixed methods supplied by its host callback (`src/main/agent/desktop-bridge.ts:9-142`). The Pi extension opens that socket, sends the token, serves host requests, and exposes Pi tools and hooks. This bridge is how the desktop app adds guards, custom tools, prompt context, and host state without patching Pi.

### 2.2 Pi packages and APIs used

The following are source-confirmed imports or RPC commands, not a claim that every API is complete or stable.

| Pi package or interface | Used for | Source locations |
|---|---|---|
| `@earendil-works/pi-coding-agent` | Lazy SDK loading; `AgentSession`, `SessionManager`, `SessionInfo`, `ToolDefinition`, `ExtensionFactory` and `ExtensionAPI`; `createAgentSessionServices`, `createAgentSessionFromServices`, `AgentSessionRuntime`; `SettingsManager`; `initTheme`; `getAgentDir`; `createCodemodeExtension`, `createToolSearchExtension`, `createMcpExtension`; `compact`, `estimateTokens`; `parseSessionEntries`; `SessionHeader`; `buildContextEntries`; `ModelRuntime`. | `src/main/agent/pi-sdk.ts:1-41`, `src/main/agent/agent-runtime-service.ts:1219-1450`, `resources/desktop-extension/compaction.mjs:1-99`, `src/main/sessions/session-metadata.ts:1-120`, `src/main/sessions/session-service.ts:285-410`. |
| `@earendil-works/pi-agent-core` | The `ThinkingLevel` type only in non-test main code. | `src/main/agent/agent-runtime-service.ts:23`. |
| `@earendil-works/pi-ai` | Provider objects `openaiProvider`, `anthropicProvider`, `openrouterProvider`; `builtinProviders`; `createAssistantMessageEventStream`; `normalizeContext`; `lazyStream`; `getApiProvider`; `OAuthCredential`; `OpenAICompletionsCompat`; `Type`. | `src/main/services/chatgpt-accounts.ts`, `subscription-accounts.ts`, `openrouter-authorization.ts`, `resources/desktop-extension/chatgpt-provider.mjs:1-2`, `provider-settings.mjs:1-2`. |
| `@earendil-works/pi-mcp` | Config validation with `validateMcpServerConfig`; the MCP probe uses `McpClient`, `StdioTransport`, `StreamableHttpTransport`, `McpHttpError`, and `McpTimeoutError`. In-session MCP is Pi's native extension, not this probe. | `src/main/agent-settings/mcp-config.ts:1-95`, `src/main/agent-settings/mcp-probe.ts:1-120`. |
| `@earendil-works/pi-tui` | Listed in runtime version tracking and pinned in dependencies; the renderer itself is Vue rather than Pi TUI. | `package.json:89-93`, `src/main/runtime/version-sources.mjs:1-12`. |
| Pi RPC command surface | `prompt`, `abort`, `steer`, `follow_up`, `get_state`, `set_model`, `set_thinking_level`, `compact`, `fork`, `navigate_tree`, `set_auto_compaction`, `get_tools`, `get_commands`, `get_session_stats`, `set_session_name`, and extension commands. The extension receives `extension_ui_request` and responds or cancels. | `src/main/agent/pi-rpc-runtime.ts:947-1128`, `src/main/agent/pi-rpc-runtime.ts:1162-1205`, `src/main/agent/pi-rpc-runtime.ts:1133-1180`. |
| Pi extension hooks | `session_start`, `input`, `message_start`, `turn_end`, `before_agent_start`, `tool_call`, `session_shutdown`, plus `session_before_compact`, `session_compact`, `session_compact_failed`, `message_end` for the installed helper extensions. | `resources/desktop-extension/index.mjs:303-377`, `resources/desktop-extension/compaction.mjs:11-28`, `resources/desktop-extension/rate-limit.mjs:5-16`. |

### 2.3 What Pi-Harness owns and preserves

- **Native configuration.** `PiConfigService` reads and patches Pi's `models.json` and `settings.json` in `getPiConfigDir()` (default `~/.pi/agent`, overridable by app setting or environment). It validates loosely, preserves unknown fields, creates a backup before a write, checks the file's mtime before replacing it, and uses temp-file/fsync/rename writes (`src/main/pi/config-service.ts:1-368`). Pi-Harness-only fields such as display names, enabled flags, timeouts, and capability badges live in `metadata.json` in Electron `userData`, not in Pi's files (`src/main/services/metadata-store.ts:1-86`).
- **Native sessions.** Sessions are Pi's JSONL files under `<piConfigDir>/sessions`. `SessionService` creates an empty chat with `SessionManager.create`, opens sessions with `SessionManager.open`, and reads headers and entries through Pi's parser (`src/main/sessions/session-service.ts:45-180`, `src/main/sessions/session-metadata.ts:1-120`). The Pi session file remains authoritative; Pi-Harness adds indexes, titles, names, and project bindings around it.
- **Skills, extensions, and packages.** Pi owns discovery and loading. Pi-Harness exposes its own management UI and filesystem operations: it scans global and project Skill directories, imports or edits Skills, and calls `pi install`, `pi remove`, `pi update`, and `pi update --extensions` for registered packages (`src/main/services/skills-service.ts`, `src/main/packages/package-manager.ts:74-960`). It passes `--extension <workspace>/resources/desktop-extension/index.mjs` to the RPC child and registers the same extension in SDK mode, so Pi's existing extensions and resources remain in Pi's normal resource loader.
- **MCP.** Global and project `mcp.json` files (`~/.pi/agent/mcp.json` and `.pi/mcp.json`) are read, validated, edited, and passed to Pi. The connection test is a separate bounded probe that uses Pi's MCP client and transports (`src/main/agent-settings/mcp-config.ts:1-146`, `src/main/agent-settings/mcp-probe.ts:1-180`). Imported and registry entries default to disabled in the UI documentation (`docs/agent-settings.md:60-110`).
- **Runtime selection.** `RuntimeManager` resolves a bundled, user-managed, or custom Pi and Node runtime, validates executables, records active/previous versions for rollback, and reports SDK package versions (`src/main/runtime/runtime-manager.ts:47-180`, `src/main/runtime/runtime-versions.ts:1-140`). The app's package versions are pinned, while its runtime pages query GitHub and npm for newer stable versions.

The practical boundary is therefore: **Pi runs; Pi-Harness observes and constrains it from outside.** The extension uses Pi's public hooks rather than replacing the loop, and the app keeps native session and configuration formats compatible so the same Pi sessions, configuration, Skills, and extensions remain usable outside the desktop app.

## 3. Core code and run flow

### 3.1 Startup wiring

`src/main/index.ts` constructs the long-lived services. The relevant order is:

1. The workspace, file access, Git, worktree, provider, session, Settings, metadata, and backup services are created.
2. `desktopHooks` defines the workspace-facing callbacks passed into the agent runtime: workspace prompt lookup, project architecture tools and SkyDive desktop tools, path checks, policy checks, file-undo capture, provider settings, and logical provider-network leases (`src/main/index.ts:472-550`).
3. `piAgent = new AgentRuntimeService(...)` is created, and `rpcAgent` is created with the path to the desktop extension and the session/config/runtime services (`src/main/index.ts:561-601`).
4. `rpcAgent = new PiRpcRuntime(...)` spawns Pi sessions on demand. The default `HarnessRuntime` adapter is `rpcAgent`; SDK mode wraps `piAgent` (`src/main/index.ts:591-605`).
5. `HarnessRuntime` is created over the selected adapter, with policy, checkpoint, evaluation, trace, artifact, session, and Git services (`src/main/index.ts:602-620`, `src/main/harness/harness-runtime.ts:148-260`).
6. `createOrchestrator(...)` binds `OrchestratorService` to the same `HarnessRuntime`, workspace, and worktrees (`src/main/harness/orchestrator/orchestrator-host.ts:26-107`). `HarnessPluginHost` is initialized over the same harness and orchestrator (`src/main/index.ts:623-636`).
7. `orchestrator.recoverAll()` runs at startup to pause interrupted orchestrations and return their in-flight tasks to pending (`src/main/index.ts:685-695`, `src/main/harness/orchestrator/orchestrator-service.ts:573-623`).

### 3.2 One prompt, end to end

The RPC path is the default. Its real call chain is:

1. **Renderer to main.** A Vue store calls `window.piSwitch` methods exposed through `contextBridge`; renderer code never imports Node, Electron IPC, files, processes, or the Pi SDK (`src/preload/index.ts:1-35`, `AGENTS.md:28`). Privileged requests go through `createTrustedIpcMain`, which accepts only the main window's main frame (`src/main/ipc/trusted-ipc.ts:6-20`). The Harness IPC registers prompt, abort, model, tool, checkpoint, evaluation, run, policy, export, and orchestration operations behind argument validation.
2. **`HarnessRuntime.prompt`.** It subscribes to the session's adapter events if needed, emits `prompt.started` for a normal prompt, starts an optional auto pre-run checkpoint, then calls the adapter (`src/main/harness/harness-runtime.ts:882-902`). Steering and follow-up messages emit their own queued events instead of starting a normal run (`src/main/harness/harness-runtime.ts:884-899`).
3. **`PiRpcRuntime.prompt` -> `admit`.** The runtime serializes prompts through a per-session admission promise. It rejects work after shutdown or runtime maintenance, validates image attachments, handles busy-session steering/follow-up through the session-reference gate, sets `busy`, and arms an idle timer and no-progress watchdog. Before sending a fresh prompt it runs `ensureSmartCompaction`, prepares any selected session references, and sends a `prompt` request over the RPC client (`src/main/agent/pi-rpc-runtime.ts:608-690`, `src/main/agent/pi-rpc-runtime.ts:782-810`).
4. **Starting a Pi session.** For a new live session `PiRpcRuntime.startSession` resolves the Pi executable and session file, resolves the intended provider/model, starts a `DesktopBridge`, builds the extension arguments, spawns the Pi RPC process, calls `get_state`, waits for the extension's authenticated `ready` handshake (15-second timeout), enables Pi auto-compaction, caches the Pi session file path, and arms idle cleanup (`src/main/agent/pi-rpc-runtime.ts:204-590`).
5. **Desktop extension inside Pi.** `resources/desktop-extension/index.mjs:42-150` opens the authenticated socket, installs compaction and rate-limit helpers, registers provider settings and tool definitions, and hooks Pi events. `before_agent_start` asks the host for workspace prompt and architecture hint and returns a system prompt combining them with Pi's existing `event.systemPrompt`; `tool_call` asks the host to authorize each call and returns `{ block: true }` on refusal (`resources/desktop-extension/index.mjs:294-349`).
6. **Pi runs the turn.** Pi sends model requests, runs tool calls, manages context and sessions, and emits its normal event stream. The RPC client parses each JSON line, resolves matching `response` messages, and forwards event objects to `PiRpcRuntime.event` (`src/main/agent/pi-rpc-client.ts:92-135`, `src/main/agent/pi-rpc-runtime.ts:1162-1205`). The runtime maps them to desktop `AgentEvent` values and then to unified `HarnessEvent` values through `mapAgentEvent` (`src/main/harness/harness-events.ts:4-151`).
7. **Event pipeline.** `HarnessRuntime.emit` appends the event to a session timeline, delivers it to listeners and the renderer, reduces it in `RunRegistry`, and finally observes it in `TraceService` (`src/main/harness/harness-runtime.ts:1276-1295`). `RunRegistry` is a single reducer: `prompt.started` creates a run; `message.completed` accumulates token and cost usage; `tool.started`/`tool.completed` add steps and failure counts; `runtime.error` and `runtime.idle` settle the run; the registry then calls the evaluation hook (`src/main/harness/runs/run-registry.ts:244-505`).
8. **Evaluation and persistence.** `handleRunSettled` marks the run as `verifying`, runs deterministic checks if policy enables auto-evaluation, emits `evaluation.completed`, and calls `completeRun`; `handleRunFinalized` seals file-undo evidence, captures the trace, saves the run in `harness-runs.json`, and collects artifacts (`src/main/harness/harness-runtime.ts:1079-1114`). `RunRegistry` also reconstructs older runs from Pi session JSONL entries (`src/main/harness/runs/runs-from-session.ts:29-140`).

### 3.3 Stop, disconnect, and watchdog paths

- `abort` increments a revision, clears session-reference grants, aborts the local controller, sends Pi `abort`, and stops a local model server if one was started (`src/main/agent/pi-rpc-runtime.ts:691-701`). Steer and follow-up remain queued through Pi's own queue commands.
- If the Pi child exits unexpectedly, `PiRpcRuntime` removes the live session and emits `prompt_error` with "Pi process disconnected; resume this session to continue" (`src/main/agent/pi-rpc-runtime.ts:529-543`).
- Every live session has a 10-minute idle timer that calls `stopSession` when not busy (`src/main/agent/pi-rpc-runtime.ts:1227-1236`).
- A busy session with no Pi progress is settled by a no-progress watchdog. Its threshold defaults to 1,800,000 ms (30 minutes), is adjustable from 60 seconds to 24 hours, pauses while an interactive permission request is pending, and emits "Pi stopped making progress; resume this session to continue" after stopping the session (`src/shared/workspace/no-progress-timeout.ts:1-18`, `src/main/agent/pi-rpc-runtime.ts:1243-1265`).
- The RPC client bounds request timeouts and child shutdown with `SIGTERM` at 1.5 seconds and `SIGKILL` at 5 seconds (`src/main/agent/pi-rpc-client.ts:55-90`).

## 4. Source analysis of key mechanisms

### 4.1 UI and harness separation

The renderer is a Vue 3/Pinia application; main-process services own all filesystem, process, credential, and Pi operations. `preload/index.ts` exposes one namespaced object (`window.piSwitch`) and maps every operation to an IPC channel; `getApi()` in the renderer refuses to work without the Electron bridge, so the app is desktop-only (`src/renderer/src/composables/useApi.ts:1-30`). Main-process handlers use typed error payloads and stable error codes, and trusted IPC rejects senders other than the main frame (`src/main/ipc/trusted-ipc.ts:6-20`).

The Harness UI is split into panels for overview, runs, run detail, run tree, timeline, waterfall, context, evaluation, diagnostics, artifacts, compare, checkpoints, recovery, policy, tools, session, project, stats, and plugins. The orchestration UI has separate panels for agents, tasks, dashboard, presets, and console (`src/renderer/src/features/harness/`, `src/renderer/src/features/orchestration/`). The renderer consumes `HarnessEvent` and session-event streams rather than talking to Pi directly.

### 4.2 Workspace, prompt, instructions, and Skills

- **Workspace composition.** `WorkspaceService` maintains a session's attached folders with a main folder, additional folders, and per-folder read-only state (`src/main/workspace/workspace-service.ts:70-260`). `formatWorkspaceAgentPrompt` produces a managed block listing projects, roles, writable/read-only state, and path rules, followed by a file-change-integrity instruction block (`src/shared/workspace/workspace-context.ts:19-90`). `applyWorkspacePrompt` strips old blocks and appends the new block to Pi's existing system prompt instead of replacing it (`src/shared/workspace/workspace-context.ts:55-67`).
- **Instructions.** The settings UI edits `AGENTS.md` in the global Pi config directory or in a project root. `AgentPreferencesService.file` resolves those paths, rejects symlinks, requires write access to the project, writes a private `.harness-backup`, checks the content digest before committing, and uses a file lease for `mcp.json` (`src/main/agent-settings/preferences-service.ts:75-180`). Pi's native loader is still what reads project instructions into a session. The app's "Global" instructions file is the Pi config directory's `AGENTS.md`.
- **Skills.** Pi discovers Skills from the native directories, including `.pi/skills` and `.agents/skills` under a project (`src/main/services/skills-service.ts:129-180`, `src/main/services/skills-service.ts:640-660`). Pi-Harness scans, imports, creates, edits, backs up, and removes Skills, and synchronizes a curated set of built-in Skills; the `@` composer flow triggers Skill invocation through normal Pi prompt input. The app does not implement a separate Skill execution engine.
- **Custom tools.** On every session start the host passes a `read_work_session` tool, architecture-query tools, and SkyDive desktop tools to the extension to register with Pi (`src/main/agent/pi-rpc-runtime.ts:284-295`, `src/main/index.ts:491-495`, `src/main/intelligence/tools.ts:5-37`, `src/main/skydive/tools.ts:66-110`). The `read_work_session` grant is request-scoped: the host embeds a one-time marker in the user message, only accepts the grant after Pi has delivered that exact message, validates referenced sessions against the current session/project, and clears the grant on aborts or new prompts (`src/main/agent/session-reference-tool.ts:11-110`). This is a concrete implementation of request-scoped authorization for cross-session reading.

### 4.3 Tools, policy, and the permission boundary

`ToolSelection` controls which tools are active in Pi, including built-in coding tools, extension tools, and tools callable by other tools. It can preserve or suspend extension tools, restores selections after a session starts, and enforces the selected set inside the `tool_call` hook through `allows(name)` (`resources/desktop-extension/tool-selection.mjs:1-102`). The SDK path applies the same selection logic in the desktop extension (`src/main/agent/desktop-extension.ts:27-68`).

On every guarded call, the desktop extension calls the host with tool name and input; the host first evaluates the Harness Policy Engine, then resolves workspace paths and turns, if necessary, to an approval dialog. `assertPolicyToolAllowed` checks tool-level overrides, shell command policy for `bash`/`powershell`, file-write policy for `write`/`edit`, and fallback approval for other non-read-only tools (`src/main/harness/policy/policy-tool-guard.ts:37-159`). The default policy allows ordinary tool use and file writes, asks about unexpected file deletes and network access, denies `files.outsideWorkspace` by default, asks for push/reset/branch deletion, denies force-push, and has no default budget (`src/main/harness/policy/policy-defaults.ts:45-86`). Shell policy classifies deny list, allow list, Git actions, file actions, network commands, dangerous commands, and the shell default in that order (`src/main/harness/policy/policy-engine.ts:151-180`). An `ask` with no visible window resolves to deny (`src/main/harness/policy/policy-engine.ts:186-230`).

The permission modes are `ask`, `accept-edits`, and `auto` (`src/shared/workspace/permission-mode.ts:1-31`). The host's `assertWritable` checks the target against the session's attached folders, rejects read-only folders and paths outside them, and can turn an outside-workspace write request into an `ask` decision (`src/main/index.ts:499-521`, `src/main/files/file-access-service.ts:176-245`). Under `accept-edits`, compound shell scripts, downloaded-code execution, and network mutations are escalated to `ask`; under `auto`, interactive `ask` decisions are allowed but hard `deny` rules remain (`src/main/harness/policy/policy-tool-guard.ts:84-150`).

These are rule-based permission checks, not an operating-system sandbox. Pi tools execute as the same user and can reach files and network outside the policy's assumptions, especially through arbitrary shell commands. The app's own documentation says approved plugin code is not sandboxed either (`docs/plugins/security.md:1-45`). The workspace prompt tells the model not to leave attached projects, but code enforcement comes from the policy and path guards described here.

### 4.4 Run history, traces, replay, and evaluation

- **Single reducer.** `RunRegistry` derives all step, token, tool-failure, status, and budget data from the unified event stream. It keeps at most 200 runs per session and 200 steps per run; at run start it captures a context snapshot; it settles old active runs when a new prompt arrives; and it checks policy budget limits on message completion and tool events (`src/main/harness/runs/run-registry.ts:84-160`, `src/main/harness/runs/run-registry.ts:244-505`, `src/main/harness/runs/run-registry.ts:618-660`). When the budget is exceeded, the runtime aborts that session (`src/main/harness/harness-runtime.ts:207-210`).
- **History reconstruction.** Runs that predate the app are reconstructed from Pi's session JSONL by grouping message entries between user prompts, reading stored usage and cost, tool calls, stop reasons, and errors (`src/main/harness/runs/runs-from-session.ts:29-140`). Completed runs also persist to `harness-runs.json`; persisted records replace same-anchor reconstructions (`src/main/harness/runs/run-registry.ts:120-175`).
- **Trace and replay.** `TraceService` converts events into spans of type model, shell, file, search, browser, MCP, tool, compaction, recovery, evaluation, and others; `captureRun` stores the trace with a bounded event count. `ReplayService` reads the recorded trace first and falls back to reconstructing spans and events from the Pi session JSONL, never re-executing them (`src/main/harness/trace/trace-service.ts:50-105`, `src/main/harness/replay/replay-service.ts:27-75`). The replay explicitly labels reconstructed data.
- **Deterministic evaluation.** `EvaluationService` checks run status, unhandled errors, tool failures, Git state, expected file changes, and the execution chain for test, lint, typecheck, and build commands. It classifies commands with regexes and decides whether a required stage is missing, passed, or failed; there is no LLM judge in this path (`src/main/harness/evaluation/evaluation-service.ts:102-150`, `src/main/harness/evaluation/evaluation-service.ts:238-420`, `src/main/harness/evaluation/evaluation-service.ts:453-520`). The evaluation is evidence-based, but a passing check is still based on recorded commands and tool outcomes, not an independent semantic verification of the task.
- **Diagnostics, comparison, regression, artifacts.** `DiagnosticsService` builds failure categories, cause chains, recommendations, and insights from failed spans, policy denials, budget data, tool failures, and evaluation evidence (`src/main/harness/diagnostics/diagnostics-service.ts:24-180`). `compareRuns` combines run metrics and real diffs, and `RegressionService` compares a run with a saved project baseline (`src/main/harness/compare/compare-service.ts:28-120`, `src/main/harness/regression/regression-service.ts:34-140`). `ArtifactService` collects file mutations, command execution records, checkpoints, and Git commits that fell inside the run window from Pi session entries and Git history; it also has a bounded backfill path for older file evidence (`src/main/harness/artifacts/artifact-service.ts:125-210`).

### 4.5 Checkpoints, file undo, and recovery

- **Checkpoints are anchors, not snapshots.** `CheckpointService.create` captures the current session leaf, optional Git commit/branch/dirty counts, and context usage (`src/main/harness/checkpoint/checkpoint-service.ts:54-120`). Resume navigates Pi's session tree back to the saved entry and optionally sends a message; fork creates a new Pi session from that entry (`src/main/harness/checkpoint/checkpoint-service.ts:120-180`). The source comment is explicit that a checkpoint is not a full workspace rollback (`src/main/harness/checkpoint/checkpoint-service.ts:1-8`). `autoPreRun` defaults to false (`src/main/harness/policy/policy-defaults.ts:45-86`).
- **File undo has exact restoration evidence.** When `write` or `edit` is about to run, the host calls `FileUndoService.capture` with the before content and expected after content. The service stores at most 2 MiB per file, 4 MiB per run, 8 MiB total, and 32 runs; if a write cannot be represented exactly, or a file changed concurrently, it marks the run unsupported instead of guessing (`src/main/harness/file-undo/file-undo-service.ts:30-120`). At run finalization it verifies every file still contains the expected after-content before marking the run sealed (`src/main/harness/file-undo/file-undo-service.ts:107-124`). Undo refuses while the agent is running or busy (`src/main/harness/harness-runtime.ts:570-590`).
- **App restart.** Pi session files survive independently. Run records and traces persist in app JSON stores. `OrchestratorService.recoverAll` pauses any orchestration whose status was `running` or `paused`, changes tasks in `running`, `verifying`, or `review` to `pending` with "Interrupted by app restart", and resets non-idle agents to `idle` (`src/main/harness/orchestrator/orchestrator-service.ts:569-623`). A resumed orchestration re-dispatches pending tasks by starting or reusing their agent sessions and sending the task prompt again (`src/main/harness/orchestrator/orchestrator-service.ts:874-995`). The source does not record an effect fence or readback check before that re-dispatch, so a task that had already changed files before the crash may be repeated. This is a deliberate manual-recovery design in the code, and it falls short of Rill's requirement to verify an interrupted effect or report an unknown outcome instead of repeating it.
- **Process failure.** A Pi process exit makes the live wrapper unavailable and emits a prompt error. The saved session and completed history remain; the user can resume the session, which starts a new Pi process on the same native session. The app does not automatically resend the failed turn.

### 4.6 Multi-agent orchestration

- **Templates, teams, and agents.** An `AgentTemplate` stores name, role, instructions, provider/model/thinking, tools, Skill ids, workspace mode, reviewer flag, and budgets. Teams are rosters of templates; no organizational permissions are implied (`src/main/harness/orchestrator/team-service.ts:1-130`, `src/main/harness/orchestrator/agent-manager.ts:53-127`). Agents bind to a live Pi session only when dispatched; `prepareWorkspace` creates an isolated Git worktree when the agent's mode is `worktree` (`src/main/harness/orchestrator/agent-manager.ts:120-175`).
- **Deterministic scheduling.** `TaskScheduler` supports `manual`, `sequential`, and dependency-based strategies. It resolves ready and blocked tasks from declared dependencies, prioritizes by task priority and creation time, respects orchestration concurrency ceilings, and allows one active run per agent (`src/main/harness/orchestrator/task-scheduler.ts:40-114`, `src/main/harness/orchestrator/dependency-resolver.ts:32-120`). The default maximum concurrency is three (`src/main/harness/orchestrator/orchestrator-service.ts:48-50`). `detectCycles` rejects a cyclic graph before a run starts, and a `failed` dependency never becomes satisfied (`src/main/harness/orchestrator/dependency-resolver.ts:32-90`).
- **Context isolation and handoff.** The task prompt builder includes only the agent's role, the task, a parent task summary when present, explicitly supplied and dependency-produced artifacts, dependency run summaries, review instructions, and the agent's own session context. It does not copy full worker transcripts (`src/main/harness/orchestrator/task-context-builder.ts:35-125`). Handoffs record producer, consumer, task, and artifact IDs; consuming an artifact marks it consumed (`src/main/harness/orchestrator/handoff-service.ts:18-72`).
- **Review gates.** When a task has `reviewRequired`, a successful worker run does not complete the task; `startReviewGate` selects the assigned reviewer or an idle reviewer agent other than the worker, builds a review prompt from the task's artifacts and runs, and dispatches it (`src/main/harness/orchestrator/orchestrator-service.ts:1225-1360`). The reviewer must end with `[REVIEW: APPROVED]` or `[REVIEW: REJECTED]`; `parseReviewVerdict` uses a case-insensitive regex and treats a missing marker as "rejected" with a summary explaining that no explicit verdict was returned (`src/main/harness/orchestrator/task-context-builder.ts:202-213`). Approved tasks complete; rejected tasks fail and keep the reviewer's summary so a retry prompt includes the feedback (`src/main/harness/orchestrator/orchestrator-service.ts:1362-1425`, `src/main/harness/orchestrator/task-context-builder.ts:145-155`). This gate is prompt-and-regex based; it is not an independent test or security check.
- **Budgets, stuck detection, and final evaluation.** The orchestrator adds up usage from real runs. It pauses the orchestration rather than killing it when the total token or cost budget is reached; each agent also has token and cost limits that can mark it blocked (`src/main/harness/orchestrator/orchestrator-service.ts:1515-1560`, `src/main/harness/orchestrator/orchestrator-service.ts:874-905`). A periodic stuck check runs every 30 seconds and emits an `agent.waiting` warning after 10 minutes without a session event; it does not stop the run (`src/main/harness/orchestrator/orchestrator-service.ts:1819-1837`). The final orchestration evaluation is deterministic over task outcomes, run outcomes, policy violations, file conflicts, review verdicts, and budget (`src/main/harness/orchestrator/orchestrator-service.ts:1634-1715`). File conflicts are detected by grouping file artifacts touched by more than one agent; nothing merges automatically (`src/main/harness/orchestrator/conflict-service.ts:1-50`).

### 4.7 Harness Plugins

The local `@pi-harness/plugin-sdk` exposes API version `1.0.0` with five event types (`run.started`, `run.completed`, `run.failed`, `tool.completed`, `evaluation.completed`), four permission labels (`events:read`, `evaluation:read`, `trace:read`, `teams:contribute`), evaluator and exporter callbacks, and declarative team templates (`packages/harness-plugin-sdk/index.ts:1-120`, `packages/harness-plugin-sdk/package.json:1-20`). It deliberately has no Pi SDK or Electron imports. A plugin manifest is validated against its own schema; executable plugins are copied into a managed directory with a content digest, start disabled, and require native approval naming the plugin, version, permissions, digest, and unrestricted-code warning before activation (`src/main/harness/plugins/plugin-registry.ts:74-180`, `docs/plugins/security.md:1-45`).

Code runs in an Electron utility process behind `PluginProcessHost`, with bounded JSON responses, request timeouts, a 2-second default operation deadline, disposal limits, a 64-event queue, limits on queued/active/installed plugins, and fail-closed detach/disable on protocol, timeout, or process failure (`src/main/harness/plugins/process-host.ts:48-136`, `docs/plugins/security.md:31-45`). The process boundary contains ordinary crashes and hangs, not malicious code: approved plugins have the same OS and Node privileges as the app. Evaluators and exporters receive minimized evidence and cannot change core runs, policy, review verdicts, or live execution (`docs/plugins/security.md:1-45`). Team templates materialize a pending orchestration and never start work automatically (`src/main/harness/plugins/plugin-host.ts:61-110`, `docs/plugins/architecture.md:1-60`).

### 4.8 Context and compaction

Pi owns the context window and automatic compaction. Pi-Harness adds two wrappers:

- In the extension, `installCompactionPolicy` listens to `session_before_compact`, temporarily lowers reasoning to `off` or `low` when the model allows it, and calls Pi's public `compact` with focused summary instructions. It first allows at most 16,384 output tokens, retries once with 32,768 only when the provider error says the summary was cut off by the token cap, and reserves 4,096 tokens of headroom by bounding each request against its actual prompt size. If the summary prompt cannot fit, it leaves Pi in control; Pi still validates and persists the checkpoint (`resources/desktop-extension/compaction.mjs:1-99`).
- Before a fresh prompt, the host runs `SmartCompactionGate.beforePrompt` using Pi's context usage and reserve settings; it may request compaction to prevent an oversized request. The runtime configures Pi's automatic compaction on for desktop sessions (`src/main/agent/pi-rpc-runtime.ts:782-810`, `src/main/agent/smart-compaction-gate.ts`). The gate is a preflight, not a replacement for Pi's automatic overflow handling.

The app also exposes `/compact`, manual instructions, abort-compaction, and a context gauge. The gauge reads Pi's context usage and settings, not a second estimator.

### 4.9 Universal history, project architecture, and memory boundary

Pi-Harness has no personal long-term memory, memory extraction, embeddings, or user knowledge store. Its "universal conversation history" is a read-only index of existing local conversation histories from Claude Code, Codex (including archived sessions), Cursor, Cursor Agent, Gemini CLI, OpenCode, and Pi (`src/main/universal/sources.ts:1-55`). It scans supported local files or SQLite-backed stores in a worker, stores an app-owned index and content-addressed blobs, supports search and filters, and can prepare a handoff into a new Pi chat. Tests explicitly assert that local previews never call a model or runtime and that conversation claims are not promoted into verified Git state (`src/main/universal/handoff.ts:1-170`, `src/main/universal/evidence.ts:1-130`). Optional AI summaries require a user request and a selected model; they do not execute the session.

The project architecture map similarly scans imports locally and produces a source-backed module graph, with optional AI descriptions. It is a workspace navigation tool, not memory for the assistant. The desktop pet, voice, SkyDive, and theme features are separate optional surfaces. SkyDive shares a screen or window in observe, per-action-approval, or limited automatic modes and exposes desktop tools to authorized coding sessions; it keeps capture and approval outside the model's text (`docs/skydive.md`).

### 4.10 Remote hosts and client boundaries

The desktop app can pair with a host running `pi-host` from Settings → Remote hosts. `RemoteHostService` speaks a WebSocket protocol with `connection/initialize`, protocol version 1.0, pairing tokens, device tokens, project/session listing, history, prompt, stop, and approval responses; it keeps host credentials in the secret store (`src/main/agent-settings/remote-service.ts:44-190`, `src/main/agent-settings/remote-service.ts:286-306`). `pi-host` itself is not in this repository, and the client advertises limited capabilities (`history: true`, `approvals: true`, and other listed capabilities false), so this is a remote desktop client, not a full second protocol implementation. There is no mobile client in this checkout.

### 4.11 Storage, atomic writes, and concurrency

Pi-Harness keeps Pi's native data separate from app-owned stores. `app-paths.ts` centralizes paths for Pi config, native skills, policy, checkpoints, runs, traces, artifacts, evaluations, orchestrations, metadata, workspace state, and the secret vault (`src/main/services/app-paths.ts:22-150`). `JsonStore` reads lazily, serializes writes per file, and writes by temp file, `fsync`, and rename (`src/main/services/storage.ts:67-199`). Config writes additionally use a file lease that records the owner PID and reclaims only dead owners (`src/main/services/file-lease.ts:1-87`). `SessionService` caches session paths and metadata for 30 seconds and invalidates on writes (`src/main/sessions/session-service.ts:45-135`).

The main concurrency controls are the per-session prompt admission promise, the RPC request timeout and exit cleanup, the orchestration event queue that preserves per-dispatch ordering, bounded run/trace/checkpoint stores, runtime restoration checks before a Pi process starts, and the plugin process queue. These are defensive limits in source. They do not establish idempotency for external side effects, and I did not run stress or crash-recovery tests.

### 4.12 Tests and engineering quality

The repository carries about 514 test/spec files and an Electron Playwright suite using a compiled `out/main/index.js`; tests cover Pi native compatibility, RPC and SDK modes, permission and config boundaries, MCP probing, session indexing, harness runs, orchestration, plugins, runtime selection, and E2E desktop flows. `AGENTS.md` sets strict rules for IPC validation, path safety, atomic writes, secret handling, no shell interpolation, E2E reuse, and result reporting. `scripts/quality-gate.mjs` fingerprints source inputs and runs a sequence of checks for release readiness; `package.json` exposes `typecheck`, `lint`, `test`, `compile`, `test:e2e`, and `quality`.

I did not execute any of these commands, so this note makes no claim that the checkout passes them. The presence and breadth of tests is an engineering observation from file inspection, not a verification of the product.

## 5. Mermaid architecture and runtime diagrams

### 5.1 Component architecture

```mermaid
flowchart TB
    subgraph Renderer["Renderer process (Vue 3, context isolated)"]
        VIEW["Workspace, chat, Harness, Agents UI"]
        STORES["Pinia stores"]
    end

    PRELOAD["preload contextBridge<br/>window.piSwitch"]
    IPC["Trusted IPC<br/>main-window main frame"]
    INDEX["src/main/index.ts<br/>service wiring"]

    subgraph Main["Electron main process"]
        HARNESS["HarnessRuntime<br/>run registry, policy, trace,<br/>evaluation, checkpoints"]
        ORCH["OrchestratorService<br/>agents, tasks, teams,<br/>worktrees, review gates"]
        PLUGIN["HarnessPluginHost<br/>utility process, SDK v1"]
        RPC["PiRpcRuntime<br/>default adapter"]
        SDKADAPTER["AgentRuntimeService<br/>SDK mode adapter"]
        SESS["SessionService<br/>Pi JSONL sessions"]
        CONF["PiConfigService<br/>models.json, settings.json"]
        STORE["Atomic JSON stores<br/>userData"]
    end

    BRIDGE["DesktopBridge<br/>local socket + token"]
    EXT["desktop-extension/index.mjs<br/>Pi extension"]
    PI["Native Pi<br/>agent loop, context, compaction,<br/>sessions, tools, Skills, MCP"]
    MODELS["Model providers"]

    VIEW --> STORES
    STORES --> PRELOAD
    PRELOAD --> IPC
    IPC --> INDEX
    INDEX --> HARNESS
    INDEX --> ORCH
    INDEX --> PLUGIN
    INDEX --> SESS
    INDEX --> CONF
    HARNESS --> RPC
    HARNESS --> SDKADAPTER
    RPC -->|"spawn pi --mode rpc"| PI
    SDKADAPTER -->|"in-process SDK"| PI
    RPC --> BRIDGE
    SDKADAPTER --> EXT
    BRIDGE --> EXT
    EXT -->|"hooks: prompt, tool guard, state"| PI
    PI --> MODELS
    PI -->|"JSONL events"| RPC
    SESS --> PI
    HARNESS --> STORE
    ORCH --> HARNESS
    PLUGIN --> HARNESS
```

### 5.2 Prompt and run sequence (default RPC path)

```mermaid
sequenceDiagram
    autonumber
    participant UI as Renderer
    participant IPC as Main IPC
    participant H as HarnessRuntime
    participant R as PiRpcRuntime
    participant B as DesktopBridge
    participant P as Pi process
    participant E as desktop-extension
    participant G as RunRegistry and TraceService
    participant S as App stores

    UI->>IPC: prompt(sessionId, message)
    IPC->>H: prompt()
    H->>H: emit prompt.started and optional pre-run checkpoint
    H->>R: prompt()
    R->>R: admission queue, busy state, smart compaction check
    R->>P: RPC prompt (JSONL stdin)
    P->>E: before_agent_start
    E->>B: request context
    B->>R: workspace prompt and architecture hint
    P->>P: model request and tool loop
    P->>E: tool_call hook
    E->>B: request guard
    B->>R: assertWritable and assertToolAllowed
    P-->>R: JSONL events (message, tool, usage, idle)
    R->>R: mapAgentEvent
    R->>H: emit HarnessEvent
    H->>G: reduce run steps and spans
    H-->>UI: harnessEvent IPC
    H->>G: handleRunSettled evaluates run
    G->>H: run completed or failed
    H->>S: persist run, trace, artifacts, and seal file undo
```

The bridge calls and the RPC stream are separate channels: host requests from the extension go through the authenticated local socket, while Pi's own events and command replies travel over the child process's stdin/stdout.

### 5.3 Task state and restart recovery

```mermaid
stateDiagram-v2
    [*] --> pending
    pending --> ready: dependencies satisfied
    pending --> blocked: unmet dependency
    blocked --> ready: dependency completed
    ready --> running: scheduler dispatch
    running --> verifying: run settled
    verifying --> review: reviewRequired
    verifying --> completed: evaluation passed
    verifying --> failed: evaluation failed
    review --> completed: reviewer approved
    review --> failed: reviewer rejected or review failed
    running --> failed: run failed
    running --> cancelled: orchestration aborted
    failed --> pending: user retry
    completed --> [*]
    cancelled --> [*]

    note right of running : Restart resets running, verifying and review tasks to pending and pauses the orchestration. Resume re-dispatches pending work.
```

## 6. Reusable npm packages and public APIs

There are **no Pi-Harness npm packages intended for reuse by Rill** in this checkout:

- The root `package.json` is `private: true` and describes an Electron application, not a library.
- `@pi-harness/plugin-sdk` is a local workspace package; its README documentation says it is not claimed to be published to a registry. Its license is `AGPL-3.0-only`, and using it from another project would carry the AGPL and the README's additional "Use and transfer" notice.
- The reusable packages in the stack are Pi's own packages (`@earendil-works/pi-*`), which Pi-Harness consumes rather than owns. The app pins them at `1.12.0`.
- Pi-Harness does expose a remote-host client protocol and plugin manifest contract, but neither is a general-purpose library with a promise of independent versioning for Rill. The remote server (`pi-host`) is outside this repository.

What the source does verify as usable integration patterns, rather than reusable code, are Pi's public interfaces demonstrated here:

| Pattern | Public interface | Source evidence |
|---|---|---|
| Headless RPC control | `pi --mode rpc` newline-delimited JSON commands, session flags, model/thinking flags, and extension injection. | `src/main/agent/pi-rpc-runtime.ts:488-548`, `src/main/agent/pi-rpc-client.ts:55-135` |
| In-process session construction | `createAgentSessionServices`, `createAgentSessionFromServices`, `AgentSessionRuntime`, `AgentSession`, `SessionManager`, `SettingsManager`. | `src/main/agent/agent-runtime-service.ts:1219-1450` |
| Desktop extension hooks | Registered tools, `before_agent_start`, `tool_call`, `session_start`, `message_start`, `turn_end`, `session_shutdown`, and `compact`. | `resources/desktop-extension/index.mjs:42-150`, `resources/desktop-extension/index.mjs:294-377` |
| Native session compatibility | `SessionManager`, `parseSessionEntries`, `SessionHeader`, `buildContextEntries`, and JSONL inspection without creating a writable session. | `src/main/sessions/session-metadata.ts:1-120`, `src/main/sessions/session-service.ts:285-410` |
| Provider adapter integration | `pi-ai` provider implementations, `registerProvider`, `normalizeContext`, `lazyStream`, `getApiProvider`, and `getAvailableThinkingLevels`. | `resources/desktop-extension/chatgpt-provider.mjs:1-151`, `resources/desktop-extension/provider-settings.mjs:1-201` |
| MCP validation and probing | `validateMcpServerConfig`, `McpClient`, stdio and streamable-HTTP transports. | `src/main/agent-settings/mcp-config.ts:1-95`, `src/main/agent-settings/mcp-probe.ts:1-120` |

## 7. Relevance to Rill

Pi-Harness is not a candidate dependency for Rill, but several mechanisms are useful design evidence for Rill's next phases.

### 7.1 Rill Phase 2 step 5: harness efficiency and observability

- **One event stream, one reducer.** Rill already emits turn events from its own harness. Pi-Harness shows how a second observer layer can derive runs, steps, usage, traces, and evaluation without inventing a parallel execution pipeline (`src/main/harness/harness-runtime.ts:1276-1295`, `src/main/harness/runs/run-registry.ts:84-160`). Rill can use the same "record once, derive views" rule when measuring file-reading and editing work in its [release task](../../evaluation.md#release-task), without importing the desktop app.
- **Evidence-based evaluation with explicit limits.** Deterministic checks for run status, tool failures, Git state, expected file changes, and detected test/lint/typecheck/build commands are useful inputs for Rill's harness checks. Pi-Harness also makes the limit visible: its evaluator does not prove semantic correctness, and its review gate is text/regex based. Rill should keep independent outcome checks and avoid treating a clean run event as proof of a solved task.
- **Streaming and transport bounds.** Throttling the repeated full-message snapshot during streaming (SDK path), coalescing RPC events into ~16 ms IPC batches (RPC path), and bounding RPC output, stderr tails, timeline sizes, and trace event counts are concrete examples of measuring transport cost before changing the loop (`src/main/agent/agent-runtime-service.ts:230-261`, `src/main/agent/agent-event-batcher.ts:1-60`, `src/main/agent/pi-rpc-client.ts:92-135`).
- **Compaction.** The extension's bounded summary model, explicit headroom, and one retry only for a token-capped summary are worth comparing with Rill's current Pi compaction policy and context budget tests (`resources/desktop-extension/compaction.mjs:1-99`).

### 7.2 Rill Phase 3: tasks, workers, recovery, and reporting

- **Task records and handoffs are explicit.** The combination of a task DAG, per-task assignment, per-agent worktree, artifact handoffs, dependency result summaries, and a review gate maps closely to Rill's [saved tasks](../../architecture.md#saved-tasks) and to the worklines planned for a later Phase 3 step. In particular, the prompt builder's deliberate exclusion of other workers' full transcripts matches Rill's requirement to report verified results rather than copy whole worker histories (`src/main/harness/orchestrator/task-context-builder.ts:35-125`).
- **Budgets pause; they do not silently kill.** Pausing an orchestration when its token or cost budget is exceeded is a useful control policy for Rill's background work, as long as the pause is visible and resumable (`src/main/harness/orchestrator/orchestrator-service.ts:1515-1560`).
- **Restart recovery is a model, not a solution.** Pi-Harness correctly separates persisted task state from in-memory dispatches and pauses interrupted work for user inspection. However, it has no durable step-effect fence or readback before re-dispatch. Rill's [Phase 3 recovery requirement](../../phase.md#phase-3--tasks-and-coordination) is stronger: check the effect or report an unknown outcome instead of repeating it. Rill should borrow the state model and recovery pause, not the permissive re-dispatch.
- **Review gates and file conflicts are advisory unless backed by checks.** The `[REVIEW: APPROVED]` marker and artifact-path conflict report show how to expose human-readable gates; Rill should back its own gates with actual file checks and tests, not rely on a reviewer's marker text.

### 7.3 Interface and configuration lessons for a smaller Rill

- **Keep Pi native formats native.** Pi-Harness keeps Pi's JSONL sessions and `settings.json`/`models.json` while storing app metadata separately, and it validates, backs up, and atomically replaces Pi-owned files. Rill's session adapter and credential writer follow a similar separation; the Pi-Harness code is a concrete checklist for unknown-field preservation and external-conflict handling (`src/main/pi/config-service.ts:1-368`, `src/main/services/metadata-store.ts:1-86`).
- **Append workspace context, do not take over the system prompt.** The `applyWorkspacePrompt` helper strips only its own managed block and preserves Pi's base prompt (`src/shared/workspace/workspace-context.ts:55-67`). Rill's current system prompt is its own; if it later adds a workspace block, the same managed-block pattern would avoid stale prompt text.
- **Request-scoped authorization for cross-session reads.** `read_work_session` grants access only for the message that named the session, validates the target against the current session and workspace, and clears the grant after delivery, abort, or a new prompt (`src/main/agent/session-reference-tool.ts:11-110`). That is directly relevant to Rill's rule that only the current process or an explicit grant may expose another session.
- **Checkpoint claims should be honest.** The checkpoint service says it stores session/Git/context anchors and not a full workspace rollback, while file undo stores and verifies exact before/after content. Rill's task recovery should make the same distinction between an addressable recovery point and a verified effect reversal.

### 7.4 Engineering practices to compare

Pi-Harness's `AGENTS.md` codifies trusted IPC, renderer isolation, atomic writes, path/symlink checks, no shell interpolation, secret redaction, test-result reporting, and strict evidence quality gates. Some of these mirror Rill's [engineering guide](../../engineering.md): verify through the real entry point, never fake a passing result, and keep persistent-state writers coordinated. Its Electron and UI-specific rules are not relevant to Rill.

## 8. Implementations that do not suit Rill

1. **AGPL-3.0-only code and its extra README restrictions.** Rill is MIT. Copying or adapting Pi-Harness source, including the plugin SDK, would bring AGPL obligations and the separate non-commercial "Use and transfer" notice. Read the design for ideas; do not copy code, tests, prompts, or plugin SDK files.
2. **The Electron/Vue desktop control plane.** A multi-window desktop app, themes, pets, voice, SkyDive, image studio, market, and 1,300+ main-process files are far beyond Rill's terminal and single-machine scope. A smaller event stream and task store should cover Rill's needs without this dependency graph.
3. **A second product-level orchestration layer.** Rill's [architecture](../../architecture.md) keeps task state and coordination as later, Rill-owned work. Pi-Harness builds a full task DAG, agent team roster, reviewer prompt, worktree manager, and artifact handoff service on top of Pi sessions; adopting it wholesale would duplicate the logic Rill should own and make recovery harder to reason about.
4. **Restart recovery that repeats work.** As described above, interrupted orchestrations are paused and tasks reset to pending, and resuming can re-dispatch a task without checking whether its side effect already happened. Rill's future task executor should persist a step/effect receipt, verify the target, and record an unknown outcome instead of blindly retrying.
5. **Prompt-based review gates and prompt-only policy.** `[REVIEW: APPROVED]` parsing and workspace instructions in the system prompt are advisory. They are useful UX, but Rill's permission checks and completion evidence must stay in deterministic code and tests.
6. **A non-sandbox permission model.** Pi-Harness intercepts Pi's `tool_call` hook and checks paths, commands, and policy, but shell commands still run as the user. The repository also documents that approved Harness Plugins have unrestricted Node and OS access in a utility process. Rill should not present rule-based policy as an OS sandbox; its own workspace restrictions must remain explicit at the execution boundary.
7. **No personal memory or assistant learning.** Pi-Harness has no long-term personal memory, automatic memory extraction, correction/forgetting workflow, or Skill learning pipeline. Universal history is a read-only index of other tools' conversation files; project architecture maps are code navigation. It is therefore not a reference for Rill's memory architecture, only for safely indexing and previewing existing history.
8. **Remote-host protocol and other client surfaces.** The `pi-host` pairing protocol is a desktop client feature with a limited capability advertisement. It is not a reason to add remote hosts, voice, desktop automation, or mobile clients to Rill.
9. **Large dependency and test surface.** The desktop app pulls Electron, Vue, CodeMirror, Playwright, Mermaid, KaTeX, Tesseract, ECharts, and many UI libraries, and carries hundreds of tests to protect those surfaces. Rill should borrow small mechanisms and tests only when a measured need exists.

## 9. Official materials, source links, and research limits

### 9.1 Fixed-commit source links

All links below point to commit `36975af77c80acf5ee0cde382bb03cf4e88ec77a`.

| What | Source |
|---|---|
| Manifest, license, Pi pins, scripts | [package.json](https://github.com/wangmiaozero/pi-harness/blob/36975af77c80acf5ee0cde382bb03cf4e88ec77a/package.json#L1-L100) |
| Product overview and capability split | [README.md](https://github.com/wangmiaozero/pi-harness/blob/36975af77c80acf5ee0cde382bb03cf4e88ec77a/README.md#L90-L225) |
| Repository rules for Pi as the only runtime and IPC isolation | [AGENTS.md](https://github.com/wangmiaozero/pi-harness/blob/36975af77c80acf5ee0cde382bb03cf4e88ec77a/AGENTS.md#L1-L60) |
| Runtime wiring and mode selection | [src/main/index.ts](https://github.com/wangmiaozero/pi-harness/blob/36975af77c80acf5ee0cde382bb03cf4e88ec77a/src/main/index.ts#L472-L636) |
| RPC transport | [src/main/agent/pi-rpc-client.ts](https://github.com/wangmiaozero/pi-harness/blob/36975af77c80acf5ee0cde382bb03cf4e88ec77a/src/main/agent/pi-rpc-client.ts#L1-L146) |
| RPC session lifecycle, flags, prompt, watchdogs | [src/main/agent/pi-rpc-runtime.ts](https://github.com/wangmiaozero/pi-harness/blob/36975af77c80acf5ee0cde382bb03cf4e88ec77a/src/main/agent/pi-rpc-runtime.ts#L120-L610), [prompt and events](https://github.com/wangmiaozero/pi-harness/blob/36975af77c80acf5ee0cde382bb03cf4e88ec77a/src/main/agent/pi-rpc-runtime.ts#L608-L1265) |
| Optional SDK adapter | [src/main/agent/agent-runtime-service.ts](https://github.com/wangmiaozero/pi-harness/blob/36975af77c80acf5ee0cde382bb03cf4e88ec77a/src/main/agent/agent-runtime-service.ts#L925-L1450), [src/main/agent/pi-sdk.ts](https://github.com/wangmiaozero/pi-harness/blob/36975af77c80acf5ee0cde382bb03cf4e88ec77a/src/main/agent/pi-sdk.ts#L1-L41) |
| Authenticated local desktop bridge | [src/main/agent/desktop-bridge.ts](https://github.com/wangmiaozero/pi-harness/blob/36975af77c80acf5ee0cde382bb03cf4e88ec77a/src/main/agent/desktop-bridge.ts#L1-L142) |
| Desktop extension hooks and tools | [resources/desktop-extension/index.mjs](https://github.com/wangmiaozero/pi-harness/blob/36975af77c80acf5ee0cde382bb03cf4e88ec77a/resources/desktop-extension/index.mjs#L1-L377) |
| Compaction policy | [resources/desktop-extension/compaction.mjs](https://github.com/wangmiaozero/pi-harness/blob/36975af77c80acf5ee0cde382bb03cf4e88ec77a/resources/desktop-extension/compaction.mjs#L1-L99) |
| Native session storage and metadata | [src/main/sessions/session-service.ts](https://github.com/wangmiaozero/pi-harness/blob/36975af77c80acf5ee0cde382bb03cf4e88ec77a/src/main/sessions/session-service.ts#L45-L180), [src/main/sessions/session-metadata.ts](https://github.com/wangmiaozero/pi-harness/blob/36975af77c80acf5ee0cde382bb03cf4e88ec77a/src/main/sessions/session-metadata.ts#L1-L120) |
| Pi config preservation and backups | [src/main/pi/config-service.ts](https://github.com/wangmiaozero/pi-harness/blob/36975af77c80acf5ee0cde382bb03cf4e88ec77a/src/main/pi/config-service.ts#L1-L368) |
| Harness runtime composition and event pipeline | [src/main/harness/harness-runtime.ts](https://github.com/wangmiaozero/pi-harness/blob/36975af77c80acf5ee0cde382bb03cf4e88ec77a/src/main/harness/harness-runtime.ts#L148-L320), [event emission and evaluation](https://github.com/wangmiaozero/pi-harness/blob/36975af77c80acf5ee0cde382bb03cf4e88ec77a/src/main/harness/harness-runtime.ts#L1079-L1295) |
| Run reduction and history reconstruction | [src/main/harness/runs/run-registry.ts](https://github.com/wangmiaozero/pi-harness/blob/36975af77c80acf5ee0cde382bb03cf4e88ec77a/src/main/harness/runs/run-registry.ts#L84-L660), [src/main/harness/runs/runs-from-session.ts](https://github.com/wangmiaozero/pi-harness/blob/36975af77c80acf5ee0cde382bb03cf4e88ec77a/src/main/harness/runs/runs-from-session.ts#L29-L140) |
| Traces, replay, evaluation, diagnostics, artifacts | [trace-service.ts](https://github.com/wangmiaozero/pi-harness/blob/36975af77c80acf5ee0cde382bb03cf4e88ec77a/src/main/harness/trace/trace-service.ts#L50-L105), [replay-service.ts](https://github.com/wangmiaozero/pi-harness/blob/36975af77c80acf5ee0cde382bb03cf4e88ec77a/src/main/harness/replay/replay-service.ts#L27-L75), [evaluation-service.ts](https://github.com/wangmiaozero/pi-harness/blob/36975af77c80acf5ee0cde382bb03cf4e88ec77a/src/main/harness/evaluation/evaluation-service.ts#L102-L150), [diagnostics-service.ts](https://github.com/wangmiaozero/pi-harness/blob/36975af77c80acf5ee0cde382bb03cf4e88ec77a/src/main/harness/diagnostics/diagnostics-service.ts#L24-L180), [artifact-service.ts](https://github.com/wangmiaozero/pi-harness/blob/36975af77c80acf5ee0cde382bb03cf4e88ec77a/src/main/harness/artifacts/artifact-service.ts#L125-L210) |
| Policy and tool guard | [policy-defaults.ts](https://github.com/wangmiaozero/pi-harness/blob/36975af77c80acf5ee0cde382bb03cf4e88ec77a/src/main/harness/policy/policy-defaults.ts#L15-L86), [policy-engine.ts](https://github.com/wangmiaozero/pi-harness/blob/36975af77c80acf5ee0cde382bb03cf4e88ec77a/src/main/harness/policy/policy-engine.ts#L104-L230), [policy-tool-guard.ts](https://github.com/wangmiaozero/pi-harness/blob/36975af77c80acf5ee0cde382bb03cf4e88ec77a/src/main/harness/policy/policy-tool-guard.ts#L37-L180) |
| Checkpoints and file undo | [checkpoint-service.ts](https://github.com/wangmiaozero/pi-harness/blob/36975af77c80acf5ee0cde382bb03cf4e88ec77a/src/main/harness/checkpoint/checkpoint-service.ts#L54-L180), [file-undo-service.ts](https://github.com/wangmiaozero/pi-harness/blob/36975af77c80acf5ee0cde382bb03cf4e88ec77a/src/main/harness/file-undo/file-undo-service.ts#L30-L155) |
| Orchestration, scheduling, review, recovery | [orchestrator-service.ts](https://github.com/wangmiaozero/pi-harness/blob/36975af77c80acf5ee0cde382bb03cf4e88ec77a/src/main/harness/orchestrator/orchestrator-service.ts#L140-L190), [task-scheduler.ts](https://github.com/wangmiaozero/pi-harness/blob/36975af77c80acf5ee0cde382bb03cf4e88ec77a/src/main/harness/orchestrator/task-scheduler.ts#L40-L114), [task-context-builder.ts](https://github.com/wangmiaozero/pi-harness/blob/36975af77c80acf5ee0cde382bb03cf4e88ec77a/src/main/harness/orchestrator/task-context-builder.ts#L35-L213), [conflict-service.ts](https://github.com/wangmiaozero/pi-harness/blob/36975af77c80acf5ee0cde382bb03cf4e88ec77a/src/main/harness/orchestrator/conflict-service.ts#L1-L50) |
| Harness Plugins | [architecture.md](https://github.com/wangmiaozero/pi-harness/blob/36975af77c80acf5ee0cde382bb03cf4e88ec77a/docs/plugins/architecture.md), [security.md](https://github.com/wangmiaozero/pi-harness/blob/36975af77c80acf5ee0cde382bb03cf4e88ec77a/docs/plugins/security.md), [plugin-host.ts](https://github.com/wangmiaozero/pi-harness/blob/36975af77c80acf5ee0cde382bb03cf4e88ec77a/src/main/harness/plugins/plugin-host.ts#L61-L110), [plugin-registry.ts](https://github.com/wangmiaozero/pi-harness/blob/36975af77c80acf5ee0cde382bb03cf4e88ec77a/src/main/harness/plugins/plugin-registry.ts#L74-L180), [process-host.ts](https://github.com/wangmiaozero/pi-harness/blob/36975af77c80acf5ee0cde382bb03cf4e88ec77a/src/main/harness/plugins/process-host.ts#L48-L160), [plugin SDK](https://github.com/wangmiaozero/pi-harness/blob/36975af77c80acf5ee0cde382bb03cf4e88ec77a/packages/harness-plugin-sdk/index.ts#L1-L120) |
| Workspace prompt and request-scoped session references | [workspace-context.ts](https://github.com/wangmiaozero/pi-harness/blob/36975af77c80acf5ee0cde382bb03cf4e88ec77a/src/shared/workspace/workspace-context.ts#L19-L90), [session-reference-tool.ts](https://github.com/wangmiaozero/pi-harness/blob/36975af77c80acf5ee0cde382bb03cf4e88ec77a/src/main/agent/session-reference-tool.ts#L9-L150) |
| Universal history and remote hosts | [universal/sources.ts](https://github.com/wangmiaozero/pi-harness/blob/36975af77c80acf5ee0cde382bb03cf4e88ec77a/src/main/universal/sources.ts#L1-L90), [remote-service.ts](https://github.com/wangmiaozero/pi-harness/blob/36975af77c80acf5ee0cde382bb03cf4e88ec77a/src/main/agent-settings/remote-service.ts#L44-L190) |
| Storage paths, atomic writes, file lease | [app-paths.ts](https://github.com/wangmiaozero/pi-harness/blob/36975af77c80acf5ee0cde382bb03cf4e88ec77a/src/main/services/app-paths.ts#L22-L150), [storage.ts](https://github.com/wangmiaozero/pi-harness/blob/36975af77c80acf5ee0cde382bb03cf4e88ec77a/src/main/services/storage.ts#L67-L199), [file-lease.ts](https://github.com/wangmiaozero/pi-harness/blob/36975af77c80acf5ee0cde382bb03cf4e88ec77a/src/main/services/file-lease.ts#L1-L100) |
| Test and quality setup | [playwright.config.ts](https://github.com/wangmiaozero/pi-harness/blob/36975af77c80acf5ee0cde382bb03cf4e88ec77a/playwright.config.ts), [scripts/quality-gate.mjs](https://github.com/wangmiaozero/pi-harness/blob/36975af77c80acf5ee0cde382bb03cf4e88ec77a/scripts/quality-gate.mjs) |

### 9.2 Official project materials

- [Repository README](https://github.com/wangmiaozero/pi-harness/blob/36975af77c80acf5ee0cde382bb03cf4e88ec77a/README.md)
- [Agent settings guide](https://github.com/wangmiaozero/pi-harness/blob/36975af77c80acf5ee0cde382bb03cf4e88ec77a/docs/agent-settings.md)
- [Harness Plugin guide](https://github.com/wangmiaozero/pi-harness/blob/36975af77c80acf5ee0cde382bb03cf4e88ec77a/docs/plugins/getting-started.md), [architecture](https://github.com/wangmiaozero/pi-harness/blob/36975af77c80acf5ee0cde382bb03cf4e88ec77a/docs/plugins/architecture.md), [API](https://github.com/wangmiaozero/pi-harness/blob/36975af77c80acf5ee0cde382bb03cf4e88ec77a/docs/plugins/api-reference.md), [security](https://github.com/wangmiaozero/pi-harness/blob/36975af77c80acf5ee0cde382bb03cf4e88ec77a/docs/plugins/security.md)
- [SkyDive guide](https://github.com/wangmiaozero/pi-harness/blob/36975af77c80acf5ee0cde382bb03cf4e88ec77a/docs/skydive.md)
- [Changelog](https://github.com/wangmiaozero/pi-harness/blob/36975af77c80acf5ee0cde382bb03cf4e88ec77a/CHANGELOG.md)
- [Pi documentation](https://docs.pi.dev/latest) and [Pi repository](https://github.com/earendil-works/pi)

### 9.3 What was read and what remains unverified

Read in the local clone on 2026-12-28: `package.json`, `README.md`, `AGENTS.md`, the plugin and SkyDive docs, the core main-process runtime and harness files listed above, representative renderer feature listings, and the test/e2e directory structure. I surveyed remaining source files by directory and targeted search; I did not read every file in the 1,322-file source tree.

Not verified: build, typecheck, lint, unit tests, E2E tests, packaged installers, live Pi sessions, model requests, provider authentication, Electron window behavior, remote `pi-host` compatibility, plugin execution, update/signing behavior, performance, and crash recovery under real failures. The repository is AGPL-3.0-only with an additional README "Use and transfer" notice; no legal conclusion is made here beyond the practical warning not to copy its code into Rill. Pi package licenses and the bundled third-party components were not independently audited in this reading.
