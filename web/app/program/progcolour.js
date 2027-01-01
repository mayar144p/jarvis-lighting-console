// The Colour tab: the lights' own colour channels, white by its warmth, the colour
// wheel, and the picker.

import { run } from "../core/actions.js";
import { patch, selectionHeads, state } from "../core/store.js";
import { $, $$, confirmBox, h, pressNow, throttle, toast } from "../core/ui.js";
import { litPic } from "../core/winparts.js";
import { createPicker, hexToRgb, rgbToHex } from "./picker.js";
import { attrState, loadAttributes, whitesOnly } from "./progbeam.js";
import { capabilities, hasSel, progValue, sel } from "./programmer.js";

const SWATCHES = [
  ["Red", "#ff2a1f"], ["Orange", "#ff7a00"], ["Amber", "#ffb000"], ["Yellow", "#ffe600"],
  ["Green", "#1aff4a"], ["Cyan", "#00e5ff"], ["Blue", "#1f4bff"], ["Congo", "#5b2bff"],
  ["UV", "#8f00ff"], ["Magenta", "#ff00d4"], ["Pink", "#ff0080"], ["Light pink", "#ff5fa2"], ["Lavender", "#b69cff"],
];

const WHITES = [["Warm", "#ffd9a8"], ["Neutral", "#fff1dc"], ["White", "#ffffff"], ["Cool", "#e6f0ff"], ["Half white", "#808080"]];

export let picker = null;

// What the selection can physically do, so a PAR is never offered a
// pan/tilt pad and a white strobe never a colour wheel.
export const COLOUR_ROLES = ["red", "green", "blue", "white", "amber", "uv", "cyan", "magenta", "yellow", "lime", "wheel", "cto"];

export const LED_ROLES = new Set(["red", "green", "blue", "white", "amber", "uv", "lime"]);

// -------------------------------------------------------------- colour
export const sendColour = throttle((hex) => run("set_colour", { hex }), 70);

function currentHex() {
  const r = progValue("red"), g = progValue("green"), b = progValue("blue");
  if (!r.length && !g.length && !b.length) {
    // (a light with cyan, magenta and yellow flags: the colour they leave)
    const cmy = ["cyan", "magenta", "yellow"].map(progValue);
    return cmy.every((v) => !v.length) ? null : rgbToHex(...cmy.map((v) => 255 - (v[0] || 0)));
  }
  return rgbToHex(r[0] || 0, g[0] || 0, b[0] || 0);
}

// An RGBW / RGBA / UV light's extra LEDs, each its own slider: a picked
// colour stays pure (no white mixed in), and white, amber or UV go on top
// only when you ask for them.
const EXTRA = [["white", "White", "#f5f5f0"], ["amber", "Amber", "#ffb000"], ["uv", "UV", "#8b5cf6"], ["lime", "Lime", "#b5ff4d"]];

const OWN = [["red", "Red", "#ff3b30"], ["green", "Green", "#34c759"], ["blue", "Blue", "#3b6cff"],
  ["cyan", "Cyan", "#22d3ee"], ["magenta", "Magenta", "#e83e8c"], ["yellow", "Yellow", "#ffd60a"], ...EXTRA];

// the colours a light that can't mix everything CAN make: each emitter
// alone, and red / green / blue in pairs (red + green is yellow)
const MAKES = [["Red", { red: 255 }], ["Green", { green: 255 }], ["Blue", { blue: 255 }],
  ["Yellow", { red: 255, green: 255 }], ["Magenta", { red: 255, blue: 255 }], ["Cyan", { green: 255, blue: 255 }],
  ["White", { white: 255 }], ["Amber", { amber: 255 }], ["UV", { uv: 255 }], ["Lime", { lime: 255 }]];

const MAKE_HEX = { Red: "#ff3b30", Green: "#34c759", Blue: "#3b6cff", Yellow: "#ffd60a", Magenta: "#e83e8c", Cyan: "#22d3ee",
  White: "#f5f5f0", Amber: "#ffb000", UV: "#8b5cf6", Lime: "#b5ff4d" };

let extraKey = "";

let extraHeld = 0;

