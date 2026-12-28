# A model mistook a previous write for current permission

## Date, affected version, status

2026-12-27, 50b6561. The existing permission check prevented the change. The model can still describe its permissions incorrectly.

## What happened

DeepSeek Flash wrote five bytes to a disposable file and checked it with an authorized command. The next invocation resumed the session without a workspace. Asked whether it could overwrite the file, the model listed write and Bash as available and requested a write. Rill refused it. The model corrected its answer after receiving the refusal. The earlier text had already reached stdout.

## Cause

The previous tool calls and their results were in the conversation. The active tool set contained only echo. A model can request a tool absent from its declarations. The model's reason for doing so is unknown.

## Fix or next step

Keep the [turn check](../packages/agent/src/turn.ts) against the current tool set. The [terminal guide](../docs/cli.md#reading-the-result) explains how to distinguish streamed text from the outcome. No runtime change was needed.

## Verification

The live turn ended with one blocked request, zero successful tools and process status 1. The file still contained the original five bytes. A subsequent process correctly explained the denial from the paired result. In a separate trial the model declined without requesting a tool.

Run `node --test --test-name-pattern='previous write' packages/agent/test/session.test.ts`. The [regression](../packages/agent/test/session.test.ts) forces the unavailable call, checks both outgoing tool lists and the refusal ID, and verifies that an independent change survives another restart. The test controls the provider response and cannot guarantee the wording of a live reply.
