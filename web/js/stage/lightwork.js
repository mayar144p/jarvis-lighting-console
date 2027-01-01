// The light itself: every head driven by its look, its beams and gobos, the screens'
// glow, what bounces off the floor, and how bright a spot is.  Part of Stage
// (stage.js).

import * as THREE from "three";
import { DEFAULT_PAN, DEFAULT_TILT, DEG, hexLinear, lerp, mixLook, motorStep, strobeLevel, TRAVEL, turnOf, UP, X_AXIS } from "./look.js";
import { luxAt } from "./luxmap.js";
import { LIGHTS, MAX_BOUNCE } from "./materials.js";
import { SHADOW_SLOTS } from "./shadows.js";
import { hitDistance } from "./venue.js";

export class LightPart {
  /**
   * The light meter: the lux the rig puts on point `p` (a surface facing
   * `n`), worked out as the light map's shader does (luxmap.js) - the
   * lights as they are now, the distance, the angle, the beam's edge and
   * gobo, and anything solid in the way.  With `why`: {lux, by: Map(head ->
   * lux)}, each light's share.
   */
  luxAt(p, n = UP, why = false) {
    const blocked = (o, d, dist) => hitDistance(this.planes, this.boxes, o, d, dist + 0.2, this.segments);
    const atlas = this.gobos ? { canvas: this.gobos.canvas, version: this.gobos.version } : null;
    return luxAt(this._lightList || [], p, n, { blocked, atlas, why });
  }

  /**
   * Light readings for the AI and the light map (measure_light): `spots`
   * [{name, x, y, z, facing}] - facing "up" (the floor's light: what lands
   * on it), "audience" (a face on stage, towards the room) or "stage" (a
   * face in the room, towards the stage) - or, with none, the room's own
   * places: the stage, a face on it, and each zone at its middle.
   */
  luxReport(spots = null) {
    this._freshLights();
    const v = (this.built && this.built.venue) || {};
    const list = [];
    const front = this.stageFront || 0;
    const toward = (facing) => (facing === "audience" ? new THREE.Vector3(0, 0, 1)
      : facing === "stage" ? new THREE.Vector3(0, 0, -1) : UP.clone());
    if (Array.isArray(spots) && spots.length) {
      for (const s of spots.slice(0, 24)) {
        const x = +s.x || 0, z = +s.z || 0;
        const y = s.y === undefined || s.y === null ? this._groundAt(x, z) : +s.y;
        list.push({ name: String(s.name || `${x.toFixed(1)}, ${z.toFixed(1)}`).slice(0, 40), p: new THREE.Vector3(x, y, z), facing: s.facing || "up" });
      }
    } else {
      const st = v.stage;
      if (st) {
        const y = Math.max(0, st.height || 0) + 0.01;
        list.push({ name: "the stage (its floor, middle)", p: new THREE.Vector3(st.x, y, st.z + st.depth / 2), facing: "up" });
        list.push({ name: "a face on the stage (1.6 m up, towards the audience)", p: new THREE.Vector3(st.x, y + 1.6, st.z + st.depth * 0.6), facing: "audience" });
      }
      for (const zn of (v.zones || []).slice(0, 16)) {
        if (!zn.points || zn.points.length < 3) continue;
        const x = zn.points.reduce((a, q) => a + q[0], 0) / zn.points.length;
        const z = zn.points.reduce((a, q) => a + q[1], 0) / zn.points.length;
        const nm = zn.name || zn.kind || "zone";
        list.push({ name: `${nm} (floor, middle)`, p: new THREE.Vector3(x, this._groundAt(x, z), z), facing: "up" });
        if (zn.kind === "dj") list.push({ name: `${nm}: the DJ's face (1.6 m up)`, p: new THREE.Vector3(x, this._groundAt(x, z) + 1.6, z), facing: z > front ? "stage" : "audience" });
      }
      if (!list.length) list.push({ name: "the middle of the room (floor)", p: new THREE.Vector3(this.room.cx || 0, 0.01, (this.room.z0 + this.room.z1) / 2), facing: "up" });
    }
    return list.map(({ name, p, facing }) => {
      const r = this.luxAt(p, toward(facing), true);
      const top = [...r.by.entries()].sort((a, b) => b[1] - a[1]).slice(0, 4)
        .map(([head, lux]) => ({ light: head, lux: Math.round(lux) }));
      return { name, at: [+p.x.toFixed(2), +p.y.toFixed(2), +p.z.toFixed(2)], facing, lux: Math.round(r.lux), from: top };
    });
  }