function renderColourExtra() {
  const box = $("#colour-extra");
  const heads = selectionHeads();
  const roles = new Set(heads.flatMap((x) => x.map || []));
  const mixes = capabilities().mixing;
  // a light that mixes any colour: its extra emitters on top of the picker;
  // one that can't: every colour channel it has, each its own slider
  const list = mixes ? EXTRA.filter(([r]) => roles.has(r)) : hasSel() ? OWN.filter(([r]) => roles.has(r)) : [];
  const vals = ((state.snap && state.snap.programmer) || {}).values || {};
  const cur = (r) => {
    const v = heads.map((x) => (vals[x.head_no] || {})[r]).filter((x) => x !== undefined);
    return v.length ? Math.max(...v) : 0;
  };
  const key = JSON.stringify([list.map(([r]) => [r, cur(r)]), heads.map((x) => x.head_no)]);
  if (key === extraKey || Date.now() < extraHeld) return;
  extraKey = key;
  // the heading over them: White (white on top, and the temperature), or what they are
  const head = $("#white-h");
  if (head) {
    head.textContent = !mixes && hasSel() ? "Its colour channels" : "White";
  }
  box.replaceChildren(...(list.length ? list.map(([role, label, tint]) => {
    const input = h("input", { type: "range", min: 0, max: 255, value: cur(role) });
    input.style.setProperty("--c", tint);
    const out = h("output", `${Math.round(cur(role) / 2.55)}%`);
    const send = throttle((v) => run("set_attribute", { attribute: role, value: v }, { silentError: true }), 60);
    input.addEventListener("input", () => {
      extraHeld = Date.now() + 800;                 // don't redraw under the finger
      out.textContent = `${Math.round(+input.value / 2.55)}%`;
      send(+input.value);
    });
    return h("label.extra-row", h("span", mixes ? `Added ${label.toLowerCase()}` : label), input, out);
  }) : []));
}

// the selected lights that mix, each with the colour it has now (the 3D's own feed)
function coloursNow() {
  const looks = state.looks || {}, vals = ((state.snap && state.snap.programmer) || {}).values || {};
  return selectionHeads().filter((x) => (x.map || []).some((r) => r === "red" || r === "cyan")).map((x) => {
    const v = vals[x.head_no] || {}, own = ["red", "green", "blue"].some((r) => v[r] !== undefined) ? rgbToHex(v.red || 0, v.green || 0, v.blue || 0) : null;
    return { n: x.head_no, hex: own || (looks[x.head_no] || {}).hex };
  }).filter((x) => x.hex);
}

// the temperature a white has, or null for a colour
function kelvinOf(hex) {
  const c = hexToRgb(hex), top = c && Math.max(...c);
  if (!top) return null;
  let best = null, off = 18;
  for (let k = 2000; k <= 10000; k += 100) {
    const w = hexToRgb(kelvinHex(k)), d = Math.max(...c.map((v, i) => Math.abs(v * 255 / top - w[i])));
    if (d < off) { off = d; best = k; }
  }
  return best;
}

let whiteHeld = 0;                                  // (a finger on the temperature: it isn't moved under it)

export function renderColour() {
  renderColourExtra();
  const now = coloursNow(), typing = document.activeElement === $("#hex-in");
  let hex = currentHex();
  if (hex) picker.set(hex);
  picker.lights(now);
  // the lights in several colours: the disc shows each, no one colour is "the" colour
  if (picker.spots > 1) hex = null;
  if (!typing) $("#hex-in").value = hex || "";
  $("#hex-in").placeholder = picker.spots > 1 ? `${picker.spots} colours` : "#ffffff";
  showColour(hex);
  renderWheel();
  markWheel();
  // the whites: shown while there is something under their heading (the
  // temperature's row is shown or hidden by renderWheel, just above)
  $("#whites").hidden = $("#kelvin-row").hidden;
  $("#white-sec").hidden = !$("#colour-extra").children.length && $("#kelvin-row").hidden;
  const heads = selectionHeads();
  const full = (x) => { const m = x.map || []; return ["red", "green", "blue"].every((r) => m.includes(r)) || ["cyan", "magenta", "yellow"].every((r) => m.includes(r)); };
  const mixers = heads.filter(full).length;
  // said only when it matters: some of the selection can't mix
  $("#colour-reach").textContent = mixers && mixers < heads.length ? `${mixers} of ${heads.length} mix any colour - the rest only make their own colours` : "";
}

