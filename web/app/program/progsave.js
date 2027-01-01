// Saving from the programmer: a look, a button, a cue - and the saved looks' row.

import { run } from "../core/actions.js";
import { cards, top } from "../core/menuparts.js";
import { on, selected, state } from "../core/store.js";
import { $, count, h, menu, modal, toast } from "../core/ui.js";
import { nowPic } from "../core/winparts.js";
import { focusedPlayback } from "../play/playbacks.js";
import { rigThumb } from "../rig/rigthumb.js";
import { openCueDialog } from "../shell/dialogs.js";
import { MOVE_FX, savable } from "./effects.js";
import { noneYet, paletteFits, paletteTile, savePalette } from "./palettes.js";
import { GROUP_OF } from "./progin.js";
import { hasSel, sel } from "./programmer.js";
import { saveEffect } from "./savedfx.js";
import { openStarters } from "./starters.js";
import { changeSaved, deleteSaved, usedItem } from "./whereused.js";
import { partKeys } from "./wholeshow.js";

let looksKey = "";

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
export function renderLooks(force = false) {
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

async function saveLook() {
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
