// Quick buttons: a grid of instant buttons, as customisable as a button can
// be.  A Look button picks its lights (all, the selection, a group, a type -
// or just the odd / even / left / right half of them) and what they do
// (brightness, colour, strobe, effects - set here, taken from the stage as it
// is, or a saved look) and carries a small picture of it; the others are cue
// lists, faders, pages, special effects and the stops.  How it behaves (hold, on/off, a timed shot,
// turn off after N seconds, one-at-a-time with its radio group) and how it
// looks (its name and tile colour).  Pages have names; in Edit, drag a
// button onto another slot to move it.  Pressing is live (never an undo
// step); setting a button up is an edit, saved with the show.
import { hasLaser } from "./extras.js";
import { state, on, emit, patch } from "./store.js";
import { run } from "./actions.js";
import { post } from "./api.js";
import { onNote, onCC, webMidiOn, setWebMidi, webMidiSupported, webMidiInputs } from "./webmidi.js";
import { $, $$, h, modal, toast, promptBox, confirmBox, menu, throttle, byTouch, grab } from "./ui.js";
import { shortcutsOn } from "./shortcuts.js";
import { lookPic } from "./lookpic.js";
import { playThumb, rigThumb } from "./rigthumb.js";
import { stepEditor, stepSays, stepsMissing } from "./steplist.js";

// What a button is, as the editor offers it: ten kinds.  "look" is every
// button that does something to lights: the desk keeps it as the simplest of
// its own kinds that does it (kindOf below), so buttons from old shows open
// here as what they are.
const BUTTONS = [
  ["look", "Look", "Pick the lights, then what they do: brightness, colour, strobe, effects", "bulb"],
  ["several", "Several things", "One press does them one after the other: buttons, a cue, a wait, a command", "list"],
  ["cues", "Cue list", "GO, release, or a tile showing the cue now and next", "play"],
  ["special", "Special effect", "Confetti, CO2, flames, sparks, fog, and the ARM key", "fire"],
  ["stop", "Stop", "Everything dark while held, or every effect and laser stopped", "stop"],
  ["fader", "Fader", "The master, a cue list, a group, or some lights' brightness or speed", "up"],
  ["xy", "XY pad", "Drag to point lights", "target"],
  ["tempo", "Tempo", "Shows the BPM and the beat; tap it on the beat", "music"],
  ["page", "Page", "Opens another page of buttons, or a folder with a way back", "diamond"],
  ["label", "Heading", "A name for a row of buttons", "star"],
];
// which of the desk's kinds each one covers, the first one to start with
const COVERS = {
  look: [["look"], ["preset"]],
  cues: [["go", "GO", "The next cue, or one you choose"], ["release", "Release", "Lets the cue list go"], ["cuelist", "Now and next", "Shows the cue now and next; tap = GO"]],
  special: [["sfx", "Fire", "Confetti, CO2, flames, sparks (needs ARM)"], ["fog", "Fog", "Fog or haze"], ["laser", "Laser", "Laser output (needs ARM)"], ["arm", "ARM", "Arms fire and lasers"]],
  stop: [["blackout", "Everything dark", "The whole rig off while held"], ["estop", "Effects and lasers", "Stops every special effect and laser at once, and disarms"]],
  page: [["page", "Go to page", "Shows that page"], ["folder", "Folder", "Opens it with a ◂ Back to this one"]],
};
// (KILL FX of old shows is the same button as Stop: effects and lasers)
const typeOf = (does) => (does === "fxkill" ? "stop" : (Object.entries(COVERS).find(([, ks]) => ks.some(([k]) => k === does)) || [does])[0]);
const KIND_NAME = { sfx: "Fire", fog: "Fog", laser: "Laser", arm: "ARM", go: "GO", release: "Release", cuelist: "Cue list", blackout: "BLACKOUT",
  estop: "STOP FX", fxkill: "KILL FX", fader: "Fader", xy: "XY pad", tempo: "Tempo", page: "Page", folder: "Folder", label: "Heading", several: "Several" };
const KIND_COLOUR = { flash: "#f8fafc", strobe: "#fde047", colour: null, kill: "#64748b", fx: "#a78bfa",
  custom: "#38bdf8", move: "#a78bfa", go: "#22c55e", release: "#f97316", preset: "#38bdf8", blackout: "#ef4444",
  sfx: "#f97316", fog: "#cbd5e1", laser: "#22d3ee", arm: "#ef4444", fxkill: "#ef4444",
  fader: "#38bdf8", xy: "#a78bfa", tempo: "#fde047", cuelist: "#22c55e", estop: "#ef4444" };
const FX = [["rainbow", "Rainbow"], ["colour_chase", "Colour chase"], ["alternate", "Alternate"], ["breathe", "Breathe"],
  ["pulse", "Pulse"], ["dimmer_chase", "Dimmer chase"], ["sparks", "Sparks"], ["circle", "Circle"],
  ["pan_sweep", "Sweep"], ["tilt_bounce", "Bounce"], ["figure_eight", "Figure 8"], ["fan_pan", "Open and close"],
  ["gobo_spin", "Gobo spin"], ["prism_fan", "Prism fan"], ["zoom_pulse", "Zoom pulse"], ["strobe_random", "Random strobe"]];
const MOVES = new Set(["circle", "pan_sweep", "tilt_bounce", "figure_eight", "fan_pan", "range"]);
const TYPES = [["spot", "Spots"], ["beam", "Beams"], ["wash", "Washes"], ["par", "PARs"], ["bar", "Bars"]];
const FX_TYPES = [["confetti", "Confetti"], ["co2", "CO2"], ["flame", "Flames"], ["spark", "Sparks"],
  ["sfx", "Other effects"], ["atmos", "Fog / haze"], ["laser", "Lasers"]];
const SWATCH = ["#ffffff", "#ff0000", "#ff5a00", "#ffb000", "#ffe600", "#00ff40", "#00ffcc", "#00c8ff",
  "#0033ff", "#7a00ff", "#ff00cc", "#ff3c8c"];
const TINTS = ["#38bdf8", "#22c55e", "#f59e0b", "#ef4444", "#a78bfa", "#ec4899", "#f8fafc", "#64748b"];
const SPLITS = [["", "All of them"], ["odd", "Odd"], ["even", "Even"], ["left", "Left half"], ["right", "Right half"]];
const FX_KINDS = new Set(["sfx", "fog", "laser", "arm", "fxkill"]);
// a button that can be the show's base look (Going off: its lights' colour buttons too)
const BASE_KINDS = new Set(["custom", "fx", "move", "colour", "flash", "strobe"]);
const NO_TARGET = new Set(["several", "go", "release", "preset", "blackout", "arm", "fxkill", "fader", "tempo", "cuelist", "estop", "label", "page", "folder"]);
// page tiles: a heading, a jump to a page, a folder (a page with a way back)
const PAGE_TILES = new Set(["label", "page", "folder"]);
// buttons that open in the programmer (Edit -> Open in the programmer)
const EDITABLE = new Set(["flash", "colour", "custom", "fx", "move"]);
// the lights in a pattern (2 on, 2 off...) and the order an effect runs through them
const PATTERNS = [["", "Every light"], ["1100", "2 on, 2 off"], ["0011", "2 off, 2 on"], ["100", "1 in 3"], ["1000", "1 in 4"], ["1110", "3 on, 1 off"]];
const ORDERS = [["forward", "1 → last"], ["reverse", "Last → 1"], ["centre_out", "Centre out"], ["ends_in", "Ends in"]];
const folderBack = [];
// the desk's kinds a Look is kept as
const LOOKS = new Set(["flash", "strobe", "colour", "kill", "fx", "move", "custom", "preset"]);
const ONE_SHOT = new Set(["several", "go", "release", "preset", "arm", "fxkill", "fader", "xy", "tempo", "cuelist", "estop", "label", "page", "folder"]);
// tiles that are a control, not a button (drawn live, see controlTile)
const CONTROL = new Set(["fader", "xy", "tempo", "cuelist"]);
let locked = false;
try { locked = localStorage.getItem("haze.qb.locked") === "1"; } catch { /* private window */ }
// Icons a tile can carry: 24x24 stroke paths (the engine keeps the same names).
const ICONS = {
  bolt: "M13 2 4 14h7l-1 8 9-12h-7z",
  sun: "M12 8a4 4 0 1 0 0 8 4 4 0 0 0 0-8zM12 2v2M12 20v2M4.9 4.9l1.4 1.4M17.7 17.7l1.4 1.4M2 12h2M20 12h2M4.9 19.1l1.4-1.4M17.7 6.3l1.4-1.4",
  moon: "M21 12.8A9 9 0 1 1 11.2 3a7 7 0 0 0 9.8 9.8z",
  star: "m12 2 3.1 6.3 6.9 1-5 4.9 1.2 6.8L12 17.8 5.8 21l1.2-6.8-5-4.9 6.9-1z",
  heart: "M20.8 4.6a5.5 5.5 0 0 0-7.8 0L12 5.7l-1-1.1a5.5 5.5 0 0 0-7.8 7.8l1 1.1L12 21l7.8-7.5 1-1.1a5.5 5.5 0 0 0 0-7.8z",
  fire: "M12 22c4 0 7-2.7 7-7 0-4-3-6-4-9-1 2-2 3-3.5 3.5C12 7 11 4 9 2c0 4-4 7-4 13 0 4.3 3 7 7 7z",
  snow: "M12 2v20M4.2 7l15.6 10M4.2 17 19.8 7M9 4l3 2 3-2M9 20l3-2 3 2",
  drop: "M12 2.7 6.3 8.4a8 8 0 1 0 11.4 0z",
  music: "M9 18V5l12-2v13M9 18a3 3 0 1 1-6 0 3 3 0 0 1 6 0zM21 16a3 3 0 1 1-6 0 3 3 0 0 1 6 0z",
  strobe: "M3 12h3l2-6 4 12 3-9 2 3h4",
  spin: "M21 12a9 9 0 1 1-3-6.7M21 3v6h-6",
  sparkle: "M12 3v4M12 17v4M3 12h4M17 12h4M6 6l2.5 2.5M15.5 15.5 18 18M6 18l2.5-2.5M15.5 8.5 18 6",
  eye: "M1 12s4-8 11-8 11 8 11 8-4 8-11 8-11-8-11-8zM12 9a3 3 0 1 0 0 6 3 3 0 0 0 0-6z",
  stop: "M6 6h12v12H6z",
  up: "M12 19V5M5 12l7-7 7 7",
  down: "M12 5v14M19 12l-7 7-7-7",
  play: "M7 4v16l13-8z",
  pause: "M7 4h3v16H7zM14 4h3v16h-3z",
  wave: "M2 12c2.5-5 5-5 7.5 0s5 5 7.5 0 3.5-3 5-2",
  circle: "M12 3a9 9 0 1 0 0 18 9 9 0 0 0 0-18z",
  beam: "M9 3h6l-1 4h-4zM10 7 5 21M14 7l5 14M12 7v14",
  smoke: "M4 15a4 4 0 0 1 4-4 5 5 0 0 1 9.6 1.4A3.5 3.5 0 0 1 17 19H7a3 3 0 0 1-3-4zM8 7c0-2 2-2 2-4M13 7c0-2 2-2 2-4",
  laser: "M3 12h4M7 9v6l4-3zM11 12l10-7M11 12h10M11 12l10 7",
  bulb: "M9 18h6M10 21h4M12 3a6 6 0 0 0-3.5 10.9c.6.5 1 1.2 1 2.1h5c0-.9.4-1.6 1-2.1A6 6 0 0 0 12 3z",
  palette: "M12 3a9 9 0 1 0 0 18c1.1 0 1.6-.8 1.6-1.6 0-1.3-1.2-1.6-1.2-2.8 0-1 .8-1.6 1.8-1.6H17a4 4 0 0 0 4-4c0-4.4-4-8-9-8zM7.5 11.5h.01M10 7.5h.01M15 7.5h.01",
  target: "M12 3a9 9 0 1 0 0 18 9 9 0 0 0 0-18zM12 7.5a4.5 4.5 0 1 0 0 9 4.5 4.5 0 0 0 0-9zM12 11.5v1",
  crown: "M3 8l4.5 4L12 5l4.5 7L21 8l-2 11H5z",
  diamond: "M6 3h12l4 6-10 12L2 9zM2 9h20M9 3l3 18M15 3l-3 18",
  zap: "M4 14 14 2l-2 8h8L10 22l2-8z",
  rocket: "M5 19c1-3 3-5 6-6M14.5 4.5C18 3 21 3 21 3s0 3-1.5 6.5L13 16l-5-5zM9 15l-3 6 3-1 1-3M8 11l-5 1 4-4h3",
  mic: "M12 3a3 3 0 0 0-3 3v6a3 3 0 0 0 6 0V6a3 3 0 0 0-3-3zM5 11a7 7 0 0 0 14 0M12 18v3",
  list: "M4 5h.01M4 12h.01M4 19h.01M9 5h11M9 12h11M9 19h11",
  party: "M3 21l5-14 9 9zM14 3l1 2M19 5l-2 2M21 10l-2-.5M11 4.5c1 1 1 2.5 0 3.5M16.5 9c1-1 2.5-1 3.5 0",
};
const SVGNS = "http://www.w3.org/2000/svg";
// a slider's level as a fill up its track (the --v the CSS draws), set
// whenever its value is set from the desk; a finger's moves set it here
export function faderFill(inp) {
  const lo = +inp.min || 0, hi = +inp.max || 100;
  inp.style.setProperty("--v", `${((+inp.value - lo) / ((hi - lo) || 1)) * 100}%`);
  return inp;
}
document.addEventListener("input", (e) => { if (e.target.classList && e.target.classList.contains("qfader-in")) faderFill(e.target); }, true);

function icon(name) {
  const svg = document.createElementNS(SVGNS, "svg");
  svg.setAttribute("viewBox", "0 0 24 24");
  svg.setAttribute("class", "qicon");
  const p = document.createElementNS(SVGNS, "path");
  p.setAttribute("d", ICONS[name] || "");
  svg.append(p);
  return svg;
}

// kinds that run effects, so have a speed of their own
const PACED = new Set(["fx", "move", "custom"]);
const RATES = [[0.25, "¼×"], [0.5, "½×"], [0.75, "¾×"], [1, "1×"], [1.5, "1½×"], [2, "2×"], [3, "3×"], [4, "4×"]];
const rateText = (r) => (RATES.find(([v]) => v === r) || [0, `${r}×`])[1];

// kinds whose brightness can fade in / out
const FADES = new Set(["flash", "custom", "kill"]);
// the console's own keys a button may not take
export const RESERVED = new Set(["b", "x", "a", "l", "c", "r", "o", "i", "d", "g", "f", "/", "?", " "]);

