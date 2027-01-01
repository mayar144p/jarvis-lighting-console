// Effects tab -> Paint the rig: a gradient of colours across the room, pixel
// patterns, and a picture or a video laid over the lights - each a tile, its
// settings beside it (effects.js fxSettings).  Pixel bars and panels count
// cell by cell.  A picture is shrunk here (at most 64 pixels each way) and
// kept with the show.  A video's file is sent to the desk once and kept
// there with the show: the desk plays it by itself (with FFmpeg), so no
// window needs to stay open; without FFmpeg this browser plays it from the
// desk and sends its frames.  An NDI source (live video from the network,
// the desktop app) is kept by name and sent the same way while this screen
// uses it.
import { act, post, token } from "../core/api.js";
import { drawnPicture } from "./fxpicture.js";
import { hasExtra } from "../shell/extras.js";
import { run } from "../core/actions.js";
import { state } from "../core/store.js";
import { $, h, toast, confirmBox, promptBox } from "../core/ui.js";
import { ndiFeed, ndiHere } from "/js/ndi.js";
import { pickNdiSource, NDI_HOWTO } from "../connect/ndipick.js";
import { fxSettings, fxTile, openFx, renderRunning, runningFx } from "./effects.js";
import { speedRow } from "./fxrows.js";
import { icon } from "../core/icons.js";
import { PATTERNS, cellsPicture, colourRow, matrixBlock, patternPicture, segRow, editDrawing, through, openDraw, openLayout, selectedPanels, suits, readPictureFile, pictureToPixels, shrinkTo } from "./pixdraw.js";

const MAX_ANIM_PIXELS = 64 * 64 * 64;   // the desk keeps an animation up to this many pixels, all frames together

const SPACES = [["left-right", "Left → right"], ["right-left", "Right → left"], ["stage-out", "Stage → out"],
  ["back-in", "Out → stage"], ["up", "Bottom → top"], ["down", "Top → bottom"], ["centre-out", "Centre → out"],
  ["outside-in", "Outside → in"], ["around", "Round the room"]];
const MAX_SIDE = 64;

const grad = { colours: ["#ff0040", "#2050ff"], space: "left-right", moves: false, speed: 0.3, beats: 0 };
const players = new Map();      // media id -> {video, url, timer, canvas}
let key = "";

const media = () => (state.snap && state.snap.media) || [];

/** w x h RGB of a drawable (an image or a video frame), shrunk to fit. */
function grab(src, sw, sh, canvas) {
  const k = Math.min(1, MAX_SIDE / Math.max(sw, sh));
  const w = Math.max(1, Math.round(sw * k)), h2 = Math.max(1, Math.round(sh * k));
  canvas.width = w; canvas.height = h2;
  const ctx = canvas.getContext("2d", { willReadFrequently: true });
  ctx.drawImage(src, 0, 0, w, h2);
  const px = ctx.getImageData(0, 0, w, h2).data;
  const rgb = new Uint8Array(w * h2 * 3);
  for (let i = 0, j = 0; i < px.length; i += 4, j += 3) { rgb[j] = px[i]; rgb[j + 1] = px[i + 1]; rgb[j + 2] = px[i + 2]; }
  let bin = "";
  for (let i = 0; i < rgb.length; i += 0x8000) bin += String.fromCharCode.apply(null, rgb.subarray(i, i + 0x8000));
  return { w, h: h2, data: btoa(bin) };
}

/** A frame of a playing video (or NDI) for the desk.  When it plays on panels
 * or across a wall, the desk says the size (the wall's pixels) and fit it
 * wants: the frame is shrunk to exactly that, each pixel the average of what
 * it covers, so it lands pixel for pixel.  Otherwise up to 64 pixels across. */
