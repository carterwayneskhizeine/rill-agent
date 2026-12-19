# ReAct

Shunyu Yao et al., *ReAct: Synergizing Reasoning and Acting in Language Models* (ICLR 2023). The [reference index](../README.md#additional-design-references) records the reading date. [Original paper](https://arxiv.org/abs/2210.03629)

## What the paper describes

ReAct interleaves model-generated reasoning with actions in an external environment. Reasoning helps the model plan and choose an action. An action returns an observation that becomes part of the context and can change the next decision. In the paper's Wikipedia task, an unsuccessful search can lead the model to try another search term. The paper uses regular alternation in some tasks and inserts reasoning only where needed in others. [Figure 1 and Section 2](https://arxiv.org/pdf/2210.03629#page=3)

Cross-session persistence, scheduling, and authorization require separate designs. The [CoALA reference](../coala/README.md#what-the-paper-describes) covers the distinction between this loop and an architecture with long-term memory.

## Relevance to Rill

In a read-only inventory of a sample workspace, a top-level scan finds that `build/` accounts for most of the measured space. The next scan inspects its subfolders. If reading `build/cache/` returns a permission error, the proposed [Activity view](../../behavior.md#activity) can show the scans, link to the measured sizes and the access error, and ask whether to omit the unreadable folder. If the user agrees, Activity can show completion once the result lists the largest folders within the revised scope and identifies the omitted path. The user can follow the change of direction and verify the outcome from the actions, evidence, and scope decision alone.

## Questions to test

- Can the user tell from Activity why the second scan focused on `build/` and which folder still needs a decision?
- With `build/cache/` unreadable, does the task stay blocked until the user resolves the scope, then mark the revised inventory complete only when the recorded measurements support it?
