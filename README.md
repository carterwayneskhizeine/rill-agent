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
- Rill owns the logic that connects models, personal knowledge, tools, and tasks. It can carry out work and continue tasks after the conversation ends.
- Rill learns useful preferences and procedures from real work, so the user does not have to explain the same working habits over and over.
- Rill integrates with existing tools when they are already good at a job. It does not need to build another coding agent, note-taking app, or issue tracker to help the user with those tasks.
- Ordinary work should proceed under the user's established rules rather than require constant manual approval.

## Long-term goal: connect Rill to other products

The user can connect existing and future projects, including games, to the same personal assistant. Rill can use tools and data that those products expose through the Model Context Protocol (MCP). Other applications and agents can also use selected Rill capabilities, such as memory search, task management, and reusable Skills, without building their own personal assistant.

Each new integration gives the user another way to put their existing knowledge and experience to use. Rill can carry lessons from work on one project into later work where they apply, while keeping project-specific and private information within the user's access rules. The [integration design](docs/architecture.md#product-integrations) describes the boundary between Rill and connected products. This is a long-term goal, not a requirement to build an MCP server or support every product in the first release.

## Status

The [Rill runtime](docs/architecture.md#runtime-flow) uses Pi Durable for saved conversations, model and tool execution, and tasks. Use [`rill chat`](docs/cli.md#interactive-terminal) for a continuous terminal conversation with explicit launch-time workspace grants, a footer that fits a phone screen, optional next-message suggestions, and [trusted project instructions and Skills](docs/cli.md#project-instructions-and-skills). Use [`rill model`](docs/cli.md#independent-terminal) for a single turn, including scripts and [authorized file changes and checks](docs/cli.md#workspace-tools). Both clients share [local API keys and model reasoning settings](docs/cli.md#provider-keys-and-thinking). Both clients can call [explicitly authorized tools from one trusted local MCP server](docs/cli.md#local-mcp-tools). Ask Rill to [run several tasks in the background](docs/cli.md#worklines) and continue chatting. For example, one worker can write a small function while another plans tests. Group them under a name, inspect each result or cancel either task independently. Use [`rill task`](docs/cli.md#saved-tasks) to run saved goals, inspect the evidence and resume with fresh grants after a runtime restart. Personal memory and remote integrations remain [future work](docs/phase.md#next-capabilities).

Both clients present Rill as the same personal assistant when you change providers. See the [main conversation prompt](docs/cli.md#main-conversation-prompt).

[Rill controls each turn](docs/architecture.md#runtime-flow), including the model, permissions, budgets and final status. The runtime uses published Pi libraries and runs independently of the Pi executable and profile.

## Documentation

- [Architecture](docs/architecture.md): what the system needs to store and run.
- [Assistant behavior](docs/behavior.md): how Rill remembers, works, follows up, and learns.
- [Development roadmap](docs/phase.md): the harness, interactive terminal, and later work.
- [Evaluation](docs/evaluation.md): how to measure whether the assistant is actually useful.
- [Glossary](docs/glossary.md): terms used in the design.
- [References](docs/reference/README.md): books, research, and existing products worth studying.
- [Contributor instructions](AGENTS.md): how to work on this repository.
- [Engineering practices](docs/engineering.md): how to maintain and verify the assistant.
- [Postmortems](postmortem/README.md): observed failures, fixes, and regression tests.

[MIT License](LICENSE)
