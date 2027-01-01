// Set up's other pages, drawn from the same steps (modehub.js):
//   Checklist  everything before the show, in order, the next thing to do,
//              and what the desk found wrong by itself (showcheck.js)
//   Room       the room from above with every light on it, and beside it the
//              room's own steps - its shape, lining up, the zones
//   Connect    what the desk talks to: how each stands, and beside the list
//              the settings of the one picked
import { paintFinishes } from "../room/finishes.js";
import { h, menu } from "../core/ui.js";
import { state } from "../core/store.js";
import { plotView } from "../room/plot.js";
import { HAS_3D, open3d } from "../view3d/view3d.js";
import { connectedControllers } from "../connect/controllers.js";
import { tempoLine } from "./modehub.js";
import { firstBad, foundBox, foundCount, lookAgain, onFound } from "./showcheck.js";
import { addExtra, hasExtra } from "./extras.js";
import { timecodeLine, timecodeOn } from "../music/timecode.js";

import { fixBox, paintFixes } from "../play/fixlater.js";

const snap = () => state.snap || {};
const lazy = (mod, fn, ...args) => () => import(mod).then((m) => m[fn](...args));
const toPage = (p) => () => import("./workspaces.js").then((m) => m.usePage(p));

export function paintSetupPage(box, page, groups) {
  if (page === "check") paintChecklist(box, groups);
  else if (page === "room") paintRoom(box, groups);
  else if (page === "connect") paintConnect(box, groups);
}

// ------------------------------------------------------------ a step's row
// (`wait`: to do once the lights are in; neither: nothing to tick off, a dot)
function mark(ok, wait = false) {
  return ok === true ? h("i.su-mark.ok", { "aria-label": "done" }, "✓") : ok === false ? h("i.su-mark.todo", { "aria-label": "to do" }, "!")
    : wait ? h("i.su-mark", { role: "img", "aria-label": "after the lights", title: "After the lights" }) : h("i.su-mark.any", { "aria-hidden": "true" });
}
/** One step: how it stands, its main key, the rest under ⋯.  `all`: every
 *  key in sight (a page with room for them). */
function stepRow(st, { next = false, all = false } = {}) {
  const [main, ...rest] = st.buttons.filter(Boolean);
  return h("div.su-step" + (next ? ".next" : "") + (st.optional ? ".opt" : "") + (all ? ".all" : ""),
    mark(st.ok, st.wait),
    h("div.su-step-text", h("b", st.title), h("span", st.status)),
    // (the next step's own key is the big one at the top: not twice)
    next ? h("span.su-tag", "Next") : main ? h("button.btn", { type: "button", onclick: main[1] }, main[0]) : null,
    all ? rest.map(([label, fn]) => h("button.btn.ghost", { type: "button", onclick: fn }, label))
      : rest.length ? h("button.btn.ghost.icon", { type: "button", "aria-label": `${st.title}: more`, title: rest.map(([l]) => l).join(" · "),
        onclick: (e) => menu(e.currentTarget, [{ head: st.title }, ...rest.map(([label, fn]) => ({ icon: "next", label, run: fn }))]) }, "⋯") : h("span"));
}
const sign = (groups) => JSON.stringify(groups.map((g) => [g.name, g.steps.map((st) => [st.title, st.status, st.ok, st.wait, st.optional, st.buttons.filter(Boolean).map(([l]) => l)])]));

