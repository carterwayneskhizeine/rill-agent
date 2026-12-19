# rill-agent

How do you keep an assistant's memory and working habits when you change model providers? How do you find out what it did while you were away, or see which of several tasks needs your attention?

Rill is an open-source personal assistant project inspired by [Dot's approach to ongoing work](docs/reference/openai/README.md#2-dot-a-personal-assistant-that-follows-up). The goal is an assistant that follows up over time and keeps its memory and interaction preferences in files you control, so you can take them to another setup without keeping the old provider account. The activity view lets you check what happened earlier and follow several tasks as they progress. Coding is one use alongside work such as reviewing files and following up on practical tasks.

## A proposed first experience

Ask Rill to list the largest folders in a sample workspace without deleting anything. Save a preference for short results with links, then ask it to compare two checklists. Keep using the main conversation while both tasks run.

When you return, open Activity to see which task finished and which needs attention. Follow the disk report link to check what was scanned. If the scan was interrupted before Rill could verify the result, open the task to see where it stopped and give a narrower instruction before continuing. Later, start with a different model provider and the same memory files. The new session uses the saved reporting preference without an old account or conversation.

## Repository status

The repository contains design documents, research notes, and documentation checks. There is no runnable Rill assistant. The [first-release proposal and its acceptance checks](docs/phase.md) are open for review.

## Read the design

- [Architecture](docs/architecture.md) covers the records the user controls and what a new setup needs.
- [Behavior](docs/behavior.md) covers memory use, activity, authorization, and recovery.
- [Roadmap and acceptance](docs/phase.md) sets out the proposed first release and later exploration.
- [Evaluation](docs/evaluation.md) describes how to document and check results.
- [Glossary](docs/glossary.md) defines terms used across the design.
- [References](docs/reference/README.md) collects product observations and technical candidates. The [project guide](AGENTS.md) covers work in this repository.
