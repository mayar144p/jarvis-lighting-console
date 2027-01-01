// The light you clicked in the 3D: program it right there.  A small card
// with its name, address, level, colour and where it points; its beam has a
// ring to drag in the picture itself (stage.js _drawAim), a colour can be
// dragged off the card onto any light, and Save keeps the result as a cue or
// a button.  Several selected: the same for all of them, and Arrange - where
// they hang, in a line, evenly spaced or mirrored.
import { state, on, patch } from "../core/store.js";
import { run, select } from "../core/actions.js";
import { $, h, menu, pressNow, throttle, toast } from "../core/ui.js";
import { typeIcon } from "../lights/fixtures.js";
import { aimPic, arrangeItems } from "../room/arrange.js";
import { choice } from "../core/menuparts.js";

const addr = (hd) => `${hd.universe}.${String(hd.address).padStart(3, "0")}`;
const keyOf = (heads) => heads.map((x) => [x.head_no, x.name, x.model, x.universe, x.address].join()).join("|");

const isLight = (x) => !["sfx", "laser"].includes((x.body || {}).class);

/** Where the picked lights are: each line one move, Undo takes it back. */
function arrangeMenu(anchor, heads) {
  const go = (action) => (axis) => run(action, { heads, axis }, { toast: true });
  menu(anchor, arrangeItems({ n: heads.length, row: go("align"), even: go("distribute"), flip: go("mirror") }));
}

// (the colours asked for most; Any colour… has the rest)
const COLOURS = [["Red", "#ff2a1f"], ["Orange", "#ff7a00"], ["Amber", "#ffb000"], ["Yellow", "#ffe600"], ["Green", "#1aff4a"], ["Cyan", "#00e5ff"],
  ["Blue", "#1f4bff"], ["Purple", "#8f00ff"], ["Magenta", "#ff00d4"], ["Pink", "#ff5fa2"], ["Warm white", "#ffd9a8"], ["White", "#ffffff"]];
const RAINBOW = `conic-gradient(from 90deg, ${[0, 3, 4, 5, 6, 8, 0].map((i) => COLOURS[i][1]).join(", ")})`;
const TINTS = new Set(["red", "green", "blue", "cyan", "magenta", "yellow", "wheel", "colour", "white", "amber", "ww", "cw", "warm_white", "cool_white"]);
const has = (x, roles) => (x.map || []).some((r) => roles.has(r));
const moves = (x) => has(x, new Set(["pan", "tilt"]));

let drawn = "";
let fader = null, level = null, dots = [];
let stage = null;
let holdLevel = 0;                     // while the level is dragged, the picture doesn't move it

const cellsNow = () => (state.cells && state.cells.length ? { cell: [...state.cells] } : {});
const sendLevel = throttle((v) => run("set_intensity", { level: v }), 60);
const sendColour = throttle((hex) => run("set_colour", { hex, ...cellsNow() }), 70);

// the rings: what is dragged goes out about fifteen times a second, the last
// place always
const sendAim = throttle((points) => run("aim_at", { points }, { silentError: true }), 65);
/** A ring dragged in the 3D (stage.js): {light: [x, y, z]}. */
export async function aimPoints(points, final) {
  if (!final) { sendAim(points); return; }
  // (after any drag still on its way out)
  await new Promise((r) => setTimeout(r, 70));
  const r = await run("aim_at", { points });
  if (r && r.clamped && r.clamped.length) {
    toast(r.clamped.length === 1 && Object.keys(points).length === 1 ? "It can't reach that far: it points as close as it can"
      : `${r.clamped.length} can't reach that far: they point as close as they can`, "", 4000);
  }
}

/** A colour taken off the card: a tap puts it on the selected lights, a drag
 *  onto any light in the picture puts it on that one. */
