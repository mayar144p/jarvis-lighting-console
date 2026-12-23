// The small picture on a button: its lights as beams, left to right, in the
// colours they get and doing what the effect does - so a page of buttons is
// read at a glance, not word by word.  The desk says which lights and colours
// (`pic`, engine _quick_pic); everything else is drawn here from the button.
import { h } from "./ui.js";

const RAINBOW = ["#ff2020", "#ff8a00", "#ffe100", "#2be04a", "#00d0ff", "#2850ff", "#8a2be2", "#ff2fb0", "#ff2020"];
const OWN = "var(--pic-own)";                  // a light that keeps its own colour
const dark = (c) => /^#0{6}$/.test(c || "");

// which way each beam leans, degrees, for the movements (i of n lights)
const mid = (i, n) => (n > 1 ? (i / (n - 1)) * 2 - 1 : 0);
const LEAN = {
  circle: (i, n) => Math.sin((i / Math.max(1, n)) * Math.PI * 2) * 20,
  figure_eight: (i, n) => Math.sin((i / Math.max(1, n)) * Math.PI * 4) * 20,
  pan_sweep: () => 18,
  fan_pan: (i, n) => mid(i, n) * -24,
  tilt_bounce: () => 0,
  range: (i, n) => (i % 2 ? 18 : -18),
};
const MOVING = new Set([...Object.keys(LEAN), "roam", "tilt_fan"]);
const moves = (fx) => MOVING.has(fx) || fx.startsWith("shape:");

/** The picture of a button as an element, or null when it has none (a GO, a
 *  heading, a fader).  `b` as the desk sends it, or the editor's own copy
 *  with a `pic` of its own. */
export function lookPic(b) {
  const pic = b.pic;
  if (!pic || !pic.lights || !pic.lights.length) return null;
  const fx = pic.fx || [];
  const n = pic.lights.length;
  const params = (b.kind === "fx" ? b.params : ((b.fx_list || []).find((f) => (f.params || {}).colours) || {}).params) || {};
  const colours = params.colours && params.colours.length ? params.colours : null;
  const off = !!b.kill;
  const el = h("span.qpic" + (b.hz ? ".strobe" : "") + (b.kind === "kill" || off ? ".dark" : ""), { "aria-hidden": "true" });
  el.style.setProperty("--n", n);
  const move = fx.find(moves);
  if (move) el.classList.add("moves");
  const level = b.dim !== undefined ? b.dim : b.kind === "flash" || b.kind === "custom" ? b.level : undefined;
  pic.lights.forEach((c, i) => {
    let col = c || OWN, bright = level === undefined ? 1 : Math.max(0.18, level / 100);
    if (fx.includes("rainbow")) col = RAINBOW[Math.round((i / Math.max(1, n - 1)) * (RAINBOW.length - 1))];
    else if (fx.includes("alternate")) col = (colours || ["#ff2020", "#2850ff"])[i % (colours ? colours.length : 2)];
    else if (fx.includes("colour_chase")) { const set = colours || ["#ff2020", "#2be04a", "#2850ff"]; col = set[Math.floor(i / 2) % set.length]; }
    else if (colours) col = colours[i % colours.length];
    if (fx.includes("dimmer_chase")) bright = [1, 0.55, 0.2][i % 3];
    else if (fx.some((f) => ["breathe", "pulse"].includes(f))) bright = 0.4 + 0.6 * Math.abs(Math.sin(((i + 0.5) / n) * Math.PI));
    else if (fx.some((f) => ["sparks", "strobe_random"].includes(f))) bright = i % 3 === 1 ? 1 : 0.2;
    else if (fx.some((f) => f.startsWith("step:"))) bright = i % 2 ? 0.3 : 1;
    const beam = h("i" + (dark(c) || off || b.kind === "kill" ? ".out" : ""));
    beam.style.setProperty("--b", col);
    beam.style.opacity = bright;
    if (move) {
      beam.style.setProperty("--lean", `${(LEAN[move] || LEAN.circle)(i, n).toFixed(1)}deg`);
      beam.style.setProperty("--at", `${(-i * 0.22).toFixed(2)}s`);
    }
    el.append(beam);
  });
  return el;
}
