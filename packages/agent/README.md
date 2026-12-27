# Rill agent loop

The [terminal](../cli/src/terminal.ts) starts a [turn](src/turn.ts) and displays its output. The [model adapter](../ai/src/pi-model.ts) binds the selected model and credential for the turn. Rill passes that adapter to the loop and checks each completed batch before execution. See the [terminal guide](../../docs/cli.md#independent-terminal) for a runnable example and the active limits.

Rill uses the public `runAgentLoop` export of `@earendil-works/pi-agent-core` for one turn. The event callback checks the assistant's entire batch against Pi Schema before dispatch. The `beforeToolCall` hook enforces denials and skips calls after a failure. On cancellation, `finishTurn` stops further model requests after Pi has paired the remaining calls with errors.

## Session history

For a [saved conversation](../../docs/cli.md#saved-sessions), the [session adapter](src/session.ts) holds a `proper-lockfile` lock from before opening the file until the final append. Pi supplies the entry tree and storage. Rill checks that the file ends on a complete line, that entries form a single chain and that the last turn recorded its outcome. A hard interruption can leave the effects of a tool uncertain, so Rill refuses to continue an unfinished turn.

The loop saves each user message, validated assistant call, paired tool result and completed answer as Pi emits them. A Pi context edit excludes an unanswered prompt from future requests while retaining the original record. Rill records the turn ID and stop reason in a custom entry outside model context. The next request places the restored conversation after the current system instructions and tool declarations. Only new calls count against the turn limits.

## Source and license

[The loop tests](test/agent-loop.test.ts) include adaptations of [Pi's agent-core tests](https://github.com/earendil-works/pi/blob/main/packages/agent/test/agent-loop.test.ts) under the [MIT license](LICENSE). The [reference index](../../docs/reference/README.md#pi-and-candidate-extensions) records the reading date.
