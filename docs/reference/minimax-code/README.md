# MiniMax Code

Read on 2026-12-28: the local checkout of [MiniMax Code](https://github.com/MiniMax-AI/minimax-code), version 0.8.5 in the root manifest. Findings below are from source inspection; Rill has not executed MiniMax Code or reproduced its performance claims.

[Source boundaries](https://github.com/MiniMax-AI/minimax-code/blob/main/docs/architecture.md) describes the path from terminal, headless CLI and ACP through local applications to session, turn and agent services. MiniMax vendors Pi source under `third_party/pi-mono` and maintains a Pi-derived TUI engine. Rill currently uses published Pi APIs instead. The private `@mavis/*` workspace packages are not independent public npm APIs.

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
