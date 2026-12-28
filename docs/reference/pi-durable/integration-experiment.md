# Pi Durable and Rill: integration experiment

This report records an isolated experiment run on 2026-12-28 against the
Rill checkout at `b9d5071` (Phase 3 Step 1). It compares two ways to run a
saved Rill task in the background:

- **Route A**: the existing Rill task runner started in a detached process.
- **Route B**: Pi Durable's task scheduler wrapping the same Rill task runner.

The experiment code is in [experiments/pi-durable-worker](../../../experiments/pi-durable-worker/README.md).
The production `package.json`, harness, session format and task record format
were not changed.

Environment: Node `v26.15.1`, `@earendil-works/pi-durable` `1.12.0`,
`@earendil-works/chord` `1.12.0`, `@earendil-works/pi-ai` `1.12.0`, Linux.
The package is installed only into the ignored
`experiments/pi-durable-worker/node_modules`.

## 1. Current boundary between Rill and Pi Durable

[Rill's architecture](../../architecture.md#implementation-boundaries) keeps
Rill in control of each turn: model selection, tools and grants, prompt
assembly, session history, compaction, and the final check that decides
whether a task succeeded. [Saved tasks](../../architecture.md#saved-tasks)
own the task record, ownership claim, effect journal and recovery rules in
[task-store.ts](../../../packages/agent/src/task-store.ts) and
[task.ts](../../../packages/agent/src/task.ts).

The [Pi Durable reference](README.md) describes a different ownership
boundary. A `Harness` owns conversations, entries, submissions, documents,
a task scheduler, and built-in `pi.generation`, `pi.tool` and
`pi.compaction` tasks. Its storage contract is single-writer: the package
README states that one process writes a storage at a time and there is no
cross-process locking. Its API is marked experimental.

This experiment verified one narrow boundary:

| Question | Observed answer | Evidence |
|---|---|---|
| Does Durable need to own the model loop to schedule Rill work? | No. A custom `defineTask` task can call the existing Rill runner in a child process. Durable's built-in generation and tool tasks are never created. | Actual test: the SQLite `tasks` table contained only `rill.saved-task` after a complete run. |
| Does Durable store useful scheduling state across restart? | Yes. A scheduler killed while a worker was live reopened the task as pending with `restarts` incremented; the restarted phase read the Rill record and waited on the live worker without starting another. | Actual test: scheduler SIGKILL and restart, both live-worker and finished-worker cases. |
| Does Durable's `background: true` flag make work run without a process? | No. A task marked `background: true` stayed `pending` in SQLite and no file appeared until a scheduler process opened the storage and called `resume()`. | Actual test: `create-pending.ts` plus a new host after 800 ms. |
| Can Durable enforce one writer across processes? | No. Route B needed its own lock directory, owner record and Unix socket server around the Harness. | Source reading of the package README; actual test: a second scheduler was refused by the added lock. |
| Does a Durable checkpoint prove an external effect happened? | No. In every recovery test the file on disk or the Rill check settled the outcome; the Durable checkpoint only recorded the launch intent. | Actual tests: SIGKILL before rename, after rename, external edit during the real lock wait, unreadable target. |
| Are Rill grants and check rules respected under Durable? | Yes, because the child process is the real `rill task` entry point with grants from the scheduler process command line, never from the task record. | Actual test: scheduler restarted without `--allow-write`; the resumed write was denied. |

## 2. Reproducible run methods

From the repository root:

```sh
bash experiments/pi-durable-worker/run.sh            # scripted 21-test suite
bash experiments/pi-durable-worker/run.sh --live     # 2 real-model file tasks
bash experiments/pi-durable-worker/run.sh --measure  # scripted latency measurements
```

Every scripted test creates a temporary `HOME`, a synthetic workspace, a
synthetic task and uses the scripted provider in
[tests/provider.ts](../../../experiments/pi-durable-worker/tests/provider.ts).
The fault injector in
[tests/preload.ts](../../../experiments/pi-durable-worker/tests/preload.ts)
is loaded through `NODE_OPTIONS` and can kill a worker before or after the
atomic rename, after the saved tool result, or mark the real session lock
wait. The session lock is never aged or shortened in these tests.

### Route A commands

```sh
node experiments/pi-durable-worker/route-a/background.ts \
  start TASK_ID --workspace DIR --allow-write
node experiments/pi-durable-worker/route-a/background.ts status TASK_ID
node experiments/pi-durable-worker/route-a/background.ts wait TASK_ID
node experiments/pi-durable-worker/route-a/background.ts cancel TASK_ID
```

`start` reads the Rill task state, chooses `run` for `pending` and `resume`
for the other unfinished states, and launches the real `rill task` entry
point detached. It writes one small wrapper record for the launched OS
process beside the worker log. Task state, attempts, effects and checks are
read from the Rill task file.

### Route B commands

```sh
node experiments/pi-durable-worker/route-b/client.ts \
  host-start --allow-write [--allow-bash COMMAND] [--model provider/id]
node experiments/pi-durable-worker/route-b/client.ts \
  enqueue --workspace DIR [--request-id ID] [--expect PATH=CONTENT]... GOAL
node experiments/pi-durable-worker/route-b/client.ts status --request-id ID
node experiments/pi-durable-worker/route-b/client.ts wait --request-id ID
node experiments/pi-durable-worker/route-b/client.ts cancel --request-id ID
node experiments/pi-durable-worker/route-b/client.ts resume --request-id ID
node experiments/pi-durable-worker/route-b/client.ts host-stop
```

The client never opens SQLite. It sends one JSON line over the scheduler's
Unix socket. The scheduler holds its own lock, opens the Durable Harness,
maps each request ID to a Durable task and a Rill task, and runs the custom
task in
[rill-task.ts](../../../experiments/pi-durable-worker/route-b/rill-task.ts).
The custom task spawns the real `rill task run/resume` process as a detached
child and keeps the Rill task record as the authority for attempts, effects
and checks.

## 3. Architecture, task lifecycle and crash recovery

### Route A

```mermaid
flowchart LR
    subgraph Terminal["Primary terminal"]
        Chat["rill chat / rill model<br/>separate session"]
        BG["route-a/background.ts<br/>start, status, wait, cancel"]
    end
    Worker["Detached worker process<br/>rill task run|resume<br/>Rill task runner"]
    TaskFile[("Task JSONL<br/>~/.rill/tasks/ID.jsonl")]
    Sidecar[("Wrapper worker record<br/>pid, log")]
    Session[("Session JSONL<br/>linked attempt session")]
    Work["Synthetic workspace<br/>and check"]
    Model["Scripted or live model"]

    Chat --> Session
    BG --> Sidecar
    BG --> Worker
    BG --> TaskFile
    Worker --> TaskFile
    Worker --> Session
    Worker --> Work
    Worker --> Model
    TaskFile --> BG
```

```mermaid
stateDiagram-v2
    [*] --> pending: rill task create
    pending --> running: detached rill task run claims
    running --> complete: turn ends and check passes
    running --> failed: check fails or turn refused
    running --> unverified: no check
    running --> unknown: effect or call cannot be verified
    running --> interrupted: worker SIGKILL or Ctrl+C
    interrupted --> running: background start resume
    interrupted --> complete: resume verifies existing file
    interrupted --> unknown: external file change during lock wait
    failed --> running: resume with new grants
    unverified --> running: resume
    unknown --> running: resume with --accept-unknown
    running --> cancelled: cancel record seen by worker poll
    pending --> cancelled: cancel
    complete --> [*]
    cancelled --> [*]
```

The wrapper adds one process record beside the log because the Rill task
record keeps the old dead owner until a new resume worker claims the task.
Without that record `wait` can mistake the old `interrupted` state for the
result of the newly started resume worker. This was observed as a failure in
the first Route A test run and fixed there.

```mermaid
sequenceDiagram
    autonumber
    participant W as Detached Rill worker
    participant T as Rill task file
    participant S as Session file
    participant R as Resume worker
    W->>T: started attempt 1
    W->>T: effect intent (path, temp, before, after)
    W->>S: write temp and rename target
    Note over W: SIGKILL after rename, before saved record
    R->>R: rill task resume (real lock wait)
    R->>S: wait for crashed process session lock
    R->>T: under task lock, read real file evidence
    alt file holds intended bytes
        R->>T: settled applied + finished passed
        Note over R: completes with no model request
    else file changed externally
        R->>T: settled unknown + finished unknown
        Note over R: exits 1, no rewrite, no model request
    end
```

### Route B

```mermaid
flowchart LR
    subgraph Client["Client processes"]
        CLI["route-b/client.ts<br/>enqueue, status, wait, cancel"]
        Chat["rill chat / rill model<br/>separate session"]
    end
    Socket["Unix socket<br/>scheduler.sock"]
    Lock["Scheduler lock dir<br/>owner pid/start/boot"]
    Host["Persistent scheduler process<br/>Pi Durable Harness + SQLite"]
    Doc[("Durable task map doc<br/>requestId to Durable and Rill IDs")]
    TaskFile[("Rill task JSONL")]
    Worker["Detached Rill worker<br/>rill task run|resume"]
    Session[("Session JSONL")]
    Work["Workspace and check"]

    CLI --> Socket --> Host
    Host --> Lock
    Host --> Doc
    Host --> TaskFile
    Host --> Worker
    Worker --> TaskFile
    Worker --> Session
    Worker --> Work
    Chat --> Session
```

```mermaid
stateDiagram-v2
    [*] --> pending: enqueue creates Durable task
    pending --> running: scheduler reserves custom task
    running --> running: checkpoint launch intent, then waits
    running --> pending: scheduler crash reopen increments restarts
    running --> terminal_completed: Rill state complete
    running --> terminal_failed: Rill failed, unverified, unknown or refused launch
    running --> terminal_aborted: abortTask marks and cancels Rill
    terminal_completed --> [*]
    terminal_failed --> [*]
    terminal_aborted --> [*]
```

The custom task keeps a small checkpoint `{phase, resumes, spawns, action}`.
`action` records the intended `rill task run|resume` launch and the Rill
record sequence it started from; `resumes` bounds forced crash recovery and
`spawns` bounds a launch that never reached the Rill record. Mapping between
the two layers is explicit:

| Durable state or outcome | Rill authority |
|---|---|
| `running` while child exists | Rill state `running` and attempt owner live |
| `running` while polling a live previous worker | Rill state `running`; Durable does not spawn another worker |
| `completed` | Rill state `complete` and passed check |
| `failed` | Rill `failed`, `unverified`, `unknown`, or a launch refused before changing the Rill record |
| `aborted` | owner cancel recorded in Rill and worker stopped, or explicit `abortTask` |
| pending Durable task after reopen | Durable reopened a task that was `running` when its scheduler died |

```mermaid
sequenceDiagram
    autonumber
    participant C as Client
    participant H as Scheduler host
    participant D as Durable SQLite
    participant W as Rill worker child
    participant T as Rill task file
    C->>H: enqueue requestId
    H->>T: Rill createTask (requestId dedupe)
    H->>D: commit task-map doc + Durable task
    H->>D: commit run checkpoint action(run, beforeSeq)
    H->>W: spawn detached rill task run
    W->>T: started + intent
    Note over H: scheduler SIGKILL while worker held
    H->>D: next host opens: running to pending, restarts+1
    H->>T: read state = running, owner pid live
    H->>H: poll in memory, no second spawn
    W->>T: saved + finished passed
    H->>T: read complete
    H->>D: commit terminal completed with Rill snapshot
```

## 4. Acceptance results and reproduced failures

All scripted tests passed: **9 Route A tests + 12 Route B tests = 21**.
The two live-model tests also passed. The unified scenarios map as follows.

| Scenario | Route A result | Route B result |
|---|---|---|
| Normal background task and independent file check | Pass: file exact, check passed, 2 requests, 1 tool call, 30 scripted tokens. | Pass: same file and counts; SQLite contained only `rill.saved-task`, not `pi.generation`. |
| Main conversation chats while worker runs | Pass: held worker, main `rill model` completed, separate session files, no cross-history. | Pass: same isolation on separate sessions; main session unchanged after cancel. |
| Closing primary terminal, reconnect and query | Pass: start command exits, detached worker stays alive, new process reads status and wait. | Pass: detached host and worker stay alive; a new client process reads and waits. |
| Repeated start with one request ID | Pass: same task ID, one attempt, one worker request. | Pass: same Durable and Rill IDs, one task row, one attempt. |
| Two processes competing to claim one task | Pass: two `start` processes, one attempt and one executor. | Pass: two scheduler starts, one wins the lock; two concurrent enqueues return one task and one executor. |
| Worker SIGKILL before the write | Pass: intent settled `not-applied`, temp file removed, attempt 2 completes. | Pass: Durable counted one crash and resumed through Rill recovery; same Rill records. |
| Worker SIGKILL after write before saved record | Pass: file verified `applied`, completes with no new model request or rewrite. | Pass: same; inode and mtime unchanged; `restarts` stayed 0 because the scheduler did not crash. |
| External edit during real recovery lock wait | Pass: after real lock wait, `unknown`, observed external hash, no model request. | Pass: same; Durable terminal outcome `failed` with the Rill `unknown` reason, no retry. |
| Unreadable result or unknown external outcome | Pass: directory at target records `unknown` with null observation, no retry. | Pass: same unknown result; no model request. |
| Cancel a running task | Pass: later tool not started, first write stays once, state cancelled, exit 130, main session unchanged and usable. | Pass: Durable `abort` cancels Rill, later tool not started, worker requests stopped at 2, main session unchanged and usable. |
| Scheduler process exits or restarts | Route A has no separate scheduler; worker liveness comes from the task owner record and wrapper PID. | Pass: live worker after scheduler SIGKILL is recognized and not duplicated; finished worker reports saved result without new attempt; unknown result stays unknown. |
| Permission revoked, then restarted | Pass: resume without `--allow-write` fails with denied tool and no file; granting again completes at attempt 3. | Pass: fresh scheduler without grant denies resumed write; owner restart with grant creates a second Durable schedule record and completes Rill attempt 3. |
| Model requests, tool calls and tokens | Scripted normal run: 2 requests, 1 tool call, 30 tokens. Live run: 3 requests, 2 tool calls, 4,065 tokens including cache reads. | Scripted normal run identical: 2 requests, 1 tool call, 30 tokens. Live run: 3 requests, 2 tool calls, 4,308 tokens including cache reads. |

### Failures reproduced during the experiment

1. **Route A wait race.** The first implementation of `background.ts wait`
   returned `interrupted` immediately after `start resume` because the task
   file still showed the old attempt before the new worker appended
   `started`. The wrapper now records the launched PID and waits for that
   process and the record to agree. This is a real small cost of a background
   wrapper: Rill's task record alone does not say that a resume process is
   starting.
2. **Route B two state machines disagree on a failed task.** The first Route B
   phase treated Rill state `failed` as final, so an owner-created resume
   Durable task immediately returned the old failure instead of asking Rill
   to run another attempt. The test failed with Durable `failed` where
   `completed` was expected. The custom task now distinguishes a new resume
   Durable task for an earlier failed attempt from a terminal result produced
   by the attempt it started.
3. **Second scheduler startup reported success.** The client checked the
   socket before checking that the answering scheduler was the child it
   spawned, so a second `host-start` sounded successful while the new process
   had already been refused by the ownership lock. The client now matches the
   ping PID to its child PID and reports the lock refusal.
4. **Postmortem 008 scenario rechecked on both routes.** A file changed
   while `resume` waits on the crashed session lock ends `unknown` and is
   not overwritten or completed by a model request. Both route tests use the
   real lock expiry; measured waits were 10.1 s (Route A) and 10.9 s
   (Route B, including Durable scheduling). This matches
   [postmortem 008](../../../postmortem/008-task-recovery.md) and does not
   reuse old evidence.

## 5. Engineering cost and future reuse

### Code, dependencies and coupling

| Measure | Route A | Route B | Evidence |
|---|---|---|---|
| Experiment implementation code | 181 lines in [background.ts](../../../experiments/pi-durable-worker/route-a/background.ts) | 1,165 lines across 6 files in `route-b/` | Line count on the final files. |
| New direct npm dependencies | None; reuses Rill's existing packages | `pi-durable`, `chord`, `pi-ai`, `pi-schema` (installed only under experiment) | Isolated `npm install`. |
| Dependency size | 0 additional | 92 packages, 142 MiB in the isolated install; against Rill's existing tree npm added 4 directories (`chord`, `pi-durable`, `pi-images`, `@silvia-odwyer/photon`) because most Pi libraries were already present | Actual `npm install` and `du -sh`. |
| Coupling to Rill harness | Calls `rill task run/resume`; reads task store for status/wait. | Calls the same entry point as a child; separately imports `readTask`, `createTask`, `cancelTask` and reimplements status views. | Source and tests. |
| Duplicated state machines | Wrapper process launch/exit tracking only. | Durable pending/running/terminal, checkpoint action/resume/spawn counts, task-map document, plus Rill's own attempt/recovery machine. | Source and tests. |
| Long-lived processes and IPC | None idle; one detached worker per task. | One persistent scheduler process, one detached Rill worker per attempt, Unix socket, scheduler lock directory, SQLite database, task-map doc. | Actual process/lock inspection in tests. |
| Storage formats | Rill task JSONL, session JSONL, one wrapper PID record. | Same Rill files plus Durable SQLite and Durable task document; log directory. | Actual files created. |
| Recovery ownership | Rill task runner owns recovery and check; wrapper just starts `resume`. | Rill owns effect verification and check; Durable owns scheduling retries, crash counts and external worker polling; the phase must reconcile both records. | Actual tests for kill, restart and unknown. |

### Timing and result measurements

Measured with the scripted provider (`tests/measure.ts`; 3 runs each on this
host, milliseconds; includes Node process start for Route A and scheduler IPC
for Route B):

| Measure | Route A | Route B | Evidence |
|---|---|---|---|
| Task start to complete, median of 3 | 1,686 ms (runs 1,681 / 1,788 / 1,686) | 1,668 ms (runs 1,655 / 1,805 / 1,668) | Actual measurement; scheduler was already running. |
| Scheduler host startup | Not applicable | 411 ms | Actual measurement. |
| Recovery after SIGKILL after rename | 10,120 ms resume to complete | 10,902 ms kill to terminal | Actual measurement; most time is the real ~10 s session lock expiry. |
| Normal scripted requests / tool calls / tokens | 2 / 1 / 30 | 2 / 1 / 30 | Task turn summary; identical because both routes run the same Rill runner. |
| Scripted success rate in the acceptance suite | 9/9 tests passed | 12/12 tests passed | Actual suite run. |
| Live synthetic file task | 3 requests, 2 tool calls, 4,065 tokens, 10,411 ms turn / 11,984 ms wall | 3 requests, 2 tool calls, 4,308 tokens, 3,787 ms turn / 5,136 ms wall | One live run per route on `opencode-go/deepseek-v4.1-flash`; provider latency and cache state were uncontrolled, so wall-time difference is not a route performance claim. |

### Engineering judgment and reuse for later steps

| Item | Finding | Basis |
|---|---|---|
| Route B behavior on normal, cancel and recovery | Functionally correct in all tested scenarios. The extra scheduler added roughly tens of milliseconds per launch and about 0.8 s in the recovery measurement including lock and polling; the dominant cost is still Rill/Node/lock. | Actual tests and measurement. |
| Model request and token cost | No difference in the scripted suite; live runs made the same number of requests and calls but the single observations used slightly different token totals and cache reads. | Actual runs; not a benchmark. |
| Step 3 worklines and delegation | Both routes still need workline grouping and bounded reports in Rill. Durable would add task ownership/waits, but Rill task records already hold the per-assignment attempt, session and check; adopting Durable would duplicate records. | Source study and experiment; Step 3 itself is a judgment not tested here. |
| Step 4 external coding agent | The adapter belongs inside the Rill task runner; both routes inherit file/check/unknown rules unchanged. Route A has less process and state machinery around the adapter. | Source study plus common Rill runner tests. |
| Step 5 scheduled follow-ups | Durable's strongest fit: source APIs provide durable `sleepUntil`, signals with duplicate/expiry rules and wake reporting. Route B did not test sleeping tasks in this experiment; Route A currently has no persisted deadline scheduler. | Source study; not tested in this experiment. |
| npm API stability | Pi Durable's README marks the API experimental; the reference reading recorded breaking changes between minor releases. Route B is tied to that API plus its task record and SQLite schema. | Source reading; upgrade risk is a judgment. |
| Debugging | Route A failures are visible in Rill task JSONL, session JSONL and one worker log. Route B requires reading Durable SQLite/task records, the task-map document, scheduler log, worker log and Rill records to reconstruct one failure. | Actual development failures above. |

## 6. Fate of the Step 1 implementation

The Step 1 code in [task.ts](../../../packages/agent/src/task.ts) (977 lines),
[task-store.ts](../../../packages/agent/src/task-store.ts) (912 lines),
[task-cancel.ts](../../../packages/agent/src/task-cancel.ts) (44 lines) and
the task CLI (212 lines) is **worth keeping unchanged**. It remains the
authority in both routes:

- Rill's task record, JSONL layout, request-ID dedupe, ownership fence,
  effect journal, settlement rules, check and session repair were exercised
  unchanged by Route B.
- Route B was forced to reconcile its own launch checkpoint with Rill's
  attempt state and owner liveness; it could not replace Rill's recovery
  because a Durable checkpoint cannot prove that a file write happened.
- No Step 1 code was removed or replaced in the experiment. If a later
  migration were attempted, Durable could possibly replace part of the
  attempt-claim/liveness bookkeeping, but the effect journal, file evidence
  classification, check rules and session repair would remain Rill code.

## 7. Recommendation

**Continue with the self-built Rill task runtime (Route A) for Phase 3 Step
2 and keep Durable out of the production dependency path.**

The reason is measured cost against benefit, not attachment to existing
code:

- Route B worked, but it required a persistent scheduler process, a custom
  cross-process lock, a Unix socket protocol, a second SQLite task store, a
  request-ID map document, about 1,165 lines of adapter/scheduler code, and
  reconciliation of two task state machines. Its 92-package isolated
  installation is a large surface for a feature Rill already has.
- Durable did not take over the model loop, session, tools, or check; it only
  supplied persisted scheduling and restart of the wrapper phase. That same
  scheduling can be handled by the small Route A wrapper and Rill's existing
  task records until a concrete requirement needs more.
- Durable's built-in generation/tool loop and its document/extension system
  were not used and would conflict with Rill's ownership boundaries. Its
  `background` flag did not run work without a host process, and its storage
  needed an external single-writer lock.
- The tested behavior that matters most for the long-term product — no
  duplicate effect after a crash, real file verification, unknown results
  staying unknown, grants not restored from history — comes from Rill's
  existing task runner in both routes, not from Durable.

For **Step 5 scheduled follow-ups**, the tradeoff may change because
Durable's stored sleep deadlines and signal duplicate/expiry semantics are a
real fit. Before adopting the whole package there, run a narrower experiment
that tests only that mechanism on Rill data, or add the small persisted
deadline record directly to Rill's task files. Nothing in this experiment
justifies migrating the task runtime now.

## 8. Checks.

- Scripted experiment tests: `bash experiments/pi-durable-worker/run.sh`
  ran 21 tests, all passed (Route A 9, Route B 12), Node v26.15.1,
  pi-durable 1.12.0, 142 MiB isolated node_modules.
- Live experiment tests: `bash experiments/pi-durable-worker/run.sh --live`
  passed both route tests with `opencode-go/deepseek-v4.1-flash`; each
  independently checked `checklist.md` content.
- Experiment TypeScript check with the same strict flags as the repository
  passed for all experiment files.
- Existing repository checks on baseline `b9d5071`:
  `npm run typecheck` passed; `npm test` passed 181 tests;
  `bash scripts/check` passed after adding this report;
  `git diff --check` passed.
- Not run: the upstream Pi Durable test suite, other operating systems or
  filesystems, power-loss durability, upstream experiments beyond the
  isolated SQLite storage, a real model with MCP unknown outcomes, and
  wall-clock scheduled follow-ups. The report marks source-study and
  judgment rows where behavior was not executed.
