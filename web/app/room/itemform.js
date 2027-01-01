// The settings of a picked thing in Arrange, in one set of words for all of
// them: how far from the left wall and from the back wall (the one behind
// the stage; left as the crowd sees it), how far off the floor, how wide,
// deep and high, how far it is turned.  Metres and degrees.
import { h } from "../core/ui.js";
import { icon as sign } from "../core/icons.js";

const r2 = (v) => Math.round(v * 100) / 100;

export function num(value, onchange, opts = {}) {
  const el = h("input.num", { type: "number", step: opts.step || 0.05, value: value ?? "", min: opts.min, max: opts.max, placeholder: opts.placeholder || "" });
  el.addEventListener("change", () => { if (el.value !== "") onchange(+el.value); });
  return el;
}

export function field(label, ...ctl) {
  return h("label.vi-field", h("span", label), ...ctl);
}

/** A number with its name over it and its unit inside it. */
export function amount(label, value, set, { unit = "m", tip = "", ...o } = {}) {
  const el = field(label, h("span.vi-unit", num(value, set, o), h("i", unit)));
  if (tip) el.title = tip;
  return el;
}

export const pair = (...kids) => h("div.vi-pair", ...kids);
export const three = (...kids) => h("div.vi-pair.three", ...kids);

/** Where it is: `at` in the room's own numbers; `set` gets {x} or {z}. */
export function fromWalls(room, at, set, what = "its middle") {
  return [
    amount("From the left wall", r2(at.x - room.x0), (v) => set({ x: r2(v + room.x0) }), { tip: `To ${what}, from the wall on your left as you look at the stage` }),
    amount("From the back wall", r2(at.z - room.z0), (v) => set({ z: r2(v + room.z0) }), { tip: `To ${what}, from the wall behind the stage` }),
  ];
}

/** A slider with a word at each end. */
export function ends(from, to, value, set, { min = 0, max = 1, step = 0.05, tip = "", oninput } = {}) {
  const el = h("input", { type: "range", min, max, step, value, title: tip });
  if (oninput) el.addEventListener("input", () => oninput(+el.value));
  el.addEventListener("change", () => set(+el.value));
  return h("span.vi-ends", h("small", from), el, h("small", to));
}

/** One of a few, side by side. */
export function oneOf(label, list, value, pick) {
  return h("div.seg.small.vi-seg", { role: "group", "aria-label": label }, ...list.map(([k, name, tip]) =>
    h("button" + (k === value ? ".on" : ""), { type: "button", title: tip || "", "aria-pressed": String(k === value), onclick: () => pick(k) }, name)));
}

/** Small pictures to choose by: [key, svg path or the name of a sign, name, tip]. */
export function pics(label, list, value, pick) {
  return h("div.vi-pics", { role: "group", "aria-label": label }, ...list.filter(Boolean).map(([k, d, name, tip]) =>
    h("button" + (k === value ? ".on" : ""), { type: "button", title: tip || "", "aria-pressed": String(k === value), onclick: () => pick(k) },
      / /.test(d) ? h("span.lib-ic", { "aria-hidden": "true", html: `<svg viewBox="0 0 24 24"><path d="${d}"/></svg>` }) : sign(d),
      h("span", name))));
}

