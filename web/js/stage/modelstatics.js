// Drawn lights that stand still: PARs, profiles, fresnels, panels, bars, tubes,
// blinders and strobes.

import * as THREE from "three";
import {
  alloy, bigLens, clamps, cyl, emitter, finRing, gloss, housing, lensArray, lensesInName, lensFace, lensMaterial,
  mirrorMat, namePlate, put, rubber, skeleton, steel, trim,
} from "./modelparts.js";
import { PLAIN } from "./models.js";
import { domeGeo, lensSpots, loft, part, plate, slab } from "./shapes.js";

/** A static light's bracket: two slim arms on a foot, hand wheels at the
 *  pivots. */
export function bracket(sk, body, halfW, axisH, clamp = true) {
  const S = steel();
  put(sk.pan, slab(halfW * 2 + 0.05, 0.008, 0.045, 0.012, S, 0.002), 0, 0, 0);
  for (const s of [-1, 1]) {
    put(sk.pan, plate((p) => {
      p.moveTo(-0.022, 0.002);
      p.lineTo(-0.017, axisH);
      p.absarc(0, axisH, 0.017, Math.PI, 0, true);
      p.lineTo(0.022, 0.002);
      p.lineTo(-0.022, 0.002);
    }, 0.007, S, 0.0015), s * (halfW + 0.012), 0, 0);
    const wheel = cyl(0.02, 0.02, 0.014, rubber(), 10);
    wheel.rotation.z = Math.PI / 2;
    put(sk.pan, wheel, s * (halfW + 0.024), axisH, 0);
    const cap = cyl(0.009, 0.009, 0.003, trim(body.style), 12);
    cap.rotation.z = Math.PI / 2;
    put(sk.pan, cap, s * (halfW + 0.032), axisH, 0);
  }
  if (clamp) clamps(sk, [0]);
  sk.tilt.position.y = axisH;
}

/** An LED PAR: the round die-cast one, or the slim one, the one-lens COB,
 *  the weatherproof one with its heavy cooler, the battery uplighter. */
export function ledPar(body, family = "") {
  if (/battery|batt\b|freedom|uplight|up-?light|wireless|\bwifi\b|\bape\b|wedge|\bakku\b|\bip ?up\b/.test(family)) return uplighter(body, family);
  const sk = skeleton();
  const v = body.v || PLAIN;
  const R = 0.11 * v.size;
  const cob = /\bcob\b|\bq1\b|\b1 ?x ?\d|zoom ?par|one ?lens/.test(family);
  const slim = !cob && /slim|flat|thin|\bmega|low ?pro|ultra/.test(family);
  const wet = !slim && /outdoor|ip ?6[567]|colorado|exterior|arena|\bcity|architect|ledko/.test(family);
  const D = slim ? 0.55 : v.depth;
  bracket(sk, body, R + 0.01, 0.13 * v.size);
  const H = housing(body.style);
  const c = wet ? 0.45 : 1;
  const S = (y, w) => [y, w, w, w * c];
  sk.tilt.add(loft([
    S(-0.055 * D, R * 0.8), S(-0.05 * D, R * 0.88), S(-0.02 * D, R * 0.96), S(0.02, R), S(0.055, R), S(0.058, R * 1.045),
    S(0.078, R * 1.045), S(0.08, R * 1.02), S(0.08, R * 0.95), S(0.073, R * 0.94),
  ], H, { k: 7 }));
  // its cooler: a wheel of fins, or straight ones across a weatherproof body
  const deep = slim ? 0.018 : 0.045 * D;
  if (wet) {
    for (let i = 0; i < 9; i++) sk.tilt.add(part(R * 1.7, deep, 0.005, steel(), 0, -0.055 * D - deep / 2 + 0.004, (i - 4) * R * 0.19));
  } else finRing(sk.tilt, -0.055 * D - deep / 2 + 0.004, deep, R * 0.2, R * 0.82, 16 + v.fins);
  if (!slim) put(sk.tilt, cyl(R * 0.42, R * 0.36, deep * 0.8, H, 24), 0, -0.055 * D - deep * 0.5, 0);
  namePlate(sk, sk.tilt, body, R * 0.6, 0, 0.035, R + 0.001);
  const lens = lensMaterial(cob ? "fresnel" : "cell");
  sk.lenses.push(lens);
  const n = cob ? 1 : body.cells > 1 ? body.cells : lensesInName(family) || [12, 7, 18, 14, 19, 24][v.fins % 6];
  lensFace(sk.tilt, 0.077, R * 0.92, n, lens);
  sk.emitters.push(emitter(sk.tilt, 0.082, R * 0.8));
  sk.height = 0.35 * v.size;
  sk.radius = 0.16 * v.size;
  return sk;
}

