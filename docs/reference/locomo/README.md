# LoCoMo

Adyasha Maharana et al., *Evaluating Very Long-Term Conversational Memory of LLM Agents* (ACL 2024). The [reference index](../README.md#memory-benchmarks) records the reading date. [ACL proceedings](https://aclanthology.org/2024.acl-long.747/)

## What the paper describes

Two simulated speakers hold conversations across dated sessions. Their personas and timelines ground the dialogue, which can include shared images. Human annotators check and edit the conversations for consistency. The ACL paper reports averages of about 588 turns, 27 sessions, and 16,618 tokens per conversation, with up to 32 sessions. The project page and preprint describe about 300 turns and 9,000 tokens on average, with up to 35 sessions. [ACL paper, Table 1 and Section 3](https://aclanthology.org/2024.acl-long.747.pdf#page=2) · [Author project page](https://snap-research.github.io/locomo/) · [Preprint](https://arxiv.org/abs/2402.17753)

- Question answering scores normalized answer overlap against reference answers. Some questions require combining sessions or resolving dates. Adversarial questions ask about events unsupported by the dialogue.
- Event summarization compares facts in the output with the speakers' event graphs to measure factual accuracy and coverage.
- Multimodal dialogue generation compares predicted text and images with the held-out dialogue, including a measure of multimodal relevance. The other two tasks use image captions in place of the images.

Longer context or retrieval improved some results in the paper, while temporal reasoning and unsupported questions remained difficult. The tasks use constructed conversations and measure the responses. Rill needs separate checks for the evidence a user can open from Activity. [ACL paper, Sections 4–6](https://aclanthology.org/2024.acl-long.747.pdf#page=5)

## Proposed Rill check

- **Input.** On Monday, Activity records that a workspace inventory stopped at an unreadable folder and links to the error. On Tuesday, the user excludes that folder and Rill links to a verified report for the narrower scope. On Wednesday, ask what happened on both days and when Rill deleted the unreadable folder.
- **Expected.** The [Activity timeline](../../behavior.md#activity) shows the interruption, scope decision, and verified result in order. The recap links to the error and the report and states that the timeline contains no deletion.
- **Failure.** The recap reverses the sequence, treats Monday's scan as complete, omits the changed scope or evidence links, or invents a deletion.
