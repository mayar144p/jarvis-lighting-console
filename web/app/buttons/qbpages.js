// The button pages: their names and order, one picture of each, pages from another
// profile, and how many buttons a page holds.

import { groupFadersMenu } from "../play/groupfaders.js";
import { run } from "../core/actions.js";
import { icon as sign } from "../core/icons.js";
import { cards, choice, sw, top } from "../core/menuparts.js";
import { emit } from "../core/store.js";
import { $, confirmBox, count, h, menu, modal, promptBox } from "../core/ui.js";
import { GROUP_TINTS } from "../play/groupcolour.js";
import { openNewPage } from "./qbadd.js";
import { controlTile } from "./qbcontrols.js";
import { labelTile, layoutOf, pageFace, pageName, paintTile, showFace, spanOf, tileContent, tileFit } from "./qbface.js";
import { row, seg } from "./qbform.js";
import { CONTROL } from "./qbkinds.js";
import { slim } from "./qbplace.js";
import {
  arrow, deskLocked, editButtons, editing, folderBack, goTo, leavePanel, locked, page, quick, render, setPage, setSetup,
  setup,
} from "./quickbuttons.js";

// the pages there are: ones with buttons, a name or a grid of their own
// (a page just added and named, still empty, is there too)
export function pagesThere(q = quick()) {
  return new Set([...q.buttons.map((b) => b.page),
    ...Object.entries(q.names || {}).filter(([, v]) => v).map(([k]) => +k),
    ...Object.keys(q.layout || {}).map(Number)].filter((p) => p >= 1));
}

// [page, name] for every page there (1-4 always), for page choosers
export function pageChoices(q = quick()) {
  const there = pagesThere(q);
  const last = Math.max(4, ...there);
  const out = [];
  for (let p = 1; p <= last; p++) if (p <= 4 || there.has(p)) out.push([p, (q.names || {})[p] || `Page ${p}`]);
  return out;
}

export function renderPages() {
  const q = quick();
  const names = q.names || {};
  const used = pagesThere(q);
  const box = $("#qb-pages");
  if (box.querySelector(".qb-tabname")) return;           // (a name is being typed there)
  const pages = [];
  if (folderBack.length) {
    pages.push(h("button.qb-back", { title: `Back to ${pageName(folderBack[folderBack.length - 1])}`,
      onclick: () => { leavePanel(); goTo(folderBack.pop()); render(true); emit("qbpage", page); } }, "◂ Back"));
  }
  for (let p = 1; p <= (q.pages || 32); p++) {
    // pages 1-4 always; later ones once used, or the next free one when setting up
    if (p > 4 && !used.has(p) && p !== page && !(editing && p === Math.max(4, ...used) + 1)) continue;
    // the spare tab after the last page: a new page to start, not a page yet
    const spare = p > 4 && !used.has(p) && p !== page;
    pages.push(h("button" + (p === page ? ".on" : "") + (spare ? ".qb-newpage" : ""), {
      dataset: { page: p },
      title: spare ? "New page: empty, or made for this rig (or drop a button here)"
        : editing ? "Click to open · double-click to rename" : names[p] || `Page ${p}`,
      // (Edit: a button dragged onto a page's tab moves there - qbdrag.js)
      onclick: () => { if (spare) { openNewPage(); return; } folderBack.length = 0; if (p !== page) setPage(p); },
      ondblclick: () => { if (!spare && !locked && !deskLocked()) nameTab(p); },
    }, spare ? "+" : names[p] || String(p)));
  }
  box.replaceChildren(...pages);
}

/** A page's name, typed on its own tab (empty: its number again). */
function nameTab(p) {
  const was = (quick().names || {})[p] || "", tab = $(`#qb-pages [data-page="${p}"]`);
  if (!tab) return;
  let left = false;
  const end = (keep) => {
    if (left) return;
    left = true;
    const v = name.value.trim();
    name.remove();
    render(true);
    if (keep && v !== was) run("quick_page", { page: p, name: v });
  };
  const name = h("input.qb-tabname", { type: "text", maxlength: 16, value: was, placeholder: `Page ${p}`, "aria-label": `Name of page ${p}`,
    onblur: () => end(true), onkeydown: (e) => { e.stopPropagation(); if (e.key === "Enter") end(true); else if (e.key === "Escape") end(false); } });
  tab.replaceWith(name);
  name.focus();
  name.select();
}

// The ⋯ beside the buttons: set them up, let go of them all, another set of
// pages, the lock
export const moreMenu = (anchor) => menu(anchor, moreItems(anchor));

