// The Haze stage: a live 3D view of the rig.
//
// It never computes DMX.  The engine decides what every head is doing and
// sends it on the light feed ({hex, a, pan, tilt, deg, beam}); this module
// turns that into moving yokes, glowing lenses, volumetric beams and pools
// of light on every surface.  Heads appear the moment they are patched,
// modelled for their physical type and styled for their brand, and swap to
// the manufacturer's own GDTF meshes when those load.
//
// The class is in several files, one for each thing it does: the camera
// (camera.js), the plan (plan.js), the mouse and keys (pointer.js), the light
// itself (lightwork.js) and drawing each picture (frames.js).
import * as THREE from "three";
import { OrbitControls } from "three/addons/controls/OrbitControls.js";
import { RoomEnvironment } from "three/addons/environments/RoomEnvironment.js";
import { uniform } from "three/tsl";
import { ndiOffer, ndiOnOut } from "../ndi.js";
import { Atmosphere } from "./atmos.js";
import { MAX_AREAS, MAX_CLOUDS, VOL, volumeBeamMaterial, volumeGeometry } from "./beams.js";
import { CameraPart } from "./camera.js";
import { FramesPart } from "./frames.js";
import { buildGdtf } from "./gdtf.js";
import { GPU_DEVICE, rendererOpts } from "./gpu.js";
import { LightGrid } from "./lightgrid.js";
import { LightPart } from "./lightwork.js";
import { DEG, EMPTY_LOOK, hangOf, hangQuat, lookFrom, mixLook, smooth, UP } from "./look.js";
import { glowMap, GoboAtlas, LIGHTS, streakMap } from "./materials.js";
import { mix } from "./mix.js";
import { buildFixture } from "./models.js";
import { exposureFor } from "./picture.js";
import { PlanPart } from "./plan.js";
import { PointerPart } from "./pointer.js";
import { Projectors } from "./projectors.js";
import { FloorMirror } from "./reflect.js";
import { SfxSystem } from "./sfx.js";
import { Shadows } from "./shadows.js";
import { pictureLight, skyLight, skyNode } from "./sky.js";
import { buildVenue, cutaway, hitDistance, mediaUrlFor, releaseScreens } from "./venue.js";
import { WIRE_BG, WIRE_SEL, wireTint } from "./wire.js";


export { GPU_DEVICE };
export { FixturePreview } from "./preview.js";

/** The screen's own sharpness: its pixels a point of the page, up to two
 *  (a 4K laptop's) - more costs four times the drawing for nothing seen. */
const screenRatio = () => Math.min(window.devicePixelRatio || 1, 2);

