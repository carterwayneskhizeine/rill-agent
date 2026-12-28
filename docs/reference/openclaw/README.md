# OpenClaw

[OpenClaw](https://github.com/openclaw/openclaw) is a self-hosted personal AI assistant platform built around one long-running Gateway process, channel integrations, isolated agents, a plugin system, and a choice of agent runtimes. This note studies the local snapshot at `/root/Code/openclaw-2026.12.21` on 2026-12-28. The snapshot identifies itself as version `2026.12.21` (`package.json:3`), is MIT licensed (`LICENSE`, `package.json:31`), and has no `.git` directory. Its history therefore comes from the repository's `CHANGELOG/` files and documentation, not from local git history.

Before reading, I checked three snapshot files (`package.json`, `src/plugin-sdk/agent-core.ts`, and `docs/concepts/agent-runtimes.md`) against the GitHub tag `v2026.12.21`. They matched, and the tag points to commit `65b513ad40242d1357f02104f3d2a30d1681f6d6`. Links below use that fixed commit. This was a static source review: I did not install OpenClaw, start a Gateway, run its tests, or exercise any channel, provider, sandbox, or migration path. The snapshot is large; I studied the paths listed in section 9 and did not audit every extension.

**How to read the claims**

- **Source** means I read implementation, schema, or a test file in the snapshot. Citations give a path and line or function name.
- **Prompt** means the text is literal prompt content or a prompt-building rule in source.
- **Docs** means the repository's documentation states the behavior. I spot-checked several descriptions against source, but did not verify every documented edge case at runtime.
- **Unverified** means the snapshot alone does not establish it, or I did not run it.

## 1. Project positioning and the version studied

OpenClaw describes itself as an assistant that "runs on your own computer and meets you in the channels you already use" (`README.md:18`). The repository implements a platform rather than one chat loop: a Gateway owns channel connections, sessions, tools, events, and automation; clients and device nodes connect to it; models and agent harnesses are selected through plugin-facing interfaces; and agents have separate workspaces and session stores. The README also states that state, memory, and credentials remain on the user's hardware (`README.md:20`). The default update check is on and can be disabled with `update.checkOnStart: false` (`README.md:22`).

The snapshot is a large monorepo. It contains 198 directories under `extensions/`, 6 Rust crates, about 31,784 TypeScript files under `src/`, and about 18,760 test files across `src/`, `packages/`, and `extensions/`. Those are file counts, including tests, not line counts or a measure of test coverage. The root workspace includes the application, UI, packages, extensions, examples, and tooling (`pnpm-workspace.yaml`). A single Gateway can serve a personal setup or a multi-user setup with roles and shared conversations; the README calls the shared variant a "multiplayer claw" (`README.md:18`).

The principal parts relevant to this study are:

- **Gateway and channels:** `src/gateway/`, `src/auto-reply/`, `src/routing/`, and channel plugins under `extensions/`.
- **Agent runtimes:** the built-in OpenClaw harness, plugin harnesses, CLI backends, and external ACP agents (`docs/concepts/agent-runtimes.md`).
- **Embedded harness internals:** `src/agents/embedded-agent-runner/`, `src/agents/sessions/`, and workspace packages `packages/agent-core`, `packages/llm-core`, and `packages/ai`.
- **Long-lived state and memory:** per-agent SQLite schemas, the shared Gateway state schema, memory files, memory search, standing intents, cron, subagents, and Skills.
- **Safety and extension points:** plugin registration, tool policy, permission modes, exec approvals, and sandbox backends.

## 2. Relationship to Pi

OpenClaw is not a small wrapper around Pi, and it is not simply a renamed Pi application. It grew out of a Pi-based embedded runtime, then copied that runtime into its own packages and kept a standalone platform around it. The evidence is a sequence of changelog entries, the current dependency graph, and the current import paths.

| Release evidence | What changed |
|:--|:--|
| `CHANGELOG/2026.1.12.md:57` | Dependencies bumped Pi packages to 0.45.3 and refreshed a patched `pi-ai`. |
| `CHANGELOG/2026.2.1.md:9`, `:38` | Updated `pi-ai` and aligned the embedded runner with `pi-coding-agent` API changes. |
| `CHANGELOG/2026.2.21.md:103` | Bumped `@mariozechner/pi-agent-core`, `pi-ai`, `pi-coding-agent`, and `pi-tui` to 0.54.0. |
| `CHANGELOG/2026.3.13.md:11` | Bumped the same four Pi packages to 0.58.0. |
| `CHANGELOG/2026.4.20.md:62` | Renamed embedded Pi compaction events to stay aligned with `pi-coding-agent` 0.66.1. |
| `CHANGELOG/2026.5.22.md:29` | "Internalize the former Pi agent runtime into OpenClaw, remove legacy package dependencies, and keep Pi-named SDK aliases only as deprecated plugin compatibility." |

At the studied version, the root manifest depends on exactly one Earendil package, `@earendil-works/pi-tui` version 1.4.0 (`package.json:2499`). A repository search for `@earendil-works/*` imports found only `pi-tui`; no source or extension imported `pi-ai`, `pi-agent-core`, or `pi-coding-agent`. The upstream notice still records the origin: "Portions of OpenClaw were adapted from Pi / pi-mono," and OpenClaw also depends on `pi-tui` (`THIRD_PARTY_NOTICES.md:111-119`).

The internalized pieces are in workspace packages:

- `packages/agent-core` is a **private** package named `@openclaw/agent-core` (`packages/agent-core/package.json:2-4`). It contains `Agent` (`packages/agent-core/src/agent.ts:109`), `runAgentLoop` (`packages/agent-core/src/agent-loop.ts:84`), streaming response handling (`packages/agent-core/src/agent-stream-response.ts:151`), and tool-call execution (`packages/agent-core/src/agent-loop-tool-execution.ts:89`).
- `packages/llm-core` is another private package, `@openclaw/llm-core`, providing shared model contracts (`packages/llm-core/package.json:2-4`).
- `packages/ai` is the public MIT package `@openclaw/ai` at version 2026.12.21. It contains reusable provider adapters and streaming primitives (`packages/ai/README.md:3-21`, `packages/ai/package.json:2-18`).
- The compatibility surface is `src/plugin-sdk/agent-core.ts`. It imports the local `packages/agent-core/src/agent.js` and `packages/llm-core` instead of an external Pi package, exports `openClawAgentCoreRuntime` (`:15`), subclasses the internal `Agent` (`:33-35`), and re-exports `runAgentLoop` (`:39`). Its old `compact()` and `generateSummary()` methods now throw `PluginCapabilityRemovedError` and point callers to Gateway `sessions.compact` or a context-engine plugin (`:43-55`). That is a compatibility shim, not the active Compaction implementation.

OpenClaw still has ways to use Pi outside its embedded runtime. The ACP setup documentation lists Pi as an external coding agent target (`docs/tools/acp-agents-setup.md:178`), and the Radius provider documentation describes a gateway for Pi-compatible clients (`docs/providers/radius.md`). Those are integrations with an external Pi process or protocol, not dependencies of the OpenClaw agent loop.

The conclusion is: the embedded agent loop and its compaction-related pieces descend from Pi, with MIT attribution retained; OpenClaw then built its own Gateway, session controller, session storage, system-prompt builder, tool policy, Skills, memory, cron, subagents, permissions, and plugin platform around it. The current snapshot neither imports the former Pi agent packages nor runs them as the built-in runtime.

## 3. Core code and runtime flow

A chat message follows one path through routing, an agent attempt, the internal agent loop, tool execution, and durable session writes. Subagents, cron jobs, and other entry points reuse the same embedded runner with a different session and admission path.

1. **Channel input reaches the reply dispatcher.** A channel plugin receives a message and hands it to `dispatchInboundMessage` in `src/auto-reply/dispatch.ts:187`. The reply-side runner is in `src/auto-reply/reply/agent-runner-execution.ts:805`, with the agent-run entry in `src/auto-reply/reply/agent-runner-run.ts:91`. Routing follows host configuration rather than a model choice (`docs/channels/channel-routing.md:10-13`).

2. **The Gateway selects an agent and session key.** `resolveAgentRoute` (`src/routing/resolve-route.ts:462`) applies bindings, accounts, peers, channels, and fallbacks; `buildAgentSessionKey` (`src/routing/resolve-route.ts:332`) builds the session key. The docs distinguish a channel, account, agent, and session key (`docs/channels/channel-routing.md:15-22`) and describe session key shapes with a DM main session by default (`docs/channels/channel-routing.md:39-45`).

3. **The runtime layer chooses how the agent executes.** The runtime docs separate model provider, model, agent harness, and channel (`docs/concepts/agent-runtimes.md:110-161`). The built-in path calls `createOpenClawAgentHarness()` and returns an `AgentHarnessV2` (`src/agents/harness/builtin-openclaw.ts:84`). Its `runAttempt` dynamically loads the embedded runner.

4. **An embedded attempt prepares context.** `runPreparedEmbeddedLoop` (`src/agents/embedded-agent-runner/run-loop.ts:75`) calls `prepareAndDispatchEmbeddedRunAttempt` (`src/agents/embedded-agent-runner/run/run-attempt-dispatch.ts:70`). That reaches `runEmbeddedAttempt` (`src/agents/embedded-agent-runner/run/attempt.ts:82`), the owned wrapper (`:125`), and the execution phase (`:533`). The attempt builds the system prompt with `buildAttemptSystemPrompt` (`src/agents/embedded-agent-runner/run/attempt-system-prompt.ts:14`), resolves tools with `assembleOpenClawCodingTools` (`src/agents/agent-tools.assembly.ts:86`), loads prior history, and checks whether Compaction is due before the request. `promptActiveSession` calls the session's `prompt` under an owned transcript write (`src/agents/embedded-agent-runner/run/attempt-execution-phase.ts:140`), after `prepareEmbeddedAttemptHistory` (`:101-105`).

5. **`AgentSession` wraps the internal `Agent` and starts the loop.** `createAgentSession` (`src/agents/sessions/sdk.ts:105`) constructs the internal `Agent` with a session stream function from `createSessionStreamFn` (`src/agents/sessions/session-stream.ts:44`). `AgentSession` extends its compaction class and subscribes to agent events (`src/agents/sessions/agent-session.ts:34-45`). `runAgentPrompt` (`src/agents/sessions/agent-session-prompting.ts:135`) calls `runPreparedAgentLoop(() => this.agent.prompt(messages))` (`:144`), and `runPreparedAgentLoop` (`:167`) establishes the write context. The underlying `Agent.prompt` (`packages/agent-core/src/agent.ts:304-306`) enters `runAgentLoop` (`packages/agent-core/src/agent-loop.ts:84`) and `runLoop` (`:138`).

6. **The model request streams through a provider adapter.** `streamAgentResponse` (`packages/agent-core/src/agent-stream-response.ts:151`) prepares the system prompt and LLM context, then calls the configured stream function. For a session, `createSessionStreamFn` resolves the model's authentication through the model registry and calls `modelRegistryRuntime.llmRuntime.streamSimple` (`src/agents/sessions/session-stream.ts:82`). The runtime wrapper is in `src/llm/stream.ts`, with `stream` (`:99`) and `streamSimple` (`:131`), and the provider adapters live in `@openclaw/ai`.

7. **Tool calls pass through policy and execution before the next model decision.** The agent loop identifies tool calls and executes them in `executeToolCalls` (`packages/agent-core/src/agent-loop.ts:456`) and `executeToolCallGroups` (`:540`). Before a call, `prepareToolCall` (`:805`) and `validateToolCall` (`:852`) validate it, while the embedded tool path applies `applyToolPolicyPipeline` (`src/agents/tool-policy-pipeline.ts:117`) and `runBeforeToolCallHook` (`src/agents/agent-tools.before-tool-call.policy.ts:87`). A tool implementation is invoked in `packages/agent-core/src/agent-loop-tool-execution.ts:276` (`prepared.tool.execute`). Results return to the message list and the loop repeats until the model produces a final reply. The agent loop has its own steering, followup, abort, and tool-repeat handling; the host adds model retry and failover around it.

8. **Events are persisted as the turn runs.** `AgentSession.handleAgentEvent` (`src/agents/sessions/agent-session-base.ts:289`) serializes message and extension events with `runWithSessionWriteSettlement` (`:299-304`). `handleAgentEventUnlocked` (`:313-407`) persists custom, user, assistant, and tool-result messages through `persistAgentSessionMessage` (`:387`) and emits the user event after persistence (`:399-401`). The session manager chain starts at `SessionManager` (`src/agents/sessions/session-manager.ts:135`) and writes through its persistence/append layers (`src/agents/sessions/session-manager-persistence.ts:81`). The per-agent schema stores session incarnations in `session_windows`, deliveries in `conversation_deliveries`, and transcript rows in `transcript_events` with a per-session sequence number (`src/state/openclaw-agent-schema.sql:141-172`, `:224`, `:450-466`).

9. **The result returns to the channel.** The embedded attempt returns its final reply to the reply runner, which turns it into the channel's outbound message. Reply routing returns to the originating channel (`docs/channels/channel-routing.md:10-13`). The same runner is used by scheduled jobs and subagents, but their sessions and admission rules differ, described below.

## 4. Key mechanisms

### 4.1 Gateway, channels, agents, and runtimes

The Gateway is the long-lived control plane. It owns sessions, tools, events, channel connections, cron, and client connections (`README.md:72`); `startGatewayServer` is in `src/gateway/server.ts:66`. Channels are plugins with per-account configuration and inbound routing. Agents are isolated workspaces plus a session store. Bindings select which agent and session receive an inbound conversation. The routing docs call the agent an isolated workspace plus session store and the session key the bucket for context and concurrency (`docs/channels/channel-routing.md:21-22`).

A model and a harness are separate choices. OpenClaw can run its embedded harness, a plugin harness such as a Codex or Copilot harness, a CLI backend such as `claude-cli`, or an external ACP agent. `docs/concepts/agent-runtimes.md` describes runtime ownership and selection. Model failover is layered on top: same-model temporary retries first, then auth-profile rotation, then a configured model fallback chain (`docs/concepts/model-failover.md:11-15`). A fallback does not change the selected model; some failures skip retry or fallback steps (`docs/concepts/model-failover.md:32-35`). Auth profiles live per agent, while the shared runtime and session records live in the Gateway or agent stores.

### 4.2 Sessions, queues, and crash-safe writes

A session key is not the same thing as a stored session ID or a backend attempt. The session controller owns "which turn may use a session next" and coordinates accepted input, the active operation, admission barriers, stop, and mutation ordering (`docs/concepts/session-controller.md:10-22`, `:57-60`). The implementation is under `src/sessions/session-controller.*`; the docs name `src/sessions/session-controller.mailbox.ts`, `src/sessions/session-controller.admission.ts`, `src/sessions/session-controller.lifecycle.ts`, `src/sessions/session-controller.stop.ts`, and `src/sessions/session-controller.watchdog.ts` as separate owners (`docs/concepts/session-controller.md:28-49`).

Only one turn uses a session at a time. Queue modes differ in what happens to new input while a turn is active (`docs/concepts/queue.md:45-52`):

- `steer` injects guidance into the active run, including while tools run.
- `followup` queues a separate turn after the current one.
- `collect` merges compatible messages into one followup turn.
- `interrupt` aborts the active run and starts the newest message.

Defaults are documented as `steer` (except Slack DMs, which default to `followup`), a 500 ms debounce, a cap of 20, and `drop: "summarize"` (`docs/concepts/queue.md:33-39`). Accepted input has independent durable custody; the process-local mailbox is not the only record (`docs/concepts/session-controller.md:15-21`). After a graceful restart, a running root session gets one ordinary resume input, and accepted unconsumed user inputs follow in order under their senders' current authority (`docs/concepts/queue.md:62`). A restart does not replay the old execution, and OpenClaw explicitly says external effects are not guaranteed exactly once (`docs/gateway/restart-recovery.md:11-16`).

The store uses SQLite. `session_windows` records a session key, stored session ID, previous ID, a reset/rollover/fork/rewind/recovery/compaction reason, scope, model and harness information, parent/spawning information, status, and channel/account/conversation links (`src/state/openclaw-agent-schema.sql:141-172`). `transcript_events` stores an event per session sequence, with an uncompressed `event_json` or zstd-compressed `event_zstd` payload and checks on byte counts (`:450-466`). A session writer claims `activeWriterRunId`; operations validate the expected writer before changing a session entry (`src/config/sessions/session-entry-patch-operation.ts:299-352`, `src/config/sessions/session-turn-predicate.ts:55`). The Gateway's state-directory lock prevents a second Gateway or an agent `--local` process from using the same state at once (`docs/concepts/agent-loop.md:54`; I did not run the lock).

The transcript also supports archived history. `session_transcript_archives` is a separate table (`src/state/openclaw-agent-schema.sql:503+`), and transcripts older than what the model needs remain available for search and history tools. Compaction changes the context sent to the model, not the saved transcript (`docs/concepts/compaction.md:10-12`).

### 4.3 System prompt, context assembly, Compaction, and context engines

The system prompt is assembled in sections, not as one fixed template. `buildAgentSystemPrompt` (`src/agents/system-prompt.ts:734`), `buildAgentSystemPromptParts` (`:738`), and `measureAgentSystemPromptSections` (`:746`) build section lists. Renderers include identity ("You are a personal assistant running inside OpenClaw." at `:472`), communication guidance, interaction and execution guidance, promised work, runtime context, workspace, bootstrap, reasoning format, project context, tooling, workflow hints, and Skills and memory sections (`:471-505`). Skills are rendered through `buildSkillsSection` (`:387-396`); memory sections come from `buildMemoryPromptSection` and `buildWorkspaceMemoryPromptSection` (`:397-410`). Context files are prepared and filtered by active project scope (`:423-434`), and the bootstrap section can report truncation (`:435-442`). Configured prompt customization is applied through the system-prompt config wrappers (`src/agents/system-prompt-config.ts:115-119`). Stable-prefix content is hashed so changes can invalidate prompt caching (`:443-456`).

Compaction is a checkpointing system for the model's view. Source constants define the exact nine order-preserving headings: `Goal`, `Pending asks`, `In progress`, `Next`, `Done`, `Decisions`, `Constraints`, `Exact identifiers`, and `Unverified` (`src/agents/sessions/compaction/checkpoint.ts:65-75`). The checkpoint budget is 6,000 tokens, with a 1.5x rewrite tolerance (`:62-63`). A recovery footer tells the model to use `sessions_search`, then `sessions_history` with `includeTools: true`, rather than guess (`:82-83`, `withCheckpointRecovery` at `:91`). `buildCheckpointInstruction` (`:245-289`) instructs the model to update an existing checkpoint in place and to keep exact identifiers exact; `runCheckpointCompaction` is in the same file at `:838`. Recent messages are kept verbatim for at least `keepRecentTokens` (20,000 by default), and user messages are cited and then included word for word (`docs/concepts/compaction.md:70-76`).

The trigger is the smaller of 85% of the context window and the window minus the output reserve. `resolveCompactionThreshold` computes `Math.min(contextWindow - reserveTokens, floor(contextWindow * 0.85))` (`packages/ai/src/utils/compaction-threshold.ts:1-12`). Compaction also runs before the 80% history-load guard, on `/compact`, after one provider "too large" rejection, and for an idle session of at least 150,000 tokens (`docs/concepts/compaction.md:30-38`). A failed first checkpoint gets one rewrite; if the separate summary request also fails, no checkpoint is written and the existing history is left alone (`docs/concepts/compaction.md:84-88`). A checkpoint can be marked `qualityDegraded` when validation finds a problem such as an unknown cited message or omitted old messages (`docs/concepts/compaction.md:90-103`). Before Compaction, a memory flush may ask the agent to save durable notes (`docs/concepts/compaction.md:47`, implemented with `buildMemoryFlushPlan` in `extensions/memory-core/src/flush-plan.ts:48`; the flush session exposes only `read` and append-only `write`, per `docs/gateway/permission-modes.md:25`).

Context engines are a pluggable boundary for context assembly and compaction. The type definitions include `AssembleResult`, `CompactResult`, `IngestResult`, `BootstrapResult`, and `ContextEngineInfo` (`src/context-engine/types.ts`). Registration and selection are in `src/context-engine/registry.ts:362`, `:454`, `:694` and `src/context-engine/registry-selection.ts:13`; `docs/concepts/context-engine.md` describes the lifecycle. The default behavior remains the built-in checkpoint system. Older compaction code in `packages/agent-core/src/harness/compaction/compaction.ts:36-40` keeps different defaults and an older heading shape; the active built-in session Compaction is the `src/agents/sessions/compaction/checkpoint.ts` path. Do not infer the current heading list from the older agent-core prompt alone.

### 4.4 Memory

The default Memory Core plugin uses plain Markdown files in the agent workspace plus a SQLite index. The tier model is documented explicitly (`docs/concepts/memory-architecture.md:53-60`):

- `Instructions`: `AGENTS.md` and workspace instruction files, written by humans.
- `Curated core`: `MEMORY.md` and `USER.md`, written by authorized workspace edits and injected at eligible session starts with a budget.
- `Episodic`: `memory/YYYY-MM-DD.md` daily notes and session transcripts, retrieved on recall rather than loaded at session start.
- `Prospective`: standing intents and cron jobs, injected only when triggered.

The SQLite schema supports this with source, chunk, recall-metadata, provenance, origin, tombstone, embedding-cache, and index-state tables. `memory_index_chunk_recall_metadata` stores importance from 1 to 10, trigger phrases, and a project key (`src/state/openclaw-agent-schema.sql:753-759`); `memory_index_chunk_provenance` stores an origin class from `owner`, `agent`, `untrusted`, or `system`, a session kind, and an observed timestamp plus supersession key (`:761-768`). The memory architecture doc says origin labels live in columns written by classification code, never parsed from the model's prose (`docs/concepts/memory-architecture.md:276-287`). The `MEMORY.md`/`USER.md` files and daily notes are the readable store; the SQLite entries let search and provenance survive edits and restarts.

Recall has a cheap default lane and an escalation lane. The default lane uses pre-generated triggers and hybrid search: `memory_search` finds chunks, and `memory_get` reads a selected result (`extensions/memory-core/src/memory-tool-contract.ts:107-140`). Search runs embedding and keyword paths and merges rankings with recency and importance (`docs/concepts/memory-search.md:10-12`, `:40-49`; embeddings providers and tuning are documented in the same file and `docs/reference/memory-config.md`). The active-memory plugin adds a blocking recall subagent only when `hasRecallIntent` is true and the rule lane has no strong trusted hit (`extensions/active-memory/escalation.ts:113-127`, `extensions/active-memory/recall.ts:421`; `docs/concepts/active-memory.md:10-15`). The docs say ordinary replies avoid that model call.

Event-conditioned memory is stored as a standing intent in the owning agent's database (`docs/concepts/standing-intents.md:10-12`). The `standing_intents` table holds an intent key, description, trigger keywords and embedding, channel/sender scope, creator, lifecycle status from `pending`, `armed`, `fired`, `done`, `cancelled`, or `expired`, expiry, `max_fires`, `fire_count`, a 24-hour default cooldown, and source session (`src/state/openclaw-agent-schema.sql:803-815`). The memory-core plugin registers the `intent` tool, the standing-intent service, and a `before_prompt_build` hook that matches intents before the prompt is built (`extensions/memory-core/index.ts:210-240`). Matching is driven by fixed code, not a model call; the docs describe default cooldown, fire budget, expiry, and per-turn injection limits (`docs/concepts/standing-intents.md:41` and surrounding sections).

Deletion is tracked rather than inferred. `openclaw memory forget` removes tracked entries and records session IDs as forgotten so later indexing does not restore them (`docs/concepts/memory-provenance.md:12`). `forgetMemoryEntries` is in `extensions/memory-core/src/memory-forget.ts:86`; `markMemoryForgotten` and `purgeForgottenMemory` are in `extensions/memory-core/src/memory-forget-kernel.ts:35-50`. The docs are explicit about what forget does **not** erase: original transcripts and archives, reminders, untracked older memories, arbitrary freeform edits, paraphrases and exports, other plugins, and other agents (`docs/concepts/memory-provenance.md:133-158`). That distinction is important when comparing this with a stronger deletion promise.

The former "Dreaming" feature is not part of the studied version. `docs/concepts/memory.md:356-369` says Dreaming was removed after stable `2026.12.15` and beta `2026.12.18-beta.1`; upgrade cleans recognized machine files and retired SQLite records, while preserving ordinary memory files. There is no replacement Dreaming plugin installed automatically.

### 4.5 Skills and Skill Workshop

Skills are directories with a `SKILL.md` and YAML frontmatter. Discovery checks up to 6 levels under a root, stops below a directory containing `SKILL.md`, takes the name from frontmatter or the directory, and reports and skips invalid files (`docs/tools/skills.md:55-59`). Duplicate names resolve by source priority: workspace skills, project agent skills, personal agent skills, managed/local skills, Workshop skills, bundled/custodian skills, then extra directories and plugin skills (`docs/tools/skills.md:34-45`). A skill's allowlist is described as a selection boundary, not a shell authorization boundary (`docs/tools/skills.md`, allowlist sections). Source helpers for discovery and visibility are in `src/skills/discovery/status.ts:163`, `:213`, `:337`, and the lookup helpers in the same file; library services are in `src/skills/library/service.ts:79` and `:177`.

Skill Workshop, a bundled plugin, lets the agent write learned skills while keeping version history. A turn can patch a skill it just used; a background review runs after 10 accumulated model iterations; `/learn` requests learning immediately; a Control UI button can review history; unused learned skills are archived after 30 days, and a daily "skill diet" shortens one oversized learned skill (`docs/tools/skill-workshop.md:46-64`). The default background mode is `auto`; `propose` saves drafts and `off` disables automatic changes (`docs/tools/skill-workshop.md:115-118`; config default in `extensions/skill-workshop/src/config.ts:26`). Each change restores the previous version and can be undone; undo itself saves the current copy first so an undo can be undone (`docs/tools/skill-workshop.md:71-113`). The review service is `runSkillExperienceReview` (`extensions/skill-workshop/src/experience-review.ts:22`), undo is `undoWorkshopReview` (`extensions/skill-workshop/src/review-undo.ts:156`), version snapshots are in `extensions/skill-workshop/src/skill-versions.ts:48-114`, and unused archival is in `extensions/skill-workshop/src/unused-archive.ts:27`. Up to 50 drafts per agent are allowed, read-only sessions cannot save or patch, and a background review uses the foreground provider/model with no fallback or retries and no replay after a failed or interrupted review (`docs/tools/self-learning.md`; implementation paths under `extensions/skill-workshop/src/`).

Self-learning is therefore implemented, not just described: it patches files, stores revisions, and supports undo. It is also deliberately bounded by session type: the review is skipped on cron, heartbeat, hook, subagent, memory, and incognito sessions, and a review must view a skill before patching or archiving it (`docs/tools/self-learning.md`; `extensions/skill-workshop/src/experience-review.ts`). The write path is `installSkill` (`src/skills/lifecycle/install.ts:408`) and the skill-authoring validation/write/commit helpers (`src/skills/lifecycle/skill-authoring.ts:173`, `:220`, `:269`).

### 4.6 Cron, background work, subagents, goals, and standing orders

**Cron and automations.** The scheduler runs inside the Gateway process, not inside the model, and the Gateway must be running for jobs to fire. Job definitions, state, and run history are in shared SQLite, so restarts keep schedules (`docs/automation/cron-jobs/how-it-works.md:14-17`). The schema defines `cron_jobs` (`src/state/openclaw-state-schema.sql:1458-1478`), `cron_run_receipts` (`:1483-1514`), `cron_job_scratch` (`:1538`), and a delivery queue (`:1553`). `CronService` is in `src/cron/service.ts:39`; the scheduler actor starts at `src/cron/service/scheduler-actor.ts:175`; the isolated agent turn is `runCronIsolatedAgentTurn` (`src/cron/isolated-agent/run.ts:109`); run recovery is `recoverCronRuns` (`src/cron/service/run-recovery.ts:10`); and timeout execution is in `src/cron/service/timer-job-runner.ts:236` and `:589`.

The documented execution rules matter more than the cron syntax. The Gateway limits concurrency to 8 jobs, with up to 16 when at least 1 GiB is free; provider rate limits can withhold extra slots; per-run deadlines default to 60 minutes for isolated agent turns, 10 minutes for commands, and 5 minutes for scripts; overdue agent jobs are rescheduled at startup rather than replayed; missed slots use a catch-up policy; and deferred jobs retry with backoff (`docs/automation/cron-jobs/how-it-works.md:27-44`). Delivery is recorded separately from execution. On restart, a recorded terminal result is restored without rerunning the payload or delivery; otherwise the run is marked interrupted with delivery `Unknown`. A time-scheduled agent job interrupted before delivery gets one automatic retry; a detached run interrupted by a graceful restart resumes its recorded session once; an abrupt crash gets a fresh retry but the agent is told to reconcile prior work and tool effects are not guaranteed exactly once (`docs/automation/cron-jobs/how-it-works.md:48-57`). Isolation also closes browser tabs/processes for the `cron:<jobId>` session, waits for subagents, and collects background command results through `sessions_yield` (`docs/automation/cron-jobs/how-it-works.md:38-44`).

**Subagents.** A subagent runs in its own session, `agent:<agentId>:subagent:<uuid>`, and by default announces its result to the requester (`docs/tools/subagents.md:26-34`). Isolated context is the default; `context: "fork"` copies the requester's current transcript (`docs/tools/subagents.md:41-46`). A child does not receive session or message tools by default (`docs/tools/subagents.md:34`). `spawnSubagentDirect` is in `src/agents/subagents/spawn/subagent-spawn.ts:70`; depth policy is in `src/agents/subagents/spawn/subagent-depth-policy.ts:20-56`; lifecycle persistence is `commitSubagentLifecycleMutation` (`src/agents/subagents/registry/subagent-registry-lifecycle-persistence.ts:18`); completion handling is in `src/agents/subagents/registry/subagent-registry-completion.ts:25-130`; and the announce flow is `runSubagentAnnounceFlow` (`src/agents/subagents/announce/subagent-announce.ts:143`).

The operation docs set the concurrency and nesting limits (default 8 concurrent children per spawning session, 5 children per agent, 5 nesting levels; Swarm caps differ), a 2-hour stale-run window, delivery backlog warnings, and 7-day suspension expiry (`docs/tools/subagents/operations.md`). A graceful shutdown cancels children and marks them for resume under the requester's current authority; an abrupt crash does not resume a child, and a saved final answer is delivered as complete only if it was complete, otherwise the outcome is recorded as interrupted/unknown and the external worker must inspect effects before retrying (`docs/tools/subagents/operations.md`; `docs/gateway/restart-recovery.md:43-44`). Parent Stop cancels hidden children; visible child chats stop separately. These semantics are implemented through the registry, completion, and announce modules, with tests under `src/agents/subagents/`.

**Goals and workboard.** `/goal` is a per-session durable objective, not a task queue. Its status can be active, paused, blocked, budget-limited, usage-limited, or complete, and its token budget counts settled tokens; automatic continuation runs in built-in chat and supported Codex sessions (`docs/tools/goal.md`). Workboard is an optional plugin disabled by default; it provides card and session boards linked to tasks, runs, and sessions, and its docs describe bounded recovery that does not replay an unknown in-flight operation (`docs/plugins/workboard.md`). Neither is a general replacement for the Gateway's cron and subagent records.

### 4.7 Tools, MCP, Tool Search, and Code Mode

`assembleOpenClawCodingTools` (`src/agents/agent-tools.assembly.ts:86`) builds the "OpenClaw coding tools" surface: core file and shell tools, channel and session tools, plugin tools, and MCP tools. It sets the containment root from sandbox, permission, or coding root (`:177`), attaches memory-flush restrictions, sets the tool-search mode, and applies tool policy. The policy pipeline is `applyToolPolicyPipeline` (`src/agents/tool-policy-pipeline.ts:117`); the hook and approval wrapper is `runBeforeToolCallHook` / `runBeforeToolCallHookForRun` (`src/agents/agent-tools.before-tool-call.policy.ts:71`, `:87`). The `exec` tool is created in `src/agents/bash-tools.exec-run.ts` (`createExecTool` at `:105`, tool name `"exec"` at `:166`); it supports background execution, timeouts, safe binaries, and approvals (docs/tools/exec.md and docs/tools/exec-approvals.md).

MCP is implemented as a client and also as a server. The client has stdio, SSE, and streamable HTTP support, include/exclude filters, OAuth, timeouts, schema handling, `instructionsHint`, discovery waits, and reconnect backoff; an authentication failure hides that server's tools until sign-in or configuration reload, and remote schema URLs are not fetched (`docs/tools/mcp.md`). Sources include `createMcpStdioClient` (`src/agents/mcp-stdio-client.ts:50`), `SessionMcpClient` (`src/agents/mcp-tool-call.ts:30`), `createSessionMcpRuntimeManager` (`src/agents/agent-bundle-mcp-manager.ts:56`), and `createSessionMcpRuntime` (`src/agents/agent-bundle-mcp-runtime.ts:69`). MCP tools pass through the same tool policy, approval, and before-tool-call path as built-in tools; the docs also describe approval grants. OpenClaw can serve its own tools to external agents through `src/mcp/tools-stdio-server.ts` and expose channel conversations through `src/mcp/channel-server.ts`. MCP servers can declare tool metadata and instructions, but tools do not escape the host tool policy.

Tool Search is the large-catalog path. For embedded and Copilot runs, when `tools.toolSearch` is unset, it is on by default: the model sees a bounded directory of trusted tool names, `tool_search`, `tool_describe`, and `dispatch_action`, plus direct-only core tools. Policy is applied before selectors, and selectors are presentation, not authorization (`docs/tools/tool-search.md:11-21`, `:46-60`). The implementation entry is `createToolSearchTools` (`src/agents/tool-search.ts:326`). The directory is limited to 18,000 characters and reused while the catalog is unchanged, preserving the cache-stable prefix (`docs/tools/tool-search.md:48-51`).

Code Mode is a separate, experimental feature: in active runs the model sees `exec`, `wait`, and direct-only tools, and writes a small JavaScript program that searches, describes, and calls hidden tools (`docs/tools/code-mode.md:12-25`). The Node executor uses `node:vm` in a worker thread for trusted execution and is explicitly **not** a security boundary; the bundled QuickJS executor provides hardened guest isolation, and both route calls through the same Gateway tool bridge for permissions and approvals (`docs/tools/code-mode.md:45-50`). Code Mode's default mode is `"auto"` and only engages for models marked as preferred (`docs/tools/code-mode.md:19-25`). The tool-calling behavior is implemented, but it should be treated as experimental or opt-in when comparing designs.

### 4.8 Permissions, approvals, sandbox, and memory safety

Session permission modes are a filesystem-boundary and exec-review policy. In `docs/gateway/permission-modes.md:12-23`:

- `read-only` reads under the session root and omits managed mutation tools; exec is denied.
- `guarded` allows reads and writes under the root; exec may be escalated with human approval after the allowlist.
- `workspace` allows reads and writes under the root; an LLM reviewer can allow, deny, or ask a human.
- `full` has unrestricted file access and no escalation reviewer.

The session root defaults to the resolved agent workspace, or the selected worktree for managed worktree sessions; reads of aliases are allowed only inside the trusted root, and escaping symlinks or `symlink/..` paths are denied (`docs/gateway/permission-modes.md:46-55`). The mode bounds managed file tools and selects the exec reviewer, but "Exec itself is not confined to `sessionRoot`, except on a runtime that sandboxes its commands" (`docs/gateway/permission-modes.md:23`). `full` requires `operator.admin`; other modes require `operator.write` (`:33`). Plugin tools that run their own commands are not covered by exec rules; the docs warn to leave them out of allowlists when they must not run commands (`:19`).

Sandboxing is off by default and is configured globally or per agent. The Gateway process remains on the host; only tool execution moves into the sandbox (`docs/gateway/sandboxing.md:9`). Supported backends include Docker, Podman, SSH, OpenShell, and Crabbox, with backend-specific pages under `docs/gateway/sandboxing/`. Backend factories and bridge code live in `src/agents/sandbox/` (`backend.ts`, `docker-backend.ts:460`, `fs-bridge.ts:44`, and `config.ts:322` in the docs' source map). The docs call the sandbox "not a perfect security boundary" (`docs/gateway/sandboxing.md:11-13`). Exec approvals are a separate guardrail: effective policy picks the stricter of `tools.exec.*` and approval defaults; approvals bind the working directory, argv, environment, and pinned executable and re-check before launch (`docs/gateway/permission-modes.md:29-31`, `docs/tools/exec-approvals.md`; `resolveExecModePolicy` at `src/infra/exec-approvals-core.ts:119`). There is also an explicit elevated-tool escape hatch (`tools.elevated`). The workspace is a default working area, not by itself a hard sandbox.

Memory safety follows the same "enforce in code, state the residual gap" pattern. Provenance is stored in SQLite columns that model prose cannot set, and the docs group memory poisoning as a structural risk (`docs/concepts/memory-architecture.md:276-287`). Taint from network-marked tool output can propagate through a turn, and Active Memory's escalation is limited by fixed code rules. `memory forget` is bounded and leaves the copies listed above. These controls protect the curated/episodic boundary; they do not turn the workspace or sandbox into complete isolation.

### 4.9 Plugins, deployment, and engineering quality

Plugins load in-process. A plugin registers capabilities synchronously through `register(api)`; registration methods include tools, hooks, HTTP routes, MCP server connection resolvers, channels, gateway methods, services, CLI backends, providers, embedding providers, context engines, agent harnesses, and agent event subscriptions (`src/plugins/api-builder.ts`, docs/plugins/architecture.md). The manifest `openclaw.plugin.json` is parsed without executing plugin code, and a plugin is identified from manifest data before its runtime is loaded (`docs/plugins/manifest.md`, `docs/plugins/architecture.md`). The plugin architecture docs describe a startup inventory, failed-registration rollback, reload drain (20 seconds by default, or 10 minutes with `--wait`), candidate startup/cleanup deadlines, and rollback before publication (`docs/plugins/architecture.md:80-127`). The in-process boundary is a trust boundary for installed plugin code; it is not a security boundary against a malicious plugin. Channel plugins, provider plugins, tool plugins, and agent-harness plugins share that model.

The repository includes a Dockerfile and a Compose file with `openclaw-gateway` and `openclaw-cli` services, plus deployment examples for Fly and other hosts under `deploy/` and `docs/install/`. The README advertises native apps for macOS, iOS, Android, Windows, and Linux, and nodes for device capabilities (`README.md:18`, `:74-75`). The codebase has several test layers: test files are spread across `src/`, `packages/`, and `extensions/`; the changelog cites concurrency and recovery fixes; and the cron/subagent/session code has targeted recovery and identity tests (for example `src/cron/service.recovery-identity.test.ts`, `src/cron/service.execution-identity.test.ts`, `src/cron/service.cross-tick-admission.test.ts`, subagent registry completion tests, and session-controller mailbox/restart tests). I did not run these tests. The presence of tests and architecture checks in `package.json` is a quality signal, not proof that this snapshot passes them.

## 5. Architecture and runtime sequence diagrams

The following diagram is a simplified view of the source paths above. It shows the Gateway as the long-lived control plane, with the embedded harness, session store, tool layer, and background services as separate owners.

```mermaid
flowchart LR
  subgraph Clients["Clients and inputs"]
    CH["Channel plugins<br/>Discord, Slack, Telegram, ..."]
    UI["Control UI, CLI, TUI"]
    NODE["Device nodes"]
  end

  subgraph Gateway["Gateway process (host)"]
    WS["Gateway WebSocket / RPC server"]
    ROUTE["Routing and bindings<br/>resolveAgentRoute"]
    CTRL["Session controller<br/>queue and admission"]
    REPLY["Auto-reply runner"]
    SCHED["Cron scheduler<br/>cron_run_receipts"]
    SUBA["Subagent registry<br/>and announce flow"]
    PLUG["Plugin registry<br/>channels, providers, tools"]
    STATE["Shared state SQLite<br/>sessions, cron, deliveries"]
  end

  subgraph Agent["Per-agent execution"]
    HARNESS["Agent harness selection<br/>built-in or plugin"]
    EMBED["Embedded runner<br/>attempt preparation"]
    SESSION["AgentSession<br/>session stream and events"]
    LOOP["Internal Agent loop<br/>packages/agent-core"]
    PROMPT["System prompt builder<br/>skills, memory, project context"]
    POLICY["Tool policy and approvals<br/>before_tool_call hooks"]
    TOOLS["Tools and MCP<br/>files, exec, browser, sessions"]
    DB["Agent SQLite<br/>session_windows, transcript_events<br/>memory index, standing intents"]
  end

  subgraph Providers["Providers and execution"]
    AI["@openclaw/ai<br/>provider adapters"]
    SANDBOX["Optional sandbox<br/>Docker, Podman, SSH, ..."]
    MEM["Memory Core<br/>Markdown + SQLite index"]
    SKILL["Skill Workshop<br/>versions and drafts"]
  end

  CH --> WS
  UI --> WS
  NODE --> WS
  WS --> ROUTE
  ROUTE --> CTRL
  CTRL --> REPLY
  REPLY --> HARNESS
  HARNESS --> EMBED
  EMBED --> PROMPT
  EMBED --> SESSION
  SESSION --> LOOP
  LOOP --> AI
  LOOP --> POLICY
  POLICY --> TOOLS
  TOOLS --> SANDBOX
  SESSION --> DB
  STATE --> SCHED
  SCHED --> REPLY
  SUBA --> REPLY
  PLUG --> ROUTE
  PLUG --> TOOLS
  MEM --> DB
  PROMPT --> MEM
  SKILL --> PROMPT
  REPLY --> CH
```

This sequence follows one ordinary channel turn, with exception handling at the tool boundary. Compaction and memory flush happen before a model request when their thresholds are met; they are omitted from the middle of the diagram to keep the request, tool, and persistence order visible.

```mermaid
sequenceDiagram
  autonumber
  participant Owner as Owner or channel peer
  participant Channel as Channel plugin
  participant Gateway as Gateway
  participant Router as Routing and bindings
  participant Controller as Session controller
  participant Runner as Embedded runner
  participant Session as AgentSession
  participant AgentLoop as Agent loop
  participant Model as Model provider
  participant Tools as Tool policy and tools
  participant Store as Agent SQLite

  Owner->>Channel: send message
  Channel->>Gateway: dispatchInboundMessage
  Gateway->>Router: resolveAgentRoute and session key
  Router-->>Gateway: agentId, session key, route
  Gateway->>Controller: admit input to session
  Controller->>Runner: start prepared attempt
  Runner->>Runner: build system prompt, resolve tools, load history
  opt Compaction threshold reached
    Runner->>Session: run checkpoint compaction and optional memory flush
    Session->>Store: persist checkpoint and transcript events
  end
  Runner->>Session: promptActiveSession
  Session->>AgentLoop: Agent.prompt -> runAgentLoop
  AgentLoop->>Model: streamSimple(system prompt, messages, tools)
  Model-->>AgentLoop: assistant text and tool calls
  alt Tool call requested
    AgentLoop->>Tools: validate call, apply policy, run hook / approval
    Tools->>Tools: execute tool in host or sandbox
    Tools-->>AgentLoop: tool result
    AgentLoop->>Session: emit message events
    Session->>Store: persist user, assistant, and tool-result messages
    AgentLoop->>Model: next request with tool result
    Model-->>AgentLoop: assistant text or more tool calls
  else Final assistant reply
    AgentLoop->>Session: emit turn and final message events
    Session->>Store: persist assistant message and delivery state
    Session-->>Runner: settled turn
  end
  Runner-->>Controller: final reply and outcome
  Controller-->>Gateway: release session and hand off reply
  Gateway->>Channel: route reply back to source chat
  Channel-->>Owner: delivered message
```

## 6. Reusable npm packages and public APIs

The workspace packages are split between a small published surface and many private implementation packages. At the snapshot version, the public packages are MIT licensed. I checked the npm registry on 2026-12-28: `@openclaw/ai`, `@openclaw/gateway-protocol`, `@openclaw/gateway-client`, and the `openclaw` CLI all report latest version `2026.12.22` and MIT. The snapshot is `2026.12.21`, so any package use must compare the published version rather than assume the snapshot version.

| Package | Visibility in snapshot | What it provides | Relevance to Rill |
|:--|:--|:--|:--|
| `@openclaw/ai` | Public, MIT, `2026.12.21` (`packages/ai/package.json:2-18`) | Provider-neutral model API contracts, provider adapters, streaming primitives, transports, diagnostics, and isolated runtime instances. `createLlmRuntime()` and `registerBuiltInApiProviders()` are documented in `packages/ai/README.md:7-21`; no second OpenClaw runtime package is required. Provider ids, credentials, model catalogs, retries, and failover remain application concerns (`README.md:20-21`). | An alternative provider layer, not a replacement Rill needs now. Rill already uses Pi AI through its public packages; adding `@openclaw/ai` would duplicate a provider path and create two model-runtime contracts. |
| `@openclaw/gateway-protocol` | Public, MIT, `2026.12.21` | Gateway protocol types and schemas. | Useful only if Rill later adds a Gateway client or remote UI. Rill is a single-local-process terminal assistant through Phase 3, so this is not an immediate dependency. |
| `@openclaw/gateway-client` | Public, MIT, `2026.12.21` | Client for connecting to an OpenClaw Gateway. | Same as above: a reference for a remote-control protocol, not a current Rill requirement. |
| `openclaw` | Public npm package, MIT, `2026.12.21` | The application, CLI, Gateway, plugins, and bundled extensions. | A full platform to study or run, not a library to embed in Rill. |
| `@earendil-works/pi-tui` | Public, MIT, pinned in OpenClaw to `1.4.0` (`package.json:2499`) | Terminal UI components used by OpenClaw's TUI and Control UI surfaces. | Rill already depends on a Pi TUI path. No OpenClaw change is needed for terminal UI. |
| `@openclaw/agent-core` | Private workspace package, `0.0.0-private` (`packages/agent-core/package.json:2-4`) | Internal Agent class, agent loop, streaming response, tool execution, and compaction helpers. | Not available as a standalone npm dependency in the studied snapshot; copying it would internalize a fork-like dependency. |
| `@openclaw/llm-core` | Private workspace package (`packages/llm-core/package.json:2-4`) | Internal model contracts. | Not reusable as published npm; not a candidate for Rill. |
| `@openclaw/memory-host-sdk`, `@openclaw/plugin-sdk`, `@openclaw/worker-runtime` | Private (`package.json` files under `packages/`) | Internal plugin, memory, and worker APIs. | Reference interfaces for understanding OpenClaw's split, not public Rill dependencies. |

Two OpenClaw APIs are worth reading as design references even though their packages are private or embedded in the app: the `AgentHarnessV2` boundary (`src/agents/harness/types.ts` and `src/agents/harness/builtin-openclaw.ts:84`) and the context-engine interface (`src/context-engine/types.ts`, `src/context-engine/registry.ts:362`, `:694`). They show how OpenClaw keeps the Gateway, harness, provider, and context lifecycle separate. For Rill, the corresponding public API remains Pi's `Agent`, `AgentSession`, tool definitions, and provider interfaces; this snapshot does not supply a reason to replace them.

`@openclaw/ai` is the only OpenClaw package that could plausibly be tried as a standalone provider library if Rill later needed an independent provider adapter for a provider Pi does not support. That would be a new dependency decision, not a consequence of this reading. No package was installed, imported into Rill, or tested here.

## 7. Relevance to Rill

Rill is a local terminal personal assistant whose [Phase 3](../../phase.md#phase-3--tasks-and-coordination) is under way: task records and recovery are done, and background workers, delegation, optional external coding agents and scheduled follow-ups are planned. OpenClaw is a much larger platform, but several of its mechanisms answer questions Rill has already written into its roadmap. The points below are design references, not requirements or dependencies.

**For Phase 2, Step 5 (harness efficiency):**

1. **Treat Compaction as a structured checkpoint, not a free-form summary.** OpenClaw's nine headings make pending requests, exact identifiers, and unverified claims visible rather than hoping a generic summary keeps them. Rill's [Phase 2, Step 5](../../phase.md) explicitly plans to test missed constraints, uncertain tool effects, and repeated calls. The checkpoint format, verbatim user-message retention, one-rewrite rule, and degraded marker are testable hypotheses for Rill's own comparison. Rill should implement its own checkpoint schema with its existing session format and measure it, not import OpenClaw's code.
2. **Keep the saved transcript authoritative and give the model a recovery path.** OpenClaw keeps the full transcript in SQLite, changes only the model's view, and tells the model to search the session before guessing. Rill already keeps session history locally; the useful question is whether the compacted view has a bounded, explicit way to recover an exact detail without throwing away tool output.
3. **Cache-stable context boundaries.** OpenClaw hashes the stable prefix and limits Tool Search's directory to 18,000 characters so the prefix remains reusable when the catalog is unchanged. Rill's Step 5 plans to measure cache use; this is a concrete implementation idea to compare against Rill's system-prompt and tool ordering.
4. **Tool Search and Code Mode are evidence, not a mandate.** OpenClaw defers large schemas behind `tool_search`/`tool_describe`/`dispatch_action`, and its Code Mode has explicit trust warnings and a QuickJS isolated option. Rill's Step 5 says to compare programmatic tool calling only in an isolated trial and not to introduce a JavaScript sandbox solely to match another project. OpenClaw supports the value of that caution: its Node executor is not a security boundary, and its Code Mode is still an optional/experimental path.

**For Phase 3 (tasks, background work, and scheduling):**

1. **One-writer session control and durable input custody.** Before Rill adds background workers, its session persistence needs a way to prevent a foreground turn and a worker from writing the same conversation at once. OpenClaw's separation of session key, stored session incarnation, active run, and backend attempt, plus its writer claim (`activeWriterRunId`) and durable input rows, is a strong reference for a simpler local version. Rill should adopt the invariant, not the multi-process machinery: one admitted turn per session, explicit ownership, and restart-safe input.
2. **Task records with explicit unknown effects.** OpenClaw's cron receipts separate execution from delivery, restore a recorded terminal result without rerunning it, and mark interrupted delivery `Unknown`; an abrupt crash gets a retry with an instruction to reconcile prior work, not a blind replay (`docs/automation/cron-jobs/how-it-works.md:48-57`). Rill's Phase 3 acceptance already says that if the process died during an effect, Rill must verify the effect or report an unknown outcome instead of repeating it ([phase.md](../../phase.md)). OpenClaw is evidence for the shape of the record: task identity, attempt, delivery state, owner identity, and a reconciliation step. It is not evidence that Rill can skip verification of external effects.
3. **Subagent results should arrive as new inputs, not as shared mutable memory.** OpenClaw gives each child its own session and announces a result to the requester; hidden children do not get session/message tools by default, and completion is persisted with lifecycle ownership checks. Rill's Phase 3 worklines similarly needs separate histories and a primary assistant that reports verified results rather than copying a worker's transcript ([phase.md](../../phase.md)). This pattern fits Rill's "task state is not personal memory" rule ([phase.md](../../phase.md)).
4. **Scheduled follow-ups need a scheduler record, not just a timer.** OpenClaw's cron combines stored schedules, run receipts, per-run timeouts, concurrency limits, one automatic retry after certain interruptions, and one-delivery accounting. Rill's Step 5 acceptance is smaller: restart before a due check, one notification, cancellation, bounded retry, and no overlap or duplicate report ([phase.md](../../phase.md)). Rill should take the receipt/unknown-outcome structure and the one-notification goal, while keeping its own simpler local scheduler and stricter duplicate-prevention checks.
5. **Goals and event-triggered intents are distinct from tasks and memory.** OpenClaw separates a session's durable goal, a standing intent, a scheduled cron job, and a work-board card. Rill has already decided that task state is not personal memory ([phase.md](../../phase.md)); this distinction can keep Rill's future task store from absorbing user preferences or conversation summaries.

**For future memory and Skills work:**

- OpenClaw's memory architecture is a useful reference for keeping Markdown files readable while storing searchable chunks and provenance in SQLite. Its closed origin classes, session kind, observed timestamp, supersession key, and tombstones give deletion and trust a concrete data model. Rill should take the questions those fields answer—where did this fact come from, which later fact superseded it, what does forgetting actually delete—without adopting the full plugin or a specific embedding provider.
- OpenClaw's two-stage recall is notable: rule triggers and hybrid search handle the common case, and a model-based recall subagent runs only when fixed code sees a recall question with a weak trusted hit. This is a good example of "use the model where language judgment is needed, keep matching and budgets in code" (`docs/concepts/memory-architecture.md:45-51`).
- Skill Workshop's read-before-write rule, version snapshots, `propose`/draft mode, read-only-session refusal, and undo chain are relevant to Rill's future automatic Skill learning. Rill's existing Skill tool is read-only in Phase 2; OpenClaw shows how much lifecycle machinery a write-capable Skill system needs.

**For permissions and safety:**

- OpenClaw makes the layering legible: session permission mode for managed file tools, exec approvals for commands, optional sandbox for command execution, and a separate provenance/trust model for memory. Its own docs state where each layer stops applying (`docs/gateway/permission-modes.md:19-25`, `docs/gateway/sandboxing.md:9-13`). Rill's workspace grants and restricted tool dispatcher are narrower; the useful habit is to state and test the residual gap rather than claim that a prompt rule or allowlist is a shell boundary.
- OpenClaw's plugin model is explicitly in-process and assumes installed plugin code is trusted. Rill should not copy that plugin surface without deciding how third-party code is trusted.

## 8. Unsuitable implementations and reasons

The following do not fit Rill's current scope or architecture. They are observations about fit, not claims that OpenClaw is wrong for its own goals.

- **The platform breadth.** One Gateway serving 20+ messaging channels, mobile and desktop apps, device nodes, multi-user roles, a Control UI, a plugin marketplace, and shared "multiplayer" sessions is far beyond Rill's single-machine terminal scope. Rill's roadmap explicitly keeps messaging channels and device inputs outside the present scope ([phase.md](../../phase.md)). Borrowing the Gateway model would pull deployment, authentication, pairing, network exposure, and multi-user authorization into a project that is trying to finish a local assistant.
- **Internalizing Pi.** OpenClaw copied the former Pi agent runtime into private workspace packages and retained a compatibility shim (`CHANGELOG/2026.5.22.md:29`, `src/plugin-sdk/agent-core.ts`). That gives OpenClaw control over its loop and compaction, but it also means owning that code through future Pi changes. Rill's architecture deliberately uses Pi's public npm packages ([docs/reference/README.md](../README.md)); duplicating them would add maintenance and lose upstream improvements. The right comparison is Rill's public dependency boundary versus OpenClaw's internalized runtime, not "which code is better."
- **The multiple runtime matrix.** OpenClaw supports its own harness, plugin harnesses, CLI backends, and external ACP agents, with separate permission and restart rules for each (`docs/concepts/agent-runtimes.md`). Rill Phase 3 plans only its own harness plus one optional external coding-agent adapter, currently targeted at MiniMax Code ([phase.md](../../phase.md)). Adopting OpenClaw's runtime-selection surface would create interfaces Rill cannot validate in the planned phases.
- **The size and shape of the state store.** OpenClaw's agent schema includes dozens of tables and indexes for sessions, windows, transcript compression, conversations, deliveries, memory, standing intents, search, and recovery; the shared state schema adds cron, plugin, node, and delivery tables. The session controller and writer claims are valuable patterns, but copying the schema or the multi-process worker/lease design would exceed Rill's needs. Rill should keep a small task/session schema with explicit migrations and test the failure cases in its acceptance scenarios.
- **A guarantee that is weaker than Rill's goal.** OpenClaw explicitly does not guarantee exactly-once external effects after a crash; it records `Unknown`, resumes or retries with a reconciliation instruction, and tells users to inspect history and the recipient (`docs/automation/cron-jobs/how-it-works.md:53`, `docs/gateway/restart-recovery.md:11-16`). Rill's Phase 3 task acceptance requires verifying an effect or reporting unknown rather than repeating it ([phase.md](../../phase.md)); for the scheduled follow-up case it asks for no duplicate report ([phase.md](../../phase.md)). OpenClaw's record design is useful, but its delivery semantics cannot be adopted as a claim that Rill's stronger test already passes.
- **Skill auto-learning applied immediately.** OpenClaw's default Workshop mode can patch learned skills during foreground work and apply background changes with an undo path; `propose` is a setting, not the default (`docs/tools/skill-workshop.md:46-64`, `:115-118`). Rill's Phase 2 Skill system is read-only, and any future automatic learning needs a design that respects the project's proposal and permission rules. Taking OpenClaw's default "learn now, undo later" behavior would conflict with Rill's current safety posture.
- **Memory deletion semantics.** OpenClaw's `memory forget` removes tracked index entries and records tombstones, but leaves transcripts, reminders, freeform edits, paraphrases, other plugins, and other agents (`docs/concepts/memory-provenance.md:133-158`). The data model is useful, but a future Rill memory design must decide its own deletion promise and test each boundary rather than describing forget as complete erasure.
- **Tool Search, Code Mode, and the huge tool catalog.** OpenClaw needs deferred schemas because its platform has many tools and plugins; Rill's tool catalog is small and its Step 5 explicitly says not to add a JavaScript sandbox solely to match another project ([phase.md](../../phase.md)). The Tool Search mechanics and Code Mode executor boundaries are useful research, but they are not justified for Rill at its current size.
- **In-process plugins and plugin tools.** OpenClaw treats installed plugins as trusted code, and its permission-mode docs exclude plugin tools that run their own commands from the managed exec rules (`docs/gateway/permission-modes.md:19`). Rill has no plugin ecosystem and should not gain one without a separate trust decision. A plugin API that silently expands the tool and channel surface would undermine Rill's small, reviewable boundary.
- **Retired or experimental features.** The snapshot contains a retired Dreaming feature with removal logic (`docs/concepts/memory.md:356-369`) and experimental Code Mode paths (`docs/tools/code-mode.md`). Their presence is normal for a large platform, but it is a reminder not to copy a feature just because it exists in `main`; check whether the snapshot labels it active, experimental, or removed.

## 9. Official links, fixed-commit source links, and research limits

**Official material**

- Repository: [github.com/openclaw/openclaw](https://github.com/openclaw/openclaw)
- Documentation: [docs.openclaw.ai](https://docs.openclaw.ai)
- Website: [openclaw.ai](https://openclaw.ai)
- Snapshot: `/root/Code/openclaw-2026.12.21`, version `2026.12.21`, MIT. No `.git`. Local history evidence comes from `CHANGELOG/` and repository docs.
- GitHub anchor: tag [v2026.12.21](https://github.com/openclaw/openclaw/releases/tag/v2026.12.21), commit `65b513ad40242d1357f02104f3d2a30d1681f6d6`. The links below use that commit; I matched three sampled files against it, but did not verify every file in the snapshot.

**Key source references**

| Area | Fixed-commit source |
|:--|:--|
| Version, license, Pi dependency | [package.json:3](https://github.com/openclaw/openclaw/blob/65b513ad40242d1357f02104f3d2a30d1681f6d6/package.json#L3), [package.json:2499](https://github.com/openclaw/openclaw/blob/65b513ad40242d1357f02104f3d2a30d1681f6d6/package.json#L2499), [LICENSE](https://github.com/openclaw/openclaw/blob/65b513ad40242d1357f02104f3d2a30d1681f6d6/LICENSE) |
| Pi internalization history | [CHANGELOG/2026.5.22.md:29](https://github.com/openclaw/openclaw/blob/65b513ad40242d1357f02104f3d2a30d1681f6d6/CHANGELOG/2026.5.22.md#L29), [THIRD_PARTY_NOTICES.md:111-119](https://github.com/openclaw/openclaw/blob/65b513ad40242d1357f02104f3d2a30d1681f6d6/THIRD_PARTY_NOTICES.md#L111-L119) |
| Local agent loop and compatibility shim | [src/plugin-sdk/agent-core.ts:15-55](https://github.com/openclaw/openclaw/blob/65b513ad40242d1357f02104f3d2a30d1681f6d6/src/plugin-sdk/agent-core.ts#L15-L55), [packages/agent-core/src/agent.ts:109](https://github.com/openclaw/openclaw/blob/65b513ad40242d1357f02104f3d2a30d1681f6d6/packages/agent-core/src/agent.ts#L109), [packages/agent-core/src/agent-loop.ts:84](https://github.com/openclaw/openclaw/blob/65b513ad40242d1357f02104f3d2a30d1681f6d6/packages/agent-core/src/agent-loop.ts#L84), [packages/agent-core/src/agent-loop-tool-execution.ts:89](https://github.com/openclaw/openclaw/blob/65b513ad40242d1357f02104f3d2a30d1681f6d6/packages/agent-core/src/agent-loop-tool-execution.ts#L89) |
| Public AI and Gateway packages | [packages/ai/package.json:2-18](https://github.com/openclaw/openclaw/blob/65b513ad40242d1357f02104f3d2a30d1681f6d6/packages/ai/package.json#L2-L18), [packages/ai/README.md:3-36](https://github.com/openclaw/openclaw/blob/65b513ad40242d1357f02104f3d2a30d1681f6d6/packages/ai/README.md#L3-L36), [packages/gateway-protocol/package.json](https://github.com/openclaw/openclaw/blob/65b513ad40242d1357f02104f3d2a30d1681f6d6/packages/gateway-protocol/package.json) |
| Gateway and routing | [src/gateway/server.ts:66](https://github.com/openclaw/openclaw/blob/65b513ad40242d1357f02104f3d2a30d1681f6d6/src/gateway/server.ts#L66), [src/routing/resolve-route.ts:332](https://github.com/openclaw/openclaw/blob/65b513ad40242d1357f02104f3d2a30d1681f6d6/src/routing/resolve-route.ts#L332), [src/routing/resolve-route.ts:462](https://github.com/openclaw/openclaw/blob/65b513ad40242d1357f02104f3d2a30d1681f6d6/src/routing/resolve-route.ts#L462), [src/auto-reply/dispatch.ts:187](https://github.com/openclaw/openclaw/blob/65b513ad40242d1357f02104f3d2a30d1681f6d6/src/auto-reply/dispatch.ts#L187) |
| Embedded runner | [src/agents/harness/builtin-openclaw.ts:84](https://github.com/openclaw/openclaw/blob/65b513ad40242d1357f02104f3d2a30d1681f6d6/src/agents/harness/builtin-openclaw.ts#L84), [src/agents/embedded-agent-runner/run-loop.ts:75](https://github.com/openclaw/openclaw/blob/65b513ad40242d1357f02104f3d2a30d1681f6d6/src/agents/embedded-agent-runner/run-loop.ts#L75), [src/agents/embedded-agent-runner/run/attempt.ts:82](https://github.com/openclaw/openclaw/blob/65b513ad40242d1357f02104f3d2a30d1681f6d6/src/agents/embedded-agent-runner/run/attempt.ts#L82), [src/agents/embedded-agent-runner/run/attempt-execution-phase.ts:140](https://github.com/openclaw/openclaw/blob/65b513ad40242d1357f02104f3d2a30d1681f6d6/src/agents/embedded-agent-runner/run/attempt-execution-phase.ts#L140) |
| Session creation, prompting, and persistence | [src/agents/sessions/sdk.ts:105](https://github.com/openclaw/openclaw/blob/65b513ad40242d1357f02104f3d2a30d1681f6d6/src/agents/sessions/sdk.ts#L105), [src/agents/sessions/session-stream.ts:44](https://github.com/openclaw/openclaw/blob/65b513ad40242d1357f02104f3d2a30d1681f6d6/src/agents/sessions/session-stream.ts#L44), [src/agents/sessions/agent-session.ts:34](https://github.com/openclaw/openclaw/blob/65b513ad40242d1357f02104f3d2a30d1681f6d6/src/agents/sessions/agent-session.ts#L34), [src/agents/sessions/agent-session-prompting.ts:135](https://github.com/openclaw/openclaw/blob/65b513ad40242d1357f02104f3d2a30d1681f6d6/src/agents/sessions/agent-session-prompting.ts#L135), [src/agents/sessions/agent-session-base.ts:289-407](https://github.com/openclaw/openclaw/blob/65b513ad40242d1357f02104f3d2a30d1681f6d6/src/agents/sessions/agent-session-base.ts#L289-L407), [src/agents/sessions/session-manager.ts:135](https://github.com/openclaw/openclaw/blob/65b513ad40242d1357f02104f3d2a30d1681f6d6/src/agents/sessions/session-manager.ts#L135) |
| State schema | [src/state/openclaw-agent-schema.sql:141-172](https://github.com/openclaw/openclaw/blob/65b513ad40242d1357f02104f3d2a30d1681f6d6/src/state/openclaw-agent-schema.sql#L141-L172), [src/state/openclaw-agent-schema.sql:450-466](https://github.com/openclaw/openclaw/blob/65b513ad40242d1357f02104f3d2a30d1681f6d6/src/state/openclaw-agent-schema.sql#L450-L466), [src/state/openclaw-state-schema.sql:1458-1514](https://github.com/openclaw/openclaw/blob/65b513ad40242d1357f02104f3d2a30d1681f6d6/src/state/openclaw-state-schema.sql#L1458-L1514) |
| System prompt and Compaction | [src/agents/system-prompt.ts:387-505](https://github.com/openclaw/openclaw/blob/65b513ad40242d1357f02104f3d2a30d1681f6d6/src/agents/system-prompt.ts#L387-L505), [src/agents/system-prompt.ts:734-746](https://github.com/openclaw/openclaw/blob/65b513ad40242d1357f02104f3d2a30d1681f6d6/src/agents/system-prompt.ts#L734-L746), [src/agents/sessions/compaction/checkpoint.ts:62-91](https://github.com/openclaw/openclaw/blob/65b513ad40242d1357f02104f3d2a30d1681f6d6/src/agents/sessions/compaction/checkpoint.ts#L62-L91), [src/agents/sessions/compaction/checkpoint.ts:245-289](https://github.com/openclaw/openclaw/blob/65b513ad40242d1357f02104f3d2a30d1681f6d6/src/agents/sessions/compaction/checkpoint.ts#L245-L289), [packages/ai/src/utils/compaction-threshold.ts:1-12](https://github.com/openclaw/openclaw/blob/65b513ad40242d1357f02104f3d2a30d1681f6d6/packages/ai/src/utils/compaction-threshold.ts#L1-L12) |
| Tiers, provenance, standing intents | [docs/concepts/memory-architecture.md:53-87](https://github.com/openclaw/openclaw/blob/65b513ad40242d1357f02104f3d2a30d1681f6d6/docs/concepts/memory-architecture.md#L53-L87), [src/state/openclaw-agent-schema.sql:753-815](https://github.com/openclaw/openclaw/blob/65b513ad40242d1357f02104f3d2a30d1681f6d6/src/state/openclaw-agent-schema.sql#L753-L815), [extensions/memory-core/index.ts:210-240](https://github.com/openclaw/openclaw/blob/65b513ad40242d1357f02104f3d2a30d1681f6d6/extensions/memory-core/index.ts#L210-L240), [extensions/memory-core/src/memory-tool-contract.ts:107-140](https://github.com/openclaw/openclaw/blob/65b513ad40242d1357f02104f3d2a30d1681f6d6/extensions/memory-core/src/memory-tool-contract.ts#L107-L140) |
| Active memory and forgetting | [docs/concepts/active-memory.md:10-15](https://github.com/openclaw/openclaw/blob/65b513ad40242d1357f02104f3d2a30d1681f6d6/docs/concepts/active-memory.md#L10-L15), [extensions/active-memory/escalation.ts:113-127](https://github.com/openclaw/openclaw/blob/65b513ad40242d1357f02104f3d2a30d1681f6d6/extensions/active-memory/escalation.ts#L113-L127), [docs/concepts/memory-provenance.md:133-158](https://github.com/openclaw/openclaw/blob/65b513ad40242d1357f02104f3d2a30d1681f6d6/docs/concepts/memory-provenance.md#L133-L158), [extensions/memory-core/src/memory-forget.ts:86](https://github.com/openclaw/openclaw/blob/65b513ad40242d1357f02104f3d2a30d1681f6d6/extensions/memory-core/src/memory-forget.ts#L86) |
| Skills and Workshop | [docs/tools/skills.md:30-59](https://github.com/openclaw/openclaw/blob/65b513ad40242d1357f02104f3d2a30d1681f6d6/docs/tools/skills.md#L30-L59), [docs/tools/skill-workshop.md:46-118](https://github.com/openclaw/openclaw/blob/65b513ad40242d1357f02104f3d2a30d1681f6d6/docs/tools/skill-workshop.md#L46-L118), [src/skills/library/service.ts:79](https://github.com/openclaw/openclaw/blob/65b513ad40242d1357f02104f3d2a30d1681f6d6/src/skills/library/service.ts#L79), [extensions/skill-workshop/src/experience-review.ts:22](https://github.com/openclaw/openclaw/blob/65b513ad40242d1357f02104f3d2a30d1681f6d6/extensions/skill-workshop/src/experience-review.ts#L22), [extensions/skill-workshop/src/review-undo.ts:156](https://github.com/openclaw/openclaw/blob/65b513ad40242d1357f02104f3d2a30d1681f6d6/extensions/skill-workshop/src/review-undo.ts#L156) |
| Cron and subagents | [src/cron/service.ts:39](https://github.com/openclaw/openclaw/blob/65b513ad40242d1357f02104f3d2a30d1681f6d6/src/cron/service.ts#L39), [src/cron/service/scheduler-actor.ts:175](https://github.com/openclaw/openclaw/blob/65b513ad40242d1357f02104f3d2a30d1681f6d6/src/cron/service/scheduler-actor.ts#L175), [src/cron/isolated-agent/run.ts:109](https://github.com/openclaw/openclaw/blob/65b513ad40242d1357f02104f3d2a30d1681f6d6/src/cron/isolated-agent/run.ts#L109), [docs/automation/cron-jobs/how-it-works.md:14-57](https://github.com/openclaw/openclaw/blob/65b513ad40242d1357f02104f3d2a30d1681f6d6/docs/automation/cron-jobs/how-it-works.md#L14-L57), [src/agents/subagents/spawn/subagent-spawn.ts:70](https://github.com/openclaw/openclaw/blob/65b513ad40242d1357f02104f3d2a30d1681f6d6/src/agents/subagents/spawn/subagent-spawn.ts#L70), [src/agents/subagents/announce/subagent-announce.ts:143](https://github.com/openclaw/openclaw/blob/65b513ad40242d1357f02104f3d2a30d1681f6d6/src/agents/subagents/announce/subagent-announce.ts#L143) |
| Tools, MCP, Tool Search, Code Mode | [src/agents/agent-tools.assembly.ts:86](https://github.com/openclaw/openclaw/blob/65b513ad40242d1357f02104f3d2a30d1681f6d6/src/agents/agent-tools.assembly.ts#L86), [src/agents/tool-policy-pipeline.ts:117](https://github.com/openclaw/openclaw/blob/65b513ad40242d1357f02104f3d2a30d1681f6d6/src/agents/tool-policy-pipeline.ts#L117), [src/agents/agent-tools.before-tool-call.policy.ts:87](https://github.com/openclaw/openclaw/blob/65b513ad40242d1357f02104f3d2a30d1681f6d6/src/agents/agent-tools.before-tool-call.policy.ts#L87), [src/agents/tool-search.ts:326](https://github.com/openclaw/openclaw/blob/65b513ad40242d1357f02104f3d2a30d1681f6d6/src/agents/tool-search.ts#L326), [docs/tools/mcp.md](https://github.com/openclaw/openclaw/blob/65b513ad40242d1357f02104f3d2a30d1681f6d6/docs/tools/mcp.md), [docs/tools/tool-search.md:11-60](https://github.com/openclaw/openclaw/blob/65b513ad40242d1357f02104f3d2a30d1681f6d6/docs/tools/tool-search.md#L11-L60), [docs/tools/code-mode.md:12-50](https://github.com/openclaw/openclaw/blob/65b513ad40242d1357f02104f3d2a30d1681f6d6/docs/tools/code-mode.md#L12-L50) |
| Permissions, approvals, sandbox | [docs/gateway/permission-modes.md:10-55](https://github.com/openclaw/openclaw/blob/65b513ad40242d1357f02104f3d2a30d1681f6d6/docs/gateway/permission-modes.md#L10-L55), [docs/gateway/sandboxing.md:9-13](https://github.com/openclaw/openclaw/blob/65b513ad40242d1357f02104f3d2a30d1681f6d6/docs/gateway/sandboxing.md#L9-L13), [src/agents/sandbox/docker-backend.ts:460](https://github.com/openclaw/openclaw/blob/65b513ad40242d1357f02104f3d2a30d1681f6d6/src/agents/sandbox/docker-backend.ts#L460), [src/agents/sandbox/fs-bridge.ts:44](https://github.com/openclaw/openclaw/blob/65b513ad40242d1357f02104f3d2a30d1681f6d6/src/agents/sandbox/fs-bridge.ts#L44), [src/agents/sandbox/config.ts:322](https://github.com/openclaw/openclaw/blob/65b513ad40242d1357f02104f3d2a30d1681f6d6/src/agents/sandbox/config.ts#L322) |
| Plugins and context engines | [src/plugins/api-builder.ts](https://github.com/openclaw/openclaw/blob/65b513ad40242d1357f02104f3d2a30d1681f6d6/src/plugins/api-builder.ts), [docs/plugins/architecture.md:80-127](https://github.com/openclaw/openclaw/blob/65b513ad40242d1357f02104f3d2a30d1681f6d6/docs/plugins/architecture.md#L80-L127), [src/context-engine/types.ts](https://github.com/openclaw/openclaw/blob/65b513ad40242d1357f02104f3d2a30d1681f6d6/src/context-engine/types.ts), [src/context-engine/registry.ts:694](https://github.com/openclaw/openclaw/blob/65b513ad40242d1357f02104f3d2a30d1681f6d6/src/context-engine/registry.ts#L694) |
| Restart and recovery | [docs/gateway/restart-recovery.md:11-50](https://github.com/openclaw/openclaw/blob/65b513ad40242d1357f02104f3d2a30d1681f6d6/docs/gateway/restart-recovery.md#L11-L50), [docs/concepts/session-controller.md:10-60](https://github.com/openclaw/openclaw/blob/65b513ad40242d1357f02104f3d2a30d1681f6d6/docs/concepts/session-controller.md#L10-L60) |

**Research limits**

- The snapshot has no `.git` directory. Historical claims come from `CHANGELOG/` and docs. I verified a sample of files against the GitHub tag, not the entire tree.
- I did not install dependencies, build the project, or run any test, migration, Gateway, channel, provider, sandbox, plugin reload, cron recovery, or subagent recovery flow. Statements about runtime behavior are source- and docs-based.
- The repository is extremely large. I did not audit all 198 extension directories, all built-in providers, every channel adapter, the mobile/desktop apps, the Rust crates, or every SQLite migration. Some documented details may differ on the edge cases those areas cover.
- The tested snapshot is `2026.12.21`; npm reported `2026.12.22` for the public packages on 2026-12-28. `main` may contain newer changes. Do not assume this note describes a later release.
- The OpenClaw documentation uses some pages as indexes and splits other topics into subpages. I followed the pages named in this note; an older page or changelog entry can describe behavior that has since been replaced, as the Dreaming and legacy Pi entries show.
- Rill's own files were not changed by this reading except for this reference note. No dependency, version, architecture, roadmap, or `rill-docs` decision was made here.
