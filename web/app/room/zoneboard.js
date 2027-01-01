// The zones on the room: the plan from above, or a picture of your own room
// (web/js/stage/roomphoto.js), with every zone laid on its floor.  Pick one
// and drag it, pull its edges and corners, or draw a shape of your own; edges
// come to rest on the walls, the furniture and the other zones.
import { h, menu } from "../core/ui.js";
import { icon } from "../core/icons.js";
import { pointIn } from "./drafting.js";
import { contents } from "./roomboard.js";
import { areaOf, boxOf, crossing, curved, lengthOf, pushWall, snap, tidy } from "./roomgeo.js";
import { boxPoints, isBox, ovalPoints, rest, zoneOf, zoneOutline, zoneTint } from "./zoneshape.js";

const NS = "http://www.w3.org/2000/svg";
const s = (tag, attrs = {}, ...kids) => {
  const e = document.createElementNS(NS, tag);
  for (const [k, v] of Object.entries(attrs)) if (v !== undefined && v !== null) e.setAttribute(k, v);
  e.append(...kids.filter((x) => x !== null && x !== undefined));
  return e;
};
const m1 = (v) => (Math.round(v * 10) / 10).toLocaleString("en-US", { maximumFractionDigits: 1, useGrouping: false });
const clone = (pts) => pts.map((p) => [...p]);
const nameOf = (z) => z.name || zoneOf(z.kind)[1];
// which of the two views was used last (on this computer)
const kept = () => { try { return localStorage.getItem("haze.zoneView"); } catch (e) { return ""; } };
const keep = (v) => { try { localStorage.setItem("haze.zoneView", v ? "room" : "plan"); } catch (e) { /* private */ } };
const r2 = (v) => Math.round(v * 100) / 100;
// a wall that is kept out is the wall, not an area to pull about
const fixed = (z) => !!z.wall;

/** `hooks`: onPick(index | null), onChange(why), onDraw(points | null) while
 *  a shape is drawn, onPoint([x, z]) in the light's own mode. */
