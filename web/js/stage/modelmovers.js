// Drawn moving heads: spots, washes, panels, bars, and one with several heads.

import * as THREE from "three";
import {
  bigLens, clamps, cyl, emitter, finRing, gloss, housing, lensArray, lensesInName, lensFace, lensMaterial, menuPanel,
  namePlate, put, rubber, skeleton, steel, trim, vents,
} from "./modelparts.js";
import { PLAIN } from "./models.js";
import { cellGrid, pixelMesh } from "./modelstatics.js";
import { domeGeo, loft, part, plate, slab } from "./shapes.js";

/** A moving head's base: a moulded block with shoulders, its menu, handles
 *  to carry it by and its sockets at the back. */
function movingBase(sk, body, w, h, d) {
  const v = body.v || PLAIN;
  w *= v.baseW; h *= v.baseH;
  const H = housing(body.style);
  const r = v.shape === "round" ? 0.07 : 0.035;
  sk.root.add(loft([[0.01, w / 2 - 0.022, d / 2 - 0.022, r], [0.018, w / 2 - 0.012, d / 2 - 0.012, r], [h * 0.3, w / 2, d / 2, r],
    [h * 0.72, w / 2, d / 2, r], [h * 0.9, w / 2 - 0.016, d / 2 - 0.016, r], [h, w / 2 - 0.045, d / 2 - 0.045, r]], H, { k: 5 }));
  for (const sx of [-1, 1]) for (const sz of [-1, 1]) {        // rubber feet
    put(sk.root, cyl(0.016, 0.016, 0.012, rubber(), 10), sx * (w / 2 - 0.05), 0.006, sz * (d / 2 - 0.05));
  }
  const right = v.displayRight ? 1 : -1;
  menuPanel(sk, body, w * 0.36, h * 0.42, right * w * 0.115, h * 0.51, d / 2);
  namePlate(sk, sk.root, body, w * 0.2, -right * w * 0.2, h * 0.52, d / 2 + 0.0015);
  for (const s of [-1, 1]) {                                   // handles, on two stand-offs
    if (!v.handles) { vents(sk.root, s * (w / 2), h * 0.36, 0, d * 0.5, 4, 0.013, true); continue; }
    sk.root.add(part(0.012, 0.02, d * 0.52, steel(), s * (w / 2 + 0.022), h * 0.56, 0));
    for (const q of [-1, 1]) sk.root.add(part(0.026, 0.02, 0.014, steel(), s * (w / 2 + 0.01), h * 0.56, q * d * 0.245));
  }
  for (const x of [-0.3, -0.12, 0.1, 0.22]) {                  // power and data at the back
    const c = cyl(0.013, 0.013, 0.008, steel(), 12);
    c.rotation.x = Math.PI / 2;
    put(sk.root, c, x * w, h * 0.5, -d / 2 - 0.002);
  }
  put(sk.root, cyl(w * 0.27, w * 0.285, 0.014, steel(), 36), 0, h + 0.005, 0);
  put(sk.root, cyl(w * 0.288, w * 0.288, 0.003, trim(body.style), 36), 0, h + 0.0015, 0);
  clamps(sk, [-w * 0.3, w * 0.3]);
  sk.pan.position.y = h + 0.012;
}

/** A yoke in the pan group: two arms that sweep up and round the tilt
 *  axis.  Returns the axis height. */
