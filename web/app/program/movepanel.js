// Moving lights, in three places: Position (point them with one tap, nudge
// them while watching the real beam), Effects (movements that stay where they
// are aimed, their knobs beside them) and the Room page (where beams may go,
// and each light's own range).
//
// Built from the venue (spots come from its dance floor and zones) and the
// engine's movement effects (app/effects/motion.py): a shape of a given size around
// the aim, fitted inside each light's range, never faster than its motor.
import { MOVE_NAMES, currentMove, fxBeats, fxSettings, fxSide, fxTile, mineHere, openFx, renderRunning, runningFx } from "./effects.js";
import { drawnPicture, pathPicture } from "./fxpicture.js";
import { speedRow, spreadRow } from "./fxrows.js";
import { get } from "../core/api.js";
import { state, on, selectionHeads } from "../core/store.js";
import { run } from "../core/actions.js";
import { $, h, toast } from "../core/ui.js";
import { aimBlock } from "./aimfollow.js";
import { roomThumb } from "./aimroom.js";
import { filled } from "./beampic.js";
import { axisRows } from "./byhand.js";
import { openShapeEditor, runShape, setShapeKnobs, shapes } from "./shapeeditor.js";

const MOVES = Object.entries(MOVE_NAMES);
const MOVE_KINDS = new Set([...MOVES.map((m) => m[0]), "shape"]);
const SIZES = [["S", 10], ["M", 20], ["L", 40]];

// the knobs, remembered while the page is open
const knobs = { direction: 1, arc: 360, size: 20, secs: 8, spread: 0, lock: 0, across: false, zone: "",
  // A → B: degrees from the middle of each light's travel; bounce / loop / once
  panA: -45, panB: 45, tiltA: 0, tiltB: 0, mode: 0, fullPan: false, fullTilt: false, cells: {}, tiltSecs: 0, panSecs: 0 };
// EACH LIGHT'S OWN: selecting another light shows ITS settings (from the
// movement running on it, else the ones last used for it, else the
// defaults) - one set for the whole desk showed the last light's numbers
const KNOB_DEFAULTS = JSON.parse(JSON.stringify(knobs));
const PER_LIGHT = ["direction", "arc", "size", "secs", "spread", "lock", "across", "panA", "panB", "tiltA", "tiltB",
  "mode", "fullPan", "fullTilt", "cells", "tiltSecs", "panSecs"];
let perLight = (() => { try { return JSON.parse(localStorage.getItem("haze.moveKnobs") || "{}"); } catch { return {}; } })();
let knobsFor = "";
function rememberKnobs() {
  const saved = {};
  for (const k of PER_LIGHT) saved[k] = JSON.parse(JSON.stringify(knobs[k]));
  for (const x of movers()) perLight[x.head_no] = saved;
  try { localStorage.setItem("haze.moveKnobs", JSON.stringify(perLight)); } catch { /* private window */ }
}
function loadKnobs(sel) {
  const mem = sel[0] && perLight[sel[0].head_no];
  for (const k of PER_LIGHT) knobs[k] = JSON.parse(JSON.stringify(mem && mem[k] !== undefined ? mem[k] : KNOB_DEFAULTS[k]));
}
// what a running movement plays now, wherever it was set (a button's, a
// phone, a command): the knobs show that
function takeFrom(f) {
  const p = f.params || {}, turn = (v) => (v ? Math.round(10 / v) / 10 : 0);
  const zones = ((state.snap && state.snap.venue) || {}).zones || [];
  Object.assign(knobs, {
    ...(p.speed && !p.beats ? { secs: turn(p.speed) } : {}), size: p.size ?? knobs.size, arc: p.arc ?? knobs.arc,
    direction: p.direction ?? knobs.direction, spread: p.spread ?? knobs.spread, lock: p.lock ?? knobs.lock, across: !!p.across,
    zone: (zones.find((z) => z.id === p.zone) || {}).kind || "" });
  if (f.lib === "range") {
    Object.assign(knobs, { panA: p.pan_a ?? knobs.panA, panB: p.pan_b ?? knobs.panB, tiltA: p.tilt_a ?? knobs.tiltA, tiltB: p.tilt_b ?? knobs.tiltB,
      mode: p.mode ?? knobs.mode, fullPan: !!p.full_pan, fullTilt: !!p.full_tilt, tiltSecs: turn(p.tilt_speed), panSecs: turn(p.pan_speed), cells: p.cells || {} });
  }
}
let lastKey = "";
let own = { key: "", attrs: [] };         // the selection's own motor channels (Wave spin...)

// ---------------------------------------------------- a light's own moves
// A light's own motor channels (a Wave 360's continuous pan rotation, its
// built-in tilt programs, their speeds) arrive as ranges like "1-127
// counter-clockwise with decreasing speed".  Here they become ↺ ■ ↻ and a
// slow-to-fast slider; Haze works out the value inside the right range.
const OWN_RE = /rotat|spin|auto ?tilt|built.?in|program|macro|movement|moves?\b/i;
const slowFirst = (text) => !/decreas|fast\s*(to|->|→|-)\s*slow/i.test(text || "");

function inRange(slot, speed01) {
  const s = Math.max(0, Math.min(1, speed01));
  const f = slowFirst(slot.name) ? s : 1 - s;
  return Math.round(slot.from + f * (slot.to - slot.from));
}

async function loadOwn() {
  const heads = movers().map((x) => x.head_no);
  const key = heads.join(",");
  if (!heads.length) { own = { key, attrs: [] }; return; }
  if (own.key === key) return;
  try {
    const d = await get("/api/console/attributes?heads=" + key);
    const attrs = (d.pages || []).flatMap((p) => p.attrs || [])
      .filter((a) => /^aux\d+$/.test(a.role) && OWN_RE.test(a.name || ""));
    own = { key, attrs };
  } catch {
    own = { key, attrs: [] };
  }
  render(true);
}

