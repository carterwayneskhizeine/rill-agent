# Pi Roam 1.12.0 patch

This directory holds the reviewed downstream patch that Rill applies to the official
`@earendil-works/pi-roam` 1.12.0 package. The official npm installation under
`~/.local/share/rill-midi/` stays unchanged. `rill midi patch apply` builds a separate
staged copy under `~/.local/share/rill-midi-patched/` and `rill midi` runs only that
verified copy.

The patch adds the `PI_ROAM_DISCOVERY` policy that limits project instructions, Skills,
templates and file listings to approved roots and names before any `stat`, read, watch or
warm-up runs. It keeps the native Skill parser, front-matter reader, progressive
disclosure, instruction parser and MCP client. A process without `PI_ROAM_DISCOVERY`
keeps upstream behavior.

## Why this patch exists

Pi Roam 1.12.0 builds discovery roots from fixed locations (the child home's
`~/.config/pi`, the working folder and its ancestors, `<folder>/.pi`, and the ancestor
`.git` chain) before its Settings switches can filter results. It also reads every entry
of a folder in the file picker before applying its hidden-name filter, so a project's
`.pi` folder is inspected even when the prompt and MCP plugins are off. The npm package
exposes no setting or public plugin hook that replaces these roots or the directory
reader's pre-filter metadata read.

Rill runs Midi Rill with a private child `HOME`, so the unmodified fixed roots would
either point outside the Rill profile or read a project's `.pi` configuration. The patch
replaces only those roots with the caller's policy and adds a pre-filter exclusion to
the directory reader. MCP Settings servers (`McpServerKind`) and the native Settings
connection flow are unchanged; only the `.pi`/`~/.config/pi` `mcp.json` file sources are
disabled when the policy turns them off.

## Policy

`PI_ROAM_DISCOVERY` is strict JSON. When it is absent, every plugin follows upstream
behavior. When it is present, an unknown field, missing field, invalid type, invalid path
or invalid name throws before the look, watch or read is constructed; a running policy
is parsed on each discovery call so a bad value fails closed.

The launcher passes this value to the Roam server and its workers and children:

```json
{
  "agentsFiles": {
    "roots": [{ "path": "<folder>", "source": "workingFolder" }],
    "names": ["AGENTS.md", "CLAUDE.md"],
    "links": "refuse"
  },
  "skills": {
    "roots": [
      { "path": "<folder>/.agents/skills", "source": "project", "loose": false, "links": "refuse" },
      { "path": "/abs/extra-skills", "source": "user", "loose": false, "links": "refuse" },
      { "path": "/home/owner/.rill/skills", "source": "user", "loose": false, "links": "refuse" },
      { "path": "/home/owner/.agents/skills", "source": "user", "loose": false, "links": "refuse" }
    ]
  },
  "templates": { "roots": [] },
  "mcpFiles": { "machine": false, "project": false },
  "files": { "exclude": [".pi"] }
}
```

- `agentsFiles.roots` replaces the fixed global and ancestor walk. `names` uses the
  first existing name in order, so `AGENTS.md` wins and `CLAUDE.md` is read only when
  `AGENTS.md` is absent. `links: "refuse"` rejects symbolic links and hard-linked files.
- `skills.roots` is ordered; the first offered Skill of each name wins. `loose: false`
  disables loose `.md` files, matching Rill's directory-only Skill rule.
  `links: "refuse"` rejects symbolic-link entries before their targets are resolved and
  rejects hard-linked Skill files by reading the file's link count.
- `templates.roots: []` means no template folder is looked at or watched.
- `mcpFiles: { "machine": false, "project": false }` removes both MCP file sources,
  including their watches, from server and worker facets. Native Settings MCP servers
  remain available.
- `files.exclude` names directories and files that folder listings, path completion,
  search, expansion and the file index skip before metadata is read. The policy is also
  passed to the recursive directory reader used by those features.

Skill roots are ordered: the project root, then each `RILL_SKILLS_DIRS` entry in
listed order, then the owner's real `~/.rill/skills/` and `~/.agents/skills/`. The JSON
example shows one extra directory between the project and user roots. User roots use the
owner's real `HOME`, not Roam's child `HOME`. Rill creates `~/.rill/skills/` with mode
700 when it is absent and does not move or copy Skills from other folders.

## Files changed

`manifest.json` lists the target release, every patched path, the upstream and patched
SHA-256 hashes, and either a full source file under `files/` or exact text replacements
for a generated bundle. The working set is 19 files:

- `dist/main.js` and `dist/worker.js` — generated bundles that inline their own copies of
  the Pi Durable `NodeExecutionEnv` and `NodeDirReader`. Four exact replacements per
  bundle add the file link count to `FileInfo`, pass the exclusion list to directory
  reading, skip excluded names before `lstat`, and pass the list through `openDirReader`.
- `node_modules/@earendil-works/pi-durable/dist/env/node.js` and `index.d.ts` — the same
  local Node `ExecutionEnv` changes for direct imports, plus the `exclude` option and
  `FileInfo.nlink` declaration.
- `plugins/discovery-policy.ts` — new strict policy reader and path/link helpers.
- `plugins/prompt/{agents-files-found,loads,machine-paths,project-context,skills-found,templates-found}.ts`
  — root/name selection from the policy, empty-root handling, link refusal before target
  resolution, and watch targets limited to policy roots.
