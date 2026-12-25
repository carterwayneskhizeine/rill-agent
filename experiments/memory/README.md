# Memory in the existing Pi CLI

[Trial 1](../../docs/phase.md#trial-1-memory-in-the-existing-pi-cli) uses Pi's terminal, agent loop, tools, session files and compaction. The [extension](extension.ts) adds personal memory. Use a disposable copy of fictional material while testing. Every indexed paragraph is eligible for retrieval. A remote provider receives the selected text and conversation.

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

In Pi, ask `Atlas 简历` for automatic lookup or enter `Use recall with scope library and query "Atlas 简历". Cite the source.` for an explicit tool request. Use `/compact`, `/fork` and `/tree` for Pi session operations. Press Ctrl+D on an empty input to exit. For a reproducible run without a model or credentials, use the tests below.

## Sources and retrieval

- [Topic import](topics.ts) reads non-hidden Markdown files recursively, skipping symlinks inside the directory. A blank line, ATX heading or list item starts a new passage. Each passage carries its heading path, relative filename, first line, UTC file modification date, revision and an ID derived from the path and passage position. The date describes the file. It does not establish when an event happened. Moving text can change its ID. Recreating a file imports its contents again with fresh revisions after an observed deletion. Edit or remove these read-only sources in the editor.
- [Managed records](store.ts) use the original trial format. Each note under `$RILL_HOME/data` has a filename ID, Scope, Date and Source lines, a blank line and a body. SQLite owns dated episodes and numeric metrics. The remember, update and forget tools operate on managed records. A removed managed ID stays reserved. Changes require the current revision.
- The store rescans the small collection before retrieval, verification and writes. It checks FTS5 hits against current text and uses substring checks for terms shorter than three characters. Recall accepts a scope and up to twelve space-separated literal terms. Use scope library for topics. Automatic retrieval segments the prompt, skips common words and searches across scopes. Every retained term must match. This can miss natural questions and paraphrases. A scope filters search results and grants no access control.
- [Context selection](context.ts) adds up to two automatic excerpts on the opening request of a turn. Automatic results and recall calls together may supply up to five records. The estimated token budgets are 1,024 for automatic retrieval and 2,048 total per turn. The extension charges one token per UTF-8 byte of serialized results including metadata, a conservative estimate for byte-level BPE. Provider framing, tool definitions and ordinary conversation are outside this budget. The extension shortens long passages around a matching term and skips results that do not fit.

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

The following results use the working tree based on `d0e026d`, Node 26.15.1 and Pi CLI 1.11.0.

| Evidence | Result |
| --- | --- |
| Deterministic [storage](store.test.ts) and [topic](topics.test.ts) checks | Five tests pass. They exercise Chinese substrings, mixed terms, similar project names, attribution, long passages, budget boundaries, stale hits, concurrent connections, revisions, deletion, file recreation and rebuild. |
| [Pi tools](trial.test.ts) | Stock Pi advertises no tools. The extension executes all four tools. Across 45 HTTP requests, fresh, active and resumed sessions exclude retired data after mutation, including a prepared stale summary. Direct file edits and removals survive rebuilding. |
| [Pi session operations](conversation.test.ts) | The launcher runs the installed CLI. Ordinary user and assistant turns survive a fork. After a direct edit and restart, a linked answer disappears while an ordinary reply survives. The test checks automatic and requested excerpts, unrelated private data, the actual manual compaction request after deletion, and the resulting summary after resume. |

## Live model acceptance

The separate live check runs Pi in RPC mode with `opencode-go/deepseek-v4.1-flash`, a temporary profile, only the selected provider credential and fictional data. The commands above never call that provider. A temporary observer inspects `before_provider_request` payloads for an unrelated private marker, a similar project and retired values. Pi's manual compaction request bypasses this observer. The live check examines the resulting summary and the next request after resume. The loopback test separately checks the raw compaction request.

To repeat with an authorized provider, use the launcher and select the model in the isolated profile. Keep the two sessions on the same database.

1. Create projects.md with an Atlas résumé paragraph, a separate private paragraph and an Atlas2 résumé. Set a temporary trip code in chat, ask for it again, then ask `Atlas简历？`. Check the selected paragraph and line number.
2. Ask Pi to remember a badge number as a note with ID badge and scope Atlas. In a new session, ask for the badge number and source, then correct the number and source. Check the managed file and tool result.
3. Edit the résumé in projects.md and reopen the first session. Check the new résumé and badge, then ask Pi to forget the badge. Verify removal on disk. Delete projects.md, rebuild the index and check the temporary trip code.
4. Compact, reopen the session and ask Pi to search both scopes. Verify that neither deleted record returns.

**Observed result.** The full live run passes these checks. Pi executes all four memory tools. The model cites the correct paragraph and the corrected badge source. The tools confirm both mutations directly. The trip code survives deletion and rebuilding. After compaction and resume the model reports both records missing. All 20 observed provider payloads exclude the private marker and the similar project. Each subsequent payload excludes the retired identifiers after the relevant change. The summary also excludes those identifiers.

The model can make redundant searches. One badge question triggers six recall calls. Preliminary runs show repeated lookups after successful writes, an inaccurate source description and an empty confirmation when the model supplies the acknowledgement. The final run establishes one successful sequence. It does not measure reliability across runs. Provider token costs, mixed tool batches, interactive tree summaries, automatic overflow recovery, concurrent external edits and real private materials remain unverified.
