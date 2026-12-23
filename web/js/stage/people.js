// The people in the room: plain, natural figures in dark clothes, as a
// lighting plot shows them - it is the beams that colour a crowd.
//
// A figure is one skin.  Rings of points are laid round its bones and drawn
// on to the body's surface (bones with flesh of a given thickness that melts
// together where they meet), so a shoulder runs into an arm with no joint to
// see, at a few hundred triangles.  Each point carries how far it is from
// the edge of a sleeve, a collar, a hairline and a belt; the material
// (materials.js, crowdMaterial) dresses it by those, in one draw a pose.
//
// 1 tall standing, feet on y = 0, facing +z; seated, on a seat 0.27 high.
import * as THREE from "three";

const lerp = (a, b, t) => a + (b - a) * t;
const mix3 = (a, b, t) => [lerp(a[0], b[0], t), lerp(a[1], b[1], t), lerp(a[2], b[2], t)];

/** A bone from a to b, `ra` to `rb` thick, flattened front to back by `f`. */
const bone = (a, b, ra, rb = ra, f = 1) => ({ a, b, ra, rb, f });

function toBone(o, x, y, z) {
  const bx = o.b[0] - o.a[0], by = o.b[1] - o.a[1], bz = o.b[2] - o.a[2];
  const px = x - o.a[0], py = y - o.a[1], pz = z - o.a[2];
  const l = bx * bx + by * by + bz * bz;
  const t = l ? Math.max(0, Math.min(1, (px * bx + py * by + pz * bz) / l)) : 0;
  return Math.hypot(px - bx * t, py - by * t, (pz - bz * t) / o.f) - lerp(o.ra, o.rb, t);
}

/** How far a point is from a body of these bones; they melt together over `k`. */
function field(bones, k = 0.03) {
  return (x, y, z) => {
    let d = 1;
    for (const o of bones) {
      const e = toBone(o, x, y, z), h = Math.max(0, k - Math.abs(d - e)) / k;
      d = Math.min(d, e) - h * h * k * 0.25;
    }
    return d;
  };
}

/** The slope of a field: the way out of the body, one long. */
function slope(f, p) {
  const e = 0.002, g = [f(p[0] + e, p[1], p[2]) - f(p[0] - e, p[1], p[2]), f(p[0], p[1] + e, p[2]) - f(p[0], p[1] - e, p[2]), f(p[0], p[1], p[2] + e) - f(p[0], p[1], p[2] - e)];
  const l = Math.hypot(...g) || 1;
  return { n: g.map((v) => v / l), rate: l / (2 * e) || 1 };
}

// [elbow, wrist] and [knee, ankle] for the left (-x) and the right side;
// `sway`: how far the hips stand over to one side; `hair`: worn long
const HANG = [[-0.128, 0.645, -0.02], [-0.128, 0.505, 0.025]];
const right = ([x, y, z]) => [-x, y, z];
const POSES = [
  // at ease, weight on one leg
  { sway: 0.012, arms: [HANG, [[0.135, 0.65, -0.028], [0.12, 0.51, 0.012]]], legs: [[[-0.05, 0.275, 0.012], [-0.052, 0.045, -0.01]], [[0.068, 0.275, 0.028], [0.088, 0.045, 0.012]]] },
  // a drink in hand
  { sway: -0.012, hair: true, arms: [[[-0.12, 0.65, -0.022], [-0.112, 0.51, 0.02]], [[0.13, 0.655, 0.0], [0.075, 0.69, 0.115]]], legs: [[[-0.062, 0.275, 0.026], [-0.076, 0.045, 0.01]], [[0.045, 0.275, 0.01], [0.047, 0.045, -0.012]]] },
  // moving to the music
  { sway: 0.016, arms: [[[-0.142, 0.665, 0.0], [-0.115, 0.68, 0.13]], [[0.15, 0.66, -0.03], [0.14, 0.61, 0.095]]], legs: [[[-0.066, 0.278, 0.05], [-0.082, 0.045, -0.005]], [[0.062, 0.278, 0.038], [0.074, 0.05, -0.02]]] },
  // one hand up
  { sway: -0.01, hair: true, arms: [HANG, [[0.142, 0.91, 0.045], [0.118, 1.045, 0.075]]], legs: [[[-0.06, 0.275, 0.022], [-0.07, 0.045, -0.004]], [[0.06, 0.275, 0.028], [0.075, 0.045, 0.002]]] },
  // both
  { sway: 0.006, arms: [[[-0.15, 0.9, 0.05], [-0.105, 1.03, 0.095]], [[0.142, 0.915, 0.04], [0.122, 1.055, 0.065]]], legs: [[[-0.062, 0.275, 0.025], [-0.076, 0.045, 0]], [[0.062, 0.275, 0.025], [0.076, 0.045, 0]]] },
  // hands on the decks
  { sway: 0, arms: [[[-0.14, 0.66, 0.01], [-0.095, 0.615, 0.135]], [[0.14, 0.66, 0.01], [0.105, 0.62, 0.13]]], legs: [[[-0.06, 0.275, 0.015], [-0.072, 0.045, 0]], [[0.06, 0.275, 0.015], [0.072, 0.045, 0]]] },
  // seated
  { sway: 0, seated: true, arms: [[[-0.128, 0.655, 0.02], [-0.07, 0.565, 0.13]], [[0.128, 0.655, 0.02], [0.066, 0.568, 0.138]]], legs: [[[-0.066, 0.52, 0.215], [-0.07, 0.29, 0.2]], [[0.066, 0.52, 0.215], [0.078, 0.29, 0.225]]] },
];
export const AT_DECKS = 5, SEATED = 6;
/** How a dance floor, and people stood about, hold themselves: how many of
 *  a hundred in each pose. */