// --------------------------------------------------------------- Checklist
function paintChecklist(box, groups) {
  // (drawn again only when a step changes: its keys stay under the pointer)
  const all = groups.flatMap((g) => g.steps), lights = !!all[0].ok;
  // what can't work comes first, before any step; and what the desk found
  // counts as to do like the steps: the number is the marks on the page
  const bad = lights ? firstBad() : null, left = lights ? foundCount() : 0;
  const key = sign(groups) + JSON.stringify([bad && [bad.title, bad.detail], left]);
  onFound(() => { if (box.isConnected && box.dataset.page === "check") paintChecklist(box, groups); });
  if (box.dataset.key === key && box.querySelector(".ck")) { paintFixes(box.querySelector("#ck-fix")); lookAgain(box.querySelector("#ck-found")); return; }
  box.dataset.key = key;
  const judged = all.filter((st) => (st.ok !== null || st.wait) && !st.optional);
  const done = judged.filter((st) => st.ok).length, total = judged.length + left;
  const next = bad ? null : all.find((st) => st.ok === false);
  const at = box.querySelector(".ck") ? box.scrollTop : 0;
  box.replaceChildren(h("div.ck",
    h("header.ck-head",
      h("div", h("h2.page-title", "Before the show"), h("p", "In the order it is easiest to do. Come back any time: it keeps itself up to date.")),
      h("div.ck-far", h("span", `${done} of ${total} done`),
        h("div.ck-bar", { role: "progressbar", "aria-valuemin": 0, "aria-valuemax": total, "aria-valuenow": done, "aria-label": "How much is done" },
          h("i", { style: { width: `${total ? (100 * done) / total : 0}%` } })))),
    bad ? nextFound(bad) : nextStep(next, done === total),
    fixBox(),
    lights ? foundBox() : null,
    h("div.ck-groups", ...groups.map((g) => h("section.ck-group", { "aria-label": g.name },
      h("div.ck-group-head", h("h3", g.name),
        g.page ? h("button.link", { type: "button", onclick: toPage(g.page) }, `Open ${{ lights: "Lights", room: "Room", connect: "Connect", cues: "Cues" }[g.page]}`) : null),
      ...g.steps.map((st) => stepRow(st, { next: st === next })))))));
  box.scrollTop = at;
  if (box.querySelector("#ck-found")) lookAgain(box.querySelector("#ck-found"), true);
}
// something that can't work: said at the top, with its keys, and not again below
function nextFound(i) {
  return h("div.ck-next.bad",
    h("i.su-mark.bad", { role: "img", "aria-label": "won't work" }, "✕"),
    h("div.ck-next-text", h("span", "Next step"), h("b", i.title), i.detail ? h("small", i.detail) : null),
    h("div.ck-next-keys", ...i.keys.slice(0, 2).map(([label, fn], k) => h("button.btn" + (k ? "" : ".primary"), { type: "button", onclick: () => fn(i) }, label))));
}
// the one thing to do now, and its key
function nextStep(next, allDone) {
  const main = next && next.buttons.filter(Boolean)[0];
  if (main) {
    return h("div.ck-next",
      h("div.ck-next-text", h("span", "Next step"), h("b", next.title), h("small", next.status)),
      h("button.btn.primary", { type: "button", onclick: main[1] }, main[0]));
  }
  return allDone ? h("div.ck-next.done",
    h("div.ck-next-text", h("b", "Ready: everything before the show is done"), h("small", "Go live, top right, when the rig is connected.")),
    h("button.btn.primary", { type: "button", onclick: toPage("play") }, "Open Play")) : null;
}

