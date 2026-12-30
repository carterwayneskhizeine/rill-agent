import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import {
  accessSync,
  constants,
  existsSync,
  lstatSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  readlinkSync,
  realpathSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { createServer } from "node:net";
import { tmpdir } from "node:os";
import { delimiter, dirname, join, relative, resolve, sep } from "node:path";
import { copyMidiPluginSource, deployMidi } from "./midi-plugin.ts";
import { repositoryRoot } from "./midi-patch.ts";
import {
  pluginInstallSource,
  readNativePluginRecord,
  ROAM_PACKAGE,
  type ManagedPluginRecord,
  type SupportedPlugin,
} from "./midi-managed.ts";
import { buildRoamEnvironment, privateDirectory, profile, writeConfig } from "./midi-profile.ts";

export { ROAM_PACKAGE };

export type ReleaseInfo = {
  version: string;
  integrity: string;
  tarball: string;
  engines?: Record<string, unknown>;
  bin?: unknown;
  exports?: Record<string, unknown>;
  dependencies?: Record<string, unknown>;
};

export type CompatibilityIssue = {
  area: string;
  message: string;
};

export type CompatibilityReport = {
  ok: boolean;
  release: ReleaseInfo;
  checks: { area: string; ok: boolean; detail: string }[];
  issues: CompatibilityIssue[];
};

type ExecResult = { status: number | null; stdout: string; stderr: string; error?: Error };

function toolPath(env: NodeJS.ProcessEnv) {
  const parts = [...(env.PATH ?? "").split(delimiter).filter(Boolean), dirname(process.execPath), "/usr/local/bin", "/usr/bin", "/bin"];
  const seen = new Set<string>();
  return parts.filter((part) => {
    if (seen.has(part)) return false;
    seen.add(part);
    return true;
  });
}

export function findExecutable(name: string, env: NodeJS.ProcessEnv = process.env) {
  for (const directory of toolPath(env)) {
    const path = join(directory, name);
    try {
      if (!lstatSync(path, { throwIfNoEntry: false })?.isFile() && !lstatSync(path, { throwIfNoEntry: false })?.isSymbolicLink()) continue;
      accessSync(path, constants.X_OK);
      return path;
    } catch {
      // Try the next directory.
    }
  }
  throw new Error(`Required command not found: ${name}`);
}

function npmEnvironment(env: NodeJS.ProcessEnv, directory: string): NodeJS.ProcessEnv {
  const home = env.HOME ?? directory;
  return {
    HOME: home,
    PATH: toolPath(env).join(delimiter),
    TMPDIR: join(directory, "tmp"),
    npm_config_cache: join(directory, "npm-cache"),
    npm_config_update_notifier: "false",
    npm_config_fund: "false",
    npm_config_audit: "false",
    NO_COLOR: "1",
  };
}

function runNpm(env: NodeJS.ProcessEnv, directory: string, args: string[], timeout = 300_000): ExecResult {
  mkdirSync(join(directory, "tmp"), { recursive: true, mode: 0o700 });
  mkdirSync(join(directory, "npm-cache"), { recursive: true, mode: 0o700 });
  const npm = findExecutable("npm", env);
  const result = spawnSync(npm, args, {
    env: npmEnvironment(env, directory),
    encoding: "utf8",
    timeout,
    maxBuffer: 16 * 1024 * 1024,
  });
  return { status: result.status, stdout: result.stdout ?? "", stderr: result.stderr ?? "", error: result.error };
}

function parseJsonOutput(result: ExecResult, label: string) {
  if (result.error) throw new Error(`${label} failed: ${result.error.message}`);
  if (result.status !== 0) throw new Error(`${label} failed (exit ${result.status}): ${(result.stderr || result.stdout).trim().slice(0, 2000)}`);
  try {
    return JSON.parse(result.stdout) as unknown;
  } catch {
    throw new Error(`${label} returned invalid JSON`);
  }
}

export function queryOfficialRelease(env: NodeJS.ProcessEnv = process.env, version?: string): ReleaseInfo {
  const cacheDir = env.HOME ? join(env.HOME, ".rill/midi-upgrade") : tmpdir();
  const result = runNpm(env, cacheDir, [
    "view", version ? `${ROAM_PACKAGE}@${version}` : ROAM_PACKAGE,
    "version", "engines", "bin", "exports", "dependencies", "dist.integrity", "dist.tarball", "--json",
  ], 120_000);
  const parsed = parseJsonOutput(result, "npm view") as unknown;
  const record = (Array.isArray(parsed) ? parsed[parsed.length - 1] : parsed) as Record<string, unknown> | undefined;
  if (!record || typeof record !== "object") throw new Error("npm view returned no release metadata");
  const release: ReleaseInfo = {
    version: typeof record.version === "string" ? record.version : "",
    integrity: typeof record["dist.integrity"] === "string" ? record["dist.integrity"] : "",
    tarball: typeof record["dist.tarball"] === "string" ? record["dist.tarball"] : "",
    engines: record.engines && typeof record.engines === "object" ? record.engines as Record<string, unknown> : undefined,
    bin: record.bin,
    exports: record.exports && typeof record.exports === "object" ? record.exports as Record<string, unknown> : undefined,
    dependencies: record.dependencies && typeof record.dependencies === "object" ? record.dependencies as Record<string, unknown> : undefined,
  };
  if (!/^\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?$/.test(release.version)) throw new Error(`Invalid npm release version: ${release.version || "(none)"}`);
  if (!release.integrity) throw new Error(`Release ${release.version} has no dist.integrity`);
  if (!release.tarball) throw new Error(`Release ${release.version} has no dist.tarball`);
  return release;
}

function parseVersion(value: string): { core: number[]; pre: string[] } {
  const match = /^v?(\d+)\.(\d+)\.(\d+)(?:-([0-9A-Za-z.-]+))?$/.exec(value.trim());
  if (!match) throw new Error(`Unsupported version: ${value}`);
  return { core: [Number(match[1]), Number(match[2]), Number(match[3])], pre: match[4] ? match[4].split(".") : [] };
}

export function compareVersions(a: string, b: string) {
  const left = parseVersion(a);
  const right = parseVersion(b);
  for (let i = 0; i < 3; i += 1) {
    if (left.core[i] !== right.core[i]) return left.core[i] < right.core[i] ? -1 : 1;
  }
  if (!left.pre.length && !right.pre.length) return 0;
  if (!left.pre.length) return 1;
  if (!right.pre.length) return -1;
  for (let i = 0; i < Math.max(left.pre.length, right.pre.length); i += 1) {
    const l = left.pre[i];
    const r = right.pre[i];
    if (l === undefined) return -1;
    if (r === undefined) return 1;
    if (l === r) continue;
    const ln = /^\d+$/.test(l);
    const rn = /^\d+$/.test(r);
    if (ln && rn) return Number(l) < Number(r) ? -1 : 1;
    if (ln !== rn) return ln ? -1 : 1;
    return l < r ? -1 : 1;
  }
  return 0;
}

function satisfiesClause(current: string, clause: string) {
  const tokens = clause.trim().split(/\s+/).filter(Boolean);
  if (!tokens.length || tokens[0] === "*") return true;
  return tokens.every((token) => {
    const match = /^(>=|<=|>|<|=|\^|~)?\s*(v?\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?)$/.exec(token);
    if (!match) throw new Error(`Unsupported Node engine range token: ${token}`);
    const operator = match[1] ?? "=";
    const target = match[2];
    const comparison = compareVersions(current, target);
    if (operator === ">=") return comparison >= 0;
    if (operator === ">") return comparison > 0;
    if (operator === "<=") return comparison <= 0;
    if (operator === "<") return comparison < 0;
    if (operator === "=") return comparison === 0;
    const parsed = parseVersion(target);
    if (operator === "~") {
      const upper = `${parsed.core[0]}.${parsed.core[1] + 1}.0`;
      return compareVersions(current, target) >= 0 && compareVersions(current, upper) < 0;
    }
    const upper = parsed.core[0] > 0 ? `${parsed.core[0] + 1}.0.0` : parsed.core[1] > 0 ? `0.${parsed.core[1] + 1}.0` : `0.0.${parsed.core[2] + 1}`;
    return compareVersions(current, target) >= 0 && compareVersions(current, upper) < 0;
  });
}

export function satisfiesNodeRange(current: string, range: string) {
  return range.split("||").some((clause) => satisfiesClause(current, clause));
}

function walkRelative(root: string, skipNodeModules: boolean) {
  const result = new Map<string, { type: "file" | "symlink"; sha256?: string; target?: string }>();
  const visit = (dir: string) => {
    for (const name of readdirSync(dir).sort()) {
      const path = join(dir, name);
      const rel = relative(root, path).split(sep).join("/");
      if (skipNodeModules && rel === "node_modules") continue;
      const info = lstatSync(path);
      if (info.isDirectory()) visit(path);
      else if (info.isSymbolicLink()) result.set(rel, { type: "symlink", target: readlinkSync(path) });
      else if (info.isFile()) result.set(rel, { type: "file", sha256: createHash("sha256").update(readFileSync(path)).digest("hex") });
    }
  };
  visit(root);
  return result;
}

function verifyPackageFiles(installed: string, extracted: string) {
  const left = walkRelative(installed, true);
  const right = walkRelative(extracted, true);
  const issues: string[] = [];
  for (const [path, entry] of right) {
    const found = left.get(path);
    if (!found) issues.push(`installed package is missing ${path}`);
    else if (entry.type !== found.type) issues.push(`installed package path type changed: ${path}`);
    else if (entry.type === "file" && entry.sha256 !== found.sha256) issues.push(`installed package file differs from the tarball: ${path}`);
  }
  for (const path of left.keys()) {
    if (!right.has(path)) issues.push(`installed package has an unexpected file: ${path}`);
  }
  return issues;
}

function verifyDependencies(prefix: string, packageRoot: string, dependencies: Record<string, unknown>) {
  const issues: string[] = [];
  for (const [name, spec] of Object.entries(dependencies)) {
    if (typeof spec !== "string") continue;
    const candidates = [join(packageRoot, "node_modules", ...name.split("/"), "package.json"), join(prefix, "lib/node_modules", ...name.split("/"), "package.json")];
    const found = candidates.find((path) => existsSync(path));
    if (!found) {
      issues.push(`installed package is missing dependency ${name}`);
      continue;
    }
    if (/^\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?$/.test(spec)) {
      try {
        const version = (JSON.parse(readFileSync(found, "utf8")) as { version?: unknown }).version;
        if (version !== spec) issues.push(`dependency ${name} is ${String(version)}, expected ${spec}`);
      } catch {
        issues.push(`dependency ${name} has an invalid package.json`);
      }
    }
  }
  return issues;
}

function verifyTarballIntegrity(buffer: Buffer, integrity: string) {
  const tokens = integrity.trim().split(/\s+/).filter(Boolean);
  let checked = 0;
  for (const token of tokens) {
    const match = /^(sha512|sha384|sha256)-([A-Za-z0-9+/=]+)$/.exec(token);
    if (!match) continue;
    const digest = createHash(match[1]).update(buffer).digest("base64");
    if (digest !== match[2]) return false;
    checked += 1;
  }
  return checked > 0;
}

async function downloadAndExtractTarball(release: ReleaseInfo, stagingDir: string, env: NodeJS.ProcessEnv) {
  let url: URL;
  try {
    url = new URL(release.tarball);
  } catch {
    throw new Error(`Invalid tarball URL for ${release.version}`);
  }
  const loopback = ["127.0.0.1", "localhost", "[::1]", "::1"].includes(url.hostname);
  if (url.protocol !== "https:" && !(url.protocol === "http:" && loopback)) {
    throw new Error(`Unsupported tarball URL scheme for ${release.version}: ${url.protocol}`);
  }
  const response = await fetch(url, { signal: AbortSignal.timeout(180_000), redirect: "follow" });
  if (!response.ok) throw new Error(`Tarball download failed (${response.status}) for ${release.version}`);
  const length = Number(response.headers.get("content-length") ?? "0");
  if (length > 256 * 1024 * 1024) throw new Error(`Tarball for ${release.version} is too large`);
  const buffer = Buffer.from(await response.arrayBuffer());
  if (buffer.byteLength > 256 * 1024 * 1024) throw new Error(`Tarball for ${release.version} is too large`);
  if (!verifyTarballIntegrity(buffer, release.integrity)) throw new Error(`Tarball integrity mismatch for ${release.version}`);
  const archive = join(stagingDir, "release.tgz");
  writeFileSync(archive, buffer, { mode: 0o600 });
  const tar = findExecutable("tar", env);
  const listed = spawnSync(tar, ["-tzf", archive], { encoding: "utf8", maxBuffer: 32 * 1024 * 1024, timeout: 120_000 });
  if (listed.status !== 0) throw new Error(`Tarball listing failed for ${release.version}`);
  for (const entry of listed.stdout.split("\n")) {
    if (!entry) continue;
    const parts = entry.split("/");
    if (entry.startsWith("/") || parts.includes("..") || entry.includes("\0")) {
      throw new Error(`Unsafe path in tarball for ${release.version}: ${entry}`);
    }
  }
  const extractDir = join(stagingDir, "tarball");
  mkdirSync(extractDir, { mode: 0o700 });
  const extracted = spawnSync(tar, ["-xzf", archive, "-C", extractDir, "--no-same-owner", "--no-same-permissions"], {
    encoding: "utf8", timeout: 180_000, maxBuffer: 16 * 1024 * 1024,
  });
  if (extracted.status !== 0) throw new Error(`Tarball extraction failed for ${release.version}`);
  return { buffer, packageDir: join(extractDir, "package") };
}

export type InstalledCandidate = {
  prefix: string;
  packageRoot: string;
  bin: string;
  entry: string;
  release: ReleaseInfo;
  tarballBytes: number;
};

export async function installCandidate(options: {
  release: ReleaseInfo;
  officialPrefix: string;
  stagingDir: string;
  env?: NodeJS.ProcessEnv;
}): Promise<InstalledCandidate> {
  const env = options.env ?? process.env;
  const { release, officialPrefix: prefix, stagingDir } = options;
  mkdirSync(stagingDir, { recursive: true, mode: 0o700 });
  privateDirectory(stagingDir);
  mkdirSync(join(stagingDir, "tmp"), { recursive: true, mode: 0o700 });
  const install = runNpm(env, stagingDir, [
    "install", "--global", "--prefix", prefix, "--ignore-scripts", "--no-audit", "--no-fund", `${ROAM_PACKAGE}@${release.version}`,
  ]);
  if (install.error) throw new Error(`npm install failed for ${release.version}: ${install.error.message}`);
  if (install.status !== 0) {
    throw new Error(`npm install failed for ${release.version} (exit ${install.status}): ${(install.stderr || install.stdout).trim().slice(0, 2000)}`);
  }
  const packageRoot = join(prefix, "lib/node_modules", ...ROAM_PACKAGE.split("/"));
  const bin = join(prefix, "bin/pi-roam");
  const entry = join(packageRoot, "dist/pi-roam.js");
  const prefixInfo = lstatSync(prefix, { throwIfNoEntry: false });
  if (!prefixInfo?.isDirectory() || realpathSync(prefix) !== resolve(prefix)) throw new Error(`Unexpected candidate installation at ${prefix}`);
  if (!existsSync(bin) || realpathSync(bin) !== entry || !lstatSync(entry, { throwIfNoEntry: false })?.isFile()) {
    throw new Error(`Candidate ${release.version} has an unexpected pi-roam executable layout`);
  }
  accessSync(bin, constants.X_OK);
  let version: unknown;
  try {
    version = (JSON.parse(readFileSync(join(packageRoot, "package.json"), "utf8")) as { version?: unknown }).version;
  } catch {
    throw new Error(`Candidate ${release.version} has no readable package.json`);
  }
  if (version !== release.version) throw new Error(`Candidate install is version ${String(version)}, expected ${release.version}`);
  const { buffer, packageDir } = await downloadAndExtractTarball(release, stagingDir, env);
  if (!lstatSync(packageDir, { throwIfNoEntry: false })?.isDirectory()) throw new Error(`Candidate tarball for ${release.version} has no package folder`);
  const fileIssues = verifyPackageFiles(packageRoot, packageDir);
  if (fileIssues.length) throw new Error(`Candidate package integrity check failed: ${fileIssues.slice(0, 5).join("; ")}`);
  const installedPackage = JSON.parse(readFileSync(join(packageRoot, "package.json"), "utf8")) as { dependencies?: Record<string, unknown> };
  const dependencyIssues = verifyDependencies(prefix, packageRoot, installedPackage.dependencies ?? {});
  if (dependencyIssues.length) throw new Error(`Candidate dependency check failed: ${dependencyIssues.slice(0, 5).join("; ")}`);
  return { prefix, packageRoot, bin, entry, release, tarballBytes: buffer.byteLength };
}

export function checkNodeRequirement(release: ReleaseInfo, nodeVersion = process.versions.node): CompatibilityIssue[] {
  const required = release.engines?.node;
  if (typeof required !== "string" || !required.trim()) return [];
  try {
    if (satisfiesNodeRange(nodeVersion, required)) return [];
  } catch (error) {
    return [{ area: "node", message: `Node requirement could not be checked for ${release.version}: ${(error as Error).message}` }];
  }
  return [{ area: "node", message: `Release ${release.version} requires Node ${required}; this process is Node ${nodeVersion}` }];
}

const REQUIRED_EXPORTS = ["./v1", "./v1/server", "./v1/worker", "./v1/web", "./v1/web/kit", "./v1/*", "./v1/server/*", "./v1/worker/*", "./v1/web/*", "./tsconfig.plugin.json"];
const REQUIRED_CONTRACTS: [facet: "server" | "worker" | "web", plugin: string][] = [
  ["server", "preferences"],
  ["worker", "harness"],
  ["web", "coding"],
  ["web", "preferences"],
  ["web", "transcript"],
];
const REQUIRED_PLUGINS = ["docs", "preferences", "coding", "prompt", "mcp", "files", "sessions", "harness", "secrets", "backup", "sign-in", "auth"];

function exportFiles(value: unknown): string[] {
  if (typeof value === "string") return [value];
  if (value && typeof value === "object" && !Array.isArray(value)) {
    return Object.values(value as Record<string, unknown>).flatMap((entry) => exportFiles(entry));
  }
  return [];
}

export function checkPublicInterfaces(packageRoot: string): CompatibilityIssue[] {
  const issues: CompatibilityIssue[] = [];
  let pkg: {
    version?: unknown;
    bin?: unknown;
    exports?: unknown;
    files?: unknown;
  };
  try {
    pkg = JSON.parse(readFileSync(join(packageRoot, "package.json"), "utf8")) as typeof pkg;
  } catch {
    return [{ area: "interface", message: "Candidate package.json is unreadable" }];
  }
  const exportsMap = pkg.exports && typeof pkg.exports === "object" && !Array.isArray(pkg.exports)
    ? pkg.exports as Record<string, unknown>
    : undefined;
  if (!exportsMap) {
    issues.push({ area: "interface", message: "Candidate package.json has no public exports map" });
  } else {
    for (const key of REQUIRED_EXPORTS) {
      if (!Object.hasOwn(exportsMap, key)) {
        issues.push({ area: "interface", message: `Candidate package exports ${key} is missing` });
        continue;
      }
      if (key.includes("*")) continue;
      for (const file of exportFiles(exportsMap[key])) {
        const path = join(packageRoot, file.replace(/^\.\//, ""));
        if (!existsSync(path)) issues.push({ area: "interface", message: `Candidate export ${key} points to missing ${file}` });
      }
    }
    for (const [facet, plugin] of REQUIRED_CONTRACTS) {
      const pattern = exportsMap[`./v1/${facet}/*`];
      if (pattern === undefined) continue;
      for (const file of exportFiles(pattern)) {
        const target = file.replaceAll("*", plugin);
        const path = join(packageRoot, target.replace(/^\.\//, ""));
        if (!existsSync(path)) {
          issues.push({ area: "interface", message: `Candidate lacks the ${plugin} ${facet} contract (${target})` });
        }
      }
    }
  }
  const bin = pkg.bin;
  if (!bin || typeof bin !== "object" || typeof (bin as Record<string, unknown>)["pi-roam"] !== "string") {
    issues.push({ area: "interface", message: "Candidate package has no pi-roam bin declaration" });
  } else {
    const target = join(packageRoot, String((bin as Record<string, unknown>)["pi-roam"]));
    if (!lstatSync(target, { throwIfNoEntry: false })?.isFile()) issues.push({ area: "interface", message: "Candidate pi-roam bin target is missing" });
  }
  for (const relative of ["dist/supervisor.js", "dist/worker.js", "dist/main.js", "config/tsconfig.plugin.json", "schemas/pi-roam-plugin.schema.json"]) {
    if (!existsSync(join(packageRoot, relative))) issues.push({ area: "native", message: `Candidate lacks ${relative}` });
  }
  for (const plugin of REQUIRED_PLUGINS) {
    const manifest = join(packageRoot, "plugins", plugin, "plugin.json");
    try {
      const parsed = JSON.parse(readFileSync(manifest, "utf8")) as { name?: unknown };
      if (parsed.name !== `pi.${plugin}`) issues.push({ area: "native", message: `Candidate built-in ${plugin} has an unexpected name` });
    } catch {
      issues.push({ area: "native", message: `Candidate built-in plugin ${plugin} is missing` });
    }
  }
  return issues;
}

function symlinkTarget(target: string, source: string) {
  if (!existsSync(source)) return;
  if (existsSync(target)) return;
  symlinkSync(source, target, "dir");
}

/** Builds a plugin repository layout that Pi Roam's offline checker and TypeScript can check. */
export function stagePluginRepository(target: string, candidatePackageRoot: string) {
  mkdirSync(target, { recursive: true, mode: 0o700 });
  copyMidiPluginSource(target);
  const manifest = JSON.parse(readFileSync(join(target, "plugin.json"), "utf8")) as {
    version?: string;
    title?: string;
    description?: string;
  };
  const version = manifest.version ?? "0.0.0";
  const description = manifest.description ?? "";
  writeFileSync(join(target, "package.json"), JSON.stringify({
    name: "rill-midi-plugin",
    version,
    private: true,
    type: "module",
    description,
    keywords: ["pi-roam-plugin"],
    license: "MIT",
    exports: { ".": "./plugin.ts", "./contract.ts": "./contract.ts" },
    peerDependencies: { [ROAM_PACKAGE]: "*" },
    devDependencies: { [ROAM_PACKAGE]: "*" },
  }, null, 2) + "\n");
  writeFileSync(join(target, "README.md"), `# ${manifest.title ?? "Midi Rill"}\n\n${description}\n`);
  writeFileSync(join(target, "tsconfig.json"), JSON.stringify({
    extends: `${ROAM_PACKAGE}/tsconfig.plugin.json`,
    compilerOptions: { skipLibCheck: true },
    files: ["plugin.ts", "contract.ts", "coordinator.ts", "activity.ts", "activity-view.tsx", "messages.ts", "server.ts", "worker.ts", "prompt.ts", "identity.ts", "web.tsx", "logo.ts"],
    include: [],
  }, null, 2) + "\n");
  mkdirSync(join(target, "node_modules/@earendil-works"), { recursive: true });
  symlinkTarget(join(target, "node_modules", ...ROAM_PACKAGE.split("/")), candidatePackageRoot);
  for (const name of ["@earendil-works/elanor-react", "react", "react-dom"]) {
    symlinkTarget(join(target, "node_modules", ...name.split("/")), join(candidatePackageRoot, "node_modules", ...name.split("/")));
  }
  mkdirSync(join(target, "node_modules/@types"), { recursive: true });
  for (const name of ["node", "react", "react-dom"]) {
    symlinkTarget(join(target, "node_modules/@types", name), join(candidatePackageRoot, "node_modules/@types", name));
  }
  return { manifest, version };
}

function toolEnvironment(stagingDir: string): NodeJS.ProcessEnv {
  const home = join(stagingDir, "tool-home");
  const tmp = join(stagingDir, "tool-tmp");
  mkdirSync(home, { recursive: true, mode: 0o700 });
  mkdirSync(tmp, { recursive: true, mode: 0o700 });
  return { HOME: home, TMPDIR: tmp, PATH: `${dirname(process.execPath)}:/usr/bin:/bin`, NO_COLOR: "1" };
}

export function checkPluginCompatibility(options: {
  candidateBin: string;
  candidatePackageRoot: string;
  stagingDir: string;
  env?: NodeJS.ProcessEnv;
  managedPlugins?: ManagedPluginCompatibilityInput[];
}): CompatibilityIssue[] {
  const issues: CompatibilityIssue[] = [];
  const repoRoot = repositoryRoot();
  const pluginDir = join(options.stagingDir, "plugin-repo");
  mkdirSync(pluginDir, { recursive: true, mode: 0o700 });
  try {
    stagePluginRepository(pluginDir, options.candidatePackageRoot);
  } catch (error) {
    return [{ area: "plugin", message: `Could not prepare the Rill plugin check: ${(error as Error).message}` }];
  }
  const env = toolEnvironment(options.stagingDir);
  const check = spawnSync(options.candidateBin, ["plugin", "check", pluginDir, "--json"], {
    env,
    encoding: "utf8",
    timeout: 120_000,
    maxBuffer: 16 * 1024 * 1024,
  });
  if (check.error) {
    issues.push({ area: "plugin", message: `Pi Roam plugin check did not run: ${check.error.message}` });
  } else {
    let findings: unknown;
    try {
      findings = JSON.parse(check.stdout || "[]");
    } catch {
      findings = undefined;
    }
    if (Array.isArray(findings)) {
      const errors = findings.filter((item) => item && typeof item === "object" && (item as { level?: unknown }).level === "error");
      for (const finding of errors.slice(0, 10)) {
        const record = finding as { path?: unknown; text?: unknown };
        issues.push({ area: "plugin", message: `Pi Roam plugin check: ${String(record.path ?? "plugin")}: ${String(record.text ?? "")}` });
      }
    } else if (check.status !== 0) {
      issues.push({ area: "plugin", message: `Pi Roam plugin check failed (exit ${check.status})` });
    }
    if (check.status !== 0 && !issues.some((issue) => issue.area === "plugin")) {
      issues.push({ area: "plugin", message: `Pi Roam plugin check failed (exit ${check.status})` });
    }
  }
  const tsc = join(repoRoot, "node_modules/typescript/bin/tsc");
  if (!existsSync(tsc)) {
    issues.push({ area: "plugin", message: `TypeScript compiler is unavailable at ${tsc}` });
  } else {
    const typecheck = spawnSync(process.execPath, [tsc, "-p", join(pluginDir, "tsconfig.json"), "--noEmit"], {
      cwd: pluginDir,
      env,
      encoding: "utf8",
      timeout: 120_000,
      maxBuffer: 16 * 1024 * 1024,
    });
    if (typecheck.error) issues.push({ area: "plugin", message: `Rill plugin type check did not run: ${typecheck.error.message}` });
    else if (typecheck.status !== 0) {
      const output = `${typecheck.stdout}\n${typecheck.stderr}`.trim().split("\n").slice(0, 8).join(" | ");
      issues.push({ area: "plugin", message: `Rill plugin does not type-check against release ${options.candidatePackageRoot}: ${output}` });
    }
  }
  let candidateVersion = "";
  try {
    const parsed = JSON.parse(readFileSync(join(options.candidatePackageRoot, "package.json"), "utf8")) as { version?: unknown };
    if (typeof parsed.version === "string") candidateVersion = parsed.version;
  } catch {
    // The interface check reports an unreadable package manifest.
  }
  for (const plugin of options.managedPlugins ?? []) {
    issues.push(...checkManagedPluginCompatibility({
      plugin,
      candidateBin: options.candidateBin,
      candidatePackageRoot: options.candidatePackageRoot,
      candidateVersion,
      stagingDir: options.stagingDir,
      env: options.env,
    }));
  }
  return issues;
}

export type ManagedPluginCompatibilityInput = {
  id: string;
  pluginName: string;
  packageName: string;
  version: string;
  license: string;
  peerRange: string;
  requires: readonly string[];
  dependencies: Readonly<Record<string, string>>;
  packageDir: string;
};

function copyStrictTree(source: string, destination: string) {
  const enter = (from: string, to: string) => {
    mkdirSync(to, { recursive: true, mode: 0o700 });
    for (const name of readdirSync(from).sort()) {
      const src = join(from, name);
      const dst = join(to, name);
      const info = lstatSync(src);
      if (info.isSymbolicLink()) throw new Error(`Unexpected link in managed plugin copy: ${src}`);
      if (info.isDirectory()) enter(src, dst);
      else if (info.isFile()) {
        if (info.nlink > 1) throw new Error(`Unexpected hard link in managed plugin copy: ${src}`);
        writeFileSync(dst, readFileSync(src));
      } else throw new Error(`Unexpected special file in managed plugin copy: ${src}`);
    }
  };
  enter(source, destination);
}

function linkIfExists(target: string, source: string) {
  if (!existsSync(source) || existsSync(target)) return;
  mkdirSync(dirname(target), { recursive: true });
  symlinkSync(source, target, "dir");
}

function checkBuiltInRequirement(candidatePackageRoot: string, name: string) {
  const plugin = name.startsWith("pi.") ? name.slice(3) : name;
  try {
    const parsed = JSON.parse(readFileSync(join(candidatePackageRoot, "plugins", plugin, "plugin.json"), "utf8")) as { name?: unknown };
    return parsed.name === name;
  } catch {
    return false;
  }
}

export function checkManagedPluginCompatibility(options: {
  plugin: ManagedPluginCompatibilityInput;
  candidateBin: string;
  candidatePackageRoot: string;
  candidateVersion: string;
  stagingDir: string;
  env?: NodeJS.ProcessEnv;
}): CompatibilityIssue[] {
  const { plugin } = options;
  const issues: CompatibilityIssue[] = [];
  const label = `${plugin.id} (${plugin.pluginName} ${plugin.version})`;
  const issue = (message: string) => issues.push({ area: "plugin", message: `Managed plugin ${label}: ${message}` });
  let manifest: { name?: unknown; version?: unknown; requires?: unknown };
  let pkg: {
    name?: unknown;
    version?: unknown;
    license?: unknown;
    peerDependencies?: Record<string, unknown>;
    dependencies?: Record<string, unknown>;
    optionalDependencies?: Record<string, unknown>;
  };
  try {
    manifest = JSON.parse(readFileSync(join(plugin.packageDir, "plugin.json"), "utf8")) as typeof manifest;
  } catch {
    issue("plugin.json is missing or unreadable");
    return issues;
  }
  if (manifest.name !== plugin.pluginName || manifest.version !== plugin.version) {
    issue(`plugin.json names ${String(manifest.name)} ${String(manifest.version)}, expected ${plugin.pluginName} ${plugin.version}`);
  }
  if (
    !Array.isArray(manifest.requires) ||
    manifest.requires.length !== plugin.requires.length ||
    manifest.requires.some((value, index) => value !== plugin.requires[index])
  ) {
    issue("plugin.json required plugins do not match the supported list");
  }
  try {
    pkg = JSON.parse(readFileSync(join(plugin.packageDir, "package.json"), "utf8")) as typeof pkg;
  } catch {
    issue("package.json is missing or unreadable");
    return issues;
  }
  if (pkg.name !== plugin.packageName || pkg.version !== plugin.version) {
    issue(`package.json names ${String(pkg.name)} ${String(pkg.version)}`);
  }
  if (pkg.license !== plugin.license) issue(`package.json license is ${String(pkg.license)}, expected ${plugin.license}`);
  if (!lstatSync(join(plugin.packageDir, "LICENSE"), { throwIfNoEntry: false })?.isFile()) issue("LICENSE file is missing");
  const peers = pkg.peerDependencies && typeof pkg.peerDependencies === "object" ? pkg.peerDependencies : {};
  const range = peers[ROAM_PACKAGE];
  if (typeof range !== "string") {
    issue(`package.json has no ${ROAM_PACKAGE} peer dependency`);
  } else if (range !== plugin.peerRange) {
    issue(`${ROAM_PACKAGE} peer range is ${range}, expected ${plugin.peerRange}`);
  } else {
    try {
      if (!satisfiesNodeRange(options.candidateVersion, range)) {
        issue(`needs Pi Roam ${range}; candidate is ${options.candidateVersion}`);
      }
    } catch (error) {
      issue(`cannot check Pi Roam peer range ${range}: ${(error as Error).message}`);
    }
  }
  const runtime = pkg.dependencies && typeof pkg.dependencies === "object" ? pkg.dependencies : {};
  const optional = pkg.optionalDependencies && typeof pkg.optionalDependencies === "object" ? pkg.optionalDependencies : {};
  const expectedRuntime = Object.entries(plugin.dependencies);
  if (Object.keys(runtime).length !== expectedRuntime.length || expectedRuntime.some(([name, spec]) => runtime[name] !== spec) || Object.keys(optional).length > 0) {
    issue("runtime dependencies do not match the supported plugin");
  }
  for (const [name, spec] of Object.entries(runtime)) {
    if (name === ROAM_PACKAGE) {
      issue(`lists ${ROAM_PACKAGE} as a runtime dependency`);
      continue;
    }
    const depPackage = join(plugin.packageDir, "node_modules", ...name.split("/"), "package.json");
    if (!existsSync(depPackage)) {
      issue(`runtime dependency ${name} is missing from the plugin copy`);
      continue;
    }
    try {
      const installed = (JSON.parse(readFileSync(depPackage, "utf8")) as { version?: unknown }).version;
      if (typeof spec === "string" && typeof installed === "string" && /^[0-9]/.test(spec)) {
        try {
          if (!satisfiesNodeRange(installed, spec)) issue(`runtime dependency ${name} ${installed} does not satisfy ${spec}`);
        } catch {
          // Unsupported range spelling is reported by Pi Roam's own check.
        }
      }
    } catch {
      issue(`runtime dependency ${name} has an invalid package.json`);
    }
  }
  for (const required of plugin.requires) {
    if (required === plugin.pluginName || required === "rill.midi") continue;
    if (!checkBuiltInRequirement(options.candidatePackageRoot, required)) {
      issue(`requires ${required}, which the candidate Pi Roam does not provide`);
    }
  }
  const stageDir = join(options.stagingDir, `managed-plugin-${plugin.id}`);
  try {
    copyStrictTree(plugin.packageDir, stageDir);
    linkIfExists(join(stageDir, "node_modules", ...ROAM_PACKAGE.split("/")), options.candidatePackageRoot);
    for (const name of ["@earendil-works/elanor-markdown", "@earendil-works/elanor-react", "react", "react-dom"]) {
      linkIfExists(join(stageDir, "node_modules", ...name.split("/")), join(options.candidatePackageRoot, "node_modules", ...name.split("/")));
    }
    for (const name of ["node", "react", "react-dom"]) {
      linkIfExists(join(stageDir, "node_modules/@types", name), join(options.candidatePackageRoot, "node_modules/@types", name));
    }
  } catch (error) {
    issue(`could not stage the plugin check: ${(error as Error).message}`);
    return issues;
  }
  const env = toolEnvironment(options.stagingDir);
  const check = spawnSync(options.candidateBin, ["plugin", "check", stageDir, "--json"], {
    env,
    encoding: "utf8",
    timeout: 120_000,
    maxBuffer: 16 * 1024 * 1024,
  });
  if (check.error) {
    issue(`Pi Roam plugin check did not run: ${check.error.message}`);
  } else {
    let findings: unknown;
    try {
      findings = JSON.parse(check.stdout || "[]");
    } catch {
      findings = undefined;
    }
    if (Array.isArray(findings)) {
      const errors = findings.filter((item) => item && typeof item === "object" && (item as { level?: unknown }).level === "error");
      for (const finding of errors.slice(0, 10)) {
        const record = finding as { path?: unknown; text?: unknown };
        issue(`Pi Roam plugin check: ${String(record.path ?? "plugin")}: ${String(record.text ?? "")}`);
      }
    } else if (check.status !== 0) {
      issue(`Pi Roam plugin check failed (exit ${check.status})`);
    }
    if (check.status !== 0 && !issues.some((entry) => entry.message.includes("Pi Roam plugin check"))) {
      issue(`Pi Roam plugin check failed (exit ${check.status})`);
    }
  }
  const tsc = join(repositoryRoot(), "node_modules/typescript/bin/tsc");
  if (!existsSync(join(stageDir, "tsconfig.json"))) {
    issue("tsconfig.json is missing");
  } else if (!existsSync(tsc)) {
    issue(`TypeScript compiler is unavailable at ${tsc}`);
  } else {
    const typecheck = spawnSync(process.execPath, [tsc, "-p", join(stageDir, "tsconfig.json"), "--noEmit"], {
      cwd: stageDir,
      env,
      encoding: "utf8",
      timeout: 120_000,
      maxBuffer: 16 * 1024 * 1024,
    });
    if (typecheck.error) issue(`TypeScript check did not run: ${typecheck.error.message}`);
    else if (typecheck.status !== 0) {
      const output = `${typecheck.stdout}\n${typecheck.stderr}`.trim().split("\n").slice(0, 8).join(" | ");
      output.length > 0 ? issue(`TypeScript check failed: ${output}`) : issue("TypeScript check failed");
    }
  }
  return issues;
}

export function compatibilityInputForRecord(
  data: string,
  record: ManagedPluginRecord,
  plugin: SupportedPlugin,
): ManagedPluginCompatibilityInput {
  return {
    id: record.id,
    pluginName: record.pluginName,
    packageName: record.packageName,
    version: record.version,
    license: record.license,
    peerRange: plugin.peerRange,
    requires: plugin.requires,
    dependencies: plugin.dependencies,
    packageDir: join(data, "plugin-copies", record.copy, "package"),
  };
}

export async function reservePort() {
  return await new Promise<number>((resolvePort, reject) => {
    const server = createServer();
    server.once("error", reject);
    server.listen(0, "127.0.0.1", () => {
      const address = server.address();
      const port = typeof address === "object" && address ? address.port : 0;
      server.close(() => resolvePort(port));
    });
  });
}

export async function waitForHttp(port: number, deadlineMs: number) {
  const deadline = Date.now() + deadlineMs;
  while (Date.now() < deadline) {
    try {
      const response = await fetch(`http://127.0.0.1:${port}/`, { signal: AbortSignal.timeout(2000) });
      if (response.status === 200) return true;
    } catch {
      // Server is still starting.
    }
    await new Promise((resolveWait) => setTimeout(resolveWait, 250));
  }
  return false;
}

function delay(ms: number) {
  return new Promise((resolveWait) => setTimeout(resolveWait, ms));
}

type DisposableProfile = {
  root: string;
  fakeHome: string;
  data: string;
  paths: { root: string; data: string; childHome: string; tmp: string };
  env: NodeJS.ProcessEnv;
};

function createDisposableProfile(prefix: string): DisposableProfile {
  const root = mkdtempSync(join(tmpdir(), prefix));
  const fakeHome = join(root, "home");
  const data = join(root, "data");
  mkdirSync(fakeHome, { recursive: true, mode: 0o700 });
  mkdirSync(join(fakeHome, ".rill/skills"), { recursive: true, mode: 0o700 });
  mkdirSync(join(fakeHome, ".agents/skills"), { recursive: true, mode: 0o700 });
  mkdirSync(join(fakeHome, ".pi"), { recursive: true, mode: 0o700 });
  writeFileSync(join(fakeHome, ".pi/bait"), "unread\n", { mode: 0o600 });
  mkdirSync(join(fakeHome, ".config/pi"), { recursive: true, mode: 0o700 });
  writeFileSync(join(fakeHome, ".config/pi/bait"), "unread\n", { mode: 0o600 });
  mkdirSync(join(data, "home"), { recursive: true, mode: 0o700 });
  mkdirSync(join(data, "tmp"), { recursive: true, mode: 0o700 });
  privateDirectory(data);
  writeConfig(join(data, "pi.json"), profile);
  writeFileSync(join(data, ".rill-profile"), "", { mode: 0o600 });
  const paths = { root, data, childHome: join(data, "home"), tmp: join(data, "tmp") };
  return { root, fakeHome, data, paths, env: buildRoamEnvironment(paths, fakeHome, "") };
}

function disposableProfileIssues(profile: DisposableProfile, area: string): CompatibilityIssue[] {
  const issues: CompatibilityIssue[] = [];
  if (readFileSync(join(profile.fakeHome, ".pi/bait"), "utf8") !== "unread\n" || readFileSync(join(profile.fakeHome, ".config/pi/bait"), "utf8") !== "unread\n") {
    issues.push({ area, message: "A forbidden Pi path bait changed during the rehearsal" });
  }
  if (existsSync(join(profile.data, ".pi")) || existsSync(join(profile.data, "home", ".pi"))) {
    issues.push({ area, message: "A .pi directory appeared inside the rehearsal profile" });
  }
  return issues;
}

async function stopDisposableProfile(bin: string, profile: DisposableProfile) {
  try {
    const stopped = spawnSync(bin, ["stop", "--dir", profile.data, "--wait", "5"], { env: profile.env, encoding: "utf8", timeout: 30_000 });
    if (stopped.status !== 0) await delay(100);
  } catch {
    // Cleanup continues below; the temporary profile is never the live profile.
  }
  rmSync(profile.root, { recursive: true, force: true });
}

/** Starts the patched candidate on a disposable profile, loads the Rill plugin and stops it. */
export async function runIsolatedRehearsal(options: {
  bin: string;
  version: string;
  stagingDir: string;
  env?: NodeJS.ProcessEnv;
  managedPlugins?: { id: string; pluginName: string; packageDir: string }[];
}): Promise<CompatibilityIssue[]> {
  const issues: CompatibilityIssue[] = [];
  const profile = createDisposableProfile("rill-midi-rehearsal-");
  const { root, fakeHome, data, paths, env } = profile;
  let started = false;
  try {
    const port = await reservePort();
    const startedResult = spawnSync(options.bin, ["start", "--dir", data, "--port", String(port), "--host", "127.0.0.1"], {
      env,
      stdio: ["ignore", "ignore", "pipe"],
      timeout: 60_000,
    });
    started = startedResult.status === 0;
    if (startedResult.error) {
      issues.push({ area: "rehearsal", message: `Candidate start did not run: ${startedResult.error.message}` });
    } else if (startedResult.status !== 0) {
      issues.push({ area: "rehearsal", message: `Candidate server failed to start on a disposable profile (exit ${startedResult.status})` });
    }
    if (!issues.length) {
      if (!(await waitForHttp(port, 30_000))) {
        issues.push({ area: "rehearsal", message: "Candidate server did not answer loopback HTTP 200" });
      }
      const status = spawnSync(options.bin, ["status", "--dir", data], { env, encoding: "utf8", timeout: 30_000 });
      if (status.status !== 0 || !new RegExp(`port\\s+${port}\\b`).test(status.stdout)) {
        issues.push({ area: "rehearsal", message: "Candidate status did not report the started server" });
      }
      if (!issues.length) {
        deployMidi(data);
        const apply = spawnSync(options.bin, ["apply", "--dir", data], { env, encoding: "utf8", timeout: 120_000 });
        if (apply.status !== 0) {
          issues.push({ area: "rehearsal", message: `Rill plugin apply failed in the rehearsal profile (exit ${apply.status})` });
        } else {
          for (const seed of options.managedPlugins ?? []) {
            const seedDir = join(root, "managed-plugins", seed.id);
            try {
              copyStrictTree(seed.packageDir, seedDir);
            } catch (error) {
              issues.push({ area: "rehearsal", message: `Managed plugin ${seed.id} could not be staged for the rehearsal: ${(error as Error).message}` });
              continue;
            }
            const installed = spawnSync(options.bin, ["plugin", "install", seedDir, "--yes", "--dir", data], {
              env,
              encoding: "utf8",
              timeout: 180_000,
              maxBuffer: 16 * 1024 * 1024,
            });
            if (installed.error) {
              issues.push({ area: "rehearsal", message: `Managed plugin ${seed.id} install did not run in the rehearsal profile: ${installed.error.message}` });
            } else if (installed.status !== 0) {
              issues.push({ area: "rehearsal", message: `Managed plugin ${seed.id} did not install in the rehearsal profile (exit ${installed.status})` });
            }
          }
          if (!issues.length) {
            const listed = spawnSync(options.bin, ["plugin", "list", "--dir", data, "--json"], { env, encoding: "utf8", timeout: 60_000 });
            let plugins: { name?: string; state?: string; switch?: { on?: boolean } }[] = [];
            try {
              plugins = (JSON.parse(listed.stdout) as { plugins?: typeof plugins }).plugins ?? [];
            } catch {
              issues.push({ area: "rehearsal", message: "Rill plugin list did not return JSON in the rehearsal profile" });
            }
            for (const entry of plugins) {
              if (entry.state === "failed" || entry.state === "error") {
                issues.push({ area: "rehearsal", message: `Plugin ${entry.name ?? "unknown"} failed to load in the rehearsal profile` });
              }
            }
            const plugin = plugins.find((entry) => entry.name === "rill.midi");
            if (!plugin) {
              issues.push({ area: "rehearsal", message: "Rill plugin rill.midi did not load in the rehearsal profile" });
            } else if (plugin.state === "refused" || plugin.switch?.on === true && plugin.state !== "loaded") {
              issues.push({ area: "rehearsal", message: `Rill plugin rill.midi is not loaded in the rehearsal profile (state ${plugin.state ?? "unknown"})` });
            }
            for (const seed of options.managedPlugins ?? []) {
              const managed = plugins.find((entry) => entry.name === seed.pluginName);
              if (!managed) {
                issues.push({ area: "rehearsal", message: `Managed plugin ${seed.id} (${seed.pluginName}) did not load in the rehearsal profile` });
              } else if (managed.state === "failed" || managed.state === "error" || managed.state === "refused" || managed.state !== "loaded") {
                issues.push({ area: "rehearsal", message: `Managed plugin ${seed.id} (${seed.pluginName}) is not loaded in the rehearsal profile (state ${managed.state ?? "unknown"})` });
              }
            }
          }
        }
      }
      if (!issues.length && (await fetch(`http://127.0.0.1:${port}/`, { signal: AbortSignal.timeout(2000) }).then((r) => r.status !== 200).catch(() => true))) {
        issues.push({ area: "rehearsal", message: "Candidate server stopped answering after plugin apply" });
      }
    }
    issues.push(...disposableProfileIssues(profile, "rehearsal"));
  } finally {
    await stopDisposableProfile(options.bin, profile);
  }
  return issues;
}

export async function precheckManagedPluginSource(options: {
  bin: string;
  packageRoot: string;
  version: string;
  plugin: SupportedPlugin;
  catalog?: readonly SupportedPlugin[];
  env?: NodeJS.ProcessEnv;
}): Promise<CompatibilityIssue[]> {
  const issues: CompatibilityIssue[] = [];
  const profile = createDisposableProfile("rill-midi-plugin-precheck-");
  const { root, data, env } = profile;
  try {
    const port = await reservePort();
    const started = spawnSync(options.bin, ["start", "--dir", data, "--port", String(port), "--host", "127.0.0.1"], {
      env,
      stdio: ["ignore", "ignore", "pipe"],
      timeout: 60_000,
    });
    if (started.error) {
      issues.push({ area: "plugin", message: `Plugin precheck server did not run: ${started.error.message}` });
    } else if (started.status !== 0) {
      issues.push({ area: "plugin", message: `Plugin precheck server failed to start (exit ${started.status})` });
    } else if (!(await waitForHttp(port, 30_000))) {
      issues.push({ area: "plugin", message: "Plugin precheck server did not answer loopback HTTP 200" });
    } else {
      const installed = spawnSync(
        options.bin,
        ["plugin", "install", pluginInstallSource(options.plugin), "--yes", "--dir", data],
        { env, encoding: "utf8", timeout: 300_000, maxBuffer: 16 * 1024 * 1024 },
      );
      if (installed.error) {
        issues.push({ area: "plugin", message: `Native plugin install did not run: ${installed.error.message}` });
      } else if (installed.status !== 0) {
        const detail = `${installed.stderr || installed.stdout || ""}`.trim().slice(0, 800);
        issues.push({ area: "plugin", message: `Native plugin install failed (exit ${installed.status}): ${detail}` });
      } else {
        let record: ManagedPluginRecord | undefined;
        try {
          record = readNativePluginRecord(data, options.plugin, options.catalog ?? [options.plugin]);
        } catch (error) {
          issues.push({ area: "plugin", message: `Installed plugin layout is invalid: ${(error as Error).message}` });
        }
        if (record) {
          const listed = spawnSync(options.bin, ["plugin", "list", "--dir", data, "--json"], { env, encoding: "utf8", timeout: 60_000 });
          try {
            const plugins = (JSON.parse(listed.stdout) as { plugins?: { name?: string; state?: string }[] }).plugins ?? [];
            const loaded = plugins.find((entry) => entry.name === options.plugin.pluginName);
            if (!loaded) {
              issues.push({ area: "plugin", message: `Managed plugin ${options.plugin.pluginName} did not load in the precheck profile` });
            } else if (loaded.state !== "loaded") {
              issues.push({ area: "plugin", message: `Managed plugin ${options.plugin.pluginName} is not loaded in the precheck profile (state ${loaded.state ?? "unknown"})` });
            }
          } catch {
            issues.push({ area: "plugin", message: "Plugin list did not return JSON in the precheck profile" });
          }
          issues.push(...checkManagedPluginCompatibility({
            plugin: compatibilityInputForRecord(data, record, options.plugin),
            candidateBin: options.bin,
            candidatePackageRoot: options.packageRoot,
            candidateVersion: options.version,
            stagingDir: join(root, "compat"),
            env: options.env,
          }));
        }
      }
      issues.push(...disposableProfileIssues(profile, "plugin"));
    }
  } finally {
    await stopDisposableProfile(options.bin, profile);
  }
  return issues;
}

export async function checkCandidateCompatibility(options: {
  candidate: InstalledCandidate;
  stagingDir: string;
  env?: NodeJS.ProcessEnv;
  rehearsalBin?: string;
  skipRehearsal?: boolean;
  managedPlugins?: ManagedPluginCompatibilityInput[];
  rehearsalManagedPlugins?: { id: string; pluginName: string; packageDir: string }[];
}): Promise<CompatibilityReport> {
  const env = options.env ?? process.env;
  const release = options.candidate.release;
  const checks: CompatibilityReport["checks"] = [];
  const issues: CompatibilityIssue[] = [];
  const add = (area: string, ok: boolean, detail: string, found: CompatibilityIssue[] = []) => {
    checks.push({ area, ok, detail });
    issues.push(...found);
  };
  const nodeIssues = checkNodeRequirement(release);
  add("node", nodeIssues.length === 0, nodeIssues.length ? nodeIssues[0].message : `Node ${process.versions.node} satisfies ${String(release.engines?.node ?? "no declared range")}`, nodeIssues);
  const interfaceIssues = checkPublicInterfaces(options.candidate.packageRoot);
  add("interface", interfaceIssues.length === 0, interfaceIssues.length ? interfaceIssues[0].message : "Published exports and built-in plugins are present", interfaceIssues);
  const pluginIssues = checkPluginCompatibility({
    candidateBin: options.candidate.bin,
    candidatePackageRoot: options.candidate.packageRoot,
    stagingDir: options.stagingDir,
    env,
    managedPlugins: options.managedPlugins,
  });
  const pluginNames = (options.managedPlugins ?? []).map((plugin) => plugin.id);
  add(
    "plugin",
    pluginIssues.length === 0,
    pluginIssues.length
      ? pluginIssues[0].message
      : pluginNames.length
        ? `Rill and managed plugin (${pluginNames.join(", ")}) checks and TypeScript types pass`
        : "Rill plugin check and TypeScript types pass",
    pluginIssues,
  );
  const versionRun = spawnSync(options.candidate.bin, ["--version"], {
    env: toolEnvironment(join(options.stagingDir, "version")),
    encoding: "utf8",
    timeout: 30_000,
  });
  const versionOk = versionRun.status === 0 && versionRun.stdout.trim() === release.version;
  add("native", versionOk, versionOk ? `Candidate executable reports ${release.version}` : `Candidate --version did not report ${release.version}`,
    versionOk ? [] : [{ area: "native", message: `Candidate executable --version returned ${versionRun.stdout.trim() || "(empty)"}` }]);
  if (options.skipRehearsal) {
    add("rehearsal", false, "Skipped because an earlier check failed");
  } else if (issues.length === 0) {
    const rehearsalIssues = await runIsolatedRehearsal({
      bin: options.rehearsalBin ?? options.candidate.bin,
      version: release.version,
      stagingDir: options.stagingDir,
      env,
      managedPlugins: options.rehearsalManagedPlugins,
    });
    const seeded = (options.rehearsalManagedPlugins ?? []).map((plugin) => plugin.id);
    add(
      "rehearsal",
      rehearsalIssues.length === 0,
      rehearsalIssues.length
        ? rehearsalIssues[0].message
        : seeded.length
          ? `Isolated start, plugin load and stop passed (rill.midi, ${seeded.join(", ")})`
          : "Isolated start, plugin load and stop passed",
      rehearsalIssues,
    );
  } else {
    add("rehearsal", false, "Skipped because earlier checks failed");
  }
  return { ok: checks.every((check) => check.ok) && issues.length === 0, release, checks, issues };
}
