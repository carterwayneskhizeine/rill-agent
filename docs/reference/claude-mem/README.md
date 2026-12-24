# Claude-Mem

[Public repository](https://github.com/thedotmack/claude-mem). The [reference index](../README.md#additional-design-references) records the reading date. These observations are from the project documentation and source checks in the local clone, not a running instance.

## What the project does

Claude-Mem captures coding-session events using hooks. A worker and observer process turn selected activity into stored observations and session summaries. The next coding session receives a compact summary and can search the history for details. This separates remembering an episode from flooding the next model call with every earlier tool result.

The [search architecture](https://github.com/thedotmack/claude-mem/blob/main/docs/public/architecture/search-architecture.mdx) describes SQLite with FTS5 and an optional local vector index inside the same database. The checkout no longer ships a Chroma sidecar; its [source check](https://github.com/thedotmack/claude-mem/blob/main/tests/infrastructure/no-chroma.test.ts) guards against adding that integration back.

With semantic search enabled, a background process embeds chunks of up to 512 tokens using a quantized multilingual Granite model. The worker stores int8 vectors, ranks records by their best chunk's cosine similarity, and combines vector and keyword ranks using reciprocal rank fusion. Project and date filters narrow the scope. Triggers remove obsolete vectors after updates or deletions, and the indexer checks the current text before saving a new vector. Keyword search continues when the embedding process is not ready or fails. The process can exit while idle.

The search tools expose three steps:

1. `search` returns a compact list of matching records with identifiers.
2. `timeline` fetches nearby events when their order matters.
3. `get_observations` reads the selected records in full.

This avoids fetching all full records up front. The upstream documentation's per-record token sizes are not a measured end-to-end cost saving.

## Relevance to Rill

Borrow the separation between stored episodes and context, the staged retrieval pattern, and the ability to rebuild the search index from current data. A personal assistant needs broader memory than a coding-session observer: it must apply current preferences, respect requests not to remember or use certain records, and retain dated evidence separately from current facts. A second model call for each tool event and a standalone vector service are not required by [Rill's memory architecture](../../architecture.md#memory-architecture).

A small local SQLite test with synthetic Chinese text found that the default FTS5 `unicode61` tokenizer missed both a three-character phrase and a two-character term inside a continuous sentence. The `trigram` tokenizer found the three-character phrase but not the two-character term. This is a tokenizer check, not a Claude-Mem benchmark. Test Chinese-aware matching and a substring fallback for short search terms; do not assume an English-oriented index can search the user's notes reliably.

## Questions to test

- Does the staged retrieval find the correct dated outcome without loading irrelevant sessions?
- Does local hybrid search improve recall for Chinese paraphrases over keyword and exact lookup at acceptable cost?
- After edits, deletions, and an index rebuild, do old episodes or stale context restore facts that the user intended to remove?
- Does automatically saved experience reduce repeated explanations or failed work in a fresh session?

Use the [memory retrieval evaluation](../../evaluation.md#memory-retrieval) and repeat comparable trials. Claude-Mem's runtime, embeddings, and observer cost have not been tested here.
