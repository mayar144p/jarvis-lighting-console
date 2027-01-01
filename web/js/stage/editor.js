// Arrange mode: move lights, rigging, objects, zones and the floor plan
// with a 3D gizmo, and draw the room outline and zones by clicking on the
// floor.
//
// Nothing here writes to the engine directly.  The editor previews a move
// live in the scene and reports it through `hooks` when the drag ends; the
// app turns that into one undoable engine action, and the next snapshot
// redraws the room from the engine's truth.
import * as THREE from "three";
import { TransformControls } from "three/addons/controls/TransformControls.js";
import { ceilingAt, curveNearest, outlineOf } from "./venue.js";
import { fillet } from "./fillet.js";
import { reach, toWall, turned } from "../djway.js";

const SNAP_REACH = 0.6;
// what has a back, and which way it looks unturned: along +z, or the other way
const HAS_BACK = { dj_booth: 1, speaker: 1, sub: 1, couch: -1, armchair: -1, vip_booth: -1 };

function nearestOnRig(rigs, p) {
  let best = null;
  for (const r of rigs) {
    const { t, point: q } = curveNearest(r, p);             // on the curve of a curved truss
    const d = q.distanceTo(p);
    if (d <= SNAP_REACH + (r.size || 0.3) / 2 && (!best || d < best.d)) best = { rig: r, t, d, point: q };
  }
  return best;
}

// rig ends closer than this join end to end
const JOIN_M = 0.4;

// drafted objects made from two clicks
const TWO_CLICK = { door: 1, balcony: 1, truss: 1, pipe: 1, dim: 1 };
// drawn like a wall: square unless Shift, a typed length
const LINEAR = { outline: 1, truss: 1, pipe: 1 };

// The heading of a turned object, from its quaternion.  Read in YXZ order:
// three.js keeps .rotation in XYZ, where a turn past 90 degrees comes back
// as a smaller angle with X and Z flipped - a truss turned 120 degrees
// was saved at 60 (it "snapped back").  A drag on the gizmo's outer ring
// (it turns about the view, not about up) can tilt the proxy: only the
// heading counts for anything that turns flat.
const _eul = new THREE.Euler();
const yawOf = (o) => _eul.setFromQuaternion(o.quaternion, "YXZ").y;

export class VenueEditor {
  constructor(stage, hooks = {}) {
    this.stage = stage;
    this.hooks = hooks;
    this.sel = null;                     // {type, id|head, ...}
    this.mode = "translate";
    this.draw = null;                    // {kind, points, preview}
    this.busy = false;

    const tc = new TransformControls(stage.camera, stage.renderer.domElement);
    tc.setTranslationSnap(0.05);
    tc.setRotationSnap(THREE.MathUtils.degToRad(15));
    tc.setSize(0.85);
    tc.addEventListener("dragging-changed", (e) => {
      stage.controls.enabled = !e.value;
      if (e.value) {
        this.busy = true;
        this._begin();
      } else {
        this._end();
        setTimeout(() => { this.busy = false; }, 0);
      }
    });
    // (Alt: put it down exactly there, turned as it is)
    addEventListener("pointermove", (e) => { this._free = e.altKey; }, true);
    tc.addEventListener("objectChange", () => { this._toWall(); this._preview(); if (this.rotKnob.visible) this._placeRotKnob(); });
    tc.addEventListener("change", () => { stage.dirty = true; });
    this.tc = tc;
    this.helper = tc.getHelper();
    this.helper.visible = false;
    this.helper.renderOrder = 999;             // (a flat view draws it over the lights: stage._renderPlot)
    stage.scene.add(this.helper);

    this.proxy = new THREE.Object3D();
    stage.scene.add(this.proxy);
    this.handles = new THREE.Group();
    this.handles.renderOrder = 999;
    stage.scene.add(this.handles);
    this.overlay = new THREE.Group();          // snap marker, drawing preview
    this.overlay.renderOrder = 999;
    stage.scene.add(this.overlay);
    this.snapMark = new THREE.Mesh(new THREE.TorusGeometry(0.28, 0.03, 8, 32),
      new THREE.MeshBasicMaterial({ color: 0x22c55e, toneMapped: false }));
    this.snapMark.visible = false;
    this.overlay.add(this.snapMark);
    this.handleMat = new THREE.MeshBasicMaterial({ color: 0xfbbf24, toneMapped: false, depthTest: false });
    this.handleGeo = new THREE.SphereGeometry(0.14, 16, 12);
    this.raycaster = new THREE.Raycaster();
    this.enabled = false;
    // Shift+click: several rigs / objects picked to line up (no gizmo)
    this.multi = [];
    this.multiMarks = new THREE.Group();
    this.overlay.add(this.multiMarks);
    this.multiMat = new THREE.MeshBasicMaterial({ color: 0x60a5fa, toneMapped: false, depthTest: false });
    // the turn handle: a round knob beside what is picked - drag it round
    // to turn it (15° steps, Alt for free), in any view and either mode
    const knobMat = new THREE.MeshBasicMaterial({ color: 0x4fd0ee, toneMapped: false, depthTest: false });
    this.rotKnob = new THREE.Group();
    const ring = new THREE.Mesh(new THREE.TorusGeometry(0.2, 0.035, 8, 28, Math.PI * 1.5), knobMat);
    ring.rotation.x = -Math.PI / 2;
    const tip = new THREE.Mesh(new THREE.ConeGeometry(0.07, 0.14, 12), knobMat);
    tip.position.set(0.2, 0, 0.05);
    tip.rotation.x = Math.PI / 2;
    const ball = new THREE.Mesh(new THREE.SphereGeometry(0.09, 14, 10), knobMat);
    for (const m of [ring, tip, ball]) { m.renderOrder = 999; this.rotKnob.add(m); }
    this.rotKnob.renderOrder = 999;
    this.rotKnob.visible = false;
    this.overlay.add(this.rotKnob);
    this._wireRotKnob();
  }

  /** Put the turn knob beside the picked rig / object / light. */
  _placeRotKnob() {
    const s = this.sel;
    const ok = this.enabled && s && !this.draw && (s.type === "object" || s.type === "rig" || s.type === "light") && !(s.item && s.item.bend);
    this.rotKnob.visible = !!ok;
    if (!ok) return;
    let r = 0.6;
    if (s.type === "rig" && s.item) r = Math.hypot(s.item.a[0] - s.item.b[0], s.item.a[2] - s.item.b[2]) / 2 + 0.5;
    else if (s.set) r = Math.hypot(s.set.w, s.set.d) / 2 + 0.2;
    else if (s.type === "object" && s.item) r = Math.max(s.item.w || 1, s.item.d || 1) / 2 + 0.5;
    const p = this.proxy.position;
    this.rotKnob.position.set(p.x + r * 0.71, p.y + 0.02, p.z - r * 0.71);
    const cam = this.stage.camera;
    const k = cam.isOrthographicCamera ? Math.max(0.6, (cam.top - cam.bottom) / cam.zoom / 14) : 1;
    this.rotKnob.scale.setScalar(k);
    this.stage.dirty = true;
  }

