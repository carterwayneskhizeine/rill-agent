// Pure view helpers for the Memory workspace: time labels, the Git activity calendar,
// file trees, Markdown link resolution, diff rows and split-pane sizing.

export type DocLike = {
  path: string;
  title?: string;
  description?: string;
  core?: boolean;
  size?: number;
};

export function fileName(path: string) {
  return path.split("/").at(-1)?.replace(/\.md$/u, "") ?? path;
}
export function dirName(path: string) {
  return path.includes("/") ? path.split("/").slice(0, -1).join("/") : "";
}
export function isIndexPath(path: string) {
  return isIndexPathName(path.split("/").at(-1) ?? "");
}
function isIndexPathName(name: string) {
  return name === "MEMORY.md";
}
export function isRootPath(path: string) {
  return path === "human.md" || path === "persona.md" || path === "MEMORY.md";
}
export function docTitle(path: string) {
  const parts = path.split("/").filter(Boolean);
  return parts.map(part => part.replace(/\.md$/u, "")).join(" / ");
}

export function localDayKey(value: number | Date) {
  const date = value instanceof Date ? value : new Date(value);
  const year = date.getFullYear();
  const month = String(date.getMonth() + 1).padStart(2, "0");
  const day = String(date.getDate()).padStart(2, "0");
  return `${year}-${month}-${day}`;
}

function startOfLocalDay(value: number | Date) {
  const date = new Date(value);
  date.setHours(0, 0, 0, 0);
  return date;
}

function addLocalDays(date: Date, days: number) {
  const next = new Date(date);
  next.setDate(next.getDate() + days);
  return next;
}

export function fullTime(at: number) {
  return new Date(at).toLocaleString([], { year: "numeric", month: "short", day: "numeric", hour: "2-digit", minute: "2-digit" });
}

export function shortTime(at: number) {
  const date = new Date(at);
  if (Date.now() - at < 86_400_000) return date.toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });
  return date.toLocaleDateString([], { month: "short", day: "numeric" });
}

/** Relative label compared by local calendar day, matching the convention "yesterday" / "7 days ago". */
export function relativeTime(at: number, now = Date.now()) {
  const diffMs = now - at;
  if (!Number.isFinite(at) || diffMs < 0) return "just now";
  const seconds = Math.floor(diffMs / 1000);
  if (seconds < 60) return "just now";
  const minutes = Math.floor(seconds / 60);
  if (minutes < 60) return `${minutes} minute${minutes === 1 ? "" : "s"} ago`;
  const days = Math.round((startOfLocalDay(now).getTime() - startOfLocalDay(at).getTime()) / 86_400_000);
  if (days <= 0) {
    const hours = Math.max(1, Math.floor(seconds / 3600));
    return `${hours} hour${hours === 1 ? "" : "s"} ago`;
  }
  if (days === 1) return "yesterday";
  if (days <= 30) return `${days} days ago`;
  const date = new Date(at);
  const sameYear = date.getFullYear() === new Date(now).getFullYear();
  return date.toLocaleDateString([], sameYear ? { month: "short", day: "numeric" } : { year: "numeric", month: "short", day: "numeric" });
}

export function originOf(commit: { body?: string; authorName?: string }) {
  if (commit.body && /^Origin:\s*Owner\b/imu.test(commit.body)) return "Owner";
  return "Rill";
}

export type HeatCell = {
  dayKey: string;
  date: Date;
  count: number;
  level: 0 | 1 | 2 | 3 | 4;
  future: boolean;
};

export type HeatMonthLabel = { column: number; label: string };
export type HeatWeekdayLabel = { row: number; label: string };

export type HeatmapModel = {
  weeks: number;
  columns: HeatCell[][];
  months: HeatMonthLabel[];
  weekdays: HeatWeekdayLabel[];
  total: number;
  max: number;
  start: Date;
  end: Date;
};

const MONTH_NAMES = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

/**
 * Builds a Sunday-start 26-week activity calendar ending in the current local week.
 * Counts use local calendar days so a commit near midnight lands on the day the reader sees.
 */