/** A battery uplighter: a neat box on the floor, its lenses in the top. */
function uplighter(body, family = "") {
  const sk = skeleton();
  const v = body.v || PLAIN;
  const w = 0.17 * v.size, h = 0.15 * v.size;
  const S = steel();
  put(sk.pan, slab(w * 0.9, 0.01, w * 0.8, 0.02, S, 0.002), 0, 0, 0);
  for (const s of [-1, 1]) put(sk.pan, part(0.006, h * 0.62, 0.04, S), s * (w / 2 + 0.006), h * 0.31, 0);
  sk.tilt.position.y = h * 0.56;
  const H = housing(body.style);
  const r = v.shape === "round" ? w * 0.5 : w * 0.18;
  sk.tilt.add(loft([[-h * 0.5, w / 2 - 0.01, w / 2 - 0.01, r], [-h * 0.44, w / 2, w / 2, r], [h * 0.42, w / 2, w / 2, r], [h * 0.5, w / 2 - 0.008, w / 2 - 0.008, r],
    [h * 0.5, w * 0.42, w * 0.42, r * 0.8], [h * 0.46, w * 0.41, w * 0.41, r * 0.8]], H, { k: 6 }));
  put(sk.tilt, part(w * 0.3, h * 0.2, 0.003, gloss()), 0, 0, w / 2);
  namePlate(sk, sk.tilt, body, w * 0.45, 0, -h * 0.28, w / 2 + 0.001);
  const grip = new THREE.Mesh(new THREE.TorusGeometry(w * 0.2, 0.006, 6, 16, Math.PI), S);      // its handle
  grip.rotation.x = -Math.PI / 2;
  put(sk.tilt, grip, 0, h * 0.2, -w / 2);
  const lens = lensMaterial("cell");
  sk.lenses.push(lens);
  const n = body.cells > 1 ? body.cells : lensesInName(family) || 4;
  const { cells, r: cr } = lensSpots(n === 4 ? 4 : n, w * 0.42);
  put(sk.tilt, slab(w * 0.82, 0.002, w * 0.82, r * 0.8, gloss(), 0.0005), 0, h * 0.462, 0);
  lensArray(sk.tilt, domeGeo(Math.min(cr, w * 0.17), 18, 0.006), lens, cells, h * 0.468);
  sk.emitters.push(emitter(sk.tilt, h * 0.5, w * 0.36));
  sk.height = 0.26 * v.size;
  sk.radius = 0.15 * v.size;
  return sk;
}

/** A one-lamp PAR: a short satin barrel with a warm single lens. */
export function parCan(body) {
  const sk = skeleton();
  const R = 0.105;
  bracket(sk, body, R + 0.01, 0.16);
  const H = housing(body.style);
  sk.tilt.add(loft([
    [-0.17, R * 0.6], [-0.162, R * 0.78], [-0.12, R * 0.92], [-0.05, R], [0.1, R], [0.103, R * 1.07], [0.134, R * 1.07], [0.14, R * 1.03],
    [0.14, R * 0.95], [0.115, R * 0.92],
  ], H, { k: 8 }));
  for (let i = 0; i < 4; i++) put(sk.tilt, cyl(R * 1.006, R * 1.006, 0.004, rubber(), 32), 0, -0.045 + i * 0.013, 0);
  put(sk.tilt, cyl(R * 0.3, R * 0.3, 0.03, steel(), 16), 0, -0.18, 0);
  namePlate(sk, sk.tilt, body, R * 0.7, 0, 0.07, R + 0.001);
  const lens = lensMaterial("fresnel");
  sk.lenses.push(lens);
  bigLens(sk.tilt, 0.117, R * 0.92, lens, 0.018);
  sk.emitters.push(emitter(sk.tilt, 0.14, R * 0.9, { warm: true }));
  sk.height = 0.45;
  sk.radius = 0.2;
  return sk;
}

