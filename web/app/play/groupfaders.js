// The group faders: a master for each group, like the grand master for one
// group's lights.  Where they stand is this screen's own (Group faders…): on
// Play alone - and its full screen - or on every page, along the bottom or in
// a column at the side, lying or upright; or not at all.  In Program they are
// a tab under the programmer too, when they aren't there already.  Which
// groups have one, their order and colours go with the show: the phone
// remote follows.
import { $, grab, h, menu, throttle } from "../core/ui.js";
import { run } from "../core/actions.js";
import { on, state } from "../core/store.js";
import { icon } from "../core/icons.js";
import { choice, line } from "../core/menuparts.js";
import { slide } from "../buttons/qbslide.js";
import { faderGroups, groupColour } from "./groupcolour.js";
import { groupColourMenu, groupSwatches } from "./groupcolourmenu.js";

const WIN = document.documentElement.dataset.window || "", KEY = "haze.groupFaders" + (WIN && "." + WIN);
const read = (k) => { try { return localStorage.getItem(k); } catch { return null; } };
const keep = (k, v) => { try { if (v) localStorage.setItem(k, v); else localStorage.removeItem(k); } catch { /* private window */ } };
// what can be chosen: [what is kept, its name, its picture, what it means]
const SAYS = {
  where: [["play", "On Play", "M8 5.5v13l10.500-6.500z", "On Play and its full screen"], ["all", "Every page", "M3.500 5.500h17v13h-17zM3.500 15h17M8 15v3.500M12 15v3.500M16 15v3.500", "On every page, always in the same place"],
    ["off", "Hidden", "M4 12c2.500-4 5-5.500 8-5.500s5.500 1.500 8 5.500c-2.500 4-5 5.500-8 5.500s-5.500-1.500-8-5.500M5 19.500L19 4.500", "Nowhere on this screen"]],
  side: [["bottom", "Bottom", "M3.500 5.500h17v13h-17zM3.500 14.500h17"], ["side", "Side", "M3.500 5.500h17v13h-17zM14.500 5.500v13"]],
  way: [["lying", "Horizontal", "M3.500 12h17M14 8v8"], ["upright", "Vertical", "M12 3.500v17M8 9.500h8"]],
};
const set = { where: "play", side: "bottom", way: "lying" };
try {
  // (only what is a choice: anything else would leave them nowhere)
  const kept = JSON.parse(read(KEY) || "{}") || {};
  for (const k in SAYS) if (SAYS[k].some(([v]) => v === kept[k])) set[k] = kept[k];
} catch { /* as they come */ }

const all = () => (state.snap && state.snap.groups) || [];
const shown = () => faderGroups(all());
const dock = () => $("#grp-dock");
const playing = () => document.body.classList.contains("surface");

// ------------------------------------------------------------ where they are
const UP_ROOM = 780;                          // (upright ones, the programmer and the buttons under it need this much height)
const SIDE_ROOM = 760;                         // (a column beside less than this leaves the page too little)
let put = "", instead = "", why = null;      // (why: the menu's line that says what this page has no room for)
/** Puts them where they belong on the page that is open. */
export function placeGroupFaders() {
  const el = dock(), work = $("#work"), b = document.body, d = b.dataset;
  if (!el || !work) return;
  const live = d.mode === "live", some = shown().length > 0;
  const strip = some && (set.where === "all" || (set.where === "play" && live));
  // (Program's tab: not while they stand there anyway)
  const tab = $('#pb-mode [data-mode="groups"]'), twice = set.where === "all" && some;
  if (tab) tab.hidden = twice;
  if (twice && d.bottom === "groups") { $('#pb-mode [data-mode="buttons"]').click(); return; }
  const inTab = !strip && !live && d.bottom === "groups";
  const side = strip && set.side === "side" && work.clientWidth >= SIDE_ROOM;
  // (Play's are under its buttons, above the full screen's keys; elsewhere they close the page)
  const home = strip && (side || !live) ? work : $("#playbacks"), foot = $("#sf");
  if (el.parentElement !== home || (home === work && home.lastElementChild !== el)) home.insertBefore(el, home === work ? null : foot && foot.parentElement === home ? foot : null);
  el.classList.toggle("strip", strip);
  el.classList.toggle("tab", inTab);
  el.classList.toggle("side", side);
  // (Program with the buttons or cues open under it, on a low or a touch screen: they lie down)
  const ctl = (parseFloat(getComputedStyle($("#grp-set")).width) || 30) / 30;
  const low = strip && !side && set.way === "upright" && d.page === "program" && !b.classList.contains("dock-fold") && work.clientHeight / ctl < UP_ROOM;
  el.classList.toggle("upright", set.way === "upright" && !low);
  b.classList.toggle("gf-side", side);
  instead = [strip && set.side === "side" && !side ? "Too narrow for a column here: on this page they stand along the bottom." : "",
    low ? "Too low for vertical ones here: on this page they lie down." : ""].join(" ").trim();
  if (why) { why.hidden = !instead; why.textContent = instead; }
  const now = [strip, inTab, side, set.way, low, home.id].join();
  if (now !== put) { put = now; requestAnimationFrame(() => window.dispatchEvent(new Event("resize"))); }
  overflow();
}
// (more than fit: a finger on a name moves the list, one on a fader its level)
function overflow() {
  const box = $("#grp-masters"), el = dock();
  if (!box || !el) return;
  // (how many rows they make: upright, the strip is as tall as they need)
  const rows = Math.max(1, Math.ceil(shown().length / getComputedStyle(box).gridTemplateColumns.split(" ").length));
  el.style.setProperty("--rows", rows);
  el.style.setProperty("--peek", rows > 1 ? "14px" : "0px");
  box.classList.toggle("scrolls", box.scrollHeight > box.clientHeight + 2);
}

