// The rigging library and the rigging report.
//   Shapes of truss (3D view -> Arrange -> Add): a straight run, a corner, a
//   frame, a circle, an arc... made of real pieces at their real size, put
//   where you press on a plan of the room.
//   Rigging report: the same plan with the pick-up points and what hangs on
//   each, every piece with its weight, and the parts to bring.
import { act } from "../core/api.js";
import { run } from "../core/actions.js";
import { state } from "../core/store.js";
import { h, modal, toast } from "../core/ui.js";
import { arrangeOpen, sheet } from "./arrangepanel.js";

const NS = "http://www.w3.org/2000/svg";
const s = (tag, attrs = {}, ...kids) => {
  const el = document.createElementNS(NS, tag);
  for (const [k, v] of Object.entries(attrs)) if (v !== null && v !== undefined) el.setAttribute(k, v);
  el.append(...kids.filter((k) => k !== null && k !== undefined));
  return el;
};
const RAD = Math.PI / 180;

const SHAPES = [
  ["straight", "Straight", ["length"]],
  ["corner", "Corner", ["width", "depth"]],
  ["frame", "Frame", ["width", "depth"]],
  ["circle", "Circle", ["diameter"]],
  ["arc", "Arc", ["radius", "start", "end"]],
  ["scurve", "S curve", ["radius", "sweep"]],
  ["spiral", "Spiral", ["radius", "radius_end", "turns", "rise"]],
  ["goalpost", "Goal post", ["width", "height"]],
  ["pole", "Tower", ["height"]],
  ["stand", "Stand", ["height"]],
];
const LABEL = { length: "Length", width: "Width", depth: "Depth", diameter: "Across", height: "Height",
  radius: "Radius", start: "From", end: "To", radius_end: "Radius at the top", turns: "Times round",
  rise: "Up each time round", sweep: "Each bend", trim: "Hangs at", rot: "Turned" };
const UNIT = { start: "°", end: "°", sweep: "°", rot: "°", turns: "×" };
const DEF = { length: 4, width: 6, depth: 4, diameter: 4, height: 3, radius: 4, start: 200, end: 340,
  radius_end: 1.5, turns: 2.5, rise: 1.2, sweep: 90 };
const STEP = { start: 15, end: 15, sweep: 15, rot: 15, turns: 0.25, rise: 0.1, trim: 0.1 };
const STANDS = ["pole", "stand"], FLOOR = ["pole", "stand", "goalpost"];

/** A shape's line from above, its middle at 0, 0 (app/room/riglib.py builds it). */
function line(shape, p) {
  const round = (r0, r1, a0, a1) => { const n = Math.max(8, Math.ceil(Math.abs(a1 - a0) / 8)); return Array.from({ length: n + 1 }, (_, i) => { const u = i / n, a = (a0 + (a1 - a0) * u) * RAD, r = r0 + (r1 - r0) * u; return [r * Math.cos(a), r * Math.sin(a)]; }); };
  const w = p.width / 2, d = p.depth;
  switch (shape) {
    case "straight": return [[-p.length / 2, 0], [p.length / 2, 0]];
    case "corner": return [[-w, 0], [w, 0], [w, d]];
    case "frame": return [[-w, -d / 2], [w, -d / 2], [w, d / 2], [-w, d / 2], [-w, -d / 2]];
    case "circle": return round(p.diameter / 2, p.diameter / 2, 0, 360);
    case "arc": return round(p.radius, p.radius, p.start, p.end);
    case "spiral": return round(p.radius, p.radius_end, 0, 360 * p.turns);
    case "goalpost": return [[-w, 0], [w, 0]];
    case "scurve": {
      const pts = [[0, 0]], n = 12, sw = p.sweep * RAD, st = sw * p.radius / n;
      let x = 0, z = 0, a = -sw / 2;
      for (const k of [1, -1]) for (let i = 0; i < n; i++) { a += k * sw / n / 2; x += st * Math.cos(a); z += st * Math.sin(a); a += k * sw / n / 2; pts.push([x, z]); }
      return pts.map(([px, pz]) => [px - x / 2, pz - z / 2]);
    }
    default: return [];
  }
}

