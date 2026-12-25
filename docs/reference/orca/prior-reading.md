# Orca

> Historical source reading for [Orca](https://github.com/stablyai/orca), written for an earlier research project. The dates, source paths, and measurements below refer to the original reading, not a new check; Rill has not repeated them. The design described is the earlier project's, not a Rill requirement.

> What the earlier project takes from orca: the layout of a Hono service, the contract package and the checks that hold a boundary, the renderer behind a typed RPC contract, how one long-lived runtime hosts several agents' sessions, how it coordinates several agents, a bot and its memory, orca's own client of the engine over the Agent Client Protocol, the headless runtime measured in a container, the runtime server the earlier project ships in every user container, and a bot at work on that server. Each page carries its own reading date; paths are relative to the root of the `orca` repository. orca's role in the candidate pool is in the earlier project's marks document.

## What the earlier project uses

orca is an IDE for running several coding agents in parallel: an Electron desktop application, a web build of the same renderer, an Expo mobile app, and a self-hosted relay that connects phones to desktops. It is TypeScript: the desktop and its packages at the repository root, an independent `cloud/` workspace, and the mobile app in its own workspace. The renderer and the host communicate over a catalog of typed methods.

These parts are what the earlier project's Phase 1 tickets, the shells of its Phase 2 and Phase 3, and the deferred multi-agent design are compared against. None of orca's packages is imported by its code; what these pages record is arrangement, and its own choices stay in its architecture document.

| Part of the earlier project's design | What it takes from orca | Page |
|:--|:--|:--|
| Control plane (the earlier project's phase plan, ticket 1) | A Hono 4 service in production: one app factory, the middleware, two authentication schemes, JSON errors, configuration read at boot, process start, shutdown, and tests | [hono-service.md](hono-service.md) |
| Scaffolding (the earlier project's phase plan, ticket 1) | The contract-package shape: schemas only, built to `dist`, one runtime dependency, subpath exports, and consumers that reach it across the workspace | [contract-packages.md](contract-packages.md) |
| Scaffolding (the earlier project's phase plan, ticket 1) | A check that fails a package which imports what it must not: the three checks, what each reads and allows, where an exception is recorded, and the command that runs them | [boundary-checks.md](boundary-checks.md) |
| The shells (the earlier project's architecture document, "Clients and transport") | The renderer: its folders, the shadcn primitives and the style tokens, the typed RPC catalog between renderer and host, and the arrangement of chat, sessions and files — what the earlier project's own screens in the shells of the earlier project's Phase 2 and the earlier project's Phase 3 take | [client.md](client.md) |
| Session host (the earlier project's architecture document, "Work state"; the earlier project's agent runtime design §4) | One long-lived runtime that owns every terminal and agent session, the separate terminal daemon that holds the PTYs and is re-attached after a restart, one real git worktree per task, the terminal as a programmable surface, the CLI that drives it, and hibernation | [agent-sessions.md](agent-sessions.md) |
| Coordination (the earlier project's architecture document, "Work state"; the earlier project's agent runtime design §4) | The model of Runs, Tasks, Dispatches, Messages and decision gates; the supervised coordinator loop, the mailbox that wakes it, and the worker completion contract; approval escalation; and the settled/ended/destroyed lifecycle vocabulary | [orchestration.md](orchestration.md) |
| The bot of the earlier project's Phase 1 conversation (the earlier project's phase plan, tickets 4 and 12; the earlier project's agent runtime design §3) | A bot and its home folder: the record, the folder and the files in it, what a conversation there is told before its first message, and how its sessions start — an agent that speaks the Agent Client Protocol included | [bots.md](bots.md) |
| The memory the conversation reads and writes (the earlier project's phase plan, tickets 10 and 12; the earlier project's agent runtime design §3) | A bot's memory: the memory file and its line format, the marks orca puts on lines, the history with Undo, what a running conversation hears of a change, the nightly upkeep, and the journal | [bot-memory.md](bot-memory.md) |
| Gateway (the earlier project's phase plan, ticket 4) | orca's client of the engine over the Agent Client Protocol: the launch of its `acp` profile, the dialect, how instructions and tools reach the engine, the model listing, resume, and transcript import | [dsh.md](dsh.md) |
| Gateway (the earlier project's phase plan, ticket 4) | The headless runtime as measured: the server-only build and its boot, the runtime file and the newline-delimited JSON wire a third client speaks, the request id and the mutation envelope a durable call carries, the end-to-end-encrypted websocket streaming needs, the engine child's lifecycle, and the memory figures | [headless-runtime.md](headless-runtime.md) |
| Session host (the earlier project's architecture document, "Gateway and engine inside the container") | The runtime server the earlier project ships: the server-only build and its CI packaging, the one-operator auth model, direct pairing without orca's cloud, the state layout and its one caveat, the engine children and their bounds, the RPC contract's churn, and what streaming needs | [runtime-server.md](runtime-server.md) |
| The conversation of the earlier project's Phase 1, and the customer's bot (the earlier project's README, "Positioning"; the earlier project's phase plan, ticket 4, and "Not scheduled") | A bot at work on the runtime server: the bots runtime in the server-only build and the timers it rides, the methods a client drives a bot with and the changes reserved for the owner's client, what needs orca's cloud, code work handed to a worker and the pull request that comes back, the bound project, skills written in advance and the list the engine's agent gets, items, permissions and the merge | [bot-work.md](bot-work.md) |

## What the earlier project did not adopt

- **orca's own interface, as shipped screens** — the earlier project's own interface is not a copy of orca's screens: in the earlier project's Phase 1 the interface is orca's own desktop and mobile apps paired to the server in the user's container, and the earlier project's own interface is the shells built on orca's app bases with orca's screens behind the switch; orca's official clients reach a user's container only when that user pairs one ([runtime-server.md](runtime-server.md), "orca's own clients pair to the server with no cloud and no build").
- **The relay's own transport** — the director and cells, admission and fencing, pairing, and the X25519 host proof: read when the self-hosted relay phase opens (the earlier project's architecture document, "Clients and transport").
- **The mobile app** (`mobile/`) — the base the earlier project's mobile client (the earlier project's Phase 3) builds on: the earlier project's UI rides on it, orca's screens stay behind the switch.
- **The Electron shell around the renderer** — the window chrome, tray, updater, native menus, and the Electron packaging: the base the earlier project's desktop client (the earlier project's Phase 2) builds on, in the same wrapped shape. The renderer itself is read on [client.md](client.md) for the shells; the main process's arrangement of session ownership is read on [agent-sessions.md](agent-sessions.md).
- **The Claude Code agent-team compatibility layer** — the fake `tmux` shim and its pane mapping: a compatibility layer for one agent's terminal multiplexer, not a general session host ([agent-sessions.md](agent-sessions.md), "Not carried over").
- **orca's coordinator-shaped orchestration** — the Run home, the Task graph, worker placement, and the wake-driven coordinator as a multi-agent design: the earlier project builds none of it and keeps one engine per user container, while a bot that hands code work to a worker uses the orchestration the shipped server already carries ([bot-work.md](bot-work.md), "Code work goes to a worker"); whether a worker path is exercised in the earlier project's Phase 1 is an open choice (the earlier project's phase plan, "What is settled when a ticket starts"), and what of this material fits the deferred multi-agent design is stated on [orchestration.md](orchestration.md).
- **The connectors and what rides orca's cloud** — Slack, GitHub, Linear and webhooks as ways to reach a bot, and the check of their requests against "Who can ask": paths the earlier project does not use in the earlier project's Phase 1 ([runtime-server.md](runtime-server.md)); what the cloud does for a bot is on [bot-work.md](bot-work.md), "What a bot needs orca's cloud for".
- **Look around, bot groups, sharing and team shares, templates, and import from another app** — the bot the user talks to is orca's own bot (the earlier project's architecture document, "Gateway and engine inside the container"), and the earlier project adds none of these to it.
- **Every screen of the renderer and the mobile app** — including the bot settings beyond the two memory panels [bot-memory.md](bot-memory.md) names: the earlier project takes arrangements, not screens ([client.md](client.md)).
- **orca's browser build** — the same renderer built for a browser, which orca ships inside its desktop installers and not in its server tarball: the earlier project takes none of it, and it is read again if a browser client is considered ([client.md](client.md), "The browser build, and what a browser client can do").

## Licence

MIT (`LICENSE`, "Copyright (c) 2026 Lovecast Inc."). The licence permits use, modification, and redistribution provided the copyright notice and permission notice are kept. `cloud/README.md` states that its source is covered by the root licence.

## Where it is in orca

| Path | What it holds |
|:--|:--|
| `AGENTS.md` | The repository's rules for agents: the gate `pnpm check:changed`, the design system, the test policy |
| `LICENSE` | MIT |
| `components.json` | The shadcn configuration: style `new-york-v4`, the CSS file, the aliases |
| `docs/STYLEGUIDE.md` | The UI rules; the token values are in `src/renderer/src/assets/main.css` |
| `docs/site/content/docs/` | orca's own documentation, including the CLI, worktrees, and hibernation pages the earlier pages cite, and the bots pages [bots.md](bots.md) and [bot-work.md](bot-work.md) cite |
| `skill-guides/orca-cli/` | The CLI skill guides; the bots reference is what a bot's own instructions point at |
| `cloud/` | The independent workspace: the relay, its contract packages, and the other cloud services |
| `cloud/apps/relay/` | The Hono service read on [hono-service.md](hono-service.md) |
| `cloud/packages/relay-contract/` | The wire contract read on [contract-packages.md](contract-packages.md) |
| `config/scripts/static-analysis/` | The boundary checks read on [boundary-checks.md](boundary-checks.md) |
| `config/vite.web.config.ts`, `config/scripts/development/web-client/` | The browser build's Vite config and the script that projects the renderer build's browser files with its allowlist ([client.md](client.md)) |
| `config/electron-builder.config.cjs` | The desktop packaging that keeps the browser client loose beside `app.asar` ([client.md](client.md)) |
| `src/renderer/src/` | The renderer read on [client.md](client.md) |
| `src/renderer/web-index.html` | The browser build's entry page ([client.md](client.md)) |
| `src/renderer/src/web/` | The browser build: the web entry, the pairing flow, the adapter and its per-domain modules, and the runtime client ([client.md](client.md)) |
| `src/shared/rpc-contract/` | The typed method catalog read on [client.md](client.md) |
| `src/cli/` | The CLI: the handler-group manifest, the runtime client and both transports, the terminal and worktree commands, and the orchestration commands |
| `src/shared/remote-runtime/` | The runtime metadata file, the RPC envelope, and pairing |
| `src/shared/web-client/` | The bundled browser client's root and the file allowlist that bounds what the server serves ([client.md](client.md)) |
| `src/main/runtime/rpc/` | The runtime RPC server and the local Unix-socket / named-pipe transport; the bot methods and the gate that refuses some of them to the command line ([bot-work.md](bot-work.md)) |
| `src/main/runtime/rpc/transports/websocket/` | The websocket transport, and the static file handler that serves the browser build beside it ([client.md](client.md)) |
| `src/main/daemon/` | The terminal daemon: entry, detached launch, endpoint identity and adoption, severed restart, live handover, terminal host, headless emulator, and cold restore |
| `src/main/runtime/terminal/` | Tail reads, input writing, idle waits, restored panes, sleep/resume recording, and the agent-team shim |
| `src/main/runtime/orchestration/` | The orchestration implementation: coordinator, db, mailbox, workers, and turn delivery |
| `src/shared/bots/`, `src/shared/bot-*.ts` | The bot record, the home-folder file lists, the memory line format, the bot's binding to a project, and the item statuses ([bots.md](bots.md), [bot-memory.md](bot-memory.md), [bot-work.md](bot-work.md)) |
| `src/main/bots/` | The bots runtime: homes, preambles, session start, the memory record, the tidy-up, the journal ([bots.md](bots.md), [bot-memory.md](bot-memory.md)); the standing rules, the bound project, the linked skills, the timers bound to the scheduler ([bot-work.md](bot-work.md)) |
| `src/main/dsh/` | The DeepSeek Harness integration: the chat launch, the hook packages and home patch, the transcript import, the permission scrub ([dsh.md](dsh.md)) |
| `src/shared/remote-runtime/bootstrap/` | The headless runtime file's shape ([headless-runtime.md](headless-runtime.md)) |
| `src/main/runtime/rpc/methods/projects/` | Workspace registration over the wire ([headless-runtime.md](headless-runtime.md)) |
| `src/main/runtime/rpc/methods/agent-conversations/` | The `agent.*` conversation methods ([headless-runtime.md](headless-runtime.md)) |
| `src/shared/agent-session/lifecycle/operations/` | The mutation envelope: operation id, fence, payload fingerprint ([headless-runtime.md](headless-runtime.md)) |
| `src/main/runtime/rpc/mobile/e2ee/`, `src/shared/remote-runtime/e2ee/` | The websocket's end-to-end encryption handshake ([headless-runtime.md](headless-runtime.md)) |
| `src/main/orcad/`, `config/scripts/orcad-distribution/`, `src/shared/remote-runtime/protocol/` | The server-only packaging and entry, the data roots and bounds, the protocol-version gate ([runtime-server.md](runtime-server.md)) |
| `src/shared/settings/`, `config/scripts/locale-catalog/` | The experimental settings the orchestration page names, and the interface-string catalog the bot-work page's searches ran against ([bot-work.md](bot-work.md), [orchestration.md](orchestration.md)) |
| `src/main/acp/` | The Agent Client Protocol client: launch contracts, dialects, instructions, and the transport ([bots.md](bots.md), [dsh.md](dsh.md)) |
| `src/main/ipc/pty/host-env/` | Stamping the PTY environment with the worktree id |
| `src/main/git/worktrees/` | `git worktree add`, which creates a worker's workspace ([bot-work.md](bot-work.md)) |
| `src/main/agent-hooks/` | Agent status through hooks and OSC 7501 |
| `src/shared/worktree/`, `src/shared/execution-host/` | The worktree id and the execution hosts |
| `src/shared/workspace-layout/`, `src/shared/terminal/` | The saved layout and the terminal read/send/wait contracts |
| `native/orca-terminal-host/` | The optional Rust PTY host |

## How we know it holds

Each page was read in orca's source and its own documentation on the date it carries: the four earlier pages on 2026-11-28, [agent-sessions.md](agent-sessions.md) and [orchestration.md](orchestration.md) on 2026-12-05, and [bots.md](bots.md), [bot-memory.md](bot-memory.md) and [dsh.md](dsh.md) on 2026-12-06. [headless-runtime.md](headless-runtime.md) was measured in a throwaway container on 2026-12-09 and its files re-read at the head of 2026-12-10. [runtime-server.md](runtime-server.md) was read at the head of 2026-12-12 through a second checkout, because the clone was behind the remote, and [bot-work.md](bot-work.md) was read the same way; the opening callout and the settings search named on [orchestration.md](orchestration.md) were read on 2026-12-12 as well, and the browser build on [client.md](client.md) at the head of 2026-12-12 through a second checkout too. The pairing statements of [runtime-server.md](runtime-server.md) were read at the later head of that day, `2cea8e3fc6e`. No check in the earlier project's phase plan proves an orca fact, so every statement on these pages was read in the files and documentation they name or, on [headless-runtime.md](headless-runtime.md), measured. orca's own checks — the import-boundary check, the generated RPC catalog check, and its test suites — were not run here, because the clone carries no installed dependencies; the pages name the commands and where CI runs them, and stop there.
