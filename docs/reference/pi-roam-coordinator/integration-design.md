# Midi Rill integration and the next development plan

This page turns the source study into an integration recommendation for Midi Rill at `rill-agent` commit `b67370d25725dce76c585180d86fcb83f6812efe`, with Coordinator 0.2.0 and Pi Roam 1.12.0 on 2026-12-30. It answers whether Coordinator can be installed directly, what Rill must change, how it updates independently, and which parts of the roadmap are real work rather than a reimplementation of upstream.

## Current Midi Rill installation and its constraints

Midi Rill uses the official npm package in `~/.local/share/rill-midi/`, a patched copy in `~/.local/share/rill-midi-patched/`, and one isolated Roam profile at `~/.rill/roam/`. The Rill plugin `rill.midi` is copied as ordinary files into `~/.rill/roam/plugins/rill-midi/` by `deployMidi` in `packages/cli/src/midi-plugin.ts`, with a `.rill-plugin` marker so Rill refuses to replace an unmanaged directory. The profile's `pi.json` is fixed to `{ host: "127.0.0.1", plugins: { off: ["pi.shell-env", "pi.ssh", "pi.radius"] } }`, checked by `checkConfig` in `packages/cli/src/midi-profile.ts`.

Three properties of this setup collide with Roam's native third-party plugin installation:

1. **Roam stores plugin sources as links.** The native plugin source manager under `apps/roam/src/plugin-sources/` keeps fetched or installed plugin content in an internal copy location and links each source entry under `plugin-sources/`. That is how `pi-roam plugin install` offers Git and npm sources while keeping one swap point per plugin.
2. **Rill forbids every link in the Roam tree.** `checkTree` in `midi-profile.ts` walks `~/.rill/roam/` and throws on any symbolic link, any hard-linked file, and any entry named `.pi`. `copyProfileSnapshot` and `copyPrivateTree` in `midi-backup.ts` also throw on links in the profile. Every `rill midi` lifecycle command calls `checkTree` through `prepareRoamData`; backup and restore use the copy paths.
3. **The Rill plugin command is fixed to one plugin.** `rill midi plugin` in `midi.ts` accepts four actions: `install`, `on`, `off` and `list`. `install` ignores any source argument, runs `status`, calls `deployMidi(data)` for `rill.midi`, and runs Roam `apply`; `on` and `off` append `"rill.midi"` to the arguments. There is no path to pass a Git URL, a local directory or another plugin name.

The upgrade path is also single-plugin aware today. `checkPluginCompatibility` in `midi-compat.ts` type-checks one staged plugin repository against a candidate official package, and `runIsolatedRehearsal` starts a disposable server, deploys only `rill.midi`, enables it and lists plugins. The live `startAndVerifyService` in `midi-upgrade.ts` does check every listed plugin for `failed` or `error` states, and requires `rill.midi` to be loaded. So an extra installed plugin is noticed only after a real start, and the pre-upgrade isolated rehearsal never loads it. The backup snapshot creates backups before upgrades and rollback restores them; current backup cannot complete with a source link in the tree.

This means a person could install Coordinator through the Roam Web UI on a running Midi Rill server, but the next `rill midi stop`, `start`, `backup`, `upgrade` or `rollback` would refuse the profile. That is not a usable installation path, even though the plugin code itself fits.

## Can the original Coordinator be installed directly?

**Statically, yes, with no adapter plugin and no additional downstream patch.** The installed `@earendil-works/pi-roam` 1.12.0 exports every subpath the source imports. A temporary copy of the repository, linked to the installed package's declarations and built dependencies, type-checked with `tsc --noEmit` and TypeScript 7.1.1-rc. An offline `pi-roam plugin check` on the same copy reported only manifest metadata complaints from the temporary package file. Coordinator declares `peerDependencies` `@earendil-works/pi-roam: ^1.12.0`, requires only `pi.harness`, `pi.sessions`, `pi.coding` and `pi.transcript`, and has no runtime npm dependencies. The Rill 1.12.0 patch modifies discovery, MCP file sources, folder reads and the Durable process environment; it leaves the session, harness, selection, store, role and web contracts that Coordinator uses unchanged.

