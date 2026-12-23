// What the room is made of: a picture of each finish (planks, tiles, poured
// concrete, carpet, plaster, cloth...), drawn here, laid over a surface in
// metres so a plank is a plank whatever the room's size (materials.js).
//
// Red says how light the finish is at that point, green how much it mirrors
// there; both 0.5 = as the surface's own colour and shine.
import * as THREE from "three";

const N = 512;

function rng(seed) {
  let s = seed >>> 0 || 1;
  return () => { s ^= s << 13; s >>>= 0; s ^= s >>> 17; s ^= s << 5; s >>>= 0; return s / 4294967296; };
}

/** Soft noise that joins up with itself at the edges: `cx` x `cy` blobs. */
function noise(cx, cy, seed) {
  const r = rng(seed), g = Float32Array.from({ length: cx * cy }, () => r());
  const ease = (t) => t * t * (3 - 2 * t);
  return (x, y) => {
    const fx = x / N * cx, fy = y / N * cy, x0 = Math.floor(fx), y0 = Math.floor(fy);
    const tx = ease(fx - x0), ty = ease(fy - y0);
    const at = (i, j) => g[((j % cy + cy) % cy) * cx + ((i % cx + cx) % cx)];
    const a = at(x0, y0) * (1 - tx) + at(x0 + 1, y0) * tx, b = at(x0, y0 + 1) * (1 - tx) + at(x0 + 1, y0 + 1) * tx;
    return (a * (1 - ty) + b * ty) * 2 - 1;
  };
}

/** Clouds of noise, big and small. */
function clouds(c, seed, steps = 5) {
  const l = Array.from({ length: steps }, (_, i) => noise(c << i, c << i, seed + i * 7));
  return (x, y) => l.reduce((s, f, i) => s + f(x, y) / (1.6 ** i), 0) / 2;
}

// how far a point is from the nearest line of a grid `step` pixels apart
const line = (v, step) => { const m = ((v % step) + step) % step; return Math.min(m, step - m); };

