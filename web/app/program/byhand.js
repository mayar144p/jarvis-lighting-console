// Pan and tilt by hand (the Position tab): a square of the lights' own travel,
// in their degrees, every selected light a dot in its colour where it points
// this moment.  Press anywhere: all of them go there.  Drag a dot: they all
// move along, keeping their shape.  Beside it pan and tilt as numbers, a
// step at a time (the desk's range settings use those alone).
import { run } from "../core/actions.js";
import { state, on, selectionHeads } from "../core/store.js";
import { cssVar, h, throttle } from "../core/ui.js";
import { icon } from "../core/icons.js";
import { addView, now, wake } from "../rig/rigfeed.js";

const AXES = [["pan", "Pan", "left", "right"], ["tilt", "Tilt", "down", "up"]];
const EDGE = { l: 42, r: 12, t: 12, b: 24 };          // the rulers round the square
let info = null, asked = "";                          // which axes, their degrees, what they can all reach (pad_info)
let step = 5;                                         // degrees a press of an arrow moves
let pad = null, cv = null, drag = null, area = null;

const lights = () => selectionHeads().filter((x) => (x.map || []).includes("pan") || (x.map || []).includes("tilt"));
// their travel in degrees; a light whose file doesn't say: in percent of it
const known = (a) => (info && info.deg[a]) || null;
const range = (a) => known(a) || [0, 100];
const sign = (a) => (known(a) ? "°" : "%");
const reach = (a) => (info && info.reach[a]) || [0, 1];
const has = (a) => !info || info[a];
const clamp = (x, [a, b]) => Math.max(a, Math.min(b, x));

async function ask() {
  const nums = lights().map((x) => x.head_no), s = state.snap || {};
  const k = JSON.stringify([nums, s.patch_rev, s.floor_lock, lights().map((x) => x.limits || null)]);
  if (k === asked) return;
  asked = k;
  const r = nums.length ? await run("pad_info", {}, { silentError: true }) : null;
  if (k !== asked) return;
  info = r && r.ok && r.heads.length ? r : null;
  if (pad) { pad.classList.toggle("no-pan", !!info && !info.pan); pad.classList.toggle("no-tilt", !!info && !info.tilt); }
  for (const el of document.querySelectorAll(".ph-steps button")) el.textContent = (el.dataset.step === "5" ? "5" : "½") + sign(has("pan") ? "pan" : "tilt");
  for (const el of document.querySelectorAll(".ph-ax[data-axis]")) el.hidden = !has(el.dataset.axis);
  read();
  wake();
}

/** The square itself, the same one every time it is asked for. */
export function handPad() {
  if (pad) return pad;
  cv = h("canvas", { "aria-hidden": "true" });
  pad = h("div.pad", { id: "pad", tabindex: 0, role: "application", "aria-label": "Pan and tilt of the selected lights. The arrow keys move them",
    title: "Press: the lights point there. Drag a dot: they all move along, keeping their shape. The arrow keys move them a step" }, cv);
  addView({ seen: () => !document.hidden && pad.isConnected && pad.offsetParent !== null && pad.clientHeight > 40, draw });
  if (window.ResizeObserver) new ResizeObserver(wake).observe(pad);
  pad.addEventListener("pointerdown", (e) => {
    if (e.button !== 0 || !area || !lights().length) return;
    drag = { dot: lights().length > 1 && !e.shiftKey && dotAt(e), last: at(e) };
    pad.setPointerCapture(e.pointerId);
    pad.classList.add("held");
    if (!drag.dot) to(at(e));
  });
  pad.addEventListener("pointermove", (e) => {
    if (!drag) { pad.classList.toggle("grab", lights().length > 1 && !!area && !!dotAt(e)); return; }
    const p = at(e);
    if (drag.dot) { by(p[0] - drag.last[0], p[1] - drag.last[1]); drag.last = p; } else to(p);
  });
  const end = () => { if (drag && drag.dot) flush(true); drag = null; pad.classList.remove("held"); };
  pad.addEventListener("pointerup", end);
  pad.addEventListener("pointercancel", end);
  pad.addEventListener("keydown", (e) => {
    const k = { ArrowLeft: ["pan", -1], ArrowRight: ["pan", 1], ArrowUp: ["tilt", 1], ArrowDown: ["tilt", -1] }[e.key];
    if (!k || !has(k[0])) return;
    e.preventDefault();
    e.stopPropagation();
    nudge(k[0], k[1] * (e.shiftKey ? 0.1 : 1));
  });
  return pad;
}

