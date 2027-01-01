// Effects tab -> Paint the rig: pixel patterns (stripes, plasma, scrolling
// text... like QLC+'s RGB matrices) and drawing on LED panels.
// A drawing is a small picture, one square per pixel of the panel, kept with
// the show like any picture and played on every selected panel ("each panel
// the whole picture").  A drawing with frames plays them one after another.
import { wirePic } from "../core/winparts.js";
import { run } from "../core/actions.js";
import { state } from "../core/store.js";
import { h, modal, toast, confirmBox, promptBox } from "../core/ui.js";
import { beamsPicture, drawnPicture } from "./fxpicture.js";
import { speedRow } from "./fxrows.js";
import { isGif, readGif, thinFrames } from "./gif.js";

export const PATTERNS = [["stripes", "Stripes"], ["wipe", "Wipe"], ["plasma", "Plasma"], ["waves", "Waves"],
  ["sparkle", "Sparkle"], ["balls", "Bouncing balls"], ["circles", "Rings"], ["checker", "Checkerboard"],
  ["chase", "Pixel by pixel"], ["text", "Scrolling text"]];
const DIRS = [["right", "→", "To the right"], ["left", "←", "To the left"], ["up", "↑", "Up"], ["down", "↓", "Down"]];
const SIZES = [["0.15", "Fine"], ["0.3", "Medium"], ["0.6", "Big"]], MANY = [["0.15", "Few"], ["0.3", "Some"], ["0.6", "Many"]];
// (what each pattern takes notice of: the rest isn't asked, app/effects/pixels.py matrix_frame)
const GOES = new Set(["stripes", "wipe", "waves"]), SIZED = new Set(["stripes", "plasma", "waves", "circles", "checker"]), COUNTED = new Set(["sparkle", "balls"]);

// how the patterns are set, all of them the same way (kept while the page is open)
const mx = { colours: ["#ff0040", "#000000"], direction: "right", size: "0.3", speed: 0.5, beats: 0, text: "HELLO", each: false };

/** The selected lights' panels, in the order they were selected (every
 * panel in the rig when nothing is selected): [{head_no, name, cols, rows}]. */
function picked() {
  const patch = (state.snap && state.snap.patch) || [];
  const sel = (state.snap && state.snap.selected) || [];
  const byNo = new Map(patch.map((p) => [p.head_no, p]));
  return sel.length ? sel.map((n) => byNo.get(n)).filter(Boolean) : patch;
}
// a light with a few cells or heads (a Wave 360, a blinder) is a light, not a panel
const isPixels = (p) => p.pixgrid && p.pixgrid.cols * p.pixgrid.rows >= 6;
/** What painting makes sense on the selected lights (all of them when none is):
 *  one light has nothing to paint across; a row of lights shows colours that
 *  run along it, not rings or letters; those need a panel (or bars, or very
 *  many lights, that make one).  {only: the patterns, media, lights: normal ones} */
export function suits() {
  const all = picked().filter((p) => (p.map || []).some((r) => /^(red|green|blue|cyan|magenta|hue)$/.test(r)) || isPixels(p));
  const px = all.filter(isPixels), lights = all.length - px.length;
  const tall = px.reduce((n, p) => n + p.pixgrid.rows, 0), grid = tall >= 4 || all.length >= 16;
  const only = new Set(!px.length && all.length < 3 ? [] : ["gradient", "stripes", "wipe", "plasma", "waves", "sparkle",
    ...(px.length ? ["chase"] : []), ...(grid ? ["balls", "circles", "checker"] : []), ...(tall >= 5 ? ["text"] : [])]);
  return { only, media: px.length > 0 || lights >= 8, kept: px.length > 0 || lights >= 3, lights: !px.length };
}
export function selectedPanels() {
  return picked().filter(isPixels)
    .map((p) => ({ head_no: p.head_no, name: p.name || `Light ${p.head_no}`, ...p.pixgrid }));
}

/** Colours in a row: tap one to change it, + and − for more or fewer. */
export function colourRow(cols, { min, max, add, note = "", changed, redraw }) {
  return h("div.fxr", h("div.fxr-h", h("span.k", "Colours"), h("span.muted.small", note)), h("div.fx-cols-row",
    ...cols.map((c, i) => { const el = h("label.fx-col.on.tap", { style: `--c:${c}`, title: `Colour ${i + 1}: tap to change it` },
      h("input", { type: "color", value: c, "aria-label": `Colour ${i + 1}`, oninput: (e) => { cols[i] = e.target.value; el.style.setProperty("--c", cols[i]); changed(); } })); return el; }),
    cols.length < max ? h("button.fx-col.fx-col-any", { type: "button", title: "Another colour", "aria-label": "Another colour", onclick: () => { cols.push(add); changed(); redraw(); } }, "+") : null,
    cols.length > min ? h("button.fx-col.fx-col-any", { type: "button", title: "One colour fewer", "aria-label": "One colour fewer", onclick: () => { cols.pop(); changed(); redraw(); } }, "−") : null));
}
/** One of a few: keys side by side. */
export const segRow = (label, opts, value, onSet, title = "") => h("div.fxr", h("div.fxr-h", h("span.k", { title }, label)),
  h("div.seg.wide", { role: "group", "aria-label": label }, ...opts.map(([v, l, tip]) => h("button", { type: "button", title: tip || "", "aria-pressed": String(v === value), onclick: () => onSet(v) }, l))));

