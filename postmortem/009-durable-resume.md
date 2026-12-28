# A resume command stopped at signal delivery

## Date, affected version, status

2026-12-28, Phase 3 candidate based on `a6af62e`. Resolved in the foreground launcher.

## What happened

After a kill during a write, a second resume of an unknown result reported an interruption. In another test the resume process never reached the busy session lock, so cancellation during that wait could not be tested. The earlier run's file evidence was still present.

## Cause

Pi Durable publishes a sleeping task when it stores an incoming signal. This publication still names the old wait. The launcher treated any sleeping publication as a new decision, returned from its wait and closed the Harness before recovery finished. A separate startup failure occurred when the SQLite adapter tried to initialize migration metadata on a read-only connection, even for an existing database.

## Fix and verification

The [launcher adapter](../packages/agent/src/task.ts) waits for a different wait key or a terminal receipt. Queries use a consistent backup opened with a read-only Harness. The [launcher tests](../packages/cli/test/task.test.ts) exercise repeated unknown results, a change during a real lock wait and cancellation during a later resume. The three tests failed together before the fix and passed together after it. The [storage tests](../packages/agent/test/durable.test.ts) check a read across a schema migration without changing the original database. These are synthetic local tests. They do not model a power loss.

## Lesson

A stored signal confirms delivery. Wait for the receiving task to commit its own decision before closing the process.
