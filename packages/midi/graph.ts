export type GraphDoc = {
  path: string;
  core: boolean;
  description?: string;
  size?: number;
  links?: string[];
};
export type GraphSkill = {
  id: string;
  name: string;
  description?: string;
  source?: string;
};
export type GraphNodeKind = "core" | "external" | "skill";
export type GraphNode = {
  id: string;
  kind: GraphNodeKind;
  label: string;
  path?: string;
  description: string;
  chars: number;
  group: string;
  r: number;
};
export type GraphEdge = { source: number; target: number };
export type GraphData = { nodes: GraphNode[]; edges: GraphEdge[]; groups: string[] };

export type PositionedNode = GraphNode & {
  targetX: number;
  targetY: number;
  x: number;
  y: number;
  vx: number;
  vy: number;
};
export type GraphGroup = {
  key: string;
  label: string;
  x: number;
  y: number;
  width: number;
  height: number;
  score: number;
  members: number;
};
export type GraphBounds = { minX: number; minY: number; maxX: number; maxY: number; width: number; height: number };
export type GraphLayout = {
  groups: GraphGroup[];
  nodes: PositionedNode[];
  edges: GraphEdge[];
  bounds: GraphBounds;
};

export type Point = { x: number; y: number };
export type ViewTransform = { x: number; y: number; k: number };
export type ViewportSize = { width: number; height: number };
export type ClientRectLike = { left: number; top: number; width: number; height: number };

export const VIEW_BOX = { width: 920, height: 560 } as const;
export const VIEW_CENTER: Point = { x: VIEW_BOX.width / 2, y: VIEW_BOX.height / 2 };
export const MIN_ZOOM = 0.12;
export const MAX_ZOOM = 2.4;
export const LABEL_MIN_SCALE = 0.33;
export const FIT_PADDING = 32;
export const FIT_MAX_SCALE = 1.25;
export const DOUBLE_CLICK_ZOOM = 1.35;

export const GROUP_LABEL_SPACE = 24;
export const GROUP_GAP = 24;
export const NODE_MARGIN = 10;
export const MIN_GROUP_WIDTH = 112;
export const MIN_GROUP_HEIGHT = 84;

export const GRAPH_ENTRANCE = {
  durationMs: 420,
  fromScale: 0.985,
  easing: "cubic-bezier(0.22, 1, 0.36, 1)",
} as const;

const GOLDEN_ANGLE = Math.PI * (3 - Math.sqrt(5));
const GROUP_SPIRAL_BASE = 60;
const GROUP_SPIRAL_X = 1.4;
const GROUP_SPIRAL_Y = 0.72;
const GROUP_SPIRAL_STEP = 0.3;
const GROUP_JITTER = 20;
const GROUP_ATTEMPTS = 512;
const GROUP_NODE_GAP = 24;
const GROUP_RADIUS_PADDING = 12;
const GROUP_PACKING = Math.PI * 0.78;
const NODE_JITTER_X = 10;
const NODE_JITTER_Y = 12;
const SCRAMBLE_X = 220;
const SCRAMBLE_Y = 200;
const LINK_DISTANCE = 90;
const LINK_STRENGTH = 0.02;
const TARGET_STRENGTH = 0.055;
const COLLIDE_STRENGTH = 0.9;
const COLLIDE_GAP = 26;
const ALPHA_START = 0.8;
const ALPHA_MIN = 0.003;
const ALPHA_DECAY = 0.018;
const VELOCITY_DECAY = 0.22;
const MOTION_STOP_STEP = 0.04;
const MIN_MOTION_TICKS = 12;

function fileName(path: string) {
  return path.split("/").at(-1)?.replace(/\.md$/u, "") ?? path;
}
function dirName(path: string) {
  return path.includes("/") ? path.split("/")[0]! : "";
}
function clamp(value: number, min: number, max: number) {
  return Math.max(min, Math.min(max, value));
}

/** FNV-1a hash mapped to [0, 1), giving stable pseudo-random placement for a given key. */
export function stableUnit(key: string) {
  let hash = 2166136261;
  for (let index = 0; index < key.length; index++) {
    hash ^= key.charCodeAt(index);
    hash = Math.imul(hash, 16777619);
  }
  return ((hash >>> 0) % 10000) / 10000;
}

function jitter(key: string, spread: number) {
  return (stableUnit(key) - 0.5) * spread;
}

