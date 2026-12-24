// Procedural 3D fixtures: one builder per physical type, styled per brand.
//
// Every model follows one rig convention so the stage can drive any of
// them the same way:
//
//   root            the mounting point.  Floor-standing = identity; hung
//                   from a truss = flipped upside down by the stage.
//   └─ pan          rotates about local Y (a yoke's pan, or a bracket's
//                   aim for a static light)
//      └─ tilt      rotates about local X
//         └─ head   the lens faces local +Y; `emitters` sit on it
//
// So at pan 0 / tilt 0 every fixture shines straight "up" its own mount:
// up for a floor light, down for a hung one.  A GDTF model with real
// meshes replaces this for its heads (see gdtf.js); the interface is the
// same.
import * as THREE from "three";
import { lensLook } from "./lensglass.js";
import { domeGeo, lensSpots, loft, part, plate, slab } from "./shapes.js";
import { mergeGeometries } from "three/addons/utils/BufferGeometryUtils.js";

const FINISH = {
  gloss: { roughness: 0.28, metalness: 0.35 },
  satin: { roughness: 0.45, metalness: 0.3 },
  matte: { roughness: 0.72, metalness: 0.15 },
  metal: { roughness: 0.3, metalness: 0.85 },
};

const matCache = new Map();

function housing(style) {
  const key = "h" + style.body + style.finish;
  if (!matCache.has(key)) {
    const f = FINISH[style.finish] || FINISH.satin;
    matCache.set(key, new THREE.MeshStandardMaterial({
      color: new THREE.Color(style.body), roughness: f.roughness,
      metalness: f.metalness, envMapIntensity: 0.55,
    }));
  }
  return matCache.get(key);
}

function trim(style) {
  const key = "t" + style.accent;
  if (!matCache.has(key)) {
    matCache.set(key, new THREE.MeshStandardMaterial({
      color: new THREE.Color(style.accent), roughness: 0.4, metalness: 0.2,
      envMapIntensity: 0.4,
    }));
  }
  return matCache.get(key);
}

function steel() {
  if (!matCache.has("steel")) {
    matCache.set("steel", new THREE.MeshStandardMaterial({
      color: 0x2a2d33, roughness: 0.5, metalness: 0.7, envMapIntensity: 0.6,
    }));
  }
  return matCache.get("steel");
}

/** One shared material per finish that isn't the maker's own. */
function shared(key, opts) {
  if (!matCache.has(key)) matCache.set(key, new THREE.MeshStandardMaterial(opts));
  return matCache.get(key);
}
const rubber = () => shared("rubber", { color: 0x0b0c0e, roughness: 0.9, metalness: 0, envMapIntensity: 0.3 });
const gloss = () => shared("gloss", { color: 0x07080b, roughness: 0.12, metalness: 0.2, envMapIntensity: 0.8 });
const alloy = () => shared("alloy", { color: 0x9aa0a8, roughness: 0.38, metalness: 0.85, envMapIntensity: 0.7 });
const mirrorMat = () => shared("mirror", { color: 0xdfe4ea, roughness: 0.12, metalness: 1 });

// A light's menu screen: its own name over a few lines, as they all show.
const screens = new Map();
function screenMaterial(body) {
  const name = String(body.family || "").trim();
  if (screens.has(name)) return screens.get(name);
  const mat = new THREE.MeshBasicMaterial({ color: 0x2a5a78, toneMapped: false });
  if (typeof document !== "undefined") {
    const c = document.createElement("canvas");
    c.width = 192;
    c.height = 128;
    const g = c.getContext("2d");
    g.fillStyle = "#06141d";
    g.fillRect(0, 0, 192, 128);
    g.fillStyle = "#0f4a66";
    g.fillRect(0, 0, 192, 34);
    g.fillStyle = "#d9f3ff";
    g.font = '600 20px "Inter", "Segoe UI", system-ui, sans-serif';
    g.textBaseline = "middle";
    g.fillText(name.slice(0, 16), 10, 18, 172);
    for (let i = 0; i < 3; i++) {
      g.fillStyle = i ? "#2d6d8a" : "#7fd6ff";
      g.fillRect(12, 50 + i * 25, 62 + ((i * 37) % 40), 8);
      g.fillStyle = "#1c4a60";
      g.fillRect(150, 50 + i * 25, 28, 8);
    }
    mat.map = new THREE.CanvasTexture(c);
    mat.map.colorSpace = THREE.SRGBColorSpace;
    mat.color.setScalar(0.7);
  }
  screens.set(name, mat);
  return mat;
}

