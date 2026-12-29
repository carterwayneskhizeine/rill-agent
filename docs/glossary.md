# Glossary

| Term | Meaning in Rill |
|---|---|
| Pi Roam | The upstream personal-assistant application that hosts Rill's product runtime and extensions. |
| Agent harness | The software that connects a model to context, tools, and the loop that runs them. |
| Agent loop | The repeated steps of choosing an action, performing it, observing the result, and deciding what to do next. |
| Context | The information provided to the model for its current call. |
| Project | A named workspace, folder, or repository with its own context and rules. |
| Project instructions | Workspace guidance read from a file at the workspace root when the user trusts the project. |
| Session | A conversation with the assistant. |
| Task | A requested outcome and the work needed to reach it. |
| Workline | A named group of background tasks in the existing Rill terminal. |
| Midi Rill | Rill's always-on personal assistant application built on Pi Roam, distinct from the maintained Rill CLI. |
| Attempt | One execution of a saved task. Recovery can verify an earlier attempt without starting another. |
| Activity | The view for checking [current and past tasks](behavior.md#activity). |
| Memory | Information available for use during a task or retained for future tasks. See [memory architecture](architecture.md#memory-architecture) for working, long-term, and episodic memory. |
| Skill | A reusable procedure an agent can follow, stored in a `SKILL.md` directory with optional reference, script and other bundled files. |
| Authorization | [Permission to act](behavior.md#authorization) within stated limits. |
| Subagent | An agent assigned a bounded part of another agent's task. |
| Baseline | The observed result from a comparison setup under the same task and evaluation conditions. |
