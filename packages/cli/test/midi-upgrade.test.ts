import assert from "node:assert/strict";
import { spawn, spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import {
  chmodSync,
  copyFileSync,
  cpSync,
  existsSync,
  lstatSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { test, type TestContext } from "node:test";
import { verifyBackup, verifySqliteIntegrity } from "../src/midi-backup.ts";
import { reservePort } from "../src/midi-compat.ts";
import { copyMidiPluginSource } from "../src/midi-plugin.ts";
import { assertNoIncompleteUpgrade } from "../src/midi-upgrade.ts";

const CLI_FILES = [
  "midi.ts", "midi-patch.ts", "midi-plugin.ts", "midi-managed.ts", "midi-plugin-lifecycle.ts", "midi-profile.ts", "midi-compat.ts", "midi-backup.ts", "midi-upgrade.ts",
];

const UPSTREAM_FILES = [
  "node_modules/@earendil-works/pi-durable/dist/env/index.d.ts",
  "node_modules/@earendil-works/pi-durable/dist/env/node.js",
  "plugins/files/complete.ts",
  "plugins/files/file-expansion.ts",
  "plugins/files/file-index.ts",
  "plugins/files/folder-listing.ts",
  "plugins/files/search.ts",
  "plugins/mcp/file-servers.ts",
  "plugins/mcp/server.ts",
  "plugins/mcp/worker.ts",
  "plugins/prompt/agents-files-found.ts",
  "plugins/prompt/loads.ts",
  "plugins/prompt/machine-paths.ts",
  "plugins/prompt/project-context.ts",
  "plugins/prompt/skills-found.ts",
  "plugins/prompt/templates-found.ts",
];

const REQUIRED_PLUGINS = ["docs", "preferences", "coding", "prompt", "mcp", "files", "sessions", "harness", "transcript", "secrets", "backup", "sign-in", "auth"];

const FAKE_BIN = `#!/usr/bin/env node
import { cpSync, existsSync, lstatSync, mkdirSync, readFileSync, readdirSync, readlinkSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { spawn } from "node:child_process";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { DatabaseSync } from "node:sqlite";
const pkgRoot = dirname(dirname(fileURLToPath(import.meta.url)));
const pkgVersion = JSON.parse(readFileSync(join(pkgRoot, "package.json"), "utf8")).version;
const fixture = existsSync(join(pkgRoot, "fixture.json")) ? JSON.parse(readFileSync(join(pkgRoot, "fixture.json"), "utf8")) : {};
const args = process.argv.slice(2);
const dirIndex = args.indexOf("--dir");
const dataDir = dirIndex >= 0 ? args[dirIndex + 1] : undefined;
const portIndex = args.indexOf("--port");
const port = portIndex >= 0 ? Number(args[portIndex + 1]) : 0;
function bump(name) { const p = join(pkgRoot, name + ".count"); const n = existsSync(p) ? Number(readFileSync(p, "utf8")) + 1 : 1; writeFileSync(p, String(n)); return n; }
function failWhen(rule, counter) { if (rule === "always") return true; if (rule === "second") return bump(counter) >= 2; return false; }
function pidPath() { return join(dataDir, "fake-server.pid"); }
function running() { try { const pid = Number(readFileSync(pidPath(), "utf8")); process.kill(pid, 0); return true; } catch { return false; } }
function sleep(ms) { Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms); }
function switches() { try { return JSON.parse(readFileSync(join(dataDir, "fake-switches.json"), "utf8")); } catch { return {}; } }
function pluginNamesAt(root, depth = 0) {
  const out = [];
  let entries;
  try { entries = readdirSync(root, { withFileTypes: true }); } catch { return out; }
  for (const entry of entries.sort((a, b) => a.name.localeCompare(b.name))) {
    if (entry.name === "node_modules" || entry.name === ".git" || entry.name === "dist") continue;
    const path = join(root, entry.name);
    if (entry.isSymbolicLink()) continue;
    if (entry.isDirectory()) { if (depth < 3) out.push(...pluginNamesAt(path, depth + 1)); continue; }
    if (entry.name !== "plugin.json" || !entry.isFile()) continue;
    try { const name = JSON.parse(readFileSync(path, "utf8")).name; if (typeof name === "string" && name && !out.includes(name)) out.push(name); } catch {}
  }
  return out;
}
function installedSources() {
  const sources = join(dataDir, "plugin-sources");
  if (!existsSync(sources)) return [];
  return readdirSync(sources).sort().flatMap((name) => {
    const link = join(sources, name);
    try {
      if (!lstatSync(link).isSymbolicLink()) return [];
      const target = resolve(dirname(link), readlinkSync(link));
      return [{ name, link, target, names: pluginNamesAt(target) }];
    } catch { return []; }
  });
}
function sourceKey(source) {
  if (source === undefined) return "dir:/missing";
  return source.startsWith("git:") || source.startsWith("npm:") || source.startsWith("dir:") ? source : "dir:" + source;
}
if (args[0] === "--version" || args[0] === "version") { console.log(pkgVersion); process.exit(0); }
if (args[0] === "plugin" && args[1] === "check") {
  if (fixture.pluginCheckError) { console.log(JSON.stringify([{ level: "error", path: "plugin.ts", text: fixture.pluginCheckError }])); process.exit(1); }
  if (fixture.installedPluginCheckError && !String(args[2]).endsWith("plugin-repo")) { console.log(JSON.stringify([{ level: "error", path: "plugin.json", text: fixture.installedPluginCheckError }])); process.exit(1); }
  console.log("[]"); process.exit(0);
}
if (args[0] === "paths") {
  console.log(JSON.stringify({ config: dataDir, data: dataDir, state: dataDir, cache: join(dataDir, "cache"), plugins: [join(dataDir, "plugins")], log: join(dataDir, "logs/server.log"), sources: join(dataDir, "plugin-sources"), copies: join(dataDir, "plugin-copies") })); process.exit(0);
}
if (args[0] === "status") {
  if (!existsSync(dataDir) || !running()) { console.log("not running"); process.exit(1); }
  const saved = existsSync(join(dataDir, "fake-server.port")) ? readFileSync(join(dataDir, "fake-server.port"), "utf8").trim() : String(port);
  console.log("running"); console.log("  data directory  " + dataDir); console.log("  port            " + saved); console.log("  version         " + pkgVersion); process.exit(0);
}
if (args[0] === "start" || args[0] === "restart") {
  if (failWhen(fixture.failStart, "start")) process.exit(1);
  mkdirSync(dataDir, { recursive: true });
  if (fixture.mutateOnStart) {
    writeFileSync(join(dataDir, "migrated-by-candidate.txt"), pkgVersion + "\\n");
    try { const db = new DatabaseSync(join(dataDir, "server/store.sqlite")); db.exec("CREATE TABLE IF NOT EXISTS candidate_marks (id TEXT PRIMARY KEY, value TEXT); INSERT OR REPLACE INTO candidate_marks VALUES ('mark', '" + pkgVersion + "')"); db.close(); } catch {}
  }
  if (!running()) {
    writeFileSync(join(dataDir, "fake-server.port"), String(port));
    const code = 'const http=require("node:http");const fs=require("node:fs");const path=require("node:path");const d=process.argv[1],p=Number(process.argv[2]);const s=http.createServer((q,r)=>{r.writeHead(200);r.end("ok")});s.listen(p,"127.0.0.1",()=>fs.writeFileSync(path.join(d,"fake-server.pid"),String(process.pid)));process.on("SIGTERM",()=>{try{fs.rmSync(path.join(d,"fake-server.pid"),{force:true})}catch{};s.close(()=>process.exit(0));setTimeout(()=>process.exit(0),300)});';
    const child = spawn(process.execPath, ["-e", code, dataDir, String(port)], { detached: true, stdio: "ignore" });
    child.unref();
  }
  process.exit(0);
}
if (args[0] === "stop") {
  if (fixture.refuseStop) { console.log("not stopped"); process.exit(1); }
  if (running()) { const pid = Number(readFileSync(pidPath(), "utf8")); try { process.kill(pid, "SIGTERM"); } catch {} for (let i = 0; i < 60 && running(); i++) sleep(50); if (running()) { try { process.kill(pid, "SIGKILL"); } catch {} sleep(100); } try { rmSync(pidPath(), { force: true }); } catch {} console.log("stopped"); process.exit(0); }
  console.log("not running"); process.exit(1);
}
if (args[0] === "apply") { if (failWhen(fixture.failApply, "apply")) process.exit(1); console.log("applied"); process.exit(0); }
if (args[0] === "plugin" && args[1] === "list") {
  const refused = failWhen(fixture.refusePlugin, "list");
  const failedBuiltIn = fixture.failBuiltInPlugin === true || fixture.failBuiltInPlugin === "second";
  const known = switches();
  const sourcePlugins = installedSources().flatMap((source) => source.names);
  console.log(JSON.stringify({ v: 1, plugins: [
    { name: "rill.midi", title: "Midi Rill", state: refused ? "refused" : "loaded", switch: { kind: "free", on: known["rill.midi"] !== false, from: "default" } },
    ...(failedBuiltIn ? [{ name: "pi.prompt", title: "Prompt", state: "failed", switch: { kind: "free", on: true, from: "default" } }] : []),
    ...sourcePlugins.map((name) => ({ name, title: name, origin: "installed", state: fixture.failInstalledPlugin === name ? "failed" : "loaded", switch: { kind: "free", on: known[name] !== false, from: "app" } })),
  ] })); process.exit(0);
}
if (args[0] === "plugin" && args[1] === "sources") {
  const rows = installedSources().map((source) => ({ source: sourceKey(source.target), label: source.target, repository: source.name, plugins: source.names, pinned: false, state: { kind: "ready" } }));
  console.log(JSON.stringify({ v: 1, sources: rows })); process.exit(0);
}
if (args[0] === "plugin" && (args[1] === "on" || args[1] === "off")) {
  mkdirSync(dataDir, { recursive: true, mode: 0o700 });
  const names = args.slice(2).filter((value, index, list) => value !== "--only" && value !== "--dir" && list[index - 1] !== "--dir" && !value.startsWith("--"));
  const known = switches();
  for (const name of names) known[name] = args[1] === "on";
  writeFileSync(join(dataDir, "fake-switches.json"), JSON.stringify(known));
  for (const name of names) console.log(name + "  " + args[1]);
  console.log("server  server  reloaded"); console.log("web  web  reloaded"); process.exit(0);
}
if (args[0] === "plugin" && args[1] === "remove") {
  const wanted = args[2];
  const sources = installedSources();
  const match = sources.find((source) => source.name === wanted || source.target === wanted || sourceKey(source.target) === wanted || "dir:" + source.target === wanted);
  if (!match) { console.error("pi-roam: no such plugin source is listed"); process.exit(1); }
  rmSync(match.link, { force: true });
  console.log("removed " + wanted); process.exit(0);
}
if (args[0] === "plugin" && (args[1] === "update" || args[1] === "retry")) {
  console.log((args[1] === "update" ? "updated " : "retried ") + (args[2] ?? "all plugin sources")); process.exit(0);
}
if (args[0] === "plugin" && args[1] === "install") {
  if (fixture.failPluginInstallAt !== undefined) {
    const n = bump("plugin-install");
    if (n >= Number(fixture.failPluginInstallAt)) {
      mkdirSync(dataDir, { recursive: true, mode: 0o700 });
      writeFileSync(join(dataDir, "plugin-install-failed.marker"), "partial install\\n", { mode: 0o600 });
      console.error("synthetic plugin install failed");
      process.exit(1);
    }
  } else bump("plugin-install");
  const source = args[2];
  const target = resolve(source);
  if (!existsSync(target)) { console.error("pi-roam: plugin source not found: " + source); process.exit(1); }
  const sources = join(dataDir, "plugin-sources");
  mkdirSync(sources, { recursive: true, mode: 0o700 });
  const slug = target.split(/[\\/]/).filter(Boolean).pop().toLowerCase().replace(/[^a-z0-9]+/g, "-").slice(0, 12) || "plugin";
  let linkName = "dir-" + slug + "-installed00000";
  if (installedSources().some((entry) => entry.target === target)) { console.log(source + " is a plugin source already"); process.exit(0); }
  symlinkSync(target, join(sources, linkName));
  console.log("installed " + source);
  console.log("server  server  reloaded"); console.log("web  web  reloaded"); process.exit(0);
}
if (args[0] === "plugin") { console.log("ok"); process.exit(0); }
if (args[0] === "config") { console.log("{}"); process.exit(0); }
process.exit(0);
`

function sha256(value: string | Buffer) {
  return createHash("sha256").update(value).digest("hex");
}

function sri(buffer: Buffer) {
  return `sha512-${createHash("sha512").update(buffer).digest("base64")}`;
}

function writeFile(root: string, relative: string, content: string, mode = 0o644) {
  const path = join(root, relative);
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, content, { mode });
}

function bundleContent(version: string, bundle: string) {
  const tag = bundle === "dist/main.js" ? "M" : "W";
  const lines = [`const version = ${JSON.stringify(version)};\n`];
  for (let i = 0; i < 4; i += 1) {
    lines.push(`export const token${i} = "UPSTREAM_${tag}_${i}";\n`);
  }
  return lines.join("");
}

function upstreamContent(_path: string, version: string) {
  return [
    'export const policy = "upstream";',
    'export const helper = "helper";',
    'export const helperTwo = "helperTwo";',
    'export const helperThree = "helperThree";',
    `export const sourceVersion = ${JSON.stringify(version)};`,
  ].join("\n") + "\n";
}

function patchedContent(_path: string, version: string) {
  return upstreamContent(_path, version).replace('export const policy = "upstream";', 'export const policy = "patched";');
}

function newFileContent() {
  return 'export const discoveryPolicyVersion = "stable";\n';
}

function contractFiles(plugin: string, facet: string) {
  return `plugins/${plugin}/contract${facet ? `.${facet}` : ""}.ts`;
}

function writeOfficialPackage(root: string, version: string, options: {
  omitExport?: string;
  engines?: string;
  fixture?: Record<string, unknown>;
  brokenContract?: boolean;
  omitPlugin?: string;
  omitNative?: string;
} = {}) {
  const exportEntry = (path: string) => ({
    source: `./src/api/v1/${path}.ts`,
    types: `./dist/src/api/v1/${path}.d.ts`,
    import: `./dist/src/api/v1/${path}.js`,
  });
  const exportsMap: Record<string, unknown> = {
    "./v1": exportEntry("index"),
    "./v1/server": exportEntry("server"),
    "./v1/worker": exportEntry("worker"),
    "./v1/web": exportEntry("web"),
    "./v1/web/kit": exportEntry("web-kit"),
    "./v1/testing": exportEntry("testing"),
    "./v1/testing/component": exportEntry("testing-component"),
    "./v1/testing/register": exportEntry("testing-register"),
    "./tsconfig.plugin.json": "./config/tsconfig.plugin.json",
    "./biome.plugin.json": "./config/biome.plugin.json",
    "./v1/*": { source: "./plugins/*/contract.ts", types: "./dist/plugins/*/contract.d.ts", import: "./dist/plugins/*/contract.js" },
    "./v1/server/*": { source: "./plugins/*/contract.server.ts", types: "./dist/plugins/*/contract.server.d.ts", import: "./dist/plugins/*/contract.server.js" },
    "./v1/worker/*": { source: "./plugins/*/contract.worker.ts", types: "./dist/plugins/*/contract.worker.d.ts", import: "./dist/plugins/*/contract.worker.js" },
    "./v1/web/*": { source: "./plugins/*/contract.web.ts", types: "./dist/plugins/*/contract.web.d.ts", import: "./dist/plugins/*/contract.web.js" },
  };
  if (options.omitExport) delete exportsMap[options.omitExport];
  writeFile(root, "package.json", JSON.stringify({
    name: "@earendil-works/pi-roam",
    version,
    description: "Synthetic Pi Roam candidate",
    type: "module",
    bin: { "pi-roam": "dist/pi-roam.js" },
    exports: exportsMap,
    engines: { node: options.engines ?? ">=26.15.1" },
    dependencies: {},
  }, null, 2) + "\n");
  for (const path of ["index", "server", "worker", "web", "web-kit", "testing", "testing-component", "testing-register"]) {
    writeFile(root, `src/api/v1/${path}.ts`, "export {};\n");
    writeFile(root, `dist/src/api/v1/${path}.js`, "export {};\n");
  }
  writeFile(root, "dist/src/api/v1/index.d.ts", `export type SessionId = string;
export const SessionId: any;
export type PersonId = string;
export const PersonId: any;
export const Session: any;
export const Translations: any;
export const nul: any;
export const allow:any, constant:any, deny:any, int:any, opt:any, PI_WORKSPACE:any, method: any, obj: any, oneOf: any, Server: any, sessionOf:any, str: any, until:any, Workspace:any, withTicks:any;
export function contribute(host:any, name:string, register:(self:any)=>void):void;
export type PiRoamPrincipal = {kind:"person"; person:string} | {kind:"server"};
export type JsonValue = any;
export function union(values: any[]): any;
export function plugin(name: string): { remote(name:string, options:{ hostAddress?: (address:{ session:any })=>any; [key:string]:any }):any; preference<T = any>(name: string, options: any): any; table(name:string, options:any):any; local(name:string, options:any):any; id(short: string): string; messages(...args:any[]): any; app(...args:any[]): any };
export function defineFacet(fn: (host: { serve(contract:any, make:(params:any, principal:any, admitted:any, self:any)=>Record<string,(input:any,ctx:any)=>any>, options?:{ admit?:(params:any,principal:any,admitSelf:any)=>any }):void }, self: any) => any): any;
`);
  writeFile(root, "dist/src/api/v1/server.d.ts", "export const callerKey:any, People:any, RolePersons:any, SessionAccess:any, ServerRuntime:any, Things:any, OwnerAccess:any, admitOwner: any, makeWorkspace: any, openNodeSqliteDatabase: any; export function defineFacet(fn: (host: any, self: any) => any): any;\n");
  writeFile(root, "dist/src/api/v1/worker.d.ts", "export const ToolTask:any, GenerationTask:any, CompactionTask:any;\nexport const defineTask:any; export function chord(fn:(ctx:any)=>Promise<string>,context:any):Promise<string>; export function hook(task:any,hooks:{onRunEnd?:(end:any,api:{conversationId:string;entries(...args:any[]):Promise<{items:any[];next?:any}>},ctx:any)=>any;beforeTool?:(call:any,api:{conversationId:string;agent(ctx:any):Promise<any>;entries(...args:any[]):Promise<{items:{model?:{role:string;content:any[]}[]}[]}>},context:any)=>any;beforeRequest?:(req:{messages:any[]},api:{conversationId:string;agent(ctx:any):Promise<any>;entries(...args:any[]):Promise<{items:{id:number;model?:any[]}[]}>},ctx:any)=>any;beforeCompact?:(compaction:any,api:any,ctx:any)=>any}):any; export function defineExtension(value: any): any;\nexport function section(name: string, fn: (context: any) => any): any;\nexport function wrapSection(name: string, fn: (base: any) => { render: (input: any, context: any) => any }): any;\n");
  writeFile(root, "dist/src/api/v1/web.d.ts", "export function defineFacet(fn: (host: any, self: any) => any): any;\nexport const ErrorLine: any; export const appView: any; export const homePath: any;\nexport function useHeld(...args:any[]): any;\nexport function useLinkHref(...args:any[]): any;\nexport function useNarrowViewport(...args:any[]): any;\nexport function useAction(of?: any): { run(fn: (ctx: any) => any): Promise<any>; pending: boolean; error: any };\nexport function useLinks(): { href(options: any, to?: any): string; open(options: any, to?: any): void };\n");
  for (const path of ["web-kit", "testing", "testing-component", "testing-register"]) {
    const declaration = path === "web-kit" ? "export function useRoute(...args:any[]): any;\n" : "export {};\n";
    writeFile(root, `dist/src/api/v1/${path}.d.ts`, declaration);
  }
  writeFile(root, "config/tsconfig.plugin.json", JSON.stringify({
    compilerOptions: {
      strict: true, target: "ES2022", lib: ["ES2023", "DOM", "DOM.Iterable"], module: "NodeNext", moduleResolution: "NodeNext",
      jsx: "react-jsx", noEmit: true, allowImportingTsExtensions: true, verbatimModuleSyntax: true, erasableSyntaxOnly: true,
      skipLibCheck: true, types: ["node"],
    },
  }));
  writeFile(root, "config/biome.plugin.json", "{}");
  writeFile(root, "schemas/pi-roam-plugin.schema.json", "{}");
  writeFile(root, "dist/supervisor.js", "// synthetic supervisor\n");
  writeFile(root, "dist/main.js", bundleContent(version, "dist/main.js"));
  writeFile(root, "dist/worker.js", bundleContent(version, "dist/worker.js"));
  writeFile(root, "dist/pi-roam.js", FAKE_BIN, 0o755);
  for (const plugin of REQUIRED_PLUGINS) {
    if (options.omitPlugin === plugin) continue;
    writeFile(root, `plugins/${plugin}/plugin.json`, JSON.stringify({ name: `pi.${plugin}`, title: plugin, description: plugin, version: "1.0.0" }) + "\n");
  }
  if (options.omitNative) {
    rmSync(join(root, options.omitNative), { force: true });
  }
  const contracts: Record<string, string[]> = {
    preferences: ["contract.ts", "contract.server.ts", "contract.web.ts"],
    sessions: ["contract.ts"],
    harness: ["contract.ts", "contract.worker.ts"],
    coding: ["contract.ts", "contract.web.ts"],
    transcript: ["contract.ts", "contract.web.ts"],
  };
  for (const [plugin, files] of Object.entries(contracts)) {
    for (const name of files) {
      writeFile(root, `plugins/${plugin}/${name}`, "export {};\n");
      const facet = name.includes(".server.") ? "server" : name.includes(".worker.") ? "worker" : name.includes(".web.") ? "web" : "";
      const base = `dist/plugins/${plugin}/${name.replace(/\.ts$/, "")}`;
      writeFile(root, `${base}.js`, "export {};\n");
      let declaration = "export {};\n";
      if (plugin === "preferences" && !facet) declaration = "export const MyPreferences: any; export function readPreferenceValue<T = any>(preference: any, value: any): T;\n";
      if (plugin === "sessions" && !facet) declaration = "export const SessionWorkspace: any;\n";
      if (plugin === "preferences" && facet === "server" && !options.brokenContract) declaration = "export const Preferences: any;\n";
      if (plugin === "preferences" && facet === "web") declaration = "export function usePreference<T = any>(value: any): [T | null, (value: T | null, context?: any) => void];\n";
      if (plugin === "harness" && !facet) declaration = "export function saidParts(parts:any[],entry:any):any[]; export function inputAuthor(value:any):any; export function conversationId(value:any):string;";
      if (plugin === "harness" && facet === "worker") declaration = "export const HarnessPlugins: any; export const SessionHarness: any; export const SessionSettings: any; export function defineTool(tool:{[key:string]:any;execute:(input:any,api:any,context:any)=>any}):any;\n";
      if (plugin === "coding" && facet === "web") declaration = "export const CodingRailSections: any;\n";
      if (plugin === "transcript" && facet === "web") declaration = "export type ComposerButtonProps = { where: { session?: any } };\nexport function composerPart(self: any, part: any): any;\n";
      writeFile(root, `${base}.d.ts`, declaration);
    }
  }
  writeFile(root, "node_modules/@earendil-works/elanor-react/package.json", JSON.stringify({
    name: "@earendil-works/elanor-react", version: "0.1.0", type: "module",
    exports: { ".": { types: "./index.d.ts", default: "./index.js" } },
  }));
  writeFile(root, "node_modules/@earendil-works/elanor-react/index.d.ts", "export const IconButton: any;\nexport const Tooltip: { Root: any; Trigger: any; Portal: any; Positioner: any; Popup: any };\n");
  writeFile(root, "node_modules/@earendil-works/elanor-react/index.js", "export const IconButton = () => null;\nexport const Tooltip = {};\n");
  writeFile(root, "node_modules/@earendil-works/elanor-markdown/package.json", JSON.stringify({
    name: "@earendil-works/elanor-markdown", version: "0.1.0", type: "module",
    exports: { ".": { types: "./index.d.ts", default: "./index.js" }, "./react": { types: "./react.d.ts", default: "./react.js" } },
  }));
  writeFile(root, "node_modules/@earendil-works/elanor-markdown/index.d.ts", "export {};\n");
  writeFile(root, "node_modules/@earendil-works/elanor-markdown/index.js", "export {};\n");
  writeFile(root, "node_modules/@earendil-works/elanor-markdown/react.d.ts", "export const Markdown: any;\n");
  writeFile(root, "node_modules/@earendil-works/elanor-markdown/react.js", "export const Markdown = () => null;\n");
  writeFile(root, "node_modules/react/package.json", JSON.stringify({
    name: "react", version: "19.0.0", type: "module",
    exports: { ".": { types: "./index.d.ts", default: "./index.js" }, "./jsx-runtime": { types: "./jsx-runtime.d.ts", default: "./jsx-runtime.js" } },
  }));
  writeFile(root, "node_modules/react/index.d.ts", `export type CSSProperties = Record<string, any>;
export type ReactNode = any;
export type PointerEvent<T = any> = { preventDefault(): void; stopPropagation(): void; clientX: number; clientY: number; pointerId: number; currentTarget: T; target: any; button?: number };
export type WheelEvent<T = any> = { preventDefault(): void; deltaY: number; currentTarget: T; target: any; stopPropagation(): void };
export type MouseEvent<T = any> = { preventDefault(): void; stopPropagation(): void; currentTarget: T; target: any };
export type ChangeEvent<T = any> = { target: T; currentTarget: T };
export function useRef<T>(initial: T): { current: T };
export function useState<T>(initial?: T | (() => T)): [T, (value: T | ((previous: T) => T)) => void];
export function useEffect(effect: () => void | (() => void), deps?: readonly unknown[]): void;
export function useMemo<T>(factory: () => T, deps?: readonly unknown[]): T;
export function useCallback<T extends (...args: any[]) => any>(fn: T, deps?: readonly unknown[]): T;
`);
  writeFile(root, "node_modules/react/index.js", "export {};\n");
  writeFile(root, "node_modules/react/jsx-runtime.d.ts", `export namespace JSX {
  export type Element = any;
  export interface IntrinsicAttributes { key?: any; }
  export interface ElementChildrenAttribute { children: Record<string, never>; }
  export interface IntrinsicElements {
    [name: string]: { [key:string]:any; onToggle?:(event:any)=>void; onChange?:(event:any)=>void };
  }
}
export function jsx(type: any, props: any, key?: any): any;
export const jsxs: typeof jsx;
export const Fragment: any;
`);
  writeFile(root, "node_modules/react/jsx-runtime.js", "export function jsx() {}\nexport const jsxs = jsx;\nexport const Fragment = null;\n");
  writeFile(root, "node_modules/react-dom/package.json", JSON.stringify({
    name: "react-dom", version: "19.0.0", type: "module", exports: { ".": { types: "./index.d.ts", default: "./index.js" } },
  }));
  writeFile(root, "node_modules/react-dom/index.d.ts", "export {};\n");
  writeFile(root, "node_modules/react-dom/index.js", "export {};\n");
  for (const name of ["node", "react", "react-dom"]) {
    writeFile(root, `node_modules/@types/${name}/package.json`, JSON.stringify({ name: `@types/${name}`, version: "1.0.0", types: "index.d.ts" }));
    writeFile(root, `node_modules/@types/${name}/index.d.ts`, name === "node" ? "declare var process: any;\ndeclare var Buffer: any; declare module 'node:crypto'; declare module 'node:fs'; declare module 'node:path'; declare module 'node:os'; declare module 'node:child_process'; declare module 'node:util'; declare module 'node:url';\n" : "export {};\n");
  }
  for (const path of UPSTREAM_FILES) {
    writeFile(root, path, upstreamContent(path, version));
  }
  if (options.fixture) {
    writeFile(root, "fixture.json", JSON.stringify(options.fixture, null, 2) + "\n");
  }
}

function writeAdaptationRules(agentRoot: string, packageRoot: string) {
  const patchRoot = join(agentRoot, "patches/pi-roam/adaptation");
  const files: Record<string, unknown>[] = [];
  for (const bundle of ["dist/main.js", "dist/worker.js"]) {
    const tag = bundle === "dist/main.js" ? "M" : "W";
    const replacements = [];
    for (let i = 0; i < 4; i += 1) {
      replacements.push({ before: `UPSTREAM_${tag}_${i}`, after: `PATCHED_${tag}_${i}` });
    }
    files.push({ path: bundle, action: "replacements", replacements });
  }
  const newPath = "plugins/discovery-policy.ts";
  const newContent = newFileContent();
  writeFile(patchRoot, `files/${newPath}`, newContent);
  files.push({ path: newPath, action: "add", source: `files/${newPath}`, sha256: sha256(newContent) });
  for (const path of UPSTREAM_FILES) {
    const upstream = readFileSync(join(packageRoot, path), "utf8");
    const patchedSource = patchedContent(path, "1.12.0");
    assert.ok(upstream.startsWith('export const policy = "upstream";'));
    const diff = `--- a/${path}\n+++ b/${path}\n@@ -1,2 +1,2 @@\n-export const policy = "upstream";\n+export const policy = "patched";\n export const helper = "helper";\n`;
    const diffRel = `diffs/${path}.diff`;
    writeFile(patchRoot, diffRel, diff);
    files.push({ path, action: "diff", diff: diffRel, sha256: sha256(diff) });
    assert.ok(patchedSource.includes('export const policy = "patched";'));
  }
  writeFile(patchRoot, "rules.json", JSON.stringify({
    format: 1,
    package: "@earendil-works/pi-roam",
    reason: "synthetic version-independent upgrade fixture",
    files,
  }, null, 2) + "\n");
  return patchRoot;
}

function installOfficial(home: string, packageDir: string, version: string) {
  const prefix = join(home, ".local/share/rill-midi");
  const packageRoot = join(prefix, "lib/node_modules/@earendil-works/pi-roam");
  mkdirSync(dirname(packageRoot), { recursive: true });
  cpSync(packageDir, packageRoot, { recursive: true, verbatimSymlinks: true });
  mkdirSync(join(prefix, "bin"), { recursive: true });
  symlinkSync("../lib/node_modules/@earendil-works/pi-roam/dist/pi-roam.js", join(prefix, "bin/pi-roam"));
  return prefix;
}

function createProfile(home: string) {
  const root = join(home, ".rill");
  const data = join(root, "roam");
  mkdirSync(root, { recursive: true, mode: 0o700 });
  chmodSync(root, 0o700);
  mkdirSync(join(data, "home"), { recursive: true, mode: 0o700 });
  mkdirSync(join(data, "tmp"), { recursive: true, mode: 0o700 });
  mkdirSync(join(data, "server"), { recursive: true, mode: 0o700 });
  mkdirSync(join(data, "workers/session-1"), { recursive: true, mode: 0o700 });
  mkdirSync(join(root, "skills/status-report"), { recursive: true, mode: 0o700 });
  mkdirSync(join(root, ".roam.secrets-key-fixture"), { recursive: true, mode: 0o700 });
  chmodSync(data, 0o700);
  writeFileSync(join(data, ".rill-profile"), "", { mode: 0o600 });
  writeFileSync(join(data, "pi.json"), JSON.stringify({
    host: "127.0.0.1",
    plugins: { off: ["pi.shell-env", "pi.ssh", "pi.radius"] },
  }, null, 2) + "\n", { mode: 0o600 });
  const server = new DatabaseSync(join(data, "server/store.sqlite"));
  server.exec("CREATE TABLE sessions (id TEXT PRIMARY KEY, title TEXT); INSERT INTO sessions VALUES ('session-1', 'First'), ('session-2', 'Second'); CREATE TABLE settings (key TEXT PRIMARY KEY, value TEXT); INSERT INTO settings VALUES ('model', 'synthetic-model');");
  server.close();
  const worker = new DatabaseSync(join(data, "workers/session-1/store.sqlite"));
  worker.exec("CREATE TABLE messages (id INTEGER PRIMARY KEY, text TEXT); INSERT INTO messages VALUES (1, 'first message'), (2, 'second message');");
  worker.close();
  writeFileSync(join(data, "home/note.txt"), "persistent user note\n", { mode: 0o600 });
  writeFileSync(join(root, "skills/status-report/SKILL.md"), "---\nname: status-report\ndescription: Synthetic skill\n---\n\n# Status report\n", { mode: 0o600 });
  writeFileSync(join(root, ".roam.secrets-key-fixture/key"), "SYNTHETIC_VAULT_KEY_VALUE_0123456789\n", { mode: 0o600 });
  const plugin = join(data, "plugins/rill-midi");
  copyMidiPluginSource(plugin);
  writeFileSync(join(plugin, ".rill-plugin"), "", { mode: 0o600 });
  // Business records outside Roam and forbidden Pi profiles that must stay unchanged.
  writeFileSync(join(root, "runtime.sqlite"), "rilly-cli-runtime-record", { mode: 0o600 });
  writeFileSync(join(root, "auth.json"), "{\"provider\":\"synthetic\"}\n", { mode: 0o600 });
  mkdirSync(join(root, "sessions"), { recursive: true, mode: 0o700 });
  writeFileSync(join(root, "sessions/old.jsonl"), "{\"legacy\":true}\n", { mode: 0o600 });
  mkdirSync(join(home, ".pi"), { recursive: true, mode: 0o700 });
  writeFileSync(join(home, ".pi/settings.json"), "pi-bait", { mode: 0o600 });
  mkdirSync(join(home, ".config/pi"), { recursive: true, mode: 0o700 });
  writeFileSync(join(home, ".config/pi/mcp.json"), "config-pi-bait", { mode: 0o600 });
  const project = join(home, "project");
  mkdirSync(join(project, ".pi"), { recursive: true, mode: 0o700 });
  writeFileSync(join(project, ".pi/mcp.json"), "project-pi-bait", { mode: 0o600 });
  writeFileSync(join(project, "AGENTS.md"), "synthetic project rules\n", { mode: 0o600 });
  return { root, data, project };
}

function snapshotFiles(paths: string[]) {
  return Object.fromEntries(paths.map((path) => [path, readFileSync(path, "utf8")]));
}

async function createFixture(t: TestContext, options: { version?: string; fixture?: Record<string, unknown> } = {}) {
  const version = options.version ?? "1.12.0";
  const base = mkdtempSync(join(tmpdir(), "rill-upg-"));
  chmodSync(base, 0o700);
  const home = join(base, "home");
  mkdirSync(home, { mode: 0o700 });
  const agent = join(base, "agent");
  mkdirSync(join(agent, "packages/cli/src"), { recursive: true });
  copyFileSync(resolve("rill"), join(agent, "rill"));
  chmodSync(join(agent, "rill"), 0o755);
  for (const file of CLI_FILES) copyFileSync(resolve("packages/cli/src", file), join(agent, "packages/cli/src", file));
  symlinkSync(resolve("packages/midi"), join(agent, "packages/midi"));
  mkdirSync(join(agent, "docs"), { recursive: true });
  symlinkSync(resolve("docs/assets"), join(agent, "docs/assets"));
  symlinkSync(resolve("node_modules"), join(agent, "node_modules"));
  mkdirSync(join(base, "packages"), { recursive: true });
  symlinkSync(resolve("packages/midi"), join(base, "packages/midi"));
  mkdirSync(join(base, "docs"), { recursive: true });
  symlinkSync(resolve("docs/assets"), join(base, "docs/assets"));
  const oldPackage = join(base, "packages-src", version, "package");
  writeOfficialPackage(oldPackage, version, { fixture: options.fixture });
  installOfficial(home, oldPackage, version);
  writeAdaptationRules(agent, oldPackage);

  const tarballDir = join(base, "tarballs");
  mkdirSync(tarballDir, { recursive: true });
  let releaseCounter = 0;
  const serverPort = await reservePort();
  const serverCode = `const http=require("node:http");const fs=require("node:fs");const path=require("node:path");const port=Number(process.argv[1]);const dir=process.argv[2];const ready=process.argv[3];const server=http.createServer((req,res)=>{const name=path.basename(req.url||"");const file=path.join(dir,name);if(!fs.existsSync(file)){res.writeHead(404);res.end("missing");return;}const body=fs.readFileSync(file);res.writeHead(200,{"content-type":"application/octet-stream","content-length":String(body.byteLength)});res.end(body);});server.listen(port,"127.0.0.1",()=>fs.writeFileSync(ready,String(process.pid)));process.on("SIGTERM",()=>server.close(()=>process.exit(0)));`;
  const readyFile = join(base, "tarball-server.pid");
  const serverProcess = spawn(process.execPath, ["-e", serverCode, String(serverPort), tarballDir, readyFile], {
    detached: true, stdio: "ignore",
  });
  serverProcess.unref();
  for (let i = 0; i < 100 && !existsSync(readyFile); i += 1) {
    Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 20);
  }
  assert.equal(existsSync(readyFile), true, "tarball server did not start");
  const fakeBin = join(base, "bin");
  mkdirSync(fakeBin, { recursive: true });
  writeFileSync(join(fakeBin, "npm"), `#!/usr/bin/env node
const fs = require("node:fs");
const path = require("node:path");
const home = process.env.HOME;
const config = JSON.parse(fs.readFileSync(path.join(home, "fake-npm.json"), "utf8"));
const args = process.argv.slice(2);
if (args[0] === "view") { process.stdout.write(JSON.stringify(config.release)); process.exit(0); }
if (args[0] === "install") {
  if (config.installFail) { console.error("synthetic npm install failed"); process.exit(1); }
  const prefix = args[args.indexOf("--prefix") + 1];
  const pkgRoot = path.join(prefix, "lib/node_modules/@earendil-works/pi-roam");
  fs.mkdirSync(path.dirname(pkgRoot), { recursive: true });
  fs.cpSync(config.packageDir, pkgRoot, { recursive: true });
  if (config.tamper) fs.writeFileSync(path.join(pkgRoot, "dist/tampered.js"), "tampered");
  fs.mkdirSync(path.join(prefix, "bin"), { recursive: true });
  fs.symlinkSync("../lib/node_modules/@earendil-works/pi-roam/dist/pi-roam.js", path.join(prefix, "bin/pi-roam"));
  process.exit(0);
}
console.error("unexpected synthetic npm arguments: " + args.join(" "));
process.exit(1);
`, { mode: 0o755 });

  function setRelease(versionValue: string, packageDir: string, extra: {
    integrity?: string;
    engines?: string;
    installFail?: boolean;
    tamper?: boolean;
    omitExport?: string;
    brokenContract?: boolean;
    omitPlugin?: string;
    omitNative?: string;
    fixture?: Record<string, unknown>;
  } = {}) {
    releaseCounter += 1;
    const tarDir = join(base, "tar", String(releaseCounter));
    mkdirSync(tarDir, { recursive: true });
    cpSync(packageDir, join(tarDir, "package"), { recursive: true, verbatimSymlinks: true });
    const tgz = join(tarDir, "package.tgz");
    const tar = spawnSync("tar", ["-czf", tgz, "-C", tarDir, "package"], { encoding: "utf8" });
    assert.equal(tar.status, 0, tar.stderr);
    const buffer = readFileSync(tgz);
    const url = `/pkg-${releaseCounter}.tgz`;
    writeFileSync(join(tarballDir, `pkg-${releaseCounter}.tgz`), buffer);
    const metadata = {
      version: versionValue,
      engines: { node: extra.engines ?? ">=26.15.1" },
      bin: { "pi-roam": "dist/pi-roam.js" },
      exports: {},
      dependencies: {},
      "dist.integrity": extra.integrity ?? sri(buffer),
      "dist.tarball": `http://127.0.0.1:${serverPort}${url}`,
    };
    writeFileSync(join(home, "fake-npm.json"), JSON.stringify({
      release: metadata,
      packageDir,
      installFail: extra.installFail ?? false,
      tamper: extra.tamper ?? false,
    }));
  }

  function runWith(extra: NodeJS.ProcessEnv, ...args: string[]) {
    return spawnSync(join(agent, "rill"), ["midi", ...args], {
      cwd: join(home, "project"),
      encoding: "utf8",
      timeout: 120_000,
      env: { HOME: home, PATH: `${fakeBin}:${dirname(process.execPath)}:${process.env.PATH ?? "/usr/bin:/bin"}`, ...extra },
    });
  }
  function run(...args: string[]) {
    return runWith({}, ...args);
  }
  const profile = createProfile(home);
  const patch = run("patch", "apply");
  assert.equal(patch.status, 0, patch.stderr);

  async function startOld(port?: number) {
    const chosen = port ?? (await reservePort());
    const stagedBin = join(home, ".local/share/rill-midi-patched/bin/pi-roam");
    const started = spawnSync(stagedBin, ["start", "--dir", profile.data, "--port", String(chosen), "--host", "127.0.0.1"], {
      encoding: "utf8",
      env: { ...process.env, HOME: home, PATH: `${dirname(process.execPath)}:${process.env.PATH ?? "/usr/bin:/bin"}` },
    });
    assert.equal(started.status, 0, started.stderr);
    return chosen;
  }

  t.after(async () => {
    try {
      spawnSync(join(home, ".local/share/rill-midi-patched/bin/pi-roam"), ["stop", "--dir", profile.data, "--wait", "1"], {
        env: { ...process.env, HOME: home }, timeout: 10_000,
      });
    } catch {
      // Best effort cleanup of the synthetic server.
    }
    try {
      if (existsSync(readyFile)) process.kill(Number(readFileSync(readyFile, "utf8")), "SIGTERM");
    } catch {}
    rmSync(base, { recursive: true, force: true });
  });

  return {
    base, home, agent, profile, oldPackage, fakeBin, serverPort,
    run, runWith, setRelease, startOld,
  };
}