export function moreItems(anchor, onPage = true) {
  const q = quick();
  const now = +(q.quant || 0);
  const opts = [...$("#qb-quant").options].map((o) => [+o.value, o.textContent]);
  const playing = document.body.dataset.mode === "live";
  const beats = opts.map(([v, l]) => [v, v ? l.replace(/ beats?$/i, "") : "Off", null, v ? `They start on the ${v === 1 ? "beat" : l.toLowerCase()}` : "They start at once"]);
  return [
    onPage && !setup && !locked && !deskLocked() && { icon: "pen", label: "Edit these buttons", hint: "opens this page in Buttons", run: editButtons },
    onPage && setup && document.documentElement.dataset.window && { icon: "check", label: "Done editing", run: () => setSetup(false) },
    { icon: "stop", label: "Release buttons", hint: "let go of every latched one", run: () => run("quick_release_all") },
    // (on Buttons, Grid… has this)
    ...(onPage && setup && !document.documentElement.dataset.window ? [] : [choice("The buttons show", SHOWS.map(([k, name, hint]) => [k, name, facePic(k), hint]), showFace(), (k) => setFace(k))]),
    !playing && choice("On the beat", beats, now, (v) => run("quick_quant", { beats: v }, { toast: true }), { cols: 4 }),
    "-",
    // (full screen has it among what is on the screen)
    onPage && playing ? { icon: "sliders", label: "Group faders…", hint: "where, which ones, their order", run: () => groupFadersMenu(anchor) } : null,
    { icon: "pages", label: `Button set: ${q.profile || "Default"}…`, hint: "another set of pages, for another kind of night", run: () => profileMenu(anchor) },
    // (on the page the lock is beside this menu)
    onPage ? null : sw("Lock the layout on this device", "the buttons play, nothing moves", locked, () => $("#qb-lock").click(), { icon: "lock" }),
  ];
}

// the two faces a page of buttons has: the lights in small, or plain colour
export const facePic = (k) => h("span.mx-face", { dataset: { k } }, ...[0, 3, 6, 9].map((n) => h("i", { style: { "--c": GROUP_TINTS[n % GROUP_TINTS.length] } })));

// Button sets: a whole set of pages per kind of show ("Default",
// "Halloween"); one is on the desk at a time
function profileMenu(anchor) {
  const q = quick();
  const cur = q.profile || "Default";
  const go = async (action, params) => {
    const r = await run(action, params, { toast: true });
    if (r.ok) { folderBack.length = 0; goTo(1); render(true); emit("qbpage", page); }
  };
  const named = async (title, start = "") => {
    const n = await promptBox(title, "", start, { ok: "Make it", placeholder: "e.g. Halloween", pic: "pages", note: "A set is all your pages of buttons: change to it for another kind of night." });
    return n && n.trim() ? n.trim() : null;
  };
  const all = q.profiles || ["Default"];
  menu(anchor, [
    top({ pic: "pages", name: cur, small: `Button set in use · ${count((q.buttons || []).length, "button")}`, ...(cur !== "Default" ? { rename: (n) => run("quick_profile", { rename: cur, to: n }, { toast: true }) } : {}) }),
    all.length > 1 ? { head: "Change to" } : null,
    ...all.filter((n) => n !== cur).map((n) => ({ icon: "pages", label: n, run: () => go("quick_profile_use", { name: n }) })),
    { head: "New set" },
    cards([{ icon: "plus", label: "Empty…", hint: "bare pages to fill", run: async () => { const n = await named("Name the new button set"); if (n) go("quick_profile", { new: n }); } },
      { icon: "copy", label: "From these…", hint: "a copy to change", run: async () => { const n = await named("Name the copy", `${cur} copy`); if (n) go("quick_profile", { new: n, copy: true }); } }]),
    ...(cur !== "Default" ? ["-", { icon: "bin", label: `Delete ${cur}…`, danger: true, run: async () => {
      if (await confirmBox(`Delete ${cur}?`, "Its pages and buttons go with it, and the Default ones come back. Undo brings it back.", { ok: "Delete", danger: true, pic: pageShot(page) }))
        go("quick_profile", { delete: cur });
    } }] : []),
  ]);
}

