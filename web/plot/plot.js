// Paperwork, straight from the drawing: the light plot (the room from
// above - stage, zones, rigging - with a symbol per light, its number and
// its DMX address, a legend and a title block), the patch sheet (every
// light by universe and address) and the rigging (pieces, loads, parts).
// Print it or "Save as PDF" from the browser's print dialog.
import { act } from "/app/core/api.js";

const NS = "http://www.w3.org/2000/svg";
const $ = (s) => document.querySelector(s);
let data = null;

function el(tag, attrs = {}, ...kids) {
  const e = document.createElementNS(NS, tag);
  for (const [k, v] of Object.entries(attrs)) if (v !== undefined && v !== null) e.setAttribute(k, v);
  for (const k of kids) if (k) e.append(k);
  return e;
}
function hx(tag, attrs = {}, ...kids) {
  if (attrs === null || typeof attrs !== "object" || attrs instanceof Node) { kids.unshift(attrs); attrs = {}; }
  const e = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs)) {
    if (k === "class") e.className = v; else if (v !== undefined && v !== null) e.setAttribute(k, v);
  }
  for (const k of kids) if (k !== null && k !== undefined && k !== false) e.append(k instanceof Node ? k : document.createTextNode(String(k)));
  return e;
}

// ------------------------------------------------------------ symbols
// One symbol per kind of light, drawn in a 1 x 1 box around (0, 0), in the
// USITT spirit: outline for a plain light, a yoke for a mover, a bar for a
// batten, a diamond for a laser, a star for special effects.
const GROUPS = {
  mover: ["moving_spot", "moving_beam", "moving_hybrid"], wash: ["moving_wash"], mbar: ["moving_bar"],
  par: ["par", "par_can"], profile: ["profile", "fresnel", "followspot"], bar: ["bar", "cyc", "tube", "matrix"],
  panel: ["wash_panel", "blinder"], strobe: ["strobe"], laser: ["laser"], atmos: ["atmos"],
  sfx: ["confetti", "co2", "flame", "spark", "sfx"], scanner: ["scanner"], effect: ["effect"],
};
const GROUP_OF = Object.fromEntries(Object.entries(GROUPS).flatMap(([g, ts]) => ts.map((t) => [t, g])));
const S = { stroke: "#111", "stroke-width": 0.05, fill: "#fff" };

function symbol(type) {
  const g = el("g");
  switch (GROUP_OF[type] || "generic") {
    case "mover":
      g.append(el("path", { d: "M-0.42,-0.1 L-0.42,0.36 L0.42,0.36 L0.42,-0.1", ...S, fill: "none" }),
        el("circle", { r: 0.32, ...S }), el("path", { d: "M-0.2,0 L0.2,0 M0,-0.2 L0,0.2", ...S }));
      break;
    case "wash":
      g.append(el("path", { d: "M-0.42,-0.1 L-0.42,0.36 L0.42,0.36 L0.42,-0.1", ...S, fill: "none" }),
        el("circle", { r: 0.32, ...S, fill: "#ddd" }));
      break;
    case "mbar":
      g.append(el("rect", { x: -0.5, y: -0.16, width: 1, height: 0.32, rx: 0.06, ...S }),
        ...[-0.3, 0, 0.3].map((x) => el("circle", { cx: x, r: 0.1, ...S })));
      break;
    case "par":
      g.append(el("circle", { r: 0.3, ...S }), el("circle", { r: 0.18, ...S, fill: "none" }));
      break;
    case "profile":
      g.append(el("path", { d: "M-0.22,-0.45 L0.22,-0.45 L0.22,0.2 L0.34,0.45 L-0.34,0.45 L-0.22,0.2 Z", ...S }));
      break;
    case "bar":
      g.append(el("rect", { x: -0.55, y: -0.12, width: 1.1, height: 0.24, ...S }),
        ...[-0.37, -0.12, 0.12, 0.37].map((x) => el("circle", { cx: x, r: 0.07, ...S, fill: "#111" })));
      break;
    case "panel":
      g.append(el("rect", { x: -0.32, y: -0.32, width: 0.64, height: 0.64, ...S }),
        el("circle", { cx: -0.13, r: 0.1, ...S }), el("circle", { cx: 0.13, r: 0.1, ...S }));
      break;
    case "strobe":
      g.append(el("rect", { x: -0.34, y: -0.22, width: 0.68, height: 0.44, ...S }),
        el("path", { d: "M-0.08,-0.16 L0.06,-0.02 L-0.06,0.02 L0.08,0.16", ...S, fill: "none" }));
      break;
    case "laser":
      g.append(el("path", { d: "M0,-0.38 L0.38,0 L0,0.38 L-0.38,0 Z", ...S }), el("path", { d: "M0,0 L0,-0.6", ...S, "stroke-dasharray": "0.08 0.06" }));
      break;
    case "atmos":
      g.append(el("rect", { x: -0.4, y: -0.25, width: 0.8, height: 0.5, rx: 0.12, ...S }),
        el("path", { d: "M-0.2,0.02 q0.1,-0.14 0.2,0 q0.1,0.14 0.2,0", ...S, fill: "none" }));
      break;
    case "sfx": {
      const pts = Array.from({ length: 10 }, (_, i) => {
        const r = i % 2 ? 0.16 : 0.4, a = -Math.PI / 2 + i * Math.PI / 5;
        return `${(r * Math.cos(a)).toFixed(3)},${(r * Math.sin(a)).toFixed(3)}`;
      });
      g.append(el("polygon", { points: pts.join(" "), ...S }));
      break;
    }
    case "scanner":
      g.append(el("rect", { x: -0.2, y: -0.45, width: 0.4, height: 0.7, ...S }), el("path", { d: "M-0.2,0.25 L0.2,0.25 L0,0.45 Z", ...S }));
      break;
    case "effect":
      g.append(el("circle", { r: 0.34, ...S }), ...[0, 1, 2, 3, 4, 5].map((i) =>
        el("circle", { cx: 0.2 * Math.cos(i * Math.PI / 3), cy: 0.2 * Math.sin(i * Math.PI / 3), r: 0.06, ...S, fill: "#111" })));
      break;
    default:
      g.append(el("circle", { r: 0.3, ...S }), el("text", { y: 0.1, "text-anchor": "middle", "font-size": 0.28, fill: "#111" }, document.createTextNode("?")));
  }
  return g;
}

