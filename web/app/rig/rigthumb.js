// The small picture on a cue, a saved look, a button or a palette: your own
// rig as it looks with it, each light in its place.  The desk works them out
// (app/engine/peek.py look_pics) and sends one again only when it changed;
// only the pictures on screen are asked for and drawn (rigpic.js).
import { state, on, patch } from "../core/store.js";
import { request } from "../core/api.js";
import { h } from "../core/ui.js";
import { drawLights, drawRoom, rgbOf, rigScene } from "./rigpic.js";
import { solidTile } from "../buttons/solid.js";

const pics = new Map();                          // key -> {v, heads} (null: nothing to show)
const shown = new Map();                         // canvas -> {key, what}
const PIC_MOST = 180;
let spans = {}, timer = 0, busy = false, again = false, sig = "";
const rooms = new Map();                         // "w x h" -> {rig, scene, back}: the room is drawn once per size

// (the phone remote asks with its own pairing code)
let fetcher = request;
export const picturesFrom = (fn) => { fetcher = fn; };

/** The key of what a picture is of. */
export const picKey = (w) => (w.cue !== undefined ? `c:${w.playback || 1}:${w.cue}` : w.look !== undefined ? `l:${w.look}`
  : w.steps ? `x:${JSON.stringify(w.steps)}` : w.ask ? `a:${w.ask}` : w.starter ? `s:${w.starter}` : w.button ? `b:${w.button}` : w.draft ? `d:${JSON.stringify(w.draft)}` : `p:${w.kind}:${w.palette}`);

const eye = typeof IntersectionObserver === "undefined" ? null : new IntersectionObserver((list) => {
  for (const e of list) {
    if (!e.target.isConnected) { shown.delete(e.target); eye.unobserve(e.target); continue; }
    const it = shown.get(e.target);
    if (!it) continue;
    it.on = e.isIntersecting;
    if (it.on) { paint(e.target, it); if (!pics.has(it.key)) ask(); }
  }
}, { rootMargin: "120px" });

// (a tile that changes size: drawn again for it)
const fit = typeof ResizeObserver === "undefined" ? null : new ResizeObserver((list) => {
  for (const e of list) { const it = shown.get(e.target); if (it && it.on) paint(e.target, it); }
});

/** A picture of `what` ({cue, playback} | {look} | {button} | {palette, kind} |
 *  {draft}: a button not saved yet).  `hz`: a strobe, drawn as its pulses
 *  (a saved button's own is looked up). */
export function rigThumb({ hz = 0, ...what }, cls = "") {
  if (what.button && !hz) hz = (((state.snap && state.snap.quick && state.snap.quick.buttons) || []).find((b) => b.id === what.button) || {}).hz;
  const el = h("canvas.rig-thumb" + cls, { "aria-hidden": "true" });
  const it = { key: picKey(what), what, hz: +hz || 0, on: false };
  shown.set(el, it);
  if (eye) eye.observe(el);
  if (fit) fit.observe(el);
  return el;
}

/** A picture of lights given one by one: rows [number, level, "#colour"]. */
export function lookThumb(rows, cls = "") {
  const el = h("canvas.rig-thumb" + cls, { "aria-hidden": "true" });
  const it = { key: `=:${JSON.stringify(rows)}`, on: false, given: true };
  pics.set(it.key, { v: "given", heads: rows });
  shown.set(el, it);
  if (eye) eye.observe(el);
  if (fit) fit.observe(el);
  return el;
}

function roomAt(w, hh, dpr) {
  const rig = JSON.stringify([state.snap && state.snap.patch_rev, state.snap && state.snap.venue && state.snap.venue.seq, patch().length]);
  const k = `${w}x${hh}`;
  let r = rooms.get(k);
  if (!r || r.rig !== rig) {
    const back = document.createElement("canvas");
    back.width = w * dpr; back.height = hh * dpr;
    const c = back.getContext("2d");
    c.setTransform(dpr, 0, 0, dpr, 0, 0);
    const scene = rigScene(patch(), state.snap && state.snap.venue, w, hh, { mini: true });
    drawRoom(c, scene);
    r = { rig, scene, back };
    if (rooms.size > 12) rooms.clear();
    rooms.set(k, r);
  }
  return r;
}