  /** Are the lights where the desk sent them (no fade or move still going)? */
  lightsSettled() {
    for (const inst of this.fixtures.values()) if (!inst.settled || inst.moving) return false;
    return true;
  }

  /** A reading needs the lights as they are: when the 3D isn't drawing
   *  (its window hidden, a workspace without it), work them out once now,
   *  fades and moves at their end. */
  _freshLights() {
    const now = performance.now();
    if (now - (this._lastDraw || 0) < 300) return;
    const time = (now - this.t0) / 1000;
    const lights = [];
    for (const inst of this.fixtures.values()) {
      if (!inst.settled) { inst.cur = mixLook(inst.cur, inst.to, 1); inst.settled = true; inst.mixAt = now; }
      const m = inst.motor;
      if (m) {
        if (inst.cur.pan !== null && inst.cur.pan !== undefined) { m.pan.x = inst.cur.pan; m.pan.v = 0; }
        if (inst.cur.tilt !== null && inst.cur.tilt !== undefined) { m.tilt.x = inst.cur.tilt; m.tilt.v = 0; }
      }
      this._drive(inst, time, lights);
    }
    this.rigGroup.updateMatrixWorld(true);
    this._wireSegs = null;
    for (const inst of this.fixtures.values()) this._updateBeams(inst, time, lights);
    this._projectorLights(lights);
    this._uploadLights(lights);
  }

  /** The projectors as lights, with the rig's (projectors.js). */
  _projectorLights(lights) {
    this.projectors.update(lights, {
      hit: (o, d, cap) => hitDistance(this.planes, this.boxes, o, d, cap, this.segments),
      haze: this._hazeNow(), volumetric: this._volumetric(), lightMap: !!this.options.lightMap,
    });
  }

  /** LED screens: "the lights" draws every light's colour as a tile (a
   *  pixel-map mirror of the rig, in number order); a clip keeps the view
   *  rendering while it plays. */
  _drawScreens(now) {
    const list = this.built && this.built.screens;
    if (!list || !list.length) { this._screenGlow = []; return; }
    if (list.some((m) => m.material.userData.video)) this.dirty = true;
    if (now - (this._scrLast || 0) < 60) return;
    this._scrLast = now;
    if (now - (this._glowLast || 0) > 250) {
      this._glowLast = now;
      this._screenGlow = list.filter((m) => !m.userData.screen.projector).map((m) => this._screenLight(m)).filter(Boolean);
      this.projectors.sample();
    }
    const heads = [...this.fixtures.values()].sort((a, b) => a.head - b.head);
    const tiles = [];
    for (const inst of heads) {
      const L = inst.cur || {};
      const a = Math.min(1, inst.level || 0);
      if (L.cells && L.cells.length > 1) for (const c of L.cells) tiles.push([c.r, c.g, c.b, a]);
      else tiles.push([L.r || 0, L.g || 0, L.b || 0, a]);
    }
    for (const m of list) {
      const cv = m.material.userData.canvas;
      if (!cv) continue;
      const ctx = cv.getContext("2d");
      const W = cv.width, H = cv.height;
      ctx.fillStyle = "#000";
      ctx.fillRect(0, 0, W, H);
      const n = tiles.length;
      if (n) {
        const cols = Math.max(1, Math.ceil(Math.sqrt(n * W / H))), rows = Math.ceil(n / cols);
        const tw = W / cols, th = H / rows, gap = Math.max(1, Math.min(tw, th) * 0.06);
        tiles.forEach(([r, g, b, a], i) => {
          const k = 255 * Math.min(1, a * 1.2);
          ctx.fillStyle = `rgb(${Math.min(255, r * k) | 0},${Math.min(255, g * k) | 0},${Math.min(255, b * k) | 0})`;
          ctx.fillRect((i % cols) * tw + gap / 2, Math.floor(i / cols) * th + gap / 2, tw - gap, th - gap);
        });
      }
      m.material.map.needsUpdate = true;
    }
  }

