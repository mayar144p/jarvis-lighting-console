// A 3D model of the room (Arrange -> Draw -> 3D model of the room): a .glb /
// .gltf, .obj, .stl or COLLADA .dae (what SketchUp exports), read in the
// browser and shown around the rig.  Its surfaces are the desk's lit
// surface, each face drawn from both sides (a model's walls often face the wrong way), and in
// the flat views it is drawn as the room.
import * as THREE from "three";
import { surfaceMaterial } from "./materials.js";

const LOADERS = {
  glb: () => import("three/addons/loaders/GLTFLoader.js"),
  gltf: () => import("three/addons/loaders/GLTFLoader.js"),
  obj: () => import("three/addons/loaders/OBJLoader.js"),
  stl: () => import("three/addons/loaders/STLLoader.js"),
  dae: () => import("three/addons/loaders/ColladaLoader.js"),
};

/** The model as one Object3D, from its bytes. */
export async function parseShell(bytes, type) {
  const mod = await (LOADERS[type] || LOADERS.glb)();
  let obj;
  if (type === "glb" || type === "gltf") {
    const got = await new mod.GLTFLoader().parseAsync(type === "gltf" ? new TextDecoder().decode(bytes) : bytes, "");
    obj = got.scene;
  } else if (type === "obj") {
    obj = new mod.OBJLoader().parse(new TextDecoder().decode(bytes));
  } else if (type === "stl") {
    const geo = new mod.STLLoader().parse(bytes);
    geo.computeVertexNormals();
    obj = new THREE.Mesh(geo, new THREE.MeshStandardMaterial({ color: 0x8a8d93 }));
  } else {
    // (COLLADA brings its own units and which way is up)
    obj = new mod.ColladaLoader().parse(new TextDecoder().decode(bytes), "").scene;
  }
  plain(obj);
  return obj;
}

/** Every surface a plain material the renderer takes, both sides drawn. */
function plain(root) {
  root.traverse((o) => {
    if (o.isLight || o.isCamera) { o.visible = false; return; }
    if (!o.isMesh) return;
    const list = Array.isArray(o.material) ? o.material : [o.material];
    // the desk's own beam-lit surface (materials.js): the house light and
    // every beam land on the model as on the walls drawn here.  It takes one
    // colour, so a textured face becomes a neutral grey.
    // Its colours as dark as a painted club's walls (the desk's own are
    // #3a3d45): a white model would glow under the house light.
    // (front faces only: the beam-lit surface goes wrong drawn two-sided,
    // so each face is drawn twice instead, the second turned round)
    const made = list.map((m) => surfaceMaterial(m && m.map ? 0x404246 : wallLike(m && m.color)));
    for (const m of list) if (m && m.dispose) m.dispose();
    o.material = made[0];                       // (one material: the groups are gone with the second side)
    if (!o.geometry.attributes.normal) o.geometry.computeVertexNormals();
    const old = o.geometry;
    o.geometry = twoSided(old);
    old.dispose();
    o.castShadow = false;
    o.receiveShadow = true;
    o.userData.venueKind = "room";              // (the flat views draw it as the room: wire.js)
  });
}

/** The geometry with every triangle also the other way round (normal
 *  turned): a model's walls show from inside and out. */
function twoSided(g) {
  const src = g.index ? g.toNonIndexed() : g;
  const P = src.attributes.position, N = src.attributes.normal;
  const n = P.count - (P.count % 3);
  const pos = new Float32Array(n * 6), nor = new Float32Array(n * 6);
  for (let i = 0; i < n; i++) {
    pos.set([P.getX(i), P.getY(i), P.getZ(i)], i * 3);
    nor.set([N.getX(i), N.getY(i), N.getZ(i)], i * 3);
    // the back: vertices 0, 2, 1 of each triangle
    const j = i - (i % 3) + [0, 2, 1][i % 3];
    pos.set([P.getX(j), P.getY(j), P.getZ(j)], (n + i) * 3);
    nor.set([-N.getX(j), -N.getY(j), -N.getZ(j)], (n + i) * 3);
  }
  const out = new THREE.BufferGeometry();
  out.setAttribute("position", new THREE.BufferAttribute(pos, 3));
  out.setAttribute("normal", new THREE.BufferAttribute(nor, 3));
  if (src !== g) src.dispose();
  return out;
}

const _hsl = {};
function wallLike(colour) {
  const c = colour ? colour.clone() : new THREE.Color(0xbfc2c8);
  c.getHSL(_hsl, THREE.SRGBColorSpace);         // (as the eye sees it, not in linear light)
  c.setHSL(_hsl.h, Math.min(_hsl.s, 0.5), Math.min(_hsl.l, 0.26), THREE.SRGBColorSpace);
  return c.getHex();
}

/** Place the model: where, turned, scaled, stood up (Z-up files), how solid. */
export function placeShell(holder, inner, s) {
  holder.position.set(s.x || 0, s.y || 0, s.z || 0);
  holder.rotation.set(0, -(s.rot || 0) * Math.PI / 180, 0);
  holder.scale.setScalar(s.scale || 1);
  inner.rotation.set(s.upright ? -Math.PI / 2 : 0, 0, 0);
  const op = s.opacity ?? 1;
  inner.traverse((o) => {
    if (!o.isMesh) return;
    for (const m of Array.isArray(o.material) ? o.material : [o.material]) {
      if (m.transparent !== op < 1) m.needsUpdate = true;      // (a new shader: blended or not)
      m.transparent = op < 1;
      m.opacity = op;
      m.depthWrite = op >= 1;
    }
  });
}

/** The model's box in metres as placed now (for fitting the room to it). */
export function shellBox(holder) {
  holder.updateMatrixWorld(true);
  return new THREE.Box3().setFromObject(holder);
}

/** A guess at an OBJ / STL file's units from its size (a room is a few
 *  metres to a hundred or two; glTF is metres and COLLADA says its own). */
export function guessScale(box, type) {
  if (type !== "obj" && type !== "stl") return 1;
  const size = box.getSize(new THREE.Vector3());
  const big = Math.max(size.x, size.y, size.z);
  if (!(big > 0)) return 1;
  // the first unit that makes it a room between 3 and 120 m: metres,
  // centimetres, millimetres, inches (the settings show the size to check)
  for (const u of [1, 0.01, 0.001, 0.0254]) if (big * u >= 3 && big * u <= 120) return u;
  return 1;
}
