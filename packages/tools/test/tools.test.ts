// Adapted from Pi coding-agent's test/tools.test.ts. See ../LICENSE.
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { existsSync, realpathSync, writeFileSync } from "node:fs";
import { open, link, mkdtemp, mkdir, readFile, readdir, rm, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test, type TestContext } from "node:test";
import { openWorkspace } from "../src/index.ts";
import { createBashTool } from "../src/bash.ts";
import { createReadTool, createWriteTool, createEditTool } from "../src/files.ts";

function getTextOutput(result: { content: { type: string; text?: string }[] }) {
  const block = result.content[0];
  assert.ok(block.type === "text" && typeof block.text === "string");
  return block.text;
}

async function setup(t: TestContext) {
  const dir = await mkdtemp(join(tmpdir(), "rill-tools-"));
  const workspace = join(dir, "project");
  await mkdir(workspace);
  const root = await openWorkspace(workspace);
  t.after(async () => {
    await root.close();
    await rm(dir, { recursive: true, force: true });
  });
  const run = (command: string, timeout?: number, signal?: AbortSignal) =>
    createBashTool(root, [command]).execute("check", { command, timeout }, signal);
  return {
    dir, workspace, root, run, read: createReadTool(root), write: createWriteTool(root), edit: createEditTool(root),
  };
}

test("write creates parents and read honors line numbers, ranges and truncation", async t => {
  const { workspace, read, write } = await setup(t);
  const path = "nested/example.txt";
  const content = Array.from({ length: 2100 }, (_, i) => "Line " + (i + 1)).join("\n");
  await write.execute("1", { path, content });
  assert.equal(await readFile(join(workspace, path), "utf8"), content);
  const range = await read.execute("2", { path, offset: 51, limit: 2 });
  assert.match(getTextOutput(range), /^Line 51\nLine 52\n\n.*offset=53/);
  const truncated = await read.execute("3", { path });
  assert.match(getTextOutput(truncated), /Line 2000\n\n.*offset=2001/);
  await assert.rejects(read.execute("4", { path, offset: 2101 }), /beyond end/);
  await write.execute("5", { path, content: "一".repeat(18000) });
  await assert.rejects(read.execute("6", { path }), /exceeds/);
});

test("invalid text or cancellation cannot create parent directories", async t => {
  const { workspace, write } = await setup(t);
  const path = "missing/example";
  await assert.rejects(write.execute("1", { path, content: "a\0b" }), /UTF-8/);
  await assert.rejects(write.execute("2", { path, content: "test" }, AbortSignal.abort()));
  assert.deepEqual(await readdir(workspace), []);
});

test("apply disjoint edits against the original, preserving BOM and mixed line endings", async t => {
  const { workspace, edit } = await setup(t);
  const path = "edit.txt";
  const file = join(workspace, path);
  await writeFile(file, "\uFEFFalpha\r\nbeta\ngamma\ndelta\n");
  const result = await edit.execute("1", { path, edits: [
    { oldText: "alpha\n", newText: "ALPHA\n" }, { oldText: "gamma\n", newText: "GAMMA\n" },
  ] });
  assert.match(getTextOutput(result), /Successfully replaced 2 block/);
  assert.equal(await readFile(file, "utf8"), "\uFEFFALPHA\r\nbeta\nGAMMA\ndelta\n");
});

test("missing, overlapping, ambiguous or unchanged replacements leave the file untouched", async t => {
  const { workspace, edit } = await setup(t);
  const path = "example.txt";
  const file = join(workspace, path);
  const original = "alpha beta aaa";
  await writeFile(file, original);
  const first = { oldText: "alpha", newText: "ALPHA" };
  for (const edits of [
    [first, { oldText: "ALPHA", newText: "omega" }],
    [first, { oldText: "ha beta", newText: "omega" }],
    [{ oldText: "alpha beta aaa ", newText: "fuzzy" }],
    [{ oldText: "aa", newText: "b" }],
    [{ oldText: "beta", newText: "beta" }],
  ]) {
    await assert.rejects(edit.execute("1", { path, edits }));
    assert.equal(await readFile(file, "utf8"), original);
  }
  assert.deepEqual(await readdir(workspace), [path]);
});