**Operationally, not yet.** The link guard, backup, plugin command and upgrade rehearsal above must be changed first. A Rill-specific Coordinator plugin or a fork is not needed for the runtime behavior itself: Coordinator is already a Roam plugin, and patching its server or worker would create a maintained fork and break independent upstream updates. The Rill-specific work belongs to the Midi lifecycle and, later, optional Activity presentation, not inside Coordinator.

### Paths, skills, instructions, MCP and secrets

Coordinator's source contains no reference to `.pi`, `~/.pi`, `~/.config/pi`, `~/.rill`, `HOME` or a database path. It runs inside Roam's server and session workers, so it inherits the environment Rill already controls: child `HOME` at `~/.rill/roam/home`, the private profile data directory, and the discovery policy passed in `PI_ROAM_DISCOVERY` by `buildRoamEnvironment` and `midiPolicy`. That policy limits project instruction files to the working folder, Skills to Rill-approved roots, MCP file sources to disabled, and excludes `.pi` from file lookup. Installing Coordinator does not add a second Skills loader, instruction loader, MCP configuration or secret store. One caveat belongs to optional Projects, not Coordinator: Projects' worktree location is derived from `$HOME/.pi-projects`; under Midi Rill's child `HOME` that may land inside `~/.rill/roam/home`, which is not a project checkout location. That must be verified before installing Projects. Roam's native secret/vault handling also remains in the existing profile; Coordinator does not read credentials.

The isolation boundary is still Roam's, as described in [permissions-and-workspaces.md](permissions-and-workspaces.md): Coordinator workers are ordinary Roam sessions and are not sandboxed like Rill CLI's workspace tools. Rill must not describe Midi workers as inheriting the CLI's four permission modes.

## Integration options

| Aspect | Option A: use Roam's native plugin source, with a narrow Rill guard | Option B: vendor Coordinator like `rill.midi` |
| --- | --- | --- |
| How the files arrive | Roam's plugin source manager installs from the reviewed Git repository into its `plugin-copies` area and creates the native `plugin-sources` link | Rill copies a reviewed plugin directory into `~/.rill/roam/plugins/coordinator` with a marker, as `deployMidi` does now |
| Profile link rule | Rill allows only validated plugin-source links whose target is inside Rill's Roam `plugin-copies` (or another Rill-managed destination); all other links and hard links stay refused | No links needed; existing profile rule stays as it is |
| Updating Coordinator | Roam's native source update or a Rill wrapper refreshes the source copy; it is independent of Pi Roam and Rill releases | Rill must fetch or ship each new Coordinator version and deploy it; updates tie to Rill CLI change |
| Backup and rollback | Backup must preserve managed source links and the copy content; restore validates and recreates links. Existing profile snapshot fails until changed | Backup works mostly as today, subject to the new plugin directory; restore simpler |
| Pi Roam upgrade check | Extend existing type-check/plugin check to every installed plugin and seed the rehearsal with managed sources; already has most machinery | Similar compatibility machinery needed, but installed plugin is now bundled and always present |
| Duplication and security | Reuses upstream install and update logic; security work is a narrow, auditable exception for paths Rill itself manages | Duplicates plugin fetching and version management; a third-party code copy becomes part of Rill's release artifacts and licensing notices |
| Recommendation | **Recommended.** Reuse the upstream plugin system and add the narrow validation and lifecycle Rill needs | Keep as fallback if native plugin installation cannot be constrained safely or must work fully offline |

Option B is simpler under the current link guard, but it turns an upstream plugin into Rill-managed vendored code and makes "independent upgrade" mean "wait for a Rill release". Option A keeps the plugin upstream-owned and matches the Rill principle of using existing ecosystems instead of copying them. Its central security requirement is that the exception must not become "links are allowed": only a link directly under `plugin-sources/` whose resolved target stays inside the profile's own plugin copy tree and whose entry is created through Rill's allowlisted installation may pass. Every other link, every traversal or hard link, `.pi`, user profile configuration and vault checks keep refusing. A second plugin copy must not open a path to the host filesystem.

