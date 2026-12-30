import assert from "node:assert/strict";
import { chmodSync, linkSync, lstatSync, mkdirSync, mkdtempSync, readFileSync, readlinkSync, realpathSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { test } from "node:test";
import { createBackupSnapshot, restoreBackup, verifyBackup } from "../src/midi-backup.ts";
import { checkManagedPluginCompatibility, type ManagedPluginCompatibilityInput } from "../src/midi-compat.ts";
import {
  MANAGED_REGISTRY_FILE,
  pluginLinkName,
  pluginRequest,
  pluginSourceKey,
  SUPPORTED_PLUGINS,
  validateManagedPluginState,
  type ManagedPluginRecord,
} from "../src/midi-managed.ts";
import { checkTree } from "../src/midi-profile.ts";

const coordinator = SUPPORTED_PLUGINS[0];

function privateDir(path: string) {
  mkdirSync(path, { recursive: true, mode: 0o700 });
  chmodSync(path, 0o700);
}

function writePrivate(path: string, content: string) {
  mkdirSync(dirname(path), { recursive: true, mode: 0o700 });
  writeFileSync(path, content, { mode: 0o600 });
  chmodSync(path, 0o600);
}

function writePackage(packageDir: string, options: { peerRange?: string; version?: string; license?: string | null } = {}) {
  privateDir(packageDir);
  const version = options.version ?? coordinator.version;
  writePrivate(join(packageDir, "plugin.json"), JSON.stringify({
    name: coordinator.pluginName,
    version,
    requires: coordinator.requires,
  }) + "\n");
  writePrivate(join(packageDir, "package.json"), JSON.stringify({
    name: coordinator.packageName,
    version,
    license: coordinator.license,
    peerDependencies: { "@earendil-works/pi-roam": options.peerRange ?? coordinator.peerRange },
    dependencies: coordinator.dependencies,
  }) + "\n");
  if (options.license === null) {
    rmSync(join(packageDir, "LICENSE"), { force: true });
  } else {
    writePrivate(join(packageDir, "LICENSE"), `${options.license ?? coordinator.license} License\n`);
  }
  writePrivate(join(packageDir, "index.js"), "export {};\n");
}

function writeCopy(data: string, copyId: string, options: { version?: string; peerRange?: string; license?: string | null } = {}) {
  const copyDir = join(data, "plugin-copies", copyId);
  privateDir(copyDir);
  writePrivate(join(copyDir, ".pi-roam-copy"), JSON.stringify({ source: pluginSourceKey(coordinator), createdAt: Date.now() }));
  writePrivate(join(copyDir, "copy.json"), JSON.stringify({
    source: pluginSourceKey(coordinator),
    request: pluginRequest(coordinator),
    artifact: {
      kind: "git",
      url: coordinator.url,
      ref: { kind: "commit" },
      commit: coordinator.commit,
    },
    deps: "installed",
    provisional: false,
    loadFailed: false,
  }));
  writePackage(join(copyDir, "package"), options);
  return join(copyDir, "package");
}

function coordinatorRecord(copyId: string): ManagedPluginRecord {
  return {
    id: coordinator.id,
    pluginName: coordinator.pluginName,
    packageName: coordinator.packageName,
    version: coordinator.version,
    source: pluginSourceKey(coordinator),
    request: pluginRequest(coordinator),
    commit: coordinator.commit,
    url: coordinator.url,
    license: coordinator.license,
    link: pluginLinkName(coordinator),
    copy: copyId,
    installedAt: "2026-12-30T00:00:00.000Z",
  };
}

function makeLayout(options: { relative?: boolean; extraCopy?: boolean } = {}) {
  const base = mkdtempSync(join(tmpdir(), "rill-managed-"));
  chmodSync(base, 0o700);
  const home = join(base, "home");
  privateDir(home);
  privateDir(join(home, ".rill"));
  const data = join(home, ".rill/roam");
  privateDir(data);
  privateDir(join(data, "plugin-sources"));
  privateDir(join(data, "plugin-copies"));
  const copyId = "01a2c629-2e8b-773b-a224-2c7d962960fc";
  const packageDir = writeCopy(data, copyId);
  const link = join(data, "plugin-sources", coordinatorRecord(copyId).link);
  symlinkSync(options.relative ? join("..", "plugin-copies", copyId, "package") : packageDir, link);
  writePrivate(join(data, MANAGED_REGISTRY_FILE), JSON.stringify({ format: 1, plugins: [coordinatorRecord(copyId)] }, null, 2) + "\n");
  if (options.extraCopy) {
    const extra = "01a2c62d-99db-721b-93eb-4bd33882c344";
    writeCopy(data, extra);
  }
  return { base, home, data, copyId, packageDir, link };
}

function expectInvalid(fn: () => unknown, pattern: RegExp) {
  assert.throws(fn, pattern);
}

test("managed plugin state accepts only complete registered native source links and copies", t => {
  const layout = makeLayout({ relative: true, extraCopy: true });
  t.after(() => rmSync(layout.base, { recursive: true, force: true }));
  const validated = validateManagedPluginState(layout.data);
  assert.equal(validated.entries.length, 1);
  assert.equal(validated.entries[0].catalog.version, coordinator.version);
  assert.equal(realpathSync(layout.link), realpathSync(layout.packageDir));
  checkTree(layout.data, { profileData: true });

  const copy = (options: { peerRange?: string; version?: string; license?: string | null } = {}) => writePackage(layout.packageDir, options);

  writePrivate(join(layout.packageDir, "nested.ts"), "export {};\n");
  symlinkSync("/etc/hostname", join(layout.packageDir, "escape.ts"));
  expectInvalid(() => validateManagedPluginState(layout.data), /Unsafe Roam profile entry: .*escape\.ts \(nested symbolic link\)/);
  rmSync(join(layout.packageDir, "escape.ts"));

  writePrivate(join(layout.base, "outside-file"), "external\n");
  linkSync(join(layout.base, "outside-file"), join(layout.packageDir, "hard.ts"));
  expectInvalid(() => validateManagedPluginState(layout.data), /Unsafe Roam profile entry: .*hard\.ts \(hard link\)/);
  rmSync(join(layout.packageDir, "hard.ts"));

  privateDir(join(layout.packageDir, ".pi"));
  expectInvalid(() => validateManagedPluginState(layout.data), /forbidden \.pi entry/);
  rmSync(join(layout.packageDir, ".pi"), { recursive: true, force: true });

  copy({ peerRange: "^1.13.0" });
  expectInvalid(() => validateManagedPluginState(layout.data), /package\.json does not match the registered plugin/);
  copy({ version: "0.2.1" });
  expectInvalid(() => validateManagedPluginState(layout.data), /plugin\.json does not match the registered plugin/);
  copy({ license: null });
  expectInvalid(() => validateManagedPluginState(layout.data), /license file is missing/);
  copy();
  validateManagedPluginState(layout.data);

  const outside = join(layout.base, "outside-copy");
  privateDir(outside);
  writePackage(join(outside, "package"));
  privateDir(join(layout.base, "outside-sources"));
  const realSources = join(layout.data, "plugin-sources");
  symlinkSync(outside, join(layout.base, "external-package"));
  rmSync(layout.link);
  symlinkSync(join(layout.base, "external-package"), layout.link);
  expectInvalid(() => validateManagedPluginState(layout.data), /source link escapes or does not point/);
  rmSync(layout.link);
  symlinkSync(layout.packageDir, layout.link);

  const unregistered = join(realSources, "git-unregistered-aaaaaaaaaaaaa");
  symlinkSync(layout.packageDir, unregistered);
  expectInvalid(() => validateManagedPluginState(layout.data), /unregistered plugin source link/);
  rmSync(unregistered);

  const fileEntry = join(realSources, "git-file-aaaaaaaaaaaaa");
  writePrivate(fileEntry, "not a link\n");
  expectInvalid(() => validateManagedPluginState(layout.data), /not a symbolic link/);
  rmSync(fileEntry);

  rmSync(layout.packageDir, { recursive: true, force: true });
  expectInvalid(() => validateManagedPluginState(layout.data), /source link is dangling/);
  rmSync(layout.link);
  symlinkSync(layout.packageDir, layout.link);

  rmSync(join(layout.data, "plugin-copies"), { recursive: true, force: true });
  symlinkSync(outside, join(layout.data, "plugin-copies"));
  expectInvalid(() => validateManagedPluginState(layout.data), /(?:plugin copies is missing or not a directory|resolves through a link)/);
  rmSync(join(layout.data, "plugin-copies"));
  privateDir(join(layout.data, "plugin-copies"));
  writeCopy(layout.data, layout.copyId);
  rmSync(layout.link);
  symlinkSync(join(layout.data, "plugin-copies", layout.copyId, "package"), layout.link);
  validateManagedPluginState(layout.data);

  const extra = "01a2c62d-99db-721b-93eb-4bd33882c344";
  writeCopy(layout.data, extra);
  symlinkSync("/etc/hostname", join(layout.data, "plugin-copies", extra, "package", "bad-link"));
  expectInvalid(() => validateManagedPluginState(layout.data), /nested symbolic link/);
  rmSync(join(layout.data, "plugin-copies", extra, "package", "bad-link"));
});

test("profile guard rejects links, hard links and forbidden Pi entries outside managed plugin layout", t => {
  const layout = makeLayout();
  t.after(() => rmSync(layout.base, { recursive: true, force: true }));
  checkTree(layout.data, { profileData: true });

  writePrivate(join(layout.base, "external.txt"), "external\n");
  symlinkSync(join(layout.base, "external.txt"), join(layout.data, "home-link"));
  assert.throws(() => checkTree(layout.data, { profileData: true }), /Unsafe Roam profile entry/);
  rmSync(join(layout.data, "home-link"));

  linkSync(join(layout.base, "external.txt"), join(layout.data, "hard-link"));
  assert.throws(() => checkTree(layout.data, { profileData: true }), /Unsafe Roam profile entry/);
  rmSync(join(layout.data, "hard-link"));

  privateDir(join(layout.data, "home", ".pi"));
  assert.throws(() => checkTree(layout.data, { profileData: true }), /Unsafe Roam profile entry/);
  rmSync(join(layout.data, "home", ".pi"), { recursive: true, force: true });

  const registry = join(layout.data, MANAGED_REGISTRY_FILE);
  const hardRegistry = join(layout.data, "registry-hard-link");
  linkSync(registry, hardRegistry);
  expectInvalid(() => validateManagedPluginState(layout.data), /managed plugin registry has an unsafe owner or hard link/);
  rmSync(hardRegistry);
  validateManagedPluginState(layout.data);
});

test("backup keeps managed links relative, restores them into the target profile, and rejects unsafe links", t => {
  const layout = makeLayout();
  const backup = join(layout.base, "backup");
  t.after(() => rmSync(layout.base, { recursive: true, force: true }));
  const manifest = createBackupSnapshot({
    home: layout.home,
    dest: backup,
    id: "managed-backup",
    kind: "upgrade-backup",
    requireHealthy: false,
  });
  assert.equal(manifest.source.managedPlugins?.length, 1);
  assert.equal(manifest.source.managedPlugins?.[0].copy, layout.copyId);
  const backupLink = join(backup, "profile/plugin-sources", pluginLinkName(coordinator));
  assert.equal(readlinkSync(backupLink), `../plugin-copies/${layout.copyId}/package`);
  assert.deepEqual(verifyBackup(backup).issues, []);

  const target = join(layout.base, "restored-home");
  privateDir(target);
  restoreBackup(backup, target);
  const restored = join(target, ".rill/roam");
  const restoredLink = join(restored, "plugin-sources", pluginLinkName(coordinator));
  assert.equal(readlinkSync(restoredLink), `../plugin-copies/${layout.copyId}/package`);
  assert.equal(realpathSync(restoredLink), join(restored, "plugin-copies", layout.copyId, "package"));
  assert.equal(readlinkSync(restoredLink).startsWith("/"), false);
  validateManagedPluginState(restored);
  const restoredManifest = JSON.parse(readFileSync(join(backup, "manifest.json"), "utf8"));
  assert.equal(restoredManifest.complete, true);

  const tampered = join(layout.base, "tampered-backup");
  createBackupSnapshot({ home: layout.home, dest: tampered, id: "tampered", kind: "upgrade-backup", requireHealthy: false });
  const tamperedLink = join(tampered, "profile/plugin-sources", pluginLinkName(coordinator));
  rmSync(tamperedLink);
  symlinkSync("../../outside-copy", tamperedLink);
  const tamperedManifestPath = join(tampered, "manifest.json");
  const tamperedManifest = JSON.parse(readFileSync(tamperedManifestPath, "utf8"));
  const entry = tamperedManifest.files.find((file: { path: string }) => file.path === `profile/plugin-sources/${pluginLinkName(coordinator)}`);
  entry.target = "../../outside-copy";
  writePrivate(tamperedManifestPath, JSON.stringify(tamperedManifest, null, 2) + "\n");
  const tamperedVerification = verifyBackup(tampered);
  assert.equal(tamperedVerification.ok, false);
  assert.match(tamperedVerification.issues.join("; "), /Unsafe backup link/);
  assert.throws(() => restoreBackup(tampered, join(layout.base, "tampered-home")), /Backup verification failed/);

  const outsideSymlink = join(layout.base, "outside-symlink-backup");
  createBackupSnapshot({ home: layout.home, dest: outsideSymlink, id: "outside-link", kind: "upgrade-backup", requireHealthy: false });
  privateDir(join(outsideSymlink, "skills"));
  symlinkSync("/etc/hostname", join(outsideSymlink, "skills/external-link"));
  const outsideManifestPath = join(outsideSymlink, "manifest.json");
  const outsideManifest = JSON.parse(readFileSync(outsideManifestPath, "utf8"));
  outsideManifest.files.push({ path: "skills/external-link", type: "symlink", target: "/etc/hostname" });
  writePrivate(outsideManifestPath, JSON.stringify(outsideManifest, null, 2) + "\n");
  const outsideVerification = verifyBackup(outsideSymlink);
  assert.equal(outsideVerification.ok, false);
  assert.match(outsideVerification.issues.join("; "), /Unsafe backup link/);

  const nested = join(layout.base, "nested-backup");
  createBackupSnapshot({ home: layout.home, dest: nested, id: "nested", kind: "upgrade-backup", requireHealthy: false });
  symlinkSync("/etc/hostname", join(nested, "profile/plugin-copies", layout.copyId, "package", "escape.ts"));
  const nestedVerification = verifyBackup(nested);
  assert.equal(nestedVerification.ok, false);
  assert.match(nestedVerification.issues.join("; "), /nested symbolic link/);

  const external = join(layout.base, "external-secret");
  writePrivate(external, "do not copy or follow\n");
  privateDir(join(layout.data, "home"));
  symlinkSync(external, join(layout.data, "home/external-link"));
  assert.throws(
    () => createBackupSnapshot({ home: layout.home, dest: join(layout.base, "bad-backup"), id: "bad", kind: "upgrade-backup", requireHealthy: false }),
    /Unsafe Roam profile entry/,
  );
  assert.equal(lstatSync(external).isFile(), true);
});

test("backup verification accepts program tree symlinks while enforcing profile link rules", t => {
  const root = mkdtempSync(join(tmpdir(), "rill-backup-program-"));
  chmodSync(root, 0o700);
  t.after(() => rmSync(root, { recursive: true, force: true }));
  privateDir(join(root, ".rill/roam/plugin-sources"));
  privateDir(join(root, ".rill/roam/plugin-copies"));
  const copyId = "01a2c629-2e8b-773b-a224-2c7d962960fc";
  const packageDir = writeCopy(join(root, ".rill/roam"), copyId);
  symlinkSync(packageDir, join(root, ".rill/roam/plugin-sources", pluginLinkName(coordinator)));
  writePrivate(join(root, ".rill/roam", MANAGED_REGISTRY_FILE), JSON.stringify({ format: 1, plugins: [coordinatorRecord(copyId)] }) + "\n");
  for (const prefix of ["rill-midi", "rill-midi-patched"]) {
    const prefixDir = join(root, ".local/share", prefix);
    privateDir(join(prefixDir, "bin"));
    privateDir(join(prefixDir, "lib/node_modules/@earendil-works/pi-roam/dist"));
    writePrivate(join(prefixDir, "lib/node_modules/@earendil-works/pi-roam/package.json"), JSON.stringify({ name: "@earendil-works/pi-roam", version: "1.12.0" }) + "\n");
    writePrivate(join(prefixDir, "lib/node_modules/@earendil-works/pi-roam/dist/pi-roam.js"), "export {};\n");
    symlinkSync("../lib/node_modules/@earendil-works/pi-roam/dist/pi-roam.js", join(prefixDir, "bin/pi-roam"));
  }
  writePrivate(join(root, ".local/share/rill-midi-patched/.rill-patch.json"), JSON.stringify({
    format: 1,
    package: "@earendil-works/pi-roam",
    version: "1.12.0",
    manifest: "synthetic-patch-manifest",
    files: [],
  }) + "\n");
  const dest = join(root, "backup");
  createBackupSnapshot({ home: root, dest, id: "program-links", kind: "upgrade-backup", requireHealthy: false });
  assert.deepEqual(verifyBackup(dest).issues, []);
  const manifest = JSON.parse(readFileSync(join(dest, "manifest.json"), "utf8"));
  assert.ok(manifest.files.some((file: { path: string; type: string }) => file.path === "program/official/bin/pi-roam" && file.type === "symlink"));
  symlinkSync("../../outside", join(root, ".rill/roam/plugin-sources", "git-unexpected-aaaaaaaaaaaaa"));
  assert.throws(
    () => createBackupSnapshot({ home: root, dest: join(root, "bad"), id: "bad", kind: "upgrade-backup", requireHealthy: false }),
    /unregistered plugin source link/,
  );
});

function writePluginPackage(dir: string, overrides: {
  version?: string;
  peerRange?: string;
  license?: string | null;
  licenseField?: string;
  dependencies?: Record<string, string>;
  requires?: string[];
  typeError?: string;
} = {}) {
  privateDir(dir);
  const version = overrides.version ?? coordinator.version;
  writePrivate(join(dir, "plugin.json"), JSON.stringify({
    name: coordinator.pluginName,
    version,
    requires: overrides.requires ?? coordinator.requires,
  }) + "\n");
  writePrivate(join(dir, "package.json"), JSON.stringify({
    name: coordinator.packageName,
    version,
    license: overrides.licenseField ?? coordinator.license,
    peerDependencies: { "@earendil-works/pi-roam": overrides.peerRange ?? coordinator.peerRange },
    dependencies: overrides.dependencies ?? coordinator.dependencies,
  }) + "\n");
  if (overrides.license !== null) writePrivate(join(dir, "LICENSE"), `${overrides.license ?? coordinator.license} License\n`);
  writePrivate(join(dir, "tsconfig.json"), JSON.stringify({
    compilerOptions: { strict: true, target: "ES2022", module: "NodeNext", moduleResolution: "NodeNext", skipLibCheck: true, noEmit: true, types: [] },
    include: ["index.ts"],
  }) + "\n");
  writePrivate(join(dir, "index.ts"), overrides.typeError ?? "export const value: number = 1;\n");
}

function makeCandidate(base: string, options: { omitBuiltIn?: string } = {}) {
  const candidate = join(base, "candidate");
  privateDir(candidate);
  for (const name of ["pi.harness", "pi.sessions", "pi.coding", "pi.transcript"]) {
    if (options.omitBuiltIn === name) continue;
    const dir = join(candidate, "plugins", name.slice(3));
    privateDir(dir);
    writePrivate(join(dir, "plugin.json"), JSON.stringify({ name, version: "1.0.0" }) + "\n");
  }
  return candidate;
}

function compatibilityInput(packageDir: string, overrides: Partial<ManagedPluginCompatibilityInput> = {}): ManagedPluginCompatibilityInput {
  return {
    id: coordinator.id,
    pluginName: coordinator.pluginName,
    packageName: coordinator.packageName,
    version: coordinator.version,
    license: coordinator.license,
    peerRange: coordinator.peerRange,
    requires: coordinator.requires,
    dependencies: coordinator.dependencies,
    packageDir,
    ...overrides,
  };
}

function makeCheckBin(base: string, options: { findings?: unknown } = {}) {
  const bin = join(base, "fake-pi-roam");
  const findings = JSON.stringify(options.findings ?? []);
  writePrivate(bin, `#!/usr/bin/env node\nconst args = process.argv.slice(2);\nif (args[0] === "plugin" && args[1] === "check") { console.log(${JSON.stringify(findings)}); process.exit(${options.findings ? 1 : 0}); }\nprocess.exit(0);\n`);
  chmodSync(bin, 0o755);
  return bin;
}

test("managed plugin compatibility checks peer range, identity, license, dependencies, built-in requirements and TypeScript", t => {
  const base = mkdtempSync(join(tmpdir(), "rill-plugin-compat-"));
  chmodSync(base, 0o700);
  t.after(() => rmSync(base, { recursive: true, force: true }));
  const candidate = makeCandidate(base);
  const bin = makeCheckBin(base);
  const run = (packageDir: string, input: ManagedPluginCompatibilityInput, candidateVersion = "1.12.0") =>
    checkManagedPluginCompatibility({
      plugin: input,
      candidateBin: bin,
      candidatePackageRoot: candidate,
      candidateVersion,
      stagingDir: join(base, "staging"),
    });

  const good = join(base, "good");
  writePluginPackage(good);
  assert.deepEqual(run(good, compatibilityInput(good)), []);

  const oldCandidate = run(good, compatibilityInput(good), "2.0.0");
  assert.match(oldCandidate.map((issue) => issue.message).join("; "), /needs Pi Roam \^1\.12\.0; candidate is 2\.0\.0/);

  const wrongPeer = join(base, "wrong-peer");
  writePluginPackage(wrongPeer, { peerRange: "^1.13.0" });
  assert.match(run(wrongPeer, compatibilityInput(wrongPeer)).map((issue) => issue.message).join("; "), /peer range is \^1\.13\.0, expected \^1\.12\.0/);

  const wrongVersion = join(base, "wrong-version");
  writePluginPackage(wrongVersion, { version: "0.2.1" });
  assert.match(run(wrongVersion, compatibilityInput(wrongVersion)).map((issue) => issue.message).join("; "), /plugin\.json names badlogic\.coordinator 0\.2\.1/);

  const noLicense = join(base, "no-license");
  writePluginPackage(noLicense, { license: null });
  assert.match(run(noLicense, compatibilityInput(noLicense)).map((issue) => issue.message).join("; "), /LICENSE file is missing/);

  const wrongLicenseField = join(base, "wrong-license-field");
  writePluginPackage(wrongLicenseField, { licenseField: "Apache-2.0" });
  assert.match(run(wrongLicenseField, compatibilityInput(wrongLicenseField)).map((issue) => issue.message).join("; "), /package\.json license is Apache-2\.0, expected MIT/);

  const wrongDeps = join(base, "wrong-deps");
  writePluginPackage(wrongDeps, { dependencies: { "left-pad": "^1.0.0" } });
  assert.match(run(wrongDeps, compatibilityInput(wrongDeps)).map((issue) => issue.message).join("; "), /runtime dependencies do not match/);

  const missingBuiltInCandidate = makeCandidate(join(base, "missing"), { omitBuiltIn: "pi.sessions" });
  const missingBuiltIn = checkManagedPluginCompatibility({
    plugin: compatibilityInput(good),
    candidateBin: bin,
    candidatePackageRoot: missingBuiltInCandidate,
    candidateVersion: "1.12.0",
    stagingDir: join(base, "staging-missing"),
  });
  assert.match(missingBuiltIn.map((issue) => issue.message).join("; "), /requires pi\.sessions, which the candidate Pi Roam does not provide/);

  const checkErrorBin = makeCheckBin(join(base, "check-error"), { findings: [{ level: "error", path: "plugin.ts", text: "bad plugin check" }] });
  const checkError = checkManagedPluginCompatibility({
    plugin: compatibilityInput(good),
    candidateBin: checkErrorBin,
    candidatePackageRoot: candidate,
    candidateVersion: "1.12.0",
    stagingDir: join(base, "staging-check"),
  });
  assert.match(checkError.map((issue) => issue.message).join("; "), /Pi Roam plugin check: plugin\.ts: bad plugin check/);

  const typeError = join(base, "type-error");
  writePluginPackage(typeError, { typeError: "export const value: number = \"wrong\";\n" });
  const typeIssues = run(typeError, compatibilityInput(typeError));
  assert.match(typeIssues.map((issue) => `${issue.area}: ${issue.message}`).join("; "), /TypeScript check failed/);
});