function at(e) {
  const r = pad.getBoundingClientRect();
  return [(e.clientX - r.left - area.x) / area.w, 1 - (e.clientY - r.top - area.y) / area.h];
}
function dotAt(e) {
  const p = at(e);
  let best = null, far = 14;
  for (const d of dots()) { const q = Math.hypot((d.x - p[0]) * area.w, (d.y - p[1]) * area.h); if (q < far) { far = q; best = d; } }
  return best;
}

// all of them to one place
const send = throttle((x, y) => run("set_position", { unit: "255", ...(x === null ? {} : { pan: x * 255 }), ...(y === null ? {} : { tilt: y * 255 }) }, { silentError: true }), 60);
const to = ([x, y]) => send(has("pan") ? clamp(x, reach("pan")) : null, has("tilt") ? clamp(y, reach("tilt")) : null);

// all of them by the same amount
const left = { pan: 0, tilt: 0 };
let sent = 0, timer = 0;
function by(x, y) { left.pan += x; left.tilt += y; flush(false); }
function flush(all) {
  clearTimeout(timer);
  const wait = 60 - (performance.now() - sent);
  if (!all && wait > 0) { timer = setTimeout(() => flush(false), wait); return; }
  sent = performance.now();
  for (const [a] of AXES) {
    const v = left[a];
    if (!has(a) || Math.abs(v) < 0.004) { if (all) left[a] = 0; continue; }     // (a light with 256 steps can't move less)
    left[a] = 0;
    run("nudge", { axis: a, step: +v.toFixed(5) }, { silentError: true });
  }
}
const nudge = (a, k) => run("nudge", { axis: a, step: +((k * step) / (range(a)[1] - range(a)[0])).toFixed(6) });

function dots() {
  const out = [];
  for (const x of lights()) {
    const c = now.get(x.head_no), l = state.looks[x.head_no] || {};
    if (!c || (typeof c.pan !== "number" && typeof c.tilt !== "number")) continue;
    out.push({ n: x.head_no, x: has("pan") && typeof c.pan === "number" ? c.pan : 0.5, y: has("tilt") && typeof c.tilt === "number" ? c.tilt : 0.5,
      tx: has("pan") && typeof l.pan === "number" ? l.pan : 0.5, ty: has("tilt") && typeof l.tilt === "number" ? l.tilt : 0.5, rgb: c.a > 0.02 ? c.rgb : null });
  }
  return out;
}

// a ruler's marks, as close as they can be read
function marks(a, px) {
  const d = range(a);
  const gap = (known(a) ? [15, 30, 45, 90, 180] : [10, 25, 50]).find((g) => (g / (d[1] - d[0])) * px > 38) || 180, out = [];
  for (let v = Math.ceil(d[0] / gap) * gap; v <= d[1] + 0.01; v += gap) out.push([v, (v - d[0]) / (d[1] - d[0])]);
  return out;
}

