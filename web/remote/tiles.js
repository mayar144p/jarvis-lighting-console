// The buttons on the phone: drawn as on the desk, and pressed - every finger kept
// track of, and let go of when the phone goes dark.

import { solidColour, solidTile } from "../app/buttons/solid.js";
import { icon } from "../app/core/icons.js";
import { rigThumb, showThumbs } from "../app/rig/rigthumb.js";
import { $, CLIENT, connected, h, headers } from "./base.js";
import { fader } from "./fader.js";
import { renderFaders, renderTimeline } from "./faderview.js";
import { act, quick, snap, snapOr } from "./link.js";
import { arranging, draw, drawPage, pageKey } from "./plan.js";
import { beside, cues, live, page, pagesThere, placeRig, renderMatch, renderTabs, renderViews, setPage, swiping, view } from "./remote.js";

export const CALM = matchMedia("(prefers-reduced-motion: reduce)").matches;

// ------------------------------------------------------------------ tiles
// a button with no colour of its own takes its kind's, as on the desk: the
// lit white for flashes, strobes and effects, red for what kills, amber for
// the special effects, green for GO
const KIND_INK = { flash: "--lit", strobe: "--lit", fx: "--lit", kill: "--live", blackout: "--live", estop: "--live",
  sfx: "--blind", fog: "--blind", laser: "--blind", page: "--text-3", go: "--go" };

export const tint = (b) => b.tint || b.colour || ink(KIND_INK[b.kind] || "--text-3", "#8b8985");