test("upgrade --check reports a same-version independent reinstall without changing the active install", async t => {
  const f = await createFixture(t);
  f.setRelease("1.12.0", f.oldPackage);
  const result = f.run("upgrade", "--check");
  assert.equal(result.status, 0, result.stdout + result.stderr);
  assert.match(result.stdout, /Latest npm release: 1\.12\.0/);
  assert.match(result.stdout, /No newer official release is published; 1\.12\.0 passed the independent reinstall check/);
  assert.match(result.stdout, /No cross-version migration was performed/);
  assert.match(result.stdout, /ok adaptation: 19 version-independent discovery rules applied/);
  assert.match(result.stdout, /ok rehearsal: Isolated start, plugin load and stop passed/);
  assert.equal(JSON.parse(readFileSync(join(f.home, ".local/share/rill-midi/lib/node_modules/@earendil-works/pi-roam/package.json"), "utf8")).version, "1.12.0");
  assert.equal(existsSync(join(f.home, ".rill/midi-upgrade/backups")), false);
});

test("upgrade switches versions, preserves data and vault key, and rollback restores them while preserving post-upgrade data", async t => {
  const f = await createFixture(t);
  const port = await f.startOld();
  const protectedFiles = [
    join(f.home, ".rill/runtime.sqlite"), join(f.home, ".rill/auth.json"), join(f.home, ".rill/sessions/old.jsonl"),
    join(f.profile.data, "home/note.txt"), join(f.home, ".rill/skills/status-report/SKILL.md"),
    join(f.home, ".pi/settings.json"), join(f.home, ".config/pi/mcp.json"), join(f.profile.project, ".pi/mcp.json"),
  ];
  const protectedBefore = snapshotFiles(protectedFiles);
  const keyBefore = readFileSync(join(f.home, ".rill/.roam.secrets-key-fixture/key"), "utf8");
  const candidate = join(f.base, "packages-src", "1.13.0/package");
  writeOfficialPackage(candidate, "1.13.0");
  f.setRelease("1.13.0", candidate);

  const check = f.run("upgrade", "--check");
  assert.equal(check.status, 0, check.stdout + check.stderr);
  assert.match(check.stdout, /Candidate @earendil-works\/pi-roam 1\.13\.0 passed compatibility checks/);

  const upgraded = f.run("upgrade");
  assert.equal(upgraded.status, 0, upgraded.stderr);
  assert.match(upgraded.stdout, /Upgraded @earendil-works\/pi-roam 1\.12\.0 to 1\.13\.0/);
  assert.doesNotMatch(upgraded.stdout + upgraded.stderr, /SYNTHETIC_VAULT_KEY_VALUE/);
  const stateAfterUpgrade = JSON.parse(readFileSync(join(f.home, ".rill/midi-upgrade/state.json"), "utf8"));
  assert.equal(stateAfterUpgrade.active.version, "1.13.0");
  assert.equal(stateAfterUpgrade.transaction, undefined);
  const backupId = stateAfterUpgrade.active.previousBackupId;
  const backupDir = join(f.home, ".rill/midi-upgrade/backups", backupId);
  const backup = verifyBackup(backupDir);
  assert.equal(backup.ok, true, backup.issues.join("; "));
  chmodSync(backupDir, 0o755);
  assert.equal(verifyBackup(backupDir).ok, false);
  assert.match(verifyBackup(backupDir).issues.join("; "), /Backup directory is not private/);
  chmodSync(backupDir, 0o700);
  assert.equal(verifyBackup(backupDir).ok, true);
  assert.equal(backup.manifest?.source.officialVersion, "1.12.0");
  assert.ok(backup.manifest?.databases.some((entry) => entry.path.endsWith("server/store.sqlite")));
  assert.ok(backup.manifest?.databases.some((entry) => entry.path.endsWith("workers/session-1/store.sqlite")));
  assert.deepEqual(backup.manifest?.source.vaultKeyNames, [".roam.secrets-key-fixture"]);
  assert.equal(readFileSync(join(backupDir, "vault/.roam.secrets-key-fixture/key"), "utf8"), keyBefore);
  assert.equal(lstatSync(join(backupDir, "vault/.roam.secrets-key-fixture")).mode & 0o077, 0);
  assert.equal(lstatSync(join(backupDir, "vault/.roam.secrets-key-fixture/key")).mode & 0o077, 0);
  assert.equal(JSON.parse(readFileSync(join(f.home, ".local/share/rill-midi/lib/node_modules/@earendil-works/pi-roam/package.json"), "utf8")).version, "1.13.0");
  assert.equal(JSON.parse(readFileSync(join(f.home, ".local/share/rill-midi-patched/lib/node_modules/@earendil-works/pi-roam/package.json"), "utf8")).version, "1.13.0");
  const server = new DatabaseSync(join(f.profile.data, "server/store.sqlite"));
  assert.equal((server.prepare("SELECT count(*) AS n FROM sessions").get() as { n: number }).n, 2);
  server.close();
  assert.equal(readFileSync(join(f.profile.data, "home/note.txt"), "utf8"), "persistent user note\n");

  // After the upgrade, the new version runs and writes a database marker and a persistent file.
  const health = spawnSync(join(f.home, ".local/share/rill-midi-patched/bin/pi-roam"), ["status", "--dir", f.profile.data], {
    encoding: "utf8", env: { ...process.env, HOME: f.home },
  });
  assert.equal(health.status, 0);
  assert.match(health.stdout, new RegExp(`port\\s+${port}\\b`));
  writeFileSync(join(f.profile.data, "home/post-upgrade.txt"), "written after upgrade\n", { mode: 0o600 });
  writeFileSync(join(f.home, ".rill/.roam.secrets-key-fixture/key"), "REPLACED_KEY_AFTER_UPGRADE\n", { mode: 0o600 });
  const modified = new DatabaseSync(join(f.profile.data, "server/store.sqlite"));
  modified.exec("CREATE TABLE post_upgrade_marks (id TEXT PRIMARY KEY); INSERT INTO post_upgrade_marks VALUES ('after');");
  modified.close();

  // A rollback that cannot stop the current service refuses to restore and leaves its transaction for retry.
  const activeFixtures = [
    join(f.home, ".local/share/rill-midi/lib/node_modules/@earendil-works/pi-roam/fixture.json"),
    join(f.home, ".local/share/rill-midi-patched/lib/node_modules/@earendil-works/pi-roam/fixture.json"),
  ];
  for (const path of activeFixtures) writeFileSync(path, JSON.stringify({ refuseStop: true }));
  const blockedRollback = f.run("rollback");
  assert.equal(blockedRollback.status, 1);
  assert.match(blockedRollback.stderr, /Midi Rill server did not stop/);
  const blockedState = JSON.parse(readFileSync(join(f.home, ".rill/midi-upgrade/state.json"), "utf8"));
  assert.equal(blockedState.transaction.kind, "rollback");
  assert.equal(blockedState.transaction.phase, "restoring");
  assert.equal(JSON.parse(readFileSync(activeFixtures[0], "utf8")).refuseStop, true);
  assert.equal(JSON.parse(readFileSync(join(f.home, ".local/share/rill-midi/lib/node_modules/@earendil-works/pi-roam/package.json"), "utf8")).version, "1.13.0");
  assert.equal(JSON.parse(readFileSync(join(f.home, ".local/share/rill-midi-patched/lib/node_modules/@earendil-works/pi-roam/package.json"), "utf8")).version, "1.13.0");
  const stillRunning = spawnSync(join(f.home, ".local/share/rill-midi-patched/bin/pi-roam"), ["status", "--dir", f.profile.data], {
    encoding: "utf8", env: { ...process.env, HOME: f.home },
  });
  assert.equal(stillRunning.status, 0);
  assert.match(stillRunning.stdout, new RegExp(`port\\s+${port}\\b`));
  assert.equal(existsSync(join(f.home, ".rill/midi-upgrade/archives")), false);
  const blockedStatus = f.run("status");
  assert.equal(blockedStatus.status, 1);
  assert.match(blockedStatus.stderr, /rollback \S+ is incomplete \(phase restoring\)/);
  for (const path of activeFixtures) rmSync(path);

  const rolledBack = f.run("rollback");
  assert.equal(rolledBack.status, 0, rolledBack.stderr);
  assert.match(rolledBack.stdout, /Rolled back @earendil-works\/pi-roam from 1\.13\.0 to 1\.12\.0/);
  const stateAfterRollback = JSON.parse(readFileSync(join(f.home, ".rill/midi-upgrade/state.json"), "utf8"));
  assert.equal(stateAfterRollback.active.version, "1.12.0");
  assert.equal(stateAfterRollback.transaction, undefined);
  assert.equal(JSON.parse(readFileSync(join(f.home, ".local/share/rill-midi/lib/node_modules/@earendil-works/pi-roam/package.json"), "utf8")).version, "1.12.0");
  assert.equal(readFileSync(join(f.home, ".rill/.roam.secrets-key-fixture/key"), "utf8"), keyBefore);
  assert.equal(existsSync(join(f.profile.data, "home/post-upgrade.txt")), false);
  assert.equal(existsSync(join(f.profile.data, "migrated-by-candidate.txt")), false);
  const restoredServer = new DatabaseSync(join(f.profile.data, "server/store.sqlite"));
  assert.equal((restoredServer.prepare("SELECT count(*) AS n FROM sessions").get() as { n: number }).n, 2);
  assert.equal(restoredServer.prepare("SELECT name FROM sqlite_master WHERE name='post_upgrade_marks'").all().length, 0);
  restoredServer.close();
  const archiveDir = stateAfterRollback.last.archive as string;
  assert.ok(existsSync(archiveDir));
  assert.equal(readFileSync(join(archiveDir, "profile/home/post-upgrade.txt"), "utf8"), "written after upgrade\n");
  assert.equal(readFileSync(join(archiveDir, "vault/.roam.secrets-key-fixture/key"), "utf8"), "REPLACED_KEY_AFTER_UPGRADE\n");
  const archiveDb = new DatabaseSync(join(archiveDir, "profile/server/store.sqlite"), { readOnly: true });
  assert.equal((archiveDb.prepare("SELECT count(*) AS n FROM post_upgrade_marks").get() as { n: number }).n, 1);
  archiveDb.close();
  const healthAfter = spawnSync(join(f.home, ".local/share/rill-midi-patched/bin/pi-roam"), ["status", "--dir", f.profile.data], {
    encoding: "utf8", env: { ...process.env, HOME: f.home },
  });
  assert.equal(healthAfter.status, 0);
  assert.match(healthAfter.stdout, new RegExp(`port\\s+${port}\\b`));
  assert.deepEqual(snapshotFiles(protectedFiles), protectedBefore);
  assert.equal(existsSync(join(f.profile.data, ".pi")), false);
  assert.equal(existsSync(join(f.profile.data, "home/.pi")), false);
});