// ------------------------------------------------------------ the plot
function plotSheet(showAddr) {
  const v = data.venue || {};
  const r = v.room || { width: 12, depth: 12, back: -1, cx: 0 };
  const x0 = (r.cx || 0) - r.width / 2, z0 = r.back ?? -1;
  // a deep room is drawn on its side (stage on the left) to fill the page
  const side = r.depth > r.width * 1.15;
  const P = side ? (x, z) => [z, -x] : (x, z) => [x, z];
  const pts = (list) => list.map(([x, z]) => P(x, z).join(",")).join(" ");
  const box = (cx, cz, w, d) => [[cx - w / 2, cz - d / 2], [cx + w / 2, cz - d / 2], [cx + w / 2, cz + d / 2], [cx - w / 2, cz + d / 2]];
  // (every word has a white edge: it reads over a truss or a wall)
  const HALO = { stroke: "#fff", "stroke-width": 0.14, "stroke-linejoin": "round", "paint-order": "stroke" };
  // an area's name in its corner, clear of the lights in the middle
  const corner = (ps, str, attrs) => {
    const xy = ps.map(([x, z]) => P(x, z)), x = Math.min(...xy.map((q) => q[0])), y = Math.max(...xy.map((q) => q[1]));
    return el("text", { x: x + 0.22, y: y - 0.22, ...HALO, ...attrs }, document.createTextNode(str));
  };
  const pad = 1.2;
  const corners = box((r.cx || 0), z0 + r.depth / 2, r.width, r.depth).map(([x, z]) => P(x, z));
  const minX = Math.min(...corners.map((c) => c[0])), minY = Math.min(...corners.map((c) => c[1]));
  const W = Math.max(...corners.map((c) => c[0])) - minX, H = Math.max(...corners.map((c) => c[1])) - minY;
  const svg = el("svg", { class: "plot", viewBox: `${minX - pad} ${minY - pad} ${W + pad * 2} ${H + pad * 2}`, preserveAspectRatio: "xMidYMid meet" });
  const k = Math.max(0.9, Math.max(r.width, r.depth) / 24);          // symbol size, m
  // walls
  const outline = (r.outline || []).length > 2 ? r.outline : box(r.cx || 0, z0 + r.depth / 2, r.width, r.depth);
  svg.append(el("polygon", { points: pts(outline), fill: "none", stroke: "#111", "stroke-width": 0.12 }));
  // zones and objects, light
  const names = [];
  for (const zn of v.zones || []) {
    if (!(zn.points || []).length) continue;
    svg.append(el("polygon", { points: pts(zn.points), fill: zn.kind === "dancefloor" ? "#eef5fb" : "#f6f6f6", stroke: "#bbb", "stroke-width": 0.04, "stroke-dasharray": "0.2 0.12" }));
    names.push(corner(zn.points, zn.name || zn.kind, { "font-size": 0.38 * k, fill: "#8a8a8a", "font-weight": 600 }));
  }
  const st = v.stage;
  if (st && st.width) {
    svg.append(el("polygon", { points: pts(box(st.x || 0, (st.z || 0) + (st.depth || 2) / 2, st.width, st.depth || 2)), fill: "#e9e9e9", stroke: "#666", "stroke-width": 0.06 }));
    names.push(corner(box(st.x || 0, (st.z || 0) + (st.depth || 2) / 2, st.width, st.depth || 2), "Stage", { "font-size": 0.38 * k, fill: "#6a6a6a", "font-weight": 600 }));
  }
  for (const o of v.objects || []) {
    if (o.kind === "mark") {
      const [px, py] = P(o.x, o.z);
      svg.append(el("path", { d: `M${px - 0.2},${py - 0.2} L${px + 0.2},${py + 0.2} M${px + 0.2},${py - 0.2} L${px - 0.2},${py + 0.2}`, stroke: "#c00", "stroke-width": 0.05 }));
      continue;
    }
    const a = -(o.rot || 0) * Math.PI / 180;
    const cs = box(0, 0, o.w, o.d).map(([dx, dz]) => [o.x + dx * Math.cos(a) - dz * Math.sin(a), o.z + dx * Math.sin(a) + dz * Math.cos(a)]);
    svg.append(el("polygon", { points: pts(cs), fill: "#fafafa", stroke: "#999", "stroke-width": 0.04 }));
  }
  // rigging: truss as a double line, poles as a crossed square
  for (const rg of v.rigging || []) {
    const vertical = Math.abs(rg.a[1] - rg.b[1]) > 0.5 && Math.hypot(rg.a[0] - rg.b[0], rg.a[2] - rg.b[2]) < 0.3;
    const [ax, ay] = P(rg.a[0], rg.a[2]), [bx, by] = P(rg.b[0], rg.b[2]);
    if (vertical) {
      const q = Math.max(0.3, rg.size || 0.3);
      svg.append(el("rect", { x: ax - q / 2, y: ay - q / 2, width: q, height: q, fill: "#fff", stroke: "#111", "stroke-width": 0.05 }),
        el("path", { d: `M${ax - q / 2},${ay - q / 2} L${ax + q / 2},${ay + q / 2}`, stroke: "#111", "stroke-width": 0.03 }));
      continue;
    }
    const w = Math.max(0.12, rg.size || 0.3);
    svg.append(el("line", { x1: ax, y1: ay, x2: bx, y2: by, stroke: "#111", "stroke-width": w }),
      el("line", { x1: ax, y1: ay, x2: bx, y2: by, stroke: "#fff", "stroke-width": Math.max(0.04, w - 0.1) }));
  }
  const named = new Set();
  for (const rg of v.rigging || []) {
    const key = rg.group || rg.id;
    if (named.has(key) || !rg.name) continue;
    named.add(key);
    const members = (v.rigging || []).filter((x) => (x.group || x.id) === key);
    const ends = members.flatMap((x) => [P(x.a[0], x.a[2]), P(x.b[0], x.b[2])]);
    const xs = ends.map((e) => e[0]), ys = ends.map((e) => e[1]);
    const upright = Math.max(...ys) - Math.min(...ys) > Math.max(...xs) - Math.min(...xs);
    const trim = Math.min(rg.a[1], rg.b[1]) - (rg.size || 0.3) / 2;       // its underside
    const label = `${rg.name}${trim > 1 ? ` @ ${trim.toFixed(1)} m` : ""}`;
    // a run across the page: its name to the left; up the page: above it
    svg.append(upright
      ? el("text", { x: (Math.min(...xs) + Math.max(...xs)) / 2, y: Math.min(...ys) - 0.25, "text-anchor": "middle", "font-size": 0.3 * k, fill: "#333", "font-style": "italic", ...HALO }, document.createTextNode(label))
      : el("text", { x: Math.min(...xs) - 0.2, y: ys.reduce((a, e) => a + e, 0) / ys.length + 0.1, "text-anchor": "end", "font-size": 0.3 * k, fill: "#333", "font-style": "italic", ...HALO }, document.createTextNode(label)));
  }
  svg.append(...names);
  // lights: drawn as large as the space to the next one allows.  Each one's
  // number and address go where nothing else is, with a thin line back to the
  // light when that is a little way off.
  const at = data.lights.map((L) => P(L.x, L.z));
  const near = at.map(([x, y], i) => Math.min(9, ...at.map(([a, b], j) => { const d = Math.hypot(a - x, b - y); return j !== i && d > 0.05 ? d : 9; })));
  const size = near.map((d) => Math.max(0.42, Math.min(k, d * 1.15)));
  const taken = at.map(([x, y], i) => [x - size[i] * 0.5, y - size[i] * 0.42, x + size[i] * 0.5, y + size[i] * 0.42, 6]);
  for (const t of svg.querySelectorAll("text")) {                    // the names already there
    const fs = +t.getAttribute("font-size"), w = t.textContent.length * fs * 0.48, x = +t.getAttribute("x"), y = +t.getAttribute("y"), an = t.getAttribute("text-anchor");
    const l = an === "middle" ? x - w / 2 : an === "end" ? x - w : x;
    taken.push([l, y - fs * 0.8, l + w, y + fs * 0.2, 5]);
  }
  for (const rg of v.rigging || []) {                                // over a truss only when there is no better place
    const [ax, ay] = P(rg.a[0], rg.a[2]), [bx, by] = P(rg.b[0], rg.b[2]), q = Math.max(0.12, rg.size || 0.3) / 2;
    taken.push([Math.min(ax, bx) - q, Math.min(ay, by) - q, Math.max(ax, bx) + q, Math.max(ay, by) + q, 1.5]);
  }
  const over = (a, b) => Math.max(0, Math.min(a[2], b[2]) - Math.max(a[0], b[0])) * Math.max(0, Math.min(a[3], b[3]) - Math.max(a[1], b[1]));
  const big = 0.32 * k, small = 0.25 * k, lines = [], syms = [], words = [];
  [...data.lights.keys()].sort((a, b) => near[a] - near[b] || at[a][1] - at[b][1] || at[a][0] - at[b][0]).forEach((i) => {
    const L = data.lights[i], [px, py] = at[i];
    const num = String(L.n), adr = showAddr ? `${L.universe}.${String(L.address).padStart(3, "0")}` : "";
    const nw = num.length * big * 0.52, aw = adr.length * small * 0.47, gap = adr ? big * 0.3 : 0;
    const one = [nw + gap + aw, big * 0.8], two = adr ? [Math.max(nw, aw), big * 0.85 + small] : one;
    let best = null;
    [0, 0.45, 0.95, 1.5, 2.1, 2.8].forEach((far) => {
      for (const [dx, dy, dear] of [[1, 0, 0], [-1, 0, 0.02], [0, -1, 0.04], [0, 1, 0.05], [1, -1, 0.1], [1, 1, 0.1], [-1, -1, 0.12], [-1, 1, 0.12]]) {
        const stack = dx === 0, [w, h2] = stack ? two : one;
        const cx = px + dx * (size[i] * 0.5 + 0.1 * k + far * k * (dy ? 0.8 : 1) + w / 2), cy = py + dy * (size[i] * 0.44 + 0.08 * k + far * k * (dx ? 0.8 : 1) + h2 / 2);
        const r2 = [cx - w / 2 - 0.05, cy - h2 / 2 - 0.05, cx + w / 2 + 0.05, cy + h2 / 2 + 0.05];
        const out = r2[0] < minX - pad || r2[2] > minX + W + pad || r2[1] < minY - pad || r2[3] > minY + H + pad ? 9 : 0;
        // (a line back to the light must not run through another one)
        const run = far ? taken.slice(0, at.length).filter((t, j) => { if (j === i) return false; for (let u = 0.15; u < 1; u += 0.1) { const x = px + (cx - px) * u, y = py + (cy - py) * u; if (x > t[0] && x < t[2] && y > t[1] && y < t[3]) return true; } return false; }).length : 0;
        const cost = taken.reduce((a, t) => a + over(r2, t) * t[4], 0) + far * 0.22 + (far ? 0.12 : 0) + dear + out + run * 1.5;
        if (!best || cost < best.cost - 1e-6) best = { cost, r2, cx, cy, w, h2, stack, far, dx, dy };
      }
    });
    taken.push([...best.r2, 6]);
    const { cx, cy, w, h2 } = best, t0 = (x, y, fs, fill, str, more) => el("text", { x, y, "font-size": fs, fill, ...HALO, ...more }, document.createTextNode(str));
    if (best.far) lines.push(el("line", { x1: px, y1: py, x2: cx - best.dx * w / 2, y2: cy - best.dy * h2 / 2, stroke: "#777", "stroke-width": 0.03 }));
    if (best.stack && adr) words.push(t0(cx, cy - h2 / 2 + big * 0.76, big, "#111", num, { "font-weight": 700, "text-anchor": "middle" }), t0(cx, cy + h2 / 2, small, "#0b4f86", adr, { "text-anchor": "middle" }));
    else {
      words.push(t0(cx - w / 2, cy + big * 0.36, big, "#111", num, { "font-weight": 700 }));
      if (adr) words.push(t0(cx - w / 2 + nw + gap, cy + big * 0.36, small, "#0b4f86", adr));
    }
    const sym = symbol(L.type);
    sym.setAttribute("transform", `translate(${px} ${py}) scale(${size[i]})`);
    syms.push(sym);
  });
  svg.append(...lines, ...syms, ...words);
  // scale bar, and which way the audience is
  const sy = minY + H + 0.7;
  svg.append(el("line", { x1: minX, y1: sy, x2: minX + 2, y2: sy, stroke: "#111", "stroke-width": 0.08 }),
    el("text", { x: minX + 2.2, y: sy + 0.12, "font-size": 0.3 * k, fill: "#111" }, document.createTextNode("2 m")),
    el("text", { x: minX + W, y: sy + 0.12, "text-anchor": "end", "font-size": 0.3 * k, fill: "#666" }, document.createTextNode(side ? "stage ← · audience →" : "stage ↑ · audience ↓")));

  // legend
  const byType = new Map();
  for (const L of data.lights) {
    const k = L.type;
    if (!byType.has(k)) byType.set(k, { label: L.label || k, models: new Map() });
    const m = byType.get(k).models;
    const name = `${L.manufacturer} ${L.model}`.trim();
    m.set(name, (m.get(name) || 0) + 1);
  }
  const legend = hx("div", { class: "legend" }, hx("h3", "Legend"),
    ...[...byType.entries()].map(([t, info]) => {
      const s = el("svg", { viewBox: "-0.6 -0.6 1.2 1.2" });
      s.append(symbol(t));
      return hx("div", { class: "lg" }, s, hx("div", hx("b", info.label),
        ...[...info.models.entries()].map(([n, c]) => hx("small", `${c} × ${n}`))));
    }),
    hx("div", { class: "lg" }, (() => { const s = el("svg", { viewBox: "-0.6 -0.6 1.2 1.2" }); s.append(el("text", { y: 0.1, "text-anchor": "middle", "font-size": 0.4, "font-weight": 700 }, document.createTextNode("12"))); return s; })(),
      hx("div", hx("b", "Light number"), showAddr ? hx("small", "blue: universe.address") : null)));
  const kg = data.rigging.total_kg, watts = data.lights.reduce((a, L) => a + (L.watts || 0), 0);
  const tb = hx("div", { class: "titleblock" },
    hx("div", hx("span", "Show"), data.show || "Untitled show"),
    hx("div", hx("span", "Venue"), v.name || "—"),
    hx("div", hx("span", "Lights"), `${data.lights.length} on ${data.universes.length} universe${data.universes.length === 1 ? "" : "s"}`),
    hx("div", hx("span", "Rigging"), `${kg} kg · ${data.rigging.points} points`),
    hx("div", hx("span", "Date"), new Date().toLocaleDateString(undefined, { day: "numeric", month: "short", year: "numeric" }) + (watts ? ` · ${Math.round(watts)} W` : "")));
  return hx("section", { class: "sheet", id: "sheet-plot" },
    hx("h1", "Light plot"), hx("div", { class: "meta" }, hx("span", `Room ${r.width} × ${r.depth} m, ${r.height} m high`), hx("span", "Seen from above")),
    hx("div", { class: "plotwrap" }, svg, legend), tb);
}