function frameFor(id, src, sw, sh, canvas) {
  const m = media().find((x) => x.id === id);
  const want = m && m.want;
  if (!want) return grab(src, sw, sh, canvas);
  const d = shrinkTo(src, want.w, want.h, want.fit);
  const rgb = new Uint8Array(want.w * want.h * 3);
  for (let i = 0, j = 0; i < d.length; i += 4, j += 3) { rgb[j] = d[i]; rgb[j + 1] = d[i + 1]; rgb[j + 2] = d[i + 2]; }
  let bin = "";
  for (let i = 0; i < rgb.length; i += 0x8000) bin += String.fromCharCode.apply(null, rgb.subarray(i, i + 0x8000));
  return { w: want.w, h: want.h, data: btoa(bin) };
}

/** A video file to the desk, once: kept on that computer with the show (the
 * same store as the stage screens' clips).  Its id, or null (said why). */
async function uploadClip(file) {
  toast(`Sending ${file.name} to the desk…`, "", 2000);
  try {
    const t = token();
    const r = await fetch("/api/console/screen_media", { method: "POST", body: file,
      headers: { "Content-Type": "application/x-haze-upload", ...(t ? { "X-Haze-Token": t } : {}) } });
    const d = await r.json().catch(() => ({}));
    if (!r.ok || !d.id) throw new Error(d.error || `the upload failed (${r.status})`);
    if (d.kind !== "clip") throw new Error("that isn't a video the desk can play (MP4, WebM or MOV)");
    return d.id;
  } catch (e) {
    toast(`The video wasn't kept: ${e.message || e}`, "bad", 6000);
    return null;
  }
}

/** Keep a video (a new one, or the file for one kept by name only): its file
 * goes to the desk, then the desk plays it - or, without FFmpeg there, this
 * browser does.  The media id, or null. */
async function keepVideo(file, id = null) {
  const name = file.name.replace(/\.[^.]+$/, "").slice(0, 40);
  const clip = await uploadClip(file);
  if (!clip) return null;
  const old = id && media().find((m) => m.id === id);
  const r = await run("media_save", { name: old ? old.name : name, kind: "video", clip, ...(id ? { id } : {}) }, { toast: !id });
  if (!r.ok) return null;
  const m = (r.media || []).find((x) => x.id === r.id);
  if (m && !m.desk) startVideo(r.id, clipUrl(clip));
  else stopVideo(r.id);
  return r.id;
}

const clipUrl = (clip) => "/api/console/screen_media?id=" + encodeURIComponent(clip);

async function addFile(file) {
  if (!file) return;
  if (file.type.startsWith("video/")) {
    await keepVideo(file);
    return;
  }
  const name = file.name.replace(/\.[^.]+$/, "").slice(0, 40);
  if (/gif$/i.test(file.type) || /\.gif$/i.test(file.name)) {
    // an animated GIF keeps moving: all its frames (up to 64), each for its own time
    try {
      const got = await readPictureFile(file);
      if (got.frames) {
        const sw = got.frames[0].width, sh = got.frames[0].height, n = got.frames.length;
        let k = Math.min(1, MAX_SIDE / Math.max(sw, sh));
        k = Math.min(k, Math.sqrt(MAX_ANIM_PIXELS / (sw * sh * n)));
        const w = Math.max(1, Math.round(sw * k)), hh = Math.max(1, Math.round(sh * k));
        const rgb = new Uint8Array(w * hh * n * 3);
        got.frames.forEach((c, f) => pictureToPixels(c, w, hh, "stretch").forEach((px, i) => {
          const o = (f * w * hh + i) * 3;
          rgb[o] = parseInt(px.slice(1, 3), 16); rgb[o + 1] = parseInt(px.slice(3, 5), 16); rgb[o + 2] = parseInt(px.slice(5, 7), 16);
        }));
        let bin = "";
        for (let i = 0; i < rgb.length; i += 0x8000) bin += String.fromCharCode.apply(null, rgb.subarray(i, i + 0x8000));
        await run("media_save", { name, kind: "image", w, h: hh * n, data: btoa(bin), frames: n, delays: got.delays }, { toast: true });
        if (got.thinned) toast(`The GIF has ${got.thinned} frames: ${n} of them kept, same speed`);
        return;
      }
    } catch (e) {
      toast(e.message || String(e), "bad");
      return;
    }
  }
  const url = URL.createObjectURL(file);
  try {
    const img = new Image();
    await new Promise((ok, bad) => { img.onload = ok; img.onerror = () => bad(new Error("not a picture this browser can read")); img.src = url; });
    const g = grab(img, img.naturalWidth, img.naturalHeight, document.createElement("canvas"));
    await run("media_save", { name, kind: "image", ...g }, { toast: true });
  } catch (e) {
    toast(e.message || String(e), "bad");
  } finally {
    URL.revokeObjectURL(url);
  }
}

