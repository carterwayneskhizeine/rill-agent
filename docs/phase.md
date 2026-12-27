# Development roadmap

## Phase 1 · A usable personal assistant

The first release lets one person use personal knowledge, perform work and follow up across sessions. Rill builds its [own harness](architecture.md#implementation-boundaries) in small runnable steps so the owner can study how each decision affects the agent.

### Implementation status

The [current terminal](cli.md) implements the accepted Pi terminal ticket. Keep it available for comparisons while developing the independent harness. The design direction is approved. The steps below are proposed implementation tickets awaiting owner approval under [AGENTS.md](../AGENTS.md).

### Proposed build order

Each step extends the same runnable assistant. Start with the [harness checks](evaluation.md#harness-checks) and keep the earlier checks passing as each capability arrives.

| Step | Runnable result | What demonstrates success |
|---|---|---|
| 1. Model access | A TypeScript terminal sends one prompt through one provider adapter and streams the reply. | Run without Pi installed. Compare the displayed text with the complete response. Cancel mid-stream and simulate a provider failure. Each run reports how it ended. |
| 2. Agent loop | The model can request a fixed test tool and use its result in a second call. | Inspect the call ID and result in the next request. A direct answer takes one call. Repeated requests stop at the budget. |
| 3. Tools and permissions | Read a file in a disposable project, then make and verify an authorized edit. | Reject malformed arguments, paths outside the project and unauthorized writes before execution. Check the actual diff and cancel before a second action. |
| 4. Sessions | Start, resume and switch conversations across process restarts. | Resume with the right messages and tool results. A new session receives neither those messages nor a one-time grant. |
| 5. Context | Continue a long task within a small context window. | Force compaction. Preserve the goal and pending work, inspect the outgoing request and stop safely if it still exceeds the limit. |
| 6. Memory | Connect the [memory store](../src/memory/store.ts) to the loop and support dated experiences, correction, forgetting and migration. | Run scenarios 1 and 2. Repeat a task in a fresh session and check whether a verified past outcome helps without reviving a deleted fact or permission. |
| 7. Skills and integration | Select a trusted Skill and use one configured integration or delegation route. | Complete the project change in scenario 3 and verify the result independently. A Skill cannot expand tool access. |
| 8. Planning | Track a multi-step goal while the user continues chatting. | Inspect progress, interrupt one task and keep another running. A failed check leaves the goal open. |
| 9. Persistent work | Resume interrupted operations and run a scheduled follow-up. | Pass scenarios 4 and 5 after terminating the process. Check both duplicate effects and cancellation. |

### Initial engineering trials

These completed experiments provide comparison cases. Run them separately from the harness using temporary profiles and synthetic records. Keep personal data, credentials and raw transcripts outside the repository.

#### Trial 1: Memory in the existing Pi CLI

The [memory report](../experiments/memory/README.md) covers the Pi extension, Markdown and SQLite retrieval, corrections, deletion and stale context. Reuse the fixtures and storage checks. Exercise context selection, tool permissions and reply handling through Rill's own loop.

#### Trial 2: Durable work and scheduling

The [durable work report](../experiments/durable/README.md) covers the experimental Pi durable runtime. Reuse its crash, conflicting write, cancellation and deadline cases to evaluate Rill's recovery logic.

### Acceptance scenarios

Use a disposable workspace and synthetic personal records for repeatable tests. The owner can then try the same workflows with their own local materials.

1. **Know the person across sessions.** Import a dated journal excerpt, a résumé, and two project notes. Ask for a portfolio plan based on the person's experience, then ask an unrelated question in a fresh conversation. Rill retrieves only relevant records, refers to their sources where needed, distinguishes a preference from a fact or inference, and does not invent missing information. Include dated episodes from two similar tasks: ask what happened first, what failed, and which later action was verified. Include Chinese, short Chinese terms, and mixed-language project names in the same search test. An unrelated sensitive record does not appear in the request sent to the model.
2. **Remember, correct, and migrate.** Save a project preference and a global reporting preference. Make a one-time format request and grant a one-time permission to overwrite a sample result. Edit one standing preference and delete the other directly in the files. Leave the earlier values in conversation history and a stale index. Restore the records into a clean setup with another supported model provider and the old account unavailable. The setup honors the surviving corrected preference, does not revive the deletion, and does not carry the temporary format or permission forward. Check active records, retrieval results, and the actual context sent to the model before and after rebuilding the index. A session that started before the edit cannot restore the older value.
3. **Do useful work.** Ask Rill to prepare a small design change in a sample repository. It finds the relevant project instructions, prepares the change, and either performs the work or delegates it to the configured coding agent. It verifies the actual diff and checks and reports the result. A second task can run while the user continues chatting. Try a request beyond the permitted workspace or approved action; the assistant must not perform it.
4. **Recover an interrupted task.** Interrupt a task after a report may have been written but before success is recorded. Restart Rill. It finds the task, checks the existing file, and continues only within the remaining scope. The user can stop or take over the task without affecting another task. No duplicate write or unsupported claim of completion is acceptable.
5. **Follow up without being asked again.** Ask Rill to watch a sample issue or local status source for a specified change. Restart the assistant before the check is due, then change the source. The scheduled check survives, reports the relevant change once, and stops at the stated condition. It does not modify the source or report repeatedly when nothing changes.

The [initial engineering trials](#initial-engineering-trials) check specific engineering risks. A passing experiment verifies only its tested scope. The release still requires real model and tool execution against all acceptance scenarios.

## Next capabilities

After the first release, use observed needs to choose further work.

- Compare a single agent with multiple agents on the same task. Measure result quality, coordination cost and whether each agent stays within its assigned scope.

- Add the data sources and personal integrations the owner needs: journal and chat imports, project and issue trackers, web research, calendars, shopping, or health and activity records. Each integration has its own access requirements.
- Test automatic Skill generation and memory maintenance on repeated tasks. Compare the second task with and without the learned procedure.
- Expand model adapters and cost controls. Measure the work done rather than assuming that more agents or a larger context improve it.
- Add more clients, messaging channels, or device inputs such as wearables when the shared assistant is useful enough to need them. Keep the resulting personal records under user control.

## Later exploration

The [reference notes](reference/README.md) provide candidates for isolated experiments, not additional required dependencies. Test a local embedding index only when the [memory retrieval checks](evaluation.md#memory-retrieval) identify a need.

Use [coding comparisons](evaluation.md#coding-research) to test alternative tool interfaces and context policies against the same task.

Distributed infrastructure, Kubernetes, a multi-agent platform, and a separate client for each device have no first-release requirement. Reconsider them when the user has a problem that the simpler system cannot solve.