let page = 1;
// Set up on the Buttons page (its places, settings, sizes), played on every
// other: `setup` says which it is, `trying` that the page being set up is
// played for a moment to try it
let setup = false, trying = false;
let editing = false;
function setSetup(on, tryNow = false) {
  setup = on;
  trying = on && tryNow;
  const now = on && !tryNow && !locked;
  if (editing && !now) leavePanel();
  editing = now;
  document.body.classList.toggle("qb-setup", on);
  // a new page left empty isn't a page yet: back to the first
  if (!on && page > 4 && !pagesThere().has(page)) { folderBack.length = 0; page = 1; emit("qbpage", page); }
  render(true);
}
/** Set up the buttons (the Buttons page, on the page of buttons on screen). */
export function editButtons() {
  if (document.documentElement.dataset.window) { setSetup(true); return; }     // (the desktop app's window has no pages)
  import("./workspaces.js").then((m) => m.usePage("buttons"));
}
// the last button the operator pressed or opened (the copilot's "this button")
let lastTouched = null;
export const lastButton = () => lastTouched;
/** The buttons page on screen (a controller's pads play this page). */
export const currentPage = () => page;
export function setPage(p) {
  const n = Math.max(1, Math.min((quick().pages || 32), Math.round(p)));
  if (n === page) return;
  leavePanel();
  page = n;
  render(true);
  emit("qbpage", page);
}
/** A button's tile colour, as the grid draws it (a controller's pad shows it too). */
export const tileColour = (b) => b.tint || b.colour || KIND_COLOUR[b.kind] || "#94a3b8";
let lastKey = "";
// button id -> the finger (pointer) holding it; null: a key, MIDI pad or controller
const held = new Map();

const quick = () => (state.snap && state.snap.quick) || { buttons: [], active: [], names: {}, pages: 8, slots: 24 };
const deskActive = () => new Set((state.lite && state.lite.quick_active) || quick().active || []);
// What a press shows before the desk answers: a latch lights (or goes out)
// the moment it is touched, and a hold button goes dark the moment it is let
// go - not one round trip and a feed tick later.  The desk's own word takes
// over when it agrees, or after a moment if it never does (a press refused).
const shown = new Map();                  // button id -> { on, until }
const activeIds = () => {
  const act = deskActive();
  const now = performance.now();
  for (const [id, o] of [...shown]) {
    if (now > o.until || act.has(id) === o.on) { shown.delete(id); continue; }
    if (o.on) act.add(id); else act.delete(id);
  }
  return act;
};
// a press that waits for the beat, or an effect that isn't armed, is not
// shown early: the screen would claim what the rig isn't doing
function showsAtOnce(b) {
  if (!["latch", "hold"].includes(b.mode)) return false;
  if (NEEDS_ARM.has(b.kind) && !fxArmed()) return false;
  if (NO_QUANT.has(b.kind)) return true;
  return !+(b.quant != null ? b.quant : (quick().quant || 0));
}
function showNow(b, on) {
  shown.set(b.id, { on, until: performance.now() + 700 });
  const el = document.querySelector(`#qb-grid .qbtn[data-id="${CSS.escape(b.id)}"]`);
  if (el) el.classList.toggle("on", on);
}
// What a button does, played on its picture while it is on: a chase runs, a
// sweep moves (rigthumb.js).  Not for a plain flash or colour - nothing moves
// in those - nor for a tap that is over at once; and no more than a few at a
// time, so the desk stays quick.
const PLAYED = new Set(["preset", "fx", "move", "strobe", "custom"]);
const playing = new Map();                // button's element -> the end of its picture
const PLAY_MOST = 6;
const still = typeof matchMedia === "function" ? matchMedia("(prefers-reduced-motion: reduce)") : { matches: false };
function playPictures() {
  for (const [el, end] of [...playing]) if (!el.isConnected || !el.classList.contains("on")) { clearTimeout(end.wait); if (end.stop) end.stop(); playing.delete(el); }
  if (editing || still.matches) return;
  for (const el of $$("#qb-grid .qbtn.on[data-id]")) {
    if (playing.size >= PLAY_MOST) return;
    const pic = el.querySelector(".qrig > .rig-thumb");
    if (!pic || playing.has(el) || !PLAYED.has(el.dataset.kind)) continue;
    const it = {};
    it.wait = setTimeout(() => { it.stop = playThumb(pic, { button: el.dataset.id }); }, 350);
    playing.set(el, it);
  }
}
const pendingIds = () => new Set((state.lite && state.lite.quick_pending) || quick().pending || []);
// buttons that act the moment they're touched, whatever the beat setting
const NO_QUANT = new Set(["fxkill", "arm", "estop", "tempo", "fader", "xy"]);
const groups = () => (state.snap && state.snap.groups) || [];
const autoGroups = () => (state.snap && state.snap.auto_groups) || [];

// press and release are separate requests to a threaded server, and they
// go out the moment the finger moves (waiting for each answer made fast
// taps - CO2 on every beat - fall seconds behind while the screen was
// busy).  Each is numbered: the desk drops one that arrives after a later
// one, so a quick tap handled release-first can't leave a button on.
const CLIENT = Math.random().toString(36).slice(2, 10);
let pressSeq = 0;
function press(btn, down, pointer = null) {
  if (down) { held.set(btn.id, pointer); lastTouched = { id: btn.id, label: btn.label, page: btn.page, slot: btn.slot, kind: btn.kind }; } else held.delete(btn.id);
  run("quick_press", { id: btn.id, down, seq: ++pressSeq, client: CLIENT }, { silentError: false }).catch(() => {});
}
// a finger lifted anywhere lets go of the button IT held, even if the grid
// was re-drawn under it - not the others: a BLACKOUT held with one finger
// stays on when another finger taps a Flash (two fingers on a touch screen;
// it used to let go of every held button, and the whole rig came back on)
const liftFinger = (e) => {
  for (const [id, finger] of [...held]) {
    if (finger === null || finger !== e.pointerId) continue;
    const b = quick().buttons.find((x) => x.id === id);
    if (b && b.mode === "hold") press(b, false); else held.delete(id);
  }
};
window.addEventListener("pointerup", liftFinger, true);
window.addEventListener("pointercancel", liftFinger, true);

// Edit: a button whose lights aren't its row's - a Spot colour slipped into
// the row headed "COBRA 100'S".  The row's heading names a group; a button
// in that row for lights outside the group gets a warning (only in Edit).
const targetHeads = (t, everyone = ((state.snap && state.snap.patch) || []).map((x) => x.head_no)) => (t.all ? everyone
  : t.group !== undefined ? (groups().find((x) => x.n === t.group) || {}).heads
    : t.auto ? (autoGroups().find((x) => x.key === t.auto) || {}).heads : t.heads) || [];
const nameKey = (s) => String(s || "").toLowerCase().replace(/[^a-z0-9]/g, "");
function rowChecker(byslot, cols) {
  const rows = new Map();
  for (const [slot, b] of byslot) {
    if (b.kind !== "label") continue;
    const k = nameKey(b.label);
    const g = groups().find((x) => nameKey(x.name) === k) || autoGroups().find((x) => nameKey(x.name) === k);
    if (g && g.heads) rows.set(Math.floor((slot - 1) / cols), g);
  }
  if (!rows.size) return () => null;
  const everyone = ((state.snap && state.snap.patch) || []).map((x) => x.head_no);
  return (b, slot) => {
    const g = rows.get(Math.floor((slot - 1) / cols));
    const t = b.target;
    if (!g || !t || (NO_TARGET.has(b.kind) && !(b.kind === "fader" && b.control && b.control.what === "lights"))) return null;
    const heads = targetHeads(t, everyone);
    if (!heads || !heads.length) return null;          // (a light type: can't tell)
    const mine = new Set(g.heads);
    if (heads.every((n) => mine.has(n))) return null;
    const who = t.all ? "All lights" : targetText(t);
    return { text: who, title: `This button is for ${who}, but its row is headed ${g.name} - pressing it changes ${who}` };
  };
}

// "PARs · odd · hold" - what a pad does, in its corner
function targetText(t = {}) {
  let who = "All";
  if (t.group !== undefined) who = (groups().find((g) => g.n === t.group) || {}).name || `Group ${t.group}`;
  else if (t.auto) who = (autoGroups().find((g) => g.key === t.auto) || {}).name || t.auto;
  else if (t.type) who = ([...TYPES, ...FX_TYPES].find(([k]) => k === t.type) || [0, t.type])[1];
  else if (t.heads) who = `${t.heads.length} light${t.heads.length === 1 ? "" : "s"}`;
  if (t.pattern) who += ` · ${(PATTERNS.find(([k]) => k === t.pattern) || [0, t.pattern])[1]}`;
  return t.split ? `${who} · ${t.split}` : who;
}
const pageName = (p) => ((quick().names || {})[p] || `Page ${p}`);
function modeText(b) {
  if (b.kind === "page") return `→ ${pageName(b.to_page)}`;
  if (b.kind === "folder") return `▸ ${pageName(b.to_page)}`;
  if (b.kind === "label") return "";
  if (b.kind === "several") return b.steps.some((x) => x.action === "wait") ? "press again to stop it" : "tap";
  if (ONE_SHOT.has(b.kind)) return "tap";
  if (b.mode === "tap" && b.seconds) return `${b.seconds}s shot`;
  const m = b.mode === "latch" ? "on/off" : b.mode;
  return b.seconds ? `${m} · ${b.seconds}s` : m;
}

// the pages there are: ones with buttons, a name or a grid of their own
// (a page just added and named, still empty, is there too)
function pagesThere(q = quick()) {
  return new Set([...q.buttons.map((b) => b.page),
    ...Object.entries(q.names || {}).filter(([, v]) => v).map(([k]) => +k),
    ...Object.keys(q.layout || {}).map(Number)].filter((p) => p >= 1));
}
// [page, name] for every page there (1-4 always), for page choosers
export function pageChoices(q = quick()) {
  const there = pagesThere(q);
  const last = Math.max(4, ...there);
  const out = [];
  for (let p = 1; p <= last; p++) if (p <= 4 || there.has(p)) out.push([p, (q.names || {})[p] || `Page ${p}`]);
  return out;
}

function renderPages() {
  const q = quick();
  const names = q.names || {};
  const used = pagesThere(q);
  const box = $("#qb-pages");
  const pages = [];
  if (folderBack.length) {
    pages.push(h("button.qb-back", { title: `Back to ${pageName(folderBack[folderBack.length - 1])}`,
      onclick: () => { leavePanel(); page = folderBack.pop(); render(true); emit("qbpage", page); } }, "◂ Back"));
  }
  for (let p = 1; p <= (q.pages || 32); p++) {
    // pages 1-4 always; later ones once used, or the next free one when setting up
    if (p > 4 && !used.has(p) && p !== page && !(editing && p === Math.max(4, ...used) + 1)) continue;
    // the spare tab after the last page: a new page to start, not a page yet
    const spare = p > 4 && !used.has(p) && p !== page;
    pages.push(h("button" + (p === page ? ".on" : "") + (spare ? ".qb-newpage" : ""), {
      dataset: { page: p },
      title: spare ? "A new page: add a button (or drop one here); it stays once it has a button or a name"
        : editing ? "Click to open · double-click to rename" : names[p] || `Page ${p}`,
      // (Edit: a button dragged onto a page's tab moves there - wireEditDrag)
      onclick: () => { leavePanel(); folderBack.length = 0; page = p; render(true); emit("qbpage", page); },
      ondblclick: () => renamePage(p),
    }, spare ? "+" : names[p] || String(p)));
  }
  box.replaceChildren(...pages);
}

// The ⋯ beside the buttons: set them up, let go of them all, another set of
// pages, the lock
function moreMenu(anchor) {
  const q = quick();
  const now = +(q.quant || 0);
  const opts = [...$("#qb-quant").options].map((o) => [+o.value, o.textContent]);
  const playing = document.body.dataset.mode === "live";
  menu(anchor, [
    !setup && !locked && { label: "Edit these buttons", hint: "opens this page in Buttons", run: editButtons },
    setup && document.documentElement.dataset.window && { label: "Done editing", run: () => setSetup(false) },
    { label: "Release buttons", hint: "let go of every latched one", run: () => run("quick_release_all") },
    !playing && { label: "On the beat…", hint: (opts.find(([v]) => v === now) || [0, "Off"])[1],
      run: () => menu(anchor, opts.map(([v, l]) => ({ label: (v === now ? "✓ " : "  ") + l,
        run: () => run("quick_quant", { beats: v }, { toast: true }) }))) },
    "-",
    { label: `Button set: ${q.profile || "Default"}…`, hint: "another set of pages, for another kind of night", run: () => profileMenu(anchor) },
    { label: locked ? "Unlock the layout" : "Lock the layout on this device", hint: locked ? "" : "the buttons play, nothing moves",
      run: () => $("#qb-lock").click() },
  ]);
}

// Button sets: a whole set of pages per kind of show ("Default",
// "Halloween"); one is on the desk at a time
function profileMenu(anchor) {
  const q = quick();
  const cur = q.profile || "Default";
  const go = async (action, params) => {
    const r = await run(action, params, { toast: true });
    if (r.ok) { folderBack.length = 0; page = 1; render(true); emit("qbpage", page); }
  };
  const named = async (title, start = "") => {
    const n = await promptBox(title, "Name", start, { ok: "Save", placeholder: "e.g. Halloween" });
    return n && n.trim() ? n.trim() : null;
  };
  menu(anchor, [
    ...(q.profiles || ["Default"]).map((n) => ({ label: (n === cur ? "✓ " : "  ") + n,
      hint: n === cur ? "in use" : "", run: () => n !== cur && go("quick_profile_use", { name: n }) })),
    "-",
    { label: "New set (empty)…", run: async () => { const n = await named("New button set"); if (n) go("quick_profile", { new: n }); } },
    { label: "New set from these buttons…", hint: "a copy to change", run: async () => {
      const n = await named("New button set (a copy)", `${cur} copy`); if (n) go("quick_profile", { new: n, copy: true }); } },
    cur !== "Default" && { label: `Rename ${cur}…`, run: async () => {
      const n = await named(`Rename ${cur}`, cur); if (n && n !== cur) run("quick_profile", { rename: cur, to: n }, { toast: true }); } },
    cur !== "Default" && { label: `Delete ${cur}…`, danger: true, run: async () => {
      if (await confirmBox(`Delete ${cur}?`, `Its buttons and pages go with it (Undo brings them back). The desk goes back to the Default buttons.`, { ok: "Delete", danger: true }))
        go("quick_profile", { delete: cur });
    } },
  ]);
}

async function renamePage(p) {
  const names = quick().names || {};
  const name = await promptBox(`Page ${p}`, "Name (empty for a number)", names[p] || "", { ok: "Save", placeholder: "e.g. Movers" });
  if (name !== null) run("quick_page", { page: p, name });
}

// A page's grid (Edit -> Layout): buttons across, rows, row height.
function layoutOf(p) {
  const q = quick();
  return { cols: 8, rows: 3, height: "m", ...(q.layout_default || {}), ...((q.layout || {})[p] || {}) };
}
const pageSlots = (p) => { const l = layoutOf(p); return l.cols * l.rows; };
// a tile's size in grid cells: w x h (old shows: wide / tall / big)
const SIZE_WH = { wide: [2, 1], tall: [1, 2], big: [2, 2] };
const spanOf = (b) => (b.w || b.h ? [b.w || 1, b.h || 1] : SIZE_WH[b.size] || [1, 1]);

