# Architecture

Rill is a personal assistant for one owner with two maintained products: Rill CLI, a customized Pi-based terminal, and Midi Rill, a self-hosted application based on Pi Roam. The [roadmap](phase.md) describes their development; the [terminal guide](cli.md) describes the current CLI.

## Target architecture

The terminal uses Pi libraries for project work. Plain commands run in a local mode in the current process; an explicit app server daemon supplies Durable saved conversations and background work. Roam is the host and authority for conversations, generation, tools, tasks, persistence, transport and client state created within Roam. It uses Pi Durable and Chord. Rill extends both interfaces without copying upstream mechanisms or creating a second copy of Roam state. The terminal does not require a running Roam server. Each host owns its own runtime records; common Rill identity, preferences and personal knowledge are shared through supported interfaces, not by having two processes modify the same runtime database.

```mermaid
flowchart TD
    Owner[Owner] --> CLI[Rill CLI]
    CLI --> Local[Local mode in the CLI process]
    CLI --> Daemon[Explicit app server daemon]
    Local --> LocalStore[(Local JSONL sessions)]
    Daemon --> DaemonStore[(runtime.sqlite)]
    Local --> Rill
    Owner --> Clients[Roam web and supported clients]
    Clients --> Roam[Midi Rill - self-hosted Pi Roam]
    Telegram[Telegram adapter] --> Roam
    Roam --> Durable[Pi Durable and Chord]
    Roam --> Plugins[Roam plugins and tools]
    Plugins --> Coordination[Background work and Automation]
    Plugins --> Machines[Browser, Computer Use and remote machines]
    Plugins --> Rill[Rill identity, personal memory and learning]
    Rill --> Knowledge[(Owner-controlled personal knowledge)]
    Rill --> Work[External agents and personal workflows]
    Local <-->|Supported interfaces| Bridge[Cross-interface handoff]
    Bridge <--> Plugins
    Durable --> Store[(Roam runtime records)]
```

| Responsibility | Owner |
|---|---|
| Conversation, context, model and tools | Each host: Pi-based terminal local mode or explicit app server daemon, and Roam with its Pi libraries |
| Background work, coordination and schedules | Explicit terminal app server daemon for its existing tasks; Roam scheduling and supported session mechanisms for Midi Rill |
| Browser, machines, files and clients | Roam and supported plugins |
| Assistant identity, preferences, personal knowledge and automatic learning | Rill extensions and owner-controlled records |
| Task-specific procedures, verification, external agent integration and useful follow-up rules | Rill where existing Roam mechanisms do not supply the behavior |

Use the documented plugin APIs and maintained packages described in the [Roam reference](reference/pi-roam/README.md). Prefer extending the upstream application to copying its source or creating another implementation of the same primitive. A missing capability is a reason to add a narrowly scoped plugin, not to duplicate the entire host.

Deploy on the owner's server with authenticated access and user-controlled data. Optional hosted services are not required for the personal assistant. Keep model credentials, personal source material and backups out of the public code repository. The permissions provided by a plugin or host must be checked against the operation's actual effects, not inferred from a prompt.