// the library's drawings, 24 × 24
const ICON = {
  truss: "M2 6h20M2 12h20M2 6l4 6 4-6 4 6 4-6 4 6", pipe: "M2 9h20v2H2z", pole: "M11 2h2v20h-2z",
  tower: "M8 2v20M16 2v20M8 6l8 4-8 4 8 4", ladder: "M8 2v20M16 2v20M8 6h8M8 11h8M8 16h8", stand: "M12 4v12M6 4h12M12 16l-6 6M12 16l6 6M12 16v6",
  base: "M4 18h16v2H4z", stage: "M2 10h20v6H2zM2 10l3-3h14l3 3", dj_booth: "M3 9h18v9H3zM6 6h4v3H6zM14 6h4v3h-4z",
  bar: "M2 10h20v3H2zM4 13v7M20 13v7", bar_curve: "M3 18a9 9 0 0 1 18 0", speaker: "M7 3h10v18H7zM12 8a2 2 0 1 0 .01 0M12 15a3 3 0 1 0 .01 0",
  sub: "M5 8h14v12H5zM12 14a3 3 0 1 0 .01 0", pillar: "M9 2h6v20H9z", screen: "M2 4h20v12H2zM10 16h4v4h-4z", riser: "M3 14h18v6H3z",
  table: "M4 10h16M6 10v8M18 10v8", high_table: "M7 6h10M12 6v14M8 20h8", half_table: "M4 14a8 8 0 0 1 16 0z", couch: "M3 10h18v8H3zM3 10V7h18v3",
  vip_booth: "M4 18a8 8 0 0 1 16 0M9 16h6", armchair: "M6 10h12v8H6zM4 10v8M20 10v8", stool: "M8 6h8M12 6v14M9 20h6", rope: "M4 8v12M20 8v12M4 10q8 6 16 0",
  plant: "M12 22v-8M12 14c-4 0-6-4-6-8 4 0 6 4 6 8zM12 14c4 0 6-4 6-8-4 0-6 4-6 8z", balcony: "M2 8h20v3H2zM4 11v9M20 11v9", wall: "M2 6h20v12H2z",
  mark: "M12 4l2 6h6l-5 4 2 6-5-4-5 4 2-6-5-4h6z", drape: "M3 3v18M7 3v18M11 3v18M15 3v18M19 3v18", panels: "M3 3h8v8H3zM13 3h8v8h-8zM3 13h8v8H3zM13 13h8v8h-8z",
  haze: "M3 12q3-3 6 0t6 0 6 0M3 17q3-3 6 0t6 0 6 0", projector: "M3 9h10v6H3zM13 12l8-5v10z", arc: "M3 18a9 9 0 0 1 18 0", library: "M4 4h6v16H4zM14 4h6v16h-6z",
  ring: "M12 4a8 8 0 1 0 .01 0M12 7a5 5 0 1 0 .01 0", spiral: "M12 12a2 2 0 0 1 4 0 4.5 4.5 0 0 1-9 0 6.5 6.5 0 0 1 13 0 8.5 8.5 0 0 1-14 6",
  walls: "M3 5h18v14h-9v-5H3z", roundwalls: "M7 5h10a4 4 0 0 1 4 4v6a4 4 0 0 1-4 4H7a4 4 0 0 1-4-4V9a4 4 0 0 1 4-4z", door: "M3 21h18M6 21V3h12v18M14.5 12v1.5",
  ceiling: "M3 5h9v5h9M3 20h18M12 10v2", dim: "M3 7v10M21 7v10M3 12h18M6 9.5L3 12l3 2.5M18 9.5l3 2.5-3 2.5", nodim: "M3 7v10M21 7v10M3 12h18M8 8l8 8M16 8l-8 8",
  plan: "M4 3h12l4 4v14H4zM8 8h4v4h4v5H8z", photo: "M3 7h4l2-3h6l2 3h4v13H3zM12 9.5a3.5 3.5 0 1 0 .01 0", model: "M12 2l8 4.5v11L12 22l-8-4.5v-11zM4 6.5l8 4.5 8-4.5M12 11v11",
  round: "M12 3a9 9 0 1 0 .01 0M12 7l3.5 9L12 14l-3.5 2z", more: "M12 5v14M5 12h14", check: "M4 12l5 6L20 6",
  scurve: "M4 19c10 0 4-14 16-14", point: "M12 2l3 9H9zM12 11v11",
};
/** A small line drawing of a thing or a tool of the room. */
export function drawn(kind) {
  return h("span.lib-ic", { "aria-hidden": "true", html: `<svg viewBox="0 0 24 24"><path d="${ICON[kind] || ICON.wall}"/></svg>` });
}


// what is folded away stays open while the form is redrawn
const opened = new Set();
export function fold(name, ...kids) {
  const el = h("details.more", h("summary", name), ...kids);
  el.open = opened.has(name);
  el.addEventListener("toggle", () => (el.open ? opened.add(name) : opened.delete(name)));
  return el;
}

