// The moving pictures of effects.  A tile shows eight lights running the
// effect as the desk itself runs it (engine/spread.py works out one round
// of each); beside the knobs, the same picture is the real thing: the
// lights that run it now, in their own colours, left to right.
//
// Beams from the top for colour, level and beam effects; for a movement the
// path it draws, with a dot for each light on it.  They play while you are
// among them and the running ones always; otherwise they stand still, so
// nothing flickers in the corner of your eye during a show.
import { act } from "../core/api.js";
import { state, patch } from "../core/store.js";

let pictures = null, asked = null;
function load() {
  asked = asked || act("fx_pictures", {}).then((r) => { pictures = (r && r.pictures) || null; if (!pictures) asked = null; still = true; tick(); }, () => { asked = null; });
}

const css = (name) => getComputedStyle(document.documentElement).getPropertyValue(name).trim();
let ink = null;
const inks = () => (ink = ink || { own: css("--lit"), dim: css("--text-3"), line: css("--line-strong") });
const calm = () => document.documentElement.dataset.motion === "reduced" || matchMedia("(prefers-reduced-motion: reduce)").matches;

// value k of light i at a moment between two frames: glides where the
// effect glides, steps where it steps
function at(rows, f, i, wrap = 0.5) {
  const n = rows.length, a = Math.floor(f) % n, b = (a + 1) % n, u = f - Math.floor(f);
  const x = rows[a][i], y = rows[b][i];
  return Math.abs(y - x) > wrap ? x : x + (y - x) * u;
}
const rgb = (hex) => [1, 3, 5].map((k) => parseInt(hex.slice(k, k + 2), 16));
function colourAt(rows, f, i) {
  const n = rows.length, a = Math.floor(f) % n, b = (a + 1) % n, u = f - Math.floor(f);
  const x = rgb(rows[a][i]), y = rgb(rows[b][i]);
  if (Math.max(...x.map((v, k) => Math.abs(v - y[k]))) > 90) return rows[a][i];
  return `rgb(${x.map((v, k) => Math.round(v + (y[k] - v) * u)).join(" ")})`;
}

function size(c) {
  const dpr = Math.min(2, devicePixelRatio || 1), w = c.clientWidth, hh = c.clientHeight;
  if (!w || !hh) return null;
  if (c.width !== Math.round(w * dpr) || c.height !== Math.round(hh * dpr)) { c.width = Math.round(w * dpr); c.height = Math.round(hh * dpr); }
  const g = c.getContext("2d");
  g.setTransform(dpr, 0, 0, dpr, 0, 0);
  g.clearRect(0, 0, w, hh);
  return [g, w, hh];
}

function beam(g, x, w, hh, colour, level, lean = 0, wide = 1) {
  g.save();
  g.translate(x, 0);
  g.rotate(lean);
  g.globalAlpha = 0.1 + 0.9 * level;
  const fade = g.createLinearGradient(0, 0, 0, hh);
  fade.addColorStop(0, colour);
  fade.addColorStop(1, "transparent");
  g.fillStyle = fade;
  g.beginPath();
  g.moveTo(-w * 0.16, 0); g.lineTo(w * 0.16, 0); g.lineTo(w * 0.5 * wide, hh); g.lineTo(-w * 0.5 * wide, hh);
  g.fill();
  g.restore();
}

function paintShape(c, name, f) {
  const got = size(c), pic = pictures && pictures[name];
  if (!got || !pic) return;
  const [g, w, hh] = got, L = pic.lights, k = inks();
  if (L.x || L.y) {                                 // a movement: its path, a dot a light
    const rows = L.x || L.y, r = hh / 2 - 6, px = (v) => w / 2 + v * Math.min(r * (L.x && L.y ? 1 : 2.2), w / 2 - 8), py = (v) => hh / 2 - v * r;
    g.strokeStyle = k.line; g.lineWidth = 2;
    g.beginPath();
    for (let s = 0; s <= 64; s++) {
      const q = (s / 64) * rows.length, x = L.x ? at(L.x, q, 0, 9) : 0, y = L.y ? at(L.y, q, 0, 9) : 0;
      if (s) g.lineTo(px(x), py(y)); else g.moveTo(px(x), py(y));
    }
    g.stroke();
    g.fillStyle = k.own;
    for (let i = 0; i < rows[0].length; i++) {
      g.beginPath();
      g.arc(px(L.x ? at(L.x, f, i, 9) : 0), py(L.y ? at(L.y, f, i, 9) : 0), 3.5, 0, 7);
      g.fill();
    }
    return;
  }
  const rows = L.c || L.l || L.z, n = rows[0].length, step = w / n;
  if (name === "gobo_spin") {                       // the gobo turning in the beam
    const r = Math.min(hh / 2 - 4, w / 9);
    for (let i = 0; i < 4; i++) {
      const a = at(L.z, f, i * 2, 0.5) * Math.PI * 2, x = (w * (i + 0.5)) / 4;
      g.strokeStyle = k.line; g.lineWidth = 2; g.beginPath(); g.arc(x, hh / 2, r, 0, 7); g.stroke();
      g.fillStyle = k.own;
      for (let q = 0; q < 3; q++) { g.beginPath(); g.arc(x + Math.cos(a + q * 2.094) * r * 0.55, hh / 2 + Math.sin(a + q * 2.094) * r * 0.55, r * 0.2, 0, 7); g.fill(); }
    }
    return;
  }
  for (let i = 0; i < n; i++) {
    const z = L.z ? at(L.z, f, i) : 0, x = step * (i + 0.5);
    if (name === "prism_fan") { for (const q of [-1, 0, 1]) beam(g, x, step * 0.5, hh, k.own, 0.7, (q * z) / 4); continue; }
    beam(g, x, step * 0.85, hh, L.c ? colourAt(L.c, f, i) : k.own, L.l ? at(L.l, f, i, 60) / 100 : 1, 0, L.z ? 0.3 + z * 1.1 : 1);
  }
}

