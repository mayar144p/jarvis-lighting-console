// Step effects: effects made of your own looks (saved in Saved > Effects).  Take a step
// from the programmer (the look the selected lights have now) or from a
// palette, give each step a time and a crossfade, pick a curve and how far
// the lights are spread round the cycle; save it with the show and run it
// like any effect (beat lock and direction in Running).
import { act } from "../core/api.js";
import { run } from "../core/actions.js";
import { state, on } from "../core/store.js";
import { $, h, menu, modal, toast } from "../core/ui.js";
import { lookThumb, rigThumb } from "../rig/rigthumb.js";
import { mixedHex } from "./palettes.js";
import { icon } from "../core/icons.js";
import { renderPix } from "./pixpanel.js";

const KINDS = { colour: "Colour", position: "Position", beam: "Beam", intensity: "Level", dimmer: "Level" };
const paletteOf = (st) => ((((state.snap && state.snap.palettes) || {})[st.palette.kind]) || []).find((x) => x.n === st.palette.n);

// what a step is called, and its picture: the rig as it looks on that step
function stepName(st) {
  if (st.palette) { const p = paletteOf(st); return p ? p.name : `${KINDS[st.palette.kind] || st.palette.kind} ${st.palette.n}, deleted`; }
  const n = Object.keys(st.values || {}).length;
  return `${n} light${n === 1 ? "" : "s"}`;
}
function stepPic(st) {
  if (st.palette) return rigThumb({ palette: st.palette.n, kind: st.palette.kind });
  const share = (v) => (typeof v === "number" ? Math.min(1, v / (v > 255 ? 65535 : 255)) : null);
  return lookThumb(Object.entries(st.values || {}).map(([n, v]) => { const now = state.looks[n] || {};
    return [+n, share(v.dimmer) ?? 1, mixedHex(v) || now.hex || "#ffffff", now.pan, now.tilt]; }));
}

