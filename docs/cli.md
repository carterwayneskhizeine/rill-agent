# Rill terminal

## Independent terminal

The [launcher](../rill) runs one turn with Bash, GNU realpath, npm and Node with native TypeScript support. From the repository root, install the dependencies and supply the DeepSeek key through the environment. The example hides input and keeps the key out of shell history.

```sh
npm install --no-package-lock
read -rs -p 'DeepSeek API key: ' DEEPSEEK_API_KEY
echo
export DEEPSEEK_API_KEY
./rill model 'Reply with exactly RILL_OK.'
```

The default model is `deepseek/deepseek-flash`. Run `./rill model --list` to see the Pi AI catalog. Choose an API-key model with `--model provider/id` or set `RILL_MODEL`. The flag takes precedence. Rill looks up the selected provider's uppercase name with hyphens replaced by underscores and the suffix `_API_KEY`. A missing or blank key stops the turn before the first request. Rill never substitutes a different provider’s key. For example, with `ZAI_CODING_CN_API_KEY` set, run this command.

```sh
echo 'Reply with exactly RILL_OK.' | ./rill model --model zai-coding-cn/glm-5.3-flash
```

Each invocation runs one turn. By default, Rill starts with no conversation history and saves no transcript. Rill streams model text to stdout and writes a JSON summary to stderr. Press Ctrl+C to cancel. See [reading the result](#reading-the-result) for exit codes.

Set `RILL_SYSTEM_PROMPT` to supply trusted instructions for the turn. Rill sends these instructions to the provider on each request. Leave the variable unset for an empty system prompt. A prompt cannot grant tool access.

Without a workspace, the model can only call `echo`. Try a synthetic value.

```sh
./rill model 'Call the echo tool once with value RILL_42. Reply with only the tool result.'
```

Look for `RILL_42`, `modelCalls: 2`, `toolCalls: 1` and a normal stop.

## Saved sessions

Start a conversation with `--new-session`. Copy the `sessionId` from the JSON summary on stderr. Run the launcher again from the same working directory with `--session ID`. Each invocation gets a new `turn` ID. To switch conversations, pass a different full session ID.

```sh
./rill model --new-session 'Call echo once with RILL_42. Reply only with DONE.'
./rill model --list-sessions
read -r -p 'Session ID: ' id
./rill model --session "$id" 'What did the echo tool return?'
```

`--list-sessions` prints a JSON array of IDs, last activity times and message counts for the current directory. Listing needs no API key and omits prompt text. The working directory is where you launch Rill, independent of `--workspace`.

Rill uses `--model` first, then the saved model, then `RILL_MODEL`, then the default. An explicit model change persists when the turn starts. **The selected provider receives the conversation history, including prior tool calls and results.** Check what you are sharing before switching providers. Rill reads the current system prompt and tool grants anew on every turn. Repeat the workspace flags only when you want to grant access again.

Rill saves plaintext JSONL files under `~/.rill/sessions`. Set `RILL_SESSION_DIR` to an absolute path to use a different private directory. Keep the directory outside source control and separate from workspaces. Use mode `700` for the directory and `600` for its files. Keep secrets out of prompts, commands and tool results. A saved session can contain file contents.

Only one process can write a session at a time. If Rill reports a missing turn outcome or damaged history, inspect the file and any workspace changes before starting another session. Rill never automatically retries a previous tool call.

## Context and compaction

Before each reply, including after a tool batch, Rill estimates the tokens for the current instructions, tool declarations, active history and entire current turn. The selected model supplies the window and maximum output size. Set `RILL_CONTEXT_WINDOW` to a positive integer to lower the window for one invocation. A higher value cannot enlarge the model's window.

Rill reserves up to a quarter of the window for the reply, capped by the model’s output limit, and another 10% for estimation error. The rest is the input budget. Provider token counts can differ from estimates. The JSON `context` field shows the effective `window`, `inputLimit`, `outputLimit` and input `estimates` for reply requests in order.

When a saved conversation exceeds the input budget, Rill can use one model call per turn to summarize older turns. The selected provider receives that history. The summary request has no tools and reserves up to one eighth of the window for output, capped at 2,048 tokens and the reply limit. The summary counts toward `modelCalls` and `usage`. The `compaction` field reports the summary call count, estimated summary input, output limit, available usage, errors and the main request estimates before and after compaction.

Rill keeps the original records. Future requests use the latest summary as conversation history alongside recent complete turns. A summary can omit details or contain errors. Check the original evidence before relying on a claim.

If the current turn alone is too large, the summary request cannot fit, the summary fails or the shortened request still exceeds the budget, Rill stops. Ctrl+C also cancels a summary. Check any tool effects before retrying. Reduce the input, remove a test limit or select a model with a larger window.

To try a smaller budget on a saved synthetic conversation, use the ID from [saved sessions](#saved-sessions).

```sh
RILL_CONTEXT_WINDOW=8192 ./rill model --session "$id" 'What did we verify?'
```

## Workspace tools

Rill loads the Pi coding-agent tool factories only when you supply `--workspace`. The npm package also includes a Pi executable. Rill does not invoke it or load settings from `~/.pi`.

Each flag grants access for this invocation only. The selected provider receives tool descriptions, including allowed commands, and tool results. Choose a directory whose contents you can share with that provider. Keep secrets out of the directory and command text.

| Flag | Permission |
|---|---|
| `--workspace DIR` | Read UTF-8 text in an existing Linux directory. File tools use relative paths and reject `..`, home shortcuts, file URLs, symbolic links, hard links and non-regular files. |
| `--allow-write` | Create or overwrite files with `write` and make targeted replacements with `edit`. Both require a workspace. |
| `--allow-bash COMMAND` | Run the exact command in a read-only view of the workspace. Repeat the flag for each allowed command. The model cannot add arguments or shell operators. |

Try a complete turn from the repository root. The final shell command checks the file independently of the model's answer.

```sh
demo=$(mktemp -d)
printf 'color=blue\n' > "$demo/sample.txt"
./rill model --workspace "$demo" --allow-write --allow-bash 'grep -x color=green sample.txt' \
  'Read sample.txt, use edit to change blue to green, then run the authorized grep check. Report the matched line.'
printf 'color=green\n' | cmp - "$demo/sample.txt"
```

The [file tools](../packages/tools/README.md) use Linux directory descriptors through `/proc/self/fd`. A read returns up to 2,000 lines or 50 KiB. The model can request the next range with a one-based `offset` and a line `limit`. Writes and edits support text up to 8 MiB. Each edit matches unique, non-overlapping text in the original file. Rill checks for concurrent changes before atomic replacement and reads back the saved file before reporting success.

Bash requires `/usr/bin/bwrap` (Bubblewrap) with namespace support and the Linux system directories mounted by the [Bash tool](../packages/tools/src/bash.ts). It runs in `/work` with a private temporary directory, the system commands and libraries, and the current Node executable. It has no host network or inherited credentials. If isolation fails, Rill does not run the command on the host. A command times out after 30 seconds by default, with a maximum of 60 seconds. Only the last 2,000 lines or 50 KiB of combined output reach the model. Rill keeps this output in memory and does not save a full command log on the host. Approving a script also authorizes the code it loads. Use trusted checks, especially when the model can edit those files.

### Continue a coding task after restart

Use a disposable directory for the [acceptance example](harness-acceptance.md#coding-and-compaction). The first invocation can change files and run one exact command. The second invocation can discuss the saved result without accessing the directory.

```sh
demo=$(mktemp -d)
printf '%s\n' 'export function cost(count, price) { return count + price; }' > "$demo/cost.mjs"
cat > "$demo/check.mjs" <<'JS'
import assert from 'node:assert/strict';
import { cost } from './cost.mjs';
assert.equal(cost(3, 7), 21);
assert.equal(cost(0, 7), 0);
console.log("base-ok");
JS
./rill model --new-session --workspace "$demo" --allow-write --allow-bash 'node check.mjs' \
  'Read both cost.mjs and check.mjs. Fix only cost.mjs with edit, then run node check.mjs and report the result.'
read -r -p 'Session ID: ' id
./rill model --session "$id" 'What did the check print?'
cat "$demo/cost.mjs" "$demo/check.mjs"
```

Inspect both files before running any changed code yourself. A workspace write grant covers the entire directory. The request to leave tests alone does not restrict file permissions.

## Reading the result

Treat streamed text as provisional. The model can [misread an earlier permission](../postmortem/003-historical-tool-permission.md) or start a reply that never finishes. Check the final process status and stderr before acting on the text. A normal stop with no failed or blocked tools exits with 0. A failure exits with 1 and Ctrl+C during a turn exits with 130. Invalid arguments can exit with 2 before a turn starts.

The JSON summary includes the turn ID, model, elapsed milliseconds, stop reason, model request count and total token usage. `toolCalls` counts successful tools. `toolResults` lists each result in order with its name, status (`ok`, `blocked` or `error`) and Bash exit code when available. A failed tool makes the turn unsuccessful even if the model later claims success. Earlier writes may still have taken effect.

Rill checks a complete batch before dispatch. Invalid arguments or an unavailable tool block the batch. An execution error skips the remaining calls in that batch. Rill pairs each result with its call ID for the next model request. Incomplete streams, duplicate IDs and repeated calls stop the turn. A file change allows another read or check with the same arguments.

Rill allows up to eight model requests and eight tool requests with a workspace, or four of each without one. The final model request is reserved for an answer.

Run `npm run typecheck` and `npm test`. The [terminal tests](../tests/model.test.ts) use scripted provider replies. The [session and compaction checks](evaluation.md#session-and-compaction-checks) inspect the requests sent across restarts. The [tool tests](../packages/tools/test/tools.test.ts) inspect real temporary files and process results. Tests that run sandboxed commands skip when Bubblewrap is absent.
