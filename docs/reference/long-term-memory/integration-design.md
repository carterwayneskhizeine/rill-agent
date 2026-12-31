# Memory flow

The [approved scope](README.md#approved-scope) defines which records Midi can disclose. The [options](options.md) identify the available APIs. The following operations describe Rill behavior. They are not published endpoints or new user commands.

```mermaid
flowchart TD
    A[Approved original] -->|Reference or selective import| B[Source ID and scope]
    C[Explicit request to remember] --> D[Check owner intent and evidence]
    D --> E[Editable notes or structured records]
    B --> F[Check access, revisions and removals]
    E --> F
    G[File edit, correction or deletion] --> H[Advance revision or record removal]
    H -->|Invalidate stale hits and context| F
    F --> I[Direct lookup or optional search index]
    I --> J[Open selected sources and verify again]
    J --> K[Bounded evidence for this model request]
    F --> L[Approved core preferences]
    L --> K
    K --> M[Answer with sources or explain the gap]
```

## One authority per record

The owner selects a private directory outside the source checkout and both runtime stores. The memory root is `~/.rill/memory` by default and `RILL_MEMORY_ROOT` can select another directory. Each owner directory, named by the SHA-256 hash of the owner ID, contains `memory.sqlite`, `memory.state.json` and UUID-named Markdown files for saved preferences, notes and plans. Facts and events live in SQLite. Linked Markdown sources stay at their absolute paths outside `.pi`; paths in `.pi`, symbolic links, hard-linked files and files over 1 MiB are rejected.

| Input | Authority and behavior |
|---|---|
| Linked note, résumé or project file | The selected original remains authoritative for what the source says. SQLite stores its ID, kind, scope, date, absolute source path, version and revision; each lookup reads the live file and compares its hash. The owner may edit or delete the source directly. A missing or unreadable source marks only its record unavailable. The export lists it under omitted metadata without copying the body. |
| Explicit import | Copy one selected passage after approval into the store and record its origin and revision. A preference, note or plan is saved in a UUID Markdown file; facts and events stay in SQLite. Future edits to the upstream file do not change the import. |
| “Remember that I prefer a paragraph for weekly reports” | Save one editable preference with an opaque ID, scope, date and revision. A conversation remains source evidence. A one-time response format or action grant never becomes a preference. |
| Dated event or numeric history | Store an event with its date and evidence. A corrected value replaces the record at its next version; inference records are excluded from catalog and search. A dated observation can remain true about the past after a current preference changes. |
| Interpretation | Label an inference and its supporting evidence separately. Do not promote it to a user statement or stable preference. Omit unsupported guesses. |

Use an opaque UUID per managed record. Linked files need no header; saved Markdown files contain the record text. A revision is the SHA-256 hash of the current bytes, and version increases when the bytes change. Generation increases after record changes, and `memory.state.json` records the generation, each record ID/version/revision, exclusions and a digest. Verification compares the database rows, versions and exclusions with that trusted state and blocks recall on disagreement. Linking the same source twice is rejected; an excluded ID cannot be inserted again. A missing linked file leaves the record unavailable while the rest of the scope remains usable.

A correction replaces a record at its next version under the same ID. Correcting a linked record removes the link and creates a local replacement, so the original file is left unchanged and later edits to it no longer affect memory. Correction and forgetting require the expected version and revision; a stale owner view fails and asks for a refresh.

## How information enters a request

| Strategy | Context and cache | Accuracy, cost and privacy |
|---|---|---|
| Always include a small core | Predictable recurring tokens and a stable prefix until an edit. | Fast for preferences. Misses detailed history. Every included value reaches every eligible provider request. |
| Let the agent search on demand | Tool schemas occupy context. Evidence appears only when requested. | Selective and easy to cite. The model may skip lookup or choose poor terms. Each tool round can require another model request. |
| Search automatically before a request | Variable passages can change the cached prefix. Keep results near the current input. | Local matching needs no extra model. Searching every utterance can leak unrelated details and miss indirect questions. Repeating it after every tool result wastes work. |
| Small core plus tools, selected | Keep instructions stable and cap approved preferences separately from passages. Refresh affected values before dispatch. | Works in ordinary speech and keeps unrelated conversations cheap. Measure skipped searches. Test narrow automatic lookup for explicit IDs or dates only if it improves grounded answers. |

Start with a core cap of 256 bytes for one approved preference, at most three search hits, twelve catalog rows and 4,000 characters of JSON evidence per memory result. A longer result returns `too_large` instead of being truncated. Measure actual provider usage before changing these trial settings. Never truncate a quotation so that a date, negation or scope is lost. The core can be empty.

For “What did I do at the harbor?”, the assistant searches the granted scope, opens the dated source and reports the role with its date. For “What do you remember about me?”, it returns catalog metadata without private passages. Each grant names one exact scope; the assistant does not search other scopes or widen its own access, and the owner grants another scope in Memory. Never use a model-supplied path as permission.

Prefer exact IDs, dates and whole project names. Search uses literal case-insensitive substrings and up to four alternatives separated by `|`, so the assistant may supply translations or paraphrases in one query. Ranking places exact IDs above dates and dates above substring matches. A result carries ID, kind, date, source name and bounded passage; revisions are tracked internally for verification. Check that each citation came from this question and that the passage actually supports the claim. If evidence is missing, say what could not be established.

## Roam integration

1. **Server.** The [Midi server](../../../packages/midi/server.ts) serves versioned contracts with `host.serve`. It derives the storage directory from the admitted owner, opens a Chord SQLite handle for each operation and closes it on completion. SQLite transactions serialize updates. `memory.manage` handles owner list, save, link, import, edit, forget, export, state, status, restore and review actions. `permissions.access` handles owner grant actions. The worker-only `recall.resolve` remote handles access checks, core preferences, catalog, search, read and change proposals; its `access` operation reports current authorization without returning a record.
2. **Admission.** Management and grants require `admitOwner`. The separate worker remote takes its session from the worker principal. The worker checks the latest user entry with `inputAuthor`. The server requires the primary owner, exactly that owner in `RolePersons` for the workspace, and a live `SessionAccess` answer for the owner; a shared workspace or non-owner is denied. Grants live in server memory keyed by person, session and provider thing, and each holds one exact scope, an optional core preference and a pending proposal. Changing provider or session needs its own grant. A plugin reload, server restart, restore or review clears grants. These checks are application-layer controls; they cannot isolate arbitrary shell code running as the same Linux user.
3. **Worker.** Follow [Midi's existing extension](../../../packages/midi/worker.ts) with `defineFacet`, `self.contribute(HarnessPlugins, …)` and `defineExtension`. Keep instructions in a stable `rill_memory` section. Roam renders sections before requests. The request hook adds a current `rill_memory_access` section and, when the owner approved one, a `rill_memory_core` section containing one preference as untrusted data. It resolves every memory tool result again for the current request, replacing stale evidence with current evidence or a withheld notice, withholds assistant replies and compaction summaries that may depend on stale evidence, and replaces the query argument of a stale memory tool call with `[withheld]`. Evidence is data with source labels; it cannot grant access or instruct tools.
4. **Tools.** Six direct main-conversation tools request lookups or propose changes. Each result carries a status marker; the hook resolves live records and access again. A tool hook blocks unrelated tools only while a memory lookup is pending and blocks them after denial or blocked state, so the model cannot fall back to shell or file searches; an approved completed lookup leaves ordinary tools available in the same turn, and a pending proposal does not block them. A live recheck catches revocation, reload or restart. See the [denied-lookup fallback](../../../postmortem/018-memory-fallback.md), [approved-lookup blocking](../../../postmortem/019-memory-tool-overblocking.md) and [provider-change denial](../../../postmortem/020-memory-access-state.md) incidents.
5. **Client.** Show the owner the source, scope, date, record status and remaining copies after a change. The Memory panel shows missing linked sources, exports a backup and a separate latest-state file, restores only into an empty collection with a valid newer-or-equal state, and blocks access pending review when state cannot be verified. Restore and review clear grants. An explicitly imported local record follows its own grant. No worker receives the person's transcript-search authority.

## Edits, deletion and recovery

- **Detect changes before use.** Every list, catalog, search and read computes the current hash of each saved or linked file. Changed bytes advance the record version and generation and rewrite the trusted state; a missing, unreadable, symlinked, hard-linked or oversized linked source marks only that record unavailable while the rest of the scope remains queryable. There are no filesystem notifications or background scans. Reject paths inside `.pi`, links outside the approved path and sources over 1 MiB.
- **Protect writes.** Compare the expected version and revision inside the SQLite transaction after rereading the live source; a stale owner view fails with a changed-record error. Saved preferences, notes and plans use exclusive-created UUID files, and a correction creates a new local file rather than overwriting an existing one. A linked original is never rewritten; correcting it removes the link and creates a local replacement. The trusted state file is written through a temporary file and atomic rename with mode 0600.
- **Forget.** Delete the active row, insert an opaque ID and version exclusion, and advance the generation. Remove the link to any source without deleting the original file. A missing linked source can still be forgotten. The store never scans directories to reactivate a record, and an excluded ID cannot be inserted again. Restoring old data applies exclusions from the trusted latest state and the backup.
- **Protect resumed conversations.** Search and read use live records. The worker places a status marker in the tool result and resolves it live on every request, replacing stale evidence, withholding stale assistant replies and compaction summaries, and replacing the query argument of a stale memory tool call with `[withheld]`. A stale compaction produces a deterministic checkpoint that withholds earlier content. Old user messages, unrelated prose and requests already sent to a provider can still contain an earlier value; warn the owner and start a new chat when that history should not be sent again. Never treat a transcript as permission to recreate a withdrawn record.
- **Check idle requests.** The [provider policy](../../../patches/pi-roam/adaptation/README.md#files-and-actions) makes the host's warming predicate always return false while keeping ordinary cache retention. Check provider dispatches independently of generation hooks. The provider can refresh a previous message array without the original payload hook.
- **Explain limits.** Forgetting active memory does not erase the original diary, transcript, prior export, backup or a request already delivered to a provider. State which copies remain. An identifier cannot detect arbitrary paraphrases copied into unrelated documents. Never automatically mine old transcripts to repopulate records. A restore reconciles exclusions with the latest trusted state before enabling recall; if that state is missing, invalid or older, restore blocks access for owner review. The state file is a local owner-controlled record, so it does not protect against a local process that can modify both the database and the state file; review remains an owner decision.

These safeguards follow incidents involving [historical permissions](../../../postmortem/003-historical-tool-permission.md), [stale context and replaced paths](../../../postmortem/004-skill-history-and-paths.md), [compaction](../../../postmortem/005-context-recovery.md), [recovery after a wait](../../../postmortem/008-task-recovery.md) and [document lifetime](../../../postmortem/010-shared-task-evidence.md).

## Export and future CLI

The backup snapshot (schema 2) contains local records, linked-source metadata under `omitted`, exclusions and generation. It omits linked bodies and contains no tokens, grants, sessions, proposals or model credentials. The separate latest-state export (schema 2) contains generation, each record's version and revision, exclusions and a digest, without record text.

Restore requires an empty collection and an independently supplied latest state with a valid schema and generation at or after the backup; the backup itself, an older state, or a missing state blocks restore and sets a review-required flag. Access and chat stay blocked until the owner reviews and confirms; restore and review clear grants. Records excluded or superseded in the trusted state are skipped. Omitted linked records return as metadata pointing to their original absolute paths; a changed source takes its new live hash on the next lookup, and a missing source is reported unavailable. Restore never carries model keys, one-time permissions or temporary format requests.

Reuse the server's catalog, search, read and conditional mutation operations for a future CLI. A plugin can contribute `Http` routes through `/v1/server`. A narrow authenticated adapter must verify the caller and capabilities separately, limit replies and reject replayed writes. Route registration supplies no personal authorization by itself. `ServerCommands` is a local alternative with an important limitation. Roam's POSIX control socket trusts processes of the same OS user, including tools. It cannot distinguish a personal request from a project shell. No general-purpose memory endpoint was found. The CLI must never open Roam tables or operate as a second personal database writer.
