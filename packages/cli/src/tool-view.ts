import { ToolExecutionComponent, renderDiff } from "@earendil-works/pi-coding-agent";
import { Text, truncateToWidth, type TUI } from "@earendil-works/pi-tui";
import type { ToolProgress } from "../../agent/src/turn.ts";
import { useColor } from "./brand.ts";

const labels = { checking: "Checking", running: "Running", ok: "Succeeded", error: "Failed", blocked: "Denied" };

function describe(name: string, input: unknown) {
  if (!input || typeof input !== "object") return "";
  const args = input as Record<string, unknown>;
  const field = (key: string) => typeof args[key] === "string" ? args[key] : "";
  switch (name) {
    case "read": {
      const start = typeof args.offset === "number" ? args.offset : 1;
      const end = typeof args.limit === "number" ? start + args.limit - 1 : "end";
      return field("path") + " · lines " + start + "–" + end;
    }
    case "write":
    case "edit": return field("path");
    case "bash": return field("command");
    case "skill": return [field("name"), field("resource")].filter(Boolean).join("/");
    default:
      if (!name.startsWith("mcp__")) return "";
      return JSON.stringify(args, (key, value) =>
        /key|auth|pass|secret|token|cookie|credential|header/i.test(key) ? "[hidden]" : value);
  }
}

export function toolBlock(screen: TUI, cwd: string, first: ToolProgress, safe: (value: string) => string) {
  const name = safe(first.name).replace(/\s+/g, " ").slice(0, 100);
  const input = safe(describe(first.name, first.args));
  let heading = "";
  let output = "";
  const block = new ToolExecutionComponent(name, first.id, {}, { showImages: false }, {
    renderShell: "self",
    renderCall: () => new Text(useColor() ? "\x1b[1m" + heading + "\x1b[22m" : heading, 1, 0),
    renderResult: (_, { expanded }) => {
      const body = new Text(output, 2, 0);
      return {
        invalidate: () => body.invalidate(),
        render(width) {
          const lines = body.render(width);
          if (expanded || lines.length <= 4) return lines;
          return [...lines.slice(0, 4), truncateToWidth("  … " + (lines.length - 4) + " more lines · Ctrl+O", width)];
        },
      };
    },
  }, screen, cwd);

  function update(event: ToolProgress, interrupted = false) {
    const pending = !interrupted && (event.status === "checking" || event.status === "running");
    const label = event.unknown ? "Outcome unknown" : interrupted ? "Interrupted" :
      event.status !== "ok" && event.output === "Operation aborted" ? "Cancelled" :
      event.denied ? "Denied" : labels[event.status];
    const detail = event.detail ? safe(event.detail) : "";
    const exit = Number.isInteger(event.exitCode) ? " (exit " + event.exitCode + ")" : "";
    const time = event.name === "bash" && Number.isFinite(event.durationMs) ? " · " + event.durationMs + " ms" : "";
    heading = [`Tool ${name} · ${label}${exit}${time}`, detail, event.name === "skill" && detail ? "" : input]
      .filter(Boolean).join(" · ");
    const diff = event.diff && typeof event.diff === "string" ? safe(event.diff) : "";
    output = [diff && useColor() ? renderDiff(diff) : diff, safe(event.output === "" && !pending ? "(No output)" : event.output ?? "")].filter(Boolean).join("\n");
    block.updateResult({ content: [], isError: !pending && event.status !== "ok" }, pending);
  }
  update(first);
  return { block, update, interrupt: () => update(first, true) };
}
