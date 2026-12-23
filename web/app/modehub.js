// What Set up's four pages and Play put in the work area.
//   Set up  the steps before a show - the lights, the room, the connections,
//           the show itself, the day - each with how it stands and its keys
//           (setuppages.js and setupscreen.js draw them: the Checklist has
//           them all, Lights, Room and Connect their own)
//   Play    one slim strip above the buttons, only while something plays by
//           itself: the song and its part, what comes next, the autopilot.
import { $, h, confirmBox } from "./ui.js";
import { state, on } from "./store.js";
import { run } from "./actions.js";
import { needs3d } from "./view3d.js";
import { paintAuto } from "./runsby.js";

let mode = "program", page = "program";
let roomOpen = false;
let liveTimer = 0;
let seen = 0;                          // when the last snapshot came (for the timeline's position)

const snap = () => state.snap || {};
const patch = () => snap().patch || [];

export function renderHub(m, pg = m === "setup" ? "check" : m) {
  mode = m;
  page = pg;
  clearInterval(liveTimer);
  liveTimer = 0;
  const box = $("#mode-hub");
  if (!box) return;
  if (pg !== "room" && roomOpen) import("./setuppages.js").then((x) => x.leaveRoom());
  roomOpen = pg === "room";
  if (pg !== "play") liveKey = "";
  if (pg === "auto") paintAutoPage();
  else if (m === "setup") paintSetup();
  else if (pg === "play") {
    paintLive();
    liveTimer = setInterval(paintLiveNow, 250);       // the bars to the next part count down
  }
}

on("snapshot", () => {
  seen = performance.now();
  if (mode === "setup") paintSetup();
  else if (page === "play") paintLive();
});

// ------------------------------------------------------------------ Set up
// Each step: how it stands (ok: done / to do / null: nothing to judge), its
// main job as a button, the rest under its ⋯.  `at` is the page it lives on.
const btn = (label, fn) => [label, fn];
const toPage = (p) => () => import("./workspaces.js").then((m) => m.usePage(p));
const lazy = (mod, fn, ...args) => () => import(mod).then((m) => m[fn](...args));
const ROOMS = { club: "Club", small_club: "Small club", warehouse: "Warehouse", concert: "Concert stage", theatre: "Theatre",
  ballroom: "Ballroom", outdoor: "Outdoor stage" };

