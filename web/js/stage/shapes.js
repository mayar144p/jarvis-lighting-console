// The shapes the stand-in lights are built from (models.js).
//
// A real housing is a moulding: soft corners, a shoulder, a lip round the
// lens.  Boxes and lathes can't be both square and round, so `loft` skins a
// stack of rounded rectangles - a square body that ends in a round nose is
// one mesh, with fewer triangles than a rounded box.
import * as THREE from "three";
import { toCreasedNormals } from "three/addons/utils/BufferGeometryUtils.js";

/**
 * A skin over sections up +Y: [y, half width, half depth, corner radius].
 * Half depth left out = as wide as deep; radius left out = round.  Sections
 * may turn back down (the lip and the well round a lens).
 */
export function loft(sections, mat, { k = 6, top = true, bottom = true } = {}) {
  const secs = sections.map(([y, hw, hd = hw, r = Math.min(hw, hd)]) => ({ y, hw, hd, r: Math.min(r, hw, hd) }));
  const ring = [];
  for (let c = 0; c < 4; c++) {
    for (let j = 0; j <= k; j++) {
      const a = (c + j / k) * Math.PI / 2;
      ring.push([Math.cos(a), Math.sin(a), c === 0 || c === 3 ? 1 : -1, c < 2 ? 1 : -1]);
    }
  }
  const n = ring.length;
  const pos = [], nor = [], uv = [], idx = [];
  const put = (s, [ca, sa, sx, sz], nr, ny, u, v) => {
    pos.push(sx * (s.hw - s.r) + ca * s.r, s.y, sz * (s.hd - s.r) + sa * s.r);
    nor.push(ca * nr, ny, sa * nr);
    uv.push(u, v);
  };
  // each step's own slope; two steps that nearly line up share one normal
  const slope = [];
  for (let i = 0; i + 1 < secs.length; i++) {
    const a = secs[i], b = secs[i + 1];
    const dy = b.y - a.y, dr = ((b.hw - a.hw) + (b.hd - a.hd)) / 2, l = Math.hypot(dy, dr) || 1;
    slope.push([dy / l, -dr / l]);
  }
  const blend = (p, q) => {
    if (!q || p[0] * q[0] + p[1] * q[1] < 0.72) return p;
    const x = p[0] + q[0], y = p[1] + q[1], l = Math.hypot(x, y) || 1;
    return [x / l, y / l];
  };
  for (let i = 0; i < slope.length; i++) {
    const at = pos.length / 3;
    const lo = blend(slope[i], slope[i - 1]), hi = blend(slope[i], slope[i + 1]);
    for (let j = 0; j <= n; j++) put(secs[i], ring[j % n], lo[0], lo[1], j / n, i / slope.length);
    for (let j = 0; j <= n; j++) put(secs[i + 1], ring[j % n], hi[0], hi[1], j / n, (i + 1) / slope.length);
    for (let j = 0; j < n; j++) {
      const a = at + j, b = at + n + 1 + j;
      idx.push(a, b, b + 1, a, b + 1, a + 1);
    }
  }
  const cap = (s, up) => {
    if (s.hw < 0.002) return;
    const at = pos.length / 3;
    pos.push(0, s.y, 0); nor.push(0, up, 0); uv.push(0.5, 0.5);
    for (let j = 0; j <= n; j++) put(s, ring[j % n], 0, up, 0.5 + ring[j % n][0] / 2, 0.5 + ring[j % n][1] / 2);
    for (let j = 0; j < n; j++) idx.push(at, ...(up > 0 ? [at + 2 + j, at + 1 + j] : [at + 1 + j, at + 2 + j]));
  };
  if (bottom) cap(secs[0], -1);
  if (top) cap(secs[secs.length - 1], 1);
  const geo = new THREE.BufferGeometry();
  geo.setAttribute("position", new THREE.Float32BufferAttribute(pos, 3));
  geo.setAttribute("normal", new THREE.Float32BufferAttribute(nor, 3));
  geo.setAttribute("uv", new THREE.Float32BufferAttribute(uv, 2));
  geo.setIndex(idx);
  return new THREE.Mesh(geo, mat);
}

/** A moulded block standing on y = 0: corners of radius r, edges softened by c. */
export function slab(w, h, d, r, mat, c = 0.006) {
  c = Math.min(c, h / 2.2, w / 4, d / 4);
  r = Math.max(c, r);
  return loft([[0, w / 2 - c, d / 2 - c, r - c * 0.5], [c, w / 2, d / 2, r], [h - c, w / 2, d / 2, r],
    [h, w / 2 - c, d / 2 - c, r - c * 0.5]], mat, { k: 4 });
}

