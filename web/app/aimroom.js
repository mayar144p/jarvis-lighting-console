// The room to aim on (the Position tab): your own room photographed from the
// audience, the DJ or above (web/js/stage/roomphoto.js), with the beams the
// lights have this moment drawn on it.  Press anywhere - the floor, a wall,
// the stage - and the selected lights point there; drag and they follow.
// Each has a ring where it lands: drag a ring and they all move along,
// keeping their shape.
import { state, on, patch, selectionHeads } from "./store.js";
import { addView, now, wake } from "./rigfeed.js";
import { beam, landing as landingIn, rgba } from "./roombeam.js";
import { cssVar, h } from "./ui.js";
import { icon } from "./icons.js";

// `photo`: the picture as it is on screen now (at, pick), `taken`: the one it
// is made from (it may still be the one from before the last zoom), `whole`:
// the one that shows all of it, for the small pictures
let photo = null, taken = null, whole = null, zoom = { k: 1, x: 0.5, y: 0.5 }, zoomKeys = null;
let want = "", taking = false, broken = false;
let box = null, cv = null, note = null, hooks = null, drag = null;
let aims = new Map();                             // where a ring was put, until the light is there: head -> {at, until}

/** Can the room be photographed here (a browser with 3D)? */
export const roomWorks = () => !broken;

const canAim = () => selectionHeads().filter((x) => (x.map || []).includes("pan") || (x.map || []).includes("tilt"));

/** The picture, the same one every time it is asked for.  `o`: {view(),
 *  turn(), booth(), aim(point, final), aimEach({head: [x, y, z]}, final),
 *  tap(point) -> true when the press was for something else, failed()} */
export function aimRoom(o) {
  hooks = o;
  if (!box) make();
  retake();
  return box;
}

function make() {
  cv = h("canvas.ar-pic", { role: "img", "aria-label": "Your room. Press a spot and the selected lights point there" });
  note = h("div.ar-note", h("span.spin"), "Taking a picture of your room…");
  zoomKeys = h("div.ar-zoom", { role: "group", "aria-label": "Closer or further" },
    h("button.btn", { type: "button", title: "Closer (the mouse wheel too)", "aria-label": "Closer", onclick: () => zoomBy(1.5) }, "+"),
    h("button.btn", { type: "button", title: "Further away", "aria-label": "Further away", onclick: () => zoomBy(1 / 1.5) }, "−"),
    h("button.btn", { type: "button", title: "The whole rig again", "aria-label": "The whole rig again", onclick: () => zoomTo({ k: 1, x: 0.5, y: 0.5 }) }, icon("fit")));
  box = h("div.ar", { tabindex: 0 }, cv, note, zoomKeys);
  addView({ seen: () => !document.hidden && box.isConnected && box.offsetParent !== null && box.clientHeight > 40, draw });
  if (window.ResizeObserver) new ResizeObserver(() => { retake(); wake(); }).observe(box);
  on("snapshot", () => { if (box.isConnected) retake(); });
  on("selection", wake);
  const at = (e) => { const r = cv.getBoundingClientRect(); return [(e.clientX - r.left) / r.width, (e.clientY - r.top) / r.height]; };
  // the wheel comes closer to where the pointer is; the right or middle button
  // (or two fingers) moves the picture
  cv.addEventListener("wheel", (e) => { if (!photo) return; e.preventDefault(); zoomBy(Math.exp(-Math.max(-120, Math.min(120, e.deltaY)) * 0.0024), at(e)); }, { passive: false });
  cv.addEventListener("contextmenu", (e) => e.preventDefault());
  const fingers = new Map();
  let two = null, pan = null;
  cv.addEventListener("pointerdown", (e) => {
    if (e.pointerType === "touch") {
      fingers.set(e.pointerId, at(e));
      if (fingers.size === 2) {
        const [p, q] = [...fingers.values()];
        if (drag && drag.last) go(drag.last, true);
        drag = null;
        two = { d: Math.hypot(p[0] - q[0], p[1] - q[1]), mid: [(p[0] + q[0]) / 2, (p[1] + q[1]) / 2] };
      }
      if (two) return;
    }
    if (e.button === 1 || e.button === 2) { e.preventDefault(); pan = at(e); cv.setPointerCapture(e.pointerId); return; }
    if (e.button !== 0 || !photo) return;
    const [px, py] = at(e), p = photo.pick(px, py);
    if (p && hooks.tap(p)) return;
    const lights = canAim();
    if (!lights.length) { hooks.none(); return; }
    const ring = lights.length > 1 && !e.shiftKey ? ringAt(e) : null;
    if (!p && !ring) return;
    drag = { ring, from: p, spots: ring ? new Map(rings().map((x) => [x.n, x.at])) : null, last: null };
    cv.setPointerCapture(e.pointerId);
    if (!ring) go(p, false);
  });
  cv.addEventListener("pointermove", (e) => {
    if (fingers.has(e.pointerId)) fingers.set(e.pointerId, at(e));
    if (two) {
      if (fingers.size < 2) return;
      const [p, q] = [...fingers.values()], d = Math.hypot(p[0] - q[0], p[1] - q[1]), mid = [(p[0] + q[0]) / 2, (p[1] + q[1]) / 2];
      zoomTo({ k: zoom.k, x: zoom.x - (mid[0] - two.mid[0]) / zoom.k, y: zoom.y - (mid[1] - two.mid[1]) / zoom.k });
      zoomBy(d / Math.max(0.02, two.d), mid);
      two = { d, mid };
      return;
    }
    if (pan) { const q = at(e); zoomTo({ k: zoom.k, x: zoom.x - (q[0] - pan[0]) / zoom.k, y: zoom.y - (q[1] - pan[1]) / zoom.k }); pan = q; return; }
    if (!drag) { cv.style.cursor = photo && canAim().length > 1 && ringAt(e) ? "grab" : ""; return; }
    const [px, py] = at(e), p = photo.pick(Math.max(0, Math.min(1, px)), Math.max(0, Math.min(1, py)));
    if (p) go(p, false);
  });
  const up = (e) => { fingers.delete(e.pointerId); if (!fingers.size) two = null; pan = null; if (drag && drag.last) go(drag.last, true); drag = null; };
  cv.addEventListener("pointerup", up);
  cv.addEventListener("pointercancel", up);
  box.addEventListener("keydown", (e) => {
    const k = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] }[e.key];
    if (!k || !photo) return;
    e.preventDefault();
    e.stopPropagation();
    nudgeRoom(k[0], k[1], e.shiftKey);
  });
}

