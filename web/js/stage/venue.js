// The room the rig lives in, built from the engine's venue document
// (app/venue.py): floor, walls, ceiling, stage, rigging, objects, zones,
// the crowd and a traced floor plan.
//
// Everything a beam can land on uses the beam-lit surface material, so a
// light pools on the floor, climbs a wall and catches the crowd where it
// really would.  Static geometry is merged per item so a 12 m truss is one
// draw call, not three hundred.
import * as THREE from "three";
import { mergeGeometries } from "three/addons/utils/BufferGeometryUtils.js";
import { centreLines } from "./wire.js";
import { surfaceMaterial, crowdMaterial } from "./materials.js";
import { CASTER_LAYER } from "./shadows.js";
import { furnish } from "./furniture.js";
import { WALL_FINISH } from "./surfaces.js";
import { personGeo, chairGeo, DANCING, STANDING, SEATED, AT_DECKS } from "./people.js";
import { zoneOutline } from "../../app/zoneshape.js";
import { ndiFeed } from "../ndi.js";

// things that stand in a beam's way cast a shadow (shadows.js)
function casts(root) {
  root.traverse((m) => { if (m.isMesh) m.layers.enable(CASTER_LAYER); });
  return root;
}

const DEG = Math.PI / 180;

const FLOOR_COLOURS = {
  concrete: 0x45474c, wood: 0x4a3a2c, grass: 0x2c3a24, black: 0x17181b,
  carpet: 0x2d2a33, tiles: 0x4a4c52,
};
// how much each floor mirrors the lights on it (a black dance floor, tiles)
// the metre grid on the floor: drawn while arranging (stage.js)
export const FLOOR_GRID = 0.22;
const FLOOR_SHEEN = { concrete: 0.35, wood: 0.5, grass: 0, black: 1, carpet: 0, tiles: 0.8 };

// ---------------------------------------------------------------------------
// the room when nothing was drawn: sized around the patch
// ---------------------------------------------------------------------------
export function autoVenue(fixtures) {
  let spanX = 0, spanZ = 0, top = 0;
  for (const f of fixtures) {
    spanX = Math.max(spanX, Math.abs(f.x || 0));
    spanZ = Math.max(spanZ, f.z || 0);
    top = Math.max(top, f.y || 0);
  }
  const sw = Math.max(10, spanX * 2 + 3);
  const sd = Math.max(8, spanZ + 2);
  // one truss per row of hung lights, so nothing floats
  const rows = new Map();
  for (const f of fixtures) {
    const hung = f.stance ? f.stance === "hang" : (f.kind || (f.y >= 2 ? "truss" : "floor")) === "truss";
    if (!hung) continue;
    const key = Math.round(f.y * 2) / 2 + "|" + Math.round(f.z * 2) / 2;
    const r = rows.get(key) || { y: 0, z: 0, n: 0, x0: Infinity, x1: -Infinity };
    r.y += f.y; r.z += f.z; r.n++;
    r.x0 = Math.min(r.x0, f.x); r.x1 = Math.max(r.x1, f.x);
    rows.set(key, r);
  }
  const rigging = [...rows.values()].map((r, i) => {
    const y = r.y / r.n + 0.2, z = r.z / r.n;
    return { id: "auto" + i, kind: "truss", name: "", size: 0.3,
      a: [r.x0 - 0.8, y, z], b: [r.x1 + 0.8, y, z] };
  });
  return {
    auto: true,
    room: { width: sw + 6, depth: sd + 14, height: Math.max(7, top + 1.5), back: -1.5,
      ceiling: "open", floor: "concrete", wall_colour: "#24262c", outline: [] },
    stage: { x: 0, z: 0, width: sw, depth: sd, height: 0, colour: "#26272c" },
    rigging, objects: [], zones: [
      { id: "autoz", kind: "standing", points: [[-sw / 2, sd + 1.5], [sw / 2, sd + 1.5], [sw / 2, sd + 10], [-sw / 2, sd + 10]], y: 0, density: 0.5 },
    ], cameras: [],
    crowd: { style: "varied", density: 0.4, show: true }, underlay: null,
  };
}

/** The venue to draw: the stored one, or a room around the patch. */
export function effectiveVenue(venue, fixtures) {
  const r = venue && venue.room;
  if (!venue || venue.auto || !r || !r.width || !r.depth) return autoVenue(fixtures);
  return venue;
}

export function roomBox(v) {
  const r = v.room;
  const back = r.back ?? -1;
  const cx = r.cx || 0;
  return { x0: cx - r.width / 2, x1: cx + r.width / 2, z0: back, z1: back + r.depth, h: r.height || 6,
    w: r.width, d: r.depth, cx };
}

/** The room's outline, as [x, z] corners (the box when none was traced). */
export function outlineOf(v) {
  const o = v.room.outline;
  if (o && o.length >= 3) return o;
  const R = roomBox(v);
  return [[R.x0, R.z0], [R.x1, R.z0], [R.x1, R.z1], [R.x0, R.z1]];
}

/** The ceiling's height over (x, z): a ceiling area's own, else the room's
 *  (app/venue.py ceiling_at). */
export function ceilingAt(v, x, z, roomH) {
  const areas = (v && v.room && v.room.areas) || [];
  for (let i = areas.length - 1; i >= 0; i--) if (inPolygon(x, z, areas[i].points)) return areas[i].height;
  return roomH;
}

function inPolygon(x, z, pts) {
  let c = false;
  for (let i = 0, j = pts.length - 1; i < pts.length; j = i++) {
    const [xi, zi] = pts[i], [xj, zj] = pts[j];
    if ((zi > z) !== (zj > z) && x < (xj - xi) * (z - zi) / ((zj - zi) || 1e-9) + xi) c = !c;
  }
  return c;
}

function polygonGeo(pts, y, flip = false, holes = []) {
  const shape = new THREE.Shape(pts.map(([x, z]) => new THREE.Vector2(x, -z)));
  for (const hp of holes) shape.holes.push(new THREE.Path(hp.map(([x, z]) => new THREE.Vector2(x, -z))));
  const geo = new THREE.ShapeGeometry(shape);
  geo.rotateX(flip ? Math.PI / 2 : -Math.PI / 2);
  if (flip) geo.scale(1, 1, -1);
  geo.translate(0, y, 0);
  return geo;
}

// ---------------------------------------------------------------------------
// geometry helpers
// ---------------------------------------------------------------------------
function baked(geo, pos, quat, scale) {
  const m = new THREE.Matrix4().compose(pos || new THREE.Vector3(),
    quat || new THREE.Quaternion(), scale || new THREE.Vector3(1, 1, 1));
  const g = geo.index ? geo.toNonIndexed() : geo.clone();
  g.applyMatrix4(m);
  if (!g.attributes.uv) {
    g.setAttribute("uv", new THREE.BufferAttribute(new Float32Array(g.attributes.position.count * 2), 2));
  }
  return g;
}

function merged(parts, mat) {
  const list = parts.filter(Boolean);
  if (!list.length) return null;
  const mesh = new THREE.Mesh(mergeGeometries(list, false), mat);
  // the flat views draw a lattice as its centre lines (wire.js)
  if (list.some((p) => p.userData.axis)) mesh.userData.wireGeo = centreLines(list);
  for (const p of list) p.dispose();
  return mesh;
}

const _up = new THREE.Vector3(0, 1, 0);

