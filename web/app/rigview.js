// Your rig, live: a strip over Program, Cues, Buttons and Play with every
// light in its place, its real colour, level and beam as they change.  Click
// a light to select it (Shift adds), drag a box round several, double-click
// for all of its kind; the lights not picked step back while you work.  While
// the pointer rests on a cue, a look or a button it shows that instead
// (peek.js).  Drawn on a canvas (rigpic.js), only while something changes.
import { state, on, patch, selected } from "./store.js";
import { select } from "./actions.js";
import { $, h } from "./ui.js";
import { drawLights, drawRoom, rigScene } from "./rigpic.js";
import { addView, now, wake } from "./rigfeed.js";
import { setHeight } from "./rigsize.js";

let box, canvas, ctx, back, scene = null, hover = 0, band = null, tag, dirty = true;

const seen = () => box && !document.hidden && box.offsetParent !== null && box.clientHeight > 10;

// ----------------------------------------------------------- its size
function layout() {
  if (!seen()) return;
  const w = box.clientWidth, hh = box.clientHeight, dpr = Math.min(2, window.devicePixelRatio || 1);
  if (canvas.width !== Math.round(w * dpr) || canvas.height !== Math.round(hh * dpr)) {
    canvas.width = Math.round(w * dpr); canvas.height = Math.round(hh * dpr);
  }
  scene = rigScene(patch(), state.snap && state.snap.venue, w, hh);
  back = back || document.createElement("canvas");
  back.width = canvas.width; back.height = canvas.height;
  const b = back.getContext("2d");
  b.setTransform(dpr, 0, 0, dpr, 0, 0);
  drawRoom(b, scene);
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
}

function draw() {
  if (!scene || dirty) { dirty = false; layout(); if (!scene) return; }
  ctx.save(); ctx.setTransform(1, 0, 0, 1, 0, 0); ctx.drawImage(back, 0, 0); ctx.restore();
  drawLights(ctx, scene, now, { only: state.peek && (state.peek.lights || []).length ? new Set(state.peek.lights) : null });
  marks(new Set(selected()), state.mark && new Set(state.mark));
}

// numbers under the lights, a ring round the picked ones, the box being dragged
// (`keep`: the ones a pick would leave, while the pointer rests on it: the others step back)
function marks(sel, keep) {
  const lit = css("--lit"), ink = css("--lit-ink"), dim = css("--text-3");
  const f = Math.max(9, Math.min(12, scene.size * 0.42));
  ctx.textAlign = "center"; ctx.textBaseline = "middle"; ctx.font = `600 ${f}px "Barlow Semi Condensed", sans-serif`;
  for (const o of scene.heads) {
    const picked = sel.has(o.n) && (!keep || keep.has(o.n)), y = o.y + (o.hung ? (o.fam === "mover" ? 1.42 : 0.86) : (o.fam === "mover" ? 0.42 : 0.82)) * o.s, w = f * (0.55 * String(o.n).length + 0.7);
    if (picked) {
      ctx.fillStyle = lit; ctx.beginPath();
      if (ctx.roundRect) ctx.roundRect(o.x - w / 2, y - f * 0.62, w, f * 1.24, 3); else ctx.rect(o.x - w / 2, y - f * 0.62, w, f * 1.24);
      ctx.fill();
      ctx.fillStyle = ink; ctx.fillText(o.n, o.x, y + 0.5);
    } else if (scene.size >= 15 || o.n === hover) {
      ctx.shadowColor = "#000"; ctx.shadowBlur = 3;
      ctx.fillStyle = o.n === hover ? lit : dim; ctx.fillText(o.n, o.x, y + 0.5);
      ctx.shadowBlur = 0;
    }
    if (o.n === hover || (keep && keep.has(o.n))) {
      ctx.strokeStyle = lit; ctx.globalAlpha = 0.7; ctx.lineWidth = 1.2; ctx.beginPath();
      const cy = o.y + (o.fam === "mover" ? (o.hung ? 1 : -1) * o.s * 0.35 : 0);
      ctx.ellipse(o.x, cy, o.s * o.w * 0.62, o.s * (o.fam === "mover" ? 0.85 : 0.6), 0, 0, 7); ctx.stroke(); ctx.globalAlpha = 1;
    }
  }
  if (band && band.x1 !== undefined) {
    ctx.strokeStyle = lit; ctx.lineWidth = 1; ctx.setLineDash([4, 3]);
    ctx.strokeRect(Math.min(band.x0, band.x1) + 0.5, Math.min(band.y0, band.y1) + 0.5, Math.abs(band.x1 - band.x0), Math.abs(band.y1 - band.y0));
    ctx.setLineDash([]);
  }
}
const colours = {};
const css = (name) => colours[name] || (colours[name] = getComputedStyle(document.documentElement).getPropertyValue(name).trim() || "#fff");

