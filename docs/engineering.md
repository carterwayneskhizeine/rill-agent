# Engineering practices

These practices govern development of the planned assistant. They do not add features to the [first-release scope](phase.md). Follow [AGENTS.md](../AGENTS.md) for decisions and repository workflow.

## Version numbers

The package manifest carries a date version in the form `YY.MMDD.N`, such as `26.1227.1`: the two-digit year, the month and day, and the release number for that day starting at 1. The terminal brand line prefixes it with `v`. The first release on a day uses 1, a later release that day increments it, and commits or internal builds between releases do not change it.

## Keep the code easy to change

- Start by locating the existing code responsible for the behavior. Check the [Roam architecture](architecture.md#target-architecture) or, for the existing terminal, its [implementation boundaries](architecture.md#implementation-boundaries) before adding a library. Prefer the public APIs of published packages.
- Keep one implementation of a shared rule, particularly task status, memory validity, budgets, and permissions. Different callers can use the same operation instead of each recalculating the result. Avoid introducing a framework just to reuse a few lines.
- Keep ordinary work in ordinary code. A prompt can help a model choose what to do; it cannot enforce a database transaction, a task deadline, or a spending limit. Use code for operations whose correctness can be checked without inference.
- Prefer a small, testable CLI command or function for a reusable procedure. A Skill explains when and how to use it; the executable part is independently testable. Use the same permission checks for actions requested through Skills and direct tool calls.
- Keep code changes narrow. If the same mechanism needs another workaround or a second owner, follow the existing refactor proposal rule in [AGENTS.md](../AGENTS.md) rather than extending a broken design.

## Persisted state and recovery

- Changes to stored formats and SQLite schemas include a migration for existing data, not only updated creation code. Test both a clean store and reopening an older copy containing records. Preserve records on interruption and migration failure; do not silence an unexpected database error or delete the database to make a test pass.
- Persistent records, indexes, caches, and session history have different jobs. Identify the authority for a value and all readers before changing the writer. Verify an old snapshot cannot overwrite a newer revision or restore a removed record.
- Task state transitions that must happen together belong in one transaction where the store supports it. An effect outside that transaction, such as writing a file, needs an independent check before a task is retried. Process exit, reconnect, and task completion are distinct events; verify the requested outcome before reporting completion.

## Scheduling and repeated work

- Use the existing durable task or scheduling interface for persistent work. One task has one owner of its next run and cancellation state. Do not add independent timers that mutate the same records. A timer wakes a worker; a timer is not the durable task record.
- Cancel timers and outstanding work when their owner stops. Do not overlap runs of the same scheduled action. Failed work backs off so that one failing task cannot starve unrelated work. Test due work, cancellation, crashes, restarts, duplicate delivery, and two tasks acting on related state.
- Distinguish repeated results from progress before treating a tool loop as stuck. Track the tool, inputs and meaningful outcomes rather than incidental timing or repeated stream events. Honor any user-specified call, time or cost budget even when progress continues. Choose limits from observed work, not Alma's constants.
- Prefer events or the next due deadline to frequent polling when the interface supports them. If polling is necessary, check cheap eligibility conditions before reading files or calling services. Reuse an unchanged result and avoid repeated reads of the same growing transcript. A state change, not elapsed time alone, justifies a progress message.

## Verify what users experience

Read related [postmortems](../postmortem/README.md) before investigating or changing behavior. Reproduce the failure before fixing it when possible. Add a regression test that fails on the old behavior and passes on the change, and exercise the actual launcher and connected components; a unit test can pass while runtime wiring is missing. For model-dependent behavior, distinguish scripted-provider tests from live model tests and inspect both the input and final saved reply. For a fix to one turn, test the following turns too.

For a performance complaint, establish a baseline with a representative workload and record the environment. Measure latency, token use, idle CPU and memory, and repeated file or database work as relevant. Use the same workload after the change, and check that the useful result remains equivalent. Do not add a profiler service, caching layer, or a new dependency without demonstrated need.

Before reporting a change complete, run the relevant checks through the expected entry point. List what ran, what failed, and what did not run according to [evaluation](evaluation.md#reporting-results). Keep the original test evidence separate from the assistant's claim of success. For an authorized release, verify the artifact or deployed behavior independently of a successful build or push. Rill has no automatic release-on-every-change policy.

## Learn from failures

Record a meaningful incident in [postmortem/](../postmortem/README.md). The report is historical evidence; current rules belong in the owning document, and repeatable prevention belongs in tests or checks. Do not turn the incident archive into a giant prompt. Search it when the task calls for it.

These practices adapt the [Alma engineering study](reference/alma/README.md#engineering-practices-from-incident-reports), not Alma's architecture, release automation, or technology stack.
