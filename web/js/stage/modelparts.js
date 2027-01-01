// What every drawn light is made of: the metals and plastics, lenses, fins, clamps,
// name plates, the menu panel.

import * as THREE from "three";
import { lensLook } from "./lensglass.js";
import { domeGeo, lensSpots, part } from "./shapes.js";

const FINISH = {
  gloss: { roughness: 0.28, metalness: 0.35 },
  satin: { roughness: 0.45, metalness: 0.3 },
  matte: { roughness: 0.72, metalness: 0.15 },
  metal: { roughness: 0.3, metalness: 0.85 },
};

const matCache = new Map();

export function housing(style) {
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

export function trim(style) {
  const key = "t" + style.accent;
  if (!matCache.has(key)) {
    matCache.set(key, new THREE.MeshStandardMaterial({
      color: new THREE.Color(style.accent), roughness: 0.4, metalness: 0.2,
      envMapIntensity: 0.4,
    }));
  }
  return matCache.get(key);
}

export function steel() {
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

export const rubber = () => shared("rubber", { color: 0x0b0c0e, roughness: 0.9, metalness: 0, envMapIntensity: 0.3 });

export const gloss = () => shared("gloss", { color: 0x07080b, roughness: 0.12, metalness: 0.2, envMapIntensity: 0.8 });

export const alloy = () => shared("alloy", { color: 0x9aa0a8, roughness: 0.38, metalness: 0.85, envMapIntensity: 0.7 });

export const mirrorMat = () => shared("mirror", { color: 0xdfe4ea, roughness: 0.12, metalness: 1 });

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
export function lensMaterial(kind = "glass") {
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

export function palette(style) {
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
export function cyl(rTop, rBottom, h, mat, seg = 28) {
  return new THREE.Mesh(new THREE.CylinderGeometry(rTop, rBottom, h, seg), mat);
}

/** Put a mesh somewhere and into a group, in one line. */
export function put(parent, mesh, x = 0, y = 0, z = 0) {
  mesh.position.set(x, y, z);
  parent.add(mesh);
  return mesh;
}

/** One big front lens at height y, glass that bulges a little. */
export function bigLens(parent, y, r, lens, rise = r * 0.2) {
  return put(parent, new THREE.Mesh(domeGeo(r, 32, rise), lens), 0, y, 0);
}

/** Many copies of one small lens at [x, z] spots, one draw call. */
export function lensArray(parent, geo, lens, spots, y) {
  const mesh = new THREE.InstancedMesh(geo, lens, spots.length);
  const m = new THREE.Matrix4();
  spots.forEach(([x, z], i) => { m.makeTranslation(x, y, z); mesh.setMatrixAt(i, m); });
  parent.add(mesh);
  return mesh;
}

/** How many lenses the name says ("7x40W", "18 x 10W"), or 0. */
export function lensesInName(family) {
  const m = /(?:^|[^\d.])(\d{1,2})\s?x\s?\d+\s?-?w?\b/.exec(family || "");
  const n = m ? +m[1] : 0;
  return n >= 1 && n <= 61 ? n : 0;
}

/** A round LED face: black glass with its lenses in it. */
export function lensFace(head, y, R, n, lens) {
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
export function vents(parent, x, y, z, w, n, step = 0.012, side = false) {
  for (let i = 0; i < n; i++) {
    parent.add(side ? part(0.004, step * 0.42, w, rubber(), x, y + i * step, z)
      : part(w, step * 0.42, 0.004, rubber(), x, y + i * step, z));
  }
}

/** Heat-sink fins standing round the back of a lamp. */
export function finRing(parent, y, h, rIn, rOut, n) {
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
export function skeleton() {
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
export function clamps(sk, xs, d = 0) {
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

export function emitter(parent, y, radius, extra = {}) {
  const node = new THREE.Object3D();
  node.position.y = y;
  parent.add(node);
  return { node, radius, dir: new THREE.Vector3(0, 1, 0), ...extra };
}

/** The maker's name on a face; it turns over with a hung light. */
export function namePlate(sk, parent, body, w, x, y, z, turn = 0) {
  const p = logo(body, w, w / 4);
  if (!p) return;
  p.rotation.y = turn;
  p.userData.wireBare = true;
  put(parent, p, x, y, z);
  sk.flips.push(p);
}

/** The menu screen of a light, in its black glass, with its keys. */
export function menuPanel(sk, body, w, h, x, y, z) {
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
