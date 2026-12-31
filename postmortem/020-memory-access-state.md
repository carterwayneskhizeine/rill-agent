# A provider change left a denial answer in the active context

## Date, affected version and status

Observed 2026-12-31 during the synthetic Midi acceptance on the Step 1.2b working tree after `50c1c42`; package version `26.1227.1`. Status: resolved for the tested provider change and reload cases.

## What happened

The owner switched one Midi session from direct DeepSeek to OpenCode Go. The session had a grant only for the old provider, so the first lookup was correctly denied. After the owner approved the new provider and scope in Memory, the next model request still answered that memory access was denied and did not call `memory_search`. A plugin reload also cleared in-memory grants, which correctly required reapproval, but the earlier denial answer in the conversation history made the model believe access was still refused after approval.

## Cause

The worker revalidated historical memory results against the new provider, but did not tell the model the current authorization state. The previous assistant denial message remained in the outgoing conversation and looked current. The memory instruction also had no statement that a resolved approval replaces an earlier denial.

## Fix or next step

The [server](../packages/midi/server.ts) adds an internal `access` operation to `recall.resolve` that returns ok only for a verified private owner session with an active scope grant, and denied or blocked otherwise. Before every request, the [worker](../packages/midi/worker.ts) adds a `rill_memory_access` system section with the current state. It also withholds stale assistant replies, stale memory results and stale compaction summaries when live status no longer matches stored evidence. The `rill_memory` instruction tells the model to use the current access section and retry after approval instead of repeating an old denial.

## Verification

`node --test packages/cli/test/memory-roam.test.ts`, test “Midi memory keeps shared sessions out, applies core preferences, and exports portable state”, asserts a denied access section before approval, an authorized section after approval, and that the old denial answer marker is absent from the outgoing request. In the live synthetic session, changing provider required a new grant; after approval the request carried the authorized section and the answer cited the corrected preference while reporting the missing project source. Production and real personal data were not tested.

## Lesson

Updating tool results is not enough when an earlier assistant answer may still look authoritative. The request must carry the current authorization state, and stale replies must be withheld from the outgoing context.
