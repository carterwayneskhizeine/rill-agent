import assert from "node:assert/strict";
import test from "node:test";
import {
  GROUP_GAP, MAX_ZOOM, MIN_ZOOM, VIEW_BOX, VIEW_CENTER,
  clampNodeToGroup, clientToViewBox, clientToWorld, computeGraph, createGraphMotion, displayGroupBoxes,
  entranceStyle, fitView, fitViewIn, layoutGraph, panByClientDelta, pinchView, placeGraphLabels, settleGraphMotion, stepGraphMotion,
  viewToWorld, viewTransformString, wheelZoomFactor, worldToView, zoomAt,
  type GraphDoc, type GraphSkill, type GraphGroup, type ViewTransform,
} from "../../midi/graph.ts";

function close(actual: number, expected: number, epsilon = 1e-6) {
  assert.ok(Math.abs(actual - expected) <= epsilon, `expected ${expected}, got ${actual}`);
}

function syntheticGraph() {
  const dirs = ["career", "work", "performance", "relationships", "interests", "projects", "preferences", "plans", "lessons", "debt"];
  const counts = [3, 2, 2, 2, 3, 2, 2, 2, 3, 4];
  const docs: GraphDoc[] = [
    { path: "human.md", core: true, size: 9000, description: "Owner profile", links: ["work/rill.md", "human.md"] },
    { path: "persona.md", core: true, size: 4000, description: "Assistant persona", links: ["human.md"] },
    { path: "MEMORY.md", core: true, size: 2500, description: "Root index", links: dirs.map(dir => `${dir}/MEMORY.md`) },
  ];
  dirs.forEach((dir, dirIndex) => {
    for (let index = 0; index < counts[dirIndex]!; index++) {
      docs.push({
        path: `${dir}/${index === 0 ? "MEMORY" : index}.md`,
        core: false,
        size: (index === 0 ? 2500 : 1200) + index * 400 + dirIndex * 100,
        description: `${dir} note ${index}`,
        links: index === 0 ? [`${dir}/1.md`] : ["human.md"],
      });
    }
  });
  const skills: GraphSkill[] = Array.from({ length: 14 }, (_, index) => ({
    id: `skills/synthetic-skill-${index}/SKILL.md`,
    name: `synthetic-skill-${index}`,
    description: "Synthetic skill",
    source: "user",
  }));
  return { docs, skills };
}

function separated(a: GraphGroup, b: GraphGroup, gap = GROUP_GAP) {
  return a.x + a.width + gap <= b.x + 1e-6
    || b.x + b.width + gap <= a.x + 1e-6
    || a.y + a.height + gap <= b.y + 1e-6
    || b.y + b.height + gap <= a.y + 1e-6;
}

test("computeGraph keeps core, external, Skill, folder-group and Markdown reference semantics", () => {
  const docs: GraphDoc[] = [
    { path: "human.md", core: true, size: 9000, description: "Profile", links: ["work/rill.md", "work/rill.md", "missing.md", "human.md"] },
    { path: "work/MEMORY.md", core: false, size: 200, description: "", links: [] },
    { path: "work/rill.md", core: false, size: 1000, description: "Work", links: ["human.md"] },
    { path: "notes.md", core: false, size: 0, description: "Root external", links: [] },
  ];
  const skills: GraphSkill[] = [
    { id: "skills/one/SKILL.md", name: "one", description: "First skill", source: "user" },
    { id: "skills/two/SKILL.md", name: "two", source: "project" },
  ];
  const graph = computeGraph(docs, skills);
  assert.deepEqual(graph.groups, ["Core", "External", "Skills", "work"]);
  assert.deepEqual(graph.nodes.map(node => [node.id, node.kind, node.label, node.group]), [
    ["human.md", "core", "human", "Core"],
    ["work/MEMORY.md", "external", "MEMORY", "work"],
    ["work/rill.md", "external", "rill", "work"],
    ["notes.md", "external", "notes", "External"],
    ["skills/one/SKILL.md", "skill", "one", "Skills"],
    ["skills/two/SKILL.md", "skill", "two", "Skills"],
  ]);
  close(graph.nodes[0]!.r, 17);
  close(graph.nodes[1]!.r, 8 + Math.sqrt(200) / 8);
  close(graph.nodes[2]!.r, 8 + Math.sqrt(1000) / 8);
  assert.equal(graph.nodes[3]!.r, 8);
  assert.equal(graph.nodes[4]!.description, "First skill");
  assert.equal(graph.nodes[5]!.description, "Skill (project)");
  assert.equal(graph.nodes[4]!.path, undefined);
  assert.deepEqual(graph.edges, [{ source: 0, target: 2 }], "duplicate and reverse references collapse to one edge");
});

