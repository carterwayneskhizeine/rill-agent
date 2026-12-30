import type { BashCommands } from "./bash.ts";
import { relativeFile } from "./workspace.ts";

export type PermissionMode = "read-only" | "ask" | "approve" | "full" | "legacy";
export type SelectablePermissionMode = Exclude<PermissionMode, "legacy">;
export type ApprovalDecision = "approve" | "deny" | "cancel";

export const modeLabels: Record<SelectablePermissionMode, string> = {
  "read-only": "Read Only",
  ask: "Ask for approval",
  approve: "Approve for me",
  full: "Full Access",
};

export const modeDescriptions: Record<SelectablePermissionMode, string> = {
  "read-only": "Read the workspace only. Writes, edits and Bash are unavailable.",
  ask: "Read the workspace freely. Confirm each write, edit or Bash operation before it runs.",
  approve: "Allow routine workspace operations. Out-of-scope, destructive or high-risk actions still ask.",
  full: "Allow read, write, edit and workspace Bash without per-command confirmation until this chat exits.",
};

export const permissionChoices = [
  { value: "ask", label: modeLabels.ask, description: "Read freely; confirm writes, edits and Bash." },
  { value: "approve", label: modeLabels.approve, description: "Auto-approve routine workspace operations; ask for risky or out-of-scope ones." },
  { value: "full", label: modeLabels.full, description: "Read, write, edit and workspace Bash without per-call confirmation." },
  { value: "read-only", label: modeLabels["read-only"], description: "Read only; no writes, edits or Bash." },
] as const;

export function parsePermissionMode(value: string): SelectablePermissionMode | undefined {
  return value === "read-only" || value === "ask" || value === "approve" || value === "full" ? value : undefined;
}

export function modeGrant(mode: PermissionMode, legacy: { write: boolean; commands: BashCommands }) {
  if (mode === "legacy") return legacy;
  if (mode === "read-only") return { write: false, commands: [] as BashCommands };
  return { write: true, commands: "workspace" as BashCommands };
}

export function modeToolNames(mode: PermissionMode): string[] {
  if (mode === "read-only") return ["read"];
  return ["read", "write", "edit", "bash"];
}

export interface PermissionRequest {
  id: string;
  tool: string;
  kind: "write" | "edit" | "bash" | "mcp";
  target?: string;
  command?: string;
  preview?: string;
  reason: string;
}

export interface PermissionApprover {
  (request: PermissionRequest, signal?: AbortSignal): Promise<ApprovalDecision>;
}

export interface PermissionGate {
  mode(): PermissionMode;
  authorize(input: { id: string; name: string; args: unknown; signal?: AbortSignal }): Promise<void>;
}

export function createPermissionGate(options: {
  initial: PermissionMode;
  legacy: { write: boolean; commands: BashCommands };
  getMode?: () => PermissionMode;
  approve?: PermissionApprover;
}): PermissionGate {
  const current = () => options.getMode?.() ?? options.initial;
  return {
    mode: current,
    async authorize({ id, name, args, signal }) {
      signal?.throwIfAborted();
      const mode = current();
      if (mode === "legacy") return;
      if (name === "echo" || name === "read" || name === "skill" || name === "history" ||
          name === "task_status" || name === "delegate") return;
      if (mode === "read-only") {
        throw new Error(`Denied. ${modeLabels["read-only"]} mode does not allow ${name} or external side effects.`);
      }
      if (name === "write" || name === "edit") {
        const path = stringArg(args, "path");
        const target = safeTarget(path);
        if (mode === "approve" && target !== undefined && insideWorkspace(target)) return;
        if (mode === "full" && path !== undefined) return;
        await ask(options, signal, {
          id, tool: name, kind: name, ...(path === undefined ? {} : { target }),
          ...(name === "write" ? writePreview(args) : {}),
          reason: mode === "ask" ? "Ask for approval mode requires confirmation before file changes." :
            "The target path is outside the workspace or invalid.",
        });
        return;
      }
      if (name === "bash") {
        const command = stringArg(args, "command");
        if (mode === "full") return;
        if (mode === "approve" && command !== undefined) {
          const verdict = classifyBash(command);
          if (verdict.routine) return;
          await ask(options, signal, {
            id, tool: name, kind: "bash", command, reason: verdict.reason,
          });
          return;
        }
        await ask(options, signal, {
          id, tool: name, kind: "bash", ...(command === undefined ? {} : { command }),
          reason: "Ask for approval mode requires confirmation before Bash.",
        });
        return;
      }
      if (name.startsWith("mcp__")) {
        if (mode === "full") return;
        await ask(options, signal, {
          id, tool: name, kind: "mcp", target: name, preview: argumentPreview(args),
          reason: "MCP tools run outside the workspace sandbox and need explicit approval.",
        });
        return;
      }
      throw new Error(`Denied. ${name} is not allowed in ${modeLabels[mode as Exclude<PermissionMode, "legacy">] ?? mode} mode.`);
    },
  };
}

