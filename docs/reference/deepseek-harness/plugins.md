# Plugins, bundles, and profiles in DSH

> Historical source reading for [DeepSeek Harness](https://github.com/deepseek-ai/deepseek-harness), written for an earlier research project. The dates, source paths, and measurements below refer to the original reading, not a new check; Rill has not repeated them. The design described is the earlier project's, not a Rill requirement.

> What the earlier project uses to put its own plugins into the engine and to write them: the plugin module, the bundle that carries it, the profile that boots it, and the version check that can switch it off. Read in the clone on 2026-11-29 at the latest head; paths are relative to the root of the `deepseek-harness` repository. Why capability lands as plugins is in the earlier project's architecture document, "Engine" and "Decoupling".

## What the earlier project uses

- **A plugin module** — the unit the earlier project writes: one tool, one hook, or one service.
- **A bundle** — the npm package that carries plugin rows into a profile.
- **A profile** — the composition the engine boots. The earlier project's bundles go into the `acp` profile.
- **The version check** — what refuses a plugin when the DSH release changes.

A plugin runs inside the engine process, outside the agent's sandbox, and is the only product code that imports a DSH package: the plugin interfaces such as `@deepseek-ai/cordis` and `@deepseek-ai/dsh-tools`.

## A plugin module

A plugin is an ES module. DSH's first-tool tutorial builds this one step by step:

```ts
import type { Context } from '@deepseek-ai/cordis'
import { defineTool } from '@deepseek-ai/dsh-tools'

export const name = 'greet-tool'
export const inject = ['tools']

export function apply(ctx: Context) {
  ctx.tools.register(defineTool({
    name: 'greet',
    description: 'Greet someone by name.',
    parameters: {
      name: { type: 'string', required: true, description: 'The name to greet' },
    },
    output: {
      schema: { type: 'string' },
      render: (_args, value) => [{ type: 'text', text: value }],
    },
    async execute(args) {
      return `Hello, ${args.name}!`
    },
  }))
}
```

- **`name`, `inject`, `apply`** — the plugin's name, the services it waits for, and its body. Everything the body registers is undone when the plugin is unloaded.
- **Configuration** — a `Config` export: a Schemastery schema with its defaults. `apply(ctx, config)` receives the validated values, and invalid configuration fails the plugin's load with the schema's message. Anything two deployments may set differently is a configuration field.
- **A tool** — `ctx.tools.register(defineTool(…))`. The arguments are validated against `parameters` before `execute` runs; `execute` returns the value declared by `output.schema`; `output.render` turns it into what the model sees. A thrown error becomes a failed tool result, and a tool stops its work when its abort signal fires.
- **A hook** — a listener on an extension point. `tools/pre-execute` returns a decision a later listener can overturn; `ctx.tools.guard()` returns one nothing can.

A plugin in the `acp` profile never writes to stdout: stdout is the protocol stream ([acp.md](acp.md)).

## What a plugin can reach inside the engine

Read in the engine's source on 2026-11-29. Each row is used by OpenMausBot's approval plugin ([approval-plugin.md](../openmausbot/approval-plugin.md)).

| To | A plugin | Declared in |
|:--|:--|:--|
| Run something each time an agent starts | Listens to the `agent/created` event, which carries the agent that started | `packages/core/agent/src/runtime-types.ts` |
| Change a session's permission preset | `ctx.permissionPresets.current(session)` and `ctx.permissionPresets.set(session, preset)`; `workspace-write` and `danger-full-access` are the presets that ship | `packages/interaction/permission-presets/src/index.ts` |
| Let a session write one more directory | `ctx.sandboxPolicy.registerWritableRoot(session, directory)`; the registration lasts for the process | `packages/sandbox/sandbox-policy/src/index.ts` |
| Answer an approval request before a person is asked | Listens to `approval/request`: return an outcome to claim the request, or call `next()` to pass it on. `allowed-once` is the only grant | `packages/interaction/user-approval/src/types.ts` |
| Call the model once, on the session's own route | `ctx.llm.stream(…)` with `provider`, `model`, `system`, `messages`, and `temperature`; a one-shot call passes no tools unless it needs them | `packages/llm/llm/src/index.ts`, `packages/llm/llm/src/types.ts` (`GenerateOptions`) |
| Read what happened in a session, and the route of its next model request | `session.snapshotEvents()` and `session.requestHeader()` | `packages/core/session/src/index.ts` |

## A review before each tool call

The engine ships an experimental bundle that does it: the agent's own provider and model assess each pending tool call, an allowed call runs with full access, and a denied one asks the user. Its README describes it for the `web` and `headless` profiles, and not for `acp` (`packages/experimental/auto-review/README.md`). It is read when approvals return as plugins (the earlier project's architecture document, "Governance, agent runtime, and the knowledge base").

