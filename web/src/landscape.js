// Landscape character on top of the height field: sea cliffs and wide beaches along the coasts,
// biomes (jungle, dry grass, lava fields, black sand near volcanoes), farm country and beach resorts.
// It never changes where the water is (so boats, docks and roads are unaffected) and it uses no
// random numbers from the world generator, so it applies to old saves too.
import { Noise, hash2 } from './rng.js';
import { N, CELL, NAV } from './archipelago.js';

const smooth = (a, b, v) => { const t = Math.min(1, Math.max(0, (v - a) / (b - a))); return t * t * (3 - 2 * t); };
const BUCKET = 64;

export const RESORT_R = 11; // resort footprint radius, in tiles

const RESORT_A = ['Coral', 'Palm', 'Sunset', 'Lagoon', 'Turtle', 'Hibiscus', 'Mango', 'Pearl', 'Driftwood', 'Seashell', 'Lazy Days', 'Breakers', 'Moonlight', 'Pelican', 'Frangipani', 'Coconut'];
const RESORT_B = ['Bay Resort', 'Beach Club', 'Sands Hotel', 'Lagoon Resort', 'Surf Lodge', 'Beach Resort', 'Shores Hotel', 'Cove Resort'];

export function initLandscape(a) {
  const s = a.seed >>> 0;
  const seed = (k) => (Math.imul(s ^ 0x9e3779b9, 2654435761 + k * 40503) >>> 0) || k + 1;
  a.nCoast = new Noise(seed(1), 1 / 230, 2); // > 0: cliffs, < 0: beaches
  a.nCliffH = new Noise(seed(2), 1 / 60, 2);
  a.nMoist = new Noise(seed(3), 1 / 170, 3); // wet jungle vs dry grassland
  a.nLava = new Noise(seed(4), 1 / 45, 2); // lava flow streaks near young volcanoes
  a.nFarm = new Noise(seed(5), 1 / 110, 2); // farm country away from towns
  a.snowline = a.gen >= 2 ? 12.8 : 6; // gen 2: only the tallest volcano's summit
  a.rockline = a.gen >= 2 ? 10 : 4.5;
  a.volcanoes = a.volcanoes || [];
  a._protect = null;
  a.resorts = [];
}

// After towns and roads exist: places that must keep their natural shoreline, and the resorts.
export function buildLandscape(a) {
  a._protect = new Map();
  const protect = (x, z, r0, r1) => {
    for (let j = Math.floor((z - r1) / BUCKET); j <= Math.floor((z + r1) / BUCKET); j++)
      for (let i = Math.floor((x - r1) / BUCKET); i <= Math.floor((x + r1) / BUCKET); i++) {
        const k = j * 1000 + i;
        if (!a._protect.has(k)) a._protect.set(k, []);
        a._protect.get(k).push({ x, z, r0, r1 });
      }
  };
  for (const t of a.towns) { protect(t.x, t.z, t.radius + 12, t.radius + 30); protect(t.dockX, t.dockZ, 6, 16); }
  for (const b of a.bridges || []) { protect(b.ax, b.az, 3, 10); protect(b.bx, b.bz, 3, 10); }
  placeResorts(a);
  for (const r of a.resorts) protect(r.x, r.z, RESORT_R + 4, RESORT_R + 16);
}

function protectFactor(a, x, z) {
  if (!a._protect) return 0;
  const arr = a._protect.get(Math.floor(z / BUCKET) * 1000 + Math.floor(x / BUCKET));
  if (!arr) return 1;
  let f = 1;
  for (const p of arr) f = Math.min(f, smooth(p.r0, p.r1, Math.hypot(x - p.x, z - p.z)));
  return f;
}

// Nearest volcano influence at a point: { v, d } with d = distance / radius, or null.
export function volcanoAt(a, x, z) {
  let best = null;
  for (const v of a.volcanoes) {
    const d = Math.hypot(x - v.x, z - v.z) / v.r;
    if (d < 1.25 && (!best || d < best.d)) best = { v, d };
  }
  return best;
}

// How cliff-like (0..1) and how beachy (0..1) the coast is here.
export function coastStyle(a, x, z) {
  let n = a.nCoast.get2(x, z);
  const vo = volcanoAt(a, x, z);
  if (vo) n += vo.v.age * 0.35; // old, eroded volcanic islands have the tallest sea cliffs
  const p = protectFactor(a, x, z);
  return { cliff: smooth(0.1, 0.28, n) * p, beach: smooth(-0.05, -0.3, n) };
}

// Final land height from the base terrain: sea cliffs rise straight out of the water, and beach
// coasts are flattened so the sand runs wide. Water (base < 0) is never changed.
export function decorateHeight(a, x, z, base) {
  if (base <= 0 || !a.nCoast) return base;
  const { cliff, beach } = coastStyle(a, x, z);
  let h = base;
  if (beach > 0 && h < 2) h = h * (1 - 0.55 * beach) + 0.02;
  if (cliff > 0) h += cliff * (2.5 + 1.6 * (a.nCliffH.get2(x, z) + 1)) * smooth(0, 0.05, base);
  return h;
}

// Extra sand width on beach coasts (added to the sand height threshold).
export function beachWidth(a, x, z) { return a.nCoast ? coastStyle(a, x, z).beach * 0.9 : 0; }

export function moisture(a, x, z) { return a.nMoist ? a.nMoist.get2(x, z) : 0; }

