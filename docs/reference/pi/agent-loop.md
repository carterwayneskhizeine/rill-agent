# The shape of the agent loop

> Historical source reading for [Pi](https://github.com/earendil-works/pi), written for an earlier research project. The dates, source paths, and measurements below refer to the original reading, not a new check; Rill has not repeated them. The design described is the earlier project's, not a Rill requirement.

> How a turn runs in pi: what the loop is configured with, where the model is called, where a tool call is decided, and what happens to a response the model could not finish. Read in the clone on 2026-12-11 at the latest head; paths are relative to the root of the pi repository. The opening page is [README.md](prior-reading.md).

## What the earlier project would take

**A loop that speaks one message type and converts only at the boundary.** The loop works with the agent's own message type throughout, and turns it into the model's message type at the moment of the call and nowhere else. The conversion is a field of the loop's configuration rather than a step inside it, and its contract is written down: it must not throw, because a throw interrupts the loop without producing an event sequence, so a caller returns a safe fallback instead.

**A context that may be changed before every call.** A second optional hook runs on the agent's own messages before the conversion, and exists for the two jobs that need it: pruning the context window, and injecting context from a source outside the conversation.

**A turn that is prepared, requested, answered and answered again.** The loop runs: it looks for what the user typed while the model was working, prepares the next turn from the last completed one, prepares the request, calls the model, and then acts on the answer. When the answer holds tool calls, they are executed and their results go back into the context, and the loop runs again while there are more calls or pending messages.

**Tool calls that may run one after another or all at once.** The decision is in the model's own answer: a call marked as sequential makes the whole set run in order, and otherwise the calls run in parallel. Each call passes a preparation step before it runs — the hook that may block or change it — and the events of the execution are emitted as they happen.

**A response the model could not finish is not executed.** When the response hits the output token limit, the tool calls it carries are not run: they fail with a message that says the arguments may be truncated and that the call should be issued again with complete arguments. Running them on arguments the model never finished writing is how a half-written file gets written.

**A key resolved per call.** The loop configuration can resolve the key for each call rather than hold it, which is what makes a short-lived token that expires during a long tool phase usable.

## What the loop is configured with

The configuration carries the model, the conversion, the optional context transform and the optional key resolver, and the hooks around the turn: one that prepares the next turn, one that prepares the request, one that runs before a tool call and one that runs after it, together with the mode that decides how tool calls are executed and the mode that decides how a prompt arriving mid-turn is queued.

## Where it is in pi

| Path | What it holds |
|:--|:--|
| `packages/agent/src/agent-loop.ts` | The loop: the entry that starts it, the run itself, the tool execution, the truncation rule |
| `packages/agent/src/agent.ts` | The agent: the state, the events and the hooks it wires into the loop |
| `packages/agent/src/types.ts` | The configuration and the context types the loop is written against |
| `packages/agent/src/stream-fn.ts` | The default way the loop calls the model |
| `packages/agent/src/proxy.ts` | The proxy the agent can sit behind |
| `packages/ai/src/utils/event-stream.ts` | The event stream the loop's events travel on |

## How we know it holds

Read in pi's own source on 2026-12-11: the loop module, the agent module and the type definitions they are written against.