// The slots a big tile takes besides its own, or null when one of them
// is used (then it shows at normal size).  It never runs past the row's
// end or the page's last row.
function tileFit(slot, [wantW, wantH], cols, total, used) {
  const col = (slot - 1) % cols;
  const w = Math.max(1, Math.min(wantW, cols - col));
  let t = 1;
  while (t < wantH && slot + t * cols <= total) t++;
  const take = [];
  for (let r = 0; r < t; r++) for (let c = 0; c < w; c++) if (r || c) take.push(slot + r * cols + c);
  return take.some(used) ? null : { w, t, take };
}

// How a tile looks, from the button: shape, fill, text size, details,
// blinking while on, icon only (the classes are in app.css)
function lookClasses(b) {
  return [b.shape && b.shape !== "rounded" ? "qs-" + b.shape : "", b.fill && b.fill !== "outline" ? "qf-" + b.fill : "",
    b.text && b.text !== "m" ? "qt-" + b.text : "", b.plain ? "qplain" : "", b.blink ? "qblink" : "",
    b.icon_only && b.icon ? "qicononly" : ""].filter(Boolean);
}
// What the grid shows of a button (buttons.css draws by it): its kind and
// how it plays, its colour - a colour button's own, else the operator's
// tint or the colour it flashes - with ink that reads on it, and a timed
// shot's seconds.
const lum = (hex) => {
  const m = /^#?([0-9a-f]{6})$/i.exec(hex || "");
  if (!m) return 0;
  const n = parseInt(m[1], 16);
  const [r, g, b] = [n >> 16, (n >> 8) & 255, n & 255].map((v) => { v /= 255; return v <= 0.04 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4; });
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
};
function paintTile(el, b) {
  el.dataset.kind = b.kind;
  el.dataset.mode = ONE_SHOT.has(b.kind) ? "tap" : b.mode || "hold";
  const c = b.kind === "colour" ? (b.colour || "#ffffff") : (b.tint || b.colour || "");
  if (c) {
    el.style.setProperty("--c", c);
    el.style.setProperty("--ink", lum(c) > 0.3 ? "var(--lit-ink)" : "var(--text)");
  }
  el.classList.toggle("tinted", !!c && b.kind !== "colour");
  const secs = !ONE_SHOT.has(b.kind) && +b.seconds > 0 ? +b.seconds : 0;
  if (secs) { el.dataset.secs = String(secs); el.style.setProperty("--secs", `${secs}s`); }
  el.classList.add(...lookClasses(b));
  return el;
}
// fire and lasers wait for Arm FX: until then their tiles say so
const NEEDS_ARM = new Set(["sfx", "laser"]);
const fxArmed = () => !!(((state.lite && state.lite.sfx) || (state.snap && state.snap.sfx) || {}).armed);

// the tile: its name, and under it only a description the operator wrote
// (what it reaches and how it plays are in its tooltip - "1 light · hold"
// under CONFETTI FIRE read as if it were a light)
// the rig as it looks with the button on (rigthumb.js); while it is being
// set up, or with nothing for the lights in it, the drawn beams of lookpic.js
const PLAYS = new Set(["several", "preset", "fx", "move", "colour", "flash", "strobe", "custom"]);
function buttonPic(b) {
  if (!b.id || b.id === "preview" || !PLAYS.has(b.kind) || b.kill) return lookPic(b);
  return h("span.qrig", rigThumb({ button: b.id }));
}
function tileContent(b) {
  const name = b.icon_only && b.icon ? null : h("b", b.label);
  return [b.icon_only && b.icon ? null : buttonPic(b), h("span.qline", b.icon ? icon(b.icon) : null, name),
    b.plain || (b.icon_only && b.icon) || !(b.note || b.kind === "several") ? null : h("small", b.note || b.steps.filter((x) => x.action !== "wait").map(stepSays).join(", "))];
}

function render(force = false) {
  const box = $("#qb-grid");
  if (!box) return;
  const q = quick();
  const key = JSON.stringify([q.buttons, q.names, q.layout, page, editing, groups().map((g) => [g.n, g.name]),
    autoGroups().map((g) => [g.key, g.name])]);
  if (!force && key === lastKey) return;        // only redraw on a change: a click needs the same element
  lastKey = key;
  const active = activeIds();
  const byslot = new Map(q.buttons.filter((b) => b.page === page).map((b) => [b.slot, b]));
  const cells = [];
  // this page's grid: buttons past its last row are kept, not shown
  const lay = layoutOf(page), COLS = lay.cols;
  const total = COLS * lay.rows, covered = new Set(), span = new Map();
  for (const [slot] of byslot) if (slot > total) byslot.delete(slot);
  // big tiles take the empty slots next to / under them
  for (const [slot, b] of [...byslot].sort((a, c) => a[0] - c[0])) {
    const want = spanOf(b);
    if ((want[0] === 1 && want[1] === 1) || covered.has(slot)) continue;
    const fit = tileFit(slot, want, COLS, total, (x) => byslot.has(x) || covered.has(x));
    if (!fit) continue;                         // no room: stays normal size
    fit.take.forEach((x) => covered.add(x));
    span.set(slot, [fit.w, fit.t]);
  }
  // playing: the empty rows under the last button go, so the rows that
  // are used get the height (Edit shows every slot)
  let shown = total;
  if (!editing) {
    let last = 0;
    for (const [slot] of byslot) last = Math.max(last, Math.floor((slot - 1) / COLS) + (span.get(slot) || [1, 1])[1]);
    // (never fewer than two rows: two buttons don't fill the screen)
    shown = Math.min(total, Math.max(Math.min(2, lay.rows), last) * COLS);
  }
  const rowWarn = editing ? rowChecker(byslot, COLS) : () => null;
  box.style.setProperty("--qb-rows", String(Math.ceil(shown / COLS)));
  box.style.setProperty("--qb-cols", String(COLS));
  box.dataset.height = lay.height;
  const place = (el, slot) => {
    const sp = span.get(slot);
    if (!sp) return;
    el.style.gridColumn = `${(slot - 1) % COLS + 1} / span ${sp[0]}`;
    el.style.gridRow = `${Math.floor((slot - 1) / COLS) + 1} / span ${sp[1]}`;
    el.classList.add(sp[1] > 1 ? "qbig" : "qwide");
  };
  for (let slot = 1; slot <= shown; slot++) {
    if (covered.has(slot)) continue;
    const b = byslot.get(slot);
    if (!b) {
      // (playing: an empty cell is just space - no outline, nothing to read)
      const el = h("button.qbtn.empty" + (editing ? "" : ".blank"), {
        title: editing ? "Set up a button here (or drag one here)" : null, dataset: { slot },
        "aria-label": editing ? `Empty place ${slot}: set up a button` : null,
        onclick: () => { if (editing) openEditor(slot, null); },
      }, editing ? "+" : "");
      if (editing && slot === selSlot) el.classList.add("qsel");
      cells.push(el);
      continue;
    }
    if (b.kind === "label" && !editing) {
      // a heading: words on the grid, nothing to press
      const el = paintTile(h("div.qbtn.qlabel" + (b.sits === "side" ? ".qside" : ""), { title: b.label, dataset: { id: b.id, slot } }, h("b", b.label)), b);
      place(el, slot);
      cells.push(el);
      continue;
    }
    if (CONTROL.has(b.kind) && !editing) {
      const el = paintTile(controlTile(b), b);
      el.dataset.slot = slot;
      place(el, slot);
      cells.push(el);
      continue;
    }
    const el = h("button.qbtn" + (b.kind === "estop" ? ".qestop" : "") + (active.has(b.id) ? ".on" : ""), {
      title: `${b.label} · ${targetText(b.target)} · ${modeText(b)}${b.keeps ? " · " + b.keeps : ""}${editing ? " (click to set it up, drag to move - Alt: a copy - and its corner to size it; right-click: copy / paste the look)" : ""}`,
      "aria-label": b.label,
      dataset: { id: b.id, slot, ...((PLAYS.has(b.kind) || b.kind === "go") ? { peek: JSON.stringify({ button: b.id }) } : {}) },
    }, ...tileContent(b),
    NEEDS_ARM.has(b.kind) ? h("small.qarm", "Arm FX first") : null,
    b.key || b.midi !== undefined ? h("kbd.qkey", [b.key ? b.key.toUpperCase() : "", b.midi !== undefined ? `♪${b.midi}` : ""].filter(Boolean).join(" ")) : null,
    PACED.has(b.kind) ? h("span.qrate" + (b.rate || b.free ? "" : ".one"), { title: "Speed (tap to change)" },
      (b.rate ? rateText(b.rate) : "1×") + (b.free ? " ⏵" : "")) : null);
    paintTile(el, b);
    if (NEEDS_ARM.has(b.kind)) el.classList.toggle("needs-arm", !fxArmed());
    const warn = rowWarn(b, slot);
    if (warn) el.append(h("span.qwarn", { title: warn.title }, "⚠ " + warn.text));
    place(el, slot);
    if (editing) {
      if (slot === selSlot) el.classList.add("qsel");
      wireEditDrag(el, b, slot);
      // (the keyboard: Enter / Space open it)
      el.addEventListener("click", (e) => { if (e.detail === 0) openEditor(slot, b); });
      el.addEventListener("contextmenu", (e) => { e.preventDefault(); lookMenu(el, b); });
      const grip = h("span.qresize", { title: "Drag to size it: buttons across and down", "aria-hidden": "true" });
      wireResize(grip, el, b, slot);
      el.append(grip);
    } else {
      if (PACED.has(b.kind)) {
        // live speed: scroll on the tile steps through the speeds, right-click picks one
        el.addEventListener("wheel", (e) => {
          e.preventDefault();
          const cur = b.rate || 1;
          const i = RATES.findIndex(([v]) => v >= cur);
          const next = RATES[Math.max(0, Math.min(RATES.length - 1, (i < 0 ? RATES.length - 1 : i) + (e.deltaY < 0 ? 1 : -1)))][0];
          if (next !== cur) run("quick_rate", { id: b.id, rate: next });
        }, { passive: false });
        // (a finger held on it is Windows' right-click: it's a held strobe, not a menu - the badge is the speed by touch)
        el.addEventListener("contextmenu", (e) => { e.preventDefault(); if (!byTouch(e)) speedMenu(el, b); });
      }
      let finger = null;                        // the finger holding it: a second one on the same button is ignored
      let heldBefore = false;
      el.addEventListener("pointerdown", (e) => {
        if (e.button !== 0) return;             // right-click is the speed menu
        e.preventDefault();
        if (finger !== null) return;
        if (b.kind === "page" || b.kind === "folder") {
          // the screen turns the page (a folder remembers the way back)
          if (b.kind === "folder") folderBack.push(page); else folderBack.length = 0;
          if (b.release_here || (b.turn_on || []).length) run("quick_press", { id: b.id, down: true }, { silentError: true });
          setPage(b.to_page || 1);
          return;
        }
        if (PACED.has(b.kind) && e.target.closest(".qrate")) { speedMenu(el, b); return; }   // the badge: speed by touch
        grab(el, e.pointerId);
        finger = e.pointerId;
        el.classList.add("down");
        heldBefore = deskActive().has(b.id);      // (held by the timeline too: letting go leaves it on)
        if (showsAtOnce(b)) showNow(b, b.mode === "latch" ? !activeIds().has(b.id) : true);
        press(b, true, e.pointerId);
      });
      const up = (e) => {
        if (finger === null || e.pointerId !== finger) return;
        finger = null;
        el.classList.remove("down");
        if (b.mode === "hold" && held.has(b.id)) { if (showsAtOnce(b) && !heldBefore) showNow(b, false); press(b, false); }
        else held.delete(b.id);
      };
      el.addEventListener("pointerup", up);
      el.addEventListener("pointercancel", up);
      el.addEventListener("lostpointercapture", up);
    }
    cells.push(el);
  }
  if (!editing && !byslot.size) {
    // an empty page: one calm invitation, not a wall of empty boxes
    box.style.setProperty("--qb-rows", "1");
    box.replaceChildren(h("div.qb-empty",
      h("b", `Page ${page} has no buttons yet`),
      h("span.muted.small", "Flash, strobe, colour bumps, effects and faders - one tap each, live."),
      h("div.row-btns",
        h("button.btn.primary", { onclick: () => $("#qb-suggest").click() }, "Suggest buttons for this rig"),
        h("button.btn", { onclick: () => (setup ? setSetup(true) : editButtons()) }, setup ? "Back to editing" : "Make my own"))));
  } else box.replaceChildren(...cells);
  renderPages();
  $("#qb").classList.toggle("editing", editing);
  const te = $("#qb-edit");
  te.classList.toggle("on", trying);
  te.setAttribute("aria-pressed", String(trying));
  te.textContent = trying ? "Back to editing" : "Try it";
  te.hidden = locked;
  for (const id of ["#qb-layout", "#qb-pages-btn", "#qb-colrow"]) $(id).hidden = !editing;
  $("#qb-lock").classList.toggle("on", locked);
  $("#qb-lock").setAttribute("aria-pressed", String(locked));
  $("#qb-lock").title = locked ? "The layout is locked on this device: the buttons play, nothing can be moved or edited. Click to unlock"
    : "Lock the layout on this device: the buttons play, nothing can be moved or edited";
  updateControls();
  const empty = !q.buttons.some((b) => b.page === page);
  $("#qb-suggest").hidden = !empty;
  const qs = $("#qb-quant");
  if (qs && document.activeElement !== qs) qs.value = String(q.quant || 0);
}

// ---------------------------------------------------------------- control tiles
// A fader, an XY pad, the tempo and a cue list live on the page as tiles:
// drawn once, their numbers kept current from the live feed.
const snapOrLite = (k) => (state.lite && state.lite[k] !== undefined ? state.lite[k] : state.snap && state.snap[k]);
function faderValue(c, b) {
  if (c.what === "lights") return ((quick().faders || {})[b && b.id]) ?? (c.mode === "speed" ? 50 : c.mode === "strobe" ? 31 : 0);
  if (c.what === "master") return snapOrLite("master") ?? 100;
  if (c.what === "speed") return Math.round(Math.min(100, (snapOrLite("speed_master") || 1) * 50));
  if (c.what === "playback") {
    const pb = ((state.snap && state.snap.playbacks) || []).find((x) => x.n === c.n);
    return pb ? pb.level : 0;
  }
  const g = groups().find((x) => x.n === c.n);
  return g ? (g.master ?? 100) : 100;
}
// where a fader's ↺ puts it: the operator's own default, else the natural one
// (speed 1x, the masters full, a brightness fader down)
const faderHome = (c, b) => (b && b.default != null ? b.default
  : c.what === "speed" || c.mode === "speed" ? 50 : c.mode === "strobe" ? 31 : c.what === "lights" && (c.mode || "level") === "level" ? 0 : 100);
const faderText = (c, v) => c.what === "speed" || c.mode === "speed" ? `${Math.max(0.1, v / 50).toFixed(2).replace(/0$/, "")}×`
  : c.mode === "strobe" ? `${(1 + v * 0.29).toFixed(1).replace(/\.0$/, "")} Hz` : `${Math.round(v)}%`;

