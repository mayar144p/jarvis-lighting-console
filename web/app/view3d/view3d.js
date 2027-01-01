// The 3D view in the desk's own window: off unless Settings -> Screen & 3D
// turns it on for this computer; the 3D's own window (3D view, at the foot of
// the pages: ?window=stage) or ?3d=1 always has it.  Off, three.js is
// never loaded and the panels share the whole screen.
import { $, h, toast } from "../core/ui.js";
import { icon } from "../core/icons.js";

const q = new URLSearchParams(location.search);

function saved() {
  try { return localStorage.getItem("haze.3d") === "on"; } catch (e) { return false; }
}

export const HAS_3D = q.get("window") === "stage" || q.get("3d") === "1" || (q.get("3d") !== "0" && saved());

/** Turn the 3D view on or off in this window: the desk reloads. */
export function set3d(on) {
  try { localStorage.setItem("haze.3d", on ? "on" : "off"); } catch (e) { /* private window */ }
  location.reload();
}

/** The 3D, when this window has it (null when it has not). */
export async function stagePanel() {
  return HAS_3D ? import("./stagepanel.js") : null;
}

/** A computer whose graphics can't draw the 3D (no WebGPU or WebGL, or it
 *  failed to start): the room's plan takes its place - lights are picked and
 *  moved on it - and the 3D's own tools go. */
export async function showNo3d() {
  const wrap = $("#stage-wrap");
  if (!wrap || wrap.classList.contains("no-gl")) return;
  wrap.classList.add("no-gl");
  const { plotView } = await import("../room/plot.js");
  wrap.append(h("div.stage-no3d",
    h("div.no3d-says", icon("cube"), h("div", h("b", "This computer can't draw the 3D"),
      h("span", "Everything else works. Here is the room as a plan: pick lights on it, move them, look at it from the front or the side."))),
    plotView({ whole: true }).el));
}

// what the 3D can be asked to do from another page or window
const DOES = {
  arrange: () => import("../room/venuepanel.js").then((m) => m.setArranging(true)),
  truss: (shape) => import("../room/rigdialog.js").then((m) => m.openRigShapes(shape)),
  frame: (heads) => window.hazeStage && window.hazeStage.frame(heads),
};
const ASKED = "haze.3d.ask";

/** Do something in the 3D: here when this window has it, else in the 3D's own
 *  window, which opens (or comes to the front) and carries on from there. */
export function in3d(what, data = null) {
  if (HAS_3D) return DOES[what](data || undefined);
  try { localStorage.setItem(ASKED, JSON.stringify({ what, data, t: Date.now() })); } catch (e) { /* private window: it only opens */ }
  return open3d();
}

// The 3D's own window answers the other windows of this computer: a picture
// of it and its light readings (the Copilot, a report), the lights a pointer
// rests on.  {id, what, data} goes out, {id, says} comes back.
const OWN = q.get("window") === "stage";
const line = typeof BroadcastChannel === "undefined" ? null : new BroadcastChannel("haze.3d");
const ANSWERS = {
  here: () => true,
  photo: (st, side) => st.photo(side),
  lux: async (st, spots) => {
    if (!st.luxReport) return null;
    for (let i = 0; i < 30 && st.lightsSettled && !st.lightsSettled(); i++) await new Promise((ok) => setTimeout(ok, 100));
    return st.luxReport(Array.isArray(spots) ? spots : null);
  },
  frame: (st, heads) => st.frame(heads),
  peek: (st, heads) => (st.setPeek ? st.setPeek(heads) : null),
};
const mine = () => (window.hazeStage && !window.hazeStage.failed ? window.hazeStage : null);
const waiting = new Map();
let there = false, asked = 0;
if (line) {
  line.onmessage = async ({ data: m }) => {
    if (m.id && waiting.has(m.id)) { waiting.get(m.id)(m.says); return; }
    if (!OWN && typeof m.there === "boolean") { there = m.there; return; }
    if (!OWN || !ANSWERS[m.what] || !mine()) return;
    let says = null;
    try { says = await ANSWERS[m.what](mine(), m.data); } catch (e) { console.error(e); }
    if (m.id) line.postMessage({ id: m.id, says });
  };
  if (OWN) window.addEventListener("pagehide", () => line.postMessage({ there: false }));
}

/** Is there a 3D to look at: in this window, or in its own? */
export const sees3d = () => !!mine() || there;

/** Ask the 3D something, wherever it is: null when there is none (or it
 *  doesn't answer). */
export async function ask3d(what, data = null, wait = 6000) {
  if (mine()) return ANSWERS[what](mine(), data);
  if (!line || OWN) return null;
  const id = `${Date.now()}.${Math.random().toString(36).slice(2)}.${++asked}`;
  return new Promise((ok) => {
    const done = (says) => { clearTimeout(t); waiting.delete(id); ok(says); };
    const t = setTimeout(() => done(null), wait);
    waiting.set(id, done);
    line.postMessage({ id, what, data });
  });
}

/** Tell the 3D something that needs no answer: nothing happens without one. */
export function tell3d(what, data = null) {
  if (mine()) ANSWERS[what](mine(), data);
  else if (line && !OWN && there) line.postMessage({ what, data });
}

/** Once per window: the 3D says it is there, and does what was asked of it
 *  while it opened and from then on; the others find out whether there is one. */
export function wire3d() {
  if (!OWN) { ask3d("here", null, 2000).then((y) => { if (y && !mine()) there = true; }); return; }
  if (line && mine()) line.postMessage({ there: true });
  const take = (raw) => {
    let ask = null;
    try { ask = JSON.parse(raw || "null"); localStorage.removeItem(ASKED); } catch (e) { return; }
    if (ask && DOES[ask.what] && Date.now() - ask.t < 60000) DOES[ask.what](ask.data || undefined);
  };
  window.addEventListener("storage", (e) => { if (e.key === ASKED && e.newValue) take(e.newValue); });
  try { take(localStorage.getItem(ASKED)); } catch (e) { /* private window */ }
}

/** Show the 3D visualiser: the desktop app's own 3D window (opened, or
 *  brought to the front); in a browser, the 3D page in a window of its own. */
export function open3d() {
  const w = window.hazeDesk && window.hazeDesk.win;
  if (w && w.pick) { w.pick("stage"); return; }
  // (one that is open already stays as it is: it only comes to the front)
  const tab = window.open("", "haze-3d");
  if (!tab) { toast("The browser held the 3D's window back. Press 3D view, at the foot of the pages.", "", 6000); return; }
  let there = false;
  try { there = tab.location.search.includes("window=stage"); } catch (e) { /* it shows something else */ }
  if (!there) tab.location = `${location.pathname}?window=stage`;
  tab.focus();
}