/** A bar between two points as a cylinder geometry, baked in place. */
function rod(a, b, r, seg = 8) {
  const dir = new THREE.Vector3().subVectors(b, a);
  const len = dir.length();
  if (len < 1e-4) return null;
  const g = new THREE.CylinderGeometry(r, r, len, seg, 1, false);
  const q = new THREE.Quaternion().setFromUnitVectors(_up, dir.normalize());
  const out = baked(g, new THREE.Vector3().addVectors(a, b).multiplyScalar(0.5), q);
  out.userData.axis = [a.x, a.y, a.z, b.x, b.y, b.z];      // the flat views draw it as this one line
  return out;
}

function boxGeo(w, h, d, x, y, z, rotY = 0) {
  const q = new THREE.Quaternion().setFromAxisAngle(_up, rotY);
  return baked(new THREE.BoxGeometry(w, h, d), new THREE.Vector3(x, y, z), q);
}

/** Box truss (four chords and zig-zag lacing) from a to b, merged. */
function trussGeo(a, b, size, triangle = false) {
  const dir = new THREE.Vector3().subVectors(b, a);
  const len = dir.length();
  if (len < 0.05) return [];
  const q = new THREE.Quaternion().setFromUnitVectors(_up, dir.clone().normalize());
  const h = size / 2;
  const corners = triangle ? [[-h, -h * 0.58], [h, -h * 0.58], [0, h * 1.15]]
    : [[-h, -h], [h, -h], [h, h], [-h, h]];
  const local = [];
  for (const [x, z] of corners) {
    local.push(rod(new THREE.Vector3(x, 0, z), new THREE.Vector3(x, len, z), 0.024, 6));
  }
  const bays = Math.max(1, Math.round(len / size));
  const step = len / bays;
  for (let i = 0; i < bays; i++) {
    for (let k = 0; k < corners.length; k++) {
      const c0 = corners[k], c1 = corners[(k + 1) % corners.length];
      const y0 = i * step, y1 = (i + 1) * step;
      const flip = (i + k) % 2;
      local.push(rod(new THREE.Vector3(c0[0], flip ? y0 : y1, c0[1]),
        new THREE.Vector3(c1[0], flip ? y1 : y0, c1[1]), 0.009, 4));
    }
  }
  const v = new THREE.Vector3();
  return local.filter(Boolean).map((g) => {
    g.applyQuaternion(q);
    g.translate(a.x, a.y, a.z);
    const ax = g.userData.axis;
    for (let i = 0; ax && i < 6; i += 3) {
      v.fromArray(ax, i).applyQuaternion(q).add(a).toArray(ax, i);
    }
    return g;
  });
}

// ---------------------------------------------------------------------------
// curved rigging: an arc, a circle, a spiral, an S
// ---------------------------------------------------------------------------
/** The point `t` (0..1) along a rig piece.  A curved one (`bend` degrees)
 *  is an arc in plan through both ends, its height going evenly from end
 *  to end - the same sum as the desk's (app/venue.py curve_point), so a
 *  light sits on the truss the 3D draws. */
export function curvePoint(r, t, out = new THREE.Vector3()) {
  const [ax, ay, az] = r.a, [bx, by, bz] = r.b;
  t = Math.max(0, Math.min(1, t));
  const y = ay + (by - ay) * t;
  const dx = bx - ax, dz = bz - az;
  const chord = Math.hypot(dx, dz);
  const th = (+r.bend || 0) * DEG;
  if (Math.abs(th) < 1e-6 || chord < 1e-9) return out.set(ax + dx * t, y, az + dz * t);
  const rad = chord / (2 * Math.sin(th / 2));
  const phi0 = Math.atan2(dz, dx) - th / 2;
  return out.set(ax + rad * (Math.sin(phi0 + th * t) - Math.sin(phi0)), y,
    az + rad * (Math.cos(phi0) - Math.cos(phi0 + th * t)));
}

/** The point of a piece nearest `p` (along its curve when it is curved):
 *  {t, point} - the same search as the desk's (app/venue.py curve_nearest). */
export function curveNearest(r, p) {
  if (!r.bend) {
    const a = new THREE.Vector3(...r.a), ab = new THREE.Vector3(...r.b).sub(a);
    const len2 = ab.lengthSq();
    const t = len2 < 1e-9 ? 0 : Math.max(0, Math.min(1, p.clone().sub(a).dot(ab) / len2));
    return { t, point: a.addScaledVector(ab, t) };
  }
  const n = 48, q = new THREE.Vector3();
  let best = 0, bd = Infinity;
  for (let k = 0; k <= n; k++) {
    const d = curvePoint(r, k / n, q).distanceTo(p);
    if (d < bd) { bd = d; best = k; }
  }
  let lo = Math.max(0, (best - 1) / n), hi = Math.min(1, (best + 1) / n);
  for (let i = 0; i < 30; i++) {
    const m1 = lo + (hi - lo) / 3, m2 = hi - (hi - lo) / 3;
    if (curvePoint(r, m1, q).distanceTo(p) <= curvePoint(r, m2, q).distanceTo(p)) hi = m2; else lo = m1;
  }
  const t = (lo + hi) / 2;
  return { t, point: curvePoint(r, t) };
}

/** How long a piece is along its curve. */
export function curveLength(r) {
  const th = Math.abs((+r.bend || 0) * DEG);
  const chord = Math.hypot(r.b[0] - r.a[0], r.b[2] - r.a[2]);
  const flat = th < 1e-6 ? chord : chord * (th / 2) / Math.sin(th / 2);
  return Math.hypot(flat, r.b[1] - r.a[1]);
}

/** Points along a curved piece, about `step` m apart (ends included). */
export function curveSamples(r, step) {
  const n = Math.max(1, Math.ceil(curveLength(r) / Math.max(0.05, step)));
  return Array.from({ length: n + 1 }, (_, i) => curvePoint(r, i / n));
}

/** Box (or triangle) truss lattice along a path of points: the chords
 *  follow the curve, a zig-zag lacing between each pair of points. */
function latticeAlong(pts, size, triangle = false) {
  const h = size / 2;
  const corners = triangle ? [[-h, -h * 0.58], [h, -h * 0.58], [0, h * 1.15]]
    : [[-h, -h], [h, -h], [h, h], [-h, h]];
  // each point's frame: along the path, up, and across
  const at = pts.map((p, i) => {
    const t = new THREE.Vector3().subVectors(pts[Math.min(pts.length - 1, i + 1)], pts[Math.max(0, i - 1)]).normalize();
    const side = new THREE.Vector3().crossVectors(t, _up);
    if (side.lengthSq() < 1e-6) side.set(1, 0, 0);
    side.normalize();
    const up = new THREE.Vector3().crossVectors(side, t).normalize();
    return corners.map(([cx, cz]) => p.clone().addScaledVector(side, cx).addScaledVector(up, cz));
  });
  const out = [];
  for (let i = 0; i + 1 < at.length; i++) {
    for (let k = 0; k < corners.length; k++) {
      out.push(rod(at[i][k], at[i + 1][k], 0.024, 6));
      const k1 = (k + 1) % corners.length;
      const flip = (i + k) % 2;
      out.push(rod(flip ? at[i][k] : at[i + 1][k], flip ? at[i + 1][k1] : at[i][k1], 0.009, 4));
    }
  }
  return out.filter(Boolean);
}

/** A wall, its finish laid on in metres from its foot. */
function wallGeo(len, high) {
  const g = new THREE.PlaneGeometry(len, high), at = g.attributes.uv;
  for (let i = 0; i < at.count; i++) at.setXY(i, at.getX(i) * len, at.getY(i) * high);
  return g;
}

/** Which curved pieces carry a chain hoist: along the top of each curved
 *  shape (a spiral hangs from its top turn), one about every 3 m. */