// send a light's own channel and remember it, so the control shows it at once
// (redraw false while a slider is being dragged - rebuilding it would drop the drag)
function setOwn(a, value, redraw = true) {
  a.value = value;
  if (redraw) { own.rev = (own.rev || 0) + 1; render(true); }
  return run("set_attribute", { attribute: a.role, value });
}

// (a Sharpy Plus turns four things: each row says which)
const spinName = (name) => {
  const what = String(name || "").replace(/rotat\w*|spin\w*|index\w*|continuous|\(.*?\)|[/,-]/gi, " ").replace(/\s+/g, " ").trim();
  return what ? `${what} spin` : "Spin";
};

function spinControl(a) {
  const slots = a.slots || [];
  const ccw = slots.find((s) => /counter|anti|ccw|left/i.test(s.name));
  const cw = slots.find((s) => s !== ccw && /clockwise|\bcw\b|right/i.test(s.name));
  const stop = slots.find((s) => /no function|stop|off|^0$/i.test(s.name));
  if (!ccw || !cw) return null;
  const cur = a.value;
  const dir = cur == null ? 0 : cur >= ccw.from && cur <= ccw.to ? -1 : cur >= cw.from && cur <= cw.to ? 1 : 0;
  const slot = dir < 0 ? ccw : dir > 0 ? cw : null;
  const speed0 = slot && cur != null ? (slowFirst(slot.name) ? (cur - slot.from) : (slot.to - cur)) / ((slot.to - slot.from) || 1) : 0.3;
  const speed = h("input", { type: "range", min: 0, max: 100, value: Math.round(speed0 * 100), title: "Spin speed" });
  const send = (d, redraw = true) => {
    if (d === 0) return setOwn(a, stop ? stop.from : 0);
    return setOwn(a, inRange(d < 0 ? ccw : cw, +speed.value / 100), redraw);
  };
  let t = 0;
  speed.addEventListener("input", () => {
    clearTimeout(t);
    const d = dir;
    if (d) t = setTimeout(() => send(d, false), 60);
  });
  const b = (label, d, title) => h("button.chip" + (dir === d ? ".on" : ""), { title, onclick: () => send(d) }, label);
  return h("div.mv-row", h("span.k", { title: a.name }, spinName(a.name)),
    h("span.chip-row", b("↺", -1, "Spin counter-clockwise"), b("Stop", 0, "Stop spinning"), b("↻", 1, "Spin clockwise")),
    h("span.muted.small", "slow"), speed, h("span.muted.small", "fast"));
}

function speedControl(a) {
  const full = a.full || 255;
  const input = h("input", { type: "range", min: 0, max: full, value: a.value ?? 0 });
  let t = 0;
  input.addEventListener("input", () => {
    clearTimeout(t);
    const v = +input.value;
    t = setTimeout(() => { a.value = v; run("set_attribute", { attribute: a.role, value: v }, { silentError: true }); }, 60);
  });
  return h("div.mv-row", h("span.k", (a.name || "").replace(/speed/i, "").trim() || "Speed"),
    h("span.muted.small", "slow"), input, h("span.muted.small", "fast"));
}

function ownBlock() {
  if (!own.attrs.length) return null;
  const rows = [];
  for (const a of own.attrs) {
    const spin = /rotat|spin/i.test(a.name || "") ? spinControl(a) : null;
    if (spin) { rows.push(spin); continue; }
    if (/speed/i.test(a.name || "")) { rows.push(speedControl(a)); continue; }
    if ((a.slots || []).length) {
      rows.push(h("div.mv-row", h("span.k", a.name), h("select.select", {
        onchange: (e) => setOwn(a, +e.target.value),
      }, ...(a.slots || []).map((s) => h("option", { value: s.value, selected: a.value != null && a.value >= s.from && a.value <= s.to }, s.name)))));
    }
  }
  return rows.length ? { name: "Its own moves", body: [...rows,
    h("p.muted.small", "Programs built into the light, run by its own motors. Keep its tilt pointing down, so a spin stays on the floor.")] } : null;
}

const movers = () => selectionHeads().filter((x) => (x.map || []).includes("pan") || (x.map || []).includes("tilt"));
// what the selected lights can do: some only tilt (a CO2 jet, a bar), some only pan
const axes = () => {
  const ms = movers();
  return { pan: ms.some((x) => x.map.includes("pan")), tilt: ms.some((x) => x.map.includes("tilt")),
    both: ms.some((x) => x.map.includes("pan") && x.map.includes("tilt")) };
};
// a movement needs these axes
const NEEDS = { circle: "both", figure_eight: "both", pan_sweep: "pan", fan_pan: "pan", tilt_bounce: "tilt", range: null };
const canRun = (name, ax = axes()) => { const n = NEEDS[name]; return !n || (n === "both" ? ax.both : ax[n]); };
const lasers = () => selectionHeads().filter((x) => (x.map || []).some((r) => r === "laser_on" || r === "laser_y" || r.startsWith("laser_beam")));
const EYE_SAFE_M = 3;                      // beams stay at least this high over a crowd
const params = () => ({
  speed: +(1 / knobs.secs).toFixed(4), size: knobs.size, arc: knobs.arc,
  direction: knobs.direction, spread: knobs.spread, lock: knobs.lock,
  pan_a: knobs.panA, pan_b: knobs.panB, tilt_a: knobs.tiltA, tilt_b: knobs.tiltB, mode: knobs.mode,
  full_pan: knobs.fullPan ? 1 : 0, full_tilt: knobs.fullTilt ? 1 : 0,
  tilt_speed: knobs.tiltSecs ? +(1 / knobs.tiltSecs).toFixed(4) : 0,
  pan_speed: knobs.panSecs ? +(1 / knobs.panSecs).toFixed(4) : 0,
  ...(Object.keys(knobs.cells).length ? { cells: knobs.cells } : {}),
  ...(knobs.zone && zoneKinds().some(([k]) => k === knobs.zone) ? { zone: knobs.zone } : {}),
});
// the room's zones (dance floor, DJ booth...) a movement can be kept on
export const zoneKinds = () => [...new Map((((state.snap && state.snap.venue) || {}).zones || [])
  .map((z) => [z.kind, z.name || z.kind])).entries()];
