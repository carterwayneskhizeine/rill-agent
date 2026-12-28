# PI-Desktop

[Public repository](https://github.com/vastsa/PI-Desktop). PI-Desktop is an Electron desktop workspace that puts projects, conversations, coding tools, subagents, plugins, and model providers in one window. This note covers only the boundary between its interface and agent runtime, its use of Pi, and the parts that bear on Rill.

Read on 2026-12-28 from the local clone at commit `1cb0ca8c240fec4df8f5bd53e098a096bdacab80` (package version 0.25.2), which matched `origin/main` after a fast-forward update. The repository license is [LGPL-3.0](https://github.com/vastsa/PI-Desktop/blob/1cb0ca8c240fec4df8f5bd53e098a096bdacab80/LICENSE). The investigation was static: no app, test, model request, or plugin was run. Paths below are relative to the repository root.

## 1. Position and architecture

The desktop app separates three processes that own different concerns:

| Part | Role | Source |
|---|---|---|
| React renderer | Conversation view, project views, settings, plugin slots; no Node integration | `apps/desktop/src/` |
| Electron main | Window lifecycle, IPC routing, process supervision, plugin process hosts, update client | `apps/desktop/electron/main/` |
| Rust `host-core` | Workspace path checks, builtin tools, permissions, durable session state, SQLite, plugin registry, secrets, audit, computer use | `crates/host-core/` |
| Node agent sidecar | Pi agent loop, provider streams, turn orchestration, subagents, compaction, prompt assembly | `packages/agent-runtime/` |

The repository documents this split in [the architecture specification](https://github.com/vastsa/PI-Desktop/blob/1cb0ca8c240fec4df8f5bd53e098a096bdacab80/docs/spec/02-architecture/01-architecture.md): the renderer is unprivileged, Rust owns system capabilities and durable state, and Pi owns model and agent-loop semantics.

```mermaid
flowchart TB
    subgraph App["Electron application"]
        R["React renderer<br/>apps/desktop/src"]
        M["Electron main<br/>IPC, process supervision"]
    end
    subgraph Host["Rust host-core"]
        H["RPC server<br/>tools, permissions, plugins"]
        DB[("SQLite schema v46<br/>sessions and settings")]
    end
    subgraph Sidecar["Node agent sidecar"]
        S["DesktopAgentRuntime<br/>turn loop and subagents"]
    end
    P["@earendil-works/pi-agent-core<br/>Agent, runToolCall"]
    A["@earendil-works/pi-ai<br/>streamSimple and providers"]

    R -->|"preload IPC"| M
    M -->|"NDJSON JSON-RPC on stdio"| H
    M -->|"NDJSON JSON-RPC on stdio"| S
    S -->|"host calls through main"| H
    S --> P
    S --> A
    H --> DB
```

The sidecar protocol is NDJSON JSON-RPC over stdio, and host access is proxied through Electron main to one `host-core` process ([`packages/agent-runtime/src/sidecar.ts`](https://github.com/vastsa/PI-Desktop/blob/1cb0ca8c240fec4df8f5bd53e098a096bdacab80/packages/agent-runtime/src/sidecar.ts#L1-L5)). `host-core` opens its data directory at `~/.pi-desktop` unless `PI_DESKTOP_DATA_DIR` overrides it, creates the plugin and scratch directories, and opens the SQLite state ([`crates/host-core/src/main.rs`](https://github.com/vastsa/PI-Desktop/blob/1cb0ca8c240fec4df8f5bd53e098a096bdacab80/crates/host-core/src/main.rs#L99-L117)). The current schema version is 46 ([`crates/host-core/src/db.rs`](https://github.com/vastsa/PI-Desktop/blob/1cb0ca8c240fec4df8f5bd53e098a096bdacab80/crates/host-core/src/db.rs#L13)).

## 2. Relationship to Pi

PI-Desktop uses published Pi npm packages rather than the Pi CLI. It pins `@earendil-works/pi-agent-core`, `pi-ai`, `pi-codemode`, and `pi-coding-agent` at `1.11.0` in the agent runtime, and `pi-ai` and `pi-mcp` at `1.11.0` in the desktop app ([`packages/agent-runtime/package.json`](https://github.com/vastsa/PI-Desktop/blob/1cb0ca8c240fec4df8f5bd53e098a096bdacab80/packages/agent-runtime/package.json#L34-L37), [`apps/desktop/package.json`](https://github.com/vastsa/PI-Desktop/blob/1cb0ca8c240fec4df8f5bd53e098a096bdacab80/apps/desktop/package.json#L39-L40)). A repository check requires every pin to match the installed package and the pnpm patched instance ([`scripts/check-pi-dependencies.mjs`](https://github.com/vastsa/PI-Desktop/blob/1cb0ca8c240fec4df8f5bd53e098a096bdacab80/scripts/check-pi-dependencies.mjs#L28-L57)).

The division of labor is explicit in [the Pi runtime dependency boundary](https://github.com/vastsa/PI-Desktop/blob/1cb0ca8c240fec4df8f5bd53e098a096bdacab80/docs/spec/02-architecture/06-pi-runtime-dependency-boundary.md):

- `pi-agent-core` supplies the `Agent`, event types, and tool-call loop.
- `pi-ai` supplies provider transports, auth, message types, retries, and token estimation.
- `pi-codemode` supplies the QuickJS-WASI sandbox for the optional scripted tool mode.
- `pi-coding-agent` is transitional: production uses its native Pi session continuation path and session-file manager, while the normal desktop runtime, checkpoint compaction, and durable session store use PI-Desktop's own `Agent` wiring.

PI-Desktop patches the pinned packages. The patches add hosted web-search progress events and error details to `pi-agent-core`, request and Google schema handling to `pi-ai`, and token-estimation model arguments to `pi-coding-agent` ([`patches/`](https://github.com/vastsa/PI-Desktop/tree/1cb0ca8c240fec4df8f5bd53e098a096bdacab80/patches)). [The 1.11.0 adoption note](https://github.com/vastsa/PI-Desktop/blob/1cb0ca8c240fec4df8f5bd53e098a096bdacab80/docs/project/pi-1110-adoption.md) records each compatibility delta and its tests.

## 3. One turn

In `DesktopAgentRuntime`, the sidecar constructs a `new Agent(...)` from `pi-agent-core` ([`packages/agent-runtime/src/runtime.ts`](https://github.com/vastsa/PI-Desktop/blob/1cb0ca8c240fec4df8f5bd53e098a096bdacab80/packages/agent-runtime/src/runtime.ts#L2219)), calls `streamSimple` from `pi-ai` for each model request ([`runtime.ts`](https://github.com/vastsa/PI-Desktop/blob/1cb0ca8c240fec4df8f5bd53e098a096bdacab80/packages/agent-runtime/src/runtime.ts#L2356)), and runs tool calls through `runToolCall` with permission and context checks ([`runtime.ts`](https://github.com/vastsa/PI-Desktop/blob/1cb0ca8c240fec4df8f5bd53e098a096bdacab80/packages/agent-runtime/src/runtime.ts#L9097)). Builtin file and Bash tools execute in `host-core`, not in the sidecar. The host returns tool results and approval events through the RPC bridge.

```mermaid
sequenceDiagram
    participant UI as Renderer
    participant Main as Electron main
    participant Sidecar as Agent sidecar
    participant Pi as Pi Agent and pi-ai
    participant Host as Rust host-core

    UI->>Main: user prompt
    Main->>Sidecar: prompt RPC
    Sidecar->>Pi: Agent run and streamSimple
    Pi-->>Sidecar: assistant text or tool call
    Sidecar->>Main: tools.execute RPC
    Main->>Host: validate and execute tool
    Host-->>Main: approval request or result
    Main-->>UI: show approval when required
    UI->>Main: allow or deny
    Main->>Host: apply decision
    Host-->>Main: tool result
    Main-->>Sidecar: paired tool result
    Sidecar->>Pi: next model request
    Sidecar-->>Main: turn events and final status
    Main->>Host: persist checkpoint and turn state
```

The session state machine in [the runtime specification](https://github.com/vastsa/PI-Desktop/blob/1cb0ca8c240fec4df8f5bd53e098a096bdacab80/docs/spec/03-runtime/10-session-state-machine.md) keeps one persistent Pi agent per session, with `agent`, `ptc`, `plan`, and `goal` modes. Plan continues in the same agent after approval. A host restart interrupts pending approvals and queued or running work without replaying it; a goal is a persisted record with status, budget, usage counters, and the last run that carried it. A model-reported completion is audited for structure, not independently proven.

## 4. Permissions, tools, and plugins

- **Permission modes.** The host evaluates tool requests against `auto`, `accept-edits`, and `ask` ([`crates/host-core/src/permissions.rs`](https://github.com/vastsa/PI-Desktop/blob/1cb0ca8c240fec4df8f5bd53e098a096bdacab80/crates/host-core/src/permissions.rs#L254-L258)). Low-risk reads are allowed automatically; Write and Edit need a grant except in `auto`; Plan mode denies writes and limits plugin tools regardless of mode. Paths outside the workspace require an explicit session grant.
- **Execution boundary.** Builtin tools run through a host-managed runner with workspace checks, file leases, process-group shutdown, and timeout limits. The source has no OS sandbox for Bash: the boundary is the workspace check plus the permission layer, while `@earendil-works/pi-codemode` supplies a QuickJS sandbox only for scripted tool programs (PTC).
- **Plugins.** A `.piplug` package is a zip with `manifest.json` at its root ([`docs/adr/0007-plugin-package-format.md`](https://github.com/vastsa/PI-Desktop/blob/1cb0ca8c240fec4df8f5bd53e098a096bdacab80/docs/adr/0007-plugin-package-format.md)). Each plugin entry runs in a separate Electron utility process ([`apps/desktop/electron/main/plugin-runtime.ts`](https://github.com/vastsa/PI-Desktop/blob/1cb0ca8c240fec4df8f5bd53e098a096bdacab80/apps/desktop/electron/main/plugin-runtime.ts#L1343)), and plugin panels run in sandboxed, context-isolated windows. The plugin guide states that the permission gateway covers `pi.*` APIs, not raw Node APIs in an entry process; plugins are trusted code once loaded ([`docs/plugin-development.md`](https://github.com/vastsa/PI-Desktop/blob/1cb0ca8c240fec4df8f5bd53e098a096bdacab80/docs/plugin-development.md)).
- **Crash policy.** A renderer crash reloads the window; a host crash restarts the host and fails active sessions closed; a sidecar crash aborts active turns, preserves the current contract mode, and never replays an execution. Electron main exits the app. The detailed table is in [the process model](https://github.com/vastsa/PI-Desktop/blob/1cb0ca8c240fec4df8f5bd53e098a096bdacab80/docs/spec/03-runtime/07-process-model.md).

## 5. Relevance to Rill

PI-Desktop is a large application, not a library Rill should embed. Its desktop and plugin features belong to a different product scope. The useful parts are design boundaries that Rill can test in its own code:

- **Separate the interface from authority.** The renderer has no file, process, or database access; the Rust host owns permission checks and durable state. Rill's terminal client already sends turns to a shared entry point, and this layout is a fuller version of that separation for a graphical client.
- **Give durable state one owner.** PI-Desktop's host records sessions, plans, goals, and approvals in SQLite with schema migrations, and its sidecar asks the host to persist rather than writing its own database. [Rill's task records](../../architecture.md#saved-tasks) have one such owner, the task store: every change goes through one locked step. The state-machine rules and migration practice are reference material, not code to copy.
- **Make approval a recorded state change.** Approval has a lifetime and expiry, a pending request holds no execution capacity, and restart marks pending work interrupted. This is close to Rill's rule that saved conversations never restore permissions.
- **Separate headless host from desktop.** `apps/pi-host` runs the same host-core, agent runtime, and RACP server without Electron and reaches a remote workspace over SSH ([`apps/pi-host/README.md`](https://github.com/vastsa/PI-Desktop/blob/1cb0ca8c240fec4df8f5bd53e098a096bdacab80/apps/pi-host/README.md)). The explicit no-local-fallback and no-replay rules after reconnect are relevant to Rill's future worker boundaries.

Not suitable for Rill: the Electron + Rust + Node process set, the per-release patches to Pi packages, the plugin marketplace and UI slot system, and the LGPL-3.0 license for direct source reuse without reviewing its terms. Rill's current rule is to use published Pi APIs without patches; PI-Desktop's patches show which upstream gaps a larger product had to fill.

## 6. Research limits

The repository reports many unit and end-to-end test scripts, including Pi compatibility contract tests (1,245 test files in the checkout). None were run for this note. The findings describe source and documentation at the pinned commit; no dynamic behavior, latency, security boundary, or plugin sandbox was verified.
