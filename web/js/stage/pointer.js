// What the mouse, a finger and the keys do in the 3D view: what is under the
// pointer, picking lights and single cells, and aiming a light at a spot.  Part
// of Stage (stage.js).

import * as THREE from "three";
import { DEG, UP, X_AXIS } from "./look.js";
import { FLOOR_GRID, hitDistance } from "./venue.js";

export class PointerPart {
  /** What's under the pointer: the surface's point and which way it faces
   *  (the floor, a wall, the stage, an object, a person), or null. */
  pointAt(ev) {
    if (!this.built) return null;
    const r = this.renderer.domElement.getBoundingClientRect();
    this.pointer.set(((ev.clientX - r.left) / r.width) * 2 - 1, -((ev.clientY - r.top) / r.height) * 2 + 1);
    this.raycaster.setFromCamera(this.pointer, this.camera);
    const targets = [];
    // (seen: it and everything it hangs in shown - the crowd's group hides it)
    this.built.group.traverseVisible((o) => {
      if (!o.isMesh || o.userData.zone) return;
      if (o.userData.venueKind === "underlay" || o.userData.editOnly) return;
      targets.push(o);
    });
    const hit = this.raycaster.intersectObjects(targets, false)[0];
    if (!hit) return null;
    const n = hit.face ? hit.face.normal.clone().transformDirection(hit.object.matrixWorld) : UP.clone();
    if (hit.object.isInstancedMesh && hit.instanceId !== undefined && hit.face) {
      const m = new THREE.Matrix4();
      hit.object.getMatrixAt(hit.instanceId, m);
      n.copy(hit.face.normal).transformDirection(m).transformDirection(hit.object.matrixWorld);
    }
    // the side the camera sees (a plane seen from behind)
    if (n.dot(this.raycaster.ray.direction) > 0) n.negate();
    return { point: hit.point.clone(), normal: n.normalize(),
      kind: hit.object.userData.crowd ? "person" : hit.object.userData.performer ? "performer" : hit.object.userData.venueKind || "object" };
  }

  /** A light's throw: its beam from the lens to where it lands, the spot's
   *  ring where it lands, and "throw 8.2 m · 2.9 m across". */
  _beamInfo(head) {
    const inst = this.fixtures.get(head);
    const b = inst && inst.beams && inst.beams.find((x) => x.land && x.angle);
    if (!b || !b.hitN) return null;
    const end = b.origin.clone().addScaledVector(b.dir, b.land);
    const half = (b.angle / 2) * DEG;
    // the spot where the cone meets the surface it lands on: a ring
    const cos = Math.max(0.2, Math.abs(b.dir.dot(b.hitN)));
    const r = Math.tan(half) * b.land;
    const n = b.hitN.clone().normalize();
    const u = new THREE.Vector3().crossVectors(n, Math.abs(n.y) < 0.9 ? UP : X_AXIS).normalize();
    const v = new THREE.Vector3().crossVectors(n, u).normalize();
    // stretched along the way the beam slants onto the surface
    const along = b.dir.clone().projectOnPlane(n);
    const slant = along.lengthSq() > 1e-6 ? along.normalize() : u;
    const side = new THREE.Vector3().crossVectors(n, slant).normalize();
    const lines = [b.origin.clone(), end.clone()];
    const N = 40;
    let prev = null;
    for (let i = 0; i <= N; i++) {
      const a = (i / N) * Math.PI * 2;
      const q = end.clone().addScaledVector(slant, Math.cos(a) * r / cos).addScaledVector(side, Math.sin(a) * r).addScaledVector(n, 0.02);
      if (prev) lines.push(prev, q);
      prev = q;
    }
    void v;
    return { lines, at: end, text: `throw ${b.land.toFixed(1)} m · ${(2 * r).toFixed(1)} m across · ${b.angle.toFixed(0)}°` };
  }

