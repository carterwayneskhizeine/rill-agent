import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

export function fixture(home: string, mode = "normal", allowedTools = ["lookup", "record"]) {
  const path = join(home, "mcp.json");
  const entry = {
    command: process.execPath,
    args: [fileURLToPath(new URL("./mcp-server.ts", import.meta.url)), home, mode, "$(echo literal)"],
    allowedTools, env: { FIXTURE: "hidden-config-value" }, timeout: mode === "hang" ? 0.2 : 15,
  };
  writeFileSync(path, JSON.stringify({ mcpServers: { demo: entry } }));
  return path;
}

export function records(home: string, filename = "events") {
  const file = join(home, filename);
  return existsSync(file) ? readFileSync(file, "utf8").trim().split("\n").filter(Boolean).map(line => JSON.parse(line)) : [];
}