/** This browser plays a video (a file picked here, or the desk's copy by its
 * address) and sends its frames to the desk. */
function startVideo(id, src) {
  stopVideo(id);
  const own = typeof src !== "string";
  const url = own ? URL.createObjectURL(src) : src;
  const video = h("video", { src: url, muted: true, loop: true, playsInline: true });
  video.muted = true;
  const canvas = document.createElement("canvas");
  const p = { video, url: own ? url : null, canvas, timer: 0, busy: false };
  players.set(id, p);
  video.play().catch((e) => toast("The video won't play: " + (e.message || e), "bad"));
  p.timer = setInterval(async () => {
    if (p.busy || video.readyState < 2 || !video.videoWidth) return;
    p.busy = true;
    try { await post("/api/console/media_frame", { id, ...frameFor(id, video, video.videoWidth, video.videoHeight, canvas) }); } catch (e) { /* the next one */ }
    p.busy = false;
  }, 40);
  renderPix(true);
}

function stopVideo(id) {
  const p = players.get(id);
  if (!p) return;
  clearInterval(p.timer);
  if (p.video) p.video.pause();
  if (p.url) URL.revokeObjectURL(p.url);
  if (p.feed) p.feed.release();
  players.delete(id);
  renderPix(true);
}

/** An NDI source's frames to the desk, each new one (at most 25 a second). */
function startNdi(id, source) {
  stopVideo(id);
  if (!ndiHere) { toast("NDI works in the Haze desktop app.", "bad"); return; }
  const feed = ndiFeed(source);
  const canvas = document.createElement("canvas");
  const p = { feed, canvas, timer: 0, busy: false, seen: 0 };
  players.set(id, p);
  p.timer = setInterval(async () => {
    if (feed.error && !feed.frames) { toast(`NDI: ${feed.error}`, "bad"); stopVideo(id); return; }
    if (p.busy || feed.frames === p.seen) return;
    p.seen = feed.frames;
    p.busy = true;
    try { await post("/api/console/media_frame", { id, ...frameFor(id, feed.canvas, feed.canvas.width, feed.canvas.height, canvas) }); } catch (e) { /* the next one */ }
    p.busy = false;
  }, 40);
  renderPix(true);
}

async function addNdi() {
  const source = await pickNdiSource();
  if (!source) return;
  const r = await run("media_save", { kind: "ndi", source, name: source.slice(0, 40) }, { toast: true });
  if (r.ok) startNdi(r.id, source);
}

// where a light sits along the gradient, as the desk works it out (seen from the front)
const ALONG = { "left-right": (u) => u, "right-left": (u) => 1 - u, up: (u, v) => 1 - v, "back-in": (u, v) => 1 - v, down: (u, v) => v, "stage-out": (u, v) => v,
  "centre-out": (u) => Math.abs(u - 0.5) * 2, "outside-in": (u) => 1 - Math.abs(u - 0.5) * 2, around: (u, v) => Math.atan2(v - 0.5, u - 0.5) / (2 * Math.PI) + 0.5 };
const gradientPicture = (on, cls) => cellsPicture((t) => (u, v) => {
  let f = ALONG[grad.space](u, v);
  if (grad.moves) { f = (f + t * grad.speed) % 2; if (f > 1) f = 2 - f; }
  return through(grad.colours, f);
}, on, cls);

