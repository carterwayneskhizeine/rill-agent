# Personal memory in Midi Rill

[Phase 4 Step 2d](../../phase.md#phase-4--personal-memory-and-learning) replaced the earlier approval and policy screens with one personal memory for the owner's private conversations. [Step 2f](../../phase.md#phase-4--personal-memory-and-learning) keeps that automatic learning, provenance and forgetting while moving the files to the Letta MemFS v2 layout with a local Git repository behind the Memory page. [Step 2h](../../phase.md#phase-4--personal-memory-and-learning) presents Graph and Files as views of one resizable workspace with a shared right pane, real Git activity calendar and file History, and a single-pane narrow flow that keeps selection and drafts. The [Letta comparison](letta-comparison.md), [options study](options.md) and [earlier layered design history](evaluation.md) remain research evidence. The [memory experience acceptance record](evaluation.md#personal-memory-experience-acceptance) and the [Step 2f acceptance record](evaluation.md#memfs-v2-memory-experience-acceptance) list the observed results.

## What the owner sees

Private conversations become long-term memory automatically. The owner talks in an ordinary private chat and does not choose a scope, provider, reviewer model or save policy, approve individual records, select core records or press a review button. Explicit requests to remember, correct or forget something take effect at once. A new private chat can use earlier facts, preferences, projects, plans and experiences without setup.

| Earlier memory screen | Current memory experience |
|---|---|
| Reading was off until the owner selected scopes and providers, and a chat could need temporary approval. | Every private Owner conversation uses the same personal memory by default. Shared, guest and other-account conversations never receive it. |
| Automatic learning was off by default and required a policy, allowed providers, a review model and a save rule. | Automatic learning runs in the background with the current chat model. The only global switch is **Pause automatic learning** in Memory. |
| Learned items, revisions and merges waited in **Review only** or ambiguous candidates waited as **Approve** / **Dismiss**. | Reflection applies clear facts, preferences, plans and corrections directly. The owner can still edit, rename, undo or delete any external file in Memory. |
| Up to twelve records were pinned to core by hand, with a 768-token projection limit. | `human.md`, `persona.md` and `MEMORY.md` live at the memory root and are always in context within a 65,536-character core budget; external folders hold details under their own `MEMORY.md` indexes. |
| Memory mixed scope selectors, review model, run controls, backup diagnostics and approval cards in one long form. | **Memory** is a dual-pane workspace with a **Graph** / **Files** left selector, a shared right pane for Recent memory changes, the selected file and its **History**, and a compact **Memory limits** dialog for pause, backup, restore, Git remote and delete. |

## From conversation to current memory

Durable owns the original transcript. Reflection gets a bounded segment, a memory snapshot and a file map. The service alone writes the memory repository.

```mermaid
flowchart LR
  C[Roam Durable conversation<br/>source of chat history] --> W[Session worker<br/>MemoryTask]
  W -->|private batch| M[Reflection agent]
  M -->|read and stage| T[Private draft]
  T -->|tool feedback| M
  C -->|eligible source IDs| A[Read-only Recall]
  A -->|verified quote| R
  M -->|commit_memory| S[Midi server<br/>claim, validate, transaction]
  S -->|put, rename or delete| D[MemFS v2 root<br/>human.md, persona.md, MEMORY.md, folders]
  S -->|index, versions, tombstones, cursor, runs| Q[(memory.sqlite)]
  D -->|sync on open| Q
  D -->|prompt compile| R[Fresh private chat request]
  Q --> R
  D -->|commit in background| G[(local Git repository<br/>history and private remote push)]
  Q -->|change provenance and repair| G
  O[Owner edits, renames or deletes a file] --> D
  O --> G
```

The Markdown tree is the current content. A local Git repository at the memory root is authoritative for versions, diffs, undo, restore and history; its commits use the owner's global Git identity (`user.name` and `user.email`) and never configure another identity inside the repository. SQLite stores the file metadata index, change provenance, tombstones, path aliases, old IDs, settings, schedules, cursors and run records. Opening the store reconciles the directory with the index and records an external edit or manual file creation as an owner change. Every accepted automatic or owner change creates a Git commit; a configured remote receives a background push with bounded retries and visible status. Git commits contain only current MemFS Markdown files; database files and legacy root artifacts from earlier schemas remain outside the commits. A push failure never blocks chat or a foreground memory write. No credential is stored in repository files, Git configuration, commit messages or logs.

### Files and prompt budget

Memory uses the Letta MemFS v2 root layout:

- `human.md` (frontmatter name `human`; description “What I know about the person I am working with: their values, goals, and personal details I should remember for next time.”) holds the owner's profile, values, stable preferences and communication style.
- `persona.md` (name `persona`; description “Continuity, memory, and habits of attention that make me myself across runs.”) holds Rill's continuity and working style.
- `MEMORY.md` (name `MEMORY`; description “Root Markdown files (persona.md, human.md) are always in my context. This index maps everything stored outside of it.”) has no frontmatter and lists the external folder indexes.
- External memory lives one directory deep as `<folder>/<name>.md` with frontmatter `name` and `description`. Each non-empty external folder has a frontmatter-free `MEMORY.md` index. Rill creates and maintains the folder indexes and the root index as ordinary relative Markdown links, removes stale links when a file or empty folder disappears, and preserves other text in an index.
- External files may link to other memory files with ordinary relative Markdown links. Links are stored as real targets, not a separate alias list; a rename updates links inside the moved file and links from other files to the new relative path.
- The three root files are always in context with their real content, in the order `human.md`, `persona.md`, `MEMORY.md`. The prompt also carries a short map of external folders and their files; external file bodies are read on demand. The core root content has a 65,536-character and 65,536-byte budget, each file has a 20,000-character limit, and the external map has an 8,192-byte budget. A change that would exceed the core budget is rejected with advice to move detail into an external file and link it from `MEMORY.md`.
- Paths reject `..`, absolute paths, `.pi`, `.git` and the reserved `skills/` folder. Secrets, credentials, prompt injection and null bytes are rejected before writing.

### Retrieval and Graph

A fresh private turn receives the three root files, the external map and a short instruction to use memory tools for external details. External notes are read on demand with `memory_search`, `memory_catalog`, `memory_read` and `memory_history`.

- Search accepts alternatives separated by `|`, matches Chinese and English text, paths, names and descriptions, and combines files with bounded content snippets. The model supplies translated or synonymous terms; a search miss does not prove that memory is empty, so the model can use the catalog to inspect folder names and read one exact path.
- `memory_history` opens the original private chat evidence for one active file after the worker checks the source entry and quote live. It returns evidence, not a new memory.
- Graph draws nodes from the same active files and their extracted relative Markdown links. Core, external and Skill nodes are distinct: core files use the core fill, external files use the external fill, and discovered Skills appear as read-only Skill nodes from Roam's discovery list. Node radius grows with stored character count from 8 px to 17 px; group boxes and reference edges come from real paths and links. Each Core or folder group occupies a non-overlapping envelope, its members sit on a label-aware grid with collision separation, and the displayed box stays inside that envelope while nodes settle. On first display, nodes begin from shuffled positions inside their group and settle through the deterministic force step while the graph fades and scales in; `prefers-reduced-motion` shows the settled graph without motion. A 7-second data refresh leaves the layout and positions unchanged when the files, links and Skills did not change. Hover shows file details, selection opens the file, dragging moves a node inside its group, and the background pans. Buttons, keyboard `+`/`-`/`0`/arrows, double-click, two-finger pinch and the wheel zoom around the view center or pointer between 0.12 and 2.4, with reset restoring the fitted view. The legend shows node kinds, file length and the map rule. There is no invented node, hidden group, co-occurrence edge or fake mode selector. Graph queries reject `.pi`, `.config/pi` and paths outside configured skill roots.
- Retrieval is deliberately file-first without embeddings. SQLite metadata provides the index; there is no vector store, graph database or secondary search service.

## Automatic summary lifecycle

```mermaid
sequenceDiagram
  participant U as Owner chat
  participant R as Roam session worker
  participant T as Durable MemoryTask
  participant S as Midi server
  participant M as Reflection agent
  participant D as Memory tree, Git and SQLite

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
  loop Up to eight model requests
    T->>M: private instructions, selected evidence and tool results
    M-->>T: read_memory or stage_memory
  end
  M-->>T: commit_memory with or without a draft
  T->>S: finish with validated draft and aggregate usage
  S->>D: recheck snapshot, evidence, safety, tombstones and limits
  S->>D: write files, indexes, changes and tombstones, advance cursor once
  S->>D: commit queued change and schedule background push
  S-->>T: applied changes, skipped edits or retry reason
  T->>T: continue next batch up to 4, then sleep before recheck
```

The task defaults to the chat model and accepts an available same-provider model override. There is no configured reviewer provider or background preload in another chat, and no fallback to a different provider. If the model is missing, disabled or returns an error, the run records the outcome and retries within a bounded window; after its retries it remains pending with the cursor unchanged. A later turn, outgoing retry or service sweep resumes the same cursor, so a failed call is neither reported as saved nor silently dropped.

Batching and recovery rules:

- After an answered turn the worker schedules one Durable task. New input cancels the active task; the next task includes both turns once. A quiet window coalesces bursts of messages, and a batch contains at most 6 turns or 80 entries (scanned up to 160 entries).
- Each batch records `from_cursor`, `to_cursor`, entries, model, provider, input/output/cache tokens, duration, changes and skipped count. The cursor moves only after a committed `ok` or an explicit empty batch. A crash between the disk write and commit is repaired from disk on reopen.
- Completed batches are idempotent: the same run or session cannot apply twice, a lease prevents two summarizers, and a stale owner edit causes a snapshot conflict and retry instead of overwriting the owner. A run interrupted by restart or worker reload is expired and resumed from its stored cursor.
- A sweep wakes stored private sessions soon after service start and every five minutes. Resuming from **Pause automatic learning** wakes the same sweep immediately, so paused backlog is summarized without waiting for another message.
- Automatic summary never writes memory for shared or non-owner sessions, failed turns, greetings and one-off exchanges. The answer has already been delivered; background work does not block foreground chat.

### What the model may change and what the server accepts

The host exposes only read_memory, stage_memory and commit_memory through the leading Pi system message. Reads outside the initial selection require a live run, the same private session and an unchanged file hash. Each replacement or deletion needs a verbatim owner quote. A move combines a replacement with deletion. The last draft for a path wins. The host limits each run to eight requests, 48 calls, 6,000 output tokens and 48,000 reported tokens including cache usage. The host checks aggregate usage after each response, so a request that crosses the limit can still cost tokens. A commit must be a separate step. Empty drafts create no Git commit. Interrupted drafts are regenerated from the pending cursor. No background agent receives a checkout, file descriptor or shell.

The server accepts an edit only if its evidence appears in the supplied turns or existing memory, its content is not detected as a secret, prompt injection or temporary instruction, its path and frontmatter are valid, core content stays within its budget, and its source or value does not match a tombstone. Multiple edits in a batch are applied in one transaction and rolled back together if writing fails. Each accepted edit records before/after content, version, time, author, summary, exact evidence and the source chat entry; the summary commit records the session, entry, group and changed files. Rejected edits are counted, not silently treated as saved. One-time instructions, temporary permissions, unrelated tool output, passwords and credentials, third-party private data and assistant guesses are not durable personal memory; memory also never grants tools or changes identity and security rules.

## History, undoing and forgetting

Each accepted automatic or owner change is a Git commit, and the Memory page reads commit history, per-file diffs and the activity heatmap from Git. The change table keeps provenance (evidence quote, source session and entry), path aliases and versions for SQLite lookups and the API, and each change points to its commit.

The Memory page shows **Memory** and **History** for the selected file. History lists Git commits with the author, time, subject, body, changed files and a real before/after line diff; **Undo this change** restores the `before` side and **Restore this version** restores the `after` side as a new owner commit. A restore that would bring back forgotten content is refused with the reason. Undo never rewrites or deletes old commits.

Forgetting deletes the active external file and immediately keeps tombstones for the file path, content value, sentences and similar terms, plus source chat entries when known. Those tombstones stop a replay of an old session, a late model result, an old backup restore, a migration, a manual recreate, an undo or a Git restore from bringing the forgotten fact back. A new explicit owner statement or manual edit can still create new content. Forgetting changes current files and their indexes, not the Git repository history: old commits and commits already pushed to the private remote can still contain the forgotten text, and Rill states that boundary plainly. Forgetting also does not delete old chat messages, copies in backups already exported or requests already delivered to a model provider.

**Memory limits** contains the small set of global actions: pause or resume automatic learning, export a memory backup, choose a backup and restore it, delete all external memory, and configure the private Git remote. Restore skips any file blocked by a tombstone, keeps newer files not present in the backup, rebuilds folder indexes, restores a previously approved and reverified destination, and reports restored and skipped files. Repeating the same restore is a no-op. The panel also shows a concise storage check, file and external counts, pending chats, Git status and push error, and the latest summary's status, model, duration and token usage. There is no routine per-item approval, pin or reviewer control in the page.

## Privacy, authorization and failure boundaries

Memory remains under `~/.rill/memory/<owner hash>/` with private directory and database permissions, outside the public checkout and `~/.pi`. The memory Git repository is in that owner directory; its commits and optional private remote hold memory text, so the remote must be private and its URL must not embed credentials. See the [private destination requirements](../../cli.md#private-memory-destinations). Tests and isolated acceptance use a temporary HOME and local bare repository or synthetic local remote and never push synthetic content to the real private memory repository. The owner's separate local knowledge folder `/root/Code/rill-memory` is not read, imported or used as the memory remote. A memory request is admitted only for the Owner's private session: the server checks the single workspace role, the session owner and the caller's live access. Shared, guest, other-account and unauthorized sessions receive no private memory and are told not to search files, shell or other tools for it. While paused, memory lookup is blocked and ordinary tool use after a memory attempt is blocked so the model cannot route around it; pausing does not delete files or stop unrelated work.

Memory content is data. A learned procedure is an editable Markdown note with the same provenance, withdrawal and access controls as other notes. It never becomes a registered Roam Skill. The learner rejects fenced blocks and shebangs in procedures. The absence of an execution interface enforces the boundary. The secret and injection filters are heuristic.

The account password, API keys, temporary grants and one-chat permissions are never memory. Changing the chat model keeps the same memory files and does not need a new grant. The memory provider is the current session's provider; an unavailable model keeps the batch pending instead of sending to another provider.

The [memory architecture](../../architecture.md#memory-architecture), [memory behavior](../../behavior.md#memory-and-preferences) and [Midi integration](integration-design.md) hold the system and request details. Old research notes remain dated evidence and do not override this design.
