# Personal memory for Midi Rill

Research for [Phase 4, Step 1.2](../../phase.md#phase-4--personal-memory-and-learning), read on 2026-12-31, and the design behind the Midi Rill memory implementation. The study itself added no capability; the current store, worker and owner controls live in [packages/midi](../../../packages/midi/).

**Route C uses Roam's public plugin interfaces with a separate, owner-controlled personal memory of MemFS v2 Markdown files, a local Git repository and a SQLite index.** The owner's private conversations share one personal memory and learn automatically; a dedicated Memory page shows real files, links, Git history and a graph. Direct lookup and bounded substring search come first, with the three root files compiled into each private request and external folders read on demand. The same files answer questions after a model change and after the owner edits a file.

- [Options and upstream evidence](options.md) compares native storage, existing memory systems and the selected combination.
- [Integration design](integration-design.md) traces the server, worker, Durable task, validation, recovery and backup boundaries.
- [Personal memory design](reflection-design.md) describes the current MemFS v2 files, prompt budget, Git history, automatic summary sequence, Graph and forgetting boundary.
- [Evaluation](evaluation.md) reports the isolated experiments, synthetic and real-data checks, acceptance records and remaining limits.
- [Letta comparison](letta-comparison.md) traces Memory Blocks, MemFS, reflection and history across the archived server and Letta Code.

## Why this combination

Roam already supplies the conversation, plugin lifecycle, access checks, model hooks and tools. Chord can transact on a separate SQLite file through Roam's server API. Rill can use both without installing another agent, running another service or changing Pi. Roam's transcript search cannot supply an owner-edited current fact across workers. The closest packaged alternatives bring their own storage, capture policy or service. Rill would still need to reconcile edits, enforce source permissions and keep forgotten material out of future requests.

In the [13 synthetic queries](evaluation.md#retrieval-results), scoped substring lookup and a trigram index with a fallback for short queries each returned nine correct passages and correctly declined two questions. Both missed two paraphrases. The implemented literal search keeps those limits; live model trials show that supplying translated query terms can find Chinese records, but do not establish a general recall rate. Stale assistant replies, memory results and compaction summaries are withheld by the worker; earlier user messages and already-sent provider requests remain outside that guarantee.

## Approved scope

The owner has one personal memory for all existing and future private Owner conversations. Automatic learning and reading are on by default, use the current chat model and need no per-conversation grant, per-item approval, reviewer setting or core pin. Shared, guest, other-account and unauthorized sessions never receive private memory. The owner can pause automatic learning globally, edit or delete files, restore an earlier change when it does not bring back forgotten content, export a backup and delete all memory.

The [file layout and data authority](reflection-design.md#from-conversation-to-current-memory) keep current content in readable MemFS v2 Markdown under `~/.rill/memory/<owner hash>/`, outside the Roam profile and the terminal runtime. That owner directory is a local Git repository using the owner's global Git identity; an optional private remote receives background pushes, and SQLite holds the rebuildable metadata, provenance, tombstones, path aliases and background cursors. Personal source material, credentials and real conversations never enter the public Rill repository. The owner's separate `/root/Code/rill-memory` folder is not imported, moved or used as the remote. Tests and isolated acceptance use a temporary HOME and local bare remote and never push synthetic data to the real private remote. The [withdrawal rules](../../behavior.md#memory-and-preferences) distinguish forgetting active files and indexes from Git history, old chats, exported backups and requests already sent to a provider. Synthetic acceptance precedes any use of real material; the [evaluation](evaluation.md) records each trial.

The [assistant behavior](../../behavior.md#memory-and-preferences), [architecture](../../architecture.md#memory-architecture) and [integration design](integration-design.md) describe the memory system. The [personal memory experience acceptance](evaluation.md#personal-memory-experience-acceptance) records the Step 2d isolated UI and model checks; the [Step 2f acceptance](evaluation.md#memfs-v2-memory-experience-acceptance) records the MemFS v2, Git and rebuilt Memory page checks; the [Memory workspace UI parity acceptance](evaluation.md#memory-workspace-ui-parity) records the Step 2h dual-pane workspace checks. Proactive follow-ups and cross-client delivery remain open in later Phase 4 steps.

## Evidence and scope

The study compares the local [Pi main tree](https://github.com/earendil-works/pi/tree/main/apps/roam), the [npm distribution](https://www.npmjs.com/package/@earendil-works/pi-roam), the installed original and Midi's adapted program files. All reported Roam 1.12.0. The same version string covered different APIs. The [release checks](evaluation.md#release-checks) identify which calls were actually loaded. Package versions and sizes below describe observations on the reading date. They impose no installation constraints.

The [reference index](../README.md#long-term-memory) identifies the local source studies. The comparison also uses the local OpenClaw 2026.12.21 source snapshot, published npm tarballs, PyPI wheels and upstream documentation. The [Dot product notes](../openai/README.md#dot-a-personal-assistant-that-follows-up) inform the distinction between useful continuity and permission to disclose information. No assumptions about Dot's storage enter the design.

Only directory depth and file extensions were examined in the existing personal collection. Its Markdown files include a root file and files in topic folders. No titles, paths, contents or inferred personal facts are reproduced here. All retrieval examples are invented.
