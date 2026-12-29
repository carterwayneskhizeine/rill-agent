# Isolating the Rill profile

[Product requirement](../../architecture.md#rill-data-directory) · [Source ledger](README.md#roam-extensions)

**Deployment gate.** Normal Rill operation must never consult `~/.pi` or a project's `.pi`, even as a fallback. Separately installed Pi credentials, settings and state must remain independent. A private server directory solves only the first part of the path problem. No general `ROAM_HOME` override was found in the inspected resolution code.

## Proposed layout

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

## What is configurable

| Owner | Observed behavior | Rill action |
| --- | --- | --- |
| Server | `src/files.ts` `dirsOf` and `inOneDirectory` set config, data and state to `D` with `--dir D`. Cache is `D/cache`, log `D/logs/server.log`, plugin root `D/plugins`, managed sources and copies `D/plugin-sources` and `D/plugin-copies`. | Supply an absolute `D` to every command addressing this instance. Compare `paths --json` with the intended paths. Avoid `list` as a discovery mechanism because `pis()` scans system Pi locations. |
| Named Pi | `--pi` defaults to `default`. `src/files.ts` and `packages/env/src/paths.ts` use Linux XDG config under `pi/server/<name>` and data/state/cache under `pi/pis/<name>`, plus a shared config plugin root. macOS uses `~/.config/pi` and Library locations. Windows uses profile config and LocalAppData. | Use `--dir` even with a dedicated home. Check the OS policy layer in `src/config/{places,observation}.ts`, including `/etc/pi`, managed Mac settings or Windows registry. A conflicting admin policy blocks deployment. |
| Runtime | `src/server.ts` opens `D/server/store.sqlite`. `plugins/runner/local-runner.ts` and `src/worker.ts` use `D/workers/<session>/store.sqlite`. `plugins/harness/runtime.ts` shares the worker store with Durable. | Keep sign-ins, workspaces, credentials, schedules, plugin tables and conversation records under Roam management. Never attach Rill's terminal database to these stores. |
| Vault | `plugins/secrets/file-vault.ts` `fileVaultKeyPath` derives `dirname(D)/.<basename>.secrets-key-<hash>/key`. [Vault documentation](https://github.com/earendil-works/pi/tree/main/apps/roam/plugins/secrets) excludes keys from backups and offers macOS Keychain. | With this layout the file key is under `~/.rill/.roam.secrets-key-…/key`. Protect and recover it separately. Preserve permissions and vault identity. Keep staging keys independent. |
| Provider access | `plugins/providers/{stored-credential,key-commands}.ts` use Secrets or execute commands. `plugins/shell-env/login-shell-env.ts` can read login environment settings. `plugins/ssh/config-hosts.ts` looks in the account's SSH configuration. | Authorize new credentials explicitly. Give the service a dedicated account or controlled home, shell startup files, PATH and allowlisted environment. Inspect key commands, SSH agents, Git helpers and MCP children. Never import a Pi profile. |
| Sockets and binaries | `src/local-socket.ts` and the Roam README describe short links for overlong socket paths using runtime or temporary directories. `src/daemons.ts` resolves package binaries or a developer override. | Use short paths and private runtime and temporary directories. The npm executable calls Node’s `enableCompileCache()` before normal CLI resolution. Supply a private `NODE_COMPILE_CACHE` to the launcher process as well. Keep executable distribution separate from persistent data. |

## What escapes the server directory

| Source evidence | Risk and proposed treatment |
| --- | --- |
| `plugins/prompt/{project-context,agents-files-found,skills-found,templates-found}.ts` | The [native search order](plugins-and-skills.md#native-instructions-and-skills) includes fixed machine-home paths and project `.pi`. `skills-object.ts` watches before discovery and `skills-list.ts` lists candidates across switches. Filtering offers after discovery is too late. The exact sites are in [project access gaps](project-access-gaps.md). |
| `plugins/mcp/file-servers.ts` `#bound` | The defaults in `plugins/mcp/files-kind.ts` enable the machine file and disable the project file. When binding an environment, it constructs and watches both `~/.config/pi/mcp.json` and `<folder>/.pi/mcp.json`. Individual read switches do not remove those targets from that binding. A configured project program may execute. See [project access gaps](project-access-gaps.md). |
| `plugins/files/{folder-listing,hidden-names}.ts` | The folder picker lists entries with metadata, including `.pi`, before its hidden-name filter runs. See the [folder picker postmortem](../../../postmortem/015-roam-folder-picker.md) and [project access gaps](project-access-gaps.md). |
| [Terminal installer](https://pi.dev/roam/install.sh) `read_agent` and `packages/env/daemon/src/agent/state.rs` `State::new` | The shell script probes `$HOME/.pi/env/bin/pi-env` as a fallback. Without explicit state the agent may probe old `.pi/env/agent.json` when no new enrollment exists. Avoid this installer path in Rill. Pass `--state <absolute-private-dir>` on each supported agent command, including service startup and status. Verify generated service arguments. |
| `packages/env/src/{paths,ssh}.ts` and `packages/env/daemon/src/paths.rs` | Agent state, SSH-deployed tools and uploads have different path calculations. The server's HOME cannot redirect another account's paths. Provision a dedicated remote identity and verify each root before allowing a machine. |
| Browser `server.ts`, `engine.ts`, `remote.ts`, `installer.ts` | Local profiles, `tabs.json` and `machines.json` live under `D/rolandkakonyi.browser`. Chromium installation has a separate Playwright cache. Remote profiles use `<machine home>/.pi-roam-browser` including legacy moves and removal. Isolate caches and obtain a configurable remote root or explicit independent machine path before use. |
| Computer Use `computers.ts` and `systems.ts` | Server cache under `D/badlogic.mac-cu`. Mac driver under `~/Library/Caches/badlogic.mac-cu`, Windows driver beside the upload root. Require an approved private machine location or plugin change. |
| Projects `src/agents/worktrees.ts` | `$HOME/.pi-projects` includes clones, worktrees and a removal guard. Change creation, lookup and removal together if adopting it. Keep it disabled until then. |
| Gondolin `runtime.ts`, `image.ts` and README | Plugin work under its data root, separate Gondolin image cache under `~/.cache/gondolin/images`. Verify VM disks, mounts, guest home and tool paths separately. |
| Coordinator `store.ts`, Automation `store.ts`, Approvals `worker.ts` | The reviewed flows use host records and requests. No independent home was evident there. Tools they authorize can still start arbitrary children. |

## Minimum change and acceptance

1. Start the first implementation with file discovery disabled at plugin selection, before any worker opens a project. `src/required-plugins.ts` does not list `pi.prompt` or `pi.mcp` in the base six. Check the actual transitive and admin requirements and effective `pi.json` `plugins.off`. Refuse startup if the intended exclusion fails. This restricted configuration deliberately lacks native file instructions, Skills and MCP. See the [restricted server results](../../evaluation.md#midi-rill-server-and-owner-access).
2. For full support, request one upstream policy for permitted machine and project roots, used before constructing discovery, watch, expansion and write targets in both plugins. Allow empty lists. Preserve explicitly trusted `AGENTS.md` and `.agents/skills`, select Rill-owned user roots and omit project Pi sources. Include symlinks, nested projects and remote paths. Reuse the existing parsers. If necessary, review a small patch to these call sites against every release; [project access gaps](project-access-gaps.md) lists the sites and a proposed configuration. A private HOME alone cannot remove an explicit project-relative lookup. For MCP, first test keeping server-configured connections with the entire file-discovery kind inactive. In `plugins/mcp/file-servers.ts`, undefined switches take the idle branch before binding. Verify no binding on every location before relying on it.
3. A root policy controls configuration discovery. It cannot confine arbitrary shell, plugin or MCP code. Keep unrelated Pi files inaccessible to the service through account, workspace and filesystem isolation. Reject projects or machines where the required boundary cannot be enforced. Do not promise the terminal's unrestricted host permissions and strict data isolation simultaneously.
4. Future acceptance uses an empty disposable home and synthetic projects. Place distinct harmless canaries in forbidden and allowed paths, including symlinks, old enrollment and machine config. Trace the whole process tree and remote agent for metadata checks, opens, directory walks, watches, writes and executed helpers. Exercise install, start, login, prompt discovery, MCP, plugin updates, reconnect, backup, stop and restore. Fail on forbidden probes even if they return ENOENT. Confirm expected allowed inputs load once and that an independent Pi fixture stays unchanged.

## Existing data

Preserve the [terminal's ownership model](../../architecture.md#existing-terminal-implementation). Inventory formats only with later authorization. Take a consistent stopped backup first. Create a fresh Roam profile without replacing the maintained terminal. Stop the affected host during any approved data conversion. Import only explicitly selected portable knowledge through a versioned, repeatable conversion with source IDs, counts, conflict reporting and a reversal plan. Never replay queued tasks, schedules, delivery receipts, credentials or tool calls. Where no supported importer exists, retain the archive. No private data was inspected for this study.