const dist = (a, b) => Math.hypot(b[0] - a[0], b[1] - a[1]);
/** Truss from above along `pts` (pixels), `t` wide: its two tubes and the lattice between. */
function truss(pts, t, cls) {
  const g = s("g", { class: "rp-truss " + cls });
  if (pts.length < 2) return g;
  const side = (k) => pts.map((p, i) => {
    const a = pts[Math.max(0, i - 1)], b = pts[Math.min(pts.length - 1, i + 1)], l = dist(a, b) || 1;
    return [p[0] - (b[1] - a[1]) / l * t / 2 * k, p[1] + (b[0] - a[0]) / l * t / 2 * k];
  });
  const L = side(1), R = side(-1), d = (q) => "M" + q.map((p) => p.map((v) => v.toFixed(1)).join(" ")).join("L");
  let web = "", k = 0;
  for (let i = 0; i + 1 < pts.length; i++) {
    const n = Math.max(1, Math.round(dist(pts[i], pts[i + 1]) / Math.max(5, t * 1.1)));
    for (let j = 0; j < n; j++, k++) {
      const at = (S, u) => [S[i][0] + (S[i + 1][0] - S[i][0]) * u, S[i][1] + (S[i + 1][1] - S[i][1]) * u];
      web += d(k % 2 ? [at(L, j / n), at(R, (j + 1) / n)] : [at(R, j / n), at(L, (j + 1) / n)]);
    }
  }
  g.append(s("path", { d: d([...L, ...R.slice().reverse()]) + "Z", class: "rp-body" }), s("path", { d: web, class: "rp-web" }), s("path", { d: d(L) + d(R), class: "rp-tube" }));
  return g;
}

// a shape's little picture: hung ones from above, standing ones from the front
function picture(shape) {
  const W = 72, H = 44, svg = s("svg", { viewBox: `0 0 ${W} ${H}`, class: "rp-pic", "aria-hidden": "true" });
  const up = { goalpost: [[[14, 40], [14, 9]], [[58, 40], [58, 9]], [[10, 9], [62, 9]]], pole: [[[36, 40], [36, 5]]] }[shape];
  if (shape === "stand") svg.append(s("path", { d: "M36 5V33M24 40L36 27L48 40M28 9H44", class: "rp-tube" }));
  else if (up) svg.append(s("path", { d: "M4 40.5H68", class: "rp-ground" }), ...up.map((q) => truss(q, 5, "")));
  else {
    const pts = line(shape, { ...DEF, depth: 3.4, start: 200, end: 340, turns: 2, radius_end: 1.2 });
    const xs = pts.map((p) => p[0]), zs = pts.map((p) => p[1]), x0 = Math.min(...xs), x1 = Math.max(...xs), z0 = Math.min(...zs), z1 = Math.max(...zs);
    const k = Math.min((W - 14) / ((x1 - x0) || 1), (H - 12) / ((z1 - z0) || 0.01));
    svg.append(truss(pts.map(([x, z]) => [W / 2 + (x - (x0 + x1) / 2) * k, H / 2 + (z - (z0 + z1) / 2) * k]), 5, ""));
  }
  return svg;
}

const venue = () => (state.snap && state.snap.venue) || {};
function roomBox() {
  const v = venue(), r = v.room || {}, out = (r.outline || []).filter((p) => Array.isArray(p) && p.length > 1);
  const cx = +r.cx || 0, back = r.back ?? -1, w = +r.width || 12, d = +r.depth || 10;
  const b = { x0: cx - w / 2, x1: cx + w / 2, z0: +back, z1: +back + d, h: +r.height || 6, out };
  if (out.length > 2) { b.x0 = Math.min(...out.map((p) => p[0])); b.x1 = Math.max(...out.map((p) => p[0])); b.z0 = Math.min(...out.map((p) => p[1])); b.z1 = Math.max(...out.map((p) => p[1])); }
  return b;
}

