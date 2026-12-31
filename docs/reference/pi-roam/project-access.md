# Project access: instructions, Skills and MCP

[Source ledger](README.md#roam-extensions) · [Profile isolation](storage-and-profile.md) · [Native plugin behavior](plugins-and-skills.md#native-instructions-and-skills) · [Patch maintenance](../../../patches/pi-roam/adaptation/README.md)

Midi Rill enables Pi Roam's native project instructions, Skills and MCP servers inside the isolated Rill profile. The version-independent [adaptation rules](../../../patches/pi-roam/adaptation/README.md) add a discovery policy read before any path is constructed, stat'ed, read, warm-up scanned or watched. Without the policy the upstream package behaves as before. The rules keep the native Skill parser and progressive disclosure, instruction parser, template handling and MCP client and Settings flow.

The [adaptation guide](../../../patches/pi-roam/adaptation/README.md) owns the manifest, exact policy schema, apply commands and maintenance conditions. This page describes what Rill loads and the boundary it enforces.

## Who authorizes a project

The owner opens a project in the native Coding UI or starts a session without a project. That action authorizes the working folder for that session. A Skill, project instruction or MCP server cannot add a root, widen a switch or grant a tool. The worker still has the operating system permissions of the service account; the policy controls discovery and listing metadata, not arbitrary commands a prompt asks the model to run.

## What discovery reads

### Project instructions

The policy lists one working-folder root. In that folder the first existing name in order is read: `AGENTS.md`, then `CLAUDE.md` when `AGENTS.md` is absent. No `AGENTS.override.md`, parent folder or `/` ancestor file is selected. The prompt is built from the current file each time the watcher observes a change. The [Settings file list](plugins-and-skills.md#native-instructions-and-skills) uses the same roots and names. Symbolic links and hard-linked instruction files are refused.

### Skills

Skill roots are ordered and the first offered Skill of a given name wins:

1. `<workspace>/.agents/skills/` for the current project;
2. each validated absolute directory in `RILL_SKILLS_DIRS`, in listed order and deduplicated;
3. `~/.rill/skills/`;
4. `~/.agents/skills/`.

The last two use the owner's real home before Roam's child `HOME` is set. A session without a project still discovers the user roots, including `~/.rill/skills/`. The launcher creates `~/.rill/skills/` with mode 700 when absent and does not move or copy existing Skills into it. Settings, templates and project `.pi` paths are not Skill roots. `loose: false` keeps loose `.md` files out, matching Rill CLI's directory-only rule.

Symbolic links are refused before their targets are resolved; hard-linked Skill files are refused by reading the file's link count before the Skill is parsed. Discovery reads only `SKILL.md` metadata for the catalog; the model receives names, descriptions and locations, and loads a Skill body and bundled files on demand through the file tools. The [native Skills behavior](plugins-and-skills.md#native-instructions-and-skills) describes the parser and UI.

Rill CLI's [Skill discovery](../../cli.md#skill-discovery-and-limits) uses the same project, extra and user folder order, with the same duplicate precedence. Its optional project trust flag remains independent of Midi Rill's project opening.

### MCP

Native Settings MCP servers use Roam's `McpServerKind`, transports, sign-in and connection state. The policy disables both MCP file sources (`~/.config/pi/mcp.json` and `<folder>/.pi/mcp.json`): the server and worker omit the file configuration, tools, sign-in flow, reads and watches for those paths. A Settings server configured as a local program or web address connects normally and its tools appear under the `mcp__<alias>__<tool>` namespace.

### Folder listing and path completion

The native folder picker, file search, file expansion and file index receive the policy's exclusion list. They skip an excluded name before reading its metadata, and the local Node directory reader and generated server/worker bundles carry the same exclusion check. `.pi` is excluded by the Rill policy, so opening a project folder, completing its path or reading its files does not open or stat `<project>/.pi`. The upstream hidden-name filter still controls ordinary dotted names; the policy exclusion is what removes `.pi` before the check.

## Profile, staging and environment

The launcher verifies the official npm installation and a staged adapted copy kept at `~/.local/share/rill-midi-patched/`. The official package is never modified. `rill midi patch apply` builds and verifies the staged copy from the version-independent rule set; every lifecycle command verifies its version, marker and file hashes before starting Roam. The policy is passed to the server, workers and child processes through `PI_ROAM_DISCOVERY`.

The profile's `pi.json` keeps `host` set to `127.0.0.1` and at least the unrelated disabled plugins (`pi.shell-env`, `pi.ssh`, `pi.radius`) off; native plugin sources, switches and other settings are preserved, and missing required defaults are merged on launch. `pi.prompt` and `pi.mcp` remain enabled. The launcher rejects unsafe profile links (except Roam's native plugin source and copy layout), hard links, `.pi` entries, a device policy at `/etc/pi`, unsafe homes and unsafe `~/.rill/skills/` entries. Existing `~/.local/share/rill-midi/`, `~/.rill/roam/`, terminal records and the CLI database remain independent.

The launcher builds the Roam environment from its own process environment: PATH, exported API keys, proxies, locale, version-manager and tool variables reach the server, workers, Bash and MCP children, while Rill overrides HOME, XDG paths, TMPDIR, NODE_COMPILE_CACHE and PI_ROAM_DISCOVERY and removes inherited `PI_*` variables and `NODE_OPTIONS`. The [architecture](../../architecture.md#rill-data-directory) owns the rule, including systemd and Tavily config adaptation; values are not logged or placed in prompts.

## Isolation checks

The [project-access evaluation](../../evaluation.md#midi-rill-project-access-skills-and-mcp) records the traces and synthetic data. The current acceptance runs a scripted model and a live OpenCode Go model through the native Web UI, with a read-only official prefix, private temporary home, synthetic projects, ordered user Skills, a parent instruction file, a locked project, `.pi` and `.config/pi` bait trees, and a symlink and hard link Skill:

- The scripted run covers all three Skill roots and duplicate precedence, `RILL_SKILLS_DIRS`, on-demand Skill body and reference reads, live `AGENTS.md` edit and `CLAUDE.md` fallback, project switching, no-project user Skills, native Settings MCP calls, service restart, conversation persistence and policy retention.
- The live model run uses a SQLite snapshot of the server provider store and a read-only vault mount, with fresh sessions and synthetic data. It reads the approved instructions, loads the Skill and reference, reads project notes, calls the synthetic stdio MCP tool and follows the updated instruction file.
- In both full process traces there are no accesses to any `.pi` or `.config/pi` path, no open or read of a parent or locked project instruction file, no open of the symlink target or hard-linked Skill file, no `.git` walk in a project, no `.pi` watch target, no bait MCP execution and no change to terminal records or existing Skills. The only metadata checks outside a project are `statx` calls made by path completion for a sibling folder and an ancestor instruction filename; they do not open or read them.

## Limits

- The patched directory-reader exclusion covers the local Node execution environment and the server/worker bundles that inline it. Remote `ExecutionEnv` and the Pi Env daemon protocol are not patched; remote or daemon environments must remain out of use until they accept exclusions.
- Symbolic links and hard links inside approved roots are refused by the policy. A model's own tools still use the service account's operating-system permissions; no instruction, Skill or MCP policy replaces an OS sandbox.
- The folder picker may read metadata of ancestors and sibling project folders while resolving a path. It does not list or read their instructions or `.pi`. Watchers add nonrecursive ancestor watches around an approved root so renames are seen; no watch target contains `.pi`.
- The system checks `/etc/pi` (absent before launch) and `/etc/passwd`/`/etc/group` remain read-only operating-system checks outside the Pi user profile.
- Updating `AGENTS.md` updates the system prompt before the next turn. A live model may initially repeat an earlier conversational answer from history; the scripted acceptance inspects the system prompt directly, and the live acceptance confirms the updated file after an explicit re-read.
