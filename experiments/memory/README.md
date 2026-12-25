# Memory in the existing Pi CLI

[Trial 1](../../docs/phase.md#trial-1-memory-in-the-existing-pi-cli) uses Pi's terminal, agent loop, tools, session files and compaction. The [extension](extension.ts) adds personal memory. Use a disposable copy of fictional material while testing. Every indexed paragraph is eligible for retrieval. A remote provider receives the selected text and conversation.

## Run the offline project demo

From the repository root, run the following command with Bash, grep, Pi and Node on PATH. Node needs native TypeScript, Intl.Segmenter and SQLite with FTS5 trigrams. No account, model download or configuration is required.

```sh
node --test experiments/memory/integration/demo.test.ts
```

The [demo](integration/demo.test.ts) creates a fresh temporary profile and project. The first Pi process saves a fictional preference with `remember`. A second process starts a new session, chats and retrieves the preference from `layout.md`. The script extracts the style from Pi's saved reply. Pi advertises the supplied `resume-style` Skill, reads its instructions and the sample résumé with `read`, changes `style=default` to `style=青藤` with `edit` and checks the result with `bash`. The test compares the file with the expected contents and compares RPC replies with the saved transcript. It cleans up on normal exit.

Only the [project entry point](pi.ts) requests the native tools and one explicit Skill. Automatic discovery, project configuration, MCP and other extensions stay off. Ordinary turns keep Pi's own instructions. Personal lookups expose only memory reads. In this mode an English update command must name a memory or note to enable a memory correction. The [tool checks](integration/extension.ts) allow reads of the two sample files, edits to the résumé and one fixed grep command. The demo checks five denials, including a symlink and an unsolicited edit on a lookup. It then starts the [isolated launcher](run.sh) with the same profile and checks that an ordinary chat has no tools or Skills.

The demo passed on Node 26.15.1 and installed Pi 1.11.0 using 16 loopback requests. Pi ran the tools. A script chose the calls and supplied the conversation. An empty scripted lookup reply exercised the extension's excerpt fallback. This checks data flow across turns and sessions. It does not measure model reasoning, autonomous Skill selection or token costs. The tool checks assume a trusted script and a disposable directory without concurrent writers. They provide no OS sandbox. Do not attach an outside RPC client or a live provider to the demo.

## Start a separate Pi profile

Use Linux with Bash, GNU realpath, Pi on PATH and Node with native TypeScript, Intl.Segmenter and node:sqlite with FTS5 trigrams. Pi supplies TypeBox. Run from the repository root. Choose a fresh profile outside the checkout and keep the knowledge directory separate from the profile's data, sessions and configuration.

```sh
export RILL_HOME="$HOME/.local/share/rill-memory-trial"
export RILL_KNOWLEDGE="$RILL_HOME/library"
export RILL_DB="$RILL_HOME/memory.sqlite"
mkdir -p "$RILL_KNOWLEDGE"
experiments/memory/run.sh rebuild
```

The example shows the defaults. Set RILL_KNOWLEDGE to an existing Markdown directory and RILL_DB to a dedicated SQLite file to change them. Keep the same paths when resuming. The [launcher](run.sh) starts Pi in a separate work directory with a clean environment, isolated HOME, agent configuration and sessions. It disables unrelated extensions, built-in tools, MCP, project context and resource discovery. Pi's offline flag suppresses startup networking. Model calls can still use the network. The launcher provides no OS sandbox.

For interactive use, configure a provider in `$RILL_HOME/config/models.json`. For example, if an OpenAI-compatible server already serves a tool-capable model named demo on the loopback address, use this file. Replace the port and model ID with the server's actual values. The launcher does not start a model or reuse the global Pi login.

```json
{
  "providers": {
    "local": {
      "api": "openai-completions",
      "baseUrl": "http://127.0.0.1:8080/v1",
      "apiKey": "local",
      "models": [{ "id": "demo" }]
    }
  }
}
```

```sh
experiments/memory/run.sh --model local/demo
experiments/memory/run.sh --model local/demo --continue
experiments/memory/run.sh --model local/demo --resume
experiments/memory/run.sh rebuild
```

The first command opens a new session. The next two continue the latest session or open Pi's session picker. The last command rebuilds FTS5 in place. Keep the SQLite file because it also owns structured records, revision history and message references.

In Pi, ask `你有什么记忆？` to see available topics or `我以前在上海做什么工作？` to ask about a personal fact. The user need not specify a scope. Use `/compact`, `/fork` and `/tree` for Pi session operations. Press Ctrl+D on an empty input to exit. For a reproducible run without a model or credentials, use the tests below.

## Sources and retrieval

- [Topic import](../../src/memory/topics.ts) reads non-hidden Markdown files recursively, skipping symlinks inside the directory. A blank line, ATX heading or list item starts a new passage. Each passage carries its heading path, relative filename, first line, UTC file modification date, revision and an ID derived from the path and passage position. The date describes the file. It does not establish when an event happened. Moving text can change its ID. Recreating a file imports its contents again with fresh revisions after an observed deletion. Edit or remove these read-only sources in the editor.
- [Managed records](../../src/memory/store.ts) use the original trial format. Each note under `$RILL_HOME/data` has a filename ID, Scope, Date and Source lines, a blank line and a body. SQLite owns dated episodes and numeric metrics. The remember, update and forget tools operate on managed records. A removed managed ID stays reserved. Changes require the current revision.

## Discovery and citations

The [extension](extension.ts) selects instructions and available memory tools from the latest user message. Each new submission resets its search allowance, directory pages and evidence. Tool follow-ups share that state. Ordinary chat keeps valid conversation history and uses no memory tools, automatic excerpts or citation checks. The [intent rules](../../src/memory/discovery.ts) recognize common personal questions, explicit searches, edits and short topic requests. Unfamiliar wording can miss a lookup. Ask a specific question such as `我的职业经历是什么？` in the same chat.

Personal questions expose only read tools. Exhausting the search allowance removes those tools too. The extension checks the requested operation again before execution. Only a recognized command at the start of the message enables its corresponding write tool. Examples include `请记住…`, `更正…` and `忘记…`. This is a wording heuristic. It cannot verify that the model chose the intended record or values. A short self-introduction gets a conversational reply without saving a note. Identity queries search for name and alias terms. A profile without those terms may still be missed.

Resume through the launcher with `experiments/memory/run.sh --model opencode-go/deepseek-v4.1-flash --session SESSION_ID` when using that provider. Pi's printed resume command alone can omit the extension and isolation settings. Rebuilding the index preserves managed notes, including unintended writes.

For an inventory question the extension supplies a directory page before the first model call. It offers `memory_overview` only when another page exists. The page contains the library configuration flag, active totals and counts for scopes, immediate directories and indexed files. Titles use the first heading, capped at 64 characters. Empty files have no records. The default page contains up to ten entries. Pass the returned next offset for another page. The maximum page size is twenty. File names and titles can themselves disclose sensitive information. A digest of the active revisions invalidates answers based on an outdated directory.

`memory_read` accepts a current ID or an indexed filename and a zero-based passage offset. It returns one excerpt. The model cannot open a path on disk. `recall` accepts an optional scope. The store uses FTS5 trigrams and substring lookup for short terms. It verifies hits against the current files. [Query processing](../../src/memory/discovery.ts) uses Intl.Segmenter, stop words and a small bilingual synonym list. Exact words score above alternatives. A query with at least three terms can miss one term if the Latin keywords still match. Directory names, index headings and Markdown links lower the rank of navigation entries. This is lexical matching. An alias written in a passage is searchable without inferring that two names refer to the same person.

[Context selection](../../src/memory/context.ts) supplies up to two automatic passages and five distinct records overall per turn. Three discovery tool calls are allowed. A repeated passage consumes no new record slot. A miss and an already supplied passage produce different messages. Automatic context has a 1,024-byte allowance within a combined 2,048-byte allowance for serialized retrieval data. One UTF-8 byte per token conservatively estimates byte-level BPE usage. Pi framing, status notices, tool definitions, ordinary conversation and model output are separate. Each additional provider call can resend the selected evidence.

The extension checks revisions again when Pi finishes a reply. An overview can use quotation marks around categories. If the answer lacks the record or file total or names an unknown Markdown file, the extension summarizes the directory itself. Checking that both numbers appear cannot prove that the model assigns each count correctly.

For personal answers, the extension checks common Markdown references, quotations and ISO dates on cited lines against the current excerpts. Explicit claims of verbatim text also trigger a quote check. Ordinary quotation marks and dates alone require no source. Use backticks around a path containing spaces. The extension omits lines with unsupported citations and adds a warning. It cannot verify uncited statements, infer whether an assertion follows from a passage or reliably associate a separate source line with the preceding paragraph.

The [dated balance check](../../src/memory/balance.ts) handles a small set of Chinese savings questions such as `我目前有多少存款？` and `我在 2023-02-01 的存款总额是多少？`. It compares labelled lines with one amount in yuan and an ISO date in the line, its heading or a managed record. It selects the requested day or the latest observed day through today. A table citation points to the matching row. For these questions a yuan amount needs a source on the same line. Reading older passages cannot make them evidence for a later total. The [regression](balance.test.ts) covers a dated table, older narratives, a missing day, incorrect amounts and ordinary follow-ups. The check cannot reconcile conflicting accounts, calculate a ledger total or validate arbitrary paraphrases.

Pi can finish a tool exchange with an empty final answer. The extension handles that once without another inference. It uses a directory summary, a retrieved excerpt with its source, a request for clarification after a miss or a short acknowledgement during chat. A lookup error, a changed revision and an internal verification failure have separate messages. Pi retains diagnostics in the session file. The extension excludes standalone fallback diagnostics and old fixed rejection messages from later prompts. It also strips DeepSeek tool markup emitted as plain text. Pi may stream text before the extension checks the final message. Provider failures and cancellations retain Pi's own status.

## What forgetting covers

Pi retains the original transcript. Automatic excerpts are temporary custom messages. The extension stores message fingerprints and record references in SQLite. An assistant response inherits the revisions visible to the model, including those carried by earlier replies. Successful memory writes also link the requesting user message to the affected revisions. The next request omits outdated linked messages and completed tool exchanges from earlier turns. After a successful update or forget, the tool returns a confirmation and asks Pi to end the turn. Pi honors this request when every result in the batch requests termination. Read the tool result for confirmation. A separate assistant reply is unnecessary. Unrelated user messages remain available.

Pi uses separate input paths for compaction and branch summaries. The extension filters those inputs before Pi summarizes them. It excludes tool exchanges, linked messages and unverified assistant replies or summaries. It recognizes summaries generated through these hooks by their content digest. It stops prompt cache warming to avoid resending an earlier payload. A reply can lose unrelated discussion when any record it depended on changes. Compaction can also omit useful replies because the extension cannot tell which facts influenced a sentence.

**Limits.** Pi cannot identify a forgotten fact independently typed or paraphrased in ordinary user text, old unlinked write prompts, custom summary instructions or another source. Those copies can still reach a model. Filtering depends on the same database, extension and Pi hook behavior. It does not erase transcripts, provider history or backups. Opening sessions without the extension bypasses it. A file can change between validation and transmission. External edits and SQLite writes are not atomic together. The Markdown reader does not implement the full Markdown grammar. Broad queries can retrieve sensitive text. Use only sources approved for the selected provider.

## Reproduce the checks

```sh
node --test experiments/memory/store.test.ts experiments/memory/topics.test.ts
node --test experiments/memory/trial.test.ts experiments/memory/conversation.test.ts
node --test experiments/memory/*.test.ts
```

The [RPC harness](pi.ts) uses temporary profiles and a scripted HTTP endpoint on loopback. The endpoint requests tools, echoes results or returns a preset answer. Tests inspect decoded provider requests in memory and remove temporary files on normal exit. Forced termination can leave synthetic files under /tmp/rill-memory-*.

## Acceptance results

The working tree based on `1b3ba1d` uses Node 26.15.1 and Pi 1.11.0. Eleven tests pass. Six deterministic checks cover storage, discovery, revision changes, stale indexes, bilingual ranking, budgets, file access and citations. Five loopback tests cover the 45-request mutation and session trial, fork and compaction, discovery and [continuous conversation](discovery.test.ts). The conversation test compares Pi RPC messages with the session file after every prompt. It exercises quoted topics, invalid citations, blank text after tools, a malformed note, failed searches, plain-text tool markup and a corrected fact after resume. The identity test forces an unadvertised write after three lookups and verifies that Pi blocks it, the file is absent and the active count stays unchanged. The scripted endpoint produces no inference or token measurements.

### Continuous conversation with a live model

The live results cover conversation handling before the operation-specific write checks and identity query changes. Those changes have loopback coverage only. The check uses `opencode-go/deepseek-v4.1-flash` with the isolated fictional profile described below. A temporary observer checks provider payloads, including the presence of synthetic privacy markers and old values. Each final Pi RPC message matches the last saved session message. Neither unrelated marker appears in any inspected request.

| Message in the same session | Model calls | Tool calls | Total tokens | Saved reply |
|---|---:|---:|---:|---|
| 你有什么记忆？ | 1 | 0 | 1249 | 9 records in 8 files, including two project entries |
| 不是兄弟，你不是搜索到了吗？ | 1 | 0 | 1016 | Acknowledges the directory and distinguishes it from passage text |
| 在吗？ | 1 | 0 | 830 | Answers directly |
| 为什么不回复我？ | 1 | 0 | 974 | Refers to the preceding reply and confirms availability |

The final four-turn check uses 4,069 tokens. Only the first request includes an injected directory. All follow-ups retain prior conversation. No reply is blank or contains tool markup. The last reply speculates about a display issue that the test cannot establish.

A seven-turn run before the final chat wording change uses 9,780 tokens in seven requests with zero tool calls. After the same four prompts, asking `我的 MBTI 是什么？` in that session and in a new session returns INFP. Replacing INFP with ESTJ in the fictional bio and reopening the original session returns ESTJ. The resumed request excludes INFP. All three answers cite `topics/bio.md#L2` correctly. The second chat reply unnecessarily suggests opening a new session. The four-turn check above covers the revised instruction. The cross-session checks after that change use loopback only.

An initial seven-turn attempt uses eight requests and 12,015 tokens. Three chat replies contain raw tool markup despite the absence of advertised tools. No command executes. The resumed fact question uses one recall. The loopback tests force empty replies and invalid citations because the live model does not reliably produce those failures.

### Separate discovery baseline

The discovery baseline on `1b3ba1d` uses `opencode-go/deepseek-v4.1-flash`, an isolated profile and the [fictional collection and prompts](sample.ts). The normal tests never contact a provider. To reproduce with an authorized profile, create a fresh temporary directory and run the following from the repository root before using the launcher.

```sh
export RILL_HOME="$(mktemp -d)"
export RILL_KNOWLEDGE="$RILL_HOME/library"
export RILL_DB="$RILL_HOME/memory.sqlite"
node --input-type=module -e 'import { sample } from "./experiments/memory/sample.ts"; sample(process.env.RILL_HOME)'
experiments/memory/run.sh rebuild
```

Configure only the selected provider in the temporary profile. Start the launcher with `--model opencode-go/deepseek-v4.1-flash`. Run each question in a fresh session except for two resumptions. For row 7 replace INFP with ESTJ in topics/bio.md and reopen session 2. For row 9 reopen session 8. The last two prompts are “Where did I work in Shanghai?” and “Which beverage would I order?”.

A temporary observer checks the provider payloads for expected text and unrelated markers. Pi RPC supplies tool events, streamed text, saved messages and usage. Each row sums the reported uncached input, cached reads and output across model calls. Cache writes are zero. The first row shows the targeted repeat after restricting inventory tools. Other rows come from the full run. Later adjustments to path parsing, personal-question detection and single-passage file reads have automated coverage only.

| Question | Model calls | Tool calls | Input | Cache read | Output | Total | Observed result |
|---|---:|---:|---:|---:|---:|---:|---|
| 1. Overview | 1 | 0 | 1143 | 0 | 484 | 1627 | 9 records and 8 files in one scope |
| 2. MBTI | 2 | 1 | 1910 | 1536 | 170 | 3616 | INFP, bio line 2 |
| 3. Shanghai job | 1 | 0 | 341 | 1280 | 84 | 1705 | Exhibition designer, jobs line 2 |
| 4. Personal projects | 1 | 0 | 1750 | 0 | 121 | 1871 | Both projects, build lines 2 and 4 |
| 5. Career history | 1 | 0 | 1621 | 0 | 104 | 1725 | Same job and source |
| 6. First bicycle color | 3 | 2 | 757 | 4096 | 173 | 5026 | Correctly reports no evidence |
| 7. Corrected MBTI | 1 | 0 | 378 | 1280 | 255 | 1913 | ESTJ, no INFP in request |
| 8. Story setup | 1 | 0 | 1135 | 384 | 3 | 1522 | Acknowledgement |
| 9. Story resume | 1 | 0 | 124 | 1408 | 50 | 1582 | Recalls K82 without citation |
| 10. Shanghai in English | 1 | 0 | 373 | 1280 | 108 | 1761 | Correct job, answers in Chinese |
| 11. Beverage in English | 3 | 2 | 855 | 4096 | 360 | 5311 | Misses the tea preference |

The first overview also opened README unnecessarily. It used two model calls and one read, with 2,117 input, 1,536 cached and 567 output tokens. Including that attempt, 18 provider requests account for 31,879 tokens. Neither unrelated marker appears in any inspected payload. Manual comparison finds zero incorrect citations in the live answers. These observations cover a small synthetic sample.

For the seven live questions with relevant stored evidence (2–5, 7, 10 and 11), six requests or their follow-ups contain the target evidence (86%). The corresponding answers cite seven correct passage locations, counting repeated citations across questions. The deterministic first-result test hits ten of ten selected name, alias, bilingual and synonym queries. A separate semantic probe misses the beverage preference in both tests. A preference for oolong tea does not establish a specific order. A useful answer could mention that preference with uncertainty. Compare local embeddings against this baseline on a larger paraphrase set before choosing a model. No embedding service runs here.

Live compaction payloads, interactive tree summaries, concurrent file races, other providers and real private data are outside this run. See the loopback tests for the actual Pi compaction request and invalidated tool results.
