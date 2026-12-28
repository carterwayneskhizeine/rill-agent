# Pi

[Pi’s terminal](https://docs.pi.dev/latest) provides interactive sessions, tools, and the agent loop. The [package format](https://docs.pi.dev/latest/packages) groups extensions, Skills, prompt templates, and themes. Pi supplies npm libraries for the [independent harness](../../architecture.md#implementation-boundaries).

## Current source reading

The [monorepo](https://github.com/earendil-works/pi) contains separate libraries for model access, agent loop, terminal UI, MCP, durable execution, telemetry, and application objects. This reading supplements the [earlier source notes](#prior-source-reading). The reference index records the reading date. Reading source and checking CLI help establishes which interfaces exist, not that Rill has successfully integrated them.

- [Agent loop and sessions](https://github.com/earendil-works/pi/blob/main/packages/coding-agent/docs/how-pi-works.md): ordinary Pi CLI stores its session as a JSONL tree, reuses the active branch for context, and compacts older messages. The SDK and RPC expose the same agent and session mechanisms.
- [MCP](https://github.com/earendil-works/pi/blob/main/packages/coding-agent/docs/mcp.md): the CLI has a native MCP client with stdio and streamable HTTP connections, OAuth, server configuration, and tool exposure. Local CLI help confirms the `pi mcp` entry point.
- [Durable runtime](https://github.com/earendil-works/pi/tree/main/packages/durable) exposes a separate experimental harness built on `pi-ai` and Chord.
- [Telemetry](https://github.com/earendil-works/pi/tree/main/packages/telemetry): the package defines span/event/metric interfaces and an in-memory adapter, not a complete monitoring deployment. [Pi evals](https://github.com/earendil-works/pi/tree/main/packages/evals) uses Vitest-based agent experiments; Rill supplies its own acceptance criteria.
- [Security](https://github.com/earendil-works/pi/blob/main/packages/coding-agent/docs/security.md): project trust restricts loading certain project resources, not the file or network operations that an enabled tool may execute. Extensions run with the Pi process's privileges.

## Local MCP client

The [package entry point](https://github.com/earendil-works/pi/blob/main/packages/mcp/src/index.ts) and installed npm declarations expose the interfaces used by [Rill](../../../packages/agent/src/mcp.ts). Rill imports the root package and the public `/config-schema` export.

- `mcpStdioServerProperties` and `validateMcpServerConfig` check the shared configuration shape. Rill requires explicit grants and rejects extra fields.
- [McpClient](https://github.com/earendil-works/pi/blob/main/packages/mcp/src/client.ts) negotiates the connection. `listTools` follows cursors and detects cycles. `callTool` matches replies and handles cancellation. Rill accepts the initialized protocol revisions only. Stateless extension negotiation can resend a request. No roots, sampling, permission or elicitation handlers are installed. Pi answers unsupported requests with method not found.
- [StdioTransport](https://github.com/earendil-works/pi/blob/main/packages/mcp/src/transports/stdio.ts) owns framing, pipes and process group shutdown. Rill turns off environment inheritance, closes on transport errors and adds an overall discovery deadline and a call deadline independent of progress messages.
- `createMcpToolName` shortens and disambiguates names. `normalizeMcpInputSchema` fills omitted object defaults and `isMcpInputSchemaDeclarable` checks property names. Rill checks the [supported subset](../../cli.md#local-mcp-tools) before compiling with Pi Schema. `limitMcpContent` bounds the text. Rill excludes media and resources before formatting because `toMcpModelContent` also supports images and resource links.
- The testing export provides an in-memory pair. The [stdio fixture](../../../packages/cli/test/mcp-server.ts) uses the official SDK as a development dependency so tests exercise real process startup, pipes and shutdown.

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

The local Pi source and the installed npm package agree on the public exports below. See the [Rill harness](../../architecture.md#implementation-boundaries) for the APIs Rill uses.

- [Frontmatter parsing](https://github.com/earendil-works/pi/blob/main/packages/coding-agent/src/utils/frontmatter.ts) splits YAML and body text. The generic type describes the expected fields. A YAML number can still reach the caller as a name.
- [Skill discovery](https://github.com/earendil-works/pi/blob/main/packages/coding-agent/src/core/skills.ts) keeps the name and description validators private. Pi can use a directory name for a missing name and accept invalid names or long descriptions with warnings. Even with defaults disabled, `loadSkills` and `loadSkillsFromDir` can follow links and read whole files, including standalone Markdown files in a scan root.
- `formatSkillsForPrompt` puts the file location in the catalog and asks for absolute paths even in indirect mode. Rill accepts a Skill name and an optional relative resource path.
- [Project context loading](https://github.com/earendil-works/pi/blob/main/packages/coding-agent/src/core/resource-loader.ts) through `loadProjectContextFiles` checks the agent directory, ancestor directories and additional filenames such as `AGENTS.override.md`. `DefaultResourceLoader` also manages settings, extensions and other resources outside [Rill’s approved scope](../../cli.md#project-instructions-and-skills).

## Skill management candidates

[pi-hermes-memory](../pi-hermes-memory/README.md) and [@bacnh85/pi-selfskills](../pi-selfskills/README.md) both document a tool named `skill_manage`. Their arguments and write policies differ. Compare the extensions separately. Before using them together, verify which implementation Pi calls and which files it can change.

## Prior source reading

Those source notes were written for an earlier research project. They cover the model adapters, agent loop, CLI, and SDK in the [Pi repository](https://github.com/earendil-works/pi). See `packages/ai/`, `packages/agent/src/agent-loop.ts`, and `packages/coding-agent/docs/`. The notes describe the SDK as an embedding option and explain where extensions run.

- [Earlier source reading and source map](prior-reading.md)
- [Package layout](packages.md)
- [Agent loop](agent-loop.md)
- [Extensions](extensions.md)

The source reading did not cover Pi Roam. Compatibility between Pi CLI extensions and Pi Roam remains untested. The [reference index](../README.md) records the reading dates.