function draw() {
  const W = pad.clientWidth, H = pad.clientHeight, dpr = Math.min(2, window.devicePixelRatio || 1);
  if (cv.width !== Math.round(W * dpr) || cv.height !== Math.round(H * dpr)) { cv.width = Math.round(W * dpr); cv.height = Math.round(H * dpr); }
  const ctx = cv.getContext("2d"), c = (n) => cssVar(n);
  const x0 = has("tilt") ? EDGE.l : EDGE.r, y0 = EDGE.t, w = W - x0 - EDGE.r, hh = H - y0 - (has("pan") ? EDGE.b : EDGE.t);
  area = { x: x0, y: y0, w, h: hh };
  const X = (v) => x0 + v * w, Y = (v) => y0 + (1 - v) * hh;
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  ctx.clearRect(0, 0, W, H);
  ctx.fillStyle = c("--base"); ctx.fillRect(x0, y0, w, hh);
  // where these lights can't go: their limits, the dance floor when it is kept to
  const [p0, p1] = reach("pan"), [t0, t1] = reach("tilt");
  if (p0 > 0 || p1 < 1 || t0 > 0 || t1 < 1) {
    ctx.save();
    ctx.beginPath(); ctx.rect(x0, y0, w, hh); ctx.rect(X(p0), Y(t1), (p1 - p0) * w, (t1 - t0) * hh); ctx.clip("evenodd");
    ctx.fillStyle = c("--well"); ctx.fillRect(x0, y0, w, hh);
    ctx.strokeStyle = c("--line"); ctx.lineWidth = 1; ctx.beginPath();
    for (let q = -hh; q < w; q += 9) { ctx.moveTo(x0 + q, y0 + hh); ctx.lineTo(x0 + q + hh, y0); }
    ctx.stroke(); ctx.restore();
  }
  // the lights' own degrees along two sides
  ctx.font = `11px ${c("--font")}`; ctx.fillStyle = c("--text-3"); ctx.lineWidth = 1;
  const line = (v, a) => { ctx.strokeStyle = v === (known(a) ? 0 : 50) ? c("--line-strong") : c("--line"); };
  if (has("pan")) { ctx.textAlign = "center"; for (const [v, f] of marks("pan", w)) { line(v, "pan"); const x = Math.round(X(f)) + 0.5; ctx.beginPath(); ctx.moveTo(x, y0); ctx.lineTo(x, y0 + hh + 4); ctx.stroke(); ctx.fillText(v + sign("pan"), Math.max(x0 + 8, Math.min(W - 16, x)), y0 + hh + 17); } }
  if (has("tilt")) { ctx.textAlign = "right"; for (const [v, f] of marks("tilt", hh)) { line(v, "tilt"); const y = Math.round(Y(f)) + 0.5; ctx.beginPath(); ctx.moveTo(x0 - 4, y); ctx.lineTo(x0 + w, y); ctx.stroke(); ctx.fillText(v + sign("tilt"), x0 - 8, Math.max(y0 + 8, y + 4)); } }
  ctx.strokeStyle = c("--line-strong"); ctx.strokeRect(x0 + 0.5, y0 + 0.5, w - 1, hh - 1);
  const all = dots();
  if (!all.length) {
    ctx.textAlign = "center"; ctx.fillStyle = c("--text-2"); ctx.font = `13px ${c("--font")}`;
    ctx.fillText(lights().length ? "Not told where to point yet: press anywhere" : "Select moving lights", x0 + w / 2, y0 + hh / 2);
    return;
  }
  // where the first one is, carried out to the rulers
  const f = all[0], sel = c("--plot-sel");
  ctx.strokeStyle = sel; ctx.globalAlpha = 0.5; ctx.beginPath();
  if (has("pan")) { ctx.moveTo(X(f.x), y0); ctx.lineTo(X(f.x), y0 + hh); }
  if (has("tilt")) { ctx.moveTo(x0, Y(f.y)); ctx.lineTo(x0 + w, Y(f.y)); }
  ctx.stroke(); ctx.globalAlpha = 1;
  // on its way: a ring where it is going
  for (const d of all) {
    if (Math.hypot((d.x - d.tx) * w, (d.y - d.ty) * hh) < 4) continue;
    ctx.strokeStyle = sel; ctx.globalAlpha = 0.55; ctx.setLineDash([3, 3]);
    ctx.beginPath(); ctx.moveTo(X(d.x), Y(d.y)); ctx.lineTo(X(d.tx), Y(d.ty)); ctx.stroke(); ctx.setLineDash([]);
    ctx.beginPath(); ctx.arc(X(d.tx), Y(d.ty), 6, 0, 7); ctx.stroke(); ctx.globalAlpha = 1;
  }
  for (const d of [...all].reverse()) {
    const x = X(d.x), y = Y(d.y);
    ctx.beginPath(); ctx.arc(x, y, 8, 0, 7); ctx.fillStyle = c("--black"); ctx.fill();
    ctx.beginPath(); ctx.arc(x, y, 6.5, 0, 7); ctx.fillStyle = d.rgb ? `rgb(${d.rgb.map((v) => v | 0).join(",")})` : c("--raised"); ctx.fill();
    ctx.lineWidth = 1.5; ctx.strokeStyle = c("--lit"); ctx.stroke(); ctx.lineWidth = 1;
  }
  // their numbers, one label where several point the same way
  const spots = [];
  for (const d of all) { const s = spots.find((q) => Math.hypot((q.x - d.x) * w, (q.y - d.y) * hh) < 15); if (s) s.n.push(d.n); else spots.push({ x: d.x, y: d.y, n: [d.n] }); }
  ctx.font = `600 11px ${c("--font")}`; ctx.textAlign = "center";
  const taken = [];
  for (const s of spots) {
    const text = s.n.length === 1 ? String(s.n[0]) : s.n.length === lights().length ? `all ${s.n.length}` : s.n.length < 4 ? s.n.join(", ") : `${s.n[0]} and ${s.n.length - 1} more`;
    const tw = ctx.measureText(text).width + 8, x = Math.max(x0 + tw / 2 + 2, Math.min(x0 + w - tw / 2 - 2, X(s.x)));
    // above its dot, clear of the others' (or under it)
    const y = [-19, 19, -35, 35].map((k) => Y(s.y) + k).find((yy) => yy > y0 + 8 && yy < y0 + hh - 8 && !taken.some((t) => Math.abs(t[0] - x) < (t[2] + tw) / 2 + 2 && Math.abs(t[1] - yy) < 16));
    if (y === undefined) continue;
    taken.push([x, y, tw]);
    ctx.fillStyle = c("--lit"); ctx.beginPath(); if (ctx.roundRect) ctx.roundRect(x - tw / 2, y - 7.5, tw, 15, 3); else ctx.rect(x - tw / 2, y - 7.5, tw, 15); ctx.fill();
    ctx.fillStyle = c("--base"); ctx.fillText(text, x, y + 4);
  }
}