function yoke(sk, body, innerHalf, armH, armW = 0.05, depth = 0.12) {
  const H = housing(body.style);
  const axis = armH - 0.02, R = depth * 0.48, low = depth * 0.56;
  sk.pan.add(slab((innerHalf + armW) * 2 - 0.004, 0.042, depth * 1.1, 0.025, H, 0.01));
  for (const s of [-1, 1]) {
    const x = s * (innerHalf + armW / 2);
    put(sk.pan, plate((p) => {
      p.moveTo(-low, 0.012);
      p.bezierCurveTo(-low, axis * 0.45, -R * 0.62, axis * 0.42, -R, axis);
      p.absarc(0, axis, R, Math.PI, 0, true);
      p.bezierCurveTo(R * 0.62, axis * 0.42, low, axis * 0.45, low, 0.012);
      p.lineTo(-low, 0.012);
    }, armW, H, 0.007), x, 0, 0);
    const out = s * (innerHalf + armW);
    const hub = cyl(R * 0.74, R * 0.78, 0.007, steel(), 28);          // the tilt motor's cover
    hub.rotation.z = -s * Math.PI / 2;
    put(sk.pan, hub, out + s * 0.003, axis, 0);
    const ring = new THREE.Mesh(new THREE.TorusGeometry(R * 0.76, 0.0016, 6, 30), trim(body.style));
    ring.rotation.y = Math.PI / 2;
    put(sk.pan, ring, out + s * 0.004, axis, 0);
  }
  const lw = Math.min(0.1, depth * 0.8);
  for (const s of [-1, 1]) namePlate(sk, sk.pan, body, lw, s * (innerHalf + armW + 0.0012), Math.max(0.045, axis * 0.32), 0, s * Math.PI / 2);
  sk.tilt.position.y = axis;
  return axis;
}

// ---------------------------------------------------------------------------
// builders
// ---------------------------------------------------------------------------
export function movingSpot(body, variant) {
  const sk = skeleton();
  const hybrid = variant === "hybrid";
  const beam = variant === "beam";
  const v = body.v || PLAIN;
  const R = (beam ? 0.1 : 0.125) * v.size;
  const len = (beam ? 0.3 : hybrid ? 0.5 : 0.44) * v.len * Math.sqrt(v.size);
  movingBase(sk, body, (beam ? 0.32 : 0.38) * v.size, 0.14 * Math.sqrt(v.size), (beam ? 0.26 : 0.3) * v.size);
  const axis = yoke(sk, body, R + 0.012, len * 0.62 + 0.06, v.armW, beam ? 0.11 : 0.125);
  const H = housing(body.style);
  const front = len * 0.55, back = -len * 0.45;
  // a beam light is nearly all lens; a hybrid's is bigger than a spot's
  const lensR = R * (beam ? 0.74 : hybrid ? 0.7 : 0.64);
  const square = v.shape === "square";
  const cr = square ? 0.36 : v.shape === "tapered" ? 0.6 : 1;          // how round its corners are
  const tail = v.shape === "tapered" ? 0.72 : square ? 0.92 : 0.84;
  const W = R * (square ? 0.97 : 1);
  const S = (y, w, c = cr) => [y, w, w, w * c];
  sk.tilt.add(loft([
    S(back, W * tail * 0.7), S(back + 0.014, W * tail * 0.88), S(back + 0.05, W * tail),
    S(back + len * 0.36, W), S(front - len * 0.24, W),
    S(front - len * 0.2, W * 0.95, Math.max(cr, 0.5)), S(front - len * 0.18, W * 0.95, Math.max(cr, 0.5)),
    S(front - len * 0.15, R * 0.99, 1), S(front - 0.012, R * 0.97, 1), S(front, R * 0.92, 1),
    S(front, lensR * 1.14, 1), S(front - 0.022, lensR * 1.06, 1),
  ], H, { k: 7 }));
  // the join behind the nose, and a fine line of the maker's colour on it
  sk.tilt.add(put(sk.tilt, cyl(R * 1.0, R * 1.0, 0.004, trim(body.style), 40), 0, front - len * 0.148, 0));
  for (const s of [-1, 1]) {                                           // air vents, front and back of the head
    const z = s * W * (square ? 1 : 0.995);
    vents(sk.tilt, 0, back + len * 0.38, z, W * (square ? 1.1 : 0.42), 3 + Math.min(3, v.ribs), 0.013);
  }
  if (!square) {                                                       // the cooler shows as rings at the back
    for (let i = 0; i < v.ribs; i++) put(sk.tilt, cyl(W * tail * 1.012, W * tail * 1.012, 0.004, steel(), 32), 0, back + 0.055 + i * 0.011, 0);
  }
  const fan = cyl(W * tail * 0.52, W * tail * 0.52, 0.006, rubber(), 24);
  put(sk.tilt, fan, 0, back - 0.001, 0);
  const lens = lensMaterial();
  sk.lenses.push(lens);
  bigLens(sk.tilt, front - 0.02, lensR * 1.05, lens, lensR * 0.2);
  sk.emitters.push(emitter(sk.tilt, front, beam ? lensR * 0.85 : lensR));
  sk.height = axis + front + 0.15;
  sk.radius = 0.3;
  return sk;
}