/** A plain small part (a vent slat, a fin, a stand-off): too fine for the
 *  line drawings, which leave it out (`fine`). */
export function part(w, h, d, mat, x = 0, y = 0, z = 0) {
  const m = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), mat);
  m.position.set(x, y, z);
  m.userData.fine = true;
  return m;
}

/** A curved plate across X: an outline in (z, y), `t` thick, its edge
 *  softened.  Yoke arms and brackets. */
export function plate(draw, t, mat, bevel = 0.005) {
  const shape = new THREE.Shape();
  draw(shape);
  const geo = new THREE.ExtrudeGeometry(shape, { depth: Math.max(0.001, t - bevel * 2), bevelEnabled: bevel > 0,
    bevelThickness: bevel, bevelSize: bevel, bevelOffset: -bevel, bevelSegments: 1, curveSegments: 9 });
  geo.translate(0, 0, -t / 2 + bevel);
  geo.rotateY(-Math.PI / 2);
  return new THREE.Mesh(toCreasedNormals(geo, 0.6), mat);      // smooth round its curves, sharp at its edges
}

/** A lens facing +Y: a shallow dome, its centre `rise` above its rim. */
export function domeGeo(r, sides = 24, rise = r * 0.2) {
  const rows = sides > 14 ? [0, 0.4, 0.75, 1] : [0, 0.6, 1];
  const pos = [], nor = [], uv = [], idx = [];
  for (const q of rows) {
    for (let j = 0; j <= sides; j++) {
      const a = (j / sides) * Math.PI * 2, x = Math.cos(a) * q, z = Math.sin(a) * q;
      pos.push(x * r, rise * (1 - q * q), z * r);
      const s = 2 * rise * q / r, l = Math.hypot(1, s);
      nor.push(Math.cos(a) * s / l, 1 / l, Math.sin(a) * s / l);
      uv.push(0.5 + x / 2, 0.5 - z / 2);
    }
  }
  for (let i = 0; i + 1 < rows.length; i++) {
    for (let j = 0; j < sides; j++) {
      const a = i * (sides + 1) + j, b = a + sides + 1;
      if (i) idx.push(a, a + 1, b);
      idx.push(a + 1, b + 1, b);
    }
  }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute("position", new THREE.Float32BufferAttribute(pos, 3));
  geo.setAttribute("normal", new THREE.Float32BufferAttribute(nor, 3));
  geo.setAttribute("uv", new THREE.Float32BufferAttribute(uv, 2));
  geo.setIndex(idx);
  return geo;
}

/** Where `n` lenses sit in a round face of radius R: packed like a
 *  honeycomb for 7, 19, 37 (or those less the middle one), else in rings -
 *  an 18 x 10 W PAR shows eighteen. */
export function lensSpots(n, R) {
  const full = [1, 7, 19, 37, 61];
  let rings = full.findIndex((f) => f === n || f === n + 1);
  if (n <= 1) return { cells: [[0, 0]], r: R * 0.88 };
  if (rings > 0) {
    const pitch = R / (rings + 0.55);
    const out = [];
    for (let q = -rings; q <= rings; q++) {
      for (let r = -rings; r <= rings; r++) {
        if (Math.abs(q + r) > rings) continue;
        if (!q && !r && !full.includes(n)) continue;
        out.push([pitch * (q + r / 2), pitch * r * Math.sqrt(3) / 2]);
      }
    }
    return { cells: out, r: pitch * 0.47 };
  }
  rings = n <= 5 ? 1 : n <= 17 ? 2 : n <= 34 ? 3 : 4;
  const radii = Array.from({ length: rings }, (_, i) => (rings === 1 ? 0.58 : (i + 0.62) / (rings + 0.12)) * R);
  const sum = radii.reduce((a, b) => a + b, 0);
  const counts = radii.map((q) => Math.max(2, Math.round(n * q / sum)));
  counts[rings - 1] += n - counts.reduce((a, b) => a + b, 0);
  let r = R * 0.45 / rings;
  const out = [];
  radii.forEach((q, i) => {
    r = Math.min(r, q * Math.sin(Math.PI / Math.max(2, counts[i])) * 0.94);
    for (let j = 0; j < counts[i]; j++) {
      const a = (j / counts[i]) * Math.PI * 2 + i * 0.4;
      out.push([Math.cos(a) * q, Math.sin(a) * q]);
    }
  });
  return { cells: out, r };
}
