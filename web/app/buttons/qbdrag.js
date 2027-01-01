// Setting up a page of buttons by hand - with a finger as with a mouse: a
// button carried to another place, onto another button (they change places),
// to another page (held over the page's key, that page opens under it), or
// onto Remove; its corner dragged to size it; a ready-made one carried in
// from the Add panel.  Snap on: it goes to the page's places, or right
// beside one that stands free of them.  Snap off: it stays where it is let
// go.  Where it will land is drawn the whole time, and it glides there.
// Where that is: qbplace.js.  Nothing here knows what a button does.
import { $, $$, h, toast, count } from "../core/ui.js";
import { run } from "../core/actions.js";
import { emit } from "../core/store.js";
import { desk } from "./quickbuttons.js";
import { clash, freeAt, isTitle, sizeTo, snapTo } from "./qbplace.js";

const LIFT = 8;               // a finger moves this far before it carries the button
const TURN_MS = 450;          // held over a page's key this long: that page opens
const PULL = 14;              // anywhere: this near a line it lines up with it (pixels)
const LEAST = 44;             // no button smaller than a finger (pixels)

let snapping = true;
try { snapping = localStorage.getItem("haze.qb.snap") !== "0"; } catch { /* private window */ }
export const snapOn = () => snapping;
export function setSnap(on) {
  snapping = !!on;
  try { localStorage.setItem("haze.qb.snap", on ? "1" : "0"); } catch { /* private window */ }
  emit("qbsnap", snapping);
}
const calm = () => matchMedia("(prefers-reduced-motion: reduce)").matches;

/** The page's places on the screen: where each column and row starts and how
 *  big it is (a row of titles is a low one). */
export function gridAt() {
  const grid = $("#qb-grid");
  if (!grid) return null;
  const cs = getComputedStyle(grid), r = grid.getBoundingClientRect(), gap = parseFloat(cs.columnGap) || 4, lay = desk.layout();
  const track = (list, start, n) => {
    const size = String(list).split(" ").map(parseFloat).filter((v) => v >= 0).slice(0, n);
    while (size.length < n) size.push(size[size.length - 1] || 60);
    const from = [];
    let at = start;
    for (const s of size) { from.push(at); at += s + gap; }
    return {
      size, from,
      px: (u) => { const k = Math.max(0, Math.min(n - 1, Math.floor(u + 1e-6))); return from[k] + (u - k) * (size[k] + gap); },
      at: (p) => { let k = 0; while (k < n - 1 && p >= from[k + 1]) k++; return k + (p - from[k]) / (size[k] + gap); } };
  };
  const X = track(cs.gridTemplateColumns, r.left + parseFloat(cs.paddingLeft), lay.cols), Y = track(cs.gridTemplateRows, r.top + parseFloat(cs.paddingTop) - grid.scrollTop, lay.rows);
  // (a place as most of them are, for what isn't on the page yet)
  const w = Math.max(...X.size), hgt = Math.max(...Y.size);
  return { cols: lay.cols, rows: lay.rows, gap, w, h: hgt, rect: r, X, Y,
    box: ([x, y, bw, bh]) => { const l = X.px(x), t = Y.px(y); return [l, t, X.px(x + bw) - gap - l, Y.px(y + bh) - gap - t]; },
    size: (cw, ch) => [cw * (w + gap) - gap, ch * (hgt + gap) - gap],
    pull: [PULL / (w + gap), PULL / (hgt + gap)], least: [Math.min(1, LEAST / (w + gap)), Math.min(1, LEAST / (hgt + gap))] };
}
const put = (el, [x, y, w, hh]) => Object.assign(el.style, { left: `${x}px`, top: `${y}px`, width: `${w}px`, height: `${hh}px` });
// the frame that shows where a button lands, or how big it gets - and the
// lines it lines up with when it goes anywhere
function frame() {
  const el = h("div.qb-sizing", { hidden: true }), guides = [];
  document.body.append(el);
  const lines = (list = []) => {
    while (guides.length < list.length) { const x = h("div.qb-guide"); guides.push(x); document.body.append(x); }
    guides.forEach((x, i) => { x.hidden = !list[i]; if (list[i]) put(x, list[i]); });
  };
  return { hide: () => { el.hidden = true; lines(); }, gone: () => { el.remove(); guides.forEach((x) => x.remove()); },
    show(box, { cls = "", says = "", guide = [] } = {}) {
      el.className = `qb-sizing ${cls}`;
      el.dataset.says = says;
      el.hidden = false;
      put(el, box);
      lines(guide);
    } };
}
function guidesOf(g, spot) {
  const l = spot.lines || { x: [], y: [] }, [bx, by, bw, bh] = g.box(spot.r), r = g.rect, half = g.gap / 2;
  return [...l.x.map((v) => [v > spot.r[0] ? bx + bw + half - 0.5 : bx - half - 0.5, r.top, 1, r.height]), ...l.y.map((v) => [r.left, v > spot.r[1] ? by + bh + half - 0.5 : by - half - 0.5, r.width, 1])];
}