/** What shows the colour being picked: the swatches, how dark, the temperature. */
function showColour(hex) {
  $("#hex-swatch").style.background = hex || "";
  $("#picker-canvas").setAttribute("aria-valuetext", hex || "");
  $$('[data-pane="colour"] .swatches button').forEach((b) => b.classList.toggle("on", !!hex && b.dataset.hex === hex));
  const shade = $("#shade");
  shade.style.setProperty("--c", picker.spots > 1 ? "var(--text)" : picker.full);
  if (document.activeElement !== shade) shade.value = Math.round(picker.shade * 100);
  if (Date.now() < whiteHeld) return;
  const k = hex ? kelvinOf(hex) : null, row = $("#kelvin-row");
  row.classList.toggle("idle", !k);
  if (k) $("#kelvin").value = k;
  $("#kelvin-out").textContent = k ? `${k} K` : "";
}

// Black-body colour for a white temperature (Tanner Helland's fit).
function kelvinHex(k) {
  const t = k / 100;
  let r, g, b;
  if (t <= 66) { r = 255; g = 99.47 * Math.log(t) - 161.12; b = t <= 19 ? 0 : 138.52 * Math.log(t - 10) - 305.04; }
  else { r = 329.7 * Math.pow(t - 60, -0.1332); g = 288.12 * Math.pow(t - 60, -0.0755); b = 255; }
  const c = (v) => Math.max(0, Math.min(255, Math.round(v)));
  return rgbToHex(c(r), c(g), c(b));
}

// A light with only a colour wheel can't mix any colour: its own wheel
// colours lead (big buttons), and the picker - which can only land on the
// nearest wheel colour - waits behind "Pick any colour".
let pickerAnyway = false;

// A light patched in a mode that can't mix colour (an RGB bar in its
// "colour macro" mode) when another mode of it can: say so, one click away.
let modeHintKey = "";

function renderModeHint() {
  const box = $("#mode-hint");
  if (!box) return;
  const heads = patch().filter((x) => sel().includes(x.head_no) && x.better_mode);
  const k = JSON.stringify(heads.map((x) => [x.head_no, x.mode, x.better_mode]));
  if (k === modeHintKey) return;
  modeHintKey = k;
  box.hidden = !heads.length;
  if (!heads.length) { box.replaceChildren(); return; }
  const x = heads[0];
  box.replaceChildren(
    h("div", h("b", `${x.model} is in its “${x.mode}” mode`), ` - it can only pick its built-in colours there. Its “${x.better_mode}” mode mixes any colour.`),
    h("div.row-btns", h("button.btn.small.primary", {
      title: "Re-patch these lights in that mode (they keep their place, groups and cues). Set the real lights to the same mode in their own menu.",
      onclick: async () => {
        const ok = await confirmBox(`Use “${x.better_mode}”?`, heads.length === 1 ? "Then set the same mode in the menu on the light itself. Its address may move." : `For these ${heads.length} lights. Then set the same mode in the menu on the lights themselves. Their addresses may move.`, { ok: "Use it", pic: litPic(heads.map((y) => y.head_no)) });
        if (ok) run("change_type", { heads: heads.map((y) => y.head_no), query: `${x.manufacturer} ${x.model}`, mode: x.better_mode }, { toast: true });
      } }, `Use the “${x.better_mode}” mode`)));
}

// the wheel's colour that is on, for every selected light: lit
function markWheel() {
  const v = [...new Set(progValue("wheel"))];
  for (const b of $$("#wheel-steps .chip[data-from]")) {
    const on = v.length === 1 && v[0] >= +b.dataset.from && v[0] <= +b.dataset.to;
    b.classList.toggle("on", on);
    b.setAttribute("aria-pressed", String(on));
  }
}