// Bare lava near young volcanoes: the summit and streaks of recent flows down the flanks.
export function isLava(a, x, z, h) {
  const vo = volcanoAt(a, x, z);
  if (!vo || vo.v.age > 0.6 || vo.d > 0.95) return false;
  if (vo.d < 0.05 + 0.06 * (1 - vo.v.age) && h > 2) return true;
  // sampled around the volcano (angle) and down its slope (distance), so flows run downhill
  const ang = Math.atan2(z - vo.v.z, x - vo.v.x);
  const streak = Math.abs(a.nLava.get2(ang * 70 + vo.d * 25, vo.d * 30));
  return streak < 0.045 * (1 - vo.v.age) * (1 - vo.d) && h > 0.6;
}

// Black-sand beaches on young volcanic islands.
export function blackSand(a, x, z) {
  const vo = volcanoAt(a, x, z);
  return !!vo && vo.v.age < 0.5 && vo.d < 1.1;
}

// Farm country beyond the farmland around towns: gentle lowland where the farm noise is high.
export function farmland(a, x, z, h) { return a.nFarm && h <= 2.5 && a.nFarm.get2(x, z) > 0.32; }

// The crop grown in a field patch (patches about 9 tiles across).
export const CROPS = ['wheat', 'cane', 'pineapple', 'veg', 'orchard', 'lavender'];
export function cropAt(x, z) {
  const px = Math.floor((x + Math.floor(z / 9) * 4) / 9), pz = Math.floor(z / 9);
  return CROPS[Math.floor(hash2(px * 13 + 7, pz * 29 + 3) * CROPS.length)];
}

// Resort owning a tile, if any.
export function resortAt(a, x, z) {
  if (!a._resortGrid) return null;
  const arr = a._resortGrid.get(Math.floor(z / BUCKET) * 1000 + Math.floor(x / BUCKET));
  if (!arr) return null;
  for (const r of arr) if (Math.hypot(x - r.x, z - r.z) < RESORT_R) return r;
  return null;
}

// Resorts go on flat beach coasts, near (but not in) towns, well apart from each other.
function placeResorts(a) {
  const cands = [];
  for (let j = 3; j < N - 3; j++) for (let i = 3; i < N - 3; i++) {
    const k = j * N + i;
    if (a.nav[k] !== NAV.LAND || a.island[k] < 0) continue;
    const h = a.cellH(i, j);
    if (h < 0.1 || h > 1.6) continue;
    // a sea neighbour gives the direction the beach faces
    let sx = 0, sz = 0, n = 0;
    for (let dz = -1; dz <= 1; dz++) for (let dx = -1; dx <= 1; dx++) {
      if (a.nav[(j + dz) * N + i + dx] >= NAV.SHALLOW) { sx += dx; sz += dz; n++; }
    }
    if (!n || (!sx && !sz)) continue;
    const x = (i + 0.5) * CELL, z = (j + 0.5) * CELL;
    if (coastStyle(a, x, z).beach < 0.6) continue;
    let near = Infinity, town = null;
    for (const t of a.towns) {
      const d = Math.hypot(t.x - x, t.z - z) - t.radius;
      if (d < near) { near = d; town = t; }
    }
    if (near < 20) continue;
    const l = Math.hypot(sx, sz);
    // Centre the resort a little inland from the cell, so its beach and grounds both fit.
    const ux = sx / l, uz = sz / l;
    const cx = x - ux * 2, cz = z - uz * 2;
    if (a.isWaterAt(cx, cz)) continue;
    const score = (near < 200 ? 2 : 0) + hash2(i * 7 + a.seed % 1000, j * 13);
    cands.push({ x: cx, z: cz, ux, uz, town, score });
  }
  cands.sort((p, q) => q.score - p.score);
  const used = new Set();
  for (const c of cands) {
    if (a.resorts.length >= 14) break;
    if (a.resorts.some((r) => Math.hypot(r.x - c.x, r.z - c.z) < 220)) continue;
    let name;
    for (let t = 0; t < 20 && !name; t++) {
      const n = `${RESORT_A[Math.floor(hash2(c.x + t, c.z) * RESORT_A.length)]} ${RESORT_B[Math.floor(hash2(c.z, c.x + t * 3) * RESORT_B.length)]}`;
      if (!used.has(n)) name = n;
    }
    used.add(name);
    const baseH = Math.max(0.5, Math.round(Math.max(0.5, a.coarseAt(c.x - c.ux * 6, c.z - c.uz * 6)) * 2) / 2);
    a.resorts.push({ isResort: true, id: a.resorts.length, name, x: c.x, z: c.z, ux: c.ux, uz: c.uz, baseH, town: c.town.id, seed: (hash2(c.x, c.z) * 1e9) | 0 });
  }
  a._resortGrid = new Map();
  for (const r of a.resorts) {
    for (let j = Math.floor((r.z - RESORT_R) / BUCKET); j <= Math.floor((r.z + RESORT_R) / BUCKET); j++)
      for (let i = Math.floor((r.x - RESORT_R) / BUCKET); i <= Math.floor((r.x + RESORT_R) / BUCKET); i++) {
        const k = j * 1000 + i;
        if (!a._resortGrid.has(k)) a._resortGrid.set(k, []);
        a._resortGrid.get(k).push(r);
      }
  }
}
