// The room's drawing board: the plan from above, in metres, stage end at
// the top.  Its walls are pulled, its corners moved, its lengths typed where
// they stand; or it is drawn corner by corner, over a floor plan if there is
// one.  What stands in the room is drawn on it like an architect draws it.
import { h, menu } from "../core/ui.js";
import { icon } from "../core/icons.js";
import { pointIn } from "./drafting.js";
import { curveAt } from "./plot.js";
import { crowdWay, djFront } from "/js/djway.js";
import { along, areaOf, boxOf, crossing, curved, lengthOf, pushWall, resize, roundCorner, setLength, snap, tidy } from "./roomgeo.js";

const NS = "http://www.w3.org/2000/svg";
export const svg = (tag, attrs = {}, ...kids) => {
  const e = document.createElementNS(NS, tag);
  for (const [k, v] of Object.entries(attrs)) if (v !== undefined && v !== null) e.setAttribute(k, v);
  e.append(...kids.filter((x) => x !== null && x !== undefined));
  return e;
};
const s = svg;
const m1 = (v) => (Math.round(v * 100) / 100).toLocaleString("en-US", { maximumFractionDigits: 2, useGrouping: false });
const typed = (v) => parseFloat(String(v || "").replace(",", "."));

// ------------------------------------------------------- what stands in it
const ROUND = new Set(["high_table", "stool", "table", "pillar", "plant"]);
const CURVED = new Set(["bar_curve", "vip_booth", "half_table"]);
const NAMES = { dj_booth: "DJ", bar: "Bar", bar_curve: "Bar", vip_booth: "VIP", balcony: "Balcony", riser: "Riser" };

/** One piece of the room, from above (its middle at 0,0 and turned by the caller). */
function piece(o) {
  const w = +o.w || 0.5, d = +o.d || 0.5, at = { x: -w / 2, y: -d / 2, width: w, height: d };
  if (o.kind === "pillar") return [s("circle", { r: w / 2, class: "rb-solid" })];
  if (o.kind === "plant") return [s("circle", { r: w / 2, class: "rb-thing" }), ...[0, 60, 120].map((a) => s("line", { x1: -w * 0.36, x2: w * 0.36, y1: 0, y2: 0, transform: `rotate(${a})`, class: "rb-fine" }))];
  if (ROUND.has(o.kind)) return [s("circle", { r: w / 2, class: "rb-thing" }), o.kind === "stool" ? null : s("circle", { r: w * 0.09, class: "rb-fine" })];
  if (CURVED.has(o.kind)) {
    const R = w / 2, a = ((o.arc || 180) * Math.PI) / 360, r0 = o.kind === "half_table" ? 0 : Math.max(0.05, R - d), big = a > Math.PI / 2 ? 1 : 0;
    const P = (r, f) => `${(r * Math.sin(f)).toFixed(3)},${(r * Math.cos(f)).toFixed(3)}`;
    const arc = (r) => `M${P(r, -a)} A${r},${r} 0 ${big} 0 ${P(r, a)}`;
    return [s("path", { d: `${arc(R)} ${r0 ? `L${P(r0, a)} A${r0},${r0} 0 ${big} 1 ${P(r0, -a)} Z` : "L0,0 Z"}`, class: "rb-thing" }), r0 ? s("path", { d: arc(R - Math.min(0.25, d * 0.3)), class: "rb-fine" }) : null];
  }
  if (o.kind === "dj_booth") {
    const r = Math.min(w * 0.13, d * 0.3);
    // the DJ behind it, and the front the room sees: which way it looks is plain
    return [s("circle", { cy: -d / 2 - 0.36, r: 0.22, class: "rb-dj" }), s("path", { d: `M${-0.2},${d / 2 + 0.22}L0,${d / 2 + 0.42}L${0.2},${d / 2 + 0.22}`, class: "rb-way" }),
      s("rect", { ...at, rx: 0.05, class: "rb-thing" }), s("line", { x1: -w / 2, x2: w / 2, y1: d / 2, y2: d / 2, class: "rb-front" }), ...[-0.3, 0.3].flatMap((f) => [s("circle", { cx: w * f, r, class: "rb-fine" }), s("circle", { cx: w * f, r: r * 0.15, class: "rb-dot" })]), s("rect", { x: -w * 0.1, y: -r, width: w * 0.2, height: r * 2, class: "rb-fine" })];
  }
  if (o.kind === "speaker" || o.kind === "sub") return [s("path", { d: `M${-w / 2},${d / 2}L${w / 2},${d / 2}L${w * 0.36},${-d / 2}L${-w * 0.36},${-d / 2}Z`, class: "rb-solid" })];
  if (o.kind === "couch" || o.kind === "armchair") {
    const b = Math.min(0.25, d * 0.3), arm = Math.min(0.2, w * 0.16), n = Math.max(1, Math.round((w - 2 * arm) / 0.75)), in1 = (w - 2 * arm) / n;
    return [s("rect", { ...at, rx: 0.1, class: "rb-thing" }), s("path", { d: `M${-w / 2 + arm},${-d / 2}V${d / 2 - b}H${w / 2 - arm}V${-d / 2}`, class: "rb-fine" }), ...Array.from({ length: n - 1 }, (_, i) => s("line", { x1: -w / 2 + arm + in1 * (i + 1), x2: -w / 2 + arm + in1 * (i + 1), y1: d / 2 - b, y2: -d / 2, class: "rb-fine" }))];
  }
  if (o.kind === "bar") { const e = Math.min(0.22, w * 0.3, d * 0.3); return [s("rect", { ...at, class: "rb-thing" }), s("rect", { x: -w / 2 + e, y: -d / 2 + e, width: Math.max(0.02, w - 2 * e), height: Math.max(0.02, d - 2 * e), class: "rb-fine" })]; }
  if (o.kind === "door") return [s("rect", { ...at, class: "rb-gap" }), s("path", { d: `M${-w / 2},0 V${-w / 2} A${w / 2},${w / 2} 0 0 1 0,0 M${w / 2},0 V${-w / 2} A${w / 2},${w / 2} 0 0 0 0,0`, class: "rb-fine" })];
  if (o.kind === "rope") return [s("line", { x1: -w / 2, x2: w / 2, y1: 0, y2: 0, class: "rb-rope" })];
  return [s("rect", { ...at, class: o.kind === "balcony" || o.kind === "riser" ? "rb-high" : ["screen", "wall", "drape", "panels"].includes(o.kind) ? "rb-solid" : "rb-thing" })];
}

