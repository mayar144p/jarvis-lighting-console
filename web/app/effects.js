// The Effects tab.  Every effect is made the same way, read left to right:
// what changes (a row: Position, Colour, Level, Beam, or any one value), in
// which shape (a tile that shows it moving: tap to start, tap again to stop),
// then beside them how fast it goes and how it spreads over the lights
// (fxrows.js).  Another shape of the same thing takes over where the last
// one was, at its speed and spread.
//
// The Position row and a movement's own knobs are movepanel.js's.  What needs
// setting before it starts (roaming, painting the rig: pixpanel.js) has the
// same tiles; a tap opens its settings in the same place, with its Start.
import { state, selected, selectionHeads } from "./store.js";
import { run } from "./actions.js";
import { $, h } from "./ui.js";
import { knob } from "./speedpick.js";
import { fxPicture, livePicture, wake } from "./fxpicture.js";
import { speedRow, spreadRow } from "./fxrows.js";

// the movements, by the names their tiles have
export const MOVE_NAMES = { circle: "Circle", pan_sweep: "Sweep", tilt_bounce: "Bounce", figure_eight: "Figure 8", fan_pan: "Open and close", range: "A → B" };
export const MOVE_FX = new Set(Object.keys(MOVE_NAMES));
export function headCount(hd) {
  const n = {};
  for (const r of hd.map || []) if (!/_fine$|^unused$|^raw$/.test(r)) n[r] = (n[r] || 0) + 1;
  return Math.max(0, ...Object.values(n).filter((c) => c > 1));
}

const sel = () => selected();
const all = () => (state.snap && state.snap.fx) || [];
export const isMine = (f) => (f.from || "programmer") === "programmer";
export const isMove = (f) => MOVE_FX.has(f.lib) || f.lib === "shape";
export const fxBeats = (f) => (f.params && f.params.beats) || f.beats || 0;
const fxSpace = (f) => (f.params && f.params.space) || "";
const fxSpeed = (f) => +((f.params && f.params.speed) ?? f.speed ?? 1);
const fxSpread = (f) => +((f.params && f.params.spread) ?? f.spread ?? 0);
const plural = (n) => `${n} light${n === 1 ? "" : "s"}`;
const lights = (f) => `${(f.heads || []).length} light${(f.heads || []).length === 1 ? "" : "s"}`;
const roleWord = (r) => (["dimmer", "intensity"].includes(r) ? "level" : r === "uv" ? "UV" : r.replace(/_/g, " ").replace(/\brot\b/, "spin"));
const WAVES = [["sine", "Smooth"], ["triangle", "Straight"], ["saw", "Ramp"], ["square", "On and off"], ["random", "At random"]];
export const fxName = (f) => MOVE_NAMES[f.lib] || (settingsOf(keyOf(f)) || {}).name || f.label || `${(WAVES.find(([k]) => k === f.kind) || [0, f.kind || "Wave"])[1]} · ${roleWord(f.role || "")}`;
const nameOf = (f) => (f.role ? `wave:${f.kind}` : f.lib === "shape" ? `shape:${(f.params || {}).shape}` : f.lib);

const ROWS = [["colour", "Colour"], ["dimmer", "Level"], ["beam", "Beam"]];
let available = null;                 // what the selected lights can run (the desk's answer)
let across = false;                   // through each light's own heads
let attr = "";                        // the one value a wave runs on
let gridKey = "", runKey = "";
let picked = null;                    // the effect whose knobs show, tapped in Running

// kind -> what the side shows for it: (key) => { name, note, body, foot }
const SETTINGS = {};
let opened = null;                    // the tile whose settings are open, started or not
export function fxSettings(kind, fn, stamp = () => 0) { SETTINGS[kind] = { fn, stamp }; }
export function openFx(key) { opened = key; picked = null; renderRunning(true); }
export const openedFx = () => opened;
const settingsOf = (key) => { const s = key && SETTINGS[key.split(":")[0]]; return s ? s.fn(key) : null; };
const keyOf = (f) => (f.pix === "gradient" ? "paint:gradient" : f.pix === "matrix" ? `paint:${(f.params || {}).effect}` : f.pix ? `media:${(f.params || {}).media}` : f.lib === "roam" ? "roam" : null);
/** The one of this kind that runs on the selected lights. */
export const runningFx = (key) => mineHere().filter((f) => keyOf(f) === key).pop() || null;

