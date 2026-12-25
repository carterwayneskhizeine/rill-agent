# Architecture

This document describes the proposed system. The [terminal guide](cli.md) covers what runs today. The first release is for one user and can run in one environment. Rill owns the assistant behavior and persistent records. The first release extends Pi through its TypeScript extension interface and uses the existing terminal UI. It does not fork Pi or implement a second agent loop. The [local memory architecture](#memory-architecture) defines the storage and search for personal knowledge. The [roadmap](phase.md) records which implementation work the owner has approved.

## Runtime flow

![Rill runtime flow: Pi native capabilities, tested memory and durable task experiments, and proposed integration](assets/runtime-flow.svg)

The diagram distinguishes capabilities that Pi provides from results demonstrated by the [memory trial](../experiments/memory/README.md) and the [durable task trial](../experiments/durable/README.md). Dashed connections show integration that the trials do not establish. The durable runtime remains a candidate, and the two trials do not constitute a running personal assistant.

## System overview

| Responsibility | What it needs to do |
|---|---|
| Client | Let the user talk to Rill, submit work, read results, and control ongoing tasks. |
| Agent harness | Build the model's context, call the model and tools, handle results, and decide whether to continue, finish, or report a blocker. |
| Personal knowledge | Store source material, saved facts, preferences, and useful procedures. Retrieve the parts relevant to a request. |
| Tools and integrations | Read and write files, execute commands, use connected services, and delegate work to existing agents where appropriate. |
| Tasks and scheduling | Keep task progress outside the model's context, resume interrupted work, and run authorized follow-ups at the appropriate time. |

These are responsibilities, not a requirement for five services or five packages. A small implementation can combine them. The agent harness is under the user's control and exposes the same assistant behavior regardless of which supported model is currently in use. Device clients and external coding agents are separate from the user's personal knowledge.

## Pi and Rill responsibilities

| Capability | Reuse from Pi | Rill's responsibility |
|---|---|---|
| Agent loop, model access, context, and terminal | Model adapters, context assembly, compaction, tool execution, streaming, retries, session history, steering, cancellation, CLI, SDK, and RPC. | Select relevant personal context and tools, determine when a requested outcome is complete, and enforce task budgets and limits. |
| Personal memory | Working session and extension hooks for context and tools. | Own the memory records, retrieval, corrections, and forgetting described below. |
| Tools and Skills | Built-in file and shell tools, Skill discovery, extension APIs, and the native MCP client. | Connect personal services and existing coding agents, verify their results, and learn reusable procedures from actual work. |
| Tasks and follow-ups | Conversation state and events. The separate experimental `pi-durable` library is a candidate for durable scheduling and recovery. | Own task goals, scope, progress, outcomes, follow-up conditions, and recovery checks for external effects. |
| Permissions | Project-resource trust, tool selection, and call interception. | Enforce access boundaries and the user's task permissions; use operating-system isolation where needed. |
| Evaluation and diagnostics | Usage and cost reporting, events, and candidate telemetry and evaluation libraries. | Define and run personal-assistant tests, record task evidence, and limit collection of private content. |

Pi's [reference notes](reference/pi/README.md#current-source-reading) explain the available interfaces and the limits of the evidence. The [first engineering trials](phase.md#initial-engineering-trials) evaluate the extension approach and the experimental durable runtime independently. Ordinary Pi CLI session persistence is not the same as durable task execution.

The first release runs on a single machine. The user can interact with Pi in a persistent tmux session. A process supervisor can restart a service when needed; tmux alone does not restore work after a process or machine failure. Where the durable runtime can provide verified low-level task persistence and scheduling, Rill uses it instead of building equivalent machinery. Rill keeps its own portable personal records independent of that choice.

## Product integrations

The [long-term product goal](../README.md#long-term-goal-connect-rill-to-other-products) uses MCP in two directions. Pi's native MCP client lets Rill call tools and read resources exposed by connected products. A future Rill MCP server exposes selected assistant capabilities through the same memory and task logic that Rill uses itself. A connected application receives only the capabilities and records authorized for that application; it does not gain access to the entire personal knowledge store or arbitrary shell commands.

A tool call or resource read is not a persistent task. When a product needs ongoing work or monitoring, Rill records its goal, checks for the relevant change through a supported event or scheduled check, and verifies the outcome before reporting it. The runtime for those tasks remains a Rill responsibility, independent of the MCP connection.

The [first release](phase.md) needs only one configurable integration or delegation route. The wider MCP server interface, its access rules, and its integration tests are later work.

## Memory architecture

Rill distinguishes three kinds of memory according to what they are used for, not according to how many databases the application runs.

| Kind | What it holds | Where it lives |
|---|---|---|
| Working memory (short-term) | The current goal, recent conversation, selected past records, tool results, and pending steps. | Pi session and the context assembled for each model call. Pi's session history can survive a restart; only a selected portion fits into the model's context. Context compaction is not a permanent fact store. |
| Long-term memory | Current facts, decisions, preferences, knowledge, and reusable procedures. | User-readable Markdown files and Skills; SQLite for structured records that need reliable updates, queries, or calculations. |
| Episodic memory | Dated experiences, actions, and their observed outcomes, including mistakes and successful work. | SQLite event records with source references, links to tasks, and where useful a reference to a longer source document. |

Episodic memory is a kind of long-term memory. A dated account of a past project is evidence of what happened, not automatically a fact about the user's current circumstances. Task state records the remaining work; an episode records what actually happened. Neither is an authorization to repeat the action. Skills store reusable procedures separately from the episodes that support them.

## What persists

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

The user chooses where their records are stored. Personal source material, records, credentials, and backups do not belong in this public repository. Imported data and saved memory have a documented layout; the user can read, edit, delete, export, back up, and restore them with ordinary tools, without an account at the original provider. The first release uses Markdown for authoritative narrative facts, preferences, and notes, and SQLite for authoritative structured records and episodes. A configurable personal knowledge directory can contain an index of topics, personal notes, project notes, and Skills. SQLite stores dated events, structured data, and task records; the search index is derived from the active records. Each datum has one authoritative home. For example, use SQLite to calculate totals from structured transactions, not estimates from vector search or from a separately maintained prose total. Markdown may link to the query or report rather than duplicate the ledger.

The personal directory and SQLite database are separate from the public source checkout. A backup includes the authoritative files and database, identifiers and source references needed to interpret them, and records of user corrections or removals. The search index can be rebuilt after a restore. The first release needs no separate memory server.

Rill can reference sources already on the machine instead of duplicating every project or document. A reference records where the source is and can report that it is missing. A portable export includes or describes the source material needed to make its saved knowledge usable. The export states what is not included, particularly credentials and external service data that must be connected again.

A source can contain old or contradictory information. An edit to the authoritative record supersedes an older value. Rill reconciles file edits and removals with its record identifiers before retrieval and write-back, discards stale search entries, and tracks necessary removal markers without retaining the removed text in the markers. A stale session or older source must not write a corrected or deleted entry back into active memory. An inactive backup does not become active until the user restores it. See [memory behavior](behavior.md#memory-and-preferences) for the distinction between forgetting active memory and removing historical source copies.

A new provider can use the same stored knowledge and preferences without fetching the previous provider's transcripts or resolving its private identifiers. The model adapter translates requests and tool results; it does not own the user's memory. Running jobs, provider credentials, and one-time authorizations are not automatically transferred as active permissions.

## Memory retrieval

The first release uses SQLite FTS5 for full-text search alongside direct file and structured-record lookup. Before retrieving a result, Rill limits the search to the sources, projects, record types, and dates appropriate to the task. It checks record existence, current version, and access again before giving the model the details.

For questions about the collection, Rill returns a paginated directory of available scopes, files, titles and record counts. Rill reads a passage by its record ID or by selecting a file from the active index. A model-supplied filename never grants filesystem access.

For questions about a person, Rill searches eligible records across scopes by default. An explicit scope narrows that search. Rill ranks direct evidence above directory entries, checks Chinese substrings and mixed-language names, and tries a limited number of alternate terms when exact matches fall short. Rill limits both the number of passages and their combined size. A search miss describes one query and cannot establish that the collection is empty.

Rill opens full records only when needed and retrieves surrounding events when chronology matters. Exact identifiers, dates and structured values support direct lookup without model calls. This follows the retrieval pattern in [Claude-Mem](reference/claude-mem/README.md) without requiring its worker.

Search returns identifiers, revisions, dates and source references. Rill distinguishes a file modification date from the date of an event. It checks references against evidence supplied for the current question and rechecks revisions before retaining an answer. A valid reference identifies a source. Whether that source supports the answer requires a separate [accuracy check](evaluation.md#memory-retrieval). The [memory experiment](../experiments/memory/README.md#discovery-and-citations) describes coverage and limits.

If those tests show that keyword search misses relevant paraphrases or concepts, add local embeddings and a rebuildable vector index in the SQLite database. Compare keyword, vector, and combined rankings on the same questions; keep keyword search available if the embedding model is unavailable or its index is incomplete. Index entries must be invalidated when source text changes or is removed. Similarity measures relevance, not accuracy or authority.

A dedicated vector database such as Qdrant is an option only if measured retrieval quality, index size, latency, or concurrent use makes the embedded approach insufficient. Pinecone, Weaviate, Milvus, ChromaDB, and OpenSearch are not first-release dependencies. The embedding model and SQLite vector implementation are selected after testing rather than assumed to solve retrieval quality.

## Trust and permissions

Local storage and local inference are different. If a remote model is selected, Rill sends the context and tool results needed for the current task to that provider. Private or unrelated archives stay out of the request; the user can restrict which sources are eligible for remote processing. Completely offline inference and the handling of data already sent to an external service depend on the chosen model and service.

Rill distinguishes access to a source, permission to use a detail, and permission to disclose it or act on it. User-defined system instructions, trusted Skills, and project rules guide the assistant. Tool permissions and the execution environment enforce access boundaries that a prompt alone cannot enforce. Content found in a diary, repository, web page, email, or tool result is data; it cannot grant itself authority over the assistant.

The user can keep a standing rule allowing ordinary work and limiting a particular tool, account, directory, or action. Rill associates each operation with its current authorization. The permission to read private data is not a permission to send it somewhere else.
