# Pi ecosystem survey

This page compares the Pi projects read for this survey. Each project note records its own commit, date, license, source map, and limits. This comparison was written on 2026-12-28 from those static readings. No project in the survey was installed or run for Rill, and Rill's production code, dependencies, roadmap, and `rill-docs` were not changed.

The survey covers the [Pi packages](../earendil-works/README.md), [Pi Durable](../pi-durable/README.md), [oh-my-pi](../oh-my-pi/README.md), [MiniMax Code](../minimax-code/README.md) and its [technical report](../minimax-code/technical-report.md), [harness-pi](../harness-pi/README.md), [Batty](../batty/README.md), [Prime Agent](../prime-agent/README.md), [GSD Pi](../gsd-pi/README.md), [Pi-Harness](../pi-harness/README.md), [pi-agent-harness](../pi-agent-harness/README.md), [Letta Code](../letta-code/README.md), [OpenClaw](../openclaw/README.md), [Orca](../orca/current-reading.md), [PI-Desktop](../pi-desktop/README.md), [EasyMint](../easymint/README.md), and [code-offline](../code-offline/README.md). The earlier [Hermes Agent](../hermes-agent/README.md) and [Alma](../alma/README.md) notes were extended with later readings rather than rewritten.

The Rill stages and recommendations in this survey refer to the terminal-based roadmap at the time of the reading. For the current product host and implementation order, see [Pi Roam](../pi-roam/README.md) and the [roadmap](../../phase.md).

## 1. Classification and dependency graph

The projects fall into six relationship shapes. A package import is not the same as a fork, and an external process is not the same as an in-process library.