/** The room from above, the stage end at the top, with its truss; `more(X, Z, k)`
 *  draws what stands on it.  Returns {svg, at(event) -> [x, z] in metres}. */
function plan(w, hh, { more = () => [] } = {}) {
  const v = venue(), b = roomBox(), pad = 14;
  const k = Math.min((w - pad * 2) / (b.x1 - b.x0), (hh - pad * 2) / (b.z1 - b.z0));
  const X = (x) => w / 2 + (x - (b.x0 + b.x1) / 2) * k, Z = (z) => hh / 2 + (z - (b.z0 + b.z1) / 2) * k;
  const poly = (pts, cls) => s("polygon", { points: pts.map((p) => `${X(p[0]).toFixed(1)},${Z(p[1]).toFixed(1)}`).join(" "), class: cls });
  const rect = (x0, z0, x1, z1, cls) => poly([[x0, z0], [x1, z0], [x1, z1], [x0, z1]], cls);
  const svg = s("svg", { viewBox: `0 0 ${w} ${hh}`, class: "rp", role: "img", "aria-label": "The room from above, the stage at the top" },
    b.out.length > 2 ? poly(b.out, "rp-room") : rect(b.x0, b.z0, b.x1, b.z1, "rp-room"));
  const st = v.stage;
  if (st) svg.append(rect(st.x - st.width / 2, +st.z, st.x + st.width / 2, +st.z + +st.depth, "rp-stage"),
    s("text", { x: X(st.x), y: Z(+st.z + +st.depth) - 7, class: "rp-word" }, "Stage"));
  for (const r of v.rigging || []) {
    const t = Math.max(4, (+r.size || 0.3) * k), cls = "old";
    if (Math.hypot(r.b[0] - r.a[0], r.b[2] - r.a[2]) < 0.3) svg.append(s("rect", { x: X(r.a[0]) - t / 2, y: Z(r.a[2]) - t / 2, width: t, height: t, class: "rp-truss rp-body " + cls }));
    else svg.append(truss([[X(r.a[0]), Z(r.a[2])], [X(r.b[0]), Z(r.b[2])]], t, cls));
  }
  svg.append(...more(X, Z, k));
  return { svg, k, at: (e) => {
    const q = svg.getBoundingClientRect(), px = (e.clientX - q.left) / q.width * w, py = (e.clientY - q.top) / q.height * hh;
    const g = (v2, lo, hi) => Math.max(lo, Math.min(hi, Math.round(v2 * 4) / 4));                        // (to 25 cm)
    return [g((px - w / 2) / k + (b.x0 + b.x1) / 2, b.x0, b.x1), g((py - hh / 2) / k + (b.z0 + b.z1) / 2, b.z0, b.z1)];
  } };
}

// ------------------------------------------------------- shapes of truss
const pick = { shape: "straight", piece: "box30", ...DEF, rot: 0 };

