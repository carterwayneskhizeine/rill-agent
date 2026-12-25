# The review after a turn in hermes-agent

> Historical source reading for [Hermes Agent](https://github.com/NousResearch/hermes-agent), written for an earlier research project. The dates, source paths, and measurements below refer to the original reading, not a new check; Rill has not repeated them. The design described is the earlier project's, not a Rill requirement.

> What the earlier project takes: the review hermes-agent runs after a turn — what starts it, the model it runs on, the tools it may call, what it writes, whether a write waits for a person, how a person sees it, what happens to the main session's prompt cache, and what happens when it fails. Read in the clone on 2026-11-27 at the latest head; paths are relative to the root of the `hermes-agent` repository. Paths under the agent's home (`~/.hermes/...`) are where the running agent keeps its state, not files in the repository. The design this serves is the earlier project's agent runtime design section 1 and the earlier project's phase plan, ticket 10.

## What the earlier project uses

The review is one autonomous fork of the agent, not a separate reviewer program. After the agent has answered, a daemon thread builds a copy of the agent, by default with the parent's runtime, replays the conversation to it, and asks it whether anything should be saved to memory or changed in the skills. The fork writes into the same stores the foreground agent uses, and the earlier project's restricted tool set is enforced on the way to dispatch, not by removing tools from what the model is told it has (`agent/background_review.py`).

The earlier project's design runs its own code in the user's container, on the user's own model key (the earlier project's agent runtime design section 1). What it takes from here is the shape of the review, not the extension point.

## What starts it, and when

- **Two counters.** A memory review falls due every `memory.nudge_interval` user turns (default 10), counted only when the memory tool is available and a memory store exists. A skill review falls due every `skills.creation_nudge_interval` tool-calling iterations (default 10), counted only when `skill_manage` is among the agent's tools (`agent/turn_context.py`, `_tick_memory_nudge`; `agent/review_signals.py`, `skill_review_due`; defaults in `agent/agent_init.py` and `hermes_cli/config_defaults.py`).
- **At the end of the turn.** The skill counter is read once at the end of the turn; the memory decision was made when the turn started. A review is spawned after the reply has been delivered, never before it, and only when the turn produced a final response and was not interrupted (`agent/turn_finalizer.py`, `_mirror_turn_to_memory`). The Codex runtime path makes the same decision and spawns the same fork (`agent/codex_runtime.py`, `_finish_codex_turn`).
- **Suppressed for.** A delegated child (`_delegate_depth > 0`), a turn marked `skip_background_review` (cron, managed worker), and an installation whose `auxiliary.background_review.enabled` is false. A config read that fails leaves automatic reviews enabled and logs a warning (`run_agent.py`, `_spawn_background_review`; `agent/background_review.py`, `load_background_review_settings`).
- **On demand.** `/refine` spawns the same fork explicitly, with optional steering text, bypassing the automatic gates and marking the run attended (`run_agent.py`; `tui_gateway/methods_slash.py`).
- **Deferred on a managed local model.** When the review's runtime is the llama-server the installation manages, the review is queued instead of monopolizing the GPU the next prompt needs: one slot per session, the newest conversation snapshot replaces the older one, and it is dispatched when the machine has been quiet; an item older than `defer_max_age_s` (default 30 minutes) is dispatched regardless. `auxiliary.background_review.defer: never` restores an immediate spawn, and an explicit `/refine` never defers (`agent/review_idle_queue.py`).
- **A person's turn always wins.** A live turn cancels a running review and waits at most 2 seconds for it to acknowledge, then proceeds; a deferred review that a live turn preempted is requeued at most three times (`agent/background_review.py`, `cancel_background_review_for_live_turn`; `run_agent.py`, `_maybe_requeue_preempted_review`).

## The model it runs on

- **The main model by default.** `auxiliary.background_review` defaults to `provider: "auto"`, `model: ""`, which means inherit: the fork takes the parent's provider, model, credentials, request overrides and cached system prompt, so its first request reads the parent's warm prefix cache (`hermes_cli/config_defaults.py`; `agent/background_review.py`, `_resolve_review_runtime`).
- **A different model is opt-in.** Setting `auxiliary.background_review.provider` and `.model` to another concrete model routes the fork there. The cache is cold in that case, so the fork replays a compact digest instead of the full snapshot: the last 24 messages verbatim, with older turns collapsed into one summary (`_digest_history`, `_resolve_review_runtime`).
- **Reasoning effort is inherited, not chosen.** While the review stays on the main model, a configured `reasoning_effort` is ignored so that the request bytes keep the parent's cache prefix; routing to another model is how a different effort is obtained, and a one-time warning says so (`_warn_ignored_reasoning_effort`; the note in `hermes_cli/config_defaults.py`).
- **A route that cannot be resolved falls back to the main model**, logged and shown to the person once, rather than silently running nowhere (`_warn_review_routing_fallback`).
- **Bounds.** One review is capped at 16 iterations. Its aggregate input tokens are capped at 75% of the review model's context window and never above 600,000, with a fixed 120,000 when the window is unknown; `auxiliary.background_review.max_input_tokens` overrides it, and a value of zero or less means unlimited (`_REVIEW_MAX_ITERATIONS`, `_review_input_token_budget`).

