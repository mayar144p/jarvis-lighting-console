// The room photographed once from where you want to see it (the audience, the
// DJ, from above), with the working lights on: what the Position tab is aimed
// on (web/app/aimroom.js).  With the picture comes its geometry - where a
// point of the room is on it, and what of the room is under a point of it -
// so beams can be drawn on it and spots picked, without a 3D view running.
import * as THREE from "three";
import { RoomEnvironment } from "three/addons/environments/RoomEnvironment.js";
import { buildVenue, cutaway, hitDistance, releaseScreens } from "./venue.js";
import { rendererOpts } from "./gpu.js";
import { litSurface } from "./materials.js";

let studio = null, line = Promise.resolve();

async function open() {
  const r = new THREE.WebGPURenderer(rendererOpts({ antialias: true, alpha: false }));
  r.setPixelRatio(1);
  r.outputColorSpace = THREE.SRGBColorSpace;
  r.toneMapping = THREE.ACESFilmicToneMapping;
  r.toneMappingExposure = 1.05;
  await r.init();
  const env = new THREE.PMREMGenerator(r).fromScene(new RoomEnvironment(), 0.04).texture;
  return { r, env };
}

// the camera placed so that all of `pts` is in the picture, filling it
function fit(cam, dir, pts) {
  const mid = new THREE.Box3().setFromPoints(pts).getCenter(new THREE.Vector3());
  const right = new THREE.Vector3(), up = new THREE.Vector3(), v = new THREE.Vector3();
  let d = 20;
  for (let i = 0; i < 24; i++) {
    cam.position.copy(mid).addScaledVector(dir, d);
    cam.lookAt(mid);
    cam.updateMatrixWorld(true);
    let x0 = 9, x1 = -9, y0 = 9, y1 = -9;
    for (const p of pts) { v.copy(p).project(cam); x0 = Math.min(x0, v.x); x1 = Math.max(x1, v.x); y0 = Math.min(y0, v.y); y1 = Math.max(y1, v.y); }
    right.setFromMatrixColumn(cam.matrixWorld, 0); up.setFromMatrixColumn(cam.matrixWorld, 1);
    const hh = d * Math.tan((cam.fov * Math.PI) / 360);
    mid.addScaledVector(right, ((x0 + x1) / 2) * hh * cam.aspect).addScaledVector(up, ((y0 + y1) / 2) * hh);
    d *= Math.max(0.6, Math.min(1.7, Math.max(x1 - x0, y1 - y0) / 1.9));
  }
}

/** A picture of the room, `w` x `h` pixels: {canvas, at([x, y, z]) -> [x, y,
 *  in front], pick(px, py) -> [x, y, z] | null, land(from, dir) -> {at, n}}.
 *  floor(px, py) -> [x, z] on the floor, whatever stands there.
 *  `view`: "audience", "dj", "high" (all of the floor, from up behind the
 *  audience) or "above" (`turn`: degrees, which way is up). */
export function photoRoom(venue, patch, { w, h, view = "audience", turn = 0, booth = null } = {}) {
  const job = line.then(() => shoot(venue, patch, { w, h, view, turn, booth }));
  line = job.catch(() => null);
  return job;
}

