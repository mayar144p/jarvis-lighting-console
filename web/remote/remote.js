// The phone and tablet remote (web/remote.html): the show in your hand, made
// to be played with a thumb.  It presses the desk's own buttons and cues, so
// everything does exactly what it does there - and it edits nothing.
//
// The frame: one slim line at the top; Blackout, the master and Release all in
// a dock above the tabs at the bottom; between them the live picture of the
// rig and what is being played.  Buttons flow into thumb-sized tiles (three
// across upright, more on its side) under their headings; a tablet shows the
// page's own grid, as on the desk, while every cell stays big enough for a
// finger.  Cues (cuedeck.js) lead with one list and one GO, and stand beside
// the buttons where there is room.  Faders stand up like a console's.

import { groupColour } from "../app/play/groupcolour.js";
import { icon } from "../app/core/icons.js";
import { matchView } from "./match.js";
import { picturesFrom, rigThumb, showThumbs } from "../app/rig/rigthumb.js";
import { solidColour, solidTile } from "../app/buttons/solid.js";
import { applySnapDiff, setSnapshot, state } from "../app/core/store.js";
import { cueDeck } from "./cuedeck.js";
import { dropFaders, fader } from "./fader.js";
import { lamps, lightNow, liveRig, wake as wakeRig } from "./livepic.js";

const $ = (s) => document.querySelector(s);
const h = (tag, attrs = {}, ...kids) => {
  // (no attributes: the second argument is already a child)
  if (attrs === null || typeof attrs !== "object" || attrs instanceof Node || Array.isArray(attrs)) { kids.unshift(attrs); attrs = {}; }
  const [name, ...cls] = tag.split(".");
  const el = document.createElement(name);
  if (cls.length) el.className = cls.join(" ");
  for (const [k, v] of Object.entries(attrs || {})) {
    if (v === null || v === undefined || v === false) continue;
    if (k === "dataset") Object.assign(el.dataset, v);
    else if (k.startsWith("on")) el.addEventListener(k.slice(2), v);
    else if (k === "style") Object.assign(el.style, v);
    else el.setAttribute(k, v === true ? "" : v);
  }
  for (const k of kids.flat()) if (k !== null && k !== undefined && k !== false) el.append(k);
  return el;
};

// ------------------------------------------------------------------ the code
// The pairing code: kept on this device when asked (a phone on the home
// screen opens fresh each time - typing it at every gig is no remote).
// "New code" on the desk signs every device out.
const KEY = "haze.remote.code";
const clean = (t) => { const c = String(t || "").trim().replace(/[\s-]/g, ""); return /^[a-z0-9]{8,12}$/i.test(c) ? c.toUpperCase() : String(t || "").trim(); };
let code = "";
try { code = localStorage.getItem(KEY) || sessionStorage.getItem(KEY) || ""; } catch (e) { /* private window */ }
try {
  const u = new URL(location.href);
  if (u.searchParams.get("code")) {
    code = clean(u.searchParams.get("code"));
    try { localStorage.setItem(KEY, code); } catch (e) { /* ignore */ }
    u.searchParams.delete("code");
    history.replaceState(null, "", u.pathname + u.search + u.hash);
  }
} catch (e) { /* ignore */ }
// The pictures (rigthumb.js) bring the desk's api.js along, and imports run
// before this file: it has already taken the link's code out of the address
// and put it in its own place.  Taken over from there, not copied: left
// behind, an old one would win over a code typed here later.
try {
  const t = sessionStorage.getItem("haze.token");
  if (t) {
    code = clean(t);
    try { localStorage.setItem(KEY, code); } catch (e) { /* this visit only */ }
    sessionStorage.removeItem("haze.token");
  }
} catch (e) { /* no storage: the code was still in the address, above */ }
// moved here from the desk's address (see moveToName): this phone's layout,
// hidden tabs and switches come along in the link, once
try {
  if (location.hash.startsWith("#carry=")) {
    const got = JSON.parse(decodeURIComponent(escape(atob(location.hash.slice(7).replace(/-/g, "+").replace(/_/g, "/")))));
    for (const [k, v] of Object.entries(got || {})) {
      if (typeof k === "string" && k.startsWith("haze.remote.") && typeof v === "string" && localStorage.getItem(k) === null) localStorage.setItem(k, v);
    }
    history.replaceState(null, "", location.pathname + location.search);
  }
} catch (e) { /* nothing to carry */ }
const CLIENT = Math.random().toString(36).slice(2, 10);
const headers = (json) => ({ ...(json ? { "Content-Type": "application/json" } : {}), "X-Haze-Client": "remote-" + CLIENT, ...(code ? { "X-Haze-Token": code } : {}) });

// (one drag of a finger is one Undo on the desk, also when it rests on the way)
const drag = { id: "", till: 0, n: 0 };
addEventListener("pointerdown", () => { drag.id = `${CLIENT}.${++drag.n}`; drag.till = Infinity; }, true);
for (const t of ["pointerup", "pointercancel"]) addEventListener(t, () => { drag.till = performance.now() + 2500; }, true);
async function act(action, params = {}) {
  const r = await fetch("/api/console", { method: "POST", headers: headers(true), body: JSON.stringify({ action, params, stroke: performance.now() < drag.till ? drag.id : "" }) });
  if (r.status === 401) { askCode("That code didn't work - type the one the desk shows now."); throw new Error("code"); }
  const d = await r.json().catch(() => ({}));
  const res = d.result || {};
  if (!r.ok || res.ok === false || res.error) note((res.error || d.error || `the desk said no (${r.status})`).replace("(on the right, above the master)", "(under ⋯ at the top)"));   // (where it is here)
  return res;
}

// the pictures on the buttons and the cues: the rig as it looks with each,
// as on the desk
picturesFrom(async (path, body) => {
  const r = await fetch(path, { method: "POST", headers: headers(true), body: JSON.stringify(body) });
  if (!r.ok) throw new Error("HTTP " + r.status);
  return r.json();
});

// --------------------------------------------------------------- live state
let snap = null, lite = {};
let connected = false;
const quick = () => (snap && snap.quick) || { buttons: [], names: {}, layout: {}, faders: {} };
const activeIds = () => new Set(lite.quick_active || quick().active || []);
const snapOr = (k, dflt) => (lite[k] !== undefined ? lite[k] : snap && snap[k] !== undefined ? snap[k] : dflt);

function stream() {
  let delay = 500, ctrl = null, last = 0;
  setInterval(() => { if (ctrl && last && performance.now() - last > 3000) ctrl.abort(); }, 1000);
  const wake = () => { if (ctrl && (!connected || performance.now() - last > 1500)) ctrl.abort(); };
  document.addEventListener("visibilitychange", () => { if (document.visibilityState === "visible") { wake(); keepAwake(); } });
  window.addEventListener("online", wake);
  (async () => {
    for (;;) {
      ctrl = new AbortController();
      last = 0;
      try {
        const r = await fetch("/api/console/stream", { headers: headers(false), signal: ctrl.signal });
        if (r.status === 401) { askCode(code ? "The desk has a new code - type the one it shows now." : ""); return; }
        if (!r.ok || !r.body) throw new Error("HTTP " + r.status);
        delay = 500;
        last = performance.now();
        const reader = r.body.getReader(), dec = new TextDecoder();
        let buf = "";
        for (;;) {
          const { value, done } = await reader.read();
          if (done) break;
          last = performance.now();
          buf += dec.decode(value, { stream: true });
          let i;
          while ((i = buf.indexOf("\n\n")) >= 0) {
            const block = buf.slice(0, i);
            buf = buf.slice(i + 2);
            let ev = "message", data = "";
            for (const line of block.split("\n")) {
              if (line.startsWith("event: ")) ev = line.slice(7);
              else if (line.startsWith("data: ")) data += line.slice(6);
            }
            if (ev === "look") { if (data) lightNow(data); } else if (data) { try { onEvent(ev, JSON.parse(data)); } catch (e) { console.error(ev, e); } }
          }
        }
        throw new Error("stream ended");
      } catch (e) {
        setLink(false);
        await new Promise((res) => setTimeout(res, delay));
        delay = Math.min(delay * 1.8, 2000);
      }
    }
  })();
}

