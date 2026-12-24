// The Position tab's aiming: the selected moving lights on a picture of your
// own room (aimroom.js) or by their pan and tilt (byhand.js), and "Follow
// me": press and drag on the 3D view and they follow the pointer.  What is
// pressed on the room goes out as aim_at: each light solves its own pan and
// tilt from where it hangs.
import { run } from "./actions.js";
import { state, selectionHeads } from "./store.js";
import { h, menu, throttle, toast } from "./ui.js";
import { icon } from "./icons.js";
import { stagePanel } from "./view3d.js";
import { aimRoom, nudgeRoom, retake, roomWorks } from "./aimroom.js";
import { axisRows, handPad } from "./byhand.js";
import { wake } from "./rigfeed.js";

const keep = (k, v) => { try { localStorage.setItem("haze." + k, v); } catch (e) { /* private window */ } };
const kept = (k, d) => { try { return localStorage.getItem("haze." + k) || d; } catch (e) { return d; } };

let following = false;
let pending = null, timer = 0, last = 0;
let fan = 0;                            // multi-head lights: metres between their heads' spots
const RATE_MS = 70;
let way = kept("aimWay", "room");       // "room" (on the picture) or "hand" (pan and tilt)
let view = kept("aimView", "audience"); // the room seen from "audience", "dj" or "above"
let turn = +kept("mapTurn", "0") || 0;  // from above: which way up, in quarter turns
let setting = "";                       // "booth" / "centre" / "front": the next press on the room sets it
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

// ------------------------------------------------------------ Follow me
async function stage() {
  const m = await stagePanel();
  return m && m.getStage();
}

export async function setFollow(on) {
  const st = await stage();
  if (on && !movers().length) { none(); return; }
  if (!st) { toast("The 3D view isn't open"); return; }
  following = !!on;
  if (following) {
    st.follow((p, up) => {
      if (!movers().length) return;
      aimTo(p, up);
    }, () => { following = false; sync(); });
    toast("Follow me: press and drag on the 3D view's floor and the lights follow. Esc stops it.", "", 4500);
  } else {
    st.follow(null);
  }
  sync();
}

// ------------------------------------------------------------ the room
const room = () => aimRoom({
  view: () => view, turn: () => turn,
  booth: orient, setting: () => setting,
  aim: aimTo, none,
  aimEach: (points, final) => (final ? run("aim_at", { points }, { silentError: true }) : aimEach(points)),
  // Set where the DJ stands / the middle / which way the DJ faces: this press
  tap(p) {
    if (!setting) return false;
    const o = orient();
    run("venue_orient", setting === "front" ? { front: Math.round((Math.atan2(p[0] - o.booth[0], p[2] - o.booth[2]) * 180 / Math.PI + 360) % 360) }
      : { [setting]: [+p[0].toFixed(2), +p[2].toFixed(2)] }, { toast: true });
    setting = "";
    sync();
    return true;
  },
  failed: () => sync(),
});

const VIEWS = [["audience", "Audience", "The room as the audience sees it"], ["dj", "DJ", "The room as the DJ sees it"], ["above", "Above", "The room from straight above"]];

function roomMenu(anchor) {
  const set = (k, words) => () => {
    setting = k;
    sync();
    toast(`${words}. Esc leaves it as it is.`, "", 4000);
    document.addEventListener("keydown", (e) => { if (setting && e.key === "Escape") { setting = ""; sync(); } }, { once: true, capture: true });
  };
  menu(anchor, [
    { label: (following ? "✓ " : "") + "Follow me on the 3D view", hint: "press and drag there: the lights follow", run: () => setFollow(!following) },
    view === "above" ? { label: "Turn the picture a quarter", run: () => { turn = (turn + 90) % 360; keep("mapTurn", String(turn)); retake(); } } : null,
    "-",
    { label: "Set where the DJ stands…", hint: "then press the spot", run: set("booth", "Press the spot where the DJ stands") },
    { label: "Set the middle of the room…", hint: "then press the spot", run: set("centre", "Press the middle of the room") },
    { label: "Set the way the DJ faces…", hint: "then press towards the crowd", run: set("front", "Press a spot in front of the DJ, towards the crowd") },
    (orient().set || []).length ? { label: "Back to what the desk works out", run: () => run("venue_orient", { clear: "all" }, { toast: true }) } : null,
  ].filter(Boolean));
}

