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

Use these operator steps for an independent release or patch update.

```mermaid
flowchart TD
  A[Record current release and plugin sources] --> B[Stage candidate in separate prefix]
  B --> C{Exports, peers and profile checks pass?}
  C -->|No| X[Reject candidate and keep current host]
  C -->|Yes| D[Rehearse migration and recovery on isolated data]
  D --> E{All acceptance cases pass?}
  E -->|No| X
  E -->|Yes| F[Pause inputs and effects, drain and stop]
  F --> G[Save consistent stores, plugins and configuration]
  G --> H[Confirm separate key recovery and old executable]
  H --> I[Start candidate with delivery blocked]
  I --> J{Records and clients healthy?}
  J -->|Yes| K[Enable one writer and reconcile due work]
  J -->|No| L[Stop candidate and retain failed state]
  L --> M[Restore previous program, plugins, data and key access]
  M --> N[Check old host before resuming]
```

### 1. Inventory and stage

Use a private process environment as described in the profile gate. `OLD` and `NEW` below are absolute paths to separate `pi-roam` executables. `D` is the approved live directory. `TEST` is an empty private staging directory under a different parent. `PLUGIN` is a reviewed plugin checkout. Abort on a missing value, shared path, symlink escape or unexpected command result. Inspect output for secrets before retaining it.

```sh
"$OLD" paths --dir "$D" --json
"$OLD" status --dir "$D"
"$OLD" plugin list --dir "$D" --json
"$OLD" plugin sources --dir "$D" --json
"$OLD" plugin check-updates --dir "$D" --json
npm view @earendil-works/pi-roam version engines bin exports dist.integrity --json
```

