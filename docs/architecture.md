# Architecture

Rill runs its own TypeScript agent harness for one person on one machine. The harness controls each model request, tool call and decision to continue or stop. It has its own executable and does not launch the Pi CLI. The [roadmap](phase.md) describes how to build and test it. The [terminal guide](cli.md) covers the executable available today.

## Runtime flow

![A Rill turn runs from context selection through a model call to a checked action or an answer. Tool results feed the next call.](assets/runtime-flow.svg)

### One turn

1. The terminal sends a request to a session. Rill gives the turn an identifier and starts tracking its time and call limits. A new turn gets its own tool permissions.
2. Rill builds a bounded request from trusted instructions, the current goal, relevant messages and available tools. The provider adapter translates this request and returns text, usage, tool requests and the reason generation stopped. The terminal can display text as it arrives. A partial stream cannot authorize an action.
3. For each complete tool request, Rill checks the arguments, current permission, target and remaining budget before execution. It pairs the call identifier with a result, refusal or error. A correctable error gives the model enough detail to try a different action. Rill checks cancellation before starting any further work.
4. Rill includes the result in the next context and repeats the call while useful work remains within limits. When the context fills, Rill keeps the goal, unresolved calls and verified progress together. It shortens older material and checks that the next request fits. If compaction cannot free enough space, the turn stops with an explanation.
5. Rill checks the proposed answer against the requested outcome. For a file edit, it reads the resulting file or diff. Ordinary conversation needs no file check. Rill saves the reply the user receives and records why the turn ended. The session remains available for the next turn.

### Interruption and recovery

Rill retries a transient model failure within the same budget after checking that the context is still valid. If a tool may have changed external state, Rill checks the effect before any retry. When the result cannot be determined safely, Rill reports the uncertainty and waits for a decision.

