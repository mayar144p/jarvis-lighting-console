// What a button can be: the kinds, their colours, signs and words, and the keys
// the desk keeps for itself.

import { state } from "../core/store.js";
import { stepSays } from "../play/steplist.js";
import { spanOf } from "./qbface.js";
import { page, quick } from "./quickbuttons.js";

// What a button is, as the editor offers it: ten kinds.  "look" is every
// button that does something to lights: the desk keeps it as the simplest of
// its own kinds that does it (kindOf below), so buttons from old shows open
// here as what they are.
export const BUTTONS = [
  ["look", "Look", "Pick the lights, then what they do: brightness, colour, strobe, effects", "bulb"],
  ["several", "Several things", "One press does them one after the other: buttons, a cue, a wait, a command", "list"],
  ["cues", "Cue list", "GO, release, or a tile showing the cue now and next", "play"],
  ["special", "Special effect", "Confetti, CO2, flames, sparks, fog, and the ARM key", "fire"],
  ["stop", "Stop", "Everything dark while held, or every effect and laser stopped", "stop"],
  ["fader", "Fader", "The master, a cue list, a group, or some lights' brightness or speed", "up"],
  ["xy", "XY pad", "Drag to point lights", "target"],
  ["tempo", "Tempo", "Shows the BPM and the beat; tap it on the beat", "music"],
  ["page", "Page", "Opens another page of buttons, or a folder with a way back", "diamond"],
  ["label", "Title or text", "A title over some buttons, a name beside a row, or a note", "list"],
];

// which of the desk's kinds each one covers, the first one to start with
export const COVERS = {
  look: [["look"], ["preset"]],
  cues: [["go", "GO", "The next cue, or one you choose"], ["release", "Release", "Lets the cue list go"], ["cuelist", "Now and next", "Shows the cue now and next; tap = GO"]],
  special: [["sfx", "Fire", "Confetti, CO2, flames, sparks (needs Arm FX)"], ["fog", "Fog", "Fog or haze"], ["laser", "Laser", "Laser output (needs Arm FX)"], ["arm", "ARM", "Arms fire and lasers"]],
  stop: [["blackout", "Everything dark", "The whole rig off while held"], ["estop", "Effects and lasers", "Stops every special effect and laser at once, and disarms"]],
  page: [["page", "Go to page", "Shows that page"], ["folder", "Folder", "Opens it with a ◂ Back to this one"]],
};

// (KILL FX of old shows is the same button as Stop: effects and lasers)
export const typeOf = (does) => (does === "fxkill" ? "stop" : (Object.entries(COVERS).find(([, ks]) => ks.some(([k]) => k === does)) || [does])[0]);

export const KIND_NAME = { sfx: "Fire", fog: "Fog", laser: "Laser", arm: "ARM", go: "GO", release: "Release", cuelist: "Cue list", blackout: "BLACKOUT",
  estop: "STOP FX", fxkill: "KILL FX", fader: "Fader", xy: "XY pad", tempo: "Tempo", page: "Page", folder: "Folder", label: "Text", several: "Several" };

const KIND_COLOUR = { flash: "#f8fafc", strobe: "#fde047", colour: null, kill: "#64748b", fx: "#a78bfa",
  custom: "#38bdf8", move: "#a78bfa", go: "#22c55e", release: "#f97316", preset: "#38bdf8", blackout: "#ef4444",
  sfx: "#f97316", fog: "#cbd5e1", laser: "#22d3ee", arm: "#ef4444", fxkill: "#ef4444",
  fader: "#38bdf8", xy: "#a78bfa", tempo: "#fde047", cuelist: "#22c55e", estop: "#ef4444" };

const FX = [["rainbow", "Rainbow"], ["colour_chase", "Colour chase"], ["alternate", "Alternate"], ["breathe", "Breathe"],
  ["pulse", "Pulse"], ["dimmer_chase", "Dimmer chase"], ["sparks", "Sparks"], ["circle", "Circle"],
  ["pan_sweep", "Sweep"], ["tilt_bounce", "Bounce"], ["figure_eight", "Figure 8"], ["fan_pan", "Open and close"],
  ["gobo_spin", "Gobo spin"], ["prism_fan", "Prism fan"], ["zoom_pulse", "Zoom pulse"], ["strobe_random", "Random strobe"]];