## Minimum Rill changes for Step 2.1

The changes below are the smallest set that lets a reviewed Coordinator be installed, backed up, verified and upgraded safely. They belong in `packages/cli/src/midi-*` and `docs/reference/pi-roam/`; no Coordinator patch and no production-profile operation is part of this research.

1. **Narrow the profile and backup link rule.** Teach `checkTree`, `copyProfileSnapshot`, `verifyBackup` and `restoreBackup` about Rill-managed plugin source links only. A source entry must be a symbolic link whose resolved destination is inside `data/plugin-copies` (normalizing `..` and refusing any link that escapes), must be the only kind of link allowed, and must not bypass the `.pi`, hard-link or permission checks anywhere else. Tree checks on vault directories and skill directories remain strict. A backup records either the link and its validated target or recreates it from the copied plugin content on restore; backup must still succeed when the Roam server is stopped and must not follow a malicious link while copying.
2. **Add a reviewed plugin command under `rill midi plugin`.** Keep `install|on|off|list` behavior for `rill.midi` compatible, and add a way to install or enable a known supported plugin such as Coordinator from a reviewed source through Roam's native plugin installation, rather than writing a link by hand. It must verify the source identity, run the same safe-profile checks, and report plugin states as JSON or readable text. `on`/`off` for Coordinator must not force another plugin's switch, while `rill.midi` remains required as the product identity. Allow only explicitly supported plugin sources in this first step; arbitrary third-party URLs are not a requirement and would widen the trust boundary.
3. **Include every managed plugin in compatibility checks.** Reuse `checkPluginCompatibility` and `stagePluginRepository` for each installed managed plugin against a candidate Pi Roam package. Check the plugin's peer range and `plugin.json` requirements, run `pi-roam plugin check` and the type check in the same isolated stage, and fail with the plugin name and the incompatibility. Do not require the upstream plugin's own test suite, which may need network or a browser.
4. **Load installed plugins in the isolated rehearsal and post-start check.** `runIsolatedRehearsal` must copy/seed managed plugin sources and copies into its disposable profile, enable them, start the candidate server and list plugins; every enabled managed plugin must report `loaded` and no plugin may be `failed` or `error`. `startAndVerifyService` already checks for failure states; make its error name the plugin. Keep the existing check that `rill.midi` loads.
5. **Make Pi Roam upgrade independent of Coordinator updates and reversible.** `rill midi upgrade` replaces the official and patched Pi Roam copies; it must not overwrite `plugin-copies` or `plugin-sources` except through a validated snapshot. `--check` must be safe to run while Coordinator is installed and must never touch the live profile. A Coordinator update uses the plugin source path and is not a Pi Roam upgrade; re-run the plugin compatibility check after it. Backup before a Pi Roam upgrade includes the managed plugin copies and source links; rollback restores the previous Pi Roam and plugin snapshot. If a Coordinator version changes its own stored table schema, rolling the plugin back alone may not match the migrated data; the operator must use the paired profile backup or a plugin-supported migration path. This is an unresolved detail to settle when the first upgrade is tested, not a reason to add a second store.
6. **Document the supported path and limits.** Update the [Pi Roam upgrade guide](../pi-roam/upgrade-and-maintenance.md) and plugin notes with the exact commands, the accepted source, what backup restores, what happens on a failed check, and the warning that installing arbitrary plugins outside the supported path still fails Rill's tree check. Keep the [architecture data-directory rule](../../architecture.md#rill-data-directory) and the no-mixing rule: Coordinator data stays in Roam's profile database, never in Rill CLI's SQLite database.

The Rill `rill.midi` plugin itself does not need to know Coordinator exists. A separate thin Activity plugin, if Step 2.3 needs one, is independent of this lifecycle work.