  /** An LED screen as a soft light facing out from its face: what it shows,
   *  averaged (a few pixels of it), times its size. */
  _screenLight(m) {
    const u = m.material.userData || {};
    const src = u.canvas || (u.ndi && u.ndi.canvas) || (u.video) || (m.material.map && m.material.map.image);
    if (!src) return null;
    const c = this._avgCv || (this._avgCv = document.createElement("canvas"));
    c.width = c.height = 4;
    const ctx = this._avgCtx || (this._avgCtx = c.getContext("2d", { willReadFrequently: true }));
    let px;
    try {
      if (src.videoWidth === 0 || src.width === 0) return null;   // nothing playing yet
      ctx.drawImage(src, 0, 0, 4, 4);
      px = ctx.getImageData(0, 0, 4, 4).data;
    } catch (e) { return null; }                                // not readable (another site's picture)
    let r = 0, g = 0, b = 0;
    for (let i = 0; i < px.length; i += 4) { r += px[i]; g += px[i + 1]; b += px[i + 2]; }
    const col = this._c2.setRGB(r / 16 / 255, g / 16 / 255, b / 16 / 255, THREE.SRGBColorSpace);   // to linear
    if (col.r + col.g + col.b < 0.01) return null;
    const geo = m.geometry;
    if (!geo.boundingBox) geo.computeBoundingBox();
    m.updateWorldMatrix(true, false);
    const p = geo.boundingBox.getCenter(new THREE.Vector3()).applyMatrix4(m.matrixWorld);
    const nrm = new THREE.Vector3(0, 0, 1).transformDirection(m.matrixWorld);
    p.addScaledVector(nrm, 0.05);
    const prm = geo.parameters || {};
    const area = Math.max(0.2, (prm.width || 1) * (prm.height || 1));
    const k = 1.2 * area;
    return [p, nrm, col.r * k, col.g * k, col.b * k];
  }