/** Builds the semantic graph: core and external files, authorized Skills and real Markdown references. */
export function computeGraph(docs: readonly GraphDoc[], skills: readonly GraphSkill[]): GraphData {
  const raw: GraphNode[] = [];
  for (const doc of docs) {
    const chars = doc.size ?? 0;
    raw.push({
      id: doc.path,
      kind: doc.core ? "core" : "external",
      label: fileName(doc.path),
      path: doc.path,
      description: doc.description || doc.path,
      chars,
      group: doc.core ? "Core" : (dirName(doc.path) || "External"),
      r: clamp(8 + Math.sqrt(Math.max(0, chars)) / 8, 8, 17),
    });
  }
  for (const skill of skills) {
    raw.push({
      id: skill.id,
      kind: "skill",
      label: skill.name,
      description: skill.description || `Skill (${skill.source})`,
      chars: 0,
      group: "Skills",
      r: 8,
    });
  }
  const groups = [...new Set(raw.map(node => node.group))].sort((a, b) => a.localeCompare(b));
  const indexById = new Map(raw.map((node, index) => [node.id, index]));
  const edges: GraphEdge[] = [];
  const seen = new Set<string>();
  for (const doc of docs) {
    const from = indexById.get(doc.path);
    if (from === undefined) continue;
    for (const target of doc.links ?? []) {
      const to = indexById.get(target);
      if (to === undefined || to === from) continue;
      const key = from < to ? `${from}:${to}` : `${to}:${from}`;
      if (seen.has(key)) continue;
      seen.add(key);
      edges.push({ source: from, target: to });
    }
  }
  return { nodes: raw, edges, groups };
}

function firstGroupPosition(index: number, width: number, height: number, key: string, placed: GraphGroup[]): Point | null {
  const jitterX = jitter(`${key}:group:x`, GROUP_JITTER);
  const jitterY = jitter(`${key}:group:y`, GROUP_JITTER);
  for (let attempt = 0; attempt < GROUP_ATTEMPTS; attempt++) {
    const slot = index + attempt * GROUP_SPIRAL_STEP;
    const distance = GROUP_SPIRAL_BASE * Math.sqrt(slot);
    const angle = slot * GOLDEN_ANGLE;
    const x = VIEW_CENTER.x + Math.cos(angle) * distance * GROUP_SPIRAL_X - width / 2 + jitterX;
    const y = VIEW_CENTER.y + Math.sin(angle) * distance * GROUP_SPIRAL_Y - height / 2 + jitterY;
    if (!placed.some(group => rectsTooClose(x, y, width, height, group.x, group.y, group.width, group.height, GROUP_GAP))) {
      return { x, y };
    }
  }
  return null;
}

function rectsTooClose(x: number, y: number, width: number, height: number, otherX: number, otherY: number, otherWidth: number, otherHeight: number, gap: number) {
  return x - gap < otherX + otherWidth && x + width + gap > otherX && y - gap < otherY + otherHeight && y + height + gap > otherY;
}

function fallbackGroupPosition(width: number, height: number, placed: GraphGroup[]): Point {
  const bottom = placed.length ? Math.max(...placed.map(group => group.y + group.height)) : VIEW_CENTER.y;
  let y = bottom + GROUP_GAP;
  for (;;) {
    if (!placed.some(group => rectsTooClose(VIEW_CENTER.x - width / 2, y, width, height, group.x, group.y, group.width, group.height, GROUP_GAP))) {
      return { x: VIEW_CENTER.x - width / 2, y };
    }
    y += height + GROUP_GAP;
  }
}

function gridColumns(width: number, members: readonly number[], nodes: readonly GraphNode[]) {
  const longestLabel = Math.max(...members.map(index => nodes[index]!.label.length));
  const labelWidth = Math.min(110, Math.max(24, longestLabel * 5.8));
  const usable = width - 2 * NODE_MARGIN;
  return Math.max(1, Math.min(members.length, Math.floor((usable + 12) / Math.max(44, labelWidth + 6))));
}

/** Keeps a node circle wholly inside the allocated group box with the standard inner margin. */
export function clampNodeToGroup(x: number, y: number, radius: number, group: GraphGroup | undefined): Point {
  if (!group) return { x, y };
  const minX = group.x + NODE_MARGIN + radius;
  const maxX = group.x + group.width - NODE_MARGIN - radius;
  const minY = group.y + NODE_MARGIN + radius;
  const maxY = group.y + group.height - NODE_MARGIN - radius;
  return {
    x: maxX < minX ? group.x + group.width / 2 : clamp(x, minX, maxX),
    y: maxY < minY ? group.y + group.height / 2 : clamp(y, minY, maxY),
  };
}

