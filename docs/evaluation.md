# Evaluating Rill

Can the owner move and maintain their memory files, then follow and control work without reconstructing it from chat? Use the [first-release scenarios](phase.md#acceptance-scenarios) as observable checks. Record prototype observations separately from results produced by a runnable assistant.

## What to record

| Measure | How to check it |
|---|---|
| Memory portability | Record which saved entries the fresh setup applies, whether it can show their source and scope, and whether it needs anything from the old provider. |
| Corrections and removals | Record what the assistant applies before and after a direct file edit, a fresh session, and an index rebuild. Record any older value that returns. |
| Activity and control | Record which tasks the user can find, supervise, and continue from Activity. Note whether the user had to consult the original chat, ask for help, or correct a misleading status. |
| Verified completion | Compare each claimed result with the acceptance criteria and the underlying files or evidence. Record blocked, stopped, and uncertain outcomes separately. |
| User intervention | Count corrective messages and manual repairs. List required approvals separately so bypassing one cannot improve the score. |

## Reporting results

Record the scenario, starting state, permissions, model and runtime if used, what the participant did, the observed outcome, and how someone can independently check it. Keep skipped, failed, and interrupted trials in the report. Use sample data or share safe excerpts of records and outputs. Keep private source material, credentials, and raw conversations out of shared reports.

Show how many trials each setup completed and which check each failure missed. In a provider-change trial, identify the records copied and the steps required in the new setup. A prototype observation supports changes to the proposed interaction. A single successful runnable trial shows that the tested workflow works under the recorded conditions.

## Coding research

A controlled coding comparison can test a candidate harness or extension independently of first-release acceptance. If comparing Pi with a candidate package, run plain Pi as the baseline. Prepare clean working copies at the same revision with the same seed edits, test data, permissions, model settings, and task budget. Keep learned Skills and memory separate between setups. Verify the diff and actual test selection independently, since a passing command can skip the failing case.

For a learning trial, give both setups the same first task and start fresh sessions for a related second task. Keep a copy of each setup before that second task. Repeat it with only the relevant Skill disabled to help measure the effect of reuse. Include a task where the Skill is irrelevant. Distinguish a Skill being available, being read, and helping the agent complete the task.

Record the request, starting revision and edits, enabled extensions, check results, avoided or repeated errors, and reported token use including review and delegated calls. Mark missing usage as unknown. Compare interventions, verified outcomes, and cost across repeated runs before drawing conclusions.
