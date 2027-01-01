// Where the buttons stand on the phone: as on the desk, or arranged for this phone.

import { icon } from "../app/core/icons.js";
import { $, h, note } from "./base.js";
import { quick, snap } from "./link.js";
import { page, pageName, pageTop, SIDEWAYS } from "./remote.js";
import { capture, CONTROL, control, justTurns, MIN_CELL, pageItems, paint, render, room, spanOf, tile, tint } from "./tiles.js";

/** The height a page has under its tabs. */
const tall = () => $("#rm-grid").clientHeight - pageTop() - (SIDEWAYS.matches ? 0 : $("#rm-pages").offsetHeight) - 20;

export const pageKey = (p) => { const l = quick().layout || {}; return JSON.stringify([p, room(), tall(), pageItems(p).bs, l["0"], l[p], quick().names, arranging, pageLayout(p)]); };

/** A page as an element of its own (the one a swipe brings in is drawn beside the one that goes). */
export function drawPage(p) {
  const w = room(), high = tall(), { lay, bs } = pageItems(p), el = h("div.rm-page", { dataset: { p } });
  // (where its cells would be tall strips - a tablet, upright or beside the cues: as many across as makes good tiles)
  const strips = high / lay.rows > 1.5 * w / lay.cols;
  const fits = !arranging && !pageLayout(p) && !strips && lay.cols * MIN_CELL + (lay.cols - 1) * 6 <= w && innerHeight >= 600;
  el.classList.toggle("asdesk", fits);
  el.style.setProperty("--tall", `${Math.max(200, high)}px`);
  el.append(...(bs.length ? fits ? deskGrid(lay, bs) : flowGrid(p, bs, w, lay.cols)
    : [h("div.rm-empty", icon("all"), h("b", quick().buttons.length ? `${pageName(p)} has no buttons` : "No buttons yet"), h("p", "Buttons made on the desk show here by themselves."))]));
  return el;
}

// tablet: the operator's own layout, cell for cell
function deskGrid(lay, bs) {
  const box = h("div.rm-desk");
  box.style.setProperty("--cols", lay.cols);
  const used = new Set();
  let lastRow = 0;
  for (const b of bs) {
    if (!b.at && used.has(b.slot)) continue;
    const col = (b.slot - 1) % lay.cols, row = Math.floor((b.slot - 1) / lay.cols);
    const [ww, hh] = spanOf(b);
    const w = Math.max(1, Math.min(ww, lay.cols - col)), t = Math.max(1, Math.min(hh, lay.rows - row));
    for (let r = 0; r < t; r++) for (let c = 0; c < w && !b.at; c++) used.add(b.slot + r * lay.cols + c);
    const el = b.kind === "label" ? h("div.rm-label" + (b.align ? `.al-${b.align}` : "") + (b.text ? `.tx-${b.text}` : ""), h("b", b.label)) : CONTROL.has(b.kind) ? control(b) : tile(b);
    if (b.kind === "label") paint(el, tint(b));
    if (b.at) {
      // (free: where it stands on the desk, in places of this grid)
      el.classList.add("free");
      ["--fx", "--fy", "--fw", "--fh"].forEach((k, i) => el.style.setProperty(k, b.at[i]));
      lastRow = Math.max(lastRow, Math.min(lay.rows, Math.ceil(b.at[1] + b.at[3] - 0.01)));
      box.append(el);
      continue;
    }
    el.style.gridColumn = `${col + 1} / span ${w}`;
    el.style.gridRow = `${row + 1} / span ${t}`;
    lastRow = Math.max(lastRow, row + t);
    box.append(el);
  }
  box.style.setProperty("--rows", lastRow || 1);
  return [box];
}

