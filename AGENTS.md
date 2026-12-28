# rill-agent — Agent Guide (AGENTS.md)

Entry point for AI coding agents working in this repository (including Claude Code and Codex) and for developers. This file is the hub: global rules live here, and the table at the end says which document to read before each kind of change. `scripts/check` caps this file and the instruction chain; the caps live there. Long form goes in `docs/`, do not bloat the hub.

## What rill-agent is

The personal assistant project and repository status are in [README.md](README.md). The system design proposal is in [docs/architecture.md](docs/architecture.md).

## Invariants (the lens for reviewing every change)

1. **English is the working language, in plain words.** Names are ordinary engineering words or established technical terms, each in its usual sense. **Never coin a name — no strange word or phrase that only an AI understands and that exists nowhere in real code or engineering practice.** Where no term fits, describe the thing in a short phrase. Words with a meaning specific to this repository are in [docs/glossary.md](docs/glossary.md) — one concept, one word.
2. **Choices are the owner's.** The owner decides which proposed designs and technologies the project adopts. A session corrects a description, fills in a detail, fixes an error — and never changes a choice inside a task. It proposes; the owner decides (the workflow rules below say how), and the document is then rewritten to match. The reference index is [docs/reference/README.md](docs/reference/README.md).
3. **Write product code only for roadmap steps or tickets the owner has accepted** ([docs/phase.md](docs/phase.md)).
4. **A design document states the target, in the present tense.** It describes what is, as if it had always been that way. When something changes, rewrite the document in place and leave nothing behind: no stale promise, no ruling note, no dated correction, no cancelled-decision record. The git log is the design history, and the commit message is where a change is explained. [Postmortems](postmortem/README.md) deliberately preserve the history of observed failures; they are evidence, not current design rules.
5. **Single source of truth**: the README owns the product definition until the owner designates a WhiteNote baseline. If the owner designates one, link it from the README and keep the two aligned. Do not create or edit an external document without permission.
6. **One home per fact**: state a fact once, in one document, and link to it. Do not restate a table in prose, a section in two files, or the same rule in three places. Duplication is a defect, not redundancy.
7. **AI agent sessions and the owner maintain this repository together for the long term.** Clarity outranks momentum: never build on a design that has stopped fitting — put it to the owner instead (the workflow rule below).
8. **A sentence must stand on its own.** Write for a reader who has only that sentence: name the actor, the action and the outcome, spell out the premise the sentence leans on, and match the depth to what that reader already knows — assume no knowledge they have not got, and leave out no part of the answer to make it short. "The old cache overwrote the newer entry, so the newer entry was never stored; the redundant cache is gone, so the last save is stored" — not "the race condition is fixed and the cache invalidation is optimized". A dangling pronoun, a shorthand that exists only inside this repository or inside the conversation that produced the text, and an unstated premise are defects in the writing. The rule holds wherever the words are written for someone who is not the author: a reply to the owner, a commit or pull request body, a document, and a rule distilled from a conversation for an agent that will run without it.
9. **Prefer existing libraries to new implementations.** Before writing a reusable mechanism, check the public APIs of existing dependencies and available npm packages, especially `@earendil-works/*`. If a maintained package meets the requirements, use it directly rather than copying or reimplementing its functionality. Write custom code for Rill-specific behavior or gaps that existing packages cannot meet; explain the reason for any exception. Introducing a new dependency follows invariant 2.

## Workflow rules