const zoneName = () => ((zoneKinds().find(([k]) => k === knobs.zone) || [])[1] || "zone").toLowerCase();

// (a path takes the knobs, and the beat and the way through the room of the
// movement it takes over from)
const kept = () => { const f = mineHere().find((x) => MOVE_KINDS.has(x.lib)); return f ? { beats: fxBeats(f) || undefined, space: (f.params || {}).space || undefined } : {}; };
setShapeKnobs(() => ({ ...params(), ...kept(), zoneName: knobs.zone ? zoneName() : "" }));

// a tile: start it - or stop it, when it runs here
async function tapMove(name) {
  const heads = movers().map((x) => x.head_no);
  if (!heads.length) { toast("Select a moving light first"); return; }
  const on = mineHere().filter((f) => f.lib === name);
  if (on.length) { for (const f of on) run("stop_fx", { id: f.id }); return; }
  rememberKnobs();
  // replace: the desk swaps out the movement already on these lights (never two at once)
  const r = await run("run_fx", { name, params: { ...params(), ...kept() }, heads, across: knobs.across && multiTilt(), replace: true }, { toast: true });
  if (r.ok) fxSide(r.fx);
}
async function tapPath(sh) {
  const on = mineHere().filter((f) => f.lib === "shape" && (f.params || {}).shape === sh.id);
  if (on.length) { for (const f of on) run("stop_fx", { id: f.id }); return; }
  rememberKnobs();
  const r = await runShape(sh.id);
  if (r.ok) fxSide(r.fx);
}

// a Wave 360 has four tilts: a movement can run across them (a tilt wave)
const multiTilt = () => movers().some((x) => (x.map || []).filter((r) => r === "tilt").length > 1);

// A knob turned: the movement on show changes as it runs, from where it is.
// Where it runs (a zone), or head by head, it starts again with the new ones.
let changed = 0;                          // (when: what the desk says is a moment behind the finger)
let applying = Promise.resolve();
function reapply(again = false) { rememberKnobs(); changed = performance.now(); applying = applying.then(() => apply(again), () => apply(again)); return applying; }
async function apply(again) {
  const f = currentMove();
  if (!f) return;
  const p = params(), was = f.params || {};
  if (!again) {
    const diff = Object.fromEntries(Object.entries(p).filter(([k, v]) => typeof v === "number" && k in was && Math.abs(v - was[k]) > 1e-6 && !(k === "speed" && was.beats)));
    if (Object.keys(diff).length) await run("fx_tweak", { id: f.id, params: diff }, { silentError: true });
    return;
  }
  const keep = { beats: fxBeats(f) || undefined, space: was.space || undefined };
  const r = f.lib === "shape"
    ? await run("run_shape", { id: was.shape, heads: f.heads, speed: p.speed, size: p.size, spread: p.spread, direction: p.direction, zone: p.zone, ...keep }, { silentError: true })
    : await run("run_fx", { name: f.lib, params: { ...p, ...keep }, heads: f.heads, across: knobs.across && multiTilt(), replace: true }, { silentError: true });
  if (r.ok) fxSide(r.fx);
}

function chips(items, isOn, pick, again = false) {
  return items.map(([label, value, title]) => h("button.chip" + (isOn(value) ? ".on" : ""), {
    type: "button", title: title || "", onclick: () => { pick(value); renderMoveKnobs(true); reapply(again); },
  }, label));
}

function section(title, ...kids) {
  return h("div.mv-sec", h("h3", title), ...kids.filter(Boolean));
}

function spotsBlock() {
  const spots = (state.snap && state.snap.move_spots) || [];
  if (!spots.length) {
    return h("div.mv-spotbox", h("h3", "Point at"), h("p.muted.small", "Draw a dance floor on the Room page (and the DJ, the stage, the bar) and each is a press here."));
  }
  const by = Object.fromEntries(spots.map((s) => [s.key, s]));
  // every place and formation as a picture: your room with these lights
  // pointing there; rest on one and the lights on screen show it
  const tile = (label, title, what, to) => h("button.pool-tile.mv-spot", { type: "button", title, dataset: { peek: JSON.stringify(what) },
    onclick: () => run("aim_spot", what.formation ? { formation: what.formation } : { spot: what.spot }, { toast: true }) }, h("span.pool-pic", roomThumb(to)), h("b", label));
  const all = (at) => (lights) => Object.fromEntries(lights.map((x) => [x.head_no, at]));
  // (as the desk lays them out: app/engine/move.py aim_spot)
  const across = (x) => (lights) => Object.fromEntries([...lights].sort((a, b) => (+a.x || 0) - (+b.x || 0))
    .map((l, i, a) => [l.head_no, [x(a.length > 1 ? i / (a.length - 1) : 0.5), 0, by.floor.z]]));
  return h("div.mv-spotbox",
    h("h3", "Point at"),
    h("div.pool-tiles", ...spots.map((s) => {
      // two zones with the same name (two DJ zones): numbered, not "DJ DJ"
      const same = spots.filter((x) => x.label === s.label);
      const label = same.length > 1 ? `${s.label} ${same.indexOf(s) + 1}` : s.label;
      return tile(label, `Every selected light points at ${label}, each from where it hangs`, { spot: s.key }, all([s.x, s.y, s.z]));
    })),
    ...(by.floor && by.left && by.right ? [h("h3", "Across the dance floor"), h("div.pool-tiles",
      tile("Spread out", "The lights spread across the dance floor", { formation: "fan" }, across((t) => by.left.x + (by.right.x - by.left.x) * t)),
      tile("Cross", "The left lights to the right side, the right lights to the left", { formation: "cross" }, across((t) => (t < 0.5 ? by.right.x : by.left.x))),
      tile("Split", "The left half to the left, the right half to the right", { formation: "split" }, across((t) => (t < 0.5 ? by.left.x : by.right.x))))] : []));
}

