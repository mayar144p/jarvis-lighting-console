// Lasers and special effects: Arm FX, Kill FX, and the Laser and
// Special FX programmer tabs.  An effect's OUTPUT (fire, fog, laser power) only
// ever moves from here or from its own FX buttons - never from a light's
// Flash, Full, a cue or the copilot (the engine enforces that; this is
// just the controls).  Everything else about an effect (pattern, size,
// a CO2 jet's tilt, fan speed...) is programmable like any attribute.
import { state, on, patch } from "../core/store.js";
import { run } from "../core/actions.js";
import { $, count, h, modal, promptBox } from "../core/ui.js";
import { icon } from "../core/icons.js";
import { filled, laserPic } from "./beampic.js";
import { nameOf } from "../lights/lightwin.js";
import { lightPic } from "../lights/lightpics.js";
import { openCueDialog } from "../shell/dialogs.js";
import { focusedPlayback } from "../play/playbacks.js";

const sfxState = () => (state.lite && state.lite.sfx) || (state.snap && state.snap.sfx) || { armed: false, runs: [], loads: {}, heads: {} };
const selected = () => new Set(((state.snap && state.snap.selected) || []).map(Number));
const selHeads = () => patch().filter((x) => selected().has(x.head_no));
const isLaser = (x) => (x.map || []).some((r) => r.startsWith("laser_"));
const isSfx = (x) => !isLaser(x) && (x.map || []).some((r) => r.startsWith("fx_") || r === "fog");

