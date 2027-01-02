# References

The [architecture proposal](../architecture.md) describes what Rill needs. These are research notes, not product requirements. They distinguish upstream documentation, prior source readings, and features that still need a trial. Follow the project links for the evidence and the questions it raises.

## Book

[Building Agentic AI Systems, Second Edition](https://www.packtpub.com/en-us/product/building-agentic-ai-systems-9781807302535) is a starting point for studying agent architecture, execution, integrations, and evaluation. The book is background reading, not an implementation plan for Rill.

## Pi Roam

The [Roam source study and repository ledger](pi-roam/README.md) (2026-12-29) maps the application boundary, [published interfaces](pi-roam/public-interfaces.md), [profile constraints](pi-roam/storage-and-profile.md), [project access policy](pi-roam/project-access.md) and [upgrade procedure](pi-roam/upgrade-and-maintenance.md). The [architecture](../architecture.md#target-architecture) and [roadmap](../phase.md) own product decisions. Earlier comparisons below describe the terminal implementation and research at the time of reading.

The [Ultimate source study](ultimate/README.md) covers identity, session references and Web extension points.

## Pi and candidate extensions

The [Rill harness](../architecture.md#implementation-boundaries) uses the public npm exports of [Pi AI](https://www.npmjs.com/package/@earendil-works/pi-ai), [Pi agent-core](https://www.npmjs.com/package/@earendil-works/pi-agent-core), [Pi Schema](https://www.npmjs.com/package/@earendil-works/pi-schema), [Pi MCP](https://www.npmjs.com/package/@earendil-works/pi-mcp) and [Pi coding-agent](https://www.npmjs.com/package/@earendil-works/pi-coding-agent). The explicit app server daemon uses [Pi Durable](pi-durable/README.md) and [Chord](https://github.com/earendil-works/pi/tree/main/packages/chord), checked on 2026-12-28.

| Notes | Public source | Read | What to investigate |
|---|---|---|---|
| [Local MCP client](pi/README.md#local-mcp-client) | [Pi MCP source and tests](https://github.com/earendil-works/pi/tree/main/packages/mcp), [official TypeScript SDK](https://github.com/modelcontextprotocol/typescript-sdk) and [MiniMax Code comparison](minimax-code/README.md#local-mcp-tools) | 2026-12-27 | Public stdio client, process cleanup, tool declarations and an independent test server. |
| [Pi](pi/README.md) | [Pi documentation](https://docs.pi.dev/latest) and [source](https://github.com/earendil-works/pi/tree/main/packages/coding-agent) | 2026-12-27 | [Pi AI](https://github.com/earendil-works/pi/tree/main/packages/ai) model discovery and streaming, [agent loop](https://github.com/earendil-works/pi/tree/main/packages/agent), [file and Bash tools](https://github.com/earendil-works/pi/tree/main/packages/coding-agent/src/core/tools), [session manager](https://github.com/earendil-works/pi/blob/main/packages/coding-agent/src/core/session-manager.ts), [token estimation](https://github.com/earendil-works/pi/blob/main/packages/ai/src/utils/estimate.ts), [compaction](https://github.com/earendil-works/pi/tree/main/packages/coding-agent/src/core/compaction), packaging, extension events, [Skill parsing, discovery and trust](pi/README.md#skill-discovery-and-trust). |
| [Credential writes](../cli.md#provider-keys-and-thinking) | [proper-lockfile](https://www.npmjs.com/package/proper-lockfile) | 2026-12-27 | Protect concurrent updates to the local provider key file. |
| [Interactive terminal](../architecture.md#implementation-boundaries) | [Pi TUI README and source](https://github.com/earendil-works/pi/tree/main/packages/tui) and [Pi interactive mode](https://github.com/earendil-works/pi/tree/main/packages/coding-agent/src/modes/interactive) | 2026-12-28 | Alternate-screen rendering, resize and terminal cleanup, multiline editing, selectors and stream updates. The published [Pi TUI package](https://www.npmjs.com/package/@earendil-works/pi-tui) provides the exports and type declarations used by Rill. |
| [earendil-works packages](earendil-works/README.md) | [npm scope](https://www.npmjs.com/search?q=scope%3Aearendil-works) and [GitHub organization](https://github.com/earendil-works) | 2026-12-27 | Where each published Pi package lives and which separate Pi or organization repositories hold the rest. |
| [CLI run modes](pi/cli-run-modes.md) | [Pi coding-agent](https://github.com/earendil-works/pi/tree/main/packages/coding-agent), [Pi agent-core](https://github.com/earendil-works/pi/tree/main/packages/agent), [Codex](https://github.com/openai/codex), [OpenClaw](https://github.com/openclaw/openclaw) | 2027-01-02 | Installed Pi SDK options, `runAgentLoop` and native `SessionManager` APIs, old pre-Durable commits, Codex app-server daemon and OpenClaw embedded TUI backend; why Rill uses the lower-level Pi APIs for local mode. |
| [pi-hermes-memory](pi-hermes-memory/README.md) | [Package description](https://pi.dev/packages/pi-hermes-memory) | 2026-12-18 | How memory and procedures carry over between tasks and projects. |
| [@bacnh85/pi-selfskills](pi-selfskills/README.md) | [Package description](https://pi.dev/packages/@bacnh85/pi-selfskills) | 2026-12-18 | How to validate, update, and restore a Skill while protecting unrelated files. |
| [LazyPi](lazypi/README.md) | [LazyPi repository](https://github.com/robzolkos/LazyPi) | 2026-12-18 | Compare catalog entries against memory, progress, and recovery needs. |

### Terminal layout and provider selection

On 2026-12-31 the terminal review compared [Pi commands, TUI and Durable](https://github.com/earendil-works/pi/tree/main/packages), [Codex slash commands](https://github.com/openai/codex/blob/main/codex-rs/tui/src/slash_command.rs) and the [MiniMax Code composer](https://github.com/MiniMax-AI/minimax-code/tree/main/packages/tui/src/tui/shell). The installed Pi packages determine the runtime behavior.

Source reading on 2026-12-28 covered [Pi](https://github.com/earendil-works/pi/tree/main/packages) and [MiniMax Code](https://github.com/MiniMax-AI/minimax-code/tree/main/packages/tui/src/tui). Paths below are relative to each repository.

- MiniMax Code’s `packages/tui/src/tui/shell/welcome/hero.ts` chooses a wordmark by width. Under the same TUI directory, `shell/composer.ts` fits hints around the editor, `shell/workspace-status-line.ts` limits the status area and `transcript/view.ts` pads each user line before applying the background. Rill uses these layout ideas with its own SVG silhouette and Pi’s public `visibleWidth`, `wrapTextWithAnsi` and `truncateToWidth` so resizing recomputes each row.
- Under Pi’s `packages/coding-agent/src/modes/interactive/components/`, `user-message.ts` pads Markdown vertically, `assistant-message.ts` groups adjacent thinking blocks and `tool-execution.ts` accepts renderers independent of execution. The edit result already supplies the numbered lines consumed by `diff.ts`. Pi TUI’s alternate screen routes clicks to these components after scrolling. MiniMax Code’s `transcript/view.ts` keeps tool summaries close to the corresponding output.
- Pi’s `packages/coding-agent/src/modes/interactive/components/model-selector.ts` combines search and selection. Pi’s `packages/coding-agent/src/modes/interactive/interactive-mode.ts` separates provider choice from secret input and distinguishes stored keys from environment access on logout. Rill builds those interactions with the public components implemented in `packages/tui/src/components/input.ts` and `packages/tui/src/components/select-list.ts` to keep the existing terminal lifecycle.
- Pi’s `packages/coding-agent/src/core/agent-session.ts` consults model capabilities before setting reasoning. Rill uses the public helper from `packages/ai/src/models.ts` and rejects unsupported explicit choices so the footer reflects the request. Pi’s `packages/coding-agent/src/core/auth-storage.ts` locks a provider update and resolves file aliases. Rill needs to reject aliases, isolate its own credentials and publish a complete replacement atomically. The [architecture](../architecture.md#implementation-boundaries) describes the narrower writer.


## Pi ecosystem survey

The [Pi ecosystem comparison](pi-ecosystem/README.md) reads the projects below side by side on 2026-12-28: how each uses or forks Pi, how its loop, sessions, context, tools, Skills, MCP, tasks, workers, and memory work, and which mechanisms informed Rill's terminal implementation and earlier roadmap. Each project note is a source reading; the [foreground task checks](../evaluation.md#saved-task-checks) cover the installed Pi Durable package separately.

| Notes | Public source | Read | What to investigate |
|---|---|---|---|
| [Pi ecosystem comparison](pi-ecosystem/README.md) | Project notes in this folder | 2026-12-28 | Classification, dependency graph, feature comparison, reusable packages, and priorities for Rill. |
| [Pi Durable](pi-durable/README.md) | [Pi durable source](https://github.com/earendil-works/pi/tree/main/packages/durable) and [npm](https://www.npmjs.com/package/@earendil-works/pi-durable) | 2026-12-28 | Shared Harness, ownership, submissions, tasks, SQLite and public APIs verified against the local source and installed 1.12.0 declarations. |
| [oh-my-pi](oh-my-pi/README.md) | [Source](https://github.com/can1357/oh-my-pi) | 2026-12-28 | An independent Pi fork: loop, concurrent tools, compaction, MCP, subagents, memory, and Rust native layer. |
| [harness-pi](harness-pi/README.md) | [Source](https://github.com/chasey-myagi/harness-pi) | 2026-12-28 | A service runtime on `pi-ai` alone: own loop, four hook forms, view-only compaction, adapters, orchestration, and frozen donor status. |
| [Batty](batty/README.md) | [Source](https://github.com/jeffton/batty) | 2026-12-28 | A personal assistant on Pi Durable: one main conversation, durable workers, delivery, cron, receipts, and OptChat memory. |
| [Prime Agent](prime-agent/README.md) | [Source](https://github.com/PrimeIntellect-ai/prime-agent) | 2026-12-28 | A Pi fork rewritten in Rust: persistent Python REPL (RLM), Continual Harness, daemon workers, goals, and recovery. |
| [GSD Pi](gsd-pi/README.md) | [Source](https://github.com/open-gsd/gsd-pi) | 2026-12-28 | Vendored Pi with a SQLite project workflow, auto mode, per-unit sessions, worktrees, and verification evidence. |
| [Pi-Harness](pi-harness/README.md) | [Source](https://github.com/wangmiaozero/pi-harness) | 2026-12-28 | An Electron control plane around native Pi RPC or SDK: runs, traces, checkpoints, policy, and orchestration; AGPL-3.0-only. |
| [pi-agent-harness](pi-agent-harness/README.md) | [Source](https://github.com/baryonlabs/pi-agent-harness) | 2026-12-28 | A Pi package with a Korean prompt meta-skill and an old copy of Pi's subagent example; provenance and drift limits. |
| [PI-Desktop](pi-desktop/README.md) | [Source](https://github.com/vastsa/PI-Desktop) | 2026-12-28 | A desktop client split across React, Electron, Rust host-core, and a Pi SDK sidecar; LGPL-3.0. |
| [EasyMint](easymint/README.md) | [Source](https://github.com/tianemon/EasyMint) | 2026-12-28 | A Pi SDK workbench with permission modes, an OS sandbox, and the MiBo personal-agent host process. |
| [code-offline](code-offline/README.md) | [Source](https://github.com/opensecurity/code-offline) | 2026-12-28 | A Docker Compose example pairing llama.cpp with an old Pi CLI; unpinned and without a license file. |

### Background worker source reading

On 2026-12-29 the local Batty source reading covered worker ownership in `src/server/orchestration-workers.ts` and result routing and deduplication in `src/server/orchestration-delivery.ts`. The [Pi Durable background example](https://github.com/earendil-works/pi/blob/main/packages/durable/test/examples/22-subagent-background.ts) and [child task example](https://github.com/earendil-works/pi/blob/main/packages/durable/test/examples/23-child-tasks.ts) show native ownership and work across turns. Rill checks the APIs it calls against its installed declarations. [Batty source](https://github.com/jeffton/batty/tree/main/src/server).

## Additional design references

The detailed source readings of Pi, Hermes Agent, and Orca are included in their respective folders. The dates below identify the original readings. The earlier notes describe observed source and, for Orca, past runtime measurements; they do not establish test results for Rill or change its architecture. Those readings were written for an earlier research project and record its design and questions, not Rill's.

| Notes | Public source | Read | Relevance to Rill |
|---|---|---|---|
| [Pi current source reading](pi/README.md#current-source-reading) | [Pi repository](https://github.com/earendil-works/pi) and [pi-durable source and examples](https://github.com/earendil-works/pi/tree/main/packages/durable) | 2026-12-25 | Native MCP, durable execution, telemetry, evaluation, and extension boundaries. |
| [Letta Code](letta-code/README.md) and [port study](letta-code/port.md) | [Letta Code source](https://github.com/letta-ai/letta-code) | 2027-01-01 | Uses Pi AI behind a narrow local provider adapter; own backends, prompt compilation, Memory Filesystem, approvals, schedules, and recovery. Apache 2.0. |
| [MiniMax Code](minimax-code/README.md) and [technical report note](minimax-code/technical-report.md) | [Source](https://github.com/MiniMax-AI/minimax-code) and [arXiv:2612.13801](https://arxiv.org/abs/2612.13801) | 2026-12-27–28 | Pi-derived runtime and terminal, tool decisions and programmatic calls, terminal refinement and prompt suggestions, [project instructions and Skill loading](minimax-code/README.md#project-instructions-and-skills), context efficiency, Bunny work coordination, report claims checked against source, and public SDK/ACP interfaces for delegated coding. |
| [OpenClaw](openclaw/README.md) | [OpenClaw source](https://github.com/openclaw/openclaw) and [runtime change log](https://github.com/openclaw/openclaw/blob/v2026.12.21/CHANGELOG/2026.5.22.md) | 2026-12-28 | Snapshot `2026.12.21`: internalized the former Pi runtime, keeps only `pi-tui` from Pi, and separates Gateway, sessions, memory, Skills, cron, subagents, and permissions. |
| [Pi internals](pi/README.md#prior-source-reading) | [Pi repository](https://github.com/earendil-works/pi) | 2026-12-11 | Where the model adapters, agent loop, and coding tools fit. |
| [Hermes Agent](hermes-agent/README.md) | [Hermes Agent repository](https://github.com/NousResearch/hermes-agent/tree/1261676a9f96ed9251117f53439177242f39067b) | 2026-12-25–31 | One loop and its record, tool and hook checks, context and compaction, memory and recall, autonomous Skill review and curator, persistence, scheduling, and Rill comparison; the later reading covers in-place and prepared compaction, MCP hardening, cron retry, and Skill guards; the [personal assistant reading](hermes-agent/README.md#personal-assistant-mechanisms) covers bounded learning and experimental recurring-work offers. |
| [Orca](orca/README.md) and [current reading](orca/current-reading.md) | [Orca repository](https://github.com/stablyai/orca) | 2026-11-28 through 2026-12-28 | Show the result of delegated work and return unresolved questions; the current reading covers task/dispatch/worker records, unknown outcomes, recovery fences, and Pi RPC integration. |
| [OpenAI Dot, Work, and Codex](openai/README.md) | [Dot guide](https://learn.chatgpt.com/docs/dots) and [Work and Codex guide](https://help.openai.com/en/articles/20001275-chatgpt-work-and-codex) | 2026-12-16 | Separate a task from a conversation and make the resulting changes easy to inspect. |
| [Dot Activity screenshots](openai/README.md#activity-screenshots) | [Controls](https://learn.chatgpt.com/docs/dots/controls) and [Tasks and memory](https://learn.chatgpt.com/docs/dots/tasks-and-memory) | 2026-12-19 | Observe the task list and timeline, and distinguish activity, memory, and controls. |
| [Instinct](instinct/README.md) | [Product site](https://instinct.com/), [App Store listing](https://apps.apple.com/us/app/instinct-personal-assistant/id6759595676), [TechCrunch coverage](https://techcrunch.com/2026/09/28/viral-ai-agent-instinct-raises-1b-series-c-at-a-10b-valuation/) | 2026-12-24 | Follow-ups after a change, confirmation before purchases, and isolated shared chats. |
| [Alma](alma/README.md) | [Alma repository](https://github.com/yetone/alma) | 2026-12-25–31 | Memory consolidation, Skill extraction, scheduled work, and [engineering practices drawn from incidents](alma/README.md#engineering-practices-from-incident-reports); later readings cover owner-scoped memory, time provenance, recovery, external agents, and the [personal-assistant direction](alma/README.md#later-reading-2026-12-31-commit-15cd53e9c). |
| [ReAct](react/README.md) | [Yao et al., ICLR 2023](https://arxiv.org/abs/2210.03629) | 2026-12-19 | Show how observed results change the next step and what evidence supports completion. |
| [Claude-Mem](claude-mem/README.md) | [Claude-Mem repository](https://github.com/thedotmack/claude-mem) | 2026-12-25 | SQLite keyword and substring search, local embeddings, capture of past experiences, and retrieval in three steps. |
| [CoALA](coala/README.md) | [Sumers et al., TMLR 2024](https://arxiv.org/abs/2309.02427) | 2026-12-19 | Distinguish active context, past experience, retained knowledge, and reusable procedures. |
| [Agent harnesses](harness/README.md) | [SWE-agent](https://arxiv.org/abs/2405.15793), [OpenHands](https://arxiv.org/abs/2407.16741), [Anthropic engineering posts](https://www.anthropic.com/research/effective-harnesses-for-long-running-agents), [Self-Induced Livelock in LLM Agent Harnesses](https://arxiv.org/abs/2612.29384) | 2026-12-19 | Tool interfaces, checks around each step, and recovery after an interruption or a full context. Input to the [harness checks](../evaluation.md#harness-checks). |
| [Session history and tool results](context-engineering/README.md#session-history-and-tool-results) | [Pi core](https://github.com/earendil-works/pi/tree/main/packages/coding-agent/src/core), [MiniMax Code](https://github.com/MiniMax-AI/minimax-code/tree/main/packages), [Codex PR 39827](https://github.com/openai/codex/pull/39827), [Anthropic](https://www.anthropic.com/research/effective-context-engineering-for-ai-agents) | 2026-12-27 | Compaction, cache prefixes and lookup. The [personal essay on X](https://x.com/FishWoWaterA/status/2137102686830899375) was inaccessible. No claim relies on it. |
| [Context engineering](context-engineering/README.md) | [A Survey of Context Engineering for Large Language Models](https://arxiv.org/abs/2507.13334), [Anthropic engineering post](https://www.anthropic.com/research/effective-context-engineering-for-ai-agents), [Manus blog post](https://manus.im/blog/Context-Engineering-for-AI-Agents-Lessons-from-Building-Manus), [Context as an Environment](https://arxiv.org/abs/2608.21690) | 2026-12-19 | What enters the model's window on each call, what a system moves to files in a long task, and how token cost follows the shape of the context. Supports the selection rule in the [architecture](../architecture.md#trust-and-permissions) and the [harness checks](../evaluation.md#harness-checks). |

## Supporting source readings

These notes come from the same earlier research project, which designed a platform around Orca and DeepSeek Harness. They are kept as supporting evidence for the Orca reading, not as proposed runtime dependencies for Rill.

| Notes | Public source | Read | Scope |
|---|---|---|---|
| [DeepSeek Harness](deepseek-harness/README.md) | [Source](https://github.com/deepseek-ai/deepseek-harness) | 2026-11-29 and 2026-12-06 | ACP, plugins, home directory, tools, and the [historical engine check](deepseek-harness/engine-check.md). |
| [OpenMausBot](openmausbot/README.md) | [Source](https://github.com/milind-soni/OpenMausBot) | 2026-11-27 | ACP client, approval plugin, and client tests. |
| [PiBot](pibot/README.md) | [Source](https://github.com/w01fb0ss/PiBot) | 2026-11-28 | Contract packages and import boundaries. |

## Long-term memory

The [Letta follow-up](long-term-memory/letta-comparison.md) on 2027-01-01 compares [Letta's archived REST server](https://github.com/letta-ai/letta/tree/archive), [Letta Code](https://github.com/letta-ai/letta-code), the [Agent SDK](https://github.com/letta-ai/letta-agent-sdk), the [OSS UI](https://github.com/letta-ai/letta-oss-ui), and the [ACP adapter](https://github.com/letta-ai/letta-acp); it also records the MemFS v2, Git, Memory page and Memory Graph reading, including the public client graph bundle, and the desensitized [Rill Memory page screenshots](long-term-memory/rill-memory-ui/README.md).

The [Phase 4 study](long-term-memory/README.md) compares [packages and public interfaces](long-term-memory/options.md), describes the [Midi integration](long-term-memory/integration-design.md) and [personal memory design](long-term-memory/reflection-design.md) and reports a [synthetic retrieval trial](long-term-memory/evaluation.md). The following sources were read on 2026-12-31. The package comparison links each inspected distribution.

| Area | Public sources |
|---|---|
| Host and storage | [Pi Roam](https://github.com/earendil-works/pi/tree/main/apps/roam), [Durable](https://github.com/earendil-works/pi/tree/main/packages/durable), [Chord](https://github.com/earendil-works/pi/tree/main/packages/chord), [Node SQLite](https://nodejs.org/api/sqlite.html), [SQLite FTS5](https://www.sqlite.org/fts5.html) |
| Personal assistants | [Hermes](https://github.com/NousResearch/hermes-agent), [OpenClaw](https://github.com/openclaw/openclaw), [Letta Code](https://github.com/letta-ai/letta-code), [Batty](https://github.com/jeffton/batty), [Mira](https://github.com/contrueCT/mira) |
| Libraries and services | [Letta Agent SDK](https://github.com/letta-ai/letta-agent-sdk), [Mem0](https://github.com/mem0ai/mem0), [Hindsight](https://github.com/hindsightai/hindsight), [AgentMemory](https://www.npmjs.com/package/@agentmemory/agentmemory) |
| Plugin discovery | [Roam plugin registry search](https://www.npmjs.com/search?q=keywords%3Api-roam-plugin), [Roam memory search](https://www.npmjs.com/search?q=pi-roam%20memory), [Pi Hermes Memory](https://www.npmjs.com/package/pi-hermes-memory) |

## Memory benchmarks

| Notes | Public source | Read | What to test |
|---|---|---|---|
| [LoCoMo](locomo/README.md) | [Maharana et al., ACL 2024](https://aclanthology.org/2024.acl-long.747/) | 2026-12-19 | Reconstruct what happened across dated conversations. |
| [LongMemEval](longmemeval/README.md) | [Wu et al., ICLR 2025](https://arxiv.org/abs/2410.10813) | 2026-12-19 | Answer from the current facts, combine evidence across sessions, and recognize when evidence is missing. |
| [MemoryArena](memoryarena/README.md) | [He et al., ICML 2026](https://proceedings.mlr.press/v306/he26am.html) | 2026-12-19 | Use an earlier action and its outcome to choose a later action and verify the result. |
| [PrefEval](prefeval/README.md) | [Zhao et al., ICLR 2025](https://arxiv.org/abs/2502.09597) | 2026-12-19 | Apply an earlier preference in a new response without a reminder. |
| [MemCtrl](memctrl/README.md) | [Tong et al., 2026 preprint](https://arxiv.org/abs/2612.16892) | 2026-12-19 | Respect limits on what to save or use while keeping permitted information useful. |

The examples in these notes are optional research trials. Rill has no benchmark or example results from these readings. The later personal assistant has its own [acceptance scenarios](../phase.md#personal-assistant-acceptance-scenarios).

### Workline source reading

On 2026-12-29 the local source review covered [Batty's group waits](https://github.com/jeffton/batty/blob/main/src/server/orchestration-await-group.ts) and worker delivery, [Pi Durable ownership, signals and wait policies](https://github.com/earendil-works/pi/tree/main/packages/durable/src), [Bunny's assignment report fields](https://github.com/MiniMax-AI/minimax-code/blob/main/packages/shared/src/bunny-task-report.ts) and [Orca's handling of uncertain operations](https://github.com/stablyai/orca/blob/main/src/cli/orchestration/recovery/orchestration-mutation-recovery.ts). The [Rill design](../architecture.md#worklines) uses the installed Durable APIs and keeps assignment evidence separate from model claims.