function paintSetup() {
  const s = snap();
  const n = patch().length;
  const clashes = (s.clashes || []).length;
  const v = s.venue || {};
  const room = v.room || {};
  const o = s.output || {};
  const tgt = (o.target || {});
  const where = tgt.mode === "usb" ? "a USB DMX box" : o.virtual_node ? "the desk's own test node" : (tgt.host || (o.host || "").split(":")[0] || "the network");
  const proto = (o.transport || "artnet") === "artnet" ? "Art-Net" : String(o.transport || "").toUpperCase();
  const hue = s.hue || {};
  const sb = s.standby || {};
  const mv = patch().filter((x) => (x.map || []).includes("pan") && (x.map || []).includes("tilt"));
  const lined = mv.filter((x) => x.match || x.align).length;
  const zs = v.zones || [];
  const keep = zs.filter((z) => z.kind === "keepout").length;
  const areas = zs.filter((z) => z.kind !== "keepout");
  const trusses = (v.rigging || []).filter((r) => !r.kind || /truss/i.test(r.kind)).length;
  // (a venue's own name often says its size already)
  const roomLine = [v.name || ROOMS[v.template] || v.template || "",
    room.width && room.depth && !/\d\s*(x|by|×)\s*\d/i.test(v.name || "") ? `${+room.width} by ${+room.depth} m` : "",
    trusses ? `${trusses} truss${trusses === 1 ? "" : "es"}` : ""].filter(Boolean).join(", ");
  const cues = (s.playbacks || []).reduce((a, p) => a + (p.stack || []).length, 0);
  const keys = ((s.quick || {}).buttons || []).length;
  const steps = [
    { name: "The lights", page: "lights", steps: [
      { at: "lights", title: "Add the lights", status: n ? `${n} light${n > 1 ? "s" : ""} patched` : "no lights yet", ok: n > 0,
        buttons: [btn("Add lights…", lazy("./dialogs.js", "openAddDialog")), btn("Import a plot (MVR)…", lazy("./dialogs.js", "importMvr")),
          btn("Import a patch (CSV)…", lazy("./dialogs.js", "openCsvImport")), btn("Open a QLC+ show…", lazy("./dialogs.js", "importQlc"))] },
      { at: "lights", title: "Addresses", status: !n ? "add lights first" : clashes ? `${clashes} address clash${clashes > 1 ? "es" : ""}` : "no clashes", ok: n ? clashes === 0 : null,
        buttons: [btn("DMX map…", lazy("./fixtures.js", "openDmxMap")), btn("Address them all", async () => {
          if (await confirmBox("Auto-address", "Re-address every light from 1.001 with no gaps or overlaps? Undo takes it back.", { ok: "Re-address" })) run("auto_patch", {}, { toast: true });
        })] }] },
    { name: "The room", page: "room", steps: [
      { at: "room", title: "Room and rigging", status: roomLine || "a plain room so far", ok: v.name || v.template || room.width ? true : null,
        buttons: [btn("Arrange the room", () => needs3d("Arranging the room") && import("./venuepanel.js").then((m) => m.setArranging(true))),
          btn("Choose a room…", lazy("./roomdialog.js", "openRoomDialog")), btn("Shape and size…", lazy("./roomdialog.js", "openRoomDialog", "shape")), btn("Rigging…", lazy("./rigdialog.js", "openRigDialog")),
          btn("Describe it in words…", lazy("./roomdialog.js", "openRoomDialog", "describe")), btn("Start again…", lazy("./venuepanel.js", "resetVenue"))] },
      { at: "room", title: "Match the real room", status: mv.length ? `${lined} of ${mv.length} moving lights land where the 3D shows` : "no moving lights",
        ok: mv.length ? lined === mv.length : null, buttons: [btn("Match…", lazy("./matchroom.js", "openMatchRoom"))] },
      { at: "room", title: "Zones", status: (areas.length ? areas.slice(0, 3).map((z) => z.name || z.kind).join(", ") + (areas.length > 3 ? "…" : "") : "none yet - point a light to mark them")
          + (keep ? ` · ${keep} kept out` : ""),
        ok: areas.length ? true : mv.length ? false : null,
        buttons: [btn("Teach by pointing…", lazy("./roomteach.js", "openRoomTeach")), btn("Not here (keep out)…", lazy("./roomteach.js", "openRoomTeach", "keepout"))] }] },
    { name: "Connections", page: "connect", steps: [
      { at: "connect", title: "Output", status: s.live ? `live to ${where}` : `blind, set to send on ${proto}`, ok: s.live ? true : null,
        buttons: [btn("Output…", lazy("./settings.js", "openSettingsAt", "output")), btn("Find nodes", lazy("./fixtures.js", "scanRig")),
          btn("Ask the lights (RDM)…", lazy("./fixtures.js", "openRdm"))] },
      { at: "connect", title: "DJ gear and controllers", status: tempoLine(s), ok: null,
        buttons: [btn("Set up…", lazy("./settings.js", "openSettingsAt", "midi")), btn("Songs…", lazy("./runsby.js", "openAuto", "songs"))] },
      { at: "connect", title: hue.paired ? "Smart lamps and a spare desk" : "A spare desk", optional: true, ok: hue.paired || sb.following ? true : null,
        status: [hue.paired ? `Hue: ${hue.links} lamp(s)` : "", sb.following ? `backup of ${sb.host}` : ""].filter(Boolean).join(" · ") || "optional: a second computer that takes over if this one stops",
        buttons: [hue.paired && btn("Philips Hue…", lazy("./settings.js", "openSettingsAt", "hue")), btn("Spare desk…", lazy("./settings.js", "openSettingsAt", "standby"))].filter(Boolean) }] },
    { name: "The show", page: "cues", steps: [
      { title: "Something to play", status: !cues && !keys ? "no cues or buttons yet"
          : [cues ? `${cues} cue${cues === 1 ? "" : "s"}` : "", keys ? `${keys} button${keys === 1 ? "" : "s"}` : ""].filter(Boolean).join(" and "),
        ok: n ? cues + keys > 0 : null,
        buttons: [...(n && !(s.presets || []).length ? [btn("Starter looks…", lazy("./starters.js", "openStarters"))] : []), btn("Program a look", toPage("program")), btn("Set up the buttons", toPage("buttons")), btn("Cue lists", toPage("cues")),
          btn("Songs…", lazy("./runsby.js", "openAuto", "songs")), btn("Ask the AI for a show…", lazy("./copilot.js", "openCopilot"))] },
      { title: "Saved", status: s.show_file ? `as “${s.show_file}”, and saved again as you work` : "not saved under a name yet",
        ok: n ? !!s.show_file : null,
        buttons: [btn(s.show_file ? "Save now" : "Save the show…", () => import("./dialogs.js").then((m) => m.saveShow(s.show_file || ""))),
          btn("Backups…", lazy("./settings.js", "openSettingsAt", "backup"))] }] },
    { name: "On the day", steps: [
      { title: "Venue check-in", status: "the lights found here against the show", ok: null,
        buttons: [btn("Check in…", lazy("./checkin.js", "openCheckin"))] },
      { title: "Tonight's rider", status: (snap().rider ? "read: the AI follows it too" : "what the DJ's rider asks of the lights"), ok: null, optional: true,
        buttons: [btn("Read the rider…", lazy("./riderdialog.js", "openRider"))] },
      { title: "Ready check", status: "the show checked before doors", ok: null,
        buttons: [btn("Run", lazy("./dialogs.js", "openShowCheck")), btn("Test a light…", () => {
          const sel = new Set(snap().selected || []);              // (the selection when pressed)
          const hd = patch().find((x) => sel.has(x.head_no)) || patch()[0];
          if (hd) import("./lightdialogs.js").then((m) => m.openLightTest(hd));
        })] }] },
  ];
  const box = $("#mode-hub-body");
  // (another page was here: its parts go)
  if (box.dataset.page !== page) { box.replaceChildren(); box.dataset.page = page; liveKey = ""; }
  if (page === "lights") import("./setupscreen.js").then((m) => { if (page === "lights") m.paintSetupScreen(box, steps); });
  else import("./setuppages.js").then((m) => { if (mode === "setup" && page !== "lights") m.paintSetupPage(box, page, steps); });
}