## Installation and update relationship

```mermaid
flowchart TD
  subgraph Upstream["Upstream sources"]
    CoordSrc["badlogic/pi-roam-coordinator<br/>reviewed Git commit"]
    RoamNpm["@earendil-works/pi-roam<br/>official npm release"]
    RillPatch["patches/pi-roam/&lt;version&gt;<br/>reviewed downstream patch"]
  end

  subgraph RillCode["Rill CLI source and commands"]
    RillMidi["packages/midi<br/>rill.midi plugin source"]
    Lifecycle["rill midi lifecycle<br/>start stop backup upgrade rollback"]
    PluginCmd["rill midi plugin<br/>managed install, on, off, list"]
    Checks["profile guard, backup,<br/>plugin compatibility and rehearsal"]
  end

  subgraph Machine["Owner machine"]
    Official["~/.local/share/rill-midi<br/>official prefix"]
    Patched["~/.local/share/rill-midi-patched<br/>staged patched prefix"]
    Profile["~/.rill/roam"]
    RillPlugin["plugins/rill-midi<br/>ordinary files + marker"]
    Copies["plugin-copies<br/>Coordinator source copy"]
    Sources["plugin-sources<br/>validated link"]
    Data["store.sqlite and Roam data<br/>conversations, plugin store, sessions"]
  end

  CoordSrc -->|"native plugin source install"| Copies
  Copies -->|"validated source link"| Sources
  RoamNpm --> Official
  Official -->|"patch apply"| Patched
  RillPatch -->|"patch apply"| Patched
  RillMidi -->|"deployMidi"| RillPlugin
  PluginCmd --> Sources
  Lifecycle --> Checks
  Checks -.->|"validate before use"| Profile
  Patched -->|"server and workers"| Data
  RillPlugin --> Data
  Sources --> Data
  Lifecycle -->|"--check: candidate staging only"| Checks
```

The arrows separate three update axes. Pi Roam releases and Rill's patch move together through `rill midi upgrade`; the Rill plugin moves with a Rill CLI release through `deployMidi`; Coordinator moves through its own plugin source and does not require either of the other two. The compatibility check is the gate that joins them when the host changes.

## Cross-tool comparison

The table compares the maintained Rill CLI, plain Pi Roam 1.12.0, Coordinator, Projects and Batty. "Native Pi Roam" means the host without Coordinator; "Rill needs" means what Rill itself must add or decide, not what to copy from another product.