function controlTile(b) {
  const el = h("div.qbtn.qctl.q" + b.kind, { dataset: { id: b.id } });
  const head = h("span.qline", b.icon ? icon(b.icon) : null, h("b", b.label));
  if (b.kind === "fader") {
    const c = b.control || { what: "master" };
    const v = faderValue(c, b);
    const out = h("output.qval", faderText(c, v));
    const inp = faderFill(h("input.qfader-in", { type: "range", min: 0, max: 100, value: v, "aria-label": b.label }));
    const send = throttle((x) => run("quick_fader", { id: b.id, level: x }, { silentError: true }), 60);
    const to = (x) => { inp.value = x; faderFill(inp); out.textContent = faderText(c, x); inp.dataset.busy = "1"; send(x);
      setTimeout(() => { delete inp.dataset.busy; }, 400); };
    inp.addEventListener("input", () => { out.textContent = faderText(c, +inp.value); inp.dataset.busy = "1"; send(+inp.value); });
    inp.addEventListener("change", () => { setTimeout(() => { delete inp.dataset.busy; }, 400); });
    inp.addEventListener("dblclick", () => to(faderHome(c, b)));
    // ↺ back to its default; ◉ makes where it is now the default
    const home = h("button.qmini", { title: `Back to ${faderText(c, faderHome(c, b))} (its default) - double-click the fader does it too`,
      onclick: (e) => { e.stopPropagation(); to(faderHome(c, b)); } }, "↺");
    const pin = h("button.qmini", { title: "Make where it is now its default",
      onclick: async (e) => {
        e.stopPropagation();
        const x = +inp.value;
        const r = await run("quick_set", { page: b.page, slot: b.slot, button: { ...b, default: x } }, { silentError: true });
        if (r && r.ok !== false) toast(`${b.label}: ↺ now goes back to ${faderText(c, x)}`, "ok");
      } }, "◉");
    // the name on the value's line: a one-row tile has room for two lines, not three
    el.append(h("span.qfader-top", h("b.qfader-name", { title: b.label }, b.label), out, h("span.qminis", home, pin)), inp);
    void head;
  } else if (b.kind === "xy") {
    const dot = h("i.qxy-dot");
    const pad = h("div.qxy", dot);
    const send = throttle((pan, tilt) => run("quick_xy", { id: b.id, pan, tilt }, { silentError: true }), 70);
    let down = null;                             // the finger on the pad
    const at = (e) => {
      const r = pad.getBoundingClientRect();
      const x = Math.max(0, Math.min(1, (e.clientX - r.left) / r.width)), y = Math.max(0, Math.min(1, (e.clientY - r.top) / r.height));
      dot.style.left = x * 100 + "%";
      dot.style.top = y * 100 + "%";
      send(Math.round(x * 255), Math.round((1 - y) * 255));
    };
    pad.addEventListener("pointerdown", (e) => { if (down !== null) return; down = e.pointerId; grab(pad, e.pointerId); at(e); });
    pad.addEventListener("pointermove", (e) => { if (down === e.pointerId) at(e); });
    for (const ev of ["pointerup", "pointercancel", "lostpointercapture"]) pad.addEventListener(ev, (e) => { if (down === e.pointerId) down = null; });
    el.append(head, pad);
  } else if (b.kind === "tempo") {
    el.append(head, h("output.qval.qbpm", "–"), h("small.qsub", "tap on the beat"));
    el.addEventListener("pointerdown", (e) => { e.preventDefault(); el.classList.add("down"); press(b, true); setTimeout(() => el.classList.remove("down"), 90); });
  } else if (b.kind === "cuelist") {
    const back = h("button.chip.qback", { title: "Back a cue", onclick: (e) => { e.stopPropagation(); run("cue_back", { playback: b.playback }); } }, "◀");
    el.append(head, h("output.qval.qcue", "–"), h("small.qsub.qnext", ""), back);
    el.addEventListener("pointerdown", (e) => {
      if (e.target.closest(".qback")) return;
      e.preventDefault(); el.classList.add("down"); press(b, true); setTimeout(() => el.classList.remove("down"), 120);
    });
  }
  return el;
}

function updateControls() {
  for (const el of $$("#qb-grid .qctl")) {
    const b = quick().buttons.find((x) => x.id === el.dataset.id);
    if (!b) continue;
    if (b.kind === "fader") {
      const inp = el.querySelector(".qfader-in");
      if (inp.dataset.busy) continue;
      const v = faderValue(b.control || { what: "master" }, b);
      inp.value = v;
      faderFill(inp);
      el.querySelector(".qval").textContent = faderText(b.control || { what: "master" }, v);
    } else if (b.kind === "tempo") {
      const t = snapOrLite("tempo") || {};
      el.querySelector(".qbpm").textContent = t.bpm ? `${t.bpm.toFixed(t.bpm % 1 ? 1 : 0)} BPM` : "–";
    } else if (b.kind === "cuelist") {
      const pb = ((state.snap && state.snap.playbacks) || []).find((x) => x.n === b.playback) || { stack: [] };
      const cur = pb.index >= 0 ? pb.stack[pb.index] : null, nxt = pb.stack[(pb.index ?? -1) + 1];
      el.querySelector(".qcue").textContent = cur && pb.active ? `${cur.n} · ${cur.name}` : pb.stack.length ? "ready" : "no cues";
      el.querySelector(".qnext").textContent = nxt ? `next: ${nxt.n} · ${nxt.name}` : pb.stack.length ? "last cue" : "";
    }
  }
}

// ---------------------------------------------------------------- editor
function chips(options, value, pick, { multi = false } = {}) {
  return h("div.chip-row.qe-chips", ...options.map(([v, label, title]) => h(
    "button.chip" + ((multi ? value.includes(v) : value === v) ? ".on" : ""),
    { type: "button", title: title || null, onclick: () => pick(v) }, label)));
}
function swatches(list, value, pick, { none = null } = {}) {
  return h("div.qe-swatches",
    none ? h("button.chip" + (!value ? ".on" : ""), { type: "button", onclick: () => pick(null) }, none) : null,
    ...list.map((c) => h("button.qe-sw" + (value && value.toLowerCase() === c ? ".on" : ""), {
      type: "button", "aria-label": c, title: c, style: { background: c }, onclick: () => pick(c),
    })),
    h("input.qe-custom", { type: "color", value: value || "#ffffff", title: "Any colour",
      onchange: (e) => pick(e.target.value) }));
}
function slider(value, min, max, step, pick, unit = "%") {
  const out = h("output.qe-out", `${value}${unit}`);
  const input = h("input", { type: "range", min, max, step, value });
  input.addEventListener("input", () => { out.textContent = `${input.value}${unit}`; pick(+input.value, false); });
  return h("div.qe-slider", input, out);
}
// a field: its name over its control (a narrow panel has the width for the control)
const row = (label, ...kids) => h("div.qe-row", label ? h("div.qe-label", label) : null, h("div.qe-body", ...kids));
// a choice of a few: one row of keys, the one picked lit
function seg(options, value, pick) {
  return h("div.seg.qe-seg", { role: "radiogroup" }, ...options.map(([v, label, title]) => h("button" + (value === v ? ".on" : ""), {
    type: "button", role: "radio", "aria-checked": String(value === v), title: title || null, onclick: () => pick(v) }, label)));
}
// a choice of many: a list, in groups with headings - [[heading | null, [[value, name], ...]], ...]
function pickList(groupsOf, value, pick, label = "") {
  const box = h("select.qe-select", { "aria-label": label || null });
  for (const [heading, opts] of groupsOf) {
    if (!opts.length) continue;
    const parent = heading ? h("optgroup", { label: heading }) : box;
    for (const [v, text] of opts) {
      const o = h("option", text);
      o.qv = v;                                    // the value as it is (a number stays a number)
      if (v === value) o.selected = true;
      parent.append(o);
    }
    if (heading) box.append(parent);
  }
  // a value not in the list (a group since deleted): shown, not lost
  if (![...box.options].some((o) => o.qv === value) && value !== undefined && value !== null && value !== "") {
    const o = h("option", String(value));
    o.qv = value;
    o.selected = true;
    box.prepend(o);
  }
  box.addEventListener("change", () => pick(box.selectedOptions[0].qv));
  return box;
}
// a short name before a control on the same line ("Part", "Pattern")
const pair = (label, el) => h("div.qe-pair", h("span.qe-mini", label), el);

// What a button is: the editor shows the kind it is now and opens them all to change it
function kindPicker(s, draw, existing) {
  const cur = BUTTONS.find(([k]) => k === typeOf(s.does)) || [s.does, KIND_NAME[s.does] || "Button", "", "star"];
  if (!s.pickKind) {
    return h("button.qe-kind", { type: "button", title: "Change what this button is", onclick: () => { s.pickKind = true; draw(); } },
      icon(cur[3]), h("span.qe-kind-text", h("b", cur[1]), h("small", cur[2])), h("span.qe-kind-change", "Change"));
  }
  return h("div.qe-kinds",
    h("div.qe-kind-list", ...BUTTONS.map(([k, name, what, pic]) => h("button.qe-kind-opt" + (existing && k === cur[0] ? ".on" : "") + (k === "look" ? ".main" : ""), {
      type: "button", "aria-pressed": String(existing && k === cur[0]),
      onclick: () => {
        if (k !== typeOf(s.does)) s.does = COVERS[k] ? COVERS[k][0][0] : k;
        s.pickKind = false;
        draw();
      } }, icon(pic), h("b", name), h("small", what)))),
    existing ? h("button.link.qe-kind-keep", { type: "button", onclick: () => { s.pickKind = false; draw(); } }, `Keep it as ${cur[1]}`) : null);
}
// the effects, by what they change
const FX_GROUPS = [
  ["Colour", ["rainbow", "colour_chase", "alternate"]],
  ["Level", ["breathe", "pulse", "dimmer_chase", "sparks", "strobe_random"]],
  ["Movement", ["circle", "pan_sweep", "tilt_bounce", "figure_eight", "fan_pan"]],
  ["Beam", ["gobo_spin", "prism_fan", "zoom_pulse"]],
];
const COLOUR_NAME = { "#ffffff": "White", "#ff0000": "Red", "#ff5a00": "Orange", "#ffb000": "Amber", "#ffe600": "Yellow", "#00ff40": "Green",
  "#00ffcc": "Turquoise", "#00c8ff": "Cyan", "#0033ff": "Blue", "#7a00ff": "Purple", "#ff00cc": "Magenta", "#ff3c8c": "Pink" };
const saved = (k) => (state.snap && state.snap[k]) || [];
const fxName = (k) => {
  const named = (list, id) => (saved(list).find((x) => x.id === id) || {}).name;
  if (k.startsWith("step:")) return named("step_fx", k.slice(5)) || "Step effect";
  if (k.startsWith("move:")) return named("moves", k.slice(5)) || "Saved effect (deleted)";
  if (k.startsWith("pix:")) return "A painting";
  return k === "roam" ? "Roam" : k.startsWith("shape:") ? "Shape" : (FX.find(([x]) => x === k) || [0, k])[1];
};

/** The desk's own kind for the button being set up; null while a Look has
 *  nothing to do yet. */
function kindOf(s) {
  if (s.does !== "look") return s.does;
  if (s.from === "saved") return "preset";
  if (s.from === "stage" || s.keepMix) return "custom";
  const fx = s.fxList.length, others = (s.bright ? 1 : 0) + (s.tone ? 1 : 0) + (s.hz ? 1 : 0);
  if (fx === 1 && !others) return s.fxList[0].startsWith("move:") ? "move" : /^pix:/.test(s.fxList[0]) ? "custom" : "fx";
  if (fx || others > 2) return "custom";
  if (s.hz) return s.bright ? "custom" : "strobe";
  if (s.bright === "up") return "flash";
  if (s.bright) return s.bright === "off" && !s.tone ? "kill" : "custom";
  return s.tone ? "colour" : null;
}
/** What it is called while it has no name: what it does, in a word or three. */
function autoName(s) {
  if (s.does === "several") { const a = s.steps.find((x) => x.action !== "wait"); return a ? stepSays(a).slice(0, 24) : "Several things"; }
  if (s.does !== "look") return KIND_NAME[s.does] || "Button";
  if (s.from === "saved") return (saved("presets").find((p) => p.n === +s.preset) || {}).name || "Look";
  const tone = s.tone ? COLOUR_NAME[s.tone.toLowerCase()] || "Colour" : "";
  const bits = [tone, s.bright === "off" ? "Dark" : s.bright === "down" ? `Dim ${s.dim}%` : "", s.hz ? "Strobe" : "", ...s.fxList.map(fxName)].filter(Boolean);
  if (!bits.length || (s.bright === "up" && !s.fxList.length && !s.hz)) bits.push(s.bright === "up" ? (s.level < 100 ? `${s.level}%` : tone ? "flash" : "Flash") : "Look");
  return bits.join(" ").slice(0, 24);
}
// a new Look is a hold for a hit (bright, dark, strobe), on / off for the rest
const usualMode = (s) => (s.does === "look" ? (s.from === "build" && !s.fxList.length && (s.bright || s.hz) ? "hold" : "latch")
  : ["arm"].includes(s.does) ? "latch" : "hold");

function fromButton(b) {
  // the editor's working copy of a button
  const s = {
    does: b ? (LOOKS.has(b.kind) ? "look" : b.kind) : "look", sits: b ? b.sits || "above" : "side", label: b ? b.label : "", note: b ? b.note || "" : "", tint: b ? b.tint || null : null,
    mode: b ? b.mode : "", seconds: b && b.seconds ? b.seconds : "", exclusive: b ? b.exclusive || "" : "",
    quant: b && b.quant !== undefined ? b.quant : "",
    target: b ? { ...(b.target || { all: true }) } : { all: true },
    // a Look: where it comes from, then what its lights do
    from: b && b.kind === "preset" ? "saved" : b && (b.values || b.attrs) ? "stage" : "build",
    bright: !b ? "up" : b.kill || b.kind === "kill" ? "off" : b.dim !== undefined ? "down" : b.kind === "flash" || (b.kind === "custom" && b.level !== undefined) ? "up" : "",
    tone: b ? b.colour || null : null, level: b && b.kind !== "fog" && b.level !== undefined ? b.level : 100,
    dim: b && b.dim !== undefined ? b.dim : 30, hz: b ? b.hz || 0 : 0, keepMix: !!(b && b.kind === "custom"), was: b, followFader: !!(b && b.follow_fader), base: !!(b && b.base),
    fxList: !b ? [] : b.kind === "fx" ? [b.fx] : b.kind === "move" ? [`move:${b.move}`] : (b.fx_list || []).map((f) => f.name),
    fxParams: Object.fromEntries(!b ? [] : b.kind === "fx" ? [[b.fx, { ...(b.params || {}) }]] : (b.fx_list || []).map((f) => [f.name, { ...(f.params || {}) }])),
    values: b ? b.values || null : null, attrs: b ? b.attrs || null : null, recapture: !b,
    rate: b && b.rate ? b.rate : 1, free: !!(b && b.free), icon: b ? b.icon || "" : "",
    w: b ? spanOf(b)[0] : 1, h: b ? spanOf(b)[1] : 1, shape: (b && b.shape) || "rounded", fill: (b && b.fill) || "outline",
    text: (b && b.text) || "m", plain: !!(b && b.plain), blink: !!(b && b.blink), iconOnly: !!(b && b.icon_only),
    midi: b && b.midi !== undefined ? b.midi : "",
    fadeIn: b && b.fade_in ? b.fade_in : 0, fadeOut: b && b.fade_out ? b.fade_out : 0, key: b ? b.key || "" : "",
    playback: b ? b.playback || 1 : 1, cue: b ? b.cue || "" : "", preset: b ? b.preset || "" : "",
    fogLevel: b && b.kind === "fog" ? b.level || 100 : 100,
    control: b && b.control ? { ...b.control } : { what: "master" },
    fdefault: b && b.default != null ? b.default : null,
    toPage: b && b.to_page ? b.to_page : (page < (quick().pages || 32) ? page + 1 : 1),
    releaseHere: !!(b && b.release_here), turnOn: b && b.turn_on ? [...b.turn_on] : [],
    order: (b && b.order) || "forward", offset: { pan: 0, tilt: 0, ...((b && b.offset) || {}) },
    steps: b && b.steps ? JSON.parse(JSON.stringify(b.steps)) : [],
  };
  return s;
}