const mix = (a, b, f) => a.map((v, k) => v + (b[k] - v) * f);
const hash = (...xs) => { const s = Math.sin(xs.reduce((n, x, i) => n + x * [12.9898, 78.233, 37.719][i], 0)) * 43758.5453; return s - Math.floor(s); };
/** The colour through the stops, 0..1. */
export function through(cols, f) {
  const at = Math.max(0, Math.min(1, f)) * (cols.length - 1), i = Math.min(Math.floor(at), Math.max(0, cols.length - 2));
  return cols.length < 2 ? rgb(cols[0]) : mix(rgb(cols[i]), rgb(cols[i + 1]), at - i);
}
/** Lights in rows, each the colour `at(u, v, i)` gives it: a tile's picture. */
export function cellsPicture(at, on, cls) {
  if (suits().lights) return beamsPicture((t, n) => { const f = at(t, n, 1); return (i) => f((i + 0.5) / n, 0.5, i, i, 0); }, on, cls);
  return drawnPicture((g, w, hh, t) => {
    const s = hh / Math.round(hh / 9), nx = Math.floor(w / s), ny = Math.round(hh / s), x0 = (w - nx * s) / 2;
    const f = at(t, nx, ny);
    for (let j = 0, i = 0; j < ny; j++) for (let x = 0; x < nx; x++, i++) {
      const c = f((x + 0.5) / nx, (j + 0.5) / ny, i, x, j);
      g.fillStyle = `rgb(${c.map(Math.round).join(" ")})`;
      g.beginPath(); g.arc(x0 + (x + 0.5) * s, (j + 0.5) * s, s * 0.4, 0, 7); g.fill();
    }
  }, on, cls);
}
// a pattern as the desk plays it (app/effects/pixels.py matrix_frame), in its colours
export function patternPicture(effect, on, cls, look = mx) {
  if (effect === "text") {
    return drawnPicture((g, w, hh, t) => {
      g.fillStyle = look.colours[1] || "black"; g.fillRect(0, 0, w, hh);
      g.fillStyle = look.colours[0]; g.font = `700 ${Math.round(hh * 0.62)}px ${getComputedStyle(document.body).fontFamily}`; g.textBaseline = "middle";
      const say = look.text || " ", wide = g.measureText(say).width + w;
      g.fillText(say, w - ((t * 40 * (look.speed / 0.5) + w * 0.9) % wide), hh / 2 + 1);
    }, on, cls);
  }
  return cellsPicture((secs, nx, ny) => {
    const t = secs * look.speed, cols = look.colours.map(rgb), a = cols[0], bg = cols[1] || [0, 0, 0], sz = +look.size, d = look.direction;
    const dir = (u, v) => ({ right: u, left: 1 - u, down: v, up: 1 - v })[d];
    const balls = Array.from({ length: Math.max(1, Math.floor(1 + sz * 5)) }, (_, b) => [0.37 + 0.23 * b, 0.29 + 0.17 * b].map((k, q) => Math.abs(((t * k + hash(b, q + 1)) % 2) - 1)));
    const step = Math.floor(t * 12), cur = Math.floor(t * nx * 2) % (nx * ny), many = Math.max(nx, ny);
    return { stripes: (u, v) => { const n = Math.max(2, cols.length), k = ((Math.floor((dir(u, v) - t) / sz) % n) + n) % n; return cols[k] || bg; },
      wipe: (u, v) => { const ph = t % 2, x = dir(u, v); return (ph <= 1 ? x <= ph : x > ph - 1) ? a : bg; },
      plasma: (u, v) => { const k = 2 + 6 * (1 - sz); return through(look.colours.length > 1 ? look.colours : [look.colours[0], "#000000"],
        (Math.sin(u * k + t * 6.283) + Math.sin(v * k * 0.8 - t * 3.1) + Math.sin((u + v) * k * 0.6 + t * 4.3) + Math.sin(Math.hypot(u - 0.5, v - 0.5) * k * 1.4 - t * 5)) / 8 + 0.5); },
      waves: (u, v) => mix(bg, a, 0.5 + 0.5 * Math.sin((dir(u, v) / sz - t) * 6.283)),
      sparkle: (u, v, i) => { const own = [a, ...cols.slice(2)]; return hash(i, step) < sz * 0.5 ? own[Math.floor(hash(i, step, 7) * own.length)] : bg; },
      balls: (u, v) => { const r = 0.5 / many + 0.12, best = Math.min(...balls.map(([x, y]) => Math.hypot(((u - x) * nx) / many, ((v - y) * ny) / many))); return best < r ? mix(bg, a, 1 - best / r) : bg; },
      circles: (u, v) => (Math.abs(Math.trunc((Math.hypot((u - 0.5), (v - 0.5) * (ny / nx)) * 1.4) / sz - t * 2)) % 2 === 0 ? a : bg),
      checker: (u, v, i, x, j) => { const side = Math.max(1, Math.round(sz * 7)); return (Math.floor(x / side) + Math.floor(j / side) + Math.floor(t * 2)) % 2 === 0 ? a : bg; },
      chase: (u, v, i) => (i === cur ? a : bg) }[effect] || (() => a);
  }, on, cls);
}

