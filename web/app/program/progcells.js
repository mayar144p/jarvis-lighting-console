// The cells of a light with more than one (a bar, a panel): picking some of them.

import { run } from "../core/actions.js";
import { on, selectionHeads, state } from "../core/store.js";
import { $, h, menu } from "../core/ui.js";
import { headCount } from "./effects.js";
import { headBar, mixHex } from "./progin.js";
import { tab } from "./programmer.js";

// ------------------------------------------------------- multi-head lights
// A Wave 360 has four heads (four tilts, four colour cells) on one address.
// Pick heads here and colour / attribute changes go to just those; "All"
// is the whole light again.
let cellsKey = "";

let cellsSel = "";

export function renderProgCells() {
  const box = $("#prog-cells");
  const heads = selectionHeads();
  const sig = heads.map((x) => x.head_no).join(",");
  if (sig !== cellsSel) {                                            // a new selection starts on All
    cellsSel = sig;
    // ...unless the heads were picked in the 3D (a second click on the light)
    const want = state.pendingCells;
    state.cells = want && sig === String(want.head) ? [...want.cells] : [];
    state.pendingCells = null;
  }
  const n = Math.max(0, ...heads.map(headCount));
  // each head's colour now (the first light's), so you can see what you set
  const look = heads.length ? (state.looks || {})[heads[0].head_no] : null;
  const dots = Array.from({ length: n }, (_, i) => (look && look.cells && look.cells[i] && look.cells[i].hex) || "");
  const key = JSON.stringify([n, state.cells || [], dots, tab === "position"]);
  if (key === cellsKey) return;
  cellsKey = key;
  // the head chips sit in the programmer's title row (they used to be a
  // row of their own that pushed everything down when a light with heads
  // was picked); only the per-head tilt bar, on Position, is a row
  const row = $("#prog-heads");
  row.hidden = n < 2;
  box.hidden = true;
  if (n < 2) { state.cells = []; row.replaceChildren(); return; }
  const cur = new Set(state.cells || []);
  const set = (list) => {
    state.cells = list.length === n ? [] : [...new Set(list)].sort((a, b) => a - b);
    renderProgCells();
  };
  // a tap picks that head on its own (head 1, a colour, head 2, another
  // colour - each keeps its own); Ctrl / Shift + tap adds it to the others
  const pick = (k, ev) => {
    if (k === 0) return set([]);
    if (ev && (ev.ctrlKey || ev.metaKey || ev.shiftKey)) {
      if (cur.has(k)) cur.delete(k); else cur.add(k);
      return set([...cur]);
    }
    return set([k]);
  };
  const same = (list) => list.length === cur.size && list.every((k) => cur.has(k));
  const odd = Array.from({ length: n }, (_, i) => i + 1).filter((k) => k % 2);
  const even = Array.from({ length: n }, (_, i) => i + 1).filter((k) => !(k % 2));
  const more = (e) => menu(e.currentTarget, [
    { icon: "copy", label: "Copy head 1's colour to all", disabled: !dots[0], run: () => run("set_colour", { hex: dots[0] }) },
    { icon: "fan", label: "Spread a gradient", hint: `from head 1's colour to head ${n}'s`, disabled: !(dots[0] && dots[n - 1] && dots[0] !== dots[n - 1]),
      run: async () => { for (let k = 1; k <= n; k++) await run("set_colour", { hex: mixHex(dots[0], dots[n - 1], (k - 1) / (n - 1)), cell: [k] }, { silentError: true }); } },
  ]);
  row.title = cur.size ? `Changes go to head${cur.size > 1 ? "s" : ""} ${[...cur].sort((a, b) => a - b).join(", ")} only` : "Tap a head to colour it on its own (Ctrl/Shift + tap adds heads)";
  row.replaceChildren(...[h("span.prog-heads-k", "Heads"),
    h("span.seg.heads-seg",
      h("button" + (!cur.size ? ".on" : ""), { type: "button", "aria-pressed": String(!cur.size), title: "Every head of the light", onclick: () => pick(0) }, "All"),
      ...Array.from({ length: n }, (_, i) => h("button.cell-chip" + (cur.has(i + 1) ? ".on" : ""), {
        type: "button", "aria-pressed": String(cur.has(i + 1)),
        title: `Head ${i + 1} on its own - Ctrl or Shift + tap to add it to the heads already picked`,
        onclick: (ev) => pick(i + 1, ev) },
        dots[i] ? h("i.slot-dot", { style: { background: dots[i] } }) : null, String(i + 1)))),
    n >= 4 ? h("span.seg.heads-seg",
      h("button" + (same(odd) ? ".on" : ""), { type: "button", "aria-pressed": String(same(odd)), title: "Heads 1, 3…", onclick: () => set(odd) }, "Odd"),
      h("button" + (same(even) ? ".on" : ""), { type: "button", "aria-pressed": String(same(even)), title: "Heads 2, 4…", onclick: () => set(even) }, "Even")) : null,
    dots[0] ? h("button.btn.ghost.small.icon", { type: "button", title: "Copy a head's colour to all, spread a gradient", "aria-label": "More for the heads", onclick: more }, "⋯") : null,
    // tilt per head: a chip in this row, its sliders floating under it -
    // never a row of its own pushing the programmer down
    tab === "position" ? headBar(heads, n) : null,
  ].filter(Boolean));
  box.hidden = true;
}

export function wireCells() {
  // heads of a multi-head light picked in the 3D (a second click on the light), in this
  // window or the 3D's own window
  const cellsPicked = (m) => {
    if (!m || !Array.isArray(m.cells)) return;
    const sel = selectionHeads().map((x) => x.head_no);
    if (sel.length === 1 && sel[0] === m.head) { state.cells = [...m.cells]; cellsSel = String(m.head); cellsKey = ""; }
    else state.pendingCells = { head: m.head, cells: [...m.cells] };
    renderProgCells();
  };
  on("cells", cellsPicked);
  try { new BroadcastChannel("haze.cells").onmessage = (ev) => cellsPicked(ev.data); } catch (e) { /* an old browser */ }
}