/** The programmer's own effects on the selected lights. */
export const mineHere = () => { const s = new Set(sel()); return all().filter((f) => isMine(f) && (f.heads || []).some((n) => s.has(n))); };
const family = (f) => (isMove(f) || f.lib === "roam" ? "position" : f.role ? `role:${f.role}`
  : (((available && available.available) || []).find((x) => x.name === f.lib) || {}).group || f.lib);

let askedFor = "";                    // the selection `available` is for
export async function loadFx() {
  askedFor = sel().join();
  if (!sel().length) { available = null; renderFx(); return; }
  const r = await run("fx_available", { heads: sel() }, { silentError: true });
  available = r.ok ? r : null;
  renderFx();
}

/** One tile: its moving picture and its name.  Lit while it runs here. */
export function fxTile(name, label, { on, tap, title, pic }) {
  return h("button.fx-card", { type: "button", dataset: { fx: name }, title: title || label, "aria-pressed": "false", onclick: tap },
    pic ? pic(on) : fxPicture(name, on), h("b", label));
}

function rolesHere() {
  const roles = new Set();
  for (const hd of selectionHeads()) for (const r of hd.map || []) if (!["raw", "unused"].includes(r) && !/_fine$|^fx_|^laser_on$/.test(r)) roles.add(r);
  return [...roles].sort((a, b) => (b === "dimmer") - (a === "dimmer") || a.localeCompare(b));
}
const hereOn = (name) => !!runningFx(name) || mineHere().some((f) => nameOf(f) === name && (!f.role || f.role === attr));

export function renderFx() {
  const grid = $("#fx-grid");
  if (!grid) return;
  if (!available) {
    gridKey = "";
    grid.replaceChildren(...(sel().length ? [] : [h("p.muted", "Select some lights first: the effects they can run come here.")]));
    renderRunning();
    return;
  }
  const list = (available.available || []).filter((fx) => !MOVE_FX.has(fx.name));
  const roles = rolesHere();
  if (!roles.includes(attr)) attr = roles[0] || "";
  const heads = selectionHeads();
  const key = JSON.stringify([list.map((fx) => fx.name), roles, attr, across, heads.map((x) => x.head_no)]);
  if (key !== gridKey) {                    // redrawn only on a change: the tiles stay under the finger
    gridKey = key;
    const row = (fam, name, tiles) => h("div.fx-fam", { dataset: { fam } }, name, h("div.fx-cards", ...tiles));
    const tile = (fx) => fxTile(fx.name, fx.label, { on: () => hereOn(fx.name), tap: () => tapFx(fx.name) });
    const pick = h("select.select.fx-attr", { "aria-label": "The value a wave runs on", title: "Any one channel of these lights",
      onchange: () => { attr = pick.value; renderFx(); } }, ...roles.map((r) => h("option", { value: r }, roleWord(r).replace(/^./, (c) => c.toUpperCase()))));
    pick.value = attr;
    grid.replaceChildren(
      ...ROWS.map(([k, label]) => [k, label, list.filter((fx) => fx.group === k)]).filter(([, , of]) => of.length)
        .map(([k, label, of]) => row(k, h("span.k", label), of.map(tile))),
      ...(attr ? [row("wave", h("span.k", "One value", pick), WAVES.map(([k, l]) =>
        fxTile(`wave:${k}`, l, { on: () => hereOn(`wave:${k}`), tap: () => tapFx(`wave:${k}`), title: `${l}: a wave on the ${roleWord(attr)}` })))] : []),
      ...(heads.some((x) => headCount(x) > 1) ? [h("button.chip.fx-across" + (across ? ".on" : ""), { type: "button", "aria-pressed": String(across),
        title: "The next colour, level or beam effect runs through each light's own heads (a Wave 360's four) as if each were a light",
        onclick: () => { across = !across; renderFx(); } }, "Through each light's heads")] : []));
  }
  renderRunning();
}