  /** Apply one head's look to its model.  Returns true when it emits. */
  _drive(inst, time, lights) {
    const L = inst.cur;
    const sk = inst.sk;
    const body = inst.data.body || {};
    const moving = body.moving;
    if (moving || sk.gdtf) {
      const deg = L.deg || {};
      const pr = deg.pan || DEFAULT_PAN;
      const tr = deg.tilt || DEFAULT_TILT;
      // the motor: real-speed travel toward where the desk says
      const m = inst.motor || (inst.motor = { pan: { x: null, v: 0 }, tilt: { x: null, v: 0 }, last: time });
      const dt = Math.max(0, Math.min(0.1, time - m.last));
      m.last = time;
      const mv = L.mv || {};
      const [dp, dtl] = TRAVEL[body.type] || [3.0, 1.8];
      const px = motorStep(m.pan, L.pan, mv.p || dp, mv.s, dt);
      const tx = motorStep(m.tilt, L.tilt, mv.t || dtl, mv.s, dt);
      inst.moving = (L.pan !== null && px !== L.pan) || (L.tilt !== null && tx !== L.tilt);
      let pan = px === null ? 0 : lerp(pr[0], pr[1], px) * DEG;
      let tilt = tx === null ? 0 : lerp(tr[0], tr[1], tx) * DEG;
      // its own program: we can't know the real one - a slow wander says
      // "it's running something of its own"; endless rotation turns
      if (L.prog) {
        pan += Math.sin(time * 0.55 + inst.head) * 28 * DEG;
        tilt += Math.sin(time * 0.83 + inst.head * 1.7) * 14 * DEG;
      }
      if (L.spin) {
        if (L.spin.pan) pan += time * L.spin.pan * 200 * DEG;
        if (L.spin.tilt) tilt += time * L.spin.tilt * 160 * DEG;
      }
      if (sk.gdtf) {
        if (moving) { sk.setPan(pan); sk.setTilt(tilt); }
      } else {
        sk.pan.rotation.y = pan;
        sk.tilt.rotation.x = tilt;
      }
      if (sk.cells) {
        // each head of a multi-head light tilts (and pans, if it can) on
        // its own (no motor model)
        sk.cells.forEach((c, k) => {
          const cl = L.cells && L.cells[k];
          const ct = cl && cl.tilt !== null ? cl.tilt : tx;
          c.tilt.rotation.x = ct === null ? 0 : lerp(tr[0], tr[1], ct) * DEG;
          if (c.pan) c.pan.rotation.y = cl && cl.pan !== null ? lerp(pr[0], pr[1], cl.pan) * DEG - (sk.ownPan ? 0 : pan) : sk.ownPan ? pan : 0;
        });
      }
    }
    let a = L.a;
    if (L.prog) {
      // a program runs its own colours and often its own level: a slow
      // colour cycle, visibly lit
      a = Math.max(a, 0.6);
      const hue = (time * 0.12 + inst.head * 0.13) % 1;
      const c = this._c.setHSL(hue, 1, 0.5);
      L.r = c.r; L.g = c.g; L.b = c.b;
    }
    const lk = L.look || {};
    const scroll = lk.cscroll && lk.cscroll.cols && lk.cscroll.cols.length > 1 ? lk.cscroll : null;
    if (scroll) {
      // the colour wheel turning: its colours pass through the beam
      const n = scroll.cols.length, x = ((time * scroll.v) % n + n) % n, i = Math.floor(x), f = x - i;
      const c1 = hexLinear(scroll.cols[i], this._c), r1 = c1.r, g1 = c1.g, b1 = c1.b;
      const c2 = hexLinear(scroll.cols[(i + 1) % n], this._c);
      L.r = lerp(r1, c2.r, f); L.g = lerp(g1, c2.g, f); L.b = lerp(b1, c2.b, f);
    }
    // a real strobe only, at its real speed (look.js strobeLevel)
    const hz = L.hz || lk.shz || 0;
    if (hz > 0 && a > 0.002 && !this.options.calm) this._strobeNow = true;
    a *= strobeLevel(hz, lk.smode, inst.strobeT, time, inst.head, inst.strobe || (inst.strobe = { on: false }), !!this.options.calm);
    inst.strobeT = time;
    inst.level = a;
    const col = this._c.setRGB(L.r, L.g, L.b);
    for (const lens of sk.lenses) {
      lens.emissive.copy(col).multiplyScalar(a * 7);
    }
    if (sk.cells) {
      sk.cells.forEach((c, k) => {
        const cc = L.cells && L.cells[k];
        c.lens.emissive.setRGB(cc ? cc.r : L.r, cc ? cc.g : L.g, cc ? cc.b : L.b).multiplyScalar(a * 7);
      });
    }
    if (sk.pixels) {
      // a bar's cells / a blinder's bulbs: each its own cell's colour
      // (sent to the graphics card only when a colour changed: 124 lights
      // re-uploading every frame slowed the whole page)
      const px = sk.pixels, n = px.count, cs = L.cells && L.cells.length > 1 ? L.cells : null;
      const k = a * 3, arr = px.instanceColor.array;
      let changed = false;
      for (let i = 0; i < n; i++) {
        const cc = cs ? cs[Math.min(cs.length - 1, Math.floor(i * cs.length / n))] : L;
        const r = 0.04 + cc.r * k, g = 0.04 + cc.g * k, b = 0.045 + cc.b * k, j = i * 3;
        if (Math.abs(arr[j] - r) > 1e-3 || Math.abs(arr[j + 1] - g) > 1e-3 || Math.abs(arr[j + 2] - b) > 1e-3) {
          arr[j] = r; arr[j + 1] = g; arr[j + 2] = b;
          changed = true;
        }
      }
      if (changed) px.instanceColor.needsUpdate = true;
    }
    if (sk.spin && a > 0.002) sk.spin.rotation.y = time * 0.9;   // a derby turns while lit
    void lights;
    return a > 0.002;
  }

