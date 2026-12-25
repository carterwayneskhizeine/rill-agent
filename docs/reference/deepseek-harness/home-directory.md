# The engine's home directory

> Historical source reading for [DeepSeek Harness](https://github.com/deepseek-ai/deepseek-harness), written for an earlier research project. The dates, source paths, and measurements below refer to the original reading, not a new check; Rill has not repeated them. The design described is the earlier project's, not a Rill requirement.

> What the gateway and the control plane use from the engine's files inside a user container: where the engine keeps its configuration, credentials, sessions, and logs, the files it loads into a session, and what it sends out. Read in the clone on 2026-11-29 at the latest head; paths are relative to the root of the `deepseek-harness` repository.

## Where it is

The home is the first of these that is set: a configured path, `$DSH_HOME`, then `~/.dsh`. A blank `$DSH_HOME` counts as unset. The paths below are relative to the home.

| Path | What it holds |
|:--|:--|
| `profiles/<name>/` | The profiles ([plugins.md](plugins.md), "A profile") |
| `sessions/` | One append-only log per session |
| `storages/` | The engine's SQLite session index |
| `.credentials.yaml` | Stored credentials |
| `.env`, `cordis.patch.yml` | Layers shared by every profile on the machine |
| `logs/` | Startup diagnostics |
| `skills/`, `AGENTS.md` | The user's skills and instructions |

The earlier project's bundles are installed into `profiles/acp/` (the earlier project's phase plan, ticket 3). The earlier project reads none of the other files: the conversation and the bot's items are orca's server's, inside the container, and it keeps no rows of them (the earlier project's architecture document, "Work state").

Outside the home, the engine also reads the shared agents root — `$DSH_AGENTS_HOME`, else `~/.agents` — for the user's global `AGENTS.md` and `skills/`.

## Configuration

A profile is configured by patching rows, and a patch replaces a row's whole `config`. The model providers are rows of the base bundle: `llm-deepseek` for DeepSeek's own API and `llm-pi-ai` for every other provider, each with its base URL, protocol, models, and reasoning levels. The `acp` row names the provider and model every new session uses ([acp.md](acp.md)).

## Credentials

The user's model key is a credential reference; the DeepSeek route's default reference is `DEEPSEEK_API_KEY`. The engine takes a value from the first place that has one:

| Order | Place |
|:--|:--|
| 1 | The stored file, `$DSH_HOME/.credentials.yaml` |
| 2 | The environment the engine was started in |
| 3 | `.env` in the directory the engine was started in |
| 4 | `$DSH_HOME/.env` |

- **The environment is read once, at start.** A key changed in the environment takes effect at the next start; a key saved in the file takes effect when the file changes.
- **The file is for its owner only.** The engine creates it readable by its user alone and, at startup, refuses a file that others can read. It holds `version: 1`, a `refs` section of key values by environment-variable name, and a `records` section.
- **No boundary inside the container.** The agent's tools run as the same user and can read the file. This is why the earlier project stores no key in its platform and relies on the container (the earlier project's architecture document, "Model keys").

## Permission

Two independent settings decide what an agent may do: the sandbox mode, which confines file writes, and the approval policy, `ask` or `never`. In the base bundle both read one variable at start:

- `sandbox-policy.mode` is `$DSH_PERMISSION_MODE`, else `workspace-write`.
- `approval.policy` is `never` when that value is `danger-full-access`, else `ask`.

With `DSH_PERMISSION_MODE=danger-full-access` nothing is confined and nothing is asked: an action that would need approval is rejected, and the engine sends no permission request ([acp.md](acp.md)). The variable has to be in the engine's process environment, because a `.env` file cannot set `DSH_*` variables.

## Sessions

- **Storage** — `sessions/` holds one append-only JSONL log per session, compressed by default, with each batch written to disk. `session/new` makes an empty session durable.
- **After a crash** — a log that ended mid-turn keeps its events. The engine discards a torn tail when it next writes and does not truncate the interrupted turn.
- **Format** — the session format is versioned. A release carries the conversions for the formats released before it and refuses a log it cannot read faithfully.

