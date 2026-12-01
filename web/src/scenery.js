// Voxel models for the landscape: tropical and dry-country plants, lava rock, farmsteads and crops,
// and beach-resort furniture and holidaymakers. Same conventions as models.js: one voxel = 1/12 of
// a tile, models face +x and sit on y = 0.
import { Vox, mix } from './voxel.js';
import { hash2 } from './rng.js';
import { S } from './models.js';

const cache = new Map();
function cached(key, fn) {
  let g = cache.get(key);
  if (!g) { g = fn(); cache.set(key, g); }
  return g;
}
const dark = (c, t = 0.25) => mix(c, 0x000000, t);
const light = (c, t = 0.25) => mix(c, 0xffffff, t);
const leafy = (c) => (x, y, z) => (hash2(x * 3 + y * 17, z * 5 + y) < 0.3 ? dark(c, 0.12) : hash2(x + 9, y * 7 + z * 3) < 0.15 ? light(c, 0.12) : c);

export const UMBRELLAS = [0xe85050, 0x4f9fd9, 0xf2c14e, 0x5fbf8f, 0xf28c3c, 0xe87fb0];
export const TOWELS = [0xe85050, 0x4f7fd9, 0xf2c14e, 0x5fae5f, 0xa05fd9, 0xf7f3ea, 0x2fb0b0];

