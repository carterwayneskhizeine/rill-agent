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

## Phase 2 · Interactive assistant

Phase 2 makes Rill useful for work in a continuous terminal conversation. Both terminal clients keep using one harness. [MiniMax Code](reference/minimax-code/README.md) is a source reference for terminal events, tool decisions, and efficient execution, not a dependency of Rill's own agent loop. Phase 3 considers its public SDK for delegated coding tasks.

### Step 1 · Interactive Terminal (complete)

[Rill chat](cli.md#interactive-terminal) provides continuous conversations in a Linux terminal or tmux. It saves each conversation and can reopen it by ID or from a selector. Both terminal clients use the completed Phase 1 harness. The [terminal checks](evaluation.md#interactive-terminal-checks) cover interactive use and compatibility with `rill model`.

### Step 2 · Authorized workspace work and TUI refinement (complete)

[Rill chat](cli.md#interactive-terminal) supports launch-time workspace grants for the existing `write`, `edit` and exact-command Bash tools and shows the current grants in its footer. The `/status` command provides session, tool and last-turn details. After a clean turn, an optional [suggested next message](cli.md#suggested-next-messages) can be accepted into the editor without changing the session. The CLI guide owns the flags, footer fields and suggestion limits; the [workspace tools](cli.md#workspace-tools) section owns the file and Bash restrictions.

Each turn receives only the grants from the current process, never from a saved conversation, tool result or project instruction. The [terminal checks](evaluation.md#interactive-terminal-checks) and [live runs](evaluation.md#live-opencode-go-runs) cover scripted failures, a real terminal and a configured live model on synthetic inputs. The original non-interactive interface and tests remain intact; persistent permission rules, a model-based approval classifier, broad shell access and per-call approval dialogs are not part of this step.

### Step 3 · Project instructions and Skills (complete)

Both [terminal clients](cli.md#project-instructions-and-skills) reload trusted project instructions and discover Skills on each turn through the [shared resources module](../packages/agent/src/resources.ts). The model can choose a Skill from its metadata and request the body and bundled files through the bounded `skill` tool. Chat also supports manual selection through `/skills` and `/skill`. The [harness](architecture.md#implementation-boundaries) keeps project instructions and manually selected bodies in the current system prompt. A saved session retains original Skill tool results locally. Rill replaces those results with a notice before sending earlier turns to the model for a reply or summary.

The [resource checks](evaluation.md#project-instruction-and-skill-checks) cover trust, conflicts, malformed files, links, path escape, permission refusal, selection, cancellation, context budget, compaction, session switching and headless mode. The [live run](evaluation.md#live-opencode-go-runs) exercises rule following, automatic Skill and resource loading, an independently checked file task, rule changes and session restore on a synthetic project. Automatic Skill generation, MCP tools, personal memory and background work remain outside this step.

### Step 4 · MCP tools (complete)

Both terminal clients can use [one local stdio server](cli.md#local-mcp-tools) for the tools the user names at launch. The [MCP checks](evaluation.md#mcp-checks) cover discovery, execution, the terminal display, interrupted calls and recovery without restoring permissions. Remote servers, OAuth, multiple servers, tool search and serving Rill capabilities remain outside this step.

### Terminal layout and model management (complete on Linux with tmux)

The [terminal checks](evaluation.md#phone-width-and-provider-checks) cover phone widths, model selection, reasoning settings and [local API keys](cli.md#provider-keys-and-thinking). Both clients identify the authorized project in the current instructions and keep the same tool grants. The tests use synthetic workspaces. Physical Termux and SSH input still need a device trial.

### Step 5 · Harness efficiency (in progress)

The [release task](evaluation.md#release-task) compares three successive summaries, restarts and recovery of an earlier decision. Repeat the comparison on varied files and ambiguous follow-up requests before enabling retrieval by default. Check missed constraints, uncertain tool effects, stream completeness and repeated calls before considering a change to the loop.

Measure representative file-reading and editing work with the same model, prompt, workspace, and independent outcome checks. Record model requests, tool calls, input and output tokens (including cache use), elapsed time, failures and recovery. Study MiniMax Code's tool output handling, cache-friendly context assembly, stream completeness and loop detection. Implement only improvements supported by the measurements. Compare programmatic tool calling (PTC) in an isolated trial if direct calls are demonstrably costly; any guest program must use the same restricted tool dispatcher with bounded resources. Do not replace the agent loop or introduce a JavaScript sandbox solely to match another project. A smaller token count cannot compensate for a failed task or a repeated side effect.

## Phase 3 · Tasks and coordination (planned)

The goal is to let the owner discuss one matter while Rill carries out another, return to unfinished work after a restart, and receive a useful follow-up when a condition changes. One primary conversation coordinates work; independent tasks do not become personal memories or replace that conversation.

Phase 3 retains Rill's existing turn entry point, model adapters, tool restrictions, sessions, context management, Skills, MCP and terminal clients. [Pi Durable](reference/pi-durable/README.md) and [Batty](reference/batty/README.md) are the main references for task persistence, recovery, worker ownership and scheduled work. [Orca](reference/orca/current-reading.md), [GSD Pi](reference/gsd-pi/README.md) and [MiniMax Code](reference/minimax-code/README.md) are references for separate assignments, verification evidence and result delivery. The [Pi ecosystem comparison](reference/pi-ecosystem/README.md#8-reference-priority-by-rill-development-stage) explains which mechanisms fit each step. Rill does not replace its harness with Pi Durable or adopt an entire coordinator. The existing local storage and public package APIs are the starting point; a new runtime, database or dependency is a separate choice.

The remaining Phase 2 efficiency checks stay open until verified. Establish the current test baseline before changing task execution; do not hold Phase 3 open for speculative optimization or introduce tool search, programmatic tool calling or a new context engine merely to match a reference project.

### Development steps

| Step | Runnable result | What demonstrates success |
|---|---|---|
| 1. Task records and recovery | Create, list, inspect, run, resume and cancel a saved task through a small terminal command. A task owns a stable ID, goal, workspace, linked session, state, attempts, evidence and remaining work. Execution is foreground only and uses Rill's existing harness. | A new process lists the same tasks and can safely continue an unfinished one. A repeated submission ID does not create a second task. An interrupted write is independently checked or reported as an unknown outcome; neither recovery nor resume blindly repeats it. Concurrent starts cannot own the same attempt. |
| 2. Background work | One background worker uses the existing harness while the primary terminal conversation remains available. A worker has a separate session, workspace, current grants, budget and cancellation; the task record remains authoritative. | Start a task, ask an unrelated question, inspect progress and cancel or finish the background task. Restart without losing its state, duplicating effects or injecting unrelated task history into the primary conversation. A task has one active execution owner. |
| 3. Worklines and delegation | A primary conversation coordinates at least two independent assignments with distinct goals and histories. Related work may be grouped by a workline. Workers return a bounded progress or final report with evidence and resulting file links. | Demonstrate a coding task and a research or planning task. A worker's completion or cancellation does not affect the other. A restarted coordinator can recover both assignments and deliver each final result once, without copying whole worker transcripts or accepting an obsolete report. |
| 4. External coding agents | Add one optional worker adapter for MiniMax Code using its [public packages](reference/minimax-code/README.md#public-packages). Evaluate its TypeScript SDK first; ACP is an alternative if it fits the same adapter contract. Rill continues to own task records, scope, budgets and outcome checks. | Delegate a synthetic coding task to a configured MCode instance in an isolated workspace with its own session and data directory. Stream progress, independently inspect file changes and run checks, resume when safe, cancel without affecting another task and preserve unknown outcomes. Ordinary Rill turns work without the adapter. |
| 5. Scheduled follow-ups | Save one deferred check with a deadline, source, success condition, reporting rule and cancellation state. A local scheduler wakes the task at the deadline; add recurring or event-triggered work only through the tested task interface. | Restart before a due check and demonstrate one result delivery, cancellation, bounded retry and no overlapping or duplicate run. An overdue occurrence follows a documented policy instead of silently disappearing or replaying every missed check. |

### Step 1 · Task records and recovery

The first step establishes the persistent task contract, not a worker queue or a new agent loop.

- A task is the owner's goal and execution scope; an attempt is one execution of that goal. Save their identities separately so a retry does not overwrite the evidence from a previous attempt. Link a normal Rill session rather than storing another copy of its transcript. A versioned local task store is the authority for task state. Choose the smallest suitable storage implementation; document migration, atomic update and ownership behavior.
- Use an explicit state transition for starting, completing, failing or cancelling work. Keep unfinished work inspectable after a process exits. An attempt that was interrupted during a possible external effect has an unknown outcome until evidence settles it. Save the intended operation before starting the effect and record the observed result afterward. A local transaction cannot make an external effect atomic; verify the actual result before deciding that it is safe to retry.
- Use a stable submission identifier for retries. A process must acquire execution ownership before running a task; a stale process or receipt must not overwrite a newer attempt. A second start while an attempt is active is rejected with a clear status. Apply the existing session locking, workspace and credential boundaries.
- A task record describes the requested scope, not a permanent permission. Starting or resuming an attempt uses the current launch-time grants; project instructions, saved history and task records cannot grant new access. Do not store API keys or raw tool secrets in the task record.
- Keep completion separate from model stop reasons and process exit codes. For a disposable file task, compare the resulting file with the expected content or run an independent check. If the expected result cannot be established, preserve the goal, prior evidence and unresolved outcome instead of marking success.

Test the task commands using a temporary data directory and synthetic workspaces. Cover successful execution, repeated submission, competing starts, cancellation, persistence, invalid records, storage migration, and process interruption before and after an observable file effect. Verify that a completed effect is not repeated on restart, conflicting evidence is not overwritten, and an unresolved effect stops further execution. Exercise the actual Rill launcher as well as the store functions. Use the [engineering practices](engineering.md#persisted-state-and-recovery) and [Pi Durable source study](reference/pi-durable/README.md#74-five-mechanisms-worth-studying-next-for-rill) for the recovery cases; the previous durable experiment remains in Git history at commit `f85909f`. Do not reinstate the old experiment as a production dependency.

### Phase 3 boundaries and acceptance

Each step needs its own implementation and independently verified terminal test before the next starts. Status transitions, scheduling, cancellation, duplicate prevention and result delivery belong in program code, not solely in prompts. A report from a model or a worker is a claim until the result has been checked.

External workers receive only the task information and access required for their assignment. Rill does not assume that an external process enforces Rill's tool restrictions: the adapter must establish and test filesystem, credential, network and cancellation boundaries. Reuse a verified adapter interface for later coding agents instead of installing every available agent.

At the end of Phase 3, test a synthetic personal-assistant workflow across a process restart: keep the primary conversation responsive, delegate two distinct assignments, verify their results, cancel one pending assignment and run a saved follow-up once. Record failures and unknown outcomes without replaying uncertain operations. Check that the existing Phase 1 and Phase 2 behavior remains intact.

Task state is not personal memory: it describes current commitments, progress and results. Personal knowledge and automatic learning, new clients, multiple machines, service federation, browser control and an autonomous swarm remain outside Phase 3. Personal memory work begins with its own design after the task lifecycle is verified.

## Next capabilities

The owner reviews each planned step before implementing it. Completing the next step does not authorize later steps or settle unresolved technology choices.

- Personal knowledge, cross-session recall, correction, forgetting and automatic memory learning require a dedicated design and the scenarios below. Revisit storage and retrieval when that work begins; do not choose a memory database because a reference project uses one.
- Automatic Skill learning, additional external coding-agent adapters, additional MCP capabilities, and longer unattended work can build on the tested foundations above.
- Additional clients, messaging channels, and device inputs remain outside the present terminal and single-machine scope.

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
