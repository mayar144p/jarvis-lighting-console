// The command bar: one box for console syntax, quick actions, lights, what
// the show has (colours, looks, palettes, buttons, effects) and plain English.
//
//   "1-4 red", "all dimmer 50", "cue 3 go"   -> the console's command line,
//                                               previewed as you type
//   "save", "add fixtures", "go live"        -> quick actions
//   "sharpy", "#12"                          -> select fixtures
//   "red", "Sunset", "Rainbow"               -> a colour, a palette, an effect
//   anything else                            -> the Copilot, in the 3D first
import { post } from "../core/api.js";
import { state, patch } from "../core/store.js";
import { run, select } from "../core/actions.js";
import { $, count, h, toast } from "../core/ui.js";
import { icon } from "../core/icons.js";
import { openAddDialog, openHelp, openSettings, saveShow, openCueDialog } from "./dialogs.js";
import { openShowCheck } from "./showcheck.js";
import { askCopilot } from "../copilot/copilot.js";
import { HAS_3D, in3d, stagePanel } from "../view3d/view3d.js";
import { SETTINGS_PAGES, CONNECT_PAGES, openSettingsAt } from "./settings.js";
import { guideTopics, glossaryWords, openGuide, pointAt } from "../copilot/guidecard.js";

const lazy = (mod, fn, ...args) => import(mod).then((m) => m[fn](...args));
const toPage = (p) => import("./workspaces.js").then((m) => m.usePage(p));

// (a bare "go" / "back" is syntax; "go live", "back to blind" are actions)
const SYNTAX_START = /^\s*(\d|all\b|none\b|\*|group\s*(?:\d|$)|cue\b|(?:go|back)\s*$|record\b|store\b|master\b|blackout\b|clear\b|palette\b|preset\b|align\b|distribute\b|mirror\b|home\b|select\b|fan\b|help\b|\?)/i;

