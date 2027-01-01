// Matching the lights to the real room: the picture and the arrows, the same
// on the desk (matchroom.js) and on a phone on the floor (remote/match.js).
// Seen from above, the stage at the top, as you stand facing it.
const NS = "http://www.w3.org/2000/svg";
const s = (tag, attrs = {}, ...kids) => {
  const el = document.createElementNS(NS, tag);
  for (const [k, v] of Object.entries(attrs)) if (v !== null && v !== undefined) el.setAttribute(k, v);
  el.append(...kids.filter((k) => k !== null && k !== undefined));
  return el;
};
const m1 = (v) => `${(Math.round(v * 10) / 10).toFixed(1)} m`;

/** How a mark is measured, in words. */
export const markWords = (m) => `${m1(m.side_m)} from the ${m.side} · ${m1(m.deep_m)} from the ${m.deep}`;

/** How close a matched light comes, in words. */
export const offWords = (off) => (off === null || off === undefined ? "" : off < 0.03 ? "spot on" : off < 0.995 ? `within ${Math.max(1, Math.round(off * 100))} cm` : `${off.toFixed(1)} m off`);

function box(venue, heads, marks) {
  const r = (venue && venue.room) || {};
  if (+r.width && +r.depth) return { x0: (+r.cx || 0) - r.width / 2, x1: (+r.cx || 0) + r.width / 2, z0: +r.back || 0, z1: (+r.back || 0) + +r.depth, drawn: true };
  const xs = [...heads.map((h) => +h.x || 0), ...marks.map((m) => m.x)], zs = [...heads.map((h) => +h.z || 0), ...marks.map((m) => m.z)];
  return { x0: Math.min(-3, ...xs) - 1.5, x1: Math.max(3, ...xs) + 1.5, z0: Math.min(0, ...zs) - 1, z1: Math.max(6, ...zs) + 2 };
}

/**
 * The room from above.  {el, draw({venue, patch, m})}.  What a finger or the
 * mouse does on it: `onMark(i, x, z, done)` a mark dragged, `onDrag(dx, dz)`
 * the beam pulled along (metres), `onSpot(x, z)` a place picked.
 */
