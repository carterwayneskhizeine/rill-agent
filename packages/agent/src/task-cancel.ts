import { readTask, updateTask, type TaskRecordPlan, TaskStoreError } from "./task-store.ts";

type TaskPlan = TaskRecordPlan;

// `rill task cancel ID`. Appends the `cancel` record; who answers it depends
// on the task's state:
//
// - pending: the task is cancelled at once (the fold derives the state).
// - a running attempt whose owner is alive: the owner's 500 ms poll or its
//   per-tool ownership check sees the record, stops the turn and answers
//   with `finished (cancelled)`.
// - an attempt whose owner is gone: the canceller answers immediately with
//   `finished (cancelled)`, noting that the interrupted file operations
//   were not checked; the effects stay in the record so `task show` lists
//   them. A cancelled task is terminal; resume is refused.
export async function cancelTask(id: string): Promise<void> {
  const before = readTask(id);
  if (before.state === "complete") {
    throw new TaskStoreError("The task is complete; there is nothing to cancel.", "refused");
  }
  const latest = before.attempts.at(-1);
  const attemptNumber = latest?.attempt ?? null;
  const ownerGone = latest !== undefined && latest.outcome === undefined && !latest.live;
  const outcome = await updateTask<{ cancelled: boolean }>(id, view => {
    if (view.cancelled) return { records: [], value: { cancelled: true } };
    if (view.state === "complete") {
      // The attempt finished between the read and the lock; nothing to cancel.
      return { records: [], value: { cancelled: false } };
    }
    const records: TaskPlan[] = [{ type: "cancel", attempt: attemptNumber }];
    // An unfinished attempt whose owner is gone is answered here. A live
    // owner answers itself through the cancel poll or the per-tool check.
    const target = view.attempts.at(-1);
    if (ownerGone && target !== undefined && target.outcome === undefined) {
      records.push({ type: "finished", attempt: target.attempt, outcome: "cancelled",
        reason: "Cancelled by the owner. The interrupted file operations were not checked.",
        check: null, turn: null });
    }
    return { records, value: { cancelled: true } };
  });
  if (!outcome.cancelled) {
    throw new TaskStoreError("The task finished while it was being cancelled; inspect rill task show.", "refused");
  }
}
