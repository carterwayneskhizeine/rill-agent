# Rill terminal clients

The [launcher](../../rill) selects [one model turn](src/terminal.ts), [interactive chat](src/chat.ts), [a saved task](src/task.ts), or [the local runtime](src/runtime-server.ts). The [socket client](src/runtime-client.ts) sends commands to the runtime and forwards live events. Saved commands share the runtime. A one-shot model invocation uses Pi Durable in memory.

Chat uses Pi TUI to render the conversation and keeps provider and grant selection in the terminal. The task client reports independent verification and cancellation receipts. See the [command guide](../../docs/cli.md) for flags, shutdown, and [old records](../../docs/cli.md#historical-records).
