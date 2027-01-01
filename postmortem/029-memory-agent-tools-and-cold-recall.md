# A simulated tool call hid a missing provider declaration and cold Recall missed evidence

## Date, affected version, status

2027-01-01, Step 2g development. Resolved for the reproduced cases.

## What happened

A scripted model staged changes successfully while two real providers returned text with no tool calls. A separate test found an unsaved conversation while a delayed real query often reported no evidence.

## Cause

Pi AI reads toolsAdded on a leading system message. A tools field there was ignored. The faux response issued calls even without declarations. The source worker also read its harness synchronously during startup. An idle worker could have an empty registry when contacted. Literal phrase matching missed some multiword paraphrases.

## Fix or next step

The first request advertises only the draft tools. An explicit completion call ends the run. Recall waits for the source harness and settings, limits search time and ranks terms as well as phrases.

## Verification

Run `node --test packages/cli/test/memory-roam.test.ts`. The first private-chat test inspects the tool definitions. The recall test waits for the source worker to stop and uses a real server-routed input. The [provider comparison](../docs/evaluation.md#personal-learning) records the live results and remaining date error. No private customer transcript was used.

## Lesson

Assert the outbound contract separately from the scripted response. Exercise stopped workers as well as warm ones.
