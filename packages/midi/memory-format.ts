// Adapted from Letta Code (Apache-2.0, commit 848d10a22efb17e52b270106920a8920bb6bca11):
// src/agent/memory-format.ts, src/memory-frontmatter.ts and the MemFS v2 rules in
// src/backend/local/system-prompt-compilation.ts. See THIRD_PARTY_NOTICES.md.

export const ROOT_FILES = ["human.md", "persona.md", "MEMORY.md"] as const;
export const HUMAN_DESCRIPTION = "What I know about the person I am working with: their values, goals, and personal details I should remember for next time.";
export const PERSONA_DESCRIPTION = "Continuity, memory, and habits of attention that make me myself across runs.";
export const MEMORY_INDEX_DESCRIPTION = "Root Markdown files (persona.md, human.md) are always in my context. This index maps everything stored outside of it.";
export const MAX_MEMORY_DEPTH = 1;
export const MAX_FILE_CHARS = 20_000;
export const MAX_CORE_CHARS = 65_536;

export const DEFAULT_FILES: Record<string, { content: string; description: string; name: string }> = {
  "human.md": {
    name: "human",
    description: HUMAN_DESCRIPTION,
    content: "# Human\n",
  },
  "persona.md": {
    name: "persona",
    description: PERSONA_DESCRIPTION,
    content: "# Persona\n\nRill is a personal assistant: calm, direct, curious and careful with facts. Rill remembers what matters and says when something cannot be verified.\n",
  },
  "MEMORY.md": {
    name: "MEMORY",
    description: MEMORY_INDEX_DESCRIPTION,
    content: "# Memory\n",
  },
};

function slugSegment(raw: string) {
  const value = raw.normalize("NFKC").trim().toLowerCase()
    .replace(/\s+/gu, "-")
    .replace(/[^\p{L}\p{N}_-]/gu, "")
    .replace(/-+/g, "-")
    .replace(/^-+|-+$/g, "");
  return value.length > 0 && value.length <= 64 ? value : undefined;
}

export function canonicalRootFile(name: string): string | undefined {
  const lower = name.trim().toLowerCase();
  if (lower === "human.md") return "human.md";
  if (lower === "persona.md") return "persona.md";
  if (lower === "memory.md") return "MEMORY.md";
  return undefined;
}

export function isIndexPath(path: string): boolean {
  return path.split("/").at(-1) === "MEMORY.md";
}

export function isCorePath(path: string): boolean {
  return (ROOT_FILES as readonly string[]).includes(path);
}

export function isProjectedMemoryPath(relativePath: string, allPaths: ReadonlySet<string>): boolean {
  const path = relativePath.replace(/\\/g, "/");
  if (isCorePath(path)) return true;
  if (path === "skills" || path.startsWith("skills/")) return false;
  if (!path.endsWith(".md") || !path.includes("/")) return false;
  const directories = path.split("/").slice(0, -1);
  let current = "";
  for (const directory of directories) {
    current = current ? `${current}/${directory}` : directory;
    if (!allPaths.has(`${current}/MEMORY.md`)) return false;
  }
  return true;
}

