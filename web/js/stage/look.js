// The maths behind a light's look in the 3D view: reading the light feed and
// blending looks (its strobe, its motor and its hang are in lightmath.js).
// Pure: no scene, no DOM.
import * as THREE from "three";
import { HANG_BASE, lerp } from "./lightmath.js";
export * from "./lightmath.js";

export const UP = new THREE.Vector3(0, 1, 0);
export const X_AXIS = new THREE.Vector3(1, 0, 0);
/** The model's turn for a hang (a model drawn hung is turned over first). */
export function hangQuat(name, nativeHung = false, out = new THREE.Quaternion()) {
  const m = HANG_BASE[name] || HANG_BASE.standing;
  const m4 = new THREE.Matrix4().set(m[0][0], m[0][1], m[0][2], 0, m[1][0], m[1][1], m[1][2], 0,
    m[2][0], m[2][1], m[2][2], 0, 0, 0, 0, 1);
  out.setFromRotationMatrix(m4);
  if (nativeHung) out.multiply(new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 0, 1), Math.PI));
  return out;
}

export function hexLinear(hex, out) {
  out.set(hex || "#ffffff");            // Color.set converts sRGB -> linear
  return out;
}

export const EMPTY_LOOK = { a: 0, r: 1, g: 1, b: 1, pan: null, tilt: null, beam: {}, look: {}, hz: 0, mv: null, fx: null };

export function lookFrom(row, scratch) {
  if (!row) return { ...EMPTY_LOOK, beam: {}, look: {} };
  const c = hexLinear(row.hex, scratch);
  return {
    a: +row.a || 0, r: c.r, g: c.g, b: c.b,
    pan: typeof row.pan === "number" ? row.pan : null,
    tilt: typeof row.tilt === "number" ? row.tilt : null,
    deg: row.deg || null,
    beam: row.beam || {},
    hz: +row.hz || 0,            // the real strobe rate, 0 = steady
    mv: row.mv || null,          // {p, t: full-travel seconds, s: speed 0..1}
    fx: row.fx || null,          // an effect firing: {fire, fog, laser, pattern...}
    prog: row.prog || null,      // running a program of its own ("Program 3")
    spin: row.spin || null,      // endless pan / tilt rotation: {pan: ±speed}
    // what the beam is doing, in the fixture file's words (app/lights/beamlook.py):
    // prism facets and turn, gobo turn / shake / scroll, split colours,
    // the colour wheel turning, the strobe's kind
    look: row.look || {},
    // each head of a multi-head light: its own colour and aim
    cells: Array.isArray(row.cells) ? row.cells.map((c) => {
      const cc = hexLinear(c.hex, scratch);
      return { r: cc.r, g: cc.g, b: cc.b, tilt: typeof c.tilt === "number" ? c.tilt : null,
        pan: typeof c.pan === "number" ? c.pan : null };
    }) : null,
  };
}

export function mixLook(a, b, t) {
  // Only what the NEW look has: a value the engine stopped sending (a
  // strobe that was released) must go, not linger from the old look.
  const beam = {};
  for (const k of Object.keys(b.beam)) {
    const x = a.beam[k], y = b.beam[k];
    beam[k] = x === undefined ? y : lerp(x, y, t);
  }
  // pan / tilt go straight to the target: the motor model (_drive) gives
  // the travel its real speed.  Easing them as well restarted from a
  // standstill on every look update, so a head following a moving target
  // (roam, the floor map, an XY pad) hardly moved at all.
  const ang = (x, y) => (y === null ? x : y);
  return {
    a: lerp(a.a, b.a, t), r: lerp(a.r, b.r, t), g: lerp(a.g, b.g, t),
    b: lerp(a.b, b.b, t), pan: ang(a.pan, b.pan), tilt: ang(a.tilt, b.tilt),
    deg: b.deg || a.deg, beam, look: b.look, hz: b.hz, mv: b.mv || a.mv, fx: b.fx, prog: b.prog, spin: b.spin,
    cells: b.cells ? b.cells.map((c, i) => {
      const o = (a.cells && a.cells[i]) || c;
      return { r: lerp(o.r, c.r, t), g: lerp(o.g, c.g, t), b: lerp(o.b, c.b, t),
        tilt: c.tilt, pan: c.pan };
    }) : null,
  };
}
