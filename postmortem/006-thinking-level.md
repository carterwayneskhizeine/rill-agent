# A high reasoning request was recorded as off

2026-12-28 · 94066ff · Resolved for explicit levels

## What happened

A synthetic DeepSeek stream returned a visible thinking block followed by an answer. The request contained `reasoning_effort=high` and enabled thinking. The terminal received only the answer, usage and end events. The assistant message supplied to session storage contained both blocks but recorded `thinkingLevel=off`.

## Cause

The adapter passed the selected effort to Pi AI. Pi agent-core independently tags the completed message with its loop setting, which defaults to off. Rill had omitted that setting and forwarded only text deltas.

## Fix

The adapter supplies the same explicit effort to both paths. Chat receives visible thinking updates separately from the answer. Old records cannot establish what effort the provider actually received. Replay uses only existing visible content.

## Verification

The [live request test](../packages/cli/test/thinking.live.ts) checks both the outbound fields and the assistant message handed to storage. The [terminal checks](../docs/evaluation.md#phone-width-and-provider-checks) exercise streaming and replay. Other providers and physical phones were not tested for this incident.

## Lesson

Compare the actual provider request, the events that reach the view and the saved message. A footer setting alone cannot verify any of the three.

## Shared Durable runtime recurrence

On 2026-12-29, the scripted provider received `reasoning_effort=high` on `f4d3fa2` and returned an answer without thinking text. Chat omitted the notice because Pi Durable adds the recorded thinking level after Rill sends the final provider event to the terminal. Rill now includes the request's thinking setting in that event. The [provider test](../packages/cli/test/providers.test.ts) checks both the request field and the notice. The [chat stream test](../packages/cli/test/chat.test.ts) separately checks visible thinking, tool details and replay.
