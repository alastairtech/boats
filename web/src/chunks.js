// On-demand voxel terrain chunks (32x32 tiles) with scenery, town buildings, piers and ambient wildlife.
import * as THREE from 'three';
import { QuadBuilder } from './voxel.js';
import { hash2 } from './rng.js';
import { WORLD, WATER_Y } from './archipelago.js';
import * as M from './models.js';
import { sceneryGeometry, UMBRELLAS, TOWELS } from './scenery.js';
import { resortAt, beachWidth, isLava, blackSand, moisture, farmland, cropAt, RESORT_R } from './landscape.js';

export const CHUNK = 32;
export const K = { DEEP: 0, WATER: 1, SHALLOW: 2, SAND: 3, GRASS: 4, FOREST: 5, FIELD: 6, TOWN: 7, ROAD: 8, ROCK: 9, SNOW: 10,
  LAVA: 11, BLACKSAND: 12, DRY: 13, JUNGLE: 14, RESORT: 15 };
const SWIMWEAR = [0xe85050, 0x2f6fd9, 0xf2c14e, 0x2fb0b0, 0xe87fb0, 0x202020, 0xf28c3c];
export const WALLS = [0xf2e6c9, 0xf7f3ea, 0xf2c9c0, 0xc9dcef, 0xf4e19c, 0xd8e8c4, 0xe8d0b0, 0xffffff];
export const ROOFS = [0xb5533c, 0x4f6380, 0xc9a050, 0x5f7f4a, 0x8b3a3a, 0x6a4f7a, 0xa86a3a];
const SHIRTS = [0xd94f4f, 0x4f7fd9, 0xf2c14e, 0x5fae5f, 0xa05fd9, 0xf28c3c, 0xffffff, 0x2e4a6b, 0xe87fb0];
const SKINS = [0xf5d0b0, 0xe0ac85, 0xb97f55, 0x8a5a3a, 0x5e3b24];
const HAIRS = [0x3a2a1a, 0x7a4a20, 0xe8c060, 0x202020, 0xc0c0c0, 0xa03a20];
const DIRS = [[1, 0], [-1, 0], [0, 1], [0, -1]];
const FLOOR = -3.5;

export function mix(a, b, t) {
  const ar = a >> 16, ag = (a >> 8) & 255, ab = a & 255;
  const br = b >> 16, bg = (b >> 8) & 255, bb = b & 255;
  return (Math.round(ar + (br - ar) * t) << 16) | (Math.round(ag + (bg - ag) * t) << 8) | Math.round(ab + (bb - ab) * t);
}

// Field patches (about 9 tiles across, rows offset) and the farmstead yard some of them have.
function patchLocal(x, z) {
  const sx = x + Math.floor(z / 9) * 4;
  return { lx: ((sx % 9) + 9) % 9, lz: ((z % 9) + 9) % 9, px: Math.floor(sx / 9), pz: Math.floor(z / 9) };
}
function farmYard(x, z) {
  const p = patchLocal(x, z);
  return hash2(p.px * 31 + 5, p.pz * 17 + 11) < 0.3 && p.lx >= 3 && p.lx <= 6 && p.lz >= 3 && p.lz <= 6 ? p : null;
}

// Position in a resort's own frame: u toward the sea, v along the beach.
export function resortUV(r, x, z) {
  const dx = x - r.x, dz = z - r.z;
  return { u: dx * r.ux + dz * r.uz, v: -dx * r.uz + dz * r.ux };
}

// Classify one tile. Returns [height, kind, town|resort|null].
export function tileInfo(a, x, z) {
  const cx = x + 0.5, cz = z + 0.5;
  if (cx < 0 || cz < 0 || cx > WORLD || cz > WORLD) return [-3, K.DEEP, null];
  const raw = a.rawHeight(cx, cz);
  if (raw < 0) {
    const bed = Math.max(-3, Math.min(-0.5, Math.floor(raw * 2) / 2));
    return [bed, raw > -0.9 ? K.SHALLOW : raw > -2.2 ? K.WATER : K.DEEP, null];
  }
  const town = a.townAt(cx, cz);
  if (town && raw < town.baseH + 2.5) {
    const dx = Math.round(cx - town.x), dz = Math.round(cz - town.z);
    const sp = town.tier === 'small' ? 4 : 5;
    const road = ((dx % sp === 0 || dz % sp === 0) && Math.hypot(dx, dz) < town.radius - 1) || a.roadEdge(cx, cz) < 0;
    return [town.baseH, road ? K.ROAD : K.TOWN, town];
  }
  const h = Math.max(0, Math.floor(raw * 2) / 2);
  if (a.roadEdge(cx, cz) < 0) return [h, K.ROAD, null];
  const resort = resortAt(a, cx, cz);
  const sandTop = 0.55 + beachWidth(a, cx, cz);
  if (resort && raw >= sandTop && raw < resort.baseH + 2) return [resort.baseH, K.RESORT, resort];
  if (raw < sandTop) return [h, blackSand(a, cx, cz) ? K.BLACKSAND : K.SAND, resort];
  if (h >= a.snowline) return [h, K.SNOW, null];
  if (isLava(a, cx, cz, h)) return [h, K.LAVA, null];
  if (h >= a.rockline) return [h, K.ROCK, null];
  const m = moisture(a, cx, cz);
  if (h >= a.rockline - 2.5 && a.gen >= 2) return [h, m > 0.2 ? K.JUNGLE : K.DRY, null]; // high volcano flanks: scrub, cloud forest
  const f = a.nForest.get2(cx, cz);
  if (f > 0.08) return [h, m > 0.12 ? K.JUNGLE : K.FOREST, null];
  // farmland ring around towns, and farm country in the lowlands
  const near = a.townAt(cx, cz) || nearTown(a, cx, cz);
  if ((near && h <= near.baseH + 1.5) || (m > -0.25 && farmland(a, cx, cz, h))) return [h, K.FIELD, null];
  if (m < -0.3) return [h, K.DRY, null];
  return [h, K.GRASS, null];
}

