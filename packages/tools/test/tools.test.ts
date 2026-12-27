// Adapted from Pi coding-agent's test/tools.test.ts. See ../LICENSE.
import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import { link, mkdtemp, mkdir, readFile, readdir, rm, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test, type TestContext } from "node:test";
import { openWorkspace } from "../src/index.ts";
import { createBashTool } from "../src/bash.ts";
import { createReadTool } from "../src/read.ts";
import { createWriteTool } from "../src/write.ts";
import { createEditTool } from "../src/edit.ts";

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
  for (const path of [outside, "../outside", "new/../../outside", "escape/outside", "link", "hard"]) {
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
  await assert.rejects(bash.execute("1", { command: "echo ok && echo more" }), /Denied/);
});

const sandbox = { skip: !existsSync("/usr/bin/bwrap") && "Bubblewrap unavailable" };
test("bash has read-only workspace access, no host home, no parent secrets and bounded output", sandbox, async t => {
  const { workspace, run } = await setup(t);
  await writeFile(join(workspace, "sample"), "original");
  const check = await run('test -z "$HOME$DEEPSEEK_API_KEY" && test ! -e /root && cat sample');
  assert.equal(check.isError, false);
  assert.equal(getTextOutput(check), "original");
  assert.equal((await run("echo other > sample")).isError, true);
  assert.equal(await readFile(join(workspace, "sample"), "utf8"), "original");
  const result = await run("echo out; exit 3");
  assert.equal(result.isError, true);
  assert.match(getTextOutput(result), /out\n+Command exited with code 3/);
  assert.equal(result.details.exitCode, 3);
  const long = await run("seq 1 4000");
  assert.match(getTextOutput(long), /Earlier output omitted/);
  assert.match(getTextOutput(long), /4000$/);
});

test("timeout and cancellation stop bash even when a background process holds a pipe", sandbox, async t => {
  const { run } = await setup(t);
  await assert.rejects(run("sleep 10 & wait", 0.15), /timed out/);
  const controller = new AbortController();
  const pending = run("sleep 10", 5, controller.signal);
  setTimeout(() => controller.abort(), 100);
  await assert.rejects(pending, { name: "AbortError" });
});