/**
 * Places each group in a non-overlapping envelope, spreading member nodes inside their group
 * and starting them from a deterministic shuffled position that settles through the motion step.
 */
export function layoutGraph(data: GraphData): GraphLayout {
  const { nodes: sourceNodes, edges } = data;
  if (sourceNodes.length === 0) {
    return {
      groups: [],
      nodes: [],
      edges: [],
      bounds: { minX: 0, minY: 0, maxX: 1, maxY: 1, width: 1, height: 1 },
    };
  }
  const degrees = new Array<number>(sourceNodes.length).fill(0);
  for (const edge of edges) {
    if (degrees[edge.source] !== undefined) degrees[edge.source]!++;
    if (degrees[edge.target] !== undefined) degrees[edge.target]!++;
  }
  const memberIndexes = new Map<string, number[]>();
  sourceNodes.forEach((node, index) => {
    const list = memberIndexes.get(node.group) ?? [];
    list.push(index);
    memberIndexes.set(node.group, list);
  });
  const draftGroups = [...memberIndexes.entries()].map(([key, members]) => {
    let area = 0;
    let maxRadius = 0;
    let score = 0;
    for (const index of members) {
      const node = sourceNodes[index]!;
      const side = 2 * node.r + GROUP_NODE_GAP;
      area += side * side;
      maxRadius = Math.max(maxRadius, node.r);
      score += degrees[index] ?? 0;
    }
    const spread = Math.sqrt(area / GROUP_PACKING);
    const side = 2 * (spread + maxRadius + GROUP_RADIUS_PADDING);
    const width = Math.max(MIN_GROUP_WIDTH, Math.round(side));
    const columns = gridColumns(width, members, sourceNodes);
    const rows = Math.ceil(members.length / columns);
    const rowSpacing = 2 * maxRadius + COLLIDE_GAP;
    const height = Math.max(MIN_GROUP_HEIGHT, Math.round(side), rows * rowSpacing + 2 * NODE_MARGIN);
    return {
      key,
      label: key,
      members: members.length,
      memberIndexes: members,
      score,
      width,
      height,
    };
  });
  draftGroups.sort((a, b) =>
    b.score - a.score || b.members - a.members || a.key.localeCompare(b.key));
  const groups: GraphGroup[] = [];
  for (let index = 0; index < draftGroups.length; index++) {
    const draft = draftGroups[index]!;
    const position = firstGroupPosition(index, draft.width, draft.height, draft.key, groups)
      ?? fallbackGroupPosition(draft.width, draft.height, groups);
    groups.push({
      key: draft.key,
      label: draft.label,
      x: position.x,
      y: position.y,
      width: draft.width,
      height: draft.height,
      score: draft.score,
      members: draft.members,
    });
  }
  const groupByKey = new Map(groups.map(group => [group.key, group]));
  const placedNodes: PositionedNode[] = sourceNodes.map(node => ({
    ...node,
    targetX: 0,
    targetY: 0,
    x: 0,
    y: 0,
    vx: 0,
    vy: 0,
  }));
  for (const group of groups) {
    const members = (memberIndexes.get(group.key) ?? []).slice().sort((left, right) => {
      const a = sourceNodes[left]!;
      const b = sourceNodes[right]!;
      return (degrees[right] ?? 0) - (degrees[left] ?? 0) || b.chars - a.chars || a.id.localeCompare(b.id);
    });
    const columns = gridColumns(group.width, members, sourceNodes);
    const rows = Math.ceil(members.length / columns);
    const cellWidth = (group.width - 2 * NODE_MARGIN) / columns;
    const cellHeight = (group.height - 2 * NODE_MARGIN) / rows;
    members.forEach((nodeIndex, order) => {
      const node = placedNodes[nodeIndex]!;
      const row = Math.floor(order / columns);
      const column = order % columns;
      const inRow = Math.min(columns, members.length - row * columns);
      const rowOffset = ((columns - inRow) * cellWidth) / 2;
      const target = clampNodeToGroup(
        group.x + NODE_MARGIN + rowOffset + (column + 0.5) * cellWidth + jitter(`${node.id}:x`, NODE_JITTER_X * 0.35),
        group.y + NODE_MARGIN + (row + 0.5) * cellHeight + jitter(`${node.id}:y`, NODE_JITTER_Y * 0.35),
        node.r,
        groupByKey.get(group.key),
      );
      const start = clampNodeToGroup(
        target.x + jitter(`${node.id}:scramble:x`, SCRAMBLE_X),
        target.y + jitter(`${node.id}:scramble:y`, SCRAMBLE_Y),
        node.r,
        groupByKey.get(group.key),
      );
      node.targetX = target.x;
      node.targetY = target.y;
      node.x = start.x;
      node.y = start.y;
    });
  }
  const bounds = layoutBounds(groups);
  return { groups, nodes: placedNodes, edges: edges.map(edge => ({ ...edge })), bounds };
}