function fieldColor(x, z, jj) {
  if (farmYard(x, z)) return mix(0xb09a78, 0xa8916e, jj);
  switch (cropAt(x, z)) {
    case 'wheat': return z & 1 ? mix(0xe0c060, 0xd8b656, jj) : mix(0xd0ac4c, 0xc8a446, jj);
    case 'cane': return mix(0x6fae3c, 0x66a436, jj);
    case 'pineapple': return x & 1 ? mix(0x9a8a5a, 0x928254, jj) : mix(0x6f9a4a, 0x679244, jj);
    case 'veg': return x & 1 ? mix(0x5fae4a, 0x58a644, jj) : mix(0x8a6a48, 0x826242, jj);
    case 'orchard': return mix(0x8cc05a, 0x84b854, jj);
    case 'lavender': return x & 1 ? mix(0x9a7ad0, 0x9272c8, jj) : mix(0x7f9a5a, 0x789254, jj);
  }
  return 0xff00ff;
}

function nearTown(a, x, z) {
  for (const t of a.towns) {
    const d = Math.hypot(x - t.x, z - t.z);
    if (d < t.radius * 1.8 && d >= t.radius) return t;
  }
  return null;
}

export function tileColor(kind, h, x, z) {
  const j = hash2(x, z);
  const jj = (j * 8 | 0) / 7;
  switch (kind) {
    case K.DEEP: return mix(0x2c5f73, 0x285868, jj);
    case K.WATER: return mix(0x4f8a86, 0x48807c, jj);
    case K.SHALLOW: return mix(0xc9b98a, 0xbfae7f, jj);
    case K.SAND: return mix(0xe9d7a0, 0xdfcb92, jj);
    case K.GRASS: return mix(mix(0x7cc04f, 0x6fb347, jj), 0x9aae5a, Math.min(1, h / 5));
    case K.FOREST: return mix(0x5c9a42, 0x548f3c, jj);
    case K.FIELD: return fieldColor(x, z, jj);
    case K.LAVA: return j < 0.02 ? 0x9a3a1e : mix(0x2e2a2a, 0x3a3434, jj);
    case K.BLACKSAND: return mix(0x4a4648, 0x55504f, jj);
    case K.DRY: return mix(mix(0xc9b46a, 0xbfa95e, jj), 0xa89a5a, Math.min(1, h / 6));
    case K.JUNGLE: return mix(0x3f8a3a, 0x37803a, jj);
    case K.RESORT: return ((x >> 1) + (z >> 1)) % 4 === 0 ? mix(0xe9e2d0, 0xe0d8c4, jj) : mix(0x86cc5e, 0x7cc257, jj);
    case K.TOWN: return mix(0xc8bfae, 0xbdb4a2, jj);
    case K.ROAD: return mix(0x8a8478, 0x827c70, jj);
    case K.ROCK: return mix(0x9a968c, 0x8a867c, jj);
    case K.SNOW: return mix(0xf4f6f8, 0xe8ecf0, jj);
  }
  return 0xff00ff;
}

export function sideColor(kind, top, level) {
  const DIRT = 0x9a7650, STONE = 0xa8a090;
  // Tall faces (sea cliffs, canyon walls) show layered rock below the soil.
  const CLIFF = level % 3 === 0 ? 0x6e6660 : level % 3 === 1 ? 0x7a716a : 0x645c56;
  switch (kind) {
    case K.RESORT: return level & 1 ? 0xd8d0bc : 0xc8c0ac; // the resort terrace's sea wall
    case K.GRASS: case K.FOREST: case K.FIELD: case K.JUNGLE: case K.DRY:
      return level === 0 ? mix(top, 0, 0.08) : level < 3 ? (level & 1 ? DIRT : mix(DIRT, 0, 0.08)) : CLIFF;
    case K.LAVA: case K.BLACKSAND: return level & 1 ? 0x2a2626 : 0x343030;
    case K.TOWN: case K.ROAD: return level & 1 ? STONE : mix(STONE, 0, 0.08);
    case K.ROCK: case K.SNOW: return level === 0 ? mix(top, 0, 0.06) : level & 1 ? 0x8a867c : 0x7e7a70;
    default: return mix(top, 0, 0.08);
  }
}

export class ChunkManager {
  constructor(arch, root, mats) {
    this.a = arch;
    this.root = root;
    this.mats = mats;
    this.chunks = new Map();
    this.n = Math.ceil(WORLD / CHUNK);
  }

  key(cx, cz) { return cz * 1000 + cx; }

  // Sample tile data for the chunk plus a 1-tile border.
  _tiles(cx, cz) {
    const S = CHUNK + 2;
    const H = new Float32Array(S * S), Kd = new Uint8Array(S * S), Tw = new Array(S * S);
    const x0 = cx * CHUNK - 1, z0 = cz * CHUNK - 1;
    for (let j = 0; j < S; j++) for (let i = 0; i < S; i++) {
      const [h, k, t] = tileInfo(this.a, x0 + i, z0 + j);
      H[j * S + i] = h; Kd[j * S + i] = k; Tw[j * S + i] = t;
    }
    return { H, Kd, Tw, S, x0, z0 };
  }

