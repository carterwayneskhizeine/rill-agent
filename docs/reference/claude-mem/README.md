# Claude-Mem

[Public repository](https://github.com/thedotmack/claude-mem). Claude-Mem is a memory service that runs beside a coding agent and keeps a record of what earlier sessions did. This note describes its storage, its search, and its handling of queries written in Chinese and other scripts without spaces between words, and it sets out the parts that bear on [Rill's memory architecture](../../architecture.md#memory-architecture). The [reference index](../README.md#additional-design-references) records the reading date. Nothing described below was tried here: the note comes from the upstream documentation and the source in the local clone.

## What the project does

Claude-Mem captures coding-session events using hooks. A worker and observer process turn selected activity into stored observations and session summaries. The next coding session receives a compact summary and can search the history for details. This separates remembering an episode from flooding the next model call with every earlier tool result.

The [search architecture](https://github.com/thedotmack/claude-mem/blob/main/docs/public/architecture/search-architecture.mdx) describes SQLite with FTS5 and an optional local vector index inside the same database. The checkout no longer ships a Chroma sidecar; its [source check](https://github.com/thedotmack/claude-mem/blob/main/tests/infrastructure/no-chroma.test.ts) guards against adding that integration back.

With semantic search enabled, a background process embeds chunks of up to 512 tokens using a quantized multilingual Granite model. An opt-in setting sends the text to an OpenAI-compatible embedding endpoint instead. The worker stores int8 vectors, ranks records by their best chunk's cosine similarity, and combines vector and keyword ranks using reciprocal rank fusion. Project and date filters narrow the scope. Triggers remove obsolete vectors after updates or deletions, and the indexer checks the current text before saving a new vector. Keyword search continues when the embedding process is not ready or fails. The process can exit while idle.

The source shows two limits of this fusion. The setting `CLAUDE_MEM_SEARCH_HYBRID_FUSION` turns it off, so that a search ordered by relevance follows the vector ranks alone. [The commit that added the setting](https://github.com/thedotmack/claude-mem/commit/94bff6cea31d3998be3624cafd4f11f89a13a58c) reports why: on paraphrase queries, records that shared the query's words but not its meaning outranked the record that the vector ranks put first. [A second commit](https://github.com/thedotmack/claude-mem/commit/b9e2230664e74224b58991c75d44a9b923166e59) gives a keyword match almost no weight in the fusion when it shares only one word with a query that no record holds in full. A match on two or more query words keeps its full weight.

The [model table](https://github.com/thedotmack/claude-mem/blob/main/src/services/vector/models.ts) also records a failure of the quantized weights. On x86 processors without the VNNI instructions, ONNX Runtime's default 8-bit multiply overflows, so nearly every text receives nearly the same vector and the vector search often misses the right record. The worker therefore asks for a multiply that cannot overflow and stores x86 vectors under a separate index name, so that vectors embedded with the overflowing multiply are embedded again.

Claude-Mem also orders revisions of a decision in search results. When several observations in one project state a value for the same subject in one of three English sentence forms, such as `our database is Postgres` or `for caching, we switched to Redis`, a search ordered by relevance lists the newest statement first. A query that asks for the history lists them oldest first, and a query that asks what came before a named value puts that value and its predecessor first. The search moves these records only among the positions they already hold in the result. It drops no matching record and leaves the stored records unchanged.

The keyword index keeps SQLite's default `unicode61` tokenizer. That tokenizer treats a run of letters as one word and splits text only where a character is neither a letter nor a digit. A Chinese sentence without punctuation is therefore one token, and a phrase inside it cannot match the index. Claude-Mem does not segment the text into words. When a query contains Chinese characters, Japanese kana, Korean Hangul, or another script that the tokenizer cannot split, the keyword search looks for the query text inside each record instead of matching words. Each part of the query, as separated by spaces, must appear in the record's own text.

A second FTS5 table with the `trigram` tokenizer stands beside the observation table and the session summary table. Triggers keep it current, and the worker fills it in batches in the background. The search in Claude-Mem's web interface picks candidate records from up to three trigrams of the longest query term and then checks each term against the original text. A term shorter than three characters cannot be found through trigrams. The search tool that an agent calls uses the table only for Latin-letter or digit words of at least three characters, so a query written only in Chinese characters has the text of every record in scope checked. Results in relevance order are ranked by the field a term appears in, and a match in the title counts more than one in the narrative.

The search tools expose three steps:

1. `search` returns a compact list of matching records with identifiers.
2. `timeline` fetches nearby events when their order matters.
3. `get_observations` reads the selected records in full.

This avoids fetching all full records up front. The upstream page estimates an index row at 50–100 tokens and a full record at 500–1,000 tokens. Those are per-record sizes; the page does not report a measured end-to-end cost saving.

## How far the sources were read

All sources were read on 2026-12-25 in the local clone, at the head it shares with upstream on that date.

| Source | Read |
|:--|:--|
| [Search architecture page](https://github.com/thedotmack/claude-mem/blob/main/docs/public/architecture/search-architecture.mdx) | Full text |
| README, [How It Works](https://github.com/thedotmack/claude-mem/blob/main/README.md#how-it-works) | The three steps and the list of parts |
| [Configuration page](https://github.com/thedotmack/claude-mem/blob/main/docs/public/configuration.mdx) | The rows for search by meaning and hybrid fusion, and the section on optional remote embeddings |
| [`plugin/hooks.json`](https://github.com/thedotmack/claude-mem/blob/main/plugin/hooks.json) | Full file |
| [`src/services/vector/models.ts`](https://github.com/thedotmack/claude-mem/blob/main/src/services/vector/models.ts) | The model table, the worker's default model and weight precision, and the note on x86 processors |
| [`src/services/sqlite/search-vectors.ts`](https://github.com/thedotmack/claude-mem/blob/main/src/services/sqlite/search-vectors.ts) | The vector table, the triggers, and the code that stores vectors |
| [`src/shared/reciprocal-rank-fusion.ts`](https://github.com/thedotmack/claude-mem/blob/main/src/shared/reciprocal-rank-fusion.ts) | Full file |
| [`src/services/worker/search/SearchOrchestrator.ts`](https://github.com/thedotmack/claude-mem/blob/main/src/services/worker/search/SearchOrchestrator.ts) | The functions that fuse keyword matches, weight a keyword match, and drop keyword results when fusion is off |
| [`src/shared/search-terms.ts`](https://github.com/thedotmack/claude-mem/blob/main/src/shared/search-terms.ts) | Full file |
| [`src/services/sqlite/memory-substring-index.ts`](https://github.com/thedotmack/claude-mem/blob/main/src/services/sqlite/memory-substring-index.ts) | The trigram tables, the background fill, candidate selection, and the check against the original text |
| [`src/services/sqlite/SessionSearch.ts`](https://github.com/thedotmack/claude-mem/blob/main/src/services/sqlite/SessionSearch.ts) | The notes on the tokenizer, the routing to substring search, the field ranking, and the two call sites of the decision ordering |
| [`src/services/sqlite/hybrid-keyword-recall.ts`](https://github.com/thedotmack/claude-mem/blob/main/src/services/sqlite/hybrid-keyword-recall.ts) | The sentence patterns, the decision ordering function, and the comment above it |
| [`src/servers/mcp-server.ts`](https://github.com/thedotmack/claude-mem/blob/main/src/servers/mcp-server.ts) | The definitions of `search`, `timeline`, and `get_observations` |
| [`tests/infrastructure/no-chroma.test.ts`](https://github.com/thedotmack/claude-mem/blob/main/tests/infrastructure/no-chroma.test.ts) | Full file |
| Commits [614dfd1](https://github.com/thedotmack/claude-mem/commit/614dfd105a4e9c882ad0bfa1a203936b558dd254), [94bff6c](https://github.com/thedotmack/claude-mem/commit/94bff6cea31d3998be3624cafd4f11f89a13a58c), [b9e2230](https://github.com/thedotmack/claude-mem/commit/b9e2230664e74224b58991c75d44a9b923166e59), and [19f75e0](https://github.com/thedotmack/claude-mem/commit/19f75e0e3b392c9bbebf7a2fc4d13449eedaf210) | The messages; for 614dfd1 also the changed lines of the embedding code |

## Relevance to Rill

Three parts of Claude-Mem's design match rules that Rill already has. [Episodes are stored separately from the context given to the model](../../architecture.md#memory-architecture). [Search returns short results and opens the full record only when it is relevant](../../architecture.md#memory-retrieval). Claude-Mem derives a rebuildable search index from active records; Rill's current store searches active records directly and has no derived index yet. Claude-Mem runs a worker service beside the coding session and a second agent that turns tool activity into observations. [Rill's memory retrieval](../../architecture.md#memory-retrieval) takes the three-step pattern without either.

A personal assistant needs broader memory than a coding-session observer. It must apply current preferences, respect requests not to remember or use certain records, and keep dated evidence separate from current facts, as the [memory operations](../../behavior.md#memory-and-preferences) require.

The ordering of a decision's revisions separates a current choice from earlier ones in search results only. Each revision remains a stored record that a later search can return. Rill's [update operation](../../behavior.md#memory-and-preferences) replaces the outdated fact in the active record instead.

[Rill's notes must be searchable](../../architecture.md#memory-retrieval) in Chinese and in mixed Chinese-English text, with substring matching for short terms that a tokenizer would miss. A local check with SQLite 3.53.2 shows the problem that Claude-Mem's substring search answers. The check indexed the sentence `我们今天修改了项目配置文件并且重新启动了服务` in two FTS5 tables. With the default `unicode61` tokenizer, a query for `项目` (two characters) and a query for `项目配` (three characters) each returned no row. With the `trigram` tokenizer, the three-character query returned the row and the two-character query returned none. This is a tokenizer check, not a Claude-Mem benchmark.

Claude-Mem's substring search is one way to build that fallback, and it shows where the cost lies. A two-character term skips the trigram table and reads the text of every record in scope, which is the case the [memory retrieval checks](../../evaluation.md#memory-retrieval) include. Do not assume an English-oriented index can search the user's notes reliably.

## Questions to test

- Does the three-step retrieval find the correct dated outcome without loading irrelevant sessions?
- Does combining vector and keyword ranks improve recall for Chinese paraphrases over keyword lookup, exact lookup, and vectors alone at an acceptable cost?
- How long does a two-character Chinese term take on the sample knowledge base when the text of every record in scope is read, and does a trigram table find longer phrases without returning a record that lacks a term?
- On a processor without VNNI, do unrelated texts receive clearly different vectors from a quantized local model, so that a vector ranking can be trusted?
- After edits, deletions, and an index rebuild, do old episodes or stale context restore facts that the user intended to remove?
- Does automatically saved experience reduce repeated explanations or failed work in a fresh session?

Use the [memory retrieval evaluation](../../evaluation.md#memory-retrieval) and repeat comparable trials.
