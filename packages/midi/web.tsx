import { Markdown } from "@earendil-works/elanor-markdown/react";
import { defineFacet, sessionOf, Translations } from "@earendil-works/pi-roam/v1";
import { appView, ErrorLine, homePath, useAction, useHeld, useLinkHref, useLinks, useNarrowViewport } from "@earendil-works/pi-roam/v1/web";
import { useRoute } from "@earendil-works/pi-roam/v1/web/kit";
import { CodingRailSections } from "@earendil-works/pi-roam/v1/web/coding";
import { useEffect, useMemo, useState } from "react";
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
  evidence?: string; version: number;
};
type Run = {
  id: string; session: string; started: number; finished?: number; status: string; model?: string; provider?: string;
  entries: number; input: number; output: number; cacheRead: number; cacheWrite: number; duration: number;
  changes: number; skipped: number; error?: string; fromCursor: number; toCursor: number;
};
type Status = {
  verification: { ok: boolean; problem?: string }; paused: boolean;
  counts: { files: number; core: number; topics: number }; runs: Run[];
  pending: { session: string; status: string; error?: string; updatedAt: number }[];
  syncing: boolean; pendingCount: number;
};
type Args = {
  action: string; path: string; title: string; description: string; content: string; links: string;
  expectedVersion: string; changeId: string; side: string; query: string; paused: string; text: string; limit: string;
};
const EMPTY_ARGS: Args = {
  action: "", path: "", title: "", description: "", content: "", links: "",
  expectedVersion: "", changeId: "", side: "", query: "", paused: "", text: "", limit: "",
};

function shortTime(at: number) {
  const date = new Date(at);
  const now = Date.now();
  const diff = now - at;
  if (diff >= 0 && diff < 86_400_000) return date.toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });
  return date.toLocaleDateString([], { month: "short", day: "numeric" });
}
function fullTime(at: number) {
  return new Date(at).toLocaleString([], { year: "numeric", month: "short", day: "numeric", hour: "2-digit", minute: "2-digit" });
}
function authorLabel(author: string) { return author === "owner" ? "You" : "Rill"; }