// The lens is per head: its emissive colour is the light it is putting out.
// Dark it is coated glass (an LED cell shows its die, a Fresnel its rings:
// lensglass.js), not a black hole; lit, brightest where the source is.
function lensMaterial(kind = "glass") {
  const look = lensLook(kind);
  return new THREE.MeshStandardMaterial({
    color: look.map ? 0xffffff : 0x05070a, map: look.map, roughness: 0.1, metalness: 0.15,
    emissive: new THREE.Color(0, 0, 0), emissiveIntensity: 1, emissiveMap: look.emissiveMap,
    envMapIntensity: 1.1,
  });
}

// One picture of every finish a light is made of - its housing, its trim,
// rubber, steel, black glass, alloy, mirror - so all its fixed parts are one
// mesh per moving part, not one per finish (a big rig has hundreds of lights).
const FINISHES = 8;
const palettes = new Map();
function palette(style) {
  const key = style.body + style.finish + style.accent;
  if (palettes.has(key)) return palettes.get(key);
  const mats = [housing(style), trim(style), rubber(), steel(), gloss(), alloy(), mirrorMat()];
  const col = new Uint8Array(FINISHES * 4), pbr = new Uint8Array(FINISHES * 4);
  const c = new THREE.Color();
  mats.forEach((m, i) => {
    c.copy(m.color).convertLinearToSRGB();
    col.set([c.r * 255, c.g * 255, c.b * 255, 255], i * 4);
    pbr.set([0, m.roughness * 255, m.metalness * 255, 255], i * 4);
  });
  const tex = (data, space) => {
    const t = new THREE.DataTexture(data, FINISHES, 1);
    if (space) t.colorSpace = space;
    t.needsUpdate = true;
    return t;
  };
  const rough = tex(pbr);
  const mat = new THREE.MeshStandardMaterial({ map: tex(col, THREE.SRGBColorSpace), roughnessMap: rough, metalnessMap: rough,
    roughness: 1, metalness: 1, envMapIntensity: 0.6 });
  const out = { mat, at: new Map(mats.map((m, i) => [m, (i + 0.5) / FINISHES])) };
  palettes.set(key, out);
  return out;
}

// ---------------------------------------------------------------------------
// brand plate: the manufacturer's name, in the brand's accent colour
// ---------------------------------------------------------------------------
const logoCache = new Map();

function logoTexture(text, colour) {
  const key = text + colour;
  if (logoCache.has(key)) return logoCache.get(key);
  const c = document.createElement("canvas");
  c.width = 512;
  c.height = 128;
  const g = c.getContext("2d");
  g.clearRect(0, 0, c.width, c.height);
  g.fillStyle = colour;
  let size = 92;
  g.font = `800 ${size}px "Inter", "Segoe UI", system-ui, sans-serif`;
  while (g.measureText(text).width > 480 && size > 30) {
    size -= 4;
    g.font = `800 ${size}px "Inter", "Segoe UI", system-ui, sans-serif`;
  }
  g.textAlign = "center";
  g.textBaseline = "middle";
  g.fillText(text, 256, 68);
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 4;
  logoCache.set(key, tex);
  return tex;
}

function logo(body, width, height) {
  const text = (body.brand === "generic" ? "" : body.brand_name || "").toUpperCase();
  if (!text) return null;
  const mat = new THREE.MeshBasicMaterial({
    map: logoTexture(text, body.style.accent), transparent: true,
    depthWrite: false, toneMapped: false,
    polygonOffset: true, polygonOffsetFactor: -2,
  });
  mat.color.setScalar(0.7);
  return new THREE.Mesh(new THREE.PlaneGeometry(width, height), mat);
}

// ---------------------------------------------------------------------------
// geometry helpers
// ---------------------------------------------------------------------------
function cyl(rTop, rBottom, h, mat, seg = 28) {
  return new THREE.Mesh(new THREE.CylinderGeometry(rTop, rBottom, h, seg), mat);
}

/** Put a mesh somewhere and into a group, in one line. */
function put(parent, mesh, x = 0, y = 0, z = 0) {
  mesh.position.set(x, y, z);
  parent.add(mesh);
  return mesh;
}

