// The furniture and the kit of a room, each piece built as it is made: a
// booth with its players and mixer, a bar with panels, a counter and a foot
// rail, sofas with cushions, speakers as stacked cabinets.
//
// A piece keeps the size it was given (w, d, h) - the plan, the beams that
// stop on it and Arrange all go by that.  Its line drawing is its plain
// outline (`wireFrom`), not its every edge.
import * as THREE from "three";
import { mergeGeometries } from "three/addons/utils/BufferGeometryUtils.js";
import { loft, slab } from "./shapes.js";

const DEG = Math.PI / 180;
const box = (w, h, d, x = 0, y = 0, z = 0) => new THREE.BoxGeometry(w, h, d).translate(x, y, z);
const tube = (r0, r1, h, x = 0, y = 0, z = 0, seg = 24) => new THREE.CylinderGeometry(r0, r1, h, seg).translate(x, y, z);
const soft = (w, h, d, r, x = 0, y = 0, z = 0, c = 0.02) => slab(w, h, d, r, null, c).geometry.translate(x, y, z);
/** A cushion: every edge rounded, by `c`. */
const puff = (w, h, d, c, x = 0, y = 0, z = 0) => {
  c = Math.min(c, h / 2, w / 2.2, d / 2.2);
  const edge = [0, 0.3, 0.6, 1].map((t) => [c * (1 - Math.cos(t * Math.PI / 2)), c * (1 - Math.sin(t * Math.PI / 2))]);   // up, in
  const at = ([up, inn], top) => [top ? h - up : up, w / 2 - inn, d / 2 - inn, Math.max(0.004, c * 1.15 - inn)];
  return loft([...edge.map((e) => at(e, false)), ...edge.map((e) => at(e, true)).reverse()], null, { k: 5 }).geometry.translate(x, y, z);
};
const skin = (secs, x = 0, y = 0, z = 0, k = 6) => loft(secs, null, { k }).geometry.translate(x, y, z);

/** Parts by what they are made of; `done` makes one mesh of each. */
class Parts {
  constructor() { this.by = new Map(); }

  put(mat, ...geos) {
    if (!this.by.has(mat)) this.by.set(mat, []);
    this.by.get(mat).push(...geos);
    return this;
  }

  done(outline) {
    let first = true;
    const out = [];
    for (const [mat, list] of this.by) {
      const geo = mergeGeometries(list.map((g) => {
        const flat = g.index ? g.toNonIndexed() : g;
        const clean = new THREE.BufferGeometry();
        for (const k of ["position", "normal", "uv"]) clean.setAttribute(k, flat.attributes[k]);
        return clean;
      }), false);
      const mesh = new THREE.Mesh(geo, mat);
      if (outline) mesh.userData = first ? { wireFrom: outline } : { wireBare: true };
      first = false;
      out.push(mesh);
    }
    return out;
  }
}

/** An outline [radius, y] swept round part of a circle centred on +z, its
 *  ends closed: a curved seat, a round bar. */
function sweep(points, arc) {
  const a = arc * DEG, n = Math.max(10, Math.round(arc / 5));
  const ring = [...points, points[0]].map(([r, y]) => new THREE.Vector2(Math.max(0.001, r), y));
  const parts = [];
  // each face of the outline on its own: its edges stay crisp
  for (let i = 0; i + 1 < ring.length; i++) parts.push(new THREE.LatheGeometry([ring[i], ring[i + 1]], n, -a / 2, a).toNonIndexed());
  const end = new THREE.Shape(points.map(([r, y]) => new THREE.Vector2(r, y)));
  for (const s of [-1, 1]) {
    const g = new THREE.ShapeGeometry(end).rotateY(-Math.PI / 2 + s * a / 2);
    if (s > 0) {                                                       // the far end looks the other way
      const ix = g.index.array;
      for (let i = 0; i < ix.length; i += 3) { const t = ix[i]; ix[i] = ix[i + 1]; ix[i + 1] = t; }
      g.attributes.normal.array.forEach((v, i, arr) => { arr[i] = -v; });
    }
    parts.push(g.toNonIndexed());
  }
  return mergeGeometries(parts, false);
}

