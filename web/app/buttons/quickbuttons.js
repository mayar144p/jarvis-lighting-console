// Quick buttons: a grid of instant buttons, as customisable as a button can
// be.  A Look button picks its lights (all, the selection, a group, a type -
// or just the odd / even / left / right half of them) and what they do
// (brightness, colour, strobe, effects - set here, taken from the stage as it
// is, or a saved look) and carries a small picture of it; the others are cue
// lists, faders, pages, special effects and the stops.  How it behaves (hold, on/off, a timed shot,
// turn off after N seconds, one-at-a-time with its radio group) and how it
// looks (its name and tile colour).  Pages have names; on the Buttons page, drag a
// button onto another slot to move it.  Pressing is live (never an undo
// step); setting a button up is an edit, saved with the show.
import { onNote } from "../connect/webmidi.js";
import { run } from "../core/actions.js";
import { shortcutsOn } from "../core/shortcuts.js";
import { emit, on, patch, state } from "../core/store.js";
import { $, $$, byTouch, choiceBox, grab, h, modal, toast } from "../core/ui.js";
import { cueShots } from "../play/playbacks.js";
import { RATES, rateText } from "../program/ratepick.js";
import { showThumbs } from "../rig/rigthumb.js";
import { adding, openAdd, refreshAdd } from "./qbadd.js";
import { controlTile, updateControls } from "./qbcontrols.js";
import { carry, madeRoom, setSnap, sizeBy, snapOn } from "./qbdrag.js";
import { clearButton, duplicate, editButton, lookMenu, openText, pickColour, speedMenu } from "./qbedit.js";
import {
  fxArmed, labelTile, layFree, layoutOf, modeText, NEEDS_ARM, pageFace, pageName, pageSlots, paintTile, places, setPlaces,
  playPictures, PLAYS, spanOf, still, targetText, tileContent, tileFit,
} from "./qbface.js";
import { pickList, row } from "./qbform.js";
import { CONTROL, KIND_NAME, NO_TARGET, ONE_SHOT, PACED, SVGNS, SWATCH } from "./qbkinds.js";
import {
  asTile, editLayout, editPages, facePic, moreItems, moreMenu, pagePic, pageShot, pagesThere, renderPages, setFace,
  tileOf,
} from "./qbpages.js";
import { slim } from "./qbplace.js";
import { initSurface } from "./surface.js";

export const folderBack = [];
export let locked = false;
try { locked = localStorage.getItem("haze.qb.locked") === "1"; } catch { /* private window */ }

export let page = 1;
// Set up on the Buttons page (its places, settings, sizes), played on every
// other: `setup` says which it is, `trying` that the page being set up is
// played for a moment to try it
export let setup = false, trying = false;
// the whole desk locked (the padlock, top right): the page plays, as in Try it
export const deskLocked = () => ((state.snap && state.snap.lock) || "design") !== "design";
export let editing = false;
export function setSetup(on, tryNow = false) {
  setup = on;
  trying = on && tryNow;
  const now = on && !tryNow && !locked && !deskLocked();
  if (editing && !now) leavePanel();
  editing = now;
  document.body.classList.toggle("qb-setup", on);
  // a new page left empty isn't a page yet: back to the first
  if (!on && page > 4 && !pagesThere().has(page)) { folderBack.length = 0; page = 1; emit("qbpage", page); }
  render(true);
  emit("qbsetup", on);
}
/** Set up the buttons (the Buttons page, on the page of buttons on screen). */
export function editButtons() {
  if (document.documentElement.dataset.window) { setSetup(true); return; }     // (the desktop app's window has no pages)
  import("../shell/workspaces.js").then((m) => m.usePage("buttons"));
}
// the last button the operator pressed or opened (the copilot's "this button")
let lastTouched = null;
export const lastButton = () => lastTouched;
export const touched = (b) => { lastTouched = b; };
/** The buttons page on screen (a controller's pads play this page). */
export const currentPage = () => page;
export const goTo = (p) => { page = p; };               // (the pages' own window moves them about)
export function setPage(p) {
  const n = Math.max(1, Math.min((quick().pages || 32), Math.round(p)));
  if (n === page) return;
  leavePanel(false);                       // (Add stays open: a new one goes on the page that is up)
  page = n;
  render(true);
  emit("qbpage", page);
}
let lastKey = "";
// button id -> the finger (pointer) holding it; null: a key, MIDI pad or controller
const held = new Map();

