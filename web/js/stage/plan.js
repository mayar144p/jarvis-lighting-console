// The 3D view as a plan: lines instead of light, the grid, guides and measures,
// moving lights on the plan, the legend, and which layers are shown.  Part of
// Stage (stage.js).

import * as THREE from "three";
import { crowdWay } from "../djway.js";
import { curveSamples } from "./venue.js";
import { gridLines, PLOT_COLOURS, plotLine, WIRE, WIRE_BG, WIRE_RIG, WIRE_ROOM, WIRE_SEL, wireTint, wireUp } from "./wire.js";

/** The room's four sides written on the floor (Arrange, Zones): the DJ /
 *  stage end, the audience end, left and right as you look at the DJ
 *  from the dance floor - so building a venue, it is plain which end is
 *  which.  They follow where the desk knows the DJ is and which way the DJ
 *  faces (the DJ booth, a DJ zone or the stage, or as set - Room ▸ Which
 *  way round), each written just inside the room's own outline, whatever
 *  its shape (an L-shaped room's labels stay in the room). */
export function sideLabels(R, orient, outline) {
  const g = new THREE.Group();
  const label = (text, w, x, z, turn, y = 0) => {
    const c = document.createElement("canvas");
    c.width = 1024; c.height = 128;
    const ctx = c.getContext("2d");
    ctx.fillStyle = "rgba(47, 214, 245, 0.85)";
    ctx.font = "bold 72px system-ui, sans-serif";
    ctx.textAlign = "center"; ctx.textBaseline = "middle";
    ctx.fillText(text, 512, 66);
    const tex = new THREE.CanvasTexture(c);
    tex.colorSpace = THREE.SRGBColorSpace;
    const m = new THREE.Mesh(new THREE.PlaneGeometry(w, w / 8), new THREE.MeshBasicMaterial({ map: tex, transparent: true, depthWrite: false, toneMapped: false }));
    m.rotation.x = -Math.PI / 2;
    m.rotation.z = m.userData.turn = turn;
    m.position.set(x, y + 0.03, z);
    m.renderOrder = 3;
    m.userData.wireSkip = true;                        // (words on the plan too, not the outline of their sheet)
    g.add(m);
  };
  const W = Math.max(2, R.x1 - R.x0), D = Math.max(2, R.z1 - R.z0);
  const s = Math.min(W, D) * 0.45;
  const o = orient || {};
  const poly = outline && outline.length >= 3 ? outline : [[R.x0, R.z0], [R.x1, R.z0], [R.x1, R.z1], [R.x0, R.z1]];
  const inside = (x, z) => {
    let c = false;
    for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
      const [xi, zi] = poly[i], [xj, zj] = poly[j];
      if ((zi > z) !== (zj > z) && x < ((xj - xi) * (z - zi)) / (zj - zi) + xi) c = !c;
    }
    return c;
  };
  let cx = o.centre ? o.centre[0] : (R.x0 + R.x1) / 2, cz = o.centre ? o.centre[1] : (R.z0 + R.z1) / 2;
  if (!inside(cx, cz)) {
    // an L-shaped room's middle can be outside it: the floor's own middle
    let a = 0, sx = 0, sz = 0;
    for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
      const k = poly[j][0] * poly[i][1] - poly[i][0] * poly[j][1];
      a += k; sx += (poly[j][0] + poly[i][0]) * k; sz += (poly[j][1] + poly[i][1]) * k;
    }
    if (Math.abs(a) > 1e-6) { cx = sx / (3 * a); cz = sz / (3 * a); }
  }
  // the way the DJ faces (0 = +z, as the desk counts it), and the end of the
  // room the crowd is at: the names stand square to the walls, as on the maps,
  // also when the DJ looks out of a corner
  const face = ((o.front ?? 0) * Math.PI) / 180, look = [Math.sin(face), Math.cos(face)];
  const d = crowdWay(o.front), f = Math.atan2(d[0], d[1]);
  // from the middle, how far to the wall along u (the outline, else the box)
  const reach = (u) => {
    let best = Infinity;
    for (let i = 0; i < poly.length; i++) {
      const [ax, az] = poly[i], [bx, bz] = poly[(i + 1) % poly.length];
      const ex = bx - ax, ez = bz - az, den = u[0] * ez - u[1] * ex;
      if (Math.abs(den) < 1e-9) continue;
      const t = ((ax - cx) * ez - (az - cz) * ex) / den, k = ((ax - cx) * u[1] - (az - cz) * u[0]) / den;
      if (t > 0.05 && k >= -1e-6 && k <= 1 + 1e-6) best = Math.min(best, t);
    }
    return Number.isFinite(best) ? best : Math.min(W, D) / 2;
  };
  const at = (u, w, text, turn) => {
    const r = Math.max(0.5, reach(u) - w / 16 - 0.4);
    label(text, w, cx + u[0] * r, cz + u[1] * r, turn + f);
  };
  // the DJ's end is behind the DJ (against the way they face); the left as
  // you look at the DJ from the floor is the DJ's right
  if (o.booth && inside(o.booth[0], o.booth[2])) {
    // just in front of the DJ, not on the booth
    const k = Math.min(2.5, Math.hypot(cx - o.booth[0], cz - o.booth[2]) * 0.45);
    label("▲ DJ", s, o.booth[0] + look[0] * k, o.booth[2] + look[1] * k, face, Math.max(0, o.booth[1] - 1.7));
  } else at([-d[0], -d[1]], s, "▲ DJ / STAGE END", 0);
  at([d[0], d[1]], s, "AUDIENCE END", 0);
  at([-d[1], d[0]], s * 0.9, "LEFT", Math.PI / 2);
  at([d[1], -d[0]], s * 0.9, "RIGHT", -Math.PI / 2);
  g.visible = false;
  return g;
}