function mmss(s) {
  s = Math.max(0, Math.round(s));
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}`;
}

// ------------------------------------------------------------- the output column
function renderBar() {
  const box = $("#fxctl");
  if (!box) return;
  const st = sfxState();
  const any = Object.keys(st.heads || {}).length > 0;
  box.hidden = !any;
  document.body.classList.toggle("has-fx", any);
  if (!any) return;
  const arm = $("#fx-arm");
  arm.classList.toggle("on", !!st.armed);
  arm.textContent = !st.armed ? "Arm FX" : st.armed_forever ? "Armed" : `Armed ${mmss(st.armed_left || 0)}`;
  $("#fx-kill").classList.toggle("hot", (st.runs || []).length > 0);
}

// how long ARM lasts: remembered for the next time

export function toggleArm() {
  const st = sfxState();
  if (st.armed) { run("fx_arm", { state: false }, { toast: true }); return; }
  const close = modal({
    title: "Arm lasers and special effects",
    body: h("div.small-win",
      h("p.big", "These can fire as soon as you arm. Is the space in front of each one clear?"),
      h("ul.arm-list", ...patch().filter((x) => isLaser(x) || isSfx(x)).map((x) => h("li", lightPic(x, "fr-pic"),
        h("div", h("b", nameOf(x)), h("small", `Light ${x.head_no} · ${isLaser(x) ? "laser" : (x.map || []).includes("fog") ? "haze and fog" : "special effect"}`))))),
      h("p.quiet", "Never aim a laser into the audience unless the show is licensed for it. "
        + "They stay armed until you disarm; Kill FX stops everything at once.")),
    foot: [
      h("button.btn", { onclick: () => close() }, "Cancel"),
      h("button.btn.danger", { onclick: () => {
        run("fx_arm", { state: true, minutes: "until" }, { toast: true });
        close();
      } }, "Arm them"),
    ],
  });
}

export function initFxPanel() {
  const arm = $("#fx-arm");
  if (!arm) return;
  arm.addEventListener("click", toggleArm);
  $("#fx-kill").addEventListener("click", () => run("fx_kill", {}, { toast: true }));
  on("lite", renderBar);
  on("snapshot", renderBar);
  renderBar();
  // hold-to-fire must never stick if the window loses focus
  window.addEventListener("blur", () => { for (const stop of [...holding]) stop(); });
}

// ------------------------------------------------------ hold-to-fire
// A held button must ALWAYS let go when the finger does.  Two ways it
// didn't: (1) the tab re-renders while it is held, the button under the
// finger is replaced, and the browser sends the release to the page, not
// the old button - so "stop" was never sent (a laser stayed on, a CO2 jet
// kept firing to its cap); (2) "start" and "stop" are separate requests to
// a threaded server and could be handled out of order, leaving it on.  So:
// any pointer release anywhere stops every hold, and "stop" is only sent
// once "start" has been answered.
const holding = new Set();
function releaseAll() { for (const stop of [...holding]) stop(); }
window.addEventListener("pointerup", releaseAll, true);
window.addEventListener("pointercancel", releaseAll, true);

// a big key: what it does, and under it how it behaves
const face = (label, how) => [h("b", label), how ? h("small", how) : null];
const bigKey = (label, how, cls, title, onclick) => h("button.btn.fx-hold" + cls, { type: "button", title, onclick }, ...face(label, how));

function holdButton(label, how, cls, start, stop, title) {
  const el = h("button.btn.fx-hold" + (cls ? "." + cls : ""), { type: "button", title }, ...face(label, how));
  el.addEventListener("pointerdown", (e) => {
    e.preventDefault();
    el.classList.add("down");
    const started = Promise.resolve(start()).catch(() => {});
    const release = () => {
      if (!holding.has(release)) return;
      holding.delete(release);
      el.classList.remove("down");
      started.then(() => stop());
    };
    holding.add(release);
  });
  return el;
}

// --------------------------------------------------- attribute rows
function entries(attrState) {
  const out = {};
  for (const p of (attrState && attrState.pages) || []) for (const a of p.attrs || []) out[a.role] = a;
  return out;
}

// (only the machines of the tab that is open: a fogger's Mode is never a laser's
// that is picked with it, nor the other way round)
const tabHeads = () => selHeads().filter($("#sfx-pane").closest(".tab-pane").hidden ? isLaser : isSfx).map((x) => x.head_no);
function setAttr(role, value) {
  return run("set_attribute", { attribute: role, value, heads: tabHeads() }, { silentError: false });
}

// one line: its name, its keys or slider, its value - the same on every line
const line = (label, control, value = "") => h("div.fl", h("span.k", label), control, h("output", value));
const num = (v) => (v === null || v === undefined ? "–" : String(v));
const slotOn = (e, s) => e.value !== null && e.value !== undefined && !e.mixed && e.value >= s.from && e.value <= s.to;

// a channel: its named steps as keys (or in a list when there are many), else a slider
function chooser(title, e) {
  if (!e) return null;
  const slots = e.slots || [];
  if (!slots.length) return slider(title, e);
  if (slots.length > 8) {
    return line(title, h("select.select", { "aria-label": title, onchange: (ev) => setAttr(e.role, +ev.target.value) },
      ...(slots.some((s) => slotOn(e, s)) ? [] : [h("option", { value: "", selected: true, disabled: true }, "Not set")]),
      ...slots.map((s) => h("option", { value: s.value, selected: slotOn(e, s) }, s.name))));
  }
  return line(title, h("div.chip-row", ...slots.map((s) => h("button.chip" + (slotOn(e, s) ? ".on" : ""), {
    type: "button", title: `DMX ${s.from}-${s.to}`, onclick: () => setAttr(e.role, s.value) }, s.name))));
}

function slider(title, e) {
  if (!e) return null;
  const input = h("input", { type: "range", min: 0, max: e.full || 255, value: e.value ?? 0, "aria-label": title });
  const row = line(title, filled(input), e.mixed ? "several" : num(e.value)), out = row.lastChild;
  row.classList.toggle("idle", e.value === null || e.value === undefined);
  let t = 0;
  input.addEventListener("input", () => {
    row.classList.remove("idle");
    out.textContent = input.value;
    clearTimeout(t);
    t = setTimeout(() => setAttr(e.role, +input.value), 60);
  });
  return row;
}

// a laser's patterns or colours as tiles: drawn from what the file calls
// them; a file that names none has eight even steps and a slider between them
function tiles(title, e, pic) {
  if (!e) return null;
  const slots = e.slots || [];
  const tile = (on, label, tip, value, p) => h("button.bm-tile" + (on ? ".on" : ""), { type: "button", title: tip, "aria-pressed": String(!!on), onclick: () => setAttr(e.role, value) }, p, h("b", label));
  if (slots.length) {
    return h("section.bm", h("header.bm-h", h("h3.col-h", title)),
      h("div.bm-tiles.lots", ...slots.map((s) => tile(slotOn(e, s), s.name, `${s.name} - DMX ${s.from}-${s.to}`, s.value, pic(s)))));
  }
  const full = e.full || 255, step = Math.floor((full + 1) / 8);
  return h("section.bm", h("header.bm-h", h("h3.col-h", title), h("small", { title: "The fixture file doesn't say what is where: these are eight even steps, the slider reaches the rest" }, "not named in its file")),
    h("div.fx-steps", ...Array.from({ length: 8 }, (_, i) => h("button.btn" + (e.value !== null && e.value !== undefined && Math.floor(e.value / step) === i ? ".on" : ""), {
      type: "button", title: `DMX ${i * step + (step >> 1)}`, onclick: () => setAttr(e.role, i * step + (step >> 1)) }, String(i + 1)))),
    slider("Between them", e));
}
const colourPic = (s) => { const el = h("span.bm-pic", h("i.fx-hue")); if (s.hex) el.firstChild.style.background = s.hex; else el.firstChild.classList.add(/white|open/i.test(s.name) ? "white" : /rainbow|cycle|all|auto|colou?r ?(change|flow)|rgb/i.test(s.name) ? "every" : "unknown"); return el; };

// Fire and lasers come out only while the desk is armed: said over the
// keys, with the same Arm FX as in the output column (it asks first).  Fog
// needs no arming, and says nothing.
function armedLine(st, what = "laser") {
  // (said for what is selected: a spark machine has no laser, a laser no heater)
  const words = !st.armed ? { laser: ["The laser is locked.", "It lights only while the effects are armed."],
    keyless: ["The laser is locked.", "Its fixture file doesn't name what switches the beam on, so nothing is sent until the effects are armed. Then what you set goes straight out."], fire: ["Firing is locked.", "Nothing fires until the effects are armed."] }[what]
    : [st.armed_forever ? "Armed until you disarm." : `Armed for ${mmss(st.armed_left || 0)}.`, what === "fire" ? "Ready: nothing fires until you fire it." : "Ready: a laser stays on until you stop it."];
  return h(st.armed ? "div.fx-armed" : "div.fx-disarmed", { dataset: { what }, role: "status" }, icon("warn"),
    h("span", h("b", words[0]), " ", words[1]),
    h("button.btn.small", { type: "button", title: st.armed ? "Lock lasers and special effects again" : "Arm FX: lasers and special effects can fire (it asks first)", onclick: toggleArm }, st.armed ? "Disarm" : "Arm FX"));
}

// A laser whose file doesn't say what switches its beam on: it has no key,
// and gets nothing at all until the desk is armed (app/connect/merge.py).
function unlockedLine(open, all, st) {
  const one = open.length === 1, who = all ? (one ? "This laser" : "These lasers") : `${one ? "Laser" : "Lasers"} ${open.map((x) => x.head_no).join(", ")}`;
  return h((st.armed ? "div.fx-armed" : "div.fx-disarmed") + ".fx-unlocked", { role: st.armed ? "alert" : "status" }, icon("warn"),
    h("span", h("b", `${who} ${one ? "has" : "have"} no on/off key.`), " ",
      st.armed ? "The fixture file doesn't name what switches the beam on: what you set below goes straight out."
        : "The fixture file doesn't name what switches the beam on, so nothing is sent until Arm FX is on. Then what you set below goes straight out."));
}

// A beam bar's diodes: tap one to switch it in the look, or lay a
// pattern across all of them.  Recorded in cues like any attribute; the
// real beams still only light while the laser output is on (armed).
const BEAM_PATTERNS = {
  All: () => true, None: () => false, Odd: (i) => i % 2 === 0, Even: (i) => i % 2 === 1,
  Left: (i, n) => i < n / 2, Right: (i, n) => i >= n / 2,
  Centre: (i, n) => Math.abs(i - (n - 1) / 2) < n / 4, Ends: (i, n) => Math.abs(i - (n - 1) / 2) >= n / 4,
};

// one slider for how bright the lit beams are (a diode's brightness)
function beamLevel(beams) {
  const lit = beams.filter((a) => a.value > 0);
  const start = lit.length ? Math.max(...lit.map((a) => a.value)) : 255;
  const input = h("input", { type: "range", min: 1, max: 255, value: start, "aria-label": "Beam level" });
  const row = line("Beam level", filled(input), String(start)), out = row.lastChild;
  let t = 0;
  input.addEventListener("input", () => {
    out.textContent = input.value;
    clearTimeout(t);
    t = setTimeout(() => {
      for (const a of beams.filter((b) => b.value > 0)) setAttr(a.role, +input.value);
    }, 80);
  });
  return row;
}

function beamsBlock(e) {
  const beams = Object.values(e).filter((a) => /^laser_beam\d+$/.test(a.role))
    .sort((a, b) => +a.role.slice(10) - +b.role.slice(10));
  if (!beams.length) return [];
  const lit = (a) => a.value !== null && a.value !== undefined && a.value > 0;
  const setBeams = async (fn) => {
    for (let i = 0; i < beams.length; i++) {
      const a = beams[i];
      await run("set_attribute", { attribute: a.role, value: fn(i, beams.length) ? (a.on || 255) : 0, heads: tabHeads() }, { silentError: true });
    }
  };
  return [h("section.bm", h("header.bm-h", h("h3.col-h", "Beams")),
    h("div.beam-row", ...beams.map((a, i) => h("button.beam" + (lit(a) ? ".on" : ""), {
      type: "button", "aria-pressed": String(lit(a)), title: `Beam ${i + 1}: tap to switch it on or off in the look`,
      onclick: () => setAttr(a.role, lit(a) ? 0 : (a.on || 255)),
    }, String(+a.role.slice(10))))),
    line("Light", h("div.chip-row.fx-laid", ...Object.entries(BEAM_PATTERNS).map(([name, fn]) => h("button.chip", { type: "button", onclick: () => setBeams(fn) }, name)))),
    beamLevel(beams),
    h("p.attr-note", "For a beam chase, record a few of these as cues in one cue list. With no beam picked, the laser lights them all."))];
}

// What the laser does when fired: its own beams, its built-in programs,
// auto or sound - its output channel's ranges, never the "off" one.
// Programmable (recorded in cues); the output still only goes on from the
// armed laser buttons.
function modeBlock(e) {
  const out = e.laser_on;
  const slots = ((out && out.slots) || []).filter((sl) => !/\b(off|blackout|disabled?|stop)\b/i.test(sl.name));
  if (slots.length < 2) return [];
  const cur = out.value;
  const set = cur !== null && cur !== undefined;
  return [h("section.bm", h("header.bm-h", h("h3.col-h", "When it is on, it plays")), h("div.chip-row",
    ...slots.map((sl) => h("button.chip" + (set && cur >= sl.from && cur <= sl.to ? ".on" : ""), {
      title: `${sl.name} - DMX ${sl.from}-${sl.to}. Recorded in cues; used when the laser is fired (armed).`,
      onclick: () => setAttr("laser_on", sl.value),
    }, sl.name)),
    set ? h("button.chip", { title: "Back to the fixture's default mode",
      onclick: () => run("set_attr_range", { attribute: "laser_on", clear: true }) }, "Default") : null))];
}

// Every other channel the laser has, whatever it is called: nothing it
// can do is left without a control.  The ones its file gives no name are
// folded away: nobody can tell what "Setting 4" does before trying it.
const LASER_SHOWN = new Set(["laser_on", "laser_pattern", "laser_colour", "laser_size", "laser_rot", "laser_x",
  "laser_y", "laser_speed"]);
let otherOpen = false;
function otherBlock(e) {
  const rest = Object.values(e).filter((a) => !LASER_SHOWN.has(a.role) && !/^laser_beam\d+$/.test(a.role)
    && !a.role.endsWith("_fine") && !["raw", "unused"].includes(a.role));
  const named = (a) => (a.name && a.name !== a.role) || (a.slots || []).length;
  const name = (a) => (a.name && a.name !== a.role ? a.name : a.role.replace(/^fx_param$/, "Setting 1").replace(/^fx_param(\d)$/, "Setting $1").replace(/^fx_/, "").replace(/_/g, " ").replace(/^./, (c) => c.toUpperCase()));
  const known = rest.filter(named), blind = rest.filter((a) => !named(a));
  return [known.length ? h("section.bm", h("header.bm-h", h("h3.col-h", "More of its channels")), ...known.map((a) => chooser(name(a), a))) : null,
    blind.length ? h("details.attr-adv", { open: otherOpen, ontoggle: (ev) => { otherOpen = ev.currentTarget.open; } },
      h("summary", "Other channels", h("small", `${blind.length} the fixture file doesn't name`)), ...blind.map((a) => slider(name(a), a))) : null];
}