function onEvent(ev, d) {
  if (ev === "snapshot") { setSnapshot(d); snap = state.snap; }
  else if (ev === "snapdiff" && snap) { applySnapDiff(d); snap = state.snap; }
  else if (ev === "lite") { lite = d; if (!connected) setLink(true); live(); return; }
  else return;
  if (!connected) setLink(true);
  render();
  wakeRig();
}

const NO_LINK = "No contact with the desk. Same Wi-Fi? Trying again…";
function setLink(on) {
  if (on && !connected) setTimeout(moveToName, 400);
  connected = on;
  $("#rm-dot").classList.toggle("on", on);
  $("#rm-dot").title = on ? "Connected to the desk" : "Not connected";
  document.body.classList.toggle("offline", !on);
  if (!on) dropFaders();
  banner(on ? "" : NO_LINK);
}
// what it has to say lies over the page, so nothing moves under a finger
function banner(text) { const b = $("#rm-banner"); b.textContent = text; b.hidden = !text; b.classList.toggle("bad", text === NO_LINK); b.classList.remove("link"); b.onclick = null; }
let noteTimer = 0;
function note(text, ms = 3500) {
  banner(text);
  clearTimeout(noteTimer);
  noteTimer = setTimeout(() => banner(connected ? "" : NO_LINK), ms);
}
/** Act as the finger lands (a click only fires as it lifts); a keyboard still works. */
function pressNow(el, fn) {
  el.addEventListener("pointerdown", (e) => { if (e.button > 0 || el.disabled || !connected) return; el.classList.add("down"); fn(); });
  const up = () => el.classList.remove("down");
  for (const ev of ["pointerup", "pointercancel", "pointerleave", "lostpointercapture"]) el.addEventListener(ev, up);
  el.addEventListener("click", (e) => { if (e.detail === 0 && connected) fn(); });
  el.addEventListener("contextmenu", (e) => e.preventDefault());
}

// ------------------------------------------------------------------- views
// Buttons always; Cues when a playback has cues, Faders when there are
// groups, Timeline when it has clips - a phone shows what plays the show,
// nothing that builds it
let view = "buttons";
try { view = sessionStorage.getItem("haze.remote.view") || "buttons"; } catch (e) { /* ignore */ }
const playbacksWithCues = () => {
  const now = new Map((lite.playbacks || []).map((p) => [p.n, p]));
  return ((snap && snap.playbacks) || []).filter((p) => (p.stack || []).length).map((p) => ({ ...p, ...(now.get(p.n) || {}) }));
};
const cuesThere = () => ((snap && snap.playbacks) || []).some((p) => (p.stack || []).length);
const timelineHasClips = () => (((snap && snap.timeline) || {}).tracks || []).some((t) => (t.clips || []).length);
const groupsThere = () => (snap && snap.groups) || [];
const VIEW_ICON = { buttons: "all", cues: "cues", faders: "sliders", timeline: "wave", match: "aim" };
// the tabs the show has (Buttons always)
function viewsInShow() {
  return [["buttons", "Buttons"], cuesThere() ? ["cues", "Cues"] : null,
    groupsThere().length ? ["faders", "Faders"] : null, timelineHasClips() ? ["timeline", "Timeline"] : null].filter(Boolean);
}
// ...less the ones hidden on this phone (⋯ → Tabs on this phone; kept on the device, so
// each phone or tablet can show its own)
const HIDE_KEY = "haze.remote.hide";
let hidden = [];
try { hidden = JSON.parse(localStorage.getItem(HIDE_KEY) || "[]"); } catch (e) { hidden = []; }
function setHidden(v, hide) {
  hidden = hide ? [...new Set([...hidden, v])] : hidden.filter((x) => x !== v);
  try { localStorage.setItem(HIDE_KEY, JSON.stringify(hidden)); } catch (e) { /* this visit only */ }
  render(true);
}
// a big tablet has room for the cues beside whatever else is played: they
// stay there, and need no tab
const ROOM = matchMedia("(min-width: 900px) and (min-height: 521px)");
const SIDEWAYS = matchMedia("(orientation: landscape) and (max-height: 520px)");
const beside = () => ROOM.matches && cuesThere() && !hidden.includes("cues") && view !== "match";
function viewsThere() {
  const match = lite.matching ? [["match", "Match"]] : [];
  return [...match, ...viewsInShow().filter(([k]) => k === "buttons" || !(hidden.includes(k) || (k === "cues" && ROOM.matches)))];
}
// the desk started (or ended) matching the lights to the real room: this
// phone turns to it by itself, and back to what it showed
let matching = false, before = "buttons", matchPage = null;
function followMatch() {
  if (!snap || !!lite.matching === matching) return;
  matching = !!lite.matching;
  if (matching) { before = view === "match" ? "buttons" : view; setView("match"); }
  else { matchPage = null; if (view === "match") setView(before); else render(true); }
}
function renderMatch(grid) {
  matchPage = matchPage || matchView(h, act, () => ({ m: lite.matching, snap, lite }));
  if (!grid.contains(matchPage.el)) grid.replaceChildren(matchPage.el);
}
function setView(v) {
  view = v;
  if (v !== "buttons" && arranging) { arranging = false; document.body.classList.remove("arranging"); $("#rm-arrange-bar").hidden = true; }
  try { sessionStorage.setItem("haze.remote.view", v); } catch (e) { /* ignore */ }
  render(true);
}
function renderViews() {
  const nav = $("#rm-views");
  const there = viewsThere();
  if (!there.some(([k]) => k === view)) view = "buttons";
  document.body.dataset.view = view;
  document.body.classList.toggle("onetab", there.length < 2);
  const key = JSON.stringify([there, view]);
  if (nav.dataset.key === key) return;
  nav.dataset.key = key;
  nav.replaceChildren(...there.map(([k, label]) => h("button.rm-view" + (k === view ? ".on" : ""), { type: "button", "aria-current": k === view ? "page" : null, onclick: () => setView(k) },
    icon(VIEW_ICON[k]), h("span", label))));
}

// ------------------------------------------------------- the live picture
// What the lights do right now, over the page: slim on the buttons (it
// scrolls away with them), big on the cues.  A tap folds it away, a tap on
// the show's name brings it back; this phone remembers it, upright and on
// its side each on its own (sideways there is no height for it to begin with).
const rig = $("#rm-rig");
const RIG_KEY = () => "haze.remote.rig" + (SIDEWAYS.matches ? ".side" : "");
const rigOn = () => { try { const v = localStorage.getItem(RIG_KEY()); return v === null ? !SIDEWAYS.matches : v === "1"; } catch (e) { return true; } };
function foldRig(on) {
  try { localStorage.setItem(RIG_KEY(), on ? "1" : "0"); } catch (e) { /* this visit only */ }
  placeRig();
  if (view === "buttons") render();
}
const canFold = () => !(view === "cues" || view === "match" || beside());
function placeRig() {
  const lights = ((snap && snap.patch) || []).length > 0;
  if (view === "cues" || beside()) cues.takeRig();
  else if (rig.parentNode !== $("#rm-grid")) $("#rm-grid").prepend(rig);
  rig.hidden = !lights || view === "match" || (canFold() && !rigOn());
  const name = $("#rm-show");
  name.classList.toggle("folds", lights && canFold());
  name.setAttribute("aria-expanded", String(!rig.hidden));
  wakeRig();
}
rig.addEventListener("click", () => { if (canFold()) foldRig(false); });
$("#rm-show").addEventListener("click", () => { if (canFold()) foldRig(!rigOn()); });
liveRig($("#rm-rig canvas"));
// the running cue's name on it (or the buttons that are on)
function rigSays() {
  if (snapOr("blackout", false)) return ["Blackout", ""];
  const cues = playbacksWithCues().filter((p) => p.active && p.stack[p.index]).map((p) => p.stack[p.index].name || `Cue ${p.stack[p.index].n}`);
  if (cues.length) return ["Now", cues.join("  +  ")];
  const on = activeIds(), names = quick().buttons.filter((b) => on.has(b.id)).map((b) => b.label);
  return names.length ? ["On", names.slice(0, 3).join("  +  ") + (names.length > 3 ? `  +  ${names.length - 3} more` : "")] : ["Nothing playing", ""];
}