export function profile(body) {
  const sk = skeleton();
  const v = body.v || PLAIN;
  const S = Math.min(1.2, v.size);                     // a 26° Source Four or a big zoom profile
  const L = v.len;
  const rearR = 0.13 * S, barR = 0.075 * S, barL = 0.36 * L;
  bracket(sk, body, rearR, 0.19 * S);
  const H = housing(body.style);
  // the LED engine: a long body, its cooler open along both sides
  const rd = v.shape === "square" ? 0.28 : v.shape === "tapered" ? 0.5 : 0.75;
  const Q = (y, w, c = rd) => [y, w, w, w * c];
  const tail = v.shape === "tapered" ? 0.8 : 1;
  sk.tilt.add(loft([
    Q(-0.27, rearR * 0.8 * tail), Q(-0.262, rearR * 0.9 * tail), Q(-0.12, rearR), Q(-0.03, rearR), Q(-0.005, rearR * 0.82), Q(0.02, barR * 1.3, 1),
  ], H, { k: 6 }));
  for (const s of [-1, 1]) {
    for (let i = 0; i < 6 + v.fins; i++) sk.tilt.add(part(rearR * 1.1, 0.006, 0.012, steel(), 0, -0.245 + i * 0.16 / (6 + v.fins), s * rearR * (0.93 + 0.07 * i / 11)));
  }
  put(sk.tilt, cyl(rearR * 0.55, rearR * 0.55, 0.008, rubber(), 24), 0, -0.272, 0);        // its fan
  // the shutter gate: a wider collar with four blades, then the lens tube
  put(sk.tilt, loft([[0.012, barR * 1.3], [0.02, barR * 1.5], [0.062, barR * 1.5], [0.07, barR * 1.3]], H, { k: 6 }), 0, 0, 0);
  for (let i = 0; i < 4; i++) {
    const a = (i / 4) * Math.PI * 2 + Math.PI / 4;
    const blade = part(0.055, 0.002, 0.042, alloy(), Math.cos(a) * barR * 1.72, 0.041, Math.sin(a) * barR * 1.72);
    blade.rotation.y = -a;
    sk.tilt.add(blade);
    const grip = part(0.014, 0.012, 0.03, rubber(), Math.cos(a) * barR * 2.0, 0.041, Math.sin(a) * barR * 2.0);
    grip.rotation.y = -a;
    sk.tilt.add(grip);
  }
  sk.tilt.add(loft([
    [0.06, barR], [barL * 0.56, barR], [barL * 0.58, barR * 1.13], [barL, barR * 1.13], [barL + 0.004, barR * 1.24], [barL + 0.02, barR * 1.24],
    [barL + 0.02, barR * 1.1], [barL + 0.004, barR * 1.06],
  ], H, { k: 7 }));
  for (const y of [0.64, 0.8]) {                        // focus and zoom knobs
    const knob = cyl(0.011, 0.011, 0.022, rubber(), 12);
    knob.rotation.x = Math.PI / 2;
    put(sk.tilt, knob, 0, barL * y, barR * 1.13 + 0.01);
  }
  put(sk.tilt, cyl(barR * 1.136, barR * 1.136, 0.004, trim(body.style), 32), 0, barL * 0.92, 0);
  if (v.handles) {
    const grip = new THREE.Mesh(new THREE.TorusGeometry(0.05, 0.007, 6, 16, Math.PI), steel());
    grip.rotation.set(-Math.PI / 2, 0, Math.PI / 2);
    put(sk.tilt, grip, 0, -0.12, -rearR);
  }
  namePlate(sk, sk.tilt, body, 0.1, rearR + 0.001, -0.1, 0, Math.PI / 2);
  const lens = lensMaterial();
  sk.lenses.push(lens);
  const front = barL + 0.019;
  bigLens(sk.tilt, front - 0.013, barR * 1.06, lens, 0.012);
  sk.emitters.push(emitter(sk.tilt, front + 0.001, barR * 0.93));
  sk.height = 0.22 + front;
  sk.radius = 0.3 * S;
  return sk;
}

