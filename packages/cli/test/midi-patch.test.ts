import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { test, type TestContext } from "node:test";
import { applyRoamPatch, DEFAULT_PATCH_ROOT, readPatchManifest, roamPatchStatus, verifyRoamPatch } from "../src/midi-patch.ts";

function sha256(value: string | Buffer) {
  return createHash("sha256").update(value).digest("hex");
}

function quiet(t: TestContext) {
  const home = mkdtempSync(join(tmpdir(), "rill-adaptation-"));
  t.after(() => rmSync(home, { recursive: true, force: true }));
  const official = join(home, ".local/share/rill-midi");
  const packageRoot = join(official, "lib/node_modules/@earendil-works/pi-roam");
  const entry = join(packageRoot, "dist/pi-roam.js");
  mkdirSync(dirname(entry), { recursive: true });
  mkdirSync(join(official, "bin"), { recursive: true });
  symlinkSync("../lib/node_modules/@earendil-works/pi-roam/dist/pi-roam.js", join(official, "bin/pi-roam"));
  writeFileSync(entry, "#!/usr/bin/env node\n", { mode: 0o700 });
  writeFileSync(join(packageRoot, "package.json"), JSON.stringify({ name: "@earendil-works/pi-roam", version: "1.0.0" }));
  const original = "export const value = 'upstream';\nexport const keep = true;\nexport const sourceVersion = '1.0.0';\n";
  mkdirSync(join(packageRoot, "plugins"), { recursive: true });
  writeFileSync(join(packageRoot, "plugins/a.ts"), original);
  const bundleOriginal = "export const marker = 'UPSTREAM';\nexport const helper = true;\n";
  writeFileSync(join(packageRoot, "dist/bundle.js"), bundleOriginal);

  const adaptationRoot = join(home, "adaptation");
  const patched = "export const value = 'patched';\nexport const keep = true;\nexport const sourceVersion = '1.0.0';\n";
  const added = "export const added = true;\n";
  const diff = `--- a/plugins/a.ts\n+++ b/plugins/a.ts\n@@ -1,2 +1,2 @@\n-export const value = 'upstream';\n+export const value = 'patched';\n export const keep = true;\n`;
  mkdirSync(join(adaptationRoot, "files/plugins"), { recursive: true });
  mkdirSync(join(adaptationRoot, "diffs/plugins"), { recursive: true });
  writeFileSync(join(adaptationRoot, "files/plugins/new.ts"), added);
  writeFileSync(join(adaptationRoot, "diffs/plugins/a.ts.diff"), diff);
  writeFileSync(join(adaptationRoot, "rules.json"), JSON.stringify({
    format: 1,
    package: "@earendil-works/pi-roam",
    reason: "test",
    files: [
      { path: "plugins/a.ts", action: "diff", diff: "diffs/plugins/a.ts.diff", sha256: sha256(diff) },
      { path: "plugins/new.ts", action: "add", source: "files/plugins/new.ts", sha256: sha256(added) },
      { path: "dist/bundle.js", action: "replacements", replacements: [{ before: "'UPSTREAM'", after: "'PATCHED'" }] },
    ],
  }));
  return { home, official, packageRoot, entry, adaptationRoot, original, patched, added, bundleOriginal, diff };
}

test("adaptation applies to a separate copy, is repeatable, shifts line numbers and leaves the official package intact", t => {
  const f = quiet(t);
  assert.equal(roamPatchStatus({ home: f.home, patchRoot: f.adaptationRoot }).state, "not_applied");
  const applied = applyRoamPatch({ home: f.home, patchRoot: f.adaptationRoot });
  assert.equal(applied.prefix, join(f.home, ".local/share/rill-midi-patched"));
  assert.equal(applied.version, "1.0.0");
  assert.equal(readFileSync(join(f.packageRoot, "plugins/a.ts"), "utf8"), f.original);
  assert.equal(readFileSync(join(f.packageRoot, "dist/bundle.js"), "utf8"), f.bundleOriginal);
  assert.equal(existsSync(join(f.packageRoot, "plugins/new.ts")), false);
  const stagedRoot = join(applied.prefix, "lib/node_modules/@earendil-works/pi-roam");
  assert.equal(readFileSync(join(stagedRoot, "plugins/a.ts"), "utf8"), f.patched);
  assert.equal(readFileSync(join(stagedRoot, "plugins/new.ts"), "utf8"), f.added);
  assert.match(readFileSync(join(stagedRoot, "dist/bundle.js"), "utf8"), /'PATCHED'/);
  const first = verifyRoamPatch({ home: f.home, patchRoot: f.adaptationRoot });
  assert.equal(first.bin, join(applied.prefix, "bin/pi-roam"));
  assert.equal(first.entry, join(stagedRoot, "dist/pi-roam.js"));
  assert.equal(roamPatchStatus({ home: f.home, patchRoot: f.adaptationRoot }).state, "applied");
  assert.equal(applyRoamPatch({ home: f.home, patchRoot: f.adaptationRoot }).prefix, applied.prefix);

  writeFileSync(join(stagedRoot, "plugins/a.ts"), "tampered");
  assert.throws(() => verifyRoamPatch({ home: f.home, patchRoot: f.adaptationRoot }), /adaptation is not ready/);
  assert.equal(roamPatchStatus({ home: f.home, patchRoot: f.adaptationRoot }).state, "not_applied");
  applyRoamPatch({ home: f.home, patchRoot: f.adaptationRoot });
  assert.equal(readFileSync(join(stagedRoot, "plugins/a.ts"), "utf8"), f.patched);
});

