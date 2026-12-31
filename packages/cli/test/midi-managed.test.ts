import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import {
  chmodSync,
  existsSync,
  linkSync,
  lstatSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readlinkSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { test } from "node:test";
import { createBackupSnapshot, restoreBackup, verifyBackup } from "../src/midi-backup.ts";
import {
  LEGACY_REGISTRY_FILE,
  MIGRATED_LEGACY_REGISTRY_FILE,
  migrateLegacyPluginRegistry,
  readInstalledPluginSources,
} from "../src/midi-managed.ts";
import { applyRoamPatch } from "../src/midi-patch.ts";
import { checkTree } from "../src/midi-profile.ts";

function privateDir(path: string) {
  mkdirSync(path, { recursive: true, mode: 0o700 });
  chmodSync(path, 0o700);
}

function writePrivate(path: string, content: string) {
  mkdirSync(dirname(path), { recursive: true, mode: 0o700 });
  writeFileSync(path, content, { mode: 0o600 });
}

function writePluginManifest(dir: string, name: string, version = "0.2.0") {
  writePrivate(join(dir, "plugin.json"), JSON.stringify({ name, version, requires: ["pi.harness"] }) + "\n");
  writePrivate(join(dir, "package.json"), JSON.stringify({ name: name.replaceAll(".", "-"), version }) + "\n");
}

function installMinimalProgram(home: string) {
  const prefix = join(home, ".local/share/rill-midi");
  const packageRoot = join(prefix, "lib/node_modules/@earendil-works/pi-roam");
  const entry = join(packageRoot, "dist/pi-roam.js");
  mkdirSync(dirname(entry), { recursive: true });
  mkdirSync(join(prefix, "bin"), { recursive: true });
  symlinkSync("../lib/node_modules/@earendil-works/pi-roam/dist/pi-roam.js", join(prefix, "bin/pi-roam"));
  writeFileSync(entry, "#!/usr/bin/env node\n", { mode: 0o700 });
  writeFileSync(join(packageRoot, "package.json"), JSON.stringify({ name: "@earendil-works/pi-roam", version: "1.2.3" }));
  const rules = join(home, "rules");
  const added = "export const policy = true;\n";
  mkdirSync(join(rules, "files/plugins"), { recursive: true });
  writeFileSync(join(rules, "files/plugins/discovery-policy.ts"), added);
  writeFileSync(join(rules, "rules.json"), JSON.stringify({
    format: 1,
    package: "@earendil-works/pi-roam",
    files: [{
      path: "plugins/discovery-policy.ts",
      action: "add",
      source: "files/plugins/discovery-policy.ts",
      sha256: createHash("sha256").update(added).digest("hex"),
    }],
  }));
  applyRoamPatch({ home, patchRoot: rules });
}

function makeNativeProfile() {
  const base = mkdtempSync(join(tmpdir(), "rill-native-plugins-"));
  chmodSync(base, 0o700);
  const home = join(base, "home");
  privateDir(home);
  privateDir(join(home, ".rill"));
  privateDir(join(home, ".rill/skills"));
  const data = join(home, ".rill/roam");
  privateDir(data);
  privateDir(join(data, "home"));
  privateDir(join(data, "tmp"));
  privateDir(join(data, "plugin-sources"));
  privateDir(join(data, "plugin-copies"));
  writePrivate(join(data, ".rill-profile"), "");
  writePrivate(join(data, "pi.json"), JSON.stringify({ host: "127.0.0.1", plugins: { off: ["pi.shell-env", "pi.ssh", "pi.radius"] } }, null, 2) + "\n");
  mkdirSync(join(data, "server"), { recursive: true, mode: 0o700 });
  const server = new DatabaseSync(join(data, "server/store.sqlite"));
  server.exec("CREATE TABLE switches (plugin TEXT PRIMARY KEY, on_state INTEGER); INSERT INTO switches VALUES ('example.one', 1), ('example.two', 0);");
  server.close();

  const copyId = "01a2c629-2e8b-773b-a224-2c7d962960fc";
  const copyDir = join(data, "plugin-copies", copyId);
  privateDir(copyDir);
  writePrivate(join(copyDir, ".pi-roam-copy"), JSON.stringify({ source: "git:github.com/example/plugins", createdAt: 1 }) + "\n");
  writePrivate(join(copyDir, "copy.json"), JSON.stringify({
    source: "git:github.com/example/plugins",
    request: "git:https://github.com/example/plugins@HEAD",
    artifact: { kind: "git", url: "https://github.com/example/plugins", ref: { kind: "head" }, commit: "0123456789abcdef0123456789abcdef01234567" },
    deps: "installed",
    provisional: false,
    loadFailed: false,
  }) + "\n");
  const packageDir = join(copyDir, "package");
  privateDir(join(packageDir, "plugins/one"));
  privateDir(join(packageDir, "plugins/two"));
  writePluginManifest(join(packageDir, "plugins/one"), "example.one");
  writePluginManifest(join(packageDir, "plugins/two"), "example.two");
  privateDir(join(packageDir, "node_modules/.bin"));
  privateDir(join(packageDir, "node_modules/tool/bin"));
  writePrivate(join(packageDir, "node_modules/tool/bin/run.js"), "console.log('tool');\n");
  symlinkSync("../tool/bin/run.js", join(packageDir, "node_modules/.bin/tool"));
  const internalLink = join(data, "plugin-sources", "git-plugins-aaaaaaaaaaaaa");
  symlinkSync(packageDir, internalLink);

  const externalFolder = join(base, "local-plugin");
  privateDir(externalFolder);
  writePluginManifest(externalFolder, "local.one", "1.0.0");
  writePrivate(join(externalFolder, "README.md"), "external folder stays outside the profile\n");
  const externalLink = join(data, "plugin-sources", "dir-local-bbbbbbbbbbbbb");
  symlinkSync(externalFolder, externalLink);

  const legacy = {
    format: 1,
    plugins: [{
      id: "example",
      pluginName: "example.one",
      packageName: "example-one",
      version: "0.2.0",
      source: "git:github.com/example/plugins",
      request: "git:https://github.com/example/plugins@HEAD",
      commit: "0123456789abcdef0123456789abcdef01234567",
      url: "https://github.com/example/plugins",
      license: "MIT",
      link: "git-plugins-aaaaaaaaaaaaa",
      copy: copyId,
      installedAt: "2026-12-30T00:00:00.000Z",
    }],
  };
  writePrivate(join(data, LEGACY_REGISTRY_FILE), JSON.stringify(legacy, null, 2) + "\n");
  return { base, home, data, packageDir, internalLink, externalFolder, externalLink, legacy };
}

test("profile validation accepts native plugin links and package-manager links while refusing forbidden entries", t => {
  const layout = makeNativeProfile();
  t.after(() => rmSync(layout.base, { recursive: true, force: true }));
  checkTree(layout.data, { profileData: true });
  const sources = readInstalledPluginSources(layout.data);
  assert.equal(sources.length, 2);
  const internal = sources.find((source) => source.name === "git-plugins-aaaaaaaaaaaaa");
  assert.equal(internal?.internal, true);
  assert.deepEqual(internal?.pluginNames.sort(), ["example.one", "example.two"]);
  const external = sources.find((source) => source.name === "dir-local-bbbbbbbbbbbbb");
  assert.equal(external?.internal, false);
  assert.equal(external?.target, layout.externalFolder);

  privateDir(join(layout.data, ".pi"));
  assert.throws(() => checkTree(layout.data, { profileData: true }), /Unsafe Roam profile entry/);
  rmSync(join(layout.data, ".pi"), { recursive: true, force: true });
  writePrivate(join(layout.data, "server/escape"), "x\n");
  symlinkSync("/etc/hostname", join(layout.data, "server/link"));
  assert.throws(() => checkTree(layout.data, { profileData: true }), /Unsafe Roam profile entry/);
  rmSync(join(layout.data, "server/link"));
  writeFileSync(join(layout.base, "outside"), "x\n");
  linkSync(join(layout.base, "outside"), join(layout.data, "server/hard"));
  assert.throws(() => checkTree(layout.data, { profileData: true }), /Unsafe Roam profile entry/);
  rmSync(join(layout.data, "server/hard"));
  writePrivate(join(layout.data, "plugin-sources/not-a-link"), "x\n");
  assert.throws(() => checkTree(layout.data, { profileData: true }), /Unsafe Roam profile entry/);
  rmSync(join(layout.data, "plugin-sources/not-a-link"));
  checkTree(layout.data, { profileData: true });
});

test("installed plugin sources read native package chord.plugins manifests", t => {
  const base = mkdtempSync(join(tmpdir(), "rill-native-package-"));
  chmodSync(base, 0o700);
  t.after(() => rmSync(base, { recursive: true, force: true }));
  const data = join(base, "roam");
  privateDir(data);
  privateDir(join(data, "plugin-sources"));
  privateDir(join(data, "plugin-copies"));
  const packageDir = join(data, "plugin-copies/npm-package/package");
  privateDir(join(packageDir, "dist/pc/example"));
  writePrivate(join(packageDir, "package.json"), JSON.stringify({
    name: "example-package",
    version: "1.0.0",
    chord: { plugins: ["dist/pc/example", "../outside"] },
  }) + "\n");
  writePrivate(join(packageDir, "dist/pc/example/plugin.json"), JSON.stringify({
    name: "example.native",
    version: "1.0.0",
  }) + "\n");
  writePrivate(join(data, "plugin-copies/npm-package/outside/plugin.json"), JSON.stringify({ name: "example.outside" }) + "\n");
  symlinkSync(packageDir, join(data, "plugin-sources/npm-example"));
  const sources = readInstalledPluginSources(data);
  assert.equal(sources.length, 1);
  assert.deepEqual(sources[0].pluginNames, ["example.native"]);
});

test("legacy managed plugin registry migrates only when native source links exist", t => {
  const layout = makeNativeProfile();
  t.after(() => rmSync(layout.base, { recursive: true, force: true }));
  assert.equal(migrateLegacyPluginRegistry(layout.data), true);
  assert.equal(existsSync(join(layout.data, LEGACY_REGISTRY_FILE)), false);
  assert.deepEqual(JSON.parse(readFileSync(join(layout.data, MIGRATED_LEGACY_REGISTRY_FILE), "utf8")), layout.legacy);
  assert.ok(lstatSync(layout.packageDir).isDirectory());
  assert.equal(JSON.parse(readFileSync(join(layout.data, "pi.json"), "utf8")).plugins.off.includes("pi.shell-env"), true);

  const missing = mkdtempSync(join(tmpdir(), "rill-legacy-missing-"));
  t.after(() => rmSync(missing, { recursive: true, force: true }));
  privateDir(join(missing, "plugin-sources"));
  const legacy = { format: 1, plugins: [{ link: "git-absent-ccccccccccccc" }] };
  writePrivate(join(missing, LEGACY_REGISTRY_FILE), JSON.stringify(legacy));
  assert.equal(migrateLegacyPluginRegistry(missing), false);
  assert.equal(existsSync(join(missing, LEGACY_REGISTRY_FILE)), true);
  assert.equal(existsSync(join(missing, MIGRATED_LEGACY_REGISTRY_FILE)), false);
});

test("backup and restore preserve native multi-plugin sources, internal and external links, package links and switches", t => {
  const layout = makeNativeProfile();
  t.after(() => rmSync(layout.base, { recursive: true, force: true }));
  installMinimalProgram(layout.home);
  privateDir(join(layout.home, ".rill/backups"));
  const dest = join(layout.home, ".rill/backups/native-backup");
  const manifest = createBackupSnapshot({ home: layout.home, dest, id: "native-backup", kind: "upgrade-backup", requireHealthy: true });
  assert.equal(manifest.source.pluginSources?.length, 2);
  assert.equal(manifest.source.pluginSources?.find((source) => source.kind === "internal")?.link, "git-plugins-aaaaaaaaaaaaa");
  assert.equal(manifest.source.pluginSources?.find((source) => source.kind === "external")?.target, layout.externalFolder);
  assert.equal(existsSync(join(layout.data, LEGACY_REGISTRY_FILE)), false);
  assert.equal(existsSync(join(dest, "profile", MIGRATED_LEGACY_REGISTRY_FILE)), true);
  const backedInternal = join(dest, "profile/plugin-sources/git-plugins-aaaaaaaaaaaaa");
  assert.equal(lstatSync(backedInternal).isSymbolicLink(), true);
  assert.equal(readlinkSync(backedInternal), `../plugin-copies/01a2c62d-2e8b-773b-a224-2c7d962960fc/package`.replace("01a2c62d", "01a2c629"));
  const backedExternal = join(dest, "profile/plugin-sources/dir-local-bbbbbbbbbbbbb");
  assert.equal(readlinkSync(backedExternal), layout.externalFolder);
  assert.equal(lstatSync(join(dest, "profile/plugin-copies/01a2c629-2e8b-773b-a224-2c7d962960fc/package/node_modules/.bin/tool")).isSymbolicLink(), true);
  assert.equal(existsSync(join(dest, "profile/local-plugin")), false);
  const verified = verifyBackup(dest);
  assert.equal(verified.ok, true, verified.issues.join("; "));

  writeFileSync(join(layout.data, "server/store.sqlite"), "replaced");
  rmSync(join(layout.data, "plugin-sources/git-plugins-aaaaaaaaaaaaa"));
  rmSync(join(layout.data, "plugin-copies/01a2c629-2e8b-773b-a224-2c7d962960fc"), { recursive: true, force: true });
  rmSync(layout.data + "/home/note.txt", { force: true });
  const restored = restoreBackup(dest, layout.home);
  assert.equal(restored.externalPluginSources.length, 1);
  assert.equal(restored.externalPluginSources[0].available, true);
  assert.equal(readFileSync(join(layout.data, "plugin-sources/git-plugins-aaaaaaaaaaaaa/plugins/one/plugin.json"), "utf8").includes("example.one"), true);
  assert.equal(readFileSync(join(layout.data, "plugin-sources/git-plugins-aaaaaaaaaaaaa/plugins/two/plugin.json"), "utf8").includes("example.two"), true);
  assert.equal(readFileSync(join(layout.data, "plugin-sources/dir-local-bbbbbbbbbbbbb/README.md"), "utf8"), "external folder stays outside the profile\n");
  assert.equal(lstatSync(join(layout.data, "plugin-copies/01a2c629-2e8b-773b-a224-2c7d962960fc/package/node_modules/.bin/tool")).isSymbolicLink(), true);
  const db = new DatabaseSync(join(layout.data, "server/store.sqlite"), { readOnly: true });
  assert.deepEqual(db.prepare("SELECT plugin, on_state FROM switches ORDER BY plugin").all().map((row) => ({ ...row })), [
    { plugin: "example.one", on_state: 1 },
    { plugin: "example.two", on_state: 0 },
  ]);
  db.close();
  checkTree(layout.data, { profileData: true });
  assert.equal(verifyBackup(dest).ok, true);
});

test("backup verification rejects symlink escapes outside Roam plugin directories and tampered plugin files", t => {
  const layout = makeNativeProfile();
  t.after(() => rmSync(layout.base, { recursive: true, force: true }));
  installMinimalProgram(layout.home);
  privateDir(join(layout.home, ".rill/backups"));
  const dest = join(layout.home, ".rill/backups/native-backup");
  createBackupSnapshot({ home: layout.home, dest, id: "native-backup", kind: "upgrade-backup", requireHealthy: true });
  const pluginFile = join(dest, "profile/plugin-copies/01a2c629-2e8b-773b-a224-2c7d962960fc/package/plugins/one/plugin.json");
  writeFileSync(pluginFile, "tampered");
  assert.match(verifyBackup(dest).issues.join("; "), /Backup checksum mismatch/);
  writeFileSync(pluginFile, readFileSync(join(layout.packageDir, "plugins/one/plugin.json")));
  const sourceLink = join(dest, "profile/plugin-sources/git-plugins-aaaaaaaaaaaaa");
  rmSync(sourceLink);
  symlinkSync("../../../outside", sourceLink);
  const manifestPath = join(dest, "manifest.json");
  const manifest = JSON.parse(readFileSync(manifestPath, "utf8"));
  const entry = manifest.files.find((item: { path: string }) => item.path === "profile/plugin-sources/git-plugins-aaaaaaaaaaaaa");
  entry.target = "../../../outside";
  writeFileSync(manifestPath, JSON.stringify(manifest, null, 2) + "\n");
  assert.match(verifyBackup(dest).issues.join("; "), /Unsafe backup link/);
});
