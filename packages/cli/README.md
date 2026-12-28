# Terminal clients

The [launcher](../../rill) selects [one model turn](src/terminal.ts), [interactive chat](src/chat.ts) or [a saved task](src/task.ts). The task client parses creation and execution options separately. It streams the same turn events as the other clients and reports an independent verdict. See the [command guide](../../docs/cli.md#saved-tasks) and [launcher tests](test/task.test.ts).
