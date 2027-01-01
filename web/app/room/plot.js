// The Room page's picture: the rig drawn flat - Plan (from above), Front or Side - with
// every light's number on it, after a pro desk's plot window.
// Click a light to select it (Shift / Ctrl adds), drag a box round several;
// Design mode ("Move the lights") drags lights to where they really hang.
import { state, on, selected, patch } from "../core/store.js";
import { run, select } from "../core/actions.js";
import { h } from "../core/ui.js";
import { zoneOf, zoneOutline, zoneTint } from "./zoneshape.js";
import { pointIn } from "./drafting.js";

const NS = "http://www.w3.org/2000/svg";
const s = (tag, attrs = {}, ...kids) => {
  const el = document.createElementNS(NS, tag);
  for (const [k, v] of Object.entries(attrs)) if (v !== null && v !== undefined) el.setAttribute(k, v);
  for (const c of kids) if (c) el.append(c);
  return el;
};

const VIEWS = [["plan", "Plan"], ["front", "Front"], ["side", "Side"]];
const LABELS = [["nos", "Light numbers"], ["names", "Names"], ["dmx", "DMX addresses"]];
const FILTERS = [["all", "All"], ["hung", "Hung"], ["floor", "On the floor"], ["movers", "Movers"]];
let view = "plan", labels = "nos", filter = "all", design = false;
let zoom = 1, panX = 0, panY = 0;

const venue = () => (state.snap && state.snap.venue) || {};
const cap = (t) => t.charAt(0).toUpperCase() + t.slice(1);
const hung = (hd) => hd.stance ? hd.stance === "hang" : (hd.kind === "truss" || (+hd.y || 0) >= 2);
const isMover = (hd) => (hd.map || []).includes("pan") && (hd.map || []).includes("tilt");

// a point of the room on the drawing: plan = x across, z toward the
// audience (down the page); front = x across, height up; side = z across
const CURVED = new Set(["bar_curve", "vip_booth", "half_table"]);

function flat(x, y, z) {
  if (view === "plan") return [x, z];
  if (view === "front") return [x, -y];
  return [z, -y];
}

const outlineOf = (room) => (room.outline || []).filter((p) => Array.isArray(p) && p.length >= 2);
function roomBox(room) {
  const o = outlineOf(room);
  if (o.length >= 3) return { x0: Math.min(...o.map((p) => +p[0])), x1: Math.max(...o.map((p) => +p[0])), z0: Math.min(...o.map((p) => +p[1])), z1: Math.max(...o.map((p) => +p[1])) };
  const cx = +room.cx || 0, w = +room.width || 10, z0 = +room.back || 0;
  return { x0: cx - w / 2, x1: cx + w / 2, z0, z1: z0 + (+room.depth || 10) };
}

function bounds(whole) {
  const v = venue();
  const pts = [];
  const room = v.room || {};
  if (whole && +room.width > 0) {
    // the Room page: the room itself, and any light outside it
    const b = roomBox(room);
    pts.push([b.x0, 0, b.z0], [b.x1, +room.height || 6, b.z1]);
  }
  // Reset view frames the lights (as on a plot); with none, the rigging
  // and stage; the whole room only when there's nothing else
  for (const hd of patch()) pts.push([+hd.x || 0, +hd.y || 0, +hd.z || 0]);
  if (!pts.length) {
    for (const r of v.rigging || []) pts.push(r.a, r.b);
    if (v.stage) pts.push([v.stage.x - v.stage.width / 2, 0, v.stage.z], [v.stage.x + v.stage.width / 2, v.stage.height || 0, v.stage.z + v.stage.depth]);
  }
  if (!pts.length && +room.width > 0) {
    const cx = +room.cx || 0, w = +room.width, d = +room.depth || 10, ht = +room.height || 6;
    pts.push([cx - w / 2, 0, 0], [cx + w / 2, ht, d]);
  }
  if (!pts.length) pts.push([-5, 0, 0], [5, 4, 10]);
  const f = pts.map((p) => flat(+p[0] || 0, +p[1] || 0, +p[2] || 0));
  const xs = f.map((p) => p[0]), ys = f.map((p) => p[1]);
  const pad = 1.5;
  return [Math.min(...xs) - pad, Math.min(...ys) - pad, Math.max(...xs) + pad, Math.max(...ys) + pad];
}

