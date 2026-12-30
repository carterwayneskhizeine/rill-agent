# Worker lifecycle and delivery

This page follows one Coordinator thread from the moment the coordinator agent asks for it until its result reaches the coordinator conversation. The behavior below is confirmed in `server.ts`, `threads.ts`, `reports.ts`, `worker.ts`, `run-end.ts`, `history.ts`, `standing.ts`, `store.ts` and the tests in `test/` at Coordinator commit `88d1c893d393c38d6edfe4a3d3b209a8fb2a1213`, unless an item is marked otherwise.

## What a thread is

A thread is not a task object with its own state machine. It is a Roam `SessionWorkspace` created as a child of the coordinated workspace, plus one row in the Coordinator's `notes` table and a conversation owned by that session's worker. The same session can have several runs over time, so "one task" is a user-level reading of a thread, not a stored entity.

| Concept | Stored as | Owner |
| --- | --- | --- |
| Coordinator workspace | A `CoordinatedWorkspace` place plus a `Coordinator` thing and its `SessionDefaults` | Roam workspace tree; the Coordinator plugin owns the thing |
| Coordinator conversation | A shared `SessionWorkspace` named "Coordinator" in the same place, id in the Coordinator row | Roam sessions; kept alive and recreated by `own-session.ts` |
| Worker thread | A child `SessionWorkspace` in the same place | Roam sessions; one worker process per active session |
| Thread summary and result | Rows in `CoordinatorStore` (`notes`, `reports`) | Coordinator plugin; a projection that can be rebuilt only in part from live sessions |
| Run and transcript | Entries in the thread session's Durable history | Pi Durable and the session harness |
| Question or approval | A Roam request thing in the session | Roam `RequestInbox`; answered through the normal request card |

There is no task database table, no global queue and no executor. Starting a thread starts an ordinary Roam session worker run under the same harness, model provider and tool system as any session. Coordinator adds scheduling policy, a prompt, a note tool and delivery.

## Dispatch and immediate return

```mermaid
sequenceDiagram
  autonumber
  participant Person as Person
  participant Coord as Coordinator session
  participant Server as Coordinator server
  participant Store as CoordinatorStore
  participant W1 as Thread worker A
  participant W2 as Thread worker B

  Person->>Coord: "Handle these two checks"
  Coord->>Server: start(title, brief A)
  Server->>Server: needRoom checks busy and 60 s window
  Server->>Server: makeWorkspace(SessionWorkspace) child A
  Server->>Store: thread row and givenAt
  Server->>W1: SessionControl.send brief A, requestId start:A
  Server-->>Coord: { thread: A }
  Coord->>Server: start(title, brief B)
  Server->>W2: SessionControl.send brief B, requestId start:B
  Server-->>Coord: { thread: B }
  Coord-->>Person: brief acknowledgement, main turn can end
  Note over Coord,W1: Main session is free while A and B run
  W1->>W1: runs its model and tools independently
```

`tools.ts` gives the coordinator session the `start` tool. The call reaches `threads.ts` `start` through a Chord call on the `Coordinator` thing. `start` runs inside `inTurn` (a per-coordinator serial chain in `turns.ts`), so two tool calls from the same coordinator do not create rooms at the same instant.

The sequence inside `threads.ts` is:

1. `needRoom(coordinator, session)` checks the current standing count against `limit` (default 4, maximum 20; see below). It polls for up to 3 seconds in 250 ms steps so a run that has just ended is reflected before refusing.
2. `makeWorkspace(Things, SessionWorkspace, { workspace: own.place, name: title, input: { shared: true, model }, by: MAKER })` creates the child session. `MAKER` is a plugin maker with no person role, so the session has no owner role for a person.
3. `store.setThread` writes `started: true`, `givenAt: now`, the first summary line and `touchedAt: BEFORE_ALL`. `givenAt` counts as "recently started" even before a worker reports busy.
4. `SessionControl(thread).send` submits `briefText(...)` with request id `coordinator:start:<thread>` and `whenBusy: false`; the worker is new, so this starts its first run.
5. If creating or sending fails, the code clears `givenAt` and returns an error telling the coordinator to use `tell` after the session appears, rather than leaving a phantom "given" thread.