/** Closer or further, keeping the spot under `at` (0..1 of the picture) where it is. */
function zoomBy(f, at = [0.5, 0.5]) {
  const k = Math.max(0.4, Math.min(12, zoom.k * f)), u = at[0] - 0.5, v = at[1] - 0.5;
  zoomTo({ k, x: zoom.x + u / zoom.k - u / k, y: zoom.y + v / zoom.k - v / k });
}
function zoomTo(z) {
  const clamp = (v) => Math.max(-0.2, Math.min(1.2, v));
  zoom = Math.abs(z.k - 1) < 0.02 && Math.hypot(z.x - 0.5, z.y - 0.5) < 0.02 ? { k: 1, x: 0.5, y: 0.5 } : { k: z.k, x: clamp(z.x), y: clamp(z.y) };
  if (taken) photo = asSeen(taken);
  retake();
  wake();
}
// The picture taken, as it is on screen at this zoom (until the sharp one is there)
function asSeen(got) {
  const a = got.zoom, b = zoom;
  if (a.k === b.k && a.x === b.x && a.y === b.y) return Object.assign(got, { on: null });
  const to = (u, v) => [((u - 0.5) / a.k + a.x - b.x) * b.k + 0.5, ((v - 0.5) / a.k + a.y - b.y) * b.k + 0.5];
  const from = (u, v) => [((u - 0.5) / b.k + b.x - a.x) * a.k + 0.5, ((v - 0.5) / b.k + b.y - a.y) * a.k + 0.5];
  return { ...got, on: [...to(0, 0), b.k / a.k], at(p) { const q = got.at(p); return [...to(q[0], q[1]), q[2]]; }, pick: (u, v) => got.pick(...from(u, v)) };
}

