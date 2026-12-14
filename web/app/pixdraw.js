// FX tab -> Paint the rig: pixel patterns (stripes, plasma, scrolling
// text... like QLC+'s RGB matrices) and drawing on LED panels.
// A drawing is a small picture, one square per pixel of the panel, kept with
// the show like any picture and played on every selected panel ("each panel
// the whole picture").  A drawing with frames plays them one after another.
import { run } from "./actions.js";
import { state } from "./store.js";
import { h, modal, toast, promptBox, confirmBox } from "./ui.js";
import { isGif, readGif, thinFrames } from "./gif.js";

export const PATTERNS = [["stripes", "Stripes"], ["wipe", "Wipe"], ["plasma", "Plasma"], ["waves", "Waves"],
  ["sparkle", "Sparkle"], ["balls", "Bouncing balls"], ["circles", "Rings"], ["checker", "Checkerboard"],
  ["chase", "Chase (pixel by pixel)"], ["text", "Scrolling text"]];
const DIRS = [["right", "→ Right"], ["left", "← Left"], ["up", "↑ Up"], ["down", "↓ Down"]];
const SIZES = [["0.15", "Fine"], ["0.3", "Medium size"], ["0.6", "Big"]];
const SPEEDS = [["0.15", "Slow"], ["0.5", "Medium speed"], ["1.5", "Fast"], ["beat", "On the beat (a bar)"]];

const mx = { effect: "plasma", colours: ["#ff0040", "#000000"], direction: "right", size: "0.3",
  speed: "0.5", text: "HELLO", each: false };

/** The selected lights' panels, in the order they were selected (every
 * panel in the rig when nothing is selected): [{head_no, name, cols, rows}]. */
export function selectedPanels() {
  const patch = (state.snap && state.snap.patch) || [];
  const sel = (state.snap && state.snap.selected) || [];
  const byNo = new Map(patch.map((p) => [p.head_no, p]));
  const pick = sel.length ? sel.map((n) => byNo.get(n)).filter(Boolean) : patch;
  return pick.filter((p) => p.pixgrid)
    .map((p) => ({ head_no: p.head_no, name: p.name || `Light ${p.head_no}`, ...p.pixgrid }));
}