export function fresnel(body) {
  const sk = skeleton();
  bracket(sk, body, 0.14, 0.18);
  const H = housing(body.style);
  const W = 0.13;
  sk.tilt.add(loft([
    [-0.15, W * 0.72, W * 0.72, 0.04], [-0.14, W * 0.84, W * 0.84, 0.045], [-0.05, W, W, 0.05], [0.09, W, W, 0.05], [0.094, W * 0.96, W * 0.96, 0.06],
    [0.112, W * 0.96, W * 0.96, 0.06], [0.114, W * 0.92, W * 0.92, 0.06], [0.114, 0.108], [0.1, 0.104],
  ], H, { k: 6 }));
  for (const s of [-1, 1]) for (let i = 0; i < 6; i++) sk.tilt.add(part(W * 1.3, 0.005, 0.014, steel(), 0, -0.1 + i * 0.022, s * W * 0.97));
  put(sk.tilt, cyl(W * 0.45, W * 0.45, 0.006, rubber(), 24), 0, -0.151, 0);
  put(sk.tilt, cyl(0.016, 0.016, 0.02, trim(body.style), 14), -W * 0.5, -0.155, W * 0.5);  // the zoom knob
  const lens = lensMaterial("fresnel");
  sk.lenses.push(lens);
  bigLens(sk.tilt, 0.102, 0.104, lens, 0.022);
  // barn doors: two wide, two narrow, folded out from the front
  for (let i = 0; i < 4; i++) {
    const g = new THREE.Group();
    g.rotation.y = (i / 4) * Math.PI * 2;
    const wide = i % 2 === 0;
    const door = plate((p) => {
      const a = wide ? 0.118 : 0.085, b = wide ? 0.145 : 0.055;
      p.moveTo(-a, 0); p.lineTo(-b, 0.12); p.lineTo(b, 0.12); p.lineTo(a, 0); p.lineTo(-a, 0);
    }, 0.002, steel(), 0);
    door.rotation.order = "YXZ";
    door.rotation.set(0, Math.PI / 2, 0);
    const hinge = new THREE.Group();
    hinge.position.set(0, 0.114, W * 0.95);
    hinge.rotation.x = 0.62;
    hinge.add(door);
    g.add(hinge);
    sk.tilt.add(g);
  }
  namePlate(sk, sk.tilt, body, 0.11, W + 0.001, -0.02, 0, Math.PI / 2);
  sk.emitters.push(emitter(sk.tilt, 0.125, 0.1));
  sk.height = 0.5;
  sk.radius = 0.3;
  return sk;
}

/** A grid of LED cells on a face, each its own colour, in reading order,
 *  and the beams that go with them.  Fills sk.pixels and sk.emitters. */
export function cellGrid(sk, body, parent, w, d, cells, y, square, cellR = 1) {
  const nx = Math.max(1, Math.round(Math.sqrt(cells * w / d)));
  const nz = Math.max(1, Math.ceil(cells / nx));
  const pw = w / nx, pd = d / nz;
  const r = Math.min(cellR, Math.min(pw, pd) * 0.46);
  const at = (k) => [-w / 2 + ((k % nx) + 0.5) * pw, -d / 2 + (Math.floor(k / nx) + 0.5) * pd];
  const geo = square ? new THREE.PlaneGeometry(pw * 0.9, pd * 0.9).rotateX(-Math.PI / 2) : domeGeo(r, 18, r * 0.2);
  sk.pixels = pixelMesh(geo, nx * nz, (k, m) => { const [x, z] = at(k); m.makeTranslation(x, y, z); });
  parent.add(sk.pixels);
  const own = body.cells || 1;
  if (own > 1 && own <= 9) {
    // a few big cells: a beam each, in its cell's colour
    for (let k = 0; k < own; k++) {
      const e = emitter(parent, y + 0.002, r, { cell: k });
      const [x, z] = at(Math.floor(k * nx * nz / own));
      e.node.position.x = x;
      e.node.position.z = z;
      sk.emitters.push(e);
    }
  } else sk.emitters.push(emitter(parent, y + 0.002, Math.min(w, d) * 0.45));
}

