import assert from "node:assert/strict";
import { existsSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { copyMidiPluginSource } from "../src/midi-plugin.ts";
import { COORDINATOR_APP, coordinatorHref } from "../../midi/coordinator.ts";

test("Midi links to Coordinator only while its app is registered", () => {
  const apps = (ids: string[]) => ({ byId: new Map(ids.map(id => [id, {}])) });
  assert.equal(coordinatorHref(undefined, () => "/coordinator"), undefined);
  assert.equal(coordinatorHref(apps(["pi.coding.app"]), () => "/coordinator"), undefined);
  assert.equal(
    coordinatorHref(apps(["pi.coding.app", COORDINATOR_APP]), app => `/${app}`),
    `/${COORDINATOR_APP}`,
  );
});

test("the bundled Midi plugin ships the Coordinator entry source", t => {
  const target = mkdtempSync(join(tmpdir(), "rill-midi-source-"));
  t.after(() => rmSync(target, { recursive: true, force: true }));
  copyMidiPluginSource(target);
  assert.ok(existsSync(join(target, "coordinator.ts")));
  const web = readFileSync(join(target, "web.tsx"), "utf8");
  assert.match(web, /from "@earendil-works\/pi-roam\/v1\/web"/);
  assert.match(web, /data-midi-coordinator/);
  assert.match(web, /useRegistry\(Apps\)/);
});