const ACTIONS = [
  { t: "Go live… (send to the lights)", k: "go live output send lights on dmx start", run: () => import("./topbar.js").then((m) => m.goLive()) },
  { t: "Back to blind (stop sending)", k: "blind stop output sending back offline", run: () => run("set_output", { state: 0 }, { toast: true }).then((r) => r.recap && lazy("../play/recap.js", "offerRecap", r.recap)) },
  { t: "Hand over to a guest…", w: "hand_over", k: "hand over guest operator house show lock handover sheet print", run: () => lazy("./topbar.js", "handOver") },
  { t: "Tempo and speed of every effect…", k: "tempo bpm tap half double phrase downbeat speed of every effect faster slower speed master", run: () => $("#tempo-more").click() },
  { t: "Group faders: where, which, in what order…", w: "group_faders", k: "group faders sliders masters show hide always every page side bottom vertical horizontal order colour", run: () => lazy("../play/groupfaders.js", "groupFadersMenu", $(".tb-pair")) },
  { t: "Sound: listen to the room…", w: "sound", k: "sound music microphone line in listen room beat drop audio reactive", run: () => lazy("../music/sounddialog.js", "openSoundDialog") },
  { t: "Practise with a recorded set…", w: "practise", k: "practice practise home rehearse recorded set mix mp3 track listen", run: () => lazy("../music/sounddialog.js", "openSoundDialog") },
  { t: "Tonight's rider…", w: "rider", k: "rider dj artist requirements no strobes haze tech rider paste", run: () => lazy("../lights/riderdialog.js", "openRider") },
  { t: "Colours from a photo…", w: "photo_colours", k: "photo picture look like this copy look colours from image mood", run: () => lazy("../program/photolook.js", "openPhotoLook") },
  { t: "The night's recap…", w: "recap", k: "recap night report summary what happened last night errors", run: () => lazy("../play/recap.js", "openRecap") },
  { t: "Add lights…", w: "add_lights", k: "add fixtures patch fixture library", run: () => openAddDialog() },
  { t: "Build a fixture yourself…", w: "build_light", k: "build make create new fixture profile by hand manually custom generic channels own", run: () => lazy("../lights/lightdialogs.js", "openFixtureBuilder") },
  { t: "Save show", k: "save store file", run: () => saveShow((state.snap && state.snap.show_file) || "") },
  { t: "Record cue…", w: "record_cue", k: "record cue store", run: () => openCueDialog() },
  { t: "Select all", k: "select all everything", run: () => run("select_all") },
  { t: "Clear selection", k: "clear none deselect", run: () => select([]) },
  { t: "Clear programmer", k: "clear programmer reset", run: () => run("clear_programmer") },
  { t: "Locate", k: "locate home find", run: () => run("locate") },
  { t: "Blackout", k: "blackout dark kill panic", run: () => run("blackout", { state: 1 }) },
  { t: "Release blackout", k: "blackout off release lights back", run: () => run("blackout", { state: 0 }) },
  { t: "Stop all effects", k: "stop effects fx", run: () => run("stop_fx", {}) },
  { t: "Make a button that does several things…", k: "macro macros script sequence several things in a row one after the other wait steps", run: () => lazy("../buttons/quickbuttons.js", "newButton", "several") },
  { t: "Undo", k: "undo oops", run: () => run("undo") },
  ...(HAS_3D ? [{ t: "Stage full screen", k: "full screen stage view", run: () => stagePanel().then((m) => m.toggleFull()) }] : []),
  { t: "Match the real room (line up the lights)…", w: "match_room", k: "match line up align calibrate real lights invert pan tilt which way up offset", run: () => import("../room/matchroom.js").then((m) => m.openMatchRoom()) },
  { t: "Zones…", w: "zones", k: "zone dance floor bar vip dj keep out mark out corners teach room point light areas", run: () => import("../room/zones.js").then((m) => m.openZones()) },
  { t: "Keep beams off a place…", w: "keep_out", k: "keep out no go wall avoid never forbid not here mirror eyes", run: () => import("../room/zones.js").then((m) => m.openZones("keepout")) },
  { t: "Keep lights in a zone", k: "stay in zone confine dance floor only bar only", run: () => import("../room/zones.js").then((m) => m.openZones("stay")) },
  { t: "Room: the plan with every light", k: "plot plan front side rig drawing head numbers design move lights", run: () => toPage("room") },
  { t: "Check the show", w: "check_show", k: "check the show ready preflight doors gig before show diagnose doctor problems wrong", run: () => openShowCheck() },
  { t: "Fix later: keep what is on", k: "fix later wrong note remember tomorrow flag problem during the show", run: () => lazy("../play/fixlater.js", "fixNow") },
  { t: "Change a colour in the whole show…", k: "swap replace colour every blue becomes turquoise all cues looks buttons", run: () => lazy("../program/wholeshow.js", "openSwapColour") },
  { t: "Do as another light…", k: "copy from light to light same as like new light join the show cues", run: () => { const s = (state.snap || {}).selected || []; if (s.length) lazy("../program/wholeshow.js", "openLightLike", s); else toast("Select the light first"); } },
  { t: "Settings", k: "settings preferences options", run: () => openSettings() },
  // every Settings page, opened at that page
  ...CONNECT_PAGES.map(([key, name, words]) => ({ t: `Connect: ${name}`, k: `connect settings ${name.toLowerCase()} ${words}`, run: () => openSettingsAt(key) })),
  { t: "Fixture library…", w: "library", k: "settings fixture library import gdtf qxf ofl inbox types", run: () => openSettingsAt("library") },
  { t: "Match colours across brands…", w: "match_colours", k: "colour match calibrate led brands same red", run: () => lazy("../program/colourmatch.js", "openColourMatch") },
  ...SETTINGS_PAGES.map(([key, name, words]) => ({ t: `Settings: ${name}`, k: `settings ${name.toLowerCase()} ${words}`, run: () => openSettingsAt(key) })),
  // every Set up step
  { t: "Import a plot (MVR)…", w: "import_plot", k: "import mvr plot vectorworks capture", run: () => lazy("./dialogs.js", "importMvr") },
  { t: "Import a patch (CSV)…", w: "import_patch", k: "import csv patch spreadsheet", run: () => lazy("./dialogs.js", "openCsvImport") },
  { t: "Open a QLC+ show…", w: "import_qlc", k: "import qlc qlcplus qxw scenes chasers move over", run: () => lazy("./dialogs.js", "importQlc") },
  { t: "DMX map…", w: "dmx_map", k: "dmx map addresses clash channels universe", run: () => lazy("../lights/fixtures.js", "openDmxMap") },
  { t: "Address them all", k: "auto address patch readdress clashes", run: () => run("auto_patch", {}, { toast: true }) },
  { t: "Arrange the room", w: "arrange", k: "arrange room move lights place 3d", run: () => in3d("arrange") },
  { t: "Starter looks…", w: "starter_looks", k: "starter looks ready-made ideas looks for my lights", run: () => lazy("../program/starters.js", "openStarters") },
  { t: "Make the room…", w: "room_templates", k: "choose a room ready-made template club warehouse theatre outdoor walls brick size describe in words", run: () => lazy("../room/roomdialog.js", "openRoomDialog") },
  { t: "Make the room: draw it…", w: "draw_room", k: "draw the room shape and size walls floor plan", run: () => lazy("../room/roomdialog.js", "openRoomDialog", "shape") },
  { t: "Where the DJ is…", w: "where_dj", k: "dj booth move corner wall which way round front of the room faces middle", run: () => lazy("../room/djplan.js", "openWhereDj") },
  { t: "Empty the room…", danger: true, k: "reset venue clear room redesign start again empty", run: () => lazy("../room/roomtab.js", "resetVenue") },
  { t: "Add truss…", w: "truss", k: "rigging truss bars pipes hang circle frame goal post tower", run: () => in3d("truss") },
  { t: "Rigging report…", w: "rig_report", k: "rigging report weight load points kg parts list truss", run: () => lazy("../room/rigdialog.js", "openRigReport") },
  { t: "Find nodes", w: "find_nodes", k: "find nodes scan network art-net sacn search", run: () => lazy("../lights/fixtures.js", "scanRig") },
  { t: "Ask the lights…", w: "rdm", k: "rdm ask lights discover address mode check in venue arrive found swap", run: () => lazy("../lights/checkin.js", "openCheckin") },
  { t: "Songs…", w: "songs", k: "songs tracks rekordbox set list music", run: () => lazy("../music/songs.js", "openSongs") },
  { t: "Autopilot…", w: "autopilot", k: "autopilot auto run show by itself ai operator", run: () => lazy("../play/autopilot.js", "openAutopilot") },
  { t: "Stop everything that runs by itself", k: "stop autopilot ai songs clock take over by itself i've got it", run: () => lazy("../play/runsby.js", "stopAll") },
  { t: "Run by the clock…", w: "clock", k: "schedule clock time timer opening hours night every day automatic unattended doors close", run: () => lazy("../play/schedule.js", "openSchedule") },
  { t: "MIDI monitor…", w: "midi_monitor", k: "midi monitor controller see notes", run: () => lazy("../connect/monitors.js", "openMidiMonitor") },
  { t: "Invert pan / tilt (Match the real room)…", k: "invert pan tilt flip upside down swap", run: () => lazy("../room/matchroom.js", "openMatchRoom") },
  { t: "Test a light…", w: "test_light", k: "test light check channels lamp", run: () => {
    const sel = new Set((state.snap && state.snap.selected) || []);
    const hd = patch().find((x) => sel.has(x.head_no)) || patch()[0];
    return hd ? lazy("../lights/lightdialogs.js", "openLightTest", hd) : toast("Add a light first");
  } },
  { t: "Show backups", w: "backup", k: "backup save copy usb cloud", run: () => openSettingsAt("backup") },
  { t: "Help", w: "help", k: "help keys shortcuts", run: () => openHelp() },
  { t: "What's this? (then click anything)", k: "whats this explain help what is identify point", run: () => lazy("./helpmode.js", "whatsThis") },
  { t: "Explain this screen", k: "explain screen where am i what can i do here help", run: () => lazy("./helpmode.js", "explainScreen") },
];

