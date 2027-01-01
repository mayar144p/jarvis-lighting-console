// The show surface: the page of buttons on the whole screen, for a touch
// screen (Play -> full screen; the desktop app's Playing window).  Only what
// is played is on it: the page, a key for every page along the foot - where
// the hand is - the tempo, and the output column beside it.  Edit turns the
// same page into something to arrange with a finger: carry a button
// anywhere, or over a page's key to another page; its corner sizes it; Add
// has ready-made ones; the keys of the one picked are along the foot.
// Playing never moves anything: Edit is a key of its own, held when the
// layout is locked.
import { $, $$, h, menu, pressNow, promptBox, confirmBox, count, toast } from "../core/ui.js";
import { run } from "../core/actions.js";
import { on } from "../core/store.js";
import { icon } from "../core/icons.js";
import { choice, keys, sw, top } from "../core/menuparts.js";
import { fixNow } from "../play/fixlater.js";
import { groupFadersMenu } from "../play/groupfaders.js";
import { desk } from "./quickbuttons.js";
import { openAdd, openNewPage } from "./qbadd.js";
import { tap as tapTempo, tempo } from "../music/tempo.js";

const WIN = document.documentElement.dataset.window || "";
const KEY = "haze.surface";
let opt = { cues: true, rig: false };
try { opt = { ...opt, ...JSON.parse(localStorage.getItem(KEY) || "{}") }; } catch { /* private window */ }
const keep = () => { try { localStorage.setItem(KEY, JSON.stringify(opt)); } catch { /* private window */ } };

const onSurface = () => document.body.classList.contains("surface");
let bar = null, sel = null;                 // the foot; the button picked while editing
const TABS = [["buttons", "button", "Buttons"], ["faders", "cues", "Cues"], ["timeline", "wave", "Timeline"], ["groups", "sliders", "Groups"]];

/** The page of buttons on the whole screen. */
async function openSurface({ full = true } = {}) {
  if (onSurface()) return;
  if (!bar) build();
  document.body.classList.add("surface");
  shows();
  if (full && !document.fullscreenElement && document.documentElement.requestFullscreen) await document.documentElement.requestFullscreen().catch(() => {});
  draw();
  window.dispatchEvent(new Event("resize"));
}
function closeSurface() {
  if (!onSurface()) return;
  if (desk.editing()) desk.setup(false);
  document.body.classList.remove("surface", "sf-cues", "sf-rig");
  if (document.fullscreenElement) document.exitFullscreen().catch(() => {});
  window.dispatchEvent(new Event("resize"));
}
function shows() {
  for (const k of ["cues", "rig"]) document.body.classList.toggle(`sf-${k}`, !!opt[k]);
}
const flip = (k) => () => { opt[k] = !opt[k]; keep(); shows(); window.dispatchEvent(new Event("resize")); };

// ---------------------------------------------------------------- the foot
function build() {
  bar = h("div.sf", { id: "sf" }, h("div.sf-pick", { hidden: true }), h("div.sf-bar"));
  $("#playbacks").append(bar);
  // (a page's lamp: something on it is on)
  on("lite", lamps);
  on("snapshot", () => { if (onSurface()) draw(); });
  on("qbpage", () => { pick(null); draw(); });
  window.addEventListener("resize", fit);
  document.addEventListener("fullscreenchange", () => { if (!document.fullscreenElement && onSurface() && !WIN) closeSurface(); });
}
const mode = () => document.body.dataset.bottom || "buttons";
let drawn = "";
function draw() {
  if (!bar || !onSurface()) return;
  const editing = desk.editing(), q = desk.quick(), pages = desk.pages();
  const key = JSON.stringify([editing, desk.snap(), mode(), desk.page(), pages, desk.layout(), desk.locked(), desk.canGoBack(), sel, q.buttons.filter((b) => b.page === desk.page())]);
  if (key === drawn) return;
  drawn = key;
  $(".sf-bar", bar).replaceChildren(...(editing ? editFoot(pages) : playFoot(pages)).filter(Boolean));
  drawPick();
  lamps();
  fit();
}
const keyBtn = (cls, ic, label, fn, more = {}) => h("button.sf-key" + cls, { type: "button", onclick: fn, ...more }, icon(ic), h("span", label));