/** One small head of a multi-head light, on its own tilt axis: a cooler with
 *  its fins behind, a round nose, the lens deep in its well. */
function smallHead(t, body, R, back, front, lens) {
  const H = housing(body.style), sq = 0.42;                 // (its back is square with soft corners, its nose round)
  t.add(loft([[-back + 0.008, R * 0.62, R * 0.62, R * sq * 0.7], [-back + 0.014, R * 0.76, R * 0.76, R * sq], [-0.022, R * 0.88, R * 0.88, R * 0.5], [-0.012, R * 0.97, R * 0.97, R * 0.72],
    [0.012, R, R, R * 0.86], [front - 0.024, R, R, R], [front - 0.022, R * 0.955, R * 0.955, R * 0.955], [front - 0.018, R * 0.955, R * 0.955, R * 0.955], [front - 0.016, R, R, R],
    [front - 0.002, R * 0.985, R * 0.985, R * 0.985], [front, R * 0.95, R * 0.95, R * 0.95], [front, R * 0.8, R * 0.8, R * 0.8], [front - 0.013, R * 0.72, R * 0.72, R * 0.72]], H, { k: 6 }));
  for (let i = 0; i < 4; i++) t.add(part(R * 1.72, 0.0032, R * 1.72, steel(), 0, -back + 0.02 + i * 0.008, 0));
  put(t, cyl(R * 0.52, R * 0.52, 0.006, rubber(), 20), 0, -back + 0.007, 0);
  put(t, cyl(R * 0.962, R * 0.962, 0.0035, trim(body.style), 32), 0, front - 0.02, 0);
  bigLens(t, front - 0.013, R * 0.71, lens, R * 0.24);
}

/** An upright that holds small heads by their sides: a foot that sweeps up
 *  round the tilt axis. */
function upright(parent, body, x, y0, axis, w, r, low, cover = 0) {
  put(parent, plate((p) => {
    p.moveTo(-low, y0);
    p.bezierCurveTo(-low * 0.9, y0 + (axis - y0) * 0.45, -r, axis - r * 1.2, -r, axis);
    p.absarc(0, axis, r, Math.PI, 0, true);
    p.bezierCurveTo(r, axis - r * 1.2, low * 0.9, y0 + (axis - y0) * 0.45, low, y0);
    p.lineTo(-low, y0);
  }, w, housing(body.style), Math.min(0.004, w * 0.3)), x, 0, 0);
  if (!cover) return;                                       // the motor's cover, on the outside of the last one
  const hub = cyl(r * 0.72, r * 0.78, 0.005, steel(), 28);
  hub.rotation.z = -cover * Math.PI / 2;
  put(parent, hub, x + cover * (w / 2 + 0.002), axis, 0);
  const ring = new THREE.Mesh(new THREE.TorusGeometry(r * 0.76, 0.0014, 6, 30), trim(body.style));
  ring.rotation.y = Math.PI / 2;
  put(parent, ring, x + cover * (w / 2 + 0.0035), axis, 0);
}

/** A multi-head light: small heads side by side, each tilting and lit on its
 *  own.  `sk.cells[k]` = {pan, tilt, lens}.  Two kinds, by its channels: the
 *  heads stand in one wing that turns as a whole on a low base (a Wave 360:
 *  56 x 19 x 30 cm), or each has its own yoke and turns by itself on a fixed
 *  bar (a HydraBeam 400: 81 x 13 x 25 cm; `sk.ownPan`). */
