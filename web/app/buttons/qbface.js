// How a button looks: its picture, its sign, its name fitted to the tile, and the
// small pictures that play while it does.

import { state } from "../core/store.js";
import { $, $$, h } from "../core/ui.js";
import { stepSays } from "../play/steplist.js";
import { lookThumb, playThumb, rigThumb } from "../rig/rigthumb.js";
import { gridAt } from "./qbdrag.js";
import { CONTROL, FACE_OF, FX_TYPES, icon, ONE_SHOT, PATTERNS, TYPES } from "./qbkinds.js";
import { autoGroups, editing, groups, page, quick } from "./quickbuttons.js";
import { solidColour, solidTile } from "./solid.js";

// What a button does, played on its picture while it is on: a chase runs, a
// sweep moves (rigthumb.js).  Not for a plain flash or colour - nothing moves
// in those - nor for a tap that is over at once; and no more than a few at a
// time, so the desk stays quick.
const PLAYED = new Set(["preset", "fx", "move", "strobe", "custom"]);

export const playing = new Map();                // button's element -> the end of its picture

const PLAY_MOST = 6;

export const still = typeof matchMedia === "function" ? matchMedia("(prefers-reduced-motion: reduce)") : { matches: false };

export function playPictures() {
  for (const [el, end] of [...playing]) if (!el.isConnected || !el.classList.contains("on")) { clearTimeout(end.wait); if (end.stop) end.stop(); playing.delete(el); }
  if (editing || still.matches) return;
  for (const el of $$("#qb-grid .qbtn.on[data-id]")) {
    if (playing.size >= PLAY_MOST) return;
    const pic = el.querySelector(".qrig > .rig-thumb");
    if (!pic || playing.has(el) || !PLAYED.has(el.dataset.kind)) continue;
    const it = {};
    it.wait = setTimeout(() => { it.stop = playThumb(pic, { button: el.dataset.id }); }, 350);
    playing.set(el, it);
  }
}

// "PARs · odd · hold" - what a pad does, in its corner
export function targetText(t = {}) {
  let who = "All";
  if (t.group !== undefined) who = (groups().find((g) => g.n === t.group) || {}).name || `Group ${t.group}`;
  else if (t.auto) who = (autoGroups().find((g) => g.key === t.auto) || {}).name || t.auto;
  else if (t.type) who = ([...TYPES, ...FX_TYPES].find(([k]) => k === t.type) || [0, t.type])[1];
  else if (t.heads) who = `${t.heads.length} light${t.heads.length === 1 ? "" : "s"}`;
  if (t.pattern) who += ` · ${(PATTERNS.find(([k]) => k === t.pattern) || [0, t.pattern])[1]}`;
  return t.split ? `${who} · ${t.split}` : who;
}

export const pageName = (p) => ((quick().names || {})[p] || `Page ${p}`);

export function modeText(b) {
  if (b.kind === "page") return `→ ${pageName(b.to_page)}`;
  if (b.kind === "folder") return `▸ ${pageName(b.to_page)}`;
  if (b.kind === "label") return "";
  if (b.kind === "several") return b.steps.some((x) => x.action === "wait") ? "press again to stop it" : "tap";
  if (ONE_SHOT.has(b.kind)) return "tap";
  if (b.mode === "tap" && b.seconds) return `${b.seconds}s shot`;
  const m = b.mode === "latch" ? "on/off" : b.mode;
  return b.seconds ? `${m} · ${b.seconds}s` : m;
}

// A page's grid (Buttons -> Grid…): buttons across, rows, row height.
export function layoutOf(p) {
  const q = quick();
  return { cols: 8, rows: 3, height: "m", ...(q.layout_default || {}), ...((q.layout || {})[p] || {}) };
}

export const pageSlots = (p) => { const l = layoutOf(p); return l.cols * l.rows; };

