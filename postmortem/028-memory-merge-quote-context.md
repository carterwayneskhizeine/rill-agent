# Memory merge proposal was rejected by unrelated trailing text

## Date, affected version and status

Reproduced on 2027-01-01 at baseline Rill commit `7f04e55` during the Step 2c layered memory acceptance with synthetic input and an isolated Roam profile. The [layered memory acceptance record](../docs/reference/long-term-memory/evaluation.md#layered-memory-acceptance) gives the tested results and remaining limits.

## What happened

A live `hy4-flash` reviewer proposed one preference that named two existing notebook preference records as targets. The quote spanned two sentences, “I prefer ruled notebooks. That is my standing notebook preference and replaces my previous dot-grid notebook preference.” The test turn also ended with “For this reply just acknowledge the update and do not call tools.” The run completed but rejected its only candidate, so the Memory page showed no pending merge.

## Cause

`quoteContexts` (`packages/midi/review.ts`, removed in Step 2d) searched for a quote within one sentence. When the quote crossed a sentence boundary, it fell back to the entire user turn. The trailing “do not call tools.” sentence made `looksNegation` true, and the local candidate check returned `negated` before the proposal could wait for review. A wider fallback also risked attaching an earlier unrelated sentence to a later quote.

## Fix and prevention

The context lookup now finds the shortest contiguous run of sentences that contains the normalized quote, then falls back to matching sentences or the whole turn only when no run matches. [Store tests](../packages/cli/test/memory-stability.test.ts) cover both a two-sentence quote followed by unrelated trailing text and an earlier sentence that must not be pulled into a later quote. The fixed parser was rerun against both live OpenCode Go models, and the `hy4-flash` Web review then staged the merge candidate and owner approval applied it.