export const MOVES = new Set(["circle", "pan_sweep", "tilt_bounce", "figure_eight", "fan_pan", "range"]);

export const TYPES = [["spot", "Spots"], ["beam", "Beams"], ["wash", "Washes"], ["par", "PARs"], ["bar", "Bars"]];

export const FX_TYPES = [["confetti", "Confetti"], ["co2", "CO2"], ["flame", "Flames"], ["spark", "Sparks"],
  ["sfx", "Other effects"], ["atmos", "Fog / haze"], ["laser", "Lasers"]];

export const SWATCH = ["#ffffff", "#ff0000", "#ff5a00", "#ffb000", "#ffe600", "#00ff40", "#00ffcc", "#00c8ff",
  "#0033ff", "#7a00ff", "#ff00cc", "#ff3c8c"];

export const TINTS = ["#ef4444", "#f97316", "#f59e0b", "#facc15", "#84cc16", "#22c55e", "#14b8a6", "#22d3ee", "#38bdf8", "#3b82f6", "#6366f1", "#a78bfa", "#d946ef", "#ec4899", "#f8fafc", "#64748b"];

export const SPLITS = [["", "All of them"], ["odd", "Odd"], ["even", "Even"], ["left", "Left"], ["right", "Right"]];

export const FX_KINDS = new Set(["sfx", "fog", "laser", "arm", "fxkill"]);

// a button that can be the show's base look (Going off: its lights' colour buttons too)
export const BASE_KINDS = new Set(["custom", "fx", "move", "colour", "flash", "strobe"]);

export const NO_TARGET = new Set(["several", "go", "release", "preset", "blackout", "arm", "fxkill", "fader", "tempo", "cuelist", "estop", "label", "page", "folder"]);

// page tiles: a heading, a jump to a page, a folder (a page with a way back)
export const PAGE_TILES = new Set(["label", "page", "folder"]);

// buttons whose lights and values can be changed on stage (a button -> Edit in Program)
export const EDITABLE = new Set(["flash", "colour", "custom", "fx", "move"]);

// the lights in a pattern (2 on, 2 off...) and the order an effect runs through them
export const PATTERNS = [["", "Every light"], ["1100", "2 on, 2 off"], ["0011", "2 off, 2 on"], ["100", "1 in 3"], ["1000", "1 in 4"], ["1110", "3 on, 1 off"]];

export const ORDERS = [["forward", "1 → last"], ["reverse", "Last → 1"], ["centre_out", "Centre out"], ["ends_in", "Ends in"]];

// the desk's kinds a Look is kept as
const LOOKS = new Set(["flash", "strobe", "colour", "kill", "fx", "move", "custom", "preset"]);

export const ONE_SHOT = new Set(["several", "go", "release", "preset", "arm", "fxkill", "fader", "xy", "tempo", "cuelist", "estop", "label", "page", "folder"]);

// tiles that are a control, not a button (drawn live, see controlTile)
export const CONTROL = new Set(["fader", "xy", "tempo", "cuelist"]);

