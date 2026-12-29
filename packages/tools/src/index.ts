import type { FileHandle } from "node:fs/promises";
import type { AgentTool } from "@earendil-works/pi-agent-core";
import { createBashTool, type BashCommands } from "./bash.ts";
import { createReadTool, createWriteTool, createEditTool } from "./files.ts";
import type { WriteHooks } from "./workspace.ts";

export { openWorkspace } from "./workspace.ts";

export function workspaceTools(root: FileHandle, write: boolean, commands: BashCommands,
    hooks?: WriteHooks): AgentTool<any>[] {
  const tools: AgentTool<any>[] = [createReadTool(root)];
  if (write) tools.push(createWriteTool(root, hooks), createEditTool(root, hooks));
  if (commands.length) tools.push(createBashTool(root, commands));
  return tools;
}