// ------------------------------------------------------------ Laser tab
function renderLaser(attrState) {
  const box = $("#laser-pane");
  const lasers = selHeads().filter(isLaser);
  if (!lasers.length) { box.replaceChildren(h("p.muted.small", "Select a laser.")); return; }
  const st = sfxState();
  const heads = lasers.map((x) => x.head_no);
  const e = entries(attrState);
  const onNow = (st.runs || []).some((r) => r.kind === "laser" && r.heads.some((n) => heads.includes(n)));
  const shape = [slider("Size", e.laser_size), slider("Rotation", e.laser_rot), slider("Left and right", e.laser_x),
    slider("Up and down", e.laser_y), slider("Speed", e.laser_speed)].filter(Boolean);
  const other = otherBlock(e).filter(Boolean), beams = beamsBlock(e);
  const open = lasers.filter((x) => x.laser_unlocked), canFire = open.length < lasers.length;
  const looks = [tiles("Pattern", e.laser_pattern, (s) => laserPic(s.name)), tiles("Colour", e.laser_colour, colourPic)];
  const left = [
    canFire && h("div.fx-keys" + (st.armed ? "" : ".locked"),
      holdButton("Hold", "Laser on while you hold it", "laser", () => run("fx_laser", { heads, down: true, owner: "prog-hold" }),
        () => run("fx_laser", { heads, down: false, owner: "prog-hold" }, { silentError: true }),
        "Laser on while held"),
      bigKey(onNow ? "Switch off" : "Switch on", onNow ? "The laser is on" : "Stays on until you switch it off", ".laser" + (onNow ? ".lit" : ""), onNow ? "Laser off" : "Laser on until you switch it off",
        () => run("fx_laser", { heads, down: !onNow, owner: "prog-latch" }))),
    ...modeBlock(e),
    ...beams,
    ...(beams.length ? [] : looks)];
  const right = [
    ...(beams.length ? looks : []),
    shape.length ? h("section.bm", h("header.bm-h", h("h3.col-h", "Size and movement")), ...shape) : null,
    ...other,
    h("section.bm", h("header.bm-h", h("h3.col-h", "Keep it")),
      h("div.row-btns",
        h("button.btn", { type: "button", title: "Record this laser look (and the rest of the programmer) as a cue",
          onclick: () => openCueDialog(focusedPlayback()) }, "Record as a cue…"),
        h("button.btn", { type: "button", title: "A button that switches this laser look on and off (only while armed)",
          onclick: async () => {
            const name = await promptBox("Name the laser button", "", "Laser look", { ok: "Make it", pic: "button", note: "It switches this laser look on and off, only while armed." });
            if (name !== null) run("quick_from_laser", { heads, label: name }, { toast: true });
          } }, "Make a laser button…")),
      h("p.attr-note", "A cue keeps the pattern, colour, size and movement." + (open.length ? " The laser gets it only while armed." : " The laser itself only lights from the keys here or an FX button, and only while armed.")))];
  const body = h("div.fx-two", h("div", ...left.filter(Boolean)), h("div", ...right.filter(Boolean)));
  const none = open.length && !canFire && !st.armed;                    // (one line says both)
  box.replaceChildren(armedLine(st, none ? "keyless" : "laser"), ...(open.length && !none ? [unlockedLine(open, !canFire, st)] : []), body);
}

