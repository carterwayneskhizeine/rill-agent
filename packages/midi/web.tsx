import { Markdown } from "@earendil-works/elanor-markdown/react";
import { defineFacet, sessionOf, Translations } from "@earendil-works/pi-roam/v1";
import { appView, ErrorLine, homePath, useAction, useHeld, useLinkHref, useLinks, useNarrowViewport } from "@earendil-works/pi-roam/v1/web";
import { useRoute } from "@earendil-works/pi-roam/v1/web/kit";
import { CodingRailSections } from "@earendil-works/pi-roam/v1/web/coding";
import { useEffect, useMemo, useRef, useState, type ChangeEvent, type MouseEvent, type PointerEvent as ReactPointerEvent, type ReactNode } from "react";
import {
  clampNodeToGroup, clientToViewBox, clientToWorld, computeGraph, createGraphMotion, displayGroupBoxes, DOUBLE_CLICK_ZOOM,
  entranceStyle, fitViewIn, LABEL_MIN_SCALE, layoutGraph, panByClientDelta, pinchView, placeGraphLabels, settleGraphMotion, stepGraphMotion,
  viewTransformString, wheelZoomFactor, zoomAt, type GraphMotion, type GraphNode, type Point, type PositionedNode, type ViewTransform,
  type ViewportSize,
} from "./graph.ts";
import {
  buildFileTree, classifyMemoryLink, diffModel, docTitle, fileName, filterFileTree, fullTime, heatmapModel, isIndexPath, isRootPath,
  originOf, relativeTime, splitRatioForLeft, splitWidths, SPLIT_GUTTER, type FileTreeNode,
} from "./memory-view.ts";
import { mainChat, memory } from "./contract.ts";
import { midi } from "./plugin.ts";
import { logo } from "./logo.ts";

type DocMeta = {
  path: string; title: string; description: string; category: string; core: boolean; links: string[];
  version: number; updatedAt: number; size?: number; legacy?: { id?: string; kind?: string; scope?: string; date?: string };
};
type DocFull = DocMeta & { content: string };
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
type Selection = { kind: "doc"; path: string } | { kind: "skill"; id: string } | null;
type ActionOutcome = { readonly kind: "done"; readonly value: any } | { readonly kind: "failed"; readonly error: string } | { readonly kind: "busy" };

const GRAPH_COLORS = {
  core: "var(--m-node-core)",
  external: "var(--m-node-external)",
  skill: "var(--m-node-skill)",
  selected: "var(--m-focus)",
  canvas: "var(--m-canvas)",
  text: "var(--m-text)",
  text2: "var(--m-text2)",
  border: "var(--m-border)",
  border2: "var(--m-border2)",
  focus: "var(--m-focus)",
};
const GRAPH_INSETS = { top: 76, right: 44, bottom: 118, left: 24 };
const HEAT_FILLS = ["var(--m-heat-0)", "var(--m-heat-1)", "var(--m-heat-2)", "var(--m-heat-3)", "var(--m-heat-4)"] as const;