export function multiHead(body, n) {
  const sk = skeleton();
  const count = Math.max(2, Math.min(8, n)), own = (body.pans || 1) > 1;
  const H = housing(body.style);
  const plain = { ...body, v: { ...PLAIN, handles: false, displayRight: (body.v || PLAIN).displayRight } };
  sk.cells = [];
  const head = (parent, x, axis, R, back, front, k, pan) => {
    const t = new THREE.Group();
    t.position.set(pan ? 0 : x, axis, 0);
    parent.add(t);
    const lens = lensMaterial("cell");
    smallHead(t, body, R, back, front, lens);
    const axle = cyl(R * 0.3, R * 0.3, R * 2.5, steel(), 16);
    axle.rotation.z = Math.PI / 2;
    t.add(axle);
    sk.emitters.push(emitter(t, front, R * 0.7, { cell: k }));
    sk.cells.push({ pan, tilt: t, lens });
  };
  if (own) {
    sk.ownPan = true;
    const pitch = 0.195, L = count * pitch + 0.03, h = 0.072, d = 0.13, R = 0.046, back = 0.062, front = 0.078, axis = 0.084;
    // the bar: a long moulded case, its shoulders sloping to the turntables
    sk.root.add(loft([[0.01, L / 2 - 0.02, d / 2 - 0.018, 0.02], [0.016, L / 2 - 0.01, d / 2 - 0.008, 0.024], [0.026, L / 2, d / 2, 0.026], [h * 0.68, L / 2, d / 2, 0.026],
      [h * 0.92, L / 2 - 0.01, d / 2 - 0.014, 0.024], [h, L / 2 - 0.018, d / 2 - 0.026, 0.02]], H, { k: 5 }));
    for (const s of [-1, 1]) {
      for (const z of [-1, 1]) put(sk.root, cyl(0.012, 0.012, 0.012, rubber(), 10), s * (L / 2 - 0.045), 0.006, z * (d / 2 - 0.032));
      sk.root.add(part(0.003, h * 0.5, d * 0.62, gloss(), s * (L / 2 + 0.0002), h * 0.42, 0));       // its sockets, at the ends
      for (const z of [-0.026, 0.004, 0.032]) { const c = cyl(0.0105, 0.0105, 0.006, steel(), 14); c.rotation.z = Math.PI / 2; put(sk.root, c, s * (L / 2 + 0.003), h * 0.42, z); }
      vents(sk.root, s * L * 0.3, h * 0.26, d / 2 + 0.0005, L * 0.13, 4, 0.009);
    }
    sk.root.add(part(L - 0.06, 0.0025, 0.002, trim(body.style), 0, h * 0.72, d / 2 + 0.0002));
    menuPanel(sk, plain, 0.12, h * 0.44, -0.035, h * 0.41, d / 2 + 0.001);
    namePlate(sk, sk.root, body, 0.07, 0.072, h * 0.41, d / 2 + 0.0025);
    clamps(sk, [-L * 0.3, L * 0.3]);
    for (let k = 0; k < count; k++) {
      const x = (k - (count - 1) / 2) * pitch;
      put(sk.root, cyl(0.056, 0.06, 0.008, steel(), 36), x, h + 0.003, 0);
      put(sk.root, cyl(0.0572, 0.0572, 0.0025, trim(body.style), 36), x, h + 0.0082, 0);
      const p = new THREE.Group();
      p.position.set(x, h + 0.01, 0);
      sk.root.add(p);
      const half = R + 0.012 + 0.008;
      p.add(loft([[0, 0.05, 0.036, 0.03], [0.006, half + 0.004, 0.04, 0.03], [0.014, half + 0.006, 0.038, 0.03], [0.018, half, 0.032, 0.026]], H, { k: 4 }));
      for (const s of [-1, 1]) upright(p, body, s * half, 0.008, axis, 0.014, 0.024, 0.033, s);
      head(p, x, axis, R, back, front, k, p);
    }
    sk.height = h + axis + front + 0.05;
    sk.radius = L / 2;
    return sk;
  }
  const R = 0.047, back = 0.06, front = 0.074, post = 0.014, end = 0.03, pitch = R * 2 + 0.018 + post, L = count * pitch - post + end * 2;
  movingBase(sk, plain, Math.max(0.3, L * 0.6), 0.09, 0.19);
  const top = 0.066, axis = top + 0.068;
  // the wing: from the turntable out to both ends in one sweep, the heads
  // standing in it between their uprights
  sk.pan.add(loft([[0, 0.078, 0.066, 0.06], [0.008, 0.088, 0.072, 0.064], [0.02, L * 0.24, 0.078, 0.05], [0.032, L * 0.4, 0.079, 0.04], [0.042, L / 2 - 0.02, 0.078, 0.032],
    [0.05, L / 2 - 0.004, 0.076, 0.03], [top - 0.008, L / 2, 0.072, 0.028], [top, L / 2 - 0.006, 0.064, 0.024]], H, { k: 6 }));
  sk.pan.add(part(L - 0.08, 0.0025, 0.146, trim(body.style), 0, top - 0.011, 0));
  put(sk.pan, part(L - end * 2 - 0.004, 0.003, 0.1, gloss()), 0, top + 0.001, 0);
  for (const s of [-1, 1]) for (const z of [-1, 1]) vents(sk.pan, s * L * 0.17, 0.027, z * 0.0785, L * 0.1, 2, 0.008);
  namePlate(sk, sk.pan, body, 0.085, 0, 0.036, 0.0803);
  for (let k = 0; k <= count; k++) {
    const edge = k === 0 ? -1 : k === count ? 1 : 0;
    const x = edge ? edge * (L / 2 - end / 2) : -L / 2 + end + k * pitch - post / 2;
    upright(sk.pan, body, x, top - 0.006, axis, edge ? end : post, edge ? 0.034 : 0.026, edge ? 0.06 : 0.046, edge);
  }
  for (let k = 0; k < count; k++) {
    head(sk.pan, -L / 2 + end + (k + 0.5) * pitch - post / 2, axis, R, back, front, k, null);
  }
  sk.tilt.position.y = axis;                        // (kept for the generic code; empty)
  sk.height = 0.1 + axis + front + 0.05;
  sk.radius = Math.max(0.25, L / 2);
  return sk;
}