// a truss as a pro plot draws it: two chords and the zig-zag between them
/** A point along a rig piece, on its curve when it is curved (the desk's
 *  own sum: app/room/venue.py curve_point). */
export function curveAt(r, t) {
  const [ax, ay, az] = r.a, [bx, by, bz] = r.b;
  const dx = bx - ax, dz = bz - az, chord = Math.hypot(dx, dz), th = (+r.bend || 0) * Math.PI / 180;
  if (Math.abs(th) < 1e-6 || chord < 1e-9) return [ax + dx * t, ay + (by - ay) * t, az + dz * t];
  const rad = chord / (2 * Math.sin(th / 2)), p0 = Math.atan2(dz, dx) - th / 2;
  return [ax + rad * (Math.sin(p0 + th * t) - Math.sin(p0)), ay + (by - ay) * t, az + rad * (Math.cos(p0) - Math.cos(p0 + th * t))];
}

function trussPath(a, b, size) {
  const [x1, y1] = flat(...a), [x2, y2] = flat(...b);
  const len = Math.hypot(x2 - x1, y2 - y1);
  if (len < 0.01) return s("rect", { x: x1 - size / 2, y: y1 - size / 2, width: size, height: size, class: "pl-truss" });
  const ux = (x2 - x1) / len, uy = (y2 - y1) / len, nx = -uy * size / 2, ny = ux * size / 2;
  let d = `M${x1 + nx},${y1 + ny}L${x2 + nx},${y2 + ny}M${x1 - nx},${y1 - ny}L${x2 - nx},${y2 - ny}M${x1 + nx},${y1 + ny}`;
  const steps = Math.max(1, Math.round(len / Math.max(size, 0.3)));
  for (let i = 1; i <= steps; i++) {
    const t = i / steps, side = i % 2 ? -1 : 1;
    d += `L${x1 + (x2 - x1) * t + nx * side},${y1 + (y2 - y1) * t + ny * side}`;
  }
  return s("path", { d, class: "pl-truss" });
}

// what is written under a light, its number being on it
function label(hd) {
  if (labels === "names") return hd.name || hd.model || "";
  if (labels === "dmx") return `${hd.universe || 1}.${String(hd.address || 1).padStart(3, "0")}`;
  return "";
}

// how wide a word is, in px, at a size (the page's own letters)
let pen = null;
function wide(text, px) {
  pen = pen || document.createElement("canvas").getContext("2d");
  pen.font = `600 ${px}px ${getComputedStyle(document.body).fontFamily}`;
  return pen.measureText(text).width;
}
const meets = (a, b, gap = 0) => a[0] < b[2] + gap && b[0] < a[2] + gap && a[1] < b[3] + gap && b[1] < a[3] + gap;
const boxAt = (x, y, w, ht) => [x - w / 2, y - ht / 2, x + w / 2, y + ht / 2];

/** Lights that would sit on each other moved just clear, in px: a row on a
 *  truss stays a row, one straight over another goes above or below it. */
function apart(list, size) {
  const need = size + 1.5;
  for (let it = 0; it < 60; it++) {
    let moved = false;
    for (let i = 0; i < list.length; i++) {
      for (let j = i + 1; j < list.length; j++) {
        const a = list[i], b = list[j], dx = b.x - a.x, dy = b.y - a.y, ox = need - Math.abs(dx), oy = need - Math.abs(dy);
        if (ox <= 0.01 || oy <= 0.01) continue;
        moved = true;
        if (ox <= oy) { const p = (ox / 2) * (dx < 0 || (dx === 0 && a.n > b.n) ? -1 : 1); a.x -= p; b.x += p; }
        else { const p = (oy / 2) * (dy < 0 || (dy === 0 && a.n > b.n) ? -1 : 1); a.y -= p; b.y += p; }
      }
    }
    if (!moved) break;
  }
  return list;
}