// ------------------------------------------------------------ the faders
// The same fader as on a page of buttons (qbslide.js): the whole card takes
// hold of it, twice quickly is full again.  They share the width, in as many
// rows as it takes: none is out of sight at the side.
let drawn = "";
const faders = new Map();
function one([g, i]) {
  const count = (g.heads || []).length, level = g.master ?? 100, num = h("output.qval", `${level}%`);
  const el = h("div.master.grp.qfader", { title: `${g.name}: a master for this group, ${count} light${count === 1 ? "" : "s"} - twice quickly: full again` });
  const send = throttle((v) => run("group_master", { group: g.n, level: v }, { silentError: true }), 60);
  const it = { num, until: 0 };
  const go = (v) => {
    num.textContent = `${v}%`;
    it.until = performance.now() + 400;
    // kept here too: the fader stays where it was put until the next snapshot says otherwise
    const sg = all().find((x) => x.n === g.n);
    if (sg) { if (v >= 100) delete sg.master; else sg.master = v; }
    if (state.lite && state.lite.group_masters) state.lite.group_masters[g.n] = v;
    send(v);
  };
  it.f = slide(el, { label: `${g.name} master`, value: level, onInput: go, onHome: () => { it.f.set(100); go(100); } });
  faders.set(g.n, it);
  // (the square is its colour: click it, or right-click the name, to change
  // it - not on the full-screen buttons, where a finger only plays)
  const dot = h("button.m-colour", { type: "button", title: `${g.name}'s colour (on the desk and the phone remote) - click to change`,
    "aria-label": `${g.name} colour`, onclick: (e) => groupColourMenu(e.currentTarget, g, i) });
  const name = h("b.qfader-name", g.name);
  name.addEventListener("contextmenu", (e) => { e.preventDefault(); if (!playing()) groupColourMenu(dot, g, i); });
  el.append(h("span.qfader-top", dot, name, num), it.f.el);
  el.style.setProperty("--c", groupColour(g, i));
  return el;
}
export function renderGroupFaders() {
  const box = $("#grp-masters"), list = shown();
  if (!box) return;
  const key = JSON.stringify(list.map(([g, i]) => [g.n, g.name, groupColour(g, i), (g.heads || []).length]));
  if (key !== drawn) {
    drawn = key;
    faders.clear();
    box.dataset.many = list.length > 24 ? "2" : list.length > 12 ? "1" : "0";
    box.style.setProperty("--n", list.length);
    box.replaceChildren(...list.map(one));
    if (!list.length) box.replaceChildren(h("p.dock-empty.muted", all().length ? "Every group's fader is hidden: Group faders… shows them again." : "No groups yet. Select some lights and press Group: each group gets a fader here."));
    placeGroupFaders();
  }
  const live = (state.lite && state.lite.group_masters) || {};
  for (const [g] of list) {
    const it = faders.get(g.n), v = live[g.n] ?? g.master ?? 100;            // the live feed first: it is always current
    if (it && !it.f.busy() && performance.now() > it.until) { it.f.set(v); it.num.textContent = `${v}%`; }
  }
}

