# Alma

[Public repository](https://github.com/yetone/alma). Alma is a desktop and phone client for driving AI coding agents, and it is also an agent harness of its own, with skills, MCP, a built-in browser, channels such as Telegram, and a local memory store. This note describes how Alma implements a personal assistant: its memory system, its Skill learning, its always-on agent and scheduled work, and its delegation to other agents. It closes with what in Alma bears on [Rill's design](../../architecture.md). The [reference index](../README.md) records the reading date.

Everything below was read in the local clone on 2026-12-25, at head `51fb4715443e76aa2e7836e2440514f73c33e23b` (version 0.4.3034), which matches upstream `main` on that date. Alma was not installed, run, or modified. Statements come from source code and tests unless marked otherwise; documented-but-unimplemented behavior and inferences are labeled.

## What the product is

Alma has two faces. As a client, it shows every Claude Code, Codex, and pi agent as a chat, tells the user which one needs them, and lets them answer from the desk or the phone; the agents themselves run in [herdr](https://herdr.dev), a terminal multiplexer that keeps agent processes alive in panes. As a harness, Alma runs its own agent loop against most model providers, with its own tools, skills, memory, and scheduling.

| Part | What it runs |
|---|---|
| Desktop and browser UI | A native Go app in `desktop-native/` (since 0.4.491 the only UI; the earlier React renderer was deleted). |
| `alma-server` (backend) | TypeScript on Node in `electron/`: REST + WebSocket API, SQLite, model providers, channels, relay, push. Despite the folder name, no Electron is left; the headless server runs as the desktop app's sidecar. |
| Go port | `server-go/` owns the port and runs the Node server as a child for what is not ported yet. Over 200 packages are ported, including chat turns, memory retrieval and consolidation, skills, cron, and the personal agent. |
| iOS and Android | Native apps that reach the desktop through an end-to-end-encrypted relay (`relay-server/`, deployed on Cloudflare Workers) and push notifications. |
| `bin/alma` CLI | A Node script that calls the server's HTTP API. It is the surface agents use to read Alma's state and act, and the surface Alma's bundled skills are written against. |

One structural fact matters for every claim below: **most subsystems exist twice**, once in TypeScript and once in Go. A "go-bridge" hands work to Go, and a Node fallback runs the same logic when the bridge is off. Behavior notes in this repository describe the shared design; where the two sides differ in a way that matters, the difference is stated. The repo keeps the two in step with golden-file tests that replay one side's output against the other, and a `postmortem/` directory of 491 incident write-ups that document why many guards exist.

## The memory system

### What is stored

Memory lives in the same SQLite database as chats. The schema is in `electron/database-schema.ts` (the `memories`, `memory_archive`, and `memory_sleep_runs` tables) and mirrored in `server-go/internal/schema/memory.go`.

| Table | Holds |
|---|---|
| `memories` | One row per fact: text content, a JSON `metadata` object, and optional links to the source thread and message. Metadata carries `source` (`chat`, `manual`, `auto`), `tags`, `importance` (0–1), `accessCount`, `lastAccessedAt`, `durability` (`permanent` or `temporary`), `expiresAt`, and `originAnchors` (see [time handling](#time-handling)). |
| `memory_embeddings` | A sqlite-vec `vec0` virtual table with one vector per memory. The default embedding is OpenAI `text-embedding-3-small` (1536 dimensions); providers are OpenAI-compatible endpoints, Google, or a local ONNX model. |
| `memory_archive` | Memories removed by consolidation, kept for restore. Each row records why it was removed (`exact_dup`, `expired`, `orphan`, `similarity_merge`, `llm_merge`, `manual`), which run removed it, and which surviving memory it merged into. |
| `memory_sleep_runs` | One row per consolidation cycle with per-layer counts and summed token usage. |

A `user_id` column namespaces memories per person (`telegram:12345`) so people in group chats do not contaminate each other's memory; a linked-ids mechanism lets one person's Telegram and Discord identities share a namespace. Memories learned from the user's screen activity carry `activitySource: "activity_session"` and are kept apart from conversation memories: retrieval can filter them out or search only them, and consolidation never merges across that line (`electron/memory-service.ts`, `isActivityMemory`). A thread can be marked incognito, and incognito threads neither read nor write memory.

### How a memory is written

After each completed turn, the server sends the last four messages to a separate, cheaper "tool model" with an extraction prompt (`MEMORY_SUMMARIZATION_PROMPT`, `electron/memory-service.ts`). The prompt's core rule is quality over quantity: default to `NO_MEMORY`, expect 0–2 memories from a typical conversation, and refuse transient task details; it distinguishes permanent facts (identity, preferences, goals) from temporary ones (an ongoing project, a deadline). The same prompt handles forget requests: it outputs `delete` operations, which the server resolves by searching candidates by vector and asking the tool model which candidates truly match. In group chats, facts about other people are written as `PERSON:<name>: <fact>` entries routed to per-person profile files instead of the owner's memory. The prompt also names the detected language of the user's messages and requires memories in that language — a Chinese conversation produces Chinese memories (`memoryLanguage`, a CJK-character counter that skips code blocks and paths). A message metadata flag (`memoryExtracted`) prevents re-extracting the same turn.

Before a new memory is inserted, a two-stage dedup runs (`addMemoryWithLLMDedup`): a vector search picks the 5 nearest existing memories above cosine 0.3, and if there are candidates, a tool-model call judges whether the new text is genuinely redundant. If that call fails, the memory is inserted anyway — the store prefers keeping a possible duplicate over losing a fact. Threshold-only dedup came first; the repository's postmortem `024-memory-sqlite-vec.md` records that it both missed paraphrases and wrongly dropped distinct facts, which is why the LLM stage exists.

### How memories reach the model

Three layers, ordered from automatic to on-demand:

1. **An automatic slice per turn.** Before each reply, the server retrieves up to 5 memories (`memory.maxRetrievedMemories`, slider 1–20) whose similarity to the user's message clears 0.1, scopes them to the current person (plus global rows), and injects them as a numbered list in front of the user's message — deliberately not in the system prompt, so the static system prompt keeps its provider prompt-cache prefix (`electron/turnContext.ts`). Optionally a tool model first rewrites the query into stored-fact search terms, under a 1.5-second budget; past the budget, the search uses the user's own words. If the vector store is empty, both the rewrite and the embedding are skipped entirely. Retrieval that exceeds a 30-second wall clock returns nothing and the reply proceeds without it. Each retrieved memory gets `accessCount` incremented and `lastAccessedAt` stamped in one transaction.
2. **A model-callable `recall` tool** (`electron/tools/recall.ts`) with a query, a limit of at most 20, and a threshold, for when the automatic slice misses something.
3. **Command-line search.** The system prompt's "Your Retrievable Context" section (`electron/turn-prompt.ts`) teaches the model that its context window is not everything Alma keeps, and lists the stores it may query through the `alma` CLI via the Bash tool: `alma memory search` (semantic) and `alma memory grep` (keyword) for long-term memory, `alma thread search` and `alma messages search` for past chats, the thread's own compaction archives, recorded screen activity, group chats and people profiles, and the calendar. The same section sets boundaries: explicit privacy limits override proactive recall, and a denied source may not be probed with another command.

Every turn's retrieved memory text is persisted in a `turn_contexts` table and replayed byte-for-byte into that user message on every later request, so a retry does not shift the prompt prefix the provider caches. A turn whose retrieved text is identical to an earlier turn's drops the repeat.

### Memory Sleep

Alma consolidates the store once per local day in a cycle it calls Memory Sleep (`electron/memory-sleep-service.ts`, mirrored in `server-go/internal/memories/sleep.go`; the Go side owns the schedule in current builds). The layers burn the cheapest signal first:

| Layer | What it does | Cost |
|---|---|---|
| 1a — exact duplicates | Buckets memories by normalized text (Unicode NFC, collapsed whitespace) plus temporal identity (see [time handling](#time-handling)); keeps the best-ranked survivor, archives the rest. Survivor rank prefers permanent over temporary, then namespaced over global, then importance, access count, recency. | No model call |
| 1b — expiry | Archives temporary memories past `expiresAt`, or older than 30 days and never retrieved. | No model call |
| 2 — near-duplicate merge | Clusters memories by embedding (union-find over pairs with cosine ≥ 0.75, with an exact early-exit bound to skip pairs that cannot reach it); merges pairs at cosine ≥ 0.95 when no time-sensitive memory is involved. | No model call |
| 3 — LLM merge | For the remaining clusters, batches of 20 go to the tool model with a merge prompt that must delete redundancies, synthesize related facts into one memory, or keep items — under a zero-information-loss rule and a hard invariant that a cluster may not vanish without a survivor. The synthesized memory inherits provenance from the best member, and is written in the originals' language. | One tool-model call per batch |

Trigger and guards:

- A timer checks once a minute whether the configured time of day (default 03:00) has passed and no successful run has happened today; firing is catch-up-safe, because a machine that was off at 03:00 runs the cycle at the next boot after that time.
- After 3 consecutive failed runs in one day, automatic runs stop until the next day (a stuck configuration does not burn cycles every minute); manual runs bypass the backoff.
- A cluster larger than 50 members is treated as a false cluster — the usual cause is transitive chaining through a generic concept — split into its closest groups, and handed to the LLM group by group.
- If any member of a cluster is temporary or carries source-time anchors, rule-based merging is skipped and the LLM mediates with the time rules in its prompt (a memory that says "the meeting is tomorrow" must not be silently merged with one that said it last week).
- Token usage is accumulated per cycle and written to `memory_sleep_runs`, so the UI shows what a consolidation cost.
- A dry-run mode runs the same algorithm without writing and reports what it would archive, what it would synthesize, and the tokens it spent — the LLM calls still happen, so previewing costs tokens.
- Every removal is a soft delete into `memory_archive` with its reason and survivor, so a consolidation that ate too much can be undone from the UI; archive rows are purged after 30 days. Restoring an archived memory requires regenerating its vector, because the vector itself is not archived.

### Time handling

Every memory can carry `originAnchors`: the id, sent-at time, and timezone of the user message it came from, harvested at extraction and validated against a timezone allowlist (`electron/memory-chronology.ts`). A block of time rules (`MEMORY_TIME_RULES`) is embedded in the extraction prompt, the dedup prompt, the merge prompt, and every injected memory block: resolve relative dates against the original message, never against memory creation or today; store absolute event, deadline, and completion dates separately; a promise is not a completion; importing an old record does not make its event recent; unknown dates stay unknown. Three mechanisms enforce it mechanically:

- The injected text of each memory ends with a line giving its saved-at time and anchors, and stating that saved-at is not event time.
- Exact-duplicate detection buckets by content **plus anchors**, so identical wording spoken on two different days stays two memories.
- Clusters containing anchored or temporary memories are routed to LLM mediation rather than rule-based merging.

### Daily notes and file-based memory

Besides the SQLite store, the model keeps narrative files: a long-term `MEMORY.md` and append-only daily notes at `~/.config/alma/memory/YYYY-MM-DD.md`, written by the model's own file tools and read per turn (`electron/persona-context.ts`, `electron/dailyNotes.ts`). Only the newest 12,000 characters of today's note and 6,000 of yesterday's are injected, cut at a line boundary with a pointer to the file and a suggestion to promote anything durable into `MEMORY.md`. The caps exist because a busy day's notes once put roughly 50,000 tokens into the first message of every thread — the repository records the incident in the file's header comment.

### Limits and gaps

- The automatic slice is capped by **count, not tokens**: five memories of unbounded length would be injected whole.
- `importance` is stored and shown, but retrieval ranking does not use it; it only biases which duplicate survives. The website documentation still claims importance affects retrieval, one of several places the docs lag the code (the documented default of 10 retrieved memories and a 70% threshold are also stale; the shipped defaults are 5 and 0.1).
- Consolidation dedups within the memory store, but nothing reconciles a memory against the conversation it came from.
- The whole store is one SQLite database in the app's data directory; there is no portable export layout and no user-facing file per fact. A backup means copying the database.
- Retrieval is vector-only on the Node side; the Go side adds a dependency-free keyword scorer (lowercased words, CJK character bigrams, IDF weighting) used when no embedding provider is configured, when the vector table is empty, or when embedding fails, with a background backfill that adds vectors once a provider exists (`server-go/internal/memories/words.go`). The header comment records why: on a server with only a custom chat provider, extraction used to store nothing at all, because storing required an embedding model.
- FTS5 is used for messages, thread titles, and activity OCR — not for memories. Memories rely on vectors plus the Go keyword scorer.

## Skills

Alma's skill format matches the Claude Code convention: a directory with a `SKILL.md` file whose YAML frontmatter must contain `name` and `description` (`electron/skills/skillsManager.ts`). Skills load from several directories — Alma's own `~/.config/alma/skills/` (the write target for learned skills), Claude Code's `~/.claude/skills/`, Codex's `~/.codex/skills/`, the skills.sh agents directory, Claude marketplace plugins, the project folder, and 52 skills bundled with the app. Name collisions resolve by a fixed priority, with bundled skills authoritative at the top. Enabled/disabled state and sort order live in SQLite; a 30-second cache sits in front of rescans.

### How skills enter a turn

Disclosure is two-stage, the same pattern Claude Code uses. The model sees a list of `- "name": description` lines; a per-turn pick narrows the list, and the `Skill` tool loads the chosen skill's full body fresh from disk at call time, so edits apply immediately. The pick is a **tool-model call, not a keyword or embedding match** (`electron/skill-analysis.ts`): the user message and the skill list go to the model, which returns matching ids and is told to be conservative and return nothing for simple chat. To keep that call from stalling or bankrupting the reply, Alma bounds it: it runs in parallel with the other pre-turn analyses, the reply waits at most a 2-second head start for it (timeout leaves every enabled skill listed in an `<other_skills>` block the model can still load by name), the request carries a 25-second abort and minimal reasoning, and the accumulated picks are appended in stable order to protect the prompt-cache prefix. A chat whose user cleared the skill menu loses the `Skill` tool from its catalog entirely, because listing no skills did not stop the model from reaching the tool another way (`electron/turn-skill-gate.ts`).

### How skills are learned from real work

After every completed turn, an extraction pipeline runs in the background (`electron/skill-extraction.ts`, mirrored in `server-go/internal/afterturn/`). The design question it answers — when is a conversation worth a Skill, and what does judging that cost — is handled with a gate of cheap checks before any model call:

1. The thread must not be incognito, and skill extraction must be on (it is by default).
2. The whole thread must contain at least 5 tool calls (`skillExtraction.minToolCalls`, slider 3–15). A chat that never touched a tool is not skill material.
3. A thread is analyzed again only after it has **doubled** its tool-call count since the last analysis — a long agentic thread is analyzed logarithmically, not on every turn.
4. If the user has dismissed suggestions, quiet periods apply: a thread the user dismissed is never asked again, and consecutive dismissals anywhere set an escalating global cooldown of 1, 3, 7, 14, then 30 days. Creating a skill resets the count.

Only then does it spend model calls: one analysis call that sees the existing skill list and must return `worthy: false` for most conversations ("Be VERY selective"), and, if worthy, one generation call that writes a complete `SKILL.md`, merging into the existing skill when the analysis named one to update. The result of all this is, **by default, not saved**. The candidate lands as a card on the finished message — Create, Update, Preview, or Dismiss — and only the user's click writes the file. A `skillExtraction.autoSave` setting exists for hands-off use.

Two guards protect the store from the model's own output. The generated content must start with `---`; and after saving, the skill is re-loaded, and if it fails to parse, the save is rolled back (a new directory is deleted, an update restores the previous bytes). The YAML repair pass (`electron/skills/frontmatter-repair.ts`) exists because the extractor itself kept producing frontmatter that plain YAML could not parse.

### Conflict handling and control

There is no versioning, no revision history, and no archive API. Overlap is decided inside the analysis prompt — the model sees all existing skills and must either skip or name one to update — and an update is a merge-by-prompt followed by an overwrite of the same file, with the rollback safety net above. The user's controls are: per-skill enable toggles, delete (personal skills only; bundled and Claude Code folders are protected), "open the folder" for editing, and the suggestion card's Preview. There is no sandboxed trial of a candidate skill.

The "skill-first architecture" rule in the repository's `CLAUDE.md` — skills use CLI commands through Bash rather than built-in tools — is realized in the tool assembly: a turn's tool set gains exactly `Bash`, `Skill`, and each picked skill's declared `allowed-tools`, nothing more. The bundled skills are indeed CLI wrappers (`alma image`, `alma browser`, `alma skill`, memory commands).

## The personal agent and scheduled work

### One main conversation, everything else a run

Alma's personal agent (`electron/personal/personalAgent.ts`, mirrored under `server-go/internal/personal/`) is defined in its own policy file as "one long-lived main conversation plus everything that runs while the user is away". The main conversation id is a setting; up to 50 past main conversations stay reachable. Its turns get a distinct role prompt (a "texting voice"). Everything else is a **background run** with a kind (`routine`, `dispatch`, `inbound`) and a status (`running`, `waiting`, `done`, `failed`, `skipped`), recorded in `~/.config/alma/personal/state.json` with atomic writes. A message typed while the main conversation is busy never queues behind the live turn: the server folds it into the live turn as a steer when it repeats or confirms what the turn is already doing, answers it briefly on the side, or dispatches it as a run told not to redo the live work.

Trigger sources distinguish who is watching. A set of background sources (`cron`, `heartbeat`, `dispatch`, `routed`) marks turns where nobody is at the keyboard, and **only those turns pass through a gate** per tool call (`electron/personal/policy.ts`): a daily spend budget (default $5; over budget blocks new work and stops running work early), a refusal list, an ask list backed by one-shot approvals (the user approves once; the grant lasts 30 minutes and expires), a ban on the run approving its own requests, and a coding gate that hands build/git-write/release commands to herdr instead of running them inline. Run reports back to the main conversation are clipped to 1,500 characters, capped at 3 milestones per run spaced 3 minutes apart, and a success with nothing to say posts nothing; failures always speak.

### The scheduling mechanisms and how they differ

| Mechanism | What it is | Trigger | Bounds |
|---|---|---|---|
| Cron tasks | A prompt run later or on a schedule; one-shot, interval, or crontab, timezone-aware. Each run is a full agent turn. Documented in the website docs; the rest of this table is not. | Schedule | Default 10-minute wall-clock limit per run (recorded as failed past it), 3 retries at 5/10/15 s for generation errors, results delivered to the chat, a dedicated hidden thread, or an external channel. |
| Check-in routine | The personal agent's own cron job: 4 fixed times a day (09:30, 13:30, 17:30, 21:30) it looks over the conversation, running work, and calendar, and texts the user only if something specific is worth saying; otherwise it replies exactly "(no output)" and nothing is delivered. | Schedule | The nothing-to-say rule lives in the **prompt only** — there is no code-enforced cooldown on check-in output. |
| Heartbeat | An older, separate 30-minute tick over one dedicated thread, default off. It reads a `HEARTBEAT.md` checklist and adds hints (group-chat patrol, a daily diary, background-task review). The sentinel reply `HEARTBEAT_OK` means silence. | Interval | Identical alert text is suppressed from the 3rd consecutive occurrence (added after an alert storm — `postmortem/066`); a pending tick is released after 20 minutes; a tick with an empty checklist and no hints is skipped without a model call. |
| Loop | Re-run a prompt on a thread at an interval, persisted in thread metadata, modeled on Claude Code's `/loop` but with forced expiry: 7 days or 200 iterations, and a missed slot while the thread is busy is skipped, never queued. | Interval | A turn is never stacked on a live one. |
| Goal | Keep a thread working until a condition holds: after each turn, the tool model judges the transcript against the condition, and a "no" verdict starts another turn with the reason as guidance. | After each turn | Hard ceiling of 50 turns; an unavailable evaluator is retried 3 times with backoff and then **pauses** the goal with an explanation instead of treating it as "not met"; an unparseable verdict is no verdict. Token spend is tracked per goal. |
| Scheduled send | A message the thread sends itself at a chosen time (built for "my usage resets at 3pm"). One per thread. | Time | The metadata is cleared **before** the turn starts, so a slow start cannot send it twice. |
| Background tool results | A backgrounded shell or subagent that finishes after its turn injects a continuation once the thread is idle, so the model fetches the output; a completion that carries no information (fully read and killed) is suppressed. | Event | Wired into the same automated-turn model resolution as the other triggers. |

Triggers with no user-picked model resolve through a five-tier fallback (`electron/automated-turn-model.ts`): the thread's model, the default chat model, a recent thread's model, the first enabled model of the first enabled provider, and finally the unverifiable configured model so the turn fails with the provider's own error rather than "no model".

### Not doing the same work twice

Alma's dedup work is broad, and most of it exists because of a recorded incident:

- Cron runs carry a run id and attempt id; completion is only accepted from the matching ids, and duplicate end events are guarded. One-shot jobs are marked consumed **before** dispatch and the consumption is persisted, so a restart cannot fire them twice.
- Notices posted to the main conversation take an idempotency key: one key is one row, and a retry finds the earlier message instead of posting again. The key exists because one completion report was posted 28 times (`electron/personal/notice.ts`, header comment). A burst-dedup layer additionally collapses identical notices posted within a window.
- A reply that repeats an earlier reply with no user message between them is hidden as a duplicate; consecutive identical assistant replies are cleaned out of the thread.
- A client resend of an already-taken send returns the original row's echo.
- The same tool call with the same result 20 times in a row stops the turn; a provider that keeps cutting the same tool call mid-arguments stops after 2 continues; auto-continue is capped at 10 per turn.
- Turn-level retries follow a budget: 6 consecutive failures with no persisted progress, 24 total, backoff 1–30 s, where progress means a tool step actually settled. A retry resumes from what the dead attempt persisted instead of restarting cold.
- Interrupted turns are re-flagged at shutdown and resumed at startup with a `recovery`-source turn, at most 2 recovery injections per thread per 10 minutes.

### What survives a restart

| State | Where | Survives |
|---|---|---|
| Cron jobs and run history | `~/.config/alma/cron/jobs.json`, `runs.json` (JSON with atomic writes, re-read before every mutation; migrated once out of SQLite) | Yes; open runs are adopted at startup or closed as "restarted before completion was verified" |
| Personal agent state (runs, approvals, spend, queued notices) | `~/.config/alma/personal/state.json` | Yes; mid-flight runs are marked failed at startup |
| Loop, goal, scheduled send, cron flag | `chat_threads.metadata` (SQLite) | Yes; restored at boot, and a send that came due while Alma was off goes out immediately |
| Heartbeat config and thread id | Settings JSON | Yes; per-day hint counters are in-memory only (bounded by the 2-per-day cap) |
| Per-turn retrieved context | `turn_contexts` table | Yes; replayed byte-for-byte |

## Projects and delegation

### Project cards

A project card (`electron/projectCard.ts`) is a workspace's resumable work scene: a `brief` (what the project is, stable), a `focus` (where it stands, changes often), and `resume` pointers — clickable `alma://` references into the threads and panes where work happened. A companion config records preferred agents and skills, default model and reasoning effort, capability allow-lists, and named "completion" definitions of done. The confirmed card is **the user's**: an agent may only propose updates through `alma project card propose`, stored as a pending diff the user confirms or dismisses; the CLI refuses user-only writes when called by an agent. The rendered card is injected into every turn of threads in that project as a compact cache-stable block, including the update protocol itself. The allow-lists are enforced where tool sets are assembled and at delegation, and the file is explicit that this is a capability allow-list, **not** a filesystem sandbox — shells can still leave the folder, and Alma does not claim otherwise.

### Sessions with external agents

Alma drives external coding agents over ACP, the Agent Client Protocol: each agent runs as a child process behind an adapter, and Alma speaks JSON-RPC over stdio to it (`electron/acp-*.ts`). Claude Code runs through a forked adapter that preserves subagent parentage; Codex through Zed's codex adapter; Gemini, and several others, through their own ACP modes. Claude Code is also drivable without ACP as a plain subscription-backed model by running `claude -p --output-format stream-json`. Session state lives **in process**: one agent process per thread and provider, kept alive across turns, re-created when the working directory, credentials, or compaction state change, and reaped after 10 minutes idle (at most 4 idle sessions kept, never while a prompt is in flight or turn-spawned background jobs are still running — the file records that unreaped Codex trees cost roughly 215 MB each). Recovery after a restart replays the whole Alma thread into one prompt, bounded to 25% of the model's context window with per-part caps and oldest-first dropping. Stopping a turn is layered: a protocol cancel, a kill of the shells the turn spawned (with their process groups), and a process-tree walk that kills every descendant, because killing the direct child only terminates the `npx` wrapper. Tool calls, permissions requests, subagent transcripts (read from Claude Code's own transcript files), and the agent's own compaction status all flow back into the Alma thread as ordinary message rows.

### Delegation routes and status

| Route | What happens | How completion comes back |
|---|---|---|
| Task tool (in-process subagents) | Foreground or background subagents inside Alma's own loop | Task records with `created/resumed/running/completed/failed`; a background completion injects a continuation into the parent thread |
| Lead | A conversation that directs work instead of doing it. Children are references (`alma:<thread>`, `herdr:<pane>`, `herdr:<computer>/<pane>`), never transcript copies. | A monitor polls children, maps each to a state (`starting`, `working`, `needs_you`, `done`, `idle`, `error`, `stopped`, `missing`), and delivers one report per state change to the lead conversation; a `wait` call polls with a 280-second cap |
| herdr handoff | A coding task is typed into a herdr pane in the workspace of the code it is about; the user's conversation stays the single place results return to | A persisted **watch** is told each time the pane stops — and a stopped pane is not always done: it may be waiting on a permission prompt or a question — and the personal agent decides whether to report, answer for the user, or ask |
| Legion/swarm | Policy layers over Lead: standing squads with budgets, or several agents coordinating over a shared board with a doorbell that types `@member` messages into free panes | Spend summed every 30 s across threads and herdr session files; over budget the squad pauses and asks |

When a lead conversation is archived or completes, its descendants follow, with the cascade recorded so undo restores only what that lead cascaded (`electron/lead-status-cascade.ts`). Compaction summaries carry an "Active work" block (requested, done, in progress, not done, promises, waiting on, next, hard facts such as branch and commit ids) filled from persisted per-thread files, so in-progress work survives context compaction (`electron/active-work.ts`).

### How other agents reach Alma's capabilities

The `alma` CLI is the main interface, and agents inherit `ALMA_THREAD_ID` and a per-turn file in their environment so their CLI calls land in the right Alma conversation. Beyond it: HTTP endpoints list and invoke the same tools the model uses; an ephemeral stdio MCP bridge exposes those tools to a Claude Code running as a plain model; Alma ships one real MCP server of its own (computer use) and installs managed skills (send-file, swarm, lead) into the agents' own skills folders, keeping them updated. Conversely, the user can point Alma's memory at an external MCP server's memory tool, in which case Alma stops extracting to its own store and only keeps its screen-activity memories beside it.

## How far the sources were read

All sources were read on 2026-12-25 in the local clone at `51fb4715443e76aa2e7836e2440514f73c33e23b`. Files below were read in the stated depth; everything else in the repository was surveyed by structure and targeted search.

| Source | Read |
|:--|:--|
| `README.md`, `AGENTS.md`, `CLAUDE.md`, `package.json` | Full |
| `electron/memory-service.ts`, `electron/memory-sleep-service.ts`, `electron/memory-sleep-helpers.ts`, `electron/memory-chronology.ts`, `electron/tools/recall.ts`, `electron/local-embedding-service.ts` (key paths) | Full or near-full |
| `electron/database-schema.ts` (memory tables), `server-go/internal/schema/memory.go` | The memory parts |
| `electron/server.ts` (46k lines) | The memory extraction, retrieval, query-rewrite, pre-turn analysis, after-turn dispatch, and personal-agent wiring regions |
| `server-go/internal/memories/` (`retrieve.go`, `search.go`, `words.go`, `sleep.go` headers and structure, `extract.go` structure, `project.go`, `activitymem.go` headers) | Targeted |
| `electron/skills/skillsManager.ts`, `electron/turn-skills.ts`, `electron/turn-skill-gate.ts`, `electron/skill-extraction.ts`, `electron/skill-analysis.ts`, `electron/skills/frontmatter-repair.ts`, bundled skill directory listing | Full or targeted |
| `server-go/internal/afterturn/` (`skill.go`, `skillquiet.go`, `skillsuggest.go`, `skillextract.go` structure) | Targeted |
| `electron/personal/personalAgent.ts`, `electron/personal/policy.ts`, `electron/personal/notice.ts`, `electron/personal/today.ts`, `electron/personal/herdrFollowUp.ts` | Targeted to full |
| `electron/services/cronService.ts`, `electron/services/heartbeatService.ts` structure, `electron/loop.ts`, `electron/goal.ts`, `electron/scheduledSend.ts`, `electron/services/backgroundTaskResume.ts`, `electron/startupRecovery.ts`, `electron/retryResume.ts`, `electron/completionRecovery.ts`, dedup modules (`dedupeReplies.ts`, `send-dedupe.ts`, `tool-call-dedupe.ts`, `repeatedToolCall.ts`, `cutOffStreak.ts`, `automated-turn-model.ts`) | Targeted; constants verified in source |
| `electron/projectCard.ts`, `electron/projectCardConsult.ts` (header), `electron/lead/core.ts`, `electron/lead/lead.ts` structure, `electron/herdr/watch.ts`, `electron/herdr/task.ts` (header), `electron/lead-status-cascade.ts`, `electron/active-work.ts` | Targeted |
| `electron/acp-launch.ts`, `electron/acp-session-manager.ts` structure, `electron/acp-replay-budget.ts`, `electron/acp-dispose.ts`, `electron/acp-thread-env.ts`, `electron/claude-cli-model.ts` (header) | Targeted |
| `electron/turnContext.ts`, `electron/turn-prompt.ts` (retrievable-context and persona regions), `electron/dailyNotes.ts`, `electron/persona-context.ts` | Targeted |
| Tests cited in the sections above (`memory-sleep-service.test.ts`, `memory-chronology.test.ts`, `turn-skill-gate.test.ts`, `skill-extraction.test.ts`, `cronService.test.ts`, `loop.test.ts`, `goal.test.ts`, `personalAgent.test.ts`, `notice.test.ts`, Go tests under `server-go/internal/{afterturn,memories,skills}/`) | Test names and asserted behavior |
| `postmortem/024-memory-sqlite-vec.md`, `postmortem/065`, `postmortem/066` (heartbeat) | Full |
| `website/docs-src/features/{memory,skills,scheduled-tasks}.md`, `website/docs-src/settings/memory.md` | Full; compared against code |

The website documentation is materially behind the code for memory defaults, importance ranking, skill sources and creation, and the whole extraction and auto-selection systems; where this note says "documented", the mismatch is stated.

## Relevance to Rill

Alma is the closest running relative of what Rill proposes: one person, long-term memory, learned procedures, work that continues after the conversation ends, and delegation to coding agents. It is also built differently where it matters: Alma owns its whole harness and keeps everything in one SQLite database; Rill extends Pi and keeps narrative facts in user-readable Markdown with SQLite for structured records. The comparisons below separate three verdicts — adopt, adapt, and skip — and note what Pi already supplies.

### Where Alma confirms Rill's existing rules with working code

- **A small retrieved slice plus on-demand recall.** Alma's five-memory slice, the `recall` tool, and the "Your Retrievable Context" prompt section are a shipped version of the three-step retrieval pattern Rill took from [Claude-Mem](../claude-mem/README.md). Its injected block explicitly tells the model the slice is partial and names the commands for recall — the same shape as [Rill's retrieval rule](../../architecture.md#memory-retrieval).
- **Cheap signals before model calls.** The empty-store fast path (skip rewrite and embedding when nothing is stored), the 1.5-second rewrite budget, the count cap, and the 30-second retrieval ceiling are concrete, tested versions of Rill's cost discipline in [context selection](../../architecture.md#trust-and-permissions).
- **Episodes carry their time.** Alma's origin anchors, the time rules in every prompt, and anchor-aware duplicate identity are a running implementation of Rill's requirement that a dated episode is evidence about the past, not a current fact — and that a stale session must not revive an old value ([memory behavior](../../behavior.md#memory-and-preferences), [scenario 2](../../phase.md#acceptance-scenarios)).
- **Learning is reversible and user-owned.** The extraction gate (minimum tool calls, doubling backoff, dismiss-driven quiet periods), suggest-before-save by default, preview, parse-then-rollback, and YAML repair are running answers to [Rill's Skill learning rules](../../behavior.md#learning-skills): a candidate is proposed, shown, and only written on the user's click, and a bad save restores the previous state.
- **Follow-ups and budgets need code, not prompts.** Alma's daily spend budget, per-run time limits, retry budgets with progress-based resets, loop expiry, the goal ceiling of 50 turns, the evaluator-failure pause, scheduled-send clear-before-send, and keyed notices are enforcement for exactly what [Rill's follow-up and recovery rules](../../behavior.md#follow-ups) describe. The incident record behind the notice keys (one report posted 28 times) is direct evidence that an idempotency key belongs in Rill's task reporting from the start.
- **The status vocabulary works.** Alma's `working / needs_you / done / idle / error / stopped / missing` mapping over both its own threads and herdr panes, and the watch rule that "a stopped pane is not always finished — it may be waiting on a question", match Rill's [activity statuses](../../behavior.md#activity), including "Blocked".

### Worth adopting, with Rill-specific redesign

1. **Layered memory consolidation.** Memory Sleep's shape — rule-based exact dedup and expiry first, embedding clustering second, LLM merge last with batch caps, token accounting per run, a dry-run preview, soft-delete archive with undo, and the invariants (a cluster may not vanish; time-sensitive clusters go to the LLM; hub clusters are split) — is the most complete answer in any studied project to Rill's "avoid duplicate facts" and "forget" operations. Rill's first release has no maintenance ticket, and should not: consolidation belongs in [next capabilities](../../phase.md#next-capabilities), after real use shows duplicates. When it comes, adopt the layering, the archive-with-undo, and the per-run token record; redesign the storage interaction, because Rill's authoritative narrative facts live in Markdown files the user can edit, so a merge must rewrite files and reconcile the search index, not only move SQLite rows.
2. **Anchor-based time provenance.** Rill already requires dates and provenance on saved facts. Alma's concrete encoding — anchors validated against a timezone allowlist, anchors participating in duplicate identity, and one shared time-rules text embedded in every read and write prompt — is worth copying nearly as-is when Rill implements episodes. It also composes with Rill's correction rule: a correction updates the active record, while the anchors explain what the older statement meant when it was made.
3. **The retrievable-context prompt section.** A short static block teaching the model which stores exist, how to search them, and that privacy boundaries override proactive recall is cheap (it is cache-stable) and addresses the failure mode where a model answers "I don't know" without looking. Rill's equivalent must name Rill's stores (Markdown knowledge directory, SQLite episodes, task records) and Rill's own tools.
4. **Extraction gating economics.** The minimum-tool-calls floor, doubling backoff, and dismiss-driven quiet periods are directly transferable to Rill's future Skill learning work: they bound the cost of "listen for reusable procedures" to a few tool-model calls per thread, and they treat the user's dismissals as a signal, which matches Rill's rule that learning must not become noise.
5. **Turn-context persistence.** Recording what was retrieved for a turn and replaying it byte-for-byte on retries protects provider prompt caches and makes retries deterministic. Pi owns context assembly for Rill, so the mechanism differs, but Rill's own context selection should record and reuse its per-turn decisions for the same reason.
6. **Access counting.** `accessCount`/`lastAccessedAt` cost one batched write per retrieval and feed survivor selection and expiry. Cheap enough for Rill's first release to record, even if nothing consumes it yet.

### What Rill should not copy

- **SQLite as the only memory home.** Rill's portable-files rule exists so the user can read, edit, and move their knowledge without Alma-style database backups. Alma's archive/restore is worth copying; its single-database memory home is not.
- **Prompt-only anti-spam.** The check-in routine's "do not text without something specific" is prompt-only; nothing in code stops a model that ignores it. Rill's rule that a follow-up reports a meaningful change once needs a code-level guard (Alma has the pieces — dedup and keyed notices — but its check-in path does not use them).
- **Count-only injection caps.** Five unbounded memories can outweigh a small context. Rill's retrieval should budget by tokens as well as count.
- **Rewriting the query into stored-fact English.** Alma's rewrite prompt translates Chinese questions into English search patterns that match its storage style ("我叫什么" → "User's name is"). It works there because memories were stored in English; since Alma now stores memories in the user's language, the prompt and the store have drifted. Rill's Chinese-aware FTS5 approach ([evaluation guide](../../evaluation.md#memory-retrieval)) searches the stored language directly and has no such coupling.
- **The screen-activity recorder, channels, group-chat persona, relay and multi-client fleet, swarms, legions, teams, computer use, and the 52 bundled skills.** None of these is in Rill's first release, and most are far outside [what the first release is for](../../phase.md#phase-1-a-usable-personal-assistant). They are evidence the harness design generalizes, not a to-do list. The activity recorder in particular is the largest privacy surface in Alma (it watches window titles and browser visits and teaches memories from them) and has no Rill equivalent proposed.

### What Pi already provides, and what remains Rill's work

Pi supplies the agent loop, model adapters, context assembly and compaction, session history, the file and shell tools, Skill discovery, extension APIs, and the native MCP client ([Pi notes](../pi/README.md)). Alma had to build all of those itself, so most of its harness engineering — the ACP session manager, compaction archives, provider plumbing — does not transfer. What remains Rill's work after seeing Alma:

- The memory store, retrieval, and (later) consolidation: Alma confirms the design is buildable at this scale by a small team, and that the hard parts are the ones Rill's trials already target — dedup quality, time handling, and index coherence.
- Task records with budgets, status, and recovery: Alma's parameter set (time limits, retry budgets with progress resets, spend caps, approval grants with expiry) is a tested starting point for Rill's [ongoing work ticket](../../phase.md#phase-1-a-usable-personal-assistant).
- The delegation route: Rill plans one configurable route through Pi's extension API. Alma's evidence says a CLI-plus-watch loop is enough — herdr watches return results into one main conversation, and Lead's reference-based children avoid copying transcripts. Alma's session-reaping numbers (idle TTL, per-process memory) are the operational parameters Rill's route will need eventually.
- Skill learning and memory maintenance: future work in Rill, with Alma's gate design available as prior art.

On the owner's question about reaching Claude Code, Codex, and Hermes Agent later through MCP and Skills: Alma demonstrates both directions work in practice — it consumes external agents through adapter processes, and it exposes its own capabilities to them through a CLI, HTTP tool endpoints, and managed skills installed into their own skill folders. That is precedent, not a reason to widen Rill's first release; the [first-release ticket list](../../phase.md#phase-1-a-usable-personal-assistant) already scopes one delegation route, and the acceptance scenarios are the gate.

## Questions to test

- Does a layered consolidator on top of Rill's Markdown-plus-SQLite store keep duplicates down without ever merging two statements that were true on different dates, and does its dry-run preview predict what the real run does?
- Do time anchors survive Rill's correction and forgetting paths — after an update and a rebuild, can an old episode or a stale session restore a superseded value?
- Does a small retrieved slice plus a recall tool plus a retrievable-context prompt answer [scenario 1](../../phase.md#acceptance-scenarios) without putting unrelated private records into any model request, at a measured token cost below injecting the store?
- Do the skill-extraction gates (tool-call floor, doubling backoff, dismiss quiet periods) keep extraction cost bounded on Rill's real workloads, and does the suggest-then-confirm flow produce skills the owner actually keeps?
- What idle-process cost does Rill's chosen delegation route leave behind, and does a stop signal reach the shells the delegated work spawned?

## Engineering practices from incident reports

A second reading on 2026-12-26 examined [Alma](https://github.com/yetone/alma) at local commit `5ee09944239967dac2fbb56b8886e06c5c64b382`. Read [AGENTS.md](https://github.com/yetone/alma/blob/5ee099442/AGENTS.md), [CLAUDE.md](https://github.com/yetone/alma/blob/5ee099442/CLAUDE.md), [CONTRIBUTING.md](https://github.com/yetone/alma/blob/5ee099442/CONTRIBUTING.md), the postmortem index, selected reports, and scheduling and repeated-call code. Surveyed [performance baseline documentation](https://github.com/yetone/alma/blob/5ee099442/docs/perf/baseline-639fe6a95.md) and the [postmortem check](https://github.com/yetone/alma/blob/5ee099442/.github/workflows/postmortem-check.yml) and [generation](https://github.com/yetone/alma/blob/5ee099442/.github/workflows/postmortem-generate.yml) workflows. No Alma code or benchmarks were run.

The author's [post about code quality](https://x.com/yetone/status/2136486274941014162) and [QmQ's reply](https://x.com/QmQ377/status/2136507908515045653) prompted the review. They raise maintainability, repeated implementation, scheduling, and cost concerns. The following are evidence from the repository, not a ranking of the authors.

| Source and observation | What Rill learns |
|---|---|
| Alma instructs agents to find relevant incidents before changing behavior. Its reports distinguish symptom, cause, fix, validation, and lesson. | Keep the searchable [Rill incident archive](../../../postmortem/README.md), with short root instructions and regression tests. |
| [PM-507](https://github.com/yetone/alma/blob/5ee099442/postmortem/507-archived-chats-opened-again-every-minute.md) reports conflicting archive and restore sweeps and a tested hook missing from the assembled runtime. | Test all writers of the same persistent state together and verify the actual launcher. |
| [PM-510](https://github.com/yetone/alma/blob/5ee099442/postmortem/510-idle-chats-never-went-to-sleep.md) reports repeatedly failing tasks starving other jobs and repeated process scans. | Bound retries, avoid starvation, and measure the work a periodic check performs. |
| [PM-524](https://github.com/yetone/alma/blob/5ee099442/postmortem/524-the-same-answer-was-read-anew-every-two-seconds.md) reports unnecessary parsing, file reads and database scans when nothing changed. [PM-538](https://github.com/yetone/alma/blob/5ee099442/postmortem/538-a-name-for-a-chat-read-its-whole-hour.md) documents repeated full transcript reads and a benchmark against incrementally appended data. | Measure idle work and reuse unchanged results; test equivalence and invalidation rather than assuming a cache is correct. |
| [Go repeated-call guard](https://github.com/yetone/alma/blob/5ee099442/server-go/internal/turns/repeatcall.go) and [TypeScript counterpart](https://github.com/yetone/alma/blob/5ee099442/electron/repeatedToolCall.ts) detect consecutive equal completed calls and ignore incidental timing. They also illustrate maintenance of two implementations. | Preserve progress-aware limits, with a separate overall budget, without copying the fixed threshold or duplicating logic across runtimes. |
| CLAUDE.md requires migrations for existing databases and independent checks after an authorized release. The performance report records workloads and before/after measurements. | Test storage upgrades and real outcomes, not just new database creation, green builds or an assistant's report. |

Rill adopts these principles in the [engineering guide](../../engineering.md). It keeps Pi's native tools and its own AGENTS.md as the single instruction entry point. Alma's MyGo migration, mobile parity, issue tracker, immediate release/tag/push policy, and model-driven postmortem generation and review are specific to Alma. Rill does not adopt them; search and evidence-based reports are sufficient for this repository. The report history and tests are more useful than copying all of Alma's rules or creating an additional architecture layer.