function toButton(s) {
  const kind = kindOf(s) || "flash", d = kind;
  const label = s.label.trim() || autoName(s);
  const b = { kind, label, mode: ONE_SHOT.has(d) ? (s.was && s.was.kind === d ? s.was.mode : "tap") : s.mode || usualMode(s) };
  if (s.note.trim()) b.note = s.note.trim();
  if (s.tint) b.tint = s.tint;
  if (s.w !== 1 || s.h !== 1) { b.w = s.w; b.h = s.h; }
  if (s.shape !== "rounded") b.shape = s.shape;
  if (s.fill !== "outline") b.fill = s.fill;
  if (s.text !== "m") b.text = s.text;
  if (s.plain) b.plain = true;
  if (s.blink) b.blink = true;
  if (s.iconOnly && s.icon) b.icon_only = true;
  if (PACED.has(d)) { if (s.rate !== 1) b.rate = s.rate; if (s.free) b.free = true; }
  if (s.icon) b.icon = s.icon;
  if (s.quant !== "" && !NO_QUANT.has(kind)) b.quant = +s.quant;
  if (!NO_TARGET.has(d) || (d === "fader" && s.control.what === "lights")) b.target = { ...s.target };
  if (!ONE_SHOT.has(d)) {
    if (s.seconds !== "" && +s.seconds > 0) b.seconds = +s.seconds;
    if (s.exclusive.trim()) b.exclusive = s.exclusive.trim();
  }
  if (d === "label" && s.sits === "side") b.sits = "side";
  if (s.base && BASE_KINDS.has(d)) b.base = true;
  const items = s.fxList.map((name) => ({ name, params: s.fxParams[name] || {} }));
  if (d === "flash") b.level = s.level;
  if (["flash", "strobe", "colour", "custom"].includes(d) && s.tone) b.colour = s.tone;
  if (d === "strobe") { b.hz = s.hz; b.follow_fader = s.followFader; }
  if (d === "fx") { b.fx = items[0].name; b.params = items[0].params; }
  if (d === "move") b.move = s.fxList[0].slice(5);
  if (FADES.has(d)) { if (s.fadeIn) b.fade_in = s.fadeIn; if (s.fadeOut) b.fade_out = s.fadeOut; }
  if (s.key) b.key = s.key;
  if (s.midi !== "" && s.midi !== null) b.midi = +s.midi;
  if (d === "custom") {
    if (s.bright === "up") b.level = s.level;
    // (an old mix that both lifts and holds down keeps doing both until its brightness is changed)
    else if (s.was && s.was.level !== undefined && !s.brightSet) b.level = s.was.level;
    if (s.bright === "down") b.dim = s.dim;
    if (s.bright === "off") b.kill = true;
    if (s.hz) b.hz = s.hz;
    if (items.length) b.fx_list = items;
    if (s.from === "stage") {
      if (s.recapture) b.capture = true;
      else {
        if (s.values) b.values = s.values;
        if (s.attrs) b.attrs = s.attrs;
        // (one made from the programmer still holds what it holds)
        for (const k of ["hold", "keeps", "keep"]) if (s.was && s.was[k]) b[k] = s.was[k];
      }
    }
  }
  if (d === "several") b.steps = s.steps;
  if (d === "go" || d === "release") b.playback = +s.playback || 1;
  if (d === "go" && s.cue !== "") b.cue = +s.cue;
  if (d === "preset") b.preset = +s.preset;
  if (d === "fader") b.control = s.control.what === "playback" || s.control.what === "group" ? { what: s.control.what, n: +s.control.n || 1 }
    : s.control.what === "lights" ? { what: "lights", mode: s.control.mode || "level" } : { what: s.control.what };
  if (d === "fader" && s.fdefault != null) b.default = s.fdefault;
  if (d === "cuelist") b.playback = +s.playback || 1;
  if (["sfx", "fog", "laser"].includes(d) && s.seconds !== "") b.seconds = +s.seconds;
  if (d === "fog") b.level = s.fogLevel;
  if (d === "page" || d === "folder") {
    b.to_page = +s.toPage || 1;
    if (s.releaseHere) b.release_here = true;
    const there = new Set(quick().buttons.filter((x) => x.page === b.to_page).map((x) => x.id));
    const ons = s.turnOn.filter((x) => there.has(x));
    if (ons.length) b.turn_on = ons;
  }
  if (["fx", "move", "custom"].includes(d)) {
    if (s.order !== "forward") b.order = s.order;
    if (s.offset.pan || s.offset.tilt) b.offset = { pan: +s.offset.pan || 0, tilt: +s.offset.tilt || 0 };
  }
  if (PAGE_TILES.has(d)) delete b.target;
  return b;
}

// The Look part of the editor: a live preview of the tile, then its
// colour, size, shape, fill, text, details, blinking and icon.
const SHAPES = [["rounded", "Rounded"], ["square", "Square"], ["pill", "Pill"], ["circle", "Circle"]];
const FILLS = [["outline", "Outline", "Dark with a coloured edge; fills when on"], ["solid", "Solid", "Always filled with its colour"],
  ["glow", "Glow", "A soft glow in its colour all the time"]];
const TEXTS = [["s", "S"], ["m", "M"], ["l", "L"], ["xl", "XL"]];
function lookSection(s, slot, btn, draw) {
  const lay = layoutOf(page);
  const b = { ...toButton(s), id: "preview" };
  // its picture as it will be (the desk works out the real one when it is saved)
  if (LOOKS.has(b.kind) && b.kind !== "preset") {
    const same = btn && btn.pic && s.from === "stage" && !s.recapture;
    const n = same ? 0 : Math.max(1, Math.min(9, targetHeads(s.target).length));
    b.pic = { lights: same ? btn.pic.lights : Array.from({ length: n }, () => s.tone || ""), fx: s.fxList.map((x) => (x.startsWith("move:") ? (saved("moves").find((m) => `move:${m.id}` === x) || {}).lib || "circle" : x)) };
  }
  const prev = (on) => {
    const el = paintTile(h("div.qbtn" + (on ? ".on" : ""), { "aria-hidden": "true" }, ...tileContent(b)), b);
    el.classList.add(...(s.h > 1 ? ["qbig"] : s.w > 1 ? ["qwide"] : []));
    // its shape at a size the panel has room for (two side by side)
    const cw = 64, ch = Math.min(56, { s: 48, m: 72, l: 104, xl: 140 }[lay.height] || 56);
    el.style.width = `${Math.min(s.w, 4) * cw + (Math.min(s.w, 4) - 1) * 4}px`;
    el.style.height = `${Math.min(s.h, 4) * ch + (Math.min(s.h, 4) - 1) * 4}px`;
    return el;
  };
  const used = (x) => quick().buttons.some((o) => o.page === page && o.slot === x && !(btn && o.id === btn.id));
  const fit = tileFit(slot, [s.w, s.h], lay.cols, lay.cols * lay.rows, used);
  const warn = (s.w > 1 || s.h > 1) && (!fit || fit.w < s.w || fit.t < s.h)
    ? h("span.qe-note" + (fit ? ".warn" : ""), !fit ? "The buttons in its way move over to the next free places when you save."
      : "It reaches the edge of the page: it shows as big as fits.")
    : null;
  const toggle = (k, label, title) => h("button.chip" + (s[k] ? ".on" : ""), { type: "button", title,
    "aria-pressed": String(!!s[k]), onclick: () => { s[k] = !s[k]; draw(); } }, label);
  return h("div.qe-look",
    h("div.qe-preview", h("div.qe-prev-pair", prev(false), h("span.muted.small", "off")),
      h("div.qe-prev-pair", prev(true), h("span.muted.small", "on"))),
    row("Colour", swatches(TINTS, s.tint, (c) => { s.tint = c; draw(); }, { none: "Auto" })),
    row("Size", pair("Across", seg([[1, "1"], [2, "2"], [3, "3"], [4, "4"]], s.w, (v) => { s.w = v; draw(); })),
      pair("Down", seg([[1, "1"], [2, "2"], [3, "3"], [4, "4"]], s.h, (v) => { s.h = v; draw(); })),
      warn),
    row("Shape", seg(SHAPES, s.shape, (v) => { s.shape = v; draw(); })),
    row("Fill", seg(FILLS, s.fill, (v) => { s.fill = v; draw(); })),
    row("Text", seg(TEXTS, s.text, (v) => { s.text = v; draw(); }),
      h("div.qe-line", toggle("plain", "Name only", "Hide the small line under the name (what it does, to which lights)"),
        toggle("blink", "Blink while on", "Blinks slowly while it is on, so it can't be missed"))),
    row("Icon", h("div.qe-body",
      h("div.qe-icons",
        h("button.qe-icon" + (!s.icon ? ".on" : ""), { type: "button", title: "No icon", onclick: () => { s.icon = ""; s.iconOnly = false; draw(); } }, "None"),
        ...Object.keys(ICONS).map((k) => h("button.qe-icon" + (s.icon === k ? ".on" : ""),
          { type: "button", title: k, "aria-label": k, onclick: () => { s.icon = k; draw(); } }, icon(k)))),
      s.icon ? h("div.chip-row", toggle("iconOnly", "Icon only", "Show the icon big, without the name (the name shows on hover)")) : null)));
}

// Edit: right-click a button to copy its look onto others
let lookClip = null;
const lookOf = (b) => Object.fromEntries(["tint", "shape", "fill", "text", "plain", "blink", "icon_only", "icon", "w", "h", "size"]
  .map((k) => [k, b[k] ?? null]));
function lookMenu(el, b) {
  menu(el, [
    { label: "Copy look", run: () => { lookClip = lookOf(b); toast(`Look of “${b.label}” copied`, "ok"); } },
    { label: "Paste look", disabled: !lookClip, run: () => run("quick_style", { ids: [b.id], style: lookClip }) },
    { label: "Paste look on every button of this page", disabled: !lookClip,
      run: () => run("quick_style", { page, style: lookClip }) },
  ]);
}

// + Colour row: one colour button per colour for some lights, in one radio
// group (pressing one turns the others off), side by side on this page
export function makeColourRow(heads = null) {
  const sel = heads || ((state.snap && state.snap.selected) || []);
  const s = { who: sel.length ? "sel" : (groups()[0] ? "g" + groups()[0].n : "sel"),
    colours: ["#ff0000", "#0033ff", "#00ff40", "#ffffff", "#ff00cc", "#00c8ff", "#ffb000", "#7a00ff"], name: "" };
  const body = h("div.qe");
  const draw = () => {
    body.replaceChildren(
      row("Which lights", pickList([[null, [["sel", `The selected lights (${sel.length})`]]], ["Groups", groups().map((g) => ["g" + g.n, g.name])]], s.who, (v) => { s.who = v; draw(); }, "Which lights")),
      row("Colours", h("div.chip-row", ...SWATCH.map((c) => h("button.qe-sw" + (s.colours.includes(c) ? ".on" : ""), {
        type: "button", title: c, style: { background: c }, "aria-pressed": String(s.colours.includes(c)),
        onclick: () => { s.colours = s.colours.includes(c) ? s.colours.filter((x) => x !== c) : [...s.colours, c]; draw(); } })))),
      row("One at a time", h("input.qe-tag", { type: "text", maxlength: 20, value: s.name, placeholder: "radio group name (optional)",
        oninput: (e) => { s.name = e.target.value; } })),
      h("div.qe-note", `${s.colours.length} buttons on ${pageName(page)}, side by side. Pressing one turns the others in the row off; press it again for none.`));
  };
  draw();
  const close = modal({ title: "Make a colour row", body, foot: [h("span.grow"), h("button.btn", { onclick: () => close() }, "Cancel"),
    h("button.btn.primary", { onclick: async () => {
      if (s.who === "sel" && !sel.length) { toast("Select the lights first, or pick a group", "bad"); return; }
      const r = await run("quick_colour_row", { colours: s.colours, page, name: s.name.trim(),
        ...(s.who === "sel" ? { heads: sel } : { group: +s.who.slice(1) }) }, { toast: true });
      if (r.ok) { close(); render(true); }
    } }, "Make the row")] });
}

// a small arrow for the Pages list's up / down keys
function arrow(dir) {
  const svg = document.createElementNS(SVGNS, "svg");
  svg.setAttribute("viewBox", "0 0 16 16");
  svg.setAttribute("class", "ic");
  svg.setAttribute("aria-hidden", "true");
  const pth = document.createElementNS(SVGNS, "path");
  pth.setAttribute("d", dir === "up" ? "M4 10l4-4 4 4" : "M4 6l4 4 4-4");
  svg.append(pth);
  return svg;
}

