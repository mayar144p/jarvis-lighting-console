// Arrange's one side panel: Add, Draw and Room, and in the same place the
// settings of whatever is picked in the room - so the room is always in
// view.  A form that would be a window anywhere else (Shape and size, the
// rigging library, the plot check...) opens in the panel while arranging:
// `sheet()` takes what `modal()` takes and picks the right one.
import { $, $$, h, modal } from "./ui.js";

let open = false;
let tab = "add";
let top = "tab";                 // what the panel shows: "tab" | "sheet" | "item"
let sheets = [];                 // forms opened on top of one another
let paintTab = () => {};
let hasItem = () => false;

export const arrangeOpen = () => open;

function show() {
  if (top === "sheet" && !sheets.length) top = hasItem() ? "item" : "tab";
  if (top === "item" && !hasItem()) top = sheets.length ? "sheet" : "tab";
  $("#arr-tab").hidden = top !== "tab";
  $("#arr-sheet").hidden = top !== "sheet";
  $("#arr-item").hidden = top !== "item";
  $$("#arr-tabs button").forEach((b) => {
    const on = top === "tab" && b.dataset.arr === tab;
    b.classList.toggle("on", on);
    b.setAttribute("aria-selected", String(on));
  });
  if (top === "sheet") {
    const el = sheets[sheets.length - 1].el;
    if ($("#arr-sheet").firstChild !== el) $("#arr-sheet").replaceChildren(el);
  }
}

/** One of the three tabs (what is open on top of it goes). */
export function showTab(k = tab) {
  tab = k;
  top = "tab";
  for (const s of sheets.splice(0)) if (s.onClose) s.onClose();
  paintTab(tab);
  show();
  $("#arr-tab").scrollTop = 0;
}

/** The picked item changed: its settings come to the front; nothing picked:
 *  back to what was there. */
export function itemPicked(fresh) {
  if (!open) return;
  if (fresh && hasItem()) top = "item";
  show();
}

/** Redraw the tab in view (the room changed). */
export function repaint() { if (open && top === "tab") paintTab(tab); }

/** A form: in the panel while arranging, a window otherwise. */
export function sheet(opts) {
  if (!open) return modal(opts);
  const { title, body, foot, onClose } = opts;
  const me = { onClose };
  const close = () => {
    const i = sheets.indexOf(me);
    if (i < 0) return;
    sheets.splice(i, 1);
    if (onClose) onClose();
    if (top === "sheet" && !sheets.length && !hasItem()) paintTab(tab);
    show();
  };
  me.close = close;
  me.el = h("div.arr-form", { role: "group", "aria-label": title },
    h("div.arr-bar", h("button.btn.small.ghost", { type: "button", title: "Back (Esc)", onclick: close }, "‹ Back"), h("h3", title)),
    h("div.arr-body", body),
    foot ? h("div.arr-foot", foot) : null);
  sheets.push(me);
  top = "sheet";
  show();
  return close;
}

/** Esc, and Back: one step back.  False when there is nowhere to go back to. */
export function arrangeBack(letGo) {
  if (top === "sheet" && sheets.length) { sheets[sheets.length - 1].close(); return true; }
  if (top === "item" && hasItem()) { letGo(); return true; }
  return false;
}

export function setPanel(on) {
  open = !!on;
  $("#arrange-panel").hidden = !open;
  if (open) showTab(tab);
  else { for (const s of sheets.splice(0)) if (s.onClose) s.onClose(); top = "tab"; }
}

export function initArrangePanel({ paint, item, letGo }) {
  paintTab = paint;
  hasItem = item;
  $$("#arr-tabs button").forEach((b) => b.addEventListener("click", () => { letGo(); showTab(b.dataset.arr); }));
  $("#arr-back").addEventListener("click", () => arrangeBack(letGo));
}