export function layoutBounds(groups: readonly GraphGroup[]): GraphBounds {
  if (groups.length === 0) return { minX: 0, minY: 0, maxX: 1, maxY: 1, width: 1, height: 1 };
  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  for (const group of groups) {
    minX = Math.min(minX, group.x);
    maxX = Math.max(maxX, group.x + group.width);
    minY = Math.min(minY, group.y - GROUP_LABEL_SPACE);
    maxY = Math.max(maxY, group.y + group.height);
  }
  return { minX, minY, maxX, maxY, width: maxX - minX, height: maxY - minY };
}

/**
 * Encloses the current member nodes inside each allocated group box. The displayed boxes stay
 * subsets of their non-overlapping group envelopes, so they cannot overlap even while nodes settle.
 */
export function displayGroupBoxes(groups: readonly GraphGroup[], nodes: readonly PositionedNode[]): GraphGroup[] {
  const members = new Map<string, PositionedNode[]>();
  for (const node of nodes) {
    const list = members.get(node.group) ?? [];
    list.push(node);
    members.set(node.group, list);
  }
  return groups.map(group => {
    const list = members.get(group.key);
    if (!list || list.length === 0) return { ...group };
    let minX = Infinity;
    let maxX = -Infinity;
    let minY = Infinity;
    let maxY = -Infinity;
    for (const node of list) {
      minX = Math.min(minX, node.x - node.r);
      maxX = Math.max(maxX, node.x + node.r);
      minY = Math.min(minY, node.y - node.r);
      maxY = Math.max(maxY, node.y + node.r);
    }
    const left = Math.max(group.x, minX - 16);
    const top = Math.max(group.y, minY - 14);
    const right = Math.min(group.x + group.width, maxX + 16);
    const bottom = Math.min(group.y + group.height, maxY + 14);
    const width = clamp(right - left, Math.min(72, group.width), group.width);
    const height = clamp(bottom - top, Math.min(58, group.height), group.height);
    const x = clamp(left, group.x, group.x + group.width - width);
    const y = clamp(top, group.y, group.y + group.height - height);
    return { ...group, x, y, width, height };
  });
}

export type GraphMotion = {
  nodes: PositionedNode[];
  edges: GraphEdge[];
  groups: GraphGroup[];
  alpha: number;
  ticks: number;
  active: boolean;
  reducedMotion: boolean;
};
export type GraphMotionOptions = {
  reducedMotion?: boolean;
  previous?: ReadonlyMap<string, Point>;
};

