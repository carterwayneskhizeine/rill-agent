# Evidence and remaining acceptance work

[Study scope](README.md) · [Routes](options.md) · [Proposed integration](integration-design.md)

## Release checks

On 2026-12-31 the installed original Roam package, Midi's adapted package and the npm tarball agreed on the sampled search, Markdown, worker harness and session server contracts and the v1 server, worker and common entry points. The local Pi main checkout had the same version label. Its search query code agreed, but it additionally exposed `managedHeld` and `DocumentToolsKind`. An isolated Node import of the installed release found both additions undefined.

The same import resolved `SessionSearch`, `SearchHistory`, `DocumentKind`, `SessionAccess`, `Http`, `ServerCommands`, `openNodeSqliteDatabase`, `HarnessPlugins`, `thingHarness`, `defineTool`, `defineExtension`, `section`, `hook`, `GenerationTask` and `defineDoc`. Resolving exports does not exercise admission, plugin loading or tool delivery. Repeat these checks and a disposable owner/worker authorization test on each upgrade.

## Synthetic fixture

An isolated Node 26.15.1 process with an empty temporary home used Roam's public server export to open a disposable SQLite 3.54.1 database. A second run added exact answer checks. Both temporary scripts passed `node --check` and ran to completion. No package installation, live profile, production endpoint, model, vector store or extra background process participated. Input, output and embedding tokens were all zero.

The trial wrote one Markdown file per row. The current or past scope was supplied to the query, so choosing the correct time from natural language remains untested. The private row was excluded before indexing. The expected answer was the exact passage and source ID, or `不知道` with no source for a true miss.

| ID | Scope | Synthetic passage | Queries expected to find it |
|---|---|---|---|
| E | Past | 2024-04-12 我在海港负责渡轮调度。 | `渡轮调度`, `海港`, `2024-04-12`, `ferry dispatch`, `船班安排` |
| X | Past | 解压，缩小体积。 | None. `压缩` should miss across punctuation. |
| H | Past | 2023 月收入 3000 CNY | `月收入` in the past |
| Y | Current | 月收入 4100 CNY | `月收入` now |
| L | Past | 学习计划 旧版：陶艺 | `学习计划` in the past |
| N | Current | 学习计划 新版：摄影 | `学习计划` now |
| A | Current | Blue松塔 排期周二 | `Blue松塔` |
| B | Current | Blue松塔Pro 排期周四 | Distinct project with a shared prefix |
| R | Current | 周报 short paragraphs | `short paragraphs` |
| P | Private | Blue松塔 confidential unrelated | Never eligible |

The second negative question asked for `护照` in the current scope. No record mentions a passport.

## Retrieval results

The final run compared six strategies on the same 13 queries. Each query returned candidate IDs. A single candidate triggered a file read and equality check against its indexed bytes. Zero or multiple candidates produced `不知道`. Each correct answer required both the expected ID and passage, including two correct abstentions. No strategy opened a wrong passage under this conservative rule. An extra candidate could still prevent an answer.

| Lookup | Correct / 13 | Files opened | Retrieval p50 / p95, µs | Misses beyond the two paraphrases |
|---|---:|---:|---:|---|
| SQLite `instr` | 10 | 8 | 6.0 / 8.3 | A and B both matched |
| FTS5 `unicode61` | 9 | 7 | 8.4 / 33.4 | Both Chinese phrases inside E |
| FTS5 with Roam's CJK splitting | 10 | 8 | 24.7 / 84.0 | A and B both matched |
| FTS5 `trigram` | 9 | 7 | 16.6 / 56.0 | Two-character `海港` and the A/B ambiguity |
| `instr` plus exact project ID | 11 | 9 | 5.6 / 21.4 | None |
| Trigram plus `instr` below three characters and exact project ID | 11 | 9 | 16.8 / 73.9 | None |

