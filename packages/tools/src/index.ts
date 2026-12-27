import type { FileHandle } from "node:fs/promises";
import type { AgentTool } from "@earendil-works/pi-agent-core";
import { createBashTool } from "./bash.ts";
import { createEditTool } from "./edit.ts";
import { createReadTool } from "./read.ts";
import { createWriteTool } from "./write.ts";

export { openWorkspace } from "./workspace.ts";

export function workspaceTools(root: FileHandle, write: boolean, commands: readonly string[]): AgentTool<any>[] {
  const tools: AgentTool<any>[] = [createReadTool(root)];
  if (write) tools.push(createWriteTool(root), createEditTool(root));
  if (commands.length) tools.push(createBashTool(root, commands));
  return tools;
}
