# Rill agent

[Rill execution](src/execute.ts) builds workspace tools from current grants. The [local execution path](src/local-execute.ts) runs a saved or stateless local turn in the current process with Pi agent-core's `runAgentLoop` in [local-turn.ts](src/local-turn.ts), native Pi `SessionManager` files in [local-session.ts](src/local-session.ts), and [local context and compaction](src/context.ts). The [Durable conversation adapter](src/conversation.ts) opens a Pi Durable Harness, prepares the current Rill prompt and tool extension, and submits input to a native conversation for the explicit app-server daemon. Both paths share [project instructions, Skills and MCP](src/resources.ts), [workspace restrictions](../tools/README.md), the permission gate and turn reports. The [runtime flow](../../docs/architecture.md#runtime-flow) explains the model loop, compaction, cancellation and storage.

## Session history

[Session views](src/session.ts) and [local session storage](src/local-session.ts) project history for the terminal. Local JSONL keeps native Pi entries plus Rill's `rill.turn` outcome; Durable uses its transcript records. Rill retains older Skill and history tool results for local display and replaces them with omission notices in later provider context. The [terminal guide](../../docs/cli.md#saved-sessions) describes opening a conversation and inspecting older records.

## Compaction

Local compaction uses Pi's `generateSummaryWithUsage`, `findCutPoint` and `convertToLlm` through [context.ts](src/context.ts); daemon compaction uses Pi Durable. Both retain original entries and let Rill supply the current prompt and context limits for the actual request. The optional [history tool](src/history.ts) searches bounded prior user text from the same conversation. See [context and compaction](../../docs/cli.md#context-and-compaction).

## Saved tasks

[Task commands](src/task.ts) create and inspect native tasks and their owned worker conversations in the explicit daemon. The [task phase](src/task-phase.ts) calls the native conversation and commits the result of [independent verification](src/task-evidence.ts). Follow the [recovery sequence](../../docs/architecture.md#recovery-after-a-process-exits) before adding an external operation.

Conversation names, fork boundaries and manual compaction use native local sessions in [local-session.ts](src/local-session.ts) and the Durable runtime in daemon mode. The [branch guide](../../docs/cli.md#branches-and-exports) describes the history a child receives.