export class PlanPart {
  _setWire(on) {
    this.wire = !!on;
    this._wireDirty = true;
    this.el.classList.toggle("wire", this.wire);
    this.beamGroup.visible = !this.wire;
    if (!this.wire) {
      wireUp(this.venueGroup, false);
      wireUp(this.rigGroup, false);
      if (this._wireBeams) this._wireBeams.visible = false;
      this._applySky();
      this._applyHouse();
    } else {
      this._applySky();
      this.scene.background.setHex(WIRE_BG);
    }
    if (this._plotGrid) this._plotGrid.visible = this.wire && this.layerOf("grid").show;
    this._gridSig = null;
    this._drawLegend();
    this.dirty = true;
  }

  /** The line drawing for parts built since (a new light, a new truss). */
  _wireUpkeep() {
    if (!this._wireDirty) return;
    this._wireDirty = false;
    if (!this.wire) return;
    wireUp(this.venueGroup, true, WIRE_ROOM);
    // rigging and objects in grey, the room itself fainter, the lights white
    if (this.built && this.built.items) for (const g of this.built.items.values()) wireTint(g, WIRE_RIG);
    this._gridUpkeep();
    for (const inst of this.fixtures.values()) {
      if (inst.ring) inst.ring.userData.wireSkip = true;
      inst.wireSel = this.selected.has(inst.head);
      inst.wireMat = inst.wireSel ? WIRE_SEL : this._plotMat(inst);
      wireUp(inst.holder, true, inst.wireMat);
      wireTint(inst.holder, inst.wireMat);
    }
    this.applyLayers();
    this._drawLegend();
  }

  /** Lit beams in a line drawing: one thin line each, in its colour. */
  _wireBeamLines(segs) {
    if (!this._wireBeams) {
      const geo = new THREE.BufferGeometry();
      geo.setAttribute("position", new THREE.BufferAttribute(new Float32Array(6 * 512), 3));
      geo.setAttribute("color", new THREE.BufferAttribute(new Float32Array(6 * 512), 3));
      this._wireBeams = new THREE.LineSegments(geo, new THREE.LineBasicMaterial({ vertexColors: true, toneMapped: false }));
      this._wireBeams.frustumCulled = false;
      this.scene.add(this._wireBeams);
    }
    const geo = this._wireBeams.geometry;
    const pos = geo.attributes.position.array, col = geo.attributes.color.array;
    const n = Math.min(512, segs.length);
    for (let i = 0; i < n; i++) {
      const [o, d, len, r, g, b] = segs[i];
      pos.set([o.x, o.y, o.z, o.x + d.x * len, o.y + d.y * len, o.z + d.z * len], i * 6);
      col.set([r, g, b, r * 0.3, g * 0.3, b * 0.3], i * 6);
    }
    geo.setDrawRange(0, n * 2);
    geo.attributes.position.needsUpdate = true;
    geo.attributes.color.needsUpdate = true;
    this._wireBeams.visible = n > 0;
  }


  /** A flat view, drawn as a plot: the room, rigging and beams first, then
   *  the lights over them (a light under a truss is still seen from above,
   *  as on a paper plot); the marks on top of it all stay on top. */
  _renderPlot(cam) {
    const r = this.renderer, rig = this.rigGroup;
    rig.visible = false;
    r.render(this.scene, cam);
    rig.visible = true;
    const hide = [];
    for (const o of this.scene.children) {
      if (o === rig || !o.visible || o.isLight || o.renderOrder >= 998) continue;
      hide.push(o);
      o.visible = false;
    }
    const bg = this.scene.background, ac = r.autoClear;
    this.scene.background = null;
    r.autoClear = false;
    r.clearDepth();
    r.render(this.scene, cam);
    r.autoClear = ac;
    this.scene.background = bg;
    for (const o of hide) o.visible = true;
  }