// The pages and Settings pages the Copilot may open too (app/ai/aiwindows.py has
// the same list; `w` on an action above is its name there)
const PLACES = [
  { w: "page_checklist", page: "check" }, { w: "page_lights", page: "lights" }, { w: "page_room", page: "room" }, { w: "page_connect", page: "connect" },
  { w: "page_program", page: "program" }, { w: "page_cues", page: "cues" }, { w: "page_buttons", page: "buttons" }, { w: "page_timeline", page: "timeline" }, { w: "page_play", page: "play" },
  { w: "output" }, { w: "decks" }, { w: "midi" }, { w: "requests" }, { w: "osc" }, { w: "phone" }, { w: "video" }, { w: "hue" }, { w: "timecode" }, { w: "standby" },
  { w: "look" }, { w: "screen" }, { w: "safety" }, { w: "ai" },
];
/** Open a window or a page by its name (the Copilot, "I'll open it for you"). */
export function openWindow(key) {
  const place = PLACES.find((x) => x.w === key), a = ACTIONS.find((x) => x.w === key);
  if (place) return place.page ? toPage(place.page) : openSettingsAt(key);
  return a ? a.run() : toast("That window isn't here", "bad");
}

// ------------------------------------------------- what the show itself has
// A colour by its name: for the lights picked, or - with none picked - for
// all of them, and it says which before Enter does it
const COLOURS = ["red", "orange", "amber", "yellow", "green", "cyan", "blue", "purple", "violet", "magenta", "pink", "white", "warm white", "cool white", "uv"];
const TINT = { red: "#ff3b30", orange: "#ff7a1a", amber: "#ffb000", yellow: "#ffe000", green: "#00ff40", cyan: "#00e5ff", blue: "#1f4bff", purple: "#8a2bff",
  violet: "#7a3cff", magenta: "#ff00c8", pink: "#ff5fa8", white: "#ffffff", "warm white": "#ffd9a0", "cool white": "#dcebff", uv: "#5a1fff" };