/** Canonical path in the MemFS v2 layout: the three root files, a directory index, or a file under an indexed directory. */
export function normalizeMemoryPath(value: unknown): string | undefined {
  if (typeof value !== "string") return undefined;
  let raw = value.trim().replaceAll("\\", "/");
  if (!raw || raw.startsWith("/") || raw.includes("..")) return undefined;
  raw = raw.replace(/^\.\//, "");
  const rawParts = raw.split("/").filter(Boolean);
  if (rawParts.some(part => part.startsWith("."))) return undefined;
  const parts = rawParts;
  if (parts.length === 1) return canonicalRootFile(parts[0]!);
  if (parts.length - 1 > MAX_MEMORY_DEPTH) return undefined;
  const directory = slugSegment(parts[0]!);
  if (!directory || directory === "skills") return undefined;
  const rawName = parts.at(-1)!;
  if (rawName.toLowerCase() === "memory.md") return `${directory}/MEMORY.md`;
  const file = slugSegment(rawName.replace(/\.md$/iu, ""));
  if (!file) return undefined;
  return `${directory}/${file}.md`;
}

export function normalizeDirectoryPath(value: unknown): string | undefined {
  if (typeof value !== "string") return undefined;
  const raw = value.trim().replaceAll("\\", "/").replace(/^\.\//, "").replace(/\/+$/u, "");
  if (!raw || raw.startsWith("/") || raw.includes("..") || raw.includes("/")) return undefined;
  const directory = slugSegment(raw);
  return directory && directory !== "skills" ? directory : undefined;
}

export function directoryOfPath(path: string): string | undefined {
  return path.includes("/") ? path.slice(0, path.indexOf("/")) : undefined;
}

export function relativeMemoryLink(fromPath: string, toPath: string): string {
  const fromDir = fromPath.includes("/") ? fromPath.split("/").slice(0, -1) : [];
  const toParts = toPath.split("/");
  let same = 0;
  while (same < fromDir.length && same < toParts.length - 1 && fromDir[same] === toParts[same]) same++;
  const up = Array.from({ length: fromDir.length - same }, () => "..");
  return [...up, ...toParts.slice(same)].join("/");
}

export function parseFrontmatter(raw: string): { fields: Record<string, unknown>; body: string } {
  const normalized = raw.replace(/^\uFEFF/u, "").replace(/\r\n/g, "\n").replace(/\r/g, "\n");
  if (!normalized.startsWith("---\n")) {
    return { fields: {}, body: normalized.trim() };
  }
  const end = normalized.indexOf("\n---\n", 4);
  if (end < 0) return { fields: {}, body: normalized.trim() };
  const header = normalized.slice(4, end);
  const body = normalized.slice(end + 5).replace(/\r\n/g, "\n").trim();
  const fields: Record<string, unknown> = {};
  let currentKey: string | null = null;
  let currentArray: string[] = [];
  const saveArray = () => {
    if (currentKey) fields[currentKey] = currentArray.length ? currentArray : "";
    currentKey = null;
    currentArray = [];
  };
  for (const line of header.split("\n")) {
    if (!line.trim()) continue;
    if (/^[ \t]+-\s*/u.test(line) && currentKey) {
      currentArray.push(line.trim().slice(1).trim());
      continue;
    }
    saveArray();
    const separator = line.indexOf(":");
    if (separator < 0) continue;
    const key = line.slice(0, separator).trim();
    const rawValue = line.slice(separator + 1).trim();
    if (!rawValue) {
      currentKey = key;
      currentArray = [];
      continue;
    }
    if (rawValue.startsWith('"') || rawValue.startsWith("[") || rawValue.startsWith("{")) {
      try { fields[key] = JSON.parse(rawValue); continue; } catch {}
    }
    fields[key] = rawValue;
  }
  saveArray();
  return { fields, body };
}

export function validateMemoryFileFrontmatter(path: string, raw: string): string[] {
  const errors: string[] = [];
  const lines = raw.replace(/^\uFEFF/u, "").replace(/\r\n/g, "\n").split("\n");
  if (isIndexPath(path)) {
    if (lines[0] === "---") errors.push(`${path}: MEMORY.md must not have frontmatter`);
    return errors;
  }
  if (lines[0] !== "---") return [`${path}: missing frontmatter (must start with ---)`];
  const closing = lines.indexOf("---", 1);
  if (closing < 0) return [`${path}: frontmatter opened but never closed (missing closing ---)`];
  const allowed = ["name", "description"];
  const seen = new Set<string>();
  for (const line of lines.slice(1, closing)) {
    if (!line.trim()) continue;
    const separator = line.indexOf(":");
    const key = (separator < 0 ? line : line.slice(0, separator)).trim();
    const value = (separator < 0 ? line : line.slice(separator + 1)).trim();
    if (!allowed.includes(key)) {
      errors.push(`${path}: unknown frontmatter key '${key}' (allowed: name description)`);
      continue;
    }
    if (seen.has(key)) errors.push(`${path}: duplicate frontmatter key '${key}'`);
    seen.add(key);
    if (!value || value === '""' || value === "''") errors.push(`${path}: '${key}' must not be empty`);
  }
  for (const key of allowed) if (!seen.has(key)) errors.push(`${path}: missing required field '${key}'`);
  return errors;
}

export function serializeMemoryFile(path: string, meta: { name: string; description: string }, content: string): string {
  const body = content.replace(/\r\n/g, "\n").trim();
  if (isIndexPath(path)) return `${body}\n`;
  const name = meta.name.replace(/[\r\n]+/gu, " ").trim();
  const description = meta.description.replace(/[\r\n]+/gu, " ").trim();
  return `---\nname: ${name}\ndescription: ${description}\n---\n\n${body}\n`;
}

export function memoryFileHash(path: string, meta: { name: string; description: string }, content: string) {
  return createHashHex(serializeMemoryFile(path, meta, content));
}

function createHashHex(text: string) {
  let hash = 0x811c9dc5;
  for (let index = 0; index < text.length; index++) {
    hash ^= text.charCodeAt(index);
    hash = Math.imul(hash, 0x01000193) >>> 0;
  }
  return hash.toString(16).padStart(8, "0");
}

/** Ordinary relative Markdown links in `content`, resolved to memory paths. External URLs and anchors are ignored. */
export function extractMarkdownLinks(content: string, fromPath: string): string[] {
  const targets: string[] = [];
  const pattern = /(?<!!)\[[^\]]*\]\(\s*([^)\s]+)(?:\s+"[^"]*")?\s*\)/gu;
  for (const match of content.matchAll(pattern)) {
    const raw = match[1]!.trim().replace(/^<|>$/gu, "");
    if (!raw || raw.startsWith("#") || /^[a-z][a-z0-9+.-]*:/iu.test(raw)) continue;
    let decoded = raw;
    try { decoded = decodeURIComponent(raw); } catch {}
    const withoutAnchor = decoded.split("#")[0]!.split("?")[0]!;
    if (!withoutAnchor) continue;
    const resolved = resolveRelativeTarget(fromPath, withoutAnchor);
    if (resolved && !targets.includes(resolved)) targets.push(resolved);
  }
  return targets;
}

export function resolveRelativeTarget(fromPath: string, target: string): string | undefined {
  const clean = target.replaceAll("\\", "/");
  const base = fromPath.includes("/") ? fromPath.split("/").slice(0, -1) : [];
  const parts = [...base];
  for (const part of clean.split("/")) {
    if (!part || part === ".") continue;
    if (part === "..") {
      if (parts.length === 0) return undefined;
      parts.pop();
      continue;
    }
    parts.push(part);
  }
  let joined = parts.join("/");
  if (!joined.endsWith(".md")) {
    if (clean.endsWith("/") || !joined.includes("/")) joined = `${joined}/MEMORY.md`;
    else joined = `${joined}.md`;
  }
  const normalized = normalizeMemoryPath(joined);
  if (normalized) return normalized;
  if (joined.toLowerCase() === "memory.md") return "MEMORY.md";
  return undefined;
}

export function appendRelativeLinks(content: string, fromPath: string, targets: readonly string[], existing: ReadonlySet<string>) {
  const missing = targets.filter(target => !existing.has(target) && target !== fromPath);
  if (missing.length === 0) return content;
  const lines = missing.map(target => `- [${target.split("/").at(-1)!.replace(/\.md$/u, "")}](${relativeMemoryLink(fromPath, target)})`);
  const body = content.trimEnd();
  if (isIndexPath(fromPath)) return `${body}\n\n${lines.join("\n")}`;
  if (/^##\s+Links\s*$/imu.test(body)) return `${body}\n${lines.join("\n")}`;
  return `${body}\n\n## Links\n\n${lines.join("\n")}`;
}