// How a light is mounted: four pictures; on its side or on its back, which
// way.  [the desk's word, what it means, a pro desk's name for it]
const HOW = {
  hung: ["Upside down under a bar: normal for a light on a truss", "Hung"],
  standing: ["On the floor, or on top of a truss, its base down", "Standing"],
  bottom_front: ["On its back on an upright, its head to the audience, the display at the bottom", "Bottom front"],
  top_front: ["On its back on an upright, its head to the audience, the display at the top", "Top front"],
  bottom_rear: ["On its back, its head to the back of the stage, the display at the bottom", "Bottom rear"],
  top_rear: ["On its back, its head to the back of the stage, the display at the top", "Top rear"],
  boom_left: ["On its side on an upright, its head to the left as the audience sees it: at rest it points sideways", "Boom left"],
  boom_right: ["On its side on an upright, its head to the right as the audience sees it: at rest it points sideways", "Boom right"],
};
const tip = (k) => `${HOW[k][0]} (“${HOW[k][1]}” on other desks)`;
const HANG_PIC = {
  hung: "M3 4h18 M12 4v3 M8 7h8v3H8z M9.5 10l-1.5 9h8l-1.5-9", standing: "M3 21h18 M8 18h8v3H8z M9.5 18L8 9h8l-1.5 9",
  side: "M4 2v20 M4 8h4v8H4z M8 9.5l10-1.5v8L8 14.5", back: "M12 2v4 M12 18v4 M6 6h12v12H6z M12 8.5a3.5 3.5 0 1 0 .01 0",
};

/** How the light hangs: `set` gets one of the desk's eight words. */
export function howItHangs(now, set) {
  const back = /_(front|rear)$/.test(now), side = /^boom/.test(now);
  const [disp, head] = back ? now.split("_") : ["bottom", "front"];
  return [
    h("div.vi-field", h("span", "How it hangs"), pics("How it hangs", [
      ["hung", HANG_PIC.hung, "Hanging", tip("hung")], ["standing", HANG_PIC.standing, "Standing", tip("standing")],
      ["side", HANG_PIC.side, "On its side", HOW.boom_left[0]], ["back", HANG_PIC.back, "On its back", HOW.bottom_front[0]],
    ], side ? "side" : back ? "back" : now, (k) => set(k === "side" ? (side ? now : "boom_left") : k === "back" ? (back ? now : "bottom_front") : k))),
    side ? h("div.vi-field", h("span", "Its head"), oneOf("Its head", [["boom_left", "To the left", tip("boom_left")], ["boom_right", "To the right", tip("boom_right")]], now, set)) : null,
    back ? h("div.vi-field", h("span", "Its head"), oneOf("Its head", [["front", "To the audience", tip(`${disp}_front`)], ["rear", "To the back", tip(`${disp}_rear`)]], head, (k) => set(`${disp}_${k}`))) : null,
    back ? h("div.vi-field", h("span", "Its display"), oneOf("Its display", [["bottom", "At the bottom", tip(`bottom_${head}`)], ["top", "At the top", tip(`top_${head}`)]], disp, (k) => set(`${k}_${head}`))) : null,
  ];
}

/** Which way, on the plan: the stage at the top, the audience below. */
const WAYS = [["up", "To the stage", "M12 20V4 M6 10l6-6 6 6"], ["down", "To the audience", "M12 4v16 M6 14l6 6 6-6"],
  ["left", "To the left", "M20 12H4 M10 6l-6 6 6 6"], ["right", "To the right", "M4 12h16 M14 6l6 6-6 6"]];
export function whichWay(value, pick) {
  const box = h("div.vi-ways");
  const draw = (v) => box.replaceChildren(pics("Which way", WAYS.map(([k, l, d]) => [k, d, l]), v, (k) => { pick(k); draw(k); }));
  draw(value);
  return box;
}

/** A whole number with − and +. */
export function stepper(value, set, { min = 1, max = 99, label = "" } = {}) {
  const el = h("input.num", { type: "number", min, max, step: 1, value, "aria-label": label });
  const put = (v) => { el.value = Math.max(min, Math.min(max, Math.round(v) || min)); set(+el.value); };
  el.addEventListener("change", () => put(+el.value));
  return h("span.vi-step", h("button.btn", { type: "button", "aria-label": "One fewer", onclick: () => put(+el.value - 1) }, "−"), el,
    h("button.btn", { type: "button", "aria-label": "One more", onclick: () => put(+el.value + 1) }, "+"));
}