  _terrain(td) {
    const { H, Kd, S, x0, z0 } = td;
    const q = new QuadBuilder();
    for (let j = 1; j < S - 1; j++) for (let i = 1; i < S - 1; i++) {
      const k = j * S + i;
      const h = H[k], kind = Kd[k];
      const x = x0 + i, z = z0 + j;
      const col = tileColor(kind, h, x, z);
      q.top(x, z, x + 1, z + 1, h, col);
      for (let d = 0; d < 4; d++) {
        const nk = (j + DIRS[d][1]) * S + i + DIRS[d][0];
        const hn = x + DIRS[d][0] < 0 || z + DIRS[d][1] < 0 || x + DIRS[d][0] >= WORLD || z + DIRS[d][1] >= WORLD ? FLOOR : H[nk];
        if (hn >= h) continue;
        let level = 0;
        for (let top = h; top > hn + 1e-4; top -= 0.5, level++) {
          q.side(x, z, d, Math.max(hn, top - 0.5), top, sideColor(kind, col, level), d < 2 ? 0.86 : 0.78);
        }
      }
    }
    return q.geometry();
  }

  // Scenery and buildings as instanced meshes, plus animated bits and ambient critters.
  _props(td, chunk) {
    const { H, Kd, Tw, S, x0, z0 } = td;
    const groups = new Map();
    const tmpM = new THREE.Matrix4(), q = new THREE.Quaternion(), p = new THREE.Vector3(), s = new THREE.Vector3();
    const UP = new THREE.Vector3(0, 1, 0);
    const add = (geo, x, y, z, rot = 0, sc = 1) => {
      let arr = groups.get(geo);
      if (!arr) groups.set(geo, (arr = []));
      q.setFromAxisAngle(UP, rot);
      tmpM.compose(p.set(x, y, z), q, s.set(sc, sc, sc));
      arr.push(tmpM.clone());
    };
    const a = this.a;
    const seed = a.seed & 0xffff;
    const landmarks = new Set();
    for (let j = 1; j < S - 1; j++) for (let i = 1; i < S - 1; i++) {
      const k = j * S + i, kind = Kd[k], h = H[k];
      const x = x0 + i, z = z0 + j;
      const r = hash2(x * 7 + seed, z * 13 - seed);
      const r2 = hash2(x * 31 + 5, z * 17 + seed);
      const px = x + 0.25 + r2 * 0.5, pz = z + 0.25 + hash2(x + 3, z * 5 + 1) * 0.5;
      const rot = Math.floor(r2 * 4) * Math.PI / 2;
      switch (kind) {
        case K.FOREST:
          if (r < 0.4) {
            const kn = a.nKind.get2(x, z) + (r2 - 0.5) * 0.3;
            const tone = Math.floor(r2 * 3) / 2;
            if (kn > 0.1) add(M.propGeometry({ k: 'pine', c: mix(0x3f7a4a, 0x2f5f3a, tone) }), px, h, pz, rot, 0.8 + r2 * 0.5);
            else if (kn < -0.25) add(M.propGeometry({ k: 'birch' }), px, h, pz, rot, 0.8 + r2 * 0.4);
            else add(M.propGeometry({ k: 'tree', c: mix(0x5f9e40, 0x4a8a3a, tone) }), px, h, pz, rot, 0.8 + r2 * 0.5);
          } else if (r < 0.42) add(M.propGeometry({ k: 'mushroom' }), px, h, pz, rot);
          break;
        case K.GRASS:
          if (r < 0.025) add(M.propGeometry({ k: 'tree', c: mix(0x6aae45, 0x5a9e3a, Math.floor(r2 * 3) / 2) }), px, h, pz, rot, 0.9 + r2 * 0.5);
          else if (r < 0.05) add(M.propGeometry({ k: 'bush' }), px, h, pz, rot);
          else if (r < 0.1) add(M.propGeometry({ k: 'flowers', c: [0xf2f2f2, 0xf2c14e, 0xe87fb0, 0xa07fe0, 0xe85050][Math.floor(r2 * 5)] }), px, h, pz, rot);
          else if (r < 0.11) add(M.propGeometry({ k: 'rock' }), px, h, pz, rot);
          break;
        case K.SAND: case K.BLACKSAND:
          if (Tw[k]) { this._beach(Tw[k], x, z, h, r, r2, add, chunk); break; }
          if (r < 0.02) add(M.propGeometry({ k: 'rock' }), px, h, pz, rot);
          else if (r < 0.03) add(M.propGeometry({ k: 'log' }), px, h, pz, rot);
          else if (r < 0.05 && kind === K.SAND) add(sceneryGeometry({ k: 'palm', lean: r2 < 0.5 ? 1 : 0 }), px, h, pz, rot * 3);
          break;
        case K.JUNGLE:
          if (r < 0.14) add(sceneryGeometry({ k: 'palm', lean: r2 < 0.3 ? 1 : 0 }), px, h, pz, r2 * 6.28, 0.9 + r2 * 0.4);
          else if (r < 0.34) add(sceneryGeometry({ k: 'broadleaf', c: mix(0x3f9a3a, 0x2f7a3a, Math.floor(r2 * 3) / 2) }), px, h, pz, rot, 0.8 + r2 * 0.5);
          else if (r < 0.42) add(sceneryGeometry({ k: 'treefern' }), px, h, pz, rot);
          else if (r < 0.6) add(sceneryGeometry({ k: 'fern' }), px, h, pz, rot);
          else if (r < 0.62) add(M.propGeometry({ k: 'flowers', c: [0xe85050, 0xf28c3c, 0xe87fb0][Math.floor(r2 * 3)] }), px, h, pz, rot);
          break;
        case K.DRY:
          if (r < 0.025) add(sceneryGeometry({ k: 'kiawe' }), px, h, pz, rot, 0.9 + r2 * 0.4);
          else if (r < 0.08) add(sceneryGeometry({ k: 'scrub' }), px, h, pz, rot);
          else if (r < 0.09) add(M.propGeometry({ k: 'rock' }), px, h, pz, rot);
          break;
        case K.LAVA:
          if (r < 0.03) add(sceneryGeometry({ k: 'lavarock' }), px, h, pz, rot, 0.8 + r2);
          else if (r < 0.036) add(sceneryGeometry({ k: 'fern' }), px, h, pz, rot);
          break;
        case K.RESORT:
          this._resortGrounds(Tw[k], x, z, h, r, r2, add);
          break;
        case K.ROCK:
          if (r < 0.07) add(M.propGeometry({ k: 'rock' }), px, h, pz, rot, 1 + r2);
          else if (r < 0.1) add(M.propGeometry({ k: 'pine', c: 0x3f6a4a }), px, h, pz, rot, 0.7);
          break;
        case K.FIELD: {
          const yard = farmYard(x, z);
          if (yard) {
            if (yard.lx === 4 && yard.lz === 4) this._farmstead(x, z, h, r, add);
            break;
          }
          const crop = cropAt(x, z);
          if (crop === 'cane') { if (r < 0.7) add(sceneryGeometry({ k: 'sugarcane' }), x + 0.5, h, z + 0.5, rot); break; }
          if (crop === 'pineapple') { if (!(x & 1)) { add(sceneryGeometry({ k: 'pineapple' }), x + 0.5, h, z + 0.3); add(sceneryGeometry({ k: 'pineapple' }), x + 0.5, h, z + 0.8); } break; }
          if (crop === 'veg') { if (x & 1) { add(sceneryGeometry({ k: 'cabbage' }), x + 0.5, h, z + 0.25); add(sceneryGeometry({ k: 'cabbage' }), x + 0.5, h, z + 0.75); } break; }
          if (crop === 'orchard') { if (x % 3 === 0 && z % 3 === 0) add(M.propGeometry({ k: 'fruit_tree', c: [0xe85050, 0xf2a03c, 0xf2d04e][Math.floor(r * 3)] }), x + 0.5, h, z + 0.5, rot); break; }
          if (crop === 'lavender') { if (x & 1) add(sceneryGeometry({ k: 'lavender' }), x + 0.5, h, z + 0.5, Math.PI / 2); break; }
          if (r < 0.012) add(M.propGeometry({ k: 'haybale' }), px, h, pz, rot);
          else if (r < 0.014) add(M.propGeometry({ k: 'scarecrow' }), px, h, pz, rot);
          else if (r < 0.0155) {
            add(M.propGeometry({ k: 'windmill' }), x + 0.5, h, z + 0.5);
            const sails = new THREE.Mesh(M.windmillSails(), this.mats.land);
            sails.position.set(x + 0.5 + M.WINDMILL_HUB.x, h + M.WINDMILL_HUB.y, z + 0.5);
            sails.castShadow = true;
            chunk.group.add(sails);
            chunk.anim.push((t) => { sails.rotation.x = t * 0.8 + r * 10; });
          }
          break;
        }
        case K.SHALLOW: case K.WATER: {
          const res = resortAt(a, x + 0.5, z + 0.5);
          if (res && r < 0.05) this._swimmer(x + 0.5, z + 0.5, r, r2, chunk);
          if (kind === K.WATER) break;
          if (r < 0.12) {
            let land = false;
            for (const [dx, dz] of DIRS) { const nk = Kd[(j + dz) * S + i + dx]; if (nk >= K.SAND && nk !== K.TOWN && nk !== K.ROAD) land = true; }
            if (land) add(M.propGeometry({ k: 'reeds' }), px, h, pz, rot);
          }
          break;
        }
        case K.ROAD:
          if (Tw[k] && r < 0.04) add(M.propGeometry({ k: 'lamp' }), px, h, pz); // street lamps in towns only
          break;
        case K.TOWN: {
          const t = Tw[k];
          this._building(t, x, z, h, r, r2, add, chunk, landmarks, Kd, S, i, j);
          break;
        }
      }
    }
    for (const [geo, mats] of groups) {
      const im = new THREE.InstancedMesh(geo, this.mats.land, mats.length);
      mats.forEach((m, k) => im.setMatrixAt(k, m));
      im.castShadow = true;
      im.receiveShadow = true;
      im.computeBoundingSphere();
      chunk.group.add(im);
    }
  }

