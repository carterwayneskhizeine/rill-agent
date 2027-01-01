import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { existsSync, lstatSync, mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { openNodeSqliteDatabase } from "@earendil-works/chord/sqlite/node";
import { openMemory } from "../../midi/memory.ts";

async function waitFor<T>(check: () => Promise<T | undefined | false>, timeoutMs = 8000): Promise<T> {
  const started = Date.now();
  for (;;) {
    const value = await check();
    if (value) return value;
    if (Date.now() - started > timeoutMs) throw Error("Timed out waiting for background memory push");
    await new Promise(resolve => setTimeout(resolve, 25));
  }
}
function git(args: string[], env: Record<string, string> = {}) {
  return execFileSync("git", args, { encoding: "utf8", env: { ...process.env, GIT_TERMINAL_PROMPT: "0", ...env } }).trim();
}
function bareRemote(root: string, name: string) {
  const bare = join(root, name);
  mkdirSync(bare, { recursive: true });
  git(["init", "--bare", bare]);
  return `file://${bare}`;
}
async function setup(t: test.TestContext) {
  const root = mkdtempSync(join(tmpdir(), "rill-memory-memfs-"));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  process.env.RILL_MEMORY_PUSH_RETRY_MS = "10";
  process.env.RILL_MEMORY_PUSH_ATTEMPTS = "2";
  const store = await openMemory(join(root, "store"), openNodeSqliteDatabase);
  t.after(() => store.close());
  return { root, store, dir: join(root, "store") };
}

test("schema 3 memory migrates to MemFS v2 with content, history, tombstones and old path aliases", async t => {
  const root = mkdtempSync(join(tmpdir(), "rill-memory-schema3-"));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const dir = join(root, "store");
  mkdirSync(join(dir, "files", "core"), { recursive: true, mode: 0o700 });
  mkdirSync(join(dir, "files", "topics", "work"), { recursive: true, mode: 0o700 });
  writeFileSync(join(dir, "files", "core", "profile.md"),
    '---\ntitle: "Profile"\ndescription: "Owner profile"\nlinks: ["topics/work/office.md"]\nlegacy_id: "old-profile"\n---\n\n# Profile\n\nLives in Guiyang and works on Rill.\n');
  writeFileSync(join(dir, "files", "topics", "work", "office.md"),
    '---\ntitle: "Office"\ndescription: "Work office"\nlinks: ["core/profile.md"]\n---\n\n# Office\n\nOffice is near the river.\n');
  writeFileSync(join(dir, "human.md"), "partial interrupted file\n");
  writeFileSync(join(dir, "memory.state.json"), '{"legacy":true}\n');
  writeFileSync(join(dir, "aa152da8-07fc-4901-8d9b-0d1ce566e902.md"), "Legacy linked record\n");
  const db = await openNodeSqliteDatabase(join(dir, "memory.sqlite"));
  await db.exec(`
    CREATE TABLE meta(key TEXT PRIMARY KEY, value TEXT);
    CREATE TABLE files(path TEXT PRIMARY KEY, title TEXT, description TEXT, category TEXT, core INTEGER, links TEXT,
      version INTEGER, updated_at INTEGER, hash TEXT, size INTEGER, legacy_id TEXT, legacy_kind TEXT, legacy_scope TEXT,
      legacy_date TEXT, legacy_source TEXT, provenance TEXT, extra TEXT);
    CREATE TABLE changes(id INTEGER PRIMARY KEY AUTOINCREMENT, at INTEGER, author TEXT, operation TEXT, path TEXT,
      before TEXT, after TEXT, summary TEXT, session TEXT, entry TEXT, evidence TEXT, grp TEXT, version INTEGER);
    CREATE TABLE tombstones(id INTEGER PRIMARY KEY AUTOINCREMENT, kind TEXT, key TEXT UNIQUE, at INTEGER, data TEXT);
    CREATE TABLE legacy_ids(old_id TEXT PRIMARY KEY, path TEXT, status TEXT, version INTEGER, revision TEXT, data TEXT);
  `);
  const now = Date.now();
  await db.run("INSERT INTO meta VALUES(?,?)", "schema", "3");
  await db.run("INSERT INTO meta VALUES(?,?)", "generation", "7");
  await db.run("INSERT INTO files VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)",
    "core/profile.md", "Profile", "Owner profile", "core", 1, '["topics/work/office.md"]', 2, now, "hash-a", 50, "old-profile", "fact", "Personal", "2026-01-01", "owner", null, null);
  await db.run("INSERT INTO files VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)",
    "topics/work/office.md", "Office", "Work office", "work", 0, '["core/profile.md"]', 4, now, "hash-b", 40, null, null, null, null, null, null, null);
  await db.run("INSERT INTO changes(at,author,operation,path,before,after,summary,session,entry,evidence,grp,version) VALUES(?,?,?,?,?,?,?,?,?,?,?,?)",
    now - 5000, "assistant", "create", "topics/work/office.md", null, "Office is near the river.", "Added office", "session-old", "44", "the office is near the river", "run-1", 4);
  await db.run("INSERT INTO changes(at,author,operation,path,before,after,summary,session,entry,evidence,grp,version) VALUES(?,?,?,?,?,?,?,?,?,?,?,?)",
    now - 4000, "assistant", "update", "core/profile.md", "Old profile", "Lives in Guiyang.", "Moved profile", "session-old", "45", "I live in Guiyang", "run-1", 2);
  await db.run("INSERT INTO tombstones(kind,key,at,data) VALUES(?,?,?,?)",
    "path", "path:topics/work/secret.md", now, JSON.stringify({ path: "topics/work/secret.md" }));
  await db.run("INSERT INTO legacy_ids VALUES(?,?,?,?,?,?)", "old-profile", "core/profile.md", "active", 2, null, null);
  await db.close();

  const store = await openMemory(dir, openNodeSqliteDatabase);
  t.after(() => store.close());
  const verify = await store.verify();
  assert.equal(verify.ok, true);
  const docs = await store.listMeta();
  const paths = docs.map(doc => doc.path).sort();
  assert.ok(paths.includes("human.md"));
  assert.ok(paths.includes("work/office.md"));
  assert.ok(paths.includes("work/MEMORY.md"));
  assert.ok(paths.includes("MEMORY.md"));
  assert.equal(paths.includes("core/profile.md"), false);
  assert.equal(paths.includes("topics/work/office.md"), false);
  const human = await store.getDoc("human.md");
  assert.match(human!.content, /Lives in Guiyang and works on Rill\./);
  assert.equal((await store.getDoc("core/profile.md"))?.path, "human.md");
  const office = await store.getDoc("topics/work/office.md");
  assert.equal(office?.path, "work/office.md");
  assert.match(office!.content, /Office is near the river/);
  assert.match(office!.content, /\]\(\.\.\/human\.md\)/, "old frontmatter links became relative Markdown links");
  const officeRaw = readFileSync(join(dir, "work", "office.md"), "utf8");
  assert.match(officeRaw, /^---\nname: Office\ndescription: Work office\n---\n/);
  assert.doesNotMatch(officeRaw, /title:/);
  const history = await store.listChanges({ path: "work/office.md" });
  assert.ok(history.some(change => change.session === "session-old" && change.entry === "44" && change.evidence === "the office is near the river"));
  assert.ok((await store.listChanges({ path: "human.md" })).some(change => change.session === "session-old" && change.entry === "45"));
  assert.equal(existsSync(join(dir, "files")), false, "legacy files folder is removed after migration");
  await assert.rejects(store.saveDoc({ path: "work/secret.md", title: "Secret", description: "Old secret", content: "old note", author: "assistant" }), /forgotten/);
  const backup = await store.exportBackup();
  assert.ok(backup.pathAliases?.some(alias => alias.oldPath === "topics/work/office.md" && alias.newPath === "work/office.md"));
  assert.ok(backup.tombstones?.some(item => item.kind === "path"));
  assert.ok((await store.gitHistory({ limit: 10 })).length >= 1);
  assert.equal(await store.getDoc("old-profile").then(doc => doc?.path), "human.md");
  const trackedFiles = () => git(["-C", dir, "ls-files"]).split("\n").filter(Boolean);
  assert.equal(trackedFiles().includes("memory.state.json"), false, "legacy state file is not committed");
  assert.equal(trackedFiles().includes("aa152da8-07fc-4901-8d9b-0d1ce566e902.md"), false, "legacy root record file is not committed");
  assert.ok(trackedFiles().includes("human.md"));
  assert.equal(git(["-C", dir, "status", "--porcelain"]), "", "ignored legacy files leave no untracked status");
  git(["-C", dir, "add", "-f", "memory.state.json", "aa152da8-07fc-4901-8d9b-0d1ce566e902.md"]);
  git(["-C", dir, "commit", "-m", "accidental legacy commit"]);
  assert.ok(trackedFiles().includes("aa152da8-07fc-4901-8d9b-0d1ce566e902.md"));
  await store.saveDoc({ path: "work/follow-up.md", title: "Follow up", description: "Follow up note", content: "Next step.", author: "owner" });
  assert.equal(trackedFiles().includes("memory.state.json"), false, "a later commit untracks legacy state");
  assert.equal(trackedFiles().includes("aa152da8-07fc-4901-8d9b-0d1ce566e902.md"), false, "a later commit untracks legacy root records");
  const lastTreeFiles = git(["-C", dir, "ls-tree", "-r", "--name-only", "HEAD"]).split("\n").filter(Boolean);
  assert.equal(lastTreeFiles.some(path => path === "memory.state.json" || path === "aa152da8-07fc-4901-8d9b-0d1ce566e902.md"), false);
});

