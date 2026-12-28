import type { FileHandle } from "node:fs/promises";
import {
  createEditTool as piEdit, createReadTool as piRead, createWriteTool as piWrite,
  type EditToolInput, type ReadToolInput, type WriteToolInput, DEFAULT_MAX_BYTES, formatSize,
} from "@earendil-works/pi-coding-agent";
import { checkText, readFile, readText, withFile, writeText, type WriteHooks } from "./workspace.ts";

// Pi resolves mutation queue keys with realpath before calling operations.
// A virtual path under a non-directory cannot follow any workspace links.
// Only the file pinned by withFile is ever used for I/O.
function queueRoot(root: FileHandle) {
  return "/dev/null/rill-" + root.fd;
}

const path = { minLength: 1, description: "Relative workspace file path without links or parent traversal." };

// Pi counts lines and selects the range. Validate every chunk, including
// bytes beyond the visible range, without buffering the rest of the file.
async function* textChunks(handle: FileHandle, size: number) {
  const decoder = new TextDecoder("utf-8", { fatal: true });
  if (!size) return;
  for await (const chunk of handle.createReadStream({ end: size - 1, autoClose: false })) {
    if (chunk.includes(0)) throw new Error("Expected a UTF-8 text file.");
    decoder.decode(chunk, { stream: true });
    yield chunk;
  }
  decoder.decode();
}

export function createReadTool(root: FileHandle) {
  const tool = piRead("/work");
  const props = tool.parameters.properties;
  return {
    ...tool,
    // Strict sampling would require null for omitted numbers, which Rill rejects.
    constrainedSampling: false as const,
    description: tool.description.replace(/Supports text files and images.*?For text files,/, "UTF-8 text only. For text files,"),
    parameters: { ...tool.parameters, additionalProperties: false, properties: {
      path: { ...props.path, ...path },
      offset: { ...props.offset, type: "integer", minimum: 1 },
      limit: { ...props.limit, type: "integer", minimum: 1 },
    } },
    execute(id: string, input: ReadToolInput, signal?: AbortSignal) {
      return withFile(root, input.path, false, signal, file => readFile(file, async (handle, size) => {
        const read = piRead("/work", { operations: {
          access: async () => {}, // Already checked and opened by readFile.
          createReadStream: () => textChunks(handle, size),
          readFile: async () => { throw new Error("Expected a text range with integer line numbers."); },
        } });
        const result = await read.execute(id, input, signal);
        if (result.details?.truncation?.firstLineExceedsLimit) {
          throw new Error(`Line ${input.offset ?? 1} exceeds ${formatSize(DEFAULT_MAX_BYTES)} limit.`);
        }
        return result;
      }));
    },
  };
}

export function createWriteTool(root: FileHandle, hooks?: WriteHooks) {
  const cwd = queueRoot(root);
  const tool = piWrite(cwd);
  const props = tool.parameters.properties;
  return {
    ...tool,
    parameters: { ...tool.parameters, additionalProperties: false,
      properties: { ...props, path: { ...props.path, ...path } } },
    async execute(id: string, input: WriteToolInput, signal?: AbortSignal) {
      checkText(input.content);
      return withFile(root, input.path, true, signal, file => piWrite(cwd, { operations: {
        mkdir: async () => {}, // withFile creates parents through pinned descriptors.
        writeFile: (_, content) => writeText(file, content, signal, undefined, hooks?.forCall(id)),
      } }).execute(id, input, signal));
    },
  };
}

export function createEditTool(root: FileHandle, hooks?: WriteHooks) {
  const cwd = queueRoot(root);
  const tool = piEdit(cwd);
  const props = tool.parameters.properties;
  const item = props.edits.items;
  return {
    ...tool,
    prepareArguments: undefined, // Reject legacy argument forms before dispatch.
    parameters: { ...tool.parameters, additionalProperties: false, properties: {
      path: { ...props.path, ...path },
      edits: { ...props.edits, minItems: 1, items: {
        ...item, additionalProperties: false,
        properties: { ...item.properties, oldText: { ...item.properties.oldText, minLength: 1 } },
      } },
    } },
    execute(id: string, input: EditToolInput, signal?: AbortSignal) {
      return withFile(root, input.path, false, signal, async file => {
        let original: string | undefined;
        return piEdit(cwd, { operations: {
          access: async () => {}, // readText and writeText check the actual target.
          async readFile() {
            original = await readText(file, signal);
            // Pi can fall back to fuzzy matching and counts non-overlapping
            // occurrences. Require a single literal match before it computes the diff.
            const text = original.replace(/^\uFEFF/, "").replace(/\r\n?/g, "\n");
            for (const { oldText } of input.edits) {
              const exact = oldText.replace(/\r\n?/g, "\n");
              const first = text.indexOf(exact);
              if (!exact || first < 0 || first !== text.lastIndexOf(exact)) {
                throw new Error("Each oldText must match exactly once.");
              }
            }
            return Buffer.from(original);
          },
          async writeFile(_, content) {
            if (original === undefined) throw new Error("Read the file before editing.");
            await writeText(file, content, signal, original, hooks?.forCall(id));
          },
        } }).execute(id, input, signal);
      });
    },
  };
}