  _building(t, x, z, h, r, r2, add, chunk, landmarks, Kd, S, i, j) {
    const cx = x + 0.5, cz = z + 0.5;
    const d = Math.hypot(cx - t.x, cz - t.z) / t.radius;
    const dock = Math.hypot(cx - t.berthX, cz - t.berthZ);
    // face the nearest road
    let rot = 0;
    for (const [dx, dz, a] of [[0, 1, 0], [1, 0, Math.PI / 2], [0, -1, Math.PI], [-1, 0, -Math.PI / 2]]) {
      if (Kd[(j + dz) * (S) + i + dx] === K.ROAD) { rot = a; break; }
    }
    const wall = WALLS[(t.walls + Math.floor(r2 * 3)) % WALLS.length];
    const roof = ROOFS[(t.roofs + Math.floor(r * 5)) % ROOFS.length];
    // Landmark at the town centre and a shipyard by the water.
    if (Math.round(cx - t.x - 1) === 0 && Math.round(cz - t.z - 1) === 0) {
      const lk = t.tier === 'large' ? 'tower' : 'church';
      add(M.propGeometry({ k: lk, wall: 0xe8e0d0, roof }), cx, h, cz, rot + Math.PI / 2);
      return;
    }
    if (t.shipyard && !t.yardTile) t.yardTile = this._yardTile(t);
    if (t.yardTile && t.yardTile[0] === x && t.yardTile[1] === z) {
      add(M.shipyardGeometry(), cx, h, cz, Math.atan2(-(t.dockZ - cz), t.dockX - cx) - Math.PI / 2);
      return;
    }
    if (t.tier === 'city' && !t.lightTile) t.lightTile = this._lightTile(t);
    if (t.lightTile && t.lightTile[0] === x && t.lightTile[1] === z) {
      add(M.propGeometry({ k: 'lighthouse' }), cx, h, cz);
      const lamp = new THREE.PointLight(0xffe9a0, 8, 14, 1.5);
      lamp.position.set(cx, h + 25 * M.S, cz);
      chunk.group.add(lamp);
      return;
    }
    const density = { small: 0.55, medium: 0.7, large: 0.82, city: 0.9 }[t.tier];
    if (r > density) {
      if (r > 0.97) add(M.propGeometry({ k: 'tree', c: 0x6aae45 }), cx, h, cz, rot, 0.8);
      else if (r > 0.94) add(M.propGeometry({ k: 'flowerbed', c: SHIRTS[Math.floor(r2 * 9)] }), cx, h, cz, rot);
      else if (r > 0.92) add(M.propGeometry({ k: 'bench' }), cx, h, cz, rot);
      return;
    }
    if (dock < 6 && (t.tier !== 'small' || r < 0.3)) {
      if (r < 0.25) add(M.propGeometry({ k: 'stall', c: [0xd94f4f, 0x4f7fd9, 0x5fae5f, 0xf2a03c][Math.floor(r2 * 4)] }), cx, h, cz, rot);
      else if (r < 0.5) { add(M.propGeometry({ k: r2 < 0.5 ? 'crate' : 'barrel' }), cx - 0.2, h, cz, 0); add(M.propGeometry({ k: 'crate' }), cx + 0.2, h, cz + 0.15, 0); }
      else add(M.propGeometry({ k: 'warehouse', roof: 0x6a6a70 }), cx, h, cz, rot);
      return;
    }
    if (t.tier === 'city' && d < 0.35) {
      if (r < density * 0.5) add(M.officeGeometry(3 + Math.floor(r2 * 5), r2 < 0.5 ? 0x4f7fd9 : 0x5fae5f), cx, h, cz, 0);
      else add(M.apartmentGeometry(wall, roof, 3 + Math.floor(r2 * 3)), cx, h, cz, rot);
    } else if ((t.tier === 'city' && d < 0.75) || (t.tier === 'large' && d < 0.45)) {
      add(M.apartmentGeometry(wall, roof, 2 + Math.floor(r2 * 2)), cx, h, cz, rot);
    } else if (t.tier === 'city' && r < 0.15) {
      add(M.propGeometry({ k: 'warehouse', roof }), cx, h, cz, rot);
    } else {
      const tall = r2 < (t.tier === 'small' ? 0.15 : 0.4);
      const chim = r < density * 0.6;
      add(M.propGeometry({ k: 'house', wall, roof, tall, chim }), cx, h, cz, rot);
      if (chim) {
        const ct = M.chimneyTop(tall);
        const c = Math.cos(rot), sn = Math.sin(rot);
        chunk.chimneys.push({ x: cx + ct.x * c + ct.z * sn, y: h + ct.y, z: cz - ct.x * sn + ct.z * c, t: r * 2 });
      }
    }
  }