test("absolute paths, traversal, directory links, file links and hard links grant no access", async t => {
  const { dir, workspace, read, write, edit } = await setup(t);
  const outside = join(dir, "outside");
  await writeFile(outside, "unchanged");
  await symlink(dir, join(workspace, "escape"));
  await symlink(outside, join(workspace, "link"));
  await link(outside, join(workspace, "hard"));
  await mkdir(join(workspace, "directory"));
  for (const path of ["directory", "file://" + outside, "~/outside", outside, "../outside", "new/../../outside", "escape/outside", "link", "hard"]) {
    await assert.rejects(read.execute("1", { path }), /Denied/);
    await assert.rejects(write.execute("2", { path, content: "changed" }), /Denied/);
    await assert.rejects(edit.execute("3", { path, edits: [{ oldText: "unchanged", newText: "changed" }] }), /Denied/);
  }
  await assert.rejects(write.execute("4", { path: "escape/nested/test", content: "x" }));
  assert.equal(await readFile(outside, "utf8"), "unchanged");
  assert.deepEqual((await readdir(dir)).sort(), ["outside", "project"]);
  assert.equal(existsSync(join(workspace, "new")), false);
});

test("only an exact authorized command can run", async t => {
  const { root } = await setup(t);
  const bash = createBashTool(root, ["echo ok"]);
  for (const timeout of [0, -1, 61, NaN]) {
    await assert.rejects(bash.execute("0", { command: "echo ok", timeout }), /timeout/);
  }
  await assert.rejects(bash.execute("1", { command: "echo ok && echo more" }), /Denied/);
});

test("bash runs on the host from the workspace with host paths, inherited environment and bounded output", async t => {
  const { dir, workspace, run } = await setup(t);
  await writeFile(join(workspace, "sample"), "original");
  const check = await run('test -e /etc/passwd && test -d /proc/self && test -d /root && test -d /tmp && test -c /dev/null && cat sample');
  assert.equal(check.isError, false);
  assert.equal(getTextOutput(check).trim(), "original");
  const cwd = await run("pwd -P");
  assert.equal(getTextOutput(cwd).trim(), realpathSync(workspace));
  assert.equal(getTextOutput(await run('printf "%s" "$PATH"')).trim(), process.env.PATH);
  const written = await run("echo other > sample");
  assert.equal(written.isError, false);
  assert.equal(await readFile(join(workspace, "sample"), "utf8"), "other\n");
  const marker = join(dir, "outside-marker");
  const touched = await run(`touch '${marker}'`);
  assert.equal(touched.isError, false);
  assert.equal(existsSync(marker), true);
  const result = await run("echo out; exit 3");
  assert.equal(result.isError, true);
  assert.match(getTextOutput(result), /out\n+Command exited with code 3/);
  assert.equal(result.details.exitCode, 3);
  const long = await run("seq 1 4000");
  assert.match(getTextOutput(long), /Earlier output omitted/);
  assert.match(getTextOutput(long), /4000$/);
  assert.equal(long.structuredContent.truncated, true);
  assert.ok(!("full_output_path" in long.structuredContent));
  const bytes = await run("printf '%0150000d' 42");
  assert.equal(bytes.structuredContent.truncated, true);
  assert.ok(!("full_output_path" in bytes.structuredContent));
  assert.match(getTextOutput(bytes), /42$/);
  assert.ok(Buffer.byteLength(getTextOutput(bytes)) <= 50 * 1024 + 32);
});

test("timeout and cancellation stop bash even when a background process holds a pipe", async t => {
  const { run } = await setup(t);
  await assert.rejects(run("sleep 10 & wait", 0.15), /timed out/);
  const controller = new AbortController();
  const pending = run("sleep 10", 5, controller.signal);
  setTimeout(() => controller.abort(), 100);
  await assert.rejects(pending, { name: "AbortError" });
});

test("read rejects binary and invalid UTF-8 even beyond the selected range", async t => {
  const { workspace, read } = await setup(t);
  for (const byte of [0, 0xff]) {
    await writeFile(join(workspace, "sample"), Buffer.from([65, 10, byte]));
    await assert.rejects(read.execute("1", { path: "sample", limit: 1 }));
  }
});