export function matchPlan({ onMark, onDrag, onSpot }) {
  const svg = s("svg", { class: "mp", role: "img", "aria-label": "The room from above" });
  const el = document.createElement("div");
  el.className = "mp-box";
  el.append(svg);
  let last = null, view = null, held = null, picked = 0;
  const draw = (data) => {
    last = data || last;
    const w = el.clientWidth, hh = el.clientHeight;
    if (!last || !last.m || !w || !hh) return;
    const { venue, patch, m } = last;
    const mine = new Set(m.heads.map((h) => h.n)), heads = patch.filter((h) => mine.has(h.head_no));
    const b = box(venue, heads, m.marks), pad = Math.min(30, Math.max(10, Math.min(w, hh) * 0.05));
    const k = Math.min((w - pad * 2) / (b.x1 - b.x0), (hh - pad * 2) / (b.z1 - b.z0));
    const X = (x) => w / 2 + (x - (b.x0 + b.x1) / 2) * k, Z = (z) => hh / 2 + (z - (b.z0 + b.z1) / 2) * k;
    const u = Math.max(0.72, Math.min(1, k / 26));       // (a small picture: smaller signs, never a smaller target)
    view = { x: (px) => (px - w / 2) / k + (b.x0 + b.x1) / 2, z: (py) => (py - hh / 2) / k + (b.z0 + b.z1) / 2, X, Z };
    svg.setAttribute("viewBox", `0 0 ${w} ${hh}`);
    const out = [], v = venue || {};
    const poly = (pts, cls) => s("polygon", { points: pts.map((p) => `${X(p[0])},${Z(p[1])}`).join(" "), class: cls });
    const rect = (x0, z0, x1, z1, cls) => poly([[x0, z0], [x1, z0], [x1, z1], [x0, z1]], cls);
    const outline = ((v.room || {}).outline || []).filter((p) => Array.isArray(p) && p.length >= 2);
    out.push(outline.length > 2 ? poly(outline, "mp-room") : rect(b.x0, b.z0, b.x1, b.z1, "mp-room"));
    if (outline.length < 3) {                       // a line for each metre: measuring by eye
      let d = "";
      for (let x = b.x0 + 1; x < b.x1 - 0.05; x += 1) d += `M${X(x)} ${Z(b.z0)}V${Z(b.z1)}`;
      for (let z = b.z0 + 1; z < b.z1 - 0.05; z += 1) d += `M${X(b.x0)} ${Z(z)}H${X(b.x1)}`;
      out.push(s("path", { d, class: "mp-grid" }));
    }
    const floor = (v.zones || []).find((z) => z.kind === "dancefloor" && (z.points || []).length > 2);
    if (floor) out.push(poly(floor.points, "mp-floor"));
    const st = v.stage;
    if (st) {
      out.push(rect(st.x - st.width / 2, st.z, st.x + st.width / 2, +st.z + +st.depth, "mp-stage"));
      if (st.depth * k > 26 && !(v.objects || []).some((o) => Math.abs(o.x - st.x) < 1 && o.z > st.z && o.z < +st.z + +st.depth)) out.push(s("text", { x: X(st.x), y: Z(+st.z + st.depth / 2) + 4, class: "mp-word" }, "Stage"));
    } else if (u > 0.7) out.push(s("text", { x: X((b.x0 + b.x1) / 2), y: Z(b.z0) - 10, class: "mp-word" }, "Stage end"));
    for (const o of v.objects || []) {
      if (!(+o.w > 0.25 && +o.d > 0.15) || o.kind === "mark" || +o.y > 2.2) continue;
      if (o.x < b.x0 || o.x > b.x1 || o.z < b.z0 || o.z > b.z1) continue;       // (outside, or in the next room)
      out.push(s("rect", { x: -o.w * k / 2, y: -o.d * k / 2, width: o.w * k, height: o.d * k, rx: 2, class: "mp-thing",
        transform: `translate(${X(+o.x)} ${Z(+o.z)}) rotate(${-(+o.rot || 0)})` }));
    }
    for (const r of v.rigging || []) {
      if (Math.hypot(r.b[0] - r.a[0], r.b[2] - r.a[2]) < 0.2) continue;
      out.push(s("line", { x1: X(r.a[0]), y1: Z(r.a[2]), x2: X(r.b[0]), y2: Z(r.b[2]), class: "mp-truss", "stroke-width": Math.max(3, (+r.size || 0.3) * k) }));
    }
    const at = (h) => [X(+h.x || 0), Z(+h.z || 0)];
    const by = new Map(m.heads.map((h) => [h.n, h]));
    // the beams: the light at its mark, or all of them at the spot
    const beam = (h, x, z, cls) => {
      const [lx, ly] = at(h), dx = x - lx, dy = z - ly, n = Math.hypot(dx, dy) || 1, r = Math.max(9 * u, 0.42 * k);
      out.push(s("polygon", { points: `${lx},${ly} ${x - dy / n * r},${z + dx / n * r} ${x + dy / n * r},${z - dx / n * r}`, class: "mp-beam " + cls }));
    };
    const to = m.step === "aim" ? m.aim : m.step === "check" ? m.spot : null;
    if (to) {
      const lit = m.step === "aim" ? heads.filter((h) => h.head_no === m.head) : heads.filter((h) => by.get(h.head_no).off !== null && by.get(h.head_no).off !== undefined);
      for (const h of lit) beam(h, X(to[0]), Z(to[1]), m.step === "aim" ? "one" : "all");
      if (lit.length) out.push(s("circle", { cx: X(to[0]), cy: Z(to[1]), r: Math.max(9 * u, 0.42 * k), class: "mp-pool" }));
    }
    for (const h of heads) {
      const it = by.get(h.head_no), [x, y] = at(h), now = m.step === "aim" && h.head_no === m.head;
      out.push(s("circle", { cx: x, cy: y, r: (now ? 7 : 4.5) * u, class: "mp-light" + (now ? " now" : it.off !== null && it.off !== undefined ? " done" : "") }));
      if (now) out.push(s("text", { x, y: y - 13, class: "mp-light-no" }, String(h.head_no)));
    }
    // the marks: crosses of tape, numbered; while they are put down, how to measure the one in hand
    const got = m.step === "aim" ? new Set((by.get(m.head) || {}).got || []) : new Set();
    m.marks.forEach((p, i) => {
      const x = X(p.x), y = Z(p.z), on = m.step === "aim" ? i === m.mark : m.step === "marks" && i === picked;
      if (on && m.step === "marks") {
        const wall = p.side === "right wall" ? X(b.x1) : p.side === "left wall" ? X(b.x0) : X(0), edge = Z(p.z - p.deep_m);
        out.push(s("line", { x1: wall, y1: y, x2: x, y2: y, class: "mp-dim" }), s("line", { x1: x, y1: edge, x2: x, y2: y, class: "mp-dim" }));
        const tag = (tx, ty, words) => s("g", {}, s("rect", { x: tx - 22, y: ty - 9, width: 44, height: 18, rx: 3, class: "mp-tag" }), s("text", { x: tx, y: ty + 4, class: "mp-tag-txt" }, words));
        if (k > 14) out.push(tag((wall + x) / 2, y, m1(p.side_m)), tag(x, (edge + y) / 2, m1(p.deep_m)));
      }
      const g = s("g", { class: "mp-mark" + (on ? " on" : got.has(i) ? " got" : ""), transform: `translate(${x} ${y})`, "data-mark": i },
        s("circle", { r: 20, class: "mp-hit" }), s("g", { transform: `scale(${u})` }, s("path", { d: "M-7 -7 7 7M7 -7-7 7" }),
          s("circle", { cx: 15, cy: -13, r: 9 }), s("text", { x: 15, y: -9 }, got.has(i) ? "✓" : String(i + 1))));
      out.push(g);
    });
    svg.replaceChildren(...out);
  };
  const point = (e) => { const r = svg.getBoundingClientRect(); return [e.clientX - r.left, e.clientY - r.top]; };
  svg.addEventListener("pointerdown", (e) => {
    if (!last || !view) return;
    const step = last.m.step, mark = e.target.closest("[data-mark]");
    const [px, py] = point(e);
    if (step === "marks" && mark) { picked = +mark.dataset.mark; held = { mark: picked, dx: view.X(last.m.marks[picked].x) - px, dy: view.Z(last.m.marks[picked].z) - py }; draw(); }
    else if (step === "aim") held = { x: px, y: py };
    else if (step === "check") { held = { spot: true }; onSpot(view.x(px), view.z(py)); }
    else return;
    e.preventDefault();
    try { svg.setPointerCapture(e.pointerId); } catch (err) { /* a made-up pointer */ }
  });
  svg.addEventListener("pointermove", (e) => {
    if (!held) return;
    const [px, py] = point(e);
    if (held.mark !== undefined) {
      const p = last.m.marks[held.mark], snap = (v) => Math.round(v * 10) / 10;
      const b = box(last.venue, [], last.m.marks), x = Math.max(b.x0, Math.min(b.x1, view.x(px + held.dx))), z = Math.max(b.z0, Math.min(b.z1, view.z(py + held.dy)));
      onMark(held.mark, snap(x - b.x0) + b.x0, snap(z - b.z0) + b.z0, false, p);
    } else if (held.spot) onSpot(view.x(px), view.z(py));
    else {
      // (a centimetre for a pixel, whatever the size of the picture: fine enough to land on the cross)
      onDrag((px - held.x) / 100, (py - held.y) / 100);
      held.x = px; held.y = py;
    }
  });
  const up = () => { if (held && held.mark !== undefined) onMark(held.mark, null, null, true); held = null; };
  svg.addEventListener("pointerup", up);
  svg.addEventListener("pointercancel", up);
  if (typeof ResizeObserver !== "undefined") new ResizeObserver(() => draw()).observe(el);
  return { el, draw, pick(i) { picked = i; draw(); }, get picked() { return picked; } };
}

