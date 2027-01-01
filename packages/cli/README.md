# Rill terminal clients

The [launcher](../../rill) selects [one model turn](src/terminal.ts), [interactive chat](src/chat.ts), [a saved task](src/task.ts), or [the local runtime](src/runtime-server.ts). With no subcommand, the launcher starts chat in the current directory using the saved model and provider settings. The [socket client](src/runtime-client.ts) sends commands and permission decisions to the runtime and forwards live events. Saved commands share the runtime. A one-shot model invocation uses Pi Durable in memory.

Chat uses Pi TUI to render the conversation, the `/permissions` mode selector and approval dialogs while keeping provider and permission selection in the terminal. The task client reports independent verification and cancellation receipts. See the [command guide](../../docs/cli.md) for flags, [permission modes](../../docs/cli.md#permission-modes), shutdown, and [old records](../../docs/cli.md#historical-records).

The [composer](src/chat-view.ts) combines Pi selectors with [workspace file completion](src/files.ts). The [local file operations](src/chat-files.ts) keep trust and exports in the Rill profile. See the [interactive command list](../../docs/cli.md#interactive-terminal).

The CLI and Midi share the base identity. The [Midi learning plugin](../midi/README.md) compiles private memory only for authorized Roam requests.