/** A pattern's settings, beside its tile; they change it while it plays. */
export function matrixBlock(effect, playing, redraw) {
  if (playing && playing.id !== mx.from) {                // (what plays, wherever it was set)
    const p = playing.params || {};
    Object.assign(mx, { from: playing.id, colours: [...(p.colours || mx.colours)], direction: p.direction || mx.direction, speed: p.speed || mx.speed, beats: p.beats || 0, text: p.text || mx.text, each: !!p.each,
      size: SIZES.reduce((a, [v]) => (Math.abs(v - (p.size ?? mx.size)) < Math.abs(a - (p.size ?? mx.size)) ? v : a), "0.3") });
  }
  const start = async () => {
    const r = await run("run_matrix", { effect, colours: mx.colours, direction: mx.direction, size: +mx.size, text: mx.text, each: mx.each,
      ...(mx.beats ? { speed: 1, beats: mx.beats } : { speed: mx.speed }) }, { toast: true });
    if (r.ok) mx.from = r.fx;
  };
  let t = 0;
  const changed = () => { clearTimeout(t); if (playing) t = setTimeout(start, 250); };
  const set = (key) => (v) => { mx[key] = v; changed(); redraw(); };
  return { start, pic: patternPicture(effect, () => true, "fxpic live"), body: [
    effect === "text" ? h("label.fxr", h("div.fxr-h", h("span.k", "What it says")), h("input.input", { type: "text", value: mx.text, maxlength: 60, oninput: (e) => { mx.text = e.target.value; if (mx.text.trim()) changed(); } })) : null,
    colourRow(mx.colours, { min: 1, max: 4, add: "#2050ff", note: mx.colours.length > 1 ? (effect === "plasma" ? "it blends from one to the next" : "the second is the background") : "on black", changed, redraw }),
    speedRow({ value: mx.speed, unit: "a second", beats: mx.beats, onSpeed: (v) => { mx.speed = v; if (playing) run("fx_tweak", { id: playing.id, params: { speed: v } }, { silentError: true }); },
      onBeats: (b) => { mx.beats = b; if (playing) run("fx_beats", { id: playing.id, beats: b }); redraw(); } }),
    GOES.has(effect) ? segRow("Which way", DIRS, mx.direction, set("direction")) : null,
    SIZED.has(effect) ? segRow("How big", SIZES, mx.size, set("size")) : COUNTED.has(effect) ? segRow("How many", MANY, mx.size, set("size")) : null,
    selectedPanels().length > 1 ? segRow("On the panels", [[false, "Across them all"], [true, "Each on its own", "Every panel shows the whole pattern"]], mx.each, set("each")) : null].filter(Boolean) };
}

// --- Draw on panels -----------------------------------------------------------
const PALETTE = ["#ff0000", "#ff8000", "#ffff00", "#00ff00", "#00ffff", "#0040ff", "#8000ff", "#ff00ff", "#ffffff", "#000000"];
export const MAX_FRAMES = 64;      // the desk keeps at most this many (a longer GIF is thinned)
const MAX_PIXELS = 64 * 64 * 64;   // ... and this many pixels, all frames together
const MAX_SIDE_DRAW = 96;          // a drawing (a wall of panels) up to 96 pixels each way
/** How many frames a drawing this size can have. */
export const frameCap = (cols, rows) => Math.max(1, Math.min(MAX_FRAMES, Math.floor(MAX_PIXELS / (cols * rows))));

const hex = (r, g, b) => "#" + [r, g, b].map((v) => v.toString(16).padStart(2, "0")).join("");
const rgb = (c) => [1, 3, 5].map((i) => parseInt(c.slice(i, i + 2), 16));

