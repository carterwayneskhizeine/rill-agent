# The approval plugin in OpenMausBot

> Historical source reading for [OpenMausBot](https://github.com/milind-soni/OpenMausBot), written for an earlier research project. The dates, source paths, and measurements below refer to the original reading, not a new check; Rill has not repeated them. The design described is the earlier project's, not a Rill requirement.

> What the earlier project takes from OpenMausBot's plugin for the engine: a plugin that is one file, written by the client and loaded with a patch, which changes a session's permissions from inside the engine and reviews requests with the model. Read in the clone on 2026-11-27 at the latest head; paths are relative to the root of the `OpenMausBot` repository. The plugin mechanisms it relies on are in [docs/reference/deepseek-harness/plugins.md](../deepseek-harness/plugins.md).

## What the earlier project uses

- **A plugin as one file** — no package and no install: the client writes a module file and names it in a patch it passes to the engine at start.
- **A plugin that acts on a session** — it changes the permissions of every session that starts, and answers one kind of approval request without asking a person.
- **A model call from inside the engine**, on the session's own provider and model.

The earlier project's containers run the engine with full access: nothing is sandboxed and nothing is asked ([home-directory.md](../deepseek-harness/home-directory.md), "Permission"). So the plugin itself is not taken. What it shows is how a plugin is loaded, how it acts on a session, and how it calls the model on the user's own key.

## How it is loaded

Before each launch the client reads the installed engine's `--version`. From the first engine release that lets a plugin register a directory the session may write — a threshold of the client's own, `MIN_APPROVAL_VERSION` in `server/drivers/acp/deepseek.ts` — it adds one `--patch` overlay to the command. An older or unknown release starts the plain `acp` profile.

The overlay is one of two patch files in the client's data folder, chosen by the approval level of the turn:

| Turn's approval level | Patch file | Plugin setting |
|:--|:--|:--|
| A request to leave the sandbox is approved by a review | `approval-review.patch.yml` | `review: true` |
| Any other level | `approval-sandbox.patch.yml` | `review: false` |

Each file holds one `insert` row: `id` `openmausbot-approval-preset`, `name` set to the path of the plugin file, and a `config` of `review` and the client's data directory ([plugins.md](../deepseek-harness/plugins.md), "A plugin as one file"). The plugin file and the patch files are written when their content differs from what is on disk, and left alone otherwise.

## What the plugin does

It is an ES module with `name`, `inject`, and `apply(ctx, config)` ([plugins.md](../deepseek-harness/plugins.md), "A plugin module"), and it waits for four services: `approval`, `llm`, `permissionPresets`, and `sandboxPolicy`.

- **On every agent that starts**, except a subagent's, it sets the session's permission preset to `workspace-write` when it is not that already, and registers the bot's memory directory as one the session may write. The registration lasts for the process only: the engine keeps the session's working directory across a resume, but a new process registers its own.
- **With review on, first in line for each approval request.** When the reason says the agent asks to leave the sandbox, the plugin reviews the call itself. An allow answers `allowed-once`, for that call alone. A denial, a failed review, or any other reason passes the request on to the next listener, which asks the person.

## How the review is made

- **What the model is given** — the environment: the working directory, the sandbox, and the directories the session may write; every instruction the person gave in the session, in order; and the pending call with its arguments, the access it asks for, and the reason the agent gave.
- **How it is called** — `ctx.llm.stream` with the session's own provider and model, the policy as the system prompt, and temperature 0. The answer must be one JSON object and nothing else.
- **What the policy decides** — an action is low, medium, or high risk by what it does, never by the tool's name or the agent's wording. Low is allowed. Medium is allowed only when a person's instruction names the action, its target, and its scope. High — credentials or private data sent out — is always denied. The reason the agent gave is a fact and authorizes nothing, and anything ambiguous is denied.
- **Where the policy comes from** — the plugin says it is adapted from the engine, which ships its own review bundle ([plugins.md](../deepseek-harness/plugins.md), "A review before each tool call").

## What the earlier project takes, and when

- **The test plugin of the first executable check** is installed in the engine's profile, as the earlier project's Phase 1 list says (the earlier project's phase plan); a file loaded by a patch is the other form the engine takes, and the smaller one.
- **The review after each task** is the earlier project's own code that runs in the user's container, on the user's own model key, and cannot write files directly (the earlier project's phase plan, ticket 10; the earlier project's agent runtime design, §1). OpenMausBot makes a model call without tools in two ways, to be weighed when that ticket starts: a plugin's `ctx.llm.stream`, as here, and a separate engine session with no MCP servers, which fails closed on any tool call or request (`server/drivers/acp/background-text.ts`).
- **Approvals, when they return as plugins** (the earlier project's architecture document, "Governance, agent runtime, and the knowledge base"), have a working example here.

## Where it is in OpenMausBot

| Path | What it holds |
|:--|:--|
| `server/drivers/acp/dsh-approval-plugin.ts` | The plugin module, kept as a string, and the review policy |
| `server/drivers/acp/dsh-approval-plugin.test.ts` | The plugin's tests: the permissions of a session that starts, and which requests reach the review |
| `server/drivers/acp/deepseek.ts` | The version threshold, the two patch files, and the `--patch` argument |
| `server/drivers/acp/deepseek.test.ts` | "DeepSeek approval patch": when the overlay is added, and that changed files are replaced |
| `docs/approval-levels.md` | The approval levels, and the row that says what each does on the engine |

## How we know it holds

The plugin, its patch files, and the version threshold are read in the source and in the tests, on 2026-11-27. The engine interfaces the plugin uses are read in the engine's source at its latest head ([plugins.md](../deepseek-harness/plugins.md), "What a plugin can reach inside the engine"). None of it has been run by the earlier project: the first executable check is where a plugin is used behind the Agent Client Protocol for the first time (the earlier project's phase plan).
