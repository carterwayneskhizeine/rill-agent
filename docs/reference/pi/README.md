# Pi

[Pi’s terminal](https://docs.pi.dev/latest) provides interactive sessions, tools, and the agent loop. The [package format](https://docs.pi.dev/latest/packages) groups extensions, Skills, prompt templates, and themes. The [Rill architecture](../../architecture.md#the-pi-package) identifies which of these resources Rill needs.

## Extension events

The [extension guide](https://docs.pi.dev/latest/extensions) describes several events relevant to the coding workflow. These are integration points to verify in Pi.

| Event | What an extension can observe or do | What to check in a trial |
|---|---|---|
| `tool_call` | Inspect a proposed tool call and block it when a rule applies. | A blocked call leaves the target file unchanged. |
| `tool_execution_end` | Observe the final result for a call, including a call that failed or was blocked. | Concurrent calls can finish out of order. Match each result to its call. |
| `agent_settled` | Observe when Pi has finished automatic continuations for a request. | An aborted run can settle too. Check the task outcome separately before learning from it. |

The earlier `agent_end` event can precede retries or queued messages. Treating every such event as a finished task could start more than one review.

## Skill discovery and trust

The [Skills guide](https://docs.pi.dev/latest/skills) describes how Pi presents names and descriptions to the model and lets it read the full `SKILL.md` on demand. A Skill can be available and still go unused. A trial needs to distinguish automatic selection from an explicit `/skill:name` request.

Pi loads extension code inside its own process. The [extension guide](https://docs.pi.dev/latest/extensions) explains why the developer needs to trust that code. The [package guide](https://docs.pi.dev/latest/packages) covers project trust and how to try a package for one invocation.

## Skill management candidates

[pi-hermes-memory](../pi-hermes-memory/README.md) and [@bacnh85/pi-selfskills](../pi-selfskills/README.md) both document a tool named `skill_manage`. Their arguments and write policies differ. Compare the extensions separately. Before using them together, verify which implementation Pi calls and which files it can change.

## Prior source reading

The [midi-loop Pi notes](https://github.com/carterwayneskhizeine/midi-loop/tree/main/docs/reference/pi) cover the model adapters, agent loop, CLI, and SDK in the [Pi repository](https://github.com/earendil-works/pi). See `packages/ai/`, `packages/agent/src/agent-loop.ts`, and `packages/coding-agent/docs/`. The notes describe the SDK as an embedding option and explain where extensions run.

The source reading did not cover Pi Roam. Compatibility between Pi CLI extensions and Pi Roam remains untested. The [reference index](../README.md) records the reading dates.