function paint(el, it) {
  const w = el.clientWidth, hh = el.clientHeight, pic = pics.get(it.key);
  if (!w || !hh || !state.snap) return;
  const mark = `${pic ? pic.v : "-"}|${w}x${hh}|${state.snap.patch_rev}`;
  if (it.mark === mark) return;
  it.mark = mark;
  const dpr = Math.min(2, window.devicePixelRatio || 1);
  el.width = w * dpr; el.height = hh * dpr;
  const ctx = el.getContext("2d"), r = roomAt(w, hh, dpr);
  ctx.drawImage(r.back, 0, 0);
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  const looks = new Map(((pic && pic.heads) || []).map(([n, a, hex, pan, tilt, zoom, cells]) =>
    [n, { a, rgb: rgbOf(hex), pan, tilt, zoom, cells, span: spans[n] }]));
  if (it.hz) drawPulses(ctx, r.scene, looks, w, hh, dpr, it.hz);
  else drawLights(ctx, r.scene, looks);
  el.classList.toggle("none", pic === null);
  glow(el, looks);
}

// A strobe isn't a steady light, so it isn't drawn as one: its beams are cut
// into the pulses they are, more of them the faster it goes.
function drawPulses(ctx, scene, looks, w, hh, dpr, hz) {
  drawLights(ctx, scene, new Map());               // the lights themselves, dark
  const c = document.createElement("canvas");
  c.width = w * dpr; c.height = hh * dpr;
  const x = c.getContext("2d");
  x.setTransform(dpr, 0, 0, dpr, 0, 0);
  drawLights(x, scene, looks);
  const n = hz < 3 ? 3 : hz < 7 ? 4 : hz < 14 ? 7 : 9;
  x.globalCompositeOperation = "destination-out";
  const gaps = x.createLinearGradient(0, 0, 0, hh);          // each one at full, then gone
  for (let i = 0; i < n; i++) for (const [at, off] of [[0, 0], [0.42, 0], [0.62, 0.9], [0.985, 0.9], [0.99, 0]]) gaps.addColorStop(Math.min(1, (i + at) / n), `rgb(0 0 0 / ${off})`);
  x.fillStyle = gaps;
  x.fillRect(0, 0, w, hh);
  ctx.drawImage(c, 0, 0, w, hh);
}

// A button that is on glows in the light it makes: the colour most of its
// light has, bright enough to be seen as a line round it.
function glow(el, looks) {
  const btn = el.closest(".qbtn, .rm-btn");
  if (!btn) return;
  let r = 0, g = 0, b = 0;
  for (const l of looks.values()) {
    const [x, y, z] = l.rgb || [0, 0, 0], w = l.a || 0, sat = w * (0.15 + (Math.max(x, y, z) - Math.min(x, y, z)) / 255);
    r += x * sat; g += y * sat; b += z * sat;
  }
  const top = Math.max(r, g, b);
  if (!top) { btn.style.removeProperty("--glow"); btn.style.removeProperty("--glow-ink"); return; }
  if (btn.dataset.lit) solidTile(btn, [r, g, b].map((v) => 25 + v / top * 220));      // (a solid one in the colour of its light)
  const c = [r, g, b].map((v) => Math.round(60 + v / top * 195));
  btn.style.setProperty("--glow", `rgb(${c.join(" ")})`);
  btn.style.setProperty("--glow-ink", c[0] * 0.3 + c[1] * 0.59 + c[2] * 0.11 > 110 ? "var(--lit-ink)" : "var(--text)");
}

/** Pictures just put on the page, drawn at once where they are known (they
 *  don't blink when a page is drawn again).  `moved`: [[old button id, new]]
 *  of buttons that changed places: their pictures go along. */
