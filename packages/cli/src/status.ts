import type { BashCommands } from "../../tools/src/bash.ts";
import { modeLabels, type PermissionMode } from "../../tools/src/permissions.ts";
import { spawnSync } from "node:child_process";
import { homedir } from "node:os";
import { basename, sep } from "node:path";
import { stripTerminalSequences, truncateToWidth, visibleWidth } from "@earendil-works/pi-tui";
import type { ContextSnapshot } from "../../agent/src/context.ts";
import type { McpStatus } from "../../agent/src/mcp.ts";
import type { ProjectInstructions } from "../../agent/src/resources.ts";
import type { ModelCapabilities, TokenUsage } from "../../ai/src/model.ts";

export interface TurnStatus {
  usage?: TokenUsage;
  elapsedMs?: number;
  reason?: string;
  modelCalls?: number;
  toolCalls?: number;
}

export interface ChatStatus {
  mcp?: McpStatus;
  workspace: string;
  branch?: string;
  write: boolean;
  commands: BashCommands;
  permissionMode?: PermissionMode;
  tools: readonly string[];
  model: string;
  thinking?: string;
  capabilities?: ModelCapabilities;
  context?: ContextSnapshot;
  session?: string;
  turn?: TurnStatus;
  runningTasks?: number;
  suggestions: boolean;
  projectInstructions?: ProjectInstructions;
  skills?: number;
  selectedSkill?: string;
}

const control = /[\x00-\x1f\x7f-\x9f]/g;

export function displayPath(workspace: string, home = homedir()) {
  const clean = workspace.length > 1 ? workspace.replace(/\/+$/, "") : workspace;
  if (clean === home) return "~";
  if (home !== sep && clean.startsWith(home + sep)) return "~" + clean.slice(home.length);
  return clean;
}

export function readGitBranch(workspace: string): string | undefined {
  const run = (args: string[]) => spawnSync("git", ["-C", workspace, ...args], {
    encoding: "utf8", timeout: 500, stdio: ["ignore", "pipe", "ignore"],
    env: { ...process.env, GIT_OPTIONAL_LOCKS: "0", LC_ALL: "C" },
  });
  const inside = run(["rev-parse", "--is-inside-work-tree"]);
  if (inside.status !== 0 || inside.stdout.trim() !== "true") return;
  const branch = run(["symbolic-ref", "--quiet", "--short", "HEAD"]);
  if (branch.status === 0 && branch.stdout.trim()) return branch.stdout.trim();
  const head = run(["rev-parse", "--short", "HEAD"]);
  if (head.status === 0 && head.stdout.trim()) return `detached @${head.stdout.trim()}`;
  return;
}

export function permissionSummary(write: boolean, commands: BashCommands) {
  if (commands === "host") return "Write enabled · Host Bash (unsandboxed, network enabled)";
  if (commands === "workspace") return "Write enabled · Workspace Bash (sandboxed)";
  if (!write && !commands.length) return "Read-only";
  const parts: string[] = [];
  if (write) parts.push("Write enabled");
  if (commands.length) {
    const shown = commands.map(command => command.replace(control, " ").replace(/\s+/g, " ").trim());
    parts.push(`Bash allowed (${shown.join(", ")})`);
  }
  return parts.join(" · ");
}

export function permissionModeLabel(mode: PermissionMode | undefined) {
  return mode && mode !== "legacy" ? modeLabels[mode] : undefined;
}

function statusPermissionLabel(status: ChatStatus) {
  return permissionModeLabel(status.permissionMode) ?? permissionSummary(status.write, status.commands);
}

export function reasoningSummary(capabilities?: ModelCapabilities, thinking = "default") {
  if (!capabilities) return;
  if (!capabilities.reasoning) return "Reasoning: unsupported";
  const levels = capabilities.thinkingLevels.filter(level => level !== "off");
  return levels.length ? `Reasoning: ${thinking} (supports ${levels.join(", ")})` : "Reasoning: unsupported";
}

function formatElapsed(elapsedMs: number) {
  if (elapsedMs < 1000) return `${elapsedMs}ms`;
  const seconds = elapsedMs / 1000;
  if (seconds < 60) return `${seconds.toFixed(1)}s`;
  const minutes = Math.floor(seconds / 60);
  return `${minutes}m ${Math.round(seconds - minutes * 60)}s`;
}

export function formatTurn(turn?: TurnStatus) {
  const usage = turn?.usage;
  const tokens = usage ? `${usage.total} (in ${usage.input}, out ${usage.output})` : "—";
  const parts = [`Turn tokens: ${tokens}`];
  if (turn?.elapsedMs !== undefined) parts.push(formatElapsed(turn.elapsedMs));
  if (turn?.reason === "stop" && turn.elapsedMs && turn.elapsedMs > 0 && usage?.output &&
      turn.modelCalls === 1 && turn.toolCalls === 0) {
    const speed = usage.output / (turn.elapsedMs / 1000);
    parts.push(`${speed.toFixed(1)} tok/s`);
  }
  return parts.join(" · ");
}

