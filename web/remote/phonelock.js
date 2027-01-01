// The phone's own lock: a slide to unlock, and what still works while it is shut.

import { $, note } from "./base.js";
import { dropFaders } from "./fader.js";
import { arranging, setArranging } from "./plan.js";
import { swipe } from "./remote.js";
import { capture, letGoOfAll } from "./tiles.js";

// ------------------------------------------------------------ screen lock
// Against a screen that touches by itself (cracked, wet, sweaty) and a phone
// in a pocket - software can't tell a ghost touch from a real one, so the
// cure is to lock.  One tap on the padlock locks: the buttons, tabs, pages,
// swipes, the ⋯ menu and Release all stop answering, and what this phone
// holds is let go.  Blackout and the master stay live (the safety).  Hold the
// padlock for a second to unlock (a tap only says so - a ghost touch can't
// unlock).  It stays locked through a reload or reopening the app.
const LOCK_KEY = "haze.remote.locked";

const UNLOCK_MS = 1000;

export let locked = false;

try { locked = localStorage.getItem(LOCK_KEY) === "1"; } catch (e) { locked = false; }

// the desk's padlock, shut and open
const LOCK_SHUT = "<svg viewBox=\"0 0 16 16\" width=\"22\" height=\"22\" fill=\"none\" stroke=\"currentColor\" stroke-width=\"1.5\" stroke-linecap=\"round\" stroke-linejoin=\"round\" aria-hidden=\"true\"><rect x=\"3\" y=\"7\" width=\"10\" height=\"7.5\" rx=\"1.5\"/><path d=\"M5.2 7V5a2.8 2.8 0 0 1 5.6 0v2\"/></svg>";

const LOCK_OPEN = "<svg viewBox=\"0 0 16 16\" width=\"22\" height=\"22\" fill=\"none\" stroke=\"currentColor\" stroke-width=\"1.5\" stroke-linecap=\"round\" stroke-linejoin=\"round\" aria-hidden=\"true\"><rect x=\"3\" y=\"7\" width=\"10\" height=\"7.5\" rx=\"1.5\"/><path d=\"M5.2 7V5a2.8 2.8 0 0 1 5.5-.8\"/></svg>";

function setLocked(on) {
  locked = on;
  try { localStorage.setItem(LOCK_KEY, on ? "1" : "0"); } catch (e) { /* this visit only */ }
  if (on) {
    letGoOfAll();
    dropFaders();
    swipe.stop();
    if (arranging) setArranging(false);
    for (const m of document.querySelectorAll(".rm-scrim > *")) m.close();
    if (navigator.vibrate) navigator.vibrate([10, 40, 10]);
  }
  document.body.classList.toggle("rm-locked", on);
  $("#rm-veil").hidden = !on;
  const b = $("#rm-lock");
  b.classList.toggle("on", on);
  // (the desk's padlock, shut or open - not an emoji)
  b.querySelector("span").innerHTML = on ? LOCK_SHUT : LOCK_OPEN;
  b.setAttribute("aria-label", on ? "Locked - hold to unlock" : "Lock the screen");
  b.title = b.getAttribute("aria-label");
}

// while locked, a touch anywhere but the padlock, Blackout and the master
// does nothing - stopped before any button, tab or swipe hears it
const LIVE_WHEN_LOCKED = "#rm-lock, #rm-bo, .rm-master, .rm-connect";

for (const type of ["pointerdown", "pointerup", "click", "touchstart"]) {
  document.addEventListener(type, (e) => {
    if (!locked || (e.target.closest && e.target.closest(LIVE_WHEN_LOCKED))) return;
    e.preventDefault();
    e.stopImmediatePropagation();
    if (type === "pointerdown") note("Locked. Hold the padlock to unlock");
  }, { capture: true, passive: false });
}

/** Once the page is there: the padlock itself, shut if it was left shut. */
export function startLock() {
  const b = $("#rm-lock");
  let t = 0, id = null;
  const stop = () => { if (t) { clearTimeout(t); t = 0; } b.classList.remove("arming"); id = null; };
  b.addEventListener("pointerdown", (e) => {
    e.preventDefault();
    if (!locked) { setLocked(true); return; }          // one tap locks
    id = e.pointerId;
    capture(b, e.pointerId);
    b.classList.add("arming");
    t = setTimeout(() => { t = 0; b.classList.remove("arming"); setLocked(false); note("Unlocked"); }, UNLOCK_MS);
  });
  b.addEventListener("pointerup", (e) => { if (e.pointerId === id) stop(); });
  b.addEventListener("pointercancel", stop);
  b.addEventListener("lostpointercapture", stop);
  b.addEventListener("contextmenu", (e) => e.preventDefault());
  setLocked(locked);
}
