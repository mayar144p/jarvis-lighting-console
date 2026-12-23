// FX tab -> Paint the rig: a gradient of colours across the room, and a
// picture or a video laid over the lights.  Pixel bars and panels count
// cell by cell.  A picture is shrunk here (at most 64 pixels each way) and
// kept with the show.  A video's file is sent to the desk once and kept
// there with the show: the desk plays it by itself (with FFmpeg), so no
// window needs to stay open; without FFmpeg this browser plays it from the
// desk and sends its frames.  An NDI source (live video from the network,
// the desktop app) is kept by name and sent the same way while this screen
// uses it.
import { post, token } from "./api.js";
import { hasExtra } from "./extras.js";
import { run } from "./actions.js";
import { state } from "./store.js";
import { $, h, toast, confirmBox, promptBox } from "./ui.js";
import { ndiFeed, ndiHere } from "/js/ndi.js";
import { pickNdiSource, NDI_HOWTO } from "./ndipick.js";
import { matrixBlock, openDraw, editDrawing, openLayout, selectedPanels, readPictureFile, pictureToPixels, shrinkTo } from "./pixdraw.js";

const MAX_ANIM_PIXELS = 64 * 64 * 64;   // the desk keeps an animation up to this many pixels, all frames together

const SPACES = [["left-right", "Left → right"], ["right-left", "Right → left"], ["stage-out", "Stage → out"],
  ["back-in", "Out → stage"], ["up", "Bottom → top"], ["down", "Top → bottom"], ["centre-out", "Centre → out"],
  ["outside-in", "Outside → in"], ["around", "Round the room"]];
const SCROLL = [["0", "Still"], ["0.1", "Slow"], ["0.3", "Medium"], ["1", "Fast"], ["beat", "On the beat (a bar)"]];
const MAX_SIDE = 64;

const grad = { colours: ["#ff0040", "#2050ff"], space: "left-right", scroll: "0" };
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

function gradientBlock() {
  const swatches = grad.colours.map((c, i) => h("input.pix-col", { type: "color", value: c, title: `Colour ${i + 1}`,
    oninput: (e) => { grad.colours[i] = e.target.value; } }));
  const more = grad.colours.length < 6 ? h("button.chip", { title: "Another colour", onclick: () => { grad.colours.push("#ffffff"); renderPix(true); } }, "+") : null;
  const less = grad.colours.length > 2 ? h("button.chip", { title: "One colour fewer", onclick: () => { grad.colours.pop(); renderPix(true); } }, "−") : null;
  const space = h("select.select", { onchange: (e) => { grad.space = e.target.value; } }, ...SPACES.map(([v, l]) => h("option", { value: v }, l)));
  space.value = grad.space;
  const scroll = h("select.select", { onchange: (e) => { grad.scroll = e.target.value; } }, ...SCROLL.map(([v, l]) => h("option", { value: v }, l)));
  scroll.value = grad.scroll;
  const go = h("button.btn.small.primary", {
    title: "Paint the selected lights (pixel bars cell by cell) with these colours across the room",
    onclick: () => run("run_gradient", { colours: grad.colours, space: grad.space,
      ...(grad.scroll === "beat" ? { speed: 1, beats: 4 } : { speed: +grad.scroll }) }, { toast: true }),
  }, "Run gradient");
  return h("div.pix-row", h("span.k", "Gradient"), ...swatches, more, less, space, scroll, go);
}

/** Panels side by side, one screen: how many across, then the desk lines them up. */
async function makeWall() {
  const ps = selectedPanels().sort((a, b) => a.head_no - b.head_no);
  if (ps.length < 2) { toast("Select two or more LED panels"); return; }
  const guess = Math.max(1, Math.round(Math.sqrt(ps.length)));
  const across = await promptBox("Make a wall",
    `${ps.length} panels, by number: ${ps[0].name} stays where it is, top left, and the rest fill each row from there. How many across?`,
    String(guess), { ok: "Line them up" });
  if (across == null || across === "") return;
  run("panel_wall", { heads: ps.map((p) => p.head_no), across: +across }, { toast: true });
}

function panelKey() { return selectedPanels().map((p) => `${p.head_no}:${p.cols}x${p.rows}`).join(","); }
function panelNote() {
  const ps = selectedPanels();
  const sizes = [...new Set(ps.map((p) => `${p.cols} × ${p.rows}`))];
  return `${ps.length} with pixels: ${sizes.join(", ")}`;
}

// how each picture / video fills a panel or a wall of another shape (kept while the page is open)
const fits = new Map();
const fitOf = (m) => fits.get(m.id) || (m.kind === "image" ? "fit" : "fill");
const FIT_OPTS = [["fill", "Fill (crop the edges)"], ["fit", "Whole picture"], ["stretch", "Stretch"]];