export class Stage {
  constructor(container, opts = {}) {
    this.el = container;
    this.opts = opts;
    // the fixtures' own gobo pictures, fetched as lights first show them
    this.gobos = opts.loadGobo ? new GoboAtlas(opts.loadGobo) : null;
    if (this.gobos) this.gobos.onReady = () => { this.dirty = true; };
    this.fixtures = new Map();            // head_no -> instance
    this.selected = new Set();
    // (one quality, the best, whatever the computer: every beam as light in
    // the haze, 16 shadows, the mirror floor, the glow, smooth edges)
    this.options = { haze: 0.6, bloom: true, people: true, labels: true, house: 0.35,
      zones: false, dance: true, shadows: true,
      exposure: 0,          // the picture's brightness, in stops (-2 .. +2): the lights don't change
      calm: false,          // calm flashing: strobes shimmer instead of flashing the screen
      bounce: true,         // light bounced off the pools and the screens lights the room
      hazeAuto: false,      // Auto: the haze follows the hazers in the rig (atmos.js)
      lightMap: false };    // the light map: surfaces in false colour by their lux (luxmap.js)
    this.t0 = performance.now();
    this.dirty = true;
    this.venueSig = "";
    this.venueData = null;
    this.room = { w: 10, d: 8, h: 7, x0: -5, x1: 5, z0: -1, z1: 7 };
    this.stageFront = 6;
    this.planes = [];
    this.boxes = [];
    this.built = null;
    this.q = { ratio: screenRatio() };         // pixels drawn a point of the page
    this._restUntil = 0;                         // a slow computer's pause between pictures (_loop)
    this._slow = 0;                              // slow pictures in a row
    this.lastRender = 0;
    // this view can send the 3D out as NDI (the desktop app picks the window)
    ndiOffer(this, true);
    this._ndiOff = ndiOnOut(() => { this.dirty = true; });
    this.tags = new Map();
    this._c = new THREE.Color();
    this._c2 = new THREE.Color();
    this._v1 = new THREE.Vector3();
    this._v2 = new THREE.Vector3();
    this._m4 = new THREE.Matrix4();
    this._q = new THREE.Quaternion();
    this.gdtfDefs = new Map();
    this.fetchModel = null;
    this.destroyed = false;

    // WebGPU (the graphics card's modern interface); on a computer or
    // browser without it, three.js falls back to WebGL 2 by itself
    let renderer;
    try {
      renderer = new THREE.WebGPURenderer(rendererOpts({ antialias: true, powerPreference: "high-performance" }));
    } catch (e) {
      this.failed = true;
      if (opts.onFail) opts.onFail();
      else container.innerHTML = '<div class="stage-fallback">This computer can\'t draw the 3D.</div>';
      return;
    }
    this.ready = false;
    this.renderer = renderer;
    renderer.setPixelRatio(this.q.ratio);
    renderer.outputColorSpace = THREE.SRGBColorSpace;
    // the colour curve is the pipeline's own last step (picture.js: the
    // colour on the desk is the colour on the screen); the exposure is the
    // renderer's, which that step reads
    renderer.toneMapping = THREE.NoToneMapping;
    renderer.toneMappingExposure = exposureFor(0);
    renderer.domElement.className = "stage-canvas";
    renderer.domElement.tabIndex = 0;
    container.appendChild(renderer.domElement);

    this.labels = document.createElement("div");
    this.labels.className = "stage-labels";
    container.appendChild(this.labels);

    const scene = new THREE.Scene();
    scene.background = new THREE.Color(0x050506);
    this.scene = scene;
    this.sfx = new SfxSystem(scene);         // confetti, CO2, flame, fog, lasers
    this.shadows = new Shadows(renderer, scene);   // the crowd and the stage block the beams
    this._shadowRoom = 0;                          // bumped when what casts a shadow changes
    this.grid = new LightGrid();                   // every light on the surfaces (lightgrid.js)
    this.mirror = new FloorMirror();               // a shiny floor mirrors the room (reflect.js)
    this.atmos = new Atmosphere();                 // the haze the hazers make (atmos.js)
    this.hemi = new THREE.HemisphereLight(0xb8c4dc, 0x14151a, 0.22);
    scene.add(this.hemi);
    const key = new THREE.DirectionalLight(0xdfe7ff, 0.35);
    key.position.set(4, 9, 12);
    scene.add(key);
    this.key = key;

    this.camera = new THREE.PerspectiveCamera(42, 1, 0.05, 400);
    this.camera.position.set(0, 4, 18);
    // the flat views (Plan / Front / Side) look through this one
    this.persp = this.camera;
    this.ortho = new THREE.OrthographicCamera(-5, 5, 5, -5, 0.1, 1500);
    this.orthoHalf = 5;                         // half the height it shows, metres
    this.proj = "per";                           // per | top | front | side | free
    this.boxSelect = false;                      // Select box: a drag draws a box
    this.wire = false;
    this.fps = 0;
    this._fpsN = 0;
    this._fpsT = performance.now();
    this.controls = new OrbitControls(this.camera, renderer.domElement);
    this.controls.enableDamping = true;
    this.controls.dampingFactor = 0.09;
    this.controls.screenSpacePanning = true;
    this.controls.maxPolarAngle = Math.PI * 0.495;
    this.controls.minDistance = 0.6;
    this.controls.maxDistance = 120;
    this.controls.addEventListener("start", () => { this._userMoved = true; });
    this.controls.addEventListener("change", () => {
      this.dirty = true;
      this.camMoved = true;
      if (this.editor && this.editor.rotKnob && this.editor.rotKnob.visible && !this.editor.busy) this.editor._placeRotKnob();   // (keeps its size on zoom)
      if (this.opts.onCamera) this.opts.onCamera(this.cameraState());
    });

    // the picture: the scene, plus a glow round the bright parts (bloom);
    // the true colour happens at the end of the pipeline (_pipe, _recipe)
    this._pipes = {};
    // the renderer starts asynchronously (it asks the graphics card first)
    renderer.init().then(() => {
      if (this.destroyed) return;
      const pmrem = new THREE.PMREMGenerator(renderer);
      scene.environment = pmrem.fromScene(new RoomEnvironment(), 0.04).texture;
      this.backend = renderer.backend && renderer.backend.isWebGPUBackend ? "webgpu" : "webgl2";
      this.ready = true;
      this.dirty = true;
    }).catch((e) => {
      console.error(e);
      this.failed = true;
      if (opts.onFail) opts.onFail();
      else container.insertAdjacentHTML("beforeend", '<div class="stage-fallback">This computer can\'t draw the 3D.</div>');
    });

    this.venueGroup = new THREE.Group();
    scene.add(this.venueGroup);
    this.rigGroup = new THREE.Group();
    scene.add(this.rigGroup);
    this.beamGroup = new THREE.Group();
    scene.add(this.beamGroup);
    // the beams in haze: their own scene, drawn after the room into a
    // half-size picture of their own (beams.js)
    this.beamScene = new THREE.Scene();
    this.projectors = new Projectors(this.beamScene);   // video thrown onto the room (projectors.js)

    this.raycaster = new THREE.Raycaster();
    this.pointer = new THREE.Vector2();
    this._plotDrag();                 // (first: a press on a light in a flat view moves it)
    this._wirePointer();
    this._wireKeys();

    this.resizeObserver = new ResizeObserver(() => this.resize());
    this.resizeObserver.observe(container);
    this._watchSharpness();
    this.resize();
    this._applyHouse();
    this.buildVenue(null, []);
    this.view("front", true);
    this._loop = this._loop.bind(this);
    this._raf = requestAnimationFrame(this._loop);
  }

  // ---------------------------------------------------------------- sizing
  resize() {
    // (a film keeps its own size: beginFilm; a headset its own: vr.js)
    if (!this.renderer || this.filming || this.xrOn) return;
    const w = Math.max(1, this.el.clientWidth);
    const h = Math.max(1, this.el.clientHeight);
    // the screen's own sharpness, unless a still or a recording wants more
    if (!this.recording && !this._still) this.q.ratio = screenRatio();
    this.renderer.setPixelRatio(this.q.ratio);
    this.renderer.setSize(w, h, false);
    this.persp.aspect = w / h;
    this.persp.updateProjectionMatrix();
    this._orthoFrustum();
    this.dirty = true;
  }

  /** The window moved to a screen of another sharpness (a laptop's and a
   *  4K monitor's): drawn at that one's. */
  _watchSharpness() {
    if (typeof window.matchMedia !== "function") return;
    const mq = window.matchMedia(`(resolution: ${window.devicePixelRatio || 1}dppx)`);
    const moved = () => {
      mq.removeEventListener("change", moved);
      if (this.destroyed) return;
      this.resize();
      this._watchSharpness();
    };
    mq.addEventListener("change", moved);
  }

