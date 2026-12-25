import assert from "node:assert/strict";
import { appendFileSync, readFileSync, writeFileSync } from "node:fs";
import { BACKGROUND_CONTEXT as context } from "@earendil-works/chord/context";
import {
  defineDoc, defineSignal, defineTask, type Conversation, type TaskId,
} from "@earendil-works/pi-durable";
import { obj, str } from "@earendil-works/pi-schema";

export const Ready = defineSignal({ name: "trial.ready", version: 1, schema: obj({ name: str() }) });

type Input = { name: string; when: "now" | "signal" | number };
type Step = { phase: "prepare" } | { phase: "write"; text: string };
type Result = { effect: "created" | "verified"; at: number };

// The fixture owns a private directory. Only a missing file permits a new write.
function reconcile(path: string, text: string) {
  try {
    return readFileSync(path).equals(Buffer.from(text)) ? "verified" : "conflict";
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
  }
  writeFileSync(path, text, { flag: "wx", flush: true });
  return "created";
}

const aborted = () => ({ status: "terminal", outcome: { status: "aborted" } } as const);

export function reportTasks(afterCreate: () => Promise<void>) {
  const Report = defineTask<Input, Step, Result>({
    name: "trial.report",
    version: 1,
    initial: () => ({ phase: "prepare" }),
    phases: {
      prepare(task, runtime, ctx) {
        const { name, when } = task.input;
        const checkpoint = { phase: "write", text: `Report ${name} for task ${task.id}\n` } as const;
        if (typeof when === "number") return runtime.sleepUntil(when, checkpoint, ctx);
        if (when === "signal") {
          return runtime.commit(() => ({ status: "sleeping", signals: [Ready.key("go")], checkpoint }), ctx);
        }
        return runtime.commit(() => ({ status: "running", checkpoint }), ctx);
      },
      async write(task, runtime, ctx) {
        const { name, when } = task.input;
        if (when === "signal") {
          const signal = await runtime.readSignal(Ready, "go", ctx);
          assert.equal(task.state.wake?.reason, "signal");
          assert.ok(signal?.kind === "value" && signal.value.name === name);
        }
        const at = runtime.now();
        if (typeof when === "number") assert.ok(at >= when);
        const effect = reconcile(`${name}.txt`, task.state.checkpoint.text);
        appendFileSync("effects.log", `${name} ${effect}\n`);
        if (effect === "created") await afterCreate();
        if (effect === "conflict") {
          const error = { message: `Unexpected contents in ${name}.txt` };
          return runtime.commit(() => ({ status: "terminal", outcome: { status: "failed", error } }), ctx);
        }
        const result: Result = { effect, at };
        await runtime.commit(() => ({ status: "terminal", outcome: { status: "completed", result } }), ctx);
      },
    },
    abort: (_task, runtime, ctx) => runtime.commit(aborted, ctx),
  });

  // Each independent job waits only for its own report.
  type JobStep = { phase: "start" } | { phase: "finish"; child: TaskId<Result> };
  const Job = defineTask<{ name: string }, JobStep, Result>({
    name: "trial.job",
    version: 1,
    initial: () => ({ phase: "start" }),
    phases: {
      start: (task, runtime, ctx) => runtime.commit(async tx => {
        const child = await tx.createTask(Report, { name: task.input.name, when: "signal" }, {
          ownership: { kind: "task", taskId: task.id },
        });
        return { status: "waiting", on: [child], policy: "allSettled", checkpoint: { phase: "finish", child } };
      }, ctx),
      async finish(task, runtime, ctx) {
        const [outcome] = await runtime.outcomes([task.state.checkpoint.child], ctx);
        await runtime.commit(() => ({ status: "terminal", outcome }), ctx);
      },
    },
    abort: (_task, runtime, ctx) => runtime.commit(aborted, ctx),
  });

  // requestId identifies a submission. Keep its custom task ID in the same transaction.
  const Reports = defineDoc<Record<string, TaskId<Result>>>({
    kind: "trial.reports", version: 1, scope: "conversation", history: "latest", fork: "initial",
    initial: () => ({}), checkpointWhen: () => false,
  });

  function submit(root: Conversation, requestId: string) {
    return root.commit(async tx => {
      const entry = { kind: "trial.request", data: { name: "Atlas" } };
      const submission = await root.admit(tx, { type: "write", entry, requestId });
      const reports = await tx.doc(Reports, root.id);
      reports[submission] ??= await tx.createTask(Report, { ...entry.data, when: "now" }, {
        ownership: { kind: "conversation" },
      });
      return { submission, task: reports[submission] };
    }, context);
  }

  return { Report, Job, submit };
}
