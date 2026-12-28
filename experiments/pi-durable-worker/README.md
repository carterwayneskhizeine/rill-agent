# Pi Durable integration experiment

This directory holds the isolated Phase 3 comparison between:

- **Route A** — the existing Rill saved-task runner in a detached background
  process (`route-a/background.ts`).
- **Route B** — a custom Pi Durable task that schedules the same Rill task
  runner (`route-b/`).

The full findings and decision are in
[the integration experiment report](../../docs/reference/pi-durable/integration-experiment.md).

## Isolation

- The production `package.json`, harness, session format and task record
  format are unchanged.
- `run.sh` installs the unpinned latest `@earendil-works/pi-durable`,
  `@earendil-works/chord`, `@earendil-works/pi-ai` and
  `@earendil-works/pi-schema` into `experiments/pi-durable-worker/node_modules`.
  That directory is ignored by Git and is not in the production dependency
  tree.
- Every test uses a temporary `HOME`, a synthetic workspace, a synthetic
  task and the scripted provider in `tests/provider.ts`. No personal folder
  or `$HOME/.rill` data is read.
- No test shortens the real session lock wait. The crash tests use the
  actual lock expiry from the existing harness.
- The live test calls a real model only when `OPENCODE_GO_API_KEY` is set.

## Run

From the repository root:

```sh
bash experiments/pi-durable-worker/run.sh            # scripted acceptance tests
bash experiments/pi-durable-worker/run.sh --live     # real-model file task, both routes
bash experiments/pi-durable-worker/run.sh --measure  # scripted latency measurements
```

The scripted suite runs `tests/route-a.test.ts` and `tests/route-b.test.ts`.
It prints the installed Node and `pi-durable` versions and the dependency
size. Each test cleans its temporary directory; a killed child can leave a
`/tmp/rill-pid-exp-*` directory.

## Layout

| Path | Purpose |
|---|---|
| `route-a/background.ts` | Starts `rill task run/resume` detached, records its OS process beside the log, and reads the task record for status and wait. |
| `route-b/scheduler.ts` | Persistent scheduler process: its own lock, Pi Durable Harness over SQLite, Unix socket and JSON-line commands. |
| `route-b/client.ts` | CLI that talks to the scheduler socket. It never opens SQLite directly. |
| `route-b/rill-task.ts` | `defineTask` custom task that brackets each Rill attempt, polls a live external worker, and calls Rill recovery through the existing runner. |
| `route-b/durable-runtime.ts` | Harness open, request-ID to task mapping document, status view. |
| `route-b/create-pending.ts` | Creates one Durable task and closes without starting the scheduler, to test the background flag. |
| `tests/provider.ts`, `tests/preload.ts` | Scripted model and one-shot fault injection around the real Rill entry points. |
| `tests/helpers.ts` | Temporary-home fixture and process helpers. |
| `tests/measure.ts` | Latency and request-count measurement. |