  // ----------------------------------------------------------------- venue
  buildVenue(venue, fixtures) {
    const auto = !venue || venue.auto || !(venue.room && venue.room.width);
    const vsig = JSON.stringify(auto ? null : { ...venue, cameras: null });
    const fsig = auto ? JSON.stringify(fixtures.map((f) => [Math.round(f.x * 2), Math.round(f.y * 2),
      Math.round(f.z * 2), f.stance || f.kind])) : "";
    const sig = vsig + "|" + fsig;
    if (sig === this.venueSig) return;
    this.venueSig = sig;
    if (this._shell) this._shell.holder.removeFromParent();   // (the room model is kept, not thrown away)
    this.venueGroup.traverse((o) => { if (o.geometry) o.geometry.dispose(); });
    releaseScreens(this.built);
    this.venueGroup.clear();
    const built = buildVenue(auto ? null : venue, fixtures, {
      people: this.options.people, zones: this.options.zones,
      loadUnderlay: this.opts.loadUnderlay, onChange: () => { this.dirty = true; } });
    this.built = built;
    this.projectors.setRoom(built);
    this._shadowRoom++;
    this.venueGroup.add(built.group);
    this._shellUpkeep(auto ? null : venue);
    this._wireDirty = true;
    this.room = { ...built.room };
    this.stageFront = built.stageFront;
    // which end is which, written on the floor while building the room
    this._outline = venue && venue.room && venue.room.outline && venue.room.outline.length >= 3 ? venue.room.outline : null;
    this._sidesSig = "";
    this.setSides(this.djView);
    // a new room size: the view goes back to the front of THIS room (the
    // camera was placed once, for the default room - 24 m back from a 3 m
    // room)
    const R = this.room;
    const rkey = [R.w, R.d, R.h, R.x0, R.z0].map((v) => Math.round(v * 10)).join(",");
    const firstRoom = this._roomKey === undefined;
    const roomChanged = !firstRoom && rkey !== this._roomKey;
    // the page opened on the stand-in room: the real one is a jump, not a fly
    const jump = firstRoom || this._roomAuto || document.hidden;
    this._roomKey = rkey;
    this._roomAuto = auto;
    this.planes = built.planes;
    this.boxes = built.boxes;
    // where the haze is thicker (the venue's haze areas: beams.js VOL)
    const areas = (built.venue.objects || []).filter((o) => o.kind === "haze").slice(0, MAX_AREAS);
    areas.forEach((o, i) => {
      VOL.areaC.value[i].set(o.x, (o.y || 0) + o.h / 2, o.z, o.density ?? 0.6);
      VOL.areaH.value[i].set(o.w / 2, o.h / 2, o.d / 2, (o.rot || 0) * DEG);
    });
    VOL.areaCount.value = areas.length;
    this.segments = built.segments;
    this.people = built.people;
    if (this.options.lightMap) this._applyLightMap();
    this._applySky();
    cutaway(built, this.camera.position);
    this._underlayVisibility();
    this.applyLayers();
    this.dirty = true;
    if (this.editor) this.editor.refresh();
    // a drawn room that changed size: back to its front - but not for the
    // stand-in room that follows the lights, and not while arranging
    // (a flat view keeps its view: it is framed to the new room instead)
    if ((firstRoom && !this._userMoved) || (roomChanged && !auto && !this.editing)) {
      if (this.proj === "per") this.view("front", jump);
      else this.setProjection(this.proj);
    }
    if (this.opts.onVenueBuilt) this.opts.onVenueBuilt(built);
  }

  // ------------------------------------------------------------------- rig
  /**
   * Replace the rig.  Heads keep their instance (and their look) when only
   * their position changed; a head whose TYPE changed is rebuilt; new heads
   * drop in with a short animation so a newly patched light is obvious.
   */
  setRig({ fixtures = [], venue = null } = {}) {
    if (this.failed) return;
    this.venueData = venue;
    const seen = new Set();
    for (const f of fixtures) {
      seen.add(f.head_no);
      const sig = [f.body && f.body.type, f.body && f.body.brand, f.model, f.mode, (f.body && f.body.cells) || 1,
        (f.body && f.body.heads) || 1, (f.body && f.body.pans) || 1].join("|");
      let inst = this.fixtures.get(f.head_no);
      if (inst && inst.sig !== sig) {
        this._remove(inst);
        inst = null;
      }
      if (!inst) {
        inst = this._create(f, sig);
        this.fixtures.set(f.head_no, inst);
      }
      inst.data = f;
      this._place(inst);
    }
    for (const [head, inst] of this.fixtures) {
      if (!seen.has(head)) {
        this._remove(inst);
        this.fixtures.delete(head);
      }
    }
    this.buildVenue(venue, fixtures);
    for (const inst of this.fixtures.values()) this._aimStatic(inst);
    this._applyGdtf();
    if (this.editor) this.editor.refresh();
    this._wireDirty = true;
    this.dirty = true;
  }

  _create(f, sig) {
    const sk = buildFixture(f.body, `${f.manufacturer || ""} ${f.model || ""}`);
    const inst = {
      head: f.head_no, sig, data: f, sk,
      holder: new THREE.Group(),
      beams: [],
      from: { ...EMPTY_LOOK, beam: {} }, to: { ...EMPTY_LOOK, beam: {} },
      cur: { ...EMPTY_LOOK, beam: {} }, t0: 0, dur: 0,
      born: performance.now(),
      staticAim: null,
    };
    inst.holder.add(sk.root);
    inst.holder.userData.head = f.head_no;
    // an invisible, generous hit volume so a light is easy to click
    const pick = new THREE.Mesh(new THREE.CylinderGeometry(sk.radius, sk.radius, sk.height, 12),
      new THREE.MeshBasicMaterial({ visible: false }));
    pick.userData.head = f.head_no;
    inst.pick = pick;
    inst.holder.add(pick);
    this.rigGroup.add(inst.holder);
    this._buildBeams(inst);
    return inst;
  }