  // ------------------------------------------------------ aim by hand
  /** Where a light's beam meets the room, lit or not: {from, at, n}. */
  landing(inst) {
    const beams = inst.beams.filter((b) => b.em && b.em.node && !b.em.laser);
    if (!beams.length) return null;
    const em = beams[beams.length >> 1].em;
    const from = em.node.getWorldPosition(new THREE.Vector3());
    const dir = em.dir.clone().transformDirection(em.node.matrixWorld).normalize();
    const hit = { kind: "", n: new THREE.Vector3() };
    const len = hitDistance(this.planes, this.boxes, from, dir, 60, this.segments, hit);
    return { from, at: from.clone().addScaledVector(dir, len), n: hit.kind ? hit.n : UP.clone() };
  }

  /** The spot in the room under the pointer: what the view shows there -
   *  the stage, an object, the floor, a far wall or the ceiling. */
  roomPoint(ev) {
    const r = this.renderer.domElement.getBoundingClientRect();
    this.pointer.set(((ev.clientX - r.left) / r.width) * 2 - 1, -((ev.clientY - r.top) / r.height) * 2 + 1);
    this.raycaster.setFromCamera(this.pointer, this.camera);
    const { origin, direction } = this.raycaster.ray;
    // (walls and planes count from the inside only: the near wall the
    // camera looks through is not in the way)
    const far = hitDistance(this.planes, null, origin, direction, 1000, this.segments);
    const p = this.surfacePoint(ev);
    const near = p ? p.distanceTo(origin) : Infinity;
    if (near <= far + 0.05) return p;
    return far < 999 ? origin.clone().addScaledVector(direction, far) : null;
  }

  /** Where the pointer is on the bare room - its floor (at height `y`), a
   *  wall, the ceiling - whatever stands in front: to drag along, so the
   *  way doesn't jump when the pointer passes over a bar or a table. */
  barePoint(ev, y = 0) {
    const r = this.renderer.domElement.getBoundingClientRect();
    this.pointer.set(((ev.clientX - r.left) / r.width) * 2 - 1, -((ev.clientY - r.top) / r.height) * 2 + 1);
    this.raycaster.setFromCamera(this.pointer, this.camera);
    const { origin, direction } = this.raycaster.ray;
    let far = hitDistance(this.planes, null, origin, direction, 1000, this.segments);
    const level = direction.y < -1e-4 ? (y - origin.y) / direction.y : -1;
    if (level > 0) far = Math.min(far, level);
    return far < 999 ? origin.clone().addScaledVector(direction, far) : null;
  }

  /** The light under a point of the screen (its number), or null. */
  headAt(clientX, clientY) {
    const inst = this._hit({ clientX, clientY });
    return inst ? inst.head : null;
  }

  /** Point out one light (a colour is held over it), or none. */
  setHover(head) {
    if (this.hover === head) return;
    this.hover = head;
    this.dirty = true;
  }

  /** The lights that get a ring to aim them by: the selected moving ones. */
  _aimable() {
    if (!this.opts.onAim || this.options.aimRings === false || this.editing || this.walking || this.filming || this.recording || this.pickOnce) return [];
    const out = [];
    for (const n of this.selected) {
      const inst = this.fixtures.get(n);
      const body = inst && inst.data.body;
      if (body && body.moving && inst.beams.length && !["laser", "atmos"].includes(body.type)) out.push(inst);
      if (out.length >= 32) break;                       // (dragging one moves them all, ring or no ring)
    }
    return out;
  }