Run the CLI under the intended Node executable on PATH. The published bin starts with `#!/usr/bin/env node`. Record OS, Node, running build, package integrity, enabled plugin IDs, versions, origins and revisions, config generation, machine agents, browser and driver versions, backup status and outstanding work. Review release notes and [upstream plugin guidance](https://github.com/earendil-works/pi/blob/main/apps/roam/docs/writing-plugins.md). Fetch the current candidate into an empty approved prefix. For the npm route the future install command is `npm install --global --prefix "$PREFIX" @earendil-works/pi-roam`. Use a controlled account and npm cache. Compare the installed version and integrity with the reviewed candidate, including any newly resolved dependencies. Stop if they changed. Preserve the previous complete prefix. Release records are deployment evidence. They introduce no repository pins or lockfiles.

### 2. Check the boundary before starting

```sh
"$NEW" paths --dir "$TEST" --json
"$NEW" plugin check "$PLUGIN" --json
```

`plugin check` is offline and accepts no `--dir` (`src/bin.ts` `pluginVerb`). Repeat it for each selected checkout. Compare the candidate's `exports` with the actual files, repeat the [named-import audit](plugins-and-skills.md#what-the-release-declarations-establish), then type-check the plugins against its actual declarations and run their own tests. Check the peer ranges, manifest requirements, stored schema changes and any downstream patch. For a Pi Roam release, update the repository patch directory to the candidate version, regenerate every upstream and patched hash and exact bundle replacement from that candidate, and run `rill midi patch apply` and `rill midi patch status` in a disposable home. Run the unit tests and the isolated project-access traces; a missing file, changed upstream hash, replacement that does not match once or a `.pi` access rejects the build. Inspect the effective discovery policy before opening projects. Missing symbols, unexpected plugins or forbidden paths reject the build.

### 3. Rehearse in isolation

Give the candidate a private home, prepared config, synthetic credentials and a disposable profile. Deny outbound delivery and real provider, channel, backup and machine access at the environment boundary. Never connect a cloned server to live integrations. Start on a separate loopback port. The default start prints sensitive access information.

```sh
"$NEW" --dir "$TEST" --port 0
"$NEW" config check --dir "$TEST" --json
"$NEW" plugin list --dir "$TEST" --json
"$NEW" plugin sources --dir "$TEST" --json
"$NEW" status --dir "$TEST"
```

For an individual managed plugin upgrade use `"$NEW" plugin update "$SOURCE" --dir "$TEST"`. Check its resulting revision. For a folder use `apply` after preparing its dependencies. Restart the candidate for base changes. Keep the exact tested plugin content for cutover. Do not independently fetch a newer head on the live server.

Use a previous-release fixture with a saved conversation, dormant worker, cancelled thread, outstanding report, timed input, vaulted test secret and reference to a file. Open each retained kind and worker to trigger lazy migration. Verify access revocation, identity, streamed transcript, tool approval, interruption, restart, one report per run, missed schedule behavior, file access and isolation. Use the upstream testing surface and synthetic responses. Verify recovery into a clean environment, then stop staging. Rehearse any owner-approved real data conversion separately with delivery disabled.

### 4. Cut over once

Pause new requests, timers and outbound effects. Record any uncertain tool actions and wait for active work to settle. Confirm the backup target is current. Stop the old process with `"$OLD" stop --dir "$D"` and verify workers and supervisor are gone. For an externally supervised foreground service, stop automatic restarts first. Keep an immutable, consistent snapshot of the whole stopped profile including SQLite sidecars, plugin sources, configuration, Rill knowledge and external assets in scope. Verify separate access to the matching vault key. Do not depend on a continuously synchronized backup for a point-in-time rollback.

Switch the service to the tested prefix and plugin set while stopped. If the staged patched copy belongs to the previous release, replace it with the new verified patch stage using `rill midi patch apply` after the new official prefix is installed; never edit the installed package. Start only that build on the original profile with deliveries blocked. Repeat status, config, source, migration and access checks. Check restored credentials using a controlled operation. Confirm the chosen primary session, permissions and due work before enabling traffic. Reconcile pending effects and resume schedules once. Record the release outcome.

### 5. Recover on failure

Stop the candidate, preserve the failed state and block all writers. Restore the previous executable tree, matching plugin content, stopped data snapshot, config, memory and key access together. Verify the old host before releasing delivery. If writes already reached the new system, reconcile changes with the owner before restoring service. A snapshot loses later writes. It cannot undo an email, payment, file change or remote command.

`docs/data.md` describes versioned tables and documents, incremental migration on activation and refusal of newer stores. Wire adapters such as `accepts` do not downgrade data. `src/migrate/migrate.ts` and `pi-roam migrate --dry-run` concern a particular pre-release format. They are not a general upgrade or Rill importer. The [backup plugin](https://github.com/earendil-works/pi/tree/main/apps/roam/plugins/backup) documents no automatic restore point for plugin migrations. Its `restore --from <folder>` workflow creates a fresh instance and needs separate credential recovery. It does not replace the stopped snapshot.

## What to review when upstream changes

| Upstream diff | Rill surface to recheck |
| --- | --- |
| `package.json`, `src/{bin,files,install,daemons}.ts`, `packages/env/src/paths.ts` | Launcher, release metadata and forbidden-path tests |
| `src/api/v1/`, `plugins/{sessions,harness,providers}/contract*.ts`, Durable hooks | Rill plugin imports, role checks, input correlation, prompt and evidence |
| `plugins/{prompt,mcp,files}/`, `dist/{main,worker}.js`, Pi Durable `dist/env/node.js`, Pi Env agent state and plugin-specific paths | Review and regenerate the [patch manifest](../../../patches/pi-roam/1.12.0/README.md), replacements and hashes; rerun patch tests and isolation traces; reject an incompatible release until the patch is updated |
| `plugins/{transcript,coding,chrome}/`, `docs/ui-extension-points.md` | Optional UI contributions, mobile layout and accessibility |
| `src/plugin-sources/`, `plugins/{backup,secrets}/`, `packages/chord/src/store/` | Reproducible plugin recovery, schema and key restoration tests |

If a patch begins to require changes to the runner, database, model loop or page framework, stop and revisit the design with the owner.