/** The spots a little to a side, or further away: as the picture lies. */
export function nudgeRoom(x, y, fine = false) {
  if (!photo) return;
  // the way a metre there lies on the picture, on the floor
  const list = rings(), out = {}, until = performance.now() + 1500;
  if (!list.length) return;
  const m = photo.at(list[0].at), a = photo.pick(m[0] - 0.02, m[1]), b = photo.pick(m[0] + 0.02, m[1]);
  let right = a && b ? [b[0] - a[0], b[2] - a[2]] : [1, 0];
  const n = Math.hypot(...right) || 1, s = fine ? 0.05 : 0.25;
  right = right.map((v) => v / n);
  const dx = (right[0] * x - right[1] * y) * s, dz = (right[1] * x + right[0] * y) * s;
  for (const r of list) { const p = [r.at[0] + dx, r.at[1], r.at[2] + dz].map((v) => +v.toFixed(3)); out[r.n] = p; aims.set(r.n, { at: p, until }); }
  hooks.aimEach(out, true);
  wake();
}

function go(p, final) {
  drag.last = p;
  const until = performance.now() + 1500;
  if (drag.ring) {
    const out = {};
    for (const [n, a] of drag.spots) {
      const q = [a[0] + p[0] - drag.ring.at[0], Math.max(0, a[1] + p[1] - drag.ring.at[1]), a[2] + p[2] - drag.ring.at[2]];
      out[n] = q.map((v) => +v.toFixed(3));
      aims.set(n, { at: q, until });
    }
    hooks.aimEach(out, final);
  } else {
    for (const x of canAim()) aims.set(x.head_no, { at: p, until });
    hooks.aim({ x: p[0], y: p[1], z: p[2] }, final);
  }
  wake();
}

// where each selected light lands (or was just sent)
function rings() {
  const t = performance.now(), out = [];
  if (!photo) return out;
  for (const hd of canAim()) {
    const sent = aims.get(hd.head_no);
    if (sent && sent.until < t) aims.delete(hd.head_no);
    const c = now.get(hd.head_no), at = sent && sent.until >= t ? sent.at : c && landing(hd, c).at;
    if (at) out.push({ n: hd.head_no, at });
  }
  return out;
}
/** Where the selected lights land on the picture, 0..1 (the tests ask). */
export const whereOnPicture = () => rings().map((r) => photo.at(r.at).slice(0, 2));
function ringAt(e) {
  const r = cv.getBoundingClientRect();
  let best = null, far = 16;
  for (const x of rings()) {
    const q = photo.at(x.at), d = Math.hypot(e.clientX - r.left - q[0] * r.width, e.clientY - r.top - q[1] * r.height);
    if (d < far) { far = d; best = x; }
  }
  return best;
}

const landing = (hd, look) => landingIn(photo, hd, look);

// ------------------------------------------------------------ the picture
let retimer = 0;
/** Take the picture again when the room, the view or the size changed. */
export function retake() {
  if (broken || !state.snap || !box) return;
  const w = Math.round(box.clientWidth), hh = Math.round(box.clientHeight);
  if (w < 80 || hh < 60) return;
  const v = state.snap.venue || {}, view = hooks.view(), turn = view === "above" ? hooks.turn() : 0, booth = hooks.booth();
  if (taken && taken.view !== view) zoom = { k: 1, x: 0.5, y: 0.5 };
  const key = JSON.stringify([w, hh, view, turn, zoom, view === "dj" ? booth.front : 0, v.room, v.stage, v.objects, v.rigging, v.zones,
    patch().map((x) => [x.x, x.y, x.z])]);
  if (key === want) return;
  want = key;
  clearTimeout(retimer);
  const z = zoom;
  if (!photo || photo.view !== view) note.hidden = false;
  retimer = setTimeout(async () => {
    if (taking) { want = ""; retake(); return; }
    taking = true;
    try {
      const m = await import("../js/stage/roomphoto.js"), dpr = Math.min(2, window.devicePixelRatio || 1);
      const got = await m.photoRoom(v, patch().filter((x) => typeof x.x === "number"), { w: Math.round(w * dpr), h: Math.round(hh * dpr), view, turn, booth, zoom: z.k === 1 && z.x === 0.5 && z.y === 0.5 ? null : z });
      taken = Object.assign(got, { view });
      if (got.zoom.k === 1 || !whole || whole.view !== view) whole = taken;
      photo = asSeen(taken);
      note.hidden = true;
      for (const t of thumbs) thumb(t);
      wake();
    } catch (e) { broken = true; note.hidden = true; hooks.failed(); }
    taking = false;
  }, photo ? 250 : 0);
}

