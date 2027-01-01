# Layered memory and reflection in Midi Rill

[Phase 4 Step 2c](../../phase.md#phase-4--personal-memory-and-learning) uses the existing Markdown and SQLite collection with Roam's session, agent loop, plugin and Durable interfaces. The [Letta source comparison](letta-comparison.md) describes the mechanisms on which the design draws. The [acceptance record](evaluation.md#layered-memory-acceptance) distinguishes tested behavior from the remaining design.

| Route | Benefit | Cost and decision |
|---|---|---|
| A. Markdown and SQLite with a memory projection and reflection | Reuses current IDs, versions, tombstones, backup and native page; no second data authority or provider account. | Rill implements the record operations and view, semantic checks and authority boundaries. This is the selected route for the implementation. |
| B. Adapt a standalone Letta/MemFS module | Reuses layout or editing only if a supported modular API exists. | No independently usable store was found. Adapting internal modules imports Git lifecycle, runtime assumptions and change propagation. The public constraint helpers alone do not implement a memory store. |
| C. Letta service or SDK | Ready-made agent APIs and potentially a separate model and background runtime. | Requires another authority for chat or blocks, extra lifecycle and backup work, syncing deletions and credentials, and a service integration. Keep this outside the Roam deployment. |

## Core, deferred records and history

In **All my private conversations**, the owner chooses up to twelve records as core. The saved policy stores each selected record's ID, version and revision. Before each authorized request, Midi reads the selected records in one SQLite transaction and renders eligible whole records in selection order. It excludes unavailable, changed, out-of-scope or unsafe records. The entire serialized section has a 768-byte ceiling, including its labels and JSON escaping. Each byte bounds one token with byte-fallback tokenization for the supported models. The ceiling is specific to the core section, while [provider usage](evaluation.md#layered-memory-acceptance) measures the actual input delta separately. The Memory page shows the saved projection, its bound, and how many pinned records were skipped. A changed record needs selection again. The old single-preference setting stays readable and per-chat approval retains its existing one-preference control.

Deferred records are browsable by scope and available through authorized lookup and exact reads. Core and deferred reference the same active record. Moving a record between views updates the authorized reference in the policy. The record ID, content and source stay in the existing store. `memory_history` starts from one active learned record and checks its owner-statement provenance and tombstones. The server checks access for both the requesting and source chats. The source worker uses the published Durable entry lookup on its current main conversation to confirm the original author and matching excerpt. The tool returns only the already approved evidence quote. It does not search arbitrary transcripts, wake a stopped worker, open the private search index, or make history eligible for learning. Roam's public source does not expose historical ACL snapshots for every entry. The current checks establish current private access and trusted record provenance, with that limitation on retrospective attribution.

## Reflection and application

```mermaid
flowchart TD
  subgraph Letta_Code[Letta Code local]
    L1[Completed turn] --> L2[Compaction or assistant step threshold]
    L2 --> L3[Transcript slice and committed memory]
    L3 --> L4[Reflection edits isolated Git worktree]
    L4 --> L5[Integrate commit and recompile prompt]
  end
  subgraph Midi[Step 2c target]
    R1[Completed private Owner turn or Review now] --> R2[Durable task and current policy claim]
    R2 --> R3[Scoped records and bounded source entries]
    R3 --> R4[Model proposes edits or no change]
    R4 --> R5[Validate IDs, quotes, scope, shape and versions]
    R5 --> R6[Independent request to check source meaning]
    R6 --> R7[Recheck policy and compare current records in SQLite]
    R7 --> R8[Apply eligible additions]
    R7 --> R9[Show pending edit and evidence to Owner]
    R8 --> R10[Compile next request from current records]
    R9 --> R10
  end
```

The reviewer can propose an addition or name up to three targets from the current claim, with their IDs, versions and revisions. Targets must have the same kind and scope as the candidate. The reviewer reads related records first, prefers explicit corrections, and distinguishes plans, facts, preferences, dated episodes, guesses and one-time requests. It returns no change when existing memory already covers the evidence. The store rechecks target versions and revisions when staging and at owner approval. The first target retains its ID at the next version with the new source. A merge retires the other IDs and writes tombstones for the replaced values and sources in the same transaction. A stale or conflicting edit leaves the records active. Owner removal uses the existing Forget operation.

The worker has one authorized model capability, without a writable directory, shell, MCP, identity or policy operations. It uses a bounded post-turn trigger with frequency limits, per-run budget and timeout, cancellation and a stored run outcome. A quiet window can coalesce eligible work when the runtime provides a supported wakeup. A session-local missing model only backs off that session and records zero provider calls. A selected model is never replaced by a fallback. The existing owner-wide lease serializes commits and limits provider load. Keep the manual path for a chat whose model is available.

An independent request can challenge a candidate's source relation, compare alternatives and identify unsupported meanings, direction changes, temporary qualifiers and scope expansion. A supported verdict does not authorize an operation. Program checks still gate the source entry and excerpt, role, authorization, record version, scope, schema, conflicts and tombstones. Low-risk evidence-backed additions can auto-save; an uncertain verdict goes to review. Replacements, merges and removals need explicit approval based on the displayed before/after values and version. The review can still misunderstand a source, particularly when both requests use the same model. Fixed comparison pairs measure errors under test conditions.

The native Memory page shows the projection and budget, a scope filter, and before/after values for pending and recent active changes. Each named edit shows its targets, versions and source evidence. Dismissal, correction, removal and undo use current revisions, and backups and trusted state preserve withdrawal across restore. The SQLite schema and Markdown paths are unchanged. Policy references and pending target snapshots use the existing JSON fields. Restoring a portable backup clears review metadata and authorization as before. The design stores no personal Git history and has no background sync to GitHub, Letta Cloud or another store.