/** Normal lights in a row, each beam in the colour `at(secs, n)(i)` gives it. */
export function beamsPicture(at, on, cls) {
  return drawnPicture((g, w, hh, t) => {
    const n = Math.max(8, Math.round(w / 17)), f = at(t, n), step = w / n;
    for (let i = 0; i < n; i++) { const c = f(i).map(Math.round); if (Math.max(...c) > 6) beam(g, step * (i + 0.5), step * 0.85, hh, `rgb(${c.join(" ")})`, 1); }
  }, on, cls);
}

// a path you drew: its points (a curve through them, or straight), three dots on it
function paintPath(c, sh, f) {
  const got = size(c), P = sh.points || [];
  if (!got || P.length < 2) return;
  const [g, w, hh] = got, k = inks(), r = hh / 2 - 5, n = P.length;
  const spot = (t) => {
    const q = (((t % 1) + 1) % 1) * n, a = Math.floor(q) % n, u = q - Math.floor(q);
    const [p0, p1, p2, p3] = [-1, 0, 1, 2].map((d) => P[(a + d + n) % n]);
    return [0, 1].map((d) => (sh.smooth === false ? p1[d] + (p2[d] - p1[d]) * u
      : 0.5 * (2 * p1[d] + (p2[d] - p0[d]) * u + (2 * p0[d] - 5 * p1[d] + 4 * p2[d] - p3[d]) * u * u + (3 * p1[d] - p0[d] - 3 * p2[d] + p3[d]) * u * u * u)));
  };
  g.strokeStyle = k.line; g.lineWidth = 2; g.beginPath();
  for (let i = 0; i <= 80; i++) { const [x, y] = spot(i / 80); if (i) g.lineTo(w / 2 + x * r, hh / 2 - y * r); else g.moveTo(w / 2 + x * r, hh / 2 - y * r); }
  g.stroke();
  g.fillStyle = k.own;
  for (const d of [0, 0.08, 0.16]) { const [x, y] = spot(f / 32 - d); g.beginPath(); g.arc(w / 2 + x * r, hh / 2 - y * r, 3.5, 0, 7); g.fill(); }
}

// a wave on one value: its curve, and a dot for each light on it
const WAVE = {
  sine: (t) => 0.5 - 0.5 * Math.cos(2 * Math.PI * t), saw: (t) => t, square: (t) => (t < 0.5 ? 1 : 0),
  triangle: (t) => 1 - Math.abs(2 * t - 1), random: (t, r = 0) => ((Math.sin((Math.floor(t * 6) + r * 7 + 1) * 127.1) * 43758.5) % 1 + 1) % 1,
};
function paintWave(c, kind, f) {
  const got = size(c);
  if (!got) return;
  const [g, w, hh] = got, k = inks(), y = (t) => hh - 6 - WAVE[kind](((t % 1) + 1) % 1) * (hh - 12);
  g.strokeStyle = k.line; g.lineWidth = 2; g.beginPath();
  for (let x = 0; x <= w; x++) { if (x) g.lineTo(x, y((x / w) * 2)); else g.moveTo(x, y(0)); }
  g.stroke();
  g.fillStyle = k.own;
  const t = f / 32;
  g.beginPath(); g.arc(((t % 1) * w) / 2 + w * 0.02, y(t % 1), 3.5, 0, 7); g.fill();
}

/** The lights of an effect as they are this moment: their colours, their
 *  level, and for a movement where they point. */