function colourKey(name, hex) {
  const b = h("button.lc-c", { type: "button", title: `${name} - or drag it onto any light`, "aria-label": name, dataset: { hex }, style: { background: hex } });
  let d = null;
  const over = (ev) => (stage && document.elementFromPoint(ev.clientX, ev.clientY) === stage.renderer.domElement ? stage.headAt(ev.clientX, ev.clientY) : null);
  const drop = () => { if (d && d.chip) d.chip.remove(); if (stage) stage.setHover(null); d = null; };
  b.addEventListener("pointerdown", (ev) => {
    if (ev.button !== 0) return;
    d = { x: ev.clientX, y: ev.clientY, chip: null };
    try { b.setPointerCapture(ev.pointerId); } catch (e) { /* old browsers */ }
  });
  b.addEventListener("pointermove", (ev) => {
    if (!d) return;
    if (!d.chip) {
      if (Math.hypot(ev.clientX - d.x, ev.clientY - d.y) < 8) return;
      d.chip = h("div.lc-drop", { "aria-hidden": "true" }, h("i", { style: { background: hex } }), h("span"));
      document.body.append(d.chip);
    }
    const n = over(ev);
    if (stage) stage.setHover(n);
    const x = n ? patch().find((p) => p.head_no === n) : null;
    d.chip.lastChild.textContent = x ? x.name || `Light ${n}` : "";
    d.chip.classList.toggle("on", !!x);
    d.chip.style.transform = `translate(${ev.clientX}px, ${ev.clientY}px)`;
  });
  b.addEventListener("pointerup", (ev) => {
    if (!d) return;
    const dragged = !!d.chip, n = dragged ? over(ev) : null;
    drop();
    if (n) run("set_colour", { hex, heads: [n] }, { toast: true });
    else if (!dragged) sendColour(hex);
  });
  b.addEventListener("pointercancel", drop);
  b.addEventListener("click", (ev) => { if (!ev.detail) sendColour(hex); });      // (the keyboard)
  return b;
}

/** Aim: the places the room has, and the shapes the lights can make. */
function aimMenu(anchor, count) {
  const spots = (state.snap && state.snap.move_spots) || [];
  const lights = lit().filter(moves), room = ((state.snap || {}).venue || {}).room || {}, by = Object.fromEntries(spots.map((x) => [x.key, x]));
  const each = [...lights].sort((a, b) => (+a.x || 0) - (+b.x || 0)), pic = (to) => aimPic(room, each.map((l, i) => [+l.x || 0, +l.z || 0, ...to(each.length > 1 ? i / (each.length - 1) : 0.5)]));
  const go = (k) => run("aim_spot", k[0] === ":" ? { formation: k.slice(1) } : { spot: k }, { toast: true });
  // (as the desk lays them out: app/engine/move.py aim_spot)
  const shapes = count > 1 && by.floor && by.left && by.right ? [[":fan", "Spread out", "Fanned across the dance floor", (t) => by.left.x + (by.right.x - by.left.x) * t],
    [":cross", "Cross", "The left lights to the right side, the right lights to the left", (t) => (t < 0.5 ? by.right.x : by.left.x)], [":split", "Split", "Half to each side", (t) => (t < 0.5 ? by.left.x : by.right.x)]] : [];
  menu(anchor, spots.length ? [
    choice("Point at", spots.map((x) => [x.key, x.label, pic(() => [x.x, x.z])]), null, go, { cols: 3, keep: false }),
    shapes.length ? choice("Across the dance floor", shapes.map(([k, name, title, x]) => [k, name, pic((t) => [x(t), by.floor.z]), title]), null, go, { cols: 3, keep: false }) : null,
  ] : [{ icon: "plot", label: "No places in this room yet", hint: "draw a dance floor in Arrange", disabled: true, run: () => {} }]);
}

/** All of them to the middle of where they point now. */
function together(heads) {
  if (!stage) return;
  const at = heads.filter(moves).map((x) => stage.fixtures.get(x.head_no)).filter(Boolean).map((i) => stage.landing(i)).filter(Boolean).map((l) => l.at);
  if (!at.length) return;
  const mid = (k) => at.reduce((a, p) => a + p[k], 0) / at.length;
  run("aim_at", { x: +mid("x").toFixed(2), y: +mid("y").toFixed(2), z: +mid("z").toFixed(2) }, { toast: true });
}

const lit = () => {
  const set = new Set((state.snap && state.snap.selected) || []);
  return patch().filter((x) => set.has(x.head_no));
};

/** The level and the colour, as the 3D shows them (often: only what changed). */
function paintLevel(heads = lit()) {
  if (!level || !heads.length) return;
  // (a hazer or a laser among them has no level of its own to show; a light
  // that is out is simply not in the looks)
  const lights = heads.filter(isLight);
  const rows = lights.map((x) => (state.looks || {})[x.head_no]);
  const pct = rows.map((r) => Math.round(((r && r.a) || 0) * 100));
  const lo = lights.length ? Math.min(...pct) : 0, hi = lights.length ? Math.max(...pct) : 0;
  if (performance.now() > holdLevel) {
    const text = !lights.length ? "no level" : lo === hi ? `${lo}%` : `${lo} - ${hi}%`;
    if (level.textContent !== text) level.textContent = text;
    if (+fader.value !== hi) fader.value = hi;
    fader.style.setProperty("--v", `${hi}%`);
  }
  // each light's colour as it is, one dot a light (up to eight)
  dots.forEach((el, i) => {
    const r = rows[i], hex = r && r.a > 0 && r.hex ? r.hex : "";
    if (el.dataset.c !== hex) { el.dataset.c = hex; el.style.background = hex; }
  });
}