export const DANCING = [22, 16, 34, 19, 9], STANDING = [52, 42, 4, 2, 0];

const SHOULDER = [-0.092, 0.808, -0.006], HIP = [-0.046, 0.495, 0];

function bodyOf(P) {
  const sx = P.sway, slim = P.hair ? 0.92 : 1, w = (v) => v * slim;
  const at = (p) => [p[0] * slim, p[1], p[2]], hipAt = (p) => [p[0] + sx, p[1], p[2]];
  const head = [bone([0, 0.945, -0.008], [0, 0.95, 0.004], 0.047, 0.046, 1.12), bone([0, 0.905, 0.012], [0, 0.93, 0.008], 0.03, 0.04, 1.1)];
  if (P.hair) head.push(bone([0, 0.955, -0.02], [0, 0.875, -0.03], 0.048, 0.04, 0.8));
  else head.push(bone([0, 0.958, -0.012], [0, 0.94, -0.018], 0.047, 0.045, 1.08));
  const neck = bone([0, 0.83, -0.01], [0, 0.9, 0], 0.026, 0.024);
  const torso = [
    bone([sx - w(0.032), 0.515, -0.004], [sx + w(0.032), 0.515, -0.004], 0.058, 0.058, 0.88),
    bone([sx * 0.6 - w(0.022), 0.6, 0], [sx * 0.6 + w(0.022), 0.6, 0], w(0.056), w(0.056), 0.86),
    bone([-w(0.042), 0.725, 0], [w(0.042), 0.725, 0], 0.062, 0.062, 0.84),
    bone([-w(0.078), 0.8, -0.006], [w(0.078), 0.8, -0.006], 0.034, 0.034, 1),
    bone([0, 0.845, -0.01], [-w(0.06), 0.815, -0.008], 0.024, 0.022), bone([0, 0.845, -0.01], [w(0.06), 0.815, -0.008], 0.024, 0.022),
  ];
  const arms = [0, 1].map((i) => {
    const sh = at(i ? right(SHOULDER) : SHOULDER), el = at(P.arms[i][0]), wr = at(P.arms[i][1]);
    const tip = mix3(el, wr, 1.36), palm = mix3(el, wr, 1.18);
    return { line: [sh, el, wr, palm, tip], bones: [bone(sh, el, w(0.031), w(0.025)), bone(el, wr, w(0.024), 0.0165), bone(wr, palm, 0.0155, 0.0185), bone(palm, tip, 0.0175, 0.0145)], r: [0.032, 0.026, 0.016, 0.018, 0.0145] };
  });
  const legs = [0, 1].map((i) => {
    const hip = hipAt(i ? right(HIP) : HIP), kn = P.seated ? P.legs[i][0] : hipAt(P.legs[i][0]), an = P.legs[i][1];
    return { line: [hip, kn, an, [an[0], an[1] - 0.02, an[2]]], bones: [bone(hip, kn, 0.05, 0.036), bone(kn, mix3(kn, an, 0.35), 0.035, 0.034), bone(mix3(kn, an, 0.35), an, 0.034, 0.026)], r: [0.05, 0.036, 0.027, 0.026],
      foot: bone([an[0], an[1] - 0.024, an[2] - 0.012], [an[0] * 1.08, an[1] - 0.03, an[2] + 0.066], 0.021, 0.0155) };
  });
  return { head, neck, torso, arms, legs };
}