// ------------------------------------------------------ the small pictures
const thumbs = new Set();
/** A small picture of the room with the selected lights pointing at
 *  `points(lights)`: {head: [x, y, z]}. */
export function roomThumb(points) {
  const el = h("canvas.rig-thumb", { "aria-hidden": "true" }), it = { el, points };
  for (const t of thumbs) if (t.was && !t.el.isConnected) thumbs.delete(t);
  thumbs.add(it);
  if (window.ResizeObserver) new ResizeObserver(() => thumb(it)).observe(el);
  return el;
}

function thumb(it) {
  const { el } = it, w = el.clientWidth, hh = el.clientHeight, dpr = Math.min(2, window.devicePixelRatio || 1);
  if (!w || !hh || !whole) return;
  it.was = true;
  el.width = Math.round(w * dpr); el.height = Math.round(hh * dpr);
  const ctx = el.getContext("2d"), P = whole.canvas;
  // as much of the picture as fits, its middle
  const k = Math.max(el.width / P.width, el.height / P.height), ox = (el.width - P.width * k) / 2, oy = (el.height - P.height * k) * 0.45;
  ctx.drawImage(P, ox, oy, P.width * k, P.height * k);
  ctx.fillStyle = "rgba(8,9,10,.5)"; ctx.fillRect(0, 0, el.width, el.height);
  const px = (p) => { const q = whole.at(p); return [ox + q[0] * P.width * k, oy + q[1] * P.height * k, q[2]]; };
  const lights = canAim(), to = it.points(lights);
  ctx.globalCompositeOperation = "lighter";
  const A = Math.min(0.5, 1.6 / Math.sqrt(lights.length || 1)) * 0.8;
  for (const hd of lights) {
    const p = to[hd.head_no];
    if (!p) continue;
    const a = px([+hd.x || 0, +hd.y || 0, +hd.z || 0]), b = px(p), r = 3.4 * dpr, d = Math.hypot(b[0] - a[0], b[1] - a[1]) || 1;
    const nx = (-(b[1] - a[1]) / d) * r, ny = ((b[0] - a[0]) / d) * r, g = ctx.createLinearGradient(a[0], a[1], b[0], b[1]);
    g.addColorStop(0, `rgba(255,250,238,${A})`); g.addColorStop(1, `rgba(255,250,238,${A * 0.35})`);
    ctx.fillStyle = g;
    ctx.beginPath(); ctx.moveTo(a[0], a[1]); ctx.lineTo(b[0] + nx, b[1] + ny); ctx.lineTo(b[0] - nx, b[1] - ny); ctx.closePath(); ctx.fill();
    const gl = ctx.createRadialGradient(b[0], b[1], 0, b[0], b[1], r * 1.8);
    gl.addColorStop(0, `rgba(255,250,238,${Math.min(1, A * 2.2)})`); gl.addColorStop(1, "rgba(255,250,238,0)");
    ctx.fillStyle = gl; ctx.save(); ctx.translate(b[0], b[1]); ctx.scale(1, 0.6); ctx.translate(-b[0], -b[1]); ctx.beginPath(); ctx.arc(b[0], b[1], r * 1.8, 0, 7); ctx.fill(); ctx.restore();
  }
}