const memoryCss = `
.memory-app {
  --m-canvas: var(--semantic-color-background-canvas, transparent);
  --m-surface: var(--semantic-color-background-surface, var(--semantic-color-background-canvas, transparent));
  --m-fill: var(--semantic-color-background-fill-secondary, rgba(127, 127, 127, 0.1));
  --m-fill-hover: var(--semantic-color-background-fill-secondary-hover, rgba(127, 127, 127, 0.16));
  --m-ghost: var(--semantic-color-background-fill-ghost-neutral, transparent);
  --m-ghost-hover: var(--semantic-color-background-fill-ghost-neutral-hover, rgba(127, 127, 127, 0.14));
  --m-ghost-active: var(--semantic-color-background-fill-ghost-neutral-active, rgba(127, 127, 127, 0.2));
  --m-selected: color-mix(in srgb, var(--semantic-color-text-link, #6d5ce7) 17%, transparent);
  --m-selected-hover: color-mix(in srgb, var(--semantic-color-text-link, #6d5ce7) 24%, transparent);
  --m-border: var(--semantic-color-border-primary, rgba(127, 127, 127, 0.32));
  --m-border2: var(--semantic-color-border-secondary, rgba(127, 127, 127, 0.2));
  --m-text: var(--semantic-color-text-primary, CanvasText);
  --m-text2: var(--semantic-color-text-secondary, GrayText);
  --m-link: var(--semantic-color-text-link, LinkText);
  --m-positive: var(--semantic-color-text-positive, #2e7d32);
  --m-negative: var(--semantic-color-text-negative, #c62828);
  --m-warning: var(--semantic-color-text-warning, #b26a00);
  --m-focus: var(--semantic-color-focus-ring, Highlight);
  --m-primary: var(--semantic-color-background-fill-primary, rgba(127, 127, 127, 0.9));
  --m-primary-hover: var(--semantic-color-background-fill-primary-hover, rgba(127, 127, 127, 1));
  --m-on-primary: var(--semantic-color-text-on-primary-fill, CanvasText);
  --m-backdrop: var(--semantic-color-background-backdrop, rgba(0, 0, 0, 0.45));
  --m-node-core: var(--semantic-color-text-link, #3033c8);
  --m-node-external: var(--semantic-color-text-secondary, #d7dbe0);
  --m-node-skill: var(--semantic-color-text-warning, #efc15d);
  --m-heat-0: var(--semantic-color-background-fill-secondary, rgba(127, 127, 127, 0.16));
  --m-heat-1: color-mix(in srgb, var(--semantic-color-text-link, #6d5ce7) 24%, var(--semantic-color-background-canvas, transparent));
  --m-heat-2: color-mix(in srgb, var(--semantic-color-text-link, #6d5ce7) 45%, var(--semantic-color-background-canvas, transparent));
  --m-heat-3: color-mix(in srgb, var(--semantic-color-text-link, #6d5ce7) 68%, var(--semantic-color-background-canvas, transparent));
  --m-heat-4: color-mix(in srgb, var(--semantic-color-text-link, #6d5ce7) 92%, var(--semantic-color-background-canvas, transparent));
  position: relative;
  box-sizing: border-box;
  width: 100%;
  height: 100%;
  min-height: 0;
  min-width: 0;
  padding: 10px 12px;
  display: flex;
  flex-direction: column;
  gap: 8px;
  color: var(--m-text);
  background: var(--m-canvas);
  font-family: var(--semantic-font-family-ui, inherit);
  font-size: 13px;
  line-height: 1.45;
}
.memory-app *, .memory-app *::before, .memory-app *::after { box-sizing: border-box; }
.memory-app button { font: inherit; color: inherit; }
.memory-app button:focus-visible,
.memory-app input:focus-visible,
.memory-app textarea:focus-visible,
.memory-app [tabindex]:focus-visible,
.memory-app a:focus-visible {
  outline: 2px solid var(--m-focus);
  outline-offset: -2px;
}
.memory-app * { scrollbar-width: thin; scrollbar-color: var(--m-border) transparent; }
.memory-app ::-webkit-scrollbar { width: 8px; height: 8px; }
.memory-app ::-webkit-scrollbar-track { background: transparent; }
.memory-app ::-webkit-scrollbar-thumb { background: var(--m-border); border-radius: 4px; }
.memory-app ::-webkit-scrollbar-thumb:hover { background: var(--m-text2); }

.memory-topbar { flex: none; display: flex; align-items: center; justify-content: space-between; gap: 6px 10px; flex-wrap: wrap; min-height: 30px; }
.memory-topbar-left, .memory-topbar-right { display: flex; align-items: center; gap: 5px; flex-wrap: wrap; min-width: 0; }
.memory-title-pill {
  border: none; background: var(--m-ghost-active); border-radius: 6px; padding: 4px 10px;
  font-size: 13px; font-weight: 500; color: var(--m-text); white-space: nowrap;
}
.memory-top-btn, .memory-btn, .memory-icon-btn {
  display: inline-flex; align-items: center; justify-content: center; gap: 4px;
  border: 1px solid transparent; border-radius: 5px; background: var(--m-ghost); color: var(--m-text);
  cursor: pointer; white-space: nowrap;
}
.memory-top-btn { padding: 4px 8px; font-size: 12px; }
.memory-top-btn:hover, .memory-icon-btn:hover, .memory-btn:hover { background: var(--m-ghost-hover); }
.memory-top-btn[aria-expanded="true"] { background: var(--m-ghost-active); }
.memory-btn { border-color: var(--m-border); padding: 5px 10px; min-height: 28px; font-size: 12px; background: var(--m-ghost); }
.memory-btn:hover { background: var(--m-ghost-hover); }
.memory-btn:disabled, .memory-icon-btn:disabled, .memory-top-btn:disabled { opacity: 0.45; cursor: default; }
.memory-icon-btn { width: 24px; height: 24px; padding: 0; font-size: 14px; line-height: 1; flex: none; }
.memory-primary-btn { background: var(--m-primary); color: var(--m-on-primary); border-color: transparent; }
.memory-primary-btn:hover { background: var(--m-primary-hover); }
.memory-primary-btn:disabled { opacity: 0.55; }
.memory-danger-btn { color: var(--m-negative); border-color: var(--semantic-color-border-negative, var(--m-border)); }
.memory-danger-btn:hover { background: var(--semantic-color-background-fill-ghost-negative-hover, var(--m-ghost-hover)); }
.memory-badge { font-size: 10px; padding: 1px 6px; border-radius: 999px; background: var(--m-fill); color: var(--m-text2); white-space: nowrap; }
.memory-badge.is-warning { color: var(--m-warning); }
.memory-badge.is-negative { color: var(--m-negative); }

.memory-seg { display: inline-flex; align-items: center; gap: 1px; padding: 2px; border-radius: 5px; background: var(--m-fill); flex: none; }
.memory-seg button {
  border: none; background: transparent; border-radius: 4px; padding: 3px 10px; min-height: 20px;
  font-size: 12px; color: var(--m-text2); cursor: pointer; line-height: 1.2;
}
.memory-seg button[aria-selected="true"] { background: var(--m-ghost-active); color: var(--m-text); font-weight: 500; }
.memory-seg button:hover:not([aria-selected="true"]):not(:disabled) { background: var(--m-ghost-hover); color: var(--m-text); }
.memory-seg button:disabled { opacity: 0.5; cursor: default; }

.memory-banner {
  flex: none; display: flex; align-items: center; justify-content: space-between; gap: 8px;
  padding: 5px 8px; border: 1px solid var(--m-border2); border-radius: 6px; background: var(--m-fill);
  font-size: 12px; color: var(--m-text);
}
.memory-banner.is-error { border-color: var(--semantic-color-border-negative, var(--m-border)); color: var(--m-negative); }
.memory-banner button { border: none; background: transparent; cursor: pointer; color: inherit; padding: 0 3px; }
.memory-banner-inner { min-width: 0; overflow-wrap: anywhere; }

.memory-workspace {
  flex: 1; min-height: 0; min-width: 0; width: 100%;
  display: grid; grid-template-columns: minmax(0, 1fr) 12px minmax(0, 1fr);
}
.memory-workspace.is-narrow { display: block; }
.memory-panel {
  min-width: 0; min-height: 0; height: 100%; display: flex; flex-direction: column;
  border: 1px solid var(--m-border); border-radius: 8px; background: var(--m-canvas); overflow: hidden;
}
.memory-left-panel { position: relative; }
.memory-workspace.is-narrow .memory-panel { width: 100%; height: 100%; }
.memory-divider {
  width: 12px; flex: none; position: relative; cursor: col-resize; touch-action: none; background: transparent;
}
.memory-divider::after {
  content: ""; position: absolute; left: 5px; top: 8px; bottom: 8px; width: 2px; border-radius: 1px;
  background: transparent; transition: background 120ms ease;
}
.memory-divider:hover::after, .memory-divider:focus-visible::after, .memory-divider.is-dragging::after { background: var(--m-border); }
.memory-divider:focus-visible { outline: 2px solid var(--m-focus); outline-offset: -3px; }
.memory-left-pane { flex: 1; min-height: 0; min-width: 0; width: 100%; height: 100%; display: flex; flex-direction: column; }
.memory-right { position: relative; container-type: inline-size; container-name: memory-right; }
.memory-right-content { flex: 1; min-height: 0; min-width: 0; display: flex; flex-direction: column; }

.memory-state {
  display: flex; flex-direction: column; align-items: center; justify-content: center; gap: 8px;
  padding: 28px 16px; text-align: center; color: var(--m-text2); font-size: 12px; line-height: 1.5;
}
.memory-state.is-error { color: var(--m-negative); }
.memory-state-small { padding: 18px 12px; }
.memory-state button { margin-top: 2px; }

.memory-graph { position: relative; width: 100%; height: 100%; min-width: 0; min-height: 0; overflow: hidden; }
.memory-graph-svg { display: block; width: 100%; height: 100%; touch-action: none; background: var(--m-canvas); }
.memory-graph-svg.is-dragging { cursor: grabbing; }
.memory-graph-svg:not(.is-dragging) { cursor: grab; }
.memory-graph-node { outline: none; }
.memory-graph-legend {
  position: absolute; left: 8px; bottom: 8px; display: flex; gap: 14px; align-items: flex-start;
  padding: 4px 6px; border-radius: 6px; pointer-events: none; font-size: 10px; line-height: 1.25;
  color: var(--m-text); background: color-mix(in srgb, var(--m-canvas, Canvas) 84%, transparent);
}
.memory-legend-col { display: grid; gap: 3px; }
.memory-legend-title { font-size: 10px; font-weight: 600; color: var(--m-text); }
.memory-legend-row { display: inline-flex; align-items: center; gap: 4px; color: var(--m-text2); white-space: nowrap; }
.memory-legend-dot { display: inline-block; width: 9px; height: 9px; border-radius: 50%; flex: none; }
.memory-legend-dot.is-core { background: var(--m-node-core); }
.memory-legend-dot.is-external { background: var(--m-node-external); }
.memory-legend-dot.is-skill { background: var(--m-node-skill); }
.memory-legend-size { display: inline-block; border-radius: 50%; background: var(--m-text2); opacity: 0.65; flex: none; }
.memory-legend-size.is-10 { width: 10px; height: 10px; }
.memory-legend-size.is-5 { width: 7px; height: 7px; }
.memory-legend-size.is-0 { width: 4px; height: 4px; margin: 0 3px; }
.memory-legend-line { display: inline-block; width: 13px; height: 2px; background: var(--m-text2); opacity: 0.55; border-radius: 1px; }
.memory-legend-box { display: inline-block; width: 12px; height: 8px; border: 1px solid var(--m-border); border-radius: 1px; }
.memory-graph-controls { position: absolute; right: 8px; bottom: 8px; display: flex; flex-direction: column; overflow: hidden; border: 1px solid var(--m-border2); border-radius: 5px; background: color-mix(in srgb, var(--m-canvas, Canvas) 90%, transparent); }
.memory-graph-controls button {
  width: 28px; height: 28px; padding: 0; border: none; border-bottom: 1px solid var(--m-border2);
  border-radius: 0; background: transparent; color: var(--m-text); cursor: pointer; font-size: 15px; line-height: 1;
}
.memory-graph-controls button:last-child { border-bottom: none; }
.memory-graph-controls button:hover { background: var(--m-ghost-hover); }
.memory-graph-tip {
  position: absolute; left: 8px; top: 8px; max-width: min(280px, calc(100% - 16px)); pointer-events: none;
  padding: 6px 8px; border: 1px solid var(--m-border2); border-radius: 6px;
  background: color-mix(in srgb, var(--m-canvas, Canvas) 92%, transparent); box-shadow: 0 2px 8px rgba(0, 0, 0, 0.12);
  font-size: 11px; line-height: 1.35; color: var(--m-text);
}
.memory-graph-tip-title { font-weight: 600; font-size: 12px; }
.memory-graph-tip-meta { color: var(--m-text2); font-size: 10.5px; margin-top: 1px; overflow-wrap: anywhere; }
.memory-graph-tip-desc { color: var(--m-text2); margin-top: 3px; overflow-wrap: anywhere; }

.memory-files { flex: 1; min-height: 0; min-width: 0; display: flex; flex-direction: column; }
.memory-files-tabs { flex: none; display: flex; gap: 2px; padding: 4px 8px 0; border-bottom: 1px solid var(--m-border2); }
.memory-files-tabs button {
  border: none; background: transparent; padding: 5px 8px 6px; font-size: 12px; color: var(--m-text2);
  border-bottom: 2px solid transparent; cursor: pointer; margin-bottom: -1px;
}
.memory-files-tabs button[aria-selected="true"] { color: var(--m-text); font-weight: 500; border-bottom-color: var(--m-link); }
.memory-files-tabs button:hover { background: var(--m-ghost); }
.memory-files-search { flex: none; padding: 6px 8px; border-bottom: 1px solid var(--m-border2); display: grid; gap: 4px; }
.memory-input {
  width: 100%; box-sizing: border-box; border: 1px solid var(--m-border); border-radius: 5px;
  background: var(--m-canvas); color: var(--m-text); padding: 5px 8px; font: inherit; font-size: 12px; min-height: 28px;
}
.memory-input::placeholder { color: var(--m-text2); }
.memory-search-note { font-size: 10px; color: var(--m-text2); }
.memory-search-note.is-error { color: var(--m-negative); }
.memory-files-list { flex: 1; min-height: 0; overflow: auto; padding: 6px 6px 10px; }
.memory-core-list { display: grid; gap: 5px; }
.memory-core-card {
  display: grid; gap: 4px; width: 100%; text-align: left; padding: 8px 9px;
  border: 1px solid var(--m-border2); border-radius: 6px; background: transparent; color: var(--m-text); cursor: pointer;
}
.memory-core-card:hover { background: var(--m-ghost-hover); }
.memory-core-card.is-selected { background: var(--m-selected); border-color: var(--m-link); }
.memory-core-card[aria-pressed="true"] { background: var(--m-selected); border-color: var(--m-link); }
.memory-core-name {
  display: inline-flex; align-items: center; width: fit-content; padding: 1px 5px; border: 1px solid var(--m-border2);
  border-radius: 4px; font-family: var(--semantic-font-family-code, ui-monospace, monospace); font-size: 10px; font-weight: 600;
}
.memory-core-desc { font-size: 11px; color: var(--m-text2); overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.memory-tree { display: grid; gap: 1px; }
.memory-tree-row {
  display: flex; align-items: center; gap: 4px; width: 100%; min-height: 28px; padding: 4px 6px;
  border: none; border-radius: 5px; background: transparent; color: var(--m-text); cursor: pointer; text-align: left; font-size: 12px;
}
.memory-tree-row:hover { background: var(--m-ghost-hover); }
.memory-tree-row.is-selected { background: var(--m-selected); }
.memory-tree-row.is-dir { color: var(--m-text2); font-weight: 500; }
.memory-tree-chevron { width: 12px; flex: none; font-size: 10px; color: var(--m-text2); }
.memory-tree-name { min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.memory-tree-count { margin-left: auto; font-size: 10px; color: var(--m-text2); flex: none; }

.memory-right-head {
  flex: none; display: flex; align-items: center; justify-content: space-between; gap: 8px;
  min-height: 40px; padding: 6px 10px; border-bottom: 1px solid var(--m-border2);
}
.memory-right-title { font-size: 14px; font-weight: 500; color: var(--m-text); min-width: 0; }
.memory-right-tools { display: flex; align-items: center; gap: 3px; flex: none; }
.memory-tip { position: relative; display: inline-flex; }
.memory-tip-bubble {
  display: none; position: absolute; right: 0; top: 28px; z-index: 20; width: min(250px, 70vw); padding: 7px 8px;
  border: 1px solid var(--m-border); border-radius: 6px; background: var(--m-canvas); color: var(--m-text);
  box-shadow: 0 6px 20px rgba(0, 0, 0, 0.22); font-size: 11px; line-height: 1.45; text-align: left; font-weight: 400;
}
.memory-tip:hover .memory-tip-bubble, .memory-tip:focus-within .memory-tip-bubble { display: block; }
.memory-refresh-btn.is-spinning { animation: memory-spin 700ms linear infinite; }
@keyframes memory-spin { to { transform: rotate(360deg); } }
@media (prefers-reduced-motion: reduce) {
  .memory-refresh-btn.is-spinning { animation: none; }
  .memory-app * { transition-duration: 0.01ms !important; }
}

.memory-overview { flex: 1; min-height: 0; min-width: 0; display: flex; flex-direction: column; }
.memory-heat-section { flex: none; padding: 6px 10px 8px; border-bottom: 1px solid var(--m-border2); }
.memory-heat { min-width: 0; }
.memory-heat svg { display: block; max-width: 100%; height: auto; }
.memory-heat-cell { stroke: none; }
.memory-heat-foot { display: flex; align-items: center; justify-content: space-between; gap: 8px; margin-top: 5px; font-size: 10px; color: var(--m-text2); flex-wrap: wrap; }
.memory-heat-legend { display: inline-flex; align-items: center; gap: 3px; }
.memory-heat-swatch { width: 10px; height: 10px; border-radius: 2px; display: inline-block; }
.memory-split { flex: 1; min-height: 0; min-width: 0; display: grid; grid-template-columns: 224px minmax(0, 1fr); }
.memory-timeline-pane { min-width: 0; min-height: 0; overflow: auto; border-right: 1px solid var(--m-border2); padding: 6px; }
.memory-diff-pane {
  min-width: 0; min-height: 0; display: flex; flex-direction: column; overflow: hidden;
  background: color-mix(in srgb, var(--m-fill) 30%, var(--m-canvas));
}
.memory-timeline { display: grid; gap: 1px; }
.memory-timeline-row {
  position: relative; display: flex; align-items: flex-start; gap: 8px; width: 100%; min-height: 48px;
  padding: 6px 6px 6px 16px; border: none; border-radius: 5px; background: transparent; color: var(--m-text);
  text-align: left; cursor: pointer;
}
.memory-timeline-row::before { content: ""; position: absolute; left: 7px; top: 0; bottom: 0; width: 1px; background: var(--m-border2); }
.memory-timeline-row:first-child::before { top: 15px; }
.memory-timeline-row:last-child::before { bottom: calc(100% - 15px); }
.memory-timeline-dot { position: absolute; left: 4px; top: 13px; width: 7px; height: 7px; border-radius: 50%; border: 1px solid var(--m-border); background: var(--m-canvas); }
.memory-timeline-row:hover { background: var(--m-ghost-hover); }
.memory-timeline-row.is-active { background: var(--m-selected); }
.memory-timeline-row.is-active .memory-timeline-dot { background: var(--m-link); border-color: var(--m-link); }
.memory-timeline-main { display: grid; gap: 2px; min-width: 0; flex: 1; }
.memory-timeline-subject { font-size: 12px; line-height: 1.35; color: var(--m-text); overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.memory-timeline-time { font-size: 11px; color: var(--m-text2); }
.memory-empty-history { padding: 24px 16px; }

.memory-commit-diff { flex: 1; min-height: 0; min-width: 0; display: flex; flex-direction: column; }
.memory-commit-head { flex: none; display: grid; gap: 3px; padding: 9px 10px; border-bottom: 1px solid var(--m-border2); }
.memory-commit-title-row { display: flex; align-items: flex-start; justify-content: space-between; gap: 8px; flex-wrap: wrap; }
.memory-commit-subject { font-size: 12px; font-weight: 600; line-height: 1.4; overflow-wrap: anywhere; min-width: 0; flex: 1 1 140px; }
.memory-commit-restore { display: flex; gap: 4px; flex-wrap: wrap; }
.memory-commit-meta-row { display: flex; align-items: center; gap: 6px; flex-wrap: wrap; font-size: 10.5px; color: var(--m-text2); }
.memory-commit-author { display: inline-flex; align-items: center; gap: 4px; color: var(--m-text); }
.memory-avatar {
  display: inline-flex; align-items: center; justify-content: center; width: 15px; height: 15px; border-radius: 50%;
  background: var(--m-fill); color: var(--m-text2); font-size: 9px; font-weight: 600;
}
.memory-commit-sha { font-family: var(--semantic-font-family-code, ui-monospace, monospace); font-size: 10.5px; color: var(--m-text2); }
.memory-copy-btn { display: inline-flex; align-items: center; gap: 3px; }
.memory-copy-note { font-size: 10px; color: var(--m-text2); }
.memory-commit-body { flex: 1; min-height: 0; overflow: auto; padding: 8px; display: grid; grid-template-columns: minmax(0, 1fr); gap: 8px; align-content: start; }
.memory-diff-file { border: 1px solid var(--m-border2); border-radius: 6px; overflow: hidden; background: var(--m-canvas); min-width: 0; }
.memory-diff-file-head {
  display: flex; align-items: center; gap: 6px; width: 100%; padding: 5px 8px; border: none;
  background: var(--m-fill); color: var(--m-text); cursor: pointer; text-align: left; font-size: 11px; min-height: 28px;
}
.memory-diff-file-head:hover { background: var(--m-fill-hover); }
.memory-diff-chevron { color: var(--m-text2); font-size: 10px; width: 10px; flex: none; }
.memory-diff-path { font-family: var(--semantic-font-family-code, ui-monospace, monospace); font-size: 11px; font-weight: 600; min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; flex: 1; }
.memory-diff-status { font-size: 9px; color: var(--m-text2); border: 1px solid var(--m-border2); border-radius: 3px; padding: 0 4px; flex: none; }
.memory-diff-stats { display: inline-flex; gap: 4px; font-family: var(--semantic-font-family-code, ui-monospace, monospace); font-size: 10px; flex: none; }
.memory-diff-stats .is-add { color: var(--m-positive); }
.memory-diff-stats .is-del { color: var(--m-negative); }
.memory-diff-lines { overflow-x: hidden; padding: 3px 0; font-family: var(--semantic-font-family-code, ui-monospace, SFMono-Regular, Menlo, monospace); font-size: 11px; line-height: 1.5; }
.memory-diff-line { display: grid; grid-template-columns: 32px 32px 12px minmax(0, 1fr); align-items: start; min-width: 0; }
.memory-diff-line.is-add { background: color-mix(in srgb, var(--m-positive) 12%, transparent); }
.memory-diff-line.is-remove { background: color-mix(in srgb, var(--m-negative) 12%, transparent); }
.memory-diff-num { padding: 0 3px; text-align: right; color: var(--m-text2); opacity: 0.7; user-select: none; font-size: 10px; line-height: 1.65; }
.memory-diff-sign { padding: 0 1px; color: var(--m-text2); user-select: none; text-align: center; }
.memory-diff-line.is-add .memory-diff-sign { color: var(--m-positive); }
.memory-diff-line.is-remove .memory-diff-sign { color: var(--m-negative); }
.memory-diff-text { padding: 0 4px 0 2px; white-space: pre-wrap; overflow-wrap: anywhere; color: var(--m-text); min-width: 0; }
.memory-diff-line.is-add .memory-diff-text { color: var(--m-positive); }
.memory-diff-line.is-remove .memory-diff-text { color: var(--m-negative); }
.memory-diff-fold {
  display: block; width: 100%; border: none; background: var(--m-fill); color: var(--m-text2);
  padding: 3px 10px; text-align: left; cursor: pointer; font-size: 10.5px;
}
.memory-diff-fold:hover { background: var(--m-fill-hover); color: var(--m-text); }
.memory-diff-note { padding: 5px 8px; font-size: 10.5px; color: var(--m-text2); }

.memory-doc-head {
  flex: none; display: flex; align-items: flex-start; gap: 6px; padding: 7px 9px 7px 10px;
  border-bottom: 1px solid var(--m-border2); min-height: 54px;
}
.memory-doc-title-wrap { flex: 1; min-width: 0; display: grid; gap: 1px; }
.memory-doc-title { font-size: 15px; font-weight: 600; line-height: 1.3; color: var(--m-text); overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.memory-doc-sub { display: flex; align-items: baseline; gap: 7px; min-width: 0; font-size: 11px; color: var(--m-text2); }
.memory-doc-chars { flex: none; }
.memory-doc-desc { min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.memory-doc-tools { display: flex; align-items: center; gap: 4px; flex: none; flex-wrap: wrap; justify-content: flex-end; }
.memory-menu-wrap { position: relative; flex: none; }
.memory-menu {
  position: absolute; right: 0; top: 28px; z-index: 30; min-width: 128px; padding: 4px;
  border: 1px solid var(--m-border); border-radius: 6px; background: var(--m-canvas);
  box-shadow: 0 8px 24px rgba(0, 0, 0, 0.24); display: grid; gap: 1px;
}
.memory-menu button {
  display: block; width: 100%; text-align: left; border: none; background: transparent; border-radius: 4px;
  padding: 6px 8px; font-size: 12px; color: var(--m-text); cursor: pointer;
}
.memory-menu button:hover:not(:disabled) { background: var(--m-ghost-hover); }
.memory-menu button:disabled { opacity: 0.45; cursor: default; }
.memory-menu button.is-danger { color: var(--m-negative); }

.memory-doc-body { flex: 1; min-height: 0; overflow: auto; padding: 10px 14px 56px; min-width: 0; }
.memory-markdown {
  min-width: 0; color: var(--m-text); font-family: var(--semantic-font-family-prose, inherit);
  font-size: 14px; line-height: 1.65; overflow-wrap: anywhere;
}
.memory-markdown > :first-child { margin-top: 0; }
.memory-markdown > :last-child { margin-bottom: 0; }
.memory-markdown h1, .memory-markdown h2, .memory-markdown h3, .memory-markdown h4, .memory-markdown h5, .memory-markdown h6 {
  color: var(--m-text); line-height: 1.3; margin: 1.1em 0 0.45em; font-weight: 600;
}
.memory-markdown h1 { font-size: 1.4em; }
.memory-markdown h2 { font-size: 1.22em; }
.memory-markdown h3 { font-size: 1.08em; }
.memory-markdown p { margin: 0.55em 0; }
.memory-markdown ul, .memory-markdown ol { padding-left: 1.45em; margin: 0.55em 0; }
.memory-markdown li { margin: 0.18em 0; }
.memory-markdown a { color: var(--m-link); text-decoration: underline; text-underline-offset: 2px; }
.memory-markdown code {
  font-family: var(--semantic-font-family-code, ui-monospace, SFMono-Regular, Menlo, monospace);
  font-size: 0.88em; background: var(--m-fill); padding: 0.12em 0.34em; border-radius: 3px;
}
.memory-markdown pre {
  background: var(--m-fill); border: 1px solid var(--m-border2); border-radius: 6px;
  padding: 8px 10px; overflow: auto; margin: 0.65em 0; line-height: 1.5;
}
.memory-markdown pre code { background: transparent; padding: 0; font-size: 0.86em; }
.memory-markdown blockquote { margin: 0.65em 0; padding: 0.1em 0 0.1em 0.8em; border-left: 2px solid var(--m-border); color: var(--m-text2); }
.memory-markdown table { border-collapse: collapse; width: 100%; margin: 0.7em 0; font-size: 0.92em; display: block; overflow-x: auto; }
.memory-markdown th, .memory-markdown td { border: 1px solid var(--m-border2); padding: 4px 7px; text-align: left; vertical-align: top; }
.memory-markdown th { background: var(--m-fill); font-weight: 600; }
.memory-markdown hr { border: none; border-top: 1px solid var(--m-border2); margin: 1em 0; }
.memory-markdown img { max-width: 100%; height: auto; }
.memory-edit-fab {
  position: absolute; right: 10px; bottom: 10px; z-index: 5;
  border: 1px solid var(--m-border); border-radius: 6px; padding: 4px 10px; min-height: 28px;
  background: var(--m-canvas); color: var(--m-text); cursor: pointer; font-size: 12px; font-weight: 500;
  box-shadow: 0 2px 8px rgba(0, 0, 0, 0.12);
}
.memory-edit-fab:hover { background: var(--m-ghost-hover); }

.memory-editor { flex: 1; min-height: 0; min-width: 0; display: flex; flex-direction: column; }
.memory-edit-fields { flex: none; display: grid; grid-template-columns: 1fr 1fr; gap: 6px 8px; padding: 8px 10px 0; }
.memory-edit-field { display: grid; gap: 3px; font-size: 11px; color: var(--m-text2); min-width: 0; }
.memory-edit-textarea-wrap { flex: 1; min-height: 0; padding: 8px 10px 0; display: flex; }
.memory-edit-textarea {
  width: 100%; height: 100%; min-height: 160px; resize: none; box-sizing: border-box;
  border: 1px solid var(--m-border2); border-radius: 6px; background: var(--m-canvas); color: var(--m-text);
  padding: 9px 10px; font-family: var(--semantic-font-family-code, ui-monospace, SFMono-Regular, Menlo, monospace);
  font-size: 12.5px; line-height: 1.55;
}
.memory-edit-error { flex: none; padding: 6px 10px 0; font-size: 11.5px; color: var(--m-negative); overflow-wrap: anywhere; }
.memory-edit-error-inline { display: flex; gap: 5px; flex-wrap: wrap; }
.memory-edit-bar {
  flex: none; display: flex; align-items: center; justify-content: space-between; gap: 8px; flex-wrap: wrap;
  padding: 7px 10px; border-top: 1px solid var(--m-border2); background: var(--m-canvas);
}
.memory-edit-hint { font-size: 10.5px; color: var(--m-text2); }
.memory-edit-buttons { display: flex; align-items: center; gap: 5px; flex-wrap: wrap; }

.memory-history-body { flex: 1; min-height: 0; min-width: 0; display: flex; flex-direction: column; }
.memory-history-note { flex: none; padding: 5px 10px; border-bottom: 1px solid var(--m-border2); font-size: 10.5px; line-height: 1.45; color: var(--m-text2); }
.memory-inline-error { flex: none; padding: 5px 8px; border-bottom: 1px solid var(--m-border2); color: var(--m-negative); font-size: 11px; overflow-wrap: anywhere; }

.memory-skill-body { flex: 1; min-height: 0; overflow: auto; padding: 12px 14px; }
.memory-skill-card { display: grid; gap: 10px; font-size: 12px; }
.memory-skill-badge { justify-self: start; font-size: 10px; padding: 2px 6px; border-radius: 4px; background: var(--m-fill); color: var(--m-text2); }
.memory-skill-fields { display: grid; gap: 8px; margin: 0; }
.memory-skill-field { display: grid; gap: 2px; }
.memory-skill-field dt { font-size: 10px; color: var(--m-text2); text-transform: uppercase; letter-spacing: 0.04em; }
.memory-skill-field dd { margin: 0; color: var(--m-text); overflow-wrap: anywhere; white-space: pre-wrap; }
.memory-skill-note { margin: 0; padding: 8px 9px; border: 1px solid var(--m-border2); border-radius: 6px; background: var(--m-fill); color: var(--m-text2); line-height: 1.5; }

.memory-modal-backdrop { position: fixed; inset: 0; z-index: 60; display: grid; place-items: center; padding: 16px; background: var(--m-backdrop); }
.memory-modal {
  width: min(460px, 100%); max-height: min(86vh, 720px); display: flex; flex-direction: column;
  border: 1px solid var(--m-border); border-radius: 8px; background: var(--m-canvas); color: var(--m-text);
  box-shadow: 0 16px 48px rgba(0, 0, 0, 0.3); overflow: hidden;
}
.memory-modal.is-wide { width: min(620px, 100%); }
.memory-modal-head { flex: none; display: flex; align-items: center; justify-content: space-between; gap: 8px; padding: 9px 10px 9px 14px; border-bottom: 1px solid var(--m-border2); }
.memory-modal-head h2 { margin: 0; font-size: 14px; font-weight: 600; }
.memory-modal-body { overflow: auto; padding: 12px 14px; display: grid; gap: 10px; font-size: 12px; line-height: 1.5; }
.memory-modal-actions { display: flex; justify-content: flex-end; gap: 6px; flex-wrap: wrap; }
.memory-modal-text { color: var(--m-text2); margin: 0; overflow-wrap: anywhere; }
.memory-modal-error { color: var(--m-negative); font-size: 11.5px; overflow-wrap: anywhere; }
.memory-manage-section { display: grid; gap: 6px; padding-top: 8px; border-top: 1px solid var(--m-border2); }
.memory-manage-section:first-child { border-top: none; padding-top: 0; }
.memory-manage-title { font-weight: 600; font-size: 12px; }
.memory-manage-row { display: flex; align-items: center; gap: 6px; flex-wrap: wrap; }
.memory-manage-info { display: grid; gap: 3px; color: var(--m-text2); font-size: 11.5px; overflow-wrap: anywhere; }
.memory-file-input { display: none; }

@container memory-right (max-width: 520px) {
  .memory-split { grid-template-columns: minmax(0, 1fr); grid-template-rows: minmax(112px, 34%) minmax(0, 1fr); }
  .memory-timeline-pane { border-right: none; border-bottom: 1px solid var(--m-border2); }
  .memory-doc-head { flex-wrap: wrap; }
  .memory-doc-tools { width: 100%; justify-content: space-between; }
  .memory-edit-fields { grid-template-columns: 1fr; }
}
@media (max-width: 520px) {
  .memory-app { padding: 8px; gap: 6px; }
  .memory-title-pill { padding: 3px 8px; font-size: 12px; }
  .memory-top-btn { padding: 3px 6px; font-size: 11px; }
  .memory-seg button { padding: 3px 8px; font-size: 11px; }
  .memory-doc-body { padding: 9px 10px 54px; }
  .memory-markdown { font-size: 13.5px; }
  .memory-graph-tip { max-width: calc(100% - 16px); }
}
`;