/** Shapes of truss, in Arrange's panel (which opens when it is not there). */
export async function openRigShapes(shape = pick.shape) {
  const lib = await act("rig_pieces", {});
  if (!lib.ok) { toast(lib.error || "No rigging library", "bad"); return; }
  if (!arrangeOpen()) await import("./venuepanel.js").then((m) => m.setArranging(true));
  const b = roomBox();
  pick.shape = SHAPES.some((x) => x[0] === shape) ? shape : "straight";
  pick.trim = +(b.h - 0.8).toFixed(1); pick.x = +((b.x0 + b.x1) / 2).toFixed(2); pick.z = +(b.z0 + (b.z1 - b.z0) * 0.35).toFixed(1);
  const body = h("div.rigdlg"), box = h("div.rp-box"), says = h("p.muted.small");
  let close = null, on = null;

  const paint = () => {                                       // the plan, with the new one on it
    const w = Math.max(200, box.clientWidth || 320), hh = Math.round(w * Math.max(0.6, Math.min(1.05, (b.z1 - b.z0) / (b.x1 - b.x0))));
    const p = plan(w, hh, { more: (X, Z, k) => {
      const c = Math.cos(pick.rot * RAD), sn = Math.sin(pick.rot * RAD), pts = line(pick.shape, pick).map(([x, z]) => [X(pick.x + x * c - z * sn), Z(pick.z + x * sn + z * c)]);
      const t = Math.max(6, 0.3 * k);
      const feet = pick.shape === "goalpost" ? [pts[0], pts[1]] : STANDS.includes(pick.shape) ? [[X(pick.x), Z(pick.z)]] : [];
      return [pts.length ? truss(pts, t, "new") : null, ...feet.map(([x, y]) => s("rect", { x: x - t * 0.7, y: y - t * 0.7, width: t * 1.4, height: t * 1.4, class: "rp-foot" })),
        s("circle", { cx: X(pick.x), cy: Z(pick.z), r: 3, class: "rp-mid" })].filter(Boolean);
    } });
    on = p;
    box.replaceChildren(p.svg);
    const deep = pick.z - b.z0, off = pick.x - (b.x0 + b.x1) / 2;
    says.textContent = `Press or drag on the plan to place it. Its middle: ${Math.abs(off) < 0.05 ? "on the centre line" : `${Math.abs(off).toFixed(2)} m ${off < 0 ? "left" : "right"} of the centre`}, ${deep.toFixed(2)} m from the back wall.`;
  };
  box.addEventListener("pointerdown", (e) => {
    if (e.button) return;
    const go = (ev) => { [pick.x, pick.z] = on.at(ev); paint(); };
    e.preventDefault(); box.setPointerCapture(e.pointerId); go(e);
    const end = () => { box.removeEventListener("pointermove", go); box.removeEventListener("pointerup", end); box.removeEventListener("pointercancel", end); };
    box.addEventListener("pointermove", go); box.addEventListener("pointerup", end); box.addEventListener("pointercancel", end);
  });

  const num = (key, attrs = {}) => {
    const el = h("input", { type: "number", step: STEP[key] || 0.5, value: pick[key], ...attrs });
    el.addEventListener("input", () => { if (el.value !== "" && Number.isFinite(+el.value)) { pick[key] = +el.value; paint(); } });
    return h("label.field", h("span", LABEL[key]), h("span.rp-num", el, h("i", UNIT[key] || "m")));
  };
  const draw = () => {
    const def = SHAPES.find((x) => x[0] === pick.shape), hung = !FLOOR.includes(pick.shape);
    const pieces = lib.pieces.filter((p) => (STANDS.includes(pick.shape) ? p.kind === (pick.shape === "pole" ? "tower" : "stand") : ["truss", "pipe"].includes(p.kind)));
    if (!pieces.some((p) => p.id === pick.piece)) pick.piece = pieces[0].id;
    const made = h("select.select", ...pieces.map((p) => h("option", { value: p.id, selected: p.id === pick.piece }, `${p.name} · ${p.kg_m ? p.kg_m + " kg a metre" : p.kg + " kg"}`)));
    made.addEventListener("change", () => { pick.piece = made.value; });
    body.replaceChildren(
      h("div.rig-shapes", { role: "radiogroup", "aria-label": "The shape" }, ...SHAPES.map(([k, l]) => h("button.rig-shape" + (k === pick.shape ? ".on" : ""), {
        type: "button", role: "radio", "aria-checked": String(k === pick.shape), onclick: () => { pick.shape = k; draw(); const c = body.querySelector(".rig-shape.on"); if (c) c.focus(); },
      }, picture(k), h("span", l)))),
      box, says,
      h("div.form-grid", ...def[2].map((k) => num(k, ["start", "end"].includes(k) ? {} : { min: k === "rise" ? 0 : k === "turns" ? 0.25 : 0.5 })),
        hung ? num("trim", { min: 0.3, max: b.h - 0.1 }) : null, STANDS.includes(pick.shape) ? null : num("rot")),
      hung ? h("p.muted.small", `Hangs at: the height of its underside. The room is ${b.h} m high.`) : h("p.muted.small", "It stands on the floor."),
      h("label.field", h("span", "Made of"), made));
    paint();
  };
  const add = async () => {
    const def = SHAPES.find((x) => x[0] === pick.shape), p = { preset: pick.shape, piece: pick.piece, x: pick.x, z: pick.z, rot: pick.rot };
    for (const k of def[2]) p[k] = pick[k];
    if (pick.shape === "scurve") { p.start = 0; p.end = pick.sweep; delete p.sweep; }
    if (!FLOOR.includes(pick.shape)) p.trim = pick.trim;
    const r = await run("rig_add", p, { toast: true });
    if (r.ok) close();
  };
  close = sheet({ title: "Shapes of truss", body, foot: [h("button.btn.primary", { onclick: add }, "Add it to the room")] });
  draw();
}

