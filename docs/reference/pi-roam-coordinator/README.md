# Pi Roam Coordinator source study

Read on 2026-12-30 against `rill-agent` commit `b67370d25725dce76c585180d86fcb83f6812efe`. The study covers the Coordinator plugin, the Pi Roam 1.12.0 host it runs on, and the Rill Midi installation and upgrade path that would carry it. The [roadmap](../../phase.md#step-2--sessions-workers-and-activity) and [architecture](../../architecture.md) own product decisions; this folder records source evidence and a recommended implementation plan.

## Core conclusions

1. **Coordinator already supplies the Phase 3 Step 2 runtime.** The plugin creates a coordinated workspace with one coordinator session and ordinary child sessions as threads. The coordinator's agent starts, steers, stops, resolves and reads threads through tools; each thread is an independent session with its own worker, model, location and transcript. When a thread's run ends, the plugin stores a report and sends it into the coordinator's conversation, where it starts a new model run. Reports survive a server restart, wait while the receiving session or thread is unavailable, and carry a request ID per session and run so a retry is placed once. Rill should not build a second orchestration runtime or task database for this step.
2. **The native views cover most of the Activity requirement.** Coordinator supplies a Threads panel grouped by what each thread needs, inline question cards, a Context tab for documents, widgets and boards, report entries with links to what a thread made, and a Home list of coordinators with waiting and working counts. What it does not supply is a persisted task entity separate from a session, a per-task progress timeline, waiting between threads, an explicit uncertain-outcome state, per-file deliverable links, notifications, or stop/steer controls directly on a list row. Those gaps are listed in [activity.md](activity.md); none requires a new task store.
3. **Static compatibility with Pi Roam 1.12.0 is good, and Roam's native plugin manager supplies the lifecycle.** Coordinator declares a peer dependency on `@earendil-works/pi-roam` `^1.12.0` and requires only built-in plugins. Every imported subpath exists in the installed 1.12.0 package, and a copy of the plugin type-checks with the repository's TypeScript compiler against the installed 1.12.0 declarations. Rill's version-independent adaptation does not change any contract Coordinator imports. Midi Rill forwards native plugin install, update, switch and remove commands without an allowlist; the profile guard accepts native source links to profile copies or external local folders, and rejects other links, hard links, escapes and `.pi` entries. Native plugin checks, isolated rehearsal and backup/restore cover every installed plugin. The [Coordinator evaluation](../../evaluation.md#midi-rill-coordinator-plugin) records the original lifecycle and the [Step 2.4 evaluation](../../evaluation.md#midi-rill-general-plugin-management-and-upgrades) records the native plugin-management acceptance.
4. **Permissions remain Roam's, not the CLI's.** Coordinator threads inherit the coordinated workspace's session defaults and run with the default Roam tool set under the server account. Coordinator creates no git worktree or filesystem sandbox, and does not inherit the four Rill CLI permission modes. Threads share the workspace folder; their prompt tells code-changing threads to make their own git worktree, and the plugin creates and cleans none. Private sessions are hidden from the coordinator, but a guest or thread still receives the workspace goal in its prompt. Optional plugins such as Approvals cover only Bash commands and are not a general permission system. See [permissions-and-workspaces.md](permissions-and-workspaces.md).
5. **Order of work:** the Midi Rill lifecycle installs, backs up, checks, updates and restores the reviewed Coordinator plugin in Step 2.1. Step 2.2 verifies the main-conversation entry, real worker runs, reports and recovery through the real Web UI; its results are in the [cooperation evaluation](../../evaluation.md#midi-rill-coordinator-cooperation). Step 2.3 adds a small public-API Activity view for the status clarity, direct actions and result links the native views do not provide, while Coordinator stays authoritative for its workspaces, goal, Context and resolved history; its results are in the [Activity evaluation](../../evaluation.md#midi-rill-activity). The detailed process is in [integration-design.md](integration-design.md) and [the roadmap](../../phase.md#step-2--sessions-workers-and-activity).

## What was read and how

This was a static source study. Coordinator was not installed or enabled for the study, no model requests or browser tests were run, and the recorded Rill Midi installation and staged adaptation were inspected as files and declarations only. Tests in the Coordinator repository were read to understand intended behavior; they were not executed for this study. Step 2.1 later installed the reviewed plugin on a disposable profile, Step 2.2 ran real Coordinator threads, questions, guidance, stop, reports, browser reconnects, a server restart and lost-hook recovery through the Midi Rill Web UI with `opencode-go/deepseek-v4.1-flash`, and Step 2.3 exercised the Activity view through the Web UI with a deterministic scripted model provider. The [Step 2.1](../../evaluation.md#midi-rill-coordinator-plugin), [Step 2.2](../../evaluation.md#midi-rill-coordinator-cooperation) and [Step 2.3](../../evaluation.md#midi-rill-activity) evaluations record those runtime results. The open upstream issue on choosing a model at creation (`badlogic/pi-roam-coordinator#3`) and pull request 1 on permission-card reporting were read on 2026-12-30; the issue was avoided by configuring the parent Session defaults first and the unmerged pull request was not applied.

| Repository | Inspected revision | Version and license | Local path |
| --- | --- | --- | --- |
| [Pi Roam / Pi](https://github.com/earendil-works/pi) | `d5c6ac060b2949b62a0ff274da7e27fb10ed0cbb` (2026-12-28); release tag `v1.12.0` is `145f6b3a1f9239e82e587ad60a17290227ae1b55` | `@earendil-works/pi-roam` 1.12.0; Pi repository MIT | `/root/Code/pi` |
| [Coordinator](https://github.com/badlogic/pi-roam-coordinator) | `88d1c893d393c38d6edfe4a3d3b209a8fb2a1213` (2026-12-26) | plugin `badlogic.coordinator` 0.2.0; package `badlogic-coordinator` 0.2.0 (private); MIT | `/root/Code/pi-roam-coordinator` |
| [Projects](https://github.com/benvinegar/pi-roam-projects) | `c2d524ef68f2aff81c7c5ea6667378456095a739` (2026-12-28) | `benv.projects` 0.7.0; `@benvinegar/pi-roam-projects` 0.7.0; MIT | `/root/Code/pi-roam-projects` |
| [Automation](https://github.com/badlogic/pi-roam-automation) | `c67028500948c8c5cafb14057df8142e53a0e43c` (2026-12-25) | `badlogic.automation` 0.2.0; package `badlogic-automation` 0.2.0 (private); MIT | `/root/Code/pi-roam-automation` |
| [Approvals](https://github.com/badlogic/pi-roam-approvals) | `47f8021a68c45a46e781feae5b3eb418a4457069` (2026-12-26) | `badlogic.approvals` 0.1.0; package `badlogic-approvals` 0.1.0 (private); no license file or package license found | `/root/Code/pi-roam-approvals` |
| [Batty](https://github.com/jeffton/batty) | `45693eea02a8b61fbb0c02db8aca01ceec1680ad` (2026-12-28) | `batty2` 0.1.0; MIT | `/root/Code/batty` |
| [Orca](https://github.com/stablyai/orca) | `e3e1a0655eddd2cf929c5ee60aeb00eed7c8eed2` (2026-12-27) | 1.4.214; license file present | `/root/Code/orca` |
| [MiniMax Code](https://github.com/MiniMax-AI/minimax-code) | `83d6ef829e74471eef2ab0adfac9fad361c71967` (2026-12-18) | 0.8.5; MIT | `/root/Code/minimax-code` |
| [Ultimate](https://github.com/HazAT/ultimate/tree/477b307c49b3f5a64e1ae50f1c10d6f1a4aa5499) | `477b307c49b3f5a64e1ae50f1c10d6f1a4aa5499` (2026-12-29) | `ultimate-roam-independent` 0.1.0; MIT | `/root/Code/ultimate` |

Paths in the Coordinator pages are files at the repository root unless stated otherwise. Paths such as `plugins/sessions/contract.ts` or `src/api/v1/server.ts` are inside `apps/roam/` in the Pi repository. Coordinator's package manifest is `package.json` with `private: true`; it is not published on npm, and the README installs it from its Git repository in [its install section](https://github.com/badlogic/pi-roam-coordinator#install). Its `plugin.json` declares:

- name `badlogic.coordinator`, version `0.2.0`;
- required plugins `pi.harness`, `pi.sessions`, `pi.coding`, `pi.transcript`;
- no runtime `dependencies`; only `@earendil-works/pi-roam` as a peer and development dependency, and Biome/TypeScript as development tools;
- Node engine `>=26.15.1`.

## Documents

| Document | What it answers |
| --- | --- |
| [architecture.md](architecture.md) | Plugin facets, contracts, stored state, the call chain from dispatcher to report, and which Roam, Durable and Chord APIs Coordinator uses. |
| [worker-lifecycle.md](worker-lifecycle.md) | Dispatch, parallel work, steering, questions, stop, failure, worker crash, restart recovery, deduplication, limits and context cost. |
| [activity.md](activity.md) | The native Coordinator views, how sessions, tasks and Activity relate, a mapping table against Dot, and the remaining product gaps. |
| [permissions-and-workspaces.md](permissions-and-workspaces.md) | Workspace and session roles, shared folders, worktrees, Projects and Approvals, and permission risks in Midi Rill. |
| [integration-design.md](integration-design.md) | Compatibility with Rill Midi, plugin installation and upgrade options, the minimum Rill adapter, and acceptance checks. |

## Evidence labels

- **Source** means the behavior is implemented in the cited file and function. Tests may show intended coverage, but were not run for this study.
- **Static** means a declaration, export map, manifest or type check establishes the claim for the recorded versions without executing the plugin.
- **Inference** means the code supports the conclusion, but the path was not exercised here.
- **Unverified** means the behavior depends on a running server, a model, a browser or production data and remains to be checked during implementation acceptance.
- **Acceptance** means the behavior was observed in the disposable real Web UI and model runs recorded in [the cooperation evaluation](../../evaluation.md#midi-rill-coordinator-cooperation).