const cues = cueDeck({ h, act, press: pressNow, rig, tell: note, get: () => ({ lists: playbacksWithCues(), blackout: !!snapOr("blackout", false) }) });

// ------------------------------------------------------------------- pages
let page = 1;
try { page = +sessionStorage.getItem("haze.remote.page") || 1; } catch (e) { /* ignore */ }
const pageName = (p) => (quick().names || {})[p] || `Page ${p}`;
function pagesThere() {
  const q = quick();
  return [...new Set([...q.buttons.map((b) => b.page), ...Object.keys(q.names || {}).filter((k) => q.names[k]).map(Number)])]
    .filter((p) => p >= 1 && q.buttons.some((b) => b.page === p)).sort((a, b) => a - b);
}
function setPage(p) {
  if (!pagesThere().includes(p)) return;
  const grid = $("#rm-grid"), top = pageTop();
  page = p;
  try { sessionStorage.setItem("haze.remote.page", String(p)); } catch (e) { /* ignore */ }
  render(true);
  if (grid.scrollTop > top) grid.scrollTop = top;      // (a page begins at its beginning)
  tabInView();
}
/** How far the page has gone up when its tabs reach the top. */
const pageTop = () => (rig.parentNode === $("#rm-grid") && !rig.hidden ? rig.offsetHeight : 0);
function tabInView() {
  const nav = $("#rm-pages"), tab = nav.querySelector(".rm-tab.on");
  if (!tab) return;
  if (SIDEWAYS.matches && nav.scrollHeight > nav.clientHeight + 4) nav.scrollTo({ top: tab.offsetTop - nav.clientHeight / 2 + tab.offsetHeight / 2, behavior: CALM ? "auto" : "smooth" });
  else nav.scrollTo({ left: tab.offsetLeft - nav.clientWidth / 2 + tab.offsetWidth / 2, behavior: CALM ? "auto" : "smooth" });
}
const CALM = matchMedia("(prefers-reduced-motion: reduce)").matches;

// ------------------------------------------------------------------ tiles
// a button with no colour of its own takes its kind's, as on the desk: the
// lit white for flashes, strobes and effects, red for what kills, amber for
// the special effects, green for GO
const KIND_INK = { flash: "--lit", strobe: "--lit", fx: "--lit", kill: "--live", blackout: "--live", estop: "--live",
  sfx: "--blind", fog: "--blind", laser: "--blind", page: "--text-3", go: "--go" };