/** Rings of points along a line of places, drawn on to a body's surface.
 *  `zone(p, t)`: [along the arm, collar, hair, belt] there. */
function tube(out, line, radii, sides, steps, fieldAt, zone, { open = false } = {}) {
  const base = out.pos.length / 3, rings = [];
  for (let s = 0; s + 1 < line.length; s++) {
    for (let j = s ? 1 : 0; j <= steps[s]; j++) rings.push([mix3(line[s], line[s + 1], j / steps[s]), lerp(radii[s], radii[s + 1], j / steps[s]), s + j / steps[s]]);
  }
  const put = (p, t) => {
    const f = fieldAt(t);
    let g = slope(f, p);
    if (f(...p) > -0.022) {                                 // (one deep inside stays there: nobody sees it)
      for (let i = 0; i < 4; i++) { const d = f(...p) / g.rate; p = p.map((v, q) => v - g.n[q] * d); g = slope(f, p); }
    }
    out.pos.push(...p); out.nor.push(...g.n); out.zone.push(...zone(p, t));
  };
  const D = new THREE.Vector3(), A = new THREE.Vector3(), B = new THREE.Vector3();
  rings.forEach(([c, r, t], i) => {
    const a = rings[Math.max(0, i - 1)][0], b = rings[Math.min(rings.length - 1, i + 1)][0];
    D.set(b[0] - a[0], b[1] - a[1], b[2] - a[2]).normalize();
    A.set(0, 0, 1).addScaledVector(D, -D.z);
    if (A.lengthSq() < 0.05) A.set(0, 1, 0).addScaledVector(D, -D.y);
    A.normalize(); B.crossVectors(D, A);
    for (let k = 0; k < sides; k++) {
      const q = k / sides * Math.PI * 2, u = Math.cos(q) * r, v = Math.sin(q) * r;
      put([c[0] + A.x * u + B.x * v, c[1] + A.y * u + B.y * v, c[2] + A.z * u + B.z * v], t);
    }
  });
  for (let i = 0; i + 1 < rings.length; i++) {
    for (let k = 0; k < sides; k++) {
      const a = base + i * sides + k, b = base + i * sides + (k + 1) % sides;
      out.idx.push(a, b, a + sides, b, b + sides, a + sides);
    }
  }
  if (open) return;
  const last = base + (rings.length - 1) * sides, tip = out.pos.length / 3, end = rings[rings.length - 1];
  D.set(...end[0]).sub(A.set(...rings[rings.length - 2][0])).normalize();
  put([end[0][0] + D.x * end[1], end[0][1] + D.y * end[1], end[0][2] + D.z * end[1]], end[2]);
  for (let k = 0; k < sides; k++) out.idx.push(last + k, last + (k + 1) % sides, tip);
}

const kept = new Map();