// Which heading each button sits under on the desk's grid.  A heading
// one cell wide with buttons beside it heads its ROW (Colours: "Spot 260's"
// then Red, Blue...).  A wider one heads the BLOCK under it (Show: "Cobra
// 120's" over its Flash / Strobe / Blackout), down to the first row with
// nothing in its columns or the next heading.  Buttons under no heading
// stay together where they are.
function sectionsOf(bs, cols) {
  const at = (b) => [Math.floor((b.slot - 1) / cols), (b.slot - 1) % cols];
  const labels = bs.filter((b) => b.kind === "label");
  const items = bs.filter((b) => b.kind !== "label");
  const covers = (b, r, c) => { const [br, bc] = at(b), [w, t] = spanOf(b); return r >= br && r < br + t && c >= bc && c < bc + w; };
  const rowHead = new Set(labels.filter((l) => spanOf(l)[0] === 1
    && items.some((b) => at(b)[0] === at(l)[0] && at(b)[1] > at(l)[1])).map((l) => l.id));
  const owner = new Map();
  for (const l of labels) {
    const [lr, lc] = at(l);
    if (rowHead.has(l.id)) {
      const stop = Math.min(cols, ...labels.filter((x) => x !== l && at(x)[0] === lr && at(x)[1] > lc).map((x) => at(x)[1]));
      for (const b of items) { const [r, c] = at(b); if (r === lr && c > lc && c < stop && !owner.has(b.id)) owner.set(b.id, l); }
      continue;
    }
    const w = spanOf(l)[0];
    for (let r = lr + 1; ; r++) {
      if (labels.some((x) => x !== l && at(x)[0] === r && at(x)[1] < lc + w && at(x)[1] + spanOf(x)[0] > lc)) break;
      const inRow = items.filter((b) => { for (let c = lc; c < lc + w; c++) if (covers(b, r, c)) return true; return false; });
      if (!inRow.length) break;
      for (const b of inRow) if (at(b)[0] === r && !owner.has(b.id)) owner.set(b.id, l);
    }
  }
  const out = [];
  let loose = null;
  for (const b of [...labels, ...items.filter((x) => !owner.has(x.id))].sort((a, c) => a.slot - c.slot)) {
    if (b.kind === "label") { out.push({ label: b.label, id: b.id, items: items.filter((x) => owner.get(x.id) === b) }); loose = null; continue; }
    if (!loose) { loose = { label: "", items: [] }; out.push(loose); }
    loose.items.push(b);
  }
  return out;
}

// ----------------------------------------------------- this phone's layout
// A phone can arrange each page its own way - move tiles and headings,
// make a tile bigger or smaller, hide what it doesn't need - kept on the
// phone (per show), never on the desk: the desk's buttons don't change.
// A button added on the desk later shows at the end of the page; one
// deleted there just goes.
const LAYOUT_KEY = () => "haze.remote.layout:" + ((snap && snap.show_file) || "show");

function layouts() { try { return JSON.parse(localStorage.getItem(LAYOUT_KEY()) || "{}"); } catch (e) { return {}; } }

const pageLayout = (p) => layouts()[p] || null;

function savePageLayout(p, lo) {
  const all = layouts();
  if (lo) all[p] = lo; else delete all[p];
  try { localStorage.setItem(LAYOUT_KEY(), JSON.stringify(all)); } catch (e) { note("This phone won't keep the layout (private browsing?)"); }
}

export let arranging = false;
export const stopArranging = () => { arranging = false; document.body.classList.remove("arranging"); $("#rm-arrange-bar").hidden = true; };

// the page as the desk lays it out: headings and tiles in order
function defaultPlan(bs, gridCols) {
  const plan = [];
  for (const sec of sectionsOf(bs, gridCols)) {
    const items = sec.items.filter((b) => !justTurns(b));
    if (!items.length) continue;                 // (a heading with nothing to press under it)
    if (sec.label) plan.push({ aid: "h:" + sec.id, head: sec.label });
    for (const b of items) plan.push({ aid: b.id, b });
  }
  return plan;
}

