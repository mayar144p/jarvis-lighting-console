// Set up's other pages, drawn from the same steps (modehub.js):
//   Checklist  everything before the show, in order, and the next thing to do
//   Room       the room from above with every light on it, and beside it the
//              room's own steps - its shape, lining up, the zones
//   Connect    what the desk talks to: how each stands and its keys
import { h, menu } from "./ui.js";
import { state } from "./store.js";
import { plotView } from "./plot.js";
import { HAS_3D, open3d } from "./view3d.js";
import { connectedControllers } from "./controllers.js";
import { tempoLine } from "./modehub.js";

const snap = () => state.snap || {};
const lazy = (mod, fn, ...args) => () => import(mod).then((m) => m[fn](...args));
const toPage = (p) => () => import("./workspaces.js").then((m) => m.usePage(p));

export function paintSetupPage(box, page, groups) {
  if (page === "check") paintChecklist(box, groups);
  else if (page === "room") paintRoom(box, groups);
  else if (page === "connect") paintConnect(box, groups);
}

// ------------------------------------------------------------ a step's row
function mark(ok) {
  return ok === true ? h("i.su-mark.ok", { "aria-label": "done" }, "✓") : ok === false ? h("i.su-mark.todo", { "aria-label": "to do" }, "!")
    : h("i.su-mark", { "aria-hidden": "true" });
}
/** One step: how it stands, its main key, the rest under ⋯.  `all`: every
 *  key in sight (a page with room for them). */
function stepRow(st, { next = false, all = false } = {}) {
  const [main, ...rest] = st.buttons.filter(Boolean);
  return h("div.su-step" + (next ? ".next" : "") + (st.optional ? ".opt" : "") + (all ? ".all" : ""),
    mark(st.ok),
    h("div.su-step-text", h("b", st.title), h("span", st.status)),
    // (the next step's own key is the big one at the top: not twice)
    next ? h("span.su-tag", "Next") : main ? h("button.btn", { type: "button", onclick: main[1] }, main[0]) : null,
    all ? rest.map(([label, fn]) => h("button.btn.ghost", { type: "button", onclick: fn }, label))
      : rest.length ? h("button.btn.ghost.icon", { type: "button", "aria-label": `${st.title}: more`, title: rest.map(([l]) => l).join(" · "),
        onclick: (e) => menu(e.currentTarget, rest.map(([label, fn]) => ({ label, run: fn }))) }, "⋯") : h("span"));
}
const sign = (groups) => JSON.stringify(groups.map((g) => [g.name, g.steps.map((st) => [st.title, st.status, st.ok, st.optional, st.buttons.filter(Boolean).map(([l]) => l)])]));

// --------------------------------------------------------------- Checklist
function paintChecklist(box, groups) {
  // (drawn again only when a step changes: its keys stay under the pointer)
  const key = sign(groups);
  if (box.dataset.key === key && box.firstChild) return;
  box.dataset.key = key;
  const all = groups.flatMap((g) => g.steps);
  const judged = all.filter((st) => st.ok !== null && !st.optional);
  const done = judged.filter((st) => st.ok).length;
  const next = all.find((st) => st.ok === false);
  const at = box.querySelector(".ck") ? box.scrollTop : 0;
  box.replaceChildren(h("div.ck",
    h("header.ck-head",
      h("div", h("h2.page-title", "Before the show"), h("p", "In the order it is easiest to do. Come back any time: it keeps itself up to date.")),
      h("div.ck-far", h("span", `${done} of ${judged.length} done`),
        h("div.ck-bar", { role: "progressbar", "aria-valuemin": 0, "aria-valuemax": judged.length, "aria-valuenow": done, "aria-label": "How much is done" },
          h("i", { style: { width: `${judged.length ? (100 * done) / judged.length : 0}%` } })))),
    nextStep(next, done === judged.length),
    h("div.ck-groups", ...groups.map((g) => h("section.ck-group", { "aria-label": g.name },
      h("div.ck-group-head", h("h3", g.name),
        g.page ? h("button.link", { type: "button", onclick: toPage(g.page) }, `Open ${{ lights: "Lights", room: "Room", connect: "Connect", cues: "Cues" }[g.page]}`) : null),
      ...g.steps.map((st) => stepRow(st, { next: st === next })))))));
  box.scrollTop = at;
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
        h("div.rm-none", h("b", "Nothing hangs here yet"), h("span.muted", "Add the lights first: they show here, and you drag each to where it really hangs."),
          h("button.btn.primary", { type: "button", onclick: lazy("./dialogs.js", "openAddDialog") }, "Add lights…"))) : null,
      h("aside.rm-side"));
    box.replaceChildren(page);
  }
  page.classList.toggle("is-empty", !(snap().patch || []).length);
  const key = sign([{ name: "", steps }]);
  if (box.dataset.key === key) return;
  box.dataset.key = key;
  page.querySelector(".rm-side").replaceChildren(...steps.map((st) => h("section.rm-step",
    h("div.rm-step-head", mark(st.ok), h("div.su-step-text", h("b", st.title), h("span", st.status))),
    h("div.row-btns", ...st.buttons.filter(Boolean).map(([label, fn], i) => h("button.btn" + (i ? "" : ".rm-main"), { type: "button", onclick: fn }, label))))));
}
/** Left the Room page: the drawing stops following the show. */
export function leaveRoom() { if (plot) { plot.stop(); plot = null; } }