function draw() {
  if (!photo) return;
  const w = cv.clientWidth, hh = cv.clientHeight, dpr = Math.min(2, window.devicePixelRatio || 1);
  if (cv.width !== Math.round(w * dpr) || cv.height !== Math.round(hh * dpr)) { cv.width = Math.round(w * dpr); cv.height = Math.round(hh * dpr); }
  const ctx = cv.getContext("2d");
  ctx.setTransform(1, 0, 0, 1, 0, 0);
  ctx.globalCompositeOperation = "source-over";
  if (photo.on) {
    const [x, y, k] = photo.on;
    ctx.fillStyle = "#0d0e10"; ctx.fillRect(0, 0, cv.width, cv.height);
    ctx.drawImage(photo.canvas, x * cv.width, y * cv.height, k * cv.width, k * cv.height);
  } else ctx.drawImage(photo.canvas, 0, 0, cv.width, cv.height);
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  // the house lights go down as the beams come up
  ctx.fillStyle = "rgba(8,9,10,.34)"; ctx.fillRect(0, 0, w, hh);
  const px = (p) => { const q = photo.at(p); return [q[0] * w, q[1] * hh, q[2]]; };
  const sel = new Set(canAim().map((x) => x.head_no)), selAny = new Set(selectionHeads().map((x) => x.head_no));
  ctx.globalCompositeOperation = "screen";                  // (light on light, never past white)
  // (many beams on one spot share what one alone would show: a full rig on the
  // dance floor is bright, never a white hole in the picture)
  const lit = patch().filter((hd) => { const c = now.get(hd.head_no); return c && c.a > 0.01 && typeof hd.x === "number" && !/^(confetti|spark|flame|co2|fog|atmos|bubble|sfx|laser)$/.test((hd.body || {}).type || ""); });
  const many = lit.reduce((n, hd) => n + (sel.size && !selAny.has(hd.head_no) ? 0.12 : 1), 0), share = Math.min(1, 1.5 / Math.sqrt(many || 1));
  for (const hd of lit) beam(photo, ctx, px, hd, now.get(hd.head_no), (sel.size && !selAny.has(hd.head_no) ? 0.35 : 1) * share);
  ctx.globalCompositeOperation = "source-over";
  if (!hooks.setting() && sel.size) zoneNames(ctx, px);
  // the rings of the selected lights, a line from each
  const line = cssVar("--plot-sel") || "#4fd0ee", dark = cssVar("--black") || "#000";
  const list = rings();
  ctx.lineWidth = 1;
  for (const r of list) {
    const hd = patch().find((x) => x.head_no === r.n), a = px([+hd.x || 0, +hd.y || 0, +hd.z || 0]), b = px(r.at);
    ctx.strokeStyle = line; ctx.globalAlpha = 0.45;
    ctx.beginPath(); ctx.moveTo(a[0], a[1]); ctx.lineTo(b[0], b[1]); ctx.stroke();
    ctx.globalAlpha = 1;
  }
  // (rings that would lie over each other are drawn smaller; on the same spot, one ring)
  const at = [];
  for (const r of list) { const b = px(r.at); if (!at.some((o) => Math.hypot(o[0] - b[0], o[1] - b[1]) < 9)) at.push(b); }
  for (const b of at) {
    const gap = Math.min(99, ...at.filter((o) => o !== b).map((o) => Math.hypot(o[0] - b[0], o[1] - b[1])));
    const R = Math.max(3, Math.min(7, gap / 2 - 2));
    if (R < 5) {
      ctx.beginPath(); ctx.arc(b[0], b[1], R + 1.5, 0, 7); ctx.fillStyle = dark; ctx.fill();
      ctx.beginPath(); ctx.arc(b[0], b[1], R, 0, 7); ctx.fillStyle = line; ctx.fill();
      continue;
    }
    ctx.beginPath(); ctx.arc(b[0], b[1], R, 0, 7); ctx.lineWidth = 4; ctx.strokeStyle = dark; ctx.stroke();
    ctx.lineWidth = 2; ctx.strokeStyle = line; ctx.stroke();
    ctx.beginPath(); ctx.arc(b[0], b[1], 1.6, 0, 7); ctx.fillStyle = line; ctx.fill();
  }
  bodies(ctx, px, selAny, sel);
  if (hooks.setting()) djMarks(ctx, px, hooks.booth());
  if ([...aims.values()].some((x) => x.until > performance.now())) setTimeout(wake, 200);
}

