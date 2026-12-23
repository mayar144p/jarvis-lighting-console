// The flat views (Plan / Front / Side) are drawings in black and
// white, in the desk's own greys, as on a pro visualiser's plot: every solid swaps its surface for
// a flat fill in its own grey (the room darkest, rigging and objects
// darker, the lights a solid mid grey) and gets its edges drawn as lines
// (the room's faint, the rigging's grey, the lights' white).  The lines
// are children of the mesh, so a moving head's lines move with it.
// A truss is drawn as its centre lines - chords and lacing, one line
// each - not as the outline of every tube, which read as noise.
import * as THREE from "three";

const line = (c) => new THREE.LineBasicMaterial({ color: c, toneMapped: false });
const fill = (c) => new THREE.MeshBasicMaterial({
  color: c, toneMapped: false,
  // pushed back a hair, so its own edges are never hidden by it
  polygonOffset: true, polygonOffsetFactor: 1, polygonOffsetUnits: 1,
});

export const WIRE_BG = 0x0c0c0d;
export const WIRE = line(0xeceae4);            // the lights
export const WIRE_RIG = line(0xa9a7a1);        // truss, pipes, objects
export const WIRE_ROOM = line(0x4a4c50);       // walls, floor, stage edges
export const WIRE_SEL = line(0x4fd0ee);        // selected lights
export const FILL = fill(0x3a3d41);
export const FILL_RIG = fill(0x1b1c1e);
export const FILL_ROOM = fill(0x141516);
export const FILL_SEL = fill(0x10404b);
const FILL_BG = fill(WIRE_BG);
// a lattice drawn as its centre lines has no fill: its tubes would hide them
const NO_FILL = new THREE.MeshBasicMaterial({ visible: false });
// the floor grid: a line every metre, a brighter one every five
export const GRID = new THREE.LineBasicMaterial({ color: 0x1c1d1f, toneMapped: false, depthWrite: false });
export const GRID_MAJOR = new THREE.LineBasicMaterial({ color: 0x2b2d30, toneMapped: false, depthWrite: false });

const FILL_OF = new Map([[WIRE, FILL], [WIRE_RIG, FILL_RIG], [WIRE_ROOM, FILL_ROOM], [WIRE_SEL, FILL_SEL]]);

function invisible(m) {
  if (Array.isArray(m)) return m.every(invisible);
  return !m || m.visible === false;
}

// a shape's edges, worked out once however many lights share it (a light
// without its fins and vents: models.js wireFrom)
const EDGES = new WeakMap();
function edgesOf(geo) {
  if (!EDGES.has(geo)) EDGES.set(geo, new THREE.EdgesGeometry(geo, 28));
  return EDGES.get(geo);
}

/** Turn a part of the scene into a line drawing (on) or back (off).
 *  `mat` is the line colour for this part (its fill goes with it). */
export function wireUp(root, on, mat = WIRE) {
  const meshes = [];
  root.traverse((o) => { if (o.isMesh && !o.isSprite) meshes.push(o); });
  const surface = FILL_OF.get(mat) || FILL;
  for (const o of meshes) {
    const ud = o.userData;
    if (on) {
      if (ud.wireOrig !== undefined) continue;                 // already drawn as lines
      if (invisible(o.material) || ud.wireSkip) continue;      // click volumes, rings
      if (ud.venueKind === "underlay") continue;               // a traced floor plan stays a picture
      ud.wireOrig = o.material;
      // a crowd of thousands, a floor plan, the ground round the room:
      // hidden, no lines
      if (o.isInstancedMesh || ud.wireBare || ud.crowd || ud.performer || ud.venueKind === "underlay") {
        o.material = ud.crowd || ud.performer ? FILL_RIG : o.isInstancedMesh ? surface : FILL_BG;
        continue;
      }
      // the room's own surfaces in the room's colours, whatever part asks
      const own = ud.venueKind && ROOM_KINDS.has(ud.venueKind) ? WIRE_ROOM : mat;
      o.material = ud.wireGeo ? NO_FILL : FILL_OF.get(own) || surface;
      if (!ud.wireLines) {
        const geo = ud.wireGeo || edgesOf(ud.wireFrom || o.geometry);
        const lines = new THREE.LineSegments(geo, own);
        lines.userData.wireOf = true;
        lines.raycast = () => {};                               // never picked
        ud.wireLines = lines;
        o.add(lines);
      }
      ud.wireLines.material = own;
      ud.wireLines.visible = true;
    } else {
      if (ud.wireOrig === undefined) continue;
      o.material = ud.wireOrig;
      delete ud.wireOrig;
      if (ud.wireLines) ud.wireLines.visible = false;
    }
  }
}