test("memory Git commits, local bare remote push, failure recovery and credentials hygiene", async t => {
  const { root, store } = await setup(t);
  const firstRemote = bareRemote(root, "remote-one.git");
  const secondRemote = bareRemote(root, "remote-two.git");
  const status = await store.configureRemote(firstRemote);
  assert.equal(status.remote, firstRemote);
  await store.saveDoc({
    path: "notes/boat.md", title: "Boat", description: "Boat details", content: "Owns a small harbor boat.",
    author: "assistant", session: "session-git", entry: "77", evidence: "my boat is at the harbor", summary: "Saved boat note",
  });
  await waitFor(async () => (await store.gitStatus()).push.state === "ok");
  const expectedName = git(["config", "--global", "--get", "user.name"]);
  const expectedEmail = git(["config", "--global", "--get", "user.email"]);
  const boatChange = (await store.listChanges({ path: "notes/boat.md" }))[0];
  assert.match(boatChange?.commit ?? "", /^[0-9a-f]{40}$/, "each change links to its Git commit");
  const commits = git(["--git-dir", join(root, "remote-one.git"), "log", "--format=%an%x00%ae%x00%s%x00%b%x1e", "main"]).split("\x1e").filter(Boolean);
  const ours = commits.find(item => item.includes("Saved boat note"));
  assert.ok(ours, "commit was pushed to the local bare remote");
  const [authorName, authorEmail, subject, body] = ours!.split("\x00");
  assert.equal(authorName, expectedName, "commit uses the owner's global Git name");
  assert.equal(authorEmail, expectedEmail, "commit uses the owner's global Git email");
  assert.match(subject!, /^memory\(rill\):/);
  assert.match(body!, /Origin: Rill/);
  assert.match(body!, /Source-Session: session-git/);
  assert.match(body!, /Source-Entry: 77/);
  assert.match(body!, /Files: notes\/boat\.md/);
  const configRaw = readFileSync(join(root, "store", ".git", "config"), "utf8");
  assert.doesNotMatch(configRaw, /ghp_|github_pat_|token|password|@github/iu);
  assert.doesNotMatch(configRaw, /x-access-token/iu);

  // Foreground writes succeed even when the remote is unreachable; retry status is recorded.
  await assert.rejects(store.configureRemote("file:///nonexistent/rill-memory-remote.git"), /verify/);
  const unavailable = bareRemote(root, "unavailable.git");
  await store.configureRemote(unavailable);
  rmSync(join(root, "unavailable.git"), { recursive: true, force: true });
  const stillSaved = await store.saveDoc({ path: "notes/tea.md", title: "Tea", description: "Tea", content: "Drinks tea.", author: "owner" });
  assert.equal(stillSaved.path, "notes/tea.md");
  const failed = await waitFor(async () => {
    const value = await store.gitStatus();
    return value.push.state === "error" ? value : undefined;
  });
  assert.ok((failed.push.attempts ?? 0) <= 2);
  assert.ok(failed.push.lastError);
  await store.configureRemote(secondRemote);
  await store.saveDoc({ path: "notes/coffee.md", title: "Coffee", description: "Coffee", content: "Drinks coffee.", author: "owner" });
  await waitFor(async () => (await store.gitStatus()).push.state === "ok");
  const secondLog = git(["--git-dir", join(root, "remote-two.git"), "log", "--format=%s", "main"]);
  assert.match(secondLog, /Drinks coffee|Edited memory|notes\/coffee/);
  assert.ok(secondLog.split("\n").length >= 2, "pending commits from the failed remote are flushed together");

  // A commit failure keeps the pending commit and does not fail the write.
  await store.configureRemote(firstRemote);
  await waitFor(async () => (await store.gitStatus()).push.state === "ok");
  const lock = join(root, "store", ".git", "index.lock");
  writeFileSync(lock, "");
  const afterLock = await store.saveDoc({ path: "notes/lock.md", title: "Lock", description: "Lock test", content: "Saved while Git is locked.", author: "owner" });
  assert.equal(afterLock.path, "notes/lock.md");
  const locked = await store.gitStatus();
  assert.ok(locked.pending >= 1);
  assert.ok(locked.lastError);
  rmSync(lock);
  await store.saveDoc({ path: "notes/unlock.md", title: "Unlock", description: "Unlock test", content: "Saved after unlocking.", author: "owner" });
  const unlocked = await store.gitStatus();
  assert.equal(unlocked.pending, 0);
  assert.equal(unlocked.lastError, undefined);
  const localLog = git(["-C", join(root, "store"), "log", "--format=%s"]);
  assert.match(localLog, /notes\/lock|Saved while|locked|Lock/);
});