  /** The grid under a flat view: a line every metre, every 5 m brighter,
   *  on the floor (Plan) or the back wall (Front) or side (Side). */
  _gridUpkeep() {
    const R = this.room;
    if (!R) return;
    const sig = [this.proj, R.x0, R.x1, R.z0, R.z1, R.h].join();
    if (sig === this._gridSig && this._plotGrid) return;
    this._gridSig = sig;
    if (this._plotGrid) {
      this._plotGrid.traverse((o) => { if (o.geometry) o.geometry.dispose(); });
      this.scene.remove(this._plotGrid);
    }
    let g;
    if (this.proj === "front") g = gridLines("x", R.x0, R.x1, "y", 0, R.h, R.z0 + 0.03);
    else if (this.proj === "side") g = gridLines("z", R.z0, R.z1, "y", 0, R.h, R.x0 + 0.03);
    else g = gridLines("x", R.x0, R.x1, "z", R.z0, R.z1, 0.004);
    g.visible = this.wire && this.layerOf("grid").show;
    this._plotGrid = g;
    this.scene.add(g);
  }

  /** Which way a drag in this flat view moves a light: the plane it slides
   *  in (Plan: level; Front: across and up; Side: along and up). */
  _plotPlane(at) {
    const n = this.proj === "front" ? new THREE.Vector3(0, 0, 1)
      : this.proj === "side" ? new THREE.Vector3(1, 0, 0) : new THREE.Vector3(0, 1, 0);
    return new THREE.Plane().setFromNormalAndCoplanarPoint(n, at);
  }

  /** The rig piece a light dropped at `p` would hang on, as this flat view
   *  sees it (from above only its plan counts, from the front its height
   *  and across...): {rig, point} or null. */
  _plotRigNear(p) {
    const rigs = (this.built && this.built.venue && this.built.venue.rigging) || [];
    const keep = this.proj === "front" ? ["x", "y"] : this.proj === "side" ? ["z", "y"] : ["x", "z"];
    let best = null;
    for (const r of rigs) {
      if (!["truss", "pipe", "tower", "ladder", "stand"].includes(r.kind)) continue;
      const reach = 0.45 + (r.size || 0.3) / 2;
      for (const q of curveSamples(r, 0.1)) {
        const dd = Math.hypot(q[keep[0]] - p[keep[0]], q[keep[1]] - p[keep[1]]);
        if (dd <= reach && (!best || dd < best.d)) best = { rig: r, point: q, d: dd };
      }
    }
    return best;
  }

