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

function quiet(t: TestContext, prefix: string) {
  const home = mkdtempSync(join(tmpdir(), "rill-patch-"));
  t.after(() => rmSync(home, { recursive: true, force: true }));
  const official = join(home, ".local/share/rill-midi");
  const packageRoot = join(official, "lib/node_modules/@earendil-works/pi-roam");
  const entry = join(packageRoot, "dist/pi-roam.js");
  mkdirSync(dirname(entry), { recursive: true });
  mkdirSync(join(official, "bin"), { recursive: true });
  symlinkSync("../lib/node_modules/@earendil-works/pi-roam/dist/pi-roam.js", join(official, "bin/pi-roam"));
  writeFileSync(entry, "#!/usr/bin/env node\n", { mode: 0o700 });
  writeFileSync(join(packageRoot, "package.json"), JSON.stringify({ name: "@earendil-works/pi-roam", version: "1.0.0" }));
  const original = "export const value = 'upstream';\n";
  mkdirSync(join(packageRoot, "plugins"), { recursive: true });
  writeFileSync(join(packageRoot, "plugins/a.ts"), original);
  const bundleOriginal = "export const marker = 'UPSTREAM';\n";
  const bundlePatched = "export const marker = 'PATCHED';\n";
  mkdirSync(join(packageRoot, "dist"), { recursive: true });
  writeFileSync(join(packageRoot, "dist/bundle.js"), bundleOriginal);

  const patchRoot = join(home, "patch");
  const patched = "export const value = 'patched';\n";
  const added = "export const added = true;\n";
  mkdirSync(join(patchRoot, "files/plugins"), { recursive: true });
  writeFileSync(join(patchRoot, "files/plugins/a.ts"), patched);
  writeFileSync(join(patchRoot, "files/plugins/new.ts"), added);
  writeFileSync(join(patchRoot, "manifest.json"), JSON.stringify({
    package: "@earendil-works/pi-roam",
    version: "1.0.0",
    reason: "test",
    files: [
      { path: "plugins/a.ts", upstream: sha256(original), patched: sha256(patched) },
      { path: "plugins/new.ts", upstream: null, patched: sha256(added) },
      {
        path: "dist/bundle.js",
        upstream: sha256(bundleOriginal),
        patched: sha256(bundlePatched),
        replacements: [{ before: "'UPSTREAM'", after: "'PATCHED'" }],
      },
    ],
  }));
  return { home, official, packageRoot, entry, patchRoot, original, patched, added, bundleOriginal, bundlePatched };
}

test("patch applies to a separate copy, is repeatable and leaves the official package intact", t => {
  const f = quiet(t, "unused");
  assert.equal(roamPatchStatus({ home: f.home, patchRoot: f.patchRoot }).state, "not_applied");
  const applied = applyRoamPatch({ home: f.home, patchRoot: f.patchRoot });
  assert.equal(applied.prefix, join(f.home, ".local/share/rill-midi-patched"));
  assert.equal(readFileSync(join(f.packageRoot, "plugins/a.ts"), "utf8"), f.original);
  assert.equal(readFileSync(join(f.packageRoot, "dist/bundle.js"), "utf8"), f.bundleOriginal);
  assert.equal(existsSync(join(f.packageRoot, "plugins/new.ts")), false);
  const stagedRoot = join(applied.prefix, "lib/node_modules/@earendil-works/pi-roam");
  assert.equal(readFileSync(join(stagedRoot, "plugins/a.ts"), "utf8"), f.patched);
  assert.equal(readFileSync(join(stagedRoot, "plugins/new.ts"), "utf8"), f.added);
  assert.equal(readFileSync(join(stagedRoot, "dist/bundle.js"), "utf8"), f.bundlePatched);
  const first = verifyRoamPatch({ home: f.home, patchRoot: f.patchRoot });
  assert.equal(first.bin, join(applied.prefix, "bin/pi-roam"));
  assert.equal(first.entry, join(stagedRoot, "dist/pi-roam.js"));
  assert.equal(roamPatchStatus({ home: f.home, patchRoot: f.patchRoot }).state, "applied");
  const again = applyRoamPatch({ home: f.home, patchRoot: f.patchRoot });
  assert.equal(again.prefix, applied.prefix);
  assert.equal(readFileSync(join(stagedRoot, "plugins/a.ts"), "utf8"), f.patched);

  writeFileSync(join(stagedRoot, "plugins/a.ts"), "tampered");
  assert.throws(() => verifyRoamPatch({ home: f.home, patchRoot: f.patchRoot }), /patch is not ready/);
  assert.equal(roamPatchStatus({ home: f.home, patchRoot: f.patchRoot }).state, "not_applied");
  applyRoamPatch({ home: f.home, patchRoot: f.patchRoot });
  assert.equal(readFileSync(join(stagedRoot, "plugins/a.ts"), "utf8"), f.patched);
});