function installMemoryStyles() {
  if (typeof document === "undefined") return;
  const holder = window as unknown as { __rillMemoryStyles?: CSSStyleSheet };
  const doc = document as Document & { adoptedStyleSheets?: CSSStyleSheet[] };
  if (holder.__rillMemoryStyles && doc.adoptedStyleSheets?.includes(holder.__rillMemoryStyles)) return;
  try {
    if (typeof CSSStyleSheet === "function" && Array.isArray(doc.adoptedStyleSheets)) {
      const sheet = new CSSStyleSheet();
      sheet.replaceSync(memoryCss);
      doc.adoptedStyleSheets = [...doc.adoptedStyleSheets, sheet];
      holder.__rillMemoryStyles = sheet;
      return;
    }
  } catch {}
  try {
    const style = document.createElement("style");
    style.textContent = memoryCss;
    document.head.appendChild(style);
  } catch {}
}

function errorMessage(error: unknown) {
  return error instanceof Error ? error.message : String(error);
}

async function copyText(text: string) {
  const clipboard = typeof navigator !== "undefined" ? navigator.clipboard : undefined;
  if (clipboard?.writeText) {
    await clipboard.writeText(text);
    return;
  }
  if (typeof document !== "undefined") {
    const area = document.createElement("textarea");
    area.value = text;
    area.setAttribute("readonly", "");
    area.style.position = "fixed";
    area.style.opacity = "0";
    document.body.appendChild(area);
    area.select();
    const ok = typeof document.execCommand === "function" && document.execCommand("copy");
    area.remove();
    if (ok) return;
  }
  throw Error("Clipboard unavailable");
}

type MemoryMarkdownTarget = { kind: "web"; href: string } | { kind: "local"; raw: string };

function MemoryMarkdownLink({ target, title, children }: {
  target: MemoryMarkdownTarget; title?: string | null; children?: ReactNode;
}) {
  if (target.kind === "web") {
    const mail = /^mailto:/iu.test(target.href);
    return <a href={target.href} title={title ?? undefined}
      target={mail ? undefined : "_blank"} rel={mail ? undefined : "noreferrer noopener"}>{children}</a>;
  }
  if (!target.raw) return <>{children}</>;
  return <a href={target.raw} title={title ?? undefined} data-memory-link="local">{children}</a>;
}

const memoryMarkdownComponents = { link: MemoryMarkdownLink };

function nodeKindLabel(kind: GraphNode["kind"]) {
  return kind === "core" ? "Core" : kind === "skill" ? "Skill" : "External";
}

function graphInsets(viewport: ViewportSize) {
  return viewport.width > 0 && viewport.width < 480
    ? { top: 66, right: 36, bottom: 108, left: 12 }
    : GRAPH_INSETS;
}

function Modal({ title, children, onClose, wide = false }: {
  title: string; children: ReactNode; onClose: () => void; wide?: boolean;
}) {
  return <div className="memory-modal-backdrop" role="presentation"
    onMouseDown={(event: MouseEvent<HTMLDivElement>) => { if (event.target === event.currentTarget) onClose(); }}>
    <div className={`memory-modal${wide ? " is-wide" : ""}`} role="dialog" aria-modal="true" aria-label={title}>
      <div className="memory-modal-head">
        <h2>{title}</h2>
        <button type="button" className="memory-icon-btn" aria-label="Close dialog" onClick={onClose}>×</button>
      </div>
      <div className="memory-modal-body">{children}</div>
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
  stopPropagation(): void;
};

type PointerInteraction =
  | { kind: "pan"; pointerId: number; startClientX: number; startClientY: number; origin: ViewTransform; moved: boolean }
  | { kind: "node"; pointerId: number; nodeId: string; startClientX: number; startClientY: number; moved: boolean }
  | { kind: "pinch"; pointerIds: [number, number]; startDistance: number; startMid: Point; startView: ViewTransform };

const CLICK_DELAY_MS = 180;

function prefersReducedMotionNow() {
  return typeof window !== "undefined" && typeof window.matchMedia === "function"
    && window.matchMedia("(prefers-reduced-motion: reduce)").matches;
}

function GraphView({ docs, skills, selectedNodeId, onActivateNode, onBackgroundClick }: {
  docs: DocMeta[];
  skills: Skill[];
  selectedNodeId: string | null;
  onActivateNode: (node: GraphNode) => void;
  onBackgroundClick: () => void;
}) {
  const graphSignature = JSON.stringify([
    docs.map(doc => [doc.path, doc.core ? 1 : 0, doc.size ?? 0, doc.description ?? "", doc.links ?? []]),
    skills.map(skill => [skill.id, skill.name, skill.description ?? "", skill.source ?? ""]),
  ]);
  const graph = useMemo(() => computeGraph(docs, skills), [graphSignature]);
  const layout = useMemo(() => layoutGraph(graph), [graph]);
  const [reduceMotion, setReduceMotion] = useState(prefersReducedMotionNow);
  const [nodes, setNodes] = useState<PositionedNode[]>(() => createGraphMotion(layout, { reducedMotion: prefersReducedMotionNow() }).nodes);
  const [viewport, setViewport] = useState<ViewportSize>({ width: 0, height: 0 });
  const [view, setView] = useState<ViewTransform>(() => fitViewIn(layout.bounds, { width: 640, height: 480 }, GRAPH_INSETS));
  const [hovered, setHovered] = useState<string | null>(null);
  const [focused, setFocused] = useState<string | null>(null);
  const [entered, setEntered] = useState(false);
  const [dragging, setDragging] = useState(false);
  const wrapperRef = useRef<HTMLDivElement | null>(null);
  const svgRef = useRef<SVGSVGElement | null>(null);
  const motionRef = useRef<GraphMotion | null>(null);
  const initializedRef = useRef(false);
  const fittedRef = useRef(false);
  const boundsSigRef = useRef<string | null>(null);
  const nodesRef = useRef(nodes);
  nodesRef.current = nodes;
  const viewRef = useRef(view);
  viewRef.current = view;
  const viewportRef = useRef(viewport);
  viewportRef.current = viewport;
  const pointersRef = useRef(new Map<number, Point>());
  const interactionRef = useRef<PointerInteraction | null>(null);
  const clickTimerRef = useRef<number | null>(null);
  const pendingClickRef = useRef<(() => void) | null>(null);
  const groupByKey = useMemo(() => new Map(layout.groups.map(group => [group.key, group])), [layout.groups]);
  const groupByKeyRef = useRef(groupByKey);
  groupByKeyRef.current = groupByKey;
  const boundsSignature = `${Math.round(layout.bounds.minX)}:${Math.round(layout.bounds.minY)}:${Math.round(layout.bounds.maxX)}:${Math.round(layout.bounds.maxY)}`;
  const renderedViewport = viewport.width > 0 && viewport.height > 0 ? viewport : { width: 640, height: 480 };
  const vbRef = useRef<ViewportSize>(renderedViewport);
  vbRef.current = renderedViewport;

  const clearPendingClick = () => {
    if (clickTimerRef.current !== null) {
      window.clearTimeout(clickTimerRef.current);
      clickTimerRef.current = null;
    }
    pendingClickRef.current = null;
  };
  const scheduleClick = (run: () => void) => {
    clearPendingClick();
    pendingClickRef.current = run;
    clickTimerRef.current = window.setTimeout(() => {
      clickTimerRef.current = null;
      const callback = pendingClickRef.current;
      pendingClickRef.current = null;
      callback?.();
    }, CLICK_DELAY_MS);
  };
  const currentViewport = (rect?: { width: number; height: number }): ViewportSize => {
    const measured = viewportRef.current;
    if (measured.width > 0 && measured.height > 0) return measured;
    return { width: rect?.width || vbRef.current.width, height: rect?.height || vbRef.current.height };
  };

  useEffect(() => {
    const media = window.matchMedia?.("(prefers-reduced-motion: reduce)");
    if (!media) return;
    const update = () => setReduceMotion(media.matches);
    update();
    media.addEventListener?.("change", update);
    return () => media.removeEventListener?.("change", update);
  }, []);

  useEffect(() => {
    const el = wrapperRef.current;
    if (!el) return;
    const measure = () => {
      const width = Math.round(el.clientWidth);
      const height = Math.round(el.clientHeight);
      if (width < 1 || height < 1) return;
      setViewport(previous => previous.width === width && previous.height === height ? previous : { width, height });
    };
    measure();
    if (typeof ResizeObserver === "undefined") return;
    const observer = new ResizeObserver(measure);
    observer.observe(el);
    return () => observer.disconnect();
  }, []);

  useEffect(() => {
    if (viewport.width < 1 || viewport.height < 1) return;
    const boundsChanged = boundsSigRef.current !== boundsSignature;
    if (!fittedRef.current || boundsChanged) {
      fittedRef.current = true;
      boundsSigRef.current = boundsSignature;
      setView(fitViewIn(layout.bounds, viewport, graphInsets(viewport)));
    }
  }, [viewport.width, viewport.height, boundsSignature, layout.bounds]);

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
      const vp = currentViewport(rect);
      const anchor = clientToViewBox(event.clientX, event.clientY, rect, vp);
      const factor = wheelZoomFactor(event.deltaY, event.deltaMode, event.ctrlKey);
      setView(current => zoomAt(current, anchor, factor));
    };
    svg.addEventListener("wheel", onWheel, { passive: false });
    return () => svg.removeEventListener("wheel", onWheel);
  }, []);

  useEffect(() => () => {
    if (clickTimerRef.current !== null) window.clearTimeout(clickTimerRef.current);
  }, []);

  const stopMotion = () => {
    if (motionRef.current?.active) motionRef.current = { ...motionRef.current, active: false };
  };
  const resetView = () => {
    clearPendingClick();
    const settled = settleGraphMotion(createGraphMotion(layout, { reducedMotion: true }));
    motionRef.current = settled;
    setNodes(settled.nodes);
    const rect = svgRef.current?.getBoundingClientRect();
    const vp = currentViewport(rect);
    setView(fitViewIn(layout.bounds, vp, graphInsets(vp)));
    setEntered(true);
  };
  const zoomAround = (factor: number, anchor?: Point) => {
    const rect = svgRef.current?.getBoundingClientRect();
    const vp = currentViewport(rect);
    const point = anchor ?? { x: vp.width / 2, y: vp.height / 2 };
    setView(current => zoomAt(current, point, factor));
  };
  const pointerDown = (event: ReactPointerEvent<SVGSVGElement>) => {
    clearPendingClick();
    const pointerType = (event as ReactPointerEvent<SVGSVGElement> & { pointerType?: string }).pointerType;
    if (pointerType === "mouse" && event.button !== 0) return;
    event.currentTarget.setPointerCapture?.(event.pointerId);
    pointersRef.current.set(event.pointerId, { x: event.clientX, y: event.clientY });
    if (pointersRef.current.size === 2) {
      const pairs = [...pointersRef.current.entries()];
      const rect = event.currentTarget.getBoundingClientRect();
      const vp = currentViewport(rect);
      const first = clientToViewBox(pairs[0]![1].x, pairs[0]![1].y, rect, vp);
      const second = clientToViewBox(pairs[1]![1].x, pairs[1]![1].y, rect, vp);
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
        kind: "node", pointerId: event.pointerId, nodeId,
        startClientX: event.clientX, startClientY: event.clientY, moved: false,
      };
      stopMotion();
      setDragging(true);
      return;
    }
    interactionRef.current = {
      kind: "pan", pointerId: event.pointerId,
      startClientX: event.clientX, startClientY: event.clientY, origin: viewRef.current, moved: false,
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
    const vp = currentViewport(rect);
    if (current.kind === "pinch") {
      const first = pointersRef.current.get(current.pointerIds[0]);
      const second = pointersRef.current.get(current.pointerIds[1]);
      if (!first || !second) return;
      const a = clientToViewBox(first.x, first.y, rect, vp);
      const b = clientToViewBox(second.x, second.y, rect, vp);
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
      setView(panByClientDelta(current.origin, dx, dy, rect, vp));
      return;
    }
    if (current.pointerId !== event.pointerId) return;
    const dx = event.clientX - current.startClientX;
    const dy = event.clientY - current.startClientY;
    if (Math.hypot(dx, dy) > 3) current.moved = true;
    if (!current.moved) return;
    const point = clientToWorld(event.clientX, event.clientY, rect, viewRef.current, vp);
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
    if (cancelled) return;
    if (current.kind === "node" && !current.moved) {
      scheduleClick(() => {
        const node = nodesRef.current.find(item => item.id === current.nodeId);
        if (node) onActivateNode(node);
      });
    } else if (current.kind === "pan" && !current.moved) {
      scheduleClick(() => onBackgroundClick());
    }
  };
  const pointerUp = (event: ReactPointerEvent<SVGSVGElement>) => finishPointer(event, false);
  const pointerCancel = (event: ReactPointerEvent<SVGSVGElement>) => finishPointer(event, true);
  const doubleClick = (event: MouseEvent<SVGSVGElement> & { clientX: number; clientY: number }) => {
    clearPendingClick();
    const svg = svgRef.current;
    if (!svg) return;
    const rect = svg.getBoundingClientRect();
    const vp = currentViewport(rect);
    const anchor = clientToViewBox(event.clientX, event.clientY, rect, vp);
    setView(current => current.k >= 1.6 ? fitViewIn(layout.bounds, vp, graphInsets(vp)) : zoomAt(current, anchor, DOUBLE_CLICK_ZOOM));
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
  const nodeKeyDown = (node: GraphNode) => (event: GraphKeyEvent) => {
    if (event.key === "Enter" || event.key === " ") {
      event.preventDefault();
      event.stopPropagation();
      clearPendingClick();
      onActivateNode(node);
    }
  };

  if (nodes.length === 0) {
    return <div className="memory-graph" ref={wrapperRef}>
      <div className="memory-state">No memory files to show.</div>
    </div>;
  }

  const groupBoxes = displayGroupBoxes(layout.groups, nodes);
  const focusId = hovered ?? focused ?? selectedNodeId;
  const related = new Set<string>();
  if (focusId) {
    related.add(focusId);
    for (const edge of layout.edges) {
      const a = nodes[edge.source]?.id;
      const b = nodes[edge.target]?.id;
      if (a === focusId && b) related.add(b);
      if (b === focusId && a) related.add(a);
    }
  }
  const tipNode = focusId ? nodes.find(node => node.id === focusId) : undefined;
  const showLabels = view.k >= LABEL_MIN_SCALE;
  const scale = Math.max(view.k, 0.05);
  const draggingClass = dragging ? " is-dragging" : "";
  const tipKind = tipNode ? nodeKindLabel(tipNode.kind) : "";
  const visibleLabels = new Set<string>();
  for (const node of nodes) {
    if (showLabels || selectedNodeId === node.id || hovered === node.id || focused === node.id || related.has(node.id)) {
      visibleLabels.add(node.id);
    }
  }
  const labelPriority = new Set<string>();
  for (const id of [hovered, focused, selectedNodeId]) if (id) labelPriority.add(id);
  const titleObstacles = groupBoxes.map(box => {
    const left = view.x + box.x * scale;
    const baseline = view.y + (box.y - 7 / scale) * scale;
    return { left: left - 2, right: left + box.label.length * 6.2 + 6, top: baseline - 10, bottom: baseline + 3 };
  });
  const labelPlacements = placeGraphLabels(nodes, view, visibleLabels, labelPriority, titleObstacles, renderedViewport);
  return <div className="memory-graph" ref={wrapperRef}>
    <svg ref={svgRef} className={`memory-graph-svg${draggingClass}`} role="application"
      aria-label="Memory graph. Drag to pan, scroll or plus and minus to zoom, 0 resets. Use Tab to move between nodes and Enter to open one."
      width="100%" height="100%" viewBox={`0 0 ${renderedViewport.width} ${renderedViewport.height}`} tabIndex={0}
      onPointerDown={pointerDown} onPointerMove={pointerMove} onPointerUp={pointerUp} onPointerCancel={pointerCancel}
      onDoubleClick={doubleClick} onKeyDown={keyDown}>
      <title>Memory graph. Scroll or + / - to zoom, drag to pan, 0 resets.</title>
      <defs>
        <pattern id="rill-memory-dots" width="20" height="20" patternUnits="userSpaceOnUse">
          <circle cx="1" cy="1" r="0.55" fill={GRAPH_COLORS.border2} opacity={0.28} />
        </pattern>
      </defs>
      <rect x="0" y="0" width={renderedViewport.width} height={renderedViewport.height} fill="url(#rill-memory-dots)" />
      <g transform={viewTransformString(view)}>
        <g style={entranceStyle(entered, reduceMotion) as Record<string, unknown>}>
          {groupBoxes.map(box => <g key={box.key} pointerEvents="none" aria-hidden="true">
            <rect x={box.x} y={box.y} width={box.width} height={box.height} rx={2} fill="none"
              stroke={GRAPH_COLORS.border} strokeWidth={1} vectorEffect="non-scaling-stroke" opacity={0.8} />
            <text x={box.x} y={box.y - 7 / scale} fontSize={10 / scale} fontWeight={700} fill={GRAPH_COLORS.text2}
              style={{ textTransform: "uppercase", letterSpacing: "0.06em" }}>{box.label}</text>
          </g>)}
          {layout.edges.map((edge, index) => {
            const a = nodes[edge.source];
            const b = nodes[edge.target];
            if (!a || !b) return null;
            const active = Boolean(focusId && (a.id === focusId || b.id === focusId));
            const dim = Boolean(focusId && !active);
            return <line key={index} x1={a.x} y1={a.y} x2={b.x} y2={b.y}
              stroke={active ? GRAPH_COLORS.selected : GRAPH_COLORS.text2}
              strokeWidth={active ? 1.35 : 0.85} vectorEffect="non-scaling-stroke" strokeLinecap="round"
              opacity={dim ? 0.07 : active ? 0.75 : 0.24} pointerEvents="none" />;
          })}
          {nodes.map(node => {
            const selected = selectedNodeId === node.id;
            const isHover = hovered === node.id;
            const isFocused = focused === node.id;
            const dim = Boolean(focusId && !related.has(node.id));
            const fill = node.kind === "core" ? GRAPH_COLORS.core : node.kind === "skill" ? GRAPH_COLORS.skill : GRAPH_COLORS.external;
            const labelVisible = showLabels || selected || isHover || isFocused || related.has(node.id);
            return <g key={node.id} data-graph-node={node.kind} data-node-id={node.id} transform={`translate(${node.x},${node.y})`}
              className="memory-graph-node" tabIndex={0} role="button" aria-pressed={selected}
              aria-label={`${nodeKindLabel(node.kind)} ${node.label}${node.path ? `, ${node.path}` : ""}${node.kind === "skill" ? `, ${node.description}` : `, ${node.chars.toLocaleString()} characters`}`}
              style={{
                cursor: node.path || node.kind === "skill" ? "pointer" : "default",
                opacity: dim ? 0.38 : 1, transition: "opacity 260ms cubic-bezier(0.22, 1, 0.36, 1)",
              }}
              onMouseEnter={() => setHovered(node.id)}
              onMouseLeave={() => setHovered(current => current === node.id ? null : current)}
              onFocus={() => setFocused(node.id)}
              onBlur={() => setFocused(current => current === node.id ? null : current)}
              onKeyDown={nodeKeyDown(node)}>
              <circle r={node.r + 8 / scale} fill="transparent" pointerEvents="all" aria-hidden="true" />
              {(selected || isFocused) && <circle r={node.r + 5 / scale} fill="none"
                stroke={selected ? GRAPH_COLORS.selected : GRAPH_COLORS.focus}
                strokeWidth={selected ? 3 : 2} vectorEffect="non-scaling-stroke" opacity={selected ? 1 : 0.85}
                pointerEvents="none" aria-hidden="true" />}
              <circle r={node.r} fill={fill} stroke={GRAPH_COLORS.canvas} strokeWidth={1.6} vectorEffect="non-scaling-stroke"
                pointerEvents="none" aria-hidden="true" />
              {labelVisible && <text x={labelPlacements.get(node.id)?.x ?? 0} y={labelPlacements.get(node.id)?.y ?? node.r + 12 / scale}
                textAnchor="middle" fontSize={10.5 / scale}
                fill={GRAPH_COLORS.text} stroke={GRAPH_COLORS.canvas} strokeWidth={4 / scale} vectorEffect="non-scaling-stroke"
                pointerEvents="none" aria-hidden="true"
                style={{ fontWeight: selected ? 600 : 400, paintOrder: "stroke" }}>
                {node.label.length > 24 ? node.label.slice(0, 22) + "…" : node.label}
              </text>}
            </g>;
          })}
        </g>
      </g>
    </svg>
    <div className="memory-graph-legend" data-graph-legend="">
      <div className="memory-legend-col">
        <div className="memory-legend-title">Nodes</div>
        <div className="memory-legend-row"><span className="memory-legend-dot is-core" />Core</div>
        <div className="memory-legend-row"><span className="memory-legend-dot is-external" />External</div>
        <div className="memory-legend-row"><span className="memory-legend-dot is-skill" />Skills</div>
      </div>
      <div className="memory-legend-col">
        <div className="memory-legend-title">File length</div>
        <div className="memory-legend-row"><span className="memory-legend-size is-10" />10k</div>
        <div className="memory-legend-row"><span className="memory-legend-size is-5" />5k</div>
        <div className="memory-legend-row"><span className="memory-legend-size is-0" />0k</div>
      </div>
      <div className="memory-legend-col">
        <div className="memory-legend-title">Map</div>
        <div className="memory-legend-row"><span className="memory-legend-line" />References</div>
        <div className="memory-legend-row"><span className="memory-legend-box" />Groups</div>
      </div>
    </div>
    {tipNode && <div className="memory-graph-tip" role="status">
      <div className="memory-graph-tip-title">{tipNode.label} <span className="memory-graph-tip-meta">· {tipKind}</span></div>
      {tipNode.path && <div className="memory-graph-tip-meta">{tipNode.path} · {tipNode.chars.toLocaleString()} chars</div>}
      {tipNode.description && <div className="memory-graph-tip-desc">{tipNode.description}</div>}
    </div>}
    <div className="memory-graph-controls">
      <button type="button" aria-label="Zoom in" title="Zoom in (+)" onClick={() => zoomAround(1.2)}>+</button>
      <button type="button" aria-label="Zoom out" title="Zoom out (−)" onClick={() => zoomAround(1 / 1.2)}>−</button>
      <button type="button" aria-label="Reset view" title="Reset view (0)" onClick={resetView}>↺</button>
    </div>
  </div>;
}

