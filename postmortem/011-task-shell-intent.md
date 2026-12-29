# An interrupted shell call had no saved intent

The saved task journal recorded a Bash tool call in memory before dispatch but committed that record only after the tool returned. Inspecting the last commit between those two steps showed no record of the command. A successful call also lacked a fingerprint, so a later attempt could issue the same command again.

Rill commits the Bash intent before dispatch and records the result after return. An interrupted command is uncertain. When a prior attempt recorded a successful command, a new call ID or timeout does not allow Rill to run the same command again. The [task journal regression](../packages/agent/test/durable.test.ts) checks the stored intent, recovery classification and replay decision. The background [launcher tests](../packages/cli/test/worker.test.ts) cover process death after a file write and an MCP server that applies an effect before losing its reply.