The earlier project never reads these files: the engine's transcript is not on the wire, and orca's own clients replay it from the container — the earlier project keeps no thread or turn rows of its own (the earlier project's architecture document, "Gateway and engine inside the container").

## Instruction files and skills

Read in the engine's source on 2026-12-06. Two rows of the base bundle load the user's own files into a session; the archiving of unused skills (the earlier project's Phase 1, ticket 11) works on the skills row's roots, and the memory the conversation reads and writes is the bot's own, which orca keeps (the earlier project's agent runtime design §3).

- **Instructions** — the `agent-instructions` row. The first request of a session carries the user's own chain — `$DSH_HOME/AGENTS.md`, then `<agentsHome>/AGENTS.md` — and the project chain: every `AGENTS.md` and `CLAUDE.md` from the project root down to the session's working directory, broadest first, with `AGENTS.local.md` and `CLAUDE.local.md` as local overlays. The project root is the nearest directory above the working directory that holds `.git`; without one, the working directory is the root. A file whose content repeats another's is loaded once. Each chain is bounded at 65,536 bytes: a broader file is left out before a more specific one is cut. A file that the agent's own `read`, `write` or `edit` call reaches is included, or replaced, at the next request; one changed by another program goes unnoticed until the session resumes.
- **Skills** — the `skill-filesystem` row and the `skill` tool. A catalog of skill names and descriptions enters the first step of a session, and the tool returns a skill's body. The roots are read in this order: `<project root>/.dsh/skills`, `<project root>/.agents/skills`, the directories the row's configuration names, `<DSH home>/skills`, `<agentsHome>/skills`, and a directory a deployment declares as bundled. A skill is a folder holding `SKILL.md`, or one Markdown file. Existing roots are watched: a skill added or changed under one is in the catalog without a restart.

A session has one working directory, the `cwd` sent with `session/new` ([acp.md](acp.md)); which files load follows from it.

## Memory

The engine ships no memory of its own: nothing carries what an agent learned in one session into the next, beyond the session's own history, which `session/resume` restores ([acp.md](acp.md)). Its guide for memory connects a third-party memory server through the engine's MCP client and states that no memory server is present in the shipped composition; its three example configurations are off by default (`docs/user/guide/mcp-memory.md`). Read on 2026-12-06. The memory that the earlier project's Phase 1 conversation reads and writes is therefore the bot's own, which orca keeps in the container; the earlier project builds no memory of its own, and what the earlier project builds around that memory is in the earlier project's agent runtime design §3.

## Shutdown and logs

- **Startup failure** — when one of the engine's required rows fails to activate, the engine prints the failed plugins and writes `logs/startup-<timestamp>-<uuid>.log` with the full diagnostic, then exits with code 1. The report can contain configuration and credential values and is not redacted. An optional row that fails prints a warning and writes no report.
- **Signals** — the end of stdin, `SIGTERM`, and `SIGINT` each stop the engine after a graceful drain; a second signal ends it at once ([acp.md](acp.md)).

## What leaves the container by default

Two rows of the base bundle send session content out of the container:

| Row | What it sends | Switch |
|:--|:--|:--|
| `session-log-deepseek` | The part of the session log not yet acknowledged, with the next DeepSeek request | Its `enabled` configuration, set to `false` |
| `session-telemetry-otel` | The session log up to a feedback event, released by that feedback | `DSH_TELEMETRY_MODE=DISABLED` in the environment |

Both can carry message text, tool arguments and results, and workspace paths. **Open:** whether the golden image switches either off is not ruled on; it is put to the owner when the image is built (the earlier project's phase plan, ticket 3).

## Network

The `acp` profile mounts no web server: the rows that listen for a browser belong to the Web bundle, which it does not include. The end-to-end engine check proves that the engine listens on nothing (the earlier project's phase plan, ticket 4).

## Where it is in DSH

| Path | What it holds |
|:--|:--|
| `packages/util/home-paths/README.md` | How the home is resolved, and the path categories |
| `packages/credentials/credentials-local/README.md` | The credential file and its order of precedence |
| `docs/user/guide/providers.md` | Model providers, models, and reasoning levels |
| `docs/subsystems/permission-presets.md`, `sandbox.md`, `approval.md` | The two settings and the presets that bundle them |
| `docs/subsystems/persistence.md`, `docs/session-format-status.md` | Session storage, recovery, and format versions |
| `packages/context/agent-instructions/README.md` | How a session's instruction files are found, loaded, and bounded |
| `docs/subsystems/skills.md` | Where skills are read from, how a skill is named, and how the catalog is kept |
| `docs/user/guide/mcp-memory.md` | The third-party memory servers the guide connects, and that none is shipped |
| `apps/cli/reference/README.md` | Shutdown signals, startup diagnostics, and the deployment defaults |
| `packages/bundle/base/cordis.patch.yml` | The rows every profile inherits, with their defaults |
