// The window for one button: what it does, how it looks, its key and MIDI pad, and
// trying it before it is saved.

import { onCC, onNote, setWebMidi, webMidiInputs, webMidiOn, webMidiSupported } from "../connect/webmidi.js";
import { run } from "../core/actions.js";
import { post } from "../core/api.js";
import { keys, top } from "../core/menuparts.js";
import { shortcutsOn } from "../core/shortcuts.js";
import { emit, state } from "../core/store.js";
import { $, $$, count, grab, h, menu, modal, popup, toast } from "../core/ui.js";
import { stepEditor, stepsMissing } from "../play/steplist.js";
import { rateKeys } from "../program/ratepick.js";
import { rigThumb } from "../rig/rigthumb.js";
import { hasLaser } from "../shell/extras.js";
import { controlTile, faderHome } from "./qbcontrols.js";
import { layoutOf, pageName, pageSlots, paintTile, tileContent, tileFit } from "./qbface.js";
import { chips, kindPicker, pair, pickList, row, seg, slider, swatches } from "./qbform.js";
import {
  autoName, BASE_KINDS, CONTROL, COVERS, EDITABLE, FADES, fromButton, FX_GROUPS, FX_KINDS, FX_TYPES, fxName, icon,
  ICONS, KIND_NAME, kindOf, MOVES, NO_TARGET, ONE_SHOT, ORDERS, PACED, PAGE_TILES, PATTERNS, RESERVED, saved, SPLITS,
  SWATCH, TINTS, typeOf, usualMode,
} from "./qbkinds.js";
import { pageChoices, tileOf } from "./qbpages.js";
import { isTitle } from "./qbplace.js";
import {
  autoGroups, desk, dockPanel, editing, groups, leavePanel, NO_QUANT, page, quick, setSetup, targetHeads, touched,
} from "./quickbuttons.js";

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

// A button as it will look, from the editor's settings: no id, so its
// picture is worked out from them (what the stage shows now, when that is
// what it will take).
function drawnAs(s) {
  const b = toButton(s);
  if (s.from === "stage" && s.recapture && b.capture) {
    b.now = targetHeads(s.target).map((n) => state.looks[n]).filter(Boolean).map((l) => [l.n, l.a, l.hex, l.pan, l.tilt, (l.beam || {}).zoom]);
    b.kind = "custom";
  }
  return b;
}

// The Look part of the editor: a live preview of the tile, then its
// colour, size, shape, fill, text, details, blinking and icon.
const SHAPES = [["rounded", "Rounded"], ["square", "Square"], ["pill", "Pill"], ["circle", "Circle"]];

const FILLS = [["outline", "Like the page", "As the other buttons of this page (View, or Grid…)"], ["lights", "The lights", "A picture of what the lights do"],
  ["solid", "Solid colour", "Its colour and its name, no picture"], ["glow", "Glow", "A soft glow in its colour all the time"]];

const TEXTS = [["s", "S"], ["m", "M"], ["l", "L"], ["xl", "XL"]];

