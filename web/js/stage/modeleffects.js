// Drawn lasers, follow spots, smoke and effect machines, scanners and effect lights.

import * as THREE from "three";
import {
  alloy, bigLens, clamps, cyl, emitter, finRing, gloss, housing, lensArray, lensMaterial, menuPanel, mirrorMat,
  namePlate, put, rubber, skeleton, steel, trim, vents,
} from "./modelparts.js";
import { bracket } from "./modelstatics.js";
import { domeGeo, loft, part, plate, slab } from "./shapes.js";

/** The two feet and the long body a bar of effects or lasers shares. */
function effectBar(sk, body, len, h, d) {
  const S = steel();
  for (const s of [-1, 1]) {
    put(sk.pan, plate((p) => {
      p.moveTo(-0.034, 0); p.lineTo(-0.018, 0.08); p.absarc(0, 0.08, 0.018, Math.PI, 0, true); p.lineTo(0.034, 0); p.lineTo(-0.034, 0);
    }, 0.008, S, 0.001), s * (len / 2 + 0.011), 0, 0);
    const wheel = cyl(0.018, 0.018, 0.014, rubber(), 10);
    wheel.rotation.z = Math.PI / 2;
    put(sk.pan, wheel, s * (len / 2 + 0.022), 0.08, 0);
    put(sk.pan, slab(0.05, 0.006, 0.07, 0.01, S, 0.002), s * (len / 2 - 0.012), 0, 0);
  }
  clamps(sk, [0.014 - len / 2, len / 2 - 0.014]);
  sk.tilt.position.y = 0.08;
  const H = housing(body.style);
  sk.tilt.add(loft([[-h / 2, len / 2 - 0.006, d * 0.36, 0.008], [-h * 0.2, len / 2, d / 2, 0.01], [h / 2 - 0.005, len / 2, d / 2, 0.01],
    [h / 2, len / 2 - 0.004, d / 2 - 0.004, 0.008]], H, { k: 3 }));
  put(sk.tilt, part(len - 0.03, 0.002, d - 0.03, gloss()), 0, h / 2, 0);
  for (let i = 0; i < 16; i++) sk.tilt.add(part(0.004, 0.014, d * 0.6, S, -len * 0.45 + i * len * 0.06, -h / 2 - 0.004, 0));
  namePlate(sk, sk.tilt, body, 0.13, 0, 0, d / 2 + 0.001);
}

// A combo effect bar (PARs / derbys, strobes and a laser on one bar): the
// bar with its LED lenses either side and the laser's window in the middle.
// To the desk it is a laser (its laser part needs ARM), so only the laser
// draws a beam.
function comboBar(body) {
  const sk = skeleton();
  const len = 1.0;
  effectBar(sk, body, len, 0.09, 0.11);
  const lens = lensMaterial("cell");
  sk.lenses.push(lens);
  lensArray(sk.tilt, domeGeo(0.04, 20, 0.009), lens, [-0.42, -0.3, -0.18, 0.18, 0.3, 0.42].map((x) => [x, 0]), 0.046);   // the LED heads
  sk.tilt.add(part(0.08, 0.004, 0.05, lens, 0, 0.046, 0));                                                              // the laser window
  sk.emitters.push(emitter(sk.tilt, 0.047, 0.004, { laser: true }));
  sk.height = 0.2;
  sk.radius = len / 2 + 0.05;
  return sk;
}

/** A laser beam bar (Laserworld BeamBar, a bar of 4-12 diodes): one long
 *  housing on its tilt motor, a window per diode.  The beams fan out along
 *  the bar - its emitter says how long the bar is and which way it runs. */
