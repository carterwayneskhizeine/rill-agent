# How the engine client is tested in OpenMausBot

> Historical source reading for [OpenMausBot](https://github.com/milind-soni/OpenMausBot), written for an earlier research project. The dates, source paths, and measurements below refer to the original reading, not a new check; Rill has not repeated them. The design described is the earlier project's, not a Rill requirement.

> What the earlier project takes from OpenMausBot's tests: a scripted stand-in for an ACP agent, the unit tests that pin a client's behaviour, and two end-to-end checks — all run without the real engine, a model key, or the network. Read in the clone on 2026-11-27 at the latest head; paths are relative to the root of the `OpenMausBot` repository. The client under test is described in [acp-client.md](acp-client.md).

## What the earlier project uses

The gateway needs tests that run in CI on every change (the earlier project's phase plan, ticket 1). The real engine needs a model key, boots slowly the first time, and calls a paid model, so it cannot be what every test talks to. OpenMausBot's answer is a stand-in for the tests that run on every change, and the real engine only where the engine itself is what is proved — the same split as the earlier project's Phase 1 list, where CI runs without a key and the end-to-end engine check runs on a pilot container with one (the earlier project's phase plan).

## The stand-in for an agent

`server/testing/fake-acp-cli.ts` speaks what an ACP agent speaks — JSON-RPC, one message per line, over stdio — and is scripted through environment variables. It answers `initialize`, `authenticate`, `session/new`, and `session/prompt`, streams updates from a file, and writes what it received to files a test reads back.

The modes that matter for a client of the engine:

| The stand-in… | Set by |
|:--|:--|
| Never answers, or hangs on `initialize` | `FAKE_ACP_MODE=hang`, `hang-initialize` |
| Exits during the prompt, or aborts with exit code 134 and an error line on stderr | `FAKE_ACP_MODE=exit-early`, `abort-in-prompt` |
| Sends text, then falls silent | `FAKE_ACP_MODE=stall-after-text` |
| Fails a call with a JSON-RPC error, once or until it is restarted, before or after output | `FAKE_ACP_RPC_FAILURE_FILE`, with `FAKE_ACP_RPC_FAILURE_ONCE` or `FAKE_ACP_RPC_FAILURE_AFTER_OUTPUT` |
| Ignores `session/cancel` | `FAKE_ACP_IGNORE_CANCEL=1` |
| Refuses to resume a session still open in this process, with the engine's own error | `FAKE_ACP_REJECT_LIVE_LOAD_FILE`, with `FAKE_ACP_REJECT_LIVE_LOAD_DSH=1` |
| Sends a permission request, or a tool call that arrives already finished, or one without an id | `FAKE_ACP_MODE=permission`, `finished-tools`, `unkeyed-tool` |
| Reports a `--version` of the test's choosing | `FAKE_ACP_VERSION` |

`FAKE_ACP_RPC_APPEND_FILE` records one line per request the stand-in received, with the process id, so that a test can count processes and check the order of calls.

## The unit tests

Beside the code, with the stand-in as the agent:

| File | What it pins |
|:--|:--|
| `server/drivers/acp/deepseek.test.ts` | What is specific to the engine: the model ids, where a key is found, the model list read from a session, when the approval patch is added, a stale process replaced, and a turn with changed tools resumed on a fresh process |
| `server/drivers/acp/acp.test.ts` | The shared client: a turn against the stand-in, a reply that is only an error message, recovery of a turn that never started, and a session kept between turns |
| `server/drivers/acp/shared-process.test.ts` | A stop the agent ignores: settled only once the session is closed or the process is gone, and failed when the process cannot be ended |

`server/drivers/acp/deepseek.test.ts` carries a second, smaller stand-in inside the test file: a short script that answers `initialize` with the engine's real shape, `session/new` from a file, and `session/set_config_option` by updating the current value. What is specific to the engine is tested there; the shared stand-in speaks what every ACP agent has in common.

## The end-to-end checks

Both start the whole server on an isolated fixture and run the shared client against the stand-in.

| File | What it proves |
|:--|:--|
| `server/acp-shutdown.e2e.test.ts` | A reply cut off by a graceful shutdown stays in the transcript: the server is stopped while an answer is half sent, restarted, and the half answer is read back |
| `server/acp-recovery.e2e.test.ts` | After an internal error with no output, the turn is tried once more on a replacement process that loads the same session; after output, the message is never sent again |

## The fixture

`docs/verification/README.md` names one development control surface, `pnpm control:omb`. A fixture is started with `scripts/control-omb.ts launch`: it runs a server on a temporary data directory and home, chooses a free port pair, installs only the repository's stand-in engines, prints the URL, and stays attached to that child. A person's own OpenMausBot data are left untouched.

## Where it is in OpenMausBot

| Path | What it holds |
|:--|:--|
| `server/testing/fake-acp-cli.ts` | The stand-in for an ACP agent, with every setting documented in its header |
| `server/drivers/acp/deepseek.test.ts`, `server/drivers/acp/acp.test.ts`, `server/drivers/acp/shared-process.test.ts` | The unit tests |
| `server/acp-shutdown.e2e.test.ts`, `server/acp-recovery.e2e.test.ts` | The end-to-end checks |
| `scripts/control-omb.ts` | The launcher of an isolated server, and the commands that drive it |
| `docs/verification/README.md` | How a change is verified |

## How we know it holds

These tests prove the client against the stand-in, and were read on 2026-11-27. Against the real engine, nothing has been run by the earlier project: the end-to-end engine check proves the behaviour on a container (the earlier project's phase plan, the first executable check and ticket 4), and follows the same sequence — create a session, send a prompt, read the updates, cancel a turn, restart the engine, resume the session.