function gradientBlock(playing) {
  if (playing && playing.id !== grad.from) {               // (what plays, wherever it was set)
    const p = playing.params || {};
    Object.assign(grad, { from: playing.id, colours: [...(p.colours || grad.colours)], space: p.space || grad.space, moves: !!p.speed, speed: p.speed || grad.speed, beats: p.beats || 0 });
  }
  const start = async () => {
    const r = await run("run_gradient", { colours: grad.colours, space: grad.space,
      ...(!grad.moves ? { speed: 0 } : grad.beats ? { speed: 1, beats: grad.beats } : { speed: grad.speed }) }, { toast: true });
    if (r.ok) grad.from = r.fx;
  };
  let t = 0;
  const changed = () => { clearTimeout(t); if (playing) t = setTimeout(start, 250); }, redraw = () => renderRunning(true);
  const way = h("select.select", { "aria-label": "Which way the colours run", onchange: () => { grad.space = way.value; changed(); } }, ...SPACES.map(([v, l]) => h("option", { value: v }, l)));
  way.value = grad.space;
  return { start, pic: gradientPicture(() => grad.moves, "fxpic live"), body: [
    colourRow(grad.colours, { min: 2, max: 6, add: "#ffffff", changed, redraw }),
    h("div.fxr", h("div.fxr-h", h("span.k", "Which way")), way),
    segRow("The colours", [[false, "Stand still"], [true, "Move along"]], grad.moves, (v) => { grad.moves = v; changed(); redraw(); }),
    grad.moves ? speedRow({ value: grad.speed, unit: "a second", beats: grad.beats, onSpeed: (v) => { grad.speed = v; if (playing) run("fx_tweak", { id: playing.id, params: { speed: v } }, { silentError: true }); },
      onBeats: (b) => { grad.beats = b; if (playing) run("fx_beats", { id: playing.id, beats: b }); redraw(); } }) : null] };
}
const LEVEL_FIRST = () => h("p.muted.small", (selectedPanels().length ? "Pixel bars and panels count cell by cell. " : "") + "Bring the lights up first: this paints colour, not brightness.");
function paintBlock(key) {
  const what = key.split(":")[1], label = what === "gradient" ? "Gradient" : (PATTERNS.find(([v]) => v === what) || [])[1];
  if (!label) return null;
  const playing = runningFx(key), s = what === "gradient" ? gradientBlock(playing) : matrixBlock(what, playing, () => renderRunning(true));
  return { ...s, name: label, body: [...s.body, LEVEL_FIRST()] };
}

// the wall as it will hang: the panels by number, row by row
function wallPic(ps, across) {
  const n = Math.max(1, Math.min(ps.length, Math.round(across)));
  return h("div.wall-pic", { style: { "--n": String(n), "--shape": String((n * ps[0].cols) / (Math.ceil(ps.length / n) * ps[0].rows)) } }, ...ps.map((p) => h("i", String(p.head_no))));
}

/** Panels side by side, one screen: how many across, then the desk lines them up. */
async function makeWall() {
  const ps = selectedPanels().sort((a, b) => a.head_no - b.head_no);
  if (ps.length < 2) { toast("Select two or more LED panels"); return; }
  const guess = Math.max(1, Math.round(Math.sqrt(ps.length)));
  const across = await promptBox(`Make a wall of ${ps.length} panels`, "How many across?", String(guess),
    { ok: "Line them up", unit: "across", min: 1, max: ps.length, pic: (n) => wallPic(ps, n || guess), note: `${ps[0].name} stays top left. The rest follow by number, row by row.` });
  if (across === null) return;
  run("panel_wall", { heads: ps.map((p) => p.head_no), across: +across }, { toast: true });
}

function panelKey() { return selectedPanels().map((p) => `${p.head_no}:${p.cols}x${p.rows}`).join(","); }
function panelNote() {
  const ps = selectedPanels();
  const sizes = [...new Set(ps.map((p) => `${p.cols}\u00a0×\u00a0${p.rows}`))];
  return `${ps.length} with pixels: ${sizes.join(", ")}`;
}

