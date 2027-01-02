import { Markdown } from "@earendil-works/elanor-markdown/react";
import { defineFacet, sessionOf, Translations } from "@earendil-works/pi-roam/v1";
import { appView, ErrorLine, homePath, useAction, useHeld, useLinkHref, useLinks, useNarrowViewport } from "@earendil-works/pi-roam/v1/web";
import { useRoute } from "@earendil-works/pi-roam/v1/web/kit";
import { CodingRailSections } from "@earendil-works/pi-roam/v1/web/coding";
import { useEffect, useMemo, useRef, useState, type ChangeEvent, type CSSProperties, type MouseEvent, type PointerEvent as ReactPointerEvent, type ReactNode } from "react";
import {
  clampNodeToGroup, clientToViewBox, clientToWorld, computeGraph, createGraphMotion, displayGroupBoxes, DOUBLE_CLICK_ZOOM,
  entranceStyle, fitView, LABEL_MIN_SCALE, layoutGraph, panByClientDelta, pinchView, stepGraphMotion, VIEW_BOX, VIEW_CENTER,
  viewTransformString, wheelZoomFactor, zoomAt, type GraphMotion, type Point, type PositionedNode, type ViewTransform,
} from "./graph.ts";
import { mainChat, memory } from "./contract.ts";
import { midi } from "./plugin.ts";
import { logo } from "./logo.ts";

type DocMeta = {
  path: string; title: string; description: string; category: string; core: boolean; links: string[];
  version: number; updatedAt: number; size?: number; legacy?: { id?: string; kind?: string; scope?: string; date?: string };
};
type DocFull = DocMeta & { content: string };
type Change = {
  id: number; at: number; author: "owner" | "assistant"; operation: string; path: string;
  before: string | null; after: string | null; summary: string; session?: string; entry?: string;
  evidence?: string; version: number; commit?: string;
};
type Run = {
  id: string; session: string; started: number; finished?: number; status: string; model?: string; provider?: string;
  entries: number; input: number; output: number; cacheRead: number; cacheWrite: number; duration: number;
  changes: number; skipped: number; error?: string; fromCursor: number; toCursor: number;
};
type GitFile = { path: string; status: string; before?: string | null; after?: string | null };
type GitCommit = {
  sha: string; parents: string[]; at: number; authorName: string; authorEmail: string;
  subject: string; body: string; files: GitFile[];
};
type GitStatus = {
  head: string | null; remote: string | null; pending: number; lastError?: string;
  push: { state: string; attempts: number; lastError?: string; updatedAt: number; head?: string };
};
type Skill = { id: string; name: string; description: string; source: string; kind: "skill" };
type Status = {
  verification: { ok: boolean; problem?: string }; paused: boolean;
  counts: { files: number; core: number; topics: number; external?: number }; runs: Run[];
  pending: { session: string; status: string; error?: string; updatedAt: number }[];
  syncing: boolean; pendingCount: number; git?: GitStatus;
};
type Args = {
  action: string; path: string; title: string; description: string; content: string; links: string;
  expectedVersion: string; changeId: string; side: string; query: string; paused: string; text: string;
  limit: string; newPath: string; sha: string; remote: string; commitPath: string;
};
const EMPTY_ARGS: Args = {
  action: "", path: "", title: "", description: "", content: "", links: "",
  expectedVersion: "", changeId: "", side: "", query: "", paused: "", text: "", limit: "",
  newPath: "", sha: "", remote: "", commitPath: "",
};

const ui = {
  canvas: "var(--semantic-color-background-canvas, transparent)",
  fill: "var(--semantic-color-background-fill-secondary, rgba(127,127,127,0.08))",
  ghost: "var(--semantic-color-background-fill-ghost-neutral, transparent)",
  ghostHover: "var(--semantic-color-background-fill-ghost-neutral-hover, rgba(127,127,127,0.14))",
  ghostActive: "var(--semantic-color-background-fill-ghost-neutral-active, rgba(127,127,127,0.2))",
  border: "var(--semantic-color-border-primary, rgba(127,127,127,0.32))",
  border2: "var(--semantic-color-border-secondary, rgba(127,127,127,0.2))",
  text: "var(--semantic-color-text-primary, inherit)",
  text2: "var(--semantic-color-text-secondary, inherit)",
  link: "var(--semantic-color-text-link, LinkText)",
  positive: "var(--semantic-color-text-positive, inherit)",
  negative: "var(--semantic-color-text-negative, inherit)",
  warning: "var(--semantic-color-text-warning, inherit)",
  focus: "var(--semantic-color-focus-ring, Highlight)",
};
const buttonStyle = {
  display: "inline-flex", alignItems: "center", justifyContent: "center", gap: 5,
  border: `1px solid ${ui.border}`, borderRadius: 7, padding: "5px 10px", minHeight: 30,
  background: ui.ghost, color: ui.text, cursor: "pointer", font: "inherit", fontSize: 12,
} as const;
const iconButton = { ...buttonStyle, padding: "4px 7px", minWidth: 30 } as const;
const inputStyle = {
  width: "100%", boxSizing: "border-box", padding: "7px 9px", borderRadius: 7,
  border: `1px solid ${ui.border}`, background: ui.canvas, color: ui.text, font: "inherit", fontSize: 13,
} as const;

function shortTime(at: number) {
  const date = new Date(at);
  if (Date.now() - at < 86_400_000) return date.toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });
  return date.toLocaleDateString([], { month: "short", day: "numeric" });
}
function fullTime(at: number) {
  return new Date(at).toLocaleString([], { year: "numeric", month: "short", day: "numeric", hour: "2-digit", minute: "2-digit" });
}
function originOf(commit: { body?: string; authorName?: string }) {
  if (commit.body && /^Origin:\s*Owner\b/imu.test(commit.body)) return "Owner";
  return "Rill";
}
function fileName(path: string) { return path.split("/").at(-1)?.replace(/\.md$/u, "") ?? path; }
function dirName(path: string) { return path.includes("/") ? path.split("/")[0]! : ""; }
function isIndex(path: string) { return path.split("/").at(-1) === "MEMORY.md"; }
function isRoot(path: string) { return path === "human.md" || path === "persona.md" || path === "MEMORY.md"; }

type DiffLine = { type: "same" | "add" | "remove"; text: string };
function diffLines(before: string | null | undefined, after: string | null | undefined): DiffLine[] {
  const left = (before ?? "").split("\n");
  const right = (after ?? "").split("\n");
  if (before === null || before === undefined) return right.map(text => ({ type: "add" as const, text }));
  if (after === null || after === undefined) return left.map(text => ({ type: "remove" as const, text }));
  if (left.length > 260 || right.length > 260) return [...left.map(text => ({ type: "remove" as const, text })), ...right.map(text => ({ type: "add" as const, text }))];
  const n = left.length, m = right.length;
  const dp: Uint32Array[] = Array.from({ length: n + 1 }, () => new Uint32Array(m + 1));
  for (let i = n - 1; i >= 0; i--) for (let j = m - 1; j >= 0; j--) dp[i]![j] = left[i] === right[j] ? dp[i + 1]![j + 1]! + 1 : Math.max(dp[i + 1]![j]!, dp[i]![j + 1]!);
  const out: DiffLine[] = [];
  let i = 0, j = 0;
  while (i < n && j < m) {
    if (left[i] === right[j]) { out.push({ type: "same", text: left[i]! }); i++; j++; }
    else if (dp[i + 1]![j]! >= dp[i]![j + 1]!) { out.push({ type: "remove", text: left[i]! }); i++; }
    else { out.push({ type: "add", text: right[j]! }); j++; }
  }
  while (i < n) out.push({ type: "remove", text: left[i++]! });
  while (j < m) out.push({ type: "add", text: right[j++]! });
  return out;
}

function DiffView({ before, after }: { before: string | null | undefined; after: string | null | undefined }) {
  const lines = useMemo(() => diffLines(before, after), [before, after]);
  const shown = lines.slice(0, 500);
  return <div style={{
    fontFamily: "ui-monospace, SFMono-Regular, Menlo, monospace", fontSize: 12, lineHeight: 1.55,
    maxHeight: 300, overflow: "auto", border: `1px solid ${ui.border2}`, borderRadius: 8, padding: "5px 0", background: ui.canvas,
  }}>
    {shown.length === 0 && <div style={{ padding: "4px 8px", color: ui.text2 }}>No text changes.</div>}
    {shown.map((line, index) => (
      <div key={index} style={{
        whiteSpace: "pre-wrap", wordBreak: "break-word", padding: "0 8px",
        color: line.type === "add" ? ui.positive : line.type === "remove" ? ui.negative : ui.text,
        background: line.type === "add" ? "color-mix(in srgb, var(--semantic-color-text-positive, green) 12%, transparent)"
          : line.type === "remove" ? "color-mix(in srgb, var(--semantic-color-text-negative, red) 12%, transparent)" : "transparent",
      }}>
        <span style={{ userSelect: "none", opacity: 0.55, marginRight: 6 }}>{line.type === "add" ? "+" : line.type === "remove" ? "−" : " "}</span>
        {line.text || " "}
      </div>
    ))}
    {lines.length > shown.length && <div style={{ padding: "4px 8px", color: ui.text2 }}>… {lines.length - shown.length} more lines</div>}
  </div>;
}

