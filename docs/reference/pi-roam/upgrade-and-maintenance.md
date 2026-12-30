# Upgrading Roam without porting Rill again

[Release evidence](public-interfaces.md) · [Source ledger](README.md#roam-extensions) · [Profile gate](storage-and-profile.md)

## Distribution choices

| Route | What exists | Upgrade work and product cost |
| --- | --- | --- |
| A. Consume the published distribution | [npm](https://www.npmjs.com/package/@earendil-works/pi-roam) supplies the server command and plugin SDK. The [official installer](https://pi.dev/roam/install.sh) has install and upgrade modes. | Stage a fresh application prefix with its compatible Node and dependencies. Check actual declarations and binary support. No source merge. Distribution alone offers no complete profile policy or shell branding. |
| B. Run a separately managed application | `src/bin.ts` controls instances. `src/api/v1/` and `plugins/*/contract*.ts` support in-process plugins. | Preferred with A. Upgrade host and selected plugin artifacts independently in staging, release them together after tests. Maintain the launcher, own facets and acceptance cases. Keep upstream UI and updater ownership clear. |
| C. Reviewed downstream patch on the official release | The [patch directory](../../../patches/pi-roam/1.12.0/README.md) carries a manifest, full changed source files and exact bundle replacements for the policy and picker changes. | Apply it to a separate staged copy with `rill midi patch apply`; the official npm prefix stays unchanged and fails closed on a version or hash mismatch. Each update needs the manifest files, hashes and replacements regenerated and the isolation traces rerun. Remove the patch when a released upstream equivalent passes. |
| D. Fork or vendor the application | Source available under the [Pi repository license](https://github.com/earendil-works/pi/blob/main/LICENSE). | Complete shell control, plus recurring responsibility for server, clients, migrations, security fixes, release packaging and divergent plugin behavior. No need for this scope has been established. |

A and B answer different questions. A supplies the executable. B defines how Rill uses it. Prefer a dedicated install prefix and an absolute executable path so the operator can switch builds without affecting other global installations. Do not add Roam's server to the existing Rill runtime.

## Which release to evaluate

- [Pi's site](https://pi.dev/roam) advertises the shell installer and labels the product alpha. The downloaded script offers `--upgrade` and channels. `apps/roam/docs/install.md` still labels parts planned. `.github/workflows/pi-roam-release.yml` and `apps/roam/scripts/install-pieces.ts` describe separately built Node, daemon and application pieces. Mac and Windows releases have their own workflows. A live script establishes availability of that entry, without proving installation on a specific platform.
- The [GitHub release](https://github.com/earendil-works/pi/releases/tag/v1.12.0) lists Pi source, coding-agent install files and platform archives. Its asset list did not identify a standalone Roam binary. Do not substitute `pi` or infer Roam's build from the coding CLI. `src/install.ts` distinguishes a packaged build ID, npm version and source checkout.
- The [npm registry record for the inspected release](https://registry.npmjs.org/@earendil-works%2Fpi-roam/1.12.0) identifies a tarball and integrity digest. It supplied no `gitHead` in the metadata examined. Record the archive identity separately from the Git tag. The [main versus release comparison](public-interfaces.md#release-versus-main) shows why.
- The Pi repository carries MIT terms. Preserve applicable notices if redistributing. The inspected Roam registry record omitted a license field. Six plugin checkouts include their own LICENSE files and declare MIT. Approvals had neither a top-level license file nor an explicit package license in this checkout. Resolve permission before distributing it. Review native assets, browsers, images and trademarks independently. Prefer installing directly from upstream. Plugin code and install steps are trusted executable inputs.

## Release procedure

The [Midi Rill commands](../../cli.md#upgrades-and-recovery) run this procedure for one npm release of Pi Roam while keeping the official npm prefix and the staged patched prefix separate. The procedure never edits the official prefix, never overlays an old full replacement file on a newer release, and never modifies the profile database directly; Roam's native migrations run when the verified candidate starts.

```mermaid
flowchart TD
  A["upgrade --check: query npm latest, stage candidate and verify package"] --> B{"Node range, public interfaces, plugin types, versioned patch and isolated rehearsal pass?"}
  B -->|No| X["Reject; keep the running version, profile and backups unchanged"]
  B -->|Yes| C["upgrade: lock, stop old service and create verified private backup"]
  C --> D["Switch official and patched prefixes together"]
  D --> E{"Start, HTTP, database and plugin health checks pass?"}
  E -->|Yes| G["Keep the backup and record the active release"]
  E -->|No| H["Stop candidate, archive failed state, restore backup and start previous version"]
  R["rollback: verify selected backup"] --> J{"Backup verifies and post-upgrade archive succeeds?"}
  J -->|No| Y["Refuse; leave the current service and state unchanged"]
  J -->|Yes| K["Stop current service, archive post-upgrade state, restore backup, verify and restart"]
  K --> L["Keep the restored state and preserved archive"]
```

### Check and stage

`rill midi upgrade --check` queries the published npm release with `npm view @earendil-works/pi-roam version engines bin exports dependencies dist.integrity dist.tarball --json` inside a private npm environment that contains no provider keys. It installs the candidate into a separate directory under `~/.rill/midi-upgrade/staging`, never into the active prefixes. The check compares the tarball against its npm integrity digest, compares the installed package files with the extracted tarball, and confirms every declared dependency version is present.

Compatibility is evaluated before any switch:

- Node satisfies the release's `engines` range.
- The published exports, built-in plugin contracts and required runtime files named by the [release interface audit](public-interfaces.md) are present.
- Pi Roam's `plugin check` and TypeScript checking against the candidate's declarations pass for the Rill plugin and every installed managed plugin; each managed plugin's identity, version, required built-in plugins, license, runtime dependencies and Pi Roam peer range match the reviewed catalog.
- The reviewed patch directory `patches/pi-roam/<version>/manifest.json` targets the candidate version, every upstream hash matches, and every bundle replacement matches exactly once. A missing patch directory lists the patch files that need review; a hash or replacement mismatch reports the affected file. Old full files are never copied over a newer release.
- An isolated rehearsal with a disposable home, synthetic profile, forbidden `.pi` bait files and a loopback port starts the patched candidate, deploys and applies the Rill plugin, installs each enabled managed plugin copy, confirms that `rill.midi` and each enabled managed plugin are loaded and no plugin failed, checks HTTP and status, stops the server, and confirms the bait files are unchanged.

A failed check exits non-zero, prints the failed areas and issues, and leaves the running service, active installation, profile and backups unchanged. When the npm latest release equals the installed version, the check and upgrade verify an independent reinstall only and explicitly state that no cross-version migration ran. Rill pins no version: the latest published release and a reviewed patch directory for that exact version are the safety boundary.

### Backup and switch

`rill midi upgrade` holds a lock and transaction record in `~/.rill/midi-upgrade`. A second upgrade or recovery command is refused while a live lock exists. While a transaction is incomplete, ordinary launcher commands refuse to run and direct the operator to `rill midi rollback`.

Before switching, the upgrade stops the old service and writes a private backup at `~/.rill/midi-upgrade/backups/<backup-id>`. The backup contains:

- the reviewed patch directory and its manifest;
- the Rill plugin source;
- the managed Roam plugin registry, each registered `plugin-sources` link stored relative to the backup profile, and the complete `plugin-copies` content; the backup never follows a link to external content;
- the owner's `~/.rill/skills/` entries when present;
- every `~/.rill/.roam.secrets-key-*` directory, including the key file, with restricted permissions; key names, not key contents, appear in the version record;
- consistent SQLite snapshots of the stopped Roam profile, including server and worker stores, plugin tables (such as Coordinator's workspaces, notes and reports), and their sidecar data, created with `VACUUM INTO` without modifying the source files; cache, logs and temporary directories are omitted;
- both the official and staged patched program directories.

The backup records each file's hash, mode and size, checks every SQLite snapshot with `integrity_check`, validates the managed plugin registry, links, copy records and package trees with the recreated links still resolving inside the backup profile, and verifies the patch, plugin and program records before the switch proceeds. The upgrade never assumes Roam's native backup covers credentials and never relies on it as a restore point.

The two program prefixes are moved into place together and the candidate starts on the old port when the old service was running. Startup health checks the active patch, loopback HTTP, the reported port, live database integrity, and the plugin list: no plugin may have failed, `rill.midi` must be loaded, and every enabled managed plugin must be present and loaded. A failure before the switch leaves or restarts the old service and records a rejected or failed outcome. A failure after the switch stops the candidate, preserves its state under `~/.rill/midi-upgrade/archives/failed-*`, restores the backup and its matching vault key, verifies the old installation and databases, and restarts the old service when it was running. The backup remains after success or failure.

### Recover on failure

`rill midi rollback` accepts an optional backup identifier and otherwise selects the current transaction's backup, the last active backup, or the newest complete backup from a different version. It verifies the selected backup, including file modes, hashes, program and patch records and SQLite integrity, before stopping the current service. It records a rollback transaction before stopping. If the current service does not stop, rollback refuses before archiving or restoring and leaves the current service and state untouched. Otherwise it stops the current service, writes the post-upgrade profile, Skills, vault keys, program and patch to `~/.rill/midi-upgrade/archives/preserved-*`, and refuses to restore if that archive cannot be written. It then restores the program, profile, managed plugin registry and copies, Skills, vault key directories and plugin source together, recreates each managed source link against the restored profile copy, rechecks the patch and live database integrity, and restarts the restored service on its saved port when it was running. If the restored service cannot start, the restored files remain in place, the command reports the startup error and exits non-zero, and the version record keeps the recovery note.

An interrupted upgrade whose switch had not started is cleared by rollback without a restore: the previous program and profile remain in place, and the service is restarted when needed. An interrupted rollback is resumed by running `rill midi rollback` again. Rollback is allowed to take over a stale lock. It never deletes the last recoverable backup and never silently discards post-upgrade data: the archive remains for owner review. A snapshot is a point-in-time recovery; it cannot undo external effects such as messages, payments or remote file changes.

The backup and archive are stored under Rill's private profile directory, outside the repository. Roam's own backup plugin does not replace this stopped snapshot or the matching vault key. `docs/data.md` in the Pi Roam package describes upstream versioned tables and incremental migrations; retain them instead of editing SQLite tables directly.

## Managed plugin updates

A reviewed managed plugin updates independently of the Pi Roam program and Rill CLI records. `rill midi plugin update <id>` runs the same compatibility checks for the installed Pi Roam, stops the service, writes a verified backup under `~/.rill/midi-upgrade/backups/`, asks Roam's native `plugin remove` and `plugin install` commands to replace the pinned source, validates the native copy and link, records the new copy in `.rill-managed-plugins.json`, and verifies startup, HTTP, database integrity and plugin load before keeping the result. A repo-pinned source with no newer reviewed catalog entry performs a same-version reinstall and says that no cross-version migration ran. An incompatible target fails before the service stops or any live state changes. A failure after switching restores the matching profile snapshot, including plugin code, links, databases and stored tables, and archives the changed state for review; code-only replacement is not used when plugin data migrates with a version. The [CLI guide](../../cli.md#coordinator-plugin) lists the commands and the [architecture](../../architecture.md#managed-roam-plugins) states the path rules. The current allowlist contains only the reviewed Coordinator source; arbitrary plugin URLs are not accepted.

## What to review when upstream changes

| Upstream diff | Rill surface to recheck |
| --- | --- |
| `package.json`, `src/{bin,files,install,daemons}.ts`, `packages/env/src/paths.ts` | Launcher, release metadata and forbidden-path tests |
| `src/api/v1/`, `plugins/{sessions,harness,providers}/contract*.ts`, Durable hooks | Rill plugin imports, role checks, input correlation, prompt and evidence |
| `plugins/{prompt,mcp,files}/`, `dist/{main,worker}.js`, Pi Durable `dist/env/node.js`, Pi Env agent state and plugin-specific paths | Review and regenerate the [patch manifest](../../../patches/pi-roam/1.12.0/README.md), replacements and hashes; rerun patch tests and isolation traces; reject an incompatible release until the patch is updated |
| `plugins/{transcript,coding,chrome}/`, `docs/ui-extension-points.md` | Optional UI contributions, mobile layout and accessibility |
| `src/plugin-sources/`, `plugins/control/source-commands.ts`, `plugins/{backup,secrets}/`, `packages/chord/src/store/` | Native source key, link name, copy marker, switch table and update/remove command changes; managed plugin guard, backup link restoration and Coordinator lifecycle tests |

If a patch begins to require changes to the runner, database, model loop or page framework, stop and revisit the design with the owner.