function patchSheet() {
  const rows = [...data.lights].sort((a, b) => a.universe - b.universe || a.address - b.address);
  const body = [];
  let uni = null;
  for (const L of rows) {
    if (L.universe !== uni) {
      uni = L.universe;
      const used = rows.filter((x) => x.universe === uni).reduce((a, x) => a + x.channels, 0);
      body.push(hx("tr", { class: "uni" }, hx("td", { colspan: 10 }, `Universe ${uni} · ${used} of 512 channels`)));
    }
    body.push(hx("tr",
      hx("td", { class: "n" }, hx("b", L.n)), hx("td", `${L.universe}.${String(L.address).padStart(3, "0")}`),
      hx("td", { class: "n" }, `${L.address}–${L.address + Math.max(1, L.channels) - 1}`), hx("td", L.name),
      hx("td", `${L.manufacturer} ${L.model}`), hx("td", L.mode), hx("td", L.label || L.type),
      hx("td", [L.rig, L.hang_label].filter(Boolean).join(" · ") || "—"), hx("td", { class: "n" }, `${L.x}, ${L.y}, ${L.z}`),
      hx("td", { class: "n" }, `${L.kg}${L.kg_known ? "" : "*"}${L.watts ? ` · ${Math.round(L.watts)} W` : ""}`)));
  }
  return hx("section", { class: "sheet", id: "sheet-patch" }, hx("h2", "Patch sheet"),
    rows.length ? hx("table", hx("thead", hx("tr", ...["#", "Addr", "Chans", "Name", "Maker / model", "Mode", "Kind", "Hangs on · how", "x, y, z m", "kg · W"].map((t, i) => hx("th", { class: [0, 2, 8, 9].includes(i) ? "n" : "" }, t)))),
      hx("tbody", ...body)) : hx("p", { class: "empty" }, "No lights patched."),
    hx("p", { class: "meta" }, "* typical weight for the kind of light (its file doesn't say)."));
}