// Edit -> Pages: every page in one list - name it, open it, move it up or
// down (its buttons, grid and name go with it; go-to-page buttons, timeline
// clips and sound triggers follow), empty it, add the next one
function editPages() {
  const body = h("div.qe.pages-list");
  const draw = () => {
    const q = quick();
    const used = pagesThere(q);
    const last = Math.min(q.pages || 32, Math.max(4, page, ...used));
    const rows = [];
    for (let p = 1; p <= last; p++) {
      const n = q.buttons.filter((b) => b.page === p).length;
      const name = h("input.qe-name", { type: "text", maxlength: 16, value: (q.names || {})[p] || "", placeholder: `Page ${p}`,
        onchange: (e) => run("quick_page", { page: p, name: e.target.value.trim() }) });
      rows.push(h("div.page-row" + (p === page ? ".on" : ""),
        h("span.page-n", String(p)), name, h("small.muted", `${n} button${n === 1 ? "" : "s"}`),
        h("button.btn.small.ghost", { title: "Open this page", onclick: () => { close(); folderBack.length = 0; setPage(p); } }, "Open"),
        h("button.btn.small.ghost.icon", { title: "Move up (swap with the page above)", "aria-label": "Move up", disabled: p === 1,
          onclick: async () => { await run("quick_page", { page: p, swap: p - 1 }); if (page === p) page = p - 1; else if (page === p - 1) page = p; draw(); render(true); } }, arrow("up")),
        h("button.btn.small.ghost.icon", { title: "Move down (swap with the page below)", "aria-label": "Move down", disabled: p >= (q.pages || 32),
          onclick: async () => { await run("quick_page", { page: p, swap: p + 1 }); if (page === p) page = p + 1; else if (page === p + 1) page = p; draw(); render(true); } }, arrow("down")),
        // any page that is there can go; an empty one without asking
        h("button.btn.small.ghost.danger", { title: "Delete this page's buttons, name and grid (Undo brings them back)", disabled: !used.has(p),
          onclick: async () => {
            if (n && !(await confirmBox("Delete page", `Delete the ${n} button(s) on ${pageName(p)}? Undo brings them back.`, { ok: "Delete", danger: true }))) return;
            await run("quick_page", { page: p, delete: true }); draw(); render(true);
          } }, "Delete")));
    }
    const empty = [...used].filter((p) => p > 1 && !q.buttons.some((b) => b.page === p)).length;
    body.replaceChildren(
      empty ? h("div.pages-tidy", h("span.muted.small", `${empty} page${empty === 1 ? " has" : "s have"} no buttons.`),
        h("button.btn.small", { onclick: async () => { await run("quick_page", { tidy: true }, { toast: true }); if (!quick().buttons.some((b) => b.page === page)) page = 1; draw(); render(true); } },
          `Remove the empty page${empty === 1 ? "" : "s"}`)) : null,
      ...rows,
      last < (q.pages || 32) ? h("button.btn.small", { onclick: async () => {
        const name = await promptBox("New page", "Name", "", { ok: "Add", placeholder: "e.g. Show" });
        if (name === null || name === undefined) return;
        await run("quick_page", { page: last + 1, name: name.trim() || "" });
        page = last + 1; render(true); draw();
      } }, "+ Add a page") : null,
      h("p.qe-note", "A heading tile names a row; a Go to page or Folder tile jumps between pages and can turn the old page's buttons off on the way."));
  };
  draw();
  const close = modal({ title: "Pages", body, wide: true, foot: [h("span.grow"), h("button.btn.primary", { onclick: () => close() }, "Done")] });
}

// Edit -> Layout: this page's grid
function editLayout() {
  const cur = layoutOf(page);
  const s = { ...cur, all: false };
  const body = h("div.qe");
  const q = quick();
  const draw = () => {
    const maxRows = Math.floor((q.slots || 144) / s.cols);
    if (s.rows > maxRows) s.rows = maxRows;
    const past = q.buttons.filter((b) => b.page === page && b.slot > s.cols * s.rows).length;
    body.replaceChildren(
      row("Buttons across", seg([4, 5, 6, 8, 10, 12].map((n) => [n, String(n)]), s.cols, (v) => { s.cols = v; draw(); })),
      row("Rows", seg(Array.from({ length: Math.min(12, maxRows) }, (_, i) => [i + 1, String(i + 1)]), s.rows, (v) => { s.rows = v; draw(); })),
      row("Row height", seg([["s", "Small"], ["m", "Medium"], ["l", "Large"], ["xl", "Extra large"],
        ["fit", "Fill", "The rows share the space there is (a full screen gets tall buttons)"]], s.height, (v) => { s.height = v; draw(); }),
        h("span.qe-note", "In Live the page always fits the screen; this is the height in Program's dock.")),
      row("", h("label.check", h("input", { type: "checkbox", checked: s.all, onchange: (e) => { s.all = e.target.checked; } }), h("span", "The same grid on every page"))),
      h("div.qe-note", `${s.cols * s.rows} buttons on the page. Fewer across = bigger buttons. Buttons keep their numbers and flow into the new grid in order.`),
      past ? h("div.qe-note.warn", `${past} button(s) past the last row are kept but not shown - add a row to see them.`) : null);
  };
  draw();
  const close = modal({
    title: `Layout of page ${(q.names || {})[page] || page}`,
    body,
    foot: [h("span.grow"), h("button.btn", { onclick: () => close() }, "Cancel"),
      h("button.btn.primary", { onclick: async () => {
        const r = await run("quick_layout", { page, cols: s.cols, rows: s.rows, height: s.height, all_pages: s.all });
        if (r.ok) close();
      } }, "Save")],
  });
}

// ---------------------------------------------------------- the Edit page
// The page stays on screen while it is set up: a button's settings open in
// a panel beside the grid (anywhere else, in a window of their own); a
// button is dragged to another place or onto a page's tab (Alt: a copy),
// and its corner dragged to size it.  Works with a finger as with a mouse.
let panel = null;                      // the settings open beside the page: {close, dirty, title}
let selSlot = 0;                       // the place they are for (lit on the grid)
function dockPanel({ title, body, foot, dirty = () => false }) {
  const box = $("#qb-inspector");
  if (!box) return modal({ title, body, foot, wide: true });
  const me = { title, dirty, close: () => {
    if (panel !== me) return;
    panel = null;
    selSlot = 0;
    box.hidden = true;
    box.replaceChildren();
    $$("#qb-grid .qsel").forEach((x) => x.classList.remove("qsel"));
  } };
  box.replaceChildren(
    h("div.qb-inspector-head", h("h2", title),
      h("button.icon-x", { type: "button", "aria-label": "Close", title: "Close (nothing is saved)", onclick: () => me.close() }, "×")),
    h("div.qb-inspector-body", body),
    h("div.qb-inspector-foot", ...foot.filter(Boolean)));
  box.hidden = false;
  panel = me;
  return me.close;
}
// another page, Done, Live / Program: the settings beside the page close
// (what wasn't saved is said, not kept)
/** A new button of a kind, its settings open (the command box). */
export async function newButton(does) {
  await import("./workspaces.js").then((m) => m.usePage("buttons"));
  const taken = new Set(quick().buttons.filter((b) => b.page === page).map((b) => b.slot));
  let slot = 1;
  while (taken.has(slot)) slot++;
  openEditor(slot, null, does);
}
function leavePanel() {
  if (!panel) return;
  const p = panel;
  if (p.dirty()) toast(`${p.title}: closed without saving`);
  p.close();
}
async function openEditor(slot, b, does = "") {
  if (panel && panel.dirty() && !(await confirmBox("Not saved", `Leave ${panel.title} without saving its changes?`, { ok: "Leave it" }))) return;
  if (panel) panel.close();
  selSlot = slot;
  $$("#qb-grid [data-slot]").forEach((x) => x.classList.toggle("qsel", +x.dataset.slot === slot));
  editButton(slot, b, does);
}

// a button dragged to another place, or onto a page's tab; a press without
// moving opens its settings
function wireEditDrag(el, b, slot) {
  let start = null, ghost = null, over = null;
  el.addEventListener("pointerdown", (e) => {
    if (e.button !== 0 || e.target.closest(".qresize")) return;
    e.preventDefault();
    start = { x: e.clientX, y: e.clientY, id: e.pointerId, dx: 0, dy: 0 };
    grab(el, e.pointerId);
  });
  el.addEventListener("pointermove", (e) => {
    if (!start || e.pointerId !== start.id) return;
    if (!ghost) {
      if (Math.hypot(e.clientX - start.x, e.clientY - start.y) < 6) return;
      const r = el.getBoundingClientRect();
      ghost = el.cloneNode(true);
      ghost.classList.add("qb-ghost");
      ghost.classList.remove("qsel");
      Object.assign(ghost.style, { width: `${r.width}px`, height: `${r.height}px` });
      start.dx = start.x - r.left;
      start.dy = start.y - r.top;
      document.body.append(ghost);
    }
    ghost.style.left = `${e.clientX - start.dx}px`;
    ghost.style.top = `${e.clientY - start.dy}px`;
    const under = document.elementFromPoint(e.clientX, e.clientY);
    const t = under && (under.closest("#qb-grid [data-slot]") || under.closest("#qb-pages button[data-page]"));
    const target = t === el ? null : t;
    if (target !== over) {
      if (over) over.classList.remove("drop");
      over = target;
      if (over) over.classList.add("drop");
    }
  });
  const end = async (e, cancelled) => {
    if (!start || e.pointerId !== start.id) return;
    const dragged = !!ghost, t = over;
    if (ghost) ghost.remove();
    if (over) over.classList.remove("drop");
    ghost = null; over = null; start = null;
    if (cancelled) return;
    if (!dragged) { openEditor(slot, b); return; }
    if (!t) return;
    leavePanel();
    if (t.dataset.page) {
      const p = +t.dataset.page;
      if (p === page) return;
      const r = await run("quick_move", { page, slot, to_page: p, to_slot: "free", copy: e.altKey });
      if (r.ok) toast(`${e.altKey ? "Copied" : "Moved"} to ${pageName(p)}`, "ok");
      return;
    }
    const to = +t.dataset.slot;
    if (to && to !== slot) run("quick_move", { page, slot, to_page: page, to_slot: to, copy: e.altKey });
  };
  el.addEventListener("pointerup", (e) => end(e, false));
  el.addEventListener("pointercancel", (e) => end(e, true));
}

// its corner dragged: how many places across and down (1 to 4); the
// buttons in the way move over to the next free places, as from its settings
function wireResize(grip, el, b, slot) {
  grip.addEventListener("pointerdown", (e) => {
    if (e.button !== 0) return;
    e.preventDefault();
    e.stopPropagation();
    grab(grip, e.pointerId);
    const grid = $("#qb-grid"), cs = getComputedStyle(grid);
    const gap = parseFloat(cs.columnGap) || 4;
    const lay = layoutOf(page);
    const gr = grid.getBoundingClientRect();
    const cellW = (gr.width - parseFloat(cs.paddingLeft) - parseFloat(cs.paddingRight) - gap * (lay.cols - 1)) / lay.cols;
    const r0 = el.getBoundingClientRect();
    // the size it shows at (a big one with no room shows as one place)
    const [w0, h0] = el.style.gridColumn ? spanOf(b) : [1, 1];
    const cellH = (r0.height - gap * (h0 - 1)) / h0;
    const maxW = Math.min(4, lay.cols - (slot - 1) % lay.cols);
    const maxH = Math.min(4, lay.rows - Math.floor((slot - 1) / lay.cols));
    const body = grid.parentElement, br = body.getBoundingClientRect();
    const box = h("div.qb-sizing");
    body.append(box);
    let w = w0, hh = h0;
    const draw = () => Object.assign(box.style, { left: `${r0.left - br.left}px`, top: `${r0.top - br.top}px`,
      width: `${w * cellW + (w - 1) * gap}px`, height: `${hh * cellH + (hh - 1) * gap}px` });
    draw();
    const move = (ev) => {
      w = Math.max(1, Math.min(maxW, Math.round((ev.clientX - r0.left + gap) / (cellW + gap))));
      hh = Math.max(1, Math.min(maxH, Math.round((ev.clientY - r0.top + gap) / (cellH + gap))));
      draw();
    };
    const up = async () => {
      grip.removeEventListener("pointermove", move);
      grip.removeEventListener("pointerup", up);
      grip.removeEventListener("pointercancel", up);
      box.remove();
      if (w === w0 && hh === h0) return;
      leavePanel();
      const { capture, ...keep } = b;
      void capture;
      const r = await run("quick_set", { page, slot, button: { ...keep, w, h: hh } });
      if (r.ok && (r.moved || []).length) toast(`${r.moved.length} button(s) moved over to make room`);
    };
    grip.addEventListener("pointermove", move);
    grip.addEventListener("pointerup", up);
    grip.addEventListener("pointercancel", up);
  });
}

// What a Look does to its lights, each part "leave it" until you say so:
// brightness, colour, strobe, then up to four effects with their own knobs.
function lookRows(s, draw, btn, kind) {
  const out = [];
  if (s.from === "stage") {
    const n = s.values ? Object.keys(s.values).length : 0;
    out.push(row("From the stage", h("div.qe-note",
      s.recapture || !btn ? "Takes what these lights show in the programmer (colour, position, gobo…) and the effects running on them when you press Save."
        : `Holds ${n} light${n === 1 ? "" : "s"}${s.fxList.length ? ` and ${s.fxList.map(fxName).join(", ")}` : ""}.`,
      btn && s.values ? h("button.chip" + (s.recapture ? ".on" : ""), { type: "button",
        onclick: () => { s.recapture = !s.recapture; draw(); } }, s.recapture ? "Taken again on Save" : "Take it again now") : null)));
  }
  const setBright = (v) => { s.bright = v; s.brightSet = true; draw(); };
  out.push(row("Brightness", seg([["", "Leave it"], ["up", "Bring up", "At least this bright, whatever else they do"],
    ["down", "Hold down", "Never brighter than this"], ["off", "Dark", "These lights off"]], s.bright, setBright),
    s.bright === "up" ? slider(s.level, 5, 100, 5, (v) => { s.level = v; }) : s.bright === "down" ? slider(s.dim, 0, 100, 5, (v) => { s.dim = v; }) : null));
  out.push(row("Colour", swatches(SWATCH, s.tone, (v) => { s.tone = v; draw(); }, { none: "Leave it" })));
  out.push(row("Strobe", chips([[0, "None"], [2, "Slow"], [5, "Medium"], [10, "Fast"], [18, "Very fast"], [30, "Fastest"]], s.hz, (v) => { s.hz = v; draw(); }),
    s.hz ? slider(s.hz, 1, 30, 0.5, (v) => { s.hz = v; }, " Hz") : null,
    kind === "strobe" ? pair("Speed from", seg([[false, "Set above"], [true, "The strobe-speed fader", "The speed of a strobe-speed fader on these lights (a group's own strobe)"]], s.followFader, (v) => { s.followFader = v; draw(); })) : null,
    s.hz ? h("span.qe-note", "On each light's own strobe channel when it has one; a light without one is switched by the desk, 20 a second at most. "
      + "The newest strobe on a light sets its speed.") : null));
  if (s.from === "stage" && (s.recapture || !btn)) return out;
  // the effects: each with its own knobs, one more while there are fewer than four
  const steps = saved("step_fx"), mv = saved("moves");
  const free = (list) => list.filter(([k]) => !s.fxList.includes(k));
  const all = [["Your moves", mv.map((m) => [`move:${m.id}`, m.name])], ...FX_GROUPS.map(([g, ks]) => [g, ks.map((k) => [k, fxName(k)])]),
    ["Your step effects", steps.map((f) => [`step:${f.id}`, f.name])]];
  s.fxList.forEach((name, i) => {
    const params = s.fxParams[name] || (s.fxParams[name] = {});
    out.push(row(i ? null : "Effects", h("section.qe-fx",
      h("div.qe-fx-head", pickList([[null, [[name, fxName(name)]]], ...all.map(([g, ks]) => [g, free(ks)])], name, (v) => {
        s.fxList[i] = v;
        draw();
      }, "Effect"), h("button.icon-x", { type: "button", "aria-label": `Take ${fxName(name)} off`, title: `Take ${fxName(name)} off`,
        onclick: () => { s.fxList.splice(i, 1); draw(); } }, "×")),
      ...fxKnobs(name, params, draw))));
  });
  if (s.fxList.length < 4) {
    out.push(row(s.fxList.length ? null : "Effects", pickList([[null, [["", s.fxList.length ? "+ Another effect…" : "None: pick one to add it"]]], ...all.map(([g, ks]) => [g, free(ks)])], "",
      (v) => { if (v) { s.fxList.push(v); draw(); } }, "Add an effect")));
  }
  if (s.fxList.length || (s.from === "stage" && s.fxList.length)) {
    out.push(row("Order", pickList([[null, ORDERS]], s.order, (v) => { s.order = v; draw(); }, "Order"),
      h("span.qe-note", "Which way the effect runs through the lights (a chase, a wave).")));
    if (s.fxList.some((x) => MOVES.has(x) || /^(move|shape):|^roam$/.test(x))) {
      out.push(row("Pan offset", slider(s.offset.pan, -180, 180, 5, (v) => { s.offset.pan = v; }, "°")));
      out.push(row("Tilt offset", slider(s.offset.tilt, -90, 90, 5, (v) => { s.offset.tilt = v; }, "°"),
        h("span.qe-note", "Moves the whole movement by these degrees (each light's own travel).")));
    }
  }
  return out;
}
/** One effect's knobs on a button. */
function fxKnobs(name, p, draw) {
  if (name.startsWith("move:")) return [h("span.qe-note", "As you saved it: change the move on Program and this button follows.")];
  if (name === "roam" || /^(shape|pix):/.test(name)) {
    return [h("span.qe-note", `Made on the Effects tab${name === "roam" ? `, over ${(p.zones || []).length} zone(s)` : ""}${p.beats ? `, a round per ${p.beats} beat(s)` : ""}. To change it, set it up again there, then Save… → As a button.`)];
  }
  if (name.startsWith("step:")) {
    return [pair("On the beat", pickList([[null, [[0, "Its own times"], [1, "A round a beat"], [2, "A round in 2 beats"], [4, "A round a bar"], [8, "A round in 2 bars"]]]],
      p.beats ?? 0, (v) => { if (v) p.beats = v; else delete p.beats; draw(); }, "On the beat"))];
  }
  if (MOVES.has(name)) {
    const secs = p.speed ? Math.round(1 / p.speed) : 8;
    return [pair("Size", seg([[10, "Small"], [20, "Medium"], [40, "Large"]], p.size ?? 20, (v) => { p.size = v; draw(); })),
      pair("Direction", seg([[1, "Clockwise"], [-1, "Counter-clockwise"]], p.direction ?? 1, (v) => { p.direction = v; draw(); })),
      pair("Arc", seg([[90, "90°"], [180, "180°"], [270, "270°"], [360, "Full"]], p.arc ?? 360, (v) => { p.arc = v; draw(); })),
      pair("Speed", slider(secs, 2, 30, 1, (v) => { p.speed = +(1 / v).toFixed(4); }, " s per turn"))];
  }
  return [pair("Speed", slider(p.speed ?? 1, 0.1, 4, 0.1, (v) => { p.speed = v; }, "×"))];
}

