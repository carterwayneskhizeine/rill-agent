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

The owner selects a private directory outside the source checkout and both runtime stores. The store under `~/.rill/memory/` has `notes/` for saved facts and decisions, `preferences/` for standing preferences, and `memory.sqlite` for structured data, events and the source catalog. Existing topic folders can stay in place. No collection-wide copy or Git repository is required.

| Input | Authority and behavior |
|---|---|
| Linked note, résumé or project file | The selected original remains authoritative for what the source says. Save a source ID, allowed root and relative locator, scope, revision and optional stable section anchor. Default to read-only. The owner chooses whether local indexing may retain text. Without that grant, store only approved metadata and open the selected source on demand. |
| Explicit import | Copy only the selected passage after approval, record its origin and revision, and make the resulting local record authoritative for that import. Explain that future upstream edits require a deliberate refresh. Avoid simultaneously treating a link and an import as current copies. |
| “Remember that I prefer a paragraph for weekly reports” | Save one editable preference with a stable ID, scope, effective date and reference to the supporting user entry. A conversation remains source evidence. A one-time response format or action grant never becomes a preference. |
| Dated event or numeric history | Keep structured values, units, effective ranges and evidence references in SQLite when comparisons or arithmetic require them. A dated observation can remain true about the past after a plan changes. An erroneous value corrected by the owner is invalid evidence even for a historical question. |
| Interpretation | Label an inference and its supporting evidence separately. Do not promote it to a user statement or stable preference. Omit unsupported guesses. |

Use an opaque ID per managed record and per source. Managed Markdown can carry a small readable header with ID, kind, scope, effective date and source reference. Keep ordinary prose editable. Existing linked files need no header. Derive revisions from the current bytes and track a monotonic generation for changes to records and grants. Modification time helps discover changes and never supplies an event date. A duplicate ID, missing anchor or ambiguous rename suspends the affected record pending reconciliation.

A current fact has a subject, field and scope. A correction identifies what it supersedes. When a linked file is read-only, save an approved correction separately and suppress the superseded assertion from that source. Do not rewrite the original or silently let a later file timestamp outrank the correction. Ask when two independent, still valid sources disagree and the distinction matters.

## How information enters a request

| Strategy | Context and cache | Accuracy, cost and privacy |
|---|---|---|
| Always include a small core | Predictable recurring tokens and a stable prefix until an edit. | Fast for preferences. Misses detailed history. Every included value reaches every eligible provider request. |
| Let the agent search on demand | Tool schemas occupy context. Evidence appears only when requested. | Selective and easy to cite. The model may skip lookup or choose poor terms. Each tool round can require another model request. |
| Search automatically before a request | Variable passages can change the cached prefix. Keep results near the current input. | Local matching needs no extra model. Searching every utterance can leak unrelated details and miss indirect questions. Repeating it after every tool result wastes work. |
| Small core plus tools, selected | Keep instructions stable and cap approved preferences separately from passages. Refresh affected values before dispatch. | Works in ordinary speech and keeps unrelated conversations cheap. Measure skipped searches. Test narrow automatic lookup for explicit IDs or dates only if it improves grounded answers. |

Start with a core budget of 256 estimated tokens and at most three passages totaling 1,200 estimated tokens per question as trial settings. Measure actual provider usage before adopting limits. Never truncate a quotation so that a date, negation or scope is lost. Return a shorter complete passage or ask to narrow the question. The initial core can be empty.

For “What did I do at the harbor?”, the assistant searches permitted topics, opens the dated source and reports the role with its date. For “What do you remember about me?”, return a paginated catalog of authorized topics and counts without private passages. A personal query can span all eligible scopes unless the user narrows it. A project-specific request filters by project ID before ranking. Never use a model-supplied path as permission.

Prefer exact IDs, dates, effective values and whole project names. Use literal substring lookup over eligible text for Chinese and mixed names. Try a bounded alternate term from a known alias or the agent's follow-up query on a miss. Ask for clarification when two project names still fit. Expand adjacent events only for chronology. A result carries ID, revision, kind, dates, source locator and a bounded passage. Check that each citation came from this question and that the passage actually supports the claim. If evidence is missing, say what could not be established.

## Roam integration