// ...with this phone's own order, sizes and hidden tiles
function phonePlan(plan, lo) {
  if (!lo) return plan;
  const by = new Map(plan.map((x) => [x.aid, x]));
  const out = (lo.order || []).filter((aid) => by.has(aid)).map((aid) => by.get(aid));
  for (const x of plan) if (!out.includes(x)) out.push(x);          // new on the desk: at the end
  return out.map((x) => ({ ...x, size: (lo.size || {})[x.aid], hidden: (lo.hide || []).includes(x.aid) }));
}

// a tile's size on the phone: normal, wide (2 across), big (2 x 2), the whole row
const SIZES = ["1", "w", "b", "f"];

const SIZE_NAME = { 1: "normal", w: "wide", b: "big", f: "full row", t: "tall" };

function sizeOf(item) {
  if (item.size) return item.size;
  const b = item.b, [ww, hh] = spanOf(b);
  if (b.kind === "fader" || b.kind === "xy" || ww >= 3) return "f";
  if (ww === 2 && hh > 1) return "b";
  if (ww === 2) return "w";
  return hh > 1 ? "t" : "1";                     // (tall: a big desk tile on a 3-across phone)
}

function place(el, size, cols) {
  if (size === "f") el.style.gridColumn = "1 / -1";
  else if (size === "w") el.style.gridColumn = `span ${Math.min(2, cols)}`;
  else if (size === "b") { el.style.gridColumn = `span ${Math.min(2, cols)}`; el.style.gridRow = "span 2"; el.classList.add("rm-tall"); }
  else if (size === "t") { el.style.gridRow = "span 2"; el.classList.add("rm-tall"); }
}

/** A tablet's page of plain tiles: as many across as makes them largest with
 *  every one on the screen (no scrolling), or null when they can't all be. */
function fitTiles(items, w) {
  if (!items.length || items.some((x) => x.head || CONTROL.has(x.b.kind) || sizeOf(x) !== SIZES[0])) return null;
  const high = tall();
  let best = null;
  for (let cols = 3; cols <= 8; cols++) {
    const cw = (w + 10) / cols - 10, rows = Math.ceil(items.length / cols), row = Math.floor(Math.min(cw * 0.8, (high - (rows - 1) * 10) / rows));
    if (cw < 124) break;
    if (row >= 84 && (!best || cw * row > best.area)) best = { cols, row, area: cw * row };
  }
  return best;
}

// phone: one grid, each heading a title across it, the tiles under it big
// (three across upright, more on its side)
function flowGrid(p, bs, w, gridCols) {
  const big = Math.min(innerWidth, innerHeight) >= 600;          // (a tablet)
  const plan = phonePlan(defaultPlan(bs, gridCols), pageLayout(p));
  const fit = big && !arranging ? fitTiles(plan.filter((x) => !x.hidden), w) : null;
  const cols = fit ? fit.cols : Math.max(3, Math.min(6, Math.floor((w + 8) / (big ? 164 : 112))));
  const box = h("div.rm-flow" + (big ? ".big" : "") + (arranging ? ".arranging" : ""));
  box.style.setProperty("--cols", cols);
  if (fit) box.style.setProperty("--row", `${fit.row}px`);
  for (const item of plan) {
    if (item.hidden && !arranging) continue;
    let el;
    if (item.head) el = h("div.rm-head", item.head);
    else {
      const b = item.b;
      el = CONTROL.has(b.kind) && b.kind !== "tempo" && b.kind !== "cuelist" ? control(b) : tile(b);
      place(el, sizeOf(item), cols);
    }
    el.dataset.aid = item.aid;
    if (item.hidden) el.classList.add("rm-hidden");
    if (arranging) arrangeChips(el, item);
    box.append(el);
  }
  return [box];
}

// ------------------------------------------------------ arranging the page
/** A line drawing of its own, like the desk's icons. */
export const draw = (path) => { const el = icon("full"); el.innerHTML = path; return el; };

