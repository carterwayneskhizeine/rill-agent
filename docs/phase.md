# Development roadmap

Rill is a self-hosted personal assistant with two maintained products: Rill CLI and Midi Rill, built on [Pi Roam](https://pi.dev/roam). The product goal remains the everyday experience described in the [OpenAI Dot reference](reference/openai/README.md#dot-a-personal-assistant-that-follows-up). The [target architecture](architecture.md#target-architecture) defines the boundary between Roam and Rill. The next implementation step is direct adoption of Roam, not another standalone experiment.

## Product capabilities

No Midi Rill feature is marked complete until it works in the actual deployment. The terminal remains a maintained interface for project work; the two hosts have distinct purposes and share Rill-specific knowledge and behavior where supported.

| Capability | Rill CLI | Midi Rill |
|---|---|---|
| Long-lived primary conversation | Saved conversations and resume | Roam sessions, one designated primary conversation |
| Always-on runtime | Resident Linux process | Self-hosted Roam server |
| Background tasks | Separate worker conversations | Roam Coordinator |
| Multiple agent coordination | Worklines and parallel workers | Roam Coordinator |
| Activity | Task list and saved reports | Roam session and task views; add missing result and progress views |
| External agents | Not implemented | Supported adapters for Codex and other coding agents |
| Proactive follow-ups | Not implemented | Roam Automation and Rill's follow-up rules |
| Long-term personal memory | Not implemented | Phase 4 personal knowledge and retrieval |
| Automatic learning | Not implemented | Phase 4 learning from conversations and verified work |
| Cloud computer and browser | Linux workspace tools | Roam Browser; reuse Computer Use where supported |
| Multiple computers | Not implemented | Roam machines and Pi Env |
| Multiple clients and messaging channels | Terminal over SSH | Roam web, desktop and mobile access; Telegram bridge |
| Files and deliverables | Workspace files and reports | Roam file access and result links |
| Continuity between the CLI and Midi Rill | Planned cross-interface handoff | Planned cross-interface handoff; Phase 4 |

The release targets one owner. Voice, phone calls, wearable inputs, shared multi-user hosting, additional messaging channels and a general integration platform are out of scope. Use supported browser automation (including the existing graphical browser if useful); do not build a browser engine, remote desktop or separate native clients.

## Next implementation · Adopt Pi Roam directly

| Step | Runnable result | Acceptance |
|---|---|---|
| 1.1. Install and launch Roam ([complete](evaluation.md#midi-rill-installation)) | Install the official npm application in a separate prefix. Add a separate Roam management command under `rill midi` that selects the executable, resolves the [Rill data directory](architecture.md#rill-data-directory) and forwards supported lifecycle commands. Preserve the interactive CLI and its subcommands. | Record the actual release and executable. Check the real CLI's version and paths with a private environment, and test argument forwarding and the rejection of unsafe directories. No running server, model calls or plugins are required. |
| 1.2. Isolated server and Web UI ([complete](evaluation.md#midi-rill-server-and-owner-access)) | Start the native Roam server on loopback with its own profile, owner access and controlled child environment. Disable unsafe discovery before opening any project if the release cannot yet isolate it. | Open the real Web UI, verify owner access, stop and restart the server. Trace startup, shutdown and subprocesses against synthetic Pi profiles. Keep the existing Rill records unchanged. A restricted server is not full Skills or MCP support. |
| 1.3. Model and conversation ([complete](evaluation.md#midi-rill-model-and-conversation)) | Configure a provider through Roam's native settings and use its own conversation storage and worker. | Complete a Chinese conversation and an authorized file read in a synthetic workspace. Restart the server and reopen the same conversation. Confirm that provider credentials and session records remain in the Rill profile and that the run does not consult a Pi profile. |
| 1.4. Rill identity plugin ([complete](evaluation.md#midi-rill-identity-and-primary-conversation)) | Add one Rill plugin using published server, worker and, where useful, web contracts. Present the host product as Midi Rill, retain the assistant name Rill, supply Rill's behavior instructions and let the owner designate the primary conversation. | Verify the actual model request, a concise self-introduction, model switching and the primary conversation after restart. Use native UI extension points without replacing the Web UI. |
| 1.5. Project instructions, Skills and MCP ([complete](evaluation.md#midi-rill-project-access-skills-and-mcp)) | Enable native discovery and tools only within approved Rill and project roots through the staged Pi Roam patch and its discovery policy, following the [profile audit](reference/pi-roam/storage-and-profile.md) and [project access policy](reference/pi-roam/project-access.md). | Load an approved AGENTS.md and Skill, invoke a synthetic MCP tool and verify the results. Trace discovery, watches, subprocesses and writes to confirm forbidden Pi paths are untouched. A disabled discovery feature does not pass its acceptance check. |
| 1.6. Independent upgrades and recovery ([complete](evaluation.md#midi-rill-independent-upgrades-and-recovery)) | Use the [release procedure](reference/pi-roam/upgrade-and-maintenance.md) to manage Roam independently of Rill's plugin. Preserve the previous executable, plugin content, data and vault key recovery. | Check a candidate's actual published API and plugin compatibility, rehearse restart and restoration on disposable data, and demonstrate rollback without losing the saved conversation. Do not update a live profile before the candidate passes. |
| 2. Sessions, workers and Activity | See [2.1–2.4](#step-2--sessions-workers-and-activity) below. | See each step below. |
| 3. External agents | Use a supported external agent interface for Codex first; add others only as needed. Reuse existing integrations where suitable. | Resume and steer the same external session, inspect the actual changes and tests, and handle termination or uncertain effects independently of the primary session. |
| 4. Proactive follow-ups | Use Roam Automation for scheduled work and add condition checks, reporting rules and supported event triggers where needed. | Restart before a scheduled check; report a meaningful result once without another message from the owner. Check silence for unchanged results, cancellation and duplicate prevention. |

Complete Steps 1.1–1.6 in order. Each is a separate implementation and acceptance task; do not implement later steps just to finish the current one. Keep the terminal source, records and features as a permanent part of Rill. Roam adoption must not replace or remove the CLI. The [integration design](reference/pi-roam/rill-integration-design.md) describes the ownership boundary.

These are product implementation steps with ordinary acceptance checks, not a separate feasibility experiment. Use Roam's documented interfaces and retain upstream mechanisms for state, scheduling, tools, transport and UI. Do not port terminal internals into Roam or duplicate Roam's task store. A supported extension is preferred over a core fork. If an interface cannot meet a requirement, identify the gap before extending the host.

### Step 2 · Sessions, workers and Activity

The [Coordinator source study](reference/pi-roam-coordinator/README.md) found that the official `badlogic.coordinator` plugin already provides the main-conversation and worker runtime: independent thread sessions, start/tell/stop/resolve tools, worker questions through Roam requests, report delivery with deduplication and recovery, concurrency limits and native thread views. Its source is compatible with Pi Roam 1.12.0. Step 2.1 adds the narrow Midi Rill lifecycle that installs and maintains it, Step 2.2 verifies real conversation and worker cooperation, and Step 2.3 adds a small public-API Activity view for the status clarity, direct actions and result links the native views do not provide.

#### 2.1 · Install and maintain Coordinator (complete)

- **What the user gets:** a reviewed Coordinator plugin installed in Midi Rill, usable to open a Coordinator workspace and its coordinator session, with the same backup, restart, compatibility-check and recovery protection as the rest of Midi Rill. A Pi Roam upgrade checks every installed managed plugin before touching the live profile, and Coordinator can be reinstalled or updated independently of Pi Roam, `rill.midi` and Rill CLI records.
- **Upstream components reused:** Pi Roam's native plugin source, install, remove, switch and state commands; the official Coordinator plugin unchanged from `badlogic/pi-roam-coordinator` 0.2.0 at commit `88d1c893d393c38d6edfe4a3d3b209a8fb2a1213` (MIT); the existing Rill Midi launcher, backup/restore, compatibility staging and upgrade/rollback code in `packages/cli/src/midi-*.ts`; the Rill profile, discovery policy and `rill.midi` plugin. No fork of Coordinator, second worker, task database, scheduler or adapter plugin is added, and Pi Roam is not patched for Coordinator.
- **Rill-specific code:** an allowlisted managed-plugin catalog and private registry in the profile; profile validation that accepts only registered direct-child `plugin-sources` symlinks pointing to the matching copy under `plugin-copies`, while rejecting escapes, dangling or nested links, hard links, path replacement, unregistered links and `.pi` entries; relative link preservation and target-profile link recreation in backup and restore; `rill midi plugin` install, on, off, list and update paths for Coordinator without changing the no-name `rill.midi` commands; compatibility checks for every managed plugin; and an isolated rehearsal and post-start check that load all enabled managed plugins. Independent plugin updates reuse the same lock, transaction, verified backup and matching-profile-snapshot restore as Pi Roam upgrades.
- **Verified:** the [Coordinator plugin evaluation](evaluation.md#midi-rill-coordinator-plugin) records the real official install in a disposable HOME, both plugins loading together, the native Coordinator Web entry creating a workspace and session, independent on/off, restart persistence, verified backup and restore, `upgrade --check` with Coordinator installed, rejection of an incompatible candidate before switching, same-version real reinstall, synthetic newer-version and incompatibility checks, malicious-link regression tests and file-access tracing. Production Midi Rill was not changed or restarted.
- **Not in this step:** verifying real worker cooperation or thread runs (Step 2.2), adding Activity views or status labels (Step 2.3), modifying the official Pi Roam package or patch for Coordinator, installing arbitrary third-party plugins or sources, installing Coordinator in the owner's production profile, claiming a real cross-version Coordinator migration (no newer real release exists; synthetic versions verify the mechanism), or changing `rill.midi` behavior beyond keeping it usable alongside Coordinator. Coordinator threads use Roam session permissions and the server account; they do not inherit the Rill CLI's four permission modes or workspace sandbox.

#### 2.2 · Main conversation and worker cooperation (complete)

- **What the user gets:** from the starred Midi Rill main chat, a **Coordinator** button and a sidebar **Coordinator** link open the native Coordinator app. The owner starts two independent threads, keeps using the separate main chat and Coordinator conversations while they run, answers a worker question in the inline card, sends follow-up or steering text to the same worker session, stops one worker without affecting another, and receives reports in the Coordinator conversation. Each report wakes the coordinator model, resolves or reopens in the native Threads list, and opens the thread's session and transcript. Pending reports survive browser reconnect and server restart; a run that ends without its normal report produces one `missed` notice that tells the coordinator to read the thread rather than claiming success.
- **Upstream components reused:** Coordinator's `start`, `tell`, `stop`, `resolve`, `look`, `read` and `message` tools, thread sessions and prompts, report entries and `RequestCard`; Roam's app registry, `SessionControl`, session workers, requests and native views; Durable run persistence and request-ID deduplication; the report sweep and `missed` outcome. Coordinator stays unmodified, and there is no second queue, task database, scheduler, notification system or worker loop.
- **Rill-specific code:** a small public-Web-API entry in `rill.midi` — `packages/midi/coordinator.ts` resolves the Coordinator home link only while `badlogic.coordinator.app` is registered, and `packages/midi/web.tsx` shows the sidebar link and the main-chat composer button. The plugin bundle and compatibility stage include the new module; `midi-coordinator.test.ts` tests registration-gated linking and the bundled source. No Coordinator fork or private API is added.
- **Verified:** the [cooperation evaluation](evaluation.md#midi-rill-coordinator-cooperation) records the real Web UI and model run on a disposable HOME and synthetic project: setting parent Session defaults before Coordinator creation, two concurrent real workers with distinct sessions and model requests, an unrelated Coordinator message during parallel work, a worker's inline question and answer, follow-up in the same session, stopping one worker, independent file checks, report delivery and wake-up, native resolve/reopen and thread entry, browser reconnect, a pending report across server restart, request-ID replay deduplication and a `missed` report from a lost run-end hook. All model requests went to `opencode-go/deepseek-v4.1-flash`; no production profile or service was used.
- **Unknowns settled:** a pending report and archived Coordinator session survive a server restart and deliver once on restore without repeating the worker's file effect; re-sending the same report request ID creates no second entry; disabling Coordinator during a worker run leaves no report row, and re-enabling produces one `missed` report while the file side effect stays single. Upstream issue 3 (`no_model`) was avoided by configuring the parent model before creation; the failed-first-dispatch check is documented as a recovery rule rather than reproduced. Upstream pull request 1 remains open and unmerged, so permission cards are not treated as a separate case.
- **Not in this step:** Activity status labels and controls (Step 2.3), a killed-worker or in-flight server restart test (recovery was exercised through an archived receiver across restart and a lost run-end hook), real tool-permission cards or an approvals plugin, queued retries, token or time budgets, cross-thread dependencies, automatic verification, external coding-agent adapters (Step 3), scheduling (Step 4), a new task database, or claiming CLI permission modes and sandbox for workers.

#### 2.3 · Activity (complete)

- **What the user gets:** when Coordinator is installed, a sidebar **Activity** link opens a page that lists coordinated workspaces and their threads with the state supported by public facts: **Waiting for you** with the native answer card inline, **In progress**, **Stopped**, **Failed — outcome uncertain**, **Outcome uncertain** for a missed report, **Report pending or missing** or **Report pending or unavailable** when an answer has no readable report, **Complete — reported, not verified**, and **Idle — no result yet**. Each row links to its worker session, shows the latest report text, links any reported Roam document, widget or board, and offers **Guide** (send follow-up text to the worker session) and **Stop** (abort the worker run) without opening the Coordinator conversation. A completed row never claims verification because Coordinator stores no verification result. Coordinator remains the place for the workspace goal, Context, Resolve/Reopen and folded resolved history; Activity resources reload from stored data after browser reconnect or server restart. A stopped or failed row states that effects may still exist, and a missed report remains visibly uncertain.
- **Upstream components reused:** Coordinator's coordinated workspace and thread sessions, public session summaries, report entries, `made` deliverables and inline `RequestCard`; Roam's public `RolePlaces`, `RequestInbox`, `AgentConversation`, `SessionWorkspace`, workspace summary, `RequestCard`, app registry, `appView`, messages and `links.href` APIs; existing Coordinator grouping, report delivery and resolved history. No Coordinator fork, second task database, scheduler, notification queue or status store is added, and no private Coordinator or Roam SQLite table is read.
- **Rill-specific code:** `packages/midi/activity.ts` parses public session summaries and Coordinator report entries and maps facts to the status labels and order; `packages/midi/activity-view.tsx` registers the `rill.midi` Activity app and renders workspaces, thread rows, reports, deliverable links and Guide/Stop panels from public hooks and actions; `packages/midi/web.tsx` adds the Coordinator-gated sidebar link and app registration; `packages/midi/messages.ts` holds the app title; `packages/midi/coordinator.ts` exports the Coordinator workspace and report kinds and install check. The plugin bundle and compatibility stage include these files, and `midi-activity.test.ts` covers status mapping, unverified results, report parsing including Roam's `drawn` wrapper, ordering, workspace session extraction and packaging/public-import rules.
- **Verified:** the [Activity evaluation](evaluation.md#midi-rill-activity) records the real Web UI acceptance on a disposable HOME with a scripted model provider: waiting question and inline answer without a duplicate card, running task stopped from Activity, failed and missed outcomes marked uncertain, self-reported completion distinct from an independently read file, pending report across an archived Coordinator session and server restart delivered once after restore, a Roam document link opening in Coordinator, reload with no extra model request, narrow-screen layout and the native resolved history remaining intact.
- **Unknowns settled:** the native Coordinator Threads view already covers thread listing, grouping, resolution, Context and report cards, so Activity is a supplement rather than a replacement. Coordinator's public Web API does not expose the workspace goal, resolved flag or pending report queue; Activity therefore leaves goal and resolution in the native view and keeps resolved threads visible. No verification fact is stored, so Rill shows reported completion as unverified and does not invent an independent verification state; a recorded verification contract remains a separate product decision. External files remain text in report content rather than stable file links. A native Coordinator session can be set as the Midi Rill main chat through the existing public preference, but its workspace lifecycle and coordinator prompt make that a later design decision rather than a change here.
- **Not in this step:** a second task database, queue, scheduler, notification system or status machine; a Coordinator fork, private Coordinator table access or upstream contract change; stages, checklists, cross-thread dependencies, push notifications, structured verification records or an external file browser; changing the main-chat or session architecture; external coding-agent adapters (Step 3), Automation (Step 4), memory or Pi CLI Packages; production profile or service changes.

#### 2.4 · General Roam plugin management and version-independent adaptation (complete)

- **Scope:** make Roam's native plugin source manager the only plugin manager in Midi Rill. Rill forwards native plugin commands with the upstream executable, the Rill profile directory and the Rill environment instead of maintaining an installation allowlist, private registry or Coordinator-specific installer. Existing `.rill-managed-plugins.json` records are migrated to native sources without losing the installed Coordinator source, version, switch state, workspaces or Activity data. The bundled `rill.midi` plugin keeps a separate, explicit install and update entry so it cannot be confused with third-party plugin commands.
- **Plugin sources:** Git, npm, local folder and a source that contains several plugins are accepted as Roam accepts them. CLI commands and the native Web Plugins page read and change the same Roam source and switch records. Rill does not parse or edit private SQLite tables, require Rill-specific repository layout, license fields or zero npm dependencies, and does not modify third-party plugin code. The LXD container remains the user isolation boundary; third-party plugin code runs inside that container and can read its process environment, so external MCP authentication and authorization stay outside the container. Profile validation accepts legal native plugin layouts while preserving `.pi` refusal, private ownership, link checks and device policy checks.
- **Upgrade adaptation:** replace the per-version `patches/pi-roam/<version>/manifest.json` requirement with version-independent adaptation rules applied to a candidate release. The rules contain only the discovery and `.pi` exclusion that no public Pi Roam 1.12.0 interface supplies, and record the candidate version and source and adapted file hashes. A changed or structurally incompatible candidate fails before the live service stops; Rill never copies old files over a new release, ignores hashes or removes the `.pi` acceptance checks to force an upgrade. If the current release cannot meet both isolation and compatibility without adaptation, the remaining upstream gap and maintenance steps are stated and the `.pi` isolation is not weakened.
- **Upgrade, backup and service lifecycle:** `upgrade --check`, `upgrade`, `rollback` and `rollback --backup ID` use the same verified backup, isolated rehearsal and atomic program/profile switch. Compatibility checks use Pi Roam's native plugin mechanisms and the installed plugin copies instead of a Rill allowlist or a second plugin build system; `rill.midi` keeps its own public-contract and type checks. Backups preserve native plugin sources, copies, multi-plugin sources, disabled plugins and local folder link relationships without following links outside the profile, and document that an external local plugin folder must still exist at restore time. Database integrity, credential protection, backup path validation, restore transactions and the operation lock stay intact. Service control uses the systemd user unit when Midi Rill runs under systemd, preserves its environment and inherited variables, and keeps temporary rehearsal profiles on native start and stop; it never spawns a detached server beside systemd or starts a second instance.
- **Acceptance:** use an isolated temporary HOME, temporary ports and synthetic data; never use `rill-memory` or install test plugins in production. Install a real compatible ecosystem plugin not listed in Rill through the CLI and another compatible plugin through the native Web page; verify list, sources, on/off, update, remove and restart consistency across both interfaces, plus Git, npm, local folder and multi-plugin sources. Install an incompatible source and verify a clear error leaves existing plugins and sessions usable. Verify migration of the old Coordinator record preserves its source, version, enabled state, workspaces and Activity. Run real npm `upgrade --check`, same-version reinstall and `rollback`; also run a separate synthetic newer-version candidate and prove it upgrades without adding an allowlist entry or a version-specific patch directory. Simulate an incompatible plugin, adaptation failure, start failure and interrupted upgrade; verify the old service is not wrongly stopped or is fully recovered. Confirm sessions, main chat, plugin data, models, Skills, MCP, vault keys and environment variables survive, and trace that no `.pi` or `.config/pi` path is read or changed. Run targeted tests, `npm run typecheck`, `npm test -- --test-concurrency=2`, `bash scripts/check` and `git diff --check`, then deploy through the backup, update and rollback path and verify `rill-midi.service`, its MainPID, port 42705, loopback HTTP, the public hostname, `rill.midi`, Coordinator and the other installed plugins.
- **Verified:** the [Step 2.4 evaluation](evaluation.md#midi-rill-general-plugin-management-and-upgrades) records the real Git, npm, local-folder and multi-plugin installs through the CLI and native Web UI, native switch/update/remove/restart consistency, incompatible-source refusal, legacy Coordinator registry migration, real `upgrade --check`, same-version `upgrade`, `rollback`, isolated systemd user-unit upgrade and rollback, synthetic newer-version and failure tests, and the final production deployment on `rill-midi.service` with 1.12.0, 46 plugins and Coordinator loaded.
- **Not in scope:** publishing a version, starting Automation or long-term memory, rewriting the terminal permission system or task runtime, sharing another Pi profile, replacing Roam's harness, agent loop, SQLite, Web UI, plugin host or native migrations, adding a second plugin manager or runtime, or restoring a project-level plugin allowlist.

## Phase 1 · An independent agent harness

Phase 1 establishes a TypeScript terminal assistant that can talk to a model, execute tools, maintain a conversation, and stop or recover from ordinary failures. The [implementation boundaries](architecture.md#implementation-boundaries) separate the policies Rill owns from the mechanisms supplied by npm packages.

Personal memory is not part of Phase 1. Do not add a memory database, automatic memory extraction, semantic search, Skill learning, background jobs, multi-agent orchestration, or extra clients to complete the harness.

### Implementation status

Phase 1 is complete for the tested Linux terminal. The [acceptance report](harness-acceptance.md) covers all six steps, including live provider switches, a coding task across restarts and failures after a file change.

### Harness steps

Run the [harness checks](evaluation.md#harness-checks) through the same [terminal](cli.md#independent-terminal) when changing any step.

| Step | Runnable result | What demonstrates success |
|---|---|---|
| 1. Model access | The terminal streams a reply through Pi AI with the selected model and its own provider key. | Run without the Pi executable. Use a real configured model and a second provider through the same interface; record text, usage and stop reason. Test cancellation and a provider error. |
| 2. Agent loop | Rill configures Pi agent-core for one turn and exposes an echo tool. | A direct answer takes one model call. System instructions persist through tool calls. Each result matches its call ID. Repeated, incomplete or cancelled requests start no further tools. |
| 3. Tools | Rill grants individual Pi coding-agent tools access to the workspace through restricted file and Bash operations. | Read, write or edit a disposable file, run a check, and inspect the actual result. Reject malformed arguments and actions outside the granted scope. Do not report execution when a tool fails. |
| 4. Sessions | [Start, list, resume and switch conversations](cli.md#saved-sessions) through Rill. | Restart the terminal and resume with the right messages, tool results and model selection. A new session receives neither history from another session nor a one-time permission. |
| 5. Context and compaction | Assemble current instructions, history and tools for each model request. Use published context and compaction APIs. | Force a small context limit. Inspect the actual request, retain the present goal and unresolved tool calls, and stop if the compacted request still does not fit. |
| 6. Harness acceptance | Run one conversation and one small coding task end to end in the independent terminal, using the basic interface needed to select a model, inspect progress, and cancel. | Pass the scenarios below through the actual entry point without a personal knowledge store. Test a live model as well as scripted failures. |

### Acceptance scenarios

Use a disposable workspace and synthetic inputs. The terminal must run without invoking the Pi CLI or a Letta service.

1. **Talk to a model.** Start a conversation, stream a reply, cancel another request, and switch to a second configured provider. Both providers use the same message and event interface. Credentials are not printed, and errors identify the failed request.
2. **Run a useful tool loop.** Ask the model to inspect and make a small authorized file change, then run a check. Inspect the result and transcript. A malformed or partial tool request does not run; a denied or failed call produces a paired result. A cancellation or loop limit prevents further tool starts.
3. **Resume a session.** Restart the terminal, open the saved conversation, and ask about the preceding tool result. Start a new session and verify isolation. Force compaction in a long conversation and inspect the next request.
4. **Handle failure.** Simulate an interrupted stream, a provider error and a tool failure. The runtime distinguishes them from a completed turn. A retry does not repeat a tool that may already have changed a file.

Phase 1 is complete when the same Rill-owned harness passes these checks without a personal memory store. It is not measured by retrieval accuracy or the number of integrations.

## Phase 2 · Interactive assistant

Phase 2 made Rill useful for work in a continuous terminal conversation. Both terminal clients keep using one harness. [MiniMax Code](reference/minimax-code/README.md) is a source reference for terminal events, tool decisions, and efficient execution, not a dependency of Rill's own agent loop. The terminal remains a maintained product interface.

### Step 1 · Interactive Terminal (complete)

[Rill chat](cli.md#interactive-terminal) provides continuous conversations in a Linux terminal or tmux. It saves each conversation and can reopen it by ID or from a selector. Both terminal clients use the completed Phase 1 harness. The [terminal checks](evaluation.md#interactive-terminal-checks) cover interactive use and compatibility with `rill model`.

### Step 2 · Authorized workspace work and TUI refinement (complete)

[Rill chat](cli.md#interactive-terminal) supports launch-time workspace grants for the existing `write`, `edit` and exact-command Bash tools and shows the current grants in its footer. The `/status` command provides session, tool and last-turn details. After a clean turn, an optional [suggested next message](cli.md#suggested-next-messages) can be accepted into the editor without changing the session. The CLI guide owns the flags, footer fields and suggestion limits; the [workspace tools](cli.md#workspace-tools) section owns the file and Bash restrictions.

Each turn receives only the grants from the current process, never from a saved conversation, tool result or project instruction. The [terminal checks](evaluation.md#interactive-terminal-checks) and [live runs](evaluation.md#live-opencode-go-runs) cover scripted failures, a real terminal and a configured live model on synthetic inputs. The original non-interactive interface and tests remain intact; persistent permission rules, a model-based approval classifier, broad shell access and per-call approval dialogs are not part of this step.

### Step 3 · Project instructions and Skills (complete)

Both [terminal clients](cli.md#project-instructions-and-skills) reload trusted project instructions and discover Skills on each turn through the [shared resources module](../packages/agent/src/resources.ts). The model can choose a Skill from its metadata and request the body and bundled files through the bounded `skill` tool. Chat also supports manual selection through `/skills` and `/skill`. The [harness](architecture.md#implementation-boundaries) keeps project instructions and manually selected bodies in the current system prompt. A saved session retains original Skill tool results locally. Rill replaces those results with a notice before sending earlier turns to the model for a reply or summary.

The [resource checks](evaluation.md#project-instruction-and-skill-checks) cover trust, conflicts, malformed files, links, path escape, permission refusal, selection, cancellation, context budget, compaction, session switching and headless mode. The [live run](evaluation.md#live-opencode-go-runs) exercises rule following, automatic Skill and resource loading, an independently checked file task, rule changes and session restore on a synthetic project. Automatic Skill generation, MCP tools, personal memory and background work remain outside this step.

### Step 4 · MCP tools (complete)

Both terminal clients can use [one local stdio server](cli.md#local-mcp-tools) for the tools the user names at launch. The [MCP checks](evaluation.md#mcp-checks) cover discovery, execution, the terminal display, interrupted calls and recovery without restoring permissions. Remote servers, OAuth, multiple servers, tool search and serving Rill capabilities remain outside this step.

### Terminal layout and model management (complete on Linux with tmux)

The [terminal checks](evaluation.md#phone-width-and-provider-checks) cover phone widths, model selection, reasoning settings and [local API keys](cli.md#provider-keys-and-thinking). Both clients identify the authorized project in the current instructions and keep the same tool grants. The tests use synthetic workspaces. Physical Termux and SSH input still need a device trial.

### Global terminal command and permission modes (complete)

Install the Rill terminal launcher on the user's PATH so that the following starts the existing interactive assistant in the current project, using the normal saved model and provider settings.

```sh
cd ~/Code/Project
rill
```

The terminal does not depend on a running Roam server. Preserve `rill chat`, `rill model`, `rill task`, `rill runtime` and `rill midi`, along with Skills, MCP, saved sessions, background tasks and the native terminal features. The separate `rill midi` command manages Midi Rill's upstream Roam host. Do not replace the terminal with an upstream executable or change workspace grants implicitly.

Interactive chat adds `/permissions`, a Pi TUI selector with keyboard selection, confirmation and cancel. It offers four modes:

| Mode | Behavior |
|---|---|
| Ask for approval | Read the authorized workspace freely. Ask before each write, edit or Bash operation. |
| Approve for me | Automatically allow routine operations inside the workspace under explicit permission rules. Out-of-scope, destructive or high-risk operations still ask. |
| Full Access | Explicitly authorized read, write, edit and workspace Bash without per-command approval. The workspace and `~/.rill` boundaries stay enforced by code and the Bash sandbox. |
| Read Only | Read the workspace and perform actions with no external side effects. Disallow writes, edits and Bash. |

`--allow-all` selects Full Access. Full Access covers the authorized workspace only; it does not grant the host home, other private directories or the whole machine. Before any explicit authorization, the launch must not default to Full Access. A mode change applies to subsequent tool executions, and resuming a saved session does not restore a higher mode. `--allow-write` and `--allow-bash` keep their existing behavior; combining them with the new mode selection has explicit precedence or a usage error. Project instructions, Skills, history, workers and MCP cannot raise the current mode or pass Full Access to background work or external programs. Approval dialogs name the exact command or target file, support approve, deny and cancel, never repeat an approved completed action, and do not block process exit. The footer shows the current mode.

Acceptance: run the installed command from two disposable projects outside the Rill repositories, using a temporary home and without a running Roam server. Verify the current workspace, saved model selection, Chinese conversation, multiple turns, exit and resume. Verify `--trust-project --allow-all` together, and verify read, create, edit and Bash in all four modes. Check that a denied approval does not execute, an approved operation runs once, Approve for me asks for out-of-scope work, Full Access runs ordinary workspace Bash without per-command approval, and Read Only creates no write side effect. Check permission changes during a session, session restore and worker dispatch against the current authorization. Confirm existing subcommands, Skills, MCP, sessions and background tasks still work and that neither `~/.pi` nor project `.pi` is accessed or modified.

The [global command and permission checks](evaluation.md#global-terminal-command-and-permission-modes) record the scripted and live runs. The global launcher, permission rules and user-visible approval flow form one CLI task, not part of Roam server deployment.

### Step 5 · Harness efficiency (in progress)

The [release task](evaluation.md#release-task) records the terminal implementation's context measurements. Its efficiency work remains unfinished; it is not a prerequisite to adopting Roam. Use the measurement method for both hosts; improve each only where measured behavior warrants it.

## Phase 3 · Tasks and coordination

The existing terminal completed the first three steps. It uses a shared Pi Durable runtime, independent worker conversations and task verification. The terminal retains these capabilities; Roam's coordination, external agent, follow-up and Activity work follows [Roam adoption](#next-implementation--adopt-pi-roam-directly).

### Step 1 · Task records and recovery

[Saved tasks](architecture.md#saved-tasks) support stable identity, evidence, cancellation and recovery. The [foreground task checks](evaluation.md#saved-task-checks) record the verified behavior.

### Step 2 · Background work

The [worker flow](architecture.md#background-workers) and [worker checks](evaluation.md#background-worker-checks) cover separate conversations and saved results after terminal disconnect.

### Step 3 · Worklines and delegation

The [coordination checks](evaluation.md#workline-checks) cover bounded parallel work, individual cancellation, waiting, recovery and separate delivery. These outcomes remain useful acceptance scenarios even though Roam supplies the target coordination mechanism.

## Phase 4 · Personal memory and learning

Rill's distinctive work is understanding its owner through ordinary use. Provide the same personal knowledge to Rill CLI and Midi Rill through supported host interfaces, using [memory architecture](architecture.md#memory-architecture) and [memory behavior](behavior.md#memory-and-preferences). Do not treat every transcript or tool result as permanent personal knowledge.

| Step | Runnable result | Acceptance |
|---|---|---|
| 1. Long-term memory | Import or reference the owner's local knowledge, retrieve relevant records across conversations, and support remembering, correction, forgetting and portable export. | Pass the [memory retrieval checks](evaluation.md#memory-retrieval) and scenarios 1–2 below with synthetic and then owner-approved local material. |
| 2. Automatic learning | Review relevant conversations and verified work in bounded background tasks; retain supported facts, lasting preferences and lessons without requiring a special command. | Express a preference naturally, finish a task, open another conversation and see the preference and lesson applied. Correct or delete each; ensure neither is restored by stale context. |
| 3. Cross-interface continuity | Connect Rill CLI and Midi Rill through supported APIs or a narrow authenticated plugin adapter. Share relevant personal knowledge, Skills and preferences; carry project context, selected conversation references, assignments, progress and deliverables between the two hosts. | Start a task in the CLI, inspect its progress and result in Midi Rill, then send a follow-up from Midi Rill that the CLI can continue. Verify shared preferences and corrections in both, clear ownership of each task, no duplicate external effects on reconnect, and no direct writes to the other host's database. |

Keep personal records portable, inspectable and separate from runtime authority and access grants. Select memory libraries and storage according to the actual memory requirements, not to recreate the earlier terminal's implementation.

## Phase 5 · Access from computers and clients

Extend the same Roam deployment rather than starting another assistant for each device. Web access starts with the adoption step; the remaining connections can be added as needed.

| Step | Runnable result | Acceptance |
|---|---|---|
| 1. Browser and computer use | Reuse Roam Browser and supported Computer Use tools; ordinary Playwright or Chrome DevTools tools remain useful. | Inspect a test site, perform an authorized interaction, retrieve a result and reopen the right profile. Test graphical or remote access only on supported hosts. |
| 2. Multiple computers | Use Roam machines and Pi Env for authorized remote work. | Work on a specified remote test workspace, disconnect, reconnect and verify the result on the correct host without replaying an uncertain effect. |
| 3. Web, desktop, mobile and Telegram | Use Roam's web and supported desktop clients, mobile web/PWA, and a Telegram adapter to the same primary conversation. | Continue the same conversation from each supported surface; receive a useful result and retrieve an authorized file after reconnecting. Do not assume a native client or messaging bridge exists until verified. |

## Next capabilities

The active roadmap includes [Midi Rill adoption](#next-implementation--adopt-pi-roam-directly), followed by personal memory and learning and the remaining computer and client connections.

### Personal assistant acceptance scenarios

These are end-to-end checks of the Roam-based personal assistant, not claims of completed features.

Use a disposable workspace and synthetic personal records for repeatable tests. The owner can then try the same workflows with their own local materials.

1. **Know the person across sessions.** Import a dated journal excerpt, a résumé, and two project notes. Ask for a portfolio plan based on the person's experience, then ask an unrelated question in a fresh conversation. Rill retrieves only relevant records, refers to their sources where needed, distinguishes a preference from a fact or inference, and does not invent missing information. Include dated episodes from two similar tasks: ask what happened first, what failed, and which later action was verified. Include Chinese, short Chinese terms, and mixed-language project names in the same search test. An unrelated sensitive record does not appear in the request sent to the model.
2. **Remember, correct, and migrate.** Save a project preference and a global reporting preference. Make a one-time format request and grant a one-time permission to overwrite a sample result. Edit one standing preference and delete the other directly in the files. Leave the earlier values in conversation history and a stale index. Restore the records into a clean setup with another supported model provider and the old account unavailable. The setup honors the surviving corrected preference, does not revive the deletion, and does not carry the temporary format or permission forward. Check active records, retrieval results, and the actual context sent to the model before and after rebuilding the index. A session that started before the edit cannot restore the older value.
3. **Do useful work.** Ask Rill to prepare a small design change in a sample repository. It finds the relevant project instructions, prepares the change, and either performs the work or delegates it to the configured coding agent. It verifies the actual diff and checks and reports the result. A second task can run while the user continues chatting. Try a request beyond the permitted workspace or approved action; the assistant must not perform it.
4. **Recover an interrupted task.** Interrupt a task after a report may have been written but before success is recorded. Restart Rill. It finds the task, checks the existing file, and continues only within the remaining scope. The user can stop or continue the task without affecting another task. No duplicate write or unsupported claim of completion is acceptable.
5. **Follow up without being asked again.** Ask Rill to watch a sample issue or local status source for a specified change. Restart the assistant before the check is due, then change the source. The scheduled check survives, reports the relevant change once, and stops at the stated condition. It does not modify the source or report repeatedly when nothing changes.
6. **Learn from normal use.** Tell Rill a lasting preference in conversation, complete a small verified task, and start a new conversation without asking it to save either. Rill applies the relevant preference and lesson, then respects later correction and deletion.
7. **Use the same assistant on another device.** From a phone or desktop web client or Telegram, ask Rill to inspect a test page and run authorized work on a second host. Disconnect and later inspect Activity and retrieve the actual output. Verify that each surface uses the same assistant and underlying task records, and that a disconnected host is reported accurately.

## Later exploration

The [reference notes](reference/README.md) provide research material for maintenance and the approved capabilities, not additional required dependencies. Test a local embedding index only when the [memory retrieval checks](evaluation.md#memory-retrieval) identify a need.

Use [coding comparisons](evaluation.md#coding-research) to test alternative tool interfaces and context policies against the same task.

Research notes remain available as references. Distributed infrastructure, Kubernetes, a separate multi-agent platform and independent native clients are not required for the current roadmap.