// Tap: start it - or stop it, when it runs here already.  What it takes over
// from (the same thing on the same lights) hands on its spread and its lock.
async function tapFx(name) {
  const here = mineHere();
  const on = here.filter((f) => nameOf(f) === name && (!f.role || f.role === attr));
  if (on.length) { for (const f of on) run("stop_fx", { id: f.id }); return; }
  const wave = name.startsWith("wave:") && name.slice(5);
  const spec = wave ? null : (available.available || []).find((x) => x.name === name);
  const fam = wave ? `role:${attr}` : spec.group;
  const was = here.find((f) => family(f) === fam);
  const keep = was ? { spread: fxSpread(was), beats: fxBeats(was), space: fxSpace(was) } : {};
  picked = opened = null;
  let r;
  if (wave) {
    r = await run("run_fx", { attribute: attr, wave, speed: was ? fxSpeed(was) : 0.5, spread: keep.spread || 0, heads: sel(), replace: true,
      ...(was && was.role ? { base: was.base, depth: was.depth } : {}) }, { toast: true });
    if (r.ok && keep.beats) await run("fx_beats", { id: r.fx, beats: keep.beats }, { silentError: true });
    if (r.ok && keep.space) await run("fx_space", { id: r.fx, space: keep.space }, { silentError: true });
  } else {
    const params = {};
    for (const p of spec.params || []) params[p.key] = p.default;
    if (was && !was.role && params.speed !== undefined) params.speed = fxSpeed(was);
    if (keep.spread) params.spread = keep.spread;
    if (keep.beats) params.beats = keep.beats;
    if (keep.space) params.space = keep.space;
    if (COLOUR_FX.has(name) && fxColours(name).length) params.colours = fxColours(name);
    r = await run("run_fx", { name, params, heads: sel(), across, replace: true }, { toast: true });
  }
  if (r.ok) { picked = r.fx; renderRunning(true); }
}

// Your own colours for a colour effect (and Breathe): the colours it goes
// through, in order - none chosen, every colour the light can make.  Kept
// per effect between runs.
const COLOUR_FX = new Set(["rainbow", "colour_chase", "alternate", "fan", "breathe"]);
const FX_SWATCHES = [["#ff0000", "Red"], ["#ff6a00", "Orange"], ["#ffd000", "Yellow"], ["#00ff00", "Green"], ["#00ffff", "Cyan"],
  ["#0040ff", "Blue"], ["#7a00ff", "Purple"], ["#ff00ff", "Magenta"], ["#ff4fa0", "Pink"], ["#ffffff", "White"]];
const FX_COLS_KEY = "haze.fxColours";
function fxColours(name) {
  try { return (JSON.parse(localStorage.getItem(FX_COLS_KEY) || "{}")[name] || []).slice(0, 8); } catch { return []; }
}
function setFxColours(name, cols) {
  try {
    const kept = JSON.parse(localStorage.getItem(FX_COLS_KEY) || "{}");
    kept[name] = cols;
    localStorage.setItem(FX_COLS_KEY, JSON.stringify(kept));
  } catch { /* private window */ }
}
function colourPicker(f) {
  const box = h("div.fxr.fx-cols");
  let cols = [...((f.params && f.params.colours) || [])];
  const apply = (next) => {
    cols = next;
    setFxColours(f.lib, cols);
    run("fx_tweak", { id: f.id, params: { colours: cols } }, { silentError: true });
    draw();
  };
  const draw = () => {
    const custom = h("input", { type: "color", value: "#ff00aa", "aria-label": "Any colour",
      onchange: (e) => { if (cols.length < 8) apply([...cols, e.target.value]); } });
    box.replaceChildren(
      h("div.fxr-h", h("span.k", "Colours"),
        cols.length ? h("button.linkish", { type: "button", title: "Back to every colour the light can make", onclick: () => apply([]) }, "Clear")
          : h("span.muted.small", f.lib === "breathe" ? "the ones the lights have" : "every colour the light makes")),
      cols.length ? h("div.fx-cols-row", ...cols.map((c, i) => h("button.fx-col.on", { style: `--c:${c}`, title: "Take this colour out", "aria-label": `Take colour ${i + 1} out`,
        onclick: () => apply(cols.filter((_, j) => j !== i)) }, h("span", String(i + 1))))) : null,
      cols.length < 8 ? h("div.fx-cols-row",
        ...FX_SWATCHES.map(([c, n]) => h("button.fx-col", { style: `--c:${c}`, title: `Add ${n}`, "aria-label": `Add ${n}`, onclick: () => apply([...cols, c]) })),
        h("label.fx-col.fx-col-any", { title: "Add any colour" }, "+", custom)) : null);
  };
  draw();
  return box;
}