function hoistedCurves(rigging) {
  const groups = new Map();
  for (const r of rigging || []) {
    if (!r.bend) continue;
    const k = r.group || r.id;
    if (!groups.has(k)) groups.set(k, []);
    groups.get(k).push(r);
  }
  const out = new Set();
  for (const list of groups.values()) {
    const top = Math.max(...list.map((r) => Math.max(r.a[1], r.b[1])));
    let since = Infinity;
    for (const r of list) {
      if (Math.max(r.a[1], r.b[1]) < top - 0.35) continue;
      if (since >= 3) { out.add(r.id); since = 0; }
      since += curveLength(r);
    }
  }
  return out;
}

// ---------------------------------------------------------------------------
// materials (shared per build)
// ---------------------------------------------------------------------------
function mats(v) {
  const steel = new THREE.MeshStandardMaterial({ color: 0x8a9099, roughness: 0.45, metalness: 0.85, envMapIntensity: 0.35 });
  const black = new THREE.MeshStandardMaterial({ color: 0x141518, roughness: 0.7, metalness: 0.3, envMapIntensity: 0.2 });
  return {
    floor: surfaceMaterial(FLOOR_COLOURS[v.room.floor] ?? FLOOR_COLOURS.concrete,
      { grid: FLOOR_GRID, sheen: FLOOR_SHEEN[v.room.floor] ?? 0.35, mirror: true, finish: v.room.floor in FLOOR_COLOURS ? v.room.floor : "concrete" }),
    wall: surfaceMaterial(new THREE.Color(v.room.wall_colour || "#2a2c33").getHex(),
      { finish: (WALL_FINISH[v.room.wall] || WALL_FINISH.plaster)[0], sheen: (WALL_FINISH[v.room.wall] || WALL_FINISH.plaster)[1] }),
    ceiling: surfaceMaterial(0x24262b, { side: THREE.DoubleSide, finish: "plaster" }),
    roof: surfaceMaterial(0x15171b, { side: THREE.DoubleSide, finish: "plaster" }),
    deck: surfaceMaterial(new THREE.Color((v.stage && v.stage.colour) || "#26272c").getHex(), { grid: 0.12, sheen: 0.6, finish: "deck" }),
    skirt: surfaceMaterial(0x17181c, { finish: "cloth" }),
    plain: surfaceMaterial(0x2e3036, { finish: "plaster" }),
    dark: surfaceMaterial(0x121316, { sheen: 0.1 }),
    booth: surfaceMaterial(0x141518, { sheen: 0.2 }),
    slat: surfaceMaterial(0x35332f, { sheen: 0.15, finish: "grain" }),
    panel: surfaceMaterial(0x33251a, { sheen: 0.1, finish: "grain" }),
    counter: surfaceMaterial(0x1b1917, { sheen: 0.9, finish: "grain" }),
    gear: surfaceMaterial(0x101114, { sheen: 0.4 }),
    glow: new THREE.MeshBasicMaterial({ color: 0x2c7fae, toneMapped: false }),   // the players' little screens
    cab: surfaceMaterial(0x26272b, { sheen: 0.12 }),
    grille: surfaceMaterial(0x232429, { finish: "mesh" }),
    wood: surfaceMaterial(0x5a4430, { sheen: 0.15, finish: "grain" }),
    screen: surfaceMaterial(0x0b0c10, { sheen: 1 }),
    fabric: surfaceMaterial(0x4a2a55, { sheen: 0.15, finish: "cloth" }),         // VIP velvet
    leather: surfaceMaterial(0x211a18, { sheen: 0.35 }),
    leaf: surfaceMaterial(0x2f5a34, { sheen: 0.2, side: THREE.DoubleSide }),
    leaf2: surfaceMaterial(0x3f7340, { sheen: 0.2, side: THREE.DoubleSide }),
    stem: surfaceMaterial(0x3b4a2a),
    pot: surfaceMaterial(0x2a2b2f, { finish: "plaster", side: THREE.DoubleSide }),
    rope: surfaceMaterial(0x8e1b2b, { sheen: 0.2, finish: "cloth" }),
    brass: new THREE.MeshStandardMaterial({ color: 0xc9a24a, roughness: 0.3, metalness: 0.9, envMapIntensity: 0.5 }),
    steel, black,
    chain: new THREE.MeshStandardMaterial({ color: 0x1a1b1e, roughness: 0.6, metalness: 0.6, envMapIntensity: 0.15 }),
    edge: new THREE.LineBasicMaterial({ color: 0x5b6475, transparent: true, opacity: 0.55, toneMapped: false }),
  };
}

// ---------------------------------------------------------------------------
// rigging
// ---------------------------------------------------------------------------
const PICK_HULL = new THREE.MeshBasicMaterial({ visible: false });

function buildRig(r, M, room, hoisted) {
  const a = new THREE.Vector3(...r.a), b = new THREE.Vector3(...r.b);
  const g = new THREE.Group();
  g.userData = { venueId: r.id, venueKind: r.kind };
  const vertical = Math.abs(b.y - a.y) > Math.max(Math.abs(b.x - a.x), Math.abs(b.z - a.z));
  const parts = [];
  const dark = [];
  const bent = !!r.bend && ["truss", "pipe", "ladder"].includes(r.kind);
  if (bent) {
    // a curved piece: one smooth lattice (or bar) along the curve
    const pts = curveSamples(r, r.kind === "pipe" ? 0.25 : Math.max(0.2, r.size));
    if (r.kind === "pipe") for (let i = 0; i + 1 < pts.length; i++) parts.push(rod(pts[i], pts[i + 1], Math.max(0.024, r.size / 2), 12));
    else parts.push(...latticeAlong(pts, r.kind === "ladder" ? r.size : r.size, false));
    if (hoisted && hoisted.has(r.id) && room.h - a.y > 0.6) {
      dark.push(rod(new THREE.Vector3(a.x, a.y + 0.5, a.z), new THREE.Vector3(a.x, room.h, a.z), 0.008, 4));
      dark.push(boxGeo(0.2, 0.28, 0.18, a.x, a.y + 0.36, a.z));
    }
    const m1 = merged(parts, M.steel), m2 = merged(dark, M.chain);
    if (m1) g.add(m1);
    if (m2) g.add(m2);
    for (let i = 0; i + 1 < pts.length; i++) {
      const hull = rod(pts[i], pts[i + 1], Math.max(0.15, (r.size || 0.3) * 0.6), 8);
      if (hull) g.add(new THREE.Mesh(hull, PICK_HULL));
    }
    g.traverse((o) => { if (o.isMesh) o.userData = { venueId: r.id, venueKind: r.kind, wireGeo: o.userData.wireGeo }; });
    return g;
  }
  if (r.kind === "truss" || r.kind === "tower") {
    parts.push(...trussGeo(a, b, r.size));
    if (vertical) {
      const lo = a.y < b.y ? a : b;
      dark.push(boxGeo(r.size * 2.2, 0.03, r.size * 2.2, lo.x, lo.y + 0.015, lo.z));
    } else {
      // flown: a chain hoist near each end and one every ~4 m
      const top = room.h;
      const picks = Math.max(2, Math.round(a.distanceTo(b) / 4) + 1);
      for (let i = 0; i < picks; i++) {
        const t = picks === 1 ? 0.5 : 0.06 + 0.88 * (i / (picks - 1));
        const p = new THREE.Vector3().lerpVectors(a, b, t);
        if (top - p.y > 0.6) {
          dark.push(rod(new THREE.Vector3(p.x, p.y + 0.5, p.z), new THREE.Vector3(p.x, top, p.z), 0.008, 4));
          dark.push(boxGeo(0.2, 0.28, 0.18, p.x, p.y + 0.36, p.z));
        }
      }
    }
  } else if (r.kind === "ladder") {
    const n = new THREE.Vector3(1, 0, 0).multiplyScalar(r.size / 2);
    parts.push(rod(a.clone().add(n), b.clone().add(n), 0.022));
    parts.push(rod(a.clone().sub(n), b.clone().sub(n), 0.022));
    const rungs = Math.max(2, Math.round(a.distanceTo(b) / 0.3));
    for (let i = 0; i <= rungs; i++) {
      const p = new THREE.Vector3().lerpVectors(a, b, i / rungs);
      parts.push(rod(p.clone().add(n), p.clone().sub(n), 0.012, 6));
    }
  } else if (r.kind === "pipe") {
    parts.push(rod(a, b, Math.max(0.024, r.size / 2), 12));
    const top = room.h;
    for (const t of [0.08, 0.92]) {
      const p = new THREE.Vector3().lerpVectors(a, b, t);
      if (top - p.y > 0.1) dark.push(rod(new THREE.Vector3(p.x, p.y, p.z), new THREE.Vector3(p.x, top, p.z), 0.006, 4));
    }
  } else if (r.kind === "stand") {
    const lo = a.y < b.y ? a : b, hi = a.y < b.y ? b : a;
    parts.push(rod(lo, hi, 0.022, 10));
    for (let k = 0; k < 3; k++) {
      const ang = k * (Math.PI * 2 / 3);
      const foot = new THREE.Vector3(lo.x + Math.cos(ang) * 0.55, lo.y, lo.z + Math.sin(ang) * 0.55);
      dark.push(rod(new THREE.Vector3(lo.x, lo.y + 0.5, lo.z), foot, 0.014, 6));
    }
    parts.push(rod(new THREE.Vector3(hi.x - 0.45, hi.y, hi.z), new THREE.Vector3(hi.x + 0.45, hi.y, hi.z), 0.02, 8));
  } else if (r.kind === "base") {
    dark.push(boxGeo(r.size, 0.025, r.size, a.x, a.y + 0.0125, a.z));
  }
  const m1 = merged(parts, M.steel);
  const m2 = merged(dark, M.chain);
  if (m1) g.add(m1);
  if (m2) g.add(m2);
  // a truss is open lattice: a click between its rods would miss it, so an
  // unseen solid hull along it takes the clicks
  if (r.kind !== "base") {
    const hull = rod(a, b, Math.max(0.15, (r.size || 0.3) * 0.6), 8);
    if (hull) g.add(new THREE.Mesh(hull, PICK_HULL));
  }
  g.traverse((o) => { if (o.isMesh) o.userData = { venueId: r.id, venueKind: r.kind, wireGeo: o.userData.wireGeo }; });
  return g;
}

