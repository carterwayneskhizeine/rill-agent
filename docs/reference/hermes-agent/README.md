# Hermes Agent

[Public repository](https://github.com/NousResearch/hermes-agent). Hermes Agent is a Python personal-assistant agent that runs in a terminal, on chat platforms, through TUI and desktop clients, over API and ACP surfaces, and as scheduled work. One agent loop sits behind these surfaces, surrounded by model adapters, tools, MCP, plugins, Skills, memory, session storage, subagents, approvals, hooks, and background maintenance.

This note was read from the local clone on 2026-12-25 at commit `1261676a9f96ed9251117f53439177242f39067b` on `main`, which matched `origin/main`. The checkout was clean, so no pull or worktree was needed. The investigation was static: no tests, model requests, services, private memory, credentials, or production conversations were used, and neither the source checkout nor Rill's product code was changed. Paths below are relative to the Hermes source root at that commit. The [source map](#source-map) links the main files at the fixed commit.

**How to read the claims.** "Code" means a branch, validation, persisted state, or call relationship in the source. "Prompt" means text sent to the model that the code does not enforce. "Default" means a value in `hermes_cli/config_defaults.py`; a deployment may override it. "Test exists" means a pytest file covers the described behavior; no test was run for this note. A risk marked as an inference was not reproduced.

Two earlier pages from the 2026-11-27 reading remain alongside this note and describe two mechanisms in greater detail: [background review](background-review.md) and the [skill curator](curator.md), with the [earlier source reading](prior-reading.md) and its source map. They were written for an earlier project and refer to its design; this note uses the current checkout and the Rill design.

## 1. Hosts, core, and module boundaries

Hermes has several execution hosts but one agent loop. The host owns input admission and delivery; `AIAgent` owns the model turn.

| Part | What it owns |
|---|---|
| CLI | `HermesCLI` in `cli.py` runs an interactive terminal session. `_chat_run_agent` in `hermes_cli/cli_chat_turn_mixin.py` calls `AIAgent.run_conversation` on an agent thread and keeps the conversation history. |
| Chat gateway | `GatewayRunner` in `gateway/run.py` is the long-lived process for messaging adapters, session ownership, watchers, notifications, API access, and scheduled and background work. A platform message reaches `_handle_message` → `_handle_message_with_agent` → `TurnRunner.run_sync` → `run_conversation`. |
| TUI gateway | `tui_gateway/entry.py` is a stdio JSON-RPC host, not only a renderer. `_run_prompt_submit` in `tui_gateway/prompt_turn.py` runs a turn on its own thread and calls `run_conversation`. |
| ACP | `GatewayACPAgent` in `acp_adapter/gateway_server.py` projects the profile gateway through `GatewayClient`; it does not create another execution owner. |
| Cron and idle work | `cron/scheduler.py` runs due jobs. `run_idle_jobs` in `hermes_cli/plugins_idle_tasks.py` calls background maintenance such as the curator from gateway, web, CLI, and TUI startup or idle paths. |

The core is `AIAgent` in `run_agent.py`, with construction in `agent/agent_init.py`. Its public `run_conversation` is a turn lease and admission wrapper in `agent/turn_facade.py`; the actual loop is `_run_conversation_turn` in `agent/conversation_loop.py`. Files named `agent/turn_*.py` are phase helpers called by that loop, not separate loops. Model calls are normalized to one OpenAI-style message shape and can use five provider request modes: `chat_completions`, `codex_responses`, `anthropic_messages`, `bedrock_converse`, and `codex_app_server`.

The loop is synchronous within a turn: it calls a model, runs any tool round, and loops until the turn ends. Hosts run it on a separate thread so their event handling can continue. Background review, memory synchronisation, delegated children, gateway watchers, cron jobs, and process readers are separate work around that turn. One process can serve several profiles; profile homes, credentials, and tool scopes are carried through profile helpers and `ContextVar` scopes instead of a hard-coded home.

```mermaid
flowchart TB
    subgraph Hosts["Conversation hosts"]
        CLI["HermesCLI<br/>cli.py"]
        GW["GatewayRunner<br/>gateway/run.py"]
        TUI["tui_gateway<br/>prompt_turn.py"]
        ACP["GatewayACPAgent<br/>acp_adapter/gateway_server.py"]
        CRON["cron/scheduler.py"]
    end

    subgraph Core["Agent core"]
        FACADE["TurnFacadeMixin.run_conversation<br/>agent/turn_facade.py"]
        LOOP["_run_conversation_turn<br/>agent/conversation_loop.py"]
        CONTEXT["build_turn_context<br/>assemble_api_request"]
        ROUND["run_tool_round<br/>agent/turn_tool_round.py"]
        FINAL["finalize_turn<br/>agent/turn_finalizer.py"]
    end

    subgraph Capabilities["Capability edge"]
        PROVIDERS["model request and transport<br/>agent/turn_api_call.py"]
        TOOLS["tool execution<br/>agent/tool_executor.py<br/>tools/calls.py"]
        REGISTRY["registry and schemas<br/>tools/registry.py<br/>tools/schemas.py"]
        MCP["MCP, plugins, Skills<br/>tools/mcp/<br/>hermes_cli/plugins.py"]
        ENV["terminal backends<br/>terminal_backends/"]
    end

    subgraph Background["Background work"]
        REVIEW["background review<br/>agent/background_review.py"]
        CURATOR["curator and idle jobs<br/>agent/curator.py"]
        CHILDREN["delegated children<br/>agent/subagents/"]
        IDLE["run_idle_jobs<br/>hermes_cli/plugins_idle_tasks.py"]
    end

    subgraph Stores["Persistent state"]
        DB["state.db<br/>persistence_assembly.py"]
        RPC["RuntimeSessionStore RPC<br/>agent/runtime_session_store.py"]
        FILES["profile files<br/>memories/, skills/, cron/"]
    end

    CLI --> FACADE
    GW --> FACADE
    TUI --> FACADE
    ACP --> GW
    CRON --> FACADE
    FACADE --> LOOP
    LOOP --> CONTEXT
    LOOP --> PROVIDERS
    LOOP --> ROUND
    ROUND --> TOOLS
    TOOLS --> REGISTRY
    TOOLS --> MCP
    TOOLS --> ENV
    LOOP --> FINAL
    LOOP --> DB
    ROUND --> DB
    DB --> RPC
    TOOLS --> FILES
    FINAL --> REVIEW
    REVIEW --> TOOLS
    IDLE --> CURATOR
    CURATOR --> TOOLS
    CHILDREN --> FACADE
    GW --> IDLE
    CLI --> IDLE
```

Gateway-owned sessions have one writer: the gateway's `RuntimeSessionStore`. Workers that execute a turn for that session send transcript operations over RPC and keep a pending journal; they do not open the canonical session database themselves. A direct CLI turn owns its own session and passes its history to the agent as a list. The [session](#8-persistence-recovery-and-background-work) section describes the write rules.

## 2. One message and its record

`build_turn_context` in `agent/turn_context.py` copies the caller's history, appends the new user row, restores or builds the system prompt, and hydrates counters. `_bind_turn_identity` assigns a durable `session_id`, a per-task `task_id`, and a per-turn `turn_id`; API requests get their own IDs. The turn's returned `messages` list is authoritative because compaction, repair, and steering can rewrite it.

```mermaid
sequenceDiagram
    autonumber
    participant Host as Host
    participant Facade as AIAgent.run_conversation
    participant AgentLoop as conversation_loop
    participant Req as turn_request_assembly
    participant Model as provider transport
    participant Round as run_tool_round
    participant Exec as tool_executor and tools.calls
    participant DB as session persistence
    participant Fin as turn_finalizer

    Host->>Facade: history and new user message
    Facade->>Facade: admit turn lease, bind task and turn ids
    Facade->>AgentLoop: run_conversation
    AgentLoop->>DB: append and flush the user row
    loop each model request
        AgentLoop->>Req: assemble_api_request
        Req->>DB: read active history and replay carriers
        Req-->>AgentLoop: request copy, tools, cache markers
        AgentLoop->>Model: build request payload and call provider
        Model-->>AgentLoop: assistant text or tool calls
        alt response has tool calls
            AgentLoop->>Round: run_tool_round
            Round->>DB: persist assistant tool-call row before execution
            Round->>Exec: run calls, with safe calls allowed to overlap
            Exec-->>Round: tool result, refusal, or error JSON
            Round->>DB: persist each tool result row
            Round-->>AgentLoop: append results and continue
            Note over Round,DB: Live transcript order stays the model's call order. Results become durable as they finish.
        else final text
            AgentLoop->>AgentLoop: response and stop checks, which may continue the turn
            AgentLoop->>DB: persist the accepted assistant row
            AgentLoop->>Fin: finalize_turn
            Fin-->>Host: final_response, messages, exit reason
        end
    end
```

### The record

History is a list of OpenAI-style dictionaries with roles `system`, `user`, `assistant`, and `tool`. An assistant row can carry `tool_calls: [{id, function: {name, arguments}}]`, `finish_reason`, reasoning fields, and provider replay carriers. A result row carries `tool_call_id`, `name`, `tool_name`, and `content`. Internal keys beginning with `_` are stripped before sending; an `api_content` sidecar can replace visible content on the wire without changing the stored row.

The assistant tool-call row is persisted before any tool executes. If that persistence fails, the turn breaks with `session_persistence_failed` before side effects. Each result row is persisted after its call returns and before the next model request. Durable rows carry a `message_uid`, so a lost write acknowledgement can be read back and adopted rather than inserted twice. Live tool results remain in call order even when concurrent calls finish out of order.

Tool calls are validated before execution. Unknown tool names are repaired when possible, with a bounded partial exit after repeated failures. Malformed JSON arguments get two recovery rounds, capped at nine responses, before the turn ends with `malformed_tool_call`. Valid calls are split into parallel-safe segments by `plan_tool_execution`: read-only calls and non-overlapping file targets may run on a worker pool, while interactive tools, overlapping paths, unknown path scopes, context-engine tools, and MCP servers that did not opt in act as barriers. The result is always returned to the model in emission order.

### Steering, interruption, and queued input

- `interrupt()` in `agent/interrupt_control.py` sets turn flags, aborts the active request, signals tool workers, and forwards the interruption to attached child agents. The interrupted turn ends; it is not resumed. Completed history stays.
- `steer()` buffers text without aborting. At the end of the current tool batch, the harness appends it as a user row after the last tool result, so it changes the running turn rather than starting the next one.
- `redirect()` during a model request cancels only that request, preserves completed history, records a hidden checkpoint and the user's correction, and retries within the same turn under the retry limit. During tool execution it degrades to a steer.
- A gateway message arriving during a live turn follows `busy_input_mode`; the default is `interrupt`, with `queue` and `steer` alternatives. If the turn has active subagents or is compressing, an interrupt is demoted to queued input so completed work is not lost.
- A gateway `/stop` or a session reset also reaches detached background children. Ending the current turn or sending a follow-up does not stop a top-level background delegation.

### Delegation

`delegate_task` in `tools/delegate_task_tool.py` reaches `agent/subagents/spawn.py::delegate_task`. A child is a fresh `AIAgent` with its own session store, prompt, toolset, and task ID. It receives the parent's task brief and optional images, not the parent's transcript. When a workspace is resolved, the child's prompt embeds the same project context files; SOUL.md is excluded. A child's system prompt is otherwise task-free, so sibling children can share prompt-cache prefixes.

Top-level calls in a session that can receive a later message return a background handle immediately. A completion is recorded durably, offered as a `type: "async_delegation"` event, and enters the parent as a later user-role turn between turns, never mid-turn. An orchestrator child and one-shot, cron, Kanban, stateless API, or inline-gateway runs wait inside the call. Batch defaults are 10 concurrent children, spawn depth 1, no child wall-clock timeout, no child iteration cap, worktree isolation off, and child auto-approval off; all are configurable. `independent_completions` is off by default because every separate completion costs a parent turn.

A result carries the child's `status` (`completed`, `interrupted`, or `failed`), an `exit_reason`, and a `checks` record built from the child's foreground tool results: runner commands, exit code, verdict line, whether the check ran after the last edit, and up to 12 changed files. This gives the parent evidence beyond the child's prose. Checks that used a pipe, `|| true`, a non-check command, or a background process are reported as unverified or omitted.

### Model stop, turn end, and task completion

| Term | What it means in the source |
|---|---|
| Model stop | The provider's `finish_reason`. It is not proof the turn ends: empty or degenerate responses, dropped tool calls, truncation, verification, background completion, plugin stop checks, and Kanban rules can add a nudge and continue. |
| Turn end | The loop exits and `finalize_turn` builds a result with `final_response`, `messages`, `api_calls`, `completed`, `turn_exit_reason`, `failed`, `partial`, and `interrupted`. Exit reasons include `text_response(...)`, `interrupted_by_user`, `guardrail_halt`, `budget_exhausted`, and `max_iterations_reached(...)`. |
| Task completion | A higher-level claim outside the loop. A Kanban worker must call a completion tool such as `kanban_complete`; it does not become complete merely by stopping its reply. A child can report `status: completed` with `exit_reason: max_iterations`, because its run ended normally after exhausting iterations. |

`AIAgent` defaults to `max_iterations=sys.maxsize` (`run_agent.py:243`), so a turn is unlimited unless a configured positive limit applies. `IterationBudget` in `agent/iteration_budget.py` consumes one unit per model call, and `execute_code`-only rounds can refund a unit. After an exhausted limit, `handle_max_iterations` may make a summary request; that summary does not make the run budget-complete.

## 3. Tools, execution, and environments

### Registration, selection, and on-demand tools

A tool module calls `registry.register(...)` in `tools/registry.py` with its name, toolset, schema, handler, availability check, and optional timeout or result cap. `discover_builtin_tools()` imports the fixed `_TOOL_MODULES` list; a static check rejects a registering module that is missing from that list. Plugins use the same registry, and overriding a global built-in requires an explicit operator permission. A registered tool is not necessarily visible: profile overlays, session tool scopes, platform toolsets, disabled toolsets, and session overrides determine the exposed set.

A `check_fn` gates a service-backed tool. Its truth is cached for 30 seconds, failures are retried after a grace period, and probes run on a daemon worker with a 10-second limit. `tools/schemas.py::get_tool_definitions` selects names, applies dynamic schema changes, sanitises schemas, and adds deferral wrappers. MCP discovery is deliberately outside this function because it can block; entry points perform discovery and hold the agent's first tool list to a configured short wait before turning it into a snapshot.

Tool Search is implemented in `tools/deferral.py`, with `tools/tool_search.py` now a compatibility shim. When `tools.tool_search.enabled` is `auto`, any deferrable tool activates the bridge, rather than waiting for a size threshold. MCP tools, plugin tools, and a curated cold list are removed from the model-visible `tools[]` and replaced by `tool_search`, `tool_describe`, and `tool_call`. Core tools and GUI tools remain visible. The catalog is rebuilt from live definitions; a bridge call is unwrapped to the real tool before hooks and approval, so policy sees the real name. This saves schema tokens when the catalogue is large, but it changes the request prefix and tool set, so sessions pin tool order and a reload invalidates prompt caching.

### Validation and result shape

Arguments go through schema-guided coercion and validation before the handler. A built-in rejects missing required arguments; unknown arguments for a built-in reach the handler and are flagged for the model, while a third-party tool that declares `additionalProperties: false` rejects them. A result must be a string or a multimodal envelope. A handler exception becomes a sanitised `tool_error` JSON result, not an exception that escapes the loop; the error body is capped at 2,048 characters and the log keeps a longer copy.

Large results are bounded in several layers. `tools/results.py` uses a 100,000-character default result limit, a 200,000-character turn result budget, a 1,500-character preview, and a 50,000-character MCP limit. Oversized text is split into a head and tail and written under `temp/hermes-results` for a day, with a pointer the model can read. The `tool_output` defaults separately cap terminal output at 50,000 characters, a `read_file` request at 2,000 lines, and a displayed line at 2,000 characters. Error results and spill files are part of the tool record, not hidden side channels.

### MCP, plugins, and Skills as tool sources

MCP servers are configured under `mcp_servers` in `config.yaml`. The manager supports stdio and HTTP servers, OAuth authentication, per-server include/exclude filters, environment substitution, optional lazy connection, resources and prompts wrappers, and optional event subscriptions. Tools register as `mcp__<server>__<tool>`. A missing or unreadable trust policy fails closed; an explicitly configured server without a trust key keeps compatibility behavior. Tools from an untrusted server that can write require approval, and the server's advertised read-only hint is not trusted for that decision. A write after an ambiguous transport or session failure is not replayed; the result is `outcome_uncertain`. Reconnect retries are bounded, read-only session-expiry retries are allowed, and a circuit breaker opens after repeated failures. Discovery has a first-session wait and a concurrency limit because a large configuration can otherwise spawn many process trees at once.

Plugins are Python packages discovered from bundled, profile, project, and entry-point locations. Plugins run in-process by default with the host's privileges; an optional per-profile host isolation mode exists for non-bundled plugins. They can register tools, hooks, middleware, commands, providers, and prompt sections. The gateway hook directory and shell hooks are separate systems, described in [Checks and limits](#7-checks-approvals-and-limits).

Skills are mainly prompt content and read tools, not executable code. A Skill can declare platform, environment, and tool requirements. The system prompt indexes Skills; `skill_view` returns a body or linked file as a tool result; slash commands can load a Skill or bundle; cron jobs can load a Skill. `skills.template_vars` substitutes the Skill directory and session ID, and inline shell snippets are disabled by default and never auto-run for community hub Skills. Skills written by the agent are the subject of [Learning Skills and the curator](#6-learning-skills-and-the-curator).

### Execution environments

The terminal tool defaults to local host execution. Each command spawns a fresh `bash -c` process with a scrubbed environment; session working directory and shell state are replayed from a snapshot. A foreground timeout defaults to 180 seconds and is capped at 600; a longer request is moved to a tracked background process. Interrupt or timeout kills the owned process group and descendants where the backend supports it. This is process cleanup, not an operating-system boundary: local commands can read the user's files and use the network under the user's identity.

`terminal_backends/` has local, SSH, Docker, Modal, Daytona, Vercel Sandbox, and plugin backends. Docker hardens its container with `--cap-drop ALL`, `no-new-privileges`, size and PID limits, and reviewed tmpfs mount flags; CPU, memory, disk, and network settings are configurable. Remote backends supply their own boundary. The file tools route through the selected environment, so a container file edit follows the container path instead of the host path; the local environment is the exception that reads the host directly. Browser automation and computer use run through their own host providers; `browser_exec` is not placed in the terminal sandbox, although URL and metadata-address policy blocks some destinations. `execute_code` scrubs its environment, limits tool RPCs and output, and redacts output, but its own source calls it a security envelope rather than an isolation jail. Its Python kernel runs on the host in the project working directory.

Path and command guards are permission and safety policy, not containment. File tools deny protected system and credential paths, check symlinks and overwrites, and require approval for some sensitive paths, but a same-user terminal command is outside those checks. The default local backend, in-process plugins, shell hooks, `execute_code`, and host browser helpers all share the host boundary. Only choosing a real container, remote environment, or operating-system sandbox restricts what code can reach.

## 4. Context assembly, caching, and compression

### Prompt sources and timing

`build_system_prompt_parts` in `agent/system_prompt.py` assembles three ordered cache tiers.

- **Stable:** SOUL.md or the default identity, help and working guidance, task-completion and parallel-call guidance, scripted follow-through, optional Alibaba identity, `skills.auto_load` Skills, and the coding brief.
- **Context:** the caller's `system_message`, one selected project context type, workspace snapshot, platform hint, and user-device hint.
- **Volatile:** the Skills index, built-in `MEMORY.md` and `USER.md` blocks, any external memory-provider block, frozen plugin sections, active profile line, timestamp, session/model/provider, and runtime environment hints.

The full prompt is cached on the agent and stored with the session. A continuing session restores the stored bytes instead of rebuilding them. A new session, missing or stale prompt, model or provider switch, capability change, operator refresh, or compression rebuilds it. Compression rebuilds the prompt and reloads memory and plugin sections; the output stays byte-identical when nothing changed. Mid-session memory and Skill writes do not alter the stored prompt. Memory writes instead produce a short "Saved memory changed..." note on the next user message, and a changed Skills catalogue produces an added/removed Skills note. A rebuilt prompt reads current files; a continuing session can keep an older frozen snapshot until then.

Project files are discovered by `build_context_files_prompt` in `agent/prompt_builder.py`. The first non-empty type wins: `.hermes.md` or `HERMES.md` found by walking to the git root, then an `AGENTS.md` chain merged from root to current directory with `AGENTS.override.md` precedence, then `CLAUDE.md`, then `.cursorrules` or `.cursor/rules/*.mdc`. SOUL.md is loaded independently from the profile home. The default per-file cap is 20,000 characters; when unset it scales to 6 percent of the model's window, floored at 20K and capped at 500K. An oversized file keeps 70 percent of the head and 20 percent of the tail, inserts a marker listing omitted headings, and points to `read_file`. Reads have a five-second deadline and a containment check; prompt-injection findings can block a repository-owned file, while a user-authored SOUL.md can warn and load.

When navigation tools first touch a subdirectory, `DirectoryHintsTracker` in `agent/subdirectory_hints.py` appends its first matching `AGENTS`, `CLAUDE`, or `.cursorrules` file to that **tool result**, not the system prompt. It limits file size, levels, and deduplication so local rules arrive on demand without rewriting the cached prefix.

Skills enter in two forms. The index in the volatile tier lists name and a clipped description (60 characters by default, configurable up to 1,024). Loading a Skill through `skill_view` returns the body in a tool result; a slash command puts the Skill text and task in a user message. Built-in memory and `USER.md` render from a load-time snapshot in the volatile tier. External memory-provider recall is different: `MemoryManager.prefetch_all` may request it on every turn, and `build_memory_context_block` wraps the result in a `<memory-context>` block inside the current **user message**, not the system prompt, so the system prefix stays reusable.

### Request assembly and caching

`assemble_api_request` in `agent/turn_request_assembly.py` builds a request-only copy. It adds the system row and tools, selects context, repairs orphan tool results, merges adjacent user rows, evicts old images on some routes, normalises whitespace and tool JSON, removes invalid Unicode, and adds an empty-response hint. The canonical transcript is not changed by this preparation. Prompt-cache markers are added last so decoration cannot alter earlier bytes. Historical rows replay their stored `api_content` carriers byte-for-byte.

`agent/prompt_caching.py` places up to four cache breakpoints: a static system prefix, the end of the system prompt, and the latest eligible messages (or one tool-cache marker plus the static marker on the native tool-cache form). The TTL is 5 minutes or 1 hour according to the route, the request source, and a route clamp; one-shot compression, title, or synthesis calls can skip cache writes. Machine-paced sources such as cron, subagent, webhook, and batch use the shorter TTL, while human-paced chat may use the longer one. The core contract is that ordinary turns append and send previous bytes unchanged; compression, manual history commands, and explicit rewind are the sanctioned places where older rows change. A contract test in `tests/agent/test_prompt_cache_prefix_contract.py` checks zero prefix breaks across tool rounds and Skill turns.

Token pressure uses an estimate of UTF-8 bytes divided by four for ordinary text, one token per CJK, Hangul, or Kana code point, and learned per-image prices. Context-window discovery combines configuration, provider and endpoint probes, known models, and a fallback; explicit model configuration can override it.

### Compression and the livelock guard

`ContextCompressor` in `agent/context_compressor.py` is the default compression engine; a plugin context engine can replace it. Automatic preflight runs at turn start when estimated input reaches the threshold: default `0.50` of usable input, floored at `0.75` for windows below 512K, with a target tail ratio of `0.20` and a lean tail by default. The gateway also has a separate pre-agent hygiene path. Provider-proven context overflow or 413 forces compression and retry even when the normal threshold has not fired; `/compress` forces it and can take a focus topic.

The compression sequence is deliberate:

1. Prune old tool results without an LLM: deduplicate identical output, stub oversized output, truncate oversized old tool-call arguments, retire older images, and archive full originals under `cache/pruned/` with a pointer the model can read.
2. Choose boundaries on the pruned copy. Protect the system row plus `protect_first_n` messages, a tail with at least one real user turn, and tool-call/tool-result pairs. `protect_last_n` is a floor, while the tail itself is token-bounded; a summary replaces the middle.
3. Summarise the original middle on the `compression` auxiliary route, falling back to the main runtime. The summary has sections for Goal, Constraints, Completed Actions, Active State, Blocked, Decisions, Errors/Fixes, Relevant Files, and Critical Context. A prior summary is updated iteratively. Empty, refused, or length-truncated summaries are rejected.
4. Archive the old rows as inactive in the session store, keep the retained live rows active, install the summary, and compact in place under the same session id. The old transcript is recoverable as history, but it is not sent to the model again as active context.

Compression has several code-enforced brakes against wasting calls or looping. A summary that would increase the transcript is salvaged or refused and recorded as ineffective. Repeated ineffective compactions trip a breaker that allows one probe after 300 seconds. Three marginal rapid refills within three calls pause elective compaction. A failed summary sets a cooldown, and provider overflow and manual compression bypass the elective pause for bounded attempts. `TurnCompactionGuard` in `agent/turn_compaction_guard.py` records fingerprints of tool output; after two compactions whose output is mostly already seen, it pauses elective in-turn compaction while the request still fits with an output reserve. Provider-overflow recovery and manual `/compress` do not consult that pause. `tests/agent/test_turn_compaction_livelock_guard.py` and `test_compression_rapid_refill.py` cover the intended contract. Truncated assistant output also gets up to four automatic continuation nudges. Those continuations are counted separately from compression attempts and do not reset the compaction guard.

What survives compaction is therefore explicit: the protected head, a token-bounded recent tail with at least the latest real user turn, the structured summary, recent tool-call/result pairs at the boundary, and any pinned or persisted tool-result pointer. The full old messages remain available in archival storage and session history, but not in the next request. If a later `session_search` finds one, its display path must hide compaction copies so the compacted material does not re-enter as active history by accident.

```mermaid
flowchart TD
    T["Turn start"] --> P{"stored prompt available?"}
    P -->|"yes"| RESTORE["restore stored prompt<br/>reconstruct static prefix when possible"]
    P -->|"new session or rebuild"| BUILD["build_system_prompt_parts()"]
    BUILD --> STABLE["stable tier<br/>identity, guidance, auto_load Skills"]
    BUILD --> CONTEXT["context tier<br/>one project-rule type, workspace, platform"]
    BUILD --> VOL["volatile tier<br/>Skills index, MEMORY and USER snapshot,<br/>provider block, profile and time"]
    STABLE --> REQ
    CONTEXT --> REQ
    VOL --> REQ
    RESTORE --> REQ
    U["current user message plus recall block<br/>and memory or Skills delta note"] --> REQ
    REQ["assemble_api_request()<br/>copy and sanitise history, count tokens, add cache markers"] --> BUDGET{"compression due?"}
    BUDGET -->|"no"| CALL["perform_api_call()"]
    BUDGET -->|"elective threshold"| GUARD{"TurnCompactionGuard paused<br/>and request still fits?"}
    GUARD -->|"yes"| CALL
    GUARD -->|"no"| COMP["ContextCompressor.compress()"]
    BUDGET -->|"provider overflow or manual /compress"| COMP
    COMP --> PRUNE["prune old tool results<br/>archive full originals"]
    PRUNE --> SEL["select head and token-bounded tail<br/>keep tool pairs and latest user turn"]
    SEL --> SUM["summarise middle<br/>write structured summary and archive old rows"]
    SUM --> REBUILD["rotate session chain<br/>invalidate and rebuild prompt, reload memory"]
    REBUILD --> REQ
    CALL --> RESP{"response shape"}
    RESP -->|"tool calls"| ADD["execute tools and append result rows"] --> REQ
    RESP -->|"final text"| DONE["stop checks, persist, finalize turn"]
```

## 5. Memory and recall

### Built-in long-term memory

The built-in store is two plain files under `<HERMES_HOME>/memories/`: `MEMORY.md`, for the agent's own notes, and `USER.md`, for the user profile. Entries are separated by `"\n§\n"`. Default budgets are 2,200 and 1,375 characters. There is no default SQLite or vector index for these files, no embedding ranker, and no semantic deduplication.

`MemoryStore` in `tools/memory_tool_store.py` loads both files, removes exact duplicate entries, and keeps a load-time snapshot for the system prompt. An over-budget file still loads with a warning, but later writes are refused until the model consolidates. `memory_tool` exposes `add`, `patch`, and `remove`, plus atomic multi-operation batches; it rejects a new `replace` call and tells the caller to use `patch`. `patch` must match one unique span inside one entry, `remove` deletes an entry, and a batch applies all or nothing, checking the budget on its final state. A multi-operation batch cannot delete the last entry, while a one-entry `remove` can. There is no automatic semantic merge or conflict resolution; the model chooses when to consolidate. After three failed consolidation attempts in one turn, the tool stops offering another try.

Writes use an exclusive sidecar lock, re-read the file under the lock, refuse when an existing file cannot be read or has an oversized free-form entry, keep a timestamped `.bak` when content drifted, and write by temporary file and rename. Every mutation scans content with the strict threat scanner before writing. At load time, `prompt_safe_entry` replaces a hostile entry with a `[BLOCKED: ...]` marker **in the prompt snapshot only**; the file keeps the raw text so the user can see and remove it. The default write-approval gate is off. When a write is made by an unattended background review, destructive `patch` and `remove` operations are staged under `<HERMES_HOME>/pending/memory/` instead of applied; `add` is still allowed. An explicit `/refine` run is treated as attended. A separate `memory.write_approval` option stages foreground writes as well.

### External providers

`MemoryManager` in `agent/memory_manager.py` exists only when `memory.provider` names a non-core provider. It allows one external provider at a time and passes lifecycle calls such as initialise, system-prompt block, prefetch, sync, turn start, session end, session switch, pre-compress, delegation, and memory write. Provider recall is bounded by an eight-second timeout and a stuck-call gate; an opt-in spill path caps larger results, egress is redacted, and callers are checked against the owning profile. External tools are injected into the agent surface only when memory tools are enabled. Built-in memory writes are mirrored to the provider through `notify_memory_tool_write`; whether a provider propagates deletes is its own responsibility.

The repository's `plugins/memory/` directory contains framework and discovery code, not a bundled provider. Honcho, Hindsight, Supermemory, Mem0, OpenViking, Holographic, and others are installable plugins described by the documentation. Their storage and ranking are outside the default Hermes memory model and were not audited here.

### Session history search

`tools/session_search_tool.py` is a model-callable search over the SQLite message store, not a memory file search. It uses `messages_fts` and a trigram FTS table, with LIKE and multi-term fallbacks and a rebuild path. BM25 ranking is the default; a caller can sort newest or oldest. Queries are sanitised and capped at 2,048 characters, and indexed tool text is capped at 8,192 characters per result.

The tool has discovery, scroll, search-in-session, read, and browse shapes inferred from its arguments. It makes **no model calls**. Discovery scans up to 300 rows, hides `kanban`, `subagent`, and `tool` sources, demotes `cron` below interactive sessions, deduplicates by session compression chain, excludes the current live chain unless the hit is compacted, and hydrates only the top result unless full detail is requested. Snippets are capped at 2,000 characters. Undone and compacted copies are hidden from search, and compaction summaries are excluded from the result bookends where they would duplicate active context. A group-chat `recall_scope` can narrow sender recall. This is a deterministic recall tool, not the README's old "LLM summarization" feature; the implementation does not call a model and does not generate summaries.

### Update, forget, and reintroduction

`patch` and `remove` change the files, and a later system-prompt rebuild reads the new text. A continuing session can still hold its earlier frozen snapshot until that rebuild; it receives a `memory_delta` note about the change, but the old snapshot is not retroactively rewritten. External provider memory may also retain its own copy.

The store does not write tombstones for removed entries or link a deletion to old transcripts. The following is a source-supported inference, not a reproduced failure:

- Old user/assistant rows and tool results remain in `state.db`; `session_search` searches those rows and does not know that a particular memory entry was later forgotten.
- A background review replays a conversation snapshot and may save it again through an allowed `add`; the review prompt has no dependable "do not re-add previously removed facts" mechanism.
- A provider with its own store can return a deleted fact from an older record or consolidation.
- A frozen prompt snapshot or a compaction summary may still contain the old text until the prompt is rebuilt or the summary is retired.

This differs from Rill's [forgetting requirement](../../behavior.md#memory-and-preferences), which asks that old sessions, summaries, and stale search entries not reintroduce a removed fact. Rill must own removal markers and evidence filtering; Hermes's file deletion alone does not provide that guarantee.

```mermaid
flowchart TD
    subgraph WriteStore["Write and update"]
        U["User request or foreground memory tool"] --> MT["memory_tool()"]
        BR["Background review fork"] --> MT
        MT --> GATE{"write approval, or destructive<br/>edit by an unattended review?"}
        GATE -->|"stage"| PEND["pending/memory/ID.json<br/>proposal reported to the user"]
        GATE -->|"commit"| SCAN["scan_for_threats(strict)"]
        SCAN -->|"hit"| REJECT["reject the write"]
        SCAN -->|"pass"| LOCK["lock file, re-read, check drift<br/>keep .bak when content changed"]
        LOCK --> MUT["add, unique-span patch, or remove<br/>atomic replace"]
        MUT --> FILE["MEMORY.md or USER.md"]
    end

    subgraph ReadStore["Read and recall"]
        FILE --> SNAP["load_from_disk and frozen snapshot<br/>at prompt build or after compression"]
        SNAP --> PROMPT["memory block in system prompt<br/>later writes use a memory_delta note"]
        EXT["external provider prefetch"] --> FENCED["fenced memory-context<br/>in the current user message"]
        Q["question or session_search call"] --> FTS["messages_fts and trigram FTS"]
        FTS --> FILTER["hide hidden sources, dedupe the session chain,<br/>drop undone and compacted copies, cap snippets"]
        FILTER --> EVID["session and message identifiers<br/>with bounded excerpts"]
    end

    FILE -.->|"no tombstone written"| OLD["old transcripts, summaries, frozen snapshots,<br/>compaction copies, external provider stores"]
    OLD -.->|"may feed a later search, summary, or review"| PROMPT
```

## 6. Learning Skills and the curator

### Background review

`agent/background_review.py` runs a review fork after a turn. It is not an always-on loop and not one review per message. `agent/review_signals.py` decides from two counters:

- Memory review becomes due when memory nudging is enabled, the user-turn counter reaches `memory.nudge_interval` (default 10), the memory tool is available, and a memory store exists. It counts user turns and resets when the memory tool runs or a non-interrupted turn finalises.
- Skill review becomes due when Skill nudging is enabled, the tool-call iteration counter reaches the configured `creation_nudge_interval` (default 10 in `agent/agent_init.py`), and `skill_manage` is available. The counter advances on model iterations, not only user turns, and resets after `skill_manage` or a successful Skill review.

A review is spawned only after a non-interrupted turn with a final response, and not for a delegated child, a turn marked `skip_background_review`, or a safe-worker or finite run. Cron sets `skip_background_review=True` in `cron/scheduler.py:2345` even though it still gives the agent its normal memory path (`skip_memory=False`); cron therefore runs no learning fork. When both triggers are due, one combined review uses both prompt sections in one fork rather than two model calls. The automatic review is enabled by default (`auxiliary.background_review.enabled`), and a failed config read fails open with a warning. `/refine` starts the same fork explicitly and marks it attended. A live user turn cancels a running review and waits at most two seconds for acknowledgement; a deferred review is requeued at most three times. With a managed local llama-server, an idle queue defers the review until the GPU is quiet, coalescing to the newest snapshot in one session and releasing after a default 30-minute age limit.

By default the fork uses the parent's live runtime, model, credentials, cached prompt, and exact tool list. That lets its first request use the parent's warm prompt cache. If `auxiliary.background_review.provider` and `.model` name a different concrete model, the fork forwards a compact digest (the last 24 messages and a summary of older turns) because that cache is cold. One review has `_REVIEW_MAX_ITERATIONS = 16`. Aggregate input is capped at 75 percent of the review model's window, never above 600,000 tokens, with a 120,000 fallback when the window is unknown; `max_input_tokens` can override the cap and a value of zero or less is unlimited. The fork, not the main transcript, pays this budget.

The tool set is restricted at dispatch, not by changing the advertised `tools[]` and breaking the cache. The whitelist gives the fork the Skills toolset, the memory toolset only when the memory trigger fired, `read_file`, `search_files`, and any configured `extra_tools`. `write_file`, `patch`, `terminal`, and every other tool are denied; the denial message names `skill_manage` instead of inviting retries. Dangerous-command guards turn into deny, missing secrets are skipped, and no prompt is raised on the user's screen after the turn.

The review prompt asks for grounded memory facts, one fact in one store, no inferred traits, and no one-off request turned into a standing preference. For Skills it tells the model to be active, prefer patching an existing Skill, then an umbrella, then adding a reference file, and to avoid environment failures, negative tool claims, transient errors, one-off narratives, and unresolved failures. Those are **prompt** rules. The following are enforced by code:

- A Skill write must have loaded the exact target in this review before it can be patched or rewritten (`_background_review_read_before_write_guard`).
- A background delete cannot remove a pinned, bundled, hub-installed, external, protected, or non-curator-managed Skill, and it is an archive rather than an immediate directory deletion. The curator path additionally requires an `absorbed_into` umbrella for a consolidating delete.
- A user-locked Skill refuses every mutating action and fails closed if the lock state is corrupt. Reads, file writes through the general file tools, and terminal commands are also checked for locks.
- `skill_manage` validates name, category, frontmatter, paths, packages, content size, symlinks, and non-empty targets, writes atomically under a per-Skill lock, and records the mutation in the ledger.
- A background-origin Skill write always runs the security scan; only findings newly introduced by the edit block it. Foreground agent-created Skills are scanned only when `skills.guard_agent_created` is turned on, which is off by default because the same agent can already run terminal code. Hub-installed Skills are always scanned. The scanner is static pattern analysis and has documented gaps; it is not a semantic proof that a Skill is safe or useful.
- Skill revocation checks cover repository, hash, and alias, and locally cached revocations block installation or loading. A project Skill with a dangerous scan verdict is quarantined.

The Skill write origin matters. A create from the background review stamps `created_by: "agent"` in the usage sidecar; that marker is the curator's opt-in, not a claim of inferred authorship. A foreground create, including `/learn`, stamps `"learn"` and stays outside curator management. `/learn` is a prompt that asks the live agent to author a Skill through `skill_manage`, not a separate extractor. A failed review is logged and surfaced, but it is not retried automatically; actions that already landed stay.

Skill deduplication and versioning are mostly model and ledger work, not a repository merge engine. There is no semantic duplicate detector for Skill bodies: the review prompt asks the model to prefer an existing Skill, then an umbrella, and the curator prompt asks for consolidation. The ledger and snapshots provide recovery to a before-state; they are not a general branch history or a Git repository.

### Skill usage, archive, restore, and the ledger

`tools/skill_usage.py` stores usage in `<skills>/.usage.json`, keyed by frontmatter name and never written into `SKILL.md`. A record holds use, view, and patch counts; timestamps; state (`active`, `stale`, `archived`); pin and lock flags; creation origin; and archive time. Writes take a cross-process file lock and atomic replace and are best-effort; a failed usage bump does not fail a Skill tool call. `use_count` rises on a successful `skill_view`, a slash command load, or a cron Skill prompt load. `view_count` rises on a view. `patch_count` rises on a Skill patch, edit, supporting-file write, or file removal. Activity is the newest of use, view, and patch time; creation time is excluded from the activity anchor so a never-used Skill can be recognised.

Archive is a directory move to `<skills>/.archive/<name>`, flattened, with a timestamp suffix on collision. It records the state change and a suppression marker for bundled Skills that should not return on update. Restore moves it back and refuses if the destination exists or a hub or bundled Skill now shadows the name. A background review's delete guard and the curator's default path use archive, not deletion. Explicit `hermes curator purge --days N` is a separate deletion path, default off (`archive_ttl_days: 0`), and it is recorded in the ledger.

Every Skill mutation, from any actor, appends a JSON Lines entry to `<skills>/.curator_ledger.jsonl` with actor, action, Skill, evidence, and before/after file manifests. File contents are stored as SHA-256 content-addressed blobs under `<HERMES_HOME>/.curator_backups/blobs/`. The ledger is on by default and capped at 5 MB by default; the cap trims oldest entries and garbage-collects unreferenced blobs after a one-hour grace period. A ledger write is not supposed to block a mutation except for rollback. `rollback_entry` is fail-closed: it validates every path under `HERMES_HOME`, requires every needed before-blob, appends a `pre-rollback` safety entry first, restores before-files, removes files the mutation created, and records the rollback. A missing blob aborts with nothing written. A deletion's before-manifest can be filled from the newest curator snapshot so supporting files return with `SKILL.md`.

`agent/curator_backup.py` writes `<skills>/.curator_backups/<utc-iso>/skills.tar.gz` plus a manifest and a copy of the live cron job references. It excludes backups, hub content, locks, git metadata, the archive, the ledger, and transient dependency directories. The default keeps two snapshots. A whole-tree rollback first snapshots the current tree, checks archive members against traversal and links, stages the current entries, and restores the staged entries if extraction fails. Cron Skill references rewritten by consolidation can be restored from the copy.

### The curator

The curator is not a daemon. `run_idle_jobs` calls `maybe_run_curator` on startup and idle paths. `should_run_now()` requires the curator to be enabled, not paused, and the previous run to be older than `interval_hours` (default 168); the first observation seeds the last-run time and defers one interval. `maybe_run_curator` also requires measured idle time of at least `min_idle_hours` (default 2), and one run claim per profile prevents two passes at once.

A pass first runs `apply_automatic_transitions` with no model. For Skills eligible for curation, it moves active Skills inactive for `stale_after_days` (default 14) to stale and Skills inactive for `archive_after_days` (default 30) to archived. A never-used Skill younger than the stale threshold is not archived, first-sight records are seeded, bundled-clock records are re-anchored, and fresh activity returns a stale Skill to active. The pass skips Skills pinned by the user, locked by the user, referenced by any cron job including a paused one, external, hub-installed, or outside the curator marker. `PROTECTED_BUILTIN_SKILLS` in the current source is an empty set; protection currently comes from eligibility, bundled policy, and the other guards rather than a populated built-in name list.

LLM consolidation is opt-in (`curator.consolidate`, default false), so the default automatic pass makes no model call. When enabled, a whole-tree snapshot is taken before the pass, and a curator fork runs with the Skills toolset only, no terminal, `skip_context_files`, memory only if compression requires a checkpoint, and the auxiliary curator route. Its prompt asks for umbrella consolidation and forbids deleting or touching bundled, hub, external, pinned, locked, or cron-referenced Skills. A delete needs `absorbed_into`; read-before-write and lock guards still run; the pass writes through ledgered `skill_manage` actions and reports a structured YAML summary. A dry-run skips automatic transitions and tells the model pass to report only. These instructions are prompts plus the listed code guards, not a semantic guarantee that a merged Skill remains useful.

```mermaid
flowchart TD
    F["turn_finalizer after a completed, non-interrupted turn"] --> SIG{"review due?<br/>memory: 10 user turns<br/>Skills: 10 iterations"}
    SIG -->|"no, disabled, cron, or delegate"| NONE["no review fork"]
    SIG -->|"yes"| REV["background review fork<br/>16-iteration cap, input-token cap, dispatch whitelist"]
    REV --> RW{"review action"}
    RW -->|"memory tool"| MEM["memory_tool()<br/>automatic add, or stage destructive edit"]
    MEM --> MSTORE["scan and atomic MEMORY.md or USER.md"]
    RW -->|"skill_manage"| SM["skill_manager_tool"]
    SM --> SV{"validation, read-before-write, locks,<br/>provenance, delete guards, scan"}
    SV -->|"refuse"| ERR["tool error returned to review"]
    SV -->|"accept"| SW["atomic write; created_by agent or learn;<br/>usage sidecar and ledger before/after blobs"]
    SW --> SIDE["skills tree and .usage.json"]
    SIDE --> USE["skill_view, slash command, or cron reference raises bump_use<br/>patch raises bump_patch"]
    USE --> CUR["idle tick reaches maybe_run_curator()<br/>168h interval, 2h idle, one run claim"]
    CUR --> DET["apply_automatic_transitions()<br/>active to stale to archived"]
    DET --> OPT{"consolidate enabled?"}
    OPT -->|"no (default)"| NOLLM["pass ends without model call"]
    OPT -->|"yes"| SNAP["snapshot_skills() tar and manifest"]
    SNAP --> LLM["curator fork: Skills only, no terminal"]
    LLM --> SM
    DET --> ARCH["archive_skill(): rename to skills/.archive/NAME"]
    ARCH --> REST["restore_skill(): move back unless shadowed"]
    SW --> LEDGER["rollback_entry() or whole-tree snapshot rollback"]
    ARCH --> LEDGER
```

## 7. Checks, approvals, and limits

### Hooks: where a check can block or change a call

Hermes has three hook paths in the source: gateway hooks loaded from a profile hook directory and trusted by placement, plugin hooks registered in Python and run in process, and shell hooks configured as scripts that receive JSON on stdin and run as subprocesses. Plugin and shell hooks apply to more surfaces than gateway hooks. A shell hook is not enabled just by appearing in configuration: a profile allowlist entry or explicit acceptance is required. Subprocess execution gives it its own process group and timeout, not a separate user or filesystem boundary.

For a tool call, the agent-loop path runs hosted-tool refusal, the session tool scope, plugin `pre_tool_call`, an effect-uncertainty check, `approvals.tools`, compression-marker refusal, and `ToolGuardrails.before_call` before dispatch. Direct callers such as `execute_code`, connector batches, and Tool Search use the shared `tools.calls.handle_function_call` path, which performs argument coercion, request middleware, the same pre-dispatch checks, execution middleware, handler invocation, `post_tool_call`, and `transform_tool_result`. A bridge call is unwrapped first, so the underlying real tool sees the checks. The order differs slightly at the boundary between the agent executor and direct dispatch, but both enforce the same policy gates on final arguments.

The abilities are specific:

- `pre_tool_call` can block, modify arguments, or request approval; a block wins over an approval, and modification shallow-merges arguments before policy checks. A timed-out plugin `pre_tool_call` callback fails closed, while most observation hooks fail open and skip. A shell `pre_tool_call` can block with exit code 2 or a JSON directive, and can opt into `fail_closed`; that setting applies only to the blocking event. Other shell-hook events are observers.
- `on_tool_start` runs after authorization and is an observer. `post_tool_call` observes the final result and its status. `transform_tool_result` can replace the final string result; the first accepted string wins.
- Model-call hooks follow a separate chain: request middleware, `pre_api_request`, the provider call, and `post_api_request` or `api_request_error`, with execution middleware around the call. `pre_llm_call` can inject context or block.
- `pre_verify` can keep a turn going, and `pre_background_review` can skip Skill review. Session, compression, curator, and notification events have their own observer hooks.

Plugin middleware failures are fail-open; the pre-tool hook timeout is the deliberate exception. Shell hooks default to a 60-second timeout, with 300 as a maximum; async reward or wake hooks have longer limits. A shell script that runs past the plugin callback wrapper's 30-second default can therefore be reported as timed out while its child continues to its own limit. That mismatch is visible in source constants; it was not tested here.

### Approvals and command policy

Approval is a permission decision, not a sandbox. The default `approvals.mode` is `smart`; `manual` always asks and `off` is YOLO. Unattended modes default to deny for cron jobs, single-query runs, webhooks, API-server runs, and wake turns. A hardline blocklist and the user's `approvals.deny` globs are applied before YOLO and allowlist paths, so they cannot be disabled by mode. A timeout defaults to 300 seconds and fails closed. After repeated guardian denials, a denial breaker can turn the next refusal into a hard stop.

`approvals.tools` maps a tool name or fnmatch glob, optionally with one argument glob, to `allow`, `ask`, or `deny`. The strictest matching rule wins, and an `ask` grant carries a digest of canonical arguments so approval for one recipient or path never covers another. If the policy file is unreadable or malformed in a way that could declare rules, the call is refused. The same check runs in the agent loop and on the direct dispatch path. Memory and Skill writes have their own optional `write_approval` gate, described in the learning section; ordinary file tools do not use that subsystem gate.

Dangerous shell commands and write paths are guarded separately. A protected path and a same-user shell command are not equivalent: the path guard applies to file tools, while terminal commands can bypass it under the same user. Docker and other real sandbox backends can skip some host command checks only within their stated mount conditions, because the boundary is then supplied by the container. No text from a model response, Skill, web page, or tool result can change these rules.

### Runtime checks and stopping conditions

`ToolGuardrails` in `agent/tool_guardrails.py` is a pure per-turn controller whose decisions the loop applies. It tracks exact failures, distinct failures of one tool, no-progress idempotent calls, identical call streaks, byte-identical results, and multi-call cycles up to period four. Past a threshold it injects a steer into the tool result and does **not** run the repeated call; the turn continues, and the iteration budget is the backstop. A repeated successful call is steered in the same way. An identical byte result of at least 512 characters can become a reference stub on later deliveries, while pollers remain repeatable. A successful call to a progress-making tool clears failure signatures so a retry after an edit or another action counts as a new experiment. Per-turn hard caps always apply to `web_search` and `delegate_task` (50 each by default). The configurable same-tool-failure hard halt is off for interactive CLI, TUI, desktop, ACP, and API-server sessions by default and on for unattended surfaces; exact-failure and idempotent no-progress repeats are steered rather than ending the turn.

`verify_on_stop` is off by default. When enabled, `agent/verification_stop.py` inspects a ledger of recorded checks and adds a nudge if edited code lacks fresh passing evidence; it does not run tests or prove the claim. `agent/turn_stop_gates.py` orders stop checks: late LSP information, background completion, verify-on-stop, `pre_verify` hooks, and Kanban rules. Each can request another continuation rather than establish truth. `pre_verify` allows at most three nudges. A verification record is evidence of what was run, not an independent verifier. `agent/repetition_guard.py` watches output repetition and runaway output and can trigger compression or a safety stop.

Limits that shape cost are set in `hermes_cli/config_defaults.py` and the iterators:

- Iterations and wall-clock: `agent.max_turns` is unlimited by default; `max_iterations` defaults to `sys.maxsize`. `run_budget_seconds` is optional and off unless configured; there is no enforced cost cap. `delegation.max_iterations` is also unlimited by default. Security, compression, and background reviews retain their own small caps.
- Compression: threshold `0.50`, small-window floor `0.75`, target `0.20`, 20 protected tail messages as a floor, three summary attempts, a 600-second failure cooldown, two strikes for the in-turn pause guard, and provider-overflow attempts capped separately.
- Concurrency: eight tool workers, ten child agents, spawn depth one, a finite task retention limit per profile, and process registry caps of 64 tracked processes and 200,000 output characters. Background review is one fork per due session and cancels on a live turn.
- Retries: API retries default to three with jitter and bounded `Retry-After`; automatic pre-delivery recovery has five cycles at roughly 15/30/60/60/60 seconds with jitter; connect-class failures can wait in a network-probe loop under a durable route budget; MCP has bounded reconnect attempts and a circuit breaker; terminal transient exceptions get three short retries, while a timeout returns immediately. Provider-overflow compression has its own attempt cap.
- Stateful limits: cron jobs do not automatically retry arbitrary failures. The automatic pre-delivery recovery ladder applies only before tools run. `ESTOP`, a file sentinel, blocks new cron, Kanban, and gateway turns but does not stop in-flight work.

## 8. Persistence, recovery, and background work

### Sessions and write ownership

Sessions live in SQLite at `<profile home>/state.db`, with WAL as the default journal mode and schema version 35 at this commit. JSONL appears only as a rescue transcript when a database was replaced under a live process, or in legacy migration paths; it is not the canonical store. Core tables include `sessions`, `messages`, `tool_attempts`, `session_model_usage`, `session_admissions`, `worker_executions`, `worker_receipts`, `session_turn_leases`, `async_delegations`, `resumable_subagents`, `runtime_epoch`, `compression_locks`, and `conversation_generations`; the gateway adds `delivery_obligations`. `messages` uses an integer row id for order, a `message_uid` for duplicate repair, `active` and `compacted` flags, and an `effect_disposition` field.

A normal turn appends rows and updates session counters in one transaction. It is append-oriented, not immutable: rewind, compression, and pruning rewrite or deactivate rows, with `active` and `compacted` marking the result. Old messages are archived with `active=0` instead of deleted; the live model reads active rows by default and can include an ancestor chain when explicitly requested. Duplicate insert repair reads by `message_uid` and adopts an existing row rather than inserting a second. A resume can adopt an unanswered durable user tail instead of inserting the prompt again.

The gateway owns its session's transcript; a worker sends operations through `RuntimeSessionStore` RPC and keeps a pending journal. A per-conversation lease, five minutes by default, guards transcript writes. The pending journal is durable, and an uncertain write is retried with the same sequence and digest so the owner resolves the original receipt rather than making a second operation. Startup maintenance archives inactive sessions after three idle days, prunes inactive sessions after 90 days, closes stale rows from cron, Kanban, subagent, or CLI sources, and runs vacuum under a size and interval condition; pinned sessions are excluded. Retention is a startup/gateway job, not a guarantee that every CLI-only install runs it.

`session_admissions` is the durable input queue: an admitted user input moves from queued through started to a terminal outcome, and an input already started when its owning process dies becomes `unknown` and is not replayed. `runtime_epoch` fences a new owner: a write carrying a stale epoch is refused rather than overwriting the new owner's rows. This is how a gateway takeover separates new work from a process that is still finishing old work.

### After a crash or interruption

A crash can leave committed user, assistant, and tool rows while losing the in-memory turn, partial streamed text, and retry counters. An unmatched tool call is repaired on replay:

- A dangling or interrupted read-only call is dropped.
- A side-effecting or unknown call is retained and given a model-visible `effect_disposition="unknown"` result that says its effect is unknown and asks for inspection before retrying. This is a prompt instruction; the main agent has no independent check that the write happened or did not happen.

Resumed subagents have a stronger code guard. `agent/subagents/effect_fence.py` finds uncertain mutating calls in the child's saved transcript, asks a registered readback adapter whether each call is `absent` or `present`, stores a redacted digest of tool plus arguments under `<profile home>/subagents/effect_fences/`, and refuses an identical call with a `blocked` receipt until readback proves absence or the owner approves. A different call or a read still runs. The record survives compression and restart. In this checkout, a search found `register_readback` only in tests, not in a production adapter; without one, an uncertain mutation stays unresolved and is blocked rather than reconciled automatically. MCP writes also return `outcome_uncertain` after an ambiguous transport failure instead of replaying.

Cron has a different tradeoff. Before a recurring slot runs, `advance_next_runs` persists the next slot, and a due occurrence gets a `fire_claim` plus a `scheduled_instant` row in the execution ledger. The ledger checks a completed occurrence before firing, and a reclaimed claim must still be fresh and belong to the occurrence. The source states the consequence directly: a crash in the middle cannot re-fire the current slot because one missed run is preferred over a crash-loop burst. A `pending_slot` can be restored once if the owner dies; an input already started by an owner that died is marked `unknown` rather than replayed. A finite one-shot is claimed before execution, making it at most the configured repeat count. Missed recurring slots are collapsed into booked `missed ×N` rows up to a cap; catch-up can be limited by `grace_minutes`. Ordinary failed runs record a failure and increment the failure streak; only failures proven before any tool ran receive a bounded rerun, and quota responses can park a recurring job until the provider window.

### Delivery is separate from execution

Cron records completion and failure in `executions.db` and `jobs.json`, then records delivery separately. A run that completed but could not send is `delivery_failed` without raising the job failure streak. Cross-process cron sends queue in `<profile home>/cron/deliveries.db` with states `pending`, `delivering`, `delivered`, `failed`, `suppressed`, and `unknown`. If a gateway claims a delivery and dies, the row is `unknown` and is not retried, because losing a delivery is safer than duplicating a possibly completed send. Gateway final replies use a different durable obligation table: a crash-ambiguous send can be redelivered at least once with a visible duplicate marker, under an attempt and age cap. Neither path is exactly-once. A result being in the database is not proof that the user received it, and a delivered result is not proof that the model turn succeeded.

Interrupt has a similar boundary. An interrupt aborts the active model request and attached tool work; a pending user message can be returned rather than lost. It does not roll back files or external effects that already happened. The `ESTOP` sentinel blocks new work but never kills in-flight work. `interrupt_all` and the gateway's session stop reach detached background children; a normal follow-up does not.

### Filesystem checkpoints and background processes

Filesystem checkpoints are a separate, opt-in feature (`checkpoints.enabled` is false by default). `agent/checkpoints/` keeps a shared shadow-git store under the profile, stages a project once per directory per turn before `write_file`, `patch`, or a destructive terminal command, and keeps a 50,000-file staging limit. `/undo` or `/rollback` can restore a checkpoint, diff it, or restore one file. A pre-rollback snapshot makes the undo undoable, and the default restore preserves files whose current bytes differ from the agent's own write ledger; `--all` overrides that. Checkpoints capture files, not conversation or task state, and they do not recreate an external side effect.

`ProcessRegistry` in `terminal_backends/process_registry.py` maintains background processes, a 200,000-character rolling output buffer, a JSON checkpoint, and completion or watch notifications. After a gateway restart it probes a persisted host PID plus its recorded start time, re-adopts a still-running match, refuses to signal a recycled PID, and skips non-host or sandbox PIDs. Output and completion results have a separate handoff path so a worker that exits does not lose them. This recovers a host process after a gateway restart, not after a machine reboot or a vanished log. Downstream notifications are rate-limited; watch patterns have a per-session interval, strike limit, lifetime hit limit, and global circuit breaker. Notifications re-enter as synthetic user-role turns marked as internal so the model does not mistake them for a user message. A child's background processes are killed when the child ends unless marked `persist_on_release`; `process_manage(handoff=...)` can transfer one to the parent.

### Automatic resume and duplicate delegation

Duplicate spawning has its own guard in `agent/subagents/dispatch_receipts.py`. A spawn is keyed by the calling session's stable owner identity and the model's `tool_call_id`, and the record binds a digest of the spawn payload to the original receipt. A resend with the same payload returns the original receipt marked `replayed` and starts no child; a different payload under the same ID is refused; a concurrent admission waits briefly and then refuses if it does not settle. If the original process died mid-admission, the delegation ledger decides whether a unit actually started. An admission that never reached a child can run again; an unknown start is refused as unconfirmed. Receipt retention defaults to seven days, and only digests of IDs and payloads are stored.

`resumable_subagents` records the child workspace, stop cause, resume mode, next attempt time, TTL, and worktree pins. `agent/subagents/auto_resume.py` can continue records at a failed limit time or after a boot, but `delegation.auto_resume` is off by default. It skips nested children, handoffs, user stops, expired records, and records whose worktree pin was dropped by the cap. Two automatic attempts are allowed, a deadline default is 360 minutes from the first stop, and the attempt is counted before the run so a resume that kills the gateway cannot loop across boots. A parent that has deliberately ended or closed its session supersedes the record; other work in the parent does not. A completed record's completion is claimed and delivered once, and a repeated spawn is guarded by the dispatch receipt above.

### Without a model call

SQLite transactions, duplicate repair by `message_uid`, orphan-call repair, turn leases, input admissions, checkpoint snapshots, PID and start-time probes, retention and vacuum, cron due scans and occurrence claims, missed-slot accounting, script-only cron jobs, delivery retries, process watcher polling, `ESTOP` checks, and stale-owner refusals do not need a model. These decide whether work may be stored, dispatched, retried, or delivered. A model call begins only from an admitted user message, a due cron agent job, recovery of an in-flight model request, or a wake notification such as a background-process completion, watch match, background delegation result, heartbeat, hook wake, or automatic subagent resume. Those wake notices enter as synthetic user-role turns so the record distinguishes them from the person's words.

```mermaid
sequenceDiagram
    participant Tick as cron tick
    participant Jobs as cron/jobs.py and executions.db
    participant Worker as scheduler worker or AIAgent
    participant Del as cron delivery queue
    participant GW as gateway or channel
    participant Rec as restart recovery

    Tick->>Jobs: scan due slot
    Jobs->>Jobs: advance_next_runs() and write pending_slot / fire_claim
    Jobs->>Worker: fire one scheduled_instant
    alt run completes
        Worker->>Jobs: record completed attempt and execution row
        Worker->>Del: enqueue reply
        Del->>GW: claim and send
        GW-->>Del: delivered, failed, or suppressed
        Note over Del: a crash after claim leaves unknown, which is not retried
    else failure proven before any tool
        Worker->>Jobs: record failed, bounded rerun allowed for this class
    else quota or ordinary failure
        Worker->>Jobs: record failed or park for provider window
        Note over Jobs: failure_streak, no general automatic retry
    else owner dies, gateway shuts down, or user interrupts
        Worker->>Rec: cancel attached work or mark unknown after owner is gone
        Note over Worker: interrupt aborts the active request and attached children, not completed effects
    end
    Note over Jobs,Rec: started input and ambiguous delivery are recorded as unknown, not silently repeated
    Note over Worker,Rec: a resumed child has a dispatch receipt and an effect fence before an identical write can run again
```

## 9. Reliability, remaining limits, and evidence

The strongest guards in the checkout are code paths with tests: prompt prefix stability, stored prompt reuse, bounded tool errors and results, argument validation, MCP uncertain-write refusal, durable dispatch evidence, a lease plus pending worker journal, append-before-effect ordering, effect fences on resumed children, cron occurrence identity and fire claims, delivery state separation, and compaction and tool-loop guards. The tests named in the source do not prove the runtime is free of defects, and none was executed in this investigation. The source and history also contain real fixes around lost write acknowledgements and duplicate rows (`9de3d4b07a1`, `7f052099061`, `816f9169049`), compaction livelock, claim loss, stale process adoption, and tool-loop guards. Those are evidence of iterative hardening, not a proof that all command parser or filesystem cases are covered.

The limits that matter most for a personal assistant are:

- **Unlimited defaults.** There is no default wall-clock or cost ceiling for a turn, no default child iteration limit, and no default total deletion of old sessions. A deployment must configure a limit if it needs one. Interactive same-tool retry halting is advisory by default; unattended surfaces are stricter.
- **Prompt rules are not guarantees.** Skill relevance, factual grounding, umbrella quality, "do not capture" rules, verification-on-stop, and the instruction to inspect an unknown effect are prompts or nudges. Code checks structure, paths, locks, scan patterns, and a few read-back fences, not whether a Skill solves the task or a fact is true.
- **Memory deletion is not a tombstone.** Built-in memory removal edits a file; it does not prevent old transcripts, summaries, compaction copies, another open session's snapshot, or a provider from reintroducing the text. This is a design gap relative to Rill's forget behavior, not a claim that a reproduced case occurred.
- **Effect reconciliation is incomplete.** The main agent gets an `unknown` notice but has no automatic readback protocol. Resumed children have an effect fence, but this checkout has no production readback adapter for it. A repeat is blocked conservatively; an operator or future adapter must resolve it.
- **Delivery and execution cannot both be exactly-once.** Cron selects at-most-once for an ambiguous cross-process send; gateway final replies select at-least-once with a duplicate marker. A crash can lose a run, lose a send, or duplicate a visible reply depending on the path. The task state, execution state, delivery state, and notification state must be read separately.
- **Process isolation is opt-in.** Local execution, in-process plugins, shell hooks, the Python code sandbox envelope, browser helpers, and computer use share the host user's access. A path or command approval cannot replace an operating-system boundary.
- **Some runtime failures are outside the thread model.** A Python worker thread stopped by a timeout may continue until it returns; terminal process groups are the part that can be killed reliably. A static mismatch between plugin and shell hook timeouts is visible in the source but was not reproduced.

### Where bundled documents disagree with the source

A reader of the repository's prose can encounter older claims. The current source is the reference used above.

- The README says "FTS5 session search with LLM summarization"; `tools/session_search_tool.py` makes no model call and returns stored rows.
- The README describes "autonomous skill creation after complex tasks"; the current trigger is a counter after a completed, non-interrupted, non-delegated, non-cron turn, and review is disabled or gated by configuration and tool availability.
- Some area guidance still describes a 500-iteration default. `run_agent.py:243` defaults to `sys.maxsize`, and `agent/iteration_budget.py` enforces a positive configured limit.
- A cron guide's memory wording does not match `cron/scheduler.py:2344`, where `skip_memory=False` and `skip_background_review=True`.
- An older prompt-assembly description places Skills in the stable tier; `agent/system_prompt.py` places the mutable Skills index in the volatile tier while `skills.auto_load` Skills remain stable.
- `curator` prompt text names protected built-ins, but `tools/skill_usage.py` currently defines `PROTECTED_BUILTIN_SKILLS` as an empty set. The operative protection is the curation eligibility and delete guards.

## 10. What bears on Rill

These are research findings for [Rill's design](../../architecture.md), not requirements and not changes to a chosen technology. The table below first states what Pi supplies and what Rill's two experiments actually established, then gives a candidate use. Every proposed trial is optional and needs the owner's decision.

The [Pi current reading](../pi/README.md#current-source-reading) reports model adapters, the agent loop, context and compaction, tool execution, streaming, retries, session history, steering, cancellation, CLI/SDK/RPC, native MCP, extension events `tool_call`, `tool_execution_end`, and `agent_settled`, Skill discovery, and a separate experimental `pi-durable` package.

| Mechanism in Hermes | Pi and Rill evidence | Candidate for Rill | Minimal verifiable trial and success check |
|---|---|---|---|
| One loop, turns, steering, interruption, stop reasons | Hermes has one synchronous loop and explicit `turn_id`, `session_id`, interrupt, steer, redirect, and stop gates (§1–2). Pi supplies the loop, streaming, retries, steering, cancellation, session tree, SDK/RPC, and `agent_settled`. | Borrow the separate meanings of model stop, turn end, and task completion in Rill's task layer; skip Hermes's multi-host gateway and single-writer service for the first release. | A scripted Rill run that interrupts after a tool call and a run that queues a follow-up. Success: no follow-up message is lost, a stopped turn is not reported complete, and the record matches each result to its call. |
| Tool dispatch, hooks, approval, argument binding | Hermes has two tool-dispatch paths, one from the agent loop and one for direct callers, plugin/shell `pre_tool_call` block and modify, `post_tool_call`, result transform, strictest-wins per-tool policy, and exact-argument approval (§3, §7). Pi exposes `tool_call` and `tool_execution_end`; Rill's trial blocked one unadvertised write but did not test concurrency, approval digests, or hooks across surfaces. | Evaluate dispatch checks in Rill, including read-before-write, exact-argument approval, path and stale-version checks, and a structured error result. Do not copy Hermes's tool registry or plugin host. Skip Tool Search until a measured Rill tool catalogue needs it, because Hermes's bridge changes the exposed tool array and prompt prefix when it activates. | In a disposable project, try an edit without a read, a stale read, an edit after an independent file change, and an approved edit for one recipient/path then the same tool for another. Success: each allowed call changes only the approved file, each refused call leaves it unchanged, and every refusal is recorded once. |
| Execution environment and real isolation | Hermes's local default is the host user; Docker and remote backends are optional and hardened (§3). Pi's project trust limits resource loading, not file or network access by an enabled tool; extensions load in process. Rill has no sandbox trial. | Borrow the container flags and the "approval is not isolation" distinction as a reference. Choose and verify an actual container or OS boundary separately; do not treat a path policy, command regex, or prompt as confinement. | Run a test tool in the chosen boundary and attempt to read a known host file, reach a host service, and write outside the workspace. Success: the OS or container denies all three and the parent can report that denial without losing the turn. |
| Prompt assembly, project rules, and cache stability | Hermes freezes a stored prompt, orders stable/context/volatile tiers, loads one project-rule type, adds subdirectory rules to tool results, and appends memory/Skill changes as user notes (§4). Pi supplies context assembly and compaction. | Borrow the cache discipline and the separation between stable instructions, on-demand rules, and per-turn recall. Keep Rill's selective memory retrieval rather than Hermes's whole-file prompt block. | Instrument provider requests across five turns with no change, one Skill change, one memory correction, and one compaction. Success: previous request bytes are unchanged outside the sanctioned break; the correction is visible after the boundary; memory does not enter the system prefix. |
| Compression and self-induced livelock | Hermes has threshold compression, deterministic old-result pruning, protected boundaries, summary failure handling, a two-strike in-turn pause, a rapid-refill guard, and tests (`test_turn_compaction_livelock_guard.py`, `test_compression_rapid_refill.py`). Pi has compaction, and the harness literature records a Pi configuration that compacted before a needed write. Rill's trial did not reproduce that loop. | Treat compaction guards as a measurable harness requirement. Check for new evidence before repeating automatic compaction. | A scripted Rill session that reads a file, triggers compaction that drops it, reads it again, and compares request bytes/fresh output. Success: after repeated compactions with no new evidence the run stops compacting or stops with a clear report; a manual or overflow compaction is still allowed; a normal completion is not classified as livelock. |
| Memory storage, update, delete, and reintroduction | Hermes uses two small Markdown files, atomic locks, drift backups, threat scans, staged destructive edits, and optional external providers; it has no deletion tombstones (§5). | Keep Rill's memory architecture. Borrow the atomic write and drift guard, the staged destructive write idea, and a removal marker that does not store the removed text. Reject the frozen whole-file prompt dump where it conflicts with selective recall and citations. Skip Hermes's external-provider plugin framework until Rill's own records and retrieval need a provider. | Test deletion, external file edit, compaction, and a later background review. Success: a removed fact never enters a subsequent request or citation; an older summary cannot reintroduce it; an external edit is detected; the removal record itself contains no removed text; restoring an earlier backup is explicit. |
| Session recall and search | Hermes's `session_search` is SQLite FTS5/trigram search with no model call, hidden sources, deduped session chains, and hidden undone/compacted copies (§5). Rill's trial has FTS5 and multilingual ranking over the personal collection, but recall across Rill session branches and old summaries was not a full acceptance run. | Borrow the deterministic filters and caps, not Hermes's session schema. Apply Rill's provenance, removal, and revision rules before retrieval; search should return IDs and bounded excerpts, never full private passages by default. | Create a Rill session with a branch, a compaction, an undone message, and a deleted fact. Search for the old value in both a resumed session and a fresh process. Success: the active version is found once, stale copies are hidden or marked historical, no old value appears in a model request, and the search uses no LLM. |
| Background review cadence and write safety | Hermes runs one fork only when a counter is due after a completed, non-interrupted, non-delegated turn; it uses a dispatch whitelist, a 16-iteration cap, an input cap, same-model cache sharing, and staged destructive memory edits (§6). Its prompt says "be active" for Skills and its default approval gate is off. Pi supplies `agent_settled` and tool events, and `pi-selfskills` describes a separate `skill_manage`; no Pi review loop was found in the Rill reading. | Borrow the counter gate, whitelist enforcement at dispatch, per-review budget, and evidence-based proposal. Do not copy automatic write-by-default or "be active"; Rill's [learning rules](../../behavior.md#learning-skills) require a verified task, a candidate trial, and user control. | Add a scripted review after the turn ends that records a candidate Skill only for a task with passing checks. Run plain chat, an aborted run, a failed test run, a hostile Skill string, and a valid repeat task. Success: no review call on plain chat or an aborted run; no candidate from a failed run; traversal/injection and wrong-target edits are refused; the candidate cannot become active without the user's trial; a normal task produces at most one review call. |
| Skill usage, archive, restore, ledger, and curator | Hermes keeps `.usage.json` beside Skills, uses explicit `created_by: "agent"`, moves Skills to `.archive`, records every mutation in a content-addressed ledger, and keeps two tree snapshots; the deterministic curator pass uses no model call and the LLM consolidation pass is off by default (§6). Pi supplies Skill discovery and trust; no lifecycle curator was found. Rill only has a reference note on `pi-selfskills`. | Borrow the explicit ownership marker, sidecar usage counts, archive-never-delete for learned Skills, and reversible ledger/snapshot. Keep consolidation deterministic or user-triggered; do not adopt the "fewer than ten archives" prompt pressure or give a model unrestricted rewrite access. | With a synthetic Skill tree, a fake clock, one locked Skill, one bundled Skill, one referenced Skill, and one agent-created Skill, run transitions and one controlled patch. Success: ineligible Skills are untouched; active → stale → archived is reversible; rollback restores exact bytes and removes mutation-created files; a missing blob aborts before any write; default run makes zero model calls. |
| Durable task and session recovery | Hermes separates message rows, `tool_attempts`, admissions, leases, execution receipts, and delivery obligations; it persists intent before a side effect, notices unknown effects, and fences identical resumed child calls (§8). | Borrow the explicit uncertain-effect state, stable operation ID, and separate execution/delivery status; keep Rill's portable personal records independent. | Simulate a stable operation ID for an external-style file or fake service and a kill after the effect but before success. On restart, check the effect before retry. Success: matching bytes accepted once, conflicting bytes preserved and reported, unknown effect never retried blindly, cancellation does not claim to undo a completed effect. |
| Scheduled follow-ups and background processes | Hermes makes one job owner, advances the next recurring slot before dispatch, records occurrence identity, collapses missed slots, separates queued delivery from execution, and rate-limits process notifications (§8). Pi-durable has tested persisted sleeps, deadlines, signals, and child cancellation; Rill's trial did not exercise a wall-clock daemon, a real notification, a recurring watch, or a process supervisor. | Evaluate one-owner-per-follow-up, occurrence identity, no-overlap, an explicit grace period, and a recorded last observed value. Do not copy Hermes's host process registry unless Rill actually adopts host background processes. | A fake-clock follow-up that checks a changing and then unchanged source, with a worker kill between claim and delivery. Success: unchanged reads send no new report; changed reads send one deduplicated report; a killed claim is either recovered once or recorded unknown, not silently repeated; cancellation stops future runs. |
| Budgets, loops, verification, and cost | Hermes defaults to unlimited turns, has optional run budgets, strict guard controls, prompts for verification-on-stop, and caps on reviews and compression. Its tests and history show recurring fixes around loops, stale claims, and lost acknowledgements (§7, §9). Rill's trials measured token use and calls, but did not test a repeated-call guard or model cost ceiling. | Borrow the separation between a repeated result and progress, a no-progress steer, and explicit per-task/per-review limits chosen from observed Rill work. Reject unlimited defaults and prompts as proof of correctness. | With a scripted provider, repeat the same successful read, repeat a failed call, alternate a two-call cycle, then make a real edit and re-run. Success: repeated no-evidence calls are steered or stopped, the edit resets the judgement, an owner-set wall-clock/token limit ends the run with a report, and a simple chat incurs no review call. |

### The five mechanisms most worth carrying forward

These are proposals for trials, ranked by how directly they answer Rill's stated needs:

1. **A gated, budgeted review with a dispatch-side whitelist.** Hermes shows a workable shape: do not review every message; trigger only after a completed, verified, non-interrupted turn; let a fork use a generous read/context surface but enforce write tools at dispatch; cap iterations and input; preempt it when the user returns. Rill should replace Hermes's "be active" and automatic write default with a candidate proposal that needs a trial and user control.
2. **A reversible Skill lifecycle with an explicit provenance marker.** The usage sidecar, `created_by` opt-in, active/stale/archive states, archive-not-delete background path, content-addressed ledger, and snapshot rollback are a coherent answer to "how can an automatically changed Skill be undone?" The model consolidation pass should stay optional and bounded; the deterministic lifecycle is the reusable part.
3. **Uncertain effects as a first-class state, with a fence before repetition.** Hermes's strongest durability idea is not its gateway database; it is writing the intent before the action, recording an unknown outcome when the result is missing, refusing an identical uncertain subagent write until readback or approval, and keeping execution and delivery outcomes separate. This fits Rill's [recovery rule](../../behavior.md#recovery-and-delegation) and the `pi-durable` trial.
4. **Guards based on repeated results and missing new evidence.** The tool-loop steer, identical-result reference, compaction pause after repeated no-new-output cycles, and rapid-refill breaker are code-enforced checks with tests. They are more portable than Hermes's specific compressor or command-guard parser and can be evaluated by scripted tests.
5. **Memory and Skill write safety without turning memory into a full prompt.** Atomic locked writes with drift backups, strict threat scans with blocked prompt snapshots, staged destructive edits, exact-argument approvals, and search filters for old versions are reusable ideas. Rill should keep its Markdown + SQLite + FTS5 authority model and add removal markers that old sessions and summaries cannot bypass.

Things not worth copying directly are the multi-host gateway and runtime-session stack, the full in-process plugin and hook ecosystem, the automatic "be active" Skill prompt and write-by-default review, the claim that a path or command check is an operating-system sandbox, unlimited default budgets with prompt-only verification, and the idea that automatic model skill consolidation needs no semantic validation. They solve Hermes's product and deployment needs or carry costs Rill does not need to take on first.

## Earlier source reading

The 2026-11-27 reading remains a historical source note for the review and curator in more detail:

- [Earlier source reading and source map](prior-reading.md)
- [Background review](background-review.md)
- [Skill curator](curator.md)

Those pages describe the earlier project's design and its questions. They are not tests of Rill, and their dates and source paths refer to that earlier checkout. The [Pi extension with a similar name](../pi-hermes-memory/README.md) is a separate package; the [reference index](../README.md) records this report's date and scope.

## Source map

All links below are pinned to `1261676a9f96ed9251117f53439177242f39067b`.

| Area | Files |
|---|---|
| Entry and loop | [run_agent.py](https://github.com/NousResearch/hermes-agent/blob/1261676a9f96ed9251117f53439177242f39067b/run_agent.py), [agent/conversation_loop.py](https://github.com/NousResearch/hermes-agent/blob/1261676a9f96ed9251117f53439177242f39067b/agent/conversation_loop.py), [agent/turn_facade.py](https://github.com/NousResearch/hermes-agent/blob/1261676a9f96ed9251117f53439177242f39067b/agent/turn_facade.py), [agent/turn_tool_round.py](https://github.com/NousResearch/hermes-agent/blob/1261676a9f96ed9251117f53439177242f39067b/agent/turn_tool_round.py), [agent/turn_finalizer.py](https://github.com/NousResearch/hermes-agent/blob/1261676a9f96ed9251117f53439177242f39067b/agent/turn_finalizer.py) |
| Context | [agent/system_prompt.py](https://github.com/NousResearch/hermes-agent/blob/1261676a9f96ed9251117f53439177242f39067b/agent/system_prompt.py), [agent/prompt_builder.py](https://github.com/NousResearch/hermes-agent/blob/1261676a9f96ed9251117f53439177242f39067b/agent/prompt_builder.py), [agent/prompt_caching.py](https://github.com/NousResearch/hermes-agent/blob/1261676a9f96ed9251117f53439177242f39067b/agent/prompt_caching.py), [agent/turn_request_assembly.py](https://github.com/NousResearch/hermes-agent/blob/1261676a9f96ed9251117f53439177242f39067b/agent/turn_request_assembly.py), [agent/context_compressor.py](https://github.com/NousResearch/hermes-agent/blob/1261676a9f96ed9251117f53439177242f39067b/agent/context_compressor.py), [agent/turn_compaction_guard.py](https://github.com/NousResearch/hermes-agent/blob/1261676a9f96ed9251117f53439177242f39067b/agent/turn_compaction_guard.py) |
| Tools and hooks | [tools/registry.py](https://github.com/NousResearch/hermes-agent/blob/1261676a9f96ed9251117f53439177242f39067b/tools/registry.py), [tools/schemas.py](https://github.com/NousResearch/hermes-agent/blob/1261676a9f96ed9251117f53439177242f39067b/tools/schemas.py), [agent/tool_executor.py](https://github.com/NousResearch/hermes-agent/blob/1261676a9f96ed9251117f53439177242f39067b/agent/tool_executor.py), [agent/tool_guardrails.py](https://github.com/NousResearch/hermes-agent/blob/1261676a9f96ed9251117f53439177242f39067b/agent/tool_guardrails.py), [tools/calls.py](https://github.com/NousResearch/hermes-agent/blob/1261676a9f96ed9251117f53439177242f39067b/tools/calls.py), [tools/deferral.py](https://github.com/NousResearch/hermes-agent/blob/1261676a9f96ed9251117f53439177242f39067b/tools/deferral.py), [tools/mcp/handlers.py](https://github.com/NousResearch/hermes-agent/blob/1261676a9f96ed9251117f53439177242f39067b/tools/mcp/handlers.py), [approval/tool_policy.py](https://github.com/NousResearch/hermes-agent/blob/1261676a9f96ed9251117f53439177242f39067b/approval/tool_policy.py), [agent/shell_hooks/spec.py](https://github.com/NousResearch/hermes-agent/blob/1261676a9f96ed9251117f53439177242f39067b/agent/shell_hooks/spec.py), [terminal_backends/docker.py](https://github.com/NousResearch/hermes-agent/blob/1261676a9f96ed9251117f53439177242f39067b/terminal_backends/docker.py) |
| Memory and recall | [tools/memory_tool_store.py](https://github.com/NousResearch/hermes-agent/blob/1261676a9f96ed9251117f53439177242f39067b/tools/memory_tool_store.py), [tools/memory_tool.py](https://github.com/NousResearch/hermes-agent/blob/1261676a9f96ed9251117f53439177242f39067b/tools/memory_tool.py), [agent/memory_manager.py](https://github.com/NousResearch/hermes-agent/blob/1261676a9f96ed9251117f53439177242f39067b/agent/memory_manager.py), [tools/session_search_tool.py](https://github.com/NousResearch/hermes-agent/blob/1261676a9f96ed9251117f53439177242f39067b/tools/session_search_tool.py), [persistence/sqlite/conversation/_store/search.py](https://github.com/NousResearch/hermes-agent/blob/1261676a9f96ed9251117f53439177242f39067b/persistence/sqlite/conversation/_store/search.py) |
| Learning and Skills | [agent/background_review.py](https://github.com/NousResearch/hermes-agent/blob/1261676a9f96ed9251117f53439177242f39067b/agent/background_review.py), [agent/review_signals.py](https://github.com/NousResearch/hermes-agent/blob/1261676a9f96ed9251117f53439177242f39067b/agent/review_signals.py), [agent/curator.py](https://github.com/NousResearch/hermes-agent/blob/1261676a9f96ed9251117f53439177242f39067b/agent/curator.py), [agent/curator_backup.py](https://github.com/NousResearch/hermes-agent/blob/1261676a9f96ed9251117f53439177242f39067b/agent/curator_backup.py), [tools/skill_manager_tool.py](https://github.com/NousResearch/hermes-agent/blob/1261676a9f96ed9251117f53439177242f39067b/tools/skill_manager_tool.py), [tools/skill_manager_guards.py](https://github.com/NousResearch/hermes-agent/blob/1261676a9f96ed9251117f53439177242f39067b/tools/skill_manager_guards.py), [tools/skill_usage.py](https://github.com/NousResearch/hermes-agent/blob/1261676a9f96ed9251117f53439177242f39067b/tools/skill_usage.py), [tools/skill_ledger.py](https://github.com/NousResearch/hermes-agent/blob/1261676a9f96ed9251117f53439177242f39067b/tools/skill_ledger.py) |
| Persistence and scheduling | [persistence/sqlite/_schema_ddl.py](https://github.com/NousResearch/hermes-agent/blob/1261676a9f96ed9251117f53439177242f39067b/persistence/sqlite/_schema_ddl.py), [agent/session_persistence.py](https://github.com/NousResearch/hermes-agent/blob/1261676a9f96ed9251117f53439177242f39067b/agent/session_persistence.py), [agent/runtime_session_store.py](https://github.com/NousResearch/hermes-agent/blob/1261676a9f96ed9251117f53439177242f39067b/agent/runtime_session_store.py), [agent/subagents/effect_fence.py](https://github.com/NousResearch/hermes-agent/blob/1261676a9f96ed9251117f53439177242f39067b/agent/subagents/effect_fence.py), [agent/subagents/dispatch_receipts.py](https://github.com/NousResearch/hermes-agent/blob/1261676a9f96ed9251117f53439177242f39067b/agent/subagents/dispatch_receipts.py), [agent/subagents/auto_resume.py](https://github.com/NousResearch/hermes-agent/blob/1261676a9f96ed9251117f53439177242f39067b/agent/subagents/auto_resume.py), [cron/scheduler.py](https://github.com/NousResearch/hermes-agent/blob/1261676a9f96ed9251117f53439177242f39067b/cron/scheduler.py), [cron/jobs.py](https://github.com/NousResearch/hermes-agent/blob/1261676a9f96ed9251117f53439177242f39067b/cron/jobs.py), [cron/delivery_queue.py](https://github.com/NousResearch/hermes-agent/blob/1261676a9f96ed9251117f53439177242f39067b/cron/delivery_queue.py), [gateway/delivery_ledger.py](https://github.com/NousResearch/hermes-agent/blob/1261676a9f96ed9251117f53439177242f39067b/gateway/delivery_ledger.py), [terminal_backends/process_registry.py](https://github.com/NousResearch/hermes-agent/blob/1261676a9f96ed9251117f53439177242f39067b/terminal_backends/process_registry.py) |
| Tests referred to | [test_prompt_cache_prefix_contract.py](https://github.com/NousResearch/hermes-agent/blob/1261676a9f96ed9251117f53439177242f39067b/tests/agent/test_prompt_cache_prefix_contract.py), [test_turn_compaction_livelock_guard.py](https://github.com/NousResearch/hermes-agent/blob/1261676a9f96ed9251117f53439177242f39067b/tests/agent/test_turn_compaction_livelock_guard.py), [test_compression_rapid_refill.py](https://github.com/NousResearch/hermes-agent/blob/1261676a9f96ed9251117f53439177242f39067b/tests/agent/test_compression_rapid_refill.py), [test_background_review.py](https://github.com/NousResearch/hermes-agent/blob/1261676a9f96ed9251117f53439177242f39067b/tests/agent/test_background_review.py), [test_skill_manager_tool.py](https://github.com/NousResearch/hermes-agent/blob/1261676a9f96ed9251117f53439177242f39067b/tests/tools/test_skill_manager_tool.py), [test_curator.py](https://github.com/NousResearch/hermes-agent/blob/1261676a9f96ed9251117f53439177242f39067b/tests/agent/test_curator.py), [test_execution_ledger.py](https://github.com/NousResearch/hermes-agent/blob/1261676a9f96ed9251117f53439177242f39067b/tests/cron/test_execution_ledger.py), [test_resume_effect_fence.py](https://github.com/NousResearch/hermes-agent/blob/1261676a9f96ed9251117f53439177242f39067b/tests/agent/subagents/test_resume_effect_fence.py) |

### How far this source was read

The entry hosts, turn facade, loop, turn tool round, tool dispatch, prompt assembly, prompt caching, compression, memory store and manager, session search, background review, usage, ledger, curator, backup, session schema, session persistence, effect fence, dispatch receipts, and cron scheduler were read at the function or call-chain level. The MCP manager and handlers, approval policy, shell-hook runner, terminal backends, checkpoints, process registry, subagent recovery, and gateway delivery ledger were read in targeted sections rather than every line. The bundled developer documentation was read for context and then checked against code where they differed. No pytest file was executed; existing tests are evidence that contracts are written down, not evidence that this checkout passes them.

## Later reading (2026-12-28, commit 33737fd)

A second static reading covered commit `33737fd36bc0ccf8ad97813dcf7e4f0fb78a038c` on `main`, dated 2026-12-27, and compared it with `1261676a9f96ed9251117f53439177242f39067b` from the first reading. There are 1,584 commits between them; most touch the desktop app, web UI, plugin catalog, locales, and provider metadata. This section lists only changes in the harness areas above. No tests, model requests, or agents were run. Paths and line numbers below are at `33737fd36bc0ccf8ad97813dcf7e4f0fb78a038c`.

### Compaction moved into a package and changed two behaviors

The compressor is now split across `agent/compaction/` (`attempt.py`, `assembly.py`, `summary.py`, `stubs.py`, `media.py`, `prepared_compaction.py`, `turn/preflight_flow.py`, `guard.py`, `policy.py`, and `session.py`) while `agent/context_compressor.py` remains the main class and import surface. The old `agent/turn_compaction_guard.py` path is gone; `TurnCompactionGuard` and the turn-start preflight gate now live in `agent/compaction/turn/preflight_flow.py`, and the pure trigger vocabulary and breaker evaluation are in `agent/compaction/guard.py:27-120`. The rule order described in §4 still shows up in the new modules, but two parts of the earlier note are no longer accurate.

- **Compaction is always in place.** `in_place_compaction()` in `agent/compaction/_in_place.py:25-36` always returns True and logs one deprecation warning for a legacy `compression.in_place: false`. Commit `d460d3f2249` deleted the rotating child-session path and the gateway/session handoff that followed a new agent id. The live message list is rewritten under the same durable session id; the replaced rows remain in the store as `active=0, compacted=1` and stay searchable. The earlier sentence about rotating the compression chain is corrected in §4.
- **Micro-compaction is retired.** `agent/agent_init.py:1307-1320` warns once and ignores old `compression.micro_compact*` keys. Background prepared compaction (`compression.prepare_ahead`, default on at `hermes_cli/config_defaults.py:657`) covers the same goal. `agent/compaction/prepared_compaction.py:1-65` describes the contract: when provider-reported input enters the 12% band below the trigger (`PREPARE_BAND_RATIO = 0.12` at line 75), one background pass plans the same window and summarizes a copy without touching the live transcript; the next threshold compaction splices the completed summary only if the covered rows still match by session, boundaries, and durable message uids. A stale or oversized prepared summary is refused and the compaction summarizes inline. A completed summary is saved on the session row when the agent is released and loaded once by the next agent of that session.
- **Skill state crosses compaction explicitly.** `agent/compaction/skills.py:1-14` owns which `skill_view` loads become ghosted after a compacted slice, restores `[SKILL_PRUNED: …]` markers the summarizer dropped, and lists the Skill bodies Phase 1 must protect.
- **Tool images have their own retirement and replay rules.** Older tool images are replaced with a text placeholder in compaction and in the cloned per-call request (`agent/compaction/media.py:153` `_retire_stale_tool_result_images`, line 192 `evict_stale_outbound_tool_images`; the default keeps the three newest, line 45). A row rebuilt from the session database is now counted as image-bearing so compaction retires it correctly (`agent/compaction/media.py` `_rebuilt_row_parts` handling). On a turn rebuilt after restart, `agent/image_replay.py:351` `replay_recent_images` re-sends every retained tool image, not only the newest few; `retain_tool_image` at line 195 stores each through the shared native-media path, and the existing image eviction policy bounds the request.

### Shell-hook approval pins the script bytes

The earlier note only said an allowlist entry or explicit acceptance enables a shell hook. Approval now binds the executed script's content, not just its command string. `record_approval` stores `script_hash_at_approval` and `script_mtime_at_approval` (`agent/shell_hooks/consent.py:172-174`); `script_content_hash` (line 293) computes SHA-256 over the file that will run, and `script_change_since_approval` (lines 301-318) compares it against current bytes. At fire time `agent/shell_hooks/runner.py:25-45` re-checks the allowlist entry and skips a changed script with one warning; a changed `fail_closed` blocking hook blocks the tool call instead of quietly disappearing. An old approval without a hash is compared by mtime once and pinned on its next clean run. Interactive launches ask again for a changed script; `--accept-hooks`, `HERMES_ACCEPT_HOOKS`, and `hooks_auto_accept` refresh the pin instead of refusing. `hermes hooks doctor` reports the mismatch and no longer smoke-runs a script that is not the approved one (`hermes_cli/hooks.py:314-321`).

### MCP OAuth, pagination, and lost replies

- **A failed sign-in no longer destroys the previous grant.** `staged_sign_in` (`tools/mcp/auth/coordinator.py:90`) puts OAuth client and token state for a new attempt in a private temporary directory, seeded from the stored sign-in (`tools/mcp/auth/storage.py:606-622`). Only a completed sign-in publishes it by atomic replace under the refresh fence. If the attempt fails, times out, or is interrupted, the stored grant remains active in this process and other processes. The CLI then asks whether to keep the previous sign-in; without a terminal it keeps it and prints the sign-out command (`hermes_cli/mcp_config.py:1296-1325`, commit `7c2339b3941`). Desktop and dashboard gained sign-out actions with that notice.
- **Transient refresh failures keep the grant.** A token refresh answered with 429 or 5xx now records a per-refresh-token wait derived from `Retry-After`, capped at one hour (`_MAX_REFRESH_WAIT_SECONDS = 3600.0` at `tools/mcp/auth/coordinator.py:52`, handling around lines 1139-1152), and raises a temporary connection error instead of clearing tokens and forcing a new sign-in. A new interactive sign-in is not blocked by an old `Retry-After`.
- **`tools/list` timeout is per page.** `_list_all_tools` (`tools/mcp/connection.py:1341-1349`) passes the server's `connect_timeout` to each page in `_paginate_full_list` (line 1554), so an unanswered page no longer holds the server forever while a long but responsive list can complete.
- **Redirect and registration handling.** The pre-connect client uses `follow_redirects=False` (`tools/mcp/transport.py:152`) and the redirect header stripper in `tools/mcp/errors.py:411-449`; a connection check no longer follows a server redirect with configured API-key headers. An HTML registration error is reduced to a sentence naming the status and likely setting (`_plain_registration_error`, `tools/mcp/auth/coordinator.py:167`).
- **Lost replies on writes are explicit.** `tools/mcp/lost_reply.py:11-42` defines the message and `reply_lost`: a write-capable tool call that was sent and whose reply timed out, closed, or broke now returns `outcome_uncertain` instead of a generic failure, whether the failure arrives directly, after a stdio-child exit, after an auth reconnect, or after interruption by a new user message (`tools/mcp/handlers.py:420-465` and `850-864`). Hermes does not resend it. A pending approval or other server-written error answer is not classified as a lost reply. This sharpens the §3 statement that an ambiguous MCP write is not replayed.

### Cron transient-provider retry and origin

A recurring cron job that reached zero completed model calls and ended with a transient provider verdict now joins the unreachable-model ladder. `cron/unreachable_retry.py:1-33` and `44-56` define the classes: `server_error`, `overloaded`, and `timeout` use retries after 5, 15, and 30 minutes; a locked session store uses 1 and 5 minutes. The scheduler attaches the classified failure reason through `failed_turn_error` (`cron/unreachable_retry.py:82`, called from `cron/scheduler.py:1980-1994`), and `is_model_unreachable_failure` (line 90) treats those verdicts like a pre-connection network failure only when no model call completed. Rate limits remain with the quota hold; auth, billing, and policy refusals never retry. A pending retry suppresses the failure notice, and `cron.retry_unreachable: false` disables the ladder. Separately, editing a job from inside a cron run now preserves a stored `origin` delivery target instead of replacing it with the run's target (commit `6feba90462a`, `fix(cron): keep a job's own origin when editing it from a cron run`).

### Memory review, search masking, and Manager work

- `MemoryStore.preview_pending_operations` (`tools/memory_tool_store.py:819-843`) resolves a staged write against live entries without committing, producing before/after text, whether the matched entry is still current, and whether the operation is stale. `_preview_pending_operation` (line 309) applies the same single-span patch semantics as the applier; malformed legacy payloads are coerced through `_as_text` (line 35) so one bad pending record cannot break the review list. Desktop gained an interactive review dialog for `/memory pending` (commit `fd982e4d70c`).
- With an external memory provider, the end-of-turn secret scrub now runs on a separate thread against a copy of the transcript and reuses the previous turn's result for unchanged strings (`agent/memory_manager.py:51-60`, `sync_all` at line 583; commit `a40f6b7edc3`). A later read or write waits for the previous scrub and gives the queued provider call back up to two seconds; a provider that hangs costs that wait once. The default file memory store and the `memory_tool` API are unchanged.
- `tools/session_search_tool.py` gained a reusable derived-text redaction cache (`DerivedTextCache`, `_redact_tool_calls` at line 316, `_redact_derived_value` at line 333) and now bounds repeated pattern scans while rechecking live profile masking rules. It still makes no model call.

### Skills, file tools, and checkpoints

- The Skill risk scanner now marks code that unpacks base64 and then evaluates the result as a high `packed_code_exec` finding. `tools/skills_guard.py:1059` tracks a variable assigned unpacked data while its enclosing block is open, and `_packed_code_findings` at line 1078 reports it; this blocks a community install unless the user forces it (`30b749250ee`, with follow-ups `1acd2f9455f` and `8769918a1c2`). Hub bundles also drop shipped Python bytecode files.
- Guarded file-write approvals now render a redacted diff preview before truncating (`tools/builtin/files/guards.py:346` `_file_diff`, line 354 `_protected_instruction_preview`, line 415 `_request_protected_instruction_approval`). Single-line edit anchors that do not match the exact tokens now fail loudly instead of passing through a similarity fallback (`c748744f910`, `e4a3f5a3029`), and a failed write removes its temporary file (`ba5fa98e634`).
- File checkpoints gained per-file history. `CheckpointedFile` in `agent/checkpoints/file_versions.py:76-219` lists retained versions (`versions` at line 125), reads a blob (`content` at line 152), and restores one version (`restore` at line 180) after refusing if the file changed since the comparison or its current bytes are not proved to be in a checkpoint (`_refuse_changed` at line 208). The gateway exposes these as `rollback.file_history` and `rollback.file_restore` (commit `c6fd00de99b`); whole-workspace restore is unchanged.

### Persistence, performance, and test evidence

- The SQLite schema version remains 35 (`persistence/sqlite/_schema_ddl.py:129`). The DDL diff is additive: `sessions.turn_started_at`, `session_admissions.started_at`, partial indexes for open admissions and worker executions, and reply-hold machinery; `READER_OPTIONAL_COLUMNS` at line 133 lets a read-only open tolerate those columns before the gateway reconciles. Older lineage reads still work, but the new in-place compaction means new compaction events no longer create a child session id.
- Several hot paths lost work without changing contracts: settled plain tool batches take a fast path validated from the rows themselves (`session_rules/plain_batches.py:25` `plain_run_end`), request tool arrays and keep-alive payloads are copied more cheaply (`9d4ffba920e`), and opening or reading a long chat avoids repeated full-history reads. These are performance changes, not new semantics.
- 662 files under `tests/` changed or were added in the interval. Examples tied to the changes here include `tests/agent/compaction/` property tests, `tests/tools/test_skills_guard.py`, `tests/agent/test_vision_tool_image_replay.py`, `tests/agent/test_memory_sync_off_turn_thread.py`, and the MCP hook/sign-in tests. They were not executed for this reading.

The strongest conclusions of the first reading still hold: one synchronous turn loop with separate model-stop, turn-end, and task-completion meanings; an enforced approval and tool-dispatch boundary; compaction guards that treat repeated no-evidence work as a stop signal; and explicit uncertain-effect states that are not silently retried. The changes above mostly move compaction into a package, harden approval and MCP security, and extend recovery for provider outages and file-level restores rather than replacing those mechanisms.

Pinned links for this reading: [compaction package](https://github.com/NousResearch/hermes-agent/tree/33737fd36bc0ccf8ad97813dcf7e4f0fb78a038c/agent/compaction), [compaction policy](https://github.com/NousResearch/hermes-agent/blob/33737fd36bc0ccf8ad97813dcf7e4f0fb78a038c/agent/compaction/prepared_compaction.py), [in-place switch](https://github.com/NousResearch/hermes-agent/blob/33737fd36bc0ccf8ad97813dcf7e4f0fb78a038c/agent/compaction/_in_place.py), [shell-hook consent](https://github.com/NousResearch/hermes-agent/blob/33737fd36bc0ccf8ad97813dcf7e4f0fb78a038c/agent/shell_hooks/consent.py), [shell-hook runner](https://github.com/NousResearch/hermes-agent/blob/33737fd36bc0ccf8ad97813dcf7e4f0fb78a038c/agent/shell_hooks/runner.py), [MCP coordinator](https://github.com/NousResearch/hermes-agent/blob/33737fd36bc0ccf8ad97813dcf7e4f0fb78a038c/tools/mcp/auth/coordinator.py), [MCP handlers](https://github.com/NousResearch/hermes-agent/blob/33737fd36bc0ccf8ad97813dcf7e4f0fb78a038c/tools/mcp/handlers.py), [MCP lost reply](https://github.com/NousResearch/hermes-agent/blob/33737fd36bc0ccf8ad97813dcf7e4f0fb78a038c/tools/mcp/lost_reply.py), [cron retry](https://github.com/NousResearch/hermes-agent/blob/33737fd36bc0ccf8ad97813dcf7e4f0fb78a038c/cron/unreachable_retry.py), [memory store](https://github.com/NousResearch/hermes-agent/blob/33737fd36bc0ccf8ad97813dcf7e4f0fb78a038c/tools/memory_tool_store.py), [Skill guard](https://github.com/NousResearch/hermes-agent/blob/33737fd36bc0ccf8ad97813dcf7e4f0fb78a038c/tools/skills_guard.py), [file versions](https://github.com/NousResearch/hermes-agent/blob/33737fd36bc0ccf8ad97813dcf7e4f0fb78a038c/agent/checkpoints/file_versions.py), [image replay](https://github.com/NousResearch/hermes-agent/blob/33737fd36bc0ccf8ad97813dcf7e4f0fb78a038c/agent/image_replay.py), [schema DDL](https://github.com/NousResearch/hermes-agent/blob/33737fd36bc0ccf8ad97813dcf7e4f0fb78a038c/persistence/sqlite/_schema_ddl.py), and the [developer guide on context compression](https://github.com/NousResearch/hermes-agent/blob/33737fd36bc0ccf8ad97813dcf7e4f0fb78a038c/apps/docs/content/en/developer-guide/context-compression-and-caching.md).


## Personal assistant mechanisms

Reading date: 2026-12-31. Local source: `/root/Code/hermes-agent`, commit `33737fd36bc0ccf8ad97813dcf7e4f0fb78a038c`. This reading examines the source only; it does not inspect the owner's Hermes profile, run a model, or establish runtime results for Rill.

Hermes separates the assistant's identity, the user's enduring preferences, its working knowledge and searchable conversation history. The built-in memory files are deliberately small, while session search can recover older evidence without calling a model. Rill can study this separation without imposing Hermes's file size limits on the owner's portable knowledge base. The memory review and forgetting limitations described in §5 remain important: a deleted fact must not be recovered as current merely because it survives in an older transcript.

The background review described in §6 is especially useful for Phase 4. It runs only when the review counters are due after an eligible completed turn, combines memory and Skill review when both are due, restricts callable tools, and stops when live conversation needs attention. It demonstrates how an assistant can learn from ordinary work without replaying every turn or allowing its reflection process arbitrary execution. Rill's own memory rules require evidence, source, date, scope and respect for corrections and exclusions. A Skill candidate should be validated and reversible; the presence of a learned procedure does not grant authority to execute it.

### Recognizing useful recurring work

The experimental routine offer in [cron/routine_offer.py](https://github.com/NousResearch/hermes-agent/blob/33737fd36bc0ccf8ad97813dcf7e4f0fb78a038c/cron/routine_offer.py) is a concrete example of proactive service rather than a scheduled-task API alone. It is conditional on the experiment being enabled. After a qualifying tool-using turn in the CLI, TUI or desktop, a bounded text-only model request asks whether the completed task would be useful to repeat. The prompt excludes one-off edits, explanations and decisions, checks existing jobs and declined offers, and prefers the least frequent useful schedule. There is an eight-second timeout and at most three classification attempts per session. Accepted and declined suggestions are recorded through [cron/suggestions.py](https://github.com/NousResearch/hermes-agent/blob/33737fd36bc0ccf8ad97813dcf7e4f0fb78a038c/cron/suggestions.py); accepting the offer is distinct from merely identifying the opportunity.

This is a design reference for Rill's [follow-up behavior](../../behavior.md#follow-ups): detect useful opportunities, distinguish an offer from authorization, avoid repeated offers, and stay quiet when a check finds nothing meaningful. Roam Automation remains the planned execution mechanism. The classification cost, false-positive rate, timing and actual Roam integration need measurement before adoption. No Hermes scheduler, memory provider, runtime or installed profile is a Rill dependency.