async function ask(options: { approve?: PermissionApprover }, signal: AbortSignal | undefined,
    request: PermissionRequest) {
  signal?.throwIfAborted();
  if (!options.approve) {
    throw new Error("Denied. This operation needs user approval, but no interactive client is available.");
  }
  const decision = await options.approve(request, signal);
  signal?.throwIfAborted();
  if (decision === "approve") return;
  if (decision === "deny") throw new Error("Denied. The user declined this operation.");
  throw new Error("Denied. The user cancelled this operation.");
}

function stringArg(args: unknown, key: string) {
  if (!args || typeof args !== "object") return undefined;
  const value = (args as Record<string, unknown>)[key];
  return typeof value === "string" ? value : undefined;
}

function safeTarget(path: string | undefined) {
  if (path === undefined || path.includes("\0")) return undefined;
  return path;
}

function insideWorkspace(path: string) {
  try {
    relativeFile(path);
    return true;
  } catch {
    return false;
  }
}

function writePreview(args: unknown) {
  const content = stringArg(args, "content");
  if (content === undefined) return {};
  const text = content.length > 240 ? content.slice(0, 240) + "…" : content;
  return { preview: text };
}

function argumentPreview(args: unknown) {
  try {
    const text = JSON.stringify(args);
    return text.length > 400 ? text.slice(0, 400) + "…" : text;
  } catch {
    return "";
  }
}

const routineCommands = new Set([
  "cat", "ls", "pwd", "stat", "file", "wc", "head", "tail", "grep", "egrep", "fgrep", "rg",
  "sort", "uniq", "cut", "tr", "diff", "cmp", "find", "tree", "du", "basename", "dirname",
  "realpath", "readlink", "test", "[", "true", "false", "echo", "printf", "node", "npm",
  "tsc", "eslint", "prettier", "vitest", "jest", "mkdir", "touch", "cp", "mv", "git",
]);

const destructiveCommands = new Set([
  "rm", "rmdir", "shred", "dd", "mkfs", "mount", "umount", "chmod", "chown", "chgrp",
  "kill", "pkill", "sudo", "su", "doas", "systemctl", "service", "crontab", "reboot",
  "shutdown", "poweroff", "apt", "apt-get", "dpkg", "yum", "dnf", "pacman", "apk",
  "pip", "pip3", "curl", "wget", "ssh", "scp", "rsync", "nc", "ncat", "socat", "ftp",
  "telnet", "docker", "podman", "xargs", "make", "bash", "sh", "zsh", "python", "python3",
  "perl", "ruby", "env",
]);