export const quick = () => (state.snap && state.snap.quick) || { buttons: [], active: [], names: {}, pages: 8, slots: 24 };
const deskActive = () => new Set((state.lite && state.lite.quick_active) || quick().active || []);
// What a press shows before the desk answers: a latch lights (or goes out)
// the moment it is touched, and a hold button goes dark the moment it is let
// go - not one round trip and a feed tick later.  The desk's own word takes
// over when it agrees, or after a moment if it never does (a press refused).
const shown = new Map();                  // button id -> { on, until }
const activeIds = () => {
  const act = deskActive();
  const now = performance.now();
  for (const [id, o] of [...shown]) {
    if (now > o.until || act.has(id) === o.on) { shown.delete(id); continue; }
    if (o.on) act.add(id); else act.delete(id);
  }
  return act;
};
// a press that waits for the beat, or an effect that isn't armed, is not
// shown early: the screen would claim what the rig isn't doing
function showsAtOnce(b) {
  if (!["latch", "hold"].includes(b.mode)) return false;
  if (NEEDS_ARM.has(b.kind) && !fxArmed()) return false;
  if (NO_QUANT.has(b.kind)) return true;
  return !+(b.quant != null ? b.quant : (quick().quant || 0));
}
function showNow(b, on) {
  shown.set(b.id, { on, until: performance.now() + 700 });
  const el = document.querySelector(`#qb-grid .qbtn[data-id="${CSS.escape(b.id)}"]`);
  if (el) el.classList.toggle("on", on);
}
const pendingIds = () => new Set((state.lite && state.lite.quick_pending) || quick().pending || []);
// buttons that act the moment they're touched, whatever the beat setting
export const NO_QUANT = new Set(["fxkill", "arm", "estop", "tempo", "fader", "xy"]);
export const groups = () => (state.snap && state.snap.groups) || [];
export const autoGroups = () => (state.snap && state.snap.auto_groups) || [];

// press and release are separate requests to a threaded server, and they
// go out the moment the finger moves (waiting for each answer made fast
// taps - CO2 on every beat - fall seconds behind while the screen was
// busy).  Each is numbered: the desk drops one that arrives after a later
// one, so a quick tap handled release-first can't leave a button on.
const CLIENT = Math.random().toString(36).slice(2, 10);
let pressSeq = 0;
export function press(btn, down, pointer = null) {
  if (down) { held.set(btn.id, pointer); lastTouched = { id: btn.id, label: btn.label, page: btn.page, slot: btn.slot, kind: btn.kind }; } else held.delete(btn.id);
  run("quick_press", { id: btn.id, down, seq: ++pressSeq, client: CLIENT }, { silentError: false }).catch(() => {});
}
// a finger lifted anywhere lets go of the button IT held, even if the grid
// was re-drawn under it - not the others: a BLACKOUT held with one finger
// stays on when another finger taps a Flash (two fingers on a touch screen;
// it used to let go of every held button, and the whole rig came back on)
const liftFinger = (e) => {
  for (const [id, finger] of [...held]) {
    if (finger === null || finger !== e.pointerId) continue;
    const b = quick().buttons.find((x) => x.id === id);
    if (b && b.mode === "hold") press(b, false); else held.delete(id);
  }
};
window.addEventListener("pointerup", liftFinger, true);
window.addEventListener("pointercancel", liftFinger, true);

// Edit: a button whose lights aren't its row's - a Spot colour slipped into
// the row headed "COBRA 100'S".  The row's heading names a group; a button
// in that row for lights outside the group gets a warning (only on the Buttons page).
export const targetHeads = (t, everyone = ((state.snap && state.snap.patch) || []).map((x) => x.head_no)) => (t.all ? everyone
  : t.group !== undefined ? (groups().find((x) => x.n === t.group) || {}).heads
    : t.auto ? (autoGroups().find((x) => x.key === t.auto) || {}).heads : t.heads) || [];
const nameKey = (s) => String(s || "").toLowerCase().replace(/[^a-z0-9]/g, "");
function rowChecker(byslot, cols) {
  const rows = new Map();
  for (const [slot, b] of byslot) {
    if (b.kind !== "label") continue;
    const k = nameKey(b.label);
    const g = groups().find((x) => nameKey(x.name) === k) || autoGroups().find((x) => nameKey(x.name) === k);
    if (g && g.heads) rows.set(Math.floor((slot - 1) / cols), g);
  }
  if (!rows.size) return () => null;
  const everyone = ((state.snap && state.snap.patch) || []).map((x) => x.head_no);
  return (b, slot) => {
    const g = rows.get(Math.floor((slot - 1) / cols));
    const t = b.target;
    if (!g || !t || (NO_TARGET.has(b.kind) && !(b.kind === "fader" && b.control && b.control.what === "lights"))) return null;
    const heads = targetHeads(t, everyone);
    if (!heads || !heads.length) return null;          // (a light type: can't tell)
    const mine = new Set(g.heads);
    if (heads.every((n) => mine.has(n))) return null;
    const who = t.all ? "All lights" : targetText(t);
    return { text: who, title: `This button is for ${who}, but its row is headed ${g.name} - pressing it changes ${who}` };
  };
}
// The page drawn again while it is set up: what moved glides to its new
// place (a button is known by what it is: its number is its place)
const sigOf = (b) => JSON.stringify({ ...b, id: 0, page: 0, slot: 0, at: 0, w: 0, h: 0, size: 0 });
let drawnPage = 0, hush = "";
const waiting = [];
function glideTo(box, cells) {
  const was = new Map(), same = drawnPage === page && editing;
  if (same) for (const el of box.children) if (el.sig) was.set(el.sig, [...(was.get(el.sig) || []), { id: el.dataset.id, r: el.getBoundingClientRect() }]);
  box.replaceChildren(...cells);
  drawnPage = page;
  if (!same) { showThumbs(box); return; }
  layFree();
  const moved = [], calm = still.matches;
  for (const el of cells) {
    const from = el.sig && was.get(el.sig);
    if (!from || !from.length) continue;
    const i = Math.max(0, from.findIndex((x) => x.id === el.dataset.id)), [{ id, r }] = from.splice(i, 1), t = el.getBoundingClientRect();
    if (id !== el.dataset.id) moved.push([id, el.dataset.id]);
    if (calm || el.sig === hush || !t.width || (Math.abs(r.left - t.left) < 1 && Math.abs(r.top - t.top) < 1 && Math.abs(r.width - t.width) < 1 && Math.abs(r.height - t.height) < 1)) continue;
    el.animate([{ transformOrigin: "0 0", transform: `translate(${r.left - t.left}px, ${r.top - t.top}px) scale(${r.width / t.width}, ${r.height / t.height})` }, { transformOrigin: "0 0", transform: "none" }],
      { duration: 240, easing: "cubic-bezier(.2, .8, .2, 1)" });
  }
  showThumbs(box, moved);
}
// A wide fingertip can reach the screen as two touches a few pixels apart,
// one on each side of a gap: the second is the same finger, not a press.
// (Two real fingers are never this near each other: their middles are at
// least a finger's width apart.)
const TIP = 26;
const tips = new Map();                   // finger -> where it is (the first one down: no other is, whatever got lost)
const sameTip = (e) => e.pointerType === "touch" && [...tips].some(([id, t]) => id !== e.pointerId && Math.hypot(t.x - e.clientX, t.y - e.clientY) < TIP);
for (const k of ["pointerdown", "pointermove"]) window.addEventListener(k, (e) => { if (k === "pointerdown" && e.pointerType === "touch" && e.isPrimary) tips.clear(); if (e.pointerType === "touch" && (k === "pointerdown" || tips.has(e.pointerId))) tips.set(e.pointerId, { x: e.clientX, y: e.clientY }); }, { capture: true, passive: true });
for (const k of ["pointerup", "pointercancel"]) window.addEventListener(k, (e) => tips.delete(e.pointerId), true);

