import { spawnSync } from "node:child_process";
import { homedir } from "node:os";
import { sep } from "node:path";
import { truncateToWidth, visibleWidth, wrapTextWithAnsi } from "@earendil-works/pi-tui";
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
  permissions: string;
  tools: readonly string[];
  model: string;
  thinking?: string;
  capabilities?: ModelCapabilities;
  context?: ContextSnapshot;
  session?: string;
  turn?: TurnStatus;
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

export function permissionSummary(write: boolean, commands: readonly string[]) {
  if (!write && !commands.length) return "Read-only";
  const parts: string[] = [];
  if (write) parts.push("Write enabled");
  if (commands.length) {
    const shown = commands.map(command => command.replace(control, " ").replace(/\s+/g, " ").trim());
    parts.push(`Bash allowed (${shown.join(", ")})`);
  }
  return parts.join(" · ");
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

export function statusLines(status: ChatStatus, width: number) {
  if (width < 90) {
    const inner = Math.max(1, width - 2);
    const fit = (text: string) => truncateToWidth(text.replace(control, " "), inner, "…");
    const pair = (left: string, right: string) => {
      const remaining = inner - visibleWidth(right) - 3;
      return remaining < 5 ? fit(right) : truncateToWidth(left.replace(control, " "), remaining, "…") + " · " + right;
    };
    const level = status.capabilities?.reasoning ? status.thinking ?? "default" : "unsupported";
    const scope = status.permissions.split(" (")[0];
    const model = width < 60 ? status.model.slice(status.model.indexOf("/") + 1) : status.model;
    const budget = status.context?.inputPercentLeft;
    const rows = [
      pair(displayPath(status.workspace), scope),
      pair(model, "Thinking: " + level),
      pair("Tools: " + status.tools.join(", "), status.turn?.usage ? "Turn tokens: " + status.turn.usage.total :
        "Suggestions: " + (status.suggestions ? "on" : "off")),
      pair("Session: " + (status.session?.slice(0, 8) ?? "new"), status.selectedSkill ? "Skill: " + status.selectedSkill.replace(control, " ") :
        "Skills: " + (status.skills ?? 0) + (budget === undefined ? "" : " · " + budget + "% left")),
    ];
    return rows.map(row => " " + row);
  }
  const first = [
    displayPath(status.workspace),
    ...(status.branch ? [`⎇ ${status.branch}`] : []),
    status.permissions,
    `Session: ${status.session ?? "new"}`,
  ].join(" │ ");
  const reasoning = reasoningSummary(status.capabilities, status.thinking);
  const modelLine = `Model: ${status.model}${reasoning ? ` · ${reasoning}` : ""}`;
  const contextLine = formatContext(status.context);
  const second = [
    ...wrapTextWithAnsi(modelLine, Math.max(1, width - 2)).map(part => " " + part),
    ...wrapTextWithAnsi(contextLine, Math.max(1, width - 2)).map(part => " " + part),
  ];
  if (visibleWidth(modelLine + " │ " + contextLine) <= width - 2) {
    second.splice(0, second.length,
      ...wrapTextWithAnsi(`${modelLine} │ ${contextLine}`, Math.max(1, width - 2)).map(part => " " + part));
  }
  const third = [
    `Tools: ${status.tools.map(tool => tool.replace(control, " ")).join(", ") || "none"}`,
    formatTurn(status.turn),
    `Suggestions: ${status.suggestions ? "on" : "off"}`,
  ].join(" │ ");
  const fourth = [
    formatProjectInstructions(status.projectInstructions),
    `Skills: ${status.skills ?? 0}`,
    ...(status.mcp ? [`MCP: ${status.mcp.server} · ${status.mcp.state} · ${status.mcp.tools.length} ${status.mcp.tools.length === 1 ? "tool" : "tools"}`] : []),
    ...(status.selectedSkill ? [`Selected Skill: ${status.selectedSkill.replace(control, " ")}`] : []),
  ].join(" │ ");
  const wrap = (line: string) => wrapTextWithAnsi(line.replace(control, " "), Math.max(1, width - 2)).map(part => " " + part);
  return [...wrap(first), ...second, ...wrap(third), ...wrap(fourth)];
}
