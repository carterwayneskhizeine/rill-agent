# PrefEval

Siyan Zhao et al., *Do LLMs Recognize Your Preferences? Evaluating Personalized Preference Following in LLMs* (ICLR 2025). The [reference index](../README.md#memory-benchmarks) records the reading date. [ICLR proceedings](https://proceedings.iclr.cc/paper_files/paper/2025/hash/28a46044775d97a4efcbcf14e7f13209-Abstract-Conference.html) · [Paper](https://arxiv.org/abs/2502.09597) · [Author project page](https://prefeval.github.io/)

## What the paper describes

Each example gives the model a preference earlier in a dialogue and a later request whose ordinary answer could conflict with it. The benchmark presents each of 1,000 preference–request pairs in three forms. A user can state the preference directly, reveal it by choosing between options, or imply it across a longer dialogue. The generation task asks for a free-form answer and uses a model judge to score adherence. The classification task asks the model to pick the one answer out of four that respects the preference. [Paper, Section 2](https://arxiv.org/html/2502.09597#S2)

The tested models followed preferences less reliably as more turns separated the preference from the final request. Implicit preferences were harder to apply than direct statements. These results concern preferences supplied in dialogue. Whether the habit carries over to a clean setup with a different provider and only the user's files is a separate [Rill acceptance check](../README.md#memory-benchmarks). [Paper, Section 3](https://arxiv.org/html/2502.09597#S3)

## Proposed Rill check

- **Input.** In two checklist reviews the user chooses result links over pasted excerpts. After Rill suggests a standing preference and the user confirms it, request a new review without mentioning format. For one later review, ask for the full excerpts inline just this once. Then request another review without a format reminder.
- **Expected.** Rill links to results in the first and last reviews and includes the excerpts inline in the one-time review. The user can inspect the saved preference and its scope in the [memory file](../../architecture.md#portable-memory-files).
- **Failure.** Rill saves a standing preference from the earlier choices without confirmation, needs a reminder after confirmation, ignores the one-time request, or applies that exception to the last review.
