// What every light shows this moment, eased between the desk's reports: the
// colour and level run smoothly, a moving light turns at its motors' speed, a
// strobe flashes.  One loop for all the live pictures (rigview.js: the strip
// over the pages, the groups' own), running only while something changes.
import { state, on, patch } from "../core/store.js";
import { h } from "../core/ui.js";
import { drawLights, drawRoom, rgbOf, rigScene } from "./rigpic.js";
import { motorStep, strobeLevel, TRAVEL } from "../../js/stage/lightmath.js";

export const now = new Map();                       // head -> what it shows this moment
const views = new Set();                            // {el, seen(), draw()}
let raf = 0, last = 0;
// a computer that can't keep up (a big rig, no graphics card): what one
// picture takes it, and the page is left alone as long before the next, so
// keys and faders answer at once.  A quick one draws at the screen's own pace.
let took = 0, due = 0, timer = 0;
let calm = false;
try { calm = matchMedia("(prefers-reduced-motion: reduce)").matches; } catch (e) { /* an old browser */ }

function target(o, t) {
  const pk = state.peek;
  let row = (pk ? pk.looks : state.looks)[o.n];
  if (pk && pk.steps && pk.steps.length) row = stepped(pk, o.n, t) || row;
  return row || null;
}

// a preview of something that moves: its steps played over and over
const play = { pk: null, k: -1, rows: null };
function stepped(pk, n) {
  if (play.pk !== pk) { play.pk = pk; play.k = -1; play.rows = null; }
  const count = pk.steps.length + 1, k = Math.floor((performance.now() - pk.t0) / 1000 / pk.dt) % count;
  if (k !== play.k) {
    if (k < play.k || !play.rows) { play.rows = new Map(); play.k = 0; }
    for (let i = play.k + 1; i <= k; i++) for (const r of pk.steps[i - 1]) play.rows.set(r[0], r);
    play.k = k;
  }
  const r = play.rows.get(n), base = pk.looks[n];
  return r && base ? { ...base, a: r[1], hex: r[2], pan: r[3] === null ? undefined : r[3], tilt: r[4] === null ? undefined : r[4],
    beam: { ...(base.beam || {}), ...(r[5] === null || r[5] === undefined ? {} : { zoom: r[5] }) }, cells: r[6] ? r[6].map((hex) => ({ hex })) : base.cells } : null;
}

function advance(o, t, dt) {
  const row = target(o, t), body = o.hd.body || {};
  let c = now.get(o.n);
  if (!c) { c = { a: 0, rgb: [255, 255, 255], pan: null, tilt: null, mp: { x: null, v: 0 }, mt: { x: null, v: 0 }, st: { on: false } }; now.set(o.n, c); }
  const a = row ? +row.a || 0 : 0;
  const rgb = row && a > 0 ? rgbOf(row.hex) : c.rgb, was = c.level === undefined ? a : c.level;
  const k = Math.min(1, dt * 14);                          // (the feed comes 30 times a second: this only rounds its steps)
  c.level = Math.abs(a - was) < 0.004 ? a : was + (a - was) * k;
  c.rgb = was <= 0.01 ? rgb.slice() : c.rgb.map((x, i) => (Math.abs(rgb[i] - x) < 1 ? rgb[i] : x + (rgb[i] - x) * k));
  let busy = c.level !== a || (a > 0 && c.rgb.some((x, i) => x !== rgb[i]));
  if (body.moving) {
    const mv = (row && row.mv) || {}, [dp, dt0] = TRAVEL[body.type] || [3, 1.8];
    const p = row && typeof row.pan === "number" ? row.pan : c.mp.x, q = row && typeof row.tilt === "number" ? row.tilt : c.mt.x;
    c.pan = motorStep(c.mp, p, mv.p || dp, mv.s, dt); c.tilt = motorStep(c.mt, q, mv.t || dt0, mv.s, dt);
    if (c.pan !== p || c.tilt !== q) busy = true;
    if (row && row.deg) c.span = [...(row.deg.pan || [-270, 270]), ...(row.deg.tilt || [-135, 135])];
  }
  c.zoom = row && row.beam ? row.beam.zoom : undefined;
  c.cells = row && row.cells ? row.cells.map((x) => x.hex) : null;
  const hz = row && a > 0 ? row.hz || (row.look && row.look.shz) || 0 : 0;
  c.a = c.level * strobeLevel(hz, row && row.look && row.look.smode, c.last, t, o.n, c.st, calm);
  c.last = t;
  return busy || hz > 0;
}

