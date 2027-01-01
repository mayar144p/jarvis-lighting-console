// The camera of the 3D view: the ready views, flying there, plan and side views,
// fitting the room, standing in it, walking and VR.  Part of Stage (stage.js).

import * as THREE from "three";
import { crowdWay, djFront } from "../djway.js";
import { DEG, UP } from "./look.js";
import { sideLabels } from "./plan.js";
import { VRWalk } from "./vr.js";

export class CameraPart {
  /** Where you'd stand to watch the show: the middle of the dance floor
   *  (or the standing zone), else a few metres in front of the stage. */
  standingSpot() {
    const v = (this.built && this.built.venue) || {};
    const zone = (v.zones || []).find((z) => z.kind === "dancefloor") || (v.zones || []).find((z) => z.kind === "standing");
    const R = this.room;
    if (zone && zone.points && zone.points.length) {
      return { x: zone.points.reduce((a, q) => a + q[0], 0) / zone.points.length,
        z: zone.points.reduce((a, q) => a + q[1], 0) / zone.points.length };
    }
    return { x: R.cx || 0, z: Math.min(R.z1 - 1, (this.stageFront || 0) + 4) };
  }

  /** Walk round the room in a VR headset (vr.js); `onEnd` when it ends.
   *  An Error with `.webgl`: this browser's VR needs the 3D on WebGL 2. */
  async enterVR(onEnd) {
    if (this.walking) this.walk(false);
    this.vr = this.vr || new VRWalk(this);
    return this.vr.start(onEnd);
  }

  exitVR() { if (this.vr) this.vr.stop(); }

  /** The floor's height at (x, z): the stage deck there, else the floor. */
  _groundAt(x, z) {
    const st = this.built && this.built.venue && this.built.venue.stage;
    if (st && Math.abs(x - st.x) <= st.width / 2 && z >= st.z && z <= st.z + st.depth) return Math.max(0, st.height || 0) + 0.01;
    return 0.01;
  }

  // ---------------------------------------------------------------- camera
  cameraState() {
    return { pos: this.camera.position.toArray(), target: this.controls.target.toArray() };
  }

  setCamera(s) {
    if (!s || !s.pos || !s.target) return;
    this._perspective();
    this.povHead = null;
    // a view picked while the camera is still flying somewhere (a room
    // that just changed size flies to its front) is the one that stays
    this.fly = null;
    this.camera.position.fromArray(s.pos);
    this.controls.target.fromArray(s.target);
    this.controls.update();
    this.dirty = true;
  }

  view(name, instant = false) {
    this._perspective();
    if (name === "dj") return this.viewStage();
    const R = this.room;
    // "front" is where the audience is: the DJ at another wall turns every view with it
    const u = crowdWay(djFront(this.built && this.built.venue));
    if (u[1] !== 1 && name !== "top") return this._viewFrom(name, u, instant);
    const front = this.stageFront;
    const t = new THREE.Vector3(0, Math.min(2.4, R.h * 0.4), Math.max(R.z0 + 1, front * 0.55));
    const house = front + Math.max(6, (R.z1 - front) * 0.72);
    const at = {
      front: [0, Math.max(3.2, R.h * 0.8), R.z1 + Math.max(3, R.d * 0.18)],
      left: [R.x0 - 5, Math.min(R.h, 5), (R.z0 + R.z1) / 2],
      right: [R.x1 + 5, Math.min(R.h, 5), (R.z0 + R.z1) / 2],
      back: [0, Math.min(R.h * 0.7, 5), R.z0 - 5],
      top: [R.cx || 0, Math.max(R.w * 0.9, R.d) * 1.55 + R.h, (R.z0 + R.z1) / 2 + 0.01],
      house: [0, Math.min(R.h - 0.5, 3.4), R.z1 - 1],
      overview: [R.x1 + R.w * 0.35, R.h + Math.max(R.w, R.d) * 0.45, R.z1 + R.d * 0.35],
    }[name];
    if (name === "top" || name === "overview") t.set(R.cx || 0, 0, (R.z0 + R.z1) / 2);
    this._flyTo(new THREE.Vector3(...(at || [0, 4, house])), t, instant);
  }

