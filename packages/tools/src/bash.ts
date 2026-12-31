import { StringDecoder } from "node:string_decoder";
import type { FileHandle } from "node:fs/promises";
import { createBashTool as piBash, createLocalBashOperations, DEFAULT_MAX_BYTES, truncateTail,
  type BashToolInput } from "@earendil-works/pi-coding-agent";

export type BashCommands = readonly string[] | "host";

async function runHost(root: FileHandle, command: string, timeout: number,
    onData: (text: string) => void, signal?: AbortSignal) {
  signal?.throwIfAborted();
  const decoder = new StringDecoder("utf8");
  const bash = createLocalBashOperations({ shellPath: "/bin/bash" });
  // The descriptor selects the starting directory without restricting host paths.
  try {
    const result = await bash.exec(command, "/proc/self/fd/" + root.fd, {
      onData: chunk => onData(decoder.write(chunk)), timeout, signal, env: process.env,
    });
    onData(decoder.end());
    return result.exitCode;
  } catch (error) {
    if (signal?.aborted) signal.throwIfAborted();
    if (error instanceof Error && error.message.startsWith("timeout:")) {
      throw new Error(`Command timed out after ${timeout} seconds.`);
    }
    throw error;
  }
}

async function runCommand(root: FileHandle, command: string, timeout: number, signal?: AbortSignal) {
  // Keep a rolling tail in memory. The full output never goes to a host temp file.
  let tail = "";
  let dropped = false;
  function onData(data: string) {
    tail += data;
    if (tail.length > DEFAULT_MAX_BYTES * 2) {
      dropped = true;
      tail = tail.slice(-DEFAULT_MAX_BYTES);
    }
  }
  const exitCode = await runHost(root, command, timeout, onData, signal);
  if (exitCode === null) throw new Error("Command terminated without an exit code.");
  const output = truncateTail(tail);
  return { exitCode, output: output.content, truncated: dropped || output.truncated };
}

export function createBashTool(root: FileHandle, commands: BashCommands) {
  if (commands !== "host" && !Array.isArray(commands)) throw new Error("Unknown Bash permission. Restart chat.");
  const allowed = Array.isArray(commands) ? new Set(commands) : undefined;
  const permission = (allowed
    ? "Only these exact commands are authorized: " + JSON.stringify(commands) + ". "
    : "") + "Bash runs directly on the host from the workspace with the host filesystem, environment and network.";
  const tool = piBash("/work", { exposeSessionEnvironment: false });
  const props = tool.parameters.properties;
  return {
    ...tool,
    // Strict sampling would require null for omitted numbers, which Rill rejects.
    constrainedSampling: false as const,
    description: tool.description.replace("If truncated, full output is saved to a temp file.",
      "Output stays in memory.") + " " + permission,
    parameters: { ...tool.parameters, additionalProperties: false, properties: {
      command: { ...props.command, minLength: 1 },
      timeout: { ...props.timeout, exclusiveMinimum: 0, maximum: 60, description: "Timeout in seconds (default 30)" },
    } },
    async execute(id: string, input: BashToolInput, signal?: AbortSignal) {
      let truncated = false;
      const bash = piBash("/work", {
        exposeSessionEnvironment: false,
        operations: {
          async exec(command, _cwd, { onData, timeout = 30, signal }) {
            if (allowed && !allowed.has(command)) throw new Error("Denied. Only the listed commands are authorized.");
            if (!(timeout > 0 && timeout <= 60)) throw new Error("Expected a timeout above 0 and at most 60 seconds.");
            // Pi persists oversized output to a host file. Feed it only the bounded tail.
            const result = await runCommand(root, command, timeout, signal);
            truncated = result.truncated;
            onData(Buffer.from(result.output));
            return { exitCode: result.exitCode };
          },
        },
      });
      const result = await bash.execute(id, input, signal);
      const output = result.structuredContent;
      if (!output || typeof output !== "object" || !("exit_code" in output)) throw new Error("Missing exit code.");
      if (truncated && result.content[0]?.type === "text") {
        result.content[0].text = "[Earlier output omitted]\n" + result.content[0].text;
      }
      return { ...result, isError: result.isError ?? false, details: { exitCode: output.exit_code },
        structuredContent: { ...output, truncated } };
    },
  };
}
