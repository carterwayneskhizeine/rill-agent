# Optional tool arguments became required in model requests

## Date, affected version, status

2026-12-27, Step 3 npm migration based on 1a39e00. Resolved for the tested DeepSeek request.

## What happened

A live DeepSeek Flash turn wrote a synthetic file, received a blocked read result, retried the read and completed an edit and a Bash check. The file was correct. Rill returned failure because the first read was blocked.

## Cause

A scripted request through the same provider adapter exposed a mismatch. Strict sampling made `offset`, `limit` and `timeout` required fields that accepted null. Rill accepted omitted fields and rejected null before tool execution. The original live arguments were not recorded, so the mismatch is verified but the exact rejected input is unknown.

## Fix and verification

Rill disables constrained sampling for these two tools and keeps the same local validation. The [scripted provider](../packages/ai/test/model-fetch.ts) checks the required fields on the outgoing request. The [terminal test](../packages/ai/test/model.test.ts) failed with the original declarations and passed with the correction.

A second live turn used five model requests. Write, read, edit and Bash all succeeded without retries. The authorized grep command exited with code zero, and an independent byte comparison confirmed the file. No other live provider was tested.
