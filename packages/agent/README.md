# Rill agent loop

Both terminal clients submit prompts through the [shared entry point](src/execute.ts) and display its events. The [model adapter](../ai/src/pi-model.ts) binds the selected model and credential for the turn. Rill passes that adapter to the [loop](src/turn.ts) and checks each completed batch before execution. See the [terminal guide](../../docs/cli.md) for runnable examples and the active limits.

Rill uses the public `runAgentLoop` export of `@earendil-works/pi-agent-core` for one turn. The event callback checks the assistant's entire batch against Pi Schema before dispatch. The `beforeToolCall` hook enforces denials and skips calls after a failure. On cancellation, `finishTurn` stops further model requests after Pi has paired the remaining calls with errors. An optional `ToolJournal` lets a caller record each tool call before and after execution; without one the loop behaves as before.

## Session history

For a [saved conversation](../../docs/cli.md#saved-sessions), the [session adapter](src/session.ts) holds a `proper-lockfile` lock from before opening the file until the final append. Pi supplies the entry tree and storage. Rill checks that the file ends on a complete line, that entries form a single chain and that the last turn recorded its outcome. A hard interruption can leave the effects of a tool uncertain, so Rill refuses to continue an unfinished turn.

The loop saves each user message, validated assistant call, paired tool result and completed answer as Pi emits them. A Pi context edit excludes an unanswered prompt from future requests while retaining the original record. Rill records the turn ID and stop reason in a custom entry outside model context. The next request places the restored conversation after the current system instructions and tool declarations. Only new calls count against the turn limits.

## Saved tasks

The [task store](src/task-store.ts) and the [task runner](src/task.ts) implement [saved tasks](../../docs/architecture.md#saved-tasks); the [terminal guide](../../docs/cli.md#saved-tasks) owns the commands. This page lists what the package adds to the shared entry point for them.

The runner reaches the turn through three optional additions to the shared entry point. `session.onOpen` gives it the session ID before the first model request. `session.beforeSessionWrite` runs before each write to the linked session and stops a process that no longer owns the attempt. `toolJournal` supplies the calls before and after each tool. `rill model` and `rill chat` pass none of them.

`withSessionRepair` in the [session adapter](src/session.ts) holds the session lock during [recovery of an interrupted attempt](../../docs/architecture.md#recovery-after-a-process-exits). The adapter's session lock removes only a lock directory that carries the modification time this process last set. A process that was stopped while another one took its session over therefore leaves that other lock in place when it exits.

## Project instructions and Skills

The [resources module](src/resources.ts) loads the trusted workspace instruction file and discovers Skills from the workspace, user and configured directories at the start of every turn. It keeps only Skill metadata in the system prompt and exposes a bounded [Skill tool](src/skill-tool.ts) for loading a body or one bundled text file on demand. Project instructions, Skill selection and tool grants are current-turn inputs and are not restored from a saved session; the model’s Skill tool results remain ordinary conversation history. The [terminal guide](../../docs/cli.md#project-instructions-and-skills) owns the directories, flags, commands and limits.

## Compaction

The [session adapter](src/session.ts) reads `SessionManager.buildSessionProjection()`, the source of Pi’s `buildSessionContext()` messages. The projection keeps the entry IDs needed for a cut and applies context edits and previous compactions. Rill takes this snapshot before the new user message is appended. Pi’s `findCutPoint` can split a turn, so Rill advances to a user boundary. The current turn remains intact, including all tool results.

The [request builder](src/context.ts) uses the public Pi AI estimates for messages, tools and recent usage. Saved usage can refer to a different model or prompt. Rill counts the assembled messages again and uses live usage as a lower bound. Pi’s `generateSummaryWithUsage` serializes earlier messages, shortens historical tool output and merges a previous summary. Its reserve argument does not cap generation. Rill checks the generated transcript and sets `maxTokens` through the same provider connection as the reply.

For turns already selected for compaction, Rill labels user text with its session entry ID. For a successful single-text `read` over 2,000 UTF-16 units, Rill sends the first and last 192 units with an omission notice and the result ID. This keeps both ends in Pi's summary input. The middle can contain important evidence. The original result remains in JSONL for local inspection. The rule leaves errors, edits, Bash and MCP outcomes to Pi's normal serializer. Later requests replace earlier [history lookup](../../docs/cli.md#context-and-compaction) results with a notice to avoid copying the retrieved passage into future summaries.

Pi coding-agent’s `convertToLlm` wraps the summary as user history. Rill checks the resulting request before calling `appendCompaction` with the first retained entry ID. A failed attempt leaves the previous history active. The turn outcome records summary costs and failures outside model context. See the [terminal guide](../../docs/cli.md#context-and-compaction) for limits and diagnostics.

## Source and license

[The loop tests](test/agent-loop.test.ts) include adaptations of [Pi's agent-core tests](https://github.com/earendil-works/pi/blob/main/packages/agent/test/agent-loop.test.ts) under the [MIT license](LICENSE). The [reference index](../../docs/reference/README.md#pi-and-candidate-extensions) records the reading date.