| 能力 | 当前 Rill CLI | 原生 Pi Roam | Coordinator | Projects | Batty | Rill 需要补充 |
| --- | --- | --- | --- | --- | --- | --- |
| Long-lived main conversation | Saved sessions, resume, foreground chat | Sessions and workers; web UI; a primary conversation only by Rill plugin designation | Coordinator session is a normal workspace session with its own prompt and tools | Adds a project panel and project tools, not a main conversation | Persistent assistant runtime and channels | Designate the Rill primary conversation as the place that can open or reach a coordinator; no second conversation store |
| Dispatch background work | Worker conversations from chat; delegate tool; workline group; `queued` state | No delegation to separate tasks by itself; ordinary sessions exist | `start` creates an independent child session and returns immediately; up to a per-workspace limit | Subagents inside one session, not independent Coordinator threads | Own runtime and task handling | Install Coordinator; expose an entry and clear interaction between primary conversation and coordinator |
| Continue main talk while work runs | Yes; worker excluded from main turn cancellation and idle wait | Sessions run concurrently, but no tool-built delegation model | Yes; the tool returns a thread id and the coordinator turn can end; reports arrive later | Yes within one worker session for subagents | Yes, assistant keeps serving | No new runtime; verify UI flow and write user-facing guidance |
| Multiple workers and concurrency limit | Two background workers in execution globally per runtime, queue for the rest; worklines | Session workers concurrent; no task-level cap | Default 4 threads per coordinator, maximum 20; counts busy sessions and included subagents; refuses over limit rather than queueing | Subagent tool inside a session; no Coordinator-style cap | Scheduled and background work, not this cap model | Keep Coordinator's cap; document refused/retry behavior. Do not add a second queue without evidence |
| Guide, steer or ask a worker | `/tasks resume`, current grants; worker reports; no interactive per-run steer in one UI path | Session composer and steer/follow-up through `SessionControl` | `tell` with steer or follow-up; worker asks with Roam request; person answers inline or in thread; `look`, `read`, `answers`, `messages` | Subagent conversations with send/answer tools | Channel messages to assistant | Reuse; in Activity expose a direct stop/guide entry if native row lacks one |
| Result delivery and waking the main agent | Report appears in originating chat when idle or reopened; `task_status` lookups | Sessions receive queued inputs, no automatic task report | Worker final answer becomes a report sent as follow-up to the coordinator session, starting a new model run; request id deduplicates | Project panel shows project/PR state, not Coordinator report flow | Delivers work results over channels | No new delivery pipeline; only surface the result link and verify no duplicate user effect |
| Restart recovery and duplicate prevention | Durable owns tasks; resume unfinished tasks individually; receipts; report reader may redisplay a notice | Durable persistence; sessions and entries survive restart; onRunEnd is not replayed | Rows persist; pending reports wait; request-id dedupe across retry; 60 s sweep reports `missed` after lost hook; no automatic retry | Worktree records on disk; state tied to session tools | Persistent service if deployed by owner; no Rill contract | Verify full runtime restart in Midi; do not create another receipt system |
| Failure and verification outcome | `complete`, `unverified`, `failed`, `unknown`, `cancelled`; checks and evidence | Run success/failure/stop; no task verification status | `answered`, `failed`, `stopped`, `missed`; resolved and 7-day quiet are separate; no verification gate | Worktree and PR tools; tests left to agent | Own assistant behavior | If Rill claims "Complete" or "Outcome uncertain", record the verification fact; otherwise show native outcome honestly |
| Files, deliverables and projects | Workspace files, saved reports; file checks for background reports | Workspace tools, file access, documents/widgets/boards | Results selection for workspace documents, widgets and boards; worktree only in prompt text | `make_worktree`, `remove_worktree`, PR tracking, project panel | Not a replacement for project work | Reuse Results and Projects where approved; do not build a second project/file UI |
| Task permissions and isolation | Four permission modes enforced in code, Bubblewrap Bash, workers inherit dispatching mode and never raise it | Workspace roles, session access, tools; no CLI sandbox | Inherits Roam session tools/location; role/identity checks only; no sandbox; Private is visibility only; no CLI permission modes | Worktree is edit separation, not a security sandbox | Own access model | Decide a Midi worker policy separately; never claim CLI sandbox applies; optional approvals review |
| Task/Activity list | `/tasks`, workline filters, result display; terminal-only | Workspace/session lists, request inbox | Home coordinator list; workspace Threads grouped waiting/working/unread/idle/resolved; inline RequestCard; Context; report entries | Project panel in Roam workspace | Channels and own interface | Add only missing Rill status clarity and direct row actions; reuse the native list first |
| Scheduling and follow-ups | Saved tasks run on demand; no general scheduler | No built-in scheduler | No scheduling; the coordinator can start a thread on request | Not a scheduler | Cron and reminder capability | Out of Step 2; Phase 3 Step 4 with Automation |
| Memory and personal knowledge | No long-term memory product yet | Roam memory-like plugins possible | None; conversations only | Project instructions via host | Memory capabilities studied | Phase 4; do not mix personal memory into workers |

### Reuse, configure, adapt, build, and defer

