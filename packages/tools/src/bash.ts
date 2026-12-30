import { spawn } from "node:child_process";
import { StringDecoder } from "node:string_decoder";
import { once } from "node:events";
import type { FileHandle } from "node:fs/promises";
import { createBashTool as piBash, createLocalBashOperations, DEFAULT_MAX_BYTES, truncateTail,
  type BashToolInput } from "@earendil-works/pi-coding-agent";

export type BashCommands = readonly string[] | "host" | "workspace";

async function runSandbox(root: FileHandle, command: string, timeout: number,
    onData: (text: string) => void, signal: AbortSignal | undefined, options: { write: boolean; network: boolean }) {
  signal?.throwIfAborted();
  // Pass the pinned workspace descriptor to Bubblewrap. Never fall back to a host shell.
  const child = spawn("/usr/bin/bwrap", [
    "--unshare-all", ...(options.network ? ["--share-net"] : []),
    "--die-with-parent", "--new-session", "--cap-drop", "ALL",
    "--ro-bind", "/usr/bin", "/usr/bin", "--ro-bind", "/usr/lib", "/usr/lib",
    "--symlink", "usr/bin", "/bin", "--symlink", "usr/lib", "/lib", "--ro-bind", "/lib64", "/lib64",
    "--ro-bind", process.execPath, "/runtime/node", "--dev", "/dev", "--tmpfs", "/tmp",
    ...(options.write ? ["--bind-fd", "3", "/work"] : ["--ro-bind", "/proc/self/fd/3", "/work"]),
    "--chdir", "/work",
    "--clearenv", "--setenv", "PATH", "/runtime:/usr/bin:/bin",
    "/bin/bash", "--noprofile", "--norc", "-c", command,
  ], { detached: true, env: {}, stdio: ["ignore", "pipe", "pipe", root.fd] });

  child.stdout!.setEncoding("utf8").on("data", onData);
  child.stderr!.setEncoding("utf8").on("data", onData);
  let timedOut = false;
  const onAbort = () => child.kill("SIGKILL");
  const timer = setTimeout(() => {
    timedOut = true;
    onAbort();
  }, timeout * 1000);
  signal?.addEventListener("abort", onAbort, { once: true });
  try {
    const [exitCode] = await once(child, "close").catch(() => {
      throw new Error("Could not start Bubblewrap. Check /usr/bin/bwrap and namespace support.");
    });
    signal?.throwIfAborted();
    if (timedOut) throw new Error(`Command timed out after ${timeout} seconds.`);
    if (exitCode === null) throw new Error("Command terminated without an exit code.");
    return exitCode;
  } finally {
    clearTimeout(timer);
    signal?.removeEventListener("abort", onAbort);
  }
}

async function runCommand(root: FileHandle, commands: BashCommands, command: string, timeout: number, signal?: AbortSignal) {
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
  let exitCode: number;
  if (commands === "host") {
    const decoder = new StringDecoder("utf8");
    const bash = createLocalBashOperations({ shellPath: "/bin/bash" });
    // The descriptor selects the starting directory without restricting host paths.
    const result = await bash.exec(command, "/proc/self/fd/" + root.fd, {
      onData: chunk => onData(decoder.write(chunk)), timeout, signal, env: process.env,
    });
    onData(decoder.end());
    if (result.exitCode === null) throw new Error("Command terminated without an exit code.");
    exitCode = result.exitCode;
  } else {
    const workspace = commands === "workspace";
    exitCode = await runSandbox(root, command, timeout, onData, signal,
      { write: workspace, network: workspace });
  }
  const output = truncateTail(tail);
  return { exitCode, output: output.content, truncated: dropped || output.truncated };
}

export function createBashTool(root: FileHandle, commands: BashCommands) {
  if (commands !== "host" && commands !== "workspace" && !Array.isArray(commands)) {
    throw new Error("Unknown Bash permission. Restart chat.");
  }
  const allowed = Array.isArray(commands) ? new Set(commands) : undefined;
  const sandboxedWorkspace = commands === "workspace";
  const permission = allowed
    ? "Read-only workspace. Only these exact commands are authorized: " + JSON.stringify(commands)
    : sandboxedWorkspace
      ? "Workspace sandbox. Commands run inside the workspace with workspace reads and writes, network access, and no host home or ~/.rill files."
      : "Bash runs directly on the host from the workspace with host filesystem and network access.";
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
            const result = await runCommand(root, commands, command, timeout, signal);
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
