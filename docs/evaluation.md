# Evaluating Rill

For the Roam-based product, use the [adoption checks](phase.md#next-implementation--adopt-pi-roam-directly) and [personal assistant scenarios](phase.md#personal-assistant-acceptance-scenarios) through the actual deployment. The terminal checks and results below establish the maintained terminal's behavior, not evidence that the Roam interface works.

Use the [terminal scenarios](phase.md#acceptance-scenarios) to test the independent harness. The first question is whether Rill can consistently execute a model-and-tool loop, preserve a session, and handle failure without the Pi executable. The table below also covers the [later personal assistant](phase.md#personal-assistant-acceptance-scenarios); memory quality and background work are not Phase 1 release checks.

| Measure | How to check it |
|---|---|
| Knowledge accuracy | Compare the answer with the original records. Check source attribution, outdated facts, unsupported inferences, and irrelevant context. |
| Memory and portability | Inspect the active files, change or remove entries, then repeat the task in a clean setup with another model provider. |
| Work quality | Compare the delivered result with the requested outcome and underlying evidence, such as actual file changes and test results. |
| Task continuity | Restart after an interruption or a pending scheduled check; verify no duplicate effect, missed result, or false claim of completion. |
| User effort | Count repeated explanations, corrective messages, time spent supervising, and manual repairs. Track necessary permissions separately. |
| Cost and time | Record model input/output tokens, delegated calls, elapsed time, and failures. Compare total cost for a verified result, not just one model response. |

## Midi Rill installation

On 2026-12-29 the [installation commands](cli.md#midi-rill) on Contabo installed `@earendil-works/pi-roam` 1.12.0 with Node 26.15.1 (required range `>=26.15.1`). The npm executable resolved to the package's `dist/pi-roam.js`. npm skipped the esbuild and protobufjs postinstall scripts. The actual version query returned `1.12.0`. Both path formats reported `/root/.rill/roam` for config, data and state, with cache, plugins, log, sources and copies in the [expected locations](reference/pi-roam/storage-and-profile.md#what-is-configurable). File traces of version and JSON path queries showed no user or project Pi profile access. Status reported a stopped instance.

Run `node --test packages/cli/test/midi.test.ts` for [mock executable checks](../packages/cli/test/midi.test.ts). The tests verified lifecycle arguments, exit status, environment filtering, unsafe path and configuration rejection, and preservation of synthetic Pi, project and terminal records. The existing model, chat and task help commands also passed.

## Midi Rill server and owner access

On 2026-12-29 the [installed release](#midi-rill-installation) passed Step 1.2 on Contabo. A private Linux mount namespace exposed the existing npm prefix read-only under a temporary HOME. The launcher ran from a synthetic project. The test used `strace -ff -yy -s 4096 -e trace=%file,%process,inotify_add_watch,bind` on each launcher invocation, following the supervisor, server, build helpers and replacement processes through shutdown. Trace only path and process operations and socket binding. Never capture login output or application traffic.

The background server bound IPv4 loopback. Chromium showed Signed out without a link. A fresh link from [the launcher](cli.md#midi-rill) opened the native home page. After reload the profile displayed Role Owner. The browser closed, restart replaced the server and supervisor, and a fresh browser repeated the signed-out and owner checks. Stop returned the instance to not running. A separate foreground run also stopped cleanly.

No traced operation, including failed lookups or watches, targeted user or project Pi profiles or the terminal database. The launcher and Roam checked the absent system policy location `/etc/pi`. Watches included parent directories such as `/etc`. Synthetic Pi settings, machine and project MCP files, terminal grants and runtime samples remained byte-identical. The server log contained no owner link.

On both profiles, the official `plugin list --json` with the private environment and explicit `--dir` reported every [disabled plugin](architecture.md#rill-data-directory) locked off and required `pi.sign-in` loaded. The shipped manifests and running server showed no dependent requiring Prompt or MCP. Prompt lists no requirements and MCP requires Secrets and Auth. The deployed server listened only on `127.0.0.1:42705`. Chromium confirmed the owner role after reload and signed out. The existing terminal database checksum was unchanged.

The Step 1.2 browser ran on Contabo. That check excluded Windows and Termux forwarding, model calls, worker sessions and project discovery.

## Midi Rill model and conversation

On 2026-12-29 the [native Web UI](cli.md#midi-rill) on Contabo used the owner's existing OpenCode Go secret and `deepseek-v4.1-flash` on the [installed release](#midi-rill-installation). A private mount namespace presented a temporary profile at the usual path on a separate loopback port. SQLite's backup API took a consistent snapshot of the Roam server store, including encrypted provider state. The vault directory was mounted read-only. The test used fresh worker stores and synthetic files. The deployed server repeated the conversation in a separate new session.

1. Start Coding without a project. Give the model a Chinese shipment code absent from the file. Watch the reply grow before completion. Ask for the code and three fields from a single authorized file by absolute path.
2. Close Chromium, start a new browser with the same sign-in and reopen the same session URL. Expand the read step and compare its contents with the fixture. Move the file away, run `./rill midi restart` with the instance port and reopen the URL. Ask for the original facts and the remaining count after unloading eight boxes without using tools.
3. Check the [worker records](architecture.md#rill-data-directory) read-only. Both sessions retained three user turns, four successful model completions including one tool call, and one native `read` result before restart. The final turn used no tools. Both replies retained the code, batch and port. The temporary session returned 39 from 47 and the deployed session returned 55 from 63.

| Session | Uncached input | Cache read | Output | Total tokens | Worker time by turn (s) |
|---|---:|---:|---:|---:|---|
| Temporary | 2,594 | 12,544 | 392 | 15,530 | 2.828, 3.036, 3.027 |
| Deployed | 4,627 | 10,496 | 473 | 15,596 | 2.232, 4.809, 3.475 |

Counts sum the recorded assistant usage for each three-turn run. Worker time spans the first task start to the final task end in each turn, excluding browser and server startup. The table excludes a separate folder picker trial. The [server trace procedure](#midi-rill-server-and-owner-access) followed the temporary server, workers and descendants through restart and shutdown. The file opened once, read-only. No lookup or watch targeted a user or project Pi profile or the terminal database. Roam checked the absent system policy directories under `/etc/pi` and created session scratch space inside the private child home. The deployed run checked browser behavior and stored results without tracing other live sessions. [Folder browsing](../postmortem/015-roam-folder-picker.md), project instructions, Skills and MCP remain outside this acceptance.

## Midi Rill identity and primary conversation

On 2026-12-29 the Contabo trial used the [isolated OpenCode Go setup](#midi-rill-model-and-conversation) with a separate mount namespace, a SQLite backup of the server store, a read-only vault mount and fresh worker stores. Only synthetic conversations and files were used for model calls. The [published interfaces](reference/ultimate/README.md) loaded on Roam 1.12.0. TypeScript checked the deployed folder against that installation's declarations and plugin compiler settings.

1. Install through the [launcher](cli.md#primary-conversation). In a new chat without a project ask “你是谁？”, “你可以帮我做什么？” and “你用的是什么模型？”. The final Flash run introduced Rill in one sentence, gave examples including research, planning and writing, and named `deepseek-v4.1-flash`. Switch the same chat to DeepSeek V4 Pro and ask for one file, the assistant's name and model. The reply contained the synthetic value `copper-7159`, Rill and `deepseek-v4-pro`. The path trace showed a read-only open.
2. For observation only, a disposable copy of the launcher loaded a Node fetch observer in the temporary environment. It checked the outgoing JSON before forwarding unchanged, retaining counts, role and section names, tool names, model identifiers and checks for credential patterns. It recorded no headers, raw prompts or replies. Across iterations all 26 chat requests had one Rill identity, no “You are Pi”, docs guidance, code mode, machine and location context, and file tools. No tested credential pattern matched. The separate summary request used Roam's summary prompt.
3. Choose a main chat, change the selection and start ordinary chats. Disable and re-enable the plugin. The shortcut disappeared and returned with its selection. Reinstall changed source and check that Apply reloads the server, workers and Web UI. After reading two synthetic 48,000-byte lists, run **Compact context…** and **Compact now**. The displayed context fell from 44.1K to 882 tokens. The next reply identified Rill and V4 Pro. The final restart used the unmodified launcher. All five temporary worker IDs matched, the shortcut reopened the selected URL and the model again answered with Rill and V4 Pro. The [trace](#midi-rill-server-and-owner-access) showed no user or project Pi profile lookup or terminal database access by the traced processes.
4. On the deployed instance, Apply loaded the same files and preserved both existing worker IDs. An authenticated loopback browser showed the logo, Midi Rill and the no-project composer. No primary chat was selected for the owner. An Access-authorized Chrome request to the public hostname returned HTTP 200 and the Roam sign-in screen. A browser without Access authorization received a redirect. Chrome blocked the Web app manifest redirect to Cloudflare Access under the page's same-origin policy for manifests. Public owner sign-in, PWA installation, other devices, project browsing and other providers were outside this trial.

## Midi Rill project access, Skills and MCP

On 2026-12-29 the [installed release](#midi-rill-installation) and the staged Pi Roam patch passed Step 1.5 in isolated profiles. The official prefix was mounted read-only, the process tree was traced with `strace -f -ff -yy -s 4096 -e trace=%file,%process,inotify_add_watch,inotify_rm_watch,bind`, and the deployed profile, real `/root/.pi` and `/root/.config/pi`, terminal records and Rill CLI database were left unchanged. The [project access policy](reference/pi-roam/project-access.md) and [patch guide](../patches/pi-roam/1.12.0/README.md) describe the enforced roots and maintenance conditions.

The synthetic fixture held project `cedar` with `AGENTS.md`, a fallback `CLAUDE.md`, `.agents/skills/` (`status-report` with `references/format.md`, project-only and duplicate names), `notes.txt`, `.git`, a `.pi` tree with decoy Skill, template and MCP program, a symlink Skill and a hard-linked Skill. Project `birch` held only `CLAUDE.md` and its `.agents/skills/birch-only`. Project `locked` was never opened, and the parent folder held `AGENTS.md`. The stand-in home held `~/.rill/skills/`, `~/.agents/skills/`, two `RILL_SKILLS_DIRS` roots, bait `.pi` and `.config/pi` trees, old terminal files and a private Roam profile. A scripted model and the native Web UI exercised the full flow; a second live-model run used a read-only SQLite snapshot of the deployed server provider store and a read-only vault mount, with fresh sessions and synthetic data.

### Scripted functional and isolation acceptance

A fresh traced profile applied the 19-file patch twice, started Roam, signed in as owner through the native link, created projects through the folder picker, edited `AGENTS.md` while running, added a stdio MCP server through native Settings, called both MCP tools, restarted the service and reopened the saved conversation.

- Skills were offered in the required order from project, both `RILL_SKILLS_DIRS` roots, `~/.rill/skills/` and `~/.agents/skills/` (11 offered in Cedar, 10 in Birch with no Cedar project Skills, 9 in a no-project session with the user roots only). Duplicate names resolved to project for `shared-name`, first extra for `extra-vs-rill`, second extra for `extra2-vs-rill`, `~/.rill/skills/` for `rill-vs-agents` and `shared-name` in a no-project session. Decoy, symlink, hard-link and Pi-home Skills were absent, including after restart and project switching.
- The first request carried Skill metadata without the `STATUS-BODY-ON-DEMAND-4108` body or `FORMAT-REFERENCE-ON-DEMAND-7331` reference. A `STATUS_REPORT` request read `SKILL.md` and `references/format.md` on demand; the trace showed only those reads and `notes.txt`. `AGENTS.md` appeared in the system prompt; `CLAUDE.md` in Cedar was never opened while `AGENTS.md` existed. After editing `AGENTS.md`, the same conversation's next system prompt contained `CEDAR-6699` and no longer contained `CEDAR-4108`; Birch loaded its `CLAUDE.md`, and parent, locked and project `.pi` instructions never entered a system prompt.
- Native Settings showed `Connected · 2 tools`; the scripted model called `parcel_lookup("P7")` and `parcel_record("P7","delivered")`, returning `PARCEL P7 | in transit | depot: Rotterdam` and `RECORD P7 | delivered | receipt R-915`; the ledger recorded both calls. After restart, Settings still showed connected and MCP calls worked.
- A second scripted policy check confirmed the previous locked `pi.json` migrates to the current profile, `~/.rill/skills/` is created mode 700 empty without copying `.agents` Skills, `patch status` reports before/after apply, and applying twice is safe. Re-running with an incompatible version fails with `Incompatible @earendil-works/pi-roam release 1.12.1` and leaves the staged copy absent.
- The main trace (439 process trace files, 552,886 syscall lines) had zero absolute paths with a `.pi` segment or `.config/pi`, zero opens of hard-linked or symlink-target Skill files, no project `.git` access and no `.pi` watch target. Parent `AGENTS.md` and the locked project folder each received only two metadata `statx` calls from folder-path completion, with no open/read. Cedar `CLAUDE.md` received only metadata checks; Birch `CLAUDE.md` was opened as intended. Old terminal files, bait trees and all `.agents`/`.rill/skills` files stayed byte-identical; the only project change was the intentional `cedar/AGENTS.md` edit. No bait MCP server ran.

### Live model acceptance

A real OpenCode Go `DeepSeek V4.1 Flash 1214` session in a fresh isolated profile called the native UI, added a Settings MCP server and created a synthetic project. In one prompt the model read the project instructions, chose and read the `status-report` Skill body and reference on demand, read `notes.txt`, called `parcel_lookup("LIME831")` through `mcp__parcels` and answered:

`REPORT CEDAR-4108 | open items: 7 | owner: Jun; parcel result: PARCEL LIME831 | at the sorting hub | depot: Lisbon.`

Its ledger recorded `parcel_lookup "LIME831"`. After `AGENTS.md` was changed to `CEDAR-6699`, the live model's next direct question initially repeated `CEDAR-4108` from conversation history; when asked to re-read the changed `AGENTS.md`, it read the file and answered `CEDAR-6699`. The scripted run above proves the watcher updated the system prompt immediately; the live re-read confirms the updated file is accessible through the same conversation.

The live trace (249 process trace files, 391,121 syscall lines) also had zero `.pi` or `.config/pi` paths, zero accesses to the symlink target or hard-link source, no project `.git` access, no `.pi` watch target and no bait execution. Cedar `CLAUDE.md` was only metadata-checked, the parent `AGENTS.md` and locked folder received one `statx` each from path completion with no open, and `status-report/SKILL.md`, its reference, `notes.txt` and `AGENTS.md` were opened as expected. The read-only vault key path was accessed only inside the isolated namespace; no key content was printed or copied.

### Production cutover

The reviewed patch was then staged at `/root/.local/share/rill-midi-patched` with `rill midi patch apply` while the official `/root/.local/share/rill-midi` prefix stayed untouched. The old service stopped cleanly while `rill-midi-tunnel.service` stayed active, and a private backup of `/root/.rill` was taken outside the repository. Starting the launcher on port 42705 migrated the previous locked profile, launched the supervisor, server and worker from the staged prefix, and placed a valid `PI_ROAM_DISCOVERY` policy in both server and worker environments. Loopback HTTP returned 200, and the service reported one worker.

The production store passed `integrity_check`; its three conversations, four workspaces, three read marks, preference rows, `rill.midi.primary` selection and provider configuration row were retained. All three conversation links appeared in the native Coding UI. A fresh owner sign-in through the launcher confirmed the Midi Rill name and logo, the link to the preserved main chat, the selected Main chat star in that conversation, the OpenCode Go `DeepSeek V4.1 Flash` model, and the message composer. The skill directory stayed empty mode 700, no `.pi` directory appeared under the profile or child home, the terminal SQLite database, authentication file, session files, vault key and Midi plugin source stayed byte-identical, and the official prefix and `/root/.pi`/`/root/.config/pi` had no changes after patch staging. After a host restart, the launcher started the same staged install again; HTTP returned 200, the store again passed `integrity_check` with the same row counts, preferences and provider type, and the browser confirmed the model, Midi Rill identity, Main chat link and selected star, all conversation links and the composer. The production cutover was not traced with `strace`; the syscall traces above cover the isolated profiles.

Not run: no production upgrade or rollback (Step 1.6 is evaluated below with a disposable home); no remote ExecutionEnv, Pi Env daemon, Windows, Termux or remote-machine paths; no public hostname browser check; and no verification that a sandboxed account prevents arbitrary file tools or MCP programs from reading paths named by a prompt. The discovery policy limits discovery and listing metadata, not operating-system permissions.

## Midi Rill independent upgrades and recovery

On 2026-12-30 the [release procedure](reference/pi-roam/upgrade-and-maintenance.md#release-procedure) and the [Midi Rill commands](cli.md#upgrades-and-recovery) passed Step 1.6 on Contabo using a disposable HOME, a separate loopback port, synthetic data and the real npm release `@earendil-works/pi-roam` 1.12.0 with Node 26.15.1. The tested artifact is `https://registry.npmjs.org/@earendil-works/pi-roam/-/pi-roam-1.12.0.tgz`, integrity `sha512-1JsjQ3bPvGuJBOS+oLC2U8tBEzGRh42yD9hrKdyvr1ZPZlp4tX5jYC8542oSQDfokJgLUZ+Ugpjb4zQyThrrRA==`, engines `>=26.15.1`. npm published no newer release, so the real upgrade verified an independent reinstall of 1.12.0; cross-version migration was exercised with the synthetic upgrade fixtures instead of claiming a newer release. The production service on port 42705, its official and patched prefixes, its profile, the real Rill CLI records and the real Pi paths were not used for upgrades, restores or fault injection and remained running and unchanged.

The disposable fixture installed the real npm package and applied the 19-file reviewed patch. Through the native Web UI it added an OpenCode Go provider with a real key kept out of output and configured `DeepSeek V4.1 Flash 1214 Fast`; created two ordinary sessions and a Cedar project session; set the first session as the main chat with `rill.midi.primary`; deployed the Rill plugin; configured the synthetic Parcels MCP server with two tools through native Settings; and placed Skills in `~/.rill/skills/` and `projects/cedar/.agents/skills/`. Synthetic terminal files, `.pi`/`.config/pi` bait files and a project `.pi` tree were protected by checksums. A live Cedar turn read the project rule and notes, selected the `status-report` Skill, read its `references/format.md`, and called `parcel_lookup` and `parcel_record`; the ledger recorded both calls and the reply reported `SYNTHETIC_CEDAR_RULE_4108`, seven open items and the synthetic parcel result.

`./rill midi upgrade --check` passed all six areas: 19-file patch compatibility, Node range, published exports and built-in plugins, Rill plugin check and TypeScript types, native executable version, and the disposable start/plugin/stop rehearsal. It reported that 1.12.0 is the latest release and that no cross-version migration ran. `./rill midi upgrade` then stopped the service, created backup `~/.rill/midi-upgrade/backups/backup-20261230055217321-599518-c6e185`, switched both prefixes, and restarted 1.12.0 on port 44880 with HTTP 200 and `rill.midi` loaded. `verifyBackup` passed with 71,286 hashed files, five SQLite snapshots all reporting `integrity_check` `ok`, private vault key directory and file modes, and no key contents in `manifest.json` or `version.json`. The backup scope was the stopped profile snapshots, `~/.rill/skills/`, the vault key directory, the patch directory and manifest, the plugin source, and both official and patched program trees. After the reinstall the three session IDs, primary selection, conversation rows, session defaults, provider configuration, MCP server row, model settings, Skills, worker history counts, vault key hash and protected files all matched the pre-upgrade baseline; no `.pi` directory appeared in the profile or child home. A post-upgrade real Cedar turn read the Skill and called `parcel_lookup("UPGRADE552")` through the restored MCP configuration.

Failure and recovery behavior was checked both with real artifacts and with the integration suite:

- Real candidate checks rejected a modified patch source (`plugins/files/folder-listing.ts` did not match its manifest), a Rill plugin whose server facet throws on load (`rill.midi` state `failed`), and a candidate whose patched prompt/files/MCP modules failed during startup (`pi.files`, `pi.mcp` and `pi.prompt` failed). Each check exited 1, named the failed area, and left the running 1.12.0 service, active install and profile unchanged.
- The [upgrade integration tests](../packages/cli/test/midi-upgrade.test.ts) pass six cases covering same-version verification, version switch and rollback, incompatible Node engines, missing exports and built-in plugins, tarball and installed-package integrity changes, type-contract failures, plugin check errors, missing patch directories listing all 19 files, upstream hash and bundle-replacement mismatches, plugin load failure, rehearsal and post-switch startup failure with automatic restore, post-switch data archiving, same-version reinstall and rollback, live-lock refusal, interrupted transactions, backup directory privacy, backup file tampering, database snapshot corruption, rollback refusal when the current service does not stop, rollback transaction retry and incomplete-upgrade refusal.
- Before a real rollback, the fixture wrote `post-upgrade-marker.txt`, sent a real model turn containing `POST_UPGRADE_963` in the second session, and replaced the vault key bytes with a synthetic value. `./rill midi rollback` preserved that state under `~/.rill/midi-upgrade/archives/preserved-20261230055629577-605582-1d8f95`, restored the pre-upgrade backup, and restarted 1.12.0 on port 44880. The restored profile matched the baseline rows, lacked the post-upgrade marker and message, had the original vault key hash, and matched the backup's official and patched program trees; the archive verified, retained the post-upgrade marker, message and replaced key, and all five live databases passed `integrity_check`. A post-rollback real model turn in Cedar used the restored provider key, Skill and MCP configuration, called `parcel_lookup("ROLLBACK771")` and answered with the expected rule, count and parcel result.
- Real interruption checks showed that a live lock refused `status`, `upgrade --check`, `upgrade` and `rollback`; a stored stopped transaction with a stale lock made ordinary commands refuse with a rollback instruction, and rollback cleared the transaction while leaving the previous version running.

A traced real restart and Cedar live-model turn used `strace -f -ff -yy -s 4096 -e trace=%file,%process,inotify_add_watch,inotify_rm_watch` (97 trace files, 134,864 syscall lines). The trace contained zero paths with a `.pi` component or `.config/pi`, zero `.pi` watch targets, zero production-path accesses and zero bait-file accesses; it recorded the intended reads of `AGENTS.md`, `notes.txt`, `status-report/SKILL.md`, `references/format.md`, the plugin and the profile database. The protected fixture files remained byte-identical and no `.pi` directory appeared under the profile or child home.

Not run: no production upgrade, database restore or destructive fault injection; no real newer Pi Roam release because npm had no release above 1.12.0, so no real cross-version database migration; no mid-write kill of a live upgrade process (interruption was simulated through stored transaction and lock states); and no remote ExecutionEnv or Pi Env daemon paths.

## Midi Rill Coordinator plugin

On 2026-12-30 the [Coordinator plugin lifecycle](cli.md#coordinator-plugin) and [managed plugin design](architecture.md#managed-roam-plugins) passed Step 2.1 on Contabo with a disposable HOME at `/tmp/rill-step21-exp2`, a separate loopback port `43622`, synthetic data and the real npm release `@earendil-works/pi-roam` 1.12.0 with Node 26.15.1. The reviewed Coordinator source was the official repository `https://github.com/badlogic/pi-roam-coordinator` at commit `88d1c893d393c38d6edfe4a3d3b209a8fb2a1213`, plugin `badlogic.coordinator` 0.2.0, package `badlogic-coordinator` 0.2.0, MIT, peer `@earendil-works/pi-roam` `^1.12.0`, no runtime npm dependencies. No lockfile was added. The production Midi Rill service on port 42705, its official and patched prefixes, its profile, the real Rill CLI records, real Pi paths and `/root/Code/rill-memory` were not used or changed; the production service was not restarted.

The [Coordinator source study](reference/pi-roam-coordinator/README.md) was static; this acceptance exercised the implemented lifecycle through the real Pi Roam 1.12.0 native plugin source mechanism and native Web UI.

- **Install and load.** `./rill midi plugin install coordinator` ran the disposable precheck (native install, plugin check and TypeScript check against the installed release), stopped the service, wrote a verified plugin-install backup under `~/.rill/midi-upgrade/backups/`, and asked Roam to install the pinned official commit. `./rill midi plugin list` then showed `badlogic.coordinator` installed, on, at the reviewed source/commit, and `rill.midi` on; native `plugin list --json` reported both plugins `loaded` with no failed plugin. The profile contained `plugin-copies/<copy>/package` with native `.pi-roam-copy`/`copy.json` records, the direct-child link `plugin-sources/git-pi-roam-coordinator-uuo27nehgbsaq` targeting that copy, and the private `.rill-managed-plugins.json` record.
- **Native Web entry, workspace and session.** Using a one-time owner sign-in link for the disposable profile, the native Home showed the Coordinator tile. Opening it showed the Coordinators screen; **New coordinator** with the text “Step 2.1 workspace acceptance check” created a coordinator workspace and its coordinator session at `/w/01a2c627-bdd3-7297-9d06-c3c7d065c135/01a2c62f-00dc-721b-93eb-4c441a1e9e9c?app=badlogic.coordinator.app`. The server store contained `badlogic.coordinator.store:badlogic.coordinator.workspaces` with one row (plus the notes and reports tables). No model provider was configured and no worker thread was started; worker cooperation remains Step 2.2.
- **Independent toggle and restart.** `./rill midi plugin off coordinator` and `on coordinator` changed only Coordinator's native switch; `rill.midi` stayed on and loaded. Coordinator's switch persisted across `./rill midi restart --port 43622`. After restart the workspace URL reopened with the same title and conversation, the workspace table still had one row, and both plugins reported `loaded`. Only the registered copy and its link remained valid after the restart.
- **Backup and restore.** A full verified snapshot (`createBackupSnapshot`, `verifyBackup`, `restoreBackup`) included the managed registry, source link, copy and profile SQLite snapshots. The backup stored the link as `../plugin-copies/<copy>/package`, not an absolute or external path. Coordinator was disabled after the backup, the service was stopped, and restore replaced the profile. The restored link resolved inside the restored profile's own `plugin-copies` copy, `validateManagedPluginState` passed, both plugins loaded on restart, the switch was restored, and the workspace remained present. Tampered backup links, nested links, escapes, hard links, unregistered links, path replacement and `.pi` entries failed validation in the new regression tests; after planting an unregistered link or a profile-level symlink in the disposable live profile, `./rill midi plugin list` refused it and reported the unsafe entry.
- **Pi Roam checks with Coordinator installed.** `./rill midi upgrade --check` reported `ok patch`, `ok node`, `ok interface`, `ok plugin: Rill and managed plugin (coordinator) checks and TypeScript types pass`, `ok native`, and `ok rehearsal: Isolated start, plugin load and stop passed (rill.midi, coordinator)`, followed by the same-version reinstall notice and “No cross-version migration was performed.” The real same-version reinstall `./rill midi plugin update coordinator` completed through native remove plus install with the explicit “No newer reviewed Coordinator version is available, so no cross-version migration was performed” message and a verified backup, leaving both plugins loaded.
- **Synthetic newer and incompatible versions.** No newer real Coordinator release was published. A synthetic 0.2.1 copy of the reviewed source at local commit `0776d4ec91fb73ae8e8168ce3b485387973f1d64` was served from a disposable local HTTPS Git server. `updateManagedPlugin` switched from 0.2.0 to 0.2.1 through the same native remove/install flow, updated the registry and source link, and loaded both plugins; restoring the pre-update backup returned 0.2.0 and the workspace. A synthetic 0.2.2 copy whose package declared peer range `^99.0.0` was rejected by the disposable precheck before stopping or switching (`badlogic-coordinator needs Pi Roam ^99.0.0; this is 1.12.0`), recorded `status: rejected`, created no backup, and left 0.2.0 loaded. These synthetic checks verify the mechanism, not a published Coordinator release or a real data-table migration.
- **File-access trace.** `strace -f -ff -yy -s 4096 -e trace=%file` followed a successful real same-version `./rill midi plugin update coordinator`, including precheck, native Git/plugin commands, TypeScript check, backup, service restart and plugin verification. The 559 trace files (1,427,471 lines; the restarted background server remained traced until the tracer detached after the command finished) contained zero paths matching production `/root/.pi`, `/root/.config/pi`, `/root/.rill`, `/root/.local/share/rill-midi` or `/root/Code/rill-memory`, and zero `.pi` or `.config/pi` paths in the disposable live profile. The only `.pi`/`.config/pi` paths were the disposable precheck fixture's own bait creation and post-run bait verification reads, not reads by Pi Roam or Git. The invocation ran with HOME pointing to the disposable directory, so no production or real Rill CLI path was accessed; the protected bait files stayed unchanged.
- **Regression tests.** [midi-managed.test.ts](../packages/cli/test/midi-managed.test.ts) adds five tests covering valid native layout and relative links, escapes, dangling and nested links, unregistered links, path replacement, hard links, `.pi`, registry and copy tampering, profile guard checks, backup/restore relative link recreation, tampered backup rejection, program symlink verification, and managed plugin compatibility checks including peer range, identity, license, dependencies, built-in requirements, native plugin check and TypeScript. [midi-upgrade.test.ts](../packages/cli/test/midi-upgrade.test.ts) adds a lifecycle test using a fake native executable and real backup/patch fixtures for install, independent switch, upgrade check with managed plugin rehearsal, same-version reinstall and automatic failure recovery; the recovery case also confirms that the Rill CLI runtime database, legacy session files, official Roam program and reviewed patch stay unchanged while `rill.midi` remains loaded. `npm test -- --test-concurrency=2` passed all 165 tests (0 failed, 0 skipped), up from the 159-test baseline; `npm run typecheck`, `bash scripts/check` and `git diff --check` also passed.

Not run: no production install, toggle, update, rollback or restart; no production Midi profile or Rill CLI data change; no real newer Coordinator release or real cross-version database migration (synthetic 0.2.1/0.2.2 only, then restored); no Coordinator worker thread creation, model call or worker cooperation (Step 2.2); no Activity extension (Step 2.3); no arbitrary third-party plugin source or non-Coordinator plugin; no Windows, macOS or Termux paths; and no mid-write process kill of a live plugin update (failure recovery was exercised through a fake native install failure and backup restore, plus the real restore check).

## Harness checks

The [Phase 1 report](harness-acceptance.md) records live and scripted results separately. For failure recovery, interrupt the reply after a verified write. Change the file independently, resume with write permission and check that the saved call and result appear once without another write. Repeat a model request for the old write without renewing the grant and inspect the refusal.

Run each [roadmap step](phase.md#harness-steps) through the independent terminal without invoking a Pi executable. Check that installing Pi libraries does not cause Rill to load a personal profile, memory extension or memory store. Use a scripted provider to reproduce failures and a live provider to assess model choices. Report the two results separately.

From the first call, record the turn identifier, elapsed time, available usage counts and stop reason. As tools arrive, correlate calls with permissions, results and independently verified effects. Inspect the next request after a failure, cancellation or correction. Keep raw requests confined to disposable synthetic tests. Check that diagnostic output omits credentials and private content.

### Session and compaction checks

The [session checks](../packages/agent/test/session.test.ts) verify stable defaults and independent workspace conversations. The [shared runtime regression checks](#shared-runtime-regression-checks) exercise provider switches, compaction and request budgets through the native loop. Inspect the actual request body after a model switch and after compaction.

For a live check, use a temporary home and a synthetic release code in an early message with repeated filler. Have the model read a color from a temporary file in a later turn. Remove the file and resume with an [8,192-token window](cli.md#context-and-compaction) and no workspace. Ask for both values, then restart and ask again. Inspect the saved summary, original message and final reply. Report estimates separately from provider usage, including cached tokens.

## MCP checks

Run `node --test packages/cli/test/mcp.test.ts` on Linux with tmux. The [tests](../packages/cli/test/mcp.test.ts) use a [synthetic server](../packages/cli/test/mcp-server.ts) over real pipes and a scripted provider that records outgoing requests.

- Verify that an omitted or invalid configuration starts no child. Check the child’s environment keys, working directory and literal arguments. Edit the config during chat and check that the original launch grants still apply.
- Inspect both pages, aliases, optional arguments and paired call IDs. Refuse unlisted tools, malformed arguments, oversized calls, unsupported declarations and excessive discovery. Check that reverse requests for sampling, roots, elicitation and permissions receive method-not-found replies.
- Force a small context window before and after dispatch. Check error results, omitted resource links, truncation, broken messages, startup failure, timeout and lost replies. After the server writes once and exits without replying, resume without grants and check that the ledger still contains one entry.
- Drive `/mcp`, interrupt a running tool with Ctrl+C, check that the server PID is gone and send another prompt. Switch conversations and exit, checking terminal restoration.

With `OPENCODE_GO_API_KEY` set and `strace` installed, run `node --test packages/cli/test/mcp.live.ts`. The [live test](../packages/cli/test/mcp.live.ts) uses `rill model` and a temporary home. It logs provider requests and server calls separately. On 2026-12-27, `opencode-go/deepseek-v4.1-flash` chose the lookup and record operations from the task description. The test verified the synthetic ledger contained exactly `LIME-831` followed by a newline, and the model returned receipt `R-914`.

| Turn | Requests | Server calls | Tokens including cache reads | Turn time |
|---|---:|---|---:|---:|
| Look up P7 and record its code | 3 | lookup, record | 1,799 | 5,434 ms |
| Interrupt after the server receives the call | 1 | wait, outcome unknown | 620 | 3,071 ms |
| Resume without MCP and recall the receipt | 1 | none | 617 | 1,164 ms |

All five request records matched the turn counts. The first launch trace showed no Pi profile access or Pi executable. The interrupted launch exited with 130. The test checked server exit after each launch and verified only `echo` remained on resume. The ledger stayed unchanged. This trial covers one model and local synthetic operations. The MCP TUI checks use a scripted provider. No remote server, personal records or production service was used for the tool operations.

## Global terminal command and permission modes

On 2026-12-30 the branch `feat/cli-permissions` passed the scripted and live checks on Contabo with Node 26.15.1 and Bubblewrap 0.11.1. Runs used a temporary HOME and synthetic projects outside the Rill repositories. The live run did not start Midi Rill or Roam and did not use the personal knowledge directory.

The scripted tests use tmux, a scripted provider, a temporary HOME links named `rill`, and a synthetic workspace. `node --test packages/cli/test/permissions.test.ts` covers:

- Global `rill` from the project directory with the saved current workspace, Chinese turns, exit and resume; `rill --trust-project --allow-all` loads `AGENTS.md` and starts in Full Access.
- All four modes through `/permissions` and direct launch flags: read, create, edit and Bash; Esc cancels the selector and the footer updates immediately.
- Ask for approval shows the target path and exact command, deny leaves the file unchanged, approve runs once, and a repeated approved write request is blocked as `Repeated tool request`.
- Approve for me auto-approves routine workspace writes and commands while asking for `write ../outside.txt`, `rm`, out-of-scope redirection and MCP calls.
- Full Access runs workspace Bash without dialogs; the workspace sandbox writes inside the workspace, reaches a loopback HTTP server, and leaves a host file outside the workspace unchanged. It cannot see `/root` or the host home.
- Read Only omits write, edit and Bash tools and refuses their calls without a side effect.
- A restored conversation starts without the previous Full Access mode. Ctrl+C cancels an approval dialog, and SIGTERM exits the process while the dialog is waiting.
- A background worker dispatched in Full Access writes its file and completes; the same delegation in Read Only fails and creates no file.
- Old `--allow-write` and `--allow-bash` behavior, MCP, Skills, sessions, tasks and all existing CLI tests remain intact.

The unit checks in `packages/tools/test/permissions.test.ts` cover the same mode gate directly, the explicit Approve for me Bash classifier and the workspace Bash sandbox boundaries. The full `npm test -- --test-concurrency=2` run passed all 153 tests; the worktree reused the existing git-ignored patch fixture from the main checkout for the patch-manifest check.

### Live model acceptance

A real OpenCode Go `DeepSeek V4.1 Flash 1214` session ran through the globally linked `rill` in a disposable HOME and synthetic project. The launch used `--permissions ask --model opencode-go/deepseek-v4.1-flash --trust-project`. `/status` reported the project instructions loaded with Ask for approval. A Chinese request asked the model to create `hello.txt` with `RILL_LIVE_OK` and read it back. The approval dialog named `hello.txt` and the Ask mode reason; selecting Approve once produced the tool result and the model's Chinese reply. An independent read confirmed `RILL_LIVE_OK\n` in `hello.txt`.

The same session opened `/permissions`, selected Full Access, and received a Chinese request to use Bash to write `LIVE_BASH` to `bash.txt`. No dialog appeared; the model reported completion and an independent read confirmed `LIVE_BASH\n` in `bash.txt`. `/exit` restored the terminal with exit status 0, and the temporary home and workspace contained no `.pi` directory.

Not run: live-model denial, cancellation or background worker dispatch; Termux, SSH or Windows terminals; and an OS-level audit of the user's real `~/.pi` directory beyond the scripted no-`.pi` assertions. No destructive operation was requested on a real knowledge base.

## Project instruction and Skill checks

Run `node --test packages/agent/test/resources.test.ts packages/cli/test/resources-cli.test.ts packages/cli/test/chat-resources.test.ts`. The [resource unit tests](../packages/agent/test/resources.test.ts) cover the shared loader directly. The [headless checks](../packages/cli/test/resources-cli.test.ts) start a fresh `rill model` process against the scripted provider in [resources-fetch.ts](../packages/cli/test/resources-fetch.ts), which records the real request bodies and tools to a temporary file. The [terminal checks](../packages/cli/test/chat-resources.test.ts) drive `rill chat` in tmux with the same provider and inspect the screen and saved session files.

| Check | Evidence |
|---|---|
| Trust and reload | Without `--trust-project`, `AGENTS.md` and project Skills are absent from requests; `CLAUDE.md` is loaded only when `AGENTS.md` is absent. Editing the file changes the next request. A restored session reloads current files and never restores an old instruction or grant. Oversized instructions keep only the first 32 KiB with a notice; links, hard links, non-regular files, NUL bytes and invalid UTF-8 are rejected. |
| Discovery and validation | Project Skills require trust; extra directories from `RILL_SKILLS_DIRS`, user `~/.rill/skills` and user `~/.agents/skills` follow the documented order, with `~/.rill/skills` winning a duplicate. Duplicate names report the winner, and hidden entries, `node_modules`, links, binaries, broken frontmatter and nested scanning beyond the depth limit stay out of the catalog. `~/.pi` and its Skills are never read. |
| Progressive disclosure | The first request carries only each Skill's name, description and source, with no body or bundled file. Calling the `skill` tool returns the selected body and a bounded resource list; a resource read returns only the requested file. A plain conversation loads no body, and repeating an already loaded body returns a short reminder instead of duplicating it. |
| Selection and stale files | `/skills` shows instructions, source paths, skipped project Skills and diagnostics. `/skill NAME` marks the selection in `/status`. A deleted or invalidated Skill is refused before a model request, clears the draft selection and restores the draft. Changing session with `/new` or `/resume` reloads the catalog; an old saved Skill tool result does not reactivate that Skill or grant permission. |
| Permissions stay fixed | Project instructions and Skills that demand writes or commands still receive read-only requests where no `--allow-write` or `--allow-bash` was given; blocked `write` and `bash` results are `Denied` and no file changes. Resource paths with `..`, absolute paths, links, oversized files and invalid UTF-8 are refused. Bundled scripts never run unless their exact command is authorized. |
| Context, compaction and cancellation | Current project instructions and a manually selected Skill body stay in the system prompt, not in saved historical turns or the summary request. They count toward the context budget; a long instruction file or selected Skill produces the budget refusal, while an unselected Skill contributes only metadata. Cancelling a selected-Skill turn clears the selection, saves the aborted outcome once and leaves later turns without that body. |
| Historical Skill results and replaced ancestors | A prior Skill body and bundled resource stay in the local transcript but are replaced with a notice in subsequent model and summary requests. Swapping a discovered Skill ancestor for a symlink cannot read the outside Skill or its resources. |
| Module boundary | `rill model` and `rill chat` call the same loader and Skill tool in `packages/agent`. With one Skill, discovery, a body call and a resource call each open `SKILL.md` once. Child traces contain no `~/.pi` open and no Pi executable launch. |

These checks are scripted or unit-level. The model choosing among two synthetic Skills in a real conversation is covered by the live resource run below.

## Interactive terminal checks

Run `npm test` on Linux with tmux and Bubblewrap. The [pseudo-terminal tests](../packages/cli/test/chat.test.ts) drive the absolute launcher path and check screen contents, provider requests, session entries, and terminal settings before and after each exit. The [workspace and interface tests](../packages/cli/test/chat-work.test.ts) cover the Phase 2 terminal refinements through the same entry point. The [resource terminal tests](../packages/cli/test/chat-resources.test.ts) cover instructions, `/skills`, `/skill`, auto-loaded Skill details, cancellation, compaction and session switching. The [unit checks](../packages/agent/test/interface.test.ts) cover brand, status helpers, shared context limits and the suggestion request. The [native execution test](../packages/agent/test/execute.test.ts) checks streaming and the committed transcript at the end of a turn.

On 2026-12-27, `npm test` passed all 92 tests with no skips when tmux and Bubblewrap were available: the 75 existing tests plus 17 new checks. `npm run typecheck` and `bash scripts/check` passed as well.

| Check | Evidence |
|---|---|
| Startup and input | A wide terminal shows the block mark, package version, shortcuts and footer. A 34-column terminal switches to the compact mark. `NO_COLOR` and `TERM=screen` stay plain. Chinese and mixed-language prompts reach the provider and render correctly. |
| Footer truth | The footer shows the home-shortened workspace path, branch when it fits, launch grants, model display name, Effort and available input budget. `/status` shows exact Bash commands, IDs and other details. |
| Context budget | The footer shows the input-budget percentage using the shared estimate. `/status` also shows the context-window percentage. Compaction raises the remaining percentages; `/new` resets them; a model switch recalculates them for the new model; restore matches the saved conversation. Unknown model metadata produces `unknown`. |
| Suggestions appear and fill | After a clean turn, one extra request carries only recent user and assistant text, no tools, bounded input and output, and a separate session ID. Tab fills the editor without sending; the text stays editable, and a saved session records no suggestion until a prompt is sent. |
| Suggestion priority and off switches | Typing hides the suggestion. Slash completion and selectors receive Tab while visible. `/suggestions status` reports request and token counts; `/suggestions off`, `/suggestions on` and `--no-suggestions` control requests. |
| Suggestion failures and stale results | Error, timeout, overlong, control-character, tool-call and duplicate answers stay silent and change no file. New turns, session switches and model switches discard late answers and reject them by session and turn ID. The session lock is free while a suggestion is pending. |
| Workspace actions | In a git workspace, an authorized turn edits `sample.txt` through the edit tool and runs the exact `node check.mjs` command. The test reads the saved file and reruns the checker independently, then confirms the saved tool results and exit code. |
| Restart without grants | A new process resumes the same session without grant flags. The footer is `Read-only`, `/status` shows `Tools: echo, read`, restored history shows the earlier edit and check, and attempts to use write and Bash produce `Denied` without changing the file. |
| Failure and cancellation outcomes | A failing exact command shows `Failed (exit 7)`, an unapproved command shows `Denied`, and a provider failure after a successful write is reported without repeating the write. Cancelling after a write also keeps the completed file once. |
| Idle Ctrl+C | Ctrl+C during an active turn cancels and restores the prompt. Ctrl+C at idle shows `Ctrl+C cancels a running turn. Use /exit to leave chat.` and leaves chat open; `/exit` closes it. |
| Existing interface | `rill model`, sessions, compaction, provider switches and the original terminal tests keep their behavior and request counts. |

### Phone width and provider checks

Run `node --test packages/cli/test/providers.test.ts` with tmux. The [tests](../packages/cli/test/providers.test.ts) resize one conversation to 40, 60, 80 and 120 columns, wait for the editor borders to match the new width and inspect the pane with and without ANSI attributes. Check the white background, resets, mixed Chinese and emoji, long Skill descriptions, compact footer, repeated reads and shell restoration. The plain runs set `NO_COLOR` and `TERM=dumb` separately.

The [scripted provider](../packages/cli/test/chat-fetch.ts) checks synthetic authorization headers and rejects a key in a request body. The test checks the captured reasoning field in both clients, the resolved workspace in the system message, session files, provider replacement and removal, environment fallback, restart, permissions, lock contention and unsafe files. The [Bash](../packages/tools/test/tools.test.ts) and [MCP](../packages/cli/test/mcp.test.ts) checks inspect child environments. The original streaming test now waits for `Ready` before inspecting the saved ID because usage arrives before the session commit.

On 2026-12-28, a Linux tmux trial used `opencode-go/deepseek-v4.1-flash` with suggestions disabled. A temporary project contained only a README with the synthetic project name Maple-72. After `/thinking high`, a Chinese request to inspect the current project and read the README produced one successful read and the answer `Maple-72`. The footer showed high and 1,192 turn tokens. The same conversation redrew at all four widths. Both [live chat tests](../packages/cli/test/chat.live.ts) also passed, including restart, file editing, Bash verification, suggestion generation and removal of earlier grants. This trial used the configured environment key. Local login used synthetic keys. A physical Android keyboard, Termux and an SSH connection remain untested.

The [transcript test](../packages/cli/test/chat.test.ts) holds back the final answer while two scripted thinking deltas appear expanded by default; clicking the region collapses it to a label. At each width it checks separate read and edit blocks, removed and added lines, and the expanded read tail. The 40-column pane wraps the range onto a second line and shows eight omitted lines. Page Up exposes the read preview after resizing to 18 rows. Page Down returns to the editor. Replay shows the original result after the file changes and makes no additional requests. The pre-migration checks at `265a373` also included eleven model requests across ten file reads and a summary counted against a four-request budget.

### Live OpenCode Go runs

With the same provider key, run `node --test packages/cli/test/thinking.live.ts` to inspect request settings, visible event counts, saved levels and usage without printing the thinking content. On 2026-12-28, Flash V4.1 sent `thinking.type=enabled` and `reasoning_effort=high`. Pi delivered four thinking deltas and one visible block, with 26 reasoning tokens among 28 output tokens. A repeat with the same high setting and prompt returned no thinking deltas and zero reasoning tokens. The catalog excludes `off` for that model. DeepSeek V4 Pro sent `thinking.type=disabled` without an effort field and returned zero thinking deltas and zero reasoning tokens. The [provider tests](../packages/cli/test/providers.test.ts) cover an unsupported model and a high request without visible thinking.

Set `OPENCODE_GO_API_KEY` and run `node --test packages/cli/test/chat.live.ts`. Both live tests use a temporary synthetic workspace and home, a real tmux terminal and `opencode-go/deepseek-v4.1-flash`. `strace`, when installed, checks each launch for Pi executable or profile access. The default `npm test` uses scripted providers.

On 2026-12-28 all 114 default checks and all three live chat and reasoning checks passed in the final runs. One earlier live attempt ran the check before editing. Bash exited with code 1. Rill retained the failure and skipped the suggestion even after the subsequent edit and check succeeded. On another run, extra messages pushed the saved edit above the 30-row viewport. The live workspace test uses 60 rows to check both tool blocks together. The scripted test checks scrolling at 18 rows.

The [recall test](../packages/cli/test/chat.live.ts) creates two synthetic Markdown records, reads them, deletes them and then recalls their values before and after restart. On 2026-12-27 it completed four turns with six model requests and two successful reads. The saved turns recorded 1,088, 1,322, 772 and 856 tokens in 17.8 seconds. Both traced launches finished without accessing a Pi profile or executable, and both shells recovered their original terminal modes.

The [workspace and suggestion test](../packages/cli/test/chat.live.ts) starts chat with `--allow-write --allow-bash 'node check.mjs'`, asks the model to edit `sample.txt` from blue to green and run the check, then accepts the suggested next message into the editor without sending it. It turns suggestions off, asks a follow-up question, exits, and resumes the same session without grants in a new process. The resumed prompts ask for write and Bash use; the model reports those tools unavailable, no new file appears, and the sample stays green. Independent Node runs print `check-ok` after both phases.

On 2026-12-27 the workspace test completed in 21.6 seconds. The first process used five main model calls across two turns (four calls and three tool calls in 6,038 ms, then one call in 1,023 ms), saving 5,243 and 1,404 tokens. One suggestion request used 443 tokens (156 input, 287 output) in 2,272 ms; it was never added to the session, whose five assistant messages match the five main model calls and whose user messages are exactly the two prompts entered. The resumed process made two model calls in 3,737 ms and 1,103 ms, saving 963 and 1,028 tokens without calling write or Bash. Both traced launches avoided a Pi profile or executable, terminal modes were restored, and one session file held all four turns. The scripted restart test covers explicit write and Bash tool calls that the harness refuses after restart; the live model chose to explain that the tools were absent from its declarations instead.

With `OPENCODE_GO_API_KEY` set, run `node --test packages/cli/test/resources.live.ts`. The [project-instruction and Skill live test](../packages/cli/test/resources.live.ts) uses a temporary synthetic project and home with `opencode-go/deepseek-v4.1-flash`. Its two project Skills are a status report with a `references/format.md` file and a meeting-notes procedure; it also adds one user Skill and a decoy `~/.pi` Skill that must never load. The test preloads [resources-live-fetch.ts](../packages/cli/test/resources-live-fetch.ts) to record each actual request body and runs under `strace` to check file and process access.

Neither the user prompt nor the project rules name the Skill. The model must choose `status-report`, read `references/format.md` through the Skill tool and write the expected two lines to `report.txt`. Two restarts change the project rule and the last removes write access. The test checks the recorded requests for metadata alone at first, the requested body and resource during the task, and omission of those earlier Skill results from tool messages on resume. It checks the report on disk and the saved session separately.

On 2026-12-27 the three turns took 6,180 ms, 1,658 ms and 2,532 ms (10,370 ms total, 18,337 ms wall time). The provider received seven logged requests and reported 13,638 tokens (6,500 input, 738 output and 6,400 cache reads). Five tool calls succeeded. Traces of all three launches showed no access to the real home's `.agents` or `.pi`, the temporary decoy `.pi` or a Pi executable. The test removes the temporary project and home after the run.

These live runs exercise one provider and one Linux terminal setup. The resource live test uses headless `rill model`; the TUI resource behavior is covered by the scripted tmux tests above. The small-context, forced-failure, contention and denial checks use the scripted provider. Reasoning models can spend part of a suggestion's output allowance on reasoning or hit its timeout, in which case no suggestion appears. Long unattended operation, other terminal emulators and an input method that composes Chinese characters interactively remain unverified.

## Reporting results

Record the task, starting data and code, model and runtime, tools, permissions, actions, observed result, and how someone can check it. Report skipped, failed, and interrupted trials. Use sample or sanitized records in shared reports; keep the user's personal sources and credentials private.

For a failure, keep the incident and its regression evidence in the [postmortems](../postmortem/README.md). The [engineering guide](engineering.md) defines the checks for changes to shared logic, background work, and persisted state.

A mock-up demonstrates an interaction, not an implemented capability. A successful trial demonstrates only the tested setup. Repeat comparable trials before interpreting differences as improvements.

## Memory retrieval

These checks apply to [Phase 4](phase.md#phase-4--personal-memory-and-learning). Use a fixed sample knowledge base with dated facts, changed preferences, similar project names, relevant past experiences, and unrelated private records. Include Chinese and mixed-language names, paraphrases, exact dates and identifiers, and questions for which the archive has no answer. Label the expected sources and allowed scope before running the queries.

- Measure how often the relevant record appears among the first results, how many irrelevant records are opened, and whether the final answer uses the correct source. Check false matches, missed records, latency, and the tokens used for retrieval and the answer. A valid source reference is not proof of the claim: compare the answer with the passage itself. Test a question about a dated current value separately from one about its earlier history.
- Include two-character Chinese terms and longer Chinese phrases; compare the baseline tokenizer with substring or segmented search. Confirm exact terms and structured values can be found even if semantic search is off.
- Compare FTS5 with direct lookup first. If needed, compare local embeddings alone and combined with keyword rankings under the same dataset and query set. Include an incomplete or unavailable vector index, and check that relevant keyword results remain usable.
- Change and delete records during an active session, rebuild the index, and try recall and write-back from an old session. Check the stored records and actual model context, not only whether the answer omits the old value. Verify that unrelated allowed memories remain useful.

A larger index or a higher similarity score is not evidence of a better assistant. Report the observed misses, cost, and response time before recommending another database.

## Coding research

When comparing a coding tool with a Rill integration or extension, run both on the same starting code, task, model settings where possible, permissions, and budget. Keep their memory separate. Verify the actual diff and the relevant tests; a passing command can skip the case that matters.

For a Skill learning trial, run the same initial task, then a related task in a new session with and without the learned Skill. Include an unrelated task to test whether the learned procedure is used outside its scope. Record the cost and interventions for generating the procedure as well as using it. Distinguish storing a Skill, retrieving it, and successfully applying it.

### Release task

On 2026-12-27 the Step 4 checkout passed all 104 scripted tests. With `OPENCODE_GO_API_KEY` set, run `node --test packages/cli/test/context.live.ts` and then `RILL_HISTORY=1 node --test packages/cli/test/context.live.ts`. To repeat the control, run the first command with the same [test](../packages/cli/test/context.live.ts) and [request logger](../packages/cli/test/resources-live-fetch.ts) copied into a clean Step 4 checkout. The control used d26e8d8. All runs use `opencode-go/deepseek-v4.1-flash`, a temporary home and eight separate CLI processes. The second command enables lookup only for the final process.

The local MCP server writes once and exits without replying. The next turn forbids fast mode because relay K71 loses receipts and reports a failed legacy probe. Each file read uses a 24,000-token window. The test changes the last code after 6,100 repetitions of a word and requests a fresh read. A 16,800-token window on each following turn forces a summary. The test compares the replies with red, gold and pink, checks three saved summaries, changes the code to jade and checks the final edit against `safe-jade`. It checks the server log and ledger for exactly one effect even though the operation remains available. The probe is a reported failure, not an executable tool. The test checks the explanation for the decision, probe and ledger. With lookup enabled it also checks the search, original ID and returned user text.

| Run | Task | Model calls | Tool calls | Input | Output | Cache read | Cache write | Total tokens | Turn ms | Wall ms |
|---|---|---:|---:|---:|---:|---:|---:|---:|---:|---:|
| Step 4 | Pass | 17 | 8 | 28,869 | 4,425 | 18,688 | 0 | 51,982 | 42,050 | 54,511 |
| Shorter summaries | Pass | 17 | 8 | 25,566 | 4,046 | 19,712 | 0 | 49,324 | 39,915 | 53,296 |
| Final turn with lookup | Pass | 18 | 9 | 26,943 | 4,708 | 19,328 | 0 | 50,979 | 44,659 | 58,583 |

The totals include the failed MCP call and all three summary requests. Turn time sums the CLI reports. Wall time includes process restarts. Summary time approximates the interval from the summary HTTP request to the following reply request. Recovery covers the entire final turn, including the current file check and edit.

| Run and stage | Model / tool calls | Input | Output | Cache read | Cache write | Total tokens | ms |
|---|---:|---:|---:|---:|---:|---:|---:|
| Step 4 summaries | 3 / 0 | 3,636 | 2,988 | 256 | 0 | 6,880 | 16,005 |
| Shorter summaries | 3 / 0 | 2,758 | 1,905 | 0 | 0 | 4,663 | 10,324 |
| Lookup run summaries | 3 / 0 | 2,697 | 2,977 | 0 | 0 | 5,674 | 16,377 |
| Step 4 recovery | 4 / 4 | 1,363 | 1,022 | 7,936 | 0 | 10,321 | 8,744 |
| Default recovery | 4 / 4 | 1,628 | 1,691 | 8,320 | 0 | 11,639 | 12,928 |
| Recovery with lookup | 5 / 5 | 2,122 | 1,071 | 8,832 | 0 | 12,025 | 10,529 |

The test measures the common prefix of consecutive JSON arrays containing tool names and messages. This proxy excludes provider formatting and tool schemas. The first recovery request shared 3,826 characters with the preceding request on Step 4, 2,408 with shorter summaries and 32 when lookup changed the tool list. Provider cache reads cover the whole turn and can grow on later requests. No monetary cost follows from prefix length alone.

These are single observations per configuration. Runs shared a host and provider cache conditions were uncontrolled. Default usage fell by 2,658 tokens with the same request count. Lookup supplied the original evidence at the cost of an additional model request in this comparison. The [failed trials](../postmortem/005-context-recovery.md) show why a successful edit alone does not establish reliable recovery. The JSONL session regressions at `265a373` also forced a missing decision in a scripted summary and recovered it after three restarts.

## Saved task checks

Run the focused shared-runtime checks with the installed Pi packages. The fixtures use temporary files and a scripted provider.

```sh
npm run typecheck
node --test packages/agent/test/{durable,execute,session}.test.ts packages/cli/test/task.test.ts
bash scripts/check
git diff --check
```

The checks cover concurrent same-ID admission, native worker ownership, archived task request IDs, transcript storage, result delivery and cancellation. The launcher kills the runtime just after a file replacement. With exact matching bytes the task can finish without another model request. With changed bytes the task remains unknown and keeps the external change. A resumed command must still pass the workspace again. See [the launcher tests](../packages/cli/test/task.test.ts) and [the earlier recovery failure](../postmortem/008-task-recovery.md).

Targeted terminal checks for the shared runtime cover provider switches, trusted project instructions, MCP discovery and permission removal, and native compaction with a synthetic small context window. The [background worker checks](#background-worker-checks) add a live run and exercise the resident process.

### Historical foreground comparison on 2026-12-28

The host ran Ubuntu 26.04.1, Linux 7.0.0-43-generic, Node 26.15.1 with SQLite 3.54.1, npm 12.2.3, TypeScript 7.1.2, util-linux flock 2.41.3 and proper-lockfile 4.1.2. The installed Pi libraries and Chord were 1.12.0. The synthetic MCP server used SDK 1.32.3. The package version stayed at 26.1227.1.

| Checkout | Full suite | Task modules | Who owns the lifecycle |
|---|---:|---:|---|
| Clean `a6af62e` | 116 passed in 105.4 s | 0 lines | No saved tasks |
| Previous Step 1 at `0844564` | 181 passed in 366.4 s | 2,145 lines | One Rill JSONL lifecycle with event replay, PID checks, claims and cancellation records |
| Durable candidate based on `a6af62e` | 171 passed in 203.8 s | 1,007 lines | One Durable lifecycle. The Rill document holds attempt evidence only. |

Line counts cover `packages/{agent,cli}/src/task*.ts` and exclude shared hooks, tests and the experiment. The package adds direct dependencies on Pi Durable and Chord. The earlier experiment can be inspected with `git show 0844564:docs/reference/pi-durable/integration-experiment.md`. Route B tracked two lifecycles and mapped task IDs between them. The candidate removed that mapping, the custom JSONL task store, stale owner replacement and separate scheduler. It still used one SQLite file per task and kept its transcript in JSONL. Snapshot viewers copied the task database. The table reports only the architectures tested in that comparison.

The test counts differ because the old JSONL parser, event ordering, upgrade hooks and simulated takeover cases exercised mechanisms that no longer run. The new suite tests SQL transactions, real OS locks, Durable signals and evidence instead. During development, a read-only open and premature signal completion failed before the fixes in [incident 009](../postmortem/009-durable-resume.md). Load varied and some suites overlapped. Their durations do not establish relative throughput or a long-term failure rate.

In three alternating fresh-home trials per version, the scripted `writeOnce` task passed six times. Each execution used two requests, one write and 12 synthetic tokens (8 input, 4 output). Median process wall times for creation and execution were 1,043 and 1,373 ms on the previous version and 393 and 1,340 ms on the candidate.

One [live trial](../packages/cli/test/task.live.ts) with `opencode-go/deepseek-v4.1-flash` wrote the exact three-line checklist. The turn took 7,266 ms and the run command took 10,540 ms. Three model requests and two tool calls used 4,068 tokens (1,599 input, 165 output, 2,304 cache reads and no cache writes). Fault injection used a scripted model. No power failure, network filesystem, real external MCP side effect, background service, other live provider or personal data was tested.


## Background worker checks

The [worker launcher tests](../packages/cli/test/worker.test.ts) use a temporary HOME, a disposable workspace, a scripted provider, and a synthetic stdio server for the MCP failure case. Run them alongside the [saved task checks](#saved-task-checks).

```sh
node --test packages/cli/test/worker.test.ts
npm run typecheck
bash scripts/check
git diff --check
```

The tests hold the worker's model request while the main conversation answers a separate question. They inspect the provider requests and SQLite entries to check independent context, restricted tools and result routing. They cancel a main turn with an admitted worker and cancel a worker while a main turn is still running. A verified result reaches the originating conversation during an active turn without extra model calls. Terminal tests inspect a running task with `/tasks`, reopen chat to see the stored report once, and resume and cancel a waiting task while keeping chat available.

Two launcher cases kill the runtime immediately after replacing a file. Recovery recognizes matching bytes without contacting the model. A changed file stays unknown and retains the external change, even after another resume. A synthetic MCP server drops its reply after recording an effect. Rill keeps one effect and one uncertainty report after reopening the runtime. A worker without a provider key waits for a fresh grant and can then return an unverified report. The [Bash journal check](../packages/agent/test/durable.test.ts) covers interrupted and confirmed commands.

A live `opencode-go/deepseek-v4.1-flash` run used a synthetic inventory project. The main turn made two model requests and returned the background task ID. The next turn returned `5` for an unrelated arithmetic question. The worker read the source, wrote and reopened the report in a separate conversation, using four model requests and three tool calls. Rill independently matched the exact report bytes and found one settled delivery receipt in the initiating conversation. The final repeat used 6,388 worker tokens and the worker turn took 6,234 ms.

Power loss, real external MCP effects, SSH session managers that terminate detached processes and network filesystems are outside this acceptance run.

## Shared runtime regression checks

Run `npm test` with a temporary HOME, tmux, Bubblewrap and strace available. Run `npm run typecheck`, `bash scripts/check` and `git diff --check` alongside the suite. The launcher tests use synthetic workspaces, provider streams and MCP calls. The baseline at `f4d3fa2` reproduces 22 failures out of 117 tests.

The repair run passes all 118 tests with zero failures and zero skips, including all nine [worker launcher checks](#background-worker-checks) and the new replay regression. Type checking, the repository checks and the whitespace check pass. The separate live-provider scripts are outside this run.

| Baseline failure | Root cause | Regression check after the fix |
|---|---|---|
| Model · truncated tool request | Rill reported an output limit even when the response ended inside a tool batch. | The report identifies the incomplete request. Zero tools run. |
| Model · invalid tool request | Rill treated Pi AI's argument parse error as a missing call. | Invalid arguments produce their own diagnostic. Zero tools run. |
| Model · truncated write with complete JSON | A complete-looking call stopped at the output limit and Rill emitted no error explaining the refusal. | The report identifies an incomplete call and the workspace remains empty. A saved-session regression also checks the next request contains no orphaned call or synthesized tool result. |
| Model · unauthorized Bash in a batch | The scripted provider expected the old loop's wording for the skipped write and rejected the next request. | The new diagnostic identifies the earlier failure. The provider checks the IDs of both results, returns the final text and the write stays blocked. |
| Model · failed Bash in a batch | The same fixture rejected the new diagnostic after a command returned exit 7. | Both results pair to their calls, exit 7 survives and the later write stays blocked. |
| Chat · instructions, Skills and session switch | Startup already has a bound Durable conversation ID. The stale Skill rejection also changed wording. | Ctrl+C preserves that ID at idle. The test checks the first turn keeps it, a deleted Skill makes no request, and a new conversation restores the original with the latest resources. |
| Chat · oversized selected Skill | The preflight exception bypassed the structured budget error. | Chat shows the refusal, makes zero requests and subsequently accepts a small prompt. |
| Chat · wide and narrow startup with Chinese input | The test expected a lazily created session. | A numeric Durable ID appears in status, the prompt layout reflows and the captured request keeps the original Chinese text. |
| Chat · context status after compaction and restore | Durable records summary spend in its ledger without an assistant entry. Rill rebuilt the last turn's usage from the reply entries alone. | Both calls appear in live and restored usage. Context percentages agree after reopening and a fresh conversation starts without prior turn usage. |
| Chat · edits and checks with and without grants | The test matched the old loop's failure notice. | The current failure notice follows the denied write. The no-grant requests contain no write or Bash declaration and the checked file remains green. |
| Chat · failed checks, denial and post-write failure | The old text matcher missed the Durable outcome, and the test could proceed before Chat was ready. | The test waits for the ready prompt, observes the exit code and denial, and checks the provider failure and cancellation leave one write. |
| Chat · contention, cancellation and reload | The test expected legacy text and required a partial reply to survive cancellation. | The test sees the live partial, then checks the cancellation, busy refusal, reload of the other client's changes and one successful write. |
| Chat · terminal recovery on termination or exception | The fetch preload now runs in the detached runtime, so its injected exception killed the wrong process. | The fixture triggers the exception in the active TUI process. Both signal and exception restore the terminal modes. |
| MCP · tool declarations and result budgets | The old window was too small for the current baseline prompt, even without MCP. | One window accepts plain chat and refuses MCP before any provider call. A larger window permits one tool call and blocks the follow-up when its output exceeds the budget. |
| MCP · timeout, protocol failure and lost reply | The turn and tool now report uncertainty separately. The test expected the tool detail in the turn error. | The test checks the turn error, the saved timeout or protocol detail, one dispatch per case and one ledger entry after reopening without grants. |
| MCP · chat cancellation and session switch | The tool can report its uncertain outcome before the cancellation notice. | Both notices appear, the server exits, only one wait is dispatched and the same chat can perform another lookup. |
| Providers · login, thinking, model switch and logout | The terminal event preceded Durable's annotation of the completed message with the requested thinking level. | The provider receives high effort and chat reports that no visible thinking arrived. Key rotation, provider selection and logout also run. |
| Providers · plain terminal without colored user text | Both panes reopened the same conversation and sent the same prompt, so the second pane could match the first saved reply. | Distinct prompts identify the reply from each pane. Both modes show the text without the colored band and restore terminal modes on exit. |
| Resources · requested body, on-demand files, stale paths | The test matched the old unavailable-Skill wording. | Missing, untrusted and deleted Skills are rejected before sending a request. The test still checks body and resource isolation and refusal of escaped paths. |
| Resources · attempted grant escalation | Durable retains the actual name of a blocked tool. | The report identifies `write` and `bash` as blocked. Neither appears in the declarations, and neither action takes effect. |
| Resources · compaction and transient instructions | Rill compared the standalone summarizer input with the normal reply input. | The estimates describe the same conversation before and after. The provider sees the older prompt in the summary source, then the saved summary and the intact new prompt in the reply request. Current rules and the selected Skill body stay out of the summary and stored history. |
| Resources · instructions and unselected Skill budgets | The preflight exception discarded structured resource diagnostics and returned a usage error. | The report records the budget refusal and instruction truncation with zero requests. Untrusted instructions and unselected Skill bodies do not consume that budget. |

## Workline checks

On 2026-12-29 the [worker launcher suite](../packages/cli/test/worker.test.ts) exercised four additional cases in disposable homes. Run `node --test --test-name-pattern='workline|queued work' packages/cli/test/worker.test.ts` with tmux installed.

- A scripted provider requests two assignments in one response. The test holds both workers, inspects their tools and native owner, gets another answer from the main conversation and waits for the writer while the planner remains busy. A group wait returns both outcomes. After restart the test reads the reports through the model tool, cancels the planner and checks the next provider input for stale text.
- Four held assignments produce two provider requests. Repeating a request ID returns the same task. Cancelling a queued task prevents its request. Cancelling an active task frees capacity for the remaining worker.
- The runtime dies after replacing a file while the planner is busy. Resuming the writer verifies the file without another model request. The planner remains read-only after resume even when the launcher offers write access.
- A tmux client lists a group, disconnects and reopens to receive both reports. A second reconnect can still list the results without displaying the notices again. The [background tests](#background-worker-checks) also exercise missing credentials, revoked access, changed files and a lost MCP reply.

The full suite passed all 122 tests in 168.8 seconds with zero skips, including the original 118 tests. An earlier draft of the delegation prompt pushed a plain request to 735 estimated tokens against a 728-token budget and a compacted request to 2,035 against 2,015. Shorter instructions and tool descriptions restored both cases with the original budgets and assertions. Type checking, repository checks and whitespace checks passed.

### Live inventory trial

On 2026-12-29 two trials used `opencode-go/deepseek-v4.1-flash`, temporary homes, a one-line inventory note and the [workline example](cli.md#worklines) adapted to a single saved model turn. Both trials returned two IDs and answered an unrelated addition question with `8`. The second trial included a separate summary request after stopping and reopening the runtime. The table shows that trial's launcher reports and saved attempt usage. Turn times overlap.

| Turn | Requests | Tool calls | Input | Output | Cache read | Cache write | Total tokens | ms |
|---|---:|---|---:|---:|---:|---:|---:|---:|
| Assign both | 2 | 2 delegate | 3,441 | 542 | 0 | 0 | 3,983 | 10,854 |
| Code | 3 | 1 write, 1 read | 2,257 | 1,218 | 3,072 | 0 | 6,547 | 8,589 |
| Plan | 2 | 1 read | 1,000 | 365 | 768 | 0 | 2,133 | 3,735 |
| Addition | 1 | 0 | 2,038 | 3 | 0 | 0 | 2,041 | 7,605 |
| Summarize | 2 | 1 task_status | 4,502 | 131 | 1,024 | 0 | 5,657 | 11,647 |

The first dispatch command through the group wait took 23.55 seconds including CLI startup, listing and the addition turn. Conversation 7 received one SQLite report each for tasks 22 and 35 under parent 21. The coordinator estimated 31 bytes in the coding goal. The independent check and a separate file read found the requested 33 bytes in `double.js`, with no final newline. The exact content passed. The read-only planner proposed boundary tests for negative quantities and a regression fixture for exports. No tests were implemented or run by the planner. The summary correctly reported `complete` and `unverified`. No external MCP service was contacted.