// the lights themselves: small, the selected ones brighter, those that move
// with their number
function bodies(ctx, px, sel, move) {
  ctx.textAlign = "center";
  const tags = [];
  for (const hd of patch()) {
    if (typeof hd.x !== "number") continue;
    const q = px([+hd.x || 0, +hd.y || 0, +hd.z || 0]), mine = sel.has(hd.head_no);
    if (q[2] <= 0.1) continue;
    // as big as it is from there, so that a full rig far away isn't one blot
    const m = px([hd.x + 0.5, +hd.y || 0, +hd.z || 0]), o = px([hd.x, (+hd.y || 0) + 0.5, +hd.z || 0]), size = 2 * Math.max(Math.hypot(m[0] - q[0], m[1] - q[1]), Math.hypot(o[0] - q[0], o[1] - q[1]));
    ctx.beginPath(); ctx.arc(q[0], q[1], mine ? Math.max(2.6, Math.min(5, size * 0.13)) : Math.max(1.4, Math.min(3.5, size * 0.1)), 0, 7);
    ctx.fillStyle = "#26282b"; ctx.fill(); ctx.lineWidth = 1.2; ctx.strokeStyle = mine ? "#f1ede2" : "#7a7e85"; ctx.stroke();
    if (move.has(hd.head_no)) tags.push({ n: [hd.head_no], x: q[0], y: q[1], x0: q[0], x1: q[0] });
  }
  numbers(ctx, tags);
}

// 22, 23, 24, 26 -> "22–24, 26"
function ranges(list) {
  const s = [...list].sort((a, b) => a - b), out = [];
  for (const n of s) { const l = out[out.length - 1]; if (l && n === l[1] + 1) l[1] = n; else out.push([n, n]); }
  return out.map(([a, b]) => (a === b ? `${a}` : b === a + 1 ? `${a}, ${b}` : `${a}–${b}`)).join(", ");
}

// Every selected light has its number.  Side by side they don't all fit in
// one row: some go a row or two higher, on a stalk; when that isn't enough
// the nearest ones share a number ("22–30") with a line over them.
function numbers(ctx, tags) {
  ctx.font = `600 11px ${cssVar("--font") || "sans-serif"}`;
  const width = (t) => ctx.measureText(t.text).width + 8, W = cv.clientWidth;
  let list = [];
  for (const t of [...tags].sort((a, b) => a.x - b.x)) {
    // closer than a number is wide, on the same bar: one number for them
    const o = list.find((l) => Math.abs(l.y - t.y) < 5 && t.x - l.x1 < 13);
    if (!o) { list.push({ ...t, text: String(t.n[0]) }); continue; }
    o.n.push(t.n[0]); o.x1 = t.x; o.x = (o.x0 + o.x1) / 2; o.y = Math.min(o.y, t.y); o.text = ranges(o.n);
  }
  for (;;) {
    const taken = [];
    let left = null;
    for (const t of list) {
      const w = width(t), x = Math.max(w / 2 + 2, Math.min(W - w / 2 - 2, t.x));
      // (over its light; under it when that is at the top of the picture)
      const up = (t.y < 24 ? [-19, -35, -51] : [15, 31, 47]).find((u) => t.y - u > 8 && !taken.some((o) => Math.abs(o.x - x) < (o.w + w) / 2 + 2 && Math.abs(o.y - (t.y - u)) < 15));
      if (up === undefined) { left = t; break; }
      taken.push({ x, y: t.y - up, w, t });
    }
    if (!left || list.length < 2) { for (const o of taken) tag(ctx, o); return; }
    // the one that doesn't fit joins its nearest neighbour (one on the same bar, if there is one)
    const near = (a, b) => Math.max(0, Math.max(a.x0, b.x0) - Math.min(a.x1, b.x1)) + Math.abs(a.y - b.y) * 3;
    const to = list.filter((o) => o !== left).sort((a, b) => near(a, left) - near(b, left))[0];
    const n = [...to.n, ...left.n], x0 = Math.min(to.x0, left.x0), x1 = Math.max(to.x1, left.x1);
    const one = { n, text: ranges(n), x0, x1, x: (x0 + x1) / 2, y: Math.min(to.y, left.y) };
    if (width(one) > Math.max(84, x1 - x0 + 30)) one.text = `${n.length} lights`;
    list = [...list.filter((o) => o !== left && o !== to), one].sort((a, b) => a.x - b.x);
  }
}
function tag(ctx, { x, y, w, t }) {
  ctx.strokeStyle = "rgba(241,237,226,.55)"; ctx.lineWidth = 1;
  ctx.beginPath();
  if (t.n.length > 1) { ctx.moveTo(t.x0 - 4, t.y - 8); ctx.lineTo(t.x1 + 4, t.y - 8); }
  if (t.y - y > 20) { ctx.moveTo(x, y + 7); ctx.lineTo(t.x, t.y - (t.n.length > 1 ? 8 : 5)); }
  if (y - t.y > 22) { ctx.moveTo(x, y - 7); ctx.lineTo(t.x, t.y + 6); }
  ctx.stroke();
  ctx.fillStyle = "#f1ede2"; ctx.beginPath(); if (ctx.roundRect) ctx.roundRect(x - w / 2, y - 7, w, 14, 3); else ctx.rect(x - w / 2, y - 7, w, 14); ctx.fill();
  ctx.fillStyle = "#17181a"; ctx.fillText(t.text, x, y + 4);
}

