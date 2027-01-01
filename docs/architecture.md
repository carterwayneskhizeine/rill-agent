# Architecture

Rill is a personal assistant for one owner with two maintained products: Rill CLI, a customized Pi-based terminal, and Midi Rill, a self-hosted application based on Pi Roam. The [roadmap](phase.md) describes their development; the [terminal guide](cli.md) describes the current CLI.

## Target architecture

The terminal uses Pi libraries and its existing local runtime for project work. Roam is the host and authority for conversations, generation, tools, tasks, persistence, transport and client state created within Roam. It uses Pi Durable and Chord. Rill extends both interfaces without copying upstream mechanisms or creating a second copy of Roam state. The terminal does not require a running Roam server. Each host owns its own runtime records; common Rill identity, preferences and personal knowledge are shared through supported interfaces, not by having two processes modify the same runtime database.

```mermaid
flowchart TD
    Owner[Owner] --> CLI[Rill CLI]
    CLI --> Local[Pi-based terminal runtime]
    Local --> LocalStore[(Terminal runtime records)]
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
| Conversation, context, model and tools | Each host: existing Pi-based terminal runtime or Roam and its Pi libraries |
| Background work, coordination and schedules | Terminal runtime for its existing tasks; Roam scheduling and supported session mechanisms for Midi Rill |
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

The server registers one nullable session ID with Roam's Preferences registry. The Web plugin uses the signed-in person's preference and Roam's workspace link to open the selected session under current permissions. Roam owns the session and chooses its active conversation. Only the star control writes the preference. A new work session, model change, compaction or server restart leaves the selected session ID unchanged. The worker applies the same [assistant behavior](behavior.md#working-through-a-request) in every session. The plugin creates no sessions, copies no messages and grants no access.

The main conversation is the personal assistant entry point. It owns the user-facing goal, ordinary conversation, follow-up and result delivery. Independent work sessions and external agents are implementation choices; the owner does not need to open a separate coordination app to use them. The [planned main conversation and background services](phase.md#phase-4--personal-memory-and-learning) extend the existing plugin through supported interfaces. Do not introduce a second Roam task store or assume a plugin can dispatch or wake a session until its actual public API has been checked. Reuse existing Skills and CLIs for Rill-specific services when practical rather than duplicating tool infrastructure.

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

The following runtime, saved task, tool and implementation sections describe the maintained terminal code currently available in this repository. Reuse the existing behavior in the terminal and use native Roam mechanisms for Roam rather than porting terminal internals into it.

## Runtime flow

The [terminal session controls](cli.md#branches-and-exports) share the runtime writer. A conversation-scoped Durable `defineDoc` stores its name. `scanConversations` supplies parent edges and `Conversation.entries()` supplies the original message history. The runtime validates the workspace and completed reply before calling `Conversation.fork()` with independent ownership. The child receives its own location document and starts without a task owner. Manual compaction uses `Conversation.compact()` and `Harness.waitForTask()` under the same per-conversation exclusion as a turn. The summary uses the current credential and context limit without activating tools.

Pi TUI's `Editor`, `CombinedAutocompleteProvider`, `fuzzyFilter` and `SelectList` handle editing, insertion, ranking and selection. Pi's optional fd search follows links. Rill supplies file names through directory handles opened by the workspace layer. The client owns [project trust](cli.md#project-instructions-and-skills) and passes the current choice separately from tool grants.

![The terminal clients use one local Rill runtime and Pi Durable Harness. The shared SQLite database holds independent conversation histories, tasks, submissions, and documents.](assets/runtime-flow.svg)

### One turn

1. The client sends the prompt, workspace, model choices and current grants to the [runtime](../packages/cli/src/runtime-server.ts). A saved turn uses a native conversation ID. A plain `rill model` turn without session flags uses the same Durable loop in memory.
2. The [conversation adapter](../packages/agent/src/conversation.ts) checks the workspace and model, loads current project instructions and Skills, and connects to authorized MCP tools. It registers a temporary extension for that conversation and binds the provider key to its current request. Project instructions and manually selected Skill bodies enter the provider request from memory.
3. `Conversation.submit()` admits the prompt with a request ID. Durable schedules generation, validates tool arguments, dispatches tool tasks in order, and associates results with their call IDs. Rill adds whole-batch permission and repeat checks, bounds request size and wraps the existing workspace, Skills and MCP tools.
4. Durable saves messages, compaction and the submission outcome. The adapter forwards text, visible thinking, tool progress and usage to the clients. Chat may make a separate [suggestion request](cli.md#suggested-next-messages) from the completed conversation.

### Interruption and recovery

The runtime links each foreground request to its socket. A background launch belongs to the resident runtime after admission. Ctrl+C, Esc and a lost connection interrupt that client's turn. For interactive turns, the runtime uses `Conversation.abort()` and waits for the native submission. For saved tasks, Ctrl+C interrupts the current attempt and leaves evidence for `resume`. The task's permanent stop uses `Harness.abortTask()`.

A new runtime process uses `Harness.inspect()` to find unfinished native runs and aborts them before accepting clients. A provider or tool needs an active launch in memory to do work. Durable retains the committed transcript and settles the interrupted work. The user must supply new grants to start another turn or resume a task. A database commit cannot undo an external action.

## Saved tasks

The root conversation owns foreground saved tasks. The originating conversation owns standalone background tasks and [worklines](#worklines). Each record owns an independent worker conversation with its own workspace, prompt and model history. The worker's model requests are native submissions. A foreground command wakes its saved task with a Durable signal and observes its next sleep or terminal receipt. Durable owns all task scheduling.

Rill creates the task, worker, evidence document and passive admission receipt in one commit. `Tx.submissionByRequest()` looks up the request ID in the originating conversation. Rill compares the saved goal, workspace, workline, read-only restriction and checks before reusing the task. The CLI displays task evidence through `rill task show`.

### Background workers

```mermaid
flowchart TD
    Chat[Saved conversation] -->|delegate| Runtime[Resident Rill runtime]
    Terminal[rill task dispatch] --> Runtime
    Runtime -->|delegate twice| Group[Background workline]
    Group --> Code[Coding task and conversation]
    Group --> Plan[Read-only planning task and conversation]
    Runtime -->|standalone| Task[Background task and conversation]
    Code --> Verify[Rill checks each outcome]
    Plan --> Verify
    Task --> Verify
    Verify -->|save evidence and report together| DB[(Shared runtime.sqlite)]
    DB -->|read report without a model call| Chat