function Heatmap({ commits }: { commits: GitCommit[] }) {
  const model = useMemo(() => heatmapModel(commits), [commits]);
  const wrapRef = useRef<HTMLDivElement | null>(null);
  const [width, setWidth] = useState(600);
  useEffect(() => {
    const el = wrapRef.current;
    if (!el) return;
    const measure = () => {
      const next = Math.round(el.clientWidth);
      if (next > 0) setWidth(previous => previous === next ? previous : next);
    };
    measure();
    if (typeof ResizeObserver === "undefined") return;
    const observer = new ResizeObserver(measure);
    observer.observe(el);
    return () => observer.disconnect();
  }, []);
  const labelWidth = 26;
  const top = 15;
  const gap = 2;
  const cellWidth = Math.max(4, Math.min(26, Math.floor((width - labelWidth - (model.weeks - 1) * gap) / model.weeks)));
  const cellHeight = cellWidth >= 14 ? Math.min(13, Math.round(cellWidth / 2)) : Math.max(6, Math.round(cellWidth / 2));
  const svgWidth = labelWidth + model.weeks * cellWidth + (model.weeks - 1) * gap;
  const svgHeight = top + 7 * cellHeight + 6 * gap;
  const totalLabel = `${model.total} change${model.total === 1 ? "" : "s"} in the last 6 months`;
  return <div className="memory-heat" ref={wrapRef}>
    <svg width={svgWidth} height={svgHeight} viewBox={`0 0 ${svgWidth} ${svgHeight}`} role="img" aria-label={`Memory activity calendar: ${totalLabel}`}>
      {model.months.map(month => <text key={`${month.column}:${month.label}`}
        x={labelWidth + month.column * (cellWidth + gap)} y={10} fontSize={10}
        fill="var(--semantic-color-text-secondary, GrayText)">{month.label}</text>)}
      {model.weekdays.map(weekday => <text key={weekday.label} x={0}
        y={top + weekday.row * (cellHeight + gap) + cellHeight - 1} fontSize={9.5}
        fill="var(--semantic-color-text-secondary, GrayText)">{weekday.label}</text>)}
      {model.columns.map((column, columnIndex) => column.map((cell, rowIndex) => {
        const labelDate = cell.date.toLocaleDateString([], { weekday: "short", year: "numeric", month: "short", day: "numeric" });
        return <rect key={cell.dayKey} className={`memory-heat-cell is-${cell.level}`}
          x={labelWidth + columnIndex * (cellWidth + gap)} y={top + rowIndex * (cellHeight + gap)}
          width={cellWidth} height={cellHeight} rx={Math.min(2, cellWidth / 4)}
          style={{ fill: HEAT_FILLS[cell.level] }}>
          <title>{`${labelDate}: ${cell.count} change${cell.count === 1 ? "" : "s"}`}</title>
        </rect>;
      }))}
    </svg>
    <div className="memory-heat-foot">
      <span>{totalLabel}</span>
      <span className="memory-heat-legend">Less
        {[0, 1, 2, 3, 4].map(level => <span key={level} className="memory-heat-swatch" style={{ background: HEAT_FILLS[level] }} />)}
        More
      </span>
    </div>
  </div>;
}

function CommitTimeline({ commits, selectedSha, onSelect, emptyText }: {
  commits: GitCommit[];
  selectedSha: string | null;
  onSelect: (sha: string) => void;
  emptyText: string;
}) {
  if (commits.length === 0) return <div className="memory-state memory-state-small">{emptyText}</div>;
  return <div className="memory-timeline" aria-label="Memory commits">
    {commits.map(commit => {
      const active = selectedSha === commit.sha;
      return <button key={commit.sha} type="button" className={`memory-timeline-row${active ? " is-active" : ""}`}
        aria-current={active ? "true" : undefined} title={`${commit.subject} · ${fullTime(commit.at)} · ${commit.sha.slice(0, 12)}`}
        onClick={() => onSelect(commit.sha)}>
        <span className="memory-timeline-dot" aria-hidden="true" />
        <span className="memory-timeline-main">
          <span className="memory-timeline-subject">{commit.subject || "(no subject)"}</span>
          <span className="memory-timeline-time">{relativeTime(commit.at)}</span>
        </span>
      </button>;
    })}
  </div>;
}

function DiffFileCard({ file }: { file: GitFile }) {
  const [open, setOpen] = useState(true);
  const [expanded, setExpanded] = useState<Set<number>>(new Set());
  const model = useMemo(() => diffModel(file.before, file.after, { expanded }), [file.before, file.after, expanded]);
  const statusLabel = file.status === "A" ? "added" : file.status === "D" ? "deleted" : file.status === "R" ? "renamed" : file.status === "M" ? "modified" : file.status;
  const expandFold = (start: number) => {
    setExpanded(previous => {
      const next = new Set(previous);
      next.add(start);
      return next;
    });
  };
  return <div className="memory-diff-file">
    <button type="button" className="memory-diff-file-head" aria-expanded={open} onClick={() => setOpen(value => !value)}>
      <span className="memory-diff-chevron" aria-hidden="true">{open ? "▾" : "▸"}</span>
      <span className="memory-diff-path">{file.path}</span>
      <span className="memory-diff-status">{statusLabel}</span>
      <span className="memory-diff-stats">
        <span className="is-add">+{model.additions}</span>
        <span className="is-del">−{model.deletions}</span>
      </span>
    </button>
    {open && <div className="memory-diff-lines" role="group" aria-label={`Diff for ${file.path}`}>
      {model.rows.length === 0 && <div className="memory-diff-note">No text changes.</div>}
      {model.rows.map(row => {
        if (row.kind === "fold") {
          return <button key={row.key} type="button" className="memory-diff-fold"
            aria-label={`Show ${row.count} unmodified line${row.count === 1 ? "" : "s"}`} onClick={() => expandFold(row.start)}>
            ⋯ {row.count} unmodified line{row.count === 1 ? "" : "s"}
          </button>;
        }
        if (row.kind === "truncated") {
          return <div key={row.key} className="memory-diff-note">… {row.count} more line{row.count === 1 ? "" : "s"} not shown</div>;
        }
        const line = row.line;
        return <div key={row.key} className={`memory-diff-line is-${line.type}`}>
          <span className="memory-diff-num">{line.oldLine ?? ""}</span>
          <span className="memory-diff-num">{line.newLine ?? ""}</span>
          <span className="memory-diff-sign" aria-hidden="true">{line.type === "add" ? "+" : line.type === "remove" ? "−" : " "}</span>
          <span className="memory-diff-text">{line.text || " "}</span>
        </div>;
      })}
    </div>}
  </div>;
}

function CommitDiffPanel({ detail, pathFilter, loading, error, onRetry, emptyText, restore }: {
  detail: GitCommit | null;
  pathFilter?: string;
  loading: boolean;
  error: string;
  onRetry: () => void;
  emptyText: string;
  restore?: { onRestore: (side: "before" | "after") => void; restoring: boolean };
}) {
  const [copyState, setCopyState] = useState<"idle" | "copied" | "failed">("idle");
  if (loading && !detail) return <div className="memory-state memory-state-small">Loading diff…</div>;
  if (error && !detail) return <div className="memory-state memory-state-small is-error">
    <span>{error}</span>
    <button type="button" className="memory-btn" onClick={onRetry}>Retry</button>
  </div>;
  if (!detail) return <div className="memory-state memory-state-small">{emptyText}</div>;
  const files = pathFilter ? detail.files.filter(file => file.path === pathFilter) : detail.files;
  const origin = originOf(detail);
  const copy = async () => {
    try {
      await copyText(detail.sha);
      setCopyState("copied");
    } catch {
      setCopyState("failed");
    }
  };
  return <div className="memory-commit-diff">
    <div className="memory-commit-head">
      <div className="memory-commit-title-row">
        <div className="memory-commit-subject">{detail.subject}</div>
        {restore && <div className="memory-commit-restore">
          <button type="button" className="memory-btn" disabled={restore.restoring} title="Restore the version before this commit" onClick={() => restore.onRestore("before")}>Undo this change</button>
          <button type="button" className="memory-btn" disabled={restore.restoring} title="Restore the version this commit saved" onClick={() => restore.onRestore("after")}>Restore this version</button>
        </div>}
      </div>
      <div className="memory-commit-meta-row">
        <span className="memory-commit-author"><span className="memory-avatar" aria-hidden="true">{origin === "Owner" ? "O" : "R"}</span>{origin}</span>
        <span title={fullTime(detail.at)}>{relativeTime(detail.at)}</span>
        <span className="memory-commit-sha" title={detail.sha}>{detail.sha.slice(0, 12)}</span>
        <button type="button" className="memory-icon-btn memory-copy-btn" aria-label="Copy commit SHA" title={`Copy commit SHA ${detail.sha}`} onClick={copy}>
          <svg aria-hidden="true" width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
            <rect x="9" y="9" width="11" height="11" rx="2" />
            <path d="M5 15V6a2 2 0 0 1 2-2h9" />
          </svg>
        </button>
        {copyState === "copied" && <span className="memory-copy-note" role="status">Copied</span>}
        {copyState === "failed" && <span className="memory-copy-note" role="status">Copy failed</span>}
      </div>
    </div>
    <div className="memory-commit-body">
      {loading && <div className="memory-search-note">Loading…</div>}
      {files.length === 0 && <div className="memory-state memory-state-small">No file changes for this view.</div>}
      {files.map(file => <DiffFileCard key={`${detail.sha}:${file.path}`} file={file} />)}
    </div>
  </div>;
}