function motionStep(motion: GraphMotion): { nodes: PositionedNode[]; alpha: number; ticks: number; active: boolean } {
  const nodes = motion.nodes.map(node => ({ ...node }));
  const groupByKey = new Map(motion.groups.map(group => [group.key, group]));
  const alpha = motion.alpha;
  for (const edge of motion.edges) {
    const a = nodes[edge.source];
    const b = nodes[edge.target];
    if (!a || !b) continue;
    let dx = b.x - a.x;
    let dy = b.y - a.y;
    let distance = Math.hypot(dx, dy);
    if (distance < 0.01) {
      dx = 0.01;
      dy = 0;
      distance = 0.01;
    }
    const pull = ((distance - LINK_DISTANCE) / distance) * alpha * LINK_STRENGTH;
    a.vx += dx * pull;
    a.vy += dy * pull;
    b.vx -= dx * pull;
    b.vy -= dy * pull;
  }
  for (const node of nodes) {
    node.vx += (node.targetX - node.x) * alpha * TARGET_STRENGTH;
    node.vy += (node.targetY - node.y) * alpha * TARGET_STRENGTH;
  }
  for (let i = 0; i < nodes.length; i++) {
    for (let j = i + 1; j < nodes.length; j++) {
      const a = nodes[i]!;
      const b = nodes[j]!;
      if (a.group !== b.group) continue;
      let dx = b.x - a.x;
      let dy = b.y - a.y;
      let distance = Math.hypot(dx, dy);
      if (distance < 0.01) {
        dx = 0.01;
        dy = 0;
        distance = 0.01;
      }
      const minimum = a.r + b.r + COLLIDE_GAP;
      if (distance < minimum) {
        const push = ((minimum - distance) / distance) * 0.5 * COLLIDE_STRENGTH * alpha;
        a.vx -= dx * push;
        a.vy -= dy * push;
        b.vx += dx * push;
        b.vy += dy * push;
      }
    }
  }
  for (const node of nodes) {
    node.vx *= VELOCITY_DECAY;
    node.vy *= VELOCITY_DECAY;
    node.x += node.vx;
    node.y += node.vy;
    const clamped = clampNodeToGroup(node.x, node.y, node.r, groupByKey.get(node.group));
    if (clamped.x !== node.x) node.vx = 0;
    if (clamped.y !== node.y) node.vy = 0;
    node.x = clamped.x;
    node.y = clamped.y;
  }
  for (let pass = 0; pass < 3; pass++) {
    for (let i = 0; i < nodes.length; i++) {
      for (let j = i + 1; j < nodes.length; j++) {
        const a = nodes[i]!;
        const b = nodes[j]!;
        if (a.group !== b.group) continue;
        let dx = b.x - a.x;
        let dy = b.y - a.y;
        let distance = Math.hypot(dx, dy);
        if (distance < 0.01) {
          dx = 0.01;
          dy = 0;
          distance = 0.01;
        }
        const minimum = a.r + b.r + COLLIDE_GAP;
        if (distance < minimum) {
          const push = ((minimum - distance) / distance) * 0.5 * 0.6;
          const movedA = clampNodeToGroup(a.x - dx * push, a.y - dy * push, a.r, groupByKey.get(a.group));
          const movedB = clampNodeToGroup(b.x + dx * push, b.y + dy * push, b.r, groupByKey.get(b.group));
          a.x = movedA.x;
          a.y = movedA.y;
          b.x = movedB.x;
          b.y = movedB.y;
        }
      }
    }
  }
  let maxStep = 0;
  for (let index = 0; index < nodes.length; index++) {
    const before = motion.nodes[index]!;
    const after = nodes[index]!;
    maxStep = Math.max(maxStep, Math.hypot(after.x - before.x, after.y - before.y));
  }
  const nextAlpha = alpha * (1 - ALPHA_DECAY);
  const ticks = motion.ticks + 1;
  const active = nextAlpha >= ALPHA_MIN && (ticks < MIN_MOTION_TICKS || maxStep >= MOTION_STOP_STEP);
  return { nodes, alpha: nextAlpha, ticks, active };
}

/** Creates the initial motion state from the shuffled layout positions, or from previous positions after a refresh. */
export function createGraphMotion(layout: GraphLayout, options: GraphMotionOptions = {}): GraphMotion {
  const groupByKey = new Map(layout.groups.map(group => [group.key, group]));
  const nodes = layout.nodes.map(node => {
    const previous = options.previous?.get(node.id);
    const base = previous
      ? clampNodeToGroup(previous.x, previous.y, node.r, groupByKey.get(node.group))
      : { x: node.x, y: node.y };
    return { ...node, x: base.x, y: base.y, vx: 0, vy: 0 };
  });
  const motion: GraphMotion = {
    nodes,
    edges: layout.edges,
    groups: layout.groups,
    alpha: ALPHA_START,
    ticks: 0,
    active: true,
    reducedMotion: options.reducedMotion === true,
  };
  if (motion.reducedMotion) return settleGraphMotion(motion);
  return motion;
}

/** Advances one simulation tick used by the graph entrance and refresh settle animation. */
export function stepGraphMotion(motion: GraphMotion): GraphMotion {
  if (!motion.active) return motion;
  return { ...motion, ...motionStep(motion) };
}