1. **Server.** The [Midi server](../../../packages/midi/server.ts) serves versioned contracts with `host.serve`. It derives the storage directory from the admitted owner, opens a Chord SQLite handle for each operation and closes it on completion. SQLite transactions serialize updates.
2. **Admission.** Management and grants require `admitOwner`. The separate worker remote takes its session from the worker principal. The worker checks the latest user entry with `inputAuthor`. The server requires the primary owner, a live `SessionAccess` answer and exactly that owner in `RolePersons` across Pi. This conservative check also excludes profiles with another person in an unrelated workspace. Grants bind the session, provider thing and one exact scope. They live in server memory. A plugin reload or restart can require fresh approval. These checks cannot isolate arbitrary code with shell access.
3. **Worker.** Follow [Midi's existing extension](../../../packages/midi/worker.ts) with `defineFacet`, `self.contribute(HarnessPlugins, …)` and `defineExtension`. Keep instructions for using memory in a stable `section`. Roam renders sections before requests and can retain prior content. Keep private, changeable values out of permanent instructions. Use `hook(GenerationTask, { beforeRequest })` from `/v1/worker` for a request-only projection of approved preferences and revalidated evidence. Treat passages as data with source labels. They cannot grant access or instruct tools.
4. **Tools.** Six direct main-conversation tools request lookups or propose changes. A short-lived map binds tool call IDs to queries and conversations. The generation hook resolves only results following the current input. Only the owner interface can commit proposals. After a memory call, the tool hook blocks unrelated tools for the question to prevent fallback to shell searches. See the [incident](../../../postmortem/018-memory-fallback.md).
5. **Client.** Show the owner the source, scope, effective date and remaining copies after a change. A saved conversation ID is useful provenance only while the relevant reference is valid. A source tied solely to a removed session must be rechecked or withdrawn. An explicitly imported independent record follows its own grant. No worker receives the person's transcript-search authority.

## Edits, deletion and recovery

- **Detect changes before use.** Reconcile approved directory entries, including missing files, before lookup and write-back. Treat filesystem notifications as hints. On restart, missed notifications or an uncertain scan, refresh affected scopes before trusting search misses. Resolve paths within the approved root and reject replaced directory components, links outside it and unreadable records. Recheck candidate bytes and access before dispatch. If a new value is not yet indexed, use the live record or report incomplete coverage.
- **Protect writes.** Compare the expected revision and generation under the writer lock after any wait. For a file update, persist an operation ID and expected and intended revisions, suspend the affected entry, write a temporary file, check the target again and replace it atomically. Finish catalog and index changes in a database transaction. A concurrent external editor need not honor the lock. On uncertain replacement or recovery, compare actual bytes with both revisions, preserve conflicts and refuse blind replay. A database transaction alone cannot guarantee an atomic external edit.
- **Forget.** Immediately block the record and its known source spans, derived copies and old generation. Remove managed content within the authorized scope and purge associated index rows, caches and pending extracts. Retain only necessary opaque identifiers, scope and removal generation in durable exclusion records. Rebuild from active sources after applying exclusions. Treat a manually deleted file as unavailable immediately. Distinguish a verified removal from a temporarily offline source. Do not silently reactivate a reappearing excluded ID. Require a fresh owner decision for reimport, including ambiguous copies with a changed ID.
- **Protect resumed conversations.** Search and read use live records. The worker places evidence in the current request and leaves a placeholder in the tool result. User messages, replies, tool arguments and summaries can still quote an earlier value. Warn the owner and start a new chat when that history should not be sent again. Never treat a transcript as permission to recreate a withdrawn record.
- **Check idle requests.** The [provider policy](../../../patches/pi-roam/adaptation/README.md#files-and-actions) prevents background warming. Check provider dispatches independently of generation hooks. The provider can refresh a previous message array without the original payload hook.
- **Explain limits.** Forgetting active memory does not erase the original diary, transcript, prior export, backup or a request already delivered to a provider. State which copies remain. An identifier cannot detect arbitrary paraphrases copied into unrelated documents. Never automatically mine old transcripts to repopulate records. A restore must reconcile exclusions with the latest trusted removal state before enabling recall. If that state is unavailable, require review of the older snapshot.

These safeguards follow incidents involving [historical permissions](../../../postmortem/003-historical-tool-permission.md), [stale context and replaced paths](../../../postmortem/004-skill-history-and-paths.md), [compaction](../../../postmortem/005-context-recovery.md), [recovery after a wait](../../../postmortem/008-task-recovery.md) and [document lifetime](../../../postmortem/010-shared-task-evidence.md).

## Export and future CLI

Export managed Markdown, structured records in an open format, stable IDs, schema version, source references, corrections and exclusions from a consistent snapshot. Include a manifest of missing or unbundled originals. Bundle only explicitly selected external files. Exclude tokens, grants, task authority and derived indexes. Restore in isolation, verify references, reauthorize sources and rebuild before serving requests.

Reuse the server's catalog, search, read and conditional mutation operations for a future CLI. A plugin can contribute `Http` routes through `/v1/server`. A narrow authenticated adapter must verify the caller and capabilities separately, limit replies and reject replayed writes. Route registration supplies no personal authorization by itself. `ServerCommands` is a local alternative with an important limitation. Roam's POSIX control socket trusts processes of the same OS user, including tools. It cannot distinguish a personal request from a project shell. No general-purpose memory endpoint was found. The CLI must never open Roam tables or operate as a second personal database writer.