let now = null;               // the one being carried
export const carrying = () => !!now;

/**
 * Follow a press that may become a carry.  `el` is what was pressed and is
 * copied to be carried; `w`,`h` its size in places; `from` {page, slot, b}
 * for a button of the page, or `piece` for a new one (`row`: a title that
 * takes a row of its own); `tap` runs when it was only a press.
 */
export function carry(e, { el, w = 1, h: hgt = 1, from = null, piece = null, row = false, tap = null }) {
  if (now) return;
  const start = { x: e.clientX, y: e.clientY }, box = el.getBoundingClientRect(), mine = from ? from.b : piece;
  const title = mine.kind === "label" && (from ? isTitle(from.b) : row);
  const hold = [(e.clientX - box.left) / box.width, (e.clientY - box.top) / box.height];
  let ghost = null, land = null, mark = null, over = null, timer = 0, aside = null, tick = 0;
  now = { from, piece };

  const lift = () => {
    const g = gridAt();
    if (!g) return;
    w = Math.min(w, g.cols); hgt = Math.min(hgt, g.rows);
    ghost = el.cloneNode(true);
    ghost.removeAttribute("id");
    ghost.classList.remove("qsel", "drop");
    ghost.classList.add("qb-ghost");
    // (a copy of a canvas is empty: its picture goes along)
    const pics = $$("canvas", el);
    $$("canvas", ghost).forEach((c, i) => { const p = pics[i]; if (p && p.width) { c.width = p.width; c.height = p.height; c.getContext("2d").drawImage(p, 0, 0); } });
    const [gw, gh] = from ? [box.width, box.height] : title ? [g.size(w, 1)[0], Math.min(g.h, 40)] : g.size(w, hgt);
    Object.assign(ghost.style, { left: "", top: "", width: `${gw}px`, height: `${gh}px`, gridColumn: "", gridRow: "" });
    if (!from) { hold[0] = Math.min(0.85, Math.max(0.15, hold[0])); hold[1] = Math.min(0.85, Math.max(0.15, hold[1])); }
    ghost.style.transformOrigin = `${hold[0] * 100}% ${hold[1] * 100}%`;
    document.body.append(ghost);
    document.body.classList.add("qb-carry");
    el.classList.add("lifted");
    mark = frame();
    requestAnimationFrame(() => { if (ghost) ghost.classList.add("up"); });
  };
  const turn = (key) => {
    clearTimeout(timer);
    if (over) over.classList.remove("drop", "turning");
    over = key;
    if (!key) return;
    key.classList.add("drop");
    const p = +key.dataset.page;
    if (!p || p === desk.page()) return;
    key.classList.add("turning");
    timer = setTimeout(() => { over = null; desk.setPage(p); follow(); }, TURN_MS);
  };
  // the one it would change places with glides to where this one came from
  const stepAside = (id, g, me) => {
    const it = id && $(`#qb-grid [data-id="${CSS.escape(id)}"]`);
    if (aside && aside !== it) { aside.classList.remove("aside"); aside.style.transform = ""; aside = null; }
    if (!it || !me || aside === it) return;
    const [ax, ay, aw, ah] = g.box(me), o = $(`#qb-grid [data-id="${CSS.escape(id)}"]`).getBoundingClientRect();
    it.classList.add("aside");
    it.style.transform = `translate(${ax - o.left}px, ${ay - o.top}px) scale(${aw / o.width}, ${ah / o.height})`;
    aside = it;
  };
  let lastE = e;
  const move = (ev) => {
    if (ev.pointerId !== e.pointerId) return;
    lastE = ev;
    if (!ghost) {
      if (Math.hypot(ev.clientX - start.x, ev.clientY - start.y) < LIFT) return;
      lift();
      if (!ghost) return;
    }
    ev.preventDefault();
    if (!tick) tick = requestAnimationFrame(follow);           // (once a frame, however fast the screen reports the finger)
  };
  function follow() {
    tick = 0;
    if (!ghost) return;
    const ev = lastE, gw = parseFloat(ghost.style.width), gh = parseFloat(ghost.style.height);
    const x = ev.clientX - hold[0] * gw, y = ev.clientY - hold[1] * gh;
    const under = document.elementFromPoint(ev.clientX, ev.clientY);
    const key = under && under.closest("[data-page]:is(#qb-pages button, .sf-pages button), .sf-bin");
    if (key !== over) turn(key || null);
    // (over a key along the foot it shrinks beside the finger: the key stays in sight)
    ghost.classList.toggle("small", !!key);
    ghost.style.translate = key ? `${x + 16}px ${y - 26}px` : `${x}px ${y}px`;
    const g = gridAt();
    land = null;
    if (!key && g && ev.clientX > g.rect.left && ev.clientX < g.rect.right && ev.clientY > g.rect.top - 20 && ev.clientY < g.rect.bottom + 20) land = spot(ev, g, x, y);
    stepAside(land && land.trade ? land.trade.b.id : null, g, land && land.me);
    if (land) mark.show(land.line ? land.line : g.box(land.r), { cls: land.trade ? "trade" : land.line ? "row" : land.at ? "free" : "", says: land.trade ? "Change places" : land.line ? "A row of its own" : "", guide: land.at ? guidesOf(g, land) : [] });
    else mark.hide();
    ghost.classList.toggle("off", !land && !key);
  }
  // Where it goes if it is let go now
  function spot(ev, g, x, y) {
    const all = desk.places(), own = from && from.page === desk.page() ? all.find((o) => o.b.slot === from.slot) : null, others = all.filter((o) => o !== own);
    const size = own ? own.r.slice(2) : [w, hgt], want = [g.X.at(x), g.Y.at(y), ...size];
    if (title) want[1] = g.Y.at(ev.clientY) - 0.5;
    // held over the middle of another one as big (or bigger): they change places
    const hit = from && !ev.altKey && others.find((o) => {
      const [l, t, bw, bh] = g.box(o.r), m = snapping ? 0.12 : 0.22;
      return ev.clientX > l + bw * m && ev.clientX < l + bw * (1 - m) && ev.clientY > t + bh * m && ev.clientY < t + bh * (1 - m);
    });
    if (hit && (!title || isTitle(hit.b)) && hit.r[2] >= size[0] - 0.05 && hit.r[3] >= size[1] - 0.05) return { r: hit.r, trade: hit, slot: hit.b.slot, me: own && own.r };
    const free = others.filter((o) => o.at).map((o) => o.r), taken = others.filter((o) => !o.at).map((o) => o.r);
    if (!snapping) return freeAt(want, { cols: g.cols, rows: g.rows, others: [...free, ...taken], pull: g.pull });
    const s = snapTo(want, { cols: g.cols, rows: g.rows, free, taken, px: [g.w + g.gap, g.h + g.gap] });
    // a title over buttons: a row opens for it there (what is there goes down)
    if (s && s.slot && title && taken.some((r) => clash(r, s.r) && !others.some((o) => o.r === r && isTitle(o.b)))) {
      const [l, t, bw] = g.box(s.r);
      s.row = true;
      s.line = [l, t - g.gap / 2 - 2, bw, 4];
    }
    return s;
  }
  const done = async (ev) => {
    if (ev.pointerId !== e.pointerId) return;
    window.removeEventListener("pointermove", move, true);
    window.removeEventListener("pointerup", done, true);
    window.removeEventListener("pointercancel", done, true);
    if (tick) { cancelAnimationFrame(tick); follow(); }
    clearTimeout(timer);
    const key = over, g = ghost && gridAt(), it = ghost, still = aside;
    ghost = null;
    if (over) over.classList.remove("drop", "turning");
    if (mark) mark.gone();
    document.body.classList.remove("qb-carry");
    now = null;
    const back = () => { el.classList.remove("lifted"); if (still) { still.classList.remove("aside"); still.style.transform = ""; } };
    if (!it || ev.type === "pointercancel") { if (it) it.remove(); back(); if (!it && ev.type === "pointerup" && tap) tap(); return; }
    const page = desk.page(), copy = !!ev.altKey, home = land && from && from.page === page && (land.slot ? land.slot === from.slot && !land.row : false);
    // it glides into its place, and stays there until the page is drawn again
    const glide = (to, fade = false) => {
      const [x, y, bw, bh] = to;
      it.classList.remove("up", "off", "small");
      it.classList.add("landing");
      Object.assign(it.style, { translate: `${x}px ${y}px`, width: `${bw}px`, height: `${bh}px` });
      if (fade) it.style.opacity = "0";
    };
    let sent = null, says = "";
    const drawn = desk.next();
    desk.hush(mine);
    if (key && key.matches(".sf-bin")) {
      it.remove();
      back();
      if (from) desk.remove(from.b);
      return;
    }
    if (key) {
      const p = +key.dataset.page;
      if (from && p !== from.page) { sent = run("quick_move", { page: from.page, slot: from.slot, to_page: p, to_slot: "free", copy }); says = `${copy ? "Copied" : "Moved"} to ${desk.pageName(p)}`; }
      else if (piece) { sent = run("quick_place", { page: p, buttons: [{ button: piece }] }); says = `Added to ${desk.pageName(p)}`; }
      const k = key.getBoundingClientRect();
      it.style.opacity = "0";
      it.style.translate = `${k.left - parseFloat(it.style.width) / 2 + k.width / 2}px ${k.top}px`;
    } else if (land && !home) {
      glide(land.line ? [land.line[0], land.line[1], land.line[2], Math.min(40, box.height)] : g.box(land.r));
      const place = land.at ? { at: land.at } : {};
      if (piece) sent = run("quick_place", { page, buttons: [{ ...(land.slot ? { slot: land.slot } : {}), ...(land.row ? { row: true } : {}), button: { ...piece, ...place, ...(land.slot && (land.w > 1 || land.h > 1) ? { w: land.w, h: land.h } : {}) } }] });
      else if (land.trade) sent = run("quick_move", { page: from.page, slot: from.slot, to_page: page, trade: land.trade.b.slot });
      else sent = run("quick_move", { page: from.page, slot: from.slot, to_page: page, copy, ...(land.at ? place : { to_slot: land.slot, room: true }), ...(title && !copy ? { row: land.row || "close" } : {}) });
    } else if (own()) glide(own());
    else glide([ev.clientX, ev.clientY, 10, 10], true);
    function own() { const o = from && $(`#qb-grid [data-id="${CSS.escape(from.b.id || "")}"]`); if (!o) return null; const r = o.getBoundingClientRect(); return [r.left, r.top, r.width, r.height]; }
    if (!sent) { setTimeout(() => { it.remove(); back(); }, calm() ? 0 : 150); return; }
    const [r] = await Promise.all([sent, new Promise((ok) => setTimeout(ok, calm() ? 0 : 130))]);
    // (the page drawn again by now; the picture of it goes a frame later)
    if (r.ok) await drawn;
    back();
    desk.hush(null);
    requestAnimationFrame(() => it.remove());
    desk.placed(r, says);
    if (r.ok && !key && r.summary !== "same place") desk.landed((r.ids || [r.id])[0], !!piece);
  };
  // (on the window: the page can be drawn again under the finger)
  window.addEventListener("pointermove", move, { capture: true, passive: false });
  window.addEventListener("pointerup", done, true);
  window.addEventListener("pointercancel", done, true);
}

