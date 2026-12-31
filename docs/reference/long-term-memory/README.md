# Personal memory for Midi Rill

Research for [Phase 4, Step 1.2](../../phase.md#phase-4--personal-memory-and-learning), read on 2026-12-31. The owner has yet to choose the design. This study adds no memory capability to either client.

**Recommendation. Use Roam's public plugin interfaces and Chord's SQLite adapter with a separate, owner-controlled collection of Markdown and structured records.** Start with direct lookup and bounded substring search. Give an eligible conversation a small set of approved preferences and let the assistant open evidence when a question needs it. The same records should answer “Which project did I work on at the harbor?” after a provider change and “What am I planning now?” after the owner edits a file.

- [Options and upstream evidence](options.md) compares native storage, existing memory systems and the proposed combination.
- [Integration design](integration-design.md) traces authorization, retrieval, corrections, deletion, recovery and future CLI access.
- [Evaluation](evaluation.md) reports the isolated experiment and the checks still needed in a real conversation.

## Why this combination

Roam already supplies the conversation, plugin lifecycle, access checks, model hooks and tools. Chord can transact on a separate SQLite file through Roam's server API. Rill can use both without installing another agent, running another service or changing Pi. Roam's transcript search cannot supply an owner-edited current fact across workers. The closest packaged alternatives bring their own storage, capture policy or service. Rill would still need to reconcile edits, enforce source permissions and keep forgotten material out of future requests.

In the [13 synthetic queries](evaluation.md#retrieval-results), scoped substring lookup and a trigram index with a fallback for short queries each returned nine correct passages and correctly declined two questions. Both missed two paraphrases. The first implementation should measure those misses on realistic questions before adding an index or model. The largest unresolved risk is stale information in an old conversation, including ordinary assistant prose. A correct search result alone cannot settle that risk.

## Decisions for the owner

1. **Authority.** Approve or amend the [division of records](integration-design.md#one-authority-per-record) between linked originals, editable saved notes and SQLite. Decide which sources may be linked or copied. The safe initial grant is empty.
2. **Technology.** Approve or amend route C using the public parts of A, with no new SDK or service. Defer FTS5 and embeddings pending measurements.
3. **Disclosure.** Decide which preferences, if any, may accompany every eligible request and which conversations and providers may receive personal passages. Require a clean context when a resumed conversation cannot exclude removed material.

The [assistant behavior](../../behavior.md#memory-and-preferences) and [architecture](../../architecture.md#memory-architecture) describe the target. Implementing it and accepting it in Midi Rill are separate work. Automatic learning, scheduled review, proactive work and cross-client delivery remain later steps.

## Evidence and scope

The study compares the local [Pi main tree](https://github.com/earendil-works/pi/tree/main/apps/roam), the [npm distribution](https://www.npmjs.com/package/@earendil-works/pi-roam), the installed original and Midi's adapted program files. All reported Roam 1.12.0. The same version string covered different APIs. The [release checks](evaluation.md#release-checks) identify which calls were actually loaded. Package versions and sizes below describe observations on the reading date. They impose no installation constraints.

The [reference index](../README.md#long-term-memory) identifies the local source studies. The comparison also uses the local OpenClaw 2026.12.21 source snapshot, published npm tarballs, PyPI wheels and upstream documentation. The [Dot product notes](../openai/README.md#dot-a-personal-assistant-that-follows-up) inform the distinction between useful continuity and permission to disclose information. No assumptions about Dot's storage enter the design.

Only directory depth and file extensions were examined in the existing personal collection. Its Markdown files include a root file and files in topic folders. No titles, paths, contents or inferred personal facts are reproduced here. All retrieval examples are invented.
