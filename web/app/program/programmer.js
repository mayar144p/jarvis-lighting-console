// The programmer: what the selected heads are being told to do.
import { litPic, nowPic } from "../core/winparts.js";
import { get } from "../core/api.js";
import { state, on, patch, selected, selectionHeads } from "../core/store.js";
import { run, select } from "../core/actions.js";
import { count, $, $$, h, vfader, throttle, toast, confirmBox, modal, menu, pressNow } from "../core/ui.js";
import { cards, top } from "../core/menuparts.js";
import { openStarters } from "./starters.js";
import { mixedHex, paletteFits, paletteTile, savePalette, noneYet, renderPools } from "./palettes.js";
import { rigThumb } from "../rig/rigthumb.js";
import { renderSavedFx, saveEffect } from "./savedfx.js";
import { partKeys } from "./wholeshow.js";
import { changeSaved, deleteSaved, usedItem } from "./whereused.js";
import { MOVE_FX, fxName, headCount, initEffects, loadFx, renderRunning, savable } from "./effects.js";
import { wake } from "./fxpicture.js";
import { createPicker, hexToRgb, rgbToHex } from "./picker.js";
import { openCueDialog, openLightTest } from "../shell/dialogs.js";
import { icon } from "../core/icons.js";
import { focusedPlayback } from "../play/playbacks.js";
import { renderWheels, initWheels } from "./wheels.js";
import { goboIcon, goboRef } from "./goboicon.js";
import { filled, focusPic, frostPic, irisPic, prismPic, zoomPic } from "./beampic.js";

const SWATCHES = [
  ["Red", "#ff2a1f"], ["Orange", "#ff7a00"], ["Amber", "#ffb000"], ["Yellow", "#ffe600"],
  ["Green", "#1aff4a"], ["Cyan", "#00e5ff"], ["Blue", "#1f4bff"], ["Congo", "#5b2bff"],
  ["UV", "#8f00ff"], ["Magenta", "#ff00d4"], ["Pink", "#ff0080"], ["Light pink", "#ff5fa2"], ["Lavender", "#b69cff"],
];
const WHITES = [["Warm", "#ffd9a8"], ["Neutral", "#fff1dc"], ["White", "#ffffff"], ["Cool", "#e6f0ff"], ["Half white", "#808080"]];

let tab = "desk";
let intFader = null;
let picker = null;
let attrState = null;
let attrTimer = 0;

const sel = () => selected();
const hasSel = () => sel().length > 0;

// What the selection can physically do, so a PAR is never offered a
// pan/tilt pad and a white strobe never a colour wheel.
const COLOUR_ROLES = ["red", "green", "blue", "white", "amber", "uv", "cyan", "magenta", "yellow", "lime", "wheel", "cto"];
const LED_ROLES = new Set(["red", "green", "blue", "white", "amber", "uv", "lime"]);
const BEAM_ROLES = ["zoom", "focus", "iris", "gobo", "gobo_rot", "prism", "frost", "shutter", "strobe", "prism_rot", "gobo2"];

function capabilities(heads = selectionHeads()) {
  // a laser's or an effect machine's own colour / beam channels are in the
  // Laser and Special FX tabs (colour and level don't reach them): the light tabs
  // count real lights only.  Moving counts anything that pans or tilts (a
  // CO2 jet that tilts).
  const roles = new Set(), lightRoles = new Set();
  for (const hd of heads) {
    // (an effects machine with LEDs of its own - an LED CO2 jet - counts for colour and level)
    const isLight = !hd.body || !hd.body.class || hd.body.class === "light"
      || (hd.body.class === "sfx" && (hd.map || []).some((r) => LED_ROLES.has(r)));
    for (const r of hd.map || []) { roles.add(r); if (isLight) lightRoles.add(r); }
  }
  return {
    roles, lightRoles,
    position: roles.has("pan") || roles.has("tilt"),
    colour: COLOUR_ROLES.some((r) => lightRoles.has(r)),
    // mixes ANY colour: all three of red / green / blue (or of cyan /
    // magenta / yellow).  A red + green light makes red, green and yellow,
    // and nothing else: it gets its own colours, not the picker.
    mixing: ["red", "green", "blue"].every((r) => lightRoles.has(r)) || ["cyan", "magenta", "yellow"].every((r) => lightRoles.has(r)),
    beam: BEAM_ROLES.some((r) => lightRoles.has(r)),
  };
}

function applyTabVisibility() {
  const any = hasSel();
  // nothing selected: the tabs the rig can use at all (no moving heads in
  // the patch, no Position tab); an empty show shows them all
  const rig = (state.snap && state.snap.patch) || [];
  const cap = any ? capabilities() : capabilities(rig);
  const none = !any && !rig.length;
  // only SFX machines / hazers / lasers selected: no Level or colour-effect
  // tabs (they did nothing for a confetti cannon)
  const LIGHTISH = new Set(["dimmer", "shutter", "strobe", ...COLOUR_ROLES]);
  const light = [...cap.lightRoles].some((r) => LIGHTISH.has(r));
  const show = { intensity: none || light, fx: none || light || cap.position,
    position: none || cap.position, colour: none || cap.colour, beam: none || cap.beam,
    laser: any && [...cap.roles].some((r) => r.startsWith("laser_")),
    // (light by light: a laser has fx_ channels too, a fogger picked with it still gets its tab)
    sfx: any && selectionHeads().some((x) => { const m = x.map || []; return m.some((r) => r.startsWith("fx_") || r === "fog") && !m.some((r) => r.startsWith("laser_")); }) };
  $$("#prog-tabs button").forEach((b) => {
    const t = b.dataset.tab;
    const visible = show[t] === undefined ? true : show[t];
    if (b.dataset.title === undefined) b.dataset.title = b.title;   // kept while hidden
    b.hidden = !visible;
    b.title = visible ? b.dataset.title : "";
  });
  // the level strip: for lights that have a level (not a confetti cannon)
  const lvl = $("#level");
  if (lvl) lvl.hidden = !show.intensity;
  if (show[tab] === false) showTab(show.laser ? "laser" : show.sfx ? "sfx" : show.colour ? "colour" : "desk");
}

// ------------------------------------------------------------- header
function renderHeader() {
  const heads = selectionHeads();
  const box = $("#prog-sel");
  if (!heads.length) {
    box.textContent = "";
    box.title = "";
    box.classList.remove("has");
  } else {
    const types = [...new Set(heads.map((x) => (x.body && x.body.label) || x.model))];
    box.textContent = `${heads.length} light${heads.length === 1 ? "" : "s"} selected`;
    box.title = types.length === 1 ? types[0] : `${types.length} kinds: ${types.join(", ")}`;
    box.classList.add("has");
  }
  $("#prog-body").classList.toggle("disabled", !heads.length && !["fx", "desk", "position", "beam"].includes(tab));
  applyTabVisibility();
  const attrs = new Set(((state.snap && state.snap.programmer) || {}).attrs || []);
  // the same kinds as the "In the programmer" bar (GROUP_OF): a shutter is
  // Level in both, so the dot and the bar never disagree
  const pages = { intensity: "intensity", colour: "colour", position: "position", beam: "beam" };
  $$("#prog-tabs button").forEach((b) => {
    const dot = b.querySelector(".dotmark");
    const want = pages[b.dataset.tab];
    const on = !!want && [...attrs].some((r) => (GROUP_OF[r.replace(/@\d+$/, "").replace(/_fine$/, "")] || "other") === want);
    if (on && !dot) b.prepend(h("span.dotmark", { title: "The programmer holds values here" }));
    if (!on && dot) dot.remove();
  });
}

function progValue(role) {
  const vals = ((state.snap && state.snap.programmer) || {}).values || {};
  const out = [];
  for (const n of sel()) {
    const row = vals[n] || vals[String(n)];
    if (row && row[role] !== undefined) out.push(row[role]);
  }
  return out;
}

// ---------------------------------------------------------- intensity
const sendIntensity = throttle((level) => {
  run("set_intensity", { level }, { silentError: false });
}, 60);

// A selected light whose shutter "open" value nobody knows moves and takes
// its colour but may give no light at Full: said in a line of its own, with
// the way to put it right (by hand: the Beam tab's Strobe).
function renderMayStayDark() {
  const line = $("#prog-dark");
  if (!line) return;
  const bad = selectionHeads().filter((x) => x.gate && !x.gate.known && !x.tested);
  line.hidden = !bad.length;
  const key = bad.map((x) => x.head_no).join();
  if (line.dataset.key === key) return;
  line.dataset.key = key;
  if (!bad.length) { line.replaceChildren(); return; }
  const kinds = [...new Set(bad.map((x) => x.model))];
  line.replaceChildren(icon("warn"),
    h("span", h("b", kinds.length > 2 ? `${kinds.length} kinds of light` : kinds.join(" and ")), " may stay dark at Full", h("i", ": Haze doesn't know what opens the shutter. "
      + (kinds.length > 1 ? "Test each kind once." : "One test on the real light settles it."))),
    h("button.btn.small", { type: "button", title: "Haze doesn't know what opens its shutter: one test on the real light settles it", onclick: () => openLightTest(bad[0]) }, kinds.length > 1 ? `Test the ${bad[0].model}…` : "Find what opens it…"));
}

function renderGate() {
  renderMayStayDark();
  const box = $("#int-gate");
  const sel = selectionHeads();
  const heads = sel.filter((x) => !(x.map || []).includes("dimmer")
    && (x.map || []).some((r) => r === "shutter" || r === "strobe"));
  // every selected light is one whose brightness is only its shutter (no
  // dimmer, no colour mixing to dim with): the fader would do nothing, so
  // the shutter leads, as big buttons
  const gateOnly = heads.length > 0 && heads.length === sel.length
    && sel.every((x) => !(x.map || []).some((r) => ["red", "green", "blue", "white", "zone_dimmer"].includes(r)));
  $(".big-fader-row").hidden = gateOnly;
  box.classList.toggle("gate-only", gateOnly);
  box.hidden = !heads.length;
  if (!heads.length) { box.dataset.key = ""; return; }
  const role = (heads[0].map || []).includes("shutter") ? "shutter" : "strobe";
  const vals = heads.map((x) => (((state.snap && state.snap.programmer) || {}).values || {})[x.head_no]).map((r) => r && r[role]);
  const now = vals.every((v) => v === undefined) ? "" : vals.every((v) => v === 0) ? "closed" : vals.every((v) => v > 0) ? "open" : "mixed";
  const key = [heads.map((x) => x.head_no).join(","), gateOnly, now].join("|");
  if (box.dataset.key === key) return;
  box.dataset.key = key;
  const nums = heads.map((x) => x.head_no);
  const cls = gateOnly ? "button.btn.gate-btn" : "button.chip";
  const what = role === "shutter" ? "shutter" : "strobe channel";
  // (the column is narrow: a word over the two keys, the sentence on hover)
  const why = gateOnly
    ? `${heads.length === 1 ? "This light has" : "These lights have"} no dimmer: its ${what} turns it on and off.`
    : `${heads.length === 1 ? "1 light has" : `${heads.length} lights have`} no dimmer - the fader dims ${heads.length === 1 ? "its" : "their"} colour. ${heads.length === 1 ? "Its" : "Their"} ${what}:`;
  box.title = why;
  box.replaceChildren(h("span.muted.small", gateOnly ? why : (role === "shutter" ? "Shutter" : "Strobe ch.")),
    h(cls + (now === "open" ? ".on" : ""), { onclick: async () => {
      const a = await get("/api/console/attributes?heads=" + nums.join(","));
      const at = (a.pages || []).flatMap((p) => p.attrs || []).find((x) => x.role === role);
      run("set_attribute", { attribute: role, value: at && at.open !== undefined ? at.open : 255, heads: nums });
    } }, gateOnly ? "On (open)" : "Open"),
    h(cls + (now === "closed" ? ".on" : ""), { onclick: () => run("set_attribute", { attribute: role, value: 0, heads: nums }) },
      gateOnly ? "Off (closed)" : "Closed"),
    gateOnly ? h("span.muted.small", "Strobe speeds and effects are on the Beam tab.") : null);
}

