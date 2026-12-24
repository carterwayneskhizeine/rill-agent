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

## Coding research

When comparing a coding tool with a Rill integration or extension, run both on the same starting code, task, model settings where possible, permissions, and budget. Keep their memory separate. Verify the actual diff and the relevant tests; a passing command can skip the case that matters.

For a Skill learning trial, run the same initial task, then a related task in a new session with and without the learned Skill. Include an unrelated task to test whether the learned procedure is used outside its scope. Record the cost and interventions for generating the procedure as well as using it. Distinguish storing a Skill, retrieving it, and successfully applying it.
