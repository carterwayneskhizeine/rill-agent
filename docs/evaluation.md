# Evaluating Rill against Pi

Can the agent complete the same coding task with fewer corrections while meeting all project requirements? Start with a short record of each run in [Phase 1](phase.md). The same records support later comparisons.

## Comparable runs

1. Define the request and the acceptance checks before starting. Keep the checks available for independent review. A test command that skips the target case fails the acceptance check even if it exits successfully.
2. Prepare two working copies from the same revision with the same local edits, test data, and permissions. Use fresh sessions, the same Pi build, model, reasoning settings, and task budget. Keep the configurations separate so learned Skills and memory cannot leak into the baseline.
3. Run unmodified Pi and Pi with Rill on the same request. Save failed and interrupted runs too. Record any extra hint, approval, or manual repair.
4. Check the resulting diff and run the agreed tests independently. Record observed results even when the agent reports success.

To measure learning, give both setups the same first task. Start a fresh session in each setup for a related but different task. Keep a copy of the project, Skills, and memory from just before that second task. Repeat the second task from that copy with only the relevant Skill disabled to help isolate its effect.

## What to record

| Measure | How to check it |
|---|---|
| Completion | Divide the number of attempts meeting every acceptance check by the total number of attempts. Record the reason for each failure. |
| User intervention | Count corrective messages and manual fixes per attempt. List required approvals separately so bypassing one cannot improve the score. |
| Token use | Record reported input and output tokens, including review and subagent calls. Mark missing usage as unknown. |
| Repeated errors | Name the avoidable mistake before the follow-up task and record whether it recurs. |
| Skill reuse | Distinguish a Skill being available, being read, and being followed successfully. Record missed matches and use on unrelated tasks. |

Include the project revision, starting edits, model settings, enabled extensions, and relevant Skill revisions with the request and results. Keep private source material, credentials, and raw conversations out of shared reports.

## Reporting results

Show the number of runs and the outcomes for each configuration. Include the diff or a safe excerpt, the verification commands and results, and any differences in setup. Repeat tasks before drawing broad conclusions. A single successful fix demonstrates a workflow, but it cannot establish a general improvement.

Report tradeoffs directly. For example, if the agent needs fewer corrections but spends more tokens on review, show both changes and identify which tasks benefit.