function mediaRow(m) {
  const p = players.get(m.id);
  const runBtn = (view, label) => h("button.btn.small", {
    title: view === "front" ? "Lay it over the rig as seen from the front" : view === "top" ? "Lay it over the rig as seen from above"
      : view === "wall" ? "One picture across the selected panels, as they hang side by side (Make a wall… lines them up)"
      : "Every selected panel shows the whole picture",
    onclick: () => run("run_media", { id: m.id, view, ...(view === "wall" || view === "panel" ? { fit: fitOf(m) } : {}) }, { toast: true }) }, label);
  const fitIn = h("select.select", { title: "On the panels or the wall, when its shape is another: fill it (the edges cropped), show the whole picture (black bars) or stretch it",
    onchange: (e) => fits.set(m.id, e.target.value) }, ...FIT_OPTS.map(([v, l]) => h("option", { value: v }, l)));
  fitIn.value = fitOf(m);
  let play = null;
  if (m.kind === "ndi") {
    play = p ? h("button.btn.small", { onclick: () => stopVideo(m.id) }, "■ Stop here")
      : h("button.btn.small", { title: ndiHere ? `Take ${m.source} from the network here; the lights follow it` : NDI_HOWTO,
        disabled: !ndiHere, onclick: () => startNdi(m.id, m.source) }, "▶ Use here");
  } else if (m.kind === "video") {
    if (m.desk) play = null;                               // (the desk plays it: nothing to do here)
    else if (p) play = h("button.btn.small", { onclick: () => stopVideo(m.id) }, "■ Stop here");
    else if (m.clip && !/missing/.test(m.desk_why || "")) {
      play = h("button.btn.small", { title: "Play the desk's copy in this browser; the lights follow it while this window is open",
        onclick: () => startVideo(m.id, clipUrl(m.clip)) }, "▶ Play here");
    } else {
      const pick = h("input", { type: "file", accept: "video/*", hidden: true,
        onchange: (e) => e.target.files[0] && keepVideo(e.target.files[0], m.id) });
      play = h("span", pick, h("button.btn.small", { title: "Pick the video file once: the desk keeps it with the show", onclick: () => pick.click() }, "Pick the file…"));
    }
  }
  const vidNote = m.kind !== "video" ? ""
    : m.desk ? (m.in_use ? "video · the desk plays it" : "video · the desk plays it when an effect runs it")
    : p ? "video · playing in this window" : (m.playing ? "video · playing in a window" : "video · not playing");
  return h("div.fx-run",
    h("b", m.name), h("small", { title: m.desk_why || "" }, m.kind === "ndi" ? `NDI · ${m.playing ? "live" : "not coming in"}`
      : m.kind === "video" ? vidNote + (m.desk_why ? ` · ${m.desk_why}` : "")
      : m.frames ? `moving · ${m.w}×${m.h} · ${m.frames} frames` : `picture · ${m.w}×${m.h}`),
    play, fitIn, runBtn("wall", "Across the wall"), runBtn("panel", "On each panel"), runBtn("front", "Front"), runBtn("top", "From above"),
    m.kind === "image" && m.w <= 96 && m.h <= 96 ? h("button.btn.small", { title: "Draw on it again", onclick: () => editDrawing(m) }, "Draw") : null,
    h("button.btn.small.ghost", { title: "Delete", onclick: async () => {
      if (await confirmBox("Delete", `Delete “${m.name}”?`, { ok: "Delete", danger: true })) { stopVideo(m.id); run("media_delete", { id: m.id }, { toast: true }); }
    } }, "×"));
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
  const k = JSON.stringify([media(), [...players.keys()], grad.colours.length, panelKey()]);
  if (!force && k === key) return;
  key = k;
  const file = h("input", { type: "file", accept: "image/*,video/*", hidden: true,
    onchange: (e) => { addFile(e.target.files[0]); e.target.value = ""; } });
  box.replaceChildren(...[
    gradientBlock(),
    matrixBlock(() => renderPix(true)),
    !selectedPanels().length ? null : h("div.pix-row", h("span.k", "Panels"),
      h("button.btn.small", { title: "Draw a picture (or a few frames) on the LED panels, pixel by pixel", onclick: () => openDraw() }, "✎ Draw on the panels…"),
      h("button.btn.small", { title: "A PNG (or any picture) on the selected panels, shrunk cleanly to their pixels, to touch up and play",
        onclick: () => openDraw(null, { pickPicture: true }) }, "PNG onto the panels…"),
      videoIn, h("button.btn.small", { title: "Play a video file across the wall the selected panels make (or on each panel), filling it",
        onclick: () => videoIn.click() }, "Video onto the panels…"),
      h("button.btn.small", { title: "Hang the selected panels side by side as one screen: a picture or pattern then runs across them all",
        onclick: makeWall }, "Make a wall…"),
      h("button.btn.small", { title: "How the selected panel's pixels are wired: across × down, row by row or snaking", onclick: openLayout }, "Panel layout…"),
      h("span.muted.small", panelNote())),
    h("div.pix-media", ...media().map(mediaRow)),
    h("div.row-btns", file, h("button.btn.small", { onclick: () => file.click(),
      title: "A picture or a video, kept with the show (the desk plays a video by itself)" }, "+ Picture or video…"),
      hasExtra("video") && h("button.btn.small", { onclick: addNdi, title: ndiHere ? "Live video from the network: OBS, Resolume, vMix, a camera..."
        : "NDI works in the Haze desktop app" }, "+ NDI source…")),
    h("p.muted.small", (selectedPanels().length ? "Pixel bars and panels count cell by cell. " : "") + "Bring the lights up first: this paints colour, not brightness.")].filter(Boolean));
}