  /** In a flat view a light is moved by dragging it: press on it and drag
   *  (the selected lights move together if it is one of them).  It snaps
   *  to 5 cm and, dropped on a truss or pipe, hangs on it; hold Alt for
   *  neither.  Esc while dragging puts it back.  Moves are one undo step
   *  (opts.onMoveLights). */
  _plotDrag() {
    const dom = this.renderer.domElement;
    let d = null;
    const rayAt = (ev, plane) => {
      const r = dom.getBoundingClientRect();
      this.pointer.set(((ev.clientX - r.left) / r.width) * 2 - 1, -((ev.clientY - r.top) / r.height) * 2 + 1);
      this.raycaster.setFromCamera(this.pointer, this.camera);
      return this.raycaster.ray.intersectPlane(plane, new THREE.Vector3());
    };
    const tag = () => {
      if (!this._dragTag) {
        this._dragTag = document.createElement("div");
        this._dragTag.className = "stage-dragtag";
        this.el.appendChild(this._dragTag);
      }
      return this._dragTag;
    };
    const mark = () => {
      if (!this._dragMark) {
        const m = new THREE.Mesh(new THREE.RingGeometry(0.16, 0.24, 32),
          new THREE.MeshBasicMaterial({ color: 0x4fd0ee, toneMapped: false, depthTest: false, transparent: true, side: THREE.DoubleSide }));
        m.renderOrder = 999;
        m.visible = false;
        this.scene.add(m);
        this._dragMark = m;
      }
      return this._dragMark;
    };
    const finish = (commit) => {
      if (!d) return;
      const g = d;
      d = null;
      this._plotDragging = false;
      this.controls.enabled = true;
      dom.classList.remove("plot-dragging");
      dom.style.cursor = "";
      if (this._dragTag) this._dragTag.style.display = "none";
      if (this._dragMark) this._dragMark.visible = false;
      this._showGuides([]);
      this.dirty = true;
      if (!g.moved) return;
      if (!commit) {
        for (const o of g.list) o.inst.holder.position.copy(o.pos);
        return;
      }
      const r2 = (v) => Math.round(v * 100) / 100;
      const moves = g.list.map((o) => {
        const q = o.inst.holder.position;
        return { head: o.inst.head, x: r2(q.x), y: r2(Math.max(0, q.y)), z: r2(q.z) };
      });
      this.opts.onMoveLights(moves, g.snap ? g.snap.rig.id : null);
    };
    dom.addEventListener("pointerdown", (ev) => {
      if (ev.button !== 0 || !this.wire || !this.opts.onMoveLights || this.plotLocked) return;
      if (this.editing || this.pickOnce || this.walking) return;
      if (ev.shiftKey || ev.ctrlKey || ev.metaKey) return;
      const inst = this._hit(ev);
      if (!inst) return;
      const plane = this._plotPlane(inst.holder.position);
      const p0 = rayAt(ev, plane);
      if (!p0) return;
      const heads = this.selected.has(inst.head) ? [...this.selected] : [inst.head];
      const list = heads.map((h) => this.fixtures.get(h)).filter(Boolean)
        .map((i) => ({ inst: i, pos: i.holder.position.clone() }));
      d = { x: ev.clientX, y: ev.clientY, plane, p0, lead: inst, lead0: inst.holder.position.clone(), list, moved: false, snap: null };
      this._plotDragging = true;
      this.controls.enabled = false;              // the press is the light's, not the camera's
    }, true);
    dom.addEventListener("pointermove", (ev) => {
      if (!d) return;
      if (!d.moved) {
        if (Math.hypot(ev.clientX - d.x, ev.clientY - d.y) < 5) return;
        d.moved = true;
        dom.classList.add("plot-dragging");
        dom.style.cursor = "grabbing";
        try { dom.setPointerCapture(ev.pointerId); } catch { /* old browsers */ }
        // dragging a light that wasn't selected selects it
        if (!this.selected.has(d.lead.head) && this.opts.onPick) this.opts.onPick(d.lead.head, {});
      }
      const p = rayAt(ev, d.plane);
      if (!p) return;
      const want = d.lead0.clone().add(p.sub(d.p0));
      if (!ev.altKey) for (const k of ["x", "y", "z"]) want[k] = Math.round(want[k] * 20) / 20;
      want.y = Math.max(0, want.y);
      // line up with the other lights and the room's centre line (a guide shows it)
      d.guides = ev.altKey ? [] : this._plotGuides(want, new Set(d.list.map((o) => o.inst.head)));
      this._showGuides(d.guides);
      const delta = want.sub(d.lead0);
      for (const o of d.list) {
        o.inst.holder.position.copy(o.pos).add(delta);
        o.inst.holder.position.y = Math.max(0, o.inst.holder.position.y);
      }
      const lead = d.lead.holder.position;
      d.snap = ev.altKey ? null : this._plotRigNear(lead);
      const m = mark();
      m.visible = !!d.snap;
      if (d.snap) {
        m.position.copy(d.snap.point);
        m.quaternion.copy(this.camera.quaternion);
      }
      const t = tag();
      const r = this.el.getBoundingClientRect();
      const n = d.list.length;
      const at = this.proj === "front" ? `x ${lead.x.toFixed(2)}  ·  height ${lead.y.toFixed(2)} m`
        : this.proj === "side" ? `z ${lead.z.toFixed(2)}  ·  height ${lead.y.toFixed(2)} m`
          : `x ${lead.x.toFixed(2)}  ·  z ${lead.z.toFixed(2)} m`;
      t.textContent = `${n > 1 ? n + " lights" : "Light " + d.lead.head}   ${at}`
        + (d.snap ? `   →  on ${d.snap.rig.name || d.snap.rig.id}` : "");
      t.style.display = "";
      t.style.left = `${ev.clientX - r.left + 14}px`;
      t.style.top = `${ev.clientY - r.top + 16}px`;
      this.dirty = true;
      ev.stopPropagation();
    }, true);
    window.addEventListener("pointerup", () => finish(true), true);
    dom.addEventListener("pointercancel", () => finish(false), true);
    window.addEventListener("keydown", (e) => {
      if (e.key === "Escape" && d) { e.stopPropagation(); finish(false); }
    }, true);
  }



