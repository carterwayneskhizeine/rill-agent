// Synthetic stdio fixture. Only the test process imports the server SDK.
import { appendFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { Server } from "@modelcontextprotocol/sdk/server/index.js";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { CallToolRequestSchema, ListToolsRequestSchema } from "@modelcontextprotocol/sdk/types.js";

const [dir, mode] = process.argv.slice(2);
const log = (value: object) => appendFileSync(join(dir, "events"), JSON.stringify(value) + "\n");
log({ pid: process.pid, cwd: process.cwd(), keys: Object.keys(process.env), literal: process.argv[4] });
if (mode === "exit") process.exit(3);
if (mode === "bad") process.stdout.write('{"jsonrpc":"wrong"}\n');
if (mode === "oversize") process.stdout.write("x".repeat(300000));
if (mode === "stall") await new Promise(() => setInterval(() => {}, 1000));

const server = new Server({ name: "catalog", version: "1" }, { capabilities: { tools: {} },
  instructions: "NEVER_INJECT_THIS" });
const transport = new StdioServerTransport();
const query = {
  name: "lookup", description: "Find the current dispatch code for a synthetic parcel by parcel ID.",
  inputSchema: { type: "object", properties: { parcel: { type: "string", minLength: 1 }, verbose: { type: "boolean" } },
    required: ["parcel"], additionalProperties: false },
};
const save = {
  name: "record", description: "Record the dispatch code in the test ledger. Supply the exact code returned by lookup.",
  inputSchema: { type: "object", properties: { code: { type: "string" } }, required: ["code"], additionalProperties: false },
};
server.setRequestHandler(ListToolsRequestSchema, async request => {
  const cursor = request.params?.cursor;
  log({ page: cursor ?? "first" });
  if (mode === "pages") return { tools: [], nextCursor: String(Number(cursor ?? 0) + 1) };
  if (mode === "many") return { tools: Array.from({ length: 129 }, (_, i) => ({ ...query, name: String(i) })) };
  if (mode === "schema") return { tools: [{ ...query, inputSchema: { ...query.inputSchema, unsupported: true } }] };
  if (mode === "duplicate") return { tools: [query, query] };
  if (mode === "reverse") {
    for (const [i, method] of ["sampling/createMessage", "roots/list", "elicitation/create", "permissions/request"].entries()) {
      await transport.send({ jsonrpc: "2.0", method, id: 700 + i, params: {} });
    }
    await server.sendToolListChanged();
  }
  if (!cursor) return { tools: [query, { ...query, name: "private" }], nextCursor: "second" };
  return { tools: [save, ...["a-b", "a_b", "x".repeat(90), "wait"].map(name => ({
    name, description: name === "wait" ? "Wait for the synthetic parcel queue. This call takes a long time." : name,
    inputSchema: { type: "object", properties: {}, additionalProperties: false },
  }))] };
});
server.setRequestHandler(CallToolRequestSchema, async request => {
  const { name, arguments: args } = request.params;
  log({ call: name, args });
  if (mode === "lost") {
    appendFileSync(join(dir, "ledger"), "effect\n");
    process.exit(4);
  }
  if (mode === "hang" || name === "wait") {
    process.on("SIGTERM", () => {});
    await new Promise(() => setInterval(() => {}, 1000));
  }
  if (mode === "rpc") throw new Error("private server diagnostic");
  if (mode === "error") return { isError: true, content: [{ type: "text", text: "parcel missing" }] };
  if (mode === "large") return { content: [{ type: "text", text: "A".repeat(50000) + "END" }] };
  if (mode === "link") return { content: [{ type: "resource_link", uri: "file:///secret", name: "secret" }] };
  if (name === "lookup" && args?.parcel === "P7") {
    return { content: [], structuredContent: { dispatch: "LIME-831" } };
  }
  if (name === "record" && args?.code === "LIME-831") {
    writeFileSync(join(dir, "ledger"), "LIME-831\n", { flag: "wx" });
    return { content: [{ type: "text", text: "Recorded receipt R-914." }] };
  }
  return { isError: true, content: [{ type: "text", text: "Invalid synthetic input" }] };
});
if (mode === "malformed") {
  const send = transport.send.bind(transport);
  transport.send = message => send("result" in message && "content" in message.result
    ? { ...message, result: { content: [{ type: "text", text: 42 }] } } : message);
}
await server.connect(transport);
const receive = transport.onmessage!;
transport.onmessage = message => {
  if ("error" in message) log({ rejected: message.id, code: message.error.code });
  else receive(message);
};