| Shape | Projects | Relationship to Pi |
|---|---|---|
| Pi upstream | [Pi](../pi/README.md), [Pi Durable](../pi-durable/README.md) | The `@earendil-works/*` packages live in the Pi monorepo. Pi Durable is a separate durable harness that uses `pi-ai` and Chord, not `pi-agent-core` or `pi-coding-agent`. |
| In-process library consumers | [Rill](../../architecture.md#implementation-boundaries), [Batty](../batty/README.md), [PI-Desktop](../pi-desktop/README.md), [EasyMint](../easymint/README.md), [harness-pi](../harness-pi/README.md), [Letta Code](../letta-code/README.md) | They import published Pi packages in their own process. Rill and Batty use `pi-durable`; PI-Desktop, EasyMint, harness-pi, and Letta Code take narrower subsets. |
| Forks or vendored copies | [oh-my-pi](../oh-my-pi/README.md), [MiniMax Code](../minimax-code/README.md), [GSD Pi](../gsd-pi/README.md), [Prime Agent](../prime-agent/README.md) | They copy or fork Pi source. oh-my-pi forked through Pi `v0.31.1`; MiniMax vendors `v0.79.1`; GSD vendors `v1.10.0`. Prime Agent forked Pi in 2026 and then rewrote in Rust, so its current tree has no Pi runtime dependency. |
| External-process wrappers and control planes | [Pi-Harness](../pi-harness/README.md), [pi-agent-harness](../pi-agent-harness/README.md), [Orca](../orca/current-reading.md), [OpenClaw](../openclaw/README.md) | They run native Pi or another agent as a child process, or wrap its interface. Pi-Harness uses Pi RPC by default and has an SDK path; Orca uses Pi RPC and managed extensions; pi-agent-harness bundles an old copied example extension; OpenClaw internalized the former Pi runtime and keeps only `pi-tui` as a Pi dependency. |
| Deployment example | [code-offline](../code-offline/README.md) | Packages an old `@mariozechner/pi-coding-agent` CLI with llama.cpp; it is not a harness or client. |
| Adjacent assistants and coordinators | [Hermes Agent](../hermes-agent/README.md), [Alma](../alma/README.md), Orca, Pi-Harness | They are useful references for memory, scheduling, delegation, and coordination. Alma recognizes Pi and OMP as external agents; Hermes and Orca are not Pi library consumers. |

```mermaid
flowchart LR
    subgraph Upstream["Pi upstream (MIT)"]
        PI["@earendil-works/pi-*<br/>ai, agent-core, coding-agent,<br/>tui, mcp, schema"]
        DUR["@earendil-works/pi-durable<br/>with Chord"]
    end

    subgraph InProc["In-process library consumers"]
        RILL["Rill"]
        BATTY["Batty"]
        PID["PI-Desktop"]
        EASY["EasyMint"]
        HPI["harness-pi"]
        LETTA["Letta Code"]
    end

    subgraph Forks["Forks or vendored copies"]
        OMP["oh-my-pi<br/>@oh-my-pi/* and Rust"]
        MM["MiniMax Code<br/>vendored v0.79.1"]
        GSD["GSD Pi<br/>@gsd/pi-* v1.10.0"]
        PRIME["Prime Agent<br/>Rust rewrite, no Pi dependency"]
    end

    subgraph External["External-process wrappers and control planes"]
        PH["Pi-Harness<br/>Pi RPC, extension, SDK option"]
        PAH["pi-agent-harness<br/>Pi package and old example"]
        ORCA["Orca<br/>Pi RPC adapter"]
        OC["OpenClaw<br/>internalized runtime"]
    end

    subgraph Deploy["Deployment example"]
        CO["code-offline<br/>old Pi CLI"]
    end

    PI --> RILL
    PI --> BATTY
    PI --> PID
    PI --> EASY
    PI --> HPI
    PI --> LETTA
    PI --> PH
    PI --> PAH
    PI -.->|"RPC CLI"| ORCA
    DUR --> BATTY
    PI -.->|"forked through v0.31.1"| OMP
    PI -.->|"vendored v0.79.1"| MM
    PI -.->|"vendored v1.10.0"| GSD
    PI -.->|"historical fork"| PRIME
    PI -.->|"pi-tui only"| OC
    PI -.->|"old package"| CO
```


The diagram is a dependency map, not a ranking. Some edges hide a large difference in ownership: Batty gives Pi Durable the conversation, task, and storage lifecycle; PI-Desktop and EasyMint keep Pi inside a larger desktop application; harness-pi uses only `pi-ai` and writes its own loop; Letta Code uses `pi-ai` only as the local provider adapter behind its own agent backend.

## 2. Harness feature comparison

The table summarizes the mechanisms that matter for Rill's current and next phases. Each cell links to the source-backed note for details.

| Project | Agent loop | Sessions and state | Context and compaction | Tools, MCP, and Skills | Tasks, workers, and coordination | Memory |
|---|---|---|---|---|---|---|
| [Rill](../../architecture.md#implementation-boundaries) | Native Pi Durable generation and tool tasks | One shared SQLite database with independent conversations | Durable compaction with Rill's request-budget and privacy checks | Restricted Pi coding tools, one authorized stdio MCP server, and trusted project resources | Durable foreground tasks, independent worker conversations, and passive result receipts | Planned |
| [Pi](../pi/README.md) | `pi-agent-core` loop and CLI session tree | JSONL tree; active branch; session manager | Compaction and token estimation in Pi packages | Coding tools, extensions, native MCP, Skills, TUI | Durable runtime is a separate package; CLI is single-agent | No personal memory store |
| [Pi Durable](../pi-durable/README.md) | Its own `pi.generation` task loop over `pi-ai`; no `pi-agent-core` | SQLite or JSONL storage; conversations, entries, tasks, documents | Built-in `pi.compaction` task; positional system entries; prompt sections | `pi.tool` tasks, `ExecutionEnv`, code mode, tool search; extension registry | Durable tasks, scheduler, ownership, children, signals, sleeps, `requestId` admission | No personal memory; documents can store application state |
| [oh-my-pi](../oh-my-pi/README.md) | Forked `Agent` and `agentLoop` with a session controller | Session tree and single-writer JSONL storage; recovery | Multi-method compaction; prompt-cache head folding | About 30 named tools plus hidden ones; MCP lifecycle; Skills; subagents | Subagents and background jobs; no cross-process durable queue | Memory backends, skills, and learning added around the fork |
| [MiniMax Code](../minimax-code/README.md) | Vendored Pi turn path plus local runtime and agent host | SQLite sessions and `bunny.sqlite` coordination store | Segment compaction; prefix and Skill catalog windows; `0.6` soft line | Tool decisions, PTC via `run_code`, Tool Search, MCP pooling, Skill registry | Bunny worklines, assignment queue, report batching, 20-task slots, recovery | Working-state ledger and context engines; personal memory is separate |
| [harness-pi](../harness-pi/README.md) | Own `AgentSession` loop on `pi-ai`, with four hook forms | Append-only `SessionStore`; JSONL and Postgres adapters; high-water mark | View-only compaction, budget-driven summary, durable boundary | Seven own tools; permission gate; in-memory Skill catalog; no MCP in this checkout | In-process `WorkPool`, `LeaseQueue`, subagent controllers; no scheduler or durable tasks | None; Lark bot has one append-only Markdown file |
| [Batty](../batty/README.md) | Pi Durable generation tasks; one permanent main conversation | SQLite `runtime.sqlite`; durable documents, tasks, worker conversations | OptChat summary tree, 600 KB native tail, pinned recall packets, FTS5 | Pi tool definitions bridged; MCP only through codemode; Skills are prompt material | `batty.delivery`, await groups, cron, steer/queue/stop, receipts, remote nodes | OptChat memory tree; no structured fact memory or tombstones |
| [Prime Agent](../prime-agent/README.md) | Rust `pa-agent` loop over a persistent Python kernel | Daemon workers, session registry, leases, journals, queue snapshots | RLM programmatic compaction; context budgets; digest | Main tool is `python_repl`; Python helpers call bash, files, subagents, MCP | Goals, heartbeats, schedules, inbox, subagents, factories, continual harness updates | Continual Harness stores prompts, memories, skills, and subagent specs as state |
| [GSD Pi](../gsd-pi/README.md) | Vendored Pi `AgentSession`; each auto-mode unit gets a fresh session | Project SQLite `.gsd/gsd.db` is authoritative; Markdown exported | Per-unit context manifest with 15/40/10 budget; compaction | GSD tools, Bash evidence, MCP parity through one handler; unit Skill scope | Milestones, slices, tasks, attempts, leases, worktrees, recovery actions | Project memory in SQLite; automatic capture with no user-confirmed Markdown authority |
| [Letta Code](../letta-code/README.md) | Own backend; API server loop or experimental local loop; `requires_approval` is a continuation | Local JSONL schema v2 or server state; listener turn lease | Compaction modes; explicit context pressure and overflow paths | Own tools and approval loop; MCP clients; Skills; subagents | Schedules with occurrence leases; subagents; in-memory task list; listener recovery | Memory blocks and git-backed Memory Filesystem; prompt compiled from committed memory |
| [OpenClaw](../openclaw/README.md) | Internalized Pi-derived `Agent` and loop plus plugin, CLI, and ACP runtimes | Per-agent SQLite and Gateway state; session controller with writer claims | Structured checkpoint compaction; cache-stable Tool Search directory | Large tool surface; MCP client and server; Tool Search; Code Mode; Skill Workshop | Gateway cron, subagents, goals, standing intents, workboard; run receipts | Markdown `MEMORY.md`/`USER.md`/daily notes plus SQLite provenance and tombstones |
| [Pi-Harness](../pi-harness/README.md) | Native Pi loop over RPC or SDK; no second loop | Pi JSONL sessions stay authoritative; app run and trace stores | Relies on Pi compaction plus a bounded helper | Pi tools, MCP, Skills, extensions; policy intercepts calls | Run history, replay, orchestrator DAG, teams, review gates, checkpoints; restart pauses and resets pending | None |
| [pi-agent-harness](../pi-agent-harness/README.md) | Parent Pi loop; child `pi` processes for subagents | No child sessions (`--no-session`); tool result only | Parent Pi context only | Bundled old copy of Pi subagent example; prompt-only team patterns | Single, parallel, or chain child runs; no task store | Prompt-only handoff and manifest conventions |
| [Orca](../orca/current-reading.md) | External agent owns the loop; Pi runs over RPC | SQLite `orchestration.db`; task, dispatch, message, gate, and receipt records | Pi owns context; Orca can offer a background compaction helper | Managed Pi extensions expose status, subagents, background work | Task / Dispatch / Worker split; `start_unknown`, `stop_unknown`, `release_unknown`; mailboxes; federation | Bot memory and background memory maintenance; no general memory store |
| [PI-Desktop](../pi-desktop/README.md) | `pi-agent-core` `Agent` and `streamSimple` in a Node sidecar | Rust `host-core` owns SQLite schema v46, sessions, plans, goals | Pi agent runtime and PI-Desktop session state machine | Host-managed tools and approval modes; plugins; Pi codemode for PTC | Persistent plans and goals; sidecar crash aborts without replay | Not studied as a personal memory store |
| [EasyMint](../easymint/README.md) | Pi coding-agent SDK in the Electron main process | Pi sessions plus app storage; MiBo host has its own data directory | Pi sessions and app context services | Pi tools wrapped by permissions and an OS sandbox; MCP and Skills | MiBo host with schedules, channels, device grants, and session transfer | Markdown memory in EasyMint and project memory |
| [Hermes Agent](../hermes-agent/README.md) | One synchronous loop with host threads | SQLite `state.db` with session leases and durable admissions | Three-tier prompt, prompt caching, structured compaction with guards | Registry, deferred Tool Search, MCP, plugins, Skills, sandbox backends | Delegation, cron receipts, background review, subagent recovery | `MEMORY.md`/`USER.md`, external providers, session search |
| [Alma](../alma/README.md) | Own harness plus delegation to external agents | SQLite threads and state files; dual TypeScript and Go implementations | Prompt-cache-stable history and compaction; goal and recovery paths | Skills, MCP, browser, many channels and tools | Cron, heartbeat, loop, goal, background runs, Lead, herdr watches | SQLite vector memory with anchors, nightly consolidation, archive, and daily notes |

## 3. Self-developed code and third-party responsibilities

| Project | Reuses | Develops or owns | Vendor or patch burden |
|---|---|---|---|
| Rill | Pi Durable, Pi AI, coding-agent tools and components, MCP, Schema, TUI | Local runtime process, workspace grants, prompt, Skill trust, result verification and terminal clients | Uses public npm exports; no Pi patches |
| Pi Durable | Pi AI, Chord, `pi-codemode`, Schema, telemetry, images | Durable conversation, task scheduler, generation/tool/compaction tasks, documents, signals, storage adapters | Experimental package with its own release cadence |
| Batty | Pi Durable, Pi AI, Chord, Pi coding-agent tool/model/Skill factories, Pi codemode | Orchestration tasks, worker delivery, cron, receipts, OptChat memory, browser/sites, RPC and web client | Pins Pi versions and keeps patches for Pi Durable |
| harness-pi | `pi-ai` only; `pi-tui` in its coding app | Loop, hooks, tools, compaction plugins, session stores, adapters, orchestration controllers | Own loop; npm package `0.5.0` predates checkout; frozen donor decision on `dev` |
| oh-my-pi | No runtime Pi package; forked code is now self-owned | Forked loop and provider code, session controller, tools, MCP, subagents, memory, Rust native layer | Large fork and custom Rust/Bun runtime |
| MiniMax Code | Vendored Pi `v0.79.1`, Apache-2.0 `sandbox-runtime` | TUI fork, local runtime, tool decisions, PTC, context manager, Bunny, plugins | Patch ledger and host-specific seams |
| GSD Pi | Vendored Pi `v1.10.0` renamed `@gsd/pi-*`; some external SDKs | SQLite workflow, auto mode, unit prompts, worktrees, verification evidence, RPC/Web surfaces | 8 vendored packages, patch allowlist and overlay files |
| Prime Agent | No Pi package; local Python runtime and Rust crates | Rust loop, daemon, worker leases, Python kernel/RLM, Continual Harness, inbox, goals | Full rewrite from its early Pi fork |
| Letta Code | `pi-ai` only for provider support; Letta client/server | Agent loop/backends, prompt compiler, Memory Filesystem, tools, permissions, subagents, schedules | Cloud protocol and experimental local backend |
| OpenClaw | `pi-tui` only from Pi; own internalized agent-core/LLM packages | Gateway, channels, sessions, memory, Skills, cron, tools, policies, plugins | Internalized former Pi runtime |
| Pi-Harness | Pi packages and Pi CLI RPC; Electron, Vue, and UI libraries | Run history, trace, replay, policy, checkpoints, orchestrator, plugins | AGPL-3.0-only plus extra README restrictions |
| pi-agent-harness | Pi package API; copied old Pi subagent example | Korean prompt meta-skill, examples, documentation | Stale copy of Pi example; no tests or CI |
| Orca | External agent CLIs; no Pi runtime package | coordination database, task/dispatch records, mailboxes, gates, recovery proofs, clients | Many per-agent adapters; desktop/server stack |
| PI-Desktop | Pi agent-core, AI, codemode, coding-agent, MCP | Rust host-core, Electron main, sidecar protocol, plugins, state machine | Patches pinned Pi packages; LGPL-3.0 |
| EasyMint | Pi coding-agent SDK, AI, agent-core, MCP, codemode | Electron main services, permissions, sandbox, memory, schedules, MiBo host | Postinstall patches to Pi, MCP, and sandbox packages |
| Hermes Agent | Mostly own Python code; external providers are plugins | Loop, tools, prompt, compression, memory, Skills, cron, gateway | No Pi dependency; large surface |
| Alma | Mostly own TypeScript and Go; external agents via ACP | Memory, Skills, scheduling, personal agent, delegation, clients | No Pi dependency; dual implementation |

## 4. Module implementation differences

### Session and persistence

- **JSONL trees or logs.** Pi, Rill, oh-my-pi, Letta Code's local backend, and Pi-Harness keep JSONL session files. Pi and oh-my-pi use a tree with an active branch; Letta Code uses a versioned append log and marks migration needs explicitly; harness-pi uses an append-only store with a high-water mark and torn-tail tolerance.
- **SQLite authority.** Pi Durable commits immutable entries, tasks, and documents in one transaction. Batty builds its orchestration documents on that store. GSD Pi makes a project SQLite database authoritative and renders Markdown projections. Letta Code uses git-backed Memory Filesystem files plus local state. OpenClaw splits per-agent SQLite from shared Gateway state and uses session writer claims. Orca stores coordination records, not the agent's transcript, in `orchestration.db`.
- **Host-owned state.** PI-Desktop puts durable state in Rust `host-core` SQLite schema v46, while its Node sidecar executes Pi. EasyMint keeps Pi sessions in Electron main app storage and gives MiBo its own host directory. Pi-Harness preserves Pi's JSONL files and adds app indexes around them.

### Context and compaction

- **Protected turn and budget checks.** Rill protects the entire current turn and checks a summary request and the reply request against their limits. Pi and MiniMax add provider-aware overflow and compaction paths.
- **Prepared or background compaction.** Hermes moved compaction into an in-place package with a background prepared pass on by default. MiniMax starts segment compaction at a `0.6` soft line and caps rebuild at 25k tokens. Orca can run a Pi background compaction helper in an isolated process. Batty prepares main-memory packets in the background and publishes them only at a checked boundary.
- **View-only changes.** harness-pi's compaction plugins change only the model-visible copy and keep session history untouched; its durable boundary is an in-band entry on later resume. Batty keeps original entries and uses a summary tree plus a recent native tail rather than rewriting history.
- **Prompt-prefix stability.** MiniMax freezes Skill and MCP catalog windows until compaction; OpenClaw caps its Tool Search directory and reuses it while the catalog is unchanged; harness-pi exposes a prefix-shape hash and cache accounting; GSD Pi builds a per-unit context manifest with an explicit budget. These are ideas for Rill's [Phase 2 Step 5](../../phase.md#step-5--harness-efficiency-in-progress) measurements, not accepted changes.

### Tools, MCP, and Skills

- **Tool execution.** Pi's factories are reused directly by Rill and Batty; PI-Desktop, EasyMint, and harness-pi implement their own host or permission wrappers. Batty exposes MCP tools only through code mode and records replay policies. harness-pi runs consecutive concurrency-safe calls in parallel and uses barriers around unsafe calls. OpenClaw puts plugin, MCP, and built-in tools behind one policy and approval path.
- **Deferred tools and programmatic calls.** MiniMax and OpenClaw both have Tool Search and a programmatic tool mode, but both keep policy in the host; OpenClaw explicitly says its Node code-mode executor is not a security boundary. MiniMax's report treats PTC as a cost trade-off with a quality caveat. Rill's current one-server local MCP catalog does not need deferral.
- **Skills.** Pi supplies frontmatter parsing and Skill discovery. Rill adds trust, bounded reads, and manual selection. Batty passes Skill metadata and paths to the model without a separate body tool. GSD Pi adds a per-unit Skill allowlist. MiniMax budgets and freezes the Skill catalog per window. OpenClaw's Skill Workshop implements versioned writes, undo, propose mode, and a background review. harness-pi's Skill catalog is in memory, not a file loader.
- **MCP.** Rill and Pi-Harness use Pi MCP's public client. Batty imports internal Pi coding-agent MCP modules, which is a maintenance risk. OpenClaw both consumes and serves MCP. Harness-pi has no MCP in the studied checkout. Letta Code uses its own MCP client layer. MiniMax pools Sdk connections in its local runtime.

### Tasks, workers, and coordination

| Project | Unit of work | Durable record | Restart behavior |
|---|---|---|---|
| Pi Durable | Conversation, task, child task, sleep, signal | Committed task checkpoints and documents | Running tasks return to pending; safe tools replay; restart limit stops loops |
| Batty | Main conversation, worker conversation, delivery task, cron run | `runtime.sqlite`, delivery/join receipts, worker documents | Pi Durable resumes plus Batty request keys, receipts, and detached Bash supervisor |
| GSD Pi | Milestone, slice, task, attempt | Project SQLite authority and append-only attempts | Revision and epoch checked operations; stale evidence must be revalidated |
| Orca | Run, Task, Dispatch, Worker, message, gate | `orchestration.db` and mutation receipts | Explicit unknown states; one recorded restart-resume claim; no blind replay |
| MiniMax Code | Workline, assignment task, report | `bunny.sqlite`, working-state ledger, report keys | Interrupted round reported failed once; `lastReportedKey` prevents duplicate delivery |
| Prime Agent | Session worker, RLM child, goal, inbox item, heartbeat | Daemon journals, session rows, kernel snapshots | Workers re-register; goals and queue snapshots survive; host drains and restores on update |
| Letta Code | Turn lease, subagent process, cron occurrence | Listener state and cron logs; task list is in memory | Lease recovery and occurrence claims; in-memory tasks do not survive |
| OpenClaw | Gateway session, subagent, cron run, goal, standing intent | SQLite sessions, receipts, delivery states | Writer claims, resumable subagents, `Unknown` delivery after a crash |
| Pi-Harness | Run, orchestrator task, agent assignment | App run/trace stores and checkpoints | Running tasks reset to pending and orchestration pauses; no effect fence before re-dispatch |

### Memory and learning

- **Markdown with structured indexes.** Rill plans Markdown as the authoritative narrative and SQLite for structured episodes. Hermes uses `MEMORY.md`/`USER.md` files with a session search store; OpenClaw adds SQLite chunks, provenance, origin classes, tombstones, and search. Alma uses SQLite vectors with time anchors and archives, plus daily Markdown notes.
- **Conversation history rather than facts.** Batty's OptChat stores summaries and original conversation records; it is a history navigation design, not a structured personal-fact store. Prime Agent's Continual Harness stores supplemental prompts, memories, skills, and subagent specs as state. Letta Code compiles committed Memory Filesystem files into its prompt.
- **Learning scope.** Hermes and Alma run background review or Skill extraction with code gates and user-facing controls. OpenClaw's Skill Workshop versions and undoes changes. Batty, harness-pi, Pi-Harness, PI-Desktop, and Orca have little or no personal Skill learning. Rill's Skill tool remains read-only, and automatic Skill writing is not implemented; its Phase 4 automatic learning stores memory records only.

## 5. Reusable packages and public APIs

"Already used" means the package is in Rill's manifest and its behavior is covered by Rill's existing checks. "Candidate" means the source reading suggests a possible fit; none of these candidates was installed, imported, or tested in Rill for this survey.

| Package or API | License and state | What it offers | Rill assessment |
|---|---|---|---|
| `@earendil-works/pi-ai`, `pi-agent-core`, `pi-coding-agent`, `pi-mcp`, `pi-schema`, `pi-tui` | MIT, published | Model transports, loop, tools, sessions, compaction, MCP client, schema, TUI | Already used by Rill and covered by its current tests. Keep the public-export boundary. |
| `@earendil-works/pi-durable` `1.12.0` | MIT, published, README calls API experimental | Durable task/checkpoint runtime, signals, sleeps, SQLite/JSONL storage, task ownership | Candidate for a later Phase 3 isolated experiment. It is a whole runtime, not a small add-on, and assumes one writer per storage. |
| `@earendil-works/pi-codemode` | MIT, published | QuickJS sandbox whose only capability is injected tools | Candidate only for an isolated PTC trial under Rill's restricted dispatcher. |
| `@earendil-works/pi-ai` test providers and token helpers | MIT, published | `providers/faux`, context normalization, token estimates | Useful for crash, stream, and context tests without a live provider. |
| `@minimax-ai/code-sdk`, `@minimax-ai/code-acp` | First-party MiniMax repository is MIT with separate third-party notices; check package metadata before use | Client for `mcode exec` and ACP launcher; starts or resumes a thread | Candidate for Rill Phase 3 Step 4 external coding-agent adapter, after a license and process-boundary test. It is a CLI client, not an in-process loop library. |
| `@opengsd/contracts`, `@opengsd/rpc-client`, `@opengsd/mcp-server` | MIT, published | GSD RPC contracts and client; GSD MCP server | Useful only if Rill later talks to a GSD host. Not a dependency for Rill's own harness. |
| `@openclaw/ai` | MIT, published | Provider-neutral model contracts and adapters | An alternative provider layer. Rill already uses Pi AI; adding this would duplicate the provider boundary. |
| `@letta-ai/letta-client` | Apache-2.0 repository; check package metadata | Client for Letta server API | Only useful if Rill talks to a Letta-compatible server; not a local agent runtime. |
| `@harness-pi/core` and sibling packages | MIT, npm latest `0.5.0`; local `main` is later and marked a frozen donor | Own loop, hooks, plugins, tools, adapters | Not recommended as a dependency: version and maintenance state are unstable, and its loop would bypass Rill's checks. Read the patterns instead. |
| `@pi-harness/plugin-sdk` | AGPL-3.0-only plus extra README restrictions | Local plugin SDK | Not reusable in MIT Rill; treat Pi-Harness as design reading only. |
| `@opengsd/gsd-pi` | MIT, published | GSD CLI, not a library | Product reference; vendored `@gsd/pi-*` packages are not published npm libraries. |
| `@oh-my-pi/*` | MIT, requires Bun and a Rust N-API addon | Full fork of Pi coding agent | Not a direct fit for Rill's Node/TypeScript runtime and public-export boundary. |
| `@baryonlabs/pi-agent-harness` | Apache-2.0, published `2.1.0`, last updated 2026-07-01 | Prompt meta-skill and copied old subagent example | No library API; stale copy of Pi's example with known defects. Read only the handoff and Skill guidance. |
| Pi-Harness, PI-Desktop, EasyMint, Batty, OpenClaw, Orca, code-offline | Respectively AGPL-3.0-only, LGPL-3.0, MIT, MIT, MIT, MIT, no license file | Applications or platforms, not reusable libraries | Use only as source references; check license before any code reuse. `code-offline` has no license grant. |

## 6. Mechanisms worth learning and implementing in Rill

These are patterns to test in Rill's own storage and code, not code to transplant.

| Mechanism | Best source readings | Rill stage | Notes |
|---|---|---|---|
| Task checkpoint, intent-effect-outcome, `requestId`, restart limit | [Pi Durable](../pi-durable/README.md), [Batty](../batty/README.md) | Phase 3 Step 1 | Adopt the durable record shape; Rill must still verify file or external effects itself. |
| Task, attempt, and worker are separate records | [Orca](../orca/current-reading.md), [GSD Pi](../gsd-pi/README.md) | Phase 3 Step 1 | Prevents stale reports and retries from rewriting history; GSD binds verification evidence to a source revision. |
| Explicit unknown outcomes and no blind replay | Pi Durable, Orca, Batty, OpenClaw | Phase 3 Steps 1–2 | A crash during an effect must verify or report unknown; a report from a worker is not proof of success. |
| Background worker ownership and result delivery | [Batty](../batty/README.md), [Pi Durable](../pi-durable/README.md), [MiniMax Code](../minimax-code/README.md) | Phase 3 Step 2 | Separate worker effect from the assignment/reporting task; keep foreground chat steerable; wake with a bounded result. |
| Worklines and coordination records | MiniMax Bunny, Orca, [Prime Agent](../prime-agent/README.md) | Phase 3 Step 3 | Workline grouping, open questions, reports, and decision gates; Rill still owns verification and permission checks. |
| Scheduled follow-ups as persisted records | Pi Durable, Batty, [Hermes Agent](../hermes-agent/README.md), [Alma](../alma/README.md) | Phase 3 Step 5 | Persist deadlines, run identity, receipts, retry caps, and one-report suppression; do not rely on an in-memory timer. |
| Source-revision-bound verification evidence | GSD Pi, Rill's own checks | Phase 3 Steps 1–2 | A clean exit code or model claim is not evidence; stale evidence after a file change must be invalidated. |
| Cache-stable prefixes and bounded catalogs | [MiniMax report](../minimax-code/technical-report.md), [harness-pi](../harness-pi/README.md), OpenClaw | Phase 2 Step 5 | Measure uncached input, cache hits, and requests before freezing a Skill or MCP catalog; reset at compaction or prompt changes. |
| Prepared or view-only compaction with recovery | Hermes, harness-pi, Batty, OpenClaw | Phase 2 Step 5 | Check the compacted view preserves current goal, unresolved calls, exact identifiers, and a way to recover details. |
| Stream completeness, provider outage, and loop guards | Hermes, Batty, harness-pi, MiniMax report | Phase 2 Step 5 | Distinguish the last completed tool call from a partial stream; do not repeat completed effects; bound repeated calls and stalls. |
| Explicit interrupted tool-result settlement | [Letta Code](../letta-code/README.md), Rill's current session recovery | Phase 2–3 boundary | A restart should record an interrupted error result rather than leave an unmatched tool call. |
| Memory anchors, consolidation layers, and re-add guards | Alma, Orca, OpenClaw, Hermes | Later memory work | Prefer reversible, evidence-backed operations and user-visible files; keep forgetting and correction separate from task state. |

## 7. Technologies not worth introducing into Rill now

- **Pi Durable as Rill's core harness.** It is experimental, single-writer, and replaces Rill's loop, session, prompt, and compaction ownership. Keep it as a Phase 3 trial candidate, not a Phase 2 dependency.
- **Full Rust/Python daemon stacks.** Prime Agent's daemon, worker leases, Python kernel, and snapshots solve a different product shape.
- **Desktop or platform stacks.** PI-Desktop, EasyMint, Pi-Harness, Orca, and OpenClaw bring Electron, mobile, web, relay, federation, channels, plugins, and multi-user state far beyond Rill's single-machine terminal scope.
- **Forking or vendoring Pi.** GSD Pi, MiniMax Code, oh-my-pi, and OpenClaw show the maintenance cost of owning a Pi copy or patch ledger.
- **AGPL or restricted-license code.** Pi-Harness and its plugin SDK should not be copied into MIT Rill without an owner decision on license obligations.
- **Product-scale coordination surfaces.** MiniMax Bunny, Mini Apps, plugin marketplaces, browser programs, computer-use drivers, Orca's federation, and OpenClaw's channel/platform breadth are reference material only.
- **Deferred tool discovery and programmatic tool calling at current catalog size.** Rill has one local MCP server and a small tool set. Measure first; do not add Tool Search, PTC, or a JavaScript sandbox merely to match another project.
- **Automatic memory and Skill learning before the memory design exists.** Alma, Hermes, OpenClaw, and Letta Code show real lifecycle machinery; they are not a reason to add a vector database or automatic Skill writer in Phase 2.
- **Old unpinned deployment examples.** `code-offline` uses an old unscoped Pi package and has no license file; it is a warning about version and license boundaries.

## 8. Reference priority by Rill development stage

| Rill stage | Read first | Isolated trial or source check | Defer or avoid |
|---|---|---|---|
| Phase 2 Step 5: harness efficiency | [MiniMax technical report](../minimax-code/technical-report.md), [harness-pi](../harness-pi/README.md), [oh-my-pi](../oh-my-pi/README.md), [Pi-Harness](../pi-harness/README.md), [OpenClaw](../openclaw/README.md), [Batty](../batty/README.md), later [Hermes](../hermes-agent/README.md) | Same-task measurements of requests, input/output/cached tokens, failed attempts, recovery, and repeated calls; compare a compaction-window prefix freeze, a bounded Skill/MCP catalog, tool-output pages, and loop guards | Tool Search, PTC, multi-model routing, and deferred schemas without measured cost |
| Phase 3 Step 1: task records and recovery | [Pi Durable](../pi-durable/README.md), [Orca](../orca/current-reading.md), [GSD Pi](../gsd-pi/README.md), [Batty](../batty/README.md), [Letta Code](../letta-code/README.md) | One disposable durable task with checkpoint, effect intent, readback, unknown outcome, and restart limit | A task schema copied from a 50-version product database |
| Phase 3 Step 2: background work | Pi Durable, Batty, [MiniMax Code](../minimax-code/README.md), Letta Code, [OpenClaw](../openclaw/README.md) | One background worker with its own workspace, session, grants, budget, cancellation, and result delivery while chat stays responsive | Desktop worker managers, federation, and multi-process leases before one worker works |
| Phase 3 Step 3: worklines and delegation | MiniMax Code, Batty, Orca, Prime Agent, GSD Pi | Two independent tasks with separate histories and a report-only result; decision gates and first-answer-wins | Orca federation, Prime daemon, and Pi-Harness orchestrator as wholesale dependencies |
| Phase 3 Step 4: external coding agents | [MiniMax Code](../minimax-code/README.md), Orca, Pi-Harness, [pi-agent-harness](../pi-agent-harness/README.md), Batty, PI-Desktop | One documented external agent adapter with an isolated workspace, session follow-ups and independent diff and check verification | A general adapter zoo or assuming a worker process enforces Rill's permissions |
| Phase 3 Step 5: scheduled follow-ups | Pi Durable, Batty, Hermes, Alma, Orca | A persisted follow-up that survives restart, checks a source, proactively reports a meaningful change once, and stops | In-memory wakeups, prompt-only silence rules, and unbounded retry |
| Phase 4: personal memory and automatic learning | Alma, Hermes, OpenClaw, Orca, Letta Code, Batty | Reversible consolidation, time anchors, provenance, forbidden re-add checks, and propose-before-write | Selecting a vector database or automatic Skill writer before a dedicated design |

## 9. Research limits

All project notes are static source readings performed on 2026-12-28 at the commits named in each note. None of the new projects was installed, built, or run, and no provider request, test suite, benchmark, or crash-recovery experiment was executed for this survey. The MiniMax report's benchmark and efficiency numbers are the authors' reported results; the source reading verifies mechanisms and constants where present, not those measurements. OpenClaw was read from the local `2026.12.21` snapshot matched against GitHub tag `v2026.12.21`; the large snapshot was sampled by the paths listed in its note. The earlier Hermes Agent and Alma notes retain their own reading commits and record later readings separately.

Rill's current Pi packages are the only packages in this survey already connected to Rill's own tests and acceptance checks. No candidate package in this page has been verified as a Rill dependency; the recommendations in sections 5–8 are source-based proposals for the owner to consider.