  /** What things line up with on the plan (and in the drawing tools): the
   *  room's corners, each rig piece's ends, the stage's edges, objects'
   *  middles - as values per axis, and as plan points [x, z]. */
  snapTargets() {
    const v = this.built && this.built.venue;
    if (this._snapFor === v && this._snap) return this._snap;
    const T = { x: [], y: [], z: [], pts: [] };
    const pt = (x, z) => { T.x.push(x); T.z.push(z); T.pts.push([x, z]); };
    if (v) {
      for (const c of (this._outline || [])) pt(c[0], c[1]);
      if (!this._outline && this.room) {
        const R = this.room;
        for (const x of [R.x0, R.x1]) for (const z of [R.z0, R.z1]) pt(x, z);
      }
      for (const r of v.rigging || []) {
        for (const e of [r.a, r.b]) if (e) { pt(e[0], e[2]); T.y.push(e[1]); }
      }
      const st = v.stage;
      if (st) {
        for (const x of [st.x - st.width / 2, st.x, st.x + st.width / 2]) for (const z of [st.z, st.z + st.depth]) pt(x, z);
        T.y.push(st.height || 0);
      }
      for (const o of v.objects || []) if (typeof o.x === "number") pt(o.x, o.z);
    }
    this._snap = T;
    this._snapFor = v;
    return T;
  }

  /** The point of the plan under a screen point: on the floor (Plan),
   *  or on the plane through the room's middle (Front, Side). */
  planPointAt(cx, cy, through = null) {
    const dom = this.renderer.domElement, r = dom.getBoundingClientRect();
    this.pointer.set(((cx - r.left) / r.width) * 2 - 1, -((cy - r.top) / r.height) * 2 + 1);
    this.raycaster.setFromCamera(this.pointer, this.camera);
    const R = this.room;
    const at = through || new THREE.Vector3(R.cx || 0, 0, (R.z0 + R.z1) / 2);
    return this.raycaster.ray.intersectPlane(this._plotPlane(at), new THREE.Vector3());
  }



  // ------------------------------------------------- measurements on the plan
  /** Measurements that stay on the plan: [{a: [x, z], b: [x, z]}] (the
   *  floor), each a line with end ticks and its length. */
  setMeasures(list) {
    this.measures = (list || []).filter((m) => m && m.a && m.b);
    this._measureSig = null;
    this.dirty = true;
  }

  _drawMeasures() {
    if (!this._measureLayer) {
      this._measureLayer = document.createElement("div");
      this._measureLayer.className = "stage-measures";
      this.el.appendChild(this._measureLayer);
      const geo = new THREE.BufferGeometry();
      this._measureLines = new THREE.LineSegments(geo, new THREE.LineBasicMaterial({ color: 0xf0a93a, toneMapped: false, depthTest: false }));
      this._measureLines.renderOrder = 999;
      this._measureLines.frustumCulled = false;
      this.scene.add(this._measureLines);
    }
    const list = [...(this.measures || [])];
    const tags = [];
    // the room's own sizes, outside its walls (Show → Room sizes)
    if (this.options.roomSizes && this.wire && this.room) {
      const R = this.room, off = 0.8;
      if (this.proj === "front") {
        tags.push({ a: new THREE.Vector3(R.x0, -off, R.z1), b: new THREE.Vector3(R.x1, -off, R.z1) });
        tags.push({ a: new THREE.Vector3(R.x1 + off, 0, R.z1), b: new THREE.Vector3(R.x1 + off, R.h, R.z1) });
      } else if (this.proj === "side") {
        tags.push({ a: new THREE.Vector3(R.x1, -off, R.z0), b: new THREE.Vector3(R.x1, -off, R.z1) });
        tags.push({ a: new THREE.Vector3(R.x1, 0, R.z1 + off), b: new THREE.Vector3(R.x1, R.h, R.z1 + off) });
      } else {
        tags.push({ a: new THREE.Vector3(R.x0, 0.01, R.z0 - off), b: new THREE.Vector3(R.x1, 0.01, R.z0 - off) });
        tags.push({ a: new THREE.Vector3(R.x1 + off, 0.01, R.z0), b: new THREE.Vector3(R.x1 + off, 0.01, R.z1) });
      }
    }
    for (const m of list) tags.push({ a: new THREE.Vector3(m.a[0], 0.02, m.a[1]), b: new THREE.Vector3(m.b[0], 0.02, m.b[1]) });
    // one selected light: how far it throws and how wide the beam lands
    const beam = this.selected.size === 1 && this.options.beamInfo !== false ? this._beamInfo([...this.selected][0]) : null;
    const pts = [];
    const tick = 0.18;
    for (const t of tags) {
      pts.push(t.a, t.b);
      const d = t.b.clone().sub(t.a);
      const n = new THREE.Vector3().crossVectors(d, this.camera.getWorldDirection(new THREE.Vector3())).normalize().multiplyScalar(tick);
      pts.push(t.a.clone().add(n), t.a.clone().sub(n), t.b.clone().add(n), t.b.clone().sub(n));
    }
    if (beam) pts.push(...beam.lines);
    const geo = this._measureLines.geometry;
    geo.setFromPoints(pts.length ? pts : [new THREE.Vector3(), new THREE.Vector3()]);
    this._measureLines.visible = pts.length > 0;
    // the lengths, in the middle of each line
    const w = this.el.clientWidth, h = this.el.clientHeight;
    const labels = tags.map((t) => ({ at: t.a.clone().add(t.b).multiplyScalar(0.5), text: `${t.a.distanceTo(t.b).toFixed(2)} m` }));
    if (beam) labels.push({ at: beam.at, text: beam.text, beam: true });
    const layer = this._measureLayer;
    while (layer.children.length > labels.length) layer.lastChild.remove();
    while (layer.children.length < labels.length) layer.appendChild(document.createElement("div"));
    labels.forEach((l, i) => {
      const el = layer.children[i];
      const p = l.at.clone().project(this.camera);
      el.className = "stage-measure" + (l.beam ? " throw" : "");
      if (el.textContent !== l.text) el.textContent = l.text;
      el.style.left = `${((p.x + 1) / 2 * w).toFixed(1)}px`;
      el.style.top = `${((1 - p.y) / 2 * h).toFixed(1)}px`;
      el.style.display = p.z > 1 ? "none" : "";
    });
  }

