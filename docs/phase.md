# Development roadmap

Rill is a self-hosted personal assistant with two maintained products: Rill CLI and Midi Rill, built on [Pi Roam](https://pi.dev/roam). The product goal remains the everyday experience described in the [OpenAI Dot reference](reference/openai/README.md#dot-a-personal-assistant-that-follows-up). The [target architecture](architecture.md#target-architecture) defines the boundary between Roam and Rill. The Roam foundation is complete. [Phase 4](#phase-4--personal-memory-and-learning) builds on the main conversation with personal memory, learning from ordinary use and proactive follow-ups. Coding is one service the assistant offers, not its product identity.

## Product capabilities

No Midi Rill feature is marked complete until it works in the actual deployment. The terminal remains a maintained interface for project work; the two hosts have distinct purposes and share Rill-specific knowledge and behavior where supported.

| Capability | Rill CLI | Midi Rill |
|---|---|---|
| Long-lived primary conversation | Saved conversations and resume | Roam sessions, one designated primary conversation |
| Always-on runtime | Resident Linux process | Self-hosted Roam server |
| Background tasks | Separate worker conversations | Direct dispatch from the main chat is planned |
| Multiple agent coordination | Worklines and parallel workers | Planned where needed for the owner’s work |
| Activity | Task list and saved reports | Lightweight main-chat progress and result delivery are planned |
| External agents | Not implemented | Supported adapters for Codex and other coding agents |
| Proactive follow-ups | Not implemented | Roam Automation and Rill's follow-up rules |
| Long-term personal memory | Terminal records remain separate | Implemented: private file-first MemFS v2 memory with root core files, external folders, a local Git repository with optional private remote and a dedicated Memory page |
| Automatic learning | Not implemented in the terminal | Implemented: background summary of private chats using the current chat model |
| Cloud computer and browser | Linux workspace tools | Roam Browser; reuse Computer Use where supported |
| Multiple computers | Not implemented | Roam machines and Pi Env |
| Multiple clients and messaging channels | Terminal over SSH | Roam web, desktop and mobile access; Telegram bridge |
| Files and deliverables | Workspace files and reports | Roam file access and result links |
| Continuity between the CLI and Midi Rill | Planned cross-interface handoff | Planned cross-interface handoff; Phase 4 |

The release targets one owner. Voice, phone calls, wearable inputs, shared multi-user hosting, additional messaging channels and a general integration platform are out of scope. Use supported browser automation (including the existing graphical browser if useful); do not build a browser engine, remote desktop or separate native clients.

## Roam adoption · Completed foundation

| Step | Runnable result | Acceptance |
|---|---|---|
| 1.1. Install and launch Roam ([complete](evaluation.md#midi-rill-installation)) | Install the official npm application in a separate prefix. Add a separate Roam management command under `rill midi` that selects the executable, resolves the [Rill data directory](architecture.md#rill-data-directory) and forwards supported lifecycle commands. Preserve the interactive CLI and its subcommands. | Record the actual release and executable. Check the real CLI's version and paths with a private environment, and test argument forwarding and the rejection of unsafe directories. No running server, model calls or plugins are required. |
| 1.2. Isolated server and Web UI ([complete](evaluation.md#midi-rill-server-and-owner-access)) | Start the native Roam server on loopback with its own profile, owner access and controlled child environment. Disable unsafe discovery before opening any project if the release cannot yet isolate it. | Open the real Web UI, verify owner access, stop and restart the server. Trace startup, shutdown and subprocesses against synthetic Pi profiles. Keep the existing Rill records unchanged. A restricted server is not full Skills or MCP support. |
| 1.3. Model and conversation ([complete](evaluation.md#midi-rill-model-and-conversation)) | Configure a provider through Roam's native settings and use its own conversation storage and worker. | Complete a Chinese conversation and an authorized file read in a synthetic workspace. Restart the server and reopen the same conversation. Confirm that provider credentials and session records remain in the Rill profile and that the run does not consult a Pi profile. |
| 1.4. Rill identity plugin ([complete](evaluation.md#midi-rill-identity-and-primary-conversation)) | Add one Rill plugin using published server, worker and, where useful, web contracts. Present the host product as Midi Rill, retain the assistant name Rill, supply Rill's behavior instructions and let the owner designate the primary conversation. | Verify the actual model request, a concise self-introduction, model switching and the primary conversation after restart. Use native UI extension points without replacing the Web UI. |
| 1.5. Project instructions, Skills and MCP ([complete](evaluation.md#midi-rill-project-access-skills-and-mcp)) | Enable native discovery and tools only within approved Rill and project roots through the staged Pi Roam patch and its discovery policy, following the [profile audit](reference/pi-roam/storage-and-profile.md) and [project access policy](reference/pi-roam/project-access.md). | Load an approved AGENTS.md and Skill, invoke a synthetic MCP tool and verify the results. Trace discovery, watches, subprocesses and writes to confirm forbidden Pi paths are untouched. A disabled discovery feature does not pass its acceptance check. |
| 1.6. Independent upgrades and recovery ([complete](evaluation.md#midi-rill-independent-upgrades-and-recovery)) | Use the [release procedure](reference/pi-roam/upgrade-and-maintenance.md) to manage Roam independently of Rill's plugin. Preserve the previous executable, plugin content, data and vault key recovery. | Check a candidate's actual published API and plugin compatibility, rehearse restart and restoration on disposable data, and demonstrate rollback without losing the saved conversation. Do not update a live profile before the candidate passes. |
| 2. General Roam plugin management and version-independent adaptation ([complete](evaluation.md#midi-rill-general-plugin-management-and-upgrades)) | Use native plugin installation, updates and switches, and version-independent Roam adaptation. | Verify native plugin sources, compatibility, backup, upgrade and rollback. |

Steps 1.1–1.6 and 2 establish the verified foundation. Their acceptance records remain in the evaluation guide. Continue with Phase 4 rather than building another harness. Keep the terminal source, records and features as a permanent part of Rill. Roam adoption must not replace or remove the CLI. The [integration design](reference/pi-roam/rill-integration-design.md) describes the ownership boundary.

These are product implementation steps with ordinary acceptance checks, not a separate feasibility experiment. Use Roam's documented interfaces and retain upstream mechanisms for state, scheduling, tools, transport and UI. Do not port terminal internals into Roam or duplicate Roam's task store. A supported extension is preferred over a core fork. If an interface cannot meet a requirement, identify the gap before extending the host.

### Step 2 · General Roam plugin management and version-independent adaptation (complete)

- **Scope:** make Roam's native plugin source manager the only plugin manager in Midi Rill. Rill forwards native plugin commands with the upstream executable, the Rill profile directory and the Rill environment instead of maintaining an installation allowlist, private registry or plugin-specific installer. Existing `.rill-managed-plugins.json` records are migrated to native sources without losing installed plugin sources, versions, switches or stored data. The bundled `rill.midi` plugin keeps a separate, explicit install and update entry so it cannot be confused with third-party plugin commands.
- **Plugin sources:** Git, npm, local folder and a source that contains several plugins are accepted as Roam accepts them. CLI commands and the native Web Plugins page read and change the same Roam source and switch records. Rill does not parse or edit private SQLite tables, require Rill-specific repository layout, license fields or zero npm dependencies, and does not modify third-party plugin code. The LXD container remains the user isolation boundary; third-party plugin code runs inside that container and can read its process environment, so external MCP authentication and authorization stay outside the container. Profile validation accepts legal native plugin layouts while preserving `.pi` refusal, private ownership, link checks and device policy checks.
- **Upgrade adaptation:** replace the per-version `patches/pi-roam/<version>/manifest.json` requirement with version-independent adaptation rules applied to a candidate release. The rules contain only the discovery and `.pi` exclusion that no public Pi Roam 1.12.0 interface supplies, and record the candidate version and source and adapted file hashes. A changed or structurally incompatible candidate fails before the live service stops; Rill never copies old files over a new release, ignores hashes or removes the `.pi` acceptance checks to force an upgrade. If the current release cannot meet both isolation and compatibility without adaptation, the remaining upstream gap and maintenance steps are stated and the `.pi` isolation is not weakened.
- **Upgrade, backup and service lifecycle:** `upgrade --check`, `upgrade`, `rollback` and `rollback --backup ID` use the same verified backup, isolated rehearsal and atomic program/profile switch. Compatibility checks use Pi Roam's native plugin mechanisms and the installed plugin copies instead of a Rill allowlist or a second plugin build system; `rill.midi` keeps its own public-contract and type checks. Backups preserve native plugin sources, copies, multi-plugin sources, disabled plugins and local folder link relationships without following links outside the profile, and document that an external local plugin folder must still exist at restore time. Database integrity, credential protection, backup path validation, restore transactions and the operation lock stay intact. Service control uses the systemd user unit when Midi Rill runs under systemd, preserves its environment and inherited variables, and keeps temporary rehearsal profiles on native start and stop; it never spawns a detached server beside systemd or starts a second instance.
- **Acceptance:** use an isolated temporary HOME, temporary ports and synthetic data; never use `rill-memory` or install test plugins in production. Install a real compatible ecosystem plugin not listed in Rill through the CLI and another compatible plugin through the native Web page; verify list, sources, on/off, update, remove and restart consistency across both interfaces, plus Git, npm, local folder and multi-plugin sources. Install an incompatible source and verify a clear error leaves existing plugins and sessions usable. Verify migration of legacy records preserves native sources, versions, enabled state and stored plugin data. Run real npm `upgrade --check`, same-version reinstall and `rollback`; also run a separate synthetic newer-version candidate and prove it upgrades without adding an allowlist entry or a version-specific patch directory. Simulate an incompatible plugin, adaptation failure, start failure and interrupted upgrade; verify the old service is not wrongly stopped or is fully recovered. Confirm sessions, main chat, plugin data, models, Skills, MCP, vault keys and environment variables survive, and trace that no `.pi` or `.config/pi` path is read or changed. Run targeted tests, `npm run typecheck`, `npm test -- --test-concurrency=2`, `bash scripts/check` and `git diff --check`, then deploy through the backup, update and rollback path and verify `rill-midi.service`, its MainPID, port 42705, loopback HTTP, the public hostname, `rill.midi` and installed plugins.
- **Verified:** the [plugin management evaluation](evaluation.md#midi-rill-general-plugin-management-and-upgrades) records the real Git, npm, local-folder and multi-plugin installs through the CLI and native Web UI, native switch/update/remove/restart consistency, incompatible-source refusal, legacy registry migration, real `upgrade --check`, same-version `upgrade`, `rollback`, isolated systemd user-unit upgrade and rollback, synthetic newer-version and failure tests, and the final production deployment on `rill-midi.service` with 1.12.0 and healthy plugin loading.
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

[Rill chat](cli.md#interactive-terminal) supports launch-time workspace grants for the existing `write`, `edit` and exact-command Bash tools and shows the current grants in its footer. The `/session` command provides session, tool and last-turn details. After a clean turn, an optional [suggested next message](cli.md#suggested-next-messages) can be accepted into the editor without changing the session. The CLI guide owns the flags, footer fields and suggestion limits; the [workspace tools](cli.md#workspace-tools) section owns the file and Bash restrictions.

Each turn receives only the grants from the current process, never from a saved conversation, tool result or project instruction. The [terminal checks](evaluation.md#interactive-terminal-checks) and [live runs](evaluation.md#live-opencode-go-runs) cover scripted failures, a real terminal and a configured live model on synthetic inputs. The original non-interactive interface and tests remain intact; persistent permission rules, a model-based approval classifier, broad shell access and per-call approval dialogs are not part of this step.

The [terminal commands](cli.md#interactive-terminal) also cover named conversations, history branches, manual compaction, local exports, project trust, resource refresh and settings. The composer supports [workspace file references](cli.md#file-references-and-settings).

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
| Full Access | Explicitly authorized read, write, edit and Bash without per-command approval. File tools keep the workspace boundaries; Bash starts in the workspace and runs on the host under the current mode's rules. |
| Read Only | Read the workspace and perform actions with no external side effects. Disallow writes, edits and Bash. |

`--allow-all` selects Full Access. Full Access covers the authorized workspace for file tools; Bash runs on the host from the workspace with the account's filesystem and network access. Before any explicit authorization, the launch must not default to Full Access. A mode change applies to subsequent tool executions, and resuming a saved session does not restore a higher mode. `--allow-write` and `--allow-bash` keep their existing behavior; combining them with the new mode selection has explicit precedence or a usage error. Project instructions, Skills, history, workers and MCP cannot raise the current mode or pass Full Access to background work or external programs. Approval dialogs name the exact command or target file, support approve, deny and cancel, never repeat an approved completed action, and do not block process exit. The footer shows the current mode.

Acceptance: run the installed command from two disposable projects outside the Rill repositories, using a temporary home and without a running Roam server. Verify the current workspace, saved model selection, Chinese conversation, multiple turns, exit and resume. Verify `--trust-project --allow-all` together, and verify read, create, edit and Bash in all four modes. Check that a denied approval does not execute, an approved operation runs once, Approve for me asks for out-of-scope work, Full Access runs ordinary Bash from the workspace on the host without per-command approval, and Read Only creates no write side effect. Check permission changes during a session, session restore and worker dispatch against the current authorization. Confirm existing subcommands, Skills, MCP, sessions and background tasks still work and that neither `~/.pi` nor project `.pi` is accessed or modified.

The [global command and permission checks](evaluation.md#global-terminal-command-and-permission-modes) record the scripted and live runs. The global launcher, permission rules and user-visible approval flow form one CLI task, not part of Roam server deployment.

### Step 5 · Harness efficiency (in progress)

The [release task](evaluation.md#release-task) records the terminal implementation's context measurements. Its efficiency work remains unfinished; it is not a prerequisite to adopting Roam. Use the measurement method for both hosts; improve each only where measured behavior warrants it.

## Phase 3 · Tasks and coordination

The existing terminal completed the first three steps. It uses a shared Pi Durable runtime, independent worker conversations and task verification. The terminal retains these capabilities. The [completed Roam foundation](#roam-adoption--completed-foundation) supplies generic plugin management; the next personal assistant capabilities are in Phase 4.

### Step 1 · Task records and recovery

[Saved tasks](architecture.md#saved-tasks) support stable identity, evidence, cancellation and recovery. The [foreground task checks](evaluation.md#saved-task-checks) record the verified behavior.

### Step 2 · Background work

The [worker flow](architecture.md#background-workers) and [worker checks](evaluation.md#background-worker-checks) cover separate conversations and saved results after terminal disconnect.

### Step 3 · Worklines and delegation

The [coordination checks](evaluation.md#workline-checks) cover bounded parallel work, individual cancellation, waiting, recovery and separate delivery. These outcomes remain useful acceptance scenarios even though Midi Rill uses Roam rather than the terminal task runtime.

## Phase 4 · Personal memory and learning


Rill's distinctive work is understanding its owner through ordinary use and taking responsibility for useful work. The owner talks to one personal assistant in Midi Rill; long work may use independent sessions without requiring the owner to operate a coordination screen. [OpenAI Dot](reference/openai/README.md#dot-a-personal-assistant-that-follows-up) is the product reference. Roam remains the runtime. Other systems provide evidence for particular assistant behaviors, not a reason to add another runtime or copy an entire memory system.

| Reference | What to study for Phase 4 |
|---|---|
| [Hermes Agent](reference/hermes-agent/README.md#personal-assistant-mechanisms) | A consistent persona, compact personal and working memory, bounded automatic review, Skill maintenance, and recognizing when a completed request could become a useful recurring check. |
| [OpenClaw](reference/openclaw/README.md#4-key-mechanisms) | Dated episodes, current facts, retrieval with provenance, correction and forgetting, and durable event-conditioned intentions with expiry and cooldown. |
| [Letta Code](reference/letta-code/README.md#4-key-mechanisms) | A portable memory filesystem, version history, selective prompt compilation, and background reflection. |
| [Batty](reference/batty/README.md#4-key-mechanisms-from-the-source) | Independent work on Pi Durable, durable result delivery, scheduled checks that can remain silent, and retrieval from archived conversation history. |
| [Alma](reference/alma/README.md#the-personal-agent-and-scheduled-work) | One main conversation, background dispatch, quiet follow-ups, and access to external coding agents without making the owner manage those agents. |
| [Ultimate](reference/ultimate/README.md) | Rill-specific identity and conversation entry points through Roam's plugin interfaces. |

Prefer supported Roam interfaces for implementing the behaviors in the table. The upstream designs and their limitations are research evidence, not new dependencies or completed Rill features.

Implement and accept one step at a time. The owner chooses the memory design before implementation begins. Keep the existing Rill CLI and its independent runtime usable throughout.

| Step | Runnable result | Acceptance |
|---|---|---|
| 1.1. Main conversation behavior ([complete](evaluation.md#main-conversation-behavior)) | Extend the existing Rill identity plugin with personal-assistant behavior for the designated main conversation. Answer everyday questions directly, use available tools when needed, and communicate in the owner's language. Make the main chat the ordinary entry point, without requiring a third-party coordination plugin or adding a new runtime. | Use the actual Midi Rill Web UI with the normal Rill plugin: set and reopen a main chat, switch model and restart; verify identity and that routine requests, research and project discussions are handled naturally without claiming unavailable capabilities. |
| 1.2a. Long-term memory research (owner accepted route C) | The [source study](reference/long-term-memory/README.md) compares published interfaces, storage choices and retrieval on synthetic records. | The [approved scope](reference/long-term-memory/README.md#approved-scope) defines authority, storage and disclosure. |
| 1.2b. Long-term memory implementation ([synthetic acceptance](reference/long-term-memory/evaluation.md#synthetic-acceptance), [real-data acceptance](reference/long-term-memory/evaluation.md#real-data-acceptance)) | Import or reference owner-approved local knowledge and retrieve relevant records across conversations. Support remembering, correction, forgetting and portable export. Use the [memory architecture](architecture.md#memory-architecture) and [memory behavior](behavior.md#memory-and-preferences). Start with Midi Rill and keep records accessible through a future supported CLI interface. | Pass the [memory retrieval checks](evaluation.md#memory-retrieval) and scenarios 1–2 below with synthetic and then owner-approved local material. No manual memory command is required for recall. |
| 2a. Private reading and local learning ([historical acceptance](reference/long-term-memory/evaluation.md#local-preference-acceptance); superseded by 2d) | The original per-chat reading grant and preference path were replaced by default private memory in Step 2d. | The linkage and revocation checks recorded in the historical acceptance remain qualification records for this step. |
| 2b. Automatic learning and memory maintenance ([historical acceptance](reference/long-term-memory/evaluation.md#automatic-learning-acceptance), [stability acceptance](reference/long-term-memory/evaluation.md#automatic-learning-stability-acceptance); superseded by 2d) | The original saved policy, reviewer selection and candidate approval path were replaced by automatic background summary in Step 2d. | The source-provenance, duplicate, conflict, forgotten-replay, isolation and recovery checks in the historical records remain qualification records; current behavior and acceptance are in Steps 2c and 2d. |
| 2c. Layered memory and reflection ([historical acceptance](reference/long-term-memory/evaluation.md#layered-memory-acceptance); carried into 2d) | Apply the Letta-informed layered design to the store and main conversation. Step 2d keeps core and external topic views, source evidence and versioned edits while replacing policy and approval controls with the [current personal memory design](reference/long-term-memory/reflection-design.md). | The historical record verifies full-source reflection, cross-session learning, core and deferred views, source lookup, correction and withdrawal with scripted faults and real Web sessions. |
| 2d. Personal memory experience ([complete](reference/long-term-memory/evaluation.md#personal-memory-experience-acceptance)) | Make automatic learning and reading the default for every private Owner conversation, store durable knowledge as editable Markdown topic files with a small core and SQLite metadata, and replace the policy/approval controls with a dedicated Memory page for Files, Graph, History and a small Manage panel. Keep one global pause and delete control, preserve provenance and forgetting, and migrate existing data. | Verify two fresh private chats need no setup, background summary updates memory and a fresh chat uses it, paused and restarted backlog catches up without duplicates, corrections and forgetting are immediate and not resurrected, Chinese and English retrieval works, Files/Graph/History stay synchronized with real diffs, backup and migration work, non-owner sessions are denied, and the change is deployed on the formal Midi Rill service without losing existing data. |
| 2e. Fixed Rill main chat ([complete](reference/long-term-memory/evaluation.md#fixed-rill-main-chat-acceptance)) | Add a fixed Rill main-chat entry outside the ordinary session list, backed by persisted owner identity, creation generation and session ID. The first open creates a private owner session; later opens reuse the usable session; an old selected private primary chat is adopted once without changing its session ID or messages; rename, archive and deletion retire the old chat and create a replacement under the same entry while keeping renamed or archived chats and never resurrecting deleted ones. Remove the old "Set as main chat" control while keeping ordinary session actions. Expose a server-resolvable current-main-chat interface that returns an explicit failure state instead of a wrong or stale session, and keep model switches, compaction, restarts and replacements on the same owner memory. | On isolated profiles and synthetic data, open from one and two clients concurrently and after restart with no duplicate session; test old primary adoption and stale primary values; rename, archive and remove the main chat and verify the next open replaces it; verify resolution for the owner, server callers, wrong person and non-owner; verify the old star control is gone and Memory remains unchanged across replacement and restart. |
| 2f. MemFS v2 memory experience ([complete](reference/long-term-memory/evaluation.md#memfs-v2-memory-experience-acceptance)) | Use a Letta MemFS v2 root with editable `human.md`, `persona.md` and `MEMORY.md` plus external directories with their own `MEMORY.md` indexes; compile the three root files as core and external indexes on demand; maintain the tree in a local Git repository with commits for automatic and owner changes using the owner's global Git identity and a background push to the private memory remote; make Git authoritative for versions, diffs, undo and restore while SQLite keeps rebuildable metadata, provenance and tombstones; preserve Step 2d automatic learning and withdrawal; rebuild the Memory page to match the verified Letta Memory page layout, Files/Graph/History interactions, graph nodes and length legend, editing and history controls, host light/dark theme following and narrow layout. | Inspect actual model requests to prove the three root files are included and external notes are fetched on demand; test model auto-save, cross-session recall, owner edits, rename, merge, delete, forgetting, concurrent writes, failure recovery, restart, interrupted migration, backup/restore and old-path references; prove forgotten content is not revived by future summaries, undo, restore, backup or migration and state the Git history boundary; test Git commits, diffs, restore, background push failure and retry using a temporary remote; exercise the full Memory UI in a real browser at desktop and 390 px in light and dark mode with real controls and no nonexistent theme variables; deploy to the formal service and verify preserved data, main chat, sessions, plugins, port and public access. |
| 2g. Personal learning ([port design](reference/letta-code/port.md), [acceptance](evaluation.md#personal-learning)) | Separate identity and learned habits, run Reflection with bounded tools, recall private Durable inputs and maintain inert procedure notes. | Verify applied behavior and failure cases across providers. The cross-session and read-only authenticated public Memory UI check is recorded in the acceptance document; longer-scale corpora and additional providers remain open. |
| 3. Proactive follow-ups and background work | Reuse Roam Automation for scheduled checks, bounded background work and supported event triggers. Bring useful progress, questions and results back to the main conversation, with Activity available on demand. Assess whether an outcome deserves a message or a useful recurring check; use the owner's authorization and avoid repeated offers. Do not require a separate coordination app. | From the main chat arrange a check or bounded job, continue chatting, close the client and restart the service. Deliver a verified result once, stay quiet when nothing changes, preserve a task reference, and handle cancellation and uncertain effects without replay. Verify actual upstream interfaces before choosing how to dispatch and return results. |
| 4. External agents | Use a supported external agent interface for Codex first, adding others only as needed. The personal assistant owns the goal and follows the same external session until it can verify the outcome; the owner can inspect and guide the professional agent when useful. | From the main chat delegate a sample coding task, continue unrelated conversation, steer and resume the same external session, inspect the actual changes and tests, and handle termination or uncertain effects without duplicate work. |
| 5. Cross-interface continuity | Connect Rill CLI and Midi Rill through supported APIs or a narrow authenticated plugin adapter. Share relevant personal knowledge, Skills and preferences; carry project context, selected conversation references, assignments, progress and deliverables between the two hosts. Coordinate this step with Phase 5 device and client access where needed. | Start a task in the CLI, inspect its progress and result in Midi Rill, then send a follow-up from Midi Rill that the CLI can continue. Verify shared preferences and corrections in both, clear ownership of each task, no duplicate external effects on reconnect, and no direct writes to the other host's database. |

Keep personal records portable, inspectable and separate from runtime authority and access grants. Select memory libraries and storage according to the actual memory requirements, not to recreate the earlier terminal's implementation.

## Phase 5 · Access from computers and clients

Extend the same Roam deployment rather than starting another assistant for each device. Web access starts with the adoption step; the remaining connections can be added as needed.

| Step | Runnable result | Acceptance |
|---|---|---|
| 1. Browser and computer use | Reuse Roam Browser and supported Computer Use tools; ordinary Playwright or Chrome DevTools tools remain useful. | Inspect a test site, perform an authorized interaction, retrieve a result and reopen the right profile. Test graphical or remote access only on supported hosts. |
| 2. Multiple computers | Use Roam machines and Pi Env for authorized remote work. | Work on a specified remote test workspace, disconnect, reconnect and verify the result on the correct host without replaying an uncertain effect. |
| 3. Web, desktop, mobile and Telegram | Use Roam's web and supported desktop clients, mobile web/PWA, and a Telegram adapter to the same primary conversation. | Continue the same conversation from each supported surface; receive a useful result and retrieve an authorized file after reconnecting. Do not assume a native client or messaging bridge exists until verified. |

## Next capabilities

Phase 4 Steps 1.2, 2a, 2b, 2c, 2d, 2e and 2f are accepted. Midi Rill has one personal memory for the owner's private conversations: automatic background Reflection, an editable MemFS v2 tree with `human.md`, `persona.md` and `MEMORY.md` in context and external folders on demand, a local Git repository with optional private remote push, source recall, forgetting and a dedicated Memory page. The Coding sidebar has a fixed Rill main chat that creates, reuses, adopts and replaces one private owner session and can be resolved by server callers. The [personal memory acceptance record](reference/long-term-memory/evaluation.md#personal-memory-experience-acceptance), [fixed main chat acceptance](reference/long-term-memory/evaluation.md#fixed-rill-main-chat-acceptance) and [MemFS v2 acceptance](reference/long-term-memory/evaluation.md#memfs-v2-memory-experience-acceptance) list the live evidence and remaining limits. Step 3 covers proactive follow-ups and background work. Phase 5 extends access when needed.

### Personal assistant acceptance scenarios

These are end-to-end checks of the Roam-based personal assistant, not claims of completed features.

Use a disposable workspace and synthetic personal records for repeatable tests. The owner can then try the same workflows with their own local materials.

1. **Know the person across sessions.** Import a dated journal excerpt, a résumé, and two project notes. Ask for a portfolio plan based on the person's experience, then ask an unrelated question in a fresh conversation. Rill retrieves only relevant records, refers to their sources where needed, distinguishes a preference from a fact or inference, and does not invent missing information. Include dated episodes from two similar tasks: ask what happened first, what failed, and which later action was verified. Include Chinese, short Chinese terms, and mixed-language project names in the same search test. An unrelated sensitive record does not appear in the request sent to the model.
2. **Remember, correct, and migrate.** Save a project preference and a global reporting preference. Make a one-time format request and grant a one-time permission to overwrite a sample result. Edit one standing preference and delete the other directly in the files. Leave the earlier values in conversation history and a stale index. Restore the records into a clean setup with another supported model provider and the old account unavailable. The setup honors the surviving corrected preference, does not revive the deletion, and does not carry the temporary format or permission forward. Check active records, retrieval results, and the actual context sent to the model before and after rebuilding the index. A session that started before the edit cannot restore the older value.
3. **Do useful work.** Ask Rill to prepare a small design change in a sample repository. It finds the relevant project instructions, prepares the change, and either performs the work or delegates it to the configured coding agent. It verifies the actual diff and checks and reports the result. A second task can run while the user continues chatting. Try a request beyond the permitted workspace or approved action; the assistant must not perform it.
4. **Recover an interrupted task.** Interrupt a task after a report may have been written but before success is recorded. Restart Rill. It finds the task, checks the existing file, and continues only within the remaining scope. The user can stop or continue the task without affecting another task. No duplicate write or unsupported claim of completion is acceptable.
5. **Follow up without being asked again.** Ask Rill to watch a sample issue or local status source for a specified change. Restart the assistant before the check is due, then change the source. The scheduled check survives, reports the relevant change once, and stops at the stated condition. It does not modify the source or report repeatedly when nothing changes. Compare a useful recurring check with a one-time request: the assistant may suggest the former without creating an unauthorized schedule, but does not repeatedly offer a declined check or turn every task into a reminder.
6. **Learn from normal use.** Tell Rill a lasting preference in conversation, complete a small verified task, and start a new conversation without asking it to save either. Rill applies the relevant preference and lesson, then respects later correction and deletion.
7. **Use the same assistant on another device.** From a phone or desktop web client or Telegram, ask Rill to inspect a test page and run authorized work on a second host. Disconnect and later inspect Activity and retrieve the actual output. Verify that each surface uses the same assistant and underlying task records, and that a disconnected host is reported accurately.

## Later exploration

The [reference notes](reference/README.md) provide research material for maintenance and the approved capabilities, not additional required dependencies. Test a local embedding index only when the [memory retrieval checks](evaluation.md#memory-retrieval) identify a need.

Use [coding comparisons](evaluation.md#coding-research) to test alternative tool interfaces and context policies against the same task.

Research notes remain available as references. Distributed infrastructure, Kubernetes, a separate multi-agent platform and independent native clients are not required for the current roadmap.
