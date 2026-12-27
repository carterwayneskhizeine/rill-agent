import { spawn } from "node:child_process";
import { once } from "node:events";
import type { FileHandle } from "node:fs/promises";
import { num, obj, opt, str } from "@earendil-works/pi-schema";
import type { AgentTool } from "@earendil-works/pi-agent-core";
import { DEFAULT_MAX_BYTES, truncateTail } from "./truncate.ts";

const bashSchema = obj({
  command: str({ minLength: 1 }),
  timeout: opt(num({ exclusiveMinimum: 0, maximum: 60, description: "Timeout in seconds (default 30)" })),
});

export function createBashTool(root: FileHandle, commands: readonly string[]): AgentTool<typeof bashSchema> {
  return {
    name: "bash", label: "bash", parameters: bashSchema,
    description: "Run a read-only check in the workspace. Use one of these exact commands: " + JSON.stringify(commands),
    async execute(_id, { command, timeout = 30 }, signal) {
      if (!commands.includes(command)) throw new Error("Denied. Only the listed commands are authorized.");
      signal?.throwIfAborted();
      // Pass the pinned workspace descriptor to Bubblewrap. Never fall back to a host shell.
      const child = spawn("/usr/bin/bwrap", [
        "--unshare-all", "--die-with-parent", "--new-session", "--cap-drop", "ALL",
        "--ro-bind", "/usr/bin", "/usr/bin", "--ro-bind", "/usr/lib", "/usr/lib",
        "--symlink", "usr/bin", "/bin", "--symlink", "usr/lib", "/lib", "--ro-bind", "/lib64", "/lib64",
        "--ro-bind", process.execPath, "/runtime/node", "--dev", "/dev", "--tmpfs", "/tmp",
        "--ro-bind", "/proc/self/fd/3", "/work", "--chdir", "/work",
        "--clearenv", "--setenv", "PATH", "/runtime:/usr/bin:/bin",
        "/bin/bash", "--noprofile", "--norc", "-c", command,
      ], { detached: true, env: {}, stdio: ["ignore", "pipe", "pipe", root.fd] });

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
        const output = truncateTail(tail);
        const truncated = dropped || output.truncated;
        const outputText = (truncated ? "[Earlier output omitted]\n" : "") + output.content;
        const text = exitCode === 0 ? outputText || "(no output)"
          : outputText + "\n\nCommand exited with code " + exitCode;
        return {
          content: [{ type: "text", text }], isError: exitCode !== 0,
          details: { exitCode }, structuredContent: { output: output.content, truncated, exit_code: exitCode },
        };
      } finally {
        clearTimeout(timer);
        signal?.removeEventListener("abort", onAbort);
      }
    },
  };
}
