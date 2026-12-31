# A corrected memory value remained in a stale tool call argument

## Date, affected version and status

Observed 2026-12-31 during the real-data correction check on the Step 1.2b working tree after `f434bee`; package version `26.1227.1`. Status: resolved and covered by the updated integration test.

## What happened

After the owner authorized a small scope, a session answered a question from a linked source. The temporary source copy was then edited to a new value. On the same session's next request, the worker withheld the old assistant answer and revalidated the old memory result live; the new answer cited the new value. Inspection of the actual outgoing request found the old value still present inside an earlier assistant `memory_search` call's `query` argument. The model had included the old value in its prior search query. The expected behavior is that no old value remains in any outgoing request after correction, including tool call arguments, not only prose and tool results.

## Cause

The worker detected stale memory results and rewrote their text, and `scrubAssistant` replaced assistant text with a withheld notice while preserving tool call parts so the call and result stayed paired. A pure tool call message before the first stale result could also remain untouched. Neither path rewrote the model-authored `query` argument, so the old value rode along in the preserved tool call.

## Fix or next step

When a memory tool result is stale, the [worker](../packages/midi/worker.ts) records its tool call ID and replaces that call's `query` argument with `[withheld]` in the projected request. The call remains paired with its revalidated result, the query text is not sent again, and durable history is unchanged.

## Verification

The correction test in `packages/cli/test/memory-roam.test.ts` now performs the approved search with the old value in its query and asserts that the request after correction contains neither the old value nor the old answer, while the new value appears only in the current evidence. `node --test packages/cli/test/memory-roam.test.ts` and `npm run typecheck` passed. In the isolated real-data run, all requests after the source edit contained zero old style terms, the new value appeared only in current evidence, and the restricted source originals kept their hashes. Production was not tested.

## Lesson

Stale-context protection must inspect model-authored tool arguments as well as assistant prose and tool results. A preserved tool call can carry the same old value that the visible answer removed.