/** One big front lens at height y, glass that bulges a little. */
function bigLens(parent, y, r, lens, rise = r * 0.2) {
  return put(parent, new THREE.Mesh(domeGeo(r, 32, rise), lens), 0, y, 0);
}

/** Many copies of one small lens at [x, z] spots, one draw call. */
function lensArray(parent, geo, lens, spots, y) {
  const mesh = new THREE.InstancedMesh(geo, lens, spots.length);
  const m = new THREE.Matrix4();
  spots.forEach(([x, z], i) => { m.makeTranslation(x, y, z); mesh.setMatrixAt(i, m); });
  parent.add(mesh);
  return mesh;
}

/** How many lenses the name says ("7x40W", "18 x 10W"), or 0. */
function lensesInName(family) {
  const m = /(?:^|[^\d.])(\d{1,2})\s?x\s?\d+\s?-?w?\b/.exec(family || "");
  const n = m ? +m[1] : 0;
  return n >= 1 && n <= 61 ? n : 0;
}

/** A round LED face: black glass with its lenses in it. */
function lensFace(head, y, R, n, lens) {
  const face = new THREE.Mesh(new THREE.CircleGeometry(R * 1.03, 36), gloss());
  face.rotation.x = -Math.PI / 2;
  put(head, face, 0, y - 0.003, 0);
  if (!lens) return;
  if (n <= 1) { bigLens(head, y - 0.002, R * 0.92, lens); return; }
  const { cells, r } = lensSpots(n, R);
  // a honeycomb of six-sided lenses, tight as the real ones; fewer: round
  const geo = domeGeo(r, n >= 19 ? 6 : 16, r * 0.3);
  if (n >= 19) geo.rotateY(Math.PI / 6);
  lensArray(head, geo, lens, cells, y - 0.002);
}

/** Slats in a row down a face: the air has to get out somewhere. */
function vents(parent, x, y, z, w, n, step = 0.012, side = false) {
  for (let i = 0; i < n; i++) {
    parent.add(side ? part(0.004, step * 0.42, w, rubber(), x, y + i * step, z)
      : part(w, step * 0.42, 0.004, rubber(), x, y + i * step, z));
  }
}

/** Heat-sink fins standing round the back of a lamp. */
function finRing(parent, y, h, rIn, rOut, n) {
  const len = rOut - rIn, mid = (rOut + rIn) / 2;
  for (let i = 0; i < n; i++) {
    const a = (i / n) * Math.PI * 2;
    const f = part(len, h, 0.004, steel(), Math.cos(a) * mid, y, Math.sin(a) * mid);
    f.rotation.y = -a;
    parent.add(f);
  }
}

// ---------------------------------------------------------------------------
// the rig skeleton every builder fills in
// ---------------------------------------------------------------------------
function skeleton() {
  const root = new THREE.Group();
  const pan = new THREE.Group();
  const tilt = new THREE.Group();
  root.add(pan);
  pan.add(tilt);
  // `flips`: screens and name plates that turn the right way up when the
  // light hangs upside down; `clamps`: what holds it on its truss (hung only)
  return { root, pan, tilt, emitters: [], lenses: [], flips: [], clamps: null, height: 0.3, radius: 0.25 };
}

/** The hook clamps a hung light holds on with, over the truss's tube. */
function clamps(sk, xs, d = 0) {
  const g = new THREE.Group();
  for (const x of xs) {
    const hook = new THREE.Mesh(new THREE.TorusGeometry(0.034, 0.008, 6, 14, Math.PI * 1.35), alloy());
    hook.rotation.set(0, Math.PI / 2, 0);
    hook.rotation.z = Math.PI * 1.02;
    put(g, hook, x, -0.045, d);
    g.add(part(0.026, 0.02, 0.05, alloy(), x, -0.008, d));
    const bolt = cyl(0.006, 0.006, 0.05, steel(), 8);
    put(g, bolt, x, -0.03, d + 0.034);
  }
  g.visible = false;
  sk.clamps = g;
  sk.root.add(g);
}