const FITS = [["fit", "Whole picture"], ["fill", "Fill the panel (crop the edges)"], ["stretch", "Stretch to the panel"]];

/** A picture (a PNG, JPG...) as cols x rows pixels, "#rrggbb" each.  Shrunk
 * in halves so every pixel is the average of what it covers (a logo stays a
 * logo on a 5 x 5 panel); see-through parts are off (black). */
export function pictureToPixels(img, cols, rows, fit = "fit") {
  const d = shrinkTo(img, cols, rows, fit);
  const px = [];
  for (let i = 0; i < cols * rows; i++) px.push(hex(d[i * 4], d[i * 4 + 1], d[i * 4 + 2]));
  return px;
}

/** The same, as RGBA bytes (a video's frames, 25 a second: no strings). */
export function shrinkTo(img, cols, rows, fit = "fit") {
  const iw = img.videoWidth || img.naturalWidth || img.width, ih = img.videoHeight || img.naturalHeight || img.height;
  if (!iw || !ih) throw new Error("not a picture this browser can read");
  // where the picture goes on the panel (fit: all of it, black round it; fill: crop)
  let sx = 0, sy = 0, sw = iw, sh = ih, dx = 0, dy = 0, dw = cols, dh = rows;
  if (fit === "fit") {
    const k = Math.min(cols / iw, rows / ih);
    dw = iw * k; dh = ih * k; dx = (cols - dw) / 2; dy = (rows - dh) / 2;
  } else if (fit === "fill") {
    const k = Math.max(cols / iw, rows / ih);
    sw = cols / k; sh = rows / k; sx = (iw - sw) / 2; sy = (ih - sh) / 2;
  }
  // halve the cut-out until it is near the panel's size, then the last step
  let src = document.createElement("canvas");
  src.width = Math.max(1, Math.round(sw)); src.height = Math.max(1, Math.round(sh));
  let cx = src.getContext("2d");
  cx.drawImage(img, sx, sy, sw, sh, 0, 0, src.width, src.height);
  while (src.width / 2 >= Math.max(1, dw) && src.height / 2 >= Math.max(1, dh)) {
    const half = document.createElement("canvas");
    half.width = Math.max(1, Math.floor(src.width / 2)); half.height = Math.max(1, Math.floor(src.height / 2));
    const hc = half.getContext("2d");
    hc.imageSmoothingQuality = "high";
    hc.drawImage(src, 0, 0, half.width, half.height);
    src = half;
  }
  const out = document.createElement("canvas");
  out.width = cols; out.height = rows;
  const oc = out.getContext("2d");
  oc.fillStyle = "#000";
  oc.fillRect(0, 0, cols, rows);
  oc.imageSmoothingQuality = "high";
  oc.drawImage(src, dx, dy, dw, dh);
  return oc.getImageData(0, 0, cols, rows).data;
}

/** One decoded GIF frame as a canvas (something pictureToPixels can shrink). */
export function gifFrameCanvas(gif, frame) {
  const c = document.createElement("canvas");
  c.width = gif.width; c.height = gif.height;
  c.getContext("2d").putImageData(new ImageData(frame.rgba, gif.width, gif.height), 0, 0);
  return c;
}

/** A picture file: {still} (an image) or {frames, delays} (an animated GIF,
 * at most MAX_FRAMES frames as canvases, each with its time in seconds). */
export async function readPictureFile(file) {
  const bytes = new Uint8Array(await file.arrayBuffer());
  if (isGif(bytes)) {
    const gif = readGif(bytes);
    if (gif.frames.length > 1) {
      const kept = thinFrames(gif.frames, MAX_FRAMES);
      return { frames: kept.map((f) => gifFrameCanvas(gif, f)), delays: kept.map((f) => f.delay),
        thinned: gif.frames.length > kept.length ? gif.frames.length : 0 };
    }
    return { still: gifFrameCanvas(gif, gif.frames[0]) };
  }
  return { still: await readPicture(file) };
}

async function readPicture(file) {
  const url = URL.createObjectURL(file);
  try {
    const img = new Image();
    await new Promise((ok, bad) => { img.onload = ok; img.onerror = () => bad(new Error("not a picture this browser can read")); img.src = url; });
    return img;
  } finally {
    URL.revokeObjectURL(url);
  }
}

/** Open the drawing editor: a grid the size of the selected panels.
 * { pickPicture: true } opens the file picker straight away (a PNG onto the panels). */
