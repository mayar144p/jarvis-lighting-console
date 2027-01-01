// What is set for the picked lights and not saved yet, and the cue or button it is
// for.

import { run } from "../core/actions.js";
import { icon } from "../core/icons.js";
import { on, state } from "../core/store.js";
import { $, h, pressNow, throttle } from "../core/ui.js";
import { focusedPlayback } from "../play/playbacks.js";
import { fxName, MOVE_FX } from "./effects.js";
import { mixedHex } from "./palettes.js";
import { hasSel, sel } from "./programmer.js";
import { saveMenu } from "./progsave.js";

export const mixHex = (a, b, f) => "#" + [1, 3, 5].map((i) => Math.round(parseInt(a.slice(i, i + 2), 16) * (1 - f) + parseInt(b.slice(i, i + 2), 16) * f)
  .toString(16).padStart(2, "0")).join("");

// A light with a tilt per head (a Wave 360): its heads as a bar - tilt each
// head in degrees, or a wave through them - instead of raw channels.
export function headBar(heads, n) {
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

export const GROUP_OF = (() => {
  const m = {};
  for (const r of ["dimmer", "zone_dimmer", "shutter", "strobe"]) m[r] = "intensity";
  for (const r of ["red", "green", "blue", "white", "amber", "uv", "cyan", "magenta", "yellow", "wheel", "macro"]) m[r] = "colour";
  for (const r of ["pan", "tilt", "speed"]) m[r] = "position";
  for (const r of ["gobo", "gobo_rot", "prism", "zoom", "focus", "frost", "iris"]) m[r] = "beam";
  return m;
})();

let progInKey = "";

export function renderProgIn() {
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

/** The foot of the programmer: Clear, Update and Record. */
export function wireActs() {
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
