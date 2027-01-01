// Drawn parts the small windows share: cards to choose by, what the lights
// show now, a saved room from above, and how a panel's pixels are wired.
import { state } from "./store.js";
import { h } from "./ui.js";
import { icon } from "./icons.js";
import { lookThumb } from "../rig/rigthumb.js";

const NS = "http://www.w3.org/2000/svg";
const svg = (tag, attrs, ...kids) => {
  const el = document.createElementNS(NS, tag);
  for (const [k, v] of Object.entries(attrs)) el.setAttribute(k, v);
  el.append(...kids);
  return el;
};

/** Cards to choose one of: list of [key, icon, name, what it means]. */
export function cards(label, list, value, pick) {
  const box = h("div.ow-ways.cards", { role: "radiogroup", "aria-label": label, style: { "--n": list.length } });
  const paint = (v) => { for (const b of box.children) { b.classList.toggle("on", b.dataset.k === v); b.setAttribute("aria-checked", String(b.dataset.k === v)); } };
  box.append(...list.map(([k, ic, name, says, off]) => h("button", { type: "button", role: "radio", dataset: { k }, disabled: !!off,
    onclick: () => { paint(k); pick(k); } }, ic instanceof Node ? ic : icon(ic), h("b", name), h("small", says))));
  paint(value);
  return box;
}

/** The rig as `heads` show it at this moment (the others dark). */
export const nowPic = (heads) => h("div.now-pic", lookThumb(heads.map((n) => state.looks[n]).filter(Boolean)
  .map((l) => [l.n, l.a, l.hex, l.pan, l.tilt, (l.beam || {}).zoom])));

/** The rig with `heads` lit: which lights a question is about. */
export const litPic = (heads) => h("div", lookThumb(heads.map((n) => [n, 1, "#ffd9a0"])));

/** A saved venue from above: its walls, its stage, its trusses, its lights. */
export function venuePic(v) {
  const p = v.plan;
  if (!p || !p.outline.length) return h("div.venue-pic", icon("plot"));
  const xs = p.outline.map((q) => q[0]), ys = p.outline.map((q) => q[1]), x0 = Math.min(...xs), y0 = Math.min(...ys), w = Math.max(...xs) - x0, d = Math.max(...ys) - y0, m = Math.max(w, d) * 0.05;
  const poly = (pts, cls) => svg("polygon", { points: pts.map((q) => q.join(",")).join(" "), class: cls });
  const el = svg("svg", { viewBox: `${x0 - m} ${y0 - m} ${w + 2 * m} ${d + 2 * m}`, "aria-hidden": "true" }, poly(p.outline, "wall"));
  if (p.stage) el.append(poly(p.stage, "stage"));
  for (const [ax, az, bx, bz] of p.rigs) el.append(svg("line", { x1: ax, y1: az, x2: bx, y2: bz, class: "truss" }));
  for (const [x, z] of p.lights) el.append(svg("circle", { cx: x, cy: z, r: Math.max(w, d) * 0.016, class: "light" }));
  return h("div.venue-pic", el);
}

/** The room on the desk from above, with its lights: as a saved one. */
export function roomPic() {
  const s = state.snap || {}, v = s.venue || {}, R = v.room || {}, st = v.stage;
  const box = (cx, z, w, d) => [[cx - w / 2, z], [cx + w / 2, z], [cx + w / 2, z + d], [cx - w / 2, z + d]];
  return venuePic({ plan: {
    outline: (R.outline || []).length > 2 ? R.outline : R.width && R.depth ? box(+R.cx || 0, R.back ?? -1, +R.width, +R.depth) : [],
    stage: st && st.width ? box(+st.x || 0, +st.z || 0, +st.width, +st.depth || 2) : null,
    rigs: (v.rigging || []).filter((g) => g.a && g.b).map((g) => [g.a[0], g.a[2], g.b[0], g.b[2]]),
    lights: (s.patch || []).map((x) => x.pos || x).filter((q) => Number.isFinite(q.x) && Number.isFinite(q.z)).map((q) => [q.x, q.z]),
  } });
}

/** How a panel's pixels are wired: the line from pixel 1 to the last. */
export function wirePic(cols, rows, order, start) {
  const c = Math.max(1, Math.min(64, cols || 1)), r = Math.max(1, Math.min(64, rows || 1)), pts = [];
  const byCol = order === "cols" || order === "snake_cols", snake = order.startsWith("snake");
  for (let i = 0; i < c * r; i++) {
    const n = byCol ? r : c, line = Math.floor(i / n);
    let along = i % n;
    if (snake && line % 2) along = n - 1 - along;
    let x = byCol ? line : along, y = byCol ? along : line;
    if (start[1] === "r") x = c - 1 - x;
    if (start[0] === "b") y = r - 1 - y;
    pts.push([x + 0.5, y + 0.5]);
  }
  const el = svg("svg", { viewBox: `-0.2 -0.2 ${c + 0.4} ${r + 0.4}`, "aria-hidden": "true" },
    ...(c * r <= 1024 ? pts.map(([x, y]) => svg("rect", { x: x - 0.44, y: y - 0.44, width: 0.88, height: 0.88, rx: 0.1, class: "px" })) : [svg("rect", { x: 0, y: 0, width: c, height: r, class: "px" })]),
    svg("polyline", { points: pts.map((q) => q.join(",")).join(" "), class: "wire" }));
  const [fx, fy] = pts[0], [lx, ly] = pts[pts.length - 1];
  el.append(svg("circle", { cx: fx, cy: fy, r: 0.34, class: "first" }), svg("circle", { cx: lx, cy: ly, r: 0.2, class: "last" }));
  return h("div.wire-pic", el);
}