test("patch refuses incompatible upstream versions, changed files and existing additions", t => {
  const f = quiet(t, "unused");
  writeFileSync(join(f.packageRoot, "package.json"), JSON.stringify({ name: "@earendil-works/pi-roam", version: "1.0.1" }));
  assert.throws(() => applyRoamPatch({ home: f.home, patchRoot: f.patchRoot }), /Incompatible .* release 1\.0\.1/);
  assert.equal(existsSync(join(f.home, ".local/share/rill-midi-patched")), false);
  assert.equal(roamPatchStatus({ home: f.home, patchRoot: f.patchRoot }).state, "incompatible");

  writeFileSync(join(f.packageRoot, "package.json"), JSON.stringify({ name: "@earendil-works/pi-roam", version: "1.0.0" }));
  writeFileSync(join(f.packageRoot, "plugins/a.ts"), "unexpected upstream");
  assert.throws(() => applyRoamPatch({ home: f.home, patchRoot: f.patchRoot }), /does not match the patch/);
  assert.equal(readFileSync(join(f.packageRoot, "plugins/a.ts"), "utf8"), "unexpected upstream");
  assert.equal(existsSync(join(f.home, ".local/share/rill-midi-patched")), false);

  writeFileSync(join(f.packageRoot, "plugins/a.ts"), f.original);
  writeFileSync(join(f.packageRoot, "plugins/new.ts"), "already present");
  assert.throws(() => applyRoamPatch({ home: f.home, patchRoot: f.patchRoot }), /upstream now has plugins\/new\.ts/);
  assert.equal(existsSync(join(f.home, ".local/share/rill-midi-patched")), false);

  const bad = join(f.home, "bad-patch");
  mkdirSync(join(bad, "files/plugins"), { recursive: true });
  writeFileSync(join(bad, "manifest.json"), "{broken");
  assert.throws(() => applyRoamPatch({ home: f.home, patchRoot: bad }), /Invalid Pi Roam patch manifest/);
  writeFileSync(join(bad, "manifest.json"), JSON.stringify({
    package: "@earendil-works/pi-roam", version: "1.0.0",
    files: [{ path: "plugins/a.ts", upstream: sha256(f.original), patched: sha256("different source") }],
  }));
  writeFileSync(join(bad, "files/plugins/a.ts"), f.patched);
  assert.throws(() => applyRoamPatch({ home: f.home, patchRoot: bad }), /does not match its manifest/);
});

test("patch replacements must match once and match their declared result", t => {
  const f = quiet(t, "unused");
  const bad = join(f.home, "bad-replacement");
  mkdirSync(join(bad, "files/plugins"), { recursive: true });
  writeFileSync(join(bad, "files/plugins/a.ts"), f.patched);
  writeFileSync(join(bad, "files/plugins/new.ts"), f.added);
  const write = (replacements: unknown, patched: string, upstream = f.bundleOriginal) => {
    writeFileSync(join(bad, "manifest.json"), JSON.stringify({
      package: "@earendil-works/pi-roam",
      version: "1.0.0",
      files: [
        { path: "plugins/a.ts", upstream: sha256(f.original), patched: sha256(f.patched) },
        { path: "plugins/new.ts", upstream: null, patched: sha256(f.added) },
        { path: "dist/bundle.js", upstream: sha256(upstream), patched, replacements },
      ],
    }));
  };
  write([{ before: "'MISSING'", after: "'PATCHED'" }], sha256(f.bundlePatched));
  assert.throws(() => applyRoamPatch({ home: f.home, patchRoot: bad }), /did not match once/);
  write([{ before: "e", after: "E" }], sha256(f.bundlePatched));
  assert.throws(() => applyRoamPatch({ home: f.home, patchRoot: bad }), /did not match once/);
  write([{ before: "'UPSTREAM'", after: "'OTHER'" }], sha256(f.bundlePatched));
  assert.throws(() => applyRoamPatch({ home: f.home, patchRoot: bad }), /does not match its manifest/);
  write([], sha256(f.bundlePatched));
  assert.throws(() => applyRoamPatch({ home: f.home, patchRoot: bad }), /Invalid replacements/);
  write([{ before: "", after: "x" }], sha256(f.bundlePatched));
  assert.throws(() => applyRoamPatch({ home: f.home, patchRoot: bad }), /Invalid replacement/);
  write([{ before: "'UPSTREAM'", after: "'PATCHED'" }], sha256(f.bundlePatched), "changed upstream");
  assert.throws(() => applyRoamPatch({ home: f.home, patchRoot: bad }), /does not match the patch/);
  assert.equal(existsSync(join(f.home, ".local/share/rill-midi-patched")), false);
});

test("repository patch manifest keeps bundle replacements and matching source files", () => {
  const patch = readPatchManifest(DEFAULT_PATCH_ROOT);
  assert.equal(patch.manifest.package, "@earendil-works/pi-roam");
  assert.equal(patch.manifest.version, "1.12.0");
  const byPath = new Map(patch.manifest.files.map((file) => [file.path, file]));
  for (const bundle of ["dist/main.js", "dist/worker.js"]) {
    const file = byPath.get(bundle);
    assert.ok(file?.replacements?.length, `${bundle} has replacements`);
    assert.notEqual(file.upstream, null);
    for (const replacement of file.replacements) {
      assert.ok(replacement.before.length > 0 && replacement.after.length > 0);
      assert.notEqual(replacement.before, replacement.after);
    }
  }
  assert.equal(byPath.get("plugins/discovery-policy.ts")?.upstream, null);
  for (const file of patch.manifest.files) {
    if (file.replacements) continue;
    const source = join(patch.root, "files", ...file.path.split("/"));
    assert.equal(sha256(readFileSync(source)), file.patched, file.path);
  }
});
