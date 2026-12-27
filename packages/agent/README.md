# Rill agent loop

The [terminal](../cli/src/terminal.ts) starts a [turn](src/turn.ts) and displays its output. The [model adapter](../ai/src/pi-model.ts) binds the selected model and credential for the turn. Rill passes that adapter to the loop and checks each completed batch before execution. See the [terminal guide](../../docs/cli.md#independent-terminal) for a runnable example and the active limits.

## Source and license

Rill adapts [Pi agent-core](https://github.com/earendil-works/pi/tree/main/packages/agent) under the [MIT license](LICENSE). The [reference index](../../docs/reference/README.md#pi-and-candidate-extensions) records the reading date.

- [agent-loop.ts](src/agent-loop.ts) comes from Pi's `packages/agent/src/agent-loop.ts`. Rill supplies the stream function explicitly and identifies the client as Rill.
- [types.ts](src/types.ts) comes from Pi's `packages/agent/src/types.ts`.
- [agent-loop.test.ts](test/agent-loop.test.ts) adapts Pi's corresponding tool dispatch, truncated output and sequential cancellation tests to Node's test runner.
