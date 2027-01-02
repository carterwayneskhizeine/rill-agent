# Midi Rill

The [server](server.ts) handles owner access, source checks and the Memory page. The [worker](worker.ts) supplies private request sections, read-only recall and Durable background tasks. [Reflection](reflection.ts) edits an isolated draft. The [store](memory.ts) owns the write transaction and [Git integration](memory-git.ts) publishes accepted changes. The [graph module](graph.ts) computes the Memory Graph layout, label placement, entrance motion and anchored zoom; [view helpers](memory-view.ts) compute the activity calendar, file tree, Markdown link targets, diffs and split widths for the dual-pane Memory workspace in [web.tsx](web.tsx).

See the [learning sequence](../../docs/reference/long-term-memory/reflection-design.md), [operator guide](../../docs/cli.md#private-memory-destinations) and [acceptance evidence](../../docs/evaluation.md#personal-learning).
