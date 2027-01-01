// Each picture of the 3D view drawn: the passes, both eyes in VR, pictures, films
// and NDI.  Part of Stage (stage.js).

import * as THREE from "three";
import { bloom } from "three/addons/tsl/display/BloomNode.js";
import { fxaa } from "three/addons/tsl/display/FXAANode.js";
import { renderOutput, texture as textureNode, uniform } from "three/tsl";
import { ndiOut, ndiSender, ndiSendFrame } from "../ndi.js";
import { beamUpsample, VOL } from "./beams.js";
import { DEG } from "./look.js";
import { pictureOut } from "./picture.js";

export class FramesPart {
  /**
   * A film drawn frame by frame (movierender.js): the 3D at W x H pixels,
   * the perspective view, nothing selected; the desk's own looks wait.
   * filmLooks() / filmFrame() then draw it on the film's clock; endFilm()
   * puts everything back.
   */
  beginFilm(W, H) {
    this.filming = { ratio: this.q.ratio, selected: this.selected };
    this.recording = this.recording || { keep: this.q.ratio, film: true };
    if (!this.camera.isPerspectiveCamera) this._perspective();
    this.selected = new Set();
    this.renderer.setPixelRatio(1);
    this.renderer.setSize(W, H, false);
    this.persp.aspect = W / H;
    this.persp.updateProjectionMatrix();
    // WebGPU: a canvas can't be read back once it is drawn, so the film's
    // pictures go into a texture of their own (filmPixels)
    if (this.renderer.backend && this.renderer.backend.isWebGPUBackend) {
      this._filmRT = new THREE.RenderTarget(W, H, { type: THREE.UnsignedByteType, depthBuffer: false });
    }
    this.dirty = true;
  }

  /** The film's last picture as pixels (WebGPU): {data (RGBA, top row
   *  first), stride (bytes a row: rows are padded to 256)}; null when the
   *  canvas itself is to be read (WebGL 2). */
  async filmPixels() {
    const rt = this._filmRT;
    if (!rt) return null;
    const data = await this.renderer.readRenderTargetPixelsAsync(rt, 0, 0, rt.width, rt.height);
    return { data, stride: Math.ceil(rt.width * 4 / 256) * 256, width: rt.width, height: rt.height };
  }

  /** The looks a film's notes say were sent at `ms` (the film's clock). */
  filmLooks(ms, looks, holdMs) {
    this._clock = ms;
    this._filmLooking = true;
    try { this.setLooks(looks, holdMs); } finally { this._filmLooking = false; }
  }

  /** Draw the film's picture at `ms` (its own clock). */
  filmFrame(ms) {
    this._clock = ms;
    this._tick(ms, true);
  }

  endFilm() {
    const f = this.filming;
    if (!f) return;
    this.filming = null;
    this._clock = null;
    if (this._filmRT) { this._filmRT.dispose(); this._filmRT = null; }
    if (this.recording && this.recording.film) this.recording = null;
    this.selected = f.selected;
    this.q.ratio = f.ratio;
    this.resize();
    // the desk's looks again, from where the show is now
    for (const inst of this.fixtures.values()) { inst.t0 = performance.now(); inst.mixAt = 0; }
    if (this._liveLooks) { this.setLooks(this._liveLooks, 0); this._liveLooks = null; }
    this.dirty = true;
  }