// Roam: the selected movers wander inside the zones picked (each light on
// its own path, aimed from where it hangs) - "hover round the dance floor
// and the DJ booth".  Several zones share the lights out.
const roamPick = new Set(["dancefloor"]);
let roamPct = 25;               // % of the fastest these lights can follow
// how fast they wander: a % of the fastest the selected lights can follow
const roamWord = (p) => `${p}%`;
const NO_ROAM = new Set(["dj", "bar", "stage", "foh", "backstage", "keepout"]);
// (never over the DJ, the bar, the stage, the operator or a keep-out: the
// desk refuses those, app/room/roomsense.py NO_ROAM)
const roamKinds = () => [...new Map((((state.snap && state.snap.venue) || {}).zones || []).filter((z) => !NO_ROAM.has(z.kind)).map((z) => [z.kind, z.name || z.kind])).entries()];
const startRoam = () => run("roam", { zones: [...roamPick], percent: roamPct }, { toast: true });
let roamT = 0;
function roamBlock() {
  const kinds = roamKinds();
  if (!axes().both || !kinds.length) return null;
  for (const k of [...roamPick]) if (!kinds.some(([x]) => x === k)) roamPick.delete(k);
  if (!roamPick.size) roamPick.add(kinds[0][0]);
  const on = () => runningFx("roam");
  // (changed while they roam: they go on with it at once)
  const again = () => { clearTimeout(roamT); if (on()) roamT = setTimeout(startRoam, 250); };
  const out = h("output", roamWord(roamPct));
  const speed = filled(h("input", { type: "range", min: 5, max: 100, step: 5, value: roamPct, "aria-label": "Roam speed",
    title: "How fast they wander, as a share of the fastest these lights can follow (100% = their motors at full speed)" }));
  speed.addEventListener("input", () => { roamPct = +speed.value; out.textContent = roamWord(roamPct); });
  speed.addEventListener("change", again);
  return { name: "Roam", start: startRoam, body: [
    h("div.fxr", h("div.fxr-h", h("span.k", "Where")), h("div.chip-row", ...kinds.map(([k, name]) => h("button.chip" + (roamPick.has(k) ? ".on" : ""), {
      type: "button", "aria-pressed": String(roamPick.has(k)), title: `Wander inside the ${name}`,
      onclick: () => { if (roamPick.has(k) && roamPick.size > 1) roamPick.delete(k); else roamPick.add(k); again(); renderRunning(true); } }, name)))),
    h("div.fxr", h("div.fxr-h", h("span.k", "How fast"), h("span.muted.small", "of the fastest they can")), h("div.fl.bare", speed, out)),
    h("p.muted.small", "Each light wanders on a path of its own, never over the DJ, the bar, the stage or a keep-out zone.")] };
}
// lights wandering inside a zone
const roamPic = (on) => drawnPicture((g, w, hh, t, k) => {
  g.strokeStyle = k.line; g.lineWidth = 2; g.setLineDash([4, 4]); g.strokeRect(w * 0.14, 7, w * 0.72, hh - 14); g.setLineDash([]);
  g.fillStyle = k.own;
  for (let i = 0; i < 5; i++) { g.beginPath(); g.arc(w * (0.5 + 0.3 * Math.sin(t * (0.5 + i * 0.13) + i * 2.1)), hh * (0.5 + 0.26 * Math.sin(t * (0.7 + i * 0.11) + i * 1.3)), 3.5, 0, 7); g.fill(); }
}, on);
// the light itself turning
const ownPic = (on) => drawnPicture((g, w, hh, t, k) => {
  const r = hh / 2 - 8, a = t * 1.6;
  g.strokeStyle = k.line; g.lineWidth = 2; g.beginPath(); g.arc(w / 2, hh / 2, r, 0, 7); g.stroke();
  g.strokeStyle = g.fillStyle = k.own; g.beginPath(); g.arc(w / 2, hh / 2, r, a, a + 1.9); g.stroke();
  g.beginPath(); g.arc(w / 2 + Math.cos(a + 1.9) * r, hh / 2 + Math.sin(a + 1.9) * r, 3.5, 0, 7); g.fill();
}, on);

// Where the beams may go: the room's keep-out zones and the lights told to
// stay in a zone (app/engine/zones.py) - every cue, palette, effect and roam
// is held by them (zones.js).
function zonesBlock() {
  const snap = state.snap || {};
  const zs = (snap.venue && snap.venue.zones) || [];
  const staying = (snap.patch || []).filter((x) => (x.stay || []).length);
  const name = (id) => (zs.find((z) => z.id === id) || {}).name || "a zone";
  return section("Keep lights in a zone",
    h("p.muted.small", (staying.length ? `${staying.length} light${staying.length === 1 ? " stays" : "s stay"} in ${[...new Set(staying.flatMap((x) => x.stay.map(name)))].join(" / ")}.` : "No light is held in a zone.")
      + " Everything a held light plays stays inside: cues, saved positions, effects, roams."),
    h("div.row-btns", h("button.btn", { title: "These lights' beams stay inside the zones you pick", onclick: () => import("../room/zones.js").then((m) => m.openZones("stay")) }, "Keep lights in a zone…")));
}