// where the DJ stands and faces and the middle of the room, while they are set
function djMarks(ctx, px, o) {
  const a = (o.front * Math.PI) / 180, fx = Math.sin(a), fz = Math.cos(a), [bx, , bz] = o.booth, c = cssVar("--blind");
  const line = (...pts) => { ctx.beginPath(); pts.map(px).forEach((q, i) => (i ? ctx.lineTo(q[0], q[1]) : ctx.moveTo(q[0], q[1]))); ctx.stroke(); };
  const on = (x, z) => [x, 0.05, z], tip = [bx + fx * 1.8, bz + fz * 1.8];
  const ring = Array.from({ length: 25 }, (_, i) => on(bx + Math.cos((i / 24) * 6.2832) * 0.4, bz + Math.sin((i / 24) * 6.2832) * 0.4));
  for (const [wide, col] of [[5, "rgba(0,0,0,.6)"], [2.2, c]]) {
    ctx.lineWidth = wide; ctx.strokeStyle = col; ctx.lineJoin = "round";
    line(...ring);
    line(on(bx + fx * 0.4, bz + fz * 0.4), on(...tip));
    line(on(tip[0] - fx * 0.4 - fz * 0.28, tip[1] - fz * 0.4 + fx * 0.28), on(...tip), on(tip[0] - fx * 0.4 + fz * 0.28, tip[1] - fz * 0.4 - fx * 0.28));
    line(on(o.centre[0] - 0.4, o.centre[1]), on(o.centre[0] + 0.4, o.centre[1]));
    line(on(o.centre[0], o.centre[1] - 0.4), on(o.centre[0], o.centre[1] + 0.4));
  }
  for (const [text, x, z] of [["The DJ, facing the arrow", bx, bz - 0.4], ["The middle", o.centre[0], o.centre[1] - 0.5]]) {
    const q = px(on(x, z));
    ctx.font = `600 12px ${cssVar("--font") || "sans-serif"}`; ctx.lineWidth = 3; ctx.strokeStyle = "rgba(0,0,0,.7)"; ctx.fillStyle = c;
    ctx.strokeText(text, q[0], q[1] - 8); ctx.fillText(text, q[0], q[1] - 8);
  }
}

// what is where: the zones' names, quietly, on the floor
function zoneNames(ctx, px) {
  ctx.font = `500 11px ${cssVar("--font") || "sans-serif"}`;
  ctx.textAlign = "center";
  const taken = [];
  for (const z of (((state.snap || {}).venue || {}).zones || [])) {
    if (z.kind === "keepout" || !(z.points || []).length) continue;
    const n = z.points.length, q = px([z.points.reduce((a, p) => a + p[0], 0) / n, +z.y || 0, z.points.reduce((a, p) => a + p[1], 0) / n]);
    if (q[2] <= 0.1 || taken.some((t) => Math.hypot(t[0] - q[0], t[1] - q[1]) < 26)) continue;
    taken.push(q);
    ctx.lineWidth = 3; ctx.strokeStyle = "rgba(0,0,0,.55)"; ctx.fillStyle = "rgba(241,237,226,.72)";
    ctx.strokeText(z.name || z.kind, q[0], q[1] + 4); ctx.fillText(z.name || z.kind, q[0], q[1] + 4);
  }
}
