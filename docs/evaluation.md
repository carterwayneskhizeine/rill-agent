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

## Project instruction and Skill checks

Run `node --test tests/resources.test.ts tests/resources-cli.test.ts tests/chat-resources.test.ts`. The [resource unit tests](../tests/resources.test.ts) cover the shared loader directly. The [headless checks](../tests/resources-cli.test.ts) start a fresh `rill model` process against the scripted provider in [resources-fetch.ts](../tests/resources-fetch.ts), which records the real request bodies and tools to a temporary file. The [terminal checks](../tests/chat-resources.test.ts) drive `rill chat` in tmux with the same provider and inspect the screen and saved session files.

| Check | Evidence |
|---|---|
| Trust and reload | Without `--trust-project`, `AGENTS.md` and project Skills are absent from requests; `CLAUDE.md` is loaded only when `AGENTS.md` is absent. Editing the file changes the next request. A restored session reloads current files and never restores an old instruction or grant. Oversized instructions keep only the first 32 KiB with a notice; links, hard links, non-regular files, NUL bytes and invalid UTF-8 are rejected. |
| Discovery and validation | Project Skills require trust; extra directories from `RILL_SKILLS_DIRS` and user `~/.agents/skills` follow the documented order. Duplicate names report the winner, and hidden entries, `node_modules`, links, binaries, broken frontmatter and nested scanning beyond the depth limit stay out of the catalog. `~/.pi` and its Skills are never read. |
| Progressive disclosure | The first request carries only each Skill's name, description and source, with no body or bundled file. Calling the `skill` tool returns the selected body and a bounded resource list; a resource read returns only the requested file. A plain conversation loads no body, and repeating an already loaded body returns a short reminder instead of duplicating it. |
| Selection and stale files | `/skills` shows instructions, source paths, skipped project Skills and diagnostics. `/skill NAME` marks the next turn in the footer. A deleted or invalidated Skill is refused before a model request, clears the draft selection and restores the draft. Changing session with `/new` or `/resume` reloads the catalog; an old saved Skill tool result does not reactivate that Skill or grant permission. |
| Permissions stay fixed | Project instructions and Skills that demand writes or commands still receive read-only requests where no `--allow-write` or `--allow-bash` was given; blocked `write` and `bash` results are `Denied` and no file changes. Resource paths with `..`, absolute paths, links, oversized files and invalid UTF-8 are refused. Bundled scripts never run unless their exact command is authorized. |
| Context, compaction and cancellation | Current project instructions and a manually selected Skill body stay in the system prompt, not in saved historical turns or the summary request. They count toward the context budget; a long instruction file or selected Skill produces the budget refusal, while an unselected Skill contributes only metadata. Cancelling a selected-Skill turn clears the selection, saves the aborted outcome once and leaves later turns without that body. |
| Historical Skill results and replaced ancestors | A prior Skill body and bundled resource stay in the local transcript but are replaced with a notice in subsequent model and summary requests. Swapping a discovered Skill ancestor for a symlink cannot read the outside Skill or its resources. |
| Module boundary | `rill model` and `rill chat` call the same loader and Skill tool in `packages/agent`. Child traces contain no `~/.pi` open and no Pi executable launch. |

These checks are scripted or unit-level. The model choosing among two synthetic Skills in a real conversation is covered by the live resource run below.

## Interactive terminal checks

Run `npm test` on Linux with tmux and Bubblewrap. The [pseudo-terminal tests](../tests/chat.test.ts) drive the absolute launcher path and check screen contents, provider requests, session entries, and terminal settings before and after each exit. The [workspace and interface tests](../tests/chat-work.test.ts) cover the Phase 2 terminal refinements through the same entry point. The [resource terminal tests](../tests/chat-resources.test.ts) cover instructions, `/skills`, `/skill`, auto-loaded Skill details, cancellation, compaction and session switching. The [unit checks](../tests/interface.test.ts) cover brand, status helpers, shared context limits and the suggestion request. The [shared-entry test](../tests/execute.test.ts) checks the order of stream and tool events and opens the saved session as soon as the final event arrives.

On 2026-12-27, `npm test` passed all 92 tests with no skips when tmux and Bubblewrap were available: the 75 existing tests plus 17 new checks. `npm run typecheck` and `bash scripts/check` passed as well.