  // A farmhouse, barn, silo and tractor in a field patch's yard.
  _farmstead(x, z, h, r, add) {
    const wall = WALLS[Math.floor(r * 97) % WALLS.length], roof = ROOFS[Math.floor(r * 53) % ROOFS.length];
    add(M.propGeometry({ k: 'house', wall, roof, tall: r < 0.5, chim: true }), x + 0.5, h, z + 0.5, 0);
    add(sceneryGeometry({ k: 'barn' }), x + 2.5, h, z + 0.6, Math.PI);
    add(sceneryGeometry({ k: 'silo' }), x + 2.6, h, z + 2.4);
    add(sceneryGeometry({ k: 'tractor' }), x + 0.4, h, z + 2.3, r * 6.28);
    add(M.propGeometry({ k: 'haybale' }), x - 0.5, h, z + 1.5, 0.4);
  }

  // Hotel wings at the back, a pool with loungers, a tiki bar, palms and flowerbeds.
  _resortGrounds(res, x, z, h, r, r2, add) {
    const { u, v } = resortUV(res, x + 0.5, z + 0.5);
    const ru = Math.round(u), rv = Math.round(v);
    const face = Math.atan2(-res.ux, -res.uz); // model +x along the beach
    if (u < -5.5 && Math.abs(rv) <= 7 && (rv + 99) % 4 !== 0) {
      const wall = [0xf7f3ea, 0xf2e6c9, 0xf2d0c0][res.seed % 3], roof = [0x2fb0b0, 0xe8805a, 0x4f9fd9][(res.seed >> 3) % 3];
      add(M.apartmentGeometry(wall, roof, 3 + ((res.seed >> 5) & 1)), x + 0.5, h, z + 0.5, face);
      return;
    }
    // The pool (5 × 3 tiles) only where its whole footprint is resort ground.
    if (res.pool === undefined) {
      const ok = [[-4.5, -2.5], [-4.5, 2.5], [-1.5, -2.5], [-1.5, 2.5], [-3, 0]].every(([pu, pv]) => {
        const wx = res.x + res.ux * pu - res.uz * pv, wz = res.z + res.uz * pu + res.ux * pv;
        return tileInfo(this.a, Math.floor(wx), Math.floor(wz))[1] === K.RESORT;
      });
      res.pool = ok;
    }
    if (res.pool && ru === -3 && rv === 0) { add(sceneryGeometry({ k: 'pool' }), x + 0.5, h + 0.01, z + 0.5, face); return; }
    if (res.pool && Math.abs(u + 3) < 1.8 && Math.abs(v) < 2.8) return; // under the pool
    if (ru === -1 && Math.abs(rv) <= 2) {
      for (const o of [-0.25, 0.25]) add(sceneryGeometry({ k: 'lounger' }), x + 0.5 - res.uz * o, h, z + 0.5 + res.ux * o, Math.atan2(res.uz, -res.ux));
      return;
    }
    if (ru === -3 && rv === 5) { add(sceneryGeometry({ k: 'tikibar' }), x + 0.5, h, z + 0.5, face); return; }
    if (r < 0.2) add(sceneryGeometry({ k: 'palm', lean: r2 < 0.4 ? 1 : 0 }), x + 0.3 + r2 * 0.4, h, z + 0.4, r2 * 6.28);
    else if (r < 0.3) add(M.propGeometry({ k: 'flowerbed', c: [0xe85050, 0xf2c14e, 0xe87fb0, 0xf28c3c][Math.floor(r2 * 4)] }), x + 0.5, h, z + 0.5);
  }