// ---------------------------------------------------------------------------
// objects
// ---------------------------------------------------------------------------
// An LED screen's face: a live canvas (the rig's colours, drawn by the
// stage each frame - a pixel-map mirror) or a clip / picture by URL.  Unlit:
// a screen makes its own light.
// Live video from the network ("ndi:<source>", the desktop app) comes
// through web/js/ndi.js.
// Clips and pictures uploaded to the desk ("clip:upload:<id>") come through
// a loader the app sets (it adds the access token); each is fetched once and
// kept across rebuilds of the room.
let mediaLoader = null;
const mediaUrls = new Map();
export function setScreenMediaLoader(fn) { mediaLoader = fn; }

/** A picture or clip's address: one kept on the desk ("upload:<id>") is
 *  fetched once (screens, the sky); a link is itself. */
export function mediaUrlFor(src) { return mediaUrl(src); }

function mediaUrl(src) {
  if (!src.startsWith("upload:")) return Promise.resolve(src);
  const id = src.slice(7);
  if (!mediaUrls.has(id)) {
    if (!mediaLoader) return Promise.reject(new Error("no loader"));
    const p = mediaLoader(id).then((blob) => URL.createObjectURL(blob));
    p.catch(() => mediaUrls.delete(id));
    mediaUrls.set(id, p);
  }
  return mediaUrls.get(id);
}

function screenMaterial(content, aspect) {
  const mat = new THREE.MeshBasicMaterial({ color: 0xffffff, toneMapped: false });
  if (content === "rig") {
    const canvas = document.createElement("canvas");
    canvas.width = 256;
    canvas.height = Math.max(32, Math.round(256 / Math.max(0.2, aspect)));
    const tex = new THREE.CanvasTexture(canvas);
    tex.colorSpace = THREE.SRGBColorSpace;
    mat.map = tex;
    mat.userData.canvas = canvas;
  } else if (content.startsWith("clip:")) {
    const video = document.createElement("video");
    Object.assign(video, { muted: true, loop: true, playsInline: true, crossOrigin: "anonymous" });
    mediaUrl(content.slice(5)).then((url) => {
      video.src = url;
      video.play().catch(() => { /* autoplay waits for a click on the page */ });
    }).catch(() => { /* not reachable: the screen stays dark */ });
    const tex = new THREE.VideoTexture(video);
    tex.colorSpace = THREE.SRGBColorSpace;
    mat.map = tex;
    mat.userData.video = video;
  } else if (content.startsWith("ndi:")) {
    // live video from the network (the desktop app): the source's picture,
    // new on the screen with each frame that comes
    const feed = ndiFeed(content.slice(4));
    const tex = new THREE.CanvasTexture(feed.canvas);
    tex.colorSpace = THREE.SRGBColorSpace;
    mat.map = tex;
    mat.userData.ndi = feed;
    let size = "";
    feed.onFrame(() => {
      // (the source's size known, or changed: a new texture that size - the
      // GPU's copy of the picture can't change size in place)
      const now = feed.canvas.width + "x" + feed.canvas.height;
      if (now !== size) { size = now; tex.dispose(); }
      tex.needsUpdate = true;
      // (the 3D rests when nothing moves: a new frame wakes it)
      if (mat.userData.wake) mat.userData.wake();
    });
  } else if (content.startsWith("image:")) {
    mediaUrl(content.slice(6)).then((url) => new THREE.TextureLoader().loadAsync(url)).then((tex) => {
      tex.colorSpace = THREE.SRGBColorSpace;
      mat.map = tex;
      mat.needsUpdate = true;
    }).catch(() => { /* a broken link: the screen stays white-ish */ });
  }
  return mat;
}

/** A curtain `w` x `h` with vertical folds `fold` m apart, `depth` deep. */
export function drapeGeo(w, h, fold, depth) {
  const n = Math.max(8, Math.min(1200, Math.ceil(w / fold * 10)));
  const geo = new THREE.PlaneGeometry(w, h, n, 1);
  const p = geo.attributes.position;
  for (let i = 0; i < p.count; i++) {
    const x = p.getX(i);
    // a soft sine, a little sharper towards the back of each fold
    const s = Math.sin((x + w / 2) / fold * Math.PI * 2);
    p.setZ(i, (depth / 2) * Math.sign(s) * Math.pow(Math.abs(s), 0.8));
  }
  geo.translate(0, h / 2, 0);
  geo.computeVertexNormals();
  return geo;
}

/** LED panels in a grid over `w` x `h`: the backs (boxes) and the faces
 *  (each mapped to its own part of the picture), merged. */