// ------------------------------------------------------------ Group faders…
const pick = (k, label) => choice(label, SAYS[k].map(([v, name, d, title]) => [v, name, line(d), title]), set[k], (v) => { set[k] = v; keep(KEY, JSON.stringify(set)); placeGroupFaders(); });

let list = null, carrying = false, open = 0;     // the menu's list; a row in the hand; the group whose colours are out
function drawList() {
  if (!list || !list.isConnected || carrying) return;
  // what has the keyboard keeps it: a row's key, or a colour under the row (back to the row's square when they close)
  const has = document.activeElement, sw = list.contains(has) && has.closest(".gc-sw");
  const at = !list.contains(has) ? null : sw ? { n: sw.previousElementSibling.dataset.n, key: "gf-dot", i: [...sw.querySelectorAll("button, input")].indexOf(has) }
    : { n: has.closest(".gf-row").dataset.n, key: has.classList[0], i: -1 };
  const live = (state.lite && state.lite.group_masters) || {};
  list.replaceChildren(...faderGroups(all(), true).flatMap(([g, i]) => {
    const level = live[g.n] ?? g.master ?? 100;
    const row = h("div.gf-row" + (g.off ? ".off" : ""), { role: "listitem", dataset: { n: g.n } },
      h("button.gf-grip", { type: "button", dataset: { arrows: "" }, "aria-label": `Move ${g.name}: drag it, or the up and down arrows`, title: "Drag: its place in the row", onkeydown: (e) => step(e, g.n) }, icon("rows")),
      h("button.gf-dot", { type: "button", "aria-expanded": String(open === g.n), "aria-label": `${g.name}: its colour`, title: "Its colour", style: { "--c": groupColour(g, i) }, onclick: () => { open = open === g.n ? 0 : g.n; drawList(); } }),
      h("span.gf-name", g.name),
      level < 100 ? h("span.gf-level", { title: "Turned down: its lights at this share" }, `${level}%`) : null,      // (a hidden one can still hold its lights down)
      h("button.gf-eye", { type: "button", role: "switch", "aria-checked": String(!g.off), "aria-label": `${g.name}: show its fader`, title: g.off ? "Hidden: show it" : "Shown: hide it", onclick: () => run("group_faders", g.off ? { show: g.n } : { hide: g.n }) }, icon("eye")));
    row.addEventListener("pointerdown", (e) => carry(e, row));
    return open === g.n ? [row, groupSwatches(g, i, () => { open = 0; })] : [row];
  }));
  if (at) {
    const row = list.querySelector(`[data-n="${at.n}"]`), out = list.querySelector(".gc-sw");
    const el = (at.i >= 0 && out && out.querySelectorAll("button, input")[at.i]) || (row && row.querySelector(`.${at.key}`));
    if (el) el.focus({ preventScroll: true });
  }
}
const order = () => [...list.querySelectorAll(".gf-row")].map((r) => +r.dataset.n);
function step(e, n) {
  const d = { ArrowUp: -1, ArrowDown: 1 }[e.key], now = order(), i = now.indexOf(n);
  if (!d) return;
  e.preventDefault(); e.stopPropagation();
  if (now[i + d] === undefined) return;
  [now[i], now[i + d]] = [now[i + d], now[i]];
  run("group_faders", { order: now });
}
// a row carried by its grip or its name: the others make room as it goes by
function carry(e, row) {
  if (e.button || carrying || e.target.closest(".gf-dot, .gf-eye")) return;
  e.preventDefault();
  const was = order().join(), box = list;
  grab(box, e.pointerId);                        // (not by the row: it changes place, and would be let go of)
  let y0 = e.clientY;
  carrying = true;
  if (open) { open = 0; list.querySelectorAll(".gc-sw").forEach((x) => x.remove()); y0 = row.getBoundingClientRect().top + row.offsetHeight / 2; }
  row.classList.add("held");
  const move = (ev) => {
    if (ev.pointerId !== e.pointerId) return;
    const past = (el, dir) => { const r = el.getBoundingClientRect(); return dir < 0 ? ev.clientY < r.top + r.height / 2 : ev.clientY > r.top + r.height / 2; };
    for (;;) {
      const p = row.previousElementSibling, n = row.nextElementSibling, t = row.offsetTop;
      if (p && past(p, -1)) p.before(row); else if (n && past(n, 1)) n.after(row); else break;
      y0 += row.offsetTop - t;
    }
    row.style.transform = `translateY(${ev.clientY - y0}px)`;
    // (held at the list's edge: it goes on)
    const b = list.getBoundingClientRect(), by = ev.clientY < b.top + 14 ? -8 : ev.clientY > b.bottom - 14 ? 8 : 0, top = list.scrollTop;
    if (by) { list.scrollTop += by; y0 -= list.scrollTop - top; }
  };
  const end = (ev) => {
    if (ev.pointerId !== e.pointerId) return;
    for (const [k, fn] of [["pointermove", move], ["pointerup", end], ["pointercancel", end]]) box.removeEventListener(k, fn);
    carrying = false;
    row.classList.remove("held");
    row.style.transform = "";
    if (order().join() !== was) run("group_faders", { order: order() }).then(drawList); else drawList();
  };
  for (const [k, fn] of [["pointermove", move], ["pointerup", end], ["pointercancel", end]]) box.addEventListener(k, fn);
}