  _updateBeams(inst, time, lights) {
    const L = inst.cur;
    const a = inst.level || 0;
    const body = inst.data.body || {};
    const photo = inst.data.photo || {};
    let bmin = (body.beam && body.beam.min) || 20;
    let bmax = (body.beam && body.beam.max) || bmin;
    // the lens angles in the light's own file beat the kind's usual ones;
    // an angle the operator set beats both
    if (photo.lens && photo.lens[1] > 0) {
      const zooms = bmax > bmin;
      bmin = photo.lens[0] > 0 ? photo.lens[0] : photo.lens[1];
      bmax = zooms ? photo.lens[1] : (bmin + photo.lens[1]) / 2;
      if (!zooms) bmin = bmax;
    }
    if (photo.beam > 0) bmin = bmax = photo.beam;
    // how much light it puts out (lumens, from its file, an estimate or
    // the operator's): 3000 lm is the old "one light"
    const flux = (photo.lm > 0 ? photo.lm : 3000) / 3000;
    const washy = /wash|par|fresnel|bar|panel|cyc|blinder|strobe|matrix|tube/.test(body.type || "");
    const zoom = L.beam.zoom;
    const iris = L.beam.iris || 0;
    const frost = L.beam.frost || 0;
    const goboV = L.beam.gobo || 0;
    // focus: sharp in the middle of its travel, softer either side (the
    // sharp point really depends on the throw); frost softens it all
    const blur = Math.min(1, (L.beam.focus === undefined ? 0 : Math.abs(L.beam.focus - 0.5) * 1.4) + frost * 1.2);
    const lk = L.look || {};
    // the prism: the facets the file says (a linear one as -n), turning
    // as its rotation channel says; a file with no words: three
    const facets = lk.prism !== undefined ? lk.prism : (L.beam.prism || 0) > 0.05 ? 3 : 0;
    const prism = facets && lk.plin ? -facets : facets;
    const prot = !facets ? 0 : turnOf(lk.prot, time, time * 0.6);
    // the gobo: indexed, spinning, shaking
    let rot = turnOf(lk.grot, time, (L.beam.gobo_rot || 0) > 0.03 ? time * (L.beam.gobo_rot - 0.03) * 6 : 0);
    if (lk.gshake) rot += Math.sin(time * lk.gshake * 2 * Math.PI) * 0.35;
    // half one colour, half another (a wheel between two filters)
    const split = !lk.cscroll && lk.split ? lk.split.map((h) => { const c = hexLinear(h, this._c); return [c.r, c.g, c.b]; }) : null;
    for (const b of inst.beams) {
      const em = b.em;
      let angle = em.fieldAngle || (zoom === undefined
        ? (bmax > bmin ? (bmin + bmax) / 2 : bmin) : lerp(bmin, bmax, zoom));
      angle *= 1 - iris * 0.6;
      if (em.laser) angle = 0.25;
      if (body.type === "atmos" || angle <= 0 || a <= 0.002) {
        b.vol.visible = false;
        b.glow.visible = false;
        b.streak.visible = false;
        b.shadowSlot = -1;
        continue;
      }
      em.node.getWorldPosition(b.origin);
      b.dir.copy(em.dir).transformDirection(em.node.matrixWorld).normalize();
      const hit = b.hit || (b.hit = { kind: "", n: new THREE.Vector3() });
      const len = hitDistance(this.planes, this.boxes, b.origin, b.dir, 40, this.segments, hit);
      if (this._wireSegs) {
        // a line drawing: the beam is one thin line in its colour
        const cc0 = em.cell !== undefined && L.cells ? L.cells[em.cell] : null;
        const k = Math.min(1, 0.35 + a);
        this._wireSegs.push([b.origin.clone(), b.dir.clone(), len, (cc0 ? cc0.r : L.r) * k, (cc0 ? cc0.g : L.g) * k, (cc0 ? cc0.b : L.b) * k]);
      }
      const half = (angle / 2) * DEG;
      const r0 = Math.max(0.01, em.radius);
      // the cone's own x / z are the same right / up the surface shader
      // uses for this beam (materials.js), so a gobo or a split colour
      // reads the same way round in the haze and where it lands
      const rt = this._v1.crossVectors(b.dir, Math.abs(b.dir.y) < 0.99 ? UP : X_AXIS).normalize();
      const u2 = this._v2.crossVectors(rt, b.dir);
      const cc = em.cell !== undefined && L.cells ? L.cells[em.cell] : null;
      const cr = cc ? cc.r : L.r, cg = cc ? cc.g : L.g, cb = cc ? cc.b : L.b;
      const volumetric = this._volumetric();
      b.reach = len;
      b.land = len;                       // where its middle lands (reach grows to the far edge below)
      b.angle = angle;
      if (b.hitN) b.hitN.copy(hit.n); else b.hitN = hit.n.clone();
      // the beam as light in the air (beams.js): the cone runs on past
      // where its centre lands, to where its far edge does, and the room's
      // depth ends it exactly - at a person, the truss, a wall at any angle
      // (in haze or not: the pool on the floor reaches as far)
      let far = len;
      if (len < 39.5) {
        const c = Math.cos(half), sn = Math.sin(half);
        for (const [px, py] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
          const e = this._v3 || (this._v3 = new THREE.Vector3());
          e.copy(b.dir).multiplyScalar(c).addScaledVector(rt, px * sn).addScaledVector(u2, py * sn).normalize();
          far = Math.max(far, hitDistance(this.planes, this.boxes, b.origin, e, 40, this.segments) * c);
        }
      }
      b.reach = far;
      b.vol.visible = volumetric;
      if (volumetric) {
        const v = b.vol.material.uniforms;
        const k = Math.tan(half);
        b.vol.position.copy(b.origin);
        b.vol.quaternion.setFromRotationMatrix(this._m4.makeBasis(rt, b.dir, u2));
        v.uOrigin.value.copy(b.origin);
        v.uAxis.value.copy(b.dir);
        v.uRight.value.copy(rt);
        v.uUp.value.copy(u2);
        v.uR0.value = r0;
        v.uTan.value = k;
        v.uLen.value = Math.min(40, far * 1.08 + 0.15);
        v.uFade.value = len >= 39.5 ? 1 : 0;
        if (split) {
          v.uColor.value.setRGB(...split[0]);
          v.uColor2.value.setRGB(...split[1]);
        } else {
          v.uColor.value.setRGB(cr, cg, cb);
          v.uColor2.value.setRGB(cr, cg, cb);
        }
        // the light in the beam: shared by a light's heads; the spread
        // over the cone thins it out by itself, so a narrow beam is a
        // bright one and a wide wash a soft one
        v.uPower.value = a * flux / Math.max(1, inst.beams.length);
        // a wash's edge is soft, a spot's crisp; frost softens either
        v.uSoft.value = lerp(washy ? 0.35 : 0.78, 0.02, Math.min(1, frost * 1.2));
        v.uHaze.value = this._hazeNow();
      }

      // head-on lens glow
      const eye = this.xrOn ? this.camera.getWorldPosition(this._eye || (this._eye = new THREE.Vector3())) : this.camera.position;
      const toCam = this._v1.copy(eye).sub(b.origin).normalize();
      const facing = Math.max(0, toCam.dot(b.dir));
      b.glow.visible = true;
      b.glow.position.copy(b.origin).addScaledVector(b.dir, 0.01);
      const g = r0 * (3 + 12 * Math.pow(facing, 6)) * (0.4 + a);
      b.glow.scale.setScalar(g);
      b.glow.material.color.setRGB(cr, cg, cb).multiplyScalar(0.35 + 1.8 * Math.pow(facing, 4) * a);
      // a lens flare's streak when the lens looks almost straight at the
      // camera (not for a laser's pin-point)
      const k = Math.pow(facing, 24) * a;
      b.streak.visible = k > 0.05 && !em.laser;
      if (b.streak.visible) {
        b.streak.position.copy(b.glow.position);
        b.streak.scale.set(g * 4, g * 0.12, 1);
        b.streak.material.color.setRGB(cr, cg, cb).multiplyScalar(0.45 * k);
      }

      if (inst.head === this.povHead || this.options.lightMap) {   // looking down this beam; the light map
        b.vol.visible = false;
        b.glow.visible = false;
        b.streak.visible = false;
      }
      let goboId = lk.gscroll ? this._goboScroll(inst, lk.gscroll, time) : this._goboId(inst, goboV);
      // the first wheel open: the second wheel's gobo (a MAC 2000's wheel 2)
      if (!goboId && L.beam.gobo2 !== undefined) goboId = this._goboId(inst, L.beam.gobo2, inst.data.gobos2);
      // an animation wheel in the beam: a break-up pattern that keeps moving
      if (!goboId && L.beam.anim) goboId = 3 + (Math.floor(time * (0.5 + (L.beam.anim_rot || 0.3) * 4)) % 3);
      if (b.vol.visible) {                        // the same picture in the haze
        const v = b.vol.material.uniforms;
        v.uGobo.value = goboId;
        v.uGoboRot.value = rot;
        v.uLook.value.set(blur, prism, prot, split ? 1 : 0);
      }
      // its light on the surfaces: the light it puts out, spread over its
      // cone (a narrow beam puts the same light on a smaller circle: a
      // brighter one), shared by its heads; at 1 m from the lens - the
      // surface shader takes the distance into account
      const share = a * flux / Math.max(1, inst.beams.length);
      const spreadK = Math.max(0.03, Math.tan(half));
      const power = Math.min(600, 10.5 * share / (Math.PI * spreadK * spreadK));
      const cone = { cosO: Math.cos(half), cosI: Math.cos(half * lerp(0.72, 0.25, frost)), gobo: goboId, rot, blur, prism, prot };
      // a split beam lands as two half pools, each its own colour
      const bi = inst.beams.indexOf(b);
      for (const [side, c] of split ? [[1, split[0]], [2, split[1]]] : [[0, [cr, cg, cb]]]) {
        lights.push({
          pos: b.origin, dir: b.dir, r: c[0] * power, g: c[1] * power, b: c[2] * power, ...cone,
          side, weight: share * (c[0] + c[1] + c[2]), beam: b, head: inst.head, key: inst.head + ":" + bi + ":" + side,
          reach: b.reach || len, soft: washy || frost > 0.3 ? 3 : 1, cr: c[0], cg: c[1], cb: c[2], share,
          hit: len < 39.5 ? hit : null, hitAt: len,
        });
      }
    }
  }

