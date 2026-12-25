# Memory in the existing Pi CLI

[Trial 1](../../docs/phase.md#trial-1-memory-in-the-existing-pi-cli) runs the installed Pi CLI against fictional records and a scripted HTTP endpoint on the loopback interface. Pi runs its own agent loop, model adapter, session manager and tools. The endpoint selects calls deterministically, copies revisions from tool results and echoes results. This verifies the data that reaches a model. It does not measure a language model's choice of search terms, tool use or answer quality.

## Run

Use a Unix environment with a writable `/tmp`, `pi` on PATH and Node with native TypeScript support and `node:sqlite` including FTS5 trigrams. Pi supplies TypeBox to the extension. No package install, login or remote model is needed.

Run the CLI experiment from the repository root.

```sh
node experiments/memory/trial.test.ts
```

Run all tests, including the independent storage checks.

```sh
node --test experiments/memory/*.test.ts
```

[The runner](pi.ts) starts Pi in RPC mode and waits for `agent_settled` after each prompt. Each run creates a private temporary directory with separate data, home, configuration, sessions and working paths. Pi inherits only PATH from the parent. Startup networking, cache warming, retries, automatic compaction, MCP, built-in tools, project context and resource discovery are disabled. Only the extension run adds `-e` with the absolute path to [extension.ts](extension.ts). The server checks requests in memory. Test cleanup removes the temporary directory. A forced process termination can leave synthetic files under `/tmp/rill-memory-*`.

## What the tests check

The [CLI test](trial.test.ts) uses [fixed inputs](fixtures.ts) and checks the entire decoded request body, including the prompt before each tool call and each follow-up. The table records the observed results on the repository baseline `f77f6e8` with Node 26.15.1. Pi CLI 1.10.0 and 1.11.0 both pass the same checks across 45 HTTP requests per run. The endpoint performs no inference and reports no token usage.

| Check | Observed result |
| --- | --- |
| Same Chinese question in stock Pi and a fresh session with the extension | Stock Pi advertises zero tools and receives no sample records. With the extension, Pi advertises exactly four tools. After a previous session saves the note, `Atlas 简历` returns the layout note and dated export episode with their sources. The diary and similar project stay out of every request. |
| Update and forget | Pi uses the revision from a lookup in the same prompt. The next request contains a completion notice without the superseded note or forgotten episode. A still-running session and new sessions retrieve only current data. Attempts to reuse stale revisions and the removed ID fail. |
| Stored history | The test verifies an old tool result in Pi history and loads a separate saved session with a synthetic compaction entry. Pi exposes the stale summary through `get_messages`. The resumed session sends neither the summary nor either obsolete value. |
| Rebuild and direct edits | Rebuilding keeps the correction and omits the deleted episode. After an external Markdown edit, both sessions retrieve the new text. After file removal both return no matches before and after another rebuild. The diary still works in a separate local lookup. |

The [storage tests](store.test.ts) also exercise numeric updates across database connections, stale index hits, restored copies of deleted notes, invalid paths and malformed inputs. A direct trigram query misses the two-character term `简历`. The short-term lookup finds both expected records.

## Storage and limits

[The store](store.ts) uses one Markdown file per narrative note. The filename stem is the stable ID. Each file starts with `Scope`, `Date` and `Source` lines followed by a blank line and the body. SQLite owns dated episodes and numeric metrics. A digest detects edits, and a new revision identifies each observed change. A removed ID remains reserved with no text, digest or revision. The search table is disposable.

Recall requires a scope and up to twelve space-separated literal terms. FTS5 matches terms of three or more characters. SQLite substring checks cover shorter terms. The store verifies hits against current records and returns at most five. The small trial scans all local notes during reconciliation. Scope filters results but does not enforce permissions. There is no semantic matching or detection of a fact saved under another ID.

The extension sends only the latest user prompt and its tool exchanges. This sacrifices ordinary conversational continuity. It rechecks retrieved revisions before the next model call and replaces invalid exchanges with a notice. The extension cancels compaction and tree navigation. The test exercises replay of a prepared summary, not live summary generation. Forgetting removes active records. It does not erase Pi history, backups or requests already delivered. Opening an old transcript without the extension bypasses filtering.

SQLite serializes tool writes. An external editor can still race a file replacement, and Markdown and SQLite cannot commit atomically together. Crash recovery, malicious concurrent file changes, remote providers, interactive terminal behavior and real personal data are outside this trial.
