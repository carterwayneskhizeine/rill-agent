# An approved memory lookup blocked ordinary tools

## Date, affected version and status

Observed 2026-12-31 in the Phase 4 Step 1.2b memory worker on main after `50c1c42`; the package version stayed `26.1227.1`. Status: resolved for the synthetic and live checks below.

## What happened

After the owner approved a scope, Rill could retrieve the memory record, but any non-memory tool called later in the same turn was blocked with “A memory lookup is still in progress” or the denial message. The model could not use a file, Bash, search or MCP tool in the same turn after an authorized preference lookup. The opposite failure, letting a denied lookup fall back to shell searches, had been fixed in [018](018-memory-fallback.md).

## Cause

The first tool-gate fix treated every non-memory tool in a turn containing a memory call as a fallback attempt. It did not read the memory call's result status. An authorized or completed lookup therefore kept blocking unrelated tools.

## Fix or next step

The [worker](../packages/midi/worker.ts) now reads the memory call/result pairs since the newest user input and resolves their status live. A non-memory tool is blocked only while a memory call has no result yet, or when the latest memory outcome is denied or blocked. After an authorized lookup finishes, ordinary tools run in the same turn. Pending proposals also allow ordinary work. Missing or partial sources do not block unrelated tools.

## Verification

`node --test packages/cli/test/memory-roam.test.ts`, test “Midi memory authorization gates ordinary tools and still lets an approved lookup continue”, verifies denied lookup with blocked `probe_read`, approved search and repeated reads followed by `probe_read`, a parallel memory/ordinary call waiting, revocation, a pending proposal with `probe_read`, and restart. The live synthetic Midi session returned cited preferences after approval. Production main chat and real personal data were not tested. The gate remains an application-layer control, not isolation from arbitrary shell code.

## Lesson

A tool gate must distinguish a lookup in progress, a denial or blocked store, an authorized finished lookup, a missing or partial source, and a pending proposal. Test ordinary tool use after approval, not only after denial.
