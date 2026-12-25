# Contract packages in orca

> Historical source reading for [Orca](https://github.com/stablyai/orca), written for an earlier research project. The dates, source paths, and measurements below refer to the original reading, not a new check; Rill has not repeated them. The design described is the earlier project's, not a Rill requirement.

> How orca keeps the wire between the relay and its clients in one package: what such a package holds, how it is built, who depends on it, and how a consumer reaches it — a second example beside the contract-package layering of [pibot](../pibot/contract-packages.md). Read in the clone on 2026-11-28 at the latest head; paths are relative to the root of the `orca` repository. The design this serves is in the earlier project's architecture document, "Control plane" and "Decoupling".

## What the earlier project uses

**A contract package holds the wire and nothing that runs it.** `cloud/packages/relay-contract` is `@orca-cloud/relay-contract`: zod schemas and the types derived from them, the constants both sides must agree on (`RELAY_PROTOCOL_LIMITS`, `RELAY_CLOSE_CODE`, `RELAY_ADMISSION_BUDGETS`, the region list), a transcript builder and a splice state machine. It imports `zod` and nothing else at runtime. It has no server, no database access, and no dependency on the relay that consumes it.

**One module per subject, one export per module.** `cloud/packages/relay-contract/src/index.ts` re-exports every module. Each subject has its own file — `director-messages.ts`, `control-messages.ts`, `credential-messages.ts`, `protocol-limits.ts`, `close-codes.ts`, `admission-budgets.ts`, `relay-regions.ts`, `host-proof-transcript.ts`, `splice-state-machine.ts` — and the `exports` field of `package.json` gives each one a subpath (`@orca-cloud/relay-contract/director-messages`, `/protocol-limits`, and so on), plus `.` for the aggregate. A consumer imports the subject it needs, not the whole contract.

**It is built with `tsc`, to `dist`.** `package.json` points `main` and `types` at `dist/index.js` and `dist/index.d.ts`, and every `exports` entry maps `types` and `default` to the same `dist` files. `pnpm --filter @orca-cloud/relay-contract build` runs `tsc -p tsconfig.build.json`, which emits JavaScript and declarations into `dist` from `src` and excludes tests. `lint` and `typecheck` run `tsc --noEmit`; `test` runs Vitest, whose one file (`cloud/packages/relay-contract/src/contract.test.ts`) locks the exact bytes of the host-proof transcript so an encoding change cannot pass unnoticed. The Docker image builds the contract package before the relay, and the relay's `pretest` builds it too.

**Two packages depend on it, across the workspace.** `cloud/apps/relay` and `cloud/apps/relay-ingress` list `@orca-cloud/relay-contract` as `workspace:*`. The relay imports it at several subpaths from `cloud/apps/relay/src/app.ts` (`director-messages`, `idle-regional-rehome`, `region-correction`, `admission-budgets`, `relay-regions`, `protocol-limits`) and from the server, the assignment store, the credential store and others. Both dependents reach the contract by package name. A third app, `cloud/apps/relay-edge`, imports the contract's source by relative path from its own `src/` (for example `cloud/apps/relay-edge/src/host-relay-base.ts`) and does not list the package in its manifest; its Vitest configuration aliases the package name to the same source, so its tests resolve the same modules.

**The sibling packages are the same shape.** `cloud/packages/push-contract` holds the push gateway's schemas with `zod` alone, and `cloud/packages/connector-contract` holds the connector's, depending on `push-contract` and `zod`. Each is private and built the same way. The workspace treats a contract package as a first-class package, not as a folder inside its consumer.

**What fits the earlier project, and what does not.** What fits is the arrangement: a `<capability>-contract` package that holds only schemas and constants, one runtime dependency, a `tsc` build to `dist` with declarations, a subpath per subject, consumers on `workspace:*`, and a test that pins the bytes of anything encoded. What does not fit is the contract's content: director and cell messages, admission budgets, the host-proof transcript and the splice state machine are the relay's transport, which belongs to Phase 2 of the earlier project; its control plane and gateway define their own protocol.

## Where it is in orca

| Path | What it holds |
|:--|:--|
| `cloud/README.md` | The contract package's place among the cloud packages |
| `cloud/packages/relay-contract/package.json` | The name, the `main`/`types`/`exports` map, the one runtime dependency, and the scripts |
| `cloud/packages/relay-contract/tsconfig.build.json` | The build: declarations and JavaScript to `dist`, tests excluded |
| `cloud/packages/relay-contract/src/index.ts` | The aggregate re-export of every module |
| `cloud/packages/relay-contract/src/director-messages.ts` | The director's request and answer schemas |
| `cloud/packages/relay-contract/src/protocol-limits.ts` | The limits both sides must agree on |
| `cloud/packages/relay-contract/src/close-codes.ts` | The close codes both sides must agree on |
| `cloud/packages/relay-contract/src/host-proof-transcript.ts` | The transcript builder the host proof signs |
| `cloud/packages/relay-contract/src/contract.test.ts` | The test that pins the transcript's bytes |
| `cloud/packages/push-contract/` | A second contract package of the same shape |
| `cloud/packages/connector-contract/` | A third, which depends on another contract package |
| `cloud/apps/relay/src/app.ts` | A consumer importing several subpaths |
| `cloud/apps/relay-ingress/src/proxy.ts` | A second consumer outside the relay |
| `cloud/apps/relay-edge/src/host-relay-base.ts` | An app that imports the contract's source by relative path |
| `cloud/apps/relay-edge/vitest.config.ts` | The alias that resolves the contract's package name to its source |

## How we know it holds

Read in orca's source on 2026-11-28: the contract's `package.json`, `tsconfig.build.json`, `cloud/packages/relay-contract/src/index.ts`, its modules and its test; the two sibling contract packages; the manifests of the relay and relay-ingress; and the imports in their source. The contract's build and its test were not run here, because the clone carries no installed dependencies.