export function zoneBoard({ onPick, onChange, onDraw, onPoint, getPhoto }) {
  let zones = [], venue = {}, lights = [], outline = [], picked = null, over = null, corner = null;
  let drag = null, ink = null, guides = [], beam = null, pointing = false, W = 640, H = 520, view = null, room = kept() !== "plan", photo = null, bringing = null;
  const svg = s("svg", { class: "zb-svg", tabindex: "0", role: "application", "aria-label": "The zones of the room" });
  const pic = h("canvas.zb-pic", { hidden: true, "aria-hidden": "true" });
  const says = h("div.rb-says"), wait = h("div.zb-wait", { hidden: true }, h("span.spin"), "Taking a picture of your room…");
  const seg = h("div.seg.zb-view", ...[[true, "In the room"], [false, "Plan"]].map(([v, l]) => h("button" + (v === room ? ".on" : ""), { type: "button", dataset: { v }, onclick: () => { setRoom(v); keep(v); } }, l)));
  const back = h("button.rb-key", { type: "button", title: "Undo the last change", "aria-label": "Undo the last change", onclick: () => api.undo() }, icon("undo"));
  const el = h("div.rb.zb", pic, svg, says, seg, h("div.rb-keys", back), wait);

  // ------------------------------------------- metres to the screen and back
  const fit = () => {
    const b = outline.length > 2 ? boxOf(outline) : { x0: -8, x1: 8, z0: 0, z1: 20 };
    const q = Math.min((W - 76) / Math.max(2, b.x1 - b.x0), (H - 92) / Math.max(2, b.z1 - b.z0));
    view = { q, x: W / 2 - ((b.x0 + b.x1) / 2) * q, y: H / 2 - ((b.z0 + b.z1) / 2) * q };
  };
  const inPic = () => room && photo;
  const to = (p, y = 0) => { if (inPic()) { const a = photo.at([p[0], y, p[1]]); return [a[0] * W, a[1] * H]; } return [view.x + p[0] * view.q, view.y + p[1] * view.q]; };
  const from = (x, y) => (inPic() ? photo.floor(x / W, y / H) || [0, 0] : [(x - view.x) / view.q, (y - view.y) / view.q]);
  const at = (e) => { const b = svg.getBoundingClientRect(); return from(((e.clientX - b.left) / b.width) * W, ((e.clientY - b.top) / b.height) * H); };
  // pixels a metre is, there (a picture makes the far end smaller)
  const scale = (p) => { if (!inPic()) return view.q; const a = to([p[0] - 0.5, p[1]]), b = to([p[0] + 0.5, p[1]]); return Math.max(4, Math.hypot(b[0] - a[0], b[1] - a[1])); };
  const step = (p) => (scale(p) > 34 ? 0.1 : scale(p) > 15 ? 0.25 : 0.5);
  const px = (e) => { const b = svg.getBoundingClientRect(); return [((e.clientX - b.left) / b.width) * W, ((e.clientY - b.top) / b.height) * H]; };
  const path = (pts) => pts.map((p) => to(p).map((v) => v.toFixed(1)).join(",")).join(" ");
  const shape = (z) => zoneOutline(z, venue.room);

  // what an edge can come to rest on: the walls, the furniture, the others
  const lines = (skip) => {
    const xs = [], zs = [], take = (b) => { xs.push(b.x0, b.x1); zs.push(b.z0, b.z1); };
    if (outline.length > 2) { take(boxOf(outline)); for (const p of outline) { xs.push(p[0]); zs.push(p[1]); } }
    zones.forEach((z, i) => { if (i !== skip && !z.wall) take(boxOf(z.points)); });
    if (venue.stage) { const t = venue.stage; take({ x0: t.x - t.width / 2, x1: t.x + t.width / 2, z0: t.z, z1: t.z + t.depth }); }
    for (const o of venue.objects || []) if (!(o.rot % 90) && o.kind !== "mark" && o.kind !== "haze") { const r = Math.abs((o.rot || 0) % 180) > 45, w = (r ? o.d : o.w) / 2, d = (r ? o.w : o.d) / 2; take({ x0: o.x - w, x1: o.x + w, z0: o.z - d, z1: o.z + d }); }
    return [xs, zs];
  };

  // a zone is a part of the room: it stops at the walls (`whole`: it is moved, so it keeps its shape)
  const within = (pts, whole = false) => {
    if (outline.length < 3) return pts;
    const o = boxOf(outline), b = boxOf(pts), in1 = (v, lo, hi) => r2(Math.max(lo, Math.min(hi, v)));
    if (!whole || b.x1 - b.x0 > o.x1 - o.x0 || b.z1 - b.z0 > o.z1 - o.z0) return pts.map(([x, z]) => [in1(x, o.x0, o.x1), in1(z, o.z0, o.z1)]);
    const dx = Math.max(0, o.x0 - b.x0) + Math.min(0, o.x1 - b.x1), dz = Math.max(0, o.z0 - b.z0) + Math.min(0, o.z1 - b.z1);
    return pts.map(([x, z]) => [r2(x + dx), r2(z + dz)]);
  };

  // --------------------------------------------------------------- painting
  const hatch = s("defs", {}, s("pattern", { id: "zb-no", width: 9, height: 9, patternUnits: "userSpaceOnUse", patternTransform: "rotate(45)" }, s("rect", { width: 2.5, height: 9, class: "zb-no" })));
  function paint() {
    if (!view) fit();
    svg.setAttribute("viewBox", `0 0 ${W} ${H}`);
    const kids = [];
    if (!inPic()) {
      const fine = view.q > 11 ? 1 : 5, a = from(0, 0), b = from(W, H);
      let thin = "", thick = "";
      for (let x = Math.ceil(a[0] / fine) * fine; x <= b[0]; x += fine) { const d = `M${to([x, 0])[0]},0V${H}`; if (Math.round(x) % (fine * 5)) thin += d; else thick += d; }
      for (let z = Math.ceil(a[1] / fine) * fine; z <= b[1]; z += fine) { const d = `M0,${to([0, z])[1]}H${W}`; if (Math.round(z) % (fine * 5)) thin += d; else thick += d; }
      kids.push(s("path", { d: thin, class: "rb-grid" }), s("path", { d: thick, class: "rb-grid five" }));
      if (outline.length > 2) {
        kids.push(s("polygon", { points: path(outline), class: "rb-room" }));
        const inside = contents({ ...venue, zones: [] }, lights, 1 / view.q);
        inside.querySelectorAll(".rb-name").forEach((n) => n.remove());
        kids.push(s("g", { transform: `translate(${view.x},${view.y}) scale(${view.q})`, class: "zb-things" }, inside));
      }
    }
    const order = zones.map((z, i) => i).sort((a, b) => (a === picked) - (b === picked) || (zones[a].kind === "keepout") - (zones[b].kind === "keepout") || areaOf(zones[b].points) - areaOf(zones[a].points));
    for (const i of order) kids.push(...zone(i));
    if (!inPic() && outline.length > 2) {
      kids.push(s("polygon", { points: path(outline), class: "rb-wall" }));
      const o = boxOf(outline), mid = (o.x0 + o.x1) / 2;
      kids.push(s("text", { x: to([mid, 0])[0], y: to([0, o.z0])[1] - 13, "font-size": 12, class: "rb-end" }, "STAGE / DJ END"), s("text", { x: to([mid, 0])[0], y: to([0, o.z1])[1] + 24, "font-size": 12, class: "rb-end" }, "AUDIENCE END"));
    }
    const names = names4(order);
    kids.push(...names);
    for (const g of guides) { const b = outline.length > 2 ? boxOf(outline) : { x0: -50, x1: 50, z0: -50, z1: 50 }; const [p, q] = g.k === "x" ? [[g.at, b.z0], [g.at, b.z1]] : [[b.x0, g.at], [b.x1, g.at]]; const c = to(p), d = to(q); kids.push(s("line", { x1: c[0], y1: c[1], x2: d[0], y2: d[1], class: "rb-guide" })); }
    if (ink) kids.push(...inking());
    if (picked !== null && !ink && !pointing && zones[picked] && !fixed(zones[picked])) kids.push(...handles(zones[picked]));
    if (beam) kids.push(...theBeam());
    svg.replaceChildren(hatch.cloneNode(true), ...kids);
    svg.classList.toggle("inking", !!ink || pointing);
    back.disabled = !api.past();
    says.replaceChildren(...(ink && !pointing ? [h("span", ink.pts.length < 3 ? ink.pts.length ? "Click the next corner" : "Click its first corner, or drag a box" : "Click the first corner again to finish")]
      : ink && ink.wrong ? [h("span.bad", "Two edges cross")] : []));
  }

  function zone(i) {
    const z = zones[i], pts = shape(z), line = path(pts), on = i === picked, k = { style: zoneTint(z.kind), "data-zone": i };
    const cls = `zb-zone ${z.kind}${on ? " on" : ""}${over === i ? " over" : ""}${ink && ink.zone === i ? " old" : ""}`;
    return [s("polygon", { points: line, class: cls, ...k }), z.kind === "keepout" ? s("polygon", { points: line, class: "zb-hatch", fill: "url(#zb-no)", ...k }) : null].filter(Boolean);
  }

  // the names: in the zone's middle, one line or two, clear of each other
  function names4(order) {
    const taken = [], out = [];
    for (const i of [...order].reverse()) {
      const z = zones[i];
      if (ink && ink.zone === i) continue;
      const pts = shape(z).map((p) => to(p)), b = boxOf(pts), text = nameOf(z), note = zoneOf(z.kind)[3], w = text.length * 7.3, wn = note.length * 5.7;
      const wide = b.x1 - b.x0, tall = b.z1 - b.z0;
      const two = wn < wide - 14 && tall > 46 && note, tw = two ? Math.max(w, wn) : w, th = two ? 34 : 18;
      if (z.wall) continue;
      const mid = [pts.reduce((a, p) => a + p[0], 0) / pts.length, pts.reduce((a, p) => a + p[1], 0) / pts.length];
      const spots = [mid, ...[0.25, 0.75, 0.12, 0.88].map((f) => [mid[0], b.z0 + tall * f])];
      const fits = (c) => !taken.some((t) => Math.abs(t[0] - c[0]) < (t[2] + tw) / 2 + 6 && Math.abs(t[1] - c[1]) < (t[3] + th) / 2 + 2);
      const c = spots.find((q) => (pointIn(q, pts) || q === mid) && fits(q));
      if (!c || (w > wide + 26 && i !== picked && i !== over) || (tall < 13 && i !== picked && i !== over)) continue;
      taken.push([c[0], c[1], tw, th]);
      out.push(s("text", { x: c[0], y: c[1] + (two ? -3 : 5), class: "zb-name" + (i === picked ? " on" : ""), style: zoneTint(z.kind) }, text));
      if (two) out.push(s("text", { x: c[0], y: c[1] + 14, class: "zb-note" }, note));
    }
    return out;
  }

  function handles(z) {
    const out = [], round = curved(z.points).filter(Boolean).length > 5, b = boxOf(z.points);
    const dot = (p, i, what) => { const c = to(p); return s("circle", { cx: c[0], cy: c[1], r: corner === i && what === "corner" ? 7.5 : 6, class: "zb-grip" + (corner === i && what === "corner" ? " on" : ""), ["data-" + what]: i }); };
    const pts = round ? boxPoints(b.x0, b.z0, b.x1, b.z1) : z.points;
    if (round) out.push(s("polygon", { points: path(pts), class: "zb-frame" }));
    pts.forEach((p, i) => {
      const q = pts[(i + 1) % pts.length], c = to(p), d = to(q), len = Math.hypot(d[0] - c[0], d[1] - c[1]);
      if (len > 44) { const m = [(c[0] + d[0]) / 2, (c[1] + d[1]) / 2], u = [(d[0] - c[0]) / len * 9, (d[1] - c[1]) / len * 9]; out.push(s("line", { x1: m[0] - u[0], y1: m[1] - u[1], x2: m[0] + u[0], y2: m[1] + u[1], class: "zb-pull" })); }
    });
    pts.forEach((p, i) => out.push(dot(p, i, "corner")));
    // its size, while it is in the hand
    if (drag && drag.moved) {
      const p = to([(b.x0 + b.x1) / 2, b.z0]), text = drag.edge === undefined && drag.corner === undefined ? null : `${m1(b.x1 - b.x0)} × ${m1(b.z1 - b.z0)} m`;
      if (text) { const w = text.length * 6.6 + 16; out.push(s("g", { transform: `translate(${p[0]},${Math.max(14, p[1] - 18)})`, class: "rb-len on" }, s("rect", { x: -w / 2, y: -11, width: w, height: 22, rx: 4 }), s("text", { y: 4.5, "font-size": 12.5 }, text))); }
    }
    return out;
  }

  function inking() {
    const out = [], pts = ink.pts, tint = zoneTint(ink.kind);
    if (ink.box) { out.push(s("polygon", { points: path(boxPoints(ink.box[0], ink.box[1], ink.box[2], ink.box[3])), class: "zb-ink full", style: tint })); return out; }
    if (pts.length > 2) out.push(s("polygon", { points: path(pts), class: "zb-ink full", style: tint }));
    if (pts.length > 1) out.push(s("polyline", { points: path(pts), class: "zb-ink", style: tint }));
    if (ink.next && pts.length && !pointing) { const a = to(pts[pts.length - 1]), b = to(ink.next.p); out.push(s("line", { x1: a[0], y1: a[1], x2: b[0], y2: b[1], class: "zb-ink next", style: tint })); }
    pts.forEach((p, i) => { const c = to(p); out.push(s("circle", { cx: c[0], cy: c[1], r: i === 0 && ink.next && ink.next.close ? 10 : 5.5, class: "zb-grip" + (i === 0 && ink.next && ink.next.close ? " close" : "") })); if (pointing) out.push(s("text", { x: c[0] + 11, y: c[1] - 8, class: "zb-n" }, String(i + 1))); });
    return out;
  }

  // the light that points: its beam to the floor, and the spot it makes
  function theBeam() {
    const { light, spot } = beam, c = to(spot), a = light ? to([light[0], light[2]], light[1]) : null, r = Math.max(9, 0.55 * scale(spot)), f = inPic() ? 0.55 : 1;
    const out = [];
    if (a) {
      const l = Math.hypot(c[0] - a[0], c[1] - a[1]) || 1, nx = -(c[1] - a[1]) / l * r, ny = (c[0] - a[0]) / l * r;
      out.push(s("linearGradient", { id: "zb-ray", gradientUnits: "userSpaceOnUse", x1: a[0], y1: a[1], x2: c[0], y2: c[1] }, s("stop", { offset: 0, class: "zb-ray0" }), s("stop", { offset: 1, class: "zb-ray1" })),
        s("path", { d: `M${a[0]},${a[1]}L${c[0] + nx},${c[1] + ny}L${c[0] - nx},${c[1] - ny}Z`, fill: "url(#zb-ray)" }), s("circle", { cx: a[0], cy: a[1], r: 4.5, class: "rb-light" }));
    }
    out.push(s("ellipse", { cx: c[0], cy: c[1], rx: r, ry: r * f, class: "zb-pool" }), s("ellipse", { cx: c[0], cy: c[1], rx: r * 0.45, ry: r * 0.45 * f, class: "zb-pool hot" }),
      s("path", { d: `M${c[0] - 5},${c[1]}h10M${c[0]},${c[1] - 5}v10`, class: "zb-cross" }));
    return out;
  }

  // ------------------------------------------------------------- the pointer
  const hit = (e) => {
    const q = px(e), touch = e.pointerType === "touch" ? 22 : 11;
    if (picked !== null && zones[picked] && !fixed(zones[picked])) {
      const z = zones[picked], round = curved(z.points).filter(Boolean).length > 5, b = boxOf(z.points), pts = round ? boxPoints(b.x0, b.z0, b.x1, b.z1) : z.points;
      let best = null;
      pts.forEach((p, i) => { const c = to(p), d = Math.hypot(c[0] - q[0], c[1] - q[1]); if (d < touch && (!best || d < best.d)) best = { corner: i, d }; });
      if (best) return { ...best, round };
      pts.forEach((p, i) => { const a = to(p), c = to(pts[(i + 1) % pts.length]), l = Math.hypot(c[0] - a[0], c[1] - a[1]) || 1, t = Math.max(0, Math.min(1, ((q[0] - a[0]) * (c[0] - a[0]) + (q[1] - a[1]) * (c[1] - a[1])) / (l * l))), d = Math.hypot(a[0] + (c[0] - a[0]) * t - q[0], a[1] + (c[1] - a[1]) * t - q[1]); if (d < touch * 0.8 && (!best || d < best.d)) best = { edge: i, d }; });
      if (best) return { ...best, round };
    }
    const p = at(e), list = zones.map((z, i) => i).filter((i) => pointIn(p, shape(zones[i])));
    if (picked !== null && list.includes(picked)) return { zone: picked };
    // the smallest one there: a zone on a bigger one can always be got at
    list.sort((a, b) => (zones[b].kind === "keepout") - (zones[a].kind === "keepout") || areaOf(shape(zones[a])) - areaOf(shape(zones[b])));
    return list.length ? { zone: list[0] } : null;
  };
  const nextOf = (e) => {
    const p = at(e), first = ink.pts[0], q = px(e), c = first && to(first);
    if (ink.pts.length > 2 && Math.hypot(q[0] - c[0], q[1] - c[1]) < (e.pointerType === "touch" ? 24 : 13)) return { p: first, close: true, lines: [] };
    const near = 8 / scale(p), got = snap(p, { from: ink.pts[ink.pts.length - 1] || null, others: [...ink.pts, ...outline, ...zones.flatMap((z, i) => (i === ink.zone || z.wall ? [] : z.points))], step: step(p), near, square: !e.altKey });
    return { ...got, p: within([got.p])[0] };
  };
  svg.addEventListener("pointerdown", (e) => {
    if (e.button !== 0) return;
    svg.focus({ preventScroll: true });
    if (pointing) { onPoint(at(e)); drag = { point: true }; svg.setPointerCapture(e.pointerId); return; }
    if (ink) { ink.next = nextOf(e); drag = { ink: true, start: ink.next.p, from: px(e) }; svg.setPointerCapture(e.pointerId); paint(); return; }
    const t = hit(e);
    corner = t && t.corner !== undefined ? t.corner : null;
    if (!t) { pick(null); return; }
    if (t.zone !== undefined && t.zone !== picked) pick(t.zone);
    const z = zones[picked];
    if (!fixed(z)) { drag = { ...t, start: at(e), from: px(e), was: clone(z.points) }; svg.setPointerCapture(e.pointerId); }
    paint();
  });
  svg.addEventListener("pointermove", (e) => {
    if (!drag) {
      if (ink && !pointing) { ink.next = nextOf(e); guides = ink.next.lines.map((l) => ({ k: l.k, at: l.at })); paint(); return; }
      if (pointing) return;
      const t = hit(e), was = over;
      over = t && t.zone !== undefined ? t.zone : t ? picked : null;
      svg.style.cursor = !t ? "" : t.corner !== undefined ? "move" : t.edge !== undefined ? edgeCursor(t.edge, t.round) : "grab";
      if (was !== over) paint();
      return;
    }
    if (drag.point) { onPoint(at(e), true); return; }
    const q = px(e), moved = drag.moved || Math.hypot(q[0] - drag.from[0], q[1] - drag.from[1]) > 4;
    if (!moved) return;
    drag.moved = true;
    if (drag.ink) {
      // a box, dragged out in one go
      if (!ink.pts.length) { const p = at(e), near = 8 / scale(p), g = snap(p, { others: [...outline, ...zones.flatMap((z) => (z.wall ? [] : z.points))], step: step(p), near, square: false }); const a = drag.start; g.p = within([g.p])[0]; ink.box = [Math.min(a[0], g.p[0]), Math.min(a[1], g.p[1]), Math.max(a[0], g.p[0]), Math.max(a[1], g.p[1])]; } else ink.next = nextOf(e);
      paint(); return;
    }
    pull(at(e), e.altKey);
    paint();
  });
  const edgeCursor = (i, round) => { const z = zones[picked], b = boxOf(z.points), pts = round ? boxPoints(b.x0, b.z0, b.x1, b.z1) : z.points, a = to(pts[i]), c = to(pts[(i + 1) % pts.length]), r = Math.abs(Math.atan2(c[1] - a[1], c[0] - a[0]) * 180 / Math.PI) % 180; return r < 25 || r > 155 ? "ns-resize" : r > 65 && r < 115 ? "ew-resize" : "move"; };
  /** The zone in the hand follows the pointer. */
  function pull(p, free) { shapeTo(p, free); zones[picked].points = within(zones[picked].points, drag.zone !== undefined); }
  function shapeTo(p, free) {
    const z = zones[picked], was = drag.was, b = boxOf(was), near = free ? 0 : 8 / scale(p), st = free ? 0.05 : step(p), [xs, zs] = lines(picked);
    let dx = p[0] - drag.start[0], dz = p[1] - drag.start[1];
    guides = [];
    const settle = (edges, list, k) => { const r = rest(edges, list, near, st); if (r.line !== null) guides.push({ k, at: r.line }); return r.d; };
    if (drag.zone !== undefined) {
      dx += settle([b.x0 + dx, b.x1 + dx], xs, "x"); dz += settle([b.z0 + dz, b.z1 + dz], zs, "z");
      z.points = was.map(([x, y]) => [r2(x + dx), r2(y + dz)]);
      return;
    }
    if (drag.round || isBox(was)) {
      // a box (or an oval in one): its sides, never crossing over
      const pts = boxPoints(b.x0, b.z0, b.x1, b.z1), i = drag.corner !== undefined ? drag.corner : drag.edge, order = drag.round ? pts : was;
      const mine = drag.corner !== undefined ? [order[i]] : [order[i], order[(i + 1) % 4]], n = { ...b }, has = (k, v) => mine.every((c) => Math.abs(c[k] - v) < 0.02);
      const side = (k, lo, hi, d, list, g) => { for (const [key, other, sg] of [[lo, hi, -1], [hi, lo, 1]]) if (has(k, b[key])) { let v = b[key] + d; v += settle([v], list, g); n[key] = sg < 0 ? Math.min(v, b[other] - 0.3) : Math.max(v, b[other] + 0.3); return; } };
      side(0, "x0", "x1", dx, xs, "x"); side(1, "z0", "z1", dz, zs, "z");
      z.points = drag.round ? ovalPoints(n) : was.map(([x, y]) => [r2(Math.abs(x - b.x0) < 0.02 ? n.x0 : n.x1), r2(Math.abs(y - b.z0) < 0.02 ? n.z0 : n.z1)]);
      return;
    }
    if (drag.corner !== undefined) {
      const w = was[drag.corner], x = w[0] + dx, y = w[1] + dz;
      z.points = clone(was);
      z.points[drag.corner] = [r2(x + settle([x], [...xs, ...was.filter((_, i) => i !== drag.corner).map((q) => q[0])], "x")), r2(y + settle([y], [...zs, ...was.filter((_, i) => i !== drag.corner).map((q) => q[1])], "z"))];
    } else {
      const a = was[drag.edge], c = was[(drag.edge + 1) % was.length], l = lengthOf(a, c) || 1, nx = -(c[1] - a[1]) / l, nz = (c[0] - a[0]) / l;
      let d = dx * nx + dz * nz;
      if (Math.abs(nx) > 0.99) d += settle([a[0] + d * Math.sign(nx)], xs, "x") * Math.sign(nx); else if (Math.abs(nz) > 0.99) d += settle([a[1] + d * Math.sign(nz)], zs, "z") * Math.sign(nz); else d = Math.round(d / st) * st;
      z.points = pushWall(was, drag.edge, d);
    }
  }
  const up = (e) => {
    const d = drag;
    drag = null; guides = [];
    if (!d) return;
    if (d.point) return;
    if (d.ink) {
      if (e.type !== "pointerup") { ink.box = null; paint(); return; }
      if (ink.box) { const b = ink.box; ink.box = null; if (b[2] - b[0] > 0.3 && b[3] - b[1] > 0.3) finish(boxPoints(...b)); else paint(); return; }
      const g = nextOf(e);
      if (g.close) { finish(ink.pts); return; }
      const last = ink.pts[ink.pts.length - 1];
      if (!last || lengthOf(last, g.p) > 0.05) ink.pts.push(g.p);
      ink.next = null; onDraw(ink.pts); paint(); return;
    }
    const z = zones[picked];
    if (d.moved && z) {
      if (d.round === undefined || !d.round) z.points = tidy(z.points).length > 2 ? tidy(z.points) : d.was;
      if (e.type !== "pointerup" || crossing(z.points)) { z.points = d.was; paint(); return; }
      onChange("shape", d.was, picked);
    }
    paint();
  };
  svg.addEventListener("pointerup", up);
  svg.addEventListener("pointercancel", up);
  svg.addEventListener("pointerleave", () => { if (!drag && (over !== null || (ink && ink.next))) { over = null; if (ink) ink.next = null; guides = []; paint(); } });
  // twice on an edge puts a corner there; twice on a corner takes it out
  svg.addEventListener("dblclick", (e) => {
    if (ink || pointing || picked === null) return;
    const t = hit(e), z = zones[picked];
    if (!t || t.round || !z || fixed(z)) return;
    if (t.edge !== undefined) addCorner(t.edge, at(e)); else if (t.corner !== undefined) dropCorner(t.corner);
  });
  const addCorner = (i, p) => { const z = zones[picked], was = clone(z.points), a = was[i], b = was[(i + 1) % was.length], l = lengthOf(a, b) || 1, t = Math.max(0.05, Math.min(0.95, ((p[0] - a[0]) * (b[0] - a[0]) + (p[1] - a[1]) * (b[1] - a[1])) / (l * l))); z.points.splice(i + 1, 0, [r2(a[0] + (b[0] - a[0]) * t), r2(a[1] + (b[1] - a[1]) * t)]); corner = i + 1; onChange("shape", was, picked); paint(); };
  const dropCorner = (i) => { const z = zones[picked]; if (z.points.length < 4) return; const was = clone(z.points); z.points.splice(i, 1); corner = null; onChange("shape", was, picked); paint(); };
  svg.addEventListener("contextmenu", (e) => {
    e.preventDefault();
    if (ink || pointing) return;
    const t = hit(e);
    if (!t) return;
    if (t.zone !== undefined) { pick(t.zone); menu(e, api.menuFor(t.zone)); return; }
    if (t.round) return;
    const p = at(e);
    menu(e, t.edge !== undefined ? [{ icon: "plus", label: "Put a corner here", run: () => addCorner(t.edge, p) }] : [{ icon: "bin", label: "Take this corner out", disabled: zones[picked].points.length < 4, run: () => dropCorner(t.corner) }]);
  });
  svg.addEventListener("keydown", (e) => {
    const stop = () => { e.preventDefault(); e.stopPropagation(); };
    if ((e.key === "z" || e.key === "Z") && (e.ctrlKey || e.metaKey)) { stop(); api.undo(); return; }
    if (ink) {
      if (e.key === "Escape") { stop(); cancel(); } else if ((e.key === "Backspace" || e.key === "Delete") && ink.pts.length) { stop(); ink.pts.pop(); onDraw(ink.pts); paint(); } else if (e.key === "Enter" && ink.pts.length > 2) { stop(); finish(ink.pts); }
      return;
    }
    if (picked === null || !zones[picked] || pointing) return;
    const z = zones[picked], k = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] }[e.key];
    if (k && !fixed(z)) { stop(); const was = clone(z.points), d = e.shiftKey ? 0.5 : 0.1; z.points = within(z.points.map(([x, y]) => [r2(x + k[0] * d), r2(y + k[1] * d)]), true); onChange("nudge", was, picked); paint(); }
    if (e.key === "Delete" || e.key === "Backspace") { stop(); if (corner !== null && !isBox(z.points)) dropCorner(corner); else onChange("remove", null, picked); }
  });

  const pick = (i) => { if (i === picked) return; picked = i; corner = null; onPick(i); paint(); };
  const finish = (pts) => { const good = tidy(pts); if (good.length < 3) return; if (crossing(good)) { ink.wrong = true; paint(); return; } const was = ink; ink = null; guides = []; onDraw(null, good, was); paint(); };
  const cancel = () => { ink = null; guides = []; onDraw(null); paint(); };

  // ------------------------------------------------------------ the picture
  let shot = "";
  async function shoot() {
    if (!room) return;
    const key = JSON.stringify([W, H, venue.room, venue.stage, venue.objects, venue.rigging, lights.length]);
    if (photo && key === shot) { api.showPic(); return; }
    shot = key;
    wait.hidden = !!photo;
    const dpr = Math.min(2, window.devicePixelRatio || 1), mine = (bringing = getPhoto(Math.round(W * dpr), Math.round(H * dpr)));
    try {
      const got = await mine;
      if (mine !== bringing) return;
      photo = got; wait.hidden = true; api.showPic();
    } catch (err) { if (mine === bringing) { wait.hidden = true; seg.hidden = true; setRoom(false); } }
  }
  function setRoom(v) {
    room = v;
    seg.querySelectorAll("button").forEach((b) => b.classList.toggle("on", b.dataset.v === String(v)));
    if (v) shoot(); else { pic.hidden = true; el.classList.remove("pic"); }
    paint();
  }
  new ResizeObserver(() => { const b = svg.getBoundingClientRect(); if (b.width < 40 || (Math.abs(b.width - W) < 1 && Math.abs(b.height - H) < 1)) return; W = b.width; H = b.height; view = null; photo = null; paint(); shoot(); }).observe(svg);

  const api = {
    el, undo() {}, past: () => false, menuFor: () => [],
    showPic() { pic.width = photo.canvas.width; pic.height = photo.canvas.height; pic.getContext("2d").drawImage(photo.canvas, 0, 0); pic.hidden = false; el.classList.add("pic"); paint(); },
    set(z, v, ls, walls) { zones = z; if (v !== venue || walls.length !== outline.length) view = null; venue = v; lights = ls; outline = walls; if (picked !== null && !zones[picked]) picked = null; if (!drag) { paint(); shoot(); } },
    get picked() { return picked; },
    get busy() { return !!drag; },
    pick, setRoom, paint, cancel, finish: () => finish(ink.pts),
    /** Draw a shape by hand: a new zone of a kind, or a new shape for one. */
    draw(kind, zone = null) { ink = { kind, zone, pts: [], next: null }; corner = null; onDraw(ink.pts); svg.focus({ preventScroll: true }); paint(); },
    get drawing() { return ink; },
    /** The light's own mode: a press sends it there; corners come from it. */
    point(on, kind = "") { pointing = on; if (!on) { beam = null; ink = null; } else ink = kind ? { kind, zone: null, pts: ink && ink.pts.length ? ink.pts : [], next: null } : null; paint(); },
    beam(b) { beam = b; paint(); },
    put(p) { ink.pts.push(p); paint(); },
    takeBack() { ink.pts.pop(); paint(); },
    /** Where a card dropped at this place of the page lands, on the floor. */
    dropAt(x, y) { const b = svg.getBoundingClientRect(); return x > b.left && x < b.right && y > b.top && y < b.bottom ? at({ clientX: x, clientY: y }) : null; },
    middle: () => { const b = outline.length > 2 ? boxOf(outline) : { x0: -4, x1: 4, z0: 0, z1: 10 }; return b; },
  };
  return api;
}
