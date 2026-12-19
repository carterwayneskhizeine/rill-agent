# pi-hermes-memory

The [package documentation](https://pi.dev/packages/pi-hermes-memory) describes persistent memory, session search, and reusable Skills. It distinguishes facts from procedures and supports project and global scopes. The active agent chooses whether to save or patch a Skill while working. Automatic memory maintenance alone gives no evidence that a completed task produces a verified Skill.

## Questions for a trial

- Save a project-specific test procedure and a personal reporting preference. Start a fresh session in the same project and another elsewhere. Which entries are visible and which does the agent actually use?
- Correct a saved fact and search again. Does the current answer reflect the correction?
- Observe whether a verified fix leads to a new Skill without a prompt. Repeat the task with a failed check. Inspect what the extension writes in both cases.
- The package documents a `skillsEnabled` setting. If evaluating its memory features alone, check which tools and Skills remain available when that setting is off.

Compare the results with the [Skill learning research questions](../../behavior.md#learning-skills). The [reference index](../README.md) records the evidence and reading date.
