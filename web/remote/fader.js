// One fader, lying (the master) or standing (a group's strip, a cue list's
// level).  It is moved, not jumped to: the finger picks it up wherever it
// lands and the level goes along with it, so a stray touch changes nothing.
// Slide the finger away from the fader while holding it and it moves finer.
// Underneath is an ordinary range input: it holds the value, and a keyboard
// or a screen reader moves that.
const AWAY = 44, FINEST = 0.12, TWICE = 350;
const inHand = new Set();
/** Let go of every fader (the screen locked, the phone put away). */
export function dropFaders() { for (const f of [...inHand]) f(); }
export const faderHeld = () => inHand.size > 0;
document.addEventListener("visibilitychange", () => { if (document.visibilityState === "hidden") dropFaders(); });
window.addEventListener("pagehide", dropFaders);

const LAST = 60;
function steady(fn) {                            // at most one every 60 ms, the last one always
  let t = 0, due = null;
  const run = () => { t = 0; if (due !== null) { const x = due; due = null; fn(x); t = setTimeout(run, LAST); } };
  return (x) => { due = x; if (!t) run(); };
}

/** `box`: what the finger moves on; `rail`: the part its length is measured
 *  by; `input`: its range input; `send(level)`; `show(level)`: the number;
 *  `stands()`: upright; `twice`: two taps bring 100 %. */
export function fader({ box, rail = box, input, send, show = () => {}, stands = () => false, twice = false }) {
  const go = steady(send);
  let quiet = 0;
  const paint = (v) => { box.style.setProperty("--v", String(v / 100)); show(v); };
  const busy = () => { clearTimeout(quiet); input.dataset.busy = "1"; };
  const settle = () => { clearTimeout(quiet); quiet = setTimeout(() => { delete input.dataset.busy; }, 400); };
  /** By the operator: shown at once, sent to the desk. */
  const set = (v) => { v = Math.max(0, Math.min(100, Math.round(v))); busy(); if (+input.value !== v) { input.value = v; paint(v); go(v); } };
  /** By the desk: shown, unless a finger is on it. */
  const live = (v) => { if (input.dataset.busy || +input.value === v) return; input.value = v; paint(v); };

  input.addEventListener("input", () => { busy(); paint(+input.value); go(+input.value); });
  input.addEventListener("change", settle);

  let up = false, id = null, at = 0, x = 0, y = 0, side = 0, far = 0, tapped = 0, moved = false, t0 = 0;
  const end = () => {
    if (id === null) return;
    id = null;
    inHand.delete(end);
    box.classList.remove("held", "fine");
    settle();
  };
  box.addEventListener("pointerdown", (e) => {
    if (id !== null || (e.button !== undefined && e.button > 0)) return;
    id = e.pointerId; x = e.clientX; y = e.clientY; at = +input.value; moved = false; t0 = performance.now();
    up = stands();
    side = up ? e.clientX : e.clientY;
    const r = rail.getBoundingClientRect();
    far = Math.max(60, (up ? r.height : r.width) - 28);
    try { box.setPointerCapture(id); } catch (err) { /* fine */ }
    inHand.add(end);
    box.classList.add("held");
    busy();
  });
  box.addEventListener("pointermove", (e) => {
    if (e.pointerId !== id) return;
    const d = up ? y - e.clientY : e.clientX - x, over = up ? e.clientX - x : e.clientY - y;
    if (!moved) {
      // (a few px before it takes: a tap is no move, and across it is the page scrolling)
      if (Math.abs(over) > 10 && Math.abs(over) > Math.abs(d)) { end(); return; }
      if (Math.abs(d) < 4 || Math.abs(d) < Math.abs(over)) return;
      moved = true;
      x = e.clientX; y = e.clientY;
      return;
    }
    x = e.clientX; y = e.clientY;
    const away = Math.abs((up ? e.clientX : e.clientY) - side);
    const fine = Math.max(FINEST, Math.min(1, 1 / (1 + Math.max(0, away - AWAY) / 40)));
    box.classList.toggle("fine", fine < 0.95);
    at = Math.max(0, Math.min(100, at + d / far * 100 * fine));
    set(at);
  });
  box.addEventListener("pointerup", (e) => {
    if (e.pointerId !== id) return;
    end();
    const now = performance.now();
    if (!twice || moved || now - t0 > 300) { tapped = 0; return; }
    if (now - tapped < TWICE) { tapped = 0; set(100); settle(); if (navigator.vibrate) navigator.vibrate(10); } else tapped = now;
  });
  for (const ev of ["pointercancel", "lostpointercapture"]) box.addEventListener(ev, (e) => { if (e.pointerId === id) end(); });
  box.addEventListener("contextmenu", (e) => e.preventDefault());
  // (once it moves, the page under it stays where it is)
  box.addEventListener("touchmove", (e) => { if (id !== null && e.cancelable && moved) e.preventDefault(); }, { passive: false });
  paint(+input.value);
  return { set, live };
}