  /** Which gobo a light shows: the picture in its file for the slot the
   *  channel is in (100 + atlas cell), open (0), or - when the file names
   *  no pictures, or one can't be had - a drawn pattern (1..7). */
  _goboId(inst, v, wheel) {
    const rows = wheel || inst.data.gobos;
    if (rows && rows.length && this.gobos) {
      const dmx = Math.round(v * 255);
      const row = rows.find((r) => dmx >= r[0] && dmx <= r[1]);
      if (!row) return 0;                       // between pictures: open, or a spin range
      if (!row[2]) return 0;                    // the file's "Open" slot
      if (row[2] === "-") return 1 + (rows.indexOf(row) % 7);   // named, no picture: a drawn pattern
      const cell = this.gobos.cell(row[2]);
      if (cell >= 0) return 100 + cell;
      return cell === -1 ? 0 : 1 + (rows.indexOf(row) % 7);   // loading: open for a moment
    }
    return v > 0.06 ? 1 + (Math.floor(v * 7.99) % 7) : 0;
  }

  /** A gobo wheel turning: its gobos pass through the beam one by one. */
  _goboScroll(inst, speed, time) {
    const rows = (inst.data.gobos || []).filter((r) => r[2]);
    if (!rows.length) return 1 + (Math.floor(Math.abs(time * speed)) % 7);
    const n = rows.length, i = ((Math.floor(time * speed) % n) + n) % n;
    return this._goboId(inst, (rows[i][0] + rows[i][1]) / 2 / 255);
  }

