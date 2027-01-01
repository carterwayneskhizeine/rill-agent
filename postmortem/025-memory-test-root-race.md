# Memory tests wrote into the production memory root after cleanup

## Date, affected version and status

Observed 2027-01-01 during the Step 2b working tree after `89eed63`; package version `26.1227.1`. Status: resolved for the test fixture.

## What happened

The `memory-roam` integration tests ran with temporary per-test roots, but their background review work could finish after a test's cleanup. Those late requests created empty owner databases under `/root/.rill/memory`, the production memory root, instead of a temporary directory. All 47 databases held only schema and generation metadata: zero records, policies, exclusions, review runs or candidates. The production owner hash matched none of them, and the running production service was not changed.

## Cause

Each fixture set `RILL_MEMORY_ROOT` to its temporary root and registered a cleanup hook that restored the previous value and removed the directory. Node test after hooks run in registration order, so that cleanup ran before the server and harness closed. A review request started after an answered turn could then open the server store with `RILL_MEMORY_ROOT` unset. With `HOME=/root`, the store resolved the default `/root/.rill/memory` path and created its schema for the test owner.

## Fix or next step

The [memory integration test](../packages/cli/test/memory-roam.test.ts) now sets a process-wide fallback `RILL_MEMORY_ROOT` inside a disposable temporary root when the test file loads, and removes that root on process exit. Per-test fixtures switch to their own temporary root and restore the process fallback, so late background work cannot reach the real HOME. The 47 empty test directories and the empty root directory were removed after checking every database had no records and no production owner match.

## Verification

`node --test --test-concurrency=2 packages/cli/test/memory.test.ts packages/cli/test/memory-roam.test.ts` passed all 21 tests, and `/root/.rill/memory` stayed absent afterward. The test process left no fallback temporary directory. The production service and its profile were not used by this check; no production memory records or UI actions were tested.

## Lesson

A test that starts background work must provide a process-scoped fallback data location outside the real HOME. Restoring an environment variable during after hooks is not sufficient while workers can still issue requests. The fixture now owns that fallback for the whole test process.