// how each picture / video fills a panel or a wall of another shape (kept while the page is open)
const fits = new Map();
const fitOf = (m) => fits.get(m.id) || (m.kind === "image" ? "fit" : "fill");
const FIT_OPTS = [["fill", "Fill (crop the edges)"], ["fit", "Whole picture"], ["stretch", "Stretch"]];

const views = new Map();               // how each lies over the lights, as picked
const VIEWS = [["front", "Front", "Over the rig as seen from the front"], ["top", "From above", "Over the rig as seen from above"]];
const PANEL_VIEWS = [["wall", "Across the wall", "One picture across the selected panels, as they hang side by side (Make a wall… lines them up)"], ["panel", "On each panel", "Every selected panel shows the whole picture"]];

/** A picture's or a video's settings, beside its tile. */
function mediaBlock(key) {
  const m = media().find((x) => `media:${x.id}` === key);
  if (!m) return null;
  const p = players.get(m.id), playing = runningFx(key), redraw = () => renderRunning(true);
  const view = playing ? playing.params.view : views.get(m.id) || (selectedPanels().length ? "wall" : "front");
  const start = (v = view) => run("run_media", { id: m.id, view: v, ...(v === "wall" || v === "panel" ? { fit: fitOf(m) } : {}) }, { toast: true });
  let play = null;
  if (m.kind === "ndi") {
    play = p ? h("button.btn", { type: "button", onclick: () => stopVideo(m.id) }, "■ Stop here")
      : h("button.btn", { type: "button", title: ndiHere ? `Take ${m.source} from the network here; the lights follow it` : NDI_HOWTO,
        disabled: !ndiHere, onclick: () => startNdi(m.id, m.source) }, "▶ Use here");
  } else if (m.kind === "video") {
    if (m.desk) play = null;                               // (the desk plays it: nothing to do here)
    else if (p) play = h("button.btn", { type: "button", onclick: () => stopVideo(m.id) }, "■ Stop here");
    else if (m.clip && !/missing/.test(m.desk_why || "")) {
      play = h("button.btn", { type: "button", title: "Play the desk's copy in this browser; the lights follow it while this window is open",
        onclick: () => startVideo(m.id, clipUrl(m.clip)) }, "▶ Play here");
    } else {
      const pick = h("input", { type: "file", accept: "video/*", hidden: true,
        onchange: (e) => e.target.files[0] && keepVideo(e.target.files[0], m.id) });
      play = h("span", pick, h("button.btn", { type: "button", title: "Pick the video file once: the desk keeps it with the show", onclick: () => pick.click() }, "Pick the file…"));
    }
  }
  const vidNote = m.kind !== "video" ? ""
    : m.desk ? (m.in_use ? "Video: the desk plays it" : "Video: the desk plays it when you start it")
    : p ? "Video: playing in this window" : (m.playing ? "Video: playing in a window" : "Video: not playing");
  const says = m.kind === "ndi" ? `Live video (NDI): ${m.playing ? "coming in" : "not coming in"}` : m.kind === "video" ? vidNote + (m.desk_why ? `. ${m.desk_why.replace(/^./, (c) => c.toUpperCase())}` : "")
    : m.frames ? `Moving picture, ${m.w} × ${m.h}, ${m.frames} frames` : `Picture, ${m.w} × ${m.h}`;
  const pickView = (v) => { views.set(m.id, v); if (playing) start(v); else redraw(); };
  const fit = h("select.select", { "aria-label": "When its shape is another", title: "Fill it (the edges cropped), show the whole picture (black bars) or stretch it",
    onchange: () => { fits.set(m.id, fit.value); if (playing) start(); } }, ...FIT_OPTS.map(([v, l]) => h("option", { value: v }, l)));
  fit.value = fitOf(m);
  return { name: m.name, start: () => start(), pic: mediaPicture(m, "fxpic live"), body: [
    h("div.fxr", h("p.muted.small", says), play),
    segRow("Seen", VIEWS, view, pickView),
    selectedPanels().length ? segRow("On the panels", PANEL_VIEWS, view, pickView) : null,
    view === "wall" || view === "panel" ? h("div.fxr", h("div.fxr-h", h("span.k", "When its shape is another")), fit) : null,
    h("div.row-btns", m.kind === "image" && m.w <= 96 && m.h <= 96 ? h("button.btn", { type: "button", title: "Draw on it again", onclick: () => editDrawing(m) }, "Draw on it…") : null,
      h("button.btn", { type: "button", title: "Take it out of the show", onclick: async () => {
        if (await confirmBox(`Delete “${m.name}”?`, "It goes from the show. Undo brings it back.", { ok: "Delete", danger: true, pic: h("div", mediaPicture(m, "fxpic live")) })) { stopVideo(m.id); run("media_delete", { id: m.id }, { toast: true }); }
      } }, "Delete…")),
    LEVEL_FIRST()].filter(Boolean) };
}

