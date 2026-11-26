/**
 * Graph of notes and their [[links]], laid out by a small force simulation (own code, no library):
 * nodes push each other apart, links pull like springs, a weak pull keeps everything near the middle.
 * Repulsion only looks at nearby nodes (grid cells), so thousands of notes stay fast.
 */

export interface GraphNode {
  /** Note path, or "?Name" for a link target that does not exist yet. */
  id: string;
  title: string;
  /** Top-level folder ('' for notes without folder). */
  folder: string;
  ghost: boolean;
  degree: number;
  x: number;
  y: number;
  vx: number;
  vy: number;
  /** Held by the pointer: the simulation does not move it. */
  fixed?: boolean;
}

export interface GraphEdge {
  a: number;
  b: number;
}

export interface GraphData {
  nodes: GraphNode[];
  edges: GraphEdge[];
  folders: string[];
}

const LINK = /\[\[([^\]|#]+)(?:[|#][^\]]*)?\]\]/g;

const titleOf = (path: string): string => (path.split('/').pop() ?? path).replace(/\.md$/i, '');
const folderOf = (path: string): string => (path.includes('/') ? (path.split('/')[0] ?? '') : '');

/** Builds nodes and edges. A link to a missing note becomes a "ghost" node (drawn dashed), like in Obsidian. */
export function buildGraph(notes: { path: string; content: string }[], withGhosts = true): GraphData {
  const byFull = new Map<string, number>();
  const byName = new Map<string, number>();
  const nodes: GraphNode[] = [];
  const add = (id: string, title: string, folder: string, ghost: boolean): number => {
    // Start on a spiral, so the first frames already look tidy and runs are repeatable.
    const i = nodes.length;
    const r = 12 * Math.sqrt(i + 1);
    const t = i * 2.399963;
    nodes.push({ id, title, folder, ghost, degree: 0, x: r * Math.cos(t), y: r * Math.sin(t), vx: 0, vy: 0 });
    return i;
  };
  for (const n of [...notes].sort((a, b) => a.path.localeCompare(b.path))) {
    const i = add(n.path, titleOf(n.path), folderOf(n.path), false);
    byFull.set(n.path.replace(/\.md$/i, '').toLowerCase(), i);
    if (!byName.has(titleOf(n.path).toLowerCase())) byName.set(titleOf(n.path).toLowerCase(), i);
  }
  const seen = new Set<string>();
  const edges: GraphEdge[] = [];
  const count = nodes.length;
  for (let i = 0; i < count; i++) {
    const note = notes.find((n) => n.path === nodes[i]!.id);
    if (!note) continue;
    for (const m of note.content.matchAll(LINK)) {
      const target = (m[1] ?? '').trim().replace(/\.md$/i, '');
      if (!target) continue;
      let j = byFull.get(target.toLowerCase()) ?? byName.get((target.split('/').pop() ?? target).toLowerCase());
      if (j === undefined) {
        if (!withGhosts) continue;
        j = byFull.get(`?${target.toLowerCase()}`);
        if (j === undefined) {
          j = add(`?${target}`, target.split('/').pop() ?? target, folderOf(target), true);
          byFull.set(`?${target.toLowerCase()}`, j);
        }
      }
      if (j === i) continue;
      const key = i < j ? `${i}-${j}` : `${j}-${i}`;
      if (seen.has(key)) continue;
      seen.add(key);
      edges.push({ a: i, b: j });
      nodes[i]!.degree++;
      nodes[j]!.degree++;
    }
  }
  const folders = [...new Set(nodes.filter((n) => !n.ghost).map((n) => n.folder))].sort((a, b) => a.localeCompare(b));
  return { nodes, edges, folders };
}

/** Only the node and its direct neighbours (the "local graph"). */
export function localGraph(g: GraphData, id: string): GraphData {
  const centre = g.nodes.findIndex((n) => n.id === id);
  if (centre < 0) return { nodes: [], edges: [], folders: g.folders };
  const keep = new Set([centre]);
  for (const e of g.edges) {
    if (e.a === centre) keep.add(e.b);
    if (e.b === centre) keep.add(e.a);
  }
  const map = new Map<number, number>();
  const nodes: GraphNode[] = [];
  for (const i of [...keep].sort((a, b) => a - b)) {
    map.set(i, nodes.length);
    nodes.push({ ...g.nodes[i]!, degree: 0 });
  }
  const edges: GraphEdge[] = [];
  for (const e of g.edges) {
    const a = map.get(e.a);
    const b = map.get(e.b);
    if (a === undefined || b === undefined) continue;
    edges.push({ a, b });
    nodes[a]!.degree++;
    nodes[b]!.degree++;
  }
  return { nodes, edges, folders: g.folders };
}

/** Removes notes without any link (and ghosts that lost their last link). */
export function withoutOrphans(g: GraphData): GraphData {
  const keep = g.nodes.map((n) => n.degree > 0);
  const map = new Map<number, number>();
  const nodes: GraphNode[] = [];
  g.nodes.forEach((n, i) => {
    if (!keep[i]) return;
    map.set(i, nodes.length);
    nodes.push(n);
  });
  return { nodes, edges: g.edges.map((e) => ({ a: map.get(e.a)!, b: map.get(e.b)! })), folders: g.folders };
}

const IDEAL = 60;
const CELL = IDEAL * 3;

/**
 * One step of the simulation. `alpha` (1 → 0) cools the movement down; returns the summed movement,
 * so the caller can stop drawing once the picture stands still.
 */
export function step(g: GraphData, alpha: number): number {
  const { nodes, edges } = g;
  // Repulsion between nodes in the same or neighbouring grid cells.
  const grid = new Map<string, number[]>();
  nodes.forEach((n, i) => {
    const k = `${Math.floor(n.x / CELL)},${Math.floor(n.y / CELL)}`;
    const cell = grid.get(k);
    if (cell) cell.push(i);
    else grid.set(k, [i]);
  });
  for (let i = 0; i < nodes.length; i++) {
    const a = nodes[i]!;
    const cx = Math.floor(a.x / CELL);
    const cy = Math.floor(a.y / CELL);
    for (let dx = -1; dx <= 1; dx++) {
      for (let dy = -1; dy <= 1; dy++) {
        for (const j of grid.get(`${cx + dx},${cy + dy}`) ?? []) {
          if (j <= i) continue;
          const b = nodes[j]!;
          let x = a.x - b.x;
          let y = a.y - b.y;
          let d2 = x * x + y * y;
          if (d2 > CELL * CELL) continue;
          if (d2 < 0.01) {
            // Same spot: push apart in a fixed direction, so the result does not depend on chance.
            x = 0.1 * ((i % 7) - 3) + 0.05;
            y = 0.1 * ((j % 5) - 2) + 0.05;
            d2 = x * x + y * y;
          }
          const f = (IDEAL * IDEAL * alpha) / d2;
          a.vx += x * f * 0.05;
          a.vy += y * f * 0.05;
          b.vx -= x * f * 0.05;
          b.vy -= y * f * 0.05;
        }
      }
    }
  }
  // Links pull like springs towards the ideal length.
  for (const e of edges) {
    const a = nodes[e.a]!;
    const b = nodes[e.b]!;
    const x = b.x - a.x;
    const y = b.y - a.y;
    const d = Math.sqrt(x * x + y * y) || 1;
    const f = ((d - IDEAL) / d) * 0.04 * alpha;
    a.vx += x * f;
    a.vy += y * f;
    b.vx -= x * f;
    b.vy -= y * f;
  }
  // A weak pull to the middle keeps loose groups on screen; velocity is damped every step.
  let moved = 0;
  for (const n of nodes) {
    n.vx = (n.vx - n.x * 0.002 * alpha) * 0.6;
    n.vy = (n.vy - n.y * 0.002 * alpha) * 0.6;
    if (n.fixed) {
      n.vx = 0;
      n.vy = 0;
      continue;
    }
    n.x += n.vx;
    n.y += n.vy;
    moved += Math.abs(n.vx) + Math.abs(n.vy);
  }
  return moved;
}

/** Runs the simulation until it is calm (or `max` steps), e.g. before the first picture. */
export function settle(g: GraphData, max = 300): number {
  let alpha = 1;
  let i = 0;
  for (; i < max; i++) {
    const moved = step(g, alpha);
    alpha = Math.max(0.02, alpha * 0.985);
    if (moved / Math.max(1, g.nodes.length) < 0.02) break;
  }
  return i;
}