function rigSheet() {
  const rep = data.rigging;
  return hx("section", { class: "sheet", id: "sheet-rig" }, hx("h2", "Rigging"),
    hx("div", { class: "meta" }, hx("span", hx("b", `${rep.total_kg} kg`), " in all"), hx("span", hx("b", rep.points), " pick-up points")),
    rep.rigs.length ? hx("table", hx("thead", hx("tr", ...["Name", "Pieces", "Length m", "Height m", "Own kg", "Lights", "Lights kg", "Total kg", "Points", "kg / point", "Notes"].map((t, i) => hx("th", { class: i && i < 10 ? "n" : "" }, t)))),
      hx("tbody", ...rep.rigs.map((x) => hx("tr",
        hx("td", hx("b", x.name)), hx("td", { class: "n" }, x.pieces), hx("td", { class: "n" }, x.length), hx("td", { class: "n" }, x.trim ?? "—"),
        hx("td", { class: "n" }, x.self_kg), hx("td", { class: "n" }, x.lights.map((l) => l.head).join(", ") || "—"), hx("td", { class: "n" }, x.light_kg),
        hx("td", { class: "n" }, hx("b", x.total_kg)), hx("td", { class: "n" }, x.ground ? "ground" : x.points), hx("td", { class: "n" }, x.per_point_kg ?? "—"),
        hx("td", { class: "warn" }, x.warnings.join("; ")))))) : hx("p", { class: "empty" }, "No rigging."),
    rep.parts.length ? hx("div", hx("h2", "Parts list"), hx("table", hx("tbody", ...rep.parts.map((p) =>
      hx("tr", hx("td", { class: "n" }, hx("b", `${p.count} ×`)), hx("td", p.name), hx("td", typeof p.length === "number" ? `${p.length} m` : p.length || "")))))) : null,
    hx("p", { class: "meta" }, "A guide for planning: typical truss weights, the lights' own from their library files. Your rigger signs off the real loads."));
}