function laserBar(body) {
  const n = Math.max(3, Math.min(16, body.beams));
  const len = Math.max(0.4, 0.06 * n + 0.12);
  const sk = skeleton();
  effectBar(sk, body, len, 0.1, 0.11);
  const lens = lensMaterial();
  sk.lenses.push(lens);
  const step = (len - 0.12) / (n - 1);
  lensArray(sk.tilt, new THREE.BoxGeometry(0.022, 0.004, 0.03), lens, Array.from({ length: n }, (_, i) => [-len / 2 + 0.06 + i * step, 0]), 0.051);
  sk.emitters.push(emitter(sk.tilt, 0.053, 0.004, { laser: true, bar: (len - 0.12) / 2 }));
  sk.height = 0.2;
  sk.radius = len / 2 + 0.05;
  return sk;
}

export function laser(body) {
  if (body.combo) return comboBar(body);
  if ((body.beams || 0) >= 3) return laserBar(body);
  const sk = skeleton();
  bracket(sk, body, 0.115, 0.11);
  const H = housing(body.style);
  // a ribbed metal box, its beam out of a window in the front plate
  sk.tilt.add(loft([[-0.13, 0.1, 0.072, 0.012], [-0.122, 0.106, 0.078, 0.012], [0.116, 0.106, 0.078, 0.012], [0.12, 0.112, 0.084, 0.014],
    [0.13, 0.112, 0.084, 0.014], [0.133, 0.109, 0.081, 0.012]], H, { k: 4 }));
  for (const s of [-1, 1]) for (let i = 0; i < 9; i++) sk.tilt.add(part(0.19, 0.005, 0.01, steel(), 0, -0.1 + i * 0.024, s * 0.079));
  put(sk.tilt, cyl(0.03, 0.03, 0.006, rubber(), 20), 0, -0.131, 0);
  put(sk.tilt, part(0.075, 0.003, 0.055, gloss()), 0, 0.1335, 0);
  put(sk.tilt, part(0.05, 0.002, 0.006, trim(body.style)), 0, 0.134, 0.052);
  const lens = lensMaterial();
  sk.lenses.push(lens);
  put(sk.tilt, new THREE.Mesh(domeGeo(0.012, 18, 0.002), lens), 0, 0.1355, 0);
  sk.emitters.push(emitter(sk.tilt, 0.136, 0.004, { laser: true }));
  sk.height = 0.3;
  sk.radius = 0.2;
  return sk;
}

export function followspot(body) {
  const sk = skeleton();
  const S = steel();
  const top = new THREE.Vector3(0, 1.3, 0);
  for (let i = 0; i < 3; i++) {                        // tripod, rubber at its feet
    const a = (i / 3) * Math.PI * 2 + 0.5;
    const foot = new THREE.Vector3(Math.cos(a) * 0.45, 0.02, Math.sin(a) * 0.45);
    const along = top.clone().sub(foot);
    const leg = cyl(0.013, 0.016, along.length(), S, 10);
    leg.position.copy(foot).addScaledVector(along, 0.5);
    leg.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), along.normalize());
    sk.root.add(leg);
    put(sk.root, cyl(0.024, 0.028, 0.03, rubber(), 12), foot.x, 0.015, foot.z);
  }
  put(sk.root, cyl(0.045, 0.055, 0.09, S, 16), 0, 1.3, 0);
  put(sk.root, cyl(0.022, 0.022, 0.12, S, 14), 0, 1.38, 0);
  sk.pan.position.y = 1.4;
  sk.tilt.position.y = 0.1;
  put(sk.pan, slab(0.36, 0.014, 0.06, 0.02, S, 0.003), 0, -0.012, 0);
  for (const s of [-1, 1]) {
    sk.pan.add(part(0.008, 0.11, 0.045, S, s * 0.172, 0.05, 0));
    const wheel = cyl(0.026, 0.026, 0.02, rubber(), 12);
    wheel.rotation.z = Math.PI / 2;
    put(sk.pan, wheel, s * 0.185, 0.1, 0);
  }
  const H = housing(body.style);
  sk.tilt.add(loft([[-0.5, 0.11, 0.1, 0.04], [-0.49, 0.13, 0.12, 0.045], [-0.42, 0.155, 0.145, 0.05], [0.08, 0.155, 0.145, 0.05], [0.13, 0.12, 0.115, 0.08],
    [0.16, 0.1], [0.56, 0.1], [0.565, 0.115], [0.6, 0.115], [0.6, 0.1], [0.585, 0.098]], H, { k: 6 }));
  vents(sk.tilt, 0, -0.38, 0.146, 0.2, 9, 0.02);
  vents(sk.tilt, 0, -0.38, -0.146, 0.2, 9, 0.02);
  for (const y of [0.24, 0.32, 0.4]) {                 // iris, shutter and focus levers on top
    sk.tilt.add(part(0.012, 0.03, 0.05, rubber(), 0, y, 0.118));
  }
  const bar = cyl(0.011, 0.011, 0.34, rubber(), 12);   // the operator's handles
  bar.rotation.z = Math.PI / 2;
  put(sk.tilt, bar, 0, -0.56, 0.05);
  for (const s of [-1, 1]) sk.tilt.add(part(0.01, 0.09, 0.02, S, s * 0.09, -0.52, 0.05));
  put(sk.tilt, cyl(0.1005, 0.1005, 0.005, trim(body.style), 32), 0, 0.5, 0);
  namePlate(sk, sk.tilt, body, 0.18, 0.156, -0.05, 0, Math.PI / 2);
  const lens = lensMaterial();
  sk.lenses.push(lens);
  bigLens(sk.tilt, 0.587, 0.098, lens, 0.012);
  sk.emitters.push(emitter(sk.tilt, 0.6, 0.09));
  sk.height = 1.7;
  sk.radius = 0.4;
  return sk;
}

