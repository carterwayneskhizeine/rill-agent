# pi-agent-harness (baryonlabs)

[Public repository](https://github.com/baryonlabs/pi-agent-harness). This note reads the repository on 2026-12-28 at commit `ad958fb9f193d6b04d3f245600bd9d866f5b8140` (2026-07-01, version 2.1.0, license Apache-2.0). The checkout was clean; no package installation, Pi session, model request, or test was run. Paths below are relative to that commit, and the [source map](#9-official-material-permanent-links-and-research-limits) links the files at fixed commits.

The project calls itself a "team-architecture factory" for the [Pi coding agent](https://github.com/earendil-works/pi). It is a Pi package with two parts: a meta-skill that asks a model to write agent definitions, skills, and orchestration prompts into a project, and a bundled `subagent` extension that lets a Pi agent run those definitions in separate Pi processes. Its published package is `@baryonlabs/pi-agent-harness` 2.1.0; npm reports that version as the latest and last modified on 2026-07-01. The repository has no activity after that date.

The note uses three labels. **Code** means an implemented branch or call in the repository. **Prompt** means an instruction sent to a model with no code enforcing it. **Upstream** means behavior observed in the current Pi source at `/root/Code/pi`, commit `d5c6ac060b2949b62a0ff274da7e27fb10ed0cbb` (2026-12-28), or in Pi's git history; it does not imply that this package was tested against that version.

## 1. Project positioning and investigated version

The repository started on 2026-03-27 as a Claude Code plugin under the name revfactory/harness. Commit `1781f29a1860523570cf993fc47df770f41d250a` on 2026-07-01 ported it to Pi, removed `.claude-plugin/`, and added the Pi package manifest and the bundled extension. Two tags, `v2.0.0` and `v2.1.0`, point to that day's work. In total there are 61 commits; `CHANGELOG.md` records the Claude Code history before the port.

The repository has four kinds of content:

| Part | What it actually is | Evidence |
|---|---|---|
| Pi skill | `skills/harness/SKILL.md` (430 lines) and six reference files. It is a seven-phase prompt workflow in Korean, plus a short English/Korean/Japanese README. | [`SKILL.md`](https://github.com/baryonlabs/pi-agent-harness/blob/ad958fb9f193d6b04d3f245600bd9d866f5b8140/skills/harness/SKILL.md), [`package.json`](https://github.com/baryonlabs/pi-agent-harness/blob/ad958fb9f193d6b04d3f245600bd9d866f5b8140/package.json#L51-L58) |
| Bundled extension | `extensions/subagent/index.ts` (1,015 lines) and `agents.ts` (126 lines). It registers one `subagent` tool and spawns `pi` child processes. | [`index.ts`](https://github.com/baryonlabs/pi-agent-harness/blob/ad958fb9f193d6b04d3f245600bd9d866f5b8140/extensions/subagent/index.ts), [`agents.ts`](https://github.com/baryonlabs/pi-agent-harness/blob/ad958fb9f193d6b04d3f245600bd9d866f5b8140/extensions/subagent/agents.ts) |
| Example harness | `examples/repo-audit/` contains five agent files and one orchestration prompt; no executable code. | [`examples/README.md`](https://github.com/baryonlabs/pi-agent-harness/blob/ad958fb9f193d6b04d3f245600bd9d866f5b8140/examples/README.md), [`repo-audit.md`](https://github.com/baryonlabs/pi-agent-harness/blob/ad958fb9f193d6b04d3f245600bd9d866f5b8140/examples/repo-audit/.pi/prompts/repo-audit.md) |
| Documentation and project files | `docs/quickstart.md`, `docs/experimental-dependency.md`, `docs/competitive-analysis.md`, `CONTRIBUTING.md`, `CHANGELOG.md`, README translations, a GitHub Pages site, and older `_workspace/` audit notes from the Claude Code phase. | [`docs/`](https://github.com/baryonlabs/pi-agent-harness/tree/ad958fb9f193d6b04d3f245600bd9d866f5b8140/docs), [`CHANGELOG.md`](https://github.com/baryonlabs/pi-agent-harness/blob/ad958fb9f193d6b04d3f245600bd9d866f5b8140/CHANGELOG.md) |

There is no code generator, template engine, schema validator, or test runner in the repository. "Generating a harness" means the model reads `SKILL.md` through Pi's normal skill mechanism and writes Markdown files with its ordinary file tools. The only executable code is the bundled extension. This distinction matters for every claim below: the agent definitions, team patterns, handoff rules, and governance conventions are mostly prompt instructions, even when the README presents them as product features.

## 2. Relationship with Pi

### Package shape and dependency boundary

`package.json` declares a Pi package: `"pi": { "extensions": ["./extensions/subagent/index.ts"], "skills": ["./skills"] }` ([`package.json`](https://github.com/baryonlabs/pi-agent-harness/blob/ad958fb9f193d6b04d3f245600bd9d866f5b8140/package.json#L51-L59)). It has no `dependencies`, no `scripts`, no build step, and no lockfile. Five packages are `peerDependencies` with `"*"`: `@earendil-works/pi-ai`, `@earendil-works/pi-agent-core`, `@earendil-works/pi-coding-agent`, `@earendil-works/pi-tui`, and `typebox` ([lines 60-66](https://github.com/baryonlabs/pi-agent-harness/blob/ad958fb9f193d6b04d3f245600bd9d866f5b8140/package.json#L60-L66)). The published npm files are `skills/`, `extensions/`, the READMEs, `CHANGELOG.md`, and `LICENSE`; `examples/` and `docs/` are not in the npm file list ([lines 18-26](https://github.com/baryonlabs/pi-agent-harness/blob/ad958fb9f193d6b04d3f245600bd9d866f5b8140/package.json#L18-L26)).

The package is therefore a Pi package whose extension runs inside Pi's process and whose generated files are plain Markdown. It is not a fork, not an in-process SDK adapter, and not a replacement for Pi's loop. The extension itself does not call the Pi agent loop as a library: each delegation launches the `pi` command as a child process. `README.md` says "zero companion dependencies" ([line 61](https://github.com/baryonlabs/pi-agent-harness/blob/ad958fb9f193d6b04d3f245600bd9d866f5b8140/README.md#L61) and [line 193](https://github.com/baryonlabs/pi-agent-harness/blob/ad958fb9f193d6b04d3f245600bd9d866f5b8140/README.md#L193)); in source terms this means no extra package beyond a working Pi installation, not a standalone install. Pi supplies the runtime, peer packages, model credentials, settings, and extension loader.

### Pi APIs used

The extension imports the following symbols (verified to still be exported by Pi's current source at the commit above):

| Package | Symbols | Use in the extension |
|---|---|---|
| `@earendil-works/pi-coding-agent` | `ExtensionAPI`, `CONFIG_DIR_NAME`, `getAgentDir`, `getMarkdownTheme`, `withFileMutationQueue`, `parseFrontmatter` | Register the tool; locate user and project agent directories; parse agent frontmatter; serialize temp-prompt writes; render Markdown in tool results. |
| `@earendil-works/pi-agent-core` | `AgentToolResult` | Type the streaming update callback and tool result details. |
| `@earendil-works/pi-ai` | `Message`, `StringEnum` | Type messages; build the `agentScope` enum schema. |
| `@earendil-works/pi-tui` | `Container`, `Markdown`, `Spacer`, `Text` | Custom `renderCall` and `renderResult` output. |
| `typebox` | `Type` | Tool parameter schema. |

The child process uses Pi CLI flags: `--mode json -p --no-session`, optional `--model`, optional `--tools`, optional `--append-system-prompt`, and a positional task prompt ([`index.ts`](https://github.com/baryonlabs/pi-agent-harness/blob/ad958fb9f193d6b04d3f245600bd9d866f5b8140/extensions/subagent/index.ts#L294-L330)). It reads JSON-lines events `message_end` and `tool_result_end` from stdout ([lines 342-384](https://github.com/baryonlabs/pi-agent-harness/blob/ad958fb9f193d6b04d3f245600bd9d866f5b8140/extensions/subagent/index.ts#L342-L384)).

### Provenance and port claims

The README says the package is "ported from Claude Code" and that the original at revfactory/harness was a Claude Code plugin ([README.md](https://github.com/baryonlabs/pi-agent-harness/blob/ad958fb9f193d6b04d3f245600bd9d866f5b8140/README.md#L26)). The git history confirms the first part of that story: before `1781f29`, the repository had `.claude-plugin/`, `.claude/agents/`, and a skill that used Claude Code's `TeamCreate`/`SendMessage`/`TaskCreate` model. The port commit rewrote the skill and references for Pi paths and modes.

There is a separate provenance fact for the executable part. `extensions/subagent/index.ts`, `agents.ts`, and `README.md` are byte-for-byte identical to Pi's example extension in `packages/coding-agent/examples/extensions/subagent/` as it stood at Pi commit `008c76f955ae95b6a15703064cc313fdd7b0fde0` (2026-06-18) and at `e285e90fdbf9b05934ce90168156e2aa511d9a7c` (2026-07-01, Pi 0.80.3). A line diff against Pi at either commit returns no changes. The bundled `README.md` still contains Pi example install paths such as `packages/coding-agent/examples/extensions/subagent/index.ts` ([`extensions/subagent/README.md`](https://github.com/baryonlabs/pi-agent-harness/blob/ad958fb9f193d6b04d3f245600bd9d866f5b8140/extensions/subagent/README.md#L39-L52)). Pi is MIT-licensed at those commits; this repository carries an Apache-2.0 `LICENSE`, and a search found no `NOTICE`, attribution text, or copyright statement for the copied files. That is an observed repository fact, not a legal conclusion. If anyone reuses the extension, prefer Pi's current MIT example and keep its notice.

## 3. Core code and runtime flow

### Meta-skill path: prompt-driven file generation

Pi registers the package's `skills/` directory. When the model chooses the `harness` skill or the user forces `/skill:harness`, the model reads `SKILL.md` and, on demand, the six files in `skills/harness/references/`. The workflow has a status audit in Phase 0, domain analysis in Phase 1, team-architecture design in Phase 2, agent definitions in Phase 3, skill generation in Phase 4, orchestration prompts and an `AGENTS.md` pointer in Phase 5, validation in Phase 6, and evolution/maintenance in Phase 7 ([`SKILL.md` lines 28-430](https://github.com/baryonlabs/pi-agent-harness/blob/ad958fb9f193d6b04d3f245600bd9d866f5b8140/skills/harness/SKILL.md#L28-L430)). Phase 3 requires one Markdown file per agent at `.pi/agents/{name}.md`; Phase 4 writes `.pi/skills/{name}/SKILL.md` and optional `references/`; Phase 5 writes `.pi/prompts/{name}.md` and a short pointer plus change log in the project's `AGENTS.md` ([lines 97-118](https://github.com/baryonlabs/pi-agent-harness/blob/ad958fb9f193d6b04d3f245600bd9d866f5b8140/skills/harness/SKILL.md#L97-L118), [lines 192-236](https://github.com/baryonlabs/pi-agent-harness/blob/ad958fb9f193d6b04d3f245600bd9d866f5b8140/skills/harness/SKILL.md#L192-L236), [lines 254-273](https://github.com/baryonlabs/pi-agent-harness/blob/ad958fb9f193d6b04d3f245600bd9d866f5b8140/skills/harness/SKILL.md#L254-L273)). All of this is markdown the model writes with Pi's `write`/`edit` tools; no project code parses the generated team, checks cross-references, or runs the validation checklist in code. The "생성 완료 후 확인" checklist is a list of steps for the model ([lines 401-420](https://github.com/baryonlabs/pi-agent-harness/blob/ad958fb9f193d6b04d3f245600bd9d866f5b8140/skills/harness/SKILL.md#L401-L420)).

The generated orchestration prompt is a Pi prompt template under `.pi/prompts/`. It tells the main model to call the `subagent` tool with `agentScope: "both"` and describes data paths, error handling, and a test scenario; it is not executable code ([`orchestrator-template.md` lines 1-66](https://github.com/baryonlabs/pi-agent-harness/blob/ad958fb9f193d6b04d3f245600bd9d866f5b8140/skills/harness/references/orchestrator-template.md#L1-L66)).

### Delegation path: one `subagent` tool call

The executable path starts when the main model calls `subagent`. `execute` accepts exactly one of three shapes: `{ agent, task }`, `{ tasks: [...] }`, or `{ chain: [...] }` ([`index.ts` lines 448-503](https://github.com/baryonlabs/pi-agent-harness/blob/ad958fb9f193d6b04d3f245600bd9d866f5b8140/extensions/subagent/index.ts#L448-L503)). It discovers agents from `getAgentDir()/agents` and the nearest ancestor `.pi/agents` directory, then resolves the requested mode ([lines 472-528](https://github.com/baryonlabs/pi-agent-harness/blob/ad958fb9f193d6b04d3f245600bd9d866f5b8140/extensions/subagent/index.ts#L472-L528)).

For each child, `runSingleAgent` does the following ([lines 267-429](https://github.com/baryonlabs/pi-agent-harness/blob/ad958fb9f193d6b04d3f245600bd9d866f5b8140/extensions/subagent/index.ts#L267-L429)):

1. Finds the named agent in the discovered list and returns an exit-code-1 result for an unknown name ([lines 278-292](https://github.com/baryonlabs/pi-agent-harness/blob/ad958fb9f193d6b04d3f245600bd9d866f5b8140/extensions/subagent/index.ts#L278-L292)).
2. Builds `pi --mode json -p --no-session`, adds `--model` and `--tools` when the agent file declares them, writes the agent body to a mode-0600 temp file, passes `--append-system-prompt <tmpfile>`, and appends the task text as `Task: <task>` ([lines 294-330](https://github.com/baryonlabs/pi-agent-harness/blob/ad958fb9f193d6b04d3f245600bd9d866f5b8140/extensions/subagent/index.ts#L294-L330), [`writePromptToTempFile` lines 239-247](https://github.com/baryonlabs/pi-agent-harness/blob/ad958fb9f193d6b04d3f245600bd9d866f5b8140/extensions/subagent/index.ts#L239-L247)). The child runs with `shell: false`, piped stdout/stderr, and the task's `cwd` or the parent's `cwd` ([lines 333-340](https://github.com/baryonlabs/pi-agent-harness/blob/ad958fb9f193d6b04d3f245600bd9d866f5b8140/extensions/subagent/index.ts#L333-L340)).
3. Parses JSON lines from stdout. `message_end` messages are appended to the child's message list; usage counters accumulate from assistant messages; `tool_result_end` messages are also appended; progress is sent through `onUpdate` ([lines 342-393](https://github.com/baryonlabs/pi-agent-harness/blob/ad958fb9f193d6b04d3f245600bd9d866f5b8140/extensions/subagent/index.ts#L342-L393)).
4. On close, records the exit code. If the abort signal fired, kills the child with `SIGTERM`, then `SIGKILL` after 5 seconds, and later throws `"Subagent was aborted"` ([lines 399-413](https://github.com/baryonlabs/pi-agent-harness/blob/ad958fb9f193d6b04d3f245600bd9d866f5b8140/extensions/subagent/index.ts#L399-L413)). Temporary prompt files are removed in the `finally` block ([lines 415-428](https://github.com/baryonlabs/pi-agent-harness/blob/ad958fb9f193d6b04d3f245600bd9d866f5b8140/extensions/subagent/index.ts#L415-L428)).
5. Returns the child's last assistant text as the tool result. `getFinalOutput` walks messages backward and returns the first text part of an assistant message, or an empty string ([lines 170-180](https://github.com/baryonlabs/pi-agent-harness/blob/ad958fb9f193d6b04d3f245600bd9d866f5b8140/extensions/subagent/index.ts#L170-L180)). `isFailedResult` treats a nonzero exit code or a `stopReason` of `error` or `aborted` as failure ([lines 182-191](https://github.com/baryonlabs/pi-agent-harness/blob/ad958fb9f193d6b04d3f245600bd9d866f5b8140/extensions/subagent/index.ts#L182-L191)).

### Mode behavior

- **Single**: one `runSingleAgent` call; on failure the tool result has `isError: true` and returns the error text ([lines 666-690](https://github.com/baryonlabs/pi-agent-harness/blob/ad958fb9f193d6b04d3f245600bd9d866f5b8140/extensions/subagent/index.ts#L666-L690)).
- **Chain**: steps run in array order; each task replaces the literal placeholder `{previous}` with the previous step's final assistant text; a failed step stops the chain and returns `isError: true` with the step number and error output ([lines 530-581](https://github.com/baryonlabs/pi-agent-harness/blob/ad958fb9f193d6b04d3f245600bd9d866f5b8140/extensions/subagent/index.ts#L530-L581)). There is no timeout or maximum chain length.
- **Parallel**: at most 8 tasks, at most 4 child processes at once ([lines 33-34](https://github.com/baryonlabs/pi-agent-harness/blob/ad958fb9f193d6b04d3f245600bd9d866f5b8140/extensions/subagent/index.ts#L33-L34), [lines 583-664](https://github.com/baryonlabs/pi-agent-harness/blob/ad958fb9f193d6b04d3f245600bd9d866f5b8140/extensions/subagent/index.ts#L583-L664), helper at [lines 219-237](https://github.com/baryonlabs/pi-agent-harness/blob/ad958fb9f193d6b04d3f245600bd9d866f5b8140/extensions/subagent/index.ts#L219-L237)). Each task's final output is capped at 50 KB in the text sent back to the parent model, with full results in `details` ([lines 36, 193-202, 648-654](https://github.com/baryonlabs/pi-agent-harness/blob/ad958fb9f193d6b04d3f245600bd9d866f5b8140/extensions/subagent/index.ts#L36)). The parallel return object does not set `isError` even when tasks fail; failed tasks are labeled in the summary text instead ([lines 647-663](https://github.com/baryonlabs/pi-agent-harness/blob/ad958fb9f193d6b04d3f245600bd9d866f5b8140/extensions/subagent/index.ts#L647-L663)).

The parent model receives only the final assistant text of each child (or the capped parallel summaries); the complete child message list and usage statistics stay in tool `details` for rendering. Child processes use `--no-session`, so this extension creates no child session to resume and no task record outside the parent's tool result. The generated `_workspace/` files are ordinary files written by whichever child tools are allowed; the extension does not create, read, or verify them.

### Example `repo-audit` flow

The one example is a prompt convention with five agents intended to act read-only. `/repo-audit .` asks the main model to create `_workspace/<run_id>/manifest.md`, call `subagent` in parallel mode for `architecture-scout`, `security-scout`, and `quality-scout`, then call it in chain mode for `audit-synthesizer` → `skeptic` → `audit-synthesizer` with `{previous}`, and write the final `AUDIT.md` ([`repo-audit.md` lines 1-48](https://github.com/baryonlabs/pi-agent-harness/blob/ad958fb9f193d6b04d3f245600bd9d866f5b8140/examples/repo-audit/.pi/prompts/repo-audit.md#L1-L48)). The prompt says not to commit or modify source files. Nothing in code checks that the manifest exists, that the skeptic really verified a finding, or that the model did not commit; those are instructions for the model to follow.

## 4. Key mechanisms from source

### Agent discovery and configuration

`loadAgentsFromDir` reads `*.md` files, allows regular files and symlinks, and skips unreadable files and entries without `name` or `description` ([`agents.ts` lines 26-75](https://github.com/baryonlabs/pi-agent-harness/blob/ad958fb9f193d6b04d3f245600bd9d866f5b8140/extensions/subagent/agents.ts#L26-L75)). The file body becomes the child's system prompt. `tools` is split only on commas; `model` is copied as-is ([lines 58-68](https://github.com/baryonlabs/pi-agent-harness/blob/ad958fb9f193d6b04d3f245600bd9d866f5b8140/extensions/subagent/agents.ts#L58-L68)). The skill text says tools are "space/comma separated" ([`SKILL.md` line 115](https://github.com/baryonlabs/pi-agent-harness/blob/ad958fb9f193d6b04d3f245600bd9d866f5b8140/skills/harness/SKILL.md#L115)), but a space-separated list would be passed as one tool name.

Project discovery walks from `cwd` upward to the first directory containing `.pi/agents` ([lines 85-95](https://github.com/baryonlabs/pi-agent-harness/blob/ad958fb9f193d6b04d3f245600bd9d866f5b8140/extensions/subagent/agents.ts#L85-L95)). Scope `user` loads only `~/.pi/agent/agents`; `project` loads only the found project directory; `both` loads user first and then project, so a project agent with the same name replaces a user agent in the map ([lines 97-116](https://github.com/baryonlabs/pi-agent-harness/blob/ad958fb9f193d6b04d3f245600bd9d866f5b8140/extensions/subagent/agents.ts#L97-L116)). There is no path-containment check, no file-content scan, and no trust check in this copy.

Pi's `parseFrontmatter` uses a real YAML parser. At the time of this copy an agent file that wrote `tools: [read, bash]` (a valid YAML list) would reach `frontmatter.tools?.split(",")` as an array, causing a `TypeError`. Pi fixed its example on 2026-08-14 in commit `d268454e9c347c115ac334b4abd719216e34046b` ("accept array-form `tools` in the subagent example"). The copy in this package did not receive that fix.

### Process invocation and failure handling

`getPiInvocation` chooses the child command from the parent process ([`index.ts` lines 249-263](https://github.com/baryonlabs/pi-agent-harness/blob/ad958fb9f193d6b04d3f245600bd9d866f5b8140/extensions/subagent/index.ts#L249-L263)). If `process.argv[1]` is an existing script, it runs `process.execPath` with that script; if the executable is a generic `node` or `bun`, it falls back to `pi` on `PATH`; otherwise it uses the current executable. The version here lacks the Windows Bun virtual-path check Pi added in commit `5c808e17b3971746fab04ed19c14570980687a2d` (2026-11-06).

The abort path kills only the direct child process. It sends `SIGTERM` and then `SIGKILL` after 5 seconds, and it does not signal a process group ([lines 399-409](https://github.com/baryonlabs/pi-agent-harness/blob/ad958fb9f193d6b04d3f245600bd9d866f5b8140/extensions/subagent/index.ts#L399-L409)). On abort it throws `"Subagent was aborted"` rather than returning a structured tool result ([line 413](https://github.com/baryonlabs/pi-agent-harness/blob/ad958fb9f193d6b04d3f245600bd9d866f5b8140/extensions/subagent/index.ts#L413)). There is no per-child timeout. Spawn `error` resolves the exit code as `1`, so spawn failures appear as ordinary failures without a distinct error message ([lines 395-397](https://github.com/baryonlabs/pi-agent-harness/blob/ad958fb9f193d6b04d3f245600bd9d866f5b8140/extensions/subagent/index.ts#L395-L397)).

Pi's current example changed these areas substantially in commit `aba42ae6b90fdb5e3f3e7aac0c4bd0577a761952` (2026-11-04): it added explicit pending/running/completed/failed/aborted states, kept partial child results on interruption, stopped queued work, escalated when a child ignored `SIGTERM`, preserved signal and stderr evidence, set failed tool results as errors, bounded single and chain output, and selected agents by each task's actual `cwd`. The copy in this package predates all of it.

### Permissions, project agents, and confirmation

The only code-level restriction on a child's tools is `--tools <names>` passed to Pi when the agent's frontmatter contains `tools` ([line 296](https://github.com/baryonlabs/pi-agent-harness/blob/ad958fb9f193d6b04d3f245600bd9d866f5b8140/extensions/subagent/index.ts#L296)). The skill treats that whitelist as a read-only boundary for analysis agents. If a whitelist includes `bash`, the extension cannot distinguish read-only commands from writes; the skill and the security-scout example rely on prompt text saying to use only read-only commands ([`SKILL.md` line 115](https://github.com/baryonlabs/pi-agent-harness/blob/ad958fb9f193d6b04d3f245600bd9d866f5b8140/skills/harness/SKILL.md#L115), [`agent-design-patterns.md` lines 219-231](https://github.com/baryonlabs/pi-agent-harness/blob/ad958fb9f193d6b04d3f245600bd9d866f5b8140/skills/harness/references/agent-design-patterns.md#L219-L231), [`security-scout.md` lines 1-16](https://github.com/baryonlabs/pi-agent-harness/blob/ad958fb9f193d6b04d3f245600bd9d866f5b8140/examples/repo-audit/.pi/agents/security-scout.md#L1-L16)). The child inherits the user's Pi environment, stored credentials, installed extensions, project settings, and filesystem/network access. `cwd` sets the starting directory, not a boundary.

Project-local agents are repo-controlled prompts. The only confirmation gate is at [`index.ts` lines 505-528](https://github.com/baryonlabs/pi-agent-harness/blob/ad958fb9f193d6b04d3f245600bd9d866f5b8140/extensions/subagent/index.ts#L505-L528): it runs when the scope is `project` or `both`, `confirmProjectAgents` is true, and `ctx.hasUI` is true. Two source facts weaken that gate:

1. `confirmProjectAgents` is a normal model-visible tool parameter ([lines 454-456](https://github.com/baryonlabs/pi-agent-harness/blob/ad958fb9f193d6b04d3f245600bd9d866f5b8140/extensions/subagent/index.ts#L454-L456)). The model can pass `confirmProjectAgents: false`, and `execute` then skips the prompt ([lines 476, 505](https://github.com/baryonlabs/pi-agent-harness/blob/ad958fb9f193d6b04d3f245600bd9d866f5b8140/extensions/subagent/index.ts#L476)). The README says the tool prompts for confirmation but does not mention that the model controls the switch ([README.md line 220](https://github.com/baryonlabs/pi-agent-harness/blob/ad958fb9f193d6b04d3f245600bd9d866f5b8140/README.md#L220)).
2. In a non-interactive or otherwise UI-less context, `ctx.hasUI` is false and the whole block is skipped even with the default `confirmProjectAgents: true`.

Pi's current example handles project trust differently: commit `8af7690c4f0c41fad274620829c75a3243d07aa3` (2026-08-18) skips the prompt only when `ctx.isProjectTrusted()` is true and the agent comes from that trusted project's `.pi/agents` directory; agents reached through another task `cwd` still prompt. This copy does not call `ctx.isProjectTrusted()`. The old copy also discovers agents from the dispatcher's `ctx.cwd`, not from each task's `cwd`; the November Pi commit above fixed that too.

The generated `repo-audit` agents are read-only because their frontmatter omits `write` and `edit`; `security-scout` includes `bash` with a prompt-only restriction. This is a useful convention, not a sandbox. Any prompt injection inside a repository file the agent reads is data the model may act on, and a child with `bash` or `write` can change files the user did not intend.

### Skill workflow, team patterns, and prompt-only conventions

The skill defines six architecture patterns and maps them to the extension's three modes: pipeline → chain; fan-out/fan-in → parallel then main-agent integration; expert pool → single; producer-reviewer → chain; supervisor → the main model calling parallel repeatedly; hierarchical delegation → two-level delegation ([`agent-design-patterns.md` lines 87-159](https://github.com/baryonlabs/pi-agent-harness/blob/ad958fb9f193d6b04d3f245600bd9d866f5b8140/skills/harness/references/agent-design-patterns.md#L87-L159)). The reference also adds a file-based handoff schema with `CONTEXT`, `OUTPUT`, `EVIDENCE`, `OPEN`, and `NEXT` fields because Pi has no live message channel between agents ([lines 70-85](https://github.com/baryonlabs/pi-agent-harness/blob/ad958fb9f193d6b04d3f245600bd9d866f5b8140/skills/harness/references/agent-design-patterns.md#L70-L85)). Version 2.1.0 added complexity triage, a run manifest under `_workspace/<run_id>/manifest.md`, an evidence-based review gate with a bounded repair pass, and human checkpoints plus a no-auto-commit rule ([`orchestrator-template.md` lines 185-239](https://github.com/baryonlabs/pi-agent-harness/blob/ad958fb9f193d6b04d3f245600bd9d866f5b8140/skills/harness/references/orchestrator-template.md#L185-L239)). All of these live in Korean prompt text. The skill's frontmatter description is Korean ([`SKILL.md` lines 1-4](https://github.com/baryonlabs/pi-agent-harness/blob/ad958fb9f193d6b04d3f245600bd9d866f5b8140/skills/harness/SKILL.md#L1-L4)); the English and Japanese READMEs advertise triggers in those languages, but the instructions the model actually reads are Korean. No English or Chinese translation of the skill and references exists in the repository.

Model tiering is also prompt text. `SKILL.md` names `claude-opus-4-7`, `claude-sonnet-4-5`, and `claude-haiku-4-5` as standard IDs ([line 24](https://github.com/baryonlabs/pi-agent-harness/blob/ad958fb9f193d6b04d3f245600bd9d866f5b8140/skills/harness/SKILL.md#L24)), and the example agents use them. The extension passes whatever string is in the agent's `model` field to `--model`; whether the string resolves is left to Pi and the provider. These names come from the Claude Code era and were not checked against the current Pi model catalog.

### Tests, CI, maintenance, and drift from Pi

The repository contains no test files, no `scripts/` directory, and no `.github/workflows/` directory. `.github/` holds only issue templates and a pull request template. `CONTRIBUTING.md` says CI runs `npx markdownlint '**/*.md'`, `npx yaml-lint .github/`, and `python scripts/validate_skills.py (if present)`, and says CI passes before tags ([`CONTRIBUTING.md` lines 99-107, 174-177](https://github.com/baryonlabs/pi-agent-harness/blob/ad958fb9f193d6b04d3f245600bd9d866f5b8140/CONTRIBUTING.md#L99-L107)). The repository has no workflow file to run those checks, and the validation script path does not exist. `docs/experimental-dependency.md` promises a hotfix branch within 24 hours if the extension fails against Pi, and updates within 72 hours of a Pi extension-API change ([table lines 90-99](https://github.com/baryonlabs/pi-agent-harness/blob/ad958fb9f193d6b04d3f245600bd9d866f5b8140/docs/experimental-dependency.md#L90-L99)). The repository's last commit and npm publication are both 2026-07-01.

Upstream has moved since then. Pi's checkout on 2026-12-28 is version 1.12.0 at commit `d5c6ac060b2949b62a0ff274da7e27fb10ed0cbb`; on 2026-07-01 it was 0.80.3. Changes relevant to this package include:

- Pi added native MCP support and codemode in version 0.87.1 on 2026-09-29 (commit `8562bcf66a8eeefdf75ddd231ca9d7aa7d64f86e`). The package's README, `SKILL.md`, and dependency note still say Pi has no MCP. At the current Pi commit, `packages/coding-agent/docs/mcp.md` documents the native MCP client and `packages/coding-agent/src/extensions/mcp` is built in. Pi still has no built-in subagent tool; `subagent` is listed among example extensions ([Pi extensions guide](https://github.com/earendil-works/pi/blob/d5c6ac060b2949b62a0ff274da7e27fb10ed0cbb/packages/coding-agent/docs/extensions.md#L3389)).
- Pi's current example has the array-`tools` fix, trust-aware confirmation, the progress/failure/cancellation/output work, and the Windows Bun path fix. The copied extension has none of them.
- Static import compatibility looks intact: the current Pi source still exports `CONFIG_DIR_NAME`, `getAgentDir`, `getMarkdownTheme`, `withFileMutationQueue`, and `parseFrontmatter`; `AgentToolResult`, `StringEnum`, and the TUI components still exist; and `--mode`, `--no-session`, `--tools`, `--model`, and `--append-system-prompt` are still CLI options. This is a source-level check, not a run. The old extension's runtime behavior against Pi 1.12.0 is untested.

The repository also keeps older Claude Code-era files: `_workspace/` audit notes dated 2026-03/04, `index.html`, `privacy.html`, `sitemap.xml`, and a Google verification file. Several of those still describe the Claude Code plugin. They are not loaded by Pi.

## 5. Mermaid architecture and runtime sequence diagrams

The first diagram shows the two paths that exist in the source: the main Pi process loads the skill and prompt text, and the extension spawns a separate Pi process for each delegation. The child writes to the project only through whatever tools its `--tools` whitelist grants.

```mermaid
flowchart TB
    subgraph Parent["Parent Pi process"]
        U["User prompt or /command"]
        SK["harness skill<br/>skills/harness/SKILL.md"]
        PR[".pi/prompts/*.md"]
        M["Main model loop"]
        T["subagent tool<br/>extensions/subagent/index.ts"]
        D["discoverAgents<br/>agents.ts"]
    end

    subgraph Project["Project files"]
        A[".pi/agents/*.md"]
        S[".pi/skills/*/SKILL.md"]
        P[".pi/prompts/*.md"]
        G["AGENTS.md pointer"]
        W["_workspace/run_id/ artifacts"]
    end

    subgraph Child["Child Pi process, one per delegation"]
        C["pi --mode json -p --no-session<br/>optional --model and --tools<br/>--append-system-prompt temp file"]
        CM["Child model loop"]
    end

    UA["~/.pi/agent/agents/*.md"]

    U --> M
    SK --> M
    PR --> M
    M -->|"write via file tools"| A
    M -->|"write via file tools"| S
    M -->|"write via file tools"| P
    M -->|"write pointer"| G
    M -->|"tool call with agentScope both"| T
    T --> D
    D --> UA
    D --> A
    T -->|"spawn with task"| C
    C --> CM
    CM -->|"stdout JSON events"| T
    T -->|"final text and details"| M
    CM -->|"allowed tools only"| W
    M -->|"read and integrate"| W
```

The sequence below follows one delegation, including the confirmation check and the stdout event loop. The meta-skill generation branch is shown only as a summary because it is model-written Markdown, not a function call.

```mermaid
sequenceDiagram
    autonumber
    participant U as User
    participant M as Main Pi model
    participant T as subagent tool
    participant D as discoverAgents
    participant C as Child Pi process
    participant F as Project files

    U->>M: /repo-audit . or request to build a harness
    alt build a harness
        M->>F: write .pi/agents, .pi/skills, .pi/prompts and AGENTS.md pointer
    else delegate work
        M->>T: subagent call with agentScope both and one mode
        T->>D: discoverAgents(ctx.cwd, scope)
        D-->>T: user and project AgentConfig list
        T->>T: validate mode and confirm project agents if UI and enabled
        T->>T: write system prompt to mode-0600 temp file
        T->>C: spawn pi --mode json -p --no-session ... Task: task
        loop until child closes
            C-->>T: JSON message_end and tool_result_end
            T-->>M: onUpdate progress in tool details
            C->>F: read or write through allowed child tools
        end
        C-->>T: close event with exit code
        T-->>M: final assistant text plus full details
        M->>F: read intermediates and write final output
    end
    M-->>U: final answer
```

## 6. Reusable npm packages and public APIs

| Package or API | License and status | What can be reused | Limits |
|---|---|---|---|
| [`@baryonlabs/pi-agent-harness`](https://www.npmjs.com/package/@baryonlabs/pi-agent-harness) 2.1.0 | Apache-2.0; npm published 2026-07-01; latest at the time of reading | The `harness` skill text and references; the bundled `subagent` extension as an example of a Pi package manifest. | No library API; only works as a Pi package with Pi installed and authenticated. The extension is an unmaintained copy of Pi's old example with the bugs listed above, and its provenance is Pi's MIT example with no attribution file found. The npm tarball excludes `examples/` and `docs/`. |
| Pi's current subagent example | MIT; maintained in Pi's repository | The newer implementation of the same single/parallel/chain tool, including tests and fixes; documentation of Pi's extension API in practice. | It is an example source directory, not a published npm package. It still spawns `pi` child processes and is not a sandbox. |
| Pi extension API symbols | MIT; current Pi source | `pi.registerTool`, `ExtensionAPI`, `parseFrontmatter`, `getAgentDir`, `CONFIG_DIR_NAME`, `withFileMutationQueue`, `AgentToolResult`, `StringEnum`, TUI components, Typebox schemas. | This package pins none of them (`"*"` peer ranges), and its skill text assumes Pi's project layout (`.pi/agents`, `.pi/skills`, `.pi/prompts`). |
| Handoff schema and manifest conventions | Prompt text in this repository | The five-field handoff (`CONTEXT`, `OUTPUT`, `EVIDENCE`, `OPEN`, `NEXT`) and `_workspace/<run_id>/manifest.md` as a lightweight record of a run. | These are suggestions in prompts; there is no parser, validator, or task store. |

No npm package in this repository provides the six team patterns, the meta-skill logic, or a task runtime. They exist only as Markdown instructions.

## 7. Reference value for Rill

Rill's [architecture](../../architecture.md) uses published Pi libraries and uses native Durable turns and owns its permissions and checks. The value of this project is therefore limited to ideas that can be tested separately; it is not a component Rill should add.

- **Structured handoff and run artifacts.** The five-field handoff schema and the `manifest.md` idea are small, readable conventions that match the [Phase 3 task work](../../phase.md#phase-3--tasks-and-coordination) language of verified results and remaining work. Rill's [task records](../../architecture.md#saved-tasks) live in its own store with code-enforced state. A worker's report, once Rill has workers, could use the same separation between output, evidence, open questions, and next step, so the main assistant can tell a claim from checked evidence.
- **Bounded review and human control.** The product-reviewer template, evidence-based `PASS`/`FAIL` review, fixed repair pass, and no-auto-commit rule are useful prompts for later delegated workers. They do not replace Rill's checks: the extension only inspects process exit code and stop reason, and the repo-audit verification is another model call, not an independent check. Rill should keep its own file read-back and command checks.
- **Skill authoring and evaluation guidance.** The references on progressive disclosure, trigger descriptions, near-miss trigger tests, and with-skill versus without-skill comparison are concrete checklists for writing Skills ([`skill-writing-guide.md`](https://github.com/baryonlabs/pi-agent-harness/blob/ad958fb9f193d6b04d3f245600bd9d866f5b8140/skills/harness/references/skill-writing-guide.md), [`skill-testing-guide.md`](https://github.com/baryonlabs/pi-agent-harness/blob/ad958fb9f193d6b04d3f245600bd9d866f5b8140/skills/harness/references/skill-testing-guide.md)). Rill already has trusted project instructions and a bounded Skill tool ([Phase 2 step 3](../../phase.md#step-3--project-instructions-and-skills-complete)); this project shows one way to test whether a Skill changes the result, though its tests are prompts for the model, not an automated suite.
- **Separation of who and how.** The idea that an agent definition describes the role and tools while a Skill describes the procedure is compatible with Rill's own separation of project instructions, Skills, and task instructions. It can inform how Rill words future worker definitions without copying the whole prompt.
- **Process isolation as a delegation boundary.** Each child has a separate context window and receives only its task prompt and agent body. That is a simple context-isolation example for the [external coding-agent adapter](../../phase.md#phase-3--tasks-and-coordination) in later work. The gaps in this implementation also form a checklist for Rill's adapter: per-child timeout, process-group cancellation, tool and filesystem limits, a model-independent confirmation path, and independent verification of outputs.

For the current in-progress Phase 2 step 5, Harness efficiency, the package offers no measured loop or token improvement. It adds whole Pi processes and repeated context loading, and it has no experiment, benchmark, or measurement code. Its value is readability of the prompt patterns, not evidence for a loop change.

## 8. Parts not suitable for Rill

- **The runtime model.** The extension needs the Pi executable, Pi's extension loader, Pi's user profile, peer packages, and CLI flags. Rill deliberately runs without starting the Pi CLI or loading a Pi profile ([architecture](../../architecture.md#implementation-boundaries)). Using this extension would move work back into Pi subprocesses with Pi's own settings and trust rules, and would bypass Rill's grant checks and [CLI mode boundary](../../architecture.md#runtime-flow).
- **Model-controlled and UI-only confirmation.** `confirmProjectAgents` is a tool parameter the model sets, and the confirmation block runs only when `ctx.hasUI` is true ([`index.ts` lines 454-456, 505](https://github.com/baryonlabs/pi-agent-harness/blob/ad958fb9f193d6b04d3f245600bd9d866f5b8140/extensions/subagent/index.ts#L505)). Project agents are repository-controlled prompts, and the old copy accepts symlinks and discovers agents by walking up parent directories. Rill's permission model requires current process grants that no saved conversation, tool result, or project instruction can widen. This code cannot be reused as a permission layer.
- **Weak execution isolation and cleanup.** The child inherits the parent's credentials, environment, filesystem, and network. `cwd` is not a sandbox. Read-only Bash is only a prompt request. The abort path signals the direct child PID, not its descendants, and throws instead of returning a structured result. Parallel failures are not marked `isError`, and single and chain outputs are not capped. These are the exact areas Pi later fixed in its example; using the stale copy would reintroduce them.
- **No task state, recovery, or duplicate-effect protection.** Children use `--no-session`; no task ID, journal, resume, or verification record exists outside the parent's tool details. A process crash or cancellation loses the child's partial state except where the prompt told it to write files. Rill's [task records](../../architecture.md#saved-tasks) have persistence, recovery and an explicit unknown outcome after an interrupted effect; this extension has none.
- **Prompt-defined quality claims.** "6 patterns", verification gates, bounded repair, no-auto-commit, model tiering, and trigger tests are all text instructions. There is no deterministic template engine, schema check, test suite, or CI. The repository's own `_workspace` audit from the Claude Code phase already noted missing tests and CI, and the Pi port still has neither.
- **Stale documentation and maintenance mismatch.** The repository has no commits after 2026-07-01 and claims monitoring and hotfix commitments that its history does not show. Its README and skill still say Pi has no MCP, which stopped being true in Pi 0.87.1. The bundled extension is an old copy of Pi's example without the later reliability fixes. Its skill and references are Korean only, and its examples hardcode older Claude model names.
- **Provenance risk for direct copying.** The repository is Apache-2.0, but the extension files match Pi's MIT-licensed example verbatim and no attribution or notice was found. Rill should not copy those files without keeping source attribution clear; for reference, read Pi's current example instead. Rill also should not copy large prompt text into its own system prompt; only the concrete design ideas are worth restating in Rill's own words.

## 9. Official material, permanent links, and research limits

Permanent links for this package (all at `ad958fb9f193d6b04d3f245600bd9d866f5b8140` unless noted):

- [Repository tree](https://github.com/baryonlabs/pi-agent-harness/tree/ad958fb9f193d6b04d3f245600bd9d866f5b8140), [npm package](https://www.npmjs.com/package/@baryonlabs/pi-agent-harness).
- [`README.md`](https://github.com/baryonlabs/pi-agent-harness/blob/ad958fb9f193d6b04d3f245600bd9d866f5b8140/README.md), [`package.json`](https://github.com/baryonlabs/pi-agent-harness/blob/ad958fb9f193d6b04d3f245600bd9d866f5b8140/package.json), [`CHANGELOG.md`](https://github.com/baryonlabs/pi-agent-harness/blob/ad958fb9f193d6b04d3f245600bd9d866f5b8140/CHANGELOG.md), [`CONTRIBUTING.md`](https://github.com/baryonlabs/pi-agent-harness/blob/ad958fb9f193d6b04d3f245600bd9d866f5b8140/CONTRIBUTING.md).
- [`skills/harness/SKILL.md`](https://github.com/baryonlabs/pi-agent-harness/blob/ad958fb9f193d6b04d3f245600bd9d866f5b8140/skills/harness/SKILL.md), [`agent-design-patterns.md`](https://github.com/baryonlabs/pi-agent-harness/blob/ad958fb9f193d6b04d3f245600bd9d866f5b8140/skills/harness/references/agent-design-patterns.md), [`orchestrator-template.md`](https://github.com/baryonlabs/pi-agent-harness/blob/ad958fb9f193d6b04d3f245600bd9d866f5b8140/skills/harness/references/orchestrator-template.md), [`team-examples.md`](https://github.com/baryonlabs/pi-agent-harness/blob/ad958fb9f193d6b04d3f245600bd9d866f5b8140/skills/harness/references/team-examples.md), [`skill-writing-guide.md`](https://github.com/baryonlabs/pi-agent-harness/blob/ad958fb9f193d6b04d3f245600bd9d866f5b8140/skills/harness/references/skill-writing-guide.md), [`skill-testing-guide.md`](https://github.com/baryonlabs/pi-agent-harness/blob/ad958fb9f193d6b04d3f245600bd9d866f5b8140/skills/harness/references/skill-testing-guide.md), [`qa-agent-guide.md`](https://github.com/baryonlabs/pi-agent-harness/blob/ad958fb9f193d6b04d3f245600bd9d866f5b8140/skills/harness/references/qa-agent-guide.md).
- [`extensions/subagent/index.ts`](https://github.com/baryonlabs/pi-agent-harness/blob/ad958fb9f193d6b04d3f245600bd9d866f5b8140/extensions/subagent/index.ts), [`agents.ts`](https://github.com/baryonlabs/pi-agent-harness/blob/ad958fb9f193d6b04d3f245600bd9d866f5b8140/extensions/subagent/agents.ts), [`extensions/subagent/README.md`](https://github.com/baryonlabs/pi-agent-harness/blob/ad958fb9f193d6b04d3f245600bd9d866f5b8140/extensions/subagent/README.md).
- [`examples/repo-audit/README.md`](https://github.com/baryonlabs/pi-agent-harness/blob/ad958fb9f193d6b04d3f245600bd9d866f5b8140/examples/repo-audit/README.md), [`repo-audit.md` prompt](https://github.com/baryonlabs/pi-agent-harness/blob/ad958fb9f193d6b04d3f245600bd9d866f5b8140/examples/repo-audit/.pi/prompts/repo-audit.md), [the five agent files](https://github.com/baryonlabs/pi-agent-harness/tree/ad958fb9f193d6b04d3f245600bd9d866f5b8140/examples/repo-audit/.pi/agents).
- [`docs/experimental-dependency.md`](https://github.com/baryonlabs/pi-agent-harness/blob/ad958fb9f193d6b04d3f245600bd9d866f5b8140/docs/experimental-dependency.md), [`docs/quickstart.md`](https://github.com/baryonlabs/pi-agent-harness/blob/ad958fb9f193d6b04d3f245600bd9d866f5b8140/docs/quickstart.md), [`docs/competitive-analysis.md`](https://github.com/baryonlabs/pi-agent-harness/blob/ad958fb9f193d6b04d3f245600bd9d866f5b8140/docs/competitive-analysis.md), [original Claude Code project](https://github.com/revfactory/harness), [Claude Code A/B study](https://github.com/revfactory/claude-code-harness).

Pi references used for provenance and drift checks:

- [Pi repository](https://github.com/earendil-works/pi); local current checkout `d5c6ac060b2949b62a0ff274da7e27fb10ed0cbb` (1.12.0).
- [Pi's subagent example index](https://github.com/earendil-works/pi/blob/008c76f955ae95b6a15703064cc313fdd7b0fde0/packages/coding-agent/examples/extensions/subagent/index.ts) and [agents](https://github.com/earendil-works/pi/blob/008c76f955ae95b6a15703064cc313fdd7b0fde0/packages/coding-agent/examples/extensions/subagent/agents.ts) at the matching 2026-06-18 commit; [same example at 2026-07-01](https://github.com/earendil-works/pi/tree/e285e90fdbf9b05934ce90168156e2aa511d9a7c/packages/coding-agent/examples/extensions/subagent).
- Later Pi example fixes: [array-form tools](https://github.com/earendil-works/pi/commit/d268454e9c347c115ac334b4abd719216e34046b), [trust-aware confirmation](https://github.com/earendil-works/pi/commit/8af7690c4f0c41fad274620829c75a3243d07aa3), [progress, failure, cancellation, cwd, and output limits](https://github.com/earendil-works/pi/commit/aba42ae6b90fdb5e3f3e7aac0c4bd0577a761952), [Windows Bun path](https://github.com/earendil-works/pi/commit/5c808e17b3971746fab04ed19c14570980687a2d).
- [Pi native MCP commit](https://github.com/earendil-works/pi/commit/8562bcf66a8eeefdf75ddd231ca9d7aa7d64f86e) and [current MCP guide](https://github.com/earendil-works/pi/blob/d5c6ac060b2949b62a0ff274da7e27fb10ed0cbb/packages/coding-agent/docs/mcp.md); [current extensions guide](https://github.com/earendil-works/pi/blob/d5c6ac060b2949b62a0ff274da7e27fb10ed0cbb/packages/coding-agent/docs/extensions.md).

Research limits and unverified claims:

- The reading was static. The package was not installed, Pi was not run, no subagent was spawned, and no generated harness was executed. Line numbers and behavior claims are relative to the commits named above.
- The npm registry was queried only for version, publication time, and manifest metadata; the tarball contents were not downloaded or inspected.
- The repository has no tests or CI, so there are no project-run results to report. The README's comparative download figures, the "40+ harness packages" survey, and the +60% A/B study belong to author statements or the earlier Claude Code project; they were not independently verified here.
- Comments about Pi's current capabilities come from reading Pi source and docs at `d5c6ac0`; they are not a runtime compatibility test against Pi 1.12.0. Later Pi changes can alter the extension's behavior.
- The license and provenance statements describe files and headers observed in the checkouts; they are not legal advice.
