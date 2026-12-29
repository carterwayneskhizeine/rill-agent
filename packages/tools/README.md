# Workspace tools

The [shared turn entry point](../agent/src/execute.ts) prepares the [tool set](src/index.ts) when a terminal client opens a workspace. Rill selects individual factories from `@earendil-works/pi-coding-agent` according to the current grants. See the [terminal guide](../../docs/cli.md#workspace-tools) for permissions, platform requirements and an example.

## What the adapters enforce

- [File tools](src/files.ts) use Pi's descriptions and schemas with narrower workspace constraints. Pi reads ranges, truncates text, queues mutations, computes edits and preserves the BOM and line endings. Rill requires a unique literal match before Pi can try a fuzzy match. Rill validates UTF-8 and rejects binary data even outside the requested range.
- [Workspace operations](src/workspace.ts) check the original relative path before Pi can expand or normalize it. Each invocation binds Pi's operations to the checked file under an open directory. Pi resolves mutation queue keys with `realpath`, so Rill supplies a virtual path below a non-directory. Resolving a queue key cannot follow a user link. Rill checks the target before replacing it, compares the original text for edits and verifies the saved bytes. These checks detect changes before rename but cannot lock out another process between the last check and rename.
- [Write hooks](src/workspace.ts) are optional. A caller that passes them receives `intent` before the temporary file exists, with the intended content, a hash of the target's current content and the temporary file's name, a cancellation check before rename and `saved` after the saved bytes were verified. [Saved tasks](../../docs/architecture.md#recording-a-file-change) use these hooks to record a file change. Without hooks the tools behave as before.
- [Bash operations](src/bash.ts) use Pi’s `createLocalBashOperations` for [host access](../../docs/cli.md#workspace-tools) and Bubblewrap for exact command grants. Pi's default output handler persists oversized output on the host. Rill therefore sends only the tail selected by Pi's `truncateTail` to that handler. Pi formats the command result and returns a structured exit code.
- The [turn](../agent/src/turn.ts) checks uncoerced arguments with Pi Schema. The [optional argument regression](../../postmortem/002-optional-tool-arguments.md) explains why read and Bash disable strict sampling at the provider.

## Source and license

The runtime imports [Pi's published tools](https://www.npmjs.com/package/@earendil-works/pi-coding-agent) through the package root. The [tests](test/tools.test.ts) include adaptations of [Pi's tool tests](https://github.com/earendil-works/pi/blob/main/packages/coding-agent/test/tools.test.ts) under the [MIT license](LICENSE). The [reference index](../../docs/reference/README.md#pi-and-candidate-extensions) records the reading date.
