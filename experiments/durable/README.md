# Durable work and scheduling

[Trial 2](../../docs/phase.md#trial-2-durable-work-and-scheduling) runs fictional report jobs in a separate Node process using `@earendil-works/pi-durable`. Ordinary Pi CLI saves a conversation in JSONL. The [CLI and durable library](../../docs/reference/pi/README.md#current-source-reading) have separate runtimes. This trial neither launches the CLI nor starts a model turn.

## Run

Use a Unix host with npm, writable `/tmp`, and Node with native TypeScript, `node:sqlite` and `assert.partialDeepStrictEqual`. Run the trial from the repository root.

```sh
bash experiments/durable/run.sh
```

[run.sh](run.sh) copies the TypeScript files into a fresh directory, installs the current npm packages there with lifecycle scripts disabled, prints the versions and disk usage, and runs `node --test trial.test.ts`. Only installation needs registry access or a populated npm cache. Each test has a separate directory under `/tmp`. Each step gets a new process with that directory as its home and working directory. Normal cleanup removes the installation and fixtures. Killing the test driver can leave directories named `/tmp/rill-durable-*`.

The [test driver](trial.test.ts) reads SQLite's `tasks.record` and `submissions.record` through a separate read-only connection. It checks the files independently, including their bytes, inode and modification time across recovery. A separate log counts creation, verification and conflict checks. The [worker](worker.ts) opens the database with `openNodeSqliteStorage` and `Harness.open`, registers the same [task definitions](tasks.ts) on every start and closes the harness on normal exit. A 15-second process timeout catches hangs.

## Observations

On Rill baseline `070096c7`, Node 26.15.1 and the published pi-durable 1.11.0, two complete runs pass all eight tests in 7.05 and 9.08 seconds of wall time, excluding installation. Each run starts 28 workers, deliberately kills three and makes zero model, delegation or external service calls. The times below are milliseconds on the injected harness clock.

| Acceptance check | Observed evidence |
| --- | --- |
| Repeated submission | Two submissions of `atlas-1` per process, in two processes, leave one submission and one completed task with unchanged IDs. The file log contains one creation. |
| Crash with matching contents | The worker flushes the report, signals the parent over IPC and waits before committing success. The parent verifies the file and the running task, sends `SIGKILL` and checks the exit signal. SQLite still shows `running` at the write checkpoint with no outcome. On open the task is `pending` with one restart. The same task ends `completed` with result `verified`. A third process finds the same receipt and unchanged file. |
| Crash with conflicting contents | After the same kill, the driver edits the file. Recovery records `failed` with a conflict message, preserves the edit and makes no further attempt on reopen. |
| Deadline and cancellation | At 1000 both tasks are `sleeping` until 2000. At 1999 one is aborted and the other remains asleep. Separate runs reopen at 2000 and 2500. Each creates one due report at the observed wake time and none for the cancelled task. At 3000 both receipts are unchanged. |
| Independent work | Two conversation-owned jobs each wait for a child sleeping on the same signal key. B finishes while A waits or after A is aborted. In a third run the worker dies after B writes. On reopen A and its child abort while B verifies the existing file and finishes. A late signal to A's child returns `closed`. Only B creates a file, once. |

## What the library supplies

- **Admission.** `root.admit` applies the conversation's `requestId` lookup inside a commit. A passive write settles as `done` even while its report is still `running`. The trial maps the returned submission ID to a custom task ID in a conversation document in that same commit. Calling `tx.createTask` twice on its own would create two tasks.
- **Recovery.** The SQLite adapter uses WAL and normal synchronous mode. A writable open converts an interrupted running task to pending. Scheduling starts on `resume()` or a call such as `waitForTask()`. A custom task re-enters the saved phase from its beginning. The [built-in tool implementation](https://github.com/earendil-works/pi/blob/main/packages/durable/src/harness/tool.ts) has a separate policy. After an interruption in execution, both the saved and current replay policies must be `safe` for a retry. The default is `unsafe`. This tool policy comes from source inspection.
- **Time and ownership.** `sleepUntil` persists the deadline and the next checkpoint. With `onWake` the host supplies the wakeup. The test starts a worker at a controlled time and lets Pi decide which tasks are due. A signal addresses one task and key. A parent waits on its own child and reads the stored outcome. `abortTask` marks the selected task and cancellation reaches its foreground children. The worker waits for a terminal receipt before treating cancellation as complete. All jobs share one process while it runs.

## Recommendation for Phase 1

**Reuse selected capabilities.** Keep the existing Pi CLI for interaction and use the library's public task, SQLite, sleep, signal and cancellation APIs behind a small adapter for ongoing work. This is a recommendation for the owner to review. The trial leaves the production choice open.

The tested operations already handle restart and cancellation across related tasks. A custom runner would need to reproduce and maintain those behaviors. Adopting the entire durable conversation harness would overlap with Pi's existing session and model handling and require an untested integration with the terminal. [Trial 1](../memory/README.md) covers memory tools in the CLI separately. The two trials leave shared task controls, real tools and end-to-end follow-ups unverified.

Integration requires a worker lifecycle, a mapping from requests to tasks, registered versioned task definitions and a way to expose results to the CLI. The experimental API can change between releases. For example, the [changelog](https://github.com/earendil-works/pi/blob/main/packages/durable/CHANGELOG.md) records a breaking change to the return type of `Conversation.abort()`. The trial uses `Harness.abortTask()`.

Even this limited use installs the package dependencies, including pi-ai, Chord, code mode, image processing, schema and telemetry. The isolated installation of the four imported packages brings in 92 packages in total and uses 139 MiB of disk space on this host. Resident memory and the incremental cost in a shared installation remain unmeasured.

Rill must recheck authorization and the actual external result before retrying. Here the checkpoint identifies the expected bytes. The worker creates a missing file exclusively, accepts identical bytes and stops on a mismatch. A memo or a successful submission alone cannot prove an external action completed. For an external service, Rill needs a stable operation identifier and a way to verify the outcome. If the outcome remains uncertain, Rill must stop and report it. Cancellation cannot undo an effect that already happened.

## Limits and tests not run

The trial verifies process failure after a complete write with one SQLite writer. It does not establish exactly-once effects for arbitrary tools. It does not test power loss, partial writes, competing writers, hostile file changes, schema upgrades, repeated crash limits, or cancellation during an active external call. Reading raw SQLite columns is specific to this test and may break on an upstream schema change.

The controlled clock tests due and overdue work on restart. No wall-clock alarm, process supervisor, recurring watch, real notification, provider, private data, or live integration is exercised. The upstream Pi test suite and built-in tool replay paths are outside this run.
