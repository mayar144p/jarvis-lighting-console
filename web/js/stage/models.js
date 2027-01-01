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
import { mergeGeometries } from "three/addons/utils/BufferGeometryUtils.js";
import { atmos, effectLight, followspot, laser, scanner, sfxBody } from "./modeleffects.js";
import { movingBar, movingSpot, movingWash, multiHead } from "./modelmovers.js";
import { housing, palette } from "./modelparts.js";
import { batten, blinder, fresnel, ledPar, panel, parCan, profile, strobe, tube } from "./modelstatics.js";


// Every model of a kind would otherwise be the same drawing: a stand-in
// varies by the light it stands in for (the same model always looks the
// same), and its size follows the number in its name (a Spot 160 is
// smaller than a Spot 475).
export const PLAIN = { size: 1, len: 1, shape: "round", ribs: 4, armW: 0.05, baseW: 1, baseH: 1, handles: true, displayRight: false, fins: 5, depth: 1 };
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