export function sceneryGeometry(p) {
  switch (p.k) {
    // ------------------------------------------------------------ plants and rocks
    case 'palm': return cached(`palm${p.lean || 0}`, () => {
      const v = new Vox();
      const lean = p.lean || 0;
      let x = 0;
      for (let y = 0; y <= 16; y++) {
        x = Math.round(lean * (y / 16) ** 2 * 4);
        v.set(x, y, 0, y % 3 === 0 ? 0x8a6a48 : 0x9c7a52);
      }
      const top = 17, fr = 0x4f9a3a;
      for (const [dx, dz] of [[1, 0], [-1, 0], [0, 1], [0, -1], [1, 1], [-1, -1], [1, -1], [-1, 1]]) {
        for (let s = 1; s <= 6; s++) v.set(x + dx * s, top - Math.floor((s * s) / 10), dz * s, s > 4 ? dark(fr, 0.1) : fr);
      }
      v.box(x, top, 0, x, top + 1, 0, fr);
      v.set(x + 1, top - 1, 1, 0x7a5a2a); v.set(x - 1, top - 1, 0, 0x7a5a2a); v.set(x, top - 1, -1, 0x6a4a22); // coconuts
      return v.build(S, 0.5, 0.5);
    });
    case 'broadleaf': return cached(`broad${p.c}`, () => {
      const v = new Vox();
      v.box(-1, 0, -1, 0, 7, 0, 0x6a4a2e);
      v.blob(-0.5, 10, -0.5, 5.5, 3.2, 5.5, null, leafy(p.c));
      v.blob(2, 12, 1, 3, 2, 3, null, leafy(light(p.c, 0.08)));
      return v.build(S);
    });
    case 'treefern': return cached('treefern', () => {
      const v = new Vox();
      v.box(0, 0, 0, 0, 7, 0, 0x5a4030);
      for (const [dx, dz] of [[1, 0], [-1, 0], [0, 1], [0, -1], [1, 1], [-1, -1], [1, -1], [-1, 1]])
        for (let s = 1; s <= 4; s++) v.set(dx * s, 8 - (s > 2 ? 1 : 0), dz * s, 0x5faa45);
      v.set(0, 8, 0, 0x6aba4a);
      return v.build(S, 0.5, 0.5);
    });
    case 'fern': return cached('fern', () => {
      const v = new Vox();
      for (const [dx, dz] of [[1, 0], [-1, 0], [0, 1], [0, -1], [1, 1], [-1, -1]])
        for (let s = 0; s <= 2; s++) v.set(dx * s, s < 2 ? 1 : 0, dz * s, s ? 0x5faa45 : 0x4f9a3a);
      return v.build(S, 0.5, 0.5);
    });
    case 'scrub': return cached('scrub', () => new Vox().blob(0, 1.2, 0, 2.2, 1.6, 2, null, leafy(0x8a9a4a)).build(S));
    case 'kiawe': return cached('kiawe', () => {
      // flat-topped dry-country tree
      const v = new Vox();
      v.box(0, 0, 0, 0, 4, 0, 0x6b5238);
      v.set(1, 5, 0, 0x6b5238); v.set(-1, 5, 1, 0x6b5238);
      v.blob(0, 7, 0, 5, 1.4, 4.5, null, leafy(0x7a8f3e));
      return v.build(S, 0.5, 0.5);
    });
    case 'lavarock': return cached('lavarock', () => {
      const v = new Vox();
      v.blob(0, 1, 0, 2.6, 1.8, 2.2, null, (x, y, z) => (hash2(x * 5 + y, z * 3 - y) < 0.3 ? 0x2a2626 : 0x3a3434));
      return v.build(S);
    });
    // ------------------------------------------------------------ farms
    case 'sugarcane': return cached('cane', () => {
      const v = new Vox();
      for (const [x, z] of [[-3, -3], [-1, -2], [1, -3], [3, -2], [-3, 1], [-1, 2], [1, 1], [3, 2], [0, 0]]) {
        const h = 9 + Math.floor(hash2(x, z) * 4);
        v.box(x, 0, z, x, h, z, 0x7fae4a);
        v.set(x + 1, h - 1, z, 0x9ac85a); v.set(x - 1, h, z, 0x9ac85a);
      }
      return v.build(S);
    });
    case 'pineapple': return cached('pineapple', () => {
      const v = new Vox();
      v.box(-1, 0, -1, 0, 2, 0, 0xd8a83a);
      v.set(0, 1, 0, 0xb88a2a); v.set(-1, 2, -1, 0xb88a2a);
      for (const [dx, dz] of [[1, 0], [-2, 0], [0, 1], [0, -2], [1, 1], [-2, -2]]) v.set(dx, 3, dz, 0x4f8a3a);
      v.box(-1, 3, -1, 0, 4, 0, 0x5f9a3a);
      return v.build(S);
    });
    case 'cabbage': return cached('cabbage', () => new Vox().blob(0, 1, 0, 1.6, 1.3, 1.6, null, leafy(0x6abf5a)).build(S));
    case 'lavender': return cached('lavender', () => {
      const v = new Vox();
      for (let x = -4; x <= 4; x += 2) for (const z of [-1, 0]) { v.box(x, 0, z, x, 1, z, 0x6f8a5a); v.set(x, 2, z, 0x9a7ad0); v.set(x, 3, z, 0xb59ae0); }
      return v.build(S);
    });
    case 'barn': return cached('barn', () => {
      const v = new Vox();
      const red = 0xb5433c;
      v.box(-6, 0, -5, 6, 7, 5, red);
      v.box(-6, 0, -5, 6, 0, 5, dark(red, 0.2));
      for (const x of [-6, 6]) { v.box(x, 0, -5, x, 7, -5, 0xf2ede0); v.box(x, 0, 5, x, 7, 5, 0xf2ede0); }
      v.box(6, 0, -2, 6, 5, 1, 0x7a3a30); // big doors
      v.box(6, 1, -2, 6, 4, -2, 0xf2ede0); v.box(6, 1, 1, 6, 4, 1, 0xf2ede0);
      for (let i = 0; i < 6; i++) v.box(-7, 8 + i, -5 + i, 7, 8 + i, 5 - i, i % 2 ? 0x5a5a60 : 0x4e4e54);
      v.set(7, 9, 0, 0xf2ede0); // hayloft window
      return v.build(S);
    });
    case 'silo': return cached('silo', () => {
      const v = new Vox();
      for (let y = 0; y <= 16; y++) for (let x = -3; x <= 2; x++) for (let z = -3; z <= 2; z++) {
        if ((x + 0.5) ** 2 + (z + 0.5) ** 2 <= 9) v.set(x, y, z, y % 4 === 0 ? 0xb8bcc0 : 0xd0d4d8);
      }
      v.blob(-0.5, 17, -0.5, 3, 2, 3, 0x9aa0a6);
      return v.build(S);
    });
    case 'tractor': return cached('tractor', () => {
      const v = new Vox();
      const g = 0x3f9a3a;
      v.box(-3, 2, -2, 3, 4, 1, g);
      v.box(-3, 5, -2, -1, 8, 1, g);
      v.box(-3, 6, -1, -1, 7, 0, 0x9ad0f0);
      v.box(-3, 9, -2, -1, 9, 1, 0x2f7a2a);
      v.set(2, 5, -1, 0x404040); v.set(2, 6, -1, 0x404040); // exhaust
      for (const z of [-3, 2]) { v.box(-3, 0, z, -1, 3, z, 0x2a2a2a); v.box(2, 0, z, 3, 1, z, 0x2a2a2a); v.set(-2, 1, z, 0xf2c14e); }
      return v.build(S);
    });
    // ------------------------------------------------------------ beach resort
    case 'umbrella': return cached(`umb${p.c}`, () => {
      const v = new Vox();
      v.box(0, 0, 0, 0, 10, 0, 0xeeeeea);
      for (let r = 0; r <= 5; r++) for (let x = -r; x <= r; x++) for (let z = -r; z <= r; z++) {
        if (Math.max(Math.abs(x), Math.abs(z)) !== r) continue;
        const stripe = (Math.atan2(z, x) * 4 / Math.PI + 8) & 1;
        v.set(x, 11 - Math.floor(r / 2), z, stripe ? p.c : 0xf7f3ea);
      }
      return v.build(S, 0.5, 0.5);
    });
    case 'lounger': return cached('lounger', () => {
      const v = new Vox();
      v.box(-4, 1, -1, 3, 1, 1, 0xf7f3ea);
      v.box(-5, 2, -1, -5, 4, 1, 0xf7f3ea);
      for (const [x, z] of [[-4, -1], [-4, 1], [3, -1], [3, 1]]) v.set(x, 0, z, 0x9a9a9a);
      return v.build(S);
    });
    case 'towel': return cached(`towel${p.c}`, () => {
      const v = new Vox();
      for (let x = -4; x <= 3; x++) for (let z = -2; z <= 1; z++) v.set(x, 0, z, (x & 2) ? p.c : light(p.c, 0.5));
      return v.build(S);
    });
    case 'surfboard': return cached(`surf${p.c}`, () => {
      const v = new Vox();
      for (let y = 0; y <= 11; y++) v.box(0, y, y < 2 || y > 9 ? 0 : -1, 0, y, y < 2 || y > 9 ? 0 : 1, y === 6 ? 0xffffff : p.c);
      return v.build(S, 0.5, 0.5);
    });
    case 'sandcastle': return cached('sandcastle', () => {
      const v = new Vox();
      const sand = 0xd8c080;
      v.box(-2, 0, -2, 2, 2, 2, sand);
      for (const [x, z] of [[-2, -2], [2, -2], [-2, 2], [2, 2]]) v.box(x, 3, z, x, 4, z, dark(sand, 0.08));
      v.set(0, 3, 0, sand); v.set(0, 4, 0, 0xe85050);
      v.set(3, 0, 3, 0xe8b040); v.set(3, 1, 3, 0xe8b040); // bucket
      return v.build(S);
    });
    case 'volleynet': return cached('vnet', () => {
      const v = new Vox();
      for (const z of [-12, 12]) v.box(0, 0, z, 0, 11, z, 0xeeeeea);
      for (let z = -11; z <= 11; z++) for (let y = 8; y <= 11; y++) if ((y + z) % 2 === 0 || y === 11) v.set(0, y, z, y === 11 ? 0xffffff : 0xd8d8d8);
      return v.build(S, 0.5, 0.5);
    });
    case 'ball': return cached(`ball${p.c}`, () => new Vox().blob(0, 1, 0, 1.2, 1.2, 1.2, null, (x, y) => (y > 1 ? 0xffffff : p.c)).build(S));
    case 'pool': return cached('pool', () => {
      // 5 × 3 tiles: white rim, turquoise water with a lighter shimmer
      const v = new Vox();
      for (let x = -30; x < 30; x++) for (let z = -18; z < 18; z++) {
        const rim = x < -28 || x >= 28 || z < -16 || z >= 16;
        v.set(x, 0, z, rim ? 0xf2efe6 : hash2(x, z) < 0.08 ? 0x9ae8f0 : (x + z) & 4 ? 0x46c2e0 : 0x3fb8d8);
      }
      v.box(26, 1, -2, 27, 3, -2, 0xcfd4d8); v.box(26, 1, 1, 27, 3, 1, 0xcfd4d8); // ladder
      return v.build(S, 0, 0, 0);
    });
    case 'tikibar': return cached('tiki', () => {
      const v = new Vox();
      for (const [x, z] of [[-5, -5], [-5, 4], [4, -5], [4, 4]]) v.box(x, 0, z, x, 7, z, 0x7a5232);
      v.box(-4, 0, -4, 3, 3, -4, 0x9c6a3a); v.box(3, 0, -4, 3, 3, 3, 0x9c6a3a); // counter
      v.box(-3, 4, -4, 2, 4, -4, 0xe85050);
      for (let i = 0; i < 4; i++) v.box(-7 + i, 8 + i, -7 + i, 6 - i, 8 + i, 6 - i, i % 2 ? 0xc9a050 : 0xb8903e);
      for (const [x, z] of [[-2, -6], [1, -6]]) v.box(x, 0, z, x, 2, z, 0x7a5232); // bar stools
      return v.build(S);
    });
    case 'sunbather': return cached(`sun${p.shirt}${p.skin}${p.hair}`, () => {
      // lying on their back, head toward -x
      const v = new Vox();
      v.box(2, 0, -1, 5, 0, -1, p.skin); v.box(2, 0, 1, 5, 0, 1, p.skin); // legs
      v.box(0, 0, -1, 1, 1, 1, p.shirt); // swimsuit
      v.box(-3, 0, -1, -1, 1, 1, p.skin); // chest
      v.box(-3, 0, -2, 0, 0, -2, p.skin); v.box(-3, 0, 2, 0, 0, 2, p.skin); // arms
      v.box(-6, 0, -1, -4, 2, 1, p.skin); v.box(-6, 0, -1, -6, 2, 1, p.hair); // head
      v.set(-5, 2, -1, 0x202020); v.set(-5, 2, 0, 0x202020); // sunglasses
      return v.build(S);
    });
    case 'swimmer': return cached(`swim${p.skin}${p.hair}${p.c}`, () => {
      // head and shoulders above the water, maybe in a rubber ring
      const v = new Vox();
      v.box(-1, 0, -2, 0, 1, 2, p.skin);
      v.box(-1, 2, -1, 0, 4, 1, p.skin);
      v.box(-1, 4, -1, 0, 4, 1, p.hair);
      v.set(0, 3, -1, 0x202020); v.set(0, 3, 1, 0x202020);
      if (p.c) for (let x = -3; x <= 2; x++) for (let z = -3; z <= 3; z++) {
        const r = Math.hypot(x + 0.5, z);
        if (r > 2 && r < 3.4) v.set(x, 0, z, (x + z) & 2 ? p.c : 0xffffff);
      }
      return v.build(S, -0.5, 0);
    });
  }
  throw new Error(`no scenery model ${p.k}`);
}