  // ------------------------------------------------- layers and plot colours
  /** What each layer shows and whether it can be picked / moved:
   *  {room, rigging, objects, zones, lights, grid}: {show, lock}. */
  setLayers(layers) {
    this.layers = { ...(this.layers || {}), ...layers };
    this.plotLocked = !!(this.layers.lights && this.layers.lights.lock);
    this.applyLayers();
  }

  layerOf(kind) {
    const L = this.layers || {};
    return L[kind] || { show: true, lock: false };
  }

  /** Shows and hides the parts of the room by layer (after every build). */
  /** The room's 3D model (venue.shell): loaded once, put back in each
   *  rebuilt room, placed as the venue says. */
  _shellUpkeep(v) {
    const s = v && v.shell;
    if (!s || s.show === false || !this.opts.loadShell) {
      if (this._shell) this._shell.holder.removeFromParent();
      return;
    }
    const key = s.id + "." + s.type;
    if (!this._shell || this._shell.key !== key) {
      if (this._shell) this._shell.holder.removeFromParent();
      const holder = new THREE.Group();
      const inner = new THREE.Group();
      holder.add(inner);
      holder.userData.venueKind = "shell";
      const sh = { key, holder, inner, ready: false, error: null };
      this._shell = sh;
      Promise.all([import("./shell.js"), this.opts.loadShell(s.id)])
        .then(([m, bytes]) => m.parseShell(bytes, s.type))
        .then((obj) => {
          if (this._shell !== sh) return;
          inner.add(obj);
          sh.ready = true;
          this._shellPlace();
          this.applyLayers();
          this._wireDirty = true;
          this.dirty = true;
          if (this.opts.onShell) this.opts.onShell(this.shellInfo());
        })
        .catch((e) => { sh.error = String(e && e.message || e); if (this.opts.onShell) this.opts.onShell(this.shellInfo()); });
    }
    this._shellSpec = s;
    if (this.built && this.built.group) this.built.group.add(this._shell.holder);
    this._shellPlace();
  }

  _shellPlace() {
    const sh = this._shell, s = this._shellSpec;
    if (!sh || !sh.ready || !s) return;
    import("./shell.js").then((m) => { m.placeShell(sh.holder, sh.inner, s); this._wireDirty = true; this.dirty = true; });
  }

  /** The loaded room model as it is placed: its size in metres, its box,
   *  and the size it would be at scale 1 (for the units). */
  shellInfo() {
    const sh = this._shell;
    if (!sh) return null;
    if (!sh.ready) return { ready: false, error: sh.error };
    const box = new THREE.Box3().setFromObject(sh.inner.children[0] || sh.inner);
    sh.holder.updateMatrixWorld(true);
    const placed = new THREE.Box3().setFromObject(sh.holder);
    const raw = box.getSize(new THREE.Vector3()).divideScalar(sh.holder.scale.x || 1);
    return { ready: true, raw: raw.toArray(), min: placed.min.toArray(), max: placed.max.toArray(), size: placed.getSize(new THREE.Vector3()).toArray() };
  }

