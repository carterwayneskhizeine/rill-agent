# Architecture

Rill runs its own TypeScript agent harness for one person on one machine. The harness controls each model request, tool call and decision to continue or stop. It has its own executable and does not launch the Pi CLI. The [roadmap](phase.md) describes how to build and test it. The [terminal guide](cli.md) covers the executable available today.

## Runtime flow

![Both terminal clients use one turn entry point. Rill locks and restores a saved session, discovers authorized MCP tools, checks each request and feeds paired tool results back into the next request. A saved task records each file change before and after the write, and a new process checks the recorded changes before it resumes the task.](assets/runtime-flow.svg)

### One turn

1. The terminal client passes its prompt and current tool grants to [the shared turn entry point](../packages/agent/src/execute.ts). The entry point locks a saved session before reading its latest active history and model. A stateless turn starts empty. On every turn the [resources module](../packages/agent/src/resources.ts) loads trusted workspace project instructions and discovers Skills from the current authorized directories. It reads these files again rather than restoring them from history.
2. Rill selects a catalog model, binds its provider key and exposes the tools granted for this turn, including the Skill tool when at least one Skill is discovered and any [local MCP tools](#local-mcp-calls) verified for this turn. Before each reply request Rill assembles the current system instructions, tool declarations, active history and current turn. The system text includes the authorized workspace path when present, the base instructions, any loaded project instructions, Skill metadata and, when the user selected one, that Skill body. The [context policy](cli.md#context-and-compaction) can spend one call on a summary of earlier turns. Rill checks that both the summary request and the resulting reply request fit their budgets.
3. The harness emits separate text and visible thinking updates, tool states, token counts and compaction progress. Only a completed response can start tools. Rill checks the entire batch before dispatch. Pi runs tools sequentially and pairs each result with its call. An execution failure blocks later calls in the batch. Results return to the next budget check.
4. The [file operations](../packages/tools/src/workspace.ts) read back writes and edits. Bash reports the sandboxed command's exit code. A failed or denied tool makes the turn unsuccessful even if a later model reply says the work succeeded. A clean stop alone cannot establish that the model solved the user's task. The [acceptance checks](harness-acceptance.md#coding-and-compaction) inspect the files and rerun the tests independently.
5. A saved session records messages as the turn runs. The entry point appends the outcome and metrics and releases the lock before emitting the final event. `rill model` streams text to stdout and sends [turn diagnostics](cli.md#reading-the-result) to stderr. `rill chat` uses the events to update the transcript, tool results and footer. After a successful chat turn, chat may send one optional suggestion request with the selected model, recent conversation text only and no tools; it never changes the saved session or holds its lock. The [suggested next message](cli.md#suggested-next-messages) stays in the editor until the user sends it.

### Interruption and recovery

Ctrl+C signals the provider and tools to stop. Chat also accepts Esc and waits for cleanup before accepting the next turn. A partial stream can leave text on screen. Rill excludes incomplete assistant messages and unanswered prompts from the next request. Completed tool effects can survive a failed turn. Rill disables provider retries and never dispatches a saved call on restart.

[Session recovery](../packages/agent/README.md#session-history) requires a recorded outcome and an intact history. Inspect the workspace before asking for another change. A new request with new permissions can change the same file again. A [saved task](#saved-tasks) adds the record that such a recovery needs: it tells a new process which file changes completed.

## Implementation boundaries

Rill chooses the model, tools, permissions and checks for each turn. The [system prompt module](../packages/agent/src/system-prompt.ts) gives Rill a stable assistant identity across providers. Turn execution and the chat context estimate use the same [prompt builder](cli.md#main-conversation-prompt). Summaries and next-message suggestions use their own instructions. Rill also decides which messages to keep, where to store them and when a turn has succeeded or failed. Use public npm exports, options and hooks from Pi or other established libraries for the underlying mechanisms. Rill runs without starting the Pi CLI or loading a personal Pi profile, extensions or memory.

| Component | Public API and Rill policy |
|---|---|
| Model access | The [adapter](../packages/ai/src/pi-model.ts) reads the catalog through `builtinModels()` and binds the selected model, provider key, cancellation signal and session ID. It passes each transcript to `@earendil-works/pi-ai` through `streamSimple`. Pi AI handles provider protocols and returns text deltas, usage and stop reasons. The caller supplies system messages, history and tool declarations. |
| Provider settings | The adapter uses Pi AI’s public `getProvider` and `getSupportedThinkingLevels` with the same catalog used for streaming. It passes the selected reasoning level to `streamSimple`. Replies and summaries share a connection for one turn. A suggestion opens a new connection. The [credential reader](../packages/ai/src/auth.ts) resolves the key at each open and exposes only source labels to selectors. |
| Agent loop | [Rill's turn](../packages/agent/src/turn.ts) supplies the system message, executable tools and model stream to `runAgentLoop` from `@earendil-works/pi-agent-core`. Pi dispatches tools and pairs results. Rill validates raw arguments with `@earendil-works/pi-schema` and uses `beforeToolCall` and `finishTurn` to enforce refusals and cancellation. |
| Workspace tools and grants | Rill calls `createReadTool`, `createWriteTool`, `createEditTool` and `createBashTool` from `@earendil-works/pi-coding-agent`. [Rill operations](../packages/tools/README.md) restrict access to the selected workspace, verify saved files and run approved commands under Bubblewrap. [The workspace entry point](../packages/agent/src/execute.ts) returns the current `write` and `commands` grants with the tools. Chat prepares them once from launch flags and sends the same tools on every turn; a saved session never restores them. |
| Sessions | The [session adapter](../packages/agent/src/session.ts) uses Pi coding-agent’s `SessionManager` for JSONL storage, discovery, model selection history and reconstruction with `buildSessionProjection()`. Rill chooses the directory and which messages the next turn receives. The optional [history tool](cli.md#context-and-compaction) reads a snapshot of the locked session. Pi provides storage and projection. Rill limits which past messages a model can retrieve because only the current process can grant access. |
| Context and compaction | The [context policy](../packages/agent/src/context.ts) uses Pi AI token estimates in agent-core’s `convertToLlm` hook. Rill protects the entire current turn and checks the budget for both summaries and replies. Pi coding-agent [summarizes and restores earlier turns](../packages/agent/README.md#compaction). The same exported limit and snapshot functions give the chat status its context-window and input-budget percentages, including after compaction, model selection and session restore. |
| Project instructions and Skills | The [resources module](../packages/agent/src/resources.ts) calls `parseFrontmatter<SkillFrontmatter>` from `@earendil-works/pi-coding-agent` on bounded text and uses Pi’s `Skill` type for names, descriptions and paths. Rill validates the parsed values, applies [trust and discovery rules](cli.md#project-instructions-and-skills) and sends source labels to the model. The [Skill tool](../packages/agent/src/skill-tool.ts) checks the current file on each call, including before reading a bundled resource. It follows the same permission and cancellation rules as other tools. The [Pi API comparison](reference/pi/README.md#skill-discovery-and-trust) explains the limits of the public loaders. |
| Local MCP tools | The [MCP module](../packages/agent/src/mcp.ts) uses [Pi MCP](reference/pi/README.md#local-mcp-client) for transport and protocol handling. Rill limits discovery, checks the configured allowlist, validates declarations and presents each authorized tool as an agent-core `AgentTool`. |
| Single-turn terminal | The [launcher](../rill) starts the [single-turn client](../packages/cli/src/terminal.ts) in Node. The client parses arguments, formats the shared events for streams and signals cancellation. |
| Message rendering | The [chat view](../packages/cli/src/chat-view.ts) uses Pi coding-agent’s public `UserMessageComponent` with Rill’s white background and `AssistantMessageComponent` with a filtered snapshot of each reply. The [tool view](../packages/cli/src/tool-view.ts) supplies display functions to `ToolExecutionComponent` and passes the successful edit result’s diff to `renderDiff`. Pi provides the clickable regions. The bundled dark theme needs no watcher or Pi profile. The [turn loop](../packages/agent/src/turn.ts) and session replay use the same tool result fields. |
| Interactive terminal | The [chat client](../packages/cli/src/chat.ts) submits prompts, selects a local session or a catalog model, and forwards cancellation. It prepares launch-time workspace grants and updates the footer from the turn events, model metadata and saved session. The [view](../packages/cli/src/chat-view.ts) uses public `@earendil-works/pi-tui` exports for input and rendering. `TuiAltScreen` and `ProcessTerminal` handle mouse dispatch, scrolling, redraws, resizing and terminal modes. `Editor` and `CombinedAutocompleteProvider` handle multiline input and slash commands; a small `Editor` subclass draws the prompt and suggestion placeholders while leaving the editor’s input handling intact. `Input` and `SelectList` handle choices. `Container`, `Text`, `Markdown` and `Loader` display the conversation and live status. The [brand](../packages/cli/src/brand.ts) renders the mark and version, and the [status module](../packages/cli/src/status.ts) formats the footer. `matchesKey`, `isKeyRelease` and `stripTerminalSequences` handle keys and remove terminal escapes from displayed content. |
| Suggested next message | The [suggestion module](../packages/agent/src/suggestion.ts) builds a single user message from the most recent turns without tools or a system prompt, then sends one bounded request through the selected model adapter after a clean turn and lock release. It uses Pi AI’s context normalization and token estimator for the input cap, aborts on timeout or scope change, and rejects failed, malformed, overlong or stale answers. The result belongs only to the terminal UI; sending it is an ordinary user turn, and its usage is reported apart from the saved turn. |
| Saved tasks | Rill's own [task store](../packages/agent/src/task-store.ts) and [task runner](../packages/agent/src/task.ts) record each attempt of a task. One attempt runs through the same turn entry point and the same Pi APIs as the rows above. [Saved tasks](#saved-tasks) explains the records and names what Rill wrote, what it reused and what it only referenced. |

The [terminal source comparison](reference/README.md#terminal-layout-and-provider-selection) explains which interactions come from Pi and MiniMax Code. A separate Pi TUI `Input` renders a fixed prompt while the user types a key. The field never submits to the chat editor. The [credential writer](../packages/ai/src/auth.ts) opens the directory without following links and checks ownership. It locks before reading, rejects linked files and replaces the file by renaming a synchronized private temporary file in the same directory. A competing writer gets an error and can retry from fresh data.

The [Letta Code example](reference/README.md#additional-design-references) shows how to keep model access separate from turn policy. When a public API cannot enforce a required behavior, keep the smallest possible adapter and document the gap. Preserve the source attribution, license, notices and relevant tests for any adapted code.

The [diagnostics](evaluation.md#harness-checks) include counts and result codes. A saved conversation can also contain prompts and file contents. Keep [session files](cli.md#saved-sessions) private.

## Local MCP calls

The Model Context Protocol (MCP) lets a client discover operations and ask a server to perform them. The **client** in Rill owns the connection. The **server** is the trusted program that implements the operations. The **transport** carries protocol messages between them. With stdio, Pi writes requests to the child’s standard input and reads replies from its standard output. A **tool schema** describes the arguments the server accepts, including which fields are required.

1. Both terminal clients read the [explicit configuration](cli.md#local-mcp-tools) once at launch. For each turn, `executeTurn` opens a fresh connection after checking the session, model selection and requested Skill. Rill intersects the discovered names with the launch grants and keeps the mapping from model names to server names for that turn.
2. Pi AI sends the allowed declarations with the request. A model may request a tool by its namespaced name. `runTurn` checks the entire batch against the active tools, raw argument sizes, schemas and any user call budget before Pi agent-core dispatches calls in order.
3. The adapter sends the original name and arguments through `callTool`. Pi matches the server reply to the protocol request. Agent-core pairs the bounded result with the model’s tool call ID. The next budget check includes that tool message. Rill ignores server startup instructions and tool-list change notifications. A result enters conversation history as data and cannot add a grant.
4. An unknown outcome stops the loop after pairing the batch. The harness closes the connection and releases the session lock before returning control to the terminal. A later turn can use the recorded result as evidence, but never dispatches a saved call.

## Saved tasks

The [terminal guide](cli.md#saved-tasks) owns the commands, flags, states and exit codes. This section explains the records behind them: what a task file holds, how a file change is recorded, who may write to a task, how Rill continues a task after a process exits, and how a task is judged complete.

### Task, attempt and session

A task is the owner's goal with the workspace and the check that decide when the goal is reached. An attempt is one execution of the goal by one process. Each `rill task run` or `rill task resume` that reaches the model creates a new attempt, and a new attempt never changes the records of an earlier one.

```mermaid
flowchart LR
    subgraph task["Task file · one task"]
        header["Task header<br/>ID, request ID, goal, workspace, check"]
        a1["Attempt 1<br/>owner, session ID, records, outcome"]
        a2["Attempt 2<br/>owner, session ID, records, outcome"]
        header --> a1
        header --> a2
    end
    subgraph session["Session file · the transcript"]
        text["Prompts, model text, tool results"]
    end
    a1 -- "session ID" --> text
    a2 -- "continues the same session" --> text
```

Rill saves each task as one append-only file and derives the task's state from its records on every read. No record stores the state itself.

| Record | What it holds |
|---|---|
| Task header | Format version, task ID, request ID, goal, resolved workspace, working directory and check. It is the first line of the file. |
| `started` | The attempt number and its owner: process ID, process start time and the boot ID of the machine. |
| `session` | The ID of the session that holds this attempt's transcript. It is written when the session opens, before the first model request. |
| `effect` | One `write` or `edit` on a file, recorded twice: as `intent` before the file changes and as `saved` after the saved file was read back. Both records hold the path, the name of the temporary file, a hash of the file's earlier content and a hash of the intended content. |
| `call` | One `write`, `edit`, Bash or MCP call, recorded when it ends with its status and, for Bash, its exit code. An MCP call is also recorded when it starts. A call that was refused before it ran leaves no record, and read-only tools are not recorded. |
| `settled` | The checked result of an effect or MCP call whose own record was missing or unknown: applied, not applied or unknown. |
| `accepted` | The owner's decision to continue past one unknown result with `--accept-unknown`. |
| `cancel` | The owner's request to stop the task. |
| `finished` | The attempt's outcome, its reason, the check result and a turn summary: request and tool counts, token use and elapsed time. |

The task file holds no provider key, no tool output and no model text. The transcript stays in the linked session file, which a later attempt opens and continues instead of keeping a second copy.

### Recording a file change

A tool call that passes the batch checks reaches the [task runner](../packages/agent/src/task.ts) before it runs, and the runner records it:

1. Before an MCP tool runs, the runner saves a `call` record marked as started. For `write` and `edit`, the [file operations](../packages/tools/README.md) hand the runner the intended content, a hash of the target's current content and the name of the temporary file, before that temporary file exists. The runner saves the `intent` record.
2. The tool runs. `write` and `edit` write a temporary file next to the target, rename it over the target and read the target back. When the bytes match, the runner saves the `saved` record. From then on the change counts as applied.
3. When the tool call has ended, the runner saves a `call` record with its status.

A tool call that the batch checks refused never reaches the runner, so it leaves no record. For example, when one call in a batch fails, the calls after it are skipped.

A Bash call is recorded only at the third step. It runs in the [Bash sandbox](cli.md#workspace-tools) with a read-only view of the workspace, no network and a private temporary directory, so it cannot leave a change that recovery would need to check.

A process can exit between any two of these steps, because no local record can make a file change atomic. Recovery therefore reads the file instead of trusting the record.

| Where the process exited | The file on disk | What a later `resume` records |
|---|---|---|
| Before the `intent` record | Unchanged. | Nothing. There is no change to check. |
| After `intent`, before the rename | Unchanged. A temporary file may remain next to it. | Not applied. Recovery removes the temporary file, and the next attempt can make the change. |
| After the rename, before `saved` | Holds the intended content. | Applied. The change is not made again. |
| After `saved`, before the attempt's `finished` record | Holds the intended content. | The change is already recorded as applied. `resume` runs the check and completes the task without a model request when it passes. |
| At any point, when the file holds neither the earlier nor the intended content, or cannot be read | Changed by another person or program, or unreadable. | Unknown. Recovery changes nothing in the workspace, and only `--accept-unknown` starts the next attempt. |

### States of a task

```mermaid
stateDiagram-v2
    [*] --> pending: create saves the goal
    pending --> running: run starts attempt 1
    running --> running: a second process is refused
    running --> complete: the turn ends and the check passes
    running --> failed: the check does not pass, or Rill refuses the turn
    running --> unverified: the turn ends and the task has no check
    running --> unknown: a change or MCP call cannot be verified
    running --> interrupted: Ctrl+C stops the turn, or the process exits
    interrupted --> complete: resume finds the work done and the check passes
    interrupted --> running: resume checks the earlier changes and starts the next attempt
    interrupted --> unknown: resume finds a change it cannot verify
    failed --> running: resume starts the next attempt
    unverified --> running: resume starts the next attempt
    unknown --> unknown: resume ends with the same result
    unknown --> running: resume with --accept-unknown starts the next attempt
    pending --> cancelled: cancel
    running --> cancelled: cancel
    interrupted --> cancelled: cancel
    failed --> cancelled: cancel
    unverified --> cancelled: cancel
    unknown --> cancelled: cancel
    complete --> [*]
    cancelled --> [*]
```

A normal run goes from `pending` through `running` to `complete`, `failed` or `unverified`. A process exit moves the task to `interrupted`, and `resume` continues it in `running` or ends it as `complete` or `unknown`. `cancel` ends a task from any state except `complete`; `complete` and `cancelled` are final.

### Recovery after a process exits

Every command derives the state from the records and from the owner's liveness, by the first rule that applies:

1. A `cancel` record makes the task `cancelled`, once no attempt is still running.
2. An attempt with no `finished` record makes the task `running` while its owner process exists, and `interrupted` once that process is gone.
3. A file change or MCP call that is still unknown and not accepted makes the task `unknown`.
4. Otherwise the latest attempt's outcome is the state of the task.

So an unknown file change shows as `interrupted` while its attempt has no `finished` record, and as `unknown` after `resume` ends that attempt.

`resume` on an `interrupted` task works in this order:

1. It waits for the linked session lock when a session file exists. It removes temporary files left by the earlier attempt and runs the granted check command, if the task specifies one.
2. It takes the task lock and checks whether the task was cancelled, another process took over, or the task record changed. It then reads the files needed to settle unresolved changes and verify `--expect`, using the same observation when both checks name the same path. An unreadable file yields an unknown settlement with a null observation and a reason. A missing file and a matching known hash can each provide evidence for a settlement.
3. While holding both locks, Rill uses those observations to repair missing tool results and append the task records. A write that reached its `saved` record uses the recorded read-back for session repair. A prompt that received no reply is left out of later requests, and the repaired turn closes with an error outcome. The task append ends the earlier attempt and, when appropriate, claims the next attempt. A passing check can complete the earlier attempt without a model request. An unknown change without `--accept-unknown` ends the attempt as `unknown` with exit status 1 and no new attempt.
4. The next attempt continues the earlier attempt's session. Its prompt repeats the goal, lists the outcome of every earlier attempt and each change that was interrupted or not verified, and asks the model to read the current files before changing them. When the earlier session file was never written, the attempt starts a new session.

The final file reads happen after the lock waits and the check command, before session repair and the task append. The locks coordinate Rill processes. External programs can still change files after they are read. Session repair and the task append write separate files. If a process exits between those writes, the repaired tool results describe what was observed at the time and a later recovery checks the task again.

An MCP call that returned no result cannot be checked afterward, because Rill cannot ask the server what happened. The runner records it as unknown at once when the call times out, loses its connection or is aborted, and a call that was recorded as started and never as ended stays unknown after a crash. It stays unknown until the owner accepts it.

`resume` on a `failed` or `unverified` task runs the same comparison for results that are still unknown and then starts the next attempt. On an `unknown` task it starts the next attempt only with `--accept-unknown`. Without the flag it saves a comparison that now verifies a file, reports `unknown` again and exits with status 1: the attempt's outcome stands in its `finished` record.

Rill never starts an attempt by itself. Only the owner's `run` starts the first attempt and only `resume` starts the next one, so a task that keeps failing cannot restart in a loop.

### Who may write to a task

One process owns a task at a time. Each update takes the lock of the task file, reads the records, decides what to append, checks that the lock is still its own and appends with a flush to disk. The [task store](../packages/agent/src/task-store.ts) owns this step.

The runner adds one rule: a process may append only while the latest attempt is its own and has no outcome. A process that was stopped while another one took the task over loses at its first late append. The same check runs before every write to the session, so a late model reply cannot fork the session that the new owner continues.

The same holds when a record cannot be written, for example because the task file became unreadable. The calls that remain in the batch are refused and the turn ends with that reason, so no further change follows a change that has no record.

A `cancel` record waits for the owner's answer. It blocks every other append until the running process ends the attempt as `cancelled`. When the attempt's process is already gone, the `cancel` command ends the attempt itself and leaves its interrupted file changes unchecked.

### How a task is judged

The model's text, the stop reason and the process exit code never complete a task. After the turn ends, Rill's own code runs the check on the files as they are: a comparison of each expected file with its expected content, then the check command, which must exit with status 0. The attempt's outcome is decided in this order:

1. A recorded cancel makes it `cancelled`.
2. An attempt that Rill could not start, or that lost the task to another process, makes it `failed`.
3. A turn stopped by Ctrl+C makes it `interrupted`.
4. A file change or MCP call that could not be verified makes it `unknown`, whatever the check says. This includes an MCP call that returned no result.
5. A turn that the batch checks of the [turn](#one-turn) refused before the tools ran makes it `failed`.
6. Otherwise the turn has ended, normally or with an error such as a failed tool or a provider failure, and the check decides: `passed` when it passes, `failed` when it does not pass, and `unverified` when the task has no check.

A tool error that the model saw and worked around does not decide the outcome. The model can read a file that does not exist yet, receive the error and write the file next; the check then verifies the file. An error that ends the turn for another reason, such as a provider failure, leaves the outcome to the check in the same way.

### Storage and format changes

The [terminal guide](cli.md#task-storage) owns the location and limits of the task files. Rill appends each record with one write and flushes it to disk.

A crash can cut the last record short, even inside a character that takes several bytes. The reading commands wait 200 ms for a writer that may still be appending, then report the file as damaged and change nothing. The next writer first copies the incomplete bytes to a `.torn-` file next to the task file, then removes them from the task file and appends after the last complete record. A complete record with bytes that are not valid text, and a file with no complete record at all, are left as they are.

The header's format version decides how a file is read. Rill refuses a newer version and leaves the file unchanged. An older version is read through the upgrade registered for its format. Reading upgrades the records in memory and leaves the file as it is. The first append rewrites the file in the current format, after Rill has copied the original bytes to a `.vN` backup next to it. When no upgrade exists for that version, or when an upgrade fails, Rill refuses the file and leaves it as it was. Format 1 is the first format, so no upgrade is registered yet.

### What Rill wrote, reused and referenced

| Part | Source |
|---|---|
| Task file, lock and derived state | Rill's own code in the [task store](../packages/agent/src/task-store.ts). It uses no storage library and no lock library: sessions are already JSONL files under `~/.rill`, and tasks use the same kind of storage, with their own lock directory. |
| Record validation | Pi Schema, which Rill already uses for tool arguments. Every record is checked before it is written and again when it is read. |
| Claiming an attempt, the records around tool calls, recovery, the check and the prompts | Rill's own code in the [task runner](../packages/agent/src/task.ts) and the [cancel command](../packages/agent/src/task-cancel.ts). |
| Running one attempt | Reused unchanged from [one turn](#one-turn): the shared turn entry point with Pi agent-core, the Pi coding-agent tools and `SessionManager`. |
| Hooks for the records | Rill's additions, each optional so that `rill model` and `rill chat` behave as before: `WriteHooks` in the [tools](../packages/tools/README.md), `ToolJournal` in the [turn](../packages/agent/src/turn.ts), and `onOpen` and `beforeSessionWrite` on the session. |
| Repair of an interrupted session | Rill's own code in the [session adapter](../packages/agent/README.md#session-history), writing through Pi's `SessionManager`. |

No Pi package provides the record format, the ownership rule or the recovery. Rill wrote them after studying four harnesses; the table names what each one contributed to the design. Rill does not import their code.

| Mechanism | Reference | What Rill took from it |
|---|---|---|
| Save the intent before an effect and the outcome after it | [Pi Durable](reference/pi-durable/README.md#42-task-state-machines-the-effect-sandwich-and-crash-recovery), [Batty](reference/batty/README.md#41-durable-state-restart-recovery-and-duplicate-prevention) | Two records around each file change. Pi Durable asks a task definition to commit a checkpoint around its effect; Rill saves hashes and then checks the file itself. |
| A task separate from each attempt, with an unknown outcome instead of a guess | [Orca](reference/orca/current-reading.md#3-recovery-fencing-and-duplicate-suppression), [GSD Pi](reference/gsd-pi/README.md#47-verification-attempts-recovery-and-liveness) | One `finished` record per attempt and the `unknown` state. Rill does not choose between "never ran" and "ran twice" when it cannot tell. |
| A submission identifier compared with the content | [Pi Durable](reference/pi-durable/README.md#72-what-phase-3-can-reuse-or-learn), [Orca](reference/orca/current-reading.md#request-receipts-and-mutation-idempotency) | The same content under the same request ID returns the same task; the same ID with other content is refused and writes nothing. |
| One owner, with a stale owner stopped from writing | [Orca](reference/orca/current-reading.md#consumer-generations-and-delivery-fences), [GSD Pi](reference/gsd-pi/README.md#47-verification-attempts-recovery-and-liveness) | Every append checks that the writer still owns the latest unfinished attempt, before the task file and before the session. |
| Completion by the host's own check, not by a report | [GSD Pi](reference/gsd-pi/README.md#47-verification-attempts-recovery-and-liveness), [Orca](reference/orca/current-reading.md#not-worth-copying-for-rill) | Rill runs the check in its own code after the turn. A model that says it is done completes nothing. |
| A task linked to its own session instead of a copy of the transcript | [Batty](reference/batty/README.md#phase-3-task-records-recovery-and-background-work) | A `session` record with the session ID. The task file stays small and holds no tool output. |

## Product integrations

A delegated coding agent receives a scoped task and returns evidence for Rill to check. Rill retains control of the parent task. The [long-term integration goal](../README.md#long-term-goal-connect-rill-to-other-products) also allows an MCP server to expose selected Rill operations under the same permission checks.

## Memory architecture

The following memory design is for later personal assistant work, not the independent harness. Revisit storage choices when that work begins.

Rill distinguishes three kinds of memory according to what they are used for, not according to how many databases the application runs.

| Kind | What it holds | Where it lives |
|---|---|---|
| Working memory (short-term) | The current goal, recent conversation, selected past records, tool results, and pending steps. | Rill session and the context assembled for each model call. Rill's session history can survive a restart; only a selected portion fits into the model's context. Context compaction is not a permanent fact store. |
| Long-term memory | Current facts, decisions, preferences, knowledge, and reusable procedures. | User-readable Markdown files and Skills; SQLite for structured records that need reliable updates, queries, or calculations. |
| Episodic memory | Dated experiences, actions, and their observed outcomes, including mistakes and successful work. | SQLite event records with source references, links to tasks, and where useful a reference to a longer source document. |

Episodic memory is a kind of long-term memory. A dated account of a past project is evidence of what happened, not automatically a fact about the user's current circumstances. Task state records the remaining work; an episode records what actually happened. Neither is an authorization to repeat the action. Skills store reusable procedures separately from the episodes that support them.

## What persists

The harness saves session history, turn outcomes and [saved tasks](#saved-tasks). The remaining records below describe the planned personal assistant.

| Record | Purpose |
|---|---|
| Source material | The user's original notes, diaries, conversations, documents, project files, and other imported or linked records. Preserve dates and provenance where available. |
| Saved fact or decision | A detail or decision that helps future work. Identify the source, relevant dates, and scope. Separate verified facts, user statements, and the assistant's inferences. |
| Interaction preference | A standing instruction for how to work with the user, including writing, coding, and reporting habits. |
| Skill | A reusable procedure, including when it applies and how to check its result. |
| Conversation | Messages and their associated outputs, kept independently of the model provider's conversation history. |
| Task | A [saved task](#saved-tasks) stores the goal, workspace, check and the checked result of each attempt. Relevant instructions, outstanding decisions and scheduled follow-ups belong to the planned personal assistant. |
| Authorization | The user's permissions and limitations on actions, separate from factual memory. A one-time permission belongs to its original task. |

## Portable memory files

The user chooses where their records are stored. Personal source material, records, credentials, and backups do not belong in this public repository. Imported data and saved memory have a documented layout; the user can read, edit, delete, export, back up, and restore them with ordinary tools, without an account at the original provider. The later memory design uses Markdown for authoritative narrative facts, preferences, and notes, and SQLite for authoritative structured records and episodes. A configurable personal knowledge directory can contain an index of topics, personal notes, project notes, and Skills. SQLite stores dated events and structured data; [saved tasks](#saved-tasks) are stored as files by the task store. The search index is derived from the active records. Each datum has one authoritative home. For example, use SQLite to calculate totals from structured transactions, not estimates from vector search or from a separately maintained prose total. Markdown may link to the query or report rather than duplicate the ledger.

The personal directory and SQLite database are separate from the public source checkout. A backup includes the authoritative files and database, identifiers and source references needed to interpret them, and records of user corrections or removals. The search index can be rebuilt after a restore. The memory design does not require a separate memory server.

Rill can reference sources already on the machine instead of duplicating every project or document. A reference records where the source is and can report that it is missing. A portable export includes or describes the source material needed to make its saved knowledge usable. The export states what is not included, particularly credentials and external service data that must be connected again.

A source can contain old or contradictory information. An edit to the authoritative record supersedes an older value. Rill reconciles file edits and removals with its record identifiers before retrieval and write-back, discards stale search entries, and tracks necessary removal markers without retaining the removed text in the markers. A stale session or older source must not write a corrected or deleted entry back into active memory. An inactive backup does not become active until the user restores it. See [memory behavior](behavior.md#memory-and-preferences) for the distinction between forgetting active memory and removing historical source copies.

A new provider can use the same stored knowledge and preferences without fetching the previous provider's transcripts or resolving its private identifiers. The model adapter translates requests and tool results; it does not own the user's memory. Running jobs, provider credentials, and one-time authorizations are not automatically transferred as active permissions.

## Memory retrieval

The later memory design evaluates SQLite FTS5 for full-text search alongside direct file and structured-record lookup. Before retrieving a result, Rill limits the search to the sources, projects, record types, and dates appropriate to the task. It checks record existence, current version, and access again before giving the model the details.

For questions about the collection, Rill returns a paginated directory of available scopes, files, titles and record counts. Rill reads a passage by its record ID or by selecting a file from the active index. A model-supplied filename never grants filesystem access.

For questions about a person, Rill searches eligible records across scopes by default. An explicit scope narrows that search. Rill ranks direct evidence above directory entries, checks Chinese substrings and mixed-language names, and tries a limited number of alternate terms when exact matches fall short. Rill limits both the number of passages and their combined size. A search miss describes one query and cannot establish that the collection is empty.

Rill opens full records only when needed and retrieves surrounding events when chronology matters. Exact identifiers, dates and structured values support direct lookup without model calls. This follows the retrieval pattern in [Claude-Mem](reference/claude-mem/README.md) without requiring its worker.

Search returns identifiers, revisions, dates and source references. Rill distinguishes a file modification date from the date of an event. It checks references against evidence supplied for the current question and rechecks revisions before retaining an answer. A valid reference identifies a source. Whether that source supports the answer requires a separate [accuracy check](evaluation.md#memory-retrieval).

If those tests show that keyword search misses relevant paraphrases or concepts, add local embeddings and a rebuildable vector index in the SQLite database. Compare keyword, vector, and combined rankings on the same questions; keep keyword search available if the embedding model is unavailable or its index is incomplete. Index entries must be invalidated when source text changes or is removed. Similarity measures relevance, not accuracy or authority.

A dedicated vector database such as Qdrant is an option only if measured retrieval quality, index size, latency, or concurrent use makes the embedded approach insufficient. No vector database is a Phase 1 dependency. The embedding model and SQLite vector implementation are selected after testing rather than assumed to solve retrieval quality.

## Trust and permissions

Local storage and local inference are different. If a remote model is selected, Rill sends the context and tool results needed for the current task to that provider. Private or unrelated archives stay out of the request; the user can restrict which sources are eligible for remote processing. Completely offline inference and the handling of data already sent to an external service depend on the chosen model and service.

Rill distinguishes access to a source, permission to use a detail, and permission to disclose it or act on it. User-defined system instructions, trusted Skills, and project rules guide the assistant. Tool permissions and the execution environment enforce access boundaries that a prompt alone cannot enforce. Content found in a diary, repository, web page, email, or tool result is data; it cannot grant itself authority over the assistant.

The user can keep a standing rule allowing ordinary work and limiting a particular tool, account, directory, or action. Rill associates each operation with its current authorization. The permission to read private data is not a permission to send it somewhere else.
