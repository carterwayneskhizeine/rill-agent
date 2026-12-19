# LazyPi

[LazyPi](https://github.com/robzolkos/LazyPi) is an installer for Pi, published as the npm package `@robzolkos/lazypi`. One command installs Pi itself and a curated catalog of community packages through `pi install`. The installer provides `status`, `update`, `remove`, and `doctor` commands for managing or repairing the settings.

The installer is a distribution example for a [Pi experiment](../../phase.md#later-exploration). Its catalog offers an idempotent installation path and explicit repair commands.

## Catalog entries to investigate

| Rill concern | Catalog entries | What to investigate |
|---|---|---|
| [Memory files](../../architecture.md#portable-memory-files) | `pi-memory-md` | Project and global scopes, and whether a user can inspect and correct the source of an entry. |
| [Subagent delegation](../../behavior.md#recovery-and-delegation) | `pi-subagents` | Whether a subagent can be restricted to read-only tools for an independent review. |
| Planning and change review ([coding workflow](../../behavior.md#coding-workflow)) | `@devkade/pi-plan`, `plannotator`, `pi-slopchop`, `pi-simplify` | Whether a plan, annotation, or review finding reaches the next prompt unchanged. |
| [Task progress](../../behavior.md#activity) | `@tintinweb/pi-tasks` | Where progress is stored and whether a resumed session reads it. |
| Autonomous loops | `pi-autoresearch`, `@tmustier/pi-ralph-wiggum` | What stops a loop, and whether its results can be checked against a saved record. |
| Usage and cost records ([evaluation protocol](../../evaluation.md#reporting-results)) | `@tmustier/pi-usage-extension`, `@juanibiapina/pi-powerbar` | Whether per-run numbers can be exported for the report. |
| Long-running commands ([recovery](../../behavior.md#recovery-and-delegation)) | `pi-interactive-shell` | Whether an interrupted overlay leaves an uncertain result Rill must inspect. |
| Ask-user authorization ([authorization](../../behavior.md#authorization)) | `pi-ask-user` | Whether an answer is recorded with the session for later inspection. |
| Model provider ([Pi internals](../pi/README.md#prior-source-reading)) | `@saccolabs/pi-claude-cli` | Whether Claude CLI auth works as a Pi provider without extra configuration. |

Other entries in the catalog include `pi-web-access`, `pi-add-dir`, `pi-prompt-template-model`, `pi-raw-paste`, `pi-btw`, `@juanibiapina/pi-extension-settings` (a powerbar dependency), `@every-env/compound-plugin` (requires Bun), and themes.

## What the catalog lacks

- No package maintains learned Skills. Creation, verified revision, retained history, and restore are the gap [pi-selfskills](../pi-selfskills/README.md) targets and the catalog does not cover.
- The catalog lacks a package for recording which project checks ran and how they ended, evidence needed for a [coding comparison](../../evaluation.md#coding-research).
- Some entries carry legacy or pinned sources. A trial needs to compare the catalog's sources with current upstream packages.

## Questions for a trial

- Install one category into a disposable environment with `--only` and read what `pi install` writes. Does an idempotent rerun leave the settings unchanged?
- Compare the installer's `status` and `doctor` output with what Pi itself reports. Which one notices a package removed outside the installer?
- Do the pinned catalog versions still match what the upstream packages publish?

The [reference index](../README.md) records the evidence and reading date.