export function panel(body, w, d, cells, soft = false) {
  const sk = skeleton();
  const v = body.v || PLAIN;
  const t = 0.075 * v.depth;                           // a slim LED panel or a deep one
  w *= 0.94 + v.size * 0.06;
  bracket(sk, body, w / 2 + 0.01, 0.12);
  const H = housing(body.style);
  const y1 = 0.04, y0 = y1 - t;
  sk.tilt.add(loft([
    [y0, w / 2 - 0.02, d / 2 - 0.02, 0.016], [y0 + 0.012, w / 2 - 0.004, d / 2 - 0.004, 0.018], [y0 + 0.02, w / 2, d / 2, 0.018], [y1 - 0.004, w / 2, d / 2, 0.018],
    [y1, w / 2 - 0.004, d / 2 - 0.004, 0.016], [y1, w / 2 - 0.014, d / 2 - 0.014, 0.01], [y1 - 0.005, w / 2 - 0.015, d / 2 - 0.015, 0.01],
  ], H, { k: 4 }));
  const nf = 7 + v.fins * 2;
  for (let i = 0; i < nf; i++) sk.tilt.add(part(0.005, 0.022, d * 0.78, steel(), -w * 0.42 + i * w * 0.84 / (nf - 1), y0 - 0.008, 0));   // its cooler
  put(sk.tilt, slab(w * 0.34, 0.03, d * 0.5, 0.012, H), 0, y0 - 0.03, 0);
  if (v.handles) {
    for (const sx of [-1, 1]) {
      sk.tilt.add(part(0.01, 0.014, d * 0.6, steel(), sx * (w / 2 + 0.012), y0 + 0.02, 0));
    }
  }
  put(sk.tilt, part(w - 0.03, 0.002, d - 0.03, gloss()), 0, y1 - 0.004, 0);
  const lens = lensMaterial("cell");
  sk.lenses.push(lens);
  cellGrid(sk, body, sk.tilt, w - 0.036, d - 0.036, soft && (body.cells || 1) <= 1 ? 1 : cells, y1 - 0.002, soft || v.shape === "square");
  namePlate(sk, sk.tilt, body, w * 0.28, 0, y0 + t * 0.5, d / 2 + 0.001);
  sk.height = 0.3;
  sk.radius = Math.max(w, d) * 0.6;
  return sk;
}

/** An LED bar: round lenses under glass (a wash bar) or a run of square
 *  pixels edge to edge (a pixel bar). */