function writeLock(home: string, pid: number, id = "interrupted-upgrade") {
  const dir = join(home, ".rill/midi-upgrade/lock");
  mkdirSync(dir, { recursive: true, mode: 0o700 });
  chmodSync(dir, 0o700);
  writeFileSync(join(dir, "owner.json"), JSON.stringify({ pid, id, kind: "upgrade", startedAt: new Date().toISOString() }), { mode: 0o600 });
}

function writeInterruptedState(home: string, tx: Record<string, unknown>, active?: Record<string, unknown>) {
  const dir = join(home, ".rill/midi-upgrade");
  mkdirSync(dir, { recursive: true, mode: 0o700 });
  writeFileSync(join(dir, "state.json"), JSON.stringify({ format: 1, ...(active ? { active } : {}), transaction: tx }, null, 2) + "\n", { mode: 0o600 });
}

test("candidate package, interface, patch and plugin incompatibilities are rejected without touching the active install", async t => {
  const f = await createFixture(t);
  const port = await f.startOld();
  const activeOfficial = join(f.home, ".local/share/rill-midi/lib/node_modules/@earendil-works/pi-roam/package.json");
  const rejectCheck = (version: string, packageDir: string, extra: Parameters<typeof f.setRelease>[2], pattern: RegExp) => {
    f.setRelease(version, packageDir, extra);
    const result = f.run("upgrade", "--check");
    assert.equal(result.status, 1, result.stdout + result.stderr);
    assert.match(result.stdout + result.stderr, pattern);
    assert.equal(JSON.parse(readFileSync(activeOfficial, "utf8")).version, "1.12.0");
    assert.equal(existsSync(join(f.home, ".rill/midi-upgrade/backups")), false);
    const status = spawnSync(join(f.home, ".local/share/rill-midi-patched/bin/pi-roam"), ["status", "--dir", f.profile.data], {
      encoding: "utf8", env: { ...process.env, HOME: f.home },
    });
    assert.equal(status.status, 0);
    assert.match(status.stdout, new RegExp(`port\\s+${port}\\b`));
  };

  const enginePkg = join(f.base, "packages-src", "1.13.0/package");
  writeOfficialPackage(enginePkg, "1.13.0", { engines: ">=99.0.0" });
  rejectCheck("1.13.0", enginePkg, { engines: ">=99.0.0" }, /FAILED node: Release 1\.13\.0 requires Node >=99\.0\.0/);

  const exportPkg = join(f.base, "packages-src", "1.13.1/package");
  writeOfficialPackage(exportPkg, "1.13.1", { omitExport: "./v1/web/kit" });
  rejectCheck("1.13.1", exportPkg, {}, /Candidate package exports \.\/v1\/web\/kit is missing/);

  const nativePkg = join(f.base, "packages-src", "1.13.2/package");
  writeOfficialPackage(nativePkg, "1.13.2", { omitPlugin: "backup" });
  rejectCheck("1.13.2", nativePkg, {}, /Candidate built-in plugin backup is missing/);

  const tamperPkg = join(f.base, "packages-src", "1.13.3/package");
  writeOfficialPackage(tamperPkg, "1.13.3");
  rejectCheck("1.13.3", tamperPkg, { tamper: true }, /Candidate package integrity check failed: installed package has an unexpected file: dist\/tampered\.js/);

  const sriPkg = join(f.base, "packages-src", "1.13.4/package");
  writeOfficialPackage(sriPkg, "1.13.4");
  rejectCheck("1.13.4", sriPkg, { integrity: "sha512-bad" }, /Tarball integrity mismatch for 1\.13\.4/);

  const contractPkg = join(f.base, "packages-src", "1.13.5/package");
  writeOfficialPackage(contractPkg, "1.13.5", { brokenContract: true });
  rejectCheck("1.13.5", contractPkg, {}, /Rill plugin does not type-check against release/);

  const pluginCheckPkg = join(f.base, "packages-src", "1.13.6/package");
  writeOfficialPackage(pluginCheckPkg, "1.13.6", { fixture: { pluginCheckError: "synthetic plugin rule failure" } });
  rejectCheck("1.13.6", pluginCheckPkg, {}, /Pi Roam plugin check: plugin\.ts: synthetic plugin rule failure/);

  const failedBuiltInPkg = join(f.base, "packages-src", "1.13.9/package");
  writeOfficialPackage(failedBuiltInPkg, "1.13.9", { fixture: { failBuiltInPlugin: true } });
  rejectCheck("1.13.9", failedBuiltInPkg, {}, /FAILED rehearsal: Plugin pi\.prompt failed to load in the rehearsal profile/);

  // Changed discovery context and a missing bundle replacement fail adaptation before switching.
  const contextPkg = join(f.base, "packages-src", "1.13.7/package");
  writeOfficialPackage(contextPkg, "1.13.7");
  const contextMutated = join(f.base, "packages-src", "1.13.7-mutated/package");
  cpSync(contextPkg, contextMutated, { recursive: true });
  writeFileSync(join(contextMutated, "plugins/files/complete.ts"), "export const changed = true;\n");
  rejectCheck("1.13.7", contextMutated, {}, /Adaptation for Pi Roam 1\.13\.7 failed at plugins\/files\/complete\.ts: adaptation diff hunk.*does not match the release source/s);

  const tokenPkg = join(f.base, "packages-src", "1.13.8/package");
  writeOfficialPackage(tokenPkg, "1.13.8");
  const tokenMutated = join(f.base, "packages-src", "1.13.8-mutated/package");
  cpSync(tokenPkg, tokenMutated, { recursive: true });
  writeFileSync(join(tokenMutated, "dist/main.js"), readFileSync(join(tokenMutated, "dist/main.js"), "utf8").replace("UPSTREAM_M_0", "CHANGED_TOKEN"));
  rejectCheck("1.13.8", tokenMutated, {}, /Adaptation for Pi Roam 1\.13\.8 failed at dist\/main\.js: replacement 1.*matched 0 times/);

  // A full upgrade command also refuses an adaptation conflict and keeps the running old service.
  f.setRelease("1.13.7", contextMutated);
  const rejected = f.run("upgrade");
  assert.equal(rejected.status, 1);
  assert.match(rejected.stderr, /Adaptation for Pi Roam 1\.13\.7 failed at plugins\/files\/complete\.ts/);
  const state = JSON.parse(readFileSync(join(f.home, ".rill/midi-upgrade/state.json"), "utf8"));
  assert.equal(state.transaction, undefined);
  assert.equal(state.last.status, "rejected");
  assert.equal(JSON.parse(readFileSync(activeOfficial, "utf8")).version, "1.12.0");
  const status = spawnSync(join(f.home, ".local/share/rill-midi-patched/bin/pi-roam"), ["status", "--dir", f.profile.data], {
    encoding: "utf8", env: { ...process.env, HOME: f.home },
  });
  assert.equal(status.status, 0);
});

