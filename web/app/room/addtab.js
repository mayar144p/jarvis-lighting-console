// Arrange, Add: trusses, furniture and ready-made sets, found by name or dragged in.

import { run } from "../core/actions.js";
import { state } from "../core/store.js";
import { count, h } from "../core/ui.js";
import { rigShapes } from "./drawtab.js";
import { insertPod } from "./itemcard.js";
import { drawn as icon } from "./itemform.js";
import { editor, stage } from "./venuepanel.js";

const RIG_ADD = [
  ["truss", "Truss - horizontal", "A 6 m box truss, flown"],
  ["pole", "Pole - vertical", "A 3 m upright pipe to hang lights on"],
  ["pipe", "Pipe / bar - horizontal", "A 4 m pipe near the ceiling"],
  ["tower", "Tower - vertical truss", "A vertical truss tower on a base"],
  ["ladder", "Ladder", "A flat ladder truss"],
  ["stand", "Stand", "A tripod stand with a T-bar"],
  ["base", "Floor base", "A plate for a light on the floor"],
];

const OBJECT_ADD = [
  ["dj_booth", "DJ booth"], ["bar", "Bar"], ["speaker", "Speaker"], ["sub", "Sub"],
  ["pillar", "Pillar"], ["screen", "LED screen"], ["riser", "Riser"], ["table", "Table"],
  ["balcony", "Balcony"], ["wall", "Wall"], ["mark", "Performer mark"],
  ["drape", "Drape (pleated curtain)"], ["panels", "LED panels (a grid)"],
  "-",                                              // club furniture
  ["bar_curve", "Half-round bar"], ["high_table", "High table (poseur)"], ["half_table", "Half-round table"],
  ["couch", "VIP couch"], ["vip_booth", "VIP booth (curved, with its table)"], ["armchair", "Armchair"],
  ["stool", "Bar stool"], ["rope", "VIP rope and posts"], ["plant", "Plant"],
  "-",
  ["haze", "Haze area (thicker haze here)"],
  ["projector", "Projector (throws a video or picture)"],
];

export const CURVED = new Set(["bar_curve", "vip_booth", "half_table"]);

export const openZones = (at) => import("./zones.js").then((m) => m.openZones(at));

