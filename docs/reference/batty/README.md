# Batty

[Public repository](https://github.com/jeffton/batty). Batty describes itself as a personal assistant and coding agent built around one permanent main conversation. Workspaces are execution directories, async subagents and scheduled runs branch from the main conversation, and their results return to the conversation that started them. A SQLite-backed runtime and a summary tree over the conversation provide persistence and history.

This note comes from reading the local clone at `/root/Code/batty` on 2026-12-28. The clone is clean at `main`, commit `6a77815d3c813217979d35aaa0a461b3ba015519` (`Remove main chat model fallback`, committed 2026-12-25). The package version is `0.1.0` (`batty2`, private) and the repository license is MIT. The investigation was static: no Batty service, test suite, model request, browser, or agent turn was run, and no credentials or production data were read. Paths below are relative to the repository root at that commit. The [source map](#9-official-sources-permanent-links-and-research-limits) links the principal files at the fixed commit.

**Reading the claims.** "Source" means an implemented branch, persisted record, or call relationship in the checked-out code. "Docs" means a statement in the repository's own documentation that was not reproduced at runtime. "Inference" marks an implication that the code supports but that was not exercised. Test file names are evidence that a test exists, not evidence that it was run for this note.

## 1. Project role and studied version

| Part | What it is |
|:--|:--|
| Server | A Fastify HTTP/WebSocket process in `src/server/main.ts`. It acquires one runtime lock, opens the durable runtime, serves the browser application, and exposes typed owner RPC. |
| Client | A Vue PWA under `src/client/` that talks to the owner RPC channel and receives session, tool, auth and usage events. It is a client of the runtime, not a second harness. |
| Durable runtime | Pi Durable owns conversations, submissions, generation tasks, tool tasks, reports and scheduled delivery in `runtime.sqlite`. Batty registers four extension layers: tools, orchestration, memory and resources. |
| Execution scopes | Workspaces are directories under configured roots. Every worker or cron run has its own conversation and a selected workspace directory; the main conversation has its own assistant workspace or fallback directory. |

The main conversation is the only user-facing conversation. A document in `OrchestrationDoc` records the main ID, known workers, active calls, cron jobs and active runs (`src/server/orchestration-state.ts:103-118`). The main conversation's `AgentDoc` keeps its model, thinking level, instructions and extensions; child conversations are separate Pi Durable conversations with copied settings and tool policy, not branches of the main transcript (`src/server/orchestration-workers.ts:180-220`).

The checkout contains 290 `*.test.ts` files under `src/`. The repository is large for a personal runtime: the main server source has separate modules for orchestration, memory, browser, remote pairing, artifacts, sites, provider auth and the web client. The repository history shows two architecture phases. The September 7, 2026 commit `9cfcd3a` is titled `Migrate agent execution to durable Pi AgentHarness` and pins Pi `0.85.1`; the October 4, 2026 commit `5ddbb3c` (`Start Batty2 with single-thread assistant UI and durable dependencies`) and the following `3a98956` establish the current Batty2 durable runtime on Pi `1.0.2`. The current tree has no direct Pi coding-agent `AgentSession` loop; it uses Pi Durable's conversation and generation machinery, plus selected lower-level Pi packages. The current Pi suite is pinned at `1.11.0` (`package.json:21-28`), with an explicit upgrade commit `09c4dab`.

## 2. Relationship to Pi

Batty is a direct consumer of published Pi npm packages, not a fork of Pi. It embeds Pi Durable inside its own process and calls Pi AI for model transports. The exact dependencies are fixed versions rather than ranges (`package.json:21-28`).

| Package | Version | How Batty uses it | Source boundary |
|:--|:--|:--|:--|
| `@earendil-works/pi-durable` | `1.11.0` | Core runtime: `SqliteStorage`, `Harness`, conversations, submissions, documents, tasks, hooks, Extensions, `ToolTask`, `GenerationTask`, `CompactionTask`, `LiveDoc`, `InboxDoc`, `AgentDoc`, `defineTask`, `defineDoc`, `defineDocFamily`, `defineTool`, `defineExtension`, `section`, `hook`, `hookTask`, `memo`, `configure`, `NodeExecutionEnv`, and the codemode tool factory. | `src/server/runtime.ts`, `orchestration*.ts`, `memory*.ts`, `tools.ts` |
| `@earendil-works/chord` | `1.11.0` | `BACKGROUND_CONTEXT` for durable background work, `withCancel`, `withAbortSignal`, `awaitWithContext`, `copyJson`, delta `apply`, and JSON types. | `src/server/runtime.ts:90`, `memory.ts:3-5`, `orchestration*.ts` |
| `@earendil-works/pi-ai` | `1.11.0` | Message and model types, `Models`, `streamSimple`/`completeSimple`, `getSupportedThinkingLevels`, transcript helpers (`normalizeContext`, `getCurrentSystemMessage`), token clamping, retry classification, and `providers/faux` for tests. | `runtime.ts:11-38`, `memory-requests.ts:4-48`, `memory-compression.ts:1-29` |
| `@earendil-works/pi-coding-agent` | `1.11.0` | `ModelRuntime` for model catalog and credentials; `SettingsManager`; `readStoredCredential`; file and shell tool definitions (`createReadToolDefinition`, `createWriteToolDefinition`, `createEditToolDefinition`, `createBashToolDefinition`, `createPowerShellToolDefinition`, `createGrepToolDefinition`, `createFindToolDefinition`); edit/diff helpers; `loadSkills` and `formatSkillsForPrompt`; `getPackageDir`; and the maintenance assistant's `Agent` + `createBashTool`. | `src/server/runtime.ts:7-10`, `src/server/tools.ts:3-11`, `src/server/resources.ts:4`, `src/server/maintenance-chat.ts:1-3` |
| `@earendil-works/pi-agent-core` | `1.11.0` | Mostly type-only imports (`AgentMessage`) in the main runtime. The only runtime `Agent` construction found outside types is the separate maintenance chat (`maintenance-chat.ts:2,55-80`). | `src/server/maintenance-chat.ts`, `pi-state.ts`, `runtime.ts:37` |
| `@earendil-works/pi-codemode` | `1.11.0` | `CodemodeSandbox` for the model's code-mode tool and for the isolated site function worker source. | `src/server/codemode.ts:1-12`, `site-worker-source.ts:4` |
| `@earendil-works/pi-mcp` | `1.11.0` | `mcpNamespace`, `mcpServerSummary`, and `toLlmContent` when constructing MCP tool registrations and results. Transport, OAuth and config loading are taken from Pi coding-agent's packaged internal modules. | `src/server/mcp-service.ts:3-17,54-63` |
| `@earendil-works/pi-schema` | `1.11.0` | Declared in `package.json:28`; no direct import was found in the current `src/` tree. It may be used transitively by another Pi package. | `package.json:28` |

**What Batty writes itself.** The durable orchestration layer is Batty code: worker registration, `batty.delivery`, await groups, cron admission, report and join receipts, completion guards, remote node commands, and the subagent/cron tools. The memory layer (`OptChat` tree, session-tail policy, FTS5 search, recall, rewind and generation repair) is also Batty code. So are the runtime notices that separate harness messages from user messages, workspace handling, artifacts, browser isolation, the cloud browser viewer, site functions, provider auth/usage, passkeys, push notifications, the maintenance application, and the Vue client.

**Replaced or removed Pi dependencies.** The earlier pre-Batty2 history used an agent backend built on an older Pi AgentHarness (`9cfcd3a`). The current checkout does not start a Pi coding-agent interactive session or call its high-level agent loop. It keeps Pi coding-agent as a library of tool factories, model runtime and resource loading, and puts the turn loop inside Pi Durable's generation tasks. In history, `9cfcd3a` removed an old `pi-coding-agent` patch file; the current tree still has a `patches/` directory, so this is a change of boundary rather than a claim that the repository has no patches. Pi Durable itself is the runtime dependency that the main architecture now rests on.

**API boundary concern.** `McpService` deliberately imports `dist/extensions/mcp/runtime.js`, `dist/extensions/mcp/config.js`, `dist/extensions/mcp/oauth.js`, `dist/core/auth-storage.js`, and `dist/core/mcp-servers.js` from the installed Pi coding-agent package (`src/server/mcp-service.ts:11-17,54-63`) because the public extension API is tied to an `ExtensionAPI`. That works only while the package layout and internal modules stay compatible. The [Batty migration guide](https://github.com/jeffton/batty/blob/6a77815d3c813217979d35aaa0a461b3ba015519/docs/pi-1.5-migration.md) documents a past Pi 1.5 upgrade that required migrating durable records and task versions. The current code also pins every Pi package exactly instead of the unpinned approach in Rill. These are real maintenance costs, not hidden abstractions.

## 3. Core code and one running path

### Startup and assembly

`src/server/main.ts:44-66` loads configuration, acquires a single runtime lock, initializes web push, and opens `Runtime`. `Runtime.open` (`src/server/runtime.ts:191-374`) performs the following:

1. Creates `ModelRuntime` with `authPath`, `modelsPath`, `modelsStorePath` inside the Batty data directory (`runtime.ts:201-207`).
2. Creates the tool service and MCP service (`tools.ts:64-75`), the artifact resolver, and the external Antigravity model adapter (`runtime.ts:209-238`).
3. Creates orchestration with callbacks for workspace resolution, message attachment resolution, Antigravity validation and worker thinking levels (`runtime.ts:222-238`).
4. Creates the memory service and opens the SQLite database `runtime.sqlite` through `openDiffContentSqliteDatabase` (`runtime.ts:239-270`).
5. Opens `SqliteStorage` and calls `Harness.open` with the registry of extensions (`runtime.ts:269-309`).
6. Gets or creates the durable root conversation (`runtime.ts:310-322`), binds memory to that root, installs the session stream wrapper and returns the `Runtime` object (`runtime.ts:323-374`).

The installed extension set is visible in `runtime.ts:271-277`: tools (`batty-tools`), orchestration (`batty-orchestration`), memory (`batty-optchat`), and resources (`batty-resources`). `Harness` is opened with `compaction: { enabled: true }`, `toolExecution: "parallel"`, `steeringMode: "all"`, `followUpMode: "all"`, and model-stream timeout settings (`runtime.ts:282-309`). Batty then overrides `models.streamSimple` with network recovery, a stream watchdog, provider-image projection, runtime-notice projection and memory request validation (`runtime.ts:325-332`). `orchestration.bind(harness, main)` starts the cron scheduler and installs its document migration; `harness.resume()` starts persisted work (`runtime.ts:361-373`, `orchestration.ts:179-236`).

### The chain from user input to final reply

1. **Input admission.** The browser sends `main.submit` over the typed owner RPC. `session-api.ts:173-235` validates the kind (`prompt` or `steer`), rejects reserved runtime-notice text, resolves attachments, saves uploaded files, calls `runtime.main.submit` with a client request ID and `whenBusy: "steer"` or `"followUp"`, and appends an immutable `batty.input-admitted` entry through `retainInput` (`src/server/input-receipts.ts:22-42`). The returned disposition is `started` or `queued` depending on whether a main run existed before submission (`session-api.ts:208-231`). A direct `session.stop` calls the orchestration stop path; `main.stop` aborts the main conversation and cancels persistent Bash jobs (`session-api.ts:237-252`, `tools.ts:79-90`).

2. **System instructions.** Pi Durable builds a request from the conversation's `AgentDoc` and registered extension sections. Batty's sections are:
   - `batty-resources`: an attachments instruction, the assistant role text ("one permanent main thread"; in main, "delegate all tasks to subagents"), the working directory, the Skills catalog from `formatSkillsForPrompt`, and `AGENTS.md` content from the Batty agent directory and workspace (`resources.ts:33-73`).
   - `batty-tools`: a codemode section describing MCP namespaces and callable tool names, plus `tool-guidelines` that explain `read`, `edit`, codemode and MCP usage (`tools.ts:279-301`).
   - `batty-optchat`: the `MEMORY_PROMPT` section, built from `MASTER_PROMPT` and `VIEW_DOC`, explaining the main-memory view, zoom/search and worker background (`memory-prompts.ts:73-118`, `memory-requests.ts:332-367`).
   The Skills catalog is loaded by Pi coding-agent's `loadSkills` from global skills, the workspace `.batty/skills`, the assistant workspace `.batty/skills` and `skills/`, and a workspace-root `skills/` if present (`resources.ts:14-31`). Batty does not register a separate Skill body tool; the prompt exposes names, descriptions and file paths, and the model uses the ordinary read/codemode tools against those paths. Batty treats Skill files as prompt material; it does not execute them itself.

3. **Model request and context transformation.** Before a generation request, three hook families change what the model sees:
   - `batty-tools` removes `tool_search` and `mcp__*` entries from the system message's `toolsAdded` list, because MCP tools are intentionally callable only through codemode (`tools.ts:264-277`).
   - `batty-orchestration` decodes `<batty-runtime-notice>` envelopes in user messages into their plain notice text and refreshes the assignment's input list before the request (`orchestration-hooks.ts:71-95`).
   - `batty-optchat` handles main and worker context differently (`memory-requests.ts:380-572`). For main it requires a persisted packet, rebuilds `[system, <chat> view as a user message, session tail, recall excerpts]`, and checks whether that request fits the selected model's context with the provider estimator and an answer reserve. For a worker it injects the installation's prepared main-memory tree as a `user` background message, not as an instruction, and pins that packet for the worker's later tool rounds and restarts (`memory-requests.ts:98-114,265-330,390-393`). Main declines native compaction (`memory-requests.ts:369-379`, `conversation-policy.ts:4-9`), while workers keep Pi Durable's native compaction.
   `models.streamSimple` is then wrapped by `recoverNetwork` and `withModelStreamTimeout` (`runtime.ts:325-332`). A transport failure while independent connectivity probes report offline keeps the durable request pending instead of committing an error message; a model stream with no provider progress for 60 seconds is cancelled and retried up to 10 total attempts (`network-recovery.ts:91-...`, `model-stream-timeout.ts:69-...`). This wrapper applies to main, workers and cron runs.

4. **Tool dispatch.** Tool definitions are registered as a single `batty-tools` extension (`tools.ts:64-331`). The local tool set includes:
   - `read`, `write`, `edit`, `bash` (or `powershell` on Windows), `find`, `grep` through a bridge to Pi coding-agent definitions (`tools.ts:167-196`).
   - `web_search`, `browser`, `sites`, `import_files` (`tools.ts:223-229`, `custom-tools.ts`).
   - `codemode`, which runs JavaScript in a QuickJS sandbox and delegates tool calls to durable nested tool tasks (`codemode.ts:72-106`).
   - `read_tool_output` for paged access to an earlier persisted tool result (`tool-output-pages.ts`).
   - `memory_zoom` and `memory_search` (`memory-requests.ts:332-367`).
   - `subagent` and `cron` from the orchestration extension (`orchestration-workers.ts:384-917`, `orchestration-cron.ts:407-457`).
   Each tool declares a replay policy (`safe` or `unsafe`, or a per-argument policy for `browser`). Pi Durable records a durable `pi.tool` task and result; if the process dies, a safe tool may be replayed under the same task receipt, while an unsafe tool with an unknown effect is not blindly repeated (`tools.ts:96-114`, `orchestration-workers.ts:392`, `orchestration-cron.ts:411`). The bridge supplies a synthetic session manager with the durable conversation ID as the session ID (`tools.ts:124-127`).
   Write and edit tools capture `{path, order, before, after}` from the actual file mutation and attach it to the tool result as `details.battyFileChanges` (`mutation-tools.ts:12-69`, `agent-turn-file-changes.ts:8-35`). Bash uses a detached supervisor process rather than a child bound to the server lifetime: the supervisor claims a directory, writes `receipt.json` atomically, writes command output to a spool file, polls a cancellation path, and records exit code, timeout and signal (`durable-bash.ts:13-39,41-136`). `durable-bash-cancel.ts` writes the cancel marker and signals the child process group, escalating to `SIGKILL` after 500 ms and bounding the handshake to five seconds.

5. **Result, next request and transcript.** Pi Durable appends tool results and messages as entries in the conversation. `presentationHook` runs after each response, resolves attachment selections and computes file changes for a final assistant answer (`presentation-hook.ts:6-35`). `HistoryIndex` maintains SQLite triggers for visible-message counts and read-model queries (`history-index.ts:31-239`); `observeSession` projects durable changes into session events for the browser (`session-observer.ts:10-...`). Because the request packet and session memory boundary are stored as durable documents (`Packets`, `SessionMemory`, `WorkerMemory`), the next model request after a tool result uses the same pinned context unless the context is forced to adopt a completed archive. Main's OptChat preparation runs continuously in the background, but its published boundary advances only through a generation-checked atomic commit (`memory.ts:389-415,534-566`).

6. **Final answer and reporting.** An assistant message with `stop` or `length` ends the model turn. `orchestrationHooks.onYield` rejects a final answer if the conversation still has unfinished direct subagents and notifies the model to call `subagent await` (`orchestration-hooks.ts:97-143`; `orchestration-await-group.ts:71-96`). A completed main reply triggers push notifications through a commit observer (`push-completions.ts:5-...`). Worker assignments report their final result through a separate `batty.delivery` task; cron jobs go through the same delivery path and may deliver directly or return an internal result to main (`orchestration-delivery.ts:337-508`, `orchestration-cron.ts:154-227`).

## 4. Key mechanisms from the source

### 4.1 Durable state, restart recovery, and duplicate prevention

**State layout.** `runtime.sqlite` is opened through `openDiffContentSqliteDatabase` and `SqliteStorage.open` (`runtime.ts:269-270`). Batty stores:

- Conversations, entries, submissions and tasks owned by Pi Durable (`Harness`, `Conversation`, `GenerationTask`, `ToolTask`, `CompactionTask`).
- `OrchestrationDoc` with `workers`, `calls`, `joins`, `joinParents`, `jobs`, `runs` and `mainId` (`orchestration-state.ts:103-118`). It checkpoints after 31 accumulated deltas.
- Per-conversation `WorkerDoc` with workspace, parent, `isSubagent`, `isCron`, `latestResultAssignment`, `completion` and `latestReport` (`orchestration-state.ts:120-157`). `history-index.ts` reads the worker metadata directly from packed document revisions and reconstructs only the branches it needs (`history-index.ts` and `worker-metadata.ts`).
- Archived worker and run families plus `DeliveryRecord` keyed by delivery/join IDs (`orchestration-history.ts:25-62`). Cron runs are indexed into pages (`RunHead`, `RunPage`) so listing does not sort the whole archive (`orchestration-history.ts:69-125`).
- Memory documents: `MemoryIndexDoc`, `Migration`/maintenance docs, `MemoryUsageDoc`, `Leaves`, `Nodes`, `Generations`, `MemoryRecall`, `SessionMemory`, `WorkerMemory`, `Packets` and closed-task ranges (`memory-documents.ts:28-168`).
- `CodemodeStore`, input receipts, memory usage and other Batty documents (`codemode.ts:14-21`, `input-receipts.ts:10-19`, `memory-documents.ts:120-168`).

**Tasks and phases.** Batty defines durable tasks with explicit input, phases and terminal outcomes. Examples:

| Task | Phases | Main purpose |
|:--|:--|:--|
| `batty.delivery` | `order → deliver → report` | At admission waits for a previous assignment when `queue` is used; at `deliver` configures the child, admits the prompt and waits for its completion; at `report` delivers a result or error and archives the assignment. |
| `batty.await-group` / `batty.await-child` | `wait → wake` | Waits for one or many assignments (local or remote), stages result notices and wakes the parent with a `continue` submission. |
| `batty.reconcile-remote` | `reconcile` | Waits for remote children and returns a continuation notice if children remain unfinished. |
| `batty.worker-anchor` | `done` | Gives a child conversation task ownership without being a model turn itself. |
| `batty.node-command` | `execute` | Applies a remote node command through a durable command task with a request ID receipt. |
| `pi.generation`, `pi.tool`, Pi compaction | Built-in Pi Durable tasks | Model generations, tool executions and worker-native compaction. |

**Recovery behavior.** On startup `main.ts` opens `Runtime`, registers observers, binds orchestration, starts the scheduler and calls `harness.resume()` before the HTTP listener starts (`main.ts:58-126`; `runtime.ts:361-374`). `Runtime.open` also runs `migrateWorkerMemory` and `migrateWorkerToolAllowlists` before serving requests, so older worker memory packets and unrestricted-tool snapshots are converted under the runtime lock (`runtime.ts:314-319`, `worker-memory-migration.ts:62-120`, `orchestration-worker-config.ts:45-83`; `docs/operations.md:288`). `Runtime.close` closes remotes, orchestration, provider auth, browser cleanup, harness, memory and model runtime in sequence (`runtime.ts:818-829`). The `durable-migration.test.ts` suite includes real schema-1→3 fixtures, sleeping tasks with persisted deadlines, 1.4→1.5 task migration, a crash inside a faux model request, a replay-safe tool replay, and restart-limit terminalization (`durable-migration.test.ts:134-...`). The operations guide explains that five consecutive crash-interrupted restarts without a new commit park a task with `restart_limit`; a clean shutdown does not count (`docs/operations.md:278-292`). That restart-limit behavior belongs to Pi Durable; the Batty repository tests its compatibility and documents the recovery procedure.

`RecoverNetwork` keeps an offline model request pending while transport probes report no connectivity and reruns the same request when connectivity returns; it excludes HTTP, authentication, TLS and configuration failures from that retry class (`network-recovery.ts:91-...`). `withModelStreamTimeout` is different: it bounds silence while the stream is live, retries up to ten total attempts for stall-class failures, and does not retry provider refusals or output-limit stops (`model-stream-timeout.ts:69-...`; `docs/runtime.md:25`). `durable-bash` gives a crash-safe receipt and a separate cancel protocol; the supervisor claim directory prevents a replay from spawning a second copy of the same job (`durable-bash.ts:18-20`, `durable-bash.ts:41-136`). `browser-recovery.ts` and `browser-persistence.ts` persist enough state to reattach replay-safe browser actions; `docs/runtime.md:91-101` documents the browser lifecycle. The Antigravity external engine uses a detached keeper process and a spool of ordered events, so a restart can reattach at the committed cursor without resending the prompt (`external-engine.ts`, `docs/runtime.md:39-49`).

**Duplicate prevention layers.** Batty does not rely on one lock:

- `main.submit` and worker delivery use request IDs. `deliver` checks `submissionByRequest(child, "batty-deliver:<taskId>")` before admitting the prompt (`orchestration-delivery.ts:208-257`).
- Worker result and progress reports use stable request keys: `batty-report:<assignmentId>` for final results, `batty-progress:<taskId>` for intermediate reports, and `worker-result:<recipient>:<requestId>` receipts with `directDelivered`, `resultSubmission` and join state (`orchestration-result.ts:18-147`, `orchestration-history.ts:41-62`).
- Steering uses `batty-steer:<taskId>`, queue/resume use `previous` on the delivery task and await every admission, and `stop` memoizes the captured target list so replay does not stop later work (`orchestration-workers.ts:688-783`, `orchestration-delivery.ts:176-188`).
- A worker result is delivered once per recipient even if two await calls overlap; `stageWorkerResults` reuses the existing queued submission instead of adding another (`orchestration-result.ts:110-147`).
- `run` and `queue` race protection is transactional: concurrent queue/resume attempts re-read the durable worker state inside one commit and either admit one turn or reject with a clear error (`orchestration-workers.ts:811-889`; tests in `orchestration-workers.test.ts`).
- Cron uses `runId = job.id:job.nextAt` and excludes a job with an active run. The scheduler checks the saved job inside the same commit before creating a new run (`orchestration-cron.ts:154-227`). A job whose definition changed is not resurrected from a stale tick (`orchestration-cron.ts:160-162`).
- Direct cron delivery writes an idempotent `directDelivered` receipt and a committed `batty.cron-result` entry in one transaction (`orchestration-delivery.ts:423-460`). A crash replay does not display the same direct result twice.
- `input-receipts.ts` records accepted inputs before Pi places them, so an input accepted by the client remains represented even if it is withdrawn or the process restarts (`input-receipts.ts:21-42`).
- `batty.await-group` pins its targets by task ID and stores remote results in `AwaitGroupResults`, so overlapping awaits deduplicate their source assignment (`orchestration-await-group.ts:178-250`).
- Tool safety is expressed through `replay: "safe" | "unsafe"` and `replayForArguments`. `read`, `find`, `grep`, `web_search`, `import_files`, `memory_*`, `read_tool_output` and durable `bash` are marked safe; `write`, `edit`, `sites`, and `cron` default unsafe; browser actions use a per-argument policy (`tools.ts:167-229,96-114`, `orchestration-workers.ts:392`, `orchestration-cron.ts:411`). That is the line between replay after a crash and "unknown outcome" rather than a correctness proof for the external effect.

### 4.2 Main agent, awake workers and result delivery

A worker is a Pi Durable child conversation created inside a transaction. `createWorker` creates the child conversation with ownership by an anchor task, copies the parent's model, thinking level, extensions, instructions and inherited change, sets `cwd` to the selected workspace, and copies the parent's `tools`/`modelTools` policy rather than freezing whichever MCP tools were connected (`orchestration-workers.ts:180-220`). The worker receives the task prompt and its own transcript; the test `orchestration-context.test.ts` asserts that a worker in another workspace does not receive the parent transcript. `Workspaces` are execution directories, not separate users: workers in any workspace still receive the main OptChat memory (`docs/runtime.md:69`).

The `subagent` tool is a single durable tool with actions `run`, `await`, `queue`, `resume`, `steer`, `stop`, `report`, `list`, `inspect`, `workspaces`, and `models` (`orchestration-workers.ts:384-471`). The important actions are:

- **`run`** rejects an existing `sessionId`, creates the worker conversation and its `Delivery` task, returns `Started. Session ID: ...` immediately, and calls `services.harness.resume()` (`orchestration-workers.ts:811-914`). The current model continues while the worker runs.
- **`queue` / `resume`** target an existing worker. `queue` requires it to be running and records `previous` so the new delivery waits with `policy: "allSettled"`; `resume` rejects a running worker; both enforce one active assignment in a transaction (`orchestration-workers.ts:829-876`, `orchestration-delivery.ts:176-188`).
- **`steer`** admits a `whenBusy: "steer"` input into a running worker with request ID `batty-steer:<taskId>`, refusing a worker in preparation or a finished worker (`orchestration-workers.ts:745-784`).
- **`stop`** captures both concrete calls and the active assignment, aborts the target chain from the newest delivery backward, waits for terminal settlement, and memoizes `batty.stop` so a replay does not stop later resumed work (`orchestration-workers.ts:127-162,710-729`).
- **`await`** returns control `{terminate: true}` when a child is still running, so the parent model round ends rather than blocking inside the tool. A durable `batty.await-group` task waits for the selected local/remote assignments, stages their results as notices, and admits a `continue` submission to wake the parent (`orchestration-workers.ts:688-708`, `orchestration-await-group.ts:178-250,120-154`). An already-arrived result is returned as a status without duplicating it. Workers may await only direct children; main may await any registered worker.
- **`report`** sends an explicit intermediate report to the actual parent and leaves the assignment open. It stores a progress receipt, marks `latestReport`, and submits a `whenBusy: "steer"` notice to the parent with request ID `batty-progress:<taskId>` (`orchestration-workers.ts:545-624`). Ordinary model commentary stays in the worker's own transcript and does not reach the parent.
- **`list` / `inspect`** read status and the newest explicit report/result without acknowledging delivery or starting model work; `inspect` truncates text to 16,000 characters (`orchestration-workers.ts:221-383`).

`batty.delivery` is the bridge between a worker conversation and its caller. Its phases are visible in `orchestration-delivery.ts:171-556`:

1. `order` sets `deliver` running, or waits for `previous` with `allSettled` when the action was `queue`.
2. `deliver` refuses to reuse a prior owner, configures the child's workspace/model if not already admitted, calls the optional host preparation hook before admitting the prompt, then opens `WorkerDoc.completion = { owner, inputs, waits }` in the same transaction that admits the input. It waits for the input to settle and for all `completion.waits` and continuation inputs, and re-checks the transcript boundary. If another input is still running, it schedules a retry with `sleepUntil` and remains resumable across restarts (`orchestration-delivery.ts:190-335`).
3. `report` derives success or failure from the final assistant message or the submission status, builds a runtime notice with the result and optional presentation, and sends it to the spawning parent with `whenBusy: "steer"` or `"followUp"`. For a cron run it targets main and branches by delivery mode. It writes `WorkerDoc.latestResultAssignment`, archives the worker/run and returns a terminal task outcome (`orchestration-delivery.ts:337-508`).

A delivery failure during preparation or delivery is caught and converted into a report to the parent rather than leaving the caller waiting forever (`orchestration-delivery.ts:140-170`). A worker may call `await` for a child without closing its own assignment, because the delivery remains open while the await group wakes it; the separate tests in `orchestration-await.test.ts` exercise completion, stop-child, restart-stop-child, stop-parent, provider failure, boundary steering, registration race and stop-steering-parent. `orchestration-workers.test.ts` covers concurrent queue/resume admission, stopping during preparation, and deletion of archived worker references.

**Parent-child communication and boundaries.** Results return to the spawning parent, not automatically to the user. Main can receive results from all workers; a worker receives results only from its children unless it is using explicit root-level coordination commands described in the runtime guide (`docs/runtime.md:3-31`). A final parent answer is held back by the unfinished-child guard until direct children are joined or otherwise settled (`orchestration-hooks.ts:97-143`). `NO_REPLY` is suppression for cron output only; a subagent's `NO_REPLY` result still reaches its parent (`orchestration-context.test.ts`). The repository's own docs are explicit that this is coordination, not a security boundary: workers have shell access under the service account, and the docs say agents have shell access as root in the documented deployment (`docs/runtime.md:11`).

**Remote instances.** The same worker lifecycle is exposed across paired installations. `RemoteWorkers` opens a node socket and maintains remote assignments, transcripts and file streams; `node-rpc.ts` authenticates a connection by a bound grant rather than by an operation payload, and `remote-command.ts` maps remote commands onto the same worker command surface with a durable command task receipt (`remote-workers.ts`, `node-rpc.ts`, `remote-command.ts`). Remote workers read the receiving installation's main memory, not the sender's, and only selected files cross installations (`docs/runtime.md:69`, `docs/artifacts.md`).

**External engine.** A conversation can run an Antigravity model through `ExternalTurnRunner` instead of a native Pi provider. `external-engine.ts` starts the Antigravity CLI through ACP, has a detached keeper process write ordered events and tool replies, and treats unknown tool outcomes as interruptions instead of repeating them (`external-engine.ts`, `docs/runtime.md:37-49`). The same Pi Durable generation task and tool receipts remain the authority. This is a separate integration surface, not the default model loop.

### 4.3 Cron and scheduled work

Cron state is in `OrchestrationDoc.jobs` and active `runs`. `normalizeSchedule` accepts one of `at` (absolute or relative), `every` (parsed duration), or `cron` with an IANA timezone, and also `multiple` with several triggers (`orchestration-state.ts:26-65`, `cron-schedule.ts:25-87`). Each trigger has its own durable `nextAt`. Due triggers coalesce into one run; future triggers retain their own deadlines; exhausted jobs are disabled and a final successful all-one-shot job is retired only after the last run completes (`orchestration-lifecycle.ts:6-24`).

The scheduler is a single timer chain in the server process (`orchestration-cron.ts:133-259`). `arm` chooses the earliest due job without an active run, clamped to at most 60 seconds so network-blocked jobs do not busy-loop. `tick`:

1. Lists active runs and archives any that are terminal.
2. Selects enabled due jobs that are not already running and whose `retryAt` is past.
3. Stops admission if the network is unavailable, setting `networkRetryAt` 30 seconds ahead.
4. For each due job, re-reads the job inside a `main.commit` transaction. If it changed, or another run of the job exists, it returns without creating work.
5. Creates an anchor task, a fresh child conversation in the job's workspace, a `WorkerDoc` marked `isCron`, a delivery task with the cron runtime notice and a `runId`, updates `nextAt` and `retryAt`, and calls `harness.resume()`.
6. On an admission error it records `retryAt = now + 60s` for that unchanged job and continues.

Cron tools use the same command implementation as the CLI (`cron-command.ts`, `cron-cli.ts`). `cron` tool execution is marked unsafe because it creates effects. `stopRunning` aborts the run's delivery task (`orchestration-cron.ts:389-395`). Results return through `batty.delivery`: `delivery: "assistant"` sends an internal notice to main, which decides what the user sees; `delivery: "direct"` shows the final output and attachments to the user and appends the same output to main as a passive `batty.cron-result` context entry without waking main. A failed direct run sends main an internal failure notice instead of presenting itself as successful output (`orchestration-delivery.ts:340-464`). Successful output exactly equal to `NO_REPLY` creates neither a delivery nor a main notice; that suppression happens before creating main input or notice (`orchestration-delivery.ts:340-343`). The scheduler also checks `networkAvailable` before admission, and the model stream itself has the separate offline-hold behavior described above.

### 4.4 Memory and context

Batty calls its system **Hybrid Memory**. It has two layers for main plus a worker view (`README.md` "Hybrid Memory", `docs/runtime.md:59-79`):

1. **OptChat summary tree.** Each durable entry is projected into leaves (`user`, `talk`, `tool`, `echo`, `note`) by `projectEntry` (`memory-projection.ts:11-56`). The memory service consumes entries in order, stores immutable leaf records, and builds a binary tree of summary nodes. A node at count `1` is the message (or a short line); a node at count `2n` merges two adjacent children of count `n`. The default maximum node size is 512 UTF-8 bytes (`NODE_BYTES`, `memory-compression.ts:32,48-72`). Summaries are produced by a configurable summary model, defaulting to `openai-codex/gpt-6-luna`, low reasoning, English, with an optional fallback model and per-attempt accounting (`options.ts`, `memory-compression.ts:132-320`, `docs/runtime.md:69-79`). The prompt instructs the summarizer to preserve user words, decisions, corrections, failures and artifacts, and to omit or compress tool noise while keeping findable names; it forbids adding facts not in the supplied source (`memory-prompts.ts:3-72`). Metadata and reasoning are not included in compression; original entries remain archived.
2. **Native session tail.** Main does not use Pi Durable's native compaction. Instead, `session-tail.ts` reconstructs a recent tail from durable originals: user and assistant messages, runtime notices, tool calls/results, reasoning signatures and images. `SESSION_TAIL_BYTES` is 600,000 weighted UTF-8 bytes, with a 20% hysteresis; images count as 8,000 bytes each and framing counts 32 bytes per message (`session-tail.ts:7-11,89-142`). Above the threshold, the oldest complete runs are selected for archival only at run boundaries so a tool call and its results remain together. The active tail is soft-bounded; normal admission does not block on background summarization.
3. **Worker background.** Workers receive the installation's complete prepared main-memory tree as historical background inside a `<main-memory-background>` user message, before their own task and transcript (`memory-requests.ts:98-114`, `docs/runtime.md:69`). Their first request pins the historical boundary and generation; tool rounds, steering and restarts reuse it. Unprepared main messages appear as an addressable range and can be searched or zoomed. Native compaction of the worker's own conversation is enabled; when a worker's native summary enters its context, the next request adopts the latest completed main tree up to the same historical boundary (`memory-requests.ts:265-330`, `worker-memory-admission.test.ts`).

The memory view is rendered as `<chat>` lines `id+n|summary text` covering the archive, oldest first (`memory-view.ts:67-82`). `fitView` merges sibling lines by a due score based on age divided by line size when the view exceeds 128,000 bytes, aiming for the target 64,000 bytes (`memory-view.ts:8-65`, `docs/references/optchat-spec.md`). The tree is not rebuilt on startup: completed nodes, leaves, generations, index and packets are durable documents (`memory.ts:279-309,389-415,572-668`). `publishPrefix` checks the generation and maintenance checkpoint in the same commit before changing the active parts (`memory.ts:389-415`); a repair publishes a child generation and verifies untouched nodes (`memory.ts:891-971`); a full rebuild builds an isolated generation, checks every node, then atomically activates it (`memory.ts:572-668`). An interrupted inference can repeat an uncommitted node, while committed nodes survive restart.

The model has two navigation tools (`memory-requests.ts:332-367`):

- **`memory_zoom(id, n)`**: for `n > 1` returns the two child summaries with UTC date ranges; for `n = 1` returns the original message's non-thought text, timestamp, Batty delivery metadata when present, and original images. A search result ID can be zoomed at `id - 1` or `id + 1` to read neighbors across summary boundaries.
- **`memory_search(query, limit?, includeTools?)`**: FTS5 over original projections, using 1–12 query words (all must match) and a limit of 1–20. It ranks exact terms first, then conservative whole-word prefix variants for words of at least five letters, then BM25. It is lexical, not semantic, and excludes tool calls/results unless `includeTools` is true (`memory-search.ts:24-190`; `docs/runtime.md:63`).

**Automatic recall.** For an eligible main user input, `memory-requests.ts` extracts current-prompt terms and recent-context terms into separate lanes, weights by corpus rarity, queries FTS5 using OR/BM25 in bounded batches, and reranks original candidates by query-word coverage (`memory-search.ts:192-362`; `docs/runtime.md:65`). The recall block sits immediately before the user input, after the stable overview; it is pinned per input across tool rounds and restarts, never repins the overview, loses whole excerpt lines under budget pressure, and is not triggered by runtime reports or workers. Runtime notices and attachments are projected before model admission, so the provider sees plain notice text rather than the internal envelope (`memory-requests.ts:437-561`, `runtime-notices.ts:1-140`).

**Rewind and exclusion.** `rewind` marks a completed assistant reply and the later conversation as a closed task range; it keeps earlier entries in storage, lowers the active session boundary so the next request starts from the chosen reply, records `batty.closed-task`, and leaves active subagents running so their reports continue directly to the user (`rewind.ts:72-135`; `memory.ts:762-795`). `excludeRanges` can hide selected ranges from the active context without deleting history. Closed ranges are used when cutting memory views so the model does not replay a rewound exchange, and delivery logic can append a rewound result as direct transcript metadata instead of waking the model (`rewound-delivery.ts:44-108`; `memory-snapshot.ts:54-67`). This is a context selection feature, not an undo of side effects; the API doc states it does not delete history, undo actions or retry requests (`src/client/API.md`).

**What this memory is not.** The source has no structured personal-fact database, no semantic embedding index, no automatic preference or Skill extraction, and no deletion/tombstone protocol for memory records. Its stored memory is the archived conversation plus generated summaries; original history remains the authority for zooming. The summary prompt asks for faithful compression, but no separate accuracy verifier was found. That is why this note treats OptChat as a history-navigation design, not as an implementation of Rill's planned Markdown/SQLite long-term memory and episodic records.

### 4.5 Tools, Skills, MCP, permissions and browser

**Tool contracts and output limits.** The tool bridge takes Pi coding-agent's `ToolDefinition` metadata and wraps `execute` with a durable context containing `cwd`, `signal`, and a synthetic session manager. It streams partial output from the underlying definition into Pi Durable's output channel (`tools.ts:104-159`). Large tool outputs are spilled to temporary files and replaced with a bounded head/tail depending on the tool (`custom-tools.ts:45-140`). `read` removes the byte cap for explicit line ranges; `bash` defaults to a 120-second timeout (`shell-tool.ts:8`, `read-tool.ts`). `read_tool_output` lets the model fetch later byte pages of an already stored result without rerunning the tool (`tool-output-pages.ts`). `mutation-tools.ts` captures write/edit before and after bytes, and `presentationHook` uses those receipts to show file changes on a final answer (`mutation-tools.ts:12-69`, `presentation-hook.ts:6-35`).

**Skills.** Skills come from Pi coding-agent's `loadSkills` and `formatSkillsForPrompt` (`resources.ts:4,14-31,69-70`). Search order documented in the operations guide is global `<data-root>/.batty/skills`, workspace `.batty/skills`, and workspace `skills`; the code also adds the assistant workspace's skill directories and the repository root `skills/` when present (`resources.ts:14-31`, `docs/operations.md:21`). Only metadata and paths go into the system prompt; content is loaded through the ordinary file-reading route. Batty has no Skill creation, revision, validation or automatic-learning process. This is a smaller feature than the Skill catalog behavior in Rill or Hermes.

**MCP and codemode.** MCP configuration is global at `<data-root>/.batty/mcp.json`; per-workspace MCP configuration and scoped API parameters are explicitly unsupported (`docs/runtime.md:81-85`, `mcp-service.ts:103-110`). `McpService` loads Pi's MCP connection classes and creates one shared connection registry across workspaces. OAuth credentials live in `mcp-auth.json`; connection status, logs and OAuth attempts are exposed through the owner API. Discovered tools are registered as `mcp__<server>__<tool>` with namespaces, but `tools.ts` removes them from the model's direct `toolsAdded` list and exposes them only through the `codemode` tool (`tools.ts:264-277,279-301`, `mcp-service.ts:181-226`). Before recovering unfinished `pi.tool` tasks whose names start with `mcp__`, `prepareRecovery` reconnects the MCP service so a recovered Codemode script can find the tool again (`mcp-service.ts:118-129`). Codemode runs inside `CodemodeSandbox` with a 256 MiB limit and a 300-second timeout, records nested tool calls as durable receipts, and projects images/file changes/turn controls back to the model without exposing raw nested progress (`codemode.ts:72-106`, `docs/codemode-receipts.md`).

**Permissions and isolation.** Batty has no single capability model like Rill's launch-time grants. Its security properties are layered and uneven, and the source/docs are explicit about their limits:

- Workspace selection restricts the default working directory of a worker, but the workspace is not a filesystem sandbox. The runtime guide says agents in the deployment have shell access as root (`docs/runtime.md:11`). Native file tools resolve against the chosen `cwd`, but a Bash command runs in the host environment as the service user and is not restricted by the workspace path.
- Browser processes are the strongest isolation boundary. On Linux, `prepareBrowserIsolation` creates a dedicated `batty-browser` account's profile under `/var/lib/batty-browser`, gives only that UID access to the profile and artifacts, sets a minimal environment and starts Chromium with `setpriv --reuid`, `--clear-groups`, `--no-new-privs` and Chromium's own namespace/seccomp sandbox enabled (`browser-isolation.ts:24-178`, `browser-headless.ts:20-135`). `assertBrowserIsolation` checks the process UID and refuses an old browser without a receipt (`browser-isolation.ts:126-144`). The docs state that this is not a sandbox for sharing a browser between sessions: sessions sharing the browser UID can share tabs and login state (`docs/operations.md:97-101`). The browser stack depends on Patchright, Xvfb/xauth/FFmpeg for cloud viewing, a dedicated Linux account, and privileged `sudo` helpers for administration; failures are designed to fail closed rather than launch as root.
- Site backend functions have a separate systemd isolation layer on Linux: an ephemeral unit with read-only minimal root, `DynamicUser`, private network/devices/IPC, memory/CPU/task limits, no capabilities, no new privileges, QuickJS heap and timeout bounds, and a privileged broker that injects approved connection secrets (`site-isolation.ts:67-160`, `docs/sites.md`). Static sites remain plain files. The docs still state that host administrators and agents with root shell access remain trusted administrators and that this is not an untrusted multi-tenant boundary (`docs/sites.md:80-90`).
- Codemode's QuickJS sandbox bounds script execution, but the script can invoke the same tool registry and native tools; it is not a stronger boundary than the tools it calls.
- Antigravity's ACP process uses a temporary private profile and only accepts offered Batty tools, but the docs explicitly call it a tool policy, not an OS sandbox (`docs/runtime.md:39`).

**Browser lifecycle.** `BrowserService` keeps one browser per workspace key, up to eight sessions, with per-workspace action queues and generation/epoch checks (`browser-service.ts`). Browser sessions persist a selected tab per agent and survive service restarts; inactive browsers stop after 60 minutes. A cloud browser adds a viewer-bound binary H.264 stream over an authenticated WebSocket, with a private X display, touch/mobile emulation and reconnection logic (`docs/runtime.md:91-109`). The implementation is split over more than a dozen `browser-*.ts` modules and is a substantial subsystem in its own right.

**Provider and model selection.** `ModelRuntime` from Pi coding-agent supplies the catalog, credentials and `SettingsManager`; `provider-auth.ts` and `provider-usage.ts` handle login status and quota display. The runtime defaults to `openai-codex/gpt-6.1-sol` with a configurable provider, model and thinking level (`runtime.ts:93-103`; `options.ts`). The default memory model is `openai-codex/gpt-6-luna` with low reasoning; summary language and reasoning are configurable (`options.ts:34,220-260`, `docs/runtime.md:69-71`). The current head commit removes a main chat model fallback; a memory fallback remains configurable. A conversation can be configured to use Antigravity; the external engine path is distinct from Pi provider streaming. The separate maintenance assistant uses `ModelRuntime` and a Pi agent-core `Agent` with only a `createBashTool` (`maintenance-chat.ts:18-120`) and is not part of the main assistant loop.

## 5. Mermaid diagrams

The diagrams below follow the modules and call relationships described above. They show the current Batty2 Durable runtime, not an imagined shared object graph.

### System architecture

```mermaid
flowchart TB
    subgraph Client["Browser client"]
        PWA["Vue PWA<br/>WebSocket owner RPC"]
        Push["Push notifications"]
    end

    subgraph Server["Batty server process"]
        Main["src/server/main.ts<br/>Fastify + runtime lock"]
        Runtime["Runtime.open<br/>runtime.ts"]
        RPC["owner-rpc.ts<br/>session-api.ts"]
        ToolsX["batty-tools<br/>tools.ts"]
        OrchestrationX["batty-orchestration<br/>orchestration.ts"]
        MemoryX["batty-optchat<br/>memory-requests.ts"]
        ResourcesX["batty-resources<br/>resources.ts"]
        Cron["cron scheduler<br/>orchestration-cron.ts"]
        MemSvc["memory service<br/>memory.ts"]
        History["history-index.ts<br/>session-observer.ts"]
        Browser["browser-service.ts<br/>browser isolation"]
        Sites["site-isolation.ts"]
    end

    subgraph Durable["Pi Durable Harness"]
        MainConv["Main conversation"]
        Workers["Worker conversations"]
        Tasks["GenerationTask / ToolTask<br/>batty.delivery / await-group<br/>node-command / cron"]
        Docs["Durable documents<br/>OrchestrationDoc / WorkerDoc<br/>Memory packets / DeliveryRecord"]
        DB[("runtime.sqlite")]
    end

    subgraph External["External adapters"]
        Models["Pi AI model providers"]
        AGY["Antigravity ACP keeper"]
        MCP["MCP stdio / HTTP servers"]
        Web["Chromium / workspace files"]
    end

    PWA --> RPC
    Main --> Runtime
    RPC --> MainConv
    Runtime --> Durable
    Runtime --> ToolsX
    Runtime --> OrchestrationX
    Runtime --> MemoryX
    Runtime --> ResourcesX
    MemoryX --> MemSvc
    MemSvc --> DB
    History --> DB
    Cron --> Tasks
    OrchestrationX --> Tasks
    Tasks --> MainConv
    Tasks --> Workers
    Tasks --> Docs
    Workers --> Docs
    MainConv --> Docs
    Docs --> DB
    ToolsX --> Browser
    ToolsX --> Sites
    ToolsX --> MCP
    ToolsX --> Web
    Runtime --> Models
    Runtime --> AGY
    Push -.-> DB
```

### Main turn and tool round

```mermaid
sequenceDiagram
    autonumber
    participant UI as Browser client
    participant API as session-api.ts
    participant H as Pi Durable Harness
    participant Hooks as Extensions and hooks
    participant Model as Pi AI stream
    participant Tool as Tool task
    participant DB as runtime.sqlite

    UI->>API: main.submit prompt or steer
    API->>H: main.submit with requestId and whenBusy
    API->>DB: retainInput batty.input-admitted entry
    H->>DB: persist submission and create generation
    H->>Hooks: build sections and beforeRequest
    Hooks->>Hooks: resources, tools, memory and notice hooks
    Hooks-->>H: system, memory view, session tail and recall
    H->>Model: streamSimple with tools and messages
    Model-->>H: assistant text or tool calls
    alt assistant requests tools
        H->>Tool: run durable pi.tool task with replay policy
        Tool->>DB: persist tool result entry
        Tool-->>H: paired result
        H->>Hooks: beforeRequest for next round
        Hooks-->>H: same pinned packet and updated tail
        H->>Model: next streamSimple request
    else final assistant answer
        Model-->>H: stop or length response
        H->>Hooks: onYield unfinished-child check
        Hooks-->>H: continue notice or allow end
        H->>DB: persist final assistant entry
    end
    DB-->>API: session state and events
    API-->>UI: session.watch state and messages
```

### Worker assignment and result delivery

```mermaid
sequenceDiagram
    autonumber
    participant Main as Main conversation
    participant Sub as subagent tool
    participant H as Pi Durable Harness
    participant Delivery as batty.delivery task
    participant Worker as Worker conversation
    participant Await as batty.await-group task
    participant Cron as cron scheduler
    participant DB as runtime.sqlite

    Main->>Sub: action run with prompt and workspace
    Sub->>DB: transaction: anchor, child conversation, delivery task, worker record
    Sub-->>Main: Started. Session ID returned immediately
    DB->>Delivery: resume delivery task
    Delivery->>DB: check batty-deliver requestId, configure child
    Delivery->>Worker: admit prompt with whenBusy followUp
    Worker->>H: generation task and tool rounds
    opt parent calls await
        Main->>Await: create wait group for assignment IDs
        Await->>H: waitForTask local or remote assignments
        Await->>DB: stage result notices and await-wake submission
        Await-->>Main: continue notice wakes parent
    end
    Worker->>DB: persist final assistant message
    Delivery->>DB: report phase builds runtime notice
    Delivery->>Main: submit result notice whenBusy steer or followUp
    Delivery->>DB: archive worker, mark terminal outcome
    opt cron job fires
        Cron->>DB: transaction: runId job:nextAt, worker, delivery, advance nextAt
        Cron->>Delivery: resume delivery task
        Delivery->>Main: assistant notice or direct cron-result entry
    end
```

## 6. Reusable npm packages and public APIs

The packages below are public npm packages in the exact versions Batty uses. Pi's repository is MIT licensed; Batty's own source is MIT. Relicensing or copying specific code still requires preserving the applicable notices. The [reference index](../README.md) and [Pi note](../pi/README.md) hold the broader Pi package reading.

| Package and API | What Batty proves it can do | Fit for Rill |
|:--|:--|:--|
| `@earendil-works/pi-durable` `1.11.0`: `Harness`, `SqliteStorage`, `defineDoc`, `defineDocFamily`, `defineTask`, `defineTool`, `defineExtension`, `hook`, `hookTask`, `section`, `LiveDoc`, `InboxDoc`, `AgentDoc`, `GenerationTask`, `ToolTask`, `CompactionTask`, `NestedCallDoc`, `configure`, `conversation.admit/submit`, `waitForTask`, `abortTask`, `memo`, `runtime.sleepUntil`, `runtime.commit`, `NodeExecutionEnv` | A complete restartable runtime with SQLite conversations, phase-based tasks, durable tools, documents, hooks, worker conversations and result delivery. Batty builds its whole orchestration layer on these APIs. | High relevance for Rill's Phase 3 tasks/background work, but it is a runtime-sized dependency with a document/task model. Test it in a disposable experiment before adding it; do not replace Rill's loop solely to match Batty. |
| `@earendil-works/chord` `1.11.0`: `BACKGROUND_CONTEXT`, `withCancel`, `withAbortSignal`, `awaitWithContext`, `copyJson`, delta `apply` | Structured background contexts and cancellation used by Batty's memory and orchestration tasks. | Rill uses Chord context with Pi Durable. Batty supplies a reference for cancellation through owned work. |
| `@earendil-works/pi-ai` `1.11.0`: `Models`, `streamSimple`, `completeSimple`, `getSupportedThinkingLevels`, `AssistantMessageEventStream`, `normalizeContext`, `getCurrentSystemMessage`, `clampMaxTokensToContext`, `isRetryableAssistantError`, `providers/faux` | Provider-normalized streaming and completion, model capability queries, request normalization, and deterministic faux providers for restart/failure tests. | Directly relevant to Rill's existing Pi AI adapter and evaluation harness; `providers/faux` is especially useful for crash and stream-stall tests. |
| `@earendil-works/pi-coding-agent` `1.11.0`: `ModelRuntime`, `SettingsManager`, `readStoredCredential`, `create*ToolDefinition`, `loadSkills`, `formatSkillsForPrompt`, `getPackageDir` | Model catalog/auth, Pi coding tool definitions, Skill discovery and prompt formatting, diff helpers. | Rill already uses some of these public exports. Batty's bridging pattern is useful, but its internal `dist/...` imports for MCP are not recommended. |
| `@earendil-works/pi-codemode` `1.11.0`: `CodemodeSandbox` and `createCodemodeTool` (from Pi Durable codemode) | QuickJS isolation, nested durable tool calls and receipts. | Consider only for Rill's isolated tool-composition trial in Phase 2 Step 5; it is not a substitute for the restricted tool dispatcher. |
| `@earendil-works/pi-mcp` `1.11.0`: `mcpNamespace`, `mcpServerSummary`, `toLlmContent` | Naming and content conversion used by Batty's MCP bridge. | Rill already uses Pi MCP; Batty demonstrates an MCP-through-codemode exposure policy. |

**Reusable design ideas that are not packages.** The detached Bash supervisor and cancellation protocol, delivery-task receipt pattern, await group with one-result-per-recipient, cron `jobId:nextAt` run identity, migration/crash test fixtures, and the memory-tree generation/repair checks are source-level designs. They would need a small Rill-specific implementation or an API-level reuse decision; none was tested by Rill in this investigation.

## 7. Relevance to Rill

Rill's [roadmap](../../phase.md) has [Phase 3](../../phase.md#phase-3--tasks-and-coordination) under way: task records, recovery, background work and worklines are implemented. External agents, proactive follow-ups, Activity and result delivery remain planned. Batty is a direct implementation of much of Phase 3's shape, while using a larger runtime than Rill currently has.

### Phase 3: task records, recovery and background work

- **Task identity and restart proof.** Batty's `defineTask` phases, `DeliveryRecord`, request-ID deduplication and terminal outcomes are concrete evidence for [Rill's Phase 3 task records](../../phase.md#phase-3--tasks-and-coordination). The useful pattern is to separate the assignment task from the worker conversation: the assignment owns admission, waiting, retry and result delivery; the worker owns only its own turn. Rill's [task record](../../architecture.md#saved-tasks) keeps that separation: Durable owns scheduling and conversation execution, and Rill checks the worker's external effects before it commits the outcome. Rill does not copy Batty's whole document model.
- **Unknown outcomes instead of blind retry.** Batty marks tools safe or unsafe; its delivery report carries failure state, and its AGY/browser/bash paths keep receipts or fail explicitly. This directly supports Rill's rule that an interrupted effect must be verified or reported unknown, not repeated. Rill should study `orchestration-delivery.ts:171-556`, `tools.ts:96-114`, and `durable-bash.ts:13-136`.
- **Background work while main stays responsive.** `run` returns a session ID immediately, `await` ends the parent turn with a durable wake task, `queue` chains a second assignment behind the first, and `steer` is a separate input mode. This is the reference for Rill's Phase 3 Step 2 background worker requirement; Rill still needs its own workspace, grant, budget and cancellation boundaries because Batty's workspaces and shell access are not a security boundary.

### Phase 3: scheduled follow-ups

Batty's cron scheduler has the hard parts Rill's scheduled follow-up step needs: persistent next deadlines, explicit `jobId:nextAt` run identity, one active run per job, coalescing due triggers, atomic advance before work starts, no resurrection after a job edit, network wait, bounded retry, one-shot retirement after success, and separate delivery from execution. The `NO_REPLY` suppression and direct-versus-assistant delivery split are also relevant, though Rill should keep its own rule that a task reports a meaningful change once rather than copying Batty's prompt-level semantics (`orchestration-cron.ts:133-259`, `orchestration-delivery.ts:337-508`, `cron-schedule.ts`).

### External agents and delegation

Batty's `subagent` surface gives Rill a concrete comparison point for [MiniMax Code](../minimax-code/README.md) and [Hermes Agent](../hermes-agent/README.md): a primary conversation starts async workers, awaits or steers them, gets intermediate reports, and receives a verified or failed result. Batty's Antigravity adapter is a worked example of adapting an external CLI through ACP while keeping Pi Durable as the owner of generation, tool receipts, cancellation and persistence (`external-engine.ts`, `docs/runtime.md:37-49`). The same split is useful for Rill's [external agent integration](../../architecture.md#product-integrations): the external agent executes a bounded assignment, the application host retains task ownership, and Rill verifies file changes.

### Harness efficiency and context

- **Pinned prefixes and cache-friendly requests.** Batty keeps the main-memory view plus recent session tail pinned per input and across tool rounds, stores packets and recalls in durable documents, and changes the prefix only at a deliberate atomic rollover (`memory-requests.ts:390-561`, `memory.ts:389-415`). Rill's Phase 2 Step 5 work should compare this with its own request assembly before adopting a large summary tree.
- **Context estimation at the model boundary.** Batty uses provider estimators and a reserve at admission, and treats a model context limit as a hard boundary that may wait for an in-flight archive (`memory-requests.ts:430-482`). Rill already has a budget and compaction policy; the useful lesson is the explicit "adopt a prepared replacement or fail" behavior rather than blocking every turn on summarization.
- **Request and tool receipts.** Batty's network-hold and stream-stall retries do not repeat completed tool calls, and its durable bash and codemode receipts distinguish replayed results from new effects (`network-recovery.ts:91-...`, `model-stream-timeout.ts:69-...`, `docs/codemode-receipts.md`). These are strong inputs for Rill's stream-completeness and recovery checks.
- **Tool output pages.** `read_tool_output` reads a byte page from a stored tool result without rerunning the tool (`tool-output-pages.ts`). This is a small, low-risk pattern Rill could test in its tool-result budget work.

### Memory and learning

Batty is not a template for Rill's planned personal memory: it has no authoritative Markdown fact store, no structured SQLite episodes, no automatic Skill extraction, no correction/forgetting protocol and no semantic retrieval. Its value is as a working reference for the retrieval mechanics around a permanent conversation: immutable source records, stable IDs, exact and BM25 search, zoom to originals, pinned recall, worker background, and generation-safe repair. Compare the summary loss and cost with [Claude-Mem](../claude-mem/README.md) and [Alma](../alma/README.md) before deciding whether any part belongs in Rill's later memory design. Do not adopt OptChat merely to avoid designing Rill's own portable memory layout.

### Engineering and evaluation practices

Batty's strongest reusable practice is its test shape: Pi AI faux providers drive real Pi Durable generations over temporary SQLite files, and migration tests embed exact DDL and rows from real SDK versions (`durable-migration.test.ts:134-...`; `memory-*.test.ts`; `orchestration-delivery*.test.ts`). That directly matches Rill's [evaluation guide](../../evaluation.md) preference for scripted failures, real entry points and independent checks. Also worth studying are the explicit pre-upgrade backup/restore procedure and migration warnings (`docs/pi-1.5-migration.md`, `docs/operations.md:278-292`): they are evidence that a durable runtime's schema is part of the product, not an implementation detail.

The five mechanisms most worth Rill's next investigation, in priority order, are:

1. **Durable assignment task plus result-delivery task** (`orchestration-delivery.ts:171-556`) — it separates worker effects from parent reporting and provides request-ID based deduplication and restartable waits.
2. **Await group and parent-wake protocol** (`orchestration-await-group.ts:120-487`, `orchestration-hooks.ts:97-143`) — it keeps a foreground conversation steerable while background results remain exactly-once per recipient.
3. **Detached Bash supervisor and replay receipts** (`durable-bash.ts:13-136`, `durable-bash-cancel.ts`) — a small, inspectable pattern for effects that outlive a server process.
4. **Cron admission with persistent deadlines and per-occurrence run identity** (`orchestration-cron.ts:133-259`, `cron-schedule.ts`) — directly maps to Rill's scheduled follow-up acceptance scenario.
5. **Pinned context packets with atomic generation publication** (`memory-requests.ts:390-561`, `memory.ts:389-415,572-668`) — worth an isolated experiment for context-efficiency and cache stability, not a reason to adopt the whole memory system.

## 8. What is not suitable for Rill

- **Throwing away Rill's harness boundaries.** Rill's architecture states that Rill controls the model, tools, permissions, budgets and final status, and uses public Pi APIs without adopting the Pi executable or a personal Pi profile (`docs/architecture.md#implementation-boundaries`). Batty's runtime is a Pi Durable application with extensions, documents, tasks and hooks deeply integrated into every subsystem. Adopting it wholesale would replace or constrain Rill's own turn entry point and policy boundary. Inspect and test individual packages or patterns instead.
- **Sharing the full main memory with every workspace and worker.** Batty gives every worker and every workspace access to the installation's main OptChat tree, and its docs explicitly say a workspace is not a memory privacy boundary (`docs/runtime.md:69`). Rill's trust and permission model separates access to a source, permission to use a fact, and permission to disclose it (`docs/architecture.md#trust-and-permissions`). Rill should not copy Batty's global memory exposure without its own access checks.
- **Using OptChat as the authoritative personal memory.** OptChat keeps a permanent lossy summary tree and uses an LLM to compress messages; it has no authoritative fact records, correction ledger, forget markers or structured query layer. Rill's design requires readable Markdown facts and SQLite records/episodes, with stale sessions unable to restore a deleted value. Summary compression can be an auxiliary context strategy, not the fact store.
- **Shell and workspace assumptions.** Batty workspaces set a working directory but are not a sandbox; the documented deployment has agents with shell access as root (`docs/runtime.md:11`). Batty's `bash`, `write` and `edit` tools operate with the service account's rights. Rill's workspace tools and Bubblewrap/Bash restrictions (`docs/architecture.md#implementation-boundaries`) are stricter and should remain so.
- **The browser, cloud-browser and site-function stack.** Dedicated Linux UID provisioning, Patchright, Chromium sandbox tests, Xvfb/FFmpeg H.264 streaming, SSH SOCKS/Tailscale routing, persistent browser profiles, systemd DynamicUser site units and a privileged broker are product-scale commitments. Rill's roadmap does not need a browser or hosted sites in the near term; copying this code would add a large maintenance and security surface.
- **Global MCP configuration and MCP-through-codemode.** Batty uses one global MCP file, exposes MCP tools only through codemode, and loads internal Pi coding-agent dist modules. Rill's MCP work is launch-scoped, one trusted local server, a public Pi MCP client, and explicit grants. Batty's policy is not a reason to widen Rill's MCP scope. The internal-module dependency is also incompatible with Rill's public-exports rule and version policy.
- **A persistent single-user personal product surface.** Push notifications, passkeys, offline IndexedDB reading, remote pairing, maintenance mode, the Vue PWA, artifacts/sites, and Antigravity quota display are outside Rill's first-release scope. They show what a mature personal-assistant product can become, not a backlog to copy.
- **Pinned versions and a lockfile as the only compatibility guard.** Batty pins Pi packages exactly and has a history of schema/task-version migrations. Rill's [no version pins rule](../../../AGENTS.md) is a deliberate difference; any Pi Durable trial for Rill must test current heads and document the read date rather than adopting Batty's pins.
- **Prompt-only behavior where Rill needs code.** Batty's summary prompt asks the model to preserve what matters, and its docs warn that lexical recall does not understand semantics or whether old advice is current (`docs/runtime.md:65`). Rill's memory and Skill rules require code-enforced provenance, verification and deletion behavior; Batty's prompt rules are evidence of a design gap to avoid, not a guarantee to copy.

## 9. Official sources, permanent links and research limits

The main files read are linked below at commit `6a77815d3c813217979d35aaa0a461b3ba015519`. The repository also has a user-facing [runtime guide](https://github.com/jeffton/batty/blob/6a77815d3c813217979d35aaa0a461b3ba015519/docs/runtime.md) and [operations guide](https://github.com/jeffton/batty/blob/6a77815d3c813217979d35aaa0a461b3ba015519/docs/operations.md).

| Area | Source at fixed commit | What was read |
|:--|:--|:--|
| Product and license | [README](https://github.com/jeffton/batty/blob/6a77815d3c813217979d35aaa0a461b3ba015519/README.md), [package.json](https://github.com/jeffton/batty/blob/6a77815d3c813217979d35aaa0a461b3ba015519/package.json), [LICENSE](https://github.com/jeffton/batty/blob/6a77815d3c813217979d35aaa0a461b3ba015519/LICENSE) | Positioning, dependency versions, Node/pnpm requirements, MIT text. |
| Server entry and runtime | [main.ts](https://github.com/jeffton/batty/blob/6a77815d3c813217979d35aaa0a461b3ba015519/src/server/main.ts), [runtime.ts](https://github.com/jeffton/batty/blob/6a77815d3c813217979d35aaa0a461b3ba015519/src/server/runtime.ts) | Startup, lock, SQLite open, extension installation, stream wrappers, shutdown. |
| Input and client protocol | [session-api.ts](https://github.com/jeffton/batty/blob/6a77815d3c813217979d35aaa0a461b3ba015519/src/server/session-api.ts), [input-receipts.ts](https://github.com/jeffton/batty/blob/6a77815d3c813217979d35aaa0a461b3ba015519/src/server/input-receipts.ts), [API.md](https://github.com/jeffton/batty/blob/6a77815d3c813217979d35aaa0a461b3ba015519/src/client/API.md) | Submission, retention, event stream, rewind/stop/queue operations. |
| Tools and permissions | [tools.ts](https://github.com/jeffton/batty/blob/6a77815d3c813217979d35aaa0a461b3ba015519/src/server/tools.ts), [durable-bash.ts](https://github.com/jeffton/batty/blob/6a77815d3c813217979d35aaa0a461b3ba015519/src/server/durable-bash.ts), [mutation-tools.ts](https://github.com/jeffton/batty/blob/6a77815d3c813217979d35aaa0a461b3ba015519/src/server/mutation-tools.ts), [codemode.ts](https://github.com/jeffton/batty/blob/6a77815d3c813217979d35aaa0a461b3ba015519/src/server/codemode.ts), [mcp-service.ts](https://github.com/jeffton/batty/blob/6a77815d3c813217979d35aaa0a461b3ba015519/src/server/mcp-service.ts) | Tool registration, replay flags, Bash supervisor, file-change receipts, QuickJS, MCP bridge. |
| Orchestration | [orchestration.ts](https://github.com/jeffton/batty/blob/6a77815d3c813217979d35aaa0a461b3ba015519/src/server/orchestration.ts), [orchestration-state.ts](https://github.com/jeffton/batty/blob/6a77815d3c813217979d35aaa0a461b3ba015519/src/server/orchestration-state.ts), [orchestration-workers.ts](https://github.com/jeffton/batty/blob/6a77815d3c813217979d35aaa0a461b3ba015519/src/server/orchestration-workers.ts), [orchestration-delivery.ts](https://github.com/jeffton/batty/blob/6a77815d3c813217979d35aaa0a461b3ba015519/src/server/orchestration-delivery.ts), [orchestration-await-group.ts](https://github.com/jeffton/batty/blob/6a77815d3c813217979d35aaa0a461b3ba015519/src/server/orchestration-await-group.ts), [orchestration-hooks.ts](https://github.com/jeffton/batty/blob/6a77815d3c813217979d35aaa0a461b3ba015519/src/server/orchestration-hooks.ts) | Worker lifecycle, delivery phases, await groups, completion guard, doc definitions. |
| Cron | [orchestration-cron.ts](https://github.com/jeffton/batty/blob/6a77815d3c813217979d35aaa0a461b3ba015519/src/server/orchestration-cron.ts), [cron-schedule.ts](https://github.com/jeffton/batty/blob/6a77815d3c813217979d35aaa0a461b3ba015519/src/server/cron-schedule.ts), [orchestration-lifecycle.ts](https://github.com/jeffton/batty/blob/6a77815d3c813217979d35aaa0a461b3ba015519/src/server/orchestration-lifecycle.ts) | Schedule parsing, timer/arm, transactional admission, retirement. |
| Memory and context | [memory.ts](https://github.com/jeffton/batty/blob/6a77815d3c813217979d35aaa0a461b3ba015519/src/server/memory.ts), [memory-requests.ts](https://github.com/jeffton/batty/blob/6a77815d3c813217979d35aaa0a461b3ba015519/src/server/memory-requests.ts), [memory-compression.ts](https://github.com/jeffton/batty/blob/6a77815d3c813217979d35aaa0a461b3ba015519/src/server/memory-compression.ts), [memory-search.ts](https://github.com/jeffton/batty/blob/6a77815d3c813217979d35aaa0a461b3ba015519/src/server/memory-search.ts), [session-tail.ts](https://github.com/jeffton/batty/blob/6a77815d3c813217979d35aaa0a461b3ba015519/src/server/session-tail.ts), [optchat-spec.md](https://github.com/jeffton/batty/blob/6a77815d3c813217979d35aaa0a461b3ba015519/docs/references/optchat-spec.md) | Tree construction, summarization prompt, view fitting, FTS5, recall, rewind, original spec. |
| Browser and sites | [browser-isolation.ts](https://github.com/jeffton/batty/blob/6a77815d3c813217979d35aaa0a461b3ba015519/src/server/browser-isolation.ts), [browser-headless.ts](https://github.com/jeffton/batty/blob/6a77815d3c813217979d35aaa0a461b3ba015519/src/server/browser-headless.ts), [browser-service.ts](https://github.com/jeffton/batty/blob/6a77815d3c813217979d35aaa0a461b3ba015519/src/server/browser-service.ts), [site-isolation.ts](https://github.com/jeffton/batty/blob/6a77815d3c813217979d35aaa0a461b3ba015519/src/server/site-isolation.ts) | UID-separated Chromium, process ownership, site unit sandbox. |
| External engine | [external-engine.ts](https://github.com/jeffton/batty/blob/6a77815d3c813217979d35aaa0a461b3ba015519/src/server/external-engine.ts), [maintenance-chat.ts](https://github.com/jeffton/batty/blob/6a77815d3c813217979d35aaa0a461b3ba015519/src/server/maintenance-chat.ts) | Antigravity keeper/ACP turn runner, separate maintenance agent. |
| Tests and migration docs | [durable-migration.test.ts](https://github.com/jeffton/batty/blob/6a77815d3c813217979d35aaa0a461b3ba015519/src/server/durable-migration.test.ts), [pi-1.5-migration.md](https://github.com/jeffton/batty/blob/6a77815d3c813217979d35aaa0a461b3ba015519/docs/pi-1.5-migration.md), [operations.md](https://github.com/jeffton/batty/blob/6a77815d3c813217979d35aaa0a461b3ba015519/docs/operations.md) | Real-schema migration fixtures, crash/restart tests, upgrade backup rules, deployment recovery notes. |

**Research limits.**

- This was static reading only. Batty's test suite was not run, no service was started, and no model provider or browser was contacted. Test names and source branches establish intent and existing coverage; they do not establish current pass/fail status or runtime performance.
- The clone was clean and the local HEAD matched the checked commit; no local modification was made. No production database, credentials, session history, or private deployment files were inspected.
- The current README and runtime guide were treated as documentation unless a source path supports them. Statements labeled "Docs" above were not separately reproduced.
- `restart_limit`, Pi Durable schema migration details, stream timeout semantics, and Pause/sleep behavior are partly documented in Pi/Batty docs and exercised by test fixtures; this reading did not execute the SDK to independently verify every boundary.
- The public repository's license is MIT. The archived OptChat specification in `docs/references/optchat-spec.md` records that the original Gist specifies no license; Batty's implementation is its own code, and Rill should not copy unlicensed source text if it ever reuses that design.
- Batty's current commit is from 2026-12-25; later Pi Durable releases or repository commits may change the APIs, task versions, or internal Pi module layout described here. Recheck the fixed commit links when comparing with a newer clone.