function frame(ts) {
  raf = 0;
  const open = [...views].filter((v) => v.seen());
  for (const v of views) if (v.gone && v.gone()) views.delete(v);
  if (!open.length) { last = took = 0; return; }
  if (last && due <= last * 1000) took += (Math.min(400, ts - last * 1000) - took) * 0.2;
  else if (last) took += (Math.min(400, Math.max(8, ts - due)) - took) * 0.2;
  due = took > 30 ? ts + 2 * took : 0;
  const t = ts / 1000, dt = Math.min(0.1, Math.max(0.001, t - (last || t - 0.016)));
  last = t;
  let busy = !!(state.peek && state.peek.steps && state.peek.steps.length);
  for (const hd of patch()) if (hd && hd.map && advance({ n: hd.head_no, hd }, t, dt)) busy = true;
  for (const v of open) v.draw();
  if (busy) wake(); else last = took = 0;
}

/** Something changed: draw the live pictures (again and again until it settles). */
export function wake() {
  if (raf || timer || !views.size) return;
  const rest = last ? due - performance.now() : 0;
  if (rest > 12) timer = setTimeout(() => { timer = 0; if (!raf) raf = requestAnimationFrame(frame); }, rest);
  else raf = requestAnimationFrame(frame);
}
export function addView(v) { views.add(v); wake(); }

on("snapshot", (s) => {
  const there = new Set((s.patch || []).map((x) => x.head_no));
  for (const n of [...now.keys()]) if (!there.has(n)) now.delete(n);
  wake();
});
on("looks", () => { if (!state.peek) wake(); });
on("peek", wake);
on("mark", wake);
document.addEventListener("visibilitychange", wake);

/** A live picture of some lights alone (a group's), as a canvas. */
export function liveLights(heads, cls = "") {
  const el = h("canvas.rig-live" + cls, { "aria-hidden": "true" }), mine = new Set(heads);
  let mark = "", scene = null, back = null, was = false;
  addView({
    seen: () => !document.hidden && el.isConnected && el.offsetParent !== null && el.clientHeight > 8,
    gone: () => { if (el.isConnected) was = true; return was && !el.isConnected; },
    draw() {
      const w = el.clientWidth, hh = el.clientHeight, dpr = Math.min(2, window.devicePixelRatio || 1), ctx = el.getContext("2d");
      const k = `${w}x${hh}x${dpr}|${state.snap && state.snap.patch_rev}|${JSON.stringify(state.snap && state.snap.venue && state.snap.venue.room)}`;
      if (k !== mark) {
        mark = k;
        el.width = Math.round(w * dpr); el.height = Math.round(hh * dpr);
        scene = rigScene(patch().filter((x) => mine.has(x.head_no)), state.snap && state.snap.venue, w, hh, w < 124 ? { mini: true } : { near: true });
        back = document.createElement("canvas"); back.width = el.width; back.height = el.height;
        const b = back.getContext("2d");
        b.setTransform(dpr, 0, 0, dpr, 0, 0);
        drawRoom(b, scene);
      }
      ctx.setTransform(1, 0, 0, 1, 0, 0); ctx.drawImage(back, 0, 0);
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      drawLights(ctx, scene, now);
    },
  });
  if (window.ResizeObserver) new ResizeObserver(wake).observe(el);
  return el;
}
