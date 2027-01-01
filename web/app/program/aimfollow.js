// The Position tab's aiming: the selected moving lights on a picture of your
// own room (aimroom.js) or by their pan and tilt (byhand.js).  What is pressed
// on the room goes out as aim_at: each light solves its own pan and tilt from
// where it hangs.
import { run } from "../core/actions.js";
import { state, selectionHeads } from "../core/store.js";
import { h, throttle, toast } from "../core/ui.js";
import { icon } from "../core/icons.js";
import { aimRoom, nudgeRoom, retake, roomWorks } from "./aimroom.js";
import { axisRows, handPad } from "./byhand.js";
import { wake } from "../rig/rigfeed.js";

const keep = (k, v) => { try { localStorage.setItem("haze." + k, v); } catch (e) { /* private window */ } };
const kept = (k, d) => { try { return localStorage.getItem("haze." + k) || d; } catch (e) { return d; } };

let pending = null, timer = 0, last = 0;
let fan = 0;                            // multi-head lights: metres between their heads' spots
const RATE_MS = 70;
let way = kept("aimWay", "room");       // "room" (on the picture) or "hand" (pan and tilt)
let view = kept("aimView", "audience"); // the room seen from "audience", "dj" or "above"
let turn = +kept("mapTurn", "0") || 0;  // from above: which way up, in quarter turns
const orient = () => (state.snap && state.snap.venue_orient) || { booth: [0, 1.7, 0], centre: [0, 6], front: 0 };

const multiHead = () => selectionHeads().some((x) => (x.map || []).filter((r) => r === "tilt").length > 1);
const movers = () => selectionHeads().filter((x) => (x.map || []).includes("pan") || (x.map || []).includes("tilt"));
const canPoint = () => selectionHeads().some((x) => (x.map || []).includes("pan") && (x.map || []).includes("tilt"));
const none = () => toast("Select moving lights first");

/** Point the selected lights at (x, y, z), straight there. */
export function aimTo(p, final = false) {
  pending = { x: +p.x.toFixed(2), y: +(p.y || 0).toFixed(2), z: +p.z.toFixed(2) };
  // a Wave 360 and the like: the heads picked follow on their own, or all
  // of them fan out along the throw
  if (state.cells && state.cells.length) pending.cell = [...state.cells];
  if (fan && multiHead()) pending.spread = fan;
  pending.glide = 0;
  const send = () => {
    timer = 0;
    if (!pending) return;
    const q = pending;
    pending = null;
    last = performance.now();
    run("aim_at", q, { silentError: !final });
  };
  const wait = RATE_MS - (performance.now() - last);
  if (final || wait <= 0) { clearTimeout(timer); send(); } else if (!timer) timer = setTimeout(send, wait);
}

const aimEach = throttle((points) => run("aim_at", { points }, { silentError: true }), RATE_MS);

// ------------------------------------------------------------ the room
const room = () => aimRoom({
  view: () => view, turn: () => turn,
  booth: orient,
  aim: aimTo, none,
  aimEach: (points, final) => (final ? run("aim_at", { points }, { silentError: true }) : aimEach(points)),
  failed: () => sync(),
});

const VIEWS = [["audience", "Audience", "The room as the audience sees it"], ["dj", "DJ", "The room as the DJ sees it"], ["above", "Above", "The room from straight above"]];

// ------------------------------------------------------------ the block
let block = null, parts = null;
const seg = (label, list, pick) => h("span.seg", { role: "group", "aria-label": label },
  ...list.map(([k, words, title]) => h("button", { type: "button", dataset: { k }, title, onclick: () => pick(k) }, words)));

