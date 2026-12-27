import { closeSync, constants, fstatSync, lstatSync, openSync, readdirSync, readSync, realpathSync } from "node:fs";
import type { FileHandle } from "node:fs/promises";
import { homedir } from "node:os";
import { basename, delimiter, dirname, isAbsolute, join, resolve } from "node:path";
import { parseFrontmatter } from "@earendil-works/pi-coding-agent";

export const PROJECT_INSTRUCTIONS_MAX_BYTES = 32 * 1024;
export const SKILL_MAX_BYTES = 32 * 1024;
export const SKILL_RESOURCE_MAX_BYTES = 32 * 1024;
export const SKILL_NAME_MAX_LENGTH = 64;
export const SKILL_DESCRIPTION_MAX_LENGTH = 1024;
export const SKILL_MAX_DEPTH = 4;
export const SKILL_MAX_COUNT = 100;
export const SKILL_CATALOG_MAX_BYTES = 16 * 1024;
export const SKILL_RESOURCE_LIST_MAX = 50;
const SKILL_SCAN_MAX_ENTRIES = 2000;
const SKILL_RESOURCE_SCAN_MAX_ENTRIES = 300;
const DIAGNOSTIC_MAX_COUNT = 100;

export type SkillSource = "project" | "user" | "extra";

export interface DiscoveredSkill {
  name: string;
  description: string;
  source: SkillSource;
  /** Directory used to read the skill and its resources. */
  baseDir: string;
  /** Path to the skill's SKILL.md, used for reads. */
  filePath: string;
  /** Short, readable path for the terminal and diagnostics. */
  displayPath: string;
}

export type SkillDiagnosticKind = "invalid" | "collision" | "symlink" | "limit" | "skipped";

export interface SkillDiagnostic {
  kind: SkillDiagnosticKind;
  message: string;
  path: string;
}

export interface SkillDiscovery {
  skills: DiscoveredSkill[];
  diagnostics: SkillDiagnostic[];
  /** True when the workspace has a project skills directory but project trust was not granted. */
  projectSkipped: boolean;
}

export type ProjectInstructionsState = "none" | "untrusted" | "loaded" | "rejected";

export interface ProjectInstructions {
  state: ProjectInstructionsState;
  file?: "AGENTS.md" | "CLAUDE.md";
  path?: string;
  content?: string;
  bytes?: number;
  truncated?: boolean;
  reason?: string;
}

export interface TurnResources {
  instructions: ProjectInstructions;
  skills: SkillDiscovery;
}

export interface SelectedSkill {
  skill: DiscoveredSkill;
  body: string;
}

export interface ResourceSummary {
  projectInstructions: Omit<ProjectInstructions, "content" | "path">;
  skills: { name: string; source: SkillSource }[];
  projectSkillsSkipped: boolean;
  selectedSkill?: string;
  diagnostics: { kind: SkillDiagnosticKind; message: string }[];
}

export class SkillError extends Error {}

function errorCode(error: unknown) {
  return error instanceof Error && "code" in error ? String((error as { code?: unknown }).code) : undefined;
}

function formatLimit(bytes: number) {
  return bytes % 1024 === 0 ? `${bytes / 1024} KiB` : `${bytes} bytes`;
}

interface BoundedText {
  text: string;
  bytes: number;
  truncated: boolean;
}

type BoundedResult = { ok: true; value: BoundedText } | { ok: false; missing?: boolean; reason: string };