/** Its corner dragged: how big it is.  Snap on: whole places, and the buttons
 *  in the way move over; off: as big as you like, up to the one beside it. */
export function sizeBy(e, el, b) {
  const g = gridAt(), all = desk.places(), own = all.find((o) => o.b.id === b.id);
  if (!g || !own) return;
  e.preventDefault();
  e.stopPropagation();
  const [x, y] = own.r, mark = frame(), others = all.filter((o) => o !== own).map((o) => o.r), grip = el.getBoundingClientRect(), off = [grip.right - e.clientX, grip.bottom - e.clientY];
  let r = own.r;
  mark.show(g.box(r));
  el.classList.add("sizing");
  const move = (ev) => {
    if (ev.pointerId !== e.pointerId) return;
    const want = [x, y, g.X.at(ev.clientX + off[0] + g.gap) - x, g.Y.at(ev.clientY + off[1] + g.gap) - y];
    r = sizeTo(want, { cols: g.cols, rows: g.rows, others, snap: snapping, pull: g.pull, least: g.least });
    mark.show(g.box(r), { cls: snapping ? "" : "free" });
  };
  const up = (ev) => {
    if (ev.pointerId !== e.pointerId) return;
    window.removeEventListener("pointermove", move, true);
    window.removeEventListener("pointerup", up, true);
    window.removeEventListener("pointercancel", up, true);
    mark.gone();
    el.classList.remove("sizing");
    if (ev.type === "pointerup" && (r[2] !== own.r[2] || r[3] !== own.r[3])) desk.resize(b, r[2], r[3]);
  };
  window.addEventListener("pointermove", move, true);
  window.addEventListener("pointerup", up, true);
  window.addEventListener("pointercancel", up, true);
}

/** Says what moved to make room, when something did. */
export const madeRoom = (r) => { if (r && r.ok && (r.moved || []).length) toast(`${count(r.moved.length, "button")} moved over to make room`); };