  /** The 3D out as NDI (the desktop app, Connect -> Video (NDI)): the picture
   *  just drawn, cropped to the output's shape, at its size and rate.  The
   *  labels are on the page, not in the picture, so they don't go out. */
  _ndiSend(now) {
    if (this.filming) return;
    const o = ndiOut();
    if (!o.on || !o.sending || ndiSender() !== this) return;
    if (now - (this._ndiLast || 0) < 1000 / (o.fps || 30) - 3) return;
    this._ndiLast = now;
    const src = this.renderer.domElement;
    const W = o.w || 1280, H = o.h || 720;
    if (!src.width || !src.height) return;
    const cv = this._ndiCv || (this._ndiCv = document.createElement("canvas"));
    if (cv.width !== W || cv.height !== H) { cv.width = W; cv.height = H; }
    const ctx = this._ndiCtx || (this._ndiCtx = cv.getContext("2d", { willReadFrequently: true }));
    const k = Math.min(src.width / W, src.height / H);
    const sw = W * k, sh = H * k;
    ctx.drawImage(src, (src.width - sw) / 2, (src.height - sh) / 2, sw, sh, 0, 0, W, H);
    ndiSendFrame(W, H, ctx.getImageData(0, 0, W, H).data, o.fps || 30);
  }

  /** The pictures a view is drawn into, w x h pixels (the beams at half
   *  of it). */
  _targets(w, h) {
    w = Math.max(1, Math.floor(w));
    h = Math.max(1, Math.floor(h));
    if (!this.sceneRT) {
      this.sceneRT = new THREE.RenderTarget(w, h, { type: THREE.HalfFloatType, depthBuffer: true });
      this.sceneRT.depthTexture = new THREE.DepthTexture(w, h);
      this.sceneRT.depthTexture.minFilter = this.sceneRT.depthTexture.magFilter = THREE.NearestFilter;
      this.beamRT = new THREE.RenderTarget(1, 1, { type: THREE.HalfFloatType, depthBuffer: false });
      this._sceneTex = textureNode(this.sceneRT.texture);
      this._beamSize = uniform(new THREE.Vector2(1, 1));
      VOL.depth.value = this.sceneRT.depthTexture;
    }
    if (this.sceneRT.width !== w || this.sceneRT.height !== h) this.sceneRT.setSize(w, h);
    const bw = Math.max(1, Math.ceil(w / 2)), bh = Math.max(1, Math.ceil(h / 2));
    if (this.beamRT.width !== bw || this.beamRT.height !== bh) this.beamRT.setSize(bw, bh);
    this._beamSize.value.set(bw, bh);
  }

  /** The picture's last steps for one view - the screen's, or one eye's in
   *  VR: each has its own, as the glow is worked out once a picture. */
  _pipe(name) {
    return this._pipes[name] || (this._pipes[name] = { post: new THREE.RenderPipeline(this.renderer), key: null, bloom: null });
  }

  /** What the last steps do: the beams over the room, the glow round the
   *  bright parts, the true colour (picture.js), smooth edges (FXAA).  The
   *  recipe depends on these only, never on which beams are lit: a strobe
   *  would otherwise rebuild it at every flash. */
  _recipe(pipe, glow, vol, fx, lux) {
    const key = `${glow}|${vol}|${fx}|${lux}`;
    if (key === pipe.key) return;
    pipe.key = key;
    let hdr = this._sceneTex;
    if (vol) hdr = hdr.add(beamUpsample(this.beamRT.texture, this._beamSize));
    if (pipe.bloom) pipe.bloom.dispose();
    // (the glow sees the light as the standard exposure would: a bright
    // sky, exposed darker, mustn't glow all over - _applyExposure)
    const bs = this._bloomScale || (this._bloomScale = uniform(1));
    pipe.bloom = glow ? bloom(hdr.mul(bs), 0.55, 0.4, 0.9) : null;
    // the light map's false colours go to the screen as they are (the
    // legend's colours): no exposure, no curve, no glow
    let out = lux ? renderOutput(hdr, THREE.NoToneMapping, THREE.SRGBColorSpace) : pictureOut(glow ? hdr.add(pipe.bloom.div(bs)) : hdr);
    if (fx) out = fxaa(out);
    pipe.post.outputColorTransform = false;           // the true-colour step does it (picture.js)
    pipe.post.outputNode = out;
    pipe.post.needsUpdate = true;
  }

