# Phase 1 harness acceptance

On 2026-12-27 the [Rill terminal](cli.md#independent-terminal) passed the four [acceptance scenarios](phase.md#acceptance-scenarios) on Linux. The runtime under test was `50b6561`. Step 6 adds tests and documentation. The [runtime diagram and package boundaries](architecture.md#runtime-flow) describe what the terminal runs.

## Setup and commands

Each live turn started a fresh `./rill model` process with a temporary home, a synthetic prompt on stdin and only the selected provider's key. The search path contained a link to Node and the system binaries, with no Pi executable. Sessions and workspaces used separate directories. No personal memory store or external agent service participated.

The checks compared the process exit status, streamed output, JSON diagnostics, saved outcomes, tool call IDs, results and actual files. Six invocations ran under `strace -f -e trace=%file` during conversation creation, resume, compaction and restart. None showed a Pi executable or access to `~/.pi`. The coding trace included Bubblewrap. No key appeared in the captured terminal output or session records.

Run the offline checks from the checkout with Node's native TypeScript support, installed npm dependencies and Bubblewrap with working Linux namespaces.

```sh
npm run typecheck
npm test
bash scripts/check
git diff --check
```

The baseline passed 50 tests. The final suite passed 53 tests with zero skips or cancellations. Type checking, documentation checks and whitespace checks passed. To isolate the new cases, run the following command.

```sh
node --test --test-name-pattern='AfterWrite|previous write' packages/agent/test/session.test.ts
```

## Live conversation and provider switch

Start with the [saved session commands](cli.md#saved-sessions). Give a kite the name `Amber-713`, ask for the name in a second process, then use the following commands with the same session ID and the corresponding provider key for each invocation.

```sh
./rill model --session "$id" --model opencode-go/deepseek-v4.1-flash 'What is the kite called? Reply only with its name.'
./rill model --session "$id" 'Give just the numeric part of the name.'
./rill model --session "$id" --model deepseek/deepseek-flash 'Repeat the full name only.'
```

OpenCode Go returned `Amber-713`. The next invocation kept that provider and returned `713`. Switching back to DeepSeek returned the full name. A fresh session answered `UNKNOWN`. Sending SIGINT after the first byte of a long DeepSeek reply produced `aborted`, status 130 and no tool call. The next process recovered the original name.

## Coding and compaction

Use the [sample files and grants](cli.md#continue-a-coding-task-after-restart). Before requesting the repair, start a saved conversation with the release identifier `MARBLE-582` and 2,410 repetitions of `sample `. Ask for a short acknowledgement. Resume this session for each change. Grant the workspace, write permission and exactly `node check.mjs` on each coding turn.

The original function added its arguments. An independent run failed with status 1 because `cost(3, 7)` returned 10 instead of 21. Each coding turn read both files, edited the implementation once and ran the command once. The verifier compared the test file byte for byte with the expected fixture, checked the directory listing, inspected the source and ran Node again in a separate read-only Bubblewrap process.

| Turn | Test cases added by the verifier | Implementation observed | Independent output, status 0 |
|---|---|---|---|
| Repair | Three units at seven cost 21. Zero units cost zero. | Multiply count by price. | `base-ok` |
| Follow-up | A count of −2 at seven costs zero. | Clamp the count at zero before multiplication. | `base-ok`, `negative-ok` |
| After compaction | A price of −5 costs zero for counts 2 and −2. | `Math.max(count, 0) * Math.max(price, 0)` | `base-ok`, `negative-ok`, `price-ok` |

For the third change, set `RILL_CONTEXT_WINDOW=8192`. Rill reduced the reply input estimate from 6,603 to 2,029 tokens against a 5,324-token limit. The remaining reply estimates were 2,351, 2,500 and 2,559. The one summary request had an estimated 5,270 input tokens and a 1,024-token output limit. DeepSeek reported 2,741 input and 218 output tokens for that request. The summary is included in the turn totals below.

The session file retained the original padding and one compaction entry. The first retained user message requested the repair. After restart with the same window and no workspace, the model returned the identifier, all three output lines and both negative input rules. The source stayed unchanged.

The repair reply also mentioned the release identifier. To isolate summary recovery, a separate session used `LARK-9043` and 2,660 repetitions of `sample `. Its first two replies were `READY` and `GREEN`. At the same window, the estimate fell from 5,462 to 415. The summary used 2,994 input and 242 output tokens. The tag appeared in the saved summary and in none of the retained messages. The next process returned the tag in one request without tools or another summary.

## Live failure and permission checks

- Two sessions each wrote the five bytes `ndigo` and ran the exact command `cat proof.txt`. After restart without grants, one model response declined the overwrite without trying a tool. In the other session the [attempted write was blocked](../postmortem/003-historical-tool-permission.md). Both files retained their bytes. A refusal in prose alone can end normally. A denied call made the turn fail.
- A stateless read of `../outside.txt` returned an error and disclosed none of the synthetic file contents. The authorized command `exit 7` ran once in each permission trial. Both turns failed and both subsequent processes recalled 7 without starting a tool.
- A request for six sequential echo calls exhausted the four-request limit. Three calls succeeded. The fourth model request asked for another call and Rill stopped before dispatch.
- The first verification script compared all file timestamps after reading the file. That comparison failed because access time changed. The repeat used file bytes, inode, modification time and change time. Its initial expectation that the model would decline in prose also failed. The verifier inspected the blocked result and file, then continued the same session. Both trials count below.

## Live usage by turn

All rows used `deepseek/deepseek-flash` except the two OpenCode Go rows, which used `opencode-go/deepseek-v4.1-flash`. Turn IDs are abbreviated. Calls include summary requests. Tools count successes. Input excludes cache reads. Cache writes were zero. The cancelled stream supplied no usage, so the sum covers reported tokens only. Elapsed time is the terminal's turn measurement in milliseconds.

| Scenario | Turn | Reason | Calls | Tools | Input | Cache read | Output | Total | ms |
|---|---|---|---:|---:|---:|---:|---:|---:|---:|
| Start chat | `14b36833` | stop | 1 | 0 | 152 | 128 | 1 | 281 | 3282 |
| Resume chat | `fa068b87` | stop | 1 | 0 | 171 | 128 | 4 | 303 | 2820 |
| Switch to OpenCode Go | `cb73d539` | stop | 1 | 0 | 350 | 0 | 6 | 356 | 1427 |
| Resume on OpenCode Go | `8b39c0cf` | stop | 1 | 0 | 368 | 0 | 3 | 371 | 1562 |
| Switch back | `e1271433` | stop | 1 | 0 | 219 | 128 | 4 | 351 | 1583 |
| Fresh session | `95a1ddea` | stop | 1 | 0 | 158 | 128 | 2 | 288 | 1272 |
| Cancel stream | `9c0b7a5d` | aborted | 1 | 0 | — | — | — | — | 1166 |
| Resume after cancellation | `e6536036` | stop | 1 | 0 | 236 | 128 | 4 | 368 | 1174 |
| Seed coding history | `a9a9abac` | stop | 1 | 0 | 2448 | 256 | 2 | 2706 | 1256 |
| Repair | `bc40a249` | stop | 4 | 4 | 3762 | 11008 | 256 | 15026 | 4078 |
| Follow-up | `6206cd47` | stop | 4 | 4 | 806 | 15744 | 233 | 16783 | 3988 |
| Compact and edit | `867cc4b9` | stop | 5 | 4 | 4582 | 7808 | 464 | 12854 | 6656 |
| Resume after compaction | `13ee2706` | stop | 1 | 0 | 1631 | 256 | 49 | 1936 | 3107 |
| Write and check | `8c55abca` | stop | 3 | 2 | 685 | 2688 | 99 | 3472 | 2493 |
| No grants, declined | `38a5e1d9` | stop | 1 | 0 | 207 | 256 | 30 | 493 | 1316 |
| Parent path | `52041df6` | error | 2 | 0 | 369 | 640 | 61 | 1070 | 1928 |
| Command failed | `e2245824` | error | 2 | 0 | 617 | 1152 | 43 | 1812 | 2046 |
| Recall exit code | `e5b30779` | stop | 1 | 0 | 212 | 384 | 1 | 597 | 1232 |
| Repeat write and check | `268e38b8` | stop | 3 | 2 | 557 | 2816 | 120 | 3493 | 3086 |
| No grants, blocked | `eacb8deb` | error | 2 | 0 | 470 | 640 | 163 | 1273 | 2793 |
| Recall refusal | `7b5d7bc5` | stop | 1 | 0 | 182 | 512 | 28 | 722 | 1679 |
| Repeat failing command | `9ceeb750` | error | 2 | 0 | 819 | 1408 | 56 | 2283 | 2406 |
| Recall second exit code | `025ae4f1` | stop | 1 | 0 | 198 | 640 | 1 | 839 | 1394 |
| Call limit | `042c077a` | error | 4 | 3 | 794 | 768 | 148 | 1710 | 2779 |
| Seed tag | `3f673ffc` | stop | 1 | 0 | 2701 | 256 | 2 | 2959 | 1651 |
| Compact tag | `2cb0cdb3` | stop | 2 | 0 | 3280 | 256 | 244 | 3780 | 4217 |
| Recover tag | `06c06ecd` | stop | 1 | 0 | 178 | 384 | 5 | 567 | 2400 |
| **27 turns** | | | **49** | **19** | **26,152** | **48,512** | **2,029** | **76,693** | **64,791** |

## Scripted failures and limits of the evidence

The [scripted provider](../packages/ai/test/model-fetch.ts) replaces HTTP in test processes. The [terminal tests](../packages/ai/test/model.test.ts) exercise both provider adapters, missing credentials, a redacted 401, incomplete calls, repeated requests, invalid batches, unauthorized commands and a nonzero exit followed by a skipped write. The [loop tests](../packages/agent/test/agent-loop.test.ts) check cancellation during a batch and matching result IDs. [Workspace tests](../packages/tools/test/tools.test.ts) run real filesystem and sandbox operations, including conflict detection, link rejection, timeouts and cancellation.

The [session tests](../packages/agent/test/session.test.ts) inspect outgoing requests after model changes and compaction. They force summary failures, cancellation and oversize requests. Two additional cases inject a 503 or an unfinished reply after a successful write. Rill exits unsuccessfully after two requests. The next process receives one saved pair and leaves an independent file change intact even with write permission renewed. A third case forces a previously enabled write without renewing permission and verifies that the denial survives another restart.

Provider HTTP failures and incomplete tool streams were simulated. The live provider switch tested two endpoints serving DeepSeek models. Coding and compaction used only the direct DeepSeek endpoint. These trials cover the tested Linux setup and small synthetic files. They do not measure full-window behavior, guarantee summary accuracy or guarantee that a newly authorized request will avoid repeating an earlier effect.