export function render(force = false) {
  const box = $("#qb-grid");
  if (!box) return;
  const q = quick();
  const key = JSON.stringify([q.buttons, q.names, q.layout, page, editing, groups().map((g) => [g.n, g.name]),
    autoGroups().map((g) => [g.key, g.name])]);
  if (!force && key === lastKey) return;        // only redraw on a change: a click needs the same element
  lastKey = key;
  const active = activeIds();
  const byslot = new Map(q.buttons.filter((b) => b.page === page && !b.at).map((b) => [b.slot, b]));
  const free = q.buttons.filter((b) => b.page === page && b.at);      // (these stand where they were put, not on a place)
  const cells = [];
  // this page's grid: buttons past its last row are kept, not shown
  const lay = layoutOf(page), COLS = lay.cols;
  const total = COLS * lay.rows, covered = new Set(), span = new Map();
  for (const [slot] of byslot) if (slot > total) byslot.delete(slot);
  // big tiles take the empty slots next to / under them
  for (const [slot, b] of [...byslot].sort((a, c) => a[0] - c[0])) {
    const want = spanOf(b);
    if ((want[0] === 1 && want[1] === 1) || covered.has(slot)) continue;
    const fit = tileFit(slot, want, COLS, total, (x) => byslot.has(x) || covered.has(x));
    if (!fit) continue;                         // no room: stays normal size
    fit.take.forEach((x) => covered.add(x));
    span.set(slot, [fit.w, fit.t]);
  }
  // playing: the empty rows under the last button go, so the rows that
  // are used get the height (Edit shows every slot)
  let shown = total;
  if (!editing) {
    let last = 0;
    for (const [slot] of byslot) last = Math.max(last, Math.floor((slot - 1) / COLS) + (span.get(slot) || [1, 1])[1]);
    for (const b of free) last = Math.max(last, Math.ceil(b.at[1] + b.at[3] - 0.05));
    // (never fewer than two rows: two buttons don't fill the screen)
    shown = Math.min(total, Math.max(Math.min(2, lay.rows), last) * COLS);
  }
  const rowWarn = editing ? rowChecker(byslot, COLS) : () => null;
  box.style.setProperty("--qb-rows", String(Math.ceil(shown / COLS)));
  box.style.setProperty("--qb-cols", String(COLS));
  setPlaces([...byslot].map(([slot, b]) => ({ b, r: [(slot - 1) % COLS, Math.floor((slot - 1) / COLS), ...(span.get(slot) || [1, 1])] })).concat(free.map((b) => ({ b, r: b.at, at: true }))));
  // a row of titles is as low as its words, a column of names a narrow one
  const [low, narrow] = slim(places, COLS, Math.ceil(shown / COLS));
  for (const [k, on2, v] of [["--qb-rowtracks", low.some(Boolean), low.map((x) => (x ? `calc(${x}px * var(--ctl))` : "var(--qb-row)")).join(" ")],
    ["--qb-coltracks", narrow.some(Boolean), narrow.map((x) => `minmax(0, ${x ? 0.62 : 1}fr)`).join(" ")]]) on2 ? box.style.setProperty(k, v) : box.style.removeProperty(k);
  const under = (slot) => free.some(({ at: [x, y, w, hh] }) => { const c = (slot - 1) % COLS, r = Math.floor((slot - 1) / COLS); return x < c + 0.92 && x + w > c + 0.08 && y < r + 0.92 && y + hh > r + 0.08; });
  box.dataset.height = lay.height;
  const place = (el, slot) => {
    const b = byslot.get(slot) || free.find((x) => x.slot === slot);
    el.sig = sigOf(b);
    if (b.at) { el.classList.add("qfree", ...(b.at[3] >= 1.5 ? ["qbig"] : b.at[2] >= 1.5 ? ["qwide"] : [])); return; }
    const sp = span.get(slot);
    if (!sp) return;
    el.style.gridColumn = `${(slot - 1) % COLS + 1} / span ${sp[0]}`;
    el.style.gridRow = `${Math.floor((slot - 1) / COLS) + 1} / span ${sp[1]}`;
    el.classList.add(sp[1] > 1 ? "qbig" : "qwide");
  };
  for (const slot of [...Array.from({ length: shown }, (_, i) => i + 1), ...free.map((b) => b.slot)]) {
    if (covered.has(slot)) continue;
    const b = byslot.get(slot) || free.find((x) => x.slot === slot);
    if (!b) {
      // (playing: an empty cell is just space - no outline, nothing to read)
      const el = h("button.qbtn.empty" + (editing ? "" : ".blank") + (free.length && under(slot) ? ".under" : ""), {
        title: editing ? "Add a button here (or drag one here)" : null, dataset: { slot },
        "aria-label": editing ? `Empty place ${slot}: add a button` : null,
        onclick: () => { if (editing) picked(null, slot); },
        style: { gridColumn: String((slot - 1) % COLS + 1), gridRow: String(Math.floor((slot - 1) / COLS) + 1) },
      }, editing ? "+" : "");
      if (editing && slot === selSlot) el.classList.add("qsel");
      cells.push(el);
      continue;
    }
    if (b.kind === "label" && !editing) {
      // a heading: words on the grid, nothing to press
      const el = paintTile(labelTile(b, { title: b.label, dataset: { id: b.id, slot } }), b);
      place(el, slot);
      cells.push(el);
      continue;
    }
    if (CONTROL.has(b.kind) && !editing) {
      const el = paintTile(controlTile(b), b);
      el.dataset.slot = slot;
      place(el, slot);
      cells.push(el);
      continue;
    }
    const says = {
      title: `${b.label} · ${targetText(b.target)} · ${modeText(b)}${b.keeps ? " · " + b.keeps : ""}${editing ? " (click to set it up, drag to move - Alt: a copy - and its corner to size it; right-click for more)" : ""}`,
      "aria-label": b.label,
      dataset: { id: b.id, slot, ...(PLAYS.has(b.kind) ? { peek: JSON.stringify({ button: b.id }) } : {}) },
    };
    // (being set up, a control and a heading are drawn as they play, but only to look at)
    const drawn = CONTROL.has(b.kind) || b.kind === "label";
    const el = drawn ? asTile(tileOf(b).cloneNode(true), says) : h("button.qbtn" + (b.kind === "estop" ? ".qestop" : "") + (active.has(b.id) ? ".on" : ""), says, ...tileContent(b),
    NEEDS_ARM.has(b.kind) ? h("small.qarm", "Arm FX first") : null,
    b.key || b.midi !== undefined ? h("kbd.qkey", [b.key ? b.key.toUpperCase() : "", b.midi !== undefined ? `♪${b.midi}` : ""].filter(Boolean).join(" ")) : null,
    PACED.has(b.kind) ? h("span.qrate" + (b.rate || b.free ? "" : ".one"), { title: "Speed (tap to change)" },
      (b.rate ? rateText(b.rate) : "1×") + (b.free ? " ⏵" : "")) : null);
    paintTile(el, b);
    if (NEEDS_ARM.has(b.kind)) el.classList.toggle("needs-arm", !fxArmed());
    if (b.kind === "cuelist") { el.shots = cueShots(b.playback); el.querySelector(".qcl-shots").replaceChildren(el.shots.el); }   // (its pictures: a copy's are blank)
    const warn = b.at ? null : rowWarn(b, slot);
    if (warn) el.append(h("span.qwarn", { title: warn.title }, "⚠ " + warn.text));
    place(el, slot);
    if (editing) {
      if (slot === selSlot) el.classList.add("qsel");
      el.addEventListener("pointerdown", (e) => {
        if (e.button !== 0 || e.target.closest(".qresize")) return;
        e.preventDefault();
        const sp = b.at ? b.at.slice(2) : span.get(slot) || [1, 1];
        carry(e, { el, w: sp[0], h: sp[1], from: { page, slot, b }, tap: () => picked(b, slot) });
      });
      // (the keyboard: Enter / Space open it)
      el.addEventListener(drawn ? "keydown" : "click", (e) => { if (drawn ? e.key === "Enter" || e.key === " " : e.detail === 0) { e.preventDefault(); openEditor(slot, b); } });
      // (a finger held still is Windows' right-click: it is about to carry it)
      el.addEventListener("contextmenu", (e) => { e.preventDefault(); if (!byTouch(e)) lookMenu(el, b); });
      const grip = h("span.qresize", { title: "Drag to size it: buttons across and down", "aria-hidden": "true" });
      grip.addEventListener("pointerdown", (e) => { if (e.button === 0) sizeBy(e, el, b); });
      el.append(grip);
    } else {
      if (PACED.has(b.kind)) {
        // live speed: scroll on the tile steps through the speeds, right-click picks one
        el.addEventListener("wheel", (e) => {
          e.preventDefault();
          const cur = b.rate || 1;
          const i = RATES.findIndex(([v]) => v >= cur);
          const next = RATES[Math.max(0, Math.min(RATES.length - 1, (i < 0 ? RATES.length - 1 : i) + (e.deltaY < 0 ? 1 : -1)))][0];
          if (next !== cur) run("quick_rate", { id: b.id, rate: next });
        }, { passive: false });
        // (a finger held on it is Windows' right-click: it's a held strobe, not a menu - the badge is the speed by touch)
        el.addEventListener("contextmenu", (e) => { e.preventDefault(); if (!byTouch(e)) speedMenu(el, b); });
      }
      let finger = null;                        // the finger holding it: a second one on the same button is ignored
      let heldBefore = false;
      el.addEventListener("pointerdown", (e) => {
        if (e.button !== 0) return;             // right-click is the speed menu
        e.preventDefault();
        if (finger !== null || sameTip(e)) return;
        if (b.kind === "page" || b.kind === "folder") {
          // the screen turns the page (a folder remembers the way back)
          if (b.kind === "folder") folderBack.push(page); else folderBack.length = 0;
          if (b.release_here || (b.turn_on || []).length) run("quick_press", { id: b.id, down: true }, { silentError: true });
          setPage(b.to_page || 1);
          return;
        }
        if (PACED.has(b.kind) && e.target.closest(".qrate")) { speedMenu(el, b); return; }   // the badge: speed by touch
        grab(el, e.pointerId);
        finger = e.pointerId;
        el.classList.add("down");
        heldBefore = deskActive().has(b.id);      // (held by the timeline too: letting go leaves it on)
        if (showsAtOnce(b)) showNow(b, b.mode === "latch" ? !activeIds().has(b.id) : true);
        press(b, true, e.pointerId);
      });
      const up = (e) => {
        if (finger === null || e.pointerId !== finger) return;
        finger = null;
        el.classList.remove("down");
        if (b.mode === "hold" && held.has(b.id)) { if (showsAtOnce(b) && !heldBefore) showNow(b, false); press(b, false); }
        else held.delete(b.id);
      };
      el.addEventListener("pointerup", up);
      el.addEventListener("pointercancel", up);
      el.addEventListener("lostpointercapture", up);
    }
    cells.push(el);
  }
  if (!editing && !byslot.size && !free.length) {
    // an empty page: one calm invitation, not a wall of empty boxes
    box.style.setProperty("--qb-rows", "1");
    box.replaceChildren(h("div.qb-empty",
      h("b", `Page ${page} has no buttons yet`),
      h("span.muted.small", "Flash, strobe, colour bumps, effects and faders - one tap each, live."),
      h("div.row-btns",
        h("button.btn.primary", { onclick: () => $("#qb-suggest").click() }, "Suggest buttons for this rig"),
        h("button.btn", { onclick: () => (setup ? setSetup(true) : editButtons()) }, setup ? "Back to editing" : "Make my own"))));
  } else glideTo(box, cells);
  layFree();
  for (const go of waiting.splice(0)) go();
  renderPages();
  $("#qb").classList.toggle("editing", editing);
  const te = $("#qb-edit");
  te.classList.toggle("on", trying);
  te.setAttribute("aria-pressed", String(trying));
  te.textContent = trying ? "Back to editing" : "Try it";
  te.hidden = locked || deskLocked();
  for (const id of ["#qb-add", "#qb-snap", "#qb-layout", "#qb-pages-btn", "#qb-colrow"]) $(id).hidden = !editing;
  $("#qb-lock").classList.toggle("on", locked);
  $("#qb-lock").setAttribute("aria-pressed", String(locked));
  $("#qb-lock").title = locked ? "The layout is locked on this device: the buttons play, nothing can be moved or edited. Click to unlock"
    : "Lock the layout on this device: the buttons play, nothing can be moved or edited";
  updateControls();
  const empty = !q.buttons.some((b) => b.page === page);
  $("#qb-suggest").hidden = !empty;
  const qs = $("#qb-quant");
  if (qs && document.activeElement !== qs) qs.value = String(q.quant || 0);
}

