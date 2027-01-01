// Arrange, Room: a ready-made room, this one saved, another opened, or all of it
// emptied.

import { outlineOf } from "/js/stage/venue.js";
import { run } from "../core/actions.js";
import { state } from "../core/store.js";
import { anyModal, confirmBox, count, h, modal } from "../core/ui.js";
import { cards, roomPic, venuePic } from "../core/winparts.js";
import { r2, venue } from "./addtab.js";
import { openWhereDj } from "./djplan.js";
import { openPlotCheck, openVenueSettings } from "./plotcheck.js";
import { openRoomDialog } from "./roomdialog.js";
import { editor, stage } from "./venuepanel.js";

// ------------------------------------------------------------ My venues
// A venue saved on its own - room, rigging, zones, objects and (if wanted)
// the lights hung in it - to open again at the next gig there.
const venues = () => (state.snap && state.snap.venues) || [];

// ------------------------------------------------------------ Room
// The room itself, the checks, and My venues
export function paintRoom(box) {
  const v = venue();
  const R = v.room || {};
  const list = venues();
  const line = (label, hintText, fn, o = {}) => h("button.arr-link" + (o.danger ? ".danger" : ""), { type: "button", onclick: fn }, h("b", label), hintText ? h("span", hintText) : null);
  const n = (k) => (v[k] || []).length;
  const size = stage.room ? `${r2(stage.room.w)} × ${r2(stage.room.d)} m, ${r2(R.height || stage.room.h)} m high` : "";
  box.replaceChildren(
    h("div.arr-room", h("b", v.name || "This room"), h("span", size),
      h("span", `${n("rigging")} rigging · ${n("objects")} object${n("objects") === 1 ? "" : "s"} · ${n("zones")} zone${n("zones") === 1 ? "" : "s"} · ${((state.snap && state.snap.patch) || []).length} lights`)),
    h("h3", "The room"),
    line("Make the room…", "a ready-made one, drawn on a board, or described in words", () => openRoomDialog()),
    line("Name, floor, walls and sky…", "how it looks", () => openVenueSettings()),
    line("Where the DJ is…", "at any wall or corner: the maps and the lights go along", () => openWhereDj()),
    h("h3", "Check it"),
    line("Check the plot…", "lights outside the room or not hung, low trusses, lights into walls", () => openPlotCheck(stage, editor)),
    line("Rigging report…", "loads, pick-up points, a parts list", () => import("./rigdialog.js").then((m) => m.openRigReport())),
    h("h3", "My venues"),
    ...list.map((x) => h("div.arr-venue",
      h("button.arr-link", { type: "button", title: `Open ${x.name}`, onclick: () => openVenue(x) }, h("b", x.name),
        h("span", venueSays(x))),
      h("button.icon-x", { type: "button", title: `Delete ${x.name}`, "aria-label": `Delete ${x.name}`, onclick: async () => {
        if (await confirmBox(`Delete ${x.name}?`, "The venue you saved goes. The show you have open is not changed.", { ok: "Delete", danger: true, pic: venuePic(x), forever: "Undo can't bring it back." })) {
          run("venue_delete", { name: x.name }, { toast: true });
        }
      } }, "×"))),
    h("div.row-btns", h("button.btn.small", { type: "button", title: "The room, rigging, zones and, if you want, the lights", onclick: saveVenue }, "Save this venue…")),
    h("h3", "Start again"),
    line("Empty the room…", "the stage, trusses, objects and zones go; the lights stay", resetVenue, { danger: true }));
}