test("plugin load and startup failures restore the old version automatically and preserve failed data", async t => {
  const f = await createFixture(t);
  const port = await f.startOld();
  const keyBefore = readFileSync(join(f.home, ".rill/.roam.secrets-key-fixture/key"), "utf8");
  const oldOfficial = join(f.home, ".local/share/rill-midi/lib/node_modules/@earendil-works/pi-roam/package.json");

  const rehearsalFailPkg = join(f.base, "packages-src", "1.13.0/package");
  writeOfficialPackage(rehearsalFailPkg, "1.13.0", { fixture: { refusePlugin: "always" } });
  f.setRelease("1.13.0", rehearsalFailPkg);
  const rehearsalResult = f.run("upgrade");
  assert.equal(rehearsalResult.status, 1);
  assert.match(rehearsalResult.stderr, /Rill plugin rill\.midi is not loaded in the rehearsal profile \(state refused\)/);
  assert.equal(JSON.parse(readFileSync(oldOfficial, "utf8")).version, "1.12.0");

  const startRehearsalPkg = join(f.base, "packages-src", "1.13.1/package");
  writeOfficialPackage(startRehearsalPkg, "1.13.1", { fixture: { failStart: "always" } });
  f.setRelease("1.13.1", startRehearsalPkg);
  const startRehearsal = f.run("upgrade", "--check");
  assert.equal(startRehearsal.status, 1);
  assert.match(startRehearsal.stdout, /FAILED rehearsal: Candidate server failed to start on a disposable profile/);

  const liveStartPkg = join(f.base, "packages-src", "1.13.2/package");
  writeOfficialPackage(liveStartPkg, "1.13.2", { fixture: { failStart: "second" } });
  f.setRelease("1.13.2", liveStartPkg);
  const liveStart = f.run("upgrade");
  assert.equal(liveStart.status, 1);
  assert.match(liveStart.stderr, /Midi Rill server failed to start on port \d+.*previous version 1\.12\.0 was restored/s);
  let state = JSON.parse(readFileSync(join(f.home, ".rill/midi-upgrade/state.json"), "utf8"));
  assert.equal(state.active.version, "1.12.0");
  assert.equal(state.transaction, undefined);
  assert.equal(state.last.status, "failed");
  assert.ok(existsSync(state.last.archive));
  assert.equal(JSON.parse(readFileSync(oldOfficial, "utf8")).version, "1.12.0");
  let status = spawnSync(join(f.home, ".local/share/rill-midi-patched/bin/pi-roam"), ["status", "--dir", f.profile.data], {
    encoding: "utf8", env: { ...process.env, HOME: f.home },
  });
  assert.equal(status.status, 0);
  assert.match(status.stdout, new RegExp(`port\\s+${port}\\b`));

  const migrateFailPkg = join(f.base, "packages-src", "1.13.3/package");
  writeOfficialPackage(migrateFailPkg, "1.13.3", { fixture: { mutateOnStart: true, refusePlugin: "second" } });
  f.setRelease("1.13.3", migrateFailPkg);
  const migrateFail = f.run("upgrade");
  assert.equal(migrateFail.status, 1);
  assert.match(migrateFail.stderr, /Rill plugin rill\.midi is not loaded after startup \(state refused\)/);
  assert.match(migrateFail.stderr, /previous version 1\.12\.0 was restored/);
  state = JSON.parse(readFileSync(join(f.home, ".rill/midi-upgrade/state.json"), "utf8"));
  assert.equal(state.active.version, "1.12.0");
  assert.equal(state.transaction, undefined);
  assert.ok(existsSync(state.last.archive));
  const archiveDir = state.last.archive as string;
  assert.equal(readFileSync(join(archiveDir, "profile/migrated-by-candidate.txt"), "utf8"), "1.13.3\n");
  const archiveDb = new DatabaseSync(join(archiveDir, "profile/server/store.sqlite"), { readOnly: true });
  assert.equal((archiveDb.prepare("SELECT value FROM candidate_marks WHERE id='mark'").get() as { value: string }).value, "1.13.3");
  archiveDb.close();
  assert.equal(existsSync(join(f.profile.data, "migrated-by-candidate.txt")), false);
  const liveDb = new DatabaseSync(join(f.profile.data, "server/store.sqlite"), { readOnly: true });
  assert.equal(liveDb.prepare("SELECT name FROM sqlite_master WHERE name='candidate_marks'").all().length, 0);
  assert.equal((liveDb.prepare("SELECT count(*) AS n FROM sessions").get() as { n: number }).n, 2);
  liveDb.close();
  assert.equal(readFileSync(join(f.home, ".rill/.roam.secrets-key-fixture/key"), "utf8"), keyBefore);
  status = spawnSync(join(f.home, ".local/share/rill-midi-patched/bin/pi-roam"), ["status", "--dir", f.profile.data], {
    encoding: "utf8", env: { ...process.env, HOME: f.home },
  });
  assert.equal(status.status, 0);
  assert.match(status.stdout, new RegExp(`port\\s+${port}\\b`));
  assert.equal(verifyBackup(join(f.home, ".rill/midi-upgrade/backups", state.last.backupId)).ok, true);
});