function shown(hd) {
  if (filter === "hung") return hung(hd);
  if (filter === "floor") return !hung(hd);
  if (filter === "movers") return isMover(hd);
  return true;
}

function draw(svg, px = 1000, high = 700, whole = false) {
  const [x0, y0, x1, y1] = bounds(whole);
  const w = (x1 - x0) / zoom, ht = (y1 - y0) / zoom;
  svg.setAttribute("viewBox", `${x0 + panX + ((x1 - x0) - w) / 2} ${y0 + panY + ((y1 - y0) - ht) / 2} ${w} ${ht}`);
  const v = venue();
  const g = s("g"), names = [], steel = [];
  // one px of the screen, in metres of the room
  const k = Math.max(w / Math.max(200, px), ht / Math.max(150, high));
  const room = v.room || {};
  // the room, the stage, the zones
  if (+room.width > 0) {
    const b = roomBox(room), rh = +room.height || 6, own = outlineOf(room);
    const [ax, ay] = flat(b.x0, 0, b.z0), [bx, by] = flat(b.x1, rh, b.z1);
    // (its own shape, drawn in Arrange, from above; its box from the front and the side)
    g.append(view === "plan" && own.length >= 3 ? s("polygon", { points: own.map((p) => `${p[0]},${p[1]}`).join(" "), class: "pl-room" }) : s("rect", { x: Math.min(ax, bx), y: Math.min(ay, by), width: Math.abs(bx - ax), height: Math.abs(by - ay), class: "pl-room" }));
  }
  if (v.stage) {
    const st = v.stage;                        // (its z is its back edge)
    const [ax, ay] = flat(st.x - st.width / 2, 0, st.z), [bx, by] = flat(st.x + st.width / 2, st.height || 0.05, st.z + st.depth);
    g.append(s("rect", { x: Math.min(ax, bx), y: Math.min(ay, by), width: Math.max(0.05, Math.abs(bx - ax)), height: Math.max(0.05, Math.abs(by - ay)), class: "pl-stage" }));
    const [l, r, t, b] = [st.x - st.width / 2, st.x + st.width / 2, st.z, st.z + st.depth];
    if (view === "plan" && whole) names.push({ text: "Stage", pts: [[l, t], [r, t], [r, b], [l, b]], cls: "" });
  }
  if (view === "plan") {
    for (const z of v.zones || []) {
      if (!(z.points || []).length) continue;
      const pts = zoneOutline(z, v.room);
      g.append(s("polygon", { points: pts.map(([x, zz]) => `${x},${zz}`).join(" "), class: "pl-zone" + (z.kind === "keepout" ? " keepout" : ""), style: zoneTint(z.kind) },
        s("title", {}, z.name || zoneOf(z.kind)[1])));
      if (whole) names.push({ text: z.name || zoneOf(z.kind)[1], pts, cls: z.kind === "keepout" ? " keepout" : "" });
    }
  }
  // the room's objects: their outline from above, their box from the front / side
  for (const o of v.objects || []) {
    if (o.kind === "mark" || o.kind === "haze") continue;        // (a haze area isn't on the plot)
    const title = s("title", {}, o.name || o.kind.replace(/_/g, " "));
    if (view === "plan" && whole) names.push({ text: cap(o.name || o.kind.replace(/_/g, " ")), at: [o.x, o.z], room: Math.abs((o.rot || 0) % 180) > 45 ? [o.d, o.w] : [o.w, o.d], cls: " obj" });
    if (view === "plan") {
      // the 3D turns an object by -rot about up: on this plan (z down) that is +rot
      const t = `translate(${o.x},${o.z}) rotate(${o.rot || 0})`;
      if (CURVED.has(o.kind)) {
        // its half-round (or more) outline, the curve on its +z side
        const R = o.w / 2, a = ((o.arc || 180) * Math.PI) / 360, r0 = o.kind === "half_table" ? 0 : Math.max(0.05, R - o.d);
        const P = (r, f) => `${(r * Math.sin(f)).toFixed(3)},${(r * Math.cos(f)).toFixed(3)}`;
        const big = a > Math.PI / 2 ? 1 : 0;
        const d = `M${P(R, -a)} A${R},${R} 0 ${big} 0 ${P(R, a)} ` + (r0 ? `L${P(r0, a)} A${r0},${r0} 0 ${big} 1 ${P(r0, -a)} Z` : "L0,0 Z");
        g.append(s("path", { d, transform: t, class: "pl-obj" }, title));
      } else if (o.kind === "high_table" || o.kind === "stool" || o.kind === "plant" || o.kind === "table" || o.kind === "pillar") {
        g.append(s("circle", { cx: o.x, cy: o.z, r: o.w / 2, class: "pl-obj" }, title));
      } else {
        g.append(s("rect", { x: -o.w / 2, y: -o.d / 2, width: o.w, height: o.d, transform: t, class: "pl-obj" + (o.kind === "rope" ? " rope" : "") }, title));
        // the DJ behind the booth and the way it looks
        if (o.kind === "dj_booth") g.append(s("path", { d: `M-0.22,${-o.d / 2 - 0.36}a.22,.22 0 1 0 .44,0a.22,.22 0 1 0 -.44,0M-0.2,${o.d / 2 + 0.2}L0,${o.d / 2 + 0.4}L0.2,${o.d / 2 + 0.2}`, transform: t, class: "pl-way" }));
      }
    } else {
      const turned = Math.abs((o.rot || 0) % 180) > 45;
      const across = view === "front" ? (turned ? o.d : o.w) : (turned ? o.w : o.d);
      const at = view === "front" ? o.x : o.z, y0 = o.kind === "balcony" ? (o.y || 0) - 0.25 : o.y || 0;
      g.append(s("rect", { x: at - across / 2, y: -(y0 + o.h), width: Math.max(0.03, across), height: Math.max(0.02, o.h), class: "pl-obj" }, title));
    }
  }
  // the centre lines (as on a plot)
  const [cx0, cy0] = flat(0, 0, 0);
  g.append(s("line", { x1: cx0, y1: -1e3, x2: cx0, y2: 1e3, class: "pl-axis" }));
  if (view !== "plan") g.append(s("line", { x1: -1e3, y1: cy0, x2: 1e3, y2: cy0, class: "pl-axis" }));
  for (const r of v.rigging || []) {
    // a curved piece (an arc, a spiral, an S): drawn in short straight bits along its curve
    const n = r.bend ? Math.max(2, Math.ceil(Math.abs(r.bend) / 8)) : 1;
    for (let i = 0; i < n; i++) {
      const a = curveAt(r, i / n), b = curveAt(r, (i + 1) / n), size = Math.max(0.2, +r.size || 0.3), [ax, ay] = flat(...a), [bx, by] = flat(...b);
      g.append(trussPath(a, b, size));
      steel.push([(Math.min(ax, bx) - size / 2) / k, (Math.min(ay, by) - size / 2) / k, (Math.max(ax, bx) + size / 2) / k, (Math.max(ay, by) + size / 2) / k]);
    }
  }
  // the lights
  const sel = new Set(selected());
  // a light is the same size on screen whatever the zoom (22 px, less when
  // they hang close), and none sits on another: moved clear, with a thin
  // line back to where it really is
  const at = patch().filter(shown).map((hd) => { const [x, y] = flat(+hd.x || 0, +hd.y || 0, +hd.z || 0); return { hd, n: hd.head_no, x0: x / k, y0: y / k, x: x / k, y: y / k }; });
  const near = at.map((a) => Math.min(...at.map((b) => (a === b ? 1e9 : Math.hypot(a.x - b.x, a.y - b.y))).filter((d) => d > 3), 1e9)).sort((a, b) => a - b);
  const px1 = Math.max(16, Math.min(22, (near[Math.floor(near.length / 4)] || 22) - 1.5)), size = px1 * k;
  apart(at, px1);
  const taken = at.map((o) => boxAt(o.x, o.y, px1, px1));
  const under = s("g"), over = s("g");
  for (const o of at) {
    const { hd } = o, on = sel.has(hd.head_no);
    if (Math.hypot(o.x - o.x0, o.y - o.y0) > 5) under.append(s("path", { d: `M${o.x0 * k},${o.y0 * k}L${o.x * k},${o.y * k}`, class: "pl-lead", "data-lead": hd.head_no }));
    const digits = String(hd.head_no), fs = Math.min(px1 * 0.72, (px1 * 0.72 * (px1 - 3.5)) / Math.max(1, wide(digits, px1 * 0.72)));
    const head = s("g", { class: "pl-head" + (on ? " on" : "") + (isMover(hd) ? " mover" : ""), "data-head": hd.head_no, transform: `translate(${o.x * k},${o.y * k})` },
      isMover(hd) ? s("rect", { x: -size / 2, y: -size / 2, width: size, height: size, rx: size * 0.2 }) : s("circle", { r: size / 2 }),
      s("text", { y: fs * 0.36 * k, "font-size": fs * k }, digits));
    head.append(s("title", {}, `${hd.name || "light " + hd.head_no} · ${hd.universe || 1}.${hd.address || 1}`));
    over.append(head);
  }
  // names and addresses under the lights, where there is room for them (the
  // selected ones first)
  let left = 0;
  if (labels !== "nos") {
    for (const o of [...at].sort((a, b) => sel.has(b.n) - sel.has(a.n))) {
      const text = label(o.hd), wd = wide(text, 11) + 8, spot = [px1 / 2 + 8, -px1 / 2 - 7].map((dy) => ({ dy, b: boxAt(o.x, o.y + dy, wd, 12) })).find(({ b }) => !taken.some((q) => meets(b, q, 1)));
      if (!spot) { left += 1; continue; }
      taken.push(spot.b);
      over.append(s("text", { x: o.x * k, y: (o.y + spot.dy + 4) * k, "font-size": 11 * k, "stroke-width": 2 * k, class: "pl-label" + (sel.has(o.n) ? " on" : "") }, text));
    }
  }
  // the zones' and the furniture's names, clear of the lights, the walls and the truss
  // (a truss at an angle: only its ends' box, so it is left out)
  taken.push(...steel.filter((q) => Math.min(q[2] - q[0], q[3] - q[1]) < 24));
  if (+room.width > 0) {
    const r = roomBox(room), [l, t, rr, b] = [r.x0 / k, r.z0 / k, r.x1 / k, r.z1 / k];
    taken.push([l, t - 1, rr, t + 1], [l, b - 1, rr, b + 1], [l - 1, t, l + 1, b], [rr - 1, t, rr + 1, b]);
  }
  for (const z of names) {
    const wd = wide(z.text, 12);
    let to = null;
    if (z.pts) {
      const xs = z.pts.map((p) => p[0] / k), ys = z.pts.map((p) => p[1] / k), poly = z.pts.map((p) => [p[0] / k, p[1] / k]);
      const [l, r, t, b] = [Math.min(...xs) + 8 + wd / 2, Math.max(...xs) - 8 - wd / 2, Math.min(...ys) + 13, Math.max(...ys) - 11], mx = (l + r) / 2, my = (t + b) / 2;
      // (a corner, as on a drawing; inside a room of any shape)
      to = [[l, t], [l, b], [r, t], [r, b], [mx, my], [mx, t], [mx, b], [l, my], [r, my]].filter(([x, y]) => l <= r + 1 && [-1, 1].every((q) => pointIn([x + (q * wd) / 2, y], poly)))
        .find(([x, y]) => !taken.some((q) => meets(boxAt(x, y, wd, 14), q, 2)));
      if (!to && labels === "nos") to = [xs.reduce((a, x) => a + x, 0) / xs.length, ys.reduce((a, y) => a + y, 0) / ys.length];
    } else if (wd + 8 < z.room[0] / k && z.room[1] / k > 13) {
      to = [z.at[0] / k, z.at[1] / k];
      if (taken.some((q) => meets(boxAt(to[0], to[1], wd, 14), q, 1))) to = null;
    }
    if (!to) continue;
    taken.push(boxAt(to[0], to[1], wd, 14));
    under.append(s("text", { x: to[0] * k, y: (to[1] + 4) * k, "font-size": 12 * k, "stroke-width": 2 * k, class: "pl-name" + z.cls }, z.text));
  }
  g.append(under, over);
  svg.replaceChildren(g);
  return { size, left, at: new Map(at.map((o) => [o.n, [o.x * k, o.y * k]])) };
}

