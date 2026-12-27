import type { FileHandle } from "node:fs/promises";
import { arr, obj, str } from "@earendil-works/pi-schema";
import type { AgentTool } from "@earendil-works/pi-agent-core";
import { applyEditsToNormalizedContent, applyReplacementsToOriginal, normalizeToLF } from "./edit-diff.ts";
import { filePath, readText, withFile, writeText } from "./workspace.ts";

const editSchema = obj({
  path: filePath,
  edits: arr(obj({ oldText: str({ minLength: 1 }), newText: str() }), { minItems: 1 }),
});

export function createEditTool(root: FileHandle): AgentTool<typeof editSchema> {
  return {
    name: "edit", label: "edit", parameters: editSchema,
    description: "Edit a single UTF-8 file. Each edits[].oldText must match a unique, non-overlapping region of the original file.",
    async execute(_id, { path, edits }, signal) {
      await withFile(root, path, false, signal, async file => {
        const rawContent = await readText(file, signal);
        signal?.throwIfAborted();
        // Strip BOM before matching. The model will not include an invisible BOM in oldText.
        const bom = rawContent.startsWith("\uFEFF") ? "\uFEFF" : "";
        const content = rawContent.slice(bom.length);
        const normalizedContent = normalizeToLF(content);
        const { newContent, replacements } = applyEditsToNormalizedContent(normalizedContent, edits, path);
        const finalContent = bom + (content === normalizedContent
          ? newContent : applyReplacementsToOriginal(content, replacements));
        await writeText(file, finalContent, signal, rawContent);
      });
      return { content: [{ type: "text", text: `Successfully replaced ${edits.length} block(s) in ${path}.` }], details: {} };
    },
  };
}