## A bundle

A bundle is an npm package whose manifest declares the patch it contributes:

```json
{
  "name": "dsh-hello-plugin",
  "version": "0.1.0",
  "type": "module",
  "main": "index.js",
  "files": ["index.js", "cordis.patch.yml"],
  "dsh": { "bundle": { "patch": "./cordis.patch.yml" } }
}
```

- **`cordis.patch.yml`** — a YAML list of patch rows. An `insert` row names the plugin by its package name, with an `id` and optional `config`. A row with the `id` of an existing row replaces that row's whole `config`, so it restates every field it keeps. `patch` also takes an ordered list of files.
- **Dependencies** — DSH packages whose instances the plugin must share with the engine go under both `peerDependencies` and `devDependencies`. Third-party dependencies go under `dependencies`. A row the bundle inserts for a package it lists under `dependencies` or `optionalDependencies` loads the bundle's own copy and no other; a row for any other package is looked up in the profile directory first, so a copy another plugin installed there loads before the one `dsh` ships.
- **No bundle declaration** — the package installs as a plain dependency and activates no row: the form for a library that plugins import.
- **The engine range** — `engines.dsh`, a SemVer range of the DSH releases the bundle supports. Without it, the `@deepseek-ai/dsh*` peer ranges are checked instead.

## A plugin as one file

A plugin needs no package. An `insert` row may name the module by its path instead of a package name — absolute, or relative to the patch file — and every layer takes it, a `--patch` overlay included (`packages/boot/app-boot/src/index.ts`, `anchorInsertedPluginNames`). A program that starts the engine can therefore write a plugin file and hand it over at start; the OpenMausBot client does that ([approval-plugin.md](../openmausbot/approval-plugin.md)).

## A profile

A profile is the directory `$DSH_HOME/profiles/<name>`. Nobody writes its manifest by hand: `dsh plugin` creates it and maintains its bundle list, and `dsh --profile <name> --from-default-profile <template>` replaces a custom profile with a copy of a shipped one.

| File in the profile | What it holds |
|:--|:--|
| `package.json` | The plugin dependencies pnpm manages, and the manifest `dsh.profile.bundles`: the ordered list of bundle layers |
| `cordis.patch.yml` | The profile's own patch layer, applied after every bundle layer |
| `node_modules/` | The installed plugins |
| `pnpm-workspace.yaml` | The build approvals for plugins installed from source |
| `compatibility.json` | Exact-version exemptions |

The engine composes its configuration over an empty root, in this order. Later layers win per row.

1. Each bundle's patch, in the order of `dsh.profile.bundles`.
2. The profile's `cordis.patch.yml`.
3. The home-level `$DSH_HOME/cordis.patch.yml`.
4. Each `--patch <path>` overlay, in argument order.

A patch replaces the matched row's whole `config`; it never merges keys. A patch that names a row that does not exist prints a warning on stderr.

## Installation into the engine's profile

`dsh plugin --profile <name> <pnpm arguments>` runs pnpm inside the profile directory — `add`, `remove`, `update` — and then records every installed package that declares a bundle in `dsh.profile.bundles`. pnpm must be on `PATH`.

| What is installed | What it takes |
|:--|:--|
| A built package from a registry, a tarball from `pnpm pack`, or a local checkout | No further step |
| Source from a git host | A `prepare` script in the package, and the user's approval of that build in the profile's `pnpm-workspace.yaml`. The approval is permission to run the package's code at install time |