export function panelGeo(w, h, d, tile, gap) {
  const cols = Math.max(1, Math.floor((w + gap) / (tile + gap)));
  const rows = Math.max(1, Math.floor((h + gap) / (tile + gap)));
  const gw = cols * tile + (cols - 1) * gap, gh = rows * tile + (rows - 1) * gap;
  const backs = [], faces = [];
  for (let r = 0; r < rows; r++) {
    for (let c = 0; c < cols; c++) {
      const cx = -gw / 2 + tile / 2 + c * (tile + gap), cy = (h - gh) / 2 + tile / 2 + r * (tile + gap);
      backs.push(baked(new THREE.BoxGeometry(tile, tile, d), new THREE.Vector3(cx, cy, 0)));
      const f = new THREE.PlaneGeometry(tile * 0.94, tile * 0.94);
      const uv = f.attributes.uv;
      for (let i = 0; i < uv.count; i++) {
        // where this corner of the panel is on the whole grid, 0..1
        uv.setXY(i, (cx + (uv.getX(i) - 0.5) * tile * 0.94 + gw / 2) / gw, (cy - (h - gh) / 2 + (uv.getY(i) - 0.5) * tile * 0.94) / gh);
      }
      f.translate(cx, cy, d / 2 + 0.003);
      faces.push(f);
    }
  }
  return { backs: mergeGeometries(backs, false), faces: mergeGeometries(faces, false), cols, rows };
}

const CURVED = new Set(["bar_curve", "vip_booth", "half_table"]);

function buildObject(o, M) {
  const g = new THREE.Group();
  g.position.set(o.x, o.y || 0, o.z);
  g.rotation.y = -(o.rot || 0) * DEG;
  const add = (geo, mat) => { const m = new THREE.Mesh(geo, mat); g.add(m); return m; };
  const { w, d, h } = o;
  const custom = o.colour ? surfaceMaterial(new THREE.Color(o.colour).getHex()) : null;
  switch (o.kind) {
    case "projector": {
      // a video projector: a body, a lens on its front (+z), and what it
      // shows on a hidden face (the picture projectors.js throws; the same
      // sources as an LED screen).  The lens tips up by `tilt` degrees.
      const bw = Math.max(0.25, w), bh = Math.max(0.12, h), bd = Math.max(0.2, d);
      add(new THREE.BoxGeometry(bw, bh, bd).translate(0, bh / 2, 0), custom || M.black);
      const lensAt = new THREE.Vector3(bw * 0.22, bh * 0.5, bd / 2);
      const barrel = add(new THREE.CylinderGeometry(bh * 0.28, bh * 0.32, 0.08, 20).rotateX(Math.PI / 2)
        .translate(lensAt.x, lensAt.y, lensAt.z + 0.04), M.steel);
      barrel.userData.lens = true;
      const lens = new THREE.Object3D();
      lens.position.set(lensAt.x, lensAt.y, lensAt.z + 0.09);
      lens.rotation.x = -(o.tilt || 0) * DEG;
      lens.userData.projectorLens = true;
      g.add(lens);
      const content = o.content || "rig";
      const aspect = o.aspect || 16 / 9;
      const face = new THREE.Mesh(new THREE.PlaneGeometry(0.01, 0.01 / aspect), content === "off" ? M.screen : screenMaterial(content, aspect));
      face.visible = false;
      if (content !== "off") face.userData.screen = { content, aspect, projector: true };
      g.add(face);
      g.userData.projector = { o, lens, mat: face.material };
      break;
    }
    case "haze": {
      // where the haze is thicker: nothing to see in the room (the beams
      // show it), a faint dashed box while arranging, picked by its box
      g.add(new THREE.Mesh(new THREE.BoxGeometry(w, h, d).translate(0, h / 2, 0), PICK_HULL));
      const box = new THREE.LineSegments(new THREE.EdgesGeometry(new THREE.BoxGeometry(w, h, d).translate(0, h / 2, 0)),
        new THREE.LineDashedMaterial({ color: 0x9fb4c8, dashSize: 0.25, gapSize: 0.18, transparent: true, opacity: 0.6, toneMapped: false }));
      box.computeLineDistances();
      box.userData.editOnly = true;
      box.visible = false;
      g.add(box);
      break;
    }
    case "screen": {
      add(new THREE.BoxGeometry(w, h, Math.max(0.05, d)).translate(0, h / 2, 0), M.black);
      const content = o.content || "rig";
      const face = add(new THREE.PlaneGeometry(w * 0.96, h * 0.94).translate(0, h / 2, Math.max(0.05, d) / 2 + 0.003),
        content === "off" ? (custom || M.screen) : screenMaterial(content, w / h));
      if (content !== "off") face.userData.screen = { content, aspect: w / h };
      break;
    }
    case "drape": {
      // a pleated curtain: folds `fold` m apart, `d` deep, hung from a bar
      g.add(Object.assign(new THREE.Mesh(drapeGeo(w, h, o.fold || 0.4, Math.max(0.04, d)),
        surfaceMaterial(o.colour ? new THREE.Color(o.colour).getHex() : 0x6e7076, { side: THREE.DoubleSide, finish: "cloth" })), { userData: { drape: true } }));
      const bar = rod(new THREE.Vector3(-w / 2 - 0.1, h + 0.03, 0), new THREE.Vector3(w / 2 + 0.1, h + 0.03, 0), 0.024, 10);
      if (bar) add(bar, M.steel);
      break;
    }
    case "panels": {
      // LED panels in a grid, apart from each other: each shows its part of
      // the picture (the rig's colours, a clip, an image)
      const { backs, faces, cols, rows } = panelGeo(w, h, Math.max(0.05, d), o.tile || 0.5, o.gap ?? 0.15);
      if (backs) add(backs, M.black);
      const content = o.content || "rig";
      if (faces) {
        const face = add(faces, content === "off" ? (custom || M.screen) : screenMaterial(content, w / h));
        if (content !== "off") face.userData.screen = { content, aspect: w / h, cols, rows };
      }
      break;
    }
    case "mark": {
      const ring = new THREE.Mesh(new THREE.RingGeometry(0.2, 0.26, 32).rotateX(-Math.PI / 2).translate(0, 0.006, 0),
        new THREE.MeshBasicMaterial({ color: 0xfbbf24, toneMapped: false, transparent: true, opacity: 0.85 }));
      g.add(ring);
      break;
    }
    default: {                                         // the furniture (furniture.js), else a plain box
      const made = furnish(o, M, custom);
      if (made) g.add(...made);
      else add(new THREE.BoxGeometry(w, h, d).translate(0, h / 2, 0), custom || M.plain);
    }
  }
  g.traverse((m) => { if (m.isMesh) m.userData = { ...m.userData, venueId: o.id, venueKind: o.kind }; });
  g.userData = { ...g.userData, venueId: o.id, venueKind: o.kind };
  return g;
}

/** Solid boxes a beam stops on: the stage deck and the bigger objects. */
function blockers(v) {
  const out = [];
  const s = v.stage;
  if (s && s.height > 0.01) {
    const deck = new THREE.Box3(new THREE.Vector3(s.x - s.width / 2, 0, s.z), new THREE.Vector3(s.x + s.width / 2, s.height, s.z + s.depth));
    deck.kind = "stage";                         // (what a beam landing here lights back: hitDistance)
    out.push(deck);
  }
  for (const o of v.objects || []) {
    if (o.kind === "mark" || o.kind === "rope" || o.kind === "plant" || o.kind === "stool" || o.kind === "haze") continue;
    if (CURVED.has(o.kind)) {
      // round the circle's centre: its whole half-circle, however turned
      const R = o.w / 2;
      out.push(new THREE.Box3(new THREE.Vector3(o.x - R, o.y || 0, o.z - R), new THREE.Vector3(o.x + R, (o.y || 0) + o.h, o.z + R)));
      continue;
    }
    const y0 = o.kind === "balcony" ? o.y - 0.25 : o.y || 0;
    const y1 = o.kind === "balcony" ? o.y : (o.y || 0) + o.h;
    const r = Math.hypot(o.w, o.d) / 2;
    const rotated = Math.abs((o.rot || 0) % 180) > 1;
    const hw = rotated ? r : o.w / 2, hd = rotated ? r : o.d / 2;
    out.push(new THREE.Box3(new THREE.Vector3(o.x - hw, y0, o.z - hd), new THREE.Vector3(o.x + hw, y1, o.z + hd)));
  }
  return out;
}