// + Colour row: one colour button per colour for some lights, in one radio
// group (pressing one turns the others off), side by side on this page
export function makeColourRow(heads = null) {
  const sel = heads || ((state.snap && state.snap.selected) || []);
  const s = { who: sel.length ? "sel" : (groups()[0] ? "g" + groups()[0].n : "sel"),
    colours: ["#ff0000", "#0033ff", "#00ff40", "#ffffff", "#ff00cc", "#00c8ff", "#ffb000", "#7a00ff"], name: "" };
  const body = h("div.qe");
  const draw = () => {
    body.replaceChildren(
      row("Which lights", pickList([[null, [["sel", `The selected lights (${sel.length})`]]], ["Groups", groups().map((g) => ["g" + g.n, g.name])]], s.who, (v) => { s.who = v; draw(); }, "Which lights")),
      row("Colours", h("div.qe-swatches", ...SWATCH.map((c) => h("button.qe-sw" + (s.colours.includes(c) ? ".on" : ""), {
        type: "button", title: c, style: { background: c }, "aria-pressed": String(s.colours.includes(c)),
        onclick: () => { s.colours = s.colours.includes(c) ? s.colours.filter((x) => x !== c) : [...s.colours, c]; draw(); } })))),
      row(`They come on ${pageName(page)}`, h("div.crow", ...s.colours.map((c) => tileOf({ kind: "colour", mode: "latch", colour: c, label: "",
        target: s.who === "sel" ? (sel.length ? { heads: sel } : { all: true }) : { group: +s.who.slice(1) } }))),
        h("span.qe-note", s.colours.length ? "One is on at a time: press another colour to change, the same one again for none." : "Pick at least one colour.")),
      row("Name of the row", h("input.qe-tag", { type: "text", maxlength: 20, value: s.name, placeholder: "only needed when a page has more than one row",
        oninput: (e) => { s.name = e.target.value; } })));
  };
  draw();
  const close = modal({ title: "Make a colour row", body, foot: [h("span.grow"), h("button.btn", { onclick: () => close() }, "Cancel"),
    h("button.btn.primary", { onclick: async () => {
      if (!s.colours.length) { toast("Pick at least one colour", "bad"); return; }
      if (s.who === "sel" && !sel.length) { toast("Select the lights first, or pick a group", "bad"); return; }
      const r = await run("quick_colour_row", { colours: s.colours, page, name: s.name.trim(),
        ...(s.who === "sel" ? { heads: sel } : { group: +s.who.slice(1) }) }, { toast: true });
      if (r.ok) { close(); render(true); }
    } }, "Make the row")] });
}