The tool result is only the thread id. It does not include model output and does not wait for the worker. The coordinator's current model turn continues, can call `start` again, and can finish and answer the person. A new model turn for the coordinator happens only when a report, a person message, or another delivered input arrives, not while a worker is merely working.

### Several workers and concurrency

Multiple workers are supported natively: each thread is its own session, and workers run concurrently up to the limit. The plugin enforces a soft cap in `standing.ts` and `threads.ts`:

- `standing()` reads the place's live child sessions (`sessionsAt`) and the stored thread rows. A thread counts as working when its `SessionSummary.run` is `"busy"` or its `busy` count is greater than zero (which includes subagents running inside that worker), or when `givenAt` is within the last 60 seconds.
- A thread normally counts; a **Private** thread counts only if it was started by the coordinator. This stops private human sessions in the same workspace from consuming the coordinator's worker slots.
- `needRoom` applies to `start` and to `tell` when the target thread is idle. Telling a thread that is already working is allowed, and a person typing directly into a thread is never blocked.
- When full, `start` or `tell` returns a refusal and records `refusedAt`. When room appears, `reports.ts` sends one room notice to the coordinator and clears the flag with `store.toldRoom`. There is no automatic retry of the refused brief.
- The limit is stored per Coordinator thing and changed with `setLimit`; the schema allows 1 through 20 (`LIMIT_MAX`), and `FIRST_LIMIT` is 4.

There is no plugin-level job queue. Work beyond the limit waits because the coordinator agent retries after choosing what to do; the plugin itself does not hold a backlog. There is also no plugin-level timeout and no token budget across workers. Each worker's run consumes the user's configured model provider tokens for as long as its model and tools allow. A report sent back to the coordinator starts a new coordinator model run, so one thread result costs one worker run plus one coordinator run, and a chain of worker calls or messages adds another run per step.

## Interaction: guidance, questions and human input

```mermaid
flowchart TD
  A["Thread worker is running"] --> B{"What happens next?"}
  B -->|"Coordinator calls tell"| C["Person-level input queued<br/>steer or followUp"]
  B -->|"Worker needs a decision"| D["Worker asks with<br/>pi__things__workspace__ask"]
  B -->|"Person types in thread"| E["Person message enters the same thread"]
  D --> F["Roam request inbox card<br/>thread state asking"]
  F -->|"Person answers the request"| G["Reply enters thread as person words"]
  E --> G
  C --> G
  G --> H["Worker continues its run"]
  H --> I["Run ends: answer, failure or stop"]
  A -.->|"Worker calls note"| N["Short line in CoordinatorStore<br/>shown in Activity list"]
  I --> J["onRunEnd in worker.ts"]
  J --> K["Server ended: record report"]
  K --> L["SessionControl.send report to coordinator"]
  L --> M["Coordinator starts or queues a model run"]
```

### Continuing guidance with `tell`

`tell` in `threads.ts` sends text into an existing thread with request id `coordinator:tell:<uuid>`. The tool accepts a `steer` flag:

- `steer: false` (the default) sends a follow-up input: the worker finishes its current run and then handles the text in the same conversation.
- `steer: true` asks Roam's `SessionControl.send` to steer the active run at the next safe point. This relies on the upstream session semantics of `whenBusy: "steer"`; it does not roll back work already done and does not force an interrupt.

`tell` also updates the thread's summary line, clears `resolved`, sets a fresh `givenAt` and `touchedAt`. It refuses only when the thread is idle and the coordinator has no room. If the thread session was externally deleted, the operation fails; the coordinator should `start` a new one.

A person can also write directly in the thread. The thread prompt tells the worker that the person's words win over the original brief. A person can use the thread's ordinary composer in the UI, including steering or stopping the session through Roam's normal controls.

### Questions from a worker

The thread prompt (`prompts.ts`, `threadText`) directs a worker that needs a person to answer to use Roam's workspace request tool `pi__things__workspace__ask`, not to simulate a question in prose. Roam then holds the worker on a request and shows it in the request inbox and in the Activity row. The person can answer with the inline `RequestCard` in `overview.tsx`, the thread conversation, or the inbox. In the Step 2.2 acceptance, a real `ask` question appeared as an inline card, accepted `tulip`, resumed the same worker and produced a later report (**Acceptance**).