// Movements fit the dance floor: every mover's own pan/tilt range for the
// floor, worked out from where it hangs - a circle or a sweep is shrunk to
// fit, keeping its shape (a zone only stops a beam at its edge).  "Cues &
// aims too" is the old way of holding everything on the floor (Keep lights
// in a zone does it exactly): shown only while a show has it on.
function floorBlock() {
  const snap = state.snap || {};
  const n = snap.floor_movers || 0;
  if (!n) {
    return section("Movements fit the dance floor",
      h("p.muted.small", "Mark out a dance floor (above, or draw it in Arrange) - then circles and sweeps are sized to stay on it."));
  }
  const toggle = (label, key, on, title) => h("button.chip" + (on ? ".on" : ""), {
    title, onclick: () => run("floor_safe", { [key]: !on }, { toast: true }),
  }, (on ? "✓ " : "") + label);
  let checking = false;
  return section("Movements fit the dance floor",
    h("div.chip-row",
      toggle("Circles and sweeps fit on the floor", "movement", snap.floor_safe !== false,
        "Circles, sweeps and the rest are sized to stay on the dance floor for every light, keeping their shape"),
      snap.floor_lock ? toggle("Cues & aims too (old)", "everything", true,
        "This show holds everything on the floor the old way - Keep lights in a zone (above) does it exactly; tap to turn this off") : null),
    h("div.mv-row",
      h("span.muted.small", n === 1 ? "1 moving light knows where the floor is." : `${n} moving lights know where the floor is.`),
      h("button.btn.small", {
        title: "Point the selection at the front, right, back and left of the floor in turn - check each real beam lands on it",
        onclick: async () => {
          if (checking) return;
          checking = true;
          for (const spot of ["front", "right", "back", "left", "floor"]) {
            await run("aim_spot", { spot }, { silentError: true });
            toast(`Check: ${spot === "floor" ? "centre" : spot}`, "ok");
            await new Promise((r) => setTimeout(r, 1600));
          }
          checking = false;
        },
      }, "Check the floor")));
}

/** The Position row of the Effects tab: what can move the selected lights. */
function movementRow() {
  const here = (test) => () => mineHere().some(test);
  const ax = axes();
  return h("div.fx-fam", { dataset: { fam: "position" }, title: "Movements run around where the lights point now. They fit the dance floor - or the zone a light is kept in - and no beam crosses a keep-out zone (the Room page)." },
    h("span.k", "Position"),
    h("div.fx-cards", ...MOVES.filter(([name]) => canRun(name, ax)).map(([name, label]) => fxTile(name, label, { on: here((f) => f.lib === name), tap: () => tapMove(name) })),
      ...(ax.both ? [...shapes().map((sh) => fxTile(`shape:${sh.id}`, sh.name, { pic: (on) => pathPicture(sh, on), on: here((f) => f.lib === "shape" && (f.params || {}).shape === sh.id),
        tap: () => tapPath(sh), title: `${sh.name}: a path you drew` })),
      ...(roamKinds().length ? [fxTile("roam", "Roam", { pic: roamPic, on: () => !!runningFx("roam"), tap: () => openFx("roam"), title: "The lights wander inside a zone of the room, each on its own path" })] : [])] : []),
      ...(ownBlock() ? [fxTile("own", "Its own moves", { pic: ownPic, on: () => false, tap: () => openFx("own"), title: "Programs built into the light: spins, tilt programs, their speed" })] : []),
      ...(ax.both ? [
      h("button.fx-card.fx-new", { type: "button", title: "Draw a path of your own for the beams to follow", onclick: () => openShapeEditor(null) }, h("span", "+"), h("b", "Draw a path…"))] : [])));
}

let moreOpen = false;                     // the finer knobs stay as they were left
let knobKey = "", knobFx = "";
/** Beside the tiles: the knobs of the movement on show, in the order every
 *  effect has them (fxrows.js), then a movement's own. */