/** Runs the settle step synchronously to a stable state, for reduced motion and view reset. */
export function settleGraphMotion(motion: GraphMotion, maxTicks = 600): GraphMotion {
  let current = { ...motion, active: true };
  for (let tick = 0; tick < maxTicks && current.active; tick++) current = stepGraphMotion(current);
  return { ...current, active: false };
}

export type LabelRect = { left: number; right: number; top: number; bottom: number };

/** Chooses where each visible node label sits so readable screen-size labels do not overlap at any zoom. */
export function placeGraphLabels(
  nodes: readonly PositionedNode[],
  view: ViewTransform,
  visible: ReadonlySet<string>,
  priority: ReadonlySet<string> = new Set(),
  obstacles: readonly LabelRect[] = [],
  bounds: ViewportSize | undefined = undefined,
): Map<string, Point> {
  const scale = Math.max(view.k, 0.05);
  const items = nodes.filter(node => visible.has(node.id)).map(node => ({
    node,
    cx: view.x + node.x * scale,
    cy: view.y + node.y * scale,
    r: node.r * scale,
    width: Math.min(180, Math.max(18, node.label.length * 6.8 + 4)),
  }));
  items.sort((a, b) =>
    Number(priority.has(b.node.id)) - Number(priority.has(a.node.id))
    || a.cy - b.cy || a.cx - b.cx || a.node.id.localeCompare(b.node.id));
  const placed: LabelRect[] = obstacles.map(rect => ({ ...rect }));
  const overlaps = (rect: LabelRect) =>
    placed.some(other => rect.left < other.right + 2 && rect.right > other.left - 2
      && rect.top < other.bottom + 2 && rect.bottom > other.top - 2);
  const inside = (rect: LabelRect) => !bounds
    || (rect.left >= 4 && rect.right <= bounds.width - 4 && rect.top >= 4 && rect.bottom <= bounds.height - 4);
  const placements = new Map<string, Point>();
  for (const item of items) {
    const candidates: Point[] = [
      { x: 0, y: item.r + 12 },
      { x: 0, y: -(item.r + 3) },
      { x: 0, y: item.r + 25 },
      { x: 0, y: -(item.r + 16) },
      { x: item.width / 2 + item.r + 4, y: 2 },
      { x: -(item.width / 2 + item.r + 4), y: 2 },
    ];
    let chosen = candidates[0]!;
    let assigned = false;
    for (const candidate of candidates) {
      const rect = {
        left: item.cx + candidate.x - item.width / 2,
        right: item.cx + candidate.x + item.width / 2,
        top: item.cy + candidate.y - 10,
        bottom: item.cy + candidate.y + 3,
      };
      if (overlaps(rect) || !inside(rect)) continue;
      placed.push(rect);
      chosen = candidate;
      assigned = true;
      break;
    }
    if (!assigned) {
      placed.push({
        left: item.cx + chosen.x - item.width / 2,
        right: item.cx + chosen.x + item.width / 2,
        top: item.cy + chosen.y - 10,
        bottom: item.cy + chosen.y + 3,
      });
    }
    placements.set(item.node.id, { x: chosen.x / scale, y: chosen.y / scale });
  }
  return placements;
}

export function clampZoom(k: number) {
  return clamp(k, MIN_ZOOM, MAX_ZOOM);
}

export type ViewInsets = { top: number; right: number; bottom: number; left: number };

/**
 * Fits all group envelopes inside the usable area left after the panel's overlays (legend, controls, tooltip).
 * The graph stays centered in that usable area rather than in the whole panel, and never deforms with the panel.
 */
export function fitViewIn(
  bounds: GraphBounds,
  viewport: ViewportSize = VIEW_BOX,
  insets: ViewInsets = { top: FIT_PADDING, right: FIT_PADDING, bottom: FIT_PADDING, left: FIT_PADDING },
  maxScale = FIT_MAX_SCALE,
): ViewTransform {
  if (!(bounds.width > 0) || !(bounds.height > 0)) return { x: 0, y: 0, k: 1 };
  const availableWidth = Math.max(1, viewport.width - insets.left - insets.right);
  const availableHeight = Math.max(1, viewport.height - insets.top - insets.bottom);
  const k = clamp(Math.min(availableWidth / bounds.width, availableHeight / bounds.height), MIN_ZOOM, maxScale);
  return {
    k,
    x: insets.left + availableWidth / 2 - ((bounds.minX + bounds.maxX) / 2) * k,
    y: insets.top + availableHeight / 2 - ((bounds.minY + bounds.maxY) / 2) * k,
  };
}

