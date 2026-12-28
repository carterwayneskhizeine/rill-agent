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

The default model is `deepseek/deepseek-flash`. Run `./rill model --list` to see the Pi AI catalog. Choose an API-key model with `--model provider/id` or set `RILL_MODEL`. The flag takes precedence. Both clients follow the same [key lookup rules](#provider-keys-and-thinking). For example, with `ZAI_CODING_CN_API_KEY` set, run this command.

```sh
echo 'Reply with exactly RILL_OK.' | ./rill model --model zai-coding-cn/glm-5.3-flash
```

Each `rill model` invocation runs one turn. By default, Rill starts with no conversation history and saves no transcript. Rill streams model text to stdout and writes a JSON summary to stderr. Press Ctrl+C to cancel. See [reading the result](#reading-the-result) for exit codes.

With no workspace, Skills or MCP server, the model can only call `echo`. Try a synthetic value.

```sh
./rill model 'Call the echo tool once with value RILL_42. Reply with only the tool result.'
```

Look for `RILL_42`, `modelCalls: 2`, `toolCalls: 1` and a normal stop.

## Provider keys and thinking

Start `./rill chat --workspace /path/to/project` without a key and enter `/login`. Filter the provider list, select a provider with Enter and paste the key only when the hidden input appears. Press Enter to save or Esc to cancel. Repeat to replace that provider’s key. Never paste a key into the message editor or a slash command.

Rill stores plaintext keys by provider in `~/.rill/auth.json` (0600) inside `~/.rill` (0700). Keep that directory outside the workspace. Protect backups and run only trusted local MCP servers because programs running as your user can read your files. Rill leaves the Pi profile alone. This login supports API keys only.

The local key takes precedence over the selected provider’s environment variable. The variable name uses uppercase letters, replaces hyphens with underscores and ends in `_API_KEY`, as in `OPENCODE_GO_API_KEY`. Rill trims the environment value. A usable key contains 1 to 8,192 printable ASCII characters without spaces. The picker checks this format locally. Only a provider request can establish whether the provider accepts the key and grants access to a particular model. A missing key stops the request.

`/logout` removes one local entry. The command reports any remaining environment source. Unset that variable in the launching shell and restart chat to stop using it. Revoke a compromised key with the provider. Removing the local copy cannot invalidate a remote key or cancel a request already sent.

Use `/thinking high` in chat or `./rill model --thinking high 'Explain this result'` for one invocation. Pi supplies the supported levels for the selected model. With no override Rill leaves reasoning to Pi. Chat keeps the setting across turns and conversations in this process. An incompatible model switch resets the setting with a notice. Use `/thinking default` to clear it yourself. A restart or a new headless invocation starts without an override. Sessions store the model choice separately.

## Main conversation prompt

Both terminal clients start each main turn with [Rill's built-in identity and behavior](architecture.md#implementation-boundaries), including the selected model ID. The prompt then adds optional instructions from `RILL_SYSTEM_PROMPT`, the resolved authorized workspace path and file access, trusted project instructions, available Skill metadata, and any Skill you select for that turn. Rill rebuilds the prompt from the current settings and files when you send a message, including after a restart or model switch. File tools require relative paths, and tool access follows the launch grants. See [project instructions and Skills](#project-instructions-and-skills) for trust and selection.

## Interactive terminal

Run `rill chat` in a Linux terminal or a tmux pane. Use the [provider key](#provider-keys-and-thinking) for the chosen model. The launcher's absolute path works from any directory.

```sh
/path/to/rill-agent/rill chat --model opencode-go/deepseek-v4.1-flash --workspace /path/to/project
/path/to/rill-agent/rill chat --session "$id" --workspace /path/to/project
/path/to/rill-agent/rill chat --workspace /path/to/project --trust-project
/path/to/rill-agent/rill chat --workspace /path/to/project --allow-write --allow-bash 'node check.mjs'
```

Chat saves the conversation automatically. The workspace's resolved directory identifies its conversations, even when you launch Rill elsewhere. Chat can also open a `rill model` session created while running from that directory. The startup screen shows the terminal Rill mark based on [the logo](assets/rill-logo.svg), the package version and common shortcuts. It collapses to a compact line in a narrow terminal and drops color when `NO_COLOR` is set or `TERM=dumb`. A saved conversation opens with the active history, including any compaction summary; the session file keeps the original entries.

Chat grants `echo` and `read` in the directory you explicitly select. `--allow-write` adds `write` and `edit`. Each repeatable `--allow-bash COMMAND` adds one exact command. These are the same tools and [workspace restrictions](#workspace-tools) as `rill model`. Workspace access starts read-only. A launch grants access for that process only: a resumed conversation never restores earlier grants, so supply the flags again when you want them. Below 60 columns the header uses the compact logo. Chat wraps each user message inside a white band with black text or uses a plain margin when color is disabled. The block has one blank row above and below the text.

Chat uses the alternate screen. Page Up and Page Down scroll the transcript. Click a thinking region or a tool result to expand or collapse it. Ctrl+O toggles all regions and sets the initial state for new ones. Each tool call has a separate block. Long results show four wrapped lines and the count of remaining display lines. Expanding shows the output retained by the tool, which can already be truncated. The chat display masks configured keys and common credential fields. Treat arbitrary files, shell output and MCP data as sensitive even with masking. The display filter does not rewrite tool results sent to the provider or stored locally.

Chat shows `Thinking……` when the provider streams visible thinking. The expanded view shows that content separately from the Markdown answer. A level requests a provider setting. Token counts alone cannot supply visible text. If the selected level requests thinking but the reply contains no visible thinking, chat says so. Resuming displays available messages from the active session without contacting the provider or executing saved calls.

The footer shows the workspace with home shortened to `~`, the git branch or detached commit when it fits, current workspace and integration grants, the model's display name, Effort, and the remaining [input budget](#context-and-compaction). On narrow screens chat shortens the path and labels, omits the branch when necessary, and can use two lines. Git status uses fixed read-only queries.

Use `/status` for the full session and provider/model IDs, supported reasoning levels, exact Bash grants, tools, context-window and input-budget percentages, last-turn tokens and elapsed time, suggestion state, project-instruction source, Skill count and selection, and MCP connection state. Turn speed appears after a normal one-request turn with no tool calls. Context estimates update after compaction, model selection and session restore.

Enter sends your prompt. Use Shift+Enter or Ctrl+J to insert a line, paste multiline text as usual, and use Up in the empty editor to recall a prompt from this conversation. Tab accepts a visible suggested next message when the editor is empty; otherwise it completes a slash command or belongs to the focused selector. Press Esc or Ctrl+C to cancel an active turn. The editor waits until Rill has saved the outcome and released the session lock. Ctrl+C at idle leaves chat open and shows a reminder to use `/exit`. Keep an eye on tool outcomes and turn failures as well as the streamed Markdown reply.

| Command | Action |
|---|---|
| `/new` | Start with an empty conversation and keep the selected model. The next turn saves a new session. |
| `/resume` | Open the workspace's session list. Filter by ID, then choose with the arrow keys and Enter. |
| `/login` | Save or replace a [local provider key](#provider-keys-and-thinking). |
| `/logout` | Choose a configured provider to remove its local key or inspect its environment source. |
| `/thinking [level]` | Choose a supported reasoning level or set it directly. |
| `/model [provider/id]` | Select a model directly or list models with configured keys and their sources. Filter by `provider/id`, then choose with the arrow keys and Enter. Rill asks for confirmation before changing providers because the next turn sends history to the selected provider. |
| `/suggestions [on\|off\|status]` | Turn suggested next messages on or off, or show request and token counts for them. |
| `/status` | Show session, permissions, model, usage and resource details. |
| `/mcp` | Show the configured server, connection state and [local MCP tools](#local-mcp-tools). |
| `/skills` | Refresh and show project-instruction status, discovered Skills with source and path, skipped project Skills and ignored entries. |
| `/skill NAME` | Select a discovered Skill for the next message after loading and checking its current file. |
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

Rill uses the model you select first, then the saved model, then `RILL_MODEL`, then the default. A model change is recorded with the next saved prompt. **The selected provider receives conversation history, including prior tool calls and results.** Check what you are sharing before switching providers. A saved session keeps history. Supply workspace grants and project trust each time you launch either client. To preload a Skill again, use `--skill` in `rill model` or `/skill` in chat. Rill retains the original Skill tool results locally. Later model and compaction requests retain each call and a short omission notice, not the prior Skill body or bundled resource text. Rill loads the current file again when needed. User or assistant messages may still quote earlier material.

Rill saves plaintext JSONL files under `~/.rill/sessions`. Set `RILL_SESSION_DIR` to an absolute path to use a different private directory. Keep the directory outside source control and separate from workspaces. Use mode `700` for the directory and `600` for its files. Keep secrets out of prompts, commands and tool results. A saved session can contain file contents.

Only one process can write a session at a time. If Rill reports a missing turn outcome or damaged history, inspect the file and any workspace changes before starting another session. Rill never automatically retries a previous tool call.

## Context and compaction

Before each reply, including after a tool batch, Rill estimates the tokens for the current instructions, tool declarations, active history and entire current turn. The estimate includes the complete [main conversation prompt](#main-conversation-prompt). The selected model supplies the window and maximum output size. Set `RILL_CONTEXT_WINDOW` to a positive integer to lower the window for one invocation. A higher value cannot enlarge the model's window.

Rill reserves up to a quarter of the window for the reply, capped by the model’s output limit, and another 10% for estimation error. The rest is the input budget. Provider token counts can differ from estimates. The JSON `context` field shows the effective `window`, `inputLimit`, `outputLimit` and input `estimates` for reply requests in order.

When a saved conversation exceeds the input budget, Rill can use one model call per turn to summarize older turns. The selected provider receives that history. The summary request has no tools and reserves up to one eighth of the window for output, capped at 2,048 tokens and the reply limit. The summary counts toward `modelCalls` and `usage`. The `compaction` field reports the summary call count, estimated summary input, output limit, available usage, errors and the main request estimates before and after compaction.

Rill keeps the original records. Future requests use the latest summary as conversation history alongside recent complete turns, with past Skill tool content omitted as described above. The summary request covers earlier turns only; it does not include or replace the current base instructions, project instructions or selected Skill body, which each turn rebuilds from current files. A summary can omit details or contain errors. Check the original evidence before relying on a claim.

For an experimental lookup, start a process with `RILL_HISTORY=1` and resume a session that already has a summary. The model can use `history` to search past user text by case-sensitive keyword or read a page by entry ID. The setting applies throughout that process. Leave it unset for ordinary work. The tool cannot open a path, choose another session, read Skill results or grant permissions.

The [history tool](../packages/agent/src/history.ts) considers the latest 512 entries before the turn, skips edited messages and searches the first 65,536 UTF-16 units of each user message. A keyword has at most 64 characters. Search returns up to five IDs with offsets. A page covers up to 768 UTF-16 units from a zero-based offset. The history tool permits up to four lookups per turn. An invalid lookup stops the turn. Check the original transcript if the search misses older text.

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
| `--trust-project` | Load the workspace root `AGENTS.md` or `CLAUDE.md` and workspace Skills from `DIR/.agents/skills`. Requires `--workspace`. Grants no file or command permission. |
| `--skill NAME` | Load one currently discovered Skill for the turn. `rill model` only; chat uses `/skill`. |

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

A conversation does not record which file changes completed. To continue work after a process exits, use a [saved task](#saved-tasks).

## Saved tasks

`rill model` and `rill chat` run one turn per prompt and record the conversation. A saved task also records what each run changed, so a new process can show the state of the work and continue it after the old process exits or crashes. The task runs in the foreground of the command that starts it. The [architecture](architecture.md#saved-tasks) explains the records and the recovery.

| Command | Action |
|---|---|
| `rill task create [flags] GOAL` | Save the goal as a new task in state `pending` and print its ID. The goal is one argument, or stdin. |
| `rill task list` | Print the saved tasks as a JSON array, newest first. A task file that Rill cannot read appears with the state `damaged`, its path and the reason. |
| `rill task show ID` | Print one task: its state, its workspace and working directory, the work still outstanding, and each attempt with its session ID, outcome, check result, file changes and tool calls. |
| `rill task run ID [flags]` | Start the first attempt of a `pending` task. Any other state is refused with exit status 2. |
| `rill task resume ID [flags]` | Check what the earlier attempt changed, then continue the task with a new attempt. A `pending` task is refused with exit status 2: use `run`. |
| `rill task cancel ID` | Stop a task that has not completed. |

`create`, `list`, `show` and `cancel` print one JSON value on stdout. `run` and `resume` stream the model's text to stdout and print one JSON line on stderr when the attempt ends. The line holds the task ID, attempt number, state, outcome, reason, check result, turn summary and session ID. Tool results stay in the linked session.

### Task flags

A flag that belongs to another command is refused with exit status 2. For example, `--expect` cannot be added to `run`.

| Flag | Command | Meaning |
|---|---|---|
| `--workspace DIR` | `create` | Let the task's file tools read `DIR`. Required with `--expect` or `--check`. Without it the task has no file tools. |
| `--workspace DIR` | `run`, `resume` | Pass the task's directory again. It must resolve to the directory stored at creation, or, for a task without a workspace, to the directory the task was created in. |
| `--expect PATH=CONTENT` | `create` | After the model stops, compare the workspace file with this exact content. Repeat the flag for several files. |
| `--check COMMAND` | `create` | After the model stops, run this one command in the Bash sandbox. It must exit with status 0. |
| `--request-id ID` | `create` | Name the submission. The ID has 1 to 128 printable ASCII characters without spaces. |
| `--allow-write`, `--allow-bash COMMAND`, `--trust-project` | `run`, `resume` | Grant file changes, exact commands and project trust for this attempt, with the same [restrictions](#workspace-tools) as `rill model`. Each requires `--workspace`. |
| `--model provider/id`, `--thinking LEVEL`, `--mcp-config FILE` | `run`, `resume` | Select the model, the [reasoning level](#provider-keys-and-thinking) and the [MCP server](#local-mcp-tools) for this attempt. |
| `--accept-unknown` | `resume` | Continue although an earlier change could not be verified. Rill records that the owner accepted it. |

The check is fixed when the task is created. Repeating a `create` with the same goal, workspace and check returns the existing task with `"existing":true`; without `--request-id` Rill derives the request ID from those three values. The same request ID with a different goal, workspace or check is refused, and nothing is written.

A task without `--workspace` is created for the directory the command runs in and keeps it as its working directory. The directory is part of the task's content: the same goal in another directory is another task, and an explicit request ID already used for another directory is refused.

Each attempt uses only the flags given to its command. The task record and the linked session grant nothing: a check command runs only when the same command is granted again with `--allow-bash`. A later attempt does not inherit the model saved in its session; without `--model` it uses `RILL_MODEL` or the default model.

### Task states

Every `run` or `resume` is one attempt. Each attempt is saved separately, and a new attempt never changes the record of an earlier one. `run` starts only a `pending` task; the table says what `resume` does in each state.

| State | Meaning | What `resume` does |
|---|---|---|
| `pending` | The task is saved and has no attempt. | Refused with exit status 2: the task has not started. Use `run`. |
| `running` | An attempt is unfinished and its process is alive. | Refused with exit status 2: the task is running in another process. |
| `interrupted` | An attempt is unfinished and its process is gone. Ctrl+C, a crash or a kill leaves this state. | Compares each file change of the earlier attempt with the files on disk. It reports `complete` without a new attempt when the check passes, ends with `unknown` when a change cannot be verified, and otherwise starts a new attempt. |
| `failed` | The check did not pass, the turn was refused before its tools ran, or the attempt could not start or lost the task to another process. | Starts a new attempt. |
| `unverified` | The turn ended and the task has no check, so Rill cannot verify the result. | Starts a new attempt. |
| `unknown` | A file change or MCP call could not be verified, for example an MCP call that timed out. | Ends with the same result and exit status 1. With `--accept-unknown` it starts a new attempt. |
| `complete` | The check passed. | Refused with exit status 2. |
| `cancelled` | The owner cancelled the task. | Refused with exit status 2. |

A task without `--expect` and `--check` can end `unverified` but never `complete`: Rill completes a task only when its own check passes, not when the model says it is done. A tool error that the model worked around does not decide the outcome; the check does.

### Recovering an interrupted task

Rill records a file change in the task file before the write starts and after the saved file is read back. When `resume` finds a change without a result, it compares the current file with the content the model intended and with the content the file had before:

- The file holds the intended content. Rill records the change as applied and does not write it again. If the task's check passes on the files as they are, `resume` reports `complete` without a model request.
- The file still holds its known earlier content, or it was absent before and is still absent. Rill records the change as not applied, and the new attempt can make it.
- Rill cannot establish either result. The target file stays as it is, `resume` exits with status 1 and state `unknown`, and the reason names the file. Use `resume --accept-unknown` to accept the uncertainty and continue.

A call to an MCP tool that returned no result cannot be checked afterward, whether the call timed out, lost its connection or was cut short by the process exiting. It ends `unknown` until the owner accepts it with `--accept-unknown`.

A killed process can leave a session lock behind. The lock becomes stale after about 10 seconds. `resume` [verifies the files after the lock wait](architecture.md#recovery-after-a-process-exits). The result describes the files as they were read, and other programs can change them afterward.

A new attempt continues the session of the attempt it follows, so the model keeps the conversation. Its prompt lists the outcome of each earlier attempt and each file change that was interrupted or not verified. `show` lists under `remaining` what the latest attempt left open: each file change or MCP call that was interrupted or could not be verified, and each check result that did not pass.

### Cancelling and exit codes

`cancel` on a `pending` task makes it `cancelled` at once. While an attempt runs, the running process notices the cancel within about half a second, stops its turn and exits with 130. If the attempt's process is already gone, `cancel` records the cancelled attempt without checking its interrupted file changes. A task whose attempt already ended as `failed`, `unverified` or `unknown` becomes `cancelled` as well. A cancelled task cannot be resumed.

Ctrl+C during `run` or `resume` is different from `cancel`: it stops the turn, the attempt ends `interrupted`, and `resume` can continue the task.

| Exit status of `run` and `resume` | Meaning |
|---|---|
| 0 | The task is `complete`. |
| 1 | The attempt ended `failed`, `unverified` or `unknown`, or Rill cannot read the task file. |
| 2 | No attempt started: invalid arguments, a missing grant, a different directory, a task that is `running`, `complete` or `cancelled`, `run` on a task that already has an attempt, or `resume` on a task that has none. |
| 130 | The task is `cancelled`, or Ctrl+C interrupted the turn. |

### Example

```sh
demo=$(mktemp -d)
./rill task create --workspace "$demo" --expect $'out.txt=color=green\n' \
  'Create out.txt with exactly one line that reads color=green, ending with a newline.'
read -r -p 'Task ID: ' id
./rill task run "$id" --workspace "$demo" --allow-write
./rill task show "$id"
```

Stop the run with Ctrl+C before it finishes to try the recovery: `show` reports `interrupted`, and `resume` continues or completes the task.

```sh
./rill task resume "$id" --workspace "$demo" --allow-write
cat "$demo/out.txt"
```

### Task storage

Rill saves each task as one file, `~/.rill/tasks/ID.jsonl`, with mode `600` inside a directory with mode `700`. The file holds the goal, the resolved workspace path, the check, and one line per record: each attempt with its process, session ID, file changes, tool calls, check result and outcome. The goal and the expected content are stored as given, so keep secrets out of them.

The task file stores no provider key, no tool output and no model text. A later process must supply the key again, and the transcript stays in the linked [saved session](#saved-sessions).

| Limit | Value |
|---|---|
| Goal | 32 KiB. |
| Expected files | 16 per task. Each path is relative to the workspace and cannot contain `..`. |
| Expected content | 64 KiB per file. |
| Check command | 1,024 characters. It runs with the 30-second Bash timeout. |
| Task file | 16 MiB. |

`list` shows a task file that Rill cannot read as `damaged`, with its path and the reason. `show` prints the reason and exits with status 1, or with status 2 for a format this Rill cannot read, such as a newer version. What Rill does with a damaged file and with an older format is described under [Storage and format changes](architecture.md#storage-and-format-changes).

## Local MCP tools

Choose a trusted, already installed stdio server. Save a JSON file outside the workspace, for example `$HOME/.config/rill/mcp.json`. Use a private directory and restrict the file to your account. Replace the example executable, arguments and exact tool names with the ones your server provides.

```json
{
  "mcpServers": {
    "dispatch": {
      "command": "/opt/dispatch/bin/server",
      "args": ["--stdio"],
      "env": { "DISPATCH_MODE": "test" },
      "allowedTools": ["lookup", "record"],
      "timeout": 15
    }
  }
}
```

```sh
config="$HOME/.config/rill/mcp.json"
./rill chat --model opencode-go/deepseek-v4.1-flash --workspace "$PWD" --mcp-config "$config"
./rill model --model opencode-go/deepseek-v4.1-flash --mcp-config "$config" 'Look up parcel P7.'
```

**The server runs as your account, outside Rill’s workspace and Bash restrictions.** Even when the footer says `Read-only`, an MCP program can change files or contact services with its own access. Inspect the executable, arguments and configuration before granting access. Keep secrets out of tool descriptions, arguments and results because the provider and saved session can receive that data.

Rill starts no server without the flag. The absolute configuration path must identify a regular file without a final symlink or hard links. The file defines exactly one server. `command` must be an absolute executable path. Rill passes `args` directly, uses `/` as the default working directory and accepts an optional absolute `cwd`. The child gets `PATH=/usr/bin:/bin`, `LANG=C.UTF-8` and the literal strings in `env`. Rill does not expand variables, copy provider keys, install packages or build a shell command. Optional `type` must be `stdio`.

`allowedTools` authorizes exact server names for this launch without further prompts. Restart to apply file edits. `/status` shows the server and connection state. Before the first turn, `/mcp` shows unverified grants. During a turn it shows discovered names and their model aliases. After shutdown, `closed` and the count describe the last discovery. A missing grant target, duplicate declaration or unsupported input schema stops the turn before the provider request. The status display omits command arguments, environment values and server stderr.

| Limit | Policy |
|---|---|
| Configuration | 32 KiB. Server names use up to 48 letters, digits, underscores or hyphens. List 1–24 unique tool names of up to 128 printable ASCII characters without spaces. No wildcard grants. |
| Discovery | Five seconds including connection, eight pages, 128 advertised tools, 8 KiB per authorized declaration. |
| Calls | 16 KiB of JSON arguments per call. `timeout` is in seconds from 0.1 to 60, default 15. |
| Transport and results | 256 KiB per incoming message, 4 KiB of diagnostic tail. Pi keeps up to 20 KiB of result text plus a truncation notice. Structured values become JSON text. Rill omits attachments and links and saves no separate output file. |

Rill accepts object inputs with named properties, required fields and boolean `additionalProperties`. Nested schemas can use objects, arrays with an item schema, strings, numbers, integers and booleans, to six levels below the root. Titles, descriptions, string enums, length and item count bounds, and numeric minimum and maximum are supported. Other keywords, including references, patterns and unions, fail discovery for an authorized tool. Rill preserves optional fields and checks arguments locally.

The [call sequence](architecture.md#local-mcp-calls) uses one server process per turn. The JSON report includes `mcp` status and a server/tool detail for completed calls. A server-reported error counts as failure. If a call loses its reply through cancellation, timeout or connection failure, Rill reports `Outcome unknown` and stops. Check the affected system before asking again. Stopping the process cannot undo an action.

## Project instructions and Skills

Both terminal clients use the same resource loader on every turn. Project instructions and project Skills require the explicit `--trust-project` flag; it works like the workspace grants for that process only and is never restored from a saved session.

### Project instructions

With `--workspace DIR --trust-project`, Rill reads `AGENTS.md` at the workspace root. If `AGENTS.md` does not exist, Rill reads `CLAUDE.md` instead. If both exist, Rill loads only `AGENTS.md`. Rill does not read instruction files from subdirectories or parent directories. Without `--trust-project`, Rill does not load either file and reports the detected file name as not loaded. A workspace with neither file has no project instructions.

Rill reads the file again at the start of every turn, so a change applies to the next turn. It adds loaded text to that turn's system prompt inside a `project_instructions` block with a sentence that the instructions cannot grant tools or change permissions, budgets or workspace limits. An empty file adds no text. Rill truncates a file larger than 32 KiB and appends a truncation notice. It rejects symbolic links, hard-linked files, non-regular files, NUL bytes and invalid UTF-8, and reports a rejected state instead of loading any text. A saved session does not store the system prompt or project instructions; resuming reloads the files that are current at that time. Project instructions enter the same [context budget](#context-and-compaction) as other system text and are not copied into historical messages.

### Skill discovery and limits

Rill follows the Agent Skills directory format: a Skill is a directory containing `SKILL.md` with YAML frontmatter (`name`, `description`) and a Markdown body, plus optional files such as `references/` and `scripts/`. Rill discovers Skills from these scopes in precedence order:

1. `<workspace>/.agents/skills/` when `--trust-project` is set. Without it, Rill skips the project scope and reports that project Skills are not loaded.
2. Each absolute directory in `RILL_SKILLS_DIRS`, separated by `:`. A scope directory can hold Skill directories or be a single Skill directory itself. Relative or missing entries produce diagnostics and are skipped.
3. `~/.agents/skills/`.

Rill does not read `~/.pi` or Pi's default Skill directories. A directory with `SKILL.md` is one Skill and discovery does not recurse into it. Discovery scans sorted directory names without following links, up to four nested grouping directories below a scope root, and skips hidden entries (names starting with `.`) and `node_modules`. Invalid files, links, binaries, oversized entries and later duplicate names stay out of the catalog and appear as diagnostics. When two Skills share a name, the first scope wins (`project`, then `extra`, then `user`); within one scope, alphabetical directory order decides.

`name` must use lowercase ASCII letters, digits and single hyphens, start and end with a letter or digit, and contain at most 64 characters. `description` is required, must be at most 1,024 characters, and is shown as one line. Other frontmatter fields are ignored, so a Skill cannot declare tool permissions. `SKILL.md` must be a regular UTF-8 text file of at most 32 KiB without NUL bytes.

| Limit | Value |
|---|---|
| Project instruction file | First 32 KiB; larger files load that prefix with a truncation notice. |
| Skill file and single resource text | 32 KiB each; larger, linked, non-regular, binary or invalid UTF-8 files are rejected. |
| Skill name and description | 64 and 1,024 characters. |
| Skill discovery | 100 Skills, about 16 KiB of catalog metadata and 2,000 directory entries per scan; at most 100 diagnostics. |
| Resource list | Up to 50 files and three nested subdirectories below the Skill directory. |

### Progressive disclosure and selection

At turn start Rill puts only each Skill's name, description and source in the system prompt's `available_skills` block; it does not put every Skill body or bundled file in the prompt. When at least one Skill is discovered, Rill adds one `skill` tool to that turn's tools. The model loads a body with `{"name": "..."}` and reads one bundled text file on demand with `{"name": "...", "resource": "references/..."}`. Loading a body returns the body and a bounded list of bundled file paths, not their contents. Resource paths are relative to the Skill directory; `..`, absolute paths, `file:` URLs, `~` shortcuts, symbolic links at every directory and file component, hard links and non-regular files are refused. Resource reads require the body to have loaded in that turn, or the Skill to be selected for that turn. Loading an already loaded Skill returns a short reminder without repeating the body.

The model decides whether a task matches a Skill description. An ordinary question leaves bodies unloaded. A selected Skill body is added to the system prompt for that turn inside a `selected_skill` block and is marked as already loaded for the tool, so selecting and calling it does not duplicate the body. Neither a project instruction nor a Skill increases the available tools, adds `--allow-write` or `--allow-bash`, changes the workspace boundary or raises a budget. Rill never runs a bundled script because a Skill exists or is loaded; running a script requires the exact `--allow-bash COMMAND` grant and follows the [Bash sandbox](#workspace-tools).

In chat, `/skills` refreshes and shows the project-instruction state and path, each Skill with source, path and description, whether project Skills were skipped, and diagnostics for ignored entries. `/skill NAME` checks the current catalog, loads the body and lists it in `/status` as `Selected Skill: NAME` for the next message; it replaces a previous selection. Sending a message reloads the current catalog and file, so a Skill deleted or made invalid after selection is refused before a model request and the draft is restored. `/new`, `/resume` and the end of a turn clear the selection. When the model loads a Skill, the transcript shows `Tool skill · Succeeded · NAME (SOURCE)` or `NAME/RESOURCE`; a restored session replays this line from the saved tool result. See the session rules above for how Rill retains original tool results without loading old Skill text into later model requests. A manually selected body is not saved as a system message.

`rill model` accepts the same flags: `--trust-project` with `--workspace`, and `--skill NAME` to preselect one Skill. Its JSON report includes a `resources` summary with the project-instruction state and file details, discovered Skill names and sources, whether project Skills were skipped, any selected Skill and discovery diagnostics. An unavailable or invalid selected Skill exits with status 2 before a model request. Chat shows the same information in `/status` and `/skills`.

## Reading the result

Treat streamed text as provisional. The model can [misread an earlier permission](../postmortem/003-historical-tool-permission.md) or start a reply that never finishes. Check the final process status and stderr before acting on the text. A normal stop with no failed or blocked tools exits with 0. A failure exits with 1 and Ctrl+C during a turn exits with 130. Invalid arguments can exit with 2 before a turn starts.

The JSON summary includes the turn ID, model, elapsed milliseconds, stop reason, model request count and total token usage. `toolCalls` counts successful tools. `toolResults` lists each result in order with its name, status (`ok`, `blocked` or `error`), Bash exit code when available, and for Skill loads a `detail` with the Skill name and source or resource path. The `resources` field summarizes project instructions, discovered Skills, selection and diagnostics for that turn. A failed tool makes the turn unsuccessful even if the model later claims success. Earlier writes may still have taken effect.

Rill checks a complete batch before dispatch. Invalid arguments or an unavailable tool block the batch. An execution error skips the remaining calls in that batch. Rill pairs each result with its call ID for the next model request. Incomplete streams, duplicate IDs and repeated calls stop the turn. A file change allows another read or check with the same arguments.

By default, Rill sets no fixed number of calls per turn. Context checks, repeated request detection, cancellation and individual tool limits still apply. To set a budget for either client, set `RILL_MAX_CALLS` to a positive integer. Rill applies the number separately to model requests (including compaction) and requested tools (including blocked calls). With a budget, the last model request is reserved for an answer.

Run `npm run typecheck` and `npm test`. The [terminal tests](../packages/ai/test/model.test.ts) use scripted provider replies. The [session and compaction checks](evaluation.md#session-and-compaction-checks) inspect the requests sent across restarts. The [tool tests](../packages/tools/test/tools.test.ts) inspect real temporary files and process results. Tests that run sandboxed commands skip when Bubblewrap is absent. The [task checks](evaluation.md#task-checks) also start the real `rill task` against a scripted provider.