// -------------------------------------------------------------- Special FX tab
// (kept while the tab redraws: the fog's strength and time, the haze picked)
const fogSet = { level: 60, secs: 10, haze: 0 };
function fogSection(fog, st) {
  const level = h("input", { type: "range", min: 1, max: 100, value: fogSet.level, "aria-label": "How much" });
  const secs = h("input", { type: "number", min: 1, max: 600, value: fogSet.secs, "aria-label": "Seconds" });
  const strength = line("How much", filled(level), `${fogSet.level}%`);
  level.addEventListener("input", () => { fogSet.level = +level.value; strength.lastChild.textContent = `${level.value}%`; });
  const fogOn = (st.runs || []).some((r) => r.kind === "fog" && r.heads.some((n) => fog.includes(n)));
  const hazeRun = (st.runs || []).find((r) => r.kind === "fog" && r.heads.some((n) => fog.includes(n)) && r.key.includes("prog-haze"));
  const runKey = bigKey("Run", `For ${fogSet.secs} seconds`, "", "Fog for the time set above, then it stops by itself",
    () => run("fx_fog", { heads: fog, level: fogSet.level, seconds: fogSet.secs, owner: "prog" }));
  secs.addEventListener("input", () => { fogSet.secs = Math.max(1, Math.min(600, +secs.value || 10)); runKey.querySelector("small").textContent = `For ${fogSet.secs} seconds`; });
  return h("section.fx-sec", h("header.bm-h", h("h3", "Fog and haze"), h("small", fogOn ? "running now" : "")),
    h("div.fx-two", h("div",
      line("Fog", h("span.muted", "A burst, at the strength and for the time you set")), strength,
      line("For", h("span.fx-secs", secs, "seconds")),
      h("div.fx-keys",
        holdButton("Hold", "Fog while you hold it", "", () => run("fx_fog", { heads: fog, level: fogSet.level, seconds: 120, owner: "prog-hold" }),
          () => run("fx_fog", { heads: fog, down: false, owner: "prog-hold" }, { silentError: true }), "Fog while held"),
        runKey,
        bigKey("Stop", "Ends the fog", "", "Stop the fog", () => { run("fx_fog", { heads: fog, down: false, owner: "prog" }); run("fx_fog", { heads: fog, down: false, owner: "prog-hold" }, { silentError: true }); }))),
    h("div",
      line("Haze", h("span.seg", ...[["Off", 0], ["Light", 20], ["Medium", 45], ["Thick", 80]].map(([label, lvl]) => h("button" + ((lvl ? hazeRun && fogSet.haze === lvl : !hazeRun) ? ".on" : ""), {
        type: "button", title: lvl ? `Keep hazing at ${lvl}% (10 minutes, or until you pick Off)` : "Stop the haze",
        onclick: () => {
          fogSet.haze = lvl;
          run("fx_fog", { heads: fog, down: false, owner: "prog-haze" }, { silentError: true });
          if (lvl) run("fx_fog", { heads: fog, level: lvl, seconds: 600, owner: "prog-haze" }, { toast: true });
        },
      }, label)))),
      h("p.attr-note", "Haze keeps running quietly for 10 minutes, or until you pick Off. Fog and haze need no arming; Blackout and Kill FX stop them."))));
}