// each finish: how many metres its picture covers, and [lightness, shine] at a pixel (1 = plain)
const FINISH = {
  concrete: { m: 5, make() {
    const big = clouds(3, 11), fine = noise(256, 256, 5), wear = clouds(4, 91, 3);
    return (x, y) => {
      const joint = Math.min(line(x, N), line(y, N)) < 1.1 ? 0.62 : 1;          // a saw cut every 5 m
      return [(1 + big(x, y) * 0.2 + fine(x, y) * 0.07) * joint, (1 + wear(x, y) * 0.9) * joint];
    };
  } },
  wood: { m: 2.4, make() {
    const r = rng(3), rows = 12, tone = [], cut = [];
    for (let i = 0; i < rows; i++) { tone.push([r(), r()]); cut.push(Math.floor(r() * N)); }
    const grain = noise(128, 5, 8), fine = noise(256, 16, 9), knots = clouds(3, 31, 3);
    const w = N / rows;
    return (x, y) => {
      const i = Math.floor(x / w), end = ((y - cut[i] + N) % N), half = end < N / 2 ? 0 : 1;
      const seam = Math.min(line(x, w), 9) < 1 || Math.min(end, Math.abs(end - N / 2), N - end) < 1 ? 0.45 : 1;
      const g = grain(x + tone[i][half] * 300, y) * 0.12 + fine(x, y + tone[i][half] * 400) * 0.1 + knots(x, y) * 0.12;
      return [(0.84 + tone[i][half] * 0.34 + g) * seam, (1 + g * 1.4) * seam];
    };
  } },
  tiles: { m: 1.2, make() {
    const r = rng(17), tone = [r(), r(), r(), r()], vein = clouds(3, 41), w = N / 2;
    return (x, y) => {
      const t = tone[(x < w ? 0 : 1) + (y < w ? 0 : 2)], d = Math.min(line(x, w), line(y, w));
      if (d < 2.2) return [0.5, 0.15];                                          // the joint
      return [0.95 + t * 0.12 + vein(x, y) * 0.12, d < 5 ? 0.7 : 1.05];
    };
  } },
  black: { m: 4, make() {
    const scuff = clouds(4, 61), fine = noise(256, 256, 62);
    return (x, y) => [1 + scuff(x, y) * 0.25 + fine(x, y) * 0.08, 1 + scuff(y, x) * 0.35];
  } },
  carpet: { m: 1.5, make() {
    const pile = noise(256, 256, 71), tuft = noise(96, 96, 72), big = clouds(3, 73, 3);
    return (x, y) => [1 + pile(x, y) * 0.32 + tuft(x, y) * 0.2 + big(x, y) * 0.14, 0];
  } },
  grass: { m: 4, make() {
    const big = clouds(4, 81), blade = noise(256, 64, 82), cross = noise(64, 256, 83);
    return (x, y) => [1 + big(x, y) * 0.45 + blade(x, y) * 0.35 + cross(x, y) * 0.3, 0];
  } },
  plaster: { m: 4, make() {
    const big = clouds(3, 101), fine = noise(256, 256, 102);
    return (x, y) => [1 + big(x, y) * 0.1 + fine(x, y) * 0.05, 1];
  } },
  // stage decks: 2 x 1 m boards side by side, scuffed
  deck: { m: 2, make() {
    const scuff = clouds(4, 111), fine = noise(256, 256, 112);
    return (x, y) => {
      const gap = Math.min(line(y, N / 2), line(x, N)) < 1.3 ? 0.4 : 1;
      return [(1 + scuff(x, y) * 0.26 + fine(x, y) * 0.12) * gap, (1 + scuff(y, x) * 0.6) * gap];
    };
  } },
  grain: { m: 1.6, make() {                                                     // a piece of furniture's wood
    const a = noise(3, 90, 121), b = noise(12, 256, 122), c = clouds(2, 123, 3);
    return (x, y) => { const g = a(x, y) * 0.2 + b(x, y) * 0.12 + c(x, y) * 0.16; return [1 + g, 1 + g]; };
  } },
  cloth: { m: 0.6, make() {
    const nap = noise(200, 200, 131), big = clouds(4, 132, 3);
    return (x, y) => [1 + nap(x, y) * 0.16 + big(x, y) * 0.2, 1];
  } },
  mesh: { m: 0.2, make() {                                                      // a speaker's steel grille
    const w = N / 16;
    return (x, y) => {
      const row = Math.floor(y / w), dx = line(x + (row % 2) * w / 2 + w / 2, w), dy = Math.abs((y % w) - w / 2);
      return [Math.hypot(dx, dy) < w * 0.34 ? 0.25 : 1.45, 1];
    };
  } },
};

const made = new Map();

/** {map, metres} for a finish, or null (none by that name, or no page to
 *  draw on). */
export function finishMap(kind) {
  const f = FINISH[kind];
  if (!f || typeof document === "undefined") return null;
  if (!made.has(kind)) {
    const at = f.make(), px = new Uint8Array(N * N * 4);
    for (let y = 0, i = 0; y < N; y++) {
      for (let x = 0; x < N; x++, i += 4) {
        const [light, shine] = at(x, y);
        px[i] = Math.max(0, Math.min(255, light * 127.5));
        px[i + 1] = Math.max(0, Math.min(255, shine * 127.5));
        px[i + 3] = 255;
      }
    }
    const map = new THREE.DataTexture(px, N, N);
    map.wrapS = map.wrapT = THREE.RepeatWrapping;
    map.magFilter = THREE.LinearFilter;
    map.minFilter = THREE.LinearMipmapLinearFilter;
    map.generateMipmaps = true;
    map.anisotropy = 4;
    map.needsUpdate = true;
    made.set(kind, { map, metres: f.m });
  }
  return made.get(kind);
}
