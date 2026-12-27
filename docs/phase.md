# Development roadmap

## Phase 1 · An independent agent harness

The first release is a TypeScript terminal assistant that can talk to a model, execute tools, maintain a conversation, and stop or recover from ordinary failures. The [implementation boundaries](architecture.md#implementation-boundaries) separate the policies Rill owns from the mechanisms supplied by npm packages.

Personal memory is not part of Phase 1. Do not add a memory database, automatic memory extraction, semantic search, Skill learning, background jobs, multi-agent orchestration, or extra clients to complete the harness.

### Implementation status

Phase 1 is complete for the tested Linux terminal. The [acceptance report](harness-acceptance.md) covers all six steps, including live provider switches, a coding task across restarts and failures after a file change.

### Harness steps

Run the [harness checks](evaluation.md#harness-checks) through the same [terminal](cli.md#independent-terminal) when changing any step.

| Step | Runnable result | What demonstrates success |
|---|---|---|
| 1. Model access | The terminal streams a reply through Pi AI with the selected model and its own provider key. | Run without the Pi executable. Use a real configured model and a second provider through the same interface; record text, usage and stop reason. Test cancellation and a provider error. |
| 2. Agent loop | Rill configures Pi agent-core for one turn and exposes an echo tool. | A direct answer takes one model call. System instructions persist through tool calls. Each result matches its call ID. Repeated, incomplete or cancelled requests start no further tools. |
| 3. Tools | Rill grants individual Pi coding-agent tools access to the workspace through restricted file and Bash operations. | Read, write or edit a disposable file, run a check, and inspect the actual result. Reject malformed arguments and actions outside the granted scope. Do not report execution when a tool fails. |
| 4. Sessions | [Start, list, resume and switch conversations](cli.md#saved-sessions) through Rill. | Restart the terminal and resume with the right messages, tool results and model selection. A new session receives neither history from another session nor a one-time permission. |
| 5. Context and compaction | Assemble current instructions, history and tools for each model request. Use published context and compaction APIs. | Force a small context limit. Inspect the actual request, retain the present goal and unresolved tool calls, and stop if the compacted request still does not fit. |
| 6. Harness acceptance | Run one conversation and one small coding task end to end in the independent terminal, using the basic interface needed to select a model, inspect progress, and cancel. | Pass the scenarios below through the actual entry point without a personal knowledge store. Test a live model as well as scripted failures. |

### Acceptance scenarios

Use a disposable workspace and synthetic inputs. The terminal must run without invoking the Pi CLI or a Letta service.

1. **Talk to a model.** Start a conversation, stream a reply, cancel another request, and switch to a second configured provider. Both providers use the same message and event interface. Credentials are not printed, and errors identify the failed request.
2. **Run a useful tool loop.** Ask the model to inspect and make a small authorized file change, then run a check. Inspect the result and transcript. A malformed or partial tool request does not run; a denied or failed call produces a paired result. A cancellation or loop limit prevents further tool starts.
3. **Resume a session.** Restart the terminal, open the saved conversation, and ask about the preceding tool result. Start a new session and verify isolation. Force compaction in a long conversation and inspect the next request.
4. **Handle failure.** Simulate an interrupted stream, a provider error and a tool failure. The runtime distinguishes them from a completed turn. A retry does not repeat a tool that may already have changed a file.

Phase 1 is complete when the same Rill-owned harness passes these checks without a personal memory store. It is not measured by retrieval accuracy or the number of integrations.

## Phase 2 · Interactive terminal

### Step 1 · Interactive Terminal

[Rill chat](cli.md#interactive-terminal) provides continuous conversations in a Linux terminal or tmux. It saves each conversation and can reopen it by ID or from a selector. Both terminal clients use the completed Phase 1 harness. The [terminal checks](evaluation.md#interactive-terminal-checks) cover interactive use and compatibility with `rill model`.

## Next capabilities

The next candidates are Skills and MCP integrations. Personal memory requires a separate design and acceptance plan.

- Personal knowledge, cross-session recall, correction, forgetting and automatic memory learning. Revisit the storage and retrieval choices when development of this capability begins.
- Skills, MCP integrations and delegated coding work.
- Planning, independently running tasks, restart recovery and scheduled follow-ups.
- Additional clients, messaging channels, and device inputs.

### Personal assistant acceptance scenarios

These tests describe the later personal assistant, not prerequisites for completing Phase 1.

Use a disposable workspace and synthetic personal records for repeatable tests. The owner can then try the same workflows with their own local materials.

1. **Know the person across sessions.** Import a dated journal excerpt, a résumé, and two project notes. Ask for a portfolio plan based on the person's experience, then ask an unrelated question in a fresh conversation. Rill retrieves only relevant records, refers to their sources where needed, distinguishes a preference from a fact or inference, and does not invent missing information. Include dated episodes from two similar tasks: ask what happened first, what failed, and which later action was verified. Include Chinese, short Chinese terms, and mixed-language project names in the same search test. An unrelated sensitive record does not appear in the request sent to the model.
2. **Remember, correct, and migrate.** Save a project preference and a global reporting preference. Make a one-time format request and grant a one-time permission to overwrite a sample result. Edit one standing preference and delete the other directly in the files. Leave the earlier values in conversation history and a stale index. Restore the records into a clean setup with another supported model provider and the old account unavailable. The setup honors the surviving corrected preference, does not revive the deletion, and does not carry the temporary format or permission forward. Check active records, retrieval results, and the actual context sent to the model before and after rebuilding the index. A session that started before the edit cannot restore the older value.
3. **Do useful work.** Ask Rill to prepare a small design change in a sample repository. It finds the relevant project instructions, prepares the change, and either performs the work or delegates it to the configured coding agent. It verifies the actual diff and checks and reports the result. A second task can run while the user continues chatting. Try a request beyond the permitted workspace or approved action; the assistant must not perform it.
4. **Recover an interrupted task.** Interrupt a task after a report may have been written but before success is recorded. Restart Rill. It finds the task, checks the existing file, and continues only within the remaining scope. The user can stop or take over the task without affecting another task. No duplicate write or unsupported claim of completion is acceptable.
5. **Follow up without being asked again.** Ask Rill to watch a sample issue or local status source for a specified change. Restart the assistant before the check is due, then change the source. The scheduled check survives, reports the relevant change once, and stops at the stated condition. It does not modify the source or report repeatedly when nothing changes.

## Later exploration

The [reference notes](reference/README.md) provide candidates for isolated experiments, not additional required dependencies. Test a local embedding index only when the [memory retrieval checks](evaluation.md#memory-retrieval) identify a need.

Use [coding comparisons](evaluation.md#coding-research) to test alternative tool interfaces and context policies against the same task.

Distributed infrastructure, Kubernetes, a multi-agent platform, and a separate client for each device have no first-release requirement. Reconsider them when the user has a problem that the simpler system cannot solve.