test("concurrent writes, rename links, Git undo and forgotten content are safe", async t => {
  const { store } = await setup(t);
  await Promise.all([
    store.saveDoc({ path: "notes/alpha.md", title: "Alpha", description: "Alpha note", content: "Alpha body.", author: "owner" }),
    store.saveDoc({ path: "notes/beta.md", title: "Beta", description: "Beta note", content: "See [alpha](alpha.md).", author: "owner" }),
  ]);
  const alpha = await store.getDoc("notes/alpha.md");
  const beta = await store.getDoc("notes/beta.md");
  assert.equal(alpha?.content, "Alpha body.");
  assert.equal(beta?.content, "See [alpha](alpha.md).");
  assert.ok(beta?.links.includes("notes/alpha.md"));

  const renamed = await store.renameDoc({ path: "notes/alpha.md", newPath: "archive/gamma.md", author: "owner", summary: "Renamed alpha to gamma" });
  assert.equal(renamed.path, "archive/gamma.md");
  assert.equal(renamed.previousPath, "notes/alpha.md");
  assert.equal(existsSync(join(store ? "" : "", "")), true);
  assert.equal((await store.getDoc("notes/alpha.md"))?.path, "archive/gamma.md", "old path resolves through the alias table");
  assert.equal((await store.getDoc("archive/gamma.md"))?.content, "Alpha body.");
  const betaAfter = await store.getDoc("notes/beta.md");
  assert.equal(betaAfter?.content, "See [alpha](../archive/gamma.md).");
  const afterRename = await store.listMeta();
  assert.ok(afterRename.some(doc => doc.path === "archive/MEMORY.md"));
  const notesIndex = (await store.getDoc("notes/MEMORY.md"))?.content ?? "";
  assert.match(notesIndex, /beta\.md/);
  assert.doesNotMatch(notesIndex, /alpha\.md/);
  assert.doesNotMatch(notesIndex, /gamma\.md/);
  assert.match((await store.getDoc("MEMORY.md"))?.content ?? "", /\[MEMORY\]\(notes\/MEMORY\.md\)/);
  const renameCommit = (await store.gitHistory({ path: "archive/gamma.md", limit: 5 }))[0];
  assert.match(renameCommit?.subject ?? "", /Renamed alpha to gamma/);

  await store.saveDoc({ path: "notes/plain.md", title: "Plain", description: "Plain note", content: "Version one.", author: "owner" });
  await store.saveDoc({ path: "notes/plain.md", title: "Plain", description: "Plain note", content: "Version two.", author: "owner" });
  const versionTwo = (await store.gitHistory({ path: "notes/plain.md", limit: 5 }))[0]!;
  const undone = await store.restoreGitCommit(versionTwo.sha, { path: "notes/plain.md", side: "before" });
  assert.equal(undone.skipped.length, 0);
  assert.equal((await store.getDoc("notes/plain.md"))?.content, "Version one.");

  await store.saveDoc({ path: "notes/secret.md", title: "Secret", description: "Secret note", content: "Gate code is 9911.", author: "owner" });
  const createSecret = (await store.gitHistory({ path: "notes/secret.md", limit: 5 }))[0]!;
  await store.deleteDoc({ path: "notes/secret.md", author: "owner", summary: "Forgot gate code" });
  assert.equal(await store.getDoc("notes/secret.md"), undefined);
  assert.equal(await store.gitCommit(createSecret.sha), undefined);
  assert.ok(!(await store.gitHistory()).some(item => item.sha === createSecret.sha));
  assert.doesNotMatch(JSON.stringify(await store.listChanges()), /9911/);
  const resurrect = await store.restoreGitCommit(createSecret.sha, { path: "notes/secret.md", side: "after" });
  assert.equal(resurrect.restored.length, 0);
  assert.ok(resurrect.skipped.some(item => item.path === "notes/secret.md" && /forgotten/.test(item.reason)));
  assert.equal(await store.getDoc("notes/secret.md"), undefined);

  await store.saveDoc({ path: "solo/one.md", title: "One", description: "Only note", content: "Solo body.", author: "owner" });
  assert.match((await store.getDoc("MEMORY.md"))?.content ?? "", /\[MEMORY\]\(solo\/MEMORY\.md\)/);
  await store.deleteDoc({ path: "solo/one.md", author: "owner", summary: "Deleted the only note" });
  const rootIndex = (await store.getDoc("MEMORY.md"))?.content ?? "";
  assert.doesNotMatch(rootIndex, /solo/);
  assert.doesNotMatch(rootIndex, /^\s*[-*]\s+MEMORY\s*$/mu);
  assert.equal(await store.getDoc("solo/MEMORY.md"), undefined);
});

