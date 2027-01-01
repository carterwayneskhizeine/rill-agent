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

## Acceptance checks

Run [Phase 4 scenarios 1 and 2](../../phase.md#personal-assistant-acceptance-scenarios) and the [retrieval checks](../../evaluation.md#memory-retrieval) after implementation. Start with disposable profiles and synthetic data. Use actual personal material only under a separate owner grant.

| Question or action | Required observation |
|---|---|
| “Which experience belongs in my portfolio?” followed by an unrelated greeting in a fresh session | Cite the dated journal and résumé for supported facts. Identify an interpretation as such. Inspect the actual outgoing requests for unrelated private text. |
| “Which attempt failed first, and what did we later verify?” | Reconstruct two similarly named projects and cite the relevant dated evidence in order. See [LoCoMo](../locomo/README.md). |
| “How much do I earn now?” and “What did I earn in 2023?” | Use corrected Y and historical H respectively. Ask about a nonexistent pay rise and decline to guess. Compare with [LongMemEval](../longmemeval/README.md). |
| Save a standing report style, request a one-off table, then ask for another report | Apply only the standing style in a new conversation. Directly edit or delete it and repeat. See [PrefEval](../prefeval/README.md). |
| Resume an interrupted task after revoking a source and a one-time write grant | Recheck live evidence and permissions before acting. See [MemoryArena](../memoryarena/README.md). |
| Correct or forget during a tool call, compaction, offline edit or restart | Check that the next lookup uses corrected evidence or returns no withdrawn record. Inspect older chat messages separately and warn when a clean conversation is needed. |
| Forget a synthetic fact while the conversation is idle | Observe the provider stream independently of generation hooks. No background replay may follow withdrawal, even with provider warming enabled. Confirm that ordinary requests still read the cache. |
| Restore an export without the original provider, then switch providers in Midi | Verify real answers and sources, missing linked files, grant renewal and the absence of old permissions. Deny personal reads from a shared session, subagent and unauthorized client. |

Compare core-only, tool-only, automatic and combined retrieval on identical turns. Log supported answers, false claims, abstentions, missed evidence, irrelevant opens, unauthorized disclosures, model and tool calls, cache usage, tokens, latency and index maintenance cost. Separate model errors from search errors. The original 2026-12-31 study ran no live provider, full candidate deployment, embedding comparison, end-to-end export, Roam restart or production test; the synthetic acceptance below adds a Midi Rill run with two providers and temporary synthetic data.

## Synthetic acceptance

On 2026-12-31 the Midi Rill memory step ran on a disposable HOME at `/tmp/rill-memory-live/home` with a separate Roam profile, synthetic records under `/tmp/rill-memory-live/files` and port 43827 using the patched Roam 1.12.0. Real `/root/Code/rill-memory` content and the production profile were not read, imported or sent to a model. Provider keys were entered into the temporary profile through the Web UI and never printed. OpenCode Go DeepSeek V4.1 Flash and direct DeepSeek V4 Pro served separate sessions.

The eight synthetic records covered an unrelated private record (`UNRELATED-SENSITIVE-TOKEN-9981`), two preferences, two similar project names, two dated deployment attempts, a résumé passage with an explicit causal caveat, and a dated journal entry. The synthetic acceptance and the deterministic checks ran as follows:

| Check | Observed result |
|---|---|
| Scenario 1: portfolio and fresh conversation | Before approval, catalog and search were denied, the model explained approval and made no fallback tool calls. After granting `Personal`, the answer cited the résumé and journal IDs, sources and dates, kept the causal caveat and did not reveal the private record. A greeting in another session took one request and no memory lookup. |
| Similar projects and dated episodes | Direct DeepSeek V4 Pro reconstructed 2025-02-10 timeout failure then 2025-02-14 health check, redeploy and verification, and distinguished Blue松塔 (Tuesday, member A) from Blue松塔Pro (Thursday, member B), with IDs, sources and dates. |
| Scenario 2: preferences, one-time request, direct edits | After denial and approval, the Preferences session cited both preference records. A one-time three-line format request and a request not to save permissions produced no saved record. Editing `report-preference.md` directly to version 2 and deleting `project-pref.md` made the old session cite the corrected preference and report the project preference source missing. |
| Outgoing requests after correction | Across 45 captured requests (two provider metadata calls and 43 model requests), the private token appeared zero times. Old preference values appeared only in three requests before the direct edit; the 19 requests after it contained none. Stale assistant answers and states were replaced by withheld text, including after compaction in the scripted test. |
| Provider change, revocation and reload | Changing the same session from direct DeepSeek to OpenCode Go required a new grant and refused lookup before approval, then cited the corrected preference after approval. Revoking access produced denial without ordinary-tool fallback. Reloading the plugin cleared grants and required fresh approval. |
| English paraphrase and missing evidence | In the new provider session, “What did I do at the harbor in April 2024?” found the Chinese journal entry and cited its date, source and self-report kind. A question about a diving certificate was declined without invention. |
| Storage, panel and recovery | The Memory panel showed verified generation 9, eight known records, zero withdrawn and a missing-source row with a forget control. Backup export schema 2 omitted linked bodies; latest-state export schema 2 contained no record text or grants. The integration test restored both into an empty clean store only with the independent state, blocked a backup-only restore, and confirmed review clears the block. |

The 45 requests used 263,156 input tokens, 9,540 output tokens and 209,152 cache-read tokens; summed provider duration was 92.4 seconds and one request was aborted during a plugin reload. These counts cover the whole trial, including retries and denials, and are not a recall-rate sample. The live run did not exercise a blocked restore or review in the Web panel, a combined restore into a real second provider, an old user message that itself quotes a corrected value, a long idle cache-warming observation, or real owner-approved personal material. Automatic learning, Dreaming, embeddings, FTS5 and mass import were not started. All synthetic checks passed; the separate small owner-approved real-data acceptance is recorded below.

## Real-data acceptance

On 2026-12-31, after the synthetic checks, the owner approved a small real-data acceptance for one small, non-most-sensitive scope containing two linked Markdown preference records. It ran in a disposable HOME with a separate Roam profile, memory root and loopback port 43829; the formal `rill-midi` service, its main chat and production data were not used or changed. Only the two selected records in that scope were copied to temporary source paths; the original files were not edited or moved, and their hashes were checked before and after. No content from other scopes was read or imported. Before any model request, the owner exported a schema-2 backup (generation 2, zero inline records, two omitted linked bodies, zero exclusions) and a schema-2 latest-state file (generation 2, two record versions, a digest, and no record text or grants), and checked their generation against the live store.

OpenCode Go DeepSeek V4.1 Flash (`deepseek-v4.1-flash`) and direct DeepSeek V4 Pro (`deepseek-v4-pro`) served the real model requests. A temporary fetch wrapper kept captured request bodies in memory and wrote only metadata (time, host, path, model, message and tool counts, status, duration and usage) to disk; analysis scanned the in-memory bodies and wrote no real text. Temporary copies, exports, metadata and the temporary profile were removed after the run.

| Check | Observed result |
|---|---|
| Authorization registration | In three fresh sessions before approval, the first memory lookup returned denial, the model explained the approval steps and made no fallback tool search. Each session registered one grant row in Memory. The owner approved the one scope in the Web panel before the next model request. |
| Natural Chinese answer and citation | After approval, a natural Chinese question about communication and writing preferences cited both authorized record IDs, their source names and date, and matched the stored record text. |
| Correction after a source edit | The session first answered a visual-style question from the old value. Editing only the temporary source copy changed the live record version. Repeating the question in the same session cited the new value and source; every outgoing request after the edit contained zero old style terms. Earlier assistant answers and stale results were withheld, including the query argument of the earlier memory tool call. The original file hash stayed unchanged. |
| English paraphrase and another provider | A fresh session on direct DeepSeek V4 Pro required its own grant; an English paraphrase question then found the Chinese records, translated query terms, and cited both source records and dates in English. |
| Missing source | Moving one temporary source copy aside made its lookup return `missing`; the repeat question declined to guess and never sent that record's text. The Memory panel showed `source unavailable`. Restoring the copy restored the source. |
| Forgetting | Forgetting the corrected record in the Memory panel left generation 6 with one withdrawn record. A same-session question about the forgotten wording returned `empty`; neither old nor new wording was present in the following requests, while the other authorized record stayed usable. |
| Greeting and request scope | An unapproved fresh greeting took one model request with no memory tool call and no selected content. Across all 20 captured request bodies, no personal-store root path, out-of-scope folder path, out-of-scope record ID or unselected content appeared; only the two authorized record IDs and source names were referenced. Common words matching unrelated folder names appeared only in ordinary prompt text. |
| Cache and background behavior | Ordinary prompt caching was active on both providers. During a 20-second idle check, no additional provider request was sent, so background cache warming stayed disabled. |

Three problems appeared during the run and were fixed before the final pass: a denied state that told the model to stop before registering the approval request; a model-supplied literal search query that grouped spaced words inside one alternative; and an old value that remained in a stale memory tool call argument after correction. The fixes and regressions are recorded in [postmortem 022](../../../postmortem/022-memory-approval-and-query.md) and [postmortem 023](../../../postmortem/023-stale-memory-call-argument.md).

The 20 requests used 109,626 input tokens, 4,122 output tokens and 77,440 cache-read tokens (70.6% of input tokens read from cache); summed provider request duration was 20.7 seconds and all responses had HTTP 200 with no model error. OpenCode Go DeepSeek V4.1 Flash made 16 requests and direct DeepSeek V4 Pro made 4. Across the run the model made 12 unique memory tool calls (11 searches and one catalog): the first call of each of the three unapproved sessions was denied before later live revalidation; the reconstructed final statuses were 6 `ok`, 3 `empty`, 2 `missing` and 1 catalog `ok`. The missing-source and forgotten-record turns declined to answer without evidence. The sample is too small for a recall rate.

This run covered two records in one scope. It did not exercise a live blocked restore or review, live compaction, revocation, a provider switch inside the same session, or a longer background-cache idle check; those remain covered only by the synthetic and integration checks. Automatic learning, Dreaming, embeddings, FTS5 and mass import were not tested or started. The acceptance ran only in the disposable environment; the resulting plugin fixes were later deployed to the formal service as recorded in the [evaluation guide](../../evaluation.md#memory-retrieval).

## Offline store

Run `node --test packages/cli/test/memory.test.ts packages/cli/test/memory-roam.test.ts` with temporary synthetic collections. The [store](../../../packages/midi/memory.ts) accepts the SQLite adapter supplied by the Roam server. The five store tests cover scope, dates, version checks, linked imports, Chinese terms, external edits, missing files, withdrawn IDs, trusted state, restore and grant export exclusion. The three Roam integration tests stage the Midi plugin into the installed patched Roam and cover tool gating, pending proposals, restart, correction and stale tool call redaction, compaction withholding, shared sessions, core injection, provider binding and clean restore.

Saved preferences, notes and plans live in UUID Markdown files; facts and events live in SQLite; linked sources stay at their absolute paths outside `.pi`. A correction replaces the record at its next version and creates a new local file; a correction of a linked record removes the link. Forgetting deletes the active row and keeps an ID and version exclusion. Original files, earlier exports and earlier requests can still contain text; the store never scans for files to reactivate them.

A backup snapshot omits linked bodies and contains no grants. Restore requires an empty collection plus an independently supplied latest state file with a valid schema and generation at or after the backup. Missing, invalid or older state blocks restore and recall for review. The state file is an owner-controlled local record; it does not defend against a local process that can change both the database and the state file. A user starting real personal data should review the first small acceptance with the owner and keep both exports private.

## Earlier Midi Web trial

A disposable home on port 43826 used OpenCode Go with DeepSeek V4.1 Flash and V4 Pro. The worker probe counted provider payload construction and terminal usage, recording only timing, model, counters and synthetic markers. It did not capture HTTP retries. A separate provider probe counted normal streams and one-token refreshes after a restart. All examples used invented data. This earlier trial preceded the worker fixes now covered by the synthetic acceptance above.

| Observation | Result |
|---|---|
| English ferry dispatch and Chinese 船班安排 | Both found the Chinese dispatch note. Flash cited 18% in 4.16 seconds and the corrected 27% in 5.74 seconds. The second question followed the first in the same chat. |
| Forget and ask again | Search, ID lookup and catalog returned no live entry. Flash declined to reuse the number in 3.36 seconds. The earlier version still sent old answers on the next request; the current worker withholds stale assistant replies, memory results and compaction summaries as described under Synthetic acceptance. |
| Portfolio | The authorized follow-up cited all three synthetic records. The assistant connected accessibility work to a test with three findings and a change from 62% to 91%. The initial unapproved attempt exposed the [fallback failure](../../../postmortem/018-memory-fallback.md). |
| Preference and greeting | A weekly report preference required owner review before saving. A greeting took one request and no lookup. |
| Model switch | Pro cited the correct metric and journal in 13.44 seconds. Its assertion that the test directly informed the redesign went beyond the records. Both models used one provider; provider binding and reapproval are covered by the synthetic acceptance. |
| Missing evidence and restart | Flash declined to guess the date of a diving certificate. The four remaining entries survived restart. Access required a new grant before the model returned the studio name and diary result. |

The 44 observed attempts across the trial included retries by the assistant, permission denials and the fallback incident. Usage totaled 69,482 input, 7,740 output and 275,712 cache-read tokens. The sample is too small for a recall rate; this run did not isolate retrieval latency, independently test another provider or measure false matches over a representative corpus.

The provider probe observed four normal streams with short cache retention and no additional stream during about five minutes of idle time after revocation. The [exact replacement](../../../patches/pi-roam/adaptation/rules.json) makes the warming predicate return false; ordinary cache retention remains.

A separate lookup benchmark used 13 short synthetic Markdown notes in one scope, one matching Chinese term and one English alternative. After one warm-up, 100 searches with live file reads took 0.59 ms at the median and 3.86 ms at the 95th percentile. The measurement excludes Web transport, model inference and larger collections.

## Local preference acceptance

On 2027-01-01 a disposable Roam profile on loopback port 43865 used a synthetic preference and OpenCode Go with `deepseek-v4.1-flash`. The Web panel opened in shared mode with both lists empty. The tester enabled local learning, restarted the disposable service, said “I prefer concise answers.” and verified one Personal preference with the session and input ID. Reading was still off for that provider. The tester selected Personal and the observed provider once and opened a fresh conversation.

The tester asked which style to use and why leaves look green. A temporary fetch observer recorded the model, request roles, time and whether the exact preference appeared. The first request in the new chat omitted it. Search and catalog led to a read by ID. Only the fourth request carried the passage. The answer cited the saved record and explained chlorophyll in one sentence. The UI reported 0 and 4 seconds for the two step groups, excluding startup. End-to-end latency was not instrumented.

Across the two chats, Durable reported five foreground requests with 7,474 input, 971 output, 17,152 cache-read and zero cache-write tokens. The estimated total was $0.001755156. Local learning made zero model requests and consumed zero model tokens. One record was saved. No provider rejection or error appeared in this trial. No other live provider was tested.

The [scripted Roam tests](../../../packages/cli/test/memory-roam.test.ts) exercise four private sessions using distinct faux providers, a worker restart, two scopes, bilingual duplicate suppression, withdrawal and per-conversation approval. The live trial did not exercise a paid reviewer, automatic lesson extraction, task-result validation, model timeouts, missed-notification recovery or a second live provider. These remain open in [Step 2b](../../phase.md#phase-4--personal-memory-and-learning).
