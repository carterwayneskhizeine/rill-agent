import assert from "node:assert/strict";
import { fork } from "node:child_process";
import { once } from "node:events";
import { existsSync, mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { test, type TestContext } from "node:test";
import type { SubmissionRecord, TaskRecord } from "@earendil-works/pi-durable";
import type { Action } from "./worker.ts";

type Row = TaskRecord<{ name: string }, unknown, unknown>;

function fixture(t: TestContext) {
  const cwd = mkdtempSync("/tmp/rill-durable-");
  t.after(() => rmSync(cwd, { recursive: true, force: true }));

  // Read the committed records without letting Harness.open() perform recovery.
  function records() {
    const db = new DatabaseSync(join(cwd, "trial.sqlite"), { readOnly: true });
    try {
      const read = (table: "tasks" | "submissions") =>
        db.prepare(`SELECT record FROM ${table} ORDER BY id`).all().map(row => JSON.parse(String(row.record)));
      return { tasks: read("tasks") as Row[], submissions: read("submissions") as SubmissionRecord[] };
    } finally {
      db.close();
    }
  }

  function file(name: string) {
    const path = join(cwd, name + ".txt");
    if (!existsSync(path)) return;
    const { ino, mtimeNs } = statSync(path, { bigint: true });
    return { text: readFileSync(path, "utf8"), ino, mtimeNs };
  }

  function effects() {
    const log = join(cwd, "effects.log");
    return existsSync(log) ? readFileSync(log, "utf8").trimEnd().split("\n") : [];
  }

  async function run(action: Action, now = 1000) {
    const worker = fork(new URL("./worker.ts", import.meta.url), [JSON.stringify(action), String(now)], {
      cwd, env: { HOME: cwd }, execArgv: [], timeout: 15000, killSignal: "SIGKILL",
    });
    const exit = once(worker, "exit");
    if ("crash" in action && action.crash) {
      try {
        const [message] = await Promise.race([once(worker, "message"), exit]);
        assert.equal(message, "created");
        const running = records().tasks.filter(row => row.state.status === "running");
        assert.equal(running.length, 1);
        const [report] = running;
        const text = `Report ${report.input.name} for task ${report.id}\n`;
        assert.equal(file(report.input.name)?.text, text);
        assert.partialDeepStrictEqual(report.state, { checkpoint: { phase: "write", text } });
        assert.equal(report.state.outcome, undefined);
        assert.equal(report.endedAt, undefined);
      } finally {
        worker.kill("SIGKILL");
        await exit;
      }
      assert.deepEqual(await exit, [null, "SIGKILL"]);
    } else {
      assert.deepEqual(await exit, [0, null], JSON.stringify(action));
    }
    const snapshot = records();
    const states = snapshot.tasks.map(({ input, id, state }) =>
      `${input.name}#${id} ${state.outcome?.status ?? state.status}`);
    t.diagnostic(`${action.op} at ${now} ms, ${states.join(", ")}`);
    return snapshot;
  }
  return { cwd, run, file, effects };
}

function completed(at: number, effect = "created") {
  return { status: "terminal", outcome: { status: "completed", result: { effect, at } } };
}
const aborted = { status: "terminal", outcome: { status: "aborted" } };

test("the same request before and after reopen creates one report task", async t => {
  const { run, effects, file } = fixture(t);
  const first = await run({ op: "submit" });
  assert.equal(first.submissions.length, 1);
  assert.partialDeepStrictEqual(first.submissions[0], { requestId: "atlas-1", status: "done" });
  assert.equal(first.tasks.length, 1);
  const [report] = first.tasks;
  assert.deepEqual(report.state, completed(1000));
  assert.deepEqual(await run({ op: "submit" }, 1100), first);
  assert.equal(file("Atlas")?.text, `Report Atlas for task ${report.id}\n`);
  assert.deepEqual(effects(), ["Atlas created"]);
});

for (const conflict of [false, true]) {
  test(`SIGKILL after file creation, reopen with ${conflict ? "conflicting" : "matching"} bytes`, async t => {
    const { cwd, run, effects, file } = fixture(t);
    const { tasks: [interrupted], submissions } = await run({ op: "submit", crash: true });
    // The passive submission is already settled. The report is still unfinished.
    assert.equal(submissions[0].status, "done");
    assert.equal(interrupted.state.status, "running");
    assert.equal(interrupted.state.outcome, undefined);
    assert.equal(file("Atlas")?.text, `Report Atlas for task ${interrupted.id}\n`);
    if (conflict) writeFileSync(join(cwd, "Atlas.txt"), "Manual edit\n");
    const before = file("Atlas");
    const recovered = await run({ op: "recover", id: interrupted.id }, 1100);
    assert.equal(recovered.tasks.length, 1);
    const [report] = recovered.tasks;
    assert.equal(report.id, interrupted.id);
    assert.deepEqual(report.state, conflict ? {
      status: "terminal", outcome: { status: "failed", error: { message: "Unexpected contents in Atlas.txt" } },
    } : completed(1100, "verified"));
    assert.deepEqual(await run({ op: "resume" }, 1200), recovered);
    assert.deepEqual(file("Atlas"), before);
    assert.deepEqual(effects(), ["Atlas created", conflict ? "Atlas conflict" : "Atlas verified"]);
  });
}

for (const wake of [2000, 2500]) {
  test(`deadline at 2000 ms, reopen at ${wake} ms with one cancellation`, async t => {
    const { run, effects, file } = fixture(t);
    const { tasks } = await run({ op: "schedule" });
    assert.equal(tasks.length, 2);
    const [due, cancelled] = tasks;
    for (const task of tasks) {
      assert.partialDeepStrictEqual(task.state, { status: "sleeping", until: 2000, checkpoint: { phase: "write" } });
    }
    const early = await run({ op: "abort", id: cancelled.id }, 1999);
    assert.deepEqual(early.tasks[0], due);
    assert.deepEqual(early.tasks[1].state, aborted);
    assert.deepEqual(effects(), []);
    assert.equal(file("Due"), undefined);
    const fired = await run({ op: "resume" }, wake);
    assert.equal(fired.tasks[0].id, due.id);
    assert.deepEqual(fired.tasks[0].state, completed(wake));
    assert.deepEqual(fired.tasks[1], early.tasks[1]);
    assert.deepEqual(await run({ op: "resume" }, 3000), fired);
    assert.equal(file("Due")?.text, `Report Due for task ${due.id}\n`);
    assert.equal(file("Cancelled"), undefined);
    assert.deepEqual(effects(), ["Due created"]);
  });
}

for (const order of ["finish B first", "abort A first", "crash during B"] as const) {
  test(`independent jobs and their children, ${order}`, async t => {
    const { run, effects, file } = fixture(t);
    const { tasks } = await run({ op: "jobs" });
    assert.equal(tasks.length, 4);
    const [a, b] = tasks;
    const childOf = (job: Row) => {
      const child = tasks.find(row => row.owner === job.id);
      assert.ok(child);
      assert.partialDeepStrictEqual(job.state, { status: "waiting", on: [child.id] });
      assert.partialDeepStrictEqual(child.state, {
        status: "sleeping", signals: [{ signal: "trial.ready", key: "go" }],
      });
      return child;
    };
    const childA = childOf(a);
    const childB = childOf(b);
    const stop = { op: "abort", id: a.id } as const;
    const abortFirst = order === "abort A first";
    const crash = order === "crash during B";
    const release = { op: "signal", id: childB.id, expected: "delivered", crash } as const;
    const middle = await run(abortFirst ? stop : release, 1100);
    const rows = (snapshot: typeof middle, name: string) => snapshot.tasks.filter(row => row.input.name === name);
    if (abortFirst) {
      assert.deepEqual(rows(middle, "B"), [b, childB]);
      assert.deepEqual(rows(middle, "A").map(row => row.state), [aborted, aborted]);
    } else {
      assert.deepEqual(rows(middle, "A"), [a, childA]);
      assert.deepEqual(rows(middle, "B").map(row => row.state.status),
        crash ? ["waiting", "running"] : ["terminal", "terminal"]);
    }
    const before = file("B");
    const end = await run(abortFirst ? release : stop, 1200);
    assert.deepEqual(rows(end, "A").map(row => row.state), [aborted, aborted]);
    const result = crash ? completed(1200, "verified") : completed(abortFirst ? 1200 : 1100);
    assert.deepEqual(rows(end, "B").map(row => row.state), [result, result]);
    assert.deepEqual(await run({ op: "signal", id: childA.id, expected: "closed" }, 1300), end);
    assert.equal(file("A"), undefined);
    assert.equal(file("B")?.text, `Report B for task ${childB.id}\n`);
    if (!abortFirst) assert.deepEqual(file("B"), before);
    assert.deepEqual(effects(), crash ? ["B created", "B verified"] : ["B created"]);
  });
}