  /** The same views in a room whose audience end is another wall (`u`: the way there). */
  _viewFrom(name, u, instant) {
    const R = this.room, cx = (R.x0 + R.x1) / 2, cz = (R.z0 + R.z1) / 2, a = [u[1], -u[0]];     // a: to the right, looking at the DJ
    const L = u[0] ? R.x1 - R.x0 : R.z1 - R.z0, W = u[0] ? R.z1 - R.z0 : R.x1 - R.x0;
    const at = (side, along, y) => new THREE.Vector3(cx + a[0] * side + u[0] * along, y, cz + a[1] * side + u[1] * along);
    const pos = {
      front: at(0, L / 2 + Math.max(3, L * 0.18), Math.max(3.2, R.h * 0.8)), back: at(0, -L / 2 - 5, Math.min(R.h * 0.7, 5)),
      left: at(-W / 2 - 5, 0, Math.min(R.h, 5)), right: at(W / 2 + 5, 0, Math.min(R.h, 5)),
      house: at(0, L / 2 - 1, Math.min(R.h - 0.5, 3.4)), overview: at(W * 0.85, L * 0.85, R.h + Math.max(W, L) * 0.45),
    }[name] || at(0, L / 2, 4);
    this._flyTo(pos, name === "overview" ? at(0, 0, 0) : at(0, -L * 0.2, Math.min(2.4, R.h * 0.4)), instant);
  }

  /** Eye level on the dance floor (or the middle of the audience). */
  viewCrowd() {
    this._perspective();
    const v = (this.built && this.built.venue) || {};
    const zone = (v.zones || []).find((z) => z.kind === "dancefloor")
      || (v.zones || []).find((z) => z.kind === "standing" || z.kind === "seating");
    let x = 0, z = this.stageFront + 6;
    if (zone) {
      x = zone.points.reduce((a, q) => a + q[0], 0) / zone.points.length;
      z = zone.points.reduce((a, q) => a + q[1], 0) / zone.points.length;
    }
    const dj = this.djView && this.djView.booth;                // (looking at the DJ, wherever they are)
    const far = dj && Math.hypot(dj[0] - x, dj[2] - z) > 1.5;
    this._flyTo(new THREE.Vector3(x, 1.65, z), far ? new THREE.Vector3(dj[0], 2.6, dj[2]) : new THREE.Vector3(x * 0.5, 2.6, Math.max(0.5, this.stageFront * 0.5)), false);
  }

  /** From the DJ booth (where the operator set it, else the DJ mark or the
   *  stage centre), looking the way the DJ faces, at the middle of the room. */
  viewStage() {
    this._perspective();
    const o = this.djView;
    if (o && o.booth && o.centre) {
      const [x, y, z] = o.booth, a = (o.front || 0) * DEG;
      const dist = Math.max(3, Math.hypot(o.centre[0] - x, o.centre[1] - z));
      this._flyTo(new THREE.Vector3(x, y, z), new THREE.Vector3(x + Math.sin(a) * dist, 1.2, z + Math.cos(a) * dist), false);
      return;
    }
    const v = (this.built && this.built.venue) || {};
    const mark = (v.objects || []).find((o) => o.kind === "mark");
    const st = v.stage;
    const x = mark ? mark.x : st ? st.x : 0;
    const z = mark ? mark.z : st ? st.z + st.depth * 0.4 : 1;
    const y = (mark ? mark.y || 0 : st ? st.height : 0) + 1.7;
    this._flyTo(new THREE.Vector3(x, y, z), new THREE.Vector3(x, 1.4, this.room.z1 - 1), false);
  }

  /** Look down a light's beam, the way you would check its focus. */
  lookThrough(head) {
    const inst = this.fixtures.get(Number(head));
    if (!inst) return false;
    this._perspective();
    this.rigGroup.updateMatrixWorld(true);
    const b = inst.beams[0];
    const origin = new THREE.Vector3(), dir = new THREE.Vector3(0, -1, 0);
    if (b) {
      b.em.node.getWorldPosition(origin);
      dir.copy(b.em.dir).transformDirection(b.em.node.matrixWorld).normalize();
    } else {
      origin.copy(inst.holder.position);
    }
    const eye = origin.clone().addScaledVector(dir, 0.12);
    this._flyTo(eye, origin.clone().addScaledVector(dir, 6), false);
    this.povHead = inst.head;                        // its own beam would fill the view
    return true;
  }

