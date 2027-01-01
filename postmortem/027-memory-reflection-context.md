# Memory review reversed a preference and missed a temporary qualifier

## Date, affected version and status

Reproduced on 2027-01-01 at Rill commit `6821ec0` with synthetic input and no production chat. The [Step 2c acceptance record](../docs/reference/long-term-memory/evaluation.md#step-2c-reflection) gives the tested results and remaining limits.

## What happened

The Step 2b candidate check accepted “Owner prefers coffee over tea.” from “I prefer tea over coffee.” and accepted “Owner prefers replies in French.” from “I prefer replies in French. This is only for today.” Both returned `ok: true` and `autoSave: true`. Separately, a worker without the configured reviewer set a global cooldown, preventing a different session with a loaded reviewer from making its next automatic request.

## Cause

The candidate check counted terms and checked the matching sentence without understanding comparison order or a qualification in the following sentence. The missing model was a session-worker state, but the backoff belonged to the entire owner collection.

## Fix and prevention

The [review worker](../packages/midi/worker.ts) sends structurally eligible candidates and bounded source turns to a separate verification request. The [store](../packages/midi/memory.ts) checks the returned candidate index and source entry and still applies its policy, conflict, and tombstone checks. An uncertain or missing result requires owner approval. A failed model lookup records `model_unavailable` without a provider request. The session and policy digest determine the cooldown. [Roam integration tests](../packages/cli/test/memory-roam.test.ts) cover the two kinds of unsupported candidate and the older session's next review; [store tests](../packages/cli/test/memory-stability.test.ts) cover the retry window and a verification result with the wrong source entry.
