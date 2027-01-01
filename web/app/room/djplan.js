// Where the DJ is: the room from above with what really stands in it.  The
// DJ is dragged (near a wall the booth turns its back to it, in a corner it
// looks out of it), turned by the handle in front, and so is the middle of
// the floor.  The desk moves everything that goes by them: the maps, "left"
// and "right", the DJ's zone, and the lights that point at the DJ.
import { on, state } from "../core/store.js";
import { run } from "../core/actions.js";
import { h } from "../core/ui.js";
import { sheet } from "./arrangepanel.js";
import { contents, svg as s } from "./roomboard.js";
import { outlineOf } from "/js/stage/venue.js";
import { crowdWay, facing, reach, toWall } from "/js/djway.js";

const RAD = Math.PI / 180;
const venue = () => (state.snap && state.snap.venue) || {};
const boothOf = (v) => (v.objects || []).find((o) => o.kind === "dj_booth") || null;
/** The walls; a room with no size yet gets a stand-in. */
const wallsOf = (v) => outlineOf(v.room && v.room.width ? v : { room: { width: 16, depth: 20, back: -1 } });
const boxOf = (pts) => { const xs = pts.map((p) => p[0]), zs = pts.map((p) => p[1]); return { x0: Math.min(...xs), x1: Math.max(...xs), z0: Math.min(...zs), z1: Math.max(...zs) }; };
const near = (a, b) => Math.abs(((a - b + 540) % 360) - 180);
const turnOf = (front) => Math.atan2(-Math.sin(front * RAD), Math.cos(front * RAD)) / RAD;       // the way faced -> how it is turned, and back
const frontOf = (rot) => { const [x, z] = facing(rot); return (Math.atan2(x, z) / RAD + 360) % 360; };

/** The booth and what goes with it (the desk's own: app/room/djplace.py unit). */
function unitOf(v, one) {
  const all = v.objects || [];
  if (one.group) return all.filter((o) => o.group === one.group);
  return all.filter((o) => {
    if (o === one) return true;
    if (o.group) return false;
    const far = Math.hypot(o.x - one.x, o.z - one.z);
    return (o.kind === "mark" && far < 1.6 && ["dj", ""].includes(String(o.name || "").trim().toLowerCase()))
      || (o.kind === "riser" && far < 1 && Math.max(o.w, o.d) <= 7 && Math.abs((o.y || 0) + o.h - (one.y || 0)) < 0.05);
  });
}

// ------------------------------------------------- a place, by its picture
const PLACES = [["back-left", "Back left corner"], ["back", "Back wall"], ["back-right", "Back right corner"], ["left", "Left wall"], ["middle", "In the middle"], ["right", "Right wall"],
  ["front-left", "Front left corner"], ["front", "Front wall, at the audience end"], ["front-right", "Front right corner"]];