/** A nozzle point: fog, sparks and jets leave from here. */
function nozzleAt(sk, x, y, z, dir) {
  sk.nozzle = new THREE.Object3D();
  sk.nozzle.position.set(x, y, z);
  sk.nozzle.userData.dir = dir;
  sk.root.add(sk.nozzle);
}

/** A machine's box: moulded shoulders, feet, its menu and its name. */
function machine(sk, body, w, h, d, face = 0.55) {
  const H = housing(body.style);
  sk.root.add(loft([[0.012, w / 2 - 0.014, d / 2 - 0.014, 0.02], [0.022, w / 2, d / 2, 0.026], [h * 0.82, w / 2, d / 2, 0.026], [h * 0.95, w / 2 - 0.014, d / 2 - 0.014, 0.03],
    [h, w / 2 - 0.034, d / 2 - 0.034, 0.03]], H, { k: 5 }));
  for (const sx of [-1, 1]) for (const sz of [-1, 1]) {
    put(sk.root, cyl(0.016, 0.018, 0.014, rubber(), 10), sx * (w / 2 - 0.04), 0.007, sz * (d / 2 - 0.04));
  }
  menuPanel(sk, body, Math.min(0.15, w * 0.42), Math.min(0.055, h * 0.24), -(w / 2 - 0.03) + Math.min(0.15, w * 0.42) / 2, h * face, d / 2 + 0.001);
}

/** A haze or fog machine: the hazer with its wide outlet, the fogger with
 *  its nozzle, or the one that shoots straight up with lights round it. */