test("layoutGraph separates group envelopes and places every node inside its group", () => {
  const { docs, skills } = syntheticGraph();
  const graph = computeGraph(docs, skills);
  const layout = layoutGraph(graph);
  assert.equal(layout.nodes.length, graph.nodes.length);
  assert.equal(layout.groups.length, 12);
  for (let left = 0; left < layout.groups.length; left++) {
    for (let right = left + 1; right < layout.groups.length; right++) {
      assert.ok(separated(layout.groups[left]!, layout.groups[right]!), `${layout.groups[left]!.key} and ${layout.groups[right]!.key} overlap`);
    }
  }
  const groupByKey = new Map(layout.groups.map(group => [group.key, group]));
  for (const node of layout.nodes) {
    const group = groupByKey.get(node.group)!;
    assert.ok(group, `missing group ${node.group}`);
    for (const point of [{ x: node.targetX, y: node.targetY }, { x: node.x, y: node.y }]) {
      assert.ok(point.x - node.r >= group.x, `${node.id} leaves the group on the left`);
      assert.ok(point.x + node.r <= group.x + group.width, `${node.id} leaves the group on the right`);
      assert.ok(point.y - node.r >= group.y, `${node.id} leaves the group on top`);
      assert.ok(point.y + node.r <= group.y + group.height, `${node.id} leaves the group on the bottom`);
    }
  }
  const again = layoutGraph(graph);
  assert.deepEqual(again.groups, layout.groups, "layout is deterministic for the same graph");
  assert.deepEqual(again.nodes, layout.nodes, "node targets and shuffle starts are deterministic");
  assert.ok(layout.bounds.minY <= Math.min(...layout.groups.map(group => group.y)) - 20, "bounds reserve space for group labels");

  const stressDocs: GraphDoc[] = [];
  for (let index = 0; index < 32; index++) stressDocs.push({ path: `folder-${index}/MEMORY.md`, core: false, size: 500 });
  const stress = layoutGraph(computeGraph(stressDocs, []));
  assert.equal(stress.groups.length, 32);
  for (let left = 0; left < stress.groups.length; left++) {
    for (let right = left + 1; right < stress.groups.length; right++) {
      assert.ok(separated(stress.groups[left]!, stress.groups[right]!), "stress layout keeps groups apart");
    }
  }
});

