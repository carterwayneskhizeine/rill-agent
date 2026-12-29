import { defineDocFamily, defineTask, type ConversationId, type TaskId, type Tx } from "@earendil-works/pi-durable";

// A name can be reused after all children have settled. The name on each
// assignment preserves membership even after Durable retires the parent.
const Owners = defineDocFamily<{ owner: number }, null>({
  kind: "rill.workline-owner", version: 1, scope: "session", family: true,
  initial: () => ({ owner: 0 }), checkpointWhen: () => true,
});

export const Workline = defineTask<string, { phase: "join" }, null>({
  name: "rill.workline", version: 1, initial: () => ({ phase: "join" }),
  async abort(_, runtime, ctx) {
    await runtime.commit(() => ({ status: "terminal", outcome: { status: "aborted" } }), ctx);
  },
  phases: {
    async join(task, runtime, ctx) {
      // Admissions can add more children while this parent is waiting.
      const children = await runtime.ownedTasks(ctx);
      await runtime.commit(() => children.length
        ? { status: "waiting", checkpoint: task.state.checkpoint, policy: "allSettled", on: children.map(child => child.id) }
        : { status: "terminal", outcome: { status: "completed", result: null } }, ctx);
    },
  },
});

export async function worklineOwner(tx: Tx, origin: ConversationId, name: string) {
  const group = await tx.doc(Owners, JSON.stringify([origin, name]), null);
  const owner = group.owner && await tx.task(group.owner as TaskId);
  if (!owner || owner.state.status === "terminal" || owner.state.status === "completing" || owner.abortRequested) {
    group.owner = await tx.createTask(Workline, name, { ownership: { kind: "conversation" }, background: true });
  }
  return group.owner as TaskId;
}