function arrangeChips(el, item) {
  const chips = h("span.rm-chips");
  if (!item.head) {
    chips.append(h("button.rm-chip.size", { type: "button", "aria-label": `Size: ${SIZE_NAME[sizeOf(item)]}. Tap for the next`,
      onclick: () => {
        const cur = sizeOf(item), i = SIZES.indexOf(cur);
        changePage((lo) => { lo.size = { ...(lo.size || {}), [item.aid]: SIZES[(i + 1) % SIZES.length] }; });
      } }, draw('<path d="M9.500 3H13v3.500M13 3L8.800 7.200M6.500 13H3V9.500M3 13l4.200-4.200"/>')));
  }
  chips.prepend(h("button.rm-chip.eye" + (item.hidden ? ".off" : ""), { type: "button", "aria-label": item.hidden ? "Show on this phone" : "Hide on this phone",
    onclick: () => changePage((lo) => {
      const hide = new Set(lo.hide || []);
      if (hide.has(item.aid)) hide.delete(item.aid); else hide.add(item.aid);
      lo.hide = [...hide];
    }) }, icon("eye")));
  el.append(chips);
}

// a change to this page's layout, starting from what is on screen now
function changePage(fn) {
  const lo = { ...(pageLayout(page) || {}) };
  lo.order = [...document.querySelectorAll("#rm-play .rm-page:not(.gone) [data-aid]")].map((x) => x.dataset.aid);
  fn(lo);
  savePageLayout(page, lo);
  render(true);
}

export function setArranging(on) {
  arranging = on;
  document.body.classList.toggle("arranging", on);
  $("#rm-arrange-bar").hidden = !on;
  render(true);
}