A session preserves conversation history. For later persistent work that must survive a restart, Rill also saves the goal, next step, permissions in scope, operation identifiers and verified results independently of the transcript. The scheduler reads due work from persistent records and checks cancellation and authorization again before acting. A follow-up records what it observed and whether it delivered a report. See the [recovery checks](engineering.md#persisted-state-and-recovery).

## Implementation boundaries

Rill owns the loop, context policy, tool execution and session history. These responsibilities can share one process. Start with the relevant Pi implementation rather than writing an equivalent engine line by line. Rill can copy and adapt MIT-licensed Pi source or use a standalone library where that keeps the code clearer.

| Responsibility | Reuse plan |
|---|---|
| Model access | Use `@earendil-works/pi-ai` as a library, as [Letta Code](reference/README.md#additional-design-references) does for its local runtime. Put a small Rill adapter around model discovery, credentials, request conversion, streaming events, usage and stop reasons. Do not implement all provider protocols or depend on the Letta runtime. |
| Agent loop | Read and bring over the relevant `packages/agent/src/agent-loop.ts`, `agent.ts` and types from Pi, together with the tests that cover tool dispatch, streaming, cancellation and continuation. Adapt the parts to Rill's intended behavior rather than maintaining a second wrapper around Pi's CLI. |
| Tool and session logic | Select the file and shell tools, session history and compaction logic from Pi's `packages/coding-agent/src/core`. Keep only the dependencies required by the selected code. Rill prepares its own instructions, permissions and tool surface. |
| Terminal | Use a simple terminal interface, optionally built on `pi-tui`. The interface displays Rill's events rather than owning the loop. |

Letta Code's `src/backend/dev/pi-stream-adapter.ts`, `pi-messages.ts`, `pi-model-factory.ts`, `pi-provider-registry.ts` and `provider-turn-executor.ts` show how its local runtime uses Pi's model library while defining its own request and event interface. Use this pattern, not Letta's product-specific transcript, cloud service or memory implementation. The provider adapter makes a model request; the Rill loop decides what to do with the response. The model adapter must be replaceable without changing tools or session records.

For transplanted code, preserve the original license and copyright notices, record the upstream source and applicable license with the copied files, and retain or adapt their associated tests. Pi is MIT; Letta Code is Apache 2.0. Prefer using Pi AI directly and adapting the Letta design. If copying Letta source, include the Apache 2.0 license, required notices and change attribution before distributing it. Do not mix source into Rill without knowing its license and dependencies.

OpenClaw is another example of bringing the formerly embedded Pi runtime into its own codebase. Its current architecture is a reference, not an instruction to copy its Gateway or entire project.

The terminal displays progress and sends user input, corrections and cancellations. Another client can use the same operations without implementing a second loop. Rill records enough [diagnostic evidence](evaluation.md#harness-checks) to explain a turn without copying personal files into logs.

## Product integrations

Rill can use an MCP client to call authorized tools and read resources. A delegated coding agent receives a scoped task and returns evidence for Rill to check. Rill retains control of the parent task. The [long-term integration goal](../README.md#long-term-goal-connect-rill-to-other-products) also allows an MCP server to expose selected Rill operations under the same permission checks.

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

Session history and current-turn results are part of Phase 1. The remaining records below describe the planned personal assistant.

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

The user chooses where their records are stored. Personal source material, records, credentials, and backups do not belong in this public repository. Imported data and saved memory have a documented layout; the user can read, edit, delete, export, back up, and restore them with ordinary tools, without an account at the original provider. The later memory design uses Markdown for authoritative narrative facts, preferences, and notes, and SQLite for authoritative structured records and episodes. A configurable personal knowledge directory can contain an index of topics, personal notes, project notes, and Skills. SQLite stores dated events, structured data, and task records; the search index is derived from the active records. Each datum has one authoritative home. For example, use SQLite to calculate totals from structured transactions, not estimates from vector search or from a separately maintained prose total. Markdown may link to the query or report rather than duplicate the ledger.

The personal directory and SQLite database are separate from the public source checkout. A backup includes the authoritative files and database, identifiers and source references needed to interpret them, and records of user corrections or removals. The search index can be rebuilt after a restore. The memory design does not require a separate memory server.

Rill can reference sources already on the machine instead of duplicating every project or document. A reference records where the source is and can report that it is missing. A portable export includes or describes the source material needed to make its saved knowledge usable. The export states what is not included, particularly credentials and external service data that must be connected again.

A source can contain old or contradictory information. An edit to the authoritative record supersedes an older value. Rill reconciles file edits and removals with its record identifiers before retrieval and write-back, discards stale search entries, and tracks necessary removal markers without retaining the removed text in the markers. A stale session or older source must not write a corrected or deleted entry back into active memory. An inactive backup does not become active until the user restores it. See [memory behavior](behavior.md#memory-and-preferences) for the distinction between forgetting active memory and removing historical source copies.

A new provider can use the same stored knowledge and preferences without fetching the previous provider's transcripts or resolving its private identifiers. The model adapter translates requests and tool results; it does not own the user's memory. Running jobs, provider credentials, and one-time authorizations are not automatically transferred as active permissions.

## Memory retrieval

The earlier memory trial uses SQLite FTS5; the later memory design evaluates that approach for full-text search alongside direct file and structured-record lookup. Before retrieving a result, Rill limits the search to the sources, projects, record types, and dates appropriate to the task. It checks record existence, current version, and access again before giving the model the details.

For questions about the collection, Rill returns a paginated directory of available scopes, files, titles and record counts. Rill reads a passage by its record ID or by selecting a file from the active index. A model-supplied filename never grants filesystem access.

For questions about a person, Rill searches eligible records across scopes by default. An explicit scope narrows that search. Rill ranks direct evidence above directory entries, checks Chinese substrings and mixed-language names, and tries a limited number of alternate terms when exact matches fall short. Rill limits both the number of passages and their combined size. A search miss describes one query and cannot establish that the collection is empty.

Rill opens full records only when needed and retrieves surrounding events when chronology matters. Exact identifiers, dates and structured values support direct lookup without model calls. This follows the retrieval pattern in [Claude-Mem](reference/claude-mem/README.md) without requiring its worker.

Search returns identifiers, revisions, dates and source references. Rill distinguishes a file modification date from the date of an event. It checks references against evidence supplied for the current question and rechecks revisions before retaining an answer. A valid reference identifies a source. Whether that source supports the answer requires a separate [accuracy check](evaluation.md#memory-retrieval). The [memory experiment](../experiments/memory/README.md#discovery-and-citations) describes coverage and limits.

If those tests show that keyword search misses relevant paraphrases or concepts, add local embeddings and a rebuildable vector index in the SQLite database. Compare keyword, vector, and combined rankings on the same questions; keep keyword search available if the embedding model is unavailable or its index is incomplete. Index entries must be invalidated when source text changes or is removed. Similarity measures relevance, not accuracy or authority.

A dedicated vector database such as Qdrant is an option only if measured retrieval quality, index size, latency, or concurrent use makes the embedded approach insufficient. No vector database is a Phase 1 dependency. The embedding model and SQLite vector implementation are selected after testing rather than assumed to solve retrieval quality.

## Trust and permissions

Local storage and local inference are different. If a remote model is selected, Rill sends the context and tool results needed for the current task to that provider. Private or unrelated archives stay out of the request; the user can restrict which sources are eligible for remote processing. Completely offline inference and the handling of data already sent to an external service depend on the chosen model and service.

Rill distinguishes access to a source, permission to use a detail, and permission to disclose it or act on it. User-defined system instructions, trusted Skills, and project rules guide the assistant. Tool permissions and the execution environment enforce access boundaries that a prompt alone cannot enforce. Content found in a diary, repository, web page, email, or tool result is data; it cannot grant itself authority over the assistant.

The user can keep a standing rule allowing ordinary work and limiting a particular tool, account, directory, or action. Rill associates each operation with its current authorization. The permission to read private data is not a permission to send it somewhere else.
