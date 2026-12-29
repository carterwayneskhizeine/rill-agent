import { BACKGROUND_CONTEXT as ctx } from "@earendil-works/chord/context";
import type { Conversation, Cursor, TaskId, TaskRecord } from "@earendil-works/pi-durable";
import type { TurnEvent } from "./execute.ts";
import { Continue, definition, EvidenceDoc, type Checkpoint, type Launch, type TaskGrants } from "./task-phase.ts";
import { doubts, hash, TaskStoreError, validateInput, validEvidence, validInput, type TaskInput, type WorkerModel } from "./task-evidence.ts";
import { nativeId, setLocation, type openConversations } from "./conversation.ts";
import { archivedTasks, rejectArchivedRequest } from "./archive.ts";
import { realpathSync } from "node:fs";
import { taskResults } from "./task-results.ts";
import { selectModel } from "./execute.ts";
import { readMcpConfig } from "./mcp.ts";
import { checkWorkspace } from "../../ai/src/auth.ts";

export type { TaskGrants };
type Saved = TaskRecord<TaskInput, Checkpoint, number>;
export type TaskSubmission = Omit<TaskInput, "requestId" | "created"> & { requestId?: string };
const refuse = (message: string) => new TaskStoreError(message, "refused");

function content(input: TaskSubmission) {
  return JSON.stringify({ goal: input.goal, workspace: input.workspace,
    directory: input.workspace ?? input.cwd, check: input.check });
}

