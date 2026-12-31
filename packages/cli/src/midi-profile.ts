import { execFileSync } from "node:child_process";
import {
  closeSync,
  constants,
  fstatSync,
  lstatSync,
  mkdirSync,
  openSync,
  readdirSync,
  readFileSync,
  realpathSync,
  renameSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { delimiter, dirname, isAbsolute, join, resolve } from "node:path";
import { isDeepStrictEqual } from "node:util";
import { migrateLegacyPluginRegistry } from "./midi-managed.ts";

export const profile = {
  host: "127.0.0.1",
  plugins: { off: ["pi.shell-env", "pi.ssh", "pi.radius"] },
};
export const previousProfile = {
  host: "127.0.0.1",
  plugins: { off: ["pi.prompt", "pi.mcp", "pi.shell-env", "pi.ssh", "pi.radius"] },
};

const requiredOff = new Set(profile.plugins.off);

export function privateDirectory(path: string) {
  if (!lstatSync(path, { throwIfNoEntry: false })) mkdirSync(path, { mode: 0o700 });
  const info = lstatSync(path);
  if (!info.isDirectory() || info.uid !== process.getuid!() || (info.mode & 0o077)) {
    throw new Error(`Expected a private directory owned by this user at ${path}`);
  }
}

// Check links before descending. Roam owns native plugin links and copies; every other profile entry must
// remain a regular file or directory without links or .pi metadata. The plugin directories themselves are
// preserved as Roam created them, including package-manager links and external local-folder links.
export function checkTree(path: string, options: { profileData?: boolean } = {}) {
  const profileRoot = path;
  const validate = (dir: string) => {
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
      const file = join(dir, entry.name);
      if (options.profileData && dir === profileRoot && (entry.name === "plugin-sources" || entry.name === "plugin-copies")) {
        const info = lstatSync(file);
        if (!info.isDirectory() || info.isSymbolicLink() || info.uid !== process.getuid!()) {
          throw new Error(`Unsafe Roam profile entry: ${file}`);
        }
        for (const child of readdirSync(file)) {
          const childPath = join(file, child);
          const childInfo = lstatSync(childPath);
          if (childInfo.uid !== process.getuid!()) throw new Error(`Unsafe Roam profile entry: ${childPath}`);
          if (entry.name === "plugin-sources") {
            if (!childInfo.isSymbolicLink()) throw new Error(`Unsafe Roam profile entry: ${childPath}`);
          } else if (!childInfo.isDirectory() || childInfo.isSymbolicLink()) {
            throw new Error(`Unsafe Roam profile entry: ${childPath}`);
          }
        }
        continue;
      }
      if (entry.isSymbolicLink() || (entry.isFile() && lstatSync(file).nlink > 1) || entry.name === ".pi") {
        throw new Error(`Unsafe Roam profile entry: ${file}`);
      }
      if (entry.isDirectory()) validate(file);
    }
  };
  validate(path);
}

export function writeConfig(path: string, data: unknown) {
  const temp = `${path}.tmp-${process.pid}-${Date.now()}`;
  writeFileSync(temp, JSON.stringify(data, null, 2) + "\n", { flag: "wx", mode: 0o600 });
  try {
    renameSync(temp, path);
  } catch (error) {
    rmSync(temp, { force: true });
    throw error;
  }
}

