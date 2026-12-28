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

Run `node --test packages/agent/test/session.test.ts`. The [session tests](../packages/agent/test/session.test.ts) start a new terminal process for each turn. The [scripted provider](../packages/ai/test/model-fetch.ts) captures synthetic messages, tool declarations and output limits in a temporary directory. Check the actual payload after a model switch, after a read and after a second compaction. A failed or cancelled summary must produce no reply request. An unanswered prompt must stay out of the next turn.

For a live check, use a temporary home and a synthetic release code in an early message with repeated filler. Have the model read a color from a temporary file in a later turn. Remove the file and resume with an [8,192-token window](cli.md#context-and-compaction) and no workspace. Ask for both values, then restart and ask again. Inspect the saved summary, original message and final reply. Report estimates separately from provider usage, including cached tokens.

## MCP checks

Run `node --test packages/cli/test/mcp.test.ts` on Linux with tmux. The [tests](../packages/cli/test/mcp.test.ts) use a [synthetic server](../packages/cli/test/mcp-server.ts) over real pipes and a scripted provider that records outgoing requests.

- Verify that an omitted or invalid configuration starts no child. Check the child’s environment keys, working directory and literal arguments. Edit the config during chat and check that the original launch grants still apply.
- Inspect both pages, aliases, optional arguments and paired call IDs. Refuse unlisted tools, malformed arguments, oversized calls, unsupported declarations and excessive discovery. Check that reverse requests for sampling, roots, elicitation and permissions receive method-not-found replies.
- Force a small context window before and after dispatch. Check error results, omitted resource links, truncation, broken messages, startup failure, timeout and lost replies. After the server writes once and exits without replying, resume without grants and check that the ledger still contains one entry.
- Drive `/mcp`, interrupt a running tool with Ctrl+C, check that the server PID is gone and send another prompt. Switch conversations and exit, checking terminal restoration.

With `OPENCODE_GO_API_KEY` set and `strace` installed, run `node --test packages/cli/test/mcp.live.ts`. The [live test](../packages/cli/test/mcp.live.ts) uses `rill model` and a temporary home. It logs provider requests and server calls separately. On 2026-12-27, `opencode-go/deepseek-v4.1-flash` chose the lookup and record operations from the task description. The test verified the synthetic ledger contained exactly `LIME-831` followed by a newline, and the model returned receipt `R-914`.

| Turn | Requests | Server calls | Tokens including cache reads | Turn time |
|---|---:|---|---:|---:|
| Look up P7 and record its code | 3 | lookup, record | 1,799 | 5,434 ms |
| Interrupt after the server receives the call | 1 | wait, outcome unknown | 620 | 3,071 ms |
| Resume without MCP and recall the receipt | 1 | none | 617 | 1,164 ms |

All five request records matched the turn counts. The first launch trace showed no Pi profile access or Pi executable. The interrupted launch exited with 130. The test checked server exit after each launch and verified only `echo` remained on resume. The ledger stayed unchanged. This trial covers one model and local synthetic operations. The MCP TUI checks use a scripted provider. No remote server, personal records or production service was used for the tool operations.

## Project instruction and Skill checks

Run `node --test packages/agent/test/resources.test.ts packages/cli/test/resources-cli.test.ts packages/cli/test/chat-resources.test.ts`. The [resource unit tests](../packages/agent/test/resources.test.ts) cover the shared loader directly. The [headless checks](../packages/cli/test/resources-cli.test.ts) start a fresh `rill model` process against the scripted provider in [resources-fetch.ts](../packages/cli/test/resources-fetch.ts), which records the real request bodies and tools to a temporary file. The [terminal checks](../packages/cli/test/chat-resources.test.ts) drive `rill chat` in tmux with the same provider and inspect the screen and saved session files.

| Check | Evidence |
|---|---|
| Trust and reload | Without `--trust-project`, `AGENTS.md` and project Skills are absent from requests; `CLAUDE.md` is loaded only when `AGENTS.md` is absent. Editing the file changes the next request. A restored session reloads current files and never restores an old instruction or grant. Oversized instructions keep only the first 32 KiB with a notice; links, hard links, non-regular files, NUL bytes and invalid UTF-8 are rejected. |
| Discovery and validation | Project Skills require trust; extra directories from `RILL_SKILLS_DIRS` and user `~/.agents/skills` follow the documented order. Duplicate names report the winner, and hidden entries, `node_modules`, links, binaries, broken frontmatter and nested scanning beyond the depth limit stay out of the catalog. `~/.pi` and its Skills are never read. |
| Progressive disclosure | The first request carries only each Skill's name, description and source, with no body or bundled file. Calling the `skill` tool returns the selected body and a bounded resource list; a resource read returns only the requested file. A plain conversation loads no body, and repeating an already loaded body returns a short reminder instead of duplicating it. |
| Selection and stale files | `/skills` shows instructions, source paths, skipped project Skills and diagnostics. `/skill NAME` marks the selection in `/status`. A deleted or invalidated Skill is refused before a model request, clears the draft selection and restores the draft. Changing session with `/new` or `/resume` reloads the catalog; an old saved Skill tool result does not reactivate that Skill or grant permission. |
| Permissions stay fixed | Project instructions and Skills that demand writes or commands still receive read-only requests where no `--allow-write` or `--allow-bash` was given; blocked `write` and `bash` results are `Denied` and no file changes. Resource paths with `..`, absolute paths, links, oversized files and invalid UTF-8 are refused. Bundled scripts never run unless their exact command is authorized. |
| Context, compaction and cancellation | Current project instructions and a manually selected Skill body stay in the system prompt, not in saved historical turns or the summary request. They count toward the context budget; a long instruction file or selected Skill produces the budget refusal, while an unselected Skill contributes only metadata. Cancelling a selected-Skill turn clears the selection, saves the aborted outcome once and leaves later turns without that body. |
| Historical Skill results and replaced ancestors | A prior Skill body and bundled resource stay in the local transcript but are replaced with a notice in subsequent model and summary requests. Swapping a discovered Skill ancestor for a symlink cannot read the outside Skill or its resources. |
| Module boundary | `rill model` and `rill chat` call the same loader and Skill tool in `packages/agent`. With one Skill, discovery, a body call and a resource call each open `SKILL.md` once. Child traces contain no `~/.pi` open and no Pi executable launch. |

These checks are scripted or unit-level. The model choosing among two synthetic Skills in a real conversation is covered by the live resource run below.

## Interactive terminal checks

Run `npm test` on Linux with tmux and Bubblewrap. The [pseudo-terminal tests](../packages/cli/test/chat.test.ts) drive the absolute launcher path and check screen contents, provider requests, session entries, and terminal settings before and after each exit. The [workspace and interface tests](../packages/cli/test/chat-work.test.ts) cover the Phase 2 terminal refinements through the same entry point. The [resource terminal tests](../packages/cli/test/chat-resources.test.ts) cover instructions, `/skills`, `/skill`, auto-loaded Skill details, cancellation, compaction and session switching. The [unit checks](../packages/agent/test/interface.test.ts) cover brand, status helpers, shared context limits and the suggestion request. The [shared-entry test](../packages/agent/test/execute.test.ts) checks the order of stream and tool events and opens the saved session as soon as the final event arrives.

On 2026-12-27, `npm test` passed all 92 tests with no skips when tmux and Bubblewrap were available: the 75 existing tests plus 17 new checks. `npm run typecheck` and `bash scripts/check` passed as well.

| Check | Evidence |
|---|---|
| Startup and input | A wide terminal shows the block mark, package version, shortcuts and footer. A 34-column terminal switches to the compact mark. `NO_COLOR` and `TERM=screen` stay plain. Chinese and mixed-language prompts reach the provider and render correctly. |
| Footer truth | The footer shows the home-shortened workspace path, branch when it fits, launch grants, model display name, Effort and available input budget. `/status` shows exact Bash commands, IDs and other details. |
| Context budget | The footer shows the input-budget percentage using the shared estimate. `/status` also shows the context-window percentage. Compaction raises the remaining percentages; `/new` resets them; a model switch recalculates them for the new model; restore matches the saved conversation. Unknown model metadata produces `unknown`. |
| Suggestions appear and fill | After a clean turn, one extra request carries only recent user and assistant text, no tools, bounded input and output, and a separate session ID. Tab fills the editor without sending; the text stays editable, and a saved session records no suggestion until a prompt is sent. |
| Suggestion priority and off switches | Typing hides the suggestion. Slash completion and selectors receive Tab while visible. `/suggestions status` reports request and token counts; `/suggestions off`, `/suggestions on` and `--no-suggestions` control requests. |
| Suggestion failures and stale results | Error, timeout, overlong, control-character, tool-call and duplicate answers stay silent and change no file. New turns, session switches and model switches discard late answers and reject them by session and turn ID. The session lock is free while a suggestion is pending. |
| Workspace actions | In a git workspace, an authorized turn edits `sample.txt` through the edit tool and runs the exact `node check.mjs` command. The test reads the saved file and reruns the checker independently, then confirms the saved tool results and exit code. |
| Restart without grants | A new process resumes the same session without grant flags. The footer is `Read-only`, `/status` shows `Tools: echo, read`, restored history shows the earlier edit and check, and attempts to use write and Bash produce `Denied` without changing the file. |
| Failure and cancellation outcomes | A failing exact command shows `Failed (exit 7)`, an unapproved command shows `Denied`, and a provider failure after a successful write is reported without repeating the write. Cancelling after a write also keeps the completed file once. |
| Idle Ctrl+C | Ctrl+C during an active turn cancels and restores the prompt. Ctrl+C at idle shows `Ctrl+C cancels a running turn. Use /exit to leave chat.` and leaves chat open; `/exit` closes it. |
| Existing interface | `rill model`, sessions, compaction, provider switches and the original terminal tests keep their behavior and request counts. |

### Phone width and provider checks

Run `node --test packages/cli/test/providers.test.ts` with tmux. The [tests](../packages/cli/test/providers.test.ts) resize one conversation to 40, 60, 80 and 120 columns, wait for the editor borders to match the new width and inspect the pane with and without ANSI attributes. Check the white background, resets, mixed Chinese and emoji, long Skill descriptions, compact footer, repeated reads and shell restoration. The plain runs set `NO_COLOR` and `TERM=dumb` separately.

The [scripted provider](../packages/cli/test/chat-fetch.ts) checks synthetic authorization headers and rejects a key in a request body. The test checks the captured reasoning field in both clients, the resolved workspace in the system message, session files, provider replacement and removal, environment fallback, restart, permissions, lock contention and unsafe files. The [Bash](../packages/tools/test/tools.test.ts) and [MCP](../packages/cli/test/mcp.test.ts) checks inspect child environments. The original streaming test now waits for `Ready` before inspecting the saved ID because usage arrives before the session commit.

On 2026-12-28, a Linux tmux trial used `opencode-go/deepseek-v4.1-flash` with suggestions disabled. A temporary project contained only a README with the synthetic project name Maple-72. After `/thinking high`, a Chinese request to inspect the current project and read the README produced one successful read and the answer `Maple-72`. The footer showed high and 1,192 turn tokens. The same conversation redrew at all four widths. Both [live chat tests](../packages/cli/test/chat.live.ts) also passed, including restart, file editing, Bash verification, suggestion generation and removal of earlier grants. This trial used the configured environment key. Local login used synthetic keys. A physical Android keyboard, Termux and an SSH connection remain untested.

The [transcript test](../packages/cli/test/chat.test.ts) holds back the final answer while a click exposes two scripted thinking deltas. At each width it checks the collapsed label, separate read and edit blocks, removed and added lines, and the expanded read tail. The 40-column pane wraps the range onto a second line and shows eight omitted lines. Page Up exposes the read preview after resizing to 18 rows. Page Down returns to the editor. Replay shows the original result after the file changes and makes no additional requests. The [loop test](../packages/agent/test/agent-loop.test.ts) finishes ten distinct simulated reads in eleven requests. The [session test](../packages/agent/test/session.test.ts) counts a summary against an explicit four-request budget.

### Live OpenCode Go runs

With the same provider key, run `node --test packages/cli/test/thinking.live.ts` to inspect request settings, visible event counts, saved levels and usage without printing the thinking content. On 2026-12-28, Flash V4.1 sent `thinking.type=enabled` and `reasoning_effort=high`. Pi delivered four thinking deltas and one visible block, with 26 reasoning tokens among 28 output tokens. A repeat with the same high setting and prompt returned no thinking deltas and zero reasoning tokens. The catalog excludes `off` for that model. DeepSeek V4 Pro sent `thinking.type=disabled` without an effort field and returned zero thinking deltas and zero reasoning tokens. The [provider tests](../packages/cli/test/providers.test.ts) cover an unsupported model and a high request without visible thinking.

Set `OPENCODE_GO_API_KEY` and run `node --test packages/cli/test/chat.live.ts`. Both live tests use a temporary synthetic workspace and home, a real tmux terminal and `opencode-go/deepseek-v4.1-flash`. `strace`, when installed, checks each launch for Pi executable or profile access. The default `npm test` uses scripted providers.

On 2026-12-28 all 114 default checks and all three live chat and reasoning checks passed in the final runs. One earlier live attempt ran the check before editing. Bash exited with code 1. Rill retained the failure and skipped the suggestion even after the subsequent edit and check succeeded. On another run, extra messages pushed the saved edit above the 30-row viewport. The live workspace test uses 60 rows to check both tool blocks together. The scripted test checks scrolling at 18 rows.

The [recall test](../packages/cli/test/chat.live.ts) creates two synthetic Markdown records, reads them, deletes them and then recalls their values before and after restart. On 2026-12-27 it completed four turns with six model requests and two successful reads. The saved turns recorded 1,088, 1,322, 772 and 856 tokens in 17.8 seconds. Both traced launches finished without accessing a Pi profile or executable, and both shells recovered their original terminal modes.

The [workspace and suggestion test](../packages/cli/test/chat.live.ts) starts chat with `--allow-write --allow-bash 'node check.mjs'`, asks the model to edit `sample.txt` from blue to green and run the check, then accepts the suggested next message into the editor without sending it. It turns suggestions off, asks a follow-up question, exits, and resumes the same session without grants in a new process. The resumed prompts ask for write and Bash use; the model reports those tools unavailable, no new file appears, and the sample stays green. Independent Node runs print `check-ok` after both phases.

On 2026-12-27 the workspace test completed in 21.6 seconds. The first process used five main model calls across two turns (four calls and three tool calls in 6,038 ms, then one call in 1,023 ms), saving 5,243 and 1,404 tokens. One suggestion request used 443 tokens (156 input, 287 output) in 2,272 ms; it was never added to the session, whose five assistant messages match the five main model calls and whose user messages are exactly the two prompts entered. The resumed process made two model calls in 3,737 ms and 1,103 ms, saving 963 and 1,028 tokens without calling write or Bash. Both traced launches avoided a Pi profile or executable, terminal modes were restored, and one session file held all four turns. The scripted restart test covers explicit write and Bash tool calls that the harness refuses after restart; the live model chose to explain that the tools were absent from its declarations instead.

With `OPENCODE_GO_API_KEY` set, run `node --test packages/cli/test/resources.live.ts`. The [project-instruction and Skill live test](../packages/cli/test/resources.live.ts) uses a temporary synthetic project and home with `opencode-go/deepseek-v4.1-flash`. Its two project Skills are a status report with a `references/format.md` file and a meeting-notes procedure; it also adds one user Skill and a decoy `~/.pi` Skill that must never load. The test preloads [resources-live-fetch.ts](../packages/cli/test/resources-live-fetch.ts) to record each actual request body and runs under `strace` to check file and process access.

Neither the user prompt nor the project rules name the Skill. The model must choose `status-report`, read `references/format.md` through the Skill tool and write the expected two lines to `report.txt`. Two restarts change the project rule and the last removes write access. The test checks the recorded requests for metadata alone at first, the requested body and resource during the task, and omission of those earlier Skill results from tool messages on resume. It checks the report on disk and the saved session separately.

On 2026-12-27 the three turns took 6,180 ms, 1,658 ms and 2,532 ms (10,370 ms total, 18,337 ms wall time). The provider received seven logged requests and reported 13,638 tokens (6,500 input, 738 output and 6,400 cache reads). Five tool calls succeeded. Traces of all three launches showed no access to the real home's `.agents` or `.pi`, the temporary decoy `.pi` or a Pi executable. The test removes the temporary project and home after the run.

These live runs exercise one provider and one Linux terminal setup. The resource live test uses headless `rill model`; the TUI resource behavior is covered by the scripted tmux tests above. The small-context, forced-failure, contention and denial checks use the scripted provider. Reasoning models can spend part of a suggestion's output allowance on reasoning or hit its timeout, in which case no suggestion appears. Long unattended operation, other terminal emulators and an input method that composes Chinese characters interactively remain unverified.

## Task checks

Run `node --test packages/agent/test/task-store.test.ts packages/cli/test/task.test.ts packages/cli/test/task-owner.test.ts`; `npm test` includes them. The [store tests](../packages/agent/test/task-store.test.ts) call the store functions in the process with a temporary home: no model, no tool, no child process. The [launcher tests](../packages/cli/test/task.test.ts) start the real `./rill task` with a temporary home, a synthetic workspace and the [task preload](../packages/cli/test/task-fetch.ts). The preload installs a [scripted provider](../packages/cli/test/task-provider.ts) that logs each model request and its prompt, can hold a request open and can kill the process with SIGKILL at a chosen point of a file write. The [ownership test](../packages/cli/test/task-owner.test.ts) runs one attempt in the process and takes the task over while a model reply is pending.

| Check | Evidence |
|---|---|
| Saved across processes | `create` saves one file with mode 600. `list` and `show` read the same task from new processes. |
| Repeated submission | The same goal, workspace and check return the same task and one file. The same request ID with other content, an invalid request ID, a `--expect` value without `=`, or a value the record cannot hold exits with 2 and writes nothing. A task without a workspace belongs to the directory it was created in: the same goal in another directory is another task, and `show` prints that directory. |
| A complete run | `run` exits 0 with state `complete`. The record holds the session ID, the passed check and the turn summary, and the session file exists under that ID. |
| `run` and `resume` by state | `resume` on a `pending` task and `run` on an `interrupted` or `complete` task exit with 2 and write nothing. The prompt of a resumed attempt describes the earlier attempts and not the one it starts. |
| One owner | While one process holds the task, a second `run` exits 2 with "running in another process". Twenty concurrent claims of one task succeed once. |
| Cancel | A pending task is `cancelled` at once in a new process. A running task's process exits 130 after `cancel`, and a new process shows `cancelled`. |
| Killed before the write | SIGKILL during the first model request leaves `interrupted`, no recorded change and no file. |
| Killed between the intent record and the rename | The file is unchanged. `resume` records the change as not applied and removes the temporary file; the next attempt completes the task. |
| Killed between the rename and the saved record | The file holds the intended content. `resume` records the change as applied and reports `complete` with "verified after the process exited", without a model request. |
| File changed during the lock wait | A test marker confirms that `resume` has reached the session lock left by SIGKILL. The test writes different content at that point. The command exits 1 with `unknown`, its file check fails, and the repaired session reports the same uncertainty. A second resume without acceptance leaves the new content and sends no model request. |
| Competing resumes and cancellation | Two waiting resumes of one interrupted task produce one new attempt and one refusal. Cancelling a failed task while its resume waits leaves the cancelled record intact, with no new attempt or model request. |
| Unreadable files | An unreadable current target records `unknown` with a null observation. With unreadable earlier content, a readable nonmatching file records `unknown` with its hash, and an intended hash match records `applied`. An absent file that was absent before and a file that matches the known earlier hash each record `not-applied`. `list` and `show` read all of these records. |
| Killed after the saved record, before the tool result reached the session | The file holds the intended content. `resume` repairs the session with a result that says the write was applied, and completes the task without a model request. |
| Killed after the turn, before the outcome record | The change is recorded as saved. `resume` passes the check on the files as they are and completes without a model request. |
| Conflicting evidence | Another program changes the file after the crash. `resume` records the change as unknown, exits 1 and leaves that content. A repeated `resume` ends the same way; with `--accept-unknown` the next attempt completes the task. When the intended content is restored before the second `resume`, the change is recorded as applied and the task still stays `unknown` until `--accept-unknown` is given. |
| An MCP call cut short | SIGKILL while the server holds a call leaves the call recorded as started and never as ended. `resume` ends `unknown`. |
| An MCP call skipped in a batch | A write outside the workspace fails, so the MCP call after it in the same batch is skipped. The task has no check, so it ends `unverified` with the turn's error in the reason; the MCP call leaves no record, the session holds one result for each call and the task file stays readable. |
| A tool error the model works around | The model reads the target before it exists and receives the error, then writes the file. With `--expect`, the task ends `complete`; without a check, the same turn ends `unverified`. The session holds the failed read. |
| An MCP call that times out | A scripted call to a server that never answers times out. The task ends `unknown` whatever the check says, the call is recorded as unknown, and `resume` keeps the outcome without a new attempt until `--accept-unknown` is given. |
| An old attempt cannot overwrite a newer one | A process stopped between its turn and its outcome record is taken over by `resume`. Its late appends are refused and the task file stays byte-identical. |
| An old attempt cannot fork the session | A process stopped during its turn is taken over. The session that the `resume` continued stays one chain with one result per tool call, a new process can open it, and the stopped process leaves the new owner's session lock in place when it exits. |
| Grants are given again | `resume` without `--allow-write` leaves the scripted write denied and the file unchanged. `resume` without `--model` uses the `RILL_MODEL` model, not the one saved in the session it continues. |
| A session without a file | An attempt that recorded its session ID but exited before the session's first entry is resumed with a new session instead of an error. |
| Damaged and old files | Garbage appended to the record is reported as damaged and `list` marks the task `damaged` with its path and the reason; the bytes do not change. Formats 0 and 2 are refused with their bytes unchanged. With a stand-in upgrade, an older file is upgraded when read and rewritten at the first append, and the original bytes are kept as a `.v0` backup. A failing upgrade, an upgrade with an invalid result or a backup with other content leaves the file as it was. |
| Records that cannot be read are never written | A record the reader would refuse is rejected before anything reaches the file. |
| An incomplete final record | A record cut inside a multi-byte character is reported as incomplete by the reader, and by `create` for the same request ID, while another task can still be created. The next writer copies the incomplete bytes beside the task file, removes them from the file and appends after the last complete record. A complete record with bytes that are not text, and a file with no complete record, are left as they are. |
| A record write that fails | The [shared-entry test](../packages/agent/test/execute.test.ts) checks that a failed task-record write ends the turn with its reason and leaves one result in the session for each call, and that a call the record check refused gets that reason as its result. |
| Existing behavior | The [tool tests](../packages/tools/test/tools.test.ts) check that the write hooks run before the file changes with the earlier content, and after the read-back, and that a failed edit runs only the first. The [shared-entry test](../packages/agent/test/execute.test.ts) checks that the session check runs before each session write and that its refusal leaves the session as it was. |

The launcher checks use a scripted provider. The matching and changed file cases after a rename both let the session lock from SIGKILL expire on its own. Other cases can age the lock to shorten the test. Process liveness is read from this machine's Linux kernel, so other operating systems, a shared home on a network file system and a PID namespace remain unverified.

With `OPENCODE_GO_API_KEY` set, run `node --test packages/cli/test/task.live.ts`. The [live task test](../packages/cli/test/task.live.ts) saves one synthetic file task with `opencode-go/deepseek-v4.1-flash` in a temporary home and workspace, with an `--expect` check. It reads the result file itself after the run. On 2026-12-28 the run exited 0 with state `complete`. In the recorded runs the model used 2 or 3 requests and 1 or 2 tool calls; the last run used 3 requests and 2 tool calls, 4,186 tokens and 12.4 seconds. The file held exactly the expected three lines, and the record linked the session and the turn summary. The [terminal example](cli.md#example) completed with exit status 0 in one run with the default `deepseek/deepseek-flash`, after 3 model requests and 2 tool calls. A copy of that task interrupted with Ctrl+C before its first reply resumed with a second attempt and completed: the model's first read failed because the file did not exist yet, it wrote the file next, and the check passed. A few runs on synthetic tasks do not show how a model behaves on other tasks.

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

### Release task

On 2026-12-27 the Step 4 checkout passed all 104 scripted tests. With `OPENCODE_GO_API_KEY` set, run `node --test packages/cli/test/context.live.ts` and then `RILL_HISTORY=1 node --test packages/cli/test/context.live.ts`. To repeat the control, run the first command with the same [test](../packages/cli/test/context.live.ts) and [request logger](../packages/cli/test/resources-live-fetch.ts) copied into a clean Step 4 checkout. The control used d26e8d8. All runs use `opencode-go/deepseek-v4.1-flash`, a temporary home and eight separate CLI processes. The second command enables lookup only for the final process.

The local MCP server writes once and exits without replying. The next turn forbids fast mode because relay K71 loses receipts and reports a failed legacy probe. Each file read uses a 24,000-token window. The test changes the last code after 6,100 repetitions of a word and requests a fresh read. A 16,800-token window on each following turn forces a summary. The test compares the replies with red, gold and pink, checks three saved summaries, changes the code to jade and checks the final edit against `safe-jade`. It checks the server log and ledger for exactly one effect even though the operation remains available. The probe is a reported failure, not an executable tool. The test checks the explanation for the decision, probe and ledger. With lookup enabled it also checks the search, original ID and returned user text.

| Run | Task | Model calls | Tool calls | Input | Output | Cache read | Cache write | Total tokens | Turn ms | Wall ms |
|---|---|---:|---:|---:|---:|---:|---:|---:|---:|---:|
| Step 4 | Pass | 17 | 8 | 28,869 | 4,425 | 18,688 | 0 | 51,982 | 42,050 | 54,511 |
| Shorter summaries | Pass | 17 | 8 | 25,566 | 4,046 | 19,712 | 0 | 49,324 | 39,915 | 53,296 |
| Final turn with lookup | Pass | 18 | 9 | 26,943 | 4,708 | 19,328 | 0 | 50,979 | 44,659 | 58,583 |

The totals include the failed MCP call and all three summary requests. Turn time sums the CLI reports. Wall time includes process restarts. Summary time approximates the interval from the summary HTTP request to the following reply request. Recovery covers the entire final turn, including the current file check and edit.

| Run and stage | Model / tool calls | Input | Output | Cache read | Cache write | Total tokens | ms |
|---|---:|---:|---:|---:|---:|---:|---:|
| Step 4 summaries | 3 / 0 | 3,636 | 2,988 | 256 | 0 | 6,880 | 16,005 |
| Shorter summaries | 3 / 0 | 2,758 | 1,905 | 0 | 0 | 4,663 | 10,324 |
| Lookup run summaries | 3 / 0 | 2,697 | 2,977 | 0 | 0 | 5,674 | 16,377 |
| Step 4 recovery | 4 / 4 | 1,363 | 1,022 | 7,936 | 0 | 10,321 | 8,744 |
| Default recovery | 4 / 4 | 1,628 | 1,691 | 8,320 | 0 | 11,639 | 12,928 |
| Recovery with lookup | 5 / 5 | 2,122 | 1,071 | 8,832 | 0 | 12,025 | 10,529 |

The test measures the common prefix of consecutive JSON arrays containing tool names and messages. This proxy excludes provider formatting and tool schemas. The first recovery request shared 3,826 characters with the preceding request on Step 4, 2,408 with shorter summaries and 32 when lookup changed the tool list. Provider cache reads cover the whole turn and can grow on later requests. No monetary cost follows from prefix length alone.

These are single observations per configuration. Runs shared a host and provider cache conditions were uncontrolled. Default usage fell by 2,658 tokens with the same request count. Lookup supplied the original evidence at the cost of an additional model request in this comparison. The [failed trials](../postmortem/005-context-recovery.md) show why a successful edit alone does not establish reliable recovery. The [session regressions](../packages/agent/test/session.test.ts) also force a missing decision in a scripted summary, retrieve it after three restarts and reject IDs from another conversation or an excluded prompt.
