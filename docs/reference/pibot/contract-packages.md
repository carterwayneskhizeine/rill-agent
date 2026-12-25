# Contract packages and the layer rule in PiBot

> Historical source reading for [PiBot](https://github.com/w01fb0ss/PiBot), written for an earlier research project. The dates, source paths, and measurements below refer to the original reading, not a new check; Rill has not repeated them. The design described is the earlier project's, not a Rill requirement.

> How PiBot splits a domain into an implementation package and a `<capability>-contract` package, how another package uses a contract, and how the rule holds — the last matters as much as the layout, because the check fails the build rather than leaving the rule to a review. Read in the clone on 2026-11-28 at the latest head; paths are relative to the root of the `PiBot` repository. The design this serves is in the earlier project's architecture document, "Control plane" and "Decoupling".

## What the earlier project uses

Every capability ships as two packages. `@pibot/<capability>-contract` holds the interface: zod schemas and the types derived from them, and nothing that runs a capability. `@pibot/<capability>` holds the implementation, whose `exports` field points at one entry per side that runs it: `/brain` (the agent process), `/host` (the desktop main process), `/ui` (the renderer), and, where a capability owns tables, `/store`. The entries run in different processes and never import one another's code — the one relaxation is `/store`, which any entry but `/ui` may use. An entry that imports another entry's code fails the check below.

The layering sits underneath: five layers, L1 (execution and infrastructure) through L5 (product and interfaces), dependencies only pointing downward; the cross-cutting packages — the contracts, policy and approval, audit and observability — sit outside the layers and may use only each other and L1. Every package declares its layer in its `package.json`, under `pibot.layer`.

## What a contract package holds

- **Method and event maps**, composed in `src/index.ts` from small files under `src/api/`, and the derived types `Params`, `Result`, `Payload` keyed by method name. The derivation helpers come from `@pibot/protocol-base`.
- **`src/full.ts`** — the capability's maps composed with the kernel's (`KernelMethods`, `KernelEvents` from `@pibot/protocol-base`) into one typed surface for one side of the wire; the form a remote client imports.
- **An endpoint catalog** under `src/endpoints/`, and, where the two sides share UI strings, an `i18n` subpath.

A contract package depends on exactly `@pibot/protocol-base` and `zod`, and nothing else: every contract package declares the same two dependencies. `@pibot/protocol-base` itself depends only on `zod` and holds the kernel maps and the shared schema helpers.

## How another package uses a contract

- **Through the package entry.** The `exports` field of each `package.json` is the only door; a relative import that leaves its package fails the check below.
- **Its own implementation imports it** — `packages/browser` imports `@pibot/browser-contract` from its `/brain` and `/host` entries.
- **Another capability imports the contract, never the implementation**: `packages/plugins` depends on `@pibot/skills-contract`, `packages/workspaces` on `@pibot/office-contract`, `packages/orchestration` on `@pibot/teams-contract`, `packages/remote` on `@pibot/browser-contract`. Read in every capability manifest: no capability implementation lists another capability's implementation as a dependency.
- **The clients import the aggregate** `@pibot/protocol`, which re-exports every contract; L1 and L2 code may not import the aggregate — they use `@pibot/protocol-base` or the specific contract they need.

## How it is enforced

`node tools/dev/domain-boundaries.ts`, one check inside PiBot's `pnpm lint`, reads every `package.json` and every source file under `packages/`, `apps/` and `sdk/`, prints every violation it finds, and exits nonzero. A package that imports what it must not turns the check red; it does not reach a reviewer.

| It fails on | Example of what that catches |
|:--|:--|
| A package with a missing or invalid `pibot.layer` | A package outside the layers |
| A cross-cutting package depending on anything but another cross-cutting package or L1 | A contract package pulling in an implementation |
| A dependency pointing to a higher layer, unless every actual import sits in the per-entry allow-list (a capability's `/brain` entry may import `@pibot/brain`) — and an unused upward dependency fails too | A capability reaching the kernel from its `/ui` entry |
| A kernel package depending on any capability implementation or contract | The kernel growing a dependency on a capability |
| A relative import leaving its package | Reaching into another package's source instead of its entry |
| L1 or L2 code importing the aggregate `@pibot/protocol` | A capability importing the whole protocol instead of one contract |
| A capability importing `@pibot/brain` except through `@pibot/brain/kit`; an entry importing another entry's code; `electron` imported in a capability package | Process boundaries dissolving inside a capability |

`pnpm typecheck` typechecks every workspace package, and `pnpm verify`, required before merging, runs the checks, the build, and the test suites.

The check has one gap: two capability implementations at the same layer could declare a dependency on each other without failing it, because the layer rule only rejects upward edges. None does — the tree holds the rule through the layer declarations, the checks above, and the hard constraint stated in PiBot's own `AGENTS.md`.

## Where it is in PiBot

| Path | What it holds |
|:--|:--|
| `AGENTS.md` | The layer rule and the contract-package split, stated as hard constraints |
| `tools/dev/domain-boundaries.ts` | The check: layers, contracts, entries, and the aggregate |
| `packages/protocol-base/` | The kernel maps and derivation helpers every contract builds on |
| `packages/browser-contract/` | A contract package: `src/index.ts`, `src/full.ts`, `src/api/`, `src/endpoints/`, `src/i18n/` |
| `packages/browser/` | Its implementation package, with the `/brain`, `/host` and `/ui` entries |
| `packages/protocol/` | The aggregate that re-exports every contract for the clients |
| `packages/remote/src/brain/browser/phone-browser.ts` | One capability using another's contract |
| `packages/i18n/src/en.ts`, `packages/i18n/src/zh.ts` | UI strings reached through a contract's `i18n` subpath |

## How we know it holds

Read in PiBot's source on 2026-11-28: the rule in `AGENTS.md`, the check in `tools/dev/domain-boundaries.ts`, and the manifests of every contract package and every capability package.
