# What downstream code can call

[Evidence and reading date](README.md#roam-extensions) · [Upgrade checks](upgrade-and-maintenance.md)

## What npm actually contains

On the reading date the [registry](https://registry.npmjs.org/@earendil-works%2Fpi-roam/latest) returned `@earendil-works/pi-roam` 1.12.0. The downloaded tarball matched `dist.integrity` (SHA-512). Its `package.json` specifies ESM, Node >=26.15.1 and `bin.pi-roam = dist/pi-roam.js`. The archive contains that file and 85 contract declarations under `dist/plugins/<plugin>/`. No installation or execution was needed. The [package page](https://www.npmjs.com/package/@earendil-works/pi-roam) and [source manifest](https://github.com/earendil-works/pi/blob/v1.12.0/apps/roam/package.json) describe the same distribution.

The following is the entire export map grouped by destination. Prefix imports with `@earendil-works/pi-roam/`. For code, `source` selects TypeScript, `types` selects the corresponding `dist/…d.ts` and `import` selects `dist/…js`. A wildcard works only where the matching file ships.

| Subpath | Source or resource |
| --- | --- |
| `v1`, `v1/server`, `v1/worker`, `v1/web`, `v1/web/kit` | `src/api/v1/{index,server,worker,web,web-kit}.ts` respectively |
| `v1/testing`, `v1/testing/component`, `v1/testing/register` | `src/api/v1/{testing,testing-component,testing-register}.ts` |
| `v1/*` | `plugins/*/contract.ts` |
| `v1/server/*`, `v1/worker/*`, `v1/web/*` | `plugins/*/contract.{server,worker,web}.ts` for that host |
| `tsconfig.plugin.json`, `biome.plugin.json` | Corresponding files under `config/` |

There is no root `"."` export, `createRoam()` application factory or standalone chat client entry. A package manager can expose the executable globally. The plugin still needs access to the host's API types at development time. A global installation does not by itself resolve TypeScript imports in a plugin project.

## Call matrix

**Public** means published CLI or exported plugin contract. **Host** means the caller must run in the indicated Roam context with the required permissions. **Internal** means observed implementation with no supported downstream contract found. **Gap** means no general interface found in this revision. Even public interfaces carry alpha release risk. [Upstream review policy](https://github.com/earendil-works/pi/blob/main/apps/roam/docs/process.md) calls for impact review and permits contract evolution.

| Need | Entry and scope | Evidence and limit |
| --- | --- | --- |
| Manage the server | Public CLI, `paths`, `server`, `status`, `stop`, `restart`, `apply` | `src/bin.ts`, `src/source-command.ts`. Use JSON only on commands advertising it. Local pipe and supervisor messages are internal. |
| Register a plugin | Public `v1` plugin builder `plugin`, `defineFacet`, contracts, registries and contributions | `src/api/v1/index.ts`, `src/api/v1/shared/plugin.ts`. Facets run with host capabilities. |
| Create and find a session | Host `v1/server` `Things` and `makeWorkspace`, `v1/sessions` `SessionWorkspace`, `v1` `Workspace` and workspace children | `plugins/sessions/contract.ts`, Coordinator `own-session.ts`. An editor can create a session where permitted. Save its ID. Reacquire it by ID and check its kind, access and archive state. No owner-wide “primary” singleton or global resume call found. |
| Open and continue | Host `v1/sessions` `SessionStart`, `AgentKind`, `AgentConversation` | `plugins/sessions/{worker,agent-conversation}.ts`. Holding the start object addresses the session host. It has no create method. Address a conversation by session and conversation key. Follow the current main key after a handoff. |
| Person sends, reads or cancels | Host `AgentConversation.submit`, `entries`, `image`, `withdraw`, `take`, `abort`, `compact`, `cancelCompaction` | `plugins/sessions/contract.ts`. Separate read, send, stop and configure grants. Withdrawing queued input and aborting active work have different effects. |
| Channel or scheduled input | Host `SessionControl.send`, `answer`, `stop` for the server principal only | `plugins/sessions/session-control.ts` checks `serverOnly` and namespaces request IDs by author. Omit conversation to use the current main. `answer` reads work state and final answers from a bounded window (up to 100 entries on main). Track correlation separately. |
| Stream output, thinking, calls and results | Host `AgentConversation` state `view` and `returned`, history via `entries`, web `useHeld`. Worker `v1/worker` re-exports Durable `hook`, `GenerationTask` and `ToolTask` | `plugins/transcript/{session-composer,context-view}.tsx`, `plugins/harness/contract.worker.ts`, `packages/durable/src/harness/{live,view,generation,tool}.ts`. `view` has an `unknown()` wire schema. Prefer transcript components. Provider-visible thinking varies. No universal token or reasoning event API for a separate client was found. |
| Models and credentials | Host `v1/providers` `SessionModels.list/typed/definition`, `ModelProvider`, `v1/server/providers` `ModelProviderTypes` and `ModelDefinitions` | `plugins/providers/{contract,contract.server,stored-credential}.ts`. Use Settings, sign-in and Secrets. Provider registration and request authorization do not grant a general credential export. |
| Tools and behavior | Host `v1/worker/harness` `thingHarness`, `thingTools`, `HarnessPlugins`, `SessionHarness` and `SessionSettings` | `plugins/harness/contract.worker.ts`, Coordinator `worker.ts`. Prefer a scoped prompt section and tools. A worker can observe its own harness. No general promise to replace every built-in system instruction. |
| Task, worker and Activity | Host session summaries, conversation states and plugin reports. Host runner contract with internal process implementation | `plugins/sessions/contract.ts`, `plugins/runner/local-runner.ts`, Coordinator `reports.ts`. No unified durable job, OS worker and Activity API. Use the [distinct lifetimes](architecture.md). |
| Timer and report | Plugin-specific Automation and Coordinator contracts | Automation `runs.ts` and Coordinator `reports.ts` use `SessionControl`. Neither provides a general external scheduler endpoint. |
| Skills and MCP | Built-in kinds and settings, `v1/prompt` `SkillsKind`, `AgentsFilesKind`, `TemplatesKind`, `v1/mcp` `McpServerKind` | `plugins/prompt/contract.ts`, `plugins/mcp/file-servers.ts`. Upstream discovery roots are hardcoded and switches filter after lookup and watches; no public root, extra-directory or MCP-file-source option exists in 1.12.0. Rill's staged patch supplies the `PI_ROAM_DISCOVERY` policy before those roots are built; native Settings MCP servers and kinds are unchanged. `McpFilesKind` is not in the public contracts. See [project access](project-access.md) and the [patch guide](../../../patches/pi-roam/adaptation/README.md). |
| Web and identity | Host `v1/web/transcript` `SessionParts`, `ComposerParts`, `v1/web/coding` `CodingRailSections`, `v1/web/kit` | `docs/ui-extension-points.md`, `docs/apps.md`, `plugins/host-bridge/README.md`. A plugin can supply views, app text and controls. No complete rebranding API for CLI, sign-in, installer, desktop package identity or updater found. |
| Machines and files | Host `v1/environments` `Machines`, `v1/server/environments` `MachineHosts`, `v1/worker/environments` `MachineEnvs`, `v1/files` `Files` | `plugins/environments/contract*.ts` and `plugins/files/contract.ts`. File URLs are issued under access checks. See [execution paths](browser-and-computer-use.md). |

`pi.shell-env` reads the login shell on the server only for model-provider key and header values; its values never reach pages or workers. It is not a general tool-environment channel, and Midi Rill keeps it disabled while inheriting its process environment instead.

### Two useful server boundaries

- `v1/server` exports `ServerRuntime`, `WorkerRunners` and `WorkerRunnerWraps`. The runtime exposes the composed runner. Its `WorkerRunner` type includes `start`, `stop`, `retry`, `state`, `stored` and destructive `remove` (`src/api/v1/server.ts`). A wrapper can observe a runner. Rill should leave process and storage ownership with the built-in runner. Use conversation stop for cancellation.
- `v1/agent-to-agent` exports `MessagesKind`. Its scoped `list`, `send`, `answer` and `stop` methods let authorized agents reach other sessions within the configured network (`plugins/agent-to-agent/contract.ts`). This is a useful option for simple cross-session communication. Coordinator adds assignment and reporting behavior.

## Transport boundary

`src/server.ts` attaches the authenticated Chord link at `/chord`. `packages/chord/src/link/{websocket,ipc}.ts` carry object traffic. A plugin defines a local or remote object, declares its version, address, admission, state and methods, serves it on the appropriate host and obtains a reference with `ctx.get`. A reference follows state while held. Admission can change. A server plugin can contribute `Http` routes and WebSockets through `v1/server`, as Computer Use does in `screens.ts`. Keep external authentication, scope and replay checks at that route.

The page's WebSocket, public assets (`src/base-routes.ts`), login callbacks, file transfers and desktop bridge each have a specific purpose. No supported general session REST, JSON-RPC or headless WebSocket client contract was found among them. Do not automate private wire messages. See [plugin examples and static import checks](plugins-and-skills.md).

## Release versus main

`git diff v1.12.0 HEAD -- apps/roam` at the recorded Pi checkout covered 468 files, though both manifests say 1.12.0. For example `plugins/harness/contract.worker.ts` adds `managedHeld` and `plugins/prompt/contract.ts` adds `InstructionsToolsKind` on main. Neither appears in the corresponding npm declarations. The table uses existing entry names, while behavioral descriptions follow inspected main unless qualified. Type-check against the actual candidate before relying on signatures or wire versions.