const swatch = (hex) => (hex ? h("i.cmd-sw", { style: { background: hex } }) : null);
function colourHits(q) {
  const n = patch().length, picked = ((state.snap && state.snap.selected) || []).length;
  if (!n || q.length < 2) return [];
  return COLOURS.filter((c) => c === q || (q.length > 2 && c.startsWith(q))).slice(0, 2).map((c) => ({
    kind: "colour", title: picked ? `Make the ${picked === 1 ? "picked light" : `${picked} picked lights`} ${c}` : `Make all ${n} lights ${c}`,
    icon: swatch(TINT[c]), run: () => run("run_command", { text: picked ? c : `all ${c}` }, { toast: true }) }));
}
const FAMILY = { colour: "colour", position: "position", beam: "beam" };
// the effects this rig can run (asked once per patch)
let fxFor = -1, fxList = [];
async function loadFxNames() {
  const rev = state.snap && state.snap.patch_rev;
  if (fxFor === rev || !patch().length) return;
  fxFor = rev;
  const r = await run("fx_available", { heads: patch().map((x) => x.head_no) }, { silentError: true });
  fxList = (r && r.ok && r.available) || [];
}
// buttons that wait for a finger, or fire something real, are only shown
const SHOW_ONLY = new Set(["sfx", "laser", "fog", "arm", "estop", "blackout", "kill", "fxkill", "label", "fader", "xy", "tempo", "cuelist"]);
function showHits(q) {
  const s = state.snap || {}, out = [];
  const has = (name) => String(name || "").toLowerCase().includes(q);
  const picked = (s.selected || []).length;
  const need = () => { if (picked) return true; toast("Pick the lights first"); return false; };
  for (const p of s.presets || []) if (has(p.name)) out.push({ kind: "look", title: p.name, desc: "a look: puts it on the lights", icon: swatch((p.hexes || [])[0]), run: () => run("include_preset", { preset: p.n }, { toast: true }) });
  for (const [kind, list] of Object.entries(s.palettes || {})) {
    for (const p of list || []) if (FAMILY[kind] && has(p.name)) out.push({ kind: "palette", title: p.name, desc: FAMILY[kind] + (picked ? "" : " for the lights you pick"), icon: kind === "colour" ? swatch(p.hex) : null, run: () => need() && run("include_palette", { kind, palette: p.n }, { toast: true }) });
  }
  for (const b of (s.quick || {}).buttons || []) {
    if (!has(b.label) || b.kind === "label") continue;
    const only = b.mode === "hold" || SHOW_ONLY.has(b.kind);
    out.push({ kind: "button", title: b.label, desc: only ? `shows it on page ${b.page}` : `presses it (page ${b.page})`, run: () => (only ? showButton(b) : run("quick_press", { id: b.id, down: true }, { toast: true })) });
  }
  for (const fx of fxList) if (has(fx.label) || has(fx.name)) out.push({ kind: "effect", title: fx.label, desc: picked ? "runs on the picked lights" : "pick the lights first", run: () => need() && run("run_fx", { name: fx.name, heads: s.selected, params: Object.fromEntries((fx.params || []).map((p) => [p.key, p.default])) }, { toast: true }) });
  // the name that starts with the word first, and not one kind crowding out the rest
  out.sort((a, b) => b.title.toLowerCase().startsWith(q) - a.title.toLowerCase().startsWith(q));
  const seen = {};
  return out.filter((x) => (seen[x.kind] = (seen[x.kind] || 0) + 1) <= 2).slice(0, 6);
}
async function showButton(b) {
  const { setPage } = await import("../buttons/quickbuttons.js");
  await toPage("play");
  document.querySelector('#pb-mode [data-mode="buttons"]').click();
  setPage(b.page);
  const el = document.querySelector(`#qb-grid [data-id="${CSS.escape(b.id)}"]`);
  if (el) { el.classList.add("gc-pulse"); setTimeout(() => el.classList.remove("gc-pulse"), 2600); }
}