function Heatmap({ changes, weeks = 26 }: { changes: Change[]; weeks?: number }) {
  const cells = useMemo(() => {
    const counts = new Map<string, number>();
    for (const change of changes) {
      const day = new Date(change.at).toISOString().slice(0, 10);
      counts.set(day, (counts.get(day) ?? 0) + 1);
    }
    const today = new Date();
    today.setHours(0, 0, 0, 0);
    const start = new Date(today);
    start.setDate(start.getDate() - ((weeks * 7) - 1));
    const columns: { day: string; count: number }[][] = [];
    for (let w = 0; w < weeks; w++) {
      const column: { day: string; count: number }[] = [];
      for (let d = 0; d < 7; d++) {
        const date = new Date(start);
        date.setDate(start.getDate() + w * 7 + d);
        const day = date.toISOString().slice(0, 10);
        column.push({ day, count: counts.get(day) ?? 0 });
      }
      columns.push(column);
    }
    return columns;
  }, [changes, weeks]);
  const shade = (count: number) => count === 0
    ? ui.border2
    : `color-mix(in srgb, ${ui.link} ${Math.min(90, 28 + count * 22)}%, transparent)`;
  return <div style={{ overflow: "hidden" }}>
    <div style={{ display: "flex", gap: 2, overflowX: "auto", paddingBottom: 2 }}>
      {cells.map((column, index) => <div key={index} style={{ display: "flex", flexDirection: "column", gap: 2, flex: "0 0 auto" }}>
        {column.map(cell => <div key={cell.day} title={`${cell.day}: ${cell.count} change${cell.count === 1 ? "" : "s"}`}
          style={{ width: 7, height: 7, borderRadius: 2, background: shade(cell.count) }} />)}
      </div>)}
    </div>
  </div>;
}

type GraphKeyEvent = {
  key: string;
  shiftKey?: boolean;
  altKey?: boolean;
  ctrlKey?: boolean;
  metaKey?: boolean;
  target: EventTarget | null;
  preventDefault(): void;
};

type PointerInteraction =
  | { kind: "pan"; pointerId: number; startClientX: number; startClientY: number; origin: ViewTransform; moved: boolean }
  | { kind: "node"; pointerId: number; nodeId: string; startClientX: number; startClientY: number; moved: boolean }
  | { kind: "pinch"; pointerIds: [number, number]; startDistance: number; startMid: Point; startView: ViewTransform };

function prefersReducedMotionNow() {
  return typeof window !== "undefined" && typeof window.matchMedia === "function"
    && window.matchMedia("(prefers-reduced-motion: reduce)").matches;
}