  _buildBeams(inst) {
    for (const b of inst.beams) this._dropBeam(b);
    inst.beams = inst.sk.emitters.map((em) => {
      const glow = new THREE.Sprite(new THREE.SpriteMaterial({
        map: glowMap(), blending: THREE.AdditiveBlending, depthWrite: false,
        transparent: true, toneMapped: false,
      }));
      glow.visible = false;
      glow.renderOrder = 3;
      this.beamGroup.add(glow);
      const streak = new THREE.Sprite(new THREE.SpriteMaterial({
        map: streakMap(), blending: THREE.AdditiveBlending, depthWrite: false,
        transparent: true, toneMapped: false,
      }));
      streak.visible = false;
      streak.renderOrder = 3;
      this.beamGroup.add(streak);
      // the beam as light in the air (beams.js)
      const vol = new THREE.Mesh(volumeGeometry(), volumeBeamMaterial());
      vol.frustumCulled = false;
      vol.visible = false;
      this.beamScene.add(vol);
      return { em, glow, streak, vol, shadowSlot: -1, origin: new THREE.Vector3(), dir: new THREE.Vector3() };
    });
  }

  _dropBeam(b) {
    this.beamGroup.remove(b.glow, b.streak);
    b.glow.material.dispose();
    b.streak.material.dispose();
    if (b.vol) {
      this.beamScene.remove(b.vol);
      b.vol.material.dispose();
    }
  }

  _remove(inst) {
    this.rigGroup.remove(inst.holder);
    for (const b of inst.beams) this._dropBeam(b);
  }

  /** Hang or stand the model, the right way up, where the patch says. */
  _place(inst) {
    const f = inst.data;
    // how it is mounted: hung, standing, on its back, on a boom (the desk
    // aims with the same table, so the 3D beam is where the real one goes)
    const hang = hangOf(f);
    inst.hang = hang;
    inst.hung = hang === "hung";
    inst.holder.position.set(+f.x || 0, +f.y || 0, +f.z || 0);
    // which way its base faces (a turned truss turns its lights)
    inst.holder.rotation.set(0, (+f.yaw || 0) * DEG, 0);
    hangQuat(hang, inst.sk.native === "hung", inst.sk.root.quaternion);
    if (inst.sk.setHung) inst.sk.setHung(inst.hung);   // clamps on, its screen the right way up
    // the click volume follows the body, whichever way it points
    hangQuat(hang, false, inst.pick.quaternion);
    inst.pick.position.set(0, inst.sk.height / 2, 0).applyQuaternion(inst.pick.quaternion);
    inst.staticAim = null;
  }

  /** Where a light with no pan/tilt points: its stored aim, or a sensible spot. */
  _aimStatic(inst) {
    const body = inst.data.body || {};
    if (body.moving) return;                         // driven by the feed
    const f = inst.data;
    if (Array.isArray(f.rot) && f.rot.length === 2) {
      const yaw = f.rot[0] * DEG, pitch = f.rot[1] * DEG;
      this._setStaticDir(inst, new THREE.Vector3(Math.sin(yaw) * Math.cos(pitch), Math.sin(pitch),
        Math.cos(yaw) * Math.cos(pitch)));
      return;
    }
    const { h } = this.room;
    const front = this.stageFront;
    const p = new THREE.Vector3(+f.x || 0, +f.y || 0, +f.z || 0);
    if (inst.hang && inst.hang !== "hung" && inst.hang !== "standing") {
      // on its back or on a boom: it shines straight out, the way its head points
      this._setStaticDir(inst, new THREE.Vector3(0, 1, 0).applyQuaternion(hangQuat(inst.hang))
        .applyAxisAngle(UP, (+f.yaw || 0) * DEG));
      return;
    }
    let target;
    if (body.type === "tube") {
      target = new THREE.Vector3(p.x * 1.2, p.y, p.z + 6);
    } else if (body.type === "followspot") {
      target = new THREE.Vector3(0, 1.4, front * 0.6);
    } else if (body.type === "blinder") {
      target = new THREE.Vector3(p.x, 1.6, p.z + 8);
    } else if (body.type === "laser") {
      // a laser shoots over the crowd: hung, down onto the floor in front;
      // standing (floor, booth, on a truss), out and a little up over heads
      target = inst.hung ? new THREE.Vector3(p.x * 0.8, 0, Math.max(p.z, front) + 4)
        : new THREE.Vector3(p.x * 0.8, Math.max(p.y + 0.6, 2.6), Math.max(p.z, front) + 10);
    } else if (!inst.hung) {
      // floor lights: uplight the back wall from the rear of the stage,
      // otherwise lift into the room
      target = (p.z < front - 1.2 || body.type === "cyc")
        ? new THREE.Vector3(p.x * 1.1, h * 0.8, p.z - 2.5)
        : new THREE.Vector3(p.x * 0.9, h * 0.75, p.z + 3);
    } else if (p.z > front + 0.5) {
      target = new THREE.Vector3(p.x * 0.8, 0, p.z + 2.5);
    } else {
      target = new THREE.Vector3(p.x * 0.9, 0, Math.max(p.z + 1.2, front * 0.6));
    }
    this._setStaticDir(inst, target.sub(p).normalize());
  }

  _setStaticDir(inst, worldDir) {
    const sk = inst.sk;
    if (sk.gdtf) return;
    inst.holder.updateMatrixWorld(true);
    const local = worldDir.clone().applyQuaternion(
      sk.root.getWorldQuaternion(this._q).invert());
    const yaw = Math.atan2(local.x, local.z);
    const tilt = Math.atan2(Math.hypot(local.x, local.z), local.y);
    sk.pan.rotation.y = yaw;
    sk.tilt.rotation.x = tilt;
    inst.staticAim = { yaw, tilt };
  }

