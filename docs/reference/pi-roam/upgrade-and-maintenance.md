# Upgrading Roam without porting Rill again

[Release evidence](public-interfaces.md) · [Source ledger](README.md#roam-extensions) · [Profile gate](storage-and-profile.md)

## Distribution choices

| Route | What exists | Upgrade work and product cost |
| --- | --- | --- |
| A. Consume the published distribution | [npm](https://www.npmjs.com/package/@earendil-works/pi-roam) supplies the server command and plugin SDK. The [official installer](https://pi.dev/roam/install.sh) has install and upgrade modes. | Stage a fresh application prefix with its compatible Node and dependencies. Check actual declarations and binary support. No source merge. Distribution alone offers no complete profile policy or shell branding. |
| B. Run a separately managed application | `src/bin.ts` controls instances. `src/api/v1/` and `plugins/*/contract*.ts` support in-process plugins. | Preferred with A. Upgrade host and selected plugin artifacts independently in staging, release them together after tests. Maintain the launcher, own facets and acceptance cases. Keep upstream UI and updater ownership clear. |
| C. Reviewed downstream adaptation on the official release | The [adaptation directory](../../../patches/pi-roam/adaptation/README.md) carries one version-independent rule set: exact-context diffs, exact bundle replacements and one added policy file. | Apply it to a separate staged copy with `rill midi patch apply`; the official npm prefix stays unchanged and fails closed when exact context no longer matches. A release needs no new release directory; when an upstream file changes incompatibly, review and adjust only the affected exact rule and rerun the isolation traces. Remove the adaptation when a released upstream equivalent passes. |
| D. Fork or vendor the application | Source available under the [Pi repository license](https://github.com/earendil-works/pi/blob/main/LICENSE). | Complete shell control, plus recurring responsibility for server, clients, migrations, security fixes, release packaging and divergent plugin behavior. No need for this scope has been established. |

A and B answer different questions. A supplies the executable. B defines how Rill uses it. Prefer a dedicated install prefix and an absolute executable path so the operator can switch builds without affecting other global installations. Do not add Roam's server to the existing Rill runtime.

## Which release to evaluate

- [Pi's site](https://pi.dev/roam) advertises the shell installer and labels the product alpha. The downloaded script offers `--upgrade` and channels. `apps/roam/docs/install.md` still labels parts planned. `.github/workflows/pi-roam-release.yml` and `apps/roam/scripts/install-pieces.ts` describe separately built Node, daemon and application pieces. Mac and Windows releases have their own workflows. A live script establishes availability of that entry, without proving installation on a specific platform.
- The [GitHub release](https://github.com/earendil-works/pi/releases/tag/v1.12.0) lists Pi source, coding-agent install files and platform archives. Its asset list did not identify a standalone Roam binary. Do not substitute `pi` or infer Roam's build from the coding CLI. `src/install.ts` distinguishes a packaged build ID, npm version and source checkout.
- The [npm registry record for the inspected release](https://registry.npmjs.org/@earendil-works%2Fpi-roam/1.12.0) identifies a tarball and integrity digest. It supplied no `gitHead` in the metadata examined. Record the archive identity separately from the Git tag. The [main versus release comparison](public-interfaces.md#release-versus-main) shows why.
- The Pi repository carries MIT terms. Preserve applicable notices if redistributing. The inspected Roam registry record omitted a license field. Six plugin checkouts include their own LICENSE files and declare MIT. Approvals had neither a top-level license file nor an explicit package license in this checkout. Resolve permission before distributing it. Review native assets, browsers, images and trademarks independently. Prefer installing directly from upstream. Plugin code and install steps are trusted executable inputs.

## Release procedure

The [Midi Rill commands](../../cli.md#upgrades-and-recovery) run this procedure for one npm release of Pi Roam while keeping the official npm prefix and the staged adapted prefix separate. The procedure never edits the official prefix, never overlays a whole old file on a newer release, and never modifies the profile database directly; Roam's native migrations run when the verified candidate starts.

```mermaid
flowchart TD
  A["upgrade --check: query npm latest, stage candidate and verify package"] --> B{"Node range, public interfaces, Rill plugin check, adaptation rules, native plugin checks and isolated rehearsal pass?"}
  B -->|No| X["Reject; keep the running version, profile and backups unchanged"]
  B -->|Yes| C["upgrade: lock, stop old service and create verified private backup"]
  C --> D["Switch official and adapted prefixes together"]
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
- Pi Roam's `plugin check` and TypeScript checking against the candidate's declarations pass for the Rill plugin, and native `plugin check <source> --json` passes for every installed plugin source. Rill adds no second build system, license or dependency policy for third-party plugins.
- The version-independent `patches/pi-roam/adaptation/rules.json` applies exactly to the candidate: every replacement occurs once, every added file is absent, every exact-context diff matches and every recorded hash verifies. A mismatch reports the affected path and fails before the live service changes. Rill keeps no per-release rule directory.
- An isolated rehearsal with a disposable home, synthetic profile, forbidden `.pi` bait files and a loopback port starts the adapted candidate, deploys and applies the Rill plugin, installs each installed plugin source into the throwaway profile, confirms that `rill.midi` and every installed plugin loaded and no plugin failed, checks HTTP and status, stops the server, and confirms the bait files are unchanged.

A failed check exits non-zero, prints the failed areas and issues, and leaves the running service, active installation, profile and backups unchanged. When the npm latest release equals the installed version, the check and upgrade verify an independent reinstall only and explicitly state that no cross-version migration ran. Rill pins no version: the latest published release and the exact-context rule set are the safety boundary.

### Backup and switch

`rill midi upgrade` holds a lock and transaction record in `~/.rill/midi-upgrade`. A second upgrade or recovery command is refused while a live lock exists. While a transaction is incomplete, ordinary launcher commands refuse to run and direct the operator to `rill midi rollback`.

Before switching, the upgrade stops the old service and writes a private backup at `~/.rill/midi-upgrade/backups/<backup-id>`. The backup contains:

- the adaptation rules, manifest and marker;
- the Rill plugin source;
- Roam's native plugin state: each `plugin-sources` link, the complete `plugin-copies` content, source link targets that stay inside the profile normalized relative to the backup profile, and source links to an external local folder recorded as external dependencies without copying or following them;
- the owner's `~/.rill/skills/` entries when present;
- every `~/.rill/.roam.secrets-key-*` directory, including the key file, with restricted permissions; key names, not key contents, appear in the version record;
- consistent SQLite snapshots of the stopped Roam profile, including server and worker stores, native plugin switch rows and plugin tables (such as Coordinator's workspaces, notes and reports), and their sidecar data, created with `VACUUM INTO` without modifying the source files; cache, logs and temporary directories are omitted;
- both the official and staged adapted program directories.

The backup records each file's hash, mode and size, checks every SQLite snapshot with `integrity_check`, validates the native profile layout and source records, verifies internal links still resolve inside the backup profile and records external folder dependencies, and verifies the adaptation, plugin and program records before the switch proceeds. The upgrade never assumes Roam's native backup covers credentials and never relies on it as a restore point.

The two program prefixes are moved into place together and the candidate starts on the old port when the old service was running. A systemd-managed service is stopped and started with `systemctl --user`; a temporary profile uses Roam's native controls, and no detached instance is spawned beside the systemd unit. Startup health checks the active adaptation, loopback HTTP, the reported port, live database integrity, and the plugin list: no plugin may have failed, `rill.midi` must be loaded, and every installed plugin source must be present and loaded according to its switch. A failure before the switch leaves or restarts the old service and records a rejected or failed outcome. A failure after the switch stops the candidate, preserves its state under `~/.rill/midi-upgrade/archives/failed-*`, restores the backup and its matching vault key, verifies the old installation and databases, and restarts the old service when it was running. The backup remains after success or failure.

### Recover on failure

`rill midi rollback` accepts an optional backup identifier and otherwise selects the current transaction's backup, the last active backup, or the newest complete backup from a different version. It verifies the selected backup, including file modes, hashes, program and adaptation records and SQLite integrity, before stopping the current service. It records a rollback transaction before stopping. If the current service does not stop, rollback refuses before archiving or restoring and leaves the current service and state untouched. Otherwise it stops the current service, writes the post-upgrade profile, Skills, vault keys, program and adaptation to `~/.rill/midi-upgrade/archives/preserved-*`, and refuses to restore if that archive cannot be written. It then restores the program, profile, native plugin source links and copies, Skills, vault key directories and Rill plugin together, recreates internal links against the restored profile, records external local plugin folders and reports any that are missing, rechecks the adaptation and live database integrity, and restarts the restored service through systemd or the native controller on its saved port when it was running. If the restored service cannot start, the restored files remain in place, the command reports the startup error and exits non-zero, and the version record keeps the recovery note.

An interrupted upgrade whose switch had not started is cleared by rollback without a restore: the previous program and profile remain in place, and the service is restarted when needed. An interrupted rollback is resumed by running `rill midi rollback` again. Rollback is allowed to take over a stale lock. It never deletes the last recoverable backup and never silently discards post-upgrade data: the archive remains for owner review. A snapshot is a point-in-time recovery; it cannot undo external effects such as messages, payments or remote file changes.

The backup and archive are stored under Rill's private profile directory, outside the repository. Roam's own backup plugin does not replace this stopped snapshot or the matching vault key. `docs/data.md` in the Pi Roam package describes upstream versioned tables and incremental migrations; retain them instead of editing SQLite tables directly.

## Plugin updates and maintenance

Roam installs, updates, switches and removes plugins through its native commands, and Rill forwards them without an allowlist or catalog. `rill midi plugin update [<source>]` asks Roam to update one source or all updatable sources; a pinned source reports that there is no update, and a local folder source is maintained in place and applied with `rill midi apply`. A plugin update runs independently of the Pi Roam program and Rill CLI records. Native install and dependency checks decide whether a source is accepted and leave existing plugins usable when a source is invalid. When a mutating native command needs a restart, Rill restarts a systemd-managed service through `systemctl --user` or a terminal-started instance through Roam. Plugin data and schema stay inside the profile snapshots; to preserve matching code and data across a schema change, use the verified upgrade backup and rollback path rather than copying code between versions. The [CLI guide](../../cli.md#roam-plugins) lists the commands and the [architecture](../../architecture.md#managed-roam-plugins) owns the profile and backup rules. Third-party plugin sources are not restricted to a reviewed list; they run as container code under the service account and the container, not a Rill permission layer, is their isolation boundary.

## What to review when upstream changes

| Upstream diff | Rill surface to recheck |
| --- | --- |
| `package.json`, `src/{bin,files,install,daemons}.ts`, `packages/env/src/paths.ts` | Launcher, release metadata and forbidden-path tests |
| `src/api/v1/`, `plugins/{sessions,harness,providers}/contract*.ts`, Durable hooks | Rill plugin imports, role checks, input correlation, prompt and evidence |
| `plugins/{prompt,mcp,files}/`, `dist/{main,worker}.js`, Pi Durable `dist/env/node.js`, Pi Env agent state and plugin-specific paths | Review and adjust the exact-context [adaptation rules](../../../patches/pi-roam/adaptation/README.md), replacements and hashes; rerun adaptation tests and isolation traces; reject an incompatible release until the affected rule and test are updated |
| `plugins/{transcript,coding,chrome}/`, `docs/ui-extension-points.md` | Optional UI contributions, mobile layout and accessibility |
| `src/plugin-sources/`, `plugins/control/source-commands.ts`, `plugins/{backup,secrets}/`, `packages/chord/src/store/` | Native source key, link name, copy marker, switch table and update/remove command changes; profile guard, backup link restoration and installed-plugin validation |

If a patch begins to require changes to the runner, database, model loop or page framework, stop and revisit the design with the owner.
