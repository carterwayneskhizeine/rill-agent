// Route B runtime shared by the persistent scheduler and the helper that
// creates work without a running scheduler. It opens the Pi Durable Harness
// over one SQLite file, registers the custom Rill task, and keeps the map
// from a submission request ID to the Durable task and the Rill task ID.
import { mkdirSync } from "node:fs";
import { BACKGROUND_CONTEXT as context } from "@earendil-works/chord/context";
import { createModels } from "@earendil-works/pi-ai/models";
import {
  createRegistry, defineDoc, defineExtension, Harness,
  type Conversation, type TaskId,
} from "@earendil-works/pi-durable";
import { openNodeSqliteStorage } from "@earendil-works/pi-durable/storage/sqlite/node";
import { createTask, listTasks, readTask, type TaskCheck, type TaskView } from "../../../packages/agent/src/task-store.ts";
import { databasePath, logDirectory, stateDirectory } from "./paths.ts";
import { makeRillTask, rillSnapshot, type SchedulerDeps, type RillTaskInput } from "./rill-task.ts";

export const runtimeContext = context;

const TaskMap = defineDoc<{ byRequest: Record<string, number>; byRill: Record<string, number> }>({
  kind: "experiment.rill-task-map", version: 1, scope: "conversation", history: "latest",
  fork: "initial", initial: () => ({ byRequest: {}, byRill: {} }), checkpointWhen: () => false,
});

export interface DurableRuntime {
  harness: Harness;
  root: Conversation;
  deps: SchedulerDeps;
  task: ReturnType<typeof makeRillTask>;
}

export function prepareStateDirectory() {
  mkdirSync(stateDirectory(), { recursive: true, mode: 0o700 });
  mkdirSync(logDirectory(), { recursive: true, mode: 0o700 });
}

export async function openDurableRuntime(deps: SchedulerDeps): Promise<DurableRuntime> {
  prepareStateDirectory();
  const storage = await openNodeSqliteStorage(databasePath());
  const registry = createRegistry();
  const task = makeRillTask(deps);
  registry.install(defineExtension({ name: "rill-bridge", tasks: [task] }));
  let harness: Harness;
  try {
    harness = await Harness.open(storage, {
      models: createModels(), registry,
      onReport: report => { console.error(JSON.stringify({ report })); },
    }, context);
  } catch (error) {
    await storage.close(context).catch(() => {});
    throw error;
  }
  const root = await harness.root(context);
  return { harness, root, deps, task };
}

export interface EnqueueInput {
  requestId?: string;
  goal?: string;
  workspace?: string | null;
  cwd?: string;
  check?: TaskCheck | null;
  mode?: "start" | "resume";
  rillTaskId?: string;
}

export interface EnqueueResult {
  taskId: number;
  rillTaskId: string;
  requestId: string;
  rillCreated: boolean;
  durableCreated: boolean;
}

export async function enqueueTask(runtime: DurableRuntime, input: EnqueueInput,
    options: { startScheduler?: boolean } = {}): Promise<EnqueueResult> {
  const { harness, root } = runtime;
  const mode = input.mode ?? "start";
  let rillTaskId: string;
  let rillCreated = false;
  if (mode === "resume") {
    if (input.rillTaskId === undefined) throw new Error("Resume needs a Rill task ID.");
    rillTaskId = input.rillTaskId;
  } else {
    const created = await createTask({
      requestId: input.requestId, goal: input.goal ?? "", workspace: input.workspace ?? null,
      cwd: input.cwd ?? process.cwd(), check: input.check ?? null,
    });
    rillTaskId = created.id;
    rillCreated = created.created;
  }
  const view = readTask(rillTaskId);
  if (mode === "resume" && ["complete", "cancelled", "pending", "running"].includes(view.state)) {
    throw new Error(`The Rill task is ${view.state}; it cannot be resumed.`);
  }
  const requestId = view.requestId;
  const result = await root.commit(async tx => {
    const map = await tx.doc(TaskMap, root.id);
    const existingId = map.byRequest[requestId];
    if (existingId !== undefined) {
      const existing = await tx.task(existingId as TaskId);
      const live = existing !== undefined && existing.state.status !== "terminal";
      if (live || mode === "start") {
        return {
          taskId: existingId, rillTaskId, requestId,
          rillCreated, durableCreated: false,
        };
      }
    }
    const taskId = await tx.createTask(runtime.task,
      { rillTaskId, requestId, mode },
      { ownership: { kind: "conversation" }, background: true },
    );
    map.byRequest[requestId] = taskId;
    map.byRill[rillTaskId] = taskId;
    return { taskId, rillTaskId, requestId, rillCreated, durableCreated: true };
  }, context);
  if (options.startScheduler !== false) harness.resume();
  return result;
}

