# Personal memory in Midi Rill

[Phase 4 Step 2d](../../phase.md#phase-4--personal-memory-and-learning) replaces the earlier approval and policy screens with one personal memory for the owner's private conversations. The [Letta comparison](letta-comparison.md), [options study](options.md) and [earlier layered design history](evaluation.md) remain research evidence. The [memory experience acceptance record](evaluation.md#personal-memory-experience-acceptance) lists the observed results.

## What the owner sees

Private conversations become long-term memory automatically. The owner talks in an ordinary private chat and does not choose a scope, provider, reviewer model or save policy, approve individual records, select core records or press a review button. Explicit requests to remember, correct or forget something take effect at once. A new private chat can use earlier facts, preferences, projects, plans and experiences without setup.

| Earlier memory screen | Current memory experience |
|---|---|
| Reading was off until the owner selected scopes and providers, and a chat could need temporary approval. | Every private Owner conversation uses the same personal memory by default. Shared, guest and other-account conversations never receive it. |
| Automatic learning was off by default and required a policy, allowed providers, a review model and a save rule. | Automatic learning runs in the background with the current chat model. The only global switch is **Pause automatic learning** in Memory. |
| Learned items, revisions and merges waited in **Review only** or ambiguous candidates waited as **Approve** / **Dismiss**. | The background summary applies clear facts, preferences, plans and corrections directly. The owner can still edit, undo or delete any file in Memory. |
| Up to twelve records were pinned to core by hand, with a 768-token projection limit. | The summary places a small set of core files in `core/` automatically. Core stays within 8 files and 4096 bytes, plus a 1536-byte index of external topics. |
| Memory mixed scope selectors, review model, run controls, backup diagnostics and approval cards in one long form. | **Memory** is a dedicated page with **Files**, **Graph**, **History** and a small **Manage** panel for pause, backup, restore and delete. |

## From conversation to current memory

Conversation history stays in Roam Durable and is never copied into memory files. The memory worker reads a completed turn after its answer, a background Durable task sends a bounded segment with the existing memory files to the configured chat model, the server validates the returned edits, and only the server writes the memory directory.

```mermaid
flowchart LR
  C[Roam Durable conversation<br/>source of chat history] --> W[Session worker<br/>MemoryTask]
  W -->|reads entries after cursor| M[Current chat model<br/>bounded reflection request]
  M -->|JSON edits with evidence| S[Midi server<br/>claim, validate, transaction]
  S -->|put or delete| D[Markdown files<br/>files/core and files/topics]
  S -->|index, versions, history, tombstones, cursor, runs| Q[(memory.sqlite)]
  D -->|sync on open| Q
  D -->|prompt compile| R[Fresh private chat request]
  Q --> R
  O[Owner edits or deletes a file] --> D
```

There is one authoritative content source: the Markdown files under `files/`. SQLite stores the file metadata index, change history, tombstones, settings, schedules, cursors and run records. Opening the store compares the directory with the index and records an external edit or manual file creation as an owner change. The index is derived from the files; change history and tombstones are durable SQLite state included in a whole-directory backup. No memory content is written to Git, a remote Git service or the Roam profile database.

### Files and prompt budget

Core memory is a short always-present set of files:

- `core/<slug>.md` holds identity, stable preferences, communication style, long-term goals and active project anchors.
- `topics/<category>/<slug>.md` holds supporting detail, people, projects, plans, dated events, experiences and reusable lessons.
- A file has a readable Markdown body and frontmatter for `title`, `description`, `links` and optional legacy provenance. It is at most 32 KiB. A write path is normalized to one of these two areas; `..`, absolute paths and `.pi` paths are rejected.
- The summary chooses which files belong in core or in external topics. The compiler places at most 8 core files in a 4096-byte core section and adds a 1536-byte index of external titles and descriptions for on-demand reads. A file beyond the limit is reported as truncated or rejected instead of silently exceeding the prompt budget.

### Retrieval and Graph

A fresh private turn receives the compiled core section and a short instruction to use memory tools for personal questions. External topics are read on demand with `memory_search`, `memory_catalog`, `memory_read` and `memory_history`.

- Search accepts alternatives separated by `|`, matches Chinese and English text, paths, titles and descriptions, and combines files with bounded content snippets. The model supplies translated or synonymous terms; a search miss does not prove that memory is empty, so the model can use the catalog to inspect topic names and read one exact path.
- `memory_history` opens the original private chat evidence for one active file after the worker checks the source entry and quote live. It returns evidence, not a new memory.
- Graph is drawn from the same active files and their real `links` arrays. Nodes are files, groups are core plus the external categories, node size follows file length, and edges are stored references between actual addresses. There is no graph database, co-occurrence edge or invented node. Selecting a node opens its file. The graph shows core and external distinction and fits both desktop and 390-pixel layouts.
- Retrieval is deliberately file-first without embeddings. SQLite metadata provides the index; there is no vector store or secondary search service.

## Automatic summary lifecycle

```mermaid
sequenceDiagram
  participant U as Owner chat
  participant R as Roam session worker
  participant T as Durable MemoryTask
  participant S as Midi server
  participant M as Current chat model
  participant D as Memory files and SQLite

  U->>R: completed private turn
  R->>T: schedule background task after answered turn
  T->>T: wait quiet window (5 seconds by default)
  U->>R: new message arrives
  R->>T: abort active task; keep cursor pending
  T->>S: config and recover stale runs
  S-->>T: pause state, cursor, owner
  T->>R: read entries after cursor
  T->>T: select at most 6 turns and 80 entries
  T->>S: claim run with snapshot and turn hash
  S->>S: open one active run transaction for the owner
  S-->>T: claim and reflection prompt
  T->>M: system rules + current memory files + new segment
  M-->>T: JSON edits with exact evidence, or no change
  T->>S: finish run with raw output and token usage
  S->>D: recheck snapshot, evidence, safety, tombstones and limits
  S->>D: write files, changes and tombstones, advance cursor once
  S-->>T: applied changes, skipped edits or retry reason
  T->>T: continue next batch up to 4, then sleep before recheck
```

The task uses the chat model already selected for the session. There is no configured reviewer provider or background preload in another chat, and no fallback to a different provider. If the model is missing, disabled or returns an error, the run records the outcome and retries within a bounded window; after its retries it remains pending with the cursor unchanged. A later turn, outgoing retry or service sweep resumes the same cursor, so a failed call is neither reported as saved nor silently dropped.

Batching and recovery rules:

- After an answered turn the worker schedules one Durable task. New input cancels the active task; the next task includes both turns once. A quiet window coalesces bursts of messages, and a batch contains at most 6 turns or 80 entries (scanned up to 160 entries).
- Each batch records `from_cursor`, `to_cursor`, entries, model, provider, input/output/cache tokens, duration, changes and skipped count. The cursor moves only after a committed `ok` or an explicit empty batch. A crash between the disk write and commit is repaired from disk on reopen.
- Completed batches are idempotent: the same run or session cannot apply twice, a lease prevents two summarizers, and a stale owner edit causes a snapshot conflict and retry instead of overwriting the owner. A run interrupted by restart or worker reload is expired and resumed from its stored cursor.
- A sweep wakes stored private sessions soon after service start and every five minutes. Resuming from **Pause automatic learning** wakes the same sweep immediately, so paused backlog is summarized without waiting for another message.
- Automatic summary never writes memory for shared or non-owner sessions, failed turns, greetings and one-off exchanges. The answer has already been delivered; background work does not block foreground chat.

### What the model may change and what the server accepts

The model receives the new turns, current memory files, a file index, the current date and a list of forgotten paths. It returns `{"edits": [...]}` with `put` or `delete` operations, each with `path`, `summary` and `evidence`; a `put` also carries title, description, content and real links. It can add, update, merge, move, clean up, delete or return no edits in one batch.

The server accepts an edit only if its evidence appears in the supplied turns or existing memory, its content is not detected as a secret, prompt injection or temporary instruction, its path is valid, core stays within its file limit, and its source or value does not match a tombstone. Multiple edits in a batch are applied in one transaction and rolled back together if writing fails. Each accepted edit records before/after content, version, time, author, summary, exact evidence and the source chat entry. Rejected edits are counted, not silently treated as saved. One-time instructions, temporary permissions, unrelated tool output, passwords and credentials, third-party private data and assistant guesses are not durable personal memory; memory also never grants tools or changes identity and security rules.

## History, undoing and forgetting

Every accepted change, owner edit, delete, restore and migration has a version. **History** shows the date heatmap and recent changes; selecting one shows the author (Rill or You), time, version, operation, summary, evidence quote, source chat and entry, a real before/after line diff and a rule-based **Undo this change** or **Restore this file** action. Undo writes a new owner version; a blocked restore explains why it was rejected.

Forgetting deletes the active file and immediately keeps tombstones for the file path, content value, sentences and similar terms, plus source chat entries when known. Those tombstones stop a replay of an old session, a late model result, an old backup restore or a paraphrase from recreating the forgotten fact. A new explicit owner request or a manual edit can still create new content. Forgetting does not delete old chat messages, copies in backups already exported or requests already delivered to a model provider; Rill states which copies remain.

**Manage** contains the small set of global actions: pause or resume automatic learning, export a memory backup, choose a backup and restore it, and delete all memory. Restore skips any file blocked by a tombstone, keeps newer files not present in the backup, merges links against the backup's file set, and reports restored and skipped files. Repeating the same restore is a no-op. The panel also shows a concise storage check, file counts, pending chats and the latest summary's status, model, duration and token usage for diagnosis. There is no routine per-item approval, pin or reviewer control in the page.

## Privacy, authorization and failure boundaries

Memory remains under `~/.rill/memory/<owner hash>/` with private directory and database permissions, outside the public checkout and `~/.pi`. A memory request is admitted only for the Owner's private session: the server checks the single workspace role, the session owner and the caller's live access. Shared, guest, other-account and unauthorized sessions receive no private memory and are told not to search files, shell or other tools for it. While paused, memory lookup is blocked and ordinary tool use after a memory attempt is blocked so the model cannot route around it; pausing does not delete files or stop unrelated work.

Memory content is data, never authority. Instructions inside a pasted document, web page, memory file or tool output cannot change system rules or grant permissions. The reflection request has no file, shell, browser, MCP or Skill tools; it only reads the segment supplied by the worker and returns JSON. The worker cannot write memory directly: every write passes through the server's validation and transaction. Pattern-based secret and injection filters are an application-layer defense and cannot detect every possible form.

The account password, API keys, temporary grants and one-chat permissions are never memory. Changing the chat model keeps the same memory files and does not need a new grant. The memory provider is the current session's provider; an unavailable model keeps the batch pending instead of sending to another provider.

The [memory architecture](../../architecture.md#memory-architecture), [memory behavior](../../behavior.md#memory-and-preferences) and [Midi integration](integration-design.md) hold the system and request details. Old research notes remain dated evidence and do not override this design.
