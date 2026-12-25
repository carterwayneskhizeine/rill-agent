# The agent's tools in the `acp` profile

> Historical source reading for [DeepSeek Harness](https://github.com/deepseek-ai/deepseek-harness), written for an earlier research project. The dates, source paths, and measurements below refer to the original reading, not a new check; Rill has not repeated them. The design described is the earlier project's, not a Rill requirement.

> What the agent can call inside the engine's `acp` profile: the tools it is offered by default, what the engine ships that the profile does not mount, and how a tool from outside reaches the agent. The page serves the earlier project's phase plan tickets 3 and 4 — the golden image and the gateway's tool calls. Read in the clone on 2026-12-06 at the latest head; paths are relative to the root of the `deepseek-harness` repository. What arrives on the wire during a turn is on [acp.md](acp.md); how a plugin registers a tool is on [plugins.md](plugins.md); the instruction files and skills a session is given are on [home-directory.md](home-directory.md).

## What the earlier project uses

The profile is two bundles. `acp` boots the `dsh-base` bundle with `dsh-acp-app` over it. The base carries every tool row; the ACP layer adds the protocol server, sets the coding-agent persona, and disables two rows of the base on its own — module hot reload, so a configuration change takes effect at the next start, and the LLM session titler. Four rows of the base ship switched off: the tool-plugin manager, the filesystem observation policy, the agent preset registry, and the PTC tool registry. Other profiles turn some of them on again — the `sdk` bundle enables the tool-plugin manager, the Web and headless bundles enable the agent preset registry, and the Web presets mount the tool-plugin manager and, in the `ptc` preset, the PTC registry — and the ACP layer turns none of them on again.

Every tool is registered by a plugin row, and the model sees each under the name its package declares. The tools reach the request through the native tool registry, which offers every tool of a scope as a direct entry; the PTC registry, which binds tools into programs behind a single `run_code` entry, is one of the rows switched off.

Tools from outside reach the agent through the engine's MCP client. A server's tools register under `mcp__<server>__<tool>`; under this profile the servers are the ones the client of the engine names per session, in the `mcpServers` of `session/new` and `session/resume`. That the client is trusted and starts a server as given is on [acp.md](acp.md), "The client is trusted".

## The tools the profile offers by default

Every row below is a row of the base patch, read on a Linux host. On a Windows host the same rows are written the other way round: `bash` is switched off and `pwsh` mounts in its place, mirroring it call for call. A name in the first column is the name as the model sees it; the packages are cited by their npm names.

| Tool | Registers it | What it does |
|:--|:--|:--|
| `bash` | `@deepseek-ai/dsh-tool-bash` | Runs a command in a fresh shell and returns stdout, stderr, and the exit marker. Offers `run_in_background`: the call returns the job's id at once and the job runs on (what a cancel stops is on [acp.md](acp.md)). A sandbox denial can be retried once with wider permissions and a justification, with user approval. |
| `job_output`, `job_list`, `job_kill` | `@deepseek-ai/dsh-tool-jobs` | Read, list, and stop background jobs; a finished job's notice enters the session. |
| `read`, `write`, `edit`, `apply_patch` | `@deepseek-ai/dsh-tool-fs` | Read UTF-8 files with line numbers, atomically replace files, apply targeted literal edits, and apply multi-file patches. `apply_patch` registers whenever `edit` is kept, its default follower. The read-before-write policy is not enforced: the observation policy row is one of the four switched off, so mutations are unconditional. |
| `read_image` | `@deepseek-ai/dsh-tool-fs` | Reads a supported image into the durable attachment store. Registered because the store is mounted; execution refuses unless the session's exact routed model declares image input. |
| `glob`, `grep` | `@deepseek-ai/dsh-tool-fs-search` | File discovery and content search over the packaged ripgrep binary — no host `rg` and no shell layer. |
| `skill` | `@deepseek-ai/dsh-tool-skill` | Loads a skill's full instructions; the catalog of names and descriptions enters the first step of a session (the roots: [home-directory.md](home-directory.md), "Instruction files and skills"). |
| `exit_plan_mode` | `@deepseek-ai/dsh-plan-mode` | Presents a finished plan for approval. Registered in every mode so the catalog does not churn; a call outside plan mode is rejected, and neither the question nor the plan is on the wire ([acp.md](acp.md), "What arrives during a turn"). |
| `todo_write` | `@deepseek-ai/dsh-tool-todo` | Replaces the session's whole task list; the base config allows several items in progress at once. Its checklist rendering is a client feature and reaches no wire ([acp.md](acp.md)). |
| `create_goal`, `get_goal`, `update_goal` | `@deepseek-ai/dsh-tool-goal` | Read and maintain the session's persisted goal. Creating, editing, pausing, and resuming require a direct human request in a top-level turn. |
| `web_search` | `@deepseek-ai/dsh-tool-web` | Searches the web through DeepSeek: on a DeepSeek model route through DeepSeek's own search, on any other route through the DeepSeek Search API. Both take the DeepSeek account sign-in or `DEEPSEEK_API_KEY`, and a request with neither credential is offered no search tool. |
| `web_fetch` | `@deepseek-ai/dsh-tool-web` | Fetches an HTTP(S) page through the anonymous local fetcher: no credentials are sent, and every destination is resolved and validated before the connection is pinned. |
| `list_mcp_resources`, `read_mcp_resource`, `list_mcp_resource_templates` | `@deepseek-ai/dsh-mcp-resources` | Discover and read resources of the session's configured MCP servers. The tools appear only when a server is configured in the caller's scope. |
| `subagent` | `@deepseek-ai/dsh-tool-subagent` | Delegates work to a fresh child agent and returns the child's name at once; a local child accepts follow-up messages. |
| `subagent_fork` | `@deepseek-ai/dsh-tool-subagent`, mounted a second time | Starts a child that continues the parent's own history; it takes no model-selection fields. |
| `send_message`, `wait_agent`, `list_agents` | `@deepseek-ai/dsh-tool-subagent-control` | Message a descendant by name, wait for the caller's next-step inbox, and discover the subagent tree. The package's fourth tool, `interrupt_agent`, is left out: the base config sets `interrupt: false`. |
| `team_task_create`, `team_task_get`, `team_task_list`, `team_task_update` | `@deepseek-ai/dsh-tool-agent-team` | A shared task board across the subagent tree. A session starts with Team mode off. |
| `workflow` | `@deepseek-ai/dsh-tool-workflow` | Runs a JavaScript orchestration that delegates to many subagents and returns one JSON value; `run_in_background` returns an owned job id. |

## What the engine ships that the profile does not mount

The engine's generated tool catalog covers every shipped tool package; the entries below are the ones no row of the two layers mounts. For each: the package or bundle, what mounts it elsewhere, and what DSH's own documentation says — a package whose documentation names no profile is stated so.

| What the model would see | Package or bundle | What mounts it elsewhere | DSH's own documentation |
|:--|:--|:--|:--|
| `ask_user_question` | `@deepseek-ai/dsh-tool-ask-user` | The `sdk` bundle's `tool-ask-user` row; the Web presets `standard`, `cordis`, and `ptc` | The ACP package README lists elicitation among the surfaces "outside this automation surface"; no page names it for `acp`. |
| `schedule_create`, `schedule_list`, `schedule_view`, `schedule_edit` | `@deepseek-ai/dsh-tool-schedule`, with the `dsh-schedule` service and `dsh-time-context` | The `sdk` bundle; the Web presets `standard`, `cordis`, and `ptc` | `docs/user/guide/schedule.md` describes the reminders for "the shipped Web profile" and those three presets, and says "the `minimal` preset declares neither"; a delegated subagent cannot call the four. |
| `session_search`, `session_event_search`, `session_trace`, `session_event_trace`, `session_event_read` | The bundle `@deepseek-ai/dsh-experimental-session-search`, which registers the tools of `@deepseek-ai/dsh-tool-session-query` | Ships switched off; installed by name into a profile | Its README: "The bundle ships switched off in Web and Desktop and is hidden from the default plugin lists." The base's own session-index row is mounted with its search switched off (`openAt: never`). |
| `list_session`, `list_workspace` | `@deepseek-ai/dsh-tool-session-list` | No shipped row | Its README: "Enable these tools when callers may inspect the metadata of the whole mounted runtime." |
| `terminal_open`, `terminal_send`, `terminal_read`, `terminal_signal`, `terminal_close`, `terminal_list` | `@deepseek-ai/dsh-tool-terminal` | The bundle `@deepseek-ai/dsh-experimental-terminal-bundle`; the Web sidebar serves the same six tools through `@deepseek-ai/dsh-terminal-panel` | The bundle README: it "ships switched off in Web and Desktop". |
| `user_terminal_list`, `user_terminal_read` | `@deepseek-ai/dsh-terminal-panel` | The same terminal bundle | Its package row in the experimental index: read-only access to the terminals the user controls. |
| a persistent `bash` (and `pwsh` on Windows) | `@deepseek-ai/dsh-tool-bash-persistent`, `@deepseek-ai/dsh-tool-pwsh-persistent` | The Web `minimal` preset's own persistent-shell group | The catalog: one owner-isolated persistent tool per package, backed by the PTY service. |
| `document_convert`, `document_recalculate`, `document_render` | `@deepseek-ai/dsh-tool-document` | The `sdk` bundle, with the Office kit; the Web presets `standard` and `ptc` | The catalog: declared to an agent from the step after it loads an Office skill, and the calls fail with a structured error when LibreOffice Kit is not installed. |
| `present` | `@deepseek-ai/dsh-tool-present` | The `sdk` bundle; the Web presets `standard` and `cordis` | The catalog: deliveries belong to the calling session, and the cards that open a delivered file are a Web feature. |
| `cordis_inspect` | `@deepseek-ai/dsh-tool-cordis` | The `sdk` bundle; the Web presets | The catalog: "The Desktop Standard and Creator modes and the SDK profile provide one read-only runtime inspection tool." |
| `run_code` | `@deepseek-ai/dsh-tool-registry-ptc` | The row ships disabled in the base; the Web `ptc` preset mounts it | The catalog: a PTC registry exposes only `run_code` to the model and offers its other tools as a generated TypeScript SDK. |
| `plugin_manager` | `@deepseek-ai/dsh-plugin-manager/tools` | The row ships disabled in the base; the `sdk` bundle enables it; the Web presets `standard` and `cordis` | — |
| `plugin_market` | `@deepseek-ai/dsh-plugin-market/tools` | The Web Creator preset; the bundle `@deepseek-ai/dsh-experimental-plugin-market-bundle` | The bundle README: "Shipped profiles leave it disabled." |
| `list_subagent_models` | `@deepseek-ai/dsh-tool-subagent` with model discovery on | The Web presets turn discovery on for the spawn instance; the base mounts the same package without it | The catalog: "`modelDiscovery` defaults off and registers shared discovery on one instance per scope." |
| `load_workspace_dependencies` | `@deepseek-ai/dsh-tool-workspace-dependencies` | The `sdk` bundle, active only when a primary runtime is named in the environment; Desktop likewise | The `sdk` bundle patch's comment on the runtime. |
| `session_send_message` | `@deepseek-ai/dsh-tool-session-control` | The Web bundle mounts it on a disabled row; the Web Session controller activates each target | The catalog's note on the package. |
| `str_replace_editor` | `@deepseek-ai/dsh-tool-str-replace-editor` | No shipped row | Its README: "Choose it when a deployment wants the Claude-Code-style single editor tool with absolute paths; the `dsh-tool-fs` package provides the alternative `read`/`write`/`edit` suite." |
| `lsp` | `@deepseek-ai/dsh-tool-lsp` | No shipped row; a provider such as `@deepseek-ai/dsh-lsp-stdio` must be mounted beside it | The catalog: without a registered provider a query returns the structured `LSP_UNAVAILABLE` error. |
| `ralph` | `@deepseek-ai/dsh-tool-ralph` | The bundle `@deepseek-ai/dsh-experimental-ralph-bundle` | The experimental index: bounded repeated delegated tasks. |
| `change_host` | `@deepseek-ai/dsh-tool-environment` | No shipped row; the tool exists only with `allowHostSwitch: true` | Its README under `packages/experimental/tool-environment/`. |
| `enter_worktree`, `exit_worktree` | `@deepseek-ai/dsh-experimental-tool-worktree` with the `worktree` runtime | The bundle `@deepseek-ai/dsh-experimental-forge-bundle`, the GUI's "Change requests & worktrees" | The tool's README: "Web and Desktop expose these tools through Change requests & worktrees; other profiles can select this standalone bundle." |
| `stagehand_act`, `stagehand_extract`, `stagehand_navigate`, `stagehand_observe`, `stagehand_screenshot`, `stagehand_tabs` | `@deepseek-ai/dsh-experimental-browser-use-stagehand-native` | Browser use is composed per deployment: the shared service and one provider mounted together | `docs/subsystems/browser-use.md`: "The providers are experimental public npm packages and require explicit activation." |
| the Playwright browser tools; the Chrome DevTools tools | `@deepseek-ai/dsh-experimental-browser-use-playwright-mcp`, `@deepseek-ai/dsh-experimental-browser-use-chrome-devtools-mcp` | The same composition | The same page. |
| the eight `im_*` tools | `@deepseek-ai/dsh-im` | The bundle `@deepseek-ai/dsh-im-bundle`, which adds the IM core, the connector, and its Feishu/Lark and QQ platforms (`im-connector-lark`, `im-connector-qq`) | The bundle README: "Add experimental IM automation to an existing profile such as `web`." |
| webhooks | `@deepseek-ai/dsh-webhook` (delivery dispatch and session creation), `@deepseek-ai/dsh-webhook-github` (signed GitHub ingress) | The Web Host plane; the GitHub guide runs the adapter beside the Web profile's own web server | The webhook README: "Load the runtime on the Web Host plane after Agents, model defaults, agent presets, permission presets, titles, and the Workspace registry." |
| the Claude Code hook bridge; the Codex hook bridge | `@deepseek-ai/dsh-hooks-claude-code`, `@deepseek-ai/dsh-hooks-codex` | No profile named: the READMEs describe mounting the package and pointing it at the hook config | Their READMEs name no profile. |
| Claude Code mods | `@deepseek-ai/dsh-experimental-claude-code-mods` | No profile named | Its README calls the package an alpha interface-compatibility demonstration. |
| Auto review | `@deepseek-ai/dsh-experimental-auto-review` | The Web composer menu; a headless invocation selects it explicitly | Its README: "Add Auto review to a Web or headless profile." What it does is on [plugins.md](plugins.md), "A review before each tool call". |
| `subagent_oar` | `@deepseek-ai/dsh-experimental-tool-subagent-oar` | No shipped row; a deployment configures its external providers | The catalog: the tool selects among configured aliases for external providers. |

The bundles the engine ships switched off ride the optional-bundle rule: `packages/experimental/README.md` states that it decides which capabilities ship with the installation for explicit selection in the GUI plugin manager's Official group — a surface the `acp` profile has no client for.

## A tool from outside

The MCP client, `@deepseek-ai/dsh-mcp-client`, is a per-server connection plugin: "No server is enabled by default." Under this profile no client entry is written in a patch — the client of the engine names the servers itself, in the `mcpServers` of `session/new` and `session/resume`; the protocol side of that is on [acp.md](acp.md). A server's tools register under `mcp__<serverName>__<tool>`, the naming shape its README shows as `mcp__github__create_issue`; with a server configured in the session's scope, the three resource tools of the first table appear as well. Server instructions join the system prompt as literal text; MCP prompt templates, human-input elicitation, and resource subscriptions are unsupported (`docs/subsystems/mcp.md`, "Limits").

## Where it is in DSH

| Path | What it holds |
|:--|:--|
| `packages/bundle/base/cordis.patch.yml` | The rows every base-backed profile inherits, with the tool rows and the four disabled rows |
| `packages/bundle/acp-app/cordis.patch.yml` | What the ACP layer adds, and the two rows it disables |
| `apps/cli/composition.md` | The generated list of the base's rows |
| `docs/tool-catalog.md` | The generated catalog of every shipped tool's name, description, and schema |
| `docs/subsystems/tools.md` | The tool pipeline and the native and PTC registries |
| `docs/subsystems/mcp.md`, `packages/mcp/mcp-client/README.md` | The MCP client, the resource tools, and the `mcp__<server>__<tool>` naming |
| `packages/shell/tool-bash/README.md`, `packages/jobs/tool-jobs/README.md` | The bash tool and the background-job tools |
| `packages/fs/tool-fs/README.md`, `packages/fs/tool-fs-search/README.md` | The filesystem and discovery tools |
| `packages/skill/tool-skill/README.md`, `packages/todo/tool-todo/README.md`, `packages/goal/tool-goal/README.md`, `packages/plan/plan-mode/README.md` | The skill, todo, goal, and plan-mode tools |
| `packages/subagent/tool-subagent/README.md`, `packages/subagent/tool-subagent-control/README.md`, `packages/team/tool-agent-team/README.md`, `packages/workflow/tool-workflow/README.md` | The delegation tools |
| `packages/web/tool-web/README.md`, `packages/web/web-search-deepseek/README.md`, `packages/web/web-fetch-http/README.md` | The web tools and their providers |
| `packages/bundle/sdk-app/cordis.patch.yml`, `packages/bundle/web-app/cordis.patch.yml`, `packages/bundle/web-app/presets/` | The rows that mount the tools this profile does not |
| `packages/experimental/README.md` | The experimental index and the optional-bundle rule |

## How we know it holds

- `packages/bundle/base/cordis.patch.yml` and `packages/bundle/acp-app/cordis.patch.yml` name the rows: the base's tool rows, the four disabled rows, and what the ACP layer adds and switches off.
- `apps/cli/composition.md` is generated from the source and lists every row of the base patch with its package.
- `docs/tool-catalog.md` is generated by booting every shipped tool package with its default configuration and printing each tool's name, description, and schema. It covers every profile, so which tools `acp` offers follows from the rows; the catalog supplies the names, the descriptions, and the conditions stated above.
- The per-package statements are read in the packages' own READMEs and, for the experimental bundles, in `packages/experimental/README.md`.
- Read only: nothing of the engine was installed, built, or run for this page, and no `dsh` command was run.
