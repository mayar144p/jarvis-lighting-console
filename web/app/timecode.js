// Timecode: the timeline follows the show's clock - MIDI timecode (MTC) on
// the desk's MIDI input, or audio timecode (LTC) heard by this computer.
// Connect -> Timecode, and the timeline's Timecode key while it is there.
import { run } from "./actions.js";
import { ltcListening, startLtc, stopLtc } from "./ltcin.js";
import { state, on } from "./store.js";
import { h, promptBox, toast } from "./ui.js";

const now = () => (((state.snap || {}).timeline || {}).transport || {}).timecode || {};
const typed = (v) => (String(v).includes(":") ? String(v).split(":").reduce((a, x) => a * 60 + (+x || 0), 0) : +v || 0);

async function follow(ltc) {
  const off = await promptBox(ltc ? "Follow audio timecode" : "Follow MIDI timecode",
    "The timecode where the timeline starts (seconds, or h:mm:ss)", now().offset ? String(now().offset) : "0", { ok: "Follow" });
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
  { label: "Follow MIDI timecode (MTC)", hint: "from the desk's MIDI input", run: () => follow(false) },
  { label: "Follow audio timecode (LTC)", hint: "a timecode track into this computer's sound input (picked in Sound)", run: () => follow(true) },
  { label: "Don't follow timecode", disabled: !now().follow && !ltcListening(), run: stop },
];

let live = null;                        // the panel on the screen follows the show
on("snapshot", () => { if (live && live.line.isConnected) live.paint(); });

export function timecodePanel() {
  const line = h("b"), keys = h("div.row-btns");
  const paint = () => {
    line.textContent = !now().follow ? "Not following" : now().running ? `Following ${timecodeLine()}` : "Following: none heard yet";
    keys.replaceChildren(...timecodeItems().map((x) => h("button.btn", { type: "button", title: x.hint || "", disabled: x.disabled, onclick: x.run }, x.label)));
  };
  paint();
  live = { line, paint };
  return h("div.field", h("p", line), keys,
    h("p.muted.small", "The timeline jumps to where the timecode is and plays along, and stops when it stops. "
      + "MIDI timecode comes in on the MIDI input picked in MIDI controllers."));
}
