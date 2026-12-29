# Pi Roam

[Pi Roam](https://pi.dev/roam) is the selected host for Rill's product. The [architecture](../../architecture.md#target-architecture) owns the design and the [roadmap](../../phase.md) owns the implementation sequence. This reading records upstream public documentation and repositories checked on 2026-12-29; it does not claim that the extensions have been installed or tested in Rill.

Roam combines a resident server, saved sessions, Pi Durable, Chord, a web application and plugin interfaces. It supports self-hosting on the owner's infrastructure. See the [Pi source](https://github.com/earendil-works/pi) and [Roam downloads](https://pi.dev/download) for supported client and host platforms. Roam is alpha software; check the actual published API and plugin compatibility when implementing. Its native client availability varies by platform; the mobile web/PWA is sufficient for initial use.

## Roam extensions

| Project | What to reuse | Limits to keep in mind |
|---|---|---|
| [Coordinator](https://github.com/badlogic/pi-roam-coordinator) | Primary session, independently steered worker sessions, progress, cancellation and result reports | A completed turn is not proof of a completed assignment. The plugin documents limitations on reconstructing work while it is offline; it is not a worktree or PR automation engine. |
| [Automation](https://github.com/badlogic/pi-roam-automation) | Persistent one-time and recurring schedules; pause and cancellation | A submission receipt does not establish task completion or notification delivery. Condition checks, reporting rules and event triggers may need Rill-specific work. |
| [Browser](https://github.com/badlogic/pi-roam-browser) | Playwright/Chromium sessions, browser UI and agent/user interaction | Check profile persistence, host support and file transfer restrictions. Human interaction is useful but does not require Rill to build its own browser. |
| [Computer Use](https://github.com/badlogic/pi-roam-computer-use) | Native desktop operation on supported machines | The documented native drivers target macOS and Windows; do not assume Linux GUI support. Desktop access is broad and requires appropriate host permissions. |
| [Roam Projects](https://github.com/benvinegar/pi-roam-projects) | Optional worktree, project and PR workflow | Coding workflow reference, not a requirement for personal conversation. |
| [Roam Approvals](https://github.com/badlogic/pi-roam-approvals) | Existing allow, ask and deny rules at the tool boundary | Tool policy is not an operating-system sandbox. |
| [Roam Gondolin](https://github.com/badlogic/pi-roam-gondolin) | Optional isolated execution environment | Requires suitable host capabilities; not required for the initial deployment. |
| [Pi Telegram](https://github.com/badlogic/pi-telegram) | Messaging interaction and delivery patterns | Pi CLI extension, not a drop-in Roam plugin. Use a supported Roam adapter for the same primary conversation. |

Use [Pi Env](https://github.com/earendil-works/pi/tree/main/packages/env) for compatible remote execution and [Pi MCP](https://github.com/earendil-works/pi/tree/main/packages/mcp) for protocol integration through the host's supported surfaces. The public Roam plugin interfaces cover server, worker and web extensions; inspect their actual exports rather than relying on private source imports.

The upstream mechanisms reduce the code Rill needs to maintain. Rill's own work is personal knowledge, automatic learning, assistant behavior and the gaps required to deliver its product experience. No separate prototype is required before beginning the adopted implementation; verify the actual deployment against the roadmap.