  // The resort's beach: umbrellas with loungers in rows, towels with sunbathers, surfboards,
  // sandcastles, and a volleyball game.
  _beach(res, x, z, h, r, r2, add, chunk) {
    const { u, v } = resortUV(res, x + 0.5, z + 0.5);
    const ru = Math.round(u), rv = Math.round(v);
    const along = Math.atan2(-res.ux, -res.uz), toSea = Math.atan2(-res.uz, res.ux);
    if (res.court === undefined) {
      // one court per resort, on the first sand tile along the beach from its centre
      res.court = null;
      for (const cu of [1, 0, 2]) {
        const wx = res.x + res.ux * cu + res.uz * 6, wz = res.z + res.uz * cu - res.ux * 6;
        const tk = tileInfo(this.a, Math.floor(wx), Math.floor(wz))[1];
        if (tk === K.SAND || tk === K.BLACKSAND) { res.court = [Math.floor(wx), Math.floor(wz)]; break; }
      }
    }
    if (res.court && res.court[0] === x && res.court[1] === z) { this._volleyball(x + 0.5, z + 0.5, h, res, chunk, add, along); return; }
    if (rv > -9 && rv < -3 && ru >= -1 && ru <= 3) return; // the court
    const pick = (arr, k) => arr[Math.floor(hash2(x * 3 + k, z * 7 - k) * arr.length)];
    if ((rv + 99) % 3 === 0 && (ru + 99) % 3 === 1) {
      add(sceneryGeometry({ k: 'umbrella', c: pick(UMBRELLAS, 1) }), x + 0.5, h, z + 0.5);
      add(sceneryGeometry({ k: 'lounger' }), x + 0.5 - res.uz * 0.3, h, z + 0.5 + res.ux * 0.3, toSea + Math.PI);
      if (r < 0.5) add(sceneryGeometry({ k: 'sunbather', shirt: pick(SWIMWEAR, 2), skin: pick(SKINS, 3), hair: pick(HAIRS, 4) }), x + 0.5 - res.uz * 0.3, h + 1.5 * M.S, z + 0.5 + res.ux * 0.3, toSea + Math.PI);
      return;
    }
    if (r < 0.12) {
      const c = pick(TOWELS, 5);
      add(sceneryGeometry({ k: 'towel', c }), x + 0.5, h, z + 0.5, toSea + Math.PI);
      if (r < 0.09) add(sceneryGeometry({ k: 'sunbather', shirt: pick(SWIMWEAR, 6), skin: pick(SKINS, 7), hair: pick(HAIRS, 8) }), x + 0.5, h + M.S, z + 0.5, toSea + Math.PI);
    } else if (r < 0.15) add(sceneryGeometry({ k: 'surfboard', c: pick(UMBRELLAS, 9) }), x + 0.3 + r2 * 0.4, h, z + 0.5, along);
    else if (r < 0.17) {
      add(sceneryGeometry({ k: 'sandcastle' }), x + 0.5, h, z + 0.5, r2 * 6);
      const kid = { shirt: pick(SWIMWEAR, 10), skin: pick(SKINS, 11), hair: pick(HAIRS, 12), pants: pick(SWIMWEAR, 13) };
      const m = new THREE.Mesh(M.personGeometry(kid, true), this.mats.land);
      m.position.set(x + 0.5 - 0.35, h, z + 0.5); m.scale.setScalar(0.75); m.castShadow = true;
      chunk.group.add(m);
    }
  }

  _volleyball(cx, cz, h, res, chunk, add, along) {
    add(sceneryGeometry({ k: 'volleynet' }), cx, h, cz, along + Math.PI / 2);
    // Players on either side of the net (along the beach), hitting a ball back and forth.
    const ax = -res.uz, az = res.ux; // unit vector along the beach
    const spots = [[-1.3, -0.5], [-1.3, 0.5], [1.3, -0.5], [1.3, 0.5]];
    const players = spots.map(([s, o], i) => {
      const d = { shirt: SWIMWEAR[(res.seed + i * 3) % SWIMWEAR.length], skin: SKINS[(res.seed + i) % SKINS.length], hair: HAIRS[(res.seed >> 2 + i) % HAIRS.length], pants: SWIMWEAR[(res.seed + i * 5 + 1) % SWIMWEAR.length] };
      const m = new THREE.Mesh(M.personGeometry(d, false), this.mats.land);
      m.castShadow = true;
      m.rotation.y = Math.atan2(s > 0 ? az : -az, s > 0 ? -ax : ax);
      chunk.group.add(m);
      return { m, x: cx + ax * s + res.ux * o, z: cz + az * s + res.uz * o };
    });
    const ball = new THREE.Mesh(sceneryGeometry({ k: 'ball', c: 0xf2c14e }), this.mats.land);
    chunk.group.add(ball);
    const order = [0, 2, 1, 3];
    chunk.anim.push((t) => {
      const T = 1.6, n = Math.floor(t / T), f = (t / T) - n;
      const a = players[order[n % 4]], b = players[order[(n + 1) % 4]];
      ball.position.set(a.x + (b.x - a.x) * f, h + 0.9 + Math.sin(Math.PI * f) * 1.6, a.z + (b.z - a.z) * f);
      players.forEach((p, i) => {
        const hitting = p === a && f < 0.15 || p === b && f > 0.85;
        const sway = Math.sin(t * 1.3 + i * 2) * 0.25;
        p.m.position.set(p.x + res.ux * sway, h + (hitting ? 0.18 : Math.abs(Math.sin(t * 6 + i)) * 0.03), p.z + res.uz * sway);
      });
    });
  }

