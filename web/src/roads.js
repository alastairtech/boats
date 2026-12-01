// Roads between towns on each island, and bridges: short ones carrying roads over rivers, and longer
// ones joining islands that are at most 250 m (10 units) apart. Built after the towns, from the
// terrain alone (no random numbers), so the towns of an existing save are never moved.
import { N, CELL, NAV, Heap } from './archipelago.js';

export const BRIDGE_MAX = 10; // 250 m: the longest water gap a bridge between islands may span
export const ROAD_W = 1.1; // half-width of a road, in units
const RIVER_MAX = 7; // longest stretch of water an ordinary road step may bridge (a river crossing)
const D8 = [[1, 0, 1], [-1, 0, 1], [0, 1, 1], [0, -1, 1], [1, 1, Math.SQRT2], [1, -1, Math.SQRT2], [-1, 1, Math.SQRT2], [-1, -1, Math.SQRT2]];

export function buildRoads(a) {
  const nav = a.nav;

  // A dry point in each cell (its centre when that's dry), or null when the cell has no real land.
  const anchors = new Map();
  const anchor = (k) => {
    if (anchors.has(k)) return anchors.get(k);
    const i = k % N, j = (k / N) | 0;
    let best = null, bh = 0;
    if (a.baseHeight((i + 0.5) * CELL, (j + 0.5) * CELL) >= 0.1) best = [(i + 0.5) * CELL, (j + 0.5) * CELL];
    else {
      for (let v = 0; v < 5; v++) for (let u = 0; u < 5; u++) {
        const x = (i + 0.1 + u * 0.2) * CELL, z = (j + 0.1 + v * 0.2) * CELL, h = a.baseHeight(x, z);
        if (h >= 0.1 && h > bh) { bh = h; best = [x, z]; }
      }
    }
    anchors.set(k, best);
    return best;
  };
  // Cells a road can use: land or river (rivers are bridged) with some real dry ground.
  const land = (k) => (nav[k] === NAV.LAND || nav[k] === NAV.RIVER) && anchor(k) !== null;
  const onRoad = new Uint8Array(N * N);
  const search = new RoadSearch(a, land, new Map(), onRoad);

  // Land masses: cells joined by road steps that cross no more than a river's width of water.
  // These are the real islands at the detailed scale, which the coarse grid sometimes merges.
  const comp = new Int32Array(N * N).fill(-1);
  let nComp = 0;
  for (let s = 0; s < N * N; s++) {
    if (comp[s] >= 0 || !land(s)) continue;
    comp[s] = nComp;
    const q = [s];
    for (let h = 0; h < q.length; h++) {
      const c = q[h], ci = c % N, cj = (c / N) | 0;
      for (const [dx, dz, w] of D8) {
        const ni = ci + dx, nj = cj + dz;
        if (ni < 0 || nj < 0 || ni >= N || nj >= N) continue;
        const nk = nj * N + ni;
        if (comp[nk] < 0 && land(nk) && search.step(c, nk, w) < Infinity) { comp[nk] = nComp; q.push(nk); }
      }
    }
    nComp++;
  }

  // Bridge sites: the shortest crossing (≤ BRIDGE_MAX of open water) between each pair of land masses.
  const sites = new Map();
  const R = Math.ceil((BRIDGE_MAX + CELL) / CELL);
  for (let c = 0; c < N * N; c++) {
    if (comp[c] < 0) continue;
    const ci = c % N, cj = (c / N) | 0;
    // only cells by the water
    if (search.dry(c) && D8.every(([dx, dz]) => nav[(cj + dz) * N + ci + dx] < NAV.SHALLOW)) continue;
    for (let dz = -R; dz <= R; dz++) for (let dx = -R; dx <= R; dx++) {
      const ni = ci + dx, nj = cj + dz;
      if (ni < 0 || nj < 0 || ni >= N || nj >= N) continue;
      const d = nj * N + ni;
      if (comp[d] <= comp[c]) continue;
      const pa = anchor(c), pb = pa && anchor(d);
      if (!pb) continue;
      const span = crossing(a, pa[0], pa[1], pb[0], pb[1]);
      if (!span) continue;
      const key = comp[c] * nComp + comp[d];
      const old = sites.get(key);
      if (!old || span.len < old.len) sites.set(key, { ...span, from: c, to: d });
    }
  }
  // Bridge edges in the road graph, and land masses joined by bridges into groups.
  const extra = search.extra;
  const parent = Array.from({ length: nComp }, (_, i) => i);
  const find = (x) => (parent[x] === x ? x : (parent[x] = find(parent[x])));
  for (const s of sites.values()) {
    for (const [u, v] of [[s.from, s.to], [s.to, s.from]]) {
      if (!extra.has(u)) extra.set(u, []);
      extra.get(u).push({ to: v, site: s });
    }
    parent[find(comp[s.from])] = find(comp[s.to]);
  }

  // Connect the towns of each group with a minimum spanning tree (by straight-line distance).
  const groups = new Map();
  for (const t of a.towns) {
    const k = t.cj * N + t.ci;
    if (comp[k] < 0) continue;
    const g = find(comp[k]);
    if (!groups.has(g)) groups.set(g, []);
    groups.get(g).push(t);
  }
  const pieces = [];
  const stats = { links: 0, failed: 0, islandBridges: 0, sites: sites.size };
  const usedSites = new Set();
  for (const ts of groups.values()) {
    for (const [ta, tb] of spanningTree(ts)) {
      const path = search.find(ta.cj * N + ta.ci, tb.cj * N + tb.ci);
      if (!path) { stats.failed++; continue; }
      stats.links++;
      for (const st of path) if (st.site) usedSites.add(st.site);
      for (const st of path) if (st.cell >= 0) onRoad[st.cell] = 1;
      pieces.push(...toPolylines(path, ta, tb, anchor, search));
    }
  }
  const roads = pieces.map(smooth);
  stats.islandBridges = usedSites.size;
  a.roadStats = stats;
  a.roads = roads;
  a.bridges = findBridges(a, roads);
  a.roadIndex = indexLines(roads.map((pts) => ({ pts, w: ROAD_W })));
}