function GraphView({ docs, skills, selectedPath, onSelect }: {
  docs: DocMeta[]; skills: Skill[]; selectedPath: string | null; onSelect: (path: string) => void;
}) {
  const graphSignature = JSON.stringify([
    docs.map(doc => [doc.path, doc.core ? 1 : 0, doc.size ?? 0, doc.description ?? "", doc.links ?? []]),
    skills.map(skill => [skill.id, skill.name, skill.description ?? "", skill.source ?? ""]),
  ]);
  const graph = useMemo(() => computeGraph(docs, skills), [graphSignature]);
  const layout = useMemo(() => layoutGraph(graph), [graph]);
  const [reduceMotion, setReduceMotion] = useState(prefersReducedMotionNow);
  const [nodes, setNodes] = useState<PositionedNode[]>(() => createGraphMotion(layout, { reducedMotion: prefersReducedMotionNow() }).nodes);
  const [view, setView] = useState<ViewTransform>(() => fitView(layout.bounds));
  const [hovered, setHovered] = useState<string | null>(null);
  const [entered, setEntered] = useState(false);
  const [dragging, setDragging] = useState(false);
  const svgRef = useRef<SVGSVGElement | null>(null);
  const motionRef = useRef<GraphMotion | null>(null);
  const initializedRef = useRef(false);
  const nodesRef = useRef(nodes);
  nodesRef.current = nodes;
  const viewRef = useRef(view);
  viewRef.current = view;
  const pointersRef = useRef(new Map<number, Point>());
  const interactionRef = useRef<PointerInteraction | null>(null);
  const groupByKey = useMemo(() => new Map(layout.groups.map(group => [group.key, group])), [layout.groups]);
  const groupByKeyRef = useRef(groupByKey);
  groupByKeyRef.current = groupByKey;
  const boundsSignature = `${Math.round(layout.bounds.minX)}:${Math.round(layout.bounds.minY)}:${Math.round(layout.bounds.maxX)}:${Math.round(layout.bounds.maxY)}`;
  const viewSignatureRef = useRef(boundsSignature);

  useEffect(() => {
    const media = window.matchMedia?.("(prefers-reduced-motion: reduce)");
    if (!media) return;
    const update = () => setReduceMotion(media.matches);
    update();
    media.addEventListener?.("change", update);
    return () => media.removeEventListener?.("change", update);
  }, []);

  useEffect(() => {
    if (viewSignatureRef.current === boundsSignature) return;
    viewSignatureRef.current = boundsSignature;
    setView(fitView(layout.bounds));
  }, [boundsSignature, layout.bounds]);

  useEffect(() => {
    const previous = new Map(nodesRef.current.map(node => [node.id, { x: node.x, y: node.y }]));
    const motion = createGraphMotion(layout, {
      reducedMotion: reduceMotion,
      previous: initializedRef.current ? previous : undefined,
    });
    motionRef.current = motion;
    setNodes(motion.nodes);
    const first = !initializedRef.current;
    initializedRef.current = true;
    let cancelled = false;
    let frame = 0;
    let enterFrame1 = 0;
    let enterFrame2 = 0;
    if (reduceMotion) {
      setEntered(true);
    } else if (first) {
      setEntered(false);
      enterFrame1 = window.requestAnimationFrame(() => {
        enterFrame2 = window.requestAnimationFrame(() => {
          if (!cancelled) setEntered(true);
        });
      });
    }
    const tick = () => {
      if (cancelled) return;
      const current = motionRef.current;
      if (!current || !current.active) return;
      const next = stepGraphMotion(current);
      motionRef.current = next;
      setNodes(next.nodes);
      if (next.active) frame = window.requestAnimationFrame(tick);
    };
    if (motion.active && !reduceMotion) frame = window.requestAnimationFrame(tick);
    return () => {
      cancelled = true;
      window.cancelAnimationFrame(frame);
      window.cancelAnimationFrame(enterFrame1);
      window.cancelAnimationFrame(enterFrame2);
    };
  }, [layout, reduceMotion]);

  useEffect(() => {
    const svg = svgRef.current;
    if (!svg) return;
    const onWheel = (event: globalThis.WheelEvent) => {
      event.preventDefault();
      const rect = svg.getBoundingClientRect();
      const anchor = clientToViewBox(event.clientX, event.clientY, rect);
      const factor = wheelZoomFactor(event.deltaY, event.deltaMode, event.ctrlKey);
      setView(current => zoomAt(current, anchor, factor));
    };
    svg.addEventListener("wheel", onWheel, { passive: false });
    return () => svg.removeEventListener("wheel", onWheel);
  }, [layout]);

  const stopMotion = () => {
    if (motionRef.current?.active) motionRef.current = { ...motionRef.current, active: false };
  };
  const resetView = () => {
    const settled = createGraphMotion(layout, { reducedMotion: true });
    motionRef.current = settled;
    setNodes(settled.nodes);
    setView(fitView(layout.bounds));
    setEntered(true);
  };
  const zoomAround = (factor: number, anchor: Point = VIEW_CENTER) => setView(current => zoomAt(current, anchor, factor));
  const pointerDown = (event: ReactPointerEvent<SVGSVGElement>) => {
    const pointerType = (event as ReactPointerEvent<SVGSVGElement> & { pointerType?: string }).pointerType;
    if (pointerType === "mouse" && event.button !== 0) return;
    event.currentTarget.setPointerCapture?.(event.pointerId);
    pointersRef.current.set(event.pointerId, { x: event.clientX, y: event.clientY });
    if (pointersRef.current.size === 2) {
      const pairs = [...pointersRef.current.entries()];
      const rect = event.currentTarget.getBoundingClientRect();
      const first = clientToViewBox(pairs[0]![1].x, pairs[0]![1].y, rect);
      const second = clientToViewBox(pairs[1]![1].x, pairs[1]![1].y, rect);
      interactionRef.current = {
        kind: "pinch",
        pointerIds: [pairs[0]![0], pairs[1]![0]],
        startDistance: Math.max(1, Math.hypot(second.x - first.x, second.y - first.y)),
        startMid: { x: (first.x + second.x) / 2, y: (first.y + second.y) / 2 },
        startView: viewRef.current,
      };
      setDragging(true);
      setHovered(null);
      return;
    }
    if (pointersRef.current.size > 2) return;
    const element = event.target as Element | null;
    const nodeId = element?.closest?.("[data-graph-node]")?.getAttribute("data-node-id") ?? null;
    if (nodeId && nodesRef.current.some(node => node.id === nodeId)) {
      interactionRef.current = {
        kind: "node",
        pointerId: event.pointerId,
        nodeId,
        startClientX: event.clientX,
        startClientY: event.clientY,
        moved: false,
      };
      stopMotion();
      setDragging(true);
      return;
    }
    interactionRef.current = {
      kind: "pan",
      pointerId: event.pointerId,
      startClientX: event.clientX,
      startClientY: event.clientY,
      origin: viewRef.current,
      moved: false,
    };
    setDragging(true);
  };
  const pointerMove = (event: ReactPointerEvent<SVGSVGElement>) => {
    if (!pointersRef.current.has(event.pointerId)) return;
    pointersRef.current.set(event.pointerId, { x: event.clientX, y: event.clientY });
    const current = interactionRef.current;
    const svg = svgRef.current;
    if (!current || !svg) return;
    const rect = svg.getBoundingClientRect();
    if (current.kind === "pinch") {
      const first = pointersRef.current.get(current.pointerIds[0]);
      const second = pointersRef.current.get(current.pointerIds[1]);
      if (!first || !second) return;
      const a = clientToViewBox(first.x, first.y, rect);
      const b = clientToViewBox(second.x, second.y, rect);
      const distance = Math.max(0.01, Math.hypot(b.x - a.x, b.y - a.y));
      const mid = { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 };
      setView(pinchView(current.startView, current.startMid, mid, distance / current.startDistance));
      event.preventDefault();
      return;
    }
    if (current.kind === "pan") {
      if (current.pointerId !== event.pointerId) return;
      const dx = event.clientX - current.startClientX;
      const dy = event.clientY - current.startClientY;
      if (Math.hypot(dx, dy) > 3) current.moved = true;
      if (!current.moved) return;
      setView(panByClientDelta(current.origin, dx, dy, rect));
      return;
    }
    if (current.pointerId !== event.pointerId) return;
    const dx = event.clientX - current.startClientX;
    const dy = event.clientY - current.startClientY;
    if (Math.hypot(dx, dy) > 3) current.moved = true;
    if (!current.moved) return;
    const point = clientToWorld(event.clientX, event.clientY, rect, viewRef.current);
    const node = nodesRef.current.find(item => item.id === current.nodeId);
    if (!node) return;
    const position = clampNodeToGroup(point.x, point.y, node.r, groupByKeyRef.current.get(node.group));
    setNodes(previous => previous.map(item => item.id === current.nodeId ? { ...item, x: position.x, y: position.y } : item));
    event.preventDefault();
  };
  const finishPointer = (event: ReactPointerEvent<SVGSVGElement>, cancelled: boolean) => {
    pointersRef.current.delete(event.pointerId);
    try {
      if (event.currentTarget.hasPointerCapture?.(event.pointerId)) event.currentTarget.releasePointerCapture(event.pointerId);
    } catch {}
    const current = interactionRef.current;
    if (!current) return;
    if (current.kind === "pinch") {
      if (pointersRef.current.size < 2) {
        interactionRef.current = null;
        setDragging(false);
      }
      return;
    }
    if (current.pointerId !== event.pointerId) return;
    interactionRef.current = null;
    setDragging(false);
    if (!cancelled && current.kind === "node" && !current.moved) {
      const node = nodesRef.current.find(item => item.id === current.nodeId);
      if (node?.path) onSelect(node.path);
    }
  };
  const pointerUp = (event: ReactPointerEvent<SVGSVGElement>) => finishPointer(event, false);
  const pointerCancel = (event: ReactPointerEvent<SVGSVGElement>) => finishPointer(event, true);
  const doubleClick = (event: MouseEvent<SVGSVGElement> & { clientX: number; clientY: number }) => {
    const svg = svgRef.current;
    if (!svg) return;
    const anchor = clientToViewBox(event.clientX, event.clientY, svg.getBoundingClientRect());
    setView(current => current.k >= 1.6 ? fitView(layout.bounds) : zoomAt(current, anchor, DOUBLE_CLICK_ZOOM));
  };
  const keyDown = (event: GraphKeyEvent) => {
    if (event.altKey || event.ctrlKey || event.metaKey) return;
    const target = event.target as HTMLElement | null;
    if (target && (target.tagName === "INPUT" || target.tagName === "TEXTAREA" || target.isContentEditable)) return;
    if (event.key === "+" || event.key === "=") {
      event.preventDefault();
      zoomAround(1.2);
    } else if (event.key === "-" || event.key === "_") {
      event.preventDefault();
      zoomAround(1 / 1.2);
    } else if (event.key === "0") {
      event.preventDefault();
      resetView();
    } else if (event.key.startsWith("Arrow")) {
      event.preventDefault();
      const step = event.shiftKey ? 90 : 30;
      const dx = event.key === "ArrowLeft" ? step : event.key === "ArrowRight" ? -step : 0;
      const dy = event.key === "ArrowUp" ? step : event.key === "ArrowDown" ? -step : 0;
      setView(current => ({ ...current, x: current.x + dx, y: current.y + dy }));
    }
  };

  if (nodes.length === 0) {
    return <div style={{ padding: "48px 16px", textAlign: "center", color: ui.text2, border: `1px dashed ${ui.border}`, borderRadius: 10 }}>No memory files to show.</div>;
  }
  const groupBoxes = displayGroupBoxes(layout.groups, nodes);
  const neighbours = new Set<string>();
  if (selectedPath) neighbours.add(selectedPath);
  if (hovered) {
    neighbours.add(hovered);
    for (const edge of layout.edges) {
      const a = nodes[edge.source]?.id, b = nodes[edge.target]?.id;
      if (a === hovered && b) neighbours.add(b);
      if (b === hovered && a) neighbours.add(a);
    }
  }
  const hoverNode = hovered ? nodes.find(node => node.id === hovered) : undefined;
  const showLabels = view.k >= LABEL_MIN_SCALE;
  return <div style={{ position: "relative", width: "100%", minWidth: 0 }}>
    <div style={{ position: "relative", border: `1px solid ${ui.border2}`, borderRadius: 10, overflow: "hidden", background: ui.canvas }}>
      <svg ref={svgRef} role="img" aria-label="Memory graph (core, external and skills)" width="100%" height="100%" viewBox={`0 0 ${VIEW_BOX.width} ${VIEW_BOX.height}`}
        tabIndex={0}
        style={{ display: "block", minHeight: 360, maxHeight: "70vh", touchAction: "none", cursor: dragging ? "grabbing" : "grab", background: ui.canvas }}
        onPointerDown={pointerDown} onPointerMove={pointerMove} onPointerUp={pointerUp} onPointerCancel={pointerCancel}
        onDoubleClick={doubleClick} onKeyDown={keyDown}>
        <title>Memory graph. Scroll or + / - to zoom, drag to pan, 0 resets.</title>
        <defs>
          <pattern id="rill-memory-dots" width="18" height="18" patternUnits="userSpaceOnUse">
            <circle cx="1.5" cy="1.5" r="1" fill={ui.border2} />
          </pattern>
        </defs>
        <rect x="0" y="0" width={VIEW_BOX.width} height={VIEW_BOX.height} fill="url(#rill-memory-dots)" />
        <g transform={viewTransformString(view)}>
          <g style={entranceStyle(entered, reduceMotion) as CSSProperties}>
            {groupBoxes.map(box => <g key={box.key} pointerEvents="none">
              <rect x={box.x} y={box.y} width={box.width} height={box.height} rx={2} fill="none" stroke={ui.border} strokeWidth={1} />
              <text x={box.x + 6} y={box.y - 10} fontSize={11} fontWeight={700} fill={ui.text2} style={{ textTransform: "uppercase", letterSpacing: "0.05em" }}>{box.label}</text>
            </g>)}
            {layout.edges.map((edge, index) => {
              const a = nodes[edge.source], b = nodes[edge.target];
              if (!a || !b) return null;
              const active = (hovered && (a.id === hovered || b.id === hovered)) || (selectedPath && (a.id === selectedPath || b.id === selectedPath));
              const dim = hovered && !active;
              return <line key={index} x1={a.x} y1={a.y} x2={b.x} y2={b.y}
                stroke={active ? "#2737d0" : ui.text2} strokeWidth={active ? 1.3 : 0.85}
                opacity={dim ? 0.08 : active ? 0.7 : 0.2} pointerEvents="none" />;
            })}
            {nodes.map(node => {
              const selected = selectedPath === node.id;
              const isHover = hovered === node.id;
              const dim = hovered && !isHover && !neighbours.has(node.id);
              const fill = node.kind === "core" ? "#3033c8" : node.kind === "skill" ? "#efc15d" : "#d7dbe0";
              const labelVisible = showLabels || selected || isHover || neighbours.has(node.id);
              return <g key={node.id} data-graph-node={node.kind} data-node-id={node.id} transform={`translate(${node.x},${node.y})`}
                style={{ cursor: node.path ? "pointer" : "default", opacity: dim ? 0.24 : 1, transition: "opacity 260ms cubic-bezier(0.22, 1, 0.36, 1)" }}
                onMouseEnter={() => setHovered(node.id)} onMouseLeave={() => setHovered(null)}>
                {selected && <circle r={node.r + 5} fill="none" stroke="#2737d0" strokeWidth={2} opacity={0.75} />}
                <circle r={node.r} fill={fill} stroke="var(--semantic-color-background-canvas, white)" strokeWidth={1.6} />
                {labelVisible && <text y={node.r + 13} textAnchor="middle" fontSize={11} fill={ui.text} style={{ pointerEvents: "none", fontWeight: selected ? 600 : 400 }}>
                  {node.label.length > 24 ? node.label.slice(0, 22) + "…" : node.label}
                </text>}
              </g>;
            })}
          </g>
        </g>
      </svg>
      <div data-graph-legend="" style={{ position: "absolute", left: 12, bottom: 12, display: "flex", flexDirection: "column", gap: 5, padding: "8px 10px", borderRadius: 8, background: "color-mix(in srgb, var(--semantic-color-background-canvas, Canvas) 88%, transparent)", border: `1px solid ${ui.border2}`, fontSize: 11, color: ui.text, pointerEvents: "none" }}>
        <div style={{ display: "flex", gap: 10, alignItems: "center" }}>
          <span>Nodes:</span>
          <span style={{ display: "inline-flex", alignItems: "center", gap: 4 }}><span style={{ width: 9, height: 9, borderRadius: 5, background: "#3033c8", display: "inline-block" }} />Core</span>
          <span style={{ display: "inline-flex", alignItems: "center", gap: 4 }}><span style={{ width: 9, height: 9, borderRadius: 5, background: "#d7dbe0", display: "inline-block" }} />External</span>
          <span style={{ display: "inline-flex", alignItems: "center", gap: 4 }}><span style={{ width: 9, height: 9, borderRadius: 5, background: "#efc15d", display: "inline-block" }} />Skills</span>
        </div>
        <div style={{ display: "flex", gap: 10, alignItems: "center" }}>
          <span>File length:</span>
          <span style={{ display: "inline-flex", alignItems: "center", gap: 4 }}><span style={{ width: 14, height: 14, borderRadius: 8, background: ui.text2, opacity: 0.6, display: "inline-block" }} />10k</span>
          <span style={{ display: "inline-flex", alignItems: "center", gap: 4 }}><span style={{ width: 10, height: 10, borderRadius: 6, background: ui.text2, opacity: 0.6, display: "inline-block" }} />5k</span>
          <span style={{ display: "inline-flex", alignItems: "center", gap: 4 }}><span style={{ width: 7, height: 7, borderRadius: 5, background: ui.text2, opacity: 0.6, display: "inline-block" }} />0k</span>
        </div>
        <div>Map: References · Groups</div>
      </div>
      {hoverNode && <div style={{ position: "absolute", left: 12, top: 12, maxWidth: 280, padding: "7px 10px", borderRadius: 8, background: "color-mix(in srgb, var(--semantic-color-background-canvas, Canvas) 92%, transparent)", border: `1px solid ${ui.border}`, fontSize: 12, color: ui.text, pointerEvents: "none" }}>
        <div style={{ fontWeight: 600 }}>{hoverNode.label}</div>
        {hoverNode.path && <div style={{ color: ui.text2, fontSize: 11 }}>{hoverNode.path} · {hoverNode.chars.toLocaleString()} chars</div>}
        <div style={{ color: ui.text2, marginTop: 3 }}>{hoverNode.description}</div>
      </div>}
      <div style={{ position: "absolute", right: 12, bottom: 12, display: "flex", flexDirection: "column", gap: 4 }}>
        <button type="button" aria-label="Zoom in" title="Zoom in (+)" onClick={() => zoomAround(1.2)} style={{ ...iconButton, width: 28, height: 28, padding: 0, background: "color-mix(in srgb, var(--semantic-color-background-canvas, Canvas) 90%, transparent)" }}>+</button>
        <button type="button" aria-label="Zoom out" title="Zoom out (−)" onClick={() => zoomAround(1 / 1.2)} style={{ ...iconButton, width: 28, height: 28, padding: 0, background: "color-mix(in srgb, var(--semantic-color-background-canvas, Canvas) 90%, transparent)" }}>−</button>
        <button type="button" aria-label="Reset view" title="Reset view (0)" onClick={resetView} style={{ ...iconButton, width: 28, height: 28, padding: 0, background: "color-mix(in srgb, var(--semantic-color-background-canvas, Canvas) 90%, transparent)" }}>↺</button>
      </div>
    </div>
  </div>;
}