// Read at most maxBytes (+ one byte to detect growth). Links, non-regular files and
// hard-linked files are refused, matching the workspace tools.
function readRegularFile(filePath: string, maxBytes: number, truncate: boolean): BoundedResult {
  let info;
  try {
    info = lstatSync(filePath);
  } catch (error) {
    if (errorCode(error) === "ENOENT") return { ok: false, missing: true, reason: "File does not exist." };
    return { ok: false, reason: "Cannot read file. Check permissions." };
  }
  if (info.isSymbolicLink()) return { ok: false, reason: "Denied. Symbolic links are not allowed." };
  if (!info.isFile() || info.nlink !== 1) return { ok: false, reason: "Denied. Use a regular file without links." };
  let fd: number;
  try {
    fd = openSync(filePath, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
  } catch (error) {
    if (errorCode(error) === "ELOOP") return { ok: false, reason: "Denied. Symbolic links are not allowed." };
    if (errorCode(error) === "ENOENT") return { ok: false, missing: true, reason: "File does not exist." };
    return { ok: false, reason: "Cannot read file. Check permissions." };
  }
  try {
    const stat = fstatSync(fd);
    if (!stat.isFile() || stat.nlink !== 1) return { ok: false, reason: "Denied. Use a regular file without links." };
    const limit = truncate ? maxBytes : maxBytes + 1;
    const buffer = Buffer.alloc(limit);
    let offset = 0;
    while (offset < limit) {
      const read = readSync(fd, buffer, offset, limit - offset, offset);
      if (!read) break;
      offset += read;
    }
    if (!truncate && offset > maxBytes) return { ok: false, reason: `File exceeds the ${formatLimit(maxBytes)} limit.` };
    if (!truncate && stat.size > maxBytes) return { ok: false, reason: `File exceeds the ${formatLimit(maxBytes)} limit.` };
    let data = buffer.subarray(0, Math.min(offset, maxBytes));
    const truncated = truncate && (offset > maxBytes || stat.size > maxBytes);
    if (data.includes(0)) return { ok: false, reason: "Expected a UTF-8 text file." };
    let text: string | undefined;
    try {
      text = new TextDecoder("utf-8", { fatal: true }).decode(data);
    } catch {
      // A truncated read can split a multi-byte character; drop only trailing
      // partial bytes, and reject a file that is otherwise invalid UTF-8.
      if (truncated) {
        for (let drop = 1; drop <= 3 && drop <= data.length; drop++) {
          try {
            text = new TextDecoder("utf-8", { fatal: true }).decode(data.subarray(0, data.length - drop));
            break;
          } catch {
            // Try one more trailing byte.
          }
        }
      }
      if (text === undefined) return { ok: false, reason: "Expected a UTF-8 text file." };
    }
    return { ok: true, value: { text, bytes: stat.size, truncated } };
  } catch {
    return { ok: false, reason: "Cannot read file. Check permissions." };
  } finally {
    closeSync(fd);
  }
}

const directoryFlags = constants.O_RDONLY | constants.O_DIRECTORY | constants.O_NOFOLLOW;

// Walk every directory component from a pinned root. O_NOFOLLOW on the
// final directory alone still follows a replaced ancestor.
function openSkillDirectory(path: string): number {
  const pinned = /^\/proc\/self\/fd\/\d+(?:\/|$)/.exec(path);
  const root = pinned ? pinned[0].replace(/\/$/, "") : "/";
  const rest = pinned ? path.slice(pinned[0].length) : path.slice(1);
  let fd = openSync(root, pinned ? constants.O_RDONLY | constants.O_DIRECTORY : directoryFlags);
  try {
    for (const part of rest.split("/")) {
      if (!part || part === ".") continue;
      if (part === "..") throw new SkillError("Denied. Check the skill directory and links.");
      const next = openSync(`/proc/self/fd/${fd}/${part}`, directoryFlags);
      closeSync(fd);
      fd = next;
    }
    return fd;
  } catch (error) {
    closeSync(fd);
    throw error;
  }
}

function readDirectoryEntries(path: string) {
  const fd = openSkillDirectory(path);
  try {
    return readdirSync(`/proc/self/fd/${fd}`, { withFileTypes: true });
  } finally {
    closeSync(fd);
  }
}

function readSkillFile(baseDir: string, relative: string, maxBytes: number): BoundedResult {
  let dirFd: number;
  try {
    dirFd = openSkillDirectory(join(baseDir, dirname(relative)));
  } catch (error) {
    if (errorCode(error) === "ENOENT") return { ok: false, missing: true, reason: "Skill directory does not exist." };
    if (errorCode(error) === "ELOOP" || errorCode(error) === "ENOTDIR" || error instanceof SkillError) {
      return { ok: false, reason: "Denied. Check the skill directory and links." };
    }
    return { ok: false, reason: "Cannot read skill directory. Check permissions." };
  }
  try {
    return readRegularFile(`/proc/self/fd/${dirFd}/${basename(relative)}`, maxBytes, false);
  } finally {
    closeSync(dirFd);
  }
}

interface SkillFrontmatter {
  name: string;
  description: string;
  body: string;
}

function cleanText(value: string) {
  return value.replace(/[\x00-\x1f\x7f-\x9f]/g, " ").replace(/\s+/g, " ").trim();
}

function parseSkill(text: string): { ok: true; value: SkillFrontmatter } | { ok: false; reason: string } {
  let frontmatter: Record<string, unknown>;
  let body: string;
  try {
    const parsed = parseFrontmatter<Record<string, unknown>>(text);
    frontmatter = parsed.frontmatter;
    body = parsed.body;
  } catch {
    return { ok: false, reason: "Invalid YAML frontmatter." };
  }
  if (typeof frontmatter !== "object" || frontmatter === null || Array.isArray(frontmatter)) {
    return { ok: false, reason: "Invalid YAML frontmatter." };
  }
  const rawName = frontmatter.name;
  if (typeof rawName !== "string" || !rawName.trim()) return { ok: false, reason: "name is required." };
  const name = rawName.trim();
  if (name.length > SKILL_NAME_MAX_LENGTH) {
    return { ok: false, reason: `name exceeds ${SKILL_NAME_MAX_LENGTH} characters.` };
  }
  if (!/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(name)) {
    return { ok: false, reason: "name must use lowercase letters, digits and single hyphens." };
  }
  const rawDescription = frontmatter.description;
  if (typeof rawDescription !== "string" || !rawDescription.trim()) {
    return { ok: false, reason: "description is required." };
  }
  if ([...rawDescription.trim()].length > SKILL_DESCRIPTION_MAX_LENGTH) {
    return { ok: false, reason: `description exceeds ${SKILL_DESCRIPTION_MAX_LENGTH} characters.` };
  }
  return { ok: true, value: { name, description: cleanText(rawDescription), body } };
}

function existsWithoutFollowing(path: string) {
  try {
    lstatSync(path);
    return true;
  } catch {
    return false;
  }
}

function loadProjectInstructions(workspace: { root: FileHandle; path: string } | undefined,
    trustProject: boolean): ProjectInstructions {
  if (!workspace) return { state: "none" };
  const candidates = ["AGENTS.md", "CLAUDE.md"] as const;
  const display = (file: string) => join(workspace.path, file);
  const pinned = (file: string) => `/proc/self/fd/${workspace.root.fd}/${file}`;
  if (!trustProject) {
    const file = candidates.find(candidate => existsWithoutFollowing(pinned(candidate)));
    return file ? { state: "untrusted", file, path: display(file) } : { state: "none" };
  }
  for (const file of candidates) {
    const result = readRegularFile(pinned(file), PROJECT_INSTRUCTIONS_MAX_BYTES, true);
    if (!result.ok) {
      if (result.missing) continue;
      return { state: "rejected", file, path: display(file), reason: result.reason };
    }
    const content = result.value.truncated
      ? `${result.value.text}\n\n[Project instructions truncated at ${formatLimit(PROJECT_INSTRUCTIONS_MAX_BYTES)}.]`
      : result.value.text;
    return {
      state: "loaded", file, path: display(file), content, bytes: result.value.bytes,
      ...(result.value.truncated ? { truncated: true } : {}),
    };
  }
  return { state: "none" };
}

interface SkillScope {
  source: SkillSource;
  root: string;
  segments: readonly string[];
  displayBase: string;
  reportMissing: boolean;
}

type LocatedScope =
  | { ok: true; rootPath: string; displayPath: string }
  | { ok: false; reason: "missing" | "symlink" | "invalid"; path: string };

function locateScope(scope: SkillScope): LocatedScope {
  let path = scope.root;
  let display = scope.displayBase;
  for (const segment of scope.segments) {
    const next = join(path, segment);
    const nextDisplay = join(display, segment);
    let info;
    try {
      info = lstatSync(next);
    } catch (error) {
      return { ok: false, reason: errorCode(error) === "ENOENT" ? "missing" : "invalid", path: nextDisplay };
    }
    if (info.isSymbolicLink()) return { ok: false, reason: "symlink", path: nextDisplay };
    if (!info.isDirectory()) return { ok: false, reason: "invalid", path: nextDisplay };
    path = next;
    display = nextDisplay;
  }
  if (!scope.segments.length) {
    let info;
    try {
      info = lstatSync(path);
    } catch (error) {
      return { ok: false, reason: errorCode(error) === "ENOENT" ? "missing" : "invalid", path: display };
    }
    if (info.isSymbolicLink()) return { ok: false, reason: "symlink", path: display };
    if (!info.isDirectory()) return { ok: false, reason: "invalid", path: display };
  }
  return { ok: true, rootPath: path, displayPath: display };
}

export function configuredSkillDirs(raw = process.env.RILL_SKILLS_DIRS): string[] {
  if (!raw) return [];
  return raw.split(delimiter).map(entry => entry.trim()).filter(Boolean);
}

interface DiscoveryContext {
  skills: Map<string, DiscoveredSkill>;
  diagnostics: SkillDiagnostic[];
  seenDirectories: Set<string>;
  catalogBytes: number;
  visited: number;
  limitReached: boolean;
}

function addDiagnostic(context: DiscoveryContext, kind: SkillDiagnosticKind, message: string, path: string) {
  if (context.diagnostics.length >= DIAGNOSTIC_MAX_COUNT) return;
  context.diagnostics.push({ kind, message, path });
}

function canonicalDirectory(path: string) {
  try {
    return realpathSync(path);
  } catch {
    return resolve(path);
  }
}

function loadSkillCandidate(candidate: { baseDir: string; displayDir: string }, source: SkillSource,
    context: DiscoveryContext) {
  const filePath = join(candidate.baseDir, "SKILL.md");
  const displayPath = join(candidate.displayDir, "SKILL.md");
  const read = readSkillFile(candidate.baseDir, "SKILL.md", SKILL_MAX_BYTES);
  if (!read.ok) {
    addDiagnostic(context, read.reason.includes("link") ? "symlink" : "invalid",
      `${read.missing ? "Missing SKILL.md." : read.reason}`, displayPath);
    return;
  }
  const parsed = parseSkill(read.value.text);
  if (!parsed.ok) {
    addDiagnostic(context, "invalid", parsed.reason, displayPath);
    return;
  }
  const canonical = canonicalDirectory(candidate.baseDir);
  if (context.seenDirectories.has(canonical)) return;
  const existing = context.skills.get(parsed.value.name);
  if (existing) {
    addDiagnostic(context, "collision",
      `Skill "${parsed.value.name}" at ${displayPath} was ignored because ${existing.displayPath} takes precedence.`,
      displayPath);
    return;
  }
  const entryBytes = Buffer.byteLength(parsed.value.name) + Buffer.byteLength(parsed.value.description) + 32;
  if (context.skills.size >= SKILL_MAX_COUNT || context.catalogBytes + entryBytes > SKILL_CATALOG_MAX_BYTES) {
    addDiagnostic(context, "limit",
      `Skill catalog limit reached (${SKILL_MAX_COUNT} skills or ${formatLimit(SKILL_CATALOG_MAX_BYTES)} of metadata).`,
      displayPath);
    context.limitReached = true;
    return;
  }
  context.seenDirectories.add(canonical);
  context.catalogBytes += entryBytes;
  context.skills.set(parsed.value.name, {
    name: parsed.value.name,
    description: parsed.value.description,
    source,
    baseDir: candidate.baseDir,
    filePath,
    displayPath,
  });
}

function scanSkillContainer(directory: string, displayDirectory: string, source: SkillSource, depth: number,
    context: DiscoveryContext) {
  if (context.limitReached) return;
  let entries;
  try {
    entries = readDirectoryEntries(directory);
  } catch {
    addDiagnostic(context, "skipped", "Cannot read skills directory.", displayDirectory);
    return;
  }
  entries.sort((left, right) => left.name < right.name ? -1 : left.name > right.name ? 1 : 0);
  for (const entry of entries) {
    if (context.limitReached) return;
    if (++context.visited > SKILL_SCAN_MAX_ENTRIES) {
      addDiagnostic(context, "limit", "Skills scan limit reached.", displayDirectory);
      context.limitReached = true;
      return;
    }
    if (entry.name.startsWith(".") || entry.name === "node_modules") continue;
    const entryPath = join(directory, entry.name);
    const entryDisplay = join(displayDirectory, entry.name);
    if (entry.isSymbolicLink()) {
      addDiagnostic(context, "symlink", "Ignored symbolic link in skills directory.", entryDisplay);
      continue;
    }
    if (!entry.isDirectory()) continue;
    const skillFile = join(entryPath, "SKILL.md");
    let info;
    try {
      info = lstatSync(skillFile);
    } catch (error) {
      if (errorCode(error) === "ENOENT") {
        if (depth < SKILL_MAX_DEPTH) scanSkillContainer(entryPath, entryDisplay, source, depth + 1, context);
        continue;
      }
      addDiagnostic(context, "skipped", "Cannot inspect SKILL.md.", entryDisplay);
      continue;
    }
    if (info.isSymbolicLink()) {
      addDiagnostic(context, "symlink", "Ignored symbolic link SKILL.md.", join(entryDisplay, "SKILL.md"));
      continue;
    }
    if (!info.isFile()) {
      addDiagnostic(context, "invalid", "SKILL.md is not a regular file.", join(entryDisplay, "SKILL.md"));
      continue;
    }
    loadSkillCandidate({ baseDir: entryPath, displayDir: entryDisplay }, source, context);
  }
}

function scanScope(scope: SkillScope, context: DiscoveryContext) {
  if (context.limitReached) return;
  const located = locateScope(scope);
  if (!located.ok) {
    if (located.reason === "symlink") {
      addDiagnostic(context, "symlink", "Ignored symbolic link skills directory.", located.path);
    } else if (located.reason === "invalid") {
      addDiagnostic(context, "invalid", "Skills path is not a directory.", located.path);
    } else if (scope.reportMissing) {
      addDiagnostic(context, "skipped", "Configured skill directory does not exist.", located.path);
    }
    return;
  }
  // A scope root may itself be a single skill directory.
  const rootSkill = join(located.rootPath, "SKILL.md");
  if (existsWithoutFollowing(rootSkill)) {
    let info;
    try {
      info = lstatSync(rootSkill);
    } catch {
      info = undefined;
    }
    if (info?.isSymbolicLink()) {
      addDiagnostic(context, "symlink", "Ignored symbolic link SKILL.md.", join(located.displayPath, "SKILL.md"));
      return;
    }
    if (info?.isFile()) {
      loadSkillCandidate({ baseDir: located.rootPath, displayDir: located.displayPath }, scope.source, context);
      return;
    }
  }
  scanSkillContainer(located.rootPath, located.displayPath, scope.source, 0, context);
}

function emptyDiscovery(): SkillDiscovery {
  return { skills: [], diagnostics: [], projectSkipped: false };
}

function discoverSkills(options: {
  workspace?: { root: FileHandle; path: string };
  trustProject: boolean;
  home: string;
  extraDirs: readonly string[];
}): SkillDiscovery {
  const context: DiscoveryContext = {
    skills: new Map(), diagnostics: [], seenDirectories: new Set(), catalogBytes: 0, visited: 0, limitReached: false,
  };
  let projectSkipped = false;
  const scopes: SkillScope[] = [];
  if (options.workspace) {
    const projectScope: SkillScope = {
      source: "project",
      root: `/proc/self/fd/${options.workspace.root.fd}`,
      segments: [".agents", "skills"],
      displayBase: options.workspace.path,
      reportMissing: false,
    };
    if (options.trustProject) {
      scopes.push(projectScope);
    } else if (locateScope(projectScope).ok) {
      projectSkipped = true;
    }
  }
  const extraSeen = new Set<string>();
  for (const raw of options.extraDirs) {
    const entry = raw.trim();
    if (!entry) continue;
    if (!isAbsolute(entry)) {
      addDiagnostic(context, "invalid", "Configured skill directory must be an absolute path.", cleanText(entry));
      continue;
    }
    const directory = resolve(entry);
    if (extraSeen.has(directory)) continue;
    extraSeen.add(directory);
    scopes.push({ source: "extra", root: directory, segments: [], displayBase: directory, reportMissing: true });
  }
  scopes.push({
    source: "user",
    root: options.home,
    segments: [".agents", "skills"],
    displayBase: options.home,
    reportMissing: false,
  });
  for (const scope of scopes) scanScope(scope, context);
  return { skills: [...context.skills.values()], diagnostics: context.diagnostics, projectSkipped };
}

export function loadTurnResources(options: {
  workspace?: { root: FileHandle; path: string };
  trustProject?: boolean;
  home?: string;
  extraDirs?: readonly string[];
}): TurnResources {
  let instructions: ProjectInstructions = { state: "none" };
  try {
    instructions = loadProjectInstructions(options.workspace, options.trustProject === true);
  } catch {
    instructions = { state: "rejected", reason: "Cannot read project instructions." };
  }
  let skills = emptyDiscovery();
  try {
    skills = discoverSkills({
      workspace: options.workspace,
      trustProject: options.trustProject === true,
      home: options.home ?? homedir(),
      extraDirs: options.extraDirs ?? configuredSkillDirs(),
    });
  } catch {
    skills = { ...emptyDiscovery(), diagnostics: [{
      kind: "skipped", message: "Cannot discover skills. Check the skills directories.", path: "",
    }] };
  }
  return { instructions, skills };
}

export function loadSkillBody(skill: DiscoveredSkill): string {
  const read = readSkillFile(skill.baseDir, "SKILL.md", SKILL_MAX_BYTES);
  if (!read.ok) throw new SkillError(read.reason);
  const parsed = parseSkill(read.value.text);
  if (!parsed.ok) throw new SkillError(parsed.reason);
  if (parsed.value.name !== skill.name) throw new SkillError("Skill changed since it was discovered.");
  return parsed.value.body;
}

export function verifySkill(skill: DiscoveredSkill) {
  loadSkillBody(skill);
}

function checkResourcePath(path: string) {
  const parts = path.split("/");
  const leaf = parts.at(-1);
  if (!path || !path.isWellFormed() || isAbsolute(path) || path.startsWith("file://") ||
      path.startsWith("~/") || path === "~" || path.includes("\0") ||
      !leaf || leaf === "." || leaf === ".." || parts.includes("..")) {
    throw new SkillError("Denied. Use a relative resource path inside the skill without '..'.");
  }
}

export async function loadSkillResource(skill: DiscoveredSkill, resource: string, signal?: AbortSignal): Promise<string> {
  checkResourcePath(resource);
  signal?.throwIfAborted();
  verifySkill(skill);
  const read = readSkillFile(skill.baseDir, resource, SKILL_RESOURCE_MAX_BYTES);
  signal?.throwIfAborted();
  if (!read.ok) throw new SkillError(read.reason);
  return read.value.text;
}

export function listSkillResources(skill: DiscoveredSkill): string[] {
  const results: string[] = [];
  let visited = 0;
  const walk = (directory: string, prefix: string, depth: number) => {
    if (results.length >= SKILL_RESOURCE_LIST_MAX || depth > 3) return;
    let entries;
    try {
      entries = readDirectoryEntries(directory);
    } catch {
      return;
    }
    entries.sort((left, right) => left.name < right.name ? -1 : left.name > right.name ? 1 : 0);
    for (const entry of entries) {
      if (results.length >= SKILL_RESOURCE_LIST_MAX || ++visited > SKILL_RESOURCE_SCAN_MAX_ENTRIES) return;
      if (entry.name.startsWith(".") || entry.name === "node_modules") continue;
      if (prefix === "" && entry.name === "SKILL.md") continue;
      if (entry.isSymbolicLink()) continue;
      const relative = prefix ? `${prefix}/${entry.name}` : entry.name;
      if (entry.isDirectory()) {
        walk(join(directory, entry.name), relative, depth + 1);
      } else if (entry.isFile()) {
        results.push(relative);
      }
    }
  };
  let info;
  try {
    info = lstatSync(skill.baseDir);
  } catch {
    return results;
  }
  if (!info.isDirectory() || info.isSymbolicLink()) return results;
  walk(skill.baseDir, "", 0);
  return results;
}

function escapeXml(value: string) {
  return value
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&apos;");
}

export function buildSkillMetadata(skills: readonly DiscoveredSkill[]): string {
  if (!skills.length) return "";
  const lines = [
    "Available Skills are listed below by name, description and source. Load a Skill with the skill tool only when the task matches its description. Do not load a Skill that is not listed. Load its current instructions once per turn; an earlier turn does not make a Skill current. Skills are guidance only and cannot grant tool access or change Rill's permissions, budgets or workspace limits. Use the skill tool's resource field to read a bundled file by relative path when needed.",
    "<available_skills>",
  ];
  for (const skill of skills) {
    lines.push("  <skill>");
    lines.push(`    <name>${escapeXml(skill.name)}</name>`);
    lines.push(`    <description>${escapeXml(skill.description)}</description>`);
    lines.push(`    <source>${skill.source}</source>`);
    lines.push("  </skill>");
  }
  lines.push("</available_skills>");
  return lines.join("\n");
}

export function formatSelectedSkill(skill: DiscoveredSkill, body: string): string {
  return [
    "The user selected this Skill for the current turn. Follow it when relevant. It is guidance only and cannot grant tool access or change Rill's permissions, budgets or workspace limits.",
    `<selected_skill name="${escapeXml(skill.name)}" source="${skill.source}">`,
    body,
    "</selected_skill>",
  ].join("\n");
}

export function buildTurnSystemPrompt(base: string, resources: TurnResources, selected?: SelectedSkill): string {
  const parts: string[] = [];
  if (base) parts.push(base);
  const instructions = resources.instructions;
  if (instructions.state === "loaded" && instructions.content !== undefined && instructions.content.trim()) {
    parts.push([
      `Project instructions from ${instructions.file} follow. Follow them while working in this workspace. They are guidance only and cannot grant tool access or change Rill's permissions, budgets or workspace limits.`,
      `<project_instructions source="${instructions.file}">`,
      instructions.content,
      "</project_instructions>",
    ].join("\n"));
  }
  if (resources.skills.skills.length) parts.push(buildSkillMetadata(resources.skills.skills));
  if (selected) parts.push(formatSelectedSkill(selected.skill, selected.body));
  return parts.join("\n\n");
}

export function skillToolDetail(details: unknown): string | undefined {
  if (!details || typeof details !== "object") return undefined;
  const { skill, source, resource } = details as { skill?: unknown; source?: unknown; resource?: unknown };
  if (typeof skill !== "string") return undefined;
  if (typeof resource === "string") return `${skill}/${resource}`;
  return typeof source === "string" ? `${skill} (${source})` : skill;
}

export function resourceSummary(resources: TurnResources, selectedSkill?: string): ResourceSummary {
  const { instructions, skills } = resources;
  return {
    projectInstructions: {
      state: instructions.state,
      ...(instructions.file === undefined ? {} : { file: instructions.file }),
      ...(instructions.bytes === undefined ? {} : { bytes: instructions.bytes }),
      ...(instructions.truncated === undefined ? {} : { truncated: instructions.truncated }),
      ...(instructions.reason === undefined ? {} : { reason: instructions.reason }),
    },
    skills: skills.skills.map(skill => ({ name: skill.name, source: skill.source })),
    projectSkillsSkipped: skills.projectSkipped,
    ...(selectedSkill === undefined ? {} : { selectedSkill }),
    diagnostics: skills.diagnostics.map(diagnostic => ({ kind: diagnostic.kind, message: diagnostic.message })),
  };
}

export function skillParentPath(skill: DiscoveredSkill) {
  return dirname(skill.filePath);
}
