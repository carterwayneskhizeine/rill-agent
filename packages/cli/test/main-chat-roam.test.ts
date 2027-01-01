import assert from "node:assert/strict";
import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { homedir, tmpdir } from "node:os";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import test from "node:test";
import { stagePluginRepository } from "../src/midi-compat.ts";

function roamRoot() {
  const candidates = [
    process.env.RILL_PI_ROAM_ROOT,
    join(homedir(), ".local/share/rill-midi-patched/lib/node_modules/@earendil-works/pi-roam"),
    join(homedir(), ".local/share/rill-midi/lib/node_modules/@earendil-works/pi-roam"),
  ].filter((path): path is string => !!path);
  return candidates.find(path => existsSync(join(path, "dist/src/api/v1/index.js")));
}

const skip = roamRoot() ? false : "Pi Roam is not installed; run the main chat checks where Midi Rill's installer is available";

async function fixture(t: test.TestContext) {
  const root = roamRoot();
  if (!root) return undefined;
  const api = await import(pathToFileURL(join(root, "dist/src/api/v1/index.js")).href);
  const testing = await import(pathToFileURL(join(root, "dist/src/api/v1/testing.js")).href);
  const { SessionWorkspace } = await import(pathToFileURL(join(root, "dist/plugins/sessions/contract.js")).href);
  const { MyPreferences } = await import(pathToFileURL(join(root, "dist/plugins/preferences/contract.js")).href);
  const tmp = mkdtempSync(join(tmpdir(), "rill-main-chat-roam-"));
  const memoryRoot = join(tmp, "memory");
  mkdirSync(memoryRoot, { mode: 0o700 });
  const envKeys = ["RILL_MEMORY_ROOT", "RILL_MEMORY_QUIET_MS", "RILL_MEMORY_SWEEP_START_MS", "RILL_MEMORY_SWEEP_MS"] as const;
  const previousEnv = Object.fromEntries(envKeys.map(key => [key, process.env[key]]));
  process.env.RILL_MEMORY_ROOT = memoryRoot;
  process.env.RILL_MEMORY_QUIET_MS = "0";
  process.env.RILL_MEMORY_SWEEP_START_MS = "600000";
  process.env.RILL_MEMORY_SWEEP_MS = "600000";
  t.after(() => {
    for (const key of envKeys) {
      if (previousEnv[key] === undefined) delete process.env[key];
      else process.env[key] = previousEnv[key];
    }
    rmSync(tmp, { recursive: true, force: true });
  });
  const plugin = join(tmp, "plugin");
  stagePluginRepository(plugin, root);
  const server = await testing.testServer({
    plugins: [plugin, testing.TEST_PLACES, testing.TEST_MODEL_PROVIDER],
  }, api.BACKGROUND_CONTEXT);
  t.after(() => server.close(api.BACKGROUND_CONTEXT));
  const by = await testing.owner(server, api.BACKGROUND_CONTEXT);
  const client = await server.client(by, api.BACKGROUND_CONTEXT);
  const things = await testing.thingsStore(server.host, api.BACKGROUND_CONTEXT);
  const { mainChat, memory, primary } = await import(pathToFileURL(join(plugin, "contract.ts")).href);
  const context = api.BACKGROUND_CONTEXT;
  const open = async (who: any = client) => JSON.parse(await who.root(async (ctx: any) =>
    (await ctx.get(mainChat, {})).open({}, ctx), context));
  const openWith = async (clientForOpen: any) => JSON.parse(await clientForOpen.root(async (ctx: any) =>
    (await ctx.get(mainChat, {})).open({}, ctx), context));
  const resolveAsServer = async (person: string) => JSON.parse(await server.host.root(async (ctx: any) =>
    (await ctx.get(mainChat, {})).resolve({ person }, ctx), context, { principal: { kind: "server" } }));
  const resolveAsOwner = async (person: string, who: any = client) => JSON.parse(await who.root(async (ctx: any) =>
    (await ctx.get(mainChat, {})).resolve({ person }, ctx), context));
  const setPrimary = async (session: string | null) => await client.root(async (ctx: any) => {
    const mine = await ctx.get(MyPreferences, { key: primary.name });
    await mine.set({ version: primary.version, value: session }, ctx);
  }, context);
  const primaryValue = async () => await client.root(async (ctx: any) => {
    const mine = await ctx.get(MyPreferences, { key: primary.name });
    return mine.current.value.value;
  }, context);
  const makeSession = async (name: string, shared = false) => await things.makeWorkspace({
    kind: SessionWorkspace.name,
    workspace: things.pi,
    name,
    input: { shared, nameFromFirstMessage: false },
    by: { kind: "person", person: by.person },
  }, context);
  const workspace = async (session: string) => await things.workspace(session, context);
  const children = async () => await things.children(things.pi, context);
  const manage = async (args: Record<string, unknown> = {}) => JSON.parse(await client.root(async (ctx: any) =>
    (await ctx.get(memory, {})).manage({
      action: "files", path: "", title: "", description: "", content: "", links: "",
      expectedVersion: "", changeId: "", side: "before", query: "", paused: "", text: "", limit: "100",
      newPath: "", sha: "", remote: "", commitPath: "", ...args,
    }, ctx), context));
  return {
    tmp, api, testing, plugin, server, by, client, things, context,
    mainChat, memory, primary, SessionWorkspace,
    open, openWith, resolveAsServer, resolveAsOwner, setPrimary, primaryValue,
    makeSession, workspace, children, manage,
  };
}