export function taskCommands(conversations: Awaited<ReturnType<typeof openConversations>>,
    taskDefinition: ReturnType<typeof definition>, launches: Map<TaskId, Launch>) {
  const { harness } = conversations;
  const starting = new Set<TaskId>();

  async function inspect(id: string) {
    if (/^[a-f0-9]{12}$/.test(id) && archivedTasks().some(task => task.id === id)) {
      throw refuse("This task is archived. Use the CLI guide to inspect a copy.");
    }
    let taskId: TaskId<number>;
    try { taskId = nativeId(id) as TaskId<number>; } catch { throw refuse("Use an ID from rill task list."); }
    const task = await harness.getTask(taskId, ctx) as Saved | undefined;
    if (!task || task.kind !== taskDefinition.definition.name) throw refuse("Unknown task.");
    if (task.version !== taskDefinition.definition.version || !validInput(task.input)) {
      throw new TaskStoreError("Unsupported task version or input.", "damaged");
    }
    const evidence = await harness.snapshot(EvidenceDoc, String(task.id), ctx);
    if (!evidence?.conversation || !validEvidence({ attempts: evidence.attempts })) {
      throw new TaskStoreError("Invalid task evidence.", "damaged");
    }
    const { state, input } = task;
    const { attempts } = evidence;
    const last = attempts.at(-1);
    if (attempts.some((attempt, i) => attempt.attempt !== i + 1) ||
        (state.status === "terminal" && state.outcome.status === "completed" &&
          (last?.outcome !== "passed" || state.outcome.result !== last.attempt))) {
      throw new TaskStoreError("Task evidence and its terminal receipt do not agree.", "damaged");
    }
    const status = state.status === "terminal"
      ? state.outcome.status === "completed" ? "complete" : state.outcome.status === "aborted" ? "cancelled" : "faulted"
      : launches.has(task.id) ? "running"
      : !last ? "pending" : last.outcome ?? "interrupted";
    const remaining = last && status !== "complete" ? [
      ...doubts(last),
      ...(last.check ?? []).flatMap(entry => entry.kind === "expect"
        ? entry.matches ? [] : [`The file ${JSON.stringify(entry.path)} does not contain the expected content.`]
        : entry.passed ? [] : ["The check command failed."]),
    ] : [];
    if (evidence.waiting && state.status !== "terminal") remaining.unshift(evidence.waiting);
    return { task, view: {
      ...input, id, state: status, attempts, remaining, worker: evidence.worker, origin: String(task.conversationId), cancelled: status === "cancelled",
      conversation: String(evidence.conversation),
      updated: task.endedAt ? new Date(task.endedAt).toISOString() : last?.started ?? input.created,
      durable: { id: task.id, version: task.version, status: state.status, restarts: task.restarts ?? 0,
        phase: state.checkpoint?.phase, abortRequested: task.abortRequested, outcome: state.outcome?.status },
    } };
  }

  async function readTask(id: string) { return (await inspect(id)).view; }

  async function listTasks(origin?: Conversation) {
    const result = [];
    let cursor: Cursor | undefined;
    do {
      const page = await harness.commit(tx => tx.scanTasks({ kind: taskDefinition.definition.name, conversationId: origin?.id }, 100, cursor), ctx);
      cursor = page.next;
      for (const item of page.items) {
        const id = String(item.id);
        try {
          const { state, created, updated, goal, attempts, worker, origin: taskOrigin } = await readTask(id);
          if (!origin || worker) result.push({ id, state, created, updated, goal, attempts: attempts.length, worker, origin: taskOrigin });
        } catch (error) {
          result.push({ id, state: "damaged", reason: (error as Error).message });
        }
      }
    } while (cursor);
    return origin ? result : [...result, ...archivedTasks()];
  }

  async function createTask(submission: TaskSubmission, origin?: Conversation, model?: WorkerModel, signal?: AbortSignal) {
    const requestId = submission.requestId ?? "auto-" + hash(content(submission)).slice(0, 32);
    const input = { ...submission, requestId, created: new Date().toISOString() };
    validateInput(input);
    if (!validInput(input)) throw refuse("Use a valid goal and check.");
    if (input.workspace) checkWorkspace(input.workspace);
    const main = origin ?? await harness.root(ctx);
    const receipt = await main.commit(async tx => {
      signal?.throwIfAborted();
      const key = (model ? "rill.worker:" : "rill.task:") + requestId;
      const prior = await tx.submissionByRequest(main.id, key);
      if (prior) {
        const entry = prior.entry && await tx.entry(prior.entry);
        const id = (entry?.data as { task?: number } | undefined)?.task as TaskId;
        const task = id && await tx.task(id);
        if (!task || task.kind !== taskDefinition.definition.name || !validInput(task.input)) {
          throw new TaskStoreError("Invalid task admission receipt.", "damaged");
        }
        if (content(task.input) !== content(input)) throw refuse(`The request ID already belongs to task ${id}.`);
        return { id, created: false };
      }
      if (!model) rejectArchivedRequest(requestId);
      const id = await tx.createTask(taskDefinition, input, { ownership: { kind: "conversation" }, background: true });
      const worker = await tx.createConversation({ ownership: { kind: "task", taskId: id } });
      await setLocation(tx, worker.id, { cwd: input.cwd, workspace: input.workspace, role: "worker" });
      const evidence = await tx.doc(EvidenceDoc, String(id), null);
      evidence.conversation = worker.id;
      if (model) evidence.worker = model;
      const entry = await tx.appendEntry(main.id, { kind: "rill.task-admission", data: { task: id } });
      // Passive receipt, with no input to place or model run to start.
      await tx.createSubmission({ conversationId: main.id, type: "write", status: "done", requestId: key, entry: entry.id });
      return { id, created: true };
    }, ctx);
    return { view: await readTask(String(receipt.id)), created: receipt.created };
  }

  async function cancelTask(id: string) {
    const { task } = await inspect(id);
    await harness.abortTask(task.id, ctx);
    await harness.waitForTask(task.id, ctx);
    const view = await readTask(id);
    if (!view.cancelled) throw refuse(`The task is already ${view.state}.`);
    return view;
  }

  // A foreground command waits for a different sleep key or a terminal
  // receipt. Signal delivery itself can publish the earlier sleep again.
  async function waitForBoundary(id: TaskId, previous?: string, wake?: () => Promise<unknown>) {
    const settled = Promise.withResolvers<void>();
    void settled.promise.catch(() => {});
    const check = (task: TaskRecord<unknown, unknown, unknown> | undefined) => {
      const state = task?.state;
      if (state?.status === "terminal" || (state?.status === "sleeping" &&
          (state.checkpoint as Checkpoint).key !== previous)) settled.resolve();
    };
    const watch = harness.observeCommits({
      advance({ changes }) {
        for (const change of changes) if (change.type === "task" && change.value.id === id) check(change.value);
      },
      end() { settled.reject(new Error("The shared runtime closed.")); },
    });
    try {
      if (wake) await wake();
      check(await harness.getTask(id, ctx));
      await settled.promise;
    } finally { watch.detach(); }
  }

  async function startTask(id: string, launch: Launch) {
    const { task, view } = await inspect(id);
    const { grants, interrupt } = launch;
    if (starting.has(task.id) || launches.has(task.id)) throw refuse("This task already has a running attempt.");
    if (task.state.status === "terminal") throw refuse(`The task is ${view.state}.`);
    if ((view.workspace || view.attempts.at(-1)?.effects.length) && !grants.workspace) throw refuse("Pass --workspace again for this task.");
    if (grants.workspace && (grants.workspace !== (view.workspace ?? view.cwd) ||
        realpathSync(grants.workspace) !== grants.workspace)) throw refuse("Pass the original workspace again for this task.");
    if (grants.workspace) checkWorkspace(grants.workspace);
    if (view.check?.command && !grants.commands.includes(view.check.command)) {
      throw refuse("Grant the saved check command again with --allow-bash.");
    }
    if ((view.state === "pending") !== (grants.command === "run") &&
        !(view.worker && view.state === "pending" && grants.command === "resume")) {
      throw refuse(view.state === "pending" ? "Use rill task run first." : "Use rill task resume for this task.");
    }
    starting.add(task.id);
    const release = () => {
      launches.delete(task.id);
      starting.delete(task.id);
    };
    try {
      harness.resume();
      await waitForBoundary(task.id);
      interrupt.throwIfAborted();
      const ready = await harness.getTask(task.id, ctx) as Saved;
      if (ready.state.status === "terminal") {
        release();
        return { done: Promise.resolve() };
      }
      if (ready.state.status !== "sleeping") throw refuse("The task is not ready for a launch.");
      const key = ready.state.checkpoint.key;
      // Copy model selection, but keep credentials and tool grants in memory.
      if (view.worker) {
        const model = grants.model ?? view.worker.model;
        const thinking = grants.thinking ?? (model === view.worker.model ? view.worker.thinking : undefined);
        const mcp = launch.mcp ?? readMcpConfig(grants.mcpConfig);
        if (model !== view.worker.model || thinking !== view.worker.thinking) {
          await harness.commit(async tx => {
            (await tx.doc(EvidenceDoc, String(task.id), null)).worker = { model, ...(thinking ? { thinking } : {}) };
          }, ctx);
        }
        launch = { ...launch, mcp, background: true, grants: { ...grants, model, thinking, mcpConfig: undefined }, settings: {
          ...launch.settings, maxCalls: launch.settings.maxCalls ?? 24,
        } };
      }
      interrupt.throwIfAborted();
      launches.set(task.id, launch);
      const wake = Promise.withResolvers<void>();
      const done = waitForBoundary(task.id, key, async () => {
        const result = await harness.signal(task.id, Continue, key, true, ctx);
        if (result !== "delivered" && result !== "duplicate" && result !== "closed") throw refuse("Cannot wake this task.");
        wake.resolve();
      }).finally(release);
      void done.catch(wake.reject);
      await wake.promise;
      return { done };
    } catch (error) {
      release();
      throw error;
    }
  }

  async function dispatchTask(submission: TaskSubmission, launch: Omit<Launch, "emit" | "interrupt">,
      origin?: Conversation, admissionSignal?: AbortSignal) {
    if (submission.check?.command) throw refuse("Background checks use --expect for exact file content.");
    const { grants, settings } = launch;
    const model = selectModel(grants.model, settings.model);
    const receipt = await createTask(submission, origin,
      { model, ...(grants.thinking ? { thinking: grants.thinking } : {}) }, admissionSignal);
    if (receipt.created) {
      await startTask(receipt.view.id, { ...launch, grants: { ...grants, model },
        emit() {}, interrupt: new AbortController().signal });
    }
    return { id: receipt.view.id, state: (await readTask(receipt.view.id)).state, created: receipt.created };
  }

  async function resumeWorker(id: string, launch: Omit<Launch, "emit" | "interrupt">, origin?: Conversation) {
    const { task, view } = await inspect(id);
    if (!view.worker || (origin && task.conversationId !== origin.id)) throw refuse("Unknown background task in this conversation.");
    await startTask(id, { ...launch, emit() {}, interrupt: new AbortController().signal });
    return { id, state: (await readTask(id)).state };
  }

  async function activity(origin: Conversation, after?: number) {
    const active = await Promise.all([...launches].flatMap(([id, launch]) => launch.background ? [harness.getTask(id, ctx)] : []));
    const running = active.filter(task => task?.conversationId === origin.id && task.state.status !== "terminal").length;
    return { running, ...await taskResults(origin, after, after === undefined ? 100 : Infinity) };
  }

  async function runTask(id: string, grants: TaskGrants, emit: (event: TurnEvent) => void,
      interrupt: AbortSignal, settings: Launch["settings"], windowLimit?: number) {
    const { view } = await inspect(id);
    if (view.worker) throw refuse("Use background task resume.");
    const { done } = await startTask(id, { grants, emit, interrupt, settings, windowLimit });
    await done;
    const latest = await readTask(id);
    const last = latest.attempts.at(-1);
    return { state: latest.state, attempt: last?.attempt ?? 0, session: latest.conversation, turn: last?.turn ?? null,
      outcome: latest.cancelled ? "cancelled" : last?.outcome ?? latest.state, check: last?.check ?? null,
      reason: latest.cancelled ? "The task was cancelled." : last?.reason ?? "Inspect the task before continuing.",
      exitCode: latest.state === "complete" ? 0 : latest.cancelled || interrupt.aborted ? 130 : 1 };
  }

  return { activity, createTask, dispatchTask, listTasks, readTask, resumeWorker, runTask, cancelTask };
}

export type TaskRunOutcome = Awaited<ReturnType<ReturnType<typeof taskCommands>["runTask"]>>;
