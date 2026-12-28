# EasyMint

[Public repository](https://github.com/tianemon/EasyMint). EasyMint is an Electron desktop workbench for building projects with an AI coding agent. The same repository contains MiBo, a self-hosted personal-agent service that keeps conversations, scheduled work, memory, and channel links on a chosen host. This note examines how EasyMint puts Pi to work, where its interface and agent runtime separate, how permissions and the OS sandbox work, and how MiBo is deployed.

Read on 2026-12-28 from the local clone at commit `2fd57521932c6d175b7e099c7341292bdeeccedf` (package version 1.11.1), which matched `origin/main` after a fast-forward update. The license is [MIT](https://github.com/tianemon/EasyMint/blob/2fd57521932c6d175b7e099c7341292bdeeccedf/LICENSE). The investigation was static: no app, test, model request, or MiBo host was run. Paths below are relative to the repository root.

## 1. Position and architecture

EasyMint runs its agent in the Electron main process and exposes a React interface through a preload bridge. MiBo is a second entry point in the same codebase: `mibo-host-entry.ts` starts a server process that reuses the project's `AgentService`, scheduler, and channel manager, but stores its data in a separate host directory.

| Part | Role | Source |
|---|---|---|
| Renderer | React pages and chat view | `app/renderer/src/` |
| Preload | Exposes a typed IPC API through `contextBridge` | `app/preload/index.ts` |
| Electron main | Projects, files, sessions, tools, permissions, updates, tray, mobile browser access, MiBo setup | `app/main/index.ts` |
| Agent services | Pi sessions, turns, memory, schedules, subagents, MCP, Skills, extensions | `app/main/services/` |
| MiBo host | Standalone or desktop-launched personal-agent service with pairing and external channels | `app/main/mibo-host-entry.ts`, `app/main/services/mibo-host.ts` |

```mermaid
flowchart TB
    subgraph Desktop["EasyMint desktop"]
        R["React renderer<br/>app/renderer/src"]
        P["Preload bridge<br/>contextBridge"]
        M["Electron main<br/>ipc-handlers, services"]
    end
    subgraph Runtime["Agent runtime in main"]
        A["AgentService and pi-session<br/>createAgentSession, prompt, subscribe"]
        T["Tools, permissions, memory,<br/>schedules, tasks, MCP, Skills"]
        S["OS sandbox<br/>@anthropic-ai/sandbox-runtime"]
    end
    PI["@earendil-works/pi-coding-agent<br/>pi-ai, pi-agent-core, pi-mcp, pi-codemode"]
    subgraph MiBo["MiBo host process"]
        H["mibo-host-entry.ts"]
        HS["startMiBoHost<br/>AgentService, ScheduledTasks,<br/>MiBoLink, MiBoChannelManager"]
    end
    DATA[("~/.easymint/<br/>project .easymint/")]
    HOSTDATA[("~/.mibo-host/")]

    R -->|"IPC"| P --> M
    M --> A --> T --> S
    A --> PI
    M --> HS
    H --> HS
    A --> DATA
    M --> DATA
    HS --> HOSTDATA
```

The main entry sets a single home under `~/.easymint`, puts Electron user data in `~/.easymint/electron`, and points Pi at `~/.easymint/agent` through `PI_CODING_AGENT_DIR` ([`app/main/index.ts`](https://github.com/tianemon/EasyMint/blob/2fd57521932c6d175b7e099c7341292bdeeccedf/app/main/index.ts#L31-L38)). The preload script exposes the renderer's API only through `ipcRenderer` calls ([`app/preload/index.ts`](https://github.com/tianemon/EasyMint/blob/2fd57521932c6d175b7e099c7341292bdeeccedf/app/preload/index.ts#L1056)); IPC handlers are registered when the window is created ([`app/main/index.ts`](https://github.com/tianemon/EasyMint/blob/2fd57521932c6d175b7e099c7341292bdeeccedf/app/main/index.ts#L299)).

## 2. Relationship to Pi

EasyMint depends on published Pi packages at `1.11.0`: `pi-coding-agent`, `pi-ai`, `pi-agent-core`, `pi-mcp`, and `pi-codemode` ([`package.json`](https://github.com/tianemon/EasyMint/blob/2fd57521932c6d175b7e099c7341292bdeeccedf/package.json#L46-L50)). The English README badge still says Pi SDK 1.10.0 ([`README.en.md`](https://github.com/tianemon/EasyMint/blob/2fd57521932c6d175b7e099c7341292bdeeccedf/README.en.md#L19)); the manifest is the current value, and the badge is stale.

Unlike a CLI wrapper, EasyMint imports the Pi coding-agent SDK in process. `pi-sdk.ts` lazily imports the ESM-only package from the CommonJS Electron main process ([`app/main/services/pi-sdk.ts`](https://github.com/tianemon/EasyMint/blob/2fd57521932c6d175b7e099c7341292bdeeccedf/app/main/services/pi-sdk.ts#L1-L16)). `pi-session.ts` calls `createAgentSession`, then wraps `session.prompt`, `sendCustomMessage`, `steer`, and `followUp` so project visual context is checked before each entry ([`app/main/services/pi-session.ts`](https://github.com/tianemon/EasyMint/blob/2fd57521932c6d175b7e099c7341292bdeeccedf/app/main/services/pi-session.ts#L431-L460)). It uses Pi's coding tools, extra builtin tools, `DefaultResourceLoader`, `SessionManager`, `SettingsManager`, `ModelRuntime`, and extension hooks; it adds its own storage, scheduler, memory, subagent, and permission layers around them.

Three `postinstall` patches adapt dependencies:

- [`scripts/patch-pi-config.cjs`](https://github.com/tianemon/EasyMint/blob/2fd57521932c6d175b7e099c7341292bdeeccedf/scripts/patch-pi-config.cjs) changes Pi's project configuration directory from `.pi` to `.easymint` through the package's `piConfig.configDir` field and fails the build if the upstream read point disappears.
- [`scripts/patch-sandbox-runtime.cjs`](https://github.com/tianemon/EasyMint/blob/2fd57521932c6d175b7e099c7341292bdeeccedf/scripts/patch-sandbox-runtime.cjs) changes `@anthropic-ai/sandbox-runtime` so `.vscode` and `.idea` settings and `.git/hooks` remain writable and executable inside the sandbox. This is a deliberate relaxation of upstream's deny list.
- [`scripts/patch-pi-mcp.cjs`](https://github.com/tianemon/EasyMint/blob/2fd57521932c6d175b7e099c7341292bdeeccedf/scripts/patch-pi-mcp.cjs) pins the expected Pi version and source hashes, keeps configured MCP summaries stable, and suppresses automatic promotion of server-provided instructions into prompts. The script fails if the upstream files change without review.

## 3. One turn

`AgentService` owns the active chat map. For a turn it calls `createPiSession` or `resumePiSession`, subscribes to `AgentSessionEvent` from Pi, and calls `session.prompt` ([`app/main/services/agent-service.ts`](https://github.com/tianemon/EasyMint/blob/2fd57521932c6d175b7e099c7341292bdeeccedf/app/main/services/agent-service.ts#L1097-L1168)). Events pass through `event-bridge.ts` to the renderer and to the persisted session view. Tools include enhanced Bash and Read, a guarded Write, Edit with diff output, Grep/Find/Ls, and project tools such as memory, skills, task delegation, and schedules. Each tool is wrapped by the permission layer before Pi can execute it.

```mermaid
sequenceDiagram
    participant UI as Renderer
    participant Main as Electron main and AgentService
    participant Pi as Pi AgentSession
    participant Perm as Permission and sandbox
    participant FS as Project files

    UI->>Main: prompt via IPC
    Main->>Pi: session.prompt
    Pi->>Main: model stream events
    Pi-->>Main: tool call
    Main->>Perm: canUseTool and path rules
    alt denied or confirmation required
        Perm-->>UI: permission or approval state
    else allowed
        Perm->>Perm: start sandbox for standard mode
        Perm->>FS: execute read, write, or command
        FS-->>Perm: result or exit code
        Perm-->>Main: tool result with policy context
        Main-->>Pi: paired tool result
        Pi->>Main: next model request and events
    end
    Pi-->>Main: turn settles
    Main->>FS: save session and turn changes
```

## 4. Permissions, sandbox, and data

EasyMint defines three permission modes in [`app/main/services/permission/execution-context.ts`](https://github.com/tianemon/EasyMint/blob/2fd57521932c6d175b7e099c7341292bdeeccedf/app/main/services/permission/execution-context.ts#L12-L38):

- **Read-only** removes commands, writes, and network tools from the execution surface; permitted reads still refuse highly sensitive credentials.
- **Standard** is the default. It combines pre-execution checks with development runtime isolation and an OS sandbox: Seatbelt on macOS, bubblewrap on Linux, and MXC on supported Windows systems. Linux needs `bwrap`, `socat`, and `rg` ([`app/main/services/sandbox/manager.ts`](https://github.com/tianemon/EasyMint/blob/2fd57521932c6d175b7e099c7341292bdeeccedf/app/main/services/sandbox/manager.ts#L27)).
- **Full access** skips the OS sandbox and uses the real environment and sign-ins. The guide says switching to it requires confirmation ([`guides/workspace.en.md`](https://github.com/tianemon/EasyMint/blob/2fd57521932c6d175b7e099c7341292bdeeccedf/guides/workspace.en.md)).

The sandbox manager initializes `@anthropic-ai/sandbox-runtime` lazily and fails closed when a command cannot be judged. Its policy compiles allow-only write rules, deny-then-allow read rules, protected credential and system paths, and a network allowlist through a local proxy. On Linux, if the system dependencies cannot be installed, a user setting can bypass the sandbox; the manager's comments state that only path checks and command prechecks remain in that case. Tightening a session's permission mode revokes old execution contexts and waits for pending process shutdown; the permission service returns an explicit denial before a command starts.

Memory is plain Markdown: global memory in `~/.easymint/` and project memory in the project, with a `memory` tool and background collection; the system guidance also keeps project rules separate from product instructions ([`agent-core.ts`](https://github.com/tianemon/EasyMint/blob/2fd57521932c6d175b7e099c7341292bdeeccedf/app/main/services/agent-core.ts)). Skills come from project and external agent directories. MCP servers and Skills are managed in settings. Executable Pi extensions load in process only for explicitly authorized full-access sessions; the guide notes they do not run inside the ordinary tool sandbox. Development-provider credentials are stored in plaintext according to the guide, while MCP OAuth prefers the OS credential store.

MiBo is a separate deployment shape. `mibo-host-entry.ts` accepts `serve`, `invite`, `health`, transfer, pairing, and guard commands. `startMiBoHost` creates `MiBoLink`, a scheduler, a channel manager, and an `AgentService` in `mibo` mode, then listens on the chosen address ([`app/main/services/mibo-host.ts`](https://github.com/tianemon/EasyMint/blob/2fd57521932c6d175b7e099c7341292bdeeccedf/app/main/services/mibo-host.ts#L49-L87), [line 484](https://github.com/tianemon/EasyMint/blob/2fd57521932c6d175b7e099c7341292bdeeccedf/app/main/services/mibo-host.ts#L484)). It defaults to `127.0.0.1:47779` and requires TLS for a non-loopback listener. The deployment guide covers a user-level systemd service, a Windows scheduled task, a container with a persistent `/var/lib/mibo` volume, pairing invites, device grants, and a `transfer-out`/`transfer-in` handover that keeps active sessions, memory, and task records but not device pairings or channel credentials ([`resources/mibo/README.md`](https://github.com/tianemon/EasyMint/blob/2fd57521932c6d175b7e099c7341292bdeeccedf/resources/mibo/README.md)). External channels use outbound connections for Feishu, DingTalk, WeCom, QQ, and personal WeChat; only authorized messages reach the main thread, and an uncertain delivery is not resent.

## 5. Relevance to Rill

EasyMint is much larger than Rill's current scope, but several mechanisms are useful source references:

- **One owner for each execution boundary.** The renderer only sends IPC; the main process owns the Pi session, tool wrappers, and permission checks. EasyMint is a useful contrast with PI-Desktop's multi-process split: its sandbox is applied at the tool execution boundary, while its own UI and agent share one process.
- **OS sandbox with an explicit fail-closed path.** Standard mode uses bubblewrap/Seatbelt/MXC and a network proxy; unknown commands are denied when the sandbox cannot judge them. Rill's Bubblewrap-backed workspace tools are shorter today, and EasyMint's rules for protected credentials, persistence files, and mode tightening are concrete examples to test when Rill expands tool reach.
- **Protected persistence paths.** Its policy blocks writes to settings, MCP configuration, global instructions, model configuration, and paired-device records even in full-access mode, because changing them can change future execution. That matches Rill's rule that a tool result or project file cannot enlarge permissions.
- **MiBo's service boundary.** A host process with its own data directory, device pairing, explicit project grants, scheduled work, and a separate deployment mode is a closer match to [Rill's Phase 3 host work](../../phase.md#phase-3--tasks-and-coordination) than a desktop feature list. Rill's [saved tasks](../../architecture.md#saved-tasks) run in the foreground of one terminal command; the pairing, grant and transfer rules are worth reading before a background worker is designed. MiBo's channels, voice, characters, pets, and multi-device UI are outside Rill's scope.

Not suitable for Rill: adopting the Electron workbench, the in-process Pi extension surface, the patched Pi and sandbox packages, full-access unsandboxed execution, plaintext provider credentials, or the large external-channel and mobile feature set. The repository is MIT, so source reuse is license-compatible with attribution, but copying a module from this codebase would also require its Pi patch and storage assumptions.

## 6. Research limits

The checkout contains hundreds of colocated unit and integration test files (529 matched `*.test.ts`/`*.test.tsx` under `app/` and `tests/`); none were run. Findings come from source, comments, and the repository guides. Sandbox behavior, Windows MXC paths, MiBo deployments, and channel connections were not exercised.