// a library effect's own knobs, in plain words (its speed and spread have
// their rows; `rate` is a second speed there and stays as it is)
const KNOB_WORDS = { low: "Lowest %", high: "Highest %", depth: "How many spark", density: "How many flash" };
const STEPS_ITSELF = new Set(["colour_chase", "alternate", "fan", "dimmer_chase", "sparks", "strobe_random", "shutter_flicker"]);

/** The knobs of a colour, level, beam or one-value effect. */
function knobs(f) {
  const tweak = (params) => run("fx_tweak", { id: f.id, params }, { silentError: true });
  const spec = (((available && available.available) || []).find((x) => x.name === f.lib) || {}).params || [];
  const p = f.params || {};
  const pct = (key, label, get, set) => { const v = get(); return knob({ label, value: v, min: 0, max: 100, step: { add: 5 }, halves: false, onSet: set }); };
  const rows = [speedRow({ value: fxSpeed(f), unit: f.role ? "a second" : "×", beats: fxBeats(f), onSpeed: (v) => tweak({ speed: v }), onBeats: (b) => run("fx_beats", { id: f.id, beats: b }) })];
  if (!f.steps && !f.pix && f.lib !== "roam") {
    const own = STEPS_ITSELF.has(f.lib);
    rows.push(spreadRow({ value: fxSpread(f), count: (f.heads || []).length, space: fxSpace(f),
      onSpread: own ? null : (v) => tweak({ spread: v }), onSpace: (v) => run("fx_space", { id: f.id, space: v }) }));
  } else if (f.steps) rows.push(spreadRow({ space: fxSpace(f), onSpace: (v) => run("fx_space", { id: f.id, space: v }) }));
  if (COLOUR_FX.has(f.lib)) rows.push(colourPicker(f));
  const extra = [];
  if (f.role) {                         // a wave: from and to, whatever the channel's own numbers
    const top = ["dimmer", "intensity", "zone_dimmer"].includes(f.role) ? 100 : 255;
    let lo = Math.round((f.base / top) * 100), hi = Math.round(((f.base + f.depth) / top) * 100);
    const send = () => tweak({ base: Math.round((Math.min(lo, hi) / 100) * top), depth: Math.round((Math.abs(hi - lo) / 100) * top) });
    extra.push(pct("low", "Lowest %", () => lo, (v) => { lo = v; send(); }), pct("high", "Highest %", () => hi, (v) => { hi = v; send(); }));
  }
  for (const q of spec) {
    if (["speed", "phase", "spread"].includes(q.key) || (q.key === "rate" && q.label !== "hits")) continue;
    extra.push(knob({ label: KNOB_WORDS[q.key] || "Hits a second", value: +(p[q.key] ?? q.default), min: q.min, max: q.max,
      step: { add: Math.max(0.01, +((q.max - q.min) / 20).toPrecision(2)) }, halves: false, onSet: (v) => tweak({ [q.key]: v }) }));
  }
  if (extra.length) rows.push(h("div.fxr.fxr-two", ...extra));
  return rows;
}

/** Whose knobs show: "move" (movepanel.js draws them) or "fx".  Called when
 *  a movement is started. */
export function fxSide(id = null) { picked = id; opened = null; renderRunning(true); }

function current() {
  if (opened) return runningFx(opened);
  const list = all().filter(isMine);
  const kept = picked !== null && list.find((f) => f.id === picked);
  if (kept) return kept;
  const here = mineHere();
  return here[here.length - 1] || null;
}
/** The movement whose knobs show beside the tiles (movepanel.js). */
export const currentMove = () => { const f = current(); return f && isMove(f) ? f : null; };