// how a page's buttons look: a picture of what the lights do, or one solid
// colour and the name - the page's own choice, else the one for every page
export const showFace = () => (((quick().layout || {})["0"] || {}).face || "lights");

export const pageFace = (p) => (((quick().layout || {})[p] || {}).face || showFace());

const faceOf = (b) => (["lights", "solid"].includes(b.fill) ? b.fill : pageFace(b.page || page));

// a tile's size in grid cells: w x h (old shows: wide / tall / big)
const SIZE_WH = { wide: [2, 1], tall: [1, 2], big: [2, 2] };

export const spanOf = (b) => (b.w || b.h ? [b.w || 1, b.h || 1] : SIZE_WH[b.size] || [1, 1]);

// The slots a big tile takes besides its own, or null when one of them
// is used (then it shows at normal size).  It never runs past the row's
// end or the page's last row.
export function tileFit(slot, [wantW, wantH], cols, total, used) {
  const col = (slot - 1) % cols;
  const w = Math.max(1, Math.min(wantW, cols - col));
  let t = 1;
  while (t < wantH && slot + t * cols <= total) t++;
  const take = [];
  for (let r = 0; r < t; r++) for (let c = 0; c < w; c++) if (r || c) take.push(slot + r * cols + c);
  return take.some(used) ? null : { w, t, take };
}

// How a tile looks, from the button: shape, fill, text size, details,
// blinking while on, icon only (the classes are in app.css)
function lookClasses(b) {
  return [b.shape && b.shape !== "rounded" ? "qs-" + b.shape : "", b.fill && b.fill !== "outline" ? "qf-" + b.fill : "", b.kind === "label" && b.align ? "ql-" + b.align : "",
    b.text && b.text !== "m" ? "qt-" + b.text : "", b.plain ? "qplain" : "", b.blink ? "qblink" : "",
    b.icon_only && b.icon ? "qicononly" : ""].filter(Boolean);
}

// What the grid shows of a button (buttons.css draws by it): its kind and
// how it plays, its colour - a colour button's own, else the operator's
// tint or the colour it flashes - with ink that reads on it, and a timed
// shot's seconds.
const lum = (hex) => {
  const m = /^#?([0-9a-f]{6})$/i.exec(hex || "");
  if (!m) return 0;
  const n = parseInt(m[1], 16);
  const [r, g, b] = [n >> 16, (n >> 8) & 255, n & 255].map((v) => { v /= 255; return v <= 0.04 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4; });
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
};

export function paintTile(el, b) {
  el.dataset.kind = b.kind;
  el.dataset.mode = ONE_SHOT.has(b.kind) ? "tap" : b.mode || "hold";
  const c = b.kind === "colour" ? (b.colour || "#ffffff") : (b.tint || b.colour || "");
  if (c) {
    el.style.setProperty("--c", c);
    el.style.setProperty("--ink", lum(c) > 0.3 ? "var(--lit-ink)" : "var(--text)");
  }
  // (a bar in its colour: the operator's own; a picture shows the lights' colour itself)
  el.classList.toggle("tinted", !!(playsLights(b) ? b.tint : c) && b.kind !== "colour");
  const secs = !ONE_SHOT.has(b.kind) && +b.seconds > 0 ? +b.seconds : 0;
  if (secs) { el.dataset.secs = String(secs); el.style.setProperty("--secs", `${secs}s`); }
  el.classList.add(...lookClasses(b));
  // one solid colour (not the controls: a fader, a pad, the tempo - nor words)
  if (faceOf(b) === "solid" && b.kind !== "label" && (!CONTROL.has(b.kind) || b.kind === "cuelist")) {
    const [hex, lit] = solidColour(b);
    el.classList.add("qsolid");
    if (lit) el.dataset.lit = "1";
    solidTile(el, hex);
  }
  return el;
}

// fire and lasers wait for Arm FX: until then their tiles say so
export const NEEDS_ARM = new Set(["sfx", "laser"]);

