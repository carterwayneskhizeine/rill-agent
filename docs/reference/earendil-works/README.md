# earendil-works and the Pi packages

The `@earendil-works` npm scope and [GitHub organization](https://github.com/earendil-works) publish Pi and related projects. The Pi code is mostly in one [monorepo](https://github.com/earendil-works/pi), with additional Pi packages published from separate repositories. This page lists those packages and repositories as entry points for later harness work, so an existing capability can be found before a new one is written. Checked against npm and GitHub on 2026-12-27.

A package appearing here is not a choice for Rill. The [architecture](../../architecture.md#implementation-boundaries) records what Rill reuses, and the [Pi reference](../pi/README.md) records the source readings.

## Entry points

| Entry | Link |
|:--|:--|
| npm packages in the scope | [npm search](https://www.npmjs.com/search?q=scope%3Aearendil-works) |
| GitHub organization | [github.com/earendil-works](https://github.com/earendil-works) |
| Pi repository | [github.com/earendil-works/pi](https://github.com/earendil-works/pi) |
| Pi package directories | [pi/tree/main/packages](https://github.com/earendil-works/pi/tree/main/packages) |
| Pi documentation | [docs.pi.dev/latest](https://docs.pi.dev/latest) |

The npm scope also contains packages from unrelated earendil-works projects, including Elanor UI components and design tokens, Inkling collaboration packages, Gondolin sandboxes, djs and dquickts execution engines, Mailhook, and speech tools. The tables below list the Pi packages and the Pi repositories.

## Packages in the Pi monorepo

| Package | Source directory | What it provides |
|:--|:--|:--|
| `@earendil-works/pi-ai` | [`packages/ai`](https://github.com/earendil-works/pi/tree/main/packages/ai) | Unified LLM API with automatic model discovery and provider configuration. |
| `@earendil-works/pi-agent-core` | [`packages/agent`](https://github.com/earendil-works/pi/tree/main/packages/agent) | General-purpose agent with transport abstraction, state management, and attachment support. |
| `@earendil-works/pi-coding-agent` | [`packages/coding-agent`](https://github.com/earendil-works/pi/tree/main/packages/coding-agent) | Coding agent CLI with read, bash, edit, write tools and session management. |
| `@earendil-works/pi-tui` | [`packages/tui`](https://github.com/earendil-works/pi/tree/main/packages/tui) | Terminal user interface library with differential rendering. |
| `@earendil-works/pi-schema` | [`packages/schema`](https://github.com/earendil-works/pi/tree/main/packages/schema) | JSON Schema validation without eval: drafts 2020-12 and 7, compiled into plain closures. |
| `@earendil-works/pi-mcp` | [`packages/mcp`](https://github.com/earendil-works/pi/tree/main/packages/mcp) | Standalone Model Context Protocol client. See [the public APIs Rill uses](../pi/README.md#local-mcp-client). |
| `@earendil-works/pi-telemetry` | [`packages/telemetry`](https://github.com/earendil-works/pi/tree/main/packages/telemetry) | Vendor-neutral telemetry contracts and typed schema utilities. |
| `@earendil-works/pi-durable` | [`packages/durable`](https://github.com/earendil-works/pi/tree/main/packages/durable) | Durable conversation, task, and document runtime for Pi. |
| `@earendil-works/pi-env` | [`packages/env`](https://github.com/earendil-works/pi/tree/main/packages/env) | Remote execution environments for Pi Durable: a small daemon deployed over SSH and its execution client. |
| `@earendil-works/pi-codemode` | [`packages/codemode`](https://github.com/earendil-works/pi/tree/main/packages/codemode) | Sandboxed JavaScript execution whose only capability is calling injected tools. |
| `@earendil-works/chord` | [`packages/chord`](https://github.com/earendil-works/pi/tree/main/packages/chord) | Object runtime for apps across processes: contracts, documents, a store, links, plugins with hot reload, and HTTP, web and terminal clients. |
| `@earendil-works/pi-roam` | [`apps/roam`](https://github.com/earendil-works/pi/tree/main/apps/roam) | Pi Roam: one Pi per person, with the server, the `pi-roam` command and the API plugins. |
| `@earendil-works/pi-evals` | [`packages/evals`](https://github.com/earendil-works/pi/tree/main/packages/evals) | Evaluation harness for Pi. It is private in the monorepo and is not published to npm. |

## Other published Pi packages

These packages belong to Pi but are not in the monorepo's current package directories.

| Package | Recorded source | What it provides |
|:--|:--|:--|
| `@earendil-works/pi-voice` | [pi-voice repository](https://github.com/earendil-works/pi-voice) | Local speech-to-text for Pi. |
| `@earendil-works/pi-images` | [pi-images repository](https://github.com/earendil-works/pi-images) | WebAssembly image decoding, fitting and encoding for Pi; used by `pi-durable`. |
| `@earendil-works/pi-radius` | [`pi-extensions` repository](https://github.com/earendil-works/pi-extensions) (returned 404 on 2026-12-27) | Radius provider, web search, and API access for Pi. |
| `@earendil-works/pi-radius-work` | [`pi-extensions` repository](https://github.com/earendil-works/pi-extensions) (returned 404 on 2026-12-27) | Radius Google Workspace and image generation extensions for Pi. |
| `@earendil-works/pi-radius-web-search` | [pi-radius-web-search repository](https://github.com/earendil-works/pi-radius-web-search) | Web search through Radius for Pi. |
| `@earendil-works/pi-protocol` | npm metadata names `packages/protocol` in the Pi repository, which is not in the current `main` tree | Transport-neutral CBOR protocol for remote Pi sessions. |
| `@earendil-works/pi-client` | npm metadata names `packages/client` in the Pi repository, which is not in the current `main` tree | Transport-neutral client for remote Pi sessions over framed CBOR bytes. |
| `@earendil-works/pi-server` | npm metadata names `packages/server` in the Pi repository, which is not in the current `main` tree | Experimental server package for Pi. |
| `@earendil-works/pi-storage-sqlite-node` | npm metadata names `packages/storage/sqlite-node` in the Pi repository, which is not in the current `main` tree | Node SQLite storage backend for `pi-agent-core` sessions. |
| `@earendil-works/pi-session-backend-sqlite-node` | npm metadata names `packages/session-backends/sqlite-node` in the Pi repository, which is not in the current `main` tree | Node SQLite session backend for `pi-agent-core` sessions. |
| `@earendil-works/pi-web-ui` | No source repository is recorded in its npm metadata | Reusable web UI components for AI chat interfaces powered by `pi-ai`. |

## Other Pi repositories

The GitHub organization holds separate Pi projects outside the monorepo.

| Repository | What it provides |
|:--|:--|
| [pi-review](https://github.com/earendil-works/pi-review) | A review extension for Pi. |
| [pi-review-loop](https://github.com/earendil-works/pi-review-loop) | A persistent incremental diff review loop for Pi. |
| [pi-chat](https://github.com/earendil-works/pi-chat) | A TypeScript Pi project; its repository metadata has no description. |
| [pi-claude-code](https://github.com/earendil-works/pi-claude-code) | A provider for accessing a Claude Code subscription in Pi. |
| [pi-tutorial](https://github.com/earendil-works/pi-tutorial) | An experimental tutorial mode for Pi. |
| [pi-demo](https://github.com/earendil-works/pi-demo) | Records product demos from inside Pi: screen, webcam bubble, click-driven auto-zoom, and a small export. |
| [pi-durable-cloudflare](https://github.com/earendil-works/pi-durable-cloudflare) | An example of a durable Pi harness running on Cloudflare. |
| [pi-voice](https://github.com/earendil-works/pi-voice) | Transcription in Pi; source of the `pi-voice` package. |
| [pi-images](https://github.com/earendil-works/pi-images) | WebAssembly image decoding, downscaling and encoding for Pi; source of the `pi-images` package. |
| [explainer](https://github.com/earendil-works/explainer) | Markdown to book-style explainers and in-browser agent walkthroughs, packaged as a Pi skill. |
| [pi-website](https://github.com/earendil-works/pi-website) | Archived website repository for Pi. |

Other organization repositories outside Pi include [gondolin](https://github.com/earendil-works/gondolin) (an experimental Linux microvm sandbox with a TypeScript control plane), [psh](https://github.com/earendil-works/psh) (an experimental bash in a box), [djs](https://github.com/earendil-works/djs) and [dquickts](https://github.com/earendil-works/dquickts) (sandboxed JavaScript execution with snapshots), [absurd](https://github.com/earendil-works/absurd) (a durability experiment), and [sts-server](https://github.com/earendil-works/sts-server) (speech-to-text and text-to-speech service). They are not Pi packages.