function draw() {
  const box = $("#light-card");
  if (!box) return;
  const heads = lit();
  const cells = heads.length === 1 && state.cells && state.cells.length ? [...state.cells] : [];
  const sig = keyOf(heads) + "/" + cells.join();
  if (sig === drawn) { paintLevel(heads); return; }
  drawn = sig;
  box.hidden = !heads.length;
  if (!heads.length) { box.replaceChildren(); level = null; return; }
  const one = heads.length === 1 ? heads[0] : null;
  box.classList.toggle("many", !one);
  const lights = heads.filter(isLight), movers = heads.filter(moves), tints = lights.filter((x) => has(x, TINTS));
  dots = lights.slice(0, 8).map(() => h("i.lc-dot"));
  level = h("b.lc-level", "0%");
  fader = h("input.lc-fader", { type: "range", min: 0, max: 100, step: 1, value: 0, disabled: !lights.length, "aria-label": "Level" });
  fader.addEventListener("input", () => {
    holdLevel = performance.now() + 600;
    level.textContent = `${fader.value}%`;
    fader.style.setProperty("--v", `${fader.value}%`);
    sendLevel(+fader.value);
  });
  const any = h("input", { type: "color", value: "#ffffff", "aria-label": "Any colour" });
  any.addEventListener("input", () => sendColour(any.value));
  const key = (label, title, fn) => pressNow(h("button.btn", { type: "button", title, disabled: !heads.some(isLight) }, label), fn);
  const where = one ? `${addr(one)} · ${(one.body && one.body.label) || one.model || one.kind}` : `Lights ${heads.slice(0, 8).map((x) => x.head_no).join(", ")}${heads.length > 8 ? "…" : ""}`;
  box.replaceChildren(
    h("div.lc-head", one ? typeIcon(one.body, one.head_no) : null,
      h("div.lc-name", h("b", one ? one.name || one.model : `${heads.length} lights`),
        h("span", { title: one ? `Light ${one.head_no}, universe and address ${addr(one)}` : "" }, one ? `#${one.head_no} · ${where}` : where)),
      h("button.icon-x", { type: "button", "aria-label": "Let go of the selection", title: "Let go of the selection", onclick: () => select([]) }, "×")),
    cells.length ? h("p.lc-cells", `Head${cells.length > 1 ? "s" : ""} ${cells.join(", ")} picked: colour goes to ${cells.length > 1 ? "them" : "it"} only. Click it again for the whole light.`) : null,
    h("div.lc-row", dots.length ? h("span.lc-dots", { "aria-hidden": "true" }, ...dots) : null, fader, level),
    h("div.lc-keys",
      key("Full", "Level to 100%", () => run("set_intensity", { level: 100 })),
      key("Out", "Level to 0%", () => run("set_intensity", { level: 0 })),
      key("Locate", "Open white at full, so you can see which one it is", () => run("locate"))),
    tints.length ? h("div.lc-cols", ...COLOURS.map(([n, hex]) => colourKey(n, hex)), h("label.lc-any", { title: "Any colour…", style: { background: RAINBOW } }, any)) : null,
    movers.length ? h("div.lc-aim", h("span", { title: "Where its beam lands is a ring in the picture: drag it and the light follows" }, "Drag ", h("i.lc-ring", { "aria-hidden": "true" }), movers.length > 1 ? "" : " to aim it"),
      movers.length > 1 ? h("button.btn", { type: "button", title: "All of them to one spot: the middle of where they point now (Shift while you drag a ring does the same)", onclick: () => together(movers) }, "To one spot") : null,
      h("button.btn", { type: "button", "aria-haspopup": "menu", title: "The dance floor, the DJ, the bar… and the shapes lights make together", onclick: (e) => aimMenu(e.currentTarget, movers.length) }, "Aim at ▾")) : null,
    h("div.lc-foot",
      one ? null : h("button.btn.ghost", { type: "button", "aria-haspopup": "menu", title: "In a line, evenly spaced or mirrored, in the room", onclick: (e) => arrangeMenu(e.currentTarget, heads.map((x) => x.head_no)) }, "Arrange ▾"),
      h("button.btn.ghost", { type: "button", title: "Let the programmer go: the lights go back to the cues and buttons", onclick: () => run("clear_programmer") }, "Clear"),
      h("button.btn", { type: "button", "aria-haspopup": "menu", title: "Keep this as a cue, a button, a look…", onclick: (e) => { const b = e.currentTarget; import("../program/programmer.js").then((m) => m.saveMenu(b)); } }, "Save ▾")));
  paintLevel(heads);
}

export function initLightCard(st) {
  stage = st;
  on("snapshot", draw);
  on("selection", draw);
  on("cells", () => setTimeout(draw));
  on("looks", () => paintLevel());
  draw();
}
