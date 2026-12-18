# LazyPi

[LazyPi](https://github.com/robzolkos/LazyPi) is an opinionated installer for Pi, published as the npm package `@robzolkos/lazypi`. One command installs Pi itself and a curated catalog of 24 community packages through `pi install`; `status`, `update`, `remove`, and `doctor` read and repair Pi's settings files. The mapping below reads the catalog at upstream commit `99304f4` (2026-12-03). Nothing from it has been installed or tested for Rill.

The installer is also a distribution reference for [Rill's package](../../architecture.md#the-pi-package): an idempotent catalog with explicit repair commands, rather than a single bundle.

## Catalog entries relevant to the phases

| Rill concern | Catalog entries | What to investigate |
|---|---|---|
| Memory and preferences ([Phase 3](../../phase.md#phase-3--memory-and-context)) | `pi-memory-md` | Project and global scopes; whether an entry keeps the source a user can inspect and correct. |
| Subagent delegation ([Phase 4](../../phase.md#phase-4--autonomous-work-recovery-and-subagents)) | `pi-subagents` | Whether a subagent can be restricted to read-only tools for an independent review. |
| Planning and change review ([coding workflow](../../behavior.md#coding-workflow)) | `@devkade/pi-plan`, `plannotator`, `pi-slopchop`, `pi-simplify` | Whether a plan, annotation, or review finding reaches the next prompt unchanged. |
| Task progress ([what persists](../../architecture.md#what-persists)) | `@tintinweb/pi-tasks` | Where progress is stored and whether a resumed session reads it. |
| Autonomous loops ([Phase 5](../../phase.md#phase-5--repeatable-evaluation)) | `pi-autoresearch`, `@tmustier/pi-ralph-wiggum` | What stops a loop, and whether its results can be checked against a saved record. |
| Usage and cost records ([evaluation protocol](../../evaluation.md#reporting-results)) | `@tmustier/pi-usage-extension`, `@juanibiapina/pi-powerbar` | Whether per-run numbers can be exported for the report. |
| Long-running commands ([Phase 1](../../phase.md#phase-1--daily-coding-in-pi)) | `pi-interactive-shell` | Whether an interrupted overlay leaves an uncertain result Rill must inspect. |
| Ask-user authorization ([authorization](../../behavior.md#authorization)) | `pi-ask-user` | Whether an answer is recorded with the session for later inspection. |
| Model provider ([Pi internals](../pi/README.md#prior-source-reading)) | `@saccolabs/pi-claude-cli` | Whether Claude CLI auth works as a Pi provider without extra configuration. |

The remaining entries — `pi-web-access`, `pi-add-dir`, `pi-prompt-template-model`, `pi-raw-paste`, `pi-btw`, `@juanibiapina/pi-extension-settings` (a powerbar dependency), `@every-env/compound-plugin` (requires Bun), and three theme packages — have no direct role in the current phases.

## What the catalog lacks

- No package maintains learned Skills. Creation, verified revision, retained history, and restore are the gap [pi-selfskills](../pi-selfskills/README.md) targets and the catalog does not cover.
- No package records which project checks ran and how they ended, the evidence [Phase 1](../../phase.md#phase-1--daily-coding-in-pi) requires from an extension.
- Three catalog entries carry legacy or pinned sources, so a trial must pin and verify against upstream.

## Questions for a trial

- Install one category into a disposable environment with `--only` and read what `pi install` writes. Does an idempotent rerun leave the settings unchanged?
- Compare the installer's `status` and `doctor` output with what Pi itself reports. Which one notices a package removed outside the installer?
- Do the pinned catalog versions still match what the upstream packages publish?

The [reference index](../README.md) records the evidence and reading date.