// What the screen has right now: its buttons and tabs by name ("Show me").
// A key made of parts (its number, its name) reads as words: "7 Blue"
function wordsOf(el) {
  const walk = document.createTreeWalker(el, NodeFilter.SHOW_TEXT), out = [];
  while (walk.nextNode()) { const t = walk.currentNode.data.replace(/\s+/g, " ").trim(); if (t) out.push(t); }
  return out.join(" ");
}
function onScreen(q) {
  if (q.length < 3) return [];
  const seen = new Set();
  const out = [];
  for (const el of document.querySelectorAll("button, [role=tab], summary, .tb-btn")) {
    if (el.offsetParent === null || el.closest("#cmd-results, .cmdbar, .guide-card, .coach")) continue;
    const name = wordsOf(el) || el.getAttribute("aria-label") || "";
    if (name.length < 3 || name.length > 40 || seen.has(name.toLowerCase())) continue;
    if (!name.toLowerCase().includes(q)) continue;
    seen.add(name.toLowerCase());
    out.push({ kind: "show", title: `Show me: ${name}`, desc: "on the screen now", run: () => pointAt(el.isConnected ? el : name) });
    if (out.length >= 2) break;
  }
  return out;
}

// The guide's topics and the lighting words that match what was typed
function helpCandidates(q) {
  const out = [];
  const typed = q.split(/\s+/).filter((w) => w.length > 1);
  for (const t of guideTopics()) {
    const hay = `${t.title} ${(t.where || []).join(" ")}`.toLowerCase();
    if (typed.length && typed.every((w) => hay.includes(w))) {
      out.push({ kind: "guide", title: `How to: ${t.title}`, desc: (t.where || []).join(" › ") || "the guide", run: () => openGuide(`how do I use ${t.title}`) });
    }
  }
  const gl = glossaryWords();
  for (const term of Object.keys(gl)) {
    if (term.toLowerCase() === q || (q.length > 3 && term.toLowerCase().startsWith(q))) {
      out.push({ kind: "word", title: `What is “${term}”?`, desc: gl[term].slice(0, 60) + "…", run: () => openGuide(`what is ${term}`) });
    }
  }
  return out.slice(0, 3);
}

let items = [];
let active = 0;
let previewTimer = 0;
let lastPreview = null;

function isSyntax(text) { return SYNTAX_START.test(text); }

function span(list) {
  const n = [...list].sort((a, b) => a - b);
  if (n.length > 2 && n[n.length - 1] - n[0] === n.length - 1) return `${n[0]}–${n[n.length - 1]}`;
  return n.join(", ");
}

// the name nearest to a colour ("red", never "#ff3b30")
function colourName(hex) {
  const rgb = (x) => [1, 3, 5].map((i) => parseInt(x.slice(i, i + 2), 16)), want = rgb(hex);
  if (want.some(Number.isNaN)) return hex;
  const far = (k) => rgb(TINT[k]).reduce((sum, v, i) => sum + (v - want[i]) ** 2, 0);
  return Object.keys(TINT).reduce((a, k) => (far(k) < far(a) ? k : a));
}

function describe(step) {
  const p = step.params || {};
  switch (step.action) {
    case "select_heads": {
      const all = p.heads ? span(p.heads) : p.head + (p.head_end ? "–" + p.head_end : "");
      return `${/\D/.test(all) ? "lights" : "light"} ${all}`;
    }
    case "select_all": return "all lights";
    case "select_group": return `group ${p.group ?? p.n}`;
    case "set_colour": return colourName(String(p.hex));
    case "set_intensity": return `${p.level}%`;
    case "set_attr_range": if (p.attribute === "dimmer" && !p.clear) return `${p.value}%`; return p.clear ? `release ${p.attribute}` : `${p.attribute} ${p.value}${p.unit === "degree" ? "°" : ""}`;
    case "set_position": return `aim ${p.pan ?? "–"} / ${p.tilt ?? "–"}`;
    case "cue_go": return `GO${p.cue ? " cue " + p.cue : ""}`;
    default: return step.action.replace(/_/g, " ");
  }
}

