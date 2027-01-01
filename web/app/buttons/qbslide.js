// A fader on a page of buttons (and on the show surface): the whole tile is
// the fader.  A finger anywhere on it takes hold of the level where it is -
// it never jumps to the finger - and moves it by as much as the finger
// moves; twice quickly on it goes back to its default.  A mouse on the slot
// goes straight there, as everywhere.  A tile taller than it is wide stands
// up, any other lies down.  One finger per fader: a second one is ignored.
import { grab, h } from "../core/ui.js";

const clamp = (v) => Math.max(0, Math.min(100, Math.round(v)));

/** Makes `tile` a fader.  onInput(level) while it moves (throttled by the
 *  caller), onHome() on a double tap.  Gives back {el, set, busy}. */
export function slide(tile, { label, value = 0, onInput, onHome }) {
  const cap = h("i.qs-cap");
  const el = h("div.qslide", { role: "slider", tabindex: 0, "aria-label": label, "aria-valuemin": 0, "aria-valuemax": 100 }, h("i.qs-fill"), cap);
  let level = clamp(value), held = null, last = -1e9;
  const draw = () => { el.style.setProperty("--v", level / 100); el.setAttribute("aria-valuenow", level); };
  // (it stands up when the tile is taller than wide: buttons.css says)
  const tall = () => getComputedStyle(el).getPropertyValue("--tall").trim() === "1";
  // the length the cap travels, and where along it a point is
  const run = () => { const r = el.getBoundingClientRect(), c = cap.getBoundingClientRect(); return tall() ? r.height - c.height : r.width - c.width; };
  const along = (e) => {
    const r = el.getBoundingClientRect(), c = cap.getBoundingClientRect();
    return tall() ? (r.bottom - c.height / 2 - e.clientY) / run() * 100 : (e.clientX - r.left - c.width / 2) / run() * 100;
  };
  const put = (v) => {
    v = clamp(v);
    if (v === level) return;
    level = v;
    draw();
    onInput(level);
  };
  tile.addEventListener("pointerdown", (e) => {
    if (e.button !== 0 || held || e.target.closest("button")) return;
    e.preventDefault();
    grab(tile, e.pointerId);
    tile.classList.add("held");
    const jump = e.pointerType === "mouse" && e.target === el;
    held = { id: e.pointerId, x: e.clientX, y: e.clientY, from: level, moved: false };
    if (jump) { put(along(e)); held.from = level; }
  });
  tile.addEventListener("pointermove", (e) => {
    if (!held || e.pointerId !== held.id) return;
    const d = tall() ? held.y - e.clientY : e.clientX - held.x;
    if (!held.moved && Math.abs(d) < 3) return;
    held.moved = true;
    put(held.from + d / Math.max(40, run()) * 100);
  });
  const end = (e) => {
    if (!held || e.pointerId !== held.id) return;
    const tap = !held.moved && e.type === "pointerup";
    held = null;
    tile.classList.remove("held");
    if (!tap) { last = -1e9; return; }
    const now = performance.now();
    if (now - last < 350) { last = -1e9; onHome(); } else last = now;
  };
  for (const ev of ["pointerup", "pointercancel", "lostpointercapture"]) tile.addEventListener(ev, end);
  el.addEventListener("keydown", (e) => {
    const step = { ArrowUp: 1, ArrowRight: 1, ArrowDown: -1, ArrowLeft: -1, PageUp: 10, PageDown: -10 }[e.key];
    if (step) put(level + step); else if (e.key === "Home") put(0); else if (e.key === "End") put(100); else return;
    e.preventDefault();
    e.stopPropagation();
  });
  tile.addEventListener("wheel", (e) => { e.preventDefault(); put(level + (e.deltaY < 0 ? 1 : -1) * (e.shiftKey ? 10 : 2)); }, { passive: false });
  draw();
  return { el, busy: () => !!held, get: () => level, set(v) { if (held) return; level = clamp(v); draw(); } };
}