// a kept picture on its tile (its first frame); a video is the frame it is at
// in this window, else a film strip's sign
const shots = new Map();
function mediaPicture(m, cls) {
  const key = `${m.id}:${m.w}x${m.h}`;
  if (m.kind === "image" && !shots.has(key)) {
    shots.set(key, null);
    act("media_get", { id: m.id }).then((d) => {
      if (!d.ok) { shots.delete(key); return; }
      const raw = atob(d.data), hh = Math.round(d.h / (d.frames || 1)), c = h("canvas", { width: d.w, height: hh }), g = c.getContext("2d"), px = g.createImageData(d.w, hh);
      for (let i = 0; i < d.w * hh; i++) { px.data[i * 4] = raw.charCodeAt(i * 3); px.data[i * 4 + 1] = raw.charCodeAt(i * 3 + 1); px.data[i * 4 + 2] = raw.charCodeAt(i * 3 + 2); px.data[i * 4 + 3] = 255; }
      g.putImageData(px, 0, 0);
      shots.set(key, c);
      renderPix(true); renderRunning(true);
    });
  }
  const p = players.get(m.id);
  if (m.kind !== "image" && !(p && p.video)) return h("span.fxpic.sign" + (cls && cls.includes("live") ? ".live" : ""), icon(m.kind === "ndi" ? "cable" : "play"));
  return drawnPicture((g, w, hh) => {
    const src = m.kind === "image" ? shots.get(key) : p.video, sw = src && (src.videoWidth || src.width), sh = src && (src.videoHeight || src.height);
    if (!sw || !sh) return;
    const k = Math.min(w / sw, hh / sh);
    g.imageSmoothingEnabled = m.kind !== "image" || k < 1;
    g.drawImage(src, (w - sw * k) / 2, (hh - sh * k) / 2, sw * k, sh * k);
  }, () => !!p, cls);
}

/** A video file straight onto the panels: kept with the show (its file on the
 * desk), played by the desk, and run across the wall the selected panels make
 * (each panel on its own when they aren't side by side), filling it. */
async function videoOntoPanels(file) {
  if (!file) return;
  const ps = selectedPanels();
  if (!ps.length) { toast("Select the LED panels first"); return; }
  const id = await keepVideo(file);
  if (!id) return;
  fits.set(id, "fill");
  const heads = ps.map((x) => x.head_no);
  const w = ps.length > 1 ? await run("wall_size", { heads }, { silentError: true, quiet: true }) : null;
  const wall = !!(w && w.ok && w.wall && !w.gaps);
  await run("run_media", { id, view: wall ? "wall" : "panel", fit: "fill", heads }, { toast: true });
  if (ps.length > 1 && !wall) toast("The panels aren't side by side, so the video plays on each one: Make a wall… lines them up", "", 6000);
}