export function matrixBlock(redraw) {
  const pick = (opts, key, title) => {
    const s = h("select.select", { title, onchange: (e) => { mx[key] = e.target.value; if (key === "effect") redraw(); } },
      ...opts.map(([v, l]) => h("option", { value: v }, l)));
    s.value = mx[key];
    return s;
  };
  const swatches = mx.colours.map((c, i) => h("input.pix-col", { type: "color", value: c,
    title: i === 1 ? "The background (black: off)" : `Colour ${i + 1}`, oninput: (e) => { mx.colours[i] = e.target.value; } }));
  const more = mx.colours.length < 4 ? h("button.chip", { title: "Another colour", onclick: () => { mx.colours.push("#2050ff"); redraw(); } }, "+") : null;
  const less = mx.colours.length > 1 ? h("button.chip", { title: "One colour fewer", onclick: () => { mx.colours.pop(); redraw(); } }, "−") : null;
  const text = mx.effect === "text" ? h("input.input", { value: mx.text, maxlength: 60, size: 12, placeholder: "What it says",
    oninput: (e) => { mx.text = e.target.value; } }) : null;
  const each = h("label.small", { title: "Every panel shows the whole pattern, instead of one pattern across them all" },
    h("input", { type: "checkbox", checked: mx.each, onchange: (e) => { mx.each = e.target.checked; } }), " Each panel on its own");
  const go = h("button.btn.small.primary", {
    title: "Run this pattern over the selected lights (pixel bars and panels pixel by pixel)",
    onclick: () => run("run_matrix", { effect: mx.effect, colours: mx.colours, direction: mx.direction, size: +mx.size,
      text: mx.text, each: mx.each, ...(mx.speed === "beat" ? { speed: 1, beats: 4 } : { speed: +mx.speed }) }, { toast: true }),
  }, "Run pattern");
  return h("div.pix-row", h("span.k", "Pattern"), pick(PATTERNS, "effect", "Which pattern"), text, ...swatches, more, less,
    pick(DIRS, "direction", "Which way it moves"), pick(SIZES, "size", "How big"), pick(SPEEDS, "speed", "How fast"), each, go);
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

export const FITS = [["fit", "Whole picture"], ["fill", "Fill the panel (crop the edges)"], ["stretch", "Stretch to the panel"]];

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
  const strip = h("div.pd-frames");
  const colourIn = h("input.pix-col", { type: "color", value: brush, title: "Any colour", oninput: (e) => setBrush(e.target.value) });
  const swatchRow = h("div.pd-palette");
  const setBrush = (c) => { brush = c; colourIn.value = c; paintPalette(); };
  const paintPalette = () => swatchRow.replaceChildren(...PALETTE.map((c) => h("button.pd-sw" + (c === brush ? ".on" : ""),
    { style: `background:${c}`, title: c === "#000000" ? "Black (off)" : c, onclick: () => setBrush(c) })), colourIn);

  const paintCell = (i) => { frames[at][i] = brush; board.children[i].style.background = brush; };
  const drawBoard = () => {
    board.style.gridTemplateColumns = `repeat(${cols}, 1fr)`;
    board.style.gridTemplateRows = `repeat(${rows}, 1fr)`;
    board.style.aspectRatio = `${cols} / ${rows}`;
    board.replaceChildren(...frames[at].map((c, i) => h("div.pd-cell", { style: `background:${c}`,
      onpointerdown: (e) => { painting = true; e.preventDefault(); if (e.target.releasePointerCapture) e.target.releasePointerCapture(e.pointerId); paintCell(i); },
      onpointerenter: () => painting && paintCell(i) })));
    strip.replaceChildren(...frames.map((_, k) => h("button.chip" + (k === at ? ".on" : ""),
      { title: `Frame ${k + 1}`, onclick: () => { at = k; drawBoard(); } }, String(k + 1))),
    frames.length < frameCap(cols, rows) ? h("button.chip", { title: "A new frame, a copy of this one", onclick: () => {
      frames.splice(at + 1, 0, [...frames[at]]); if (delays) delays.splice(at + 1, 0, delays[at]);
      if (gifFrames) { gifFrames = null; fitIn.disabled = true; }
      gifFrames = null; at += 1; drawBoard(); } }, "+ Frame") : null,
    frames.length > 1 ? h("button.chip", { title: "Delete this frame", onclick: () => {
      frames.splice(at, 1); if (delays) delays.splice(at, 1);
      if (gifFrames) { gifFrames = null; fitIn.disabled = true; }
      gifFrames = null; at = Math.max(0, at - 1); drawBoard(); } }, "− Frame") : null);
  };
  const stop = () => { painting = false; };
  window.addEventListener("pointerup", stop);

  const sizeNote = h("span.muted.small");
  const colsIn = h("input.input", { type: "number", min: 1, max: MAX_SIDE_DRAW, value: cols, style: "width:4.5em", title: "Pixels across" });
  const rowsIn = h("input.input", { type: "number", min: 1, max: MAX_SIDE_DRAW, value: rows, style: "width:4.5em", title: "Pixels down" });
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
        if (drawn && !await confirmBox("An animated GIF", `Put its ${got.frames.length} frames in place of what is drawn here?`,
          { ok: "Use the GIF" })) return;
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
  const tools = h("div.row-btns",
    picIn, h("button.btn.small", { title: "Put a PNG (or JPG, WebP) on this frame, or an animated GIF on all of them, shrunk to the panel's pixels: then touch it up",
      onclick: () => picIn.click() }, "Picture…"), fitIn,
    h("button.btn.small", { title: "Fill this frame with the colour", onclick: () => { frames[at].fill(brush); drawBoard(); } }, "Fill"),
    h("button.btn.small", { title: "Clear this frame to black", onclick: () => { frames[at].fill("#000000"); drawBoard(); } }, "Clear"),
    h("button.btn.small", { title: "Mirror this frame left to right", onclick: () => {
      const f = frames[at]; frames[at] = f.map((_, i) => f[Math.floor(i / cols) * cols + (cols - 1 - (i % cols))]); drawBoard(); } }, "Mirror"),
    h("button.btn.small", { title: "Move everything one pixel left (round the edge)", onclick: () => {
      const f = frames[at]; frames[at] = f.map((_, i) => f[Math.floor(i / cols) * cols + ((i % cols) + 1) % cols]); drawBoard(); } }, "← Shift"));

  const send = async (play) => {
    const name = existing ? existing.name : await promptBox("Keep the drawing", "Name", pictureName || "Drawing");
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
      h("div.row-btns", targetIn, h("span.k", "Size"), colsIn, h("span", "×"), rowsIn, sizeNote),
      swatchRow, board, h("div.row-btns", h("span.k", "Frames"), strip, fpsIn), tools,
      h("p.muted.small", "Drag to paint. Black is off (so are the see-through parts of a PNG or GIF). With more than one frame the drawing plays them in turn: on every selected panel, or across the wall they make. An animated GIF brings all its frames, each for its own time.")),
    foot: [h("span.grow"), h("button.btn", { onclick: () => close() }, "Cancel"),
      h("button.btn", { onclick: () => send(false) }, "Keep"),
      h("button.btn.primary", { onclick: () => send(true) }, "Keep and play on the panels")],
    onClose: () => window.removeEventListener("pointerup", stop),
  });
  paintPalette();
  drawBoard();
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
  const colsIn = h("input.input", { type: "number", min: 1, max: 64, value: p.cols, style: "width:5em" });
  const rowsIn = h("input.input", { type: "number", min: 1, max: 64, value: p.rows, style: "width:5em" });
  const order = h("select.select", ...[["rows", "Row by row"], ["snake", "Snaking rows (back and forth)"],
    ["cols", "Column by column"], ["snake_cols", "Snaking columns"]].map(([v, l]) => h("option", { value: v }, l)));
  order.value = p.order || "rows";
  const start = h("select.select", ...[["tl", "Top left"], ["tr", "Top right"], ["bl", "Bottom left"], ["br", "Bottom right"]]
    .map(([v, l]) => h("option", { value: v }, l)));
  start.value = p.start || "tl";
  const test = h("button.btn.small", { title: "A red dot runs across row by row from the top left: if it jumps about, the layout is wrong",
    onclick: () => run("run_matrix", { effect: "chase", colours: ["#ff0000", "#000000"], speed: 0.1, each: true,
      heads: panels.map((x) => x.head_no) }, { toast: true }) }, "Test: a dot runs row by row");
  const close = modal({
    title: `Panel layout: ${panels.length > 1 ? `${panels.length} lights` : p.name}`,
    body: h("div.pd",
      h("p.muted.small", `${p.cols * p.rows} pixels. Most panels are row by row from the top left; if a pattern looks scrambled, the panel is wired another way: try snaking.`),
      h("div.row-btns", h("span.k", "Pixels"), colsIn, h("span", "across ×"), rowsIn, h("span", "down")),
      h("div.row-btns", h("span.k", "Wired"), order, h("span.k", "Pixel 1 at"), start, test)),
    foot: [h("button.btn", { onclick: async () => { const r = await run("set_grid", { heads: panels.map((x) => x.head_no), clear: true }, { toast: true }); if (r.ok) close(); } }, "Back to the guess"),
      h("span.grow"), h("button.btn", { onclick: () => close() }, "Cancel"),
      h("button.btn.primary", { onclick: async () => {
        const r = await run("set_grid", { heads: panels.map((x) => x.head_no), cols: +colsIn.value, rows: +rowsIn.value,
          order: order.value, start: start.value }, { toast: true });
        if (r.ok) close();
      } }, "Set")],
  });
}
