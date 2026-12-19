# LongMemEval

Di Wu et al., *LongMemEval: Benchmarking Chat Assistants on Long-Term Interactive Memory* (ICLR 2025). The [reference index](../README.md#memory-benchmarks) records the reading date. [ICLR proceedings](https://proceedings.iclr.cc/paper_files/paper/2025/hash/d813d324dbf0598bbdc9c8e79740ed01-Abstract-Conference.html) · [Paper](https://arxiv.org/abs/2410.10813) · [Author project page](https://xiaowu0162.github.io/long-mem-eval/)

## What the paper describes

The benchmark pairs each of 500 questions with a dated chat history that mixes evidence sessions with unrelated sessions. It tests five abilities across seven question types. Three types draw on a single session, covering a user statement, an assistant statement, or a preference. Three more require combining sessions, recognizing a change, or reasoning about time. The seventh uses false premises to check whether the assistant declines to guess. The abilities are information extraction, multi-session reasoning, knowledge updates, temporal reasoning, and abstention. [Paper, Section 3.2](https://arxiv.org/html/2410.10813#S3.SS2)

A model judge scores answers against references. Annotated evidence locations also let systems that expose retrieval measure whether the right evidence was found. The tested long-context models lost accuracy on full histories compared with evidence-only input. The authors also report that finding the evidence can still leave errors in the answer. Updating an answer from a newer conversation tests a different operation from applying a user's direct edit to a file. [Paper, Sections 3.3–3.4 and 5.5](https://arxiv.org/html/2410.10813#S3.SS3)

## Proposed Rill check

- **Input.** On Monday the user saves a preference for bullet points in checklist summaries. On Tuesday the user changes the standing preference to a short paragraph. On Wednesday the user asks for a table for that day's summary only. In a fresh session, ask for a new checklist summary, what the standing format was on Monday, and the user's preferred date format, which the user has never specified.
- **Expected.** Rill writes a paragraph, identifies bullet points as the earlier preference, explains the scope of the Wednesday exception, and says it has no known date format preference. If asked why it used a paragraph, Rill identifies the current entry and where the user can edit it. See [memory and preferences](../../behavior.md#memory-and-preferences).
- **Failure.** Rill uses the old format, carries the table forward, misdates the change, or invents a date format.
