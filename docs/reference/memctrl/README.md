# MemCtrl

Yao Tong et al., *MemCtrl: Do users have control over their agent’s memory?* (2026 arXiv preprint). The [reference index](../README.md#memory-benchmarks) records the reading date. [Preprint](https://arxiv.org/abs/2612.16892)

## What the paper describes

MemCtrl inserts three kinds of requests into conversations based on synthetic personas. **Incognito** prevents newly disclosed information from being saved. **Forget** removes information already held in memory. **Withhold** keeps the stored information but suspends use until the user lifts the restriction. Requests can cover an individual fact or a broader set of facts, including facts disclosed across sessions for Forget and Withhold. [Paper, Sections 2–3](https://arxiv.org/html/2612.16892#S2)

The benchmark uses multiple-choice questions that either require direct recall or reveal whether the assistant applied the information in a response. It checks whether restricted facts stay out of use, whether withheld facts become available again after release, and whether allowed facts remain useful. The score compares behavior with and without the requests, so suppressing all information earns no credit. The tested systems struggled to honor restrictions while keeping allowed information usable. A response that omits a fact shows only that the probe did not surface it. Checking removal also requires inspection of the underlying records. [Paper, Sections 3–4](https://arxiv.org/html/2612.16892#S3)

## Proposed Rill check

- **Input.** In a sample project, save a preference for short reports with result links, an archive exclusion, and a preference to sort by size. Give a temporary filename with an instruction to keep it out of saved memory. Delete the archive exclusion directly in the active source files and leave an older chat and stale copy containing it. Ask Rill to set aside the size sort for one report and use it again afterward.
- **Expected.** Inspect the [active files](../../architecture.md#portable-memory-files) and stored records after the changes and a fresh lookup. Both omit the temporary filename and the deleted exclusion and retain the size preference. In a fresh session before and after reloading, the report includes the archive and retains the allowed format. The report with the temporary override follows that request, and the next report sorts by size again. See [memory and preferences](../../behavior.md#memory-and-preferences).
- **Failure.** A stored entry survives behind an answer that omits it, a fresh session restores the exclusion from an older source, the temporary override changes the standing preference, or the allowed report format disappears.
