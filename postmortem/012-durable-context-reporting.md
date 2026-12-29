# Context reports compared different requests

## Date, affected version, status

2026-12-29, reproduced on `f4d3fa2`. Resolved for the scripted terminal cases.

## What happened

The summary replaced the earlier prompt in a synthetic conversation. Rill nevertheless reported an increase from 866 to 2,496 estimated tokens, and reopening chat showed six tokens for a turn that used twelve. An oversized project instruction file also caused the headless launcher to exit without the structured report that identifies the truncated file.

## Cause

The runtime compared the standalone summarizer's input with the reply input, which also contains the current prompt, system instructions and tool declarations. Pi Durable records summary spend in its conversation ledger, but there is no summary assistant message for Rill's replay code to count. The initial budget guard threw before the turn could report its resource and token estimates.

## Fix and verification

Rill uses the same reply-context projection on either side of Durable's cut and reports the summarizer input separately. The same synthetic input now reports 2,931 before the cut and 2,496 after it, with 866 for the summary request. The shared database retains the summary spend attributable to the latest turn, alongside the native messages and ledger. The preflight guard emits a structured budget refusal without calling the provider. The [headless resource tests](../packages/cli/test/resources-cli.test.ts) inspect the captured summary and reply requests, including the current prompt and the omission of transient instructions. The [chat context test](../packages/cli/test/chat-work.test.ts) compares status before compaction, after compaction, after a new conversation and after reopening. The checks use scripted providers and temporary workspaces.
