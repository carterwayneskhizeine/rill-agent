# A denied memory lookup led to shell searches

## What happened

During an isolated Web trial, the owner asked for a portfolio recommendation before allowing the session to read memory. The server declined the lookup. The model then used scripts and listed local directories looking for material. The test home held synthetic records. No grant came from the memory service.

## Cause

The worker returned an explanation of how to request approval. The model treated the missing evidence as a reason to search elsewhere. A prompt alone could not enforce the intended behavior.

## Fix or next step

The [worker](../packages/midi/worker.ts) uses the public Durable tool gate. It checks committed calls since the latest input, including siblings in the current batch. During a memory lookup, other tools receive a refusal. The next user request can use them again. The first version also blocked ordinary tools after an approved lookup; [019](019-memory-tool-overblocking.md) narrows the gate to a pending lookup or a denied or blocked state.

## Verification

After the change, a new unapproved session requested a résumé. The model called catalog and search, tried a script that failed and explained how to authorize access. A later unapproved lookup after restart stopped at the denial. The [Web trial](../docs/reference/long-term-memory/evaluation.md#midi-web-trial) records the model and scope.

## Lesson

Test the actions after a refusal. The gate covers the observed sequence. It does not isolate arbitrary shell code, calls before a memory lookup or every possible transcript.