  /** Draw the frame: the room (with its depth), the beams in haze over it,
   *  the glow, the true colour and smooth edges - in VR the same for each
   *  eye (_presentEyes). */
  _present(glow) {
    if (this.xrOn) { this._presentEyes(glow); return; }
    const r = this.renderer;
    const size = r.getDrawingBufferSize(this._dbs || (this._dbs = new THREE.Vector2()));
    const keep = r.getRenderTarget();
    // (a film on WebGPU: into a picture of its own, read back for the encoder)
    this._view(glow, this.camera, size.x, size.y, this._pipe("screen"), this.filming && this._filmRT ? this._filmRT : keep);
    r.setRenderTarget(keep);
  }

  /**
   * One view of the room, whole, as `cam` sees it at w x h pixels: the
   * floor's mirror, the room with its depth, the beams in haze, then the
   * last steps into `out` (null: the screen, or the headset - `eye`: only
   * that eye's part of its picture).
   */
  _view(glow, cam, w, h, pipe, out, eye = null) {
    const r = this.renderer;
    this._targets(w, h);
    const vol = this._volumetric();
    const lux = !!this.options.lightMap;
    if (lux) glow = false;
    this._recipe(pipe, glow, vol, !this.wire, lux);
    const z01 = r.coordinateSystem === THREE.WebGPUCoordinateSystem ? 1 : 0;
    // the floor's mirror first (the floor's shader reads it): a shiny
    // floor, the camera above it
    const fm = this.built && this.built.mirror;
    cam.updateMatrixWorld();
    if (fm && fm.sheen > 0.05 && !this.wire && !lux && this.options.mirror !== false && cam.isPerspectiveCamera
        && cam.matrixWorld.elements[13] > 0.05 && !this.options.lightsOnly) {
      const ms = this._ms || (this._ms = new THREE.Vector2());
      ms.set(this.sceneRT.width * 0.5, this.sceneRT.height * 0.5);
      VOL.z01.value = z01;
      VOL.near.value = cam.near;
      VOL.far.value = cam.far;
      this.mirror.render(r, this.scene, this.beamScene, cam, ms,
        { beams: vol && this.beamScene.children.some((m) => m.visible), hide: fm.hide, steps: 8 });
    } else this.mirror.off();
    r.setRenderTarget(this.sceneRT);
    if (this.wire) this._renderPlot(cam);
    else r.render(this.scene, cam);
    if (vol) {
      VOL.z01.value = z01;
      VOL.near.value = cam.near;
      VOL.far.value = cam.far;
      VOL.steps.value = 24;
      const clear = r.getClearColor(this._clr || (this._clr = new THREE.Color())), alpha = r.getClearAlpha();
      r.setClearColor(0x000000, 0);
      r.setRenderTarget(this.beamRT);
      if (this.beamScene.children.some((m) => m.visible)) r.render(this.beamScene, cam);
      else r.clear();
      r.setClearColor(clear, alpha);
    }
    r.setRenderTarget(out);
    const xr = eye && r.getOutputRenderTarget();
    if (xr) {
      // only this eye's part of the headset's picture (its clear too)
      xr.viewport.copy(eye.viewport);
      xr.scissor.copy(eye.viewport);
      r.setScissorTest(true);
    }
    pipe.post.render();
    if (xr) {
      r.setScissorTest(false);
      xr.viewport.set(0, 0, xr.width, xr.height);
      xr.scissor.set(0, 0, xr.width, xr.height);
    }
  }