function FilesPane({ docs, selectedPath, onSelectDoc, search, onSearchChange, searchPaths, searchLoading, searchError }: {
  docs: DocMeta[];
  selectedPath: string | null;
  onSelectDoc: (path: string) => void;
  search: string;
  onSearchChange: (value: string) => void;
  searchPaths: Set<string> | null;
  searchLoading: boolean;
  searchError: string;
}) {
  const [tab, setTab] = useState<"core" | "external">("core");
  const [expandedDirs, setExpandedDirs] = useState<Record<string, boolean>>({});
  const coreDocs = useMemo(() => docs.filter(doc => doc.core)
    .sort((a, b) => a.path.localeCompare(b.path, undefined, { sensitivity: "base" })), [docs]);
  const externalDocs = useMemo(() => docs.filter(doc => !doc.core), [docs]);
  const externalTree = useMemo(() => buildFileTree(externalDocs), [externalDocs]);
  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    if (!q) return null;
    if (searchPaths) return searchPaths;
    return new Set(docs.filter(doc => [doc.title, doc.description, doc.path, doc.legacy?.id ?? ""].join(" ").toLowerCase().includes(q)).map(doc => doc.path));
  }, [docs, search, searchPaths]);
  const displayCore = filtered ? coreDocs.filter(doc => filtered.has(doc.path)) : coreDocs;
  const displayTree = filtered ? filterFileTree(externalTree, filtered) : externalTree;
  const externalCount = filtered ? externalDocs.filter(doc => filtered.has(doc.path)).length : externalDocs.length;

  useEffect(() => {
    if (!search.trim() || tab !== "core") return;
    const coreHit = displayCore.length > 0;
    const externalHit = externalTree.some(node => filtered ? filterFileTree([node], filtered).length > 0 : true);
    if (!coreHit && externalHit) setTab("external");
  }, [search, tab, displayCore.length, externalTree, filtered]);

  const renderTree = (nodes: FileTreeNode[], depth: number): ReactNode => nodes.map(node => {
    if (node.kind === "dir") {
      const open = expandedDirs[node.path] ?? true;
      const count = filtered ? filterFileTree(node.children, filtered).reduce((sum, child) => sum + (child.kind === "file" ? 1 : 0), 0) : undefined;
      return <div key={`dir:${node.path}`}>
        <button type="button" className="memory-tree-row is-dir" style={{ paddingLeft: 4 + depth * 13 }}
          aria-expanded={open} onClick={() => setExpandedDirs(previous => ({ ...previous, [node.path]: !open }))}>
          <span className="memory-tree-chevron" aria-hidden="true">{open ? "▾" : "▸"}</span>
          <span className="memory-tree-name">{node.name}</span>
          {count !== undefined && <span className="memory-tree-count">{count}</span>}
        </button>
        {open && <div className="memory-tree">{renderTree(node.children, depth + 1)}</div>}
      </div>;
    }
    const active = selectedPath === node.path;
    return <button key={`file:${node.path}`} type="button" data-file-row={node.path}
      className={`memory-tree-row${active ? " is-selected" : ""}`} style={{ paddingLeft: 16 + depth * 13 }}
      aria-pressed={active} title={`${node.path}${node.doc.description ? ` · ${node.doc.description}` : ""}`}
      onClick={() => onSelectDoc(node.path)}>
      <span className="memory-tree-name">{fileName(node.path)}</span>
    </button>;
  });

  return <div className="memory-files">
    <div className="memory-files-tabs" role="tablist" aria-label="Memory files">
      <button type="button" role="tab" aria-selected={tab === "core"} onClick={() => setTab("core")}>Core ({coreDocs.length})</button>
      <button type="button" role="tab" aria-selected={tab === "external"} onClick={() => setTab("external")}>External ({externalDocs.length})</button>
    </div>
    <div className="memory-files-search">
      <input className="memory-input" aria-label="Search memory files" placeholder="Search memory" value={search}
        onChange={(event: ChangeEvent<HTMLInputElement>) => onSearchChange(event.target.value)} />
      {searchLoading && <span className="memory-search-note">Searching…</span>}
      {searchError && <span className="memory-search-note is-error" role="alert">{searchError}</span>}
    </div>
    <div className="memory-files-list">
      {tab === "core" ? <div className="memory-core-list">
        {displayCore.length === 0 && <div className="memory-state memory-state-small">No core file matches this search.</div>}
        {displayCore.map(doc => {
          const active = selectedPath === doc.path;
          return <button key={doc.path} type="button" data-file-row={doc.path}
            className={`memory-core-card${active ? " is-selected" : ""}`} aria-pressed={active}
            title={`${doc.path}${doc.description ? ` · ${doc.description}` : ""}`} onClick={() => onSelectDoc(doc.path)}>
            <span className="memory-core-name">{fileName(doc.path)}</span>
            <span className="memory-core-desc">{doc.description || "No description"}</span>
          </button>;
        })}
      </div> : <div className="memory-tree">
        {displayTree.length === 0 && <div className="memory-state memory-state-small">{search.trim() ? "No external memory matches this search." : "No external memory files yet."}</div>}
        {renderTree(displayTree, 0)}
      </div>}
    </div>
  </div>;
}

function OverviewPane({ commits, commitsReady, refreshing, onRefresh, selectedSha, detail, loading, error, onSelectCommit, onRetryCommit, narrow, onBack }: {
  commits: GitCommit[];
  commitsReady: boolean;
  refreshing: boolean;
  onRefresh: () => void;
  selectedSha: string | null;
  detail: GitCommit | null;
  loading: boolean;
  error: string;
  onSelectCommit: (sha: string) => void;
  onRetryCommit: () => void;
  narrow: boolean;
  onBack: () => void;
}) {
  return <div className="memory-right-content memory-overview">
    <header className="memory-right-head">
      <div style={{ display: "flex", alignItems: "center", gap: 6, minWidth: 0 }}>
        {narrow && <button type="button" className="memory-icon-btn" aria-label="Back to memory view" title="Back" onClick={onBack}>←</button>}
        <div className="memory-right-title">Recent memory changes</div>
      </div>
      <div className="memory-right-tools">
        <span className="memory-tip">
          <button type="button" className="memory-icon-btn" aria-label="About recent memory changes" aria-describedby="memory-changes-help">i</button>
          <span className="memory-tip-bubble" id="memory-changes-help" role="tooltip">
            Memory changes are real Git commits. The calendar counts commits from the last 6 months (26 weeks) in your local time.
          </span>
        </span>
        <button type="button" className={`memory-icon-btn memory-refresh-btn${refreshing ? " is-spinning" : ""}`}
          aria-label="Refresh memory changes" title="Refresh memory changes" disabled={refreshing} onClick={onRefresh}>↻</button>
      </div>
    </header>
    <div className="memory-heat-section">
      <Heatmap commits={commits} />
    </div>
    {commitsReady && commits.length === 0 ? <div className="memory-state memory-empty-history">
      No memory changes yet. Each saved memory edit creates a real Git commit.
    </div> : <div className="memory-split">
      <div className="memory-timeline-pane">
        <CommitTimeline commits={commits} selectedSha={selectedSha} onSelect={onSelectCommit} emptyText="Loading memory changes…" />
      </div>
      <div className="memory-diff-pane">
        <CommitDiffPanel key={detail?.sha ?? selectedSha ?? "empty"} detail={detail} loading={loading} error={error}
          onRetry={onRetryCommit} emptyText={commits.length === 0 ? "No memory changes yet." : "Choose a commit to see its diff."} />
      </div>
    </div>}
  </div>;
}

function SkillDetail({ skill, skillId, narrow, onBack }: {
  skill: Skill | undefined;
  skillId: string;
  narrow: boolean;
  onBack: () => void;
}) {
  const fallbackName = skillId.split("/").slice(-2, -1)[0] ?? "Skill";
  return <div className="memory-right-content">
    <header className="memory-doc-head">
      {narrow && <button type="button" className="memory-icon-btn" aria-label="Back to memory view" title="Back" onClick={onBack}>←</button>}
      <div className="memory-doc-title-wrap">
        <div className="memory-doc-title">{skill?.name ?? fallbackName}</div>
        <div className="memory-doc-sub"><span>Skill · read-only</span></div>
      </div>
    </header>
    <div className="memory-skill-body">
      {!skill ? <div className="memory-state">This Skill is no longer available.</div> : <div className="memory-skill-card">
        <span className="memory-skill-badge">Read-only Skill</span>
        <dl className="memory-skill-fields">
          <div className="memory-skill-field"><dt>Name</dt><dd>{skill.name}</dd></div>
          <div className="memory-skill-field"><dt>Source</dt><dd>{skill.source || "unknown"}</dd></div>
          <div className="memory-skill-field"><dt>Description</dt><dd>{skill.description || "No description provided."}</dd></div>
        </dl>
        <p className="memory-skill-note">
          Skills are discovered references, not editable memory files. Rill shows their name, source and description; Skill file content is not exposed or edited here.
        </p>
      </div>}
    </div>
  </div>;
}

type DocPaneProps = {
  narrow: boolean;
  path: string;
  meta: DocMeta | undefined;
  detail: DocFull | null;
  loading: boolean;
  error: string;
  onRetry: () => void;
  onBack: () => void;
  pane: "memory" | "history";
  onSwitchPane: (pane: "memory" | "history") => void;
  editing: boolean;
  draftTitle: string;
  draftDescription: string;
  draftContent: string;
  onDraftTitle: (value: string) => void;
  onDraftDescription: (value: string) => void;
  onDraftContent: (value: string) => void;
  dirty: boolean;
  saving: boolean;
  editError: string;
  onBeginEdit: () => void;
  onCancelEdit: () => void;
  onResetDraft: () => void;
  onSave: () => void;
  canRename: boolean;
  canDelete: boolean;
  actionDisabled: boolean;
  onRename: () => void;
  onDelete: () => void;
  onLinkClick: (event: MouseEvent<HTMLDivElement>) => void;
  fileCommits: GitCommit[];
  fileHistoryLoading: boolean;
  fileHistoryError: string;
  onRetryHistory: () => void;
  fileCommitSha: string | null;
  fileCommitDetail: GitCommit | null;
  fileCommitLoading: boolean;
  fileCommitError: string;
  onSelectFileCommit: (sha: string) => void;
  onRetryFileCommit: () => void;
  restoring: boolean;
  historyActionError: string;
  onRestore: (side: "before" | "after") => void;
};

function DocPane(props: DocPaneProps) {
  const { narrow, path, meta, detail, loading, error, onRetry, onBack, pane, onSwitchPane, editing, dirty, saving, editError } = props;
  const [menuOpen, setMenuOpen] = useState(false);
  const menuRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    setMenuOpen(false);
  }, [path, editing, pane]);

  useEffect(() => {
    if (!menuOpen) return;
    const onDown = (event: globalThis.PointerEvent) => {
      const root = menuRef.current;
      if (root && event.target instanceof Node && !root.contains(event.target)) setMenuOpen(false);
    };
    const onKey = (event: globalThis.KeyboardEvent) => { if (event.key === "Escape") setMenuOpen(false); };
    document.addEventListener("pointerdown", onDown);
    window.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("pointerdown", onDown);
      window.removeEventListener("keydown", onKey);
    };
  }, [menuOpen]);

  const displayPath = detail?.path ?? path;
  const description = detail?.description ?? meta?.description ?? "";
  const charCount = detail ? detail.content.length : (meta?.size ?? 0);
  const rootFile = isRootPath(path);
  const indexFile = isIndexPath(path);
  const renameDisabled = !props.canRename || props.actionDisabled;
  const deleteDisabled = !props.canDelete || props.actionDisabled;
  const renameTitle = rootFile ? "Root memory files cannot be renamed; edit them instead."
    : indexFile ? "Directory indexes cannot be renamed; rename the folder's files instead."
      : props.actionDisabled ? "Wait for the current action to finish." : "Rename this memory file";
  const deleteTitle = rootFile ? "Root memory files must stay; edit them instead."
    : indexFile ? "Directory indexes are regenerated automatically; delete the folder's files instead."
      : props.actionDisabled ? "Wait for the current action to finish." : "Delete this memory file";

  return <div className="memory-right-content">
    <header className="memory-doc-head">
      {narrow && <button type="button" className="memory-icon-btn" aria-label="Back to memory view" title="Back" onClick={onBack}>←</button>}
      <div className="memory-doc-title-wrap">
        <div className="memory-doc-title" title={`${displayPath}${detail ? ` · v${detail.version}` : ""}`}>{docTitle(displayPath)}</div>
        <div className="memory-doc-sub">
          <span className="memory-doc-chars">{charCount.toLocaleString()} chars</span>
          {description && <span className="memory-doc-desc" title={description}>{description}</span>}
        </div>
      </div>
      <div className="memory-doc-tools">
        <div className="memory-seg" role="tablist" aria-label="Memory detail view">
          <button type="button" role="tab" aria-selected={pane === "memory"} disabled={editing}
            onClick={() => onSwitchPane("memory")}>Memory</button>
          <button type="button" role="tab" aria-selected={pane === "history"} disabled={editing}
            onClick={() => onSwitchPane("history")}>History</button>
        </div>
        <div className="memory-menu-wrap" ref={menuRef}>
          <button type="button" className="memory-icon-btn" aria-label="More file actions" aria-haspopup="menu" aria-expanded={menuOpen}
            title="More file actions" disabled={!detail || loading || Boolean(error)} onClick={() => setMenuOpen(value => !value)}>⋯</button>
          {menuOpen && <div className="memory-menu" role="menu">
            <button type="button" role="menuitem" disabled={renameDisabled} title={renameTitle}
              onClick={() => { setMenuOpen(false); props.onRename(); }}>Rename…</button>
            <button type="button" role="menuitem" className="is-danger" disabled={deleteDisabled} title={deleteTitle}
              onClick={() => { setMenuOpen(false); props.onDelete(); }}>Delete…</button>
          </div>}
        </div>
      </div>
    </header>
    {pane === "memory" && (editing ? <div className="memory-editor">
      {!rootFile && !indexFile && <div className="memory-edit-fields">
        <label className="memory-edit-field">Name
          <input className="memory-input" aria-label="Memory name" value={props.draftTitle}
            onChange={(event: ChangeEvent<HTMLInputElement>) => props.onDraftTitle(event.target.value)} />
        </label>
        <label className="memory-edit-field">Description
          <input className="memory-input" aria-label="Memory description" value={props.draftDescription}
            onChange={(event: ChangeEvent<HTMLInputElement>) => props.onDraftDescription(event.target.value)} />
        </label>
      </div>}
      <div className="memory-edit-textarea-wrap">
        <textarea className="memory-edit-textarea" aria-label="Memory content" value={props.draftContent} spellCheck={false}
          onChange={(event: ChangeEvent<HTMLTextAreaElement>) => props.onDraftContent(event.target.value)} />
      </div>
      {editError && <div className="memory-edit-error" role="alert">
        <div className="memory-edit-error-inline"><ErrorLine text={editError} /><span>Your draft is still here.</span></div>
      </div>}
      <div className="memory-edit-bar">
        <span className="memory-edit-hint">Ctrl+S to save · Esc to cancel</span>
        <div className="memory-edit-buttons">
          <button type="button" className="memory-btn" disabled={saving} onClick={props.onCancelEdit}>Cancel</button>
          <button type="button" className="memory-btn" disabled={!dirty || saving} onClick={props.onResetDraft}>Reset</button>
          <button type="button" className="memory-btn memory-primary-btn" disabled={!dirty || saving} onClick={props.onSave}>
            {saving ? "Saving…" : "Save"}
          </button>
        </div>
      </div>
    </div> : error ? <div className="memory-state is-error">
      <span>{error}</span>
      <button type="button" className="memory-btn" onClick={onRetry}>Retry</button>
    </div> : !detail ? <div className="memory-state">{loading ? "Loading memory file…" : "Select a memory file to read it."}</div> : <>
      <div className="memory-doc-body">
        <div className="memory-markdown" onClick={props.onLinkClick}><Markdown text={detail.content} components={memoryMarkdownComponents} /></div>
      </div>
      <button type="button" className="memory-edit-fab" aria-label="Edit memory (Ctrl+E)" onClick={props.onBeginEdit}>Edit (Ctrl+E)</button>
    </>)}
    {pane === "history" && <div className="memory-history-body">
      <div className="memory-history-note">
        History uses the memory Git repository. Undo restores the version before the selected commit; Restore uses that commit's version. Forgotten topics stay blocked and are skipped.
      </div>
      {props.fileHistoryError && props.fileCommits.length === 0 ? <div className="memory-state is-error">
        <span>{props.fileHistoryError}</span>
        <button type="button" className="memory-btn" onClick={props.onRetryHistory}>Retry</button>
      </div> : <div className="memory-split">
        <div className="memory-timeline-pane">
          {props.fileHistoryLoading && props.fileCommits.length === 0
            ? <div className="memory-state memory-state-small">Loading history…</div>
            : <CommitTimeline commits={props.fileCommits} selectedSha={props.fileCommitSha} onSelect={props.onSelectFileCommit}
              emptyText={props.fileHistoryLoading ? "Loading history…" : "No Git history for this file yet."} />}
        </div>
        <div className="memory-diff-pane">
          {props.historyActionError && <div className="memory-inline-error" role="alert"><ErrorLine text={props.historyActionError} /></div>}
          <CommitDiffPanel key={props.fileCommitDetail?.sha ?? props.fileCommitSha ?? "empty"}
            detail={props.fileCommitDetail} pathFilter={path} loading={props.fileCommitLoading}
            error={props.fileCommitError} onRetry={props.onRetryFileCommit}
            emptyText={props.fileCommits.length === 0 ? "No file history to show." : "Choose a commit to see its diff and restore controls."}
            restore={{ onRestore: props.onRestore, restoring: props.restoring }} />
        </div>
      </div>}
    </div>}
  </div>;
}

