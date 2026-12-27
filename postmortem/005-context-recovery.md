# A repeated read request received a stale answer

2026-12-27 · d26e8d8 and experimental changes · Open for ambiguous requests

## What happened

In a synthetic release task the model answered red after the file changed to gold and again after it changed to pink. No read ran on either turn. A correct final edit hid both failures. In another run, an experimental history tool led to repeated lookups and file reads that exhausted the turn budget before the edit. A separate run recovered the decision but omitted the uncertain ledger operation from the final report. The ledger showed just one effect.

## Cause

The request log shows the previous code in history and no fresh evidence in the stale replies. The model's reason for skipping a read is unknown. Repeated padding in user prompts also made summary requests expensive. At a 9,800-token window a summary reached its 1,225-token output limit. The next summary could not fit the accumulated input.

## Fix or next step

The [release task](../docs/evaluation.md#release-task) checks every changed value. The comparison separates user decisions from bulky tool results and explicitly asks for fresh reads. This makes the comparison reproducible but leaves the ambiguous wording unresolved. A follow-up should vary the location of essential evidence, include ordinary files and repeat identical read requests without announcing changes.

## Verification

In an early 16,384-token trial with 6,700 padding words in each read prompt, the control used 14 requests and five tool attempts over 63,036 ms. It consumed 42,010 input, 8,443 output and 26,368 cache-read tokens. The experimental run exhausted the call limit with 19 requests and 13 tool attempts over 44,609 ms. It consumed 52,713 input, 4,347 output and 51,200 cache-read tokens. Both reported zero cache writes. Neither passed.

On the final file fixture, before shortening the summary instructions, enabling history throughout passed once with 17 requests and 58,469 tokens. Enabling it only for recovery omitted the ledger warning with 19 requests and 62,172 tokens. With history disabled two summary attempts exhausted the output budget and only two summaries were saved. The [final comparison](../docs/evaluation.md#release-task) passed with concise summary guidance. It does not establish a general fix for stale responses or a guarantee against future retries.