| Category | Items |
| --- | --- |
| **Reuse directly without Rill code** | Coordinator workspace, coordinator conversation, thread sessions, worker prompts, start/tell/stop/resolve tools, `look`/`read`/`answers`, question handling through Roam requests, report delivery and dedupe, concurrency limit, recovery sweep, native Threads/Context/report views, `rill.midi` identity and discovery policy. |
| **Enable through plugin configuration** | Install and enable Coordinator; optionally install Projects for worktree tools and review before use; optionally consider Approvals for Bash only after reviewing the lack of a license and its limited scope; add Automation only in a later step. |
| **Thin Rill adapter required** | Managed plugin install, profile link allowlist, backup/restore of managed sources, plugin-aware compatibility check, isolated upgrade rehearsal, plugin state reporting, and clear errors. These are lifecycle changes, not a Coordinator fork. |
| **Worth writing only if acceptance shows a gap** | A small Rill Activity view/entry for status labels that Roam does not distinguish (verified versus uncertain), result links, direct row stop/steer, and maybe a shortcut from the primary conversation to the cooperative workspace. Keep it on public web APIs and avoid a second store. |
| **Worth writing separately in a later phase** | A recorded verification/check contract for task completion, a real worktree isolation policy if prompts prove insufficient, worker permission policy for Midi, and scheduler work in Phase 3 Step 4. |
| **Not worth implementing now** | A new task queue or task database for Coordinator; a parallel reminder or notification engine; another worker scheduler; a second agent loop or provider abstraction; a fork of Coordinator; a sandbox inside a plugin; external coding agent adapters (Step 3); long-term memory (Phase 4); importing the CLI task database into Roam. |

## Context and model-call cost

Coordinator's design keeps the main conversation small, but it is not free. The costs should be visible in the roadmap.

- **Dispatch is cheap for the main model.** `start` takes a short brief and returns a thread id; the brief is the whole worker context, because the worker receives no coordinator history unless brief text includes it. The coordinator prompt tells the agent to put the whole task into `brief`, pass the person's exact words only when all of a message belongs to one thread, and never wait or poll. Not waiting avoids repeated `look` calls and extra main-model turns.
- **Workers are separate model sessions.** Each worker run bills its own model tokens for its prompt, tools and conversation. The model and machine can be chosen per workspace or thread; a long-running worker is the main cost driver, not the coordinator UI.
- **Each report wakes the coordinator.** A delivered report starts or queues a model run in the coordinator conversation, even if its final answer is a single check mark when there is nothing to add. More short threads mean more wake-ups. Batching related steps into one thread is cheaper than many one-step threads; concurrency limit is not a token budget. There is no built-in per-task token limit, timeout or cost report.
- **Complete worker history is not sent to the main agent.** The report contains the final answer, person messages, tool work summary and news needed for action; not the transcript. The coordinator calls `read`/`messages` only on demand, and those are bounded per page (up to 50 messages, about 4,000 characters per page, up to 50,000 characters text). The full history keeps living in the thread worker's own database.
- **A worker's question blocks its run.** It does not start a main-agent turn; the person sees it and answers. Avoiding a separate coordinator wake-up per question saves a model call. The report or the later `look` supplies it.
- **Tool prompts are still prompt weight.** Each coordinator session carries the coordinator instructions and tools; each thread carries the thread instructions and tools. That is a per-run fixed cost, smaller than sending overlapping transcripts, and not zero.
- **Optional extras add calls.** Having a worker call `note` at milestones is an extra model tool call each time; Projects worktree commands and PR checks are tools with their own runs. Keep them for long or coding work where they pay for themselves. Rill's Activity rendering and status labels should read stored data, not ask the model to regenerate task summaries.

## Recommended next implementation scope and acceptance

### Step 2.1 — Install and maintain Coordinator

This is the only substantial coding work needed before trying the product flow. It is limited to `packages/cli/src/midi-*`, plugin lifecycle commands and their tests/docs.

Acceptance on a disposable HOME with synthetic data, never the owner's live profile:

