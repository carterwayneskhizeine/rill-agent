# The Agent Client Protocol in DSH

> Historical source reading for [DeepSeek Harness](https://github.com/deepseek-ai/deepseek-harness), written for an earlier research project. The dates, source paths, and measurements below refer to the original reading, not a new check; Rill has not repeated them. The design described is the earlier project's, not a Rill requirement.

> What the gateway uses from the engine: the `acp` profile serves the Agent Client Protocol over stdio. Read in the clone on 2026-11-29 at the latest head; paths are relative to the root of the `deepseek-harness` repository. Why the earlier project reaches the engine through ACP and not through another profile is in the earlier project's architecture document, "Gateway and engine inside the container".

## How the gateway reaches it

- **Command** — `dsh --profile acp`. The profile takes no options; stdio carries the protocol.
- **Framing** — newline-delimited JSON-RPC over stdout and stdin. Stdout carries protocol frames and nothing else, so anything a plugin writes to stdout corrupts the stream.
- **One protocol version** — `initialize` reports `agentInfo.version` as the fixed text `0.0.1`. The DSH release in a container is therefore read with `dsh --version`, never from the protocol.
- **No authentication** — `authenticate` returns at once. The trust boundary is the stdio pipe, which only the gateway holds.

## The calls the gateway makes

| Call | What it gives | What it refuses |
|:--|:--|:--|
| `initialize` | Protocol version and capabilities: session close, list, and resume; MCP over Streamable HTTP; image prompts only when the deployment can store them and the configured model accepts them | — |
| `session/new` | A new persistent session with a server-generated id (a UUID) and the complete model configuration. The workspace is the `cwd` sent, recorded by its canonical path | A `cwd` that is not absolute; `additionalDirectories`; a request without `mcpServers`, for which an empty list is enough |
| `session/list` | One page of persisted, resumable sessions, newest first, each as `sessionId` and `cwd`, with a cursor for the next page; an optional absolute `cwd` filter | A relative `cwd` filter; an invalid cursor |
| `session/resume` | A persisted session restored with its recorded model selection. Old updates are not replayed | A session already open in this process (`session is already active`); a subagent session; a `cwd` other than the recorded one |
| `session/set_config_option` | The complete configuration after setting `model` or `reasoning_effort`. The choice applies from the next model step | A model or a reasoning effort the session did not offer |
| `session/prompt` | One turn. It returns when the agent, its subagents, and the ordered updates are done | A second prompt while one is in flight; an unknown session |
| `session/cancel` | Stops the prompt in flight and its queued output. With no prompt in flight, stops the agent's own autonomous work. The session stays usable | — (an unknown session is ignored) |
| `session/close` | Cancels, drains the updates, flushes the session to disk, and disposes it. The persisted session stays resumable | An unknown session |

Several sessions share one connection. A session that is open in the process is left out of `session/list`, so the gateway keeps its own record of the sessions it holds.

## What arrives during a turn

`session/update` notifications, serialized per session:

| Update | Carries |
|:--|:--|
| `agent_message_chunk` | A committed assistant text or image block — whole blocks, not token deltas |
| `agent_thought_chunk` | Committed reasoning text |
| `tool_call` | A tool call that started: the tool name, the raw arguments, status `in_progress` |
| `tool_call_update` | The same call finished: status `completed` or `failed`, with the result the model sees |
| `usage_update` | Context used, and the context window size |
| `config_option_update` | The model configuration, after it changed |

The server turns three session events into updates: a committed assistant message, a tool call, and a tool result. Nothing of an answer is on the wire while the model writes; a long answer is one block, and it arrives when its message is committed.

`session/request_permission` is the one request the engine sends: a permission prompt with two choices, `allow-once` and `reject-once`. The answer applies to that call only and becomes no lasting grant. Under the `danger-full-access` setting nothing is asked and an action that would need approval is rejected, so the gateway receives none ([home-directory.md](home-directory.md), "Permission").

## How a prompt ends

`session/prompt` resolves with a stop reason, or rejects.

| The engine's turn ending | What the gateway receives |
|:--|:--|
| `completed` | `end_turn` |
| `max-tokens` | `max_tokens` |
| `interrupted` | `cancelled` |
| `aborted`, `blocked` | `end_turn` |
| Cancelled through `session/cancel`, or no turn ending recorded | `cancelled` |
| `error`, or the agent failed during the turn | A rejected request: `turn failed: …` |

A request is also rejected when an assistant message could not be delivered (`assistant output delivery failed: …`) and when `turn/start` or `turn/end` could not be written to the session log. A turn ended by `session/cancel` resolves as `cancelled` and the session stays open for the next prompt.

## Behaviour the gateway must handle

- **Resume needs the recorded workspace.** `session/resume` compares directories by their real path, so the gateway passes the `cwd` the session was created with.
- **Resume needs an inactive session.** After a gateway restart the engine is a new process and every session is inactive; inside one engine process the gateway uses the session it already holds.
- **A disconnect ends every turn.** When the stdio connection closes, the engine cancels all prompts, drains the updates, flushes, and disposes every session it owns. The sessions persist and resume later.
- **The end of stdin is a normal shutdown.** The engine drains its sessions and exits. `SIGTERM` exits 0 and `SIGINT` exits 130, each after a graceful stop; a second signal ends the process at once.
- **The client is trusted.** MCP servers named in `session/new` or `session/resume` are started as given, commands and headers included. A connection that fails at the start rolls back the unpublished session.
- **The workspace is one directory.** Additional directories, a transcript replay, plans, todos, terminals, user questions, and modes are not on the wire: the agent asks its question in prose.
- **A failed prompt can leave its input in the session.** The prompt is queued before its turn starts, and a request that fails afterwards can leave it queued: the input then runs at a later wake, which another prompt can trigger.
- **A cancel stops a foreground command and no background job.** The agent's bash tool can start a command as a background job: that call ends at once with the job's id, and the job runs on after the turn, through later turns and through `session/cancel`. A command in the foreground is stopped by the cancel, and its tool call ends `failed` with `Error: tool call aborted`. What stops a background job is the disposal of the session's processes, which `session/close` and the end of the engine process bring. The tool offers background jobs to the model while its `enableRunInBackground` is true and a job registry is composed.
- **A command is fenced by a process group when the engine has no user service manager.** The engine's strongest fence for a command is a transient user-systemd scope, which holds a process that leaves the command's process tree as well. It needs a reachable user manager; in a plain container, where root has none, the engine falls back to a detached process group.

The ACP client read in OpenMausBot ([acp-client.md](../openmausbot/acp-client.md), "How a turn is cancelled") treats a session as able to ignore `session/cancel`, and then stops it by closing the session or by ending its process. The source shows `session/cancel` calling the agent's own cancel and waiting for it to go idle; the end-to-end engine check is where a cancelled turn is watched until it stops.

## What a check proves

The behaviour above is read in source and documentation, and the end-to-end engine check ([scripts/engine-check](engine-check.md)) proves it on a running engine: a session is created, a prompt brings its updates, a cancelled turn's foreground command stops, the engine restarts and the session resumes with its history, and the engine process listens on nothing.

## Configuration of the `acp` row

The `acp` row takes three fields: `provider` and `model`, the route every new session uses, and `sessionListPageSize`, 100 by default. The shipped row names `deepseek-official` and `deepseek-v4-flash`; a later patch replaces the row's whole `config` ([plugins.md](plugins.md), "A profile"). `session/new`, `session/resume`, and `session/set_config_option` return the configuration as a list of options: `model`, whose choices are grouped by provider, and `reasoning_effort`, present only for a model that declares reasoning levels. A user's provider and model are chosen per session with `session/set_config_option`, and a resumed session keeps its recorded choice.

## Where it is in DSH

| Path | What it holds |
|:--|:--|
| `packages/acp/acp/README.md` | The protocol contract |
| `packages/acp/acp/src/index.ts` | The method handlers: what each call checks and refuses |
| `packages/acp/acp/src/session.ts` | Prompt admission, cancellation, and settlement |
| `packages/acp/acp/src/updates.ts`, `packages/acp/acp/src/codec.ts` | The update kinds and the stop reasons |
| `packages/acp/acp/src/model-control.ts` | The model and reasoning-effort options |
| `packages/bundle/acp-app/README.md`, `packages/bundle/acp-app/cordis.patch.yml` | The `acp` profile: stdio ownership, shutdown, and the rows it adds |
| `packages/subagent/subagent-acp/README.md` | DSH's own client for this server: how it starts, configures, and stops the process |
| `packages/shell/tool-bash/README.md` | The agent's bash tool: foreground commands, background jobs, and the field that offers them to the model |
| `packages/shell/bash-local/README.md`, `packages/subprocess/subprocess-local/README.md` | What a background process belongs to, and how a command is fenced on each host |
| `.agents/notes/implemented/simplification/2026-07-23-acp-automation-only-protocol.md` | Why the wire carries automation controls and no presentation |
