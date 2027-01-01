# Personal learning in Midi Rill

On 2027-01-01 the comparison used [Letta Code](https://github.com/letta-ai/letta-code) at f538f4740 (0.34.141), the npm tarball and Pi Roam 1.12.0. The supplied research transcript asked about tools and model-facing templates. The following observations use the implementation as evidence. Paths in the second column start at Letta Code's src directory.

| Mechanism | Source | Rill at ba6fce1 | Decision and cost |
|---|---|---|---|
| Root projection | agent/prompts/letta_root_memfs.md, agent/prompt-assets.ts, backend/local/system-prompt-compilation.ts compileLocalSystemPrompt | Shared identity promises memory in CLI, JSON lists every file | Separate product capabilities and bound navigation. A catalog lookup costs another tool call. |
| Version and restore | agent/system-prompt-resolution.ts, system-prompt-versioning.ts and backend/local/compiled-system-prompt.ts readCompiledSystemPromptFile | Worker refreshes live access and evidence | Keep Roam request hooks. Caching a second rendered prompt risks stale facts. |
| Initialization and recovery | agent/subagents/builtin/init-v2.md, memory.md and cli/helpers/memory-reminder.ts | Three predefined roots | Keep empty defaults. Importing unrelated project history would require consent. |
| Progressive disclosure | tools/impl/memory.ts memory and tools/descriptions/Memory.md | Catalog, read, search and explicit writes | Letta Memory reads directories and files. Keep Rill tool names for restored calls and enforce writes at the service. |
| Trigger | cli/helpers/post-turn-reflection.ts maybeLaunchPostTurnReflection | Quiet window and compaction | Keep batching. Step counts can overcharge for tool-heavy turns and compaction alone delays short chats. |
| Transcript | cli/helpers/reflection-transcript.ts appendTranscriptDeltaJsonl, reflection-transcript-paths.ts | Durable entry pages, owner and tool filtering | Keep bounded pages and IDs. A second transcript copy would also require withdrawal. |
| Independent learner | agent/subagents/builtin/reflection-v2.md and reflection.md, cli/helpers/reflection-launcher.ts launchReflectionSubagent | One completion inside a conversation-owned background task | Give the task its own tool conversation and aggregate usage. Preserve cancellation, memo and restart handling. |
| Integration | agent/memory-worktree.ts prepareReflectionIntegrationWorktree and finalizeReflectionMemoryWorktree, agent/memory-sync.ts and memory-post-turn-sync.ts | SQLite revision checks, Git queue and source validation | Stage in a private map with no OS handles. Keep one checked writer. Persist staged edits and a prepared commit in the run row. An interrupted run restores its draft only while the same batch and touched files still match, and drops it after owner edits, a changed batch or forgetting. |
| Retry | cli/helpers/reflection-retry.ts recordReflectionIntegrationRetry | Durable retry and leases | Letta backs off from one to thirty minutes in process. Keep Rill's durable cursor and lease recovery across restarts. |
| Recall | agent/subagents/builtin/recall.md | Only active file sources | Search eligible owner entries through Durable. Model-generated translations improve coverage but cannot guarantee a match. |
| Learning guidance | skills/builtin/letta/{initializing-memory,maintaining-core-memory,maintaining-deferred-memory,creating-skills}/SKILL.md | No procedural separation | Use short original guidance. Store procedures as inert text with evidence. Exclude scripts and installation. |
| Repair and maintenance | skills/builtin/letta/{syncing-memory-filesystem,context-doctor,self-configuration}, cli/subcommands/dream | Git queue and manual management | Defer autonomous repair and Dream. They require separate conflict, cost and permission decisions. |
| Other automation | skills/builtin/letta/{creating-mods,workflow-authoring,working-across-computers,scheduling-tasks} | No equivalent background service | Defer host modifications, synchronization and scheduling. A skill's description alone proves no runtime capability. |

The npm archive occupied 45 MiB unpacked with 25 declared dependencies. Node 26.15.1 imported dist/memory-constraints.js, memory-confinement.js and agent-presets.js directly from the unpacked package without installing dependencies. Each had a matching dist/types declaration. The manifest lists Node ^22.23.4, ^24.22.1 or ^26.15.1 and Bun >=1.3.2. Importing createMemoryConfinementLauncher does not establish sandbox enforcement. A process launcher and agent presets add no isolation to tools that only operate on supplied data. Keep Rill's existing format checks and Apache attribution. This study copies no benchmark prompts or source.

The local compiler is distinct from the API backend. The Letta server, agent SDK, OSS UI and ACP bridge are separate integration surfaces. No cloud behavior or second server was tested. Pi's installed worker exposes model completion and Durable tasks. Rill's staged adaptation exposes paged entry reads. A hosted conversation with ordinary project tools would exceed the learner's authority.

## Acceptance order

1. Verify the private prompt projection and CLI capabilities independently.
2. Observe tool results, cancellation, retries, conflict handling and no-op runs in the installed harness.
3. Test read-only recall against private entry IDs, withdrawal, missing proof and translated terms.
4. Check procedure provenance, deduplication, inert content and subsequent behavior before claiming learning.
