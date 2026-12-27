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

The [Phase 1 report](harness-acceptance.md) records live and scripted results separately. For failure recovery, interrupt the reply after a verified write. Change the file independently, resume with write permission and check that the saved call and result appear once without another write. Repeat a model request for the old write without renewing the grant and inspect the refusal.

Run each [roadmap step](phase.md#harness-steps) through the independent terminal without invoking a Pi executable. Check that installing Pi libraries does not cause Rill to load a personal profile, memory extension or memory store. Use a scripted provider to reproduce failures and a live provider to assess model choices. Report the two results separately.

From the first call, record the turn identifier, elapsed time, available usage counts and stop reason. As tools arrive, correlate calls with permissions, results and independently verified effects. Inspect the next request after a failure, cancellation or correction. Keep raw requests confined to disposable synthetic tests. Check that diagnostic output omits credentials and private content.

### Session and compaction checks

Run `node --test tests/session.test.ts`. The [session tests](../tests/session.test.ts) start a new terminal process for each turn. The [scripted provider](../tests/model-fetch.ts) captures synthetic messages, tool declarations and output limits in a temporary directory. Check the actual payload after a model switch, after a read and after a second compaction. A failed or cancelled summary must produce no reply request. An unanswered prompt must stay out of the next turn.

For a live check, use a temporary home and a synthetic release code in an early message with repeated filler. Have the model read a color from a temporary file in a later turn. Remove the file and resume with an [8,192-token window](cli.md#context-and-compaction) and no workspace. Ask for both values, then restart and ask again. Inspect the saved summary, original message and final reply. Report estimates separately from provider usage, including cached tokens.

## Interactive terminal checks

Run `node --test tests/chat.test.ts tests/execute.test.ts` on Linux with tmux. The [pseudo-terminal tests](../tests/chat.test.ts) drive the absolute launcher path and check screen contents, provider requests, session entries, and terminal settings before and after each exit. The [shared-entry test](../tests/execute.test.ts) checks the order of stream and tool events and opens the saved session as soon as the final event arrives. The existing suite passed 53 tests before this change; the added checks raise the full suite to 59 tests with no skips when tmux and the sandbox are available.

| Check | Evidence |
|---|---|
| Three turns from a directory outside the workspace | The captured requests include the exact multiline Chinese prompt and the earlier turn and tool result. The screen shows Markdown, a fenced code block and the expected text after a resize. |
| Sessions and model selection | The provider receives the saved session ID and prior conversation after explicit confirmation. A new session receives a single user message. `/resume` and restart restore the selected model, projected transcript and recorded token count. |
| Tools and usage | The screen shows one status row per call. A read succeeds, an unavailable write is denied, and a missing file fails. A two-call turn shows 12 tokens from two six-token responses. |
| Compaction | A 4,096-token window forces one summary. The next reply and following turn include that summary. The test verifies a single saved compaction entry and separate token counts for the two turns. |
| Failure, cancellation and contention | A provider failure leaves one failed request. Esc and Ctrl+C cancel unfinished streams. The draft stays local while a turn holds the lock. Another client sees the latest history when it next sends, and a changed provider requires reopening the session. The seeded file keeps its authorized contents after the later refusal. |
| Terminal restoration | The shell compares `stty -g` before and after `/exit`, idle Ctrl+C, SIGTERM and an uncaught exception in a tmux pane. |

### Live OpenCode Go run

Set `OPENCODE_GO_API_KEY` and run `node --test tests/chat.live.ts`. The [live test](../tests/chat.live.ts) creates two synthetic Markdown records in an isolated workspace and runs `opencode-go/deepseek-v4.1-flash` in tmux. The test deletes both records before asking the model to recall their values and then asks again after restarting from a different directory. `strace`, when installed, checks both launches for Pi executable or profile access. The default `npm test` uses scripted providers.

On 2026-12-27, the live run completed four turns using six model requests and two successful reads. The model recalled `MAPLE-2046` and `北岸组` after deletion and restart. The saved turns recorded 1,146, 1,458, 862 and 901 tokens. Both of the traced launches finished without accessing a Pi profile or executable, and both shells recovered their original terminal modes.

The live run exercised one provider and one Linux terminal setup. The small-context, forced-failure and contention checks use the scripted provider. Long unattended operation, other terminal emulators and an input method that composes Chinese characters interactively remain unverified.

## Reporting results

Record the task, starting data and code, model and runtime, tools, permissions, actions, observed result, and how someone can check it. Report skipped, failed, and interrupted trials. Use sample or sanitized records in shared reports; keep the user's personal sources and credentials private.

For a failure, keep the incident and its regression evidence in the [postmortems](../postmortem/README.md). The [engineering guide](engineering.md) defines the checks for changes to shared logic, background work, and persisted state.

A mock-up demonstrates an interaction, not an implemented capability. A successful trial demonstrates only the tested setup. Repeat comparable trials before interpreting differences as improvements.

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