- **A running engine keeps what it started with.** The `acp` profile applies its patches at startup only, so a bundle added, removed, or updated takes effect at the next start.
- **Inspection without booting** — `dsh --profile <name> --dump-config` prints the composed rows, each with a comment naming the layer it came from. It is how a container's profile is checked for the earlier project's plugins (the earlier project's phase plan, ticket 3).
- **Removal** — `dsh plugin --profile <name> remove <package>` removes the dependency and its layer.

## The version check

Before a profile imports a plugin, and when a plugin is installed, the engine compares the plugin's requirement with the running DSH version.

| The plugin declares | What decides |
|:--|:--|
| `engines.dsh` | That range alone |
| No `engines.dsh`, but DSH peers | Every peer range, where `workspace:^`, `workspace:~` and `workspace:*` each mean the running version |
| Neither | Nothing: there is no constraint |
| An empty or invalid range | Incompatible |

Prereleases take part in the comparison: a range admits every prerelease whose number falls inside it.

- **At startup** — a refused row becomes a disabled row and its module is never imported; a refused bundle is skipped. Each is reported on stderr once per start, and the engine still boots.
- **At install** — a registry package or a local path is refused before pnpm runs, so nothing is downloaded and no build script runs. A git or tarball spec is judged after the download and undone on refusal.
- **An exemption** — one exact `package@version` paired with one exact DSH version, in the profile's `compatibility.json`, granted with `dsh plugin --profile <name> allow-version`. Neither a plugin upgrade nor a DSH upgrade inherits it.
- **Not a sandbox** — the check guards against a mismatch, not against malicious code.

The engine tracks its latest release and nothing is pinned, so a release can put a plugin outside the ranges its dependencies declare. A plugin missing after an engine upgrade is found here: the composed rows show it disabled, and the reason is on the engine's stderr at start.

## What a failing plugin does

| The failure | What the engine does |
|:--|:--|
| The module fails to import, its configuration is invalid, or its `apply` throws | Prints a warning and continues without it |
| A plugin callback throws an uncaught exception, or a detached promise rejects | Disposes the engine and exits with a nonzero code; the gateway restarts it (the earlier project's architecture document, "Gateway and engine inside the container") |
| The plugin writes to stdout under the `acp` profile | Nothing contains it; the protocol stream is corrupted |

The engine's own required rows are the exception: when one of them fails, the engine exits at startup ([home-directory.md](home-directory.md), "Shutdown and logs").

## What a plugin with a user interface gives the earlier project

A plugin can add pages, buttons, and cards to DSH's web client. Those are client plugins of that client — a package that declares `dsh.client` and exports a client module — and reach no other client. The earlier project runs no client of DSH's, so only what a plugin adds for the agent is visible (the earlier project's architecture document, "Decoupling").

## Where it is in DSH

| Path | What it holds |
|:--|:--|
| `docs/user/develop/basic/tool.md`, `publish.md`, `config.md` | The tutorials: a first tool, packaging and installing, configuration |
| `docs/cookbook/extension-cookbook.md` | The plugin shapes, and the table from each DSH feature to the plugin mechanism behind it |
| `docs/cookbook/adding-a-tool.md` | The tool contract: arguments, results, errors, background work |
| `apps/cli/reference/README.md` | Layer order, plugin management, and the build-script approval |
| `packages/boot/app-boot/README.md` | Profiles, the version check, and the startup failure table |
| `packages/boot/app-boot/src/index.ts` | How the rows of a patch are read: a module named by its path, anchored beside the patch file |
| `packages/boot/app-boot/src/plugin-compatibility.ts` | The comparison: `engines.dsh`, else the DSH peers; and the text written for a refused plugin |
| `packages/boot/app-boot/src/profile.ts` | Where a refused bundle is recorded at startup, and printed on stderr |
| `packages/boot/app-boot/src/compatibility-preflight.ts` | Where a row is refused before the tree mounts, and reported on stderr |
| `packages/boot/plugin-manager/README.md` | Install, remove, update, and exemption operations |
| `packages/bundle/README.md`, `packages/bundle/base/cordis.patch.yml` | The shipped bundles, and the rows every profile inherits |
