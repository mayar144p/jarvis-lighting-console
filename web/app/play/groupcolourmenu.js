// Pick a group fader's colour (the desk's dock, the full-screen buttons'
// sliders and the phone remote all show it): eight to choose from, any
// other colour, or its own again.
import { menu, h } from "../core/ui.js";
import { run } from "../core/actions.js";
import { GROUP_TINTS, groupColour } from "./groupcolour.js";

const NAMES = { "#38bdf8": "Sky blue", "#22c55e": "Green", "#f59e0b": "Amber", "#ef4444": "Red",
  "#a78bfa": "Lavender", "#ec4899": "Pink", "#14b8a6": "Teal", "#eab308": "Yellow",
  "#f97316": "Orange", "#84cc16": "Lime", "#e879f9": "Violet", "#94a3b8": "Grey" };

/** The colours as swatches, for a menu; `after` when one is taken. */
export function groupSwatches(g, index, after = () => {}) {
  const now = groupColour(g, index), set = (c) => { after(); run("group_edit", { group: g.n, colour: c }, { toast: false }); };
  return h("div.gc-sw", { role: "group", "aria-label": "Its colour" }, ...GROUP_TINTS.map((c) => h("button" + (c === now ? ".on" : ""), { type: "button", role: "menuitemradio", "aria-checked": String(c === now),
    "aria-label": NAMES[c] || c, title: NAMES[c] || c, style: { "--c": c }, onclick: () => set(c) })),
  h("label.gc-any" + (GROUP_TINTS.includes(now) ? "" : ".on"), { title: "Any colour…" }, h("input", { type: "color", value: now, "aria-label": "Any colour", onchange: (e) => set(e.target.value) })));
}

export function groupColourMenu(anchor, g, index) {
  menu(anchor, [
    { head: `${g.name}: its colour` },
    { el: (close) => groupSwatches(g, index, close) },
    g.colour ? { icon: "undo", label: "Its own colour again", run: () => run("group_edit", { group: g.n, colour: "" }, { toast: false }) } : null,
  ]);
}