// The editor: the steps in a row as pictures, each as wide as it is long and
// with its fade drawn along its foot; under them one round of the effect.
export function openStepEditor(existing) {
  const fx = existing ? JSON.parse(JSON.stringify(existing)) : { name: "", steps: [], curve: "smooth", spread: 0 };
  const name = h("input", { type: "text", value: fx.name, placeholder: "e.g. Warm to cold", "aria-label": "Name" });
  const seg = (opts, get, set) => { const el = h("div.seg"); const draw = () => el.replaceChildren(...opts.map(([v, l]) => h("button" + (get() === v ? ".on" : ""), { type: "button", onclick: () => { set(v); draw(); } }, l))); draw(); return el; };
  const curve = seg([["smooth", "Glide"], ["linear", "Even"], ["snap", "Snap"]], () => fx.curve, (v) => { fx.curve = v; drawSteps(); });
  const spread = h("input", { type: "range", min: 0, max: 360, step: 15, value: fx.spread, "aria-label": "How far the lights are apart" }), spreadSays = h("small");
  const saySpread = () => { const v = +spread.value; fx.spread = v; spreadSays.textContent = v === 0 ? "All the lights together" : v === 360 ? "Each a whole round behind the one before" : `Each ${v === 180 ? "half a round" : v === 90 ? "a quarter of a round" : `${Math.round(v / 3.6)}% of a round`} behind the one before`; };
  spread.addEventListener("input", saySpread);
  const strip = h("ol.stf"), round = h("small"), saveB = h("button.btn", { type: "button", onclick: () => save(false) }, "Save"), runB = h("button.btn.primary", { type: "button", onclick: () => save(true) }, "Save and run");
  const foot = (st) => {                                 // (its fade as a ramp, the rest it stands)
    const w = Math.round((fx.curve === "snap" ? 0 : st.fade ?? 0.5) * 100);
    return h("div.stf-ramp", h("i.up", { style: { width: `${w}%` } }), h("i", { style: { width: `${100 - w}%` } }));
  };
  const add = (st) => { fx.steps.push(st); drawSteps(); strip.scrollLeft = strip.scrollWidth; };
  function drawSteps() {
    const total = fx.steps.reduce((a, st) => a + (+st.time || 1), 0);
    round.textContent = fx.steps.length ? `One round takes ${+total.toFixed(2)} s` : "";
    saveB.disabled = runB.disabled = fx.steps.length < 2;
    strip.replaceChildren(...fx.steps.map((st, i) => {
      const time = h("input.num", { type: "number", min: 0.05, step: 0.1, value: st.time ?? 1, "aria-label": `Step ${i + 1}: seconds` });
      const fade = h("input", { type: "range", min: 0, max: 100, step: 5, value: Math.round((st.fade ?? 0.5) * 100), disabled: fx.curve === "snap", "aria-label": `Step ${i + 1}: how much of it fades in` });
      const ramp = foot(st), wrap = h("div", ramp);
      time.addEventListener("change", () => { st.time = +time.value || 1; drawSteps(); });
      fade.addEventListener("input", () => { st.fade = +fade.value / 100; wrap.replaceChildren(foot(st)); });
      const move = (d) => () => { const j = i + d; [fx.steps[j], fx.steps[i]] = [fx.steps[i], fx.steps[j]]; drawSteps(); };
      return h("li", h("div.stf-pic", stepPic(st), h("span", h("i", String(i + 1)), stepName(st)),
        h("div.stf-keys", h("button", { type: "button", disabled: !i, title: "Earlier", "aria-label": "Earlier", onclick: move(-1) }, icon("prev")),
          h("button", { type: "button", disabled: i === fx.steps.length - 1, title: "Later", "aria-label": "Later", onclick: move(1) }, icon("next")),
          h("button", { type: "button", title: "Take it out", "aria-label": `Take step ${i + 1} out`, onclick: () => { fx.steps.splice(i, 1); drawSteps(); } }, "×"))),
      wrap, h("label", h("span", "Lasts"), time, h("i", "s")), h("label", h("span", "Fades in"), fade));
    }), h("li.stf-add", h("button", { type: "button", onclick: take, title: "What the selected lights are set to now" }, h("b", "+"), h("span", "The look now")),
      h("button", { type: "button", "aria-haspopup": "menu", title: "A saved colour, position or beam: change that later and the effect changes with it", onclick: (e) => pick(e.currentTarget) }, h("b", "+"), h("span", "One you saved"))));
  }
  function pick(btn) {
    const pals = (state.snap && state.snap.palettes) || {};
    const items = Object.keys(pals).flatMap((kind) => (pals[kind] || []).map((p) => ({ icon: rigThumb({ palette: p.n, kind }), label: p.name, hint: (KINDS[kind] || kind).toLowerCase(), run: () => add({ palette: { kind, n: p.n }, time: 1, fade: 0.5 }) })));
    menu(btn, items.length ? items : [{ label: "Nothing saved yet", hint: "Save… on Program keeps a colour, a position or a beam", disabled: true, run() {} }]);
  }
  async function take() {
    const r = await act("step_capture", {});
    if (!r.ok) { toast(r.error || "Nothing to take", "bad"); return; }
    add({ ...r.step, time: 1, fade: 0.5 });
  }
  async function save(andRun) {
    const def = { name: name.value.trim() || "Steps", curve: fx.curve, spread: +spread.value, steps: fx.steps };
    const r = await run("step_fx_save", { id: existing ? existing.id : undefined, fx: def }, { toast: true });
    if (!r.ok) return;
    if (andRun) run("step_fx_run", { id: r.id }, { toast: true });
    close();
  }
  const close = modal({
    title: existing ? `Edit ${existing.name}` : "New step effect", wide: true,
    body: h("div.stepfx",
      h("label.field", h("span", "Name"), name),
      h("section", h("div.stf-head", h("b", "Steps"), h("small", "It goes through these, one after another, and round again. Set a look on some lights and take it; two or more make an effect."), round), strip),
      h("div.stf-how", h("div.field", h("span", "From step to step"), curve), h("div.field", h("span", "Along the lights"), spread, spreadSays))),
    foot: [h("span.grow"), h("button.btn", { type: "button", onclick: () => close() }, "Cancel"), saveB, runB],
  });
  saySpread();
  drawSteps();
  return close;
}

export function initStepFx() {
  $("#stepfx-new").addEventListener("click", () => openStepEditor(null));
  on("snapshot", () => renderPix());
  renderPix(true);
}