// the room itself: drawn faint, whatever it sits under
const ROOM_KINDS = new Set(["floor", "wall", "ceiling", "room", "ground"]);

/** The colour of one part's lines and fill (selected lights in the accent). */
export function wireTint(root, mat) {
  const surface = FILL_OF.get(mat) || FILL;
  root.traverse((o) => {
    const ud = o.userData;
    if (!ud || !ud.wireLines) return;
    if (ud.venueKind && ROOM_KINDS.has(ud.venueKind)) return;
    ud.wireLines.material = mat;
    if (ud.wireOrig !== undefined && !ud.wireGeo) o.material = surface;
  });
}

/** Centre lines for a merged lattice: each rod one line from end to end,
 *  each box its own edges (venue.js keeps the rods' ends). */
export function centreLines(parts) {
  const pts = [];
  for (const g of parts) {
    const ax = g.userData && g.userData.axis;
    if (ax) { pts.push(...ax); continue; }
    const e = new THREE.EdgesGeometry(g, 28);
    pts.push(...e.attributes.position.array);
    e.dispose();
  }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute("position", new THREE.BufferAttribute(new Float32Array(pts), 3));
  return geo;
}

/** A grid on a plane: `a` and `b` name the plane's two axes ("x", "y",
 *  "z"), `c` the third axis's value; it fills [a0, a1] x [b0, b1] with a
 *  line at every whole metre, every 5 m (and the centre line) brighter. */
export function gridLines(a, a0, a1, b, b0, b1, c) {
  const third = ["x", "y", "z"].find((k) => k !== a && k !== b);
  const minor = [], big = [];
  const P = new THREE.Vector3(), Q = new THREE.Vector3();
  const run = (u, u0, u1, v, v0, v1) => {
    for (let i = Math.ceil(u0 - 1e-6); i <= u1 + 1e-6; i++) {
      P.set(0, 0, 0); Q.set(0, 0, 0);
      P[u] = i; Q[u] = i; P[v] = v0; Q[v] = v1; P[third] = c; Q[third] = c;
      (i % 5 === 0 ? big : minor).push(P.x, P.y, P.z, Q.x, Q.y, Q.z);
    }
  };
  run(a, a0, a1, b, b0, b1);
  run(b, b0, b1, a, a0, a1);
  const g = new THREE.Group();
  for (const [arr, mat] of [[minor, GRID], [big, GRID_MAJOR]]) {
    const geo = new THREE.BufferGeometry();
    geo.setAttribute("position", new THREE.BufferAttribute(new Float32Array(arr), 3));
    const ls = new THREE.LineSegments(geo, mat);
    ls.raycast = () => {};
    ls.renderOrder = 1;                 // over the floor's fill (which it never hides)
    g.add(ls);
  }
  return g;
}

// The plot's colours for "colour the lights by type / universe": light
// enough to read on the dark, apart enough to tell apart.
export const PLOT_COLOURS = [0xe3c04a, 0x5aa3ee, 0x5ac98b, 0xe06ab4, 0xa88cf0, 0xd6792c, 0x3aa29a, 0xc9483f, 0x84b03d, 0xeceae4];
const _byColour = new Map();
/** The line material for one of PLOT_COLOURS (made once). */
export function plotLine(i) {
  const c = PLOT_COLOURS[((i % PLOT_COLOURS.length) + PLOT_COLOURS.length) % PLOT_COLOURS.length];
  if (!_byColour.has(c)) _byColour.set(c, line(c));
  return _byColour.get(c);
}
