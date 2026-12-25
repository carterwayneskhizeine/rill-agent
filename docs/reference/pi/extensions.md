# The extension points

> Historical source reading for [Pi](https://github.com/earendil-works/pi), written for an earlier research project. The dates, source paths, and measurements below refer to the original reading, not a new check; Rill has not repeated them. The design described is the earlier project's, not a Rill requirement.

> How pi is extended: the in-process extension, the skill, the package, the provider, the protocol client, and the two ways another program drives pi. Read in the clone on 2026-12-11 at the latest head; paths are relative to the root of the pi repository. The opening page is [README.md](prior-reading.md).

## What the earlier project would take

**An extension is a TypeScript module that runs inside the process, and the project says what that means.** It has the same operating-system permissions as the harness itself: it can read the prompts, the tool calls, the files, the credentials and the session history. The project's instruction is to load extensions only from sources the user trusts. The places it looks are a directory beside the user's home and a directory in the project; a file passed on the command line is for a quick test, and the extensions in the discovered directories can be reloaded while pi runs.

**What an extension may do.** Register a tool the model can call; intercept the lifecycle events to block or modify a tool call, to inject context or to change how the conversation is compacted; ask the user a question through the interface; draw its own component in the terminal, with its own keyboard handling; register a command; keep state that survives a restart; render the tool calls and the messages its own way; and register a model provider, a virtual model or a protocol server. The events it may subscribe to are grouped by what they are about — the lifecycle, the resources, the session, the agent, the model, the tool calls, the user's own shell commands and the input.

**The other surfaces are declarative.** A skill is a document with front matter that the agent loads when it fits. A prompt template and a theme are files. A package bundles any of these and is shared over a package registry or a repository. A provider and a virtual model are configuration. The protocol client is its own package, with its transports, its authentication, the rule that names a tool and the limit on what a tool may return.

**Two ways in from another program.** The command line can be driven over a remote control protocol, and the SDK lets a program embed the harness. The same package carries the remote control entry, the SDK entry and the command-line entry.

**A sandbox whose only capability is the tools it is given.** The code mode package runs JavaScript in a sandbox whose only capability is calling the tools that were injected into it.

## Where it is in pi

| Path | What it holds |
|:--|:--|
| `packages/coding-agent/docs/extensions.md` | The extension contract: the capabilities, the events, the interface and the state |
| `packages/coding-agent/src/extensions/` | The extension host that loads them |
| `packages/coding-agent/src/rpc-entry.ts` | The remote control entry |
| `packages/coding-agent/docs/rpc.md`, `sdk.md` | The two ways another program drives pi |
| `packages/coding-agent/docs/skills.md`, `prompt-templates.md`, `themes.md`, `packages.md` | The declarative surfaces |
| `packages/coding-agent/docs/mcp.md`, `custom-provider.md`, `virtual-models.md` | The provider and protocol surfaces |
| `packages/mcp/src/` | The protocol client: the transports, the authentication, the naming, the output limit |
| `packages/codemode/` | The sandboxed JavaScript and the tools injected into it |
| `packages/env/src/` | The remote environment the sandboxed code and the tools can reach |
| `packages/chord/` | The contracts, the documents, the store and the plugins with hot reload |

## How we know it holds

Read in pi's own source and documentation on 2026-12-11: the extension documentation and the host that loads extensions, the protocol client's modules, and the coding agent's own entries.