test("settled nodes do not overlap and displayed group boxes stay inside separated envelopes", () => {
  const { docs, skills } = syntheticGraph();
  const layout = layoutGraph(computeGraph(docs, skills));
  const motion = settleGraphMotion(createGraphMotion(layout));
  assert.equal(motion.active, false);
  const groupByKey = new Map(layout.groups.map(group => [group.key, group]));
  for (let left = 0; left < motion.nodes.length; left++) {
    const a = motion.nodes[left]!;
    const group = groupByKey.get(a.group)!;
    assert.ok(a.x - a.r >= group.x && a.x + a.r <= group.x + group.width, `${a.id} is horizontally inside its group`);
    assert.ok(a.y - a.r >= group.y && a.y + a.r <= group.y + group.height, `${a.id} is vertically inside its group`);
    for (let right = left + 1; right < motion.nodes.length; right++) {
      const b = motion.nodes[right]!;
      const distance = Math.hypot(a.x - b.x, a.y - b.y);
      assert.ok(distance >= a.r + b.r, `${a.id} overlaps ${b.id}`);
    }
  }
  const boxes = displayGroupBoxes(layout.groups, motion.nodes);
  for (const box of boxes) {
    const envelope = groupByKey.get(box.key)!;
    assert.ok(box.x >= envelope.x - 1e-6 && box.y >= envelope.y - 1e-6, `${box.key} box starts inside its envelope`);
    assert.ok(box.x + box.width <= envelope.x + envelope.width + 1e-6, `${box.key} box ends inside its envelope horizontally`);
    assert.ok(box.y + box.height <= envelope.y + envelope.height + 1e-6, `${box.key} box ends inside its envelope vertically`);
  }
  for (let left = 0; left < boxes.length; left++) {
    for (let right = left + 1; right < boxes.length; right++) {
      const a = boxes[left]!;
      const b = boxes[right]!;
      assert.ok(a.x + a.width <= b.x || b.x + b.width <= a.x || a.y + a.height <= b.y || b.y + b.height <= a.y,
        `${a.key} and ${b.key} displayed boxes overlap`);
    }
  }
});

test("graph entrance motion starts shuffled, settles over ticks and respects reduced motion", () => {
  const { docs, skills } = syntheticGraph();
  const layout = layoutGraph(computeGraph(docs, skills));
  const motion = createGraphMotion(layout);
  assert.equal(motion.active, true);
  assert.equal(motion.reducedMotion, false);
  assert.equal(motion.alpha, 0.8);
  const initial = motion.nodes.map(node => ({ x: node.x, y: node.y }));
  const shuffled = motion.nodes.filter(node => Math.hypot(node.x - node.targetX, node.y - node.targetY) > 4).length;
  assert.ok(shuffled >= motion.nodes.length * 0.75, "most nodes start away from their settled target");
  const afterOne = stepGraphMotion(motion);
  assert.ok(afterOne.ticks === 1 && afterOne.alpha < 0.8);
  const movedOnFirstTick = afterOne.nodes.some((node, index) => Math.hypot(node.x - initial[index]!.x, node.y - initial[index]!.y) > 0.01);
  assert.equal(movedOnFirstTick, true);
  let current = afterOne;
  while (current.active && current.ticks < 700) current = stepGraphMotion(current);
  assert.equal(current.active, false);
  assert.ok(current.ticks < 700, "settle stops by itself once motion is negligible");
  assert.ok(current.ticks > 12);
  const travel = Math.max(...current.nodes.map((node, index) => Math.hypot(node.x - initial[index]!.x, node.y - initial[index]!.y)));
  assert.ok(travel > 10, "nodes visibly move during the entrance");
  const stable = stepGraphMotion(current);
  assert.equal(stable, current, "an inactive motion is not stepped again");

  const reduced = createGraphMotion(layout, { reducedMotion: true });
  assert.equal(reduced.active, false);
  assert.equal(reduced.reducedMotion, true);
  for (let index = 0; index < reduced.nodes.length; index++) {
    close(reduced.nodes[index]!.x, current.nodes[index]!.x, 1e-6);
    close(reduced.nodes[index]!.y, current.nodes[index]!.y, 1e-6);
  }

  const first = layout.nodes[0]!;
  const group = layout.groups.find(item => item.key === first.group)!;
  const previous = new Map([[first.id, { x: -1000, y: -1000 }]]);
  const refreshed = createGraphMotion(layout, { previous });
  const clamped = clampNodeToGroup(-1000, -1000, first.r, group);
  close(refreshed.nodes[0]!.x, clamped.x);
  close(refreshed.nodes[0]!.y, clamped.y);

  const hidden = entranceStyle(false, false);
  assert.equal(hidden.opacity, 0);
  assert.equal(hidden.transform, "scale(0.985)");
  assert.match(hidden.transition, /420ms/);
  assert.match(hidden.transition, /cubic-bezier\(0\.22, 1, 0\.36, 1\)/);
  const shown = entranceStyle(true, false);
  assert.equal(shown.opacity, 1);
  assert.equal(shown.transform, "scale(1)");
  const still = entranceStyle(false, true);
  assert.equal(still.opacity, 1);
  assert.equal(still.transform, "scale(1)");
  assert.equal(still.transition, "none");
});