  applyLayers() {
    const b = this.built;
    if (b && b.group) {
      const v = b.venue || {};
      const rigIds = new Set((v.rigging || []).map((r) => r.id));
      const owner = new Map();
      if (b.items) for (const [id, g] of b.items) owner.set(g, rigIds.has(id) ? "rigging" : "objects");
      for (const c of b.group.children) {
        let kind = owner.get(c);
        if (!kind) {
          let zone = false;
          c.traverse((o) => { if (o.userData && (o.userData.zone || o.userData.venueKind === "zone")) zone = true; });
          kind = zone ? "zones" : "room";
        }
        if (c.userData.layerVis === undefined) c.userData.layerVis = c.visible;
        const want = this.layerOf(kind).show;
        // (a zone keeps its own on / off: the Zones button)
        if (!want) c.visible = false;
        else if (c.userData.layerHid) c.visible = true;
        c.userData.layerHid = !want;
      }
    }
    this.rigGroup.visible = this.layerOf("lights").show;
    if (this._plotGrid) this._plotGrid.visible = this.wire && this.layerOf("grid").show;
    this.dirty = true;
  }

  /** The colour of a light's lines on the plan: one colour, or by type,
   *  or by universe (this.options.plotColour). */
  _plotMat(inst) {
    const mode = this.options.plotColour || "plain";
    if (mode === "plain") return WIRE;
    const key = this._plotKey(inst, mode);
    const keys = this._plotKeys || (this._plotKeys = new Map());
    if (!keys.has(key)) keys.set(key, keys.size);
    return plotLine(keys.get(key));
  }

  _plotKey(inst, mode) {
    const d = inst.data || {};
    if (mode === "universe") return `Universe ${d.universe || 1}`;
    const t = (d.body && (d.body.label || d.body.type)) || "Light";
    return String(t).replace(/^./, (c) => c.toUpperCase());
  }

  /** A key in the corner of the plan when the lights are coloured. */
  _drawLegend() {
    const mode = this.options.plotColour || "plain";
    if (!this._legend) {
      this._legend = document.createElement("div");
      this._legend.className = "plot-legend";
      this.el.appendChild(this._legend);
    }
    const el = this._legend;
    if (!this.wire || mode === "plain") { el.hidden = true; return; }
    const keys = new Map();
    for (const inst of this.fixtures.values()) {
      const k = this._plotKey(inst, mode);
      keys.set(k, (keys.get(k) || 0) + 1);
    }
    const order = this._plotKeys || new Map();
    const rows = [...keys].sort((a, b) => (order.get(a[0]) ?? 99) - (order.get(b[0]) ?? 99)).map(([k, n]) => {
      const c = "#" + PLOT_COLOURS[(order.get(k) || 0) % PLOT_COLOURS.length].toString(16).padStart(6, "0");
      return `<div><i style="background:${c}"></i>${k.replace(/[<&]/g, "")} <span>${n}</span></div>`;
    });
    el.innerHTML = `<b>${mode === "universe" ? "By universe" : "By type"}</b>` + rows.join("");
    el.hidden = false;
  }

  /** Colour the plan's lights: "plain", "type" or "universe". */
  setPlotColour(mode) {
    this.options.plotColour = ["type", "universe"].includes(mode) ? mode : "plain";
    this._plotKeys = null;
    for (const inst of this.fixtures.values()) inst.wireMat = null;
    this._wireDirty = true;
    this.dirty = true;
  }