  _wireRotKnob() {
    const stage = this.stage;
    const dom = stage.renderer.domElement;
    let t = null;
    const angAt = (ev) => {
      const q = this.floorPoint(ev, t.c.y);
      return q ? Math.atan2(-(q.z - t.c.z), q.x - t.c.x) : null;
    };
    dom.addEventListener("pointerdown", (ev) => {
      if (ev.button !== 0 || !this.rotKnob.visible || this.draw) return;
      const hit = this._ray(ev).intersectObjects(this.rotKnob.children, false)[0];
      if (!hit) return;
      ev.stopImmediatePropagation();
      ev.preventDefault();
      stage.controls.enabled = false;
      this.busy = true;
      this.tc.setMode("rotate");
      this._begin();
      t = { c: this.proxy.position.clone(), q0: this.proxy.quaternion.clone(), a0: 0 };
      t.a0 = angAt(ev) ?? 0;
      dom.classList.add("turning");
    }, true);
    window.addEventListener("pointermove", (ev) => {
      if (!t) return;
      const a = angAt(ev);
      if (a === null) return;
      let d = a - t.a0;
      if (!ev.altKey) d = Math.round(d / (Math.PI / 12)) * (Math.PI / 12);
      const yaw = new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 1, 0), d);
      this.proxy.quaternion.copy(yaw.multiply(t.q0));
      this._preview();
      this.rotKnob.rotation.y = d;
      if (!t.tag) {
        t.tag = document.createElement("div");
        t.tag.className = "stage-dragtag";
        (dom.parentElement || document.body).append(t.tag);
      }
      const r = dom.getBoundingClientRect();
      t.tag.textContent = `${Math.round(-d * 180 / Math.PI) || 0}°${ev.altKey ? "" : "  ·  Alt: free"}`;
      t.tag.style.left = `${ev.clientX - r.left + 16}px`;
      t.tag.style.top = `${ev.clientY - r.top + 16}px`;
      stage.dirty = true;
    }, true);
    window.addEventListener("pointerup", () => {
      if (!t) return;
      if (t.tag) t.tag.remove();
      t = null;
      dom.classList.remove("turning");
      this._end();
      this.rotKnob.rotation.y = 0;
      this._applyMode();
      stage.controls.enabled = true;
      setTimeout(() => { this.busy = false; }, 0);
    }, true);
  }

  // ------------------------------------------------------------ lifecycle
  setEnabled(on) {
    this.enabled = !!on;
    if (!on) {
      this.cancelDraw();
      this.clearMulti();
      this.clear();
    }
  }

  setMode(mode) {
    this.mode = mode === "rotate" ? "rotate" : "translate";
    this._applyMode();
  }

  _applyMode() {
    const s = this.sel;
    const canRotate = s && (s.type === "object" || s.type === "underlay" || s.type === "light" || s.type === "rig");
    const mode = this.mode === "rotate" && canRotate ? "rotate" : "translate";
    this.tc.setMode(mode);
    this.tc.showX = true; this.tc.showZ = true;
    this.tc.showY = true;
    if (mode === "rotate") {
      this.tc.showX = s.type === "light";           // a rig turns flat (seen from above); stand it up from the panel
      this.tc.showZ = false;
    } else if (s && (s.type === "zone" || s.type === "underlay" || s.type === "stage" || s.type === "vertex" || s.set)) {
      this.tc.showY = false;                    // these live on the floor
    }
    this.stage.dirty = true;
  }

  /** The room's inside, as the engine clamps it (venue.py bounds + margin). */
  _roomBox() {
    const room = this.venue.room || {};
    const w = +room.width || 0, d = +room.depth || 0, h = +room.height || 0;
    if (!w || !d) return null;
    const m = 0.2, cx = +room.cx || 0, back = +room.back || 0;
    return { x0: cx - w / 2 + m, x1: cx + w / 2 - m, z0: back + m, z1: back + d - m, top: (h || 20) - 0.1, h: h || 20 };
  }

  /** A rig at the edge of the screen (or with the camera level with it,
   *  as in a low room) can't be grabbed: bring it into view first. */
  frameRigById(id) {
    const found = this._item(id);
    if (found && found.key === "rigging") this._frameRig(new THREE.Vector3(...found.it.a), new THREE.Vector3(...found.it.b), true);
  }

  _frameRig(a, b, force = false) {
    const st = this.stage, cam = st.camera;
    const mid = a.clone().add(b).multiplyScalar(0.5);
    const q = mid.clone().project(cam);
    const edge = Math.abs(q.x) > 0.75 || Math.abs(q.y) > 0.7 || q.z > 1;
    const flat = Math.abs(cam.position.y - mid.y) < 1.2;
    if (!force && !edge && !flat) return;
    const len = a.distanceTo(b);
    const box = this._roomBox();
    const back = Math.max(3, len * 0.9);
    const pos = new THREE.Vector3(mid.x, Math.max(0.6, mid.y - Math.min(1.6, mid.y * 0.55)), mid.z + back);
    if (box) pos.z = Math.min(pos.z, box.z1 + 3);       // may look in from outside the front wall
    st._flyTo(pos, mid, false);
  }

  /** The venue as currently drawn (the engine's, or the auto room). */
  get venue() { return (this.stage.built && this.stage.built.venue) || {}; }

  clear() {
    this.tc.detach();
    this.tc.axis = null;
    this.helper.visible = false;
    this.handles.clear();
    this.snapMark.visible = false;
    if (this.rotKnob) this.rotKnob.visible = false;
    this.sel = null;
    this.stage.dirty = true;
  }

  /** Re-attach after the room was rebuilt from a new snapshot. */
  refresh() {
    if (this.multi.length) {
      this.multi = this.multi.filter((id) => this._item(id));
      this._drawMulti();
      if (this.hooks.onMulti) this.hooks.onMulti(this.multi);
    }
    if (!this.sel) return;
    const s = this.sel;
    if (s.type === "light") {
      if (!this.stage.fixtures.has(s.head)) return this.clear();
    } else if (s.type === "item" && !this._item(s.id)) {
      return this.clear();
    }
    if (s.type === "rig" || s.type === "object" || s.type === "zone") {
      // picked as an "item" (select() then names its kind): pick it again
      // the same way, so the gizmo goes back onto where it now is - it was
      // left where the drag ended (the room had stopped the piece short)
      if (!this._item(s.id)) return this.clear();
      return this.select({ type: "item", id: s.id, alone: s.alone }, { silent: true });
    }
    this.select(s, { silent: true });
  }

  /** The set of furniture an object belongs to (a VIP corner...), itself
   *  with it: [] when it is on its own. */
  setOf(id) {
    const all = this.venue.objects || [], one = all.find((o) => o.id === id);
    const mates = one && one.group ? all.filter((o) => o.group === one.group) : [];
    return mates.length > 1 ? mates : [];
  }

  /** The middle of a set on the floor and its size (the engine's own sum:
   *  app/room/roomsets.py extent), so a turn lands where it was shown. */
  _setBox(pieces) {
    const b = [Infinity, Infinity, -Infinity, -Infinity];
    for (const o of pieces) {
      const a = (o.rot || 0) * Math.PI / 180, cs = Math.abs(Math.cos(a)), sn = Math.abs(Math.sin(a));
      const w = (o.w * cs + o.d * sn) / 2, d = (o.w * sn + o.d * cs) / 2;
      b[0] = Math.min(b[0], o.x - w); b[1] = Math.min(b[1], o.z - d); b[2] = Math.max(b[2], o.x + w); b[3] = Math.max(b[3], o.z + d);
    }
    return { x: (b[0] + b[2]) / 2, z: (b[1] + b[3]) / 2, w: b[2] - b[0], d: b[3] - b[1], y: Math.min(...pieces.map((o) => o.y || 0)) };
  }

  _item(id) {
    const v = this.venue;
    for (const key of ["rigging", "objects", "zones"]) {
      const it = (v[key] || []).find((x) => x.id === id);
      if (it) return { key, it };
    }
    return null;
  }

  // ------------------------------------------------------------ several
  /** Shift+click: add a rig or object to the picked set, or take it out. */
  toggleMulti(id) {
    const s = this.sel;
    if (!this.multi.length && s && (s.type === "rig" || s.type === "object") && s.id !== id) this.multi.push(s.id);
    const i = this.multi.indexOf(id);
    if (i >= 0) this.multi.splice(i, 1); else this.multi.push(id);
    this.select(null, { silent: true, keepMulti: true });
    this._drawMulti();
    if (this.hooks.onMulti) this.hooks.onMulti(this.multi);
  }

  clearMulti() {
    if (!this.multi.length) return;
    this.multi = [];
    this._drawMulti();
    if (this.hooks.onMulti) this.hooks.onMulti([]);
  }

  _drawMulti() {
    this.multiMarks.clear();
    for (const id of this.multi) {
      const f = this._item(id);
      if (!f) continue;
      const it = f.it;
      const pos = f.key === "rigging" ? new THREE.Vector3(...it.a).add(new THREE.Vector3(...it.b)).multiplyScalar(0.5)
        : new THREE.Vector3(it.x, (it.y || 0) + (it.h || 0) + 0.15, it.z);
      const m = new THREE.Mesh(this.handleGeo, this.multiMat);
      m.position.copy(pos);
      m.scale.setScalar(1.4);
      m.renderOrder = 11;
      this.multiMarks.add(m);
      if (f.key === "rigging") {
        const line = new THREE.Line(new THREE.BufferGeometry().setFromPoints([new THREE.Vector3(...it.a), new THREE.Vector3(...it.b)]),
          new THREE.LineBasicMaterial({ color: 0x60a5fa, toneMapped: false, depthTest: false }));
        line.renderOrder = 11;
        this.multiMarks.add(line);
      }
    }
    this.stage.dirty = true;
  }

  // ------------------------------------------------------------ selection
  select(sel, opts = {}) {
    if (!opts.keepMulti) this.clearMulti();
    this.handles.clear();
    this.snapMark.visible = false;
    this.sel = sel;
    if (!sel) { this.clear(); this.rotKnob.visible = false; if (!opts.silent && this.hooks.onSelect) this.hooks.onSelect(null); return; }
    const p = this.proxy;
    p.rotation.set(0, 0, 0);
    p.scale.set(1, 1, 1);
    if (sel.type === "light") {
      const inst = this.stage.fixtures.get(sel.head);
      if (!inst) return this.clear();
      p.position.copy(inst.holder.position);
      const rot = inst.data.rot;
      if (Array.isArray(rot)) p.rotation.set(-rot[1] * Math.PI / 180, rot[0] * Math.PI / 180, 0, "YXZ");
      sel.moving = !!(inst.data.body && inst.data.body.moving);
    } else if (sel.type === "item") {
      const found = this._item(sel.id);
      if (!found) return this.clear();
      sel.key = found.key;
      const it = found.it;
      if (found.key === "rigging") {
        sel.type = "rig";
        const a = new THREE.Vector3(...it.a), b = new THREE.Vector3(...it.b);
        p.position.copy(a).add(b).multiplyScalar(0.5);
        if (!it.bend) {                              // a curve's piece isn't stretched on its own
          this._handle("a", a);
          this._handle("b", b);
        }
        if (!opts.silent) this._frameRig(a, b);
      } else if (found.key === "objects") {
        sel.type = "object";
        const set = sel.alone ? [] : this.setOf(it.id);
        sel.set = set.length ? this._setBox(set) : null;
        if (sel.set) {
          p.position.set(sel.set.x, sel.set.y, sel.set.z);
          this._outline(sel.set);
        } else {
          p.position.set(it.x, it.y || 0, it.z);
          p.rotation.y = -(it.rot || 0) * Math.PI / 180;
        }
      } else {
        sel.type = "zone";
        const cx = it.points.reduce((a, q) => a + q[0], 0) / it.points.length;
        const cz = it.points.reduce((a, q) => a + q[1], 0) / it.points.length;
        p.position.set(cx, (it.y || 0) + 0.02, cz);
        it.points.forEach((q, i) => this._handle(i, new THREE.Vector3(q[0], (it.y || 0) + 0.02, q[1])));
      }
      sel.item = JSON.parse(JSON.stringify(it));
    } else if (sel.type === "stage") {
      const st = this.venue.stage;
      if (!st) return this.clear();
      p.position.set(st.x, st.height, st.z + st.depth / 2);
    } else if (sel.type === "underlay") {
      const u = this.venue.underlay;
      if (!u) return this.clear();
      p.position.set(u.x, 0.01, u.z);
      p.rotation.y = -(u.rot || 0) * Math.PI / 180;
    }
    this.tc.attach(p);
    this.helper.visible = true;
    this._applyMode();
    this._placeRotKnob();
    if (!opts.silent && this.hooks.onSelect) this.hooks.onSelect(this.sel);
  }

  /** A line on the floor round a picked set. */
  _outline(b) {
    const w = b.w / 2 + 0.12, d = b.d / 2 + 0.12;
    const line = new THREE.Line(new THREE.BufferGeometry().setFromPoints([[-w, -d], [w, -d], [w, d], [-w, d], [-w, -d]].map(([x, z]) => new THREE.Vector3(x, 0.03, z))),
      new THREE.LineBasicMaterial({ color: 0x4fd0ee, toneMapped: false, depthTest: false }));
    line.position.set(b.x, b.y, b.z);
    line.renderOrder = 10;
    line.raycast = () => {};
    this.handles.add(line);
  }

  /** Where a thing dragged in from the library would land: its size drawn on
   *  the floor under the pointer; `null` takes it away. */
  showDrop(ev, w = 1, d = 1) {
    if (this.dropMark) { this.overlay.remove(this.dropMark); this.dropMark.geometry.dispose(); this.dropMark = null; }
    this.stage.dirty = true;
    const at = ev && this.floorPoint(ev);
    if (!at) return null;
    const box = this._roomBox();
    if (box) { at.x = Math.max(box.x0, Math.min(box.x1, at.x)); at.z = Math.max(box.z0, Math.min(box.z1, at.z)); }
    if (!this.dropMat) this.dropMat = new THREE.MeshBasicMaterial({ color: 0x4fd0ee, transparent: true, opacity: 0.35, toneMapped: false, depthTest: false, side: THREE.DoubleSide });
    this.dropMark = new THREE.Mesh(new THREE.PlaneGeometry(w, d), this.dropMat);
    this.dropMark.rotation.x = -Math.PI / 2;
    this.dropMark.position.set(at.x, 0.03, at.z);
    this.dropMark.renderOrder = 12;
    this.overlay.add(this.dropMark);
    return { x: Math.round(at.x * 100) / 100, z: Math.round(at.z * 100) / 100 };
  }

  _handle(key, pos) {
    const m = new THREE.Mesh(this.handleGeo, this.handleMat);
    m.position.copy(pos);
    m.renderOrder = 10;
    m.userData.handle = key;
    this.handles.add(m);
  }

  selectHandle(key) {
    const s = this.sel;
    if (!s || (s.type !== "rig" && s.type !== "zone" && s.type !== "vertex")) return;
    const base = s.type === "vertex" ? s.parent : s;
    const h = this.handles.children.find((m) => m.userData.handle === key);
    if (!h) return;
    this.sel = { type: "vertex", parent: base, key, item: base.item, id: base.id, key0: base.key };
    this.proxy.position.copy(h.position);
    this.proxy.rotation.set(0, 0, 0);
    this.tc.attach(this.proxy);
    this.tc.showY = base.type === "rig";
    this.stage.dirty = true;
  }

  /** A rig turned about its middle by `yaw` (radians, about up), then slid
   *  back inside the room as the engine does (venue.keep_rig_inside):
   *  {a, b, mid, shift} - the new ends and the slide. */
  _turnRig(it, yaw) {
    const Y = new THREE.Vector3(0, 1, 0);
    const A = new THREE.Vector3(...it.a), B = new THREE.Vector3(...it.b);
    const mid = A.clone().add(B).multiplyScalar(0.5);
    const a = A.sub(mid).applyAxisAngle(Y, yaw).add(mid), b = B.sub(mid).applyAxisAngle(Y, yaw).add(mid);
    const shift = new THREE.Vector3();
    const box = this._roomBox();
    if (box) {
      const slide = (lo, hi, u, v) => (Math.min(u, v) < lo ? lo - Math.min(u, v) : Math.max(u, v) > hi ? hi - Math.max(u, v) : 0);
      shift.x = slide(box.x0, box.x1, a.x, b.x);
      shift.z = slide(box.z0, box.z1, a.z, b.z);
    }
    return { a: a.add(shift), b: b.add(shift), mid, shift };
  }

  /** Several rigs (a shape's pieces) turned together about their common
   *  middle, then slid inside the room as one: {parts, ends: [{a, b}],
   *  mid, shift}. */
  _turnShape(parts, yaw) {
    const Y = new THREE.Vector3(0, 1, 0);
    const pts = parts.flatMap((m) => [new THREE.Vector3(...m.it.a), new THREE.Vector3(...m.it.b)]);
    const mid = pts.reduce((acc, q) => acc.add(q), new THREE.Vector3()).multiplyScalar(1 / pts.length);
    const ends = parts.map((m) => ({ a: new THREE.Vector3(...m.it.a).sub(mid).applyAxisAngle(Y, yaw).add(mid),
      b: new THREE.Vector3(...m.it.b).sub(mid).applyAxisAngle(Y, yaw).add(mid) }));
    const shift = new THREE.Vector3();
    const box = this._roomBox();
    if (box) {
      const xs = ends.flatMap((e) => [e.a.x, e.b.x]), zs = ends.flatMap((e) => [e.a.z, e.b.z]);
      const slide = (lo, hi, vals) => (Math.min(...vals) < lo ? lo - Math.min(...vals) : Math.max(...vals) > hi ? hi - Math.max(...vals) : 0);
      shift.x = slide(box.x0, box.x1, xs);
      shift.z = slide(box.z0, box.z1, zs);
    }
    for (const e of ends) { e.a.add(shift); e.b.add(shift); }
    return { parts, ends, mid, shift };
  }

  /** A rig drag, kept inside the room and under its ceiling; near the
   *  ceiling it snaps up to hang just below it. */
  _rigDelta(it, d) {
    const dd = d.clone();
    const box = this._roomBox();
    if (!box) return dd;
    const xs = [it.a[0], it.b[0]], zs = [it.a[2], it.b[2]], ys = [it.a[1], it.b[1]];
    const fit = (lo, hi, vals, v) => {
      const mn = Math.min(...vals) + v, mx = Math.max(...vals) + v;
      if (mx - mn > hi - lo) return (lo + hi) / 2 - (Math.min(...vals) + Math.max(...vals)) / 2;   // longer than the room: centre it
      if (mn < lo) return v + (lo - mn);
      if (mx > hi) return v - (mx - hi);
      return v;
    };
    dd.x = fit(box.x0, box.x1, xs, dd.x);
    dd.z = fit(box.z0, box.z1, zs, dd.z);
    const size = +(it.size || 0.3);
    // just under the ceiling - a ceiling area's own where it is over the rig
    const ends = [[it.a[0] + dd.x, it.a[2] + dd.z], [it.b[0] + dd.x, it.b[2] + dd.z]];
    ends.push([(ends[0][0] + ends[1][0]) / 2, (ends[0][1] + ends[1][1]) / 2]);
    const ceil = Math.min(...ends.map(([x, z]) => ceilingAt(this.venue, x, z, box.h)));
    const hangY = ceil - size / 2 - 0.05;
    const top = Math.max(...ys) + dd.y;
    // moved left / right / back / forth only (no up-down axis on the
    // gizmo): exactly where the pointer goes - no snapping up to the
    // ceiling, no jumping to join another piece's end.  Those help only
    // when you mean them: lifting it (the ceiling) or dragging an end's
    // own handle (joining).
    const ax = this.tc.axis || "";
    const vertical = (ax !== "XYZ" && /Y/.test(ax)) || Math.abs(d.y) > 0.3;
    if (vertical) {
      if (top > hangY - 0.35) dd.y = hangY - Math.max(...ys);  // snap up to the ceiling
    } else {
      dd.y = Math.min(dd.y, hangY - Math.max(...ys));          // just never through it
    }
    dd.y = Math.max(dd.y, -Math.min(...ys));                // never through the floor
    this._showJoint(null);
    return dd;
  }

  /** The nearest other rig end within JOIN_M of any of `ends`:
   *  {shift, point} - how far to move so they meet. */
  _joint(ends, selfId) {
    let best = null;
    for (const r of this.venue.rigging || []) {
      if (r.id === selfId) continue;
      for (const e of [r.a, r.b]) {
        const q = new THREE.Vector3(...e);
        for (const p of ends) {
          const dist = p.distanceTo(q);
          if (dist < JOIN_M && (!best || dist < best.dist)) best = { dist, shift: q.clone().sub(p), point: q };
        }
      }
    }
    return best;
  }

  _showJoint(j) {
    this.snapMark.visible = !!j;
    if (j) {
      this.snapMark.position.copy(j.point);
      this.snapMark.lookAt(this.stage.camera.position);
    }
  }

  // ------------------------------------------------------------ dragging
  _begin() {
    const s = this.sel;
    if (!s) return;
    s.start = this.proxy.position.clone();
    s.startRot = this.proxy.rotation.clone();
    s.startYaw = yawOf(this.proxy);
    if (s.type === "rig") {
      s.riders = [...this.stage.fixtures.values()].filter((i) => (i.data.mount || {}).rig === s.id)
        .map((i) => ({ inst: i, pos: i.holder.position.clone() }));
      const g = this.stage.built.items.get(s.id);
      s.group = g;
      s.group0 = g ? g.position.clone() : null;
      // a piece of a shape (circle, frame...): a move takes the whole shape
      // (venue_update moves the rest), so the preview shows it too
      const tag = s.item && s.item.group;
      s.mates = !tag ? [] : (this.venue.rigging || []).filter((r) => r.group === tag && r.id !== s.id).map((r) => {
        const mg = this.stage.built.items.get(r.id);
        return { id: r.id, it: JSON.parse(JSON.stringify(r)), g: mg, g0: mg ? mg.position.clone() : null,
          riders: [...this.stage.fixtures.values()].filter((i) => (i.data.mount || {}).rig === r.id)
            .map((i) => ({ inst: i, pos: i.holder.position.clone() })) };
      }).filter((m) => m.g);
    } else if (s.type === "object") {
      const g = this.stage.built.items.get(s.id);
      s.group = g;
      s.group0 = g ? g.position.clone() : null;
      s.groupRot0 = g ? g.rotation.y : 0;
      s.pieces = !s.set ? [] : this.setOf(s.id).map((o) => this.stage.built.items.get(o.id)).filter(Boolean)
        .map((m) => ({ g: m, pos: m.position.clone(), rot: m.rotation.y }));
    } else if (s.type === "light") {
      const inst = this.stage.fixtures.get(s.head);
      s.others = (this.hooks.selectedHeads ? this.hooks.selectedHeads() : [s.head])
        .filter((h) => h !== s.head).map((h) => this.stage.fixtures.get(h)).filter(Boolean)
        .map((i) => ({ inst: i, pos: i.holder.position.clone() }));
      s.inst = inst;
    }
  }

  /** The DJ, a couch, a speaker dragged near a wall turns its back to it, and
   *  the DJ in a corner looks out of the corner; in the open it keeps the way
   *  it was turned. */
  _toWall() {
    const s = this.sel;
    if (!s || !s.start || s.type !== "object" || this.tc.mode !== "translate" || this.tc.axis === "Y") return;
    if (s.wall === undefined) {
      const set = s.set ? this.setOf(s.id) : [s.item], one = set.find((o) => o.kind === "dj_booth") || set.find((o) => HAS_BACK[o.kind]);
      s.wall = !one || (set.length === 1 && (one.y || 0) > 1.5) ? null : { one, flip: HAS_BACK[one.kind] < 0 };
      if (s.wall) {
        const as = s.wall.flip ? { ...one, rot: (one.rot || 0) + 180 } : one, dj = one.kind === "dj_booth";
        Object.assign(s.wall, { as, b: reach(set, as, dj && !set.some((o) => o.kind === "riser") ? 0.8 : 0), corners: dj,
          pts: this.venue.room && this.venue.room.width ? outlineOf(this.venue) : null });
      }
    }
    const w = s.wall;
    if (!w || !w.pts) return;
    const off = [w.as.x - s.start.x, w.as.z - s.start.z], p = this.proxy.position;
    const to = this._free ? null : toWall(w.pts, w.b, p.x + off[0], p.z + off[1], { corners: w.corners });
    this.proxy.rotation.y = s.startYaw;
    if (!to) return;
    const deg = to.rot - (w.as.rot || 0), [ox, oz] = turned(off[0], off[1], deg);
    p.x = to.x - ox; p.z = to.z - oz;
    this.proxy.rotation.y = s.startYaw - deg * Math.PI / 180;
  }

  _preview() {
    const s = this.sel;
    if (!s || !s.start) return;
    const d = this.proxy.position.clone().sub(s.start);
    if (s.type === "light") {
      const inst = s.inst;
      inst.data.x = this.proxy.position.x;
      inst.data.y = Math.max(0, this.proxy.position.y);
      inst.data.z = this.proxy.position.z;
      if (this.tc.mode === "rotate") {
        const e = new THREE.Euler().setFromQuaternion(this.proxy.quaternion, "YXZ");
        inst.data.rot = [Math.round(e.y * 180 / Math.PI), Math.round(-e.x * 180 / Math.PI)];
        this.stage._aimStatic(inst);
      } else {
        this.stage._place(inst);
        this.stage._aimStatic(inst);
        for (const o of s.others) {
          o.inst.holder.position.copy(o.pos).add(d);
        }
        const snap = nearestOnRig(this.venue.rigging || [], this.proxy.position);
        this.snapMark.visible = !!snap;
        if (snap) {
          this.snapMark.position.copy(snap.point);
          this.snapMark.lookAt(this.stage.camera.position);
        }
        s.snap = snap;
      }
    } else if (s.type === "rig" && s.group) {
      const it = s.item;
      if (this.tc.mode === "rotate" && (s.mates || []).length) {
        // a piece of a shape: the whole shape turns about its own middle
        const yaw = yawOf(this.proxy) - s.startYaw;
        const t = this._turnShape([{ it, g: s.group, g0: s.group0, riders: s.riders }, ...s.mates], yaw);
        const Y = new THREE.Vector3(0, 1, 0);
        for (const m of t.parts) {
          m.g.rotation.y = yaw;
          m.g.position.copy(m.g0).sub(t.mid).applyAxisAngle(Y, yaw).add(t.mid).add(t.shift);
          for (const r of m.riders) r.inst.holder.position.copy(r.pos).sub(t.mid).applyAxisAngle(Y, yaw).add(t.mid).add(t.shift);
        }
        this.handles.children.forEach((m, i) => m.position.copy(i === 0 ? t.ends[0].a : t.ends[0].b));
        s.yaw = yaw;
        s.shapeTurn = t;
      } else if (this.tc.mode === "rotate") {
        const yaw = yawOf(this.proxy) - s.startYaw;
        const turned = this._turnRig(it, yaw);
        const Y = new THREE.Vector3(0, 1, 0);
        // about its middle, then slid back inside the room the way the
        // engine will (so letting go doesn't jump)
        s.group.rotation.y = yaw;
        s.group.position.copy(s.group0).sub(turned.mid).applyAxisAngle(Y, yaw).add(turned.mid).add(turned.shift);
        for (const r of s.riders) r.inst.holder.position.copy(r.pos).sub(turned.mid).applyAxisAngle(Y, yaw).add(turned.mid).add(turned.shift);
        this.handles.children.forEach((m, i) => m.position.copy(i === 0 ? turned.a : turned.b));
        s.yaw = yaw;
        s.turned = turned;
      } else {
        const dd = this._rigDelta(it, d);
        // the gizmo stays on the piece where the room stops it
        this.proxy.position.copy(s.start).add(dd);
        s.group.position.copy(s.group0).add(dd);
        for (const r of s.riders) r.inst.holder.position.copy(r.pos).add(dd);
        for (const m of s.mates || []) {
          m.g.position.copy(m.g0).add(dd);
          for (const r of m.riders) r.inst.holder.position.copy(r.pos).add(dd);
        }
        this.handles.children.forEach((m, i) => m.position.set(...(i === 0 ? it.a : it.b)).add(dd));
        s.dd = dd;
      }
    } else if (s.type === "object" && s.set) {
      // the whole set, turned about its middle
      const yaw = yawOf(this.proxy) - s.startYaw, Y = new THREE.Vector3(0, 1, 0);
      for (const m of s.pieces) {
        m.g.position.copy(m.pos).sub(s.start).applyAxisAngle(Y, yaw).add(this.proxy.position);
        m.g.rotation.y = m.rot + yaw;
      }
      for (const l of this.handles.children) { l.position.copy(this.proxy.position); l.rotation.y = yaw; }
    } else if (s.type === "object" && s.group) {
      s.group.position.copy(s.group0).add(d);
      s.group.rotation.y = s.groupRot0 + (yawOf(this.proxy) - s.startYaw);
    } else if (s.type === "vertex") {
      const h = this.handles.children.find((m) => m.userData.handle === s.key);
      s.joint = s.parent.type === "rig" ? this._joint([this.proxy.position.clone()], s.parent.id) : null;
      this._showJoint(s.joint);
      if (h) h.position.copy(s.joint ? s.joint.point : this.proxy.position);
    } else if (s.type === "zone") {
      this.handles.children.forEach((m, i) => {
        const q = s.item.points[i];
        m.position.set(q[0] + d.x, m.position.y, q[1] + d.z);
      });
    } else if (s.type === "underlay" && this.stage.built.underlay) {
      const u = this.stage.built.underlay;
      u.position.set(this.proxy.position.x, 0.006, this.proxy.position.z);
      u.rotation.z = yawOf(this.proxy);
    }
    this.stage.dirty = true;
  }

  _end() {
    const s = this.sel;
    if (!s || !s.start) return;
    const p = this.proxy.position;
    const d = p.clone().sub(s.start);
    const r2 = (v) => Math.round(v * 100) / 100;
    const H = this.hooks;
    this.snapMark.visible = false;
    if (s.type === "light") {
      if (this.tc.mode === "rotate") {
        const e = new THREE.Euler().setFromQuaternion(this.proxy.quaternion, "YXZ");
        H.moveLight && H.moveLight(s.head, { rot: [Math.round(e.y * 180 / Math.PI), Math.round(-e.x * 180 / Math.PI)] });
      } else {
        const moves = [{ head: s.head, x: r2(p.x), y: r2(Math.max(0, p.y)), z: r2(p.z) }];
        for (const o of s.others) {
          const q = o.pos.clone().add(d);
          moves.push({ head: o.inst.head, x: r2(q.x), y: r2(Math.max(0, q.y)), z: r2(q.z) });
        }
        H.moveLights && H.moveLights(moves, s.snap ? { rig: s.snap.rig.id, t: s.snap.t } : null);
      }
    } else if (s.type === "rig") {
      const it = s.item;
      if (this.tc.mode === "rotate" && s.shapeTurn) {
        const e = s.shapeTurn.ends, v3 = (q) => [r2(q.x), r2(q.y), r2(q.z)];
        if (Math.abs(s.yaw || 0) > 1e-4) {
          H.updateItem && H.updateItem(s.id, { a: v3(e[0].a), b: v3(e[0].b),
            pieces: s.mates.map((m, i) => ({ id: m.id, a: v3(e[i + 1].a), b: v3(e[i + 1].b) })) });
        }
        s.shapeTurn = null;
      } else if (this.tc.mode === "rotate") {
        const t = s.turned || this._turnRig(it, yawOf(this.proxy) - s.startYaw);
        if (Math.abs(s.yaw || 0) > 1e-4) {
          H.updateItem && H.updateItem(s.id, { a: [r2(t.a.x), r2(t.a.y), r2(t.a.z)], b: [r2(t.b.x), r2(t.b.y), r2(t.b.z)] });
        }
        s.turned = null;
      } else {
        // the move rounded once, then added to both ends (each end rounded
        // on its own came out a few mm apart, and a shape's other pieces
        // didn't follow)
        const dd = s.dd || this._rigDelta(it, d);
        const m = [r2(dd.x), r2(dd.y), r2(dd.z)], r3 = (v) => Math.round(v * 1000) / 1000;
        const end = (e) => [r3(e[0] + m[0]), r3(Math.max(0, e[1] + m[1])), r3(e[2] + m[2])];
        H.updateItem && H.updateItem(s.id, { a: end(it.a), b: end(it.b) });
      }
    } else if (s.type === "object" && s.set) {
      const turn = Math.round(-(yawOf(this.proxy) - s.startYaw) * 180 / Math.PI);
      if (Math.hypot(d.x, d.z) > 0.005 || turn) H.moveSet && H.moveSet(s.id, { dx: r2(d.x), dz: r2(d.z), turn });
    } else if (s.type === "object") {
      // its heading in -180..180 (the engine keeps -360..360)
      let rot = Math.round(-yawOf(this.proxy) * 180 / Math.PI);
      rot = ((rot + 540) % 360) - 180;
      H.updateItem && H.updateItem(s.id, { x: r2(p.x), y: r2(Math.max(0, p.y)), z: r2(p.z), rot });
    } else if (s.type === "vertex") {
      const base = s.parent;
      if (base.type === "rig") {
        const q = s.joint ? s.joint.point : p;
        const end = [r2(q.x), r2(Math.max(0, q.y)), r2(q.z)];
        H.updateItem && H.updateItem(base.id, s.key === "a" ? { a: end } : { b: end });
      } else {
        const pts = base.item.points.map((q) => [...q]);
        pts[s.key] = [r2(p.x), r2(p.z)];
        H.updateItem && H.updateItem(base.id, { points: pts });
      }
    } else if (s.type === "zone") {
      const pts = s.item.points.map((q) => [r2(q[0] + d.x), r2(q[1] + d.z)]);
      H.updateItem && H.updateItem(s.id, { points: pts });
    } else if (s.type === "stage") {
      const st = this.venue.stage;
      H.updateStage && H.updateStage({ x: r2(p.x), z: r2(p.z - st.depth / 2) });
    } else if (s.type === "underlay") {
      H.updateUnderlay && H.updateUnderlay({ x: r2(p.x), z: r2(p.z), rot: Math.round(-yawOf(this.proxy) * 180 / Math.PI) });
    }
    s.start = null;
  }

  // ------------------------------------------------------------ picking
  _ray(ev) {
    const dom = this.stage.renderer.domElement;
    const r = dom.getBoundingClientRect();
    const v = new THREE.Vector2(((ev.clientX - r.left) / r.width) * 2 - 1, -((ev.clientY - r.top) / r.height) * 2 + 1);
    this.raycaster.setFromCamera(v, this.stage.camera);
    return this.raycaster;
  }

  floorPoint(ev, y = 0) {
    const ray = this._ray(ev).ray;
    const hit = ray.intersectPlane(new THREE.Plane(new THREE.Vector3(0, 1, 0), -y), new THREE.Vector3());
    return hit;
  }

  /** What is under the pointer: a handle, a light, a venue item, or floor. */
  pick(ev) {
    const rc = this._ray(ev);
    const handle = rc.intersectObjects(this.handles.children, false)[0];
    if (handle) return { type: "handle", key: handle.object.userData.handle };
    const inst = this.stage._hit(ev);
    if (inst) return { type: "light", head: inst.head };
    const built = this.stage.built;
    if (!built) return null;
    const targets = [];
    built.group.traverse((o) => {
      if (!o.isMesh || !o.visible || o.userData.crowd || o.userData.performer) return;
      if (o.userData.venueId || o.userData.venueKind === "stage") targets.push(o);
    });
    const hits = rc.intersectObjects(targets, false);
    for (const h of hits) {
      const u = h.object.userData;
      if (u.venueKind === "underlay" && !(built.zones && built.zones.visible)) {
        return { type: "underlay" };
      }
      if (u.zone && !(built.zones && built.zones.visible)) continue;
      if (u.venueKind === "stage") return { type: "stage" };
      if (u.venueKind === "underlay") return { type: "underlay" };
      if (u.venueId) return { type: "item", id: u.venueId };
    }
    return null;
  }

  /** A click in arrange mode (not a drag, not on the gizmo). */
  click(ev) {
    if (this.draw) return this._drawClick(ev);
    if (this.tc.object && this.tc.axis) return;  // the click was on the gizmo
    let got = this.pick(ev);
    if (got && this._locked(got)) got = null;              // a locked layer: not picked
    if (ev.shiftKey && got && got.type === "item") {
      const f = this._item(got.id);
      if (f && f.key !== "zones") return this.toggleMulti(got.id);
    }
    if (!got) { this.select(null); return; }
    if (got.type === "handle") return this.selectHandle(got.key);
    if (got.type === "light" && this.hooks.pickLight) this.hooks.pickLight(got.head, ev);
    this.select(got);
  }

  /** Is what was clicked on a locked layer (stage.layers)? */
  _locked(got) {
    const L = (k) => this.stage.layerOf && this.stage.layerOf(k).lock;
    if (got.type === "light") return L("lights");
    if (got.type === "stage") return L("room");
    if (got.type === "item") {
      const f = this._item(got.id);
      return !!f && L(f.key === "rigging" ? "rigging" : f.key === "zones" ? "zones" : "objects");
    }
    return false;
  }

  // ------------------------------------------------------------ drawing
  /** Start drawing: kind is "outline", "zone", "measure", or a drafted
   *  object - "door" (two clicks along a wall), "balcony" (two corners),
   *  "pillar" (each click places one, until Enter / Esc). */
  startDraw(kind, opts = {}) {
    this.cancelDraw();
    this.select(null);
    const mat = new THREE.LineBasicMaterial({ color: kind === "measure" ? 0x22d3ee : kind in TWO_CLICK || kind === "pillar" ? 0x60a5fa : 0xfbbf24,
      toneMapped: false, depthTest: false });
    const line = new THREE.Line(new THREE.BufferGeometry(), mat);
    line.renderOrder = 20;
    this.overlay.add(line);
    // (walls: `radius` rounds each corner made from now on - R)
    this.draw = { kind, points: [], radii: [], radius: +opts.radius || 0, lastRadius: +opts.radius || 0, line, opts, dots: new THREE.Group() };
    this.overlay.add(this.draw.dots);
    this._wireDrawMove();
    this.stage.dirty = true;
  }

  _wireDrawMove() {
    if (this._drawMove) return;
    this._drawMove = (ev) => {
      if (!this.draw) return;
      const p = this._snapPoint(ev);
      if (p) { this.draw.hover = p; this._updateLine(p); }
    };
    this._drawKey = (ev) => {
      const d = this.draw;
      if (!d) return;
      // R: rounded corners from here on (type a radius, Enter); R again: sharp
      if (d.kind === "outline" && (ev.key === "r" || ev.key === "R") && !ev.ctrlKey && !ev.metaKey) {
        ev.preventDefault(); ev.stopPropagation();
        if (d.radiusTyping || d.radius > 0) { d.radius = 0; d.radiusTyping = false; d.typed = ""; }
        else { d.radius = d.lastRadius || 1; d.radiusTyping = true; d.typed = ""; }
        this._updateLine(d.hover);
        return;
      }
      if (d.radiusTyping && /^[0-9.,]$/.test(ev.key)) {
        ev.preventDefault(); ev.stopPropagation();
        d.typed = (d.typed || "") + (ev.key === "," ? "." : ev.key);
        const r = parseFloat(d.typed);
        if (r >= 0) d.radius = r;
        this._updateLine(d.hover);
        return;
      }
      if (d.radiusTyping && (ev.key === "Enter" || ev.key === "Escape")) {
        ev.preventDefault(); ev.stopPropagation();
        d.radiusTyping = false;
        d.typed = "";
        if (d.radius > 0) d.lastRadius = d.radius;
        this._updateLine(d.hover);
        return;
      }
      // a typed length: the next wall exactly this long, towards the pointer
      if (/^[0-9.,]$/.test(ev.key) && d.points.length && (d.kind in LINEAR || d.kind === "zone")) {
        ev.preventDefault(); ev.stopPropagation();
        d.typed = (d.typed || "") + (ev.key === "," ? "." : ev.key);
        this._updateLine(d.hover);
        return;
      }
      if (ev.key === "Escape") {
        ev.stopPropagation();
        if (d.typed) { d.typed = ""; this._updateLine(d.hover); } else this.cancelDraw();
      }
      if (ev.key === "Enter") {
        ev.stopPropagation();
        const len = parseFloat(d.typed || "");
        if (d.typed && len > 0 && d.points.length) { d.typed = ""; this._placeTyped(len); } else this.finishDraw();
      }
      if (ev.key === "Backspace") {
        ev.preventDefault();
        if (d.typed) { d.typed = d.typed.slice(0, -1); this._updateLine(d.hover); return; }
        if (!d.points.length) return;
        d.points.pop();
        d.dots.remove(d.dots.children[d.dots.children.length - 1]);
        this._updateLine(d.hover);
      }
    };
    this.stage.renderer.domElement.addEventListener("pointermove", this._drawMove);
    window.addEventListener("keydown", this._drawKey, true);
  }

  _snapPoint(ev) {
    const p = this.floorPoint(ev, this.draw && this.draw.opts.y || 0);
    if (!p) return null;
    const grid = ev.altKey ? 0.01 : 0.1;
    p.x = Math.round(p.x / grid) * grid;
    p.z = Math.round(p.z / grid) * grid;
    const pts = this.draw ? this.draw.points : [];
    // onto a wall's corner, a truss end or the stage's corner when close
    if (!ev.altKey && this.stage.snapTargets) {
      const raw = this.floorPoint(ev, this.draw && this.draw.opts.y || 0) || p;
      let best = null;
      for (const [x, z] of this.stage.snapTargets().pts) {
        const d = Math.hypot(raw.x - x, raw.z - z);
        if (d < 0.3 && (!best || d < best.d)) best = { d, x, z };
      }
      if (best) { p.x = best.x; p.z = best.z; return p; }
    }
    // Walls are drawn like a plan: square to the last corner unless Shift
    // is held (a zone or a measurement the other way round: free unless
    // Shift squares it).
    const walls = this.draw && this.draw.kind in LINEAR;
    if (pts.length && (walls ? !ev.shiftKey : ev.shiftKey)) {
      const last = pts[pts.length - 1];
      const dx = p.x - last.x, dz = p.z - last.z;
      const ang = Math.atan2(dz, dx), q = Math.round(ang / (Math.PI / 4));
      if (walls && q % 2 !== 0) {
        // walls: a 45 degree wall too (the length to the grid's 10 cm)
        const len = Math.round(Math.hypot(dx, dz) / grid) * grid;
        p.x = Math.round((last.x + Math.cos(q * Math.PI / 4) * len) * 1000) / 1000;
        p.z = Math.round((last.z + Math.sin(q * Math.PI / 4) * len) * 1000) / 1000;
        return p;
      }
      if (Math.abs(dx) > Math.abs(dz)) p.z = last.z; else p.x = last.x;
      // line up with the first corner, so the last wall closes square
      const first = pts[0];
      if (pts.length >= 2) {
        if (p.z === last.z && Math.abs(p.x - first.x) < 0.35) p.x = first.x;
        if (p.x === last.x && Math.abs(p.z - first.z) < 0.35) p.z = first.z;
      }
    }
    return p;
  }

  /** The next corner `len` m from the last one, towards the pointer. */
  _placeTyped(len) {
    const d = this.draw;
    const last = d.points[d.points.length - 1];
    const to = d.hover || { x: last.x + 1, z: last.z };
    let dx = to.x - last.x, dz = to.z - last.z;
    const n = Math.hypot(dx, dz) || 1;
    dx /= n; dz /= n;
    const p = new THREE.Vector3(Math.round((last.x + dx * len) * 1000) / 1000, 0, Math.round((last.z + dz * len) * 1000) / 1000);
    this._addPoint(p);
  }

  _addPoint(p) {
    const d = this.draw;
    d.points.push(p);
    d.radii.push(d.radius || 0);
    const dot = new THREE.Mesh(this.handleGeo, this.handleMat);
    dot.scale.setScalar(0.6);
    dot.position.set(p.x, (d.opts.y || 0) + 0.03, p.z);
    d.dots.add(dot);
    this._updateLine(d.hover);
    if ((d.kind === "measure" || d.kind in TWO_CLICK) && d.points.length === 2) this.finishDraw();
  }

  _updateLine(hover) {
    const d = this.draw;
    let pts = d.points.map((q) => new THREE.Vector3(q.x, (d.opts.y || 0) + 0.03, q.z));
    if (hover) pts.push(new THREE.Vector3(hover.x, (d.opts.y || 0) + 0.03, hover.z));
    if (d.kind === "outline" && pts.length > 2 && d.radii.some((r) => r > 0)) {
      // the rounded corners as they will be (the first one once the room closes)
      const y = (d.opts.y || 0) + 0.03;
      pts = fillet(pts.map((q) => [q.x, q.z]), [...d.radii, 0], false).map(([x, z]) => new THREE.Vector3(x, y, z));
    }
    if (d.kind === "balcony" && pts.length === 2) {
      // the rectangle between the two corners
      const [a, b] = pts;
      pts.splice(1, 1, new THREE.Vector3(b.x, a.y, a.z), b, new THREE.Vector3(a.x, a.y, b.z), a.clone());
    } else if (d.kind === "pillar") {
      pts.length = 0;
    } else if (d.kind !== "measure" && !(d.kind in TWO_CLICK) && pts.length > 2) pts.push(pts[0].clone());
    d.line.geometry.dispose();
    d.line.geometry = new THREE.BufferGeometry().setFromPoints(pts);
    if (this.hooks.onDrawProgress) {
      const a = d.points[d.points.length - 1];
      const len = a && hover ? Math.hypot(hover.x - a.x, hover.z - a.z) : 0;
      const extra = d.kind !== "outline" ? ""
        : d.radiusTyping ? `corner radius: ${d.typed || d.radius}▏ m (Enter)`
          : d.radius > 0 ? `rounded corners ${d.radius} m (R: sharp)` : "";
      this.hooks.onDrawProgress(d.kind, d.points.length, len, d.radiusTyping ? "" : d.typed || "", extra);
    }
    this.stage.dirty = true;
  }

  _drawClick(ev) {
    const d = this.draw;
    const p = this._snapPoint(ev);
    if (!p) return;
    if (d.kind === "pillar") {
      // one at a time: placed at once, and the tool stays on for the next
      this.hooks.onDrawn && this.hooks.onDrawn("pillar", [[Math.round(p.x * 100) / 100, Math.round(p.z * 100) / 100]], d.opts);
      return;
    }
    if (d.kind !== "measure" && !(d.kind in TWO_CLICK) && d.points.length >= 3) {
      const first = d.points[0];
      if (Math.hypot(p.x - first.x, p.z - first.z) < 0.3) return this.finishDraw();   // closed the shape
    }
    this._addPoint(p);
  }

  finishDraw() {
    const d = this.draw;
    if (!d) return;
    let pts = d.points.map((q) => [Math.round(q.x * 100) / 100, Math.round(q.z * 100) / 100]);
    const kind = d.kind, opts = d.opts;
    if (kind === "outline" && pts.length >= 3) {
      const radii = [...d.radii];
      radii[0] = d.radius || 0;                    // the first corner is made as the room closes
      if (radii.some((r) => r > 0)) pts = fillet(pts, radii, true);
    }
    this.cancelDraw();
    if (kind === "measure" && pts.length === 2) {
      this.hooks.onMeasure && this.hooks.onMeasure(Math.hypot(pts[1][0] - pts[0][0], pts[1][1] - pts[0][1]), pts);
    } else if (kind in TWO_CLICK) {
      if (pts.length === 2) this.hooks.onDrawn && this.hooks.onDrawn(kind, pts, opts);
    } else if (pts.length >= 3) {
      this.hooks.onDrawn && this.hooks.onDrawn(kind, pts, opts);
    }
  }

  cancelDraw() {
    const d = this.draw;
    if (!d) return;
    this.overlay.remove(d.line, d.dots);
    d.line.geometry.dispose();
    this.draw = null;
    if (this.hooks.onDrawProgress) this.hooks.onDrawProgress(null, 0, 0);
    this.stage.dirty = true;
  }

  get drawing() { return !!this.draw; }
}