export function showThumbs(box, moved = []) {
  const was = moved.map(([a, b]) => [`b:${b}`, pics.get(`b:${a}`)]);
  for (const [k, p] of was) if (p) pics.set(k, p);
  for (const el of box.querySelectorAll("canvas.rig-thumb")) {
    const it = shown.get(el);
    if (it && pics.has(it.key)) { it.on = true; paint(el, it); }
  }
}

/** The picture played: what moves in `what` moves on it, until the function
 *  this gives back is called. */
export function playThumb(el, what) {
  let on = true;
  request("/api/console/peek", { ...what, alone: true }, { timeout: 4000 }).then((d) => {
    const w = el.clientWidth, hh = el.clientHeight;
    if (!on || !w || !hh || !(d.steps || []).length) return;
    const dpr = Math.min(2, window.devicePixelRatio || 1), ctx = el.getContext("2d"), r = roomAt(w, hh, dpr), t0 = performance.now(), frames = d.steps.length + 1;
    const looks = new Map();
    const put = ([n, a, hex, pan, tilt, zoom, cells]) => looks.set(n, { a, rgb: rgbOf(hex), pan, tilt, zoom, cells, span: spans[n] });
    const first = d.rows.map((x) => [x.n, x.a, x.hex, x.pan, x.tilt, (x.beam || {}).zoom, x.cells && x.cells.map((c) => c.hex)]);
    let at = -1;
    const frame = () => {
      if (!on || !el.isConnected) return;
      const k = Math.floor((performance.now() - t0) / 1000 / d.dt) % frames;
      if (k !== at) {
        if (k < at || at < 0) { first.forEach(put); at = 0; }
        while (at < k) d.steps[at++].forEach(put);
        ctx.setTransform(1, 0, 0, 1, 0, 0);
        ctx.drawImage(r.back, 0, 0);
        ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
        drawLights(ctx, r.scene, looks);
        if (k % 4 === 0) glow(el, looks);
      }
      requestAnimationFrame(frame);
    };
    frame();
  }).catch(() => { /* it stays the still picture */ });
  return () => {
    on = false;
    const it = shown.get(el);
    if (it) { it.mark = ""; paint(el, it); }
  };
}

function ask() {
  clearTimeout(timer);
  timer = setTimeout(fetchPics, 60);
}

async function fetchPics() {
  if (busy) { again = true; return; }
  const want = {}, have = {};
  let left = PIC_MOST;                             // (the desk answers so many at once: first the ones not seen yet)
  const list = [...shown].sort((a, b) => pics.has(a[1].key) - pics.has(b[1].key));
  for (const [el, it] of list) {
    if (!el.isConnected) { if (it.on !== false || it.mark) { shown.delete(el); if (eye) eye.unobserve(el); } continue; }
    if (!it.on || it.given || it.key in want) continue;
    if (!left) { again = again || !pics.has(it.key); continue; }
    left--;
    want[it.key] = it.what;
    const p = pics.get(it.key);
    if (p) have[it.key] = p.v;
  }
  if (!Object.keys(want).length) return;
  busy = true;
  try {
    const d = await fetcher("/api/console/look_pics", { want, have });
    if (d.spans && Object.keys(d.spans).length) spans = d.spans;
    for (const [k, v] of Object.entries(d.pics || {})) pics.set(k, v);
    if (d.more) again = true;
    for (const k of Object.keys(want)) if (!pics.has(k) && !d.more) pics.set(k, null);
    for (const [el, it] of shown) if (it.on && el.isConnected) paint(el, it);
  } catch (e) { /* the link is down: they come with the next change */ }
  busy = false;
  if (again) { again = false; ask(); }
}

on("snapshot", (s) => {
  // something saved changed (not just the selection or a fader): ask what
  // became different - the desk answers with those alone
  const u = s.undo || {};
  const k = [s.patch_rev, s.show_file, u.depth, u.undo, u.can_redo, (s.presets || []).length, (s.quick && s.quick.buttons || []).length,
    // (a GO button shows the cue it would play: another one after each GO)
    (s.playbacks || []).map((p) => p.index).join()].join("|");
  if (k === sig) return;
  sig = k;
  ask();
});