function isObject(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

/**
 * Keeps Rill's loopback host and disabled base plugins while allowing Roam's native Web UI and CLI to store
 * plugin sources, on/off switches and update checks in pi.json. Unknown settings are preserved.
 */
export function checkConfig(data: string) {
  const path = join(data, "pi.json");
  const info = lstatSync(path, { throwIfNoEntry: false });
  if (!info) {
    writeConfig(path, profile);
    return;
  }
  if (!info.isFile() || info.uid !== process.getuid!() || (info.mode & 0o077)) {
    throw new Error(`Unverified Pi configuration: ${path}`);
  }
  let parsed: unknown;
  try {
    parsed = JSON.parse(readFileSync(path, "utf8"));
  } catch {
    // A parser diagnostic could contain private configuration values.
    throw new Error(`Unverified Pi configuration: ${path}`);
  }
  if (isDeepStrictEqual(parsed, profile)) return;
  if (isDeepStrictEqual(parsed, previousProfile)) {
    writeConfig(path, profile);
    return;
  }
  if (!isObject(parsed)) throw new Error(`Unverified Pi configuration: ${path}`);
  if (parsed.host !== undefined && parsed.host !== profile.host) {
    throw new Error(`Unverified Pi configuration: host must be ${profile.host}`);
  }
  if (parsed.plugins !== undefined && !isObject(parsed.plugins)) {
    throw new Error(`Unverified Pi configuration: plugins must be an object`);
  }
  const plugins = (parsed.plugins as Record<string, unknown> | undefined) ?? {};
  const off = plugins.off;
  if (off !== undefined && (!Array.isArray(off) || off.some((name) => typeof name !== "string"))) {
    throw new Error(`Unverified Pi configuration: plugins.off must be a list of plugin names`);
  }
  const mergedOff = [...(off as string[] | undefined ?? [])];
  let changed = false;
  if (parsed.host !== profile.host) changed = true;
  for (const name of requiredOff) {
    if (!mergedOff.includes(name)) {
      mergedOff.push(name);
      changed = true;
    }
  }
  if (!changed) return;
  writeConfig(path, {
    ...parsed,
    host: profile.host,
    plugins: { ...plugins, off: mergedOff },
  });
}

export function ensureSkillsDirectory(root: string) {
  const path = join(root, "skills");
  const info = lstatSync(path, { throwIfNoEntry: false });
  if (!info) {
    mkdirSync(path, { mode: 0o700 });
    return;
  }
  if (!info.isDirectory() || info.isSymbolicLink() || info.uid !== process.getuid!()) {
    throw new Error(`Unsafe Rill skills directory: ${path}`);
  }
}

export function configuredSkillDirs(raw: string | undefined) {
  if (!raw) return [];
  return raw.split(delimiter).map((entry) => entry.trim()).filter(Boolean);
}

// The roots and names Midi Rill's native prompt and MCP plugins may touch. Every root not tied to the working folder is
// absolute in the owner's real home, computed before the private child HOME is set.
export function midiPolicy(home: string, rawSkillDirs: string | undefined = process.env.RILL_SKILLS_DIRS) {
  const extra = configuredSkillDirs(rawSkillDirs).map((raw) => {
    if (!isAbsolute(raw)) throw new Error("RILL_SKILLS_DIRS entries must be absolute paths");
    const path = resolve(raw);
    if (path.split("/").includes(".pi")) throw new Error("RILL_SKILLS_DIRS must not name a .pi path");
    return path;
  });
  const seen = new Set<string>();
  const roots = [
    { path: "<folder>/.agents/skills", source: "project", loose: false, links: "refuse" },
    ...extra.flatMap((path) => {
      if (seen.has(path)) return [];
      seen.add(path);
      return [{ path, source: "user", loose: false, links: "refuse" }];
    }),
    { path: join(home, ".rill", "skills"), source: "user", loose: false, links: "refuse" },
    { path: join(home, ".agents", "skills"), source: "user", loose: false, links: "refuse" },
  ];
  return {
    agentsFiles: {
      roots: [{ path: "<folder>", source: "workingFolder" }],
      names: ["AGENTS.md", "CLAUDE.md"],
      links: "refuse",
    },
    skills: { roots },
    templates: { roots: [] },
    mcpFiles: { machine: false, project: false },
    files: { exclude: [".pi"] },
  };
}

export function assertSafeHome(home: string | undefined): string {
  if (!home || home === "/" || home !== resolve(home) || home.split("/").includes(".pi") || realpathSync(home) !== home) {
    throw new Error("Unsafe HOME: use an absolute home directory without links or .pi components");
  }
  return home;
}

export type RoamPaths = {
  root: string;
  data: string;
  childHome: string;
  tmp: string;
};

/** Validates the Rill profile and Roam data directory for a command that may create them. */
export function prepareRoamData(home: string): RoamPaths {
  const root = join(home, ".rill");
  const data = join(root, "roam");
  privateDirectory(root);
  ensureSkillsDirectory(root);
  privateDirectory(data);
  checkTree(data, { profileData: true });
  const marker = join(data, ".rill-profile");
  if (!readdirSync(data).length) writeFileSync(marker, "", { flag: "wx" });
  if (!lstatSync(marker, { throwIfNoEntry: false })?.isFile()) {
    throw new Error(`Refusing to adopt an existing directory: ${data}`);
  }
  migrateLegacyPluginRegistry(data);
  const childHome = join(data, "home");
  const tmp = join(data, "tmp");
  privateDirectory(childHome);
  privateDirectory(tmp);
  return { root, data, childHome, tmp };
}

export function checkVaultDirectories(root: string) {
  for (const name of readdirSync(root)) {
    if (name.startsWith(".roam.secrets-key-")) {
      const vault = join(root, name);
      privateDirectory(vault);
      checkTree(vault);
    }
  }
}

export function checkDevicePolicy() {
  if (lstatSync("/etc/pi", { throwIfNoEntry: false })) throw new Error("Unverified device policy: /etc/pi");
}

// Tavily CLI has no config-directory variable: it reads $HOME/.tavily/config.json and prefers TAVILY_API_KEY.
// Rill keeps its own child HOME, so this adapter copies only the tool's api_key into its native variable.
function readTavilyApiKey(home: string) {
  const path = join(home, ".tavily", "config.json");
  let fd: number;
  try {
    fd = openSync(path, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
  } catch {
    return undefined;
  }
  try {
    const info = fstatSync(fd);
    if (!info.isFile() || info.uid !== process.getuid!() || info.nlink !== 1 || (info.mode & 0o077) !== 0 || info.size > 64 * 1024) {
      return undefined;
    }
    const parsed: unknown = JSON.parse(readFileSync(fd, "utf8"));
    if (typeof parsed !== "object" || parsed === null || Array.isArray(parsed)) return undefined;
    const value = (parsed as Record<string, unknown>).api_key;
    const key = typeof value === "string" ? value.trim() : "";
    return key || undefined;
  } catch {
    // A malformed or unreadable config must not disclose its contents or block startup.
    return undefined;
  } finally {
    closeSync(fd);
  }
}

/**
 * Builds the environment for Roam and its workers from the launching environment. Rill keeps the user's PATH,
 * exported credentials, proxies, locale, version-manager and tool variables, and replaces only the values it owns:
 * the private profile home and XDG directories, temporary storage, Node compile cache, discovery policy, and any
 * inherited Pi/Pi Roam control variables (so user environment cannot point Roam at a Pi profile). NODE_OPTIONS is
 * dropped because Rill must control the Node runtime it starts. When TAVILY_API_KEY is absent, a private
 * ~/.tavily/config.json in the owner's home supplies it so an existing Tavily CLI login keeps working.
 */
export function buildRoamEnvironment(paths: RoamPaths, policyHome: string, rawSkillDirs?: string, baseEnv: NodeJS.ProcessEnv = process.env) {
  const env: NodeJS.ProcessEnv = {};
  for (const [name, value] of Object.entries(baseEnv)) {
    if (value === undefined) continue;
    if (name.startsWith("PI_") || name === "NODE_OPTIONS") continue;
    env[name] = value;
  }
  const tavily = env.TAVILY_API_KEY ? undefined : readTavilyApiKey(policyHome);
  return {
    ...env,
    HOME: paths.childHome,
    RILL_MEMORY_ROOT: join(paths.root, "memory"),
    PATH: env.PATH?.trim() ? env.PATH : `${dirname(process.execPath)}:/usr/bin:/bin`,
    TMPDIR: paths.tmp,
    XDG_RUNTIME_DIR: paths.tmp,
    NODE_COMPILE_CACHE: join(paths.data, "cache/node"),
    XDG_CONFIG_HOME: join(paths.childHome, "config"),
    XDG_CACHE_HOME: join(paths.childHome, "cache"),
    XDG_DATA_HOME: join(paths.childHome, "data"),
    XDG_STATE_HOME: join(paths.childHome, "state"),
    ...(tavily ? { TAVILY_API_KEY: tavily } : {}),
    PI_ROAM_DISCOVERY: JSON.stringify(midiPolicy(policyHome, rawSkillDirs)),
  };
}

export function verifyRoamPaths(bin: string, env: NodeJS.ProcessEnv, data: string) {
  const paths = execFileSync(bin, ["paths", "--json", "--dir", data], { env, encoding: "utf8" });
  const expected = {
    config: data, data, state: data, cache: join(data, "cache"), plugins: [join(data, "plugins")],
    log: join(data, "logs/server.log"), sources: join(data, "plugin-sources"), copies: join(data, "plugin-copies"),
  };
  if (!isDeepStrictEqual(JSON.parse(paths), expected)) throw new Error(`Unexpected Pi Roam paths for ${data}`);
  return paths;
}