Ordinary questions and tool-permission approval cards share the same `pi.things.request` shape in Coordinator 0.2.0. Coordinator's run-end analysis treats a settled request as an answer to a question; when a tool-permission card sends its decision directly to a tool, that can look like an unanswered question and delay the thread's report. Upstream pull request 1, “Report thread results after a permission decision,” addresses this by reading each request's type and status, but it is open and unmerged at the reviewed commit; Rill does not apply it. The Step 2.2 acceptance used only an ordinary question and installed no approvals plugin (**Acceptance**, limits in the [evaluation](../../evaluation.md#midi-rill-coordinator-cooperation)).

`worker.ts` registers a `ToolTask` `beforeTool` hook that captures the full arguments of the `ask` call, including the question text, up to 50 items per session. This is needed because the settled request entry alone does not preserve the original wording. `server.ts` stores those questions on the thread row, which lets `look`, the activity panel, and the missed report describe what is blocking the worker. `messages.ts` and `answers.ts` read the conversation and request outcomes for the coordinator when it asks.

A worker question does **not** wake the coordinator agent on its own. There is no direct input from a thread to the coordinator session in Coordinator's code. While the question is open, the coordinator can see the thread as waiting in `look` and the UI shows the question card. The person can answer the worker directly, or tell the coordinator to act. When the run finally ends, the report includes the question and answer text and wakes the coordinator as usual. If it never finishes, the thread remains waiting and no report is generated.

### Stopping

`stop` calls `SessionControl.stop(thread)`. It sends Roam's normal stop to the session worker and counts a Stop request; it does not delete the thread, the transcript or the workspace. The thread state becomes `stopped` when the session reports that state, and its last work remains visible. Starting the thread again with `tell` is possible. There is no undo for filesystem, git, network or other tool side effects that happened before the stop.

A person can stop a thread from the thread panel by closing or stopping the session through the normal session controls. The coordinator can also call `stop`. No other worker is cancelled as a result.

## Run end, report creation and delivery

When a session run ends normally, Durable invokes the `GenerationTask.onRunEnd` hook. Coordinator's hook is `ending` in `worker.ts`:

1. It ignores every run except the main conversation of a thread or coordinator session (`isMain`).
2. `runEnded` in `run-end.ts` reads the entries produced by this run and the previous assistant answer, then `readRun` in `history.ts` derives a `Run` record: the last run entry id, outcome, final answer text, `said` (person messages), `asks` (questions), `work` (tool activity) and `news` (whether there is something worth telling).
3. The worker calls the `CoordinatorKind.ended(run)` method on the server with the run. Calls for one session are serialized by a `Turns` key (`session:<id>`), so two runs of the same worker cannot complete their bookkeeping in each other's order.

What counts as an outcome is determined by `history.ts` and `run.ts`:

| Outcome | Condition in source | Meaning to the user |
| --- | --- | --- |
| `answered` | The run produced a final answer text | The worker completed with a written result |
| `failed` | The run ended in error, or the run contains an error result | The worker stopped without a normal answer |
| `stopped` | A stop took effect; `STOPPED` covers `aborted`, `reset` and `nothing_to_answer` | The worker was stopped or ended with no answer to give |
| `missed` | Created only by the sweep when a run ended without calling `ended` | Coordinator knows a change happened but lost the exact result |

`ended` in `reports.ts` first checks that the coordinator workspace is still placed and that the thread is a child of that workspace, not the coordinator's own session. It then computes what the report should say (`told` in `reports.ts` and `words.ts`):

- `text` is the report body built from the worker's final answer, the person messages collected during the run, and the outcome; `TEXT_MAX` is 100,000 characters and long individual lines are cut to `LINE_MAX` characters for list display. The full final answer stays in the thread transcript.
- `said` lists the person messages that the coordinator has not been told about.
- If the worker ended because a person's question was settled, the settlement is recorded in the thread row rather than reported as new work.
- One store transaction writes the updated thread row and the pending row in `reports`, keyed by `(coordinator, session, run)`.

