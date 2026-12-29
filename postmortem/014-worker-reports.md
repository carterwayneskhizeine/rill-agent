# Cancelling a worker repeated its old answer

## Date, affected version, status

2026-12-29, Step 3 development on ac3be91. Resolved for the scripted case.

## What happened

A planning worker returned an unverified answer. After cancellation, the next main model request still contained that answer as part of the cancellation report.

## Cause

The cancellation handler reused the last attempt's report and changed the outcome and verification fields. The new report still carried the earlier answer, so filtering by the latest outcome alone could not remove it.

## Fix

Cancellation clears the answer. The report reader checks the current task and attempt, and the history projection omits earlier status lookups.

## Verification

The [two-child launcher test](../packages/cli/test/worker.test.ts) checks the captured provider request after cancellation, including a preceding status lookup. It passed. Live cancellation was not tested.

## Lesson

Inspect the contents of a replacement report as well as its receipt and state.
