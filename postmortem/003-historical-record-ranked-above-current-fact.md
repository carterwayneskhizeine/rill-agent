# 003: A historical record ranked above a current fact

Date: 2026-12-25. Affected trial: working tree subsequently committed as `0db00e5`. Status: open.

## What happened

During interactive use, a question about a current personal financial total returned an older account of financial difficulties. The knowledge directory contained a more recent, explicitly dated summary with the requested total. The assistant did not report it. On a conversational follow-up the assistant claimed the record did not exist, despite the preceding successful retrieval.

## Cause

The inspected session showed one keyword miss, one search returning a historical passage, and one file read returning the opening passage rather than the requested total. The summary was present in the source file. The current lexical ranking and single-passage read interface can miss a summary that uses different words than the question. It is not yet established which combination of ranking, passage boundaries, the model's query choices, and the search allowance explains the whole failure. A failed query is not proof that a source is absent.

## Fix and limits

The [experiment](../experiments/memory/balance.ts) looks for a dated savings total in the line and its enclosing headings. It returns the matching line with the passage revision and uses the requested date or the latest eligible date. The original private case remains open. The experiment covers a limited set of labels and formats.

## Verification

The original miss was verified by comparing the interaction's returned passages with the source file. The private contents are deliberately omitted.

On the `54a52d5` baseline, all eleven existing tests passed. The [fictional replay](../experiments/memory/balance.test.ts) returned two older exact matches and missed a newer table with a different label. A second wording was classified as ordinary chat. After correcting retrieval, a scripted extra read of the opening passage still let the old answer pass. The final check now limits citations to the rows selected for the question.

Run `node --test experiments/memory/balance.test.ts`. Both tests passed through local storage and the installed Pi launcher with a scripted provider. The checks include current and historical totals, an unknown date, a mismatched citation and conversation after a miss. No live inference or private data replay was performed.

## Lesson

Retrieved history and current state need different treatment. A question is not answered until the relevant value, its time, and the source can be found, or the response explains the actual limit of the search.
