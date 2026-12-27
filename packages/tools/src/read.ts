import type { FileHandle } from "node:fs/promises";
import { int, obj, opt } from "@earendil-works/pi-schema";
import type { AgentTool } from "@earendil-works/pi-agent-core";
import { filePath, readFile, withFile } from "./workspace.ts";
import { DEFAULT_MAX_BYTES, DEFAULT_MAX_LINES, formatSize, type TruncationResult, truncateHead } from "./truncate.ts";

const readSchema = obj({
  path: filePath,
  offset: opt(int({ minimum: 1, description: "Line number to start reading from (1-indexed)" })),
  limit: opt(int({ minimum: 1, description: "Maximum number of lines to read" })),
});

export function createReadTool(root: FileHandle): AgentTool<typeof readSchema> {
  return {
    name: "read", label: "read", parameters: readSchema,
    description: "Read a UTF-8 text file. Use offset and limit to continue past 2000 lines or 50 KiB.",
    async execute(_id, { path, offset = 1, limit }, signal) {
      return withFile(root, path, false, signal, file => readFile(file, async (handle, size) => {
        const chunks = handle.createReadStream({ end: Math.max(0, size - 1), autoClose: false });
        const { totalFileLines, truncation, firstLineBytes } =
          await selectLinesFromStream(chunks, offset - 1, limit, signal);
        if (offset > totalFileLines) throw new Error(`Offset ${offset} is beyond end of file (${totalFileLines} lines total)`);
        if (truncation.firstLineExceedsLimit) {
          throw new Error(`Line ${offset} is ${formatSize(firstLineBytes)}, exceeds ${formatSize(DEFAULT_MAX_BYTES)} limit.`);
        }
        let text = truncation.content;
        const nextOffset = offset + (truncation.truncated ? truncation.outputLines : limit ?? totalFileLines);
        if (nextOffset <= totalFileLines) {
          text += `\n\n[Showing lines ${offset}-${nextOffset - 1} of ${totalFileLines}. Use offset=${nextOffset} to continue.]`;
        }
        return { content: [{ type: "text" as const, text }], details: truncation.truncated ? { truncation } : {} };
      }));
    },
  };
}

/** The lines a read shows, with the file's line count; line counts follow `text.split("\n")`. */
interface SelectedLines {
  totalFileLines: number;
  truncation: TruncationResult;
  /** Bytes of the first selected line, for the notice when it alone exceeds the byte limit. */
  firstLineBytes: number;
}

/**
 * Select lines from a file read in chunks. Only lines truncateHead can show are stored; the rest are
 * counted, so memory does not grow with the file. Stops reading when the signal aborts.
 */
async function selectLinesFromStream(
  chunks: AsyncIterable<Uint8Array>,
  startLine: number,
  limit: number | undefined,
  signal: AbortSignal | undefined,
): Promise<SelectedLines> {
  const endLine = limit === undefined ? Number.POSITIVE_INFINITY : startLine + limit;
  const decoder = new TextDecoder("utf-8", { ignoreBOM: true, fatal: true });
  const storedLines: string[] = [];
  let storedBytes = 0;
  let storedPastCaps = false;
  let line = 0;
  let selectedLines = 0;
  let selectedBytes = 0;
  let firstLineBytes = 0;
  let lastLineEmpty = true;
  // The selected line being read: its text, while it is stored, and its size.
  let pieces: string[] | undefined = [];
  let lineBytes = 0;
  let lineHasText = false;

  const appendToLine = (text: string, start: number, end: number) => {
    lineHasText = true;
    if (!pieces) return;
    const piece = text.slice(start, end);
    // A line over the byte cap is never shown, and a first line over it is only measured: never store
    // all of a 1 GB line.
    if (lineBytes <= DEFAULT_MAX_BYTES) pieces.push(piece);
    lineBytes += Buffer.byteLength(piece, "utf-8");
  };
  const finishLine = () => {
    if (pieces) {
      if (selectedLines === 0) firstLineBytes = lineBytes;
      // Storing continues one line past the caps: truncateHead ignores a trailing empty line, so the
      // line after the cap must be there for it to decide truncation as for the full text.
      if (storedLines.length > DEFAULT_MAX_LINES || storedBytes > DEFAULT_MAX_BYTES) storedPastCaps = true;
      const text = pieces.join("");
      storedBytes += Buffer.byteLength(text, "utf-8") + (storedLines.length > 0 ? 1 : 0);
      storedLines.push(text);
    }
    selectedLines++;
    lastLineEmpty = !lineHasText;
    pieces = storedPastCaps ? undefined : [];
    lineBytes = 0;
    lineHasText = false;
  };
  const select = (text: string) => {
    let position = 0;
    // Start of the selected text in this piece, measured as a whole: the joined lines' size.
    let selectionStart = -1;
    while (true) {
      const selected = line >= startLine && line < endLine;
      if (selected && selectionStart === -1) selectionStart = position;
      const newline = text.indexOf("\n", position);
      const end = newline === -1 ? text.length : newline;
      if (selected && end > position) appendToLine(text, position, end);
      if (newline === -1) break;
      if (selected) {
        finishLine();
        if (line + 1 === endLine) {
          selectedBytes += Buffer.byteLength(text.slice(selectionStart, newline), "utf-8");
          selectionStart = -1;
        }
      }
      line++;
      position = newline + 1;
    }
    if (selectionStart !== -1) selectedBytes += Buffer.byteLength(text.slice(selectionStart), "utf-8");
  };

  for await (const chunk of chunks) {
    // Leaving the loop closes the stream.
    if (signal?.aborted) throw new Error("Operation aborted");
    if (chunk.includes(0)) throw new Error("Expected a UTF-8 text file.");
    select(decoder.decode(chunk, { stream: true }));
  }
  select(decoder.decode());
  if (line >= startLine && line < endLine) finishLine();
  const truncation: TruncationResult = {
    ...truncateHead(storedLines.join("\n")),
    // truncateHead's counts for the joined selected lines, which drop a trailing empty line.
    totalLines: selectedBytes === 0 ? 0 : selectedLines - (lastLineEmpty ? 1 : 0),
    totalBytes: selectedBytes,
  };
  return { totalFileLines: line + 1, truncation, firstLineBytes };
}
