import type { FileHandle } from "node:fs/promises";
import { obj, str } from "@earendil-works/pi-schema";
import type { AgentTool } from "@earendil-works/pi-agent-core";
import { checkText, filePath, withFile, writeText } from "./workspace.ts";

const writeSchema = obj({ path: filePath, content: str({ description: "Content to write to the file" }) });

export function createWriteTool(root: FileHandle): AgentTool<typeof writeSchema> {
  return {
    name: "write", label: "write", parameters: writeSchema,
    description: "Create or overwrite a UTF-8 file, creating parent directories. Use edit for targeted changes.",
    async execute(_id, { path, content }, signal) {
      checkText(content); // Reject invalid content before creating directories.
      await withFile(root, path, true, signal, file => writeText(file, content, signal));
      return { content: [{ type: "text", text: `Successfully wrote to ${path}` }], details: {} };
    },
  };
}
