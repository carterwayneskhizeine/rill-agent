# Workspace tools

The [terminal](../cli/src/terminal.ts) opens one workspace and selects tools for one turn. The [agent loop](../agent/src/turn.ts) checks the batch and dispatches tools sequentially. The [terminal guide](../../docs/cli.md#workspace-tools) describes grants, platform requirements, limits and a runnable example.

## Source and license

Rill adapts [Pi coding-agent tools](https://github.com/earendil-works/pi/tree/main/packages/coding-agent/src/core/tools) under the [MIT license](LICENSE). The [reference index](../../docs/reference/README.md#pi-and-candidate-extensions) records the reading date. Rill uses Pi Schema and the agent's tool interface directly and omits the extension host and UI renderers.

- [read.ts](src/read.ts) retains Pi's streaming text range selection. [truncate.ts](src/truncate.ts) retains the head and tail limits for text and shell output.
- [write.ts](src/write.ts) and [edit.ts](src/edit.ts) use [workspace.ts](src/workspace.ts) for directory traversal, temporary files, replacement and verification. [edit-diff.ts](src/edit-diff.ts) adapts Pi's multi-edit and line ending logic with exact matches only.
- [bash.ts](src/bash.ts) adapts Pi's shell execution, cancellation, deadline and exit handling. Rill supplies the command grants, Bubblewrap invocation and bounded in-memory output.
- [tools.test.ts](test/tools.test.ts) adapts [Pi's tool tests](https://github.com/earendil-works/pi/blob/main/packages/coding-agent/test/tools.test.ts) to Node's test runner and exercises Rill's permission checks.