export function renderPix(force = false) {
  const box = $("#pix-pane");
  if (!box) return;
  const videoIn = h("input", { type: "file", accept: "video/*", hidden: true,
    onchange: (e) => { videoOntoPanels(e.target.files[0]); e.target.value = ""; } });
  // the desk plays a video itself when it can: this window stands back; when
  // it can't, a running effect's video plays here from the desk's copy (so a
  // reopened show moves again with no file to pick)
  for (const m of media()) {
    if (m.kind !== "video") continue;
    const p = players.get(m.id);
    if (m.desk && p) stopVideo(m.id);
    else if (!m.desk && !p && m.in_use && m.clip && !/missing/.test(m.desk_why || "")) startVideo(m.id, clipUrl(m.clip));
  }
  // only what suits the lights in hand (and whatever plays here already, to stop it)
  const fit = suits(), ps = selectedPanels(), bars = ps.every((p) => p.rows < 2);
  const has = (v) => fit.only.has(v) || !!runningFx(`paint:${v}`);
  const k = JSON.stringify([media(), [...players.keys()], panelKey(), fit.lights, fit.media, fit.kept, ["gradient", ...PATTERNS.map(([v]) => v)].filter(has)]);
  if (!force && k === key) return;
  key = k;
  const file = h("input", { type: "file", accept: "image/*,video/*", hidden: true,
    onchange: (e) => { addFile(e.target.files[0]); e.target.value = ""; } });
  const row = (name, note, tiles, cls = "") => h("div.fx-fam", h("span.k", name, note ? h("small", note) : null), h("div.fx-cards" + cls, ...tiles.filter(Boolean)));
  const paint = (key, label, pic, title = "") => fxTile(key, label, { pic, title, on: () => !!runningFx(key), tap: () => openFx(key) });
  const make = (label, title, onclick, sign = "+") => h("button.fx-card.fx-new", { type: "button", title, onclick }, h("span", sign), h("b", label));
  box.replaceChildren(...[
    ![...PATTERNS, ["gradient"]].some(([v]) => has(v)) ? null : row("Paint the rig", "", [has("gradient") && paint("paint:gradient", "Gradient", gradientPicture, "Two or more colours across the room"),
      ...PATTERNS.filter(([v]) => has(v)).map(([v, l]) => paint(`paint:${v}`, l, (on) => patternPicture(v, on)))]),
    !fit.media && !(fit.kept && media().length) && !media().some((m) => runningFx(`media:${m.id}`)) ? null : row("Pictures and video", "", [...media().map((m) => paint(`media:${m.id}`, m.name, () => mediaPicture(m))),
      fit.media && make("Picture or video…", "A picture or a video over the lights, kept with the show (the desk plays a video by itself)", () => file.click()),
      fit.media && hasExtra("video") && make("NDI source…", ndiHere ? "Live video from the network: OBS, Resolume, vMix, a camera..." : "NDI works in the Haze desktop app", addNdi)], ".wide"),
    !ps.length ? null : row("Panels", panelNote(), [
      !bars && make("Draw on the panels…", "Draw a picture (or a few frames) on the LED panels, pixel by pixel", () => openDraw(), "✎"),
      !bars && make("PNG onto the panels…", "A PNG (or any picture) on the selected panels, shrunk cleanly to their pixels, to touch up and play", () => openDraw(null, { pickPicture: true })),
      make("Video onto the panels…", "Play a video file across the wall the selected panels make (or on each panel), filling it", () => videoIn.click(), icon("play")),
      ps.length > 1 && make("Make a wall…", "Hang the selected panels side by side as one screen: a picture or pattern then runs across them all", makeWall, icon("all")),
      make("Panel layout…", "How the selected panel's pixels are wired: across × down, row by row or snaking", openLayout, icon("cable"))], ".wide"),
    file, videoIn].filter(Boolean));
  renderRunning();
}

fxSettings("paint", paintBlock, (key) => [panelKey(), suits().lights, key]);
fxSettings("media", mediaBlock, () => [media(), [...players.keys()], panelKey()]);