export async function openDraw(existing = null, { pickPicture = false } = {}) {
  const panels = selectedPanels();
  let cols = existing ? existing.cols : (panels[0] ? panels[0].cols : 8);
  let rows = existing ? existing.rows : (panels[0] ? panels[0].rows : 8);
  let frames = existing ? existing.frames : [new Array(cols * rows).fill("#000000")];
  let at = 0;
  let brush = "#ff0000";
  let fps = existing ? existing.fps : 4;
  let delays = existing && existing.delays ? [...existing.delays] : null;   // each frame's own time (a GIF's)
  let painting = false;
  let picture = null, gifFrames = null, gifDelays = null, pictureName = "", fit = "fit";
  // each panel the same, or one picture across the wall they make (Make a wall…)
  let target = "panel", wallInfo = null;
  // the picture again (after a new size or fit): a GIF fills every frame, a still one the frame you see
  const applyPicture = () => {
    if (gifFrames) {
      // a big wall holds fewer frames: thinned, same speed
      const kept = thinFrames(gifFrames.map((c, i) => ({ c, delay: gifDelays[i] })), frameCap(cols, rows));
      frames = kept.map((k) => pictureToPixels(k.c, cols, rows, fit));
      delays = kept.map((k) => k.delay);
      at = Math.min(at, frames.length - 1);
      renderFps();
    } else if (picture) frames[at] = pictureToPixels(picture, cols, rows, fit);
  };

  const board = h("div.pd-board");
  const strip = h("ol.pd-frames"), film = h("canvas.pd-play", { title: "How it plays" });
  // a frame small, for the strip and for the picture that plays
  const small = (cv, f) => { cv.width = cols; cv.height = rows; const x = cv.getContext("2d"); f.forEach((c, i) => { x.fillStyle = c; x.fillRect(i % cols, Math.floor(i / cols), 1, 1); }); return cv; };
  const redo = () => { const cv = strip.children[at] && strip.children[at].querySelector("canvas"); if (cv) small(cv, frames[at]); };
  let shown = 0, timer = 0;
  const play = () => { shown = (shown + 1) % frames.length; small(film, frames[shown]); timer = setTimeout(play, delays ? Math.max(30, delays[shown] || 100) : 1000 / fps); };
  const colourIn = h("input.pix-col", { type: "color", value: brush, title: "Any colour", oninput: (e) => setBrush(e.target.value) });
  const swatchRow = h("div.pd-palette");
  const setBrush = (c) => { brush = c; colourIn.value = c; paintPalette(); };
  const paintPalette = () => swatchRow.replaceChildren(...PALETTE.map((c) => h("button.pd-sw" + (c === brush ? ".on" : ""),
    { type: "button", style: `background:${c}`, title: c === "#000000" ? "Black: off" : c, "aria-label": c === "#000000" ? "Black: off" : c, onclick: () => setBrush(c) })), colourIn);

  const paintCell = (i) => { frames[at][i] = brush; board.children[i].style.background = brush; };
  const drawBoard = () => {
    board.style.gridTemplateColumns = `repeat(${cols}, 1fr)`;
    board.style.gridTemplateRows = `repeat(${rows}, 1fr)`;
    board.style.aspectRatio = `${cols} / ${rows}`;
    board.replaceChildren(...frames[at].map((c, i) => h("div.pd-cell", { style: `background:${c}`,
      onpointerdown: (e) => { painting = true; e.preventDefault(); if (e.target.releasePointerCapture) e.target.releasePointerCapture(e.pointerId); paintCell(i); },
      onpointerenter: () => painting && paintCell(i) })));
    const more = frames.length < frameCap(cols, rows);
    const noGif = () => { if (gifFrames) { gifFrames = null; fitIn.disabled = true; } };
    strip.replaceChildren(...frames.map((f, k) => h("li" + (k === at ? ".on" : ""),
      h("button", { type: "button", title: `Frame ${k + 1}`, onclick: () => { at = k; drawBoard(); } }, small(h("canvas", { style: `aspect-ratio:${cols}/${rows}` }), f), h("small", String(k + 1))),
      frames.length > 1 ? h("button.pd-x", { type: "button", title: "Take this frame out", "aria-label": `Take frame ${k + 1} out`, onclick: () => {
        frames.splice(k, 1); if (delays) delays.splice(k, 1); noGif(); at = Math.max(0, Math.min(at, frames.length - 1)); drawBoard(); } }, "×") : null)),
    more ? h("li.pd-more", h("button", { type: "button", title: "A new frame after this one, a copy of it to change", onclick: () => {
      frames.splice(at + 1, 0, [...frames[at]]); if (delays) delays.splice(at + 1, 0, delays[at]); noGif(); at += 1; drawBoard(); } }, h("b", "+"), h("small", "Frame"))) : null);
    fpsIn.hidden = frames.length < 2;
  };
  const stop = () => { if (painting) redo(); painting = false; };
  window.addEventListener("pointerup", stop);

  const sizeNote = h("p.muted.small");
  const colsIn = h("input.num", { type: "number", min: 1, max: MAX_SIDE_DRAW, value: cols, title: "Pixels across", "aria-label": "Pixels across" });
  const rowsIn = h("input.num", { type: "number", min: 1, max: MAX_SIDE_DRAW, value: rows, title: "Pixels down", "aria-label": "Pixels down" });
  const resize = () => {
    const c = Math.max(1, Math.min(MAX_SIDE_DRAW, +colsIn.value || 1)), r = Math.max(1, Math.min(MAX_SIDE_DRAW, +rowsIn.value || 1));
    if (!gifFrames && frames.length > frameCap(c, r)) {
      toast(`At ${c} × ${r} a drawing keeps ${frameCap(c, r)} frames: the last ones go`);
      frames = frames.slice(0, frameCap(c, r));
      if (delays) delays = delays.slice(0, frames.length);
      at = Math.min(at, frames.length - 1);
    }
    frames = frames.map((f) => { const out = []; for (let y = 0; y < r; y++) for (let x = 0; x < c; x++)
      out.push(x < cols && y < rows ? f[y * cols + x] : "#000000"); return out; });
    cols = c; rows = r;
    applyPicture();
    drawBoard(); note();
  };
  colsIn.addEventListener("change", resize);
  rowsIn.addEventListener("change", resize);
  const note = () => {
    if (target === "wall" && wallInfo) {
      sizeNote.textContent = cols === wallInfo.cols && rows === wallInfo.rows
        ? `The whole wall: ${panels.length} panels, one picture ${cols} × ${rows} pixels across them.`
        : `The wall is ${wallInfo.cols} × ${wallInfo.rows}: this drawing stretches to fit it.`;
      return;
    }
    const odd = panels.filter((p) => p.cols !== cols || p.rows !== rows);
    sizeNote.textContent = !panels.length ? "Select the panels first to draw their size; this drawing stretches over any panel."
      : odd.length ? `${odd.length} of the selected panels are another size: the drawing stretches to fit them.`
      : `The size of the selected panel${panels.length > 1 ? "s" : ""} (${cols} × ${rows})${panels.length > 1 ? ", the same on each" : ""}.`;
  };
  note();
  const targetIn = h("select.select", { hidden: true, title: "Draw for every panel the same, or one picture across the wall the panels make",
    onchange: (e) => setTarget(e.target.value) },
  h("option", { value: "panel" }, "Each panel"), h("option", { value: "wall" }, "The whole wall"));
  const setTarget = (t) => {
    target = t;
    targetIn.value = t;
    const g = t === "wall" && wallInfo ? wallInfo : (panels[0] || { cols, rows });
    if (g.cols !== cols || g.rows !== rows) { colsIn.value = g.cols; rowsIn.value = g.rows; resize(); }
    note();
  };
  const fpsIn = h("select.select", { title: "How fast the frames play", onchange: (e) => {
    if (e.target.value !== "own") { fps = +e.target.value; delays = null; renderFps(); } } });
  const renderFps = () => {
    fpsIn.replaceChildren(...(delays ? [h("option", { value: "own" }, "Its own timing (the GIF's)")] : []),
      ...[[1, "1 a second"], [2, "2 a second"], [4, "4 a second"], [8, "8 a second"], [15, "15 a second"], [25, "25 a second"]]
        .map(([v, l]) => h("option", { value: v }, l)));
    fpsIn.value = delays ? "own" : String(fps);
  };
  renderFps();

  const picIn = h("input", { type: "file", accept: "image/png,image/gif,image/*", hidden: true, onchange: async (e) => {
    const file = e.target.files[0];
    e.target.value = "";
    if (!file) return;
    try {
      const got = await readPictureFile(file);
      if (got.frames) {
        // an animated GIF: its frames become the drawing's, each with its own time
        const drawn = frames.length > 1 || frames.some((f) => f.some((c) => c !== "#000000"));
        if (drawn && !await confirmBox("Use this moving picture?", `Its ${got.frames.length} frames take the place of what is drawn here.`,
          { ok: "Use it", pic: h("div", h("img.whole", { src: URL.createObjectURL(file), alt: "", onload: (e) => URL.revokeObjectURL(e.target.src) })) })) return;
        gifFrames = got.frames; gifDelays = got.delays; picture = null; at = 0;
        const keep = Math.min(got.frames.length, frameCap(cols, rows));
        if (got.thinned || keep < got.frames.length)
          toast(`The GIF has ${got.thinned || got.frames.length} frames: ${keep} of them kept at this size, same speed`);
      } else {
        picture = got.still; gifFrames = null;
      }
      pictureName = file.name.replace(/\.[^.]+$/, "").slice(0, 40);
      applyPicture();
      fitIn.disabled = false;
      renderFps();
      drawBoard();
    } catch (err) { toast(err.message || String(err), "bad"); }
  } });
  const fitIn = h("select.select", { title: "How the picture goes on the panel", disabled: true,
    onchange: (e) => { fit = e.target.value; applyPicture(); drawBoard(); } },
  ...FITS.map(([v, l]) => h("option", { value: v }, l)));
  const key = (label, title, fn) => h("button.btn", { type: "button", title, onclick: fn }, label);
  const shift = (dx, dy) => () => { const f = frames[at]; frames[at] = f.map((_, i) => f[((Math.floor(i / cols) - dy + rows) % rows) * cols + (((i % cols) - dx + cols) % cols)]); drawBoard(); };
  const tools = h("div.pd-tools",
    key("Fill", "Fill this frame with the colour", () => { frames[at].fill(brush); drawBoard(); }),
    key("Clear", "Clear this frame to black", () => { frames[at].fill("#000000"); drawBoard(); }),
    key("Mirror", "Mirror this frame left to right", () => { const f = frames[at]; frames[at] = f.map((_, i) => f[Math.floor(i / cols) * cols + (cols - 1 - (i % cols))]); drawBoard(); }),
    h("div.pd-shift", { role: "group", "aria-label": "Move everything one pixel, round the edge" }, ...[["←", -1, 0, "left"], ["→", 1, 0, "right"], ["↑", 0, -1, "up"], ["↓", 0, 1, "down"]].map(([l, dx, dy, w]) => key(l, `Move it all one pixel ${w}, round the edge`, shift(dx, dy)))));

  const send = async (play) => {
    const name = existing ? existing.name : await promptBox("Keep the drawing as", "", pictureName || "Drawing", { ok: "Keep", pic: h("div.pd-keep", drawnPicture((g, w, hh) => { const s = Math.min(w / cols, hh / rows); g.fillStyle = "#000"; g.fillRect(0, 0, w, hh); frames[at].forEach((c, i) => { g.fillStyle = c; g.fillRect((w - s * cols) / 2 + (i % cols) * s, (hh - s * rows) / 2 + Math.floor(i / cols) * s, s, s); }); }, () => false)) });
    if (!name) return;
    // the frames side by side, top to bottom: one picture; the desk plays it frame by frame
    const w = cols, hh = rows * frames.length;
    const bytes = new Uint8Array(w * hh * 3);
    frames.forEach((f, k) => f.forEach((c, i) => { const [r, g, b] = rgb(c); const o = (k * cols * rows + i) * 3;
      bytes[o] = r; bytes[o + 1] = g; bytes[o + 2] = b; }));
    let bin = ""; bytes.forEach((b) => { bin += String.fromCharCode(b); });
    const r = await run("media_save", { id: existing ? existing.id : undefined, name, w, h: hh, data: btoa(bin),
      frames: frames.length, fps, ...(delays && delays.length === frames.length && frames.length > 1 ? { delays } : {}) },
    { toast: !play });
    if (!r.ok) return;
    if (play) await run("run_media", { id: r.id, view: target === "wall" ? "wall" : "panel" }, { toast: true });
    close();
  };
  const close = modal({
    title: existing ? `Draw: ${existing.name}` : "Draw on the panels", wide: true,
    body: h("div.pd",
      h("div.pd-main", board, strip),
      h("aside.pd-side", film,
        h("section", h("h3", "Colour"), swatchRow), h("section", h("h3", "This frame"), tools),
        h("section", h("h3", "From a picture"), h("div.row-btns", picIn, h("button.btn", { type: "button", title: "A PNG, JPG or WebP on this frame, or an animated GIF on all of them, shrunk to the panel's pixels",
          onclick: () => picIn.click() }, "Choose a picture…"), fitIn)),
        h("section", h("h3", "Speed"), fpsIn, h("p.muted.small.pd-one", "One frame stands still. Add frames and it moves.")),
        h("section", h("h3", "Size"), h("div.row-btns", targetIn, colsIn, h("span", "×"), rowsIn), sizeNote))),
    foot: [h("span.grow"), h("button.btn", { onclick: () => close() }, "Cancel"),
      h("button.btn", { onclick: () => send(false) }, "Keep"),
      h("button.btn.primary", { onclick: () => send(true) }, "Keep and play on the panels")],
    onClose: () => { clearTimeout(timer); window.removeEventListener("pointerup", stop); },
  });
  paintPalette();
  drawBoard();
  play();
  if (pickPicture) picIn.click();       // first, while the click that opened this still counts
  // panels side by side: offer the whole wall (and start there for a new drawing)
  if (panels.length > 1) {
    const w = await run("wall_size", { heads: panels.map((p) => p.head_no) }, { silentError: true, quiet: true });
    if (w.ok && w.wall && !w.gaps) {
      wallInfo = { cols: w.cols, rows: w.rows };
      targetIn.hidden = false;
      const fits = !existing || (existing.cols === w.cols && existing.rows === w.rows);
      if (fits) setTarget("wall");
    }
  }
}