/** Everything in the room, as one drawing: stage, floors, furniture, trusses, lights. */
export function contents(v, lights = [], k = 0.04) {
  const g = s("g", { class: "rb-in" }), names = [];
  // a name stands clear of the trusses, the lights and the furniture (or isn't written)
  const full = [...(v.rigging || []).map((r) => [Math.min(r.a[0], r.b[0]) - 0.2, Math.min(r.a[2], r.b[2]) - 0.2, Math.max(r.a[0], r.b[0]) + 0.2, Math.max(r.a[2], r.b[2]) + 0.2]),
    ...(v.objects || []).filter((o) => o.kind !== "mark" && o.kind !== "haze").map((o) => { const r = Math.abs((o.rot || 0) % 180) > 45, w = (r ? o.d : o.w) / 2, d = (r ? o.w : o.d) / 2; return [o.x - w, o.z - d, o.x + w, o.z + d]; }),
    ...lights.map((l) => [(l.x || 0) - 4 * k, (l.z || 0) - 4 * k, (l.x || 0) + 4 * k, (l.z || 0) + 4 * k])];
  const word = (text, x, z, w, d, free = null) => {
    const wd = (text.length * 6.6 + 8) * k, ht = 15 * k;
    if (wd > w || ht > d) return;
    const clear = ([cx, cz]) => !full.some((b) => b[0] < cx + wd / 2 && b[2] > cx - wd / 2 && b[1] < cz + ht / 2 && b[3] > cz - ht / 2)
      && (!free || !free.length || [-1, 1].every((q) => [-1, 1].every((e) => pointIn([cx + q * wd / 2, cz + e * ht / 2], free))));
    const to = free ? [0.5, 0.4, 0.6, 0.3, 0.7, 0.2, 0.8, 0.1, 0.9].flatMap((f) => [0.5, 0.2, 0.8].map((q) => [x + (w - wd) * (q - 0.5), z + (d - ht) * (f - 0.5)])).find(clear) : [x, z];
    if (to) names.push(s("text", { x: to[0], y: to[1] + 4 * k, "font-size": 12 * k, class: "rb-name" }, text));
  };
  for (const z of v.zones || []) if (z.kind === "dancefloor" && (z.points || []).length > 2) {
    g.append(s("polygon", { points: z.points.map((p) => p.join(",")).join(" "), class: "rb-floor" }));
    const b = boxOf(z.points);
    word("Dance floor", (b.x0 + b.x1) / 2, (b.z0 + b.z1) / 2, b.x1 - b.x0, b.z1 - b.z0, z.points);
  }
  const st = v.stage;
  if (st && st.width) {
    g.append(s("rect", { x: st.x - st.width / 2, y: st.z, width: st.width, height: st.depth, class: "rb-stage" }));
    word("Stage", st.x, st.z + st.depth / 2, st.width, st.depth, []);
  }
  const high = (o) => (o.kind === "riser" ? 0 : o.kind === "balcony" ? 2 : 1);
  for (const o of [...(v.objects || [])].sort((a, b) => high(a) - high(b))) {
    if (o.kind === "mark" || o.kind === "haze") continue;
    g.append(s("g", { transform: `translate(${o.x},${o.z}) rotate(${o.rot || 0})` }, ...piece(o), s("title", {}, o.name || NAMES[o.kind] || o.kind.replace(/_/g, " "))));
    const over = Math.abs((o.rot || 0) % 180) > 45;
    if (["bar", "balcony"].includes(o.kind)) word(NAMES[o.kind], o.x, o.z, over ? o.d : o.w, over ? o.w : o.d);
  }
  for (const r of v.rigging || []) {
    if (["stand", "base", "tower"].includes(r.kind)) { g.append(s("rect", { x: r.a[0] - 0.2, y: r.a[2] - 0.2, width: 0.4, height: 0.4, class: "rb-truss" })); continue; }
    const n = r.bend ? Math.max(2, Math.ceil(Math.abs(r.bend) / 8)) : 1, pts = Array.from({ length: n + 1 }, (_, i) => curveAt(r, i / n));
    const line = (cls, more = {}) => s("polyline", { points: pts.map((p) => `${p[0]},${p[2]}`).join(" "), class: cls, ...more });
    if (r.kind === "truss") g.append(line("rb-truss-edge", { "stroke-width": 0.36 }), line("rb-truss-in", { "stroke-width": 0.24 }), line("rb-truss-web", { "stroke-width": 0.24 }));
    else g.append(line("rb-pipe"));
  }
  for (const l of lights) g.append(s("circle", { cx: l.x || 0, cy: l.z || 0, r: 3.4 * k, class: "rb-light" }));
  g.append(...names);
  return g;
}