// ---------------------------------------------------------------------------
// people: marks get a performer, zones get a crowd
// ---------------------------------------------------------------------------
function rng(seed) {
  let s = seed >>> 0 || 1;
  return () => { s ^= s << 13; s ^= s >>> 17; s ^= s << 5; return ((s >>> 0) % 100000) / 100000; };
}


/** Spots for people inside a polygon, about `perM2` per square metre. */
function scatter(points, perM2, rand, seated) {
  const xs = points.map((p) => p[0]), zs = points.map((p) => p[1]);
  const x0 = Math.min(...xs), x1 = Math.max(...xs), z0 = Math.min(...zs), z1 = Math.max(...zs);
  const inside = (x, z) => {
    let c = false;
    for (let i = 0, j = points.length - 1; i < points.length; j = i++) {
      const [xi, zi] = points[i], [xj, zj] = points[j];
      if ((zi > z) !== (zj > z) && x < (xj - xi) * (z - zi) / ((zj - zi) || 1e-9) + xi) c = !c;
    }
    return c;
  };
  const out = [];
  if (perM2 <= 0) return out;
  if (seated) {
    for (let z = z0 + 0.5; z < z1 - 0.2; z += 0.95) {
      for (let x = x0 + 0.4; x < x1 - 0.2; x += 0.6) {
        if (inside(x, z) && rand() < perM2 / 1.8) out.push([x, z]);
      }
    }
    return out;
  }
  const cell = 1 / Math.sqrt(perM2);
  for (let z = z0 + cell / 2; z < z1; z += cell) {
    for (let x = x0 + cell / 2; x < x1; x += cell) {
      const jx = x + (rand() - 0.5) * cell * 0.8, jz = z + (rand() - 0.5) * cell * 0.8;
      if (inside(jx, jz)) out.push([jx, jz]);
    }
  }
  return out;
}

const MAX_PEOPLE = 2500;
const ZONE_CROWD = { dancefloor: 2.2, standing: 2.0, seating: 1.5, bar: 1.2, vip: 1.0, foh: 0.3, dj: 0, backstage: 0, stage: 0 };

function buildCrowd(v, stageFront) {
  const crowd = v.crowd || {};
  const group = new THREE.Group();
  if (crowd.show === false) return group;
  const varied = crowd.style !== "simple";
  const rand = rng(1234567);
  const spots = DANCING.map(() => []);                // per pose
  const pose = (mix) => { let r = rand() * 100, i = 0; while (i < mix.length - 1 && (r -= mix[i]) > 0) i++; return i; };
  const seatedSpots = [];
  for (const z of v.zones || []) {
    const base = ZONE_CROWD[z.kind] ?? 1;
    const dens = (z.density >= 0 ? z.density : 0.5) * (crowd.density ?? 0.55) * 2 * base;
    const seated = z.kind === "seating";
    for (const [x, zz] of scatter(z.points, dens, rand, seated)) {
      const s = { x, z: zz, y: z.y || 0 };
      if (seated) seatedSpots.push(s);
      else spots[pose(z.kind === "dancefloor" ? DANCING : STANDING)].push(s);
    }
  }
  // a hall holds thousands: past MAX_PEOPLE thin every zone evenly (the
  // room still reads as full, the frame rate stays)
  const total = spots.reduce((a, l) => a + l.length, 0) + seatedSpots.length;
  if (total > MAX_PEOPLE) {
    const keep = MAX_PEOPLE / total;
    const thin = (l) => l.filter(() => rand() < keep);
    for (let i = 0; i < spots.length; i++) spots[i] = thin(spots[i]);
    seatedSpots.splice(0, seatedSpots.length, ...thin(seatedSpots));
  }
  const lookAt = new THREE.Vector3(0, 0, Math.max(0, stageFront - 2));
  const far = total > 260;                           // a big crowd in fewer points each
  const place = (list, geos, seated, seed) => {
    if (!list.length) return;
    const meshes = geos.map((g) => new THREE.InstancedMesh(g, crowdMaterial({ seed, plain: !varied, still: seated }), list.length));
    const m = new THREE.Matrix4(), q = new THREE.Quaternion(), sc = new THREE.Vector3(), p = new THREE.Vector3();
    const r2 = rng(99 + list.length + seed * 7);
    list.forEach((s, i) => {
      const height = 1.6 + (r2() + r2()) * 0.14;
      const yaw = Math.atan2(lookAt.x - s.x, lookAt.z - s.z) + (r2() - 0.5) * (seated ? 0.15 : 0.9);
      const broad = height * (0.95 + r2() * 0.12);
      m.compose(p.set(s.x, s.y, s.z), q.setFromAxisAngle(_up, yaw), sc.set(broad, height, broad));
      for (const mesh of meshes) mesh.setMatrixAt(i, m);
    });
    for (const mesh of meshes) {
      mesh.instanceMatrix.needsUpdate = true;
      mesh.frustumCulled = false;
      mesh.userData.crowd = true;
      group.add(mesh);
    }
  };
  spots.forEach((list, i) => place(list, [personGeo(i, far)], false, i + 1));
  place(seatedSpots, [personGeo(SEATED, far), chairGeo()], true, SEATED + 1);
  group.userData.count = spots.reduce((a, l) => a + l.length, 0) + seatedSpots.length;
  return group;
}

function buildPerformers(v) {
  const group = new THREE.Group();
  const marks = (v.objects || []).filter((o) => o.kind === "mark");
  if (!marks.length) return group;
  // one who stands behind a booth has their hands on the decks
  const atDecks = (o) => (v.objects || []).some((b) => b.kind === "dj_booth" && Math.hypot(b.x - o.x, b.z - o.z) < Math.max(b.w, b.d) / 2 + 0.6);
  for (const [pose, list] of [[AT_DECKS, marks.filter(atDecks)], [0, marks.filter((o) => !atDecks(o))]]) {
    if (!list.length) continue;
    const mesh = new THREE.InstancedMesh(personGeo(pose), crowdMaterial({ seed: 40 + pose, still: true, onStage: true }), list.length);
    const m = new THREE.Matrix4();
    list.forEach((o, i) => mesh.setMatrixAt(i, m.compose(new THREE.Vector3(o.x, o.y || 0, o.z), new THREE.Quaternion(), new THREE.Vector3(1.78, 1.78, 1.78))));
    mesh.userData.performer = true;
    group.add(mesh);
  }
  return group;
}

// ---------------------------------------------------------------------------
// zones: a tinted floor patch and an outline, shown while editing
// ---------------------------------------------------------------------------
export const ZONE_COLOURS = {
  dancefloor: 0xa855f7, standing: 0x3b82f6, seating: 0x22c55e, bar: 0xf59e0b,
  dj: 0xef4444, foh: 0x14b8a6, vip: 0xeab308, backstage: 0x64748b, stage: 0xf97316,
  keepout: 0xff2d2d,
};

