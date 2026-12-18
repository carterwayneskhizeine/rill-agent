# Architecture

Pi runs in the project’s working directory. Rill uses Pi’s public extension interfaces and Skill format. The [single-machine design](../README.md#scope) works without forking Pi or embedding its SDK in a separate application.

## The Pi package

| Component | Responsibility | Example |
|---|---|---|
| Pi | Provide the TUI, model calls, agent loop, built-in coding tools, context, and session history. | Resume a session and inspect a tool result. |
| Extensions | Run code when a specific event occurs, register tools or commands, and keep records that can be checked later. | Record which test command ran and how it ended. |
| Skills | Give the model instructions for a repeatable procedure that requires judgment. | Decide which tests exercise a change to an importer. |

The installable unit is a [Pi package](reference/pi/README.md). It contains the extensions and Skills maintained with Rill. The developer can try a community extension separately before choosing whether to reuse it. Rill adds custom code only for a need that Pi and the selected extensions leave unmet.

## From a request to a result

1. Pi opens the session with the trusted project instructions and available Skills. Rill selects relevant [saved context](behavior.md#memory-and-preferences) for the current task.
2. The agent follows the [coding workflow](behavior.md#coding-workflow). Extensions check proposed tool calls against the user’s permissions and match each result to its call, even when several calls finish out of order.
3. Rill compares the observed results with the task’s acceptance criteria. A finished model response, an idle session, or a process exit code alone cannot show that a particular test ran.
4. Once the outcome is known, Rill reports the work and [reviews verified procedures](behavior.md#learning-skills). A retry or a resumed session must not produce a second Skill for the same procedure.

The [Pi reference](reference/pi/README.md#extension-events) identifies the events to test. The [roadmap](phase.md) separates initial workflow checks from automatic learning and recovery.

## What persists

| Record | What uses it | Scope |
|---|---|---|
| Pi session | The developer and agent resume the conversation and inspect tool results. | One session. |
| Task progress | Recovery checks the last verified step, pending decisions, and any action with an uncertain outcome. | One task in its project. |
| Memory | A later request can use a relevant fact, decision, or preference with its source. | The project or the user, as applicable. |
| Learned Skill | Pi can discover the procedure for a matching task. Rill keeps prior revisions available for recovery. | The originating project by default. |
| Evaluation record | The developer compares outcomes across runs. | One trial under the [evaluation protocol](evaluation.md). |

Learned Skills and personal records stay separate from the files distributed with Rill. Updating the package preserves them. Rill makes only active Skills for the current scope available to Pi. Backups and archived copies stay outside the directories Pi scans for Skills.

## Trust and permissions

[Pi extensions](reference/pi/README.md) run with the operating system permissions of the Pi process. The developer reviews extensions before loading them. A hook can check calls made through Pi, but it cannot isolate arbitrary code in the same process. When a task needs isolation, the environment running Pi must supply it.

The agent follows the [authorization rules](behavior.md#authorization) for every task. A local working directory does not guarantee that model requests stay on the machine. The developer’s chosen model provider determines where inference runs.