// ------------------------------------------------------------ the report
const kg = (v) => (v >= 100 ? String(Math.round(v)) : String(Math.round(v * 10) / 10));
/** Where a piece's pick-up points are, from above: along a run, at the corners of a shape. */
function pointsOf(x, rigs) {
  const items = x.ids.map((id) => rigs.find((r) => r.id === id)).filter(Boolean);
  if (!x.points || !items.length) return [];
  if (items.length > 1) return items.filter((_, i) => items.length <= 6 || i % 2 === 0).map((r) => [r.a[0], r.a[2]]);
  const { a, b } = items[0];
  return Array.from({ length: x.points }, (_, i) => { const u = (i + 0.06 * (i === 0 ? 1 : i === x.points - 1 ? -1 : 0)) / (x.points - 1); return [a[0] + (b[0] - a[0]) * u, a[2] + (b[2] - a[2]) * u]; });
}

export async function openRigReport() {
  const r = await act("rig_report", { csv: true });
  if (!r.ok) { toast(r.error || "No report", "bad"); return; }
  const rep = r.report, rigs = venue().rigging || [], most = Math.max(1, ...rep.rigs.map((x) => x.total_kg)), top = Math.max(0, ...rep.rigs.map((x) => x.per_point_kg || 0));
  const box = h("div.rp-box.big");
  let lit = "";
  const light = (id) => {
    lit = id || "";
    for (const el of body.querySelectorAll("[data-rig]")) el.classList.toggle("on", !!lit && el.dataset.rig === lit);
  };
  const guess = (w) => /guessed/.test(w);
  const rows = rep.rigs.map((x) => {
    const bad = x.warnings.filter((w) => !guess(w)), soft = x.lights.some((l) => l.guessed);
    const what = [`${kg(x.length)} m`, x.trim === null ? null : `underside at ${x.trim.toFixed(2)} m`, x.pieces > 1 ? `${x.pieces} pieces` : null].filter(Boolean).join(" · ");
    const lights = x.lights.length ? `${x.lights.length} light${x.lights.length > 1 ? "s" : ""}` : "no lights";
    return h("details.rr" + (bad.length ? ".bad" : ""), { dataset: { rig: x.id }, onmouseenter: () => light(x.id), onmouseleave: () => light("") },
      h("summary", h("span.rr-name", h("b", x.name), h("small", what)),
        h("span.rr-load", h("span.rr-bar", { title: `Its own ${kg(x.self_kg)} kg and ${kg(x.light_kg)} kg of lights` },
          h("i.own", { style: { width: `${x.self_kg / most * 100}%` } }), h("i.lights", { style: { width: `${x.light_kg / most * 100}%` } })), h("small", lights)),
        h("span.rr-kg", h("b", `${kg(x.total_kg)} kg`), h("small", x.ground ? "stands on the floor" : `${x.points} points, ${kg(x.per_point_kg)} kg each`))),
      bad.length ? h("p.rr-warn", bad.map((w) => w[0].toUpperCase() + w.slice(1)).join(". ") + ".") : null,
      h("ul.rr-lights", h("li", h("span", "The truss itself"), h("span", `${kg(x.self_kg)} kg`)), ...x.lights.map((l) => h("li", h("span", h("i", `${l.head}`), l.name || "Light"), h("span", `${l.guessed ? "about " : ""}${kg(l.kg)} kg`)))),
      soft ? h("p.muted.small", "“About”: its file doesn't say, so it is the usual weight of that kind of light.") : null);
  });
  const figure = (n, unit, what, bad) => h("div.rr-fig" + (bad ? ".bad" : ""), h("b", n, h("i", unit)), h("span", what));
  const body = h("div.rigrep",
    h("div.rr-figs", figure(kg(rep.total_kg), "kg", "in the air and on stands"), figure(String(rep.points), "", rep.points === 1 ? "pick-up point" : "pick-up points"),
      top ? figure(kg(top), "kg", "on the fullest point", rep.rigs.some((x) => x.warnings.some((w) => /on each point/.test(w)))) : null,
      rep.total_watts ? figure(rep.total_watts >= 1000 ? (rep.total_watts / 1000).toFixed(1) : String(rep.total_watts), rep.total_watts >= 1000 ? "kW" : "W", "of lights, all at full") : null),
    h("div.rr-main", box, h("div.rr-list", ...(rows.length ? rows : [h("p.muted", "No truss in the room yet. In the 3D view: Arrange → Add → Rigging.")]))),
    rep.parts.length ? h("section.rr-parts", h("h3", "What to bring"), h("ul", ...rep.parts.map((p) =>
      h("li", h("b", `${p.count} ×`), h("span", p.name, p.length ? h("small", typeof p.length === "number" ? `${p.length} m` : p.length) : null))))) : null,
    h("p.muted.small", "A guide for planning: the usual weight of each kind of truss, and each light's own from its file. The points are where they usually go. Your rigger signs off the real loads."));
  const csv = () => {
    const a = document.createElement("a");
    a.href = URL.createObjectURL(new Blob([r.csv], { type: "text/csv" }));
    a.download = "rigging-report.csv";
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 2000);
  };
  let size = null;
  const close = modal({ title: "Rigging report", wide: true, body, onClose: () => size && size.disconnect(),
    foot: [rep.rigs.length ? h("button.btn", { onclick: csv }, "Save as a spreadsheet (CSV)") : null, h("span.grow"), h("button.btn.primary", { onclick: () => close() }, "Done")].filter(Boolean) });
  const paint = () => {
    const w = box.clientWidth, b = roomBox();
    if (!w) return;
    const hh = Math.round(w * Math.max(0.7, Math.min(1.25, (b.z1 - b.z0) / (b.x1 - b.x0))));
    const idOf = (rig) => (rep.rigs.find((x) => x.ids.includes(rig.id)) || {}).id;
    const p = plan(w, hh, { more: (X, Z) => rep.rigs.flatMap((x) => pointsOf(x, rigs).map(([px, pz]) => s("g", { "data-rig": x.id, class: "rr-pt" + (x.warnings.some((q) => /on each point/.test(q)) ? " bad" : "") },
      s("circle", { cx: X(px), cy: Z(pz), r: 5 + 7 * Math.sqrt((x.per_point_kg || 0) / (top || 1)) })))) });
    // (the truss a row stands for lights up with it, and the other way round)
    const trusses = p.svg.querySelectorAll(".old");
    rigs.forEach((rig, i) => { const el = trusses[i]; if (!el) return; el.setAttribute("data-rig", idOf(rig) || ""); el.addEventListener("mouseenter", () => light(idOf(rig))); el.addEventListener("mouseleave", () => light("")); });
    box.replaceChildren(p.svg);
    light(lit);
  };
  size = new ResizeObserver(paint);
  size.observe(box);
  return close;
}
