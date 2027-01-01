# Layered memory and reflection in Midi Rill

[Phase 4 Step 2c](../../phase.md#phase-4--personal-memory-and-learning) uses the existing Markdown and SQLite collection with Roam's session, agent loop, plugin and Durable interfaces. The [Letta source comparison](letta-comparison.md) describes the mechanisms on which the design draws. The [acceptance record](evaluation.md#step-2c-reflection) distinguishes tested behavior from the remaining design.

| Route | Benefit | Cost and decision |
|---|---|---|
| A. Markdown and SQLite with a memory projection and reflection | Reuses current IDs, versions, tombstones, backup and native page; no second data authority or provider account. | Rill implements the record operations and view, semantic checks and authority boundaries. This is the selected route for the implementation. |
| B. Adapt a standalone Letta/MemFS module | Reuses layout or editing only if a supported modular API exists. | No independently usable store was found. Adapting internal modules imports Git lifecycle, runtime assumptions and change propagation. The public constraint helpers alone do not implement a memory store. |
| C. Letta service or SDK | Ready-made agent APIs and potentially a separate model and background runtime. | Requires another authority for chat or blocks, extra lifecycle and backup work, syncing deletions and credentials, and a service integration. Keep this outside the Roam deployment. |

## Core, deferred records and history

The owner chooses which durable Personal records belong in core. Include important background, stable preferences, goals, active commitments and interaction habits. Render current authorized versions before each request. Under budget pressure, prioritize explicit owner choices and current commitments. Show skipped records and explain which entries are available via lookup. Display the token budget and observed per-model usage independently. Pi AI's `estimateTextTokens` is an approximation. For an enforced cross-model ceiling, use a documented conservative bound for supported tokenization, including serialized formatting, and measure actual request usage separately. Preserve whole records when trimming the projection.

Deferred records are organized by topic and available through authorized lookup, exact reads and source references. Core and deferred are projections of the same active record, with one ID and source chain. History is a separate operation over access-checked session entries. It returns references and bounded excerpts, checks present visibility and provenance, and never admits formerly shared or withdrawn evidence merely because a session is now private. Staff or non-Owner turns, shared chat and unapproved providers cannot receive core or on-demand personal records. Learning consent and reading consent remain independent. Identity, tool permissions and system policy remain outside all three layers.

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

The revision-based edit protocol names the operation (add, update, merge, remove or change tier), target record IDs, expected versions and source revisions. The permitted evidence is the smallest authorized set of full user statements and verified work excerpts that can support an edit. The reviewer reads related records first, prefers explicit corrections, and distinguishes plans, facts, preferences, dated episodes, guesses and one-time requests. It returns no change when existing memory already covers the evidence. Reviewing an older conversation can resolve a source reference; old text cannot supersede a newer correction or override a tombstone. Existing record versions and source revisions are rechecked inside the transaction. A stale or conflicting edit offers a new review and leaves active values untouched.

The worker has one authorized model capability, without a writable directory, shell, MCP, identity or policy operations. It uses a bounded post-turn trigger with frequency limits, per-run budget and timeout, cancellation and a stored run outcome. A quiet window can coalesce eligible work when the runtime provides a supported wakeup. A session-local missing model only backs off that session and records zero provider calls. A selected model is never replaced by a fallback. The existing owner-wide lease serializes commits and limits provider load. Keep the manual path for a chat whose model is available.

An independent request can challenge a candidate's source relation, compare alternatives and identify unsupported meanings, direction changes, temporary qualifiers and scope expansion. A supported verdict does not authorize an operation. Program checks still gate the source entry and excerpt, role, authorization, record version, scope, schema, conflicts and tombstones. Low-risk evidence-backed additions can auto-save; an uncertain verdict goes to review. Replacements, merges and removals need explicit approval based on the displayed before/after values and version. The review can still misunderstand a source, particularly when both requests use the same model. Fixed comparison pairs measure errors under test conditions.

The native Memory page presents a core section with its actual projection and budget, a topic view for other records, and recent reflection outcomes with exact source and record revisions. Each proposed edit shows the records and evidence it would change. Dismissal, correction, removal and undo use current revisions, and backups and trusted state preserve withdrawal across restore. The design stores no personal Git history and has no background sync to GitHub, Letta Cloud or another store.

## Implementation slices

The initial slice keeps the existing record format and deterministic preference path. It adds an independent verification request for structurally eligible automatic-review candidates, sharing the original deadline and authorization, and isolates an unavailable model's retry window by session and policy. It still uses the original append proposal format and conflict review. The core projection beyond one selected preference, on-demand session history, revision-based edits and the richer Memory view are subsequent slices within Step 2c.
