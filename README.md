# rill-agent

In Rill's planned desktop app, open a project and ask the main agent to fix a failing test. Rill reads the project instructions, makes the change in the selected workspace, and runs the checks it is allowed to run. From the task, you can open the changed files, see which checks passed or failed, and answer any question that needs your decision.

Rill is a self-hosted personal AI assistant designed for one person to use over time. Like [Dot](docs/reference/openai/README.md), the main agent remembers relevant work, follows up on ongoing tasks, and acts within the permissions you give it. The desktop app takes its cues from [Orca](docs/reference/orca/README.md) and organizes sessions by project and workspace. Each task shows where it runs, its progress, what it produced, and what still needs your attention.

Personal development and programming across your own devices come first. You work from the desktop, choose where a project runs, and later pick up the same task from your phone. You can create project bots for recurring responsibilities and let Rill learn reusable procedures from finished work. Longer term, Model Context Protocol (MCP) integrations could let Rill arrange a ride through Amap or place a McDonald's order, subject to the [rules for authorizing transactions](docs/behavior.md#act-under-standing-rules).

Rill is also a hands-on way to study how an agent harness works and a portfolio project for demonstrating engineering decisions and their results.

## Design and acceptance

This repository contains the design. The workflow above is the intended experience.

- [Architecture](docs/architecture.md) covers the embedded Pi SDK, where work runs, and how devices and bots fit together.
- [Behavior](docs/behavior.md) explains when Rill acts, asks, remembers a preference, or learns a Skill.
- [Roadmap and acceptance](docs/phase.md) sets out what each phase must demonstrate before it is complete.
- [References](docs/reference/README.md) records what Rill draws from other projects. The [project guide](AGENTS.md) explains how to work in this repository.
