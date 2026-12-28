# Model access failures during the first independent terminal trial

## Date, affected version, status

2026-12-27, Step 1 working tree based on 810fe7f. Routing resolved. Credential exposure remains open pending key rotation.

## What happened

The first OpenCode Go request returned HTTP 400 because the provider required a session identifier. Separately, a one-off test script submitted a credential for another provider to the DeepSeek API. The request failed. A failed request does not establish that the credential stayed private.

## Cause

The model adapter omitted the session ID that Pi AI uses to set the OpenCode routing header. The separate credential error occurred outside the product. The test script matched a line containing the requested variable and took the first key on that line. Two assignments shared the line.

## Correction and remaining action

The terminal passes a fresh ID to Pi AI for each single-prompt conversation. The corrected trial selected the exact variable assignment. The owner was notified to revoke and replace the exposed credential. Rill reads only the selected provider's named environment variable. Supply credentials individually to live tests and avoid extracting them by line from shared notes.

## Verification

The [terminal tests](../packages/ai/test/model.test.ts) check the routing header and provider-specific authorization and reject missing credentials. These tests cover product behavior. They cannot revoke a credential or verify how a remote service handled it.

With Pi absent from PATH and a temporary home, the [independent terminal](../docs/cli.md#independent-terminal) sent only the synthetic prompt `Reply with exactly RILL_OK.` and executed no tools. Each corrected live request returned `RILL_OK` with stop reason `stop`.

| Model | Input tokens | Output tokens | Elapsed ms |
|---|---:|---:|---:|
| opencode-go/deepseek-v4.1-flash | 37 | 17 | 1061 |
| deepseek/deepseek-flash | 11 | 3 | 661 |
| zai-coding-cn/glm-5.3-flash | 19 | 10 | 1286 |

The OpenCode trial preceded the switch to provider environment names without a Rill prefix. Cancellation and HTTP error handling used scripted responses.
