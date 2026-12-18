# rill-agent

Rill is a personal AI coding environment built on [Pi](https://docs.pi.dev/latest). It runs in Pi’s own terminal user interface (TUI) on one machine. A single Pi package combines extensions and Skills to help you investigate bugs, verify changes, and reuse what worked in later sessions.

**Project status** — This repository contains the design and acceptance plan. There is no Rill package to install yet.

## What Rill learns from a fix

Suppose a project’s default test command passes even when the CSV importer is broken. The importer has a separate integration suite that needs generated fixtures.

1. Ask Rill to fix the importer. It finds the fixture setup, reproduces the failure, changes the code, and shows that the affected test now passes.
2. Rill automatically saves the verified procedure as a project Skill. The Skill explains when the extra setup matters and how to tell whether the importer tests actually ran.
3. Open a fresh Pi session for another import bug without explaining the setup again. Rill checks the Skill against the current project, runs the relevant tests, and reports the result. You can inspect or correct what it learned.

## Scope

Rill is for one developer’s daily work over time. It is also a way to study agent harness design and build a portfolio of engineering decisions backed by repeatable comparisons with unmodified Pi.

The [roadmap](docs/phase.md) leaves the interface to Pi. It excludes a custom TUI, web and native apps, user accounts, device pairing, and remote control of other machines.

## Read the design

- [Architecture](docs/architecture.md) explains what belongs in Pi, an extension, or a Skill.
- [Behavior](docs/behavior.md) covers coding, permissions, learning, and recovery.
- [Roadmap and acceptance](docs/phase.md) describes what to build and how to check each phase.
- [Evaluation](docs/evaluation.md) explains how to measure improvements from the first task.
- [Glossary](docs/glossary.md) defines the terms used in the design.
- [References](docs/reference/README.md) identifies upstream features and candidate packages. The [project guide](AGENTS.md) covers work in this repository.
