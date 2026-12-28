import { BACKGROUND_CONTEXT as ctx } from "@earendil-works/chord/context";
import { createModels } from "@earendil-works/pi-ai/models";
import { createRegistry, defineExtension, Harness, type TaskRecord } from "@earendil-works/pi-durable";
import { openNodeSqliteStorage } from "@earendil-works/pi-durable/storage/sqlite/node";
import { spawn } from "node:child_process";
import { closeSync, constants, existsSync, fstatSync, lstatSync, mkdirSync, mkdtempSync, openSync,
  readSync, readdirSync, realpathSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { backup, DatabaseSync } from "node:sqlite";
import { homedir } from "node:os";
import { dirname, join } from "node:path";
import type { TurnEvent } from "./execute.ts";
import { Continue, definition, EvidenceDoc, type Checkpoint, type Launch, type TaskGrants } from "./task-phase.ts";
import { doubts, hash, TaskStoreError, validateInput, validEvidence, validInput, type TaskInput } from "./task-evidence.ts";

export type { TaskGrants };
type Saved = TaskRecord<TaskInput, Checkpoint, number>;
const refuse = (message: string) => new TaskStoreError(message, "refused");

function directory() {
  const dir = join(homedir(), ".rill", "tasks");
  let parent = dir;
  while (!existsSync(parent) && dirname(parent) !== parent) parent = dirname(parent);
  if (realpathSync(parent) !== parent) throw refuse("Use a task directory without links.");
  mkdirSync(dir, { recursive: true, mode: 0o700 });
  const stat = lstatSync(dir);
  if (!stat.isDirectory() || stat.uid !== process.getuid?.() || stat.mode & 0o077) {
    throw refuse("Use a private task directory with mode 700.");
  }
  return dir;
}

function database(id: string) {
  if (!/^[a-f0-9]{12}$/.test(id)) throw refuse("Use an ID from rill task list.");
  const file = join(directory(), id + ".sqlite");
  for (const path of [file, file + "-wal", file + "-shm", file + "-journal"]) {
    const info = lstatSync(path, { throwIfNoEntry: false });
    if (!info && path === file) {
      if (existsSync(join(directory(), id + ".jsonl"))) throw refuse("Inspect this legacy task with the previous version.");
      throw refuse("Unknown task.");
    }
    if (info && (!info.isFile() || info.nlink !== 1 || info.uid !== process.getuid?.() || info.mode & 0o077)) {
      throw refuse("Use private task files without links and with mode 600.");
    }
  }
  return file;
}

// flock(2) belongs to the open file description shared with the short-lived
// helper on fd 3. Keep our descriptor until Durable has closed SQLite. Never
// steal a lock by age, even if the writer is stopped or suspended.
async function lock(path: string, seconds = 0) {
  const fd = openSync(path, constants.O_RDONLY | constants.O_NOFOLLOW);
  const status = await new Promise<number | null>(resolve => {
    const child = spawn("/usr/bin/flock", ["-w", String(seconds), "3"], { stdio: ["ignore", "ignore", "ignore", fd] });
    child.once("error", () => resolve(null));
    child.once("close", resolve);
  });
  if (status === 0) {
    const inode = fstatSync(fd);
    return {
      check() {
        const now = lstatSync(path);
        if (inode.ino !== now.ino || inode.dev !== now.dev) throw refuse("The task file was replaced.");
      },
      release() { closeSync(fd); },
    };
  }
  closeSync(fd);
  if (status !== 1) throw refuse("Cannot lock the task. Install util-linux flock on Linux.");
}

async function usingHarness<T>(file: string, readOnly: boolean, launch: Launch | undefined,
    use: (h: Harness) => Promise<T>) {
  const registry = createRegistry();
  registry.install(defineExtension({ name: "rill", tasks: [definition(launch)] }));
  // SqliteStorage.open initializes the migration table even for a viewer.
  // Run that initialization only on a consistent private SQLite backup.
  const temp = readOnly ? mkdtempSync(join(dirname(file), ".view-")) : undefined;
  try {
    if (temp) {
      const source = new DatabaseSync(file, { readOnly: true, timeout: 5000 });
      file = join(temp, "snapshot.sqlite");
      try { await backup(source, file); } finally { source.close(); }
    }
    const storage = await openNodeSqliteStorage(file);
    const h = await Harness.open(storage, { models: createModels(), registry, readOnly }, ctx);
    try { return await use(h); } finally { await h.close(ctx); }
  } finally { if (temp) rmSync(temp, { recursive: true, force: true }); }
}

async function inspect(h: Harness, id: string, busy: boolean) {
  const { items } = await h.commit(tx => tx.scanTasks({}, 2), ctx);
  const task = items[0] as Saved;
  if (items.length !== 1 || task.kind !== "rill.task" || task.owner || task.background) throw new Error();
  if (task.version !== definition().definition.version) throw refuse("Unsupported task version. Check the installed version of Rill.");
  const { state, input } = task;
  if (!validInput(input) || hash(input.requestId).slice(0, 12) !== id) throw new Error();
  validateInput(input);
  const evidence = await h.snapshot(EvidenceDoc, ctx);
  if (!evidence || !validEvidence(evidence)) throw new Error();
  const { attempts } = evidence;
  const last = attempts.at(-1);
  if (attempts.some((a, i) => a.attempt !== i + 1)) throw new Error();
  let status: string;
  if (state.status === "terminal") {
    status = state.outcome.status === "completed" ? "complete" : state.outcome.status === "aborted" ? "cancelled" : "faulted";
    if (status === "complete" && (last?.outcome !== "passed" || state.outcome.result !== last.attempt)) throw new Error();
  } else if (state.status === "completing" || state.status === "waiting") {
    throw new Error();
  } else if (state.checkpoint.phase === "start" && !last) {
    status = "pending";
  } else {
    if (state.checkpoint.phase !== "recover" || typeof state.checkpoint.key !== "string" || !last) throw new Error();
    if (state.status === "sleeping" && (!last.outcome || last.outcome === "passed" || last.outcome === "cancelled")) {
      throw new Error();
    }
    status = state.status === "sleeping" ? last.outcome ?? "interrupted" : busy ? "running" : "interrupted";
  }
  const remaining = last && status !== "complete" ? [
    ...doubts(last),
    ...(last.check ?? []).flatMap(entry => entry.kind === "expect"
      ? entry.matches ? [] : [`The file ${JSON.stringify(entry.path)} does not contain the expected content.`]
      : entry.passed ? [] : ["The check command failed."]),
  ] : [];
  const view = { ...input, id, state: status, attempts, remaining, cancelled: status === "cancelled",
    updated: task.endedAt ? new Date(task.endedAt).toISOString() : last?.started ?? input.created,
    durable: { id: task.id, version: task.version, status: state.status, restarts: task.restarts ?? 0,
      phase: state.checkpoint?.phase, abortRequested: task.abortRequested, outcome: state.outcome?.status } };
  return { task, view };
}

export async function readTask(id: string) {
  const file = database(id);
  const probe = await lock(file);
  probe?.release();
  try {
    return await usingHarness(file, true, undefined, async h => (await inspect(h, id, !probe)).view);
  } catch (error) {
    if (error instanceof TaskStoreError) throw error;
    throw new TaskStoreError("Damaged or incompatible task database. Preserve the file and check its format.", "damaged");
  }
}

export async function listTasks() {
  const dir = directory();
  const result = [];
  for (const name of readdirSync(dir).sort()) {
    if (/^[a-f0-9]{12}\.jsonl$/.test(name)) {
      result.push({ id: name.slice(0, 12), state: "legacy", file: join(dir, name),
        reason: "Inspect with the previous Rill version before archiving." });
      continue;
    }
    if (!/^[a-f0-9]{12}\.sqlite$/.test(name)) continue;
    const id = name.slice(0, 12);
    try {
      const { state, created, updated, goal, attempts } = await readTask(id);
      result.push({ id, state, created, updated, goal, attempts: attempts.length });
    } catch (error) {
      result.push({ id, state: "damaged", file: join(dir, name), reason: (error as Error).message });
    }
  }
  return result;
}

type Submission = Omit<TaskInput, "requestId" | "created"> & { requestId?: string };
function content(input: Submission) {
  return JSON.stringify({ goal: input.goal, workspace: input.workspace,
    directory: input.workspace ?? input.cwd, check: input.check });
}

// Old development builds assigned random task IDs. Only consult their first
// line for admission. Never interpret events or execute a legacy task.
function checkLegacyRequests(dir: string, requestId: string) {
  for (const name of readdirSync(dir)) {
    if (!/^[a-f0-9]{12}\.jsonl$/.test(name)) continue;
    const fd = openSync(join(dir, name), constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
    try {
      const info = fstatSync(fd);
      if (!info.isFile() || info.nlink !== 1 || info.mode & 0o077 || info.uid !== process.getuid?.()) throw new Error();
      const data = Buffer.alloc(Math.min(info.size, 16 * 1024 * 1024));
      const end = data.subarray(0, readSync(fd, data)).indexOf(10);
      if (end < 0) throw new Error();
      const header = JSON.parse(data.toString("utf8", 0, end));
      if (header.type !== "task" || typeof header.requestId !== "string") throw new Error();
      if (header.requestId === requestId) throw refuse(`Legacy task ${name} already uses this request ID. Inspect it with the previous version.`);
    } finally { closeSync(fd); }
  }
}

// Admission for custom tasks. Durable's submissionByRequest belongs to model
// submissions. Derive the database name and compare the entire request on reuse.
export async function createTask(submission: Submission) {
  const requestId = submission.requestId ?? "auto-" + hash(content(submission)).slice(0, 32);
  const input = { ...submission, requestId, created: new Date().toISOString() };
  validateInput(input);
  const dir = directory();
  if (!validInput(input)) throw refuse("Use a valid goal and check.");
  const id = hash(requestId).slice(0, 12);
  const file = join(dir, id + ".sqlite");
  const admission = await lock(dir, 10);
  if (!admission) throw refuse("Task creation is busy. Repeat the same request.");
  try {
    if (lstatSync(file, { throwIfNoEntry: false })) {
      const view = await readTask(id);
      if (view.requestId !== requestId || content(view) !== content(input)) {
        throw refuse(`The request ID is already used by task ${id}, created for the directory ${view.cwd}. Choose another ID.`);
      }
      return { view, created: false };
    }
    checkLegacyRequests(dir, requestId);
    const tmp = mkdtempSync(join(dir, ".create-"));
    try {
      const path = join(tmp, "task.sqlite");
      closeSync(openSync(path, "wx", 0o600));
      await usingHarness(path, false, undefined, async h => {
        const root = await h.root(ctx);
        await root.commit(async tx => {
          await tx.doc(EvidenceDoc);
          await tx.createTask(definition(), input, { ownership: { kind: "conversation" } });
        }, ctx);
      });
      renameSync(path, file);
    } finally { rmSync(tmp, { recursive: true, force: true }); }
    return { view: await readTask(id), created: true };
  } finally { admission.release(); }
}

type View = Awaited<ReturnType<typeof readTask>>;
function authorize(view: View, grants: TaskGrants) {
  if ((view.workspace || view.attempts.at(-1)?.effects.length) && !grants.workspace) throw refuse("Pass --workspace again for this task.");
  if (grants.workspace && grants.workspace !== (view.workspace ?? view.cwd)) {
    throw refuse(`Pass --workspace ${view.workspace ?? view.cwd} to use this task's directory.`);
  }
  const dir = directory();
  if (grants.workspace && (realpathSync(grants.workspace) !== grants.workspace || dir === grants.workspace || dir.startsWith(grants.workspace + "/") ||
      grants.workspace.startsWith(dir + "/"))) throw refuse("Keep task databases outside the workspace.");
  if (view.check?.command && !grants.commands.includes(view.check.command)) {
    throw refuse("Grant the saved check command again with --allow-bash.");
  }
  if (["complete", "cancelled", "faulted"].includes(view.state)) throw refuse(`The task is ${view.state}.`);
  if (view.state === "pending" && grants.command !== "run") throw refuse("The task has not started. Use rill task run.");
  if (view.state !== "pending" && grants.command === "run") throw refuse(`The task is ${view.state}. Use rill task resume.`);
}

async function abort(h: Harness, task: Saved) {
  await h.abortTask(task.id, ctx);
  await h.waitForTask(task.id, ctx);
}

// A marker carries an undelivered request to the single writer. Only
// Durable's terminal receipt acknowledges cancellation, including after a kill.
export async function cancelTask(id: string) {
  const file = database(id);
  const marker = file + ".cancel";
  if (!existsSync(marker)) {
    try { writeFileSync(marker, "", { flag: "wx", mode: 0o600 }); }
    catch (error) { if ((error as NodeJS.ErrnoException).code !== "EEXIST") throw error; }
  }
  const owner = await lock(file, 12);
  if (!owner) throw refuse("Cancellation requested. Check the task after the running process responds.");
  try {
    owner.check();
    await usingHarness(file, true, undefined, h => inspect(h, id, false));
    const view = await usingHarness(file, false, undefined, async h => {
      const { task } = await inspect(h, id, false);
      await abort(h, task);
      return (await inspect(h, id, false)).view;
    });
    rmSync(marker, { force: true });
    if (!view.cancelled) throw refuse(`The task is already ${view.state}.`);
    return view;
  } finally { owner.release(); }
}

export async function runTask(id: string, grants: TaskGrants, emit: (event: TurnEvent) => void) {
  const file = database(id);
  const owner = await lock(file);
  if (!owner) throw refuse("The task is running in another process.");
  const interrupt = new AbortController();
  const stop = () => interrupt.abort();
  process.on("SIGINT", stop);
  const marker = file + ".cancel";
  try {
    owner.check();
    const before = await usingHarness(file, true, undefined, async h => (await inspect(h, id, false)).view);
    const pendingCancel = existsSync(marker);
    if (!pendingCancel) authorize(before, grants);
    const launch = { grants, emit, interrupt: interrupt.signal, cancelled: () => existsSync(marker), check() {
      owner.check();
      if (existsSync(marker)) throw refuse("Cancellation requested.");
    } };
    const view = await usingHarness(file, false, launch, async h => {
      const { task } = await inspect(h, id, false);
      if (pendingCancel || existsSync(marker) || task.abortRequested) {
        await abort(h, task);
      } else {
        // Delivery itself publishes the old sleeping task with a signal memo.
        // Only a new wait or a terminal receipt ends this invocation.
        const oldKey = task.state.checkpoint?.phase === "recover" ? task.state.checkpoint.key : undefined;
        const settled = Promise.withResolvers<void>();
        const watch = h.observeCommits({
          advance({ changes }) {
            for (const change of changes) {
              if (change.type !== "task" || change.value.id !== task.id) continue;
              const state = change.value.state;
              if (state.status === "terminal" || (state.status === "sleeping" &&
                  (state.checkpoint as { key: string }).key !== oldKey)) settled.resolve();
            }
          },
          end() { settled.reject(new Error("The task database closed.")); },
        });
        let cancelling: Promise<void> | undefined;
        const timer = setInterval(() => {
          if (!cancelling && existsSync(marker)) {
            cancelling = abort(h, task);
            cancelling.catch(settled.reject);
          }
        }, 100);
        try {
          if (task.state.status === "sleeping" && task.state.checkpoint.phase === "recover") {
            const result = await h.signal(task.id, Continue, task.state.checkpoint.key, true, ctx);
            if (result !== "delivered" && result !== "duplicate") throw refuse("Cannot wake this task.");
          } else h.resume();
          await settled.promise;
          if (cancelling) await cancelling;
          else if (existsSync(marker)) await abort(h, task);
        } finally { clearInterval(timer); watch.detach(); }
      }
      return (await inspect(h, id, false)).view;
    });
    if (view.cancelled || view.state === "complete") rmSync(marker, { force: true });
    const last = view.attempts.at(-1);
    const state = view.state;
    return { state, attempt: last?.attempt ?? 0, session: last?.session ?? null, turn: last?.turn ?? null,
      outcome: view.cancelled ? "cancelled" : last?.outcome ?? state, check: last?.check ?? null,
      reason: view.cancelled ? "The task was cancelled." : last?.reason ?? "Inspect the task before continuing.",
      exitCode: state === "complete" ? 0 : view.cancelled || interrupt.signal.aborted ? 130 : 1 };
  } finally {
    process.off("SIGINT", stop);
    owner.release();
  }
}
export type TaskRunOutcome = Awaited<ReturnType<typeof runTask>>;