/** Open a kept drawing again (the desk sends its pixels). */
export async function editDrawing(m) {
  const r = await run("media_get", { id: m.id }, { silentError: true });
  if (!r.ok) { toast("Couldn't open that drawing", "bad"); return; }
  const { w, h: hh, data, frames = 1, fps = 4, delays = null } = r;
  const raw = atob(data);
  const rows = Math.max(1, Math.floor(hh / frames));
  const out = [];
  for (let k = 0; k < frames; k++) {
    const f = [];
    for (let i = 0; i < w * rows; i++) { const o = (k * w * rows + i) * 3;
      f.push(hex(raw.charCodeAt(o), raw.charCodeAt(o + 1), raw.charCodeAt(o + 2))); }
    out.push(f);
  }
  openDraw({ id: m.id, name: m.name, cols: w, rows, frames: out, fps, delays });
}

/** Set how a panel's pixels are wired (which pixel is number 1, row by row or snaking). */
export function openLayout() {
  const panels = selectedPanels();
  if (!panels.length) { toast("Select an LED panel or pixel bar first"); return; }
  const p = panels[0];
  const w = { cols: p.cols, rows: p.rows, order: p.order || "rows", start: p.start || "tl" };
  const pic = h("div.wire-box");
  // (as many as the light has: any other number can't be right)
  const has = p.cols * p.rows, sum = h("p.quiet"), set = h("button.btn.primary", { onclick: async () => {
    const r = await run("set_grid", { heads: panels.map((x) => x.head_no), cols: w.cols, rows: w.rows,
      order: w.order, start: w.start }, { toast: true });
    if (r.ok) close();
  } }, "Set");
  const draw = () => {
    pic.replaceChildren(wirePic(w.cols, w.rows, w.order, w.start));
    const n = w.cols * w.rows;
    sum.textContent = n === has ? `${n} pixels, as many as it has.` : `${n} pixels, but it has ${has}.`;
    sum.classList.toggle("warn", n !== has);
    set.disabled = n !== has;
  };
  const num = (k, label) => h("input", { type: "number", min: 1, max: 64, value: w[k], "aria-label": label, oninput: (e) => { w[k] = Math.max(1, Math.min(64, Math.round(+e.target.value) || 1)); draw(); } });
  const pick = (k, label, list) => {
    const box = h("div.wire-picks", { role: "radiogroup", "aria-label": label });
    const paint = () => { for (const b of box.children) { b.classList.toggle("on", b.dataset.k === w[k]); b.setAttribute("aria-checked", String(b.dataset.k === w[k])); } };
    box.append(...list.map(([v, l]) => h("button", { type: "button", role: "radio", dataset: { k: v }, onclick: () => { w[k] = v; paint(); draw(); } },
      wirePic(4, 3, k === "order" ? v : "rows", k === "start" ? v : "tl"), h("span", l))));
    paint();
    return box;
  };
  draw();
  const test = h("button.btn.small", { title: "A red dot runs across row by row from the top left: if it jumps about, the layout is wrong",
    onclick: () => run("run_matrix", { effect: "chase", colours: ["#ff0000", "#000000"], speed: 0.1, each: true,
      heads: panels.map((x) => x.head_no) }, { toast: true }) }, "Run a dot over it");
  const close = modal({ wide: true,
    title: `Panel layout: ${panels.length > 1 ? `${panels.length} lights` : p.name}`,
    body: h("div.lw.wire-win", h("aside", pic, h("p.quiet", "The line runs from pixel 1 to the last one.")), h("div.lw-main",
      h("section", h("h3", "Pixels"), h("div.wire-size", num("cols", "Pixels across"), h("span", "across"), num("rows", "Pixels down"), h("span", "down")), sum),
      h("section", h("h3", "How it is wired"), pick("order", "How it is wired", [["rows", "Row by row"], ["snake", "Rows, back and forth"], ["cols", "Column by column"], ["snake_cols", "Columns, back and forth"]])),
      h("section", h("h3", "Pixel 1 is at the"), pick("start", "Where pixel 1 is", [["tl", "top left"], ["tr", "top right"], ["bl", "bottom left"], ["br", "bottom right"]])),
      h("section", h("h3", "Not sure?"), h("p.quiet", "A red dot should run along the rows from the top left. If it jumps about, try another wiring."), test))),
    foot: [h("button.btn", { onclick: async () => { const r = await run("set_grid", { heads: panels.map((x) => x.head_no), clear: true }, { toast: true }); if (r.ok) close(); } }, "Back to the guess"),
      h("span.grow"), h("button.btn", { onclick: () => close() }, "Cancel"),
      set],
  });
}
