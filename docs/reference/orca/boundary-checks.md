# The import checks that hold a boundary in orca

> Historical source reading for [Orca](https://github.com/stablyai/orca), written for an earlier research project. The dates, source paths, and measurements below refer to the original reading, not a new check; Rill has not repeated them. The design described is the earlier project's, not a Rill requirement.

> How orca keeps one part of its code from importing another: the checks under `config/scripts/static-analysis/process-boundaries/`, what each reads, what it allows, where an exception is recorded, and the command that runs them. Read in the clone on 2026-11-28 at the latest head; paths are relative to the root of the `orca` repository. The design this serves is in the earlier project's architecture document, "Decoupling", and the earlier project's check is a completion criterion of the earlier project's phase plan, ticket 1.

## What the earlier project uses

**Three checks and one parser.** `check-import-boundaries.mjs` is the entry: it collects the source inventory once, runs `check-process-host-imports.mjs` and `check-compat-boundary-imports.mjs` over it, and returns the larger exit code. Both checks get every import specifier from `config/scripts/static-analysis/module-requests/static-module-specifiers.mjs`, which parses TypeScript with the compiler API and resolves import and `require` specifiers, including names built from local constants and destructuring; it can also return only runtime imports, which the `child_process` rule needs so a type-only import is not mistaken for a spawn.

**What the process-host check reads and allows.** It reads the manifest `src/packages/process-host/package.json` and the baseline `config/process-host-direct-import-baseline.txt`, then scans every source file under the repository root, `src/`, `config/`, `tests/`, `mobile/src/`, `mobile/app/` and `mobile/scripts/` (its own glob, with `node_modules`, dot directories, `dist`, `out` and `build` excluded). It fails on:

| Rule | What it catches |
|:--|:--|
| An import of `@orca/process-host` or a subpath that the manifest's `exports` does not list | Reaching into an unpublished entry |
| A relative import into `src/packages/process-host` from outside the package (the test-only `__fixtures__` corpus excepted) | Importing the package's source instead of its public entry |
| Inside the package, an import outside its own `src/`, an absolute path, or a package its manifest does not declare (a devDependency only in a test file) | The host package growing a private edge |
| A runtime `child_process` import in a production `src/` file that is not in the baseline | A second way to start a process bypassing `@orca/process-host` |
| A baseline entry for a file that no longer imports `child_process` | A stale exception that could hide a future one |
| A file that imports `child_process` at runtime and builds its own `wsl.exe` exec without calling `assertWslDistroAllowed` | The Windows subsystem distro allow-list being skipped |

**What the compatibility check reads and allows.** It reads the same source inventory and a table in its own file, `COMPAT_FOLDERS`. Each entry names a folder kept only for migration, the only files in it that may be imported, and the only files that may import them. The entries today are `src/shared/workspace-layout/old-client` (three entry files, three importers) and `src/main/remote-layout-snapshot` (two entry files, three importers). An import into one of these folders that misses the entry list fails, and an import from a file outside the importer list fails; a test-only source file is exempt. This keeps the legacy surface to a few named files, so removing the folder means changing only them.

**Where an exception is recorded.** The process-host check's exceptions are entries in `config/process-host-direct-import-baseline.txt`, one path per line, with a header that states the debt. The file is an entry ratchet: a new direct importer fails, and an entry whose file no longer imports `child_process` also fails until it is pruned, so the list can only shrink. The compatibility check's exceptions are the `COMPAT_FOLDERS` table itself — a folder, its entry files, and its importers are written where the check reads them.

**The command that runs it.** `pnpm check:import-boundaries` runs the combined check (`package.json`, `"check:import-boundaries": "bun config/scripts/static-analysis/process-boundaries/check-import-boundaries.mjs"`). The same checks can be run alone as `pnpm check:process-host-imports` and `pnpm check:compat-boundary-imports`. `config/scripts/preflight/changed-checks/run-lint.mjs` lists `check:import-boundaries` first among the steps of `pnpm lint`, and the agent's gate `pnpm check:changed` (AGENTS.md) selects the same script when a changed path is under the source roots or is the baseline (`config/scripts/preflight/changed-checks/check-changed-selection.mjs`). In CI, `.github/workflows/pr.yml` runs `bun config/scripts/static-analysis/process-boundaries/check-import-boundaries.mjs` as its "Check process-host imports" step.

**What fits the earlier project, and what does not.** What fits is the arrangement: a check that reads the tree's real imports, compares them with a declared allow-list, records each legacy exception in a baseline that may only shrink, prints every violation, and exits nonzero; and a parser shared by the checks so each rule sees the same specifiers. Ticket 1 needs exactly that shape for its own boundary — a package outside the plugins that imports a DSH package fails. What does not fit is the content: `@orca/process-host`, Electron's main and renderer processes, and the two legacy folders are orca's own boundaries; the earlier project's check names its own packages and its own forbidden import.

## Where it is in orca

| Path | What it holds |
|:--|:--|
| `config/scripts/static-analysis/process-boundaries/check-import-boundaries.mjs` | The entry that runs both checks over one inventory |
| `config/scripts/static-analysis/process-boundaries/check-process-host-imports.mjs` | The process-host rules, the source glob, and the baseline diffs |
| `config/scripts/static-analysis/process-boundaries/check-compat-boundary-imports.mjs` | The `COMPAT_FOLDERS` table and its rules |
| `config/scripts/static-analysis/module-requests/static-module-specifiers.mjs` | The shared TypeScript-API import parser |
| `config/process-host-direct-import-baseline.txt` | The recorded direct `child_process` importers, which may only shrink |
| `src/packages/process-host/package.json` | The public `exports` the check allows |
| `config/scripts/preflight/changed-checks/run-lint.mjs` | Runs `check:import-boundaries` first in `pnpm lint` |
| `package.json` | The `check:import-boundaries`, `check:process-host-imports` and `check:compat-boundary-imports` scripts |
| `.github/workflows/pr.yml` | The CI step that runs the combined check |

## How we know it holds

Read in orca's source on 2026-11-28: the three checks, the parser, the baseline file, the process-host manifest, the lint step list, the `package.json` scripts, and the CI workflow. The checks themselves were not run here, because the clone carries no installed dependencies; what they read and fail on is stated from their source.