export function heatmapModel(
  commits: readonly { at: number }[],
  options: { now?: number; weeks?: number } = {},
): HeatmapModel {
  const now = options.now ?? Date.now();
  const weeks = Math.max(1, Math.min(options.weeks ?? 26, 53));
  const today = startOfLocalDay(now);
  const currentSunday = addLocalDays(today, -today.getDay());
  const firstSunday = addLocalDays(currentSunday, -(weeks - 1) * 7);
  const end = addLocalDays(currentSunday, 6);
  end.setHours(23, 59, 59, 999);

  const counts = new Map<string, number>();
  for (const commit of commits) {
    if (!Number.isFinite(commit.at)) continue;
    const key = localDayKey(commit.at);
    counts.set(key, (counts.get(key) ?? 0) + 1);
  }
  const raw: Omit<HeatCell, "level">[][] = [];
  let max = 0;
  let total = 0;
  for (let week = 0; week < weeks; week++) {
    const column: Omit<HeatCell, "level">[] = [];
    for (let row = 0; row < 7; row++) {
      const date = addLocalDays(firstSunday, week * 7 + row);
      const dayKey = localDayKey(date);
      const count = counts.get(dayKey) ?? 0;
      max = Math.max(max, count);
      total += count;
      column.push({ dayKey, date, count, future: date.getTime() > today.getTime() });
    }
    raw.push(column);
  }
  const columns: HeatCell[][] = raw.map(column => column.map(cell => ({
    ...cell,
    level: (cell.count === 0 ? 0 : max <= 1 ? 1 : Math.min(4, Math.max(1, Math.ceil((cell.count / max) * 4)))) as HeatCell["level"],
  })));

  const months: HeatMonthLabel[] = [];
  let previousMonth = -1;
  columns.forEach((column, index) => {
    const sunday = column[0]!.date;
    const month = sunday.getMonth();
    if (month !== previousMonth) {
      months.push({ column: index, label: MONTH_NAMES[month]! });
      previousMonth = month;
    }
  });
  const weekdays: HeatWeekdayLabel[] = [
    { row: 1, label: "Mon" },
    { row: 3, label: "Wed" },
    { row: 5, label: "Fri" },
  ];
  return { weeks, columns, months, weekdays, total, max, start: firstSunday, end };
}

export type MemoryLink =
  | { kind: "external"; href: string }
  | { kind: "doc"; path: string }
  | { kind: "missing"; target: string }
  | { kind: "ignore" };

function decodePath(value: string) {
  try { return decodeURIComponent(value); } catch { return value; }
}

export function normalizeMemoryPath(value: string) {
  const parts: string[] = [];
  for (const segment of value.replace(/\\/gu, "/").split("/")) {
    if (!segment || segment === ".") continue;
    if (segment === "..") {
      parts.pop();
      continue;
    }
    parts.push(segment);
  }
  return parts.join("/");
}

/** Classifies a Markdown link in a memory file against the loaded documents. */
export function classifyMemoryLink(href: string, fromPath: string, docs: readonly DocLike[]): MemoryLink {
  const raw = href.trim();
  if (!raw) return { kind: "ignore" };
  if (raw.startsWith("#")) return { kind: "ignore" };
  if (/^[a-z][a-z0-9+.-]*:/iu.test(raw) || raw.startsWith("//")) return { kind: "external", href: raw };
  const clean = decodePath(raw.split("#")[0]!.split("?")[0]!);
  if (!clean) return { kind: "ignore" };
  const baseDir = fromPath.includes("/") ? fromPath.slice(0, fromPath.lastIndexOf("/")) : "";
  const relative = clean.startsWith("/") ? clean.replace(/^\/+/u, "") : (baseDir ? `${baseDir}/${clean}` : clean);
  const normalized = normalizeMemoryPath(relative);
  if (!normalized) return { kind: "missing", target: raw };
  const known = new Set(docs.map(doc => doc.path));
  const candidates = [normalized];
  if (!normalized.endsWith(".md")) candidates.push(`${normalized}.md`);
  if (normalized.endsWith("/")) candidates.push(`${normalized}MEMORY.md`);
  candidates.push(`${normalized}/MEMORY.md`);
  for (const candidate of candidates) {
    if (known.has(candidate)) return { kind: "doc", path: candidate };
  }
  return { kind: "missing", target: normalized };
}

export type FileTreeNode =
  | { kind: "dir"; name: string; path: string; children: FileTreeNode[] }
  | { kind: "file"; name: string; path: string; doc: DocLike };

function compareTreeNodes(a: FileTreeNode, b: FileTreeNode) {
  if (a.kind !== b.kind) return a.kind === "dir" ? -1 : 1;
  if (a.kind === "file" && b.kind === "file") {
    const aIndex = isIndexPathName(a.name);
    const bIndex = isIndexPathName(b.name);
    if (aIndex !== bIndex) return aIndex ? -1 : 1;
  }
  return a.name.localeCompare(b.name, undefined, { sensitivity: "base" });
}

