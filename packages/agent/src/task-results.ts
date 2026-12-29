import { defineDoc, type Conversation, type Cursor, type EntryId, type TaskId, type Tx } from "@earendil-works/pi-durable";
import { BACKGROUND_CONTEXT as ctx } from "@earendil-works/chord/context";
import { doubts, type Attempt } from "./task-evidence.ts";

export const Displayed = defineDoc<{ entry: number }>({
  kind: "rill.displayed", version: 1, scope: "conversation", history: "latest", fork: "initial",
  initial: () => ({ entry: 0 }), checkpointWhen: () => true,
});

const resultKind = "rill.task-result";

export function workerResult(task: TaskId, conversation: number, attempt: Attempt | undefined, workline?: string) {
  const outcome = attempt?.outcome === "passed" ? "complete" : attempt?.outcome ?? "cancelled";
  const files = [...new Set([
    ...(attempt?.effects.filter(effect => effect.outcome === "applied").map(effect => effect.path) ?? []),
    ...(attempt?.check?.flatMap(check => check.kind === "expect" && check.matches ? [check.path] : []) ?? []),
  ])].slice(0, 16);
  const remaining = attempt && outcome !== "complete" ? [
    ...doubts(attempt),
    ...(attempt.check?.flatMap(check => check.kind === "expect" && !check.matches
      ? [`Check the contents of ${JSON.stringify(check.path)}.`] : []) ?? []),
  ].slice(0, 12) : [];

  return { task, conversation, ...(workline ? { workline } : {}), attempt: attempt?.attempt ?? 0, outcome, answer: attempt?.answer ?? "",
    verification: attempt?.reason?.slice(0, 1000) ?? "Cancelled before work began.", files, remaining };
}

export type WorkerResult = ReturnType<typeof workerResult>;

export function deliverResult(tx: Tx, origin: Pick<Conversation, "admit">, result: WorkerResult) {
  return origin.admit(tx, { type: "write",
    requestId: `rill.worker-result:${result.task}:${result.attempt}:${result.outcome}`,
    entry: { kind: resultKind, data: result },
  });
}

export function resultText(result: WorkerResult) {
  return [
    `Task ${result.task} · ${result.outcome}` + (result.workline ? ` · ${result.workline}` : ""),
    result.answer,
    "Verification · " + result.verification,
    result.files.length ? "Files · " + result.files.join(", ") : "",
    ...result.remaining,
  ].filter(Boolean).join("\n");
}

export async function taskResults(origin: Conversation, current: (report: WorkerResult) => Promise<boolean>, after?: number, limit = 100, pages = Infinity) {
  let cursor: Cursor | undefined;
  const seen = new Set<TaskId>();
  let latest = after ?? 0;
  const results: { entry: number; result: WorkerResult }[] = [];
  do {
    const page = await origin.entries({ minEntryId: after === undefined ? undefined : (after + 1) as EntryId },
      100, cursor, ctx);
    if (!cursor) latest = page.items[0]?.id ?? latest;
    cursor = page.next;
    for (const entry of page.items) {
      const data = entry.data as WorkerResult | undefined;
      if (entry.kind !== resultKind || data?.verification === undefined || seen.has(data.task)) continue;
      seen.add(data.task);
      if (await current(data)) results.push({ entry: entry.id, result: data });
      if (results.length >= limit) return { latest, results: results.reverse() };
    }
  } while (cursor && --pages > 0);
  return { latest, results: results.reverse() };
}