function renderIntensity() {
  renderGate();
  const vals = progValue("dimmer");
  const num = $("#int-num");
  num.classList.remove("mix");
  if (!vals.length) {
    intFader.set(0, { idle: true });
    num.textContent = "–";
    return;
  }
  const mixed = new Set(vals).size > 1;
  intFader.set(vals[0], { mixed });
  num.textContent = mixed ? `${Math.min(...vals)}–${Math.max(...vals)}` : String(vals[0]);
  num.classList.toggle("mix", mixed);
}

// -------------------------------------------------------------- colour
const sendColour = throttle((hex) => run("set_colour", { hex }), 70);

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
function renderColour() {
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
export function kelvinHex(k) {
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
function renderWheel() {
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
function slotLabel(name) {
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

// ---------------------------------------------------------- attributes
// A mixed selection (movers and PARs...) shows one section per kind of
// light - that model's own controls, sent to those lights only - instead of
// every control any of them has in one list.
let attrKinds = null;          // [{label, heads, state}] when the selection mixes models
function kindsOf(heads) {
  const by = new Map();
  for (const x of heads) {
    const k = `${x.manufacturer}|${x.model}|${x.mode}`;
    if (!by.has(k)) by.set(k, { model: x.model || "Light", label: (x.body && x.body.label) || "", heads: [] });
    by.get(k).heads.push(x.head_no);
  }
  return [...by.values()];
}

async function loadAttributes() {
  clearTimeout(attrTimer);
  if (!hasSel()) { attrState = null; attrKinds = null; renderAttributes(); return; }
  attrTimer = setTimeout(async () => {
    try {
      attrState = await get("/api/console/attributes?heads=" + sel().join(","));
      const kinds = kindsOf(selectionHeads());
      attrKinds = kinds.length > 1
        ? await Promise.all(kinds.map(async (k) => ({ ...k, state: await get("/api/console/attributes?heads=" + k.heads.join(",")) })))
        : null;
      renderAttributes();
    } catch (e) { /* the grid just stays as it was */ }
  }, 60);
}

const sendAttrNow = (attribute, value, heads) => run("set_attribute", heads ? { attribute, value, heads } : { attribute, value }, { silentError: true });
const sendAttrs = new Map();
const sendAttr = (attribute, value, heads) => {
  const k = attribute + "|" + (heads || []).join(",");
  if (!sendAttrs.has(k)) sendAttrs.set(k, throttle((v, hs) => sendAttrNow(attribute, v, hs), 70));
  sendAttrs.get(k)(value, heads);
};

// ------------------------------------------------------------ the Beam tab
// A block for each thing a beam can do, its choices as pictures: how wide,
// where it is sharp, iris, frost, the strobe; the light's own gobos and
// prism; its other channels.  (The exact values are in the bar along the
// foot, wheels.js.)  Lights of several kinds together: the shape and the
// strobe go to all of them, each with its own values; what only one kind has
// is under that kind's name.
const kindStates = () => (attrKinds && attrKinds.length > 1 ? attrKinds : attrState && attrState.pages ? [{ heads: null, state: attrState }] : []);
const attrsOf = (st) => (st.pages || []).flatMap((p) => p.attrs || []);
// one role on every kind that has it: [{heads, a}] (`role` may be a function of the kind's state)
const eachKind = (role) => kindStates().map((k) => {
  const r = typeof role === "function" ? role(k.state) : role;
  return { heads: k.heads, a: r && attrsOf(k.state).find((x) => x.role === r) };
}).filter((x) => x.a);
const setEach = (rows, valueOf) => Promise.all(rows.map(({ heads, a }) =>
  run("set_attribute", { attribute: a.role, value: valueOf(a), ...(heads ? { heads } : {}) }))).then(loadAttributes);
const clearEach = (rows) => Promise.all(rows.map(({ heads, a }) =>
  run("set_attr_range", { attribute: a.role, clear: true, ...(heads ? { heads } : {}) }))).then(loadAttributes);
const holds = (rows, valueOf) => rows.length > 0 && rows.every(({ a }) => a.set && !a.mixed && a.value === valueOf(a));
const beamTile = (pic, label, on, title, onclick) => h("button.bm-tile" + (on ? ".on" : ""), { type: "button", title, "aria-pressed": String(on), onclick }, pic, h("b", label));
// a block: its name, what it is now, × takes it back
function beamBlock(title, rows, now, ...kids) {
  const set = rows.some(({ a }) => a.set);
  return h("section.bm", h("header.bm-h", h("h3.col-h", title), now ? h("output", now) : null,
    set ? h("button.clr", { type: "button", title: `Take the ${title.toLowerCase()} back`, "aria-label": `Clear ${title.toLowerCase()}`, onclick: () => clearEach(rows) }, "×") : null), ...kids);
}
const isOpenSlot = (s) => /\bopen\b|\bout\b|\boff\b|\bno (function|prism|gobo)\b/i.test(s.name || "") || s.from === 0;
const prismOut = (a) => { const s = (a.slots || []).find(isOpenSlot); return s ? s.value : 0; };
const prismIn = (a) => { const s = (a.slots || []).find((x) => !isOpenSlot(x)); return s ? s.value : 128; };
const share = (f) => (a) => Math.round((a.full || 255) * f);
const SHAPE = [
  ["zoom", "Zoom", [["Narrow", 0], ["Half", 0.5], ["Wide", 1]], zoomPic],
  ["focus", "Focus", [["Near", 0], ["Half", 0.5], ["Far", 1]], focusPic],
  ["iris", "Iris", [["Open", 0], ["Half", 0.5], ["Closed", 1]], irisPic],
  ["frost", "Frost", [["Off", 0], ["Half", 0.5], ["Full", 1]], frostPic]];
function shapeNow(rows) {
  const v = [...new Set(rows.filter(({ a }) => a.set).map(({ a }) => (a.mixed ? "several" : `${Math.round(a.value / (a.full || 255) * 100)}%`)))];
  return v.length > 1 ? "several" : v[0] || "";
}
function strobeSteps(a) {
  const open = a.open ?? 0, lo = Math.max(open + 8, 64);
  return a.steps || { off: open, slow: lo, medium: Math.round((lo + 255) / 2), fast: 250 };
}

// how it strobes: the light's own channel, or the desk switching the light
// on and off - which works on any light, even one whose file is wrong
function strobeBlock() {
  const own = eachKind(strobeRole);
  const seg = (label, title, ...keys) => h("div.bm-line", { title }, h("span.k", label), h("span.seg", ...keys.map(([text, on, onclick, tip]) =>
    h("button" + (on ? ".on" : ""), { type: "button", title: tip || "", "aria-pressed": String(!!on), onclick }, text))));
  const rows = [];
  if (own.length) {
    const off = own.every(({ a }) => !a.set) || holds(own, (a) => strobeSteps(a).off);
    rows.push(seg("Its own", "The light's own strobe channel", ...[["off", "Off"], ["slow", "Slow"], ["medium", "Medium"], ["fast", "Fast"]].map(([k, label]) =>
      [label, k === "off" ? off : !off && holds(own, (a) => strobeSteps(a)[k]), () => setEach(own, (a) => strobeSteps(a)[k])])));
  }
  // (flashes the level, like the Strobe all button)
  const at = (state.snap && state.snap.desk_strobe) || {};
  const now = selectionHeads().map((x) => at[String(x.head_no)] || 0);
  const hz = now.every((v) => v === now[0]) ? now[0] : -1;
  const from = seg("From Haze", "Haze flashes the light's level: works on any light, also when its own strobe doesn't", ...[[0, "Off"], [3, "Slow"], [8, "Medium"], [14, "Fast"]].map(([v, label]) =>
    [label, hz === v, () => run("desk_strobe", { hz: v }).then(loadAttributes), v ? `${v} flashes a second` : ""]));
  if (!own.length) from.querySelector(".k").textContent = "Flashes";
  rows.push(from);
  const first = own.length === 1 && "own_strobe" in own[0].a ? own[0].a : null, head = selectionHeads()[0];
  if (first && head) {
    const use = (v) => () => run("own_strobe", { head: head.head_no, on: v }, { toast: true }).then(loadAttributes);
    const top = first.own_hz ? `up to ${first.own_hz} flashes a second` : "as fast as it goes";
    rows.push(seg("Buttons use", "What a Strobe button (and a strobe-speed fader) uses on every light of this model",
      ["From Haze", !first.own_strobe, use(false), "Haze switches the light on and off: works on any light, 20 flashes a second at most"],
      ["Its own", !!first.own_strobe, use(true), `The light's own strobe, ${top}. Pick it only if Slow, Medium and Fast above really strobe the light`]));
  }
  if (own.length === 1 && head) rows.push(byHand(own[0].a, head));
  return beamBlock("Strobe", own, "", ...rows);
}

// The strobe channel by hand, and the value that opens the shutter: a light
// that stays dark at Full (the line over the tabs says which) is put right
// here once, for every light of its model.
let handOpen = false;
function byHand(a, head, heads = null) {
  const row = attrRow(a, heads), bar = row.querySelector(".hbar");
  return h("details.open-find", { open: handOpen, ontoggle: (e) => { handOpen = e.currentTarget.open; } },
    h("summary", "Stays dark at Full? Set its shutter by hand"), row,
    h("p", a.open_known ? `Haze opens it at ${a.open ?? 0}. If the real light stays dark at Full: put the level up, move the slider until the light comes on, then “This is open”.`
      : "Haze doesn't know what opens its shutter. Put the level up, move the slider until the real light comes on, then “This is open”."),
    h("div.row-btns", h("button.btn.small", { type: "button", title: "Keep this value: every light of this model opens at it",
      onclick: () => run("remember_open", { head: head.head_no, value: +bar.getAttribute("aria-valuenow") }, { toast: true }).then(loadAttributes) }, "This is open"),
    h("button.btn.small", { type: "button", title: "Haze steps through it with you", onclick: () => openLightTest(head) }, "Test this light…")));
}

function renderBeamQuick() {
  const box = $("#beam-quick");
  if (!hasSel()) {
    box.replaceChildren(h("div.bm-none", h("h3", "Select some lights first"),
      h("p.muted", "Zoom, focus, gobos, prism and strobe: what the lights you pick can do comes here."),
      h("div.bm-tiles", { "aria-hidden": "true" }, ...[0.05, 0.35, 0.7, 1].map((f) => h("span.bm-tile", zoomPic(f))))));
    return;
  }
  const blocks = [];
  for (const [role, label, steps, pic] of SHAPE) {
    const rows = eachKind(role);
    if (rows.length) blocks.push(beamBlock(label, rows, shapeNow(rows), h("div.bm-tiles", ...steps.map(([name, f]) =>
      beamTile(pic(f), name, holds(rows, share(f)), "", () => setEach(rows, share(f)))))));
  }
  // a prism: in or out (one kind of light whose file names its facets has them beside its gobos)
  const prism = eachKind("prism").filter(({ heads, a }) => heads || !(a.slots || []).length);
  if (prism.length) blocks.push(beamBlock("Prism", prism, "", h("div.bm-tiles",
    beamTile(prismPic(false), "Out", holds(prism, prismOut), "", () => setEach(prism, prismOut)),
    beamTile(prismPic(true), "In", holds(prism, prismIn), "", () => setEach(prism, prismIn)))));
  box.replaceChildren(...(blocks.length ? [h("div.bm-shapes", ...blocks)] : []), strobeBlock());
}

// a slot's name as a gobo's: "GoboShake Wheel Slot 3" and "Gobo 3 shake" -> "3 shake"
const goboName = (s) => { const t = slotLabel(s.name).replace(/^gobo\s+(?=\d)/i, ""); return t.length > 24 ? `${t.slice(0, 23)}…` : t; };
// (the wheel turning by itself: words, not a gobo's picture)
const TURN_RE = /rotat|continuous|\bstop\b|\bspin|scroll|rainbow/i;
const GOBO_TITLE = { gobo: "Gobo", gobo2: "Gobo 2", gobo_rot: "Rotating gobo", gobo2_rot: "Rotating gobo 2" };
// what lights of one kind have of their own: {pics: gobos and prism, rows:
// the other channels} - `heads` when there are other kinds in the selection
function kindBlocks(st, heads) {
  const attrs = placed(st).beam, pics = [], rows = [], one = (a) => [{ heads, a }];
  const send = (a, v) => () => setEach(one(a), () => v);
  const at = (a, s) => a.set && !a.mixed && a.value >= s.from && a.value <= s.to;
  const done = new Set(["zoom", "focus", "iris", "frost", strobeRole(st)]);
  for (const a of attrs) {
    const slots = a.slots || [];
    // (some files put a wheel of turning gobos on the channel that turns them)
    const wheel = /^gobo2?$/.test(a.role) || (/^gobo2?_rot$/.test(a.role) && slots.filter((s) => /^gobo\s*\d/i.test(s.name || "")).length > 2);
    if (wheel) {
      done.add(a.role);
      const own = a.role, turns = slots.filter((s) => TURN_RE.test(s.name || "")), tiles = slots.length
        ? slots.filter((s) => !turns.includes(s)).map((s) => beamTile(goboIcon(/_rot$/.test(own) ? s.img || (isOpenSlot(s) ? "" : "-") : goboRef(a.role, s)), goboName(s), at(a, s), `${s.name} - DMX ${s.from}-${s.to}`, send(a, s.value)))
        : Array.from({ length: 8 }, (_, i) => beamTile(goboIcon(i ? "-" : ""), i ? String(i) : "Open", a.set && a.value === i * 16 + 8, `DMX ${i * 16 + 8}: the file doesn't list this light's gobos, so these are guesses`, send(a, i * 16 + 8)));
      pics.push(beamBlock(GOBO_TITLE[a.role], one(a), a.mixed ? "several" : "", h("div.bm-tiles.gobos", ...tiles),
        turns.length ? h("div.chip-row.bm-turns", ...turns.map((s) => h("button.chip" + (at(a, s) ? ".on" : ""), { type: "button", title: `DMX ${s.from}-${s.to}`, onclick: send(a, s.value) }, s.name))) : null,
        !slots.length && !heads ? h("div.wheel-teach", h("span", "The fixture file doesn't name these gobos."),
          h("button.linkish", { type: "button", title: "Step through them on the real light and name each one (once for this model)",
            onclick: () => import("./teachwheel.js").then((m) => m.openTeachWheel(a.role, loadAttributes)) }, "Name them…")) : null));
      if (a.role === "gobo") pics.push(goboStandin(heads));
    } else if (a.role === "prism") {
      done.add(a.role);
      if (!heads && slots.length) pics.push(beamBlock("Prism", one(a), "", h("div.bm-tiles", ...slots.map((s) => beamTile(prismPic(!isOpenSlot(s)), slotLabel(s.name), at(a, s), `${s.name} - DMX ${s.from}-${s.to}`, send(a, s.value))))));
    } else if (/^(gobo2?|prism)_rot$/.test(a.role)) {
      // which way and how fast when its file says; else the bar along the foot has it
      const r = rotateRow(a, heads);
      if (r) { done.add(a.role); pics.push(r); } else if (a.role !== "gobo2_rot") done.add(a.role);
    }
  }
  const rest = attrs.filter((a) => !done.has(a.role)), main = rest.filter((a) => !isAdvanced(a)), adv = rest.filter(isAdvanced);
  if (main.some((a) => /program|auto|macro|show|sound/i.test(a.name || ""))) rows.push(PROGRAM_NOTE());
  rows.push(...main.map((a) => attrRow(a, heads)));
  const gate = heads && attrs.find((a) => a.role === strobeRole(st));
  if (gate && !gate.open_known) rows.push(byHand(gate, patch().find((x) => x.head_no === heads[0]), heads));
  if (adv.length) rows.push(foldOf(`adv|${(heads || []).join()}`, "details.attr-adv", h("summary", { title: adv.map((a) => a.name || attrName(a.role)).join(", ") }, "Advanced", h("small", count(adv.length, "channel"))), ...adv.map((a) => attrRow(a, heads))));
  return { pics: pics.filter(Boolean), rows };
}
const PROGRAM_NOTE = () => h("p.attr-note", "The light runs its own programs itself: the 3D can't know what they do, so it shows a slow colour cycle and marks the light ▶ with the program's name.");

// its file has no gobo pictures: the 3D draws stand-ins - the maker's own
// GDTF (GDTF Share) usually has them
function goboStandin(heads) {
  const nums = new Set(heads || selected());
  const drawn = patch().filter((x) => nums.has(x.head_no) && (x.gobos || []).some((g) => g[2] === "-"));
  return drawn.length ? h("div.wheel-teach.gobo-standin", h("span", { title: `${[...new Set(drawn.map((x) => x.model))].join(", ")}: the 3D draws stand-ins` }, "Its fixture file has no gobo pictures."),
    h("button.linkish", { type: "button", onclick: () => import("../view3d/stagepanel.js").then((m) => m.realBodies()) }, "Get the maker's gobos")) : null;
}

// Which tab a channel is on: by what it does, not by where the fixture file
// lists it (a second colour wheel on Colour, how fast it moves on Position)
const COLOUR_RE = /colou?r|\bct[obc]\b|\bcmy\b|\bhue\b/i, MOVE_RE = /\bpan\b|\btilt\b|\bp\/t\b|movement|move speed/i;
function placed(st) {
  const out = { colour: [], position: [], beam: [] };
  for (const page of st.pages || []) {
    if (page.page === "intensity") continue;
    for (const a of page.attrs || []) {
      if (["red", "green", "blue", "pan", "tilt", "pan_fine", "tilt_fine"].includes(a.role) || /^(laser|fx)_|^fog$/.test(a.role)) continue;
      const name = a.name || "";
      const to = /^gobo/.test(a.role) || isAdvanced(a) ? "beam" : page.page === "colour" || ["cto", "wheel2", "macro", "lime"].includes(a.role) ? "colour" : page.page === "position" ? "position"
        : page.page === "other" && MOVE_RE.test(name) ? "position" : page.page === "other" && COLOUR_RE.test(name) ? "colour" : "beam";
      out[to].push(a);
    }
  }
  return out;
}

// While a bar is held, a live update must not rebuild the list: the bar
// under the pointer would be replaced and the drag would stop mid-way.
let attrHeld = false;
let attrKey = "";
// a fold keeps open or closed while the values under it change
const folds = new Map();
const foldOf = (key, tag, summary, ...kids) => h(tag, { open: folds.get(key) ?? false, ontoggle: (e) => folds.set(key, e.currentTarget.open) }, summary, ...kids);

function renderAttributes() {
  if (attrHeld) return;
  // (each channel's own full: the bar along the foot shows its share of it)
  state.attrFull = Object.fromEntries(attrState && attrState.pages ? attrsOf(attrState).map((a) => [a.role, a.full || 255]) : []);
  if (tab === "laser" || tab === "sfx") import("./fxpanel.js").then((m) => m.renderFxPane(tab, attrState));
  renderWheel();
  const key = JSON.stringify([tab, sel(), attrState, attrKinds, (state.snap && state.snap.desk_strobe) || {}, handOpen,
    selectionHeads().map((x) => (x.gobos || []).map((g) => g[2])), ((state.snap && state.snap.venue) || {}).zones || []]);
  if (key === attrKey) return;                     // (the same: the key under the pointer stays)
  attrKey = key;
  if (tab === "colour") $("#colour-attrs").replaceChildren(...placeRows("colour"));
  if (tab === "position") $("#pos-attrs").replaceChildren(...placeRows("position"));
  if (tab !== "beam") return;
  renderBeamQuick();
  const gobos = $("#beam-gobo"), box = $("#attr-list");
  if (!attrState || !attrState.pages) { gobos.replaceChildren(); box.replaceChildren(); return; }
  if (!(attrKinds && attrKinds.length > 1)) {
    const k = kindBlocks(attrState, null);
    gobos.replaceChildren(...k.pics);
    box.replaceChildren(...(k.rows.length ? [h("h3.col-h", "More channels"), ...k.rows] : []));
    return;
  }
  // several kinds of light: each kind's own under its name (its gobos, its other channels)
  const kinds = attrKinds.map((k) => ({ ...k, ...kindBlocks(k.state, k.heads) })), some = kinds.filter((k) => k.pics.length || k.rows.length), none = kinds.filter((k) => !some.includes(k));
  gobos.replaceChildren();
  box.replaceChildren(...(some.length ? [h("h3.col-h", "Only on some of them")] : []), ...some.map((k, i) => {
    const key2 = `kind|${k.model}`;
    if (!folds.has(key2)) folds.set(key2, some.length < 3 && !i);
    return foldOf(key2, "details.attr-kind", h("summary", h("b", `${k.heads.length} × ${k.model}`),
      h("small", [k.pics.length ? "gobos, prism" : "", k.rows.length ? "channels" : ""].filter(Boolean).join(", "))), ...k.pics, ...k.rows);
  }), some.length && none.length ? h("p.attr-note", `Nothing more on ${none.map((k) => `${k.heads.length} × ${k.model}`).join(", ")}.`) : "");
}

// a light's other colour channels (Colour), its own movement channels (Position)
function placeRows(where) {
  const out = [], kinds = kindStates();
  for (const k of kinds) {
    // (what the tab has already: the added white, amber, UV; the flags in the bar at the foot)
    const has = new Set(["white", "amber", "uv", "lime", "cyan", "magenta", "yellow"]);
    const list = placed(k.state)[where].filter((a) => !has.has(a.role) && !/_fine$/.test(a.role));
    if (!list.length) continue;
    const keep = where === "position" ? zoneKeepRow(list, k.heads) : null;
    if (kinds.length > 1) out.push(h("div.attr-page", `${k.heads.length} × ${k.model}`));
    if (list.some((a) => a.name && /program|auto|macro|show|sound/i.test(a.name))) out.push(PROGRAM_NOTE());
    if (keep) out.push(keep);
    out.push(...list.map((a) => attrRow(a, k.heads)));
  }
  if (!out.length) return [];
  return [h("h3.col-h", where === "colour" ? "More colour channels" : "How they move"), ...out];
}

// A light's own movement program (Built-In Auto Tilt...) moves the head
// by itself - the desk can't keep that on a zone.  "Keep it on" hands the
// movement to the desk: the light's own movement program goes to its "no
// function", and the desk moves the light inside the zone (roam for a light
// that pans and tilts, a bounce across the floor for one that only tilts).
// Its other programs (heads on / off, colour programs) keep running.
const OWN_MOVE_RE = /auto ?(tilt|pan)|continuous (pan|tilt)|(pan|tilt) (rotat|spin)|built.?in.*(tilt|pan|move)|(pan|tilt).*(auto|program|macro)|movement (program|macro)/i;
const OFF_SLOT_RE = /no function|\boff\b|\bstop\b|disabled?|^0$/i;
function zoneKeepRow(attrs, heads) {
  const zones = [...new Map((((state.snap && state.snap.venue) || {}).zones || []).map((z) => [z.kind, z.name || z.kind])).entries()];
  const moving = attrs.filter((a) => OWN_MOVE_RE.test(a.name || "") && !/speed|sens/i.test(a.name || ""));
  const nums = heads || selected();
  const lights = patch().filter((x) => nums.includes(x.head_no));
  const both = lights.some((x) => x.map.includes("pan") && x.map.includes("tilt"));
  const tilt = lights.some((x) => x.map.includes("tilt"));
  if (!zones.length || !moving.length || !(both || tilt)) return null;
  const go = async (kind, name) => {
    for (const a of moving) {
      const off = (a.slots || []).find((sl) => OFF_SLOT_RE.test(sl.name || ""));
      await sendAttrNow(a.role, off ? off.from : 0, heads);
    }
    if (both) await run("roam", { zones: [kind], heads: nums, speed: 1 }, { toast: true });
    else {
      const across = lights.some((x) => x.map.filter((r) => r === "tilt").length > 1);
      await run("run_fx", { name: "tilt_bounce", heads: nums, across, params: { zone: kind, size: 40, speed: 0.125 } }, { toast: true });
    }
    toast(`${name}: Haze moves ${nums.length === 1 ? "this light" : "these lights"} there now. Stop it on the Effects tab.`);
    loadAttributes();
  };
  return h("div.attr-keep",
    h("div.bm-line", h("span.k", "Keep it on"), h("span.chip-row", ...zones.map(([k, name]) => h("button.chip", {
      title: `Turn the light's own ${moving.map((a) => (a.name || "").toLowerCase()).join(" / ")} off and let Haze move it inside the ${name}`,
      onclick: () => go(k, name) }, name)))),
    h("p.attr-note", `${moving.map((a) => a.name).join(", ")} moves the light by itself, anywhere. “Keep it on” lets Haze move it instead, `
      + "inside the zone you pick; its other programs keep running."));
}

// What an operator calls each role (the raw role name is the tooltip).
const ATTR_NAMES = {
  wheel: "Colour wheel", wheel2: "Colour wheel 2", gobo: "Gobo", gobo2: "Gobo 2", gobo_rot: "Gobo rotate",
  gobo2_rot: "Gobo 2 rotate", prism: "Prism", prism_rot: "Prism rotate", focus: "Focus", zoom: "Zoom",
  iris: "Iris", frost: "Frost", speed: "Move speed", shutter: "Shutter", strobe: "Strobe", cto: "Colour temp",
  white: "White", amber: "Amber", uv: "UV", lime: "Lime", cyan: "Cyan", magenta: "Magenta", yellow: "Yellow",
  control: "Control", fx_mode: "Mode", fx_param: "Setting", macro: "Macro", animation: "Animation",
};
const attrName = (role) => ATTR_NAMES[role] || (/^aux\d+$/.test(role) ? `Unnamed channel ${role.slice(3)}` : "") || role.replace(/_/g, " ").replace(/^./, (c) => c.toUpperCase());
const slotAt = (a, v) => (a.slots || []).find((s) => v >= s.from && v <= s.to) || null;

// a wheel of whites (warm, cold, CTO...) is white presets, not a colour wheel
function whitesOnly(slots) {
  return (slots || []).length > 1 && slots.every((s) => /white|open|\bk\b|\d{4}\s*k|cto|ctb|warm|cool|cold|daylight|tungsten/i.test(s.name || "")
    || (s.hex && (() => { const n = parseInt(s.hex.slice(1), 16); const r = n >> 16, g = (n >> 8) & 255, b = n & 255; return Math.min(r, g, b) > 150; })()));
}
const TEACHABLE = new Set(["wheel", "wheel2", "gobo", "gobo2", "prism"]);
const ADVANCED_RE = /lamp|reset|fan|maint|display|dimmer ?curve|dim(mer)? mode|control|service|auto ?test|pan\/tilt ?mode|blackout while/i;
const isAdvanced = (a) => a.role === "control" || /_fine$/.test(a.role) || ADVANCED_RE.test(a.name || "");

// a rotation channel (gobo / prism spin) as ↺ ■ ↻ and slow -> fast, when
// its ranges say which way; else null and it stays a plain slider
const slowFirstName = (text) => !/decreas|fast\s*(to|->|→|-)\s*slow/i.test(text || "");
function rotateRow(a, heads) {
  const slots = a.slots || [];
  const ccw = slots.find((x) => /counter|anti|ccw|left/i.test(x.name));
  const cw = slots.find((x) => x !== ccw && /clockwise|\bcw\b|right/i.test(x.name));
  if (!ccw || !cw) return null;
  const stop = slots.find((x) => /stop|no rot|off|index|^0$/i.test(x.name));
  const cur = a.value;
  const dir = cur == null ? 0 : cur >= ccw.from && cur <= ccw.to ? -1 : cur >= cw.from && cur <= cw.to ? 1 : 0;
  const speed = h("input", { type: "range", min: 0, max: 100, value: 40, title: "Speed" });
  const inRange = (slot, s01) => { const f = slowFirstName(slot.name) ? s01 : 1 - s01; return Math.round(slot.from + f * (slot.to - slot.from)); };
  let d = dir;
  const send = (to) => {
    d = to;
    const v = to === 0 ? (stop ? stop.value : 0) : inRange(to < 0 ? ccw : cw, +speed.value / 100);
    sendAttrNow(a.role, v, heads);
    for (const b of row.querySelectorAll(".seg button")) b.classList.toggle("on", +b.dataset.d === to);
  };
  speed.addEventListener("input", () => { if (d) sendAttr(a.role, inRange(d < 0 ? ccw : cw, +speed.value / 100), heads); });
  const b = (label, to, title) => h("button" + (dir === to ? ".on" : ""), { type: "button", title, "aria-label": title, "data-d": to, onclick: () => send(to) }, label);
  const row = h("div.attr-rot", h("label", { title: a.role }, a.name || attrName(a.role)),
    h("span.seg", b("↺", -1, "Turn counter-clockwise"), b("■", 0, "Stop"), b("↻", 1, "Turn clockwise")),
    h("span.attr-speed", h("small", "Slow"), filled(speed), h("small", "Fast")));
  return row;
}

const strobeRole = (st) => {
  const roles = (st.pages || []).flatMap((p) => (p.attrs || []).map((a) => a.role));
  return ["strobe", "shutter"].find((x) => roles.includes(x)) || "";
};

const RANGE_RE = /rotat|speed|slow|fast|index|adjust|%|°|\bto\b|->|→|\d\s*-\s*\d/i;
function attrRow(a, heads = null) {
  if (/_rot$/.test(a.role) || (/^aux\d+$/.test(a.role) && /rotat/i.test(a.name || ""))) {
    const r = rotateRow(a, heads);
    if (r) return r;
  }
  const full = a.full || 255, slots = a.slots || [];
  const val = a.value === null || a.value === undefined ? null : a.value;
  const pct = (v) => (v / full * 100) + "%";
  const fill = h("div.fill", { style: { width: val === null ? "0%" : pct(val) } });
  const knob = h("div.knob", { style: { left: val === null ? "0%" : pct(val) }, hidden: val === null });
  const bar = h("div.hbar", { tabindex: 0, role: "slider", "aria-label": attrName(a.role), "aria-valuemin": 0,
    "aria-valuemax": full, "aria-valuenow": val ?? 0, title: "Drag, or use the arrow keys (Shift = 10). Double-click to clear." }, fill, knob);
  // two or three plain positions (a mode, a prism in or out): a key for each
  const few = slots.length > 1 && slots.length <= 3 && !slots.some((s) => RANGE_RE.test(s.name || ""));
  const show = (v) => (slots.length ? (slotAt(a, v) || {}).name || `DMX ${Math.round(v)}` : full > 255 ? `${Math.round(v / full * 100)}%` : String(Math.round(v)));
  const out = h("output", { title: val === null ? "" : `DMX ${Math.round(val)}` },
    val === null ? "–" : a.mixed ? "several" : show(val));
  const clear = () => run("set_attr_range", heads ? { attribute: a.role, clear: true, heads } : { attribute: a.role, clear: true }).then(loadAttributes);
  const row = h("div.attr" + (a.set ? ".set" : "") + (a.partial ? ".partial" : ""), { dataset: { role: a.role } },
    h("label", { title: a.partial ? `${a.role}: only ${a.heads} of the selection have it` : a.role },
      a.role === "wheel" && whitesOnly(a.slots) ? "White presets" : a.name && a.name !== a.role ? a.name : attrName(a.role)),
    few ? null : bar, few ? h("span.seg.attr-seg", ...slots.map((s) => h("button" + (val !== null && !a.mixed && val >= s.from && val <= s.to ? ".on" : ""), { type: "button",
      title: `DMX ${s.from}-${s.to}`, onclick: () => { sendAttrNow(a.role, s.value, heads).then(loadAttributes); } }, s.name))) : slots.length ? h("button.attr-pick", { type: "button", title: "Pick what the light does here", onclick: (e) => pickSlot(e.currentTarget) }, out, icon("caret")) : out,
    h("button.clr", { title: "Remove from the programmer", onclick: clear }, "×"));
  let cur = val ?? 0;
  const apply = (v) => {
    cur = Math.max(0, Math.min(full, Math.round(v)));
    fill.style.width = pct(cur);
    knob.style.left = pct(cur);
    knob.hidden = false;
    out.textContent = show(cur);
    out.title = `DMX ${cur}`;
    bar.setAttribute("aria-valuenow", cur);
    row.classList.add("set");
    sendAttr(a.role, cur, heads);
  };
  const fromPointer = (e) => {
    const r = bar.getBoundingClientRect();
    apply(Math.max(0, Math.min(1, (e.clientX - r.left) / r.width)) * full);
  };
  let dragging = false;
  // a finger: the bar only takes over once it moves sideways (8 px) - a
  // finger scrolling the list up or down passes through and changes nothing
  // (these values go straight to the lights); a tap still sets the value
  let touch = null;
  const start = (e) => {
    dragging = true;
    attrHeld = true;
    bar.setPointerCapture(e.pointerId);
    row.classList.add("drag");
    fromPointer(e);
  };
  bar.addEventListener("pointerdown", (e) => {
    if (e.pointerType === "touch") { touch = { id: e.pointerId, x: e.clientX, y: e.clientY }; return; }
    e.preventDefault();                     // no text selection, and keep focus for the arrow keys
    bar.focus({ preventScroll: true });
    start(e);
  });
  bar.addEventListener("pointermove", (e) => {
    if (dragging) { fromPointer(e); return; }
    if (!touch || e.pointerId !== touch.id) return;
    const dx = Math.abs(e.clientX - touch.x), dy = Math.abs(e.clientY - touch.y);
    if (dy > 8 && dy > dx) { touch = null; return; }       // a scroll
    if (dx > 8) { touch = null; start(e); }
  });
  bar.addEventListener("pointerup", (e) => {
    if (touch && e.pointerId === touch.id && !dragging) { touch = null; fromPointer(e); setTimeout(loadAttributes, 250); }
  });
  bar.addEventListener("pointercancel", () => { touch = null; });
  const end = () => {
    if (!dragging) return;
    dragging = false;
    attrHeld = false;
    attrKey = "";
    row.classList.remove("drag");
    setTimeout(loadAttributes, 250);
  };
  bar.addEventListener("pointerup", end);
  bar.addEventListener("pointercancel", end);
  bar.addEventListener("lostpointercapture", end);
  bar.addEventListener("dblclick", clear);
  let keyT = 0;
  bar.addEventListener("keydown", (e) => {
    const step = e.shiftKey ? 10 : 1;
    const d = { ArrowRight: step, ArrowUp: step, ArrowLeft: -step, ArrowDown: -step }[e.key];
    if (e.key === "Home") apply(0);
    else if (e.key === "End") apply(full);
    else if (d) apply(cur + d);
    else return;
    e.preventDefault();
    clearTimeout(keyT);
    keyT = setTimeout(loadAttributes, 600);
  });
  // a channel the file names the steps of: pick one by name, or slide through them
  function pickSlot(anchor) {
    const lit = (s) => row.classList.contains("set") && !a.mixed && cur >= s.from && cur <= s.to, dots = slots.some((s) => s.hex), gobos = /^gobo/.test(a.role) && !/_rot$/.test(a.role);
    menu(anchor, slots.map((s) => ({ label: `${lit(s) ? "✓ " : "  "}${s.name}`, hint: s.from === s.to ? `${s.from}` : `${s.from}–${s.to}`, icon: gobos ? goboIcon(goboRef(a.role, s)) : null, swatch: dots ? s.hex || "transparent" : null,
      run: () => { apply(s.value); attrKey = ""; setTimeout(loadAttributes, 150); } })));
  }
  if (slots.length) row.classList.add(few ? "choice" : "named");
  if (TEACHABLE.has(a.role) && !slots.length && !a.mixed) {
    return h("div.attr-wrap", row, h("div.wheel-teach", h("span", "The fixture file doesn't name its steps."), h("button.linkish", {
      type: "button", title: "Step through it on the real light and name each one (once for this model)",
      onclick: () => import("./teachwheel.js").then((m) => m.openTeachWheel(a.role, loadAttributes)),
    }, "Name them…")));
  }
  return row;
}

// ------------------------------------------------------- multi-head lights
// A Wave 360 has four heads (four tilts, four colour cells) on one address.
// Pick heads here and colour / attribute changes go to just those; "All"
// is the whole light again.
let cellsKey = "";
let cellsSel = "";

function renderProgCells() {
  const box = $("#prog-cells");
  const heads = selectionHeads();
  const sig = heads.map((x) => x.head_no).join(",");
  if (sig !== cellsSel) {                                            // a new selection starts on All
    cellsSel = sig;
    // ...unless the heads were picked in the 3D (a second click on the light)
    const want = state.pendingCells;
    state.cells = want && sig === String(want.head) ? [...want.cells] : [];
    state.pendingCells = null;
  }
  const n = Math.max(0, ...heads.map(headCount));
  // each head's colour now (the first light's), so you can see what you set
  const look = heads.length ? (state.looks || {})[heads[0].head_no] : null;
  const dots = Array.from({ length: n }, (_, i) => (look && look.cells && look.cells[i] && look.cells[i].hex) || "");
  const key = JSON.stringify([n, state.cells || [], dots, tab === "position"]);
  if (key === cellsKey) return;
  cellsKey = key;
  // the head chips sit in the programmer's title row (they used to be a
  // row of their own that pushed everything down when a light with heads
  // was picked); only the per-head tilt bar, on Position, is a row
  const row = $("#prog-heads");
  row.hidden = n < 2;
  box.hidden = true;
  if (n < 2) { state.cells = []; row.replaceChildren(); return; }
  const cur = new Set(state.cells || []);
  const set = (list) => {
    state.cells = list.length === n ? [] : [...new Set(list)].sort((a, b) => a - b);
    renderProgCells();
  };
  // a tap picks that head on its own (head 1, a colour, head 2, another
  // colour - each keeps its own); Ctrl / Shift + tap adds it to the others
  const pick = (k, ev) => {
    if (k === 0) return set([]);
    if (ev && (ev.ctrlKey || ev.metaKey || ev.shiftKey)) {
      if (cur.has(k)) cur.delete(k); else cur.add(k);
      return set([...cur]);
    }
    return set([k]);
  };
  const same = (list) => list.length === cur.size && list.every((k) => cur.has(k));
  const odd = Array.from({ length: n }, (_, i) => i + 1).filter((k) => k % 2);
  const even = Array.from({ length: n }, (_, i) => i + 1).filter((k) => !(k % 2));
  const more = (e) => menu(e.currentTarget, [
    { icon: "copy", label: "Copy head 1's colour to all", disabled: !dots[0], run: () => run("set_colour", { hex: dots[0] }) },
    { icon: "fan", label: "Spread a gradient", hint: `from head 1's colour to head ${n}'s`, disabled: !(dots[0] && dots[n - 1] && dots[0] !== dots[n - 1]),
      run: async () => { for (let k = 1; k <= n; k++) await run("set_colour", { hex: mixHex(dots[0], dots[n - 1], (k - 1) / (n - 1)), cell: [k] }, { silentError: true }); } },
  ]);
  row.title = cur.size ? `Changes go to head${cur.size > 1 ? "s" : ""} ${[...cur].sort((a, b) => a - b).join(", ")} only` : "Tap a head to colour it on its own (Ctrl/Shift + tap adds heads)";
  row.replaceChildren(...[h("span.prog-heads-k", "Heads"),
    h("span.seg.heads-seg",
      h("button" + (!cur.size ? ".on" : ""), { type: "button", "aria-pressed": String(!cur.size), title: "Every head of the light", onclick: () => pick(0) }, "All"),
      ...Array.from({ length: n }, (_, i) => h("button.cell-chip" + (cur.has(i + 1) ? ".on" : ""), {
        type: "button", "aria-pressed": String(cur.has(i + 1)),
        title: `Head ${i + 1} on its own - Ctrl or Shift + tap to add it to the heads already picked`,
        onclick: (ev) => pick(i + 1, ev) },
        dots[i] ? h("i.slot-dot", { style: { background: dots[i] } }) : null, String(i + 1)))),
    n >= 4 ? h("span.seg.heads-seg",
      h("button" + (same(odd) ? ".on" : ""), { type: "button", "aria-pressed": String(same(odd)), title: "Heads 1, 3…", onclick: () => set(odd) }, "Odd"),
      h("button" + (same(even) ? ".on" : ""), { type: "button", "aria-pressed": String(same(even)), title: "Heads 2, 4…", onclick: () => set(even) }, "Even")) : null,
    dots[0] ? h("button.btn.ghost.small.icon", { type: "button", title: "Copy a head's colour to all, spread a gradient", "aria-label": "More for the heads", onclick: more }, "⋯") : null,
    // tilt per head: a chip in this row, its sliders floating under it -
    // never a row of its own pushing the programmer down
    tab === "position" ? headBar(heads, n) : null,
  ].filter(Boolean));
  box.hidden = true;
}

const mixHex = (a, b, f) => "#" + [1, 3, 5].map((i) => Math.round(parseInt(a.slice(i, i + 2), 16) * (1 - f) + parseInt(b.slice(i, i + 2), 16) * f)
  .toString(16).padStart(2, "0")).join("");

// A light with a tilt per head (a Wave 360): its heads as a bar - tilt each
// head in degrees, or a wave through them - instead of raw channels.
function headBar(heads, n) {
  const hd = heads.find((x) => (x.map || []).filter((r) => r === "tilt").length > 1);
  if (!hd) return null;
  const tilts = (hd.map || []).filter((r) => r === "tilt").length;
  const span = (hd.span && hd.span[1]) || 270;
  const vals = (((state.snap && state.snap.programmer) || {}).values || {})[hd.head_no] || {};
  const deg = (v) => `${Math.round((v / 255 - 0.5) * span)}°`;
  const send = throttle((k, v) => run("set_attribute", { attribute: "tilt", value: v, cell: [k] }, { silentError: true }), 60);
  // folded by default: it is a lot of sliders above every tab (remembered)
  let open = false;
  try { open = localStorage.getItem("haze.headBar") === "1"; } catch { /* private window */ }
  return h("details.head-bar", { title: "Tilt each head (degrees from straight out)", open,
    ontoggle: (e) => { try { localStorage.setItem("haze.headBar", e.currentTarget.open ? "1" : ""); } catch { /* private window */ } } },
    h("summary.chip", `Tilt ▾`),
    // (it opens over the programmer, never pushing it down)
    h("div.head-bar-pop", ...Array.from({ length: tilts }, (_, i) => {
      const v = vals[`tilt@${i + 1}`] ?? 128;
      const out = h("small", deg(v));
      const input = h("input", { type: "range", min: 0, max: 255, value: v, "aria-label": `Head ${i + 1} tilt`,
        oninput: (e) => { out.textContent = deg(+e.target.value); send(i + 1, +e.target.value); } });
      return h("label.head-tilt", h("b", String(i + 1)), input, out);
    }),
    h("button.chip", { title: "A tilt wave through the heads (its angles and speed are on the Effects tab)",
      onclick: () => run("run_fx", { name: "range", heads: heads.map((x) => x.head_no), across: true,
        params: { tilt_a: -40, tilt_b: 40, pan_a: 0, pan_b: 0, speed: 0.25, spread: 360 } }, { toast: true }) }, "Wave")));
}

// ------------------------------------------------------ in the programmer
// What the programmer holds, by kind, each with its own x: clear just the
// colour (or the position...) without losing the rest.
const IN_GROUPS = [["intensity", "Dimmer"], ["colour", "Colour"], ["position", "Position"], ["beam", "Beam"], ["other", "Other"]];
const GROUP_OF = (() => {
  const m = {};
  for (const r of ["dimmer", "zone_dimmer", "shutter", "strobe"]) m[r] = "intensity";
  for (const r of ["red", "green", "blue", "white", "amber", "uv", "cyan", "magenta", "yellow", "wheel", "macro"]) m[r] = "colour";
  for (const r of ["pan", "tilt", "speed"]) m[r] = "position";
  for (const r of ["gobo", "gobo_rot", "prism", "zoom", "focus", "frost", "iris"]) m[r] = "beam";
  return m;
})();
let progInKey = "";
let looksKey = "";

function renderProgIn() {
  const box = $("#prog-in");
  const vals = ((state.snap && state.snap.programmer) || {}).values || {};
  const counts = {};
  const others = new Set();
  for (const row of Object.values(vals)) {
    const seen = new Set();
    for (const r of Object.keys(row)) {
      const base = r.replace(/@\d+$/, "").replace(/_fine$/, "");
      const g = GROUP_OF[base] || "other";
      if (g === "other") others.add(base);
      seen.add(g);
    }
    for (const g of seen) counts[g] = (counts[g] || 0) + 1;
  }
  // "Other" says what it is: the laser, special effects, or the light's own
  // channels (programs, speeds, spins)
  const otherName = [...others].every((r) => r.startsWith("laser")) ? "Laser"
    : [...others].every((r) => /^(fire|flame|co2|confetti|spark|fog|haze|fan|sfx)/.test(r)) ? "Effects"
      : "Own channels";
  const moving = ((state.snap && state.snap.fx) || []).some((f) => MOVE_FX.has(f.lib) && (f.from || "programmer") === "programmer");
  if (moving && !counts.position) counts.position = 0;
  // the effects you started (not a cue's, a button's or the timeline's)
  const mineFx = ((state.snap && state.snap.fx) || []).filter((f) => (f.from || "programmer") === "programmer");
  // the colours held (up to five, most used first) and the levels, so the
  // bar shows what is kept and not only that something is
  const seen = new Map(), levels = [];
  for (const row of Object.values(vals)) {
    const hex = mixedHex(row);
    if (hex) seen.set(hex, (seen.get(hex) || 0) + 1);
    if (typeof row.dimmer === "number") levels.push(row.dimmer);
  }
  const dots = [...seen].sort((a, b) => b[1] - a[1]).slice(0, 5).map(([c]) => c);
  const lo = Math.min(...levels), hi = Math.max(...levels);
  const key = JSON.stringify([counts, otherName, mineFx.map(fxName), dots, lo, hi]);
  if (key === progInKey) return;          // redraw only on change: keeps the x clickable
  progInKey = key;
  const groups = IN_GROUPS.filter(([g]) => g in counts).map(([g, l]) => [g, g === "other" ? otherName : l]);
  const some = groups.length > 0 || mineFx.length > 0;
  const kinds = groups.length + (mineFx.length ? 1 : 0);
  box.hidden = false;
  box.classList.toggle("many", kinds > 3);
  // what you changed, by family: its picture, what it is, how many lights,
  // and × to take it back.  Always in the foot row beside Clear: a row of
  // its own pushed the panel down the moment anything was set
  const part = (g, pic, label, small, title, x) => h("span.prog-in-chip", { dataset: { g }, title }, h("i.pi-pic", { "aria-hidden": "true" }, pic),
    h("span.pi-t", h("b", label), h("small", small)), h("button.x", x, "×"));
  const lights = (n) => `${n} light${n === 1 ? "" : "s"}`;
  const pic = { intensity: () => h("i.pi-level", { style: { height: `${Math.max(8, hi)}%` } }), colour: () => h("span.pi-dots", ...(dots.length ? dots : ["transparent"]).map((c) => h("i", { style: { background: c } }))) };
  box.replaceChildren(...(some ? [
    ...groups.map(([g, label]) => part(g, pic[g] ? pic[g]() : icon({ position: "aim", beam: "beam" }[g] || "sliders"),
      g === "intensity" && levels.length ? `Level ${lo === hi ? hi : `${lo}–${hi}`}%` : label, counts[g] ? lights(counts[g]) : "moving",
      counts[g] ? `You changed the ${label.toLowerCase()} of ${lights(counts[g])}. It goes into what you save next. × takes just that back.` : `${label}: a movement is running`,
      { "aria-label": `Clear ${label.toLowerCase()} only`, title: `Clear ${label.toLowerCase()} only`, onclick: () => run("clear_attrs", { group: g }) })),
    mineFx.length ? part("fx", icon("wave"), mineFx.length === 1 ? fxName(mineFx[0]) : `${mineFx.length} effects`, mineFx.length === 1 ? "effect, running" : "running", mineFx.map(fxName).join(", "),
      { "aria-label": "Stop the effects you started", title: "Stop the effects you started - the lights keep their colour, level and position (cues' and buttons' effects keep playing)",
        onclick: () => run("stop_fx", { programmer: true }, { toast: true }) }) : null].filter(Boolean)
    : [h("span.prog-in-none", "Nothing changed yet. What you set shows here, ready to save.")]));
  fitProgIn();
  // the actions at the foot of the programmer (Make a button… sits next to
  // Record cue… on every tab): live only when there is something to keep
  const any = some;
  $("#prog-clear").disabled = !any;
  $("#prog-record").disabled = !any;
  // Update: the cue that is on in the focused playback, by name
  const upd = $("#prog-update");
  const on = cueOn();
  upd.disabled = !any || !on;
  const label = on ? `Update ${on.name}` : "Update";
  const lab = upd.querySelector("span");
  if (lab && lab.textContent !== label) lab.textContent = label;
  upd.title = on ? `Merge the programmer into ${on.name}, in cue list ${on.pb} - what you didn't touch stays` : "Update: press GO on a cue list first - it merges into the cue that is on";
  // a greyed-out button says why (a disabled button shows no tooltip everywhere)
  const why = !any ? "Nothing to record yet: select lights and set a level, colour or position (or start an effect)."
    : !hasSel() ? "Select the lights to make a button of them." : "";
  // (the why is the greyed button's own tooltip: a line of text under the
  // buttons that came and went moved the whole panel)
  $("#prog-record").title = any ? "Save what is on the lights: as a button, as the next cue, or both" : why;
  for (const b of [$("#prog-clear")]) {
    if (b.dataset.title === undefined) b.dataset.title = b.title;
    b.title = (b.id === "prog-clear" ? !any : why) ? why || b.dataset.title : b.dataset.title;
  }
  const w = $("#prog-why");
  if (w) w.textContent = "";
}

// Never a chip cut in half: with little room (the Copilot open, a small
// screen) they drop the count, then the words, then Clear and Update theirs.
function fitProgIn() {
  const foot = $("#prog-acts"), box = $("#prog-in");
  for (const t of ["t1", "t2", "t3"]) foot.classList.remove(t);
  for (const t of ["t1", "t2", "t3"]) {
    if (box.scrollWidth <= box.clientWidth + 1) return;
    foot.classList.add(t);
  }
}

// the cue that is on in the focused playback (what Update merges into)
function cueOn() {
  const n = focusedPlayback();
  const pb = ((state.snap && state.snap.playbacks) || []).find((p) => p.n === n);
  const c = pb && pb.index >= 0 ? (pb.stack || [])[pb.index] : null;
  return c ? { pb: n, cue: c.n, name: c.name || `Cue ${c.n}` } : null;
}

// a button holding some of the selected lights: say so, with a Turn off
let heldKey = "";
function renderHeld() {
  const box = $("#prog-held");
  if (!box) return;
  const held = (state.lite && state.lite.held) || (state.snap && state.snap.held) || [];
  const mine = new Set(sel());
  const hit = held.filter((b) => b.heads.some((n) => mine.has(n)));
  const key = JSON.stringify(hit);
  if (key === heldKey) return;
  heldKey = key;
  box.hidden = !hit.length;
  box.replaceChildren(...hit.map((b) => h("div.prog-held-row",
    h("span", "🔒 ", h("b", `“${b.label}”`), ` holds ${b.heads.filter((n) => mine.has(n)).length === 1 ? "this light" : "these lights"} - turn it off to change them.`),
    h("button.btn.small", { onclick: () => run("quick_press", { id: b.id, down: true }, { toast: true }) }, "Turn it off"))));
}
on("lite", renderHeld);
on("snapshot", renderHeld);
on("selection", renderHeld);

// a button opened in the programmer (Buttons -> a button -> Open in the
// programmer): change it on stage, then Update button
let editKey = "";
function renderEditing() {
  const box = $("#prog-editing");
  if (!box) return;
  const q = (state.snap && state.snap.quick) || {};
  const b = q.editing ? (q.buttons || []).find((x) => x.id === q.editing) : null;
  const key = b ? b.id + b.label : "";
  if (key === editKey) return;
  editKey = key;
  box.hidden = !b;
  box.replaceChildren(...(b ? [h("div.prog-held-row",
    h("span", "✎ Editing the button ", h("b", `“${b.label}”`), " - change its lights here, then update it."),
    h("button.btn.small.primary", { onclick: () => run("quick_update", { id: b.id }, { toast: true }) }, "Update button"),
    h("button.btn.small", { onclick: () => run("quick_update", { cancel: true }) }, "Cancel"))] : []));
}
on("snapshot", renderEditing);
on("openprogrammer", () => import("../shell/workspaces.js").then((m) => m.usePage("program")).catch(() => {}));

// What goes in a button made from the programmer: each family the
// programmer holds for these lights, on by default; a colour-only button
// stacks over a movement button and changes only the colour.
const KEEP = [["intensity", "Brightness"], ["colour", "Colour"], ["position", "Position / movement"], ["beam", "Beam (gobo, zoom…)"]];
function familiesFor(heads) {
  const vals = ((state.snap && state.snap.programmer) || {}).values || {};
  const have = new Set();
  for (const n of heads) {
    for (const r of Object.keys(vals[n] || {})) {
      const g = GROUP_OF[r.replace(/@\d+$/, "").replace(/_fine$/, "")];
      if (g && g !== "other") have.add(g);
    }
  }
  const set = new Set(heads);
  for (const f of (state.snap && state.snap.fx) || []) {
    if ((f.from || "programmer") !== "programmer" || !(f.heads || []).some((n) => set.has(n))) continue;
    have.add(MOVE_FX.has(f.lib) || f.lib === "roam" || f.lib === "shape" ? "position"
      : /colour|rainbow|alternate/.test(f.lib || "") ? "colour" : /dimmer|pulse|breathe|sparks|strobe/.test(f.lib || "") ? "intensity" : "beam");
  }
  return have;
}

// the buttons page open now (Make a button offers it first), and the pages
// there are: with buttons, a name or a grid of their own (1-4 always)
let buttonsPage = 1;
on("qbpage", (p) => { buttonsPage = +p || 1; });
function buttonPages() {
  const q = (state.snap && state.snap.quick) || {};
  const names = q.names || {};
  const there = new Set([...(q.buttons || []).map((b) => b.page),
    ...Object.entries(names).filter(([, v]) => v).map(([k]) => +k), ...Object.keys(q.layout || {}).map(Number)]);
  const last = Math.max(4, ...there);
  const out = [];
  for (let p = 1; p <= last; p++) if (p <= 4 || there.has(p)) out.push([p, names[p] || `Page ${p}`]);
  return out;
}

// what the selected lights do now, as a button that holds them
// (`cue`: a cue list, for the same thing as its next cue too)
export async function makeHoldButton({ cue = 0 } = {}) {
  const heads = sel();
  if (!heads.length) { toast("Select the lights first"); return; }
  const have = familiesFor(heads);
  const keep = new Set(have.size ? have : KEEP.map(([k]) => k));
  const lights = `${heads.length} light${heads.length === 1 ? "" : "s"}`;
  const name = h("input", { type: "text", maxlength: 24, placeholder: "Empty: named after its colour and movement", onkeydown: (e) => { if (e.key === "Enter") { e.preventDefault(); $("#hold-make").click(); } } });
  let toPage = buttonPages().some(([p]) => p === buttonsPage) ? buttonsPage : 1;
  const where = h("div.chip-row");
  const drawWhere = () => where.replaceChildren(...buttonPages().map(([p, l]) => h("button.chip" + (p === toPage ? ".on" : ""),
    { type: "button", onclick: () => { toPage = p; drawWhere(); } }, l)));
  drawWhere();
  const what = h("div.chip-row");
  const sum = h("span.qe-note");
  const row = (label, ...kids) => h("div.qe-row", h("div.qe-label", label), h("div.qe-body", ...kids));
  const draw = () => {
    what.replaceChildren(...KEEP.map(([k, l]) => h("button.chip" + (keep.has(k) ? ".on" : ""), { type: "button",
      disabled: !have.has(k) && have.size > 0, title: have.has(k) ? "" : "The programmer has none of this for these lights",
      "aria-pressed": String(keep.has(k)), onclick: () => { if (keep.has(k)) keep.delete(k); else keep.add(k); draw(); } }, l)));
    const words = KEEP.filter(([k]) => keep.has(k)).map(([, l]) => l.split(" ")[0]);
    sum.textContent = keep.size ? `The button: ${words.join(" + ")} · ${lights}.` : "Pick at least one.";
  };
  draw();
  const body = h("div.qe", nowPic(heads),
    row("Name", name),
    row("What goes in", what, sum),
    row("On the page", where),
    h("p.quiet", "Buttons lie on top of each other: a colour button pressed over a moving one changes the colour, and it keeps moving."));
  const ok = await new Promise((resolve) => {
    const close = modal({ title: cue ? "Make a button and a cue" : "Make a button", body, onClose: () => resolve(false), foot: [h("span.grow"),
      h("button.btn", { onclick: () => { resolve(false); close(); } }, "Cancel"),
      // answer first: closing the window counts as Cancel (onClose), and
      // whichever answer comes first is the one that counts
      h("button.btn.primary", { id: "hold-make", onclick: () => { if (!keep.size) return; resolve(true); close(); } }, "Make it")] });
  });
  if (!ok) return;
  const groups = (state.snap && state.snap.groups) || [];
  const set = new Set(heads);
  const g = groups.find((x) => x.heads.length === set.size && x.heads.every((n) => set.has(n)));
  const all = keep.size === KEEP.length;
  // (the cue first: the button takes what it holds out of the programmer)
  if (cue && !(await run("record_cue", { playback: cue, name: name.value.trim(), keep: true })).ok) return;
  const r = await run("quick_from_programmer", { label: name.value.trim(),
    ...(all ? {} : { keep: [...keep] }), ...(g ? { group: g.n } : { heads }), page: toPage });
  if (r.ok) toast(cue ? `The next cue in cue list ${cue}, and ${r.summary}` : r.summary, "ok", 6000);
}

// ----------------------------------------------------------------- looks
function renderLooks(force = false) {
  const pals = (state.snap && state.snap.palettes) || {};
  // (the selection and its values too: a tile shows whether the selection holds it)
  const key = JSON.stringify([pals, (state.snap && state.snap.presets) || [], ($("#look-search") || {}).value,
    selected(), ((state.snap && state.snap.programmer) || {}).values || {}]);
  if (!force && key === looksKey) return;  // (same: Record stays put under the pointer)
  looksKey = key;
  const kinds = ["colour", "position", "beam"], have = familiesFor(sel());
  // each family's own saved ones, as tiles on its tab, with a tile to
  // save the current one
  for (const kind of kinds) {
    const strip = $(`.palette-strip[data-kind=${kind}]`);
    if (!strip) continue;
    // only what the selected lights can take (no gobo wheel: no saved
    // gobos); nothing selected: all of them
    const fit = (pals[kind] || []).filter((p) => paletteFits(p) !== false);
    const save = !have.has(kind) ? null : h("button.pool-tile.pool-add", { type: "button", title: `Keep the ${kind} these lights have now, by name`, onclick: () => savePalette(kind) }, "+ Save this one");
    // (some are kept, but on lights of another kind: said, not just missing)
    const other = (pals[kind] || []).length;
    strip.replaceChildren(...(fit.length ? fit.map((p) => paletteTile(kind, p)) : save ? [] : [other && hasSel() ? null : noneYet(kind)].filter(Boolean)), ...(save ? [save] : []),
      ...(!fit.length && other && hasSel() ? [h("p.muted.small.pool-none", `${other === 1 ? "The one you saved is" : `The ${other} you saved are`} for other kinds of light.`)] : []));
  }
  const presets = (state.snap && state.snap.presets) || [];
  // a search box once there are enough looks to need one
  const search = $("#look-search");
  search.hidden = presets.length < 7;
  const q = search.hidden ? "" : search.value.trim().toLowerCase();
  const shown = q ? presets.filter((p) => [p.name, ...(p.tags || []), ...(p.type_labels || p.types || [])].join(" ").toLowerCase().includes(q)) : presets;
  $("#preset-list").replaceChildren(...(shown.length ? shown.map(lookTile)
    : presets.length ? [h("p.muted.small", `No look matches “${q}”.`)] : [h("div.looks-none",
      h("p", h("b", "No looks yet")), h("p.muted", "Set colours, positions or a movement on some lights, then Save… as a look. Or start from a dozen made for the lights you have."),
      h("button.btn", { type: "button", onclick: openStarters }, "Starter looks…"))]));
  $("#starters-btn").hidden = !presets.length;
}

// A look's tile: its colours, name and what it holds; tap plays it.
function lookTile(p) {
  const more = h("button.look-more", { "aria-label": `${p.name} options`, title: "Its name, update it, make a button, delete",
    onclick: (e) => {
      e.stopPropagation();
      menu(e.currentTarget, [
        top({ pic: rigThumb({ look: p.n }), name: p.name, small: [...(p.tags || []), count(p.heads, "light")].join(" · "), rename: (name) => run("rename_preset", { preset: p.n, name }) }),
        { icon: "update", label: "Update to what is on the lights now", run: () => changeSaved("look", p.n, p.name, () => run("record_preset", { name: p.name, preset: p.n }, { toast: true })) },
        { icon: "button", label: "Make a button for it", run: () => makeLookButton(p) },
        (p.types || []).length ? { icon: "play", label: `Play on every ${(p.type_labels || p.types).join(" / ")}`, hint: "any light of these kinds",
          run: () => run("include_preset", { preset: p.n, on: "types" }, { toast: true }) } : null,
        usedItem("look", p.n, p.name),
        { head: "Only a part of it" },
        partKeys(p.name, (k) => run("include_preset", { preset: p.n, parts: [k] }, { toast: true })),
        "-",
        { icon: "bin", label: "Delete…", danger: true, run: () => deleteSaved("look", p.n, p.name, () => run("delete_preset", { preset: p.n })) },
      ]);
    } }, "⋯");
  return h("div.look", { dataset: { peek: JSON.stringify({ look: p.n }) } },
    h("button.look-play", { title: `Play ${p.name}${hasSel() ? " on the selected lights" : ` on its ${count(p.heads, "light")}`}`,
      onclick: () => run("include_preset", { preset: p.n }, { toast: true }) },
    h("div.look-pic", rigThumb({ look: p.n })),
    h("b", p.name),
    h("small", [...(p.tags || []), `${p.heads} light${p.heads === 1 ? "" : "s"}`].join(" · "))),
    more);
}

async function makeLookButton(p) {
  const q = (state.snap && state.snap.quick) || { buttons: [], slots: 24 };
  const taken = new Set(q.buttons.filter((b) => b.page === 1).map((b) => b.slot));
  let slot = 1;
  while (taken.has(slot) && slot <= (q.slots || 24)) slot++;
  if (slot > (q.slots || 24)) { toast("Buttons page 1 is full", "bad"); return; }
  const r = await run("quick_set", { page: 1, slot, button: { kind: "preset", label: p.name.slice(0, 24), preset: p.n,
    tint: (p.hexes && p.hexes[0]) || undefined } });
  if (r.ok) toast(`Button 1.${slot}: ${p.name}`, "ok");
}

export async function saveLook() {
  const parts = [["intensity", "Level"], ["colour", "Colour"], ["position", "Position"], ["beam", "Beam"],
    ["fx", "Effects & movements"], ["other", "Other"]];
  const on = new Set(parts.map(([k]) => k));
  const name = h("input", { type: "text", placeholder: "e.g. Opening sweep", maxlength: 32 });
  const chipsBox = h("div.chip-row");
  const draw = () => chipsBox.replaceChildren(...parts.map(([k, label]) => h("button.chip" + (on.has(k) ? ".on" : ""), {
    type: "button", onclick: () => { if (on.has(k)) on.delete(k); else on.add(k); draw(); } }, label)));
  draw();
  const held = hasSel() ? sel() : Object.keys(((state.snap && state.snap.programmer) || {}).values || {}).map(Number);
  const go = async () => {
    const r = await run("record_preset", { name: name.value.trim(), include: [...on] }, { toast: true });
    if (r.ok) close();
  };
  name.addEventListener("keydown", (e) => { if (e.key === "Enter") go(); });
  const close = modal({
    title: "Save look",
    body: h("div.qe", nowPic(held),
      h("div.qe-row", h("div.qe-label", "Name"), h("div.qe-body", name)),
      h("div.qe-row", h("div.qe-label", "What goes in"), h("div.qe-body", chipsBox)),
      h("p.quiet", hasSel()
        ? "The selected lights, as they are now. Played later with nothing selected, it goes to these same lights."
        : "Every light with something in the programmer, and the effects running on them.")),
    foot: [h("button.btn", { onclick: () => close() }, "Cancel"), h("button.btn.primary", { onclick: go }, "Save look")],
  });
}

// A palette tile: lit while the selection holds it.  Tap: put it on the
// selection; tap a lit one: take it off again (that part of the programmer,
// for these lights).  Right-click / long-press: update, rename, delete.
function wireTools() {
  // FLIP / MIRROR on the Position tab
}

// ------------------------------------------------------------------ tabs
function showTab(name) {
  tab = name;
  renderWheels(name);
  $$("#prog-tabs button").forEach((b) => b.setAttribute("aria-selected", String(b.dataset.tab === name)));
  $$("#prog-body .tab-pane").forEach((p) => { p.hidden = p.dataset.pane !== name; });
  renderHeader();
  renderProgCells();                               // (the tilt per head shows on Position)
  if (["beam", "colour", "position"].includes(name)) loadAttributes();
  renderMayStayDark();
  if (name === "fx") { loadFx(); wake(); }
  if (["colour", "position", "beam"].includes(name)) renderLooks(true);   // (each family's palettes)
  if (name === "desk") { renderLooks(true); renderPools(true); renderSavedFx(true); wake(); }
  if (name === "colour") renderColour();
  if (name === "laser" || name === "sfx") {
    loadAttributes();
    import("./fxpanel.js").then((m) => m.renderFxPane(name, attrState));
  }
  try { localStorage.setItem("haze.progtab", name); } catch (e) { /* ignore */ }
}

function wireActs() {
  if (window.ResizeObserver) { let w = 0; new ResizeObserver(([e]) => { const now = Math.round(e.contentRect.width); if (now !== w) { w = now; fitProgIn(); } }).observe($("#prog-acts")); }
  // the foot's keys get their icons (icons.js), as on a pro desk
  $("#prog-clear").prepend(icon("clear"));
  const upd = $("#prog-update");
  upd.replaceChildren(icon("update"), h("span", "Update"));
  upd.addEventListener("click", () => {
    const on = cueOn();
    if (on) run("record_cue", { playback: on.pb, cue: on.cue, mode: "merge" }, { toast: true });
  });
  const rec = $("#prog-record");
  rec.textContent = rec.textContent.replace(/^●\s*/, "");
  rec.prepend(icon("rec"));
  // Clear: the programmer's contents go from the screen the moment it is touched
  pressNow($("#prog-clear"), () => {
    $("#prog-in").replaceChildren();
    progInKey = "";
    fitProgIn();
    run("clear_programmer");
  });
  $("#prog-record").addEventListener("click", (e) => saveMenu(e.currentTarget));
}

// The one Save (the programmer's foot): what is on the lights, as whatever
// you want back - a button, a cue, a look, a saved colour, an effect.  What can't be
// saved now says why.
export function saveMenu(anchor) {
  const pb = focusedPlayback() || 1;
  const pbs = (state.snap && state.snap.playbacks) || [];
  const stack = ((pbs.find((p) => p.n === pb) || {}).stack || []);
  const next = `cue ${stack.length + 1} in cue list ${pb}`;
  const nextCue = () => run("record_cue", { playback: pb }, { toast: true });
  const noSel = !hasSel();
  const first = "select the lights first";
  const have = familiesFor(sel());
  const saved = (kind, label, words) => ({ icon: { colour: "colour", position: "aim", beam: "beam" }[kind], label, disabled: noSel || !have.has(kind),
    hint: noSel ? first : have.has(kind) ? words : `no ${kind} set on these lights`, run: () => savePalette(kind) });
  const fx = savable();
  menu(anchor, [
    { head: "To play it" },
    cards([
      { icon: "button", label: "As a button…", hint: noSel ? first : "one tap brings it back", disabled: noSel, run: () => makeHoldButton() },
      { icon: "go", label: "As the next cue", hint: next, run: nextCue },
      { icon: "both", label: "A button and the next cue", hint: noSel ? first : "both at once", disabled: noSel, run: () => makeHoldButton({ cue: pb }) },
      { icon: "cues", label: "A cue, with its options…", hint: "which list, where, its times", run: () => openCueDialog(pb) },
    ]),
    { head: "To use again, on the Saved page" },
    cards([
    { icon: "save", label: "As a look…", hint: "all of it, by name", run: saveLook },
    saved("colour", "As a saved colour…", "the colour alone"),
    saved("position", "As a saved position…", "where they point"),
    saved("beam", "As a saved beam…", "gobo, zoom, focus"),
    { icon: "wave", label: "As an effect…", disabled: !fx, hint: fx ? "the one that runs, with its knobs" : "start one on these lights first",
      run: () => saveEffect() },
    ]),
  ]);
}

export function initProgrammer() {
  // every tab sizes its big parts (fader, colour wheel, map, pad) from the
  // height there is: app.css --ph
  const body = $("#prog-body");
  if (body && window.ResizeObserver) new ResizeObserver(() => body.style.setProperty("--ph", `${body.clientHeight}px`)).observe(body);
  wireActs();
  intFader = vfader($("#int-fader"), { min: 0, max: 100, onInput: (v) => { $("#int-num").textContent = String(v); sendIntensity(v); } });
  // Full and Out under the level
  // (they act when touched, and the level shows it at once)
  const level = (v) => { if (!hasSel()) { toast("Select lights first"); return; } intFader.set(v); $("#int-num").textContent = String(v); sendIntensity(v); };
  pressNow($("#int-full"), () => level(100));
  pressNow($("#int-out"), () => level(0));
  // double-click the level bar: full (drag it for the rest)
  $("#int-fader").addEventListener("dblclick", () => { if (!hasSel()) { toast("Select lights first"); return; } sendIntensity(100); });
  $("#locate-btn").addEventListener("click", () => run("locate"));
  const hl = $("#hl-btn");
  hl.addEventListener("click", (e) => {
    const cur = (state.snap && state.snap.highlight) || {};
    run("highlight", { state: !cur.on, solo: e.shiftKey || (cur.on ? cur.solo : false) }, { toast: true });
  });
  // (shown only while it is on, lit, to turn it off: the Lights ⋯ and H turn it on)
  const syncHl = () => {
    const cur = (state.snap && state.snap.highlight) || {};
    hl.hidden = !cur.on;
    hl.textContent = cur.on && cur.solo ? "Solo" : "Highlight";
  };
  on("snapshot", syncHl);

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
  wireTools();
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
  $("#look-search").addEventListener("input", () => renderLooks(true));
  $("#starters-btn").addEventListener("click", openStarters);
  $$("#prog-tabs button").forEach((b) => b.addEventListener("click", () => showTab(b.dataset.tab)));
  initWheels();
  initEffects();
  // the desk opens on Saved (looks, colours, positions, beams) every time
  showTab("desk");

  const refresh = () => {
    renderHeader();
    renderProgIn();
    renderProgCells();
    renderIntensity();
    if (tab === "colour") renderColour();
    if (tab === "fx") renderRunning();
    if (["colour", "position", "beam", "desk"].includes(tab)) renderLooks();
    if (tab === "desk") { renderPools(); renderSavedFx(); }
  };
  on("snapshot", () => {
    refresh();
    if (["beam", "colour", "position", "laser", "sfx"].includes(tab)) loadAttributes();
  });
  on("lite", refresh);
  on("selection", () => {
    refresh();
    if (["beam", "colour", "position", "laser", "sfx"].includes(tab)) loadAttributes();
  });
  on("looks", () => { renderProgCells(); });
  // heads of a multi-head light picked in the 3D (a second click on the light), in this
  // window or the 3D's own window
  const cellsPicked = (m) => {
    if (!m || !Array.isArray(m.cells)) return;
    const sel = selectionHeads().map((x) => x.head_no);
    if (sel.length === 1 && sel[0] === m.head) { state.cells = [...m.cells]; cellsSel = String(m.head); cellsKey = ""; }
    else state.pendingCells = { head: m.head, cells: [...m.cells] };
    renderProgCells();
  };
  on("cells", cellsPicked);
  try { new BroadcastChannel("haze.cells").onmessage = (ev) => cellsPicked(ev.data); } catch (e) { /* an old browser */ }
  void patch; void select;
}
