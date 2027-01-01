// The programmer's value bar, like a real desk's encoders: along its foot,
// the open tab's attributes for the selected lights - each with its value
// now (where the desk shows it: level, colour, pan and tilt) and a line
// filled to it.  Drag one sideways (or scroll on it) to change it; hold
// Shift - or tap Fine - for fine.  Each moves every selected light by the
// same share of its travel, so a mixed rig keeps its spread.
//
// Spread, beside them, turns the same drag into a fan: the value opens out
// over the lights instead of moving all of them, and every cell shows the
// lights themselves, a bar each.  Level and Hue join the row for it.
import { state, on } from "../core/store.js";
import { act } from "../core/api.js";
import { h, $, toast } from "../core/ui.js";

const WHEELS = {
  colour: [["red", "Red"], ["green", "Green"], ["blue", "Blue"], ["white", "White"], ["amber", "Amber"], ["uv", "UV"]],
  position: [["pan", "Pan"], ["tilt", "Tilt"]],

  beam: [["zoom", "Zoom"], ["focus", "Focus"], ["iris", "Iris"], ["frost", "Frost"], ["gobo_rot", "Gobo spin"], ["prism_rot", "Prism spin"]],
};
// a light that mixes with colour flags: those too, after the rest
const CMY = [["cyan", "Cyan"], ["magenta", "Magenta"], ["yellow", "Yellow"]];
const COARSE = 0.01, FINE = 0.001;                 // a share of the travel per notch
let fine = false;
let tab = "colour";

// ---------------------------------------------------------------- spread
let spreading = false;
const how = { shape: "line", order: "room" };
let spreadOf = "";                               // the value last spread: a new shape redraws it
const SHAPES = [["line", "One end to the other", "M2 13 14 3"], ["centre", "Out from the centre", "M2 3 8 13 14 3"],
  ["alternate", "Every other one", "M2 13V3M6 13V9M10 13V3M14 13V9"], ["random", "At random", "M2 13V7M6 13V3M10 13V10M14 13V5"]];
const dueSpread = new Map();
function pull(attr, step) {
  const had = dueSpread.has(attr);
  dueSpread.set(attr, (dueSpread.get(attr) || 0) + step * (fine ? 0.1 : 1));
  if (had) return;
  setTimeout(() => { const d = dueSpread.get(attr); dueSpread.delete(attr); sendSpread(attr, { step: d }); }, 40);
}
let told = 0;
async function sendSpread(attr, args) {
  spreadOf = attr;
  const r = await act("spread", { attribute: attr, ...how, ...args }).catch(() => null);
  if (r && r.ok) {
    const out = $("#prog-wheels .pv-amt");
    if (out) out.textContent = Math.abs(r.amount) < 0.004 ? "" : `${Math.round(Math.abs(r.amount) * 100)}%`;
  } else if (r && r.error && Date.now() - told > 3000) { told = Date.now(); toast(r.error[0].toUpperCase() + r.error.slice(1)); }
}
function spreadTools() {
  const shape = (id, label, d) => {
    const b = h("button.pv-shape" + (how.shape === id ? ".on" : ""), { type: "button", title: label, "aria-label": label, "aria-pressed": String(how.shape === id),
      onclick: () => { how.shape = id; redraw(); if (spreadOf) sendSpread(spreadOf, { step: 0 }); } });
    b.innerHTML = `<svg viewBox="0 0 16 16" aria-hidden="true"><path d="${d}"/></svg>`;
    return b;
  };
  return h("div.pv-tools",
    h("span.pv-shapes", { role: "group", "aria-label": "How it spreads" }, ...SHAPES.map((x) => shape(...x))),
    h("button.btn.small", { type: "button", title: "Which light is first: by where they are in the room, or in the order you picked them",
      onclick: () => { how.order = how.order === "room" ? "picked" : "room"; redraw(); if (spreadOf) sendSpread(spreadOf, { step: 0 }); } }, how.order === "room" ? "Across the room" : "As picked"),
    h("button.btn.small", { type: "button", title: "Every light back to where it was before you spread it (or double-click the value)",
      onclick: () => { if (spreadOf) sendSpread(spreadOf, { amount: 0 }); else toast("Drag a value sideways to spread it"); } }, "No spread"),
    h("b.pv-amt"));
}
const redraw = () => { const box = $("#prog-wheels"); if (box) box.dataset.sig = ""; renderWheels(); };