  _flyTo(pos, target, instant) {
    this.povHead = null;
    if (instant) {
      this.camera.position.copy(pos);
      this.controls.target.copy(target);
      this.controls.update();
      this.dirty = true;
      return;
    }
    this.fly = {
      p0: this.camera.position.clone(), p1: pos,
      t0: this.controls.target.clone(), t1: target,
      start: performance.now(), dur: 650,
    };
  }

  frame(heads) {
    const pts = [];
    for (const inst of this.fixtures.values()) {
      if (heads && heads.length && !heads.includes(inst.head)) continue;
      pts.push(inst.holder.position.clone());
    }
    if (!pts.length) return this.view("front");
    const box = new THREE.Box3().setFromPoints(pts);
    box.expandByScalar(1.2);
    const sphere = box.getBoundingSphere(new THREE.Sphere());
    const dir = this.camera.position.clone().sub(this.controls.target).normalize();
    if (this.camera.isOrthographicCamera) {
      this._orthoTo(sphere.center, dir, sphere.radius * 2.1, sphere.radius * 2.1);
      return;
    }
    const dist = sphere.radius / Math.sin((this.camera.fov * DEG) / 2) * 1.1;
    this._flyTo(sphere.center.clone().add(dir.multiplyScalar(Math.max(dist, 3))), sphere.center, false);
  }

  zoom(factor) {
    if (this.camera.isOrthographicCamera) {
      this.camera.zoom = Math.max(0.05, Math.min(60, this.camera.zoom * factor));
      this.camera.updateProjectionMatrix();
      this.dirty = true;
      return;
    }
    const dir = this.camera.position.clone().sub(this.controls.target);
    dir.multiplyScalar(1 / Math.max(0.2, factor));
    this._flyTo(this.controls.target.clone().add(dir), this.controls.target.clone(), false);
  }

  // ------------------------------------------------- the visualiser's views
  /** The floor's side labels for where the DJ is (the desk's venue_orient). */
  setSides(orient) {
    if (!this.room || !this.venueGroup) return;
    const sig = JSON.stringify([orient && orient.booth, orient && orient.centre, orient && orient.front, this._outline, this.room.x0, this.room.x1, this.room.z0, this.room.z1]);
    if (sig === this._sidesSig && this.sideLabels) return;
    this._sidesSig = sig;
    if (this.sideLabels) {
      this.sideLabels.traverse((o) => { if (o.geometry) o.geometry.dispose(); if (o.material) { if (o.material.map) o.material.map.dispose(); o.material.dispose(); } });
      this.venueGroup.remove(this.sideLabels);
    }
    this.sideLabels = sideLabels(this.room, orient, this._outline);
    this.sideLabels.visible = !!this.editing || !!this.options.zones;
    this.venueGroup.add(this.sideLabels);
    this._sidesUp();
    this.dirty = true;
  }

  /** 3D ("per": perspective, shaded and lit), or a flat view drawn as
   *  lines, white on black: Plan (top) / Front / Side, framing the room.
   *  Returns the projection now in use. */
  setProjection(kind) {
    kind = ["per", "top", "front", "side"].includes(kind) ? kind : "per";
    if (kind !== "per" && this.walking) this.walk(false);
    const was = this.proj;
    this.proj = kind;
    this.fly = null;
    this.povHead = null;
    if (kind === "per") {
      this._useCamera(this.persp);
      if (was !== "per" && this._persKeep) {
        this.persp.position.copy(this._persKeep.pos);
        this.controls.target.copy(this._persKeep.target);
      }
      this._persKeep = null;
    } else {
      if (was === "per") this._persKeep = { pos: this.persp.position.clone(), target: this.controls.target.clone() };
      this._useCamera(this.ortho);
    }
    this.controls.enableRotate = kind === "per";
    this.controls.maxPolarAngle = kind === "per" ? Math.PI * 0.495 : Math.PI;
    if (kind !== "per") this.fitRoom(true);
    this._setWire(kind !== "per");                 // every flat view is a line drawing
    this._sidesUp();
    this._applyMouse();
    this.controls.update();
    this.camMoved = true;
    this.dirty = true;
    if (this.opts.onProjection) this.opts.onProjection(kind);
    return kind;
  }