function pageKeys(pages, editing) {
  const cur = desk.page();
  return h("div.sf-pages", { role: "group", "aria-label": "Button pages" },
    desk.canGoBack() && !editing ? pressNow(h("button.sf-back", { type: "button" }, icon("back"), h("span", "Back")), () => desk.back()) : null,
    ...pages.map(([p, name]) => {
      const b = h("button" + (p === cur ? ".on" : ""), { type: "button", dataset: { page: p }, "aria-current": p === cur ? "page" : null, title: editing && p === cur ? "Name, copy, move or delete this page" : name },
        h("i.sf-lamp"), h("span", name.replace(/^Page (\d+)$/, "$1")), editing && p === cur ? icon("caret") : null);
      if (editing) { b.addEventListener("click", () => (p === desk.page() ? pageMenu(b, p) : desk.setPage(p))); return b; }
      // playing: the page turns the moment it is touched - or, where more pages
      // are waiting than fit, when let go (a swipe over the keys brings those)
      const go = () => { desk.clearBack(); desk.setPage(p); };
      let now = false;
      b.addEventListener("pointerdown", (e) => { now = !e.button && !b.parentElement.matches(".more-l, .more-r"); if (now) go(); });
      b.addEventListener("click", () => { if (!now) go(); now = false; });
      return b;
    }),
    editing ? h("button.sf-new", { type: "button", dataset: { page: desk.freePage() }, "aria-label": "New page", title: "New page: empty, or made for this rig", onclick: openNewPage }, icon("plus")) : null);
}
function playFoot(pages) {
  const m = mode(), live = document.body.dataset.mode === "live";
  const tabs = h("div.sf-tabs", { role: "group", "aria-label": "Show" }, ...TABS.filter(([k]) => k !== "groups" || !live).map(([k, ic, n]) =>
    pressNow(h("button.sf-key" + (k === m ? ".on" : ""), { type: "button", "aria-pressed": String(k === m) }, icon(ic), h("span", n)), () => { $(`#pb-mode [data-mode="${k}"]`).click(); drawn = ""; draw(); })));
  const t = tempo();
  return [tabs, m === "buttons" ? pageKeys(pages, false) : h("div.grow"),
    pressNow(h("button.sf-tempo", { type: "button", title: "Tap it on the beat" }, h("b", t ? t.bpm.toFixed(1) : "–"), h("small", "tap")), () => tapTempo()),
    keyBtn("", "flag", "Fix later", () => fixNow(), { title: "Keep this cue and the time on the Checklist, for tomorrow" }),
    m === "buttons" ? editKey() : null,
    keyBtn("", "eye", "View", (e) => showMenu(e.currentTarget), { "aria-haspopup": "menu" }),
    WIN && !document.fullscreenElement ? keyBtn("", "full", "Desk", closeSurface, { title: "The title bar and the rest again" }) : keyBtn("", "full", "Leave", closeSurface, { title: "Leave full screen" })];
}
// Edit: a tap - or, with the layout locked, held for a second
function editKey() {
  if (desk.deskLocked()) return keyBtn(".sf-edit.locked", "lock", "Locked", () => toast("The desk is locked: leave full screen, then the padlock, top right"));
  if (!desk.locked()) return keyBtn(".sf-edit", "pen", "Edit", () => desk.setup(true));
  const b = keyBtn(".sf-edit.locked", "lock", "Hold: edit", () => {}, { title: "The layout is locked on this device: hold for a second to unlock it" });
  let t = 0;
  const off = () => { clearTimeout(t); b.classList.remove("holding"); };
  b.addEventListener("pointerdown", () => { b.classList.add("holding"); t = setTimeout(() => { off(); desk.lock(false); desk.setup(true); }, 1000); });
  for (const k of ["pointerup", "pointercancel", "pointerleave"]) b.addEventListener(k, off);
  return b;
}
function showMenu(anchor) {
  const also = (k, label, hint, ic) => sw(label, hint, opt[k], flip(k), { icon: ic });
  menu(anchor, [{ head: "Also on this screen" }, also("cues", "Cue lists", "above the buttons", "cues"), also("rig", "Picture of the lights", "what they do now", "bulb"),
    { icon: "sliders", label: "Group faders…", hint: "where, which ones, their order", run: () => groupFadersMenu(anchor) },
    "-", ...desk.menuItems(anchor)]);
}
function editFoot(pages) {
  const lay = desk.layout();
  const step = (name, k, min, max) => h("div.sf-step", { role: "group", "aria-label": name }, h("small", name),
    h("div", h("button", { type: "button", "aria-label": `${name}: one less`, disabled: lay[k] <= min, onclick: () => size(k, lay[k] - 1) }, "−"), h("b", String(lay[k])),
      h("button", { type: "button", "aria-label": `${name}: one more`, disabled: lay[k] >= max, onclick: () => size(k, lay[k] + 1) }, "+")));
  const snap = keyBtn(".sf-snap" + (desk.snap() ? ".on" : ""), "magnet", "Snap", () => { desk.setSnap(!desk.snap()); }, { "aria-pressed": String(desk.snap()),
    title: "Lit: buttons go to the page's places, or right beside one that stands free. Off: a button stays wherever you let go of it" });
  return [keyBtn(".sf-add", "plus", "Add", () => openAdd()), h("div.sf-key.sf-bin.sf-drop.danger", icon("clear"), h("span", "Remove")), keyBtn("", "undo", "Undo", () => run("undo", {}, { toast: true })), snap,
    pageKeys(pages, true), step("Across", "cols", 2, 12), step("Rows", "rows", 1, 12),
    h("button.btn.primary.sf-done", { type: "button", onclick: () => desk.setup(false) }, "Done")];
}
const size = (k, v) => run("quick_layout", { page: desk.page(), [k]: v, keep: true });

