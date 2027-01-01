// The Saved tab's Effects: the ones you kept by name (Save… > As an effect),
// the step effects made of your own looks, and the paths you drew.  Each
// shows itself moving; a tap plays it on the selected lights, another stops it.
import { state, selected } from "../core/store.js";
import { run } from "../core/actions.js";
import { $, count, h, menu, toast, promptBox } from "../core/ui.js";
import { top } from "../core/menuparts.js";
import { fxPicture, pathPicture } from "./fxpicture.js";
import { MOVE_NAMES, savable } from "./effects.js";
import { mixedHex } from "./palettes.js";
import { changeSaved, deleteSaved, usedItem } from "./whereused.js";
import { openStepEditor } from "./stepfx.js";
import { openShapeEditor, runShape } from "./shapeeditor.js";
import { spreadWord } from "./fxrows.js";
import { currentPage } from "../buttons/quickbuttons.js";

const snap = () => state.snap || {};
const words = (lib) => MOVE_NAMES[lib] || (lib === "fan" ? "Centre out" : lib.replace(/_/g, " ").replace(/^./, (c) => c.toUpperCase()));

function about(m) {
  const p = m.params || {}, out = [words(m.lib)];
  if (p.beats) out.push(p.beats >= 4 ? `${p.beats / 4} bar${p.beats > 4 ? "s" : ""}` : `${p.beats} beat${p.beats > 1 ? "s" : ""}`);
  else if (p.speed && MOVE_NAMES[m.lib]) out.push(`${Math.round(10 / p.speed) / 10} s`);
  if (p.spread) out.push(spreadWord(p.spread).toLowerCase());
  return out.join(" · ");
}

// a step's colour, for the strip of a step effect
function stepColour(st) {
  if (st.palette) {
    const p = (((snap().palettes || {})[st.palette.kind]) || []).find((x) => x.n === st.palette.n);
    return p ? mixedHex(p.values || {}) || p.hex || null : null;
  }
  for (const v of Object.values(st.values || {})) { const c = mixedHex(v || {}); if (c) return c; }
  return null;
}
const strip = (f) => h("div.look-sw", ...f.steps.slice(0, 12).map((st) => { const c = stepColour(st); return c ? h("i", { style: { background: c } }) : h("i.none"); }));

const running = (test) => (snap().fx || []).filter((f) => (f.from || "programmer") === "programmer" && test(f) && (!selected().length || f.heads.some((n) => selected().includes(n))));

function makeButton(button, name) {
  run("quick_set", { page: currentPage(), slot: "free", button: { ...button, label: name.slice(0, 24), mode: "latch", target: { heads: [...selected()] } } }, { toast: true });
}

function card({ name, small, pic, test, play, items, dataset }) {
  const on = running(test).length > 0;
  return h("div.look.fx-saved" + (on ? ".on" : ""), { dataset },
    h("button.look-play", { type: "button", "aria-pressed": String(on), title: on ? `Stop ${name}` : `Play ${name} on the selected lights`,
      onclick: () => { const now = running(test); if (now.length) now.forEach((f) => run("stop_fx", { id: f.id })); else play(); } },
    pic, h("b", name), h("small", small)),
    h("button.look-more", { type: "button", "aria-label": `${name} options`, title: "Its name, change it, where it is used, delete it",
      onclick: (e) => menu(e.currentTarget, items()) }, "⋯"));
}

function effectCard(m) {
  const test = (f) => f.move === m.id;
  return card({
    name: m.name, small: about(m), test, dataset: { move: m.id },
    pic: fxPicture(m.lib, () => running(test).length > 0),
    play: () => { if (selected().length) run("move_play", { id: m.id, heads: selected() }, { toast: true }); else toast("Select the lights first"); },
    items: () => {
      const f = savable();
      return [
        top({ pic: fxPicture(m.lib, () => true), name: m.name, small: about(m), rename: (name) => run("move_rename", { id: m.id, name }) }),
        { icon: "update", label: "Update to the effect that runs now", disabled: !f, hint: f ? "" : "start one on the selected lights first",
          run: () => changeSaved("effect", m.id, m.name, () => run("move_save", { id: m.id, name: m.name, lib: f.lib, params: f.params }, { toast: true })) },
        { icon: "button", label: "Make a button for it", disabled: !selected().length, hint: selected().length ? "on the selected lights" : "select the lights first", run: () => makeButton({ kind: "move", move: m.id }, m.name) },
        usedItem("effect", m.id, m.name),
        "-",
        { icon: "bin", label: "Delete…", danger: true, run: () => deleteSaved("effect", m.id, m.name, () => run("move_delete", { id: m.id })) },
      ];
    },
  });
}

function stepsCard(f) {
  const secs = f.steps.reduce((a, s) => a + s.time, 0);
  return card({
    name: f.name, small: `${f.steps.length} steps · ${Math.round(secs * 10) / 10} s`, test: (x) => x.steps === f.id, pic: strip(f), dataset: { steps: f.id },
    play: () => run("step_fx_run", { id: f.id }, { toast: true }),
    items: () => [
      top({ pic: strip(f), name: f.name, small: count(f.steps.length, "step") }),
      { icon: "sliders", label: "Edit its steps…", run: () => openStepEditor(f) },
      usedItem("steps", f.id, f.name),
      "-",
      { icon: "bin", label: "Delete…", danger: true, run: () => deleteSaved("steps", f.id, f.name, () => run("step_fx_delete", { id: f.id }, { toast: true })) },
    ],
  });
}

function pathCard(sh) {
  const test = (f) => f.lib === "shape" && (f.params || {}).shape === sh.id;
  return card({
    name: sh.name, small: "a path you drew", test, pic: pathPicture(sh, () => running(test).length > 0), dataset: { shape: sh.id },
    play: () => runShape(sh.id),
    items: () => [
      { label: "Edit the path…", run: () => openShapeEditor(sh) },
      usedItem("shape", sh.id, sh.name),
      "-",
      { label: "Delete…", danger: true, run: () => deleteSaved("shape", sh.id, sh.name, () => run("shape_delete", { id: sh.id }, { toast: true })) },
    ],
  });
}

/** Save the effect that runs on the selected lights, with its knobs (Save…). */
export async function saveEffect() {
  const f = savable();
  if (!f) { toast("Start an effect on these lights first"); return; }
  const name = await promptBox("Save the effect as", "", "", { ok: "Save", placeholder: "e.g. Slow warm wave", pic: h("div", fxPicture(f.lib, () => true)), note: "With its speed, size and spread. It goes in Saved." });
  if (name) run("move_save", { name, lib: f.lib, params: f.params }, { toast: true });
}

let key = "";
export function renderSavedFx(force = false) {
  const box = $("#pool-effect");
  if (!box || box.closest("[hidden]")) return;
  const moves = snap().moves || [], steps = snap().step_fx || [], shapes = snap().shapes || [];
  const k = JSON.stringify([moves, steps, shapes, snap().palettes, selected(), (snap().fx || []).map((f) => [f.id, f.move, f.steps, f.lib, f.heads])]);
  if (!force && k === key) return;
  key = k;
  const n = moves.length + steps.length + shapes.length;
  $("#pool-effect-n").textContent = String(n);
  box.replaceChildren(...(n ? [...moves.map(effectCard), ...steps.map(stepsCard), ...shapes.map(pathCard)]
    : [h("p.muted.small.pool-none", "None yet: start an effect on some lights, set it how you like it, then Save… as an effect.")]));
}