test("version-independent rules adapt a compatible new release without a version-specific directory", t => {
  const f = quiet(t);
  writeFileSync(join(f.packageRoot, "package.json"), JSON.stringify({ name: "@earendil-works/pi-roam", version: "1.1.0" }));
  writeFileSync(join(f.packageRoot, "plugins/a.ts"), "// new header\nexport const value = 'upstream';\nexport const keep = true;\nexport const sourceVersion = '1.1.0';\n");
  const applied = applyRoamPatch({ home: f.home, patchRoot: f.adaptationRoot });
  assert.equal(applied.version, "1.1.0");
  const staged = readFileSync(join(applied.prefix, "lib/node_modules/@earendil-works/pi-roam/plugins/a.ts"), "utf8");
  assert.match(staged, /^\/\/ new header\nexport const value = 'patched';\nexport const keep = true;\nexport const sourceVersion = '1\.1\.0';/);
  assert.equal(verifyRoamPatch({ home: f.home, patchRoot: f.adaptationRoot }).version, "1.1.0");
});

test("adaptation refuses changed context, existing additions and invalid rule sources without touching the official copy", t => {
  const f = quiet(t);
  writeFileSync(join(f.packageRoot, "plugins/a.ts"), "export const value = 'upstream';\nexport const keep = false;\n");
  assert.throws(() => applyRoamPatch({ home: f.home, patchRoot: f.adaptationRoot }), /failed at plugins\/a\.ts.*does not match the release source/);
  assert.equal(existsSync(join(f.home, ".local/share/rill-midi-patched")), false);
  assert.match(readFileSync(join(f.packageRoot, "plugins/a.ts"), "utf8"), /keep = false/);

  writeFileSync(join(f.packageRoot, "plugins/a.ts"), f.original);
  writeFileSync(join(f.packageRoot, "plugins/new.ts"), "already present");
  assert.throws(() => applyRoamPatch({ home: f.home, patchRoot: f.adaptationRoot }), /already contains plugins\/new\.ts/);
  assert.equal(existsSync(join(f.home, ".local/share/rill-midi-patched")), false);

  const bad = join(f.home, "bad");
  mkdirSync(join(bad, "files/plugins"), { recursive: true });
  writeFileSync(join(bad, "files/plugins/new.ts"), f.added);
  writeFileSync(join(bad, "rules.json"), "{broken");
  assert.throws(() => applyRoamPatch({ home: f.home, patchRoot: bad }), /Invalid Pi Roam adaptation rules/);
  writeFileSync(join(bad, "rules.json"), JSON.stringify({
    format: 1, package: "@earendil-works/pi-roam",
    files: [{ path: "plugins/new.ts", action: "add", source: "files/plugins/new.ts", sha256: sha256("different") }],
  }));
  assert.throws(() => applyRoamPatch({ home: f.home, patchRoot: bad }), /does not match its rule/);
});

test("bundle replacements must match once and reject missing tokens", t => {
  const f = quiet(t);
  writeFileSync(join(f.packageRoot, "dist/bundle.js"), "export const marker = 'OTHER';\n");
  assert.throws(() => applyRoamPatch({ home: f.home, patchRoot: f.adaptationRoot }), /failed at dist\/bundle\.js: replacement 1.*matched 0 times/);
  writeFileSync(join(f.packageRoot, "dist/bundle.js"), "export const marker = 'UPSTREAM';\nexport const backup = 'UPSTREAM';\n");
  assert.throws(() => applyRoamPatch({ home: f.home, patchRoot: f.adaptationRoot }), /matched 2 times/);
  assert.equal(existsSync(join(f.home, ".local/share/rill-midi-patched")), false);
});

test("repository adaptation rules are version-independent and keep their source hashes", () => {
  const rules = readPatchManifest(DEFAULT_PATCH_ROOT);
  assert.equal(rules.manifest.package, "@earendil-works/pi-roam");
  assert.equal(rules.manifest.format, 1);
  assert.equal("version" in rules.manifest, false);
  const byPath = new Map(rules.manifest.files.map((file) => [file.path, file]));
  for (const bundle of ["dist/main.js", "dist/worker.js"]) {
    const file = byPath.get(bundle);
    assert.equal(file?.action, "replacements");
    if (file?.action !== "replacements") continue;
    assert.equal(file.replacements.length, 4);
    for (const replacement of file.replacements) {
      assert.ok(replacement.before.length > 0 && replacement.after.length > 0);
      assert.notEqual(replacement.before, replacement.after);
    }
  }
  assert.equal(byPath.get("plugins/discovery-policy.ts")?.action, "add");
  const policy = byPath.get("plugins/providers/worker.ts");
  assert.equal(policy?.action, "replacements");
  if (policy?.action === "replacements") {
    assert.equal(policy.replacements.length, 1);
    const { before, after } = policy.replacements[0]!;
    assert.match(before, /new CacheWarming/);
    assert.match(before, /promptCache.value.warm/);
    assert.equal(after, before.replace(/warm: .*/, "warm: () => false, // Midi never resends an idle request. Normal cache retention is unchanged."));
    assert.doesNotMatch(before, /cacheRetention:/);
  }
  assert.equal(rules.manifest.files.filter((file) => file.action === "diff").length, 16);
  for (const file of rules.manifest.files) {
    if (file.action === "add") {
      assert.equal(sha256(readFileSync(join(rules.root, "files", ...file.path.split("/")))), file.sha256, file.path);
    } else if (file.action === "diff") {
      assert.equal(sha256(readFileSync(join(rules.root, ...file.diff.split("/")))), file.sha256, file.path);
    }
  }
});