function rolesOfSelection() {
  const sel = new Set((state.lite && state.lite.selected) || (state.snap && state.snap.selected) || []);
  const roles = new Set();
  for (const hd of (state.snap && state.snap.patch) || []) if (sel.has(hd.head_no)) for (const r of hd.map || []) roles.add(r);
  return roles;
}

// notches add up between requests: a fast spin is one request every 40 ms, never a flood
const owed = new Map();
function turn(attr, notches) {
  const had = owed.has(attr);
  owed.set(attr, (owed.get(attr) || 0) + notches * (fine ? FINE : COARSE));
  if (had) return;
  setTimeout(() => {
    const step = owed.get(attr); owed.delete(attr);
    if (step) act("nudge", { attribute: attr, step: Math.max(-0.5, Math.min(0.5, step)) }).catch(() => {});
  }, 40);
}

// what a cell shows: the value the selected lights have now, where the desk
// says it (their level, colour and aim - the 3D's own feed); from–to when
// they differ, "–" when it isn't known here
const selHeads = () => (state.lite && state.lite.selected) || (state.snap && state.snap.selected) || [];
const hexPart = (hex, i) => { const m = /^#?([0-9a-f]{6})$/i.exec(hex || ""); return m ? parseInt(m[1].slice(i * 2, i * 2 + 2), 16) / 255 : null; };
const share = (v) => Math.round(Math.max(0, Math.min(1, v)) * 100);
// light by light: [head, 0..1 or null]
function valuesOf(attr) {
  const looks = state.looks || {}, prog = ((state.snap && state.snap.programmer) || {}).values || {};
  return selHeads().map((n) => {
    const lk = looks[n], own = (prog[n] || prog[String(n)] || {})[attr];
    const v = !lk ? undefined : attr === "pan" || attr === "tilt" ? lk[attr] : attr === "level" ? lk.a
      : attr === "red" ? hexPart(lk.hex, 0) : attr === "green" ? hexPart(lk.hex, 1) : attr === "blue" ? hexPart(lk.hex, 2) : undefined;
    // what the live feed doesn't carry (white, amber, UV, zoom...): the
    // programmer's own value, as a share of what that channel takes
    return [n, typeof v === "number" ? v : typeof own === "number" ? own / ((state.attrFull || {})[attr] || 255) : null];
  });
}
function valueOf(attr) {
  const pct = valuesOf(attr).filter(([, v]) => v !== null).map(([, v]) => share(v));
  if (!pct.length) return null;
  return new Set(pct).size > 1 ? { mixed: true, v: pct[0], lo: Math.min(...pct), hi: Math.max(...pct) } : { v: pct[0] };
}
// the lights of a cell as bars, left to right as they hang (or as picked)
function lightBars(attr) {
  const at = new Map(((state.snap && state.snap.patch) || []).map((x) => [x.head_no, x.x || 0]));
  const rows = valuesOf(attr);
  if (how.order === "room") rows.sort((a, b) => at.get(a[0]) - at.get(b[0]) || a[0] - b[0]);
  return rows.slice(0, 32).map(([n, v]) => {
    const hue = attr === "colour" ? ((state.looks || {})[n] || {}).hex : null;
    return h("i", { style: attr === "colour" ? { height: "100%", background: hue || "none" } : { height: `${v === null ? 0 : Math.max(6, share(v))}%` } });
  });
}
function cell(attr, label) {
  const val = h("b.pv-val", "–");
  const el = h("div.pv", { role: "slider", tabindex: 0, "aria-label": `${label}: drag sideways or scroll to change it, Shift for fine`,
    "aria-valuetext": "–", dataset: { attr } }, h("span.pv-name", label), val, h("span.pv-bars"), h("i.pv-bar"));
  let finger = null;                             // one finger moves it
  el.addEventListener("pointerdown", (e) => {
    if (finger !== null || e.button !== 0) return;
    finger = e.pointerId;
    el.setPointerCapture(e.pointerId);
    el.classList.add("on");
    let last = e.clientX;
    const move = (ev) => {
      if (ev.pointerId !== finger) return;
      const n = Math.trunc((ev.clientX - last) / 4);           // 4 px a notch, right = more
      if (n) { last += n * 4; const was = fine; if (ev.shiftKey) fine = true; if (spreading) pull(attr, n * 0.02); else turn(attr, n); fine = was; }
    };
    const up = (ev) => {
      if (ev.pointerId !== finger) return;
      finger = null;
      el.classList.remove("on");
      for (const t of ["pointerup", "pointercancel", "lostpointercapture"]) el.removeEventListener(t, up);
      el.removeEventListener("pointermove", move);
    };
    el.addEventListener("pointermove", move);
    for (const t of ["pointerup", "pointercancel", "lostpointercapture"]) el.addEventListener(t, up);
  });
  el.addEventListener("wheel", (e) => { e.preventDefault(); const was = fine; if (e.shiftKey) fine = true; const n = e.deltaY < 0 ? 1 : -1; if (spreading) pull(attr, n * 0.02); else turn(attr, n); fine = was; }, { passive: false });
  el.addEventListener("dblclick", () => { if (spreading) sendSpread(attr, { amount: 0 }); });
  el.addEventListener("keydown", (e) => {
    const n = { ArrowUp: 1, ArrowRight: 1, ArrowDown: -1, ArrowLeft: -1, PageUp: 10, PageDown: -10 }[e.key];
    if (!n) return;
    e.preventDefault();
    const was = fine; if (e.shiftKey) fine = true; if (spreading) pull(attr, n * 0.02); else turn(attr, n); fine = was;
  });
  return el;
}
function showValues() {
  const box = $("#prog-wheels");
  if (!box || box.hidden) return;
  for (const el of box.querySelectorAll(".pv")) {
    const got = el.classList.contains("off") ? null : valueOf(el.dataset.attr);
    if (spreading && !el.classList.contains("off")) el.querySelector(".pv-bars").replaceChildren(...lightBars(el.dataset.attr));
    const text = el.dataset.attr === "colour" ? "" : !got ? "–" : got.mixed ? `${got.lo}–${got.hi}%` : `${got.v}%`;
    const b = el.querySelector(".pv-val");
    // the number large, its % small after it
    if (b.textContent !== text) b.replaceChildren(...(got && !got.mixed ? [String(got.v), h("small.pv-unit", "%")] : [text]));
    el.setAttribute("aria-valuetext", text);
    el.style.setProperty("--v", got ? `${got.v}%` : "0%");
  }
}

export function renderWheels(name = tab) {
  tab = name;
  const box = $("#prog-wheels");
  if (!box) return;
  const roles = rolesOfSelection();
  // every wheel of the tab is always in its place; one the selected lights
  // don't have (Tilt on a light that only pans) is greyed, not taken away
  // - the row never shifts under the pointer
  const list = [...(spreading ? [["level", "Level"], ...(name === "colour" ? [["colour", "Hue"]] : [])] : []),
    ...(name === "colour" ? [...WHEELS.colour, ...CMY.filter(([a]) => roles.has(a))] : WHEELS[name] || [])];
  if (roles.size) for (const a of ["level", ...(["red", "cyan", "wheel"].some((r) => roles.has(r)) ? ["colour"] : [])]) roles.add(a);
  box.hidden = !WHEELS[name];
  box.classList.toggle("spreading", spreading);
  const sig = name + spreading + list.map(([a]) => (roles.has(a) ? a : "-")).join();
  if (box.dataset.sig === sig) { showValues(); return; }   // the same wheels: keep them (a drag in progress), with these lights' values
  box.dataset.sig = sig;
  const fineBtn = h("button.btn.small" + (fine ? ".on" : ""), { type: "button", "aria-pressed": String(fine),
    title: "Fine: a tenth of the step (or hold Shift)", onclick: () => { fine = !fine; fineBtn.classList.toggle("on", fine); fineBtn.setAttribute("aria-pressed", String(fine)); } }, "Fine");
  box.replaceChildren(...[...list.map(([a, l]) => {
    const el = cell(a, l);
    el.classList.add("f-" + name);
    if (!roles.has(a)) {
      el.classList.add("off");
      el.title = roles.size ? `The selected lights have no ${l.toLowerCase()}` : "Select lights to change this";
      el.tabIndex = -1;
    }
    return el;
  }), h("span.grow"),
  spreading ? spreadTools() : null,
  h("button.btn.small.pv-spread" + (spreading ? ".on" : ""), { type: "button", "aria-pressed": String(spreading),
    title: "Spread: drag a value and it opens out over the selected lights, from the first to the last",
    onclick: () => { spreading = !spreading; spreadOf = ""; redraw(); } }, "Spread"),
  fineBtn].filter(Boolean));
  showValues();
}

export function initWheels() {
  on("snapshot", () => renderWheels());
  on("lite", () => renderWheels());
  on("looks", showValues);
}
