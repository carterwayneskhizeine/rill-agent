# Plugins, instructions and Skills

[Repository roots and date](README.md#roam-extensions) · [Published contracts](public-interfaces.md)

## One lifecycle for seven repositories

All seven contain `plugin.json`, `plugin.ts`, `contract.ts`, `server.ts`, `worker.ts` and `web.tsx`. The manifest identifies the plugin and any required plugins. `plugin(name)` builds typed names and contracts. A default `defineFacet` export sets up contributions on its host. A contract describes how callers reach an object. The facet implements or consumes it. A plugin can use another plugin's contract without declaring it as a hard startup requirement.

```mermaid
flowchart TD
  Source[Folder, Git or npm source] --> Check[Manifest, peer range and policy]
  Check -->|admitted| Select[Select plugins and check requirements]
  Check -->|refused| Report[Report source or plugin problem]
  Select --> S[Server facet]
  Select --> W[Worker facet]
  Select --> U[Web facet]
  S --> L[Prompt plugin looks up the session location]
  L --> A[Instruction files]
  L --> K[Discover and watch Skill roots]
  K --> F[Parse descriptions and filter offers]
  F --> W
  A --> W
  W --> P[Render prompt sections]
  U -->|explicit mention| X[Expand selected Skill]
  X --> W
```

- Follow [upstream's author guide](https://github.com/earendil-works/pi/blob/main/apps/roam/docs/writing-plugins.md). Review the source and dependencies before trusting any facet. Use `pi-roam plugin check <folder> --json` for a checkout. With the intended server running, use `plugin install <source>` with its GitHub repository URL from the ledger, a reviewed folder or a verified `npm:` source. Use the explicit profile for commands targeting the server. The presence of a package name does not establish npm publication.
- `src/plugin-manifest.ts` checks plugin identity. `src/plugin-sources/{source,versions,staging,publication}.ts` handle sources, semver selection, staging and publishing. `src/{plugin-switches,required-plugins,plugin-selection}.ts` account for name conflicts, admin rules and dependencies. The mandatory set includes sign-in, chrome, things, host bridge, control and runner. A missing required facet can block startup. Check effective state, including errors, after any change.
- Use `plugin list` for actual plugins, `plugin sources` for provenance and `plugin check-updates` for candidates. `plugin off/on` changes activation subject to requirements. `plugin update <source>` updates a managed source, `retry` retries a failed one, `remove` detaches the source. For a folder, maintain its dependencies separately and use `apply` after edits. See `src/source-command.ts`, `src/accepted-installs.ts` and `docs/plugins.md`. Removing a kind can leave unavailable rows. External files, drivers, worktrees and browser state need their own retention review (`docs/data.md`).

## Managed plugin installation

On the inspected Pi Roam 1.12.0 release, a Git plugin source installs through the running server with `pi-roam plugin install <source> [--yes]`. Roam accepts Git, npm, local-folder and multi-plugin sources. It resolves a pinned request such as `git:https://github.com/badlogic/pi-roam-coordinator@88d1c893d393c38d6edfe4a3d3b209a8fb2a1213` to the source key `git:github.com/badlogic/pi-roam-coordinator`, fetches the commit into `plugin-copies/<copy>/package`, writes the private `.pi-roam-copy` marker and `copy.json` record, and publishes a direct-child symbolic link in `plugin-sources/` whose name is the deterministic `<kind>-<slug>-<13-base32-sha256>` form. A local folder source is linked directly rather than copied. `plugin update <source>` on a pinned commit reports `nothing to update`; `plugin remove <source>` detaches the source link while a copy can remain until a later server start sweep. `plugin on|off <plugin>` writes a switch row in the server store (`pi.plugin-state.store:pi.plugin-state.switches`) that survives a restart and a later reinstall. `plugin list --json` reports each plugin's origin, state, requirements and switch; `plugin sources --json` reports its source key, label and pinned artifact. `plugin check`, `check-updates`, `retry` and top-level `apply` complete the native lifecycle; the native Web plugin manager uses the same source and switch records.

Midi Rill forwards these commands to its staged upstream executable with `--dir <profile>` and the profile environment, preserving native previews, confirmation, dependency checks, errors and exit status. Before a mutation it takes the Rill lifecycle lock; after a native command that reports pending restart work it restarts a systemd-managed service through `systemctl --user` or a terminal-started instance through Roam. There is no Rill allowlist, catalog, private registry or source restriction. The launcher checks the native profile layout: `plugin-sources/` may contain direct-child symbolic links to profile `plugin-copies/` or external local plugin folders, `plugin-copies/` may contain the copy trees and package-manager links Roam creates, and all other profile links, hard links and `.pi` entries fail closed. An older `.rill-managed-plugins.json` is renamed to `.rill-managed-plugins.migrated.json` once the native link exists, preserving Coordinator's source, state and data. Backup preserves internal links relative to the restored profile and records external local-folder links without copying or following them; restore reports whether each external folder is available. The [architecture](../../architecture.md#managed-roam-plugins) owns the boundary, the [CLI guide](../../cli.md#roam-plugins) owns commands and security, and the [Coordinator evaluation](../../evaluation.md#midi-rill-coordinator-plugin) records the original native behavior.

## What the release declarations establish

For each checkout, a temporary TypeScript AST scan collected named imports from `@earendil-works/pi-roam/*` in TypeScript and TSX outside top-level tests, demos and scripts. It matched each subpath to the published export map and each original symbol name to the module's declaration exports. Resolving star exports required declarations from `pi-schema`, `pi-ai`, `pi-durable` and `chord` at the release's versions. Counts are distinct subpaths and distinct (subpath, imported name) pairs. **All listed names resolved.** This checks neither signatures nor actual JS loading, dynamic imports, permissions, data migrations or execution.

| Plugin ID and manifest version | Roam peer range | Explicit `requires` (omit `pi.` prefix) | Paths / names |
| --- | --- | --- | --- |
| `badlogic.coordinator` 0.2.0 | ^1.12.0 | harness, sessions, coding, transcript | 21 / 230 |
| `badlogic.automation` 0.2.0 | ^1.11.0 | harness, sessions, coding | 10 / 119 |
| `rolandkakonyi.browser` 0.1.0 | ^1.10.0 | harness, sessions, transcript, files, environments | 13 / 97 |
| `badlogic.mac-cu` 0.5.1 | ^1.11.0 | harness, sessions, environments | 14 / 142 |
| `benv.projects` 0.7.0 | ^1.12.0 | none declared | 18 / 189 |
| `badlogic.approvals` 0.1.0 | ^1.11.0 | none declared | 5 / 42 |
| `badlogic.gondolin` 0.1.0 | ^1.11.0 | none declared | 13 / 121 |

The ledger links are for reading. For installation use the repository root URL without the GitHub tree suffix. A Git request without a ref follows remote HEAD, while an npm request without a selector asks for latest (`src/plugin-sources/{source,registry}.ts`). Check Git and npm availability separately, particularly with the terminal installer described in `docs/install.md`.

The ranges come from each `package.json`. Only Browser and Gondolin list ordinary production dependencies here. Browser and Coordinator set `private: true` in their package manifests. The badlogic Browser fork retains the original plugin ID, so select only one copy ([developer notes](https://github.com/badlogic/pi-roam-browser#readme)). Automation's inspected head is two commits beyond its v0.2.0 tag and its `CHANGELOG.md` places the schedule-to-thing conversion under Unreleased. Browser's head is twenty commits beyond v0.1.0. Record the resolved Git commit even when the manifest version stays the same.

Peer satisfaction is one check. For example Projects imports coding and transcript registries without a manifest requirement. A plugin expecting those contributions can lose functionality on a reduced server.

## Behavior and adoption decisions

**Coordinator.** `contract.ts` defines a coordinated workspace. `server.ts` provides defaults and a coordinator, `own-session.ts` makes real session workspaces and `store.ts` records workspaces, notes and reports. `worker.ts` contributes scoped prompt sections and tool and generation hooks. `tool-names.ts` includes start, tell, look, answers, read, message, stop, resolve and note. `reports.ts` reads final answers and sends a report to the coordinating chat with an ID derived from session and run. `web.tsx`, `app.tsx` and `report-entry.tsx` expose the workspace and reports. The [role matrix](https://github.com/badlogic/pi-roam-coordinator#who-sees-and-does-what) distinguishes viewers from participants and excludes private sessions from coordinator visibility. Check caller access, removal and stopped runs before showing success. Use one selected coordinator conversation, retain the report reference and verify the claimed result. Check its prompts against Rill's delegation policy. No separate credential store was evident in this flow. [Coordinator source study](../pi-roam-coordinator/README.md) has the full call chain, worker lifecycle, Activity coverage and Midi Rill integration plan.

**Automation.** `contract.ts` exposes a schedule thing and switchable tools. `server.ts` and `store.ts` maintain a table and arm one timer from the earliest due rows. `old-schedules.ts` handles older records. `worker.ts` and `tools.ts` expose schedule, list, change, pause, resume, run and remove. `web.tsx` contributes a coding rail section and settings. `slots.ts` gives a minimum recurring interval of 15 minutes and coalesces missed slots into one run. `runs.ts` resolves the current session at delivery, skips archived sessions and submits to the current main with a per-slot request ID. The thing's access rules protect changes. A successful submission cannot prove an answer or external delivery. Store follow-up criteria in Rill and check evidence after the turn. No dependency on Coordinator is declared.

**Browser and Computer Use.** Both register session UI through `web.tsx`, expose tools from `worker.ts` and resolve capabilities through server objects. Browser's `contract.ts` declares the Browser remote. Computer Use keeps desktop and system rows in `tabs-store.ts` and sign-in lifetimes in `sign-in-lives.ts`. Their [execution and access paths](browser-and-computer-use.md) and [machine-local data](storage-and-profile.md) require separate qualification.

**Projects.** `contract.ts` and `server.ts` keep `ProjectKind` state including goal, notes, plan, memory, pins and output views with the project. `worker.ts` installs tool hooks and `thingHarness`. `web.tsx` contributes coding rail actions, sections and session parts. `src/agents/prompt.ts` asks agents to delegate heavily, make worktrees and open PRs. `src/agents/worktrees.ts` runs shell, Git and optionally `gh` on the selected machine. `src/pull-requests/watch.ts` reports lookup failures and sends keyed PR changes with `SessionControl`. Use a dedicated Git identity, explicit repository permissions and a separate project scope. Keep it off the personal conversation until worktree paths and conflicting delegation rules are resolved. Project memory has a different audience from personal memory.

**Approvals.** `server.ts`, `rules-settings.tsx` and `web.tsx` expose rules. `worker.ts` contributes `HarnessPlugins` and a `ToolTask.beforeTool` hook restricted to bash. It can block, ask through a session request, sleep for the answer and reject a changed command. `rules.ts` gives deny precedence over ask and allow. This cannot contain arbitrary programs, network calls, MCP or native input. Check distribution rights before shipping this repository.

**Gondolin.** `server.ts` contributes `MachineHosts`, `worker.ts` contributes `MachineEnvs` and `web.tsx` exposes settings. `store.ts` records settings, tokens and VMs. `runtime.ts`, `image.ts` and `network.ts` manage the runtime, image and network policy. Dependencies include Gondolin and its own pi-env version. Its [host matrix](https://github.com/badlogic/pi-roam-gondolin#readme) requires Linux KVM or macOS virtualization, with QEMU on some architectures. Its network policy passes host lists and per-host secret placeholders to HTTP hooks with internal ranges blocked. Verify image provenance, mounts, secrets and network restrictions before enabling. Refuse unavailable isolation instead of silently executing on the host.

## Native instructions and Skills

All paths below are in `plugins/prompt/` and describe the upstream defaults. When `PI_ROAM_DISCOVERY` is present, the staged patch replaces the root lists, instruction names and watch targets before these steps run; without it, upstream behavior is unchanged. [Rill's project access policy](project-access.md) and the [patch guide](../../../patches/pi-roam/adaptation/README.md) record the approved roots and maintenance.

1. `agents-files-found.ts` and `project-context.ts` consider the server's `~/.config/pi`, the execution machine's corresponding folder when different, then ancestors from filesystem root to working folder. The filename order is `AGENTS.override.md`, `AGENTS.md`, `AGENTS.MD`, `CLAUDE.md`, `CLAUDE.MD`. Shared real paths are accounted for. Switches govern inclusion in the prompt, but the warm-up reads and watch targets do not consult them. Instructions become prompt sections per file.
2. `skills-found.ts` enumerates working-folder `.pi/skills`, `.agents/skills` from the working folder up to the nearest Git root or filesystem root, then machine-user `~/.config/pi/skills` and `~/.agents/skills`. It distinguishes loose Markdown placement, resolves paths, reads candidate text and uses `skill-file.ts` for front matter. A `SKILL.md` without a description is skipped. Discovery already reads files to learn their metadata.
3. `skills-object.ts` watches roots and linked targets. `skills-held.ts` follows the current location. `offered.ts` applies switches before keeping the first entry of each name. An enabled project entry wins over a user entry. `skills-section.ts` offers names, descriptions and paths, subject to invocation settings. `skill-mention.ts` and `skill-expansion.ts` support explicit selection and reading the body. `templates-found.ts` discovers prompt templates separately.

The native parser, watches and expansion are kept. A visibility switch applied after reading a file cannot enforce the profile boundary, so the staged patch reads one discovery policy before any path or watch is built instead of filtering offered results. `wrapSection` only reshapes an already rendered section. The [project access policy](project-access.md) describes the result and the [patch guide](../../../patches/pi-roam/adaptation/README.md) lists the changed files.