function MemoryPage() {
  const hold = useHeld(memory, {}, []);
  const action = useAction();
  const narrow = useNarrowViewport();
  useEffect(() => { installMemoryStyles(); }, []);
  const [mode, setMode] = useState<"graph" | "files">("graph");
  const [selection, setSelection] = useState<Selection>(null);
  const [mobileDetail, setMobileDetail] = useState(false);
  const [pane, setPane] = useState<"memory" | "history">("memory");
  const [docs, setDocs] = useState<DocMeta[]>([]);
  const [skills, setSkills] = useState<Skill[]>([]);
  const [gitStatus, setGitStatus] = useState<GitStatus | null>(null);
  const [commits, setCommits] = useState<GitCommit[]>([]);
  const [status, setStatus] = useState<Status | null>(null);
  const [paused, setPaused] = useState(false);
  const [loaded, setLoaded] = useState(false);
  const [pageError, setPageError] = useState("");
  const [notice, setNotice] = useState("");
  const [search, setSearch] = useState("");
  const [searchPaths, setSearchPaths] = useState<Set<string> | null>(null);
  const [searchLoading, setSearchLoading] = useState(false);
  const [searchError, setSearchError] = useState("");
  const [detail, setDetail] = useState<{ doc: DocFull } | null>(null);
  const [detailLoading, setDetailLoading] = useState(false);
  const [detailError, setDetailError] = useState("");
  const [editing, setEditing] = useState(false);
  const [draftTitle, setDraftTitle] = useState("");
  const [draftDescription, setDraftDescription] = useState("");
  const [draftContent, setDraftContent] = useState("");
  const [saving, setSaving] = useState(false);
  const [editError, setEditError] = useState("");
  const [saveDialog, setSaveDialog] = useState<"exit" | "navigate" | null>(null);
  const [dialogError, setDialogError] = useState("");
  const [dialogSaving, setDialogSaving] = useState(false);
  const [renameOpen, setRenameOpen] = useState(false);
  const [renameDraft, setRenameDraft] = useState("");
  const [renameError, setRenameError] = useState("");
  const [renaming, setRenaming] = useState(false);
  const [deleteOpen, setDeleteOpen] = useState(false);
  const [deleteError, setDeleteError] = useState("");
  const [deleting, setDeleting] = useState(false);
  const [manageOpen, setManageOpen] = useState(false);
  const [manageBusy, setManageBusy] = useState("");
  const [manageError, setManageError] = useState("");
  const [manageNotice, setManageNotice] = useState("");
  const [backupText, setBackupText] = useState("");
  const [remoteDraft, setRemoteDraft] = useState("");
  const [overviewSha, setOverviewSha] = useState<string | null>(null);
  const [overviewDetail, setOverviewDetail] = useState<GitCommit | null>(null);
  const [overviewLoading, setOverviewLoading] = useState(false);
  const [overviewError, setOverviewError] = useState("");
  const [refreshing, setRefreshing] = useState(false);
  const [fileCommits, setFileCommits] = useState<GitCommit[]>([]);
  const [fileHistoryLoading, setFileHistoryLoading] = useState(false);
  const [fileHistoryError, setFileHistoryError] = useState("");
  const [fileCommitSha, setFileCommitSha] = useState<string | null>(null);
  const [fileCommitDetail, setFileCommitDetail] = useState<GitCommit | null>(null);
  const [fileCommitLoading, setFileCommitLoading] = useState(false);
  const [fileCommitError, setFileCommitError] = useState("");
  const [restoring, setRestoring] = useState(false);
  const [historyActionError, setHistoryActionError] = useState("");
  const [splitRatio, setSplitRatio] = useState(0.5);
  const [workspaceWidth, setWorkspaceWidth] = useState(0);
  const [resizing, setResizing] = useState(false);
  const workspaceRef = useRef<HTMLDivElement | null>(null);
  const dragRef = useRef<{ pointerId: number; startX: number; startLeft: number; containerWidth: number } | null>(null);
  const pendingNavigationRef = useRef<(() => void) | null>(null);

  const selectionRef = useRef<Selection>(null);
  const detailRef = useRef<{ doc: DocFull } | null>(null);
  const docsRef = useRef<DocMeta[]>([]);
  const commitsRef = useRef<GitCommit[]>([]);
  const editingRef = useRef(false);
  const dirtyRef = useRef(false);
  const paneRef = useRef<"memory" | "history">("memory");
  const pausedRef = useRef(false);
  const overviewShaRef = useRef<string | null>(null);
  const overviewLoadingRef = useRef(false);
  const fileCommitShaRef = useRef<string | null>(null);
  const fileCommitDetailRef = useRef<GitCommit | null>(null);
  const fileCommitLoadingRef = useRef(false);
  const saveDialogRef = useRef<"exit" | "navigate" | null>(null);
  const renameOpenRef = useRef(false);
  const deleteOpenRef = useRef(false);
  const manageOpenRef = useRef(false);
  const dialogSavingRef = useRef(false);
  const savingRef = useRef(false);
  const refreshingRef = useRef(false);
  const renamingRef = useRef(false);
  const deletingRef = useRef(false);
  const restoringRef = useRef(false);
  const manageBusyRef = useRef(false);
  const initialLoadingRef = useRef(false);
  const openSeqRef = useRef(0);
  const refreshSeqRef = useRef(0);
  const searchSeqRef = useRef(0);
  const overviewSeqRef = useRef(0);
  const overviewAutoSignatureRef = useRef("");
  const historySeqRef = useRef(0);
  const fileCommitSeqRef = useRef(0);
  const saveRef = useRef<() => void>(() => {});
  const cancelEditRef = useRef<() => void>(() => {});
  const beginEditRef = useRef<() => void>(() => {});
  const dialogSaveRef = useRef<() => void>(() => {});
  const dialogCancelRef = useRef<() => void>(() => {});

  selectionRef.current = selection;
  detailRef.current = detail;
  docsRef.current = docs;
  commitsRef.current = commits;
  editingRef.current = editing;
  pausedRef.current = paused;
  paneRef.current = pane;
  overviewShaRef.current = overviewSha;
  overviewLoadingRef.current = overviewLoading;
  fileCommitShaRef.current = fileCommitSha;
  fileCommitDetailRef.current = fileCommitDetail;
  fileCommitLoadingRef.current = fileCommitLoading;
  saveDialogRef.current = saveDialog;
  renameOpenRef.current = renameOpen;
  deleteOpenRef.current = deleteOpen;
  manageOpenRef.current = manageOpen;
  dialogSavingRef.current = dialogSaving;
  refreshingRef.current = refreshing;
  const dirty = editing && detail !== null
    && (draftContent !== detail.doc.content || draftTitle !== detail.doc.title || draftDescription !== detail.doc.description);
  dirtyRef.current = dirty;

  const call = async (ctx: any, actionName: string, fields: Partial<Args> = {}): Promise<any> => {
    if (hold.kind !== "ready") throw Error("Memory is not ready yet.");
    return JSON.parse(await hold.held.plain.manage({ ...EMPTY_ARGS, action: actionName, ...fields }, ctx));
  };
  const runLatest = (fn: (ctx: any) => Promise<any>): Promise<ActionOutcome> => {
    const extended = action as unknown as {
      run: (callback: (ctx: any) => Promise<any>) => Promise<ActionOutcome>;
      overlap?: (callback: (ctx: any) => Promise<any>) => Promise<ActionOutcome>;
    };
    return typeof extended.overlap === "function" ? extended.overlap(fn) : extended.run(fn);
  };
  const actionBusy = () => savingRef.current || renamingRef.current || deletingRef.current
    || restoringRef.current || manageBusyRef.current;

  const resetFileHistoryState = () => {
    historySeqRef.current++;
    fileCommitSeqRef.current++;
    setFileCommits([]);
    setFileHistoryLoading(false);
    setFileHistoryError("");
    setFileCommitSha(null);
    setFileCommitDetail(null);
    setFileCommitLoading(false);
    setFileCommitError("");
    setHistoryActionError("");
  };
  const resetOverviewState = () => {
    overviewSeqRef.current++;
    setOverviewSha(null);
    setOverviewDetail(null);
    setOverviewLoading(false);
    setOverviewError("");
    overviewAutoSignatureRef.current = "";
  };
  const clearSelectionToOverview = (message: string) => {
    openSeqRef.current++;
    selectionRef.current = null;
    setSelection(null);
    setDetail(null);
    setDetailLoading(false);
    setDetailError("");
    setEditing(false);
    setPane("memory");
    paneRef.current = "memory";
    setMobileDetail(false);
    resetFileHistoryState();
    resetOverviewState();
    if (message) setNotice(message);
  };

  const loadDoc = (path: string, options: { keepCurrent?: boolean } = {}) => {
    if (hold.kind !== "ready") return;
    const seq = ++openSeqRef.current;
    if (!options.keepCurrent) setDetail(null);
    setDetailLoading(true);
    setDetailError("");
    void runLatest(async (ctx) => {
      try {
        const data = await call(ctx, "file", { path });
        if (seq !== openSeqRef.current) return;
        const current = selectionRef.current;
        if (current?.kind !== "doc" || current.path !== path) return;
        if (!data?.doc) throw Error("Memory file not found");
        setDetail({ doc: data.doc });
        setDetailLoading(false);
        setDetailError("");
      } catch (error) {
        if (seq !== openSeqRef.current) return;
        const current = selectionRef.current;
        if (current?.kind !== "doc" || current.path !== path) return;
        const message = errorMessage(error);
        setDetailLoading(false);
        if (/not found/iu.test(message)) {
          clearSelectionToOverview("That memory file is no longer available. Returned to Recent memory changes.");
        } else if (options.keepCurrent && detailRef.current?.doc.path === path) {
          setPageError(message);
        } else {
          setDetail(null);
          setDetailError(message);
        }
      }
    });
  };

  const applyNavigation = (next: Selection) => {
    openSeqRef.current++;
    selectionRef.current = next;
    setSelection(next);
    setEditing(false);
    setEditError("");
    setSaveDialog(null);
    setDialogError("");
    setRenameOpen(false);
    setDeleteOpen(false);
    setPane("memory");
    paneRef.current = "memory";
    setDetail(null);
    setDetailError("");
    setDetailLoading(false);
    setNotice("");
    resetFileHistoryState();
    resetOverviewState();
    if (narrow) setMobileDetail(next !== null);
    if (next?.kind === "doc") loadDoc(next.path);
  };

  const refreshAll = async (): Promise<{ commits: GitCommit[] } | null> => {
    if (hold.kind !== "ready") return null;
    const seq = ++refreshSeqRef.current;
    let latestCommits: GitCommit[] | null = null;
    const outcome = await runLatest(async (ctx) => {
      try {
        const data = await call(ctx, "files");
        const state = await call(ctx, "status");
        if (seq !== refreshSeqRef.current) return null;
        const nextDocs: DocMeta[] = data.docs ?? [];
        const nextSkills: Skill[] = data.skills ?? [];
        const nextCommits: GitCommit[] = data.commits ?? [];
        latestCommits = nextCommits;
        setDocs(nextDocs);
        setSkills(nextSkills);
        setCommits(nextCommits);
        setGitStatus(state?.git ?? data.git ?? null);
        setPaused(!!data.paused);
        setStatus(state);
        setLoaded(true);
        setPageError("");
        const current = selectionRef.current;
        if (current?.kind === "skill" && !nextSkills.some(skill => skill.id === current.id)) {
          clearSelectionToOverview("That Skill is no longer available.");
          return nextCommits;
        }
        if (current?.kind === "doc" && !editingRef.current) {
          const meta = nextDocs.find(doc => doc.path === current.path);
          if (meta) {
            const currentDetail = detailRef.current;
            const changed = !currentDetail || currentDetail.doc.path !== meta.path
              || currentDetail.doc.version !== meta.version || currentDetail.doc.updatedAt !== meta.updatedAt;
            if (changed) {
              const docSeq = ++openSeqRef.current;
              try {
                const found = await call(ctx, "file", { path: current.path });
                if (docSeq !== openSeqRef.current || seq !== refreshSeqRef.current) return nextCommits;
                if (found?.doc && selectionRef.current?.kind === "doc" && selectionRef.current.path === current.path) {
                  setDetail({ doc: found.doc });
                  setDetailError("");
                  setDetailLoading(false);
                }
              } catch (error) {
                if (docSeq !== openSeqRef.current || seq !== refreshSeqRef.current) return nextCommits;
                if (selectionRef.current?.kind === "doc" && selectionRef.current.path === current.path) {
                  const message = errorMessage(error);
                  if (/not found/iu.test(message)) {
                    clearSelectionToOverview("That memory file is no longer available. Returned to Recent memory changes.");
                  } else if (detailRef.current?.doc.path === current.path) {
                    setPageError(message);
                  } else {
                    setDetail(null);
                    setDetailError(message);
                    setDetailLoading(false);
                  }
                }
              }
            }
          } else {
            const docSeq = ++openSeqRef.current;
            try {
              const found = await call(ctx, "file", { path: current.path });
              if (docSeq !== openSeqRef.current || seq !== refreshSeqRef.current) return nextCommits;
              if (found?.doc && found.doc.path !== current.path) {
                const moved: Selection = { kind: "doc", path: found.doc.path };
                selectionRef.current = moved;
                setSelection(moved);
                setDetail({ doc: found.doc });
                setDetailError("");
                setDetailLoading(false);
                setPane("memory");
                paneRef.current = "memory";
                resetFileHistoryState();
                setNotice(`Selected memory moved to ${found.doc.path}.`);
              } else if (found?.doc) {
                setDetail({ doc: found.doc });
                setDetailError("");
                setDetailLoading(false);
              } else {
                throw Error("Memory file not found");
              }
            } catch (error) {
              if (docSeq !== openSeqRef.current || seq !== refreshSeqRef.current) return nextCommits;
              if (selectionRef.current?.kind === "doc" && selectionRef.current.path === current.path) {
                const message = errorMessage(error);
                if (/not found/iu.test(message)) {
                  clearSelectionToOverview("That memory file is no longer available. Returned to Recent memory changes.");
                } else if (detailRef.current?.doc.path === current.path) {
                  setPageError(message);
                } else {
                  setDetail(null);
                  setDetailError(message);
                  setDetailLoading(false);
                }
              }
            }
          }
        }
        return nextCommits;
      } catch (error) {
        if (seq === refreshSeqRef.current) setPageError(errorMessage(error));
        return null;
      }
    });
    if (outcome.kind === "failed" && seq === refreshSeqRef.current) setPageError(outcome.error);
    const outCommits = latestCommits as GitCommit[] | null;
    if (outcome.kind === "done" && seq === refreshSeqRef.current && paneRef.current === "history"
      && selectionRef.current?.kind === "doc" && !editingRef.current) {
      loadFileHistory(selectionRef.current.path, { preserveSelection: true });
    }
    return outCommits ? { commits: outCommits } : null;
  };

  const autoSelectOverview = (list: GitCommit[]) => {
    if (hold.kind !== "ready") return;
    const signature = list.map(commit => commit.sha).join("|");
    overviewAutoSignatureRef.current = signature;
    const seq = ++overviewSeqRef.current;
    setOverviewSha(null);
    setOverviewDetail(null);
    setOverviewError("");
    if (list.length === 0) {
      setOverviewLoading(false);
      return;
    }
    setOverviewLoading(true);
    void runLatest(async (ctx) => {
      let lastError = "";
      for (const commit of list.slice(0, 8)) {
        if (seq !== overviewSeqRef.current || selectionRef.current !== null) return;
        try {
          const data = await call(ctx, "git-commit", { sha: commit.sha });
          if (seq !== overviewSeqRef.current || selectionRef.current !== null) return;
          if (data?.commit) {
            setOverviewSha(commit.sha);
            setOverviewDetail(data.commit);
            setOverviewError("");
            setOverviewLoading(false);
            return;
          }
          lastError = "That commit could not be loaded.";
        } catch (error) {
          if (seq !== overviewSeqRef.current) return;
          lastError = errorMessage(error);
        }
      }
      if (seq === overviewSeqRef.current) {
        setOverviewLoading(false);
        setOverviewError(lastError || "No commit details available.");
      }
    });
  };
  const selectOverviewCommit = (sha: string) => {
    if (hold.kind !== "ready") return;
    const seq = ++overviewSeqRef.current;
    setOverviewSha(sha);
    setOverviewDetail(null);
    setOverviewLoading(true);
    setOverviewError("");
    void runLatest(async (ctx) => {
      try {
        const data = await call(ctx, "git-commit", { sha });
        if (seq !== overviewSeqRef.current) return;
        if (!data?.commit) throw Error("That commit could not be loaded.");
        setOverviewDetail(data.commit);
        setOverviewLoading(false);
        setOverviewError("");
      } catch (error) {
        if (seq !== overviewSeqRef.current) return;
        setOverviewDetail(null);
        setOverviewLoading(false);
        setOverviewError(errorMessage(error));
      }
    });
  };
  const retryOverviewCommit = () => {
    if (overviewShaRef.current) selectOverviewCommit(overviewShaRef.current);
    else autoSelectOverview(commitsRef.current);
  };

  const selectFileCommit = (sha: string, path: string) => {
    if (hold.kind !== "ready") return;
    const seq = ++fileCommitSeqRef.current;
    setFileCommitSha(sha);
    setFileCommitDetail(null);
    setFileCommitLoading(true);
    setFileCommitError("");
    setHistoryActionError("");
    void runLatest(async (ctx) => {
      try {
        const data = await call(ctx, "git-commit", { sha });
        if (seq !== fileCommitSeqRef.current) return;
        const current = selectionRef.current;
        if (current?.kind !== "doc" || current.path !== path || paneRef.current !== "history") return;
        if (!data?.commit) throw Error("That commit could not be loaded.");
        setFileCommitDetail(data.commit);
        setFileCommitLoading(false);
        setFileCommitError("");
      } catch (error) {
        if (seq !== fileCommitSeqRef.current) return;
        setFileCommitDetail(null);
        setFileCommitLoading(false);
        setFileCommitError(errorMessage(error));
      }
    });
  };
  const loadFileHistory = (path: string, options: { preserveSelection?: boolean } = {}) => {
    if (hold.kind !== "ready") return;
    const seq = ++historySeqRef.current;
    setFileHistoryLoading(true);
    setFileHistoryError("");
    setHistoryActionError("");
    if (!options.preserveSelection) {
      fileCommitSeqRef.current++;
      setFileCommits([]);
      setFileCommitSha(null);
      setFileCommitDetail(null);
      setFileCommitLoading(false);
      setFileCommitError("");
    }
    void runLatest(async (ctx) => {
      try {
        const data = await call(ctx, "git-history", { path, limit: "80" });
        if (seq !== historySeqRef.current) return;
        const current = selectionRef.current;
        if (current?.kind !== "doc" || current.path !== path || paneRef.current !== "history") return;
        const list: GitCommit[] = data.commits ?? [];
        setFileCommits(list);
        setFileHistoryLoading(false);
        if (list.length === 0) {
          fileCommitSeqRef.current++;
          setFileCommitSha(null);
          setFileCommitDetail(null);
          setFileCommitError("");
          setFileCommitLoading(false);
          return;
        }
        const existing = fileCommitShaRef.current;
        if (options.preserveSelection && existing && list.some(commit => commit.sha === existing)) {
          if (!fileCommitDetailRef.current && !fileCommitLoadingRef.current) {
            selectFileCommit(existing, path);
          }
          return;
        }
        const commitSeq = ++fileCommitSeqRef.current;
        setFileCommitSha(null);
        setFileCommitDetail(null);
        setFileCommitError("");
        setFileCommitLoading(true);
        let lastError = "";
        for (const commit of list.slice(0, 8)) {
          if (commitSeq !== fileCommitSeqRef.current || seq !== historySeqRef.current) return;
          if (selectionRef.current?.kind !== "doc" || selectionRef.current.path !== path || paneRef.current !== "history") return;
          try {
            const detail = await call(ctx, "git-commit", { sha: commit.sha });
            if (commitSeq !== fileCommitSeqRef.current || seq !== historySeqRef.current) return;
            if (detail?.commit) {
              setFileCommitSha(commit.sha);
              setFileCommitDetail(detail.commit);
              setFileCommitLoading(false);
              setFileCommitError("");
              return;
            }
            lastError = "That commit could not be loaded.";
          } catch (error) {
            if (commitSeq !== fileCommitSeqRef.current || seq !== historySeqRef.current) return;
            lastError = errorMessage(error);
          }
        }
        if (commitSeq === fileCommitSeqRef.current && seq === historySeqRef.current) {
          setFileCommitLoading(false);
          setFileCommitError(lastError || "No commit details available.");
        }
      } catch (error) {
        if (seq !== historySeqRef.current) return;
        setFileHistoryLoading(false);
        setFileHistoryError(errorMessage(error));
        if (!options.preserveSelection) {
          setFileCommits([]);
          setFileCommitSha(null);
          setFileCommitDetail(null);
        }
      }
    });
  };

  const requestNavigate = (next: Selection) => {
    if (dirtyRef.current && editingRef.current) {
      pendingNavigationRef.current = () => applyNavigation(next);
      setDialogError("");
      setSaveDialog("navigate");
      return;
    }
    if (editingRef.current) setEditing(false);
    applyNavigation(next);
  };
  const activateDoc = (path: string) => {
    const current = selectionRef.current;
    const same = current?.kind === "doc" && current.path === path;
    if (same) {
      if (narrow && !mobileDetail) {
        setMobileDetail(true);
        return;
      }
      requestNavigate(null);
      return;
    }
    requestNavigate({ kind: "doc", path });
  };
  const activateSkill = (id: string) => {
    const current = selectionRef.current;
    const same = current?.kind === "skill" && current.id === id;
    if (same) {
      if (narrow && !mobileDetail) {
        setMobileDetail(true);
        return;
      }
      requestNavigate(null);
      return;
    }
    requestNavigate({ kind: "skill", id });
  };
  const activateGraphNode = (node: GraphNode) => {
    if (node.kind === "skill") activateSkill(node.id);
    else if (node.path) activateDoc(node.path);
  };
  const backgroundClick = () => {
    if (!selectionRef.current) return;
    requestNavigate(null);
  };

  const beginEdit = () => {
    const current = detailRef.current;
    if (!current || editingRef.current || actionBusy()) return;
    setDraftTitle(current.doc.title);
    setDraftDescription(current.doc.description);
    setDraftContent(current.doc.content);
    setPane("memory");
    paneRef.current = "memory";
    resetFileHistoryState();
    setEditError("");
    setNotice("");
    setEditing(true);
  };
  const requestCancelEdit = () => {
    if (!editingRef.current) return;
    if (!dirtyRef.current) {
      setEditing(false);
      setEditError("");
      return;
    }
    pendingNavigationRef.current = () => { setEditing(false); };
    setDialogError("");
    setSaveDialog("exit");
  };
  const performSave = async (): Promise<{ ok: true; saved: DocFull } | { ok: false; error: string }> => {
    if (savingRef.current) return { ok: false, error: "Saving is already in progress." };
    const current = detailRef.current;
    if (!current) return { ok: false, error: "No memory file is open." };
    const doc = current.doc;
    const title = draftTitle;
    const description = draftDescription;
    const content = draftContent;
    savingRef.current = true;
    setSaving(true);
    setEditError("");
    setDialogError("");
    const outcome = await runLatest(async (ctx) => {
      return await call(ctx, "save", {
        path: doc.path, title, description, content,
        expectedVersion: String(doc.version), links: "",
      });
    });
    savingRef.current = false;
    setSaving(false);
    if (outcome.kind !== "done") {
      const message = outcome.kind === "failed" ? outcome.error : "Another memory operation is still running.";
      return { ok: false, error: message };
    }
    const saved: DocFull = outcome.value;
    if (!saved || typeof saved.path !== "string") return { ok: false, error: "Memory save returned an unexpected response." };
    editingRef.current = false;
    setEditing(false);
    setEditError("");
    setDetail(previous => previous && previous.doc.path === doc.path ? { doc: saved } : previous);
    setDraftTitle(saved.title ?? title);
    setDraftDescription(saved.description ?? description);
    setDraftContent(saved.content ?? content);
    setNotice(`Saved ${saved.path}.`);
    void refreshAll();
    return { ok: true, saved };
  };
  const saveEdit = async () => {
    if (!dirtyRef.current || savingRef.current) return;
    const result = await performSave();
    if (!result.ok) setEditError(result.error);
  };
  const handleDialogCancel = () => {
    pendingNavigationRef.current = null;
    setSaveDialog(null);
    setDialogError("");
  };
  const handleDialogDiscard = () => {
    const continuation = pendingNavigationRef.current;
    pendingNavigationRef.current = null;
    setSaveDialog(null);
    setDialogError("");
    editingRef.current = false;
    setEditing(false);
    setEditError("");
    continuation?.();
  };
  const handleDialogSave = async () => {
    if (!saveDialogRef.current || dialogSavingRef.current || savingRef.current) return;
    const continuation = pendingNavigationRef.current;
    dialogSavingRef.current = true;
    setDialogSaving(true);
    setDialogError("");
    const result = await performSave();
    dialogSavingRef.current = false;
    setDialogSaving(false);
    if (!result.ok) {
      setDialogError(result.error);
      return;
    }
    pendingNavigationRef.current = null;
    setSaveDialog(null);
    setDialogError("");
    continuation?.();
  };

  const openRename = () => {
    const current = detailRef.current;
    if (!current || isRootPath(current.doc.path) || isIndexPath(current.doc.path) || editingRef.current || actionBusy()) return;
    setRenameDraft(current.doc.path);
    setRenameError("");
    setRenameOpen(true);
  };
  const doRename = async () => {
    const current = detailRef.current;
    if (!current || renamingRef.current) return;
    const next = renameDraft.trim();
    if (!next) {
      setRenameError("Enter a new file path.");
      return;
    }
    renamingRef.current = true;
    setRenaming(true);
    setRenameError("");
    const previousPath = current.doc.path;
    const expectedVersion = String(current.doc.version);
    const outcome = await runLatest(async (ctx) => await call(ctx, "rename", { path: previousPath, newPath: next, expectedVersion }));
    renamingRef.current = false;
    setRenaming(false);
    if (outcome.kind !== "done") {
      setRenameError(outcome.kind === "failed" ? outcome.error : "Another memory operation is still running.");
      return;
    }
    const result = outcome.value ?? {};
    setRenameOpen(false);
    applyNavigation({ kind: "doc", path: result.path ?? next });
    setNotice(`Renamed ${result.previousPath ?? previousPath} to ${result.path ?? next}.`);
    void refreshAll();
  };
  const openDelete = () => {
    const current = detailRef.current;
    if (!current || isRootPath(current.doc.path) || isIndexPath(current.doc.path) || editingRef.current || actionBusy()) return;
    setDeleteError("");
    setDeleteOpen(true);
  };
  const doDelete = async () => {
    const current = detailRef.current;
    if (!current || deletingRef.current) return;
    const path = current.doc.path;
    deletingRef.current = true;
    setDeleting(true);
    setDeleteError("");
    const outcome = await runLatest(async (ctx) => await call(ctx, "delete", { path, expectedVersion: String(current.doc.version) }));
    deletingRef.current = false;
    setDeleting(false);
    if (outcome.kind !== "done") {
      setDeleteError(outcome.kind === "failed" ? outcome.error : "Another memory operation is still running.");
      return;
    }
    setDeleteOpen(false);
    openSeqRef.current++;
    selectionRef.current = null;
    setSelection(null);
    setDetail(null);
    setDetailError("");
    setDetailLoading(false);
    setEditing(false);
    setPane("memory");
    paneRef.current = "memory";
    setMobileDetail(false);
    resetFileHistoryState();
    resetOverviewState();
    setNotice(`Deleted ${path}. It will not be recreated by summaries or restore.`);
    const data = await refreshAll();
    if (selectionRef.current === null) {
      resetOverviewState();
      autoSelectOverview(data?.commits ?? commitsRef.current);
    }
  };
  const switchPane = (next: "memory" | "history") => {
    if (next === paneRef.current || editingRef.current) return;
    const current = selectionRef.current;
    if (!current || current.kind !== "doc") return;
    setPane(next);
    paneRef.current = next;
    resetFileHistoryState();
    if (next === "history") loadFileHistory(current.path);
  };
  const retryHistory = () => {
    const current = selectionRef.current;
    if (current?.kind === "doc") loadFileHistory(current.path);
  };
  const doRestore = async (side: "before" | "after", sha: string, path: string) => {
    if (restoringRef.current) return;
    restoringRef.current = true;
    setRestoring(true);
    setHistoryActionError("");
    const outcome = await runLatest(async (ctx) => await call(ctx, "restore-git-commit", { sha, commitPath: path, side }));
    restoringRef.current = false;
    setRestoring(false);
    if (outcome.kind !== "done") {
      setHistoryActionError(outcome.kind === "failed" ? outcome.error : "Another memory operation is still running.");
      return;
    }
    const value = outcome.value ?? {};
    const skipped: { reason?: string }[] = value.skipped ?? [];
    setNotice(skipped.length
      ? `Restored ${value.restored?.length ?? 0} file(s); skipped ${skipped.length}: ${skipped[0]?.reason ?? ""}`
      : "Memory restored from Git history.");
    await refreshAll();
    if (selectionRef.current?.kind === "doc" && selectionRef.current.path === path) {
      loadDoc(path, { keepCurrent: true });
      if (paneRef.current === "history") loadFileHistory(path);
    }
  };

  const openManage = () => {
    setManageError("");
    setManageNotice("");
    setRemoteDraft(gitStatus?.remote ?? status?.git?.remote ?? "");
    setManageOpen(true);
  };
  const manageGuard = () => {
    if (manageBusyRef.current) return false;
    manageBusyRef.current = true;
    setManageError("");
    setManageNotice("");
    return true;
  };
  const finishManage = () => {
    manageBusyRef.current = false;
    setManageBusy("");
  };
  const togglePause = async () => {
    if (!manageGuard()) return;
    setManageBusy("pause");
    const next = !pausedRef.current;
    const outcome = await runLatest(async (ctx) => await call(ctx, "set-paused", { paused: next ? "1" : "0" }));
    finishManage();
    if (outcome.kind !== "done") {
      setManageError(outcome.kind === "failed" ? outcome.error : "Another memory operation is still running.");
      return;
    }
    setPaused(next);
    pausedRef.current = next;
    setManageNotice(next ? "Automatic learning is paused." : "Automatic learning resumed.");
    await refreshAll();
  };
  const exportBackup = async () => {
    if (!manageGuard()) return;
    setManageBusy("export");
    const outcome = await runLatest(async (ctx) => await call(ctx, "export"));
    finishManage();
    if (outcome.kind !== "done") {
      setManageError(outcome.kind === "failed" ? outcome.error : "Another memory operation is still running.");
      return;
    }
    const text = JSON.stringify(outcome.value, null, 2);
    setBackupText(text);
    try {
      const url = URL.createObjectURL(new Blob([text], { type: "application/json" }));
      const link = document.createElement("a");
      link.href = url;
      link.download = "rill-memory-backup.json";
      document.body.appendChild(link);
      link.click();
      link.remove();
      setTimeout(() => URL.revokeObjectURL(url), 1000);
    } catch {}
    setManageNotice("Memory backup exported.");
  };
  const restoreBackup = async () => {
    if (!manageGuard()) return;
    if (!backupText.trim()) {
      finishManage();
      setManageError("Choose a backup file first.");
      return;
    }
    setManageBusy("restore");
    const outcome = await runLatest(async (ctx) => await call(ctx, "restore-backup", { text: backupText }));
    finishManage();
    if (outcome.kind !== "done") {
      setManageError(outcome.kind === "failed" ? outcome.error : "Another memory operation is still running.");
      return;
    }
    const result = outcome.value ?? {};
    setManageNotice(`Restored ${result.restored?.length ?? 0} file(s); skipped ${result.skipped?.length ?? 0}.`);
    await refreshAll();
  };
  const deleteAll = async () => {
    if (!manageGuard()) return;
    if (typeof window !== "undefined" && !window.confirm("Delete all external memory files? Root files stay and forgotten topics stay blocked.")) {
      finishManage();
      return;
    }
    setManageBusy("delete-all");
    const outcome = await runLatest(async (ctx) => await call(ctx, "delete-all"));
    finishManage();
    if (outcome.kind !== "done") {
      setManageError(outcome.kind === "failed" ? outcome.error : "Another memory operation is still running.");
      return;
    }
    const result = outcome.value ?? {};
    setManageNotice(`Deleted ${result.deleted ?? 0} external memory file(s); root files stayed in place.`);
    await refreshAll();
  };
  const configureRemote = async () => {
    if (!manageGuard()) return;
    const url = remoteDraft.trim();
    if (!url) {
      finishManage();
      setManageError("Enter a Git remote URL.");
      return;
    }
    setManageBusy("remote");
    const outcome = await runLatest(async (ctx) => await call(ctx, "configure-remote", { remote: url }));
    finishManage();
    if (outcome.kind !== "done") {
      setManageError(outcome.kind === "failed" ? outcome.error : "Another memory operation is still running.");
      return;
    }
    if (outcome.value) setGitStatus(outcome.value);
    setManageNotice("Memory Git remote saved. Push runs in the background.");
    await refreshAll();
  };

  const manualOverviewRefresh = async () => {
    if (refreshingRef.current) return;
    setRefreshing(true);
    setPageError("");
    const data = await refreshAll();
    setRefreshing(false);
    if (data && selectionRef.current === null) {
      overviewAutoSignatureRef.current = "";
      autoSelectOverview(data.commits);
    }
  };
  const openMobileOverview = () => {
    if (selectionRef.current === null) {
      setMobileDetail(true);
      return;
    }
    if (dirtyRef.current && editingRef.current) {
      pendingNavigationRef.current = () => { applyNavigation(null); setMobileDetail(true); };
      setDialogError("");
      setSaveDialog("navigate");
      return;
    }
    if (editingRef.current) setEditing(false);
    applyNavigation(null);
    setMobileDetail(true);
  };
  const handleMarkdownClick = (event: MouseEvent<HTMLDivElement>) => {
    const current = detailRef.current;
    if (!current) return;
    const target = event.target as Element | null;
    const anchor = target?.closest?.("a");
    if (!anchor) return;
    const href = anchor.getAttribute("href");
    if (href === null) return;
    const link = classifyMemoryLink(href, current.doc.path, docsRef.current);
    if (link.kind === "external") {
      event.preventDefault();
      if (typeof window !== "undefined") window.open(link.href, "_blank", "noopener,noreferrer");
    } else if (link.kind === "doc") {
      event.preventDefault();
      if (selectionRef.current?.kind === "doc" && selectionRef.current.path === link.path) return;
      requestNavigate({ kind: "doc", path: link.path });
    } else if (link.kind === "missing") {
      event.preventDefault();
      setNotice(`Linked memory not found: ${link.target}`);
    } else if (!href.startsWith("#")) {
      event.preventDefault();
    }
  };

  saveRef.current = () => { void saveEdit(); };
  cancelEditRef.current = requestCancelEdit;
  beginEditRef.current = beginEdit;
  dialogSaveRef.current = () => { void handleDialogSave(); };
  dialogCancelRef.current = handleDialogCancel;

  useEffect(() => {
    if (hold.kind !== "ready" || loaded || initialLoadingRef.current) return;
    initialLoadingRef.current = true;
    void (async () => {
      const data = await refreshAll();
      initialLoadingRef.current = false;
      if (data && selectionRef.current === null) overviewAutoSignatureRef.current = "";
    })();
  }, [hold.kind, loaded]);

  useEffect(() => {
    const el = workspaceRef.current;
    if (!el) return;
    const measure = () => {
      const next = Math.round(el.clientWidth);
      if (next > 0) setWorkspaceWidth(previous => previous === next ? previous : next);
    };
    measure();
    if (typeof ResizeObserver === "undefined") return;
    const observer = new ResizeObserver(measure);
    observer.observe(el);
    return () => observer.disconnect();
  }, [narrow, loaded]);

  useEffect(() => {
    if (hold.kind !== "ready" || !loaded) return;
    const query = search.trim();
    if (!query) {
      searchSeqRef.current++;
      setSearchPaths(null);
      setSearchLoading(false);
      setSearchError("");
      return;
    }
    const seq = ++searchSeqRef.current;
    setSearchLoading(true);
    setSearchError("");
    setSearchPaths(null);
    const timer = setTimeout(() => {
      void runLatest(async (ctx) => {
        try {
          const hits = await call(ctx, "search", { query });
          if (seq !== searchSeqRef.current) return;
          setSearchPaths(new Set((hits as { path: string }[]).map(hit => hit.path)));
          setSearchLoading(false);
        } catch (error) {
          if (seq !== searchSeqRef.current) return;
          setSearchError(errorMessage(error));
          setSearchLoading(false);
        }
      });
    }, 150);
    return () => clearTimeout(timer);
  }, [hold.kind, loaded, search]);

  useEffect(() => {
    if (hold.kind !== "ready" || !loaded) return;
    const timer = setInterval(() => {
      if (editingRef.current || saveDialogRef.current || renameOpenRef.current || deleteOpenRef.current
        || manageOpenRef.current || savingRef.current || renamingRef.current || deletingRef.current
        || restoringRef.current || manageBusyRef.current) return;
      void refreshAll();
    }, 7000);
    return () => clearInterval(timer);
  }, [hold.kind, loaded]);

  const commitsSignature = useMemo(() => commits.map(commit => commit.sha).join("|"), [commits]);
  useEffect(() => {
    if (!loaded || selection !== null) return;
    if (commits.length === 0) {
      if (overviewSha !== null || overviewDetail !== null || overviewLoading || overviewError) {
        overviewSeqRef.current++;
        setOverviewSha(null);
        setOverviewDetail(null);
        setOverviewLoading(false);
        setOverviewError("");
      }
      return;
    }
    if (overviewSha && commits.some(commit => commit.sha === overviewSha)) return;
    if (overviewLoading) return;
    if (overviewAutoSignatureRef.current === commitsSignature) return;
    autoSelectOverview(commits);
  }, [loaded, selection, commitsSignature, overviewSha, overviewLoading, overviewError]);

  useEffect(() => {
    const onKey = (event: globalThis.KeyboardEvent) => {
      const mod = event.ctrlKey || event.metaKey;
      const key = event.key.toLowerCase();
      if (mod && key === "s") {
        if (!editingRef.current) return;
        event.preventDefault();
        if (saveDialogRef.current) {
          if (!dialogSavingRef.current) dialogSaveRef.current();
        } else if (dirtyRef.current && !savingRef.current) {
          saveRef.current();
        }
        return;
      }
      if (mod && key === "e") {
        if (!detailRef.current || editingRef.current || saveDialogRef.current || renameOpenRef.current
          || deleteOpenRef.current || manageOpenRef.current) return;
        event.preventDefault();
        beginEditRef.current();
        return;
      }
      if (event.key === "Escape") {
        if (saveDialogRef.current) {
          event.preventDefault();
          dialogCancelRef.current();
        } else if (renameOpenRef.current) {
          event.preventDefault();
          setRenameOpen(false);
          setRenameError("");
        } else if (deleteOpenRef.current) {
          event.preventDefault();
          setDeleteOpen(false);
          setDeleteError("");
        } else if (manageOpenRef.current) {
          event.preventDefault();
          setManageOpen(false);
          setManageError("");
          setManageNotice("");
        } else if (editingRef.current) {
          event.preventDefault();
          cancelEditRef.current();
        }
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  useEffect(() => {
    if (!notice) return;
    const timer = setTimeout(() => setNotice(""), 8000);
    return () => clearTimeout(timer);
  }, [notice]);

  if (hold.kind === "failed") return <div className="memory-app"><div className="memory-state is-error"><ErrorLine text={hold.error} /></div></div>;
  if (hold.kind !== "ready") return <div className="memory-app"><div className="memory-state">Loading memory…</div></div>;
  if (!loaded) {
    return <div className="memory-app">
      {pageError ? <div className="memory-state is-error">
        <ErrorLine text={pageError} />
        <button type="button" className="memory-btn" onClick={() => {
          setPageError("");
          initialLoadingRef.current = false;
          void refreshAll();
        }}>Retry</button>
      </div> : <div className="memory-state">Loading memory…</div>}
    </div>;
  }

  const widths = splitWidths(workspaceWidth || 1000, splitRatio);
  const selectedDocPath = selection?.kind === "doc" ? selection.path : null;
  const selectedNodeId = selection ? (selection.kind === "doc" ? selection.path : selection.id) : null;
  const selectedMeta = selectedDocPath ? docs.find(doc => doc.path === selectedDocPath) : undefined;
  const selectedSkill = selection?.kind === "skill" ? skills.find(skill => skill.id === selection.id) : undefined;
  const endpoint = status?.git ?? gitStatus;
  const latestRun = status?.runs?.[0];
  const canRename = Boolean(detail && selectedExternal(detail.doc.path));
  const canDelete = Boolean(detail && selectedExternal(detail.doc.path));
  const actionDisabled = saving || renaming || deleting || restoring || manageBusy !== "";

  const startDividerDrag = (event: ReactPointerEvent<HTMLDivElement>) => {
    if (narrow) return;
    const container = workspaceRef.current;
    if (!container) return;
    const containerWidth = container.getBoundingClientRect().width;
    dragRef.current = {
      pointerId: event.pointerId, startX: event.clientX, startLeft: widths.widths[0], containerWidth,
    };
    event.currentTarget.setPointerCapture?.(event.pointerId);
    setResizing(true);
    event.preventDefault();
  };
  const moveDivider = (event: ReactPointerEvent<HTMLDivElement>) => {
    const drag = dragRef.current;
    if (!drag || drag.pointerId !== event.pointerId) return;
    const left = drag.startLeft + (event.clientX - drag.startX);
    setSplitRatio(splitRatioForLeft(drag.containerWidth, left));
  };
  const endDividerDrag = (event: ReactPointerEvent<HTMLDivElement>) => {
    const drag = dragRef.current;
    if (!drag || drag.pointerId !== event.pointerId) return;
    dragRef.current = null;
    setResizing(false);
    try { event.currentTarget.releasePointerCapture?.(event.pointerId); } catch {}
  };
  const dividerKeyDown = (event: GraphKeyEvent) => {
    if (narrow) return;
    const container = workspaceRef.current;
    if (!container) return;
    const containerWidth = container.getBoundingClientRect().width;
    const usable = Math.max(0, containerWidth - SPLIT_GUTTER);
    if (usable < 520) return;
    let left = widths.widths[0];
    if (event.key === "ArrowLeft") left -= event.shiftKey ? 48 : 16;
    else if (event.key === "ArrowRight") left += event.shiftKey ? 48 : 16;
    else if (event.key === "Home") left = 260;
    else if (event.key === "End") left = usable - 260;
    else return;
    event.preventDefault();
    setSplitRatio(splitRatioForLeft(containerWidth, Math.max(260, Math.min(usable - 260, left))));
  };
  const workspaceColumns = narrow ? undefined : {
    gridTemplateColumns: workspaceWidth > 0
      ? `${widths.widths[0]}px ${SPLIT_GUTTER}px minmax(0, 1fr)`
      : "minmax(0, 1fr) 12px minmax(0, 1fr)",
  };

  const leftPanel = <section className="memory-panel memory-left-panel" aria-label="Memory navigation"
    style={narrow && mobileDetail ? { display: "none" } : undefined}>
    <div className="memory-left-pane" style={{ display: mode === "graph" ? "flex" : "none" }}>
      <GraphView docs={docs} skills={skills} selectedNodeId={selectedNodeId}
        onActivateNode={activateGraphNode} onBackgroundClick={backgroundClick} />
    </div>
    <div className="memory-left-pane" style={{ display: mode === "files" ? "flex" : "none" }}>
      <FilesPane docs={docs} selectedPath={selectedDocPath} onSelectDoc={activateDoc}
        search={search} onSearchChange={setSearch} searchPaths={searchPaths}
        searchLoading={searchLoading} searchError={searchError} />
    </div>
  </section>;

  const rightPanel = <section className="memory-panel memory-right" aria-label={selection ? "Memory detail" : "Recent memory changes"}
    style={narrow && !mobileDetail ? { display: "none" } : undefined}>
    {selection?.kind === "doc" ? <DocPane key={selection.path}
      narrow={narrow}
      path={selection.path}
      meta={selectedMeta}
      detail={detail?.doc ?? null}
      loading={detailLoading}
      error={detailError}
      onRetry={() => loadDoc(selection.path)}
      onBack={() => setMobileDetail(false)}
      pane={pane}
      onSwitchPane={switchPane}
      editing={editing}
      draftTitle={draftTitle}
      draftDescription={draftDescription}
      draftContent={draftContent}
      onDraftTitle={(value) => { setDraftTitle(value); setEditError(""); }}
      onDraftDescription={(value) => { setDraftDescription(value); setEditError(""); }}
      onDraftContent={(value) => { setDraftContent(value); setEditError(""); }}
      dirty={dirty}
      saving={saving || dialogSaving}
      editError={editError}
      onBeginEdit={beginEdit}
      onCancelEdit={requestCancelEdit}
      onResetDraft={() => {
        if (detail) {
          setDraftTitle(detail.doc.title);
          setDraftDescription(detail.doc.description);
          setDraftContent(detail.doc.content);
          setEditError("");
        }
      }}
      onSave={() => { void saveEdit(); }}
      canRename={canRename}
      canDelete={canDelete}
      actionDisabled={actionDisabled}
      onRename={openRename}
      onDelete={openDelete}
      onLinkClick={handleMarkdownClick}
      fileCommits={fileCommits}
      fileHistoryLoading={fileHistoryLoading}
      fileHistoryError={fileHistoryError}
      onRetryHistory={retryHistory}
      fileCommitSha={fileCommitSha}
      fileCommitDetail={fileCommitDetail}
      fileCommitLoading={fileCommitLoading}
      fileCommitError={fileCommitError}
      onSelectFileCommit={(sha) => selectFileCommit(sha, selection.path)}
      onRetryFileCommit={() => {
        if (fileCommitSha) selectFileCommit(fileCommitSha, selection.path);
        else retryHistory();
      }}
      restoring={restoring}
      historyActionError={historyActionError}
      onRestore={(side) => {
        if (fileCommitSha) void doRestore(side, fileCommitSha, selection.path);
      }}
    /> : selection?.kind === "skill" ? <SkillDetail skill={selectedSkill} skillId={selection.id} narrow={narrow}
      onBack={() => setMobileDetail(false)} /> : <OverviewPane
      commits={commits}
      commitsReady={loaded}
      refreshing={refreshing}
      onRefresh={() => { void manualOverviewRefresh(); }}
      selectedSha={overviewSha}
      detail={overviewDetail}
      loading={overviewLoading}
      error={overviewError}
      onSelectCommit={selectOverviewCommit}
      onRetryCommit={retryOverviewCommit}
      narrow={narrow}
      onBack={() => setMobileDetail(false)}
    />}
  </section>;

  return <div className="memory-app">
    <div className="memory-topbar">
      <div className="memory-topbar-left">
        <span className="memory-title-pill">Rill's memory</span>
        {paused && <span className="memory-badge is-warning">Paused</span>}
        {status?.verification.ok === false && <span className="memory-badge is-negative" title={status.verification.problem}>Storage needs attention</span>}
      </div>
      <div className="memory-topbar-right">
        {narrow && <button type="button" className="memory-top-btn" aria-label="Recent memory changes" title="Recent memory changes" onClick={openMobileOverview}>Changes</button>}
        <button type="button" className="memory-top-btn" aria-expanded={manageOpen} onClick={() => { if (manageOpen) { setManageOpen(false); setManageError(""); setManageNotice(""); } else openManage(); }}>Memory limits</button>
        <div className="memory-seg" role="tablist" aria-label="Memory view">
          {(["graph", "files"] as const).map(item => <button key={item} type="button" role="tab" aria-selected={mode === item}
            onClick={() => setMode(item)}>{item === "graph" ? "Graph" : "Files"}</button>)}
        </div>
      </div>
    </div>
    {notice && <div className="memory-banner" role="status">
      <span className="memory-banner-inner">{notice}</span>
      <button type="button" aria-label="Dismiss message" onClick={() => setNotice("")}>×</button>
    </div>}
    {pageError && <div className="memory-banner is-error" role="alert">
      <span className="memory-banner-inner">{pageError}</span>
      <button type="button" aria-label="Dismiss error" onClick={() => setPageError("")}>×</button>
    </div>}
    {status?.verification.ok === false && <div className="memory-banner is-error" role="alert">
      <span className="memory-banner-inner">{status.verification.problem}</span>
    </div>}
    <div ref={workspaceRef} className={`memory-workspace${narrow ? " is-narrow" : ""}`} style={workspaceColumns}>
      {leftPanel}
      {!narrow && <div className={`memory-divider${resizing ? " is-dragging" : ""}`} role="separator" aria-orientation="vertical"
        aria-label="Resize memory panels" aria-valuemin={260} aria-valuemax={Math.max(260, Math.round((workspaceWidth || widths.widths[0] + widths.widths[1]) - SPLIT_GUTTER - 260))}
        aria-valuenow={Math.round(widths.widths[0])} tabIndex={0} title="Drag to resize panels. Double-click to reset."
        onPointerDown={startDividerDrag} onPointerMove={moveDivider} onPointerUp={endDividerDrag} onPointerCancel={endDividerDrag}
        onDoubleClick={() => setSplitRatio(0.5)} onKeyDown={dividerKeyDown} />}
      {rightPanel}
    </div>
    {saveDialog && <Modal title="Save your changes?" onClose={handleDialogCancel}>
      <p className="memory-modal-text">
        {saveDialog === "navigate" ? "You changed this memory file. Save it before leaving?" : "You changed this memory file. Save it before closing the editor?"}
      </p>
      {dialogError && <div className="memory-modal-error" role="alert"><ErrorLine text={dialogError} /><span> Your draft is still here.</span></div>}
      <div className="memory-modal-actions">
        <button type="button" className="memory-btn" disabled={dialogSaving} onClick={handleDialogCancel}>Cancel</button>
        <button type="button" className="memory-btn" disabled={dialogSaving} onClick={handleDialogDiscard}>Discard</button>
        <button type="button" className="memory-btn memory-primary-btn" disabled={dialogSaving} onClick={() => { void handleDialogSave(); }}>
          {dialogSaving ? "Saving…" : "Save"}
        </button>
      </div>
    </Modal>}
    {renameOpen && detail && <Modal title="Rename memory file" onClose={() => { setRenameOpen(false); setRenameError(""); }}>
      <label className="memory-edit-field">New path (for example notes/preferences.md)
        <input className="memory-input" aria-label="New memory path" value={renameDraft}
          onChange={(event: ChangeEvent<HTMLInputElement>) => { setRenameDraft(event.target.value); setRenameError(""); }} />
      </label>
      {renameError && <div className="memory-modal-error" role="alert"><ErrorLine text={renameError} /></div>}
      <div className="memory-modal-actions">
        <button type="button" className="memory-btn" disabled={renaming} onClick={() => { setRenameOpen(false); setRenameError(""); }}>Cancel</button>
        <button type="button" className="memory-btn memory-primary-btn" disabled={renaming || !renameDraft.trim()} onClick={() => { void doRename(); }}>
          {renaming ? "Renaming…" : "Rename"}
        </button>
      </div>
    </Modal>}
    {deleteOpen && detail && <Modal title="Delete memory file?" onClose={() => { setDeleteOpen(false); setDeleteError(""); }}>
      <p className="memory-modal-text">
        Delete <strong>{detail.doc.path}</strong>? It will be marked forgotten so summaries, backups and restores cannot bring it back. Old Git commits may still contain it.
      </p>
      {deleteError && <div className="memory-modal-error" role="alert"><ErrorLine text={deleteError} /></div>}
      <div className="memory-modal-actions">
        <button type="button" className="memory-btn" disabled={deleting} onClick={() => { setDeleteOpen(false); setDeleteError(""); }}>Cancel</button>
        <button type="button" className="memory-btn memory-danger-btn" disabled={deleting} onClick={() => { void doDelete(); }}>
          {deleting ? "Deleting…" : "Delete"}
        </button>
      </div>
    </Modal>}
    {manageOpen && <Modal title="Memory limits" wide onClose={() => { setManageOpen(false); setManageError(""); setManageNotice(""); }}>
      <div className="memory-manage-section">
        <div className="memory-manage-info">
          Root files human.md, persona.md and MEMORY.md are always loaded together (65,536 characters budget). External memory opens on demand.
        </div>
        <div className="memory-manage-row">
          <button type="button" className="memory-btn" disabled={manageBusy !== ""} onClick={() => { void togglePause(); }}>
            {paused ? "Resume automatic learning" : "Pause automatic learning"}
          </button>
          <button type="button" className="memory-btn" disabled={manageBusy !== "" || refreshing} onClick={() => { void manualOverviewRefresh(); }}>Refresh</button>
        </div>
      </div>
      <div className="memory-manage-section">
        <div className="memory-manage-title">Storage and Git</div>
        <div className="memory-manage-info">
          <div>Files: {docs.length} · Core: {docs.filter(doc => doc.core).length} · External: {docs.filter(doc => !doc.core).length}</div>
          <div>Storage: {status?.verification.ok ? "ok" : status?.verification.problem ?? "checking"} · {status?.syncing ? "Summarizing chats…" : status?.pendingCount ? `${status.pendingCount} chat(s) waiting` : "Memory up to date"}</div>
          <div>Git: {endpoint?.head ? endpoint.head.slice(0, 8) : "no commits"} · Remote: {endpoint?.remote ?? "not configured"} · Push: {endpoint?.push?.state ?? "idle"}{endpoint?.push?.lastError ? ` (${endpoint.push.lastError})` : ""}{endpoint?.pending ? ` · ${endpoint.pending} pending commit(s)` : ""}</div>
          {latestRun && <div>Last summary: {latestRun.status} · {latestRun.model ?? "model"} · {latestRun.changes} change(s) · {latestRun.input + latestRun.output} tokens</div>}
        </div>
      </div>
      <div className="memory-manage-section">
        <div className="memory-manage-title">Backup</div>
        <div className="memory-manage-row">
          <button type="button" className="memory-btn" disabled={manageBusy !== ""} onClick={() => { void exportBackup(); }}>Export backup</button>
          <label className="memory-btn" style={{ cursor: "pointer" }}>Choose backup
            <input className="memory-file-input" type="file" accept=".json,application/json" onChange={async (event: ChangeEvent<HTMLInputElement>) => {
              const file = event.target.files?.[0];
              if (file) setBackupText(await file.text());
              event.target.value = "";
            }} />
          </label>
          <button type="button" className="memory-btn" disabled={!backupText.trim() || manageBusy !== ""} onClick={() => { void restoreBackup(); }}>Restore backup</button>
          <button type="button" className="memory-btn memory-danger-btn" disabled={manageBusy !== ""} onClick={() => { void deleteAll(); }}>Delete all external memory</button>
        </div>
        <div className="memory-manage-info">Restoring a backup keeps forgotten topics blocked; root files stay in place during Delete all external memory.</div>
      </div>
      <div className="memory-manage-section">
        <div className="memory-manage-title">Git remote</div>
        <div className="memory-manage-row">
          <input className="memory-input" style={{ flex: "1 1 220px", width: "auto" }} aria-label="Memory Git remote"
            placeholder="https://github.com/owner/repo.git" value={remoteDraft}
            onChange={(event: ChangeEvent<HTMLInputElement>) => { setRemoteDraft(event.target.value); setManageError(""); }} />
          <button type="button" className="memory-btn" disabled={manageBusy !== "" || !remoteDraft.trim()} onClick={() => { void configureRemote(); }}>Save Git remote</button>
        </div>
        <div className="memory-manage-info">Only a credential-free private destination can be saved. Push runs in the background.</div>
      </div>
      {manageError && <div className="memory-modal-error" role="alert"><ErrorLine text={manageError} /></div>}
      {manageNotice && <div className="memory-banner" role="status"><span className="memory-banner-inner">{manageNotice}</span></div>}
      <div className="memory-modal-actions">
        <button type="button" className="memory-btn" onClick={() => { setManageOpen(false); setManageError(""); setManageNotice(""); }}>Close</button>
      </div>
    </Modal>}
  </div>;
}

function selectedExternal(path: string) {
  return !isRootPath(path) && !isIndexPath(path);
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