const TURN = { "back-left": -45, back: 0, "back-right": 45, left: -90, middle: 0, right: 90, "front-left": -135, front: 180, "front-right": 135 };
/** Which of the nine the DJ is at now ("" somewhere else). */
function placeNow(at) {
  if (!at) return "";
  const R = boxOf(wallsOf(venue())), k = (f) => (f < 0.38 ? 0 : f > 0.62 ? 2 : 1);
  const [name] = PLACES[k((at.z - R.z0) / (R.z1 - R.z0)) * 3 + k((at.x - R.x0) / (R.x1 - R.x0))];
  return near(at.rot || 0, TURN[name]) < 20 ? name : "";
}
/** The booth with the DJ behind it against its wall, and what the DJ looks at. */
function placePic(k) {
  const ud = k.startsWith("back") ? -1 : k.startsWith("front") ? 1 : 0, lr = k.endsWith("left") ? -1 : k.endsWith("right") ? 1 : 0, c = ud && lr ? 16 : 0;
  return s("svg", { viewBox: "-42 -26 84 52", "aria-hidden": "true" },
    s("g", { transform: `translate(${lr * (c ? 42 - c : 29)} ${ud * (c ? 26 - c : 13)}) rotate(${TURN[k]})` },
      s("path", { class: "see", d: "M-9 3L-20 24H20L9 3Z" }),
      s("path", { d: "M-10 -2.5a1.500 1.500 0 0 1 1.500-1.500h17a1.500 1.500 0 0 1 1.500 1.500v4a1.500 1.500 0 0 1-1.500 1.500h-17a1.500 1.500 0 0 1-1.500-1.500z M-2.800 -8a2.800 2.800 0 1 0 5.600 0a2.800 2.800 0 1 0-5.600 0" })));
}
function placeGrid(at, go) {
  const now = placeNow(at);
  return h("div.dj-at", { role: "group", "aria-label": "Where the DJ stands" }, ...PLACES.map(([k, label]) => h("button" + (k === now ? ".on" : ""), {
    type: "button", title: `${label}. The lights that point at the DJ go along`, "aria-label": label, "aria-pressed": String(k === now), onclick: () => go(k) }, placePic(k))));
}
/** In Arrange, with the booth picked: the nine places. */
export function djWhere() {
  return h("div.vi-field", h("span", "Where the DJ stands"),
    placeGrid(boothOf(venue()), (k) => run("dj_place", { at: k }, { toast: true })),
    h("p.muted.small", "Or drag it: near a wall it turns its back to it, in a corner it looks out of it. Hold Alt to put it down exactly as it is."));
}

