# Pi Roam adaptation rules

[Project access](../../../docs/reference/pi-roam/project-access.md) · [Release procedure](../../../docs/reference/pi-roam/upgrade-and-maintenance.md)

Midi Rill applies one version-independent rule set to a staged copy of the official `@earendil-works/pi-roam` package. The official npm installation is never modified. The rules keep the isolated profile, native project instructions, Skills and Settings MCP while preventing folder listing, path completion and search from reading `.pi` metadata.

Pi Roam 1.12.0 and the inspected main branch have no public configuration or environment setting for discovery roots, template roots, MCP file sources or listing exclusions. The discovery rules supply those missing hooks through `PI_ROAM_DISCOVERY`. It does not change the runner, database, model loop, page framework, MCP transport, prompt parser or Skill parser. Rill supplies the same policy schema on every release; discovery keeps upstream behavior when `PI_ROAM_DISCOVERY` is unset.

## Files and actions

- `rules.json` is the single manifest. It names the package, the reason and every changed path. Its SHA-256 is recorded in the staged marker, so `rill midi patch status` reports when the rules changed after staging.
- A `replacements` entry rewrites one exact string in a generated bundle or the provider worker. Each `before` string must occur exactly once and each `after` string is applied without fuzzy matching.
- A `diff` entry is a unified diff relative to the file's upstream content. Every context and removed line must match exactly; line offsets may shift. The diff SHA-256 is in the manifest.
- An `add` entry installs a new file from `files/` only when the target path does not already exist. The source SHA-256 is in the manifest.
- `rules.json` has no release version. `rill midi patch apply` verifies the official layout and copies the package to the staged prefix, applies the rules to that copy, records the upstream and patched hash of every touched file in `.rill-patch.json`, and swaps the staged prefix atomically. A changed upstream file whose exact context no longer matches fails the whole apply; the old stage stays in place.

The [provider worker replacement](rules.json) makes the host's warming predicate always return false. The provider checks that predicate before starting or refreshing a run. This covers every Midi session, even when the provider's editable setting says warming is on. Ordinary requests keep their cache retention, including provider cache reads. An upgrade must match the same constructor and callback before the staged copy can run.

## Applying and verifying

```sh
./rill midi patch status
./rill midi patch apply
```

`patch status` reports `applied`, `not_applied` or `incompatible` with the rule-set hash. The launcher verifies the official package version and layout, the staged marker version, every recorded upstream and patched file hash and the current rule-set hash. Lifecycle commands refuse a missing, modified or stale stage.

`upgrade --check`, `upgrade` and `rollback` reuse the same apply path on the candidate or restored program. A candidate whose upstream files no longer match fails as an adaptation issue before the running service changes. The rule set is deliberately small enough to review against an upstream diff; if an upstream structural change requires a new semantic hook, add only the smallest exact rule and extend the project access tests and traces instead of copying whole files from the old release.

## Upstream gap and limits

The upstream package hardcodes machine-home and project `.pi` roots before some switches filter results, and reads directory entry metadata before its hidden-name filter. A public discovery-root and listing-exclusion configuration would replace this adaptation. Until one exists, Rill keeps the isolated `.pi` behavior and reports the upstream gap when a release cannot be adapted safely. Remote `ExecutionEnv` and the Pi Env daemon protocol are not patched and stay out of use while they cannot enforce the same exclusions. The policy limits discovery and listing metadata; it does not sandbox prompts, tools, MCP servers or plugin code, which use the container account's permissions.

When updating the rules, keep the manifest and changed files under `diffs/` or `files/` in sync, run `node --test packages/cli/test/midi-patch.test.ts`, and rerun the isolated project-access traces before deploying. Delete an obsolete rule only together with its file and the test expectation; never keep an old per-release directory that could be applied to another version.
