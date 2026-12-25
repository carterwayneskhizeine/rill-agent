# How orca hosts several agents' sessions

> Historical source reading for [Orca](https://github.com/stablyai/orca), written for an earlier research project. The dates, source paths, and measurements below refer to the original reading, not a new check; Rill has not repeated them. The design described is the earlier project's, not a Rill requirement.

> One long-lived runtime owns every terminal and agent session; clients attach to it from a window, a second app instance, or a paired connection. A separate terminal daemon holds the PTYs, one real git worktree holds each task, and the terminal is a surface a script can read, write, and wait on. Read in the clone on 2026-12-05 at the latest head; paths are relative to the root of the `orca` repository. The design this serves is the earlier project's architecture document, "Work state", and the earlier project's agent runtime design §4.

## What the earlier project uses

**One runtime owns the sessions, and every client attaches.** In the desktop app the runtime is the Electron main process; `orca serve` starts the same runtime server without opening a desktop window (`src/cli/specs/serve.ts`, `src/cli/server/serve-service.ts`). The runtime publishes its address and its auth token in `orca-runtime.json` under the user data directory: `runtimeId`, `pid`, an array of transports (`unix`, `named-pipe`, or `websocket`) and `authToken` (`src/shared/remote-runtime/bootstrap/runtime-bootstrap.ts`; the file is written by `src/main/runtime/rpc/server/runtime-metadata.ts`, and the token is 24 random bytes as hex in `src/main/runtime/rpc/server/runtime-rpc-state.ts`). The CLI reads that file (`src/cli/runtime/profile/metadata.ts`), opens the socket or named pipe it names, and sends one JSON request per line with the token on each line (`src/cli/runtime/connection/transport.ts`, `src/cli/runtime/connection/local-runtime-send.ts`). The server side is the same shape over `node:net`: newline-delimited messages, a 1 MB frame cap, a socket mode of `0600` on Unix, and a 30-second idle timeout suspended while a dispatch is in flight (`src/main/runtime/rpc/transports/unix-socket-transport.ts`). A paired remote server is reached over WebSocket instead (`src/cli/runtime/client.ts`, `src/cli/runtime/connection/websocket-transport.ts`, `src/cli/runtime/pairing/runtime-remote-pairing.ts`). Apart from `orca serve`, which starts a runtime server, no command starts a runtime: the rest send to one already running and fail when none answers, and `orca open` is the one command that launches the app (`src/cli/specs/core.ts`, `src/cli/runtime/app-launch/open-local-orca.ts`). The command groups that drive all of it are declared in `src/cli/dispatch/handler-group-manifest.ts`: `open`, `serve`, `status`, `worktree`, `terminal`, `orchestration`, `agent`, and the rest.

**A separate terminal daemon holds the PTYs; the app process holds none.** The daemon is forked detached, with its own durable working directory and `ELECTRON_RUN_AS_NODE` set, so it outlives the app that started it (`src/main/daemon/launch/daemon-launched-child-spawn.ts`). On Linux it renames its own process to `orca-agents` (`src/main/daemon/daemon-process-name.ts`). A later app instance adopts the endpoint it finds instead of starting a second daemon (`src/main/daemon/launch/daemon-endpoint-adoption.ts`), and for Rust-backed PTYs an upgrade can move live sessions into a freshly staged daemon and rebind the canonical endpoint (`src/main/daemon/launch/daemon-live-handover.ts`). Which process owns the socket path, and how a replacement proves the incumbent dead before taking it, is stated in `src/main/daemon/AGENTS.md`. The daemon's identity is its pid plus the Linux process start ticks and the boot id, so a recycled pid cannot pass for the same process (`src/main/daemon/endpoint/identity/daemon-pid-file-parse.ts`, `src/main/daemon/endpoint/identity/daemon-ready-identity.ts`). If the program files the daemon started from are gone, it is *severed*: it keeps serving its live sessions, but fresh terminals run on a local fallback without daemon persistence until it is restarted (`src/main/daemon/executable-host/linux/daemon-host-image.ts`, `src/main/daemon/providers/lifecycle/daemon-provider-init.ts`, `src/main/daemon/providers/lifecycle/daemon-severed-restart.ts`). `orca terminal-daemon status` reports this and `orca terminal-daemon restart --yes` replaces it (`src/cli/terminals/terminal-daemon.ts`). An optional Rust process, `orca-terminal-host`, can hold the PTYs instead; on Unix it transfers live PTY state to a replacement daemon so running shells and their PIDs stay intact (`native/orca-terminal-host/README.md`; the Node side of the move is `src/main/daemon/launch/daemon-live-handover.ts`).

**Re-attaching after a restart.** The saved layout binds each pane to a session id (`ptyIdsByLeafId` in `src/shared/workspace-layout/terminal-tab-types.ts`). Attaching a pane asks the daemon to create or attach that session; a live session returns its snapshot, and a dead one is cold-restored from the persisted terminal history, replaying the log into an emulator before it is serialized (`src/main/daemon/terminal-host/terminal-host-create-contract.ts`, `src/main/daemon/history/restoration/terminal-history-cold-restore-info.ts`, `src/main/runtime/terminal/recovery/restored-pane-start.ts`). A pane is named `tabId:leafId`, and the splits of a tab are a tree (`src/shared/workspace-layout/terminal-topology/terminal-pane-tree.ts`).

**One real git worktree per task.** Creating a worktree runs `git worktree add` in the background, so the dialog closes while the checkout continues (`src/main/git/worktrees/creation/worktree-add.ts`; `docs/site/content/docs/model/worktrees.mdx`, "Creation runs in the background"). A worktree id is `repoId::path`, spelled exactly as given (`src/shared/worktree/id.ts`), and each one runs on an execution host of `local`, `ssh:<id>`, or `runtime:<id>` (`src/shared/execution-host/execution-host.ts`). A command run inside a checkout selects it: the innermost registered path that contains the caller's directory wins, and the PTY is stamped with `ORCA_WORKTREE_ID` (`src/cli/workspace-selection/caller-host-worktree-selection.ts`, `src/main/ipc/pty/host-env/spawn-pane-env.ts`). Gitignored paths that a fresh checkout lacks are shared or copied in through `orca.yaml`'s `worktree.sharedDirectories` and a `.worktreeinclude` list (`docs/site/content/docs/model/worktrees.mdx`).

**The terminal is a programmable surface, not only a screen.** `orca terminal read --cursor` pages the completed-line ring and returns `oldestCursor`, `nextCursor`, and `latestCursor` (`src/main/runtime/terminal/output/tail/terminal-tail-read.ts`, `src/shared/terminal/runtime/runtime-terminal-contracts.ts`). `--screen` returns the currently rendered frame from a per-PTY `@xterm/headless` emulator, and the two are mutually exclusive because a screen has no history to page (`src/main/daemon/emulation/headless-emulator.ts`, `src/cli/terminals/terminal.ts`). `orca terminal send` writes the text in chunks and appends Enter or Ctrl-C, with a durable receipt that lets a retry replay instead of sending twice (`src/main/runtime/terminal/input/runtime-terminal-writer.ts`, `src/cli/terminals/terminal-send.ts`). `orca terminal wait --for` takes `exit` or `tui-idle` (`src/shared/terminal/runtime/runtime-terminal-contracts.ts`). An idle wait polls every 2 seconds, requires 3 seconds of output quiescence, and defaults to a 5-minute cap; it weighs the agent's own status, the line tail, the foreground process, the rendered screen, and the window title, and a blocking prompt returns early with a named reason (`src/main/runtime/terminal/wait/terminal-idle-policy.ts`, `src/main/runtime/terminal/wait/terminal-idle-polls.ts`, `src/main/runtime/terminal/wait/tui-idle-evidence.ts`, `src/main/runtime/terminal/wait/terminal-wait.ts`).

**An idle finished agent is stopped and resumed.** Hibernation stops a done, hidden agent's PTY after an idle window, and returning to its tab relaunches the agent with the same resume command and the launch environment captured at its first start (`docs/site/content/docs/agents/hibernation.mdx`, `src/main/runtime/terminal/stop/worktree-sleep-resume-recording.ts`). Manual sleep stops the whole worktree at once and keeps finished and interrupted resumable sessions.

**The agent's own status feeds the list.** Orca learns what each agent is doing through per-agent hooks, or through OSC 7501 written into the PTY stream; hooks win, and the report carries working, blocked, and done (`src/main/agent-hooks/README.md`). That is how the sidebar lists many agents without opening each tab.

### Not carried over: the Claude Code agent-team compatibility layer

orca can host a Claude Code "agent team" by putting a fake `tmux` on the agent's PATH and setting `TMUX` and `TMUX_PANE` (`src/main/runtime/terminal/launch/claude-agent-teams-shim-env.ts`, `src/main/runtime/terminal/agent-teams/claude-agent-teams-service.ts`); the shim forwards to `orca agent-teams-tmux`, and `ClaudeAgentTeamsTmuxDispatcher` maps `split-window`, `send-keys`, `capture-pane`, `select-pane`, `kill-pane`, and `list-panes` onto real Orca panes (`src/main/runtime/terminal/agent-teams/claude-agent-teams-tmux-dispatcher.ts`, `src/cli/cli-main.ts`). It is a compatibility layer for one agent's terminal multiplexer, not a general way to host sessions, and it is not taken.

## Where it is in orca

| Path | What it holds |
|:--|:--|
| `src/cli/dispatch/handler-group-manifest.ts` | The command groups the CLI dispatches, each lazy-loaded |
| `src/cli/runtime/client.ts` | The client: local send or paired WebSocket, timeouts, recovery |
| `src/cli/runtime/connection/transport.ts` | The NDJSON request line over the Unix socket or named pipe, token included |
| `src/cli/runtime/connection/local-runtime-send.ts` | Reading the metadata file and sending to the local runtime |
| `src/cli/runtime/connection/websocket-transport.ts` | The paired-server transport |
| `src/cli/runtime/pairing/runtime-remote-pairing.ts` | Resolving a pairing code or a named environment into a paired connection |
| `src/cli/runtime/profile/metadata.ts` | The CLI's read of `orca-runtime.json` |
| `src/shared/remote-runtime/bootstrap/runtime-bootstrap.ts` | The metadata file name, its shape, and transport lookup |
| `src/main/runtime/rpc/server/runtime-metadata.ts` | Writing and reading the metadata file |
| `src/main/runtime/rpc/server/runtime-rpc-state.ts` | The runtime's auth token |
| `src/main/runtime/rpc/transports/unix-socket-transport.ts` | The server side of the local transport: NDJSON, frame cap, `0600`, idle timeout |
| `src/cli/specs/serve.ts` and `src/cli/server/serve-service.ts` | `orca serve`, its flags, and the supervised service |
| `src/cli/specs/core.ts` | `orca open`, `orca status` |
| `src/main/daemon/AGENTS.md` | The endpoint-ownership rules a daemon follows |
| `src/main/daemon/daemon-entry.ts` | The daemon process entry |
| `src/main/daemon/launch/daemon-launched-child-spawn.ts` | The detached fork of the daemon |
| `src/main/daemon/launch/daemon-endpoint-adoption.ts` | A new app instance adopting an existing endpoint |
| `src/main/daemon/launch/daemon-live-handover.ts` | Moving live sessions into a replacement daemon |
| `src/main/daemon/daemon-process-name.ts` | The Linux process name `orca-agents` |
| `src/main/daemon/endpoint/identity/` | Pid, start ticks, boot id, and incarnation evidence |
| `src/main/daemon/executable-host/linux/daemon-host-image.ts` | The severed / intact / unknown verdict |
| `src/main/daemon/providers/lifecycle/daemon-severed-restart.ts` | Restarting a severed daemon after reverifying its incarnation |
| `src/main/daemon/providers/lifecycle/daemon-provider-init.ts` | Routing fresh terminals away from a severed daemon |
| `src/main/daemon/terminal-host/terminal-host.ts` | The PTY sessions the daemon hosts |
| `src/main/daemon/terminal-host/terminal-host-create-contract.ts` | `createOrAttach` and its snapshot result |
| `src/main/daemon/history/restoration/terminal-history-cold-restore-info.ts` | Rebuilding a dead session's screen from persisted history |
| `src/main/daemon/emulation/headless-emulator.ts` | The per-PTY `@xterm/headless` emulator behind `--screen` |
| `native/orca-terminal-host/README.md` | The optional Rust PTY host and its live handover |
| `src/cli/terminals/terminal.ts` | `terminal list/show/read/send/wait/create/split/close` |
| `src/cli/terminals/terminal-send.ts` | The send receipt and its retry |
| `src/cli/terminals/terminal-daemon.ts` | `terminal-daemon status` and `restart` |
| `src/main/runtime/terminal/output/tail/terminal-tail-read.ts` | Cursor reads and their cursors |
| `src/main/runtime/terminal/input/runtime-terminal-writer.ts` | Chunked writes and the Enter / Ctrl-C suffix |
| `src/main/runtime/terminal/wait/terminal-idle-policy.ts` | The 2 s poll, 3 s quiescence, 5-minute default |
| `src/main/runtime/terminal/wait/terminal-idle-polls.ts` | The idle poll and what it settles on |
| `src/main/runtime/terminal/wait/tui-idle-evidence.ts` | How the evidence tiers are ranked |
| `src/main/runtime/terminal/wait/terminal-wait.ts` | The wait that combines them |
| `src/main/runtime/terminal/recovery/restored-pane-start.ts` | Starting a restored pane from its own session |
| `src/main/runtime/terminal/stop/worktree-sleep-resume-recording.ts` | Capturing resume records when a worktree sleeps |
| `src/shared/terminal/runtime/runtime-terminal-contracts.ts` | The read, send, and wait shapes |
| `src/shared/workspace-layout/terminal-tab-types.ts` | `ptyIdsByLeafId` and the layout snapshot |
| `src/shared/workspace-layout/terminal-topology/terminal-pane-tree.ts` | The pane tree and its leaves |
| `src/shared/worktree/id.ts` | `repoId::path` |
| `src/shared/execution-host/execution-host.ts` | `local`, `ssh:<id>`, `runtime:<id>` |
| `src/main/git/worktrees/creation/worktree-add.ts` | `git worktree add` |
| `src/cli/workspace-selection/caller-host-worktree-selection.ts` | Selecting the innermost worktree that contains the caller |
| `src/main/ipc/pty/host-env/spawn-pane-env.ts` | Stamping `ORCA_WORKTREE_ID` into the PTY environment |
| `src/main/agent-hooks/README.md` | Hooks and OSC 7501 status |
| `src/main/runtime/terminal/launch/claude-agent-teams-shim-env.ts` | The fake `tmux` shim (not taken) |
| `src/main/runtime/terminal/agent-teams/claude-agent-teams-service.ts` | The agent-team launch environment, `TMUX` and `TMUX_PANE` included |
| `src/main/runtime/terminal/agent-teams/claude-agent-teams-tmux-dispatcher.ts` | The tmux command mapping (not taken) |
| `docs/site/content/docs/cli/overview.mdx` and `docs/site/content/docs/cli/reference.mdx` | The CLI surface and selectors |
| `docs/site/content/docs/model/worktrees.mdx` | The worktree model, background creation, shared directories |
| `docs/site/content/docs/agents/hibernation.mdx` | Hibernation and resume |

## How we know it holds

Read in orca's source and its own documentation on 2026-12-05: the runtime metadata and both transports, the daemon entry, spawn, adoption, handover, identity, host-image, and severed-restart code, the terminal host and cold restore, the terminal CLI, tail read, writer, and idle-wait code, the worktree id, execution host, worktree creation, and pane environment, the agent-hooks README, and the pages named above. orca's own tests and checks were not run here, because the clone carries no installed dependencies; every statement above is from the files and documentation it names.