/** Builds the nested directory tree for External memory files. */
export function buildFileTree(docs: readonly DocLike[]): FileTreeNode[] {
  const roots: FileTreeNode[] = [];
  type DirNode = Extract<FileTreeNode, { kind: "dir" }>;
  const dirs = new Map<string, DirNode>();
  for (const doc of docs) {
    if (doc.core) continue;
    const segments = doc.path.split("/").filter(Boolean);
    if (segments.length === 0) continue;
    let parentList = roots;
    let dirPath = "";
    for (let index = 0; index < segments.length - 1; index++) {
      const name = segments[index]!;
      dirPath = dirPath ? `${dirPath}/${name}` : name;
      let node = dirs.get(dirPath);
      if (!node) {
        node = { kind: "dir", name, path: dirPath, children: [] };
        dirs.set(dirPath, node);
        parentList.push(node);
      }
      parentList = node.children;
    }
    const name = segments.at(-1)!;
    parentList.push({ kind: "file", name, path: doc.path, doc });
  }
  const sortNodes = (nodes: FileTreeNode[]) => {
    nodes.sort(compareTreeNodes);
    for (const node of nodes) if (node.kind === "dir") sortNodes(node.children);
  };
  sortNodes(roots);
  return roots;
}

export function filterFileTree(nodes: readonly FileTreeNode[], pathSet: ReadonlySet<string>): FileTreeNode[] {
  const out: FileTreeNode[] = [];
  for (const node of nodes) {
    if (node.kind === "file") {
      if (pathSet.has(node.path)) out.push(node);
      continue;
    }
    const children = filterFileTree(node.children, pathSet);
    if (children.length > 0) out.push({ ...node, children });
  }
  return out;
}

export type DiffLine = {
  type: "same" | "add" | "remove";
  text: string;
  oldLine: number | null;
  newLine: number | null;
  index: number;
};

export type DiffRow =
  | { kind: "line"; key: string; line: DiffLine }
  | { kind: "fold"; key: string; start: number; count: number; lines: DiffLine[] }
  | { kind: "truncated"; key: string; count: number };

export type DiffModel = {
  rows: DiffRow[];
  additions: number;
  deletions: number;
  unchanged: number;
  totalLines: number;
  truncated: number;
};

export type DiffOptions = {
  context?: number;
  expanded?: ReadonlySet<number>;
  maxLines?: number;
};

const DIFF_CELL_LIMIT = 1_500_000;

function splitLines(text: string | null | undefined): string[] {
  if (text === null || text === undefined || text === "") return [];
  const normalized = text.replace(/\r\n?/gu, "\n");
  const lines = normalized.split("\n");
  if (normalized.endsWith("\n")) lines.pop();
  return lines;
}

/** Produces line-numbered diff lines. Large changed regions fall back to a removed block followed by an added block. */
export function diffLines(before: string | null | undefined, after: string | null | undefined): DiffLine[] {
  const left = splitLines(before);
  const right = splitLines(after);
  const out: DiffLine[] = [];
  let oldLine = 1;
  let newLine = 1;
  const push = (type: DiffLine["type"], text: string) => {
    out.push({
      type, text, index: out.length,
      oldLine: type === "add" ? null : oldLine,
      newLine: type === "remove" ? null : newLine,
    });
    if (type !== "add") oldLine++;
    if (type !== "remove") newLine++;
  };
  if (before === null || before === undefined) {
    for (const text of right) push("add", text);
    return out;
  }
  if (after === null || after === undefined) {
    for (const text of left) push("remove", text);
    return out;
  }

  let prefix = 0;
  while (prefix < left.length && prefix < right.length && left[prefix] === right[prefix]) {
    push("same", left[prefix]!);
    prefix++;
  }
  let suffix = 0;
  while (
    suffix < left.length - prefix && suffix < right.length - prefix
    && left[left.length - 1 - suffix] === right[right.length - 1 - suffix]
  ) suffix++;

  const leftMid = left.slice(prefix, left.length - suffix);
  const rightMid = right.slice(prefix, right.length - suffix);
  if (leftMid.length * rightMid.length > DIFF_CELL_LIMIT) {
    for (const text of leftMid) push("remove", text);
    for (const text of rightMid) push("add", text);
  } else {
    const n = leftMid.length;
    const m = rightMid.length;
    if (n > 0 || m > 0) {
      const dp: Uint32Array[] = Array.from({ length: n + 1 }, () => new Uint32Array(m + 1));
      for (let i = n - 1; i >= 0; i--) {
        for (let j = m - 1; j >= 0; j--) {
          dp[i]![j] = leftMid[i] === rightMid[j] ? dp[i + 1]![j + 1]! + 1 : Math.max(dp[i + 1]![j]!, dp[i]![j + 1]!);
        }
      }
      let i = 0;
      let j = 0;
      while (i < n && j < m) {
        if (leftMid[i] === rightMid[j]) {
          push("same", leftMid[i]!);
          i++;
          j++;
        } else if (dp[i + 1]![j]! >= dp[i]![j + 1]!) {
          push("remove", leftMid[i]!);
          i++;
        } else {
          push("add", rightMid[j]!);
          j++;
        }
      }
      while (i < n) push("remove", leftMid[i++]!);
      while (j < m) push("add", rightMid[j++]!);
    }
  }
  for (let index = left.length - suffix; index < left.length; index++) push("same", left[index]!);
  return out;
}

