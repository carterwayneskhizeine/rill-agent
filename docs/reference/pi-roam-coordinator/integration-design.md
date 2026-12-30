# Midi Rill integration and the next development plan

This page records the integration recommendation for Midi Rill at `rill-agent` commit `b67370d25725dce76c585180d86fcb83f6812efe`, with Coordinator 0.2.0 and Pi Roam 1.12.0 on 2026-12-30. It answers whether Coordinator can be installed directly, what Rill must change, how it updates independently, and which parts of the roadmap are real work rather than a reimplementation of upstream. Step 2.1 implements the Option A lifecycle described here; Step 2.2 adds the public-Web-API entry and verifies real worker cooperation; Step 2.3 adds the small public-API Activity view and records the main-chat designation research below. [architecture](../../architecture.md#managed-roam-plugins), [CLI](../../cli.md#coordinator-plugin) and [evaluation](../../evaluation.md#midi-rill-coordinator-plugin) own the current design, commands and acceptance results.

## Current Midi Rill installation and its constraints

Midi Rill uses the official npm package in `~/.local/share/rill-midi/`, a patched copy in `~/.local/share/rill-midi-patched/`, and one isolated Roam profile at `~/.rill/roam/`. The Rill plugin `rill.midi` is copied as ordinary files into `~/.rill/roam/plugins/rill-midi/` by `deployMidi` in `packages/cli/src/midi-plugin.ts`, with a `.rill-plugin` marker so Rill refuses to replace an unmanaged directory. The profile's `pi.json` is fixed to `{ host: "127.0.0.1", plugins: { off: ["pi.shell-env", "pi.ssh", "pi.radius"] } }`, checked by `checkConfig` in `packages/cli/src/midi-profile.ts`.

Roam's native plugin installation has three touch points with the Midi Rill lifecycle, now handled by the Step 2.1 changes:

1. **Roam stores plugin sources as links.** The native plugin source manager under `apps/roam/src/plugin-sources/` keeps fetched or installed plugin content in `plugin-copies/<copy>/package` and links each source entry under `plugin-sources/`. That is how `pi-roam plugin install` offers Git and npm sources while keeping one swap point per plugin.
2. **Rill accepts only managed plugin source links.** `checkTree` in `midi-profile.ts` still refuses every link in the Roam tree except direct-child registered source links whose resolved target is the matching copy inside the profile's own plugin-copies directory; hard links, escapes, dangling or nested links, path replacement and `.pi` entries stay refused. `midi-managed.ts` validates the private registry, native copy markers, package identity and complete copy tree. Backup and restore in `midi-backup.ts` preserve those links relative to the backup profile and recreate them toward the restored profile's own copy.
3. **The Rill plugin command handles the allowlisted Coordinator without changing `rill.midi`.** `rill midi plugin install`, `on`, `off`, `list` and `update` keep the no-name `rill.midi` behavior and add `coordinator` through Roam's native plugin source commands. Only the reviewed catalog entry is accepted; arbitrary URLs, local folders, package names and other plugins are refused.

The upgrade path checks every installed managed plugin: `midi-compat.ts` checks its identity, required built-ins, license, dependencies, peer range, native `plugin check` and TypeScript against the candidate, and the isolated rehearsal installs and loads each enabled managed plugin alongside `rill.midi`. `startAndVerifyService` requires each enabled managed plugin to be loaded and no plugin to have failed. Backup includes the managed registry, source links, copies and profile SQLite snapshots, and restore validates and recreates the links toward the restored copy.

Installing a plugin outside the supported path still fails Midi Rill's profile validation; the supported path is intentionally limited to the reviewed Coordinator source.

## Can the original Coordinator be installed directly?

**Statically, yes, with no adapter plugin and no additional downstream patch.** The installed `@earendil-works/pi-roam` 1.12.0 exports every subpath the source imports. A temporary copy of the repository, linked to the installed package's declarations and built dependencies, type-checked with `tsc --noEmit` and TypeScript 7.1.1-rc. An offline `pi-roam plugin check` on the same copy reported only manifest metadata complaints from the temporary package file. Coordinator declares `peerDependencies` `@earendil-works/pi-roam: ^1.12.0`, requires only `pi.harness`, `pi.sessions`, `pi.coding` and `pi.transcript`, and has no runtime npm dependencies. The Rill 1.12.0 patch modifies discovery, MCP file sources, folder reads and the Durable process environment; it leaves the session, harness, selection, store, role and web contracts that Coordinator uses unchanged.

**Operationally, yes within the supported Midi Rill lifecycle.** Step 2.1 installs the reviewed Coordinator source through Roam's native plugin mechanism, validates the managed source link and copy, checks compatibility before changes, backs up and restores the matching profile snapshot, and loads both plugins in the isolated rehearsal and on service start. A Rill-specific Coordinator plugin or a fork is not needed for the runtime behavior itself: Coordinator is already a Roam plugin, and patching its server or worker would create a maintained fork and break independent upstream updates. The Rill-specific work belongs to the Midi lifecycle, a small Web entry and the public-API Activity view, not inside Coordinator. The [Step 2.1 evaluation](../../evaluation.md#midi-rill-coordinator-plugin) records the verified disposable-profile lifecycle, the [Step 2.2 evaluation](../../evaluation.md#midi-rill-coordinator-cooperation) records real worker cooperation, and the [Step 2.3 evaluation](../../evaluation.md#midi-rill-activity) records the Activity states and limits.

### Paths, skills, instructions, MCP and secrets

Coordinator's source contains no reference to `.pi`, `~/.pi`, `~/.config/pi`, `~/.rill`, `HOME` or a database path. It runs inside Roam's server and session workers, so it inherits the environment Rill already controls: child `HOME` at `~/.rill/roam/home`, the private profile data directory, and the discovery policy passed in `PI_ROAM_DISCOVERY` by `buildRoamEnvironment` and `midiPolicy`. That policy limits project instruction files to the working folder, Skills to Rill-approved roots, MCP file sources to disabled, and excludes `.pi` from file lookup. Installing Coordinator does not add a second Skills loader, instruction loader, MCP configuration or secret store. One caveat belongs to optional Projects, not Coordinator: Projects' worktree location is derived from `$HOME/.pi-projects`; under Midi Rill's child `HOME` that may land inside `~/.rill/roam/home`, which is not a project checkout location. That must be verified before installing Projects. Roam's native secret/vault handling also remains in the existing profile; Coordinator does not read credentials.

The isolation boundary is still Roam's, as described in [permissions-and-workspaces.md](permissions-and-workspaces.md): Coordinator workers are ordinary Roam sessions and are not sandboxed like Rill CLI's workspace tools. Rill must not describe Midi workers as inheriting the CLI's four permission modes.

## Integration options

| Aspect | Option A: use Roam's native plugin source, with a narrow Rill guard | Option B: vendor Coordinator like `rill.midi` |
| --- | --- | --- |
| How the files arrive | Roam's plugin source manager installs from the reviewed Git repository into its `plugin-copies` area and creates the native `plugin-sources` link | Rill copies a reviewed plugin directory into `~/.rill/roam/plugins/coordinator` with a marker, as `deployMidi` does now |
| Profile link rule | Rill allows only validated plugin-source links whose target is inside Rill's Roam `plugin-copies`; all other links and hard links stay refused | No links needed; existing profile rule stays as it is |
| Updating Coordinator | Roam's native source update or a Rill wrapper refreshes the source copy; it is independent of Pi Roam and Rill releases | Rill must fetch or ship each new Coordinator version and deploy it; updates tie to Rill CLI change |
| Backup and rollback | Backup must preserve managed source links and the copy content; restore validates and recreates links. Existing profile snapshot fails until changed | Backup works mostly as today, subject to the new plugin directory; restore simpler |
| Pi Roam upgrade check | Extend existing type-check/plugin check to every installed plugin and seed the rehearsal with managed sources; already has most machinery | Similar compatibility machinery needed, but installed plugin is now bundled and always present |
| Duplication and security | Reuses upstream install and update logic; security work is a narrow, auditable exception for paths Rill itself manages | Duplicates plugin fetching and version management; a third-party code copy becomes part of Rill's release artifacts and licensing notices |
| Recommendation | **Recommended.** Reuse the upstream plugin system and add the narrow validation and lifecycle Rill needs | Keep as fallback if native plugin installation cannot be constrained safely or must work fully offline |

Option B is simpler under the current link guard, but it turns an upstream plugin into Rill-managed vendored code and makes "independent upgrade" mean "wait for a Rill release". Option A keeps the plugin upstream-owned and matches the Rill principle of using existing ecosystems instead of copying them. Its central security requirement is that the exception must not become "links are allowed": only a link directly under `plugin-sources/` whose resolved target stays inside the profile's own plugin copy tree and whose entry is created through Rill's allowlisted installation may pass. Every other link, every traversal or hard link, `.pi`, user profile configuration and vault checks keep refusing. A second plugin copy must not open a path to the host filesystem.

## Step 2.1 lifecycle changes

The changes below are implemented in `packages/cli/src/midi-*`, the CLI and the linked documentation; no Coordinator fork and no production-profile operation is part of the supported path.

1. **Profile and backup link rule.** `checkTree`, `copyProfileSnapshot`, `verifyBackup` and `restoreBackup` accept Rill-managed plugin source links only. A source entry is a symbolic link whose resolved destination is inside `data/plugin-copies` (normalizing `..` and refusing any link that escapes), is the only kind of profile link allowed, and does not bypass the `.pi`, hard-link or permission checks anywhere else. Tree checks on vault directories and skill directories stay strict. A backup preserves the link relative to its profile and restore recreates it toward the restored copy; backup works while the Roam server is stopped and never follows a malicious link while copying.
2. **Reviewed plugin command under `rill midi plugin`.** The `install|on|off|list` behavior for `rill.midi` remains compatible, and the allowlisted `coordinator` path installs or switches known reviewed sources through Roam's native plugin installation rather than writing a link by hand. It verifies the source identity, runs the same safe-profile checks, and reports plugin states as JSON or readable text. Coordinator `on`/`off` does not force another plugin's switch, while `rill.midi` remains the product identity. Only the explicitly supported plugin source is accepted; arbitrary third-party URLs are outside the trust boundary.
3. **Every managed plugin in compatibility checks.** `checkManagedPluginCompatibility` checks each installed managed plugin against a candidate Pi Roam package: peer range, `plugin.json` identity and requirements, license and runtime dependencies, `pi-roam plugin check` and TypeScript in the same isolated stage, with the plugin name and incompatibility in any error. It does not require the upstream plugin's own test suite, which may need network or a browser.
4. **Installed plugins in the isolated rehearsal and post-start check.** `runIsolatedRehearsal` copies enabled managed plugin packages into its disposable profile, installs them through the candidate's native plugin command, starts the server and lists plugins; every enabled managed plugin reports `loaded` and no plugin is `failed` or `error`. `startAndVerifyService` checks failure states and names any failed or missing managed plugin. The check that `rill.midi` loads remains.
5. **Pi Roam upgrade independent of Coordinator updates and reversible.** `rill midi upgrade` replaces the official and patched Pi Roam copies and does not overwrite `plugin-copies` or `plugin-sources` except through a validated snapshot. `--check` runs safely while Coordinator is installed and never touches the live profile. A Coordinator update uses the plugin source path and is not a Pi Roam upgrade; it repeats the plugin compatibility check before switching. Backup before a Pi Roam upgrade includes the managed plugin copies and source links; rollback restores the previous Pi Roam and plugin snapshot. The plugin update transaction restores the matching profile snapshot, which contains the plugin's stored tables with the previous code; a version migration is accepted only with that paired snapshot restore, never by swapping code alone or adding a second store.
6. **Supported path and limits in documentation.** The [Pi Roam upgrade guide](../pi-roam/upgrade-and-maintenance.md), [plugin notes](../pi-roam/plugins-and-skills.md) and [CLI guide](../../cli.md#coordinator-plugin) describe the commands, accepted source, backup restoration, failed-check behavior and the warning that arbitrary plugins outside the supported path still fail Rill's tree check. The [architecture data-directory rule](../../architecture.md#rill-data-directory) and no-mixing rule stay: Coordinator data stays in Roam's profile database, never in Rill CLI's SQLite database.

The Rill `rill.midi` plugin adds the main-chat and sidebar Coordinator entries and the public-API Activity view: it reads Roam's public app registry, coordinated workspace rows, session summaries, requests, session controls and report entries, without importing Coordinator or owning any workspace, thread or report state. Activity remains independent of the lifecycle work and never reads Coordinator's private store.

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

### Step 2.1 — Install and maintain Coordinator (complete)

The lifecycle is implemented and verified on a disposable HOME in the [evaluation](../../evaluation.md#midi-rill-coordinator-plugin). It covers the reviewed native install, both plugins loading, the Coordinator Web workspace and session entry, independent toggle, restart persistence, backup and restore, `upgrade --check` with managed-plugin compatibility and rehearsal, rejection of an incompatible candidate before switching, same-version real reinstall, synthetic newer-version and incompatibility checks, malicious-link regressions and file-access tracing. Production Midi Rill was not installed, restarted or restored. Real cross-version Coordinator data migration remains unverified; worker cooperation is verified in Step 2.2 below.

### Step 2.2 — Main conversation and worker cooperation (complete)

Most of this step is upstream behavior. Step 2.2 added the thin public-Web-API entry and verified the flow on the disposable Midi Rill Web UI and model:

- The `rill.midi` sidebar shows **Coordinator** while Coordinator's app is registered, and the starred main chat shows a **Coordinator** button; both open the native Coordinator screen. Main chat and the Coordinator's own session remain separate; reports enter only the Coordinator conversation. See [architecture](../../architecture.md#coordinator-from-the-midi-rill-conversation) and [CLI](../../cli.md#coordinator-plugin).
- Real acceptance in the [cooperation evaluation](../../evaluation.md#midi-rill-coordinator-cooperation) covered two concurrent workers with distinct sessions and model requests, an unrelated Coordinator message while they ran, an inline worker question, `tell` follow-up in the same session, stopping one worker, independent file checks, report delivery and wake-up, native resolve/reopen and thread entry, browser reconnect, a pending report across server restart, request-ID deduplication and a `missed` report from a lost hook. No queued retry, token budget, cross-thread dependency or verifier was added.
- Upstream issue 3 (`no_model`) is avoided by setting the parent workspace's Session defaults model before creating Coordinator. A failed first `start` already left a thread behind, so the documented recovery inspects that thread before retrying. Upstream pull request 1 (settled permission cards versus questions) is open and not merged and was not applied; the acceptance used an ordinary question card without an approvals plugin.
- Limits: a real killed worker process, a server restart while a worker is in flight, and tool-permission cards remain unverified; request-ID replay was exercised by reinserting a delivered pending row rather than killing between send and delete.

### Step 2.3 — Activity (complete)

The [Activity view](../../architecture.md#activity-view-for-coordinated-work) is implemented as a small public-API `rill.midi` app. It lists coordinated workspaces and thread rows with waiting, in-progress, stopped, failed with uncertain outcome, missed with uncertain outcome, pending or unavailable report, reported-not-verified complete and idle labels; reuses Roam's native `RequestCard`; links the worker session, report text and reported Roam deliverables; and exposes row-level Guide and Stop through public session actions. Coordinator remains authoritative for the goal, Context, resolved history and report delivery, and no separate task store, scheduler, notification queue, verification record or Coordinator fork was added.

The [Activity evaluation](../../evaluation.md#midi-rill-activity) records the real Web UI states, independent file checks, pending report across an archived session and server restart, deliverable navigation, reload without extra model calls, narrow layout and the native resolved history remaining intact. Limits: Coordinator's public API does not expose the goal, resolved flag or pending report queue; no verification fact exists, so Rill never labels a result verified; external files remain report text; and an inactive worker session and a missed report leave effects that require reading the thread and files.

#### Main chat designation research

Designating a native Coordinator session as Midi Rill's long-term main chat is technically possible through public interfaces without changing Coordinator or adding a session store. The composer of any Roam session, including the Coordinator session, includes `rill.midi`'s public `composerPart` star; clicking **Set as main chat** writes the `rill.midi` `primary` Session preference through the public Preferences API. The sidebar **Main chat** link and composer **Coordinator** button then resolve that Coordinator session as the selected session, and Coordinator's session is an ordinary Roam session with its own prompt, tools and report input. This was investigated during Step 2.3 and is recorded as a later design suggestion; no session architecture was changed.

Two lifecycle questions need an owner decision before offering this as a product flow. A Coordinator session belongs to one coordinated workspace and can be archived, restored, removed or left pointing at an obsolete workspace; a single `primary` preference has no built-in reassignment or recovery when that happens, and the main chat would point at an unavailable session while ordinary chat and Activity use others. Also, the coordinator prompt is specialized for dispatching and reporting on threads rather than general long-term assistance, while the current design keeps main chat separate so worker reports enter only the Coordinator session. A later design can choose to rely on the native star with documented recovery, add an explicit flow that selects a known Coordinator session and handles archive, reinstall or replacement, or keep the main chat separate and link it to Activity. The preference mechanism itself needs no new session infrastructure; the product behavior and lifecycle policy remain open.

## Open questions to settle during implementation

- The native plugin-source commands on a running Roam 1.12.0 server are now verified: install, remove, sources, list, on/off and the switch table; a pinned source update is a no-op, so Rill performs remove plus install for reinstall or version switch.
- The allowlisted Rill plugin commands are verified to preserve the source/copy validation and reject arbitrary sources; the same-version real reinstall and synthetic version/incompatibility paths were exercised, while no real newer Coordinator release exists for cross-version migration.
- Coordinator's stored tables live in the matched profile SQLite snapshot; restoring that snapshot restores the previous plugin data with its code. A real Coordinator schema migration between different released versions remains unverified.
- The Step 2.2 acceptance observed a pending report across server restart and a `missed` report from a lost run-end hook without repeating the file side effect. A full server restart while a worker run is in flight and a real killed worker process remain unexercised.
- Whether Projects worktrees under the child HOME point inside the Rill data directory, and whether Projects' project tools are enabled for Coordinator-created sessions.
- Whether Rill wants an enforced per-thread worktree and command approval policy; if so, it is a separate permission design, not part of Coordinator installation. Whether the upstream permission-card fix (pull request 1) is merged into a reviewed Coordinator version is also open.
- Whether an upstream change should expose the workspace goal, resolved flag and pending report queue for a standalone Activity view, or whether the current split between Activity and Coordinator's native goal, Context and resolved history is sufficient.
- How a verification fact could be recorded without requiring every worker to fill in a form, so that Rill can distinguish an independently verified completion from a worker's report. Coordinator currently has no stored verification result, and Activity therefore never claims verification.
- Whether to designate a Coordinator session as the long-term main chat as a supported flow, and how that flow would handle workspace archive, restore, removal or reinstatement; the public preference makes the selection possible today, but the context above requires a product decision.
