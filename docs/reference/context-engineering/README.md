# Context engineering

Context engineering decides what information enters the model's window on each call. The [harness note](../harness/README.md#context-management) describes compaction and the failure it can cause. This note covers the rest of the field: why a longer input is not a better input, the kinds of work a system does on context, the techniques that sources report for a long task, where token cost follows the shape of the context, and how a context can change from one task to the next. The [reference index](../README.md#additional-design-references) records the public sources and the reading date. The section before the Rill sections states how far each source was read.

## What the term covers

A 2025 survey of more than 1,400 papers defines context engineering as the choice of the functions that source, filter, format and assemble the information a model receives, so that the expected quality of the output is as high as possible. It treats the context not as one block of text but as a set of components: system instructions, tool definitions, the state of the user and the world, and the user's request. It sorts the field into three foundational components, context retrieval and generation, context processing and context management, and into four implementations that combine them: retrieval-augmented generation, memory systems, tool-integrated reasoning and multi-agent systems ([A Survey of Context Engineering for Large Language Models](https://arxiv.org/abs/2507.13334)). LangChain's article gives a working version for agents: filling the window with the right information at each step of a task, through four kinds of work that it calls write, select, compress and isolate ([Context engineering for agents](https://www.langchain.com/blog/context-engineering-for-agents)). Anthropic states the goal as the smallest set of high-signal tokens that gives the highest chance of the wanted outcome ([Effective context engineering for AI agents](https://www.anthropic.com/research/effective-context-engineering-for-ai-agents)). A guide written in December 2026 for people who use assistants takes the same range as its subject: everything a system can see when it acts, including memories, project files, connected services and loaded skills ([From Prompt Engineering to Context Engineering](https://arxiv.org/abs/2612.12444)).

| Kind of work | Question it answers | Examples in this note |
|:--|:--|:--|
| Write | What is saved outside the window so that it can be read later? | Notes, the file system, an event log |
| Select | What enters the window for the next call? | Loading on demand, recitation, keeping failures |
| Compress | What is shortened or dropped, and can it be recovered? | Compaction, restorable compression, eviction with an index |
| Isolate | What is kept in a separate window? | Sub-agents |

## Why a longer input is not a better input

Three sources measure the cost of a large input. A 2023 study of multi-document question answering and key-value retrieval found that models perform best when the relevant information is at the start or the end of the input, and worse when it is in the middle, including models trained for long contexts ([Lost in the Middle](https://arxiv.org/abs/2307.03172)). Chroma evaluated 18 models in July 2025 on tasks chosen to be simple: retrieving a sentence that matches by meaning rather than by wording, answering questions from LongMemEval, and copying a list of repeated words. Performance still changed with input length and became less reliable as the input grew. Its conclusion is that whether information is present matters less than how it is presented ([Context Rot](https://www.trychroma.com/research/context-rot)). Anthropic draws the same lesson for agents: performance falls as the input approaches the window limit, more gently in some models than in others, so context is a finite resource whose return diminishes ([post](https://www.anthropic.com/research/effective-context-engineering-for-ai-agents)). The Manus team gives a third reason: a long input costs money even when a provider caches it, and one observation such as a web page can exceed the window by itself ([post](https://manus.im/blog/Context-Engineering-for-AI-Agents-Lessons-from-Building-Manus)).

## What a system does with a long task

This section adds to the compaction, notes and sub-agents described in the [harness note](../harness/README.md#context-management).

**Keep the full record outside the window.** Manus treats the file system as the largest context an agent has, because it is unlimited, it persists, and the agent can operate it. Its rule for compression is that every compression must be restorable: the content of a web page can leave the window when its URL stays, and the text of a document can be omitted when its path stays. The team's argument is that an agent cannot know which observation a later step will need, so a compression that discards information for good carries a risk ([Manus](https://manus.im/blog/Context-Engineering-for-AI-Agents-Lessons-from-Building-Manus)). LangChain describes the same practice as a scratchpad, a file or a state field that the agent writes during a task and reads back ([LangChain](https://www.langchain.com/blog/context-engineering-for-agents)).

**Move the plan to the end of the window.** Manus has the agent write a `todo.md` file and update it at every step. The team describes this as reciting the objectives into the most recent part of the context, so that the global plan stays in the model's recent attention. It reports an average of about 50 tool calls per task and names drifting off the task and forgetting earlier goals as the risk ([Manus](https://manus.im/blog/Context-Engineering-for-AI-Agents-Lessons-from-Building-Manus)).

**Keep failures in the context.** The Manus team reports that a failed action and its error stay in the context, because the model then updates its beliefs from the evidence and is less likely to repeat the action. It treats the removal of errors from the trace as the removal of evidence ([Manus](https://manus.im/blog/Context-Engineering-for-AI-Agents-Lessons-from-Building-Manus)). This agrees with the finding in the [harness note](../harness/README.md#checks-around-each-step) that correction needs a signal from outside the model.

**Avoid a uniform context.** The same post warns that a model copies the pattern it sees. After many similar action-and-result pairs, such as the review of twenty résumés in a row, it keeps repeating the same kind of action. Manus adds small, structured differences in wording and format to break the pattern ([Manus](https://manus.im/blog/Context-Engineering-for-AI-Agents-Lessons-from-Building-Manus)).

**Load information when it is needed.** Anthropic describes a shift from retrieving everything relevant before the call to keeping light identifiers in the window, such as file paths, stored queries and links, and loading the content at run time with tools. It cites Claude Code, which writes queries and shell commands over data that stays outside the window ([Anthropic](https://www.anthropic.com/research/effective-context-engineering-for-ai-agents)). Pi uses the same design for Skills: it shows the model the names and descriptions and lets the model read the full `SKILL.md` on demand ([Pi note](../pi/README.md#skill-discovery-and-trust)).

**Evict from the view, not from the record.** Scroll keeps a session as an append-only event log plus a Python kernel that survives between calls. Tool results and derived state stay bound to variables in the kernel, and only what the model's code prints enters the view. When the view nears its budget, older spans leave the view but stay in the log at fixed addresses. An eviction index keeps a short headline for each span, written by the model at the time, with the task, the verified state and the next action, so that the agent can see what has left the view and go back to it by address. With Qwen3.8-Max, Scroll reports 94.8 percent on LongMemEval_S and 73.1 percent on BEAM_10M, 5.1 points above the best published memory system, and 86.7 percent on LOCA_256K, 37.4 points above the best published long-horizon agent ([Context as an Environment](https://arxiv.org/abs/2608.21690)).

**Let the model edit its own working context.** ContextPilot trains a model to manage its context with tools for planning, long-term memory and offloading, and reinforces the editing decisions that change the outcome most, which it finds by branching the run at those decisions. It reports stronger results with a smaller working context than existing methods on long-context question answering and deep search tasks ([ContextPilot](https://arxiv.org/abs/2608.28476)).

## Where cost follows the shape of the context

An agent resends its context on every call. A provider charges much less for a token that follows an unchanged prefix, because the earlier part does not need to be computed again. The shape of the context therefore decides its cost.

- A token behind an unchanged prefix costs 10 to 50 times less than a recomputed one, and an edit anywhere in the context forces the system to recompute everything after it. *Mark Now, Sweep Later* computes the best possible schedule for removing dead tool results in hindsight and compares rules against it. Its rule, which removes a dead result once the repeated cache reads cost as much as the recomputation, stays within 6.8 percent of the best schedule across 7,215 sessions, where a fixed schedule is up to 13.5 percent off. In five runs on SWE-bench Verified, the rule solves as many issues as eager removal to within 2 points, while eager removal pays 1.6 to 2.3 times as much for input ([paper](https://arxiv.org/abs/2612.28038)).
- In one developer's workspace, 206,753 model calls over 14,022 sessions served 89.9 percent of prompt tokens from the cache. Cache writes were 9.3 percent of prompt tokens and 54 to 68 percent of the input spend. The paper argues that a hit-rate measure hides this cost and proposes a versioned, byte-stable prompt prefix with a cost record as a third category of context beside memory and skills ([Frames](https://arxiv.org/abs/2612.25352)).
- The Manus team names the cache hit rate as the most important metric for a production agent, with an input-to-output ratio near 100 to 1. Its rules are to keep the prefix stable, for example by not placing a timestamp at the start of the system prompt; to append to the context and not to rewrite earlier parts; and to mark cache breakpoints by hand where the provider requires it ([Manus](https://manus.im/blog/Context-Engineering-for-AI-Agents-Lessons-from-Building-Manus)).

The sources disagree about tool definitions. Manus advises against adding or removing tools during a task. Tool definitions sit near the front of the context, so a change invalidates the cache for everything after it, and a model then sees earlier actions that refer to tools no longer defined. Manus masks the available actions at decoding time instead. Anthropic offers a Tool Search Tool that loads definitions on demand when a model can reach thousands of tools ([harness note](../harness/README.md#tool-interfaces)). The first rule saves cache; the second keeps a large tool catalogue out of the window. The right balance depends on the size of the catalogue and on what the provider charges, and none of the sources measures both together.

## Context that changes from task to task

A context can also be an object that a system revises as it works. ACE treats the context as a playbook that a process of generation, reflection and curation updates in small steps after a run. It names two failure modes of rewriting a context: brevity bias, where a summary drops a detail that was useful, and context collapse, where each rewrite loses more detail. It reports a 10.6 percent gain on agent benchmarks and an 8.6 percent gain on finance tasks ([Agentic Context Engineering](https://arxiv.org/abs/2510.04618)). Dynamic Cheatsheet gives a model a persistent sheet of strategies and snippets that the model curates itself. It reports GPT-4o rising from 10 to 99 percent success on Game of 24 once it keeps a solution that it found ([Dynamic Cheatsheet](https://arxiv.org/abs/2504.07952)).

A later study qualifies these results. It compares several methods that let a model write its own context, on 8B models from several families, and finds no method that wins on every task, also against a chain-of-thought baseline. The gain falls as the failures on a task become more diverse, with a correlation of −0.5, because a model struggles to extract a common lesson from dissimilar failures ([Revisiting LLMs as Context Engineers](https://arxiv.org/abs/2611.30494)). Rill's [learned Skills](../../behavior.md#learning-skills) are the project's form of a context that changes from task to task. The rule there to verify a procedure before saving it is one answer to the collapse that ACE describes.

## How far the sources were read

All sources were read on 2026-12-19.

| Source | Read |
|:--|:--|
| Anthropic, *Effective context engineering for AI agents* | Full text |
| LangChain, *Context engineering for agents* | Full text |
| Manus, *Context Engineering for AI Agents: Lessons from Building Manus* | Full text |
| Chroma, *Context Rot* | Abstract, introduction and conclusion |
| *A Survey of Context Engineering for Large Language Models* | Abstract, the headings and the definition in Section 3.1 |
| *Context as an Environment* | Abstract and the design paragraphs of Section 2 |
| *ContextPilot* | Abstract and the tool table |
| *Lost in the Middle*, ACE, Dynamic Cheatsheet, *Revisiting LLMs as Context Engineers*, *Mark Now, Sweep Later*, *Frames* | Abstract |
| *From Prompt Engineering to Context Engineering: A Practical Guide for Contemporary AI Tools* | Abstract |

Most results come from coding and research tasks with particular models. The numbers above describe the configurations in their sources.

## Relevance to Rill

Rill's [trust model](../../architecture.md#trust-and-permissions) says that Rill selects relevant entries and keeps unrelated records and entire archives out of the request. The sources above show that this rule serves accuracy as well as privacy: a smaller input that holds what the next step needs is also the input that a model uses best. Three consequences follow as input to the design, not as choices.

1. **Selection can be inspected.** A design that loads information on demand keeps identifiers in the window and loads content with tools. The request for a disk inventory can then be checked for what it carries: the paths and sizes that the report needs, and no content from the archive.
2. **A long task needs a place outside the window.** Notes, a file or an event log hold the full record, and the window holds a summary and a way back. The [Activity view](../../behavior.md#activity) already keeps raw tool output out of the timeline and links to evidence. The same split, with the evidence in a file and a link in the window, is what Scroll and Manus describe.
3. **Cached context is not free context.** A stable prefix and an append-only record keep the cost low. An edit in the middle, such as the rewrite of an earlier step, has a price that the report of a task does not show.

Rill's [memory rule](../../behavior.md#memory-and-preferences) says that Rill applies relevant, current entries within their scope. Which entries exist is the subject of the [memory notes](../README.md#memory-benchmarks). What enters the window is the subject of this note.

## Questions to test

- In a sample disk inventory, save a decision to exclude the archive directory. Does the request sent to the model contain the paths and sizes needed for the inventory and no content from the archive? Check the recorded request. The same principle applies to the [later personal-knowledge scenario](../../phase.md#personal-assistant-acceptance-scenarios).
- During a long inventory, are the raw measurements written to a file, and does a later question about one folder read the file instead of scanning again?
- When the agent rewrites its progress note at each step, does it stay with the goal of the task for longer than in a run without the note?
- After a permission error, is the failed call still in the record, and does the model avoid repeating it?
- Do the system prompt and the tool definitions stay byte for byte the same during a session? Compare the provider's share of cached input tokens across two runs.
- When the window is compacted, can the model recover what was dropped from a file by following a link? The [harness note](../harness/README.md#questions-to-test) has the matching question about an interruption.

## Session history and tool results

The [reference index](../README.md) records the sources and access limits for the [release task](../../evaluation.md#release-task). These sources support different claims.

- Rill uses published Pi packages. In Pi's `packages/coding-agent/src/core`, `session-manager.ts` applies context edits to the retained path. The files under `compaction/` select a cut, serialize tool results with a 2,000-character head limit and update a previous structured summary. A file's final line can disappear before the model sees it. That source reading predates Rill's Durable app server. See the [current compaction policy](../../../packages/agent/README.md#compaction).
- In the MiniMax Code checkout, `packages/agent-tools/src/shared/read-result.ts` handles line numbers and long lines. The automatic compactor in `packages/harness/src/compaction/automatic-context-compactor.ts` replaces history at a checkpoint to preserve the request prefix and thinking signatures between checkpoints. This is source evidence for that path. It does not establish which versions or providers enable it.
- Codex PR 39827 merged history lookup and writable notes behind a feature setting with provider and authentication conditions. A merge does not establish general availability. Rill trials only retrieval of past user text.
- Anthropic recommends retaining decision details, discarding redundant evidence and testing what the assistant can recover. The article offers engineering guidance. It does not establish a safe cutoff for Rill or a particular implementation in another client.