// -------------------------------------------------------------------- Room
let plot = null;
function paintRoom(box, groups) {
  const steps = groups.flatMap((g) => g.steps).filter((st) => st.at === "room");
  let page = box.querySelector(":scope > .rm");
  if (!page) {
    box.dataset.key = "";
    if (plot) { plot.stop(); plot = null; }
    if (!HAS_3D) plot = plotView({ whole: true });        // (the 3D in this window is the picture then)
    page = h("div.rm" + (plot ? "" : ".with3d"),
      plot ? h("section.rm-plan", { "aria-label": "The room from above" }, h("div.su-head", h("h2.page-title", "Room"),
        h("span.grow"),
        h("button.btn", { type: "button", title: "The 3D view, in a window of its own", onclick: () => open3d() }, "Open the 3D view")),
        plot.el,
        h("div.rm-none", h("div", h("b", "No lights in the room yet"), h("span.muted", "Add them and they show here. Then drag each one to where it really hangs.")),
          h("button.btn.primary", { type: "button", onclick: lazy("./dialogs.js", "openAddDialog") }, "Add lights…"))) : null,
      h("aside.rm-side", h("div", { id: "room-steps" }), h("div", { id: "room-look" }), h("div.rm-rules", { id: "room-rules" }), h("div", { id: "room-sky" })));
    box.replaceChildren(page);
    import("../program/movepanel.js").then((m) => m.showRules());
  }
  page.classList.toggle("is-empty", !(snap().patch || []).length);
  paintSky(page.querySelector("#room-sky"));
  paintFinishes(page.querySelector("#room-look"));
  const key = sign([{ name: "", steps }]);
  if (box.dataset.key === key) return;
  box.dataset.key = key;
  page.querySelector("#room-steps").replaceChildren(...steps.map((st) => h("section.rm-step",
    h("div.rm-step-head", mark(st.ok), h("div.su-step-text", h("b", st.title), h("span", st.status))),
    h("div.row-btns", ...st.buttons.filter(Boolean).map(([label, fn], i) => h("button.btn" + (i ? "" : ".rm-main"), { type: "button", onclick: fn }, label))))));
}
// what is over a room with no roof (the other rooms have a ceiling)
function paintSky(el) {
  const room = (snap().venue || {}).room || {};
  const key = room.ceiling === "none" ? `${room.sky || ""}|${room.sky_turn || 0}` : "";
  if (el.dataset.key === key) return;
  el.dataset.key = key;
  if (!key) el.replaceChildren();
  else import("./settings.js").then((m) => el.replaceChildren(m.skyRow(snap().venue)));
}
/** Left the Room page: the drawing stops following the show. */
export function leaveRoom() { if (plot) { plot.stop(); plot = null; } }

// ----------------------------------------------------------------- Connect
// Everything the desk talks to on the left, one line each: a lamp, what it
// is and how it stands now.  On the right, the settings of the one picked.
let picked = "output";
try { picked = localStorage.getItem("haze.connect") || picked; } catch { /* private window */ }

/** Open Connect on one of its lines ("output", "midi", "hue"...). */
export function openConnection(key) {
  addExtra(key);
  picked = key;
  import("./workspaces.js").then((m) => m.usePage("connect"));
  if (last) paintConnect(...last);
  const box = document.querySelector(".cn");
  if (box) pick(box, key);
}

function connections(groups) {
  const s = snap();
  const out = groups.flatMap((g) => g.steps).find((st) => st.title === "Output");
  const o = s.output || {}, hue = s.hue || {}, sb = s.standby || {}, osc = s.osc || {}, t = s.tempo || {};
  const pads = connectedControllers();
  const failing = s.live && o.errors && o.recent_error !== false;
  return [
    ["The lights", [
      { k: "output", lamp: failing ? "live" : s.live ? "go" : "blind", title: "Output", status: failing ? `can't send: ${String(o.last_error || "the network or the node isn't answering").slice(0, 90)}` : out ? out.status : "",
        about: "How the desk reaches the lights: the network and its nodes, or a USB box." }]],
    ["Music", [
      { k: "decks", lamp: ["prodj", "link", "midi", "sound"].includes(t.source) ? "go" : "", title: "Tempo and DJ decks", status: tempoLine(s) + (t.prodj && !t.decks ? ", listening for CDJs, none heard yet" : t.decks ? `, ${t.decks} deck${t.decks === 1 ? "" : "s"}` : ""),
        about: "Effects and buttons locked to the beat follow this tempo." }]],
    ["Hands on it", [
      { k: "midi", lamp: pads.length ? "go" : "", title: "MIDI controllers", status: pads.length ? pads.map((c) => c.layout || c.name).join(", ") : "none plugged in",
        about: "" },
      { k: "phone", lamp: "", title: "Phones and other computers", status: "play from a phone, work from two", about: "" },
      { k: "requests", lamp: "", title: "Requests from the DJ", status: "a link to ask you for things",
        about: "" },
      { k: "osc", lamp: osc.on ? (osc.error ? "live" : "go") : "", title: "Stream Deck and OSC", status: osc.error || (osc.on ? `listening on port ${osc.port}` : "off"),
        about: "" }]],
    ["Also", [
      // (most desks have none of these: their lines come with them, or from
      // Something else… - extras.js)
      { k: "video", extra: true, lamp: "", title: "Video (NDI)", status: "video over the network, in and out", about: "" },
      { k: "hue", extra: true, lamp: hue.paired ? (hue.error ? "live" : "go") : "", title: "Philips Hue", status: hue.error || (hue.paired ? `${hue.links} ${hue.links === 1 ? "lamp follows" : "lamps follow"} the desk` : "not paired"), about: "" },
      { k: "timecode", extra: true, lamp: timecodeOn() ? "go" : "", title: "Timecode", status: timecodeLine(), about: "The timeline follows the show's own clock: MIDI timecode (MTC) or audio timecode (LTC)." },
      { k: "standby", lamp: sb.took_over ? (sb.main_back ? "live" : "go") : sb.following ? (sb.error ? "live" : "go") : "", title: "Spare desk", status: sb.took_over ? (sb.main_back ? "the main desk is sending too" : "this one has taken over") : sb.error || (sb.following ? `this one stands by for ${sb.host}` : "takes over if this one stops"), about: "" }].filter((x) => !x.extra || hasExtra(x.k))],
  ];
}

