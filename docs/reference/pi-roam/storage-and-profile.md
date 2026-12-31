# Isolating the Rill profile

[Product requirement](../../architecture.md#rill-data-directory) · [Source ledger](README.md#roam-extensions)

**Deployment gate.** Normal Rill operation must never consult `~/.pi` or a project's `.pi`, even as a fallback. Separately installed Pi credentials, settings and state must remain independent. A private server directory solves only the first part of the path problem. No general `ROAM_HOME` override was found in the inspected resolution code.

## Profile layout

```mermaid
flowchart TB
  R[Owner home / .rill] --> Old[Existing terminal files and runtime.sqlite]
  R --> D[roam directory passed to CLI]
  R --> K[Sibling file vault key directory]
  R --> M[Portable private knowledge]
  R --> H[Dedicated process home and caches]
  D --> C[pi.json and plugin sources]
  D --> S[(Server store)]
  D --> W[(Worker stores by session)]
  D --> B[Browser profiles on server]
  S -.->|encrypted values need key| K
  P[Rill server plugin] --> M
  P -->|references only| S
  Remote[Each execution machine] --> A[Explicit machine state and approved file roots]
```

Choose the owner's absolute `~/.rill/roam` before changing the child's environment. Keep the parent private. Never point `--dir` at the existing `~/.rill` itself. Its data would mix with the terminal's, and the default vault key would land outside the Rill root.

Roam's native plugin source manager stores installed plugin content under `D/plugin-copies/<copy>/package` and one symbolic link per source under `D/plugin-sources/<link>`. Midi Rill keeps its link refusal everywhere else and accepts the native layout in only those two top-level entries: `plugin-sources/` may hold direct-child symbolic links to a copy inside the same profile or to an external local plugin folder, and `plugin-copies/` may hold Roam's created copy trees and package-manager links. Every other profile link, hard link, `.pi` entry and special file is still refused. Roam's source links, copy markers and switch tables are authoritative; Rill keeps no private plugin registry. An older `.rill-managed-plugins.json` is renamed to `.rill-managed-plugins.migrated.json` once the native link exists. Backups preserve internal links relative to the backup profile, record external local-folder links without following or copying them, and report a missing external folder on restore. The [architecture](../../architecture.md#managed-roam-plugins) owns this rule and the [plugin management evaluation](../../evaluation.md#midi-rill-general-plugin-management-and-upgrades) records the original link cases.

## What is configurable

| Owner | Observed behavior | Rill action |
| --- | --- | --- |
| Server | `src/files.ts` `dirsOf` and `inOneDirectory` set config, data and state to `D` with `--dir D`. Cache is `D/cache`, log `D/logs/server.log`, plugin root `D/plugins`, managed sources and copies `D/plugin-sources` and `D/plugin-copies`. | Supply an absolute `D` to every command addressing this instance. Compare `paths --json` with the intended paths. Avoid `list` as a discovery mechanism because `pis()` scans system Pi locations. |
| Named Pi | `--pi` defaults to `default`. `src/files.ts` and `packages/env/src/paths.ts` use Linux XDG config under `pi/server/<name>` and data/state/cache under `pi/pis/<name>`, plus a shared config plugin root. macOS uses `~/.config/pi` and Library locations. Windows uses profile config and LocalAppData. | Use `--dir` even with a dedicated home. Check the OS policy layer in `src/config/{places,observation}.ts`, including `/etc/pi`, managed Mac settings or Windows registry. A conflicting admin policy blocks deployment. |
| Runtime | `src/server.ts` opens `D/server/store.sqlite`. `plugins/runner/local-runner.ts` and `src/worker.ts` use `D/workers/<session>/store.sqlite`. `plugins/harness/runtime.ts` shares the worker store with Durable. | Keep sign-ins, workspaces, credentials, schedules, plugin tables and conversation records under Roam management. Never attach Rill's terminal database to these stores. |
| Vault | `plugins/secrets/file-vault.ts` `fileVaultKeyPath` derives `dirname(D)/.<basename>.secrets-key-<hash>/key`. [Vault documentation](https://github.com/earendil-works/pi/tree/main/apps/roam/plugins/secrets) excludes keys from backups and offers macOS Keychain. | With this layout the file key is under `~/.rill/.roam.secrets-key-…/key`. Protect and recover it separately. Preserve permissions and vault identity. Keep staging keys independent. |
| Provider access | `plugins/providers/{stored-credential,key-commands}.ts` use Secrets or execute commands. `plugins/shell-env/login-shell-env.ts` can read login environment settings. `plugins/ssh/config-hosts.ts` looks in the account's SSH configuration. | Authorize new credentials explicitly. Midi Rill passes the launching process's environment to Roam, its workers and child tools and overrides only the private profile paths, temporary storage, compile cache and discovery policy; the [architecture](../../architecture.md#rill-data-directory) owns the rule. Under systemd the unit's `Environment` and `EnvironmentFile` supply that environment. A tool whose config lives in the real home needs a narrow adapter; the Tavily adapter passes only a private `~/.tavily/config.json` `api_key` as `TAVILY_API_KEY`. Never import a Pi profile. |
| Sockets and binaries | `src/local-socket.ts` and the Roam README describe short links for overlong socket paths using runtime or temporary directories. `src/daemons.ts` resolves package binaries or a developer override. | Use short paths and private runtime and temporary directories. The npm executable calls Node’s `enableCompileCache()` before normal CLI resolution. Supply a private `NODE_COMPILE_CACHE` to the launcher process as well. Keep executable distribution separate from persistent data. |

## What escapes the server directory

| Source evidence | Risk and proposed treatment |
| --- | --- |
| `plugins/prompt/{project-context,agents-files-found,skills-found,templates-found}.ts` | Upstream builds fixed machine-home and project `.pi` roots and watches them before switches filter results. Rill's staged patch reads `PI_ROAM_DISCOVERY` before any path, watch or read is built and replaces the roots with the [project access policy](project-access.md). |
| `plugins/mcp/file-servers.ts` `#bound` | Upstream constructs and watches `~/.config/pi/mcp.json` and `<folder>/.pi/mcp.json` before read switches. With `mcpFiles` false the staged patch omits that file configuration, its watches, tools and sign-in flow; native Settings MCP servers remain available. See [project access](project-access.md). |
| `plugins/files/{folder-listing,hidden-names}.ts` | Upstream reads entry metadata before its hidden-name filter. The staged patch passes the policy's exclusion list into directory reading and generated bundles, so `.pi` is skipped before metadata; see [project access](project-access.md) and the [folder picker postmortem](../../../postmortem/015-roam-folder-picker.md). |
| [Terminal installer](https://pi.dev/roam/install.sh) `read_agent` and `packages/env/daemon/src/agent/state.rs` `State::new` | The shell script probes `$HOME/.pi/env/bin/pi-env` as a fallback. Without explicit state the agent may probe old `.pi/env/agent.json` when no new enrollment exists. Avoid this installer path in Rill. Pass `--state <absolute-private-dir>` on each supported agent command, including service startup and status. Verify generated service arguments. |
| `packages/env/src/{paths,ssh}.ts` and `packages/env/daemon/src/paths.rs` | Agent state, SSH-deployed tools and uploads have different path calculations. The server's HOME cannot redirect another account's paths. Provision a dedicated remote identity and verify each root before allowing a machine. |
| Browser `server.ts`, `engine.ts`, `remote.ts`, `installer.ts` | Local profiles, `tabs.json` and `machines.json` live under `D/rolandkakonyi.browser`. Chromium installation has a separate Playwright cache. Remote profiles use `<machine home>/.pi-roam-browser` including legacy moves and removal. Isolate caches and obtain a configurable remote root or explicit independent machine path before use. |
| Computer Use `computers.ts` and `systems.ts` | Server cache under `D/badlogic.mac-cu`. Mac driver under `~/Library/Caches/badlogic.mac-cu`, Windows driver beside the upload root. Require an approved private machine location or plugin change. |
| Projects `src/agents/worktrees.ts` | `$HOME/.pi-projects` includes clones, worktrees and a removal guard. Change creation, lookup and removal together if adopting it. Keep it disabled until then. |
| Gondolin `runtime.ts`, `image.ts` and README | Plugin work under its data root, separate Gondolin image cache under `~/.cache/gondolin/images`. Verify VM disks, mounts, guest home and tool paths separately. |
| Automation `store.ts`, Approvals `worker.ts` | The reviewed flows use host records and requests. No independent home was evident there. Tools they authorize can still start arbitrary children. |

## Isolation requirements and acceptance

1. The launcher runs only a verified staged copy of the official application with the version-independent [adaptation rules](../../../patches/pi-roam/adaptation/README.md). `rill midi patch apply` verifies the official release, upstream and patched hashes, rule sources and exact replacements before building the stage; `patch status` and every lifecycle command reject a missing, modified or incompatible stage. The official prefix is never changed.
2. The launcher writes a private `pi.json` with `host` set to `127.0.0.1` and `plugins.off` containing at least `pi.shell-env`, `pi.ssh` and `pi.radius`, keeping native `pi.prompt` and `pi.mcp` enabled. An existing profile is validated and keeps its native plugin sources, switches and other settings; missing required defaults are merged and the previous locked configuration is migrated. The policy uses the owner's real home for `~/.rill/skills/` and `~/.agents/skills/`, the project's `.agents/skills/` for project Skills, validated absolute `RILL_SKILLS_DIRS`, `<folder>` instructions with `AGENTS.md` then `CLAUDE.md`, empty templates and no MCP files, and excludes `.pi` before listing metadata. The [project access policy](project-access.md) lists the behavior and limits.
3. A root policy limits discovery and listing metadata; it does not confine arbitrary shell, plugin or MCP code. Keep unrelated Pi files inaccessible through account, workspace and filesystem isolation. Reject projects or machines where the required boundary cannot be enforced. Do not promise unrestricted host permissions and strict data isolation together.
4. Acceptance uses an empty disposable home and synthetic projects. Place distinct harmless canaries in forbidden and allowed paths, including symlinks, hard links, old terminal records and a locked project. Trace the whole process tree for metadata checks, opens, directory walks, watches, writes and executed helpers. Exercise install, start, login, prompt discovery, MCP, plugin updates, reconnect, backup, stop and restore. Fail on forbidden `.pi` probes even when they return `ENOENT`. Confirm approved inputs load once and that existing terminal files, Skills and baits stay unchanged. The [project-access evaluation](../../evaluation.md#midi-rill-project-access-skills-and-mcp) records the current results.
5. Roam plugins use the native source/copy layout above. The profile guard accepts native source links to internal copies or external local folders and Roam's copy trees, while rejecting other links, links outside the allowed location, hard links, `.pi` entries and special files. Backup verification rejects tampered records and unsafe links, preserves internal link relationships, records external folder dependencies without following them, and restores links against the target profile. The [plugin management evaluation](../../evaluation.md#midi-rill-general-plugin-management-and-upgrades) records the link and backup results.

## Existing data

Preserve the [terminal's ownership model](../../architecture.md#existing-terminal-implementation). Inventory formats only with later authorization. Take a consistent stopped backup first. Create a fresh Roam profile without replacing the maintained terminal. Stop the affected host during any approved data conversion. Import only explicitly selected portable knowledge through a versioned, repeatable conversion with source IDs, counts, conflict reporting and a reversal plan. Never replay queued tasks, schedules, delivery receipts, credentials or tool calls. Where no supported importer exists, retain the archive. No private data was inspected for this study.