// Buttons -> Pages…: every page in one list - name it, open it, move it up or
// down (its buttons, grid and name go with it; go-to-page buttons, timeline
// clips and sound triggers follow), empty it, add the next one
export function editPages() {
  const body = h("div.qe.pages-list");
  const draw = () => {
    const q = quick();
    const used = pagesThere(q);
    const last = Math.min(q.pages || 32, Math.max(4, page, ...used));
    const rows = [];
    for (let p = 1; p <= last; p++) {
      const n = q.buttons.filter((b) => b.page === p).length;
      const name = h("input.qe-name", { type: "text", maxlength: 16, value: (q.names || {})[p] || "", placeholder: `Page ${p}`,
        onchange: (e) => run("quick_page", { page: p, name: e.target.value.trim() }) });
      rows.push(h("div.page-row" + (p === page ? ".on" : ""),
        h("span.page-n", String(p)), pagePic(q.buttons.filter((b) => b.page === p), layoutOf(p)), h("div.page-says", name, h("small", n ? `${n} button${n === 1 ? "" : "s"}` : "empty")),
        h("button.btn.small.ghost", { title: "Open this page", onclick: () => { close(); folderBack.length = 0; setPage(p); } }, "Open"),
        h("button.btn.small.ghost.icon", { title: "Move up (swap with the page above)", "aria-label": "Move up", disabled: p === 1,
          onclick: async () => { await run("quick_page", { page: p, swap: p - 1 }); if (page === p) goTo(p - 1); else if (page === p - 1) goTo(p); draw(); render(true); } }, arrow("up")),
        h("button.btn.small.ghost.icon", { title: "Move down (swap with the page below)", "aria-label": "Move down", disabled: p >= (q.pages || 32),
          onclick: async () => { await run("quick_page", { page: p, swap: p + 1 }); if (page === p) goTo(p + 1); else if (page === p + 1) goTo(p); draw(); render(true); } }, arrow("down")),
        // any page that is there can go; an empty one without asking
        h("button.btn.small.ghost.icon.danger", { title: "Delete this page's buttons, name and grid (Undo brings them back)", "aria-label": "Delete this page", disabled: !used.has(p),
          onclick: async () => {
            if (n && !(await confirmBox(`Delete ${pageName(p)}?`, `Its ${count(n, "button")} go${n === 1 ? "es" : ""} with it. Undo brings it back.`, { ok: "Delete", danger: true, pic: pageShot(p) }))) return;
            await run("quick_page", { page: p, delete: true }); draw(); render(true);
          } }, sign("bin"))));
    }
    const empty = [...used].filter((p) => p > 1 && !q.buttons.some((b) => b.page === p)).length;
    body.replaceChildren(
      empty ? h("div.pages-tidy", h("span.muted.small", `${empty} page${empty === 1 ? " has" : "s have"} no buttons.`),
        h("button.btn.small", { onclick: async () => { await run("quick_page", { tidy: true }, { toast: true }); if (!quick().buttons.some((b) => b.page === page)) goTo(1); draw(); render(true); } },
          `Remove the empty page${empty === 1 ? "" : "s"}`)) : null,
      ...rows,
      last < (q.pages || 32) ? h("button.btn.small", { onclick: () => { close(); openNewPage(); } }, "Add a page…") : null);
  };
  draw();
  const close = modal({ title: "Pages", body, wide: true, foot: [h("span.grow"), h("button.btn.primary", { onclick: () => close() }, "Done")] });
}

// (a control's own tile, to press as a whole: its parts don't answer)
export function asTile(el, says) {
  Object.assign(el, { title: says.title, tabIndex: 0 });
  Object.assign(el.dataset, says.dataset);
  el.setAttribute("role", "button");
  el.setAttribute("aria-label", says["aria-label"]);
  for (const x of el.children) x.inert = true;
  return el;
}

// A button as it is on its page, only to look at.
export function tileOf(b) {
  if (b.kind === "label") return paintTile(labelTile(b), b);
  return paintTile(CONTROL.has(b.kind) ? controlTile(b) : h("div.qbtn" + (b.kind === "estop" ? ".qestop" : ""), ...tileContent(b)), b);
}

