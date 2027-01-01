# Midi Rill

The [server](server.ts) handles owner access, source checks and the Memory page. The [worker](worker.ts) supplies private request sections, read-only recall and Durable background tasks. [Reflection](reflection.ts) edits an isolated draft. The [store](memory.ts) owns the write transaction and [Git integration](memory-git.ts) publishes accepted changes. The [graph module](graph.ts) computes the Memory Graph layout, entrance motion and anchored zoom.

See the [learning sequence](../../docs/reference/long-term-memory/reflection-design.md), [operator guide](../../docs/cli.md#private-memory-destinations) and [acceptance evidence](../../docs/evaluation.md#personal-learning).