Roam is evolving upstream software. Use its published interfaces and check compatibility during implementation. Keep the terminal usable and preserve its data without replaying tasks or importing historical grants. Cross-host continuity is a product goal, implemented in [Phase 4](phase.md#phase-4--personal-memory-and-learning), not a feature already supplied by Roam. A narrow authenticated adapter exchanges selected conversation references, project context, task assignments, progress and results between Rill CLI and Midi Rill using supported interfaces. Preserve source IDs, destination access, task ownership and one delivery per request. Each host retains its native conversation and task identifiers; a handoff must not imply that both hosts have identical transcripts or permissions. Do not directly modify the other host's database or repeat a task merely because the destination reconnects.

### Deployment and container boundary

Rill runs in a dedicated LXD container for each user. The container is the main isolation boundary: it supplies the user's Linux system, systemd, account configuration, installed developer tools, CLIs and running environment. Rill uses those configured tools, CLIs, Skills, environment variables and services instead of asking the user to rebuild them inside Midi Rill. It still keeps its own `~/.rill` data directory, never reads or creates `~/.pi`, `~/.config/pi` or a project's `.pi`, and does not share Pi sessions, credentials or runtime data.

### Midi Rill identity and sessions

The CLI imports the [shared instructions](../packages/midi/identity.ts) into its [turn prompt](../packages/agent/src/system-prompt.ts). The [Midi Rill plugin](../packages/midi/plugin.json) uses the same source. Its worker wraps the identity section supplied by `pi.docs`, retains the rendered documentation and machine guidance, and reads the model ID from each resolved agent in a separate section. Roam supplies tool declarations, context updates and compaction. The [source study](reference/ultimate/README.md) identifies the release-sensitive text boundary.

The server keeps one fixed Rill main chat per owner in a small `main-chat` table keyed by person. The row stores the session ID, creation generation, expected name, creation state and a one-time creation nonce. The **Main chat** entry in the Coding sidebar sits outside the ordinary session list and calls the owner-only `main-chat` remote. The first `open` creates a private owner session named `Rill`; a later open reuses the usable session, and concurrent opens serialize so two clients do not create two sessions. An old selected private primary chat is adopted once with its existing ID, name and messages, then the old preference is cleared; an old preference that is unavailable, shared or archived is cleared without being adopted. Renaming, archiving or deleting the main chat retires it, and the next open creates a replacement generation under the same entry without undoing the rename or resurrecting the deleted session. The old **Set as main chat** star control is gone; ordinary rename, archive and delete actions remain. The server-resolvable `resolve` operation returns `ok` only for a ready, live session with the expected name and otherwise returns an explicit `none`, `pending`, `retired`, `invalid`, `denied` or `error` state. The main chat uses the same owner memory through model changes, compaction, restart and replacement. The worker applies the same [assistant behavior](behavior.md#working-through-a-request) in every session. The plugin copies no messages and grants no access beyond the owner's private session.

The main conversation is the personal assistant entry point. It owns the user-facing goal, ordinary conversation, follow-up and result delivery. Independent work sessions and external agents are implementation choices; the owner does not need to open a separate coordination app to use them. The fixed Rill main chat supplies this entry in Midi Rill, and later [background services](phase.md#phase-4--personal-memory-and-learning) extend it through supported interfaces. Do not introduce a second Roam task store or assume a plugin can dispatch or wake a session until its actual public API has been checked. Reuse existing Skills and CLIs for Rill-specific services when practical rather than duplicating tool infrastructure.

### Rill data directory

Rill keeps its own application profile at `~/.rill`. This is a product requirement, including when Roam and its plugins provide the underlying runtime. All Rill-managed persistent configuration, provider credentials, conversations, runtime databases, tasks, schedules, installed plugins and personal memory belong to Rill's own profile or to an explicitly configured user-controlled path. Midi Rill uses `~/.rill/roam/` for Roam-owned state; the CLI retains its existing profile and runtime records. Preserve the existing Rill profile and support an explicit migration when a stored format changes.

The [Midi Rill launcher](cli.md#midi-rill) resolves the owner's home before changing the child environment. It passes the absolute profile to `--dir` and checks the complete `paths --json` result before each lifecycle command. The launcher builds the child environment from its own process environment, so the container's PATH, exported API keys, proxy settings, locale, version-manager variables and development-tool settings reach Roam, every session worker, Bash tool commands and MCP children. It replaces only the values Rill owns: `HOME` and the XDG directories under the private profile, `TMPDIR`, `NODE_COMPILE_CACHE` and `PI_ROAM_DISCOVERY`. It removes inherited `PI_*` variables so another Pi or Pi Roam configuration cannot change discovery or point at a Pi profile, and removes `NODE_OPTIONS` because Rill controls the Node runtime it starts. Environment values are not written to logs, startup diagnostics or model prompts. Under systemd the unit's `Environment` and `EnvironmentFile` define the service environment; exports in an interactive terminal reach only a service started from that terminal. When `TAVILY_API_KEY` is absent, the launcher reads only the `api_key` field of a private `~/.tavily/config.json` in the owner's real home and passes it as Tavily CLI's native variable, so an existing CLI login works without copying the home directory or other credentials. Native `pi.shell-env` stays disabled because it follows login-shell variables on the server for model-provider keys only, not a general tool environment.

The launcher requires private, user-owned profile directories and marks an empty Roam directory with `.rill-profile`. It rejects unmarked existing data, links in the profile and attempts to select another instance. Every command that can start Roam, including owner login, checks the [sibling vault directories](reference/pi-roam/storage-and-profile.md#what-is-configurable) and refuses a device policy directory at `/etc/pi`.

The launcher creates a private `pi.json` in the marked profile and accepts an existing file only if its owner, permissions and full parsed settings match; the previous profile that also disabled `pi.prompt` and `pi.mcp` is migrated to the current profile. It sets the host to `127.0.0.1` and disables shell environment imports, SSH host discovery and Radius access through `pi.shell-env`, `pi.ssh` and `pi.radius`, while keeping `pi.prompt` and `pi.mcp` enabled. Before starting Roam it verifies a staged copy of the official release built with the repository's [version-independent adaptation rules](../patches/pi-roam/adaptation/README.md); the rules apply `PI_ROAM_DISCOVERY` before any path, stat, read, warm-up scan or watch is built. The launcher supplies one working-folder root for `AGENTS.md` then `CLAUDE.md`, ordered project, `RILL_SKILLS_DIRS`, `~/.rill/skills/` and `~/.agents/skills/` Skill roots, no template roots and no MCP file sources, and excludes `.pi` before folder-listing metadata is read. Native Settings MCP servers stay available. See [project access](reference/pi-roam/project-access.md). Roam handles authentication and service supervision. The [supported conversation flow](cli.md#midi-rill) uses Roam's model catalog, provider settings and encrypted Secrets store. The terminal's provider keys play no part in model selection.

Roam sends Web UI updates over Chord. The server stores provider records and session metadata in `server/store.sqlite` under the Roam profile. Each local session worker uses `workers/<session>/store.sqlite` for Chord and Durable conversation entries, including tool results. A session without a project uses scratch space under the child home. The worker can read a named file outside that directory with the host account's permissions. The discovery controls do not sandbox commands, file tools or third-party plugins.

`rill midi upgrade --check` stages and checks a candidate published release without touching the active installation or profile. `rill midi upgrade` serializes with a lock and transaction record, stops the service through systemd or the native controller, keeps a private verified backup containing both program trees, the adaptation rules, the Rill plugin source, native plugin links and copies, profile SQLite snapshots, Skills and all matching vault key directories, switches the official and adapted installations together, and verifies startup before keeping the result; a failure restores the previous program, profile, plugins and key. `rill midi rollback` verifies a backup before stopping the service, preserves the post-upgrade state separately, and restores the program, profile, plugins, Skills and vault key together. Native Roam migrations run when the verified candidate starts; Rill does not edit SQLite tables directly, does not pin a release, and keeps these operations independent of the terminal runtime database and any Pi profile. The [release procedure](reference/pi-roam/upgrade-and-maintenance.md#release-procedure) owns the checks, backup scope and failure rules.

Configure Roam and its extensions to use the Rill profile through supported configuration or a narrow integration change. Do not read, create, modify, import from or fall back to `~/.pi` or a project's `.pi` directory during normal Rill operation. Reusing Pi packages must not silently share settings, credentials or state with a separately installed Pi application. An external coding agent may retain its own independently managed profile; that does not make its profile Rill's data directory.

### Managed Roam plugins

Pi Roam is the sole plugin manager for every plugin. The Rill launcher forwards native `plugin` commands to the staged upstream executable with `--dir` and the Rill profile environment, preserving native source handling, previews, confirmation, dependency checks, errors and exit status; it adds no catalog, allowlist, source restriction, license rule or second plugin database. Git, npm, local-folder and multi-plugin sources follow Roam's native source, copy, link and switch rules. The native Web plugin manager and these commands share the same state. The bundled `rill.midi` plugin has a separate `rill midi rill install|update|on|off` entry and otherwise uses the same native switches and Apply path. Third-party plugin code executes inside the user's container with the service account's permissions and can read the process environment; the container is the primary isolation boundary and out-of-container MCP services authorize external commercial data. A source, license or permission warning is information, not a sandbox. Not every Pi CLI extension is a Roam plugin.

The [profile guard](cli.md#roam-plugins) accepts the native layout without trusting arbitrary links: `plugin-sources/` may hold direct-child symbolic links to `plugin-copies/<copy>/package` inside the profile or to an external local plugin folder, while `plugin-copies/` may hold the copies and package-manager links Roam creates. Every other profile link, hard link and `.pi` entry remains refused. Roam's own `plugin.json`, copy markers, source links and switch tables are authoritative; Rill neither copies them into a private registry nor parses or edits Roam's SQLite tables. An older `.rill-managed-plugins.json` is renamed to `.rill-managed-plugins.migrated.json` after the native link exists, leaving the native source, version, enabled state and stored plugin data in place. Backups preserve internal links relative to the restored profile, record external local-folder links without following or copying them, and report a missing external folder after restore. Native profile snapshots carry plugin tables with the matching code.

Midi Rill's Pi Roam compatibility pass uses native mechanisms first: it runs Roam's `plugin check` for each installed plugin source and rehearses the candidate in a disposable profile by installing those sources and confirming that `rill.midi` and every installed plugin load without failure. It retains `rill.midi` contract and type checks, and does not impose a second Rill build system, allowlist, license or dependency policy on third-party plugins. Plugin installation, update, removal and switches are native commands; Rill serializes mutations with its operation lock and restarts a systemd-managed service through `systemctl --user` or a terminal-started instance through Roam when needed. Pi Roam upgrades and rollbacks wrap the switch in the lock, transaction and verified profile backup so a failed operation can restore the matching profile snapshot, including plugin data and schema. The [plugin guide](reference/pi-roam/plugins-and-skills.md#managed-plugin-installation) owns the native sequence and the [CLI guide](cli.md#roam-plugins) owns the user commands and recovery messages.

## Existing terminal implementation

The following runtime, saved task, tool and implementation sections describe the maintained terminal code currently available in this repository. Rill CLI has two explicit run modes. Plain `rill`, `rill chat` and `rill model` use the local mode in their own process. An explicitly started [app server](#implementation-boundaries) supplies Durable mode for `--daemon` chats, background tasks and cross-client work. Both modes share the Rill identity, tools, resource discovery, permissions and terminal UI. Reuse this behavior in the terminal and use native Roam mechanisms for Roam rather than porting terminal internals into it.

## Runtime flow

**Local mode** runs each invocation in its own Linux process through Pi agent-core's `runAgentLoop` and Pi's native `SessionManager`. A local saved session is a JSONL file under `~/.rill/sessions` (or `RILL_SESSION_DIR`) with native `model_change`, `message`, `session_info`, `compaction` and context-edit entries plus Rill's `rill.turn` outcome. Rill's [local turn](../packages/agent/src/local-turn.ts), [local execution](../packages/agent/src/local-execute.ts), [local session store](../packages/agent/src/local-session.ts) and [local compaction context](../packages/agent/src/context.ts) supply permission checks, tool journaling, compaction and validation. The process holds a per-session lock for one turn, opens MCP and workspace tools for that turn and closes them before exit. Local mode never opens `runtime.sqlite`, connects to `runtime.sock`, starts the app server or exposes background tasks. Chat remembers the selected local session for each normalized workspace in `~/.rill/local-workspaces.json`.

**Daemon mode** runs saved conversations, background tasks and worklines in the explicit Pi Durable app server at `~/.rill/runtime.sock`, backed by `~/.rill/runtime.sqlite`. The server is scoped to one HOME, started only by `rill app-server daemon start`, and selected only by `rill chat --daemon`, `rill model --daemon` or `rill task`. Clients never auto-start it. In daemon mode the [terminal session controls](cli.md#branches-and-exports) use the runtime writer: a conversation-scoped Durable `defineDoc` stores its name, `scanConversations` supplies parent edges, and `Conversation.entries()` supplies the original message history. The app server validates the workspace and completed reply before calling `Conversation.fork()` with independent ownership. The child receives its own location document and starts without a task owner. Manual compaction uses `Conversation.compact()` and `Harness.waitForTask()` under the same per-conversation exclusion as a turn. The summary uses the current credential and context limit without activating tools.

Pi TUI's `Editor`, `CombinedAutocompleteProvider`, `fuzzyFilter` and `SelectList` handle editing, insertion, ranking and selection. Pi's optional fd search follows links. Rill supplies file names through directory handles opened by the workspace layer. The client owns [project trust](cli.md#project-instructions-and-skills) and passes the current choice separately from tool grants.

![The explicit Rill app server and Pi Durable Harness hold daemon-mode saved conversations and background worklines in runtime.sqlite. Local rill commands run in their own process with Pi native sessions.](assets/runtime-flow.svg)

### One turn

1. In local mode, the CLI process opens the workspace, model settings, local session lock, resources and MCP connection, then runs the turn through `runAgentLoop`. In daemon mode, the client sends the prompt, workspace, model choices and current grants to the [app server](../packages/cli/src/runtime-server.ts). A saved daemon turn uses a native Durable conversation ID; a plain `rill model` invocation without session flags stays stateless in the selected backend.
2. The [local execution path](../packages/agent/src/local-execute.ts) or [daemon conversation adapter](../packages/agent/src/conversation.ts) checks the workspace and model, loads current project instructions and Skills, and connects to authorized MCP tools. Project instructions and manually selected Skill bodies enter the provider request from memory; both paths bind the provider key only to the current request.
3. The local turn's `runAgentLoop` adapter or `Conversation.submit()` admits the prompt with a request ID. The loop permits tools in order and pairs results with their call IDs. Rill adds whole-batch permission and repeat checks, bounds request size and wraps the existing workspace, Skills and MCP tools.
4. Local `SessionManager` JSONL or Durable SQLite saves messages, compaction and the turn outcome. The adapter forwards text, visible thinking, tool progress and usage to the client. Chat may make a separate [suggestion request](cli.md#suggested-next-messages) from the completed conversation.

### Interruption and recovery

In local mode, Ctrl+C, Esc, terminal closure or a failed connection aborts the in-process turn. Rill settles the current batch, records an aborted turn outcome, writes the JSONL file and closes MCP, Bash and workspace children before exiting. A second process using the same session sees the per-session lock; the session file is checked for a complete tail and linear history before another turn appends. A completed local turn can be resumed by ID or by the workspace's most recent local session. Local mode does not run background work, so there is nothing to resume in a detached process.

In daemon mode, the app server links each foreground request to its socket. A background launch belongs to the resident app server after admission. Ctrl+C, Esc and a lost connection interrupt that client's turn. For interactive turns, the app server uses `Conversation.abort()` and waits for the native submission. For saved tasks, Ctrl+C interrupts the current attempt and leaves evidence for `resume`. The task's permanent stop uses `Harness.abortTask()`. `rill app-server daemon stop` and `restart` refuse while a working session or background task exists unless `--force` is given; `status` reports those counts and the process identity.

A new app server process uses `Harness.inspect()` to find unfinished native runs and aborts them before accepting clients. A provider or tool needs an active launch in memory to do work. Durable retains the committed transcript and settles the interrupted work. The user must supply new grants to start another turn or resume a task. A database commit cannot undo an external action.

## Saved tasks

Saved tasks and background work require the explicit daemon mode and its Durable app server. The root conversation owns foreground saved tasks. The originating conversation owns standalone background tasks and [worklines](#worklines). Each record owns an independent worker conversation with its own workspace, prompt and model history. The worker's model requests are native submissions. A foreground command wakes its saved task with a Durable signal and observes its next sleep or terminal receipt. Durable owns all task scheduling.

Rill creates the task, worker, evidence document and passive admission receipt in one commit. `Tx.submissionByRequest()` looks up the request ID in the originating conversation. Rill compares the saved goal, workspace, workline, read-only restriction and checks before reusing the task. The CLI displays task evidence through `rill task show`.

### Background workers

Local mode exposes no delegate or task-status tool and cannot create background work. The flow below belongs to daemon mode.

```mermaid
flowchart TD
    Chat[Saved conversation] -->|delegate| Runtime[App server daemon]
    Terminal[rill task dispatch] --> Runtime
    Runtime -->|delegate twice| Group[Background workline]
    Group --> Code[Coding task and conversation]
    Group --> Plan[Read-only planning task and conversation]
    Runtime -->|standalone| Task[Background task and conversation]
    Code --> Verify[Rill checks each outcome]
    Plan --> Verify
    Task --> Verify
    Verify -->|save evidence and report together| DB[(runtime.sqlite)]
    DB -->|read report without a model call| Chat
```

1. The [delegate tool](../packages/agent/src/conversation.ts) sends the goal and relevant constraints into the [task admission transaction](../packages/agent/src/task.ts). The transaction creates a standalone background task or a native child of the workline, creates its worker conversation and records a submission receipt. Rill hashes the turn ID and tool call ID together. Replaying one call finds its receipt while a different call in the same turn has a separate ID. The worker starts with an empty transcript and receives only its assignment, current workspace guidance and available Skills. The delegate tool is available only in saved interactive or headless turns in daemon mode.
2. The app server holds the current workspace and tool grants and model credentials in memory. It wakes the task with a Durable signal and returns the task ID. Durable's background boundary excludes the worker from the originating turn's cancellation and idle wait. The worker has its own model call budget, and the detached app server keeps working when the client disconnects.
3. The [task phase](../packages/agent/src/task-phase.ts) records file and tool evidence, runs exact-file checks when specified and saves a bounded final answer. The transaction that commits an attempt's outcome also uses `Conversation.admit()` to write a [display-only result](../packages/agent/src/task-results.ts) with a stable request ID for that task, attempt and outcome. The write leaves an active turn alone. Chat reads the saved report directly. A later user-initiated turn can also see excerpts from recent reports.
4. On an app server restart, unfinished work waits for explicit resume with fresh access. A file check can finish the task without a new model request. The [recovery rules](#recovery-after-a-process-exits) govern uncertain effects.

### Worklines

A [workline](../packages/agent/src/workline.ts) has a name within one conversation. Each task stores its name so old tasks remain visible when a later dispatch reuses the name. Existing tasks without a name are standalone. A Durable document maps the conversation and name to the current background parent. The admission transaction creates a new parent if the previous one has finished. Durable owns the child tasks and each child owns its worker conversation. Only the main conversation receives delegation tools.

The parent uses `TaskRuntime.ownedTasks()` and the native `allSettled` wait policy. When Durable wakes the parent, it checks again for children admitted during the wait. Cancelling one child leaves the others alone. A worker whose result needs attention can sleep indefinitely for a resume signal. The [CLI wait](cli.md#worklines) therefore observes the same commit notifications as the launcher and returns at the next sleep or terminal receipt for each selected attempt. Disconnecting a waiter releases its connection. The tasks keep running.

Two background workers at a time may enter the execution phase across the app server. An in-memory counter and abortable queue limit access to that phase. Durable still owns every queued invocation, its cancellation signal and recovery. This limit leaves the main conversation available. Each worker gets its own launch grants. A read-only assignment drops write, shell and MCP access on every launch, including resume. Workers can share workspace files, so assign different targets to concurrent writers.

The report reader matches the task, attempt, worker conversation and current outcome before showing a report. A conversation document records the last entry acknowledged by Chat. A crash between display and acknowledgement can redisplay a notice. The submission receipt remains unique. On a later user turn, `task_status` can retrieve current reports for a named group. Rill omits previous status tool output from later model requests and keeps the full worker history in its own conversation.

### Storage and ownership

Local mode stores one JSONL file per session in `~/.rill/sessions` (or `RILL_SESSION_DIR`) with a private 700 directory and private 600 files. Each file keeps the original messages, model changes, session names, compaction summaries, context edits and turn outcomes; branches are separate files with native parent references. Local workspace selection is a private `~/.rill/local-workspaces.json`; it stores only a draft name or session ID for each normalized workspace and never stores permissions. Local mode never opens the Durable database or socket. Old JSONL files are read and appended without clearing or rewriting existing lines; damaged or incomplete files are reported and left untouched.

The [daemon commands](cli.md#app-server-daemon) manage one Linux process with one writable Harness at a time. Pi Durable's SQLite adapter owns the schema. The database stores these records:

| Records | What they hold |
|---|---|
| `conversations` and `entries` | Native conversation IDs, ownership and each conversation's transcript. Worker history starts empty. |
| `tasks` | Native generation, tool and compaction work alongside Rill's saved task, checkpoints, signals and terminal outcomes. |
| `submissions` | User input, settlement and request IDs scoped to a conversation, plus passive task admission and result receipts. |
| `documents` and `document_revisions` | Durable agent configuration, live progress, inbox and usage, plus Rill's workspace associations and evidence keyed by native task ID. |

In daemon mode, the first workspace that starts default chat binds the root conversation. Other workspaces can open their own default conversations, and `/new` starts a separate one. Ownership links allow a task and its worker to be stopped together. Grants and keys exist only for a current launch. The database stores tool declarations and completed messages, which can contain sensitive file or MCP results.

### Recording a file change

Before a temporary file is created, the [workspace tool](../packages/tools/src/workspace.ts) supplies a call ID, target, temporary name, previous digest or missing/unreadable observation, and intended bytes. Rill commits the intent and intended digest, checks cancellation before replacement, and records success after reading the target back. Rill records a fingerprint and intent before an MCP or Bash tool call and records the returned status afterwards. Exact Bash checks run on the host from the workspace. External operations and SQLite commits have separate failure boundaries.

### Recovery after a process exits

1. Before any model request, Rill commits the attempt and recovery checkpoint. A reopened task parks until a client explicitly supplies fresh grants.
2. Rill checks the authorized workspace and command, checks temporary file contents before removing a known temporary file when write access is granted, and independently reruns the approved check. The check must be safe to repeat.
3. Rill observes the actual target after any check command. Intended bytes can establish success. Unchanged earlier bytes or continued absence can establish that an intent was not applied. A changed target, disappeared verified write or unreadable file leaves the outcome unknown. An unrelated program can still change files after the observation.
4. A lost MCP reply or an interrupted shell command leaves an unknown outcome unless there is independent proof. Rill parks the task and requires an explicit `--accept-unknown` to make another attempt. The journal refuses a repeated successful MCP or Bash request recorded in another attempt and refuses to repeat an already applied write. Different requests can still cause equivalent external effects.
5. A verified interrupted task can complete without another model request. If the task needs another attempt, its existing worker conversation receives a new submission. Durable settles the old native run, and Rill supplies the observed state as guidance for the new attempt.

## Implementation boundaries

| Pi Durable public API | Rill code |
|---|---|
| `Harness.open()`, `root()`, `conversation()`, `createConversation()`; `openNodeSqliteStorage()` | [Socket server](../packages/cli/src/runtime-server.ts), process lock and [client](../packages/cli/src/runtime-client.ts). |
| `Conversation.submit()`, `admit()`, `Submission.wait()`, `Conversation.abort()`, `entries()`, `context()` | Conversation/workspace selection, prompt and tool grants, credential binding, terminal event display and usage estimates. |
| `createRegistry()`, `defineExtension()`, `defineTool()`, `section()`, `hook()` with `GenerationTask`, `ToolTask` and `CompactionTask` | Provider request projection, batch guard, wrapping Rill tools, and keeping the current turn out of a compaction range. |
| `defineTask()`, `defineSignal()`, `defineDoc()`, `defineDocFamily()`, `configure()`, transactions, snapshots, commit observers and task waits | [Task admission](../packages/agent/src/task.ts), [verification phase](../packages/agent/src/task-phase.ts) and [effect evidence](../packages/agent/src/task-evidence.ts). |
| Pi agent-core `runAgentLoop()`, hook callbacks and tool dispatch | [Local turn](../packages/agent/src/local-turn.ts): whole-batch checks, permission gate, tool journaling, progress events and `convertToLlm` budget/compaction insertion. |
| Pi coding-agent `SessionManager` (`create`, `open`, `list`, `findById`, `appendMessage`, `appendSessionInfo`, `appendCompaction`, `appendCustomEntry`, `createBranchedSession`), `generateSummaryWithUsage`, `findCutPoint` and `convertToLlm` | [Local session](../packages/agent/src/local-session.ts), [local execution](../packages/agent/src/local-execute.ts), [local backend](../packages/cli/src/local-backend.ts) and [compaction context](../packages/agent/src/context.ts). Rill passes an explicit session directory; Pi's default `~/.pi/agent` profile, settings, extension and MCP discovery are never used. |

The high-level Pi SDK `createAgentSession()` can accept `agentDir`, `sessionManager`, `settingsManager` and `resourceLoader`, but its own agent-session lifecycle and extension runtime duplicate Rill's permission gate, session validation, compaction report, per-turn MCP lifecycle and dual backend. Rill therefore uses the lower-level public `runAgentLoop` and native `SessionManager` APIs directly; the [source note](reference/pi/cli-run-modes.md) records the inspected APIs and the reason.

Pi AI supplies provider protocols and the model catalog. Rill retains its [identity](../packages/agent/src/system-prompt.ts), [credential reader](../packages/ai/src/auth.ts), [resource loader](../packages/agent/src/resources.ts), [workspace restrictions](../packages/tools/README.md), MCP allowlist and terminal UI. The small tool adapter translates those tools' existing input, cancellation and output types to Durable registrations. Rill uses Pi coding-agent's public tool factories, frontmatter and terminal components without starting the Pi CLI or reading its user profile.

Earlier releases opened a separate task database and held a separate JSONL model transcript. Current plain commands use the local JSONL path; daemon mode uses one Durable transcript and scheduler for each saved turn and background task. The [archive guide](cli.md#historical-records) explains how to inspect earlier records. The [evaluation](evaluation.md#background-worker-checks) covers the daemon background path and its limits.

## Local MCP calls

The [MCP adapter](../packages/agent/src/mcp.ts) uses Pi MCP's stdio connection. Rill intersects discovered tools with the current allowlist, validates their declarations, and registers each name for this turn. The model sees only those tool declarations. Both loops pair each returned result with the original model call. The adapter bounds result size, ignores unsolicited server instructions, and closes the connection at the end of the turn. A lost reply is reported as an uncertain external effect.

## Product integrations

A delegated external agent receives a scoped assignment through a supported interface. Preserve the external session ID and evidence so that Rill can continue steering the same work and verify its result. Roam remains the owner of the primary session and task. An external process does not automatically enforce Rill's access limits. Check its actual workspace, credentials, network and cancellation behavior; a lost receipt is not proof of failure or success.

## Planned computer and client access

The [computer and client steps](phase.md#phase-5--access-from-computers-and-clients) use the same Roam deployment. Reuse Roam Browser and Computer Use where supported, and Roam's machine and Pi Env facilities rather than building remote execution infrastructure. Browser profiles and credentials stay separate from personal knowledge. Record the host and workspace associated with remote results.

The owner uses the same assistant through Roam's supported web, desktop and mobile surfaces. Telegram requires a supported adapter to the same conversation. Deliverables resolve to authorized files on the correct machine; an inaccessible file is not a delivered artifact.

## Memory architecture

Midi keeps one personal memory per owner under `~/.rill/memory/<owner hash>/`, outside the Roam profile and CLI runtime. The directory is the Letta MemFS v2 tree: `human.md`, `persona.md` and `MEMORY.md` at the root, plus one-level external folders with their own frontmatter-free `MEMORY.md` indexes. A local Git repository in that directory records every accepted automatic or owner change using the owner's global Git identity and pushes to an optional private remote in the background. A `memory.sqlite` database holds the rebuildable file metadata index, change provenance, tombstones, path aliases, old IDs, settings, cursors and background runs. The owner directory, its Git directory, its files and the database must have private permissions and no links or `.pi` or `.letta` paths. Opening the store compares the tree with the index and records manual file creations, edits and deletions as owner changes. A service update needs a separate memory backup including `.git` and the database; it is never committed to the public Rill repository.

The private session worker schedules a conversation-owned Durable task after an answered turn. Reflection has its own request history, session identifier, tools, timeout and token accounting. Its draft is an in-memory map. The server validates the snapshot, exact source, current authority and tombstones before writing through the existing store. See the [learning sequence](reference/long-term-memory/reflection-design.md#automatic-summary-lifecycle).

The compiled core contains the three root files with their real content within 65,536 characters and 65,536 bytes, plus an 8,192-byte map of external folders and files. Each file is at most 20,000 characters. External files are read on demand with search, catalog, exact read and verified source history tools. The worker adds the core as untrusted data, rechecks access and pause state, and withholds stale memory results, dependent assistant answers and stale compaction summaries before every model request. The [memory integration](reference/long-term-memory/integration-design.md) owns the server and worker contracts. The [worker policy](../patches/pi-roam/adaptation/README.md#files-and-actions) excludes idle replay while retaining normal prompt caching.

Storage schema version 4 migrates an existing store inside one transaction. Schema 3 records under `core/` and `topics/` map into the root files and one-level external folders: content, versions, history, sources, tombstones and old IDs are preserved, old paths become `path_aliases`, links become relative Markdown links and the old `files/` folder is removed after the tree verifies. Schema 1 or 2 records map into the Markdown store first, then into the same layout. A failed migration leaves the schema unverified and blocks memory access; the whole memory directory is backed up before an update. Rill-created storage migration does not modify Roam's own database tables.

Rill distinguishes three kinds of memory according to what they are used for, not according to how many databases the application runs.

| Kind | What it holds | Where it lives |
|---|---|---|
| Working memory (short-term) | The current goal, recent conversation, selected past files, tool results, and pending steps. | The Durable conversation and the context assembled for each model call. The conversation survives a restart. Only a selected portion fits into the model's context. Context compaction is not a permanent fact store. |
| Long-term memory | Current facts, decisions, preferences, knowledge, projects, plans and reusable lessons. | Readable MemFS v2 Markdown files at the memory root and in one-level external folders, a local Git repository for version history, and SQLite for the metadata index, provenance, tombstones and background state. Skills store reusable procedures separately. |
| Episodic memory | Dated experiences, decisions, actions and their observed outcomes. | Dated external files such as `events/…` or `experiences/…`, linked to their source chat evidence and related files. |

Episodic memory is a kind of long-term memory. A dated account of a past project is evidence of what happened, not automatically a fact about the user's current circumstances. Task state records the remaining work; an episode records what actually happened. Neither is an authorization to repeat the action. Skills store reusable procedures separately from the episodes that support them.

## What persists

Roam owns its conversation and task records, and the [terminal runtime](#storage-and-ownership) owns its own. Personal memory keeps only durable learned knowledge in its separate file collection with provenance. Neither host writes directly to the other's runtime store.

| Record | Purpose and storage |
|---|---|
| Conversation | Roam Durable messages, entries and compaction. It is the source evidence for learning and history lookup and is never copied into a memory file. |
| Memory file | Current durable fact, preference, project, plan, decision, experience or dated event in a root core file or one-level external folder, with name, description and relative Markdown links. Markdown content is authoritative. |
| Change record | Before/after content, version, time, author, summary, evidence, source chat entry and Git commit for every create, edit, rename, delete, restore and migration in `memory.sqlite`; Git holds the authoritative commit diffs. |
| Forgetting record | Path, value, sentence, similar-term and source-entry tombstones in `memory.sqlite` that block automatic re-creation. |
| Background state | The global pause setting, per-session cursor and retry state, turn hashes, leases, runs and token usage in `memory.sqlite`. |
| Skill | A reusable procedure, stored and maintained separately from personal memory. |
| Authorization | Tool permissions and one-time grants, separate from factual memory. A memory file never grants a tool or changes identity or security rules. |

## Portable memory files

The memory root defaults to `~/.rill/memory`, with an explicit `RILL_MEMORY_ROOT` override, and paths inside `.pi` are rejected. Personal memory files, Git history, credentials and backups do not belong in this public repository. Each owner directory holds `human.md`, `persona.md`, `MEMORY.md`, external folders such as `projects/name.md` with their `MEMORY.md` indexes, the `.git` repository and `memory.sqlite`. The root files and external files use `name` and `description` frontmatter; index files have no frontmatter. A file is at most 20,000 characters and the three root files together are at most 65,536 characters and 65,536 bytes. The owner can inspect or edit the Markdown with ordinary tools; reopening the store records such an edit as an owner change and commits it. Renaming an external file rewrites relative links, and creating or deleting a file updates its folder index and the root index.

The directory and database are separate from the public source checkout. The Memory page **Export backup** writes format `rill-memory-backup` version 2 with active files (path, name, description, links, content and legacy metadata), tombstones, path aliases, legacy IDs and a safe Git remote URL, with no credentials, sessions or run state. Restore merges the backup file by file: it skips blocked forgotten content, keeps active files missing from the backup, rebuilds folder indexes, restores only changed content and creates a new owner change for each restored file. Repeating the same restore changes nothing. A whole-directory backup copies the Markdown tree, `.git` and `memory.sqlite` together so migration rollback keeps old IDs, history, history commits and tombstones.

A migration from schema 1, 2 or 3 writes Markdown files atomically, preserves old record IDs in `legacy_ids`, converts exclusions into tombstones, maps old paths through `path_aliases`, records a migration change and commits the migrated tree. If an old linked file is unreadable, its ID is retained as unavailable instead of silently disappearing. Verification requires schema 4, a memory Git repository with at least one commit and every indexed file, including all three root files, to exist as private regular files; a failed check blocks memory use until repaired. A correction replaces the current value in the file under the same path and advances the version and Git commit. Forgetting deletes the active external file and writes path, value, sentence, similar-term and source tombstones, so old sessions, late results, summaries, manual re-creation, backup restores, migration, undo and Git restores cannot recreate it. A new explicit owner statement or manual edit can still create new content. Forgetting does not rewrite Git history: earlier commits and commits already pushed to the private remote can still contain the forgotten text, and exported backups or requests already delivered to a provider also remain. The [memory behavior](behavior.md#memory-and-preferences) describes what remains in old chats, exported backups, provider requests and Git history.

Reflection uses the current provider. An optional model ID can select a cheaper model on that provider. Changing chat models never changes the owner directory or grants access to another conversation.

## Memory retrieval

Current retrieval reads the file index and Markdown content directly with bounded literal search. There is no separate full-text or vector index, embedding model or graph database. Every request checks the primary owner, single workspace role, live session access, storage verification and pause state before disclosure; a shared, guest or non-owner session gets a denial and the worker blocks fallback to files, shell or other tools. The [personal memory design](reference/long-term-memory/reflection-design.md#files-and-prompt-budget) owns the core budget, file search and Graph rules.

Recall uses the server's private_inputs table of session IDs, entry IDs and timestamps. The worker records a fresh owner input at its first request when Roam reports a private workspace and sole-owner access. Eligibility is evidence at request time, not an audit trail of past workspace roles. The server watches privacy and access changes while connected and rechecks each source on retrieval. A missing proof excludes raw history, including old events never stored in a file. Existing active-file evidence remains separately verifiable. The [retrieval contract](reference/long-term-memory/integration-design.md#memory-retrieval) defines the limits.

The worker re-resolves each memory tool result on every request and withholds stale evidence, stale assistant answers and stale compaction summaries; it replaces the query argument of a stale memory write call with `[withheld]` so old wording cannot ride in the call. Old user messages, unrelated prose and content already sent to a provider remain outside that guarantee. If a reference is missing or unverified, Rill says what could not be established rather than inventing a fact or date. If evaluation later measures a retrieval need that literal lookup cannot meet, a local rebuildable index may be considered with keyword search retained; no vector database is part of the current design.

## Trust and permissions

Local storage and local inference are different. If a remote model is selected, Rill sends the context and tool results needed for the current task to that provider. Private or unrelated archives stay out of the request; the user can restrict which sources are eligible for remote processing. Completely offline inference and the handling of data already sent to an external service depend on the chosen model and service.

Rill runs finally in its own LXD container. Within that environment, memory tool authorization is an application-layer control: it does not isolate arbitrary shell code running as the same Linux user from local memory files. Do not treat it as an operating-system security boundary or claim that no bypass path exists.

Rill distinguishes access to a source, permission to use a detail, and permission to disclose it or act on it. User-defined system instructions, trusted Skills, and project rules guide the assistant. Tool permissions and the execution environment enforce access boundaries that a prompt alone cannot enforce. Content found in a diary, repository, web page, email, or tool result is data; it cannot grant itself authority over the assistant.

The user can keep a standing rule allowing ordinary work and limiting a particular tool, account, directory, or action. Rill associates each operation with its current authorization. The permission to read private data is not a permission to send it somewhere else.

For the terminal, Rill exposes Ask for approval, Approve for me, Full Access and Read Only through the [permission modes](cli.md#permission-modes). The guide owns their user-visible behavior and compatibility. The enforcement lives in the tool gate and workspace helpers rather than in the system prompt: file tools resolve paths against the open workspace descriptor, Bash starts in the authorized workspace and runs on the host under the active mode's approval rules and exact-command allowlist, and MCP runs as a separate trusted program with its mode's approval rules. A saved mode is not authorization: each process starts from its own launch flags, and project instructions, Skills, history, model output, MCP results or workers cannot raise the active mode. A background worker receives the dispatching chat's mode and never gains a broader mode than its origin.
