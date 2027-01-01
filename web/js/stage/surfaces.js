// What the room is made of: a picture of each finish (planks, tiles, poured
// concrete, carpet, plaster, cloth...), drawn here, laid over a surface in
// metres so a plank is a plank whatever the room's size (materials.js).
//
// Red says how light the finish is at that point, green how much it mirrors
// there; both 0.5 = as the surface's own colour and shine.  Blue: how far it
// is from the colour chosen (the mortar between red bricks is grey).
//
// A wall's finish also has a relief: each point's slope along and up the wall
// (red, green of `relief`), so a light raking along bricks or pleats draws them.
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
  // ---- walls: [lightness, shine, off its colour, height in metres]
  brick: { m: 1.84, relief: true, make() {                                      // 23 x 7.7 cm with its joint, half-lapped
    const rows = 24, cols = 8, bw = N / cols, bh = N / rows, r = rng(141);
    const tone = Array.from({ length: rows * cols }, () => r()), odd = Array.from({ length: rows * cols }, () => r());
    const rough = noise(256, 256, 142), wear = clouds(5, 143, 4), wob = noise(40, 40, 144);
    return (x, y) => {
      const row = Math.floor(y / bh) % rows, xx = (x + (row % 2) * bw / 2) % N, col = Math.floor(xx / bw) % cols;
      const d = Math.min(line(xx, bw), line(y, bh)) + wob(x, y) * 0.5, k = row * cols + col;
      const face = Math.max(0, Math.min(1, (d - 1.2) / 1.6)), burnt = odd[k] > 0.92 ? 0.76 : 1;
      const brick = (0.84 + tone[k] * 0.32) * burnt + rough(x, y) * 0.1 + wear(x, y) * 0.16;
      return [brick * face + (0.82 + wear(y, x) * 0.12) * (1 - face), face * 0.4, 1 - face, face * 0.009 + rough(x, y) * 0.0012 * face];
    };
  } },
  shutter: { m: 4.8, relief: true, make() {                                     // poured concrete: 2.4 x 1.2 m boards, their tie holes
    const big = clouds(3, 151), fine = noise(256, 256, 152), run = noise(90, 4, 153), r = rng(154);
    const tone = Array.from({ length: 8 }, () => r()), w = N / 2, h = N / 4;
    return (x, y) => {
      const i = Math.floor(x / w) % 2, j = Math.floor(y / h) % 4, seam = Math.min(line(x, w), line(y, h));
      const hx = Math.abs(((x % w) - w / 2)) - w * 0.27, hy = Math.abs((y % h) - h / 2) - h * 0.26, hole = Math.hypot(hx, hy);
      const flat = seam < 1.2 ? 0.72 : 1, pit = hole < 2.6 ? 0.45 : hole < 3.8 ? 1.08 : 1;
      return [(0.92 + tone[i * 4 + j] * 0.14 + big(x, y) * 0.2 + fine(x, y) * 0.06 + run(x, y) * 0.07) * flat * pit, 0.5 + big(y, x) * 0.4,
        0.25, (seam < 1.2 ? -0.004 : 0) - (hole < 2.6 ? 0.012 : 0) + big(x, y) * 0.0015];
    };
  } },
  slats: { m: 1.92, relief: true, make() {                                      // oak slats on black felt, 6 cm apart
    const n = 32, w = N / n, r = rng(161), tone = Array.from({ length: n }, () => r());
    const grain = noise(256, 6, 162), fine = noise(256, 40, 163);
    return (x, y) => {
      const i = Math.floor(x / w) % n, at = (x % w) / w, on = at > 0.16 && at < 0.84;
      if (!on) return [0.1, 0, 0.6, 0];
      const g = grain(x, (y + tone[i] * N) % N) * 0.16 + fine(x, y) * 0.07;
      return [0.84 + tone[i] * 0.3 + g, 0.8, 0, 0.018 * Math.min(1, Math.min(at - 0.16, 0.84 - at) * 14)];
    };
  } },
  pleats: { m: 2.4, relief: true, make() {                                      // a heavy curtain in folds of about 20 cm, no two alike
    const n = 12, r = rng(171), jit = Array.from({ length: n }, () => r() - 0.5), nap = noise(256, 200, 172), sag = noise(12, 3, 173);
    return (x, y) => {
      const u = x / N * n + sag(x, y) * 0.16, i = Math.floor(u), a = jit[((i % n) + n) % n], b = jit[(((i + 1) % n) + n) % n];
      const f = u - i, p = (f + (a * (1 - f) + b * f) * 0.35) * Math.PI * 2;
      const fold = 0.5 + 0.5 * Math.cos(p) + 0.16 * Math.cos(p * 2 + a * 5);
      return [0.52 + fold * 0.55 + nap(x, y) * 0.09, 0.15, 0, fold * 0.04];
    };
  } },
  sheet: { m: 2, relief: true, make() {                                         // ribbed steel: a rib every 25 cm, a screw where it is fixed
    const n = 8, w = N / n, big = clouds(4, 181), streak = noise(120, 3, 182), fine = noise(256, 256, 183);
    return (x, y) => {
      const at = (x % w) / w, up = Math.max(0, Math.min(1, (at < 0.5 ? at - 0.12 : 0.88 - at) / 0.1));
      const lap = line(y, N) < 1.3 ? 0.6 : 1, sx = Math.abs(at - 0.5) * w, sy = line(y + N / 4, N / 2), screw = Math.hypot(sx, sy) < 2.2 ? 0.55 : 1;
      return [(0.92 + up * 0.1 + big(x, y) * 0.16 + streak(x, y) * 0.1 + fine(x, y) * 0.03) * lap * screw, 1 + big(y, x) * 0.5, 0.15, up * 0.03];
    };
  } },
  metro: { m: 1.2, relief: true, make() {                                       // glazed 15 x 7.5 cm tiles, half-lapped
    const cols = 8, rows = 16, w = N / cols, hh = N / rows, r = rng(191), tone = Array.from({ length: cols * rows }, () => r());
    const glaze = noise(30, 30, 192);
    return (x, y) => {
      const row = Math.floor(y / hh) % rows, xx = (x + (row % 2) * w / 2) % N, col = Math.floor(xx / w) % cols;
      const d = Math.min(line(xx, w), line(y, hh));
      if (d < 1.1) return [0.42, 0, 0.7, 0];
      const edge = Math.min(1, (d - 1.1) / 3.2);
      return [0.92 + tone[row * cols + col] * 0.14 + glaze(x, y) * 0.03, 1.2, 0, 0.006 * edge + glaze(x, y) * 0.0007];
    };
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

function tiled(px) {
  const map = new THREE.DataTexture(px, N, N);
  map.wrapS = map.wrapT = THREE.RepeatWrapping;
  map.magFilter = THREE.LinearFilter;
  map.minFilter = THREE.LinearMipmapLinearFilter;
  map.generateMipmaps = true;
  map.anisotropy = 4;
  map.needsUpdate = true;
  return map;
}

/** How steep the finish is at each point, along and up: -1..1 as 0..255. */
function slopes(high, metres) {
  const px = new Uint8Array(N * N * 4), step = 2 * metres / N;
  const b = (v) => Math.max(0, Math.min(255, 127.5 + v * 127.5));
  for (let y = 0; y < N; y++) {
    for (let x = 0; x < N; x++) {
      const at = (i, j) => high[((y + j + N) % N) * N + ((x + i + N) % N)], i = (y * N + x) * 4;
      px[i] = b((at(1, 0) - at(-1, 0)) / step);
      px[i + 1] = b((at(0, 1) - at(0, -1)) / step);
      px[i + 3] = 255;
    }
  }
  return px;
}

// The walls a room can have (app/room/venue.py WALLS): the picture each is made
// of and how much it shines.
export const WALL_FINISH = {
  plaster: ["plaster", 0], brick: ["brick", 0.08], concrete: ["shutter", 0.12], wood: ["slats", 0.3],
  drape: ["pleats", 0.04], metal: ["sheet", 0.7], tiles: ["metro", 1],
};

/** {map, metres, relief} for a finish, or null (none by that name, or no page to
 *  draw on). */
export function finishMap(kind) {
  const f = FINISH[kind];
  if (!f || typeof document === "undefined") return null;
  if (!made.has(kind)) {
    const at = f.make(), px = new Uint8Array(N * N * 4), high = f.relief ? new Float32Array(N * N) : null;
    for (let y = 0, i = 0; y < N; y++) {
      for (let x = 0; x < N; x++, i += 4) {
        const [light, shine, off = 0, up = 0] = at(x, y);
        px[i] = Math.max(0, Math.min(255, light * 127.5));
        px[i + 1] = Math.max(0, Math.min(255, shine * 127.5));
        px[i + 2] = Math.max(0, Math.min(255, off * 255));
        px[i + 3] = 255;
        if (high) high[y * N + x] = up;
      }
    }
    made.set(kind, { map: tiled(px), metres: f.m, relief: high ? tiled(slopes(high, f.m)) : null });
  }
  return made.get(kind);
}
