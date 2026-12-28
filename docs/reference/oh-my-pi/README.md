# oh-my-pi

[Public repository](https://github.com/can1357/oh-my-pi). oh-my-pi is a coding-first agent and terminal harness distributed as `omp`. It began as a fork of Mario Zechner's Pi monorepo and is now an independent TypeScript monorepo with a large Rust native layer. One agent loop sits behind an interactive terminal, print mode, a Node SDK, an RPC protocol, and ACP; around it are model routing, authentication, tools, MCP, sessions, compaction, subagents, memory, skills, extensions, and approval policy.

This note was read from the local clone at `/root/Code/oh-my-pi` on 2026-12-28 at commit `022f05f52cfd3a3806e356b32be47909061ff249` on `main`, which matched `origin/main`. The checkout was clean. The investigation was static: no install or build script, test suite, model request, service, private memory, credential, or production conversation was used, and neither the source checkout nor Rill's product code was changed. Paths below are relative to the oh-my-pi source root at that commit; the [source map](#9-official-links-source-map-and-research-limits) links the main files at the fixed commit.

**How to read the claims.** “Source” means a branch, validation, persisted field, or call relationship visible in the code. “Default” means a value declared in the source settings. “README claim” is text in the project README that this reading did not confirm by running the product. “Inference” is this note's judgment about reuse or risk and was not observed at runtime. No test was run for this note.

## 1. Relationship to Pi

oh-my-pi is a fork, not a wrapper around Pi and not a dependency of Pi.

- The root workspace and every published `@oh-my-pi/*` package declare version `19.8.15`, license MIT, and Bun `>=1.4.4` ([root package.json](https://github.com/can1357/oh-my-pi/blob/022f05f52cfd3a3806e356b32be47909061ff249/package.json), [coding-agent package.json](https://github.com/can1357/oh-my-pi/blob/022f05f52cfd3a3806e356b32be47909061ff249/packages/coding-agent/package.json)). The coding-agent package installs the `omp` binary; its README still describes the project as a fork of Pi.
- The [LICENSE](https://github.com/can1357/oh-my-pi/blob/022f05f52cfd3a3806e356b32be47909061ff249/LICENSE) keeps copyright notices for Mario Zechner (2025), Can Bölük (2025–2026), and Stencil Labs (2026).
- The git history starts with an initial monorepo commit on 2025-08-09. It merged upstream Pi `main` through Pi `v0.31.1` in commit `b85d3f6aa4` on 2026-01-02, then renamed the package scope to `@oh-my-pi` in `2be354322d` and the binary to `omp` in `790a5370bb` on 2026-01-03. Upstream ports continued through 2026-02-06 (`bfe175fc01`); after that the projects diverged. The later May–October 2026 work added compatibility for old Pi extension imports, rather than restoring a package dependency.
- There is no runtime dependency on `@earendil-works/*` or `@mariozechner/*` in the current workspace packages. Legacy Pi extensions that import those packages are rewritten by compatibility code in the coding-agent loader: the [legacy coding-agent shim](https://github.com/can1357/oh-my-pi/blob/022f05f52cfd3a3806e356b32be47909061ff249/packages/coding-agent/src/extensibility/legacy-pi-coding-agent-shim.ts) and the [legacy Pi compatibility module](https://github.com/can1357/oh-my-pi/blob/022f05f52cfd3a3806e356b32be47909061ff249/packages/coding-agent/src/extensibility/plugins/legacy-pi-compat.ts). The shim's own header explains that it exists so bundled plugins still observe the canonical `@oh-my-pi/pi-coding-agent` export surface.
- As a result, reading oh-my-pi is a way to see where one Pi-derived codebase went after forking. Its packages are not a newer release of Pi, and upgrades to one project do not flow to the other.

## 2. Repository shape

At this commit the repository has about 52,500 commits and 12,800 tracked files. It is a workspace of public and private npm packages plus a Rust workspace.

| Part | Role |
|---|---|
| `packages/agent` (`@oh-my-pi/pi-agent-core`) | The reusable agent class and loop: prompt queueing, streaming, tool execution, compaction types. |
| `packages/ai` (`@oh-my-pi/pi-ai`) | Provider adapters, `streamSimple`/`completeSimple`, authentication, credential pools, and message conversion. |
| `packages/coding-agent` (`@oh-my-pi/pi-coding-agent`) | The product: `omp` CLI, modes, tools, sessions, subagents, MCP, memory, skills, extensions, settings, and workspace projections. |
| `packages/catalog` (`@oh-my-pi/pi-catalog`) | Bundled model catalog, provider descriptors, model classification, effort and pricing rules. |
| `packages/tui` (`@oh-my-pi/pi-tui`) | Terminal renderer and components. |
| `packages/natives` (`@oh-my-pi/pi-natives`) | JavaScript binding over the Rust N-API addon. |
| `packages/utils`, `wire`, `omptype`, `snapcompact`, `mnemopi`, `stats` | Shared utilities, wire helpers, type helpers, snapcompact compaction, local memory engine, and statistics. |
| `collab-web`, `metaharness`, `browser-relay`, `typescript-edit-benchmark` | Private workspace packages, not published as the public `@oh-my-pi/*` surface. |

The Rust workspace in [Cargo.toml](https://github.com/can1357/oh-my-pi/blob/022f05f52cfd3a3806e356b32be47909061ff249/Cargo.toml) lists 12 first-party crates (`omp-natives`, `omp-builtins`, `omp-edit`, `omp-shell`, `omp-ast`, `omp-iso`, `omp-predict`, `omp-vcs`, `omp-vfs`, `omp-voice`, `omp-web`, `omp-xfs`) and seven vendored crates (`candle-metal-kernels`, `grep-searcher`, `jaq-core`, `jaq-json`, `jaq-std`, `napi`, `tree-sitter-go`). `omp-shell` contains a bash 5.3 engine; `omp-builtins` contains in-process command utilities. The [native crate map](https://github.com/can1357/oh-my-pi/blob/022f05f52cfd3a3806e356b32be47909061ff249/docs/native-crates.md) treats these crates as implementation details behind `@oh-my-pi/pi-natives`, not as a separate public API.

**Counts differ between README and source.** The README banner claims “60+ providers · 31 built-in tools… · ~80k lines of Rust core” and later says “Six crates” ([README.md:31](https://github.com/can1357/oh-my-pi/blob/022f05f52cfd3a3806e356b32be47909061ff249/README.md#L31), [README.md:479](https://github.com/can1357/oh-my-pi/blob/022f05f52cfd3a3806e356b32be47909061ff249/README.md#L479)). At this commit the named built-in list has 30 entries plus four hidden names ([builtin-names.ts:3](https://github.com/can1357/oh-my-pi/blob/022f05f52cfd3a3806e356b32be47909061ff249/packages/coding-agent/src/tools/builtin-names.ts#L3), [builtin-names.ts:81](https://github.com/can1357/oh-my-pi/blob/022f05f52cfd3a3806e356b32be47909061ff249/packages/coding-agent/src/tools/builtin-names.ts#L81)), `Cargo.toml` lists more than six workspace crates, and the bundled catalog JSON has 95 provider entries. The README numbers are documentation claims, not counts to rely on for planning.

## 3. Harness core and runtime flow

The main product is a thin session controller around `Agent` from `pi-agent-core`.

- Surfaces: `main.ts` dispatches interactive, print, RPC, and ACP modes. The interactive input controller submits text through `session.prompt(...)` ([input-controller.ts:2075](https://github.com/can1357/oh-my-pi/blob/022f05f52cfd3a3806e356b32be47909061ff249/packages/coding-agent/src/modes/controllers/input-controller.ts#L2075)). The SDK entry point is `createAgentSession` ([sdk.ts:2185](https://github.com/can1357/oh-my-pi/blob/022f05f52cfd3a3806e356b32be47909061ff249/packages/coding-agent/src/sdk.ts#L2185)); ACP starts through `runAcpMode` ([acp-mode.ts:74](https://github.com/can1357/oh-my-pi/blob/022f05f52cfd3a3806e356b32be47909061ff249/packages/coding-agent/src/modes/acp/acp-mode.ts#L74)) and `AcpAgent` ([acp-agent.ts:1073](https://github.com/can1357/oh-my-pi/blob/022f05f52cfd3a3806e356b32be47909061ff249/packages/coding-agent/src/modes/acp/acp-agent.ts#L1073)).
- Session controller: `AgentSession` ([agent-session.ts:1389](https://github.com/can1357/oh-my-pi/blob/022f05f52cfd3a3806e356b32be47909061ff249/packages/coding-agent/src/session/agent-session.ts#L1389)) receives prompts in `prompt` ([agent-session.ts:11571](https://github.com/can1357/oh-my-pi/blob/022f05f52cfd3a3806e356b32be47909061ff249/packages/coding-agent/src/session/agent-session.ts#L11571)) and `#prompt` ([agent-session.ts:11668](https://github.com/can1357/oh-my-pi/blob/022f05f52cfd3a3806e356b32be47909061ff249/packages/coding-agent/src/session/agent-session.ts#L11668)). It owns model, session, tools, extension notifications, compaction, and persistence.
- Agent layer: `Agent` ([agent.ts:421](https://github.com/can1357/oh-my-pi/blob/022f05f52cfd3a3806e356b32be47909061ff249/packages/agent/src/agent.ts#L421)) accepts a new turn through `prompt` ([agent.ts:2081](https://github.com/can1357/oh-my-pi/blob/022f05f52cfd3a3806e356b32be47909061ff249/packages/agent/src/agent.ts#L2081)), runs its loop, and calls `agentLoop` or `agentLoopContinue` ([agent.ts:2524](https://github.com/can1357/oh-my-pi/blob/022f05f52cfd3a3806e356b32be47909061ff249/packages/agent/src/agent.ts#L2524)).
- Loop: `agentLoop` ([agent-loop.ts:783](https://github.com/can1357/oh-my-pi/blob/022f05f52cfd3a3806e356b32be47909061ff249/packages/agent/src/agent-loop.ts#L783)) and `agentLoopContinue` ([agent-loop.ts:857](https://github.com/can1357/oh-my-pi/blob/022f05f52cfd3a3806e356b32be47909061ff249/packages/agent/src/agent-loop.ts#L857)) enter `runLoop` and `runLoopBody` ([agent-loop.ts:1430](https://github.com/can1357/oh-my-pi/blob/022f05f52cfd3a3806e356b32be47909061ff249/packages/agent/src/agent-loop.ts#L1430)). `prepareProviderCall` ([agent-loop.ts:2305](https://github.com/can1357/oh-my-pi/blob/022f05f52cfd3a3806e356b32be47909061ff249/packages/agent/src/agent-loop.ts#L2305)) prepares the provider request; `streamAssistantResponse` calls `streamSimple` ([agent-loop.ts:2404](https://github.com/can1357/oh-my-pi/blob/022f05f52cfd3a3806e356b32be47909061ff249/packages/agent/src/agent-loop.ts#L2404), [stream.ts:894](https://github.com/can1357/oh-my-pi/blob/022f05f52cfd3a3806e356b32be47909061ff249/packages/ai/src/stream.ts#L894)); `executeToolCalls` ([agent-loop.ts:3656](https://github.com/can1357/oh-my-pi/blob/022f05f52cfd3a3806e356b32be47909061ff249/packages/agent/src/agent-loop.ts#L3656)) runs tool calls and waits for them.
- Events and storage: the session subscribes with `agent.subscribe(this.#handleAgentEvent)` ([agent-session.ts:4125](https://github.com/can1357/oh-my-pi/blob/022f05f52cfd3a3806e356b32be47909061ff249/packages/coding-agent/src/session/agent-session.ts#L4125)); the handler is `#handleAgentEvent` ([agent-session.ts:5728](https://github.com/can1357/oh-my-pi/blob/022f05f52cfd3a3806e356b32be47909061ff249/packages/coding-agent/src/session/agent-session.ts#L5728)). `#persistMessageEnd` ([agent-session.ts:6030](https://github.com/can1357/oh-my-pi/blob/022f05f52cfd3a3806e356b32be47909061ff249/packages/coding-agent/src/session/agent-session.ts#L6030)) sends finished messages through `SessionManager.appendMessage` ([session-manager.ts:4798](https://github.com/can1357/oh-my-pi/blob/022f05f52cfd3a3806e356b32be47909061ff249/packages/coding-agent/src/session/session-manager.ts#L4798)).

```mermaid
sequenceDiagram
    autonumber
    participant UI as Terminal / RPC / ACP
    participant Session as AgentSession
    participant Tools as SessionTools
    participant Agent as Agent
    participant AgentLoop as agentLoop
    participant AI as pi-ai streamSimple
    participant Tool as Tool execution
    participant Store as SessionManager JSONL

    UI->>Session: prompt(text)
    Session->>Tools: prepare system prompt and tool specs
    Tools-->>Session: committed head
    Session->>Agent: prompt(messages)
    Agent->>AgentLoop: agentLoop(context, config)
    loop each model turn
        AgentLoop->>AI: streamSimple(request)
        AI-->>AgentLoop: assistant text / thinking / tool calls
        alt tool calls present
            AgentLoop->>Tool: execute batch
            Tool->>Tool: start calls, enforce earlier-call effects
            Tool-->>AgentLoop: tool results in call order
            AgentLoop->>AI: next request with results
        else final answer
            AgentLoop-->>Agent: turn complete
        end
    end
    Agent-->>Session: message / tool events
    Session->>Store: append entries
    Session-->>UI: streamed messages and status
```

The loop is not a fixed “one model call then tools” loop: it repeats while the model returns tool calls or steering input remains, and it handles aborts, retries, compaction, background maintenance, and provider-specific normalization around those iterations. The prompt queue also has steering, follow-up, aside, and interrupt behaviors, which is why `AgentSession` and `Agent` contain several separate entry paths rather than one simple `while` loop.

## 4. Key mechanisms

### 4.1 Tool execution and ordering

`executeToolCalls` starts a batch concurrently and waits with `Promise.allSettled` ([agent-loop.ts:4310](https://github.com/can1357/oh-my-pi/blob/022f05f52cfd3a3806e356b32be47909061ff249/packages/agent/src/agent-loop.ts#L4310)), but a call whose effect depends on an earlier call in the same batch waits through `earlierSettled` and `resolveToolEffect` ([agent-loop.ts:3780](https://github.com/can1357/oh-my-pi/blob/022f05f52cfd3a3806e356b32be47909061ff249/packages/agent/src/agent-loop.ts#L3780), [agent-loop.ts:127](https://github.com/can1357/oh-my-pi/blob/022f05f52cfd3a3806e356b32be47909061ff249/packages/agent/src/agent-loop.ts#L127)). Tool results are emitted in call order even when independent calls finish out of order. This is a useful middle ground between fully serial tools and unsafe parallel execution: reads and unrelated work overlap, while dependent edits and commands preserve the model's stated order. Rill's tools are mostly single-action calls, so the immediate value is the rule, not the scheduler.

### 4.2 Model roles, effort, and authentication

`MODEL_ROLES` defines chat roles and model-kind roles ([model-roles.ts:56](https://github.com/can1357/oh-my-pi/blob/022f05f52cfd3a3806e356b32be47909061ff249/packages/coding-agent/src/config/model-roles.ts#L56)): `default`, `smol`, `slow`, `vision`, `plan`, `commit`, `tiny`, `memory`, `task`, `advisor`, `widget`, and kind-specific `image`, `web`, `speech`, `dictation`, `judge`. Roles can fall back through model aliases; for example the resolver explicitly gives `smol` and `slow` inheritance rules and describes `advisor` and `tiny` fallback behavior ([model-resolver.ts:1333](https://github.com/can1357/oh-my-pi/blob/022f05f52cfd3a3806e356b32be47909061ff249/packages/coding-agent/src/config/model-resolver.ts#L1333)). Effort is a separate axis (`minimal` through `max` and `persistent`), resolved per model and provider.

Authentication is a subsystem of `pi-ai`: `AuthStorage` ([auth-storage.ts:142](https://github.com/can1357/oh-my-pi/blob/022f05f52cfd3a3806e356b32be47909061ff249/packages/ai/src/auth-storage.ts#L142)), `CredentialPool` ([pool.ts:106](https://github.com/can1357/oh-my-pi/blob/022f05f52cfd3a3806e356b32be47909061ff249/packages/ai/src/auth/pool.ts#L106)), OAuth and API-key cascades, provider round-robin pools, credential blocks, and session affinity. The repo also documents an auth broker/gateway arrangement. This is substantially more than Rill needs now; the reusable lesson is to keep model roles and credential selection separate from the tool loop so a role can change without rebuilding the session.

### 4.3 Prompt assembly and project context

`buildSystemPrompt` ([system-prompt.ts:730](https://github.com/can1357/oh-my-pi/blob/022f05f52cfd3a3806e356b32be47909061ff249/packages/coding-agent/src/system-prompt.ts#L730)) combines static prompt templates, tool descriptions, skills or rules, and project context. Context files are loaded by `loadProjectContextFiles` ([system-prompt.ts:376](https://github.com/can1357/oh-my-pi/blob/022f05f52cfd3a3806e356b32be47909061ff249/packages/coding-agent/src/system-prompt.ts#L376)); system prompt files are loaded by `loadSystemPromptFiles` ([system-prompt.ts:416](https://github.com/can1357/oh-my-pi/blob/022f05f52cfd3a3806e356b32be47909061ff249/packages/coding-agent/src/system-prompt.ts#L416)). The source distinguishes `.omp` project files, standalone `AGENTS.md`/`CLAUDE.md` walking up to the repository root, rules that are always applied, and imports expanded with `@path`. `AGENTS_MD_LIMIT` is 200 entries ([workspace-tree.ts:20](https://github.com/can1357/oh-my-pi/blob/022f05f52cfd3a3806e356b32be47909061ff249/packages/coding-agent/src/workspace-tree.ts#L20)). The builder has a bounded preparation window (5 seconds in the observed code) and a workspace tree with depth and line limits. Project trust is a separate gate: an untrusted project hides its config, extensions, tools, and servers rather than merely warning the model.

The important design choice is that project context is assembled from capability providers with priority, and provider-specific home files are not blindly read. That is more permissive than Rill's trust model, which loads only trusted project instructions and Skills on every turn, but the separation between “discover”, “trust”, and “render into prompt” is worth copying.

`SessionTools` adds a prompt-cache-aware head. Each model has a committed head containing the base system prompt and pinned tool specs ([session-tools.ts:674](https://github.com/can1357/oh-my-pi/blob/022f05f52cfd3a3806e356b32be47909061ff249/packages/coding-agent/src/session/session-tools.ts#L674)). Changes to settings, tool rosters, MCP servers, skills, memory, or workspace roots are held as hidden notices until a fold is allowed or forced ([session-tools.ts:2149](https://github.com/can1357/oh-my-pi/blob/022f05f52cfd3a3806e356b32be47909061ff249/packages/coding-agent/src/session/session-tools.ts#L2149)); `#prepareBaseSystemPrompt` and `buildSystemPromptForAgentStart` rebuild it when a fold is permitted ([session-tools.ts:3383](https://github.com/can1357/oh-my-pi/blob/022f05f52cfd3a3806e356b32be47909061ff249/packages/coding-agent/src/session/session-tools.ts#L3383), [session-tools.ts:3415](https://github.com/can1357/oh-my-pi/blob/022f05f52cfd3a3806e356b32be47909061ff249/packages/coding-agent/src/session/session-tools.ts#L3415)). The head is persisted on the branch so a resumed transcript keeps the same bytes while its cache may still be warm. This is directly relevant to Rill' Phase 2 efficiency work, but it is also a complex invariant: a stable prefix must not accidentally freeze a permission or tool change.

### 4.4 Sessions, recovery, and compaction

Sessions are JSONL files under the agent directory, encoded by working directory. The current format has a 256-byte title slot, a `session` header with version 3, and tree entries linked by `id` and `parentId` ([session-entries.ts:28](https://github.com/can1357/oh-my-pi/blob/022f05f52cfd3a3806e356b32be47909061ff249/packages/coding-agent/src/session/session-entries.ts#L28), [session-entries.ts:595](https://github.com/can1357/oh-my-pi/blob/022f05f52cfd3a3806e356b32be47909061ff249/packages/coding-agent/src/session/session-entries.ts#L595)). `SessionManager` owns the file path and a single-writer claim ([session-manager.ts:1327](https://github.com/can1357/oh-my-pi/blob/022f05f52cfd3a3806e356b32be47909061ff249/packages/coding-agent/src/session/session-manager.ts#L1327), [session-manager.ts:1699](https://github.com/can1357/oh-my-pi/blob/022f05f52cfd3a3806e356b32be47909061ff249/packages/coding-agent/src/session/session-manager.ts#L1699)); appends extend the tree while branch navigation changes a leaf pointer. `buildSessionContext` and `buildBranchContext` reconstruct the message list, summaries, compaction boundaries, and model/thinking state ([session-context.ts:444](https://github.com/can1357/oh-my-pi/blob/022f05f52cfd3a3806e356b32be47909061ff249/packages/coding-agent/src/session/session-context.ts#L444), [session-context.ts:502](https://github.com/can1357/oh-my-pi/blob/022f05f52cfd3a3806e356b32be47909061ff249/packages/coding-agent/src/session/session-context.ts#L502)). The detailed format is documented in [docs/session.md](https://github.com/can1357/oh-my-pi/blob/022f05f52cfd3a3806e356b32be47909061ff249/docs/session.md).

Crash recovery is conservative. `createInterruptedToolResults` ([exit-diagnostics.ts:374](https://github.com/can1357/oh-my-pi/blob/022f05f52cfd3a3806e356b32be47909061ff249/packages/coding-agent/src/session/exit-diagnostics.ts#L374)) creates synthetic error results for tool calls whose process died before returning, with an explicit unknown outcome. `toolReplayStart` ([turn-recovery.ts:287](https://github.com/can1357/oh-my-pi/blob/022f05f52cfd3a3806e356b32be47909061ff249/packages/coding-agent/src/session/turn-recovery.ts#L287)) replays only a fully failed or aborted batch when the anchor stop reason is `toolUse` or `stop`; a partially successful batch is not replayed. This “do not repeat a possibly executed side effect” rule is one of the strongest ideas in the repository for Rill's own recovery design.

Compaction has several methods rather than one summarizer. The default order is `remote`, `handoff`, `snapcompact`, `spotlight`, `shake`, `smolscan`, `soft`, with idle order `spotlight`, `shake` ([registry.ts:126](https://github.com/can1357/oh-my-pi/blob/022f05f52cfd3a3806e356b32be47909061ff249/packages/coding-agent/src/session/compaction/registry.ts#L126)). Settings include a 16,384-token reserve, a percentage threshold, a token threshold, a kept-recent-token budget, mid-turn compaction, and remote compaction flags ([context-settings.ts:122](https://github.com/can1357/oh-my-pi/blob/022f05f52cfd3a3806e356b32be47909061ff249/packages/coding-agent/src/session/context-settings.ts#L122)). `effectiveReserveTokens`, `shouldCompact`, and `findCutPoint` decide the threshold and retained suffix ([compaction.ts:371](https://github.com/can1357/oh-my-pi/blob/022f05f52cfd3a3806e356b32be47909061ff249/packages/agent/src/compaction/compaction.ts#L371), [compaction.ts:401](https://github.com/can1357/oh-my-pi/blob/022f05f52cfd3a3806e356b32be47909061ff249/packages/agent/src/compaction/compaction.ts#L401), [compaction.ts:580](https://github.com/can1357/oh-my-pi/blob/022f05f52cfd3a3806e356b32be47909061ff249/packages/agent/src/compaction/compaction.ts#L580)); `prepareCompaction` builds the replacement ([compaction.ts:1599](https://github.com/can1357/oh-my-pi/blob/022f05f52cfd3a3806e356b32be47909061ff249/packages/agent/src/compaction/compaction.ts#L1599)). The `snapcompact` package renders history into image frames and stores them with data needed to read them back; `shake` elides recoverable tool results to external logs. Rill should not copy the whole menu, but the explicit thresholds, cut-point calculation, and “kept tail size” invariant are useful to test against Rill's single summarizer.

### 4.5 MCP

`MCPManager` ([manager.ts:409](https://github.com/can1357/oh-my-pi/blob/022f05f52cfd3a3806e356b32be47909061ff249/packages/coding-agent/src/mcp/manager.ts#L409)) owns connections, pending connects, tool name ordering, configs, resource subscriptions, and status. `connectServers` ([manager.ts:1100](https://github.com/can1357/oh-my-pi/blob/022f05f52cfd3a3806e356b32be47909061ff249/packages/coding-agent/src/mcp/manager.ts#L1100)) runs discovery and a startup window; `mountServer` ([manager.ts:1852](https://github.com/can1357/oh-my-pi/blob/022f05f52cfd3a3806e356b32be47909061ff249/packages/coding-agent/src/mcp/manager.ts#L1852)) and `reconnectServer` ([manager.ts:2141](https://github.com/can1357/oh-my-pi/blob/022f05f52cfd3a3806e356b32be47909061ff249/packages/coding-agent/src/mcp/manager.ts#L2141)) support live changes. The [runtime lifecycle document](https://github.com/can1357/oh-my-pi/blob/022f05f52cfd3a3806e356b32be47909061ff249/docs/mcp-runtime-lifecycle.md) explains that a session speaks to an MCP host rather than spawning servers itself, starts servers lazily, shares leases, stops idle processes, and uses a startup timeout around 250 ms with a longer headless wait. Tool names are scoped as `mcp__<server>_<tool>` and MCP tools are treated as write-tier for approval. This is a useful model for Rill's small local MCP client: keep process ownership outside the model turn, make startup non-blocking, and do not replay a call whose result is unknown.

### 4.6 Subagents and background work

`TaskTool` ([task/index.ts:770](https://github.com/can1357/oh-my-pi/blob/022f05f52cfd3a3806e356b32be47909061ff249/packages/coding-agent/src/task/index.ts#L770)) launches agents discovered from project `.omp/agents`, user agent directories, extensions, and bundled definitions. Agent frontmatter controls tools, model, thinking level, output shape, blocking behavior, structured output, skill loading, memory, and isolation. Task settings default to batching on, 32 concurrent tasks, four worker threads, recursion depth 1, idle TTL 420 seconds, at most 16 idle agents, and a 200-request soft budget ([task/settings.ts:315](https://github.com/can1357/oh-my-pi/blob/022f05f52cfd3a3806e356b32be47909061ff249/packages/coding-agent/src/task/settings.ts#L315), [task/settings.ts:449](https://github.com/can1357/oh-my-pi/blob/022f05f52cfd3a3806e356b32be47909061ff249/packages/coding-agent/src/task/settings.ts#L449)). Tasks can run in background jobs; `AsyncJobManager` keeps a bounded job list (default 15 running, five-minute retention). `WorkPool` ([workpool.ts:113](https://github.com/can1357/oh-my-pi/blob/022f05f52cfd3a3806e356b32be47909061ff249/packages/coding-agent/src/task/workpool.ts#L113)) keeps worker agents alive for reuse. The Agent Hub TUI exposes the roster, steering, revive, and kill actions; a parked agent can be revived from its transcript. This is directly relevant to Rill Phase 3, but the full model is too large to transplant. The reusable pieces are explicit task metadata, a visible roster, bounded concurrency, and a clear distinction between “parked” and “failed”.

### 4.7 Memory, skills, and learning

The memory backend defaults to `off` ([memory-backend/settings.ts:13](https://github.com/can1357/oh-my-pi/blob/022f05f52cfd3a3806e356b32be47909061ff249/packages/coding-agent/src/memory-backend/settings.ts#L13)). `resolveMemoryBackend` ([resolve.ts:9](https://github.com/can1357/oh-my-pi/blob/022f05f52cfd3a3806e356b32be47909061ff249/packages/coding-agent/src/memory-backend/resolve.ts#L9)) selects `local`, `hindsight`, `mnemopi`, or `sharpshooter`. The local mode consolidates changed sessions into memory files and a memory summary; Mnemopi is a local SQLite/FTS/vector memory package with its own CLI and MCP tools; Hindsight is a remote HTTP backend with an outbox; Sharpshooter extracts project decisions into decision files. Automatic memory jobs have leases, heartbeats, scan limits, and startup/idle scheduling. `AutoLearnController` ([controller.ts:49](https://github.com/can1357/oh-my-pi/blob/022f05f52cfd3a3806e356b32be47909061ff249/packages/coding-agent/src/autolearn/controller.ts#L49)) gates `learn` and `manage_skill`; managed skills live outside authored skills and cannot override them. Skills are loaded from directories by `loadSkills` ([skills.ts:373](https://github.com/can1357/oh-my-pi/blob/022f05f52cfd3a3806e356b32be47909061ff249/packages/coding-agent/src/extensibility/skills.ts#L373)) and exposed through the skill protocol. Rill's current task model deliberately keeps personal memory out of the harness; these subsystems are therefore reference material for later phases, not Phase 1 dependencies.

### 4.8 Extensions, hooks, and legacy Pi compatibility

The extension API is large: `ExtensionAPI` ([types.ts:2222](https://github.com/can1357/oh-my-pi/blob/022f05f52cfd3a3806e356b32be47909061ff249/packages/coding-agent/src/extensibility/extensions/types.ts#L2222)) registers event handlers, tools, commands, shortcuts, flags, prompts, rendering, session/message injection, and providers. Tools are wrapped so `tool_call`, `tool_result`, and approval interception apply uniformly, including Bash command dispatch. Extensions import concurrently and then run their factories sequentially. The compatibility layer rewrites old Pi extension imports to bundled host copies, which is why third-party Pi extensions can often load without the old npm package being installed. This is a helpful compatibility pattern, but for Rill it would be dangerous to load arbitrary old extensions without Rill's own permission boundary.

### 4.9 Approval, trust, and security boundary

Approval defaults to `yolo`, with `always-ask`, `always-ask-cached`, `write`, and `yolo` modes ([approval.ts:57](https://github.com/can1357/oh-my-pi/blob/022f05f52cfd3a3806e356b32be47909061ff249/packages/coding-agent/src/tools/approval.ts#L57), [approval.ts:123](https://github.com/can1357/oh-my-pi/blob/022f05f52cfd3a3806e356b32be47909061ff249/packages/coding-agent/src/tools/approval.ts#L123)); tools have read/write/exec tiers and policy rules, and restricted folders can force a prompt even in `yolo`. The [approval document](https://github.com/can1357/oh-my-pi/blob/022f05f52cfd3a3806e356b32be47909061ff249/docs/approval-mode.md) states the key limit plainly: approval decides when the user is asked, but it does not sandbox Bash, eval, or other broad tools. Task isolation uses filesystem snapshots or worktrees and is not security containment. Project trust similarly only hides project config in untrusted mode. This is the largest policy difference from Rill: Rill confines workspace operations with open directory handles, verifies writes, and runs Bash under Bubblewrap; oh-my-pi is an expansive local tool with optional prompts, not a sandboxed execution host. Any idea borrowed from it must be re-expressed inside Rill's existing boundary.

### 4.10 Interfaces and native layer

The TUI is a substantial renderer over `pi-tui`, with transcript, dock, overlay, alternate-screen, and rich tool views; the interactive mode is thousands of lines. The SDK exposes `createAgentSession` and subpath discovery exports. RPC mode uses a custom NDJSON protocol with versioned frames, chunking, and settlement events; ACP mode maps the session to JSON-RPC and permission requests. The Rust native layer accelerates search, glob, AST, diff/edit, PTY, shell, VCS, speech, media, and desktop control through a platform-tagged N-API addon. None of this is needed to understand the core loop, and shipping it would impose a much larger build and platform surface on Rill.

## 5. Architecture diagram

The diagram shows the module ownership visible at this commit, not a deployment recommendation.

```mermaid
flowchart TB
    subgraph Surfaces["Entry surfaces"]
        TUI["Interactive TUI<br/>modes/interactive-mode.ts"]
        SDK["Node SDK<br/>sdk.ts createAgentSession"]
        RPC["RPC mode<br/>NDJSON"]
        ACP["ACP mode<br/>modes/acp"]
        PRINT["Print mode"]
    end

    subgraph SessionLayer["Session layer"]
        AS["AgentSession<br/>session/agent-session.ts"]
        ST["SessionTools<br/>session/session-tools.ts"]
        SM["SessionManager<br/>JSONL tree + single writer"]
        CTX["Session context<br/>buildSessionContext"]
    end

    subgraph Core["Agent core"]
        AG["Agent<br/>agent.ts"]
        LOOP["agentLoop / runLoopBody<br/>agent-loop.ts"]
        COMP["Compaction<br/>agent/compaction"]
        PROMPT["System prompt<br/>system-prompt.ts"]
    end

    subgraph Cap["Capabilities"]
        AI["pi-ai<br/>streamSimple + provider adapters"]
        AUTH["AuthStorage / CredentialPool"]
        TOOLS["Tool registry + builtin tools"]
        TASK["TaskTool + WorkPool + AsyncJobManager"]
        MCP["MCPManager + MCP host"]
        EXT["Extensions + hooks + legacy Pi shim"]
        MEM["Memory backends + autolearn"]
        SKILLS["Skills loader"]
    end

    subgraph Native["Native layer"]
        NAT["pi-natives N-API addon"]
        RUST["Rust crates<br/>omp-shell, omp-builtins, omp-edit,<br/>omp-ast, omp-vcs, omp-xfs, ..."]
    end

    TUI --> AS
    SDK --> AS
    RPC --> AS
    ACP --> AS
    PRINT --> AS
    AS --> ST
    AS --> AG
    AS --> SM
    AS --> CTX
    ST --> PROMPT
    AG --> LOOP
    LOOP --> AI
    AI --> AUTH
    LOOP --> TOOLS
    LOOP --> COMP
    TOOLS --> NAT
    TASK --> NAT
    EXT --> TOOLS
    EXT --> MCP
    AS --> TASK
    AS --> MCP
    AS --> EXT
    AS --> MEM
    AS --> SKILLS
    NAT --> RUST
    SM --> CTX
```

The dependency direction matters: the session owns product policy and persistence; the agent loop owns turn sequencing; `pi-ai` owns transport; native crates sit behind tools and utilities. The same agent layer is used by the SDK, so a smaller host can study or reuse that boundary without taking the entire terminal application.

## 6. Packages and APIs that could be reused

All first-party packages are MIT-licensed, but “published npm package” is not the same as “usable in Rill”. Every package checked declares `engines.bun >= 1.4.4` and exposes TypeScript source or native bindings as its entry point; the coding-agent binary and several tools load the Rust addon.

| Package | Public entry point | Reuse assessment |
|---|---|---|
| `@oh-my-pi/pi-ai` | `streamSimple`, `completeSimple`, model and provider types ([stream.ts:894](https://github.com/can1357/oh-my-pi/blob/022f05f52cfd3a3806e356b32be47909061ff249/packages/ai/src/stream.ts#L894)) | Useful to read for provider normalization and auth pool design; not a drop-in replacement for Rill's Pi AI dependency. |
| `@oh-my-pi/pi-agent-core` | `Agent`, `agentLoop`, compaction types | The loop and event vocabulary are clear and reusable as a design model; the package expects Bun and has product-specific hooks. |
| `@oh-my-pi/pi-catalog` | model catalog and compat rules | The bundled catalog is large; no reason to replace Rill's catalog without a concrete provider need. |
| `@oh-my-pi/pi-coding-agent` | `createAgentSession`, CLI, tools, sessions, MCP, tasks | The richest source of mechanisms, but the package owns a whole product and carries the native/runtime assumptions. |
| `@oh-my-pi/pi-tui` | terminal components and renderer | Rill already uses Pi TUI public components; switching would be churn. |
| `@oh-my-pi/pi-natives` | native addon loader | Platform-specific N-API machinery; not suitable for Rill's Node-only baseline. |
| `@oh-my-pi/pi-mnemopi` | local SQLite memory engine, CLI, MCP tools | A candidate reference for a later memory backend, not a current dependency. |
| `@oh-my-pi/snapcompact` | image-frame compaction | Experimental reference only; it adds vision-model dependence and storage complexity. |

If Rill wants a specific helper, the first question should be whether the same behavior can be implemented as a small Rill module rather than adding a package that drags in Bun, a Rust addon, or a product-level session controller.

## 7. Relevance to Rill

### Phase 1: independent harness

Rill's Phase 1 is already complete. The relevant lesson is validation, not adoption: oh-my-pi's `SessionManager` single-writer claim, tree reconstruction, interrupted-tool handling, and “unknown outcome” synthetic results confirm that Rill's saved-session and recovery checks are aimed at real failure modes. Do not add its extensions, memory, subagents, or native layer to Phase 1.

### Phase 2: interactive assistant and efficiency

The Phase 2 step 5 topic is harness efficiency. Three oh-my-pi mechanisms are worth evaluating against Rill's own measurements:

1. **Stable prompt/tool head with deferred folds.** `SessionTools` keeps the system prompt and tool specs byte-stable and folds changes only when the cache is cold or forced. Rill can test a smaller version, but must re-check that tool grants and project instructions are never frozen past a permission change.
2. **Explicit compaction thresholds and kept-tail budget.** `shouldCompact`, `findCutPoint`, and `prepareCompaction` make the before/after token budget and retained tail visible. Rill's one-summary policy can adopt the arithmetic and tests without adopting the remote/snapcompact methods.
3. **Recovery rules for interrupted tool batches.** The “never replay a possibly successful batch” rule is a concrete correctness property Rill can test across restarts.

MCP lifecycle is also a useful comparison for Rill's local client: shared process ownership, lazy start, startup window, and no replay after an unknown result.

### Phase 3: tasks and coordination

`TaskTool`, `WorkPool`, `AsyncJobManager`, the Agent Hub roster, and parked/revived agents are the closest thing in this repository to a task system. The parts worth carrying into Rill are explicit task definitions and frontmatter, bounded concurrency, visible status, idle-vs-failed distinction, and transcript-based revival. The parts to avoid are a 32-task default, broad worktree isolation layers, and an interactive hub that assumes a particular TUI.

## 8. Parts that do not fit Rill

- **Runtime and build shape.** Packages require Bun `>=1.4.4`, and the coding agent depends on a large platform-specific Rust N-API addon. Rill runs Node and keeps its runtime small; direct adoption would change the stack.
- **Security model.** Approval defaults to `yolo`, Bash and eval are not sandboxed, and task isolation is for convenience rather than containment. Rill's launch-time grants, workspace confinement, write verification, and Bubblewrap execution are the opposite trade-off.
- **Product scope.** Desktop control, browser relay, speech, media, a large TUI, a 95-provider catalog, many compaction strategies, and an extension marketplace are far beyond Rill's current phase.
- **Transcript and cache complexity.** The committed-head fold, multi-method compaction, and tree sessions solve problems at oh-my-pi's scale; copying them without the same test base would make Rill harder to reason about.
- **Legacy extension execution.** The compatibility shim is impressive, but loading old extensions with broad host access does not fit Rill's permission model.
- **Documentation drift.** The README's provider, tool, and Rust-line claims do not match the source counts at this commit; future notes should treat source or generated data as authoritative.

## 9. Official links, source map, and research limits

### Official and fixed-commit links

- Repository: [can1357/oh-my-pi](https://github.com/can1357/oh-my-pi)
- Fixed commit: [022f05f52cfd3a3806e356b32be47909061ff249](https://github.com/can1357/oh-my-pi/tree/022f05f52cfd3a3806e356b32be47909061ff249)
- Upstream Pi: [badlogic/pi-mono](https://github.com/badlogic/pi-mono)
- Product site: [omp.sh](https://omp.sh/)
- License: [MIT](https://github.com/can1357/oh-my-pi/blob/022f05f52cfd3a3806e356b32be47909061ff249/LICENSE)

| Topic | Source at the fixed commit |
|---|---|
| Agent loop | [packages/agent/src/agent-loop.ts](https://github.com/can1357/oh-my-pi/blob/022f05f52cfd3a3806e356b32be47909061ff249/packages/agent/src/agent-loop.ts) |
| Agent class | [packages/agent/src/agent.ts](https://github.com/can1357/oh-my-pi/blob/022f05f52cfd3a3806e356b32be47909061ff249/packages/agent/src/agent.ts) |
| Session controller | [packages/coding-agent/src/session/agent-session.ts](https://github.com/can1357/oh-my-pi/blob/022f05f52cfd3a3806e356b32be47909061ff249/packages/coding-agent/src/session/agent-session.ts) |
| Session manager | [packages/coding-agent/src/session/session-manager.ts](https://github.com/can1357/oh-my-pi/blob/022f05f52cfd3a3806e356b32be47909061ff249/packages/coding-agent/src/session/session-manager.ts) |
| Session format | [docs/session.md](https://github.com/can1357/oh-my-pi/blob/022f05f52cfd3a3806e356b32be47909061ff249/docs/session.md) |
| System prompt | [packages/coding-agent/src/system-prompt.ts](https://github.com/can1357/oh-my-pi/blob/022f05f52cfd3a3806e356b32be47909061ff249/packages/coding-agent/src/system-prompt.ts) |
| Prompt-cache head | [packages/coding-agent/src/session/session-tools.ts](https://github.com/can1357/oh-my-pi/blob/022f05f52cfd3a3806e356b32be47909061ff249/packages/coding-agent/src/session/session-tools.ts) |
| Compaction engine | [packages/agent/src/compaction/compaction.ts](https://github.com/can1357/oh-my-pi/blob/022f05f52cfd3a3806e356b32be47909061ff249/packages/agent/src/compaction/compaction.ts) |
| Compaction methods | [packages/coding-agent/src/session/compaction/registry.ts](https://github.com/can1357/oh-my-pi/blob/022f05f52cfd3a3806e356b32be47909061ff249/packages/coding-agent/src/session/compaction/registry.ts) |
| Recovery | [packages/coding-agent/src/session/exit-diagnostics.ts](https://github.com/can1357/oh-my-pi/blob/022f05f52cfd3a3806e356b32be47909061ff249/packages/coding-agent/src/session/exit-diagnostics.ts), [turn-recovery.ts](https://github.com/can1357/oh-my-pi/blob/022f05f52cfd3a3806e356b32be47909061ff249/packages/coding-agent/src/session/turn-recovery.ts) |
| MCP | [packages/coding-agent/src/mcp/manager.ts](https://github.com/can1357/oh-my-pi/blob/022f05f52cfd3a3806e356b32be47909061ff249/packages/coding-agent/src/mcp/manager.ts), [docs/mcp-runtime-lifecycle.md](https://github.com/can1357/oh-my-pi/blob/022f05f52cfd3a3806e356b32be47909061ff249/docs/mcp-runtime-lifecycle.md) |
| Tasks | [packages/coding-agent/src/task/settings.ts](https://github.com/can1357/oh-my-pi/blob/022f05f52cfd3a3806e356b32be47909061ff249/packages/coding-agent/src/task/settings.ts), [task/index.ts](https://github.com/can1357/oh-my-pi/blob/022f05f52cfd3a3806e356b32be47909061ff249/packages/coding-agent/src/task/index.ts) |
| Memory | [packages/coding-agent/src/memory-backend/resolve.ts](https://github.com/can1357/oh-my-pi/blob/022f05f52cfd3a3806e356b32be47909061ff249/packages/coding-agent/src/memory-backend/resolve.ts), [settings.ts](https://github.com/can1357/oh-my-pi/blob/022f05f52cfd3a3806e356b32be47909061ff249/packages/coding-agent/src/memory-backend/settings.ts) |
| Extensions | [packages/coding-agent/src/extensibility/extensions/types.ts](https://github.com/can1357/oh-my-pi/blob/022f05f52cfd3a3806e356b32be47909061ff249/packages/coding-agent/src/extensibility/extensions/types.ts) |
| Legacy Pi compatibility | [legacy-pi-compat.ts](https://github.com/can1357/oh-my-pi/blob/022f05f52cfd3a3806e356b32be47909061ff249/packages/coding-agent/src/extensibility/plugins/legacy-pi-compat.ts) |
| Approval | [packages/coding-agent/src/tools/approval.ts](https://github.com/can1357/oh-my-pi/blob/022f05f52cfd3a3806e356b32be47909061ff249/packages/coding-agent/src/tools/approval.ts), [docs/approval-mode.md](https://github.com/can1357/oh-my-pi/blob/022f05f52cfd3a3806e356b32be47909061ff249/docs/approval-mode.md) |
| SDK | [packages/coding-agent/src/sdk.ts](https://github.com/can1357/oh-my-pi/blob/022f05f52cfd3a3806e356b32be47909061ff249/packages/coding-agent/src/sdk.ts) |
| Native crates | [Cargo.toml](https://github.com/can1357/oh-my-pi/blob/022f05f52cfd3a3806e356b32be47909061ff249/Cargo.toml), [docs/native-crates.md](https://github.com/can1357/oh-my-pi/blob/022f05f52cfd3a3806e356b32be47909061ff249/docs/native-crates.md) |
| Provider API | [packages/ai/src/stream.ts](https://github.com/can1357/oh-my-pi/blob/022f05f52cfd3a3806e356b32be47909061ff249/packages/ai/src/stream.ts), [packages/ai/src/api-registry.ts](https://github.com/can1357/oh-my-pi/blob/022f05f52cfd3a3806e356b32be47909061ff249/packages/ai/src/api-registry.ts) |
| Built-in tool names | [packages/coding-agent/src/tools/builtin-names.ts](https://github.com/can1357/oh-my-pi/blob/022f05f52cfd3a3806e356b32be47909061ff249/packages/coding-agent/src/tools/builtin-names.ts) |

### Research limits and unconfirmed claims

- This was a static reading only. No `bun test`, build, native compile, CLI run, provider request, or MCP server start was performed. The reported 3,700-plus test files and CI scripts were observed as repository content, not executed.
- The README's “60+ providers”, “31 built-in tools”, “six crates”, and “~80k lines of Rust” are not confirmed by the source counts at this commit. The catalog JSON contains 95 provider entries, but no provider availability test was run.
- The source suggests several dynamic behaviors that were not exercised: atomically fenced session rewrites, cross-process session claims, parking and reviving subagents, prompt-cache folding on cold cache, MCP crash guards, and snapcompact image reconstruction. They are described from code and docs, not reproduced.
- Rill-specific assessments are inferences from [docs/architecture.md](../../architecture.md) and [docs/phase.md](../../phase.md), not measured performance results. No Rill code, session, or test was changed by this reading.