  setPositions(moves) {
    for (const [head, pos] of Object.entries(moves || {})) {
      const inst = this.fixtures.get(Number(head));
      if (!inst) continue;
      Object.assign(inst.data, pos);
      this._place(inst);
      this._aimStatic(inst);
    }
    this.dirty = true;
  }

  // ------------------------------------------------------------------ GDTF
  /** Swap in the manufacturer's meshes for heads whose file has them. */
  setGdtf(definitions, fetchModel) {
    this.fetchModel = fetchModel;
    for (const def of definitions || []) {
      if (def && def.ok) this.gdtfDefs.set(def.id, def);
    }
    this._applyGdtf();
  }

  _applyGdtf() {
    if (!this.fetchModel) return;
    for (const def of this.gdtfDefs.values()) {
      for (const head of def.heads || []) {
        const inst = this.fixtures.get(head);
        if (!inst || inst.gdtfId === def.id || inst.gdtfPending) continue;
        inst.gdtfPending = true;
        const sk0 = inst.sk;
        const lensMat = sk0.lenses[0] || new THREE.MeshStandardMaterial();
        buildGdtf(def, inst.data.body, this.fetchModel,
          sk0.housing, lensMat)
          .then((sk) => {
            inst.gdtfPending = false;
            if (!sk || this.destroyed || this.fixtures.get(head) !== inst) return;
            inst.holder.remove(sk0.root);
            inst.sk = sk;
            inst.gdtfId = def.id;
            inst.holder.add(sk.root);
            this._place(inst);
            this._buildBeams(inst);
            this._wireDirty = true;
            this.dirty = true;
          })
          .catch(() => { inst.gdtfPending = false; });
      }
    }
  }

  // ----------------------------------------------------------------- looks
  /** The light feed: {head: {hex, a, pan?, tilt?, deg?, beam?}}. */
  setLooks(looks, holdMs = 120) {
    // while a film is drawn the desk's looks wait (endFilm puts the last back)
    if (this.filming && !this._filmLooking) { this._liveLooks = looks; return true; }
    this.lastLooks = looks;
    if (this.noteLooks) this.noteLooks(looks, holdMs);             // a film's first pass (movierender.js)
    const now = this.now();
    for (const [head, inst] of this.fixtures) {
      const row = looks ? looks[head] : null;
      inst.from = inst.cur;
      inst.to = lookFrom(row, this._c);
      inst.t0 = now;
      inst.dur = Math.max(0, holdMs);
      inst.settled = false;
    }
    this.dirty = true;
    return true;
  }

  setSelected(list) {
    const next = new Set((list || []).map(Number));
    // the desk's quick updates send the selection about ten times a second:
    // the same one again draws nothing new, so it doesn't redraw (an idle 3D
    // otherwise never rests, which a machine with no graphics card can't keep up with)
    if (this.selected && next.size === this.selected.size && [...next].every((id) => this.selected.has(id))) return;
    this.selected = next;
    this.dirty = true;
  }

  /** Lights to point out without selecting them (a group's folder under
   *  the pointer in the fixture list): an amber ring and their numbers. */
  setPeek(list) {
    this.peek = new Set((list || []).map(Number));
    this.dirty = true;
  }

  setOptions(o) {
    const before = { ...this.options };
    Object.assign(this.options, o || {});
    delete this.options.quality;          // (an older desk's choice: there is one quality now)
    if (this.people) this.people.visible = !!this.options.people;
    if (before.people !== this.options.people) this._shadowRoom++;
    if (this.built && this.built.zones) this.built.zones.visible = !!this.options.zones;
    if (this.sideLabels) this.sideLabels.visible = !!this.editing || !!this.options.zones;
    // Lights only: the room, rigging, stage, objects and crowd hidden - the lights and their beams stay
    this.venueGroup.visible = !this.options.lightsOnly;
    if (before.house !== this.options.house) this._applyHouse();
    if (before.exposure !== this.options.exposure) this._applyExposure();
    if (before.hazeAuto !== this.options.hazeAuto) this.atmos.clear();      // Auto starts from clear air
    if (!!before.lightMap !== !!this.options.lightMap) this._applyLightMap();
    this.dirty = true;
  }

  /** The light map on or off: the shader of the surfaces and the people
   *  switches to false colour (the map is the light on them, not what they
   *  wear) and the beams in the air go (beams.js, _updateBeams). */
  _applyLightMap() {
    const on = !!this.options.lightMap;
    LIGHTS.uLuxMap.value = on ? 1 : 0;
    this.dirty = true;
  }

  /** The 3D's clock (ms): the real one, or a film's own while one is drawn. */
  now() { return this._clock ?? performance.now(); }

  /** The sky over a room with no roof (sky.js): drawn behind everything,
   *  and the light it gives the room (_applyHouse).  Not in the line
   *  drawings.  A picture shows the night sky until it has loaded. */
  _applySky() {
    const room = (this.built && this.built.venue && this.built.venue.room) || {};
    const outdoor = room.ceiling === "none" && !this.wire;
    const kind = outdoor ? String(room.sky || "night") : "";
    const turn = +room.sky_turn || 0;
    const key = outdoor ? `${kind}|${turn}` : "";
    if (key === this._skyKey) return;
    this._skyKey = key;
    this.skyKind = kind;
    if (!outdoor) {
      this.scene.backgroundNode = null;
      this.skyLight = null;
      this._applyHouse();
      return;
    }
    const pic = kind.startsWith("picture:") ? kind.slice(8) : "";
    // the ground beyond the field: grass, or a darker ground
    const ground = room.floor === "grass" ? [0.025, 0.041, 0.018] : [0.02, 0.022, 0.02];
    const s = skyNode(pic ? "night" : kind, turn, null, ground);
    this.scene.backgroundNode = s.node;
    this.skyLight = skyLight(pic ? "night" : kind);
    if (pic) {
      mediaUrlFor(pic).then((url) => new Promise((ok, bad) => {
        const img = new Image();
        img.crossOrigin = "anonymous";
        img.onload = () => ok(img);
        img.onerror = bad;
        img.src = url;
      })).then((img) => {
        if (this._skyKey !== key || this.destroyed) return;
        const tex = new THREE.Texture(img);
        tex.colorSpace = THREE.SRGBColorSpace;
        tex.needsUpdate = true;
        this.skyLight = pictureLight(img);
        tex.userData.ev = this.skyLight.ev;
        this.scene.backgroundNode = skyNode("picture", turn, tex).node;
        this._applyHouse();
      }).catch(() => { /* the night sky stays */ });
    }
    this._applyHouse();
  }

