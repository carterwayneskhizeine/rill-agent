import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { truncateToWidth, visibleWidth, wrapTextWithAnsi, type Component } from "@earendil-works/pi-tui";

let cachedVersion: string | undefined;

export function rillVersion() {
  if (cachedVersion !== undefined) return cachedVersion;
  try {
    const raw = readFileSync(fileURLToPath(new URL("../../../package.json", import.meta.url)), "utf8");
    const version = (JSON.parse(raw) as { version?: unknown }).version;
    cachedVersion = typeof version === "string" && version.trim() ? version.trim() : "unknown";
  } catch {
    cachedVersion = "unknown";
  }
  return cachedVersion;
}

export function useColor() {
  return process.env.NO_COLOR === undefined && process.env.TERM !== "dumb";
}

const bold = (text: string) => `\x1b[1m${text}\x1b[22m`;
const dim = (text: string) => `\x1b[2m${text}\x1b[22m`;
const identity = (text: string) => text;

// The SVG has a left semicircular cutout. Two vertical samples per cell
// keep the 279 by 308 silhouette close to square on a terminal grid.
const mark = [
  "█████████████",
  "▀▀▀██████████",
  "    ▀████████",
  "     ▐███████",
  "    ▄████████",
  "▄▄▄██████████",
  "█████████████",
];
const wordmark = [
  "",
  "██████▄   ██   ██       ██",
  "██    ██  ██   ██       ██",
  "██████▀   ██   ██       ██",
  "██  ▀█▄   ██   ██       ██",
  "██    ██  ██   ███████  ███████",
  "",
];
const compactMark = "▐██";
const tagline = "A small terminal assistant for your workspace";

export interface BrandOptions {
  mode?: "full" | "compact";
  color?: boolean;
  version?: string;
}

export function renderBrand(width: number, options: BrandOptions = {}): string[] {
  const color = options.color ?? useColor();
  const paint = color ? { strong: bold, quiet: dim } : { strong: identity, quiet: identity };
  const version = options.version ?? rillVersion();
  const compact = options.mode === "compact" || width < 60;
  const pad = " ";
  const inner = Math.max(1, width - visibleWidth(pad));
  const output: string[] = [];
  const add = (text: string, max = inner) => output.push(pad + truncateToWidth(text, max, "…"));

  if (compact) {
    add(paint.strong(compactMark) + " " + paint.strong("RILL") + " " + paint.quiet(`v${version}`));
    if (options.mode !== "compact") {
      add(paint.quiet("Enter send · Tab suggest · /help"));
    }
    return output;
  }

  for (let index = 0; index < mark.length; index++) {
    add(paint.strong(mark[index]) + "   " + paint.strong(wordmark[index].trimEnd()));
  }
  output.push("");
  add(paint.strong("RILL") + " " + paint.quiet(`v${version}`) + (width >= 70 ? " · " + paint.quiet(tagline) : ""));
  for (const line of wrapHints(inner, paint.quiet)) output.push(pad + line);
  return output;
}

function wrapHints(width: number, style: (text: string) => string) {
  const lines = [
    "Enter send · Ctrl+J newline · Up history · Tab suggestion · Esc cancel",
    "/help commands · /model switch model · /resume sessions",
  ];
  if (width < 70) return [style("Enter send · Ctrl+J newline · Tab suggest · /help")];
  return lines.flatMap(line => wrapTextWithAnsi(line, Math.max(1, width))).map(style);
}

export class Welcome implements Component {
  private mode: "full" | "compact";

  constructor(mode: "full" | "compact" = "full") {
    this.mode = mode;
  }

  invalidate() {}

  render(width: number): string[] {
    return renderBrand(width, { mode: this.mode, color: useColor() });
  }
}
