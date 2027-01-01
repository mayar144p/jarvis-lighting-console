// Effects -> Draw a path: a movement of your own, drawn with one stroke on
// the square (where the beam goes, round where the light is aimed - up is
// tilt up) or started from a ready shape.  The lights go round it in order,
// along a smooth curve or straight from point to point, at the movement's
// Size and Speed.
import { run } from "../core/actions.js";
import { patch, selectionHeads, state } from "../core/store.js";
import { h, modal, toast } from "../core/ui.js";
import { deleteSaved } from "./whereused.js";
import { fold } from "../room/itemform.js";
import { icon } from "../core/icons.js";
import { now as live } from "../rig/rigfeed.js";
import { beam } from "../room/roombeam.js";

const SVGNS = "http://www.w3.org/2000/svg";
const PRESETS = {
  Triangle: [[0, 0.9], [0.8, -0.6], [-0.8, -0.6]],
  Square: [[-0.8, 0.8], [0.8, 0.8], [0.8, -0.8], [-0.8, -0.8]],
  Star: [[0, 0.9], [0.25, 0.25], [0.9, 0.2], [0.35, -0.2], [0.55, -0.85], [0, -0.45], [-0.55, -0.85], [-0.35, -0.2], [-0.9, 0.2], [-0.25, 0.25]],
  Wave: [[-0.9, 0], [-0.45, 0.6], [0, 0], [0.45, -0.6], [0.9, 0], [0.45, 0.6], [0, 0], [-0.45, -0.6]],
  "Zig-zag": [[-0.9, -0.6], [-0.45, 0.6], [0, -0.6], [0.45, 0.6], [0.9, -0.6]],
};

export const shapes = () => (state.snap && state.snap.shapes) || [];

function el(tag, attrs = {}) {
  const e = document.createElementNS(SVGNS, tag);
  for (const [k, v] of Object.entries(attrs)) e.setAttribute(k, v);
  return e;
}

// the same curve the desk runs (app/effects/motion.py key_frames), for the preview
function along(pts, t, smooth) {
  const n = pts.length;
  const u = ((t % 1) + 1) % 1 * n;
  const i = Math.floor(u) % n, f = u - Math.floor(u);
  const p1 = pts[i], p2 = pts[(i + 1) % n];
  if (!smooth) return [p1[0] + (p2[0] - p1[0]) * f, p1[1] + (p2[1] - p1[1]) * f];
  const p0 = pts[(i - 1 + n) % n], p3 = pts[(i + 2) % n];
  return [0, 1].map((k) => Math.max(-1, Math.min(1, 0.5 * (2 * p1[k] + (-p0[k] + p2[k]) * f
    + (2 * p0[k] - 5 * p1[k] + 4 * p2[k] - p3[k]) * f * f + (-p0[k] + 3 * p1[k] - 3 * p2[k] + p3[k]) * f * f * f))));
}

// A drawn stroke -> a loop of key points: walk it at an even pace, then
// keep the points where it turns (a straight run needs only its ends)
function fromStroke(raw) {
  let len = 0;
  for (let i = 1; i < raw.length; i++) len += Math.hypot(raw[i][0] - raw[i - 1][0], raw[i][1] - raw[i - 1][1]);
  if (len < 0.3) return null;                                   // a tap, not a path
  const N = 48, even = [raw[0]];
  let want = len / N, acc = 0;
  for (let i = 1; i < raw.length && even.length < N; i++) {
    let [x0, y0] = raw[i - 1];
    const [x1, y1] = raw[i];
    let seg = Math.hypot(x1 - x0, y1 - y0);
    while (acc + seg >= want && even.length < N) {
      const f = (want - acc) / seg;
      x0 += (x1 - x0) * f; y0 += (y1 - y0) * f;
      even.push([x0, y0]);
      seg = Math.hypot(x1 - x0, y1 - y0); acc = 0;
    }
    acc += seg;
  }
  // Douglas-Peucker on the loop: drop points that sit on a straight line
  const keep = new Set([0, even.length - 1]);
  const rdp = (a, b, eps) => {
    let worst = -1, wd = 0;
    const [ax, ay] = even[a], [bx, by] = even[b], L = Math.hypot(bx - ax, by - ay) || 1e-9;
    for (let i = a + 1; i < b; i++) {
      const d = Math.abs((bx - ax) * (ay - even[i][1]) - (ax - even[i][0]) * (by - ay)) / L;
      if (d > wd) { wd = d; worst = i; }
    }
    if (worst >= 0 && wd > eps) { keep.add(worst); rdp(a, worst, eps); rdp(worst, b, eps); }
  };
  rdp(0, even.length - 1, 0.05);
  let pts = [...keep].sort((x, y) => x - y).map((i) => even[i].map((v) => +Math.max(-1, Math.min(1, v)).toFixed(3)));
  // a loop: the end that came back near the start is the start
  const [fx, fy] = pts[0], [lx, ly] = pts[pts.length - 1];
  if (pts.length > 3 && Math.hypot(fx - lx, fy - ly) < 0.2) pts = pts.slice(0, -1);
  if (pts.length > 24) pts = pts.filter((_, i) => i % Math.ceil(pts.length / 24) === 0);
  return pts.length >= 2 ? pts : null;
}