// a small arrow for the Pages list's up / down keys
export function arrow(dir) {
  const svg = document.createElementNS(SVGNS, "svg");
  svg.setAttribute("viewBox", "0 0 16 16");
  svg.setAttribute("class", "ic");
  svg.setAttribute("aria-hidden", "true");
  const pth = document.createElementNS(SVGNS, "path");
  pth.setAttribute("d", dir === "up" ? "M4 10l4-4 4 4" : "M4 6l4 4 4-4");
  svg.append(pth);
  return svg;
}

// Pick one of the buttons there are: a page at a time, drawn as on the desk.
export function pickButton(title, now, set) {
  const all = quick().buttons.filter((b) => b.kind !== "label"), used = [...new Set(all.map((b) => b.page))].sort((a, b) => a - b);
  let p = (all.find((b) => b.id === now) || {}).page || (used.includes(page) ? page : used[0]);
  const tabs = h("div.chip-row"), list = h("div.pick-btns");
  const draw = () => {
    tabs.replaceChildren(...(used.length > 1 ? used.map((n) => h("button.chip" + (n === p ? ".on" : ""), { type: "button", "aria-pressed": String(n === p), onclick: () => { p = n; draw(); } }, pageName(n))) : []));
    list.replaceChildren(...all.filter((b) => b.page === p).sort((a, b) => a.slot - b.slot).map((b) => h("button.pick-btn" + (b.id === now ? ".on" : ""), { type: "button", title: b.label, "aria-label": b.label,
      onclick: () => { close(); set(b); } }, tileOf(b))));
    showThumbs(list);
  };
  const close = modal({ title, wide: true, body: h("div.pick-box", tabs, list) });
  draw();
}

