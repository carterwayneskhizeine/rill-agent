# Personal memory for Midi Rill

Research for [Phase 4, Step 1.2](../../phase.md#phase-4--personal-memory-and-learning), read on 2026-12-31, and the design behind the Midi Rill memory implementation. The study itself added no capability; the current store, worker and owner controls live in [packages/midi](../../../packages/midi/).

**Route C uses Roam's public plugin interfaces and Chord's SQLite adapter with a separate, owner-controlled collection of Markdown and structured records.** Start with direct lookup and bounded substring search. Give an eligible conversation an owner-selected set of core records and let the assistant open evidence when a question needs it. The same records answer “Which project did I work on at the harbor?” after a provider change and “What am I planning now?” after the owner edits a file.

- [Options and upstream evidence](options.md) compares native storage, existing memory systems and the selected combination.
- [Integration design](integration-design.md) traces authorization, retrieval, corrections, deletion, recovery and future CLI access.
- [Evaluation](evaluation.md) reports the isolated experiments, synthetic acceptance, a small owner-approved real-data acceptance and the checks still needed in a real conversation.
- [Letta comparison](letta-comparison.md) traces Memory Blocks, MemFS, reflection and history across the archived server and Letta Code.
- [Step 2c design](reflection-design.md) describes the layered record views and the stages of reflection and approval.

## Why this combination

Roam already supplies the conversation, plugin lifecycle, access checks, model hooks and tools. Chord can transact on a separate SQLite file through Roam's server API. Rill can use both without installing another agent, running another service or changing Pi. Roam's transcript search cannot supply an owner-edited current fact across workers. The closest packaged alternatives bring their own storage, capture policy or service. Rill would still need to reconcile edits, enforce source permissions and keep forgotten material out of future requests.

In the [13 synthetic queries](evaluation.md#retrieval-results), scoped substring lookup and a trigram index with a fallback for short queries each returned nine correct passages and correctly declined two questions. Both missed two paraphrases. The implemented literal search keeps those limits; live model trials show that supplying translated query terms can find Chinese records, but do not establish a general recall rate. Stale assistant replies, memory results and compaction summaries are withheld by the worker; earlier user messages and already-sent provider requests remain outside that guarantee.

## Approved scope

The [record types](integration-design.md#one-authority-per-record) determine which source owns each value. The Midi server and worker use the public Roam interfaces with the independent store in route C. Direct lookup and substring search come first. Indexes and embeddings depend on measured misses.

Sources and grants start empty. The owner selects read-only files or explicitly imports passages. Only approved private sessions and providers receive personal evidence. Only preferences the owner approves for recurring use enter the core. The [withdrawal rules](../../behavior.md#memory-and-preferences) distinguish live evidence from existing conversations. Synthetic acceptance precedes any use of real material; the first small owner-approved real-data acceptance is recorded in the [evaluation](evaluation.md#real-data-acceptance).

The [assistant behavior](../../behavior.md#memory-and-preferences), [architecture](../../architecture.md#memory-architecture) and [integration design](integration-design.md) describe the memory step. The [synthetic acceptance](evaluation.md#synthetic-acceptance), the small [real-data acceptance](evaluation.md#real-data-acceptance) and the [automatic learning acceptance](evaluation.md#automatic-learning-acceptance) passed; [local preference learning](evaluation.md#local-preference-acceptance) records the earlier deterministic subset. Proactive follow-ups and cross-client delivery remain open in later Phase 4 steps.

## Evidence and scope

The study compares the local [Pi main tree](https://github.com/earendil-works/pi/tree/main/apps/roam), the [npm distribution](https://www.npmjs.com/package/@earendil-works/pi-roam), the installed original and Midi's adapted program files. All reported Roam 1.12.0. The same version string covered different APIs. The [release checks](evaluation.md#release-checks) identify which calls were actually loaded. Package versions and sizes below describe observations on the reading date. They impose no installation constraints.

The [reference index](../README.md#long-term-memory) identifies the local source studies. The comparison also uses the local OpenClaw 2026.12.21 source snapshot, published npm tarballs, PyPI wheels and upstream documentation. The [Dot product notes](../openai/README.md#dot-a-personal-assistant-that-follows-up) inform the distinction between useful continuity and permission to disclose information. No assumptions about Dot's storage enter the design.

Only directory depth and file extensions were examined in the existing personal collection. Its Markdown files include a root file and files in topic folders. No titles, paths, contents or inferred personal facts are reproduced here. All retrieval examples are invented.
