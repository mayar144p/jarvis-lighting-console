// Timecode: the timeline follows the show's clock - MIDI timecode (MTC) on
// the desk's MIDI input, or audio timecode (LTC) heard by this computer.
// Connect -> Timecode, and the timeline's Timecode key while it is there.
import { run } from "../core/actions.js";
import { ltcListening, startLtc, stopLtc } from "./ltcin.js";
import { state, on } from "../core/store.js";
import { h, promptBox, toast } from "../core/ui.js";
import { ways, wire } from "../connect/connectpanes.js";
import { choice } from "../core/menuparts.js";

const now = () => (((state.snap || {}).timeline || {}).transport || {}).timecode || {};
const said = (s) => `${Math.floor(s / 3600)}:${String(Math.floor(s / 60) % 60).padStart(2, "0")}:${String(Math.floor(s % 60)).padStart(2, "0")}`;
const typed = (v) => (String(v).includes(":") ? String(v).split(":").reduce((a, x) => a * 60 + (+x || 0), 0) : +v || 0);

async function follow(ltc) {
  const off = await promptBox(ltc ? "Follow audio timecode" : "Follow MIDI timecode", "The timecode at which the timeline starts",
    said(+now().offset || 0), { ok: "Follow", pic: ltc ? "mic" : "sliders", note: "Hours, minutes and seconds.", picks: ["0:00:00", "1:00:00", "10:00:00"].map((t) => [t, t]) });
  if (off === null) return;
  if (ltc) {
    try { await startLtc(); } catch (err) { toast(err.message || String(err), "bad", 7000); return; }
  } else stopLtc();
  run("timecode", { state: true, offset: typed(off) }, { toast: true });
}

function stop() {
  stopLtc();
  run("timecode", { state: false }, { toast: true });
}

/** How it stands, in a few words. */
export function timecodeLine() {
  const tc = now();
  return !tc.follow ? "off" : tc.running ? `${tc.source || "MTC"} ${tc.time}` : "following, none heard yet";
}
export const timecodeOn = () => !!now().follow;

/** The choices, for a menu (the timeline) or as keys (Connect). */
export const timecodeItems = () => [
  choice("The clock the timeline follows", [["off", "Its own", "music", "You press Play"], ["mtc", "MIDI timecode", "sliders", "MTC, from the desk's MIDI input"], ["ltc", "Audio timecode", "mic", "LTC, a timecode track into this computer's sound input (picked in Sound)"]],
    !now().follow ? "off" : ltcListening() ? "ltc" : "mtc", (k) => ({ off: stop, mtc: () => follow(false), ltc: () => follow(true) })[k]()),
];

let live = null;                        // the panel on the screen follows the show
on("snapshot", () => { if (live && live.line.isConnected) live.paint(); });

export function timecodePanel() {
  const path = h("div"), PICK = { off: stop, mtc: () => follow(false), ltc: () => follow(true) };
  const keys = ways("The clock the timeline follows", [["off", "music", "Its own", "you press Play"], ["mtc", "sliders", "MIDI timecode (MTC)", "from the desk's MIDI input"],
    ["ltc", "mic", "Audio timecode (LTC)", "a timecode track into this computer's sound input"]], (k) => PICK[k]());
  const paint = () => {
    const tc = now(), ltc = tc.follow && ltcListening(), at = !tc.follow ? "off" : ltc ? "ltc" : "mtc";
    for (const b of keys.children) { b.classList.toggle("on", b.dataset.k === at); b.setAttribute("aria-pressed", String(b.dataset.k === at)); }
    path.replaceChildren(wire(["music", "The show's clock", tc.follow && tc.running ? tc.time : "a sound desk, a video server"],
      [ltc ? "LTC" : "MTC", tc.follow ? (tc.running ? "running" : "none heard yet") : "off", tc.follow && tc.running ? "on" : ""],
      ["computer", "The timeline", tc.follow ? "plays along with it" : "plays by its own clock"], ["", "", tc.follow && tc.running ? "on" : ""], ["bulb", "The lights", ""]));
  };
  paint();
  live = { line: path, paint };
  return h("div.out-box", path, h("section", h("h3", "The timeline follows"), keys,
    h("p.ow-word", "It jumps to where the timecode is and plays along, and stops when it stops.")));
}