/** Builds renderable diff rows with old/new line numbers, folded unchanged runs and a truncation notice. */
export function diffModel(
  before: string | null | undefined,
  after: string | null | undefined,
  options: DiffOptions = {},
): DiffModel {
  const context = Math.max(0, options.context ?? 3);
  const expanded = options.expanded ?? new Set<number>();
  const maxLines = Math.max(1, options.maxLines ?? 2000);
  const all = diffLines(before, after);
  const lines = all.slice(0, maxLines);
  const additions = all.filter(line => line.type === "add").length;
  const deletions = all.filter(line => line.type === "remove").length;
  const unchanged = all.filter(line => line.type === "same").length;
  const rows: DiffRow[] = [];
  let index = 0;
  while (index < lines.length) {
    const line = lines[index]!;
    if (line.type !== "same") {
      rows.push({ kind: "line", key: `line:${line.index}`, line });
      index++;
      continue;
    }
    let end = index;
    while (end < lines.length && lines[end]!.type === "same") end++;
    const run = lines.slice(index, end);
    const atStart = index === 0;
    const atEnd = end >= lines.length;
    let keepBefore = 0;
    let keepAfter = 0;
    if (atStart && !atEnd) keepAfter = Math.min(run.length, context);
    else if (atEnd && !atStart) keepBefore = Math.min(run.length, context);
    else if (!atStart && !atEnd) {
      keepBefore = Math.min(run.length, context);
      keepAfter = Math.min(Math.max(0, run.length - keepBefore), context);
    }
    if (atStart && atEnd) {
      keepAfter = Math.min(run.length, context);
    }
    const hiddenStart = keepBefore;
    const hiddenEnd = run.length - keepAfter;
    const hiddenCount = Math.max(0, hiddenEnd - hiddenStart);
    if (hiddenCount > 0) {
      for (let i = 0; i < keepBefore; i++) {
        const item = run[i]!;
        rows.push({ kind: "line", key: `line:${item.index}`, line: item });
      }
      const hidden = run.slice(hiddenStart, hiddenEnd);
      if (expanded.has(hidden[0]!.index)) {
        for (const item of hidden) rows.push({ kind: "line", key: `line:${item.index}`, line: item });
      } else {
        rows.push({ kind: "fold", key: `fold:${hidden[0]!.index}`, start: hidden[0]!.index, count: hiddenCount, lines: hidden });
      }
      for (let i = hiddenEnd; i < run.length; i++) {
        const item = run[i]!;
        rows.push({ kind: "line", key: `line:${item.index}`, line: item });
      }
    } else {
      for (const item of run) rows.push({ kind: "line", key: `line:${item.index}`, line: item });
    }
    index = end;
  }
  const truncated = Math.max(0, all.length - lines.length);
  if (truncated > 0) rows.push({ kind: "truncated", key: "truncated", count: truncated });
  return { rows, additions, deletions, unchanged, totalLines: all.length, truncated };
}

export const SPLIT_GUTTER = 12;
export const SPLIT_MIN_LEFT = 260;
export const SPLIT_MIN_RIGHT = 260;

export type SplitWidths = {
  widths: readonly [number, number];
  ratio: number;
  gutter: number;
  resizable: boolean;
};

/** Computes left and right pixel widths from a stored ratio while keeping both panels above their minimum. */
export function splitWidths(
  containerWidth: number,
  ratio: number,
  options: { minLeft?: number; minRight?: number; gutter?: number } = {},
): SplitWidths {
  const minLeft = options.minLeft ?? SPLIT_MIN_LEFT;
  const minRight = options.minRight ?? SPLIT_MIN_RIGHT;
  const gutter = options.gutter ?? SPLIT_GUTTER;
  const usable = Math.max(0, containerWidth - gutter);
  if (usable <= 0) return { widths: [0, 0], ratio, gutter, resizable: false };
  if (usable < minLeft + minRight) {
    const left = Math.round(usable / 2);
    return { widths: [left, usable - left], ratio: 0.5, gutter, resizable: false };
  }
  const clampedRatio = Math.max(minLeft / usable, Math.min(1 - minRight / usable, ratio));
  const left = Math.max(minLeft, Math.min(usable - minRight, Math.round(clampedRatio * usable)));
  return { widths: [left, usable - left], ratio: clampedRatio, gutter, resizable: true };
}

export function splitRatioForLeft(containerWidth: number, left: number, gutter = SPLIT_GUTTER) {
  const usable = Math.max(1, containerWidth - gutter);
  return Math.max(0, Math.min(1, left / usable));
}
