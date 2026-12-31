# A denied memory session skipped registration and a spaced literal query missed

## Date, affected version and status

Observed 2026-12-31 during the first real-data acceptance run on the Step 1.2b working tree after `f434bee`; package version `26.1227.1`. Status: resolved for the tested sessions.

## What happened

In a fresh session before approval, the model received a denied memory state and explained the approval steps without calling `memory_search`. The server creates the pending grant row only when a lookup is attempted, so the owner had no row to approve in Memory. The earlier prompt wording told the model to stop memory lookups after denial, which it followed too early.

After that wording was corrected, the first approved natural Chinese question still returned no record. The model called `memory_search` with alternatives shaped like `first term second term | other words | translation phrase`: each alternative contained several space-separated words. The store matches literal substrings, so the spaced phrase and the translated phrase matched no record. The expected behavior is that a denied session registers one approval request, and an approved question using short terms or translations finds the matching record.

## Cause

The denied-state instruction ordered the model to stop before it had attempted the lookup that registers the grant. The search tool description said “short literal alternatives” without warning that spaces inside one alternative match only that exact phrase. The model treated each pipe segment as a bag of keywords rather than a literal substring. No server search semantics had changed.

## Fix or next step

The denied access instruction in the [worker](../packages/midi/worker.ts) tells the model to call `memory_search` once to register the approval request and then stop and explain the steps. The stable memory instruction and tool description ask for up to four short single-term literal alternatives separated by `|`, state that spaces inside one alternative match only that exact phrase, and tell the model to try `memory_catalog` and `memory_read` with one exact record ID when a search returns empty. Literal search behavior stays unchanged.

## Verification

`npm run typecheck` and `node --test packages/cli/test/memory-roam.test.ts` passed. In the isolated real-data session, three fresh unapproved sessions each made one denied lookup, registered a grant row and stopped without fallback tool searches. After approval, the Chinese question returned the records with IDs, sources and dates, and a fresh session on another provider found the Chinese records from an English paraphrase by including translated terms. Production and the formal profile were not tested; no real content was written to the repository.

## Lesson

A denial state that creates a pending row must tell the model to make that first request. A literal search tool must state the exact unit it matches and give the model a bounded fallback path; otherwise natural phrasing can make a healthy lookup look empty.