export function renderMoveKnobs(force = false) {
  const side = $("#move-knobs");
  if (!side) return;
  const f = currentMove();
  if (!f) { if (knobKey) { knobKey = ""; side.replaceChildren(); } return; }
  const p = JSON.stringify([f.id, f.params]);
  if (p !== knobFx && performance.now() - changed > 700) { knobFx = p; takeFrom(f); }
  const key = JSON.stringify([f.id, fxBeats(f), (f.params || {}).space, knobs, zoneKinds(), (f.heads || []).length]);
  if (!force && (key === knobKey || side.querySelector(".sgraph.on") || (side.contains(document.activeElement) && document.activeElement.tagName === "INPUT"))) return;
  knobKey = key;
  const range = f.lib === "range", drawn = f.lib === "shape";
  const lights = (f.heads || []).length;
  side.replaceChildren(...[
    range ? rangeBlock2() : null,
    speedRow({ secs: true, value: knobs.secs, beats: fxBeats(f), onBeats: (b) => run("fx_beats", { id: f.id, beats: b }),
      onSpeed: (v) => {                   // (pan and tilt at speeds of their own keep their balance)
        const k = v / knobs.secs;
        for (const a of ["panSecs", "tiltSecs"]) if (knobs[a]) knobs[a] = Math.round(knobs[a] * k * 100) / 100;
        knobs.secs = v; reapply();
      } }),
    range ? null : h("div.fxr", h("div.fxr-h", h("span.k", "Size")), h("div.chip-row",
      ...chips(SIZES.map(([l, v], i) => [l, v, params().zone ? `${["a quarter", "half", "all"][i]} of the ${zoneName()}` : `${v}° around the aim`]),
        (v) => knobs.size === v, (v) => { knobs.size = v; }), degIn(knobs.size, 1, 270, (v) => { knobs.size = v; }, "How far the beam goes, in degrees"))),
    spreadRow({ value: knobs.spread, count: lights, space: (f.params || {}).space, onSpread: (v) => { knobs.spread = v; reapply(); },
      onSpace: (v) => run("fx_space", { id: f.id, space: v }),
      extra: multiTilt() && !drawn ? h("div.chip-row", ...chips([["heads together", false], ["through the heads", true, "Each head of a multi-head light moves in turn"]],
        (v) => knobs.across === v, (v) => { knobs.across = v; }, true)) : null }),
    zoneKinds().length && !range ? h("div.fxr", h("div.fxr-h", h("span.k", "Where")), h("div.chip-row",
      ...chips([["around the aim", "", "The movement goes round wherever the lights point now"],
        ...zoneKinds().map(([k, z]) => [z, k, `The movement is drawn on the ${z}: every beam stays on it, wherever the light hangs`])],
      (v) => (params().zone || "") === v, (v) => { knobs.zone = v; }, true))) : null,
    range ? null : h("details.mv-more", { open: moreOpen, ontoggle: (e) => { moreOpen = e.currentTarget.open; } }, h("summary", drawn ? "Direction" : "Direction, arc and lock"),
      h("div.mv-row", h("span.k", "Direction"), h("span.chip-row",
        ...chips([["↻", 1, "Clockwise"], ["↺", -1, "Counter-clockwise"]], (v) => knobs.direction === v, (v) => { knobs.direction = v; }))),
      drawn ? null : h("div.mv-row", h("span.k", "Arc"), h("span.chip-row",
        ...chips([["90°", 90], ["180°", 180], ["270°", 270], ["full", 360]], (v) => knobs.arc === v, (v) => { knobs.arc = v; }),
        degIn(knobs.arc, 10, 360, (v) => { knobs.arc = v; }, "Any arc, in degrees"))),
      drawn ? null : h("div.mv-row", h("span.k", "Lock"), h("span.chip-row",
        ...chips([["none", 0], ["keep tilt", 1, "Only pan moves"], ["keep pan", 2, "Only tilt moves"]],
          (v) => knobs.lock === v, (v) => { knobs.lock = v; })))),
  ].filter(Boolean));
}

// a number of degrees, typed (no fixed stops); Enter or leaving the box applies it
function degIn(value, min, max, set, title, again = false) {
  return h("label.mv-deg", { title }, h("input", { type: "number", min, max, step: 5, value,
    onchange: (e) => { const v = Math.max(min, Math.min(max, +e.target.value || 0)); set(v); renderMoveKnobs(true); reapply(again); } }), "°");
}

// A → B: from one angle to another, in the lights' own degrees (0 = the
// middle of the travel); the preview says what will happen, and the live
// line where the first light points now
function rangeBlock2() {
  const ms = movers();
  if (!ms.length) return null;
  const ax = axes();
  const span = (ms[0].span || [540, 270]);
  const sgn = (v) => `${v > 0 ? "+" : ""}${Math.round(v)}°`;
  const pans = knobs.fullPan ? `pan ${sgn(-span[0] / 2)} → ${sgn(span[0] / 2)} (whole travel)` : knobs.panA !== knobs.panB ? `pan ${sgn(knobs.panA)} → ${sgn(knobs.panB)}` : "";
  const tilts = knobs.fullTilt ? `tilt ${sgn(-span[1] / 2)} → ${sgn(span[1] / 2)} (whole travel)` : knobs.tiltA !== knobs.tiltB ? `tilt ${sgn(knobs.tiltA)} → ${sgn(knobs.tiltB)}` : "";
  const what = [pans, tilts].filter(Boolean).join(", ") || "nothing moves yet - set a from and a to";
  const modeWord = ["bounce (there and back)", "loop (A → B, again from A)", "once (A → B, then stays)"][knobs.mode];
  const tilt = ms.find((x) => (x.map || []).filter((r) => r === "tilt").length > 1);
  const heads = tilt ? (tilt.map || []).filter((r) => r === "tilt").length : 0;
  const ps = knobs.panSecs || knobs.secs, ts = knobs.tiltSecs || knobs.secs;
  const trip = pans && tilts && ps !== ts ? `pan ${ps} s, tilt ${ts} s a trip` : `${pans ? ps : tilts ? ts : knobs.secs} s a trip`;
  return h("div.mv-range",
    h("div.mv-row", h("span.k", "A → B"), h("span.chip-row",
      ax.pan ? h("span.mv-deg", "Pan ", degIn(knobs.panA, -360, 360, (v) => { knobs.panA = v; knobs.fullPan = false; }, "Pan from, degrees (- is left of centre)"), " → ",
        degIn(knobs.panB, -360, 360, (v) => { knobs.panB = v; knobs.fullPan = false; }, "Pan to, degrees")) : null,
      ax.pan ? h("button.chip" + (knobs.fullPan ? ".on" : ""), { title: `The light's whole pan, end to end (${Math.round(span[0])}°)`,
        onclick: () => { knobs.fullPan = !knobs.fullPan; renderMoveKnobs(true); reapply(); } }, "whole pan") : null,
      // the pan at its own speed (empty: at the Speed above)
      ax.pan ? secsIn("Pan speed ", "panSecs", "Seconds for one pan trip - empty: the Speed above") : null)),
    ax.tilt ? h("div.mv-row", h("span.k", ""), h("span.chip-row",
      h("span.mv-deg", "Tilt ", degIn(knobs.tiltA, -180, 180, (v) => { knobs.tiltA = v; knobs.fullTilt = false; }, "Tilt from, degrees (- is down from straight out)"), " → ",
        degIn(knobs.tiltB, -180, 180, (v) => { knobs.tiltB = v; knobs.fullTilt = false; }, "Tilt to, degrees")),
      h("button.chip" + (knobs.fullTilt ? ".on" : ""), { title: `The light's whole tilt (${Math.round(span[1])}°)`,
        onclick: () => { knobs.fullTilt = !knobs.fullTilt; renderMoveKnobs(true); reapply(); } }, "whole tilt"),
      // the tilt at its own speed (empty: with the pan, at the Speed above)
      secsIn("Tilt speed ", "tiltSecs", "Seconds for one tilt trip - empty: the Speed above"))) : null,
    h("div.mv-row", h("span.k", ""), h("span.chip-row",
      ...chips([["bounce", 0, "A → B → A…"], ["loop", 1, "A → B, then from A again"], ["once", 2, "A → B, then it stays at B"]],
        (v) => knobs.mode === v, (v) => { knobs.mode = v; }))),
    heads > 1 ? h("div.mv-row", h("span.k", "Per head"), h("span.chip-row",
      ...Array.from({ length: heads }, (_, i) => {
        const c = knobs.cells[i + 1] || {};
        const setC = (key) => (v) => { knobs.cells = { ...knobs.cells, [i + 1]: { ...c, [key]: v } }; };
        return h("span.mv-deg", { title: `Head ${i + 1}'s own tilt, from → to (empty: as above)` }, `${i + 1}: `,
          degIn(c.tilt_a ?? knobs.tiltA, -180, 180, setC("tilt_a"), "", true), "→", degIn(c.tilt_b ?? knobs.tiltB, -180, 180, setC("tilt_b"), "", true));
      }),
      Object.keys(knobs.cells).length ? h("button.chip", { onclick: () => { knobs.cells = {}; renderMoveKnobs(true); reapply(true); } }, "all the same") : null)) : null,
    h("p.small.mv-preview", `A → B: ${what} · ${modeWord} · ${trip}${knobs.spread ? ` · a wave across the lights (${knobs.spread}°)` : ""}.`),
    h("p.small.muted.mv-now", { id: "mv-now" }, nowText()));
}

