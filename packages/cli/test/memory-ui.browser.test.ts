import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { pathToFileURL } from "node:url";
import { stagePluginRepository } from "../src/midi-compat.ts";

// Real-browser regression coverage for the Memory workspace. It runs against an isolated
// Pi Roam test server, a temporary synthetic memory repository and the installed public
// Pi Roam test driver. Set RILL_MEMORY_UI_BROWSER=1 to run it.
const ROAM_PACKAGE = [
  process.env.RILL_PI_ROAM_PACKAGE,
  "/root/.local/share/rill-midi-patched/lib/node_modules/@earendil-works/pi-roam",
  "/root/.local/share/rill-midi/lib/node_modules/@earendil-works/pi-roam",
].find(path => path && existsSync(join(path, "dist/src/api/v1/testing.js")));
const SKIP_REASON = process.env.RILL_MEMORY_UI_BROWSER !== "1"
  ? "set RILL_MEMORY_UI_BROWSER=1 to run the real-browser Memory UI test"
  : !ROAM_PACKAGE
    ? "the installed @earendil-works/pi-roam test driver was not found; set RILL_PI_ROAM_PACKAGE"
    : "";
const roamApi: any = !SKIP_REASON && ROAM_PACKAGE
  ? await import(pathToFileURL(join(ROAM_PACKAGE, "dist/src/api/v1/index.js")).href)
  : null;
const roamTesting: any = !SKIP_REASON && ROAM_PACKAGE
  ? await import(pathToFileURL(join(ROAM_PACKAGE, "dist/src/api/v1/testing.js")).href)
  : null;

type WorldOptions = {
  viewport?: { width: number; height: number; phone: boolean };
  colorScheme?: string;
  settleMs?: number;
};

