# The packages and what each one is answerable for

> Historical source reading for [Pi](https://github.com/earendil-works/pi), written for an earlier research project. The dates, source paths, and measurements below refer to the original reading, not a new check; Rill has not repeated them. The design described is the earlier project's, not a Rill requirement.

> The division of work across pi's packages: the model API, the agent loop, the coding agent, the terminal interface, and the packages around them. Read in the clone on 2026-12-11 at the latest head; paths are relative to the root of the pi repository. The opening page is [README.md](prior-reading.md).

## What the earlier project would take

**The repository publishes twelve packages, and the four that carry the work the earlier project would compare are a thin slice of it.** The model API, the agent loop, the terminal interface and the coding agent command line are the four the reference index's Pi entries name; the rest carry what a harness needs around them.

| Package | Directory | What it is answerable for |
|:--|:--|:--|
| `@earendil-works/pi-ai` | `packages/ai/` | The multi-provider model API: the model catalogue, the provider configuration, the streaming, the authentication |
| `@earendil-works/pi-agent-core` | `packages/agent/` | The agent loop, the agent's state and its transport abstraction |
| `@earendil-works/pi-coding-agent` | `packages/coding-agent/` | The coding agent: the command line, the read, shell, edit and write tools, the session management, the extension host |
| `@earendil-works/pi-tui` | `packages/tui/` | The terminal interface library, with differential rendering |
| `@earendil-works/pi-mcp` | `packages/mcp/` | The Model Context Protocol client, for pi and for other applications |
| `@earendil-works/pi-env` | `packages/env/` | A small daemon deployed over SSH, and the client that runs commands in it |
| `@earendil-works/pi-codemode` | `packages/codemode/` | Sandboxed JavaScript execution whose only capability is calling injected tools |
| `@earendil-works/pi-durable` | `packages/durable/` | The durable conversation, task and document runtime |
| `@earendil-works/chord` | `packages/chord/` | Contracts, documents, a store, links, plugins with hot reload, and the HTTP, worker, web and terminal clients |
| `@earendil-works/pi-schema` | `packages/schema/` | A JSON schema compiler, targeting the 2020-12 and the 7 drafts |
| `@earendil-works/pi-telemetry` | `packages/telemetry/` | Vendor-neutral telemetry contracts and typed schema utilities |
| `@earendil-works/pi-evals` | `packages/evals/` | The evaluation harness |

**The model API keeps its core free of side effects.** The entry point of the package carries the types, the model catalogue and the utilities, and nothing that reaches out: the provider factories live under their own subpath, the API implementations under another, and the older global API under a third. A program that wants a provider asks for the provider; a program that wants the types asks for the core.

**The agent loop is a package of its own, with no interface of its own.** It holds the loop, the agent's state and a proxy, and it depends on the model API for the message types, the tool declarations and the event stream. Nothing in it knows about a terminal.

**The coding agent is where the parts meet.** It holds the command line, the tools a coding agent needs, the session management, the extension host and the entry points that let another program drive it — the remote control and the SDK.

## Where it is in pi

| Path | What it holds |
|:--|:--|
| `packages/ai/src/index.ts` | The model API's core entry: the types, the models, the utilities |
| `packages/ai/src/providers/` | The provider factories, one per provider, each with its model metadata |
| `packages/ai/src/api/` | The API implementations: the wire formats and their streaming |
| `packages/ai/src/compat/` | The older global API, kept beside the newer one |
| `packages/ai/src/models.generated.ts`, `packages/ai/catalog/` | The model catalogue and its generation |
| `packages/agent/src/agent-loop.ts`, `agent.ts`, `types.ts` | The loop, the agent and the types the loop is configured with |
| `packages/coding-agent/src/cli/`, `core/`, `extensions/` | The command line, the session core and the extension host |
| `packages/coding-agent/docs/` | The documentation of each surface, cited by the other pages here |
| `packages/tui/src/` | The terminal interface: the layout, the components, the keybindings, the editor |
| `packages/mcp/src/` | The protocol client: the transports, the authentication, the tool naming, the output limit |
| `packages/env/src/` | The remote environment: the connection, the SSH deployment, the file search, the terminal |
| `packages/codemode/`, `packages/durable/`, `packages/chord/` | The sandboxed JavaScript, the durable runtime and the contracts, documents and clients |

## How we know it holds

Read in pi's own source on 2026-12-11: every package manifest, the model API's entry and its directory layout, the agent package, the coding agent's directory layout and the terminal interface's modules.
