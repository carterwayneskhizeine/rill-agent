# MiniMax Code technical report

[MiniMax Code: Harness Engineering for Agent Efficiency](https://arxiv.org/abs/2612.13801) is the MiniMax Code team's report on measuring and reducing the cost of an agent harness. The local checkout of [MiniMax Code](https://github.com/MiniMax-AI/minimax-code) includes the [English PDF](https://github.com/MiniMax-AI/minimax-code/blob/83d6ef829e74471eef2ab0adfac9fad361c71967/docs/MiniMax_Code_Technical_Report.pdf) and [Chinese PDF](https://github.com/MiniMax-AI/minimax-code/blob/83d6ef829e74471eef2ab0adfac9fad361c71967/docs/MiniMax_Code_Technical_Report_ZH.pdf). This note reads arXiv:2612.13801v1 and the local source at commit `83d6ef829e74471eef2ab0adfac9fad361c71967` (2026-12-18, package version `0.8.5`) on 2026-12-28. Source checks are static: no MiniMax Code test, benchmark, model call, or Desktop client was run.

The report was submitted on 2026-12-08, is 53 pages with 26 figures, attributes itself to the MiniMax Code team, and lists 42 individual authors beginning with Bowen Mao. The arXiv page marks it under `cs.SE` and `cs.AI`; the paper is offered under CC BY 4.0, while the code repository declares MIT for first-party code with separate notices for third-party components. Those licenses cover different artifacts.

**Reading rule for this note.** "Report" means a claim, measurement, or design described by the authors. "Source" means a file and line in the local checkout at the commit above. The report describes experiments with MiniMax Code `0.8.0` and three external model checkpoints (M4, M3.1-Flash, and DeepSeek-V4.1-Flash-1017); the local source is `0.8.5`, and the benchmark suites, verifiers, model endpoints, and price schedules are not in the repository. None of the report's numbers are measurements of Rill.

## What the report argues

The report treats a model and harness as one system, `(m, h)`, and defines efficiency as accepted work divided by a scarce resource under a quality constraint:

- **Token efficiency.** Each model request pays for its system prompt, tool declarations, accumulated history, and current turn input again. Cached input is cheaper than uncached input, but not free. The report sets weighted token cost with uncached input = 1, cached input = 0.2, and output = 4, and separately reports the multi-model price-weighted cost when a coordinator and workers use different models.
- **Attention efficiency.** The resource is the person's time: on-task reading and writing plus the recap time between tasks. The report converts text crossing the user boundary into minutes using reference rates (300 read tokens/min, 30 write tokens/min, 5 seconds per session return) and checks a 45-point sensitivity grid. It does not time human participants; it calls this a converted measure and lists that as a limitation (Section 8.2).
- **Leverage efficiency.** Skills, plugins, and Mini Apps have a build cost, revision upkeep, and a per-request context holding cost (`h_c` tokens added to every request's prefix). A capability pays off only after enough non-inferior reuses to cover those costs. The report derives the break-even reuse rate but explicitly does not report measured leverage values (Sections 5 and 8.2).

Every claimed optimization must pass a non-inferiority quality gate: the lower bound of a 95% paired task-bootstrap interval must stay above the baseline score minus a fixed margin (`ε = 0.05`, with `-3` points on one threshold suite). The report says only the Tool Search evaluation and its 79-task release gate fixed the margin before execution; PTC, perception ablations, BEAM, the 111-task pairing study, and the eight-harness comparison report point differences or intervals without a pre-registered non-inferiority verdict.

| Report part | What it measures or proposes | Evidence status in the report |
|:--|:--|:--|
| Section 2 | Efficiency definitions, propagation rules, quality gate | Formal model; not an experiment |
| Section 3.2, Appendix D.1 | Tool Search, deferred MCP/plugin schemas, catalog, lossless argument repair, window freeze | Controlled M4 experiments and offline replays; some rows from evaluation summaries |
| Section 3.3 | Programmatic tool calling (PTC) through `run_code` | M4 experiments; GDPval is reported as a cost–quality trade-off, not a valid optimization |
| Section 3.4 | Prefix-cache-friendly request layout and Skill catalog freezing | Request-assembly replay with 61 real skills and synthetic catalogs; no live model call |
| Section 3.5 | Coordinator/worker hand-off, background compaction, retrieval, memory | Adapted BEAM subset; not comparable to public leaderboards; background compaction cost is shadow-billed partly |
| Section 3.6 | Compact browser and computer-use perception | M4 WebArena Verified and OSWorld 2.1 runs plus frozen-build ablations; some tasks overlapped development |
| Section 4 | Bunny coordinator, converted attention minutes, eight-group benchmark, model pairing | Converted attention, 24-task attention suite, 59-task rubric, 111-task pairing study; not human-timed |
| Section 5 | Mini Apps, plugins, marketplaces, leverage | Structural/ledger analysis; no measured `Λ_c` values |
| Section 6 | Public benchmarks, internal suites, eight-harness 230-task comparison | Authors' evaluations; the eight-harness comparison is a single snapshot under native defaults |

The report's headline numbers are authors' claims:

- On 230 tasks with one M4 checkpoint, the top six of eight harnesses finish within 1.31 percentage points (56.87%–58.18%), while candidate tokens per assigned task range from 17.35M to 48.23M across all eight (2.8×; 2.3× among the top six). MiniMax Code scores 57.59% and uses 20.68M raw candidate tokens per task; the report says this is 57.1% fewer raw tokens and 55.1% lower weighted cost than Claude Code, with no harness scoring higher on fewer raw or weighted tokens (Section 6.5, Table 15).
- With M4 as coordinator and Flash-tier workers, the report reports 55%–77% lower price-weighted API cost than M4 High + M4 Medium across 111 tasks while retaining rubric scores of 72.9–73.9 vs 72.6; benchmark means are 0.688–0.689 vs 0.700, which the report says are point estimates and not evidence of equivalence (Section 4.4, Table 10).
- On adapted BEAM, changing the compaction trigger from 0.95 to 0.6 of the maximum with retrieval on cuts main-request cost to 0.74× at a mean score of 0.65 vs 0.47; turning retrieval off drops the score back to 0.47 (Section 3.5, Table 6).

## Report architecture and source structure

The report says MiniMax Code's terminal interface and turn loop build on MIT-licensed `pi-mono` and Apache-2.0 `sandbox-runtime`, with context, tool-discovery, programmatic-calling, perception, coordination, and capability layers on top (Section 1.3, Figure 3). The local source confirms that relationship:

- `third_party/pi-mono` vendors upstream `pi-mono` at tag `v0.79.1`, commit `28df940f0d07b65284849a483be7b06e2ca046ee`, imported 2026-06-16. The repository keeps a patch ledger rather than pretending the copy is unmodified: it records upstreamable host seams for read truncation, Anthropic stream completeness, unsafe integers in tool arguments, unexpected tool-call fallback, refusal details, and Bash facts ([MINIMAX_CHANGES.md](https://github.com/MiniMax-AI/minimax-code/blob/83d6ef829e74471eef2ab0adfac9fad361c71967/third_party/pi-mono/MINIMAX_CHANGES.md#L3-L20)).
- `third_party/sandbox-runtime` retains its Apache-2.0 license and upstream notices ([LICENSE](https://github.com/MiniMax-AI/minimax-code/blob/83d6ef829e74471eef2ab0adfac9fad361c71967/third_party/sandbox-runtime/LICENSE)).
- The source boundary is described in [docs/architecture.md](https://github.com/MiniMax-AI/minimax-code/blob/83d6ef829e74471eef2ab0adfac9fad361c71967/docs/architecture.md): `TUI / exec / ACP → CliService → local Applications → Session / Turn / Agent services → Pi / model providers / local tools`. The report adds the efficiency mechanisms as product layers around that runtime.

The following diagram maps the report's three layers to the modules in this checkout. The layer names and mechanisms come from the report (Figure 3); the module names and paths come from the source.

```mermaid
flowchart TB
    subgraph Report["Report layers"]
        T["Token efficiency<br/>Tool Search, PTC, prefix freeze,<br/>compaction/memory, perception"]
        A["Attention efficiency<br/>Bunny coordinator, constraint ledger,<br/>report merging and recovery"]
        V["Leverage efficiency<br/>Skills, plugins, Mini Apps,<br/>marketplaces and catalogs"]
    end

    subgraph Surface["Client and entry layer"]
        TUI["packages/tui<br/>interactive TUI, CLI, ACP"]
        LR["packages/local-runtime-v2<br/>local applications and services"]
        H["packages/harness<br/>agent host, turn runner, PTC"]
    end

    subgraph Mechanism["Mechanism modules"]
        AT["packages/agent-tools<br/>tools, mcp-disclosure,<br/>skill-catalog-window"]
        BC["packages/browser-core<br/>Browser Core and page programs"]
        EXT["packages/agent-extension<br/>Mini App control and extensions"]
        PI["third_party/pi-mono<br/>Pi AI, agent-core, coding-agent"]
        SB["third_party/sandbox-runtime<br/>sandbox and native helpers"]
    end

    TUI --> LR
    TUI --> BC
    LR --> H
    H --> AT
    H --> PI
    H --> EXT
    LR --> SB
    T -.->|maps to| AT
    T -.->|maps to| H
    A -.->|maps to| LR
    V -.->|maps to| EXT
    V -.->|maps to| AT
```

The report describes a product with more surfaces than the public source tree contains. The local checkout includes the TUI/CLI/ACP, in-process runtime, public tools, plugins, and sandbox. The report also discusses Desktop-only native computer-use drivers, the official plugin marketplaces, Mini Apps, and browser surfaces in the Desktop app, TUI, and Chrome extension. The plugin documentation is explicit that the `computer-use` plugin supplies metadata and instructions while the native driver, system authorization, preview, and stop controls remain in the Desktop app ([host-bindings.md](https://github.com/MiniMax-AI/minimax-code/blob/83d6ef829e74471eef2ab0adfac9fad361c71967/docs/plugins/host-bindings.md#L143-L147)). Those Desktop implementations cannot be verified from this checkout.

## Source mapping for the report's mechanisms

### Tool Search and argument repair

**Report (Section 3.2, Appendix D.1).** Core file, search, and shell tools stay inline. MCP and plugin tools are deferred together when there are more than 64 tools or their estimated schemas exceed `min(27,500, 0.15 × window)` tokens (on PTC turns the ratio is `0.15 × window`). Two client tools replace deferred declarations: `tool_search` ranks deferred schemas with BM25 and can load an exact tool; `mcp_invoke` executes a deferred tool under the normal checks and repairs lossy argument shapes before schema validation. A server-grouped catalog of at most 2,000 tokens accompanies each request. The inline list and catalog freeze from the first request of a compaction window until compaction; later tool changes arrive as trailing notices.

**Source check.** The constants and flow exist at the same values: `DEFAULT_DEFER_BUDGET_TOKENS = 27_500` ([options.ts](https://github.com/MiniMax-AI/minimax-code/blob/83d6ef829e74471eef2ab0adfac9fad361c71967/packages/agent-tools/src/mcp-disclosure/options.ts#L25-L35)), `MAX_INLINE_CONFIGURED_TOOLS = 64`, the token estimator, and the `overCount`/`overTokens` deferral decision ([plan.ts](https://github.com/MiniMax-AI/minimax-code/blob/83d6ef829e74471eef2ab0adfac9fad361c71967/packages/agent-tools/src/mcp-disclosure/plan.ts#L35-L63), [L112-L128](https://github.com/MiniMax-AI/minimax-code/blob/83d6ef829e74471eef2ab0adfac9fad361c71967/packages/agent-tools/src/mcp-disclosure/plan.ts#L112-L128), [L175-L179](https://github.com/MiniMax-AI/minimax-code/blob/83d6ef829e74471eef2ab0adfac9fad361c71967/packages/agent-tools/src/mcp-disclosure/plan.ts#L175-L179)). PTC turns ignore the fixed defer budget while keeping the ratio ([plan.ts](https://github.com/MiniMax-AI/minimax-code/blob/83d6ef829e74471eef2ab0adfac9fad361c71967/packages/agent-tools/src/mcp-disclosure/plan.ts#L69-L75), [L113-L115](https://github.com/MiniMax-AI/minimax-code/blob/83d6ef829e74471eef2ab0adfac9fad361c71967/packages/agent-tools/src/mcp-disclosure/plan.ts#L113-L115)). `tool_search` uses a BM25 index with `k1 = 1.5`, `b = 0.75`, exact-name boost, and tokenization that supports Chinese ([tool-search.ts](https://github.com/MiniMax-AI/minimax-code/blob/83d6ef829e74471eef2ab0adfac9fad361c71967/packages/agent-tools/src/mcp-disclosure/tool-search.ts#L148-L205), [search-index.ts](https://github.com/MiniMax-AI/minimax-code/blob/83d6ef829e74471eef2ab0adfac9fad361c71967/packages/agent-tools/src/mcp-disclosure/search-index.ts#L17-L18)). The catalog defaults to 2,000 tokens ([catalog.ts](https://github.com/MiniMax-AI/minimax-code/blob/83d6ef829e74471eef2ab0adfac9fad361c71967/packages/agent-tools/src/mcp-disclosure/catalog.ts#L12-L14)). `mcp_invoke` calls `repairRuntimeToolInput` before validation and keeps schema mismatch details ([mcp-invoke.ts](https://github.com/MiniMax-AI/minimax-code/blob/83d6ef829e74471eef2ab0adfac9fad361c71967/packages/agent-tools/src/mcp-disclosure/mcp-invoke.ts#L240-L255)). The prefix window freezes the inline/deferred declarations and sends complete availability notices when tools change ([window.ts](https://github.com/MiniMax-AI/minimax-code/blob/83d6ef829e74471eef2ab0adfac9fad361c71967/packages/agent-tools/src/mcp-disclosure/window.ts#L15-L16), [L169-L204](https://github.com/MiniMax-AI/minimax-code/blob/83d6ef829e74471eef2ab0adfac9fad361c71967/packages/agent-tools/src/mcp-disclosure/window.ts#L169-L204), [L214](https://github.com/MiniMax-AI/minimax-code/blob/83d6ef829e74471eef2ab0adfac9fad361c71967/packages/agent-tools/src/mcp-disclosure/window.ts#L214)).

The report's percentages from the MCP-Atlas suite and its offline Recall@5 experiment are not in the repository; they are report data, not a source property.

### Programmatic tool calling (PTC)

**Report (Section 3.3).** With PTC active, the model writes an async JavaScript body for `run_code` that calls `tools.*` inside a sandboxed worker without ambient filesystem, network, or process globals. Every child call uses the host's schema validation, hooks, and permission checks and returns a structured error value instead of discarding sibling results. User-interaction, session-control, skill-loading, tool-search, and subagent-dispatch tools stay top-level. PTC is evaluated as a token and request reduction; the report's own GDPval result is a cost-saving quality trade-off, not a claimed optimization.

**Source check.** `run_code` and the QuickJS worker implement this shape. The runner's child catalog is private; deferred on-demand tools are callable as `tools.<name>` and use the same validation, permission, and hook path ([run-code-tool.ts](https://github.com/MiniMax-AI/minimax-code/blob/83d6ef829e74471eef2ab0adfac9fad361c71967/packages/harness/src/agent-host/runner/ptc/run-code-tool.ts#L157-L168)). The direct-only list includes `ask_user`, `send_to_user`, `working_state`, `skill`, `tool_search`, `task`, `run_code`, and other host tools ([local-turn-tool-ptc-policy.ts](https://github.com/MiniMax-AI/minimax-code/blob/83d6ef829e74471eef2ab0adfac9fad361c71967/packages/harness/src/agent-host/runner/policy/local-turn-tool-ptc-policy.ts#L17-L54)). Programs run in a QuickJS runtime inside a worker thread with a memory limit, interrupt handler, and no Node globals ([quickjs-runtime.ts](https://github.com/MiniMax-AI/minimax-code/blob/83d6ef829e74471eef2ab0adfac9fad361c71967/packages/harness/src/agent-host/runner/ptc/quickjs-runtime.ts#L236-L295), [quickjs-worker.ts](https://github.com/MiniMax-AI/minimax-code/blob/83d6ef829e74471eef2ab0adfac9fad361c71967/packages/harness/src/agent-host/runner/ptc/quickjs-worker.ts#L1-L12)). The limits are 64 MiB heap, 1 second of guest compute, a 120-second default wall clock (up to a larger configurable batch deadline), 100 tool calls, 16 concurrent parallel child calls, and bounded bridge and output bytes ([contracts.ts](https://github.com/MiniMax-AI/minimax-code/blob/83d6ef829e74471eef2ab0adfac9fad361c71967/packages/harness/src/agent-host/execution/ptc/contracts.ts#L79-L114)). The child tool SDK renders compact TypeScript signatures rather than full JSON Schemas alongside the declarations ([tool-sdk.ts](https://github.com/MiniMax-AI/minimax-code/blob/83d6ef829e74471eef2ab0adfac9fad361c71967/packages/harness/src/agent-host/runner/ptc/tool-sdk.ts#L176-L222)). Parallel child scheduling is capped by the same limit ([subcall-scheduler.ts](https://github.com/MiniMax-AI/minimax-code/blob/83d6ef829e74471eef2ab0adfac9fad361c71967/packages/harness/src/agent-host/execution/ptc/child/subcall-scheduler.ts#L24)).

The report's PTC token, request, and quality numbers are external measurements. The source confirms the mechanism and its bounds, not the measured gains.

### Prefix-cache-friendly layout and Skill catalog

**Report (Section 3.4, Appendix D.1).** Mutable session fields never precede immutable prefix blocks. The MCP tool list/catalog and `<available_skills>` catalog freeze per compaction window; mid-window changes become trailing user-message notices. Every enabled Skill appears by name, while full descriptions fill `min(2% of window, 5,000)` tokens ranked by a 30-day-decayed usage score; descriptions are capped at 1,024 characters.

**Source check.** The Skill catalog renderer implements the exact budget, 30-day half-life, new-Skill protection, protected full descriptions, and name-only fallback ([skill-catalog.ts](https://github.com/MiniMax-AI/minimax-code/blob/83d6ef829e74471eef2ab0adfac9fad361c71967/packages/agent-modules/context-manager/src/skill-catalog.ts#L2-L25), [L89-L99](https://github.com/MiniMax-AI/minimax-code/blob/83d6ef829e74471eef2ab0adfac9fad361c71967/packages/agent-modules/context-manager/src/skill-catalog.ts#L89-L99)). The window planner starts a window on the first turn, after compaction, or when the prompt or context window changes; otherwise it repeats the frozen catalog and sends a notice ([skill-catalog-window/plan.ts](https://github.com/MiniMax-AI/minimax-code/blob/83d6ef829e74471eef2ab0adfac9fad361c71967/packages/agent-tools/src/skill-catalog-window/plan.ts#L133-L137), [L269-L287](https://github.com/MiniMax-AI/minimax-code/blob/83d6ef829e74471eef2ab0adfac9fad361c71967/packages/agent-tools/src/skill-catalog-window/plan.ts#L269-L287)). The report's replay numbers (byte-identical prefix after changes, uncached-input reduction, catalog growth from 25 to 2,000 skills) are not reproducible from the checkout.

### Compaction, memory, and the Bunny coordinator

**Report (Sections 3.5 and 4.1, Figure 12).** The coordinator (Bunny) owns the main conversation and dispatches bounded tasks into isolated project sessions; task sessions never inherit coordinator history. The coordinator receives structured completion reports (goal, criteria, status, head/tail excerpts) and keeps a persistent constraint ledger. Automatic compaction starts after the soft line `L_soft = 0.6 L_max`; the background rebuild is capped at `min(0.2 L_soft, 25k)` tokens and older details stay searchable. Bunny admits up to 20 concurrent tasks per user across spaces, queues overflow in FIFO order, releases a slot for a task waiting on the user, merges reports arriving mid-turn into one delivery after the coordinator turn ends, and recovers persisted delivery state after restart without silently re-running an interrupted round.

**Source check.** The core constants match: `SEGMENT_SOFT_LINE_WINDOW_RATIO = 0.6`, `SEGMENT_REBUILD_SOFT_LINE_RATIO = 0.2`, and `SEGMENT_REBUILD_BUDGET_CAP_TOKENS = 25_000` ([segment-context-budget.ts](https://github.com/MiniMax-AI/minimax-code/blob/83d6ef829e74471eef2ab0adfac9fad361c71967/packages/shared/src/segment-context-budget.ts#L6-L54)). Background segment compaction starts after a turn when the active history crosses the soft line, or when old tool results cross a watermark; it commits at the next safe point and never fails a completed turn ([coordinator/background.ts](https://github.com/MiniMax-AI/minimax-code/blob/83d6ef829e74471eef2ab0adfac9fad361c71967/packages/local-runtime-v2/src/service/turn-system/compaction/segment/coordinator/background.ts#L48-L103)). The working-state ledger stores corrections, constraints, open questions, and context gaps, with expiry and supersession; the coordinator injects at most 500 tokens of active global constraints into dispatched tasks ([working-state/contracts.ts](https://github.com/MiniMax-AI/minimax-code/blob/83d6ef829e74471eef2ab0adfac9fad361c71967/packages/local-runtime-v2/src/service/working-state/contracts.ts#L5-L31), [entries.ts](https://github.com/MiniMax-AI/minimax-code/blob/83d6ef829e74471eef2ab0adfac9fad361c71967/packages/local-runtime-v2/src/service/working-state/entries.ts#L200-L217), [working-state.tool.ts](https://github.com/MiniMax-AI/minimax-code/blob/83d6ef829e74471eef2ab0adfac9fad361c71967/packages/local-runtime-v2/src/service/working-state/working-state.tool.ts#L15-L23)). The state block is injected at the start of every coordinator turn and is part of the cached prefix ([state-block.ts](https://github.com/MiniMax-AI/minimax-code/blob/83d6ef829e74471eef2ab0adfac9fad361c71967/packages/local-runtime-v2/src/service/coordinator-text/state-block.ts#L1-L22)).

The assignment tools enforce the coordinator boundary: only active Bunny sessions can call them, `assignment_create` requires non-empty title, content, user words, and completion criteria, and its description states the 20-task per-user limit ([local-assignment-tools.ts](https://github.com/MiniMax-AI/minimax-code/blob/83d6ef829e74471eef2ab0adfac9fad361c71967/packages/agent-tools/src/desktop/local-assignment-tools.ts#L536-L611)). The limits and state sets are in [assignment/contracts.ts](https://github.com/MiniMax-AI/minimax-code/blob/83d6ef829e74471eef2ab0adfac9fad361c71967/packages/local-runtime-v2/src/service/assignment/contracts.ts#L34-L64). The queue starts waiting tasks oldest-first, counts only executing work, and releases a task from its slot while it waits for approval or an answer ([assignment-queue.ts](https://github.com/MiniMax-AI/minimax-code/blob/83d6ef829e74471eef2ab0adfac9fad361c71967/packages/local-runtime-v2/src/service/assignment/orchestration/assignment-queue.ts#L15-L173)). A new dispatch checks `queue.isFull()` before deciding whether to start or persist a `pendingStart`, and creates the task and space link before submitting the first message ([assignment.service.ts](https://github.com/MiniMax-AI/minimax-code/blob/83d6ef829e74471eef2ab0adfac9fad361c71967/packages/local-runtime-v2/src/service/assignment/orchestration/assignment.service.ts#L893-L939)). Task instructions carry the user's original words and completion criteria ([task-input.ts](https://github.com/MiniMax-AI/minimax-code/blob/83d6ef829e74471eef2ab0adfac9fad361c71967/packages/local-runtime-v2/src/service/assignment/task-input.ts#L27-L51)). Long final replies are a 4,000-token full text or an 800-token head/tail preview ([events.ts](https://github.com/MiniMax-AI/minimax-code/blob/83d6ef829e74471eef2ab0adfac9fad361c71967/packages/local-runtime-v2/src/service/coordinator-text/events.ts#L22-L35), [report-reply.ts](https://github.com/MiniMax-AI/minimax-code/blob/83d6ef829e74471eef2ab0adfac9fad361c71967/packages/local-runtime-v2/src/service/assignment/text-review/report-reply.ts#L225-L241)).

The report service is the strongest source match to the report's recovery claims. It keeps reports in a per-coordinator batch; while the coordinator is running a turn, reports wait and are delivered after the turn ends, never into it ([report.service.ts](https://github.com/MiniMax-AI/minimax-code/blob/83d6ef829e74471eef2ab0adfac9fad361c71967/packages/local-runtime-v2/src/service/assignment/orchestration/report.service.ts#L104-L107), [L889-L913](https://github.com/MiniMax-AI/minimax-code/blob/83d6ef829e74471eef2ab0adfac9fad361c71967/packages/local-runtime-v2/src/service/assignment/orchestration/report.service.ts#L889-L913)). On startup, `ready()` scans open tasks, re-reports a round the previous process did not report, and marks a round cut off by restart as failed once, without re-running it ([report.service.ts](https://github.com/MiniMax-AI/minimax-code/blob/83d6ef829e74471eef2ab0adfac9fad361c71967/packages/local-runtime-v2/src/service/assignment/orchestration/report.service.ts#L225-L273)). Persisted `lastReportedKey` prevents repeat reporting and restart duplicate reporting ([origin-routing.ts](https://github.com/MiniMax-AI/minimax-code/blob/83d6ef829e74471eef2ab0adfac9fad361c71967/packages/local-runtime-v2/src/service/assignment/state/origin-routing.ts#L158-L178), [recordReports](https://github.com/MiniMax-AI/minimax-code/blob/83d6ef829e74471eef2ab0adfac9fad361c71967/packages/local-runtime-v2/src/service/assignment/state/origin-routing.ts#L203-L213); [transitions.ts](https://github.com/MiniMax-AI/minimax-code/blob/83d6ef829e74471eef2ab0adfac9fad361c71967/packages/local-runtime-v2/src/service/session-system/assignment-tasks/repo/transitions.ts#L79-L90)).

```mermaid
sequenceDiagram
    autonumber
    participant User as User
    participant Bunny as Bunny coordinator
    participant Assignment as Assignment service
    participant Queue as Assignment queue
    participant Worker as Task session
    participant Report as Report service

    User->>Bunny: Request work
    Bunny->>Assignment: assignment_create(title, goal, done_when, user_words)
    Assignment->>Assignment: Validate caller, model, workspace, and queue capacity
    alt fewer than 20 tasks are executing
        Assignment->>Queue: submit first message
        Queue->>Worker: start task turn
    else all slots are occupied
        Assignment->>Assignment: store pendingStart
        Queue->>Worker: start oldest queued task when a slot frees
    end
    Worker-->>Report: terminal turn event
    Report->>Report: batch report and wait for current coordinator turn to end
    Report->>Bunny: deliver reports as one new turn
    Report->>Assignment: record lastReportedKey and mark delivered
    Bunny->>User: send_to_user summary
```

The report's BEAM and attention numbers rely on adapted suites and converted text rates; the source confirms the mechanism, not the claimed gains.

### Browser and computer-use perception

**Report (Section 3.6).** Browser programs run in an isolated worker through a Playwright-style API; compact observations write one line per actionable element and keep link targets; computer-use batches several GUI actions in one request and returns a semantic diff after an action. The report credits these with 40% and 51% token reductions on WebArena Verified and OSWorld 2.1.

**Source check.** The browser program contract, locator API, worker, and compact-inspect renderer are present ([local-browser-program.ts](https://github.com/MiniMax-AI/minimax-code/blob/83d6ef829e74471eef2ab0adfac9fad361c71967/packages/agent-tools/src/desktop/local-browser-program.ts#L11-L80), [local-browser-compact-inspect.ts](https://github.com/MiniMax-AI/minimax-code/blob/83d6ef829e74471eef2ab0adfac9fad361c71967/packages/agent-tools/src/desktop/local-browser-compact-inspect.ts#L4-L18), [browser-script-worker.ts](https://github.com/MiniMax-AI/minimax-code/blob/83d6ef829e74471eef2ab0adfac9fad361c71967/packages/browser-core/src/browser-script-worker.ts#L1-L12)). Browser safety text covers credential prompts and final confirmations ([builtin-browser-defs.ts](https://github.com/MiniMax-AI/minimax-code/blob/83d6ef829e74471eef2ab0adfac9fad361c71967/packages/agent-tools/src/desktop/builtin-browser-defs.ts#L1247-L1263)). The native `computer_batch` and `computer_zoom` implementations are **not** in this public checkout; the checkout has computer-use grants, safety guards, result projection, and the plugin metadata that defers the driver to the Desktop app ([computer-use/index.ts](https://github.com/MiniMax-AI/minimax-code/blob/83d6ef829e74471eef2ab0adfac9fad361c71967/packages/local-runtime-v2/src/service/computer-use/index.ts#L1-L17), [host-bindings.md](https://github.com/MiniMax-AI/minimax-code/blob/83d6ef829e74471eef2ab0adfac9fad361c71967/docs/plugins/host-bindings.md#L143-L147)). The report's browser and computer-use measurements therefore cannot be checked against this source tree in full.

### Plugins, Mini Apps, and leverage

**Report (Section 5).** Mini Apps are versioned plugins with a human-facing web view and a Node backend, and they can bundle Skills, subagents, and MCP tools. Plugins are the distribution unit; marketplaces share build and upkeep costs. The report derives context holding cost and break-even reuse rates and says it does not report measured `Λ_c` values.

**Source check.** The plugin package format, host bindings, plugin validator, Mini App control tool, and Mini App process supervisor are in the checkout ([package-format-v1.md](https://github.com/MiniMax-AI/minimax-code/blob/83d6ef829e74471eef2ab0adfac9fad361c71967/docs/plugins/package-format-v1.md), [host-bindings.md](https://github.com/MiniMax-AI/minimax-code/blob/83d6ef829e74471eef2ab0adfac9fad361c71967/docs/plugins/host-bindings.md), [miniapp.ts](https://github.com/MiniMax-AI/minimax-code/blob/83d6ef829e74471eef2ab0adfac9fad361c71967/packages/agent-extension/src/miniapp.ts#L252-L273), [miniapp/initialize.ts](https://github.com/MiniMax-AI/minimax-code/blob/83d6ef829e74471eef2ab0adfac9fad361c71967/packages/local-runtime-v2/src/service/miniapp/initialize.ts)). The Skill catalog budget described in the report is implemented in [skill-catalog.ts](https://github.com/MiniMax-AI/minimax-code/blob/83d6ef829e74471eef2ab0adfac9fad361c71967/packages/agent-modules/context-manager/src/skill-catalog.ts#L89-L99). The official catalog contents and Desktop web-view presentation are product services outside this checkout, and the report itself records no measured leverage values.

### Pi relationship

The report's statement that MiniMax Code builds on MIT-licensed Pi (`pi-mono`) and Apache-2.0 `sandbox-runtime` is accurate but incomplete: the local source vendors a pinned Pi snapshot at `v0.79.1` and patches it. The report is a harness-efficiency study, not a Pi API guide; its useful Pi-related fact is that the vendor tree keeps upstream notices and a patch ledger while adding host-specific seams. For Rill's own Pi use, the [Pi reference](../pi/README.md) and [MiniMax Code source reading](README.md) remain the primary notes.

## The 230-task eight-harness comparison

The report's main harness comparison uses one M4 checkpoint, 230 curated tasks, native configurations, and frozen verifiers (Section 6.5, Table 15; Appendix D.2). The published snapshot records one trailing task each for MiniMax Code and Pi; after both finished, the report gives full scores of 57.75% and 53.99%. The table below copies the report's snapshot numbers.

| Harness | Version | Score (%) | Raw candidate tokens per task (M) | Weighted cost τ per task (M) |
|:--|:--|--:|--:|--:|
| Claude Code | 2.1.280 | 58.18 | 48.23 | 11.16 |
| oh-my-pi (omp) | 18.2.7 | 57.64 | 23.82 | 6.14 |
| MiniMax Code | 0.8.0 | 57.59 | 20.68 | 5.01 |
| OpenCode | 1.18.32 | 56.96 | 25.70 | 6.04 |
| Codex | 0.153.4 | 56.90 | 21.31 | 5.03 |
| DeepSeek Harness | 0.2.0-rc.2 | 56.87 | 24.01 | 6.03 |
| Pi | 0.80.7 | 54.19 | 17.35 | 4.21 |
| Hermes Agent | 0.18.2 | 53.89 | 23.62 | 5.62 |

The report makes several claims from this table: MiniMax Code matches top-tier quality within paired confidence intervals (for example, `−0.59` points, 95% CI `−3.65` to `+2.46`, vs Claude Code) while spending fewer raw and weighted tokens than every higher-scoring harness; Pi spends fewer tokens but trails by 3.40 points (CI `−0.45` to `+7.46`); and oh-my-pi's higher score is statistically close to MiniMax Code. The report acknowledges that role-routed harnesses omit non-M4 auxiliary calls from candidate totals, making MiniMax Code's advantage conservative in some comparisons. Rill should read the table as the authors' single-snapshot evidence, not a universal ranking.

The report's other public-suite scores are in Table 12 (for example, 92.13 on Terminal-Bench 2.1, 87.44 on BrowseComp, 88.33 on GDPval, 69.21 on OSWorld 2.1, and 82.86 on WebArena Verified). They are self-reported and were not reproduced here. The 79-task internal suite reports a 98.1% cache-hit rate and mean score 79.22 on an M4 checkpoint (Table 13).

## Relevance to Rill

Rill's [roadmap](../../phase.md) puts Phase 2 Step 5 on harness efficiency and Phase 3 on task records, background work, and coordination. The report is directly relevant to both, but it does not change Rill's accepted scope.

### Candidates for an isolated trial

1. **Freeze prompt prefixes inside a compaction window.** Rill currently rebuilds trusted project instructions and Skill discovery for each turn through [resources.ts](../../../packages/agent/src/resources.ts) and assembles the system prompt before each request. The report's cache-friendly layout (Section 3.4) and source implementation in `skill-catalog-window` and `mcp-disclosure/window` suggest a low-risk experiment: keep the MCP tool catalog and Skill catalog bytes stable between compactions and send changed-tool or changed-Skill notices after the cached prefix. Measure uncached input and cache-hit rate against the same tasks before adopting. Do not freeze stale data past a compaction or a model/prompt change; MiniMax resets the window on those boundaries.
2. **Bound Skill and MCP catalogs as they grow.** Rill has one local MCP server and a small allowed tool set today, so deferral is not needed yet. The report's `min(2% of window, 5,000)` Skill description budget, 1,024-character cap, and 30-day usage decay are useful thresholds to test if the catalog grows. Its BM25 Tool Search and `mcp_invoke` repair path are a later option, not a Phase 2 requirement; Rill's single-server allowlist keeps discovery small and explicit.
3. **Measure bounded context changes with a quality gate.** The report's 79-task suite, non-inferiority rule, raw/cached/uncached/output token reporting, and request-count accounting match the measurements Rill's Step 5 asks for. Rill should copy the accounting and decision discipline rather than the specific thresholds: MiniMax calibrated 27.5k tokens, 64 tools, 1M context, and 0.6 compaction against its own models and windows. Rill's current model set and Pi adapter need their own measurements.
4. **Task coordination patterns for Phase 3.** The report and source give concrete mechanisms Rill's later Phase 3 steps, background work and worklines, can reuse as ideas: completion criteria stored with the task and passed verbatim with the user's words; a separate coordinator lifecycle tool set; slots released while a task waits for the user; FIFO queuing when the concurrency limit is reached; one turn-boundary batch for finished-task reports; a persisted `lastReportedKey`; a restart returning an interrupted round as failed once without silently re-running it; and a bounded persistent constraint ledger injected into each task. These align with Rill's [Phase 3 plan](../../phase.md#phase-3--tasks-and-coordination). Rill's [saved tasks](../../architecture.md#saved-tasks) already follow the requirement that an interrupted effect be verified or reported as unknown, not blindly repeated. Rill designed its own task records rather than importing Bunny.
5. **Consider PTC only after direct-call cost is measured.** Rill's roadmap already says to compare programmatic tool calling in an isolated trial only if direct calls are demonstrably costly, with the same restricted dispatcher and bounded resources. The report gives both the upside (fewer requests and tokens) and the warning: on GDPval, PTC's point estimate dropped 1.7 points and the report explicitly does not call it a valid optimization because no margin was pre-registered. If Rill trials PTC, the QuickJS worker limits and the direct-only tool list in this source are useful implementation references; Rill should not add a JavaScript sandbox merely to match another project.

### What does not fit Rill now

- **The full attention and leverage accounting as an acceptance gate.** Converted attention minutes are not measured human time, and leverage `Λ_c` is explicitly unmeasured. Rill should keep its own [evaluation criteria](../../evaluation.md) and treat these layers as research hypotheses.
- **Multi-model coordinator/worker routing.** The 55%–77% cost reduction depends on role separation, API price schedules, and an internal 111-task suite; quality point estimates were slightly below the all-M4 pairing and not established as equivalent. Rill selects one model through its own adapter today; separate worker models belong to a later Phase 3 design.
- **Bunny, Mini Apps, plugin marketplaces, browser programs, and computer-use drivers as systems.** They are large product surfaces, some Desktop-only and outside the public checkout, and none is in Rill's current roadmap. Rill can borrow specific invariants (queue admission, report batching, ledger excerpt limits, prefix freeze) without adopting those systems.
- **Lossless argument repair as a permanent feature.** The report itself finds it helps M3.1-Flash but is absorbed by newer models (Table 14). Rill should add such a shim only if its own tool-call error measurements justify it.
- **Blanket deferred tool discovery on one small MCP server.** Rill's local MCP allowlist is explicit and small; adding a search round trip now would increase requests without a measured saving. Revisit after a larger tool set exists.

## Research limits

This note is a static reading of arXiv:2612.13801v1 (HTML) and the local source at commit `83d6ef829e74471eef2ab0adfac9fad361c71967`. No MiniMax Code binary, test suite, model endpoint, Desktop app, or benchmark was run; the report's measurements are therefore not independently verified. The report's models (M4, M3.1-Flash, DeepSeek-V4.1-Flash-1017), task suites, verifiers, price schedules, and benchmark harness configurations are not in the checkout, so the numeric claims cannot be traced to repository code. The report's own Section 8.2 lists limits: verifier proxies, converted rather than human-timed attention, unmeasured leverage, post-hoc intervals, development overlap on some benchmark tasks, and point-in-time price schedules.

Two additional source-reading limits matter:

- The report's experiments use MiniMax Code `0.8.0`; the checkout is `0.8.5` and includes later changes. The checkout's [docs/open-source-status.md](https://github.com/MiniMax-AI/minimax-code/blob/83d6ef829e74471eef2ab0adfac9fad361c71967/docs/open-source-status.md#L1-L12) labels the target version 0.7.2 while `package.json` and `packages/tui/package.json` report 0.8.5 at this commit; this note follows the manifests and the checkout commit.
- The repository says the public CLI source was imported without internal Git history, so earlier implementations cannot be checked through local commit history. Desktop-only computer-use drivers and official marketplace services are outside the public checkout. The Chinese PDF was present but not compared sentence by sentence with the English HTML.

## Source and report links

- [arXiv abstract](https://arxiv.org/abs/2612.13801) · [arXiv HTML](https://arxiv.org/html/2612.13801) · [English PDF in the repository](https://github.com/MiniMax-AI/minimax-code/blob/83d6ef829e74471eef2ab0adfac9fad361c71967/docs/MiniMax_Code_Technical_Report.pdf) · [Chinese PDF](https://github.com/MiniMax-AI/minimax-code/blob/83d6ef829e74471eef2ab0adfac9fad361c71967/docs/MiniMax_Code_Technical_Report_ZH.pdf)
- [MiniMax Code repository](https://github.com/MiniMax-AI/minimax-code) · [architecture notes](https://github.com/MiniMax-AI/minimax-code/blob/83d6ef829e74471eef2ab0adfac9fad361c71967/docs/architecture.md) · [plugin format](https://github.com/MiniMax-AI/minimax-code/blob/83d6ef829e74471eef2ab0adfac9fad361c71967/docs/plugins/package-format-v1.md)
- [Pi patch ledger](https://github.com/MiniMax-AI/minimax-code/blob/83d6ef829e74471eef2ab0adfac9fad361c71967/third_party/pi-mono/MINIMAX_CHANGES.md#L1-L20) · [sandbox license](https://github.com/MiniMax-AI/minimax-code/blob/83d6ef829e74471eef2ab0adfac9fad361c71967/third_party/sandbox-runtime/LICENSE)
- [Existing MiniMax Code source reading](README.md)