test("first open creates one private Rill main chat; repeated and concurrent opens reuse it", { skip }, async t => {
  const f = (await fixture(t))!;
  const first = await f.open();
  assert.equal(first.status, "ok");
  assert.equal(first.created, true);
  assert.equal(first.migrated, false);
  assert.equal(first.generation, 1);
  const info = await f.workspace(first.session);
  assert.equal(info?.name, "Rill");
  assert.equal(info?.private, true);
  assert.equal(info?.kind, f.SessionWorkspace.name);

  const second = await f.open();
  assert.deepEqual({ ...second }, { ...first, created: false });

  const client2 = await f.server.client(f.by, f.context);
  const results = await Promise.all([
    f.open(), f.openWith(client2), f.open(), f.openWith(client2), f.open(),
  ]);
  assert.ok(results.every(result => result.status === "ok" && result.session === first.session));
  const sessionsNamedRill = (await f.children()).filter((row: any) => row.kind === f.SessionWorkspace.name && row.name === "Rill" && row.archivedAt === 0);
  assert.equal(sessionsNamedRill.length, 1);

  const unresolved = await f.resolveAsServer("");
  assert.equal(unresolved.status, "denied");
  const other = await f.testing.person(f.server, { name: "Other" }, f.context);
  assert.equal((await f.resolveAsServer(other.person)).status, "denied");
  const asOwner = await f.resolveAsOwner(f.by.person);
  assert.equal(asOwner.status, "ok");
  assert.equal(asOwner.session, first.session);
  assert.equal((await f.resolveAsOwner(other.person)).status, "denied");
  assert.equal((await f.resolveAsServer(f.by.person)).session, first.session);

  const otherClient = await f.server.client(other, f.context);
  await assert.rejects(() => otherClient.root(async (ctx: any) =>
    (await ctx.get(f.mainChat, {})).open({}, ctx), f.context));
  await assert.rejects(() => otherClient.root(async (ctx: any) =>
    (await ctx.get(f.mainChat, {})).resolve({ person: other.person }, ctx), f.context));

  const unrelated = await f.makeSession("Rill");
  assert.notEqual(unrelated, first.session);
  assert.equal((await f.resolveAsServer(f.by.person)).session, first.session);
  assert.equal((await f.open()).session, first.session);
});

test("legacy selected private primary chat is adopted once and its old preference is cleared", { skip }, async t => {
  const f = (await fixture(t))!;
  const legacy = await f.makeSession("Old main chat");
  await f.setPrimary(legacy);
  assert.equal(await f.primaryValue(), legacy);

  const migrated = await f.open();
  assert.equal(migrated.status, "ok");
  assert.equal(migrated.migrated, true);
  assert.equal(migrated.created, false);
  assert.equal(migrated.session, legacy);
  assert.equal((await f.workspace(legacy))?.name, "Old main chat");
  assert.equal(await f.primaryValue(), null);
  assert.equal((await f.resolveAsServer(f.by.person)).session, legacy);

  const again = await f.open();
  assert.equal(again.status, "ok");
  assert.equal(again.session, legacy);
  assert.equal(again.created, false);
  assert.equal(again.migrated, false);
  assert.equal((await f.children()).filter((row: any) => row.name === "Rill" && row.archivedAt === 0).length, 0);
});