// The button editor in three tabs - what it does, how it looks, how it
// plays - so nothing needs scrolling: each tab fits the screen.
let qeTab = "does";
function editButton(slot, btn, does = "") {
  if (btn) lastTouched = { id: btn.id, label: btn.label, page: btn.page, slot: btn.slot, kind: btn.kind, editing: true };
  const s = fromButton(btn);
  if (does) s.does = does;
  const body = h("div.qe");
  const tabsBar = h("div.seg.qe-tabs", { role: "tablist" });
  const selected = (state.snap && state.snap.selected) || [];
  const tags = [...new Set(quick().buttons.map((b) => b.exclusive).filter(Boolean))];

  const draw = () => {
    const isLook = s.does === "look", d = kindOf(s) || "flash", type = typeOf(s.does);
    const fxKind = FX_KINDS.has(d);
    const t = s.target;
    const tv = t.group !== undefined ? "g" + t.group : t.auto ? "a" + t.auto : t.type ? "t" + t.type : t.heads ? "sel" : "all";
    const setT = (v) => {
      const split = s.target.split;
      s.target = v === "all" ? { all: true } : v === "sel" ? { heads: [...selected] }
        : v[0] === "g" ? { group: +v.slice(1) } : v[0] === "a" ? { auto: v.slice(1) } : { type: v.slice(1) };
      if (split) s.target.split = split;
      draw();
    };
    const look = [
      lookSection(s, slot, btn, draw),
      btn ? row("Page", pickList([[null, pageChoices()]], s.toPageOf || page, (v) => { s.toPageOf = v; draw(); }, "Page"),
        h("span.qe-note", "Pick another page and Save: the button moves there (in Edit you can also drag it onto a page's tab).")) : null,
    ];
    const kids = [
      row("It is a", kindPicker(s, draw, !!btn)),
      // the kinds with a few forms: which one
      COVERS[type] && !isLook ? row(type === "stop" ? "Stops" : type === "special" ? "Which" : "It does",
        // (Laser: with a laser in the rig, or on a button that is one)
        seg(COVERS[type].filter(([k]) => k !== "laser" || s.does === k || hasLaser()).map(([k, l, t]) => [k, l, t]), s.does === "fxkill" ? "estop" : s.does, (v) => { s.does = v; if (!btn) s.mode = ""; draw(); }),
        h("span.qe-note", (COVERS[type].find(([k]) => k === (s.does === "fxkill" ? "estop" : s.does)) || [])[2])) : null,
      row("Name", h("input.qe-name", { type: "text", value: s.label, maxlength: 24, placeholder: autoName(s),
        oninput: (e) => { s.label = e.target.value; body.querySelectorAll(".qe-preview .qline b").forEach((x) => { x.textContent = s.label || autoName(s); }); } })),
      row("Description", h("input.qe-name", { type: "text", value: s.note, maxlength: 40, placeholder: "optional - shown under the name",
        oninput: (e) => { s.note = e.target.value; } })),
    ];
    if (isLook) {
      kids.push(row("The look", seg([["build", "Set it here", "Brightness, colour, strobe and effects, below"],
        ["stage", "What's on now", "What these lights do on stage now: colours, positions, effects"],
        ["saved", "A saved look", "One of the looks on Program, Saved"]], s.from, (v) => {
        s.from = v;
        if (v === "stage" && !btn) { s.bright = ""; s.recapture = true; }
        if (v === "build" && !s.bright && !s.tone && !s.hz && !s.fxList.length) s.bright = "up";
        draw();
      })));
      if (s.from === "saved") {
        const presets = saved("presets");
        if (!presets.some((p) => p.n === +s.preset) && presets.length && !btn) s.preset = presets[0].n;
        kids.push(row("Which look", presets.length ? pickList([[null, presets.map((p) => [p.n, p.name])]], +s.preset, (v) => { s.preset = v; draw(); }, "Which look")
          : h("div.qe-note", "No looks yet - save one with Save… → As a look.")));
      }
    }
    if (!NO_TARGET.has(d) || (d === "fader" && s.control.what === "lights")) {
      const mine = t.heads && tv === "sel" ? `${t.heads.length} chosen light${t.heads.length === 1 ? "" : "s"}` : `The selected lights (${selected.length})`;
      const who = fxKind
        ? [[null, [["all", "All effects"], ["sel", mine]]], ["Kinds", FX_TYPES.filter(([k]) => k !== "laser" || tv === "tlaser" || hasLaser()).map(([k, l]) => ["t" + k, l])]]
        : [[null, [["all", "All lights"], ["sel", mine]]], ["Groups", groups().map((g) => ["g" + g.n, g.name])],
          ["Kinds of light", autoGroups().map((g) => ["a" + g.key, `${g.name} (${g.heads.length})`])]];
      kids.push(row(fxKind ? "Which effects" : "Which lights", pickList(who, tv, setT, "Which lights"),
        fxKind ? null : pair("Which of them", seg(SPLITS.map(([k, l]) => [k, k ? l : "All"]), t.split || "",
          (v) => { if (v) s.target.split = v; else delete s.target.split; draw(); })),
        fxKind ? null : pair("Pattern", pickList([[null, PATTERNS]], t.pattern || "",
          (v) => { if (v) s.target.pattern = v; else delete s.target.pattern; draw(); }, "Pattern"))));
    }
    if (d === "page" || d === "folder") {
      const n = Math.max(8, ...quick().buttons.map((x) => x.page), page + 1);
      kids.push(row(d === "folder" ? "Opens" : "Goes to", pickList([[null, Array.from({ length: Math.min(n, quick().pages || 32) }, (_, i) => [i + 1, pageName(i + 1)])]],
        +s.toPage, (v) => { s.toPage = v; draw(); }, "Page"),
      h("div.qe-note", d === "folder" ? "Pressed, it opens that page with a ◂ Back to this one. Name and order pages with Pages… in Edit."
        : "Pressed, it shows that page. Name and order pages with Pages… in Edit.")));
      // on the way there: this page's buttons off (the preshow), some of the
      // next page's on (the show's start)
      kids.push(row("On the way", h("div.chip-row", h("button.chip" + (s.releaseHere ? ".on" : ""), { type: "button",
        title: "Every button that is on, on this page, turns off when this is pressed (e.g. the preshow looks)",
        onclick: () => { s.releaseHere = !s.releaseHere; draw(); } }, `Turn off what's on on ${pageName(page)}`))));
      const there = quick().buttons.filter((x) => x.page === +s.toPage && !ONE_SHOT.has(x.kind) && x.kind !== "label");
      kids.push(row("And turn on", there.length
        ? chips(there.map((x) => [x.id, x.label]), s.turnOn, (v) => {
          s.turnOn = s.turnOn.includes(v) ? s.turnOn.filter((x) => x !== v) : [...s.turnOn, v].slice(0, 8);
          draw();
        }, { multi: true })
        : h("div.qe-note", `${pageName(+s.toPage)} has no on / off buttons yet.`)));
    }
    if (d === "label") {
      kids.push(row("Sits", seg([["side", "Beside its row", "Spot 260 | Red | Blue | UV - the name at the start of the row"],
        ["above", "Above its row", "A small heading above a row of buttons"]], s.sits, (v) => { s.sits = v; draw(); })));
      kids.push(h("div.qe-note", "Only its name shows; pressing it does nothing."));
    }
    if (isLook && s.from !== "saved") kids.push(...lookRows(s, draw, btn, d));
    if (d === "fader") {
      const c = s.control;
      kids.push(row("Moves", pickList([[null, [["master", "The grand master"], ["speed", "The Speed master"], ["playback", "A playback"], ["group", "A group master"],
        ["lights", "Some lights"]]]], c.what,
        (v) => { s.control = { what: v, n: v === "group" ? (groups()[0] || { n: 1 }).n : 1, mode: "level" }; draw(); }, "Moves"),
        c.what === "lights" ? h("span.qe-note", "These lights' own fader: pick them under Which lights.") : null));
      if (c.what === "lights") {
        const IS = [["level", "Their brightness", "Up from dark: the lights at the fader's level (over what else they do)"],
          ["master", "A master", "A share of whatever they are doing, like the grand master for these lights"],
          ["speed", "Effect speed", "How fast their effects and moves run: the middle is as set, up to twice as fast, down to a tenth"],
          ["strobe", "Strobe speed", "How fast a strobe on them flashes (a Strobe button, the desk strobe): 1 to 30 a second - on the light's own strobe; a light without one stops at 20"]];
        kids.push(row("Fader is", pickList([[null, IS.map(([k, l]) => [k, l])]], c.mode || "level", (v) => { c.mode = v; draw(); }, "Fader is"),
          h("span.qe-note", (IS.find(([k]) => k === (c.mode || "level")) || IS[0])[2])));
      }
      kids.push(row("Default", slider(s.fdefault ?? faderHome(c), 0, 100, 1, (v) => { s.fdefault = v; }),
        h("span.qe-note", "Where its ↺ puts it back (or move the fader there and press its ◉).")));
      if (c.what === "playback") kids.push(row("Cue list", pickList([[null, ((state.snap && state.snap.playbacks) || []).slice(0, 10).map((pb) => [pb.n, `${pb.n}  ${pb.name || "Playback " + pb.n}`])]], c.n, (v) => { c.n = v; draw(); }, "Cue list")));
      if (c.what === "group") kids.push(row("Group", groups().length ? pickList([[null, groups().map((g) => [g.n, g.name])]], c.n, (v) => { c.n = v; draw(); }, "Group")
        : h("div.qe-note", "No groups yet - make one from a selection (Group).")));
    }
    if (d === "several") kids.push(row("One after the other", stepEditor(s.steps, { self: btn ? btn.id : "" })));
    if (d === "cuelist") kids.push(row("Cue list", pickList([[null, ((state.snap && state.snap.playbacks) || []).slice(0, 10).map((pb) => [pb.n, `${pb.n}  ${pb.name || "Playback " + pb.n}`])]], s.playback, (v) => { s.playback = v; draw(); }, "Cue list")));
    if (BASE_KINDS.has(d)) {
      kids.push(row("Going off", seg([[false, "Only itself"], [true, "Its colour buttons too",
        "A base look (the show's default): turning it off also turns off the colour buttons on its lights"]], s.base,
      (v) => { s.base = v; draw(); })));
    }
    if (d === "go" || d === "release") {
      const pbs = (state.snap && state.snap.playbacks) || [];
      kids.push(row("Cue list", pickList([[null, [...Array(10)].map((_, i) => { const pb = pbs.find((x) => x.n === i + 1) || {}; return [i + 1, `${i + 1}  ${pb.name || "Cue list " + (i + 1)}`]; })]], +s.playback,
        (v) => { s.playback = v; draw(); }, "Cue list")));
      if (d === "go") kids.push(row("Cue", h("input.qe-num", { type: "number", min: 1, value: s.cue, placeholder: "next",
        oninput: (e) => { s.cue = e.target.value; } })));
    }
    if (d === "fog") kids.push(row("Output", slider(s.fogLevel, 5, 100, 5, (v) => { s.fogLevel = v; })));
    if (PACED.has(d) && (s.fxList.length || s.from === "stage")) {
      kids.push(row("Button speed", h("div.qe-line", pickList([[null, RATES]], s.rate, (v) => { s.rate = v; draw(); }, "Button speed"),
        h("label.check", h("input", { type: "checkbox", checked: !!s.free, onchange: (e) => { s.free = e.target.checked; } }),
          h("span", { title: "Ignore the Speed master: this button keeps its own speed" }, "Its own speed"))),
        h("span.qe-note", "Multiplies its effects' speed. Live: scroll on the tile, or right-click it.")));
    }
    if (FADES.has(d) && (s.bright || s.from === "stage")) {
      const fades = [[0, "None"], [0.5, "0.5 s"], [1, "1 s"], [2, "2 s"], [5, "5 s"]];
      kids.push(row("Fade in", seg(fades, s.fadeIn, (v) => { s.fadeIn = v; draw(); })));
      kids.push(row("Fade out", seg(fades, s.fadeOut, (v) => { s.fadeOut = v; draw(); })));
    }
    const taken = quick().buttons.filter((x) => x.key && !(btn && x.id === btn.id)).map((x) => x.key);
    const keyIn = h("input.qe-num.qe-key", { type: "text", maxlength: 1, value: s.key, placeholder: "none",
      oninput: (e) => {
        const k = e.target.value.toLowerCase();
        s.key = k && /^[a-z0-9]$/.test(k) && !RESERVED.has(k) ? k : "";
        e.target.value = s.key;
        keyNote.textContent = k && !s.key ? `“${k}” is one of the console's own keys` : s.key && taken.includes(s.key)
          ? `“${s.key}” is already on another button (both will play)` : "Press the key to play this button (hold keys hold it).";
      } });
    const keyNote = h("span.qe-note", "A letter or digit on the keyboard that plays this button.");
    const playFrom = kids.length;                    // from here: how it plays
    if (shortcutsOn()) kids.push(row("Keyboard key", h("div.chip-row", keyIn, keyNote)));     // (off for now - shortcuts.js)
    const midiIn = h("input.qe-num.qe-key", { type: "number", min: 0, max: 127, value: s.midi, placeholder: "—",
      oninput: (e) => { const v = e.target.value; s.midi = v === "" ? "" : Math.max(0, Math.min(127, Math.round(+v))); } });
    const midiNote = h("span.qe-note", "A pad or key on a MIDI controller. Press Learn, then hit the pad.");
    const learn = h("button.chip", { onclick: () => learnMidi(learn, midiIn, midiNote, (n) => { s.midi = n; }) }, "Learn");
    kids.push(row("MIDI note", h("div.chip-row", midiIn, learn, midiNote)));
    if (!NO_QUANT.has(d)) {
      kids.push(row("Timing", pickList([[null, [["", "Like the page (On the beat)"], [0, "Straight away"], [1, "On the next beat"], [4, "On the next bar"], [32, "On the next phrase"]]]],
        s.quant, (v) => { s.quant = v; draw(); }, "Timing"),
      h("span.qe-note", "When a press takes effect: straight away, or held until the next beat, bar or phrase of the tempo so a strobe hit or a GO lands in time. Like the page: the buttons page's On the beat setting.")));
    }
    // behaviour
    if (!ONE_SHOT.has(d)) {
      const modes = [["hold", "Hold", "On while pressed"], ["latch", "On / off", "Press on, press again off"],
        ["tap", "Timed shot", "One press runs it for the seconds below"]];
      kids.push(row("Press", seg(modes, s.mode || usualMode(s), (v) => {
        s.mode = v;
        if (v === "tap" && s.seconds === "") s.seconds = fxKind ? 1 : 2;
        draw();
      })));
      const secs = s.seconds === "" ? "" : +s.seconds;
      const SECS = [["", (s.mode || usualMode(s)) === "tap" ? "Choose…" : "Never"], [1, "1 second"], [3, "3 seconds"], [10, "10 seconds"], [30, "30 seconds"], [60, "1 minute"]];
      kids.push(row((s.mode || usualMode(s)) === "tap" ? "Runs for" : "Turn off after", h("div.qe-line",
        pickList([[null, SECS.some(([v]) => v === secs) ? SECS : [...SECS, [secs, `${secs} seconds`]]]], secs, (v) => { s.seconds = v; draw(); }, "Seconds"),
        pair("or", h("input.qe-num", { type: "number", min: 0.1, max: 3600, step: 0.1, value: s.seconds, placeholder: "seconds", "aria-label": "Seconds",
          oninput: (e) => { s.seconds = e.target.value; } })))));
      if (!fxKind) {
        kids.push(row("One at a time with",
          pickList([[null, [["", "No - it plays alongside the others"]]], ["Its radio group", tags.map((x) => [x, x])]],
            tags.includes(s.exclusive) || !s.exclusive ? s.exclusive : "", (v) => { s.exclusive = v; draw(); }, "Radio group"),
          h("input.qe-tag", { type: "text", maxlength: 20, value: tags.includes(s.exclusive) ? "" : s.exclusive,
            placeholder: "or a new radio group, e.g. colours", "aria-label": "A new radio group", oninput: (e) => { s.exclusive = e.target.value; } }),
          h("div.qe-note", "Buttons in the same radio group switch each other off - one colour, one movement at a time.")));
      }
    }
    if (s.pickKind) qeTab = "does";
    const tabs = { does: s.pickKind ? kids.slice(0, 1) : kids.slice(0, playFrom), look, play: kids.slice(playFrom) };
    tabsBar.replaceChildren(...[["does", "What it does"], ["look", "How it looks"], ["play", "How it plays"]].map(([k, l]) =>
      h("button" + (qeTab === k ? ".on" : ""), { role: "tab", "aria-selected": String(qeTab === k), onclick: () => { qeTab = k; draw(); } }, l)));
    body.replaceChildren(tabsBar, h("div.qe-tab", ...tabs[qeTab].filter(Boolean)));
  };
  qeTab = "does";
  s.pickKind = !btn && !does;
  draw();
  const was = JSON.stringify(toButton(s));

  const save = async (toSlot = slot) => {
    const lacks = s.does === "several" ? stepsMissing(s.steps) : "";
    if (lacks) { toast(lacks, "bad"); return false; }
    if (!kindOf(s)) { toast("Say what it does first: a brightness, a colour, a strobe or an effect", "bad"); return false; }
    const r = await run("quick_set", { page, slot: toSlot, button: toButton(s) });
    // another page picked: it moves there (the first free place)
    if (r.ok && s.toPageOf && s.toPageOf !== page) {
      const m = await run("quick_move", { page, slot: toSlot, to_page: s.toPageOf, to_slot: "free" });
      if (m.ok) toast(`Moved to ${(quick().names || {})[s.toPageOf] || `page ${s.toPageOf}`}`, "ok");
    }
    return r.ok;
  };
  const close = (editing ? dockPanel : modal)({
    title: btn ? `${btn.label || "Button"} (${(quick().names || {})[page] || page}.${slot})` : `New button (${(quick().names || {})[page] || page}.${slot})`,
    wide: true,
    body,
    dirty: () => JSON.stringify(toButton(s)) !== was,
    foot: [
      btn ? h("button.btn.danger", { onclick: async () => { await run("quick_set", { page, slot, clear: true }); close(); } }, "Clear") : null,
      btn ? h("button.btn", { title: "Copy this button to the next empty slot", onclick: async () => {
        const taken = new Set(quick().buttons.filter((b) => b.page === page).map((b) => b.slot));
        let to = 1;
        while (taken.has(to) && to <= pageSlots(page)) to++;
        if (to > pageSlots(page)) { toast("This page is full", "bad"); return; }
        await run("quick_move", { page, slot, to_slot: to, copy: true });
        close();
      } }, "Duplicate") : null,
      btn && EDITABLE.has(btn.kind) ? h("button.btn", { title: "Its lights and values go into the programmer: change them on stage, then press Update button there",
        onclick: async () => {
          const r = await run("quick_edit", { id: btn.id }, { toast: true });
          if (!r.ok) return;
          close();
          if (document.documentElement.dataset.window) setSetup(false);
          emit("openprogrammer");
        } }, "Open in the programmer") : null,
      btn ? tryIt(btn, save) : null,
      h("span.grow"),
      h("button.btn", { onclick: () => close() }, "Cancel"),
      h("button.btn.primary", { onclick: async () => { if (await save()) close(); } }, "Save"),
    ],
  });
}