// ------------------------------------------------------------ the numbers
const degreesNow = (a) => {
  const r = range(a), vals = lights().map((x) => state.looks[x.head_no]).filter((l) => l && typeof l[a] === "number").map((l) => {
    const d = (known(a) && l.deg && l.deg[a]) || r;
    return d[0] + l[a] * (d[1] - d[0]);
  });
  return vals.length ? { v: vals[0], same: vals.every((v) => Math.abs(v - vals[0]) < 0.6) } : null;
};
const say = (v) => String(Math.round(v * 10) / 10).replace(/^-0$/, "0");

function read() {
  for (const box of document.querySelectorAll(".ph-num")) {
    if (box === document.activeElement) continue;
    const q = degreesNow(box.dataset.axis), t = q && q.same ? say(q.v) : "";
    if (box.value !== t) box.value = t;
    box.placeholder = q ? "mixed" : "–";
    box.nextSibling.textContent = q && q.same ? sign(box.dataset.axis) : "";
  }
}

/** Pan and tilt as numbers with a step either way.  `ids`: these are the
 *  Position tab's own (what a tour or the help points at). */
export function axisRows({ ids = false } = {}) {
  const held = (a, k) => {
    // held down: on and on
    let t = 0;
    const stop = () => { clearTimeout(t); clearInterval(t); t = 0; };
    return { onpointerdown: (e) => { if (e.button) return; nudge(a, k); t = setTimeout(() => { t = setInterval(() => nudge(a, k), 90); }, 380); },
      onpointerup: stop, onpointerleave: stop, onpointercancel: stop, onclick: (e) => { if (!e.detail) nudge(a, k); } };
  };
  const rows = AXES.map(([a, label, less, more]) => h("div.ph-ax", { dataset: { axis: a }, hidden: !has(a) }, h("span.k", label),
    h("span.ph-step",
      h("button.btn", { type: "button", title: `${label} ${less} (hold: on and on)`, "aria-label": `${label} ${less}`, ...held(a, -1) }, icon(a === "pan" ? "prev" : "caret")),
      h("input.ph-num", { type: "text", inputmode: "decimal", dataset: { axis: a }, ...(ids ? { id: "aim-" + a } : {}), "aria-label": `${label} in degrees`, title: `${label} in degrees: type one and press Enter`,
        onfocus: (e) => e.target.select(),
        onblur: () => read(),
        onkeydown: (e) => {
          e.stopPropagation();
          if (e.key === "Escape") { e.target.blur(); return; }
          if (e.key !== "Enter") return;
          const v = parseFloat(e.target.value.replace(",", "."));
          if (Number.isFinite(v)) run("set_position", known(a) ? { unit: "degree", [a]: v } : { unit: "255", [a]: Math.max(0, Math.min(255, v * 2.55)) }, { toast: true });
          e.target.blur();
        } }), h("i", "°"),
      h("button.btn", { type: "button", title: `${label} ${more} (hold: on and on)`, "aria-label": `${label} ${more}`, ...held(a, 1) }, icon(a === "pan" ? "next" : "up")))));
  const steps = h("span.seg", { role: "group", "aria-label": "How far a press moves them" }, ...[[5, "5°"], [0.5, "½°"]].map(([v, l]) => h("button", { type: "button", dataset: { step: v }, class: step === v ? "on" : "", "aria-pressed": String(step === v),
    title: v === 5 ? "Bigger steps" : "Small steps, for exact focus", onclick: (e) => { step = v; for (const b of e.currentTarget.parentNode.children) { const mine = b === e.currentTarget; b.classList.toggle("on", mine); b.setAttribute("aria-pressed", String(mine)); } } }, l)));
  queueMicrotask(() => { asked = ""; ask(); read(); });
  return h("div.ph-rows", ...rows, h("div.ph-ax.ph-steps", h("span.k", "Step"), steps));
}

on("selection", ask);
on("snapshot", ask);
on("looks", read);