const tint = (b) => b.tint || b.colour || ink(KIND_INK[b.kind] || "--text-3", "#8b8985");
// a tile's shades from its colour, worked out here: phones from a few years
// back (an iPhone 7 stays on iOS 15) can't mix colours in CSS
const rgb = (hex) => { const m = /^#?([0-9a-f]{6})$/i.exec(String(hex || "").trim()); const n = parseInt(m ? m[1] : "94a3b8", 16); return [n >> 16, (n >> 8) & 255, n & 255]; };
const mix = (a, b, k) => { const x = rgb(a), y = rgb(b); return `rgb(${x.map((v, i) => Math.round(v * k + y[i] * (1 - k))).join(",")})`; };
// the desk's named colours (web/app/css/tokens.css, which the page loads),
// read once as hex for mixing a button's colour into them
let inks = null;
const ink = (name, fallback) => {
  if (!inks) inks = getComputedStyle(document.documentElement);
  return inks.getPropertyValue(name).trim() || fallback;
};
function paint(el, colour) {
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
const CONTROL = new Set(["fader", "xy", "tempo", "cuelist"]);
// a page button that only turns the page: the tabs at the top do that
const justTurns = (b) => b.kind === "page" && !b.release_here && !(b.turn_on || []).length;
const SIZE_WH = { wide: [2, 1], tall: [1, 2], big: [2, 2] };
const spanOf = (b) => (b.w || b.h ? [b.w || 1, b.h || 1] : SIZE_WH[b.size] || [1, 1]);
const modeText = (b) => (b.kind === "page" || b.kind === "folder" ? "page" : b.mode === "hold" ? "hold" : b.mode === "latch" ? "on/off" : "");
// (a button with no picture of its own says what it is with the desk's icon)
const KIND_ICON = { kill: "dark", blackout: "dark", estop: "warn", fxkill: "stop", go: "go", cuelist: "cues", release: "undo", sfx: "spark", fog: "wave", laser: "beam", arm: "bolt", page: "pages", folder: "folder", tempo: "hand" };
const SIGN = { page: "page", hold: "hold", "on/off": "latch" };

// the finger stays the tile's even if it slides off (a pointer the browser
// has already let go of can't be captured: carry on without it)
const capture = (el, id) => { try { el.setPointerCapture(id); } catch (e) { /* fine */ } };
let seq = 0;
const held = new Map();                  // button id -> finger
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
function letGoOfAll() {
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
const waiting = new Map();                       // finger -> {go(), off(), x, y, at, timer}
const canMove = () => { const g = $("#rm-grid"); return pagesThere().length > 1 || g.scrollHeight > g.clientHeight + 2; };
function begin(e, go, off) {
  if (held.size || waiting.size || !canMove()) { for (const id of [...waiting.keys()]) now(id); go(false); return; }
  waiting.set(e.pointerId, { go, off, x: e.clientX, y: e.clientY, at: performance.now(), timer: setTimeout(() => now(e.pointerId), WAIT) });
}
function now(id, lifted = false) {
  const w = waiting.get(id);
  if (!w) return;
  clearTimeout(w.timer); waiting.delete(id);
  w.go(lifted ? Math.max(SHORTEST, performance.now() - w.at) : false);
}
function drop(id) {
  const w = waiting.get(id);
  if (!w) return;
  clearTimeout(w.timer); waiting.delete(id);
  w.off();
}
window.addEventListener("pointermove", (e) => { const w = waiting.get(e.pointerId); if (w && Math.hypot(e.clientX - w.x, e.clientY - w.y) > SLOP) drop(e.pointerId); }, true);
// a finger lifted anywhere lets go of the button it held, even if the page was redrawn
const lift = (e) => {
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
function tile(b) {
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

function faderValue(b) {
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
function control(b) {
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
function pageItems(p) {
  const q = quick();
  const lay = { cols: 8, rows: 3, ...(q.layout_default || {}), ...((q.layout || {})[p] || {}) };
  const near = (b) => (b.at ? { ...b, w: Math.max(1, Math.round(b.at[2])), h: Math.max(1, Math.round(b.at[3])),
    slot: Math.min(lay.rows - 1, Math.round(b.at[1])) * lay.cols + Math.min(lay.cols - 1, Math.round(b.at[0])) + 1 } : b);
  const bs = q.buttons.filter((b) => b.page === p && (b.at || b.slot <= lay.cols * lay.rows)).map(near).sort((a, b) => a.slot - b.slot);
  return { lay, bs };
}

// A tablet keeps the page's own grid when every cell gets a good-sized
// finger target (72 px) and there is height for it; else the tiles flow.
const MIN_CELL = 72;
let shown = null, due = false;                   // the page on the screen {p, key, el}; one to draw again once no finger is on it
const redrawIfDue = () => { if (due && !held.size && !waiting.size && !swiping()) { due = false; render(); } };
function render(force = false) {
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
const room = () => $("#rm-play").clientWidth || innerWidth;
/** The height a page has under its tabs. */
const tall = () => $("#rm-grid").clientHeight - pageTop() - (SIDEWAYS.matches ? 0 : $("#rm-pages").offsetHeight) - 20;
const pageKey = (p) => { const l = quick().layout || {}; return JSON.stringify([p, room(), tall(), pageItems(p).bs, l["0"], l[p], quick().names, arranging, pageLayout(p)]); };
/** A page as an element of its own (the one a swipe brings in is drawn beside the one that goes). */
function drawPage(p) {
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
let arranging = false;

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
const draw = (path) => { const el = icon("full"); el.innerHTML = path; return el; };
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
function setArranging(on) {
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

// ------------------------------------------------------------- faders
// Channel strips, standing side by side: the grand master first (it stays
// while the others scroll sideways), then a fader per group (its lights at
// that share of whatever they are doing, as on the desk's group masters).
const groupLevel = (g) => ((lite.group_masters || {})[g.n] ?? g.master ?? 100);
function strip({ key, name, value, send, colour, heads }) {
  const out = h("output"), inp = h("input", { type: "range", min: 0, max: 100, value, "aria-label": `${name} level` });
  const rail = h("div.rm-fd.up", h("i.rm-fd-rail"), h("i.rm-fd-fill"), h("i.rm-fd-cap"), inp);
  const dots = heads && heads.length ? h("canvas.rm-lamps", { "aria-hidden": "true" }) : null;
  const el = h("section.rm-fader" + (key === "master" ? ".lead" : ""), { dataset: { key } }, out, rail, dots, h("b", name));
  paint(el, colour);
  el.live = fader({ box: el, rail, input: inp, stands: () => true, twice: true, send, show: (v) => { out.textContent = `${v}%`; el.classList.toggle("down", v < 100); } }).live;
  if (dots) lamps(dots, heads);
  return el;
}
function renderFaders(play) {
  const key = JSON.stringify(groupsThere().map((g) => [g.n, g.name, g.colour, g.heads]));
  if (play.dataset.faders === key && play.querySelector(".rm-strips")) return;
  play.dataset.faders = key;
  play.replaceChildren(h("div.rm-strips",
    strip({ key: "master", name: "Grand master", value: Math.round(snapOr("master", 100)), colour: ink("--lit", "#f1ede2"), send: (x) => act("master", { level: x }).catch(() => {}) }),
    ...groupsThere().map((g, i) => strip({ key: `g${g.n}`, name: g.name || `Group ${g.n}`, value: Math.round(groupLevel(g)), colour: groupColour(g, i), heads: g.heads,
      send: (x) => act("group_master", { group: g.n, level: x }).catch(() => {}) }))),
  h("p.rm-hint", "Tap twice for 100%. Slide off sideways to move finer."));
}
function liveFaders() {
  for (const el of document.querySelectorAll(".rm-fader[data-key]")) {
    const k = el.dataset.key, g = k === "master" ? null : groupsThere().find((x) => `g${x.n}` === k);
    if (k === "master") el.live(Math.round(snapOr("master", 100))); else if (g) el.live(Math.round(groupLevel(g)));
  }
}

// ------------------------------------------------------------- timeline
const clock = (s) => { s = Math.max(0, Math.round(s || 0)); return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}`; };
const TRACK_SAYS = { cue: "Cues", button: "Buttons", fx: "Effects", level: "Level" };
function renderTimeline(play) {
  const doc = (snap && snap.timeline) || {}, key = JSON.stringify([doc.length, doc.bpm, doc.loop, doc.markers, doc.tracks]);
  if (play.dataset.timeline === key && play.querySelector(".rm-tl")) return;
  play.dataset.timeline = key;
  const len = doc.length || 1, pct = (t) => `${100 * Math.max(0, Math.min(1, t / len))}%`;
  const tracks = (doc.tracks || []).filter((t) => (t.clips || []).length);
  const marks = (doc.markers || []).map((m) => ({ t: m.t ?? m.at ?? 0, name: m.name || "" }));
  const parts = marks.map((m, i) => { const el = h("span.rm-tl-part", m.name); el.style.left = pct(m.t); el.style.width = `calc(${pct((marks[i + 1] ? marks[i + 1].t : len) - m.t)} - 1px)`; return el; });
  const lanes = tracks.map((t) => h("div.rm-tl-lane", { title: t.name || TRACK_SAYS[t.kind] || "" }, ...t.clips.map((c, i) => {
    const el = h("i" + (c.dur || t.kind === "cue" ? "" : ".at")), end = c.dur ? c.t + c.dur : t.kind === "cue" && t.clips[i + 1] ? t.clips[i + 1].t : t.kind === "cue" ? len : c.t;
    el.style.left = pct(c.t); el.style.width = `calc(${pct(end - c.t)} - 1px)`;
    return el;
  })));
  const bar = h("div.rm-tl-bar", h("i.rm-tl-pos"), parts.length ? h("div.rm-tl-parts", ...parts) : null, ...lanes, h("i.rm-tl-now-line"));
  // tap or drag on it: go to that point (while the finger slides only the line and the clock move)
  let finger = null, at = 0;
  const where = (e) => { const r = bar.getBoundingClientRect(); at = Math.round(Math.max(0, Math.min(1, (e.clientX - r.left) / r.width)) * (doc.length || 0) * 10) / 10; bar.dataset.to = at; liveTimeline(); };
  const seek = () => act("timeline_seek", { t: at }).catch(() => {});
  bar.addEventListener("pointerdown", (e) => { if (finger !== null || !connected) return; finger = e.pointerId; capture(bar, finger); where(e); seek(); });
  bar.addEventListener("pointermove", (e) => { if (e.pointerId === finger) where(e); });
  const done = (e) => { if (e.pointerId !== finger) return; finger = null; if (e.type === "pointerup") seek(); setTimeout(() => { if (finger === null) delete bar.dataset.to; }, 300); };
  for (const ev of ["pointerup", "pointercancel"]) bar.addEventListener(ev, done);
  const play1 = h("button.rm-tl-play", { type: "button" }, icon("play"), h("b", "Play")), stop = h("button", { type: "button" }, icon("stop"), h("b", "Stop"));
  pressNow(play1, () => act(tlNow().playing ? "timeline_pause" : "timeline_play").catch(() => {}));
  pressNow(stop, () => act("timeline_stop").catch(() => {}));
  play.replaceChildren(h("section.rm-tl",
    h("div.rm-tl-time", h("small.rm-tl-in", ""), h("b.rm-tl-now", "0:00"), h("span", `of ${clock(doc.length)}`)),
    bar,
    h("p.rm-tl-note", `${tracks.length} track${tracks.length === 1 ? "" : "s"} · ${doc.bpm ? Math.round(doc.bpm) + " BPM · " : ""}${doc.loop ? "loops" : "plays once"}`),
    h("div.rm-tl-btns", stop, play1)));
}
const tlNow = () => lite.timeline || ((snap && snap.timeline) || {}).transport || {};
const put = (node, t) => { if (node.textContent !== t) node.textContent = t; };
function liveTimeline() {
  const el = document.querySelector(".rm-tl");
  if (!el) return;
  const t = tlNow(), bar = el.querySelector(".rm-tl-bar"), pos = bar.dataset.to !== undefined ? +bar.dataset.to : t.pos || 0, k = Math.min(1, pos / (t.length || 1));
  put(el.querySelector(".rm-tl-now"), clock(pos));
  const part = (((snap && snap.timeline) || {}).markers || []).filter((m) => (m.t ?? m.at ?? 0) <= pos + 0.05).pop();
  put(el.querySelector(".rm-tl-in"), (part && part.name) || (t.playing ? "Playing" : "Stopped"));
  el.querySelector(".rm-tl-pos").style.transform = `scaleX(${k.toFixed(4)})`;
  el.querySelector(".rm-tl-now-line").style.left = `${(k * 100).toFixed(2)}%`;
  const play = el.querySelector(".rm-tl-play");
  if (play.classList.contains("on") !== !!t.playing) { play.classList.toggle("on", !!t.playing); play.replaceChildren(icon(t.playing ? "pause" : "play"), h("b", t.playing ? "Pause" : "Play")); }
}

function renderTabs() {
  const nav = $("#rm-pages");
  const there = pagesThere();
  if (there.length && !there.includes(page)) page = there[0];
  const key = JSON.stringify([there, there.map(pageName), page]);
  nav.classList.toggle("one", there.length < 2);
  if (nav.dataset.key === key) return;
  nav.dataset.key = key;
  nav.replaceChildren(...there.map((p) => h("button.rm-tab" + (p === page ? ".on" : ""), { type: "button", "aria-current": p === page ? "page" : null, dataset: { p }, onclick: () => setPage(p) }, pageName(p))), h("i.rm-tab-line"));
  tabLine();
}
/** The line under the page's name; `k` of the way to page `to` while a swipe brings it. */
function tabLine(to = null, k = 0) {
  const nav = $("#rm-pages"), line = nav.querySelector(".rm-tab-line"), a = nav.querySelector(".rm-tab.on"), b = to === null ? null : nav.querySelector(`[data-p="${to}"]`);
  if (!line || !a) return;
  const x = a.offsetLeft + (b ? (b.offsetLeft - a.offsetLeft) * k : 0), w = a.offsetWidth + (b ? (b.offsetWidth - a.offsetWidth) * k : 0);
  line.style.transform = `translateX(${x + 12}px) scaleX(${Math.max(1, w - 24) / 100})`;
}
if (document.fonts && document.fonts.ready) document.fonts.ready.then(() => tabLine());

// what's on, what's held, the masters - many times a second, no redraw
let liveKey = "";
function live() {
  if (!snap) return;
  if (!!lite.matching !== matching) followMatch();
  if (view === "match" && matchPage) matchPage.draw();
  if (view === "faders") liveFaders();
  if (view === "cues" || beside()) cues.draw();
  if (view === "timeline") liveTimeline();
  if (view === "buttons") {
    const on = activeIds(), pend = new Set(lite.quick_pending || []);
    for (const el of document.querySelectorAll("#rm-play .rm-btn[data-id]")) {
      el.classList.toggle("on", on.has(el.dataset.id));
      el.classList.toggle("pending", pend.has(el.dataset.id));
    }
    for (const el of document.querySelectorAll("#rm-play .rm-ctl.fader[data-id]")) {
      const b = quick().buttons.find((x) => x.id === el.dataset.id);
      if (b) el.live(Math.round(faderValue(b)));
    }
  }
  if (!rig.hidden && view !== "cues" && !beside()) {
    const [a, b] = rigSays();
    put($("#rm-rig-says small"), a); put($("#rm-rig-says b"), b);
  }
  master.live(Math.round(snapOr("master", 100)));
  // the frame: what it says changes now and then, not with every report
  const bo = !!snapOr("blackout", false), t = snapOr("tempo", null) || {}, out = snapOr("dry_run", false) ? "blind" : snapOr("live", false) ? "live" : "armed";
  const bpm = t.bpm && (t.live || t.source !== "manual" || Math.round(t.bpm) !== 120) ? Math.round(t.bpm) : 0;
  const armed = !!(snapOr("sfx", null) || {}).armed, name = snapOr("show_file", "") || "Untitled show";
  const key = JSON.stringify([bo, out, bpm, armed, name]);
  if (key === liveKey) return;
  liveKey = key;
  const b = $("#rm-bo");
  b.classList.toggle("on", bo);
  b.setAttribute("aria-pressed", String(bo));
  put(b, bo ? "Blackout on" : "Blackout");
  document.body.classList.toggle("dark", bo);
  $("#rm-state").dataset.out = out;
  put($("#rm-state b"), { live: "Live", blind: "Blind", armed: "Ready" }[out]);
  $("#rm-state").title = { live: "The lights follow the desk", blind: "Blind: nothing leaves the desk", armed: "The desk isn't sending" }[out];
  put($("#rm-name"), name.replace(/^.*[\\/]/, "").replace(/\.(json|haze)$/, ""));
  put($("#rm-bpm"), bpm ? `${bpm} BPM` : "");
  $("#rm-more").classList.toggle("armed", armed);
}

// ------------------------------------------------------- swipe between pages
// The page follows the finger and the next one comes in beside it.  A swipe
// starts anywhere on the page but on a fader or a pad; a finger that already
// plays a button never turns the page, and none turns while one is held.
const swipe = { id: null, on: false, x: 0, y: 0, dx: 0, t: 0, v: 0, w: 1, to: null, el: null, done: null };
const swiping = () => swipe.on || !!swipe.done;
(() => {
  const grid = $("#rm-grid"), EASE = "cubic-bezier(.2, .8, .2, 1)";
  const near = (dx) => { const there = pagesThere(); return there[there.indexOf(page) + (dx < 0 ? 1 : -1)] || null; };
  const putAt = (dx) => {
    const s = swipe;
    if (!shown) return;
    shown.el.style.transform = dx ? `translate3d(${dx}px,0,0)` : "";
    if (s.el) s.el.style.transform = `translate3d(${dx + (s.dir < 0 ? s.w : -s.w)}px,0,0)`;
    tabLine(s.to, s.el ? Math.min(1, Math.abs(dx) / s.w) : 0);
  };
  const bring = (dx) => {                         // the page on that side, drawn beside this one
    const s = swipe, dir = dx < 0 ? -1 : 1;
    if (s.dir === dir) return;
    s.dir = dir;
    if (s.el) { s.el.remove(); s.el = null; }
    s.to = near(dx);
    if (!s.to) return;
    s.key = pageKey(s.to);
    s.el = drawPage(s.to);
    s.el.classList.add("beside");
    s.el.style.top = `${Math.max(0, grid.scrollTop - pageTop())}px`;
    $("#rm-play").append(s.el);
    showThumbs(s.el);
    live();
  };
  const start = () => {
    const s = swipe;
    s.on = true; s.dir = 0; s.w = room() + 12;
    drop(s.id);
    capture(grid, s.id);
    grid.classList.add("swiping");
  };
  const land = (turn) => {
    const s = swipe, el = s.el, old = shown && shown.el;
    const finish = () => {
      if (s.done !== finish) return;
      s.done = null;
      clearTimeout(s.timer);
      grid.classList.remove("swiping");
      for (const x of [old, el]) if (x) { x.style.transition = ""; x.style.transform = ""; }
      if (turn && el) {
        const top = pageTop();
        old.remove();
        el.classList.remove("beside");
        el.style.top = "";
        shown = { p: s.to, key: s.key, el };
        if (grid.scrollTop > top) grid.scrollTop = top;
      } else if (el) el.remove();
      s.el = null; s.to = null;
      render();
      tabLine(); tabInView();
    };
    s.done = finish; s.on = false; s.id = null;
    if (turn) { page = s.to; try { sessionStorage.setItem("haze.remote.page", String(page)); } catch (e) { /* ignore */ } }
    if (CALM || !old) { finish(); return; }
    for (const x of [old, el]) if (x) x.style.transition = `transform 220ms ${EASE}`;
    const dx = turn ? (s.dir < 0 ? -s.w : s.w) : 0;
    old.style.transform = `translate3d(${dx}px,0,0)`;
    if (el) el.style.transform = `translate3d(${dx + (s.dir < 0 ? s.w : -s.w)}px,0,0)`;
    if (turn) { renderTabs(); tabInView(); } else tabLine();
    s.timer = setTimeout(finish, 230);
  };
  swipe.stop = () => { if (swipe.on) land(false); if (swipe.done) swipe.done(); swipe.id = null; };
  grid.addEventListener("pointerdown", (e) => {
    if (swipe.done) swipe.done();                  // (a finger lands while the page still glides: it is there at once)
    if (swipe.id !== null || view !== "buttons" || arranging || locked || e.target.closest(".rm-fd, .rm-xy, .rm-pages, .rm-rig")) return;
    Object.assign(swipe, { id: e.pointerId, on: false, x: e.clientX, y: e.clientY, dx: 0, t: performance.now(), at: performance.now(), v: 0, to: null, el: null, dir: 0 });
  }, true);
  window.addEventListener("pointermove", (e) => {
    const s = swipe;
    if (e.pointerId !== s.id) return;
    const dx = e.clientX - s.x, dy = e.clientY - s.y, t = performance.now();
    if (!s.on) {
      if ((held.size && !waiting.has(s.id)) || (Math.abs(dy) > 10 && Math.abs(dy) > Math.abs(dx))) { s.id = null; return; }
      if (Math.abs(dx) < 9 || Math.abs(dx) < Math.abs(dy) * 1.3 || pagesThere().length < 2) return;
      start();
      s.x += Math.sign(dx) * 9;
    }
    const d = e.clientX - s.x;
    if (t > s.at) s.v = s.v * 0.5 + (d - s.dx) / (t - s.at) * 0.5;
    s.at = t; s.dx = d;
    if (d) bring(d);
    putAt(s.el ? d : d * 0.22);                    // (no page there: it only gives a little)
  }, true);
  const end = (e) => {
    const s = swipe;
    if (e.pointerId !== s.id) return;
    if (!s.on) {
      // (a flick too quick for the screen to report its way)
      const dx = e.clientX - s.x, dy = e.clientY - s.y, quick1 = e.type === "pointerup" && performance.now() - s.t < 600 && Math.abs(dx) >= 70 && Math.abs(dx) > Math.abs(dy) * 1.8;
      if (!quick1 || held.size || !near(dx)) { s.id = null; return; }
      start(); s.dx = dx; bring(dx); putAt(dx);
      land(true);
      return;
    }
    const go = e.type === "pointerup" && !!s.el && (Math.abs(s.dx) > s.w * 0.3 || (Math.abs(s.v) > 0.35 && Math.sign(s.v) === Math.sign(s.dx) && Math.abs(s.dx) > 24));
    land(go);
  };
  window.addEventListener("pointerup", end, true);
  window.addEventListener("pointercancel", end, true);
  // (sideways is the page's own; up and down stays the browser's scroll)
  grid.addEventListener("touchmove", (e) => { if (swipe.on && e.cancelable) e.preventDefault(); }, { passive: false });
})();

// --------------------------------------------------------- the dock
{
  let last = 0;
  pressNow($("#rm-bo"), () => {
    const t = performance.now();
    if (t - last < 200) return;                     // (a worn screen's second touch would undo it)
    last = t;
    act("blackout", { state: snapOr("blackout", false) ? 0 : 1 }).catch(() => {});
  });
}
// (sideways it stands up, like the strips on Faders)
const standMaster = () => $(".rm-master").classList.toggle("up", SIDEWAYS.matches);
standMaster();
if (SIDEWAYS.addEventListener) SIDEWAYS.addEventListener("change", standMaster); else SIDEWAYS.addListener(standMaster);
const master = fader({ box: $(".rm-master"), input: $("#rm-master"), stands: () => SIDEWAYS.matches,
  show: (v) => { $("#rm-master-val").textContent = `${v}%`; }, send: (x) => act("master", { level: x }).catch(() => {}) });
// Release all: a hold, so a stray tap doesn't drop the whole look
{
  const rel = $("#rm-rel");
  let t = 0;
  rel.addEventListener("pointerdown", (e) => {
    if (!connected || t) return;
    e.preventDefault();
    rel.classList.add("arming");
    t = setTimeout(async () => {
      t = 0;
      rel.classList.remove("arming");
      if (navigator.vibrate) navigator.vibrate(20);
      await act("quick_release_all").catch(() => {});
      await act("playback_release_all").catch(() => {});
      note("Released every button and playback");
    }, 600);
  });
  const stop = () => { if (t) { clearTimeout(t); t = 0; rel.classList.remove("arming"); note("Hold Release all to let go of everything"); } };
  rel.addEventListener("pointerup", stop);
  rel.addEventListener("pointercancel", stop);
  rel.addEventListener("pointerleave", stop);
  rel.addEventListener("contextmenu", (e) => e.preventDefault());
}

// ----------------------------------------------------- awake and full screen
// The screen stays on while the remote is open.  The browser's wake lock
// only works on a secure (https) address; on the desk's Wi-Fi address a
// silent, invisible video loop does the same job (started by a first tap:
// phones only play media after one).
let lock = null;
async function keepAwake() {
  if (document.visibilityState !== "visible") return;
  try {
    if ("wakeLock" in navigator && window.isSecureContext) {
      if (!lock) { lock = await navigator.wakeLock.request("screen"); lock.addEventListener("release", () => { lock = null; }); }
      return;
    }
  } catch (e) { /* fall through to the video */ }
  const v = $("#rm-awake");
  if (v.paused) v.play().catch(() => {});
}
window.addEventListener("pointerdown", keepAwake, { capture: true, passive: true });

const standalone = () => matchMedia("(display-mode: standalone), (display-mode: fullscreen)").matches || navigator.standalone === true;
const canFull = () => !!(document.fullscreenEnabled || document.webkitFullscreenEnabled);
function toggleFull() {
  const d = document;
  if (d.fullscreenElement || d.webkitFullscreenElement) (d.exitFullscreen || d.webkitExitFullscreen).call(d);
  else {
    const el = d.documentElement;
    const p = (el.requestFullscreen || el.webkitRequestFullscreen).call(el, { navigationUI: "hide" });
    if (p && p.catch) p.catch(() => note("No full screen here: put it on the home screen instead"));
  }
}
// Full screen by itself: a browser only allows it after a touch, so the
// first touch on the remote (and the next one after leaving full screen)
// takes it - the touch still does what it touched.  From the iPhone home
// screen it's full screen already; an Android home-screen icon opens a
// browser tab (Chrome makes an app only for an https site), so this is what
// takes the bars away there.  Off in ⋯ for this phone.
const AUTOFULL = "haze.remote.autofull";
const autoFull = () => { try { return localStorage.getItem(AUTOFULL) !== "0"; } catch (e) { return true; } };
const isFull = () => !!(document.fullscreenElement || document.webkitFullscreenElement);
window.addEventListener("pointerup", () => {
  if (!autoFull() || !canFull() || isFull() || standalone() && matchMedia("(display-mode: fullscreen)").matches) return;
  if (!matchMedia("(pointer: coarse)").matches) return;   // (a phone or tablet - not a computer with a mouse)
  if (!$("#rm-connect").hidden) return;                // (typing the code: the keyboard first)
  const el = document.documentElement;
  try {
    const p = (el.requestFullscreen || el.webkitRequestFullscreen).call(el, { navigationUI: "hide" });
    if (p && p.catch) p.catch(() => {});
  } catch (e) { /* not here */ }
}, { capture: true, passive: true });
// (an iPad says it is a Mac, one you can touch)
const apple = /iPhone|iPod|iPad/.test(navigator.userAgent) || (/Macintosh/.test(navigator.userAgent) && navigator.maxTouchPoints > 1);
// ------------------------------------------------------- what opens over it
// The ⋯ menu, the question before it arms and the way to the home screen:
// each a sheet that comes up from the bottom, where the thumb is.  A touch
// outside closes it, and only closes it - it doesn't also press what is under
// the finger.
function sheet(cls, attrs, ...kids) {
  const m = h("div" + cls, attrs, ...kids), scrim = h("div.rm-scrim", m);
  const outside = (e) => {
    if (m.contains(e.target)) return;
    e.preventDefault(); e.stopPropagation();
    m.close();
  };
  m.close = () => { scrim.remove(); document.removeEventListener("pointerdown", outside, true); };
  document.body.append(scrim);
  setTimeout(() => { if (scrim.isConnected) document.addEventListener("pointerdown", outside, true); }, 0);
  return m;
}
const plusBox = () => draw('<rect x="2.500" y="2.500" width="11" height="11" rx="2.500"/><path d="M8 5.500v5M5.500 8h5"/>');
const threeDots = () => draw('<path class="fill" d="M8 2a1.300 1.300 0 1 0 0 2.600A1.300 1.300 0 0 0 8 2zM8 6.700a1.300 1.300 0 1 0 0 2.600 1.300 1.300 0 0 0 0-2.600zM8 11.400a1.300 1.300 0 1 0 0 2.600 1.300 1.300 0 0 0 0-2.600z"/>');
function showTip() {
  tipSeen();
  const step = (n, ic, ...says) => h("li", h("i", n), h("span", ...says), ic);
  const m = sheet(".rm-sheet.rm-tip", { id: "rm-tip", role: "dialog", "aria-label": "Put Haze on this phone" },
    h("img", { src: "remote/icon-180.png", alt: "", width: 56, height: 56 }),
    h("h2", "Put Haze on this phone"),
    h("p", "It opens from its own icon, with the whole screen to play on."),
    h("ol", step("1", apple ? icon("upload") : threeDots(), "Tap ", h("b", apple ? "Share" : "the three dots"), apple ? "" : " at the top"),
      step("2", plusBox(), "Tap ", h("b", apple ? "Add to Home Screen" : "Add to Home screen"))),
    h("div.rm-sheet-btns.one", h("button", { type: "button", onclick: () => m.close() }, "Got it")));
}
// a first visit in a browser: a dot on ⋯ says there is something in it, and
// nothing lies over the page
const TIP = "haze.remote.tip";
const tipNew = () => { try { return !standalone() && localStorage.getItem(TIP) !== "1"; } catch (e) { return false; } };
function tipSeen() { try { localStorage.setItem(TIP, "1"); } catch (e) { /* this visit only */ } $("#rm-more").classList.remove("new"); }

$("#rm-more").addEventListener("click", () => {
  const old = $(".rm-menu");
  if (old) { old.close(); return; }
  const close = () => m.close();
  // a switch says for itself whether it is on
  const toggle = (label, ic, isOn, set) => h("button.rm-tabtoggle" + (isOn() ? ".on" : ""), { type: "button", role: "switch", "aria-checked": String(isOn()),
    onclick: (e) => { const b = e.currentTarget; set(!isOn()); b.classList.toggle("on", isOn()); b.setAttribute("aria-checked", String(isOn())); } }, icon(ic), h("b", label), h("i.rm-switch"));
  const item = (label, ic, run, cls = "") => h("button" + cls, { type: "button", onclick: () => { close(); run(); } }, icon(ic), h("b", label));
  const m = sheet(".rm-menu", { role: "dialog", "aria-label": "More" }, h("i.rm-grab"),
    ...fxMenuItems(close),
    view === "buttons" ? item("Arrange the buttons", "all", () => setArranging(true)) : null,
    canFull() ? item(isFull() ? "Leave full screen" : "Full screen", "full", toggleFull) : null,
    standalone() ? null : item("Put it on the home screen", "phone", showTip, tipNew() ? ".new" : ""),
    // a big tablet can run the whole desk (patch, programmer, the 3D)
    Math.min(screen.width, screen.height) >= 600 ? item("Full desk", "computer", () => { location.href = "/?desk=1" + (code ? "&code=" + encodeURIComponent(code) : ""); }) : null,
    h("div.rm-menu-head", "On this phone"),
    // the show's other tabs, each shown or hidden on this phone
    ...viewsInShow().filter(([k]) => k !== "buttons").map(([k, label]) => toggle(`${label} tab`, VIEW_ICON[k] || "pages", () => !hidden.includes(k), (on) => setHidden(k, !on))),
    canFull() ? toggle("Full screen at the first touch", "full", autoFull, (on) => { try { localStorage.setItem(AUTOFULL, on ? "1" : "0"); } catch (err) { /* this visit only */ } }) : null,
    item("Load again", "update", () => render(true)),
    item("Sign out of this desk", "back", forget, ".rm-out"));
});

// Arm FX and Kill FX, kept in the ⋯ menu (not on the page, where a stray
// touch could stop the show).  ARM works as the desk's does (its box, then
// armed until you disarm); KILL FX stops every effect and laser at once and
// disarms - a second tap within 3 s.  Only when the show has them.
function fxMenuItems(close) {
  const sfx = snapOr("sfx", {}) || {};
  if (!Object.keys(sfx.heads || {}).length) return [];
  const confirmBtn = (cls, label, again, run) => {
    let armedAt = -Infinity;                     // (not 0: the page's clock starts at 0 - a first tap is never the second)
    const el = h("button.rm-fxbtn" + cls, { type: "button" }, icon("stop"), h("b", label));
    const say = el.lastChild;
    el.addEventListener("click", () => {
      if (performance.now() - armedAt < 3000) { close(); run(); return; }
      armedAt = performance.now();
      say.textContent = again;
      el.classList.add("confirm");
      setTimeout(() => { if (el.isConnected && performance.now() - armedAt >= 2900) { say.textContent = label; el.classList.remove("confirm"); } }, 3000);
    });
    return el;
  };
  const armed = !!sfx.armed;
  return [h("div.rm-fxbox",
    // armed until you disarm, as on the desk; disarming is one tap
    armed
      ? h("button.rm-fxbtn.arm.on", { type: "button", onclick: () => { close(); act("fx_arm", { state: false }).then(() => note("Effects disarmed")); } }, icon("bolt"), "Armed: tap to disarm")
      : h("button.rm-fxbtn.arm", { type: "button", onclick: () => { close(); armBox(); } }, icon("bolt"), "Arm FX…"),
    confirmBtn(".kill", "Kill FX: stop every effect", "Tap again to stop them all", () => act("fx_kill", {}).then(() => note("Every effect stopped, disarmed"))))];
}

// the desk's question before it arms (web/app/program/fxpanel.js toggleArm), as short
// as a phone needs it
function armBox() {
  const box = sheet(".rm-sheet", { role: "dialog", "aria-label": "Arm fire, CO2, confetti and lasers" },
    h("h2", "Arm fire, CO2, confetti and lasers?"),
    h("p", "Look first: nobody in front of them, no laser into the crowd."),
    h("div.rm-sheet-btns",
      h("button", { type: "button", onclick: () => box.close() }, "Cancel"),
      h("button.rm-sheet-arm", { type: "button", onclick: () => { box.close(); act("fx_arm", { state: true, minutes: "until" }).then((r) => note(r.summary || "Effects armed")); } }, "Arm")),
    h("p.rm-sheet-small", "Armed until you disarm."));
}

// ----------------------------------------------- one icon for every venue
// The desk answers to a name as well as its address (haze.local, app/connect/mdns.py).
// The address changes from venue to venue; the name doesn't.  Opened at the
// address (the QR code), the remote checks this phone can reach the same desk
// by its name, and moves there - so the home-screen icon, made after that,
// opens the desk at any venue.  A phone that can't (some Android browsers
// don't look names up this way) stays on the address and says so once.
let moveTried = false;
async function moveToName() {
  if (moveTried) return;
  moveTried = true;
  let info;
  try { info = await (await fetch("/api/remote", { headers: headers(false) })).json(); } catch (e) { return; }
  const name = info && info.name;
  if (!name || location.hostname.toLowerCase() === name.toLowerCase()) return;
  const base = `http://${name}:${location.port || info.port}`;
  let hello = null;
  try {
    const ctl = new AbortController();
    const t = setTimeout(() => ctl.abort(), 3000);
    hello = await (await fetch(base + "/hello.json", { signal: ctl.signal, cache: "no-store" })).json();
    clearTimeout(t);
  } catch (e) { hello = null; }
  if (!hello || hello.id !== info.id) {
    let told = false;
    try { told = localStorage.getItem("haze.remote.noname") === "1"; localStorage.setItem("haze.remote.noname", "1"); } catch (e) { /* ignore */ }
    if (!told) note("At another venue, scan the desk's QR code again.", 8000);
    return;
  }
  // this phone's own settings come along (they're kept per address)
  const carry = {};
  try {
    for (let i = 0; i < localStorage.length; i++) {
      const k = localStorage.key(i);
      if (k && k.startsWith("haze.remote.") && k !== KEY) carry[k] = localStorage.getItem(k);
    }
  } catch (e) { /* nothing to carry */ }
  let hash = "";
  try {
    const packed = btoa(unescape(encodeURIComponent(JSON.stringify(carry)))).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
    if (packed.length < 12000) hash = "#carry=" + packed;
  } catch (e) { hash = ""; }
  const url = `${base}/remote.html?code=${encodeURIComponent(code)}${hash}`;
  if (standalone()) {
    // (an icon made at the address: it can't change where it points - make it once more from the name)
    banner("This icon works on this Wi-Fi only. Tap here for one that works at any venue.");
    $("#rm-banner").classList.add("link");
    $("#rm-banner").onclick = () => { location.href = url; };
    return;
  }
  location.replace(url);
}

// ------------------------------------------------------------ screen lock
// Against a screen that touches by itself (cracked, wet, sweaty) and a phone
// in a pocket - software can't tell a ghost touch from a real one, so the
// cure is to lock.  One tap on the padlock locks: the buttons, tabs, pages,
// swipes, the ⋯ menu and Release all stop answering, and what this phone
// holds is let go.  Blackout and the master stay live (the safety).  Hold the
// padlock for a second to unlock (a tap only says so - a ghost touch can't
// unlock).  It stays locked through a reload or reopening the app.
const LOCK_KEY = "haze.remote.locked";
const UNLOCK_MS = 1000;
let locked = false;
try { locked = localStorage.getItem(LOCK_KEY) === "1"; } catch (e) { locked = false; }
// the desk's padlock, shut and open
const LOCK_SHUT = "<svg viewBox=\"0 0 16 16\" width=\"22\" height=\"22\" fill=\"none\" stroke=\"currentColor\" stroke-width=\"1.5\" stroke-linecap=\"round\" stroke-linejoin=\"round\" aria-hidden=\"true\"><rect x=\"3\" y=\"7\" width=\"10\" height=\"7.5\" rx=\"1.5\"/><path d=\"M5.2 7V5a2.8 2.8 0 0 1 5.6 0v2\"/></svg>";
const LOCK_OPEN = "<svg viewBox=\"0 0 16 16\" width=\"22\" height=\"22\" fill=\"none\" stroke=\"currentColor\" stroke-width=\"1.5\" stroke-linecap=\"round\" stroke-linejoin=\"round\" aria-hidden=\"true\"><rect x=\"3\" y=\"7\" width=\"10\" height=\"7.5\" rx=\"1.5\"/><path d=\"M5.2 7V5a2.8 2.8 0 0 1 5.5-.8\"/></svg>";
function setLocked(on) {
  locked = on;
  try { localStorage.setItem(LOCK_KEY, on ? "1" : "0"); } catch (e) { /* this visit only */ }
  if (on) {
    letGoOfAll();
    dropFaders();
    swipe.stop();
    if (arranging) setArranging(false);
    for (const m of document.querySelectorAll(".rm-scrim > *")) m.close();
    if (navigator.vibrate) navigator.vibrate([10, 40, 10]);
  }
  document.body.classList.toggle("rm-locked", on);
  $("#rm-veil").hidden = !on;
  const b = $("#rm-lock");
  b.classList.toggle("on", on);
  // (the desk's padlock, shut or open - not an emoji)
  b.querySelector("span").innerHTML = on ? LOCK_SHUT : LOCK_OPEN;
  b.setAttribute("aria-label", on ? "Locked - hold to unlock" : "Lock the screen");
  b.title = b.getAttribute("aria-label");
}
// while locked, a touch anywhere but the padlock, Blackout and the master
// does nothing - stopped before any button, tab or swipe hears it
const LIVE_WHEN_LOCKED = "#rm-lock, #rm-bo, .rm-master, .rm-connect";
for (const type of ["pointerdown", "pointerup", "click", "touchstart"]) {
  document.addEventListener(type, (e) => {
    if (!locked || (e.target.closest && e.target.closest(LIVE_WHEN_LOCKED))) return;
    e.preventDefault();
    e.stopImmediatePropagation();
    if (type === "pointerdown") note("Locked. Hold the padlock to unlock");
  }, { capture: true, passive: false });
}
(() => {
  const b = $("#rm-lock");
  let t = 0, id = null;
  const stop = () => { if (t) { clearTimeout(t); t = 0; } b.classList.remove("arming"); id = null; };
  b.addEventListener("pointerdown", (e) => {
    e.preventDefault();
    if (!locked) { setLocked(true); return; }          // one tap locks
    id = e.pointerId;
    capture(b, e.pointerId);
    b.classList.add("arming");
    t = setTimeout(() => { t = 0; b.classList.remove("arming"); setLocked(false); note("Unlocked"); }, UNLOCK_MS);
  });
  b.addEventListener("pointerup", (e) => { if (e.pointerId === id) stop(); });
  b.addEventListener("pointercancel", stop);
  b.addEventListener("lostpointercapture", stop);
  b.addEventListener("contextmenu", (e) => e.preventDefault());
  setLocked(locked);
})();

// --------------------------------------------------------------- connecting
function askCode(why = "") {
  $("#rm-connect").hidden = false;
  $("#rm").hidden = true;
  $("#rm-err").textContent = why;
  $("#rm-code").value = "";
  setTimeout(() => $("#rm-code").focus(), 50);
}
function forget() {
  try { localStorage.removeItem(KEY); sessionStorage.removeItem(KEY); } catch (e) { /* ignore */ }
  code = "";
  location.reload();
}
async function join() {
  const c = clean($("#rm-code").value);
  if (!c) return;
  const r = await fetch("/api/console", { method: "POST", headers: { ...headers(true), "X-Haze-Token": c }, body: JSON.stringify({ action: "status", params: {} }) }).catch(() => null);
  if (!r) { $("#rm-err").textContent = "The desk isn't answering. Is this phone on the same Wi-Fi?"; return; }
  if (r.status === 401) { $("#rm-err").textContent = "That code isn't right - type the one the desk shows."; return; }
  code = c;
  try { ($("#rm-keep").checked ? localStorage : sessionStorage).setItem(KEY, c); } catch (e) { /* ignore */ }
  location.reload();
}
$("#rm-join").addEventListener("click", join);
$("#rm-code").addEventListener("keydown", (e) => { if (e.key === "Enter") join(); });

let resizeT = 0;
window.addEventListener("resize", () => { clearTimeout(resizeT); resizeT = setTimeout(() => { swipe.stop(); tabLine(); render(true); }, 120); });
setLink(false);
$("#rm-more").classList.toggle("new", tipNew());
stream();
