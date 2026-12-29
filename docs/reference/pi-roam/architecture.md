# From a Roam process to a model turn

[Source roots and date](README.md#roam-extensions) · [Public entry points](public-interfaces.md)

## Native application

```mermaid
flowchart TB
  Page[Browser or desktop WebView] <-->|HTTPS and Chord WebSocket| S
  subgraph Server
    S[HTTP and Chord host] --- A[Sign-in and workspace access]
    S --- T[Things, sessions, providers and secrets]
    S --- R[Local runner]
    T --> B[(Server store)]
  end
  R <-->|Chord IPC| W
  subgraph Worker
    W[Session host] --- H[Harness and Durable]
    H --> D[(Session store)]
    H --> AI[Pi AI]
    H --> X[Tools and MCP]
  end
  AI --> P[Model provider]
  X --> E[Local or remote execution environment]
  X --> M[MCP server]
```

`src/server.ts` opens the server store, loads facets and exposes the page and Chord links. A **workspace** contains objects called things. Each kind declares its settings, capabilities and access rules. A session is a leaf workspace with an agent. Sharing a session grants access according to the caller's role and the permissions on the objects it uses (`src/things/workspace.ts`, `plugins/sessions/contract.ts`, `docs/things.md`). A machine is a selectable execution target. A browser connection is a view of the owner's server. Multiple clients can follow a conversation without starting another inference loop.

The default CLI binds IPv4 loopback. Owner links and invited people use sign-in tokens. Revoking a sign-in closes its associated links (`plugins/sign-in/README.md`, `src/server.ts`). Radius login is a separate option (`src/login-command.ts`, `plugins/radius/account-sign-in.ts`). For a proxy, follow the allowed host and TLS requirements in [Roam's command guide](https://github.com/earendil-works/pi/tree/main/apps/roam#the-command). Do not expose a raw listener or log an owner link.

## Processes and restarts

```mermaid
flowchart TD
  C[CLI] -->|background start| S[Detached supervisor]
  C -.->|status and stop via local control| S
  S -->|spawn and monitor| A[Server]
  C -->|foreground server mode| A
  A -->|fork on demand| B[Worker for session A]
  A -->|fork on demand| D[Worker for session B]
  B --> G[Main conversation and subagent conversations]
  B -.-> X[Tool processes or pi-env connection]
  D -.-> Y[Other session work]
```

1. The [distribution](upgrade-and-maintenance.md) supplies `pi-roam`. `src/bin.ts` resolves directories, policy and command. With no command it starts a background instance if needed. `server` runs in the foreground for an external service manager. Choose one supervisor. `login --link` issues local owner access and `logout` signs out of Radius.
2. `src/supervisor.ts` holds the supervisor socket. A failed first start exits. After a successful listen, a crash triggers a delayed restart with backoff. `stop` waits and can force termination after its wait limit. `restart` starts the selected build again. `apply` rolls out eligible plugin changes and reports base changes needing restart (`src/applying.ts`). Closing a tab leaves the server running.
3. `plugins/runner/{local-runner,worker-process}.ts` serializes starts per session, forks a process with IPC and handles lost links and repeated crashes. `src/worker.ts` loads the session store and worker facets. A live link can keep a session open. Runnable tasks and timed waits affect worker lifetime (`plugins/harness/{runtime,wakeups}.ts`). Session IDs survive process replacement. Process IDs do not.
4. The Mac app uses SwiftUI and WebView, can start enabled local Pis and uses Sparkle (`apps/roam-mac/App/PiApp.swift`). The Windows app uses WinUI 3, WebView2 and MSIX (`apps/roam-windows/Pi/PageHost.cs`, `Pi.Core/LocalPiChannel.cs` and its README). Their bridge handles window layout, navigation and downloads (`plugins/host-bridge/README.md`). The installable web surface (`src/installable.ts`) is the first client to qualify for Rill. Independent desktop profiles and native mobile releases were not verified.

## One turn

```mermaid
sequenceDiagram
  participant U as Transcript
  participant S as Server
  participant W as Session worker
  participant H as Durable harness
  participant P as Provider
  participant T as Tool environment
  U->>S: Hold session and conversation
  S->>W: Route or start worker
  U->>S: Submit parts with request identity
  S->>W: Forward admitted call
  W->>H: Enqueue and resolve current settings
  H->>P: Request model with prompt and tools
  P-->>H: Output changes and optional tool call
  H-->>W: Live view changes
  W-->>S: Followed state
  S-->>U: Update transcript
  opt Tool requested
    H->>T: Invoke permitted tool
    T-->>H: Result or failure
    H->>P: Continue with recorded result
    P-->>H: Final response
  end
  H-->>W: Committed entries and run state
  W-->>S: Updated conversation
  S-->>U: Read entries and show outcome
```

- `plugins/transcript/session-composer.tsx` uses the conversation's send access. `plugins/sessions/worker.ts` serves `AgentConversation` and `SessionControl`. Both paths feed the open harness. `plugins/harness/{compose,runtime,thing-harness,thing-tools}.ts` combine the extensions, current location, model, instructions and tools that apply to the session.
- `packages/durable/src/harness/{submissions,scheduler,generation,provider,tool,live}.ts` handle queued inputs, runnable work, model phases, tool execution and live progress. `packages/ai/src/{index,models,oauth}.ts` supply provider APIs and model and authentication primitives. Roam's `plugins/providers/{model-provider-store,stored-credential}.ts` select credentials and serialize refresh. A plugin cannot assume a model emits thinking content.
- `plugins/mcp/worker.ts` and `plugins/mcp/file-servers.ts` connect tools through `packages/mcp/src/client.ts` and its transports. Server-managed connections also support Streamable HTTP and local stdio. `plugins/mcp/{pi-file,pi-file-config}.ts` map server and administrator `mcp.json` entries to server things. With `--dir` the server config belongs in that directory. Settings can create connections directly. OAuth goes through Secrets with human sign-in ([MCP guide](https://github.com/earendil-works/pi/tree/main/apps/roam/plugins/mcp)). Machine files and commands use the [environment layer](browser-and-computer-use.md). A process crash can leave a remote side effect uncertain. Reconcile it before retrying.
- `plugins/subagents/tool.ts` creates a Durable anchor, conversation and carrier inside the same session. Recovery can resume submission or end an incomplete spawn. Coordinator instead creates a separate session per thread (`own-session.ts`). A Durable task is a unit of execution inside the harness. A user-facing assignment may span many such tasks. An Automation slot is a scheduled input. Count outcomes at the assignment level.

## Reusable implementation versus application policy

`packages/chord/src/{host,contracts,remote,store,link}` supplies object hosts, versioned contracts, subscriptions, storage and transports. `packages/durable/src/{session,harness,storage}` supplies recoverable execution. `packages/env/src/{connection,remote-env,ssh}.ts` supplies machine access. The application decides who can connect, where an object lives, which tools the agent holds, when a worker starts and which views render. Those choices live in `apps/roam/src` and its built-in plugins. Reassembling the libraries in Rill would transfer all those decisions and their migrations to Rill.