// ----------------------------------------------------------------- the board
/** The board: `onChange(why)` after every finished change ("walls", "plan").
 *  Gives {el, get, setWalls, setThings, setPlan, drawNew, undo, size, ok}. */
export function roomBoard({ onChange = () => {}, onDrop = null } = {}) {
  let pts = [], closed = false, things = null, lights = [], plan = null, past = [], picked = null, view = null, drag = null, ghost = null, scaling = null, W = 640, H = 460;
  const svg = s("svg", { class: "rb-svg", tabindex: "0", role: "application", "aria-label": "The room's plan from above" });
  const bar = h("div.rb-pick"), says = h("div.rb-says"), size = h("div.rb-size");
  const back = h("button.rb-key", { type: "button", title: "Undo the last change", "aria-label": "Undo the last change", onclick: () => undo() }, icon("undo"));
  const zoomKeys = h("div.rb-keys", back,
    h("button.rb-key", { type: "button", title: "Closer", "aria-label": "Closer", onclick: () => zoom(0.8) }, icon("plus")),
    h("button.rb-key", { type: "button", title: "Further away", "aria-label": "Further away", onclick: () => zoom(1.25) }, h("i.rb-minus")),
    h("button.rb-key", { type: "button", title: "The whole room", "aria-label": "The whole room", onclick: () => { fit(); paint(); } }, icon("centre")));
  const el = h("div.rb", svg, says, zoomKeys, size, bar);

  const k = () => Math.max(view.w / W, view.h / H);                       // metres in one pixel of the screen
  const seen = () => { const q = k(); return { x: view.x + view.w / 2 - (W * q) / 2, z: view.z + view.h / 2 - (H * q) / 2, w: W * q, h: H * q }; };
  const at = (e) => { const b = svg.getBoundingClientRect(), v = seen(); return [v.x + ((e.clientX - b.left) / b.width) * v.w, v.z + ((e.clientY - b.top) / b.height) * v.h]; };
  const step = () => { const q = k(); return q < 0.03 ? 0.1 : q < 0.07 ? 0.25 : 0.5; };
  const keep = () => { past.push(JSON.stringify({ pts, closed })); if (past.length > 60) past.shift(); };
  const fit = () => {
    const b = pts.length > 2 ? boxOf(pts) : plan ? { x0: plan.x - plan.width / 2, x1: plan.x + plan.width / 2, z0: plan.z - plan.width / plan.aspect / 2, z1: plan.z + plan.width / plan.aspect / 2 } : { x0: -10, x1: 10, z0: -2, z1: 14 };
    const w = Math.max(4, b.x1 - b.x0), d = Math.max(4, b.z1 - b.z0), q = Math.max(w / Math.max(80, W - 120), d / Math.max(80, H - 118));
    view = { x: (b.x0 + b.x1) / 2 - (W * q) / 2, z: (b.z0 + b.z1) / 2 - (H * q) / 2, w: W * q, h: H * q };
  };
  const zoom = (f, p = null) => {
    const v = seen(), c = p || [v.x + v.w / 2, v.z + v.h / 2], g = Math.max(0.15, Math.min(8, (v.w * f) / 40)) * 40 / v.w;
    view = { x: c[0] - (c[0] - v.x) * g, z: c[1] - (c[1] - v.z) * g, w: v.w * g, h: v.h * g };
    paint();
  };
  // a corner put down near the edge: the board opens up on that side
  const room4 = (p) => {
    const v = seen(), m = 0.1;
    if (p[0] < v.x + v.w * m || p[0] > v.x + v.w * (1 - m) || p[1] < v.z + v.h * m || p[1] > v.z + v.h * (1 - m)) {
      const b = boxOf([...pts, p]), w = Math.max(v.w, (b.x1 - b.x0) * 1.5), d = Math.max(v.h, (b.z1 - b.z0) * 1.5), q = Math.max(w / W, d / H);
      view = { x: (b.x0 + b.x1) / 2 - (W * q) / 2, z: (b.z0 + b.z1) / 2 - (H * q) / 2, w: W * q, h: H * q };
    }
  };
  const done = (why = "walls") => { paint(); onChange(why); };
  const undo = () => {
    const last = past.pop();
    if (!last) return;
    ({ pts, closed } = JSON.parse(last));
    picked = null; ghost = null;
    done();
  };
  const small = (i) => lengthOf(pts[i], pts[(i + 1) % pts.length]) / k() < 26;   // (a piece of a rounded corner: no handle, no number)
  let soft = [];                                                          // (corners that are bits of a curve)
  const cornerOk = (i) => !soft[i] && !(small(i) && small((i - 1 + pts.length) % pts.length));
  const wallOk = (i) => !small(i) && !(soft[i] && soft[(i + 1) % pts.length]);
  const wrong = () => (pts.length > 3 || !closed ? crossing(pts, closed) : null);

  // --------------------------------------------------------------- painting
  function paint() {
    if (!view) fit();
    soft = closed ? curved(pts) : [];
    const q = k(), v = seen(), kids = [];
    svg.setAttribute("viewBox", `${v.x} ${v.z} ${v.w} ${v.h}`);
    // graph paper: a line a metre (or five, from far), stronger every five
    const fine = q < 0.09 ? 1 : 5, x0 = Math.floor(v.x / fine) * fine, z0 = Math.floor(v.z / fine) * fine;
    let a = "", b = "";
    for (let x = x0; x <= v.x + v.w; x += fine) { const d = `M${x},${v.z}v${v.h}`; if (Math.round(x) % (fine * 5)) a += d; else b += d; }
    for (let z = z0; z <= v.z + v.h; z += fine) { const d = `M${v.x},${z}h${v.w}`; if (Math.round(z) % (fine * 5)) a += d; else b += d; }
    kids.push(s("path", { d: a, class: "rb-grid" }), s("path", { d: b, class: "rb-grid five" }));
    if (plan && plan.src) kids.push(s("image", { href: plan.src, x: plan.x - plan.width / 2, y: plan.z - plan.width / plan.aspect / 2, width: plan.width, height: plan.width / plan.aspect, opacity: plan.opacity, preserveAspectRatio: "none", transform: plan.rot ? `rotate(${plan.rot} ${plan.x} ${plan.z})` : null, class: plan.dark ? null : "rb-plan" }));
    const bad = wrong();
    if (closed && pts.length > 2) {
      const line = pts.map((p) => p.join(",")).join(" ");
      kids.push(s("polygon", { points: line, class: "rb-room" + (plan ? " over" : "") }));
      if (things && !bad) kids.push(contents(things, lights, q));
      kids.push(s("polygon", { points: line, class: "rb-wall" }));
    } else if (pts.length) kids.push(s("polyline", { points: pts.map((p) => p.join(",")).join(" "), class: "rb-wall open" }));
    if (bad) for (const i of bad) { const c = pts[i], d = pts[(i + 1) % pts.length]; kids.push(s("line", { x1: c[0], y1: c[1], x2: d[0], y2: d[1], class: "rb-wall bad" })); }
    // the wall that is picked, the pointer's own line while drawing
    if (picked && picked.wall !== undefined && pts.length > picked.wall) { const c = pts[picked.wall], d = pts[(picked.wall + 1) % pts.length]; kids.push(s("line", { x1: c[0], y1: c[1], x2: d[0], y2: d[1], class: "rb-wall on" })); }
    if (ghost) {
      for (const l of ghost.lines || []) kids.push(s("line", l.k === "x" ? { x1: l.at, x2: l.at, y1: l.to[1], y2: ghost.p[1], class: "rb-guide" } : { y1: l.at, y2: l.at, x1: l.to[0], x2: ghost.p[0], class: "rb-guide" }));
      if (pts.length && !closed) { const c = pts[pts.length - 1]; kids.push(s("line", { x1: c[0], y1: c[1], x2: ghost.p[0], y2: ghost.p[1], class: "rb-wall next" }), ghost.hint ? "" : tag(c, ghost.p, q, true)); }
      if (!closed && !ghost.hint) kids.push(s("circle", { cx: ghost.p[0], cy: ghost.p[1], r: (ghost.close ? 9 : 5) * q, class: "rb-corner" + (ghost.close ? " close" : " next") }));
    }
    // lengths on the walls: outside them, and typed where they stand
    const n = pts.length, walls = closed ? n : n - 1;
    for (let i = 0; i < walls; i++) if (wallOk(i)) kids.push(tag(pts[i], pts[(i + 1) % n], q, false, i));
    pts.forEach((p, i) => { if (cornerOk(i) || !closed) kids.push(s("circle", { cx: p[0], cy: p[1], r: (picked && picked.corner === i ? 6.5 : 4.5) * q, class: "rb-corner" + (picked && picked.corner === i ? " on" : ""), "data-corner": i })); });
    // which end is which
    if (closed && n > 2) {
      // (by where the DJ really is, as the 3D writes it on the floor)
      const o = boxOf(pts), u = crowdWay(djFront(things));
      const end = (way, text) => {
        const x = way[0] ? (way[0] < 0 ? o.x0 - 58 * q : o.x1 + 58 * q) : (o.x0 + o.x1) / 2, y = way[1] ? (way[1] < 0 ? o.z0 - 37 * q : o.z1 + 45 * q) : (o.z0 + o.z1) / 2;
        kids.push(s("text", { x, y, "font-size": 12 * q, class: "rb-end", ...(way[0] ? { transform: `rotate(${way[0] < 0 ? -90 : 90} ${x} ${y})` } : {}) }, text));
      };
      end([-u[0], -u[1]], "STAGE / DJ END"); end(u, "AUDIENCE END");
    }
    if (scaling) kids.push(s("line", { x1: scaling.a[0], y1: scaling.a[1], x2: scaling.b[0], y2: scaling.b[1], class: "rb-measure" }), ...["a", "b"].map((e) => s("g", { transform: `translate(${scaling[e]})`, class: "rb-grab", "data-end": e }, s("circle", { r: 13 * q }), s("path", { d: `M${-6 * q},0H${6 * q}M0,${-6 * q}V${6 * q}` }))));
    svg.replaceChildren(...kids);
    svg.classList.toggle("traced", !!plan);
    back.disabled = !past.length;
    const b4 = closed && n > 2 ? boxOf(pts) : null;
    size.replaceChildren(...(b4 ? [h("b", `${m1(b4.x1 - b4.x0)} × ${m1(b4.z1 - b4.z0)} m`), h("span", `${Math.round(areaOf(pts))} m²`)] : []));
    says.replaceChildren(...(scaling ? [] : bad ? [h("span.bad", "Two walls cross. Pull them apart.")] : closed ? [] : [h("span", !pts.length ? "Click the first corner" : pts.length < 3 ? "Click the next corner, or type how long the wall is" : "Click the first corner again to close the room")]));
    paintBar();
  }
  // a wall's length, on its outer side
  function tag(a, b, q, live = false, i = null) {
    const len = lengthOf(a, b), text = `${m1(len)} m`, g = s("g", { class: "rb-len" + (live ? " live" : "") + (picked && picked.wall === i && i !== null ? " on" : ""), "data-len": i });
    if (len < 0.05) return g;
    let nx = -(b[1] - a[1]) / len, nz = (b[0] - a[0]) / len;
    const mx = (a[0] + b[0]) / 2, mz = (a[1] + b[1]) / 2;
    if (pts.length > 2 && closed) { let inn = false; for (let j = 0, l = pts.length - 1; j < pts.length; l = j++) { const [xi, zi] = pts[j], [xj, zj] = pts[l], px = mx + nx * 0.05, pz = mz + nz * 0.05; if (zi > pz !== zj > pz && px < ((xj - xi) * (pz - zi)) / (zj - zi) + xi) inn = !inn; } if (inn) { nx = -nx; nz = -nz; } } else if (nz > 0 || (nz === 0 && nx > 0)) { nx = -nx; nz = -nz; }
    const wd = (text.length * 6.4 + 12) * q, ht = 20 * q, off = (13 + Math.abs(nx) * (text.length * 3.2 + 2)) * q;
    g.setAttribute("transform", `translate(${mx + nx * off},${mz + nz * off})`);
    g.append(s("rect", { x: -wd / 2, y: -ht / 2, width: wd, height: ht, rx: 4 * q }), s("text", { y: 4.3 * q, "font-size": 12.5 * q }, text));
    return g;
  }
  // what is picked: its own keys, under the plan
  let barFor = "";
  function paintBar() {
    const key = scaling ? "scale" : picked ? JSON.stringify(picked) + pts.length + (picked.wall !== undefined ? m1(lengthOf(pts[picked.wall], pts[(picked.wall + 1) % pts.length])) : "") : !closed && pts.length ? "next" : "";
    bar.hidden = !key;
    if (key === barFor) return;
    barFor = key;
    if (!key) { bar.replaceChildren(); return; }
    const num = (value, go, ph = "") => { const i = h("input.input", { type: "text", inputmode: "decimal", value, placeholder: ph, onkeydown: (e) => { e.stopPropagation(); if (e.key === "Enter") { e.preventDefault(); go(typed(i.value), i); } }, onchange: () => { if (value !== "") go(typed(i.value), i); } }); return i; };
    if (key === "scale") {
      const i = num("", (v) => v > 0 && setScale(v), "metres");
      bar.replaceChildren(h("span", "Drag the two ends onto something you know the length of. It is really"), i, h("span", "m"), h("button.btn.small.primary", { type: "button", onclick: () => { const v = typed(i.value); if (v > 0) setScale(v); else i.focus(); } }, "Set the size"));
      setTimeout(() => i.focus(), 30);
    } else if (key === "next") {
      const i = num("", (v) => { if (v > 0) { typeWall(v); } }, "metres");
      bar.replaceChildren(h("span", "This wall is"), i, h("span", "m"), h("button.btn.small", { type: "button", onclick: () => { const v = typed(i.value); if (v > 0) typeWall(v); else i.focus(); } }, "Put it"));
      bar.onType = i;
    } else if (picked.wall !== undefined) {
      const w = picked.wall, len = lengthOf(pts[w], pts[(w + 1) % pts.length]);
      const i = num(m1(len), (v) => { if (v >= 0.2 && Math.abs(v - len) > 0.004) { keep(); pts = setLength(pts, w, v); done(); } });
      bar.replaceChildren(h("b", "Wall"), i, h("span", "m"), h("button.btn.small", { type: "button", onclick: () => { keep(); const a = pts[w], b = pts[(w + 1) % pts.length]; pts.splice(w + 1, 0, along(a, b, Math.round((len / 2) * 10) / 10)); picked = { corner: w + 1 }; done(); } }, icon("plus"), "Corner in it"));
      if (picked.type) { picked.type = false; setTimeout(() => { i.focus(); i.select(); }, 30); }
    } else {
      const c = picked.corner, i = num("1", (v) => round(v));
      const round = (v) => { if (!(v > 0)) return; keep(); pts = roundCorner(pts, c, v); picked = null; done(); };
      bar.replaceChildren(h("b", "Corner"), h("button.btn.small", { type: "button", onclick: () => round(typed(i.value) || 1) }, "Round it"), i, h("span", "m"),
        h("button.btn.small", { type: "button", disabled: pts.length < 4, onclick: () => { keep(); pts.splice(c, 1); picked = null; done(); } }, "Take it out"));
    }
  }
  // where the next wall goes when only lengths are typed: round the corner,
  // the way the last one turned (so 14, 9, 14 draws a room)
  const onward = () => {
    const n = pts.length, c = pts[n - 1], b = pts[n - 2], a = pts[n - 3];
    if (!b) return [c[0] + 1.5, c[1]];
    const dx = c[0] - b[0], dz = c[1] - b[1], l = Math.hypot(dx, dz) || 1, left = a && (b[0] - a[0]) * dz - (b[1] - a[1]) * dx < 0 ? -1 : 1;
    return [c[0] - (dz / l) * 1.5 * left, c[1] + (dx / l) * 1.5 * left];
  };
  const typeWall = (v) => {
    const from = pts[pts.length - 1], to = ghost && !ghost.close ? ghost.p : onward();
    keep();
    const p = along(from, to, v);
    if (pts.length > 2 && lengthOf(p, pts[0]) < 0.02) { closed = true; pts = tidy(pts); ghost = null; view = null; barFor = ""; done(); return; }
    pts.push(p); ghost = { p: onward(), lines: [], hint: true }; room4(p); barFor = "";
    done("drawing");
    if (bar.onType && bar.onType.isConnected) bar.onType.focus();
  };
  const setScale = (real) => {
    const len = lengthOf(scaling.a, scaling.b);
    if (len < 0.05) return;
    const f = real / len;
    plan = { ...plan, width: plan.width * f };                           // (about its middle, which stays)
    scaling = null; barFor = ""; view = null;
    done("plan");
  };

  // ------------------------------------------------------------- the pointer
  const reach = (e) => (e.pointerType === "touch" ? 22 : 11) * k();
  const nearCorner = (p, r) => { let best = null; pts.forEach((c, i) => { const d = lengthOf(p, c); if (d <= r && (cornerOk(i) || !closed) && (!best || d < best.d)) best = { i, d }; }); return best ? best.i : null; };
  const nearWall = (p, r) => { let best = null; for (let i = 0; i < pts.length; i++) { const a = pts[i], b = pts[(i + 1) % pts.length], l = lengthOf(a, b); if (!wallOk(i)) continue; const t = Math.max(0, Math.min(1, ((p[0] - a[0]) * (b[0] - a[0]) + (p[1] - a[1]) * (b[1] - a[1])) / (l * l || 1))); const d = lengthOf(p, [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t]); if (d <= r && (!best || d < best.d)) best = { i, d }; } return best ? best.i : null; };
  const aim = (e) => {
    const p = at(e);
    if (pts.length > 2 && lengthOf(p, pts[0]) < reach(e) * 1.2) return { p: pts[0], lines: [], close: true };
    return snap(p, { from: pts[pts.length - 1] || null, others: pts, step: step(), near: 7 * k(), square: !e.altKey });
  };
  svg.addEventListener("pointerdown", (e) => {
    if (e.button > 0 && e.button !== 1) return;
    svg.focus({ preventScroll: true });
    const p = at(e), from = { x: e.clientX, y: e.clientY };
    if (e.button === 1) { drag = { pan: seen(), from }; svg.setPointerCapture(e.pointerId); e.preventDefault(); return; }
    if (scaling) {
      const end = lengthOf(p, scaling.a) < lengthOf(p, scaling.b) ? "a" : "b";
      if (lengthOf(p, scaling[end]) < reach(e) * 2) { drag = { end }; svg.setPointerCapture(e.pointerId); } else { drag = { pan: seen(), from }; svg.setPointerCapture(e.pointerId); }
      return;
    }
    if (!closed) { ghost = aim(e); drag = { put: true, from }; svg.setPointerCapture(e.pointerId); paint(); return; }
    const len = e.target.closest && e.target.closest("[data-len]");
    if (len && len.dataset.len !== "null" && len.dataset.len !== undefined) { picked = { wall: +len.dataset.len, type: true }; barFor = ""; paint(); e.preventDefault(); return; }
    const c = nearCorner(p, reach(e)), w = c === null ? nearWall(p, reach(e)) : null;
    if (c !== null) { picked = { corner: c }; drag = { corner: c, was: pts.map((q) => [...q]), from }; } else if (w !== null) { picked = { wall: w }; drag = { wall: w, was: pts.map((q) => [...q]), start: p, from }; } else { picked = null; drag = { pan: seen(), from }; }
    svg.setPointerCapture(e.pointerId);
    paint();
  });
  svg.addEventListener("pointermove", (e) => {
    if (!drag) {
      if (!closed && !scaling) { ghost = aim(e); paint(); return; }
      if (closed && !scaling && e.pointerType === "mouse") { const p = at(e), c = nearCorner(p, reach(e)), w = c === null ? nearWall(p, reach(e)) : null; svg.style.cursor = c !== null ? "move" : w !== null ? wallCursor(w) : ""; }
      return;
    }
    const moved = drag.moved || Math.hypot(e.clientX - (drag.from || { x: e.clientX }).x, e.clientY - (drag.from || { y: e.clientY }).y) > 4;
    if (drag.end) { scaling[drag.end] = at(e); paint(); return; }
    if (drag.pan) { if (!moved) return; drag.moved = true; const q = k(); view = { ...drag.pan, x: drag.pan.x - (e.clientX - drag.from.x) * q, z: drag.pan.z - (e.clientY - drag.from.y) * q }; paint(); return; }
    if (drag.put) { ghost = aim(e); paint(); return; }
    if (!moved) return;
    if (!drag.moved) { drag.moved = true; past.push(JSON.stringify({ pts: drag.was, closed })); }
    if (drag.corner !== undefined) {
      const n = pts.length, others = drag.was.filter((_, i) => i !== drag.corner), was = drag.was[drag.corner];
      const got = snap(at(e), { others, step: step(), near: 7 * k(), square: false });
      pts = drag.was.map((q) => [...q]);
      pts[drag.corner] = got.p;
      // two square walls meet here: they stay square, their other ends come along
      if (!e.altKey && n > 3) for (const j of [(drag.corner + 1) % n, (drag.corner - 1 + n) % n]) for (const ax of [0, 1]) if (Math.abs(drag.was[j][ax] - was[ax]) < 0.02) pts[j][ax] = got.p[ax];
      ghost = got;
    } else {
      const a = drag.was[drag.wall], b = drag.was[(drag.wall + 1) % pts.length], l = lengthOf(a, b) || 1, nx = -(b[1] - a[1]) / l, nz = (b[0] - a[0]) / l, p = at(e);
      let d = (p[0] - drag.start[0]) * nx + (p[1] - drag.start[1]) * nz;
      const st = step();
      if (Math.abs(nx) > 0.999 || Math.abs(nz) > 0.999) {
        // a straight wall comes to rest on the grid, or in line with another corner
        const ax = Math.abs(nx) > 0.5 ? 0 : 1, sg = ax ? Math.sign(nz) : Math.sign(nx), raw = a[ax] + d * sg;
        const line = drag.was.find((q, i) => i !== drag.wall && i !== (drag.wall + 1) % pts.length && Math.abs(q[ax] - raw) < 7 * k());
        d = ((line ? line[ax] : Math.round(raw / st) * st) - a[ax]) * sg;
      } else d = Math.round(d / st) * st;
      pts = pushWall(drag.was, drag.wall, d);
    }
    paint();
  });
  const wallCursor = (w) => { const a = pts[w], b = pts[(w + 1) % pts.length], r = Math.abs(Math.atan2(b[1] - a[1], b[0] - a[0]) * 180 / Math.PI) % 180; return r < 22 || r > 158 ? "ns-resize" : r > 68 && r < 112 ? "ew-resize" : "move"; };
  const up = (e) => {
    const d = drag;
    drag = null;
    if (!d) return;
    if (d.put && e.type === "pointerup") {
      const g = aim(e);
      if (g.close) { keep(); closed = true; pts = tidy(pts); ghost = null; view = null; done(); return; }
      const last = pts[pts.length - 1];
      if (!last || lengthOf(last, g.p) > 0.05) { keep(); pts.push(g.p); ghost = null; room4(g.p); done("drawing"); }
      return;
    }
    ghost = null;
    if (d.end) return;
    if (d.moved && (d.corner !== undefined || d.wall !== undefined)) { const n = pts.length; pts = tidy(pts); if (pts.length !== n) picked = null; const b = boxOf(pts), v = seen(); if (b.x0 < v.x || b.x1 > v.x + v.w || b.z0 < v.z || b.z1 > v.z + v.h) view = null; done(); } else paint();
  };
  svg.addEventListener("pointerup", up);
  svg.addEventListener("pointercancel", up);
  svg.addEventListener("pointerleave", () => { if (!drag && ghost) { ghost = null; paint(); } });
  svg.addEventListener("wheel", (e) => { e.preventDefault(); zoom(e.deltaY > 0 ? 1.12 : 0.89, at(e)); }, { passive: false });
  svg.addEventListener("contextmenu", (e) => {
    e.preventDefault();
    if (!closed || scaling) return;
    const p = at(e), c = nearCorner(p, reach(e) * 1.4), w = c === null ? nearWall(p, reach(e) * 1.4) : null;
    if (c === null && w === null) return;
    picked = c !== null ? { corner: c } : { wall: w };
    paint();
    menu(e, c !== null ? [{ icon: "loop", label: "Round this corner, 1 m", run: () => { keep(); pts = roundCorner(pts, c, 1); picked = null; done(); } }, pts.length > 3 ? { icon: "bin", label: "Take this corner out", run: () => { keep(); pts.splice(c, 1); picked = null; done(); } } : null].filter(Boolean)
      : [{ icon: "pen", label: "Type its length…", run: () => { picked = { wall: w, type: true }; barFor = ""; paint(); } }, { icon: "plus", label: "Put a corner here", run: () => { keep(); const a = pts[w], b = pts[(w + 1) % pts.length]; pts.splice(w + 1, 0, along(a, b, Math.round(lengthOf(a, p) * 10) / 10)); picked = { corner: w + 1 }; done(); } }]);
  });
  svg.addEventListener("keydown", (e) => {
    if (/^[0-9.,]$/.test(e.key) && !closed && pts.length && bar.onType && bar.onType.isConnected) { bar.onType.focus(); return; }
    if ((e.key === "Backspace" || e.key === "Delete") && !closed && pts.length) { e.preventDefault(); e.stopPropagation(); undo(); }
    if ((e.key === "z" || e.key === "Z") && (e.ctrlKey || e.metaKey)) { e.preventDefault(); e.stopPropagation(); undo(); }
  });
  if (onDrop) {
    el.addEventListener("dragover", (e) => { e.preventDefault(); el.classList.add("over"); });
    el.addEventListener("dragleave", () => el.classList.remove("over"));
    el.addEventListener("drop", (e) => { e.preventDefault(); el.classList.remove("over"); if (e.dataTransfer.files[0]) onDrop(e.dataTransfer.files[0]); });
  }
  new ResizeObserver(() => { const b = svg.getBoundingClientRect(); if (b.width < 20 || (Math.abs(b.width - W) < 1 && Math.abs(b.height - H) < 1)) return; W = b.width; H = b.height; view = null; paint(); }).observe(svg);

  return {
    el,
    get walls() { return closed ? pts.map((p) => [...p]) : null; },
    get plan() { return plan; },
    ok: () => closed && pts.length > 2 && !wrong() && !scaling,
    size: () => (closed ? boxOf(pts) : null),
    /** Walls from somewhere else (a shape, a size typed): `remember` = Undo brings the ones before back. */
    setWalls(to, { remember = true } = {}) { if (remember && (pts.length || closed)) keep(); pts = to.map((p) => [...p]); closed = true; picked = null; ghost = null; view = null; paint(); },
    resize(w, d) { if (!closed) return; keep(); pts = resize(pts, w, d); picked = null; view = null; paint(); },
    /** What stands in it.  The engine puts a built room round the middle: the board follows. */
    setThings(v, ls = [], from = null) {
      things = v; lights = ls;
      if (from && closed) { const a = boxOf(from), b = boxOf(pts), dx = (a.x0 + a.x1) / 2 - (b.x0 + b.x1) / 2, dz = a.z0 - b.z0; if (Math.abs(dx) > 0.002 || Math.abs(dz) > 0.002) { pts = pts.map(([x, z]) => [Math.round((x + dx) * 1000) / 1000, Math.round((z + dz) * 1000) / 1000]); if (view) view = { ...view, x: view.x + dx, z: view.z + dz }; if (plan) plan = { ...plan, x: plan.x + dx, z: plan.z + dz }; } }
      paint();
    },
    /** A floor plan under the drawing: {src, width, aspect, x, z, opacity}; `ask`: its size isn't known yet. */
    setPlan(p, { ask = false } = {}) {
      plan = p; view = null; barFor = "";
      if (p && ask) { closed = false; pts = []; scaling = { a: [p.x - p.width * 0.25, p.z], b: [p.x + p.width * 0.25, p.z] }; } else scaling = null;
      paint();
    },
    planSize() { if (!plan) return; scaling = { a: [plan.x - plan.width * 0.25, plan.z], b: [plan.x + plan.width * 0.25, plan.z] }; barFor = ""; paint(); },
    fade(o) { if (plan) { plan = { ...plan, opacity: o }; paint(); } },
    drawNew() { if (pts.length) keep(); pts = []; closed = false; picked = null; ghost = null; things = null; view = null; paint(); svg.focus({ preventScroll: true }); },
    undo, paint,
  };
}