// ------------------------------------------------------------- the window
export function openWhereDj() {
  const pic = s("svg", { class: "rb-svg dw-svg", role: "img", "aria-label": "The room from above: drag the DJ, the handle in front of the DJ, or the middle" });
  const board = h("div.rb.dw-board", pic), side = h("div.dw-side"), said = h("div.dw-said", { role: "status" });
  let k = 0.04, drag = null, shown = null, moved = null, sending = false, open = true;

  /** Where the DJ is, how it is turned, and the middle of the floor. */
  const now = () => {
    const v = venue(), one = boothOf(v), o = (state.snap && state.snap.venue_orient) || null, b = boxOf(wallsOf(v));
    const mid = o ? { x: o.centre[0], z: o.centre[1] } : { x: (b.x0 + b.x1) / 2, z: (b.z0 + b.z1) / 2 };
    if (one) return { x: one.x, z: one.z, rot: turnOf(o ? o.front : frontOf(one.rot || 0)), mid };
    return { x: o ? o.booth[0] : mid.x, z: o ? o.booth[2] : b.z0 + 1.5, rot: turnOf(o ? o.front : 0), mid };
  };

  // ------------------------------------------------------------ the picture
  function lay() {
    const v = venue(), walls = wallsOf(v), b = boxOf(walls), W = b.x1 - b.x0, D = b.z1 - b.z0;
    const box = board.getBoundingClientRect(), pw = Math.max(200, box.width), ph = Math.max(200, box.height), px = 40;
    k = Math.max(W / (pw - px * 2), D / (ph - px * 2));
    pic.setAttribute("viewBox", `${(b.x0 + b.x1) / 2 - (pw * k) / 2} ${(b.z0 + b.z1) / 2 - (ph * k) / 2} ${pw * k} ${ph * k}`);
    const one = boothOf(v), unit = one ? unitOf(v, one) : [], at = shown || now();
    const lights = (state.snap && state.snap.patch || []).filter((x) => typeof x.x === "number").map((x) => ({ x: x.x, z: x.z }));
    const line = walls.map((p) => p.join(",")).join(" ");
    const rest = contents({ ...v, objects: (v.objects || []).filter((o) => !unit.includes(o)) }, lights, k);
    for (const t of rest.querySelectorAll(".rb-name")) if (t.textContent === "Dance floor") t.remove();      // (its middle has a name of its own here)
    // what goes along with the DJ is drawn where it is being put
    const things = s("g", one ? { transform: `translate(${at.x} ${at.z}) rotate(${at.rot - (one.rot || 0)}) translate(${-one.x} ${-one.z})` } : {},
      one ? contents({ objects: unit }, [], k) : null);
    const [fx, fz] = facing(at.rot), out = (one ? one.d / 2 : 0.4) + 46 * k, knob = [at.x + fx * out, at.z + fz * out];
    const cone = s("path", { class: "dw-see", transform: `translate(${at.x} ${at.z}) rotate(${at.rot})`, d: `M${-(one ? one.w : 1) * 0.4} 0L${-W} ${W * 2.2}H${W}L${(one ? one.w : 1) * 0.4} 0Z` });
    const id = "dw-in";
    pic.replaceChildren(
      s("defs", {}, s("clipPath", { id }, s("polygon", { points: line })),
        s("radialGradient", { id: "dw-fade", gradientUnits: "userSpaceOnUse", cx: 0, cy: 0, r: Math.max(W, D) * 0.62 },
          s("stop", { offset: 0, class: "dw-see0" }), s("stop", { offset: 1, class: "dw-see1" }))),
      s("polygon", { points: line, class: "rb-room" }),
      s("g", { "clip-path": `url(#${id})` }, cone),
      rest,
      s("polygon", { points: line, class: "rb-wall" }), things, words(b, at),
      grip("mid", at.mid, "Middle of the floor", s("path", { class: "dw-x", d: `M${-9 * k} 0H${9 * k}M0 ${-9 * k}V${9 * k}` })),
      s("line", { x1: at.x + fx * (one ? one.d / 2 : 0.4), y1: at.z + fz * (one ? one.d / 2 : 0.4), x2: knob[0], y2: knob[1], class: "dw-arm" }),
      grip("turn", { x: knob[0], z: knob[1] }, "", s("path", { class: "dw-x", transform: `rotate(${at.rot})`, d: `M${-4 * k} ${-1.5 * k}L0 ${3 * k}L${4 * k} ${-1.5 * k}` })),
      grip("dj", at, "DJ", one ? null : s("circle", { r: 5 * k, class: "rb-dj" }), one));
  }
  /** Something to take hold of, as big as a finger however large the room. */
  function grip(what, at, name, mark, one = null) {
    const on = drag && drag.what === what, r = (what === "turn" ? 9 : what === "mid" ? 13 : 12) * k;
    const g = s("g", { class: `dw-grip ${what}${on ? " on" : ""}`, "data-g": what, transform: `translate(${at.x} ${at.z})` },
      one ? s("rect", { class: "dw-hit", x: -one.w / 2 - 8 * k, y: -one.d / 2 - 0.7, width: one.w + 16 * k, height: one.d + 0.7 + 8 * k, rx: 6 * k, transform: `rotate(${at.rot})` }) : s("circle", { class: "dw-hit", r: Math.max(r, 20 * k) }),
      one ? null : s("circle", { class: "dw-ring", r }), mark);
    if (name) {
      // (the name stands behind the DJ, or under the middle, and stays inside the picture)
      const [fx, fz] = what === "dj" ? facing(at.rot) : [0, -1], far = what === "dj" ? (one ? one.d / 2 + 0.55 : 0.2) + 16 * k : 26 * k;
      g.append(s("text", { class: "dw-name", x: -fx * far, y: -fz * far + 4.5 * k, "font-size": 13 * k }, name));
    }
    return g;
  }
  /** The ends and sides by the names the 3D's floor has. */
  function words(b, at) {
    const g = s("g", { class: "dw-words" }), [dx, dz] = crowdWay(frontOf(at.rot)), cx = (b.x0 + b.x1) / 2, cz = (b.z0 + b.z1) / 2;
    const name = (x, z) => (x * dx + z * dz > 0.5 ? "Audience end" : x * dx + z * dz < -0.5 ? "DJ end" : z * dx - x * dz > 0 ? "Left" : "Right");
    for (const [x, z, px, pz, turn] of [[0, -1, cx, b.z0 - 20 * k, 0], [0, 1, cx, b.z1 + 20 * k, 0], [-1, 0, b.x0 - 20 * k, cz, -90], [1, 0, b.x1 + 20 * k, cz, 90]]) {
      g.append(s("text", { "font-size": 12.5 * k, transform: `translate(${px} ${pz}) rotate(${turn})`, y: 4.5 * k }, name(x, z)));
    }
    return g;
  }

  // ------------------------------------------------------------ taking hold
  const point = (e) => { const p = new DOMPoint(e.clientX, e.clientY).matrixTransform(pic.getScreenCTM().inverse()); return [p.x, p.y]; };
  const inside = (x, z) => { const b = boxOf(wallsOf(venue())); return [Math.min(b.x1, Math.max(b.x0, x)), Math.min(b.z1, Math.max(b.z0, z))]; };
  /** The DJ put down at x, z: turned to the wall beside it, unless Alt is held. */
  const settle = (x, z, rot, free = false) => {
    const v = venue(), one = boothOf(v) || { x: 0, z: 0, w: 2, d: 0.8, rot: 0, kind: "dj_booth" }, set = boothOf(v) ? unitOf(v, one) : [one];
    const to = free ? null : toWall(wallsOf(v), reach(set, one, set.some((o) => o.kind === "riser") ? 0 : 0.8), x, z, { corners: true });
    return to || { x, z, rot };
  };
  pic.addEventListener("pointerdown", (e) => {
    if (e.button || drag) return;
    const g = e.target.closest("[data-g]"), [x, z] = point(e), at = now();
    if (sending) return;
    e.preventDefault();
    pic.setPointerCapture(e.pointerId);
    const what = g ? g.dataset.g : "tap";
    drag = { what, id: e.pointerId, from: [x, z], off: what === "mid" ? [at.mid.x - x, at.mid.z - z] : [at.x - x, at.z - z], start: at, far: false };
    if (what !== "tap") { shown = at; lay(); }
  });
  pic.addEventListener("pointermove", (e) => {
    if (!drag || e.pointerId !== drag.id) return;
    const [x, z] = point(e), at = drag.start;
    if (!drag.far && Math.hypot(x - drag.from[0], z - drag.from[1]) < 4 * k) return;
    drag.far = true;
    if (drag.what === "mid") { const [mx, mz] = inside(x + drag.off[0], z + drag.off[1]); shown = { ...at, mid: { x: mx, z: mz } }; }
    else if (drag.what === "dj") shown = { ...at, ...settle(...inside(x + drag.off[0], z + drag.off[1]), at.rot, e.altKey) };
    else if (drag.what === "turn") {
      // straight and corner to corner hold a little; Alt turns it freely
      let rot = Math.atan2(-(x - at.x), z - at.z) / RAD;
      const five = Math.round(rot / 45) * 45;
      rot = e.altKey ? rot : near(rot, five) < 5 ? five : Math.round(rot);
      shown = { ...at, rot };
    } else return;
    lay();
  });
  const drop = (e) => {
    if (!drag || e.pointerId !== drag.id) return;
    const d = drag, to = shown;
    drag = null;
    if (e.type === "pointercancel" || !d.far) {
      shown = null;
      // a tap on the empty floor: the DJ goes there
      if (d.what === "tap" && e.type === "pointerup" && !d.far) { const [x, z] = inside(...d.from); put({ ...d.start, ...settle(x, z, d.start.rot, e.altKey) }, "dj"); } else lay();
      return;
    }
    if (d.what !== "tap") put(to, d.what); else { shown = null; lay(); }
  };
  pic.addEventListener("pointerup", drop);
  pic.addEventListener("pointercancel", drop);

  const send = async (action, params) => {
    sending = true;
    const r = await run(action, params, { silentError: true });
    sending = false;
    if (!open) return r;
    shown = null;
    moved = r.ok ? { text: tell(r), undo: action !== "undo" } : { text: r.error || "The desk didn't answer", bad: true };
    paint();
    return r;
  };
  const tell = (r) => { const t = String(r.summary || "").replace("light(s)", "lights").replace(/\b1 lights( that pointed at \S+(?: DJ)?) point/, "1 light$1 points").replace("place(s)", "places").replace(/\b1 saved places/, "1 saved place"); return t ? `${t[0].toUpperCase()}${t.slice(1)}.` : ""; };
  function put(to, what) {
    shown = to; lay();
    if (what === "mid") return send("venue_orient", { centre: [+to.mid.x.toFixed(2), +to.mid.z.toFixed(2)] });
    if (what === "turn") return send("venue_orient", { front: +frontOf(to.rot).toFixed(1) });
    return send("venue_orient", { booth: [+to.x.toFixed(3), +to.z.toFixed(3)], front: +frontOf(to.rot).toFixed(1) });
  }
  /** One of the nine places: the desk's own, or worked out here while no booth stands yet. */
  function place(key) {
    if (boothOf(venue())) return send("dj_place", { at: key });
    const b = boxOf(wallsOf(venue())), f = (lo, hi, a, z) => (a ? lo + 0.05 : z ? hi - 0.05 : (lo + hi) / 2);
    const x = f(b.x0, b.x1, key.endsWith("left"), key.endsWith("right")), z = f(b.z0, b.z1, key.startsWith("back"), key.startsWith("front"));
    return put({ ...now(), ...settle(x, z, TURN[key], key === "middle") }, "dj");
  }

  // ----------------------------------------------------------- beside it
  function aside() {
    const v = venue(), one = boothOf(v), at = now(), set = (v.orient && Object.keys(v.orient).length) || 0;
    const turn = (by) => put({ ...at, rot: at.rot + by }, "turn");
    side.replaceChildren(
      h("p", "Drag the DJ to where they stand, and the handle in front to where they look."),
      h("section", h("h3", "Or pick a place"), placeGrid(at, place),
        h("div.dw-turn", h("button.btn.small", { type: "button", title: "Turn the DJ 15° to their left", onclick: () => turn(-15) }, "Turn left"),
          h("button.btn.small", { type: "button", title: "Turn the DJ 15° to their right", onclick: () => turn(15) }, "Turn right"))),
      one ? null : h("section", h("h3", "No booth in the room yet"), h("button.btn", { type: "button", onclick: () => send("venue_add", { item: { kind: "dj_booth", x: +at.x.toFixed(3), z: +at.z.toFixed(3), rot: +at.rot.toFixed(1), w: 2.5, d: 0.9, h: 1.05 } }) }, "Put a DJ booth there")),
      h("section", h("h3", "What goes along"),
        h("p.muted", `The booth in the 3D, the maps, left and right, ${(v.zones || []).some((z) => z.kind === "dj") ? "the DJ's zone, " : ""}and every light that points at the DJ: in cues, looks, effects and buttons too.`)),
      set ? h("button.btn.small.ghost", { type: "button", title: "From the booth, the DJ's zone or the stage, and the dance floor", onclick: () => send("venue_orient", { clear: "all" }) }, one ? "Work out the middle for me" : "Work it out for me") : null,
      said);
    said.replaceChildren(...(moved && moved.text ? [h("span" + (moved.bad ? ".bad" : ""), moved.text), moved.undo ? h("button.btn.small", { type: "button", onclick: () => { moved = null; send("undo", {}); } }, "Undo") : null].filter(Boolean) : []));
  }
  const paint = () => { if (!drag) { lay(); aside(); } };

  const off = on("snapshot", () => { if (open && !drag && !sending) { const key = sig(); if (key !== seen) { seen = key; paint(); } } });
  const sig = () => JSON.stringify([venue().objects, venue().room, venue().zones, state.snap && state.snap.venue_orient]);
  let seen = "";
  const size = new ResizeObserver(() => lay());
  const close = sheet({
    title: "Where the DJ is", body: h("div.dw", board, side),
    foot: [h("span.grow"), h("button.btn.primary", { onclick: () => close() }, "Done")],
    onClose: () => { open = false; off(); size.disconnect(); },
  });
  size.observe(board);
  seen = sig();
  paint();
}