export function tempoLine(s) {
  const t = s.tempo || {};
  const src = { prodj: "CDJs (Pro DJ Link)", link: "Ableton Link", midi: "MIDI clock", tap: "tapped", manual: "set by hand", sound: "the music" }[t.source] || t.source || "";
  return `${Math.round(t.bpm || 0)} BPM${src ? (["tap", "manual"].includes(t.source) ? `, ${src}` : ` from ${src}`) : ""}` + ((s.osc || {}).on ? " · OSC in on" : "");
}

// --------------------------------------------------------- Runs by itself
function paintAutoPage() {
  const box = $("#mode-hub-body");
  $("#mode-hub").classList.remove("quiet");
  if (box.dataset.page !== "auto") { box.replaceChildren(); box.dataset.page = "auto"; }
  paintAuto(box);
}

// -------------------------------------------------------------------- Live
let liveEls = null;

function partsNow() {
  const tl = snap().timeline || {};
  const tr = tl.transport || {};
  const marks = (tl.markers || []).filter((m) => m.name);
  let pos = +tr.pos || 0;
  if (tr.playing) pos += ((performance.now() - seen) / 1000) * (tr.rate || 1);
  let cur = null, next = null;
  for (const m of marks) {
    if (m.t <= pos + 1e-3) cur = m;
    else { next = m; break; }
  }
  const bars = next ? (next.t - pos) * (tl.bpm || 120) / 240 : null;
  return { cur, next, bars, playing: !!tr.playing };
}

function paintLiveNow() {
  if (!liveEls) return;
  const p = partsNow();
  liveEls.part.textContent = p.cur ? p.cur.name : "";
  liveEls.next.textContent = p.next
    ? `then ${p.next.name} in ${Math.max(0, Math.ceil(p.bars))} bar${Math.ceil(p.bars) === 1 ? "" : "s"}`
    : (p.playing ? "then the end of the song" : "");
  const span = p.cur && p.next ? (p.next.t - p.cur.t) * ((snap().timeline || {}).bpm || 120) / 240 : 0;
  liveEls.bar.style.width = span > 0 ? `${Math.max(0, Math.min(100, 100 - (p.bars / span) * 100))}%` : "0%";
}

// The strip is there only while the desk plays something by itself - the
// timeline running, a song followed from the DJ's decks, the autopilot.
// With nothing of that, the buttons have the whole work area.
let liveKey = "";
function paintLive() {
  const s = snap();
  const sg = s.songs || {};
  const song = (sg.songs || []).find((x) => x.id === (sg.following || sg.current));
  const ap = s.autopilot || {};
  const tr = (s.timeline || {}).transport || {};
  const playing = !!(tr.playing || sg.following);
  const busy = playing || !!ap.on;
  const box = $("#mode-hub");
  box.classList.toggle("quiet", !busy);
  if ($("#mode-hub-body").dataset.page !== "play") { $("#mode-hub-body").replaceChildren(); $("#mode-hub-body").dataset.page = "play"; }
  // (drawn again only when what it says changes: its buttons stay under a finger)
  const key = JSON.stringify([busy, playing, sg.following, song && song.name, sg.deck, ap.on, ap.bars, ap.bars_left]);
  if (key === liveKey && $("#mode-hub-body").firstChild) { paintLiveNow(); return; }
  liveKey = key;
  if (!busy) { liveEls = null; $("#mode-hub-body").replaceChildren(); return; }
  const part = h("b.now-part"), next = h("span.now-next"), bar = h("i");
  liveEls = { part, next, bar };
  $("#mode-hub-body").replaceChildren(h("div.hub-body.live.now",
    playing ? h("div.now-song", { title: tempoLine(s) },
      h("span.now-k", sg.following ? "Following the DJ" : "Playing"),
      h("b.now-name", song ? song.name : (sg.deck ? `Track ${sg.deck}` : "The timeline")),
      part, next, h("span.now-progress", bar)) : null,
    ap.on ? h("div.now-auto",
      h("span.now-k", "Autopilot"),
      h("span.now-next", `a new look every ${ap.bars} bars` + (ap.bars_left != null ? `, the next in ${ap.bars_left}` : "")),
      h("button.btn.small", { title: "The next look now", onclick: () => run("autopilot_next", {}, { toast: true }) }, "Next look"),
      h("button.btn.small", { title: "Stop the autopilot: the look stays as it is", onclick: () => run("autopilot", { state: false }, { toast: true }) }, "Stop")) : null,
    h("span.grow"),
    h("button.btn.small.ghost", { title: "The autopilot, the songs and the clock, and one Stop for all of them", onclick: () => import("./runsby.js").then((m) => m.openAuto()) }, "Runs by itself…")));
  paintLiveNow();
}