## The tools it may call

- **A dispatch-side whitelist.** The fork's advertised `tools[]` stays byte-identical to the parent's, so the prompt-cache prefix is unchanged; the whitelist is checked when a tool call is dispatched (`_review_tool_whitelist`, `_run_review_fork`).
- **Allowed:** the `skills` toolset (`skills_list`, `skill_view`, `skill_manage`), the `memory` toolset when memory is enabled and the memory trigger fired, and the read-only file tools `read_file` and `search_files`. `auxiliary.background_review.extra_tools` admits named parent tools, such as a proposal tool.
- **Denied:** `write_file`, `patch`, `terminal` and every other tool. The denial message names `skill_manage` as the substitute, so a denied write redirects the model instead of starting a retry loop.
- **No prompts to a person.** Dangerous-command guards resolve to deny instead of asking, and a missing secret is skipped instead of opening a prompt on the person's screen after the turn ended (`_bg_review_auto_deny`, `_bg_review_skip_secret`).
- **`skill_manage`'s own guards.** A review must have loaded a file in this review before it may patch or rewrite it; it may not delete a skill that is not curator-managed, or one that is pinned, locked, bundled, hub-installed or external. A pinned skill refuses deletion only; a locked skill refuses every mutating action (`tools/skill_manager_guards.py`).

## What it writes

- **Memory, in one of two stores.** `USER.md`, a file in the agent's home (the memory tool's `user` target), for who the person is and how they want work done; `MEMORY.md` (the `memory` target) for facts about the environment — tool quirks, project conventions, paths and endpoints. The prompt tells the fork to put one fact in one store, never both, and to save only facts grounded in the conversation: no inferred traits, no one-off request turned into a standing preference (`_MEMORY_ROUTING_BLOCK`).
- **A bounded store.** Each store has a character budget (default 2,200 for `MEMORY.md`, 1,375 for `USER.md`). A write over budget returns an error with the current entries and asks the model to consolidate, rather than truncating (`tools/memory_tool_store.py`).
- **Skills, through `skill_manage`.** Create, patch, write or remove a supporting file, or delete. The prompt asks for class-level skills: a `SKILL.md` of always-on rules and a small topical `references/` set, the rule before the incident, and no PR numbers, dates or quoted transcripts. It refuses to record environment failures, negative claims about tools, transient errors, one-off task narratives and untested dead ends (`_SKILL_REVIEW_PROMPT`, `_LESSON_LAYER_BLOCK`, `_DO_NOT_CAPTURE_BLOCK`).
- **Nothing else.** The fork's own final text is not published back to the session; only a summary of the successful memory and skill actions is.

## Whether a write lands at once or waits for a person

- **By default it lands at once.** The module's opening comment says it plainly: the review's writes go straight to the memory and skill stores. There is no approval queue standing between a review and a write.
- **One standing exception: destructive memory edits by an unattended review.** `patch`, `replace` and `remove` are never applied by a fork nobody attended; they are written to the pending store and the tool result says the proposal was staged for approval. `add` is not gated, and an explicit `/refine` is attended, so it keeps the full operation set. The decision is in `tools/memory_tool.py` (`_background_delete_gate`), keyed on `tools/skill_provenance.py` (`is_unattended_review`). A staging failure refuses the write rather than applying it.
- **One opt-in gate: `memory.write_approval` and `skills.write_approval`**, both off by default (`tools/write_approval.py`). When one is on, a memory write prompts inline in an interactive CLI or stages; a skill write always stages regardless of origin. With the gate off, both commit directly.
- **What lands is auditable.** Every skill mutation, by any actor, appends an entry to the skill ledger while the ledger is enabled, which it is by default with before and after file manifests, so a bad review change can be restored ([curator.md](curator.md), "The ledger, the snapshot, and undoing one change").

## How a person sees what it produced

- **A summary at the end of the review.** The successful memory and skill tool results are turned into a short action summary and printed by the agent, then passed to a callback the gateway uses to deliver it (`_publish_review_summary`, `summarize_background_review_actions`). `display.memory_notifications` selects the form: `off`, `on` (generic lines such as "Memory updated", the default), or `verbose` (content previews).
- **A staged proposal surfaces there too.** The fork's own summary is never published, so a staged consolidation is reported through the action summary or it would be lost; that is why the report carries it (`_action_lines`, `proposal_staged`).
- **Reviewing a staged write.** `/memory pending` and `/skills pending` list staged writes, with `approve <id>`, `reject <id>` and `approval <on|off>` (`/skills` adds `diff <id>`, which shows the exact change); the handler is shared by the CLI, the TUI/desktop client and the chat gateway (`hermes_cli/write_approval_commands.py`; `tui_gateway/methods_tools.py`).
- **Nothing else is shown.** The fork's transcript is not merged into the session's.

## What is done to the main session's prompt cache