  /** The picture's exposure: the slider's, plus what a bright sky takes
   *  (sky.js: fixed for each sky - the lights never change it). */
  _applyExposure() {
    if (!this.renderer) return;
    const ev = (this.skyLight && this.skyLight.ev) || 0;
    this.renderer.toneMappingExposure = exposureFor((+this.options.exposure || 0) + ev);
    (this._bloomScale || (this._bloomScale = uniform(1))).value = Math.pow(2, ev);
  }

  /** House lights: how much of the room you see with the rig dark (and,
   *  outdoors, the sky's light on it). */
  _applyHouse() {
    const k = Math.max(0, Math.min(1, this.options.house));
    LIGHTS.uAmbient.value.setRGB(0.55, 0.55, 0.58).multiplyScalar(0.03 + Math.pow(k, 1.1) * 1.9);
    const sky = this.skyLight;
    if (sky) {
      LIGHTS.uAmbient.value.r += sky.light[0];
      LIGHTS.uAmbient.value.g += sky.light[1];
      LIGHTS.uAmbient.value.b += sky.light[2];
    }
    this.hemi.intensity = 0.12 + k * 1.5 + (sky ? sky.room : 0);
    this.key.intensity = 0.15 + k * 1.1 + (sky ? sky.room * 1.2 : 0);
    this._applyExposure();
    this.scene.background.setRGB(0.014, 0.014, 0.016).lerp(new THREE.Color(0.055, 0.055, 0.06), k);
    if (this.wire) this.scene.background.setHex(WIRE_BG);          // a line drawing: on black
    this.dirty = true;
  }

  // ------------------------------------------------------------ the frame
  _loop() {
    if (this.destroyed) return;
    this._raf = requestAnimationFrame(this._loop);
    // a film being drawn frame by frame (movierender.js) has the 3D to
    // itself; a headset (vr.js) draws on its own clock
    if (this.filming || this.xrOn) return;
    // hidden: the window, or a workspace with no 3D view (nothing to draw)
    if (document.hidden || document.body.classList.contains("ws-nostage")) return;
    // a computer that takes long over every picture (a quarter of a second
    // or more, three in a row: no graphics card - not one slow picture
    // while new shaders are made) leaves the rest of the page, the desk's
    // own buttons, as long again before the next one (two seconds at
    // most): fewer pictures a second, never a simpler picture
    const t = performance.now();
    if (t < this._restUntil) return;
    if (!this._tick(t, false)) return;
    const took = performance.now() - t;
    this._slow = took > 250 ? this._slow + 1 : 0;
    this._restUntil = this._slow >= 3 ? performance.now() + Math.min(took, 2000) : 0;
  }

