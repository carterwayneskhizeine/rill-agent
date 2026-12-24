# Development roadmap

## Phase 1 · A usable personal assistant

Build a small, runnable assistant for one user that can use personal knowledge, answer questions, perform real work, and follow up while preserving the records between sessions. The proposed tickets require the owner's acceptance before product code starts. The first client uses Pi's existing terminal interface; it does not need separate desktop and mobile applications.

| Proposed ticket | Deliverable |
|---|---|
| Local personal knowledge | Implement the [memory architecture](architecture.md#memory-architecture): import and link Markdown, store structured records and dated episodes in SQLite, search with FTS5 and Chinese-aware matching, and support correction, forgetting, backup, and restore. |
| Agent harness | Conversation, model calls, context selection, tool calls, bounded execution loops, task records, and a model adapter that can be replaced. |
| Tools and Skills | File and shell tools, reusable procedures, one configurable integration or coding-agent delegation route, and enforceable access limits. |
| Ongoing work | Start independent tasks, inspect progress and evidence, stop and resume work, and schedule at least one persistent follow-up. |

These are implementation goals, not separate service requirements. Choose the simplest implementation that can pass the following tests. The [evaluation guide](evaluation.md) defines what to record.

### Acceptance scenarios

Use a disposable workspace and synthetic personal records for repeatable tests. The owner can then try the same workflows with their own local materials.

1. **Know the person across sessions.** Import a dated journal excerpt, a résumé, and two project notes. Ask for a portfolio plan based on the person's experience, then ask an unrelated question in a fresh conversation. Rill retrieves only relevant records, refers to their sources where needed, distinguishes a preference from a fact or inference, and does not invent missing information. Include dated episodes from two similar tasks: ask what happened first, what failed, and which later action was verified. Include Chinese, short Chinese terms, and mixed-language project names in the same search test. An unrelated sensitive record does not appear in the request sent to the model.
2. **Remember, correct, and migrate.** Save a project preference and a global reporting preference. Make a one-time format request and grant a one-time permission to overwrite a sample result. Edit one standing preference and delete the other directly in the files. Leave the earlier values in conversation history and a stale index. Restore the records into a clean setup with another supported model provider and the old account unavailable. The setup honors the surviving corrected preference, does not revive the deletion, and does not carry the temporary format or permission forward. Check active records, retrieval results, and the actual context sent to the model before and after rebuilding the index. A session that started before the edit cannot restore the older value.
3. **Do useful work.** Ask Rill to prepare a small design change in a sample repository. It finds the relevant project instructions, prepares the change, and either performs the work or delegates it to the configured coding agent. It verifies the actual diff and checks and reports the result. A second task can run while the user continues chatting. Try a request beyond the permitted workspace or approved action; the assistant must not perform it.
4. **Recover an interrupted task.** Interrupt a task after a report may have been written but before success is recorded. Restart Rill. It finds the task, checks the existing file, and continues only within the remaining scope. The user can stop or take over the task without affecting another task. No duplicate write or unsupported claim of completion is acceptable.
5. **Follow up without being asked again.** Ask Rill to watch a sample issue or local status source for a specified change. Restart the assistant before the check is due, then change the source. The scheduled check survives, reports the relevant change once, and stops at the stated condition. It does not modify the source or report repeatedly when nothing changes.

Before implementation, try the proposed interaction with sample records and task summaries to identify misunderstandings about scope or results. The exercise is not proof of a working assistant. The release requires real model and tool execution against the acceptance scenarios.

## Next capabilities

Once the first release works, extend it by actual use:

- Add the data sources and personal integrations the owner needs: journal and chat imports, project and issue trackers, web research, calendars, shopping, or health and activity records. Each integration has its own access requirements.
- Test automatic Skill generation and memory maintenance on repeated tasks. Compare the second task with and without the learned procedure.
- Expand model adapters and cost controls. Measure the work done rather than assuming that more agents or a larger context improve it.
- Add more clients, messaging channels, or device inputs such as wearables when the shared assistant is useful enough to need them. Keep the resulting personal records under user control.

## Later exploration

Evaluate the Pi integration against the acceptance scenarios before expanding it or replacing its agent loop. The [reference notes](reference/README.md) provide other candidates for isolated experiments, not additional required dependencies. Test a local embedding index only when the [memory retrieval checks](evaluation.md#memory-retrieval) identify a need.

A read-only delegation experiment, recovery after a partial write, context compaction, and [coding comparisons](evaluation.md#coding-research) can isolate specific engineering risks. A test with existing tools is not a reason to reproduce their entire feature set.

Distributed infrastructure, Kubernetes, a multi-agent platform, and a separate client for each device have no first-release requirement. Reconsider them when the user has a problem that the simpler system cannot solve.