function renderSfx(attrState) {
  const box = $("#sfx-pane");
  const fxs = selHeads().filter(isSfx);
  if (!fxs.length) { box.replaceChildren(h("p.muted.small", "Select a special effect (confetti, CO2, fog…).")); return; }
  const st = sfxState();
  const e = entries(attrState);
  const fire = fxs.filter((x) => (x.map || []).includes("fx_fire")).map((x) => x.head_no);
  const fog = fxs.filter((x) => (x.map || []).includes("fog")).map((x) => x.head_no);
  const parts = fire.length ? [armedLine(st, "fire")] : [];
  const loads = st.loads || {};
  const confetti = fire.filter((n) => loads[n]);
  const jets = fire.filter((n) => !loads[n]);
  // CO2, flames, sparks - each kind its own section, named for what it is:
  // hold to spray, a quick shot of a set length, or on until stopped (each
  // capped at the machine's safe maximum)
  const fireInfo = st.fire || {};
  const byKind = new Map();
  for (const n of jets) {
    const k = (fireInfo[n] || {}).kind || "other";
    if (!byKind.has(k)) byKind.set(k, []);
    byKind.get(k).push(n);
  }
  for (const [k, group] of byKind) parts.push(jetSection(k, group, st, fireInfo));
  if (confetti.length) {
    // the deliberate shot (a 1 s hold: a stray tap can't waste the load),
    // fire while held, or on until stopped - and Stop always works
    parts.push(h("section.fx-sec", h("header.bm-h", h("h3", "Confetti"), h("small", count(confetti.length, "machine"))),
      h("div.fx-two", h("div", confettiButton(confetti, st),
        h("div.fx-keys" + (st.armed ? "" : ".locked"),
          holdButton("Hold to fire", "Stops when you let go", "", () => run("fx_fire", { heads: confetti, down: true, owner: "prog-hold" }),
            () => run("fx_fire", { heads: confetti, down: false, owner: "prog-hold" }, { silentError: true }),
            "Fires while you hold it and stops when you let go"),
          ...fireKeys(confetti, st))),
      h("div", h("div.fx-tanks", h("h3.col-h", "What is left in them"), ...confetti.map((n) => {
        const l = loads[n];
        const pct = Math.round(100 * l.left / (l.full || 1));
        const hd = patch().find((x) => x.head_no === n) || {};
        return h("div.fl.fx-tank", { dataset: { n } }, h("span.k", { title: nameOf(hd) }, `Light ${n}`),
          h("div.fx-bar", h("i", { style: { width: pct + "%" } })),
          h("output", pct ? `${l.left} s` : "Empty"));
      }), h("div.row-btns", h("button.btn", { type: "button", title: "You filled them up again: count from full", onclick: () => run("fx_reload", { heads: confetti }, { toast: true }) }, "Refilled: reload"))),
      makeRow(confetti, "Confetti")))));
  }
  if (fog.length) parts.push(fogSection(fog, st));
  // (a maintenance channel - cleaning, purge, test - is no show control: it
  // shows in the machine's status above, and runs from the machine itself)
  const maint = new Set(fxs.flatMap((x) => ((st.fire || {})[x.head_no] || {}).channels || []).filter((c) => c.job === "maintenance").map((c) => c.role));
  const own = new Set(fxs.flatMap((x) => x.map || []));
  for (const r of Object.keys(e)) if (!own.has(r)) delete e[r];
  const extra = [chooser("Mode", maint.has("fx_mode") ? null : e.fx_mode), slider("Fan", e.fx_fan), slider("Height", e.fx_height),
    slider("Tilt", e.tilt), slider("Speed", e.speed), slider("Setting", maint.has("fx_param") ? null : e.fx_param)].filter(Boolean);
  if (extra.length) parts.push(h("section.fx-sec", h("header.bm-h", h("h3", "Settings")), h("div.fx-two", h("div", ...extra))));
  if (fire.length) parts.push(h("p.attr-note", "Every shot stops at the machine's own limit, even if a button sticks. Blackout and Kill FX stop everything."));
  box.replaceChildren(...parts.filter(Boolean));
}