  _swimmer(x, z, r, r2, chunk) {
    const pick = (arr, k) => arr[Math.floor(hash2(x * 5 + k, z * 3 - k) * arr.length)];
    const m = new THREE.Mesh(sceneryGeometry({ k: 'swimmer', skin: pick(SKINS, 1), hair: pick(HAIRS, 2), c: r < 0.02 ? pick(UMBRELLAS, 3) : 0 }), this.mats.land);
    chunk.group.add(m);
    const ph = r2 * 6.28;
    chunk.anim.push((t) => {
      m.position.set(x + Math.sin(t * 0.25 + ph) * 0.7, WATER_Y - 0.12 + Math.sin(t * 2 + ph) * 0.03, z + Math.cos(t * 0.2 + ph) * 0.5);
      m.rotation.y = -t * 0.25 - ph;
    });
  }

  _yardTile(t) {
    // land tile nearest the dock, a little to the side of the pier
    let best = null, bd = Infinity;
    for (let dz = -t.radius; dz <= t.radius; dz++) for (let dx = -t.radius; dx <= t.radius; dx++) {
      const x = Math.floor(t.x) + dx, z = Math.floor(t.z) + dz;
      const [, k] = tileInfo(this.a, x, z);
      if (k !== K.TOWN) continue;
      const d = Math.hypot(x + 0.5 - t.dockX, z + 0.5 - t.dockZ) + (t.pier.has(`${x},${z}`) ? 99 : 0);
      const side = Math.abs((x + 0.5 - t.berthX) * (t.z - t.dockZ) - (z + 0.5 - t.berthZ) * (t.x - t.dockX)) / (Math.hypot(t.x - t.dockX, t.z - t.dockZ) || 1);
      const score = d + (side < 2 ? 50 : 0);
      if (score < bd) { bd = score; best = [x, z]; }
    }
    return best || [-1, -1];
  }

  _lightTile(t) {
    let best = null, bd = Infinity;
    for (let dz = -t.radius - 4; dz <= t.radius + 4; dz++) for (let dx = -t.radius - 4; dx <= t.radius + 4; dx++) {
      const x = Math.floor(t.x) + dx, z = Math.floor(t.z) + dz;
      const [, k, tw] = tileInfo(this.a, x, z);
      if (k !== K.TOWN || tw !== t) continue;
      const d = Math.hypot(x - t.dockX, z - t.dockZ);
      const side = Math.abs((x - t.dockX) * (t.z - t.dockZ) - (z - t.dockZ) * (t.x - t.dockX)) / (Math.hypot(t.x - t.dockX, t.z - t.dockZ) || 1);
      const score = d - side * 0.8 + (t.yardTile && Math.hypot(x - t.yardTile[0], z - t.yardTile[1]) < 3 ? 99 : 0);
      if (score < bd) { bd = score; best = [x, z]; }
    }
    return best || [-1, -1];
  }

  _critters(td, chunk) {
    const { H, Kd, Tw, S, x0, z0 } = td;
    const a = this.a;
    const out = [];
    const spawn = (k, x, z, zone, extra = {}) => {
      const d = { k, pos: { x, y: z }, tgt: { x, y: z }, home: { x, y: z }, zone, radius: extra.radius || 3, wait: hash2(x, z) * 3, t: hash2(z, x) * 10, ang: hash2(x + 1, z) * 6.28, ...extra };
      const body = k === 'person' || k === 'kid' ? new THREE.Mesh(M.personGeometry(d, false), this.mats.land) : new THREE.Mesh(M.critterGeometry(d), this.mats.land);
      body.castShadow = true;
      const g = new THREE.Group();
      g.add(body);
      if (k === 'kid') g.scale.setScalar(0.75);
      chunk.group.add(g);
      out.push({ d, g, body });
    };
    let townTiles = 0, people = 0, grazers = 0, ducks = 0, deer = 0, gulls = 0;
    for (let j = 1; j < S - 1; j += 1) for (let i = 1; i < S - 1; i += 1) {
      const k = j * S + i, kind = Kd[k];
      const x = x0 + i + 0.5, z = z0 + j + 0.5;
      const r = hash2(x * 3 + 11, z * 5 + a.seed % 997);
      if ((kind === K.ROAD || kind === K.TOWN) && Tw[k]) {
        townTiles++;
        if (r < 0.035 && people < 10) {
          const look = { shirt: SHIRTS[Math.floor(r * 2e3) % 9], skin: SKINS[Math.floor(r * 3e3) % 5], hair: HAIRS[Math.floor(r * 5e3) % 6], pants: 0x3a3a5a };
          spawn(r < 0.008 ? 'kid' : 'person', x, z, 'town', { ...look, radius: 4 });
          people++;
        } else if (r > 0.997) spawn(r > 0.9985 ? 'cat' : 'dog', x, z, 'town');
        if (Tw[k].tier === 'city' && r > 0.9 && r < 0.903 && gulls < 3) { spawn('gull', x, z, 'air', { radius: 8 }); gulls++; }
      } else if ((kind === K.SAND || kind === K.RESORT) && Tw[k] && r < 0.06 && people < 10) {
        const look = { shirt: SWIMWEAR[Math.floor(r * 2e3) % SWIMWEAR.length], skin: SKINS[Math.floor(r * 3e3) % 5], hair: HAIRS[Math.floor(r * 5e3) % 6], pants: SWIMWEAR[Math.floor(r * 7e3) % SWIMWEAR.length] };
        spawn(r < 0.015 ? 'kid' : 'person', x, z, kind === K.SAND ? 'beach' : 'resort', { ...look, radius: 4 });
        people++;
      } else if (kind === K.FIELD && r < 0.012 && grazers < 2) {
        const kindA = ['sheep', 'sheep', 'cow', 'goat'][Math.floor(r * 400) % 4];
        for (let n = 0; n < 4; n++) spawn(kindA, x + (hash2(n, x) - 0.5) * 2, z + (hash2(z, n) - 0.5) * 2, 'meadow', { radius: 3 });
        grazers++;
      } else if (kind === K.GRASS && r < 0.002) spawn(['rabbit', 'fox', 'hedgehog', 'rabbit'][Math.floor(r * 2000) % 4], x, z, 'land');
      else if (kind === K.FOREST && r < 0.0025 && deer < 2) { for (let n = 0; n < 2; n++) spawn('deer', x + n * 0.6, z, 'forest', { radius: 4, antlers: n === 0 }); deer++; }
      else if (kind === K.SHALLOW && r < 0.006 && ducks < 2) {
        spawn(r < 0.003 ? 'swan' : 'duck', x, z, 'water', { radius: 3 });
        ducks++;
      }
    }
    void townTiles;
    for (const c of out) this.placeCritter(c);
    return out;
  }

