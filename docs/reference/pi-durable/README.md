# Pi Durable

[Public repository](https://github.com/earendil-works/pi/tree/main/packages/durable) · [npm package](https://www.npmjs.com/package/@earendil-works/pi-durable)

Pi Durable is the durable conversation, task, and document runtime inside the [Pi](https://github.com/earendil-works/pi) monorepo. It is a complete agent harness rather than a single loop: it stores an immutable conversation transcript, runs model generation, tool calls, and compaction as durable tasks, holds mutable JSON documents next to the transcript, and recovers unfinished work when a process reopens the same storage. Its README declares the API experimental and subject to change without notice (`README.md:3`).

## 1. Project positioning and research version

The local checkout is `/root/Code/pi` at commit `d5c6ac060b2949b62a0ff274da7e27fb10ed0cbb` on `main` (2026-12-28 02:37:06 UTC). The package manifest declares `@earendil-works/pi-durable` version `1.12.0`, the license `MIT`, and Node.js `>=22.19.0` (`package.json:2-4`, `package.json:176`, `package.json:182-184`). The repository root [LICENSE](https://github.com/earendil-works/pi/blob/d5c6ac060b2949b62a0ff274da7e27fb10ed0cbb/LICENSE) is also MIT. A registry check on 2026-12-28 returned the package at version `1.12.0`, tagged `latest`, with the same MIT license and repository directory, so the package is published and installable.

This note is a static reading of the package source, tests, specification, examples, and changelog. No package test, build, example, or model request was run; no package file was changed. Statements about runtime behavior come from source and test names unless marked as documentation claims or inference. The [specification](https://github.com/earendil-works/pi/blob/d5c6ac060b2949b62a0ff274da7e27fb10ed0cbb/packages/durable/docs/spec.md) is normative and much longer than the README; the README is a practical guide to the same API.

| Layer | Package | What it owns | How Pi Durable relates |
|---|---|---|---|
| Model transport and message types | [`@earendil-works/pi-ai`](https://github.com/earendil-works/pi/tree/main/packages/ai) | Provider protocols, `Models`, streaming events, token estimation, retry helpers, message types | Direct dependency. Durable calls `Models.streamSimple` and reuses pi-ai's validation, overflow, retry, and estimate helpers. |
| In-memory agent loop | [`@earendil-works/pi-agent-core`](https://github.com/earendil-works/pi/tree/main/packages/agent) | `runAgentLoop` for one turn, tool dispatch, event stream | Not a dependency of Pi Durable. Durable implements its own durable generation task and tool tasks instead. |
| Coding-agent CLI and SDK | [`@earendil-works/pi-coding-agent`](https://github.com/earendil-works/pi/tree/main/packages/coding-agent) | Terminal coding UI, coding tools, session manager, compaction, extensions | Not a dependency of Pi Durable. Durable supplies its own tools, sessions, compaction, prompt sections, and extension registry. |
| Durable harness | `@earendil-works/pi-durable` | Conversations and entries, tasks and scheduler, submissions and inbox, documents, tools, compaction, system prompt, code mode, views, storage adapters | This note's subject. |

The distinction matters for Rill because Rill currently builds its own harness on `pi-agent-core` and `pi-coding-agent`, while Pi Durable is the other direction: it keeps Pi AI as the model layer and replaces the loop, session store, tool runtime, and UI-facing state with a durable runtime.

## 2. Relationship to Pi packages and other dependencies

The manifest lists eight runtime dependencies (`package.json:185-194`):

| Dependency | Version | Use in Pi Durable |
|---|---|---|
| `@earendil-works/chord` | 1.12.0 | Explicit `Context` cancellation and telemetry, JSON values, transactional delta tracker for documents, `Watch`, SQLite facades and migrations, bounded output streams. Examples: `src/session/session.ts:1-4`, `src/session/transaction.ts:1-11`, `src/storage/sqlite/node.ts:1-12`. |
| `@earendil-works/pi-ai` | 1.12.0 | `Models`, streaming, message and tool types, `validateToolArguments`, context-overflow and retry helpers, token estimates. Examples: `src/harness/generation.ts:7-16`, `src/harness/tool.ts:13`, `src/harness/compaction.ts:3-5`. |
| `@earendil-works/pi-codemode` | 1.12.0 | QuickJS script sandbox and tool discovery for code mode; tool-name lookup for nested calls. Examples: `src/harness/tool.ts:14`, `src/codemode/`. |
| `@earendil-works/pi-images` | 0.1.1 | Streaming image preparation for image tools. `src/images/pi-images/`. |
| `@earendil-works/pi-schema` | 1.12.0 | Schemas and validation for tools and signals. Examples: `src/signals.ts:6-14`, `src/harness/tool.ts:13`. |
| `@earendil-works/pi-telemetry` | 1.12.0 | Optional host telemetry spans, events, metrics, and trace carriers. `src/harness/harness.ts:10-18`, `src/harness/telemetry.ts`. |
| `@silvia-odwyer/photon` | 0.3.3 | Optional image processor implementation loaded for Photon image support. `src/images/node.ts:21-35`. |
| `diff` | 8.0.4 | Unified diffs for file edits. `src/tools/edit-diff.ts:5`. |

The package imports `pi-ai` directly for model work; it does not import `pi-agent-core` or `pi-coding-agent` in source or tests (a search of `packages/durable/src` and `packages/durable/test` found no such imports). Chord is used as libraries and a SQLite facade, not as a Chord host requirement: the quick start opens a Harness over `MemoryStorage` with `BACKGROUND_CONTEXT` from Chord (`README.md:48-68`). The optional `/storage/store` backend lets a Harness share a Chord host's store and commit queue (`README.md:1082-1091`, example `35-durable-on-the-store.ts`).

## 3. Core code and one complete run

The package has four internal layers under `src/`:

| Layer | Files | Responsibility |
|---|---|---|
| Records and documents | `types.ts`, `documents.ts`, `entries.ts`, `ids.ts`, `errors.ts` | Typed IDs and records, entry kinds (`pi.user`, `pi.assistant`, `pi.system`, `pi.tool-result`, `pi.reset`, `pi.compaction`), document definitions with versions and checkpoints. |
| Session kernel and storage | `session/session.ts`, `session/transaction.ts`, `session/writer.ts`, `storage/` | One mutation line, group commit, atomic commits, document adoption and watches, concrete storage adapters. |
| Harness and execution | `harness/harness.ts`, `harness/scheduler.ts`, `harness/generation.ts`, `harness/tool.ts`, `harness/compaction.ts`, `harness/submissions.ts`, `harness/inbox.ts`, `signals.ts` | Conversation handles, task scheduler, built-in `pi.generation`, `pi.tool`, and `pi.compaction` tasks, inbox, submission waits, signals and sleeps. |
| Extensions and interfaces | `harness/define.ts`, `harness/registry.ts`, `harness/agent.ts`, `harness/prompt.ts`, `codemode/`, `tool-search/`, `tools/`, `images/`, `env/` | Extension registry, hooks, per-conversation agent configuration, prompt sections, coding tools, code mode, execution environment. |

The public root exports the Harness and registry, built-in task and document types, entry tokens, error classes, `MemoryStorage`, `defineTask`, `defineSignal`, `defineDoc`, `defineDocFamily`, `recordUsage`, and telemetry schema (`src/index.ts:1-256`). Storage adapters and tools are separate subpath exports (`package.json:8-142`).

One answered input follows this path:

1. The caller calls `root.submit({ type: "input", content }, context)`. `ConversationImpl.submit` delegates to `Submissions.submit` (`src/harness/harness.ts:135-137`). `Submissions.submit` opens a Session commit and calls `admitSubmission` (`src/harness/submissions.ts:64-78`).
2. Inside that commit, `admitSubmission` first checks `requestId` against stored submissions and returns the existing submission when found (`src/harness/submissions.ts:221-238`). An idle input appends a `pi.user` entry, creates a `placed` submission, and calls `startRun` (`src/harness/submissions.ts:315-319`). `startRun` creates a `pi.generation` task owned by the conversation and records it in `pi.live.run` (`src/harness/generation.ts:1400-1419`). `Harness.open` has already checked that the registry contains the three built-in tasks (`src/harness/harness.ts:633-656`, `src/harness/registry.ts:7-8`).
3. `Submissions` calls the scheduler's `resume` indirectly through its `#resume` callback (`src/harness/harness.ts:273`). `TaskScheduler.resume` enables scheduling, wakes due sleeps, and starts a scheduling pass (`src/harness/scheduler.ts:529-538`). A reservation changes the task from `pending` to `running` and invokes `GenerationTask`'s current phase.
4. `GenerationTask` starts at `prepare` (`src/harness/generation.ts:186-197`). `prepare` resolves the agent and model, reads the committed context, renders system-prompt sections, appends a positional `pi.system` entry only when needed, and may create a blocking compaction task if the context approaches the model limit (`src/harness/generation.ts:204-290`).
5. The `request` phase reads the context through a pinned cutoff, runs `beforeRequest` hooks, builds `SimpleStreamOptions` with the provider session ID and reasoning level, calls `streamResponse`, and classifies the terminal message (`src/harness/generation.ts:291-329`). `streamResponse` consumes `runtime.models.streamSimple`, periodically commits streamed partial text as deferred progress commits, and returns the final assistant message (`src/harness/generation.ts:772-837`).
6. `classify` handles three main outcomes (`src/harness/generation.ts:839-936`): a deferred provider response becomes a `sleeping` poll checkpoint; a tool-use response calls `startToolRound`, which appends the assistant entry and creates one `pi.tool` task per call, then waits for the round (`src/harness/generation.ts:1204-1251`); a final answer calls `answer`, which appends the assistant entry, records usage in `pi.usage`, settles inputs or starts an `onYield`/`afterRun` wait, and ends the run (`src/harness/generation.ts:945-1014`, `src/harness/generation.ts:1386-1393`). Errors retry by sleeping until backoff, compact on context overflow, or end the run with `runFailure`.
7. Each `pi.tool` task resolves the tool, validates arguments with `validateToolArguments`, runs `beforeTool` hooks, commits an `execute` intent containing arguments and replay policy, runs `execute`, applies `afterTool`, and appends a `pi.tool-result` entry (`src/harness/tool.ts:165-235`). The generation task wakes when its owned tool tasks finish, reads their results, and returns to `prepare` for the next model request. On restart, an interrupted `execute` phase reruns only a `replay: "safe"` tool; otherwise the model receives an `interrupted` error result (`src/harness/tool.ts:275-306`).
8. When the run ends, `concludeAnswer` settles the submission `done`, calls `endRun`, and starts the next queued run if the inbox boundary selected one (`src/harness/generation.ts:985-1014`). `Submission.wait` resolves with the settled record from the Session's publication (`src/harness/submissions.ts:134-149`).

The scheduler's open path is part of the same model: `TaskScheduler.open` scans every live task, moves surviving `running` tasks back to `pending`, increments their `restarts` count, and schedules reconciliation and wakeups (`src/harness/scheduler.ts:487-527`). Opening storage alone does not run task code; callers call `harness.resume()` or trigger scheduling through a submission or wait (`README.md:115-138`).

## 4. Key mechanisms in the source

### 4.1 Atomic commits, documents, and deferred progress

A Session owns one mutation line. A commit callback runs alone; commits with writes join the writer's pending batch, and the writer groups them into one Storage call while keeping each logical commit's own sequence (`src/session/session.ts:199-217`, `docs/group-commit.md:1-25`). The core rule is stated in the spec: a Session atomically commits immutable entries, full task records, and Chord-tracked documents, and only committed state is observable except for explicitly deferred commits (`docs/spec.md:36-40`).

Documents are typed JSON values defined with `defineDoc` or `defineDocFamily`. They declare scope (`session`, `conversation`, or `task`), version, migration hook, initializer, fork behavior, and a required `checkpointWhen` predicate that decides when to store a complete base instead of another delta (`src/documents.ts:47-72`, `src/types.ts:44-75`). Built-in documents include `pi.agent`, `pi.provider`, `pi.live`, `pi.inbox`, and `pi.usage`. Chord's delta tracker turns writes into operations; the Session adopts them and the SQLite/JSONL backends store bases and deltas (`src/session/transaction.ts:158-180`, `src/storage/sqlite/schema.ts:9-19`).

Progress commits may be deferred: streamed partial text and tool output are published to watches immediately but stored later, at the latest after `settings.progress.persistWithinMs` (default 1,000 ms) or at the next commit that reads the document (`README.md:1012-1045`, `src/harness/agent.ts:37-41`). A crash therefore loses at most about that window of partial output; a commit that changes an entry or task state is stored before it is visible. This is the main reason the README says "committed to storage before anything is shown" with the narrow deferred-progress exception.

### 4.2 Task state machines, the effect sandwich, and crash recovery

A task is defined by `defineTask` with a name, version, `initial(input)`, an exhaustive phase map, an `abort` handler, an optional `migrate` hook, and optional hooks (`src/tasks.ts:5-10`, `src/types.ts:372-396`). Its persisted state is one of `pending`, `running`, `waiting`, `sleeping`, `completing`, or `terminal` (`src/types.ts:233-240`, `src/types.ts:687-730`). `running` is an in-memory reservation; when a process dies it is written back to `pending` with `restarts` incremented, so reopening resumes from the last committed checkpoint (`src/harness/scheduler.ts:482-527`). A phase must commit a changed checkpoint or terminal outcome; returning without durable progress faults the task (`src/types.ts:242-250`).

The specification calls the required pattern the **effect sandwich**: commit the intent phase, perform the external effect, then commit the outcome or next phase (`docs/spec.md:2435-2452`). Example `12-recovery.ts` shows the practical use: a task writes a memo before printing, then sleeps to the next checkpoint, so a crash after the effect but before the checkpoint causes the phase to rerun while the memo prevents printing twice (`test/examples/12-recovery.ts:20-57`, `test/examples/12-recovery.ts:69-110`). `runtime.memo(name, candidate)` is a first-writer-wins durable value on the live task record (`src/types.ts:302-305`). The scheduler never guesses whether an effect occurred; the task definition decides by checking the memo, polling an external handle, or reporting interruption.

Crash-loop protection is explicit. `settings.restartLimit` defaults to 5 (`src/harness/agent.ts:60-66`). Each task cut off as `running` by a crash, eviction, or reset increments its restart count; a new checkpoint resets the count. When the count reaches the limit, built-in tasks end as interrupted/restart-limit and custom tasks fault, and `onReport` receives a report (`README.md:263-271`). `abandonOnRestart: true` marks a task that its creator will not resume; a later Harness aborts it with reason `restart` and cascades to what it owns (`README.md:458-460`). Versioned tasks that have a missing definition, an older version, or a failed migration stay blocked and visible in `inspect()` until a fitting definition is installed or the task is aborted; the abort then settles it `orphaned` (`src/harness/scheduler.ts:540-559`, `test/harness-tasks-recovery.test.ts:430-607`).

Tests pin the recovery cases rather than just documenting them: resuming an intent/effect/outcome task after close (`test/harness-tasks-recovery.test.ts:114-149`), a crash after a terminal outcome where nothing runs again (`test/harness-tasks-recovery.test.ts:390-409`), a crash during the reservation commit leaving the task pending (`test/harness-tasks-recovery.test.ts:410-429`), and definition handover with migration (`test/harness-tasks-recovery.test.ts:608-780`). No test was run for this note.

### 4.3 Model loop, tools, retries, and compaction

`GenerationTask` is a versioned built-in task `pi.generation` with phases `prepare`, `request`, `retry`, `poll`, `tools`, `finish`, `drain`, `afterTools`, and `yield` (`src/harness/generation.ts:72-161`, `src/harness/generation.ts:186-197`). It uses pi-ai directly for streaming (`src/harness/generation.ts:822`) and for overflow/retry helpers (`src/harness/generation.ts:14-16`). A provider-deferred response is stored as a `sleeping` checkpoint with `phase: "poll"`; a crash while polling polls the same handle rather than sending a new request (`src/harness/generation.ts:852-872`, `test/harness-generation-recovery.test.ts:266-337`). A request interrupted by a host stop is treated as a failed attempt, not resent unchanged; a committed partial is converted to an aborted entry before the next attempt (`src/harness/generation.ts:291-306`, `test/harness-generation-recovery.test.ts:84-265`).

On context overflow, `classify` creates a durable compaction child task and retries after it completes (`src/harness/generation.ts:884-903`). `CompactionTask` is `pi.compaction` with phases `select`, `summarize`, and `retry`; it selects a cut point that keeps about `keepRecentTokens` of recent work, summarizes the older prefix through pi-ai, and writes a `pi.compaction` entry whose `head` marks the first kept entry (`src/harness/compaction.ts:44-64`, `src/harness/compaction.ts:69-108`, `src/harness/compaction.ts:115-120`, `src/harness/compaction.ts:274-320`). Default compaction policy is enabled with `reserveTokens: 16384`, `keepRecentTokens: 20000`, and `backgroundTokens: 32768` (`src/harness/agent.ts:30-35`). Raw history remains stored; compaction only changes what the model sees.

Tools are modeled one task per call (`pi.tool`, version 5) (`src/harness/tool.ts:172-186`). A call records its final arguments and `replay` policy before execution; a tool may declare `replay: "safe"` if rerunning after a crash is acceptable. Tools can call other tools through `api.executeTool()`, which creates a nested tool task owned by the caller, and can park waiting for a signal, time, or owned task; a parked call holds no process and is cleaned up by `cancel()` when stopped (`README.md:371-438`, `src/harness/tool.ts:228-235`, `src/harness/tool.ts:308-325`). Built-in tools read, write, edit, and bash run through an `ExecutionEnv`; `NodeExecutionEnv` resolves relative paths against the conversation working directory and also accepts absolute paths (`src/env/node.ts:73-86`). It is a general execution environment, not Rill's workspace-grant boundary.

Hooks provide extension points without changing the loop source: `beforeRequest`, `beforeProviderRequest`, `afterResponse`, `onYield`, `afterTools`, `afterRun`, and `onRunEnd` on generation; `beforeTool` and `afterTool` on tools; `beforeCompact` on compaction (`src/harness/types.ts:1181-1377`, `README.md:770-906`). `afterRun` tasks are durable children of the run; a `beforeTool` hook can sleep on a signal to build an approval gate (`README.md:793-824`, `README.md:826-858`). Tool execution can be `parallel` or `sequential`; the default is parallel (`src/harness/agent.ts:82`, `src/harness/generation.ts:1217-1222`).

### 4.4 Submissions, inbox, signals, sleep, and child work

`Conversation.submit` accepts `input`, `write`, and `continue` submissions; an input may carry an entry draft for display (`src/harness/types.ts:83-142`, `README.md:640-702`). A busy conversation queues input in `pi.inbox`; `whenBusy: "steer"` places it after the current tool round, the default follow-up places it at the run's final boundary, and `whenBusy: "reject"` fails with `ConversationBusy` (`src/harness/submissions.ts:255-301`, `README.md:640-654`). `requestId` makes admission idempotent per conversation before any write (`src/harness/submissions.ts:230-238`, `test/harness-submissions.test.ts:82-108`). Aborting a conversation withdraws its queued inputs, keeps queued writes and `onAbort: "keep"` inputs, and marks its non-background tasks (`README.md:917-921`, `src/harness/types.ts:155-170`).

Signals are typed JSON values delivered to a live task from outside, defined with `defineSignal({ name, version, schema, migrate? })` (`src/signals.ts:74-95`, `README.md:214-261`). `harness.signal(taskId, token, key, value, context)` returns `delivered`, `duplicate`, `invalid`, `closed`, or `not_found`; each key can wake one wait, a value arriving before the sleep is kept, and a deadline expires unused keys (`src/signals.ts:198-250`, `src/signals.ts:269-298`, `test/harness-signals.test.ts:103-246`). `SubmissionSettled` is a built-in signal delivered when a submission settles; a tool can submit to a child conversation with `notify: { taskId, key }` and sleep until the child's result arrives (`src/signals.ts:165-182`, `README.md:435`, `test/harness-park-children.test.ts:309-395`).

Sleeping is durable time: a task commits `{ status: "sleeping", until, checkpoint }` and ends its invocation, so no process is held. `runtime.sleepUntil()` is the convenience form; `harness.wake()` reports `active` and the earliest `at`, and `onWake` lets a host such as a Durable Object arm its own alarm (`src/types.ts:365-369`, `src/harness/scheduler.ts:570-590`, `README.md:140-212`). Tests cover sleeping without an invocation, keeping a sleep across reopen, and arming no host timer when `onWake` is supplied (`test/harness-sleep.test.ts:87-170,262-282`).

Child tasks use explicit ownership. `tx.createTask(..., { ownership: { kind: "task", taskId } })` creates a child; a parent waits with `policy: "allSettled" | "failFast" | "any"` (`README.md:964-989`). A task whose owned work is still live stays `completing` until that work ends, failed or aborted outcomes abort owned work first, and abort unwinds bottom-up so each task runs its own cleanup after its children (`docs/spec.md:2435-2490`, `test/harness-ownership.test.ts:199-238`). A conversation can also be owned by a task for subagents, and `background: true` marks work that does not keep its owner busy and survives ordinary aborts until `root.abort(context, { background: true })` (`README.md:917-962`). `harness.watchTaskGraph()` exposes live task nodes with owner edges, status, background flag, and owned conversations (`README.md:991-1006`).

### 4.5 Prompt assembly, extension reload, and views

Per-conversation agent state lives in the rewindable `pi.agent` document: model, thinking level, selected extensions, enabled tools, model-visible tool subset, instructions, working directory, turn limit, and compaction overrides (`src/harness/agent.ts:46-55`, `README.md:491-515`). The extension registry lives in process memory; conversations store extension names, so a conversation that selects an uninstalled extension simply loses it until the extension is installed again (`README.md:273-292`, `README.md:576-586`). Extensions can contribute tools, prompt sections, hooks, wrappers, tasks, and namespaces (`src/harness/define.ts:10-75`, `README.md:273-292`). System-prompt sections are rendered before each request and stored as positional `pi.system` entries; an update is appended only when a section or tool declaration changes, which preserves the provider prompt prefix when possible (`README.md:481-490`, `src/harness/prompt.ts:14-96`).

Views are derived from committed state. `conversation.watch()` returns a window of the transcript plus committed documents, with operations to apply incrementally and a bounded window of 50 to 100 entries (`README.md:588-639`). `ConversationTranscript` merges windows and fills gaps for reconnecting clients (`README.md:610-638`). `harness.observeConversation`, `harness.observeTaskGraph`, and `harness.observeDoc` offer synchronous observers for adapters (`README.md:634`). The full state is queryable through `getTask`, `inspect`, `usage`, `entries`, `context`, `snapshot`, and `snapshotAsOf` (`src/harness/types.ts:1070-1153`).

### 4.6 Storage backends and persistence boundaries

The package ships five storage implementations (`README.md:1062-1121`):

- **MemoryStorage** keeps everything in memory for tests and short-lived hosts.
- **SQLite** via `openNodeSqliteStorage(path)` or `SqliteStorage.open(database)`. Tables are `durable_schema`, `durable_metadata`, `record_ids`, `conversations`, `entries`, `tasks`, `submissions`, `documents`, and `document_revisions`, with indexes for task status/kind/abort/background, submission request IDs, and document addresses (`src/storage/sqlite/schema.ts:9-38`). `SqliteStorage.open` applies migrations in one transaction and reads the ID/sequence metadata (`src/storage/sqlite/storage.ts:132-149`); migrations are versioned and schema version 2 added the `sleeping` task status (`docs/spec.md:7442-7448`). One storage `commit()` runs one SQL transaction, checks each batch before writing, and emits a durability receipt per stored batch (`src/storage/sqlite/storage.ts:152-199`, `src/types.ts:1356-1396`). The Node adapter opens SQLite with `journal_mode = WAL`, `synchronous = NORMAL`, and a 1,000-page auto-checkpoint default (`../chord/src/sqlite/node.ts:207-230`). The README states the consequence directly: commits survive process crashes, but the newest commit may be lost on power or host failure (`README.md:1068`).
- **JSONL** (`openNodeJsonlStorage`) writes sidecar files and one commit marker to `main.jsonl`; optional `fsync` flushes sidecars before the marker, and `readOnly` opens a directory another process writes without modifying it (`README.md:1069`, `docs/spec.md:7452-7527`). It keeps the whole history in memory, so the README recommends SQLite for long-running agents.
- **IndexedDB** is browser-only and requires one owner at a time, with a Web Lock around its lifetime (`README.md:1067`, `README.md:1072-1074`).
- **Cloudflare Durable Object SQLite** and **Chord StoreStorage** integrate with those hosts; both have the same transactional commit contract (`README.md:1070`, `README.md:1082-1091`).

Two boundaries matter for any adopter:

1. **One writer.** README: "One process writes a storage at a time; there is no cross-process locking" (`README.md:1093`). `readOnly: true` lets another process inspect SQLite or JSONL without running tasks or writing, but it is a viewer mode, not a multi-writer lock. Rill currently uses `proper-lockfile` around its JSONL session store because multiple processes can open the same conversation; Pi Durable's Session assumes a single owner and fails the entire Harness on a storage error rather than retrying (`README.md:1122-1138`, `src/session/session.ts:213-217`).
2. **Storage is the consistency boundary.** If Storage throws, the Harness rejects the call, fails pending waits with `SessionFailed`, ends watches as failed, signals task aborts, closes itself, and requires reopening; commits already made are atomic, and resubmitting with the same `requestId` finds the earlier admission (`README.md:1122-1138`). Custom backends can run the conformance suite in `@earendil-works/pi-durable/testing` (`README.md:1104-1118`).

### 4.7 A real consumer in the wild: Batty

Batty is a separate personal assistant repository at `/root/Code/batty`, read at commit `6a77815d3c813217979d35aaa0a461b3ba015519` (2026-12-25). It demonstrates that Pi Durable can carry a product's conversation, subagents, cron, and delivery, and also shows where the package needed local patches.

Batty pins `@earendil-works/pi-durable` 1.11.0 (`package.json:26`) and opens a Node SQLite storage over `runtime.sqlite`, creates a `Harness` with its `models`, registry, settings, and `NodeExecutionEnv`, binds `root`, and calls `harness.resume()` on startup (`src/server/runtime.ts:269-374`, `src/server/main.ts:126`). Its custom tasks include `batty.worker-anchor` (a durable owner for a worker conversation), `batty.delivery` (a task that waits for prior assignments, sleeps for retry backoff, and admits a child submission with a stable request ID), `batty.await-group`, and `batty.await-child` (`src/server/orchestration-workers.ts:164-187`, `src/server/orchestration-delivery.ts:171-283`, `src/server/orchestration-await-group.ts:178-291`). Cron jobs create background conversation-owned tasks and call `harness.resume()` (`src/server/orchestration-cron.ts:162-227`). Batty's runtime documentation describes Pi Durable as owning submissions, tool tasks, output, child joins, scheduled delivery, and restart reattachment (`docs/runtime.md:7-45`).

Batty also maintains `patches/@earendil-works__pi-durable@1.11.0.patch` for external-agent turns, code-mode host contracts, browser replay policy, stream idle watchdogs, and compaction retention (`patches/README.md`). That patch list is direct evidence that the published package is usable but still missing hooks a production host wants; it is also a maintenance cost (every Pi Durable update must reapply or retire the patches). Batty was not built or run for this note.

## 5. Mermaid architecture and runtime sequence

The architecture graph below uses only modules and names present in the source; arrows show the main call/ownership direction, not every import.

```mermaid
flowchart TB
    subgraph Public["Public entry points"]
        Caller["Host or CLI"]
        Conv["Conversation<br/>submit, commit, abort, reset, compact"]
        ToolsExt["Extensions and hooks<br/>defineExtension, defineTool, defineTask"]
        Docs["Documents and entries<br/>defineDoc, pi.agent, pi.live, pi.inbox"]
    end

    subgraph Kernel["Session kernel"]
        Session["SessionImpl<br/>one mutation line, group commit"]
        Writer["Writer<br/>batched Storage.commit"]
        Watch["Watches and observers<br/>conversation view, task graph"]
    end

    subgraph Scheduler["Task runtime"]
        Tasks["TaskScheduler<br/>reserve, resume, reconcile, wake"]
        Gen["GenerationTask<br/>pi.generation phases"]
        Tool["ToolTask<br/>pi.tool phases"]
        Comp["CompactionTask<br/>pi.compaction phases"]
        Sig["Signals and sleeps<br/>defineSignal, sleepUntil"]
    end

    subgraph Ports["Ports and adapters"]
        Storage["Storage<br/>Memory, SQLite, JSONL, IndexedDB, Durable Object, Store"]
        Models["pi-ai Models<br/>streamSimple, validateToolArguments"]
        Env["ExecutionEnv<br/>NodeExecutionEnv or custom"]
        Chord["Chord libraries<br/>Context, delta, Watch, SQLite"]
    end

    Caller --> Conv
    Caller --> Tasks
    ToolsExt --> Tasks
    Conv --> Session
    Docs --> Session
    Session --> Writer --> Storage
    Session --> Watch
    Tasks --> Session
    Tasks --> Gen
    Tasks --> Tool
    Tasks --> Comp
    Tasks --> Sig
    Gen --> Models
    Gen --> Tool
    Gen --> Comp
    Tool --> Env
    Tool --> Models
    Comp --> Models
    Gen --> Session
    Tool --> Session
    Comp --> Session
    Session --> Chord
    Storage --> Chord
```

The sequence below traces one tool-using input from submission through recovery-safe persistence.

```mermaid
sequenceDiagram
    autonumber
    participant H as Host / Conversation
    participant S as Submissions and Session
    participant SCH as TaskScheduler
    participant G as GenerationTask
    participant AI as pi-ai Models
    participant T as ToolTask
    participant ST as Storage
    H->>S: submit(input, requestId)
    S->>S: admitSubmission: dedupe requestId, append pi.user
    S->>ST: commit pi.user, submission, pi.live.run, pi.generation task
    S->>SCH: resume()
    SCH->>ST: reserve task: pending -> running
    SCH->>G: run prepare phase
    G->>ST: commit pi.system if prompt or tools changed
    SCH->>G: run request phase
    G->>AI: streamSimple(messages, options)
    AI-->>G: streamed partials, then AssistantMessage
    G->>ST: commit partial progress periodically, then assistant entry or checkpoint
    alt assistant requests tools
        G->>ST: append tool entries and create pi.tool child tasks, wait allSettled
        SCH->>T: run call phase
        T->>ST: commit execute intent and replay policy
        T->>T: execute tool through ExecutionEnv
        T->>ST: append pi.tool-result and terminal task outcome
        T-->>G: tool task terminal
        SCH->>G: resume tools phase, then next prepare
    else final answer
        G->>ST: append answer, record usage, settle submission done
        G->>ST: start next queued run or finish terminal task
    else retryable error
        G->>ST: append error assistant entry, sleep until retry backoff
    end
    ST-->>H: Submission.wait resolves with settled record
```

A durable task moves through these states; the transition from `running` to `pending` on reopen is what recovers interrupted work.

```mermaid
stateDiagram-v2
    [*] --> pending: tx.createTask
    pending --> running: scheduler reserves
    running --> running: checkpoint commit
    running --> waiting: commit wait on child tasks
    running --> sleeping: commit sleep or signal wait
    running --> completing: outcome decided while owned work is live
    running --> terminal: outcome committed
    waiting --> pending: children or policy resolves
    sleeping --> pending: time or signal wakes
    running --> pending: reopen after crash or close
    pending --> terminal: restartLimit or abort of blocked task
    completing --> terminal: owned work ends
    terminal --> [*]
```

## 6. Reusable npm package and public API

`@earendil-works/pi-durable` is published on npm under MIT at version 1.12.0 (checked 2026-12-28 in the local package registry query). The package exports the root API and dedicated subpaths (`package.json:8-142`):

| Import path | Main exports | What a caller can reuse |
|---|---|---|
| `@earendil-works/pi-durable` | `Harness`, `createRegistry`, `defineTask`, `defineSignal`, `defineExtension`, `defineTool`, `defineDoc`, `defineDocFamily`, `defineEntry`, built-in entries and tasks, `MemoryStorage`, `ConversationTranscript`, `recordUsage`, error classes, Hook types | The runtime, task scheduler, signals, documents, submission and waiting model, built-in generation and compaction tasks, and view types. |
| `/storage/sqlite/node` | `openNodeSqliteStorage`, `SqliteStorage`, `NodeSqliteDatabase` | File-backed SQLite storage with Node's built-in SQLite. |
| `/storage/sqlite` and `/storage/sqlite/cloudflare` | `SqliteStorage`, `sqlite` schema and migration helpers, Durable Object adapter | Portable SQLite core and Cloudflare Durable Object storage. |
| `/storage/jsonl` and `/storage/jsonl/node` | append-only JSONL implementation and Node filesystem adapter | Process-crash recovery without SQLite, with optional `fsync`. |
| `/storage/memory`, `/storage/indexeddb`, `/storage/store` | memory, browser IndexedDB, Chord store integrations | Reference, browser, and Chord-host storage. |
| `/tools` | `createCodingTools`, `CodingTools`, `createReadTool`, `createWriteTool`, `createEditTool`, `createBashTool`, PowerShell tool | Durable read/write/edit/bash tools and their bounded output handling. |
| `/env` and `/env/node` | `ExecutionEnv`, `NodeExecutionEnv` | Tool execution environment and custom environment interface. |
| `/images`, `/images/fit`, `/images/pi-images`, and Node/Cloudflare variants | Image processors and `createFitImagesExtension` | Image fitting and EXIF/orientation handling for tool results and attachments. |
| `/codemode` | `createCodemodeExtension`, codemode tool | JavaScript tool-calling scripts with journaling, restart replay, and parked scripts. |
| `/tool-search` | `createToolSearchExtension` | Deferred tool discovery and loading. |
| `/testing` | storage conformance suite and test helpers | Verification of custom Storage and environment implementations. |

The most directly reusable APIs for another runtime are:

- **Task machinery:** `defineTask`, `defineExtension`, `hook`, `hookTask`, `TaskRuntime.commit/memo/sleepUntil/readSignal`, `TaskScheduler` through `Harness`, task graph and `onReport`.
- **Coordination machinery:** `defineSignal`, `harness.signal`, `SubmissionSettled`, `submission.requestId`, `tx.admit`, `tx.createTask`, `tx.doc`, child wait policies, background tasks, `harness.abortTask`, `root.abort`.
- **Persistence machinery:** `Storage` contract, SQLite/JSONL adapters, `defineDoc` with versions/migrations/checkpoints, `createSession` and `createSession` wrappers.
- **Agent machinery:** `GenerationTask`, `ToolTask`, `CompactionTask`, prompt sections, tool hooks, code mode.

Two caveats bound "reusable" here. First, the package is marked experimental and has breaking changes in recent minor releases, for example `Conversation.abort()` changed its return type in 1.11.0 (`CHANGELOG.md:25-33`), so Rill would need to pin a tested version or accept maintenance. Second, the package has a broad dependency tree (`chord`, `pi-ai`, `pi-codemode`, `pi-images`, `pi-schema`, `pi-telemetry`, `photon`, `diff`); it is not a small single-purpose task library. Rill does not currently depend on `chord` or `pi-codemode`, and its `pi-ai`/`pi-schema` are already direct dependencies. Nothing was installed or executed in Rill for this note.

## 7. Reference value for Rill

### 7.1 Does Rill need Pi Durable for Phase 1 or Phase 2?

No. Rill's [current implementation](../../architecture.md#implementation-boundaries) uses Pi AI for model access, Pi agent-core's `runAgentLoop` for one turn, Pi coding-agent's tools and `SessionManager` for sessions, its own context and compaction policy, its own workspace tool restrictions, its own JSONL session lock, and its own terminal and MCP integration. Pi Durable would not slot under that architecture as a small library: opening a Harness makes Durable the owner of conversations, entries, generation, tool tasks, compaction, submissions, documents, and views. Adopting it would replace rather than complement Rill's harness and conflict with Rill's present rules that Rill controls each turn, uses public Pi APIs where they fit, and does not replace its loop without measurements ([roadmap](../../phase.md), [architecture](../../architecture.md)). The experimental warning and the single-writer storage assumption add avoidable risk during Phase 2.

### 7.2 What Phase 3 can reuse or learn

Phase 3 is defined as [task records and recovery, background work, worklines and delegation, external coding agents, and scheduled follow-ups](../../phase.md#phase-3--tasks-and-coordination). Pi Durable maps closely to several of those needs, but not as a drop-in replacement for Rill's task model.

| Rill Phase 3 need | Pi Durable mechanism and source | How Rill could use it |
|---|---|---|
| One task has an ID, goal, scope, session, state, verified results, remaining work; restart preserves it | Durable `TaskRecord` with versioned definition, input, checkpoint, outcome, owner, start/end times, restart count (`src/types.ts:373-396`, `src/types.ts:687-730`) | Learn the state-machine and checkpoint shape. Rill's task schema should add its own goal, scope, acceptance, and verified-result fields as documents or task input; Durable has no built-in goal or verification semantics. |
| A process dies during an effect; verify or report unknown instead of repeating | Effect sandwich (`docs/spec.md:2435-2452`), tool `replay: "safe"` policy (`src/harness/tool.ts:228-235`, `src/harness/tool.ts:275-306`), task `memo` (`src/types.ts:302-305`) | Reuse the intent/effect/outcome pattern and a first-writer-wins idempotency key. Rill still needs its own readback check for effects, because Durable trusts the tool author's replay policy and does not verify a file or external service state. |
| Task cancellation and cleanup | Bottom-up abort protocol, abort handler, `abortRequested`, orphan settlement for missing definitions (`README.md:917-989`, `test/harness-tasks-recovery.test.ts:178-390`) | Copy the rule that a task's abort handler runs after owned work ends, and that an aborted task with no usable definition settles as orphaned rather than disappearing. |
| Background work while foreground chat stays responsive | Background flag on tasks and background abort boundary (`README.md:953-962`, `README.md:917-921`), `submission.whenBusy: "steer" / followUp` (`src/harness/submissions.ts:255-301`) | The separation of foreground and background ownership, and the steer/follow-up distinction, are directly relevant to Rill's Phase 3 step 2. |
| Delegation and worklines | Task-owned conversations, child tasks with `allSettled`/`failFast`/`any`, `SubmissionSettled` notification, `watchTaskGraph` (`README.md:435`, `README.md:964-1006`) | The ownership model (a child cannot outlive its owner unless marked background) and explicit wait policies are a strong reference for Rill's workline design. Durable does not implement Rill's workline grouping or report-only parent summaries. |
| Scheduled follow-ups | Durable sleep with stored deadline, `wake()` earliest time, `onWake`, signals with duplicate/expired semantics (`src/types.ts:715-725`, `src/harness/scheduler.ts:570-590`, `src/signals.ts:198-298`) | Directly transfer the stored-sleep and one-wake-per-key rules. Rill still needs its own schedule definition, source check, one-report rule, retry cap, and duplicate-report guard. |
| Crash-loop stopping | `restartLimit` default 5 and per-task restart count (`src/harness/agent.ts:60-66`, `README.md:263-271`) | Adopt a bounded restart count and a visible report when a task keeps dying, rather than retrying forever. |
| Restarting a pending task without resending input | `requestId` deduplication before commit (`src/harness/submissions.ts:230-238`) and `harness.submission(id)` (`README.md:129-138`) | Apply the same admission key to Rill's messages and task starts so a retry cannot duplicate work. |
| Task visibility | `pi.live`, `watchTaskGraph`, `inspect`, committed documents (`README.md:991-1006`, `README.md:588-639`) | Learn the read-only view model: expose task status, owner edges, waits, and failure reasons from committed records rather than from process memory. |

If the owner later considers adopting the package itself rather than reimplementing these mechanisms, the realistic options are: (a) run a separate Pi Durable Harness for background tasks alongside Rill's existing harness, which duplicates model configuration, storage, and tool policy and would need a bridge; (b) replace Rill's session/turn/compaction layer with Pi Durable, which is a large architectural change and conflicts with Rill's current harness ownership; or (c) port the specific patterns into Rill's own storage and scheduler. The package is published and MIT-licensed, so option (a) or (b) is technically possible, but this reading does not show a small supporting API that preserves Rill's current turn and session design.

### 7.3 Relationship to `pi-agent-core`

| Question | Rill's current `pi-agent-core` use | Pi Durable |
|---|---|---|
| Unit of execution | One in-memory turn through `runAgentLoop`; the caller supplies system message, tools, model stream, and hooks. Rill persists the result and session around it. | A durable `Harness` with a Session, submissions, tasks, documents, and a persisted `pi.generation` state machine. |
| Restart behavior | The process owns the turn; Rill's entry point excludes incomplete messages and never dispatches a saved call. | `open()` reconciles `running` → `pending`, resumes phases from checkpoints, retries model attempts, and replays safe tools. |
| Tool model | Rill supplies its own restricted tools built from `pi-coding-agent` factories to `runAgentLoop`. | `pi.tool` tasks, extension registry, plugin hooks, `ExecutionEnv`, nested calls, parks, and replay policy. |
| Session storage | Rill's `SessionManager` and its own `executeTurn`/lock; `proper-lockfile` coordinates processes. | Session owns its own storage and expects one writing process; SQLite/JSONL/Memory/IndexedDB adapters are built in. |
| Prompt and compaction | Rill assembles a prompt builder and context policy; compaction is built around Pi coding-agent exports. | Extension prompt sections, positional `pi.system` entries, built-in `pi.compaction` task, and a full `pi.live` state document. |
| Dependency on Pi packages | Uses `pi-ai`, `pi-agent-core`, `pi-coding-agent`, `pi-mcp`, `pi-schema`, `pi-tui`. | Uses `pi-ai`, `pi-codemode`, `pi-schema`, `pi-telemetry`, `chord`, and related libraries; does not use `pi-agent-core` or `pi-coding-agent`. |

In short, `pi-agent-core` is a loop library; Pi Durable is a runtime built around an alternative loop that owns the whole lifecycle. Rill's harness and Pi Durable solve overlapping problems with different ownership boundaries.

### 7.4 Five mechanisms worth studying next for Rill

1. **Task checkpoints and the effect sandwich** (`src/types.ts:238-240`, `src/types.ts:373-396`, `docs/spec.md:2435-2452`): is a concrete way to make task progress durable and to resume without repeating an effect. Rill's [saved tasks](../../architecture.md#saved-tasks) take the two records around an effect and add what this package leaves to the task: an independent check of the file after a crash.
2. **Durable sleeps and signals with typed payloads** (`src/signals.ts:74-95`, `src/signals.ts:198-250`, `src/types.ts:715-725`): gives scheduled follow-ups and approval waits a stored, process-free waiting model, including duplicate and expiry rules.
3. **Submission admission and `requestId` deduplication** (`src/harness/submissions.ts:209-238`): a precise pattern for preventing duplicate inputs and task starts across retries and restarts.
4. **Ownership and structured waits** (`README.md:917-1006`, `test/harness-ownership.test.ts:199-238`): foreground/background boundaries, `allSettled`/`failFast`/`any`, and bottom-up abort are directly useful for Rill's background work and worklines.
5. **Tool replay policy and parking** (`src/harness/tool.ts:228-235`, `src/harness/tool.ts:275-306`, `README.md:398-438`): tells a caller which tool calls can safely rerun after a crash and how to wait without holding a process; Rill should keep its own restricted tool dispatcher and add crash-safe idempotency only where the effect is understood.

## 8. Parts not suitable for Rill

- **The experimental API as a dependency of Rill's core harness.** The package says its API can change without notice (`README.md:3`). Recent releases include breaking changes in `Conversation.abort()` and other types (`CHANGELOG.md:25-93`). Rill's architecture favors small, tested public mechanisms and keeps its own turn entry point; adopting Durable today would put a fast-moving whole harness on the critical path. This is a judgment from the version and changelog, not a measured failure.
- **Single-writer storage without cross-process locking.** Rill's current session store coordinates concurrent terminals with `proper-lockfile`; Durable documents "one process writes a storage at a time; there is no cross-process locking" (`README.md:1093`). Using it in a multi-process Rill setup would require an external fencing/lock layer or a different storage ownership design.
- **SQLite durability defaults.** `synchronous = NORMAL` with WAL protects process crashes but can lose the newest commit on power or host failure (`README.md:1068`, `../chord/src/sqlite/node.ts:220-222`). Rill should not claim stronger durability than the chosen storage provides, and should decide explicitly whether that tradeoff is acceptable for task records.
- **The whole conversation and tool lifecycle.** Pi Durable's `NodeExecutionEnv` allows absolute paths and runs commands in a shell without Rill's per-turn workspace grants or Bubblewrap restrictions (`src/env/node.ts:73-86`, `src/tools/bash.ts`). Its built-in tools and extension registry are not Rill's restricted tools, trusted project-resource loader, or MCP allowlist. Replacing those with Durable's would remove safeguards Rill already tests; adding them back as hooks is possible but means duplicating Rill's policy layer.
- **Compaction and prompt ownership.** Durable owns prompt sections, positional system entries, compaction selection, and provider requests. Rill has its own tested prompt builder, context budget checks, and compaction path; moving them into Durable would require rewriting the [architecture boundaries](../../architecture.md#implementation-boundaries) and revalidating the harness acceptance checks.
- **A broad dependency and coupling footprint.** Durable pulls Chord, pi-codemode, pi-images, photon, and diff into the dependency graph (`package.json:185-194`). Its 1.12.0 package is not a small task utility; Rill's current policy prefers not to add a large dependency merely to reduce code.
- **Durable's non-goals do not match Rill's open problems.** The spec lists no cross-session rewindable documents, no automatic checkpoint heuristic, no CRDT/offline merge, no automatic corruption repair, and no forced termination of non-cooperative extension code (`docs/spec.md:7745-7761`). Rill's personal memory, correction/forgetting, and portable-file requirements would still need to be designed and built outside Durable.
- **Batty's patching burden is a warning.** A serious consumer already patches `pi-durable` for external turns, code mode, replay policy, stream watchdogs, and compaction retention ([Batty patch notes](https://github.com/jeffton/batty/blob/6a77815d3c813217979d35aaa0a461b3ba015519/patches/README.md)). Adopting the package without those hooks would mean either carrying patches or waiting for upstream changes.

## 9. Official materials, fixed source links, and research limits

Official pages read on 2026-12-28:

- [Pi Durable package README](https://github.com/earendil-works/pi/blob/d5c6ac060b2949b62a0ff274da7e27fb10ed0cbb/packages/durable/README.md)
- [Normative specification](https://github.com/earendil-works/pi/blob/d5c6ac060b2949b62a0ff274da7e27fb10ed0cbb/packages/durable/docs/spec.md), [group-commit design note](https://github.com/earendil-works/pi/blob/d5c6ac060b2949b62a0ff274da7e27fb10ed0cbb/packages/durable/docs/group-commit.md), [changelog](https://github.com/earendil-works/pi/blob/d5c6ac060b2949b62a0ff274da7e27fb10ed0cbb/packages/durable/CHANGELOG.md)
- [npm package](https://www.npmjs.com/package/@earendil-works/pi-durable) (registry query returned 1.12.0, MIT)
- [Pi repository](https://github.com/earendil-works/pi/tree/d5c6ac060b2949b62a0ff274da7e27fb10ed0cbb)
- [Pi AI](https://github.com/earendil-works/pi/tree/d5c6ac060b2949b62a0ff274da7e27fb10ed0cbb/packages/ai), [Chord](https://github.com/earendil-works/pi/tree/d5c6ac060b2949b62a0ff274da7e27fb10ed0cbb/packages/chord)

Fixed-commit source map (paths are relative to `packages/durable`):

| Source | Permanent link |
|---|---|
| Package manifest | [package.json](https://github.com/earendil-works/pi/blob/d5c6ac060b2949b62a0ff274da7e27fb10ed0cbb/packages/durable/package.json) |
| Public exports | [src/index.ts](https://github.com/earendil-works/pi/blob/d5c6ac060b2949b62a0ff274da7e27fb10ed0cbb/packages/durable/src/index.ts) |
| Harness open and wiring | [src/harness/harness.ts](https://github.com/earendil-works/pi/blob/d5c6ac060b2949b62a0ff274da7e27fb10ed0cbb/packages/durable/src/harness/harness.ts) |
| Session mutation line and commits | [src/session/session.ts](https://github.com/earendil-works/pi/blob/d5c6ac060b2949b62a0ff274da7e27fb10ed0cbb/packages/durable/src/session/session.ts) |
| Transactions and document drafts | [src/session/transaction.ts](https://github.com/earendil-works/pi/blob/d5c6ac060b2949b62a0ff274da7e27fb10ed0cbb/packages/durable/src/session/transaction.ts) |
| Task scheduler and recovery | [src/harness/scheduler.ts](https://github.com/earendil-works/pi/blob/d5c6ac060b2949b62a0ff274da7e27fb10ed0cbb/packages/durable/src/harness/scheduler.ts) |
| Generation task loop | [src/harness/generation.ts](https://github.com/earendil-works/pi/blob/d5c6ac060b2949b62a0ff274da7e27fb10ed0cbb/packages/durable/src/harness/generation.ts) |
| Tool task and replay | [src/harness/tool.ts](https://github.com/earendil-works/pi/blob/d5c6ac060b2949b62a0ff274da7e27fb10ed0cbb/packages/durable/src/harness/tool.ts) |
| Compaction task | [src/harness/compaction.ts](https://github.com/earendil-works/pi/blob/d5c6ac060b2949b62a0ff274da7e27fb10ed0cbb/packages/durable/src/harness/compaction.ts) |
| Submissions and request IDs | [src/harness/submissions.ts](https://github.com/earendil-works/pi/blob/d5c6ac060b2949b62a0ff274da7e27fb10ed0cbb/packages/durable/src/harness/submissions.ts) |
| Inbox and boundaries | [src/harness/inbox.ts](https://github.com/earendil-works/pi/blob/d5c6ac060b2949b62a0ff274da7e27fb10ed0cbb/packages/durable/src/harness/inbox.ts) |
| Signals | [src/signals.ts](https://github.com/earendil-works/pi/blob/d5c6ac060b2949b62a0ff274da7e27fb10ed0cbb/packages/durable/src/signals.ts) |
| Core types | [src/types.ts](https://github.com/earendil-works/pi/blob/d5c6ac060b2949b62a0ff274da7e27fb10ed0cbb/packages/durable/src/types.ts) |
| Documents | [src/documents.ts](https://github.com/earendil-works/pi/blob/d5c6ac060b2949b62a0ff274da7e27fb10ed0cbb/packages/durable/src/documents.ts) |
| Built-in entries | [src/entries.ts](https://github.com/earendil-works/pi/blob/d5c6ac060b2949b62a0ff274da7e27fb10ed0cbb/packages/durable/src/entries.ts) |
| Default settings | [src/harness/agent.ts](https://github.com/earendil-works/pi/blob/d5c6ac060b2949b62a0ff274da7e27fb10ed0cbb/packages/durable/src/harness/agent.ts) |
| Extension definitions | [src/harness/define.ts](https://github.com/earendil-works/pi/blob/d5c6ac060b2949b62a0ff274da7e27fb10ed0cbb/packages/durable/src/harness/define.ts) |
| Registry and built-ins | [src/harness/registry.ts](https://github.com/earendil-works/pi/blob/d5c6ac060b2949b62a0ff274da7e27fb10ed0cbb/packages/durable/src/harness/registry.ts) |
| SQLite schema | [src/storage/sqlite/schema.ts](https://github.com/earendil-works/pi/blob/d5c6ac060b2949b62a0ff274da7e27fb10ed0cbb/packages/durable/src/storage/sqlite/schema.ts) |
| SQLite storage | [src/storage/sqlite/storage.ts](https://github.com/earendil-works/pi/blob/d5c6ac060b2949b62a0ff274da7e27fb10ed0cbb/packages/durable/src/storage/sqlite/storage.ts) |
| SQLite Node adapter | [src/storage/sqlite/node.ts](https://github.com/earendil-works/pi/blob/d5c6ac060b2949b62a0ff274da7e27fb10ed0cbb/packages/durable/src/storage/sqlite/node.ts) |
| SQLite Node configuration | [packages/chord/src/sqlite/node.ts](https://github.com/earendil-works/pi/blob/d5c6ac060b2949b62a0ff274da7e27fb10ed0cbb/packages/chord/src/sqlite/node.ts) |
| JSONL storage | [src/storage/jsonl/storage.ts](https://github.com/earendil-works/pi/blob/d5c6ac060b2949b62a0ff274da7e27fb10ed0cbb/packages/durable/src/storage/jsonl/storage.ts) |
| Node execution environment | [src/env/node.ts](https://github.com/earendil-works/pi/blob/d5c6ac060b2949b62a0ff274da7e27fb10ed0cbb/packages/durable/src/env/node.ts) |
| Coding tools | [src/tools/index.ts](https://github.com/earendil-works/pi/blob/d5c6ac060b2949b62a0ff274da7e27fb10ed0cbb/packages/durable/src/tools/index.ts) |
| Recovery example | [test/examples/12-recovery.ts](https://github.com/earendil-works/pi/blob/d5c6ac060b2949b62a0ff274da7e27fb10ed0cbb/packages/durable/test/examples/12-recovery.ts) |
| Child-task example | [test/examples/23-child-tasks.ts](https://github.com/earendil-works/pi/blob/d5c6ac060b2949b62a0ff274da7e27fb10ed0cbb/packages/durable/test/examples/23-child-tasks.ts) |

Research limits:

- **Static only.** No Pi Durable test, benchmark, example, build, or real provider call was run; test names show what the repository intends to cover, not that the current checkout passes.
- **One upstream checkout.** Findings describe commit `d5c6ac060b2949b62a0ff274da7e27fb10ed0cbb` only. The package is experimental and the changelog shows frequent changes; a later version may differ.
- **Batty is a secondary consumer reading.** Batty's use was read from its committed source and patch notes at `6a77815d3c813217979d35aaa0a461b3ba015519`; its local patches mean some behavior it relies on is not in upstream 1.11.0 or 1.12.0.
- **No Rill trial.** No Pi Durable dependency was added to Rill, no Rill tool or session was adapted to it, and no compatibility test between Rill and Pi Durable was run. The Phase 3 suggestions are source-based proposals, not verified Rill behavior.
- **Inferences are limited to the stated architecture judgment.** Statements about fit with Rill come from comparing the source with Rill's [architecture](../../architecture.md) and [roadmap](../../phase.md); they are not measured performance, reliability, or migration results.
