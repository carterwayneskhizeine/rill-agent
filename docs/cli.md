# Rill terminal

## Independent terminal

Run one turn with Bash, GNU realpath, npm and Node with native TypeScript support. From the repository root, install the dependencies and supply the DeepSeek key through the environment. The example hides input and keeps the key out of shell history.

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

## Pi terminal

The [launcher](../rill) starts the installed Pi CLI in the directory where you run it. Pi supplies the terminal, model selection, sessions, compaction, native tools, Skills and MCP client. The [Rill extension](../src/extension.ts) adds local memory. This guide covers the Pi implementation used for [comparison](phase.md#implementation-status).

## Start with a separate profile

Use Linux with Bash, GNU realpath, Pi on PATH and Node with native TypeScript, Intl.Segmenter and SQLite FTS5 trigrams. Pi supplies the extension dependencies. From the repository root, run these commands to try a disposable example.

```sh
RILL="$PWD/rill"
export RILL_CLI_HOME="$(mktemp -d)"
export RILL_CLI_KNOWLEDGE="$RILL_CLI_HOME/example"
mkdir "$RILL_CLI_KNOWLEDGE" "$RILL_CLI_HOME/project"
printf '# Atlas\nUse the fern style for the Atlas resume.\n' > "$RILL_CLI_KNOWLEDGE/layout.md"
printf 'style=default\n' > "$RILL_CLI_HOME/project/resume.txt"
./rill rebuild
./rill --help
```

Expect one indexed record. Choose a model with tool support. Pi reads provider environment variables and the dedicated profile's `models.json` and `auth.json`. Use Pi's `/login` inside Rill if needed. Keep credentials out of the repository and leave your existing Pi profile in place. Replace `provider/model` with the model you selected.

```sh
./rill --model provider/model
```

Exit the first session. From any project directory, invoke the same executable by its absolute path. For example, in the same shell, run the following commands.

```sh
cd "$RILL_CLI_HOME/project"
"$RILL" --provider provider --model model
```

Try one request such as “Apply my saved Atlas resume style to resume.txt and verify the result with grep.” Rill makes recall and Pi tools available together. The model decides whether to search, which words to use and which tools to run. Check the file yourself with `cat resume.txt`. The sample result is `style=fern`.

| Command | Result |
|---|---|
| `"$RILL" --model provider/model` | Start a fresh conversation. The same local memory remains available. |
| `"$RILL" --continue` | Continue the most recent Rill session for this directory. |
| `"$RILL" --resume` | Pick a Rill session. |
| `"$RILL" --session ID` | Reopen a Rill session by ID. The launcher rejects external session paths. |
| `"$RILL" rebuild` | Rebuild the search index from active records without calling a model. |
| `"$RILL" --mcp --model provider/model` | Enable Pi's configured MCP servers for this run. |

Use Pi's `/new` and `/compact` inside a session. Reopen sessions through Rill so the extension checks memory revisions. Keep the same environment when resuming. Pi's own resume hint can omit Rill settings. A fresh shell drops the temporary exports above. Keep a stable home outside your projects for regular use.

## Local files and access

| Setting | Default | Contents |
|---|---|---|
| `RILL_CLI_HOME` | `~/.local/share/rill` | Managed Markdown under `notes/` and Pi conversations under `sessions/`. |
| `RILL_CLI_PROFILE` | `$RILL_CLI_HOME/agent` | Dedicated Pi configuration, provider login, Skills and MCP configuration. |
| `RILL_CLI_KNOWLEDGE` | Unset | Optional existing directory of Markdown sources. |
| `RILL_CLI_DB` | `$RILL_CLI_HOME/memory.sqlite` | SQLite records, revisions, message references and search index. |

Use absolute paths. Keep each home, its database and its session history together. Deleting the database loses structured records and revision history. The launcher ignores trial settings and overrides Pi's profile and session directory environment variables for its process. Choose a new profile directory if overriding the default.

Start with a small, separate directory of low-sensitivity notes. Rill scans eligible Markdown locally and sends selected excerpts or directory metadata on lookup. It never automatically inserts the entire directory into the prompt. A remote model receives the conversation, relevant retrieved text, project context and tool results. File names and headings can reveal personal information. Keep anything the model should never see outside the selected sources and use an appropriate OS environment for sensitive work.

**Pi's file and shell tools run as your OS user.** They can access files outside the project, including personal files. Pi trust settings and tool selection provide no OS sandbox. Only trust projects, extensions and commands you have reviewed. Use `--no-approve` to ignore project-local Pi resources for a run.

Pi discovers Skills in the profile's `skills/` and trusted project resources. You can also pass `--skill /path/to/SKILL.md`. Pi reads MCP configuration from the profile's `mcp.json` and trusted project configuration when you opt in with `--mcp`. Review all enabled servers first. Pi can start commands or connect to services at startup. Use `/mcp` to inspect connections. Pi's `--no-extensions` also disables its built-in MCP extension.

## Ask about or change memory

Ordinary work and chat have no automatic memory excerpts or citation requirement. For a personal question such as `我的 Atlas 排版是什么？`, Rill can supply current passages before the first model call. A question such as `你有什么记忆？` asks for a directory summary. The [wording rules](../src/memory/discovery.ts) recognize a limited set of standalone questions. Other requests can use on-demand search.

Start a separate message with an explicit command and a colon to enable the corresponding memory write. You can omit the scope. For example, send each of these messages separately.

- `Remember: I prefer short release notes.` or `记住：我喜欢简短的发布说明。`
- `Update memory: I prefer release notes with three examples.` or `更新记忆：发布说明要有三个例子。`
- `Forget: my release notes preference.` or `忘记：我的发布说明偏好。`

Check the tool result and the affected record. The model chooses the record and content. Corrections and deletions require a current revision. Edit imported Markdown at its source. The memory tools only change managed records. Rill filters stale linked replies and completed tool exchanges from later context and limits compaction inputs. Forgetting leaves old transcripts, backups, project files and data already sent to a provider intact. See [what forgetting covers](../experiments/memory/README.md#what-forgetting-covers).

The shared [retrieval and citation checks](../experiments/memory/README.md#discovery-and-citations) use keyword search and limited source checks. A query can miss a record. A plausible claim can still be wrong. Pi may display streamed text before the final reply check.

## Repeat the checks

Run from the repository root. The tests use temporary profiles, synthetic records, a loopback model endpoint and a local stdio MCP server. No provider account is needed.

```sh
node --test tests/cli.test.ts
node --test experiments/memory/*.test.ts experiments/memory/integration/*.test.ts
bash scripts/check
git diff --check
```

The [CLI tests](../tests/cli.test.ts) run the executable from the checkout and a separate project. A script chooses tool calls and derives the edit from the actual recall result. Pi executes the tools. The tests compare the file, shell output, saved replies and provider requests. The MCP test checks both server calls and the returned value. These checks cover RPC sessions and a single printed reply with a scripted provider. They do not measure live model judgment, interactive terminal rendering or remote service behavior.