// Every model of a kind would otherwise be the same drawing: a stand-in
// varies by the light it stands in for (the same model always looks the
// same), and its size follows the number in its name (a Spot 160 is
// smaller than a Spot 475).
const PLAIN = { size: 1, len: 1, shape: "round", ribs: 4, armW: 0.05, baseW: 1, baseH: 1, handles: true, displayRight: false, fins: 5, depth: 1 };
export function variantOf(family) {
  const f = String(family || "").toLowerCase().trim();
  if (!f) return PLAIN;
  let x = 2166136261;
  for (let i = 0; i < f.length; i++) x = Math.imul(x ^ f.charCodeAt(i), 16777619);
  x = (x >>> 0) || 1;
  const r = () => { x ^= x << 13; x >>>= 0; x ^= x >>> 17; x ^= x << 5; x >>>= 0; return x / 4294967296; };
  const nums = (f.match(/\d{2,4}/g) || []).map(Number).filter((n) => n >= 60 && n <= 2500);
  const spread = r();
  const size = nums.length ? Math.min(1.3, Math.max(0.82, 0.82 + Math.log2(Math.max(...nums) / 60) * 0.08)) : 0.9 + spread * 0.2;
  return {
    size, len: 0.88 + r() * 0.3, shape: ["round", "round", "square", "tapered"][Math.floor(r() * 4)],
    ribs: 2 + Math.floor(r() * 5), armW: 0.04 + r() * 0.025, baseW: 0.9 + r() * 0.25, baseH: 0.85 + r() * 0.35,
    handles: r() > 0.3, displayRight: r() > 0.5, fins: Math.floor(r() * 6), depth: 0.85 + r() * 0.4,
  };
}

function emitter(parent, y, radius, extra = {}) {
  const node = new THREE.Object3D();
  node.position.y = y;
  parent.add(node);
  return { node, radius, dir: new THREE.Vector3(0, 1, 0), ...extra };
}

/** The maker's name on a face; it turns over with a hung light. */
function namePlate(sk, parent, body, w, x, y, z, turn = 0) {
  const p = logo(body, w, w / 4);
  if (!p) return;
  p.rotation.y = turn;
  p.userData.wireBare = true;
  put(parent, p, x, y, z);
  sk.flips.push(p);
}