// a kind in the words of the library: "dj_booth" is a DJ booth
export const kindName = (k) => ([...RIG_ADD, ...OBJECT_ADD, ["door", "Door"]].find((x) => x[0] === k) || [0, String(k).replace(/_/g, " ").replace(/^./, (c) => c.toUpperCase())])[1].replace(/ [-(].*/, "");

export const inWords = (k) => kindName(k).replace(/^[A-Z](?=[a-z])/, (c) => c.toLowerCase());

// the engine's venue as soon as a snapshot brings it (the 3D rebuilds a
// moment later); the drawn one (an automatic room) when there is none yet
export const venue = () => {
  const v = state.snap && state.snap.venue;
  return (v && v.room && v.room.width ? v : null) || (stage && stage.built && stage.built.venue) || v || {};
};

export const r2 = (v) => Math.round(v * 100) / 100;

function where() {
  // new things appear in front of the stage, in the middle of the room
  const R = stage.room;
  return { x: R.cx || 0, z: Math.min(R.z1 - 1, (stage.stageFront || 0) + 2), h: R.h };
}

function defaults(kind) {
  const { x, z, h: H } = where();
  switch (kind) {
    case "truss": return { a: [x - 3, r2(H - 0.8), z], b: [x + 3, r2(H - 0.8), z] };
    case "pipe": return { a: [x - 2, r2(H - 0.3), z], b: [x + 2, r2(H - 0.3), z] };
    case "tower": case "ladder": return { a: [x, 0, z], b: [x, r2(Math.min(4, H - 0.5)), z] };
    case "stand": return { a: [x, 0, z], b: [x, 2.6, z] };
    case "pole": return { a: [x, 0, z], b: [x, r2(Math.min(3, H - 0.3)), z] };
    case "base": return { a: [x, 0, z], b: [x, 0, z] };
    case "dj_booth": return { x, z, w: 2.5, d: 0.9, h: 1.05 };
    case "bar": return { x, z, w: 6, d: 0.8, h: 1.1 };
    case "speaker": return { x, z, w: 0.7, d: 0.7, h: 1.6 };
    case "sub": return { x, z, w: 1.2, d: 0.9, h: 0.8 };
    case "pillar": return { x, z, w: 0.5, d: 0.5, h: H };
    case "screen": return { x, z: z - 1, w: 4, d: 0.12, h: 2.25, y: 1.2 };
    case "riser": return { x, z, w: 2, d: 2, h: 0.4 };
    case "table": return { x, z, w: 1.6, d: 1.6, h: 0.75 };
    case "balcony": return { x, z, w: 6, d: 2, h: 0.25, y: 3 };
    case "wall": return { x, z, w: 4, d: 0.15, h: Math.min(3, H) };
    case "mark": return { x, z: Math.max(0.5, (stage.stageFront || 2) - 1.5), w: 0.5, d: 0.5, h: 0.02, y: 0 };
    case "drape": return { x, z: z - 2, w: 8, d: 0.25, h: Math.min(6, H - 0.5), fold: 0.45, colour: "#6e7076" };
    case "panels": return { x, z: z - 2, w: 6, d: 0.1, h: 3, y: 1, tile: 0.5, gap: 0.5 };
    case "bar_curve": return { x, z: z + 3, w: 6, d: 0.8, h: 1.1, arc: 180 };
    case "high_table": return { x, z, w: 0.7, d: 0.7, h: 1.1 };
    case "half_table": return { x, z, w: 1.2, d: 0.6, h: 0.75, arc: 180 };
    case "couch": return { x, z, w: 2.2, d: 0.9, h: 0.8 };
    case "vip_booth": return { x, z, w: 2.6, d: 0.6, h: 0.95, arc: 180 };
    case "armchair": return { x, z, w: 0.9, d: 0.85, h: 0.8 };
    case "stool": return { x, z, w: 0.4, d: 0.4, h: 0.75 };
    case "rope": return { x, z, w: 5, d: 0.3, h: 1.0 };
    case "plant": return { x, z, w: 0.6, d: 0.6, h: 1.6 };
    case "haze": return { x, z, w: 4, d: 4, h: Math.min(3, H), density: 0.6 };
    // a projector at the back of the room, throwing onto the stage
    case "projector": return { x, z: r2(Math.max(z, stage.room.z1 - 2)), w: 0.5, d: 0.45, h: 0.22, y: r2(Math.min(3, H - 0.5)), rot: 180,
      content: "rig", lm: 10000, throw: 1.6, aspect: r2(16 / 9 * 1000) / 1000, tilt: 0 };
    default: return { x, z };
  }
}

async function addItem(kind, label, at) {
  // a pole is a pipe standing up: its two ends differ in height
  const item = { kind: kind === "pole" ? "pipe" : kind, name: (label || "").replace(/ - .*/, ""), ...defaults(kind) };
  if (at && item.a) {                                   // dropped there: its middle under the pointer
    const dx = at.x - (item.a[0] + item.b[0]) / 2, dz = at.z - (item.a[2] + item.b[2]) / 2;
    for (const e of [item.a, item.b]) { e[0] = r2(e[0] + dx); e[2] = r2(e[2] + dz); }
  } else if (at) Object.assign(item, at);
  const r = await run("venue_add", { item }, { toast: `${item.name || "It"} added` });
  if (r.ok && r.id) setTimeout(() => editor.select({ type: "item", id: r.id }), 250);
}

// ------------------------------------------------------------ sets
// A corner of the room in one go (app/room/roomsets.py): [key, name, what is in
// it, how much floor it takes]
export const SETS = [
  ["vip", "VIP corner", "couches, a table, a rope", 5.2, 4.2],
  ["couch", "Couch and table", "a small VIP spot", 2.4, 2.1],
  ["bar", "Bar with stools", "a 5 m bar, six stools", 5, 1.5],
  ["dj", "DJ booth and speakers", "a riser, the booth, speakers on subs", 6.6, 2.4],
];

async function addSet(kind, at) {
  const r = await run("venue_set", { kind, ...(at || {}) }, { toast: `${SETS.find((x) => x[0] === kind)[1]} added` });
  if (r.ok && r.id) setTimeout(() => editor.select({ type: "item", id: r.id }), 250);
}

// ------------------------------------------------------------ Add
// One library, searched by typing, each thing with its picture; the shapes
// of truss (the rigging library) under Shapes of truss
/** A tile of the library that can also be dragged into the room: its size
 *  shows on the floor under the pointer, and it is put where it is let go.
 *  (Pointer events, so a finger or a pen drags too.) */
function dragIn(el, it) {
  if (!it.size) return el;
  let dragged = false;
  el.addEventListener("click", (e) => { if (dragged) e.stopImmediatePropagation(); }, true);
  el.addEventListener("pointerdown", (ev) => {
    if (ev.button !== 0 || el.disabled) return;
    const dom = stage.renderer.domElement, from = [ev.clientX, ev.clientY];
    let tag = null, at = null;
    const move = (e) => {
      if (!tag) {
        if (Math.hypot(e.clientX - from[0], e.clientY - from[1]) < 8) return;
        // a finger going up or down scrolls the list; sideways takes the thing out
        if (e.pointerType === "touch" && Math.abs(e.clientY - from[1]) > Math.abs(e.clientX - from[0])) return stop();
        tag = h("div.lib-drag", (el.querySelector("b") || el.querySelector("span:last-child")).textContent);
        document.body.append(tag);
      }
      e.preventDefault();
      tag.style.left = `${e.clientX + 14}px`;
      tag.style.top = `${e.clientY + 14}px`;
      at = editor.showDrop(document.elementFromPoint(e.clientX, e.clientY) === dom ? e : null, ...it.size);
      tag.classList.toggle("on", !!at);
    };
    const stop = () => {
      window.removeEventListener("pointermove", move);
      window.removeEventListener("pointerup", up);
      window.removeEventListener("pointercancel", stop);
      editor.showDrop(null);
      if (tag) tag.remove();
    };
    const up = () => {
      const put = at, moved = !!tag;
      stop();
      if (!moved) return;                              // a tap: the click does it
      dragged = true;
      setTimeout(() => { dragged = false; }, 0);         // (a click that follows letting go is not a tap)
      if (put) it.run(put);
    };
    window.addEventListener("pointermove", move);
    window.addEventListener("pointerup", up);
    window.addEventListener("pointercancel", stop);
  });
  return el;
}

let findText = "";

export async function paintAdd(box) {
  const rig = RIG_ADD.map(([k, l, hint]) => ({ k, l, hint, run: (at) => addItem(k, l, at), size: [defaults(k).b[0] - defaults(k).a[0] || 0.6, 0.4] }));
  const split = OBJECT_ADD.reduce((a, x) => { if (x === "-") a.push([]); else a[a.length - 1].push({ k: x[0], l: x[1], run: (at) => addItem(x[0], x[1], at), size: [defaults(x[0]).w || 1, defaults(x[0]).d || 1] }); return a; }, [[]]);
  const st = { k: "stage", l: "Stage deck", hint: "8 × 4 m, 60 cm high", disabled: !!venue().stage,
    run: () => run("venue_stage", { x: 0, z: 0, width: 8, depth: 4, height: 0.6 }, { toast: true }).then((r) => { if (r.ok) setTimeout(() => editor.select({ type: "stage" }), 250); }) };
  const shapes = [
    { k: "ring", l: "Circle", run: () => rigShapes("circle") },
    { k: "arc", l: "Arc", run: () => rigShapes("arc") },
    { k: "spiral", l: "Spiral", run: () => rigShapes("spiral") },
    { k: "scurve", l: "S curve", run: () => rigShapes("scurve") },
    { k: "library", l: "Corner, frame, goal post", hint: "the rigging library: real pieces, sizes and trim", run: () => rigShapes("frame") },
  ];
  const special = split[2] || [];
  let pods = [];
  const find = h("input.lib-find", { type: "search", value: findText, placeholder: "Search: truss, bar, screen…", "aria-label": "Search the library" });
  const list = h("div.arr-lib");
  const draw = () => {
    findText = find.value;
    const q = findText.trim().toLowerCase();
    const groups = [["Rigging", rig], ["Shapes of truss", shapes], ["Your saved trusses, with their lights", pods], ["The room", [st, ...split[0]]], ["Club furniture", split[1] || []], ["Special", special]];
    const sets = SETS.filter(([, l, d]) => !q || `${l} ${d} set`.toLowerCase().includes(q));
    const cards = !sets.length ? [] : [h("div.lib-head", "Ready-made corners"), h("div.lib-sets", ...sets.map(([k, l, d, w, dp]) => dragIn(h("button.lib-set", { type: "button", dataset: { set: k }, onclick: () => addSet(k) },
      h("img", { src: `/img/rooms/set-${k}.webp`, alt: "", loading: "lazy", draggable: false }), h("span", h("b", l), h("em", d))), { size: [w, dp], run: (at) => addSet(k, at) })))];
    list.replaceChildren(...cards, ...groups.flatMap(([name, items]) => {
      const hit = items.filter((it) => !q || (it.l + " " + (it.hint || "") + " " + it.k).toLowerCase().includes(q));
      if (!hit.length) return [];
      return [h("div.lib-head", name), h("div.lib-grid", ...hit.map((it) => dragIn(h("button.lib-tile", {
        type: "button", disabled: it.disabled, title: it.disabled ? "There is one already: click it in the room" : it.hint || it.l, onclick: () => it.run(),
      }, icon(it.k), h("span", it.l.replace(/ [-(].*/, ""))), it)))];
    }));
    if (!list.children.length) list.append(h("p.muted.small", "Nothing by that name: try another word."));
  };
  find.addEventListener("input", draw);
  find.addEventListener("keydown", (e) => {
    if (e.key === "Enter") { const first = list.querySelector(".lib-set, .lib-tile:not([disabled])"); if (first) first.click(); }
  });
  draw();
  box.replaceChildren(h("p.muted.small", "Drag a thing to where it goes, or tap it: it is put in the room, picked, ready to move."), find, list);
  const got = await run("pod_list", {}, { silentError: true });
  pods = ((got && got.pods) || []).map((p) => ({ k: p.kind === "pipe" ? "pipe" : "truss", l: p.name, hint: `With ${count(p.lights, "light")}`, run: () => insertPod(p) }));
  if (pods.length && list.isConnected) draw();
}
