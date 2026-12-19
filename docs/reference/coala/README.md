# CoALA

Theodore R. Sumers et al., *Cognitive Architectures for Language Agents* (TMLR 2024). The [reference index](../README.md#additional-design-references) records the reading date. [Original paper](https://arxiv.org/abs/2309.02427)

## What the paper describes

CoALA's short-term working memory holds the current goal, observations, and relevant information across model calls. Long-term episodic memory stores past experiences. Semantic memory stores knowledge about the world and the agent itself. Procedural memory includes implicit knowledge in the model weights and explicit procedures in the agent's code, including how it chooses and carries out actions. [Section 4.1](https://arxiv.org/html/2309.02427#S4.SS1)

In each decision cycle, retrieval brings selected long-term information into working memory, and reasoning updates working memory to help evaluate possible next actions. The selected action can write to long-term memory through learning or interact with the outside world through grounding. Feedback from an external action can inform the next cycle. [Figure 4](https://arxiv.org/html/2309.02427#S3.F4) · [Section 4](https://arxiv.org/html/2309.02427#S4)

CoALA's case study describes [ReAct](../react/README.md) as reasoning and acting in a digital environment without episodic or semantic memory, retrieval from long-term memory, or learning actions. ReAct's use of a Wikipedia tool is an external action in this account. [Section 5](https://arxiv.org/html/2309.02427#S5)

## Relevance to Rill

A past disk inventory's Activity entry might show that the user requested a table and approved overwriting that particular report. The current preference in the user's file might call for a short paragraph with a result link. A separate interrupted inventory needs its own goal, last verified scan, and pending decision about an unreadable folder to resume. These records answer different questions about what happened, what applies now, and where work can continue. A portable work procedure such as a [Skill](../../behavior.md#learning-skills) is an application-level analogy for procedural memory.

Under the [portable memory proposal](../../architecture.md#portable-memory-files), the active files determine which preferences apply. If the user corrects the format preference or deletes a saved archive exclusion, a stale session checks for intervening edits before saving. Retrieval checks the current files so history, a stale index, or an inactive backup cannot restore the earlier values. Before overwriting a report in the new task, Rill checks [current authorization](../../behavior.md#authorization). The earlier approval applies only to the earlier overwrite.

## Questions to test

- After copying the user-readable files to a clean setup with a different model and no access to the old account, does a new inventory follow the current report preference and identify its source and scope?
- Does a stale session detect the correction and deletion before saving, and does a new session honor both edits after an index rebuild?
- When an interrupted inventory resumes, can Rill identify the last verified scan and pending decision? If it needs to overwrite a new report, does it ask for approval again?
