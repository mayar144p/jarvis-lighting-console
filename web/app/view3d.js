// The 3D view in the desk's own window: off unless Settings -> Screen & 3D
// turns it on for this computer; a window of its own (HAZE -> Windows and touch -> 3D view,
// its own window: ?window=stage) or ?3d=1 always has it.  Off, three.js is
// never loaded and the panels share the whole screen.
import { $, h, toast } from "./ui.js";
import { icon } from "./icons.js";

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
  const { plotView } = await import("./plot.js");
  wrap.append(h("div.stage-no3d",
    h("div.no3d-says", icon("cube"), h("div", h("b", "This computer can't draw the 3D"),
      h("span", "Everything else works. Here is the room as a plan: pick lights on it, move them, look at it from the front or the side."))),
    plotView({ whole: true }).el));
}

/** For the tools that work in the 3D view: true when it is on; off, it
 *  says how to turn it on. */
export function needs3d(what) {
  if (HAS_3D) return true;
  toast(`${what} needs the 3D view: Settings → Screen & 3D`, "", 5000);
  return false;
}

/** Show the 3D visualiser: the desktop app's own 3D window (opened, or
 *  brought to the front); in a browser, the 3D page in a window of its own. */
export function open3d() {
  const w = window.hazeDesk && window.hazeDesk.win;
  if (w && w.pick) { w.pick("stage"); return; }
  const tab = window.open(`${location.pathname}?window=stage`, "haze-3d");
  if (tab) tab.focus();
}