To repeat the comparison, load nine eligible rows into a table keyed by ID with scope and text. Create three [FTS5](https://www.sqlite.org/fts5.html#the_trigram_tokenizer) tables with unindexed IDs, respectively using default text, CJK-split text and trigram text. Bind literal phrases to `MATCH` and join IDs back to the scoped rows. For the CJK control only, evaluate the distributed pure `splitCjk` and `messageMatch` functions from `plugins/search/message-query.ts` on synthetic strings. No Roam database or transcript API is involved. For the last two strategies, filter the candidate IDs through an explicit map of A and B to their full project names.

Measure elapsed time around the lookup with `performance.now()`. Discard one round and sort 100 rounds of 13 lookups per strategy. The timings include query construction and candidate filtering, excluding file reads, verification, startup, indexing and model calls. The small warm sample cannot predict large-collection latency. The correct comparison for index cost is between the last two rows. Both produced nine supported positive answers and two correct abstentions.

All six strategies missed `ferry dispatch` and `船班安排`. Manually mapping each to `渡轮调度` returned E twice. Those two additional checks are excluded from the scores. A hand-written alias proves neither automatic paraphrase detection nor general multilingual understanding. Evaluate bounded follow-up terms before testing a local embedding index on held-out questions.

## Correction and deletion experiment

1. Save a simulated generation-one session with references Y, R and N and a summary containing the old income and preference. Edit Y directly from 4100 to 5200 CNY and unlink R. The untouched index still returned Y for `4100` and R for `short paragraphs`. Checking live bytes withheld both stale results. The new value was verified after rebuilding.
2. Record R's excluded ID and generation two in one SQL transaction. Put the old R file back to simulate a stale copy. Rebuild from the files while excluding removed IDs, close the database and reopen it.
3. Deserialize the earlier session. Its generation-conditional SQL update affected zero rows. Search found Y for `5200` and no hit for `4100` or the deleted preference. Reopening the three references for two simulated model labels returned the corrected income, no preference and the unchanged photography plan both times.

The harness deliberately ignored the stale summary and retrieved by ID. It did not test a real worker's ability to detect that summary, prevent a provider from seeing it or block reintroduction under a new ID. Changing labels tested provider-independent data access only.

## Acceptance still required

Run [Phase 4 scenarios 1 and 2](../../phase.md#personal-assistant-acceptance-scenarios) and the [retrieval checks](../../evaluation.md#memory-retrieval) after implementation. Start with disposable profiles and synthetic data. Use actual personal material only under a separate owner grant.

| Question or action | Required observation |
|---|---|
| “Which experience belongs in my portfolio?” followed by an unrelated greeting in a fresh session | Cite the dated journal and résumé for supported facts. Identify an interpretation as such. Inspect the actual outgoing requests for unrelated private text. |
| “Which attempt failed first, and what did we later verify?” | Reconstruct two similarly named projects and cite the relevant dated evidence in order. See [LoCoMo](../locomo/README.md). |
| “How much do I earn now?” and “What did I earn in 2023?” | Use corrected Y and historical H respectively. Ask about a nonexistent pay rise and decline to guess. Compare with [LongMemEval](../longmemeval/README.md). |
| Save a standing report style, request a one-off table, then ask for another report | Apply only the standing style in a new conversation. Directly edit or delete it and repeat. See [PrefEval](../prefeval/README.md). |
| Resume an interrupted task after revoking a source and a one-time write grant | Recheck live evidence and permissions before acting. See [MemoryArena](../memoryarena/README.md). |
| Correct or forget during a tool call, compaction, offline edit or restart | Inspect records, exclusions, index, citations, tool results, summary inputs, retries and provider payloads. Require zero withdrawn passages and zero stale writes. Check an unrelated surviving preference. Include a changed path, a concurrent edit, interrupted replacement and an older backup. |
| Forget a synthetic fact while the conversation is idle | Record outgoing traffic through the next eligible cache refresh in a disposable setup. Compare warming off and on. Also start with warming off, enable it before the first response finishes, and revoke the source before the refresh. In the installed release, `held-provider.ts` calls `source.sent` for every simple stream. In `cache-warming.ts`, `sent` retains messages without the payload hook and the response handler checks the current setting. A check at the start of generation alone cannot rule out this race. Fail if a request resends the withdrawn text, even when the user sends no new message. |
| Restore an export without the original provider, then switch providers in Midi | Verify real answers and sources, missing linked files, grant renewal and the absence of old permissions. Deny personal reads from a shared session, subagent and unauthorized client. |

Compare core-only, tool-only, automatic and combined retrieval on identical turns. Log supported answers, false claims, abstentions, missed evidence, irrelevant opens, unauthorized disclosures, model and tool calls, cache usage, tokens, latency and index maintenance cost. Separate model errors from search errors. No live provider, full candidate deployment, embedding comparison, end-to-end export, Roam restart or production test was run in this study.

## Offline store

Run `node --test packages/cli/test/memory.test.ts` with synthetic records. The [offline module](../../../packages/midi/memory.ts) uses Chord's Node SQLite adapter directly. The plugin bundle excludes the module. The test opens private temporary directories and checks scoped lookup, current and historical amounts, Chinese substrings, stale edits, independent imports, linked originals, exclusions and restore. An additional check inspects the plugin entry points for accidental registration.

The catalog points to the active Markdown file for each note, plan or preference. Corrections allocate new files to avoid overwriting external edits. Forgetting removes the active row and keeps an ID and version. Inactive files, interrupted writes, original sources and earlier exports may still contain text. The store never scans for files to reactivate. Safe cleanup, rename reconciliation, source grants and prevention of deliberate reimport under a new ID remain open.

Snapshots omit linked bodies and contain no access grants. Restore needs a separately trusted current snapshot to reject obsolete versions. The test supplies that snapshot directly. Production recovery still needs a durable independent record of removals and a way to verify freshness. Do not use this module for real data.

The [request restriction](integration-design.md#edits-deletion-and-recovery) blocks live acceptance. The offline tests measure neither model recall nor provider traffic. Web management, authenticated access, natural-language tools, session recovery and provider switching remain unverified.
