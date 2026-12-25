# 002: Memory checks interrupted ordinary conversation

Date: 2026-12-25. Affected trial: `1b3ba1d`. Status: resolved for the reported conversation; see [remaining retrieval failure](003-historical-record-ranked-above-current-fact.md).

## What happened

A user asked for a memory overview, then asked why the assistant was not answering, checked whether it was present, and asked again. The whole sequence made eleven successful directory lookups. Two turns returned the same generic rejection and two ended with no visible answer. The directory was not empty or unavailable. The assistant kept searching when it should have responded to ordinary conversation.

## Cause

The old `supported()` check in [discovery.ts](../experiments/memory/discovery.ts) treated ordinary quoted topic names as quotations that required body evidence. An overview supplied only the directory. The `message_end` handler in [context.ts](../experiments/memory/context.ts) replaced a valid summary with a fixed missing-evidence message and saved that message as conversation history. A controlled test reproduced that replacement and showed the rejection in later model requests. Successful searches were therefore insufficient to guarantee a usable answer. The two empty live responses were observed separately; their precise provider-side cause was not established.

## Fix

Commit [0db00e5](https://github.com/carterwayneskhizeine/rill-agent/commit/0db00e5) separates chat, overview, fact lookup, and explicit write commands. It resets lookup state for a new submission, handles blank final answers, excludes failed diagnostics from later context, and enforces operation-specific tool restrictions. An overview can be recovered from the actual directory without asking the model again. The fix retains revision checks. The isolated trial still does not provide Pi's normal shell, file, or integration tools.

## Verification

- [Continuous conversation and identity regression tests](../experiments/memory/discovery.test.ts) run through the Pi launcher, inspect the serialized requests, and compare final messages with saved sessions. Run `node --test experiments/memory/*.test.ts`. All eleven tests passed during the review of the fix.
- The [live-model trial](../experiments/memory/README.md#continuous-conversation-with-a-live-model) exercised the four consecutive prompts with fictional records. It observed neither a blank final reply nor raw tool markup in that final four-turn run. The report distinguishes later changes that had only scripted coverage.
- Subsequent interactive use had ten consecutive nonempty final replies. It exposed a separate retrieval miss and misleading descriptions of tool availability. It does not establish that the assistant is ready for unrestricted use.

## Lesson

Treat a conversation reply as a conversation reply, not as a database assertion. Test the final reply and the next turn after a failure, including a change of subject and a return to memory lookup.