// A page in small: its buttons as they are, each in its place.  `big`: with
// room for their names.
export function pagePic(buttons, { cols, rows }, big = false) {
  const box = h("div.page-map" + (big ? ".named" : ""), { "aria-hidden": "true", inert: true, style: { "--cols": cols, "--rows": rows } });
  const total = cols * rows, used = new Set(), at = new Set(buttons.map((b) => b.slot)), list = [];
  for (const b of [...buttons].sort((a, c) => a.slot - c.slot)) {
    if (b.slot > total || used.has(b.slot)) continue;
    const fit = tileFit(b.slot, spanOf(b), cols, total, (x) => at.has(x) || used.has(x)) || { w: 1, t: 1, take: [] };
    [b.slot, ...fit.take].forEach((x) => used.add(x));
    const el = tileOf(b);
    el.classList.add(...(fit.t > 1 ? ["qbig"] : fit.w > 1 ? ["qwide"] : []));
    el.style.gridColumn = `${(b.slot - 1) % cols + 1} / span ${fit.w}`;
    el.style.gridRow = `${Math.floor((b.slot - 1) / cols) + 1} / span ${fit.t}`;
    list.push({ b, r: [(b.slot - 1) % cols, Math.floor((b.slot - 1) / cols), fit.w, fit.t] });
    box.append(el);
  }
  for (const b of buttons.filter((x) => x.at)) {
    const el = tileOf(b), [x, y, w, t] = b.at;
    el.classList.add("qfree");
    Object.assign(el.style, { left: `${x / cols * 100}%`, top: `${y / rows * 100}%`, width: `${w / cols * 100}%`, height: `${t / rows * 100}%` });
    list.push({ b, r: b.at, at: true });
    box.append(el);
  }
  const [low, narrow] = slim(list, cols, rows);
  if (low.some(Boolean)) box.style.gridTemplateRows = low.map((x) => `minmax(0, ${x ? 0.45 : 1}fr)`).join(" ");
  if (narrow.some(Boolean)) box.style.gridTemplateColumns = narrow.map((x) => `minmax(0, ${x ? 0.62 : 1}fr)`).join(" ");
  for (let i = 1; i <= total; i++) if (!used.has(i)) box.append(h("i", { style: { gridColumn: String((i - 1) % cols + 1), gridRow: String(Math.floor((i - 1) / cols) + 1) } }));
  return box;
}

/** A page as it is now, small: for a question about it. */
export const pageShot = (p) => h("div", pagePic(quick().buttons.filter((b) => b.page === p), layoutOf(p)));

// Buttons -> Grid…: this page's grid
const SHOWS = [["lights", "The lights", "A small picture of what the lights do"], ["solid", "Solid colour", "One colour and the name, no picture"]];

export const setFace = (face, every = true) => run("quick_layout", { page, face, all_pages: every }, { toast: true });

export function editLayout() {
  const cur = layoutOf(page);
  const s = { ...cur, all: false };
  const body = h("div.qe");
  const q = quick();
  const draw = () => {
    const mine = q.buttons.filter((b) => b.page === page);
    const maxRows = Math.floor((q.slots || 144) / s.cols);
    if (s.rows > maxRows) s.rows = maxRows;
    const past = mine.filter((b) => !b.at && b.slot > s.cols * s.rows).length;
    body.replaceChildren(
      pagePic(mine.map((b) => (b.kind === "label" ? b : { ...b, fill: ["lights", "solid", "glow"].includes(b.fill) ? b.fill : s.face || showFace() })), s, true),
      row("Buttons across", seg([4, 5, 6, 8, 10, 12].map((n) => [n, String(n)]), s.cols, (v) => { s.cols = v; draw(); })),
      row("Rows", seg(Array.from({ length: Math.min(12, maxRows) }, (_, i) => [i + 1, String(i + 1)]), s.rows, (v) => { s.rows = v; draw(); })),
      row("Row height", seg([["s", "Small"], ["m", "Medium"], ["l", "Large"], ["xl", "Extra large"],
        ["fit", "Fill", "The rows share the space there is (a full screen gets tall buttons)"]], s.height, (v) => { s.height = v; draw(); }),
        h("span.qe-note", "On Play the page always fills the screen; this is for the strip under Program.")),
      row("Buttons show", seg(SHOWS, s.face || showFace(), (v) => { s.face = v; draw(); })),
      row("", h("label.check", h("input", { type: "checkbox", checked: s.all, onchange: (e) => { s.all = e.target.checked; } }), h("span", "The same on every page"))),
      past ? h("div.qe-note.warn", `${past} button${past === 1 ? " doesn't" : "s don't"} fit and will be hidden, not deleted. Add a row to see ${past === 1 ? "it" : "them"}.`) : null);
  };
  draw();
  const close = modal({
    title: `Size of the grid: ${pageName(page)}`,
    body, wide: true,
    foot: [h("span.grow"), h("button.btn", { onclick: () => close() }, "Cancel"),
      h("button.btn.primary", { onclick: async () => {
        const r = await run("quick_layout", { page, cols: s.cols, rows: s.rows, height: s.height, all_pages: s.all });
        if (r.ok && s.face && (s.all || s.face !== pageFace(page))) await run("quick_layout", { page, face: s.face, all_pages: s.all });
        if (r.ok) close();
      } }, "Save")],
  });
}
