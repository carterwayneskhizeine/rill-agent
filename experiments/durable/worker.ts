// One process per test step. The parent sets cwd to the fixture directory.
import assert from "node:assert/strict";
import { setImmediate } from "node:timers/promises";
import { BACKGROUND_CONTEXT as context } from "@earendil-works/chord/context";
import { createModels } from "@earendil-works/pi-ai/models";
import { createRegistry, defineExtension, Harness, type TaskId } from "@earendil-works/pi-durable";
import { openNodeSqliteStorage } from "@earendil-works/pi-durable/storage/sqlite/node";
import { Ready, reportTasks } from "./tasks.ts";

export type Action =
  | { op: "submit"; crash?: boolean }
  | { op: "recover"; id: TaskId }
  | { op: "schedule" | "jobs" | "resume" }
  | { op: "abort"; id: TaskId }
  | { op: "signal"; id: TaskId; expected: "delivered" | "closed"; crash?: boolean };

assert.ok(process.send, "Run trial.test.ts to start a disposable worker");
const action: Action = JSON.parse(process.argv[2]);
const now = Number(process.argv[3]);
const { Report, Job, submit } = reportTasks(async () => {
  if (!("crash" in action && action.crash)) return;
  // Keep IPC open and prevent the success commit until the parent kills us.
  process.once("disconnect", () => process.exit(1));
  process.send!("created");
  await new Promise<never>(() => {});
});

const registry = createRegistry();
registry.install(defineExtension({ name: "trial", tasks: [Report, Job] }));
const harness = await Harness.open(await openNodeSqliteStorage("trial.sqlite"), {
  models: createModels(), registry, now: () => now, onWake: () => {},
  onReport: report => { console.error(report); process.exitCode = 1; },
}, context);

try {
  const root = await harness.root(context);
  const ownership = { kind: "conversation" } as const;
  switch (action.op) {
    case "submit": {
      const first = await submit(root, "atlas-1");
      assert.deepEqual(await submit(root, "atlas-1"), first);
      const submission = await harness.submission(first.submission, context);
      assert.equal((await submission?.status(context))?.status, "done");
      const receipt = await harness.waitForTask(first.task, context);
      assert.equal(receipt.state.outcome.status, "completed");
      break;
    }
    case "recover": {
      const task = await harness.getTask(action.id, context);
      assert.equal(task?.state.status, "pending");
      assert.equal(task.restarts, 1);
      assert.partialDeepStrictEqual(task.state.checkpoint, { phase: "write" });
      await harness.waitForTask(action.id, context);
      break;
    }
    case "schedule":
      await root.commit(async tx => {
        for (const name of ["Due", "Cancelled"]) {
          await tx.createTask(Report, { name, when: 2000 }, { ownership });
        }
      }, context);
      break;
    case "jobs":
      await root.commit(async tx => {
        for (const name of ["A", "B"]) await tx.createTask(Job, { name }, { ownership });
      }, context);
      break;
    case "abort":
      assert.equal(await harness.abortTask(action.id, context), "marked");
      assert.equal((await harness.waitForTask(action.id, context)).state.outcome.status, "aborted");
      break;
    case "signal":
      assert.equal(await harness.signal(action.id, Ready, "go", { name: "B" }, context), action.expected);
      break;
    case "resume":
      break;
    default:
      assert.fail("Unknown trial action");
  }

  harness.resume();
  while (harness.wake().active) await setImmediate();
  if (action.op === "schedule") assert.deepEqual(harness.wake(), { active: false, at: 2000 });
} finally {
  await harness.close(context);
}
