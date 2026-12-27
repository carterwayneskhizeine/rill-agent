# Postmortems

A postmortem records a real failure so that the next developer or agent can avoid repeating it. This directory is a searchable engineering history, not a list of product requirements.

## How to use this directory

- Before investigating a bug or changing behavior, search this directory for the symptom, relevant file or function, and earlier fixes. Read the matching reports, not the entire archive.
- Record meaningful failures: wrong answers, lost or exposed data, repeated actions, stuck work, crashes, and measured performance regressions. Do not generate a report for every routine edit or invent an incident from a speculative risk.
- Use `NNN-short-description.md`, with the next unused number. Link it here. If the same failure returns, add the new evidence to the existing report rather than creating another copy of the same explanation.
- Keep personal data, credentials, raw private transcripts, and private paths out of reports in the public repository. Use synthetic reproductions and sanitized observations. Link code, tests, and public commits where available.
- Write the history even if the design has since changed. Record unresolved questions honestly. A passing test is evidence for its case, not proof that every related failure is gone.
- Distill a durable rule into the relevant current document or a regression test; keep the incident here and link to it from the rule or test documentation when the evidence helps future work. Follow the [engineering guide](../docs/engineering.md) for verification.

## Report format

Use these headings; omit a field only when it does not apply.

1. **Date, affected version, status.** Use the observed date and Git commit if known; mark the status open, mitigated, or resolved for the reported case.
2. **What happened.** Describe the expected behavior, actual result, and impact.
3. **Cause.** Separate reproduced or confirmed causes from hypotheses.
4. **Fix or next step.** Explain what changed or what remains to try.
5. **Verification.** Give a reproducible command or test name, outcome, and checks not run. If a cause is unconfirmed or no fix exists, say so.
6. **Lesson.** Name the rule or test that would catch a recurrence.

## Incidents

| ID | Incident | Area | Status |
|---|---|---|---|
| [001](001-memory-citation-is-not-proof.md) | A plausible personal answer cited a nonexistent source | Memory, context, citations | Mitigated; factual support is still not guaranteed |
| [002](002-memory-checks-interrupted-conversation.md) | A successful memory lookup led to repeated refusals and empty replies | Memory, conversation, tool selection | Resolved for the observed conversation regression |
| [003](003-historical-record-ranked-above-current-fact.md) | A question about a current value returned historical context instead | Memory, retrieval | Open |
| [004](004-model-access.md) | Missing provider routing ID and a misdirected test credential | Model access | Routing resolved, credential rotation unconfirmed |
