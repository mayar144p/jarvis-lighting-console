// The meter beside the grand master: how much light the rig gives right now
// and in what colours - so a master at full with nothing coming out is seen
// at once.  The bar is the average level of the lights that make light, its
// height split between the colours they are in, the most of it at the foot.
import { state, on } from "../core/store.js";
import { $, h } from "../core/ui.js";

const STEPS = 6;
let last = "", queued = false;

// near colours count as one: each part of red, green and blue in a few steps
function mix() {
  const by = new Map();
  let sum = 0, n = 0;
  for (const hd of (state.snap && state.snap.patch) || []) {
    const lk = (state.looks || {})[hd.head_no];
    if (!lk || !lk.hex) continue;
    n++;
    if (!(lk.a > 0.01)) continue;
    sum += lk.a;
    const v = [1, 3, 5].map((i) => parseInt(lk.hex.slice(i, i + 2), 16)), k = v.map((x) => Math.round(x / 51)).join(",");
    const g = by.get(k) || { a: 0, hex: lk.hex };
    g.a += lk.a;
    by.set(k, g);
  }
  return { level: n ? sum / n : 0, parts: [...by.values()].sort((a, b) => b.a - a.a).slice(0, STEPS), n };
}

function draw() {
  queued = false;
  const el = $("#gm-meter");
  if (!el) return;
  const m = mix(), all = m.parts.reduce((s, p) => s + p.a, 0) || 1, pct = Math.round(m.level * 50) * 2;
  const key = pct + "|" + m.parts.map((p) => p.hex + Math.round((p.a / all) * 10)).join();
  if (key === last) return;
  last = key;
  el.title = m.n ? `The rig gives ${Math.round(m.level * 100)}% of its light` : "";
  el.firstChild.style.height = `${pct}%`;
  el.firstChild.replaceChildren(...m.parts.map((p) => { const i = h("b"); i.style.background = p.hex; i.style.flexGrow = String(p.a / all); return i; }));
}

export function initOutMeter() {
  const go = () => { if (!queued) { queued = true; requestAnimationFrame(draw); } };
  on("looks", go);
  on("snapshot", go);
}
