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

The default model is `deepseek/deepseek-flash`. Run `./rill model --list` to see the Pi AI catalog. Choose an API-key model with `--model provider/id` or set `RILL_MODEL`. The flag takes precedence. Rill looks up the selected provider's uppercase name with hyphens replaced by underscores and the suffix `_API_KEY`. For example, with `ZAI_CODING_CN_API_KEY` set, run this command.

```sh
echo 'Reply with exactly RILL_OK.' | ./rill model --model zai-coding-cn/glm-5.3-flash
```

Each invocation starts a fresh turn. Rill streams text to stdout and writes a JSON summary to stderr with the turn ID, model, elapsed milliseconds, stop reason, model and tool call counts, and token usage across requests. Ctrl+C cancels the turn and exits with status 130. Only a normal stop returns zero.

Try the only available tool, `echo`, with a synthetic value.

```sh
./rill model 'Call the echo tool once with value RILL_42. Reply with only the tool result.'
```

Look for `RILL_42`, `modelCalls: 2`, `toolCalls: 1` and a normal stop. A reply with zero tool calls means the model answered directly. Rill sends the tool result back with its call ID. Rill rejects incomplete batches, duplicate IDs and repeated echo values before dispatch. The test loop allows up to four model requests and four tool executions per turn. Rill reserves the final model request for an answer. The command loads no Pi profile or personal memory.

Run `npm run typecheck` and `npm test` for the independent terminal. The [tests](../tests/model.test.ts) replace network requests with scripted responses.