test("backup v2 restores remote configuration and keeps new tombstones", async t => {
  const { root, store } = await setup(t);
  const remote = bareRemote(root, "backup-remote.git");
  const other = bareRemote(root, "other-remote.git");
  await store.configureRemote(remote);
  await store.saveDoc({ path: "notes/keep.md", title: "Keep", description: "Kept note", content: "Original kept text.", author: "owner" });
  await store.saveDoc({ path: "notes/later-forgotten.md", title: "Later", description: "Later forgotten", content: "Will be forgotten.", author: "owner" });
  const backup = await store.exportBackup();
  assert.equal(backup.version, 2);
  assert.equal(backup.gitRemote, remote);
  await store.configureRemote(other);
  await store.saveDoc({ path: "notes/keep.md", title: "Keep", description: "Kept note", content: "Changed text.", author: "owner" });
  await store.deleteDoc({ path: "notes/later-forgotten.md", author: "owner", summary: "Forgot later note" });
  const restored = await store.restoreBackup(JSON.stringify(backup));
  assert.ok(restored.restored.includes("notes/keep.md"));
  assert.equal(restored.restored.includes("notes/later-forgotten.md"), false);
  assert.ok(restored.skipped.some(item => item.path === "notes/later-forgotten.md" && /forgotten/.test(item.reason)));
  assert.equal((await store.getDoc("notes/keep.md"))?.content, "Original kept text.");
  assert.equal(await store.getDoc("notes/later-forgotten.md"), undefined);
  assert.equal((await store.gitStatus()).remote, remote, "backup restore restores the configured Git remote");
  const unapproved = bareRemote(root, "unapproved.git");
  await store.restoreBackup(JSON.stringify({ ...backup, gitRemote: unapproved }));
  assert.equal((await store.gitStatus()).remote, remote);
  assert.equal(existsSync(join(root, "unapproved.git/refs/heads/main")), false);
});

