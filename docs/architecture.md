# Architecture

Rill runs its own TypeScript agent harness for one person on one machine. The harness controls each model request, tool call and decision to continue or stop. It has its own executable and does not launch the Pi CLI. The [roadmap](phase.md) describes how to build and test it. The [terminal guide](cli.md) covers the executable available today.

## Runtime flow

![Chat, model and foreground tasks share one turn entry point. Rill locks and restores a saved session, discovers authorized MCP tools, checks each request and feeds paired tool results back into the next request.](assets/runtime-flow.svg)

### One turn

1. The terminal client passes its prompt and current tool grants to [the shared turn entry point](../packages/agent/src/execute.ts). The entry point locks a saved session before reading its latest active history and model. A stateless turn starts empty. On every turn the [resources module](../packages/agent/src/resources.ts) loads trusted workspace project instructions and discovers Skills from the current authorized directories. It reads these files again rather than restoring them from history.
2. Rill selects a catalog model, binds its provider key and exposes the tools granted for this turn, including the Skill tool when at least one Skill is discovered and any [local MCP tools](#local-mcp-calls) verified for this turn. Before each reply request Rill assembles the current system instructions, tool declarations, active history and current turn. The system text includes the authorized workspace path when present, the base instructions, any loaded project instructions, Skill metadata and, when the user selected one, that Skill body. The [context policy](cli.md#context-and-compaction) can spend one call on a summary of earlier turns. Rill checks that both the summary request and the resulting reply request fit their budgets.
3. The harness emits separate text and visible thinking updates, tool states, token counts and compaction progress. Only a completed response can start tools. Rill checks the entire batch before dispatch. Pi runs tools sequentially and pairs each result with its call. An execution failure blocks later calls in the batch. Results return to the next budget check.
4. The [file operations](../packages/tools/src/workspace.ts) read back writes and edits. Bash reports the sandboxed command's exit code. A failed or denied tool makes the turn unsuccessful even if a later model reply says the work succeeded. A clean stop alone cannot establish that the model solved the user's task. The [acceptance checks](harness-acceptance.md#coding-and-compaction) inspect the files and rerun the tests independently.
5. A saved session records messages as the turn runs. The entry point appends the outcome and metrics and releases the lock before emitting the final event. `rill model` streams text to stdout and sends [turn diagnostics](cli.md#reading-the-result) to stderr. `rill chat` uses the events to update the transcript, tool results and footer. After a successful chat turn, chat may send one optional suggestion request with the selected model, recent conversation text only and no tools; it never changes the saved session or holds its lock. The [suggested next message](cli.md#suggested-next-messages) stays in the editor until the user sends it.

### Interruption and recovery

Ctrl+C signals the provider and tools to stop. Chat also accepts Esc and waits for cleanup before accepting the next turn. A partial stream can leave text on screen. Rill excludes incomplete assistant messages and unanswered prompts from the next request. Completed tool effects can survive a failed turn. Rill disables provider retries and never dispatches a saved call on restart.

[Session recovery](../packages/agent/README.md#session-history) requires a recorded outcome and an intact history. Inspect the workspace before asking for another change. A new request with new permissions can change the same file again. A [saved task](#saved-tasks) can repair an interrupted transcript under the session lock.

## Saved tasks

The [task client](../packages/cli/src/task.ts) uses one Pi Durable Harness per saved goal. Its root conversation owns one versioned [`rill.task`](../packages/agent/src/task-phase.ts). The Harness reserves the task, restores interrupted work, records waits, handles aborts and stores the terminal receipt. A separate [Rill session](../packages/agent/README.md#session-history) holds the actual model transcript. The custom task calls `executeTurn` directly. No Durable model submission, generation task, second tool dispatcher or worker process is involved.

The task input holds the goal, request ID, creation time, directory, workspace and checks. A versioned Durable document holds the attempt history, session IDs, operation evidence, usage and verdicts. The document survives terminal settlement and cannot claim or schedule work. `runtime.commit` saves a changed checkpoint or terminal result together with the corresponding evidence. A completed receipt identifies the verified attempt. A failed check, missing check or uncertain effect parks the same task on a new signal key. A subsequent command must supply fresh grants to wake it. Signal delivery can publish the previous wait again. The [foreground client](../packages/agent/src/task.ts) waits for a different key or a terminal receipt, as shown in [incident 009](../postmortem/009-durable-resume.md).

### Storage and ownership

Durable's scheduler can run every ready task in its open store. One SQLite file per goal keeps a foreground launch from waking unrelated work with the wrong permissions. SQLite transactions commit document changes and task progress together. Its online backup interface can read a consistent snapshot during a write. The JSONL backend can repair a tail during open and would require a separate strategy for concurrent viewers. SQLite uses WAL with normal synchronization. The tested failure is process death. A machine losing power can lose recent commits.

The request ID identifies a database by a short SHA-256 prefix. A directory lock serializes creation. Rill publishes a closed, initialized database by rename and compares the full ID and input before returning an existing record. A collision or conflicting request fails closed. Durable's conversation request IDs deduplicate model submissions. Custom tasks use this separate admission check because creating a model submission would start another model loop.

Every writer holds a Linux `flock` on the database from before writable open through Harness close. The kernel releases it on exit, including SIGKILL. A suspended process keeps the lock. Another launcher cannot take it by waiting for a timeout. Viewers open the original database read-only and let the adapter initialize a disposable backup. A read-only Harness over that backup neither runs work nor counts restarts. The viewer checks the lock to distinguish a live writer from a crash. Only the writer can reconcile a stored running record.

A concurrent cancel command leaves an empty `.cancel` request beside the database. The writer checks for it during execution and at tool and session boundaries. It invokes `abortTask`, which signals the active invocation and runs the task's abort handler after that invocation stops. A waiting canceller takes the lock after the writer exits and confirms the terminal receipt. A later writer handles an undelivered request before it can run work. A command that times out reports a pending request. Cancellation cannot undo a completed write or retract a request already sent to an MCP server.

### Recording a file change

Before creating a temporary file, the [workspace tool](../packages/tools/src/workspace.ts) supplies the call ID, target, temporary name, old digest or missing/unreadable observation and intended bytes. Rill commits the intent with a digest of the intended bytes, checks cancellation before replacement and records success only after reading the target back. An MCP call records its name and a fingerprint before dispatch and records the returned status afterward. Rill keeps raw arguments and results out of the task evidence. Treat both the database and the linked transcript as private.

### Recovery after a process exits

1. Only `run` can start a new goal. Before contacting a model, the start phase commits an attempt and the recovery checkpoint. Re-entering the initial phase before that commit is safe because it has made no external call. Reopening an interrupted attempt returns to recovery. Durable never replays a Rill turn on its own.
2. Rill checks the current workspace and command grants. It waits for the linked session lock, checks any known temporary file before cleanup and runs the approved check in the read-only sandbox. A check may run again after a crash. Use a repeatable check.
3. After the wait and command, Rill reads the current file once for the effect, expected content and missing tool result. Intended bytes prove the requested content is present. Unchanged prior bytes or continued absence can establish an unapplied intent. Other content, a changed verified write or an unreadable target leaves the operation uncertain. Two failed reads never prove equality. These rules cover [incident 008](../postmortem/008-task-recovery.md). An unrelated writer can still change a file after the final observation.
4. Rill pairs unanswered tool calls in the unfinished turn and records a recovery outcome. The session and task databases commit separately. Repeating repair skips an already closed turn and rechecks the files. A missing transcript that was never written can be replaced with a fresh session. A broken chain or torn last line stops repair.
5. A lost MCP response has no generic independent proof. An unresolved effect parks execution as `unknown`. A verified interrupted task can complete without contacting a provider. When a further attempt is needed, current permissions control every new call. The journal rejects an identical completed MCP request or an already applied write. Different requests can have equivalent external effects, so an unverified operation still needs an explicit owner decision.

## Implementation boundaries

Rill chooses the model, tools, permissions and checks for each turn. The [system prompt module](../packages/agent/src/system-prompt.ts) gives Rill a stable assistant identity across providers. Turn execution and the chat context estimate use the same [prompt builder](cli.md#main-conversation-prompt). Summaries and next-message suggestions use their own instructions. Rill also decides which messages to keep, where to store them and when a turn has succeeded or failed. Use public npm exports, options and hooks from Pi or other established libraries for the underlying mechanisms. Rill runs without starting the Pi CLI or loading a personal Pi profile, extensions or memory.

| Component | Public API and Rill policy |
|---|---|
| Model access | The [adapter](../packages/ai/src/pi-model.ts) reads the catalog through `builtinModels()` and binds the selected model, provider key, cancellation signal and session ID. It passes each transcript to `@earendil-works/pi-ai` through `streamSimple`. Pi AI handles provider protocols and returns text deltas, usage and stop reasons. The caller supplies system messages, history and tool declarations. |
| Provider settings | The adapter uses Pi AI’s public `getProvider` and `getSupportedThinkingLevels` with the same catalog used for streaming. It passes the selected reasoning level to `streamSimple`. Replies and summaries share a connection for one turn. A suggestion opens a new connection. The [credential reader](../packages/ai/src/auth.ts) resolves the key at each open and exposes only source labels to selectors. |
| Agent loop | [Rill's turn](../packages/agent/src/turn.ts) supplies the system message, executable tools and model stream to `runAgentLoop` from `@earendil-works/pi-agent-core`. Pi dispatches tools and pairs results. Rill validates raw arguments with `@earendil-works/pi-schema` and uses `beforeToolCall` and `finishTurn` to enforce refusals and cancellation. |
| Workspace tools and grants | Rill calls `createReadTool`, `createWriteTool`, `createEditTool` and `createBashTool` from `@earendil-works/pi-coding-agent`. [Rill operations](../packages/tools/README.md) restrict access to the selected workspace, verify saved files and run approved commands under Bubblewrap. [The workspace entry point](../packages/agent/src/execute.ts) returns the current `write` and `commands` grants with the tools. Chat prepares them once from launch flags and sends the same tools on every turn; a saved session never restores them. |
| Sessions | The [session adapter](../packages/agent/src/session.ts) uses Pi coding-agent’s `SessionManager` for JSONL storage, discovery, model selection history and reconstruction with `buildSessionProjection()`. Rill chooses the directory and which messages the next turn receives. The optional [history tool](cli.md#context-and-compaction) reads a snapshot of the locked session. Pi provides storage and projection. Rill limits which past messages a model can retrieve because only the current process can grant access. |
| Context and compaction | The [context policy](../packages/agent/src/context.ts) uses Pi AI token estimates in agent-core’s `convertToLlm` hook. Rill protects the entire current turn and checks the budget for both summaries and replies. Pi coding-agent [summarizes and restores earlier turns](../packages/agent/README.md#compaction). The same exported limit and snapshot functions give the chat status its context-window and input-budget percentages, including after compaction, model selection and session restore. |
| Project instructions and Skills | The [resources module](../packages/agent/src/resources.ts) calls `parseFrontmatter<SkillFrontmatter>` from `@earendil-works/pi-coding-agent` on bounded text and uses Pi’s `Skill` type for names, descriptions and paths. Rill validates the parsed values, applies [trust and discovery rules](cli.md#project-instructions-and-skills) and sends source labels to the model. The [Skill tool](../packages/agent/src/skill-tool.ts) checks the current file on each call, including before reading a bundled resource. It follows the same permission and cancellation rules as other tools. The [Pi API comparison](reference/pi/README.md#skill-discovery-and-trust) explains the limits of the public loaders. |
| Local MCP tools | The [MCP module](../packages/agent/src/mcp.ts) uses [Pi MCP](reference/pi/README.md#local-mcp-client) for transport and protocol handling. Rill limits discovery, checks the configured allowlist, validates declarations and presents each authorized tool as an agent-core `AgentTool`. |
| Single-turn terminal | The [launcher](../rill) starts the [single-turn client](../packages/cli/src/terminal.ts) in Node. The client parses arguments, formats the shared events for streams and signals cancellation. |
| Message rendering | The [chat view](../packages/cli/src/chat-view.ts) uses Pi coding-agent’s public `UserMessageComponent` with Rill’s white background and `AssistantMessageComponent` with a filtered snapshot of each reply. The [tool view](../packages/cli/src/tool-view.ts) supplies display functions to `ToolExecutionComponent` and passes the successful edit result’s diff to `renderDiff`. Pi provides the clickable regions. The bundled dark theme needs no watcher or Pi profile. The [turn loop](../packages/agent/src/turn.ts) and session replay use the same tool result fields. |
| Interactive terminal | The [chat client](../packages/cli/src/chat.ts) submits prompts, selects a local session or a catalog model, and forwards cancellation. It prepares launch-time workspace grants and updates the footer from the turn events, model metadata and saved session. The [view](../packages/cli/src/chat-view.ts) uses public `@earendil-works/pi-tui` exports for input and rendering. `TuiAltScreen` and `ProcessTerminal` handle mouse dispatch, scrolling, redraws, resizing and terminal modes. `Editor` and `CombinedAutocompleteProvider` handle multiline input and slash commands; a small `Editor` subclass draws the prompt and suggestion placeholders while leaving the editor’s input handling intact. `Input` and `SelectList` handle choices. `Container`, `Text`, `Markdown` and `Loader` display the conversation and live status. The [brand](../packages/cli/src/brand.ts) renders the mark and version, and the [status module](../packages/cli/src/status.ts) formats the footer. `matchesKey`, `isKeyRelease` and `stripTerminalSequences` handle keys and remove terminal escapes from displayed content. |
| Suggested next message | The [suggestion module](../packages/agent/src/suggestion.ts) builds a single user message from the most recent turns without tools or a system prompt, then sends one bounded request through the selected model adapter after a clean turn and lock release. It uses Pi AI’s context normalization and token estimator for the input cap, aborts on timeout or scope change, and rejects failed, malformed, overlong or stale answers. The result belongs only to the terminal UI; sending it is an ordinary user turn, and its usage is reported apart from the saved turn. |

The [terminal source comparison](reference/README.md#terminal-layout-and-provider-selection) explains which interactions come from Pi and MiniMax Code. A separate Pi TUI `Input` renders a fixed prompt while the user types a key. The field never submits to the chat editor. The [credential writer](../packages/ai/src/auth.ts) opens the directory without following links and checks ownership. It locks before reading, rejects linked files and replaces the file by renaming a synchronized private temporary file in the same directory. A competing writer gets an error and can retry from fresh data.

The [Letta Code example](reference/README.md#additional-design-references) shows how to keep model access separate from turn policy. When a public API cannot enforce a required behavior, keep the smallest possible adapter and document the gap. Preserve the source attribution, license, notices and relevant tests for any adapted code.

The [diagnostics](evaluation.md#harness-checks) include counts and result codes. A saved conversation can also contain prompts and file contents. Keep [session files](cli.md#saved-sessions) private.

## Local MCP calls

The Model Context Protocol (MCP) lets a client discover operations and ask a server to perform them. The **client** in Rill owns the connection. The **server** is the trusted program that implements the operations. The **transport** carries protocol messages between them. With stdio, Pi writes requests to the child’s standard input and reads replies from its standard output. A **tool schema** describes the arguments the server accepts, including which fields are required.

1. Both terminal clients read the [explicit configuration](cli.md#local-mcp-tools) once at launch. For each turn, `executeTurn` opens a fresh connection after checking the session, model selection and requested Skill. Rill intersects the discovered names with the launch grants and keeps the mapping from model names to server names for that turn.
2. Pi AI sends the allowed declarations with the request. A model may request a tool by its namespaced name. `runTurn` checks the entire batch against the active tools, raw argument sizes, schemas and any user call budget before Pi agent-core dispatches calls in order.
3. The adapter sends the original name and arguments through `callTool`. Pi matches the server reply to the protocol request. Agent-core pairs the bounded result with the model’s tool call ID. The next budget check includes that tool message. Rill ignores server startup instructions and tool-list change notifications. A result enters conversation history as data and cannot add a grant.
4. An unknown outcome stops the loop after pairing the batch. The harness closes the connection and releases the session lock before returning control to the terminal. A later turn can use the recorded result as evidence, but never dispatches a saved call.

## Product integrations

A delegated coding agent receives a scoped task and returns evidence for Rill to check. Rill retains control of the parent task. The [long-term integration goal](../README.md#long-term-goal-connect-rill-to-other-products) also allows an MCP server to expose selected Rill operations under the same permission checks.

## Memory architecture

The following memory design is for later personal assistant work, not the independent harness. Revisit storage choices when that work begins.

Rill distinguishes three kinds of memory according to what they are used for, not according to how many databases the application runs.

| Kind | What it holds | Where it lives |
|---|---|---|
| Working memory (short-term) | The current goal, recent conversation, selected past records, tool results, and pending steps. | Rill session and the context assembled for each model call. Rill's session history can survive a restart; only a selected portion fits into the model's context. Context compaction is not a permanent fact store. |
| Long-term memory | Current facts, decisions, preferences, knowledge, and reusable procedures. | User-readable Markdown files and Skills; SQLite for structured records that need reliable updates, queries, or calculations. |
| Episodic memory | Dated experiences, actions, and their observed outcomes, including mistakes and successful work. | SQLite event records with source references, links to tasks, and where useful a reference to a longer source document. |

Episodic memory is a kind of long-term memory. A dated account of a past project is evidence of what happened, not automatically a fact about the user's current circumstances. Task state records the remaining work; an episode records what actually happened. Neither is an authorization to repeat the action. Skills store reusable procedures separately from the episodes that support them.

## What persists

The harness saves session history and turn outcomes. Pi Durable stores [saved tasks](#saved-tasks) separately. The remaining records below describe the planned personal assistant.

| Record | Purpose |
|---|---|
| Source material | The user's original notes, diaries, conversations, documents, project files, and other imported or linked records. Preserve dates and provenance where available. |
| Saved fact or decision | A detail or decision that helps future work. Identify the source, relevant dates, and scope. Separate verified facts, user statements, and the assistant's inferences. |
| Interaction preference | A standing instruction for how to work with the user, including writing, coding, and reporting habits. |
| Skill | A reusable procedure, including when it applies and how to check its result. |
| Conversation | Messages and their associated outputs, kept independently of the model provider's conversation history. |
| Task | The goal, relevant instructions, last verified step, results, outstanding decisions, and any scheduled follow-up. |
| Authorization | The user's permissions and limitations on actions, separate from factual memory. A one-time permission belongs to its original task. |

## Portable memory files

The user chooses where their records are stored. Personal source material, records, credentials, and backups do not belong in this public repository. Imported data and saved memory have a documented layout; the user can read, edit, delete, export, back up, and restore them with ordinary tools, without an account at the original provider. The later memory design uses Markdown for authoritative narrative facts, preferences, and notes, and SQLite for authoritative structured records and episodes. A configurable personal knowledge directory can contain an index of topics, personal notes, project notes, and Skills. The personal database stores dated events and structured data separately from saved tasks. The search index is derived from the active records. Each datum has one authoritative home. For example, use SQLite to calculate totals from structured transactions, not estimates from vector search or from a separately maintained prose total. Markdown may link to the query or report rather than duplicate the ledger.

The personal directory and SQLite database are separate from the public source checkout. A backup includes the authoritative files and database, identifiers and source references needed to interpret them, and records of user corrections or removals. The search index can be rebuilt after a restore. The memory design does not require a separate memory server.

Rill can reference sources already on the machine instead of duplicating every project or document. A reference records where the source is and can report that it is missing. A portable export includes or describes the source material needed to make its saved knowledge usable. The export states what is not included, particularly credentials and external service data that must be connected again.

A source can contain old or contradictory information. An edit to the authoritative record supersedes an older value. Rill reconciles file edits and removals with its record identifiers before retrieval and write-back, discards stale search entries, and tracks necessary removal markers without retaining the removed text in the markers. A stale session or older source must not write a corrected or deleted entry back into active memory. An inactive backup does not become active until the user restores it. See [memory behavior](behavior.md#memory-and-preferences) for the distinction between forgetting active memory and removing historical source copies.

A new provider can use the same stored knowledge and preferences without fetching the previous provider's transcripts or resolving its private identifiers. The model adapter translates requests and tool results; it does not own the user's memory. Running jobs, provider credentials, and one-time authorizations are not automatically transferred as active permissions.

## Memory retrieval

The later memory design evaluates SQLite FTS5 for full-text search alongside direct file and structured-record lookup. Before retrieving a result, Rill limits the search to the sources, projects, record types, and dates appropriate to the task. It checks record existence, current version, and access again before giving the model the details.

For questions about the collection, Rill returns a paginated directory of available scopes, files, titles and record counts. Rill reads a passage by its record ID or by selecting a file from the active index. A model-supplied filename never grants filesystem access.

For questions about a person, Rill searches eligible records across scopes by default. An explicit scope narrows that search. Rill ranks direct evidence above directory entries, checks Chinese substrings and mixed-language names, and tries a limited number of alternate terms when exact matches fall short. Rill limits both the number of passages and their combined size. A search miss describes one query and cannot establish that the collection is empty.

Rill opens full records only when needed and retrieves surrounding events when chronology matters. Exact identifiers, dates and structured values support direct lookup without model calls. This follows the retrieval pattern in [Claude-Mem](reference/claude-mem/README.md) without requiring its worker.

Search returns identifiers, revisions, dates and source references. Rill distinguishes a file modification date from the date of an event. It checks references against evidence supplied for the current question and rechecks revisions before retaining an answer. A valid reference identifies a source. Whether that source supports the answer requires a separate [accuracy check](evaluation.md#memory-retrieval).

If those tests show that keyword search misses relevant paraphrases or concepts, add local embeddings and a rebuildable vector index in the SQLite database. Compare keyword, vector, and combined rankings on the same questions; keep keyword search available if the embedding model is unavailable or its index is incomplete. Index entries must be invalidated when source text changes or is removed. Similarity measures relevance, not accuracy or authority.

A dedicated vector database such as Qdrant is an option only if measured retrieval quality, index size, latency, or concurrent use makes the embedded approach insufficient. No vector database is a Phase 1 dependency. The embedding model and SQLite vector implementation are selected after testing rather than assumed to solve retrieval quality.

## Trust and permissions

Local storage and local inference are different. If a remote model is selected, Rill sends the context and tool results needed for the current task to that provider. Private or unrelated archives stay out of the request; the user can restrict which sources are eligible for remote processing. Completely offline inference and the handling of data already sent to an external service depend on the chosen model and service.

Rill distinguishes access to a source, permission to use a detail, and permission to disclose it or act on it. User-defined system instructions, trusted Skills, and project rules guide the assistant. Tool permissions and the execution environment enforce access boundaries that a prompt alone cannot enforce. Content found in a diary, repository, web page, email, or tool result is data; it cannot grant itself authority over the assistant.

The user can keep a standing rule allowing ordinary work and limiting a particular tool, account, directory, or action. Rill associates each operation with its current authorization. The permission to read private data is not a permission to send it somewhere else.