test("atomic replacement leaves an open reader on the original file", async t => {
  const { workspace, write } = await setup(t);
  const file = join(workspace, "sample");
  await writeFile(file, "original");
  const reader = await open(file);
  try {
    await write.execute("1", { path: "sample", content: "replacement" });
    assert.equal(await reader.readFile("utf8"), "original");
    assert.equal(await readFile(file, "utf8"), "replacement");
  } finally {
    await reader.close();
  }
});

for (const action of ["write", "edit"]) {
  test(action + " preserves a concurrent change and removes the temporary file", async t => {
    const { workspace, write, edit } = await setup(t);
    const path = "sample";
    const file = join(workspace, path);
    await writeFile(file, "original");
    // Simulate another writer after the temporary file is filled, before rename.
    const handle = await open(file);
    const prototype = Object.getPrototypeOf(handle) as typeof handle;
    await handle.close();
    const fill = prototype.writeFile;
    t.mock.method(prototype, "writeFile", async function (this: typeof handle, ...args: Parameters<typeof fill>) {
      await fill.apply(this, args);
      writeFileSync(file, "independent change");
    });
    const pending = action === "write" ? write.execute("1", { path, content: "replacement" })
      : edit.execute("1", { path, edits: [{ oldText: "original", newText: "replacement" }] });
    await assert.rejects(pending, /File changed/);
    assert.equal(await readFile(file, "utf8"), "independent change");
    assert.deepEqual(await readdir(workspace), [path]);
  });
}

// The change hooks a saved task installs on the write tools: the intent runs
// before anything changes and sees the earlier content, saved runs after the
// read-back, and a failed write leaves the intent without saved.
test("write hooks record the intent with the earlier content and the saved after the read-back", async t => {
  const { workspace, root } = await setup(t);
  const path = "sample";
  const file = join(workspace, path);
  const seen: { phase: string; previous: string | null; temp: string }[] = [];
  const seenCallIds: string[] = [];
  const hooks = {
    forCall(callId: string) {
      seenCallIds.push(callId);
      return {
        async intent(info: { content: string; previous: string | null; temp: string }) {
          seen.push({ phase: "intent", previous: info.previous, temp: info.temp });
          // The temporary file of this write does not exist yet.
          assert.equal(existsSync(join(workspace, info.temp)), false);
        },
        async saved() { seen.push({ phase: "saved", previous: null, temp: "" }); },
      };
    },
  };
  await createWriteTool(root, hooks).execute("call-7", { path, content: "new content" });
  assert.deepEqual(seenCallIds, ["call-7"]);
  assert.deepEqual(seen.map(item => item.phase), ["intent", "saved"]);
  assert.equal(seen[0].previous, null, "no earlier file: previous is null");
  assert.match(seen[0].temp, /^\.rill-[0-9a-f-]{36}$/);
  assert.equal(await readFile(file, "utf8"), "new content");
  // A second write on the existing file sees the earlier content's digest.
  seen.length = 0;
  await createWriteTool(root, hooks).execute("call-8", { path, content: "other content" });
  assert.equal(seen[0].previous, createHash("sha256").update("new content").digest("hex"));
});

test("a failed edit runs the intent but not the saved hook", async t => {
  const { workspace, root } = await setup(t);
  const path = "sample";
  const file = join(workspace, path);
  await writeFile(file, "original");
  let intents = 0, saved = 0;
  const hooks = {
    forCall() {
      return {
        async intent() { intents++; },
        async saved() { saved++; },
      };
    },
  };
  // Another writer changes the file between the temp fill and the rename,
  // as in the concurrent-change tests: the edit fails after the intent.
  const handle = await open(file);
  const prototype = Object.getPrototypeOf(handle) as typeof handle;
  await handle.close();
  const fill = prototype.writeFile;
  t.mock.method(prototype, "writeFile", async function (this: typeof handle, ...args: Parameters<typeof fill>) {
    await fill.apply(this, args);
    writeFileSync(file, "independent change");
  });
  await assert.rejects(
    createEditTool(root, hooks).execute("call-9", { path, edits: [{ oldText: "original", newText: "x" }] }),
    /File changed/);
  assert.equal(intents, 1);
  assert.equal(saved, 0);
  assert.equal(await readFile(file, "utf8"), "independent change");
});