export function movingWash(body, family = "") {
  if (/magic ?panel|\bpanel\b|\bmatrix\b|\bcube\b|\bstorm ?panel\b/.test(family)) return movingPanel(body);
  const sk = skeleton();
  const v = body.v || PLAIN;
  const R = 0.165 * v.size;
  movingBase(sk, body, 0.4 * v.size, 0.15 * Math.sqrt(v.size), 0.3 * v.size);
  const axis = yoke(sk, body, R + 0.012, 0.26 * Math.sqrt(v.size) * v.len, v.armW);
  const H = housing(body.style);
  const front = 0.13 * v.depth;
  const back = -0.16 * v.depth;
  // a shallow dish with its cooler open at the back
  sk.tilt.add(loft([
    [back + 0.02, R * 0.5], [back + 0.03, R * 0.68], [-0.012, R * 0.93], [0.01, R * 0.985], [front - 0.035, R], [front - 0.03, R * 0.98],
    [front - 0.026, R * 1.02], [front - 0.004, R * 1.02], [front, R * 1.0], [front, R * 0.95], [front - 0.008, R * 0.94],
  ], H, { k: 8 }));
  finRing(sk.tilt, back + 0.045, 0.06, R * 0.34, R * 0.74, 18);
  put(sk.tilt, cyl(R * 0.5, R * 0.44, 0.02, rubber(), 24), 0, back + 0.012, 0);
  put(sk.tilt, cyl(R * 1.024, R * 1.024, 0.003, trim(body.style), 40), 0, front - 0.015, 0);
  const lens = lensMaterial("cell");
  sk.lenses.push(lens);
  const y = front - 0.004;
  if (/spiider|spider wash/.test(family)) {                            // one big eye, a ring round it
    lensFace(sk.tilt, y, R * 0.9, 0, null);
    bigLens(sk.tilt, y, R * 0.34, lens);
    lensArray(sk.tilt, domeGeo(R * 0.125, 14, R * 0.03), lens, Array.from({ length: 18 }, (_, i) => {
      const a = (i / 18) * Math.PI * 2;
      return [Math.cos(a) * R * 0.76, Math.sin(a) * R * 0.76];
    }), y);
  } else if (/magic ?dot|\bcob\b|\baura ?(xb|xip|pxl)?.?solo|\b1 ?x ?\d|fresnel/.test(family)) {   // one lens, edge to edge
    const one = lensMaterial("fresnel");
    sk.lenses.push(one);
    bigLens(sk.tilt, y - 0.002, R * 0.9, one, R * 0.16);
  } else {
    const n = body.cells > 1 ? body.cells : lensesInName(family) || 19;
    lensFace(sk.tilt, y, R * 0.9, Math.max(4, Math.min(61, n)), lens);
  }
  if (/\baura\b|halo|glow/.test(family)) {                             // the light behind the lenses: a glowing rim
    const halo = new THREE.Mesh(new THREE.TorusGeometry(R * 0.965, 0.0045, 6, 40), lens);
    halo.rotation.x = Math.PI / 2;
    put(sk.tilt, halo, 0, front - 0.001, 0);
  }
  sk.emitters.push(emitter(sk.tilt, front, R * 0.85));
  sk.height = axis + front + 0.2;
  sk.radius = 0.32;
  return sk;
}