  /** One picture at time `now` (ms): everything moves on to then and, if
   *  anything changed (or `force`: a film's frame), it is drawn (true). */
  _tick(now, force) {
    let motion = false;

    if (this.walking) this._walkStep(now);
    if (this.fly) {
      const t = smooth((now - this.fly.start) / this.fly.dur);
      this.camera.position.lerpVectors(this.fly.p0, this.fly.p1, t);
      this.controls.target.lerpVectors(this.fly.t0, this.fly.t1, t);
      if (t >= 1) this.fly = null;
      motion = true;
      this.camMoved = true;
    }
    if (this.walking) this.camMoved = true;               // the walker steers the camera, not the orbit
    else if (this.controls.update()) motion = true;
    if (this.camMoved) {
      cutaway(this.built, this.camera.position);
      this.camMoved = false;
      this.dirty = true;
    }

    for (const inst of this.fixtures.values()) {
      // entrance: a light that was just patched drops into place
      const age = (now - inst.born) / 420;
      if (age < 1) {
        const k = 1 - Math.pow(1 - age, 3);
        inst.sk.root.scale.setScalar(0.2 + 0.8 * k);
        inst.sk.root.position.y = (inst.hung ? -1 : 1) * 0.5 * (1 - k);
        motion = true;
      } else if (inst.sk.root.scale.x !== 1) {
        inst.sk.root.scale.setScalar(1);
        inst.sk.root.position.y = 0;
      }
      if (inst.dur > 0 && now - inst.t0 < inst.dur) motion = true;
      if (inst.moving) motion = true;          // a head still travelling
      if (this.sfxBusy) motion = true;          // confetti still falling
    }
    // a strobe draws every picture the screen can show: at 30 a second a
    // fast one ran at the wrong speed
    if (this.strobing) motion = true;
    if (this._hazeBusy) motion = true;           // a hazer's cloud rolling out
    // A lit rig still animates (strobe, haze drift, the crowd), but 30
    // frames a second is plenty for that; a moving one gets every frame.
    if (!this.ready) return;
    // recording a video: a steady 30 frames a second, lit or not
    if (!force && !this.dirty && !motion && !((this.anyLit || this.recording) && now - this.lastRender > 32)) return;

    const time = (now - this.t0) / 1000;
    LIGHTS.uTime.value = time;
    LIGHTS.uBounce.value = this.options.dance ? 1 : 0;
    const lights = [];
    let lit = 0;
    this._strobeNow = false;
    for (const inst of this.fixtures.values()) {
      if (!inst.settled) {
        // from where it is now to the new look, landing by t0 + dur
        // whatever the frame rate: easing from inst.from restarted on every
        // update, so when frames were slower than the looks came in (a slow
        // GPU, a big rig) a rainbow or chase never got anywhere and the
        // beams stayed the colour they started
        const end = inst.t0 + inst.dur;
        // progress = the real time since the last frame (up to 50 ms of it
        // from before the update): a slow frame that lands just after an
        // update still moves the light
        const from = Math.max(inst.mixAt || 0, inst.t0 - 50);
        const k = inst.dur <= 0 || now >= end ? 1 : Math.max(0, (now - from) / (end - from));
        inst.cur = mixLook(inst.cur, inst.to, k);
        inst.mixAt = now;
        inst.settled = k >= 1;
      }
      if (this._drive(inst, time, lights)) lit++;
    }
    this.anyLit = lit > 0;
    this.strobing = this._strobeNow;
    this._wireUpkeep();
    this.rigGroup.updateMatrixWorld(true);
    this._wireSegs = this.wire ? [] : null;
    for (const inst of this.fixtures.values()) this._updateBeams(inst, time, lights);
    if (this.wire) this._wireBeamLines(this._wireSegs);
    const dtS = this._sfxLast ? Math.min(0.1, (now - this._sfxLast) / 1000) : 0;
    this._sfxLast = now;
    this._stepHaze(dtS);
    this.sfxBusy = this.sfx.update(dtS, time, this.fixtures,
      (o, d) => hitDistance(this.planes, this.boxes, o, d, 30, this.segments));
    this._projectorLights(lights);
    this._uploadLights(lights);
    // a beam whose light has a shadow picture is dark in the haze behind
    // what stands in it
    const nShadow = LIGHTS.uShadowCount.value;
    for (const inst of this.fixtures.values()) {
      for (const b of inst.beams) b.vol.material.uniforms.uShadow.value = b.shadowSlot >= 0 && b.shadowSlot < nShadow ? b.shadowSlot : -1;
    }
    for (const pj of this.projectors.list) {
      const b = pj.beam;
      b.vol.material.uniforms.uShadow.value = b.shadowSlot >= 0 && b.shadowSlot < nShadow ? b.shadowSlot : -1;
    }
    this._drawScreens(now);

    this.dirty = false;
    this.lastRender = now;
    this._drawCellMarks();
    this._present(!this.wire && !!this.options.bloom);
    this._ndiSend(now);
    this._drawLabels();
    this._drawMeasures();
    this._drawAim();
    // the frame rate shown on the toolbar: pictures drawn in the last second
    this._fpsN++;
    if (now - this._fpsT >= 1000) {
      this.fps = Math.round(this._fpsN * 1000 / (now - this._fpsT));
      this._fpsN = 0;
      this._fpsT = now;
    }
    this._lastDraw = now;
    if (this.opts.onFrame) this.opts.onFrame(now);
    return true;
  }

  /** The haze the hazers make (atmos.js): each hazer in the rig and what
   *  the desk sends it now; the clouds round the running ones go to the
   *  beams. */
  _stepHaze(dt) {
    const hazers = [];
    for (const inst of this.fixtures.values()) {
      if ((inst.data.body || {}).type !== "atmos") continue;
      const fx = inst.cur && inst.cur.fx;
      const nozzle = inst.sk.nozzle;
      const pos = new THREE.Vector3(), dir = new THREE.Vector3(0, 0, 1);
      if (nozzle) {
        nozzle.getWorldPosition(pos);
        const d = nozzle.userData.dir || [0, 1, 0];
        dir.set(d[0], d[1], d[2]).transformDirection(nozzle.matrixWorld).normalize();
      } else inst.holder.getWorldPosition(pos);
      hazers.push({ head: inst.head, pos, dir, out: fx && fx.fog > 0 ? fx.fog : 0 });
    }
    this._hasHazers = hazers.length > 0;
    if (!this.options.hazeAuto || !hazers.length) {
      if (VOL.cloudCount.value) VOL.cloudCount.value = 0;
      this._hazeBusy = false;
      return;
    }
    const R = this.room;
    this.atmos.step(hazers, Math.max(50, (R.w || 10) * (R.d || 10) * (R.h || 5)), dt);
    const clouds = this.atmos.clouds(this._clouds || (this._clouds = []));
    const n = Math.min(MAX_CLOUDS, clouds.length);
    for (let i = 0; i < n; i++) {
      const c = clouds[i];
      VOL.cloud.value[i].set(c.pos.x, c.pos.y, c.pos.z, c.radius);
      VOL.cloudStr.value[i] = c.str;
    }
    VOL.cloudCount.value = n;
    // while a cloud rolls out or the room fills, the 3D keeps drawing
    this._hazeBusy = n > 0 || hazers.some((h) => h.out > 0.01);
  }

  /** Beams as light in the air: with haze, in the 3D view (not the flat
   *  line drawings, not the light map). */
  _volumetric() {
    return !this.wire && !this.options.lightMap
      && (this._hazeNow() > 0.01 || VOL.areaCount.value > 0 || VOL.cloudCount.value > 0);
  }

  /** The room's haze now: the slider's, or on Auto (with a hazer in the
   *  rig) as much of it as the hazers have made (atmos.js). */
  _hazeNow() {
    return this.options.hazeAuto && this._hasHazers ? this.options.haze * this.atmos.level : this.options.haze;
  }

  /** How much haze the 3D shows now, 0..1 (the Haze slider's label). */
  hazeLevel() { return this._hazeNow(); }

  /** The lights showing a drawn placeholder instead of their real 3D:
   *  their tag says so (hover or select one). */
  setDrawn(heads) {
    this.drawn = heads instanceof Set ? heads : new Set(heads || []);
  }