export function batten(body, family = "") {
  const sk = skeleton();
  const z = Math.max(1, body.cells || 1);
  const n = z >= 4 ? Math.min(32, z) : z * Math.ceil((lensesInName(family) || 12) / z);   // whole lenses per zone
  const len = Math.max(0.5, Math.min(1.3, 0.11 * Math.min(n, 12) + 0.08));
  const S = steel();
  for (const s of [-1, 1]) {                          // end brackets
    put(sk.pan, plate((p) => {
      p.moveTo(-0.03, 0); p.lineTo(-0.016, 0.08); p.absarc(0, 0.08, 0.016, Math.PI, 0, true); p.lineTo(0.03, 0); p.lineTo(-0.03, 0);
    }, 0.006, S, 0.001), s * (len / 2 + 0.01), 0, 0);
    put(sk.pan, slab(0.05, 0.006, 0.07, 0.01, S, 0.002), s * (len / 2 - 0.012), 0, 0);
    const wheel = cyl(0.014, 0.014, 0.012, rubber(), 10);
    wheel.rotation.z = Math.PI / 2;
    put(sk.pan, wheel, s * (len / 2 + 0.018), 0.08, 0);
  }
  clamps(sk, [0.014 - len / 2, len / 2 - 0.014]);
  sk.tilt.position.y = 0.08;
  const v = body.v || PLAIN;
  const bh = 0.07 * v.depth, bd = 0.08 * Math.sqrt(v.depth);   // a slim pixel bar or a chunky wash bar
  const H = housing(body.style);
  const y1 = 0.035, y0 = y1 - bh;
  sk.tilt.add(loft([
    [y0, len / 2 - 0.004, bd * 0.32, 0.006], [y0 + bh * 0.3, len / 2, bd * 0.5, 0.008], [y1 - 0.004, len / 2, bd * 0.5, 0.008],
    [y1, len / 2 - 0.003, bd * 0.5 - 0.003, 0.006], [y1, len / 2 - 0.012, bd * 0.42, 0.004], [y1 - 0.005, len / 2 - 0.013, bd * 0.41, 0.004],
  ], H, { k: 3 }));
  const nf = 12 + v.fins * 3;
  for (let i = 0; i < nf; i++) sk.tilt.add(part(0.004, 0.012, bd * 0.6, S, -len * 0.46 + i * len * 0.92 / (nf - 1), y0 - 0.004, 0));
  put(sk.tilt, part(len - 0.026, 0.002, bd * 0.82, gloss()), 0, y1 - 0.004, 0);
  for (const s of [-1, 1]) sk.tilt.add(part(0.006, bh * 0.86, bd * 0.9, trim(body.style), s * (len / 2 + 0.001), y0 + bh * 0.52, 0));
  const lens = lensMaterial("cell");
  sk.lenses.push(lens);
  const pixels = /pix|strip light|video|tube/.test(family) || (n >= 16) || v.shape === "square";
  const pitch = (len - 0.03) / n;
  const geo = pixels ? new THREE.PlaneGeometry(pitch * 0.92, bd * 0.7).rotateX(-Math.PI / 2)
    : domeGeo(Math.min(pitch * 0.46, bd * 0.38), 18, 0.007);
  // each cell its own colour (a pixel chase runs along the bar): the stage
  // colours the instances from the light's cells
  const inst = pixelMesh(geo, n, (i, m) => m.makeTranslation(-len / 2 + 0.015 + (i + 0.5) * pitch, y1 - 0.002, 0));
  sk.tilt.add(inst);
  sk.pixels = inst;
  namePlate(sk, sk.tilt, body, 0.11, len / 2 - 0.1, y0 + bh * 0.66, bd / 2 + 0.0008);
  const beams = Math.min(4, Math.max(2, Math.round(len / 0.35)));
  for (let i = 0; i < beams; i++) {
    const e = emitter(sk.tilt, 0.037, 0.04);
    e.node.position.x = -len / 2 + (i + 0.5) * len / beams;
    if ((body.cells || 1) > 1) e.cell = Math.floor((i + 0.5) * body.cells / beams);   // the beam of its cells
    sk.emitters.push(e);
  }
  sk.height = 0.2;
  sk.radius = len / 2 + 0.05;
  return sk;
}

/** A strobe: LED plates either side of one bright line (a JDC1, a new
 *  Atomic), or one full plate of LEDs. */