/** A square panel of LED cells on a yoke (MagicPanel and its kind): each
 *  cell its own colour. */
function movingPanel(body) {
  const sk = skeleton();
  const v = body.v || PLAIN;
  const w = 0.36 * v.size;
  movingBase(sk, body, 0.4 * v.size, 0.15 * Math.sqrt(v.size), 0.3 * v.size);
  const axis = yoke(sk, body, w / 2 + 0.016, 0.26 * Math.sqrt(v.size), v.armW);
  const H = housing(body.style);
  sk.tilt.add(loft([[-0.1, w * 0.3, w * 0.3, 0.03], [-0.07, w * 0.42, w * 0.42, 0.03], [-0.03, w / 2, w / 2, 0.025], [0.052, w / 2, w / 2, 0.025],
    [0.058, w / 2 - 0.006, w / 2 - 0.006, 0.02]], H, { k: 4 }));
  finRing(sk.tilt, -0.105, 0.02, w * 0.08, w * 0.27, 14);
  put(sk.tilt, part(w * 0.94, 0.003, w * 0.94, gloss()), 0, 0.0585, 0);
  cellGrid(sk, body, sk.tilt, w * 0.92, w * 0.92, body.cells > 1 ? body.cells : 25, 0.061, false);
  sk.height = axis + 0.3;
  sk.radius = 0.32;
  return sk;
}

export function movingBar(body) {
  const sk = skeleton();
  movingBase(sk, body, 0.36, 0.13, 0.26);
  const len = 0.9;
  const axis = yoke(sk, body, len / 2 + 0.012, 0.25, 0.05, 0.1);
  const H = housing(body.style);
  const bar = loft([[-0.075, len / 2 - 0.012, 0.03, 0.012], [-0.06, len / 2 - 0.004, 0.045, 0.014], [-0.02, len / 2, 0.058, 0.014],
    [0.06, len / 2, 0.058, 0.014], [0.068, len / 2 - 0.006, 0.052, 0.01]], H, { k: 4 });
  sk.tilt.add(bar);
  for (let i = 0; i < 22; i++) sk.tilt.add(part(0.004, 0.02, 0.07, steel(), -len / 2 + 0.05 + i * (len - 0.1) / 21, -0.074, 0));
  put(sk.tilt, part(len - 0.03, 0.003, 0.096, gloss()), 0, 0.0675, 0);
  const lens = lensMaterial("cell");
  sk.lenses.push(lens);
  // whole lenses per zone: a 3-zone bar draws 6, two a zone
  const z = Math.max(1, body.cells || 1);
  const n = z >= 4 ? Math.min(12, z) : z * Math.ceil(4 / z);
  const geo = domeGeo(Math.min(0.042, len / n * 0.45), 20, 0.008);
  // each cell its own colour (a Robe Tetra's zones), beams follow theirs
  const cells = pixelMesh(geo, n, (i, m) => m.makeTranslation(-len / 2 + (i + 0.5) * len / n, 0.069, 0));
  sk.tilt.add(cells);
  sk.pixels = cells;
  const zones = body.cells || 1;
  [-len / 3, 0, len / 3].forEach((x, i) => {
    const e = emitter(sk.tilt, 0.078, 0.05, { x });
    if (zones > 1) e.cell = Math.min(zones - 1, Math.floor((i + 0.5) * zones / 3));
    sk.emitters.push(e);
  });
  sk.emitters.forEach((e) => { e.node.position.x = e.x; });
  sk.height = axis + 0.3;
  sk.radius = 0.5;
  return sk;
}
