# DeepSeek Harness (DSH)

> Historical source reading for [DeepSeek Harness](https://github.com/deepseek-ai/deepseek-harness), written for an earlier research project. The dates, source paths, and measurements below refer to the original reading, not a new check; Rill has not repeated them. The design described is the earlier project's, not a Rill requirement.

> What the earlier project depends on from the engine. Read in the clone on 2026-11-29 at the latest head; paths are relative to the root of the `deepseek-harness` repository. DSH documents itself in detail, so this folder states what the earlier project uses and points to the page that holds the detail; it does not restate how the engine works.

## What the earlier project uses

Four parts of the earlier project meet the engine (the earlier project's architecture document, "Decoupling"):

| Part of the earlier project's design | What it takes from DSH | Page |
|:--|:--|:--|
| The gateway | The Agent Client Protocol as DSH serves it from its `acp` profile, and the engine's behaviour around it | [acp.md](acp.md) |
| The earlier project's plugins | The plugin module, the bundle and the profile that carry it into the engine, and the version check that can switch it off | [plugins.md](plugins.md) |
| The gateway and the control plane | The engine's home directory: configuration, credentials, sessions, logs, the instruction files and skills it loads into a session, that it ships no memory, and what the engine sends out | [home-directory.md](home-directory.md) |
| The golden image and the gateway | The tools the `acp` profile offers the agent by default, what the engine ships that the profile does not mount, and how a tool from outside reaches the agent | [tools.md](tools.md) |

Nothing of DSH's web client is taken. A third-party plugin that brings a user interface adds nothing the earlier project can show ([plugins.md](plugins.md)).

## The engine's profiles

`dsh` is one launcher, and a profile is the composition it boots: an ordered stack of bundle patches under the user's own patches. Five profiles ship. The earlier project boots `acp`; why it does and not another is in the earlier project's architecture document, "Gateway and engine inside the container".

| Profile | Transport | Composition | Gives | Lacks, by DSH's own documentation |
|:--|:--|:--|:--|:--|
| `web` | An HTTP server that listens for a browser | `dsh-base` + `dsh-web-app`, patches applied while running | The browser client: plans, todos, terminals, workspace files, settings | A browser protocol: session event streams sit outside the documented Remote API, and the browser side requires `Host` and `Origin` to agree and admits a one-time bootstrap token (the earlier project's LXC pilot report, traps 3–4) |
| `headless` | A one-shot process; run events on stdout with `--json` | `dsh-base` + `dsh-headless`, patches applied at startup only | One task per run, with `--session-id` to continue a session | Everything after the task: it exits |
| `sdk` | JSON-RPC over stdio | `dsh-base` + `dsh-sdk-app`, patches applied at startup only | Sessions, prompts, session events, user questions, approvals | No cancel and no session-close method; no protocol-version negotiation and no compatibility promise |
| `sdk-minimal` | JSON-RPC over stdio | One standalone bundle, patches applied at startup only | The same SDK protocol on a smaller tree | Text filesystem tools, instruction discovery, and the SQLite session index |
| `acp` | The Agent Client Protocol over stdio | `dsh-base` + `dsh-acp-app`, patches applied at startup only | Sessions, prompts, updates, cancel, close, model choice ([acp.md](acp.md)); the tools the agent can call ([tools.md](tools.md)) | User questions, terminals, and transcript replay; plans and todos are mounted as tools but reach no presentation on the wire ([acp.md](acp.md), "What arrives during a turn") |

A profile applies its patches while running only when it mounts the `dsh-hmr` plugin; the `acp` profile disables it, so every configuration change and every installed bundle takes effect at the next start.

## What the engine needs

The CLI package declares the Node.js it runs on: `engines.node` is `^24.22.3 || >=26.13.1` (`apps/cli/package.json`), read on 2026-11-29. The golden image therefore carries a Node.js inside that range (the earlier project's phase plan, ticket 3).

npm keeps the install scripts of a package's dependencies behind an allow list. On 2026-11-29, with npm 11.19.1, `npm install -g @deepseek-ai/dsh@latest` left the scripts of four packages unrun — `@deepseek-ai/dsh-subprocess-local`, `koffi`, `node-pty` and `protobufjs` — and printed the `--allow-scripts=` form that runs them; none of DSH's pages names the list. The engine started, answered and ran and cancelled commands without them; its terminal sessions, which rest on `node-pty`, were not tried.

## DSH's own pages to read first

| Page in the DSH repository | What it holds |
|:--|:--|
| `apps/cli/README.md`, `apps/cli/reference/README.md` | The launcher: profiles, layer order, shutdown, plugin management, deployment defaults |
| `packages/bundle/README.md` | The shipped bundles and how a profile stacks them |
| `packages/boot/app-boot/README.md` | Profiles, patches, the version check, and the startup failure table |
| `docs/cli-help.md` | The complete help of every command, generated from the source |
| `docs/architecture.md` | The system and its extension points |
| `apps/cli/composition.md` | The rows each shipped profile mounts, generated from the source |
