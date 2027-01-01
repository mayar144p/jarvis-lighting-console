// See it before you play it: rest the pointer on a cue, a look, a button or
// a palette and the live picture (rigview.js) and the 3D show what it would
// do.  The desk works it out on a copy of itself (app/engine/peek.py): the
// lights, and what is sent to them, never change.
//
// Anything with data-peek='{"cue": 3, "playback": 1}' (or look, button,
// palette + kind, fx + params) is shown while the pointer rests on it.
import { emit, state } from "../core/store.js";
import { request } from "../core/api.js";

const REST_MS = 260, NEXT_MS = 90;             // how long to rest first; once one shows, the next comes quicker
const KEY = "haze.noPeek";
let el = null, timer = 0, ask = null, shownAt = 0;

export const peekOff = () => { try { return localStorage.getItem(KEY) === "1"; } catch (e) { return false; } };
export function setPeek(on) { try { if (on) localStorage.removeItem(KEY); else localStorage.setItem(KEY, "1"); } catch (e) { /* private window */ } if (!on) endPeek(); }

// the 3D in a window of its own is shown the same
let link = null;
try { link = new BroadcastChannel("haze.peek"); } catch (e) { /* an old browser: this window only */ }

/** What is shown instead of the lights now: {name, looks: {head: row}, steps, dt, lights}, or null. */
export const peeking = () => state.peek || null;

function show(d) {
  state.peek = d ? { ...d, looks: Object.fromEntries((d.rows || []).map((r) => [r.n, r])), t0: performance.now() } : null;
  emit("peek", state.peek);
}

function start(what) {
  if (ask) ask.abort();
  ask = new AbortController();
  request("/api/console/peek", what, { signal: ask.signal, timeout: 4000 }).then((d) => {
    ask = null;
    if (!el || !el.isConnected) return;
    shownAt = performance.now();
    show(d);
    if (link) link.postMessage(d);
  }).catch(() => { ask = null; endPeek(); });             // (nothing to show for it: the live lights stay)
}

/** The pointer moved along something that is a line of moments (the light
 *  along the song): what is under it now, at most every so often. */
let movedAt = 0, moveTimer = 0;
export function peekAlong(node, what) {
  node.dataset.peek = JSON.stringify(what);
  if (el !== node || !state.peek || peekOff()) return;          // (it rests first, as on anything else)
  clearTimeout(moveTimer);
  moveTimer = setTimeout(() => { movedAt = performance.now(); if (el === node) start(what); }, Math.max(0, 70 - (performance.now() - movedAt)));
}

/** Back to the live lights. */
export function endPeek() {
  clearTimeout(timer);
  el = null;
  if (ask) { ask.abort(); ask = null; }
  if (!state.peek) return;
  show(null);
  if (link) link.postMessage(null);
}

export function initPeek() {
  if (link) link.onmessage = (e) => show(e.data);
  if (document.documentElement.dataset.window === "stage") return;
  document.addEventListener("pointerover", (e) => {
    if (e.pointerType !== "mouse" && e.pointerType !== "pen") return;       // (a finger has no "resting on it")
    const t = e.target.closest ? e.target.closest("[data-peek]") : null;
    if (t === el) return;
    const quick = state.peek || performance.now() - shownAt < 400;
    clearTimeout(timer);
    if (!t || e.buttons || peekOff()) { if (el) endPeek(); return; }
    el = t;
    timer = setTimeout(() => {
      if (!el || !el.isConnected) { endPeek(); return; }
      let what = null;
      try { what = JSON.parse(el.dataset.peek); } catch (err) { /* not one of ours */ }
      if (what) start(what);
    }, quick ? NEXT_MS : REST_MS);
  });
  // pressed, scrolled away, another window: the live lights are what counts
  document.addEventListener("pointerdown", () => { const was = el; endPeek(); el = was; }, true);
  document.addEventListener("wheel", () => endPeek(), { passive: true, capture: true });
  document.addEventListener("pointerleave", endPeek);
  window.addEventListener("blur", endPeek);
}
