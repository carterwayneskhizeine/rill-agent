# Integration design

[Boundary diagram](README.md#the-boundary) · [API inventory](public-interfaces.md) · [Release procedure](upgrade-and-maintenance.md)

## Smallest useful ownership split

Keep one independently installed Roam application as Midi Rill alongside Rill CLI. The [architecture](../../architecture.md#target-architecture) owns the product naming and cross-interface boundary. Let the owner choose a designated session. The plugin stores a reference to it and resolves the current main conversation on use. A handoff may change that key. If the session is missing, archived, inaccessible or administratively disabled, explain the problem and request a new selection. Never create a replacement silently.

| Rill code | Responsibility and dependency direction |
| --- | --- |
| Roam management command | Resolve the owner's root once, select a trusted executable and isolated child environment, pass `--dir`, verify paths and forward supported lifecycle commands. It does not replace the interactive Rill terminal. [Profile rules](storage-and-profile.md) |
| One plugin's `plugin.ts`, `contract.ts` and `server.ts` | Register the [primary session preference](../../architecture.md#midi-rill-identity-and-sessions). Keep future memory operations under owner authorization. Add authenticated channel ingress here only when needed. |
| Same plugin's `worker.ts` | Wrap the [identity section](../ultimate/README.md#identity) through the worker harness. Use tool and generation hooks for explicit evidence. Keep external actions under the host's permissions. |
| Same plugin’s `web.tsx` | Add a primary-session chooser, evidence links, corrections and the outcomes missing from existing views. Use session and coding UI extension points. No separate frontend framework. |
| Personal knowledge functions | Implement the [memory design](../../architecture.md#memory-architecture) with its own provenance, correction and retention rules. Accept domain values and opaque references. Keep Roam imports in the facets. |

These are responsibilities, not five packages. Start without a general adapter class, local HTTP proxy or duplicate session model. The plugin depends on exported contracts. The launcher depends on the CLI. Roam has no dependency on Rill application internals.

## End-to-end ownership

| Outcome | Reuse | Rill adds |
| --- | --- | --- |
| Conversations, provider selection and tools | [Roam and Pi](architecture.md), including MCP, native subagents and prompt discovery once isolated | Identity, preferences, trust decisions and current goals |
| Longer assignments | Separate session controls and supported reports; add a task-specific Rill plugin where needed | Decide when to delegate, associate the assignment with evidence and verify delivery |
| Follow-up | Automation wakes a session | Consent, relevance, quiet hours, changed conditions and when to stop asking |
| Personal learning | Host records and authorized hooks | Distinguish a tentative inference from an explicit preference. Record source, scope and confidence. Supersede errors, allow correction or deletion and test later retrieval. |
| Existing projects and coding agents | Existing MCP services, optional Projects and supported external agent interfaces | Narrow scope, independent credentials, external session ID and verified result. No implicit access to another agent's profile. |
| Browser, computer and files | [Browser, Computer Use, Pi Env and Files](browser-and-computer-use.md) | Require explicit target and permission, confirm result on that machine and restrict recipient access |
| Channels and branding | Roam web, session parts, app surfaces, server routes | Rill wording, personal views and a future authenticated Telegram adapter. Native package names and full shell branding require separate decisions. |

Roam owns its transcripts, settings, worker state, schedules and reports. The terminal continues to own its corresponding runtime records. Keep references to their IDs with only the evidence essential for durable knowledge. A plugin-owned record can hold a channel's message ID, mapped request ID and receipt. It must not become a second queue of conversation turns. Never expose owner-only memory in a shared workspace, delegated agent prompt or project note by inheritance. Recheck access on retrieval and invalidate derived content after deletion.

For example, a channel plugin verifies the sender and destination, derives a stable request ID from the channel event and invokes `SessionControl.send` as the server. The plugin verifies the matching committed response before delivery. A busy flag or newest answer alone cannot identify a reply when two clients send together. If correlation is ambiguous, hold delivery and show the ambiguity. The bounded `answer` window needs an explicit concurrency test before enabling a channel.

## Order of work

1. **First coding change, subject to owner approval.** Add the narrow launch command and fixture tests for the [profile gate](storage-and-profile.md#minimum-change-and-acceptance). Use a fake executable that records arguments and child environment. Check absolute paths and sibling key custody, reject default Pi selection and unsafe roots, and preserve a synthetic old `runtime.sqlite` byte for byte. Confirm the launcher refuses a candidate lacking the required discovery controls. Keep the maintained terminal unchanged in this Roam step.
2. **First actual product acceptance.** Use an isolated Linux installation with file discovery disabled only where the effective plugin set permits it. Trace forbidden paths before accepting the installation. Enable the minimal identity facet, one owner, one selected session, one configured provider and the native web transcript. Reopen after restart and verify the same conversation. A restricted start does not complete full Skills and MCP acceptance.
3. **Approved discovery.** The launcher runs a verified staged copy with the reviewed [1.12.0 patch](../../../patches/pi-roam/adaptation/README.md), which reads `PI_ROAM_DISCOVERY` before discovery and picks approved roots. Verify native instructions, Skills and MCP with allowed and forbidden fixtures using the [project access policy](project-access.md). Remove the patch as soon as a released upstream equivalent passes.
4. **Qualify independent work.** Evaluate supported session and Automation APIs, cancel one of two assignments, restart with a pending result and verify the surviving artifact. Miss a scheduled slot during downtime and verify a single submission plus an independently confirmed outcome. Use the [check and stage procedure](upgrade-and-maintenance.md#check-and-stage) before retaining real work.
5. **Add learning and access incrementally.** Start with explicit corrections, evidence and retrieval boundaries before automatic learning. Add preference-based follow-up conditions, project integrations, one machine at a time and finally external channels. Recheck permissions and upgrade recovery for each.

## Suggested clarifications for the owner

The existing [architecture](../../architecture.md) and [roadmap](../../phase.md) state targets. No change to their adopted goals is proposed here.

- In the architecture, distinguish a maintained npm application and hosted plugin API from an external chat SDK. Specify the current limits of discovery isolation and desktop branding. See the [interface matrix](public-interfaces.md#call-matrix).
- In adoption step 1, acceptance covers project probes, vault recovery and subprocesses; a selected data directory alone cannot prove independence.
- In the coordination and Activity steps, separate native subagent conversations, independent sessions and Durable tasks. Treat the Activity view as a product outcome assembled from supported records.
- In the access steps, distinguish Linux browser control, supported remote native desktops, browser file actions and Roam file delivery. Keep a Telegram bridge as Rill work; memory learning is covered in the [memory design](../../architecture.md#memory-architecture).

The temporary source change is distributed as the reviewed staged patch described above. Remaining owner choices concern use of external Radius services, optional native package branding and the scope of future data import.
