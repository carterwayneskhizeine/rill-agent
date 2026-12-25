# The skill curator in hermes-agent

> Historical source reading for [Hermes Agent](https://github.com/NousResearch/hermes-agent), written for an earlier research project. The dates, source paths, and measurements below refer to the original reading, not a new check; Rill has not repeated them. The design described is the earlier project's, not a Rill requirement.

> What the earlier project takes: the curator that moves skills along a lifecycle — what counts as a use of a skill, where the counts are kept, which skills it manages, the states and thresholds, how a pinned skill is kept out, where an archived skill goes, the ledger and the snapshot, and how one change is undone. Read in the clone on 2026-11-27 at the latest head; paths are relative to the root of the `hermes-agent` repository. Paths under the agent's home (`~/.hermes/...`) are where the running agent keeps its state, not files in the repository. The design this serves is the earlier project's agent runtime design section 2 and the earlier project's phase plan, ticket 11.

## What the earlier project uses

The curator is background maintenance of the skill library, and it runs without a daemon: an idle tick calls it, and it decides from timestamps whether it is due. A pass has two parts. The first is deterministic — it reads the activity record and moves skills between active, stale and archived, with no model involved. The second is an optional language-model consolidation pass that may merge narrow skills into class-level ones, patch them, or pin them. That second part is off by default (`agent/curator.py`).

What the earlier project takes is the lifecycle and the safety around it: an explicit ownership marker, a usage sidecar, archive-never-delete, a per-mutation audit ledger and a whole-tree snapshot.

## What starts it

- **An idle tick.** `hermes_cli/plugins_idle_tasks.py` calls `maybe_run_curator(idle_for_seconds=...)` on the idle poll, which passes the measured idle time through (`hermes_cli/plugins_idle_tasks.py`, `run_idle_jobs`).
- **The gates.** `curator.enabled` (default true), not paused, the last run present and older than `interval_hours` (default 168, one week), and, when the caller measured it, the agent idle for at least `min_idle_hours` (default 2). The first observation seeds the last-run time and defers one interval, so a fresh install or update never mutates the library on its first tick. One pass runs per home at a time, through a claim file that goes stale after an hour (`agent/curator.py`, `should_run_now`, `maybe_run_curator`, `_claim_run`).
- **By hand.** `hermes curator run` bypasses the interval and runs a pass; `--dry-run` skips the transitions and tells the model pass to report only; `--consolidate` forces the model pass on for this run; `--background` runs the model pass off the calling thread (`hermes_cli/curator.py`, `_cmd_run`).
- **What a pass writes.** `.curator_state` in the skills directory (last run, duration, summary, report path, count), and a per-run `REPORT.md`; `hermes curator status` reads them (`agent/curator.py`, `save_state`, `_write_run_report`).

## What counts as a use, and where the counts are kept

- **The sidecar.** `~/.hermes/skills/.usage.json`, keyed by the skill's frontmatter name — never written into a `SKILL.md`, so a bundled or hub skill is not edited to track it. One record holds `use_count`, `view_count`, `patch_count`, `last_used_at`, `last_viewed_at`, `last_patched_at`, `created_at`, `first_seen_at`, `state`, `pinned`, `locked` and `archived_at` (`tools/skill_usage.py`).
- **`use_count`** rises when a skill is actively loaded: a successful `skill_view` (viewing counts as use, because it is how a skill is loaded to act on), a skill command the person invokes, or a cron job that invokes the skill (`tools/skills_tool.py`, `_skill_view_with_bump`; `agent/skill_commands.py`; `cron/scheduler_prompt.py`).
- **`view_count`** rises on a successful `skill_view`; **`patch_count`** rises on a `skill_manage` patch, edit, supporting-file write or removal (`tools/skill_manager_tool.py`, `_record_success`).
- **The clock** is the newest of `last_used_at`, `last_viewed_at` and `last_patched_at`. `created_at` is deliberately excluded so a never-active skill is distinguishable (`latest_activity_at`).
- **Writes are safe to lose.** A bump is best-effort, atomic under a cross-process file lock; a failed write is logged and never fails the tool call.

## Which skills it manages

- **An explicit marker.** `created_by: "agent"` in `.usage.json` is an opt-in to curator management, not a guess about authorship. `skill_manage` writes it when the create comes from the background review; a foreground create, such as a person asking for a skill, is stamped `learn` and stays out. `hermes curator adopt <name>` (or `--all-unmanaged`) writes the marker for an existing skill, and is the only way an unmarked local skill enters (`tools/skill_usage.py`, `_is_curator_managed_record`, `mark_agent_created`, `adopt_skill`).
- **Never managed:** hub-installed skills (their upstream owns them), skills mounted from `skills.external_dirs`, and protected built-ins the system prompt depends on.
- **Managed only with an option:** bundled built-ins are managed when `curator.prune_builtins` is true; it is false by default, so a shipped skill is left alone (`is_curation_eligible`, `_prune_builtins_enabled`).
- **The rest are listed, not touched.** `hermes curator list-unmanaged` itemizes the local skills without a marker; the automatic transitions never consider them (`tools/skill_usage.py`, `list_unmanaged_skill_names`, `unmanaged_report`).

## States and thresholds

- **active → stale → archived.** A skill goes stale after `curator.stale_after_days` (default 14) without activity and is archived after `curator.archive_after_days` (default 30). Both are measured from the same anchor — the last activity, or `created_at` for a skill never used — so 30 days of inactivity archives directly.
- **Coming back.** A skill with fresh activity is reactivated: a stale skill returns to active, which is silent, and a restored archive returns to active through the restore path (`apply_automatic_transitions`; `set_state`).
- **Never-used skills are handled separately.** A skill whose use count is zero and whose anchor is younger than the stale threshold is not archived; first sight seeds its clock at that moment, and a bundled skill's telemetry record is re-anchored once, so an old `created_at` is not read as years of inactivity (`seed_record_if_missing`, `reanchor_clock`).
- **A bad threshold does not mass-transition the library.** A configured day count below 1 falls back to the default with a warning, rather than moving the cutoff onto the present (`_bounded_count`).
- **What wins a state change.** Pinned skills are skipped by every automatic transition. A skill referenced by any cron job — including a paused one — is treated as pinned, because its usage only rises when the job fires. A locked skill (`hermes curator lock`) is a separate declaration: the automatic transitions skip it as well, and every content-changing action from the background review and the curator is refused (`agent/curator.py`, `_cron_referenced_skills`; `tools/skill_lock.py`; `tools/skill_manager_guards.py`, `_locked_guard`).

## Where an archived skill goes, and how it comes back

- **A rename, not a delete.** The skill's directory moves to `~/.hermes/skills/.archive/<name>`, flattened under the frontmatter name; a name collision gets a timestamp suffix. Nothing is removed (`tools/skill_usage.py`, `archive_skill`, `_relocate`).
- **Restore.** `hermes curator restore <name>` (`restore_skill`) moves the directory back to the flat layout; nesting is not reconstructed. It refuses when the name is now shadowed by a hub-installed or bundled skill, or when the destination exists.
- **Deletion is explicit only.** `hermes curator purge --days N` deletes archived skills older than `curator.archive_ttl_days`; the default is 0, which means never. A purge is captured in the ledger before it runs (`hermes_cli/curator.py`, `_cmd_purge`).
- **A pinned skill is refused by hand too.** `hermes curator archive` refuses a pinned skill and names the unpin command (`hermes_cli/curator.py`, `_cmd_archive`).

## The ledger, the snapshot, and undoing one change

- **The ledger.** `~/.hermes/skills/.curator_ledger.jsonl`, append-only JSON Lines. Every mutation by any actor — `curator`, `agent`, `user` — appends one entry with the action, skill, actor, evidence, and before and after file manifests. File contents are stored content-addressed by SHA-256 under `~/.hermes/.curator_backups/blobs/`, so an unchanged path costs nothing. The file is on by default (`skills.ledger`) and capped (`skills.ledger_max_bytes`, default 5 MB), trimmed oldest first; a compaction removes blobs nothing refers to, keeping a one-hour grace window for an in-flight capture (`tools/skill_ledger.py`).
- **Undoing one mutation.** `hermes curator rollback <entry_id>` restores exactly the files that entry touched: it writes every before-file, removes files the mutation created, and appends a `pre-rollback` entry capturing the current state first, so the undo is itself undoable. Every blob is checked before anything is written; a missing blob aborts with nothing changed. For a delete, archive or purge, the before-manifest is filled from the newest snapshot so the whole package returns, not just `SKILL.md` (`skill_ledger.rollback_entry`; `hermes_cli/curator.py`, `_rollback_ledger_entry`).
- **The snapshot.** `~/.hermes/skills/.curator_backups/<utc-id>/skills.tar.gz` with a `manifest.json` holding the reason, time, file count and size. The live `~/.hermes/cron/jobs.json` is copied beside it as `cron-jobs.json`, so a rollback can restore the skill references the consolidation pass rewrote. The last `curator.backup.keep` snapshots (default 2) are kept (`agent/curator_backup.py`).
- **When a snapshot is taken.** Only before an LLM consolidation pass — the one part of a pass that rewrites skill content in place. The default prune-only pass takes none: its moves are renames into `.archive/`, which are their own undo, and each is recorded in the ledger. `hermes curator backup` takes one by hand (`agent/curator.py`, `run_curator_review`; `hermes_cli/curator.py`, `_cmd_backup`).
- **Restoring the whole tree.** `hermes curator rollback` with no entry id restores the newest snapshot, or `--id <snapshot>` a named one. It takes a safety snapshot of the current tree first and aborts if that fails, stages the current entries, extracts, and puts the staged entries back if the extract fails (`agent/curator_backup.py`, `rollback`).
- **What a snapshot leaves out.** `.hub/`, `.curator_backups/`, `.locks/`, `.git/`, `.archive/` and the ledger itself, plus regeneratable directories such as a virtual environment or `node_modules`. The archive and the ledger are left out on purpose: rolling either back would lose skills or audit entries (`_EXCLUDE_TOP_LEVEL`; `tools/skill_ledger.py`, `TRANSIENT_DIRS`).

## Where it is in hermes-agent

| Path | What it holds |
|:--|:--|
| `agent/curator.py` | The schedule, the transitions, the consolidation pass and its prompt |
| `agent/curator_backup.py` | The snapshot, its manifest, the safety snapshot and whole-tree rollback |
| `tools/skill_usage.py` | `.usage.json`, the counters, eligibility, the states, archive and restore, pin and lock |
| `tools/skill_ledger.py` | The append-only ledger, the content-addressed blobs and per-entry rollback |
| `tools/skill_manager_tool.py` | Where a skill mutation is captured and recorded |
| `tools/skill_manager_guards.py` | The refusals an autonomous pass meets |
| `tools/skill_lock.py` | The lock declaration and its message |
| `hermes_cli/curator.py` | The commands: run, status, pause, pin, lock, adopt, archive, restore, prune, purge, backup, rollback, ledger |
| `hermes_cli/plugins_idle_tasks.py` | The idle poll that calls the curator |
| `agent/idle_schedule.py` | The interval and claim primitives |
| `cron/jobs.py` | The cron references treated as pinned |
| `hermes_cli/config_defaults.py` | The defaults: interval, idle, thresholds, consolidation, backup |

## How we know it holds

Read in hermes-agent's source on 2026-11-27. No check in the earlier project's phase plan proves a hermes-agent fact, so every statement here was read in the files named on this page; nothing was run.

## Comparison with the earlier project's design

Section 2 of the earlier project's agent runtime design states the earlier project's design. Where hermes-agent does something else, this table says so; the design is not changed.

| The design says | The source does |
|:--|:--|
| Usage counts (uses, views, patches, last activity) drive a lifecycle: active → stale → archived | Holds. The counts live in one sidecar keyed by skill name; the clock is the newest of use, view and patch. |
| Archive, never delete: an archived skill is restorable, and pinned skills are exempt from every automatic move | Holds for automatic moves. An explicit `hermes curator purge --days` can delete an archive after a TTL, which defaults to never, and it is recorded in the ledger. Cron-referenced skills are treated as pinned as well. |
| Only agent-created skills are touched; built-in and installed ones are left alone | Holds by default. The marker is an explicit `created_by: "agent"`, not authorship inferred from activity; bundled built-ins can be opted in with `curator.prune_builtins`, and hub-installed and external skills are never touched. |
| A snapshot is taken before each run, so an automatic change is reversible | A snapshot is taken before the LLM consolidation pass only. The default prune-only pass takes none; its renames into `.archive/` are their own undo, and every mutation is in the ledger with per-entry rollback. |