export function renderWheel() {
  renderModeHint();
  const cap = capabilities();
  $("#kelvin-row").hidden = !cap.mixing && hasSel();
  const box = $("#wheel-steps");
  const makes = hasSel() && !cap.mixing ? MAKES.filter(([, set]) => Object.keys(set).every((r) => cap.lightRoles.has(r))) : [];
  box.hidden = !cap.roles.has("wheel") && !makes.length;
  const wheelOnly = hasSel() && !box.hidden && !cap.mixing;
  const pane = $('[data-pane="colour"]');
  // a light that can't mix any colour: its own colours lead, no picker
  pane.classList.toggle("wheel-only", hasSel() && !cap.mixing && (cap.roles.has("wheel") ? !pickerAnyway : makes.length > 0));
  if (box.hidden) return;
  if (!cap.roles.has("wheel")) {
    const key = "own|" + makes.map(([n]) => n).join(",");
    if (box.dataset.key === key) return;
    box.dataset.key = key;
    const all = [...new Set(MAKES.flatMap(([, set]) => Object.keys(set)))].filter((r) => cap.lightRoles.has(r));
    box.replaceChildren(h("span.muted.small", `These lights make ${makes.length === 1 ? "one colour" : `${makes.length} colours`}: tap one.`),
      ...makes.map(([name, set]) => h("button.chip.slot", { title: Object.keys(set).join(" + "),
        onclick: async () => {
          for (const r of all) await run("set_attribute", { attribute: r, value: set[r] || 0 }, { silentError: true });
          loadAttributes();
        } }, h("i.slot-dot", { style: { background: MAKE_HEX[name] } }), name)));
    return;
  }
  const wheel = attrEntry("wheel");
  const key = [wheel && wheel.slots ? JSON.stringify(wheel.slots) : "guess", wheelOnly, pickerAnyway].join("|");
  if (box.dataset.key === key) return;
  box.dataset.key = key;
  const guessed = !(wheel && wheel.slots);
  box.replaceChildren(
    wheelOnly ? h("span.muted.small", "These lights have a colour wheel: tap one of its colours.")
      : h("h3.col-h.wheel-h", wheel && wheel.slots && whitesOnly(wheel.slots) ? "White presets" : "Colour wheel",
        guessed ? h("small", { title: "The fixture file doesn't give the wheel's steps: these are evenly spaced guesses" }, "guessed steps") : null),
    ...slotButtons("wheel", wheel),
    // the file doesn't say which colours they are: name them once (by
    // looking at the real light) and they're named everywhere after
    !(wheel && wheel.slots && wheel.slots.some((x) => x.hex)) ? h("div.wheel-teach",
      h("span", "The fixture file doesn't name these colours."),
      h("button.linkish", { type: "button", title: "Step through the wheel on the real light and name each colour (once for this model)",
        onclick: () => import("./teachwheel.js").then((m) => m.openTeachWheel("wheel", () => { box.dataset.key = ""; loadAttributes(); })) }, "Name them…")) : null,
    wheelOnly ? h("button.linkish.small", { onclick: () => { pickerAnyway = !pickerAnyway; box.dataset.key = ""; renderWheel(); } },
      pickerAnyway ? "Hide the colour picker" : "Pick any colour (goes to the nearest wheel colour)") : null);
}

// The attribute entry for one role, from the last /attributes read.
function attrEntry(role) {
  const attrs = attrState && attrState.pages ? attrState.pages.flatMap((p) => p.attrs || []) : [];
  return attrs.find((a) => a.role === role) || null;
}

// Buttons for a wheel: the fixture's own named slots (each sent to the
// middle of its range) when the file lists them, otherwise 8 even guesses.
// a slot's name as a chip says it: "GoboShake Wheel Slot 3" -> "Shake 3",
// "Wheel Slot 0 OPEN" -> "Open" (the whole name is its tooltip)
export function slotLabel(name) {
  const n = String(name || "").replace(/\bgobo\s*shake\b/i, "Shake").replace(/\b(gobo\s*)?wheel\s*slot\s*/i, "").replace(/\s+/g, " ").trim();
  const open = /^\d*\s*open$/i.test(n);
  return open ? "Open" : n || name;
}