- **Commits.** One commit, one goal — on `main` directly or through a pull request, from the main checkout or a worktree (sessions may run in parallel). Subject and body are **English** (invariant 1), and the subject uses the prefixes `docs:` / `chore:` / `feat:` / `refactor:`; a one-line correction from the owner is marked in the subject as `(the owner: …)` to preserve the decision trail. The body states what was run and, explicitly, what was **not** run ("Not run" must be listed, never omitted), why the change was made, and the SHA the check was validated against — a check run on a stale baseline does not count as verified. After committing, run `git show --stat HEAD` and confirm it lists only your files; a non-expected file means the baseline was stale — stop and rebase, never force-push.
- **Pull requests.** The commits of a pull request land on `main` as they were written: fast-forwarded when the branch is current, rebased through GitHub when it is behind without a conflict, and merged with both sides kept only where a conflict must be resolved by hand. Never squash — each commit's body is the record of what was run and not run — and never force-push. `bash scripts/check` runs on what will land, not only on the branch. The remote branch is deleted after the merge, and an issue that asked for the work is closed last. When the owner has authorized merging, a pull request that changes documents only is merged by the session that has reviewed it — every check passed, each criterion of its issue or description met — which closes the issue and tells the owner. A pull request that changes code or a script, or that misses anything, waits for the owner's word.
- **Before starting work, run `git fetch && git log --oneline HEAD..origin/main` when both the checkout and its upstream exist; in a new local repository, check `git status --short --branch` instead** — other agent sessions work on this repository in parallel, and editing from a stale baseline manufactures conflicts.
- **Propose, do not work around** (invariant 7). When the next change would rest on a module or document that has outgrown its design, a third copy of one piece of logic, a dependency or stack choice that no longer fits what the product is, or a workaround, stop and put the refactor or stack change to the owner — proposing is the session's job, deciding is the owner's. A proposal states the pain with evidence, 2–3 options with their costs, and what stays unchanged. A landed refactor is its own commits under `refactor:`, behaviour-preserving, with the tests that pin the behaviour run before and after.
- **Version numbers.** The package version uses the date form `YY.MMDD.N`; [engineering](docs/engineering.md#version-numbers) states when it changes.
- **Prevent repeat failures.** Before investigating a bug or changing behavior, search [postmortem/](postmortem/README.md) for related incidents. Reproduce a reported failure where possible, verify the fix through the entry point in use, and record meaningful failures and their verification there. Follow the [engineering guide](docs/engineering.md) for shared logic, persistent state, scheduling, and performance.
- **A change ripples by search, not by memory.** Before committing a change to a design statement or a mechanism, search the whole repository for the old vocabulary — terms, identifiers, package names — and account for every hit: updated, or left on purpose. The commit body lists the terms searched.
- **No version pins.** Nothing is pinned anywhere: the projects in the pool are read at the latest head of their clone, and the reading date is the only record; the product pins no CI toolchain and commits no dependency lockfile. Record the reading date and public source in [docs/reference/README.md](docs/reference/README.md).
- After editing documentation, run `bash scripts/check` (instruction-chain size and link checks) before committing.
- **Only the injected instruction chain is capped.** `AGENTS.md` and `CLAUDE.md` enter an agent's context on every turn, so the binding limit is the total of the project instruction chain, with the root file leaving room for the area files added later. Everything under `docs/` and `postmortem/`, plus `README.md`, is read on demand and carries **no ceiling** — a long page costs the reader who opened it, not every turn. Caps are read from `origin/main`, so raising one takes two commits (one that changes only the number); subtract before raising, and record the reason in the commit body.
- **Weekly review**: one session a week reviews the week's commits and relevant [postmortems](postmortem/README.md). Record meaningful incidents there and put lasting rules or preventive checks in the documents or tests that own them.

## Plain-language check

The rule applies to chat replies, review comments, commits, error messages and documents. Use the user's language in conversation; use English in this repository. Keep an established technical term when it helps someone find the code or the setting. Otherwise say what the person can see or do. Do not invent a product term for an ordinary operation.

- Write “After the phone reconnects, it asks for events newer than the last one it received” rather than “The client hydrates the event fabric.”
- Write “Rill wrote the checklist in the project folder” rather than “The workflow cleared the human-in-the-loop boundary.”
- Before sending, check that the reader can tell what changed, how it was checked, and what still needs a decision.

## What to read before each kind of change

| Work | Read first |
|:--|:--|
| Bug, behavior change, persistence, scheduling, or performance | [Postmortems](postmortem/README.md) (search related incidents), [engineering](docs/engineering.md), [evaluation](docs/evaluation.md) |
| Any ticket, completion criterion, phase, or manual test by the owner | `docs/phase.md` |
| Proposed system design and open technical choices | `docs/architecture.md` |
| Changing a choice (engine, database, framework, isolation, …) | Invariant 2 above — the owner decides |
| Changing how Rill uses memory, acts, or reports progress | [docs/behavior.md](docs/behavior.md) |
| Studying another tool or product | [docs/reference/README.md](docs/reference/README.md) |
| Naming anything, or checking what a word means here | `docs/glossary.md` |
| Changing the product definition or README | Invariants 4 and 5 |
