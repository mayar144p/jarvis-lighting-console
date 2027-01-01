// The selection, at the foot of Program's side panel: how many lights and
// what they are, one at a time through them, and four ways to take part of
// them - each drawn as the selection itself, left to right as it hangs, with
// the lights that would stay lit.  Rest the pointer on one and the live
// picture over the page shows it before you press.
import { state, patch, selected, emit } from "../core/store.js";
import { run, select } from "../core/actions.js";
import { $, h } from "../core/ui.js";

const SPLITS = ["odd", "even", "left", "right"];

/** The lights of `heads` a split keeps (as the desk does it: app/engine/select.py _split_heads). */
export function splitOf(heads, split, rows = patch()) {
  const x = new Map(rows.map((r) => [r.head_no, +r.x || 0]));
  const num = [...heads].sort((a, b) => a - b);
  if (split === "odd" || split === "even") return num.filter((_, i) => i % 2 === (split === "odd" ? 0 : 1));
  const half = Math.ceil(num.length / 2), by = num.sort((a, b) => (x.get(a) || 0) - (x.get(b) || 0) || a - b);
  return split === "left" ? by.slice(0, half) : by.slice(half);
}

// the dots of a pick: the selection from left to right; past eight, the pattern
function dots(heads, split) {
  let row, keep;
  if (heads.length > 1 && heads.length <= 8) {
    const x = new Map(patch().map((r) => [r.head_no, +r.x || 0]));
    row = [...heads].sort((a, b) => (x.get(a) || 0) - (x.get(b) || 0) || a - b);
    keep = new Set(splitOf(heads, split));
  } else {
    row = [0, 1, 2, 3, 4, 5];
    keep = new Set(row.filter((i) => (split === "odd" ? i % 2 === 0 : split === "even" ? i % 2 : split === "left" ? i < 3 : i > 2)));
  }
  return row.map((n) => h("i" + (keep.has(n) ? ".on" : "")));
}

// what they are: their group when they are one, else their kind, else the kinds
function whatOf(sel, groups) {
  const same = (heads) => heads.length === sel.length && heads.every((n) => sel.includes(n));
  const g = groups.find((x) => same(x.heads || []));
  if (g) return g.name;
  const names = new Map();
  for (const r of patch()) if (sel.includes(r.head_no)) {
    const kind = sel.length === 1 ? r.name || r.model : r.model || r.name;
    names.set(kind, (names.get(kind) || 0) + 1);
  }
  const list = [...names.entries()].sort((a, b) => b[1] - a[1]);
  return list.length === 1 ? list[0][0] : list.map(([name, n]) => `${n} ${name}`).join(", ");
}

let sig = "";
export function renderSelBar(groups) {
  const sel = selected(), step = (state.lite && state.lite.step) || null;
  const all = patch().length;
  const key = JSON.stringify([sel, step, state.snap && state.snap.patch_rev, groups.map((g) => [g.name, g.heads])]);
  if (key === sig) return;
  sig = key;
  $("#sel-bar").classList.toggle("none", !sel.length);
  $("#sel-count").textContent = sel.length ? (step ? `Light ${step[0]} of ${step[1]}` : `${sel.length} selected`) : "Nothing selected";
  const what = $("#sel-what");
  what.textContent = what.title = sel.length ? whatOf(sel, groups) : "Click a light or a group";
  const back = $("#sel-all-again");
  back.hidden = !step;
  back.textContent = step ? `All ${step[1]} again` : "";
  $('#sel-picks [data-act="clear_selection"]').disabled = !sel.length;
  $('#sel-picks [data-act="select_all"]').disabled = !all;
  for (const id of ["#locate-btn", "#sel-group"]) $(id).disabled = !sel.length;
  for (const b of document.querySelectorAll("#sel-picks [data-split]")) {
    b.disabled = sel.length < 2;
    b.querySelector(".pick-dots").replaceChildren(...dots(sel, b.dataset.split));
  }
}

function mark(heads) {
  state.mark = heads;
  emit("mark", heads);
}

export function initSelBar() {
  $("#sel-prev").addEventListener("click", () => run("select_step", { step: "prev" }));
  $("#sel-next").addEventListener("click", () => run("select_step", { step: "next" }));
  $("#sel-all-again").addEventListener("click", () => run("select_step", { step: "all" }));
  for (const b of document.querySelectorAll("#sel-picks [data-act]")) {
    b.addEventListener("click", () => (b.dataset.act === "clear_selection" ? select([]) : run(b.dataset.act)));
  }
  for (const b of document.querySelectorAll("#sel-picks [data-split]")) {
    if (!SPLITS.includes(b.dataset.split)) continue;
    b.addEventListener("click", () => { mark(null); run("select_split", { split: b.dataset.split }); });
    b.addEventListener("pointerenter", (e) => { if (e.pointerType === "mouse" && !b.disabled) mark(splitOf(selected(), b.dataset.split)); });
    b.addEventListener("pointerleave", () => mark(null));
  }
}