type DiffLine = { type: "same" | "add" | "remove"; text: string };
function diffLines(before: string | null, after: string | null): DiffLine[] {
  const left = (before ?? "").split("\n");
  const right = (after ?? "").split("\n");
  if (before === null) return right.map(text => ({ type: "add" as const, text }));
  if (after === null) return left.map(text => ({ type: "remove" as const, text }));
  if (left.length > 260 || right.length > 260) {
    const out: DiffLine[] = [];
    for (const line of left) out.push({ type: "remove", text: line });
    for (const line of right) out.push({ type: "add", text: line });
    return out;
  }
  const n = left.length, m = right.length;
  const dp: Uint32Array[] = Array.from({ length: n + 1 }, () => new Uint32Array(m + 1));
  for (let i = n - 1; i >= 0; i--) {
    for (let j = m - 1; j >= 0; j--) {
      dp[i]![j] = left[i] === right[j] ? dp[i + 1]![j + 1]! + 1 : Math.max(dp[i + 1]![j]!, dp[i]![j + 1]!);
    }
  }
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

function ChangeDiff({ change }: { change: Change }) {
  const lines = useMemo(() => diffLines(change.before, change.after), [change]);
  const shown = lines.slice(0, 400);
  return <div style={{ fontFamily: "ui-monospace, SFMono-Regular, Menlo, monospace", fontSize: 12, lineHeight: 1.55, maxHeight: 260, overflow: "auto", border: "1px solid var(--color-border, #e2e8f0)", borderRadius: 8, padding: "6px 0", background: "var(--color-surface, #fff)" }}>
    {shown.map((line, index) => (
      <div key={index} style={{
        whiteSpace: "pre-wrap", wordBreak: "break-word", padding: "0 8px",
        color: line.type === "add" ? "#166534" : line.type === "remove" ? "#991b1b" : "inherit",
        background: line.type === "add" ? "rgba(34,197,94,0.12)" : line.type === "remove" ? "rgba(239,68,68,0.12)" : "transparent",
      }}>
        <span style={{ userSelect: "none", opacity: 0.55, marginRight: 6 }}>{line.type === "add" ? "+" : line.type === "remove" ? "−" : " "}</span>
        {line.text || " "}
      </div>
    ))}
    {lines.length > shown.length && <div style={{ padding: "4px 8px", opacity: 0.6 }}>… {lines.length - shown.length} more lines</div>}
  </div>;
}

function Heatmap({ changes, weeks }: { changes: Change[]; weeks: number }) {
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
  const shade = (count: number) => count === 0 ? "var(--color-border, #e2e8f0)" : count === 1 ? "#93c5fd" : count === 2 ? "#60a5fa" : count === 3 ? "#3b82f6" : "#1d4ed8";
  const total = changes.filter(change => Date.now() - change.at < 183 * 86_400_000).length;
  return <div>
    <div style={{ display: "flex", gap: 2, overflow: "hidden" }}>
      {cells.map((column, index) => <div key={index} style={{ display: "flex", flexDirection: "column", gap: 2, flex: "0 0 auto" }}>
        {column.map(cell => <div key={cell.day} title={`${cell.day}: ${cell.count} change${cell.count === 1 ? "" : "s"}`}
          style={{ width: 7, height: 7, borderRadius: 2, background: shade(cell.count) }} />)}
      </div>)}
    </div>
    <div style={{ fontSize: 12, opacity: 0.65, marginTop: 4 }}>{total} change{total === 1 ? "" : "s"} in the last 6 months</div>
  </div>;
}

function GraphView({ docs, selectedPath, onSelect, narrow }: {
  docs: DocMeta[]; selectedPath: string | null; onSelect: (path: string) => void; narrow: boolean;
}) {
  const [zoom, setZoom] = useState(1);
  const layout = useMemo(() => {
    const existing = new Set(docs.map(doc => doc.path));
    const groups = new Map<string, DocMeta[]>();
    for (const doc of docs) {
      const key = doc.core ? "core" : doc.category;
      const list = groups.get(key) ?? [];
      list.push(doc);
      groups.set(key, list);
    }
    const keys = [...groups.keys()].sort((a, b) => a === "core" ? -1 : b === "core" ? 1 : a.localeCompare(b));
    const positions = new Map<string, { x: number; y: number; r: number; doc: DocMeta }>();
    const boxes: { x: number; y: number; w: number; h: number; label: string; count: number }[] = [];
    const cols = narrow ? 1 : 2;
    const groupWidth = narrow ? 278 : 390;
    const gap = narrow ? 16 : 28;
    const origin = narrow ? 10 : 20;
    let x = origin, y = origin, col = 0, rowY = origin, rowH = 0;
    for (const key of keys) {
      const list = groups.get(key)!;
      const colsInGroup = Math.min(3, Math.max(1, Math.ceil(Math.sqrt(list.length))));
      const rows = Math.ceil(list.length / colsInGroup);
      const cellW = (groupWidth - 30) / colsInGroup;
      const cellH = 78;
      const boxH = 34 + rows * cellH + 8;
      if (col >= cols) { col = 0; x = origin; y = rowY + rowH + gap; rowY = y; rowH = 0; }
      boxes.push({ x, y, w: groupWidth, h: boxH, label: key === "core" ? "Core memory" : key, count: list.length });
      list.sort((a, b) => a.path.localeCompare(b.path));
      for (let index = 0; index < list.length; index++) {
        const doc = list[index]!;
        const cx = x + 16 + (index % colsInGroup) * cellW + cellW / 2;
        const cy = y + 34 + Math.floor(index / colsInGroup) * cellH + cellH / 2;
        const r = Math.max(8, Math.min(24, Math.sqrt(Math.max(40, doc.size ?? 180)) / 5.5));
        positions.set(doc.path, { x: cx, y: cy, r, doc });
      }
      rowH = Math.max(rowH, boxH);
      x += groupWidth + gap;
      col++;
    }
    const edges: { from: string; to: string }[] = [];
    for (const doc of docs) {
      for (const raw of doc.links ?? []) {
        const target = raw.startsWith("#") ? `${doc.path.split("/").slice(0, -1).join("/")}/${raw.slice(1)}` : raw;
        if (existing.has(target) && target !== doc.path) edges.push({ from: doc.path, to: target });
      }
    }
    const width = Math.max(narrow ? 300 : 400, ...boxes.map(box => box.x + box.w + origin));
    const height = Math.max(320, ...boxes.map(box => box.y + box.h + origin));
    return { positions, boxes, edges, width, height };
  }, [docs, narrow]);

  if (docs.length === 0) return <EmptyMemory />;
  return <div style={{ minWidth: 0, width: "100%" }}>
    <div style={{ display: "flex", gap: 8, alignItems: "center", flexWrap: "wrap", marginBottom: 8, fontSize: 12 }}>
      <span style={{ display: "inline-flex", alignItems: "center", gap: 4 }}><span style={{ width: 10, height: 10, borderRadius: 5, background: "#2563eb", display: "inline-block" }} />Core</span>
      <span style={{ display: "inline-flex", alignItems: "center", gap: 4 }}><span style={{ width: 10, height: 10, borderRadius: 5, background: "#64748b", display: "inline-block" }} />External</span>
      <span style={{ opacity: 0.65, flex: "1 1 190px", minWidth: 0 }}>Node size follows file length. Links are real references stored in the files.</span>
      <span style={{ marginLeft: narrow ? 0 : "auto", display: "inline-flex", gap: 4 }}>
        <button type="button" aria-label="Zoom out" onClick={() => setZoom(value => Math.max(0.5, Number((value - 0.15).toFixed(2))))} style={smallButton}>−</button>
        <span style={{ minWidth: 40, textAlign: "center" }}>{Math.round(zoom * 100)}%</span>
        <button type="button" aria-label="Zoom in" onClick={() => setZoom(value => Math.min(2, Number((value + 0.15).toFixed(2))))} style={smallButton}>+</button>
        <button type="button" onClick={() => setZoom(1)} style={smallButton}>Reset</button>
      </span>
    </div>
    <div style={{ border: "1px solid var(--color-border, #e2e8f0)", borderRadius: 10, overflow: "auto", background: "var(--color-surface, #fff)", maxHeight: "68vh", minWidth: 0, width: "100%", boxSizing: "border-box" }}>
      <svg role="img" aria-label="Memory graph of files and their references" width={Math.round(layout.width * zoom)} height={Math.round(layout.height * zoom)} viewBox={`0 0 ${layout.width} ${layout.height}`} style={{ display: "block" }}>
        {layout.boxes.map(box => <g key={box.label}>
          <rect x={box.x} y={box.y} width={box.w} height={box.h} rx={10} fill="rgba(148,163,184,0.08)" stroke="#cbd5e1" strokeDasharray="4 4" />
          <text x={box.x + 12} y={box.y + 20} fontSize={12} fill="#475569" fontWeight={600}>{box.label} · {box.count}</text>
        </g>)}
        {layout.edges.map((edge, index) => {
          const a = layout.positions.get(edge.from), b = layout.positions.get(edge.to);
          if (!a || !b) return null;
          return <line key={index} x1={a.x} y1={a.y} x2={b.x} y2={b.y} stroke="#94a3b8" strokeWidth={1.2} strokeOpacity={0.7} />;
        })}
        {[...layout.positions.values()].map(node => {
          const selected = node.doc.path === selectedPath;
          const fill = node.doc.core ? "#2563eb" : "#64748b";
          const label = node.doc.path.split("/").pop()!.replace(/\.md$/u, "");
          return <g key={node.doc.path} role="button" tabIndex={0} aria-label={`${node.doc.title} (${node.doc.path})`}
            onClick={() => onSelect(node.doc.path)}
            onKeyDown={(event: { key: string; preventDefault(): void }) => { if (event.key === "Enter" || event.key === " ") { event.preventDefault(); onSelect(node.doc.path); } }}
            style={{ cursor: "pointer", outline: "none" }}>
            <title>{node.doc.title} — {node.doc.path}</title>
            <circle cx={node.x} cy={node.y} r={node.r} fill={selected ? "#f59e0b" : fill} fillOpacity={selected ? 1 : 0.9}
              stroke={selected ? "#92400e" : "#fff"} strokeWidth={selected ? 2.5 : 1.5} />
            <text x={node.x} y={node.y + node.r + 12} textAnchor="middle" fontSize={10} fill="#334155">{label.length > 18 ? label.slice(0, 16) + "…" : label}</text>
          </g>;
        })}
      </svg>
    </div>
  </div>;
}

const smallButton = {
  border: "1px solid var(--color-border, #cbd5e1)", background: "var(--color-surface, #fff)", color: "inherit",
  borderRadius: 6, padding: "2px 8px", cursor: "pointer", fontSize: 12,
} as const;

function EmptyMemory() {
  return <div style={{ padding: "40px 16px", textAlign: "center", opacity: 0.75, border: "1px dashed var(--color-border, #cbd5e1)", borderRadius: 10 }}>
    <div style={{ fontWeight: 600, marginBottom: 6 }}>No memories yet</div>
    <div>Chat with Rill in a private conversation about your projects, preferences and plans. Durable details are saved here automatically in the background.</div>
  </div>;
}

function MemoryPage() {
  const hold = useHeld(memory, {}, []);
  const action = useAction();
  const narrow = useNarrowViewport();
  const [tab, setTab] = useState<"files" | "graph" | "history">("files");
  const [docs, setDocs] = useState<DocMeta[]>([]);
  const [changes, setChanges] = useState<Change[]>([]);
  const [status, setStatus] = useState<Status | null>(null);
  const [paused, setPaused] = useState(false);
  const [search, setSearch] = useState("");
  const [searchPaths, setSearchPaths] = useState<Set<string> | null>(null);
  const [selectedPath, setSelectedPath] = useState<string | null>(null);
  const [detail, setDetail] = useState<{ doc: DocFull; changes: Change[] } | null>(null);
  const [editing, setEditing] = useState(false);
  const [draftTitle, setDraftTitle] = useState("");
  const [draftDescription, setDraftDescription] = useState("");
  const [draftContent, setDraftContent] = useState("");
  const [selectedChange, setSelectedChange] = useState<number | null>(null);
  const [confirm, setConfirm] = useState<string | null>(null);
  const [notice, setNotice] = useState("");
  const [manageOpen, setManageOpen] = useState(false);
  const [backupText, setBackupText] = useState("");
  const [loaded, setLoaded] = useState(false);

  const call = async (ctx: any, actionName: string, fields: Partial<Args> = {}) => {
    if (hold.kind !== "ready") throw Error("Memory is not ready yet.");
    return JSON.parse(await hold.held.plain.manage({ ...EMPTY_ARGS, action: actionName, ...fields }, ctx));
  };
  const refresh = async (ctx: any) => {
    const data = await call(ctx, "files");
    setDocs(data.docs ?? []);
    setChanges(data.changes ?? []);
    setPaused(!!data.paused);
    const state = await call(ctx, "status");
    setStatus(state);
  };
  const openDoc = async (ctx: any, path: string) => {
    setSelectedPath(path);
    setEditing(false);
    setConfirm(null);
    const data = await call(ctx, "file", { path });
    setDetail({ doc: data.doc, changes: data.changes ?? [] });
  };
  const loadInitial = () => {
    if (hold.kind !== "ready" || loaded) return;
    action.run(async ctx => {
      await refresh(ctx);
      setLoaded(true);
    });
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
    if (hold.kind !== "ready" || !loaded) return;
    const timer = setInterval(() => {
      action.run(async ctx => {
        const state = await call(ctx, "status");
        setStatus(state);
        if (!editing) {
          const data = await call(ctx, "files");
          setDocs(data.docs ?? []);
          setChanges(data.changes ?? []);
          setPaused(!!data.paused);
        }
      });
    }, 6000);
    return () => clearInterval(timer);
  }, [hold.kind, loaded, editing]);

  const grouped = useMemo(() => {
    const core = docs.filter(doc => doc.core);
    const topics = docs.filter(doc => !doc.core);
    const categories = new Map<string, DocMeta[]>();
    for (const doc of topics) {
      const list = categories.get(doc.category) ?? [];
      list.push(doc);
      categories.set(doc.category, list);
    }
    return { core, categories: [...categories.entries()].sort((a, b) => a[0].localeCompare(b[0])) };
  }, [docs]);
  const filtered = useMemo(() => {
    if (!search.trim()) return null;
    if (searchPaths) return searchPaths;
    const q = search.trim().toLowerCase();
    return new Set(docs.filter(doc =>
      [doc.title, doc.description, doc.path, doc.legacy?.id ?? ""].join(" ").toLowerCase().includes(q)).map(doc => doc.path));
  }, [docs, search, searchPaths]);
  const activeChange = useMemo(() => changes.find(change => change.id === selectedChange) ?? null, [changes, selectedChange]);
  const latestRun = status?.runs?.[0];

  if (hold.kind === "failed") return <div style={{ padding: 24 }}><ErrorLine text={hold.error} /></div>;
  if (hold.kind !== "ready") return <div style={{ padding: 24, opacity: 0.7 }}>Loading memory…</div>;

  const saveEdit = () => action.run(async ctx => {
    if (!detail) return;
    const saved = await call(ctx, "save", {
      path: detail.doc.path, title: draftTitle, description: draftDescription, content: draftContent,
      links: JSON.stringify(detail.doc.links ?? []), expectedVersion: String(detail.doc.version),
    });
    await refresh(ctx);
    await openDoc(ctx, saved.path);
    setNotice("Memory saved.");
  });
  const deleteDoc = () => action.run(async ctx => {
    if (!detail) return;
    await call(ctx, "delete", { path: detail.doc.path, expectedVersion: String(detail.doc.version) });
    setDetail(null);
    setSelectedPath(null);
    setEditing(false);
    setConfirm(null);
    await refresh(ctx);
    setNotice("Memory deleted and forgotten.");
  });
  const restoreChange = (change: Change) => action.run(async ctx => {
    await call(ctx, "restore-change", { changeId: String(change.id), side: "before" });
    setConfirm(null);
    setNotice("Memory change restored.");
    await refresh(ctx);
    if (selectedPath) await openDoc(ctx, selectedPath);
  });
  const togglePause = () => action.run(async ctx => {
    const data = await call(ctx, "set-paused", { paused: paused ? "0" : "1" });
    setPaused(!!data.paused);
    await refresh(ctx);
    setNotice(data.paused ? "Automatic learning and memory use are paused." : "Automatic learning resumed.");
  });
  const exportBackup = () => action.run(async ctx => {
    const text = await call(ctx, "export");
    const blob = new Blob([typeof text === "string" ? text : JSON.stringify(text)], { type: "application/json" });
    const link = document.createElement("a");
    link.href = URL.createObjectURL(blob);
    link.download = "rill-memory-backup.json";
    link.click();
    setTimeout(() => URL.revokeObjectURL(link.href), 1000);
    setNotice("Backup exported.");
  });
  const restoreBackup = () => action.run(async ctx => {
    if (!backupText.trim()) throw Error("Choose a backup file first.");
    const report = await call(ctx, "restore-backup", { text: backupText });
    await refresh(ctx);
    setNotice(`Restored ${report.restored?.length ?? 0} file(s)${report.skipped?.length ? `; skipped ${report.skipped.length}` : ""}.`);
  });
  const deleteAll = () => action.run(async ctx => {
    const result = await call(ctx, "delete-all");
    setDetail(null); setSelectedPath(null); setConfirm(null);
    await refresh(ctx);
    setNotice(`Deleted ${result.deleted ?? 0} memory file(s). Forgotten topics will not be recreated automatically.`);
  });

  const selectNode = (path: string) => {
    setTab("files");
    action.run(async ctx => {
      await openDoc(ctx, path);
    });
  };
  const beginEdit = () => {
    if (!detail) return;
    setDraftTitle(detail.doc.title);
    setDraftDescription(detail.doc.description ?? "");
    setDraftContent(detail.doc.content);
    setEditing(true);
  };

  const tabButton = (id: "files" | "graph" | "history", label: string) => <button
    type="button" role="tab" aria-selected={tab === id}
    onClick={() => setTab(id)}
    style={{
      border: "none", background: tab === id ? "var(--color-fill-subtle, rgba(37,99,235,0.10))" : "transparent",
      color: "inherit", fontWeight: tab === id ? 600 : 400, padding: "6px 12px", borderRadius: 7, cursor: "pointer", fontSize: 13,
    }}>{label}</button>;

  const changesPanel = (showHeading: boolean) => <div style={{ display: "grid", gap: 10 }}>
    {showHeading && <div style={{ fontWeight: 600, fontSize: 14 }}>Recent changes</div>}
    <Heatmap changes={changes} weeks={narrow ? 13 : 26} />
    <div style={{ display: "grid", gap: 4, maxHeight: narrow ? 220 : 200, overflow: "auto", paddingRight: 2 }}>
      {changes.length === 0 && <div style={{ fontSize: 12, opacity: 0.65 }}>Changes appear here after Rill learns or you edit memory.</div>}
      {changes.slice(0, 80).map(change => <button key={change.id} type="button" onClick={() => setSelectedChange(change.id)}
        style={{
          textAlign: "left", border: "1px solid var(--color-border, #e2e8f0)", borderRadius: 8, padding: "6px 8px",
          background: selectedChange === change.id ? "var(--color-fill-subtle, rgba(37,99,235,0.08))" : "var(--color-surface, #fff)",
          color: "inherit", cursor: "pointer", display: "grid", gap: 2,
        }}>
        <span style={{ fontSize: 12, fontWeight: 600, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>{change.path}</span>
        <span style={{ fontSize: 11, opacity: 0.75 }}>{authorLabel(change.author)} · {change.summary} · {shortTime(change.at)}</span>
      </button>)}
    </div>
    {activeChange && <div style={{ display: "grid", gap: 8, borderTop: "1px solid var(--color-border, #e2e8f0)", paddingTop: 10 }}>
      <div style={{ display: "flex", justifyContent: "space-between", gap: 8, alignItems: "center" }}>
        <div style={{ fontWeight: 600, fontSize: 13, overflowWrap: "anywhere" }}>{activeChange.path}</div>
        <span style={{ fontSize: 11, padding: "2px 6px", borderRadius: 10, background: activeChange.author === "owner" ? "rgba(245,158,11,0.16)" : "rgba(37,99,235,0.12)" }}>{authorLabel(activeChange.author)}</span>
      </div>
      <div style={{ fontSize: 12, opacity: 0.75 }}>{fullTime(activeChange.at)} · v{activeChange.version} · {activeChange.operation}</div>
      <div style={{ fontSize: 12 }}>{activeChange.summary}</div>
      {activeChange.evidence && <div style={{ fontSize: 12, fontStyle: "italic", opacity: 0.85, borderLeft: "3px solid var(--color-border, #cbd5e1)", paddingLeft: 8 }}>“{activeChange.evidence}”</div>}
      {(activeChange.session || activeChange.entry) && <div style={{ fontSize: 11, opacity: 0.65, overflowWrap: "anywhere" }}>
        Source: chat {activeChange.session ? activeChange.session.slice(0, 13) : "—"} · entry {activeChange.entry ?? "—"}
      </div>}
      <ChangeDiff change={activeChange} />
      {confirm === `restore:${activeChange.id}` ? <div style={{ display: "flex", gap: 6, fontSize: 12 }}>
        <button type="button" onClick={() => restoreChange(activeChange)} style={smallButton}>{activeChange.operation === "delete" ? "Restore this file" : "Undo this change"}</button>
        <button type="button" onClick={() => setConfirm(null)} style={smallButton}>Cancel</button>
      </div> : <div>
        <button type="button" onClick={() => setConfirm(`restore:${activeChange.id}`)} style={smallButton}>
          {activeChange.operation === "delete" ? "Restore this file" : "Undo this change"}
        </button>
      </div>}
    </div>}
  </div>;

  const filesPanel = <div style={{ display: "grid", gridTemplateColumns: narrow ? "1fr" : "minmax(190px, 230px) minmax(0, 1fr)", gap: 14, alignItems: "start" }}>
    <div style={{ display: "grid", gap: 8, border: narrow ? "1px solid var(--color-border, #e2e8f0)" : "none", borderRadius: 10, padding: narrow ? 10 : 0 }}>
      <input aria-label="Search memory files" placeholder="Search memory…" value={search} onChange={event => setSearch(event.target.value)}
        style={{ width: "100%", boxSizing: "border-box", padding: "6px 8px", borderRadius: 7, border: "1px solid var(--color-border, #cbd5e1)", background: "var(--color-surface, #fff)", color: "inherit" }} />
      {docs.length === 0 ? <EmptyMemory /> : <>
        {search.trim() && filtered && filtered.size === 0 && <div style={{ fontSize: 12, opacity: 0.7 }}>No memory file matches “{search.trim()}”.</div>}
        <div style={{ display: "grid", gap: 10, fontSize: 13 }}>
        <FileGroup label={`Core memory · ${grouped.core.length}`} docs={grouped.core.filter(doc => !filtered || filtered.has(doc.path))}
          selectedPath={selectedPath} onOpen={path => action.run(async ctx => { setTab("files"); await openDoc(ctx, path); })} />
        <div style={{ fontWeight: 600, opacity: 0.7, fontSize: 12 }}>External memory · {docs.length - grouped.core.length}</div>
        {grouped.categories.map(([category, list]) => {
          const visible = list.filter(doc => !filtered || filtered.has(doc.path));
          if (visible.length === 0) return null;
          return <div key={category} style={{ display: "grid", gap: 3 }}>
            <div style={{ fontSize: 11, opacity: 0.6, paddingLeft: 2 }}>{category}</div>
            {visible.map(doc => <FileRow key={doc.path} doc={doc} active={selectedPath === doc.path}
              onOpen={() => action.run(async ctx => { setTab("files"); await openDoc(ctx, doc.path); })}
              titleOverride={doc.title} />)}
          </div>;
        })}
      </div>
      </>}
    </div>
    <div style={{ minWidth: 0, border: "1px solid var(--color-border, #e2e8f0)", borderRadius: 10, padding: 14, background: "var(--color-surface, #fff)" }}>
      {!detail ? <div style={{ opacity: 0.7, fontSize: 13, padding: "24px 4px" }}>
        {docs.length ? "Choose a memory file to browse its Markdown, source and history." : "No memory file is selected."}
      </div> : <>
        <div style={{ display: "flex", gap: 8, alignItems: "flex-start", flexWrap: "wrap", marginBottom: 8 }}>
          <div style={{ minWidth: 0, flex: "1 1 200px" }}>
            <div style={{ fontWeight: 600, fontSize: 17, overflowWrap: "anywhere" }}>{detail.doc.title}</div>
            <div style={{ fontSize: 12, opacity: 0.65, overflowWrap: "anywhere" }}>{detail.doc.path} · v{detail.doc.version} · {fullTime(detail.doc.updatedAt)}</div>
          </div>
          <span style={{ fontSize: 11, padding: "2px 8px", borderRadius: 10, background: detail.doc.core ? "rgba(37,99,235,0.14)" : "rgba(100,116,139,0.14)" }}>{detail.doc.core ? "Core" : "External"}</span>
          {!editing && <div style={{ display: "flex", gap: 6 }}>
            <button type="button" onClick={beginEdit} style={smallButton}>Edit</button>
            {confirm === "doc" ? <>
              <button type="button" onClick={deleteDoc} style={smallButton}>Confirm delete</button>
              <button type="button" onClick={() => setConfirm(null)} style={smallButton}>Cancel</button>
            </> : <button type="button" onClick={() => setConfirm("doc")} style={smallButton}>Delete</button>}
          </div>}
        </div>
        {detail.doc.description && <div style={{ fontSize: 13, opacity: 0.8, marginBottom: 10 }}>{detail.doc.description}</div>}
        {!editing && <div style={{ fontSize: 12, opacity: 0.7, marginBottom: 10 }}>
          {detail.doc.legacy?.id ? <span>Old memory ID {detail.doc.legacy.id} · </span> : null}
          {detail.changes[0] && <span>Last changed by {authorLabel(detail.changes[0].author)}: {detail.changes[0].summary}{detail.changes[0].session ? ` (chat ${detail.changes[0].session.slice(0, 13)})` : ""}</span>}
        </div>}
        {detail.doc.links?.length > 0 && !editing && <div style={{ fontSize: 12, marginBottom: 10, display: "flex", gap: 6, flexWrap: "wrap" }}>
          <span style={{ opacity: 0.65 }}>Links:</span>
          {detail.doc.links.map(link => <button key={link} type="button" onClick={() => action.run(async ctx => openDoc(ctx, link))}
            style={{ ...smallButton, padding: "1px 6px" }}>{link}</button>)}
        </div>}
        {editing ? <div style={{ display: "grid", gap: 8 }}>
          <input aria-label="Memory title" value={draftTitle} onChange={event => setDraftTitle(event.target.value)}
            style={{ padding: "6px 8px", borderRadius: 7, border: "1px solid var(--color-border, #cbd5e1)", background: "var(--color-surface, #fff)", color: "inherit", width: "100%", boxSizing: "border-box" }} />
          <input aria-label="Memory description" placeholder="Short description" value={draftDescription} onChange={event => setDraftDescription(event.target.value)}
            style={{ padding: "6px 8px", borderRadius: 7, border: "1px solid var(--color-border, #cbd5e1)", background: "var(--color-surface, #fff)", color: "inherit", width: "100%", boxSizing: "border-box" }} />
          <textarea aria-label="Memory content" value={draftContent} onChange={event => setDraftContent(event.target.value)} rows={14}
            style={{ width: "100%", boxSizing: "border-box", padding: 10, borderRadius: 7, border: "1px solid var(--color-border, #cbd5e1)", background: "var(--color-surface, #fff)", color: "inherit", fontFamily: "ui-monospace, SFMono-Regular, Menlo, monospace", fontSize: 12, resize: "vertical" }} />
          <div style={{ display: "flex", gap: 6 }}>
            <button type="button" onClick={saveEdit} disabled={action.pending} style={smallButton}>Save</button>
            <button type="button" onClick={() => setEditing(false)} style={smallButton}>Cancel</button>
          </div>
        </div> : <div style={{ overflowWrap: "anywhere", fontSize: 14, lineHeight: 1.6 }}>
          <Markdown text={detail.doc.content} />
        </div>}
      </>}
    </div>
  </div>;

  const historyPanel = <div style={{ border: "1px solid var(--color-border, #e2e8f0)", borderRadius: 10, padding: 14, background: "var(--color-surface, #fff)" }}>
    {changesPanel(true)}
  </div>;

  const managePanel = <div style={{ display: "grid", gap: 10, fontSize: 13 }}>
    <div style={{ display: "flex", gap: 8, flexWrap: "wrap", alignItems: "center" }}>
      <button type="button" onClick={togglePause} disabled={action.pending} style={smallButton}>{paused ? "Resume automatic learning" : "Pause automatic learning"}</button>
      <button type="button" onClick={exportBackup} disabled={action.pending} style={smallButton}>Export backup</button>
      <label style={{ ...smallButton, display: "inline-flex", alignItems: "center", gap: 6 }}>
        Choose backup
        <input type="file" accept=".json,application/json" style={{ display: "none" }} onChange={async event => {
          const file = event.target.files?.[0];
          if (file) setBackupText(await file.text());
        }} />
      </label>
      <button type="button" onClick={restoreBackup} disabled={!backupText || action.pending} style={smallButton}>Restore backup</button>
      {confirm === "all" ? <>
        <button type="button" onClick={deleteAll} disabled={action.pending} style={{ ...smallButton, color: "#b91c1c" }}>Confirm delete all</button>
        <button type="button" onClick={() => setConfirm(null)} style={smallButton}>Cancel</button>
      </> : <button type="button" onClick={() => setConfirm("all")} style={{ ...smallButton, color: "#b91c1c" }}>Delete all memory</button>}
    </div>
    {status && <div style={{ fontSize: 12, opacity: 0.75, display: "grid", gap: 3 }}>
      <div>Storage check: {status.verification.ok ? "ok" : status.verification.problem}</div>
      <div>Files: {status.counts.files} ({status.counts.core} core, {status.counts.topics} external) · pending chats: {status.pendingCount}</div>
      {latestRun && <div>Latest summary: {latestRun.status} · {latestRun.changes} changed, {latestRun.skipped} skipped · {latestRun.model || "current model"} · {latestRun.duration} ms · tokens in {latestRun.input} out {latestRun.output} cache {latestRun.cacheRead}/{latestRun.cacheWrite}{latestRun.error ? ` · ${latestRun.error}` : ""}</div>}
      {status.pending.length > 0 && <div>Waiting or retrying: {status.pending.map(item => `${item.session.slice(0, 8)} (${item.status}${item.error ? ": " + item.error : ""})`).join(", ")}</div>}
    </div>}
    <div style={{ fontSize: 12, opacity: 0.65 }}>
      Memory is stored privately in ~/.rill on this server. Pausing stops automatic learning and memory use in chats; it does not delete anything. Forgetting a file also blocks it from being recreated from old chats.
    </div>
  </div>;

  return <div style={{ padding: narrow ? 12 : "18px 22px", display: "grid", gap: 14, minWidth: 0, width: "100%", maxWidth: 1380, margin: "0 auto", boxSizing: "border-box" }}>
    <div style={{ display: "flex", gap: 10, alignItems: "flex-start", flexWrap: "wrap" }}>
      <div style={{ minWidth: 0, flex: "1 1 260px" }}>
        <h1 style={{ margin: 0, fontSize: 22, fontWeight: 650 }}>Memory</h1>
        <div style={{ fontSize: 13, opacity: 0.72, marginTop: 4 }}>
          Rill remembers durable details from your private chats. Core memory is always in reach; topic files are read when needed.
        </div>
      </div>
      <div style={{ display: "flex", gap: 6, alignItems: "center", flexWrap: "wrap" }}>
        {paused && <span style={{ fontSize: 12, padding: "2px 8px", borderRadius: 10, background: "rgba(245,158,11,0.18)" }}>Paused</span>}
        {status?.verification.ok === false && <span style={{ fontSize: 12, padding: "2px 8px", borderRadius: 10, background: "rgba(239,68,68,0.15)" }}>Storage needs attention</span>}
        <span style={{ fontSize: 12, opacity: 0.72 }}>{status?.syncing ? "Summarizing chats…" : status?.pendingCount ? `${status.pendingCount} chat(s) waiting to summarize` : "Memory up to date"}</span>
        <button type="button" onClick={() => action.run(async ctx => { await refresh(ctx); if (selectedPath) await openDoc(ctx, selectedPath); })} disabled={action.pending} style={smallButton}>Refresh</button>
        <button type="button" aria-expanded={manageOpen} onClick={() => setManageOpen(value => !value)} style={smallButton}>Manage</button>
      </div>
    </div>
    {notice && <div style={{ fontSize: 13, padding: "6px 10px", borderRadius: 8, background: "rgba(37,99,235,0.08)" }}>{notice}</div>}
    {status?.verification.ok === false && <div style={{ fontSize: 13, color: "#b91c1c" }}>{status.verification.problem}</div>}
    {manageOpen && <div style={{ border: "1px solid var(--color-border, #e2e8f0)", borderRadius: 10, padding: 12, background: "var(--color-surface, #fff)" }}>{managePanel}</div>}
    {narrow ? <>
      <div role="tablist" style={{ display: "flex", gap: 4, borderBottom: "1px solid var(--color-border, #e2e8f0)", paddingBottom: 6 }}>
        {tabButton("files", "Files")}{tabButton("graph", "Graph")}{tabButton("history", "History")}
      </div>
      {tab === "files" && filesPanel}
      {tab === "graph" && <div style={{ border: "1px solid var(--color-border, #e2e8f0)", borderRadius: 10, padding: 10, background: "var(--color-surface, #fff)" }}>
        <GraphView docs={docs} selectedPath={selectedPath} onSelect={selectNode} narrow />
      </div>}
      {tab === "history" && historyPanel}
    </> : <div style={{ display: "grid", gridTemplateColumns: "minmax(0, 1fr) minmax(280px, 380px)", gap: 16, alignItems: "start" }}>
      <div style={{ display: "grid", gap: 10, minWidth: 0 }}>
        <div role="tablist" style={{ display: "flex", gap: 4, borderBottom: "1px solid var(--color-border, #e2e8f0)", paddingBottom: 6 }}>
          {tabButton("files", "Files")}{tabButton("graph", "Graph")}
        </div>
        {tab === "files" ? filesPanel : <GraphView docs={docs} selectedPath={selectedPath} onSelect={selectNode} narrow={false} />}
      </div>
      <div style={{ border: "1px solid var(--color-border, #e2e8f0)", borderRadius: 10, padding: 14, background: "var(--color-surface, #fff)", maxHeight: "76vh", overflow: "auto" }}>
        {changesPanel(true)}
      </div>
    </div>}
    <ErrorLine text={action.error} />
  </div>;
}

function FileRow({ doc, active, onOpen }: { doc: DocMeta; active: boolean; onOpen: () => void; titleOverride?: string }) {
  return <button type="button" onClick={onOpen} title={doc.description || doc.path}
    style={{
      textAlign: "left", width: "100%", border: "1px solid transparent", borderRadius: 7, padding: "5px 7px",
      background: active ? "var(--color-fill-subtle, rgba(37,99,235,0.10))" : "transparent",
      color: "inherit", cursor: "pointer", display: "grid", gap: 1, minWidth: 0,
    }}>
    <span style={{ fontSize: 13, fontWeight: 500, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>{doc.title}</span>
    <span style={{ fontSize: 11, opacity: 0.6, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>{doc.path}</span>
  </button>;
}

function FileGroup({ label, docs, selectedPath, onOpen }: {
  label: string; docs: DocMeta[]; selectedPath: string | null; onOpen: (path: string) => void;
}) {
  return <div style={{ display: "grid", gap: 3 }}>
    <div style={{ fontWeight: 600, opacity: 0.7, fontSize: 12 }}>{label}</div>
    {docs.map(doc => <FileRow key={doc.path} doc={doc} active={selectedPath === doc.path} onOpen={() => onOpen(doc.path)} />)}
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