  /**
   * Every lit beam to the surfaces (lightgrid.js).  The heads of one light
   * that point the same way in the same colour (the cells of a bar on one
   * look) go as one light; the brightest get a shadow picture; the pools
   * they make, and the LED screens, light the room back a little.
   */
  _uploadLights(lights) {
    const groups = new Map();
    for (const l of lights) {
      const key = l.head + "," + Math.round(l.dir.x * 20) + "," + Math.round(l.dir.y * 20) + "," + Math.round(l.dir.z * 20)
        + "," + l.gobo + "," + l.prism + "," + (l.side || 0) + "," + Math.round(l.cosO * 200)
        + "," + Math.round(l.cr * 50) + "," + Math.round(l.cg * 50) + "," + Math.round(l.cb * 50);
      const g = groups.get(key);
      if (!g) {
        groups.set(key, { ...l, pos: l.pos.clone().multiplyScalar(l.weight || 1e-6), dir: l.dir.clone(), wsum: l.weight || 1e-6,
          beams: [l.beam], key: l.key });
      } else {
        g.pos.addScaledVector(l.pos, l.weight || 1e-6);
        g.wsum += l.weight || 1e-6;
        g.r += l.r; g.g += l.g; g.b += l.b;
        g.weight += l.weight;
        g.share += l.share;
        g.reach = Math.max(g.reach, l.reach);
        g.beams.push(l.beam);
      }
    }
    const list = [...groups.values()].sort((x, y) => y.weight - x.weight);
    for (const g of list) g.pos.multiplyScalar(1 / g.wsum);
    this._lightList = list;                     // (the light meter reads the same lights: luxAt)
    // shadow pictures for the 16 brightest (none in the line drawings, or
    // with shadows turned off)
    const shadowSlots = this.wire || this.options.shadows === false ? 0 : SHADOW_SLOTS;
    // a light inside something solid (under the deck, in the booth): its
    // shadow picture starts where its beam comes out, as the beam does
    for (const g of list.slice(0, shadowSlots)) {
      g.near = 0;
      for (const bx of this.boxes || []) {
        if (!bx.containsPoint(g.pos)) continue;
        const ray = this._ray || (this._ray = new THREE.Ray());
        ray.set(g.pos, g.dir);
        const out = ray.intersectBox(bx, this._v3 || (this._v3 = new THREE.Vector3()));
        if (out) g.near = Math.max(g.near, out.distanceTo(g.pos) + 0.05);
      }
    }
    if (shadowSlots) this.shadows.update(list, shadowSlots, this._shadowRoom);
    else { this.shadows.off(); for (const g of list) g.slot = -1; }
    for (const l of lights) if (l.beam) l.beam.shadowSlot = -1;
    for (const g of list) for (const bm of g.beams) if (bm && bm.shadowSlot < 0) bm.shadowSlot = g.slot;
    this.grid.update(list, this.room, 64);
    this._bounce(list);
    this.lightStats = { ...this.grid.stats, shadows: LIGHTS.uShadowCount.value, bounce: LIGHTS.uVplCount.value };
  }