// The handover: one page for a guest operator (the house show) - what each
// cue list and button does, what runs by itself, and what to do when
// something goes wrong.  Written for someone who has never seen the desk.
function handoverSheet() {
  const ho = data.handover || {};
  const lockSay = { locked: "Locked: playing only. GO, faders, buttons and blackout work; nothing can be changed.",
    operate: "Operate: the show runs and you can busk, but the show can't be edited.",
    design: "Not locked: everything can be changed. Lock it (the padlock, top right) before you leave." }[ho.lock] || "";
  const lists = (ho.lists || []).map((L) => hx("div", { class: "ho-list" },
    hx("h3", L.name && L.name !== `Cue list ${L.n}` ? `Cue list ${L.n}: ${L.name}` : `Cue list ${L.n}`),
    hx("p", { class: "meta" }, L.steps ? `Press GO once: it steps by itself${L.loop ? " and loops" : ""}. Release to stop it.` : "Press GO for each next cue. Release to stop it."),
    hx("ol", ...L.cues.map((c) => hx("li", { value: c.n }, c.name, c.fade ? hx("span", { class: "meta" }, ` · ${c.fade}s fade`) : null)),
      L.more ? hx("li", { class: "meta" }, `…and ${L.more} more`) : null)));
  const pages = (ho.pages || []).map((P) => hx("div", { class: "ho-page" }, hx("h3", P.name),
    hx("ul", ...P.buttons.map((b) => hx("li", hx("i", b.slot), b.colour ? hx("span", { class: "sw", style: `background:${b.colour}` }) : hx("span"),
      hx("b", b.label), hx("small", b.how))))));
  return hx("section", { class: "sheet", id: "sheet-handover" },
    hx("h1", `Handover · ${data.show || "Untitled show"}`),
    hx("p", { class: "meta" }, `For the operator tonight. Printed ${new Date().toLocaleString([], { dateStyle: "medium", timeStyle: "short" })}.`),
    hx("h2", "If something goes wrong"),
    hx("ul", { class: "ho-sos" },
      hx("li", hx("b", "Everything off now: "), "BLACKOUT, bottom right on every page. Press it again to bring the lights back."),
      hx("li", hx("b", "Too bright / too much: "), "pull the Master down, on the right."),
      hx("li", hx("b", "A stuck look: "), "hold Release all, above BLACKOUT, then GO the house look again."),
      hx("li", hx("b", "The lights don't answer: "), "top right must say Live. If it says Blind, press Go live."),
      hx("li", hx("b", "The desk froze: "), "close it and start it again. It opens the last show; the lights hold their look meanwhile.")),
    hx("h2", "The desk"),
    hx("ul", hx("li", lockSay + (ho.has_password ? " (It has a password: ask the person who set it up.)" : "")),
      ho.safe_start ? hx("li", `Going live fades the lights up over ${ho.safe_start} seconds: that is normal.`) : null,
      ho.strobe_cap ? hx("li", `Strobes are limited to ${ho.strobe_cap} flashes a second (venue safety).`) : null,
      ho.schedule && ho.schedule.length ? hx("li", "The desk runs by itself at: " + ho.schedule.join("; ") + ".") : null),
    lists.length ? hx("h2", "Cue lists") : null, hx("div", { class: "ho-cols" }, ...lists),
    pages.length ? hx("h2", "Buttons") : null, ...pages,
    !lists.length && !pages.length ? hx("p", { class: "empty" }, "No cue lists or buttons in this show yet.") : null,
    hx("p", { class: "meta" }, "Notes:"), hx("div", { class: "ho-notes" }));
}