  placeCritter(o) {
    const d = o.d;
    let y;
    if (d.k === 'gull') y = 3.5 + Math.sin(d.t * 0.7) * 0.4;
    else if (d.zone === 'water') y = WATER_Y - 0.04 + Math.sin(d.t * 2.2) * 0.02;
    else y = tileInfo(this.a, Math.floor(d.pos.x), Math.floor(d.pos.y))[0];
    o.g.position.set(d.pos.x, y + (o.bob || 0), d.pos.y);
    o.g.rotation.y = d.ang;
  }

  zoneOk(zone, x, z) {
    const k = tileInfo(this.a, Math.floor(x), Math.floor(z))[1];
    switch (zone) {
      case 'town': return k === K.TOWN || k === K.ROAD;
      case 'meadow': return k === K.FIELD || k === K.GRASS || k === K.DRY;
      case 'beach': return k === K.SAND || k === K.BLACKSAND;
      case 'resort': return k === K.RESORT || k === K.SAND;
      case 'forest': return k === K.FOREST || k === K.GRASS || k === K.JUNGLE;
      case 'land': return k === K.GRASS || k === K.FOREST || k === K.FIELD || k === K.SAND || k === K.JUNGLE || k === K.DRY;
      case 'water': return k <= K.SHALLOW;
      case 'air': return true;
    }
    return false;
  }

  build(cx, cz, withProps) {
    const chunk = { cx, cz, group: new THREE.Group(), anim: [], chimneys: [], critters: [], props: false };
    const td = this._tiles(cx, cz);
    const terrain = new THREE.Mesh(this._terrain(td), this.mats.land);
    terrain.castShadow = terrain.receiveShadow = true;
    terrain.userData.own = true;
    chunk.group.add(terrain);
    chunk.td = td;
    if (withProps) this.addProps(chunk);
    this.root.add(chunk.group);
    this.chunks.set(this.key(cx, cz), chunk);
    return chunk;
  }

  addProps(chunk) {
    if (chunk.props) return;
    chunk.props = true;
    this._props(chunk.td, chunk);
    chunk.critters = this._critters(chunk.td, chunk);
  }

  dropProps(chunk) {
    if (!chunk.props) return;
    chunk.props = false;
    for (const o of [...chunk.group.children]) {
      if (o.userData.own) continue;
      if (o.isInstancedMesh) o.dispose();
      chunk.group.remove(o);
    }
    chunk.anim = []; chunk.chimneys = []; chunk.critters = [];
  }

  unload(chunk) {
    this.root.remove(chunk.group);
    chunk.group.traverse((o) => {
      if (o.isInstancedMesh) o.dispose();
      else if (o.isMesh && o.userData.own) o.geometry.dispose();
    });
    this.chunks.delete(this.key(chunk.cx, chunk.cz));
  }

  // Keep chunks loaded in a square around (x,z); returns the half-size of the fully loaded square.
  stream(x, z, radius, propRadius, budgetMs = 7) {
    const ccx = Math.floor(x / CHUNK), ccz = Math.floor(z / CHUNK);
    const t0 = performance.now();
    for (const c of [...this.chunks.values()]) {
      const d = Math.max(Math.abs(c.cx - ccx), Math.abs(c.cz - ccz));
      if (d > radius + 1) this.unload(c);
      else if (c.props && d > propRadius + 1) this.dropProps(c);
    }
    let full = -1;
    for (let r = 0; r <= radius; r++) {
      let ringDone = true;
      for (let dz = -r; dz <= r; dz++) for (let dx = -r; dx <= r; dx++) {
        if (Math.max(Math.abs(dx), Math.abs(dz)) !== r) continue;
        const cx = ccx + dx, cz = ccz + dz;
        if (cx < -1 || cz < -1 || cx > this.n || cz > this.n) continue;
        let c = this.chunks.get(this.key(cx, cz));
        if (!c) {
          if (performance.now() - t0 > budgetMs) { ringDone = false; continue; }
          c = this.build(cx, cz, r <= propRadius);
        } else if (!c.props && r <= propRadius) {
          if (performance.now() - t0 > budgetMs) continue;
          this.addProps(c);
        }
      }
      if (!ringDone) break;
      full = r;
    }
    if (full < 0) return null;
    return { x0: (ccx - full) * CHUNK, z0: (ccz - full) * CHUNK, x1: (ccx + full + 1) * CHUNK, z1: (ccz + full + 1) * CHUNK };
  }

  clear() { for (const c of [...this.chunks.values()]) this.unload(c); }
}