// Straight-line crossing between two cell centres: exactly one stretch of open water, with land on
// both sides, no longer than BRIDGE_MAX. Returns the shore points and length, or null.
function crossing(a, ax, az, bx, bz) {
  const len = Math.hypot(bx - ax, bz - az);
  const n = Math.ceil(len / 0.25);
  let start = -1, end = -1, seenLand = false;
  for (let s = 0; s <= n; s++) {
    const t = s / n, wet = a.isWaterAt(ax + (bx - ax) * t, az + (bz - az) * t);
    if (wet) {
      if (!seenLand) return null; // must start on land
      if (end >= 0) return null; // a second stretch of water
      if (start < 0) start = s;
    } else {
      seenLand = true;
      if (start >= 0 && end < 0) end = s;
    }
  }
  if (start < 0 || end < 0) return null;
  const t0 = (start - 0.5) / n, t1 = (end - 0.5) / n;
  const span = (t1 - t0) * len;
  if (span > BRIDGE_MAX || span < 1) return null;
  return { ax: ax + (bx - ax) * t0, az: az + (bz - az) * t0, bx: ax + (bx - ax) * t1, bz: az + (bz - az) * t1, len: span };
}

// Prim's algorithm over the towns of one group.
function spanningTree(ts) {
  if (ts.length < 2) return [];
  const inTree = [ts[0]], rest = new Set(ts.slice(1)), edges = [];
  while (rest.size) {
    let best = null, bd = Infinity;
    for (const u of inTree) for (const v of rest) {
      const d = Math.hypot(u.x - v.x, u.z - v.z);
      if (d < bd) { bd = d; best = [u, v]; }
    }
    edges.push(best);
    inTree.push(best[1]);
    rest.delete(best[1]);
  }
  return edges;
}

// A* over land cells: slopes, mountains and rivers cost more, existing roads cost less (so roads
// share a trunk), and bridge sites link land masses.
class RoadSearch {
  constructor(a, land, extra, onRoad) {
    Object.assign(this, { a, land, extra, onRoad });
    this.g = new Float32Array(N * N);
    this.from = new Int32Array(N * N);
    this.via = new Array(N * N);
    this.stamp = new Uint32Array(N * N);
    this.closed = new Uint32Array(N * N);
    this.run = 0;
    this.wetCache = new Map();
  }