// ---------------------------------------------------------- the Edit page
// The page stays on screen while it is set up: a button's settings open in
// a panel beside the grid (anywhere else, in a window of their own); a
// button is dragged to another place or onto a page's tab (Alt: a copy),
// and its corner dragged to size it.  Works with a finger as with a mouse.
let panel = null;                      // the settings open beside the page: {close, dirty, title}
let selSlot = 0;                       // the place they are for (lit on the grid)
export function dockPanel({ title, body, foot, dirty = () => false, save = null, onClose = null, cls = "", stays = false }) {
  const box = $("#qb-inspector");
  if (!box) return modal({ title, body, foot, wide: true });
  if (panel) panel.close();
  const me = { title, dirty, save, stays, close: () => {
    if (panel !== me) return;
    panel = null;
    selSlot = 0;
    box.hidden = true;
    box.className = "qb-inspector";
    box.replaceChildren();
    $$("#qb-grid .qsel").forEach((x) => x.classList.remove("qsel"));
    if (onClose) onClose();
  } };
  box.className = "qb-inspector" + (cls ? " " + cls : "");
  box.replaceChildren(
    h("div.qb-inspector-head", h("h2", title),
      h("button.icon-x", { type: "button", "aria-label": "Close", title: foot.length ? "Close (nothing is saved)" : "Close", onclick: () => me.close() }, "×")),
    h("div.qb-inspector-body", body),
    ...(foot.length ? [h("div.qb-inspector-foot", ...foot.filter(Boolean))] : []));
  box.hidden = false;
  panel = me;
  return me.close;
}
// another page, Done, Live / Program: the settings beside the page close
// (what wasn't saved is said, not kept)
/** A new button of a kind, its settings open (the command box). */
export async function newButton(does) {
  await import("../shell/workspaces.js").then((m) => m.usePage("buttons"));
  const taken = new Set(quick().buttons.filter((b) => b.page === page).map((b) => b.slot));
  let slot = 1;
  while (taken.has(slot)) slot++;
  openEditor(slot, null, does);
}
export function leavePanel(all = true) {
  if (!panel || (panel.stays && !all)) return;
  const p = panel;
  if (p.dirty()) toast(`${p.title}: closed without saving`);
  p.close();
}
// changes in the open settings: save them, drop them, or stay
async function maySwap() {
  if (!panel || !panel.dirty()) return true;
  const n = await choiceBox("Save the changes?", { message: `“${panel.title}” has changes that aren't saved.`, buttons: panel.save ? ["Cancel", "Don't save", "Save"] : ["Cancel", "Don't save"], cancel: 0, primary: panel.save ? 2 : 1 });
  return n === 2 ? panel.save() : n === 1;
}
async function openEditor(slot, b, does = "") {
  if (b && b.kind === "label") { openText(b); return true; }
  if (!(await maySwap())) return false;
  if (panel) panel.close();
  selSlot = slot;
  $$("#qb-grid [data-slot]").forEach((x) => x.classList.toggle("qsel", +x.dataset.slot === slot));
  editButton(slot, b, does);
  return true;
}