// ------------------------------------------------------------ the block
let block = null, parts = null;
const seg = (label, list, pick) => h("span.seg", { role: "group", "aria-label": label },
  ...list.map(([k, words, title]) => h("button", { type: "button", dataset: { k }, title, onclick: () => pick(k) }, words)));

function make() {
  const ways = seg("How to point them", [["room", "In the room", "Press a spot on your room and the lights point there"], ["hand", "Pan and tilt", "By each light's own pan and tilt"]],
    (k) => { way = k; keep("aimWay", k); sync(); });
  const views = seg("Where the room is seen from", VIEWS, (k) => { view = k; keep("aimView", k); sync(); retake(); });
  const stop = h("button.btn.aim-follow.on", { title: "Stop following the pointer on the 3D view", onclick: () => setFollow(false) }, icon("hand"), "Following the 3D view", icon("clear"));
  const more = h("button.btn.ghost.aim-more", { title: "Follow me on the 3D view; where the DJ and the middle of the room are", "aria-label": "More for the room", onclick: (e) => roomMenu(e.currentTarget) }, "⋯");
  const arrows = h("div.aim-spotpad", { role: "group", "aria-label": "Move the spot a little" },
    ...[["left", "prev", -1, 0], ["away from you", "up", 0, -1], ["towards you", "caret", 0, 1], ["right", "next", 1, 0]].map(([w, ic, x, y]) =>
      h("button.btn", { type: "button", title: `Move where they point a little ${w} (the arrow keys too)`, "aria-label": `The spot ${w}`, onclick: () => { if (movers().length) nudgeRoom(x, y); else none(); } }, icon(ic))));
  // nothing to point yet: said on the room itself
  const empty = h("div.aim-none", h("b"), h("span"), h("button.btn.primary", { type: "button", onclick: () => import("./dialogs.js").then((m) => m.openAddDialog()) }, "Add lights…"));
  const roomBox = h("div.aim-room", room(), arrows, empty);
  const act = (words, ic, name, params, title) => h("button.btn", { type: "button", title, onclick: () => run(name, params, { toast: true }) }, icon(ic), words);
  const hand = h("div.aim-hand", handPad(), h("div.ph-foot", axisRows({ ids: true }), h("div.ph-acts",
    act("Centre", "centre", "set_position", { pan: 128, tilt: 128, unit: "255" }, "Pan and tilt to the middle of their travel"),
    act("Flip", "flip", "flip", {}, "The same spot, reached from the other end of the travel (pan half a turn, tilt the other way)"),
    act("Mirror", "mirror", "mirror_pan", {}, "Pan reversed about the middle: left becomes right"))));
  const note = h("p.muted.small.aim-only");
  const fans = h("div.aim-fan", h("span.k", "Heads"), seg("The heads of one light", [["0", "Together", "Every head on the spot (they sit side by side on the bar). Or pick heads in the title row to move them alone"],
    ["0.8", "Spread out", "Each head at a spot of its own, 0.8 m apart along the throw"], ["2", "Spread wide", "Each head at a spot of its own, 2 m apart along the throw"]], (k) => { fan = +k; sync(); }));
  parts = { ways, views, stop, more, roomBox, hand, note, fans, arrows, empty };
  block = h("div.aim-left", h("div.aim-head", ways, h("span.sp"), stop, views, more), note, roomBox, hand, fans);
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
  parts.views.hidden = parts.more.hidden = parts.roomBox.hidden = !on;
  parts.stop.hidden = !following;
  parts.hand.hidden = on;
  parts.fans.hidden = !on || !multiHead();
  parts.roomBox.classList.toggle("setting", !!setting);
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
