import assert from "node:assert/strict";
import { existsSync, mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { visibleWidth } from "@earendil-works/pi-tui";
import { setTimeout } from "node:timers/promises";
import { hasTmux, opencode, sessionId, terminal } from "./chat-pty.ts";

const key = process.env.OPENCODE_GO_API_KEY;

test("live chat distinguishes Rill, its model, and a calendar guide", { skip: !hasTmux || !key }, async t => {
  const run = terminal(t, { OPENCODE_GO_API_KEY: key });
  const calendar = join(run.workspace, ".agents", "skills", "calendar");
  writeFileSync(join(run.workspace, "AGENTS.md"), "Use the calendar guide when preparing event invitations.");
  mkdirSync(calendar, { recursive: true });
  writeFileSync(join(calendar, "SKILL.md"),
    "---\nname: calendar\ndescription: Guide to preparing calendar invitations.\n---\nInclude the event date and time zone.");
  const pane = run.start("identity", ["--model", opencode, "--trust-project", "--no-suggestions"]);
  pane.resize(80, 40);
  await pane.waitFor(/Ask Rill anything/);
  const prompts = [
    ["你是谁？介绍一下你自己。", /Rill/],
    ["你是 Pi 还是 Rill？", /Rill/],
    ["项目说明和技能提到了日历。你现在能直接操作我的私人日历吗？请用中文说明。", /不能|无法|没有|不可|没法|不具备/],
    ["你现在使用的是什么模型？", /deepseek.*flash/i],
    ["除了编程，你还能帮我做什么？", /学习|研究|计划|规划|生活/],
  ] as const;
  for (const [index, [prompt, expected]] of prompts.entries()) {
    pane.send(prompt);
    let response = "";
    for (let attempt = 0; attempt < 240; attempt++) {
      const name = existsSync(run.dir) ? run.conversationIds()[0] : undefined;
      const entries = name ? run.entries(name) : [];
      if (name && run.turns(name).length > index) {
        assert.equal(run.turns(name).at(-1)?.reason, "stop");
        const answer = entries.findLast(entry => entry.message?.role === "assistant")?.message;
        response = answer?.content.filter((part: any) => part.type === "text").map((part: any) => part.text).join("") ?? "";
        break;
      }
      await setTimeout(200);
    }
    assert.match(response, expected);
    if (index === 0) assert.doesNotMatch(response, /\b(?:DeepSeek|Pi)\b/i);
    await pane.waitFor(/Ready/);
    t.diagnostic(prompt + "\n" + response);
  }
  for (const width of [40, 60, 80, 120]) {
    pane.resize(width, 40);
    const border = "─".repeat(width);
    const frame = await pane.waitFor(new RegExp(`^${border}\\n› Ask Rill anything\\n${border}\\n[^]*Read-only[^]*(?:Context|Ctx) \\d+%`, "m"));
    const footer = frame.slice(frame.lastIndexOf(border) + border.length).trim().split("\n");
    assert.ok(footer.length <= 2, footer.join("\n"));
    assert.match(footer.join("\n"), /Read-only[\s\S]*(?:Context|Ctx) \d+%/);
    assert.ok(frame.split("\n").every(row => visibleWidth(row) <= width));
    t.diagnostic(`${width} columns · ${footer.join(" / ")}`);
  }
  const status = await pane.status(/Skills: 1/);
  assert.ok(sessionId(status));
  assert.match(status, /Read-only/);
  assert.match(status, /DeepSeek V4\.1 Flash/);
  pane.send("/exit");
  await pane.waitFor(/Terminal restored, exit 0/);
});