// ------------------------------------------------------------- the hand
const middle = (o) => [o.x, o.y + (o.fam === "mover" ? (o.hung ? 1 : -1) * o.s * 0.35 : 0)];
function under(x, y) {
  let best = null, d0 = 1e9;
  for (const o of (scene && scene.heads) || []) {
    const [cx, cy] = middle(o), dx = Math.abs(x - cx) / Math.max(11, o.s * o.w * 0.62), dy = Math.abs(y - cy) / Math.max(13, o.s * 0.95), d = Math.hypot(dx, dy);
    if (d < 1.15 && d < d0) { d0 = d; best = o; }
  }
  return best;
}
const spot = (e) => { const r = canvas.getBoundingClientRect(); return [e.clientX - r.left, e.clientY - r.top]; };

function paintTag() {
  const pk = state.peek, o = hover && scene && scene.by.get(hover);
  tag.classList.toggle("peek", !!pk);
  box.classList.toggle("peeking", !!pk);
  if (pk) tag.replaceChildren(h("b", pk.name || "Preview"), h("span", "preview · the lights don't change"));
  else if (o) {
    const l = now.get(o.n), lvl = l ? Math.round((l.level || 0) * 100) : 0;
    tag.replaceChildren(h("b", `${o.n} ${o.hd.name || ""}`), h("span", lvl ? `${lvl}%` : "off"));
  } else {
    // (Program's side panel says it already)
    const n = document.body.dataset.page === "program" ? 0 : selected().length;
    tag.replaceChildren(...(n ? [h("b", `${n} selected`)] : []));
  }
  tag.hidden = !tag.childElementCount;
}

function wireHand() {
  canvas.addEventListener("pointermove", (e) => {
    const [x, y] = spot(e);
    if (band) {
      if (band.x1 !== undefined || Math.hypot(x - band.x0, y - band.y0) > 5) { band.x1 = x; band.y1 = y; wake(); }
      return;
    }
    const o = under(x, y), n = o ? o.n : 0;
    if (n !== hover) { hover = n; canvas.style.cursor = n ? "pointer" : ""; paintTag(); wake(); }
  });
  canvas.addEventListener("pointerleave", () => { if (!band) { hover = 0; paintTag(); wake(); } });
  canvas.addEventListener("pointerdown", (e) => {
    if (e.button) return;
    const [x, y] = spot(e);
    band = { x0: x, y0: y, add: e.shiftKey || e.ctrlKey || e.metaKey, hit: under(x, y) };
    try { canvas.setPointerCapture(e.pointerId); } catch (err) { /* gone already */ }
  });
  canvas.addEventListener("pointerup", () => {
    const b = band;
    band = null;
    if (!b || !scene) return;
    const cur = selected();
    if (b.x1 !== undefined) {
      const [lx, hx, ly, hy] = [Math.min(b.x0, b.x1), Math.max(b.x0, b.x1), Math.min(b.y0, b.y1), Math.max(b.y0, b.y1)];
      const inside = scene.heads.filter((o) => { const [cx, cy] = middle(o); return cx >= lx && cx <= hx && cy >= ly && cy <= hy; }).map((o) => o.n);
      if (inside.length || !b.add) select(b.add ? [...cur, ...inside] : inside);
    } else if (b.hit) {
      const n = b.hit.n;
      select(b.add ? (cur.includes(n) ? cur.filter((x) => x !== n) : [...cur, n]) : cur.length === 1 && cur[0] === n ? [] : [n]);
    } else if (!b.add && cur.length) select([]);
    wake();
  });
  canvas.addEventListener("pointercancel", () => { band = null; wake(); });
  canvas.addEventListener("dblclick", (e) => {
    const o = under(...spot(e));
    if (o) select(patch().filter((x) => x.model === o.hd.model && x.manufacturer === o.hd.manufacturer).map((x) => x.head_no));
  });
}

/** The strip, over the page. */
export function initRigView() {
  box = $("#rig");
  if (!box) return;
  canvas = h("canvas.rig-pic", { role: "img", "aria-label": "Your lights, live. Click a light to select it, drag a box round several" });
  ctx = canvas.getContext("2d");
  tag = h("div.rig-tag", { hidden: true });
  box.prepend(canvas, tag);
  wireHand();
  addView({ seen, draw });
  setHeight(box, () => { dirty = true; wake(); });
  if (window.ResizeObserver) new ResizeObserver(() => { dirty = true; wake(); }).observe(box);
  let sig = "";
  on("snapshot", (s) => {
    const k = JSON.stringify([s.patch_rev, s.venue]);
    const none = !(s.patch || []).length;
    document.body.classList.toggle("no-rig", none);
    if (k !== sig) { sig = k; dirty = true; }
    for (const k2 of Object.keys(colours)) delete colours[k2];
    paintTag(); wake();
  });
  on("selection", () => { paintTag(); wake(); });
  on("peek", () => { paintTag(); wake(); });
  on("page", () => { dirty = true; setTimeout(wake, 0); });
  if (document.fonts && document.fonts.ready) document.fonts.ready.then(wake);
  box.rigState = () => ({ scene, now });              // (the checks look here)
}