  /** On the plan the names of the sides are never upside down. */
  _sidesUp() {
    for (const m of (this.sideLabels || { children: [] }).children) m.rotation.z = m.userData.turn + (this.proj === "top" && Math.cos(m.userData.turn) < -0.01 ? Math.PI : 0);
  }

  /** Back to the perspective view (the named views, walking, a light's
   *  beam are all seen in perspective). */
  _perspective() {
    if (this.proj !== "per") {
      this._persKeep = null;
      this.setProjection("per");
    }
  }

  _useCamera(cam) {
    if (this.camera === cam) return;
    this.camera = cam;
    this.controls.object = cam;
    if (this.editor && this.editor.tc) this.editor.tc.camera = cam;     // Arrange works in the flat views too
    this.resize();
  }

  _orthoFrustum() {
    const w = Math.max(1, this.el.clientWidth), h = Math.max(1, this.el.clientHeight);
    const a = w / h, hh = this.orthoHalf || 5;
    Object.assign(this.ortho, { left: -hh * a, right: hh * a, top: hh, bottom: -hh });
    this.ortho.updateProjectionMatrix();
  }

  /** Point the flat camera at `centre` from `dir`, showing `w` x `h` m. */
  _orthoTo(centre, dir, w, h) {
    const W = Math.max(1, this.el.clientWidth), H = Math.max(1, this.el.clientHeight);
    this.orthoHalf = Math.max(0.5, Math.max(h / 2, (w / 2) * (H / W)));
    this.ortho.zoom = 1;
    this.ortho.position.copy(centre).addScaledVector(dir.clone().normalize(), 400);
    this.ortho.up.set(0, 1, 0);
    this.controls.target.copy(centre);
    this._orthoFrustum();
    this.controls.update();
    this.camMoved = true;
    this.dirty = true;
  }

  /** Everything there is to see: the room, its rigging and the lights. */
  roomBox() {
    const R = this.room;
    const box = new THREE.Box3(new THREE.Vector3(R.x0, 0, R.z0), new THREE.Vector3(R.x1, R.h, R.z1));
    for (const inst of this.fixtures.values()) box.expandByPoint(inst.holder.position);
    return box;
  }

  /** "Fit to whole room": the whole room in the view, from where it looks now. */
  fitRoom(instant = false) {
    const box = this.roomBox();
    const c = box.getCenter(new THREE.Vector3()), size = box.getSize(new THREE.Vector3());
    const m = 1.08;
    if (this.camera.isOrthographicCamera) {
      const k = this.proj;
      if (k === "top") this._orthoTo(new THREE.Vector3(c.x, 0, c.z), new THREE.Vector3(0, 1, 0.0005), size.x * m, size.z * m);
      else if (k === "front") this._orthoTo(c, new THREE.Vector3(0, 0, 1), size.x * m, size.y * m);
      else this._orthoTo(c, new THREE.Vector3(1, 0, 0), size.z * m, size.y * m);
      return;
    }
    // back off along the way it looks until every corner of the room is in
    const dir = this.camera.position.clone().sub(this.controls.target).normalize();
    const right = new THREE.Vector3().crossVectors(UP, dir);
    if (right.lengthSq() < 1e-6) right.set(1, 0, 0);
    right.normalize();
    const up = new THREE.Vector3().crossVectors(dir, right);
    const tanV = Math.tan((this.camera.fov * DEG) / 2) * 0.94, tanH = tanV * (this.camera.aspect || 1);
    let dist = 1;
    for (const x of [box.min.x, box.max.x]) for (const y of [box.min.y, box.max.y]) for (const z of [box.min.z, box.max.z]) {
      const o = new THREE.Vector3(x, y, z).sub(c);
      const depth = o.dot(dir);
      dist = Math.max(dist, depth + Math.abs(o.dot(right)) / tanH, depth + Math.abs(o.dot(up)) / tanV);
    }
    this._flyTo(c.clone().addScaledVector(dir, dist), c, instant);
  }

  /** What a left-drag does: turn the view, or (Select box) draw a box
   *  round lights.  Right-drag turns the view while it is on. */
  setBoxSelect(on) {
    this.boxSelect = !!on;
    this._applyMouse();
    return this.boxSelect;
  }