// seconds a trip for one axis of A -> B (empty: the Speed above)
function secsIn(label, key, title) {
  return h("label.mv-deg.mv-tsecs", { title }, label,
    h("input", { type: "number", min: 0.5, max: 200, step: 0.5, value: knobs[key] || "", placeholder: String(knobs.secs),
      onchange: (e) => { const v = +e.target.value; knobs[key] = v > 0 ? Math.max(0.5, Math.min(200, v)) : 0; renderMoveKnobs(true); reapply(); } }),
    " s a trip");
}

// where the first selected mover points now, in its own degrees (live)
function nowText() {
  const ms = movers();
  if (!ms.length) return "";
  const hd = ms[0];
  const lk = (state.looks || {})[hd.head_no];
  if (!lk || lk.pan === undefined) return "";
  const span = hd.span || [540, 270];
  const d = (f, s) => `${f >= 0.5 ? "+" : ""}${Math.round((f - 0.5) * s)}°`;
  return `Now: #${hd.head_no} pan ${d(lk.pan, span[0])}` + (lk.tilt !== undefined ? `, tilt ${d(lk.tilt, span[1])}` : "");
}

function rangeBlock(sel) {
  const where = "What zones on the floor can't see: the ceiling, a balcony, the truss next to it.";
  if (!sel.length) return section("One light's own range", h("p.muted.small", `Click a moving light on the plan to give it one. ${where}`));
  const aim = h("div.mv-aimit", axisRows(), rangeButtons());
  if (sel.length > 1) return section(`The range of these ${sel.length} lights`, h("p.muted.small", `Each at where it points now. ${where}`), aim);
  const lim = sel[0].limits || {};
  const marks = sel[0].range_marks || {};
  const show = (role) => {
    const m = marks[role];
    if (m && Object.keys(m).length) {
      const done = Object.keys(m)[0];
      const todo = { top: "bottom", bottom: "top", left: "right", right: "left" }[done];
      return `${done} marked - now point it at the ${todo} and set that`;
    }
    const r = lim[role];
    return r ? "limited" : "full travel";
  };
  return section(`The range of light ${sel[0].head_no}`,
    h("p.muted.small", `Tilt: ${show("tilt")} · Pan: ${show("pan")}. Point it at one edge and set it, then the other: everything it plays stays between them. ${where}`),
    aim);
}

function rangeButtons() {
  const b = (label, axis, edge, title) => h("button.chip", { title, onclick: () => run("move_range", { axis, edge }, { toast: true }) }, label);
  return h("div",
    h("div.chip-row", h("span.k", "Tilt"), b("Set top", "tilt", "top", "The highest this light may point"),
      b("Set bottom", "tilt", "bottom", "The lowest this light may point"), b("Clear", "tilt", "clear")),
    h("div.chip-row", h("span.k", "Pan"), b("Set left", "pan", "left"), b("Set right", "pan", "right"), b("Clear", "pan", "clear")));
}

