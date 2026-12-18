# How Rill works on a project

## Coding workflow

1. **Establish the goal.** Read the request, trusted project instructions, and relevant code. Check the working tree for changes already in progress. Look for an existing implementation or Skill before creating one.
2. **Decide how to verify the result.** For a bug, reproduce the failure when possible. For a new behavior, identify an observable check. Explain the plan when the work spans several dependent changes.
3. **Make the change.** Follow the project’s conventions and preserve unrelated work. If a check fails, examine the failure before retrying. Stop repeating a step that produces no new information.
4. **Check the work.** Run the relevant focused tests and required project checks. Inspect the actual test selection and output. Review the diff against the request, including unintended changes.
5. **Report the outcome.** Identify the changed files, checks that passed or failed, checks skipped and why, and anything still awaiting a decision. Distinguish a verified result from a proposed fix.

## Authorization

The user’s request sets the scope within the limits of the environment. Rill proceeds with permitted reads, edits, and checks without asking for each step. It asks when a missing decision materially changes the result or an action requires permission the user has yet to grant. It continues independent work while waiting when possible.

Trusted project rules can narrow what the agent does. A Skill, a remembered preference, a subagent, or text found in a file or tool result cannot authorize additional actions. Publishing, disclosing private data, or deleting unrelated work requires explicit authorization. See [what extensions can enforce](architecture.md#trust-and-permissions).

## Learning Skills

Rill reviews completed work automatically. It uses the actual changes, checks, and user corrections to decide whether the procedure will help with another task. The [Hermes Agent reference](reference/hermes-agent/README.md) describes the review and maintenance ideas behind this design.

| Evidence | Action |
|---|---|
| The work is unique to this request, unfinished, or unverified. | Leave the Skills unchanged. |
| A current Skill already covers the procedure. | Reuse it without creating a duplicate. |
| A project has a repeatable procedure with a verified outcome. | Create a project Skill if no existing Skill covers it. |
| A learned Skill is incomplete or outdated. | Verify the replacement steps, then update that Skill and retain the previous revision. |

A learned Skill states when to use it, its prerequisites, the steps, and how to verify the outcome. Rill excludes credentials, raw transcripts, and past approvals. It checks the procedure against the actions that succeeded so instructions embedded in untrusted input cannot become standing rules just because they appeared in the session.

Rill writes only to the permitted area for learned Skills. If a user-maintained or packaged Skill needs a correction, Rill reports the gap and leaves the original intact. If the user edits a learned Skill during review, Rill reads the new revision before applying any change.

On reuse, the agent checks the procedure against current files and project rules. If the instructions no longer fit, it investigates the difference and reports any unresolved problem. The user can inspect, edit, undo, archive, or restore a learned Skill. Rill can archive a superseded procedure. Archiving removes it from selection and preserves its history.

## Memory and preferences

A decision about why a project uses a particular test runner belongs in project memory. Instructions for running the tests belong in a Skill. A preference for short test reports applies where the user intended it.

Rill retrieves only the context relevant to the current request. An isolated request stays within its task unless the user makes it a standing preference or repeated feedback supports one. Rill keeps the source of a remembered decision or preference so the user can inspect, correct, or remove it. Current project requirements and newer corrections take precedence over older notes.

## Recovery and delegation

When a session resumes, Rill checks the working tree and the last known result before continuing. If an interrupted command may have changed something, Rill inspects the effect before retrying. If the outcome remains uncertain and repeating the action could cause harm, Rill reports the uncertainty and waits. Cancellation stops new steps and reports any work that may still be running.

For an independent review, the main agent gives a subagent the relevant context, the review question, and the permitted scope. The main agent verifies the returned findings against the diff and reports unresolved issues. If a review requires read-only access and the available tools cannot enforce it, the main agent performs the review itself.
