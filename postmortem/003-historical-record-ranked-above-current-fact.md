# 003: A historical record ranked above a current fact

Date: 2026-12-25. Affected trial: working tree subsequently committed as `0db00e5`. Status: open.

## What happened

During interactive use, a question about a current personal financial total returned an older account of financial difficulties. The knowledge directory contained a more recent, explicitly dated summary with the requested total. The assistant did not report it. On a conversational follow-up the assistant claimed the record did not exist, despite the preceding successful retrieval.

## Cause

The inspected session showed one keyword miss, one search returning a historical passage, and one file read returning the opening passage rather than the requested total. The summary was present in the source file. The current lexical ranking and single-passage read interface can miss a summary that uses different words than the question. It is not yet established which combination of ranking, passage boundaries, the model's query choices, and the search allowance explains the whole failure. A failed query is not proof that a source is absent.

## Next step

Create a fictional file with a recent dated balance table, older narrative accounts, and alternative Chinese phrases for the same value. Ask for the current total, a historical value, and an unknown value. Test the retrieval result, the date, the final answer and a follow-up in the same conversation. Compare the existing search with a title or heading-aware approach and passage expansion before considering embeddings or a different database. This is a test proposal, not an approved storage change.

## Verification

The miss was verified by reading the saved interaction's returned passages and comparing them with the source file; the private contents are deliberately omitted. Existing automated tests passed, but they did not demonstrate that this case worked. No fix or synthetic replay of this particular case has been run. Follow [memory retrieval evaluation](../docs/evaluation.md#memory-retrieval).

## Lesson

Retrieved history and current state need different treatment. A question is not answered until the relevant value, its time, and the source can be found, or the response explains the actual limit of the search.
