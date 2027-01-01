// How fast, as keys to press: each speed with its movement drawn under it
// (the same time in every one, so twice the waves is twice as fast).  The
// tempo panel, a button's own speed and the button editor share them.
import { h } from "../core/ui.js";

export const RATES = [[0.25, "¼×"], [0.5, "½×"], [0.75, "¾×"], [1, "1×"], [1.5, "1½×"], [2, "2×"], [3, "3×"], [4, "4×"]];
export const rateText = (r) => (RATES.find(([v]) => v === r) || [0, `${r}×`])[1];

const NS = "http://www.w3.org/2000/svg";
function wavePic(v) {
  const svg = document.createElementNS(NS, "svg"), line = document.createElementNS(NS, "path"), W = 48, mid = 6, turns = v * 2, pts = [];
  for (let x = 0; x <= W; x += 0.75) pts.push(`${x} ${(mid - 4.5 * Math.sin((x / W) * turns * 2 * Math.PI)).toFixed(2)}`);
  line.setAttribute("d", "M" + pts.join("L"));
  svg.setAttribute("viewBox", `0 0 ${W} 12`);
  svg.setAttribute("aria-hidden", "true");
  svg.append(line);
  return svg;
}

/** The speeds in `only` (all of them without it) as keys, `now` lit.
 *  `el.set(v)` lights another. */
export function rateKeys(label, now, pick, only) {
  const el = h("div.rate-keys", { role: "radiogroup", "aria-label": label }, ...RATES.filter(([v]) => !only || only.includes(v)).map(([v, t]) =>
    h("button", { type: "button", role: "radio", dataset: { v }, onclick: () => { el.set(v); pick(v); } }, h("b", t), wavePic(v))));
  el.set = (v) => { for (const b of el.children) { const on = +b.dataset.v === v; b.classList.toggle("on", on); b.setAttribute("aria-checked", String(on)); } };
  el.set(now);
  return el;
}