function CommitDetail({ detail, onRestore, restoring, pathFilter }: {
  detail: GitCommit; onRestore?: (side: "before" | "after") => void; restoring?: boolean; pathFilter?: string;
}) {
  const files = pathFilter ? detail.files.filter(file => file.path === pathFilter) : detail.files;
  return <div style={{ display: "grid", gap: 10 }}>
    <div style={{ display: "flex", gap: 8, justifyContent: "space-between", alignItems: "flex-start", flexWrap: "wrap" }}>
      <div style={{ minWidth: 0 }}>
        <div style={{ fontWeight: 600, fontSize: 14, overflowWrap: "anywhere" }}>{detail.subject}</div>
        <div style={{ fontSize: 12, color: ui.text2, marginTop: 2 }}>
          {originOf(detail)} · {fullTime(detail.at)} · {detail.sha.slice(0, 8)}
        </div>
      </div>
      {onRestore && <div style={{ display: "flex", gap: 6, flexWrap: "wrap" }}>
        <button type="button" disabled={restoring} onClick={() => onRestore("before")} style={buttonStyle}>Undo this change</button>
        <button type="button" disabled={restoring} onClick={() => onRestore("after")} style={buttonStyle}>Restore this version</button>
      </div>}
    </div>
    {detail.body.trim() && <pre style={{ margin: 0, whiteSpace: "pre-wrap", fontSize: 12, color: ui.text2, fontFamily: "inherit" }}>{detail.body.trim()}</pre>}
    {files.map(file => <div key={file.path} style={{ display: "grid", gap: 5 }}>
      <div style={{ fontSize: 12, fontWeight: 600, display: "flex", gap: 6, alignItems: "center" }}>
        <span style={{ padding: "1px 5px", borderRadius: 4, background: ui.fill, color: ui.text2, fontSize: 10 }}>{file.status}</span>
        <span style={{ overflowWrap: "anywhere" }}>{file.path}</span>
      </div>
      <DiffView before={file.before} after={file.after} />
    </div>)}
    {files.length === 0 && <div style={{ fontSize: 12, color: ui.text2 }}>No file changes for this view.</div>}
  </div>;
}

