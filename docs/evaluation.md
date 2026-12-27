# Evaluating Rill

Use the [first-release scenarios](phase.md#acceptance-scenarios) to test the independent harness. The first question is whether Rill can consistently execute a model-and-tool loop, preserve a session, and handle failure without the Pi executable. The table below also covers the [later personal assistant](phase.md#personal-assistant-acceptance-scenarios); memory quality and background work are not Phase 1 release checks.

| Measure | How to check it |
|---|---|
| Knowledge accuracy | Compare the answer with the original records. Check source attribution, outdated facts, unsupported inferences, and irrelevant context. |
| Memory and portability | Inspect the active files, change or remove entries, then repeat the task in a clean setup with another model provider. |
| Work quality | Compare the delivered result with the requested outcome and underlying evidence, such as actual file changes and test results. |
| Task continuity | Restart after an interruption or a pending scheduled check; verify no duplicate effect, missed result, or false claim of completion. |
| User effort | Count repeated explanations, corrective messages, time spent supervising, and manual repairs. Track necessary permissions separately. |
| Cost and time | Record model input/output tokens, delegated calls, elapsed time, and failures. Compare total cost for a verified result, not just one model response. |

## Harness checks

Run each [roadmap step](phase.md#proposed-build-order) through the independent terminal without the Pi CLI installed or invoked. Reused Pi source and standalone Pi libraries are allowed; verify no memory extension or memory store is loaded. Use a scripted provider to reproduce failures and a live provider to assess model choices. Report the two results separately. For comparisons with the [Pi terminal](cli.md), use the same synthetic task, starting files, model and limits wherever possible. State any differences.

From the first call, record the turn identifier, elapsed time, available usage counts and stop reason. As tools arrive, correlate calls with permissions, results and independently verified effects. Inspect the next request after a failure, cancellation or correction. Keep raw requests confined to disposable synthetic tests. Check that diagnostic output omits credentials and private content.

## Reporting results

Record the task, starting data and code, model and runtime, tools, permissions, actions, observed result, and how someone can check it. Report skipped, failed, and interrupted trials. Use sample or sanitized records in shared reports; keep the user's personal sources and credentials private.

For a failure, keep the incident and its regression evidence in the [postmortems](../postmortem/README.md). The [engineering guide](engineering.md) defines the checks for changes to shared logic, background work, and persisted state.

A mock-up demonstrates an interaction, not an implemented capability. A successful trial demonstrates only the tested setup. Repeat comparable trials before interpreting differences as improvements.

## Initial engineering trials

Run the two [initial engineering trials](phase.md#initial-engineering-trials) separately. Use the same synthetic inputs for repeated runs, and record the runtime interfaces used, the commands that reproduce the result, the actual pass or failure of each criterion, and any checks not run. For memory, compare original Pi and Pi with the extension in fresh sessions; distinguish tests of the data store from a model's ability to use it. For durable work, verify effects independently of the task transcript and terminate the worker process at a controlled boundary before reopening its storage. A runtime test that only exits normally is not a crash-recovery test.

## Memory retrieval

These checks apply when the later memory system is developed. Use a fixed sample knowledge base with dated facts, changed preferences, similar project names, relevant past experiences, and unrelated private records. Include Chinese and mixed-language names, paraphrases, exact dates and identifiers, and questions for which the archive has no answer. Label the expected sources and allowed scope before running the queries.

- Measure how often the relevant record appears among the first results, how many irrelevant records are opened, and whether the final answer uses the correct source. Check false matches, missed records, latency, and the tokens used for retrieval and the answer. A valid source reference is not proof of the claim: compare the answer with the passage itself. Test a question about a dated current value separately from one about its earlier history.
- Include two-character Chinese terms and longer Chinese phrases; compare the baseline tokenizer with substring or segmented search. Confirm exact terms and structured values can be found even if semantic search is off.
- Compare FTS5 with direct lookup first. If needed, compare local embeddings alone and combined with keyword rankings under the same dataset and query set. Include an incomplete or unavailable vector index, and check that relevant keyword results remain usable.
- Change and delete records during an active session, rebuild the index, and try recall and write-back from an old session. Check the stored records and actual model context, not only whether the answer omits the old value. Verify that unrelated allowed memories remain useful.

A larger index or a higher similarity score is not evidence of a better assistant. Report the observed misses, cost, and response time before recommending another database.

## Coding research

When comparing a coding tool with a Rill integration or extension, run both on the same starting code, task, model settings where possible, permissions, and budget. Keep their memory separate. Verify the actual diff and the relevant tests; a passing command can skip the case that matters.

For a Skill learning trial, run the same initial task, then a related task in a new session with and without the learned Skill. Include an unrelated task to test whether the learned procedure is used outside its scope. Record the cost and interventions for generating the procedure as well as using it. Distinguish storing a Skill, retrieving it, and successfully applying it.
