# MiniMax Code

Read on 2026-12-28: the local checkout of [MiniMax Code](https://github.com/MiniMax-AI/minimax-code), version 0.8.5 in the root manifest. Findings below are from source inspection; Rill has not executed MiniMax Code or reproduced its performance claims.

[Source boundaries](https://github.com/MiniMax-AI/minimax-code/blob/main/docs/architecture.md) describes the path from terminal, headless CLI and ACP through local applications to session, turn and agent services. MiniMax vendors Pi source under `third_party/pi-mono` and maintains a Pi-derived TUI engine. Rill currently uses published Pi APIs instead. The private `@mavis/*` workspace packages are not independent public npm APIs.

## Public packages

The public npm registry and SDK source were checked on 2026-12-28.

| Package | Interface |
|---|---|
| [@minimax-ai/code](https://www.npmjs.com/package/@minimax-ai/code) | The bundled `mcode` CLI, not a standalone agent-loop library. |
| [@minimax-ai/code-sdk](https://www.npmjs.com/package/@minimax-ai/code-sdk) | A TypeScript client that starts or resumes a thread and receives streamed events. It invokes `mcode exec` rather than running an imported agent loop in the caller's process. See the [SDK README](https://github.com/MiniMax-AI/minimax-code/blob/main/packages/code-sdk/README.md) and [arguments](https://github.com/MiniMax-AI/minimax-code/blob/main/packages/code-sdk/src/args.ts). |
| [@minimax-ai/code-acp](https://www.npmjs.com/package/@minimax-ai/code-acp) | The ACP launcher for the same CLI. |

Registry requests for `@mavis/harness`, `@mavis/agent-core`, `@mavis/agent-tools`, `@mavis/agent-runtime`, and `@mavis/local-runtime-v2` returned HTTP 404. The source manifests mark these as private workspace packages and depend on other workspace packages. Bunny is part of local-runtime-v2, not a separately published library. None of the public packages were installed or executed for this reading.

## Source reading map

Paths in this table are relative to the MiniMax Code repository.

| Area | Source | Question for Rill |
|---|---|---|
| Pi reuse | [Patch ledger](https://github.com/MiniMax-AI/minimax-code/blob/main/third_party/pi-mono/MINIMAX_CHANGES.md), [TUI baseline](https://github.com/MiniMax-AI/minimax-code/blob/main/packages/tui/src/tui/engine/BASELINE.json) | Which changes are needed by the host, and which can be avoided by using the current public API? |
| Terminal | [Runtime event flow](https://github.com/MiniMax-AI/minimax-code/blob/main/packages/tui/src/tui/controller/runtime/runtime-event-flow.ts), [input flow](https://github.com/MiniMax-AI/minimax-code/blob/main/packages/tui/src/tui/controller/interaction/input-flow.ts) | How do terminal state and persisted turn outcomes stay consistent after interruption? |
| Tool decisions | [Rule model](https://github.com/MiniMax-AI/minimax-code/blob/main/packages/local-runtime-v2/src/service/permission/rules/rule-model.ts), [permission facade](https://github.com/MiniMax-AI/minimax-code/blob/main/packages/local-runtime-v2/src/service/permission/decision/facade.ts) | How does code distinguish a current grant from an operation that needs a decision? The facade also supports a hosted classifier; Rill does not need that service. |
| Harness | [Agent host](https://github.com/MiniMax-AI/minimax-code/tree/main/packages/harness/src/agent-host), [Pi turn runner](https://github.com/MiniMax-AI/minimax-code/tree/main/packages/agent-core/src/pi-turn-runner) | How do context, completion, cancellation, tool effects and provider failures interact? |
| PTC | [Programmatic tool-call contracts](https://github.com/MiniMax-AI/minimax-code/blob/main/packages/agent-core/src/tools/ptc.ts), [PTC execution](https://github.com/MiniMax-AI/minimax-code/tree/main/packages/harness/src/agent-host/execution/ptc) | Can several tool results be processed inside a bounded program without adding their full contents to the model's context? Preserve child-call outcomes and the original tool checks. |
| Bunny | [Workline service](https://github.com/MiniMax-AI/minimax-code/blob/main/packages/local-runtime-v2/src/service/bunny/orchestration/workline.service.ts), [working state](https://github.com/MiniMax-AI/minimax-code/tree/main/packages/local-runtime-v2/src/service/working-state) | How should a main conversation track distinct goals, linked sessions, verified results and unfinished work without loading every transcript? |

The [technical report](https://arxiv.org/abs/2612.13801) compares eight coding harnesses on 230 tasks using the same model checkpoint and reports quality, token use and coordination costs. The reported results are the authors' evaluation, not Rill's measurements. The repository also includes English and Chinese PDFs under `docs/`.

The [license status](https://github.com/MiniMax-AI/minimax-code/blob/main/LICENSE-STATUS.md) identifies MIT for default first-party code and separate terms for third-party components, including Apache-2.0 for its sandbox fork. Retain applicable notices if source is ever reused. The [Rill roadmap](../../phase.md) owns all implementation decisions.

## Terminal refinement reading

The terminal refinement notes below come from the local checkout of MiniMax Code at `v0.8.5` (commit `83d6ef82`, 2026-12-18). The step was described against `mcode 0.9.2`; this reading did not inspect upstream changes between 0.8.5 and 0.9.2. Paths are relative to the MiniMax Code repository.

| Topic | Source | Observed behavior | Rill's own implementation |
|---|---|---|---|
| Startup and brand | `packages/tui/src/tui/shell/welcome/component.ts`, `welcome/design.ts`, `welcome/hero.ts`, `shell/layout-policy.ts` | Wide, stacked and compact welcome frames; block wordmark in full, medium and micro widths; rotating tips and changelog/news sections with a `/changelog` label; account notice. | `brand.ts` renders a concise Unicode block mark based on Rill's own logo, the real package version and two shortcut lines. Narrow terminals use one compact line. There are no tips rotation, account notice, changelog or invented update notice. |
| Composer and status | `packages/tui/src/tui/shell/composer.ts`, `shell/chrome.ts`, `shell/status-line-items.ts` | Composer draws `› ` and a header row; empty-editor placeholder can show a suggested message. The status rail uses workspace with home shortened to `~`, git context, model and reasoning, context window or remaining percent depending on available data, and permission mode. | The footer separately shows workspace, branch, permission scope, session ID, model, supported reasoning levels, context-window and input-budget percentages, tools, previous-turn tokens/elapsed/speed, and suggestion state. Rill does not claim a permission the launch did not grant; missing model metadata produces `unknown`. Git reads use a few fixed read-only commands. |
| Suggestion display and input | `packages/tui/src/tui/features/composer/prompt-suggestion.ts`, `controller/interaction/input-flow.ts` | A store holds a suggestion per session and turn. Results after a newer turn, rewind or deletion are refused. Tab fills the visible suggestion only when the composer can accept it and otherwise keeps completion behavior. The accepted text stays editable; sending it reports whether it was edited. | `chat-view.ts` shows a suggestion only while idle with an empty editor and no selector, and fills it on Tab without sending. Manual path, multiline input and slash completion remain untouched. Scope invalidation and session/turn checks reject stale results. Rill has no analytics, rewind or metrics hooks. |
| Suggestion request | `packages/harness/src/agent-host/runner/prompt-suggestion/recent-context.ts`, `prompt-suggestion-policy.ts`, `prompt-suggestion-service.ts`, `captured-completion.ts`, `packages/config/src/prompt-suggestion-config.ts` | One separate completion after a committed turn: recent turns (last three), plain user and assistant text, tool output omitted, bounded per-message and transcript sizes. No tools or system prompt. At most two concurrent requests, a bounded cache with TTL, remote kill switch and sampling, local enabled preference, and 120-character answer validation. It follows the main turn's thinking level and leaves output uncapped so thinking cannot cut off the answer. | Rill's `suggestion.ts` uses the last three turns with per-message and transcript bounds, a 1,800-token input estimate cap, a 1,024-token output cap and a 6-second timeout. It runs after the turn lock is released, uses the selected model through the existing adapter, rejects malformed, long or stale answers, and reports its tokens separately. There is no remote policy, cache, background queue or telemetry; `--no-suggestions` and `/suggestions off` are the local switches. On a reasoning model, the output cap includes internal reasoning, so a suggestion can fail silently or use more tokens. |

Rill did not adopt MiniMax's permission rule store, approval classifier or per-call approval UI. Its terminal grants remain launch flags using the shared workspace tool factories and restrictions described in the [CLI guide](../../cli.md#workspace-tools).

## Project instructions and Skills

Read on 2026-12-28. The local MiniMax Code source in `packages/local-runtime/src/project/instructions.ts` reads the workspace root `AGENTS.md` within a 32 KiB UTF-8 budget. `packages/agent-modules/skills/src/registry.ts` maintains a Skill catalog with scope precedence, diagnostics, cached file metadata and directory watchers. `packages/harness/src/agent-host/tools/agent-skill-preload.ts` uses the same Skill reader for preload and tool calls.

MiniMax records which Skills a conversation has loaded and can use that record to enable tools or preload instructions again. [Rill’s Skill tool](../../../packages/agent/src/skill-tool.ts) tracks loaded names for one turn to avoid repeating a body and to check resource requests. Loading a Skill grants no additional tools. MiniMax serves as a source reference only.

## Local MCP tools

MiniMax Code’s [MCP module](https://github.com/MiniMax-AI/minimax-code/tree/main/packages/agent-modules/mcp/src/runtime) pools SDK connections and manages transport and name assignment. Its stdio adapter starts with the host environment and merges server settings. The [local runtime service](https://github.com/MiniMax-AI/minimax-code/tree/main/packages/local-runtime-v2/src/service/mcp) resolves project and session configuration and maps server tools to runtime names.

Rill uses [Pi’s standalone client](../pi/README.md#local-mcp-client) with a fresh process per turn, one launch configuration and a small explicit environment. This costs one handshake and discovery per turn and leaves no idle server to manage across sessions.