function pageMenu(anchor, p) {
  const pages = desk.pages().map(([n]) => n), i = pages.indexOf(p), mine = desk.quick().buttons.filter((b) => b.page === p).length;
  const swap = async (to) => { const r = await run("quick_page", { page: p, swap: to }); if (r.ok) desk.setPage(to); };
  menu(anchor, [
    top({ pic: "pages", name: (desk.quick().names || {})[p] || "", placeholder: `Page ${p}`, small: `Page ${i + 1} of ${pages.length} · ${count(mine, "button")}`, rename: (name) => run("quick_page", { page: p, name }) }),
    keys([{ icon: "prev", label: "Move left", disabled: i <= 0, run: () => swap(pages[i - 1]) }, { icon: "next", label: "Move right", disabled: i >= pages.length - 1, run: () => swap(pages[i + 1]) },
      { icon: "copy", label: "Copy this page", disabled: !mine, run: async () => { const r = await run("quick_page", { page: p, copy: true }); if (r.ok) desk.setPage(r.page); } }]),
    choice("This page shows", [["lights", "The lights", desk.facePic("lights"), "Pictures of the lights on this page"], ["solid", "Solid colours", desk.facePic("solid"), "Solid colours on this page (every page: View)"]], desk.face(), (k) => desk.setFace(k, false)),
    "-",
    { icon: "bin", label: "Delete this page", danger: true, disabled: !mine && !(desk.quick().names || {})[p], run: async () => {
      if (mine && !(await confirmBox(`Delete ${desk.pageName(p)}?`, `Its ${count(mine, "button")} go${mine === 1 ? "es" : ""} with it. Undo brings it back.`, { ok: "Delete", danger: true, pic: desk.pageShot(p) }))) return;
      if ((await run("quick_page", { page: p, delete: true })).ok) desk.setPage(pages[Math.max(0, i - 1)] || 1);
    } }]);
}
// what is on, page by page: a key's lamp is lit while a button on it is on
function lamps() {
  if (!onSurface()) return;
  const act = desk.active(), on2 = new Set(desk.quick().buttons.filter((b) => act.has(b.id)).map((b) => b.page));
  for (const b of $$(".sf-pages [data-page]", bar)) b.classList.toggle("lit", on2.has(+b.dataset.page));
  const t = tempo(), bpm = $(".sf-tempo b", bar);
  if (bpm && t && bpm.textContent !== t.bpm.toFixed(1)) bpm.textContent = t.bpm.toFixed(1);
}
// the page keys share the width; when they get too narrow to read they take a
// second row, and past that the rest is a swipe away
function fit() {
  const box = bar && $(".sf-pages", bar);
  if (!box || !box.clientWidth) return;
  box.classList.remove("two");
  box.classList.toggle("two", box.scrollWidth > box.clientWidth + 2);
  const cur = $(".on", box);                          // the page that is open, and its neighbours, in sight
  if (cur) box.scrollLeft = cur.offsetLeft - box.offsetLeft - (box.clientWidth - cur.offsetWidth) / 2;
  const edges = () => { box.classList.toggle("more-l", box.scrollLeft > 2); box.classList.toggle("more-r", box.scrollLeft + box.clientWidth < box.scrollWidth - 2); };
  box.onscroll = edges;
  edges();
}

// ------------------------------------------------- the button that is picked
/** A press on a place while editing: a button is picked, an empty place is
 *  where Add puts the next one. */
