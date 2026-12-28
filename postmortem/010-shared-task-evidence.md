# Task evidence disappeared after successful settlement

## Date, affected version, status

2026-12-28. Observed in the shared-runtime development checkout based on `265a373`. Resolved for the scripted launcher case.

## What happened

A synthetic saved task wrote the expected file. The foreground command and `rill task show` returned “Invalid task evidence” after the verified task completed.

## Cause

Pi Durable retires task-scoped documents when it commits a terminal task. The shared runtime had put the independent proof and worker conversation ID in that scope, so both became unavailable to the task reader when Durable settled the task.

## Fix or next step

Rill keeps retained evidence in a Session document family keyed by native task ID. The same transaction persists verified evidence, delivery and the terminal outcome. The task record remains the authority for execution state.

## Verification

The [launcher test](../packages/cli/test/task.test.ts) reads the completed file, verifies that `show` returns the evidence, and checks the native completion receipt and worker submission in SQLite. The test uses a scripted provider on a disposable home. Power failure and schema upgrades were outside this check.

## Lesson

Read task evidence through the normal client after terminal settlement. Choose document lifetime based on how long readers need the evidence.