export function renderRunning(force = false) {
  const box = $("#fx-running");
  if (!box) return;
  // (selected on a phone, in the 3D's window...: their effects, not the last ones')
  if (sel().join() !== askedFor && !$("#fxp").closest("[hidden]")) loadFx();
  const list = all(), cur = current();
  for (const t of document.querySelectorAll("#fxp .fx-card[data-fx]")) {
    const on = hereOn(t.dataset.fx);
    if (t.classList.contains("on") !== on) { t.classList.toggle("on", on); t.setAttribute("aria-pressed", String(on)); wake(400); }
  }
  // settings open for a tile, or for one of those running here
  if (opened && !settingsOf(opened)) opened = null;
  const at = opened || (cur && keyOf(cur)), set = settingsOf(at);
  for (const t of document.querySelectorAll("#fxp .fx-card[data-fx]")) t.classList.toggle("open", t.dataset.fx === at);
  // (speeds and spreads aren't in the key: the knobs follow them in place,
  // so a drag is never rebuilt under the finger)
  const key = JSON.stringify([at, at && set ? SETTINGS[at.split(":")[0]].stamp(at) : 0, cur && cur.id, sel().length, list.map((f) => [f.id, fxName(f), f.from, (f.heads || []).length, fxBeats(f), fxSpace(f)]), !!available]);
  if (!force && key === runKey) return;
  runKey = key;
  const pick = set ? "set" : !cur ? "none" : isMove(cur) ? "move" : "fx";
  $("#fxp").dataset.pick = pick;
  $("#fx-now").replaceChildren(...(set ? [
    h("header.fx-now-h", h("div", h("h3", set.name), h("small.muted", cur ? lights(cur) : set.note || (sel().length ? plural(sel().length) : ""))),
      cur ? h("button.btn.small", { type: "button", "aria-label": `Stop ${set.name}`, onclick: () => run("stop_fx", { id: cur.id }) }, "Stop") : null),
    cur ? livePicture(() => (all().find((f) => f.id === cur.id) || cur).heads || [], cur.lib === "roam") : set.pic || null].filter(Boolean)
    : cur ? [
    h("header.fx-now-h", h("div", h("h3", fxName(cur)), h("small.muted", lights(cur))),
      h("button.btn.small", { type: "button", "aria-label": `Stop ${fxName(cur)}`, onclick: () => run("stop_fx", { id: cur.id }) }, "Stop")),
    livePicture(() => (all().find((f) => f.id === cur.id) || cur).heads || [], isMove(cur) || cur.lib === "roam" || ["pan", "tilt"].includes(cur.role))]
    : sel().length ? [h("h3", "Tap an effect to start it"), h("p.muted.small", "Its speed and how it spreads over the lights are set here, the same way for every effect.")]
      : [h("h3", "Select some lights first"), h("p.muted.small", "Then tap an effect: it starts on them, and its settings come here.")]));
  $("#fx-params").replaceChildren(...(set ? [...set.body, set.start && !cur ? h("button.btn.primary.fx-start", { type: "button", disabled: !sel().length, title: sel().length ? "" : "Select some lights first", onclick: set.start }, sel().length ? "Start" : "Select some lights first") : null].filter(Boolean)
    : pick === "fx" ? knobs(cur) : []));
  import("./movepanel.js").then((m) => m.renderMoveKnobs());
  $("#fx-stops").replaceChildren(...[
    list.some(isMine) && list.some((f) => !isMine(f))
      ? h("button.btn.small.ghost", { title: "Stop the effects you started; cues' and buttons' effects keep playing", onclick: () => run("stop_fx", { programmer: true }) }, "Stop mine") : null,
    list.length > 1 || (list.length && !isMine(list[0]))
      ? h("button.btn.small.ghost", { title: "Stop every effect, cues' and buttons' too", onclick: () => run("stop_fx", {}) }, "Stop all") : null].filter(Boolean));
  // a button's, cue's or the timeline's effect: Stop only - its knobs are
  // changed in it (turned here, they changed a playing button by accident)
  const others = list.filter((f) => f !== cur);
  $(".fxp-run").hidden = !others.length;
  box.replaceChildren(...others.map((f) => h("div.fx-run",
    isMine(f) ? h("button.fx-run-n", { type: "button", title: "Its knobs", onclick: () => fxSide(f.id) }, h("b", fxName(f)), h("small", lights(f)))
      : h("span.fx-run-n", { title: `Its speed, size and timing are the ${f.from}'s - change them there` }, h("b", fxName(f)), h("small", `${lights(f)} · from a ${f.from}`)),
    h("button.btn.small", { type: "button", "aria-label": `Stop ${fxName(f)}`, onclick: () => run("stop_fx", { id: f.id }) }, "Stop"))));
}

/** The one that would be saved by name: the last effect started here. */
export const savable = () => { const f = opened ? mineHere().filter((x) => !x.pix).pop() : current(); return f && f.lib && f.lib !== "roam" && f.lib !== "shape" ? f : null; };

export function initEffects() {
  const el = $("#fxp");
  if (el) el.addEventListener("pointermove", () => wake(3000), { passive: true });
}