  /** A ring where lights dragged in from the list would land (`onRig`:
   *  on a truss, in the accent); null hides it. */
  dropPreview(p, onRig = false) {
    if (!this._dropMark) {
      const m = new THREE.Mesh(new THREE.RingGeometry(0.22, 0.32, 32).rotateX(-Math.PI / 2),
        new THREE.MeshBasicMaterial({ color: 0x4fd0ee, toneMapped: false, depthTest: false, transparent: true, side: THREE.DoubleSide }));
      m.renderOrder = 999;
      this.scene.add(m);
      this._dropMark = m;
    }
    const m = this._dropMark;
    m.visible = !!p;
    if (p) {
      m.position.copy(p);
      m.material.color.setHex(onRig ? 0x4fd0ee : 0xeceae4);
      if (this.proj === "front" || this.proj === "side") m.quaternion.copy(this.camera.quaternion).multiply(new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(1, 0, 0), Math.PI / 2));
      else m.quaternion.identity();
    }
    this.dirty = true;
  }

  /** The two axes a flat view shows (screen across, screen up). */
  _plotAxes() {
    return this.proj === "front" ? ["x", "y"] : this.proj === "side" ? ["z", "y"] : ["x", "z"];
  }

  /** Pull `p` onto the line of another light (or the centre line) when it
   *  is within 8 cm of it, on each of the view's two axes.  Returns the
   *  guide lines to show: [{axis, at}]. */
  _plotGuides(p, skip) {
    const out = [];
    const reach = 0.08;
    const T = this.snapTargets();
    for (const k of this._plotAxes()) {
      let best = null;
      const take = (v) => { const dd = Math.abs(p[k] - v); if (dd <= reach * 1.6 && (!best || dd < best.d)) best = { d: dd, v }; };
      if (k === "x") take(this.room.cx || 0);                    // the centre line
      for (const v of T[k]) take(v);                             // walls' corners, truss ends, the stage's edges
      if (best && best.d > reach * 1.6) best = null;
      const near = (v) => { const dd = Math.abs(p[k] - v); if (dd <= reach && (!best || dd < best.d)) best = { d: dd, v }; };
      for (const inst of this.fixtures.values()) if (!skip.has(inst.head)) near(inst.holder.position[k]);
      if (best) { p[k] = best.v; out.push({ axis: k, at: best.v }); }
    }
    return out;
  }

  _showGuides(list) {
    if (!this._guides) {
      const geo = new THREE.BufferGeometry();
      geo.setAttribute("position", new THREE.BufferAttribute(new Float32Array(12), 3));
      this._guides = new THREE.LineSegments(geo, new THREE.LineBasicMaterial({ color: 0xf5a524, toneMapped: false, depthTest: false, transparent: true, opacity: 0.85 }));
      this._guides.renderOrder = 999;
      this._guides.frustumCulled = false;
      this.scene.add(this._guides);
    }
    const R = this.room, a = this._guides.geometry.attributes.position;
    const span = { x: [R.x0 - 1, R.x1 + 1], y: [0, R.h + 1], z: [R.z0 - 1, R.z1 + 1] };
    const [u, v] = this._plotAxes();
    const third = ["x", "y", "z"].find((k) => k !== u && k !== v);
    const depth = third === "y" ? R.h + 0.5 : third === "z" ? R.z1 + 1 : R.x1 + 1;
    let n = 0;
    for (const g of list.slice(0, 2)) {
      const other = g.axis === u ? v : u;
      for (const end of span[other]) {
        const q = { x: 0, y: 0, z: 0 };
        q[g.axis] = g.at; q[other] = end; q[third] = depth;
        a.setXYZ(n++, q.x, q.y, q.z);
      }
    }
    this._guides.geometry.setDrawRange(0, n);
    a.needsUpdate = true;
    this._guides.visible = n > 0;
    this.dirty = true;
  }

  /** Arrow keys in a flat view move the selected lights 5 cm (Shift: 50 cm)
   *  the way the arrow points on screen; saved a moment after the last
   *  press (one undo step a burst). */
  _plotNudge(ev) {
    if (!this.wire || this.editing || this.plotLocked || !this.opts.onMoveLights || !this.selected.size) return false;
    const dirs = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, 1], ArrowDown: [0, -1] };
    const dd = dirs[ev.key];
    if (!dd) return false;
    const step = ev.shiftKey ? 0.5 : 0.05;
    const right = new THREE.Vector3(1, 0, 0).applyQuaternion(this.camera.quaternion);
    const up = new THREE.Vector3(0, 1, 0).applyQuaternion(this.camera.quaternion);
    const axisOf = (v) => {                        // the world axis nearest a screen direction
      const k = ["x", "y", "z"].reduce((b, c) => (Math.abs(v[c]) > Math.abs(v[b]) ? c : b), "x");
      return [k, Math.sign(v[k])];
    };
    const [k, sgn] = axisOf(dd[0] ? right : up);
    const move = (dd[0] || dd[1]) * sgn * step;
    const list = [...this.selected].map((h) => this.fixtures.get(h)).filter(Boolean);
    for (const inst of list) {
      inst.holder.position[k] = Math.round((inst.holder.position[k] + move) * 100) / 100;
      if (k === "y") inst.holder.position.y = Math.max(0, inst.holder.position.y);
    }
    this.dirty = true;
    clearTimeout(this._nudgeT);
    this._nudgeT = setTimeout(() => {
      const r2 = (v) => Math.round(v * 100) / 100;
      const moves = list.map((i) => ({ head: i.head, x: r2(i.holder.position.x), y: r2(i.holder.position.y), z: r2(i.holder.position.z) }));
      // still on its truss: it stays hung there (slid along it)
      const lead = list[0];
      const near = lead && this._plotRigNear(lead.holder.position);
      const own = lead && lead.data.mount && near && near.rig.id === lead.data.mount.rig ? near.rig.id : null;
      this.opts.onMoveLights(moves, own);
    }, 450);
    return true;
  }
}