function CommitList({ commits, selectedSha, onSelect }: { commits: GitCommit[]; selectedSha: string | null; onSelect: (commit: GitCommit) => void }) {
  if (commits.length === 0) return <div style={{ fontSize: 12, color: ui.text2 }}>No Git history yet. Each memory change creates a commit.</div>;
  return <div style={{ display: "grid", gap: 2, maxHeight: 280, overflow: "auto" }}>
    {commits.map(commit => {
      const active = selectedSha === commit.sha;
      return <button key={commit.sha} type="button" onClick={() => onSelect(commit)} style={{
        ...buttonStyle, justifyContent: "space-between", textAlign: "left", width: "100%", padding: "7px 9px",
        background: active ? ui.ghostActive : ui.ghost, borderColor: active ? ui.border : "transparent",
      }}>
        <span style={{ minWidth: 0, display: "grid", gap: 2 }}>
          <span style={{ fontSize: 12, fontWeight: 500, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>{commit.subject}</span>
          <span style={{ fontSize: 11, color: ui.text2 }}>{originOf(commit)} · {shortTime(commit.at)}</span>
        </span>
        <span style={{ fontSize: 10, color: ui.text2, fontFamily: "ui-monospace, monospace" }}>{commit.sha.slice(0, 7)}</span>
      </button>;
    })}
  </div>;
}

function Modal({ title, children, onClose }: { title: string; children: ReactNode; onClose: () => void }) {
  return <div role="dialog" aria-modal="true" aria-label={title} style={{
    position: "fixed", inset: 0, zIndex: 50, display: "grid", placeItems: "center", padding: 16,
    background: "color-mix(in srgb, var(--semantic-color-background-canvas, Canvas) 40%, rgba(0,0,0,0.5))",
  }} onMouseDown={(event: MouseEvent<HTMLDivElement>) => { if (event.target === event.currentTarget) onClose(); }}>
    <div style={{ width: "min(460px, 100%)", boxSizing: "border-box", padding: 16, borderRadius: 12, border: `1px solid ${ui.border}`, background: ui.canvas, color: ui.text, display: "grid", gap: 12, boxShadow: "0 16px 48px rgba(0,0,0,0.3)" }}>
      <div style={{ fontWeight: 650, fontSize: 15 }}>{title}</div>
      {children}
    </div>
  </div>;
}

function MemoryPage() {
  const hold = useHeld(memory, {}, []);
  const action = useAction();
  const narrow = useNarrowViewport();
  const [mode, setMode] = useState<"files" | "graph">("files");
  const [pane, setPane] = useState<"memory" | "history">("memory");
  const [fileTab, setFileTab] = useState<"core" | "external">("core");
  const [docs, setDocs] = useState<DocMeta[]>([]);
  const [changes, setChanges] = useState<Change[]>([]);
  const [skills, setSkills] = useState<Skill[]>([]);
  const [gitStatus, setGitStatus] = useState<GitStatus | null>(null);
  const [commits, setCommits] = useState<GitCommit[]>([]);
  const [status, setStatus] = useState<Status | null>(null);
  const [paused, setPaused] = useState(false);
  const [search, setSearch] = useState("");
  const [searchPaths, setSearchPaths] = useState<Set<string> | null>(null);
  const [expandedDirs, setExpandedDirs] = useState<Record<string, boolean>>({});
  const [selectedPath, setSelectedPath] = useState<string | null>(null);
  const [detail, setDetail] = useState<{ doc: DocFull; changes: Change[] } | null>(null);
  const [fileCommits, setFileCommits] = useState<GitCommit[]>([]);
  const [selectedCommit, setSelectedCommit] = useState<string | null>(null);
  const [commitDetail, setCommitDetail] = useState<GitCommit | null>(null);
  const [editing, setEditing] = useState(false);
  const [draftTitle, setDraftTitle] = useState("");
  const [draftDescription, setDraftDescription] = useState("");
  const [draftContent, setDraftContent] = useState("");
  const [recompile, setRecompile] = useState(true);
  const [cancelDialog, setCancelDialog] = useState(false);
  const [renameOpen, setRenameOpen] = useState(false);
  const [renameDraft, setRenameDraft] = useState("");
  const [deleteOpen, setDeleteOpen] = useState(false);
  const [notice, setNotice] = useState("");
  const [manageOpen, setManageOpen] = useState(false);
  const [backupText, setBackupText] = useState("");
  const [remoteDraft, setRemoteDraft] = useState("");
  const [loaded, setLoaded] = useState(false);

  const call = async (ctx: any, actionName: string, fields: Partial<Args> = {}) => {
    if (hold.kind !== "ready") throw Error("Memory is not ready yet.");
    return JSON.parse(await hold.held.plain.manage({ ...EMPTY_ARGS, action: actionName, ...fields }, ctx));
  };
  const refresh = async (ctx: any) => {
    const data = await call(ctx, "files");
    setDocs(data.docs ?? []);
    setChanges(data.changes ?? []);
    setSkills(data.skills ?? []);
    setGitStatus(data.git ?? null);
    setPaused(!!data.paused);
    if (!selectedPath) setCommits(data.commits ?? []);
    const state = await call(ctx, "status");
    setStatus(state);
    if (state?.git) setGitStatus(state.git);
  };
  const loadCommit = async (ctx: any, sha: string, path?: string) => {
    setSelectedCommit(sha);
    const data = await call(ctx, "git-commit", { sha });
    if (!data.commit) throw Error("That commit could not be loaded.");
    setCommitDetail(data.commit);
    if (path === undefined) setCommits(previous => previous.map(commit => commit.sha === sha ? { ...commit, files: data.commit.files ?? commit.files } : commit));
  };
  const openDoc = async (ctx: any, path: string, nextPane?: "memory" | "history") => {
    setSelectedPath(path);
    setEditing(false);
    setRenameOpen(false);
    setDeleteOpen(false);
    setCancelDialog(false);
    setSelectedCommit(null);
    setCommitDetail(null);
    if (nextPane) setPane(nextPane);
    const data = await call(ctx, "file", { path });
    setDetail({ doc: data.doc, changes: data.changes ?? [] });
    if (nextPane === "history" || pane === "history") {
      const history = await call(ctx, "git-history", { path: data.doc.path, limit: "80" });
      setFileCommits(history.commits ?? []);
    }
  };
  const loadInitial = () => {
    if (hold.kind !== "ready" || loaded) return;
    action.run(async ctx => { await refresh(ctx); setLoaded(true); });
  };
  useEffect(() => { loadInitial(); }, [hold.kind]);
  useEffect(() => {
    if (hold.kind !== "ready" || !loaded) return;
    const q = search.trim();
    if (!q) { setSearchPaths(null); return; }
    let cancelled = false;
    const timer = setTimeout(() => {
      action.run(async ctx => {
        const hits = await call(ctx, "search", { query: q });
        if (!cancelled) setSearchPaths(new Set((hits as { path: string }[]).map(hit => hit.path)));
      });
    }, 150);
    return () => { cancelled = true; clearTimeout(timer); };
  }, [hold.kind, loaded, search, docs.length]);
  useEffect(() => {
    if (!search.trim() || fileTab !== "core") return;
    const q = search.trim().toLowerCase();
    const matches = searchPaths ?? new Set(docs.filter(doc => [doc.title, doc.description, doc.path].join(" ").toLowerCase().includes(q)).map(doc => doc.path));
    const coreHit = docs.some(doc => doc.core && matches.has(doc.path));
    const externalHit = docs.some(doc => !doc.core && matches.has(doc.path));
    if (!coreHit && externalHit) setFileTab("external");
  }, [search, searchPaths, docs, fileTab]);
  useEffect(() => {
    if (hold.kind !== "ready" || !loaded) return;
    const timer = setInterval(() => {
      if (editing || renameOpen || deleteOpen) return;
      action.run(async ctx => {
        const state = await call(ctx, "status");
        setStatus(state);
        const data = await call(ctx, "files");
        setDocs(data.docs ?? []);
        setChanges(data.changes ?? []);
        setSkills(data.skills ?? []);
        setGitStatus(data.git ?? null);
        setPaused(!!data.paused);
        if (!selectedPath) setCommits(data.commits ?? []);
      });
    }, 7000);
    return () => clearInterval(timer);
  }, [hold.kind, loaded, editing, renameOpen, deleteOpen, selectedPath]);

  const coreDocs = useMemo(() => docs.filter(doc => doc.core).sort((a, b) => (a.path === "human.md" ? 0 : a.path === "persona.md" ? 1 : 2) - (b.path === "human.md" ? 0 : b.path === "persona.md" ? 1 : 2)), [docs]);
  const externalDirs = useMemo(() => {
    const map = new Map<string, DocMeta[]>();
    for (const doc of docs) {
      if (doc.core) continue;
      const directory = dirName(doc.path) || "General";
      const list = map.get(directory) ?? [];
      list.push(doc);
      map.set(directory, list);
    }
    return [...map.entries()].sort((a, b) => a[0].localeCompare(b[0])).map(([directory, list]) => [directory, list.sort((a, b) => a.path.localeCompare(b.path))] as const);
  }, [docs]);
  const filtered = useMemo(() => {
    if (!search.trim()) return null;
    if (searchPaths) return searchPaths;
    const q = search.trim().toLowerCase();
    return new Set(docs.filter(doc => [doc.title, doc.description, doc.path, doc.legacy?.id ?? ""].join(" ").toLowerCase().includes(q)).map(doc => doc.path));
  }, [docs, search, searchPaths]);
  const dirty = editing && detail !== null && (draftContent !== detail.doc.content || draftTitle !== detail.doc.title || draftDescription !== detail.doc.description);
  const endpoint = status?.git ?? gitStatus;
  const latestRun = status?.runs?.[0];

  const saveEdit = () => {
    if (!detail || action.pending) return;
    action.run(async ctx => {
      const saved = await call(ctx, "save", {
        path: detail.doc.path, title: draftTitle, description: draftDescription, content: draftContent,
        expectedVersion: String(detail.doc.version), links: "",
      });
      await refresh(ctx);
      if (recompile) await openDoc(ctx, saved.path);
      else {
        setDetail(previous => previous ? { ...previous, doc: saved } : previous);
        setEditing(false);
      }
      setNotice(`Saved ${saved.path}.`);
    });
  };
  const cancelEdit = () => {
    if (dirty) { setCancelDialog(true); return; }
    setEditing(false);
    setCancelDialog(false);
  };
  const saveRef = useRef(saveEdit);
  saveRef.current = saveEdit;
  const cancelRef = useRef(cancelEdit);
  cancelRef.current = cancelEdit;
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === "s") {
        if (!editing) return;
        event.preventDefault();
        if (dirty) saveRef.current();
      } else if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === "e") {
        if (!detail || editing || renameOpen || deleteOpen) return;
        event.preventDefault();
        beginEditRef.current();
      } else if (event.key === "Escape" && editing) {
        event.preventDefault();
        cancelRef.current();
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [editing, dirty, detail, renameOpen, deleteOpen]);
  const beginEditRef = useRef(() => {});
  const beginEdit = () => {
    if (!detail) return;
    setDraftTitle(detail.doc.title);
    setDraftDescription(detail.doc.description);
    setDraftContent(detail.doc.content);
    setRecompile(true);
    setPane("memory");
    setEditing(true);
    setNotice("");
  };
  beginEditRef.current = beginEdit;

  const doRename = () => action.run(async ctx => {
    if (!detail) return;
    const next = renameDraft.trim();
    if (!next) throw Error("Enter a new file path.");
    const result = await call(ctx, "rename", { path: detail.doc.path, newPath: next, expectedVersion: String(detail.doc.version) });
    setRenameOpen(false);
    await refresh(ctx);
    await openDoc(ctx, result.path);
    setNotice(`Renamed ${result.previousPath} to ${result.path}.`);
  });
  const doDelete = () => action.run(async ctx => {
    if (!detail) return;
    const path = detail.doc.path;
    await call(ctx, "delete", { path, expectedVersion: String(detail.doc.version) });
    setDeleteOpen(false);
    setSelectedPath(null);
    setDetail(null);
    setFileCommits([]);
    setCommitDetail(null);
    setSelectedCommit(null);
    await refresh(ctx);
    setNotice(`Deleted ${path}. It will not be recreated by summaries or restore.`);
  });
  const doRestore = (sha: string, path: string, side: "before" | "after") => action.run(async ctx => {
    const result = await call(ctx, "restore-git-commit", { sha, commitPath: path, side });
    await refresh(ctx);
    if (selectedPath) await openDoc(ctx, selectedPath);
    const skipped = result.skipped ?? [];
    setNotice(skipped.length ? `Restored ${result.restored?.length ?? 0} file(s); skipped ${skipped.length}: ${skipped[0]?.reason ?? ""}` : "Memory restored from Git history.");
  });
  const exportBackup = () => action.run(async ctx => {
    const backup = await call(ctx, "export");
    const text = JSON.stringify(backup, null, 2);
    setBackupText(text);
    try {
      const url = URL.createObjectURL(new Blob([text], { type: "application/json" }));
      const link = document.createElement("a");
      link.href = url; link.download = "rill-memory-backup.json";
      document.body.appendChild(link); link.click(); link.remove();
      setTimeout(() => URL.revokeObjectURL(url), 1000);
    } catch {}
    setNotice("Memory backup exported.");
  });
  const restoreBackup = () => action.run(async ctx => {
    if (!backupText.trim()) throw Error("Choose a backup file first.");
    const result = await call(ctx, "restore-backup", { text: backupText });
    await refresh(ctx);
    if (selectedPath) await openDoc(ctx, selectedPath);
    setNotice(`Restored ${result.restored?.length ?? 0} file(s); skipped ${result.skipped?.length ?? 0}.`);
  });
  const togglePause = () => action.run(async ctx => {
    const next = !paused;
    await call(ctx, "set-paused", { paused: next ? "1" : "0" });
    setPaused(next);
    await refresh(ctx);
  });
  const deleteAll = () => action.run(async ctx => {
    const result = await call(ctx, "delete-all");
    setSelectedPath(null); setDetail(null); setCommitDetail(null);
    await refresh(ctx);
    setNotice(`Deleted ${result.deleted ?? 0} external memory file(s); root files stayed in place.`);
  });
  const configureRemote = () => action.run(async ctx => {
    const url = remoteDraft.trim();
    if (!url) throw Error("Enter a Git remote URL.");
    const state = await call(ctx, "configure-remote", { remote: url });
    setGitStatus(state);
    setNotice("Memory Git remote saved. Push runs in the background.");
  });
  const switchPane = (next: "memory" | "history") => {
    setPane(next);
    setSelectedCommit(null);
    setCommitDetail(null);
    if (next === "history" && selectedPath) {
      action.run(async ctx => {
        const history = await call(ctx, "git-history", { path: selectedPath, limit: "80" });
        setFileCommits(history.commits ?? []);
      });
    }
  };

  if (hold.kind === "failed") return <div style={{ padding: 24 }}><ErrorLine text={hold.error} /></div>;
  if (hold.kind !== "ready") return <div style={{ padding: 24, color: ui.text2 }}>Loading memory…</div>;

  const displayDocs = filtered ? docs.filter(doc => filtered.has(doc.path)) : docs;
  const displayCore = coreDocs.filter(doc => !filtered || filtered.has(doc.path));
  const displayDirs = externalDirs.map(([directory, list]) => [directory, list.filter(doc => !filtered || filtered.has(doc.path))] as const).filter(([, list]) => list.length > 0);
  const selectedExternal = selectedPath && !isRoot(selectedPath);
  const commitItems = selectedPath ? fileCommits : commits;

  const treePane = <div style={{ display: "grid", gridTemplateRows: "auto auto minmax(0, 1fr)", gap: 10, minWidth: 0, height: "100%", minHeight: 0 }}>
    <div style={{ display: "flex", gap: 4, borderBottom: `1px solid ${ui.border2}` }}>
      {(["core", "external"] as const).map(tab => <button key={tab} type="button" onClick={() => setFileTab(tab)} style={{
        ...buttonStyle, border: "none", borderBottom: fileTab === tab ? `2px solid ${ui.link}` : "2px solid transparent", borderRadius: 0,
        background: "transparent", padding: "8px 10px", color: fileTab === tab ? ui.text : ui.text2, fontWeight: fileTab === tab ? 600 : 400,
      }}>{tab === "core" ? `Core (${coreDocs.length})` : `External (${docs.length - coreDocs.length})`}</button>)}
    </div>
    <input aria-label="Search memory files" placeholder="Search memory files" value={search} onChange={(event: ChangeEvent<HTMLInputElement>) => setSearch(event.target.value)} style={inputStyle} />
    <div style={{ overflow: "auto", minHeight: 0, paddingRight: 2 }}>
      {fileTab === "core" ? <div style={{ display: "grid", gap: 6 }}>
        {displayCore.length === 0 && <div style={{ fontSize: 12, color: ui.text2 }}>No core file matches this search.</div>}
        {displayCore.map(doc => {
          const active = selectedPath === doc.path;
          return <button key={doc.path} type="button" data-file-row={doc.path} onClick={() => action.run(async ctx => { await openDoc(ctx, doc.path); setMode("files"); })}
            style={{ ...buttonStyle, display: "grid", gap: 4, textAlign: "left", width: "100%", padding: "9px 10px", background: active ? ui.ghostActive : ui.fill, borderColor: active ? ui.link : ui.border2 }}>
            <span style={{ display: "flex", alignItems: "center", gap: 7 }}>
              <span style={{ fontSize: 10, fontWeight: 700, padding: "2px 5px", borderRadius: 4, background: ui.ghostActive, color: ui.text, fontFamily: "ui-monospace, monospace" }}>{fileName(doc.path)}</span>
              <span style={{ fontSize: 13, fontWeight: 600 }}>{doc.path}</span>
            </span>
            <span style={{ fontSize: 11, color: ui.text2, lineHeight: 1.4 }}>{doc.description}</span>
          </button>;
        })}
      </div> : <div style={{ display: "grid", gap: 6 }}>
        {displayDirs.length === 0 && <div style={{ fontSize: 12, color: ui.text2 }}>No external memory matches this search.</div>}
        {displayDirs.map(([directory, list]) => {
          const open = expandedDirs[directory] ?? true;
          return <div key={directory} style={{ border: `1px solid ${ui.border2}`, borderRadius: 8, overflow: "hidden" }}>
            <button type="button" aria-expanded={open} onClick={() => setExpandedDirs(previous => ({ ...previous, [directory]: !open }))}
              style={{ ...buttonStyle, width: "100%", justifyContent: "space-between", border: "none", borderRadius: 0, padding: "8px 10px", background: ui.fill }}>
              <span style={{ fontWeight: 600, fontSize: 13 }}>{directory}</span>
              <span style={{ fontSize: 11, color: ui.text2 }}>{list.length} {open ? "▾" : "▸"}</span>
            </button>
            {open && <div style={{ display: "grid", gap: 1, padding: 3 }}>
              {list.map(doc => {
                const active = selectedPath === doc.path;
                return <button key={doc.path} type="button" data-file-row={doc.path} onClick={() => action.run(async ctx => { await openDoc(ctx, doc.path); setMode("files"); })}
                  title={doc.description || doc.path}
                  style={{ ...buttonStyle, width: "100%", justifyContent: "space-between", textAlign: "left", border: "none", borderRadius: 6, padding: "6px 8px", minHeight: 32, background: active ? ui.ghostActive : "transparent" }}>
                  <span style={{ display: "grid", gap: 1, minWidth: 0 }}>
                    <span style={{ fontSize: 13, fontWeight: 500, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>{isIndex(doc.path) ? "MEMORY.md" : fileName(doc.path)}</span>
                    <span style={{ fontSize: 10, color: ui.text2, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>{doc.path}</span>
                  </span>
                  <span style={{ fontSize: 10, color: ui.text2, flex: "0 0 auto" }}>{(doc.size ?? 0).toLocaleString()}</span>
                </button>;
              })}
            </div>}
          </div>;
        })}
      </div>}
    </div>
  </div>;

  const recentPane = <div style={{ display: "grid", gap: 12, alignContent: "start" }}>
    <div>
      <div style={{ fontWeight: 650, fontSize: 15 }}>Recent memory changes</div>
      <div style={{ fontSize: 12, color: ui.text2, marginTop: 3 }}>Each change is a Git commit in the memory repository.</div>
    </div>
    <Heatmap changes={changes} />
    <div style={{ display: "grid", gridTemplateColumns: narrow ? "1fr" : selectedCommit && commitDetail ? "minmax(160px, 230px) minmax(0, 1fr)" : "1fr", gap: 12, alignItems: "start" }}>
      <CommitList commits={commits} selectedSha={selectedCommit} onSelect={commit => action.run(async ctx => {
        if (selectedCommit === commit.sha) { setSelectedCommit(null); setCommitDetail(null); return; }
        await loadCommit(ctx, commit.sha);
      })} />
      {selectedCommit && commitDetail && <div style={{ border: `1px solid ${ui.border2}`, borderRadius: 10, padding: 12, background: ui.fill }}>
        <CommitDetail detail={commitDetail} />
      </div>}
    </div>
  </div>;

  const detailPane = detail && <div style={{ display: "grid", gap: 12, alignContent: "start", minWidth: 0 }}>
    <div style={{ display: "flex", gap: 8, alignItems: "flex-start", flexWrap: "wrap" }}>
      {narrow && <button type="button" aria-label="Back to files" onClick={() => { setSelectedPath(null); setDetail(null); setEditing(false); setCancelDialog(false); }} style={iconButton}>←</button>}
      <div style={{ flex: "1 1 220px", minWidth: 0 }}>
        <div style={{ fontWeight: 650, fontSize: 16, overflowWrap: "anywhere" }}>{isRoot(detail.doc.path) ? (detail.doc.path === "MEMORY.md" ? "MEMORY" : fileName(detail.doc.path)) : fileName(detail.doc.path)}</div>
        <div style={{ fontSize: 12, color: ui.text2, marginTop: 2, display: "flex", gap: 8, flexWrap: "wrap" }}>
          <span>{detail.doc.path}</span>
          <span>{detail.doc.content.length.toLocaleString()} chars</span>
          <span>v{detail.doc.version}</span>
        </div>
        {detail.doc.description && <div style={{ fontSize: 12, color: ui.text2, marginTop: 4 }}>{detail.doc.description}</div>}
      </div>
      <div style={{ display: "flex", gap: 6, flexWrap: "wrap" }}>
        <button type="button" onClick={() => switchPane("memory")} disabled={editing} style={{ ...buttonStyle, background: pane === "memory" ? ui.ghostActive : ui.ghost }}>Memory</button>
        <button type="button" onClick={() => switchPane("history")} disabled={editing} style={{ ...buttonStyle, background: pane === "history" ? ui.ghostActive : ui.ghost }}>History</button>
        <button type="button" onClick={() => { setRenameDraft(detail.doc.path); setRenameOpen(true); }} disabled={!selectedExternal || isIndex(detail.doc.path) || editing || action.pending}
          title={isRoot(detail.doc.path) || isIndex(detail.doc.path) ? "Root files and directory indexes cannot be renamed." : "Rename this memory file"} style={buttonStyle}>Rename</button>
        <button type="button" onClick={() => setDeleteOpen(true)} disabled={isRoot(detail.doc.path) || editing || action.pending}
          title={isRoot(detail.doc.path) ? "The three root memory files must stay; edit them instead." : "Delete this memory file"}
          style={{ ...buttonStyle, color: ui.negative }}>Delete</button>
      </div>
    </div>
    {pane === "memory" && (editing ? <div style={{ display: "grid", gap: 9 }}>
      {!isIndex(detail.doc.path) && !isRoot(detail.doc.path) && <div style={{ display: "grid", gap: 8 }}>
        <label style={{ display: "grid", gap: 4, fontSize: 12, color: ui.text2 }}>Name
          <input aria-label="Memory name" value={draftTitle} onChange={(event: ChangeEvent<HTMLInputElement>) => setDraftTitle(event.target.value)} style={inputStyle} />
        </label>
        <label style={{ display: "grid", gap: 4, fontSize: 12, color: ui.text2 }}>Description
          <input aria-label="Memory description" value={draftDescription} onChange={(event: ChangeEvent<HTMLInputElement>) => setDraftDescription(event.target.value)} style={inputStyle} />
        </label>
      </div>}
      <textarea aria-label="Memory content" value={draftContent} onChange={(event: ChangeEvent<HTMLTextAreaElement>) => setDraftContent(event.target.value)} spellCheck={false}
        style={{ ...inputStyle, minHeight: narrow ? 260 : 340, resize: "vertical", fontFamily: "ui-monospace, SFMono-Regular, Menlo, monospace", fontSize: 13, lineHeight: 1.55 }} />
      <div style={{ display: "flex", gap: 8, alignItems: "center", flexWrap: "wrap", justifyContent: "space-between", borderTop: `1px solid ${ui.border2}`, paddingTop: 9 }}>
        <div style={{ display: "flex", gap: 10, alignItems: "center", flexWrap: "wrap" }}>
          <span style={{ fontSize: 11, color: ui.text2 }}>Ctrl+S to save · Esc to cancel</span>
          <label style={{ display: "inline-flex", gap: 5, alignItems: "center", fontSize: 12, color: ui.text2 }}>
            <input type="checkbox" checked={recompile} onChange={(event: ChangeEvent<HTMLInputElement>) => setRecompile(event.target.checked)} /> Recompile
          </label>
        </div>
        <div style={{ display: "flex", gap: 6 }}>
          <button type="button" onClick={cancelEdit} style={buttonStyle}>Cancel</button>
          <button type="button" onClick={() => { setDraftTitle(detail.doc.title); setDraftDescription(detail.doc.description); setDraftContent(detail.doc.content); }} disabled={!dirty} style={buttonStyle}>Reset</button>
          <button type="button" onClick={saveEdit} disabled={!dirty || action.pending} style={{ ...buttonStyle, background: dirty ? ui.link : ui.ghost, color: dirty ? "var(--semantic-color-text-on-accent, white)" : ui.text, borderColor: dirty ? ui.link : ui.border }}>
            {action.pending ? "Saving…" : "Save"}
          </button>
        </div>
      </div>
    </div> : <div style={{ fontSize: 14, lineHeight: 1.65, overflowWrap: "anywhere", minWidth: 0 }}>
      <Markdown text={detail.doc.content} />
    </div>)}
    {pane === "history" && <div style={{ display: "grid", gap: 10 }}>
      <div style={{ fontSize: 12, color: ui.text2 }}>History uses the memory Git repository. Undo restores the version before the selected commit; Restore uses the selected version. Forgotten topics stay blocked.</div>
      <div style={{ display: "grid", gridTemplateColumns: narrow ? "1fr" : "minmax(170px, 230px) minmax(0, 1fr)", gap: 12, alignItems: "start" }}>
        <CommitList commits={fileCommits} selectedSha={selectedCommit} onSelect={commit => action.run(async ctx => {
          if (selectedCommit === commit.sha) { setSelectedCommit(null); setCommitDetail(null); return; }
          await loadCommit(ctx, commit.sha, detail.doc.path);
          setFileCommits(previous => previous.map(item => item.sha === commit.sha ? { ...item, files: commitDetail?.files ?? item.files } : item));
        })} />
        {selectedCommit && commitDetail ? <div style={{ border: `1px solid ${ui.border2}`, borderRadius: 10, padding: 12, background: ui.fill }}>
          <CommitDetail detail={commitDetail} pathFilter={detail.doc.path} restoring={action.pending}
            onRestore={side => doRestore(selectedCommit, detail.doc.path, side)} />
        </div> : <div style={{ fontSize: 12, color: ui.text2 }}>Choose a commit to see its diff and restore controls.</div>}
      </div>
    </div>}
    {pane === "memory" && !editing && <button type="button" aria-label="Edit memory (Ctrl+E)" onClick={beginEdit}
      style={{ ...buttonStyle, position: "static", marginTop: 6, justifySelf: "end", padding: "8px 14px", borderRadius: 999, borderColor: ui.border, background: ui.fill, fontWeight: 600 }}>
      ✎ Edit (Ctrl+E)
    </button>}
  </div>;

  const managePanel = <div style={{ border: `1px solid ${ui.border}`, borderRadius: 10, padding: 12, background: ui.fill, display: "grid", gap: 10, fontSize: 12 }}>
    <div style={{ display: "flex", gap: 8, flexWrap: "wrap", alignItems: "center", justifyContent: "space-between" }}>
      <div><strong>Memory limits</strong><div style={{ color: ui.text2, marginTop: 2 }}>Root files human.md, persona.md and MEMORY.md are always loaded together (65,536 characters budget). External memory opens on demand.</div></div>
      <div style={{ display: "flex", gap: 6, flexWrap: "wrap" }}>
        <button type="button" onClick={togglePause} disabled={action.pending} style={buttonStyle}>{paused ? "Resume automatic learning" : "Pause automatic learning"}</button>
        <button type="button" onClick={() => action.run(async ctx => { await refresh(ctx); })} disabled={action.pending} style={buttonStyle}>Refresh</button>
      </div>
    </div>
    <div style={{ display: "grid", gap: 3, color: ui.text2 }}>
      <div>Files: {docs.length} · Core: {coreDocs.length} · External: {docs.length - coreDocs.length}</div>
      <div>Storage: {status?.verification.ok ? "ok" : status?.verification.problem ?? "checking"} · {status?.syncing ? "Summarizing chats…" : status?.pendingCount ? `${status.pendingCount} chat(s) waiting` : "Memory up to date"}</div>
      <div>Git: {endpoint?.head ? endpoint.head.slice(0, 8) : "no commits"} · Remote: {endpoint?.remote ?? "not configured"} · Push: {endpoint?.push?.state ?? "idle"}{endpoint?.push?.lastError ? ` (${endpoint.push.lastError})` : ""}{endpoint?.pending ? ` · ${endpoint.pending} pending commit(s)` : ""}</div>
      {latestRun && <div>Last summary: {latestRun.status} · {latestRun.model ?? "model"} · {latestRun.changes} change(s) · {latestRun.input + latestRun.output} tokens</div>}
    </div>
    <div style={{ display: "flex", gap: 6, flexWrap: "wrap", alignItems: "center" }}>
      <button type="button" onClick={exportBackup} disabled={action.pending} style={buttonStyle}>Export backup</button>
      <label style={{ ...buttonStyle, cursor: "pointer" }}>Choose backup
        <input type="file" accept=".json,application/json" style={{ display: "none" }} onChange={async (event: ChangeEvent<HTMLInputElement>) => {
          const file = event.target.files?.[0];
          if (file) setBackupText(await file.text());
          event.target.value = "";
        }} />
      </label>
      <button type="button" onClick={restoreBackup} disabled={!backupText.trim() || action.pending} style={buttonStyle}>Restore backup</button>
      <button type="button" onClick={() => action.run(async ctx => {
        if (!window.confirm("Delete all external memory files? Root files stay and forgotten topics stay blocked.")) return;
        await deleteAll();
      })} disabled={action.pending} style={{ ...buttonStyle, color: ui.negative }}>Delete all external memory</button>
    </div>
    <div style={{ display: "flex", gap: 6, flexWrap: "wrap", alignItems: "center" }}>
      <input aria-label="Memory Git remote" placeholder="https://github.com/owner/repo.git" value={remoteDraft} onChange={(event: ChangeEvent<HTMLInputElement>) => setRemoteDraft(event.target.value)} style={{ ...inputStyle, flex: "1 1 240px", width: "auto" }} />
      <button type="button" onClick={configureRemote} disabled={action.pending || !remoteDraft.trim()} style={buttonStyle}>Save Git remote</button>
    </div>
  </div>;

  return <div style={{ padding: narrow ? 10 : "16px 22px", display: "grid", gap: 12, minWidth: 0, width: "100%", maxWidth: 1380, margin: "0 auto", boxSizing: "border-box", color: ui.text, background: ui.canvas, minHeight: "100%" }}>
    <div style={{ display: "flex", gap: 10, alignItems: "center", flexWrap: "wrap", justifyContent: "space-between" }}>
      <div style={{ display: "flex", gap: 4, alignItems: "center", flexWrap: "wrap" }}>
        <button type="button" style={{ ...buttonStyle, border: "none", borderBottom: `2px solid ${ui.link}`, borderRadius: 0, background: "transparent", padding: "7px 8px", fontWeight: 650, fontSize: 15 }}>Rill's memory</button>
        <button type="button" onClick={() => setManageOpen(value => !value)} aria-expanded={manageOpen} style={{ ...buttonStyle, border: "none", background: "transparent", color: ui.text2 }}>Memory limits</button>
      </div>
      <div style={{ display: "flex", gap: 6, alignItems: "center", flexWrap: "wrap" }}>
        {paused && <span style={{ fontSize: 11, padding: "2px 7px", borderRadius: 10, background: ui.fill, color: ui.warning }}>Paused</span>}
        {status?.verification.ok === false && <span style={{ fontSize: 11, padding: "2px 7px", borderRadius: 10, background: ui.fill, color: ui.negative }}>Storage needs attention</span>}
        <div role="tablist" aria-label="Memory view" style={{ display: "inline-flex", padding: 2, borderRadius: 8, background: ui.fill, gap: 2 }}>
          {(["files", "graph"] as const).map(item => <button key={item} type="button" role="tab" aria-selected={mode === item} onClick={() => setMode(item)} style={{
            ...buttonStyle, border: "none", padding: "4px 12px", background: mode === item ? ui.canvas : "transparent",
            color: mode === item ? ui.text : ui.text2, fontWeight: mode === item ? 600 : 400,
          }}>{item === "files" ? "Files" : "Graph"}</button>)}
        </div>
        <button type="button" aria-label="Refresh memory" onClick={() => action.run(async ctx => { await refresh(ctx); if (selectedPath) await openDoc(ctx, selectedPath); })} disabled={action.pending} style={iconButton}>↻</button>
      </div>
    </div>
    {manageOpen && managePanel}
    {notice && <div style={{ fontSize: 12, padding: "6px 10px", borderRadius: 8, background: ui.fill, color: ui.text }}>{notice}</div>}
    {action.error && <ErrorLine text={action.error} />}
    {status?.verification.ok === false && <div style={{ fontSize: 12, color: ui.negative }}>{status.verification.problem}</div>}
    {mode === "graph" ? <div style={{ display: "grid", gap: 8 }}>
      <div style={{ fontSize: 12, color: ui.text2 }}>Node size follows file length; links are real Markdown references. Skills come from authorized discovery roots.</div>
      <GraphView docs={docs} skills={skills} selectedPath={selectedPath} onSelect={path => action.run(async ctx => { await openDoc(ctx, path); setMode("files"); })} />
    </div> : <div style={{ display: "grid", gridTemplateColumns: narrow ? "1fr" : "minmax(240px, 300px) minmax(0, 1fr)", gap: 0, border: `1px solid ${ui.border2}`, borderRadius: 10, overflow: "hidden", minHeight: 540 }}>
      {!(narrow && detail) && <div style={{ borderRight: narrow ? "none" : `1px solid ${ui.border2}`, borderBottom: narrow ? `1px solid ${ui.border2}` : "none", padding: 12, minWidth: 0, maxHeight: narrow ? 360 : "none", overflow: "hidden", display: "grid", minHeight: 0 }}>
        {treePane}
      </div>}
      <div style={{ padding: narrow ? 12 : 18, minWidth: 0, minHeight: 0, overflow: "auto", maxHeight: "78vh" }}>
        {detail ? detailPane : recentPane}
      </div>
    </div>}
    {cancelDialog && <Modal title="Save your changes?" onClose={() => setCancelDialog(false)}>
      <div style={{ fontSize: 13, color: ui.text2 }}>You changed this memory file. Save before closing the editor?</div>
      <div style={{ display: "flex", gap: 8, justifyContent: "flex-end", flexWrap: "wrap" }}>
        <button type="button" onClick={() => setCancelDialog(false)} style={buttonStyle}>Cancel</button>
        <button type="button" onClick={() => { setCancelDialog(false); setEditing(false); }} style={buttonStyle}>Discard</button>
        <button type="button" onClick={() => { setCancelDialog(false); saveEdit(); }} style={{ ...buttonStyle, background: ui.link, color: "var(--semantic-color-text-on-accent, white)", borderColor: ui.link }}>Save</button>
      </div>
    </Modal>}
    {renameOpen && detail && <Modal title="Rename memory file" onClose={() => setRenameOpen(false)}>
      <label style={{ display: "grid", gap: 5, fontSize: 12, color: ui.text2 }}>New path (for example notes/preferences.md)
        <input aria-label="New memory path" value={renameDraft} onChange={(event: ChangeEvent<HTMLInputElement>) => setRenameDraft(event.target.value)} style={inputStyle} />
      </label>
      <div style={{ display: "flex", gap: 8, justifyContent: "flex-end" }}>
        <button type="button" onClick={() => setRenameOpen(false)} style={buttonStyle}>Cancel</button>
        <button type="button" onClick={doRename} disabled={action.pending || !renameDraft.trim()} style={buttonStyle}>Rename</button>
      </div>
    </Modal>}
    {deleteOpen && detail && <Modal title="Delete memory file?" onClose={() => setDeleteOpen(false)}>
      <div style={{ fontSize: 13, color: ui.text2 }}>Delete <strong>{detail.doc.path}</strong>? It will be marked forgotten so summaries, backups and restores cannot bring it back. Old Git commits may still contain it.</div>
      <div style={{ display: "flex", gap: 8, justifyContent: "flex-end" }}>
        <button type="button" onClick={() => setDeleteOpen(false)} style={buttonStyle}>Cancel</button>
        <button type="button" onClick={doDelete} disabled={action.pending} style={{ ...buttonStyle, color: ui.negative }}>Delete</button>
      </div>
    </Modal>}
  </div>;
}

const messages = midi.messages({ en: { memory: "Memory", mainChat: "Main chat" } });
const MemoryApp = midi.app("memory");

function MemoryIcon() {
  return <svg aria-hidden="true" width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
    <path d="M4 5.5A2.5 2.5 0 0 1 6.5 3H19v16H6.5A2.5 2.5 0 0 0 4 21.5Z" />
    <path d="M4 5.5v14" />
    <path d="M8.5 8h6M8.5 11.5h6M8.5 15h4" />
  </svg>;
}

function Shortcut() {
  const links = useLinks();
  const linkHref = useLinkHref();
  const route = useRoute();
  const current = route.kind === "target" && route.target.kind === "workspace" ? sessionOf(route.target.workspace) : undefined;
  const memoryHref = current
    ? links.href({ kind: "workspace", workspace: current }, { kind: "app", app: MemoryApp })
    : linkHref(homePath([], MemoryApp));
  return <>
    <div style={{ display: "flex", alignItems: "center", gap: 8, padding: 8 }}>
      <img alt="" src={logo} width={24} height={24} />
      <strong>Midi Rill</strong>
    </div>
    <a href={memoryHref} style={{ display: "flex", alignItems: "center", gap: 8, padding: "6px 10px", margin: "0 2px 6px", borderRadius: 7, color: "inherit", textDecoration: "none" }}>
      <MemoryIcon />
      <span>Memory</span>
    </a>
  </>;
}

function MainChatEntry() {
  const hold = useHeld(mainChat, {}, []);
  const action = useAction();
  const links = useLinks();
  const [hover, setHover] = useState(false);
  const ready = hold.kind === "ready";
  const label = action.pending ? "Opening main chat…" : "Open Rill main chat";
  const openMain = () => {
    if (!ready || action.pending) return;
    action.run(async ctx => {
      const data = JSON.parse(await hold.held.plain.open({}, ctx));
      if (data.status !== "ok" || typeof data.session !== "string") {
        throw Error(data.message || "Could not open the Rill main chat.");
      }
      links.open({ kind: "workspace", workspace: data.session });
    });
  };
  return <div style={{ display: "grid", gap: 4 }}>
    <button
      type="button"
      data-rill-main-chat=""
      aria-label={label}
      disabled={!ready || action.pending}
      onClick={openMain}
      onMouseEnter={() => setHover(true)}
      onMouseLeave={() => setHover(false)}
      style={{
        display: "flex", alignItems: "center", gap: 8, width: "100%", padding: "6px 10px", boxSizing: "border-box",
        border: "1px solid var(--semantic-color-border-secondary, rgba(127,127,127,0.28))",
        borderRadius: 8,
        background: hover && ready && !action.pending
          ? "var(--semantic-color-background-fill-ghost-neutral-hover, rgba(127,127,127,0.12))"
          : "var(--semantic-color-background-fill-ghost-neutral, transparent)",
        color: "var(--semantic-color-text-primary, inherit)",
        cursor: ready && !action.pending ? "pointer" : "default",
        textAlign: "left", font: "inherit",
      }}
    >
      <img alt="" src={logo} width={20} height={20} />
      <span style={{ display: "grid", minWidth: 0, textAlign: "left" }}>
        <span style={{ fontSize: 13, fontWeight: 600, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>Rill</span>
        <span style={{ fontSize: 11, color: "var(--semantic-color-text-secondary, inherit)", opacity: 0.8 }}>
          {action.pending ? "Opening…" : "Main chat"}
        </span>
      </span>
    </button>
    <ErrorLine text={action.error} />
  </div>;
}

export default defineFacet((_host, self) => {
  appView(self, {
    id: MemoryApp,
    title: messages.message("memory"),
    icon: MemoryIcon,
    component: MemoryPage,
    listed: false,
  });
  self.contribute(Translations, messages.translations);
  self.contribute(CodingRailSections, [
    { slot: "header", order: 1, part: midi.id("shortcut"), component: Shortcut },
    { slot: "body", order: 5, title: messages.message("mainChat"), part: midi.id("main-chat"), component: MainChatEntry },
  ]);
});
