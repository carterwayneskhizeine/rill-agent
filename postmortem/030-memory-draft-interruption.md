# An interrupted Reflection run lost its staged draft

## Date, affected version, status

2027-01-01, Step 2g development. Resolved for the reproduced cases.

## What happened

When a Reflection worker staged memory edits and then stopped before commit, memory correctly stayed unchanged. The staged edits existed only in the worker process, so the recovered run repeated the work from the beginning. A batch whose edits had already been completed and prepared for commit still required another model call after a restart. The earlier restart test checked only that committed memory had no duplicates.

## Cause

The run record stored status, cursor, usage and snapshot, but not the staged edit list, the prepared raw output, completed step count or accumulated usage. Recovery cleared the old lease and created a fresh run without a draft. The in-process Reflection loop kept those values only in local variables.

## Fix or next step

Each staged edit and commit preparation writes the draft into the running row. A recovered run inherits the draft only from an expired, failed or cancelled run of the same session batch whose snapshot and touched paths still match current memory. Owner edits, a changed batch or forgetting drop the draft. Success and conflict clear it after one checked commit. A prepared draft is integrated after restart without a model request. The draft endpoint is limited to its running session and respects pause.

## Verification

Run `node --test packages/cli/test/memory-stability.test.ts packages/cli/test/reflection.test.ts packages/cli/test/memory-roam.test.ts`. The store tests cover resume, ready drafts, owner edits, changed batches, forgetting, pause and session bounds. The Roam test cancels an in-flight model request by restarting the worker and checks that the staged edit is restored once, committed once and recorded with one successful run. Type checking and the staged plugin check passed. A production crash at the exact commit boundary was not injected.

## Lesson

Persist completed intermediate work before acknowledging it. A duplicate-prevention test does not show that useful work survives a restart.