/** The figure in a pose, `far` with fewer points (a hall of thousands). */
export function personGeo(pose, far = false) {
  const key = pose + (far ? "f" : "");
  if (kept.has(key)) return kept.get(key);
  const P = POSES[pose] || POSES[0], B = bodyOf(P), out = { pos: [], nor: [], zone: [], idx: [] };
  const n = far ? 6 : 10, less = (l) => (far ? l.map((v) => Math.max(1, Math.round(v * 0.55))) : l);
  const waist = 0.535, belt = (p) => (P.seated ? 0.52 + p[2] * 1.2 : waist) - p[1];
  const NONE = -1;
  // the trunk, up to the neck
  const trunk = field([...B.torso, B.neck, ...B.arms.map((a) => a.bones[0]), ...B.legs.map((l) => l.bones[0])]);
  const sw = P.sway;
  tube(out, [[sw, 0.455, 0], [sw, 0.515, 0], [sw * 0.6, 0.6, 0], [0, 0.725, 0], [0, 0.805, -0.006], [0, 0.85, -0.008]],
    [0.05, 0.075, 0.066, 0.085, 0.07, 0.03], far ? 8 : 14, less([1, 2, 3, 3, 2]), () => trunk, (p) => [NONE, p[1] > 0.8 ? 0.039 - Math.hypot(p[0], p[2] + 0.004) : NONE, NONE, belt(p)], { open: true });
  // neck and head: the hairline runs from the brow, over the ear, to the nape
  const headField = field([...B.head, B.neck], 0.016);
  const hair = (p) => (P.hair ? (p[1] - 0.978) * 0.8 - p[2] * 1.15 + 0.036 : (p[1] - 0.978) * 0.9 - p[2] * 0.9 + 0.036);
  tube(out, [[0, 0.835, -0.008], [0, 0.88, 0], [0, 0.945, 0], [0, 0.985, -0.004]], [0.026, 0.034, 0.056, 0.034], far ? 8 : 14, less([1, 4, 3]), () => headField,
    (p) => [NONE, p[1] > 0.86 ? 0.05 : 0.039 - Math.hypot(p[0], p[2] + 0.004), p[1] > 0.855 ? hair(p) : NONE, NONE]);
  for (const a of B.arms) {
    const near = field([...B.torso, ...a.bones.slice(0, 2)]), own = field(a.bones, 0.012);
    tube(out, a.line, a.r, n - (far ? 1 : 2), less([4, 4, 1, 2]), (t) => (t < 0.8 ? near : own), (p, t) => [t, NONE, NONE, NONE]);
  }
  for (const l of B.legs) {
    const near = field([...B.torso.slice(0, 2), ...l.bones.slice(0, 2)]), own = field(l.bones, 0.012), foot = field([l.foot], 0.01);
    tube(out, l.line, l.r, n - (far ? 1 : 1), less([4, 5, 1]), (t) => (t < 0.7 ? near : own), (p, t) => [NONE, NONE, NONE, t > 0.4 ? 0.1 : Math.max(0.004, belt(p))], { open: true });
    tube(out, [l.foot.a.map((v, i) => v - (i === 2 ? 0.014 : 0)), l.foot.a, l.foot.b], [0.012, 0.021, 0.0155], far ? 5 : 8, less([1, 3]), () => foot, () => [NONE, NONE, 0.05, 0.1]);
  }
  if (P.seated) {
    // off the standing height, on to a chair
    for (let i = 1; i < out.pos.length; i += 3) out.pos[i] -= 0.245;
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute("position", new THREE.Float32BufferAttribute(out.pos, 3));
  g.setAttribute("normal", new THREE.Float32BufferAttribute(out.nor, 3));
  g.setAttribute("zone", new THREE.Float32BufferAttribute(out.zone, 4));
  g.setIndex(out.idx);
  kept.set(key, g);
  return g;
}

let chair = null;
/** The chair under a seated person, in the same measure. */
export function chairGeo() {
  if (chair) return chair;
  const b = (w, h, d, x, y, z) => new THREE.BoxGeometry(w, h, d).translate(x, y, z).toNonIndexed();
  const list = [b(0.25, 0.02, 0.24, 0, 0.225, 0.045), b(0.24, 0.17, 0.014, 0, 0.42, -0.09)];
  for (const s of [-1, 1]) list.push(b(0.014, 0.225, 0.014, s * 0.112, 0.112, 0.15), b(0.014, 0.5, 0.014, s * 0.112, 0.25, -0.082));
  const n = list.reduce((a, g) => a + g.attributes.position.count, 0);
  chair = new THREE.BufferGeometry();
  for (const k of ["position", "normal"]) {
    const arr = new Float32Array(n * 3);
    let at = 0;
    for (const g of list) { arr.set(g.attributes[k].array, at); at += g.attributes[k].array.length; }
    chair.setAttribute(k, new THREE.BufferAttribute(arr, 3));
  }
  // all of it dark: the same material dresses it as "shoes"
  chair.setAttribute("zone", new THREE.BufferAttribute(new Float32Array(n * 4).map((_, i) => (i % 4 === 2 ? 0.05 : -1)), 4));
  return chair;
}
