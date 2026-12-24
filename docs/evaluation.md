# Evaluating Rill

Use the [first-release scenarios](phase.md#acceptance-scenarios) to test the proposed assistant. The main question is whether Rill can use what it knows to do useful work with less explanation and supervision, while keeping the user in control of the data.

| Measure | How to check it |
|---|---|
| Knowledge accuracy | Compare the answer with the original records. Check source attribution, outdated facts, unsupported inferences, and irrelevant context. |
| Memory and portability | Inspect the active files, change or remove entries, then repeat the task in a clean setup with another model provider. |
| Work quality | Compare the delivered result with the requested outcome and underlying evidence, such as actual file changes and test results. |
| Task continuity | Restart after an interruption or a pending scheduled check; verify no duplicate effect, missed result, or false claim of completion. |
| User effort | Count repeated explanations, corrective messages, time spent supervising, and manual repairs. Track necessary permissions separately. |
| Cost and time | Record model input/output tokens, delegated calls, elapsed time, and failures. Compare total cost for a verified result, not just one model response. |

## Reporting results

Record the task, starting data and code, model and runtime, tools, permissions, actions, observed result, and how someone can check it. Report skipped, failed, and interrupted trials. Use sample or sanitized records in shared reports; keep the user's personal sources and credentials private.

A mock-up demonstrates an interaction, not an implemented capability. A successful trial demonstrates only the tested setup. Repeat comparable trials before interpreting differences as improvements.

## Memory retrieval

Use a fixed sample knowledge base with dated facts, changed preferences, similar project names, relevant past experiences, and unrelated private records. Include Chinese and mixed-language names, paraphrases, exact dates and identifiers, and questions for which the archive has no answer. Label the expected sources and allowed scope before running the queries.

- Measure how often the relevant record appears among the first results, how many irrelevant records are opened, and whether the final answer uses the correct source. Check false matches, missed records, latency, and the tokens used for retrieval and the answer.
- Include two-character Chinese terms and longer Chinese phrases; compare the baseline tokenizer with substring or segmented search. Confirm exact terms and structured values can be found even if semantic search is off.
- Compare FTS5 with direct lookup first. If needed, compare local embeddings alone and combined with keyword rankings under the same dataset and query set. Include an incomplete or unavailable vector index, and check that relevant keyword results remain usable.
- Change and delete records during an active session, rebuild the index, and try recall and write-back from an old session. Check the stored records and actual model context, not only whether the answer omits the old value. Verify that unrelated allowed memories remain useful.

A larger index or a higher similarity score is not evidence of a better assistant. Report the observed misses, cost, and response time before recommending another database.

## Coding research

When comparing a coding tool with a Rill integration or extension, run both on the same starting code, task, model settings where possible, permissions, and budget. Keep their memory separate. Verify the actual diff and the relevant tests; a passing command can skip the case that matters.

For a Skill learning trial, run the same initial task, then a related task in a new session with and without the learned Skill. Include an unrelated task to test whether the learned procedure is used outside its scope. Record the cost and interventions for generating the procedure as well as using it. Distinguish storing a Skill, retrieving it, and successfully applying it.
