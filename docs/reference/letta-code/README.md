# Letta Code

See the [personal learning port](port.md) for the newer source and npm comparison.
[Public repository](https://github.com/letta-ai/letta-code). Letta Code is a TypeScript agent harness for persistent agents. It runs as a terminal interface, a headless command, a WebSocket app server, and through messaging channels. An agent keeps memory and skills across conversations, can edit that memory and its own harness configuration, and can launch subagents, schedules, and other agent processes.

This note was read from the local checkout at `/root/Code/letta-code` on 2026-12-28 at commit [`848d10a22efb17e52b270106920a8920bb6bca11`](https://github.com/letta-ai/letta-code/commit/848d10a22efb17e52b270106920a8920bb6bca11). The package is `@letta-ai/letta-code` version `0.34.126` under Apache-2.0. The checkout was on `main` with no local changes. The investigation was static: no install, test, build, model request, service, private memory, or credential was used, and neither this checkout nor Rill's product files were changed. File paths and line numbers below refer to that fixed commit; links in the [source map](#9-official-material-source-map-and-research-limits) point to the same commit.

**How to read the claims.** "Source" means behavior visible in the code, a validation, persisted state, or a call path. "Prompt" means text sent to the model that the code does not enforce. "Default" means a value in the source; a deployment or user setting may override it. "Test exists" means a test file covers the described behavior; no test was run for this note. "Inference" means a conclusion drawn from reading several files without executing them. "Untested" and "unverified" mark behavior that static reading cannot settle.

## 1. Position, studied version, and evidence

Letta Code has two execution backends behind one command and one tool vocabulary:

- The **API backend** is the default path (`src/backend/backend-mode.ts:9`). It talks to Letta's server API through `@letta-ai/letta-client`; the project README calls Letta Cloud the default. The server owns agent state and the model loop. The local client still runs tools that touch the user's machine.
- The **local backend** runs the agent loop, transcript storage, prompt compilation, memory filesystem, context compaction, and provider requests inside the CLI process. It is selected by the experimental environment variable `LETTA_LOCAL_BACKEND_EXPERIMENTAL=1` or by configured backend mode (`src/backend/backend-mode.ts:9`, `src/backend/local/paths.ts:10-20`). The README presents local mode as a selectable alternative through setup or `letta backend local`.

The codebase is large and active: 4,717 commits, about 2,146 `.ts`/`.tsx` files under `src`, and about 561 test files found by a static file count. The promise in the README is a stateful agent with self-improving memory, message search, a git-backed memory filesystem, skills, subagents, messaging integrations, hooks, permissions, and schedules. The source confirms that these modules exist; this note separates the mechanisms that are implemented in code from prompt-level claims and product descriptions.

The main architectural boundary is worth stating before the details: **Pi AI is a library used by the local model/provider layer, not the owner of the agent loop or session memory.** Letta Code implements its own backend, prompt compilation, tool approval loop, memory system, subagent launcher, and recovery logic. That separation is the most useful lesson for Rill's Phase 3 work.

## 2. Relationship to Pi

Letta Code depends on exactly one Pi package in its manifest: `@earendil-works/pi-ai` version `^1.12.0` (`package.json:139`). There is no dependency on `@earendil-works/pi-agent-core`, `@earendil-works/pi-coding-agent`, `pi-mcp`, `pi-schema`, or `pi-tui`, and no import of those packages in `src`. The Pi AI import appears 68 times across 37 TypeScript files, including tests.

Pi AI is used in the local backend and provider compatibility layer for these jobs:

| Use | Evidence |
|:--|:--|
| Provider catalog, model lookup, and model objects | `LocalPiModelsRuntime` calls `createModels`, imports `builtinProviders`, and builds provider records in `src/backend/dev/pi-models-runtime.ts:15-20,195-200` |
| Provider registration and overrides | `src/backend/dev/pi-models-runtime.ts` wires Ollama, llama.cpp, LM Studio, OpenAI-compatible endpoints, and mod-provided providers; `src/backend/dev/pi-provider-registry.ts:377` adds built-in providers |
| Protocol streams | `src/backend/dev/pi-api-streams.ts:1-10` imports the Anthropic, OpenAI Responses, OpenAI Chat Completions, Bedrock, Google, Mistral, and other Pi AI stream APIs |
| Streaming a chat completion | `PiStreamAdapter` builds a Pi `Context` and calls `modelsRuntime.streamSimple` or `stream` (`src/backend/dev/pi-stream-adapter.ts:139-153,288-309`) |
| Context estimation and clamping | `normalizeContext`, `estimateContextTokens`, `clampMaxTokensToContext`, and `isRecoverableLength` in `src/backend/dev/pi-stream-adapter.ts:8-13,165-181` |
| Overflow and compaction helpers | `isContextOverflow` and `isRecoverableLength` in `src/backend/local/compaction.ts:8,446-447` |
| Usage cost | `calculateCost` in `src/usage/cost.ts:1,82` |
| OAuth and API-key discovery | `builtinProviders`, `getEnvApiKey`, and OAuth helpers in `src/backend/dev/pi-oauth.ts:1-17` and `src/backend/dev/pi-provider-registry.ts:2-6` |

Letta Code owns the layer around Pi AI. `ProviderTurnExecutor` converts Pi AI's `AssistantMessageEvent` stream into Letta's own streaming message shape (`src/backend/dev/provider-turn-executor.ts:379-508`). Text deltas become `assistant_message` chunks, thinking deltas become `reasoning_message` chunks, each completed tool call becomes an `approval_request_message` (`provider-turn-executor.ts:457`), usage is emitted as `usage_statistics`, and the terminal `stop_reason` is `requires_approval` when a tool call was seen, `max_tokens_exceeded` for a length stop, or `end_turn` otherwise (`provider-turn-executor.ts:471-499`). The local transcript manifest records `message_format: "pi-session-entry-jsonl"` and `provider_stack: "pi-ai"` (`src/backend/local/local-transcript.ts:18-21`), but the JSONL writer, replay logic, conversation store, and migration path are Letta Code code, not Pi packages.

The cloud API backend does not call Pi AI on the client. It streams from Letta's server through `@letta-ai/letta-client` and receives the same approval/tool protocol. Therefore the accurate description is: **Pi AI is the local provider adapter and request-compatibility library; Letta Code remains the agent harness on both backends.** A repository workflow named `pi-ai Agent Watch` checks for new stable Pi AI releases every two hours and can open a tracker change (`.github/workflows/pi-ai-agent-watch.yml`), which confirms that the dependency is intentionally tracked.

## 3. Core code and end-to-end turn flow

### 3.1 Hosts and backend ownership

| Part | Responsibility | Source anchor |
|:--|:--|:--|
| CLI and TUI | Interactive terminal, slash commands, setup, and session display | `src/index.ts:538`; TUI modules under `src/cli/` |
| Headless command | One-shot and stream-JSON runs for scripts and subagents | `src/headless.ts`; child calls use `--output-format stream-json` |
| Listener | WebSocket/chat listener, per-conversation queue, turn lifecycle, approval continuation, cancellation, and recorded-turn recovery | `src/websocket/listener/AGENTS.md:1-142` |
| App server | Authenticated WebSocket protocol and OpenAI-compatible HTTP endpoints | `src/websocket/app-server.ts:147`; `src/websocket/app-server-openai.ts:44-59` |
| Channels | Telegram, Slack, Discord, and custom channel plugins | `src/channels/README.md:1-18` |
| API backend | Calls a Letta server through `APIBackend`; server owns the agent loop and cloud state | `src/backend/backend.ts:401` |
| Local backend | Local `HeadlessBackend` subclass with local store, Memory Filesystem, local prompt compilation, and Pi AI provider runtime | `src/backend/local/local-backend.ts:144-200` |
| Shared agent core | Shared base backend, turn execution, tools, permissions, subagents, and memory helpers | `src/backend/dev/fake-headless-backend.ts:202,517-657`; `src/tools/manager.ts:2170` |

`LocalBackend` extends `HeadlessBackend` (`src/backend/local/local-backend.ts:144`). `HeadlessBackend` implements the `Backend` interface and performs a turn by appending input, starting a run, resolving the system prompt, calling a `HeadlessTurnExecutor`, and persisting the returned stream (`src/backend/dev/fake-headless-backend.ts:517-657,825`). `LocalBackend` supplies a local executor in its constructor, using `LocalPiModelsRuntime` and a `LocalStore` (`local-backend.ts:158-200`).

### 3.2 Local backend: one turn from input to reply

1. **Input enters a host and the listener queue.** A new user message, task notification, or cron prompt is admitted to a conversation. The listener tracks the active turn with `TurnLifecycle`; its states are `idle`, `command`, `active`, and `cancelling`, and `TurnLifecycle` is the only owner of active-turn state (`src/websocket/listener/AGENTS.md:8-30`). While a turn is active, queued messages are kept for the next model request rather than starting a parallel turn (`src/websocket/listener/queue.ts:190-230`; `src/queue/turn-queue-runtime.ts:3-18,58-92`). The merged input carries user messages, task notifications, or cron prompts as user-role content.

2. **The turn appends input to local state.** `LocalStore.appendTurnInput` writes user messages and applies approval results (`src/backend/local/local-store.ts:848-889`). Approval items are not new user text; they are matched against stored tool calls through `applyApprovalResults` (`local-store.ts:875-883`).

3. **The system prompt is resolved for the turn.** `LocalBackend.resolveSystemPromptForTurn` gets the compiled prompt for the agent and conversation and appends the available-skills block (`src/backend/local/local-backend.ts:420-455`). `getOrCompileSystemPrompt` checks the raw prompt hash and the committed memory revision; if neither changed, it reuses the compiled prompt, and if memory changed it produces a mid-conversation memory update (`local-backend.ts:824-870`). Compilation calls `compileLocalSystemPrompt` (`local-backend.ts:885-905`; `src/backend/local/system-prompt-compilation.ts:470-502`), which projects committed Memory Filesystem files into the prompt and injects that text into the agent's base system prompt.

4. **The provider turn builds a Pi AI request.** `ProviderTurnExecutor` prepares a provider turn input and `PiStreamAdapter.providerContext` converts the system prompt, stored UI messages, conversation tools, and optional mid-conversation system prompt into a Pi `Context` (`src/backend/dev/pi-stream-adapter.ts:139-153`). The adapter estimates context tokens and checks the pressure threshold (`pi-stream-adapter.ts:154-190`). When pressure is high, it emits a compaction request to the backend before sending the request. The adapter calls `LocalPiModelsRuntime.streamSimple` or the Bedrock stream path (`pi-stream-adapter.ts:288-309`). `LocalPiModelsRuntime` builds the Pi model registry from `createModels`, registers built-in providers, and applies local provider overrides (`src/backend/dev/pi-models-runtime.ts:195-258`).

5. **The model stream is translated into Letta chunks.** `createProviderLettaStream` converts each Pi event (`src/backend/dev/provider-turn-executor.ts:379-504`):
   - a text delta produces an `assistant_message`;
   - a thinking delta produces a `reasoning_message`;
   - `toolcall_end` produces an `approval_request_message` containing the tool call ID, name, and serialized arguments (`provider-turn-executor.ts:457-468`);
   - `done` emits usage statistics and a `stop_reason`; a turn that saw a tool call stops with `requires_approval` (`provider-turn-executor.ts:471-499`);
   - an error produces error chunks.

6. **The local store persists streamed messages.** `LocalStore.appendStreamChunk` records assistant, reasoning, tool, and stop chunks; a `stop_reason` flushes the pending assistant message (`src/backend/local/local-store.ts:891-955`). `HeadlessBackend.persistExecutorStream` consumes the executor stream and passes chunks through the store (`src/backend/dev/fake-headless-backend.ts:825`).

7. **A tool call requires an approval continuation, not a new turn.** The listener's `handleApprovalStop` handles a stream that stops with pending tool calls (`src/websocket/listener/turn-approval.ts:120`). It evaluates permissions, executes approved tools locally, and then sends the tool results back as the next input to the conversation stream. `requires_approval` is explicitly a continuation boundary, not a terminal turn (`src/websocket/listener/AGENTS.md:57-61`). Parallel-safe read tools may run together; global-lock tools such as `Bash`, `exec_command`, `write_stdin`, and `ApplyPatch` are serialized (`src/agent/approval-execution.ts:101-139,337-400`). Local approval results are persisted by `appendTurnInput` (`src/backend/local/local-store.ts:875-883`), and the next provider request includes those tool results.

8. **The loop ends with a reply.** When the model returns a text answer and no tool call, the stop reason is `end_turn`; the assistant message is stored, rendered or streamed to the user, and queued work can start on the next turn. Post-turn work may sync memory and trigger reflection (`src/agent/memory-post-turn-sync.ts:285-330`; `src/cli/helpers/post-turn-reflection.ts:44-70`).

The order of the local loop is therefore: **input → stored user/approval item → compiled system prompt → Pi AI context and model request → streamed text/reasoning/tool calls → local permission check and tool execution → approval result stored → next model request → assistant reply persisted.** Provider retries, context-pressure compaction, and overflow handling happen inside `PiStreamAdapter` and `LocalBackend` around this loop.

### 3.3 API backend path

In the default backend mode, `APIBackend` sends the conversation to the Letta server and consumes the server's streaming protocol. The server owns agent state, message history, memory blocks, and the model loop. The local process still receives tool calls as approval requests and runs local tools after permission checks. `handleApprovalStop` is shared with the local path (`src/websocket/listener/turn-approval.ts:120`), and the tool execution implementation is the same `executeApprovalBatch` (`src/agent/approval-execution.ts:337`).

The API modules show the server-side boundary: conversations can be enqueued with a client message ID and a durable receipt (`src/backend/api/conversation-enqueue.ts:86-146`), the client can read conversation runtime status with active run IDs and active harness details (`src/backend/api/agents.ts:16-56`), and MCP servers can be configured through a unified cloud/local API (`src/backend/api/unified-mcp.ts:4-42`). The retry logic treats a specific HTTP 503 `cloud_api_shutting_down` receipt as retryable, while an invalid enqueue receipt is treated as an unknown outcome that must not be silently resent (`conversation-enqueue.ts:15-27,141-146`). This is an intentional duplicate-delivery guard in the cloud request path.

### 3.4 Local transcript, compaction, and interrupted tools

The local backend stores conversation messages in a versioned JSONL transcript. Schema version 2 uses `pi-session-entry-jsonl`; legacy schema version 1 used `pi-ai-message-jsonl` (`src/backend/local/local-transcript.ts:17-21`). Migration is explicit: the reader raises `LocalTranscriptMigrationRequiredError` and names a migration command when it finds unversioned legacy transcripts, while repair errors are separate (`local-transcript.ts:6-62`). The local store keeps a resident message tail with a default limit of 100 messages (`src/backend/local/local-store.ts:160`).

Compaction defaults to a `sliding_window` mode with a 0.3 threshold (`src/backend/local/compaction.ts:49-50`). It can also compact all messages or use self-compaction variants; the code checks Pi AI's `isContextOverflow` and `isRecoverableLength` and can summarize history through a model stream (`compaction.ts:8,340,446-447`). `LocalBackend.compactForContextPressure` and `compactAfterContextOverflow` call `compactLocalConversation` (`src/backend/local/local-backend.ts:490-540,614-694`). After compaction, the backend can recompile the memory prompt (`local-backend.ts:631-655`). These are source-confirmed code paths; the exact quality of summaries and edge-case behavior were not tested.

On interruption, `LocalStore.settleInterruptedToolCallsForConversation` first rolls back an unpersisted trailing assistant message, then finds assistant tool calls without a stored result and appends an error tool result with the interruption reason (`src/backend/local/local-store.ts:1469-1515`). This keeps the transcript from containing a tool call that never has an answer, which is a useful recovery rule for Rill's durable turn design.

## 4. Key mechanisms

### 4.1 Memory blocks, Memory Filesystem, and prompt compilation

Letta Code separates **in-context memory**, stored as memory blocks, from **external memory and skills**, stored in a git repository called the Memory Filesystem (MemFS). The README describes the system as agents that can rewrite their own context. The code makes that concrete in these parts:

- The agent's memory files live under `~/.letta/agents/<agentId>/memory` in the API path or under the local backend's `memfs/<agentId>/memory` directory in local mode (`src/backend/local/paths.ts:32-41`). Memory file labels include `persona` and `human` (`src/agent/memory.ts:5`), and the root filesystem has a memory-block projection managed by `src/agent/memory-filesystem.ts`.
- MemFS v2 uses a root `MEMORY.md` marker, root Markdown files, and deferred subdirectories that need index files; `skills` is excluded from the projected memory path (`src/agent/memory-format.ts:10-38`). The prompt compiler reads **committed** memory files, not uncommitted working-tree edits, through `collectCommittedMemoryFiles` (`src/backend/local/system-prompt-compilation.ts:103`). It renders a root projection, deferred projection, and system tree (`system-prompt-compilation.ts:175-380`) and injects that text into the system prompt with `injectCoreMemory` (`system-prompt-compilation.ts:415-435`).
- The system prompt is compiled at creation and on later turns. `compileLocalSystemPrompt` computes a raw prompt hash and a Memory Filesystem revision (`src/backend/local/system-prompt-compilation.ts:470-502`); `LocalBackend.getOrCompileSystemPrompt` compares both (`src/backend/local/local-backend.ts:824-870`). If committed memory changes while a conversation is active, the backend returns a `midConversationSystemPrompt` update rather than silently changing the whole prompt in the middle of the turn. An inference: this means editing memory files in the working tree does **not** affect the current model context until the edit is committed and the prompt is recompiled. The bundled prompt also tells the model that memory edits do not affect the current turn until recompilation (`src/agent/prompts/letta_local_memfs.md:1-40`, prompt text, not a code guarantee).
- Memory writes are validated by a pre-commit hook. The defaults are a maximum depth of 2, a maximum of 20,000 characters per file, and a maximum of 65,536 core-memory characters; values live in `.memfs.config.json` when present (`src/memory-constraints.ts:308-315`; `src/agent/memory-constraints.ts:1-12,140-190`). The validator script is generated and installed as `letta-memory-constraints.cjs` (`src/agent/memory-constraints.ts:11`).
- Writes are git commits, not just file saves. `commitMemoryWrite` serializes and commits pathspecs, with local and cloud/sync modes (`src/agent/memory-git.ts:1022-1072`). Sync and push logic is in `syncMemoryRepo` (`src/agent/memory-sync.ts:233`), and bounded post-turn synchronization is in `runPostTurnMemorySyncBounded` (`src/agent/memory-post-turn-sync.ts:285-330`). Memory repairs and conflict recovery use background memory work and a background `memory` subagent (`src/agent/memory-repair.ts`; `src/agent/memory-post-turn-sync.ts:5-9`).

### 4.2 Reflection, skills, and system prompt behavior

Background reflection is optional and modeled as a separate agent process, not as a tool call inside the user's active turn. The CLI settings define three trigger forms: `off`, `compaction-event`, and `step-count` (`src/cli/helpers/post-turn-reflection.ts:44-70`). `step-count` has a default threshold of 25 steps (`src/cli/helpers/memory-reminder.ts:12,48-50`). A reflection launch can create an isolated git worktree for memory changes; the worktree helper names the branch and directory and the integration step merges live memory changes with the reflection result (`src/agent/memory-worktree.ts:107-192`; `src/cli/helpers/reflection-integration.ts:68-136`). The `reflection` builtin subagent is configured with `launchProfile: memory-subagent`, `sandbox: memory-write`, and tools `Bash, Edit` (`src/agent/subagents/builtin/reflection.md:1-12`). The `memory` builtin is for repair of git conflicts or invalid committed trees (`src/agent/subagents/builtin/memory.md:1-12`).

Skills are discovered from four sources: bundled, global, agent, and project. `discoverSkills` scans those sources (`src/agent/skills.ts:193-240`); project skills live under `.agents/skills` (`src/agent/skills.ts:143`). The system prompt compiler appends an available-skills block (`src/backend/local/system-prompt-compilation.ts:461-468`). This matches the README's claim that skills can be project-scoped, agent-scoped, or user-global; the code path confirms discovery, not quality or safety of installed skills.

The bundled local Memory Filesystem prompt uses unusually strong identity language: it calls the agent an "experiential entity" and describes other agents as "ephemeral, legacy agents" (`src/agent/prompts/letta_local_memfs.md:1-7`). This is prompt text, not an enforced property of the harness. It is useful to study how Letta frames self-editing memory, but it should not be copied into Rill without an owner decision on tone and product behavior.

### 4.3 Tools, permissions, approvals, and workspace trust

Tools are defined in one registry under `src/tools/tool-definitions.ts:173-366`, with schemas and descriptions stored separately. The visible tools include `Bash`, `Read`, `Write`, `Edit`, `Glob`, `Grep`, `LS`, `ViewImage`, `TaskCreate/Get/List/Update`, `TaskStop`, `Agent`, `Handoff`, `SendAgentMessage`, `ListAgents`, `Wake`, `Memory`, `Skill`, `Monitor`, `WatchPR`, `Workflow`, `CodeMode`, `CodeModeWait`, `exec_command`, `write_stdin`, `ApplyPatch`, and `UpdatePlan` (`src/tools/manager.ts:135`). `executeTool` in the tool manager checks permissions, runs hooks, scrubs secrets from tool output, clips large output, and dispatches to local or external tools (`src/tools/manager.ts:866,944,2170`).

Permission checks run in layers. `checkPermission` first evaluates file-policy guards, then enforces special cases such as `TrustWorkspace` requiring an explicit ask, and then checks modes, rules, org policies, destructive-command guards, cross-agent guards, and tool-specific policies (`src/permissions/checker.ts:108-120`). The permission mode type has `standard`, `acceptEdits`, `unrestricted`, and `strict`; the **source default is `unrestricted`** (`src/permissions/mode.ts:1-7`). In `unrestricted` mode, the mode layer returns allow, but the earlier guards and rules still apply. This default is a major difference from Rill's existing permission posture and is not something Rill should adopt without an owner decision.

Workspace trust protects project-supplied hooks and permissions. `loadPermissions` skips project and local sources when the working directory is not trusted (`src/permissions/loader.ts:76,245`). `TrustWorkspace` always requires human approval, and the saved trust list is written to user settings as `trustedWorkspaces` (`src/permissions/workspace-trust.ts:14-16,84-108`). The README adds that trusting a git root covers its checkout and that `--yolo` still requires approval for `TrustWorkspace`. This is a direct source anchor for the general pattern: **project-local automation is inert until the user grants trust to that workspace.**

Approval execution is shared by cloud and local turns. `executeApprovalBatch` runs tool decisions, groups parallel-safe read tools, serializes global-lock tools, and records partial results when aborted (`src/agent/approval-execution.ts:337-616`). A pending approval stays inside the same active turn lease (`src/websocket/listener/AGENTS.md:57-61`). The local backend also has sandbox support for subagents and workspaces; the sandbox module supports profiles `none`, `read-only`, `memory-write`, and `cross-agent` (`src/agent/subagents/sandbox.ts:72-145`). Platform mechanisms include macOS Seatbelt and Linux bubblewrap, with availability checks in `src/sandbox/`. This note did not test either sandbox implementation.

### 4.4 Tasks, subagents, handoff, and shared sessions

There are two task mechanisms, and they have different durability:

- The `TaskCreate`/`TaskGet`/`TaskList`/`TaskUpdate` list is an **in-memory `Map`** with statuses `pending`, `in_progress`, `completed`, and `deleted` (`src/tools/impl/tasks/store.ts:1-75`). It is not persisted across a process restart. It is useful for a current run's planning state, but it is not a durable task store.
- A background subagent task is launched by `spawnBackgroundSubagentTask` (`src/tools/impl/task.ts:180`). It registers a task, writes output/event logs, and sends a completion notification back to the parent conversation when the subagent finishes. The notification is queued as user-facing conversation input (`src/queue/turn-queue-runtime.ts:10-16,77-86`). The task record is still process-local, while the subagent's own conversation may be persisted by the backend.

Subagent configuration comes from `~/.letta/agents` and project `.letta/agents` Markdown files with frontmatter, or from builtin definitions (`src/agent/subagents/index.ts:74-93`; `src/agent/subagents/builtin/*.md`). Builtins include `fork` (inherits the parent conversation and tools), `general-purpose` (full coding tools), `recall` (read-only, forked history), `init` (memory initialization), `memory` (memory repair), and `reflection` (background memory and skill maintenance) (`src/agent/subagents/builtin/fork.md`, `general-purpose.md`, `recall.md`, `init.md`, `memory.md`, `reflection.md`). The manager spawns a child CLI rather than importing an in-process agent loop. `buildSubagentArgs` adds `--new-agent`, `--system <type>`, tags, model, `--output-format stream-json`, and `--permission-mode unrestricted`; `spawnSubagent` handles the child lifecycle (`src/agent/subagents/manager.ts:116-195,390-450,984`). Child processes are started in a separate process group where the platform supports it, with a broker for MCP subprocesses and an abort path that escalates from graceful termination to force-kill (`src/agent/subagents/subagent-process.ts:113-180`).

`Agent` starts Letta or external subagents; `Handoff` starts or transfers to supported external coding harnesses or a remote computer. External coding-agent types include `antigravity`, `claude-code`, `codex`, `opencode`, and `cursor` (`src/tools/impl/external-coding-agent.ts:70-78`). `SendAgentMessage` sends steering messages to a running agent, and `TaskStop` stops a task. The supported task harnesses are defined in `TASK_HARNESSES` (`src/tools/impl/task-agent-selection.ts:10-50`). `fork` uses backend conversation forking so the child inherits the parent's history (`src/agent/subagents/manager.ts:390-450`). Cloud-mode subagent persistence uses the `/v1/subagents` API path (`src/tools/impl/subagent-persistence.ts`; `src/backend/api/subagents.ts:72,168`); local mode runs the child with local backend arguments. The exact semantics of forked sessions and cloud subagent persistence were read, not executed.

### 4.5 Time, queues, reminders, hooks, and extensions

- **Queue steering.** The listener queue does not start a second turn while one is active. It holds new user messages, task notifications, and cron prompts and merges them into the next model request (`src/websocket/listener/queue.ts:190-230`; `src/queue/turn-queue-runtime.ts:3-18,58-92`). Items can opt out of coalescing with `noCoalesce` (`src/websocket/listener/queue.ts:325-346`). This explains why Letta can accept input during a long tool run without corrupting the active turn.
- **Cron and wake.** Local cron tasks are stored in `crons.json` with a file lock and scheduler lease. The scheduler ticks every 60 seconds, claims a lease for its scope, and handles per-occurrence claims and recovery (`src/cron/scheduler.ts:82-90`; `src/cron/cron-fire.ts:85-120,262-310`). A local scheduler only runs while a session/listener owns the scope; cloud schedules have their own API. The `Wake` tool creates one-shot or recurring prompts with a minimum interval of 60 seconds, a maximum of 20 active wakes, and a recurring minimum of one hour (`src/tools/impl/wake.ts:69-70,132-136,421`). These are source limits, not tested load limits.
- **Reminders.** Shared reminder state tracks whether a reminder is delivered, pending, or lost (`src/reminders/state.ts:21-84`). Reminder text is wrapped in `<system-reminder>` tags and injected as user-role conversation content rather than as a system message; for example, `turn-setup.ts:176-185` adds an interruption recovery alert with `role: "user"`. The `src/websocket/listener/AGENTS.md` file states the same rule for reminders. This is a useful design point because it keeps reminders visible in the transcript and avoids silently changing the system prompt.
- **Hooks.** Hook events include `PreToolUse`, `PostToolUse`, `PostToolUseFailure`, `PermissionRequest`, `UserPromptSubmit`, `Notification`, `Stop`, `SubagentStop`, `PreCompact`, `SessionStart`, and `SessionEnd` (`src/hooks/types.ts:1-25`). Hooks can be command hooks or prompt hooks; prompt hooks use a separate model call (`src/hooks/types.ts:14-51`).
- **Mods and extensions.** Mods are TypeScript files loaded from `~/.letta/mods` or legacy `~/.letta/extensions` (`src/mods/AGENTS.md:20-45`). A mod can register tools, commands, providers, permissions, event handlers, UI panels, and status-line pieces through capabilities. The kill switches are `--no-extensions` and `LETTA_DISABLE_EXTENSIONS=1` (`src/mods/AGENTS.md:27-32`). `loadLocalMods` is in `src/mods/mod-engine.ts:1373`, and the learning harness can generate, evaluate, and promote candidate mods (`src/mods/learning-harness.ts:12-160`). Executing user code and allowing the agent to modify its own mods is powerful but is also a large trust and review boundary.

### 4.6 MCP, channels, app server, and client surfaces

Letta Code uses the official TypeScript MCP SDK, not a Pi MCP package. `connectMcpServer` creates a `Client`, selects stdio, SSE, or streamable HTTP transport, handles an OAuth authorization-code retry after `UnauthorizedError`, lists tools, and returns a `callTool` adapter (`src/mcp-client.ts:100-175,244-260`). The manifest pins `@modelcontextprotocol/sdk` `1.32.2` and `@modelcontextprotocol/client` `2.4.0` (`package.json:137-140`). Per-agent MCP servers can be configured locally or through the unified MCP API (`src/backend/api/unified-mcp.ts:4-42`). There is also an MCP subprocess broker (`src/backend/api/mcp-subprocess-broker.ts:190`) for sharing MCP connections with subagent child processes.

Channels are a plugin boundary. First-party Telegram, Slack, and Discord adapters are bundled; custom channel plugins load from `~/.letta/channels/<channel-id>/` as headless modules, participate in pairing and routing, and can be installed through CLI commands (`src/channels/README.md:1-18,157-160`). A channel is an input/output surface for the same listener and conversation machinery, not another agent loop.

The app server exposes both a WebSocket protocol and an OpenAI-compatible HTTP surface. `startAppServer` refuses an unauthenticated non-loopback listener unless token or signed-bearer auth is configured (`src/websocket/app-server.ts:147-165`). The HTTP compatibility layer serves `/v1/models`, `/v1/chat/completions`, and `/v1/responses`; the model field resolves to a Letta agent, and request handling includes idempotency keys (`src/websocket/app-server-openai.ts:13-59,136-150`). The package exports a browser-safe app-server client, protocol types, memory-confinement and memory-constraints modules, MCP client/OAuth helpers, agent presets, schedules, Telegram channel support, and image resizing (`package.json` `exports`). These exports are available for integration, but no API stability promise was tested.

### 4.7 Recovery, ownership, and the listener state machine

The listener documents its own invariants in `src/websocket/listener/AGENTS.md`. The important rules are:

- `TurnLifecycle` is the only owner of active-turn state; other flags are read-only projections (`AGENTS.md:8-22`).
- Each active turn has a `TurnLease`. Code must check `isCurrent(lease)` after waits before changing state or emitting events; a stale lease must emit nothing (`AGENTS.md:29-45`).
- Only the turn owner finalizes the lease through `finishListenerTurn`; approval branches return a discriminated result (`continue`, `interrupted`, `terminal`, or `error`) rather than a boolean (`AGENTS.md:47-61`).
- `requires_approval` is a continuation boundary and keeps the same lease (`AGENTS.md:57-61`).
- On restart, `scheduleRecordedTurnRecovery` calls `recoverRecordedTurns` (`src/websocket/listener/recover-recorded-turn.ts:31,71`). It reads recorded interrupted turns, checks prepared/completed terminal revisions, and recovers with scoped backoff; if recovery is refused repeatedly after five attempts, it stops retrying that scope (`recover-recorded-turn.ts:101-135`). `canRecoverConversation` checks recovery eligibility and ownership (`src/websocket/listener/recovery-ownership.ts:433`).

Local recovery also settles dangling tool calls by appending an error result and rolling back an unpersisted assistant tail (`src/backend/local/local-store.ts:1469-1515`). The source shows the intended behavior for crash or connection loss; no crash test was run for this note.

## 5. Architecture and runtime sequence diagrams

### 5.1 Architecture

```mermaid
flowchart TB
    subgraph Surfaces["Surfaces"]
        CLI["CLI / TUI<br/>src/cli"]
        HEADLESS["Headless CLI<br/>stream-json"]
        CHANNELS["Channels<br/>Telegram / Slack / Discord"]
        APP["App server<br/>WebSocket + OpenAI-compatible HTTP"]
        LISTENER["Conversation listener<br/>queue, turns, approvals, recovery"]
    end

    subgraph Backend["Backend boundary"]
        APIBACKEND["APIBackend<br/>Letta server API"]
        LOCALBACKEND["LocalBackend / HeadlessBackend<br/>local agent loop"]
        CLOUD["Letta Cloud or configured<br/>Letta API server"]
    end

    subgraph Local["Local execution and state"]
        STORE["LocalStore<br/>JSONL transcript + conversations"]
        PROMPT["System prompt compiler<br/>committed MemFS + skills"]
        EXECUTOR["ProviderTurnExecutor<br/>PiStreamAdapter"]
        PIRUNTIME["LocalPiModelsRuntime<br/>Pi AI providers and streams"]
        TOOLS["Tool manager + approval execution<br/>permissions, hooks, sandbox"]
        SUBAGENTS["Subagent manager<br/>child letta CLI processes"]
        MEMORY["MemFS git repository<br/>memory + skills + worktrees"]
        SCHED["Cron scheduler + Wake<br/>crontab file, locks, occurrences"]
        RECOVERY["Recorded turn recovery<br/>leases, ownership, settlement"]
    end

    subgraph Models["Model providers"]
        PIAI["@earendil-works/pi-ai<br/>provider APIs, auth, context, cost"]
        PROVIDERS["OpenAI / Anthropic / Google / Bedrock<br/>Ollama / LM Studio / llama.cpp / compatible"]
    end

    CLI --> LISTENER
    HEADLESS --> LISTENER
    CHANNELS --> LISTENER
    APP --> LISTENER
    LISTENER --> APIBACKEND
    APIBACKEND --> CLOUD
    LISTENER --> LOCALBACKEND
    LOCALBACKEND --> STORE
    LOCALBACKEND --> PROMPT
    PROMPT --> MEMORY
    LOCALBACKEND --> EXECUTOR
    EXECUTOR --> PIRUNTIME
    PIRUNTIME --> PIAI
    PIAI --> PROVIDERS
    LISTENER --> TOOLS
    TOOLS --> LOCALBACKEND
    LISTENER --> SUBAGENTS
    SUBAGENTS --> LOCALBACKEND
    SUBAGENTS --> TOOLS
    MEMORY --> PROMPT
    SCHED --> LISTENER
    RECOVERY --> LISTENER
    RECOVERY --> STORE
```

### 5.2 Runtime sequence for a local turn with a tool call

```mermaid
sequenceDiagram
    autonumber
    participant User as User or channel
    participant Listener as Listener / queue
    participant Headless as HeadlessBackend / LocalBackend
    participant Store as LocalStore
    participant Compiler as Prompt compiler + MemFS
    participant Executor as ProviderTurnExecutor + PiStreamAdapter
    participant Pi as Pi AI / model provider
    participant Tools as Approval + tool execution

    User->>Listener: user message or task notification
    Listener->>Listener: enqueue and coalesce into next turn
    Listener->>Headless: start local conversation turn
    Headless->>Store: appendTurnInput user message
    Headless->>Compiler: resolve system prompt for turn
    Compiler->>Store: read committed MemFS revision
    Compiler-->>Headless: compiled system prompt + skills
    Headless->>Executor: execute with history, system prompt, tools
    Executor->>Pi: Context + tools via Pi AI streamSimple
    Pi-->>Executor: text / reasoning / toolcall events
    Executor-->>Headless: assistant_message, reasoning_message, approval_request_message, stop_reason=requires_approval
    Headless->>Store: append chunks and pending assistant message
    Headless-->>Listener: approval request stream
    Listener->>Tools: check permissions and execute tool calls
    Tools-->>Listener: tool results or approval request
    Listener->>Store: append approval result
    Listener->>Headless: continue same turn with tool results
    Headless->>Executor: next provider request
    Executor->>Pi: context including tool results
    Pi-->>Executor: final text or another tool call
    Executor-->>Headless: assistant_message + stop_reason=end_turn
    Headless->>Store: persist final message
    Headless-->>Listener: reply stream complete
    Listener-->>User: streamed reply
    opt configured
        Listener->>Headless: post-turn memory sync and reflection trigger
    end
```

The local sequence is implemented by `HeadlessBackend.executeConversationTurn` (`src/backend/dev/fake-headless-backend.ts:517-657`), `LocalBackend.resolveSystemPromptForTurn` (`src/backend/local/local-backend.ts:420-455`), `PiStreamAdapter.providerContext` (`src/backend/dev/pi-stream-adapter.ts:139-153`), `createProviderLettaStream` (`src/backend/dev/provider-turn-executor.ts:379-504`), and `handleApprovalStop` (`src/websocket/listener/turn-approval.ts:120`). The cloud sequence has the same tool-approval boundary, but the model and agent loop are on the Letta server instead of in `LocalBackend`.

## 6. Reusable packages and public APIs

| Package or surface | Version in manifest | What Letta Code uses it for | Reuse assessment for Rill |
|:--|:--|:--|:--|
| `@earendil-works/pi-ai` | `^1.12.0` | Provider registry, protocol stream implementations, OAuth/API-key lookup, context normalization and estimation, overflow detection, token clamping, and cost calculation | The strongest reusable package in this study. Rill can use the same provider boundary without adopting Letta Code's backend or memory model. The local adapter shows how to keep the provider library behind a narrow `ProviderStreamAdapter`. |
| `@letta-ai/letta-client` | `^1.10.2` | Client for the Letta server API: agents, conversations, message enqueue, runtime status, MCP, schedules, and subagent persistence | Reusable only when Rill talks to a Letta-compatible server. It is the cloud integration boundary, not a local agent runtime. |
| `@letta-ai/letta-agent-sdk` | `0.8.91` | Manifest dependency used in the workflow test (`src/tools/impl/workflow.test.ts:13`); the main production path uses the Letta client and the local backend | Not a replacement for Rill's own loop; do not depend on it without a separate design decision. |
| `@modelcontextprotocol/sdk` and `@modelcontextprotocol/client` | `1.32.2` / `2.4.0` | MCP client transports (stdio, SSE, streamable HTTP), tool listing, tool calls, and OAuth retry | A practical reference for MCP client handling. Letta Code's `connectMcpServer` is a compact example of transport selection and OAuth retry. |
| `cron-parser` | `^5.6.1` | Parsing recurring schedules alongside Letta's occurrence, lease, and run-log code | The cron semantics and occurrence/lease design are more valuable than the parser wrapper. |
| Public subpath exports | — | `.` CLI, `./app-server-client`, `./app-server-protocol`, `./protocol`, `./mcp-client`, `./mcp-oauth`, `./memory-constraints`, `./memory-confinement`, `./agent-presets`, `./schedules`, `./channels/telegram`, `./image-resize` | Some are browser-safe clients or small utilities, but they are tied to Letta Code's protocol and release cadence. Treat them as an API to study, not a stable library contract. |

The package manifest is at `package.json:1-160`; the public export map is in the same file. No license compatibility audit was performed for the transitive dependencies in this note. The Apache-2.0 license of Letta Code itself is stated at `package.json:129`.

## 7. Value to Rill and Phase 3 lessons

Letta Code should be treated as a source of design evidence, not as a framework to adopt. Its value is that it shows one complete, working-shaped answer to problems on Rill's roadmap: durable task coordination, long-running work, memory maintenance, and context recovery. The following lessons can be tested in small Rill changes without importing the codebase.

1. **Keep model/protocol adaptation separate from execution and memory.** Letta Code's local path puts Pi AI behind `LocalPiModelsRuntime` and `PiStreamAdapter`. The turn executor, local store, prompt compiler, tool manager, and recovery logic do not depend on Pi AI's internal agent concepts. Rill already uses Pi packages; this is evidence that a thin provider adapter plus a Letta-style message protocol is a viable boundary. It also avoids making model-provider changes rewrite the session store.

2. **Make context versioned and explicit.** The local backend compiles the system prompt from committed Memory Filesystem files, records a memory revision and a raw prompt hash, and issues a mid-conversation update when committed memory changes (`src/backend/local/local-backend.ts:824-870`; `src/backend/local/system-prompt-compilation.ts:470-502`). Rill can borrow the idea of tracking which memory snapshot produced a prompt and telling the model when the snapshot changed, without adopting git-backed memory.

3. **Treat tool approval as a continuation boundary.** A `requires_approval` stop is not a terminal response. The same turn lease continues after tool results are appended. This gives a single place for cancellation, timeout, recovery, and duplicate-approval protection. Rill's [saved tasks](../../architecture.md#saved-tasks) keep the two apart: each tool call has its own record, and an attempt gets its outcome only after the turn has ended and the check has run.

4. **Settle interrupted tool calls explicitly.** `settleInterruptedToolCallsForConversation` rolls back an unpersisted assistant tail and writes an error result for every tool call without a result (`src/backend/local/local-store.ts:1469-1515`). This avoids a restart producing a transcript with an unanswered tool call. For Rill, the lesson is to persist an explicit interrupted outcome, not to rely on the next request to infer that a tool never ran.

5. **Record ownership and make recovery idempotent.** The listener uses one `TurnLifecycle` owner, per-turn leases, lease checks after waits, scoped recovery with backoff, and refusal limits (`src/websocket/listener/AGENTS.md:8-61`; `src/websocket/listener/recover-recorded-turn.ts:31-135`). For a future durable Rill task worker, changing state without checking ownership after an await is the exact failure mode these rules are written to stop.

6. **Separate current-run task state from durable schedules.** Letta's `TaskCreate` store is an in-memory map (`src/tools/impl/tasks/store.ts:17-75`), while cron occurrences are logged, claimed, recovered, and locked (`src/cron/cron-fire.ts:85-120,262-310`). A useful Rill design keeps these as separate stores with separate durability promises. The Letta task list is not a model for Phase 3 durable tasks; the cron occurrence and recovery code is closer to what a long-running task worker needs.

7. **Run background maintenance in an isolated workspace, then integrate.** Reflection writes to a separate git worktree and an integration step merges it into the live memory branch (`src/agent/memory-worktree.ts:107-192`; `src/cli/helpers/reflection-integration.ts:68-136`). This prevents a background memory rewrite from racing the active conversation. Rill can apply the general pattern of an isolated scratch workspace and a controlled merge, even if its stores are not git repositories.

8. **Keep automation behind workspace trust.** Letta Code does not load project hooks or permissions until the user trusts the workspace (`src/permissions/loader.ts:76,245`; `src/permissions/workspace-trust.ts:14-16`). This is directly relevant to any Rill project instructions, hooks, or local automation loaded from a repository.

Things Rill should **not** conclude from this note:

- Do not adopt Letta Code as Rill's agent runtime without a new owner decision. Its cloud backend, Memory Filesystem, prompt collection, subagent process model, and extension system are a coherent product; replacing Rill's existing loop with them would be a stack and product change.
- Do not copy its default `unrestricted` permission mode. Rill's current permission work is more conservative, and Letta's default applies even though guards and workspace trust still exist.
- Do not treat the in-memory task store as a Phase 3 task store. It does not survive a restart.
- Do not copy the bundled prompt's identity wording. It is a product expression of Letta's "stateful agent" thesis, not a neutral instruction template.

## 8. Unsuitable implementations and reasons

These are the parts that are specifically unsuitable for direct reuse or copying into Rill:

- **Default permission mode is `unrestricted`.** The mode definition is explicit at `src/permissions/mode.ts:7`; although workspace trust, org policies, file guards, and destructive-command guards still run, the default is far broader than Rill's stated approach. Copying it would silently weaken any Rill workspace boundary.
- **Workspace trust is tied to Letta's settings shape and approval UI.** `TrustWorkspace` requires human approval and persists to `trustedWorkspaces` in user settings (`src/permissions/workspace-trust.ts:14-16,84-108`). The concept is useful; the specific settings file, git-root rule, and UI flow are not a drop-in Rill feature.
- **The local backend is explicitly experimental and has a migration surface.** Selection uses `LETTA_LOCAL_BACKEND_EXPERIMENTAL` (`src/backend/local/paths.ts:10-20`), and transcript schema changes require explicit migration with backups (`src/backend/local/local-transcript.ts:6-62`). Rill should not treat this as a stable internal API.
- **The cloud path is coupled to Letta's server API.** Enqueue receipts, run status, conversation IDs, unified MCP, schedule APIs, and subagent persistence all assume Letta server endpoints (`src/backend/api/conversation-enqueue.ts:86-160`; `src/backend/api/agents.ts:45-56`; `src/backend/api/unified-mcp.ts:4-42`). Reusing it means accepting that server contract.
- **The task list is in-memory only.** `src/tools/impl/tasks/store.ts:17-75` is a `Map` in one process. It cannot satisfy Rill's Phase 3 requirement for persistent tasks, crash recovery, or coordination across workers.
- **Subagents are separate CLI processes with broad defaults.** `buildSubagentArgs` passes `--new-agent`, `--output-format stream-json`, and `--permission-mode unrestricted` (`src/agent/subagents/manager.ts:153-185`). A child agent may use an inherited conversation or a new one, and it can run with unrestricted permissions even when the parent is interactive. Rill would need a narrower process model and explicit resource budgets before copying this.
- **Extensions execute user-authored code and the harness can learn and promote new ones.** Mods load arbitrary TypeScript from `~/.letta/mods`, and `learning-harness.ts` can generate, evaluate, and promote candidate mods (`src/mods/AGENTS.md:20-45`; `src/mods/learning-harness.ts:12-160`). This is a high-trust self-modification mechanism, not a small utility feature.
- **Background reflection and memory rewriting are product-specific.** Reflection depends on git worktrees, MemFS layout, memory constraints, and an integration conversation (`src/agent/memory-worktree.ts:107-192`; `src/cli/helpers/reflection-integration.ts:68-136`). The general isolation idea is useful; the implementation assumes a large memory subsystem.
- **Prompt text is strongly opinionated.** `src/agent/prompts/letta_local_memfs.md:1-40` defines the agent's identity in terms of accumulated experience and self-editing context. This conflicts with Rill's plain-language and owner-controlled product choices and should not be transplanted.
- **The codebase has a large compatibility and migration burden.** The static tree has about 2,146 TypeScript source files, 561 test files, and 4,717 commits; the local backend contains transcript migration, compaction fallbacks, recovery, and provider compatibility layers. Reimplementing or vendoring this whole stack would be far larger than a Rill Phase 3 task feature needs.
- **No test or runtime claim in this note is a stability guarantee.** The checkout includes tests and a `scripts/check.js` suite with multiple checks, but this note did not run them. Static evidence can identify mechanisms and risks, not prove their current runtime behavior on every platform.

Engineering observations worth recording: Letta Code has extensive module-level documentation and ownership rules (for example `src/websocket/listener/AGENTS.md` and `src/mods/AGENTS.md`), a large test tree, explicit protocol types, and a Pi release watcher. Those are signs of deliberate maintenance. They do not remove the risks above: the project is cloud-first, complex, fast-moving, and contains mechanisms such as unrestricted subagent permissions and self-modifying extensions that would need separate owner review before Rill adopted any part of them.

## 9. Official material, source map, and research limits

### Official material

- [Letta Code repository](https://github.com/letta-ai/letta-code)
- [Letta Code README](https://github.com/letta-ai/letta-code/blob/848d10a22efb17e52b270106920a8920bb6bca11/README.md)
- [Letta documentation for Letta Code](https://docs.letta.com/letta-code)
- Package metadata: `@letta-ai/letta-code` `0.34.126`, Apache-2.0, Node engines `^22.23.4 || ^24.22.1 || ^26.15.1`, package manager `bun@1.3.14` (`package.json:1-16,129-134`).

### Fixed-commit source map

All links below point to the studied commit `848d10a22efb17e52b270106920a8920bb6bca11`.

| Topic | Source reference | What it shows |
|:--|:--|:--|
| Pi dependency | [`package.json:139`](https://github.com/letta-ai/letta-code/blob/848d10a22efb17e52b270106920a8920bb6bca11/package.json#L139) | `@earendil-works/pi-ai` `^1.12.0` is the only Pi package in the manifest. |
| Backend selection | [`src/backend/backend-mode.ts:3-10`](https://github.com/letta-ai/letta-code/blob/848d10a22efb17e52b270106920a8920bb6bca11/src/backend/backend-mode.ts#L3-L10) | `api` and `local` modes; default is API unless local mode is configured. |
| Local backend class | [`src/backend/local/local-backend.ts:144-200`](https://github.com/letta-ai/letta-code/blob/848d10a22efb17e52b270106920a8920bb6bca11/src/backend/local/local-backend.ts#L144-L200) | `LocalBackend extends HeadlessBackend`, constructs `LocalPiModelsRuntime`, `LocalStore`, and the local executor. |
| Shared turn execution | [`src/backend/dev/fake-headless-backend.ts:202,517-657`](https://github.com/letta-ai/letta-code/blob/848d10a22efb17e52b270106920a8920bb6bca11/src/backend/dev/fake-headless-backend.ts#L202) | `HeadlessBackend` and `executeConversationTurn`. |
| Prompt resolution | [`src/backend/local/local-backend.ts:420-455,824-905`](https://github.com/letta-ai/letta-code/blob/848d10a22efb17e52b270106920a8920bb6bca11/src/backend/local/local-backend.ts#L420-L455) | Per-turn prompt resolution, hash/revision reuse, prompt compilation. |
| Pi AI context adapter | [`src/backend/dev/pi-stream-adapter.ts:139-181,288-309`](https://github.com/letta-ai/letta-code/blob/848d10a22efb17e52b270106920a8920bb6bca11/src/backend/dev/pi-stream-adapter.ts#L139-L181) | Converts Letta messages/tools to Pi `Context`, estimates pressure, calls `LocalPiModelsRuntime.streamSimple`. |
| Pi AI model runtime | [`src/backend/dev/pi-models-runtime.ts:195-258`](https://github.com/letta-ai/letta-code/blob/848d10a22efb17e52b270106920a8920bb6bca11/src/backend/dev/pi-models-runtime.ts#L195-L258) | `createModels`, `builtinProviders`, local provider overrides. |
| Pi events to Letta chunks | [`src/backend/dev/provider-turn-executor.ts:379-504`](https://github.com/letta-ai/letta-code/blob/848d10a22efb17e52b270106920a8920bb6bca11/src/backend/dev/provider-turn-executor.ts#L379-L504) | `assistant_message`, `reasoning_message`, `approval_request_message`, `requires_approval`, usage, and stop reasons. |
| Local store | [`src/backend/local/local-store.ts:160,848-955,1469-1515`](https://github.com/letta-ai/letta-code/blob/848d10a22efb17e52b270106920a8920bb6bca11/src/backend/local/local-store.ts#L160) / [`local-store.ts:1469-1515`](https://github.com/letta-ai/letta-code/blob/848d10a22efb17e52b270106920a8920bb6bca11/src/backend/local/local-store.ts#L1469-L1515) | Resident tail limit, input/stream persistence, interrupted tool settlement. |
| Transcript format | [`src/backend/local/local-transcript.ts:17-21,36-62`](https://github.com/letta-ai/letta-code/blob/848d10a22efb17e52b270106920a8920bb6bca11/src/backend/local/local-transcript.ts#L17-L21) | `pi-session-entry-jsonl`, schema version, migration requirement. |
| Compaction | [`src/backend/local/compaction.ts:8,49-50,340,446-447`](https://github.com/letta-ai/letta-code/blob/848d10a22efb17e52b270106920a8920bb6bca11/src/backend/local/compaction.ts#L8) | Pi AI overflow helpers and default sliding-window compaction. |
| Prompt compiler | [`src/backend/local/system-prompt-compilation.ts:103,175-380,415-435,470-502`](https://github.com/letta-ai/letta-code/blob/848d10a22efb17e52b270106920a8920bb6bca11/src/backend/local/system-prompt-compilation.ts#L103) | Committed memory files, projections, injection, hash/revision. |
| Memory limits | [`src/memory-constraints.ts:308-315`](https://github.com/letta-ai/letta-code/blob/848d10a22efb17e52b270106920a8920bb6bca11/src/memory-constraints.ts#L308-L315) | Default depth and character limits. |
| Memory commit | [`src/agent/memory-git.ts:1022-1072`](https://github.com/letta-ai/letta-code/blob/848d10a22efb17e52b270106920a8920bb6bca11/src/agent/memory-git.ts#L1022-L1072) | Serialized memory commit and sync modes. |
| Reflection trigger | [`src/cli/helpers/post-turn-reflection.ts:44-70`](https://github.com/letta-ai/letta-code/blob/848d10a22efb17e52b270106920a8920bb6bca11/src/cli/helpers/post-turn-reflection.ts#L44-L70) | `off`, `compaction-event`, `step-count`. |
| Reflection worktree | [`src/agent/memory-worktree.ts:107-192`](https://github.com/letta-ai/letta-code/blob/848d10a22efb17e52b270106920a8920bb6bca11/src/agent/memory-worktree.ts#L107-L192) | Isolated memory worktree scope. |
| Subagent configs | [`src/agent/subagents/index.ts:74-93`](https://github.com/letta-ai/letta-code/blob/848d10a22efb17e52b270106920a8920bb6bca11/src/agent/subagents/index.ts#L74-L93) | `.letta/agents` and builtin subagent schema. |
| Subagent launch | [`src/agent/subagents/manager.ts:116-195`](https://github.com/letta-ai/letta-code/blob/848d10a22efb17e52b270106920a8920bb6bca11/src/agent/subagents/manager.ts#L116-L195) | Child CLI arguments including `--new-agent`, stream JSON, and permission mode. |
| Task store | [`src/tools/impl/tasks/store.ts:17-75`](https://github.com/letta-ai/letta-code/blob/848d10a22efb17e52b270106920a8920bb6bca11/src/tools/impl/tasks/store.ts#L17-L75) | In-memory task map and statuses. |
| Background subagent task | [`src/tools/impl/task.ts:180`](https://github.com/letta-ai/letta-code/blob/848d10a22efb17e52b270106920a8920bb6bca11/src/tools/impl/task.ts#L180) | `spawnBackgroundSubagentTask`. |
| Tool permission and execution | [`src/permissions/checker.ts:108-120`](https://github.com/letta-ai/letta-code/blob/848d10a22efb17e52b270106920a8920bb6bca11/src/permissions/checker.ts#L108-L120); [`src/tools/manager.ts:866,2170`](https://github.com/letta-ai/letta-code/blob/848d10a22efb17e52b270106920a8920bb6bca11/src/tools/manager.ts#L866) | Guard order and tool execution. |
| Default permission mode | [`src/permissions/mode.ts:1-16,72-85`](https://github.com/letta-ai/letta-code/blob/848d10a22efb17e52b270106920a8920bb6bca11/src/permissions/mode.ts#L1-L16) | `DEFAULT_PERMISSION_MODE = "unrestricted"` and mode allowance. |
| Workspace trust | [`src/permissions/loader.ts:76,245`](https://github.com/letta-ai/letta-code/blob/848d10a22efb17e52b270106920a8920bb6bca11/src/permissions/loader.ts#L76); [`workspace-trust.ts:14-16,84-108`](https://github.com/letta-ai/letta-code/blob/848d10a22efb17e52b270106920a8920bb6bca11/src/permissions/workspace-trust.ts#L14-L16) | Project sources skipped until trusted; persisted trust list. |
| Approval execution | [`src/agent/approval-execution.ts:101-139,337-400`](https://github.com/letta-ai/letta-code/blob/848d10a22efb17e52b270106920a8920bb6bca11/src/agent/approval-execution.ts#L101-L139) | Parallel-safe tools, global lock tools, `executeApprovalBatch`. |
| Listener rules | [`src/websocket/listener/AGENTS.md:1-70`](https://github.com/letta-ai/letta-code/blob/848d10a22efb17e52b270106920a8920bb6bca11/src/websocket/listener/AGENTS.md#L1-L70) | `TurnLifecycle` owner, lease rule, terminal rule, approval continuation. |
| Recovery | [`src/websocket/listener/recover-recorded-turn.ts:31-135`](https://github.com/letta-ai/letta-code/blob/848d10a22efb17e52b270106920a8920bb6bca11/src/websocket/listener/recover-recorded-turn.ts#L31-L135) | Recovery scheduling, scoped retries, recorded-turn recovery. |
| Queue steering | [`src/websocket/listener/queue.ts:190-230`](https://github.com/letta-ai/letta-code/blob/848d10a22efb17e52b270106920a8920bb6bca11/src/websocket/listener/queue.ts#L190-L230); [`turn-queue-runtime.ts:3-18,58-92`](https://github.com/letta-ai/letta-code/blob/848d10a22efb17e52b270106920a8920bb6bca11/src/queue/turn-queue-runtime.ts#L3-L18) | Queue item kinds and coalesced user-role input. |
| Cron | [`src/cron/scheduler.ts:82-90`](https://github.com/letta-ai/letta-code/blob/848d10a22efb17e52b270106920a8920bb6bca11/src/cron/scheduler.ts#L82-L90); [`cron-fire.ts:85-120,262-310`](https://github.com/letta-ai/letta-code/blob/848d10a22efb17e52b270106920a8920bb6bca11/src/cron/cron-fire.ts#L85-L120) | 60-second tick, lease, occurrence claim and recovery. |
| Wake | [`src/tools/impl/wake.ts:69-70,132-136,421`](https://github.com/letta-ai/letta-code/blob/848d10a22efb17e52b270106920a8920bb6bca11/src/tools/impl/wake.ts#L69-L70) | Active wake cap and minimum intervals. |
| Hooks | [`src/hooks/types.ts:1-25`](https://github.com/letta-ai/letta-code/blob/848d10a22efb17e52b270106920a8920bb6bca11/src/hooks/types.ts#L1-L25) | Hook event list. |
| Mods | [`src/mods/AGENTS.md:20-45`](https://github.com/letta-ai/letta-code/blob/848d10a22efb17e52b270106920a8920bb6bca11/src/mods/AGENTS.md#L20-L45) | Mod locations, capabilities, and kill switches. |
| MCP | [`src/mcp-client.ts:100-175`](https://github.com/letta-ai/letta-code/blob/848d10a22efb17e52b270106920a8920bb6bca11/src/mcp-client.ts#L100-L175) | SDK client, transport, OAuth retry, tool list/call. |
| Channels | [`src/channels/README.md:1-18`](https://github.com/letta-ai/letta-code/blob/848d10a22efb17e52b270106920a8920bb6bca11/src/channels/README.md#L1-L18) | Bundled and custom channel plugin model. |
| App server | [`src/websocket/app-server.ts:147-165`](https://github.com/letta-ai/letta-code/blob/848d10a22efb17e52b270106920a8920bb6bca11/src/websocket/app-server.ts#L147-L165); [`app-server-openai.ts:44-59`](https://github.com/letta-ai/letta-code/blob/848d10a22efb17e52b270106920a8920bb6bca11/src/websocket/app-server-openai.ts#L44-L59) | Auth check and OpenAI-compatible paths. |
| Pi release watch | [`.github/workflows/pi-ai-agent-watch.yml`](https://github.com/letta-ai/letta-code/blob/848d10a22efb17e52b270106920a8920bb6bca11/.github/workflows/pi-ai-agent-watch.yml) | Scheduled Pi AI release detection workflow. |

### Research limits and unverified items

- No tests, type checks, lints, builds, or model calls were run. Behavior such as compaction quality, sandbox enforcement, provider retry behavior, OAuth login, Windows behavior, and actual crash recovery remains unverified at runtime.
- The exact wording and behavior of the cloud server behind `@letta-ai/letta-client` were not inspected; this note only describes the client calls visible in this repository.
- `@letta-ai/letta-agent-sdk` appears in the manifest and in a workflow test (`src/tools/impl/workflow.test.ts:13`). No production call path was found in this reading; any stronger claim would need another search.
- No private knowledge base, credentials, or production conversations were read. No performance or cost measurements were taken.
- The source tree was inspected at `848d10a22efb17e52b270106920a8920bb6bca11`; later commits may change line numbers, defaults, or mechanisms.

## Follow-up reading on memory

The [Phase 4 Letta comparison](../long-term-memory/letta-comparison.md) covers the later analysis of MemFS v1 and v2, the archived REST server, the SDK and desktop app, and reflection's scheduling and permissions. The [personal memory design](../long-term-memory/reflection-design.md) records how Midi Rill uses that evidence.
