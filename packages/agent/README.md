# Rill agent

[Conversation execution](src/conversation.ts) opens a Pi Durable Harness, prepares the current Rill prompt and tool extension, and submits input to a native conversation. The [workspace entry point](src/execute.ts) builds tools from the current grants. The [runtime flow](../../docs/architecture.md#runtime-flow) explains the model loop, compaction, cancellation and storage.

## Session history

[Session views](src/session.ts) project the Durable transcript for the terminal. Rill retains older Skill and history tool results for local display and replaces them with omission notices in later provider context. The [terminal guide](../../docs/cli.md#saved-sessions) describes opening a conversation and inspecting older records.

## Compaction

Pi Durable stores the summary and retains original entries. Rill supplies the current prompt and [context limits](src/context.ts) for the actual request. The optional [history tool](src/history.ts) searches bounded prior user text from the same conversation. See [context and compaction](../../docs/cli.md#context-and-compaction).

## Saved tasks

[Task commands](src/task.ts) create and inspect native tasks and their owned worker conversations. The [task phase](src/task-phase.ts) calls the native conversation and commits the result of [independent verification](src/task-evidence.ts). Follow the [recovery sequence](../../docs/architecture.md#recovery-after-a-process-exits) before adding an external operation.

Conversation names, fork boundaries and manual compaction use the same [Durable runtime](../../docs/architecture.md#runtime-flow). The [branch guide](../../docs/cli.md#branches-and-exports) describes the history a child receives.