// One kind of firing machine: its name, the height its shots fire at (a
// spark fountain's own heights, low to high), hold / quick shot, and the
// on / off, STOP and Make a button every machine gets.
const JET_NAMES = { spark: ["Sparks", "Sparks"], co2: ["CO2", "CO2"], flame: ["Flames", "Flame"],
  bubble: ["Bubbles", "Bubbles"], snow: ["Snow", "Snow"], other: ["Effects", "Effect"] };
const jetHeight = {};                      // the height picked per kind (%), kept while the desk is open
function jetSection(kind, heads, st, info) {
  const [title, name] = JET_NAMES[kind] || JET_NAMES.other;
  // the steps of the machine with the most (its own names: "1 m", "Height 3")
  const names = heads.map((n) => (info[n] || {}).heights || []).reduce((a, b) => (b.length > a.length ? b : a), []);
  const steps = names.length;
  const pct = () => (steps ? (jetHeight[kind] ?? 0) : undefined);    // lowest until picked: safe under a low ceiling
  const does = [], keeps = [machineStatus(kind, heads, st, info)];
  if (steps) {
    // one chip per step, named as the machine's file names it, lowest first
    const word = kind === "spark" || kind === "flame" ? "Height" : "Level";
    const at = (i) => (steps > 1 ? (100 * i) / (steps - 1) : 100);
    const pick = () => Math.round((pct() / 100) * (steps - 1));
    // ("Low-Level Spraying" / "High-Level Spraying" -> Low-Level / High-Level: the
    // word they share says nothing on a chip; the full name is its hover)
    const shown = shortNames(names);
    // this machine's ceiling ("never higher than"): heights above it can't be picked
    const caps = heads.map((n) => (info[n] || {}).max).filter((m) => m !== null && m !== undefined);
    const cap = caps.length ? Math.min(...caps) : null;
    const capStep = cap === null ? steps - 1 : Math.round((cap / 100) * (steps - 1));
    // (under "Height", a chip says 1, not Height 1)
    const says = (text) => { const m = new RegExp(`^(${word}\\s+)(\\d+)$`, "i").exec(text); return m ? [h("span", h("span.fx-w", m[1]), m[2])] : [text]; };
    const chips = names.map((nm, i) => h("button.chip" + (i === Math.min(pick(), capStep) ? ".on" : ""), {
      type: "button", disabled: i > capStep,
      title: i > capStep ? `Above this machine's limit (never higher than ${names[capStep]})`
        : `Every shot below fires at ${nm}` + (i === 0 ? " (lowest)" : i === steps - 1 ? " (highest)" : ""),
      onclick: () => { jetHeight[kind] = at(i); chips.forEach((c, j) => c.classList.toggle("on", j === i)); } }, ...says(shown[i])));
    does.push(h("div.fl.fx-shots", h("span.k", word), h("div.chip-row", ...chips)));
    // the limit itself: kept with the show, and nothing goes above it - a
    // shot, a button, a cue, the timeline or the AI (a low ceiling)
    const limitChips = [
      ...names.map((nm, i) => h("button.chip" + (cap !== null && i === capStep ? ".on" : ""), {
        type: "button", title: `Never fire these machines higher than ${nm}`,
        onclick: () => run("fx_height_limit", { heads, height: at(i) }, { toast: true }) }, ...says(shown[i]))),
      h("button.chip" + (cap === null ? ".on" : ""), { type: "button", title: "No limit: the machine's full height",
        onclick: () => run("fx_height_limit", { heads, clear: true }, { toast: true }) }, "No limit")];
    keeps.push(h("div.fl.fx-shots.fx-limit", h("span.k", { title: "For a low ceiling, a balcony, a lighting rig above" }, "Never higher than"), h("div.chip-row", ...limitChips)),
      cap === null && kind === "spark"
        ? h("p.attr-note.fx-limit-hint", "Low ceiling? Try each height once with the room clear and pick the highest one that stays well under it.")
        : null);
  }
  does.unshift(h("div.fx-keys" + (st.armed ? "" : ".locked"),
      holdButton("HOLD TO FIRE", "Stops when you let go", "fire", () => run("fx_fire", { heads, down: true, owner: "prog-hold", height: pct() }),
        () => run("fx_fire", { heads, down: false, owner: "prog-hold" }, { silentError: true }),
        "Fires while held, capped at each machine's safe maximum"),
      ...fireKeys(heads, st, pct)));
  does.push(h("div.fl.fx-shots", h("span.k", "Quick shot"), h("div.chip-row",
    ...[0.5, 1, 3].map((sec) => h("button.chip", { type: "button", title: `Fire for ${sec} s`,
      onclick: () => run("fx_fire", { heads, seconds: sec, owner: `prog-shot-${sec}`, height: pct() }) }, `${sec} s`)))),
    kind === "spark" ? h("p.attr-note", "Sparks are cool to touch, but keep them clear of people, fabric and the haze detector.") : null);
  keeps.push(makeRow(heads, name, pct));
  return h("section.fx-sec", h("header.bm-h", h("h3", title), h("small", count(heads.length, "machine"))),
    h("div.fx-two", h("div", ...does), h("div", ...keeps)));
}