function buildZones(v, only = null) {
  const group = new THREE.Group();
  for (const z of v.zones || []) {
    if (only && !only(z)) continue;
    const outline = zoneOutline(z, v.room);
    const shape = new THREE.Shape(outline.map(([x, zz]) => new THREE.Vector2(x, -zz)));
    const geo = new THREE.ShapeGeometry(shape);
    geo.rotateX(-Math.PI / 2);
    const col = ZONE_COLOURS[z.kind] ?? 0x94a3b8;
    const fill = new THREE.Mesh(geo, new THREE.MeshBasicMaterial({
      color: col, transparent: true, opacity: z.kind === "keepout" ? 0.28 : 0.13, depthWrite: false, toneMapped: false,
      polygonOffset: true, polygonOffsetFactor: -3,
    }));
    fill.position.y = (z.y || 0) + 0.012;
    fill.userData = { venueId: z.id, venueKind: z.kind, zone: true };
    const pts = outline.map(([x, zz]) => new THREE.Vector3(x, (z.y || 0) + 0.015, zz));
    pts.push(pts[0].clone());
    const line = new THREE.Line(new THREE.BufferGeometry().setFromPoints(pts),
      new THREE.LineBasicMaterial({ color: col, transparent: true, opacity: 0.8, toneMapped: false }));
    group.add(fill, line);
  }
  return group;
}

// ---------------------------------------------------------------------------
// the venue
// ---------------------------------------------------------------------------
/**
 * Build everything.  Returns the scene group plus what the stage needs
 * each frame: the room box, the planes and boxes a beam stops on, the walls
 * (for the cutaway) and handles for the editor.
 */
export function buildVenue(venueIn, fixtures, opts = {}) {
  const v = effectiveVenue(venueIn, fixtures);
  const R = roomBox(v);
  const M = mats(v);
  const group = new THREE.Group();
  const outdoor = v.room.ceiling === "none";
  const edgeParts = [];

  // floor: the room's own shape, plus a wide apron outside it so the
  // cutaway view has ground under it
  const outline = outlineOf(v);
  const floor = new THREE.Mesh(polygonGeo(outline, 0), M.floor);
  floor.userData = { venueKind: "floor" };
  group.add(floor);
  // (outdoors on grass, the same grass on: no edge round the field)
  const apron = new THREE.Mesh(new THREE.PlaneGeometry(R.w + 60, R.d + 60),
    surfaceMaterial(outdoor ? (v.room.floor === "grass" ? FLOOR_COLOURS.grass : 0x1d2618) : 0x0b0c0f, { finish: outdoor ? "grass" : "concrete" }));
  apron.rotation.x = -Math.PI / 2;
  apron.position.set(R.cx, -0.01, R.z0 + R.d / 2);
  apron.userData.wireBare = true;                 // no outline in the line drawings
  group.add(apron);

  // walls: one per edge of the outline, each knowing which way is out
  const walls = [];
  const segments = [];
  for (let i = 0; i < outline.length; i++) {
    const [ax, az] = outline[i], [bx, bz] = outline[(i + 1) % outline.length];
    const len = Math.hypot(bx - ax, bz - az);
    if (len < 0.05) continue;
    const mx = (ax + bx) / 2, mz = (az + bz) / 2;
    let nx = (bz - az) / len, nz = -(bx - ax) / len;          // a perpendicular
    if (inPolygon(mx + nx * 0.05, mz + nz * 0.05, outline)) { nx = -nx; nz = -nz; }
    edgeParts.push(ax, 0.01, az, bx, 0.01, bz);
    if (outdoor) continue;
    edgeParts.push(ax, R.h, az, bx, R.h, bz, ax, 0, az, ax, R.h, az);
    const mesh = new THREE.Mesh(wallGeo(len, R.h), M.wall);
    mesh.position.set(mx, R.h / 2, mz);
    mesh.rotation.y = Math.atan2(-nx, -nz);                   // face into the room
    mesh.userData = { venueKind: "wall" };
    group.add(mesh);
    walls.push({ mesh, normal: new THREE.Vector3(nx, 0, nz), centre: mesh.position.clone() });
    segments.push({ ax, az, bx, bz, nx, nz, h: R.h });
  }

  // ceiling: flat, or an open roof structure of beams
  let ceiling = null;
  const areas = (v.room.areas || []).filter((a) => a.points && a.points.length >= 3 && Math.abs(a.height - R.h) > 0.02);
  const areaBoxes = [];
  if (v.room.ceiling === "flat") {
    // parts with a ceiling of their own are cut out of the room's and hung
    // at their height, with a drop (or a recess) round their edge
    ceiling = new THREE.Group();
    ceiling.add(new THREE.Mesh(polygonGeo(outline, R.h, true, areas.map((a) => a.points)), M.ceiling));
    for (const a of areas) {
      ceiling.add(new THREE.Mesh(polygonGeo(a.points, a.height, true), M.ceiling));
      const lo = Math.min(a.height, R.h), hi = Math.max(a.height, R.h);
      for (let i = 0; i < a.points.length; i++) {
        const [ax, az] = a.points[i], [bx, bz] = a.points[(i + 1) % a.points.length];
        const len = Math.hypot(bx - ax, bz - az);
        if (len < 0.05) continue;
        const drop = new THREE.Mesh(new THREE.PlaneGeometry(len, hi - lo), M.ceiling);
        drop.position.set((ax + bx) / 2, (lo + hi) / 2, (az + bz) / 2);
        drop.rotation.y = Math.atan2(-(bz - az), bx - ax);
        ceiling.add(drop);
        edgeParts.push(ax, a.height, az, bx, a.height, bz);
      }
      if (a.height < R.h) {
        const xs = a.points.map((q) => q[0]), zs = a.points.map((q) => q[1]);
        areaBoxes.push(new THREE.Box3(new THREE.Vector3(Math.min(...xs), a.height, Math.min(...zs)),
          new THREE.Vector3(Math.max(...xs), a.height + 0.05, Math.max(...zs))));
      }
    }
    group.add(ceiling);
  } else if (v.room.ceiling === "open") {
    const beams = [];
    for (let z = R.z0 + 2; z < R.z1; z += 4) {
      beams.push(boxGeo(R.w, 0.3, 0.15, R.cx, R.h + 0.15, z));
    }
    const roof = merged(beams, M.black);
    // the roof itself over the beams, dark (gone, with them, seen from above)
    ceiling = new THREE.Group();
    ceiling.add(new THREE.Mesh(polygonGeo(outline, R.h + 0.32, true), M.roof));
    if (roof) ceiling.add(roof);
    group.add(ceiling);
  }

  // the stage deck and its skirt
  const s = v.stage;
  let stageFront = 0;
  if (s) {
    stageFront = s.z + s.depth;
    const hgt = Math.max(0.005, s.height);
    const top = new THREE.Mesh(new THREE.PlaneGeometry(s.width, s.depth), M.deck);
    top.rotation.x = -Math.PI / 2;
    top.position.set(s.x, hgt + 0.002, s.z + s.depth / 2);
    top.userData = { venueKind: "stage", venueId: "stage" };
    group.add(top);
    if (s.height > 0.01) {
      const skirt = new THREE.Mesh(new THREE.BoxGeometry(s.width, s.height, s.depth).translate(s.x, s.height / 2, s.z + s.depth / 2), M.skirt);
      skirt.userData = { venueKind: "stage", venueId: "stage" };
      skirt.layers.enable(CASTER_LAYER);
      group.add(skirt);
    }
    const x0 = s.x - s.width / 2, x1 = s.x + s.width / 2, z0 = s.z, z1 = s.z + s.depth;
    for (const [ax, az, bx, bz] of [[x0, z0, x1, z0], [x1, z0, x1, z1], [x1, z1, x0, z1], [x0, z1, x0, z0]]) {
      edgeParts.push(ax, hgt + 0.01, az, bx, hgt + 0.01, bz);
    }
  }

  const edges = new THREE.LineSegments(new THREE.BufferGeometry().setAttribute("position",
    new THREE.Float32BufferAttribute(edgeParts, 3)), M.edge);
  group.add(edges);

  // rigging and objects, one sub-group each so the editor can pick them
  const items = new Map();
  const hoisted = hoistedCurves(v.rigging);
  for (const r of v.rigging || []) {
    const g = buildRig(r, M, R, hoisted);
    items.set(r.id, g);
    group.add(g);
  }
  const projectors = [];
  for (const o of v.objects || []) {
    const g = buildObject(o, M);
    if (o.kind !== "mark" && o.kind !== "haze") casts(g);
    if (g.userData.projector) projectors.push(g.userData.projector);
    items.set(o.id, g);
    group.add(g);
  }

  const zones = buildZones(v, (z) => z.kind !== "keepout");
  zones.visible = !!opts.zones;
  group.add(zones);
  // keep-out zones always show: where no beam goes (a wall, the DJ's eyes)
  group.add(buildZones(v, (z) => z.kind === "keepout"));

  const people = new THREE.Group();
  const crowd = casts(buildCrowd(v, stageFront));
  people.add(crowd, casts(buildPerformers(v)));
  people.visible = opts.people !== false;
  group.add(people);

  const planes = [{ n: new THREE.Vector3(0, 1, 0), c: 0 }];
  if (!outdoor && v.room.ceiling === "flat") planes.push({ n: new THREE.Vector3(0, -1, 0), c: -R.h });

  // the traced floor plan, laid on the floor
  let underlay = null;
  const u = v.underlay;
  if (u && u.id && opts.loadUnderlay) {
    const mat = new THREE.MeshBasicMaterial({ transparent: true, opacity: u.opacity ?? 0.6,
      depthWrite: false, toneMapped: false, polygonOffset: true, polygonOffsetFactor: -2 });
    underlay = new THREE.Mesh(new THREE.PlaneGeometry(1, 1), mat);
    underlay.rotation.x = -Math.PI / 2;
    underlay.rotation.z = -(u.rot || 0) * DEG;
    underlay.scale.set(u.width, u.width / (u.aspect || 1), 1);
    underlay.position.set(u.x, 0.006, u.z);
    underlay.visible = u.show !== false;
    underlay.userData = { venueKind: "underlay", venueId: "underlay" };
    underlay.renderOrder = 1;
    group.add(underlay);
    opts.loadUnderlay(u.id).then((blob) => new Promise((resolve, reject) => {
      const url = URL.createObjectURL(blob);
      new THREE.TextureLoader().load(url, (t) => { URL.revokeObjectURL(url); resolve(t); }, undefined, reject);
    })).then((tex) => {
      if (!tex) return;
      tex.colorSpace = THREE.SRGBColorSpace;
      tex.anisotropy = 4;
      mat.map = tex;
      mat.needsUpdate = true;
      if (opts.onChange) opts.onChange();
    }).catch(() => { /* the room still draws without its plan */ });
  }

  const screens = [];
  group.traverse((m) => { if (m.userData && m.userData.screen) screens.push(m); });
  for (const m of screens) if (m.material && m.material.userData.ndi) m.material.userData.wake = opts.onChange || null;
  // the colours a beam's pool sends back into the room (stage.js _bounce)
  const albedo = {
    floor: new THREE.Color(FLOOR_COLOURS[v.room.floor] ?? FLOOR_COLOURS.concrete),
    wall: new THREE.Color(v.room.wall_colour || "#2a2c33"),
    ceiling: new THREE.Color(0x24262b),
    stage: new THREE.Color((v.stage && v.stage.colour) || "#26272c"),
    box: new THREE.Color(0x2e3036),
  };
  // the floor mirrors the room (reflect.js) by how shiny it is
  const mirror = { sheen: FLOOR_SHEEN[v.room.floor] ?? 0.35, hide: [floor, apron] };
  return { group, floorMat: M.floor, venue: v, room: R, planes, segments, boxes: [...blockers(v), ...areaBoxes], walls, ceiling, zones, people,
    crowdCount: crowd.userData.count || 0, items, stageFront, underlay, outline, screens, albedo, mirror, projectors };
}

