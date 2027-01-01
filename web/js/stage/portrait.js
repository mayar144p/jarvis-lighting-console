// A light's own portrait: its 3D (the maker's when there is one, else the
// drawn stand-in) photographed once, like in a catalogue - three quarters
// from the front, its lens lit - for the pages that list lights
// (web/app/lights/lightpics.js asks for them and keeps them).
import * as THREE from "three";
import { RoomEnvironment } from "three/addons/environments/RoomEnvironment.js";
import { buildFixture } from "./models.js";
import { buildGdtf } from "./gdtf.js";
import { rendererOpts } from "./gpu.js";

const W = 480, H = 480;
let studio = null;

async function open() {
  const r = new THREE.WebGPURenderer(rendererOpts({ antialias: true, alpha: true }));
  r.setPixelRatio(1);
  r.setSize(W, H, false);
  r.outputColorSpace = THREE.SRGBColorSpace;
  r.toneMapping = THREE.ACESFilmicToneMapping;
  r.toneMappingExposure = 1.15;
  await r.init();
  r.setClearColor(0x000000, 0);
  const scene = new THREE.Scene();
  scene.environment = new THREE.PMREMGenerator(r).fromScene(new RoomEnvironment(), 0.04).texture;
  scene.environmentIntensity = 0.55;
  // a big soft light from the left, a cold edge from behind on the right:
  // black housings stand out from a dark page
  const light = (hex, power, x, y, z) => { const l = new THREE.DirectionalLight(hex, power); l.position.set(x, y, z); scene.add(l); };
  light(0xfff3e4, 2.6, -3, 3.5, 4);
  light(0xbcd2ff, 3.2, 4, 2.5, -3.5);
  light(0xffffff, 1.6, -4, 1, -3);
  scene.add(new THREE.HemisphereLight(0xdfe6f2, 0x2a2a30, 0.9));
  return { r, scene, cam: new THREE.PerspectiveCamera(22, W / H, 0.01, 60) };
}

/** A blob (webp) of this light, or null when no picture can be made. */
export async function portrait(body, family, def, fetchModel) {
  studio = studio || open().catch(() => null);
  const st = await studio;
  if (!st) return null;
  let sk = null;
  if (def && def.ok) {
    const s0 = buildFixture(body, family);
    sk = await buildGdtf(def, body, fetchModel, s0.housing, s0.lenses[0] || new THREE.MeshStandardMaterial()).catch(() => null);
  }
  sk = sk || buildFixture(body, family);
  const b = body || {}, moving = !!b.moving;
  if (sk.setHung) sk.setHung(false);
  if (sk.tilt) sk.tilt.rotation.x = moving ? 1.0 : 1.12;               // (its lens towards you, a little up)
  for (const m of sk.lenses || []) if (m.emissive) m.emissive.setRGB(1, 0.93, 0.8).multiplyScalar(1.6);
  for (const c of sk.cells || []) c.tilt.rotation.x = 0.85;           // (a multi-head light's, each)
  for (const c of sk.cells || []) if (c.lens && c.lens.emissive) c.lens.emissive.setRGB(1, 0.93, 0.8).multiplyScalar(1.6);
  if (sk.pixels) { sk.pixels.instanceColor.array.fill(1.15); sk.pixels.instanceColor.needsUpdate = true; }     // a bar's lamps
  const turn = new THREE.Group();
  turn.add(sk.root);
  const flat = new THREE.Box3().setFromObject(turn).getSize(new THREE.Vector3());
  turn.rotation.y = flat.x > flat.y * 3 ? -0.95 : -0.5;                      // (a long bar runs away from you: more of it fits)
  st.scene.add(turn);
  turn.updateMatrixWorld(true);
  const box = new THREE.Box3().setFromObject(turn), mid = box.getCenter(new THREE.Vector3());
  // the picture filled by the light itself, whatever its shape
  const dir = new THREE.Vector3(0, 0.2, 1).normalize();
  st.cam.position.copy(mid).addScaledVector(dir, 10); st.cam.lookAt(mid); st.cam.updateMatrixWorld(true);
  const right = new THREE.Vector3().setFromMatrixColumn(st.cam.matrixWorld, 0), up = new THREE.Vector3().setFromMatrixColumn(st.cam.matrixWorld, 1);
  // (measured on its own points: a box round it is much bigger than a turned light)
  let x0 = 9, x1 = -9, y0 = 9, y1 = -9, hz = 0;
  const v = new THREE.Vector3();
  turn.traverse((m) => {
    if (!m.isMesh || !m.visible || !m.geometry.attributes.position) return;
    const pos = m.geometry.attributes.position, step = Math.max(1, Math.floor(pos.count / 1500));
    for (let i = 0; i < pos.count; i += step) {
      v.fromBufferAttribute(pos, i).applyMatrix4(m.matrixWorld).sub(mid);
      const x = v.dot(right), y = v.dot(up);
      x0 = Math.min(x0, x); x1 = Math.max(x1, x); y0 = Math.min(y0, y); y1 = Math.max(y1, y); hz = Math.max(hz, v.dot(dir));
    }
  });
  mid.addScaledVector(right, (x0 + x1) / 2).addScaledVector(up, (y0 + y1) / 2);
  const hx = Math.max(0.01, (x1 - x0) / 2), hy = Math.max(0.01, (y1 - y0) / 2);
  const d = (Math.max(hx / (W / H), hy) * 1.06) / Math.tan(THREE.MathUtils.degToRad(st.cam.fov / 2)) + hz * 0.6;
  st.cam.position.copy(mid).addScaledVector(dir, d);
  st.cam.near = d / 50; st.cam.far = d * 4; st.cam.updateProjectionMatrix();
  try {
    await st.r.compileAsync(st.scene, st.cam);
    st.r.render(st.scene, st.cam);
    // (copied in the same breath: the canvas is empty again after the frame)
    const out = document.createElement("canvas");
    out.width = W; out.height = H;
    out.getContext("2d").drawImage(st.r.domElement, 0, 0);
    return await new Promise((ok) => out.toBlob(ok, "image/webp", 0.86));
  } catch (e) {
    return null;
  } finally { st.scene.remove(turn); }
}