- **The cache is shared, not rebuilt.** The fork inherits the parent's cached system prompt and its exact advertised tool list, so its first request reads the same prefix cache. The main conversation and its cache are never touched (`agent/background_review.py`; `_review_tool_whitelist`).
- **The writes do not enter the prompt either.** Memory is injected as a frozen snapshot taken at session start, so a review's memory write lands on disk and takes effect at the next session; a skill change lands on disk too, the skill index cache is cleared so the change is seen, and the changed content is loaded the next time the skill is used (`tools/memory_tool.py`; `tools/skill_manager_tool.py`, `clear_skills_system_prompt_cache`).
- **The review is silent to other threads.** Its stdout and stderr are redirected for its own thread only, so a gateway thread's output is not swallowed for the tens of seconds a review runs (`agent/thread_scoped_output.py`, `thread_scoped_silence`).

## What happens when it fails

- **A failure is logged, attributed and shown.** The exception is logged as "Background memory/skill review failed", recorded against the session's usage counters as an error, and surfaced to the person as an auxiliary-task failure notice (`_run_review_in_thread`; `_emit_auxiliary_failure`). Actions that already landed stay landed.
- **Nothing is retried automatically**, except a deferred review that a live turn preempted, which is requeued up to three times (`_maybe_requeue_preempted_review`).
- **A model that cannot carry tool calls is skipped before the fork starts**, with a warning that names the route to configure; otherwise the fork would pay a full spawn and write nothing (`_parent_can_emit_tool_calls`).
- **A broken config fails open**: automatic reviews stay enabled, with a warning, rather than silently switching off (`load_background_review_settings`).
- **A summary that cannot be built is treated as empty**, so a malformed tool result does not discard actions that completed (`summarize_background_review_actions`, and the coercion around it).
- **A cancellation ends the review without failing the turn.** The person's turn proceeds after the 2-second acknowledgement deadline.

## The `/review` command is not this review

`agent/review_engine.py` implements `/review`, a person-invoked full-privilege reviewer subagent dispatched on the delegation rail with its own `auxiliary.review` model settings. It reads the recent conversation and reports defects. It is not the automatic post-turn review described here, and it is not an approval or write path for memory or skills.

## Where it is in hermes-agent

| Path | What it holds |
|:--|:--|
| `agent/background_review.py` | The fork and the review: spawn, prompts, whitelist, cancellation, action summary, usage attribution |
| `agent/turn_finalizer.py` | The end of the turn that decides on and spawns the review |
| `agent/turn_context.py` | The memory counter |
| `agent/review_signals.py` | The skill trigger and the read-only signals a plugin sees |
| `agent/codex_runtime.py` | The same spawn on the Codex runtime path |
| `run_agent.py` | `_spawn_background_review`, the deferral decision, the requeue |
| `agent/review_idle_queue.py` | Deferral to machine idle on a managed local model |
| `agent/review_engine.py` | `/review`, the person-invoked full-privilege reviewer |
| `agent/agent_init.py` | The counters' starting values and the agent's review slots |
| `hermes_cli/config_defaults.py`, `hermes_cli/config_defaults_auxiliary.py` | `auxiliary.background_review` and its meaning |
| `tools/memory_tool.py`, `tools/memory_tool_store.py` | The memory tool, its two targets, its budgets and its staging of destructive writes |
| `tools/skill_manager_tool.py`, `tools/skill_manager_guards.py` | `skill_manage` and the guards a review's write meets |
| `tools/skill_provenance.py` | The write origin and attendedness the guards key on |
| `tools/skills_tool.py` | `skill_view` and the use and view counters it bumps |
| `tools/write_approval.py`, `hermes_cli/write_approval_commands.py` | The opt-in gate, the pending store and the review surface |
| `tui_gateway/methods_tools.py` | `/memory` and `/skills` pending review in the TUI, desktop and gateway |
| `toolsets.py` | The `skills` and `memory` toolsets the whitelist is built from |

## How we know it holds

Read in hermes-agent's source on 2026-11-27. No check in the earlier project's phase plan proves a hermes-agent fact, so every statement here was read in the files named on this page; nothing was run.

## Comparison with the earlier project's design

Section 1 of the earlier project's agent runtime design states the earlier project's design. Where hermes-agent does something else, this table says so; the design is not changed.

| The design says | The source does |
|:--|:--|
| An automatic review runs after each task, on a cheaper model | It runs at the end of a turn when a counter falls due — every 10 user turns for memory, every 10 tool-calling iterations for skills — on the main model by default. A different, possibly cheaper, model is opt-in per installation; one is not chosen for the person. |
| Approval before anything lands: automatic writes to memory and to skills are staged separately and take effect only after a human approves | Memory additions and skill changes commit at once. Only destructive memory edits by an unattended review are staged for approval. The write-approval gate that stages both subsystems exists but is off by default. |
| Review agents have a restricted tool set — notably no direct file writes | Holds. The fork may call the memory and skill tools plus `read_file` and `search_files`; `write_file`, `patch` and `terminal` are denied at dispatch and the denial names `skill_manage` as the substitute. |