/** Fits all group envelopes inside the view box with padding and centers them at the view center. */
export function fitView(bounds: GraphBounds, viewport: ViewportSize = VIEW_BOX, padding = FIT_PADDING): ViewTransform {
  return fitViewIn(bounds, viewport, { top: padding, right: padding, bottom: padding, left: padding });
}

/** Zooms around a point in view-box coordinates so the world point under that anchor stays fixed. */
export function zoomAt(view: ViewTransform, anchor: Point, factor: number): ViewTransform {
  const k = clampZoom(view.k * factor);
  if (k === view.k) return view;
  const ratio = k / view.k;
  return {
    k,
    x: anchor.x - (anchor.x - view.x) * ratio,
    y: anchor.y - (anchor.y - view.y) * ratio,
  };
}

/** Two-pointer pinch: zooms by the distance ratio and keeps the initial midpoint's world point under the moving midpoint. */
export function pinchView(startView: ViewTransform, startMid: Point, currentMid: Point, distanceRatio: number): ViewTransform {
  const k = clampZoom(startView.k * distanceRatio);
  const world = viewToWorld(startView, startMid);
  return {
    k,
    x: currentMid.x - world.x * k,
    y: currentMid.y - world.y * k,
  };
}

export function viewToWorld(view: ViewTransform, point: Point): Point {
  return { x: (point.x - view.x) / view.k, y: (point.y - view.y) / view.k };
}

export function worldToView(view: ViewTransform, point: Point): Point {
  return { x: point.x * view.k + view.x, y: point.y * view.k + view.y };
}

export function viewTransformString(view: ViewTransform) {
  return `translate(${view.x},${view.y}) scale(${view.k})`;
}

/** Wheel delta to zoom factor, matching smooth trackpad, wheel line and page deltas. */
export function wheelZoomFactor(deltaY: number, deltaMode = 0, ctrlKey = false) {
  const unit = deltaMode === 1 ? 0.05 : deltaMode ? 1 : 0.002;
  return Math.pow(2, -deltaY * unit * (ctrlKey ? 10 : 1));
}

/** Maps a client pixel point into SVG view-box coordinates including preserveAspectRatio letterboxing. */
export function clientToViewBox(clientX: number, clientY: number, rect: ClientRectLike, viewport: ViewportSize = VIEW_BOX): Point {
  const scale = Math.min(rect.width / viewport.width, rect.height / viewport.height) || 1;
  const offsetX = (rect.width - viewport.width * scale) / 2;
  const offsetY = (rect.height - viewport.height * scale) / 2;
  return {
    x: (clientX - rect.left - offsetX) / scale,
    y: (clientY - rect.top - offsetY) / scale,
  };
}

export function clientToWorld(clientX: number, clientY: number, rect: ClientRectLike, view: ViewTransform, viewport: ViewportSize = VIEW_BOX): Point {
  return viewToWorld(view, clientToViewBox(clientX, clientY, rect, viewport));
}

/** Converts a client drag delta into view-box units without changing the current zoom. */
export function panByClientDelta(view: ViewTransform, deltaClientX: number, deltaClientY: number, rect: ClientRectLike, viewport: ViewportSize = VIEW_BOX): ViewTransform {
  const scale = Math.min(rect.width / viewport.width, rect.height / viewport.height) || 1;
  return { ...view, x: view.x + deltaClientX / scale, y: view.y + deltaClientY / scale };
}

export type EntranceStyle = {
  opacity: number;
  transform: string;
  transformBox: "fill-box";
  transformOrigin: string;
  transition: string;
};

/** Whole-graph fade and slight scale entrance; reduced motion appears instantly with no transition. */
export function entranceStyle(visible: boolean, reducedMotion: boolean): EntranceStyle {
  if (reducedMotion) {
    return { opacity: 1, transform: "scale(1)", transformBox: "fill-box", transformOrigin: "center", transition: "none" };
  }
  return {
    opacity: visible ? 1 : 0,
    transform: visible ? "scale(1)" : `scale(${GRAPH_ENTRANCE.fromScale})`,
    transformBox: "fill-box",
    transformOrigin: "center",
    transition: `opacity ${GRAPH_ENTRANCE.durationMs}ms ease-out, transform ${GRAPH_ENTRANCE.durationMs}ms ${GRAPH_ENTRANCE.easing}`,
  };
}