export function atmos(body, family = "") {
  const sk = skeleton();
  const S = steel();
  if (/geyser|\bjet\b|vertical|plume|cryo|mystic|volcano|erupt/.test(family)) {
    machine(sk, body, 0.36, 0.2, 0.3);
    put(sk.root, cyl(0.075, 0.085, 0.03, S, 28), 0, 0.21, 0);
    put(sk.root, cyl(0.026, 0.026, 0.05, rubber(), 18), 0, 0.23, 0);
    const lens = lensMaterial("cell");
    sk.lenses.push(lens);
    lensArray(sk.root, domeGeo(0.011, 12, 0.003), lens, Array.from({ length: 9 }, (_, i) => [Math.cos(i * Math.PI / 4.5) * 0.054, Math.sin(i * Math.PI / 4.5) * 0.054]), 0.226);
    namePlate(sk, sk.root, body, 0.12, 0.09, 0.11, 0.151);
    nozzleAt(sk, 0, 0.26, 0, [0, 1, 0]);
    sk.height = 0.27;
    sk.radius = 0.25;
    return sk;
  }
  const hazer = /haz|unique|mdg|\batme\b|theatre|tour|df-?50|radiance/.test(family);
  const w = hazer ? 0.46 : 0.4, h = hazer ? 0.3 : 0.2, d = hazer ? 0.3 : 0.36;
  machine(sk, body, w, h, d, hazer ? 0.74 : 0.62);
  if (hazer) {                                         // a wide slotted outlet, a fan behind it
    put(sk.root, part(w * 0.42, h * 0.34, 0.012, rubber()), w * 0.2, h * 0.5, d / 2 + 0.002);
    for (let i = 0; i < 5; i++) sk.root.add(part(w * 0.4, 0.004, 0.02, S, w * 0.2, h * 0.38 + i * h * 0.06, d / 2 + 0.008));
  } else {
    const nose = cyl(0.026, 0.036, 0.05, S, 20);
    nose.rotation.x = Math.PI / 2;
    put(sk.root, nose, w * 0.2, h * 0.5, d / 2 + 0.024);
    const bore = cyl(0.013, 0.013, 0.004, rubber(), 14);
    bore.rotation.x = Math.PI / 2;
    put(sk.root, bore, w * 0.2, h * 0.5, d / 2 + 0.049);
  }
  for (const s of [-1, 1]) vents(sk.root, s * (w / 2), h * 0.3, 0, d * 0.6, 6, 0.016, true);
  const grip = part(w * 0.4, 0.014, 0.022, S, 0, h + 0.028, 0);              // a handle to carry it by
  sk.root.add(grip);
  for (const s of [-1, 1]) sk.root.add(part(0.014, 0.034, 0.02, S, s * w * 0.19, h + 0.01, 0));
  namePlate(sk, sk.root, body, 0.13, -w * 0.24, h * 0.32, d / 2 + 0.001);
  nozzleAt(sk, w * 0.2, h * 0.5, d / 2 + 0.06, [0, 0.05, 1]);                // fog leaves forward, low
  sk.height = h + 0.04;
  sk.radius = 0.3;
  return sk;
}

// Special effects: a body, and a `nozzle` the visualiser's particles
// leave from (its userData.dir is the direction they are thrown).
export function sfxBody(body, kind) {
  const sk = skeleton();
  const H = housing(body.style);
  const S = steel();
  let top;
  if (kind === "confetti") {                 // a launcher tube on a base
    machine(sk, body, 0.3, 0.12, 0.28, 0.5);
    for (const s of [-1, 1]) sk.root.add(part(0.014, 0.2, 0.06, S, s * 0.125, 0.2, 0));
    const barrel = loft([[0, 0.08], [0.02, 0.1], [0.5, 0.1], [0.504, 0.112], [0.54, 0.112], [0.54, 0.096], [0.3, 0.094]], H, { k: 6 });
    barrel.rotation.x = 0.25;
    put(sk.root, barrel, 0, 0.13, -0.03);
    const band = cyl(0.102, 0.102, 0.008, trim(body.style), 32);
    band.rotation.x = 0.25;
    put(sk.root, band, 0, 0.13 + 0.42 * Math.cos(0.25), -0.03 + 0.42 * Math.sin(0.25));
    top = 0.68;
  } else if (kind === "co2") {                // a jet with a long nozzle
    machine(sk, body, 0.24, 0.17, 0.24, 0.5);
    put(sk.root, cyl(0.045, 0.055, 0.03, S, 20), 0, 0.18, 0);
    put(sk.root, loft([[0.19, 0.018], [0.4, 0.018], [0.42, 0.028], [0.52, 0.036], [0.52, 0.03], [0.44, 0.02]], alloy(), { k: 5 }), 0, 0, 0);
    top = 0.53;
  } else if (kind === "flame") {              // a burner head on a box
    machine(sk, body, 0.34, 0.2, 0.34, 0.5);
    put(sk.root, loft([[0.2, 0.09], [0.21, 0.1], [0.24, 0.1], [0.25, 0.06], [0.31, 0.055], [0.32, 0.05], [0.32, 0.038], [0.27, 0.034]], S, { k: 6 }), 0, 0, 0);
    for (const s of [-1, 1]) sk.root.add(part(0.008, 0.05, 0.16, S, s * 0.13, 0.22, 0));
    top = 0.32;
  } else {                                    // spark fountain / other
    machine(sk, body, 0.26, 0.24, 0.26, 0.62);
    put(sk.root, loft([[0.236, 0.07], [0.25, 0.066], [0.25, 0.05], [0.236, 0.046]], S, { k: 6 }), 0, 0, 0);
    for (const s of [-1, 1]) {                // its two handles
      sk.root.add(part(0.012, 0.014, 0.13, S, s * 0.142, 0.19, 0));
      for (const q of [-1, 1]) sk.root.add(part(0.02, 0.014, 0.012, S, s * 0.134, 0.19, q * 0.058));
    }
    top = 0.25;
  }
  namePlate(sk, sk.root, body, 0.09, 0.055, 0.06, (kind === "confetti" ? 0.14 : kind === "co2" ? 0.12 : kind === "flame" ? 0.17 : 0.13) + 0.001);
  nozzleAt(sk, 0, top, kind === "confetti" ? 0.1 : 0, kind === "confetti" ? [0, 1, 0.25] : [0, 1, 0]);
  sk.height = top + 0.02;
  sk.radius = 0.25;
  return sk;
}