test("zoomAt keeps the anchored world point fixed for center, pointer and clamped zooms", () => {
  const view: ViewTransform = { x: 120, y: -45, k: 1.3 };
  const centerAnchor = VIEW_CENTER;
  const beforeCenter = viewToWorld(view, centerAnchor);
  const zoomed = zoomAt(view, centerAnchor, 1.2);
  close(zoomed.k, 1.56);
  const afterCenter = viewToWorld(zoomed, centerAnchor);
  close(afterCenter.x, beforeCenter.x);
  close(afterCenter.y, beforeCenter.y);

  const pointer = { x: 720, y: 190 };
  const beforePointer = viewToWorld(view, pointer);
  const pointerZoom = zoomAt(view, pointer, 0.85);
  const afterPointer = viewToWorld(pointerZoom, pointer);
  close(afterPointer.x, beforePointer.x);
  close(afterPointer.y, beforePointer.y);
  assert.notEqual(pointerZoom.x, zoomed.x);

  const high = { x: 10, y: 20, k: MAX_ZOOM * 0.95 };
  const highWorld = viewToWorld(high, centerAnchor);
  const clampedHigh = zoomAt(high, centerAnchor, 2);
  assert.equal(clampedHigh.k, MAX_ZOOM);
  close(viewToWorld(clampedHigh, centerAnchor).x, highWorld.x);
  close(viewToWorld(clampedHigh, centerAnchor).y, highWorld.y);
  assert.deepEqual(zoomAt({ ...clampedHigh }, centerAnchor, 2), clampedHigh, "zooming further at the limit keeps the view");

  const low = { x: 0, y: 0, k: MIN_ZOOM * 1.1 };
  const lowWorld = viewToWorld(low, pointer);
  const clampedLow = zoomAt(low, pointer, 0.1);
  assert.equal(clampedLow.k, MIN_ZOOM);
  close(viewToWorld(clampedLow, pointer).x, lowWorld.x);
  close(viewToWorld(clampedLow, pointer).y, lowWorld.y);
});