test("old primary that is archived or shared is not adopted and does not resurrect", { skip }, async t => {
  const archivedFixture = (await fixture(t))!;
  const archived = await archivedFixture.makeSession("Old archived");
  for (let attempt = 0; ; attempt++) {
    try {
      await archivedFixture.things.setArchived({ parent: archivedFixture.things.pi, workspace: archived, archived: true }, archivedFixture.context);
      break;
    } catch (error) {
      if (attempt > 100 || !String(error).includes("still being made")) throw error;
      await new Promise(resolve => setTimeout(resolve, 20));
    }
  }
  await archivedFixture.setPrimary(archived);
  const opened = await archivedFixture.open();
  assert.equal(opened.status, "ok");
  assert.equal(opened.migrated, false);
  assert.equal(opened.created, true);
  assert.notEqual(opened.session, archived);
  assert.ok((await archivedFixture.workspace(archived))!.archivedAt > 0);

  const sharedFixture = (await fixture(t))!;
  const shared = await sharedFixture.makeSession("Old shared", true);
  await sharedFixture.setPrimary(shared);
  const second = await sharedFixture.open();
  assert.equal(second.status, "ok");
  assert.equal(second.migrated, false);
  assert.equal(second.created, true);
  assert.notEqual(second.session, shared);
  assert.equal(await sharedFixture.primaryValue(), null);
});

test("rename, archive and delete retire the old main chat; the next open creates a replacement", { skip }, async t => {
  const f = (await fixture(t))!;
  const first = await f.open();
  await f.makeSession("Rill");
  assert.equal((await f.resolveAsServer(f.by.person)).session, first.session);

  await f.things.renameWorkspace({ workspace: first.session, name: "Renamed main" }, f.context);
  const renamed = await f.resolveAsServer(f.by.person);
  assert.equal(renamed.status, "retired");
  assert.equal(renamed.session, undefined);
  const second = await f.open();
  assert.equal(second.status, "ok");
  assert.equal(second.created, true);
  assert.equal(second.replacement, true);
  assert.equal(second.generation, 2);
  assert.notEqual(second.session, first.session);
  assert.equal((await f.workspace(first.session))?.name, "Renamed main");
  assert.equal((await f.workspace(second.session))?.name, "Rill");

  await f.things.setArchived({ parent: f.things.pi, workspace: second.session, archived: true }, f.context);
  assert.equal((await f.resolveAsServer(f.by.person)).status, "retired");
  const third = await f.open();
  assert.equal(third.status, "ok");
  assert.notEqual(third.session, second.session);
  assert.equal(third.generation, 3);
  assert.ok((await f.workspace(second.session))?.archivedAt > 0);

  await f.things.removeWorkspace({ workspace: third.session, parent: f.things.pi }, f.context);
  assert.equal((await f.resolveAsServer(f.by.person)).status, "retired");
  assert.equal(await f.workspace(third.session), undefined);
  const fourth = await f.open();
  assert.equal(fourth.status, "ok");
  assert.notEqual(fourth.session, third.session);
  assert.equal(fourth.generation, 4);
  assert.equal(await f.workspace(third.session), undefined);
  assert.equal((await f.workspace(first.session))?.name, "Renamed main");
  assert.equal((await f.resolveAsServer(f.by.person)).session, fourth.session);
});

test("main chat identity survives a server restart and keeps the owner's memory", { skip }, async t => {
  const f = (await fixture(t))!;
  const first = await f.open();
  await f.manage({ action: "save", path: "human.md", title: "Profile", description: "Owner profile", content: "Owns a harbor boat.", expectedVersion: "" });
  const next = await f.server.restart(f.context);
  t.after(() => next.close(f.context));
  const by = await f.testing.owner(next, f.context);
  const client = await next.client(by, f.context);
  const { mainChat } = await import(pathToFileURL(join(f.plugin, "contract.ts")).href);
  const reopened = JSON.parse(await client.root(async (ctx: any) =>
    (await ctx.get(mainChat, {})).open({}, ctx), f.context));
  assert.equal(reopened.status, "ok");
  assert.equal(reopened.session, first.session);
  assert.equal(reopened.generation, first.generation);
  assert.equal(reopened.created, false);
  const profile = await client.root(async (ctx: any) =>
    (await ctx.get(f.memory, {})).manage({
      action: "file", path: "human.md", title: "", description: "", content: "", links: "",
      newPath: "", sha: "", remote: "", commitPath: "",
      expectedVersion: "", changeId: "", side: "before", query: "", paused: "", text: "", limit: "100",
    }, ctx), f.context);
  assert.match(JSON.parse(profile).doc.content, /harbor boat/);
});
