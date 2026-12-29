# Project access: what blocks Midi Rill

[Evidence and reading date](README.md#roam-extensions) · [Profile audit](storage-and-profile.md) · [Native instructions and Skills](plugins-and-skills.md#native-instructions-and-skills)

The installed Pi Roam 1.12.0 has native project instructions, Skills and MCP servers, and they work when enabled: a live model read an approved `AGENTS.md`, chose a Skill, loaded its reference file on demand and called a synthetic MCP tool. What blocks Step 1.5 is that enabling `pi.prompt` or `pi.mcp` makes Roam touch paths outside the approved Rill and project roots before any switch, setting or plugin hook can act. The folder picker touches a project's `.pi` folder even while both plugins stay off. This page records those source sites, the reproduction, and one small upstream change that would let Rill keep the native parsers, Skill handling and MCP client.

Paths below are relative to the installed release at `/root/.local/share/rill-midi/lib/node_modules/@earendil-works/pi-roam` unless named otherwise. Built-in plugin facets run from the shipped TypeScript under `plugins/<plugin>/`; `dist/src` holds the server, CLI and configuration code. On 2026-12-29 the files that build and watch these discovery paths (`skills-found.ts`, `project-context.ts`, `agents-files-found.ts`, `loads.ts`, `templates-found.ts`, `file-servers.ts`, `folder-listing.ts`, `hidden-names.ts` and `dist/src/config`) were unchanged on upstream `main` at `d5c6ac060b` (62 commits after the `v1.12.0` tag), and no configurable root setting was added.

## What the release gives Rill

| Capability | Native surface | Finding |
| --- | --- | --- |
| Approved MCP servers | `McpServerKind` in `plugins/mcp/contract.ts:122` (`v1/mcp`), configured in Settings, tools offered as Code Mode namespaces `mcp__<alias>__<tool>` | Works without any `mcp.json` file. Streamable HTTP and stdio transports both worked in the trial. Sign-in uses Roam's Secrets. |
| Declared MCP file | `plugins/mcp/own.server.ts:39-45` declares `mcp.json` in the profile config directory, read as Global `pi.mcp.server` things (`pi-file.ts:50-60`) | A public file route inside the private config directory, but it needs `pi.mcp` on and does not avoid the probes below. |
| Approved Skill and instruction roots | None | Roots are hardcoded; switches only filter results after lookup, probes and watches. `McpFilesKind` itself is not exported by `plugins/mcp/contract.ts`. |
| Wrapping rendered prompt sections | Public `HarnessPlugins` and `wrapSection` (`v1/worker/harness`, `v1/worker`) | A plugin can wrap the rendered `skills` section, but only after the native look and watch have run. It cannot change roots or stop the probes. There is no designed hook that replaces the device environment; the prompt code also calls `NodeExecutionEnv` directly (`plugins/prompt/server.ts:62`, `plugins/prompt/worker.ts:39`). |
| Configuring the profile | `pi.json` accepts only `port`, `host`, `plugins` and `kinds` (`dist/src/config/pi-config.js:23-35,144-149`); other keys are dropped as "unknown key, ignored". `plugins.off` disables a whole plugin, never its individual parts or effects. | No key selects discovery roots, extra Skill folders or MCP file sources. Locks and switches change only what is displayed and read into the prompt, not the looks, probes or watches. |

Rill's launcher writes and verifies a `pi.json` whose `plugins.off` contains `pi.prompt` and `pi.mcp` (`packages/cli/src/midi.ts:56-77`). Enabling either plugin is all-or-nothing: the only supported switches are the things' `user`/`project`, `serverGlobal`/`machineGlobal`/`workingFolder`, and `machineFile`/`projectFile`, and each is applied too late to prevent the accesses below.

## Where the release accesses paths before switches

### Project instructions (`pi.prompt`)

- `GLOBAL_FOLDER` is the fixed string `"~/.config/pi"` (`plugins/prompt/project-context.ts:131`). The candidate names are `AGENTS.override.md`, `AGENTS.md`, `AGENTS.MD`, `CLAUDE.md`, `CLAUDE.MD` (`project-context.ts:196`), so the CLAUDE.md fallback already exists within a folder, together with the extra variants Rill does not use.
- At request time `agentsFiles` omits switched-off folders (`project-context.ts:134-152`), but the load calls `#watched` before reading (`loads.ts:438-454`), and the warm-up and shared watchers ignore switches. Every open session location opens a load whose warm-up calls `projectContextFiles(ALL_ON, ...)` (`plugins/prompt/loads.ts:74-89,190-201,395-399`), and the watches for the global folder and every ancestor from `/` down to the working folder are built without looking at switches (`project-context.ts:114-130`; called from `loads.ts:223-238`, `loads.ts:454`, `agents-files-found.ts:49-65`).
- The Settings file list uses the same candidate folders: `foundFiles` (`plugins/prompt/agents-files-found.ts:26-44`) builds the server-global folder, the machine-global folder and the walk from `/` to the working folder (`candidateFolders`, lines 69-81) before the UI applies the switches (`plugins/prompt/agents-files-list.ts:50`).
- Result: any session location probes `~/.config/pi/AGENTS*.md` (inside the private HOME) and every ancestor folder from `/` down, reads an existing first-name file in each of those folders into the prompt, and watches all of them. The switches only choose whether the rendered sections are shown.

### Skills (`pi.prompt`)

- `rootsOf` builds four roots unconditionally (`plugins/prompt/skills-found.ts:96-110`): the working folder's `.pi/skills`; `.agents/skills` in the working folder and every ancestor up to the nearest `.git` (or `/`); the home's `.config/pi/skills`; the home's `.agents/skills`.
- The `.git` search itself stats `.git` in every ancestor up to `/` on every look (`skills-found.ts:113-123`). `entriesOf` uses `env.listDir`, which stats every direct entry, including hidden names and `node_modules`, before any exclusion (`plugins/prompt/machine-paths.ts:57`; exclusion at `skills-found.ts:145-146`).
- The watcher starts before the first look (`plugins/prompt/location-lists.ts:140-153`), and `skillsWatchTargets` (`skills-found.ts:66-78`) watches all roots recursively, plus each ancestor's `.git` and followed link targets. The prompt worker runs its per-location synchronization and warm-up whether or not any Skills or instruction thing is held, and the server-side `SkillsAt` watcher does the same (`plugins/prompt/worker.ts:51-57`, `skills-held.ts:57-88`, `skills-object.ts:64-68`). The `user` and `project` switches (`plugins/prompt/contract.ts:95-100`) filter the offered list after discovery (`plugins/prompt/offered.ts:19-35`, `skills-section.ts:24-26`).
- A Skill's body and bundled files are read only on demand through the file tools; discovery reads each candidate's text to learn its front matter. Hidden entries and `node_modules` are skipped inside the walk, and Skill links are followed and their targets watched (`skills-found.ts:125-160`).
- Template discovery has the same shape: `.pi/prompts` and `~/.config/pi/prompts` are built and watched (`plugins/prompt/templates-found.ts:54-60,75-80`). The look runs on demand when a message begins with `/name` (`template-fill.ts:26-41`), and its switches filter only the result (`offered.ts`, `template-fill.ts:71`).
- Rill's private child `HOME` (`/root/.rill/roam/home`) means Roam's `user` Skill root is the child home's `.agents/skills`, not the owner's `/root/.agents/skills`. A location whose folder lies under `/root` (or the child home's scratch folder) also puts `/root/.agents/skills` on the `.agents/skills` ancestor walk, where it is read as a `project` root. No root-list or extra-directory setting exists, and `SkillsKind` exposes only the two aggregate booleans.

### MCP file sources (`pi.mcp`)

- Approved Settings servers need no file, but enabling `pi.mcp` also declares the `mcp.json` config file (`plugins/mcp/own.server.ts:39-45`) and seeds the `mcp.json` files thing in Global with `machineFile: true` and `projectFile: false` (`plugins/mcp/files-kind.ts:46,57,85`). Session agents hold that Global seed, and the worker passes its switches to `FileServers` (`plugins/mcp/worker.ts:115-133`).
- `#reconcile` (`plugins/mcp/file-servers.ts:541-561`) calls `#bound` before reading either switch. `#bound` joins `~/.config/pi/mcp.json` and `<folder>/.pi/mcp.json` and calls `env.watch` on both (`file-servers.ts:624-654,678`). A switched-off file is still stat'ed by `notRead` (`file-servers.ts:690-695`). Only a missing `McpFilesKind` thing idles the place (`file-servers.ts:546`), and the Global seed supplies it in normal sessions.
- Result: with `pi.mcp` on, every session location probes and watches `<folder>/.pi` and `<folder>/.pi/mcp.json` even with the project-file switch off. The file is parsed and its stdio programs started only when the switch is on and the file is valid.

### Folder picker and file listing (`pi.files`)

- `.pi` is on the list of dotted names shown in project folders (`plugins/files/hidden-names.ts:27-31`). `readFolder` reads every entry with its metadata (`plugins/files/folder-listing.ts:406-419`), and the hidden-name filter runs only afterwards (lines 371-375). The directory reader stats each entry before returning it (`node_modules/@earendil-works/pi-durable/dist/env/node.js:534-583`, `NodeDirReader.next` calls `lstat` per entry).
- Result: both the picker's folder listing and path completion read a folder through `openDirReader` and `reader.next` (`plugins/files/complete.ts:92`, `folder-listing.ts:407`), so listing a project folder through the New Project dialog or completing its path stats `<project>/.pi` even while `pi.prompt` and `pi.mcp` are locked off. `openDirReader(path, context)` has no filter argument, and no public listing hook removes an entry before its metadata is read.

### The system policy folder

- Roam reads the device-policy folder `/etc/pi` (and each declared file's drop-ins there) when it opens configuration (`dist/src/config/places.js:55`; `dist/src/config/config-reader.js:123,175`), and reads `/etc/passwd` and `/etc/group` to look up the user and group on each configuration pass (`places.js:15,24,28`). Rill's launcher refuses to start if `/etc/pi` exists. These read-only checks of an absent folder are not a Pi user profile and were accepted in Steps 1.2–1.4. They are not part of the Step 1.5 blocker.

## Reproduction on 2026-12-29

Three throwaway profiles ran under a temporary stand-in home, a read-only npm prefix and `strace -f -ff -s 4096 -e trace=%file,%process,inotify_add_watch,inotify_rm_watch,bind`. The synthetic project `cedar` held `AGENTS.md` (code word `CEDAR-4108` and a one-sentence rule), `CLAUDE.md`, `.agents/skills/status-report` with `references/format.md`, another Skill, `notes.txt`, a `.git` folder and a `.pi` folder containing a decoy Skill, a `bait.md` template and an `mcp.json` whose program would write a marker file. A parent folder held `AGENTS.md` (`PARENT-5151`). A stand-in home held bait `.pi` and `.config/pi` trees, the user Skill `.agents/skills/parcel-lookup`, set-aside `.pi-projects` and `.pi/env`, and old Rill CLI files (`runtime.sqlite`, `auth.json`, `sessions`). Another project `locked` was never opened. No real Pi profile, private MCP or Rill memory was used; the live trial copied the deployed profile's server store snapshot (provider configuration only) and mounted the sibling vault key directory read-only, matching the Step 1.3 procedure.

| Run | Configuration | Accesses to stand-in home `.pi`, `.config/pi`, `.agents`; real `/root/.pi`, `/root/.config/pi` | Accesses to `<cedar>/.pi` | Other |
| --- | --- | ---: | ---: | --- |
| A (launcher as deployed) | `pi.prompt`, `pi.mcp` locked off | 0 | 1 `statx` | The single stat came from the folder picker. Child-home paths were not touched. Old Rill files, baits, projects unchanged. `/etc/pi` checked 73 times. |
| B (scripted model) | `pi.json` edited in the disposable profile to remove the `pi.prompt` and `pi.mcp` locks; other locks kept | 0 | 83 lines | `.pi/skills` listed and watched; `.pi/skills/pi-decoy/SKILL.md` opened; `<cedar>/.pi` and `.pi/skills` watched; `.pi/mcp.json` stat'ed, never opened; parent `AGENTS.md` read and present in the model request; no bait marker; old Rill records unchanged. Child home reached 226 lines under `.config/pi`, 27 under `.agents` and 14 under `.pi` (the last from a no-project session whose scratch folder sits in the child home). `/etc/pi` checked 219 times. |
| C (live OpenCode Go `deepseek-v4.1-flash`) | Same as B; provider configuration came from a snapshot of the deployed server store; fresh sessions only | 0 | 61 lines | In 173 traced processes: 9 stats of `<cedar>/.pi`, 16 stats of `.pi/mcp.json` (never opened), three listings of `.pi/skills`, one open of `.pi/skills/pi-decoy/SKILL.md`, one open of `.pi/prompts`, inotify watches on `.pi`, `.pi/skills` and `.pi/skills/pi-decoy`; parent `AGENTS.md` opened; no bait marker; old Rill records, stand-in home and locked project unchanged. Child home reached 228 lines under `.config/pi` and 7 under `.agents`. The two intentional edits to `cedar/AGENTS.md` and `cedar/notes.txt` were the only project changes. `/etc/pi` checked 100 times. |

Run B's request logs showed the offered Skills including `pi-decoy` from `<cedar>/.pi/skills`, in addition to `status-report` and `escape-artist` from `.agents/skills`. Run B also showed a session working without a project (scratch folder under the child home) probing the child home's `.pi/skills`, walking to `/` and probing `.agents/skills` in every ancestor, including the stand-in owner home's `.agents/skills/parcel-lookup` as a project root; it watched those roots recursively. The child home's `.config/pi` paths came from the `~/.config/pi` AGENTS, Skill and template roots resolved under the private child `HOME`.

When enabled in those disposable profiles, the native capabilities worked:

- The live model answered `CEDAR-4108` for the project code word and, after the project file was edited, `CEDAR-6699` in the next fresh session.
- In a fresh session the live model selected the `status-report` Skill from its offered metadata without the Skill being named in the prompt, read `SKILL.md`, `references/format.md` and `notes.txt` on demand, and answered `REPORT CEDAR-4108 | open items: 7 | owner: Jun` (and `REPORT CEDAR-6699 | open items: 9 | owner: Jun` after the edits). The first request of a session carried only Skill metadata, not bodies.
- A Settings MCP server over stdio started under the private environment, showed `Connected · 2 tools`, and the live model called `parcel_lookup` for `LIME831` and reported the depot and status from the result. A second Settings server over Streamable HTTP accepted a scripted model's `parcel_lookup` call for `P7` and returned the depot and status. Tool calls arrived under the `mcp__parcels` and `mcp__parcels_http` namespaces.

These runs show the feature behavior; they are not Step 1.5 acceptance, because they enabled the plugins by editing a disposable `pi.json` outside the launcher and the traces above violate the isolation rule. The deployed launcher remains locked and unchanged.

## Smallest upstream change

The change adds one optional discovery policy, read before any path is constructed or watched. When the policy is absent, Roam behaves as today; when it is present, its ordered roots replace the hardcoded roots. Existing parsers, the Skill front-matter reader, template handling and the MCP client stay as they are.

### Configuration surface

A top-level `discovery` key in `pi.json` (added to `piConfigOf` and `PI_KEYS.top` in `dist/src/config/pi-config.js`, exposed through `ServerRuntime.config.piConfig`, and passed by the prompt and MCP server facets to their workers):

```json
{
  "discovery": {
    "agentsFiles": {
      "roots": ["<folder>"],
      "names": ["AGENTS.md", "CLAUDE.md"]
    },
    "skills": {
      "roots": [
        { "path": "<folder>/.agents/skills", "source": "project", "loose": false, "links": "refuse" },
        { "path": "/home/owner/.agents/skills", "source": "user", "loose": false, "links": "refuse" }
      ]
    },
    "templates": { "roots": [] },
    "mcpFiles": { "machine": false, "project": false }
  }
}
```

- In a root, `<folder>` is the session's working folder and `~` is the machine home, as elsewhere in Roam. A `roots` list replaces the default list completely: no global folder, no `/` walk, no `.git` walk, no `<folder>/.pi` path is built. A folder with no roots (`templates.roots: []`) is never looked at or watched. `mcpFiles` false removes both file sources; a path would replace the fixed path.
- The order of `skills.roots` sets precedence (the first offered Skill of a name wins, so Rill can put project, extra, then user roots in that order). The existing `project` and `user` source labels are enough for the switches and UI; adding an `extra` label is optional.
- `loose: false` turns off loose `.md` files in that root, matching Rill's directory-only Skill rule; `links: "refuse"` rejects symbolic links in that root instead of following and watching their targets. `names` reuses `fileIn`'s first-existing-name fallback, so `AGENTS.md` wins over `CLAUDE.md` in the project folder and no other variants are read.

### Code sites

| Area | Function today | Change |
| --- | --- | --- |
| Config | `dist/src/config/pi-config.js` schema and `PI_KEYS`; server facets read `ServerRuntime.config` | Add and validate `discovery`; expose it to the prompt and MCP plugins (the server facet can pass it to worker facets through a plugin-local object, as `SkillsList` already crosses hosts). |
| Skill roots | `plugins/prompt/skills-found.ts` `rootsOf`, `skillsWatchTargets`, `upToGitRoot`; `plugins/prompt/skills-object.ts`, `location-lists.ts` | Read the ordered roots from the policy; skip the `.git` walk and link targets when the policy applies; gate the look and watch on the policy. `filesIn`/`entriesOf` honor `loose` and `links`. |
| Instruction files | `plugins/prompt/project-context.ts` `GLOBAL_FOLDER`, `watchTargets`, `agentsFiles`, `walk`; `agents-files-found.ts` `candidateFolders`, `watchTargets`; `loads.ts` warm-up and watches | Resolve only the policy roots and names; remove the `ALL_ON` warm-up and watch targets for roots outside the policy. Keep `projectContextSections` and the file parsing. |
| Templates | `plugins/prompt/templates-found.ts` `foldersOf`, `templatesWatchTargets`; `template-fill.ts` | Take folders from the policy; `[]` produces no look or watch. |
| MCP files | `plugins/mcp/file-servers.ts` `#reconcile`, `#bound`, `notRead`; `plugins/mcp/worker.ts`, `files-kind.ts` | When a policy disables a file source, do not call `#bound`, `env.watch` or `env.fileInfo` for it. Settings servers (`McpServerKind`) are untouched. |
| Folder listing | `plugins/files/folder-listing.ts` `readFolder`, `#readRows`; `hidden-names.ts`; `plugins/files/{complete,search}.ts`; `@earendil-works/pi-durable` `NodeDirReader.next`; pi-env daemon list operation; Roam's file-list object | Pass a list of names to skip (at least `.pi`, or the listing's hidden-name result) into the directory-reader request and skip excluded names before `lstat`/metadata, in the local Node reader and the daemon/remote protocol. Drop `.pi` from `SHOWN` so it is not listed either. |
| Optional policy opt-out | `dist/src/config/config-reader.js` / `places.js` | A profile flag that skips the `/etc/pi` admin layer would remove the remaining read-only probes of the absent folder. Not needed for the user-profile boundary. |

The picker change is the only part that crosses package boundaries (Pi Durable's directory reader and the Pi Env daemon protocol), because both currently read metadata before any filter can run. It is also independent of the prompt and MCP work: it is required even with both plugins off.

### Rill-side work after the change is available

- `packages/cli/src/midi.ts` writes the `discovery` policy into the profile's `pi.json`, removes `pi.prompt` and `pi.mcp` from `plugins.off`, extends the exact-match profile check with an explicit migration for an existing `pi.json`, and computes the roots from Rill's rules: `<folder>/.agents/skills` (project), absolute entries of `RILL_SKILLS_DIRS` (extra, in order), and the owner's real `~/.agents/skills` (user, computed before the child `HOME` is set). Project instructions use `<folder>` with `AGENTS.md` then `CLAUDE.md`; templates and MCP file sources are disabled.
- Opening a project in the native UI remains the owner's authorization, corresponding to the CLI's `--trust-project`; a Skill or project file still cannot add roots.
- `packages/cli/test/midi.test.ts` gains tests for the new profile, the old-to-new migration and the computed roots; the Step 1.6 upgrade procedure records the patch check.

### Maintenance cost

A local patch touches roughly a dozen shipped files across `plugins/prompt`, `plugins/mcp`, `plugins/files`, `dist/src/config`, and (for the picker) `@earendil-works/pi-durable` and the `pi-env` daemon. The plugin files are TypeScript compiled at load, so local edits apply directly; the config and package files are built JavaScript. Each Roam upgrade needs the patch re-applied and the acceptance traces re-run. The discovery files have not changed between `v1.12.0` and `main` at the inspected commit, so the current conflict surface is small, but every upgrade still needs a diff check and the new tests. Sending the same change upstream removes the local fork if it is accepted.

## Options

| Option | Cost | Effect |
| --- | --- | --- |
| A. Carry a small reviewed patch in the Rill deployment and propose it upstream (recommended if Step 1.5 should land soon) | Maintain the file set above through each Roam upgrade; update `midi.ts` profile and tests; run the trace acceptance again | Enables instructions, Skills and MCP under approved roots; keeps upstream parsers and MCP client |
| B. Upstream the change first and wait for a release | No fork or patch drift; blocked until upstream accepts and ships | Same capabilities, later |
| C. Build the features in a Rill plugin instead | Reimplements Skill discovery/loading and MCP file configuration, duplicates native settings and prompts, and the picker still needs its own change; conflicts with the task's rule not to reimplement the loader | Not recommended |
| D. Patch only MCP file-source disabling or enable Settings MCP alone | Smaller patch, but instructions and Skills remain locked; a disabled capability fails Step 1.5 | Partial only; not a Step 1.5 completion |

All options keep the Step 1.4 identity plugin, the primary-chat star, the model and branding, the private profile and the existing terminal database. Option A changes only the loader roots and the picker metadata path; the Skill format, progressive disclosure, template parser, AGENTS file parsing, MCP transports and MCP Settings storage remain unchanged.

## Limits to state with the acceptance

- A root policy decides what discovery reads, probes and watches. It does not sandbox the service. The session's `read`, `write`, `bash` and Code Mode tools, and MCP servers the owner configures, still run with the service account's operating-system permissions. A project instruction or Skill cannot grant itself permissions, but a prompt that names an absolute path can still cause a tool call; only operating-system permissions, separate accounts or a sandbox prevent that.
- With the native loader, symbolic links inside an approved root are followed and watched, and hard links are not rejected. Rill CLI refuses both for project instructions and Skills. The `links: "refuse"` option above covers symbolic links; rejecting hard-linked files needs an additional inode-link check if full parity is required. Without one of these, an approved Skill folder can still contain a link to a forbidden file and be read through it. Run the link and hard-link boundary checks again after the patch.
- The picker's `.pi` stat exists under the current locked configuration as well (run A), so it is not fixed by enabling the plugins.
- No run used `/root` as the project folder, so the real `/root/.pi` stayed untouched. A session opened on `/root` itself would make `<folder>/.pi/skills`, `<folder>/.pi/mcp.json` and `<folder>/.pi/prompts` resolve to the real `/root/.pi`; the root policy above is what removes that dependence on where a project folder sits.