  // Certainly no water in the cell: every corner well above sea level (detail noise adds at most
  // ±0.45) and no river nearby.
  dry(k) {
    const a = this.a, i = k % N, j = (k / N) | 0;
    return Math.min(a.corner(i, j), a.corner(i + 1, j), a.corner(i, j + 1), a.corner(i + 1, j + 1)) > 0.5 && !a.segIndex.has(k);
  }

  // Length of water on the straight line between two cell centres, from the detailed terrain.
  wet(c, nk) {
    if (this.dry(c) && this.dry(nk)) return 0;
    const key = c < nk ? c * N * N + nk : nk * N * N + c;
    let v = this.wetCache.get(key);
    if (v !== undefined) return v;
    const ax = (c % N + 0.5) * CELL, az = (((c / N) | 0) + 0.5) * CELL;
    const bx = (nk % N + 0.5) * CELL, bz = (((nk / N) | 0) + 0.5) * CELL;
    const len = Math.hypot(bx - ax, bz - az), n = Math.ceil(len);
    let wet = 0;
    for (let s = 0; s <= n; s++) if (this.a.isWaterAt(ax + (bx - ax) * s / n, az + (bz - az) * s / n)) wet++;
    v = (wet / (n + 1)) * len;
    this.wetCache.set(key, v);
    return v;
  }

  step(c, nk, w) {
    const a = this.a, h0 = a.cellH(c % N, (c / N) | 0), h1 = a.cellH(nk % N, (nk / N) | 0);
    const wet = this.wet(c, nk);
    if (wet > RIVER_MAX) return Infinity; // open water: only a measured bridge site may cross it
    let k = 1 + Math.abs(h1 - h0) * 3 + (h1 > 4.5 ? 2 : 0) + (wet > 0 ? 4 + wet * 6 : 0);
    if (this.onRoad[nk]) k *= 0.35;
    return w * k;
  }

  find(src, dst) {
    const run = ++this.run, { g, from, via, stamp, closed, land, extra } = this;
    const bi = dst % N, bj = (dst / N) | 0;
    const h = (k) => Math.hypot((k % N) - bi, ((k / N) | 0) - bj) * 0.7; // not admissible: roads needn't be optimal
    const heap = new Heap();
    stamp[src] = run; g[src] = 0; from[src] = -1; via[src] = null;
    heap.push(src, h(src));
    let found = false;
    while (heap.size) {
      const c = heap.pop();
      if (closed[c] === run) continue;
      closed[c] = run;
      if (c === dst) { found = true; break; }
      const ci = c % N, cj = (c / N) | 0;
      const relax = (nk, cost, site) => {
        const ng = g[c] + cost;
        if (stamp[nk] !== run || ng < g[nk]) {
          stamp[nk] = run; g[nk] = ng; from[nk] = c; via[nk] = site;
          heap.push(nk, ng + h(nk));
        }
      };
      for (const [dx, dz, w] of D8) {
        const ni = ci + dx, nj = cj + dz;
        if (ni < 0 || nj < 0 || ni >= N || nj >= N) continue;
        const nk = nj * N + ni;
        if (!land(nk)) continue;
        const cost = this.step(c, nk, w);
        if (cost < Infinity) relax(nk, cost);
      }
      for (const e of extra.get(c) || []) relax(e.to, (e.site.len / CELL) * 4 + 2, e.site);
    }
    if (!found) return null;
    const out = [];
    for (let c = dst; c !== -1; c = from[c]) out.push({ cell: c, site: via[c] });
    return out.reverse();
  }
}

// Path of cells (some reached over a bridge) -> polylines. Every water crossing is its own
// straight two-point line, so smoothing can't bend a bridge or lengthen it: an island bridge runs
// between its measured shore points, and a river crossing straight from one cell to the next (the
// line whose water the search measured).
function toPolylines(path, ta, tb, anchor, search) {
  const centre = (k) => [(k % N + 0.5) * CELL, (((k / N) | 0) + 0.5) * CELL];
  const point = (k) => anchor(k) || centre(k);
  const lines = [];
  let cur = [[ta.x, ta.z]];
  for (let i = 1; i < path.length; i++) {
    const { cell, site } = path[i], prev = path[i - 1].cell;
    if (site) {
      const fwd = site.from === prev;
      const [p, q] = fwd ? [[site.ax, site.az], [site.bx, site.bz]] : [[site.bx, site.bz], [site.ax, site.az]];
      cur.push(p);
      lines.push(cur, [p, q]);
      cur = [q];
    } else if (search.wet(prev, cell) > 0) {
      const p = centre(prev), q = centre(cell);
      cur.push(p);
      lines.push(cur, [p, q]);
      cur = [q];
    }
    if (i === path.length - 1) cur.push([tb.x, tb.z]);
    else cur.push(point(cell));
  }
  lines.push(cur);
  return lines.filter((l) => l.length > 1);
}