| Check | Evidence |
|---|---|
| Startup and input | A wide terminal shows the block mark, package version, shortcuts and footer. A 34-column terminal switches to the compact mark. `NO_COLOR` and `TERM=screen` stay plain. Chinese and mixed-language prompts reach the provider and render correctly. |
| Footer truth | The footer shows the home-shortened workspace path, git branch, `detached @commit` and no branch outside git, launch permissions and allowed commands, session ID, model, supported reasoning levels, tools, suggestion state, the current project-instruction state, Skill count and any selected Skill. It never shows a broader permission such as full access. |
| Context budget | The footer shows context-window and input-budget percentages separately using the shared estimate. Compaction raises the remaining percentages; `/new` resets them; a model switch recalculates them for the new model; restore matches the saved conversation. Unknown model metadata produces `unknown`. |
| Suggestions appear and fill | After a clean turn, one extra request carries only recent user and assistant text, no tools, bounded input and output, and a separate session ID. Tab fills the editor without sending; the text stays editable, and a saved session records no suggestion until a prompt is sent. |
| Suggestion priority and off switches | Typing hides the suggestion. Slash completion and selectors receive Tab while visible. `/suggestions status` reports request and token counts; `/suggestions off`, `/suggestions on` and `--no-suggestions` control requests. |
| Suggestion failures and stale results | Error, timeout, overlong, control-character, tool-call and duplicate answers stay silent and change no file. New turns, session switches and model switches discard late answers and reject them by session and turn ID. The session lock is free while a suggestion is pending. |
| Workspace actions | In a git workspace, an authorized turn edits `sample.txt` through the edit tool and runs the exact `node check.mjs` command. The test reads the saved file and reruns the checker independently, then confirms the saved tool results and exit code. |
| Restart without grants | A new process resumes the same session without grant flags. The footer is `Read-only` with `Tools: echo, read`, restored history shows the earlier edit and check, and attempts to use write and Bash produce `Denied` without changing the file. |
| Failure and cancellation outcomes | A failing exact command shows `Failed (exit 7)`, an unapproved command shows `Denied`, and a provider failure after a successful write is reported without repeating the write. Cancelling after a write also keeps the completed file once. |
| Idle Ctrl+C | Ctrl+C during an active turn cancels and restores the prompt. Ctrl+C at idle shows `Ctrl+C cancels a running turn. Use /exit to leave chat.` and leaves chat open; `/exit` closes it. |
| Existing interface | `rill model`, sessions, compaction, provider switches and the original terminal tests keep their behavior and request counts. |

### Live OpenCode Go runs

Set `OPENCODE_GO_API_KEY` and run `node --test tests/chat.live.ts`. Both live tests use a temporary synthetic workspace and home, a real tmux terminal and `opencode-go/deepseek-v4.1-flash`. `strace`, when installed, checks each launch for Pi executable or profile access. The default `npm test` uses scripted providers.

The [recall test](../tests/chat.live.ts) creates two synthetic Markdown records, reads them, deletes them and then recalls their values before and after restart. On 2026-12-27 it completed four turns with six model requests and two successful reads. The saved turns recorded 1,088, 1,322, 772 and 856 tokens in 17.8 seconds. Both traced launches finished without accessing a Pi profile or executable, and both shells recovered their original terminal modes.

The [workspace and suggestion test](../tests/chat.live.ts) starts chat with `--allow-write --allow-bash 'node check.mjs'`, asks the model to edit `sample.txt` from blue to green and run the check, then accepts the suggested next message into the editor without sending it. It turns suggestions off, asks a follow-up question, exits, and resumes the same session without grants in a new process. The resumed prompts ask for write and Bash use; the model reports those tools unavailable, no new file appears, and the sample stays green. Independent Node runs print `check-ok` after both phases.

On 2026-12-27 the workspace test completed in 21.6 seconds. The first process used five main model calls across two turns (four calls and three tool calls in 6,038 ms, then one call in 1,023 ms), saving 5,243 and 1,404 tokens. One suggestion request used 443 tokens (156 input, 287 output) in 2,272 ms; it was never added to the session, whose five assistant messages match the five main model calls and whose user messages are exactly the two prompts entered. The resumed process made two model calls in 3,737 ms and 1,103 ms, saving 963 and 1,028 tokens without calling write or Bash. Both traced launches avoided a Pi profile or executable, terminal modes were restored, and one session file held all four turns. The scripted restart test covers explicit write and Bash tool calls that the harness refuses after restart; the live model chose to explain that the tools were absent from its declarations instead.

The [project-instruction and Skill live test](../tests/resources.live.ts) uses a temporary synthetic project and home with `opencode-go/deepseek-v4.1-flash`. Its two project Skills are a status report with a `references/format.md` file and a meeting-notes procedure; it also adds one user Skill and a decoy `~/.pi` Skill that must never load. The test preloads [resources-live-fetch.ts](../tests/resources-live-fetch.ts) to record each actual request body and runs under `strace` to check file and process access.

The live sequence makes three turns: the first asks for a status report, so the model must follow `AGENTS.md`, load only the status-report Skill and its `references/format.md`, and write `report.txt` with the exact expected contents; the second edits `AGENTS.md` and resumes the same session, confirming the next request has the new rule; the third edits the rule again and resumes without `--allow-write`, confirming the model can read the current rule and the existing report but has only read tools. Request inspection confirms the initial request contains Skill metadata but no bodies, later requests contain only the selected body and resource, the system message carries the current rule and not the old one, and saved session entries contain no system message, project instruction or metadata. On 2026-12-27 it passed with three traced processes, seven model requests and seven logged request records, five tool calls, 13,074 total tokens (6,408 input, 522 output, 6,144 cached read), per-turn elapsed times of 6,067 ms, 1,748 ms and 2,690 ms (10,505 ms in total), and 18,709 ms wall time. All traced launches avoided the real home's `.agents` and `.pi` paths, the temporary decoy `.pi`, and any Pi executable. The temporary project and home are deleted after the run; no real private knowledge base was read or uploaded.

In the third live turn the model initially repeated the previous rule token in its reply even though request inspection showed the system message already contained the updated rule. Naming the rule change in the prompt and asking the model to read `AGENTS.md` produced the expected reply; the saved session still had the current rule only. This is a model-following limitation, not a reload failure.

These live runs exercise one provider and one Linux terminal setup. The resource live test uses headless `rill model`; the TUI resource behavior is covered by the scripted tmux tests above. The small-context, forced-failure, contention and denial checks use the scripted provider. Reasoning models can spend part of a suggestion's output allowance on reasoning or hit its timeout, in which case no suggestion appears. Long unattended operation, other terminal emulators and an input method that composes Chinese characters interactively remain unverified.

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
