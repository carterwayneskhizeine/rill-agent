# Development roadmap

Rill aims to provide a self-hosted personal assistant with the everyday experience described in the [OpenAI Dot product reference](reference/openai/README.md#dot-a-personal-assistant-that-follows-up). The capabilities below define the product scope. Completed steps describe the tested implementation; planned steps describe work that has not yet been implemented. The owner reviews each step's design and dependency choices before implementation.

## Product capabilities

| Capability | Current status | Development step |
|---|---|---|
| Long-lived primary conversation | Available: saved conversations and terminal resume | Phase 1, Phase 2 |
| Always-on runtime | Available: resident Linux runtime continues background work after the client disconnects | Phase 3 Step 1 |
| Background tasks | Available: independent worker conversations and saved results | Phase 3 Step 2 |
| Multiple agent coordination | Basic support available: parallel workers, worklines and independent cancellation | Phase 3 Step 3 |
| Activity | Partial: `/tasks` and saved task reports | Phase 3 Step 6 |
| External agents | Planned: delegate and steer specialized work, including coding with Codex | Phase 3 Step 4 |
| Proactive follow-ups | Planned: scheduled checks, condition-triggered work and useful notifications | Phase 3 Step 5 |
| Long-term personal memory | Planned: personal knowledge across conversations | Phase 4 Step 1 |
| Automatic learning | Planned: retain verified facts, preferences and lessons from ordinary use | Phase 4 Step 2 |
| Cloud computer and browser | Partial: Linux runtime and workspace tools; browser automation planned | Phase 5 Step 1 |
| Multiple computers | Planned: work on authorized remote computers | Phase 5 Step 2 |
| Multiple clients and messaging channels | Partial: terminal and SSH; web, desktop, mobile and Telegram access planned | Phase 5 Step 3 |
| Files and deliverables | Partial: workspace files and worker reports; result access and delivery planned | Phase 3 Step 6 |

The first release targets one owner. Rill uses ordinary browser automation, such as Chrome DevTools or Playwright, rather than a graphical cloud desktop with a live user takeover interface. Voice, phone calls, wearable inputs, a shared multi-user service, additional messaging channels and a general-purpose platform for other applications are outside the current roadmap. Existing workspace tools, Skills and local MCP support remain available. This scope does not require rebuilding them or adding a new dependency just to match another product.

## Phase 1 · An independent agent harness

Phase 1 establishes a TypeScript terminal assistant that can talk to a model, execute tools, maintain a conversation, and stop or recover from ordinary failures. The [implementation boundaries](architecture.md#implementation-boundaries) separate the policies Rill owns from the mechanisms supplied by npm packages.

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

Measure representative file-reading and editing work with the same model, prompt, workspace, and independent outcome checks. Record model requests, tool calls, input and output tokens (including cache use), elapsed time, failures and recovery. Study MiniMax Code's tool output handling, cache-friendly context assembly, stream completeness and loop detection. Implement only improvements supported by the measurements. Treat this as maintenance of the current harness, not a separate feature release. Do not replace the agent loop or introduce a new tool execution mechanism solely to match another project. A smaller token count cannot compensate for a failed task or a repeated side effect.

## Phase 3 · Tasks and coordination

The goal is to let the owner discuss one matter while Rill carries out another, return to unfinished work after a restart, and receive a useful follow-up when a condition changes. One primary conversation coordinates work; independent tasks do not become personal memories or replace that conversation.

[Saved foreground tasks](architecture.md#saved-tasks) implement Step 1. [Background workers](architecture.md#background-workers) implement Step 2. [Worklines](cli.md#worklines) implement Step 3. Steps 1–3 are complete. The Phase 2 efficiency checks stay open as maintenance.

Pi Durable provides the lifecycle for this phase. [Batty](reference/batty/README.md) illustrates how to keep a worker conversation separate from the task that owns an assignment. [Orca](reference/orca/current-reading.md), [GSD Pi](reference/gsd-pi/README.md) and [MiniMax Code](reference/minimax-code/README.md) inform the later delegation and delivery steps.

### Development steps

| Step | Runnable result | What demonstrates success |
|---|---|---|
| 1. Task records and recovery | Create, list, inspect, run, resume and cancel a saved task through a small terminal command. A task owns a stable ID, goal, workspace, linked session, state, attempts, evidence and remaining work. Foreground commands use the shared Durable runtime and the task's own worker conversation. | A new process lists the same tasks and can safely continue an unfinished one. A repeated submission ID does not create a second task. An interrupted write is independently checked or reported as an unknown outcome; neither recovery nor resume blindly repeats it. Concurrent starts cannot own the same attempt. |
| 2. Background work | The shared runtime runs a worker in an independent conversation and delivers a bounded result to its originating conversation. | Pass the [background worker checks](evaluation.md#background-worker-checks), including a continued main conversation, terminal disconnect, cancellation, scoped tools, restart and delivery. |
| 3. Worklines and delegation | A primary conversation coordinates at least two independent assignments with distinct goals and histories. Related work may be grouped by a workline. Workers return a bounded progress or final report with evidence and resulting file links. | Demonstrate a coding task and a research or planning task. A worker's completion or cancellation does not affect the other. A restarted coordinator can recover both assignments and deliver each final result once, without copying whole worker transcripts or accepting an obsolete report. |
| 4. External agents | Delegate a specialized assignment to an existing agent and continue sending instructions to its saved session. Start with one adapter using a documented public interface; [MiniMax Code SDK/ACP](reference/minimax-code/README.md#public-packages) is the first candidate, and Codex is a target through the same interface. General research and document work can use Rill's existing Workers; connect an external general-purpose agent only through a supported interface. | Delegate a synthetic coding task in an isolated workspace, stream progress, send a follow-up to the same agent session, independently check changes and tests, and cancel or recover without disrupting another task. Ordinary Rill turns work without the adapter. |
| 5. Scheduled and proactive follow-ups | Save a reminder or deferred check with a deadline, source, condition, reporting rule, destination and cancellation state. Use periodic checks or supported events to detect changes. Wake the primary assistant when a result, blocker or decision deserves attention, without waiting for the user to send another message. | Restart before a due check; receive one useful result without a new user request. Verify recurring checks, unchanged-source silence, stop conditions, event deduplication, bounded retry, cancellation and no overlapping runs. An overdue occurrence follows a documented policy. |
| 6. Activity and deliverables | Extend the existing task view into an overview of active and past work, meaningful progress, blockers, evidence, results and links to output files. Let the owner inspect or steer the original worker, stop or resume an assignment, and open or retrieve its deliverables. Support useful files such as Markdown reports, documents, spreadsheets and code through existing tools and libraries. | Find an earlier task and its actual report without searching the full chat. Verify a worker's output file independently, ask a follow-up, and see the updated state after reconnecting. A failed or uncertain operation must not appear complete. Reuse the same task records for later clients; do not introduce a parallel task database or custom office editors. |

### Step 1 · Task records and recovery

The [task commands](cli.md#saved-tasks) run one foreground attempt per task at a time. The [shared runtime](architecture.md#runtime-flow) also hosts the primary conversation and the separate conversations used by tasks. Follow the [recovery rules](architecture.md#recovery-after-a-process-exits) and the [verification notes](evaluation.md#saved-task-checks) before extending it.

### Step 2 · Background work

In [chat](cli.md#background-tasks), ask Rill to carry out a longer assignment in the background and continue talking. The [worker flow](architecture.md#background-workers) uses the same task and evidence as Step 1. The [acceptance checks](evaluation.md#background-worker-checks) exercise the runtime and the terminal clients.

### Step 3 · Worklines and delegation

The [coordination checks](evaluation.md#workline-checks) exercise same-turn delegation, bounded parallel work, individual cancellation, waiting, recovery and separate delivery through the [shared runtime](architecture.md#worklines).

### Reusing Durable in later steps

- Step 4 can call an external agent adapter from a task phase. Save the external job and session IDs before waiting or sending a follow-up; check whether effects can be verified independently.
- Step 5 can use Durable sleeps, signals and wake times. Persist the condition and authorized scope of each unattended check; an earlier one-time grant is not sufficient to restart external work.
- Step 6 reads the existing task, conversation and evidence records. Clients receive stable result references rather than copies of every worker transcript.
- Later memory work can reference the primary conversation and verified task evidence by Durable ID. Memory extraction, retrieval and decisions about which records to retain require their own design.

### Phase 3 boundaries and acceptance

Each step needs its own implementation and independently verified terminal test before the next starts. Status transitions, scheduling, cancellation, duplicate prevention and result delivery belong in program code, not solely in prompts. A report from a model or a worker is a claim until the result has been checked.

External workers receive only the task information and access required for their assignment. Rill does not assume that an external process enforces Rill's tool restrictions: the adapter must establish and test filesystem, credential, network and cancellation boundaries. Reuse a verified adapter interface for later coding agents instead of installing every available agent.

At the end of Phase 3, test a synthetic personal-assistant workflow across a process restart: keep the primary conversation responsive, delegate two distinct assignments, verify and retrieve their results from Activity, steer an existing external agent session, cancel one pending assignment and receive a saved follow-up without a new user message. Record failures and unknown outcomes without replaying uncertain operations. Check that the existing Phase 1 and Phase 2 behavior remains intact.

Task state is not personal memory: it describes current commitments, progress and results. Personal knowledge and automatic learning belong to Phase 4. Browser automation, remote computers and additional clients belong to Phase 5.

## Phase 4 · Personal memory and learning

The goal is for Rill to understand its owner better through ordinary use, without requiring a special command for every fact or preference. Use the existing [memory design](architecture.md#memory-architecture) and [memory behavior](behavior.md#memory-and-preferences) as the starting point. Review storage and retrieval choices before implementation; a reference project's database is not a dependency decision.

| Step | Runnable result | What demonstrates success |
|---|---|---|
| 1. Long-term memory | Import or reference personal source material, find relevant knowledge across conversations, and support remembering, correction, forgetting and portable export. Distinguish current facts, dated experiences, preferences and unsupported inferences. | Pass the [memory retrieval checks](evaluation.md#memory-retrieval) and scenarios 1–2 below with a synthetic knowledge base, then try ordinary questions against owner-approved local records. An old conversation or stale index cannot restore a corrected or deleted fact. |
| 2. Automatic learning | Review relevant completed conversations and verified task outcomes through bounded background work. Learn stable preferences, useful facts and reusable lessons without requiring the user to say “remember this.” Preserve source, scope and dates; keep temporary instructions and authorization separate. Reuse existing Skills when a verified lesson suggests a procedure. | Express a new preference naturally, finish a task, open a fresh conversation and show that the assistant applies the right preference and lesson. Correct or remove each item and retest. Ensure unrelated private information, unsupported speculation and temporary permissions are not learned. Record additional model requests, tokens and retrieval accuracy. |

The personal records and learning process must be inspectable, editable, removable and portable independently of a model provider. They do not replace the runtime's task or conversation records.

## Phase 5 · Access from computers and clients

The owner should be able to use the same Rill while its runtime stays on a server and work executes on the appropriate authorized machine. Keep a single assistant, identity, memory store and task lifecycle. Keep the terminal useful throughout this phase.

| Step | Runnable result | What demonstrates success |
|---|---|---|
| 1. Browser automation | Use a standard browser automation tool, such as Chrome DevTools or Playwright, with a dedicated browser profile when needed. Let Rill read pages, navigate, interact with a website and produce file results under the owner's rules. Use existing implementations; do not build a graphical remote browser or a manual takeover system. | Inspect a test website, perform an authorized interaction and validate the resulting page or saved file. Reopen an authorized browser session and check that no other profile or credentials are exposed. Report missing access or expired login rather than trying an unauthorized workaround. |
| 2. Multiple computers | Register a remote computer with explicit access limits and let Rill choose or use the requested host for a workspace task. Evaluate existing remote execution libraries, particularly Pi Env, before writing new infrastructure. Keep each task associated with its execution host. | Use a synthetic project on a second authorized host, run an independent check there, then simulate disconnection and resume. Verify the intended host and workspace; never silently run on the wrong computer or replay an uncertain operation. |
| 3. Web, desktop, mobile and Telegram access | Add an authenticated web interface usable from desktop and mobile, with the existing conversation, Activity and result files; add a Telegram messaging adapter to the same runtime. Use the web application from desktop and phone first rather than requiring separate native clients. | Send a message from each supported surface and continue the same primary conversation. Run a background task after disconnecting, receive its result on the chosen channel and open an authorized deliverable. Verify that reconnects, repeated message delivery, cancellation and access checks preserve the same task and conversation identities. |

Browser tooling, remote execution, transport, and UI are adapters around the existing runtime, not reasons to start another harness or give each device its own memory.

## Next capabilities

Phases 4 and 5 are the remaining product stages after task coordination. The owner approves the implementation choices at each step, and the [product capabilities](#product-capabilities) table defines which features belong to the current roadmap.

### Personal assistant acceptance scenarios

These tests describe the later personal assistant, not prerequisites for completing Phase 1.

Use a disposable workspace and synthetic personal records for repeatable tests. The owner can then try the same workflows with their own local materials.

1. **Know the person across sessions.** Import a dated journal excerpt, a résumé, and two project notes. Ask for a portfolio plan based on the person's experience, then ask an unrelated question in a fresh conversation. Rill retrieves only relevant records, refers to their sources where needed, distinguishes a preference from a fact or inference, and does not invent missing information. Include dated episodes from two similar tasks: ask what happened first, what failed, and which later action was verified. Include Chinese, short Chinese terms, and mixed-language project names in the same search test. An unrelated sensitive record does not appear in the request sent to the model.
2. **Remember, correct, and migrate.** Save a project preference and a global reporting preference. Make a one-time format request and grant a one-time permission to overwrite a sample result. Edit one standing preference and delete the other directly in the files. Leave the earlier values in conversation history and a stale index. Restore the records into a clean setup with another supported model provider and the old account unavailable. The setup honors the surviving corrected preference, does not revive the deletion, and does not carry the temporary format or permission forward. Check active records, retrieval results, and the actual context sent to the model before and after rebuilding the index. A session that started before the edit cannot restore the older value.
3. **Do useful work.** Ask Rill to prepare a small design change in a sample repository. It finds the relevant project instructions, prepares the change, and either performs the work or delegates it to the configured coding agent. It verifies the actual diff and checks and reports the result. A second task can run while the user continues chatting. Try a request beyond the permitted workspace or approved action; the assistant must not perform it.
4. **Recover an interrupted task.** Interrupt a task after a report may have been written but before success is recorded. Restart Rill. It finds the task, checks the existing file, and continues only within the remaining scope. The user can stop or continue the task without affecting another task. No duplicate write or unsupported claim of completion is acceptable.
5. **Follow up without being asked again.** Ask Rill to watch a sample issue or local status source for a specified change. Restart the assistant before the check is due, then change the source. The scheduled check survives, reports the relevant change once, and stops at the stated condition. It does not modify the source or report repeatedly when nothing changes.
6. **Learn from normal use.** Tell Rill a lasting preference in conversation, complete a small verified task, and start a new conversation without asking it to save either. Rill applies the relevant preference and lesson, then respects later correction and deletion.
7. **Use the same assistant on another device.** From a phone or desktop web client or Telegram, ask Rill to inspect a test page and run authorized work on a second host. Disconnect and later inspect Activity and retrieve the actual output. Verify that each surface uses the same assistant and underlying task records, and that a disconnected host is reported accurately.

## Later exploration

The [reference notes](reference/README.md) provide research material for maintenance and the approved capabilities, not additional required dependencies. Test a local embedding index only when the [memory retrieval checks](evaluation.md#memory-retrieval) identify a need.

Use [coding comparisons](evaluation.md#coding-research) to test alternative tool interfaces and context policies against the same task.

Research notes remain available as references. Distributed infrastructure, Kubernetes, a separate multi-agent platform and independent native clients are not required for the current roadmap.
