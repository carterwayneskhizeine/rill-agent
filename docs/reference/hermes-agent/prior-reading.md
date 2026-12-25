# Hermes Agent

> Historical source reading for [Hermes Agent](https://github.com/NousResearch/hermes-agent), written for an earlier research project. The dates, source paths, and measurements below refer to the original reading, not a new check; Rill has not repeated them. The design described is the earlier project's, not a Rill requirement.

> What the earlier project takes from hermes-agent: the review it runs after a turn, and the curator that moves skills along a lifecycle. Read in the clone on 2026-11-27 at the latest head; paths are relative to the root of the `hermes-agent` repository. Paths under the agent's home (`~/.hermes/...`) are where the running agent keeps its state, not files in the repository. The design the two pages serve is in the earlier project's agent runtime design, sections 1 and 2.

## What the earlier project uses

hermes-agent is a Python agent application with several surfaces — a terminal interface, a gateway that serves chat platforms, and a desktop application — and a loop that improves itself after the turn ends: it saves what it learned to memory, and it changes the skills it worked under. Two parts of that loop answer the earlier project's Phase 1 tickets 10 and 11.

| Part of the earlier project's design | What it takes from hermes-agent | Page |
|:--|:--|:--|
| The automatic review after each task (the earlier project's Phase 1, ticket 10) | The review that runs after a turn: what starts it, the model it runs on, the tools it may call, what it writes, and where a write waits for a person | [background-review.md](background-review.md) |
| Automatic skill archiving (the earlier project's Phase 1, ticket 11) | The curator: what counts as a use of a skill, which skills it manages, the states and thresholds, archiving and restoring, and the ledger and snapshot behind an undo | [curator.md](curator.md) |

The two parts meet at one marker. The review runs under the `background_review` write origin, and a skill it creates is recorded `created_by: "agent"`; that record is what puts the skill under the curator's management ([background-review.md](background-review.md), "What it writes"; [curator.md](curator.md), "Which skills it manages").

Both pages state where the source does something that the earlier project's agent runtime design does not say. The design is the earlier project's own; it is not changed here.

## What the earlier project did not adopt

The earlier project takes no code from hermes-agent: its own code imports nothing from another project's package (the earlier project's architecture document, "Decoupling"). The mechanisms above are read and rebuilt. Not taken:

- **Its terminal interface** — the `hermes` CLI and its TUI; the earlier project's interface is orca's own desktop and mobile apps in the earlier project's Phase 1 and its own screens in the shells after (the earlier project's architecture document, "Clients and transport").
- **Its gateway** — the process that serves the chat platforms; the earlier project's gateway fronts orca's runtime server, which drives DSH over the Agent Client Protocol (the earlier project's architecture document, "Gateway and engine inside the container").
- **Its desktop application** — the earlier project's desktop client is the earlier project's Phase 2.
- **Skill loading** — the resident index, the description cap and the unpaginated body are recorded in the earlier project's marks document, "Practice provenance"; they are engine behaviour in the earlier project, not the earlier project's own code (the earlier project's architecture document, "Governance, agent runtime, and the knowledge base").
- **Session memory** — the two bounded stores, their character budgets, and the frozen injection snapshot. The earlier project's long-term memory is orca's bot memory, which the earlier project builds around (the earlier project's agent runtime design section 3), and that section lists what it keeps from hermes-agent; the review page covers only what the review writes into those stores.
- **Delegation** — the self-contained brief, the structured result and the power limits. Delegation is an engine capability in the earlier project, and the earlier project builds nothing on top of it in its Phase 1.
- **Profile isolation** — one home directory and one set of credentials per profile. The earlier project isolates a user with a container (the earlier project's architecture document, "User environment").
- **Budgets** — the chain-total budget model, the root cap sized to leave room for area files, the checker that reads its cap from the runtime source, and the rule that a ceiling is shrunk, never raised. These shaped the earlier project's own documents and checker (the earlier project's marks document, "Practice provenance"); they are not product code and have no page here.

## Licence

MIT (`LICENSE`), Copyright (c) 2025 Nous Research. Permission is granted to use, copy, modify, merge, publish, distribute, sublicense and sell the software, provided the copyright notice and the permission notice are kept in copies or substantial portions of it. The software comes with no warranty. The permission covers taking the code; nothing in this folder is copied into the earlier project.

## Where it is in hermes-agent

| Path | What it holds |
|:--|:--|
| `LICENSE` | The MIT licence and its copyright line |
| `agent/background_review.py`, `agent/review_idle_queue.py`, `agent/review_signals.py` | The review after a turn ([background-review.md](background-review.md)) |
| `agent/curator.py`, `agent/curator_backup.py` | The skill curator and its snapshots ([curator.md](curator.md)) |
| `tools/skill_usage.py`, `tools/skill_ledger.py` | The usage record, the lifecycle states and the audit ledger |
| `hermes_cli/curator.py`, `hermes_cli/config_defaults.py` | The curator's commands, and the defaults of both parts |

Each page lists the rest of its own paths.

## How we know it holds

Read in hermes-agent's source on 2026-11-27, at the latest head of its default branch. No check in the earlier project's phase plan proves a hermes-agent fact, so every statement in this folder was read in the files the pages name; nothing here was run.