// The words every name shares, taken out ("Low-Level Spraying", "High-Level
// Spraying" -> "Low-Level", "High-Level"); names that differ only by number stay
function shortNames(names) {
  if (names.length < 2) return names;
  const words = names.map((n) => n.split(/\s+/));
  const common = words[0].filter((w) => words.every((ws) => ws.includes(w)));
  const out = words.map((ws) => ws.filter((w) => !common.includes(w)).join(" ") || null);
  // ("Height 1 ... Height 10" keep their word: a bare "1" says nothing)
  if (out.some((o) => !o || /^[\d.,]+\s*m?$/i.test(o))) return names;
  return new Set(out).size === out.length ? out : names;
}

// What each machine is doing, channel by channel, by the names in its own
// file: the heater (ARM) and how long it has been warming, the spray /
// fire, and a maintenance channel (cleaning) that a show never touches.
function machineStatus(kind, heads, st, info) {
  const chans = (info[heads[0]] || {}).channels || [];
  if (!chans.length) return null;
  const same = heads.every((n) => JSON.stringify((info[n] || {}).channels || []) === JSON.stringify(chans));
  const firing = (st.runs || []).some((r) => r.kind === "fire" && r.heads.some((n) => heads.includes(n)));
  const mmss = (s) => `${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}`;
  // (a file with no names of its own: "fx fire" is Fire, "wheel" Colours)
  const words = (n) => ({ "fx fire": "Fire", dimmer: "Level", wheel: "Colours", macro: "Programs" }[n] || String(n).replace(/^fx /, "").replace(/^./, (x) => x.toUpperCase()));
  const row = (c, state, cls = "") => h("div.fx-chan" + cls, { dataset: { job: c.job } },
    h("span.fx-chan-n", `CH${c.n}`), h("span.fx-chan-name", words(c.name)),
    h("span.fx-chan-state", kind === "spark" && c.job === "arm" ? { dataset: { spark: "1" } } : {}, state));
  const inf0 = info[heads[0]] || {};
  const rows = chans.map((c) => {
    if (c.job === "heater") {
      // its own switch: on from when the machine was added (one preheated from
      // its remote stays ready), through disarm and blackout; Kill FX turns it off
      const on = heads.some((n) => (info[n] || {}).heater);
      const btn = h("button.btn.small" + (on ? "" : ".primary"), { type: "button",
        title: on ? "Switch the heater off (the machine then needs a few minutes to warm up again)" : "Switch the heater on",
        onclick: () => run("fx_heater", { heads, state: !on }, { toast: true }) }, on ? "Heater off" : "Heater on");
      return h("div.fx-chan" + (on ? ".on" : ""), { dataset: { job: "heater" } },
        h("span.fx-chan-n", `CH${c.n}`), h("span.fx-chan-name", words(c.name)),
        h("span.fx-chan-state", { dataset: { heater: "1" } },
          on ? `On - kept on by the desk for ${mmss(inf0.heater_for || 0)} (also when disarmed)` : "Off - switch it on a few minutes before the first shot"),
        btn);
    }
    if (c.job === "arm") {
      return row(c, st.armed ? (kind === "spark" ? `On - heating for ${mmss(st.armed_for || 0)}` : "On (armed)")
        : (kind === "spark" ? "Off - Arm FX turns the heater on" : "Off - Arm FX turns it on"), st.armed ? ".on" : "");
    }
    if (c.job === "fire") {
      const inf = info[heads[0]] || {};
      const lim = inf.max !== null && inf.max !== undefined && (inf.heights || []).length
        ? ` · never higher than ${inf.heights[Math.round((inf.max / 100) * (inf.heights.length - 1))]}` : "";
      return row(c, (firing ? "Firing now" : "Stopped") + lim, firing ? ".hot" : "");
    }
    if (c.job === "maintenance") return row(c, "Off - maintenance only: run it from the machine's own remote or menu, never in a show", ".maint");
    return row(c, "Set on the other tabs");
  });
  return h("div.fx-machine",
    h("h3.col-h", same || heads.length < 2 ? "What it is doing" : "What the first one is doing"),
    ...rows);
}

