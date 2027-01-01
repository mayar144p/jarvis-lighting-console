// The small parts of the button editor: choices in a row, colours, sliders, the
// list of kinds.

import { h } from "../core/ui.js";
import { BUTTONS, COVERS, icon, KIND_NAME, typeOf } from "./qbkinds.js";

// ---------------------------------------------------------------- editor
export function chips(options, value, pick, { multi = false } = {}) {
  return h("div.chip-row.qe-chips", ...options.map(([v, label, title]) => h(
    "button.chip" + ((multi ? value.includes(v) : value === v) ? ".on" : ""),
    { type: "button", title: title || null, onclick: () => pick(v) }, label)));
}

export function swatches(list, value, pick, { none = null } = {}) {
  return h("div.qe-swatches",
    none ? h("button.chip" + (!value ? ".on" : ""), { type: "button", onclick: () => pick(null) }, none) : null,
    ...list.map((c) => h("button.qe-sw" + (value && value.toLowerCase() === c ? ".on" : ""), {
      type: "button", "aria-label": c, title: c, style: { background: c }, onclick: () => pick(c),
    })),
    h("input.qe-custom", { type: "color", value: value || "#ffffff", title: "Any colour",
      onchange: (e) => pick(e.target.value) }));
}

export function slider(value, min, max, step, pick, unit = "%") {
  const out = h("output.qe-out", `${value}${unit}`);
  const input = h("input", { type: "range", min, max, step, value });
  input.addEventListener("input", () => { out.textContent = `${input.value}${unit}`; pick(+input.value, false); });
  return h("div.qe-slider", input, out);
}

// a field: its name over its control (a narrow panel has the width for the control)
export const row = (label, ...kids) => h("div.qe-row", label ? h("div.qe-label", label) : null, h("div.qe-body", ...kids));

// a choice of a few: one row of keys, the one picked lit
export function seg(options, value, pick) {
  return h("div.seg.qe-seg", { role: "radiogroup" }, ...options.map(([v, label, title]) => h("button" + (value === v ? ".on" : ""), {
    type: "button", role: "radio", "aria-checked": String(value === v), title: title || null, onclick: () => pick(v) }, label)));
}

// a choice of many: a list, in groups with headings - [[heading | null, [[value, name], ...]], ...]
export function pickList(groupsOf, value, pick, label = "") {
  const box = h("select.qe-select", { "aria-label": label || null });
  for (const [heading, opts] of groupsOf) {
    if (!opts.length) continue;
    const parent = heading ? h("optgroup", { label: heading }) : box;
    for (const [v, text] of opts) {
      const o = h("option", text);
      o.qv = v;                                    // the value as it is (a number stays a number)
      if (v === value) o.selected = true;
      parent.append(o);
    }
    if (heading) box.append(parent);
  }
  // a value not in the list (a group since deleted): shown, not lost
  if (![...box.options].some((o) => o.qv === value) && value !== undefined && value !== null && value !== "") {
    const o = h("option", String(value));
    o.qv = value;
    o.selected = true;
    box.prepend(o);
  }
  box.addEventListener("change", () => pick(box.selectedOptions[0].qv));
  return box;
}

// a short name before a control on the same line ("Part", "Pattern")
export const pair = (label, el) => h("div.qe-pair", h("span.qe-mini", label), el);

// What a button is: the editor shows the kind it is now and opens them all to change it
export function kindPicker(s, draw, existing) {
  const cur = BUTTONS.find(([k]) => k === typeOf(s.does)) || [s.does, KIND_NAME[s.does] || "Button", "", "star"];
  if (!s.pickKind) {
    return h("button.qe-kind", { type: "button", title: "Change what this button is", onclick: () => { s.pickKind = true; draw(); } },
      icon(cur[3]), h("span.qe-kind-text", h("b", cur[1]), h("small", cur[2])), h("span.qe-kind-change", "Change"));
  }
  return h("div.qe-kinds",
    h("div.qe-kind-list", ...BUTTONS.map(([k, name, what, pic]) => h("button.qe-kind-opt" + (existing && k === cur[0] ? ".on" : "") + (k === "look" ? ".main" : ""), {
      type: "button", "aria-pressed": String(existing && k === cur[0]),
      onclick: () => {
        if (k === "label" && !existing) { s.asText(); return; }
        if (k !== typeOf(s.does)) s.does = COVERS[k] ? COVERS[k][0][0] : k;
        s.pickKind = false;
        draw();
      } }, icon(pic), h("b", name), h("small", what)))),
    existing ? h("button.link.qe-kind-keep", { type: "button", onclick: () => { s.pickKind = false; draw(); } }, `Keep it as ${cur[1]}`) : null);
}