// Try it: held, the button plays on the rig with what is set in the editor
// now (saved first), and stops when let go - see it before closing
function tryIt(btn, save) {
  let down = false;
  const el = h("button.btn.qe-try", { title: "Hold to try it on the rig (it saves first)" }, "▶ Try it (hold)");
  el.addEventListener("pointerdown", async (e) => {
    e.preventDefault();
    if (down) return;
    down = true;
    grab(el, e.pointerId);
    if (!(await save())) { down = false; return; }
    if (down) run("quick_press", { id: btn.id, down: true }, { silentError: true });
  });
  const up = () => {
    if (!down) return;
    down = false;
    run("quick_press", { id: btn.id, down: false }, { silentError: true });
  };
  el.addEventListener("pointerup", up);
  el.addEventListener("pointercancel", up);
  return el;
}

function speedMenu(el, b) {
  menu(el, [...RATES.map(([v, t]) => ({ label: `${t} speed${(b.rate || 1) === v ? " ✓" : ""}`,
    run: () => run("quick_rate", { id: b.id, rate: v }) })), "-",
  { label: b.free ? "Follow the Speed master" : "Own speed (ignore the Speed master)",
    run: () => run("quick_rate", { id: b.id, free: !b.free }) }]);
}

// MIDI learn: wait up to 10 s for a note, from the desk's MIDI input or
// from a controller on this device (browser MIDI).
async function midiStatus() {
  const d = await post("/api/console/midi", {});
  return (d.result && d.result.midi) || d.midi || {};
}
export async function learnMidi(btn, input, note, set, kind = "note") {
  const last = kind === "cc" ? "last_cc" : "last_note";
  const st = await midiStatus().catch(() => ({}));
  const desk = st.enabled && st.open;
  if (!desk && !webMidiOn() && webMidiSupported()) await setWebMidi(true);   // a controller on this device
  if (!desk && !webMidiOn()) {
    note.textContent = st.enabled ? `${st.error || "No MIDI device found"} - plug one in, then pick it in Settings.`
      : "MIDI is off on this desk (MIDI_ENABLED in .env), and this browser has no MIDI.";
    note.classList.add("warn");
    return;
  }
  const since = (st[last] && st[last].at) || 0;
  let heard = null;
  const off = kind === "cc" ? onCC((ev) => { heard = ev; }) : onNote((ev) => { if (ev.on) heard = ev; });
  btn.textContent = kind === "cc" ? "Move a fader…" : "Hit a pad…";
  btn.classList.add("on");
  const end = Date.now() + 10000;
  while (Date.now() < end && btn.isConnected && !heard) {
    await new Promise((r) => setTimeout(r, 250));
    if (desk && !heard) {
      const cur = await midiStatus().catch(() => ({}));
      if (cur[last] && cur[last].at > since) heard = cur[last];
    }
  }
  off();
  if (heard) {
    set(heard.number);
    input.value = heard.number;
    note.textContent = `${kind === "cc" ? "CC" : "Note"} ${heard.number} (channel ${heard.channel})`;
    note.classList.remove("warn");
  } else if (!desk && !webMidiInputs().length) {
    note.textContent = "No MIDI controller found on this device.";
    note.classList.add("warn");
  }
  btn.textContent = "Learn";
  btn.classList.remove("on");
}

// A button's keyboard key: press plays it, and for a hold button letting
// go of the key lets go of it.  Runs before the console's own keys.
function keyTarget(e) {
  if (!shortcutsOn()) return [];                // (off for now - shortcuts.js)
  if (e.ctrlKey || e.metaKey || e.altKey || editing) return [];
  const t = e.target;
  if (t && (t.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(t.tagName))) return [];
  if (document.querySelector(".modal-scrim")) return [];
  const k = (e.key || "").toLowerCase();
  if (k.length !== 1) return [];
  return quick().buttons.filter((b) => b.key === k);
}

export function initQuickButtons() {
  const box = $("#qb");
  if (!box) return;
  // a controller on this device plays the buttons given its notes
  onNote((ev) => {
    if (editing) return;
    for (const b of quick().buttons.filter((x) => x.midi === ev.number)) {
      if (ev.on) press(b, true);
      else if (b.mode === "hold") press(b, false);
      else held.delete(b.id);
    }
  });
  const down = new Set();
  document.addEventListener("keydown", (e) => {
    const hits = keyTarget(e);
    if (!hits.length) return;
    e.preventDefault();
    e.stopImmediatePropagation();
    if (e.repeat || down.has(e.key.toLowerCase())) return;
    down.add(e.key.toLowerCase());
    for (const b of hits) press(b, true);
  }, true);
  document.addEventListener("keyup", (e) => {
    const k = (e.key || "").toLowerCase();
    if (!down.has(k)) return;
    down.delete(k);
    for (const b of quick().buttons.filter((x) => x.key === k)) {
      if (b.mode === "hold") press(b, false); else held.delete(b.id);
    }
  }, true);
  // Try it: play the page being set up, then back
  $("#qb-edit").addEventListener("click", async () => {
    if (panel && panel.dirty() && !(await confirmBox("Not saved", `Leave ${panel.title} without saving its changes?`, { ok: "Leave it" }))) return;
    if (panel) panel.close();
    setSetup(true, !trying);
  });
  on("page", (f) => { if (f.edit !== setup || trying) setSetup(f.edit); });
  $("#qb-layout").addEventListener("click", editLayout);
  $("#qb-pages-btn").addEventListener("click", editPages);
  $("#qb-more").addEventListener("click", (e) => moreMenu(e.currentTarget));
  $("#qb-colrow").addEventListener("click", () => makeColourRow());
  $("#qb-lock").addEventListener("click", () => {
    locked = !locked;
    try { localStorage.setItem("haze.qb.locked", locked ? "1" : "0"); } catch { /* private window */ }
    toast(locked ? "Layout locked on this device - buttons play, nothing can be moved or edited" : "Layout unlocked", "ok");
    setSetup(setup);
  });
  $("#qb-suggest").addEventListener("click", async () => {
    if (!patch().length) { toast("Add some lights first"); return; }
    const fxOnly = patch().length && patch().every((x) => (x.map || []).some((r) => r.startsWith("fx_") || r.startsWith("laser_") || r === "fog"));
    await run(fxOnly ? "quick_fx_defaults" : "quick_defaults", { page }, { toast: true });
  });
  // Live: the desk on the whole monitor (the browser's full screen; Esc leaves)
  const full = $("#qb-full");
  full.addEventListener("click", () => {
    if (document.fullscreenElement) document.exitFullscreen().catch(() => {});
    else if (document.documentElement.requestFullscreen) document.documentElement.requestFullscreen().catch(() => {});
  });
  document.addEventListener("fullscreenchange", () => {
    const on = !!document.fullscreenElement;
    full.classList.toggle("on", on);
    full.title = on ? "Leave full screen (Esc)" : "The desk on the whole monitor (Esc to leave)";
  });
  $("#qb-quant").addEventListener("change", (e) => run("quick_quant", { beats: +e.target.value }, { toast: true }));
  on("snapshot", () => render());
  on("lite", () => {
    const active = activeIds();
    const waiting = pendingIds();
    const armed = fxArmed();
    $$("#qb-grid .qbtn[data-id]").forEach((el) => {
      el.classList.toggle("on", active.has(el.dataset.id));
      el.classList.toggle("pending", waiting.has(el.dataset.id));     // waiting for its beat
      if (NEEDS_ARM.has(el.dataset.kind)) el.classList.toggle("needs-arm", !armed);
    });
    updateControls();
    playPictures();
  });
  // a held button must never stay stuck on if the window loses focus
  window.addEventListener("blur", () => {
    for (const [id] of [...held]) {
      const b = quick().buttons.find((x) => x.id === id);
      if (b && b.mode === "hold") press(b, false);
    }
  });
  render(true);
}