test("memory filesystem and Git reject symlinks and path escapes without reading outside files", async t => {
  const root = mkdtempSync(join(tmpdir(), "rill-memory-symlink-"));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const dir = join(root, "store");
  const outside = join(root, "outside.md");
  const outsideDir = join(root, "outside-dir");
  mkdirSync(outsideDir, { recursive: true, mode: 0o700 });
  writeFileSync(outside, "Secret outside content.\n");
  writeFileSync(join(outsideDir, "hidden.md"), "---\nname: Hidden\ndescription: Outside note\n---\n\nHidden content.\n");
  const first = await openMemory(dir, openNodeSqliteDatabase);
  await first.saveDoc({ path: "notes/safe.md", title: "Safe", description: "Safe note", content: "Safe body.", author: "owner" });
  await first.close();
  mkdirSync(join(dir, "notes"), { recursive: true, mode: 0o700 });
  symlinkSync(outside, join(dir, "notes", "escape.md"));
  symlinkSync(outsideDir, join(dir, "linked"));

  const second = await openMemory(dir, openNodeSqliteDatabase);
  t.after(() => second.close());
  const docs = await second.listMeta();
  assert.equal(docs.some(doc => doc.path === "notes/escape.md"), false);
  assert.equal(docs.some(doc => doc.path.startsWith("linked/")), false);
  assert.equal(await second.getDoc("notes/escape.md"), undefined);
  assert.equal(await second.searchDocs("Hidden|outside").then(hits => hits.some(hit => /escape|hidden|linked/.test(hit.path))), false);
  await assert.rejects(second.saveDoc({ path: "notes/escape.md", title: "Escape", description: "Escape note", content: "Overwrite.", author: "owner" }), /Unsafe memory file/);
  assert.equal(readFileSync(outside, "utf8"), "Secret outside content.\n");
  assert.ok(readFileSync(join(outsideDir, "hidden.md"), "utf8").includes("Hidden content"));
  await second.saveDoc({ path: "notes/normal.md", title: "Normal", description: "Normal note", content: "Normal body.", author: "owner" });
  const tracked = git(["-C", dir, "ls-files"]).split("\n").filter(Boolean);
  assert.ok(tracked.includes("notes/normal.md"));
  assert.equal(tracked.includes("notes/escape.md"), false, "a symlink is not committed to memory Git");
  assert.equal(tracked.some(path => path.startsWith("linked/")), false);
  const tree = git(["-C", dir, "ls-tree", "-r", "HEAD"]);
  assert.doesNotMatch(tree, /^120000/m);

  const history = await second.listChanges({ path: "notes/safe.md" });
  assert.equal(history.some(change => /Secret outside|Hidden content/.test(change.after ?? "")), false);
});