/** Let go of what a built room's screens play: NDI feeds stop, clips pause. */
export function releaseScreens(built) {
  for (const m of (built && built.screens) || []) {
    const u = m.material && m.material.userData;
    if (!u) continue;
    if (u.ndi) { u.ndi.release(); u.ndi = null; }
    if (u.video) { try { u.video.pause(); } catch (e) { /* gone */ } }
  }
}

/** Hide the walls between the camera and the room, and the ceiling from above. */
export function cutaway(built, cameraPos) {
  if (!built) return;
  for (const w of built.walls) {
    const out = w.normal.dot(new THREE.Vector3().subVectors(cameraPos, w.centre));
    w.mesh.visible = out < 0.3;
  }
  if (built.ceiling) built.ceiling.visible = cameraPos.y < built.room.h - 0.05;
}

const _box = new THREE.Vector3();

/** Distance along a ray to the first surface or solid it meets (capped).
 *  `out` (optional) learns what it was - kind ("floor", "ceiling", "wall",
 *  "stage", "box" or "" for nothing) and n, the surface's normal facing the
 *  ray - so the pool can light the room back in that surface's colour. */
export function hitDistance(planes, boxes, origin, dir, cap = 30, segments = null, out = null) {
  let best = cap;
  let kind = "", nx = 0, ny = 0, nz = 0;
  for (const w of segments || []) {
    const denom = w.nx * dir.x + w.nz * dir.z;             // heading out through it?
    if (denom <= 1e-4) continue;
    const t = ((w.ax - origin.x) * w.nx + (w.az - origin.z) * w.nz) / denom;
    if (t <= 0.02 || t >= best) continue;
    const hx = origin.x + dir.x * t, hz = origin.z + dir.z * t, hy = origin.y + dir.y * t;
    if (hy < 0 || hy > w.h) continue;
    const ex = w.bx - w.ax, ez = w.bz - w.az;
    const k = ((hx - w.ax) * ex + (hz - w.az) * ez) / (ex * ex + ez * ez);
    if (k >= -0.01 && k <= 1.01) { best = t; kind = "wall"; nx = -w.nx; ny = 0; nz = -w.nz; }
  }
  for (const p of planes) {
    const denom = p.n.dot(dir);
    if (denom >= -1e-4) continue;
    const t = (p.c - p.n.dot(origin)) / denom;
    if (t > 0.02 && t < best) { best = t; kind = p.n.y > 0 ? "floor" : "ceiling"; nx = p.n.x; ny = p.n.y; nz = p.n.z; }
  }
  const ray = new THREE.Ray(origin, dir);
  for (const b of boxes || []) {
    if (b.containsPoint(origin)) continue;
    const hit = ray.intersectBox(b, _box);
    if (hit) {
      const t = hit.distanceTo(origin);
      if (t > 0.02 && t < best) {
        best = t;
        kind = b.kind || "box";
        // the face it landed on: the side the point is nearest
        const faces = [[hit.x - b.min.x, -1, 0, 0], [b.max.x - hit.x, 1, 0, 0], [hit.y - b.min.y, 0, -1, 0],
          [b.max.y - hit.y, 0, 1, 0], [hit.z - b.min.z, 0, 0, -1], [b.max.z - hit.z, 0, 0, 1]];
        faces.sort((f1, f2) => Math.abs(f1[0]) - Math.abs(f2[0]));
        [, nx, ny, nz] = faces[0];
      }
    }
  }
  if (out) { out.kind = kind; if (out.n) out.n.set(nx, ny, nz); }
  return best;
}