  _applyMouse() {
    const turn = this.controls.enableRotate ? THREE.MOUSE.ROTATE : THREE.MOUSE.PAN;
    const sel = this.boxSelect;
    this.controls.mouseButtons = {
      LEFT: sel ? null : turn,
      MIDDLE: THREE.MOUSE.DOLLY,
      RIGHT: sel ? turn : THREE.MOUSE.PAN,
    };
    if (this.renderer) this.renderer.domElement.classList.toggle("box-select", sel);
  }

  /** Walk the room at eye height: W A S D / arrows to move (Shift runs),
   *  drag to look round, Esc (or walk(false)) to stop.  Stays inside the
   *  walls. */
  walk(on = true, onEnd = null) {
    const dom = this.renderer.domElement;
    if (on) this._perspective();
    if (!on) {
      if (!this.walking) return;
      const w = this.walking;
      this.walking = null;
      window.removeEventListener("keydown", w.kd, true);
      window.removeEventListener("keyup", w.ku, true);
      dom.removeEventListener("pointerdown", w.pd, true);
      window.removeEventListener("pointermove", w.pm, true);
      window.removeEventListener("pointerup", w.pu, true);
      dom.classList.remove("walking");
      this.controls.enabled = true;
      this.controls.target.copy(this.camera.position).add(new THREE.Vector3(0, 0, -2).applyEuler(new THREE.Euler(w.pitch, w.yaw, 0, "YXZ")));
      this.controls.update();
      if (w.onEnd) w.onEnd();
      return;
    }
    if (this.walking) return;
    this.povHead = null;
    const { x, z } = this.standingSpot();
    this.fly = null;
    this.camera.position.set(x, 1.7, z);
    const w = { keys: new Set(), yaw: 0, pitch: 0.12, drag: null, last: performance.now(), onEnd };
    const keyOf = (e) => ({ ArrowUp: "w", ArrowDown: "s", ArrowLeft: "a", ArrowRight: "d" }[e.key] || e.key.toLowerCase());
    w.kd = (e) => {
      if (e.target && /INPUT|TEXTAREA|SELECT/.test(e.target.tagName)) return;
      if (e.key === "Escape") { this.walk(false); e.stopPropagation(); return; }
      const k = keyOf(e);
      if ("wasd".includes(k) && k.length === 1) { w.keys.add(k); e.preventDefault(); e.stopPropagation(); }
      w.run = e.shiftKey;
    };
    w.ku = (e) => { w.keys.delete(keyOf(e)); w.run = e.shiftKey; };
    w.pd = (e) => { w.drag = { x: e.clientX, y: e.clientY }; e.stopImmediatePropagation(); };
    w.pm = (e) => {
      if (!w.drag) return;
      w.yaw -= (e.clientX - w.drag.x) * 0.004;
      w.pitch = Math.max(-1.2, Math.min(1.2, w.pitch - (e.clientY - w.drag.y) * 0.004));
      w.drag = { x: e.clientX, y: e.clientY };
      this.dirty = true;
    };
    w.pu = () => { w.drag = null; };
    window.addEventListener("keydown", w.kd, true);
    window.addEventListener("keyup", w.ku, true);
    dom.addEventListener("pointerdown", w.pd, true);
    window.addEventListener("pointermove", w.pm, true);
    window.addEventListener("pointerup", w.pu, true);
    dom.classList.add("walking");
    this.controls.enabled = false;
    this.walking = w;
    this.dirty = true;
  }

  _walkStep(now) {
    const w = this.walking;
    const dt = Math.min(0.1, (now - w.last) / 1000);
    w.last = now;
    const speed = (w.run ? 5 : 2.2) * dt;
    const fwd = (w.keys.has("w") ? 1 : 0) - (w.keys.has("s") ? 1 : 0);
    const side = (w.keys.has("d") ? 1 : 0) - (w.keys.has("a") ? 1 : 0);
    const p = this.camera.position;
    if (fwd || side) {
      p.x += (-Math.sin(w.yaw) * fwd + Math.cos(w.yaw) * side) * speed;
      p.z += (-Math.cos(w.yaw) * fwd - Math.sin(w.yaw) * side) * speed;
      const R = this.room;
      p.x = Math.max(R.x0 + 0.3, Math.min(R.x1 - 0.3, p.x));
      p.z = Math.max(R.z0 + 0.3, Math.min(R.z1 - 0.3, p.z));
      this.dirty = true;
    }
    this.camera.rotation.set(w.pitch, w.yaw, 0, "YXZ");
  }
}