function lookSection(s, slot, btn, draw) {
  const lay = layoutOf(page);
  const b = drawnAs(s);
  // the shape it has on the page, at a size the panel has room for (two side by side)
  const cell = $("#qb-grid .qbtn:not(.qwide):not(.qbig)"), at = cell && cell.getBoundingClientRect();
  const cw = at && at.width ? at.width : 120, ch = at && at.height ? at.height : 90;
  const w = s.w * cw + (s.w - 1) * 4, t = s.h * ch + (s.h - 1) * 4, fits = Math.min(1, 148 / w, 132 / t);
  const prev = (on) => {
    const el = CONTROL.has(b.kind) ? paintTile(controlTile({ ...b, id: "draft" }), b)
      : paintTile(h("div.qbtn" + (b.kind === "label" ? ".qlabel" + (b.sits === "side" ? ".qside" : "") : b.kind === "estop" ? ".qestop" : "") + (on ? ".on" : ""), { "aria-hidden": "true" }, ...(b.kind === "label" ? [h("b", b.label)] : tileContent(b))), { ...b, page });
    el.classList.add(...(s.h > 1 ? ["qbig"] : s.w > 1 ? ["qwide"] : []));
    el.style.width = `${Math.round(w * fits)}px`;
    el.style.height = `${Math.round(t * fits)}px`;
    return el;
  };
  // (a heading, a fader, a tap that is over at once: nothing to show on or off)
  const both = !ONE_SHOT.has(b.kind) || b.kind === "preset";
  const used = (x) => quick().buttons.some((o) => o.page === page && o.slot === x && !(btn && o.id === btn.id));
  const fit = tileFit(slot, [s.w, s.h], lay.cols, lay.cols * lay.rows, used);
  const warn = (s.w > 1 || s.h > 1) && (!fit || fit.w < s.w || fit.t < s.h)
    ? h("span.qe-note" + (fit ? ".warn" : ""), !fit ? "The buttons in its way move over to the next free places when you save."
      : "It reaches the edge of the page: it shows as big as fits.")
    : null;
  const toggle = (k, label, title) => h("button.chip" + (s[k] ? ".on" : ""), { type: "button", title,
    "aria-pressed": String(!!s[k]), onclick: () => { s[k] = !s[k]; draw(); } }, label);
  return h("div.qe-look",
    h("div.qe-preview", h("div.qe-prev-pair", prev(false), both ? h("span.muted.small", "off") : null),
      both ? h("div.qe-prev-pair", prev(true), h("span.muted.small", "on")) : null),
    row("Colour", swatches(TINTS, s.tint, (c) => { s.tint = c; draw(); }, { none: "Auto" })),
    row("Size", pair("Across", seg([[1, "1"], [2, "2"], [3, "3"], [4, "4"]], s.w, (v) => { s.w = v; draw(); })),
      pair("Down", seg([[1, "1"], [2, "2"], [3, "3"], [4, "4"]], s.h, (v) => { s.h = v; draw(); })),
      warn),
    row("Shape", seg(SHAPES, s.shape, (v) => { s.shape = v; draw(); })),
    row("Shows", seg(FILLS, s.fill, (v) => { s.fill = v; draw(); })),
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

// What a button can have done to it - in its right-click menu and in the ⋯
// beside its settings (`done`: they close)
export const duplicate = async (b) => {
  if (b.at) {                               // beside it, else under it
    const l = layoutOf(b.page), [x, y, w, t] = b.at, at = x + 2 * w <= l.cols ? [x + w, y, w, t] : [x, Math.min(l.rows - t, y + t), w, t];
    return run("quick_move", { page: b.page, slot: b.slot, at, copy: true });
  }
  const taken = new Set(quick().buttons.filter((x) => x.page === b.page).map((x) => x.slot));
  let to = 1;
  while (taken.has(to) && to <= pageSlots(b.page)) to++;
  if (to > pageSlots(b.page)) { toast("This page is full", "bad"); return { ok: false }; }
  return run("quick_move", { page: b.page, slot: b.slot, to_slot: to, copy: true });
};

const editInProgram = async (b) => {
  if (!(await run("quick_edit", { id: b.id }, { toast: true })).ok) return false;
  leavePanel();
  if (document.documentElement.dataset.window) setSetup(false);
  emit("openprogrammer");
  return true;
};

export const clearButton = async (b) => (await run("quick_set", { page: b.page, slot: b.slot, clear: true, ...(isTitle(b) ? { row: true } : {}) })).ok;

const andThen = (act, done) => async () => { if (await act() && done) done(); };

// Edit: right-click a button to copy its look onto others
let lookClip = null;

const lookOf = (b) => Object.fromEntries(["tint", "shape", "fill", "text", "plain", "blink", "icon_only", "icon", "w", "h", "size"]
  .map((k) => [k, b[k] ?? null]));

export function lookMenu(el, b) {
  menu(el, [
    top({ pic: isTitle(b) ? "text" : rigThumb({ button: b.id }), name: b.label || "Button", small: [KIND_NAME[b.kind], b.mode === "flash" ? "while held" : ""].filter(Boolean).join(", ") || `On ${pageName(b.page)}` }),
    EDITABLE.has(b.kind) && { icon: "sliders", label: "Edit in Program", hint: "change its lights and values on stage", run: () => editInProgram(b) },
    keys([{ icon: "copy", label: "Duplicate", title: "A copy in the next empty place", run: () => duplicate(b) },
      { icon: "drop", label: "Copy look", title: "Its colour, shape and size, for other buttons", run: () => { lookClip = lookOf(b); toast(`Look of “${b.label}” copied`, "ok"); } },
      { icon: "pen", label: "Paste look", disabled: !lookClip, run: () => run("quick_style", { ids: [b.id], style: lookClip }) },
      { icon: "bin", label: "Clear", danger: true, title: "Undo brings it back", run: () => clearButton(b) }]),
    lookClip ? { icon: "pages", label: "Paste look on every button of this page", run: () => run("quick_style", { page, style: lookClip }) } : null,
  ]);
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
    return [h("span.qe-note", `Made on the Effects tab${name === "roam" ? `, over ${count((p.zones || []).length, "zone")}` : ""}${p.beats ? `, a round per ${count(p.beats, "beat")}` : ""}. To change it, set it up again there, then Save… → As a button.`)];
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

export function editButton(slot, btn, does = "") {
  if (btn) touched({ id: btn.id, label: btn.label, page: btn.page, slot: btn.slot, kind: btn.kind, editing: true });
  const s = fromButton(btn);
  if (does) s.does = does;
  // (words aren't set up like a button: they go where this one was going)
  s.asText = async () => { close(); const r = await run("quick_place", { page, buttons: [{ slot, button: { kind: "label", label: "Title" } }] }); if (r.ok) { await desk.next(); desk.landed(r.ids[0], true); } };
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
        h("span.qe-note", "Pick another page and Save: the button moves there (on the Buttons page you can also drag it onto a page's tab).")) : null,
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
      row("Second line", h("input.qe-name", { type: "text", value: s.note, maxlength: 40, placeholder: "small, under the name",
        oninput: (e) => { s.note = e.target.value; } })),
    ];
    if (isLook) {
      kids.push(btn && EDITABLE.has(btn.kind) ? h("div.qe-stage", h("span", h("b", "On the stage"), h("small", "Change its lights and values in Program, then press Update button.")),
        h("button.btn", { type: "button", onclick: andThen(() => editInProgram(btn), () => close()) }, "Edit in Program")) : null, row("The look", seg([["build", "Set it here", "Brightness, colour, strobe and effects, below"],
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
      h("div.qe-note", d === "folder" ? "Pressed, it opens that page with a ◂ Back to this one. Name and order pages with Pages… on the Buttons page."
        : "Pressed, it shows that page. Name and order pages with Pages… on the Buttons page.")));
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
      kids.push(row("Moves", pickList([[null, [["master", "The grand master"], ["speed", "The Speed master"], ["playback", "A cue list"], ["group", "A group"],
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
      if (c.what === "playback") kids.push(row("Cue list", pickList([[null, ((state.snap && state.snap.playbacks) || []).map((pb) => [pb.n, `${pb.n}  ${pb.name || "Cue list " + pb.n}`])]], c.n, (v) => { c.n = v; draw(); }, "Cue list")));
      if (c.what === "group") kids.push(row("Group", groups().length ? pickList([[null, groups().map((g) => [g.n, g.name])]], c.n, (v) => { c.n = v; draw(); }, "Group")
        : h("div.qe-note", "No groups yet - make one from a selection (Group).")));
    }
    if (d === "several") kids.push(row("One after the other", stepEditor(s.steps, { self: btn ? btn.id : "" })));
    if (d === "cuelist") kids.push(row("Cue list", pickList([[null, ((state.snap && state.snap.playbacks) || []).map((pb) => [pb.n, `${pb.n}  ${pb.name || "Cue list " + pb.n}`])]], s.playback, (v) => { s.playback = v; draw(); }, "Cue list")));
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
      kids.push(row("Speed", rateKeys("Speed", s.rate || 1, (v) => { s.rate = v; draw(); }),
        h("label.check", h("input", { type: "checkbox", checked: !!s.free, onchange: (e) => { s.free = e.target.checked; } }),
          h("span", "Keeps its own speed, whatever the speed of every effect")),
        h("span.qe-note", "While playing: scroll on the button, or right-click it.")));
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
    kids.push(row("Pad on a controller", padField({ value: s.midi, set: (n) => { s.midi = n; } })));
    if (!NO_QUANT.has(d)) {
      kids.push(row("When it starts", pickList([[null, [["", `${{ 1: "On the next beat", 4: "On the next bar", 32: "On the next phrase" }[quick().quant] || "Straight away"}, like the page`], [0, "Straight away"], [1, "On the next beat"], [4, "On the next bar"], [32, "On the next phrase"]]]],
        s.quant, (v) => { s.quant = v; draw(); }, "Timing")));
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
    title: btn ? btn.label || "Button" : "New button",
    wide: true,
    body,
    dirty: () => JSON.stringify(toButton(s)) !== was, save,
    foot: [
      btn ? h("button.btn.icon", { type: "button", "aria-label": "Duplicate", title: "Duplicate: a copy in the next empty place", onclick: () => andThen(async () => (await duplicate(btn)).ok, close)() }, icon("copy")) : null,
      btn ? h("button.btn.icon.danger", { type: "button", "aria-label": "Clear this button", title: "Clear this button (Undo brings it back)", onclick: () => andThen(() => clearButton(btn), close)() }, icon("bin")) : null,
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
  const el = h("button.btn.qe-try", { title: "Hold to try it on the rig (it saves first)" }, icon("play"), "Try it (hold)");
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

// its own speed, while it plays: each press counts at once, and the panel
// stays open to try the next
export function speedMenu(el, b) {
  const free = h("input", { type: "checkbox", checked: !!b.free, onchange: () => run("quick_rate", { id: b.id, free: free.checked }) });
  popup(el, "Speed", h("div.qr",
    h("div.pop-head", h("b", "Speed"), h("small", b.label || "this button")),
    rateKeys("Speed", b.rate || 1, (v) => run("quick_rate", { id: b.id, rate: v })),
    h("label.sw-row", h("span", "Keeps its own speed", h("small", "the speed of every effect doesn't change it")), free)));
}

// MIDI learn: wait up to 10 s for a note, from the desk's MIDI input or
// from a controller on this device (browser MIDI).
// One pad (or fader) of a controller: which one it is now, Learn to set it by
// pressing it, × for none; the number itself for who knows it.
export function padField({ value, set, kind = "note" }) {
  const fader = kind === "cc", says = fader ? "Fader" : "Pad", box = h("div.pad-field"), note = h("small", { role: "status" });
  let typing = false;
  const put = (v) => { value = v; set(v); draw(); };
  const learn = h("button.btn.small.primary", { type: "button", onclick: () => learnMidi(learn, note, put, kind) }, "Learn");
  function draw() {
    const has = value !== "" && value !== null && value !== undefined;
    const num = h("input.num", { type: "number", min: 0, max: 127, value: has ? value : "", placeholder: "0-127", "aria-label": `${says} number`,
      oninput: (e) => { const v = e.target.value; value = v === "" ? "" : Math.max(0, Math.min(127, Math.round(+v))); set(value); } });
    box.replaceChildren(h("div.pad-now" + (has ? ".on" : ""), typing ? num : h("b", has ? `${says} ${value}` : "None"),
      h("button.link", { type: "button", onclick: () => { typing = !typing; draw(); } }, typing ? "Done" : "Type a number")),
    has && !typing ? h("button.btn.small.icon.ghost", { type: "button", title: `No ${says.toLowerCase()}`, "aria-label": `No ${says.toLowerCase()}`, onclick: () => { note.textContent = ""; put(""); } }, "×") : null, learn, note);
  }
  draw();
  return box;
}

async function midiStatus() {
  const d = await post("/api/console/midi", {});
  return (d.result && d.result.midi) || d.midi || {};
}

export async function learnMidi(btn, note, set, kind = "note") {
  if (btn.classList.contains("on")) return;
  const last = kind === "cc" ? "last_cc" : "last_note";
  const st = await midiStatus().catch(() => ({}));
  const desk = st.enabled && st.open;
  if (!desk && !webMidiOn() && webMidiSupported()) await setWebMidi(true);   // a controller on this device
  if (!desk && !webMidiOn()) {
    note.textContent = st.enabled ? `${st.error || "No MIDI device found"} - plug one in, then pick it in Connect → MIDI controllers.`
      : "No controller yet: switch MIDI on in Connect → MIDI controllers.";
    note.classList.add("warn");
    return;
  }
  const since = (st[last] && st[last].at) || 0;
  let heard = null;
  const off = kind === "cc" ? onCC((ev) => { heard = ev; }) : onNote((ev) => { if (ev.on) heard = ev; });
  btn.classList.add("on");
  note.classList.remove("warn");
  note.textContent = "";
  const end = Date.now() + 10000, ask = kind === "cc" ? "Move the fader" : "Hit the pad";
  while (Date.now() < end && btn.isConnected && !heard) {
    btn.textContent = `${ask}… ${Math.ceil((end - Date.now()) / 1000)}`;
    await new Promise((r) => setTimeout(r, 250));
    if (desk && !heard) {
      const cur = await midiStatus().catch(() => ({}));
      if (cur[last] && cur[last].at > since) heard = cur[last];
    }
  }
  off();
  if (heard) {
    note.textContent = "Got it.";
    set(heard.number);
  } else if (!desk && !webMidiInputs().length) {
    note.textContent = "No controller found: plug one in, then try again.";
    note.classList.add("warn");
  } else note.textContent = "Nothing heard. Try again.";
  btn.textContent = "Learn";
  btn.classList.remove("on");
}

// A colour for a button, picked from the foot of the show surface
export function pickColour(anchor, now, set) {
  const close = menu(anchor, [{ head: "Colour" }]), box = $$(".menu").pop();
  if (!box) return;
  const bottom = innerHeight - anchor.getBoundingClientRect().top + 6;
  box.classList.add("qc-pick");
  box.append(swatches(TINTS, now, (c) => { close(); set(c); }, { none: "Its own colour" }));
  Object.assign(box.style, { top: "auto", bottom: `${bottom}px` });
}

// Words on the page: what they say, how big, where they stand, what is
// behind them.  `fresh`: just put down.
export function openText(b, fresh = false) {
  const s = { label: b.label, text: b.text || "m", align: b.align || "", tint: b.tint || null, fill: b.fill === "solid" ? "solid" : "outline", sits: b.sits === "side" ? "side" : "above" };
  const made = () => ({ kind: "label", label: s.label.trim() || "Title", ...(s.text !== "m" ? { text: s.text } : {}), ...(s.align ? { align: s.align } : {}), ...(s.tint ? { tint: s.tint } : {}),
    ...(s.fill === "solid" ? { fill: "solid" } : {}), ...(s.sits === "side" ? { sits: "side" } : {}), ...(b.at ? { at: b.at } : {}), ...(!b.at && b.w > 1 ? { w: b.w } : {}), ...(!b.at && b.h > 1 ? { h: b.h } : {}) });
  const words = h("textarea.qt-words", { rows: 3, maxlength: 160, "aria-label": "The words", placeholder: "e.g. Drops, Band 2 on at 21:30…", oninput: () => { s.label = words.value; show(); } });
  words.value = s.label;
  const pic = h("div.qt-pic"), body = h("div.qe.qt"), show = () => pic.replaceChildren(tileOf(made()));
  const draw = () => {
    show();
    body.replaceChildren(pic, words,
      row("Size", seg([["s", "Small"], ["m", "Medium"], ["l", "Large"], ["xl", "Extra large"]], s.text, (v) => { s.text = v; draw(); })),
      row("Lined up", seg([["left", "Left"], ["center", "Middle"], ["right", "Right"]], s.align || "left", (v) => { s.align = v; draw(); })),
      row("Colour", swatches(TINTS, s.tint, (c) => { s.tint = c; draw(); }, { none: "Plain" })),
      row("Behind the words", seg([["outline", "Nothing"], ["solid", "Solid colour"]], s.fill, (v) => { s.fill = v; draw(); })),
      row("It is", seg([["above", "A title or a note"], ["side", "The name of a row", "Stands at the start of its row, with a line in its colour"]], s.sits, (v) => { s.sits = v; draw(); })));
  };
  draw();
  const close = modal({ title: fresh ? "New text" : "Text", body, foot: [
    h("button.btn.danger", { onclick: () => { close(); desk.remove(b); } }, "Remove"), h("span.grow"), h("button.btn", { onclick: () => close() }, "Cancel"),
    h("button.btn.primary", { onclick: async () => { if ((await run("quick_set", { page: b.page, slot: b.slot, button: made() })).ok) close(); } }, "Save")] });
  words.focus();
  if (fresh) words.select();
}
