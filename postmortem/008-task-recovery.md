# Task recovery used old file evidence and rejected an unreadable file's result

## Date, affected version, status

2026-12-28, checkout `cd27282` with the Phase 3 Step 1 implementation from `e7cbcdc`. Resolved for the scripted CLI reproductions.

## What happened

- The real CLI created a task expecting `out.txt=task content`. The test preload killed the process after the atomic rename and before the `saved` record. A new process started `resume` immediately and waited for the dead process's session lock to expire. During that wait, another process changed the file to `external update`. The original CLI exited 0 with `complete` and `matches: true` while the target still contained `external update`. A control that kept the intended content completed after the lock expired with no new model request.
- A synthetic task recorded `before: "unreadable"` for an unfinished write. Its target was a directory, which the workspace reader could not read as a regular file even when the test ran as root. The original CLI reported “Rill tried to append an invalid task record. Nothing was written.” The task stayed interrupted.
- The cancellation regression also reproduced a second attempt starting after the owner cancelled an already failed task while `resume` waited for its session lock.

## Cause

The runner compared the files and ran the check before waiting for the session lock. After the wait it reused the old evidence for session repair and the task append. The append checked whether the attempt number or its finished status had changed. Cancelling a task whose attempt had already finished changed neither of those fields.

The effect classifier compared the current reading with the earlier reading before checking for an unreadable current file. Equal `"unreadable"` markers took the unchanged-content branch, which supplied a string where the settlement schema allows only a hash or null.

## Fix

The runner waits for the session lock, cleans up temporary files and runs the granted check command before reading the final file evidence under the task lock. The same evidence supplies the effect settlement, the expected-file check and any missing session tool result for that path. The task append checks the current task sequence and cancellation state before it settles the earlier attempt or claims a new one. An unreadable current file now records `unknown` with a null observation and an explanation. A readable file with an unknown earlier value can still prove that it matches the intended content.

## Verification

The [launcher regressions](../packages/cli/test/task.test.ts) use temporary homes, synthetic workspaces and a scripted provider that counts model requests. The two after-rename cases leave the actual lock time intact. The matching case completes without a model request. The changed case exits 1 with `unknown`, records a failing expected-file check, and pairs the interrupted tool call with the same uncertainty in the session. Neither that recovery nor a repeat without acceptance changes the target or sends a model request. The concurrent and cancellation cases verify that just one process can claim the next attempt and that cancellation recorded during the wait prevents a claim. The unreadable-file cases verify the six comparisons through `resume`, `show` and `list`.

Run `npm test` for the launcher regressions and the other task, session and permission tests. The [recovery design](../docs/architecture.md#recovery-after-a-process-exits) describes when Rill reads the files and how a crash between the two record writes is handled. Live model checks were skipped.

## Lesson

A file read made before a lock wait cannot establish what the file contains when recovery uses that lock. A failed read supplies no evidence that two versions of a file contain the same bytes.