function paintLive(c, heads, moving) {
  const got = size(c);
  if (!got) return;
  const [g, w, hh] = got, looks = state.looks || {}, k = inks();
  const at0 = new Map(patch().map((x) => [x.head_no, x]));
  const row = heads.filter((n) => at0.has(n)).sort((a, b) => (at0.get(a).x || 0) - (at0.get(b).x || 0) || a - b).slice(0, 32).map((n) => looks[n]).filter(Boolean);
  if (!row.length) return;
  if (moving) {
    const p = row.filter((x) => x.pan !== undefined || x.tilt !== undefined), deg = p.map((x) => (at0.get(x.n) || {}).span || [540, 270]),
      xs = p.map((x, i) => ((x.pan ?? 0.5) - 0.5) * deg[i][0]), ys = p.map((x, i) => ((x.tilt ?? 0.5) - 0.5) * deg[i][1]);        // (degrees: a circle is round)
    const seen = c._box = c._box || { x0: 1e9, x1: -1e9, y0: 1e9, y1: -1e9 };       // (all it has reached: the path fills the picture)
    seen.x0 = Math.min(seen.x0, ...xs); seen.x1 = Math.max(seen.x1, ...xs); seen.y0 = Math.min(seen.y0, ...ys); seen.y1 = Math.max(seen.y1, ...ys);
    const s = Math.min((w - 24) / Math.max(8, seen.x1 - seen.x0), (hh - 18) / Math.max(8, seen.y1 - seen.y0));
    const X = (v) => w / 2 + (v - (seen.x0 + seen.x1) / 2) * s, Y = (v) => hh / 2 - (v - (seen.y0 + seen.y1) / 2) * s;
    const trail = c._trail = c._trail || [];
    trail.push(p.map((_, i) => [xs[i], ys[i]]));
    if (trail.length > 90) trail.shift();
    p.forEach((x, i) => {
      g.strokeStyle = k.line; g.lineWidth = 2; g.beginPath();
      trail.forEach((q, j) => { if (!q[i]) return; if (j) g.lineTo(X(q[i][0]), Y(q[i][1])); else g.moveTo(X(q[i][0]), Y(q[i][1])); });
      g.stroke();
    });
    p.forEach((x, i) => { g.fillStyle = x.hex && x.a > 0.02 ? x.hex : k.own; g.beginPath(); g.arc(X(xs[i]), Y(ys[i]), 4, 0, 7); g.fill(); });
    return;
  }
  const step = w / row.length;
  row.forEach((x, i) => beam(g, step * (i + 0.5), Math.min(step * 0.85, 40), hh, x.hex || k.own, Math.max(0, Math.min(1, x.a ?? 1))));
}

// one clock for all of them, 30 times a second at most, only what is on screen
const shown = new Set();
let last = 0, going = 0, awake = 0, still = true;
/** Among the tiles (the pointer moves, the page opens): they play for a while. */
export function wake(ms = 6000) { awake = performance.now() + ms; tick(); }
function tick() {
  if (going) return;
  going = requestAnimationFrame((now) => {
    going = 0;
    let more = false;
    const play = now < awake && !calm();
    const due = now - last > 32;
    if (due) last = now;
    for (const c of shown) {
      if (!c.isConnected) { shown.delete(c); continue; }
      if (!c.offsetParent) continue;
      const on = c._live || (c._on && c._on());
      if ((on && !calm()) || play) more = true;
      else if (!still && !c._new) continue;
      if (!due && !c._new && !still) continue;
      c._new = false;
      if (c._draw) {
        const got = size(c);
        if (got) c._draw(...got, (on || play) && !calm() ? now / 1000 : 0.8, inks());
        continue;
      }
      if (c._live) { paintLive(c, c._live(), c._moving); if (calm()) more = true; continue; }
      const secs = c._path ? 4 : c._wave ? 2 : ((pictures || {})[c._fx] || {}).secs || 2;
      // (a still one: a moment that shows its form, not its start)
      const f = (on || play) && !calm() ? ((now / 1000 / secs) % 1) * 32 : 5;
      if (c._path) paintPath(c, c._path, f); else if (c._wave) paintWave(c, c._wave, f); else paintShape(c, c._fx, f);
    }
    if (due) still = play;                  // (one last frame, standing still, when they stop)
    if (more || still) tick();
  });
}

function canvas(cls) {
  const c = document.createElement("canvas");
  c.className = cls;
  c.setAttribute("aria-hidden", "true");
  c._new = true;
  shown.add(c);
  requestAnimationFrame(() => tick());
  return c;
}
/** An effect's picture for its tile; `on()`: it runs now. */
export function fxPicture(name, on) {
  load();
  const c = canvas("fxpic");
  if (name.startsWith("wave:")) c._wave = name.slice(5); else c._fx = name;
  c._on = on;
  return c;
}
/** A picture drawn by `draw(g, width, height, seconds, inks)`, moving like the
 *  others: among the tiles, or while `on()`. */
export function drawnPicture(draw, on, cls = "fxpic") {
  const c = canvas(cls);
  c._draw = draw;
  c._on = on;
  return c;
}
/** A path you drew. */
export function pathPicture(sh, on) {
  const c = canvas("fxpic");
  c._path = sh;
  c._on = on;
  return c;
}
/** The real lights of a running effect, live. */
export function livePicture(heads, moving) {
  const c = canvas("fxpic live");
  c._live = heads;
  c._moving = moving;
  return c;
}
