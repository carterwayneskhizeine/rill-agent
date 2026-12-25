# The engine client in OpenMausBot

> Historical source reading for [OpenMausBot](https://github.com/milind-soni/OpenMausBot), written for an earlier research project. The dates, source paths, and measurements below refer to the original reading, not a new check; Rill has not repeated them. The design described is the earlier project's, not a Rill requirement.

> What the earlier project takes from OpenMausBot: the design of a client of the engine that runs in production — how it starts the engine, reads the wire, waits on it, cancels a turn, and recovers a session. Read in the clone on 2026-11-27 at the latest head; paths are relative to the root of the `OpenMausBot` repository. What the engine does on each call is in [docs/reference/deepseek-harness/acp.md](../deepseek-harness/acp.md).

## What the earlier project uses

The gateway is the earlier project's own code and imports nothing from OpenMausBot (the earlier project's architecture document, "Decoupling"). It takes the design of a client that runs against the real engine. Each row is a result the earlier project's Phase 1 list asks of the gateway — the first executable check and ticket 4 of the earlier project's phase plan — with what this client does for it:

| What the earlier project's Phase 1 list asks for | What the client does |
|:--|:--|
| Create a session and send a prompt | Initialize once per process; reuse, resume, or create the session; set the model; send the prompt; end the turn on the prompt's result |
| Receive streamed updates | Turn each update into one event, and send the assistant text received so far as one item before what follows it |
| Cancel a running turn and watch it stop | Send `session/cancel`, wait five seconds, then close the session and stop the engine's process tree; report the turn as cancelled only once that is done |
| A killed engine child is restarted by orca's server and the conversation resumes with its history | Resume by session id in the session's workspace; when the engine refuses, go on in a new session built from OpenMausBot's own transcript of the conversation |
| Recover a killed engine | Fail the turn in flight, naming the exit; start a new process for the next turn |

## How the engine is started

- **Command** — `dsh --profile acp`, with one `--patch` overlay when the approval plugin applies ([approval-plugin.md](approval-plugin.md)).
- **Environment** — the engine inherits the server's environment, with one rule for credentials: of all the keys the server holds, only `DEEPSEEK_API_KEY` reaches the engine. Every other provider's key, and the server's own credentials, are removed.
- **Pipes, and a process group of its own** — the protocol runs over stdio pipes. On POSIX the engine starts in a process group of its own, so that a signal to the group reaches the MCP servers and tools the engine started; left alone, they stay behind after it.
- **A version read before each launch** — the CLI is asked for `--version`, once per CLI, and the answer is remembered. A missing, non-executable, or slow binary gets a plain reason.

## How the wire is read

- **UTF-8 across chunk boundaries** — stdout is decoded by the stream, not by joining raw chunks: a character that straddles two reads would be corrupted.
- **One message per line** — blank lines and lines that are not JSON are skipped.
- **stderr** — not part of the protocol. Its last three complete lines are kept, each masked as it completes, for the message when the engine exits.
- **Routing** — a response goes to the request with its id; a request or a notification goes to the session it names.
- **A protocol log** — every message sent and received is written per thread, with secrets masked and inline data replaced by its length, so that a change in the engine's protocol shows up in a diff (`server/drivers/native.ts`).
- **Nothing is left unanswered** — a request the client does not route is answered at once: a permission request as cancelled, an unknown method as an error. The agent is never left waiting for an answer.

## Limits

| Step | Limit |
|:--|:--|
| `initialize` | 300 s |
| `session/new` | 300 s. A transient refusal on a live process is asked once more; a timeout never is |
| `session/resume` | 120 s |
| `session/set_config_option` | 300 s |
| `session/prompt` | No deadline. A silence limit of 15 minutes, restarted by every message that arrives and held while a tool call or a request is open |
| A cancel | 5 s for the prompt's result, then the engine is stopped |
| A permission request | 15 minutes, then denied |
| `--version` | 30 s before a launch, 8 s for the status check |

The silence of a prompt is counted in slices of 60 s. A slice that ends much later than it should means the computer slept, and sleep is not the engine's silence.

## A turn, step by step

