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

Each invocation starts a fresh turn with no Pi profile or personal memory. Rill streams model text to stdout and writes a JSON summary to stderr. Ctrl+C cancels the turn and exits with status 130. Only a normal stop with no failed or blocked tools returns zero.

Set `RILL_SYSTEM_PROMPT` to supply trusted instructions for the turn. Rill sends these instructions to the provider on each request. Leave the variable unset for an empty system prompt. A prompt cannot grant tool access.

Without a workspace, the model can only call `echo`. Try a synthetic value.

```sh
./rill model 'Call the echo tool once with value RILL_42. Reply with only the tool result.'
```

Look for `RILL_42`, `modelCalls: 2`, `toolCalls: 1` and a normal stop.

## Workspace tools

Rill loads the Pi coding-agent tool factories only when you supply `--workspace`. The npm package also includes a Pi executable. Rill does not invoke it, start a Pi session or load settings from `~/.pi`.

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

## Reading the result

The JSON summary includes the turn ID, model, elapsed milliseconds, stop reason, model request count and total token usage. `toolCalls` counts successful tools. `toolResults` lists each result in order with its name, status (`ok`, `blocked` or `error`) and Bash exit code when available. A failed tool makes the turn unsuccessful even if the model later claims success. Earlier writes may still have taken effect.

Rill checks a complete batch before dispatch. Invalid arguments or an unavailable tool block the batch. An execution error skips the remaining calls in that batch. Rill pairs each result with its call ID for the next model request. Incomplete streams, duplicate IDs and repeated calls stop the turn. A file change allows another read or check with the same arguments.

Rill allows up to eight model requests and eight tool requests with a workspace, or four of each without one. The final model request is reserved for an answer.

Run `npm run typecheck` and `npm test`. The [terminal tests](../tests/model.test.ts) use scripted provider replies. The [tool tests](../packages/tools/test/tools.test.ts) inspect real temporary files and process results. Tests that run sandboxed commands skip when Bubblewrap is absent.
