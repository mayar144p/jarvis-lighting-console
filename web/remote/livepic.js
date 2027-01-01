// The rig as it looks this moment, for the phone: every light in its place
// with its real colour, level and beam (drawn by the desk's rigpic.js).  A
// phone runs on a battery, so it draws only when the light changed or a head
// is still turning, ten times a second at most, and not at all while the
// picture is folded away, scrolled off or the phone is in a pocket.
import { drawLights, drawRoom, rgbOf, rigScene } from "../app/rig/rigpic.js";
import { patch, state } from "../app/core/store.js";
import { motorStep, strobeLevel, TRAVEL } from "../js/stage/lightmath.js";

const STEP = 100;                                // ms between two pictures
const now = new Map();                           // head -> what it shows this moment
const views = new Set();                         // {seen(), draw()}
let calm = false;
try { calm = matchMedia("(prefers-reduced-motion: reduce)").matches; } catch (e) { /* an old browser */ }

let text = "", read = "", rows = new Map(), timer = 0, last = 0;
/** The desk's own report of the light, as it came down the line: read only
 *  when a picture of it is drawn. */
export function lightNow(json) { text = json; wake(); }

function advance(hd, t, dt) {
  const n = hd.head_no, row = rows.get(n), body = hd.body || {};
  let c = now.get(n);
  if (!c) { c = { a: 0, rgb: [255, 255, 255], pan: null, tilt: null, mp: { x: null, v: 0 }, mt: { x: null, v: 0 }, st: { on: false } }; now.set(n, c); }
  const a = row ? +row.a || 0 : 0;
  if (a > 0) c.rgb = rgbOf(row.hex);
  let busy = false;
  if (body.moving) {
    const mv = (row && row.mv) || {}, [tp, tt] = TRAVEL[body.type] || [3, 1.8];
    const p = row && typeof row.pan === "number" ? row.pan : c.mp.x, q = row && typeof row.tilt === "number" ? row.tilt : c.mt.x;
    c.pan = motorStep(c.mp, p, mv.p || tp, mv.s, dt);
    c.tilt = motorStep(c.mt, q, mv.t || tt, mv.s, dt);
    busy = c.pan !== p || c.tilt !== q;
    if (row && row.deg) c.span = [...(row.deg.pan || [-270, 270]), ...(row.deg.tilt || [-135, 135])];
  }
  c.zoom = row && row.beam ? row.beam.zoom : undefined;
  c.cells = row && row.cells ? row.cells.map((x) => x.hex) : null;
  const hz = row && a > 0 ? row.hz || (row.look && row.look.shz) || 0 : 0;
  c.level = a;
  c.a = a * strobeLevel(hz, row && row.look && row.look.smode, c.last, t, n, c.st, calm);
  c.last = t;
  return busy || hz > 0;
}

function frame() {
  timer = 0;
  for (const v of views) if (v.gone()) views.delete(v);
  const open = document.hidden ? [] : [...views].filter((v) => v.seen());
  if (!open.length || !state.snap) { last = 0; return; }
  const ms = performance.now(), t = ms / 1000, dt = last ? Math.min(0.25, (ms - last) / 1000) : STEP / 1000;
  last = ms;
  if (text !== read) {
    read = text;
    try { rows = new Map(JSON.parse(text).map((r) => [r.n, r])); } catch (e) { /* the next one */ }
  }
  let busy = false;
  for (const hd of patch()) if (hd && hd.map && advance(hd, t, dt)) busy = true;
  for (const v of open) v.draw();
  if (busy) wake();
}

/** Something changed: the next picture, a tenth of a second after the last. */
export function wake() {
  if (timer || !views.size || document.hidden) return;
  timer = setTimeout(() => requestAnimationFrame(frame), last ? Math.max(0, STEP - (performance.now() - last)) : 0);
}
document.addEventListener("visibilitychange", wake);

/** On the screen, as far as the browser says (scrolled off or folded: not). */
function watch(el) {
  let on = true, was = false;
  if (typeof IntersectionObserver !== "undefined") new IntersectionObserver((list) => { on = list[list.length - 1].isIntersecting; if (on) wake(); }).observe(el);
  if (typeof ResizeObserver !== "undefined") new ResizeObserver(wake).observe(el);
  return { seen: () => { if (el.isConnected) was = true; return on && el.isConnected && el.clientHeight > 8 && el.clientWidth > 8; }, gone: () => was && !el.isConnected };
}
const sharp = () => Math.min(2, window.devicePixelRatio || 1);

/** The whole rig, live, on this canvas (it stays: moved about, never closed). */
export function liveRig(canvas) {
  const ctx = canvas.getContext("2d");
  let mark = "", scene = null, back = null;
  views.add({ ...watch(canvas), gone: () => false, draw() {
    const w = canvas.clientWidth, h = canvas.clientHeight, dpr = sharp(), s = state.snap;
    const k = `${w}x${h}x${dpr}|${s.patch_rev}|${s.venue && s.venue.seq}|${patch().length}`;
    if (k !== mark) {
      mark = k;
      canvas.width = Math.round(w * dpr); canvas.height = Math.round(h * dpr);
      scene = rigScene(patch(), s.venue, w, h, { mini: h < 110 });
      back = document.createElement("canvas"); back.width = canvas.width; back.height = canvas.height;
      const b = back.getContext("2d");
      b.setTransform(dpr, 0, 0, dpr, 0, 0);
      drawRoom(b, scene);
    }
    ctx.setTransform(1, 0, 0, 1, 0, 0); ctx.drawImage(back, 0, 0);
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    drawLights(ctx, scene, now);
  } });
  wake();
}

/** A group's lights as a row of small lamps, each in the colour and level it has. */
export function lamps(canvas, heads) {
  const ctx = canvas.getContext("2d");
  let was = "";
  views.add({ ...watch(canvas), draw() {
    const w = canvas.clientWidth, h = canvas.clientHeight, dpr = sharp();
    const list = heads.slice(0, 24), across = Math.min(list.length, Math.max(1, Math.floor(w / 9))), down = Math.min(2, Math.ceil(list.length / across));
    const marks = list.slice(0, across * down).map((n) => { const c = now.get(n); return c && c.level > 0.004 ? [c.level, ...c.rgb.map(Math.round)] : null; });
    const k = `${w}x${h}x${dpr}|${JSON.stringify(marks)}`;
    if (k === was) return;
    was = k;
    canvas.width = Math.round(w * dpr); canvas.height = Math.round(h * dpr);
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, w, h);
    marks.forEach((m, i) => {
      const row = Math.floor(i / across), n = row === down - 1 ? marks.length - row * across : across;
      const x = w / 2 + ((i % across) - (n - 1) / 2) * 9, y = h / 2 + (row - (down - 1) / 2) * 9;
      ctx.beginPath(); ctx.arc(x, y, 3, 0, 7);
      ctx.fillStyle = off(); ctx.fill();
      if (m) { ctx.fillStyle = `rgba(${m[1]},${m[2]},${m[3]},${Math.min(1, 0.25 + m[0] * 0.75).toFixed(2)})`; ctx.fill(); }
    });
  } });
  wake();
}
let dark = "";
const off = () => dark || (dark = getComputedStyle(document.documentElement).getPropertyValue("--line-strong").trim());