function candidates(text) {
  const q = text.trim().toLowerCase();
  const out = [];
  if (!q) {
    return ACTIONS.slice(0, 8).map((a) => ({ kind: "action", title: a.t, run: a.run }));
  }
  // every word typed starts a word of the action's name or its keywords
  // ("midi mon", "keep out"); the name itself first
  const typed = q.split(/\s+/);
  const scored = [];
  for (const a of ACTIONS) {
    const title = a.t.toLowerCase();
    const vocab = `${title} ${a.k}`.split(/[\s:()/…,-]+/).filter(Boolean);
    if (title.includes(q)) scored.push([a.danger ? 1 : 0, a]);
    else if (!a.danger && typed.every((w) => vocab.some((v) => v.startsWith(w)))) scored.push([1, a]);
  }
  // (one that takes work away is never offered for a loose match: "red" found
  // "redesign", and two Enters cleared the venue)
  scored.sort((x, y) => x[0] - y[0]);
  out.push(...colourHits(q));
  const own = q.length > 1 ? showHits(q) : [];
  const actions = scored.map(([rank, a]) => ({ kind: "action", title: a.t, run: a.run, rank }));
  // an action by its own name, then what the show has, then looser matches
  out.push(...actions.filter((a) => a.rank === 0), ...own, ...actions.filter((a) => a.rank));
  for (const g of (state.snap && state.snap.groups) || []) {
    if (g.name.toLowerCase().includes(q)) out.push({ kind: "group", title: `Select ${g.name}`, desc: count(g.heads.length, "light"), run: () => select(g.heads) });
  }
  const words = q.replace(/^#/, "").split(/\s+/);
  const hits = patch().filter((hd) => {
    const hay = `${hd.head_no} ${hd.name} ${hd.manufacturer} ${hd.model} ${hd.body && hd.body.label}`.toLowerCase();
    return words.every((w) => hay.includes(w));
  });
  if (hits.length && !/^\d+$/.test(q)) {
    out.push({ kind: "select", title: `Select ${hits.length === 1 ? hits[0].name : hits.length + " × " + (hits[0].body ? hits[0].body.label : "lights")}`, desc: hits.slice(0, 6).map((x) => "#" + x.head_no).join(" "), run: () => select(hits.map((x) => x.head_no)) });
  }
  for (const pb of (state.snap && state.snap.playbacks) || []) {
    if ((pb.name && pb.name.toLowerCase().includes(q)) || q === `pb${pb.n}` || q === `cue list ${pb.n}`) out.push({ kind: "go", title: `GO on ${pb.name || `cue list ${pb.n}`}`, run: () => run("cue_go", { playback: pb.n }) });
  }
  // how to do it, what a word means, and where it is on the screen now
  const help = [...helpCandidates(q), ...onScreen(q)];
  return [...out.slice(0, Math.max(5, 10 - help.length)), ...help].slice(0, 10);
}

// what a line is, in a word at its end, and its picture at the front
const KINDS = { action: ["bolt", ""], colour: ["bulb", "Colour"], look: ["save", "Look"], palette: ["aim", "Saved"], button: ["button", "Button"],
  effect: ["wave", "Effect"], show: ["eye", "On screen"], guide: ["book", "Guide"], word: ["book", "Word"], group: ["bulb", "Group"], select: ["bulb", "Lights"],
  go: ["play", "Cues"], cmd: ["enter", "Command"], ai: ["send", "Copilot"] };

function render(text) {
  const box = $("#cmd-results");
  const syntax = isSyntax(text);
  const mode = $("#cmd-mode");
  const ai = text.trim() && !syntax && !items.some((it) => it.kind !== "ai");
  mode.textContent = syntax ? "Command" : ai ? "Ask" : "Find";
  mode.classList.toggle("ai", mode.textContent === "Ask");
  const rows = items.map((it, i) => h("div.cmd-item" + (i === active ? ".on" : ""), {
    onmousemove: () => { if (active !== i) { active = i; render(text); } },
    onclick: () => execute(i),
  }, h("span.i", it.icon || icon((KINDS[it.kind] || KINDS.action)[0])), h("span.t", it.title), it.desc ? h("span.d", it.desc) : null,
  h("span.k", (KINDS[it.kind] || KINDS.action)[1])));
  box.replaceChildren(...rows);
  if (lastPreview) box.append(lastPreview);
}

function refresh() {
  const text = $("#cmd-input").value;
  const syntax = isSyntax(text);
  items = syntax ? [] : candidates(text);
  if (text.trim() && !syntax) {
    items.push({ kind: "ai", title: `Ask the Copilot: “${text.trim()}”`, desc: "in the 3D first, then you keep it", run: () => ask(text) });
  }
  if (syntax && text.trim()) {
    items = [{ kind: "cmd", title: text.trim(), desc: "Enter to run", run: () => runSyntax(text) }];
  }
  active = 0;
  lastPreview = null;
  render(text);
  clearTimeout(previewTimer);
  if (syntax && text.trim()) {
    previewTimer = setTimeout(async () => {
      try {
        const d = await post("/api/console", { action: "run_command", params: { text, dry: true } });
        const r = d.result || {};
        if ($("#cmd-input").value !== text) return;
        // "Lights 1–4 to 50%", "All lights to red, 70%"
        const said = (r.steps || []).map((s) => describe(s)), who = /^select_/.test(((r.steps || [])[0] || {}).action || "");
        const line = who && said.length > 1 ? `${said[0]} to ${said.slice(1).join(", ")}` : said.join(", ") + (who ? " picked" : "");
        const steps = line && line[0].toUpperCase() + line.slice(1);
        lastPreview = h("div.cmd-out" + (r.ok ? "" : ".bad"), r.ok ? (steps || r.summary || "ok") : (r.error || "").split("\n")[0]);
        render(text);
      } catch (e) { /* preview only */ }
    }, 180);
  }
}

async function runSyntax(text) {
  const r = await run("run_command", { text }, { silentError: true });
  if (r.ok) { toast(r.summary || "Done", "ok"); close(); }
  else {
    lastPreview = h("div.cmd-out.bad", (r.error || "").split("\n")[0]);
    render(text);
  }
}

function ask(text) {
  close();
  askCopilot(text);
}

function execute(i) {
  const it = items[i];
  if (!it) return;
  if (it.kind !== "cmd" && it.kind !== "ai") close();
  it.run();
}

// Right under the search box, as wide as it (its middle, where that is narrow)
function place() {
  const bar = $("#cmdbar"), box = document.querySelector(".cmd-group"), at = box && box.getBoundingClientRect();
  if (!at || !at.width) { bar.style.left = ""; bar.style.width = ""; return; }
  const edge = $("#cmdbar-scrim").getBoundingClientRect(), w = Math.min(Math.max(at.width, 620), edge.width - 16);
  bar.style.width = `${w}px`;
  bar.style.left = `${Math.max(8, Math.min(at.left + (at.width - w) / 2 - edge.left, edge.width - w - 8))}px`;
}
addEventListener("resize", () => { if (isOpen()) place(); });

export function openCmdbar(prefill = "") {
  $("#cmdbar-scrim").classList.remove("hidden");
  place();
  loadFxNames();
  const input = $("#cmd-input");
  input.value = prefill;
  refresh();
  // focused at once: a number typed fast ("12") keeps every digit
  const focus = () => { input.focus(); input.setSelectionRange(input.value.length, input.value.length); };
  focus();
  setTimeout(focus, 10);
}

export function close() {
  $("#cmdbar-scrim").classList.add("hidden");
}

export const isOpen = () => !$("#cmdbar-scrim").classList.contains("hidden");

export function initCmdbar() {
  const input = $("#cmd-input");
  input.addEventListener("input", refresh);
  input.addEventListener("keydown", (e) => {
    if (e.key === "ArrowDown") { active = Math.min(items.length - 1, active + 1); render(input.value); e.preventDefault(); }
    else if (e.key === "ArrowUp") { active = Math.max(0, active - 1); render(input.value); e.preventDefault(); }
    else if (e.key === "Enter") { e.preventDefault(); execute(active); }
    else if (e.key === "Escape") { e.preventDefault(); close(); }
  });
  $("#cmdbar-scrim").addEventListener("mousedown", (e) => { if (e.target.id === "cmdbar-scrim") close(); });
  $("#palette-btn").addEventListener("click", () => openCmdbar());
}