// Explicit rules for Approve for me. A command is routine only when every
// simple segment uses a workspace-local allowed program and safe arguments.
// Anything else goes to the user; the model cannot vote itself a wider rule.
export function classifyBash(command: string): { routine: boolean; reason: string } {
  if (!command.trim() || /[\x00-\x08\x0b\x0c\x0e-\x1f\x7f]/.test(command)) {
    return { routine: false, reason: "The command is empty or contains control characters." };
  }
  if (/[`]|\$\(|\$\{|\$[A-Za-z_0-9]|~|<\(|>\(/.test(command)) {
    return { routine: false, reason: "The command uses shell expansion or substitution." };
  }
  const segments = splitSegments(command);
  if (!segments) return { routine: false, reason: "The command has unclosed quotes or unsupported shell syntax." };
  for (const segment of segments) {
    const tokens = tokenize(segment);
    if (!tokens) return { routine: false, reason: "The command has unsupported shell syntax." };
    const words: string[] = [];
    for (let index = 0; index < tokens.length; index++) {
      const token = tokens[index];
      if (/^(?:\d*>&\d+|\d*>&-$|\d*<&\d+)$/.test(token)) continue;
      if (/^(?:\d*>>?|\d*<)$/.test(token)) {
        const target = tokens[++index];
        if (target === undefined) return { routine: false, reason: "A redirection has no target." };
        if (target === "/dev/null" || (token.includes(">") && /^&?\d+$/.test(target))) continue;
        if (!safeRelativeTarget(target)) return { routine: false, reason: "A redirection targets a path outside the workspace." };
        continue;
      }
      if (/^\d*(?:>>?|<<|<)/.test(token)) {
        const match = token.match(/^\d*(?:>>?|<<|<)(.*)$/);
        const rest = match?.[1] ?? "";
        if (token.includes("<<") || rest.startsWith("(")) {
          return { routine: false, reason: "The command uses an unsupported redirection." };
        }
        if (rest === "/dev/null" || (/^&?\d+$/.test(rest))) continue;
        if (!rest || !safeRelativeTarget(rest)) {
          return { routine: false, reason: "A redirection targets a path outside the workspace." };
        }
        continue;
      }
      words.push(token);
    }
    while (words.length && /^[A-Za-z_][A-Za-z0-9_]*=/.test(words[0])) {
      if (words[0].includes("$")) return { routine: false, reason: "The command sets an unsafe environment value." };
      words.shift();
    }
    if (!words.length) return { routine: false, reason: "A command segment has no program." };
    for (const word of words) {
      if (word === ".." || word.split("/").includes("..") || word.startsWith("~") || word.startsWith("/")) {
        return { routine: false, reason: "The command references a path outside the workspace." };
      }
    }
    const program = words[0];
    if (destructiveCommands.has(program)) return { routine: false, reason: `The command ${program} is not routine.` };
    if (program.includes("/")) return { routine: false, reason: "Running a path directly is not a routine rule." };
    if (!routineCommands.has(program)) return { routine: false, reason: `The command ${program} is not in the routine allowlist.` };
    const check = checkProgram(program, words.slice(1));
    if (!check.routine) return check;
  }
  return { routine: true, reason: "" };
}

function checkProgram(program: string, args: string[]): { routine: boolean; reason: string } {
  if (program === "node") {
    if (args.some(arg => arg === "-e" || arg === "--eval" || arg === "-p" || arg === "--print" ||
        arg === "--input-type" || arg.startsWith("--experimental"))) {
      return { routine: false, reason: "Inline or experimental Node options need approval." };
    }
  }
  if (program === "npm") {
    const sub = args[0];
    if (sub !== "test" && sub !== "run" && sub !== "start") {
      return { routine: false, reason: `npm ${sub ?? ""} is not a routine workspace check.`.trim() };
    }
  }
  if (program === "find" && args.some(arg => ["-delete", "-exec", "-execdir", "-ok", "-okdir"].includes(arg))) {
    return { routine: false, reason: "find actions that change or run files need approval." };
  }
  if (program === "git") {
    const sub = args[0];
    if (!["status", "diff", "log", "show", "rev-parse", "ls-files", "grep", "blame", "add", "commit"].includes(sub ?? "")) {
      return { routine: false, reason: `git ${sub ?? ""} is not a routine read or commit operation.`.trim() };
    }
    if (args[0] === "commit" && args.some(arg => arg.startsWith("--amend"))) {
      return { routine: false, reason: "Amending a commit needs approval." };
    }
  }
  return { routine: true, reason: "" };
}

function safeRelativeTarget(value: string) {
  if (!value || value.includes("\0") || value.startsWith("~") || value.startsWith("/")) return false;
  const clean = value.replace(/^['"]|['"]$/g, "");
  return clean !== ".." && !clean.split("/").includes("..");
}

// Split a shell command on top-level ; && || | and newlines while respecting simple quotes.
function splitSegments(command: string): string[] | undefined {
  const parts: string[] = [];
  let current = "";
  let quote: "'" | '"' | undefined;
  for (let index = 0; index < command.length; index++) {
    const char = command[index];
    if (quote) {
      current += char;
      if (char === quote) quote = undefined;
      continue;
    }
    if (char === "'" || char === '"') {
      quote = char;
      current += char;
      continue;
    }
    if (char === "\\") return undefined;
    if (char === ";" || char === "\n") {
      parts.push(current);
      current = "";
      continue;
    }
    if (char === "&" || char === "|") {
      const next = command[index + 1];
      if (char === "|" && next === "|") {
        parts.push(current);
        current = "";
        index++;
        continue;
      }
      if (char === "&" && next === "&") {
        parts.push(current);
        current = "";
        index++;
        continue;
      }
      if (char === "|") {
        parts.push(current);
        current = "";
        continue;
      }
      if (char === "&") return undefined;
    }
    current += char;
  }
  if (quote) return undefined;
  parts.push(current);
  return parts.filter(part => part.trim() !== "");
}

function tokenize(segment: string): string[] | undefined {
  const tokens: string[] = [];
  let current = "";
  let quote: "'" | '"' | undefined;
  for (let index = 0; index < segment.length; index++) {
    const char = segment[index];
    if (quote) {
      if (char === quote) quote = undefined;
      else current += char;
      continue;
    }
    if (char === "'" || char === '"') {
      quote = char;
      continue;
    }
    if (char === " ") {
      if (current) { tokens.push(current); current = ""; }
      continue;
    }
    if (char === "\t") continue;
    current += char;
  }
  if (quote) return undefined;
  if (current) tokens.push(current);
  return tokens;
}

function unquote(token: string) {
  return token;
}