test("service start permission permits only the live operation during an incomplete transaction", t => {
  const home = mkdtempSync(join(tmpdir(), "rill-service-start-"));
  t.after(() => rmSync(home, { recursive: true, force: true }));
  const dir = join(home, ".rill/midi-upgrade");
  mkdirSync(dir, { recursive: true, mode: 0o700 });
  writeFileSync(join(dir, "state.json"), JSON.stringify({
    format: 1,
    transaction: {
      id: "upgrade-test", kind: "upgrade", phase: "verifying",
      fromVersion: "1.12.0", toVersion: "1.12.0", startedAt: new Date().toISOString(), pid: process.pid,
    },
  }), { mode: 0o600 });
  assert.throws(() => assertNoIncompleteUpgrade(home, { allowServiceStart: true }), /is incomplete/);
  const marker = join(dir, ".service-start");
  writeFileSync(marker, JSON.stringify({ pid: process.pid }), { mode: 0o600 });
  assert.doesNotThrow(() => assertNoIncompleteUpgrade(home, { allowServiceStart: true }));
  assert.throws(() => assertNoIncompleteUpgrade(home), /is incomplete/);
  writeFileSync(marker, JSON.stringify({ pid: 999999999 }), { mode: 0o600 });
  assert.throws(() => assertNoIncompleteUpgrade(home, { allowServiceStart: true }), /is incomplete/);
});