// ----------------------------------------------------------------- Connect
// Everything the desk talks to, one line each: a lamp, what it is, how it
// stands now, its main key and the others.
function paintConnect(box, groups) {
  const s = snap();
  const steps = groups.flatMap((g) => g.steps);
  const out = steps.find((st) => st.title === "Output");
  const o = s.output || {}, hue = s.hue || {}, sb = s.standby || {}, osc = s.osc || {}, t = s.tempo || {}, sg = s.songs || {};
  const pads = connectedControllers();
  const set = (tab) => lazy("./settings.js", "openSettingsAt", tab);
  const failing = s.live && o.errors && o.recent_error !== false;
  const rows = [
    ["The lights", [
      { lamp: failing ? "live" : s.live ? "go" : "blind", title: "Output", status: failing ? `can't send: ${String(o.last_error || "the network or the node isn't answering").slice(0, 90)}` : out ? out.status : "",
        buttons: out ? out.buttons.map(([l, f], i) => [i ? l : "Output settings…", f]) : [] }]],
    ["Music", [
      { lamp: ["prodj", "link", "midi", "sound"].includes(t.source) ? "go" : "", title: "Tempo and DJ decks", status: tempoLine(s) + (t.prodj && !t.decks ? " · listening for CDJs, none heard yet" : t.decks ? ` · ${t.decks} deck${t.decks === 1 ? "" : "s"}` : ""),
        buttons: [["DJ gear…", set("midi")], ["Listen to the music…", lazy("./sounddialog.js", "openSoundDialog")]] },
      { lamp: sg.follow ? "go" : "", title: "Songs", status: (sg.songs || []).length ? `${sg.songs.length} song${sg.songs.length === 1 ? "" : "s"} with a light show${sg.follow ? ", started by the decks" : ""}` : "a light show for each song, started by the DJ's decks",
        buttons: [["Songs…", lazy("./songs.js", "openSongs")]] }]],
    ["Hands on it", [
      { lamp: pads.length ? "go" : "", title: "MIDI controllers", status: pads.length ? pads.map((c) => c.layout || c.name).join(", ") : "none plugged in: pads play the buttons, faders the cue lists",
        buttons: [["Controllers…", set("midi")], ["See what it sends…", lazy("./monitors.js", "openMidiMonitor")]] },
      { lamp: "", title: "Phone or tablet", status: "play from the dance floor: scan a code, nothing to install",
        buttons: [["Show the code…", lazy("./remotepanel.js", "openPhoneQr")]] },
      { lamp: "", title: "Requests from the DJ", status: "a link for the DJ or the host to ask for things",
        buttons: [["Make the link…", lazy("./djreq.js", "openRequestsLink")]] },
      { lamp: osc.on ? (osc.error ? "live" : "go") : "", title: "Stream Deck, Companion, TouchOSC", status: osc.error || (osc.on ? `listening on port ${osc.port}` : "off"),
        buttons: [["Set up…", set("midi")]] }]],
    ["Also", [
      { lamp: hue.paired ? (hue.error ? "live" : "go") : "", title: "Philips Hue lamps", status: hue.error || (hue.paired ? `${hue.links} lamp${hue.links === 1 ? "" : "s"} follow the desk` : "not paired"),
        buttons: [["Philips Hue…", set("hue")]] },
      { lamp: sb.following ? (sb.error ? "live" : "go") : "", title: "A spare desk", status: sb.error || (sb.following ? `this one is the backup of ${sb.host}` : "a second computer that takes over if this one stops"),
        buttons: [["Spare desk…", set("standby")]] }]],
  ];
  const key = JSON.stringify(rows.map(([g, l]) => [g, l.map((x) => [x.lamp, x.status])]));
  if (box.dataset.key === key && box.firstChild) return;
  box.dataset.key = key;
  const at = box.firstChild ? box.scrollTop : 0;
  box.replaceChildren(h("div.ck.cn",
    h("header.ck-head", h("div", h("h2.page-title", "Connect"), h("p", "What the desk talks to. Green is working; no light means it isn't used."))),
    h("div.ck-groups", ...rows.map(([name, list]) => h("section.ck-group", { "aria-label": name }, h("div.ck-group-head", h("h3", name)),
      ...list.map((x) => {
        const [main, ...rest] = x.buttons;
        return h("div.su-step", h("i.lamp" + (x.lamp ? "." + x.lamp : "")), h("div.su-step-text", h("b", x.title), h("span", x.status)),
          main ? h("button.btn", { type: "button", onclick: main[1] }, main[0]) : null,
          rest.length > 1 ? h("button.btn.ghost.icon", { type: "button", "aria-label": `${x.title}: more`, title: rest.map(([l]) => l).join(" · "),
            onclick: (e) => menu(e.currentTarget, rest.map(([label, run]) => ({ label, run }))) }, "⋯")
            : rest.length ? h("button.btn.ghost", { type: "button", onclick: rest[0][1] }, rest[0][0]) : null);
      }))))));
  box.scrollTop = at;
}