// a press on a place being set up: on the show surface its keys along the
// foot, else its settings; an empty one: what to add there
let onPick = null;
function picked(b, slot) {
  if (onPick && onPick(b, slot)) return;
  if (b && b.kind === "label") openText(b); else if (b) openEditor(slot, b); else openAdd(slot);
}
const bare = ({ capture, ...b }) => b;
async function resize(b, w, hgt) {
  const whole = (v) => Math.abs(v - Math.round(v)) < 0.01;
  if (b.at || !whole(w) || !whole(hgt)) {        // as big as it was drawn: it stands free of the grid
    const at = b.at || (places.find((p) => p.b.id === b.id) || { r: [0, 0] }).r;
    return run("quick_move", { page: b.page, slot: b.slot, to_page: b.page, at: [at[0], at[1], w, hgt] });
  }
  const r = await run("quick_set", { page: b.page, slot: b.slot, button: { ...bare(b), w, h: hgt } });
  madeRoom(r);
  return r;
}

/** The page of buttons, for what else sets it up: carrying (qbdrag.js), Add
 *  (qbadd.js), the show surface (surface.js). */
export const desk = {
  quick, editing: () => editing, locked: () => locked || deskLocked(), deskLocked, page: () => page, setPage, pageName, spanOf, tileOf, pagePic, pageShot, openEditor, dockPanel, bare, resize, duplicate,
  layout: () => layoutOf(page), slots: () => pageSlots(page), span: (b) => (b.at ? b.at.slice(2) : spanOf(b)), places: () => places, openText, pickColour, setFace, face: () => pageFace(page), snap: snapOn, setSnap,
  // the page as it is once the desk has answered (or after a moment, when nothing changed on it)
  next: () => new Promise((ok) => { const t = setTimeout(ok, 700); waiting.push(() => { clearTimeout(t); ok(); }); }),
  hush: (b) => { hush = b ? sigOf(b) : ""; },
  landed: (id, fresh) => { const b = quick().buttons.find((x) => x.id === id); desk.flash(id); if (fresh && b && b.kind === "label") openText(b, true); }, setup: (on) => setSetup(on),
  active: () => activeIds(), adding,
  // the pages there are (and the one that is up)
  pages: () => { const q = quick(); return [...new Set([...pagesThere(q), 1, page])].sort((a, b) => a - b).map((p) => [p, pageName(p)]); },
  freePage: () => { const t = pagesThere(); let p = 1; while (t.has(p)) p++; return p; },
  // the places taken on this page, a big one's all of them
  taken: () => {
    const lay = layoutOf(page), out = new Set(quick().buttons.filter((b) => b.page === page).map((b) => b.slot)), at = new Set(out);
    for (const b of quick().buttons) if (b.page === page) for (const x of (b.at ? { take: [] } : tileFit(b.slot, spanOf(b), lay.cols, lay.cols * lay.rows, (y) => at.has(y)) || { take: [] }).take) out.add(x);
    for (const { r: [x, y, w, t], at: loose } of places) if (loose) for (let r = Math.floor(y + 0.08); r < y + t - 0.08; r++) for (let c = Math.floor(x + 0.08); c < x + w - 0.08; c++) out.add(r * lay.cols + c + 1);
    return out;
  },
  mark: (slot) => { selSlot = slot; $$("#qb-grid [data-slot]").forEach((x) => x.classList.toggle("qsel", !!slot && +x.dataset.slot === slot)); },
  // what a new or moved one says: where it went, what made room
  placed: (r, says = "") => { if (!r || !r.ok) return; if (says) toast(says, "ok"); else madeRoom(r); },
  flash: (id) => setTimeout(() => { const el = $(`#qb-grid [data-id="${id}"]`); if (el) { el.classList.add("landed"); setTimeout(() => el.classList.remove("landed"), 700); } }, 60),
  remove: async (b) => {
    const x = b.id ? b : quick().buttons.find((y) => y.page === b.page && y.slot === b.slot);
    if (x && await clearButton(x)) toast(`“${x.label}” removed. Undo brings it back`, "ok");
  },
  says: (b) => [KIND_NAME[b.kind], NO_TARGET.has(b.kind) ? "" : targetText(b.target).replace(/^All(?= ·|$)/, "All lights"),
    ONE_SHOT.has(b.kind) ? "" : b.mode === "latch" ? "a tap on, a tap off" : b.mode === "tap" ? `${b.seconds} s` : "while held"].filter(Boolean).join(" · "),
  canGoBack: () => folderBack.length > 0,
  back: () => { if (folderBack.length) setPage(folderBack.pop()); },
  clearBack: () => { folderBack.length = 0; },
  lock: (on) => { if (locked !== on) $("#qb-lock").click(); },
  menuItems: (anchor) => moreItems(anchor, false), facePic,
  editorOpen: () => !!panel && !panel.stays,
  onPick: (fn) => { onPick = fn; },
};