// the curve without the box's edge: where a smooth curve swings out past it
function rawAlong(pts, t) {
  const n = pts.length;
  const u = ((t % 1) + 1) % 1 * n;
  const i = Math.floor(u) % n, f = u - Math.floor(u);
  const p0 = pts[(i - 1 + n) % n], p1 = pts[i], p2 = pts[(i + 1) % n], p3 = pts[(i + 2) % n];
  return [0, 1].map((k) => 0.5 * (2 * p1[k] + (-p0[k] + p2[k]) * f
    + (2 * p0[k] - 5 * p1[k] + 4 * p2[k] - p3[k]) * f * f + (-p0[k] + 3 * p1[k] - 3 * p2[k] + p3[k]) * f * f * f));
}
// how far past the box the path would go (0: it stays inside)
function overshoot(pts, smooth) {
  if (!smooth) return 0;
  let worst = 0;
  for (let i = 0; i < 400; i++) { const [x, y] = rawAlong(pts, i / 400); worst = Math.max(worst, Math.abs(x) - 1, Math.abs(y) - 1); }
  return Math.max(0, worst);
}

const mini = (pts, smooth) => {
  const d = []; for (let i = 0; i <= 60; i++) { const [x, y] = along(pts, i / 60, smooth); d.push(`${i ? "L" : "M"}${x.toFixed(2)},${(-y).toFixed(2)}`); }
  return `<svg viewBox="-1.15 -1.15 2.3 2.3" aria-hidden="true"><path d="${d.join("")}"/></svg>`;
};
const movers = (rows) => rows.filter((x) => typeof x.x === "number" && (x.map || []).includes("pan") && (x.map || []).includes("tilt"));

/** Draw a movement of your own: with one stroke on the board, or from a
 *  ready shape.  The board is the light's movement box, seen from behind the
 *  light: right is pan right, up is tilt up, the middle is where the light is
 *  aimed.  The box is the movement's Size in degrees each way (or, with
 *  Where: a zone, that zone on the floor, seen from above).  Beside it the
 *  room, with the lights that would play it following the path. */