export function pick(b, slot = 0) {
  // (its settings are open: those of the one tapped now)
  if (b && desk.editorOpen()) { desk.openEditor(b.slot, b); return; }
  sel = b ? b.id : null;
  desk.mark(b ? b.slot : slot);
  drawn = "";
  if (!b && slot) openAdd(slot);
  draw();
}
function drawPick() {
  const box = $(".sf-pick", bar), b = desk.editing() && sel && desk.quick().buttons.find((x) => x.id === sel);
  box.hidden = !b;
  if (!b) { sel = null; return; }
  desk.mark(b.slot);
  const [w, hh] = desk.span(b), lay = desk.layout();
  // (one that stands free grows by halves, and has a key back to the grid)
  const by = b.at ? 0.5 : 1, [c, r] = b.at || [(b.slot - 1) % lay.cols, Math.floor((b.slot - 1) / lay.cols)], words = b.kind === "label";
  const tidy = (v) => String(Math.round(v * 100) / 100), next = (v, d) => (d > 0 ? Math.floor(v / by + 0.01) + 1 : Math.ceil(v / by - 0.01) - 1) * by;
  const step = (name, v, max, set) => h("div.sf-step", { role: "group", "aria-label": name }, h("small", name),
    h("div", h("button", { type: "button", "aria-label": `${name}: smaller`, disabled: v <= by, onclick: () => set(next(v, -1)) }, "−"), h("b", tidy(v)), h("button", { type: "button", "aria-label": `${name}: bigger`, disabled: v >= max - 0.01, onclick: () => set(Math.min(max, next(v, 1))) }, "+")));
  const set = (more) => run("quick_set", { page: b.page, slot: b.slot, button: { ...desk.bare(b), ...more } });
  box.replaceChildren(
    h("div.sf-who", h("div.sf-pic", desk.tileOf(b)), h("div", h("b", b.label), h("small", words ? "Words on the page" : desk.says(b)))),
    words ? keyBtn("", "pen", "Text…", () => desk.openText(b)) : keyBtn("", "sliders", "Set up…", () => desk.openEditor(b.slot, b)),
    words ? null : keyBtn("", "pen", "Name", async () => { const n = await promptBox("Name the button", "", b.label, { ok: "Save", pic: h("div", desk.tileOf(b)) }); if (n && n.trim()) set({ label: n.trim() }); }),
    b.kind === "colour" ? null : h("button.sf-key", { type: "button", "aria-haspopup": "menu", onclick: (e) => tintMenu(e.currentTarget, b, set) }, h("i.sf-dot", { style: b.tint ? { "--c": b.tint } : {} }), h("span", "Colour")),
    step("Wide", w, lay.cols - c, (v) => desk.resize(b, v, hh)), step("High", hh, lay.rows - r, (v) => desk.resize(b, w, v)),
    b.at ? keyBtn("", "grid", "To the grid", async () => { const n = await run("quick_move", { page: b.page, slot: b.slot, to_page: b.page, to_slot: Math.min(lay.rows - 1, Math.round(r)) * lay.cols + Math.min(lay.cols - 1, Math.round(c)) + 1, room: true }); if (n.ok) { sel = n.id; desk.placed(n); drawn = ""; draw(); } }) : null,
    keyBtn("", "copy", "Copy", async () => { const r2 = await desk.duplicate(b); if (r2 && r2.ok) { sel = r2.id; drawn = ""; draw(); } }),
    keyBtn(".danger.sf-bin", "clear", "Remove", () => desk.remove(b)),
    h("button.icon-x", { type: "button", "aria-label": "Nothing picked", onclick: () => pick(null) }, "×"));
}
const tintMenu = (anchor, b, set) => desk.pickColour(anchor, b.tint || "", (c) => set({ tint: c || null }));

export function initSurface() {
  const key = $("#qb-full");
  key.addEventListener("click", () => openSurface());
  $("#qb-fix").addEventListener("click", () => fixNow());
  on("qbsetup", () => { sel = null; drawn = ""; draw(); });
  on("qbsnap", () => draw());
  desk.onPick((b, slot) => (onSurface() ? (pick(b, slot), true) : false));
  if (WIN !== "playbacks") return;
  // the Playing window on its own screen, filling it: the surface by itself
  const full = matchMedia("(display-mode: fullscreen)");
  const go = () => { if (full.matches) openSurface({ full: false }); };
  full.addEventListener("change", go);
  go();
}