  /** Every selected moving light has a ring where its beam lands: drag
   *  one and the lights follow, keeping their shape; with Shift they all
   *  go to the one spot. */
  _drawAim() {
    const list = this._aimable();
    if (!list.length && !this._aimLayer) return;
    if (!this._aimLayer) {
      this._aimLayer = document.createElement("div");
      this._aimLayer.className = "aim-rings";
      this.el.appendChild(this._aimLayer);
      this._aimLines = new THREE.LineSegments(new THREE.BufferGeometry(),
        new THREE.LineBasicMaterial({ color: 0x4fd0ee, transparent: true, opacity: 0.6, toneMapped: false, depthTest: false, depthWrite: false }));
      this._aimLines.renderOrder = 997;
      this._aimLines.frustumCulled = false;
      this.scene.add(this._aimLines);
      this._aimLand = new Map();
    }
    const layer = this._aimLayer;
    while (layer.children.length > list.length) layer.lastChild.remove();
    while (layer.children.length < list.length) layer.appendChild(this._aimRing());
    const land = this._aimLand;
    for (const n of [...land.keys()]) if (!list.some((i) => i.head === n)) land.delete(n);
    const w = this.el.clientWidth, h = this.el.clientHeight, now = performance.now();
    const pts = [];
    const screen = (v) => { const p = v.clone().project(this.camera); return [(p.x + 1) / 2 * w, (1 - p.y) / 2 * h, p.z]; };
    list.forEach((inst, i) => {
      const el = layer.children[i];
      const real = this.landing(inst);
      if (!real) { el.hidden = true; return; }
      // held, or just let go: the ring is where you put it while the light
      // is still on its way; then where it really points
      const held = land.get(inst.head);
      const keep = held && (held.drag || (now < held.until && held.at.distanceTo(real.at) > 0.15));
      if (held && !keep) land.delete(inst.head);
      if (keep && !held.drag) this.dirty = true;
      const at = keep ? held.at : real.at;
      const n = real.n, u = new THREE.Vector3().crossVectors(n, Math.abs(n.y) < 0.9 ? UP : X_AXIS).normalize();
      const v = new THREE.Vector3().crossVectors(n, u).normalize();
      pts.push(real.from, at);
      let prev = null;
      for (let k = 0; k <= 28; k++) {
        const a = (k / 28) * Math.PI * 2;
        const q = at.clone().addScaledVector(u, Math.cos(a) * 0.32).addScaledVector(v, Math.sin(a) * 0.32).addScaledVector(n, 0.02);
        if (prev) pts.push(prev, q);
        prev = q;
      }
      let [x, y, z] = screen(at);
      // from above, a light pointing straight down has its spot right under
      // it: its ring stands beside the light, so both can be dragged
      if (this.proj !== "per" && !(held && held.drag)) {
        const [lx, ly] = screen(inst.holder.position);
        if (Math.hypot(lx - x, ly - y) < 20) { x = lx + 18; y = ly + 18; }
      }
      el.hidden = z > 1;
      el.dataset.head = inst.head;
      const words = `Where ${inst.data.name || `light ${inst.head}`} points: drag it`;
      if (el.getAttribute("aria-label") !== words) el.setAttribute("aria-label", words);
      el.tabIndex = i ? -1 : 0;
      el.style.left = `${x.toFixed(1)}px`;
      el.style.top = `${y.toFixed(1)}px`;
    });
    this._aimLines.geometry.dispose();
    this._aimLines.geometry = new THREE.BufferGeometry().setFromPoints(pts.length ? pts : [new THREE.Vector3(), new THREE.Vector3()]);
    this._aimLines.visible = pts.length > 0;
  }