  /**
   * VR (vr.js): the whole picture for each eye - the mirror floor, the
   * beams as light in the haze, the glow, the true colour, smooth edges -
   * drawn as the screen's is, at the eye's own size, into its half of the
   * headset's picture.
   */
  _presentEyes(glow) {
    const r = this.renderer, xr = r.xr;
    if (!r.getOutputRenderTarget()) return;
    // where the headset is now, and so each eye (three.js works this out
    // itself only for a scene drawn straight to the headset)
    if (this.camera.parent) this.camera.parent.updateWorldMatrix(true, false);
    xr.updateCamera(this.camera);
    const eyes = xr.getCamera().cameras;
    const full = r.getDrawingBufferSize(this._xrSize || (this._xrSize = new THREE.Vector2()));
    const W = full.x, H = full.y;
    // the pipeline's own pictures (the glow, smooth edges) at the eye's size
    const sized = typeof r._setXRLayerSize === "function";
    try {
      eyes.forEach((eye, i) => {
        const w = Math.max(1, Math.round(eye.viewport.z)), h = Math.max(1, Math.round(eye.viewport.w));
        if (sized) r._setXRLayerSize(w, h);
        this._view(glow, this._eyeCam(i, eye), w, h, this._pipe("eye" + i), null, eye);
      });
    } finally {
      if (sized) r._setXRLayerSize(W, H);
    }
  }

  /** A headset's eye as a camera of its own (the views are drawn one at a
   *  time): where it is, and its own lopsided view. */
  _eyeCam(i, eye) {
    const list = this._eyes || (this._eyes = []);
    let c = list[i];
    if (!c) {
      c = list[i] = new THREE.PerspectiveCamera();
      c.matrixAutoUpdate = false;
      c.matrixWorldAutoUpdate = false;
      c.userData.eye = true;                // (its mirror copies its view: reflect.js)
    }
    c.matrix.copy(eye.matrixWorld);
    c.matrixWorld.copy(eye.matrixWorld);
    c.matrixWorldInverse.copy(eye.matrixWorldInverse);
    c.matrixWorld.decompose(c.position, c.quaternion, c.scale);
    c.coordinateSystem = this.renderer.coordinateSystem;
    c.projectionMatrix.copy(eye.projectionMatrix);
    c.projectionMatrixInverse.copy(eye.projectionMatrixInverse);
    // its near and far from its own view (the beams in haze end at the
    // room's depth with them)
    const e = c.projectionMatrix.elements;
    if (c.coordinateSystem === THREE.WebGPUCoordinateSystem) { c.near = e[14] / e[10]; c.far = e[14] / (e[10] + 1); }
    else { c.near = e[14] / (e[10] - 1); c.far = e[14] / (e[10] + 1); }
    c.fov = 2 * Math.atan(1 / e[5]) / DEG;
    c.aspect = e[5] / e[0];
    return c;
  }

  /** A still of the view at print size (the long side `longSide` px), as
   *  a PNG data URL: the scene rendered again at a higher resolution. */
  photo(longSide = 3840) {
    const w = Math.max(1, this.el.clientWidth), h = Math.max(1, this.el.clientHeight);
    const keep = this.q.ratio;                  // (a recording's, while one runs)
    this._still = true;
    this.q.ratio = Math.min(4, Math.max(1, longSide / Math.max(w, h)));
    this.resize();
    if (this._aimLines) this._aimLines.visible = false;      // (a tool, not the picture)
    this._present(!!this.options.bloom);
    const url = this.renderer.domElement.toDataURL("image/png");
    this._still = false;
    this.q.ratio = keep;
    this.resize();
    this.dirty = true;
    return url;
  }

  /** Record the view as a video stream: the canvas at `longSide` pixels
   *  on its long side (1920 = full HD), 30 frames a second, that size held
   *  while it records.  stopRecording() puts it back. */
  startRecording(longSide = 1920, fps = 30) {
    const dom = this.renderer.domElement;
    if (!dom.captureStream) return null;
    const w = Math.max(1, this.el.clientWidth), h = Math.max(1, this.el.clientHeight);
    this.recording = { keep: this.q.ratio };
    this.q.ratio = Math.min(4, Math.max(0.5, longSide / Math.max(w, h)));
    this.resize();
    return dom.captureStream(fps);
  }

  stopRecording() {
    if (!this.recording) return;
    this.q.ratio = this.recording.keep;
    this.recording = null;
    this.resize();
  }
}