test("same-version reinstall upgrades independently and rolls back to the saved snapshot", async t => {
  const f = await createFixture(t);
  const port = await f.startOld();
  f.setRelease("1.12.0", f.oldPackage);
  const upgraded = f.run("upgrade");
  assert.equal(upgraded.status, 0, upgraded.stdout + upgraded.stderr);
  assert.match(upgraded.stdout, /Reinstalled and verified @earendil-works\/pi-roam 1\.12\.0/);
  assert.match(upgraded.stdout, /No newer official release is published, so no cross-version migration was performed/);
  const state = JSON.parse(readFileSync(join(f.home, ".rill/midi-upgrade/state.json"), "utf8"));
  assert.equal(state.active.version, "1.12.0");
  const backup = verifyBackup(join(f.home, ".rill/midi-upgrade/backups", state.active.previousBackupId));
  assert.equal(backup.ok, true);
  assert.equal(backup.manifest?.targetVersion, "1.12.0");
  writeFileSync(join(f.profile.data, "home/after-reinstall.txt"), "new data\n", { mode: 0o600 });
  const rolledBack = f.run("rollback");
  assert.equal(rolledBack.status, 0, rolledBack.stdout + rolledBack.stderr);
  assert.match(rolledBack.stdout, /Rolled back @earendil-works\/pi-roam from 1\.12\.0 to 1\.12\.0/);
  assert.equal(existsSync(join(f.profile.data, "home/after-reinstall.txt")), false);
  const archiveDir = JSON.parse(readFileSync(join(f.home, ".rill/midi-upgrade/state.json"), "utf8")).last.archive as string;
  assert.equal(readFileSync(join(archiveDir, "profile/home/after-reinstall.txt"), "utf8"), "new data\n");
  const status = spawnSync(join(f.home, ".local/share/rill-midi-patched/bin/pi-roam"), ["status", "--dir", f.profile.data], {
    encoding: "utf8", env: { ...process.env, HOME: f.home },
  });
  assert.equal(status.status, 0);
  assert.match(status.stdout, new RegExp(`port\\s+${port}\\b`));
});