export const fxArmed = () => !!(((state.lite && state.lite.sfx) || (state.snap && state.snap.sfx) || {}).armed);

// the tile: its name, and under it only a description the operator wrote
// (what it reaches and how it plays are in its tooltip - "1 light · hold"
// under CONFETTI FIRE read as if it were a light)
// the rig as it looks with the button on (rigthumb.js) - also while it is
// being set up (no id yet: its settings as they are now); one with nothing
// for the lights to show has a drawn sign of what it is
export const PLAYS = new Set(["several", "preset", "fx", "move", "colour", "flash", "strobe", "custom", "go"]);

const FACE_ONLY = new Set(["label", "id", "page", "slot", "tint", "note", "shape", "fill", "text", "plain", "blink", "icon", "icon_only", "w", "h", "pic", "key", "midi", "mode", "seconds", "exclusive", "quant"]);

const playsLights = (b) => PLAYS.has(b.kind) && !b.kill && !(b.kind === "several" && !(b.steps || []).length);

function buttonPic(b) {
  if (playsLights(b) && (faceOf(b) !== "solid" || solidColour(b)[1])) {
    // (only what the lights do is asked for: a new name isn't a new picture)
    return h("span.qrig", b.now ? lookThumb(b.now) : rigThumb(b.id ? { button: b.id } : { draft: Object.fromEntries(Object.entries(b).filter(([k]) => !FACE_ONLY.has(k))), hz: b.hz }));
  }
  if (faceOf(b) === "solid") return null;
  const face = FACE_OF[b.kill ? "kill" : b.kind];
  return face && !b.icon ? h("span.qface", icon(face)) : null;
}

export function tileContent(b) {
  const name = b.icon_only && b.icon ? null : h("b", b.label);
  return [b.icon_only && b.icon ? null : buttonPic(b), h("span.qline", b.icon ? icon(b.icon) : null, name),
    b.plain || (b.icon_only && b.icon) || !(b.note || b.kind === "several") ? null : h("small", b.note || b.steps.filter((x) => x.action !== "wait").map(stepSays).join(", "))];
}

// Words on the page: a title, a name beside its row, a note.
export const labelTile = (b, says = {}) => h("div.qbtn.qlabel" + (b.sits === "side" ? ".qside" : ""), says, h("b", b.label));

// What is on the page now, and where: {b, r: [across, down, wide, high], at: free of the grid}
export let places = [];
export const setPlaces = (list) => { places = list; };

// Words that don't fit where they stand get smaller, down to what can be read
function fitWords(els) {
  for (const el of els) { el.classList.remove("fits"); el.style.removeProperty("--fs"); }
  for (const el of els) {
    const b = el.querySelector("b"), room = el.clientHeight - 4;
    if (!b || room < 8) continue;
    let fs = parseFloat(getComputedStyle(b).fontSize);
    while (fs > 11 && b.scrollHeight > room) { fs = Math.max(11, fs * 0.92); el.classList.add("fits"); el.style.setProperty("--fs", `${fs}px`); }
  }
}

// The buttons that stand free of the grid: their places are measured from it
export function layFree() {
  const box = $("#qb-grid"), els = $$(".qfree", box);
  // (a finger on the gap between two never scrolls the page away from the ones that are held)
  box.classList.toggle("scrolls", box.scrollHeight > box.clientHeight + 2);
  fitWords($$(".qlabel", box));
  if (!els.length || !box.clientWidth) return;
  const g = gridAt(), by = new Map(places.map((p) => [p.b.id, p.r]));
  for (const el of els) {
    const r = by.get(el.dataset.id);
    if (!r) continue;
    const [x, y, w, t] = g.box(r);
    Object.assign(el.style, { left: `${x - g.rect.left + box.scrollLeft}px`, top: `${y - g.rect.top + box.scrollTop}px`, width: `${w}px`, height: `${t}px` });
  }
}