export async function resolveTaskId(runtime: DurableRuntime,
    query: { durableId?: string; requestId?: string; rillId?: string }): Promise<number | undefined> {
  if (query.durableId !== undefined) {
    const id = Number(query.durableId);
    return Number.isSafeInteger(id) && id > 0 ? id : undefined;
  }
  const map = await runtime.harness.snapshot(TaskMap, runtime.root.id, context);
  if (map === undefined) return undefined;
  if (query.requestId !== undefined) return map.byRequest[query.requestId];
  if (query.rillId !== undefined) return map.byRill[query.rillId];
  return undefined;
}

export interface TaskStatus {
  durable: {
    id: number; kind: string; status: string; checkpoint: unknown; outcome: unknown;
    restarts: number;
  } | null;
  rill: ReturnType<typeof summarizeView> | null;
  worker: { pid: number; live: boolean; attempt: number } | null;
}

function summarizeView(view: TaskView) {
  const latest = view.attempts.at(-1);
  return {
    id: view.id, requestId: view.requestId, goal: view.goal.split("\n")[0], state: view.state,
    workspace: view.workspace, taskCheck: view.check, check: latest?.check ?? null,
    outcome: latest?.outcome ?? null, reason: latest?.reason ?? null, cancelled: view.cancelled,
    remaining: view.remaining, attempts: view.attempts.length,
    attempt: latest === undefined ? null : {
      attempt: latest.attempt, started: latest.started, pid: latest.owner.pid, live: latest.live,
      session: latest.session ?? null, outcome: latest.outcome ?? null, reason: latest.reason ?? null,
      check: latest.check ?? null, turn: latest.turn ?? null,
    },
    progress: latest === undefined ? { effects: 0, savedEffects: 0, calls: 0, endedCalls: 0 } : {
      effects: latest.effects.length,
      savedEffects: latest.effects.filter(effect => effect.phase === "saved").length,
      calls: latest.calls.length,
      endedCalls: latest.calls.filter(call => call.phase === "ended").length,
    },
    snapshot: rillSnapshot(view),
  };
}

export async function taskStatus(runtime: DurableRuntime, taskId: number): Promise<TaskStatus | null> {
  const record = await runtime.harness.getTask(taskId as TaskId, context);
  if (record === undefined) return null;
  const input = record.input as Partial<RillTaskInput> | null;
  let view: TaskView | undefined;
  if (typeof input?.rillTaskId === "string") {
    try { view = readTask(input.rillTaskId); } catch { view = undefined; }
  }
  const latest = view?.attempts.at(-1);
  const state = record.state;
  return {
    durable: {
      id: record.id, kind: record.kind, status: state.status,
      checkpoint: state.status === "pending" || state.status === "running" ? state.checkpoint : null,
      outcome: state.status === "terminal" || state.status === "completing" ? state.outcome : null,
      restarts: record.restarts ?? 0,
    },
    rill: view === undefined ? null : summarizeView(view),
    worker: view === undefined || latest === undefined ? null : {
      pid: latest.owner.pid, live: latest.live, attempt: latest.attempt,
    },
  };
}

export async function listTaskStatuses(runtime: DurableRuntime) {
  const map = await runtime.harness.snapshot(TaskMap, runtime.root.id, context);
  const ids = new Set<number>(map === undefined ? [] : Object.values(map.byRequest));
  const rillTasks = listTasks();
  for (const task of rillTasks) {
    if (task.id !== null) {
      try {
        const view = readTask(task.id);
        const mapped = map?.byRill[view.id];
        if (mapped !== undefined) ids.add(mapped);
      } catch { /* damaged task stays in the Rill list only */ }
    }
  }
  const statuses: TaskStatus[] = [];
  for (const id of ids) {
    const status = await taskStatus(runtime, id);
    if (status !== null) statuses.push(status);
  }
  return statuses;
}

export async function closeRuntime(runtime: DurableRuntime) {
  await runtime.harness.close(context);
}

export async function findRillIdByRequest(runtime: DurableRuntime, requestId: string): Promise<string | undefined> {
  const map = await runtime.harness.snapshot(TaskMap, runtime.root.id, context);
  const taskId = map?.byRequest[requestId];
  if (taskId === undefined) return undefined;
  const record = await runtime.harness.getTask(taskId as TaskId, context);
  const input = record?.input as Partial<RillTaskInput> | null;
  return typeof input?.rillTaskId === "string" ? input.rillTaskId : undefined;
}

export async function findDurableIdByRill(runtime: DurableRuntime, rillId: string): Promise<number | undefined> {
  const map = await runtime.harness.snapshot(TaskMap, runtime.root.id, context);
  return map?.byRill[rillId];
}