export function strobe(body, family = "") {
  const sk = skeleton();
  const v = body.v || PLAIN;
  const long = /jdc|color ?strike|xstrobe|x-strobe|chorus/.test(family);
  const w = (long ? 0.72 : 0.46) * Math.min(1.15, Math.max(0.85, v.size));
  const dp = (long ? 0.22 : 0.24) * Math.min(1.2, v.depth);
  bracket(sk, body, w / 2 + 0.01, 0.13);
  const H = housing(body.style);
  sk.tilt.add(loft([
    [-0.075, w / 2 - 0.03, dp / 2 - 0.03, 0.014], [-0.06, w / 2 - 0.01, dp / 2 - 0.01, 0.018], [-0.045, w / 2, dp / 2, 0.02], [0.052, w / 2, dp / 2, 0.02],
    [0.06, w / 2 - 0.006, dp / 2 - 0.006, 0.016], [0.06, w / 2 - 0.018, dp / 2 - 0.018, 0.01], [0.05, w / 2 - 0.022, dp / 2 - 0.022, 0.01],
  ], H, { k: 4 }));
  const nf = 9 + v.fins * 2;
  for (let i = 0; i < nf; i++) sk.tilt.add(part(0.005, 0.02, dp * 0.66, steel(), -w * 0.42 + i * w * 0.84 / (nf - 1), -0.08, 0));
  put(sk.tilt, part(w - 0.05, 0.002, dp - 0.05, gloss()), 0, 0.051, 0);
  const lens = lensMaterial("cell");
  sk.lenses.push(lens);
  const iw = w - 0.056, id = dp - 0.056;
  const line = long || /atomic/.test(family) || v.shape !== "square";            // the bright line across the middle
  const nx = Math.round(iw / 0.034), nz = line ? 4 : Math.max(4, Math.round(id / 0.03));
  const gap = line ? id * 0.24 : 0, cw = iw / nx, cd = (id - gap) / nz;
  const spots = [];
  for (let k = 0; k < nx * nz; k++) {
    const row = Math.floor(k / nx);
    spots.push([-iw / 2 + ((k % nx) + 0.5) * cw, -id / 2 + (row + 0.5) * cd + (row >= nz / 2 ? gap : 0)]);
  }
  lensArray(sk.tilt, new THREE.PlaneGeometry(cw * 0.86, cd * 0.86).rotateX(-Math.PI / 2), lens, spots, 0.0535);
  if (line) {
    const tubeMat = lensMaterial();
    sk.lenses.push(tubeMat);
    const t = new THREE.Mesh(new THREE.CapsuleGeometry(id * 0.07, iw * 0.94, 4, 12), tubeMat);
    t.rotation.z = Math.PI / 2;
    put(sk.tilt, t, 0, 0.054, 0);
  }
  namePlate(sk, sk.tilt, body, Math.min(0.14, w * 0.3), -w / 2 + 0.1, 0.012, dp / 2 + 0.001);
  sk.emitters.push(emitter(sk.tilt, 0.062, 0.08, { flat: true }));
  sk.height = 0.3;
  sk.radius = w / 2 + 0.05;
  return sk;
}

/** n LED cells / bulbs as one instanced mesh, each coloured on its own by
 *  the stage (sk.pixels): unlit, so a cell glows its colour. */
export function pixelMesh(geo, n, place) {
  const mat = new THREE.MeshBasicMaterial({ color: 0xffffff, toneMapped: false });
  const inst = new THREE.InstancedMesh(geo, mat, n);
  const m = new THREE.Matrix4();
  const dark = new THREE.Color(0.04, 0.04, 0.045);
  for (let i = 0; i < n; i++) {
    place(i, m);
    inst.setMatrixAt(i, m);
    inst.setColorAt(i, dark);
  }
  return inst;
}

/** A blinder: square pods on a frame, a mirror cup and a warm lamp in
 *  each. */
