# Rill

Rill is an open-source personal AI assistant for work and daily life. The project aims to help one person over time and carry forward what it learns.

The project is for people who want to own their assistant rather than depend on one model provider's account, memory system, or agent runtime. Rill keeps personal data and its own working records on storage the user controls. The user can change model providers, extend the assistant, or move their data to another application.

## What Rill is for

A person should be able to talk to the same assistant about different parts of life without introducing themselves again whenever they change the subject.

For example, they might spend a day with Rill as follows:

- Discuss their personal circumstances, past decisions, finances, and plans using records they have chosen to share.
- Plan a job search using their project history, portfolio, résumé, and current goals.
- Explore a new software idea, write its design, delegate a coding task to an existing coding agent, and review the changes.
- Follow a project's issue tracker while working on something else. Hear from Rill when a change matters.
- Ask what happened in AI research today, discuss an article, and plan which technical book to read next.
- Look for somewhere to eat, keep track of meals and exercise, and talk through personal relationships and decisions.

The same assistant can connect relevant information across these requests. It should remember that a résumé describes past work, for example, and use that history when helping plan a new portfolio. It should not assume that every old record is accurate today.

These are intended uses, not a list of integrations that already exist. No one needs to implement every example to get a useful personal assistant.

## What makes Rill different

- Personal knowledge accumulates instead of belonging to a single provider's conversation history. The user can inspect, correct, delete, and back up that knowledge.
- Rill defines its own assistant identity, personal knowledge, learning and work habits. Rill extends Pi's terminal libraries for project work and Pi Roam for an always-on personal assistant.
- Rill learns useful preferences and procedures from real work, so the user does not have to explain the same working habits over and over.
- Rill integrates with existing tools when they are already good at a job. In Midi Rill the owner talks to one personal assistant, not a collection of coding agents or a required coordination workspace. Rill can delegate professional work, follow its progress and bring the verified result back to the conversation. It does not need to build another coding agent, note-taking app, or issue tracker.
- Ordinary work should proceed under the user's established rules rather than require constant manual approval.

## Product scope

Rill is a personal assistant that keeps working independently of the user's device. The [product roadmap](docs/phase.md#product-capabilities) defines the capabilities needed to reach that experience: durable work and Activity, external agents, proactive follow-ups, personal memory and automatic learning, browser automation, authorized remote computers, shared access from web, desktop, mobile and Telegram, and usable deliverables.

Rill maintains two complementary products: **Rill CLI**, the customized Pi-based [terminal](docs/cli.md) for work in a local project, and **Midi Rill**, the always-on personal assistant built on [Pi Roam](https://pi.dev/roam) on the owner's infrastructure. Both present the same Rill assistant, with future [cross-interface continuity](docs/phase.md#phase-4--personal-memory-and-learning). The [target architecture](docs/architecture.md#target-architecture) explains how both use upstream components and Rill-specific behavior. Existing MCP tools and Skills can help the assistant work with the owner's projects. A general-purpose integration platform is not part of the current roadmap.

## Status

The [global terminal command](docs/phase.md#global-terminal-command-and-permission-modes-complete) starts chat in the current project, and [permission modes](docs/cli.md#permission-modes) provide Ask for approval, Approve for me, Full Access and Read Only. The terminal remains a supported part of Rill, not a temporary predecessor.

In chat, try `@README.md Explain this project`, save a name with `/name Project tour` and return with `/resume tour`. Use `/settings` to review access and `/help` for the [command list](docs/cli.md#interactive-terminal).

The [Rill terminal](docs/architecture.md#runtime-flow) has two explicit run modes. Plain `rill`, [`rill chat`](docs/cli.md#interactive-terminal) and [`rill model`](docs/cli.md#independent-terminal) run locally in the current process with Pi agent-core and native Pi JSONL sessions under `~/.rill/sessions`; they need no daemon, never open the Durable database or socket, and keep the workspace's most recent local session. The [explicit app server daemon](docs/cli.md#app-server-daemon) (`rill app-server daemon start|status|restart|stop`) provides Durable saved conversations for `--daemon`, background tasks, worklines and cross-client work; it never starts implicitly. Use `rill chat` for a continuous terminal conversation with explicit launch grants or a permission mode, a footer that fits a phone screen, optional next-message suggestions, and [trusted project instructions and Skills](docs/cli.md#project-instructions-and-skills). Use `rill model` for a single turn, including scripts and [authorized file changes and checks](docs/cli.md#workspace-tools). Both clients and modes share [local API keys and model reasoning settings](docs/cli.md#provider-keys-and-thinking) and can call [explicitly authorized tools from one trusted local MCP server](docs/cli.md#local-mcp-tools). In daemon mode, ask Rill to [run several tasks in the background](docs/cli.md#worklines) and continue chatting; group workers under a name, inspect each result or cancel either independently, and use [`rill task`](docs/cli.md#saved-tasks) with the running app server to inspect evidence and resume with fresh grants after a restart. The [remaining product capabilities](docs/phase.md#product-capabilities) are planned, not claims of currently implemented features.

Both clients present Rill as the same personal assistant when you change providers. See the [main conversation prompt](docs/cli.md#main-conversation-prompt). Midi Rill has a working Roam host and a designated main conversation. The next product work is [main conversation behavior, memory, learning and proactive service](docs/phase.md#phase-4--personal-memory-and-learning).

[The terminal controls each turn](docs/architecture.md#runtime-flow), including the model, permissions, budgets and final status. Both run modes use published Pi libraries and run independently of the Pi executable and profile.

## Documentation

- [Architecture](docs/architecture.md): what the system needs to store and run.
- [Assistant behavior](docs/behavior.md): how Rill remembers, works, follows up, and learns.
- [Development roadmap](docs/phase.md): Midi Rill, terminal development, shared personal memory and cross-interface continuity.
- [Evaluation](docs/evaluation.md): how to measure whether the assistant is actually useful.
- [Glossary](docs/glossary.md): terms used in the design.
- [References](docs/reference/README.md): books, research, and existing products worth studying.
- [Contributor instructions](AGENTS.md): how to work on this repository.
- [Engineering practices](docs/engineering.md): how to maintain and verify the assistant.
- [Postmortems](postmortem/README.md): observed failures, fixes, and regression tests.

[MIT License](LICENSE)
