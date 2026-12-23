// The small picture on a cue, a saved look, a button or a palette: your own
// rig as it looks with it, each light in its place.  The desk works them out
// (app/engine_peek.py look_pics) and sends one again only when it changed;
// only the pictures on screen are asked for and drawn (rigpic.js).
import { state, on, patch } from "./store.js";
import { request } from "./api.js";
import { h } from "./ui.js";
import { drawLights, drawRoom, rgbOf, rigScene } from "./rigpic.js";

const pics = new Map();                          // key -> {v, heads} (null: nothing to show)
const shown = new Map();                         // canvas -> {key, what}
let spans = {}, timer = 0, busy = false, again = false, sig = "";
const rooms = new Map();                         // "w x h" -> {rig, scene, back}: the room is drawn once per size

/** The key of what a picture is of. */
export const picKey = (w) => (w.cue !== undefined ? `c:${w.playback || 1}:${w.cue}` : w.look !== undefined ? `l:${w.look}`
  : w.button ? `b:${w.button}` : `p:${w.kind}:${w.palette}`);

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

/** A picture of `what` ({cue, playback} | {look} | {button} | {palette, kind}). */
export function rigThumb(what, cls = "") {
  const el = h("canvas.rig-thumb" + cls, { "aria-hidden": "true" });
  const it = { key: picKey(what), what, on: false };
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
  drawLights(ctx, r.scene, looks);
  el.classList.toggle("none", pic === null);
}

function ask() {
  clearTimeout(timer);
  timer = setTimeout(fetchPics, 60);
}

async function fetchPics() {
  if (busy) { again = true; return; }
  const want = {}, have = {};
  for (const [el, it] of shown) {
    if (!el.isConnected) { if (it.on !== false || it.mark) { shown.delete(el); if (eye) eye.unobserve(el); } continue; }
    if (!it.on) continue;
    want[it.key] = it.what;
    const p = pics.get(it.key);
    if (p) have[it.key] = p.v;
  }
  if (!Object.keys(want).length) return;
  busy = true;
  try {
    const d = await request("/api/console/look_pics", { want, have });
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
  const k = [s.patch_rev, s.show_file, u.depth, u.undo, u.can_redo, (s.presets || []).length, (s.quick && s.quick.buttons || []).length].join("|");
  if (k === sig) return;
  sig = k;
  ask();
});
