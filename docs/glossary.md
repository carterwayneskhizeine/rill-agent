# Glossary

| Term | Meaning in Rill |
|---|---|
| Agent harness | The software that connects the model to context, tools, and the loop that runs them. Pi provides the harness that Rill extends. |
| TUI | Terminal user interface. Rill uses Pi’s interactive terminal. |
| Pi package | An installable collection of Pi resources. See [the package contents](architecture.md#the-pi-package). |
| Extension | Code loaded by Pi that can respond to events or add a tool or command. |
| Skill | A reusable procedure described in `SKILL.md`. A bundled Skill ships with the package. A learned Skill comes from [verified work](behavior.md#learning-skills). |
| Project | The repository or folder whose instructions, files, and checks apply to the task. |
| Session | A conversation and its history in Pi. |
| Task | A requested outcome and the work needed to reach it. One session can contain several tasks. |
| Memory | A fact, decision, or preference retained for later use within a defined scope. |
| Subagent | An agent asked to complete a limited part of a task and return a result to the agent that delegated it. |
| Baseline | The result of running a task in unmodified Pi under the [comparison conditions](evaluation.md#comparable-runs). |