/** A player with its wheel and screen, or the mixer between two. */
function deckGear(P, M, x, y, w, d, mixer) {
  P.put(M.gear, soft(w, 0.07, d, 0.012, x, y, 0, 0.006));
  const top = y + 0.07;
  if (mixer) {
    for (let c = 0; c < 4; c++) {
      const cx = x + (c - 1.5) * w * 0.2;
      for (let r = 0; r < 4; r++) P.put(M.steel, tube(0.008, 0.009, 0.014, cx, top + 0.007, -d * 0.36 + r * d * 0.12, 10));
      P.put(M.steel, box(0.022, 0.012, 0.012, cx, top + 0.006, d * 0.2 + (c % 2) * d * 0.08));
      P.put(M.dark, box(0.004, 0.001, d * 0.26, cx, top + 0.001, d * 0.24));
    }
    P.put(M.glow, box(w * 0.05, 0.002, d * 0.34, x + w * 0.44, top + 0.001, -d * 0.1));
  } else {
    P.put(M.dark, tube(w * 0.36, w * 0.38, 0.018, x, top + 0.009, -d * 0.12, 32));
    P.put(M.steel, tube(w * 0.38, w * 0.38, 0.006, x, top + 0.003, -d * 0.12, 32));
    P.put(M.steel, tube(w * 0.13, w * 0.13, 0.021, x, top + 0.0105, -d * 0.12, 24));
    const s = box(w * 0.72, 0.006, d * 0.24).rotateX(-0.35).translate(x, top + 0.03, d * 0.34);
    P.put(M.gear, box(w * 0.78, 0.05, d * 0.12, x, top + 0.012, d * 0.42), s);
    P.put(M.glow, box(w * 0.66, 0.002, d * 0.19).rotateX(-0.35).translate(x, top + 0.034, d * 0.338));
    for (const q of [-1, 1]) P.put(M.glow, tube(0.011, 0.011, 0.004, x - w * 0.38, top + 0.002, -d * (0.36 + q * 0.05), 12));
  }
}

/** One long side of a counter: framed panels, a dark plinth, a foot rail. */
function counterFront(P, M, mat, len, h, z, side) {
  const n = Math.max(1, Math.round(len / 0.85)), pw = len / n;
  P.put(M.panel, box(len - 0.02, h - 0.17, 0.012, 0, 0.1 + (h - 0.17) / 2, z + side * 0.016));
  for (let i = 0; i <= n; i++) P.put(mat, box(0.07, h - 0.17, 0.02, -len / 2 + Math.min(len - 0.035, Math.max(0.035, i * pw)), 0.1 + (h - 0.17) / 2, z + side * 0.026));
  for (const y of [0.14, h - 0.11]) P.put(mat, box(len, 0.08, 0.02, 0, y, z + side * 0.026));
  const rail = new THREE.CylinderGeometry(0.02, 0.02, len - 0.1, 12).rotateZ(Math.PI / 2).translate(0, 0.2, z + side * 0.14);
  P.put(M.brass, rail);
  for (let i = 0; i <= n; i++) {
    P.put(M.brass, new THREE.CylinderGeometry(0.009, 0.009, 0.14, 8).rotateX(Math.PI / 2)
      .translate(-len / 2 + 0.06 + i * (len - 0.12) / n, 0.2, z + side * 0.07));
  }
}

/** The leaves of a plant: long blades from the middle, the upper ones
 *  upright, the lower ones out and hanging over.  Every other one of `n`
 *  (`odd`: which), so a plant has two greens. */