  _drawLabels() {
    // rings mark a big selection; a cloud of tags would hide the rig
    const want = new Set(this.options.labels && this.selected.size <= 12 ? this.selected : []);
    // a flat view is a plot: every light carries its number (up to a big rig's worth)
    const plot = this.wire && this.options.labels && this.fixtures.size <= 200;
    if (plot) for (const head of this.fixtures.keys()) want.add(head);
    // a light running its own program says so (its colours and moves are a stand-in)
    if (this.options.labels) for (const inst of this.fixtures.values()) if (inst.cur && inst.cur.prog && want.size < 16) want.add(inst.head);
    if (this.options.labels && this.hover !== null && this.hover !== undefined) want.add(this.hover);
    const peek = this.peek || new Set();
    for (const head of peek) if (want.size < 32) want.add(head);
    const w = this.el.clientWidth, h = this.el.clientHeight;
    for (const [head, tag] of this.tags) {
      if (!want.has(head) || !this.fixtures.has(head)) { tag.remove(); this.tags.delete(head); }
    }
    const p = this._v2;
    // tags that would sit on top of one another are dropped (the hovered
    // light's always wins): a pile of overlapping names reads as nothing
    // (on a plot a number that would touch another goes a line lower, or
    // above its light, before it is left out; the selected ones choose first)
    const placed = [];
    const order = [...want].sort((a, b) => (b === this.hover) - (a === this.hover) || this.selected.has(b) - this.selected.has(a) || a - b);
    for (const head of order) {
      const inst = this.fixtures.get(head);
      if (!inst) continue;
      p.copy(inst.holder.position);
      // (a plot's number goes under the light: from the front or side,
      // under its body)
      if (!plot) p.y += (inst.hung ? 0.25 : inst.sk.height + 0.12);
      else if (this.proj === "front" || this.proj === "side") p.y -= inst.hung ? inst.sk.height : 0;
      p.project(this.camera);
      let tag = this.tags.get(head);
      if (!tag) {
        tag = document.createElement("div");
        this.labels.appendChild(tag);
        this.tags.set(head, tag);
      }
      const d = inst.data;
      const brand = d.body && d.body.brand !== "generic" ? d.body.brand_name + " " : "";
      // the full name only where there is room for it: the light under the
      // pointer, or a single selected light; otherwise just its number
      const full = head === this.hover || want.size === 1;
      const prog = inst.cur && inst.cur.prog ? `  ▶ ${inst.cur.prog}` : "";
      const drawn = !!(this.drawn && this.drawn.has(head));
      const text = (full ? `${head}  ${brand}${d.model || ""}`.trim() + (drawn ? "  · standard model" : "") : String(head)) + prog;
      const cls = "stage-tag" + (plot && !full ? " plot" : "") + (this.selected.has(head) ? " sel" : "") + (drawn ? " drawn" : "");
      if (tag.textContent !== text) tag.textContent = text;
      if (tag.className !== cls) tag.className = cls;
      const sx = (p.x + 1) / 2 * w;
      let sy = (1 - p.y) / 2 * h;
      const half = full ? 90 : plot ? 5 + 3.5 * text.length : 17, tall = plot ? 17 : 18;
      const taken = (y) => placed.some(([x, yy, r]) => Math.abs(x - sx) < half + r && Math.abs(yy - y) < tall);
      let clash = taken(sy);
      if (clash && plot && !full) {
        const other = [sy + tall, sy - tall - 24, sy + 2 * tall].find((y) => !taken(y));
        if (other !== undefined) { sy = other; clash = false; }
      }
      tag.style.display = p.z > 1 || clash ? "none" : "";
      if (!clash) placed.push([sx, sy, half]);
      tag.style.left = sx.toFixed(1) + "px";
      tag.style.top = sy.toFixed(1) + "px";
    }
    for (const inst of this.fixtures.values()) {
      const peeked = peek.has(inst.head) && !this.selected.has(inst.head);
      const on = this.selected.has(inst.head) || peeked;
      if (on && !inst.ring) {
        inst.ring = new THREE.Mesh(new THREE.RingGeometry(inst.sk.radius * 1.05, inst.sk.radius * 1.2, 40),
          new THREE.MeshBasicMaterial({ color: 0x38bdf8, transparent: true, opacity: 0.9, side: THREE.DoubleSide, toneMapped: false }));
        inst.ring.rotation.x = -Math.PI / 2;
        inst.holder.add(inst.ring);
      }
      if (this.wire) {
        inst.wireSel = this.selected.has(inst.head);
        const want = inst.wireSel ? WIRE_SEL : this._plotMat(inst);
        if (inst.wireMat !== want) { inst.wireMat = want; wireTint(inst.holder, want); }
      }
      if (inst.ring) {
        inst.ring.userData.wireSkip = true;
        inst.ring.visible = on;
        inst.ring.material.color.setHex(peeked ? 0xf5a524 : 0x38bdf8);
        inst.ring.position.y = inst.hung ? 0.02 : 0.01;
      }
    }
  }

  destroy() {
    this.destroyed = true;
    cancelAnimationFrame(this._raf);
    ndiOffer(this, false);
    if (this._ndiOff) this._ndiOff();
    releaseScreens(this.built);
    if (this.sceneRT) { this.sceneRT.dispose(); this.beamRT.dispose(); }
    for (const p of Object.values(this._pipes || {})) { if (p.bloom) p.bloom.dispose(); p.post.dispose(); }
    this.mirror.dispose();
    if (this.resizeObserver) this.resizeObserver.disconnect();
    if (this.renderer) {
      this.renderer.dispose();
      this.renderer.domElement.remove();
    }
    if (this.labels) this.labels.remove();
  }
}

mix(Stage, CameraPart, PlanPart, PointerPart, LightPart, FramesPart);