// Clear the venue to design it again (an old show's room, say): the
// walls can stay or go; the lights stay where they hang.  One Ctrl+Z.
export async function resetVenue() {
  const v = venue();
  const some = [[v.stage ? 1 : 0, "the stage"], [(v.rigging || []).length, "truss and pipes"], [(v.objects || []).length, "furniture"], [(v.zones || []).length, "zones"]].filter((x) => x[0]);
  const n = some.reduce((a, x) => a + x[0], 0);
  let keep = "keep";
  const walls = outlineOf(v) || [], bare = (on) => h("div.er-pic" + (on ? "" : ".gone"), venuePic({ plan: { outline: walls, stage: null, rigs: [], lights: [] } }));
  const close = modal({
    title: "Empty the room?",
    body: h("div.small-win",
      h("p", n ? `${count(n, "thing")} go${n === 1 ? "es" : ""}: ${some.map((x) => x[1]).join(", ")}.` : "There is nothing in it but its walls."),
      cards("The walls", [["keep", bare(true), "Keep the walls", "Everything in the room goes, the room stays"], ["all", bare(false), "The walls too", "Start again from nothing"]], keep, (k) => { keep = k; }),
      h("p.muted.small", "Your lights stay where they are. Undo brings it all back.")),
    foot: [h("button.btn", { dataset: { first: "1" }, onclick: () => close() }, "Cancel"),
      h("button.btn.danger", { onclick: () => { close(); run("venue_reset", { keep_room: keep === "keep" }, { toast: true }); } }, "Empty it")],
  });
}

function saveVenue() {
  const lights = (state.snap && state.snap.patch || []).length;
  let what = lights ? "both" : "room";
  const name = h("input", { type: "text", value: venue().name || "", placeholder: "e.g. Club Nova", maxlength: 60, autocomplete: "off", spellcheck: "false" });
  const save = () => {
    if (!name.value.trim()) { name.focus(); return; }
    close();
    run("venue_save", { name: name.value.trim(), lights: what === "both" }, { toast: true });
  };
  name.addEventListener("keydown", (e) => { if (e.key === "Enter") save(); });
  const close = modal({
    title: "Save this venue",
    body: h("div.small-win", roomPic(), h("label.field", h("span", "Name"), name),
      lights ? cards("What to save", [["both", "bulb", "Room and lights", `${count(lights, "light")} with ${lights === 1 ? "its address and place" : "their addresses and places"}`],
        ["room", "plot", "Room only", "The room, its trusses and zones"]], what, (k) => { what = k; }) : null),
    foot: [h("button.btn", { onclick: () => close() }, "Cancel"), h("button.btn.primary", { onclick: save }, "Save")],
  });
  setTimeout(() => name.select(), 40);
}

const venueSays = (v) => [v.size && v.size[0] ? `${Math.round(v.size[0] * 10) / 10} × ${Math.round(v.size[1] * 10) / 10} m` : "", v.lights ? `${v.lights} light${v.lights === 1 ? "" : "s"}` : "no lights saved"].filter(Boolean).join(" · ");

function openVenue(v) {
  let how = "both";
  const close = modal({
    title: `Open ${v.name}`,
    body: h("div.small-win", venuePic(v),
      v.lights ? cards("What to open", [["both", "bulb", "Room and its lights", `The ${v.lights === 1 ? "light" : `${v.lights} lights`} saved with it take the place of yours`],
        ["room", "plot", "The room only", "Room and trusses; your lights stay as they are"]], how, (k) => { how = k; })
        : h("p", "It takes the place of this room, its trusses and areas. Your lights stay as they are.")),
    foot: [
      h("button.btn", { onclick: () => close() }, "Cancel"),
      h("button.btn.primary", { onclick: () => { run("venue_open", { name: v.name, lights: how === "both" }, { toast: true }); close(); } }, "Open"),
    ],
  });
}

// At start-up, on an empty desk with saved venues: "Where are you playing
// tonight?" - once per browser session, never over a show in progress.
export function venuePicker() {
  const s = state.snap || {};
  const list = venues();
  if (!list.length || (s.patch || []).length || s.show_file || anyModal()) return false;
  try {
    if (sessionStorage.getItem("haze.venuepick")) return true;
    sessionStorage.setItem("haze.venuepick", "1");
  } catch (e) { /* ask anyway */ }
  venueList();
  return true;
}

/** The saved venues to pick from, each as its plan. */
function venueList() {
  const list = venues();
  const close = modal({
    title: "Where are you playing tonight?", wide: true,
    body: h("div.vp-list",
      ...list.map((v) => h("button.vp-item", { onclick: () => { close(); openVenue(v); } },
        venuePic(v), h("b", v.name), h("small", venueSays(v))))),
    foot: [h("button.btn", { onclick: () => { close(); openRoomDialog(); } }, "Make a new room…"), h("span.grow"),
      h("button.btn", { onclick: () => close() }, "Start empty")],
  });
}
