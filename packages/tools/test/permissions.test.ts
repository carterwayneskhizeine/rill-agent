import assert from "node:assert/strict";
import { existsSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { mkdir, readFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test, type TestContext } from "node:test";
import { createBashTool } from "../src/bash.ts";
import { createPermissionGate, classifyBash, modeGrant, type PermissionRequest } from "../src/permissions.ts";
import { openWorkspace } from "../src/workspace.ts";
import { createWriteTool } from "../src/files.ts";

async function setup(t: TestContext, initial: Parameters<typeof createPermissionGate>[0]["initial"]) {
  const home = mkdtempSync(join(tmpdir(), "rill-permissions-"));
  const workspace = join(home, "project");
  await mkdir(workspace);
  writeFileSync(join(home, "outside.txt"), "outside");
  const root = await openWorkspace(workspace);
  t.after(async () => {
    await root.close();
    rmSync(home, { recursive: true, force: true });
  });
  const requests: PermissionRequest[] = [];
  let decision: "approve" | "deny" | "cancel" = "approve";
  const gate = createPermissionGate({
    initial,
    legacy: { write: false, commands: [] },
    approve: async request => { requests.push(request); return decision; },
  });
  const decide = (next: typeof decision) => { decision = next; };
  const write = createWriteTool(root);
  return { home, workspace, root, gate, requests, decide, write };
}

test("Read Only allows reads and denies file changes, Bash and MCP", async t => {
  const { gate, requests } = await setup(t, "read-only");
  await gate.authorize({ id: "1", name: "read", args: { path: "a.txt" } });
  await gate.authorize({ id: "2", name: "echo", args: { value: "x" } });
  for (const [name, args] of [
    ["write", { path: "a.txt", content: "x" }], ["edit", { path: "a.txt", edits: [] }],
    ["bash", { command: "echo ok" }], ["mcp__demo__lookup", { parcel: "P7" }],
  ] as const) {
    await assert.rejects(gate.authorize({ id: "3", name, args }), /Denied\. Read Only/);
  }
  assert.equal(requests.length, 0, "Read Only denies without asking");
});

test("Ask for approval asks for each write, edit, Bash and MCP call and honors deny", async t => {
  const { gate, requests, decide, write, workspace } = await setup(t, "ask");
  await gate.authorize({ id: "read", name: "read", args: { path: "a.txt" } });
  assert.equal(requests.length, 0);

  decide("deny");
  await assert.rejects(gate.authorize({ id: "1", name: "write", args: { path: "a.txt", content: "x" } }),
    /user declined/);
  assert.equal(requests[0].kind, "write");
  assert.equal(requests[0].target, "a.txt");
  assert.equal(requests[0].preview, "x");

  decide("approve");
  await gate.authorize({ id: "2", name: "write", args: { path: "a.txt", content: "x" } });
  await write.execute("2", { path: "a.txt", content: "x" });
  assert.equal(await readFile(join(workspace, "a.txt"), "utf8"), "x");
  assert.equal(requests.length, 2, "the approved call asked once");

  decide("cancel");
  await assert.rejects(gate.authorize({ id: "3", name: "bash", args: { command: "echo ok" } }),
    /user cancelled/);
  assert.equal(requests[2].kind, "bash");
  assert.equal(requests[2].command, "echo ok");

  await assert.rejects(gate.authorize({ id: "4", name: "mcp__demo__lookup", args: { parcel: "P7" } }),
    /user cancelled/);
  assert.equal(requests[3].kind, "mcp");
  assert.match(requests[3].reason, /separate trusted program/);
});

test("Ask for approval blocks instead of asking when there is no interactive client", async t => {
  const home = mkdtempSync(join(tmpdir(), "rill-permissions-"));
  const workspace = join(home, "project");
  await mkdir(workspace);
  t.after(() => rmSync(home, { recursive: true, force: true }));
  const gate = createPermissionGate({ initial: "ask", legacy: { write: false, commands: [] } });
  await assert.rejects(gate.authorize({ id: "1", name: "write", args: { path: "a.txt", content: "x" } }),
    /no interactive client/);
});

test("Approve for me allows routine workspace work and asks for risky or out-of-scope actions", async t => {
  const { gate, requests, decide, write, workspace } = await setup(t, "approve");
  await gate.authorize({ id: "1", name: "write", args: { path: "notes/a.txt", content: "ok" } });
  assert.equal(requests.length, 0, "a workspace write is routine");
  await write.execute("1", { path: "notes/a.txt", content: "ok" });
  assert.equal(await readFile(join(workspace, "notes/a.txt"), "utf8"), "ok");

  await gate.authorize({ id: "2", name: "bash", args: { command: "node check.mjs" } });
  await gate.authorize({ id: "3", name: "bash", args: { command: "echo ok > result.txt" } });
  await gate.authorize({ id: "4", name: "bash", args: { command: "ls | grep ok" } });
  assert.equal(requests.length, 0, "routine workspace checks need no prompt");

  decide("deny");
  for (const [id, name, args, expected] of [
    ["5", "write", { path: "../outside.txt", content: "x" }, "../outside.txt"],
    ["6", "bash", { command: "rm -f notes/a.txt" }, undefined],
    ["7", "bash", { command: "echo escaped > ../outside.txt" }, undefined],
    ["8", "bash", { command: "curl http://127.0.0.1" }, undefined],
    ["9", "mcp__demo__lookup", { parcel: "P7" }, undefined],
  ] as const) {
    await assert.rejects(gate.authorize({ id, name, args }), /user declined/);
    const request = requests.at(-1)!;
    assert.equal(request.kind, name === "bash" ? "bash" : name.startsWith("mcp__") ? "mcp" : "write");
    if (expected) assert.equal(request.target, expected);
  }
  assert.equal(requests.length, 5);
  assert.equal(existsSync(join(workspace, "notes/a.txt")), true);
});

test("Full Access allows workspace work and external MCP without approval", async t => {
  const { gate, requests } = await setup(t, "full");
  await gate.authorize({ id: "1", name: "write", args: { path: "a.txt", content: "x" } });
  await gate.authorize({ id: "2", name: "edit", args: { path: "a.txt", edits: [] } });
  await gate.authorize({ id: "3", name: "bash", args: { command: "rm -f a.txt" } });
  await gate.authorize({ id: "4", name: "mcp__demo__record", args: { parcel: "P7" } });
  assert.equal(requests.length, 0);
});

test("legacy launch grants keep their old behavior without confirmation", async t => {
  const { gate, requests } = await setup(t, "legacy");
  await gate.authorize({ id: "1", name: "write", args: { path: "a.txt", content: "x" } });
  await gate.authorize({ id: "2", name: "bash", args: { command: "node check.mjs" } });
  assert.equal(requests.length, 0);
});

test("routine Bash rules reject expansion, outside paths and destructive programs", () => {
  for (const command of [
    "node check.mjs", "echo ok > result.txt", "printf hi", "grep -x color=green sample.txt",
    "ls | grep ok", "npm test", "git status", "git diff --stat",
  ]) assert.equal(classifyBash(command).routine, true, command);
  for (const command of [
    "rm -rf build", "cat ../secret", "cat /etc/passwd", "echo $HOME", "echo $(id)",
    "node -e '1'", "curl http://example.invalid", "npm install", "git push", "find . -delete",
    "echo hi > /tmp/out", "bash -c 'echo hi'", "echo hi; rm -f x", "ls & echo hi",
  ]) assert.equal(classifyBash(command).routine, false, command);
});

test("permission modes grant host Bash with host filesystem visibility", async t => {
  const home = mkdtempSync(join(tmpdir(), "rill-bash-"));
  const workspace = join(home, "project");
  await mkdir(workspace);
  writeFileSync(join(home, "outside.txt"), "outside");
  const root = await openWorkspace(workspace);
  t.after(async () => { await root.close(); rmSync(home, { recursive: true, force: true }); });
  for (const mode of ["ask", "approve", "full"] as const) {
    assert.equal(modeGrant(mode, { write: false, commands: [] }).commands, "host");
  }
  const bash = createBashTool(root, modeGrant("full", { write: false, commands: [] }).commands);
  const host = await bash.execute("1", {
    command: "test -e /etc/passwd && test -d /proc/self && test -d /root && test -d /tmp && test -c /dev/null && echo host-ok",
  });
  assert.equal(host.isError, false);
  const output = host.content[0];
  assert.ok(output.type === "text");
  assert.equal(output.text.trim(), "host-ok");
  const result = await bash.execute("2", {
    command: "printf written > local.txt && cat local.txt && echo escaped > ../outside.txt",
  });
  assert.equal(result.isError, false);
  assert.equal(await readFile(join(workspace, "local.txt"), "utf8"), "written");
  assert.equal(await readFile(join(home, "outside.txt"), "utf8"), "escaped\n");
});