test("rollback refuses tampered backups and incomplete transactions recover explicitly", async t => {
  // Concurrency: a live lock blocks check, upgrade and rollback.
  const lockFixture = await createFixture(t);
  writeLock(lockFixture.home, process.pid, "live-upgrade");
  for (const args of [["upgrade", "--check"], ["upgrade"], ["rollback"]]) {
    const blocked = lockFixture.run(...args);
    assert.equal(blocked.status, 1);
    assert.match(blocked.stderr, /Another Midi Rill upgrade is running/);
  }
  rmSync(join(lockFixture.home, ".rill/midi-upgrade/lock"), { recursive: true, force: true });

  // Interruption before the switch keeps the old version and clears only on rollback.
  const beforeFixture = await createFixture(t);
  const beforePort = await beforeFixture.startOld();
  writeLock(beforeFixture.home, 999999, "interrupted-before-switch");
  writeInterruptedState(beforeFixture.home, {
    id: "interrupted-before-switch", kind: "upgrade", phase: "stopped", fromVersion: "1.12.0", toVersion: "1.13.0",
    wasRunning: true, port: beforePort, startedAt: new Date().toISOString(), pid: 999999,
  });
  const blockedStart = beforeFixture.run("status");
  assert.equal(blockedStart.status, 1);
  assert.match(blockedStart.stderr, /incomplete \(phase stopped\).*rill midi rollback/s);
  const blockedCheck = beforeFixture.run("upgrade", "--check");
  assert.equal(blockedCheck.status, 1);
  assert.match(blockedCheck.stderr, /is incomplete/);
  const blockedUpgrade = beforeFixture.run("upgrade");
  assert.equal(blockedUpgrade.status, 1);
  assert.match(blockedUpgrade.stderr, /is incomplete/);
  const cleared = beforeFixture.run("rollback");
  assert.equal(cleared.status, 0, cleared.stdout + cleared.stderr);
  assert.match(cleared.stdout, /was cleared before the switch; the previous version 1\.12\.0 is intact/);
  const afterClear = JSON.parse(readFileSync(join(beforeFixture.home, ".rill/midi-upgrade/state.json"), "utf8"));
  assert.equal(afterClear.transaction, undefined);
  assert.equal(JSON.parse(readFileSync(join(beforeFixture.home, ".local/share/rill-midi/lib/node_modules/@earendil-works/pi-roam/package.json"), "utf8")).version, "1.12.0");
  assert.equal(beforeFixture.run("status").status, 0);

  // Interruption after the switch and backup tampering are recovered or refused explicitly.
  const afterFixture = await createFixture(t);
  const afterPort = await afterFixture.startOld();
  const candidate = join(afterFixture.base, "packages-src", "1.14.0/package");
  writeOfficialPackage(candidate, "1.14.0");
  afterFixture.setRelease("1.14.0", candidate);
  const upgraded = afterFixture.run("upgrade");
  assert.equal(upgraded.status, 0, upgraded.stdout + upgraded.stderr);
  let state = JSON.parse(readFileSync(join(afterFixture.home, ".rill/midi-upgrade/state.json"), "utf8"));
  const backupId = state.active.previousBackupId;
  // Tamper with a backed-up file and with the database snapshot.
  const backupDir = join(afterFixture.home, ".rill/midi-upgrade/backups", backupId);
  const notePath = join(backupDir, "profile/home/note.txt");
  const originalNote = readFileSync(notePath, "utf8");
  writeFileSync(notePath, "tampered\n");
  const tamperedNote = verifyBackup(backupDir);
  assert.equal(tamperedNote.ok, false);
  assert.match(tamperedNote.issues.join("; "), /Backup checksum mismatch: profile\/home\/note\.txt/);
  const refusedRollback = afterFixture.run("rollback");
  assert.equal(refusedRollback.status, 1);
  assert.match(refusedRollback.stderr, /Backup verification failed.*Backup checksum mismatch: profile\/home\/note\.txt/);
  assert.equal(JSON.parse(readFileSync(join(afterFixture.home, ".local/share/rill-midi/lib/node_modules/@earendil-works/pi-roam/package.json"), "utf8")).version, "1.14.0");
  assert.equal(spawnSync(join(afterFixture.home, ".local/share/rill-midi-patched/bin/pi-roam"), ["status", "--dir", afterFixture.profile.data], { encoding: "utf8", env: { ...process.env, HOME: afterFixture.home } }).status, 0);
  writeFileSync(notePath, originalNote);
  const dbSnapshot = join(backupDir, "profile/server/store.sqlite");
  writeFileSync(dbSnapshot, "not a sqlite database");
  const manifestPath = join(backupDir, "manifest.json");
  const manifest = JSON.parse(readFileSync(manifestPath, "utf8"));
  const entry = manifest.files.find((file: { path: string }) => file.path === "profile/server/store.sqlite");
  entry.sha256 = sha256(readFileSync(dbSnapshot));
  entry.size = lstatSync(dbSnapshot).size;
  writeFileSync(manifestPath, JSON.stringify(manifest, null, 2) + "\n");
  const brokenDb = verifyBackup(backupDir);
  assert.equal(brokenDb.ok, false);
  assert.match(brokenDb.issues.join("; "), /Database integrity_check failed|Database snapshot could not be opened/);
  const dbRollback = afterFixture.run("rollback");
  assert.equal(dbRollback.status, 1);
  assert.match(dbRollback.stderr, /Backup verification failed.*(integrity_check|could not be opened)/s);

  // Simulate interruption after the switch, with a stale lock and a matching backup record.
  writeFileSync(join(afterFixture.profile.data, "home/post-upgrade.txt"), "after switch\n", { mode: 0o600 });
  writeLock(afterFixture.home, 999999, "interrupted-after-switch");
  writeInterruptedState(afterFixture.home, {
    id: "interrupted-after-switch", kind: "upgrade", phase: "switched", fromVersion: "1.12.0", toVersion: "1.14.0",
    backupId, wasRunning: true, port: afterPort, startedAt: new Date().toISOString(), pid: 999999,
  }, state.active);
  const interruptedStatus = afterFixture.run("status");
  assert.equal(interruptedStatus.status, 1);
  assert.match(interruptedStatus.stderr, /incomplete \(phase switched\)/);
  // Restore the database snapshot to a valid copy for the recovery rollback.
  const backupDb = join(backupDir, "profile/server/store.sqlite");
  const validBackup = join(afterFixture.base, "valid-server.sqlite");
  const validDb = new DatabaseSync(validBackup);
  validDb.exec("CREATE TABLE sessions (id TEXT PRIMARY KEY, title TEXT); INSERT INTO sessions VALUES ('session-1', 'First'), ('session-2', 'Second');");
  validDb.close();
  cpSync(validBackup, backupDb);
  chmodSync(backupDb, 0o600);
  const refreshed = JSON.parse(readFileSync(manifestPath, "utf8"));
  const refreshedEntry = refreshed.files.find((file: { path: string }) => file.path === "profile/server/store.sqlite");
  refreshedEntry.sha256 = sha256(readFileSync(backupDb));
  refreshedEntry.size = lstatSync(backupDb).size;
  writeFileSync(manifestPath, JSON.stringify(refreshed, null, 2) + "\n");
  const recovered = afterFixture.run("rollback");
  assert.equal(recovered.status, 0, recovered.stdout + recovered.stderr);
  assert.match(recovered.stdout, /Rolled back @earendil-works\/pi-roam from 1\.14\.0 to 1\.12\.0 using backup/);
  state = JSON.parse(readFileSync(join(afterFixture.home, ".rill/midi-upgrade/state.json"), "utf8"));
  assert.equal(state.active.version, "1.12.0");
  assert.equal(state.transaction, undefined);
  assert.equal(existsSync(join(afterFixture.profile.data, "home/post-upgrade.txt")), false);
  const archiveDir = state.last.archive as string;
  assert.equal(readFileSync(join(archiveDir, "profile/home/post-upgrade.txt"), "utf8"), "after switch\n");
  const statusAfter = spawnSync(join(afterFixture.home, ".local/share/rill-midi-patched/bin/pi-roam"), ["status", "--dir", afterFixture.profile.data], {
    encoding: "utf8", env: { ...process.env, HOME: afterFixture.home },
  });
  assert.equal(statusAfter.status, 0);
  assert.match(statusAfter.stdout, new RegExp(`port\\s+${afterPort}\\b`));
});

