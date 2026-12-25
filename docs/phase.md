# Development roadmap

## Phase 1 · A usable personal assistant

Build a small, runnable assistant for one user that can use personal knowledge, answer questions, perform real work, and follow up while preserving the records between sessions. The [architecture](architecture.md#pi-and-rill-responsibilities) sets the boundaries between Pi and Rill.

### Accepted ticket · Rill terminal

After reviewing both [engineering trials](#initial-engineering-trials), the owner approved one implementation ticket. Run the [Rill terminal](cli.md) from a project directory using the installed Pi CLI, its session management, compaction, native tools, Skills and explicitly configured MCP client. Share the tested local memory implementation. Keep the user's Pi profile, trial state and Rill state separate by default.

Verify the launcher with a disposable profile and a scripted local provider. In a fresh session, one work request retrieves a saved preference, reads a Skill, edits a sample file and verifies the result. Check the actual file and provider requests, including ordinary chat, citations on personal questions, corrections, deletions, unrelated records, resume, rebuild and a local MCP call.

### Remaining proposals · Awaiting owner approval

The following work exceeds the accepted ticket. The owner decides which tickets to accept next.

| Proposed ticket | Deliverable |
|---|---|
| Local personal knowledge | Complete the [memory architecture](architecture.md#memory-architecture), including source linking, backup, restore and cross-provider migration. |
| Agent harness | Extend context selection and add task outcome checks and limits beyond the terminal ticket. |
| Tools and Skills | Add one configurable integration or coding-agent delegation route and enforce access limits. |
| Ongoing work | Start independent tasks, inspect progress and evidence, stop and resume work, and schedule at least one persistent follow-up. |

The [acceptance scenarios](#acceptance-scenarios) apply to the whole proposed release. The [evaluation guide](evaluation.md) defines what to record.

### Initial engineering trials

Both trials are complete and independently runnable. See the [memory report](../experiments/memory/README.md) and [durable work report](../experiments/durable/README.md). Use TypeScript and the existing Pi APIs. Keep experiment code in `experiments/memory/` and `experiments/durable/`, respectively; keep generated databases, transcripts, reports with raw data, credentials, and private memory outside the repository. Dependencies must follow [AGENTS.md](../AGENTS.md). Verify the actual API in the local Pi checkout instead of guessing interfaces from third-party examples. Do not install extensions globally or alter the user's existing Pi sessions or source checkout.

#### Trial 1: Memory in the existing Pi CLI

Write a minimal TypeScript extension and a local storage module. A disposable knowledge directory contains synthetic Markdown facts with source references. SQLite stores dated event records and indexes searchable text; FTS5 plus a short Chinese term fallback supports retrieval. Expose narrowly scoped remember, recall, update, and forget operations through Pi's extension API. The prototype preserves user-readable files as the authority for narrative facts, checks current records on retrieval and write-back, and supplies relevant context rather than loading every file.

Run the extension through the installed Pi CLI with isolated session storage, a restricted test workspace, and no unrelated user extensions or MCP servers. Use deterministic tests for the storage and retrieval logic and a controlled model-call test with synthetic data. Capture only sanitized evidence of the model input. Do not grant the experimental agent unrestricted shell or file access to compensate for a missing tool.

The experiment passes when:

- A Chinese or mixed-language sample query retrieves the relevant fact and dated event, with its source reference, without supplying an unrelated private sample record to the model.
- An explicit memory write is visible after opening a new Pi session. The same question with no Rill extension demonstrates the comparison baseline.
- A correction and a deletion take effect in new sessions and on retrieval from an older session. An old tool result or compaction summary cannot restore the prior value or disclose the forgotten fact in the next model request. Rebuilding the index retains the corrected value and omits the deletion.
- The test can be rerun with a fresh temporary directory. The report distinguishes deterministic storage tests, actual Pi tool execution, model behavior, and any limits that remain.

This is a minimal demonstration of [memory behavior](behavior.md#memory-and-preferences), not a complete ingestion or memory maintenance system. Do not embed or modify the owner's real knowledge base during automated tests.

#### Trial 2: Durable work and scheduling

Use the experimental `@earendil-works/pi-durable` library in a separate process. Inspect its SQLite storage, task definitions, replay policy, signals and sleep API. Use a disposable database and a deterministic fake external operation such as writing a report to a temporary directory. Do not use live Git, external accounts, or outbound notifications for the failure test.

The experiment passes when:

- The same submission identifier resolves to one durable task after reopening the database.
- Killing a child process after the external operation but before its success is recorded leaves an observable interrupted operation. The restarted task checks the existing effect before retrying; the report is not produced twice. Include the conflicting-content case where the report must not be overwritten blindly.
- A saved deadline or follow-up condition survives closing and reopening the runtime; the result is recorded once, and a cancelled follow-up cannot run again.
- An independent task can continue without blocking or being cancelled with the first task. The report shows observed task state, elapsed time, and which replay and isolation guarantees belong to the runtime or the application.

Use the test evidence to recommend whether to integrate the library, use only selected parts of it, or implement a small Rill-owned task runner. The trial does not imply that the ordinary Pi CLI already uses this library or that arbitrary external operations are exactly-once. No production task-engine dependency is chosen until the owner accepts that recommendation.

Reuse tested code where it fits instead of rewriting it for appearance. If either trial exposes a design that cannot meet the acceptance criteria, explain the options, costs, and affected behavior before changing the design.

### Acceptance scenarios

Use a disposable workspace and synthetic personal records for repeatable tests. The owner can then try the same workflows with their own local materials.

1. **Know the person across sessions.** Import a dated journal excerpt, a résumé, and two project notes. Ask for a portfolio plan based on the person's experience, then ask an unrelated question in a fresh conversation. Rill retrieves only relevant records, refers to their sources where needed, distinguishes a preference from a fact or inference, and does not invent missing information. Include dated episodes from two similar tasks: ask what happened first, what failed, and which later action was verified. Include Chinese, short Chinese terms, and mixed-language project names in the same search test. An unrelated sensitive record does not appear in the request sent to the model.
2. **Remember, correct, and migrate.** Save a project preference and a global reporting preference. Make a one-time format request and grant a one-time permission to overwrite a sample result. Edit one standing preference and delete the other directly in the files. Leave the earlier values in conversation history and a stale index. Restore the records into a clean setup with another supported model provider and the old account unavailable. The setup honors the surviving corrected preference, does not revive the deletion, and does not carry the temporary format or permission forward. Check active records, retrieval results, and the actual context sent to the model before and after rebuilding the index. A session that started before the edit cannot restore the older value.
3. **Do useful work.** Ask Rill to prepare a small design change in a sample repository. It finds the relevant project instructions, prepares the change, and either performs the work or delegates it to the configured coding agent. It verifies the actual diff and checks and reports the result. A second task can run while the user continues chatting. Try a request beyond the permitted workspace or approved action; the assistant must not perform it.
4. **Recover an interrupted task.** Interrupt a task after a report may have been written but before success is recorded. Restart Rill. It finds the task, checks the existing file, and continues only within the remaining scope. The user can stop or take over the task without affecting another task. No duplicate write or unsupported claim of completion is acceptable.
5. **Follow up without being asked again.** Ask Rill to watch a sample issue or local status source for a specified change. Restart the assistant before the check is due, then change the source. The scheduled check survives, reports the relevant change once, and stops at the stated condition. It does not modify the source or report repeatedly when nothing changes.

The [initial engineering trials](#initial-engineering-trials) check specific engineering risks. A passing experiment verifies only its tested scope. The release still requires real model and tool execution against all acceptance scenarios.

## Next capabilities

Once the first release works, extend it by actual use:

- Add the data sources and personal integrations the owner needs: journal and chat imports, project and issue trackers, web research, calendars, shopping, or health and activity records. Each integration has its own access requirements.
- Test automatic Skill generation and memory maintenance on repeated tasks. Compare the second task with and without the learned procedure.
- Expand model adapters and cost controls. Measure the work done rather than assuming that more agents or a larger context improve it.
- Add more clients, messaging channels, or device inputs such as wearables when the shared assistant is useful enough to need them. Keep the resulting personal records under user control.

## Later exploration

The [reference notes](reference/README.md) provide candidates for isolated experiments, not additional required dependencies. Test a local embedding index only when the [memory retrieval checks](evaluation.md#memory-retrieval) identify a need.

A read-only delegation experiment, recovery after a partial write, context compaction, and [coding comparisons](evaluation.md#coding-research) can isolate specific engineering risks. A test with existing tools is not a reason to reproduce their entire feature set.

Distributed infrastructure, Kubernetes, a multi-agent platform, and a separate client for each device have no first-release requirement. Reconsider them when the user has a problem that the simpler system cannot solve.
