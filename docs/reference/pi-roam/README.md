# Pi Roam as Rill's application host

Read on 2026-12-29; the native plugin-source and managed-plugin upgrade paths were rechecked on 2026-12-30. This is source research and the integration record. The [architecture](../../architecture.md#target-architecture) and [roadmap](../../phase.md) own product decisions.

**Can we upgrade Roam like a global CLI?** Yes for the application distribution. [npm ships the command and the plugin API](public-interfaces.md). For the complete Rill product, one installation flag falls short: the release's native [machine and project discovery](storage-and-profile.md) touches fixed Pi paths before its switches apply. The [official site](https://pi.dev/roam) calls Roam an alpha. Keep the application replaceable, extend it from inside its supported plugin hosts and qualify each release before switching. The deployment therefore runs a staged copy with the reviewed version-independent [adaptation rules](../../../patches/pi-roam/adaptation/README.md), whose `PI_ROAM_DISCOVERY` policy limits roots before any filesystem access and leaves upstream behavior unchanged when absent. Remove the adaptation when a released upstream equivalent passes the same checks. The [project access policy](project-access.md) records what Rill loads and the traced boundary.

## The boundary

```mermaid
flowchart LR
  subgraph Rill
    L[Profile and release launcher]
    P[Identity and memory plugin]
    M[(Personal knowledge and evidence references)]
    P --> M
  end
  subgraph Upstream
    C[pi-roam CLI]
    H[Roam server and session workers]
    U[Web UI and clients]
    E[Coordinator and Automation]
    D[(Roam stores)]
    C --> H
    U <-->|Chord| H
    H <--> E
    H --> D
  end
  L -->|explicit directory and process environment| C
  P <-->|v1 server and worker contracts| H
  P -->|v1 web contributions| U
  H --> G[Machine and project discovery]
  L -->|PI_ROAM_DISCOVERY| G
  G -->|policy checked before access| R[Approved roots only]
```

The plugin runs inside Roam. The boxes separate maintenance responsibilities. Rill does not need a client implementation of Chord, a scheduler or a second conversation database.

| Decision | Start here |
| --- | --- |
| What may Rill call? | [Published surface and declaration audit](public-interfaces.md) |
| What changes on an upgrade? | [Release, cutover and recovery procedure](upgrade-and-maintenance.md) |
| What limits discovery and file access? | [Profile and data ownership](storage-and-profile.md) and [project access policy](project-access.md) |
| How does a turn run? | [Hosts, processes and message sequence](architecture.md) |
| What can the ecosystem supply? | [Plugins and Skills](plugins-and-skills.md) and [machines and desktop control](browser-and-computer-use.md) |
| How do Coordinator and Activity work, and what must Midi Rill change? | [Coordinator source study](../pi-roam-coordinator/README.md) |
| How is the integration split? | [Integration design and clarifications](rill-integration-design.md) |

## Roam extensions

Source ledger for all pages. Paths starting with `src/`, `plugins/` or `docs/` in Roam discussions are under `apps/roam/` in Pi. Other repositories use their own roots. Links identify inspected trees for reproduction. SHAs and versions record observations, never dependency requirements.

| Repository | Inspected commit |
| --- | --- |
| [Pi main](https://github.com/earendil-works/pi/tree/d5c6ac060b2949b62a0ff274da7e27fb10ed0cbb/apps/roam) | `d5c6ac060b2949b62a0ff274da7e27fb10ed0cbb` |
| [Pi release tag](https://github.com/earendil-works/pi/tree/v1.12.0/apps/roam) | `145f6b3a1f9239e82e587ad60a17290227ae1b55` |
| [Coordinator](https://github.com/badlogic/pi-roam-coordinator/tree/88d1c893d393c38d6edfe4a3d3b209a8fb2a1213) | `88d1c893d393c38d6edfe4a3d3b209a8fb2a1213` |
| [Automation](https://github.com/badlogic/pi-roam-automation/tree/c67028500948c8c5cafb14057df8142e53a0e43c) | `c67028500948c8c5cafb14057df8142e53a0e43c` |
| [Browser](https://github.com/badlogic/pi-roam-browser/tree/f040fe8bdffbe760af37e66709c480111f3964e2) | `f040fe8bdffbe760af37e66709c480111f3964e2` |
| [Computer Use](https://github.com/badlogic/pi-roam-computer-use/tree/4590adb244314255810e27fd9b47617aad8cdea6) | `4590adb244314255810e27fd9b47617aad8cdea6` |
| [Projects](https://github.com/benvinegar/pi-roam-projects/tree/c2d524ef68f2aff81c7c5ea6667378456095a739) | `c2d524ef68f2aff81c7c5ea6667378456095a739` |
| [Approvals](https://github.com/badlogic/pi-roam-approvals/tree/47f8021a68c45a46e781feae5b3eb418a4457069) | `47f8021a68c45a46e781feae5b3eb418a4457069` |
| [Gondolin](https://github.com/badlogic/pi-roam-gondolin/tree/3bc1e0f630141f14e9def3556a9c915593d2001e) | `3bc1e0f630141f14e9def3556a9c915593d2001e` |

Evidence consists of source paths, published metadata and static declaration checks. Recommendations are design judgments. Runtime behavior, client interoperability, migration outcomes and plugin coexistence remain untested. [Pi Telegram](https://github.com/badlogic/pi-telegram) remains a separate reference, outside this plugin audit. The [Coordinator source study](../pi-roam-coordinator/README.md) is the detailed follow-up to the Coordinator entry here and records the Midi Rill lifecycle work it needs.