/** The one place for them: where, which way, which groups, their order and colours. */
export function groupFadersMenu(anchor) {
  open = 0;
  list = h("div.gf-list", { role: "list", "aria-label": "The groups" });
  why = h("p.muted.small.gf-why", { hidden: !instead }, instead);
  menu(anchor, [pick("where", "Group faders"), { el: h("div.gf-two", pick("side", "Place").el(), pick("way", "Sliders").el(), why) }, "-",
    ...(all().length ? [{ head: "Drag for the order, the eye hides one" }, { el: list }] : [{ el: h("p.muted.small", "No groups yet. Select some lights and press Group: each group gets a fader.") }])]);
  drawList();
}

// Their strip along the bottom: its top edge makes it taller or shorter
// (nearly shut folds it away), a double click folds / shows it.
function wireGrip() {
  const el = dock(), fold = $("#grp-fold-btn");
  const setFold = (folded) => {
    el.classList.toggle("folded", folded);
    fold.setAttribute("aria-expanded", String(!folded));
    keep("haze.grpFold", folded ? "1" : "");
    window.dispatchEvent(new Event("resize"));
  };
  const setHeight = (px) => {
    if (px) el.style.setProperty("--strip-h", `${Math.round(px)}px`); else el.style.removeProperty("--strip-h");
    el.classList.toggle("sized", !!px);
    keep("haze.grpH", px ? String(Math.round(px)) : "");
  };
  setFold(read("haze.grpFold") === "1");
  if (+read("haze.grpH")) setHeight(+read("haze.grpH"));
  let drag = null;
  fold.addEventListener("pointerdown", (e) => {
    if (e.button !== 0) return;
    e.preventDefault();
    fold.setPointerCapture(e.pointerId);
    drag = { y: e.clientY, h: el.classList.contains("folded") ? 0 : el.getBoundingClientRect().height, moved: false };
    fold.classList.add("on");
  });
  fold.addEventListener("pointermove", (e) => {
    if (!drag) return;
    const dy = drag.y - e.clientY;
    if (Math.abs(dy) > 4) drag.moved = true;
    if (!drag.moved) return;
    const tall = Math.max(0, Math.min(window.innerHeight * 0.46, drag.h + dy));
    if (tall < 56) { if (!el.classList.contains("folded")) setFold(true); return; }
    if (el.classList.contains("folded")) setFold(false);
    setHeight(Math.max(94, tall));
  });
  const end = () => { if (!drag) return; drag = null; fold.classList.remove("on"); window.dispatchEvent(new Event("resize")); };
  fold.addEventListener("pointerup", end);
  fold.addEventListener("pointercancel", end);
  fold.addEventListener("dblclick", () => { if (el.classList.contains("folded")) setFold(false); else { setHeight(0); setFold(true); } });
  fold.addEventListener("keydown", (e) => { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); setFold(!el.classList.contains("folded")); } });
}
export function initGroupFaders() {
  if (!dock() || WIN === "stage") return;
  wireGrip();
  $("#grp-set").addEventListener("click", (e) => groupFadersMenu(e.currentTarget));
  on("snapshot", drawList);
  on("page", placeGroupFaders);
  window.addEventListener("resize", () => { placeGroupFaders(); overflow(); });
  placeGroupFaders();
}