export function formatProjectInstructions(instructions?: ProjectInstructions) {
  if (!instructions || instructions.state === "none") return "Project instructions: none";
  const file = instructions.file ?? "AGENTS.md";
  if (instructions.state === "untrusted") {
    return `Project instructions: ${file} not loaded (use --trust-project)`;
  }
  if (instructions.state === "rejected") {
    const reason = instructions.reason?.replace(control, " ").replace(/\s+/g, " ").trim() || "unreadable file";
    return `Project instructions: ${file} rejected (${reason})`;
  }
  const size = instructions.bytes === undefined ? "" : ` (${instructions.bytes} B${instructions.truncated ? ", truncated" : ""})`;
  return `Project instructions: ${file} loaded${size}`;
}

export function formatContext(snapshot?: ContextSnapshot) {
  const windowLeft = snapshot?.windowPercentLeft === undefined ? "unknown" : `${snapshot.windowPercentLeft}%`;
  const inputLeft = snapshot?.inputPercentLeft === undefined ? "unknown" : `${snapshot.inputPercentLeft}%`;
  return `Context window ${windowLeft} left · input budget ${inputLeft} left`;
}

export function statusReport(status: ChatStatus) {
  const reasoning = reasoningSummary(status.capabilities, status.thinking);
  return [
    [displayPath(status.workspace), status.branch && `⎇ ${status.branch}`,
      statusPermissionLabel(status), status.mcp ? "MCP" : undefined].filter(Boolean).join(" │ "),
    `Session: ${status.session ?? "new"}`,
    [`Model: ${status.model}`, reasoning].filter(Boolean).join(" · "),
    formatContext(status.context),
    [`Tools: ${status.tools.join(", ") || "none"}`, formatTurn(status.turn),
      `Suggestions: ${status.suggestions ? "on" : "off"}`].join(" │ "),
    [formatProjectInstructions(status.projectInstructions), `Skills: ${status.skills ?? 0}`,
      ...(status.mcp ? [`MCP: ${status.mcp.server} · ${status.mcp.state} · ${status.mcp.tools.length} tool(s)`] : []),
      ...(status.selectedSkill ? [`Selected Skill: ${status.selectedSkill}`] : [])].join(" │ "),
  ].map(cleanStatus).join("\n");
}

function cleanStatus(value: string) {
  return stripTerminalSequences(value).replace(control, " ").replace(/[\u202a-\u202e\u2066-\u2069]/g, "");
}

export function statusLines(status: ChatStatus, width: number) {
  if (width < 2) return [];
  const inner = width - 1;
  const divider = " │ ";
  const path = cleanStatus(displayPath(status.workspace));
  const branch = status.branch ? `⎇ ${cleanStatus(status.branch)}` : undefined;
  const bash = status.commands.length > 0;
  const modeLabel = permissionModeLabel(status.permissionMode);
  const permissions = [modeLabel ?? [status.write ? "Write enabled" : "Read-only",
    status.commands === "host" ? "Host Bash" : status.commands === "workspace" ? "Workspace Bash" : bash && "Bash allowed",
    status.mcp && "MCP"].filter(Boolean).join(" · "),
    ...(modeLabel && status.mcp ? ["MCP"] : [])].filter(Boolean).join(" · ");
  const shortMode = status.permissionMode === "ask" ? "Ask" : status.permissionMode === "approve" ? "Approve" : modeLabel;
  const shortPermissions = [shortMode ?? [status.write ? "Write" : "Read-only",
    status.commands === "host" ? "Host Bash" : status.commands === "workspace" ? "Bash" : bash && "Bash",
    status.mcp && "MCP"].filter(Boolean).join("+"),
    ...(modeLabel && status.mcp ? ["MCP"] : [])].filter(Boolean).join("+");
  const name = cleanStatus(status.capabilities?.name ?? status.model.split("/").at(-1)!);
  const effort = status.capabilities?.reasoning ? status.thinking ?? "default" : "off";
  const percent = status.context?.inputPercentLeft;
  const context = percent === undefined ? "Context unknown" : `Context ${percent}% left`;
  const model = `✦ ${name} · Effort ${effort}`;
  const tasks = status.runningTasks ? `${status.runningTasks} task${status.runningTasks === 1 ? "" : "s"} running` : "";
  const shortTasks = status.runningTasks ? `${status.runningTasks} running` : "";
  const fit = (line: string, limit = inner) => truncateToWidth(line, limit, "…");
  const fits = (line: string) => visibleWidth(line) <= inner;

  const full = [path, branch, permissions, model, context, tasks].filter(Boolean).join(divider);
  if (fits(full)) return [" " + full];
  const withoutBranch = [path, permissions, model, context, tasks].filter(Boolean).join(divider);
  if (fits(withoutBranch)) return [" " + withoutBranch];

  const compactPath = path.includes("/") ? "…/" + basename(path) : path;
  const shortModel = `${name} · ${effort}`;
  const shortContext = `Ctx ${percent === undefined ? "?" : percent + "%"}`;
  const tail = [shortPermissions, shortModel, shortContext, shortTasks].filter(Boolean).join(divider);
  const pathRoom = inner - visibleWidth(divider + tail);
  if (pathRoom >= 5) return [" " + fit(compactPath, pathRoom) + divider + tail];

  const first = divider + shortPermissions;
  const second = shortTasks ? divider + shortTasks + divider + shortContext : ` · ${effort}` + divider + shortContext;
  return [
    " " + fit(fit(compactPath, Math.max(0, inner - visibleWidth(first))) + first),
    " " + fit(fit(name, Math.max(0, inner - visibleWidth(second))) + second),
  ];
}