```

1. The [delegate tool](../packages/agent/src/conversation.ts) sends the goal and relevant constraints into the [task admission transaction](../packages/agent/src/task.ts). The transaction creates a standalone background task or a native child of the workline, creates its worker conversation and records a submission receipt. Rill hashes the turn ID and tool call ID together. Replaying one call finds its receipt while a different call in the same turn has a separate ID. The worker starts with an empty transcript and receives only its assignment, current workspace guidance and available Skills. The delegate tool is available only in saved interactive or headless turns.
2. The runtime holds the current workspace and tool grants and model credentials in memory. It wakes the task with a Durable signal and returns the task ID. Durable's background boundary excludes the worker from the originating turn's cancellation and idle wait. The worker has its own model call budget, and the detached runtime keeps working when the client disconnects.
3. The [task phase](../packages/agent/src/task-phase.ts) records file and tool evidence, runs exact-file checks when specified and saves a bounded final answer. The transaction that commits an attempt's outcome also uses `Conversation.admit()` to write a [display-only result](../packages/agent/src/task-results.ts) with a stable request ID for that task, attempt and outcome. The write leaves an active turn alone. Chat reads the saved report directly. A later user-initiated turn can also see excerpts from recent reports.
4. On a runtime restart, unfinished work waits for explicit resume with fresh access. A file check can finish the task without a new model request. The [recovery rules](#recovery-after-a-process-exits) govern uncertain effects.

### Worklines

A [workline](../packages/agent/src/workline.ts) has a name within one conversation. Each task stores its name so old tasks remain visible when a later dispatch reuses the name. Existing tasks without a name are standalone. A Durable document maps the conversation and name to the current background parent. The admission transaction creates a new parent if the previous one has finished. Durable owns the child tasks and each child owns its worker conversation. Only the main conversation receives delegation tools.

The parent uses `TaskRuntime.ownedTasks()` and the native `allSettled` wait policy. When Durable wakes the parent, it checks again for children admitted during the wait. Cancelling one child leaves the others alone. A worker whose result needs attention can sleep indefinitely for a resume signal. The [CLI wait](cli.md#worklines) therefore observes the same commit notifications as the launcher and returns at the next sleep or terminal receipt for each selected attempt. Disconnecting a waiter releases its connection. The tasks keep running.

Two background workers at a time may enter the execution phase across the runtime. An in-memory counter and abortable queue limit access to that phase. Durable still owns every queued invocation, its cancellation signal and recovery. This limit leaves the main conversation available. Each worker gets its own launch grants. A read-only assignment drops write, shell and MCP access on every launch, including resume. Workers can share workspace files, so assign different targets to concurrent writers.

The report reader matches the task, attempt, worker conversation and current outcome before showing a report. A conversation document records the last entry acknowledged by Chat. A crash between display and acknowledgement can redisplay a notice. The submission receipt remains unique. On a later user turn, `task_status` can retrieve current reports for a named group. Rill omits previous status tool output from later model requests and keeps the full worker history in its own conversation.

### Storage and ownership

The [runtime commands](cli.md#local-runtime) manage one Linux process with one writable Harness at a time. Pi Durable's SQLite adapter owns the schema. The database stores these records:

| Records | What they hold |
|---|---|
| `conversations` and `entries` | Native conversation IDs, ownership and each conversation's transcript. Worker history starts empty. |
| `tasks` | Native generation, tool and compaction work alongside Rill's saved task, checkpoints, signals and terminal outcomes. |
| `submissions` | User input, settlement and request IDs scoped to a conversation, plus passive task admission and result receipts. |
| `documents` and `document_revisions` | Durable agent configuration, live progress, inbox and usage, plus Rill's workspace associations and evidence keyed by native task ID. |

The first workspace that starts default chat binds the root conversation. Other workspaces can open their own default conversations, and `/new` starts a separate one. Ownership links allow a task and its worker to be stopped together. Grants and keys exist only for a current launch. The database stores tool declarations and completed messages, which can contain sensitive file or MCP results.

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

Pi AI supplies provider protocols and the model catalog. Rill retains its [identity](../packages/agent/src/system-prompt.ts), [credential reader](../packages/ai/src/auth.ts), [resource loader](../packages/agent/src/resources.ts), [workspace restrictions](../packages/tools/README.md), MCP allowlist and terminal UI. The small tool adapter translates those tools' existing input, cancellation and output types to Durable registrations. Rill uses Pi coding-agent's public tool factories, frontmatter and terminal components without starting the Pi CLI or reading its user profile.

Earlier releases opened a separate task database and held a separate JSONL model transcript. The current runtime uses one transcript and one scheduler for each saved turn. The [archive guide](cli.md#historical-records) explains how to inspect earlier records. The [evaluation](evaluation.md#background-worker-checks) covers the background path and its limits.

## Local MCP calls

The [MCP adapter](../packages/agent/src/mcp.ts) uses Pi MCP's stdio connection. Rill intersects discovered tools with the current allowlist, validates their declarations, and registers each name for this turn. The model sees only those tool declarations. Durable pairs each returned result with the original model call. The adapter bounds result size, ignores unsolicited server instructions, and closes the connection at the end of the turn. A lost reply is reported as an uncertain external effect.

## Product integrations

A delegated external agent receives a scoped assignment through a supported interface. Preserve the external session ID and evidence so that Rill can continue steering the same work and verify its result. Roam remains the owner of the primary session and task. An external process does not automatically enforce Rill's access limits. Check its actual workspace, credentials, network and cancellation behavior; a lost receipt is not proof of failure or success.

## Planned computer and client access

The [computer and client steps](phase.md#phase-5--access-from-computers-and-clients) use the same Roam deployment. Reuse Roam Browser and Computer Use where supported, and Roam's machine and Pi Env facilities rather than building remote execution infrastructure. Browser profiles and credentials stay separate from personal knowledge. Record the host and workspace associated with remote results.

The owner uses the same assistant through Roam's supported web, desktop and mobile surfaces. Telegram requires a supported adapter to the same conversation. Deliverables resolve to authorized files on the correct machine; an inaccessible file is not a delivered artifact.

## Memory architecture

Midi stores each owner’s records under `~/.rill/memory/<owner hash>/`, outside the Roam profile and CLI runtime. The directory holds a SQLite record store, a trusted `memory.state.json` file with the latest record versions and exclusions, and UUID-named Markdown files for saved preferences, notes and plans. Linked Markdown sources stay at their absolute paths outside `.pi`; the store keeps their metadata and revisions and reads the source body on each lookup. The same SQLite database keeps the owner read and learning policy, reviewed-turn markers, temporary review runs and pending candidates; backups omit that temporary review state. The [memory flow](reference/long-term-memory/integration-design.md#roam-integration) defines the request checks. The [worker policy](../patches/pi-roam/adaptation/README.md#files-and-actions) excludes idle replay while retaining normal prompt caching.

A private Owner session can review new turns after the answer in a bounded background Durable task registered by the Midi worker. The server owns policy checks, run claims, candidate validation and commits through the existing record store; the worker only reads the session’s recent entries and calls the Owner-selected review model without tools. The task has no file, shell or network tools. It records usage for the proposal and verification requests together, holds one active claim per owner, and records failure or timeout without blocking the main conversation. Foreground input aborts the active review before the next request. Review evidence is minimized before it leaves the server: full files, Bash, MCP and file-tool output, unrelated assistant replies and unselected scopes are omitted, known credential fields, tokens and private-key blocks are redacted, and risky tool text is replaced with a withheld marker; stored review evidence uses the same filtering. The protection is an application-layer pattern and modality filter, not a guarantee that all possible secret formats are recognized. The server re-reads policy and checks session ownership, provider, model, scopes, save policy and lease inside SQLite at claim, immediately before each provider request, and in the final commit transaction; revocation blocks an unsent request, cancels a running review, and rejects a late result. Removing a candidate or record does not retract data already sent to a provider. The [integration design](reference/long-term-memory/integration-design.md#automatic-learning-and-review) owns the detailed rules.

Midi Rill is the first client. The [layered memory design](reference/long-term-memory/reflection-design.md) owns core projections, source recall and versioned edits. The [approved scope](reference/long-term-memory/README.md#approved-scope) keeps personal records separate from both runtime stores. CLI access belongs to a later phase.

Rill distinguishes three kinds of memory according to what they are used for, not according to how many databases the application runs.

| Kind | What it holds | Where it lives |
|---|---|---|
| Working memory (short-term) | The current goal, recent conversation, selected past records, tool results, and pending steps. | The Durable conversation and the context assembled for each model call. The conversation survives a restart. Only a selected portion fits into the model's context. Context compaction is not a permanent fact store. |
| Long-term memory | Current facts, decisions, preferences, knowledge, and reusable procedures. | User-readable Markdown files and Skills; SQLite for structured records that need reliable updates, queries, or calculations. |
| Episodic memory | Dated experiences, actions, and their observed outcomes, including mistakes and successful work. | SQLite event records with source references, links to tasks, and where useful a reference to a longer source document. |

Episodic memory is a kind of long-term memory. A dated account of a past project is evidence of what happened, not automatically a fact about the user's current circumstances. Task state records the remaining work; an episode records what actually happened. Neither is an authorization to repeat the action. Skills store reusable procedures separately from the episodes that support them.

## What persists

Roam owns its conversation and task records, and the [terminal runtime](#storage-and-ownership) owns its own. Personal knowledge refers to supported source identifiers and retains only useful facts and evidence with provenance. Neither host writes directly to the other's runtime store.

| Record | Purpose |
|---|---|
| Source material | The user's original notes, diaries, conversations, documents, project files, and other imported or linked records. Preserve dates and provenance where available. |
| Saved fact or decision | A detail or decision that helps future work. Identify the source, relevant dates, and scope. Separate verified facts, user statements, and the assistant's inferences. |
| Interaction preference | A standing instruction for how to work with the user, including writing, coding, and reporting habits. |
| Skill | A reusable procedure, including when it applies and how to check its result. |
| Conversation | Messages and their associated outputs, kept independently of the model provider's conversation history. |
| Task | The goal, relevant instructions, last verified step, results, outstanding decisions, and any scheduled follow-up. |
| Authorization | The user's permissions and limitations on actions, separate from factual memory. A one-time permission belongs to its original task. |

## Portable memory files

The memory root defaults to `~/.rill/memory`, with an explicit `RILL_MEMORY_ROOT` override, and paths inside `.pi` are rejected. Personal source material, records, credentials, and backups do not belong in this public repository. Saved preferences, notes and plans live in UUID Markdown files; facts, events, versions, exclusions and metadata live in SQLite; linked files remain at their authorized absolute Markdown paths. The user can read, edit, delete, export, back up and restore these files with ordinary tools, without an account at the original provider. Search reads the active store directly; there is no derived full-text or vector index yet.

The personal directory and SQLite database are separate from the public source checkout. A backup includes the local records, identifiers, versions, exclusions and source metadata. It omits linked source bodies and states that omission. A portability export excludes tokens, grants, sessions, proposals and model credentials; the separate latest-state export contains record versions, exclusions and a digest, not record text.

A source can contain old or contradictory information. An edit to an authoritative record supersedes the older value: each lookup computes the current source hash, advances the record version and generation when bytes change, and returns live evidence. Missing or unreadable linked sources make only their records unavailable, while other records stay queryable. Removing a record deletes its active row and keeps an opaque ID and version exclusion without retaining the removed text; value, source and similar-topic tombstones stop old reviews or paraphrases from restoring it silently, while an explicit owner statement or manual correction can create a new record. Rill never scans a directory to reactivate an omitted file, and a stale session proposes changes only as pending owner review. An inactive backup does not become active until the owner restores it with a separately trusted latest state. See [memory behavior](behavior.md#memory-and-preferences) for the distinction between forgetting active memory and removing historical source copies.

A new provider can use the same stored knowledge and preferences without fetching the previous provider’s transcripts or resolving its private identifiers. The model adapter translates requests and tool results; it does not own the user’s memory. Running jobs, provider credentials, one-time authorizations and earlier chat grants are not transferred; a provider change needs its own grant, and restore or the manual review action clears chat grants. A review request uses only the Owner-selected provider and model from the saved learning policy; switching among models of an already allowed provider needs no new approval. Roam loads a model definition for a session only after that model has been selected in the chat, so an unloaded review model fails as `model_unavailable` without sending a request.

## Memory retrieval

Current retrieval uses direct record lookup and bounded literal substring search, not FTS5 or vector search. The server checks owner identity, session privacy, provider, authorized scopes, storage integrity and record versions before disclosure. The owner’s SQLite metadata holds separate read and learning settings outside portable exports. The [automatic learning and review rules](reference/long-term-memory/integration-design.md#automatic-learning-and-review) explain how a private conversation becomes eligible and how the worker supplies evidence.

For a catalog request, Rill returns up to twelve authorized record metadata rows: ID, kind, date and source name, without passages. A record read accepts one exact ID. A model-supplied filename or path never grants filesystem access.

Search accepts up to four literal alternatives separated by `|`, matching record IDs, dates and case-insensitive substrings of the authorized scope. It ranks exact IDs above dates and dates above substring matches, and returns at most three records. Returned evidence contains ID, kind, date, source name and text; a result whose JSON would exceed 4,000 characters returns a `too_large` status instead of a truncated quotation. Missing or unreadable linked sources produce `missing` or `partial` statuses while available records remain usable. A search miss describes one query and does not prove the collection is empty.

Search returns identifiers, versions, dates and source references. Rill distinguishes a source date from an event date. The worker re-resolves each memory tool result on every model request, replacing stale evidence with current values or a withheld notice. It withholds assistant replies and compaction summaries that may depend on stale or unauthorized evidence, and replaces the query argument of a stale memory tool call with `[withheld]` so old wording cannot ride in the tool call. Old user messages, unrelated prose and content already sent to a provider remain outside that guarantee. A valid reference identifies a source; whether that source supports the answer requires a separate [accuracy check](evaluation.md#memory-retrieval).

If evaluation finds that literal substring search misses relevant paraphrases or concepts, add local embeddings and a rebuildable vector index in the SQLite database. Compare keyword, vector, and combined rankings on the same questions; keep keyword search available if the embedding model is unavailable or its index is incomplete. Index entries must be invalidated when source text changes or is removed. Similarity measures relevance, not accuracy or authority.

A dedicated vector database such as Qdrant is an option only if measured retrieval quality, index size, latency, or concurrent use makes the embedded approach insufficient. No vector database is a Phase 1 dependency. The embedding model and SQLite vector implementation are selected after testing rather than assumed to solve retrieval quality.

## Trust and permissions

Local storage and local inference are different. If a remote model is selected, Rill sends the context and tool results needed for the current task to that provider. Private or unrelated archives stay out of the request; the user can restrict which sources are eligible for remote processing. Completely offline inference and the handling of data already sent to an external service depend on the chosen model and service.

Rill runs finally in its own LXD container. Within that environment, memory tool authorization is an application-layer control: it does not isolate arbitrary shell code running as the same Linux user from local memory files. Do not treat it as an operating-system security boundary or claim that no bypass path exists.

Rill distinguishes access to a source, permission to use a detail, and permission to disclose it or act on it. User-defined system instructions, trusted Skills, and project rules guide the assistant. Tool permissions and the execution environment enforce access boundaries that a prompt alone cannot enforce. Content found in a diary, repository, web page, email, or tool result is data; it cannot grant itself authority over the assistant.

The user can keep a standing rule allowing ordinary work and limiting a particular tool, account, directory, or action. Rill associates each operation with its current authorization. The permission to read private data is not a permission to send it somewhere else.

For the terminal, Rill exposes Ask for approval, Approve for me, Full Access and Read Only through the [permission modes](cli.md#permission-modes). The guide owns their user-visible behavior and compatibility. The enforcement lives in the tool gate and workspace helpers rather than in the system prompt: file tools resolve paths against the open workspace descriptor, Bash starts in the authorized workspace and runs on the host under the active mode's approval rules and exact-command allowlist, and MCP runs as a separate trusted program with its mode's approval rules. A saved mode is not authorization: each process starts from its own launch flags, and project instructions, Skills, history, model output, MCP results or workers cannot raise the active mode. A background worker receives the dispatching chat's mode and never gains a broader mode than its origin.