// a tile's shades from its colour, worked out here: phones from a few years
// back (an iPhone 7 stays on iOS 15) can't mix colours in CSS
const rgb = (hex) => { const m = /^#?([0-9a-f]{6})$/i.exec(String(hex || "").trim()); const n = parseInt(m ? m[1] : "94a3b8", 16); return [n >> 16, (n >> 8) & 255, n & 255]; };

const mix = (a, b, k) => { const x = rgb(a), y = rgb(b); return `rgb(${x.map((v, i) => Math.round(v * k + y[i] * (1 - k))).join(",")})`; };

// the desk's named colours (web/app/css/tokens.css, which the page loads),
// read once as hex for mixing a button's colour into them
let inks = null;

export const ink = (name, fallback) => {
  if (!inks) inks = getComputedStyle(document.documentElement);
  return inks.getPropertyValue(name).trim() || fallback;
};

export function paint(el, colour) {
  const c = rgb(colour).join(",");
  const surface = ink("--raised", "#27292c"), line = ink("--line", "#2a2c2f"), text = ink("--text", "#eceae4");
  el.style.setProperty("--tint", `rgb(${c})`);
  el.style.setProperty("--tint-bg", mix(colour, surface, 0.14));
  el.style.setProperty("--tint-edge", mix(colour, line, 0.6));
  el.style.setProperty("--tint-down", mix(colour, surface, 0.38));
  el.style.setProperty("--tint-soft", `rgba(${c},.5)`);
  el.style.setProperty("--tint-text", mix(colour, text, 0.7));
}

// CO2, confetti, sparks, flames, fog and lasers play on a tap, the same as
// on the desk: the desk's ARM FX is what lets fire and lasers go (a phone
// can't fire what isn't armed).  Their tiles are drawn with a
// double edge so they stand out.
const RISKY = new Set(["sfx", "fog", "laser"]);

export const CONTROL = new Set(["fader", "xy", "tempo", "cuelist"]);

// a page button that only turns the page: the tabs at the top do that
export const justTurns = (b) => b.kind === "page" && !b.release_here && !(b.turn_on || []).length;

const SIZE_WH = { wide: [2, 1], tall: [1, 2], big: [2, 2] };

export const spanOf = (b) => (b.w || b.h ? [b.w || 1, b.h || 1] : SIZE_WH[b.size] || [1, 1]);

const modeText = (b) => (b.kind === "page" || b.kind === "folder" ? "page" : b.mode === "hold" ? "hold" : b.mode === "latch" ? "on/off" : "");

// (a button with no picture of its own says what it is with the desk's icon)
const KIND_ICON = { kill: "dark", blackout: "dark", estop: "warn", fxkill: "stop", go: "go", cuelist: "cues", release: "undo", sfx: "spark", fog: "wave", laser: "beam", arm: "bolt", page: "pages", folder: "folder", tempo: "hand" };

const SIGN = { page: "page", hold: "hold", "on/off": "latch" };

// the finger stays the tile's even if it slides off (a pointer the browser
// has already let go of can't be captured: carry on without it)
export const capture = (el, id) => { try { el.setPointerCapture(id); } catch (e) { /* fine */ } };

let seq = 0;

export const held = new Map();                  // button id -> finger

function press(b, down, finger = null) {
  if (down) { held.set(b.id, finger); if (navigator.vibrate) navigator.vibrate(8); } else held.delete(b.id);
  // (a hold button: the desk lets go by itself if this phone goes quiet - see below)
  act("quick_press", { id: b.id, down, seq: ++seq, client: CLIENT, lease: b.mode === "hold" }).catch(() => {});
  aliveTick();
  if (!held.size) redrawIfDue();
}

// Fail-safes for a finger that never lifts, as far as the desk can tell:
// - while this phone holds a hold button it checks in every second, and the
//   desk lets go of it after 3 s without one (locked, out of Wi-Fi, closed);
// - hidden (screen locked, another app, the tab switched) it lets go of
//   everything it holds at once - a held button never outlives the phone's
//   attention.
let aliveTimer = 0;

function aliveTick() {
  const holding = [...held.keys()].some((id) => { const x = quick().buttons.find((y) => y.id === id); return x && x.mode === "hold"; });
  if (holding && !aliveTimer) {
    aliveTimer = setInterval(() => { act("quick_alive", { client: CLIENT }).catch(() => {}); }, 1000);
  } else if (!holding && aliveTimer) { clearInterval(aliveTimer); aliveTimer = 0; }
}

export function letGoOfAll() {
  for (const id of [...waiting.keys()]) drop(id);
  for (const id of [...held.keys()]) {
    const b = quick().buttons.find((x) => x.id === id);
    held.delete(id);
    if (!b || b.mode !== "hold") continue;
    try {
      fetch("/api/console", { method: "POST", keepalive: true, headers: headers(true),
        body: JSON.stringify({ action: "quick_press", params: { id, down: false, seq: ++seq, client: CLIENT } }) }).catch(() => {});
    } catch (e) { /* the desk lets go by itself in 3 s */ }
  }
  for (const free of [...downTiles]) free();
  aliveTick();
  redrawIfDue();
}

document.addEventListener("visibilitychange", () => { if (document.visibilityState === "hidden") letGoOfAll(); });

window.addEventListener("pagehide", letGoOfAll);

window.addEventListener("blur", () => { if (held.size || waiting.size) letGoOfAll(); });

// Is it a press, or the start of a swipe or a scroll?  A finger that lands
// on a tile shows it pressed at once; where the page can move, the desk hears
// it a blink later (45 ms) or the moment the finger lifts, whichever comes
// first - by then a swipe has shown itself, and presses nothing.  Once it is
// a press, the finger is the tile's: the page stays put under it however it
// slides, until it lifts.  With nothing to swipe or scroll, or with another
// finger already playing, there is no wait at all.
const WAIT = 45, SLOP = 7, SHORTEST = 40;

const downTiles = new Set();                     // what sets each tile with a finger on it back up

export const waiting = new Map();                       // finger -> {go(), off(), x, y, at, timer}

const canMove = () => { const g = $("#rm-grid"); return pagesThere().length > 1 || g.scrollHeight > g.clientHeight + 2; };

function begin(e, go, off) {
  if (held.size || waiting.size || !canMove()) { for (const id of [...waiting.keys()]) now(id); go(false); return; }
  waiting.set(e.pointerId, { go, off, x: e.clientX, y: e.clientY, at: performance.now(), timer: setTimeout(() => now(e.pointerId), WAIT) });
}

export function now(id, lifted = false) {
  const w = waiting.get(id);
  if (!w) return;
  clearTimeout(w.timer); waiting.delete(id);
  w.go(lifted ? Math.max(SHORTEST, performance.now() - w.at) : false);
}

export function drop(id) {
  const w = waiting.get(id);
  if (!w) return;
  clearTimeout(w.timer); waiting.delete(id);
  w.off();
}

window.addEventListener("pointermove", (e) => { const w = waiting.get(e.pointerId); if (w && Math.hypot(e.clientX - w.x, e.clientY - w.y) > SLOP) drop(e.pointerId); }, true);

// a finger lifted anywhere lets go of the button it held, even if the page was redrawn
export const lift = (e) => {
  const w = waiting.get(e.pointerId);
  if (w && e.type === "pointerup" && Math.hypot(e.clientX - w.x, e.clientY - w.y) <= SLOP) now(e.pointerId, true); else drop(e.pointerId);
  for (const [id, f] of [...held]) {
    if (f !== e.pointerId) continue;
    const b = quick().buttons.find((x) => x.id === id);
    if (b && b.mode === "hold") press(b, false); else held.delete(id);
  }
};

window.addEventListener("pointerup", lift, true);

window.addEventListener("pointercancel", lift, true);

// (a finger that plays a tile doesn't also scroll the page)
document.addEventListener("touchmove", (e) => { const t = e.target.closest && e.target.closest(".rm-btn"); if (t && t.dataset.mine && e.cancelable) e.preventDefault(); }, { passive: false });

// what lights a button plays shows as a picture of them
const PLAYS = new Set(["several", "preset", "fx", "move", "colour", "flash", "strobe", "custom"]);

// solid colours instead of pictures, where the desk's page (or the button) says so
const isSolid = (b) => { const lay = quick().layout || {}; return (["lights", "solid"].includes(b.fill) ? b.fill : (lay[b.page] || {}).face || (lay["0"] || {}).face) === "solid"; };

export function tile(b) {
  const solid = isSolid(b), [hex, lit] = solid ? solidColour(b) : ["", false], says = modeText(b);
  const risky = RISKY.has(b.kind), pic = PLAYS.has(b.kind) && !b.kill && (!solid || lit);
  const el = h("button.rm-btn" + (solid ? ".solid" : pic ? ".pic" : ".plain") + (risky ? ".risky" : "") + (b.kind === "blackout" || b.kind === "estop" || b.kind === "kill" || b.kill ? ".danger" : ""),
    { type: "button", "aria-label": (b.label || "Button") + (says ? `, ${says}` : ""), dataset: { id: b.id } },
    pic ? rigThumb({ button: b.id, hz: b.hz }) : null, !pic && !solid && KIND_ICON[b.kind] ? KIND_ICON[b.kind] === "dark" ? draw('<circle cx="8" cy="8" r="5.500"/><path d="M4.100 4.100l7.800 7.800"/>') : icon(KIND_ICON[b.kind]) : null, says ? h(`i.rm-sign.${SIGN[says]}`) : null, h("b", b.label || "·"));
  paint(el, tint(b));
  if (solid) { solidTile(el, hex); if (lit) el.dataset.lit = "1"; }
  let finger = null;
  const free = () => { finger = null; downTiles.delete(free); el.classList.remove("down"); delete el.dataset.mine; };
  el.addEventListener("pointerdown", (e) => {
    if (finger !== null || !connected || arranging || e.button > 0) return;      // (arranging: tiles move, they don't play)
    e.preventDefault();
    const id = finger = e.pointerId;
    capture(el, id);
    el.classList.add("down");
    downTiles.add(free);
    begin(e, (short) => {
      el.dataset.mine = "1";
      if (b.kind === "page" || b.kind === "folder") {
        if (b.release_here || (b.turn_on || []).length) act("quick_press", { id: b.id, down: true }).catch(() => {});
        setPage(b.to_page || 1);
        return;
      }
      if (held.get(b.id) === "short") press(b, false);           // (tapped again within a blink)
      press(b, true, short ? "short" : id);
      // a tap shorter than the wait: the desk holds it as long as the finger did
      if (short) setTimeout(() => { if (held.get(b.id) !== "short") return; if (b.mode === "hold") press(b, false); else { held.delete(b.id); redrawIfDue(); } }, short);
    }, free);
  });
  const up = (e) => {
    if (finger === null || e.pointerId !== finger) return;
    drop(e.pointerId);
    free();
    if (held.get(b.id) !== e.pointerId) return;
    if (b.mode === "hold") press(b, false); else { held.delete(b.id); redrawIfDue(); }
  };
  el.addEventListener("pointerup", up);
  el.addEventListener("pointercancel", up);
  el.addEventListener("lostpointercapture", up);
  el.addEventListener("contextmenu", (e) => e.preventDefault());
  return el;
}

export function faderValue(b) {
  const c = b.control || { what: "master" };
  if (c.what === "lights") return (quick().faders || {})[b.id] ?? (c.mode === "speed" ? 50 : c.mode === "strobe" ? 31 : 0);
  if (c.what === "master") return snapOr("master", 100);
  if (c.what === "speed") return Math.round(Math.min(100, (snapOr("speed_master", 1) || 1) * 50));
  if (c.what === "playback") { const p = ((snap && snap.playbacks) || []).find((x) => x.n === c.playback); return p ? p.level : 0; }
  return 0;
}

function throttle(fn, ms) {
  let t = 0, last = null;
  return (x) => { last = x; if (t) return; fn(x); t = setTimeout(() => { t = 0; if (last !== x) fn(last); }, ms); };
}

export function control(b) {
  const el = h("div.rm-ctl", { dataset: { id: b.id } });
  paint(el, tint(b));
  if (b.kind === "fader") {
    const out = h("output"), inp = h("input", { type: "range", min: 0, max: 100, value: faderValue(b), "aria-label": b.label });
    el.classList.add("fader", "rm-fd");
    el.append(h("i.rm-fd-rail"), h("i.rm-fd-fill"), h("i.rm-fd-cap"), h("span.rm-fd-txt", h("b", b.label), out), inp);
    el.live = fader({ box: el, input: inp, show: (v) => { out.textContent = `${v}%`; }, send: (x) => act("quick_fader", { id: b.id, level: x }).catch(() => {}) }).live;
  } else if (b.kind === "xy") {
    const dot = h("i.rm-xy-dot"), pad = h("div.rm-xy", dot);
    const send = throttle(([pan, tilt]) => act("quick_xy", { id: b.id, pan, tilt }).catch(() => {}), 70);
    let f = null;
    const at = (e) => {
      const r = pad.getBoundingClientRect();
      const x = Math.max(0, Math.min(1, (e.clientX - r.left) / r.width)), y = Math.max(0, Math.min(1, (e.clientY - r.top) / r.height));
      dot.style.left = x * 100 + "%"; dot.style.top = y * 100 + "%";
      send([Math.round(x * 255), Math.round((1 - y) * 255)]);
    };
    pad.addEventListener("pointerdown", (e) => { if (f !== null) return; f = e.pointerId; capture(pad, f); at(e); });
    pad.addEventListener("pointermove", (e) => { if (f === e.pointerId) at(e); });
    for (const ev of ["pointerup", "pointercancel"]) pad.addEventListener(ev, (e) => { if (f === e.pointerId) f = null; });
    el.classList.add("xy");
    el.append(h("b", b.label), pad);
    pad.append(h("i.rm-xy-h"), h("i.rm-xy-v"));
  } else {
    // the tempo (tap on the beat) and a cue list (GO): a press each
    return tile(b);
  }
  return el;
}

// --------------------------------------------------------------- the page
// The tiles of one page in the desk's order: by row, then column.  A big
// tile keeps its size; the cells it covers on the desk are skipped.  One
// that stands free of the grid there comes in where it is.
export function pageItems(p) {
  const q = quick();
  const lay = { cols: 8, rows: 3, ...(q.layout_default || {}), ...((q.layout || {})[p] || {}) };
  const near = (b) => (b.at ? { ...b, w: Math.max(1, Math.round(b.at[2])), h: Math.max(1, Math.round(b.at[3])),
    slot: Math.min(lay.rows - 1, Math.round(b.at[1])) * lay.cols + Math.min(lay.cols - 1, Math.round(b.at[0])) + 1 } : b);
  const bs = q.buttons.filter((b) => b.page === p && (b.at || b.slot <= lay.cols * lay.rows)).map(near).sort((a, b) => a.slot - b.slot);
  return { lay, bs };
}

// A tablet keeps the page's own grid when every cell gets a good-sized
// finger target (72 px) and there is height for it; else the tiles flow.
export const MIN_CELL = 72;

export let shown = null, due = false;                   // the page on the screen {p, key, el}; one to draw again once no finger is on it
export const setShown = (now) => { shown = now; };

const redrawIfDue = () => { if (due && !held.size && !waiting.size && !swiping()) { due = false; render(); } };

export function render(force = false) {
  if (!snap) return;
  renderViews();
  const side = beside(), grid = $("#rm-grid"), play = $("#rm-play"), panel = $("#rm-side");
  document.body.classList.toggle("split", side);
  panel.hidden = !side;
  $("#rm-pages").hidden = view !== "buttons";
  grid.dataset.view = view;
  if (side && cues.el.parentNode !== panel) panel.replaceChildren(cues.el);
  placeRig();
  if (view !== "buttons") {
    shown = null;
    if (view === "faders") renderFaders(play);
    else if (view === "cues") { if (cues.el.parentNode !== play) play.replaceChildren(cues.el); }
    else if (view === "timeline") renderTimeline(play);
    else renderMatch(play);
    live();
    return;
  }
  renderTabs();
  // (a finger is on a tile of this page: the page is drawn again when it lifts)
  if (shown && shown.p === page && (held.size || waiting.size || swiping()) && shown.el.isConnected) { due = true; live(); return; }
  const key = pageKey(page);
  if (force || !shown || shown.p !== page || shown.key !== key || !shown.el.isConnected) {
    const el = drawPage(page);
    const old = shown && shown.el;
    // a button still held on the page that goes: out of sight until the finger lifts, so its lift is heard
    if (old && held.size && old.isConnected && old.querySelector("[data-mine]")) { old.classList.add("gone"); play.replaceChildren(el, old); setTimeout(clearGone, 1000); } else play.replaceChildren(el);
    shown = { p: page, key, el };
    showThumbs(el);
  }
  live();
}

function clearGone() {
  if (held.size) { setTimeout(clearGone, 1000); return; }
  for (const x of document.querySelectorAll(".rm-page.gone")) x.remove();
}

export const room = () => $("#rm-play").clientWidth || innerWidth;