export function openShapeEditor(shape) {
  const s = { name: shape ? shape.name : "", points: shape ? shape.points.map((p) => [...p]) : PRESETS.Triangle.map((p) => [...p]),
    smooth: shape ? shape.smooth !== false : true };
  const k = knobsOf() || {};
  const deg = Math.round(+k.size || 20);                     // degrees each way round the aim
  const loopS = k.speed ? Math.max(0.5, Math.round(10 / k.speed) / 10) : 8;   // seconds a loop
  const zone = k.zone ? String(k.zoneName || "zone") : "";
  const svg = el("svg", { viewBox: "-1.24 -1.24 2.48 2.48", class: "shape-svg", role: "application", "aria-label": "Draw the path here" });
  const toXY = (ev) => {
    const pt = new DOMPoint(ev.clientX, ev.clientY).matrixTransform(svg.getScreenCTM().inverse());
    return [Math.max(-1, Math.min(1, +pt.x.toFixed(3))), Math.max(-1, Math.min(1, +(-pt.y).toFixed(3)))];
  };
  let drag = -1, picked = -1, raf = 0, past = [], before = null;
  const keep = (was = s.points) => { past.push(JSON.stringify([was, s.smooth])); if (past.length > 60) past.shift(); };
  const glow = el("circle", { r: 0.15, class: "shape-glow" }), dot = el("circle", { r: 0.042, class: "shape-dot" });
  const trail = el("polyline", { class: "shape-trail" });
  // the two motors over one loop: how pan and tilt actually move
  const track = (label) => {
    const g = el("svg", { viewBox: "0 -1.15 4 2.3", preserveAspectRatio: "none", class: "shape-track" });
    const line = el("polyline", { class: "shape-track-line" }), cur = el("line", { y1: -1.15, y2: 1.15, class: "shape-track-cur" });
    g.append(el("line", { x1: 0, y1: 0, x2: 4, y2: 0, class: "shape-track-mid" }), line, cur);
    const read = h("output.shape-track-v");
    return { box: h("div.shape-trackrow", h("span.shape-track-k", label), g, read), line, cur, read };
  };
  const panT = track(zone ? "Across" : "Pan"), tiltT = track(zone ? "Back / front" : "Tilt");
  const status = h("div.shape-status", { hidden: true });
  const fmt = (v) => `${v >= 0 ? "+" : "−"}${Math.abs(Math.round(v * deg))}°`;
  const undoKey = h("button.rb-key", { type: "button", title: "Undo the last change", "aria-label": "Undo the last change", onclick: () => { const w = past.pop(); if (w) { [s.points, s.smooth] = JSON.parse(w); picked = -1; paintSmooth(); draw(); } } }, icon("undo"));
  const pointKeys = h("div.rb-pick", { hidden: true }, h("b", "Point"), h("button.btn.small", { type: "button", onclick: () => takeOut(picked) }, "Take it out"));
  const takeOut = (i) => {
    if (i < 0) return;
    if (s.points.length <= 2) { toast("A path needs at least 2 points"); return; }
    keep(); s.points = s.points.filter((_, j) => j !== i); picked = -1; draw();
  };
  const draw = () => {
    const lab = (x, y, text, cls) => { const e = el("text", { x, y, class: "shape-lab " + cls, "font-size": 0.066 }); e.textContent = text; return e; };
    const n = 4, grid = [];
    for (let i = -n; i <= n; i++) if (i) grid.push(el("line", { x1: i / n, y1: -1, x2: i / n, y2: 1, class: "shape-grid" }), el("line", { x1: -1, y1: i / n, x2: 1, y2: i / n, class: "shape-grid" }));
    svg.replaceChildren(...grid, el("rect", { x: -1, y: -1, width: 2, height: 2, rx: 0.02, class: "shape-bg" }),
      el("line", { x1: -1, y1: 0, x2: 1, y2: 0, class: "shape-axis" }), el("line", { x1: 0, y1: -1, x2: 0, y2: 1, class: "shape-axis" }),
      el("circle", { cx: 0, cy: 0, r: 0.035, class: "shape-aim" }),
      lab(0, -1.08, zone ? `Far side of the ${zone}` : `Up ${deg}°`, "t"), lab(0, 1.14, zone ? "Near side" : `Down ${deg}°`, "t"),
      ...(zone ? [] : [lab(-1.09, 0, `Left ${deg}°`, "l"), lab(1.09, 0, `Right ${deg}°`, "r")]));
    const path = [];
    for (let i = 0; i <= 240; i++) { const [x, y] = along(s.points, i / 240, s.smooth); path.push(`${x},${-y}`); }
    svg.append(el("polyline", { points: path.join(" "), class: "shape-path wide" }), el("polyline", { points: path.join(" "), class: "shape-path" }), trail);
    // where it starts and which way it goes
    const [ax, ay] = along(s.points, 0.03, s.smooth), [bx, by] = along(s.points, 0.05, s.smooth), a = Math.atan2(-(by - ay), bx - ax) * 180 / Math.PI;
    svg.append(el("path", { d: "M-0.03,-0.05L0.03,0L-0.03,0.05", transform: `translate(${bx},${-by}) rotate(${a})`, class: "shape-way" }));
    s.points.forEach(([x, y], i) => svg.append(el("circle", { cx: x, cy: -y, r: i === picked ? 0.042 : 0.03, class: "shape-pt" + (i === picked ? " on" : "") })));
    svg.append(glow, dot);
    pointKeys.hidden = picked < 0;
    undoKey.disabled = !past.length;
    // the motors' tracks over one loop
    const pp = [], tp = [];
    for (let i = 0; i <= 200; i++) { const [x, y] = along(s.points, i / 200, s.smooth); pp.push(`${(i / 200) * 4},${-x}`); tp.push(`${(i / 200) * 4},${-y}`); }
    panT.line.setAttribute("points", pp.join(" "));
    tiltT.line.setAttribute("points", tp.join(" "));
    // it swings out of the box: say so, and offer the way out (nothing to say when it is fine)
    const over = overshoot(s.points, s.smooth);
    status.hidden = !(over > 0.01);
    if (over > 0.01) status.replaceChildren(h("span", zone ? "The curve swings out past the edge. The lights stop there." : `The curve swings ${Math.max(1, Math.round(over * deg))}° too far. The lights stop at the edge.`), h("button.btn.small", { type: "button", onclick: () => { keep(); fit(); } }, "Fit it in"));
  };
  // shrink the points round the middle until the curve stays inside
  const fit = () => {
    for (let n = 0; n < 40 && overshoot(s.points, s.smooth) > 0.005; n++) s.points = s.points.map(([x, y]) => [+(x * 0.97).toFixed(3), +(y * 0.97).toFixed(3)]);
    draw();
  };
  // draw the path: press and drag on the board, let go - the stroke becomes
  // a loop of key points (no clicking point by point); a point dragged
  // afterwards fine-tunes it, a tap on the line puts one in
  let stroke = null;
  const ink = el("polyline", { class: "shape-ink" });
  const nearPoint = (p, far) => { let best = -1, bd = far; s.points.forEach((q, i) => { const d = Math.hypot(p[0] - q[0], p[1] - q[1]); if (d < bd) { bd = d; best = i; } }); return best; };
  svg.addEventListener("pointerdown", (ev) => {
    if (ev.button) return;
    const p = toXY(ev);
    svg.setPointerCapture(ev.pointerId);
    drag = nearPoint(p, ev.pointerType === "touch" ? 0.13 : 0.07);
    if (drag >= 0) { picked = drag; before = s.points.map((q) => [...q]); draw(); return; }
    stroke = [p];
    ink.setAttribute("points", "");
    svg.append(ink);
  });
  svg.addEventListener("pointermove", (ev) => {
    if (drag >= 0) { s.points[drag] = toXY(ev); draw(); return; }
    if (!stroke) { svg.style.cursor = nearPoint(toXY(ev), 0.07) >= 0 ? "grab" : ""; return; }
    const p = toXY(ev), q = stroke[stroke.length - 1];
    if (Math.hypot(p[0] - q[0], p[1] - q[1]) < 0.015) return;
    stroke.push(p);
    svg.classList.add("inking");
    ink.setAttribute("points", stroke.map(([x, y]) => `${x},${-y}`).join(" "));
  });
  const up = (ev) => {
    if (drag >= 0) { if (JSON.stringify(before) !== JSON.stringify(s.points)) keep(before); drag = -1; draw(); return; }
    if (!stroke) return;
    const pts = ev.type === "pointerup" ? fromStroke(stroke) : null, at = stroke[0];
    stroke = null;
    svg.classList.remove("inking");
    ink.remove();
    if (pts) { keep(); s.points = pts; picked = -1; draw(); return; }
    // a tap: on the line, a new point there; anywhere else, nothing is picked
    let bt = 0, bd = 0.08;
    for (let i = 0; i < 400; i++) { const [x, y] = along(s.points, i / 400, s.smooth), d = Math.hypot(at[0] - x, at[1] - y); if (d < bd) { bd = d; bt = i / 400; } }
    if (bd < 0.08 && s.points.length < 24) { const i = Math.floor(bt * s.points.length); keep(); s.points = [...s.points.slice(0, i + 1), along(s.points, bt, s.smooth).map((v) => +v.toFixed(3)), ...s.points.slice(i + 1)]; picked = i + 1; } else picked = -1;
    draw();
  };
  svg.addEventListener("pointerup", up);
  svg.addEventListener("pointercancel", up);
  svg.addEventListener("dblclick", (ev) => takeOut(nearPoint(toXY(ev), 0.07)));

  // ------------------------------------------------ the lights that play it
  const chosen = movers(selectionHeads()), rig = chosen.length ? chosen : movers(patch()).slice(0, 12);
  const cv = h("canvas"), says = h("p.muted.small"), roomBox = h("div.shape-room", cv, h("div.ar-note", h("span.spin"), "Taking a picture of your room…"));
  let photo = null;
  const zoneOf = zone ? (((state.snap && state.snap.venue) || {}).zones || []).find((z) => z.kind === k.zone) : null;
  const zb = zoneOf ? { x0: Math.min(...zoneOf.points.map((p) => p[0])), x1: Math.max(...zoneOf.points.map((p) => p[0])), z0: Math.min(...zoneOf.points.map((p) => p[1])), z1: Math.max(...zoneOf.points.map((p) => p[1])) } : null;
  says.textContent = !rig.length ? "" : chosen.length ? `Your ${chosen.length === 1 ? "selected light" : chosen.length + " selected lights"}, as ${chosen.length === 1 ? "it" : "they"} would move. The real ones stay still.` : "No moving lights are selected: these are the first ones of your rig.";
  const take = async () => {
    if (!rig.length || !roomBox.isConnected || !roomBox.clientWidth) { roomBox.hidden = !rig.length; return; }
    try {
      const m = await import("../../js/stage/roomphoto.js"), dpr = Math.min(2, window.devicePixelRatio || 1);
      photo = await m.photoRoom((state.snap && state.snap.venue) || {}, patch().filter((x) => typeof x.x === "number"), { w: Math.round(roomBox.clientWidth * dpr), h: Math.round(roomBox.clientHeight * dpr), view: "audience" });
      roomBox.querySelector(".ar-note").hidden = true;
    } catch (e) { roomBox.hidden = true; says.textContent = ""; }
  };
  const spread = (+k.spread || 0) / 360, way = (+k.direction || 1) < 0 ? -1 : 1;
  const paintRoom = (ph) => {
    if (!photo || !roomBox.isConnected) return;
    const w = cv.clientWidth, hh = cv.clientHeight, dpr = Math.min(2, window.devicePixelRatio || 1);
    if (cv.width !== Math.round(w * dpr) || cv.height !== Math.round(hh * dpr)) { cv.width = Math.round(w * dpr); cv.height = Math.round(hh * dpr); }
    const ctx = cv.getContext("2d"), px = (p) => { const q = photo.at(p); return [q[0] * w, q[1] * hh, q[2]]; };
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.globalCompositeOperation = "source-over";
    ctx.drawImage(photo.canvas, 0, 0, cv.width, cv.height);
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.fillStyle = "rgba(8,9,10,.5)"; ctx.fillRect(0, 0, w, hh);
    ctx.globalCompositeOperation = "screen";
    const A = Math.max(0.4, Math.min(0.95, 2.6 / Math.sqrt(rig.length)));
    rig.forEach((hd, i) => {
      const [x, y] = along(s.points, ph * way + (rig.length > 1 ? (i / rig.length) * spread : 0), s.smooth), c = live.get(hd.head_no) || {};
      const span = c.span || [-270, 270, -135, 135], clamp = (v) => Math.max(0, Math.min(1, v));
      const look = { rgb: [255, 246, 228], a: A, span, zoom: c.zoom, pan: clamp((c.pan ?? 0.5) + (x * deg) / Math.abs(span[1] - span[0] || 540)), tilt: clamp((c.tilt ?? 0.5) + (y * deg) / Math.abs(span[3] - span[2] || 270)) };
      if (zb) look.to = [zb.x0 + (zb.x1 - zb.x0) * (x + 1) / 2, 0, zb.z0 + (zb.z1 - zb.z0) * (y + 1) / 2];
      beam(photo, ctx, px, hd, look, 1);
    });
    ctx.globalCompositeOperation = "source-over";
  };
  const now = h("output.shape-now");
  const t0 = performance.now();
  const spin = () => {
    const ph = ((performance.now() - t0) / 1000 / loopS) % 1;
    const [x, y] = along(s.points, ph, s.smooth);
    for (const c of [glow, dot]) { c.setAttribute("cx", x); c.setAttribute("cy", -y); }
    const tr = [];
    for (let i = 14; i >= 0; i--) { const [a, b] = along(s.points, ph - i * 0.006, s.smooth); tr.push(`${a},${-b}`); }
    trail.setAttribute("points", tr.join(" "));
    for (const [tk, v] of [[panT, x], [tiltT, y]]) { tk.cur.setAttribute("x1", ph * 4); tk.cur.setAttribute("x2", ph * 4); tk.read.textContent = zone ? `${Math.round(v * 100)}%` : fmt(v); }
    now.textContent = zone ? "" : `now: pan ${fmt(x)}, tilt ${fmt(y)}`;
    paintRoom(ph);
    raf = requestAnimationFrame(spin);
  };
  const name = h("input.input", { type: "text", maxlength: 32, value: s.name, placeholder: "Star", oninput: (e) => { s.name = e.target.value; } });
  const smooth = h("div.seg", ...[[true, "Curved", "A rounded way through the points"], [false, "Straight", "From point to point: sharp corners, the motors stop and turn at each"]].map(([v, l, tt]) =>
    h("button", { type: "button", title: tt, dataset: { v: String(v) }, onclick: () => { if (s.smooth !== v) { keep(); s.smooth = v; paintSmooth(); draw(); } } }, l)));
  const paintSmooth = () => {
    for (const b of smooth.children) b.classList.toggle("on", b.dataset.v === String(s.smooth));
    Object.values(PRESETS).forEach((pts, i) => { presets.children[i].firstChild.innerHTML = mini(pts, s.smooth); });
  };
  const presets = h("div.shape-starts", ...Object.entries(PRESETS).map(([key, pts]) =>
    h("button.shape-start", { type: "button", onclick: () => { keep(); s.points = pts.map((p) => [...p]); picked = -1; if (!s.name || PRESETS[s.name]) { s.name = key; name.value = key; } draw(); }, html: `<i></i><span>${key}</span>` })));
  paintSmooth();
  draw();
  const body = h("div.shape-ed",
    h("div.shape-left", h("div.shape-board", svg, h("div.rb-keys", undoKey), pointKeys, status),
      h("div.shape-under", h("span.muted.small", "Draw the path in one stroke. Drag a point to move it, tap the line to add one."), smooth)),
    h("div.shape-right",
      h("div", roomBox, says),
      h("section", h("h3", "Or start from one of these"), presets),
      h("label.field", h("span", "Name"), name),
      zone ? h("p.muted.small", `The board is the ${zone} on the floor, seen from above.`) : null,
      fold("How the motors move", h("div.shape-tracks", panT.box, tiltT.box, now))));
  const save = async (andRun) => {
    const r = await run("shape_save", { id: shape ? shape.id : undefined, shape: { name: s.name || "My path", points: s.points, smooth: s.smooth } }, { toast: true });
    if (r.ok) { close(); if (andRun) runShape(r.id); }
  };
  const close = modal({
    title: shape ? shape.name : "Draw a path", body, wide: true,
    foot: [shape ? h("button.btn.ghost", { onclick: () =>
      deleteSaved("shape", shape.id, shape.name, async () => { await run("shape_delete", { id: shape.id }, { toast: true }); close(); }) }, "Delete") : null, h("span.muted.small", "Size, speed and spread are set on Effects."), h("span.grow"), h("button.btn", { onclick: () => save(false) }, "Save"),
    h("button.btn.primary", { title: "Save it and run it on the selected moving lights", disabled: !chosen.length, onclick: () => save(true) }, "Save and run")].filter(Boolean),
    onClose: () => cancelAnimationFrame(raf),
  });
  spin();
  setTimeout(take, 60);
}

let knobsOf = () => ({});
export function setShapeKnobs(fn) { knobsOf = fn; }

/** Run a shape on the selected movers with the movement's knobs. */
export function runShape(id) {
  const k = knobsOf();
  return run("run_shape", { id, speed: k.speed, size: k.size, spread: k.spread, direction: k.direction, zone: k.zone, beats: k.beats, space: k.space }, { toast: true });
}