/** A mirror scanner: a long lamp housing on the floor or truss, its
 *  beam bounced off a mirror at the front that pans and tilts. */
export function scanner(body) {
  const sk = skeleton();
  const H = housing(body.style);
  const L = 0.5, W = 0.16, HH = 0.15, mid = HH / 2 + 0.02;
  // the housing lies along Z: skinned upright, then laid down
  const shell = loft([[-L / 2, W * 0.4, HH * 0.4, 0.03], [-L / 2 + 0.012, W * 0.47, HH * 0.47, 0.034], [-L / 2 + 0.06, W / 2, HH / 2, 0.036], [L / 2 - 0.09, W / 2, HH / 2, 0.036],
    [L / 2 - 0.03, W * 0.42, HH * 0.42, 0.05], [L / 2 - 0.01, 0.052]], H, { k: 6 });
  shell.rotation.x = Math.PI / 2;
  put(sk.root, shell, 0, mid, -L / 2 + 0.09);
  put(sk.root, slab(W + 0.04, 0.012, 0.22, 0.02, steel(), 0.003), 0, 0, -L / 2 + 0.06);
  for (const s of [-1, 1]) {
    sk.root.add(part(0.006, 0.05, 0.12, steel(), s * (W / 2 + 0.006), 0.035, -L / 2 + 0.06));
    for (let i = 0; i < 7; i++) sk.root.add(part(0.004, HH * 0.5, 0.008, rubber(), s * (W / 2 + 0.0005), mid, -L + 0.17 + i * 0.022));
  }
  namePlate(sk, sk.root, body, 0.1, W / 2 + 0.001, mid + 0.01, -L * 0.28, Math.PI / 2);
  const nose = cyl(0.05, 0.05, 0.03, steel(), 28);     // the lens barrel into the mirror
  nose.rotation.x = Math.PI / 2;
  put(sk.root, nose, 0, mid, 0.09);
  const ring = cyl(0.0505, 0.0505, 0.004, trim(body.style), 28);
  ring.rotation.x = Math.PI / 2;
  put(sk.root, ring, 0, mid, 0.085);
  sk.root.add(part(0.012, 0.014, 0.07, steel(), 0, mid + 0.062, 0.11));     // the arm that holds the mirror
  clamps(sk, [0], -L / 2 + 0.06);
  // the mirror head: pan turns it round the beam, tilt swings the mirror
  sk.pan.position.set(0, mid, 0.14);
  const motor = cyl(0.016, 0.016, 0.03, steel(), 16);
  put(sk.pan, motor, 0, 0.055, 0);
  const mirror = part(0.11, 0.004, 0.085, mirrorMat());
  mirror.rotation.x = -Math.PI / 4;                   // 45 degrees: lamp in from behind, beam out forward
  sk.tilt.add(mirror);
  const lens = lensMaterial();
  sk.lenses.push(lens);
  put(sk.tilt, new THREE.Mesh(domeGeo(0.025, 20, 0.001), lens), 0, 0.003, 0);
  // at rest the beam leaves the mirror FORWARD (+z): pan swings it, tilt dips it
  sk.emitters.push(emitter(sk.tilt, 0.004, 0.03, { dir: new THREE.Vector3(0, 0, 1) }));
  sk.height = HH + 0.15;
  sk.radius = 0.3;
  return sk;
}