// a colour slot as the glass it is: its own colour, open, or the two halves
// of a slot between two ("UV filter + Lavender"); dotted when nobody knows
function slotDot(s, slots) {
  const hexOf = (name) => (/^(empty|open|white|no colou?r)\b/i.test(name) ? "#fff" : (slots.find((x) => x.hex && x.name.trim().toLowerCase() === name.toLowerCase()) || {}).hex);
  const half = String(s.name || "").split(/\s*[+/]\s*/).map((x) => hexOf(x.trim()));
  const bg = s.hex || (half.length === 1 ? half[0] : half.length === 2 && half[0] && half[1] ? `linear-gradient(90deg, ${half[0]} 50%, ${half[1]} 50%)` : "");
  return h("i.slot-dot" + (bg ? "" : ".unknown"), bg ? { style: { background: bg } } : {});
}

function slotButtons(role, entry) {
  const send = (value) => () => run("set_attribute", { attribute: role, value }).then(loadAttributes);
  if (entry && entry.slots && entry.slots.length) {
    return entry.slots.map((s) => h("button.chip.slot", {
      dataset: { from: s.from, to: s.to }, title: `${s.name} - DMX ${s.from}-${s.to}`, onclick: send(s.value),
    }, slotDot(s, entry.slots), slotLabel(s.name)));
  }
  const colour = role === "wheel" || role === "wheel2";
  return Array.from({ length: 8 }, (_, i) => h("button.chip", {
    dataset: { from: i * 16, to: i * 16 + 15 }, title: `DMX ${i * 16 + 8} - this fixture's file lists no slots, so these are guesses`,
    onclick: send(i * 16 + 8),
  }, colour ? h("i.slot-dot.none", i === 0 ? "○" : String(i)) : null, i === 0 ? "Open" : colour ? `Step ${i}` : String(i)));
}

function wirePhoto() {
  const pl = $("#photo-look");
  if (pl && !pl.dataset.wired) {
    pl.dataset.wired = "1";
    pl.addEventListener("click", () => import("./photolook.js").then((m) => m.openPhotoLook()));
  }
}

/** The colour tab's picker, keys, hex box and white slider. */
export function wireColour() {
  picker = createPicker($("#picker-canvas"), (hex, final) => {
    if (!hasSel()) return;
    $("#hex-in").value = hex;
    showColour(hex);
    sendColour(hex);
    void final;
  });
  $("#shade").addEventListener("input", (e) => { picker.shade = +e.target.value / 100; });
  const keys = (list) => list.map(([name, hex]) => pressNow(h("button", {
    type: "button", title: name, "aria-label": name, dataset: { hex }, style: { background: hex },
  }), () => {
    if (!hasSel()) { toast("Select lights first"); return; }
    picker.set(hex);
    picker.lights([]);
    showColour(hex);
    run("set_colour", { hex });
  }));
  $("#swatches").replaceChildren(...keys(SWATCHES));
  $("#whites").replaceChildren(...keys(WHITES));
  $("#hex-in").addEventListener("change", (e) => {
    const v = e.target.value.trim();
    if (/^#?[0-9a-f]{6}$/i.test(v)) run("set_colour", { hex: v.startsWith("#") ? v : "#" + v });
    else toast("Colour as #rrggbb", "bad");
  });
  wirePhoto();
  const kel = $("#kelvin");
  kel.style.setProperty("--k", `linear-gradient(90deg, ${[2000, 2700, 3500, 4500, 5600, 6600, 8000, 10000].map((k) => `${kelvinHex(k)} ${(k - 2000) / 80}%`).join(", ")})`);
  kel.addEventListener("input", () => {
    whiteHeld = Date.now() + 900;
    $("#kelvin-row").classList.remove("idle");
    $("#kelvin-out").textContent = kel.value + " K";
    if (!hasSel()) return;
    const hex = kelvinHex(+kel.value);
    picker.set(hex);
    picker.lights([]);
    showColour(hex);
    $("#hex-in").value = hex;
    sendColour(hex);
  });
}