function draw() {
  if (!data) return;
  const pages = [];
  if ($("#show-handover").checked) pages.push(handoverSheet());
  if ($("#show-plot").checked) pages.push(plotSheet($("#show-addr").checked));
  if ($("#show-patch").checked) pages.push(patchSheet());
  if ($("#show-rig").checked) pages.push(rigSheet());
  $("#pages").replaceChildren(...(pages.length ? pages : [hx("section", { class: "sheet" }, hx("p", { class: "empty" }, "Pick something to print."))]));
}

async function load() {
  try {
    const r = await act("paperwork", {});
    if (!r.ok) throw new Error(r.error || "no paperwork");
    data = r;
    document.title = `Light Plot · ${r.show || "Untitled show"}`;
    draw();
  } catch (e) {
    $("#pages").replaceChildren(hx("section", { class: "sheet" }, hx("p", { class: "empty" }, `Couldn't load the show: ${e.message}`)));
  }
}

// ?only=handover (Hand over to a guest…): just that sheet
if (new URLSearchParams(location.search).get("only") === "handover") {
  for (const id of ["show-plot", "show-patch", "show-rig"]) $("#" + id).checked = false;
  $("#show-handover").checked = true;
}
for (const id of ["show-plot", "show-patch", "show-rig", "show-addr", "show-handover"]) $("#" + id).addEventListener("change", draw);
$("#reload").addEventListener("click", load);
$("#print").addEventListener("click", () => window.print());
load();
