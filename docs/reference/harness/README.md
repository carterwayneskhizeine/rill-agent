# Agent harnesses

A harness is the software around a model that connects it to context, tools, and the loop that runs them ([glossary](../../glossary.md)). This note collects what papers and engineering posts say about that loop: the record it keeps of each step, the tool interface it offers, the way it manages the context window, the checks it runs around a step, and the way it recovers from a failure or an interruption. The [reference index](../README.md#additional-design-references) records the public sources and the reading date. The last section before the Rill sections states how far each source was read.

## What a harness is

Three sources define the term the same way: a harness is every part of an agent that is not the model. LangChain's article puts it as "If you're not the model, you're the harness" and lists what that includes: the system prompt, the tools with their descriptions, the bundled infrastructure such as a file system, a sandbox and a browser, the orchestration logic such as starting a sub-agent or handing work to another agent, and the hooks that run deterministic code for compaction, continuation and lint checks ([The Anatomy of an Agent Harness](https://www.langchain.com/blog/the-anatomy-of-an-agent-harness)). Böckeler narrows the term for people who use a coding agent rather than build one: the controls around the agent that raise the chance of a right result on the first attempt and give the agent a feedback loop that corrects issues before a person reviews the work ([Harness engineering for coding agent users](https://martinfowler.com/articles/harness-engineering.html)). The Externalization review adds the time dimension: memory, skills and protocols each work only inside a structure that aligns perception, memory access, action selection, execution, monitoring and revision, and it names that structure the harness ([Section 6.1](https://arxiv.org/html/2604.08224#S6.SS1)).

| Part | Question it answers | Section |
|:--|:--|:--|
| Loop and record | What did each step do, and what came back? | [The loop and its record](#the-loop-and-its-record) |
| Tool interface | What can the model do, and what does a call return? | [Tool interfaces](#tool-interfaces) |
| Context management | What does the model see on its next call? | [Context management](#context-management) |
| Checks | Which checks run around a step, and which can stop it? | [Checks around each step](#checks-around-each-step) |
| Recovery | What continues after a failure, a full context window or an interruption? | [Recovery](#recovery) |

A harness cannot supply isolation. Rill's [trust model](../../architecture.md#trust-and-permissions) already says that the execution environment must enforce a restriction that needs isolation, and the [Pi note](../pi/README.md#skill-discovery-and-trust) records that Pi loads extension code inside its own process.

## The loop and its record

The smallest loop repeats three moves until the model reports that the task is done: the model chooses the next step as structured output, deterministic code executes it, and the result is appended to the context ([12-Factor Agents](https://github.com/humanlayer/12-factor-agents)). The author of that list reports that teams who started from the pattern of a prompt, a set of tools and a loop reached roughly 70 to 80 percent of the quality they needed for customer-facing features, and that the agents he saw working well were mostly ordinary software with model calls at a few points. The model's side of one step is described in the [ReAct note](../react/README.md#what-the-paper-describes).

OpenHands keeps one chronological list of actions and observations, including the user's messages, and calls it the event stream. The state around the list adds the accumulated cost of model calls and the information that tracks a delegation to another agent. A runtime executes each action in a Docker container and returns the result as an observation ([OpenHands](https://arxiv.org/html/2407.16741#S2.SS1)). 12-Factor Agents advises keeping the record of execution (the current step, a waiting status, retry counts) in the same place as the record of what happened (messages, tool calls and results) where the application allows it, because a separate execution-state abstraction adds complexity ([Factor 5](https://github.com/humanlayer/12-factor-agents/blob/main/content/factor-05-unify-execution-state.md)).

For Rill, this record is the raw material of the [Activity view](../../behavior.md#activity). A status such as Blocked or Outcome uncertain is true only if the harness holds the result of every call, including a call that was blocked and calls that finished out of order. The [Pi note](../pi/README.md#extension-events) lists the events that expose these results.

## Tool interfaces

The design of the interface changes what the model can do, and the difference is measurable. SWE-agent uses the term agent-computer interface for the commands an agent uses to read, search and edit a repository. Its file viewer shows a window of one file with the full path, the total number of lines, the number of lines hidden above and below the window, and a line number in front of each visible line. Its search commands locate a file or search inside one file or a directory. Its edit command replaces text by line number, so the model does no line arithmetic and uses a find-and-replace format it has seen often. With GPT-4 Turbo, SWE-agent resolves 12.47 percent of the full SWE-bench test set and 18.00 percent of SWE-bench Lite, where an agent that uses only the default Linux shell resolves 11.00 percent of SWE-bench Lite ([SWE-agent](https://arxiv.org/html/2405.15793)).

A second design lets the model act by writing code. CodeAct replaces an action in JSON or text with executable Python that can call several tools and revise an earlier action. Across 17 models it reaches up to 20 percent higher success rate than the JSON and text formats ([Executable Code Actions Elicit Better LLM Agents](https://arxiv.org/abs/2402.01030)). OpenHands adopts this design in its default agent, which at each step either writes a message to the person or runs Python, a shell command or a browser action ([OpenHands, Section 2.3](https://arxiv.org/html/2407.16741#S2.SS3)).

A third group of sources concerns single tools. Anthropic recommends deciding which tools not to build, grouping related tools under a shared prefix so that the model picks the right one, returning the context the model needs for its next call, and keeping responses short: one example returns 72 tokens in its concise form, about one third of its detailed form. The same post advises evaluating a tool by letting an agent use it, and warns that what an agent leaves out of its feedback can matter more than what it includes ([Writing effective tools for agents](https://www.anthropic.com/research/writing-tools-for-agents)). Where a model can reach thousands of tools, a Tool Search Tool loads definitions on demand, and Programmatic Tool Calling lets the model write code that calls several tools and controls what enters its context ([Introducing advanced tool use for Claude](https://www.anthropic.com/research/advanced-tool-use)).

## Context management

Anthropic's post names four techniques. Compaction summarizes a conversation near the window limit and starts a new window with the summary; clearing old tool results is its lightest form. Structured note-taking has the agent write notes to a file outside the window and read them back later. Sub-agents each work in their own window and return a condensed summary, often 1,000 to 2,000 tokens. The post warns that aggressive compaction loses context whose importance appears only later ([Effective context engineering for AI agents](https://www.anthropic.com/research/effective-context-engineering-for-ai-agents)). The LangChain article treats the file system as the most basic part of a harness for the same reason: it holds intermediate results and state beyond one session, and git adds versioning so that an agent can roll back a bad change.

Compaction can also cause a failure that no single limit catches. In *Self-Induced Livelock in LLM Agent Harnesses*, a harness replaces older messages with a summary, which drops a file the model needs. The model reads the file again, which triggers another compaction that drops a different file. The authors replaced the model with a script that reads the missing files and writes a result as soon as it has them, and call a cycle that traps even that script a self-induced livelock. In one Pi configuration the full request takes 25,322 tokens inside a 40,000-token window, but Pi subtracts a reserve for the reply from the window, reaches its trigger size, and compacts before the write. The paper reports four results:

- Predictions of which settings let the script finish, registered before the test, matched 60 of 62 outcomes.
- Loops were reproduced in six released harnesses: pi, Hermes, opencode, Codex CLI, OpenClaw and the OpenHands agent SDK. The local safeguards missed them: the tested pi and Codex CLI configurations had no effective limit on compactions, and in OpenClaw a successful reply reset the retry count.
- Across 20 harnesses, 2,452 of 6,011 issue reports were classified as loop-related, and their share of all issues more than doubled from the first quarter of 2025 to the third quarter of 2026.
- A monitor that stops a run when it sees no new text from an unseen tool call or a new combination of tool and arguments stopped all 48 scripted loops and let all 48 control runs finish.

The paper derives five checks from these cases: input size, summary growth, the size estimate, a guard that a later event resets, and entries lost from the summary ([Self-Induced Livelock in LLM Agent Harnesses](https://arxiv.org/abs/2612.29384)). Pi is one of the six harnesses and is Rill's candidate for harness experiments ([roadmap](../../phase.md#later-exploration)).

## Checks around each step

Böckeler sorts the controls into guides and sensors. A guide acts before the agent acts and raises the chance of a right result on the first attempt. A sensor observes after the action and helps the agent correct itself. Each is either computational, such as a linter, static analysis, a language server or a script, or inferential, such as a review agent or a rule document. She notes that a sensor works best when its output is written for the model to act on, for example a linter message that states how to fix the problem. She also sorts harnesses by what they regulate: internal code quality, which is the easiest because tooling exists; architecture fitness; and whether the application behaves as required, which she treats as the open problem because it needs a functional specification in front and behaviour checks behind.

SWE-agent gives a measured example of one sensor. Its edit command runs a linter on the edited file, discards an edit that introduces an error, and returns the error to the agent. The paper links the common failure of editing the same snippet again and again to a syntax error introduced by an earlier edit. In its ablation on SWE-bench Lite the agent resolves 18.00 percent with the lint check and 15.00 ± 3.00 percent without ([SWE-agent, Section 5](https://arxiv.org/html/2405.15793#S5)).

A check also decides which actions may run. AgentSpec is a small language in which a person writes a rule with a trigger, a condition and an enforcement action, and the runtime checks each action against the rules. The paper reports that AgentSpec prevents over 90 percent of unsafe executions in its code-agent cases. Rules generated by a model reach a precision of 95.56 percent but a recall of 70.96 percent in its embodied-agent task, so generated rules miss a share of risky cases ([AgentSpec](https://arxiv.org/abs/2503.18666)). *Hercules' Rebuke* applies the idea to authorization: text from an untrusted source may supply a parameter of the user's task but should not decide what the agent is allowed to do ([Hercules' Rebuke](https://arxiv.org/abs/2612.28020)). OpenAI's guide describes guardrails as a layered defense that must be combined with authentication, authorization and access controls, and names two triggers for handing control to a person: a limit on retries or actions that the agent has exceeded, and a high-risk action ([A Practical Guide to Building AI Agents](https://openai.com/business/guides-and-resources/a-practical-guide-to-building-ai-agents/)).

Correcting a step needs a signal from outside the model. A 2023 study finds that a model asked to correct its own reasoning answer without external feedback does not improve and at times gets worse ([Large Language Models Cannot Self-Correct Reasoning Yet](https://arxiv.org/abs/2310.01798)). The TRAIL paper sorts agent errors into memory, reflection, planning, action and system level, has ten expert annotators label 200 trajectories from ALFWorld, GAIA and WebShop, and reports that feedback aimed at the root-cause error raises task success by up to 26 percent relative, where fixing every visible mistake helps less ([Where LLM Agents Fail and How They Can Learn From Failures](https://arxiv.org/abs/2509.25370)).

## Recovery

The livelock paper lists what recovery covers: retrying a failed request, compacting and resending an oversized request, and resuming a crashed session. It shows that these mechanisms can undo each other, for example when reloading instructions consumes the space that compaction just freed, or when a continuation prompt restarts a task that the model had finished ([Section 2](https://arxiv.org/html/2612.29384#S2)).

What must survive a compaction or an interruption has a lower bound. *Dude, Where's My State?* defines the execution information requirement: the information that must stay accessible for a task to be completed correctly. When a missing result is restored, accuracy on the steps that need it rises to 100 percent, against 0 percent for information of the same length that is irrelevant. Storage alone is not enough: a retention rule can discard a required result, an error can carry into later steps, and an agent can stop before recovery is complete. Of 72,562 software-agent trajectories, the failed runs show a steeper fall in the rereading of solution-relevant information as the distance from it grows ([Dude, Where's My State?](https://arxiv.org/abs/2609.32687)).

Recovery after a failed edit has a cost that grows. In SWE-agent, a recovery is a run of failed edits followed at once by a successful one, and the odds of an eventual success drop after each failed edit ([Section 5](https://arxiv.org/html/2405.15793#S5)). 12-Factor Agents keeps the simplest form: return the error to the model in the context and let it try again, which it calls the one benefit a team can adopt without the other eleven ([Factor 9](https://github.com/humanlayer/12-factor-agents/blob/main/content/factor-09-compact-errors.md)). The same list asks that an agent can be launched, paused and resumed through a simple interface, so that an external event resumes it where it stopped ([Factor 6](https://github.com/humanlayer/12-factor-agents/blob/main/content/factor-06-launch-pause-resume.md)).

For work that spans many context windows, Anthropic's post describes a design with two roles. A first session, the initializer, writes a list of every feature the request implies, marks each as failing, and sets up a progress file and an initial commit. Every later session reads the git log and the progress file, runs a basic end-to-end check, then works on one feature, commits with a descriptive message, and updates the progress file. The post names three failures that this design answers: trying to finish the whole application at once and running out of context with a feature half built and undocumented; a later session seeing progress and declaring the work done; and marking a feature complete after unit tests without checking it end to end as a user would. It asks for end-to-end tests through browser automation and forbids editing or removing tests. The design is reported on a web application, and the post lists open questions, including whether several specialized agents would do better than one ([Effective harnesses for long-running agents](https://www.anthropic.com/research/effective-harnesses-for-long-running-agents)).

Two papers treat recovery as something to evaluate or to optimize. Ageval is an evaluation framework for agents that run for hours; it saves the interaction history and the environment state together so that an interrupted run can be resumed and its process reused ([Ageval](https://arxiv.org/abs/2612.28044)). AnchorOpt searches for runtime policies, such as when to call a tool, when to change persistent state and when to recover, by locating the decisions behind the failures that remain and installing controllers that improve the result of later steps ([AnchorOpt](https://arxiv.org/abs/2612.25069)).

## How far the sources were read

All sources were read on 2026-12-19.

| Source | Read |
|:--|:--|
| Anthropic posts on harnesses, context engineering, tools and advanced tool use | Full text |
| Böckeler, *Harness engineering for coding agent users* | Full text |
| LangChain, *The Anatomy of an Agent Harness* | Full text |
| 12-Factor Agents | README and Factors 5, 6, 9 and 12 |
| SWE-agent | Abstract and parts of Sections 3 to 5 |
| OpenHands | Abstract and parts of Sections 1 and 2 |
| *Self-Induced Livelock in LLM Agent Harnesses* | Abstract and parts of Sections 1, 2 and 5 |
| *Where LLM Agents Fail and How They Can Learn From Failures* | Abstract and the annotation procedure |
| *Externalization in LLM Agents* | Abstract and the start of Section 6 |
| OpenAI, *A Practical Guide to Building AI Agents* | The passages on the parts of an agent, guardrails and human intervention |
| CodeAct, AgentSpec, the self-correction study, *Hercules' Rebuke*, *Dude, Where's My State?*, Ageval, AnchorOpt | Abstract |

Most results come from coding tasks and from internal evaluations with particular models and configurations. Rill's first-release tasks, such as a disk inventory, differ from these tasks.

## Relevance to Rill

The [roadmap](../../phase.md#later-exploration) has Rill evaluate agent harnesses against the proposed experience before selecting one. The sources above give four questions to ask of a candidate harness. The questions are input to that comparison, not a choice.

1. **What record does it keep of each step?** The event stream in OpenHands and the events in the [Pi note](../pi/README.md#extension-events) are what let a task report which calls finished, which were blocked, and which result belongs to which call.
2. **What does a failed call return to the model?** A short message that states the problem is the sensor that lets the agent correct its next call, as in the SWE-agent lint check and Factor 9 of 12-Factor Agents.
3. **Which checks run before a call takes effect, and which need the environment?** A harness can block a call, as Pi's `tool_call` event and the AgentSpec rules show. Isolation still belongs to the execution environment ([trust model](../../architecture.md#trust-and-permissions)).
4. **What happens when the context fills or the session stops?** The livelock paper's five checks and the execution information requirement describe what to measure. The progress file and the commits in Anthropic's design are one way to leave a state that a later session can verify.

Rill's [recovery rule](../../behavior.md#recovery-and-delegation) says that a continuation checks for the effect of an interrupted action before repeating the action. A harness supplies the evidence for that check: the recorded result of the last call, the state of the files and a limit that stops a cycle. The recovery experiment in the roadmap, which interrupts a run after it writes a file, tests the rule and the harness together.

## Questions to test

- In a Pi trial, does one blocked call leave one record with its result, and can a later report match every result to its call when calls finish out of order?
- When a linter-like check rejects an edit, does its message change the next call? Compare runs with and without the check on the same task.
- When compaction happens in the middle of a task, does the information that the next step needs survive, and is there a limit on compactions that a successful reply does not reset?
- After an interruption between a file write and its record, does the continuation read the file before writing again? This is the recovery experiment in the [roadmap](../../phase.md#later-exploration).
- Does a run stop when it repeats a call with the same arguments and gains no new result?
