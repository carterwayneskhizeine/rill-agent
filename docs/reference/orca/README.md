# Orca

The [midi-loop source notes](https://github.com/carterwayneskhizeine/midi-loop/tree/main/docs/reference/orca) describe how Orca shows session state, tools in use, and files. They also describe how a coordinator assigns a task to a bot with its own instructions and memory, then receives a result or a question.

The useful pattern for [Rill’s review workflow](../../behavior.md#recovery-and-delegation) is that the person who requested the review can see the findings and resolve an open question in the original session.

The [Orca repository](https://github.com/stablyai/orca) contains the relevant code under `src/renderer/src/components/dashboard/`, `src/main/bots/`, and `src/main/runtime/orchestration/`. The client was read on 2026-11-28 and revisited on 2026-12-12. The coordination notes date from 2026-12-05 and the bot and memory notes from 2026-12-06. Bot work was examined on 2026-12-12.