The report includes a compact summary, not the full worker transcript. Full messages are fetched only when the coordinator calls `read` or `answers`, through `ThreadMessages`, which pages entries and caps a page at 50 messages and about 4,000 characters, and a text result at 50,000 characters.

### Delivery and deduplication

`deliver` in `reports.ts` takes pending reports oldest first and, for each:

1. Verifies that the coordinator session still exists at home, the thread still exists, is shared and is still a child of the same place. If the coordinator workspace is archived, moved or missing, the report stays pending or is failed by the caller, not delivered somewhere else.
2. Wakes the coordinator session if it has no live worker by calling `SessionControl.answer`.
3. Sends the report with `SessionControl.send`, setting:
   - `requestId: coordinator:report:<threadSession>:<run>` (Roam's stored submission adds the `inputs:plugin:badlogic.coordinator:` prefix, for example `inputs:plugin:badlogic.coordinator:coordinator:report:<thread>:<run>`);
   - `author` as the Coordinator plugin (the visible card also names the thread);
   - an `Entry` of kind `ReportEntry` carrying `{ thread, outcome, text, made }`, so the transcript renders `ReportBody`;
   - `whenBusy: "followUp"`.

   If the coordinator is idle, the send starts a new model run and the report is available as input. If the coordinator is busy, the report is queued and the model sees it when the current run ends.
4. After the send returns successfully, `store.delivered` deletes the pending report row.

A crash between the send and the delete leaves the row pending. On retry the same `requestId` is submitted; Roam's `SessionControl` adds an `inputs:<authorKey>:` prefix and Pi Durable's `admitSubmission` deduplicates by `submissionByRequest`, so the coordinator does not get the same run report twice. This is confirmed in the `reports.test.ts` restart and crash-style tests and in `packages/durable/src/harness/submissions.ts` in the Pi source. Deleting the row before a successful send, by contrast, is not done, so a worker result is not lost merely because the coordinator was temporarily unavailable. Step 2.2 also measured a pending report surviving an archived receiver and server restart, then delivering once after restore without rerunning the worker; a controlled replay of the already-delivered pending row produced no second entry or submission (**Acceptance**, simulation described in the [evaluation](../../evaluation.md#midi-rill-coordinator-cooperation)).

## Recovery, missed results and failure boundaries

Coordinator does not rely on `onRunEnd` for correctness. Durable calls `onRunEnd` after the run's completion has been committed, outside any task; it is not replayed if the process dies before the call. Coordinator compensates with the one-minute sweep in `reports.ts` and the live session list in `standing.ts`:

- **Worker dies without ending a run.** Its session stops being busy while its `touchedAt` is newer than what the sweep has seen and no report was recorded. After a 30-second quiet window the sweep writes one `missed` report: that the run changed, the last known question and answer, and a pointer to the transcript for the details. It clears the stale state. No automatic retry of the worker happens.
- **A session is busy in its stored summary but has no live worker.** `sweepOne` calls `SessionControl.answer({})` once (`refreshed`), so that the session can start a worker and either finish or report its true state. It does not force a new model run beyond Roam's normal pending-input behavior.
- **A thread leaves the workspace, is archived, or its coordinator is archived.** Delivery skips it; the stored thread and session remain. `markAbsent` records that the thread is no longer `here`; the UI still can show it from the session record, and delivery resumes only while all the home and place checks hold.
- **The Coordinator's own session is deleted.** `keepOwnSession` in `own-session.ts`, called on access and by the sweep, creates or recovers it. If an old session is archived it waits; if it was deleted for good, a new shared session named "Coordinator" is made and recorded on the Coordinator thing. Pending reports are then deliverable to the new session.
- **The Coordinator thing or the coordinated workspace is deleted.** `server.ts` removes the plugin's stored rows; sessions that Roam still owns are ordinary workspaces, not coordinator tasks. A remaining thread row is not a task after that.
- **Runtime restart.** Roam restores sessions, conversations and plugin stores; the pending report rows and thread rows survive. Any run that was in flight before the process died has no live execution; when the worker comes back the sweep either sees a new run ending with a report or emits a missed report. Step 2.2 measured a pending report across a stopped and restarted server with the coordinator session archived, and a single delivery after restoring it (**Acceptance**). A full runtime restart while a worker run is in flight still follows from the Durable hook semantics and the sweep code, but it has not been exercised and remains **Unverified**.

### What the plugin can and cannot guarantee

| Event | Behavior | Evidence |
| --- | --- | --- |
| Worker answers normally | Final answer text becomes a report and wakes the coordinator | `ended` and `deliver` in `reports.ts`; `test/reports.test.ts` |
| Worker asks and a person answers | Run continues; the final report includes question and answer; one report per run | `worker.ts` ask hook, `readRun`, `test/e2e.test.ts` |
| Coordinator tells a running worker | `steer` or queued follow-up enters the same session | `threads.ts`; `SessionControl.send` semantics |
| Coordinator exceeds its room limit | Tool refuses; person input still runs; one notice when room returns | `needRoom`, `hasRoom`, `standing.ts`, `e2e.test.ts` |
| Worker crashed, killed, or hook lost | No retry; one `missed` report after the sweep window | `sweepOne`, `test/reports.test.ts`; Step 2.2 lost-hook run via plugin off/on (**Acceptance**) |
| Coordinator busy when report arrives | Report queues as follow-up; no preemption | `whenBusy: "followUp"` in `deliver` |
| Coordinator session archived or missing | Report stays pending until it is back at home; own session recreated if deleted | `deliverable`, `keepOwnSession`; archived case measured across restart (**Acceptance**) |
| Same report delivered across a crash | Deduplicated by request id in Roam and Durable | `requestId` in `deliver`; Durable `submissionByRequest`; replay measured without duplicate entry (**Acceptance**) |
| Tool side effect during a crash | The plugin cannot know whether a command, write or PR landed | No transaction spans tools; a missed report says the result is unknown |
| Token or time budget | Not enforced by Coordinator; only concurrency is limited | `standing.ts`, `store.ts` |
| Long running worker | No timeout; a worker can run until its model/provider or person stops it | No timer in `threads.ts`; `stop` only when called |

A rare timing case follows from the same code: the sweep's 30-second missed window and an unusually late `onRunEnd` are independent. A worker that stops being busy before its hook runs can, in principle, produce both a `missed` row and the real run report, because the two have different report keys. The request-id deduplication covers retry of the same report, not two different reports for the same run. This case is derived from the source and is **Unverified** by a test.

## Native, plugin configuration, and unsupported

The following distinction is used in the rest of this study.

| Capability | Where it comes from |
| --- | --- |
| Independent session per worker, persistent transcript, restart-safe history | Native Roam and Pi Durable |
| Multiple concurrent workers, busy state, stop, steer and follow-up inputs | Native Roam `SessionControl` and harness |
| Human input into a worker, request cards, answering a worker's question | Native Roam sessions and requests |
| Coordinator prompt, thread tools, `start`/`tell`/`stop`/`resolve`, note lines | The Coordinator plugin |
| Per-coordinator concurrency limit, room notices, waiting states | The Coordinator plugin |
| Automatic result report back to the coordinator conversation, with a model wake-up | The Coordinator plugin |
| Deduplicated delivery and recovery of pending reports after restart | The Coordinator plugin, using Roam and Durable persistence |
| Detecting a lost run and reporting `missed` | The Coordinator plugin sweep |
| Automatic retry of a failed or missed worker, global token budget, task deadline | Not supported by this plugin |
| Automatic git worktree creation and cleanup | Not in Coordinator; Projects offers worktree tools separately |
| Sandboxing or a permission boundary for workers | Not in Coordinator; workers use Roam's ordinary session permissions and tools |
| Direct worker-to-coordinator wake-up on a question | Not supported; the person sees the request and the coordinator can inspect it, and the run report arrives when the run ends |

The practical consequence is that Rill should not implement its own task queue, retry loop or worker RPC. It adds only the pieces that Roam and Coordinator genuinely lack: lifecycle management for the plugin, the public-API Activity presentation for the states above, and Rill-specific permission and project integration if the owner wants those.