test("fitView, wheel, pan, double-click anchor and pinch keep the intended view center or pointer fixed", () => {
  const { docs, skills } = syntheticGraph();
  const layout = layoutGraph(computeGraph(docs, skills));
  const fitted = fitView(layout.bounds);
  const { bounds } = layout;
  for (const corner of [
    { x: bounds.minX, y: bounds.minY },
    { x: bounds.maxX, y: bounds.maxY },
  ]) {
    const point = worldToView(fitted, corner);
    assert.ok(point.x >= 32 - 1e-6 && point.x <= VIEW_BOX.width - 32 + 1e-6);
    assert.ok(point.y >= 32 - 1e-6 && point.y <= VIEW_BOX.height - 32 + 1e-6);
  }
  const boundsCenter = worldToView(fitted, { x: (bounds.minX + bounds.maxX) / 2, y: (bounds.minY + bounds.maxY) / 2 });
  close(boundsCenter.x, VIEW_CENTER.x, 1e-6);
  close(boundsCenter.y, VIEW_CENTER.y, 1e-6);
  assert.ok(fitted.k > 0.3 && fitted.k <= 1.25);
  const small = fitView({ minX: 0, minY: 0, maxX: 10, maxY: 10, width: 10, height: 10 });
  assert.equal(small.k, 1.25);
  assert.deepEqual(fitView({ minX: 0, minY: 0, maxX: 0, maxY: 0, width: 0, height: 0 }), { x: 0, y: 0, k: 1 });

  const panned = panByClientDelta(fitted, 120, -60, { left: 0, top: 0, width: 1400, height: 560 });
  close(panned.x, fitted.x + 120);
  close(panned.y, fitted.y - 60);
  const beforePanZoom = viewToWorld(panned, VIEW_CENTER);
  const centerZoom = zoomAt(panned, VIEW_CENTER, 1.2);
  const afterPanZoom = viewToWorld(centerZoom, VIEW_CENTER);
  close(afterPanZoom.x, beforePanZoom.x);
  close(afterPanZoom.y, beforePanZoom.y);

  assert.ok(wheelZoomFactor(-100) > 1);
  assert.ok(wheelZoomFactor(100) < 1);
  assert.equal(wheelZoomFactor(0), 1);
  assert.ok(wheelZoomFactor(-10, 1) > wheelZoomFactor(-10, 0));
  assert.ok(wheelZoomFactor(-10, 0, true) > wheelZoomFactor(-10, 0, false));

  const rect = { left: 10, top: 20, width: 920, height: 560 };
  assert.deepEqual(clientToViewBox(10, 20, rect), { x: 0, y: 0 });
  const center = clientToViewBox(470, 300, rect);
  close(center.x, 460);
  close(center.y, 280);
  const wide = { left: 0, top: 0, width: 1400, height: 560 };
  assert.deepEqual(clientToViewBox(240, 0, wide), { x: 0, y: 0 });
  const wideCenter = clientToViewBox(700, 280, wide);
  close(wideCenter.x, 460);
  close(wideCenter.y, 280);
  const tall = { left: 50, top: 30, width: 500, height: 800 };
  const tallScale = 500 / 920;
  const tallOffsetY = (800 - 560 * tallScale) / 2;
  const tallTopLeft = clientToViewBox(50, 30 + tallOffsetY, tall);
  close(tallTopLeft.x, 0, 1e-3);
  close(tallTopLeft.y, 0, 1e-3);
  const tallCenter = clientToViewBox(50 + 250, 30 + 400, tall);
  close(tallCenter.x, 460, 1e-6);
  close(tallCenter.y, 280, 1e-6);

  const pointerClient = { x: 700, y: 400 };
  const pointerView = clientToViewBox(pointerClient.x, pointerClient.y, wide);
  const pointerWorld = clientToWorld(pointerClient.x, pointerClient.y, wide, panned);
  const pointerZoom = zoomAt(panned, pointerView, wheelZoomFactor(-120));
  const pointerWorldAfter = clientToWorld(pointerClient.x, pointerClient.y, wide, pointerZoom);
  close(pointerWorldAfter.x, pointerWorld.x);
  close(pointerWorldAfter.y, pointerWorld.y);
  const doubleClick = zoomAt(panned, pointerView, 1.35);
  close(viewToWorld(doubleClick, pointerView).x, pointerWorld.x);

  const pinchStart = { x: 100, y: 50, k: 1.2 };
  const pinchMid = { x: 420, y: 260 };
  const movedMid = { x: 460, y: 250 };
  const pinched = pinchView(pinchStart, pinchMid, movedMid, 1.5);
  close(pinched.k, 1.8);
  const anchored = viewToWorld(pinchStart, pinchMid);
  const afterPinch = viewToWorld(pinched, movedMid);
  close(afterPinch.x, anchored.x);
  close(afterPinch.y, anchored.y);
  assert.deepEqual(pinchView(pinchStart, pinchMid, pinchMid, 1.25), zoomAt(pinchStart, pinchMid, 1.25));
  assert.match(viewTransformString(panned), /^translate\(.+\) scale\(.+\)$/);
});