1. Install the reviewed Coordinator source through the new Rill-managed plugin path; the profile guard accepts only the validated source link and still rejects planted links outside it, hard links, `.pi` entries and tampered links.
2. Start, stop and restart Midi Rill; `rill midi plugin list` shows `rill.midi` and `badlogic.coordinator` with their real states; enable and disable Coordinator independently; `rill.midi` remains usable.
3. Create a backup with Coordinator installed, verify it, restore it to a fresh disposable profile, start it, and confirm both plugins load and Coordinator data/configuration remain.
4. Run `rill midi upgrade --check` against the current and a candidate Pi Roam package with Coordinator installed: compatibility check covers Coordinator, the isolated rehearsal loads and lists it, and a deliberately incompatible copy blocks before any live-profile change.
5. Confirm an independent Coordinator source update does not replace `rill.midi`, and a Pi Roam upgrade/rollback does not lose the Coordinator source link or copy. Record the read date and source revision in the reference ledger, with no lockfile.
6. Keep all existing Midi Rill profile, Skills/MCP discovery, backup and rollback checks passing, including no reads of `.pi`, `.config/pi` or Rill CLI data.

### Step 2.2 — Main conversation and worker cooperation

Most of this step is upstream behavior. After 2.1, the work is a thin entry and verification rather than a new orchestration layer:

- Make it natural for the Rill primary conversation to open or refer to a coordinated workspace, and show the coordinator workspace as a clear path from the Midi Rill home/primary flow. If Rill needs a small link or home tile, it can be a separate web plugin or existing web extension point; do not fork Coordinator.
- Verify on the real Web UI with a real configured model and synthetic workspace: dispatch two assignments, keep chatting, answer one worker's question inline, steer or queue guidance to one, stop the other, receive each result once, inspect the real file, resolve the thread, and confirm the coordinator's follow-up is useful rather than a recap.
- Verify recovery: close the browser and reconnect, restart the server with a report pending, and confirm the report arrives once and old effects are not repeated; trigger a lost-hook or killed-worker path and confirm a `missed` report plus no automatic duplicate side effect.
- Do not add queued retry, token budgets, cross-thread dependencies or a new verifier in this step unless a concrete acceptance failure requires them; those are product decisions for later work.

### Step 2.3 — Activity

Use the native Threads, Context, RequestCard and report views as the starting point. Add only the Rill-specific presentation that a real acceptance run shows to be missing, through public Roam web APIs and without a parallel task store:

- show Rill's five statuses only to the extent the underlying facts exist; distinguish a verified complete result from a quiet or manually resolved thread, and show missed/failed work as outcome uncertain rather than complete;
- make a task row open its result, link the deliverable from the workspace Context, and expose stop and guide from a row without forcing a trip through the coordinator chat;
- keep question answering in the native request card and keep unread/waiting indicators consistent with the native list;
- leave stages, cross-task waits, push notifications and structured verification records for a later decision if the native Activity view is enough for the owner.

Each of these steps is separate; 2.1 is complete only after its disposable-profile lifecycle tests pass, 2.2 only after the real UI scenarios pass, and 2.3 only after the specific missing user behavior is implemented and seen in the browser. None is marked complete in this study.

## Open questions to settle during implementation

- The exact native plugin-source install/update API on a running Roam 1.12.0 server, and whether plugin switches are stored per profile rather than in `pi.json`; only static code and tests were read.
- Whether Roam's plugin update flow can be invoked through an allowlisted Rill command while preserving one source copy and no arbitrary source input.
- How Coordinator's `CoordinatorStore` version migration behaves if a plugin update is rolled back without restoring the matching profile snapshot.
- Full runtime restart while a worker run is in flight, and sweep timing against a late `onRunEnd`, both derived from code but not exercised in this study.
- Whether Projects worktrees under the child HOME point inside the Rill data directory, and whether Projects' project tools are enabled for Coordinator-created sessions.
- Whether Rill wants an enforced per-thread worktree and command approval policy; if so, it is a separate permission design, not part of Coordinator installation.
- Whether an upstream change should expose Thread summary/read data for a standalone Activity plugin, or whether the small Rill view can stay entirely on public session, request and selection APIs.