1. **Initialize, once per process.** Protocol version 1. The client offers no file-system and no terminal capability: reading and writing files is the agent's own. The engine advertises no authentication method, so `authenticate` is never sent; the key is in the engine's environment or in its own credential file ([home-directory.md](../deepseek-harness/home-directory.md)).
2. **Reuse, resume, or create the session**, in the workspace of the turn.
3. **Set the model and the reasoning effort** with `session/set_config_option`, and read each answer back. An answer that still shows another value fails the turn: the client never runs a model other than the one chosen.
4. **Send the prompt**: the standing instructions, a blank line, then the user's text.
5. **End the turn on the prompt's result** ([acp.md](../deepseek-harness/acp.md), "How a prompt ends").
6. **Keep the engine for the next turn**, or stop it when the conversation goes idle.

The instructions sent with a prompt come in a stable half and a volatile half. The stable half is sent in full on the first turn, when it changes, and again after eight turns that carried the volatile half alone, because an agent may compact its history without reporting it; after a reported compaction the full prompt is sent at once (`server/drivers/prompt-split.ts`).

## How a turn ends

| What happened | What the client reports |
|:--|:--|
| The result says `end_turn`, and text, an image, or a tool result was produced | Success |
| The result says `end_turn`, and nothing was produced | A failed turn: an empty turn |
| The result says `end_turn`, and the only text is a provider's error message | A failed turn, said in plain words |
| Reasoning streamed after the last tool call, and no reply followed | A failed turn: the model was answering and never finished |
| A cancel was asked for, or the result says `cancelled` | Cancelled |
| The engine exited before the result | A failed turn: the exit in words and the last lines of stderr. When the Node.js is too old for the engine, both versions are named |
| Silence past the limit | A failed turn, and the engine is closed |
| The engine answered with its internal error | A failed turn, and the process is replaced; the next turn resumes the session on a new process |

An invalid parameter, an unknown method, or an authentication refusal leaves the session as it is.

## How a turn is cancelled

- **First `session/cancel`, then a five-second wait.** When the prompt's result arrives, the turn is cancelled and the engine stays up.
- **A session that ignores the cancel keeps working**, and the end of its input does not stop it. The client closes the session and stops the engine's process tree, and reports the turn as cancelled only once the tree is gone.
- **A tree that cannot be stopped** fails the turn, with a notice that the engine could not be ended.
- **The reply so far is kept**: the text already received has been sent on before the turn ends, and stays in the transcript across a shutdown of the whole server ([tests.md](tests.md)).

## When the engine exits

- **During a turn** — the turn fails as above, and the next turn starts a new process.
- **Between turns** — the idle session is dropped, and the next turn resumes by id on a new process.

To stop an engine, the client ends its input, then signals the engine's process group, waits up to five seconds, and kills what is left (`server/engine-stop.ts`, `server/procs.ts`).

## How a session is resumed

- **By id, in the session's workspace.** The client passes the session id and the `cwd` the session was created with ([acp.md](../deepseek-harness/acp.md), "Behaviour the gateway must handle").
- **A session open in the live process is used in place.** The engine refuses to resume a session that is still open in the same process. A turn whose MCP servers differ from those of the live session gets a new process: the old one is closed first, and the new one resumes the session.
- **A session that cannot be resumed is rebuilt.** The turn then carries a recovery text — the conversation replayed from OpenMausBot's own transcript — and it is sent in place of the turn's text, in a new session. A turn with no recovery text fails instead.
- **A prompt the engine accepted is never sent again.** It may have run tools. A start that failed before anything happened is tried once more on a replacement process that loads the same session ([tests.md](tests.md)).
- **A turn that never started is reported as such.** When the start fails before any activity, text, or tool call, the session is closed, the process is stopped, and the caller is told that the turn did not start.

## The model list

- **Where it comes from** — the answer to `session/new`: `model`, whose values are pairs of provider and model grouped by provider, and `reasoning_effort`, present only for a model that declares reasoning levels ([acp.md](../deepseek-harness/acp.md), "Configuration of the `acp` row").
- **Only on request.** The installed engine is asked for its list when a person asks for a refresh, never at startup: a first boot downloads the engine's dependencies. A read that fails keeps the last good list.
- **How it is read** — a second engine process: initialize, create a session, switch to each model in turn, at most 128 of them, and record the reasoning choices each one offers, then close the session and stop the process tree.
- **A stale process is replaced, never swapped.** A warm process whose list lacks the model asked for fails that turn and is replaced; the next turn runs on a new process.

The model names written in `server/drivers/acp/deepseek.ts` are OpenMausBot's stand-in until the first read; they are not a list for the earlier project.