/** The menu screen of a light, in its black glass, with its keys. */
function menuPanel(sk, body, w, h, x, y, z) {
  const glass = part(w, h, 0.004, gloss(), x, y, z);
  sk.root.add(glass);
  const sw = Math.min(w * 0.5, h * 1.5);
  const screen = new THREE.Mesh(new THREE.PlaneGeometry(sw, h * 0.66), screenMaterial(body));
  const at = x - (w - sw) / 2 + h * 0.17;
  put(sk.root, screen, at, y, z + 0.0028);
  screen.userData.wireBare = true;
  sk.flips.push(screen);
  const kx = at + sw / 2 + (w - sw - h * 0.17) / 2;
  for (const [dx, dy] of [[0, 1], [0, -1], [-1, 0], [1, 0]]) {
    sk.root.add(part(h * 0.13, h * 0.13, 0.003, steel(), kx + dx * h * 0.2, y + dy * h * 0.2, z + 0.003));
  }
}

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
function movingSpot(body, variant) {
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
function multiHead(body, n) {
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

function movingWash(body, family = "") {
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

function movingBar(body) {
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

/** A static light's bracket: two slim arms on a foot, hand wheels at the
 *  pivots. */
function bracket(sk, body, halfW, axisH, clamp = true) {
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
function ledPar(body, family = "") {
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
function parCan(body) {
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

function profile(body) {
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

function fresnel(body) {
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
function cellGrid(sk, body, parent, w, d, cells, y, square, cellR = 1) {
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

function panel(body, w, d, cells, soft = false) {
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
function batten(body, family = "") {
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
function strobe(body, family = "") {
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
function pixelMesh(geo, n, place) {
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
function blinder(body, family = "") {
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

function tube(body) {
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

function laser(body) {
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

function followspot(body) {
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
function atmos(body, family = "") {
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
function sfxBody(body, kind) {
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
function scanner(body) {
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
function effectLight(body) {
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

const SOFT = /sky ?panel|\bs(30|60|120|360)\b|\barri\b|litepanel|gemini|soft ?light|kino|aputure|nova p\d|video light/;

const BUILDERS = {
  moving_spot: (b) => movingSpot(b, "spot"),
  moving_hybrid: (b) => movingSpot(b, "hybrid"),
  moving_beam: (b) => movingSpot(b, "beam"),
  moving_wash: (b, fam) => movingWash(b, fam),
  moving_bar: (b) => movingBar(b),
  par: ledPar,
  par_can: parCan,
  profile,
  fresnel,
  wash_panel: (b, fam) => panel(b, 0.42, 0.3, Math.max(12, b.cells || 24), SOFT.test(fam)),
  matrix: (b) => panel(b, 0.4, 0.4, (b.cells || 1) > 1 ? b.cells : 25),
  cyc: (b, fam) => panel(b, 0.36, 0.24, 8, SOFT.test(fam)),
  bar: batten,
  strobe: (b, fam) => strobe(b, fam),
  blinder,
  tube,
  laser,
  followspot,
  atmos,
  confetti: (b) => sfxBody(b, "confetti"),
  co2: (b) => sfxBody(b, "co2"),
  flame: (b) => sfxBody(b, "flame"),
  spark: (b) => sfxBody(b, "spark"),
  sfx: (b) => sfxBody(b, "sfx"),
  scanner,
  effect: effectLight,
  generic: (b) => ledPar(b, "cob"),
};

/** Several parts as one shape, each part's finish picked out of the palette. */
function join(list, pal) {
  return mergeGeometries(list.map((c) => {
    c.updateMatrix();
    const src = c.geometry.index ? c.geometry.toNonIndexed() : c.geometry;
    const out = new THREE.BufferGeometry();
    for (const k of ["position", "normal"]) out.setAttribute(k, src.attributes[k].clone());
    const uv = new Float32Array(src.attributes.position.count * 2).fill(0.5);
    for (let i = 0; i < uv.length; i += 2) uv[i] = pal.at.get(c.material);
    out.setAttribute("uv", new THREE.BufferAttribute(uv, 2));
    out.applyMatrix4(c.matrix);
    return out;
  }), false);
}

/**
 * Merge each group's plain child meshes into one, whatever they are made of
 * (palette): a moving head is a few draw calls instead of sixty.  Lenses
 * (their colour is the light), instanced LED cells, screens, name plates and
 * anything with children stay as they are, and so do the pan/tilt groups the
 * stage animates.  `kept` holds this model's merged shapes: twenty of the
 * same light share one set.
 */
function mergeStatic(sk, style, kept) {
  const pal = palette(style);
  const groups = [];
  sk.root.traverse((o) => { if (o.children.length) groups.push(o); });
  groups.forEach((g, at) => {
    const list = g.children.filter((c) => c.isMesh && !c.isInstancedMesh && !c.children.length && pal.at.has(c.material));
    if (!list.length) return;
    if (!kept[at]) {
      const main = list.filter((c) => !c.userData.fine);
      const all = join([...main, ...list.filter((c) => c.userData.fine)], pal);
      kept[at] = { all, lines: main.length && main.length < list.length ? join(main, pal) : all, bare: !main.length };
    }
    for (const c of list) g.remove(c);
    const m = new THREE.Mesh(kept[at].all, pal.mat);
    m.userData = kept[at].bare ? { wireBare: true } : { wireFrom: kept[at].lines };     // its line drawing: no fins, no vents
    g.add(m);
  });
  sk.housing = housing(style);                 // the plain housing, for a maker's own 3D without colours
}

const keptShapes = new Map();

/** Build the 3D model for one head from its physical description. */
export function buildFixture(body, family = "") {
  const plain = { body: "#26282c", accent: "#9aa4b2", finish: "matte" };
  const b = body ? { ...body, style: body.style || plain } : { type: "generic", style: plain, cells: 1 };
  const fam = family.toLowerCase();
  const make = b.heads > 1 && b.moving ? (bb) => multiHead(bb, b.heads) : (BUILDERS[b.type] || BUILDERS.generic);
  const sk = make({ ...b, v: variantOf(family), family: family.replace(/^\s*generic\s+/i, "") }, fam);
  const key = `${b.type}|${fam}|${b.cells}|${b.heads || 0}|${b.pans || 0}|${b.beams || 0}|${b.combo ? 1 : 0}`;
  if (!keptShapes.has(key)) keptShapes.set(key, []);
  mergeStatic(sk, b.style, keptShapes.get(key));
  sk.setHung = (hung) => {
    if (sk.clamps) sk.clamps.visible = hung;
    for (const m of sk.flips) m.rotation.z = hung ? Math.PI : 0;
  };
  return sk;
}