/** A flower / derby / moonflower effect: a dome of small lenses throwing
 *  several beams at once, turning slowly while it is lit (`sk.spin`). */
export function effectLight(body) {
  const sk = skeleton();
  const R = 0.13;
  bracket(sk, body, R + 0.01, 0.14);
  const H = housing(body.style);
  sk.tilt.add(loft([[-0.075, R * 0.7], [-0.068, R * 0.86], [-0.03, R], [0.018, R], [0.021, R * 1.04], [0.036, R * 1.04], [0.036, R * 0.97]], H, { k: 7 }));
  finRing(sk.tilt, -0.08, 0.018, R * 0.2, R * 0.72, 16);
  put(sk.tilt, cyl(R * 1.045, R * 1.045, 0.003, trim(body.style), 36), 0, 0.028, 0);
  namePlate(sk, sk.tilt, body, 0.09, 0, -0.006, R + 0.001);
  const spin = new THREE.Group();
  spin.position.y = 0.03;
  sk.tilt.add(spin);
  sk.spin = spin;
  spin.add(new THREE.Mesh(new THREE.SphereGeometry(R * 0.96, 28, 12, 0, Math.PI * 2, 0, Math.PI / 2), gloss()));
  const lens = lensMaterial("cell");
  sk.lenses.push(lens);
  // lenses over the dome; four beam clusters splay out from it
  const pts = [];
  for (let ring = 0; ring < 3; ring++) {
    const el = 0.3 + ring * 0.4, count = 12 - ring * 3;
    for (let i = 0; i < count; i++) pts.push([el, (i / count) * Math.PI * 2 + ring * 0.3]);
  }
  pts.push([Math.PI / 2, 0]);
  const up = new THREE.Vector3(0, 1, 0), dir = new THREE.Vector3(), q = new THREE.Quaternion(), one = new THREE.Vector3(1, 1, 1);
  const inst = new THREE.InstancedMesh(domeGeo(0.019, 14, 0.007), lens, pts.length);
  pts.forEach(([el, az], i) => {
    dir.set(Math.cos(el) * Math.cos(az), Math.sin(el), Math.cos(el) * Math.sin(az));
    inst.setMatrixAt(i, new THREE.Matrix4().compose(dir.clone().multiplyScalar(R * 0.955), q.setFromUnitVectors(up, dir), one));
  });
  spin.add(inst);
  for (let k = 0; k < 4; k++) {
    const az = (k / 4) * Math.PI * 2 + 0.4;
    const el = 1.0;
    const out = new THREE.Vector3(Math.cos(el) * Math.cos(az), Math.sin(el), Math.cos(el) * Math.sin(az));
    const node = new THREE.Object3D();
    node.position.copy(out).multiplyScalar(R * 0.97);
    spin.add(node);
    // a multi-head effect (a 4-head derby): each cluster its head's colour
    sk.emitters.push({ node, radius: 0.03, dir: out, ...((body.cells || 1) > 1 ? { cell: k % body.cells } : {}) });
  }
  sk.height = 0.36;
  sk.radius = 0.18;
  return sk;
}