export function blinder(body, family = "") {
  const sk = skeleton();
  // its own number of lamps (a 2-cell COB blinder has two), else what its
  // name says, else four; in two rows from three up
  const said = /\b([1248])\s?(?:-|x\b)?\s?(?:lite|light|lamp|way|cell|fach|eye)?/.exec(family.replace(/\d{3,}/g, ""));
  const n = (body.cells || 1) > 1 ? Math.min(8, body.cells) : said ? +said[1] : 4;
  const cols = n <= 2 ? n : Math.ceil(n / 2), rows = n <= 2 ? 1 : 2;
  const P = 0.17;
  const at = (i) => [((i % cols) - (cols - 1) / 2) * P, rows === 1 ? 0 : (Math.floor(i / cols) - 0.5) * P];
  bracket(sk, body, cols * P / 2 + 0.006, 0.07 + rows * 0.05);
  const H = housing(body.style);
  for (let i = 0; i < n; i++) {
    const [x, z] = at(i);
    const e = P / 2 - 0.004;
    put(sk.tilt, loft([
      [-0.075, e * 0.6, e * 0.6, 0.02], [-0.065, e * 0.72, e * 0.72, 0.024], [-0.02, e, e, 0.024], [0.044, e, e, 0.022], [0.05, e - 0.005, e - 0.005, 0.02],
      [0.05, e * 0.86], [0.046, e * 0.84],
    ], H, { k: 5, top: false }), x, 0, z);
    put(sk.tilt, loft([[0.046, e * 0.85], [0.026, e * 0.68], [0.008, e * 0.34]], mirrorMat(), { k: 6, bottom: false }), x, 0, z);   // the cup
    for (let j = -2; j <= 2; j++) sk.tilt.add(part(0.004, 0.016, P * 0.5, steel(), x + j * 0.018, -0.08, z));
  }
  sk.tilt.add(part(cols * P - 0.02, 0.012, 0.02, steel(), 0, -0.05, 0));
  sk.pixels = pixelMesh(domeGeo(P * 0.21, 22, 0.012), n, (i, m) => m.makeTranslation(at(i)[0], 0.02, at(i)[1]));
  sk.tilt.add(sk.pixels);
  if ((body.cells || 1) > 1) {
    for (let i = 0; i < n; i++) {
      const e = emitter(sk.tilt, 0.052, 0.2 / Math.sqrt(n / 2), { warm: true });
      e.node.position.x = at(i)[0];
      e.node.position.z = at(i)[1];
      e.cell = i;
      sk.emitters.push(e);
    }
  } else sk.emitters.push(emitter(sk.tilt, 0.052, 0.2, { warm: true }));
  sk.height = 0.3;
  sk.radius = Math.max(0.2, cols * P / 2 + 0.05);
  return sk;
}

export function tube(body) {
  const sk = skeleton();
  // The tube stands up; its light goes out sideways, so the tilt group is
  // turned to point +Y at the audience and the tube runs along local Z.
  const len = 1.0;
  put(sk.root, slab(0.15, 0.014, 0.15, 0.07, steel(), 0.004), 0, 0, 0);
  put(sk.root, cyl(0.02, 0.026, 0.03, rubber(), 16), 0, 0.026, 0);
  sk.tilt.position.y = 0.04 + len / 2;
  const cells = body.cells || 1;
  if (cells > 1) {                                     // a pixel tube: each piece its own colour
    const n = Math.min(32, cells), step = (len - 0.09) / n;
    const geo = new THREE.CylinderGeometry(0.021, 0.021, step * 0.97, 16, 1, true).rotateX(Math.PI / 2);
    sk.pixels = pixelMesh(geo, n, (i, m) => m.makeTranslation(0, 0, (len - 0.09) / 2 - (i + 0.5) * step));
    sk.tilt.add(sk.pixels);
    sk.lenses.push(lensMaterial());
  } else {
    const lens = lensMaterial();
    sk.lenses.push(lens);
    const t = cyl(0.021, 0.021, len - 0.09, lens, 20);
    t.rotation.x = Math.PI / 2;
    sk.tilt.add(t);
  }
  const back = part(0.024, 0.006, len - 0.08, steel(), 0, -0.02, 0);      // the spine behind it
  sk.tilt.add(back);
  for (const s of [-1, 1]) {
    const cap = loft([[-0.03, 0.019], [-0.026, 0.0235], [0.026, 0.0235], [0.03, 0.019]], housing(body.style), { k: 5 });
    cap.rotation.x = Math.PI / 2;
    put(sk.tilt, cap, 0, 0, s * (len / 2 - 0.02));
    const ring = cyl(0.0238, 0.0238, 0.003, trim(body.style), 20);
    ring.rotation.x = Math.PI / 2;
    put(sk.tilt, ring, 0, 0, s * (len / 2 - 0.045));
  }
  sk.emitters.push(emitter(sk.tilt, 0.025, 0.02, { flat: true }));
  sk.height = len + 0.05;
  sk.radius = 0.1;
  sk.standing = true;                  // the stage aims it outward, not up
  return sk;
}
