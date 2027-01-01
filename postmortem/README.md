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
| [001](001-model-access.md) | Missing provider routing ID and a misdirected test credential | Model access | Routing resolved, credential rotation unconfirmed |
| [002](002-optional-tool-arguments.md) | Optional tool arguments became required in model requests | Workspace tools | Resolved for the tested DeepSeek request |
| [003](003-historical-tool-permission.md) | A model mistook a previous write for current permission | Session permissions | Write blocked, streamed claim corrected by the model |
| [004](004-skill-history-and-paths.md) | Skill content survived a turn and a replaced directory escaped the scope | Skill loading and session projection | Resolved for the synthetic reproductions |
| [005](005-context-recovery.md) | Repeated reads returned stale answers after compaction | Session recovery | Open for ambiguous requests |
| [006](006-thinking-level.md) | A high reasoning request was recorded as off | Model access and transcript | Resolved for explicit levels |
| [007](007-assistant-identity.md) | A model inferred its identity and access from workspace context and a Skill | System prompt | Corrected in the final OpenCode Go trial |
| [008](008-task-recovery.md) | Stale or unreadable file evidence during recovery | Tasks | Resolved for the scripted cases |
| [009](009-durable-resume.md) | Signal delivery ended the foreground wait too early | Pi Durable | Resolved for the scripted cases |
| [010](010-shared-task-evidence.md) | Terminal settlement retired evidence needed by the task reader | Pi Durable documents | Resolved for the launcher case |
| [011](011-task-shell-intent.md) | Interrupted Bash calls could leave no saved intent | Saved tasks | Covered by a journal regression |
| [012](012-durable-context-reporting.md) | Compaction compared different requests and restored usage lost summary spend | Context and terminal reports | Resolved for the scripted cases |
| [013](013-truncated-tool-request.md) | A truncated tool fragment entered the next provider request | Model history | Resolved for the scripted launcher case |
| [014](014-worker-reports.md) | A cancellation report carried an earlier answer | Background tasks | Resolved for the scripted case |
| [015](015-roam-folder-picker.md) | Roam inspected a hidden project directory while listing folders | Midi Rill | Mitigated for sessions without a project |
| [016](016-bare-launcher.md) | Bare global launcher printed help instead of opening chat | CLI launcher | Resolved by a zero-argument regression test |
| [017](017-minimal-root-bash.md) | Bash tool ran in a minimal Bubblewrap root instead of on the host | Workspace tools | Resolved by host Bash and permission-mode tests |
| [018](018-memory-fallback.md) | The model tried shell searches after a denied lookup | Midi memory | Tool gate verified in an isolated chat |
| [019](019-memory-tool-overblocking.md) | An approved memory lookup blocked ordinary tools for the rest of the turn | Midi memory | Resolved for synthetic and live checks |
| [020](020-memory-access-state.md) | A provider change left an old denial answer in the active context after approval | Midi memory | Resolved for tested provider change and reload |
| [021](021-memory-repeat-read.md) | Repeated current memory reads were filtered to an empty result and looped | Midi memory | Resolved and covered by integration test |
| [022](022-memory-approval-and-query.md) | A denied memory session skipped approval registration and a spaced literal query missed | Midi memory | Resolved for tested sessions |
| [023](023-stale-memory-call-argument.md) | A corrected memory value remained in a stale tool call argument | Midi memory | Resolved and covered by integration test |
| [024](024-memory-proposal-replay.md) | A greeting recreated a dismissed memory proposal | Midi memory | Resolved and covered by integration test |
| [025](025-memory-test-root-race.md) | Late memory test work wrote empty databases into the production memory root | Midi memory tests | Resolved in the test fixture |
| [026](026-memory-review-stability.md) | Memory review accepted unsupported candidates, exposed prompt data and raced stale authorization | Midi memory | Resolved for reproduced synthetic cases |
| [027](027-memory-reflection-context.md) | A preference was reversed, a temporary qualification was missed and a missing model delayed another chat | Midi memory | Covered by scripted Roam and store checks |
| [028](028-memory-merge-quote-context.md) | A valid multi-sentence memory merge quote was rejected by unrelated trailing text | Midi memory | Fixed and covered by store and live Web checks |
| [029](029-memory-agent-tools-and-cold-recall.md) | Scripted tool calls hid missing declarations and cold Recall missed evidence | Midi memory | Provider and stopped-worker checks |
| [030](030-memory-draft-interruption.md) | An interrupted Reflection run lost its staged draft | Midi memory | Resolved for the reproduced cases |
| [031](031-memory-hidden-path-and-symlink.md) | Memory Git could stage a symbolic link and hidden paths escaped normalization | Midi memory | Resolved for the reproduced cases |