async function openWorld(options: WorldOptions = {}) {
  if (!ROAM_PACKAGE || !roamApi || !roamTesting) throw Error("Roam test package missing");
  const api = roamApi;
  const testing = roamTesting;
  const root = mkdtempSync(join(tmpdir(), "rill-memory-ui-test-"));
  const plugin = join(root, "plugin");
  const memoryRoot = join(root, "memory");
  const skillRoot = join(root, "skills");
  mkdirSync(memoryRoot, { recursive: true, mode: 0o700 });
  for (const [id, name, description] of [
    ["weekly-review", "weekly-review", "Review the week and prepare follow-ups."],
    ["meeting-notes", "meeting-notes", "Turn meeting notes into decisions and owners."],
  ]) {
    mkdirSync(join(skillRoot, id), { recursive: true, mode: 0o700 });
    writeFileSync(join(skillRoot, id, "SKILL.md"), `---\nname: ${name}\ndescription: ${description}\n---\n\nSynthetic skill body.\n`);
  }
  stagePluginRepository(plugin, ROAM_PACKAGE);
  const previous = {
    root: process.env.RILL_MEMORY_ROOT,
    quiet: process.env.RILL_MEMORY_QUIET_MS,
    start: process.env.RILL_MEMORY_SWEEP_START_MS,
    sweep: process.env.RILL_MEMORY_SWEEP_MS,
    discovery: process.env.PI_ROAM_DISCOVERY,
  };
  process.env.RILL_MEMORY_ROOT = memoryRoot;
  process.env.RILL_MEMORY_QUIET_MS = "0";
  process.env.RILL_MEMORY_SWEEP_START_MS = "600000";
  process.env.RILL_MEMORY_SWEEP_MS = "600000";
  process.env.PI_ROAM_DISCOVERY = JSON.stringify({ skills: { roots: [{ path: skillRoot, source: "user" }] } });
  const ctx = api.BACKGROUND_CONTEXT;
  const contract = await import(pathToFileURL(join(plugin, "contract.ts")).href) as any;
  const page = await testing.openPage({
    plugins: [plugin], leaveOut: ["mcp"],
    as: (server: any, context: any) => testing.owner(server, context),
    viewport: options.viewport ?? { width: 1440, height: 900, phone: false },
    colorScheme: options.colorScheme ?? "dark",
  }, ctx) as any;
  const client = await page.server.client(page.as, ctx);
  const manage = async (args: Record<string, string>) => JSON.parse(await client.root(async (c: any) => (await c.get(contract.memory, {})).manage({
    action: "files", path: "", title: "", description: "", content: "", links: "", expectedVersion: "",
    changeId: "", side: "before", query: "", paused: "", text: "", limit: "100", newPath: "", sha: "",
    remote: "", commitPath: "", ...args,
  }, c), ctx));
  const save = (path: string, title: string, description: string, content: string, expectedVersion = "") =>
    manage({ action: "save", path, title, description, content, expectedVersion });
  const initial = await manage({ action: "files" });
  const core = Object.fromEntries(initial.docs.filter((doc: any) => doc.core).map((doc: any) => [doc.path, doc]));
  await save("human.md", "Human", "Who Mira is and how to work together", "# Mira Chen\n\nMira leads a small product studio in Lisbon.\n\n## Preferences\n\n- Direct, plain-language updates\n- Morning focus blocks\n- Weekly planning on Mondays\n", String(core["human.md"]?.version ?? 1));
  await save("persona.md", "Rill", "How Rill helps Mira", "# Rill\n\nRill is a calm, practical assistant. Rill keeps notes short, checks assumptions, and reports what changed.\n\n> Prefer a clear next step over a long explanation.\n", String(core["persona.md"]?.version ?? 1));
  await save("MEMORY.md", "Memory", "Core entry point and links", "# Memory\n\nStart with [Human](human.md) and [Rill](persona.md).\n\n- [Work memory](work/MEMORY.md)\n- [Plans](plans/MEMORY.md)\n- [Projects](projects/MEMORY.md)\n- [Notes](notes/MEMORY.md)\n", String(core["MEMORY.md"]?.version ?? 1));
  await save("work/MEMORY.md", "Work", "Work memory index", "# Work\n\n- [Work notes](rill.md)\n- [Quarterly goals](goals.md)\n");
  await save("work/goals.md", "Goals", "Quarterly goals for the studio", "# Goals\n\n1. Ship the client portal\n2. Keep support replies under one day\n3. Document the design system\n");
  await save("work/rill.md", "Work notes", "How Rill works with the team", "# Work notes\n\nRill tracks projects and deadlines for the studio.\n\n## Current focus\n\n- Weekly review every Friday\n- Follow-ups after client calls\n- Keep [quarterly goals](goals.md) visible\n\n## Working agreement\n\n| Area | Owner | Cadence |\n|:--|:--|:--|\n| Design | Mira | Weekly |\n| Delivery | Sam | Daily |\n\n```text\nFriday 09:00 — review open loops\n```\n\nSee [spring plan](../plans/spring.md) and [missing note](../notes/archive.md).\n");
  await save("plans/MEMORY.md", "Plans", "Planning index", "# Plans\n\n- [Spring plan](spring.md)\n");
  await save("plans/spring.md", "Spring plan", "Plan for April through June", "# Spring plan\n\n## April\n\n- Finish onboarding flow\n- Draft launch checklist\n\n## May\n\n- Run two usability sessions\n- Publish pricing page\n\n## June\n\n- Review results with the team\n");
  await save("projects/MEMORY.md", "Projects", "Project index", "# Projects\n\n- [Website refresh](website.md)\n");
  await save("projects/website.md", "Website refresh", "Notes on the studio website", "# Website refresh\n\nGoal: make services and availability easy to find.\n\n- New navigation\n- Case study page\n- Simpler contact form\n");
  await save("notes/MEMORY.md", "Notes", "General notes index", "# Notes\n\n- [Preferences](preferences.md)\n");
  await save("notes/preferences.md", "Preferences", "Small working preferences", "# Preferences\n\n- Short status updates\n- No meetings before 10:00\n- Put decisions in writing\n");
  const work = await manage({ action: "file", path: "work/rill.md" });
  await save("work/rill.md", "Work notes", "How Rill works with the team", work.doc.content.replace("## Current focus", "## Current focus\n\n- Protect Friday afternoons for review\n- Archive finished project notes"), String(work.doc.version));
  const work2 = await manage({ action: "file", path: "work/rill.md" });
  await save("work/rill.md", "Work notes", "How Rill works with the team", work2.doc.content.replace("Archive finished project notes", "Archive finished project notes after review\n- Confirm owners in the Monday note"), String(work2.doc.version));
  const ownerDir = join(memoryRoot, createHash("sha256").update(page.as.person).digest("hex"));
  const browser = page.browser;
  const evalJs = (expression: string) => browser.evaluate(expression) as Promise<any>;
  const sleep = (ms: number) => new Promise(resolve => setTimeout(resolve, ms));
  const git = (args: string[]) => execFileSync("git", ["-C", ownerDir, ...args], { encoding: "utf8" });
  const open = async () => {
    await page.open("/?app=rill.midi.memory");
    await browser.wait(`document.querySelector(".memory-workspace") !== null && document.querySelectorAll("[data-graph-node]").length >= 3`);
    await sleep(options.settleMs ?? 250);
  };
  const clickAt = async (x: number, y: number, count = 1) => {
    for (const type of ["mouseMoved", "mousePressed", "mouseReleased"]) {
      await browser.call("Input.dispatchMouseEvent", { type, x, y, button: "left", buttons: type === "mousePressed" ? 1 : 0, clickCount: count });
    }
  };
  const clickNode = async (id: string, waitMs = 320) => {
    const point = await evalJs(`(() => { const g=document.querySelector('[data-node-id="${id}"]'); if(!g) return null; const c=g.querySelector('circle'); const r=c.getBoundingClientRect(); return {x:r.left+r.width/2, y:r.top+r.height/2}; })()`);
    assert.ok(point, `graph node ${id} exists`);
    await clickAt(point.x, point.y);
    await sleep(waitMs);
  };
  const tapPoint = async (x: number, y: number, waitMs = 320) => {
    await browser.call("Input.dispatchTouchEvent", { type: "touchStart", touchPoints: [{ x, y, id: 1 }] });
    await browser.call("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] });
    await sleep(waitMs);
  };
  const tapSelector = async (selector: string, waitMs = 260) => {
    const point = await evalJs(`(() => { const e=document.querySelector(${JSON.stringify(selector)}); if(!e) return null; e.scrollIntoView({block:"nearest"}); const r=e.getBoundingClientRect(); return {x:r.x+r.width/2,y:r.y+r.height/2}; })()`);
    assert.ok(point, `touch target ${selector} exists`);
    await tapPoint(point.x, point.y, waitMs);
  };
  const pressKey = async (key: string, code: string, vk: number, modifiers = 0) => {
    const base = { key, code, windowsVirtualKeyCode: vk, nativeVirtualKeyCode: vk, modifiers };
    await browser.call("Input.dispatchKeyEvent", { type: "rawKeyDown", ...base });
    await browser.call("Input.dispatchKeyEvent", { type: "keyUp", ...base });
  };
  const replaceTextarea = async (text: string) => {
    await evalJs(`(() => { const t=document.querySelector(".memory-edit-textarea"); t.focus(); t.select(); return true; })()`);
    await browser.call("Input.insertText", { text });
    await sleep(80);
  };
  const finish = async () => {
    await page.close(ctx).catch(() => {});
    rmSync(root, { recursive: true, force: true });
    process.env.RILL_MEMORY_ROOT = previous.root;
    process.env.RILL_MEMORY_QUIET_MS = previous.quiet;
    process.env.RILL_MEMORY_SWEEP_START_MS = previous.start;
    process.env.RILL_MEMORY_SWEEP_MS = previous.sweep;
    process.env.PI_ROAM_DISCOVERY = previous.discovery;
  };
  return {
    page, browser, manage, save, ownerDir, git, evalJs, sleep, open, clickAt, clickNode,
    tapPoint, tapSelector, pressKey, replaceTextarea, finish,
  };
}

async function waitForSettledGraph(browser: any, evalJs: (expression: string) => Promise<any>) {
  await browser.wait(`document.querySelectorAll("[data-graph-node]").length >= 3`);
  let previous = "";
  for (let attempt = 0; attempt < 30; attempt++) {
    const snapshot = await evalJs(`[...document.querySelectorAll("[data-graph-node]")].map(g => g.getAttribute("transform")).join("|")`);
    if (snapshot === previous) return;
    previous = snapshot;
    await new Promise(resolve => setTimeout(resolve, 250));
  }
}

test("Memory workspace interactions run in a real browser", {
  skip: SKIP_REASON || false,
  timeout: 150_000,
}, async (t) => {
  const world = await openWorld({ settleMs: 250 });
  t.after(() => world.finish());
  const { browser, manage, git, evalJs, sleep, clickAt, clickNode, pressKey, replaceTextarea, ownerDir } = world;
  const log = (..._args: unknown[]) => {};
  await world.open();
  await waitForSettledGraph(browser, evalJs);

  const state = () => evalJs(`(() => {
    const text = s => document.querySelector(s)?.textContent ?? null;
    const box = s => { const e=document.querySelector(s); if(!e) return null; const r=e.getBoundingClientRect(); return {x:r.x,y:r.y,width:r.width,height:r.height}; };
    return {
      activeTab: document.querySelector('[aria-label="Memory view"] [aria-selected="true"]')?.textContent ?? null,
      overview: !!document.querySelector(".memory-overview"),
      rightTitle: text(".memory-overview .memory-right-title"),
      docTitle: text(".memory-doc-title"),
      docBody: text(".memory-doc-body"),
      editing: !!document.querySelector(".memory-edit-textarea"),
      draft: document.querySelector(".memory-edit-textarea")?.value ?? null,
      editError: text(".memory-edit-error"),
      modal: document.querySelector(".memory-modal")?.innerText ?? null,
      notice: text(".memory-banner"),
      selectedNodes: [...document.querySelectorAll(".memory-graph-node[aria-pressed=true]")].map(e => e.getAttribute("data-node-id")),
      selectedFiles: [...document.querySelectorAll("[data-file-row][aria-pressed=true]")].map(e => e.getAttribute("data-file-row")),
      transform: document.querySelector(".memory-graph-svg > g")?.getAttribute("transform") ?? null,
      graphDisplay: getComputedStyle(document.querySelectorAll(".memory-left-pane")[0]).display,
      filesDisplay: getComputedStyle(document.querySelectorAll(".memory-left-pane")[1]).display,
      leftWidth: Math.round(document.querySelector(".memory-left-panel")?.getBoundingClientRect().width ?? 0),
      rightWidth: Math.round(document.querySelector(".memory-right")?.getBoundingClientRect().width ?? 0),
      timelineRows: document.querySelectorAll(".memory-overview .memory-timeline-row").length,
      diffFiles: [...document.querySelectorAll(".memory-overview .memory-diff-path")].map(e => e.textContent),
      fileHistoryRows: document.querySelectorAll(".memory-history-body .memory-timeline-row").length,
      fileDiffFiles: [...document.querySelectorAll(".memory-history-body .memory-diff-path")].map(e => e.textContent),
      restoreButtons: [...document.querySelectorAll(".memory-commit-restore button")].map(e => e.textContent),
      search: document.querySelector(".memory-files-search input")?.value ?? null,
      filesTab: document.querySelector(".memory-files-tabs [aria-selected=true]")?.textContent ?? null,
      treeRows: [...document.querySelectorAll("[data-file-row]")].map(e => e.getAttribute("data-file-row")),
      menuItems: [...document.querySelectorAll(".memory-menu [role=menuitem]")].map(e => ({ text: e.textContent, disabled: e.disabled, title: e.title })),
      modalButtons: [...document.querySelectorAll(".memory-modal-actions button")].map(e => e.textContent),
      editButtons: [...document.querySelectorAll(".memory-edit-buttons .memory-btn")].map(e => ({ text: e.textContent, disabled: e.disabled })),
      graphLegendCols: document.querySelectorAll(".memory-legend-col").length,
      heat: !!document.querySelector(".memory-heat svg"),
      heatFoot: text(".memory-heat-foot"),
      markdownLinks: [...document.querySelectorAll(".memory-markdown a")].map(a => ({ text: a.textContent, href: a.getAttribute("href") })),
      markdownHeading: !!document.querySelector(".memory-markdown h1"),
      markdownTable: !!document.querySelector(".memory-markdown table"),
      markdownCode: !!document.querySelector(".memory-markdown pre"),
      skillBadge: text(".memory-skill-badge"),
      skillFields: [...document.querySelectorAll(".memory-skill-field")].map(e => e.innerText),
      skillEditFab: !!document.querySelector(".memory-edit-fab"),
    };
  })()`);
  const blankPoint = () => evalJs(`(() => { const svg=document.querySelector(".memory-graph-svg"); const r=svg.getBoundingClientRect(); for (let fy of [0.25,0.35,0.5,0.65,0.75]) for (let fx of [0.3,0.4,0.5,0.6,0.7]) { const x=r.left+r.width*fx, y=r.top+r.height*fy; const hit=document.elementFromPoint(x,y); if (hit && (hit===svg || hit.ownerSVGElement===svg) && !hit.closest('[data-graph-node]')) return {x,y}; } return null; })()`);

  await t.test("default view, node selection, links and deselection", async () => {
    let s = await state();
    assert.equal(s.activeTab, "Graph");
    assert.equal(s.overview, true);
    assert.equal(s.rightTitle, "Recent memory changes");
    assert.equal(s.selectedNodes.length, 0);
    assert.equal(s.graphLegendCols, 3);
    assert.equal(s.heat, true);
    assert.match(s.heatFoot, /in the last 6 months/u);
    assert.ok(s.timelineRows > 0);
    assert.ok(s.diffFiles.length > 0);
    assert.ok(Math.abs(s.leftWidth - s.rightWidth) <= 2, "desktop panels start about 50/50");
    assert.equal(await evalJs(`/plugin failed/.test(document.body.innerText)`), false);
    const headBeforeBrowsing = git(["rev-parse", "HEAD"]).trim();
    const labelLayout = await evalJs(`(() => {
      const svg = document.querySelector(".memory-graph-svg").getBoundingClientRect();
      const labels = [...document.querySelectorAll(".memory-graph-node text")].map(t => { const r=t.getBoundingClientRect(); return { id:t.parentElement.getAttribute("data-node-id"), left:r.left, right:r.right, top:r.top, bottom:r.bottom }; });
      const overlaps = [];
      for (let i=0;i<labels.length;i++) for (let j=i+1;j<labels.length;j++) {
        const a=labels[i], b=labels[j];
        if (a.left < b.right - 1 && a.right > b.left + 1 && a.top < b.bottom - 1 && a.bottom > b.top + 1) overlaps.push([a.id,b.id]);
      }
      const outside = labels.filter(l => l.left < svg.left - 1 || l.right > svg.right + 1 || l.top < svg.top - 1 || l.bottom > svg.bottom + 1).map(l => l.id);
      return { count: labels.length, overlaps, outside };
    })()`);
    assert.ok(labelLayout.count >= 14);
    assert.deepEqual(labelLayout.overlaps, [], "node labels do not overlap at the default desktop fit");
    assert.deepEqual(labelLayout.outside, [], "node labels stay inside the graph panel");
    await browser.click('[aria-label="Copy commit SHA"]');
    await browser.wait(`document.querySelector(".memory-copy-note") !== null`);
    assert.match(await evalJs(`document.querySelector(".memory-copy-note")?.textContent`), /Copied|Copy failed/u);

    const transformBefore = s.transform;
    await clickNode("work/rill.md");
    s = await state();
    assert.equal(s.activeTab, "Graph");
    assert.equal(s.overview, false);
    assert.equal(s.docTitle, "work / rill");
    assert.equal(s.graphDisplay, "flex");
    assert.equal(s.filesDisplay, "none");
    assert.deepEqual(s.selectedNodes, ["work/rill.md"]);
    assert.equal(s.markdownHeading, true);
    assert.equal(s.markdownTable, true);
    assert.equal(s.markdownCode, true);
    assert.deepEqual(s.markdownLinks.map((link: any) => link.href), ["goals.md", "../plans/spring.md", "../notes/archive.md"]);
    assert.equal(s.transform, transformBefore, "selecting a node keeps the graph view");

    await browser.click('.memory-markdown a[href="../plans/spring.md"]');
    await browser.wait(`document.querySelector(".memory-doc-title")?.textContent === "plans / spring"`);
    s = await state();
    assert.deepEqual(s.selectedNodes, ["plans/spring.md"]);
    await clickNode("work/rill.md");
    await browser.click('.memory-markdown a[href="../notes/archive.md"]');
    await sleep(150);
    s = await state();
    assert.equal(s.docTitle, "work / rill");
    assert.match(s.notice ?? "", /Linked memory not found: notes\/archive\.md/u);

    await clickNode("work/rill.md");
    s = await state();
    assert.equal(s.overview, true, "re-clicking the selected node returns to Recent memory changes");
    assert.equal(s.docTitle, null);
    await clickNode("plans/spring.md");
    const blank = await blankPoint();
    assert.ok(blank);
    await clickAt(blank.x, blank.y);
    await sleep(320);
    s = await state();
    assert.equal(s.overview, true, "clicking empty graph space clears the selection");
    assert.equal(git(["rev-parse", "HEAD"]).trim(), headBeforeBrowsing, "browsing creates no Git commits");
    const status = await manage({ action: "status" });
    assert.equal(status.runs.length, 0, "browsing starts no model run");
    assert.equal(s.timelineRows > 0 && s.overview, true);
  });

  await t.test("Files and Graph share one selection and preserve state", async () => {
    await clickNode("work/rill.md");
    await browser.click('[aria-label="Memory view"] [role="tab"]:nth-child(2)');
    await sleep(180);
    let s = await state();
    assert.equal(s.activeTab, "Files");
    assert.equal(s.docTitle, "work / rill");
    assert.equal(s.filesDisplay, "flex");
    assert.equal(s.graphDisplay, "none");
    await browser.click('.memory-files-tabs [role="tab"]:nth-child(2)');
    await sleep(150);
    s = await state();
    assert.ok(s.treeRows.includes("work/rill.md"));
    assert.deepEqual(s.selectedFiles, ["work/rill.md"]);
    await browser.type(".memory-files-search input", "preferences");
    await sleep(450);
    s = await state();
    assert.ok(s.treeRows.includes("notes/preferences.md"));
    assert.ok(!s.treeRows.includes("work/rill.md"), "search filters the external tree");
    await browser.click('[aria-label="Memory view"] [role="tab"]:nth-child(1)');
    await sleep(150);
    await browser.click('[aria-label="Memory view"] [role="tab"]:nth-child(2)');
    await sleep(150);
    s = await state();
    assert.equal(s.search, "preferences", "search survives a Graph/Files switch");
    assert.equal(s.docTitle, "work / rill", "detail survives a Graph/Files switch");
    await evalJs(`(() => { const i=document.querySelector(".memory-files-search input"); i.focus(); i.select(); return true; })()`);
    await pressKey("Backspace", "Backspace", 8);
    await sleep(250);
    await browser.click('.memory-files-tabs [role="tab"]:nth-child(1)');
    await sleep(120);
    await browser.click('[data-file-row="human.md"]');
    await sleep(380);
    await browser.click('[aria-label="More file actions"]');
    await sleep(100);
    s = await state();
    assert.equal(s.menuItems.every((item: any) => item.disabled), true, "root file rename and delete stay blocked");
    assert.match(s.menuItems[0].title, /Root memory files/u);
    await browser.escape();
    await browser.click('[aria-label="Memory view"] [role="tab"]:nth-child(2)');
    await sleep(150);
    await browser.click('.memory-files-tabs [role="tab"]:nth-child(2)');
    await sleep(150);
    // Two rapid real clicks in the file tree: the latest file must win.
    const rows = await evalJs(`["work/goals.md","plans/spring.md"].map(p => { const r=document.querySelector('[data-file-row="'+p+'"]').getBoundingClientRect(); return {x:r.x+r.width/2,y:r.y+r.height/2}; })`);
    await clickAt(rows[0].x, rows[0].y);
    await clickAt(rows[1].x, rows[1].y);
    await browser.wait(`document.querySelector(".memory-doc-title")?.textContent === "plans / spring"`);
    await sleep(250);
    s = await state();
    assert.equal(s.docTitle, "plans / spring", "rapid file clicks leave the latest file selected");
    await browser.click('[aria-label="Memory view"] [role="tab"]:nth-child(1)');
    await sleep(150);
    await clickNode("work/MEMORY.md");
    await browser.click('[aria-label="More file actions"]');
    await sleep(100);
    s = await state();
    assert.equal(s.menuItems.every((item: any) => item.disabled), true, "directory index rename and delete stay blocked");
    await browser.escape();
  });

  await t.test("skills are read-only detail only", async () => {
    const skillId = await evalJs(`document.querySelector('[data-graph-node="skill"]')?.getAttribute("data-node-id")`);
    assert.ok(skillId);
    await clickNode(skillId);
    const s = await state();
    assert.equal(s.skillBadge, "Read-only Skill");
    assert.equal(s.skillFields.length, 3);
    assert.match(s.skillFields.join(" "), /meeting-notes|weekly-review/u);
    assert.equal(s.skillEditFab, false);
    await clickNode(skillId);
    assert.equal((await state()).overview, true);
  });

  await t.test("editing, save, unsaved navigation guard and version conflict", async () => {
    await clickNode("work/rill.md");
    await pressKey("e", "KeyE", 69, 2);
    await sleep(200);
    let s = await state();
    assert.equal(s.editing, true);
    assert.equal(s.editButtons.find((b: any) => b.text === "Save").disabled, true);
    const original = s.draft;
    const draft = original.replace("Rill tracks projects and deadlines for the studio.", "Rill tracks projects, deadlines, and review notes for the studio.");
    await replaceTextarea(draft);
    s = await state();
    assert.equal(s.editButtons.find((b: any) => b.text === "Save").disabled, false);
    await browser.click(".memory-edit-buttons .memory-btn:nth-child(2)");
    await sleep(100);
    s = await state();
    assert.equal(s.draft, original, "Reset returns the draft to the saved memory");
    assert.equal(s.editButtons.find((b: any) => b.text === "Save").disabled, true);
    await replaceTextarea(draft);
    s = await state();
    assert.equal(s.draft, draft);
    await browser.click(".memory-edit-buttons .memory-btn:first-child");
    await sleep(150);
    s = await state();
    assert.ok(s.modal && /Save your changes\?/u.test(s.modal));
    assert.deepEqual(s.modalButtons, ["Cancel", "Discard", "Save"]);
    await browser.click(".memory-modal-actions .memory-btn:first-child");
    await sleep(120);
    s = await state();
    assert.equal(s.editing, true);
    assert.equal(s.draft, draft, "Cancel keeps the draft and editor open");

    await clickNode("plans/spring.md");
    s = await state();
    assert.ok(s.modal && /before leaving/u.test(s.modal));
    assert.equal(s.docTitle, "work / rill");
    await browser.click(".memory-modal-actions .memory-btn:first-child");
    await sleep(120);
    s = await state();
    assert.equal(s.editing, true);
    assert.equal(s.draft, draft);
    const headBeforeDiscard = git(["rev-parse", "HEAD"]).trim();
    await clickNode("plans/spring.md");
    await browser.click(".memory-modal-actions .memory-btn:nth-child(2)");
    await sleep(500);
    s = await state();
    assert.equal(s.docTitle, "plans / spring");
    assert.equal(s.editing, false);
    assert.equal(git(["rev-parse", "HEAD"]).trim(), headBeforeDiscard, "Discard writes nothing");

    await browser.click(".memory-edit-fab");
    await sleep(150);
    const springBefore = (await state()).draft;
    await replaceTextarea(`${springBefore}\n## July\n\n- Close the launch retrospective\n`);
    await pressKey("s", "KeyS", 83, 2);
    await browser.wait(`document.querySelector(".memory-banner")?.textContent?.includes("Saved plans/spring.md.")`);
    await sleep(300);
    s = await state();
    assert.equal(s.editing, false);
    assert.equal(git(["rev-parse", "HEAD"]).trim() === headBeforeDiscard, false, "Save creates a real Git commit");
    assert.match(git(["show", "--stat", "--format=%s", "HEAD"]), /plans\/spring\.md/u);
    assert.match(execFileSync("cat", [join(ownerDir, "plans/spring.md")], { encoding: "utf8" }), /Close the launch retrospective/u);

    await browser.click(".memory-edit-fab");
    await sleep(150);
    const conflictDraft = (await state()).draft.replace("## July", "## July draft");
    await replaceTextarea(conflictDraft);
    const fresh = await manage({ action: "file", path: "plans/spring.md" });
    await manage({ action: "save", path: "plans/spring.md", title: fresh.doc.title, description: fresh.doc.description, content: `${fresh.doc.content}\nExternal change from another client.\n`, expectedVersion: String(fresh.doc.version) });
    await browser.click(".memory-edit-buttons .memory-primary-btn");
    await browser.wait(`document.querySelector(".memory-edit-error")?.textContent?.includes("changed in another place")`);
    s = await state();
    assert.equal(s.editing, true);
    assert.equal(s.draft, conflictDraft, "failed save preserves the draft");
    await browser.click(".memory-edit-buttons .memory-btn:first-child");
    await sleep(120);
    await browser.click(".memory-modal-actions .memory-btn:nth-child(2)");
    await sleep(200);
    // Refresh from Memory limits updates the selected file to the external edit.
    await browser.click(".memory-topbar-right .memory-top-btn:not([aria-label])");
    await sleep(150);
    const refresh = await evalJs(`(() => { const b=[...document.querySelectorAll(".memory-modal button")].find(e=>e.textContent==="Refresh"); const r=b.getBoundingClientRect(); return {x:r.left+r.width/2,y:r.top+r.height/2}; })()`);
    await clickAt(refresh.x, refresh.y);
    await sleep(800);
    await browser.escape();
    await sleep(150);
    s = await state();
    assert.match(s.docBody ?? "", /External change from another client\./u);
  });

  await t.test("rename, delete, forgetting and missing-file refresh", async () => {
    await clickNode("notes/preferences.md");
    await browser.click('[aria-label="More file actions"]');
    await sleep(100);
    await browser.click(".memory-menu [role=menuitem]:first-child");
    await sleep(120);
    await evalJs(`(() => { const i=document.querySelector('[aria-label="New memory path"]'); i.focus(); i.select(); return true; })()`);
    await browser.call("Input.insertText", { text: "work/rill.md" });
    await sleep(80);
    await browser.click(".memory-modal-actions .memory-primary-btn");
    await sleep(350);
    let s = await state();
    assert.ok(s.modal && /already exists/u.test(s.modal), "rename reports path collisions without closing");
    await evalJs(`(() => { const i=document.querySelector('[aria-label="New memory path"]'); i.focus(); i.select(); return true; })()`);
    await browser.call("Input.insertText", { text: "notes/preferences-renamed.md" });
    await sleep(80);
    await browser.click(".memory-modal-actions .memory-primary-btn");
    await browser.wait(`document.querySelector(".memory-doc-title")?.textContent?.includes("preferences-renamed")`);
    await sleep(500);
    s = await state();
    assert.match(s.notice ?? "", /Renamed notes\/preferences\.md/u);
    const docsAfterRename = (await manage({ action: "files" })).docs;
    assert.equal(docsAfterRename.some((doc: any) => doc.path === "notes/preferences.md"), false);
    assert.equal(docsAfterRename.some((doc: any) => doc.path === "notes/preferences-renamed.md"), true);
    assert.equal((await manage({ action: "file", path: "notes/preferences.md" })).doc.path, "notes/preferences-renamed.md");
    assert.match(git(["log", "-1", "--format=%s"]), /Renamed in Memory/u);

    const backup = await manage({ action: "export" });
    await browser.click('[aria-label="More file actions"]');
    await sleep(100);
    await browser.click(".memory-menu [role=menuitem]:last-child");
    await sleep(120);
    s = await state();
    assert.match(s.modal ?? "", /marked forgotten/u);
    await browser.click(".memory-modal-actions .memory-danger-btn");
    await browser.wait(`document.querySelector(".memory-overview") !== null`);
    await sleep(700);
    s = await state();
    assert.equal(s.overview, true);
    assert.match(s.notice ?? "", /Deleted notes\/preferences-renamed\.md/u);
    assert.equal((await manage({ action: "files" })).docs.some((doc: any) => doc.path === "notes/preferences-renamed.md"), false);
    const restored = await manage({ action: "restore-backup", text: JSON.stringify(backup) });
    assert.ok(restored.skipped.some((item: any) => item.path === "notes/preferences-renamed.md"), "forgotten memory stays blocked for backup restore");
    assert.equal((await manage({ action: "files" })).docs.some((doc: any) => doc.path === "notes/preferences-renamed.md"), false);

    await clickNode("projects/website.md");
    const current = await manage({ action: "file", path: "projects/website.md" });
    await manage({ action: "delete", path: "projects/website.md", expectedVersion: String(current.doc.version) });
    await browser.click(".memory-topbar-right .memory-top-btn:not([aria-label])");
    await sleep(150);
    const refresh = await evalJs(`(() => { const b=[...document.querySelectorAll(".memory-modal button")].find(e=>e.textContent==="Refresh"); const r=b.getBoundingClientRect(); return {x:r.left+r.width/2,y:r.top+r.height/2}; })()`);
    await clickAt(refresh.x, refresh.y);
    await sleep(900);
    await browser.escape();
    await sleep(150);
    s = await state();
    assert.equal(s.overview, true, "a missing selected file returns to the overview");
    assert.equal(s.docTitle, null);
    assert.match(s.notice ?? "", /no longer available/u);
  });

  await t.test("file history shows real Git diffs and restores a version", async () => {
    await clickNode("work/rill.md");
    await browser.click(".memory-doc-tools [role=tab]:nth-child(2)");
    await browser.wait(`document.querySelectorAll(".memory-history-body .memory-timeline-row").length > 0`);
    await browser.wait(`document.querySelector(".memory-history-body .memory-commit-subject") !== null`);
    await sleep(250);
    let s = await state();
    assert.ok(s.fileHistoryRows >= 3);
    assert.ok(s.fileDiffFiles.includes("work/rill.md"));
    assert.deepEqual(s.restoreButtons, ["Undo this change", "Restore this version"]);
    const before = (await manage({ action: "file", path: "work/rill.md" })).doc.content;
    const headBefore = git(["rev-parse", "HEAD"]).trim();
    await browser.click(".memory-commit-restore .memory-btn:first-child");
    await browser.wait(`document.querySelector(".memory-banner")?.textContent?.includes("restored")`);
    await sleep(700);
    const after = (await manage({ action: "file", path: "work/rill.md" })).doc.content;
    assert.notEqual(after, before, "Undo restores the content before the selected commit");
    assert.notEqual(git(["rev-parse", "HEAD"]).trim(), headBefore, "restore writes a real Git commit");
  });

  await t.test("divider, graph gestures, keyboard, reduced motion and 1920 layout", async () => {
    const box = (selector: string) => evalJs(`(() => { const r=document.querySelector(${JSON.stringify(selector)}).getBoundingClientRect(); return {x:r.x,y:r.y,width:r.width,height:r.height}; })()`);
    const leftWidth = () => evalJs(`Math.round(document.querySelector(".memory-left-panel").getBoundingClientRect().width)`);
    await browser.click('[aria-label="Memory view"] [role="tab"]:nth-child(1)');
    await sleep(150);
    const transformBeforeResize = (await state()).transform;
    const w0 = await leftWidth();
    const divider = await box(".memory-divider");
    await browser.drag(".memory-divider", divider.x + divider.width / 2 + 140, divider.y + divider.height / 2);
    await sleep(250);
    const w1 = await leftWidth();
    assert.ok(w1 > w0 + 100, "dragging the divider widens the left panel");
    assert.equal((await state()).transform, transformBeforeResize, "resizing panels does not reset the graph view");
    await evalJs(`document.querySelector(".memory-divider").focus()`);
    await pressKey("ArrowRight", "ArrowRight", 39);
    await sleep(180);
    const w2 = await leftWidth();
    assert.equal(w2, w1 + 16, "arrow keys resize by 16 pixels");
    await pressKey("Home", "Home", 36);
    await sleep(180);
    assert.equal(await leftWidth(), 260, "Home clamps the left panel to its minimum");
    const divider2 = await box(".memory-divider");
    const dx = divider2.x + divider2.width / 2;
    const dy = divider2.y + divider2.height / 2;
    await clickAt(dx, dy, 1);
    await clickAt(dx, dy, 2);
    await sleep(250);
    assert.ok(Math.abs((await leftWidth()) - w0) <= 2, "double-click resets the divider to 50/50");

    // Zoom controls, wheel, pan, node drag and double-click keep selection intact.
    await clickNode("plans/spring.md");
    const parseTransform = (value: string | null) => {
      const match = /translate\(([-0-9.e]+),([-0-9.e]+)\) scale\(([-0-9.e]+)\)/u.exec(value ?? "");
      return match ? { x: Number(match[1]), y: Number(match[2]), k: Number(match[3]) } : null;
    };
    const t0 = parseTransform((await state()).transform);
    await browser.click('[aria-label="Zoom in"]');
    await sleep(150);
    const t1 = parseTransform((await state()).transform);
    assert.ok(t0 && t1 && t1.k > t0.k, "zoom in button increases scale");
    await browser.click('[aria-label="Reset view"]');
    await sleep(180);
    const blank = await blankPoint();
    assert.ok(blank);
    await browser.call("Input.dispatchMouseEvent", { type: "mouseWheel", x: blank.x, y: blank.y, deltaX: 0, deltaY: -260 });
    await sleep(180);
    const tWheel = parseTransform((await state()).transform);
    assert.ok(tWheel && t1 && tWheel.k > t1.k, "wheel zooms around the pointer");
    await browser.call("Input.dispatchMouseEvent", { type: "mouseMoved", x: blank.x, y: blank.y });
    await browser.call("Input.dispatchMouseEvent", { type: "mousePressed", x: blank.x, y: blank.y, button: "left", buttons: 1, clickCount: 1 });
    for (let step = 1; step <= 6; step++) {
      await browser.call("Input.dispatchMouseEvent", { type: "mouseMoved", x: blank.x + step * 10, y: blank.y + step * 5, button: "left", buttons: 1 });
    }
    await browser.call("Input.dispatchMouseEvent", { type: "mouseReleased", x: blank.x + 60, y: blank.y + 30, button: "left", buttons: 0, clickCount: 1 });
    await sleep(180);
    const tPan = parseTransform((await state()).transform);
    assert.ok(tPan && tWheel && Math.abs(tPan.x - tWheel.x) > 10, "panning changes the view offset");
    const nodePoint = await evalJs(`(() => { const g=document.querySelector('[data-node-id="plans/spring.md"]'); const r=g.querySelector('circle').getBoundingClientRect(); return {x:r.x+r.width/2,y:r.y+r.height/2,gx:g.getAttribute("transform")}; })()`);
    await browser.call("Input.dispatchMouseEvent", { type: "mouseMoved", x: nodePoint.x, y: nodePoint.y });
    await browser.call("Input.dispatchMouseEvent", { type: "mousePressed", x: nodePoint.x, y: nodePoint.y, button: "left", buttons: 1, clickCount: 1 });
    for (let step = 1; step <= 6; step++) {
      await browser.call("Input.dispatchMouseEvent", { type: "mouseMoved", x: nodePoint.x + step * 6, y: nodePoint.y + step * 3, button: "left", buttons: 1 });
    }
    await browser.call("Input.dispatchMouseEvent", { type: "mouseReleased", x: nodePoint.x + 36, y: nodePoint.y + 18, button: "left", buttons: 0, clickCount: 1 });
    await sleep(320);
    let s = await state();
    const moved = await evalJs(`document.querySelector('[data-node-id="plans/spring.md"]')?.getAttribute("transform")`);
    assert.notEqual(moved, nodePoint.gx, "dragging a node moves it");
    assert.deepEqual(s.selectedNodes, ["plans/spring.md"], "dragging a node keeps selection");
    assert.equal(s.overview, false);
    const blank2 = await blankPoint();
    await clickAt(blank2.x, blank2.y, 1);
    await clickAt(blank2.x, blank2.y, 2);
    await sleep(300);
    s = await state();
    assert.deepEqual(s.selectedNodes, ["plans/spring.md"], "double-click zooming does not clear selection");
    await browser.click('[aria-label="Reset view"]');
    await sleep(200);
    await evalJs(`document.querySelector('[data-node-id="work/goals.md"]').focus()`);
    await browser.call("Input.dispatchKeyEvent", { type: "keyDown", key: "Enter", code: "Enter", windowsVirtualKeyCode: 13, text: "\r" });
    await browser.call("Input.dispatchKeyEvent", { type: "keyUp", key: "Enter", code: "Enter", windowsVirtualKeyCode: 13 });
    await sleep(400);
    s = await state();
    assert.equal(s.docTitle, "work / goals", "Enter opens a focused graph node");
    assert.match(await evalJs(`document.querySelector('[data-node-id="work/goals.md"]')?.getAttribute("aria-label")`), /External goals, work\/goals\.md/u);

    // Reduced motion: graph appears settled with no entrance transition.
    await browser.call("Emulation.setEmulatedMedia", { features: [{ name: "prefers-color-scheme", value: "dark" }, { name: "prefers-reduced-motion", value: "reduce" }] });
    await browser.reload();
    await browser.wait(`document.querySelector(".memory-workspace") !== null && document.querySelectorAll("[data-graph-node]").length >= 3`);
    await sleep(250);
    const reduced = await evalJs(`(() => { const g=document.querySelector(".memory-graph-svg g g"); return { reduced: matchMedia("(prefers-reduced-motion: reduce)").matches, opacity: g?.style.opacity, transition: g?.style.transition }; })()`);
    assert.equal(reduced.reduced, true);
    assert.equal(reduced.opacity, "1");
    assert.equal(reduced.transition, "none");
    await browser.call("Emulation.setEmulatedMedia", { features: [{ name: "prefers-color-scheme", value: "dark" }, { name: "prefers-reduced-motion", value: "no-preference" }] });

    // 1920 desktop and light theme render both panels without horizontal overflow.
    await browser.size({ width: 1920, height: 1080, phone: false });
    await sleep(450);
    await world.open();
    await waitForSettledGraph(browser, evalJs);
    const desktop = await evalJs(`(() => { const l=document.querySelector(".memory-left-panel").getBoundingClientRect(), r=document.querySelector(".memory-right").getBoundingClientRect(); return { left:Math.round(l.width), right:Math.round(r.width), scrollWidth:document.documentElement.scrollWidth, innerWidth }; })()`);
    assert.ok(desktop.left > 900 && Math.abs(desktop.left - desktop.right) <= 2);
    assert.ok(desktop.scrollWidth <= desktop.innerWidth);
    const darkBackground = await evalJs(`getComputedStyle(document.querySelector(".memory-app")).backgroundColor`);
    await browser.colorScheme("light");
    await sleep(250);
    const lightBackground = await evalJs(`getComputedStyle(document.querySelector(".memory-app")).backgroundColor`);
    assert.notEqual(lightBackground, darkBackground, "Roam light semantic tokens change the Memory surface");

    // Delete all external memory still keeps root files and shows the empty external state.
    await evalJs(`window.confirm = () => true`);
    await browser.click(".memory-topbar-right .memory-top-btn:not([aria-label])");
    await sleep(150);
    const deleteAll = await evalJs(`(() => { const b=[...document.querySelectorAll(".memory-modal button")].find(e=>e.textContent==="Delete all external memory"); const r=b.getBoundingClientRect(); return {x:r.left+r.width/2,y:r.top+r.height/2}; })()`);
    await clickAt(deleteAll.x, deleteAll.y);
    await sleep(900);
    assert.match(await evalJs(`document.querySelector(".memory-modal")?.innerText ?? ""`), /Deleted \d+ external memory file/u);
    await browser.escape();
    await sleep(150);
    await browser.click('[aria-label="Memory view"] [role="tab"]:nth-child(2)');
    await sleep(150);
    await browser.click('.memory-files-tabs [role="tab"]:nth-child(2)');
    await sleep(150);
    const emptyExternal = await state();
    assert.equal(emptyExternal.treeRows.length, 0);
    assert.match(await evalJs(`document.querySelector(".memory-files-list")?.innerText ?? ""`), /No external memory files yet\./u);
    await browser.click('.memory-files-tabs [role="tab"]:nth-child(1)');
    await sleep(120);
    const coreLeft = await state();
    assert.deepEqual(coreLeft.treeRows, ["human.md", "MEMORY.md", "persona.md"], "Delete all external memory keeps the three root files");
  });

  assert.deepEqual(browser.errors, [], "browser console has no errors");
  log("desktop browser regression complete");
});

test("Memory workspace works as a standalone phone view", {
  skip: SKIP_REASON || false,
  timeout: 120_000,
}, async (t) => {
  const world = await openWorld({ viewport: { width: 390, height: 844, phone: true }, settleMs: 200 });
  t.after(() => world.finish());
  const { browser, evalJs, sleep, tapPoint, tapSelector, clickNode, replaceTextarea } = world;
  await world.open();
  await sleep(600);
  const state = () => evalJs(`(() => {
    const display = s => { const e=document.querySelector(s); return e ? getComputedStyle(e).display : null; };
    return {
      width: innerWidth, scrollWidth: document.documentElement.scrollWidth,
      activeTab: document.querySelector('[aria-label="Memory view"] [aria-selected="true"]')?.textContent ?? null,
      left: display(".memory-left-panel"), right: display(".memory-right"),
      title: document.querySelector(".memory-doc-title")?.textContent ?? null,
      overview: !!document.querySelector(".memory-overview"),
      selectedNodes: [...document.querySelectorAll(".memory-graph-node[aria-pressed=true]")].map(e => e.getAttribute("data-node-id")),
      transform: document.querySelector(".memory-graph-svg > g")?.getAttribute("transform") ?? null,
      editing: !!document.querySelector(".memory-edit-textarea"),
      draft: document.querySelector(".memory-edit-textarea")?.value ?? null,
      modal: document.querySelector(".memory-modal")?.innerText ?? null,
      search: document.querySelector(".memory-files-search input")?.value ?? null,
      filesTab: document.querySelector(".memory-files-tabs [aria-selected=true]")?.textContent ?? null,
      rows: [...document.querySelectorAll("[data-file-row]")].map(e => e.getAttribute("data-file-row")),
    };
  })()`);
  const tapNode = async (id: string) => {
    const point = await evalJs(`(() => { const g=document.querySelector('[data-node-id="${id}"]'); const r=g.querySelector('circle').getBoundingClientRect(); return {x:r.x+r.width/2,y:r.y+r.height/2}; })()`);
    await tapPoint(point.x, point.y);
  };

  let s = await state();
  assert.equal(s.activeTab, "Graph");
  assert.equal(s.left, "flex");
  assert.equal(s.right, "none");
  assert.equal(s.overview, true);
  assert.ok(s.scrollWidth <= s.width);
  await tapSelector('[aria-label="Recent memory changes"]');
  s = await state();
  assert.equal(s.left, "none");
  assert.equal(s.right, "flex");
  assert.equal(s.overview, true);
  await tapSelector('[aria-label="Back to memory view"]');
  await sleep(200);
  assert.equal((await state()).left, "flex");

  const graphTransform = (await state()).transform;
  await tapNode("work/rill.md");
  s = await state();
  assert.equal(s.left, "none");
  assert.equal(s.right, "flex");
  assert.equal(s.title, "work / rill");
  assert.deepEqual(s.selectedNodes, ["work/rill.md"]);
  await tapSelector('[aria-label="Back to memory view"]');
  s = await state();
  assert.equal(s.left, "flex");
  assert.equal(s.right, "none");
  assert.equal(s.transform, graphTransform, "Back keeps the graph view");
  assert.deepEqual(s.selectedNodes, ["work/rill.md"]);
  await tapNode("work/rill.md");
  assert.equal((await state()).title, "work / rill", "tapping the selected node reopens its standalone detail");

  await browser.click(".memory-edit-fab");
  await sleep(180);
  const draft = (await state()).draft.replace("Rill tracks projects and deadlines for the studio.", "Mobile draft keeps changes.");
  await replaceTextarea(draft);
  await tapSelector('[aria-label="Back to memory view"]');
  assert.equal((await state()).editing, true);
  await tapNode("work/rill.md");
  s = await state();
  assert.equal(s.editing, true);
  assert.equal(s.draft, draft, "Back and reopen keep the unsaved draft");
  await tapSelector('[aria-label="Back to memory view"]');
  await tapNode("plans/spring.md");
  s = await state();
  assert.ok(s.modal && /before leaving/u.test(s.modal));
  await tapSelector(".memory-modal-actions .memory-btn:first-child");
  s = await state();
  assert.equal(s.editing, true);
  assert.deepEqual(s.selectedNodes, ["work/rill.md"]);
  await tapNode("work/rill.md");
  assert.equal((await state()).draft, draft);
  await browser.click(".memory-edit-buttons .memory-btn:first-child");
  await sleep(160);
  await tapSelector(".memory-modal-actions .memory-btn:nth-child(2)");
  await sleep(200);
  await tapSelector('[aria-label="Back to memory view"]');

  // Touch pan and pinch zoom keep the selection without opening the overview.
  const graphBox = await evalJs(`(() => { const r=document.querySelector(".memory-graph-svg").getBoundingClientRect(); return {x:r.x,y:r.y,width:r.width,height:r.height}; })()`);
  const blank = await evalJs(`(() => { const svg=document.querySelector(".memory-graph-svg"); const r=svg.getBoundingClientRect(); for (let fy of [0.2,0.3,0.4,0.6,0.75]) for (let fx of [0.3,0.5,0.7]) { const x=r.x+r.width*fx, y=r.y+r.height*fy; const hit=document.elementFromPoint(x,y); if (hit && (hit===svg || hit.ownerSVGElement===svg) && !hit.closest('[data-graph-node]')) return {x,y}; } return null; })()`);
  const tBefore = (await state()).transform;
  await browser.call("Input.dispatchTouchEvent", { type: "touchStart", touchPoints: [{ x: blank.x, y: blank.y, id: 1 }] });
  for (let i = 1; i <= 6; i++) await browser.call("Input.dispatchTouchEvent", { type: "touchMove", touchPoints: [{ x: blank.x + i * 8, y: blank.y + i * 4, id: 1 }] });
  await browser.call("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] });
  await sleep(280);
  s = await state();
  assert.notEqual(s.transform, tBefore, "one-finger drag pans the graph");
  assert.deepEqual(s.selectedNodes, ["work/rill.md"]);
  assert.equal(s.overview, false);
  const cx = graphBox.x + graphBox.width / 2;
  const cy = graphBox.y + graphBox.height / 2;
  const tPinch = s.transform;
  await browser.call("Input.dispatchTouchEvent", { type: "touchStart", touchPoints: [{ x: cx - 30, y: cy, id: 1 }, { x: cx + 30, y: cy, id: 2 }] });
  for (let i = 1; i <= 6; i++) {
    await browser.call("Input.dispatchTouchEvent", { type: "touchMove", touchPoints: [{ x: cx - 30 - i * 10, y: cy, id: 1 }, { x: cx + 30 + i * 10, y: cy, id: 2 }] });
  }
  await browser.call("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] });
  await sleep(320);
  s = await state();
  assert.notEqual(s.transform, tPinch, "two-finger pinch zooms the graph");
  assert.deepEqual(s.selectedNodes, ["work/rill.md"]);
  assert.equal(s.overview, false);

  await tapSelector('.memory-seg [role="tab"]:nth-child(2)');
  await sleep(180);
  await tapSelector('.memory-files-tabs [role="tab"]:nth-child(2)');
  await sleep(120);
  await browser.type(".memory-files-search input", "website");
  await sleep(450);
  await tapSelector('[data-file-row="projects/website.md"]');
  await sleep(300);
  s = await state();
  assert.equal(s.title, "projects / website");
  assert.equal(s.left, "none");
  await tapSelector('[aria-label="Back to memory view"]');
  await sleep(220);
  s = await state();
  assert.equal(s.left, "flex");
  assert.equal(s.right, "none");
  assert.equal(s.search, "website");
  assert.equal(s.filesTab, "External (9)");
  assert.ok(s.rows.includes("projects/website.md"));
  assert.ok(s.scrollWidth <= s.width);
  assert.deepEqual(browser.errors, [], "phone browser console has no errors");
});