/** Moves gathered up and sent at most ~16 times a second, none lost. */
export function gather(send) {
  let x = 0, z = 0, t = 0, busy = false;
  const flush = async () => {
    t = 0;
    if (busy || (!x && !z)) return;
    const a = x, b = z;
    x = z = 0; busy = true;
    try { await send(a, b); } finally { busy = false; if (x || z) flush(); }
  };
  return (dx, dz) => { x += dx; z += dz; if (!t && !busy) t = setTimeout(flush, 60); };
}

/** Four arrows: a tap is 5 cm, held down the beam sets off and speeds up. */
export function matchPad(move) {
  const el = document.createElement("div");
  el.className = "mp-pad";
  const make = (cls, label, dx, dz, d) => {
    const b = document.createElement("button");
    b.type = "button";
    b.className = "mp-arrow " + cls;
    b.setAttribute("aria-label", label);
    b.title = `${label} (a tap is 5 cm, hold to run)`;
    b.append(s("svg", { viewBox: "0 0 24 24", "aria-hidden": "true" }, s("path", { d })));
    let t = 0, n = 0;
    const go = () => { n += 1; const by = n < 4 ? 0.05 : Math.min(0.4, 0.05 * (n - 2)); move(dx * by, dz * by); t = setTimeout(go, n === 1 ? 350 : 90); };
    const stop = () => { clearTimeout(t); t = 0; n = 0; b.classList.remove("down"); };
    b.addEventListener("pointerdown", (e) => { e.preventDefault(); stop(); b.classList.add("down"); try { b.setPointerCapture(e.pointerId); } catch (err) { /* fine */ } go(); });
    for (const ev of ["pointerup", "pointercancel", "lostpointercapture"]) b.addEventListener(ev, stop);
    b.addEventListener("click", (e) => { if (e.detail === 0) move(dx * 0.05, dz * 0.05); });     // (the keyboard's Enter)
    return b;
  };
  const mid = document.createElement("span");
  mid.className = "mp-mid";
  mid.textContent = "move the real beam";
  el.append(make("up", "Towards the stage", 0, -1, "M5 15l7-7 7 7"), make("left", "Left", -1, 0, "M15 5l-7 7 7 7"), mid,
    make("right", "Right", 1, 0, "M9 5l7 7-7 7"), make("down", "Away from the stage", 0, 1, "M5 9l7 7 7-7"));
  return el;
}
