import { closeSync, constants, fstatSync, openSync, readSync } from "node:fs";
import { isAbsolute } from "node:path";
import type { AgentTool } from "@earendil-works/pi-agent-core";
import {
  createMcpToolName, isMcpInputSchemaDeclarable, limitMcpContent, McpClient, normalizeMcpInputSchema,
  STATELESS_PROTOCOL_VERSION, StdioTransport, validateMcpServerConfig, type Tool,
} from "@earendil-works/pi-mcp";
import { mcpStdioServerProperties } from "@earendil-works/pi-mcp/config-schema";
import { arr, compile, num, obj, opt, str, type Static } from "@earendil-works/pi-schema";
import manifest from "../../../package.json" with { type: "json" };

export const MCP_ARGUMENT_MAX_BYTES = 16 * 1024;
const configMaxBytes = 32 * 1024;

const serverSchema = obj({
  ...mcpStdioServerProperties,
  allowedTools: arr(str({ minLength: 1, maxLength: 128 }), { minItems: 1, maxItems: 24 }),
  timeout: opt(num({ minimum: 0.1, maximum: 60 })),
});
const serverCheck = compile(serverSchema);
export type McpConfig = Static<typeof serverSchema> & { name: string };

function record(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

export function readMcpConfig(path?: string): McpConfig | undefined {
  if (path === undefined) return;
  try {
    if (!isAbsolute(path)) throw new Error();
    const fd = openSync(path, constants.O_RDONLY | constants.O_NONBLOCK | constants.O_NOFOLLOW);
    let raw;
    try {
      const stat = fstatSync(fd);
      if (!stat.isFile() || stat.nlink !== 1 || stat.size > configMaxBytes) throw new Error();
      const data = Buffer.alloc(configMaxBytes + 1);
      const size = readSync(fd, data);
      if (size !== stat.size) throw new Error();
      raw = JSON.parse(new TextDecoder("utf8", { fatal: true }).decode(data.subarray(0, size)));
    } finally {
      closeSync(fd);
    }
    if (!record(raw) || Object.keys(raw).length !== 1 || !record(raw.mcpServers)) throw new Error();
    const entries = Object.entries(raw.mcpServers);
    if (entries.length !== 1) throw new Error();
    const [name, entry] = entries[0];
    if (name.length > 48 || validateMcpServerConfig(name, entry).kind !== "stdio" ||
        !serverCheck.check(entry) || !isAbsolute(entry.command) || (entry.cwd !== undefined && !isAbsolute(entry.cwd)) ||
        entry.allowedTools.some(tool => !/^[!-~]+$/.test(tool) || tool === "*") ||
        new Set(entry.allowedTools).size !== entry.allowedTools.length ||
        Object.keys(entry.env ?? {}).some(key => !/^[A-Za-z_][A-Za-z0-9_]*$/.test(key) || key === "__proto__") ||
        [entry.command, entry.cwd, ...(entry.args ?? []), ...Object.values(entry.env ?? {})].some(v => v?.includes("\0"))) {
      throw new Error();
    }
    return { ...entry, name };
  } catch {
    throw new Error("Invalid MCP config. Use an absolute JSON file path, one local command and explicit allowedTools.");
  }
}

// pi-schema ignores unknown keywords. Admit only constraints we can preserve for the provider and check locally.
function supportedSchema(schema: unknown, depth = 0): boolean {
  if (!record(schema) || depth > 6) return false;
  const keys = ["type", "description", "title"];
  if ([schema.title, schema.description].some(v => v !== undefined && typeof v !== "string")) return false;
  switch (schema.type) {
    case "object": {
      keys.push("properties", "required", "additionalProperties");
      const props = schema.properties;
      if (!record(props) || Object.keys(props).some(k => ["__proto__", "constructor", "prototype"].includes(k)) ||
          !Object.values(props).every(v => supportedSchema(v, depth + 1))) return false;
      const required = schema.required;
      if (required !== undefined && (!Array.isArray(required) || new Set(required).size !== required.length ||
          !required.every(k => typeof k === "string" && Object.hasOwn(props, k)))) return false;
      if (schema.additionalProperties !== undefined && typeof schema.additionalProperties !== "boolean") return false;
      break;
    }
    case "array":
      keys.push("items", "minItems", "maxItems");
      if (!supportedSchema(schema.items, depth + 1)) return false;
      break;
    case "string":
      keys.push("minLength", "maxLength", "enum");
      if (schema.enum !== undefined && (!Array.isArray(schema.enum) || !schema.enum.length ||
          !schema.enum.every(v => typeof v === "string") || new Set(schema.enum).size !== schema.enum.length)) return false;
      break;
    case "integer":
    case "number":
      keys.push("minimum", "maximum");
      if ([schema.minimum, schema.maximum].some(v => v !== undefined && !Number.isFinite(v))) return false;
      break;
    case "boolean": break;
    default: return false;
  }
  return Object.keys(schema).every(k => keys.includes(k)) &&
    [schema.minItems, schema.maxItems, schema.minLength, schema.maxLength]
      .every(v => v === undefined || (typeof v === "number" && Number.isSafeInteger(v) && v >= 0));
}

export interface McpStatus {
  server: string;
  state: "idle" | "connecting" | "connected" | "closed" | "failed";
  tools: { name: string; original: string }[];
  error?: string;
}

function adapt(client: McpClient, config: McpConfig, tool: Tool, name: string): AgentTool<any> {
  const parameters = normalizeMcpInputSchema(tool.inputSchema);
  if ((tool.description !== undefined && typeof tool.description !== "string") ||
      tool.inputSchema.type === null || parameters.type !== "object" || !supportedSchema(parameters) ||
      !isMcpInputSchemaDeclarable(parameters) || tool.execution?.taskSupport === "required" ||
      Buffer.byteLength(JSON.stringify(tool)) > 8192) throw new Error();
  compile(parameters);
  const label = config.name + "/" + tool.name;
  return {
    name, label, parameters, constrainedSampling: false, replay: "never",
    description: tool.description || label,
    async execute(_id, args, signal) {
      signal?.throwIfAborted();
      if (client.connectionState !== "connected") throw new Error("MCP disconnected before dispatch.");
      const deadline = AbortSignal.timeout(Math.ceil((config.timeout ?? 15) * 1000));
      const details = { mcp: label };
      try {
        const result = await client.callTool(tool.name, args, {
          signal: signal ? AbortSignal.any([signal, deadline]) : deadline,
        });
        // Pi validates the result envelope. Check individual blocks before treating a response as success.
        if (result.isError !== undefined && typeof result.isError !== "boolean") throw new Error();
        const lines = result.content.map(block => {
          if (!record(block) || typeof block.type !== "string") throw new Error();
          if (block.type !== "text") return "[Non-text MCP data omitted.]";
          if (typeof block.text !== "string") throw new Error();
          return block.text;
        });
        if (result.structuredContent !== undefined) lines.push(JSON.stringify(result.structuredContent));
        const { content } = await limitMcpContent([{ type: "text", text: lines.join("\n") || "[Empty MCP result.]" }]);
        return { content, details, isError: result.isError === true };
      } catch {
        const cause = signal?.aborted ? "cancelled" : deadline.aborted ? "timed out" : "connection or protocol failure";
        const text = `MCP ${label} ${cause}. Outcome unknown. Check the effect before retrying.`;
        return { content: [{ type: "text", text }], isError: true, details: { ...details, unknown: true } };
      }
    },
  };
}

export async function connectMcp(config: McpConfig, signal: AbortSignal,
    notify: (status: McpStatus, tools?: AgentTool<any>[]) => void) {
  const server = config.name;
  const client = new McpClient({ name: "rill", version: manifest.version, connectTimeoutMs: 5000, requestTimeoutMs: 65000 });
  const transport = new StdioTransport({
    command: config.command, args: config.args, cwd: config.cwd ?? "/", inheritEnv: false,
    env: { PATH: "/usr/bin:/bin", LANG: "C.UTF-8", ...config.env },
    maxMessageBytes: 256 * 1024, maxStderrBytes: 4096, closeTimeoutMs: 500,
  });
  let closing: Promise<void> | undefined;
  const close = () => closing ??= client.close();
  const deadline = AbortSignal.any([signal, AbortSignal.timeout(5000)]);
  const stop = () => { void close(); };
  deadline.addEventListener("abort", stop, { once: true });
  transport.onError(stop);
  let error = "MCP connection failed.";
  let status: McpStatus = { server, state: "connecting", tools: [] };
  notify(status);
  try {
    deadline.throwIfAborted();
    const info = await client.connect(transport);
    // Stateless extension negotiation can resend a call. Only accept a session handshake.
    if (info.protocolVersion === STATELESS_PROTOCOL_VERSION || !info.capabilities.tools) throw new Error();
    error = "MCP tool discovery failed or exceeded its limit.";
    let pages = 0, count = 0;
    // Pi follows cursors and rejects cycles. Stop it before another page can exceed our turn budget.
    const unsubscribe = transport.onMessage(message => {
      if ("result" in message && record(message.result) && Array.isArray(message.result.tools)) {
        count += message.result.tools.length;
        pages++;
        if (count > 128 || (pages >= 8 && message.result.nextCursor)) stop();
      }
    });
    const catalog = await client.listTools({ signal: deadline });
    unsubscribe();
    deadline.throwIfAborted();
    if (closing || catalog.length > 128 || client.connectionState !== "connected") throw new Error();
    const byName = new Map(catalog.map(tool => [tool.name, tool]));
    error = "MCP tool missing, duplicated or unsupported schema.";
    if (byName.size !== catalog.length) throw new Error();
    const taken = new Set<string>();
    const tools = config.allowedTools.map(original => {
      const tool = byName.get(original);
      if (!tool) throw new Error();
      const name = createMcpToolName(server, original, candidate => taken.has(candidate));
      if (taken.has(name)) throw new Error();
      taken.add(name);
      return adapt(client, config, tool, name);
    });
    status = { server, state: "connected", tools: tools.map(({ name }, i) => ({ name, original: config.allowedTools[i] })) };
    notify(status, tools);
    const disconnected = client.onClose(() => {
      status = { ...status, state: "failed", error: "MCP disconnected." };
      notify(status);
    });
    return {
      tools,
      async close() {
        disconnected();
        await close();
        notify({ ...status, state: status.state === "failed" ? "failed" : "closed" });
      },
    };
  } catch {
    await close();
    if (deadline.aborted) error = signal.aborted ? "MCP connection cancelled." : "MCP discovery timed out.";
    notify({ server, state: "failed", tools: [], error });
    throw new Error(error);
  } finally {
    deadline.removeEventListener("abort", stop);
  }
}