- `plugins/mcp/{server,worker,file-servers}.ts` — omit MCP file configuration, tools,
  sign-in flow, watches and reads when both file sources are disabled.
- `plugins/files/{complete,file-expansion,file-index,folder-listing,search}.ts` — pass
  policy exclusions into directory listing and path completion before metadata or
  content is read.

`plugins/files/hidden-names.ts` is not changed. Its upstream `.pi` hidden-name list is
unaffected when no policy is set; the policy exclusion removes `.pi` before metadata is
read.

## Applying, checking and upgrading

From the repository root:

```sh
./rill midi patch status
./rill midi patch apply
./rill midi status
./rill midi start --port 42705
```

`patch status` reports `applied`, `not_applied` or `incompatible`. `patch apply`:

1. Reads and validates the manifest and every full-file source against its `patched`
   hash, and checks that the official installation has the expected layout and version.
2. Checks every upstream file against its `upstream` hash and refuses a new file whose
   path already exists upstream (for example `plugins/discovery-policy.ts`).
3. Copies the official package to a private temporary directory, applies full files and
   exact-once bundle replacements, verifies every result and the marker hash, then
   swaps the staged directory into place. The official package is never written.
4. Is repeatable on the same home. A stale or partial stage, a changed official file, a
   missing upstream file or a replacement text that does not match exactly once fails
   with an error and leaves the previous stage untouched.

Every lifecycle command verifies the official package version and the staged marker,
patched hashes and layout before launching Roam. It fails with
`Pi Roam 1.12.0 patch is not ready ... Run rill midi patch apply first` or
`Incompatible @earendil-works/pi-roam release ...` rather than running unpatched or
partially patched files. Do not edit `node_modules` or the installed prefix by hand.

`rill midi upgrade --check` and `rill midi upgrade` resolve the patch directory from the
installed release version (`patches/pi-roam/<version>/manifest.json`), check every upstream
hash and bundle replacement, and refuse a missing or mismatched patch before switching.
For a new upstream release, add a patch directory named for that version, regenerate its
hashes and bundle replacements from that release, rerun the unit, type and trace checks,
and let the [release procedure](../../../docs/reference/pi-roam/upgrade-and-maintenance.md)
stage, back up and switch it. A version or hash mismatch stops the upgrade; old full
files are never applied to a new release. The patch README and
`docs/reference/pi-roam/project-access.md` record the maintenance conditions.

## Verification conditions

The patch is accepted only when all of these pass on the release named in
`manifest.json`:

- `npm run typecheck`, `npm test`, `bash scripts/check` and `git diff --check`.
- `packages/cli/test/midi-patch.test.ts` checks stage isolation, repeatable apply,
  version and upstream-hash rejection, exact-once replacements and manifest hashes.
- `packages/cli/test/midi.test.ts` checks the profile, Skill roots, migration of the
  previous locked profile, private environment, and that terminal and Pi files stay
  unchanged.
- Isolated acceptance with a synthetic home, projects, Skills, `.pi`/`.config/pi` bait
  files, a parent `AGENTS.md`, a locked project, symlink and hard-link Skill files,
  native Settings MCP and a scripted model checks: ordered discovery and duplicate
  precedence, on-demand Skill body and reference, `AGENTS.md` update, `CLAUDE.md`
  fallback, project switching, no-project user Skills, MCP settings call, restart and
  policy retention.
- A live-model run with synthetic data confirms the same instructions, Skill and MCP
  behavior and rejects no bait paths.
- Traces of the full process tree show no `.pi` or `.config/pi` path access, no read of
  the parent or locked instruction files, no read of the symlink target or hard-linked
  Skill file, no `.pi` watch target, and no change to existing terminal records, Skills
  or bait files.

## Limits

- The patched local Node execution environment is used when Roam runs locally. Remote
  `ExecutionEnv` paths and the Pi Env daemon protocol still read directory metadata
  before filtering; do not enable remote environments with this patch until their
  directory-reader contract accepts exclusions too.
- The bundle replacements cover the generated `dist/main.js` and `dist/worker.js` in
  release 1.12.0. If another build has different bundles, `patch apply` fails instead of
  silently running a partial policy.
- A policy limits discovery and file-list metadata. It is not an operating-system
  sandbox: configured MCP server programs, tools and shell commands still run with the
  service account's permissions. Project instructions and Skills cannot grant
  permissions or change roots. The launcher's `/etc/pi` check and the kernel's
  `/etc/passwd`, `/etc/group` lookups remain read-only system checks.
- The folder picker's path completion may `stat` sibling project directory metadata while
  resolving a chosen path; it does not list or read those siblings, their instructions
  or `.pi`. Recursive watchers install nonrecursive ancestor watches so renames of an
  approved root are noticed; no watch target contains `.pi` and no `.pi` entry is listed
  or read.
- The native watcher reports changes through Node's file-watching implementation.
  Continued editing of a running project's `AGENTS.md` triggers a re-read; a model with
  stale conversation history may still repeat an older answer unless it re-reads the
  instruction section. This is model behavior, not a policy gap: the system prompt
  received by the worker is updated before the next turn.