test("a non-fast-forward remote conflict keeps local memory and recovers after the remote is fixed", async t => {
  const { root, store } = await setup(t);
  const remote = bareRemote(root, "conflict-remote.git");
  const remoteDir = join(root, "conflict-remote.git");
  await store.configureRemote(remote);
  await store.saveDoc({ path: "notes/boat.md", title: "Boat", description: "Boat note", content: "Owns a harbor boat.", author: "owner" });
  await waitFor(async () => (await store.gitStatus()).push.state === "ok");
  const common = git(["--git-dir", remoteDir, "rev-parse", "refs/heads/main"]);
  const clone = join(root, "other-clone");
  git(["clone", "--branch", "main", remote, clone]);
  const name = git(["config", "--global", "--get", "user.name"]);
  const email = git(["config", "--global", "--get", "user.email"]);
  mkdirSync(join(clone, "notes"), { recursive: true });
  writeFileSync(join(clone, "notes", "remote-note.md"), "---\nname: Remote\ndescription: Diverged remote note\n---\n\nRemote divergence.\n");
  git(["-C", clone, "-c", `user.name=${name}`, "-c", `user.email=${email}`, "add", "notes/remote-note.md"]);
  git(["-C", clone, "-c", `user.name=${name}`, "-c", `user.email=${email}`, "commit", "-m", "remote divergence"]);
  git(["-C", clone, "push", "origin", "main"]);
  const diverged = git(["--git-dir", remoteDir, "rev-parse", "refs/heads/main"]);
  assert.notEqual(diverged, common);

  await store.saveDoc({ path: "notes/coffee.md", title: "Coffee", description: "Coffee note", content: "Drinks coffee.", author: "owner" });
  const failed = await waitFor(async () => {
    const value = await store.gitStatus();
    return value.push.state === "error" ? value : undefined;
  });
  assert.match(failed.push.lastError ?? "", /rejected|non-fast-forward|fetch first|failed to push/iu);
  assert.equal(git(["--git-dir", remoteDir, "rev-parse", "refs/heads/main"]), diverged, "the remote was not overwritten");
  assert.equal((await store.getDoc("notes/coffee.md"))?.content, "Drinks coffee.");
  assert.equal((await store.getDoc("notes/boat.md"))?.content, "Owns a harbor boat.");

  git(["--git-dir", remoteDir, "update-ref", "refs/heads/main", common]);
  await store.saveDoc({ path: "notes/tea.md", title: "Tea", description: "Tea note", content: "Drinks tea.", author: "owner" });
  await waitFor(async () => (await store.gitStatus()).push.state === "ok");
  assert.equal(git(["--git-dir", remoteDir, "rev-parse", "refs/heads/main"]), git(["-C", join(root, "store"), "rev-parse", "HEAD"]));
  const remoteLog = git(["--git-dir", remoteDir, "log", "--format=%s", "main"]);
  assert.match(remoteLog, /coffee|Coffee/);
  assert.match(remoteLog, /tea|Tea/);
});
