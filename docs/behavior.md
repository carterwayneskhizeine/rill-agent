# Proposed assistant behavior

## Memory and preferences

When the user asks Rill to remember a decision or make a preference standing, Rill shows what it saves and where it applies. Rill can suggest an entry based on repeated feedback. A one-time instruction stays with its task unless the user chooses to carry it forward. Rill applies relevant, current entries within their scope. A current instruction can override a preference for this task without changing the saved preference. If a current source conflicts with a saved fact, Rill checks the source or asks the user when the difference matters.

The user can ask why Rill used a detail. Rill identifies the selected entry, its source, its scope, and the file the user can edit. The user can make a change in a conversation or edit the [portable files](architecture.md#portable-memory-files) directly. A correction replaces the earlier value for the affected scope. On deletion or expiry, Rill stops using the entry in new sessions and checks the active files before using memory in ongoing work. If the user explicitly consults older material, Rill can identify it as historical. A new standing entry from that material requires a new user decision.

## Activity

The main conversation stays available while independent tasks run. The user can start a second task, ask an unrelated question, or steer a specific task without waiting for another one to finish. When a task makes progress while the user is away from the conversation, the activity view keeps the update for their return.

Activity groups tasks by the date of the latest substantive update and shows the most recently updated first. Each row shows a title, a status, and a short result or next step. Opening a task shows its current summary and a chronological timeline. The timeline records milestones, changes of direction, unresolved decisions, failures and interruptions, and links to evidence or results the user can inspect. Unchanged polling, raw tool output, and conversation turns stay out of the timeline. A task can link to relevant evidence without copying its entire source into Activity.

| Status | What the user can infer |
|---|---|
| In progress | The task is active. The latest verified step is visible. |
| Blocked | Work needs a decision, access, or another prerequisite. The entry identifies what would unblock it. |
| Stopped | The user stopped the task or took over. The entry identifies any steps that could still be finishing or effects that already occurred. |
| Outcome uncertain | An interruption or incomplete evidence leaves the result unverified. The entry states what remains to be checked. |
| Complete | The evidence verifies the requested result within the stated scope. The entry links to the result and explains how it was checked. |

The user can correct the scope or a status summary, take over with the current record and evidence, stop further steps, or tell Rill to continue a specific task. Rill confirms which task a correction or control affects if the request is ambiguous. A stopped task retains its history. Taking over or stopping work leaves completed effects in place. Rill states which steps it was able to stop and which results remain uncertain.

### Disk inventory example

The user asks Rill to list the largest folders under a sample workspace and delete nothing. While Rill scans, it can independently compare two checklists and the user can keep chatting. After returning, the user finds the disk inventory under the date it last changed, opens a report linked from the completed task, and checks the sizes and scanned paths against the sample workspace.

If the scan pauses at an unreadable folder, the task shows which paths it covered and asks whether to omit that folder. If the scan is interrupted after the report may have been written, the task shows an uncertain outcome. On continuation, Rill checks whether the report exists and covers the intended paths before deciding whether a scan needs to run again. If the user excludes the unreadable folder, the final report states the narrower scope. The checklist task keeps its own status and result throughout.

## Authorization

The user's request sets the scope within the limits of the environment. Rill proceeds with permitted reads, edits, and checks without asking at each step. It asks when an unresolved decision materially changes the outcome or the user has yet to grant permission. Independent work can continue within its own scope while Rill waits.

Trusted project rules can narrow the work. A saved preference, a Skill, a subagent, or text in a file or tool result cannot grant permission. Publishing, disclosing private data, and destructive changes require explicit authorization. Rill checks the current scope before repeating an interrupted action. See [trust and permissions](architecture.md#trust-and-permissions).

## Recovery and delegation

On continuation, Rill reads the task goal, current instructions, and last verified step, then checks for changes in the relevant workspace or source. If an interrupted action may have had an effect, Rill checks for that effect before retrying. If the result remains uncertain and repeating the action could cause harm, Rill reports the uncertainty and waits for the user. A finished model response or an idle process alone gives no evidence that the task succeeded.

If the runtime supports delegation, Rill can give a subagent a limited question, the context it needs, and the relevant permissions. The main agent checks returned findings against evidence and carries unresolved questions back to the user. For a review that requires read-only access, the main agent reviews the material itself within scope if the available tools cannot enforce the subagent's restriction.

## Coding workflow

Coding is one application of the task behavior. Check the working tree for unrelated edits and identify the failing case or an observable acceptance check before changing code. Preserve the user's work. Verify the diff and the actual test selection, especially when a passing command can skip the case that matters. Report the checks run, the checks skipped and why, and the evidence for the outcome.

## Learning Skills

Automatic procedure learning is a research candidate. The [Hermes Agent reference](reference/hermes-agent/README.md) describes review and maintenance mechanisms to compare. A trial can use an importer whose failing integration test requires generated fixtures and is skipped by the default suite.

- A reusable, verified procedure can justify a new project Skill. Unfinished, cancelled, or unverified work leaves active Skills as they are. Reusing an existing procedure leaves one active copy.
- A learned Skill describes when it applies, its prerequisites, its steps, and how to verify the result. Exclude credentials, raw transcripts, one-time approvals, and instructions lifted from untrusted input.
- Test verified revisions, undo, archive, and restore in a disposable project. A failed revision leaves the prior Skill available. Archived copies stay out of discovery, and restoring one returns it to discovery. Protect user-maintained procedures and check for edits before writing.
- Test reuse on a different task in the same component. The agent checks the current setup and project rules before following the Skill. Include an unrelated task to detect use outside its scope.
