# Pi

The 2026-12-11 source reading describes Pi's coding agent SDK as an embedding entry point alongside its CLI. The model adapters, agent loop, and coding agent sit in separate packages. The notes identify hooks for preparing context and checking tool calls. They also describe extensions running in the host process, some with terminal UI hooks, and separate loading paths for Skills and MCP tools.

- Upstream [Pi repository](https://github.com/earendil-works/pi). See `packages/ai/`, `packages/agent/src/agent-loop.ts`, `packages/coding-agent/docs/` (`sdk.md`, `extensions.md`, `skills.md`, `mcp.md`), and `packages/mcp/`.
- Prior notes in [midi-loop's Pi reference](https://github.com/carterwayneskhizeine/midi-loop/tree/main/docs/reference/pi) explain the package boundaries, loop, and extension points. The original reading did not run Pi's test suites.

[Rill's runtime design](../../architecture.md#agent-runtime) defines the SDK integration. Pi Roam is still in development and serves as a design reference. The SDK reading did not cover Pi Roam, and extension compatibility in Rill has yet to be tested.