## What it records about the engine

| Fact about the engine | Recorded in | Status |
|:--|:--|:--|
| A warm engine answers `initialize` in 1.6 s; a first boot through `npx` took about 120 s | The header of `server/drivers/acp/deepseek.ts` | Recorded only. The first executable check measures the start on a container |
| One warm engine with its MCP servers takes 250 to 450 MB | The header of `server/drivers/session-idle.ts` | Recorded only. Ticket 4 records the engine's idle memory |
| `session/resume` of a session open in the same process is refused | `server/drivers/acp/deepseek.ts`, with a test | Read in the engine's source ([acp.md](../deepseek-harness/acp.md), "The calls the gateway makes") |
| A session can ignore `session/cancel` | `server/drivers/acp/core.ts`, with tests | Watched by the end-to-end engine check ([acp.md](../deepseek-harness/acp.md), "What a check proves") |
| The processes the engine starts stay behind after it | `server/drivers/acp/deepseek.ts`, `server/engine-stop.ts` | Recorded only |
| The engine quits before it answers on a Node.js older than it needs | `server/drivers/acp/deepseek.ts` | Read in the engine's package; the version OpenMausBot names is older than what the engine now declares ([README.md](../deepseek-harness/README.md), "What the engine needs") |
| A tool call's details arrive in a `session/update`, and only its id in the permission request | `server/drivers/acp/deepseek.ts` | Recorded only; checked when the gateway is built |

## What the earlier project did not adopt

- **The idle policy.** OpenMausBot closes an idle engine on a timer — 10 minutes after a turn, 150 s on a machine of 1.5 GB or less, and 30 s for a conversation nobody is watching where the server rations memory — and the next turn resumes the session by id. The earlier project builds no idle-stop (the earlier project's phase plan, "Constraints").
- **One engine process shared between agents**, with its admission and its memory accounting. The earlier project's user container holds the engine, whose children orca's runtime server launches and owns (the earlier project's architecture document, "Gateway and engine inside the container").
- **One timing line per turn** — whether the process was new or kept, how long each protocol step took before the prompt, and how long the prompt took to its first update; the engine's kind, fixed words, and numbers, nothing else (`server/perf/turn-starts.ts`). It is the shape of what the first executable check measures, not a product feature.

## Where it is in OpenMausBot

| Path | What it holds |
|:--|:--|
| `server/drivers/acp/deepseek.ts` | What is specific to the engine: the command, the key, the model list, and when the approval patch applies |
| `server/drivers/acp/core.ts` | The client shared by every ACP agent: starting, a turn, cancelling, resuming, recovery, and the limits |
| `server/drivers/acp/host.ts` | One engine process: reading the wire, routing, deadlines, and the silence limit |
| `server/drivers/acp/turn-state.ts`, `server/drivers/acp/exit-report.ts`, `server/drivers/acp/rpc-error.ts` | How a turn ends, an exit in words, an error from the engine |
| `server/drivers/acp/session-model-controls.ts`, `server/drivers/acp/config-options.ts` | Selecting a model and reading the options |
| `server/drivers/acp/startup-recovery.ts`, `server/drivers/acp/load-replay.ts`, `server/drivers/acp/busy-start.ts` | A start that failed, a session that cannot be resumed, a busy engine |
| `server/drivers/acp/quiet-status.ts` | The silence limit of a prompt |
| `server/drivers/prompt-split.ts`, `server/drivers/acp/session-system.ts` | The stable and the volatile half of the prompt |
| `server/drivers/session-idle.ts` | How long an idle engine stays up |
| `server/drivers/native.ts` | The protocol log |
| `server/cli-version-probe.ts`, `server/procs.ts`, `server/engine-stop.ts` | The version read before a launch; an engine in a process group of its own, and stopping its process tree |
| `server/perf/turn-starts.ts` | The timing line written for each turn |
| `server/drivers/acp/deepseek.test.ts`, `server/drivers/acp/acp.test.ts`, `server/drivers/acp/shared-process.test.ts` | The tests that pin these behaviours ([tests.md](tests.md)) |

## How we know it holds

The client's behaviour is read in its source and in its tests, on 2026-11-27. None of it has been run by the earlier project against the real engine: the first executable check and ticket 4 prove the sequence on a container (the earlier project's phase plan). The status column above says which fact about the engine is only recorded.