// Icons a tile can carry: 24x24 stroke paths (the engine keeps the same names).
export const ICONS = {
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

// What a button without lights to show has on its face instead of a picture.
const FACES = {
  dark: "M9 18h6M10 21h4M8 4.5A6 6 0 0 1 16.6 12M14.5 14.6c-.1.4 0 .9 0 1.4h-5c0-.9-.4-1.6-1-2.1A6 6 0 0 1 6.2 7.8M3 3l18 18",
  halt: "M8 3h8l5 5v8l-5 5H8l-5-5V8zM9 9l6 6M15 9l-6 6",
  letgo: "M12 14V4M8 8l4-4 4 4M5 19h14",
  key: "M7.5 11a4 4 0 1 0 0 8 4 4 0 0 0 0-8zM10.5 12 19 3.5M15.5 7l3 3",
  into: "M5 12h13M12 6l6 6-6 6",
  folder: "M3 18V6h6l2 2.5h10V18z",
};

export const FACE_OF = { kill: "dark", blackout: "dark", estop: "halt", fxkill: "halt", release: "letgo", arm: "key", sfx: "fire", fog: "smoke",
  laser: "laser", go: "play", page: "into", folder: "folder", several: "list", preset: "bulb" };

export const SVGNS = "http://www.w3.org/2000/svg";

export function icon(name) {
  const svg = document.createElementNS(SVGNS, "svg");
  svg.setAttribute("viewBox", "0 0 24 24");
  svg.setAttribute("class", "qicon");
  const p = document.createElementNS(SVGNS, "path");
  p.setAttribute("d", ICONS[name] || FACES[name] || "");
  svg.append(p);
  return svg;
}

// kinds that run effects, so have a speed of their own
export const PACED = new Set(["fx", "move", "custom"]);

// kinds whose brightness can fade in / out
export const FADES = new Set(["flash", "custom", "kill"]);

// the console's own keys a button may not take
export const RESERVED = new Set(["b", "x", "a", "l", "c", "r", "o", "i", "d", "g", "f", "/", "?", " "]);

/** A button's tile colour, as the grid draws it (a controller's pad shows it too). */
export const tileColour = (b) => b.tint || b.colour || KIND_COLOUR[b.kind] || "#94a3b8";

// the effects, by what they change
export const FX_GROUPS = [
  ["Colour", ["rainbow", "colour_chase", "alternate"]],
  ["Level", ["breathe", "pulse", "dimmer_chase", "sparks", "strobe_random"]],
  ["Movement", ["circle", "pan_sweep", "tilt_bounce", "figure_eight", "fan_pan"]],
  ["Beam", ["gobo_spin", "prism_fan", "zoom_pulse"]],
];

const COLOUR_NAME = { "#ffffff": "White", "#ff0000": "Red", "#ff5a00": "Orange", "#ffb000": "Amber", "#ffe600": "Yellow", "#00ff40": "Green",
  "#00ffcc": "Turquoise", "#00c8ff": "Cyan", "#0033ff": "Blue", "#7a00ff": "Purple", "#ff00cc": "Magenta", "#ff3c8c": "Pink" };

export const saved = (k) => (state.snap && state.snap[k]) || [];

export const fxName = (k) => {
  const named = (list, id) => (saved(list).find((x) => x.id === id) || {}).name;
  if (k.startsWith("step:")) return named("step_fx", k.slice(5)) || "Step effect";
  if (k.startsWith("move:")) return named("moves", k.slice(5)) || "Saved effect (deleted)";
  if (k.startsWith("pix:")) return "A painting";
  return k === "roam" ? "Roam" : k.startsWith("shape:") ? "Shape" : (FX.find(([x]) => x === k) || [0, k])[1];
};

/** The desk's own kind for the button being set up; null while a Look has
 *  nothing to do yet. */
export function kindOf(s) {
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
export function autoName(s) {
  if (s.does === "several") { const a = s.steps.find((x) => x.action !== "wait"); return a ? stepSays(a).slice(0, 24) : "Several things"; }
  if (s.does !== "look") return KIND_NAME[s.does] || "Button";
  if (s.from === "saved") return (saved("presets").find((p) => p.n === +s.preset) || {}).name || "Look";
  const tone = s.tone ? COLOUR_NAME[s.tone.toLowerCase()] || "Colour" : "";
  const bits = [tone, s.bright === "off" ? "Dark" : s.bright === "down" ? `Dim ${s.dim}%` : "", s.hz ? "Strobe" : "", ...s.fxList.map(fxName)].filter(Boolean);
  if (!bits.length || (s.bright === "up" && !s.fxList.length && !s.hz)) bits.push(s.bright === "up" ? (s.level < 100 ? `${s.level}%` : tone ? "flash" : "Flash") : "Look");
  return bits.join(" ").slice(0, 24);
}

// a new Look is a hold for a hit (bright, dark, strobe), on / off for the rest
export const usualMode = (s) => (s.does === "look" ? (s.from === "build" && !s.fxList.length && (s.bright || s.hz) ? "hold" : "latch")
  : ["arm"].includes(s.does) ? "latch" : "hold");

export function fromButton(b) {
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