function smooth(pts) {
  if (pts.length < 3) return pts;
  for (let it = 0; it < 2; it++) {
    const out = [pts[0]];
    for (let i = 0; i < pts.length - 1; i++) {
      const [ax, az] = pts[i], [bx, bz] = pts[i + 1];
      out.push([ax * 0.75 + bx * 0.25, az * 0.75 + bz * 0.25], [ax * 0.25 + bx * 0.75, az * 0.25 + bz * 0.75]);
    }
    out.push(pts[pts.length - 1]);
    pts = out;
  }
  return pts;
}

// Every stretch of water a road crosses becomes a bridge (river crossings and island links alike).
function findBridges(a, roads) {
  const out = [];
  for (const pts of roads) {
    let run = null;
    const close = (x, z) => {
      const len = Math.hypot(x - run.ax, z - run.az);
      // Roads that share a stretch cross the same water at the same place: keep one bridge.
      const mx = (run.ax + x) / 2, mz = (run.az + z) / 2;
      const dup = out.some((o) => Math.hypot((o.ax + o.bx) / 2 - mx, (o.az + o.bz) / 2 - mz) < 3);
      if (len > 0.3 && !dup) out.push({ ax: run.ax, az: run.az, bx: x, bz: z, len });
      run = null;
    };
    for (let i = 0; i < pts.length - 1; i++) {
      const [ax, az] = pts[i], [bx, bz] = pts[i + 1];
      const n = Math.max(1, Math.ceil(Math.hypot(bx - ax, bz - az) / 0.25));
      for (let s = i ? 1 : 0; s <= n; s++) {
        const x = ax + (bx - ax) * s / n, z = az + (bz - az) * s / n;
        const wet = a.isWaterAt(x, z);
        if (wet && !run) run = { ax: x, az: z };
        else if (!wet && run) close(x, z);
      }
    }
    if (run) { const [x, z] = pts[pts.length - 1]; close(x, z); }
  }
  return out;
}

// Spatial index of polyline segments by coarse cell, for distance queries.
export function indexLines(lines) {
  const segs = [], index = new Map();
  for (const { pts, w } of lines) {
    for (let i = 0; i < pts.length - 1; i++) {
      const id = segs.length;
      const [ax, az] = pts[i], [bx, bz] = pts[i + 1];
      segs.push({ ax, az, bx, bz, w });
      const m = w + 1;
      const i0 = Math.floor((Math.min(ax, bx) - m) / CELL), i1 = Math.floor((Math.max(ax, bx) + m) / CELL);
      const j0 = Math.floor((Math.min(az, bz) - m) / CELL), j1 = Math.floor((Math.max(az, bz) + m) / CELL);
      for (let j = j0; j <= j1; j++) for (let ii = i0; ii <= i1; ii++) {
        const k = j * N + ii;
        let arr = index.get(k);
        if (!arr) index.set(k, (arr = []));
        arr.push(id);
      }
    }
  }
  return { segs, index };
}

// Distance beyond the nearest line's edge (negative = on it), or Infinity.
export function lineEdge(idx, x, z) {
  const arr = idx.index.get(Math.floor(z / CELL) * N + Math.floor(x / CELL));
  if (!arr) return Infinity;
  let best = Infinity;
  for (const id of arr) {
    const s = idx.segs[id];
    const dx = s.bx - s.ax, dz = s.bz - s.az;
    const l2 = dx * dx + dz * dz || 1;
    let t = ((x - s.ax) * dx + (z - s.az) * dz) / l2;
    t = t < 0 ? 0 : t > 1 ? 1 : t;
    const d = Math.hypot(x - s.ax - dx * t, z - s.az - dz * t) - s.w;
    if (d < best) best = d;
  }
  return best;
}