/** The drawing with its keys: {el, stop}.  `whole`: the room's own page -
 *  the whole room in the picture, its zones named. */
export function plotView({ whole = false } = {}) {
  const svg = s("svg", { class: "pl-svg", preserveAspectRatio: "xMidYMid meet" });
  const seg = (list, cur, set) => h("div.seg", ...list.map(([k, l]) => h("button" + (k === cur() ? ".on" : ""),
    { onclick: (e) => { set(k); [...e.currentTarget.parentNode.children].forEach((b) => b.classList.toggle("on", b === e.currentTarget)); paint(); } }, l)));
  const pick = (list, cur, set) => {
    const el = h("select.select", ...list.map(([k, l]) => h("option", { value: k }, l)));
    el.value = cur();
    el.addEventListener("change", () => { set(el.value); paint(); });
    return el;
  };
  const designBtn = h("button.btn.small" + (design ? ".on" : ""), { title: "Design mode: drag a light on the picture to where it really hangs (Undo takes it back)", "aria-pressed": String(design), onclick: () => {
    design = !design; designBtn.classList.toggle("on", design); designBtn.setAttribute("aria-pressed", String(design)); paint();
  } }, "Move the lights");
  const bar = h("div.pl-bar",
    pick(LABELS, () => labels, (v) => { labels = v; }),
    designBtn,
    h("button.btn.small.ghost", { title: "See the whole rig", onclick: () => { zoom = 1; panX = 0; panY = 0; paint(); } }, "Reset view"),
    seg(VIEWS, () => view, (v) => { view = v; zoom = 1; panX = 0; panY = 0; }),
    h("span.grow"),
    h("label.pl-filter", "Show ", pick(FILTERS, () => filter, (v) => { filter = v; })));
  const box = h("div.pl-wrap", svg, h("div.pl-band", { hidden: true }));
  const hint = h("p.muted.small");
  let geo = { size: 0.3 };
  function paint() {
    geo = draw(svg, svg.clientWidth || 1000, svg.clientHeight || 700, whole);
    svg.classList.toggle("designing", design);
    hint.textContent = design ? "Drag a light to where it really hangs - it snaps onto a truss it is dropped on. Undo takes it back."
      : "Click a light to select it (Shift adds) · drag a box round several · wheel zooms · right-drag moves the view."
        + (geo.left ? ` Zoom in for the other ${geo.left} ${labels === "names" ? "names" : "addresses"}.` : "");
  }
  const toRoom = (e) => {
    const pt = svg.createSVGPoint();
    pt.x = e.clientX; pt.y = e.clientY;
    return pt.matrixTransform(svg.getScreenCTM().inverse());
  };
  let drag = null;
  svg.addEventListener("pointerdown", (e) => {
    const g = e.target.closest(".pl-head");
    const p = toRoom(e);
    svg.setPointerCapture(e.pointerId);
    if (e.button === 2 || e.button === 1) { drag = { pan: true, x: e.clientX, y: e.clientY, px: panX, py: panY }; return; }
    if (g) {
      const n = +g.dataset.head;
      if (design) { drag = { move: n, g, x0: p.x, y0: p.y }; return; }
      if (e.shiftKey || e.ctrlKey || e.metaKey) {
        const cur = selected();
        select(cur.includes(n) ? cur.filter((x) => x !== n) : [...cur, n]);
      } else select([n]);
      return;
    }
    drag = { band: true, x0: p.x, y0: p.y, add: e.shiftKey || e.ctrlKey || e.metaKey };
  });
  svg.addEventListener("pointermove", (e) => {
    if (!drag) return;
    const p = toRoom(e);
    if (drag.pan) {
      const vb = svg.viewBox.baseVal, k = Math.max(vb.width / svg.clientWidth, vb.height / svg.clientHeight);
      panX = drag.px - (e.clientX - drag.x) * k; panY = drag.py - (e.clientY - drag.y) * k;
      paint();
    } else if (drag.move) {
      const lead = svg.querySelector(`[data-lead="${drag.move}"]`);
      if (lead) lead.remove();
      drag.g.setAttribute("transform", `translate(${p.x},${p.y})`);
      drag.to = [p.x, p.y];
    } else if (drag.band) {
      let r = svg.querySelector(".pl-rect");
      if (!r) { r = s("rect", { class: "pl-rect" }); svg.append(r); }
      r.setAttribute("x", Math.min(drag.x0, p.x)); r.setAttribute("y", Math.min(drag.y0, p.y));
      r.setAttribute("width", Math.abs(p.x - drag.x0)); r.setAttribute("height", Math.abs(p.y - drag.y0));
      drag.x1 = p.x; drag.y1 = p.y;
    }
  });
  svg.addEventListener("pointerup", async () => {
    const d = drag;
    drag = null;
    if (!d) return;
    if (d.move && d.to) {
      const hd = patch().find((x) => x.head_no === d.move);
      if (!hd) return;
      const [a, b] = d.to.map((v) => Math.round(v * 100) / 100);
      const where = view === "plan" ? { x: a, z: b } : view === "front" ? { x: a, y: -b } : { z: a, y: -b };
      await run("set_place", { head: d.move, ...where, ...(view === "plan" ? { snap: true } : {}) }, { toast: true });
    } else if (d.band && d.x1 !== undefined) {
      const [lx, hx] = [Math.min(d.x0, d.x1), Math.max(d.x0, d.x1)], [ly, hy] = [Math.min(d.y0, d.y1), Math.max(d.y0, d.y1)];
      const inside = patch().filter((hd) => shown(hd)).filter((hd) => {
        const [px, py] = (geo.at && geo.at.get(hd.head_no)) || flat(+hd.x || 0, +hd.y || 0, +hd.z || 0);
        return px >= lx && px <= hx && py >= ly && py <= hy;
      }).map((hd) => hd.head_no);
      if (inside.length) select(d.add ? [...new Set([...selected(), ...inside])] : inside);
      else if (!d.add) select([]);
    }
    paint();
  });
  svg.addEventListener("contextmenu", (e) => e.preventDefault());
  svg.addEventListener("wheel", (e) => {
    e.preventDefault();
    zoom = Math.max(0.5, Math.min(12, zoom * (e.deltaY < 0 ? 1.15 : 1 / 1.15)));
    paint();
  }, { passive: false });
  const off = [on("snapshot", () => { if (!drag) paint(); }), on("selection", () => { if (!drag) paint(); })];
  const wide = window.ResizeObserver ? new ResizeObserver(() => { if (!drag) paint(); }) : null;
  if (wide) wide.observe(svg);
  paint();
  return { el: h("div.pl", bar, box, hint), stop: () => { off.forEach((f) => f && f()); if (wide) wide.disconnect(); } };
}
