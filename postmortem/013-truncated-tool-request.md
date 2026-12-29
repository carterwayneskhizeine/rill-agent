# A truncated tool fragment entered the next provider request

## Date, affected version, status

2026-12-29, reproduced on `f4d3fa2`. Resolved for the scripted launcher case.

## What happened

A provider stopped at its output limit after emitting complete-looking arguments for a workspace write. Durable dispatched no tool. Rill returned the generic output-limit result. The following provider request contained the saved tool fragment and Durable's synthetic result saying the tool result was unavailable.

## Cause

The turn adapter only checked tool arguments when the provider explicitly ended with a tool request. The historical projection never removed tool fragments from length-limited replies.

## Fix and verification

Rill reports an incomplete tool request when the output limit cuts off a response that contains a tool call. The history projection excludes the unexecuted fragments while keeping the original stored message. The [headless model tests](../packages/ai/test/model.test.ts) check that a length-limited call and malformed arguments dispatch zero tools. The [saved conversation test](../packages/cli/test/resources-cli.test.ts) checks the next provider request and the absence of a file after both turns.