// What every firing machine gets besides its shot: an on / off switch (on
// until you switch it off, or the machine's own limit), a STOP that ends
// every shot from the programmer without disarming, and buttons for the
// Buttons page (a shot, hold to fire, on / off) for these machines.
const PROG_FIRE = ["prog-hold", "prog-latch", "prog-confetti", "prog-shot-0.5", "prog-shot-1", "prog-shot-3"];
function stopFire(heads) {
  return Promise.all(PROG_FIRE.map((owner) => run("fx_fire", { heads, down: false, owner }, { silentError: true })));
}
function fireKeys(heads, st, height = () => undefined) {
  const on = (st.runs || []).some((r) => r.key === "fire:prog-latch");
  return [bigKey(on ? "Switch off" : "On / off", on ? "It is firing" : "On until you press it again", on ? ".lit" : "", "On until you switch it off (or the machine's own limit)",
    () => (on ? stopFire(heads) : run("fx_fire", { heads, down: true, owner: "prog-latch", height: height() }, { toast: true }))),
  bigKey("STOP", "Ends every shot", ".stop", "Stop every shot from here (effects stay armed)", () => stopFire(heads))];
}
function makeRow(heads, name, height = () => undefined) {
  const make = (mode, label) => run("quick_set", { page: 1, slot: "free",
    button: { kind: "sfx", mode, label, target: { heads }, height: height() } }, { toast: true });
  return h("div.fl.fx-shots", h("span.k", "Make a button"), h("div.chip-row",
    h("button.chip", { type: "button", title: "One press, one shot", onclick: () => make("tap", `${name} shot`) }, "Shot"),
    h("button.chip", { type: "button", title: "Fires while the button is held", onclick: () => make("hold", `${name} (hold)`) }, "Hold to fire"),
    h("button.chip", { type: "button", title: "Press on, press again off", onclick: () => make("latch", `${name} on/off`) }, "On / off")));
}

// Confetti fires only after the button has been held for a full second
// (a ring fills while you hold): a stray tap can't waste the only load.
function confettiButton(heads, st) {
  const el = h("button.btn.fx-hold.confetti", { type: "button", title: "Hold for 1 second to fire" },
    h("i.fill"), h("b", "Hold 1 second to fire confetti"), h("small", "One full shot: a stray tap can't waste it"));
  let timer = 0;
  const cancel = () => { clearTimeout(timer); timer = 0; el.classList.remove("arming"); };
  el.addEventListener("pointerdown", (e) => {
    e.preventDefault();
    el.classList.add("arming");
    timer = setTimeout(() => {
      timer = 0;
      el.classList.remove("arming");
      el.classList.add("fired");
      setTimeout(() => el.classList.remove("fired"), 800);
      run("fx_fire", { heads, owner: "prog-confetti" }, { toast: true });
    }, 1000);
  });
  for (const ev of ["pointerup", "pointerleave", "pointercancel"]) el.addEventListener(ev, cancel);
  return h("div.fx-keys" + (st.armed ? "" : ".locked"), el);
}

// While a slider or a key here is held, or a number is being typed, a live
// update must not rebuild the pane: what is under the finger would be
// replaced and the drag would stop (it then only went one way until grabbed
// again).
let held = false;
let owed = null;
document.addEventListener("pointerdown", (e) => {
  if (e.target.closest && e.target.closest(":is(#laser-pane, #sfx-pane) :is(input, .fx-hold)")) held = true;
}, true);
const letGo = () => {
  if (!held) return;
  held = false;
  if (owed) { const [t, s] = owed; owed = null; renderFxPane(t, s); }
};
document.addEventListener("pointerup", letGo, true);
document.addEventListener("pointercancel", letGo, true);
const typing = () => { const f = document.activeElement; return !!(f && f.matches && f.matches(":is(#laser-pane, #sfx-pane) :is(input[type=number], select)")); };
document.addEventListener("focusout", () => setTimeout(() => { if (owed && !held && !typing()) { const [t, s] = owed; owed = null; renderFxPane(t, s); } }, 0));

let paneKey = "";
export function renderFxPane(tab, attrState) {
  if (held || typing()) { owed = [tab, attrState]; return; }
  // (the same but for the clocks, which tick below: the keys stay put)
  const key = JSON.stringify([tab, attrState, sfxState(), selHeads().map((x) => [x.head_no, x.name, x.model])],
    (k, v) => (["armed_for", "armed_left", "heater_for", "left"].includes(k) ? 0 : v));
  if (key === paneKey) return;
  paneKey = key;
  if (tab === "laser") renderLaser(attrState);
  else if (tab === "sfx") renderSfx(attrState);
}

// keep the armed line and tank bars live while the tab is open
on("lite", () => {
  const laser = $("#laser-pane"), sfx = $("#sfx-pane");
  const armed = sfxState().armed;
  for (const box of [laser, sfx]) {
    if (!box || box.closest(".tab-pane").hidden) continue;
    const line = box.querySelector(".fx-armed, .fx-disarmed:not(.fx-unlocked)");
    if (line) {
      const fresh = armedLine(sfxState(), line.dataset.what || "laser");
      if (line.className !== fresh.className || line.textContent !== fresh.textContent) line.replaceWith(fresh);
    }
    // a spark machine's heater: how long it has been warming, ticking
    if (box === sfx) {
      const st = sfxState();
      box.querySelectorAll(".fx-chan[data-job='heater'] .fx-chan-state[data-heater]").forEach((el) => {
        const fi = Object.values(st.fire || {}).find((x) => x.heater);
        if (!fi) return;
        const s = fi.heater_for || 0;
        el.textContent = `On - kept on by the desk for ${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")} (also when disarmed)`;
      });
    }
    if (box === sfx && box.querySelector(".fx-tanks") && armed !== undefined) {
      const st = sfxState();
      box.querySelectorAll(".fx-tank").forEach((row) => {
        const n = +row.dataset.n;
        const l = (st.loads || {})[n];
        if (!l) return;
        const pct = Math.round(100 * l.left / (l.full || 1));
        row.querySelector(".fx-bar i").style.width = pct + "%";
        row.lastChild.textContent = pct ? `${l.left} s` : "Empty";
      });
    }
  }
});