function make() {
  const ways = seg("How to point them", [["room", "In the room", "Press a spot on your room and the lights point there"], ["hand", "Pan and tilt", "By each light's own pan and tilt"]],
    (k) => { way = k; keep("aimWay", k); sync(); });
  const views = seg("Where the room is seen from", VIEWS, (k) => { view = k; keep("aimView", k); sync(); retake(); });
  const dj = h("button.btn.ghost.aim-more", { type: "button", title: "Where the DJ is…: at any wall or corner, the maps and the lights go along", "aria-label": "Where the DJ is…", onclick: () => import("../room/djplan.js").then((m) => m.openWhereDj()) }, icon("headphones"));
  const spin = h("button.btn.ghost.aim-more", { type: "button", title: "Turn the picture a quarter", "aria-label": "Turn the picture a quarter", onclick: () => { turn = (turn + 90) % 360; keep("mapTurn", String(turn)); retake(); } }, icon("update"));
  const arrows = h("div.aim-spotpad", { role: "group", "aria-label": "Move the spot a little" },
    ...[["left", "prev", -1, 0], ["away from you", "up", 0, -1], ["towards you", "caret", 0, 1], ["right", "next", 1, 0]].map(([w, ic, x, y]) =>
      h("button.btn", { type: "button", title: `Move where they point a little ${w} (the arrow keys too)`, "aria-label": `The spot ${w}`, onclick: () => { if (movers().length) nudgeRoom(x, y); else none(); } }, icon(ic))));
  // nothing to point yet: said on the room itself
  const empty = h("div.aim-none", h("b"), h("span"), h("button.btn.primary", { type: "button", onclick: () => import("../shell/dialogs.js").then((m) => m.openAddDialog()) }, "Add lights…"));
  const roomBox = h("div.aim-room", room(), arrows, empty);
  const act = (words, ic, name, params, title) => h("button.btn", { type: "button", title, onclick: () => run(name, params, { toast: true }) }, icon(ic), words);
  const hand = h("div.aim-hand", handPad(), h("div.ph-foot", axisRows({ ids: true }), h("div.ph-acts",
    act("Centre", "centre", "set_position", { pan: 128, tilt: 128, unit: "255" }, "Pan and tilt to the middle of their travel"),
    act("Flip", "flip", "flip", {}, "The same spot, reached from the other end of the travel (pan half a turn, tilt the other way)"),
    act("Mirror", "mirror", "mirror_pan", {}, "Pan reversed about the middle: left becomes right"))));
  const note = h("p.muted.small.aim-only");
  const fans = h("div.aim-fan", h("span.k", "Heads"), seg("The heads of one light", [["0", "Together", "Every head on the spot (they sit side by side on the bar). Or pick heads in the title row to move them alone"],
    ["0.8", "Spread out", "Each head at a spot of its own, 0.8 m apart along the throw"], ["2", "Spread wide", "Each head at a spot of its own, 2 m apart along the throw"]], (k) => { fan = +k; sync(); }));
  parts = { ways, views, dj, spin, roomBox, hand, note, fans, arrows, empty };
  block = h("div.aim-left", h("div.aim-head", ways, h("span.sp"), views, spin, dj), note, roomBox, hand, fans);
}

const press = (box, k) => { for (const b of box.children) { const mine = b.dataset.k === String(k); b.classList.toggle("on", mine); b.setAttribute("aria-pressed", String(mine)); } };

function sync() {
  if (!block) return;
  const idle = !movers().length, spot = (idle || canPoint()) && roomWorks(), on = spot && (idle || way === "room");
  const rig = ((state.snap && state.snap.patch) || []).some((x) => (x.map || []).includes("pan") || (x.map || []).includes("tilt"));
  parts.empty.hidden = !idle;
  parts.empty.children[0].textContent = rig ? "Select moving lights to point them" : "Add moving lights to point them";
  parts.empty.children[1].textContent = rig ? "Then press a spot on this picture of your room, and they point there." : "Then press a spot on your room, and they point there.";
  parts.empty.children[2].hidden = rig;
  parts.arrows.hidden = idle;
  parts.ways.hidden = !spot || idle;
  press(parts.ways, way); press(parts.views, view); press(parts.fans.querySelector(".seg"), fan);
  parts.views.hidden = parts.dj.hidden = parts.roomBox.hidden = !on;
  parts.spin.hidden = !on || view !== "above";
  parts.hand.hidden = on;
  parts.fans.hidden = !on || !multiHead();
  const tilt = movers().some((x) => (x.map || []).includes("tilt"));
  wake();
  parts.note.hidden = spot || idle;
  parts.note.textContent = roomWorks() ? `These lights only ${tilt ? "tilt" : "pan"}, so they can't be pointed at a spot.` : "This computer can't draw the room in 3D: point the lights by pan and tilt.";
}

/** The aiming part of the Position tab, the same one every time. */
export function aimBlock() {
  if (!block) make();
  sync();
  return block;
}
