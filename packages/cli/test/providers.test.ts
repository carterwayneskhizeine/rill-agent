import assert from "node:assert/strict";
import { chmodSync, existsSync, mkdirSync, readFileSync, statSync, symlinkSync, unlinkSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { lockSync } from "proper-lockfile";
import { visibleWidth } from "@earendil-works/pi-tui";
import { checkWorkspace, sources, updateKey } from "../../ai/src/auth.ts";
import { promptLines } from "../src/chat-view.ts";
import { deepseek, hasTmux, terminal, type Pane } from "./chat-pty.ts";

const scripted = { NODE_OPTIONS: "--import=" + new URL("./chat-fetch.ts", import.meta.url).href };

async function login(pane: Pane, provider: string, key: string) {
  pane.send("/login");
  await pane.waitFor(/Choose a provider/);
  pane.send(provider);
  await pane.waitFor(/API key \(hidden\)/);
  pane.paste(key);
  pane.keys("Enter");
  await pane.waitFor(new RegExp("Saved a local API key for " + provider));
  assert.ok(!pane.screen(true).includes(key));
}

test("private storage rejects links, concurrent writers, invalid entries and damaged files", t => {
  const { home } = terminal(t);
  const previous = process.env.HOME;
  process.env.HOME = home;
  t.after(() => { process.env.HOME = previous; });
  assert.throws(() => checkWorkspace(home));
  const dir = join(home, ".rill");
  const file = join(dir, "auth.json");
  symlinkSync(home, dir);
  assert.throws(() => updateKey("test", "synthetic"));
  unlinkSync(dir);
  mkdirSync(dir);
  symlinkSync(join(home, "outside"), file);
  assert.throws(() => updateKey("test", "synthetic"));
  unlinkSync(file);
  updateKey("test", "synthetic");
  const release = lockSync(file);
  try { assert.throws(() => updateKey("other", "synthetic")); } finally { release(); }
  assert.throws(() => updateKey("test", "  "));
  assert.throws(() => updateKey("test", "key\nvalue"));
  chmodSync(file, 0o644);
  assert.throws(() => sources(["test"]));
  chmodSync(file, 0o600);
  writeFileSync(file, '{"test":" ","other":42}');
  assert.equal(sources(["test", "other"]).size, 0);
  writeFileSync(file, "damaged");
  assert.throws(() => updateKey("test", "synthetic"));
  assert.equal(readFileSync(file, "utf8"), "damaged");
});

test("login, replacement, thinking, model switch, restart and logout use fresh credentials", { skip: !hasTmux }, async t => {
  const run = terminal(t, { ...scripted, DEEPSEEK_API_KEY: "wrong-env", OPENCODE_GO_API_KEY: "   " });
  const pane = run.start("keys", ["--no-suggestions"]);
  await pane.waitFor(/Ready/);
  pane.send("/model opencode-go/grok-4.7");
  await pane.waitFor(/opencode-go is not configured/);
  await login(pane, "deepseek", "first-fake");
  await login(pane, "opencode-go", "sample-go");
  await login(pane, "deepseek", "sample-ds");
  const dir = join(run.home, ".rill");
  const file = join(dir, "auth.json");
  assert.equal(statSync(dir).mode & 0o777, 0o700);
  assert.equal(statSync(file).mode & 0o777, 0o600);
  pane.send("/model");
  const list = await pane.waitFor(/deepseek\/deepseek-flash · local/);
  assert.doesNotMatch(list, /anthropic\//);
  pane.keys("Escape");
  await pane.waitFor(/› Ask Rill anything/);
  pane.send("/thinking");
  await pane.waitFor(/Thinking · current: default/);
  pane.keys("Enter");
  await pane.waitFor(/Effort off/);
  pane.send("/thinking high");
  await pane.waitFor(/Effort high/);
  const log = join(run.home, "requests");
  assert.ok(!existsSync(log));
  pane.send("Hello");
  await pane.waitFor(/ACK Hello[\s\S]*No visible thinking returned[\s\S]*Ready/);
  const body = JSON.parse(readFileSync(log, "utf8"));
  assert.equal(body.reasoning_effort, "high");
  assert.ok(body.messages[0].content.includes(run.workspace));
  pane.send("/thinking max");
  await pane.waitFor(/Effort max/);
  pane.send("/thinking medium");
  await pane.waitFor(/Choose a thinking level from off, low, high, max/);
  pane.send("/model opencode-go/grok-4.7");
  await pane.waitFor(/Switch provider/);
  pane.keys("Down", "Enter");
  await pane.waitFor(/Grok 4\.7 · Effort default/);
  pane.send("/exit");
  await pane.waitFor(/Terminal restored, exit 0/);
  const result = run.model(run.workspace, "--thinking", "high", "restart");
  assert.equal(result.stdout, "ACK restart", result.stderr);
  assert.equal(JSON.parse(readFileSync(log, "utf8").trim().split("\n").at(-1)!).reasoning_effort, "high");
  const again = run.start("logout", ["--no-suggestions"]);
  await again.waitFor(/Ready/);
  again.send("/logout");
  await again.waitFor(/Remove a local API key/);
  again.send("deepseek");
  await again.waitFor(/Still available via DEEPSEEK_API_KEY/);
  assert.deepEqual(Object.keys(JSON.parse(readFileSync(file, "utf8"))), ["opencode-go"]);
  again.send("/logout");
  await again.waitFor(/Remove a local API key/);
  again.send("opencode-go");
  await again.waitFor(/Removed the local key for opencode-go/);
  again.send("/model");
  await again.waitFor(/deepseek\/deepseek-flash · DEEPSEEK_API_KEY/);
  again.keys("Escape");
  await again.waitFor(/› Ask Rill anything/);
  again.send("/exit");
  await again.waitFor(/Terminal restored, exit 0/);
  assert.doesNotMatch(readFileSync(log, "utf8"), /first-fake|sample-ds|sample-go|wrong-env/);
  assert.doesNotMatch(JSON.stringify(run.conversationIds().flatMap(id => run.entries(id))),
    /first-fake|sample-ds|sample-go|wrong-env/);
  assert.ok(!existsSync(join(run.home, ".pi")));
});

test("empty catalog, unsupported thinking and removal of the active key", { skip: !hasTmux }, async t => {
  const run = terminal(t, scripted);
  const pane = run.start("empty", ["--model", "openai/gpt-4.1", "--no-suggestions"]);
  await pane.waitFor(/Ready/);
  pane.send("/model");
  await pane.waitFor(/No configured providers. Use \/login/);
  pane.send("/thinking");
  await pane.waitFor(/does not support thinking/);
  await login(pane, "openai", "synthetic-key");
  pane.send("/logout");
  await pane.waitFor(/Remove a local API key/);
  pane.keys("Enter");
  await pane.waitFor(/Removed the local key for openai/);
  pane.send("no credential");
  await pane.waitFor(/Set OPENAI_API_KEY/);
  assert.ok(!existsSync(join(run.home, "requests")));
});

test("terminal reflows the mark, user band, Skills and footer at phone and desktop widths", { skip: !hasTmux }, async t => {
  const run = terminal(t, { ...scripted, DEEPSEEK_API_KEY: "sample-ds" });
  for (const name of ["alpha", "beta"]) {
    const dir = join(run.home, ".agents", "skills", name);
    mkdirSync(dir, { recursive: true });
    writeFileSync(join(dir, "SKILL.md"), `---\nname: ${name}\ndescription: ${"演示".repeat(30)} Done\n---\nBody`);
  }
  const pane = run.start("width", ["--model", deepseek, "--no-suggestions"]);
  await pane.waitFor(/Ready/);
  const prompt = "项目 中文测试🙂全角Ａ" + "路径".repeat(26);
  pane.send(prompt);
  await pane.waitFor(/ACK 项目[\s\S]*Ready/);
  for (const width of [40, 60, 80, 120]) {
    pane.resize(width, 36);
    // tmux can clip the previous wide frame to exactly 40 columns before SIGWINCH is handled.
    if (width === 40) await pane.waitFor(/▐██ Rill/);
    const screen = await pane.waitFor(new RegExp("^─{" + width + "}\\n› Ask Rill anything\\n─{" + width + "}$", "m"));
    assert.match(screen, width < 60 ? /▐██ Rill/ : /█████████████/);
    assert.match(screen, /Read-only[\s\S]*(?:Context|Ctx) \d+%/);
    assert.doesNotMatch(screen, /Skills:|Session:|Tools:/);
    assert.doesNotMatch(screen, /SKILL.md|\[0m/);
    assert.ok(screen.split("\n").every(line => visibleWidth(line) <= width));
    const styled = pane.styled();
    assert.match(styled, /\x1b\[30m\x1b\[107m[^\n]*项目/);
    assert.doesNotMatch(styled.slice(styled.indexOf("ACK 项目")), /107m/);
    assert.match(styled.slice(styled.lastIndexOf("107m"), styled.indexOf("ACK 项目")), /\x1b\[(?:0|49)m/);
    const rows = promptLines(prompt, width, true).slice(1);
    for (const blank of [rows[0], rows.at(-1)]) assert.equal(blank, " \x1b[30;107m" + " ".repeat(width - 2) + "\x1b[0m");
    for (const row of rows) {
      assert.equal(visibleWidth(row), width - 1);
      assert.ok(row.endsWith("\x1b[0m"));
    }
  }
  pane.resize(40, 36);
  await pane.waitFor(/▐██ Rill/);
  pane.send("/skills");
  await pane.waitFor(/alpha \[user\][\s\S]*Done\n\s*\n\s*beta \[user\]/, { scrollback: true });
  for (const name of ["sample", "second"]) writeFileSync(join(run.workspace, name + ".txt"), name);
  pane.send("READ twice");
  await pane.waitFor(/Tool read · Succeeded[\s\S]*Tool read · Succeeded[\s\S]*Both files read/);
  pane.send("/exit");
  await pane.waitFor(/Terminal restored, exit 0/);
  assert.doesNotMatch(pane.styled().split("\n").find(line => line.includes("Terminal restored"))!, /107m/);
});

test("plain terminals show user text without a colored band", { skip: !hasTmux }, async t => {
  const run = terminal(t, { ...scripted, DEEPSEEK_API_KEY: "sample-ds" });
  for (const [name, flag] of [["plain", "NO_COLOR=1"], ["dumb", "TERM=dumb"]]) {
    const pane = run.start(name, ["--no-suggestions"], run.otherCwd, ["env", flag]);
    await pane.waitFor(/Ready/);
    pane.send(name + " 中文");
    await pane.waitFor(new RegExp(`│ ${name} 中文[\\s\\S]*ACK ${name}[\\s\\S]*Ready`));
    assert.doesNotMatch(pane.styled(), /107m/);
    pane.send("/exit");
    await pane.waitFor(/Terminal restored, exit 0/);
  }
});