// drag a tile or a heading: a lifted copy follows the finger, a dashed slot
// shows where it lands, and the others slide out of the way (not jump).  The
// slot only moves once the finger settles over a new place for a moment, so
// passing over tiles on the way doesn't shuffle the page; let go and the
// copy glides into the slot.  Near the top or bottom the page scrolls on.
(() => {
  const grid = $("#rm-grid");
  const SETTLE = 110, SLIDE = 200;
  const reduce = matchMedia("(prefers-reduced-motion: reduce)").matches;
  let drag = null;
  // FLIP: where each tile was, then slide it from there to its new place
  const rects = () => new Map([...grid.querySelectorAll("[data-aid]")].map((x) => [x, x.getBoundingClientRect()]));
  const slide = (was) => {
    if (reduce) return;
    for (const [x, r0] of was) {
      if (x === drag.el) continue;
      const r1 = x.getBoundingClientRect();
      const dx = r0.left - r1.left, dy = r0.top - r1.top;
      if (!dx && !dy) continue;
      x.style.transition = "none";
      x.style.transform = `translate(${dx}px, ${dy}px)`;
      x.getBoundingClientRect();                       // (the start position takes)
      x.style.transition = `transform ${SLIDE}ms cubic-bezier(.2,.8,.2,1)`;
      x.style.transform = "";
    }
  };
  // where the slot would go for the finger at (cx, cy): before or after the tile under it
  const target = (cx, cy) => {
    const g = drag.ghost;
    g.style.visibility = "hidden";
    const under = document.elementFromPoint(cx, cy);
    g.style.visibility = "";
    const t = under && under.closest("#rm-grid [data-aid]");
    if (!t || t === drag.el) return null;
    const r = t.getBoundingClientRect();
    const after = t.classList.contains("rm-head") ? cy > r.top + r.height / 2
      : (cy > r.bottom - r.height / 4) || (cx > r.left + r.width / 2 && cy > r.top + r.height / 4);
    const ref = after ? t.nextSibling : t;
    return ref === drag.el || (ref && ref === drag.el.nextSibling && !after && t === drag.el.nextSibling) ? null : { t, after };
  };
  const follow = () => {
    const d = drag;
    d.ghost.style.transform = `translate(${d.cx - d.gx}px, ${d.cy - d.gy}px) scale(1.06)`;
    const want = target(d.cx, d.cy);
    const key = want ? want.t.dataset.aid + (want.after ? ">" : "<") : "";
    if (key !== d.want) { d.want = key; d.since = performance.now(); }
    if (!want || performance.now() - d.since < SETTLE) return;
    const was = rects();
    want.t.parentNode.insertBefore(d.el, want.after ? want.t.nextSibling : want.t);
    d.want = "";
    slide(was);
    if (navigator.vibrate) navigator.vibrate(4);
  };
  const tick = () => {
    if (!drag || !drag.on) return;
    const g = grid.getBoundingClientRect();
    const step = drag.cy < g.top + 60 ? -Math.ceil((g.top + 60 - drag.cy) / 4) : drag.cy > g.bottom - 60 ? Math.ceil((drag.cy - g.bottom + 60) / 4) : 0;
    if (step) grid.scrollTop += Math.max(-24, Math.min(24, step));
    follow();                                          // (also: the finger resting still settles the slot)
    drag.raf = requestAnimationFrame(tick);
  };
  const lift = () => {
    const d = drag, r = d.el.getBoundingClientRect();
    const ghost = d.el.cloneNode(true);
    ghost.classList.add("rm-ghost");
    ghost.removeAttribute("data-aid");
    Object.assign(ghost.style, { position: "fixed", left: r.left + "px", top: r.top + "px", width: r.width + "px", height: r.height + "px", margin: 0 });
    document.body.append(ghost);
    d.ghost = ghost;
    d.gx = d.x; d.gy = d.y;                            // the finger's place on the tile when it was lifted
    d.el.classList.add("rm-slot");
    d.on = true;
    if (navigator.vibrate) navigator.vibrate(10);
    d.raf = requestAnimationFrame(tick);
  };
  grid.addEventListener("pointerdown", (e) => {
    if (!arranging || e.target.closest(".rm-chip")) return;
    const el = e.target.closest("[data-aid]");
    if (!el) return;
    e.preventDefault(); e.stopPropagation();       // (no presses while arranging)
    drag = { el, id: e.pointerId, x: e.clientX, y: e.clientY, cx: e.clientX, cy: e.clientY, on: false, raf: 0, want: "", since: 0 };
    capture(grid, e.pointerId);
  }, true);
  grid.addEventListener("pointermove", (e) => {
    if (!drag || e.pointerId !== drag.id) return;
    e.preventDefault();
    drag.cx = e.clientX; drag.cy = e.clientY;
    if (!drag.on && Math.hypot(drag.cx - drag.x, drag.cy - drag.y) < 8) return;
    if (!drag.on) lift();
  }, true);
  const end = (e) => {
    if (!drag || e.pointerId !== drag.id) return;
    const d = drag;
    drag = null;
    cancelAnimationFrame(d.raf);
    if (!d.on) return;
    // let go: it lands where the finger is now, settled or not
    drag = d;
    const last = target(d.cx, d.cy);
    if (last) { const was = rects(); last.t.parentNode.insertBefore(d.el, last.after ? last.t.nextSibling : last.t); slide(was); }
    drag = null;
    // the copy glides into the slot, then the tile is back in its place
    const r = d.el.getBoundingClientRect(), g = d.ghost;
    const done = () => {
      g.remove();
      d.el.classList.remove("rm-slot");
      if (navigator.vibrate) navigator.vibrate(8);
      changePage(() => {});
    };
    if (reduce) { done(); return; }
    g.style.transition = `transform ${SLIDE}ms cubic-bezier(.2,.8,.2,1), box-shadow ${SLIDE}ms`;
    g.style.transform = `translate(${r.left - parseFloat(g.style.left)}px, ${r.top - parseFloat(g.style.top)}px) scale(1)`;
    g.classList.add("rm-ghost-drop");
    setTimeout(done, SLIDE + 20);
  };
  grid.addEventListener("pointerup", end, true);
  grid.addEventListener("pointercancel", end, true);
})();

$("#rm-arrange-done").addEventListener("click", () => setArranging(false));

$("#rm-arrange-reset").addEventListener("click", () => {
  savePageLayout(page, null);
  note(`${pageName(page)}: back to the desk's layout`);
  render(true);
});