test("native plugin sources migrate the legacy registry and stay compatible, backed up and restorable through upgrades", async t => {
  const f = await createFixture(t);
  const port = await f.startOld();
  const runtimeBefore = readFileSync(join(f.home, ".rill/runtime.sqlite"), "utf8");
  const legacySessionBefore = readFileSync(join(f.home, ".rill/sessions/old.jsonl"), "utf8");
  const pluginDir = join(f.base, "installed-plugin");
  writeFile(pluginDir, "plugin.json", JSON.stringify({ name: "example.installed", version: "1.0.0", requires: ["pi.harness"] }) + "\n", 0o600);
  writeFile(pluginDir, "package.json", JSON.stringify({ name: "example-installed", version: "1.0.0", peerDependencies: { "@earendil-works/pi-roam": "*" } }) + "\n", 0o600);
  writeFile(pluginDir, "index.ts", "export const value: number = 1;\n", 0o600);

  const installed = f.run("plugin", "install", pluginDir, "--yes");
  assert.equal(installed.status, 0, installed.stderr + installed.stdout);
  assert.match(installed.stdout, /installed /);
  const listed = JSON.parse(f.run("plugin", "list", "--json").stdout) as { plugins: { name: string; state?: string; switch?: { on?: boolean } }[] };
  assert.equal(listed.plugins.find((plugin) => plugin.name === "example.installed")?.state, "loaded");
  assert.equal(listed.plugins.find((plugin) => plugin.name === "rill.midi")?.state, "loaded");
  const sources = JSON.parse(f.run("plugin", "sources", "--json").stdout) as { sources: { repository: string; plugins: string[] }[] };
  assert.deepEqual(sources.sources[0].plugins, ["example.installed"]);
  const linkName = sources.sources[0].repository;

  assert.equal(f.run("plugin", "off", "example.installed").status, 0);
  let afterSwitch = JSON.parse(f.run("plugin", "list", "--json").stdout) as { plugins: { name: string; switch?: { on?: boolean } }[] };
  assert.equal(afterSwitch.plugins.find((plugin) => plugin.name === "example.installed")?.switch?.on, false);
  assert.equal(afterSwitch.plugins.find((plugin) => plugin.name === "rill.midi")?.switch?.on, true);
  assert.equal(f.run("plugin", "on", "example.installed").status, 0);
  assert.equal(f.run("plugin", "update", "example.installed").status, 0);
  assert.equal(f.run("plugin", "retry", "example.installed").status, 0);

  const legacy = { format: 1, plugins: [{ link: linkName }] };
  writeFileSync(join(f.profile.data, ".rill-managed-plugins.json"), JSON.stringify(legacy, null, 2) + "\n", { mode: 0o600 });
  assert.equal(f.run("plugin", "list").status, 0);
  assert.equal(existsSync(join(f.profile.data, ".rill-managed-plugins.json")), false);
  assert.deepEqual(JSON.parse(readFileSync(join(f.profile.data, ".rill-managed-plugins.migrated.json"), "utf8")), legacy);

  f.setRelease("1.12.0", f.oldPackage);
  const check = f.run("upgrade", "--check");
  assert.equal(check.status, 0, check.stdout + check.stderr);
  assert.match(check.stdout, /ok plugin: Rill plugin and 1 installed plugin source check\(s\) pass/);
  assert.match(check.stdout, /ok rehearsal: Isolated start, plugin load and stop passed \(rill\.midi, example\.installed\)/);

  const upgraded = f.run("upgrade");
  assert.equal(upgraded.status, 0, upgraded.stdout + upgraded.stderr);
  const state = JSON.parse(readFileSync(join(f.home, ".rill/midi-upgrade/state.json"), "utf8"));
  const backup = verifyBackup(join(f.home, ".rill/midi-upgrade/backups", state.active.previousBackupId));
  assert.equal(backup.ok, true, backup.issues.join("; "));
  assert.equal(backup.manifest?.source.pluginSources?.some((source) => source.link === linkName && source.kind === "external"), true);

  const rolledBack = f.run("rollback");
  assert.equal(rolledBack.status, 0, rolledBack.stdout + rolledBack.stderr);
  const afterRollback = JSON.parse(f.run("plugin", "list", "--json").stdout) as { plugins: { name: string; state?: string }[] };
  assert.equal(afterRollback.plugins.find((plugin) => plugin.name === "example.installed")?.state, "loaded");
  assert.equal(readFileSync(join(f.home, ".rill/runtime.sqlite"), "utf8"), runtimeBefore);
  assert.equal(readFileSync(join(f.home, ".rill/sessions/old.jsonl"), "utf8"), legacySessionBefore);
  const status = spawnSync(join(f.home, ".local/share/rill-midi-patched/bin/pi-roam"), ["status", "--dir", f.profile.data], {
    encoding: "utf8", env: { ...process.env, HOME: f.home },
  });
  assert.equal(status.status, 0);
  assert.match(status.stdout, new RegExp(`port\\s+${port}\\b`));

  const incompatiblePkg = join(f.base, "packages-src", "1.12.0-incompatible/package");
  cpSync(f.oldPackage, incompatiblePkg, { recursive: true });
  writeFileSync(join(incompatiblePkg, "fixture.json"), JSON.stringify({ installedPluginCheckError: "installed plugin is incompatible" }, null, 2) + "\n");
  f.setRelease("1.12.0", incompatiblePkg);
  const incompatible = f.run("upgrade", "--check");
  assert.equal(incompatible.status, 1);
  assert.match(incompatible.stdout + incompatible.stderr, /installed plugin is incompatible/);
  assert.equal(JSON.parse(readFileSync(join(f.home, ".local/share/rill-midi/lib/node_modules/@earendil-works/pi-roam/package.json"), "utf8")).version, "1.12.0");
  assert.equal(f.run("plugin", "remove", linkName).status, 0);
  const removed = JSON.parse(f.run("plugin", "list", "--json").stdout) as { plugins: { name: string }[] };
  assert.equal(removed.plugins.some((plugin) => plugin.name === "example.installed"), false);
});