  /** Light bounced back into the room: the brightest pools (their colour
   *  times the surface's - a black floor sends little back, a white wall a
   *  lot) and the LED screens, as soft lights facing out from where they
   *  are: the 12 brightest pools. */
  _bounce(list) {
    const off = this.wire || this.options.bounce === false;
    const most = off ? 0 : 12;
    const alb = (this.built && this.built.albedo) || {};
    const out = [];
    if (most) {
      const cand = [];
      for (const g of list) {
        if (!g.hit || !g.hit.kind) continue;
        const a = alb[g.hit.kind] || alb.box;
        if (!a) continue;
        const lum = 0.2126 * a.r + 0.7152 * a.g + 0.0722 * a.b;
        cand.push({ g, a, w: g.weight * lum });
      }
      cand.sort((x, y) => y.w - x.w);
      for (const { g, a } of cand.slice(0, most)) {
        const p = g.pos.clone().addScaledVector(g.dir, g.hitAt).addScaledVector(g.hit.n, 0.05);
        const k = 2.5 * g.share;
        out.push([p, g.hit.n, g.cr * a.r * k, g.cg * a.g * k, g.cb * a.b * k]);
      }
    }
    // the LED screens: what they show lights what's in front of them
    if (!off) for (const sg of this._screenGlow || []) if (out.length < MAX_BOUNCE) out.push(sg);
    const n = Math.min(MAX_BOUNCE, out.length);
    for (let i = 0; i < n; i++) {
      const [p, nrm, r, g, b] = out[i];
      LIGHTS.uVplPos.value[i].copy(p);
      LIGHTS.uVplNrm.value[i].copy(nrm);
      LIGHTS.uVplCol.value[i].set(r, g, b);
    }
    LIGHTS.uVplCount.value = n;
  }
}