// ------------------------------------------------------ laser safe zone
// A laser has no pan/tilt: its beams go where its Y (height) and size say.
// Mark the lowest and highest safe Y, and the largest safe size, with the
// laser running and watched; every cue and button then stays inside them.
function laserBlock(ls) {
  if (!ls.length) return null;
  const one = ls.length === 1 ? ls[0] : null;
  const has = (r) => ls.some((x) => (x.map || []).includes(r));
  const low = ls.filter((x) => x.y != null && +x.y < EYE_SAFE_M);
  const warn = low.length ? h("p.mv-warn.small",
    `${low.map((x) => `Light ${x.head_no} hangs at ${(+x.y).toFixed(1)} m`).join(", ")} in your room. If that is right, ` +
    `its beams may reach people's eyes: hang lasers ${EYE_SAFE_M} m or more above the crowd, or aim them above it. ` +
    `(Not placed yet? Set its height on the Room page.)`) : null;
  const state1 = (role) => {
    if (!one) return "";
    const m = (one.range_marks || {})[role];
    if (m && Object.keys(m).length) return `${Object.keys(m)[0]} marked - now move it to the other edge and set that`;
    const r = (one.limits || {})[role];
    return r ? `${r[0]}-${r[1]}` : "not set";
  };
  const b = (label, axis, edge, title) => h("button.chip", { title, onclick: () => run("move_range", { axis, edge }, { toast: true }) }, label);
  const rows = [];
  if (has("laser_y")) {
    rows.push(h("div.fl", h("span.k", "Beam height"), h("div.chip-row",
      b("Set lowest", "laser_y", "low", "The lowest the beams may go - above everyone's eyes"),
      b("Set highest", "laser_y", "high", "The highest the beams may go"), b("Clear", "laser_y", "clear"),
      one ? h("span.muted.small", state1("laser_y")) : null)));
  }
  if (has("laser_size")) {
    rows.push(h("div.fl", h("span.k", "Size"), h("div.chip-row",
      b("Set largest", "laser_size", "max", "The biggest the pattern may open"), b("Clear", "laser_size", "clear"),
      one ? h("span.muted.small", state1("laser_size")) : null)));
  }
  const fixed = !has("laser_y") && !has("laser_size");
  return section("Laser safe zone", warn,
    h("p.muted.small", fixed
      ? "These beams are fixed: they go where the laser is hung and pointed. Keep them above the crowd by how it is rigged."
      : "With the laser running, move Up and down until the beams just clear the tallest head, and press Set lowest; then the top, and Set highest. Cues and buttons then stay inside."),
    ...rows);
}

function render(force = false) {
  const box = $("#move-panel");
  if (!box) return;
  const sel = movers();
  // another light (or lights) selected: show its own settings
  const selKey = sel.map((x) => x.head_no).join(",");
  if (selKey !== knobsFor) { knobsFor = selKey; if (sel.length) { loadKnobs(sel); force = true; } }
  // redraw only when what's shown changes: a panel rebuilt on every live
  // update swallows clicks and flickers
  const ls = lasers();
  const key = JSON.stringify([sel.map((x) => [x.head_no, x.limits || null, x.range_marks || null]),
    ls.map((x) => [x.head_no, x.y, x.limits || null, x.range_marks || null]),
    ((state.snap && state.snap.move_spots) || []).map((s) => s.key),
    ((state.snap && state.snap.fx) || []).filter((f) => f.lib === "roam").map((f) => f.id),
    shapes(), roamPct, [...roamPick], own.key, own.attrs.length, own.rev,
    state.snap && [state.snap.floor_safe, state.snap.floor_lock, state.snap.floor_movers],
    state.snap && state.snap.venue && [state.snap.venue.seq, state.snap.venue.room, state.snap.venue.zones,
      state.snap.venue.objects, state.snap.venue.rigging, state.snap.venue.stage, state.snap.venue_orient],
    ((state.snap && state.snap.patch) || []).map((x) => [x.head_no, x.x, x.z, x.yaw])]);
  if (!force && key === lastKey) return;
  lastKey = key;
  renderRules(sel);
  const safe = $("#laser-safe");
  if (safe) safe.replaceChildren(...[laserBlock(ls)].filter(Boolean));
  const aim = $("#move-aim"), point = $("#mv-point");
  // the room is always there; with nothing to point it says what to do first
  if (aim && aim.firstChild !== aimBlock()) aim.replaceChildren(aimBlock());
  aimBlock();
  if (!sel.length) {
    if (point) point.replaceChildren();
    box.replaceChildren();
    return;
  }
  // aiming at a spot (on the room, the places) needs pan and tilt
  if (point) point.replaceChildren(...(axes().both ? [spotsBlock()] : []));
  box.replaceChildren(movementRow());
  renderRunning();                        // (lights the tiles just drawn)
  loadOwn();
}

/** The Room page's rules: where beams may go, movements that fit the floor,
 *  and the selected light's own range. */
function renderRules(sel) {
  const el = $("#room-rules");
  if (el) el.replaceChildren(...[zonesBlock(), floorBlock(), rangeBlock(sel)].filter(Boolean));
}
/** The Room page has just opened: draw its rules. */
export const showRules = () => renderRules(movers());

export function initMovePanel() {
  fxSettings("roam", roamBlock, () => [roamKinds(), [...roamPick]]);
  fxSettings("own", ownBlock, () => [own.key, own.rev || 0]);
  // Position sizes its map and pad from the height there is (app.css --ph)
  const pane = document.querySelector('.tab-pane[data-pane="position"]');
  if (pane && window.ResizeObserver) new ResizeObserver(() => pane.style.setProperty("--ph", `${pane.clientHeight}px`)).observe(pane);
  on("snapshot", () => { render(); renderMoveKnobs(); });
  on("lite", () => { render(); renderMoveKnobs(); });
  on("selection", () => render());
  // the live degrees line, without redrawing the tab
  on("looks", () => { const el = document.getElementById("mv-now"); if (el) { const t = nowText(); if (el.textContent !== t) el.textContent = t; } });
  render(true);
}
