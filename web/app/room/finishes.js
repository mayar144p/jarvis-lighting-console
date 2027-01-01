// What the room's walls and floor are made of, chosen by picture
// (web/img/rooms, photographed from the 3D by tools/roompics.mjs).
import { run } from "../core/actions.js";
import { state } from "../core/store.js";
import { h } from "../core/ui.js";

export const WALLS = [["plaster", "Painted"], ["brick", "Brick"], ["concrete", "Concrete"], ["wood", "Wood"], ["drape", "Drapes"], ["metal", "Metal"], ["tiles", "Tiles"]];
export const FLOORS = [["concrete", "Concrete"], ["wood", "Wood"], ["black", "Black, shiny"], ["tiles", "Tiles"], ["carpet", "Carpet"], ["grass", "Grass"]];

/** A row of pictures to pick one from; `kind`: "wall" or "floor".  The
 *  element's `value` is the one picked. */
export function finishPicker(kind, value, onPick) {
  const list = kind === "wall" ? WALLS : FLOORS;
  const el = h("div.fin", { role: "radiogroup", "aria-label": kind === "wall" ? "Walls" : "Floor" });
  el.value = value;
  const mark = () => el.querySelectorAll("button").forEach((b) => b.setAttribute("aria-checked", String(b.dataset.finish === el.value)));
  el.append(...list.map(([k, label]) => h("button.fin-one", { type: "button", role: "radio", dataset: { finish: k }, onclick: () => { el.value = k; mark(); if (onPick) onPick(k); } },
    h("img", { src: `/img/rooms/${kind}-${k}.webp`, alt: "", width: 240, height: 150, loading: "lazy", draggable: false }), h("span", label))));
  el.set = (v) => { el.value = v; mark(); };
  mark();
  return el;
}

/** The Room page's own rows: a tap changes the room there and then. */
export function paintFinishes(el) {
  const room = (state.snap && state.snap.venue && state.snap.venue.room) || {};
  const none = room.ceiling === "none";                       // (a field has no walls)
  const key = !room.width ? "" : [none, room.wall, room.wall_colour, room.floor].join("|");
  if (el.dataset.key === key) return;
  el.dataset.key = key;
  if (!key) { el.replaceChildren(); return; }
  const set = (params) => run("venue_room", params, { toast: true });
  const colour = h("input", { type: "color", value: room.wall_colour || "#3a3d45", "aria-label": "Colour of the walls", title: "Their colour" });
  colour.addEventListener("change", () => set({ wall_colour: colour.value }));
  el.replaceChildren(h("section.rm-step",
    none ? null : h("div.fin-head", h("b", "Walls"), colour),
    none ? null : finishPicker("wall", room.wall || "plaster", (wall) => set({ wall })),
    h("div.fin-head", h("b", "Floor")),
    finishPicker("floor", room.floor || "concrete", (floor) => set({ floor }))));
}