  _aimRing() {
    const el = document.createElement("button");
    el.type = "button";
    el.className = "aim-ring";
    el.title = "Drag: the lights follow. Shift: all of them to this one spot. The arrow keys move it a little";
    let d = null;
    const spots = () => {
      const m = new Map();
      for (const inst of this._aimable()) { const l = this.landing(inst); if (l) m.set(inst.head, (this._aimLand.get(inst.head) || l).at.clone()); }
      // (more lights than rings: they move along all the same)
      for (const n of this.selected) {
        const inst = this.fixtures.get(n);
        if (inst && !m.has(n) && inst.data.body && inst.data.body.moving && inst.beams.length) { const l = this.landing(inst); if (l) m.set(n, l.at); }
      }
      return m;
    };
    const move = (from, by, together, drag) => {
      const out = {};
      for (const [n, p] of from) {
        const at = together ? together.clone() : p.clone().add(by);
        if (at.y < 0) at.y = 0;
        this._aimLand.set(n, { at, drag, until: performance.now() + 1600 });
        out[n] = [at.x, at.y, at.z].map((v) => Math.round(v * 1000) / 1000);
      }
      this.dirty = true;
      return out;
    };
    el.addEventListener("pointerdown", (ev) => {
      if (ev.button !== 0) return;
      ev.preventDefault();
      ev.stopPropagation();
      const from = spots(), own = from.get(Number(el.dataset.head));
      const lies = this.landing(this.fixtures.get(Number(el.dataset.head)));
      const y = own && lies && lies.n.y > 0.5 ? own.y : 0, start = this.barePoint(ev, y);
      if (!start || !own) return;
      d = { from, start, y, moved: false, x: ev.clientX, y: ev.clientY, last: null };
      el.classList.add("held");
      try { el.setPointerCapture(ev.pointerId); } catch { /* old browsers */ }
    });
    el.addEventListener("pointermove", (ev) => {
      if (!d) return;
      if (!d.moved && Math.hypot(ev.clientX - d.x, ev.clientY - d.y) < 3) return;
      d.moved = true;
      const p = this.barePoint(ev, d.y), one = ev.shiftKey ? this.roomPoint(ev) : null;
      if (!p) return;
      d.last = move(d.from, p.sub(d.start), one, true);
      this.opts.onAim(d.last, false);
    });
    const end = () => {
      if (!d) return;
      const was = d;
      d = null;
      el.classList.remove("held");
      for (const l of this._aimLand.values()) { l.drag = false; l.until = performance.now() + 1600; }
      this.dirty = true;
      if (was.last) this.opts.onAim(was.last, true);
    };
    el.addEventListener("pointerup", end);
    el.addEventListener("pointercancel", end);
    el.addEventListener("lostpointercapture", end);
    el.addEventListener("keydown", (ev) => {
      const k = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] }[ev.key];
      if (!k) return;
      ev.preventDefault();
      ev.stopPropagation();
      // the way the picture lies: right is the view's right, up is away
      const right = new THREE.Vector3(1, 0, 0).applyQuaternion(this.camera.quaternion).setY(0).normalize();
      const away = new THREE.Vector3().crossVectors(UP, right).normalize();
      const step = ev.shiftKey ? 0.05 : 0.25;
      this.opts.onAim(move(spots(), right.multiplyScalar(k[0] * step).addScaledVector(away, -k[1] * step), null, false), true);
    });
    // the wheel still zooms with the pointer on a ring
    el.addEventListener("wheel", (ev) => { ev.preventDefault(); this.renderer.domElement.dispatchEvent(new WheelEvent("wheel", ev)); }, { passive: false });
    return el;
  }

  // --------------------------------------------------------- pick and drag
  _hit(ev) {
    const r = this.renderer.domElement.getBoundingClientRect();
    this.pointer.set(((ev.clientX - r.left) / r.width) * 2 - 1, -((ev.clientY - r.top) / r.height) * 2 + 1);
    this.raycaster.setFromCamera(this.pointer, this.camera);
    if (!this.layerOf("lights").show) return null;
    const picks = [...this.fixtures.values()].map((i) => i.pick);
    const hit = this.raycaster.intersectObjects(picks, false)[0];
    return hit ? this.fixtures.get(hit.object.userData.head) : null;
  }

  /** Heads whose light sits inside a screen rectangle (client px). */
  headsInRect(x0, y0, x1, y1) {
    const r = this.renderer.domElement.getBoundingClientRect();
    const [lx, hx] = [Math.min(x0, x1), Math.max(x0, x1)];
    const [ly, hy] = [Math.min(y0, y1), Math.max(y0, y1)];
    const v = new THREE.Vector3();
    const out = [];
    for (const inst of this.fixtures.values()) {
      if (!inst.pick) continue;
      inst.pick.getWorldPosition(v);
      v.project(this.camera);
      if (v.z > 1) continue;                                  // behind the camera
      const sx = r.left + (v.x + 1) / 2 * r.width, sy = r.top + (1 - v.y) / 2 * r.height;
      if (sx >= lx && sx <= hx && sy >= ly && sy <= hy) out.push(inst.head);
    }
    return out;
  }

  /** The head (1, 2...) of a multi-head light nearest a point on screen,
   *  or 0 for a light with one head. */
  cellAt(inst, cx, cy) {
    const r = this.renderer.domElement.getBoundingClientRect();
    this.rigGroup.updateMatrixWorld(true);
    const v = this._v1;
    const dist = () => {
      v.project(this.camera);
      return Math.hypot(r.left + (v.x + 1) / 2 * r.width - cx, r.top + (1 - v.y) / 2 * r.height - cy);
    };
    let best = 0, bestD = Infinity;
    // a bar's pixels (each cell drawn as a few of them)
    const n = (inst.data.body && inst.data.body.cells) || (inst.cur && inst.cur.cells ? inst.cur.cells.length : 0);
    const px = inst.sk.pixels;
    if (px && n > 1) {
      for (let i = 0; i < px.count; i++) {
        px.getMatrixAt(i, this._m4);
        v.set(0, 0, 0).applyMatrix4(this._m4).applyMatrix4(px.matrixWorld);
        const d = dist();
        if (d < bestD) { bestD = d; best = Math.floor(i * n / px.count) + 1; }
      }
      return best;
    }
    // a multi-head light's heads (each its own beam)
    const cells = inst.beams.filter((b) => b.em.cell !== undefined);
    if (cells.length < 2) return 0;
    for (const b of cells) {
      b.em.node.getWorldPosition(v);
      const d = dist();
      if (d < bestD) { bestD = d; best = b.em.cell + 1; }
    }
    return best;
  }

  /** Mark the heads picked by clicking (an accent ring on each). */
  setCells(head, cells) {
    this.cellPick = head && cells && cells.length ? { head: Number(head), cells: cells.map(Number) } : null;
    this.dirty = true;
  }

  /** Where head `k` (1, 2...) of a light is, in the room. */
  _cellPoint(inst, k, out) {
    const n = (inst.data.body && inst.data.body.cells) || (inst.cur && inst.cur.cells ? inst.cur.cells.length : 0);
    const px = inst.sk.pixels;
    if (px && n > 1) {
      out.set(0, 0, 0);
      let c = 0;
      for (let i = 0; i < px.count; i++) {
        if (Math.floor(i * n / px.count) + 1 !== k) continue;
        px.getMatrixAt(i, this._m4);
        out.add(this._v2.set(0, 0, 0).applyMatrix4(this._m4).applyMatrix4(px.matrixWorld));
        c++;
      }
      return c ? out.multiplyScalar(1 / c) : null;
    }
    const b = inst.beams.find((x) => x.em.cell === k - 1);
    return b ? b.em.node.getWorldPosition(out) : null;
  }

  _drawCellMarks() {
    const pick = this.cellPick;
    const inst = pick && this.selected.has(pick.head) ? this.fixtures.get(pick.head) : null;
    const want = inst ? pick.cells : [];
    if (!this._cellMarks) this._cellMarks = [];
    while (this._cellMarks.length < want.length) {
      const m = new THREE.Mesh(new THREE.RingGeometry(0.05, 0.075, 24), new THREE.MeshBasicMaterial({
        color: 0x2fd6f5, toneMapped: false, depthTest: false, transparent: true, side: THREE.DoubleSide }));
      m.renderOrder = 998;
      this.scene.add(m);
      this._cellMarks.push(m);
    }
    this._cellMarks.forEach((m, i) => {
      const p = i < want.length ? this._cellPoint(inst, want[i], m.position) : null;
      m.visible = !!p;
      if (p) m.lookAt(this.camera.position);
    });
  }

  _wirePointer() {
    const dom = this.renderer.domElement;
    let down = null;
    // Shift-drag draws a box: every light inside it is selected (the
    // orbit waits).  Captured first, so the orbit never starts.
    let box = null;
    // (Select box: a plain drag draws the box)
    dom.addEventListener("pointerdown", (ev) => {
      if (ev.button !== 0 || this.editing || this.pickOnce || !this.opts.onBox || this.walking) return;
      if (this._plotDragging) return;                        // a light is being moved (_plotDrag)
      if (!ev.shiftKey && !this.boxSelect) return;
      const wrap = dom.parentElement;
      const el = document.createElement("div");
      el.className = "stage-box";
      wrap.append(el);
      box = { x: ev.clientX, y: ev.clientY, el, moved: false };
      this.controls.enabled = false;
    }, true);
    dom.addEventListener("pointermove", (ev) => {
      if (!box) return;
      const r = dom.parentElement.getBoundingClientRect();
      box.moved = box.moved || Math.hypot(ev.clientX - box.x, ev.clientY - box.y) > 5;
      Object.assign(box.el.style, {
        left: `${Math.min(ev.clientX, box.x) - r.left}px`, top: `${Math.min(ev.clientY, box.y) - r.top}px`,
        width: `${Math.abs(ev.clientX - box.x)}px`, height: `${Math.abs(ev.clientY - box.y)}px`,
      });
    });
    const endBox = (ev) => {
      if (!box) return false;
      const b = box;
      box = null;
      b.el.remove();
      this.controls.enabled = true;
      if (!b.moved || !ev) return false;
      this.opts.onBox(this.headsInRect(b.x, b.y, ev.clientX, ev.clientY),
        { add: ev.ctrlKey || ev.metaKey || (this.boxSelect && ev.shiftKey) });
      return true;
    };
    window.addEventListener("pointerup", (ev) => { if (endBox(ev)) down = null; }, true);
    dom.addEventListener("pointercancel", () => endBox(null));
    dom.addEventListener("pointerdown", (ev) => {
      if (ev.button !== 0) return;
      const ed = this.editor;
      const onGizmo = ed && this.editing && !ed.drawing && ed.tc.object && ed.tc.axis;
      down = { x: ev.clientX, y: ev.clientY, gizmo: !!onGizmo };
    });
    dom.addEventListener("pointermove", (ev) => {
      this._lastPointer = [ev.clientX, ev.clientY];
      if (down) return;
      const inst = this._hit(ev);
      const h = inst ? inst.head : null;
      if (h !== this.hover) { this.hover = h; this.dirty = true; }
      dom.style.cursor = this.editing && this.editor && this.editor.drawing ? "crosshair"
        : inst && this.wire && this.opts.onMoveLights && !this.plotLocked ? "grab"
          : inst ? "pointer" : "";
    });
    const up = (ev) => {
      if (!down) return;
      const d0 = down;
      down = null;
      if (d0.gizmo || (this.editor && this.editor.busy)) return;
      if (Math.hypot(ev.clientX - d0.x, ev.clientY - d0.y) > 5) return;   // that was an orbit
      if (this.pickOnce) {
        const cb = this.pickOnce;
        this.pickOnce = null;
        dom.classList.remove("picking");
        const p = this.surfacePoint(ev);
        if (p) cb(p);
        return;
      }
      if (this.editing && this.editor) { this.editor.click(ev); return; }
      const inst = this._hit(ev);
      if (!inst) return;
      // the light is the one selected already: this click picks the head
      // (cell) of a multi-head light under the pointer
      const again = this.selected.size === 1 && this.selected.has(inst.head) && !ev.ctrlKey && !ev.metaKey;
      const cell = again ? this.cellAt(inst, ev.clientX, ev.clientY) : 0;
      if (cell && this.opts.onElement) {
        this.opts.onElement(inst.head, cell, { add: ev.shiftKey });
      } else if (this.opts.onPick) {
        this.opts.onPick(inst.head, { shift: ev.shiftKey, toggle: ev.ctrlKey || ev.metaKey });
      }
    };
    dom.addEventListener("pointerup", up);
    dom.addEventListener("pointercancel", () => { down = null; });
    dom.addEventListener("contextmenu", (ev) => {
      const inst = this.editing ? null : this._hit(ev);
      if (inst && this.opts.onMenu) { ev.preventDefault(); this.opts.onMenu(inst.head, ev); return; }
      // the plan's own menu: paste here, add a light here...
      if (!inst && this.wire && !this.editing && this.opts.onPlanMenu) {
        const p = this.planPointAt(ev.clientX, ev.clientY);
        if (p) { ev.preventDefault(); this.opts.onPlanMenu(p, ev); }
      }
    });
    dom.addEventListener("dblclick", (ev) => {
      if (this.editing && this.editor && this.editor.drawing) { this.editor.finishDraw(); return; }
      const inst = this._hit(ev);
      if (inst) this.frame([inst.head]);
    });
  }

  /** The traced floor plan is a drawing aid: shown while arranging. */
  _underlayVisibility() {
    // (a haze area's dashed box too: shown while arranging)
    if (this.built) this.built.group.traverse((o) => { if (o.userData && o.userData.editOnly) o.visible = !!this.editing; });
    // the metre grid is for arranging: else the floor is just its floor
    if (this.built && this.built.floorMat) this.built.floorMat.uniforms.uGrid.value = this.editing ? FLOOR_GRID : 0;
    const u = this.built && this.built.underlay;
    if (!u) return;
    const v = this.built.venue.underlay || {};
    u.visible = this.editing && v.show !== false;
    this.dirty = true;
  }

  /** The next click in the view reports the surface point under it. */
  pickPoint(cb) {
    this.pickOnce = cb;
    const dom = this.renderer.domElement;
    dom.classList.add("picking");
    const esc = (e) => {
      if (e.key !== "Escape") return;
      this.pickOnce = null;
      dom.classList.remove("picking");
      window.removeEventListener("keydown", esc, true);
    };
    window.addEventListener("keydown", esc, true);
  }

  /** Where a ray from the pointer lands: stage, riser, object or floor. */
  surfacePoint(ev) {
    const r = this.renderer.domElement.getBoundingClientRect();
    this.pointer.set(((ev.clientX - r.left) / r.width) * 2 - 1, -((ev.clientY - r.top) / r.height) * 2 + 1);
    this.raycaster.setFromCamera(this.pointer, this.camera);
    const targets = [];
    if (this.built) {
      this.built.group.traverse((o) => {
        if (!o.isMesh || !o.visible || o.userData.crowd || o.userData.performer || o.userData.zone) return;
        const k = o.userData.venueKind;
        if (k === "floor" || k === "stage" || (o.userData.venueId && k !== "underlay" && !["truss", "pipe", "tower", "ladder", "stand", "base"].includes(k))) targets.push(o);
      });
    }
    const hit = this.raycaster.intersectObjects(targets, false)[0];
    if (hit) return hit.point.clone();
    return this.raycaster.ray.intersectPlane(new THREE.Plane(new THREE.Vector3(0, 1, 0), 0), new THREE.Vector3());
  }

  /** Arrange mode: the editor owns clicks and shows its gizmo. */
  setEditing(on, editor) {
    if (editor) this.editor = editor;
    this.editing = !!on;
    if (this.sideLabels) this.sideLabels.visible = this.editing || !!this.options.zones;
    // Arrange works best from above, as a plan: it opens in the Top view
    // (any view works: Per for heights, Front / Side for trims)
    if (this.editing && this.proj === "per") this.setProjection("top");
    if (this.editor) {
      if (this.editor.tc) this.editor.tc.camera = this.camera;
      this.editor.setEnabled(this.editing);
    }
    this._underlayVisibility();
    this.dirty = true;
  }

  _wireKeys() {
    const dom = this.renderer.domElement;
    const views = { 1: "front", 2: "left", 3: "right", 4: "back", 5: "top", 6: "overview", 7: "dj" };
    // (the keys that play the show: app/shortcuts.js, the same switch)
    const keysOn = () => { try { return localStorage.getItem("haze.shortcuts") === "1"; } catch (e) { return false; } };
    dom.addEventListener("keydown", (ev) => {
      // (arrow keys move the selected lights in a flat view: always on)
      if (this._plotNudge(ev)) { ev.preventDefault(); ev.stopPropagation(); return; }
      // copy, paste and duplicate in a flat view (the usual keys: always on)
      if (this.wire && !this.editing && (ev.ctrlKey || ev.metaKey) && this.opts.onPlotEdit) {
        const k = ev.key.toLowerCase();
        if (k === "c" || k === "v" || k === "d") {
          const at = this._lastPointer && this.planPointAt(this._lastPointer[0], this._lastPointer[1]);
          this.opts.onPlotEdit({ c: "copy", v: "paste", d: "duplicate" }[k], at);
          ev.preventDefault(); ev.stopPropagation(); return;
        }
      }
      if (!keysOn()) return;
      if (views[ev.key]) { this.view(views[ev.key]); ev.preventDefault(); ev.stopPropagation(); }
      else if (ev.key === "0") { this.view("front"); ev.preventDefault(); ev.stopPropagation(); }
      else if (ev.key === "f" || ev.key === "F") {
        this.frame(this.selected.size ? [...this.selected] : null);
        ev.preventDefault(); ev.stopPropagation();
      }
    });
  }
}
