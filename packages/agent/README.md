# Rill agent loop

The [terminal](../cli/src/terminal.ts) starts a [turn](src/turn.ts) and displays its output. The [model adapter](../ai/src/pi-model.ts) binds the selected model and credential for the turn. Rill passes that adapter to the loop and checks each completed batch before execution. See the [terminal guide](../../docs/cli.md#independent-terminal) for a runnable example and the active limits.

Rill uses the public `runAgentLoop` export of `@earendil-works/pi-agent-core` for one turn. The event callback checks the assistant's entire batch against Pi Schema before dispatch. The `beforeToolCall` hook enforces denials and skips calls after a failure. On cancellation, `finishTurn` stops further model requests after Pi has paired the remaining calls with errors.

## Source and license

[The loop tests](test/agent-loop.test.ts) include adaptations of [Pi's agent-core tests](https://github.com/earendil-works/pi/blob/main/packages/agent/test/agent-loop.test.ts) under the [MIT license](LICENSE). The [reference index](../../docs/reference/README.md#pi-and-candidate-extensions) records the reading date.