async function shoot(venue, patch, { w, h, view, turn, booth }) {
  studio = studio || open();
  const { r, env } = await studio;
  const auto = !venue || venue.auto || !(venue.room && venue.room.width);
  const built = buildVenue(auto ? null : venue, patch, { people: false });
  const lit = new Map();
  built.group.traverse((m) => {
    const was = m.material;
    if (!was || !was.uniforms || !was.uniforms.uAlbedo) return;
    if (!lit.has(was)) lit.set(was, litSurface(was));
    m.material = lit.get(was);
  });
  const scene = new THREE.Scene();
  scene.background = new THREE.Color(0x0d0e10);
  scene.environment = env;
  scene.environmentIntensity = 0.5;
  scene.add(new THREE.HemisphereLight(0xe8ecf4, 0x3a3b42, 1.5));
  const key = new THREE.DirectionalLight(0xfff2e2, 2.8);
  const R = built.room, mid = new THREE.Vector3(R.cx, 0, R.z0 + R.d / 2);
  key.position.set(R.cx - R.w * 0.6, R.h * 2.4, R.z0 + R.d * 0.9);
  key.target.position.copy(mid);
  scene.add(key, key.target, built.group);
  // from the audience a little raised, over the walls between; from the DJ the
  // other way; from above straight down
  const cam = new THREE.PerspectiveCamera(view === "above" ? 16 : 34, w / h, 0.1, 400);
  const a = (turn * Math.PI) / 180;
  let dir;
  if (view === "above") { dir = new THREE.Vector3(0, 1, 0); cam.up.set(Math.sin(a), 0, -Math.cos(a)); }
  else if (view === "dj" && booth) {
    const f = (booth.front * Math.PI) / 180;
    dir = new THREE.Vector3(-Math.sin(f), 0.62, -Math.cos(f)).normalize();
  } else dir = new THREE.Vector3(0, view === "high" ? 1.15 : 0.38, 1).normalize();
  // what is in the picture: the lights, the stage and every place that has a
  // name (all of the room when it has none, or from above)
  const pts = [], v3 = (x, y, z) => pts.push(new THREE.Vector3(x, y, z)), st = built.venue.stage;
  const zones = (built.venue.zones || []).filter((z) => z.kind !== "keepout" && (z.points || []).length);
  if (view !== "above" && view !== "high" && zones.length) for (const z of zones) for (const q of z.points) v3(q[0], 0, q[1]);
  else for (const [x, z] of built.outline) v3(x, 0, z);
  if (st) { v3(st.x - st.width / 2, st.height || 0, st.z); v3(st.x + st.width / 2, st.height || 0, st.z); }
  if (view !== "above" && view !== "high") for (const f of patch || []) if (typeof f.x === "number") pts.push(new THREE.Vector3(f.x, (+f.y || 0) + (view === "above" ? 0 : 1.1), +f.z || 0));
  fit(cam, dir, pts);
  cutaway(built, cam.position);
  if (built.ceiling) built.ceiling.visible = false;
  // (the thin lines of the ceiling's edge would cross the floor from up there)
  if (view === "high") built.group.traverse((o) => { if (o.isLineSegments) o.visible = false; });
  try {
    r.setSize(w, h, false);
    await r.compileAsync(scene, cam);
    r.render(scene, cam);
    const canvas = document.createElement("canvas");
    canvas.width = w; canvas.height = h;
    canvas.getContext("2d").drawImage(r.domElement, 0, 0);
    const vp = new THREE.Matrix4().multiplyMatrices(cam.projectionMatrix, cam.matrixWorldInverse), back = vp.clone().invert();
    const eye = cam.position.clone(), v = new THREE.Vector4(), o = new THREE.Vector3(), d = new THREE.Vector3(), out = { kind: "", n: new THREE.Vector3() };
    // (a spot on a wall that was cut away for the picture isn't one you can point at)
    const open = built.segments.filter((sg) => (eye.x - sg.ax) * sg.nx + (eye.z - sg.az) * sg.nz < 0.3);
    return {
      canvas, room: R,
      at(p) { v.set(p[0], p[1], p[2], 1).applyMatrix4(vp); return [(v.x / v.w + 1) / 2, (1 - v.y / v.w) / 2, v.w]; },
      pick(px, py) {
        d.set(px * 2 - 1, 1 - py * 2, 0.5).applyMatrix4(back).sub(eye).normalize();
        o.copy(eye);
        const t = hitDistance(built.planes.slice(0, 1), built.boxes, o, d, 300, open, out);
        if (!out.kind) return null;
        o.addScaledVector(d, t);
        return out.kind === "floor" && !inside(built.outline, o.x, o.z) ? null : [o.x, Math.max(0, o.y), o.z];
      },
      floor(px, py) {
        d.set(px * 2 - 1, 1 - py * 2, 0.5).applyMatrix4(back).sub(eye);
        if (d.y > -1e-6) return null;
        const t = -eye.y / d.y;
        return [eye.x + d.x * t, eye.z + d.z * t];
      },
      land(from, to) {
        o.set(from[0], from[1], from[2]); d.set(to[0], to[1], to[2]);
        const t = hitDistance(built.planes, built.boxes, o, d, 60, built.segments, out);
        return { at: [o.x + d.x * t, o.y + d.y * t, o.z + d.z * t], kind: out.kind, t };
      },
    };
  } finally {
    releaseScreens(built);
    built.group.traverse((m) => { if (m.geometry) m.geometry.dispose(); });
    for (const m of lit.values()) m.dispose();
    scene.clear();
  }
}

function inside(pts, x, z) {
  let on = false;
  for (let i = 0, j = pts.length - 1; i < pts.length; j = i++) {
    const [xi, zi] = pts[i], [xj, zj] = pts[j];
    if ((zi > z) !== (zj > z) && x < ((xj - xi) * (z - zi)) / (zj - zi) + xi) on = !on;
  }
  return on;
}
