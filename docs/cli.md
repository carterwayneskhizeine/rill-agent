# Rill terminal

## Independent terminal

The [launcher](../rill) uses Bash, GNU realpath and Node with native TypeScript support. From the repository root, install the dependencies and supply the DeepSeek key through the environment. The example hides input and keeps the key out of shell history.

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

Each `rill model` invocation runs one turn. By default, Rill starts with no conversation history and saves no transcript. Rill streams model text to stdout and writes a JSON summary to stderr. Press Ctrl+C to cancel. See [reading the result](#reading-the-result) for exit codes.

Set `RILL_SYSTEM_PROMPT` to supply trusted instructions for the turn. Rill sends these instructions to the provider on each request. Leave the variable unset for an empty system prompt. A prompt cannot grant tool access.

Without a workspace, the model can only call `echo`. Try a synthetic value.

```sh
./rill model 'Call the echo tool once with value RILL_42. Reply with only the tool result.'
```

Look for `RILL_42`, `modelCalls: 2`, `toolCalls: 1` and a normal stop.

## Interactive terminal

Run `rill chat` in a Linux terminal or a tmux pane. Use the [provider key](#independent-terminal) for the chosen model. The launcher's absolute path works from any directory.

```sh
/path/to/rill-agent/rill chat --model opencode-go/deepseek-v4.1-flash --workspace /path/to/project
/path/to/rill-agent/rill chat --session "$id" --workspace /path/to/project
/path/to/rill-agent/rill chat --workspace /path/to/project --allow-write --allow-bash 'node check.mjs'
```

Chat saves the conversation automatically. The workspace's resolved directory identifies its conversations, even when you launch Rill elsewhere. Chat can also open a `rill model` session created while running from that directory. The startup screen shows the terminal Rill mark based on [the logo](assets/rill-logo.svg), the package version and common shortcuts. It collapses to a compact line in a narrow terminal and drops color when `NO_COLOR` is set or `TERM=dumb`. A saved conversation opens with the active history, including any compaction summary; the session file keeps the original entries.

Chat grants `echo` and `read` in the directory you explicitly select. `--allow-write` adds `write` and `edit`. Each repeatable `--allow-bash COMMAND` adds one exact command. These are the same tools and [workspace restrictions](#workspace-tools) as `rill model`. Workspace access starts read-only. A launch grants access for that process only: a resumed conversation never restores earlier grants, so supply the flags again when you want them. The footer shows the workspace path with the home directory shortened to `~`, the git branch or `detached @commit` when present (omitted outside a git work tree), the permission scope (`Read-only`, `Write enabled`, `Bash allowed (commands)`), the session ID, the selected model and supported reasoning levels, context remaining, enabled tools, previous-turn tokens and elapsed time, and whether suggestions are on. The context line shows the model's context window and the [input budget](#context-and-compaction) separately and updates after compaction, a model switch and session restore. Rill shows `unknown` when it lacks model metadata. Git status uses a few fixed read-only `git` queries and never adds a tool grant or runs model-requested commands.

The footer reports a turn's speed only when the turn stopped normally after one model request with no tool calls, so cached or multi-request turns are not misreported as comparable speeds.

Enter sends your prompt. Use Shift+Enter or Ctrl+J to insert a line, paste multiline text as usual, and use Up in the empty editor to recall a prompt from this conversation. Tab accepts a visible suggested next message when the editor is empty; otherwise it completes a slash command or belongs to the focused selector. Press Esc or Ctrl+C to cancel an active turn. The editor waits until Rill has saved the outcome and released the session lock. Ctrl+C at idle leaves chat open and shows a reminder to use `/exit`. Keep an eye on tool outcomes and turn failures as well as the streamed Markdown reply.

| Command | Action |
|---|---|
| `/new` | Start with an empty conversation and keep the selected model. The next turn saves a new session. |
| `/resume` | Open the workspace's session list. Filter by ID, then choose with the arrow keys and Enter. |
| `/model` | Open the model catalog. Filter by `provider/id`, then choose with the arrow keys and Enter. Rill asks for confirmation before changing providers because the next turn sends history to the selected provider. |
| `/suggestions [on\|off\|status]` | Turn suggested next messages on or off, or show request and token counts for them. |
| `/help` | Show commands and editing keys. |
| `/exit` | Exit chat and restore terminal modes. |

Type `/` for command suggestions. Use Esc to close a selector. If another process holds the session lock, wait for its turn to finish and submit your draft again. If another process changed the saved provider, use `/resume` to inspect that conversation and its model before sending again.

### Suggested next messages

Suggested next messages are on by default. After a turn that ends normally with no failed or denied tools, chat may make one additional request with the selected model. It sends the last three turns of user and assistant text only: no system prompt, file contents, tools or tool output. The request is bounded to about 1,800 input tokens and 1,024 output tokens, and stops after 6 seconds or when the turn, session, model or process changes. It starts only after the turn has saved its outcome and released the session lock, so it does not block typing or the next turn.

A suggestion appears only while the session is idle with an empty editor and no selector open. The header reads `Suggested next message · Tab accept`. Tab fills the editor with the text and does not send it; edit or clear it as usual. Typing hides the suggestion. A new turn, session change, model change, cancellation or exit discards it, and responses for an older session or turn are ignored. Empty, overlong, malformed or failed answers and timeouts show nothing. Rill strips terminal control characters from a suggestion before display. The text is not saved in the session unless you send it as part of a prompt.

Each suggestion is charged by the provider separately from turn usage. `/suggestions status` shows its request count, total/input/output tokens and last elapsed time. These counts are not included in a saved turn's usage, and Rill does not save the suggestion text or send telemetry. `--no-suggestions` or `/suggestions off` disables future requests. Reasoning models may spend part or all of the output allowance on internal reasoning, so they can take longer or return no suggestion; the request still counts and is reported separately.

## Saved sessions

Start a conversation with `--new-session`. Copy the `sessionId` from the JSON summary on stderr. Run the launcher again from the same working directory with `--session ID`. Each invocation gets a new `turn` ID. To switch conversations, pass a different full session ID.

```sh
./rill model --new-session 'Call echo once with RILL_42. Reply only with DONE.'
./rill model --list-sessions
read -r -p 'Session ID: ' id
./rill model --session "$id" 'What did the echo tool return?'
```

`--list-sessions` prints a JSON array of IDs, last activity times and message counts for the current directory. Listing needs no API key and omits prompt text. The working directory is where you launch Rill, independent of `--workspace`.

Rill uses the model you select first, then the saved model, then `RILL_MODEL`, then the default. A model change is recorded with the next saved prompt. **The selected provider receives conversation history, including prior tool calls and results.** Check what you are sharing before switching providers. Rill reads the current system prompt and tool grants anew on every turn. A saved session keeps history, not grants: supply the workspace flags again on a later `rill model` invocation or chat launch to grant access.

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

Rill loads the Pi coding-agent tool factories only when you supply `--workspace`. The npm package also includes a Pi executable. Rill does not invoke it or load settings from `~/.pi`. `rill model` and `rill chat` accept these workspace flags; chat requires `--workspace` and applies its launch flags to every turn in the process without saving them.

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
