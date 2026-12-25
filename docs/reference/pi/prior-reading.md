# Pi

> Historical source reading for [Pi](https://github.com/earendil-works/pi), written for an earlier research project. The dates, source paths, and measurements below refer to the original reading, not a new check; Rill has not repeated them. The design described is the earlier project's, not a Rill requirement.

> A candidate reading of pi — the agent harness that the Pi entries in the reference index run on, and the engine the installed MiniMax Code application embeds. **Nothing is taken from it today**: the earlier project's engine is DeepSeek Harness (the earlier project's architecture document, "Engine"). This folder is the evidence for the engine choice, read before that choice is made; it records what pi is and recommends nothing. Read in the clone on 2026-12-11 at the latest head; paths are relative to the root of the pi repository. Its row in the candidate pool is in the earlier project's marks document.

## What the earlier project would take

pi is a minimal, extensible agent harness: one repository holding the multi-provider model API, the agent loop, the terminal interface and the coding agent command-line program, published as packages that other programs embed. The project states its own shape plainly — it ships with powerful defaults and leaves out the features a harness should not assume, such as sub-agents and a plan mode, and asks to be extended rather than configured.

Each part of the earlier project's design below would be built against the page named beside it.

| Part of the earlier project's design | What it would take | Page |
|:--|:--|:--|
| Engine (the earlier project's architecture document, "Engine") | The model API and the agent loop, and the packages each function sits in | [packages.md](packages.md) |
| Engine | The loop's own shape: where the turn is prepared, where the tool call is decided, and where the context is cut | [agent-loop.md](agent-loop.md) |
| Engine capability as plugins (the earlier project's architecture document, "Engine") | The extension points: the in-process extension, the skill, the package, the provider and the protocol client | [extensions.md](extensions.md) |

## What the earlier project did not adopt

- **The harness as the engine** — the earlier project's engine is DeepSeek Harness, and the gateway speaks to it over the Agent Client Protocol (the earlier project's architecture document, "Gateway and engine inside the container"). pi is read as a comparison and as the source of the packages one desktop shell embeds.
- **Its interface** — the terminal interface is pi's own library; the earlier project's interface is orca's own desktop and mobile apps in the earlier project's Phase 1 and its own screens in the shells after (the earlier project's architecture document, "Clients and transport").
- **Its model catalogue** — the earlier project reaches models through the engine and the user's own keys (the earlier project's architecture document, "Model keys").

## Licence

MIT (`LICENSE`). The licence permits use, modification and redistribution provided the copyright notice and permission notice are kept, so its code may be taken if the earlier project ever wants it. Nothing is taken today.

## Where it is in pi

| Path | What it holds |
|:--|:--|
| `packages/ai/` | The model API: the provider adapters, the streaming, the authentication and the model catalogue |
| `packages/agent/` | The agent loop and the agent's state |
| `packages/coding-agent/` | The coding agent: the command line, the tools, the sessions, the extensions and the documentation |
| `packages/tui/` | The terminal interface library |
| `packages/mcp/` | The Model Context Protocol client |
| `packages/env/` | The remote environment: a small daemon deployed over SSH and its client |
| `packages/codemode/` | Sandboxed JavaScript whose only capability is calling injected tools |
| `packages/durable/` | The durable conversation, task and document runtime |
| `packages/chord/` | Contracts, documents, a store, links, plugins, and the HTTP, worker, web and terminal clients |
| `packages/schema/`, `packages/telemetry/`, `packages/evals/` | The schema compiler, the telemetry contracts and the evaluation harness |
| `packages/coding-agent/docs/` | The project's own documentation: the extensions, the skills, the packages, the protocol client, the remote control, the SDK |

## How we know it holds

Read in pi's own source and documentation on 2026-12-11: the package manifests, the agent loop, the model API's entry and its provider and API directories, the coding agent's own extension and protocol documentation, and the extension host's modules. The project's own tests and CI were not run here, because the clone carries no installed dependencies.
