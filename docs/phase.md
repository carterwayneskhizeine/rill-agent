# Development roadmap

## Phase 1 · An independent agent harness

The first release is a TypeScript terminal assistant that can talk to a model, execute tools, maintain a conversation, and stop or recover from ordinary failures. Rill owns the agent loop and session. It reuses existing code where that helps the owner understand and build the harness. The [implementation boundaries](architecture.md#implementation-boundaries) define what to bring over from Pi and what to keep in Rill.

Personal memory is not part of Phase 1. Do not connect the existing memory extension or add a memory database, automatic memory extraction, semantic search, Skill learning, background jobs, multi-agent orchestration, or extra clients to complete the harness.

### Implementation status

The [current terminal](cli.md) implements the accepted Pi terminal ticket. Keep it and the earlier experiments available for comparison. The steps below are proposed implementation tickets awaiting owner approval under [AGENTS.md](../AGENTS.md).

### Proposed build order

Each step extends the same runnable terminal. Use selected Pi source and the model adapter approach from Letta Code described in the [reuse plan](architecture.md#implementation-boundaries). Do not start by copying the entire coding agent. Keep the earlier [checks](evaluation.md#harness-checks) passing as each step arrives.

| Step | Runnable result | What demonstrates success |
|---|---|---|
| 1. Model access | A Rill terminal streams a model reply through its adapter around Pi AI. Model selection and authentication belong to Rill; the provider package handles requests and response events. | Run without the Pi executable. Use a real configured model and a second provider through the same interface; record text, usage and stop reason. Test cancellation and a provider error. |
| 2. Agent loop | Bring over the relevant Pi agent-core implementation and tests, adapt them to Rill's turn and message interfaces, and run a fixed test tool. | A direct answer takes one model call. A complete tool request is paired with its result in the next call. Stop repeated calls, incomplete requests and cancelled turns without executing additional tools. |
| 3. Tools | Bring over the useful Pi file and shell tools and adapt their execution to Rill's workspace and permissions. | Read, write or edit a disposable file, run a check, and inspect the actual result. Reject malformed arguments and actions outside the granted scope. Do not report execution when a tool fails. |
| 4. Sessions | Use the relevant Pi session and transcript logic to start, resume and switch conversations through Rill. | Restart the terminal and resume with the right messages, tool results and model selection. A new session receives neither history from another session nor a one-time permission. |
| 5. Context and compaction | Assemble project instructions, history and tools for each model request. Adapt Pi's context and compaction logic rather than rewriting it indiscriminately. | Force a small context limit. Inspect the actual request, retain the present goal and unresolved tool calls, and stop if the compacted request still does not fit. |
| 6. Harness acceptance | Run one conversation and one small coding task end to end in the independent terminal, using the basic interface needed to select a model, inspect progress, and cancel. | Pass the scenarios below through the actual entry point with the old Pi terminal and the personal knowledge store disabled. Test a live model as well as scripted failures. |

### Acceptance scenarios

Use a disposable workspace and synthetic inputs. The terminal must run without invoking the Pi CLI or a Letta service.

1. **Talk to a model.** Start a conversation, stream a reply, cancel another request, and switch to a second configured provider. Both providers use the same message and event interface. Credentials are not printed, and errors identify the failed request.
2. **Run a useful tool loop.** Ask the model to inspect and make a small authorized file change, then run a check. Inspect the result and transcript. A malformed or partial tool request does not run; a denied or failed call produces a paired result. A cancellation or loop limit prevents further tool starts.
3. **Resume a session.** Restart the terminal, open the saved conversation, and ask about the preceding tool result. Start a new session and verify isolation. Force compaction in a long conversation and inspect the next request.
4. **Handle failure.** Simulate an interrupted stream, a provider error and a tool failure. The runtime distinguishes them from a completed turn. A retry does not repeat a tool that may already have changed a file.

Phase 1 is complete when the same Rill-owned harness passes these checks without a personal memory store. It is not measured by retrieval accuracy or the number of integrations.

### Initial engineering trials

These completed experiments provide comparison cases. Run them separately from the harness using temporary profiles and synthetic records. Keep personal data, credentials and raw transcripts outside the repository.

#### Trial 1: Memory in the existing Pi CLI

The [memory report](../experiments/memory/README.md) covers the Pi extension, Markdown and SQLite retrieval, corrections, deletion and stale context. Keep the fixtures and storage checks for later memory work. The independent harness does not load the memory extension.

#### Trial 2: Durable work and scheduling

The [durable work report](../experiments/durable/README.md) covers the experimental Pi durable runtime. Keep its crash, conflicting write, cancellation and deadline cases for later persistent work.

## Next capabilities

Once the harness passes Phase 1, choose the next work based on its actual use.

- Personal knowledge, cross-session recall, correction, forgetting and automatic memory learning. Revisit the storage and retrieval choices when development of this capability begins; the [memory trials](#initial-engineering-trials) remain available.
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
