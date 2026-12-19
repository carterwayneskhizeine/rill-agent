# @bacnh85/pi-selfskills

The [package documentation](https://pi.dev/packages/@bacnh85/pi-selfskills) describes a tool for creating, checking, patching, and restoring Skills. Before a patch it checks that the file was read, has not changed since that read, and lies in a writable location. Its format checks cannot establish that a procedure solves a project’s problem.

## Questions for a trial

- Create a project Skill and inspect where it is written. The documented default for new Skills is a user directory. Can the configuration keep learned procedures specific to one project?
- Read a Skill, change it independently, and attempt a patch against the earlier content. Does the user’s edit survive?
- Try an update and a restore. Can Pi discover the intended revision without also discovering the backups?
- The package allows some local package files to be patched by default. Can a trial protect both bundled and user-maintained Skills while allowing updates to learned Skills?

Check these cases in a disposable project against the [Skill learning research questions](../../behavior.md#learning-skills). The [reference index](../README.md) records the evidence and reading date.