function leaves(n, odd, reach, height, y0, rand) {
  const pos = [], nor = [], uv = [], idx = [], seg = 7;
  const T = new THREE.Vector3(), B = new THREE.Vector3(), U = new THREE.Vector3();
  for (let i = 0; i < n; i++) {
    const az = i * 2.399 + rand() * 0.6, k = i / (n - 1), len = 0.8 + rand() * 0.2, wide = reach * (0.1 + rand() * 0.05);
    if (i % 2 !== odd) continue;
    const c = Math.cos(az), s = Math.sin(az), at = pos.length / 3;
    const out = reach * (0.25 + 0.75 * k) * len, top = height * (1 - 0.62 * k) * len, sag = height * 0.42 * k * k;
    const P = (t) => [c * out * (0.3 * t + 0.7 * t * t), y0 + top * Math.sin(t * Math.PI / 2) - sag * t * t * t, s * out * (0.3 * t + 0.7 * t * t)];
    B.set(-s, 0, c);
    for (let j = 0; j <= seg; j++) {
      const t = j / seg, a = P(t), b = P(Math.min(1, t + 0.02)), e = P(Math.max(0, t - 0.02));
      T.set(b[0] - e[0], b[1] - e[1], b[2] - e[2]).normalize();
      U.crossVectors(B, T).multiplyScalar(-1);                         // the blade's upper side
      if (U.y < 0) U.negate();
      const w = wide * Math.pow(Math.sin(Math.PI * Math.min(1, 0.05 + t * 0.95)), 0.7) * (1.15 - t * 0.5);
      for (const q of [-1, 0, 1]) {                                    // folded a little along its middle
        const up = Math.abs(q) * w * 0.3;
        pos.push(a[0] + B.x * w * q + U.x * up, a[1] + U.y * up, a[2] + B.z * w * q + U.z * up);
        nor.push(U.x - B.x * q * 0.5, U.y, U.z - B.z * q * 0.5);
        uv.push(t, (q + 1) / 2);
      }
      if (j < seg) for (const q of [0, 1]) { const v = at + j * 3 + q; idx.push(v, v + 3, v + 1, v + 1, v + 3, v + 4); }
    }
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute("position", new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute("normal", new THREE.Float32BufferAttribute(nor, 3));
  g.setAttribute("uv", new THREE.Float32BufferAttribute(uv, 2));
  g.setIndex(idx);
  g.normalizeNormals();
  return g;
}

function rng(seed) {
  let s = seed >>> 0 || 1;
  return () => { s ^= s << 13; s >>>= 0; s ^= s >>> 17; s ^= s << 5; s >>>= 0; return s / 4294967296; };
}

const PIECES = {
  dj_booth(P, o, M, own) {
    const { w, d, h } = o, mat = own || M.slat;
    // front and sides slope in to a dark plinth; the desk sits inside a lip
    P.put(M.dark, box(w - 0.12, 0.08, d - 0.12, 0, 0.04, 0));
    P.put(own || M.booth, soft(w, h - 0.12, d, 0.03, 0, 0.08, 0, 0.008));
    const n = Math.max(6, Math.round(w / 0.11));
    for (let i = 0; i < n; i++) P.put(mat, box(w / n * 0.6, h - 0.16, 0.03, -w / 2 + (i + 0.5) * w / n, 0.09 + (h - 0.14) / 2, d / 2 + 0.01));   // slats
    P.put(M.counter, soft(w + 0.03, 0.04, d + 0.04, 0.02, 0, h - 0.04, 0, 0.008));
    const gd = Math.min(0.42, d * 0.62), gw = Math.min(0.33, w * 0.2), players = w >= 2.4 ? [-1.55, -0.52, 0.52, 1.55] : [-1.08, 1.08];
    const mw = Math.min(0.34, w * 0.2);
    if (players.length === 4) for (const p of players) deckGear(P, M, Math.sign(p) * (mw / 2 + 0.03 + gw * (Math.abs(p) > 1 ? 1.62 : 0.5)), h, gw, gd, false);
    else for (const p of players) deckGear(P, M, Math.sign(p) * (mw / 2 + 0.04 + gw / 2), h, gw, gd, false);
    deckGear(P, M, 0, h, mw, gd, true);
    return box(w, h, d, 0, h / 2, 0);
  },

  bar(P, o, M, own) {
    const turned = o.d > o.w, len = Math.max(o.w, o.d), dep = Math.min(o.w, o.d), { h } = o, mat = own || M.wood;
    const Q = new Parts();
    Q.put(M.dark, box(len - 0.06, 0.1, dep - 0.14, 0, 0.05, 0));
    Q.put(mat, box(len, h - 0.15, dep - 0.05, 0, 0.1 + (h - 0.15) / 2, 0));
    for (const s of [-1, 1]) counterFront(Q, M, mat, len, h, s * (dep / 2 - 0.02), s);
    Q.put(M.counter, soft(len + 0.08, 0.05, dep * 1.15, 0.03, 0, h - 0.05, 0, 0.012));
    for (const [m, list] of Q.by) P.put(m, ...list.map((g) => (turned ? g.rotateY(Math.PI / 2) : g)));
    return box(o.w, h, o.d, 0, h / 2, 0);
  },

  speaker(P, o, M, own) {
    const { w, d, h } = o, mat = own || M.cab;
    // a tall one is a stack: cabinets of a sensible height, a line down the front
    const n = Math.max(1, Math.round(h / Math.max(0.36, w * 0.62))), ch = h / n;
    for (let i = 0; i < n; i++) {
      const y = i * ch;
      P.put(mat, skin([[y + 0.004, w / 2 - 0.012, d / 2 - 0.012, 0.02], [y + 0.014, w / 2, d / 2, 0.024], [y + ch - 0.014, w / 2, d / 2, 0.024], [y + ch - 0.004, w / 2 - 0.012, d / 2 - 0.012, 0.02]], 0, 0, 0, 3));
      P.put(M.grille, box(w * 0.9, ch - 0.06, 0.012, 0, y + ch / 2, d / 2 + 0.003));
      P.put(M.dark, box(w * 0.94, 0.008, 0.014, 0, y + 0.024, d / 2 + 0.004), box(w * 0.94, 0.008, 0.014, 0, y + ch - 0.024, d / 2 + 0.004));
      for (const s of [-1, 1]) P.put(M.dark, box(0.006, Math.min(0.1, ch * 0.3), Math.min(0.18, d * 0.3), s * (w / 2 + 0.001), y + ch / 2, 0));   // its handles
      P.put(M.steel, box(0.05, 0.02, 0.003, 0, y + 0.055, d / 2 + 0.011));                                                       // the badge
    }
    return box(w, h, d, 0, h / 2, 0);
  },

  sub(P, o, M, own) {
    const { w, d, h } = o, mat = own || M.cab;
    P.put(mat, skin([[0.02, w / 2 - 0.012, d / 2 - 0.012, 0.02], [0.03, w / 2, d / 2, 0.026], [h - 0.012, w / 2, d / 2, 0.026], [h, w / 2 - 0.012, d / 2 - 0.012, 0.02]], 0, 0, 0, 3));
    for (const sx of [-1, 1]) for (const sz of [-1, 1]) P.put(M.dark, box(0.06, 0.024, 0.06, sx * (w / 2 - 0.07), 0.012, sz * (d / 2 - 0.07)));
    P.put(M.grille, box(w * 0.92, h * 0.86, 0.014, 0, h / 2 + 0.01, d / 2 + 0.003));
    const wide = w > h * 1.3, r = Math.min(h * 0.38, w * (wide ? 0.21 : 0.4));
    for (const s of wide ? [-1, 1] : [0]) {                             // the cones, seen as rings through the grille
      const ring = (q, t) => new THREE.TorusGeometry(q, t, 6, 32).translate(s * w * 0.235, h / 2 + 0.01, d / 2 + 0.01);
      P.put(M.dark, ring(r, 0.008), ring(r * 0.35, 0.006));
    }
    for (const s of [-1, 1]) P.put(M.dark, box(0.006, 0.1, 0.2, s * (w / 2 + 0.001), h * 0.6, 0));
    return box(w, h, d, 0, h / 2, 0);
  },

  pillar(P, o, M, own) {
    const r = o.w / 2, { h } = o, mat = own || M.plain;
    P.put(mat, tube(r, r, h, 0, h / 2, 0, 36));
    const b = Math.min(0.12, h * 0.1);
    P.put(own || M.dark, skin([[0, r + 0.03], [b - 0.02, r + 0.03], [b, r + 0.004]], 0, 0, 0, 9));
    return tube(r, r, h, 0, h / 2, 0, 24);
  },

  table(P, o, M, own) {
    const { w, d, h } = o;
    const round = Math.abs(w - d) < 0.05;
    if (round) P.put(own || M.wood, skin([[h - 0.02, w / 2 - 0.02], [h - 0.008, w / 2], [h + 0.012, w / 2], [h + 0.02, w / 2 - 0.008]], 0, 0, 0, 9));
    else P.put(own || M.wood, soft(w, 0.04, d, 0.04, 0, h - 0.02, 0, 0.008));
    if (round || w < 1.2) {
      P.put(M.dark, tube(0.045, 0.055, h - 0.05, 0, (h - 0.02) / 2, 0, 20), skin([[0, w * 0.27], [0.012, w * 0.27], [0.04, 0.07]], 0, 0, 0, 8), tube(w * 0.2, w * 0.2, 0.012, 0, h - 0.026, 0));
    } else {
      for (const sx of [-1, 1]) for (const sz of [-1, 1]) P.put(M.dark, box(0.05, h - 0.02, 0.05, sx * (w / 2 - 0.08), (h - 0.02) / 2, sz * (d / 2 - 0.08)));
      for (const sz of [-1, 1]) P.put(M.dark, box(w - 0.2, 0.06, 0.03, 0, h - 0.05, sz * (d / 2 - 0.08)));
    }
    return round ? tube(w / 2, w / 2, 0.04, 0, h, 0, 28) : box(w, h, d, 0, h / 2, 0);
  },

  high_table(P, o, M, own) {
    const { w, h } = o;
    P.put(own || M.counter, skin([[h - 0.02, w / 2 - 0.02], [h - 0.008, w / 2], [h + 0.01, w / 2], [h + 0.018, w / 2 - 0.008]], 0, 0, 0, 8));
    P.put(M.steel, tube(0.03, 0.03, h - 0.04, 0, h / 2, 0, 18), skin([[0, w * 0.33], [0.01, w * 0.33], [0.026, w * 0.2], [0.05, 0.036]], 0, 0, 0, 8),
      new THREE.TorusGeometry(w * 0.24, 0.011, 8, 28).rotateX(Math.PI / 2).translate(0, 0.28, 0), tube(w * 0.24, w * 0.24, 0.008, 0, 0.27, 0, 6).scale(0.12, 1, 1));
    return tube(w / 2, w / 2, 0.035, 0, h, 0, 28);
  },

  half_table(P, o, M, own) {
    const R = o.w / 2, arc = o.arc || 180, { h } = o;
    P.put(own || M.wood, sweep([[0.002, h - 0.045], [R - 0.012, h - 0.045], [R, h - 0.032], [R, h - 0.01], [R - 0.01, h], [0.002, h]], arc));
    P.put(M.dark, tube(0.035, 0.035, h - 0.04, 0, (h - 0.04) / 2, R * 0.4, 18), skin([[0, 0.2], [0.012, 0.2], [0.03, 0.05]], 0, 0, R * 0.4, 7));
    return sweep([[0.002, h - 0.045], [R, h - 0.045], [R, h], [0.002, h]], arc);
  },

  stool(P, o, M, own) {
    const r = o.w / 2, { h } = o;
    P.put(own || M.leather, skin([[h - 0.09, r * 0.8], [h - 0.075, r * 0.92], [h - 0.03, r * 0.95], [h - 0.008, r * 0.84], [h, r * 0.6]], 0, 0, 0, 7));
    P.put(M.steel, tube(r * 0.94, r * 0.94, 0.008, 0, h - 0.068, 0, 28), tube(0.022, 0.028, h - 0.1, 0, (h - 0.08) / 2, 0, 16),
      skin([[0, r * 0.95], [0.008, r * 0.95], [0.02, r * 0.7], [0.045, 0.034]], 0, 0, 0, 8));
    const y = Math.min(0.3, h * 0.38);
    P.put(M.steel, new THREE.TorusGeometry(r * 0.7, 0.011, 8, 28).rotateX(Math.PI / 2).translate(0, y, 0));
    for (let i = 0; i < 3; i++) P.put(M.steel, box(r * 0.7, 0.012, 0.014, r * 0.35, 0, 0).rotateY(i * 2.094).translate(0, y, 0));
    return tube(r, r, 0.07, 0, h - 0.035, 0, 20);
  },

  couch(P, o, M, own) {
    const { w, d, h } = o, mat = own || M.fabric;
    const arm = Math.min(0.2, w * 0.17), back = Math.min(0.2, d * 0.26), seatY = Math.min(0.42, h * 0.53), in_ = w - arm * 2;
    const n = Math.max(1, Math.round(in_ / 0.75)), cw = in_ / n;
    for (const sx of [-1, 1]) for (const sz of [-1, 1]) P.put(M.steel, tube(0.014, 0.011, 0.1, sx * (w / 2 - 0.09), 0.05, sz * (d / 2 - 0.09), 12));
    P.put(mat, soft(w - 0.02, seatY - 0.2, d - 0.02, 0.05, 0, 0.1, 0, 0.02));
    P.put(mat, puff(w, h - 0.12, back, 0.06, 0, 0.12, d / 2 - back / 2));
    for (const s of [-1, 1]) P.put(mat, puff(arm, seatY + 0.07, d - 0.01, 0.065, s * (w / 2 - arm / 2), 0.1, 0));
    for (let i = 0; i < n; i++) {
      const x = -in_ / 2 + (i + 0.5) * cw;
      P.put(mat, puff(cw - 0.008, 0.17, d - back - 0.01, 0.06, x, seatY - 0.11, -back / 2));                       // the seat
      P.put(mat, puff(cw - 0.02, Math.max(0.12, h - seatY + 0.02), 0.17, 0.075, x, 0, 0).rotateX(0.16).translate(0, seatY + 0.03, d / 2 - back - 0.09));   // the back
    }
    return mergeGeometries([box(w, seatY, d, 0, seatY / 2, 0), box(w, h, back, 0, h / 2, d / 2 - back / 2)], false);
  },

  vip_booth(P, o, M, own) {
    const R = o.w / 2, arc = o.arc || 180, { h } = o, mat = own || M.fabric, seat = 0.45, back = 0.17;
    const r0 = Math.max(0.05, R - o.d);
    P.put(M.dark, sweep([[r0 + 0.07, 0], [R - 0.03, 0], [R - 0.03, 0.1], [r0 + 0.07, 0.1]], arc));
    P.put(mat, sweep([[r0 + 0.03, 0.1], [R - 0.02, 0.1], [R - 0.02, seat - 0.14], [r0 + 0.03, seat - 0.14]], arc));
    P.put(mat, sweep([[r0 + 0.02, seat - 0.14], [R - back, seat - 0.14], [R - back, seat], [r0 + 0.06, seat], [r0 + 0.02, seat - 0.02], [r0, seat - 0.07]], arc));
    P.put(mat, sweep([[R - 0.05, 0.1], [R, 0.1], [R, h - 0.02], [R - 0.02, h], [R - 0.05, h - 0.01]], arc));
    // the back in upright rolls, side by side
    const mid = R - back * 0.55, n = Math.max(6, Math.round(arc * DEG * mid / 0.13)), rr = arc * DEG * mid / n / 2 * 1.04;
    for (let i = 0; i < n; i++) {
      const a = (-arc / 2 + (i + 0.5) * arc / n) * DEG;
      P.put(mat, skin([[seat - 0.03, rr, back * 0.45, rr * 0.95], [h - 0.05, rr, back * 0.45, rr * 0.95], [h - 0.015, rr * 0.82, back * 0.34, rr * 0.7], [h, rr * 0.4, back * 0.12, rr * 0.2]], 0, 0, 0, 3)
        .rotateY(a).translate(Math.sin(a) * mid, 0, Math.cos(a) * mid));
    }
    const tr = Math.max(0.25, Math.min(0.55, (R - o.d) * 0.55)), tz = (R - o.d) * 0.35;
    P.put(M.counter, skin([[0.7, tr - 0.015], [0.712, tr], [0.73, tr], [0.738, tr - 0.008]], 0, 0, tz, 8));
    P.put(M.brass, tube(0.03, 0.03, 0.69, 0, 0.35, tz, 18), skin([[0, tr * 0.6], [0.012, tr * 0.6], [0.03, 0.04]], 0, 0, tz, 8), tube(tr + 0.003, tr + 0.003, 0.01, 0, 0.72, tz, 36));
    return sweep([[r0, 0], [R, 0], [R, h], [r0, h]], arc);
  },

  bar_curve(P, o, M, own) {
    const R = o.w / 2, arc = o.arc || 180, { d, h } = o, r0 = Math.max(0.05, R - d), mat = own || M.wood;
    P.put(M.dark, sweep([[r0 + 0.06, 0], [R - 0.08, 0], [R - 0.08, 0.1], [r0 + 0.06, 0.1]], arc));
    P.put(M.panel, sweep([[r0, 0.1], [R, 0.1], [R, h - 0.05], [r0, h - 0.05]], arc));
    const n = Math.max(6, Math.round(arc * DEG * R / 0.16));               // upright battens round the front
    for (let i = 0; i <= n; i++) {
      const a = (-arc / 2 + i * arc / n) * DEG;
      P.put(mat, box(0.075, h - 0.17, 0.03, 0, 0.1 + (h - 0.17) / 2, R + 0.012).rotateY(a));
    }
    P.put(M.counter, sweep([[r0 - 0.06, h - 0.05], [R + 0.08, h - 0.05], [R + 0.1, h - 0.035], [R + 0.1, h - 0.014], [R + 0.085, h], [r0 - 0.06, h]], arc));
    const rail = new THREE.TorusGeometry(R + 0.16, 0.02, 10, 48, arc * DEG).rotateX(Math.PI / 2).rotateY(-(180 - arc) / 2 * DEG).translate(0, 0.22, 0);
    P.put(M.brass, rail);
    for (let i = 0; i <= n; i += 5) P.put(M.brass, box(0.014, 0.014, 0.16, 0, 0.22, R + 0.09).rotateY((-arc / 2 + i * arc / n) * DEG));
    return sweep([[r0, 0], [R + 0.08, 0], [R + 0.08, h], [r0, h]], arc);
  },

  rope(P, o, M, own) {
    // a VIP rope: brass posts every 2.5 m at most, a velvet rope hanging between
    const { w, h } = o, n = Math.max(1, Math.ceil(w / 2.5)), xs = Array.from({ length: n + 1 }, (_, i) => -w / 2 + (w * i) / n);
    for (const x of xs) {
      P.put(M.brass, tube(0.024, 0.024, h - 0.02, x, h / 2, 0, 18), skin([[0, 0.17], [0.014, 0.17], [0.03, 0.12], [0.05, 0.03]], x, 0, 0, 7),
        tube(0.036, 0.036, 0.05, x, h - 0.05, 0, 18), new THREE.SphereGeometry(0.042, 18, 12).translate(x, h + 0.02, 0));
    }
    for (let i = 0; i < n; i++) {
      const a = xs[i] + 0.05, b = xs[i + 1] - 0.05, y = h - 0.06;
      P.put(own || M.rope, new THREE.TubeGeometry(new THREE.QuadraticBezierCurve3(new THREE.Vector3(a, y, 0),
        new THREE.Vector3((a + b) / 2, y - Math.min(0.55, (b - a) * 0.28), 0), new THREE.Vector3(b, y, 0)), 24, 0.021, 10, false));
      for (const e of [a, b]) P.put(M.brass, new THREE.SphereGeometry(0.028, 12, 8).translate(e, y, 0));
    }
    return box(w, h, 0.05, 0, h / 2, 0);
  },

  plant(P, o, M, own) {
    const { h } = o, r = o.w / 2, pot = Math.min(0.5, h * 0.3), seed = Math.round(Math.abs(o.x * 31 + o.z * 17) * 100) + 7;
    P.put(M.pot, skin([[0, r * 0.46], [0.01, r * 0.5], [pot - 0.03, r * 0.68], [pot - 0.028, r * 0.72], [pot, r * 0.72], [pot, r * 0.64], [pot - 0.05, r * 0.62]], 0, 0, 0, 8));
    for (const q of [0, 1]) P.put(own || (q ? M.leaf2 : M.leaf), leaves(30, q, r * 1.2, (h - pot) * 1.22, pot - 0.04, rng(seed)));
    for (let i = 0; i < 5; i++) P.put(M.stem, tube(0.006, 0.01, (h - pot) * 0.4, Math.cos(i * 1.26) * r * 0.14, pot + (h - pot) * 0.16, Math.sin(i * 1.26) * r * 0.14, 6));
    return skin([[0, r * 0.5], [pot, r * 0.72], [h * 0.7, r], [h, r * 0.5]], 0, 0, 0, 4);
  },

  balcony(P, o, M, own) {
    const { w, d } = o, top = 1.0;
    P.put(own || M.plain, box(w, 0.25, d, 0, -0.125, 0));
    P.put(M.dark, box(w, 0.3, 0.03, 0, -0.12, d / 2 + 0.015));
    P.put(M.steel, new THREE.CylinderGeometry(0.024, 0.024, w, 14).rotateZ(Math.PI / 2).translate(0, top, d / 2 - 0.03), box(w, 0.03, 0.03, 0, 0.09, d / 2 - 0.03));
    const posts = Math.max(1, Math.round(w / 1.5)), bars = Math.min(400, Math.round(w / 0.12));
    for (let i = 0; i <= posts; i++) P.put(M.steel, box(0.045, top, 0.045, -w / 2 + 0.025 + i * (w - 0.05) / posts, top / 2, d / 2 - 0.03));
    for (let i = 1; i < bars; i++) P.put(M.steel, box(0.012, top - 0.1, 0.012, -w / 2 + i * w / bars, 0.09 + (top - 0.1) / 2, d / 2 - 0.03));
    return mergeGeometries([box(w, 0.25, d, 0, -0.125, 0), box(w, top, 0.05, 0, top / 2, d / 2 - 0.03)], false);
  },

  riser(P, o, M, own) {
    const { w, d, h } = o;
    P.put(own || M.deck, box(w, 0.03, d, 0, h - 0.015, 0));
    P.put(M.steel, box(w + 0.012, 0.05, 0.012, 0, h - 0.035, d / 2), box(w + 0.012, 0.05, 0.012, 0, h - 0.035, -d / 2), box(0.012, 0.05, d, w / 2, h - 0.035, 0), box(0.012, 0.05, d, -w / 2, h - 0.035, 0));
    if (h > 0.06) P.put(own || M.skirt, box(w - 0.02, h - 0.05, d - 0.02, 0, (h - 0.05) / 2, 0));
    return box(w, h, d, 0, h / 2, 0);
  },

  door(P, o, M, own) {
    const { w, d, h } = o, two = w > 1.3, lw = (w - 0.12) / (two ? 2 : 1), t = Math.max(0.04, d * 0.5);
    for (const s of [-1, 1]) P.put(M.steel, box(0.06, h, d + 0.04, s * (w / 2 - 0.03), h / 2, 0));
    P.put(M.steel, box(w, 0.06, d + 0.04, 0, h - 0.03, 0));
    for (const s of two ? [-1, 1] : [0]) {
      const x = s * lw / 2;
      P.put(own || M.plain, box(lw - 0.01, h - 0.07, t, x, (h - 0.07) / 2, 0));
      for (const z of [-1, 1]) {
        P.put(M.steel, box(lw * 0.8, 0.05, 0.03, x, 1.02, z * (t / 2 + 0.035)), box(lw - 0.03, 0.2, 0.006, x, 0.12, z * (t / 2 + 0.002)));    // push bar, kick plate
        for (const q of [-1, 1]) P.put(M.steel, box(0.03, 0.05, 0.05, x + q * lw * 0.36, 1.02, z * (t / 2 + 0.02)));
      }
    }
    return box(w, h, d, 0, h / 2, 0);
  },

  wall(P, o, M, own) {
    const { w, d, h } = o;
    P.put(own || M.wall, box(w, h, d, 0, h / 2, 0));
    if (d < 0.6 && h > 0.6) P.put(M.dark, box(w + 0.004, 0.09, d + 0.02, 0, 0.045, 0));
    return box(w, h, d, 0, h / 2, 0);
  },
};
PIECES.armchair = PIECES.couch;

/** The meshes of a piece of furniture, standing on y = 0; null when this
 *  isn't one of the pieces drawn here (`own`: its own colour, if it has one). */
export function furnish(o, M, own) {
  const make = PIECES[o.kind];
  if (!make) return null;
  const P = new Parts();
  return P.done(make(P, o, M, own));
}