test("fitViewIn fits inside the usable area left by panel overlays at the real viewport size", () => {
  const bounds = { minX: -100, minY: -50, maxX: 500, maxY: 350, width: 600, height: 400 };
  const viewport = { width: 667, height: 882 };
  const insets = { top: 76, right: 44, bottom: 118, left: 24 };
  const view = fitViewIn(bounds, viewport, insets);
  const left = bounds.minX * view.k + view.x;
  const right = bounds.maxX * view.k + view.x;
  const top = bounds.minY * view.k + view.y;
  const bottom = bounds.maxY * view.k + view.y;
  close(left, 24);
  close(right, 667 - 44);
  assert.ok(top >= 76 - 1e-6 && bottom <= 882 - 118 + 1e-6, "the graph stays inside the usable vertical area");
  close((left + right) / 2, 24 + (667 - 24 - 44) / 2);
  close((top + bottom) / 2, 76 + (882 - 76 - 118) / 2);
  const narrow = fitViewIn(bounds, { width: 370, height: 700 }, { top: 66, right: 36, bottom: 108, left: 12 });
  close(bounds.minX * narrow.k + narrow.x, 12);
  close(bounds.maxX * narrow.k + narrow.x, 370 - 36);
  assert.ok(narrow.k < view.k, "a narrower panel uses a smaller fit scale instead of deforming the canvas");
  const centered = fitViewIn(bounds, { width: 920, height: 560 }, { top: 32, right: 32, bottom: 32, left: 32 });
  const symmetric = fitView(bounds, { width: 920, height: 560 }, 32);
  close(centered.k, symmetric.k);
  close(centered.x, symmetric.x);
  close(centered.y, symmetric.y);
});

test("placeGraphLabels keeps readable labels apart at a narrow mobile scale", () => {
  const docs: GraphDoc[] = [
    { path: "human.md", core: true, size: 900, description: "Owner profile", links: ["work/rill.md"] },
    { path: "persona.md", core: true, size: 900, description: "Assistant persona", links: [] },
    { path: "MEMORY.md", core: true, size: 500, description: "Root index", links: ["human.md", "persona.md", "work/rill.md"] },
    { path: "work/MEMORY.md", core: false, size: 300, description: "Work index", links: ["work/rill.md"] },
    { path: "work/rill.md", core: false, size: 800, description: "Work notes", links: ["human.md"] },
  ];
  const skills: GraphSkill[] = [
    { id: "skills/one/SKILL.md", name: "weekly-review", description: "Review the week", source: "user" },
    { id: "skills/two/SKILL.md", name: "meeting-notes", description: "Meeting notes", source: "user" },
  ];
  const layout = layoutGraph(computeGraph(docs, skills));
  const settled = settleGraphMotion(createGraphMotion(layout, { reducedMotion: true }));
  const view: ViewTransform = { x: 20, y: 10, k: 0.52 };
  const visible = new Set(settled.nodes.map(node => node.id));
  const placements = placeGraphLabels(settled.nodes, view, visible, new Set(["human.md"]));
  assert.equal(placements.size, settled.nodes.length);
  const rects = settled.nodes.map(node => {
    const point = placements.get(node.id)!;
    const width = Math.min(180, Math.max(18, node.label.length * 6.8 + 4));
    const cx = view.x + (node.x + point.x) * view.k;
    const cy = view.y + (node.y + point.y) * view.k;
    return { id: node.id, left: cx - width / 2, right: cx + width / 2, top: cy - 10, bottom: cy + 3 };
  });
  for (let left = 0; left < rects.length; left++) {
    for (let right = left + 1; right < rects.length; right++) {
      const a = rects[left]!;
      const b = rects[right]!;
      const overlaps = a.left < b.right - 2 && a.right > b.left + 2 && a.top < b.bottom - 2 && a.bottom > b.top + 2;
      assert.equal(overlaps, false, `${a.id} label overlaps ${b.id} label at mobile scale`);
    }
  }
  assert.deepEqual(placeGraphLabels(settled.nodes, view, visible, new Set(["human.md"])), placements, "placement is deterministic");
});
