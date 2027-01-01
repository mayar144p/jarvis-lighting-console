// The phone and tablet remote (remote.html): the show in your hand, made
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

import { icon } from "../app/core/icons.js";
import { showThumbs } from "../app/rig/rigthumb.js";
import { $, clean, connected, h, headers, KEY, note, pressNow, setCode } from "./base.js";
import { cueDeck } from "./cuedeck.js";
import { fader } from "./fader.js";
import { liveFaders, liveTimeline, put } from "./faderview.js";
import { act, activeIds, lite, quick, setLink, snap, snapOr, stream } from "./link.js";
import { liveRig, wake as wakeRig } from "./livepic.js";
import { matchView } from "./match.js";
import { locked, startLock } from "./phonelock.js";
import { tipNew } from "./phonemenu.js";
import { arranging, drawPage, pageKey, stopArranging } from "./plan.js";
import { CALM, capture, drop, faderValue, held, render, room, setShown, shown, waiting } from "./tiles.js";


// ------------------------------------------------------------------- views
// Buttons always; Cues when a playback has cues, Faders when there are
// groups, Timeline when it has clips - a phone shows what plays the show,
// nothing that builds it
export let view = "buttons";
try { view = sessionStorage.getItem("haze.remote.view") || "buttons"; } catch (e) { /* ignore */ }
const playbacksWithCues = () => {
  const now = new Map((lite.playbacks || []).map((p) => [p.n, p]));
  return ((snap && snap.playbacks) || []).filter((p) => (p.stack || []).length).map((p) => ({ ...p, ...(now.get(p.n) || {}) }));
};
const cuesThere = () => ((snap && snap.playbacks) || []).some((p) => (p.stack || []).length);
const timelineHasClips = () => (((snap && snap.timeline) || {}).tracks || []).some((t) => (t.clips || []).length);
export const groupsThere = () => (snap && snap.groups) || [];
export const VIEW_ICON = { buttons: "all", cues: "cues", faders: "sliders", timeline: "wave", match: "aim" };
// the tabs the show has (Buttons always)
export function viewsInShow() {
  return [["buttons", "Buttons"], cuesThere() ? ["cues", "Cues"] : null,
    groupsThere().length ? ["faders", "Faders"] : null, timelineHasClips() ? ["timeline", "Timeline"] : null].filter(Boolean);
}
// ...less the ones hidden on this phone (⋯ → Tabs on this phone; kept on the device, so
// each phone or tablet can show its own)
const HIDE_KEY = "haze.remote.hide";
export let hidden = [];
try { hidden = JSON.parse(localStorage.getItem(HIDE_KEY) || "[]"); } catch (e) { hidden = []; }
export function setHidden(v, hide) {
  hidden = hide ? [...new Set([...hidden, v])] : hidden.filter((x) => x !== v);
  try { localStorage.setItem(HIDE_KEY, JSON.stringify(hidden)); } catch (e) { /* this visit only */ }
  render(true);
}
// a big tablet has room for the cues beside whatever else is played: they
// stay there, and need no tab
const ROOM = matchMedia("(min-width: 900px) and (min-height: 521px)");
export const SIDEWAYS = matchMedia("(orientation: landscape) and (max-height: 520px)");
export const beside = () => ROOM.matches && cuesThere() && !hidden.includes("cues") && view !== "match";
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
export function renderMatch(grid) {
  matchPage = matchPage || matchView(h, act, () => ({ m: lite.matching, snap, lite }));
  if (!grid.contains(matchPage.el)) grid.replaceChildren(matchPage.el);
}
function setView(v) {
  view = v;
  if (v !== "buttons" && arranging) { stopArranging(); }
  try { sessionStorage.setItem("haze.remote.view", v); } catch (e) { /* ignore */ }
  render(true);
}
export function renderViews() {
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
export function placeRig() {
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

export const cues = cueDeck({ h, act, press: pressNow, rig, tell: note, get: () => ({ lists: playbacksWithCues(), blackout: !!snapOr("blackout", false) }) });

// ------------------------------------------------------------------- pages
export let page = 1;
try { page = +sessionStorage.getItem("haze.remote.page") || 1; } catch (e) { /* ignore */ }
export const pageName = (p) => (quick().names || {})[p] || `Page ${p}`;
export function pagesThere() {
  const q = quick();
  return [...new Set([...q.buttons.map((b) => b.page), ...Object.keys(q.names || {}).filter((k) => q.names[k]).map(Number)])]
    .filter((p) => p >= 1 && q.buttons.some((b) => b.page === p)).sort((a, b) => a - b);
}
export function setPage(p) {
  if (!pagesThere().includes(p)) return;
  const grid = $("#rm-grid"), top = pageTop();
  page = p;
  try { sessionStorage.setItem("haze.remote.page", String(p)); } catch (e) { /* ignore */ }
  render(true);
  if (grid.scrollTop > top) grid.scrollTop = top;      // (a page begins at its beginning)
  tabInView();
}
/** How far the page has gone up when its tabs reach the top. */
export const pageTop = () => (rig.parentNode === $("#rm-grid") && !rig.hidden ? rig.offsetHeight : 0);
function tabInView() {
  const nav = $("#rm-pages"), tab = nav.querySelector(".rm-tab.on");
  if (!tab) return;
  if (SIDEWAYS.matches && nav.scrollHeight > nav.clientHeight + 4) nav.scrollTo({ top: tab.offsetTop - nav.clientHeight / 2 + tab.offsetHeight / 2, behavior: CALM ? "auto" : "smooth" });
  else nav.scrollTo({ left: tab.offsetLeft - nav.clientWidth / 2 + tab.offsetWidth / 2, behavior: CALM ? "auto" : "smooth" });
}

export function renderTabs() {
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
export function live() {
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
export const swipe = { id: null, on: false, x: 0, y: 0, dx: 0, t: 0, v: 0, w: 1, to: null, el: null, done: null };
export const swiping = () => swipe.on || !!swipe.done;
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
        setShown({ p: s.to, key: s.key, el });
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

// --------------------------------------------------------------- connecting
export function askCode(why = "") {
  $("#rm-connect").hidden = false;
  $("#rm").hidden = true;
  $("#rm-err").textContent = why;
  $("#rm-code").value = "";
  setTimeout(() => $("#rm-code").focus(), 50);
}
export function forget() {
  try { localStorage.removeItem(KEY); sessionStorage.removeItem(KEY); } catch (e) { /* ignore */ }
  setCode("");
  location.reload();
}
async function join() {
  const c = clean($("#rm-code").value);
  if (!c) return;
  const r = await fetch("/api/console", { method: "POST", headers: { ...headers(true), "X-Haze-Token": c }, body: JSON.stringify({ action: "status", params: {} }) }).catch(() => null);
  if (!r) { $("#rm-err").textContent = "The desk isn't answering. Is this phone on the same Wi-Fi?"; return; }
  if (r.status === 401) { $("#rm-err").textContent = "That code isn't right - type the one the desk shows."; return; }
  setCode(c);
  try { ($("#rm-keep").checked ? localStorage : sessionStorage).setItem(KEY, c); } catch (e) { /* ignore */ }
  location.reload();
}
$("#rm-join").addEventListener("click", join);
$("#rm-code").addEventListener("keydown", (e) => { if (e.key === "Enter") join(); });

let resizeT = 0;
window.addEventListener("resize", () => { clearTimeout(resizeT); resizeT = setTimeout(() => { swipe.stop(); tabLine(); render(true); }, 120); });
startLock();
setLink(false);
$("#rm-more").classList.toggle("new", tipNew());
stream();