// A button's keyboard key: press plays it, and for a hold button letting
// go of the key lets go of it.  Runs before the console's own keys.
function keyTarget(e) {
  if (!shortcutsOn()) return [];                // (off for now - shortcuts.js)
  if (e.ctrlKey || e.metaKey || e.altKey || editing) return [];
  const t = e.target;
  if (t && (t.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(t.tagName))) return [];
  if (document.querySelector(".modal-scrim")) return [];
  const k = (e.key || "").toLowerCase();
  if (k.length !== 1) return [];
  return quick().buttons.filter((b) => b.key === k);
}

export function initQuickButtons() {
  const box = $("#qb");
  if (!box) return;
  // a controller on this device plays the buttons given its notes
  onNote((ev) => {
    if (editing) return;
    for (const b of quick().buttons.filter((x) => x.midi === ev.number)) {
      if (ev.on) press(b, true);
      else if (b.mode === "hold") press(b, false);
      else held.delete(b.id);
    }
  });
  const down = new Set();
  document.addEventListener("keydown", (e) => {
    const hits = keyTarget(e);
    if (!hits.length) return;
    e.preventDefault();
    e.stopImmediatePropagation();
    if (e.repeat || down.has(e.key.toLowerCase())) return;
    down.add(e.key.toLowerCase());
    for (const b of hits) press(b, true);
  }, true);
  document.addEventListener("keyup", (e) => {
    const k = (e.key || "").toLowerCase();
    if (!down.has(k)) return;
    down.delete(k);
    for (const b of quick().buttons.filter((x) => x.key === k)) {
      if (b.mode === "hold") press(b, false); else held.delete(b.id);
    }
  }, true);
  // Try it: play the page being set up, then back
  $("#qb-edit").addEventListener("click", async () => {
    if (!(await maySwap())) return;
    if (panel) panel.close();
    setSetup(true, !trying);
  });
  on("page", (f) => { if (f.edit !== setup || trying) setSetup(f.edit); });
  let shut = deskLocked();
  on("any", () => { if (shut !== deskLocked()) { shut = !shut; setSetup(setup, trying); } });
  $("#qb-add").addEventListener("click", () => openAdd());
  $("#qb-layout").addEventListener("click", editLayout);
  $("#qb-pages-btn").addEventListener("click", editPages);
  $("#qb-more").addEventListener("click", (e) => moreMenu(e.currentTarget));
  $("#qb-colrow").addEventListener("click", () => makeColourRow());
  $("#qb-lock").addEventListener("click", () => {
    locked = !locked;
    try { localStorage.setItem("haze.qb.locked", locked ? "1" : "0"); } catch { /* private window */ }
    toast(locked ? "Layout locked on this device - buttons play, nothing can be moved or edited" : "Layout unlocked", "ok");
    setSetup(setup);
  });
  $("#qb-suggest").addEventListener("click", async () => {
    if (!patch().length) { toast("Add some lights first"); return; }
    const fxOnly = patch().length && patch().every((x) => (x.map || []).some((r) => r.startsWith("fx_") || r.startsWith("laser_") || r === "fog"));
    await run(fxOnly ? "quick_fx_defaults" : "quick_defaults", { page }, { toast: true });
  });
  initSurface();                             // full screen: the page for a touch screen (surface.js)
  on("qbpage", () => refreshAdd());
  $("#qb-quant").addEventListener("change", (e) => run("quick_quant", { beats: +e.target.value }, { toast: true }));
  on("snapshot", () => render());
  if (typeof ResizeObserver !== "undefined") new ResizeObserver(layFree).observe($("#qb-grid"));
  on("qbsnap", () => { $("#qb-snap").classList.toggle("on", snapOn()); $("#qb-snap").setAttribute("aria-pressed", String(snapOn())); });
  $("#qb-snap").addEventListener("click", () => setSnap(!snapOn()));
  setSnap(snapOn());
  on("lite", () => {
    const active = activeIds();
    const waiting = pendingIds();
    const armed = fxArmed();
    $$("#qb-grid .qbtn[data-id]").forEach((el) => {
      el.classList.toggle("on", active.has(el.dataset.id));
      el.classList.toggle("pending", waiting.has(el.dataset.id));     // waiting for its beat
      if (NEEDS_ARM.has(el.dataset.kind)) el.classList.toggle("needs-arm", !armed);
    });
    updateControls();
    playPictures();
  });
  // a held button must never stay stuck on if the window loses focus
  window.addEventListener("blur", () => {
    for (const [id] of [...held]) {
      const b = quick().buttons.find((x) => x.id === id);
      if (b && b.mode === "hold") press(b, false);
    }
  });
  render(true);
}
