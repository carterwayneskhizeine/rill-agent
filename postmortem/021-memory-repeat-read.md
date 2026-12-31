# Repeated current memory reads dropped earlier evidence

## Date, affected version and status

Observed 2026-12-31 during the live synthetic portfolio trial on the Step 1.2b working tree after `50c1c42`; package version `26.1227.1`. Status: resolved and checked by the updated Roam integration test.

## What happened

After approval, the model read a résumé record and received its text. A later retry read the same record ID in the same turn and received `[]`. The model repeated searches and reads until the run looped; the record itself was present and valid. The expected behavior is that every current lookup returns the current authorized evidence.

## Cause

The worker kept a per-turn evidence budget and a seen-record map shared across all memory results in one turn. The first read consumed the budget and marked the record seen; filtering ran before formatting even the current result, so a repeated read or search returned an empty list. The server already limited each result to three records and 4,000 JSON characters, so the extra filter was redundant and hid evidence.

## Fix or next step

`formatCurrentResult` in the [worker](../packages/midi/worker.ts) returns every record the server approved for that lookup without per-turn dedupe or budget. The `rill_memory` instruction tells the model to read one exact record ID per call, and the server caps each result separately.

## Verification

`node --test packages/cli/test/memory-roam.test.ts`, test “Midi memory authorization gates ordinary tools and still lets an approved lookup continue”, now reads the same record twice in one approved turn and asserts both results contain the record text. The live synthetic portfolio retry finished and cited both résumé and journal records. Production and real personal data were not tested.

## Lesson

Keep limits at the boundary that owns the data and test repeated lookup in one turn. A second formatting layer that suppresses repeated current evidence can turn a healthy lookup into an empty answer and a model retry loop.