const ELSE = [["hue", "Philips Hue lamps", "the room's own lamps follow the desk"], ["video", "Video over the network (NDI)", "OBS, Resolume, vMix, a camera"],
  ["timecode", "Timecode", "the timeline follows MTC or LTC"]];

let rows = [];
function pick(box, key) {
  const all = rows.flatMap(([, l]) => l);
  const x = all.find((r) => r.k === key) || all[0];
  picked = x.k;
  try { localStorage.setItem("haze.connect", picked); } catch { /* private window */ }
  for (const b of box.querySelectorAll(".cn-row")) b.setAttribute("aria-selected", String(b.dataset.k === picked));
  const pane = box.querySelector(".cn-pane");
  if (pane.dataset.k === picked && pane.firstChild) return;
  pane.dataset.k = picked;
  const body = h("div.set-pane.cn-set");
  pane.replaceChildren(h("h2.set-title", x.title), x.about ? h("p.cn-about", x.about) : "", body);
  pane.scrollTop = 0;
  import("./settings.js").then((m) => m.settingsPane(x.k)).then((els) => { if (pane.dataset.k === x.k) body.replaceChildren(...els); });
}

let last = null;                 // the page as it was painted last
function paintConnect(box, groups) {
  last = [box, groups];
  rows = connections(groups);
  const list = rows.flatMap(([, l]) => l);
  const lamp = (x) => "lamp" + (x.lamp ? ` ${x.lamp}` : "");
  let page = box.querySelector(":scope > .cn");
  // (a line more or less: the list again)
  const keys = list.map((x) => x.k).join();
  if (page && page.dataset.keys !== keys) { page.remove(); page = null; }
  if (!page) {
    page = h("div.cn",
      h("nav.cn-list", { role: "tablist", "aria-orientation": "vertical", "aria-label": "What the desk talks to" },
        h("h2.page-title", "Connect"),
        ...rows.flatMap(([name, l]) => [h("h3.cn-group", name), ...l.map((x) => h("button.cn-row", { type: "button", role: "tab", dataset: { k: x.k }, onclick: () => pick(page, x.k) },
          h("i", { class: lamp(x) }), h("span", h("b", x.title), h("small", x.status))))]),
        ELSE.some(([k]) => !hasExtra(k)) ? h("button.cn-else", { type: "button", "aria-haspopup": "menu", onclick: (e) => menu(e.currentTarget,
          ELSE.filter(([k]) => !hasExtra(k)).map(([k, label, hint]) => ({ icon: { hue: "bulb", video: "camera", timecode: "sliders" }[k], label, hint, run: () => { addExtra(k); picked = k; paintConnect(box, groups); } }))) }, "Something else… ▾") : null),
      h("section.cn-pane", { "aria-label": "Its settings" }));
    page.dataset.keys = keys;
    box.replaceChildren(page);
    pick(page, picked);
  }
  // (how each stands follows the show; the settings on the right are left
  // alone while you type in them)
  for (const x of list) {
    const row = page.querySelector(`.cn-row[data-k="${x.k}"]`);
    if (row.firstChild.className !== lamp(x)) row.firstChild.className = lamp(x);
    const st = row.querySelector("small");
    if (st.textContent !== x.status) st.textContent = x.status;
  }
}
