// The knobs every effect has, the same ones in the same order whatever it
// changes: how fast it goes (free, or locked to the beat), how big it is,
// and how it spreads - how far each light is behind the one before it, and
// which way that runs through the room.
import { h } from "../core/ui.js";
import { knob, SPEED_PRESETS, TURN_PRESETS } from "./speedpick.js";

const BEATS = [[0, "free"], [0.25, "¼ beat"], [0.5, "½ beat"], [1, "1 beat"], [2, "2 beats"], [4, "1 bar"], [8, "2 bars"], [16, "4 bars"], [32, "8 bars"]];
export const SPACES = [["", "one light after the other"], ["left-right", "→ left to right"], ["right-left", "← right to left"],
  ["centre-out", "◎ centre out"], ["outside-in", "outside in"], ["stage-out", "↓ from the stage out"], ["back-in", "↑ back to the stage"],
  ["up", "bottom to top"], ["down", "top to bottom"], ["around", "↻ round the room"]];

const picker = (list, value, title, onSet) => {
  const s = h("select.select", { title, "aria-label": title, onchange: () => onSet(s.value) }, ...list.map(([v, l]) => h("option", { value: v }, l)));
  s.value = String(value);
  if (s.selectedIndex < 0) { s.append(h("option", { value }, String(value))); s.value = String(value); }
  return s;
};

/** How fast.  `secs`: a movement counts seconds for a turn, the rest a rate. */
export function speedRow({ value, secs, unit = "×", beats, onSpeed, onBeats }) {
  const lock = picker(BEATS, beats || 0, "Lock it to the beat: one round every …", (v) => onBeats(+v));
  lock.classList.add("fx-beats");
  return h("div.fxr", h("div.fxr-h", h("span.k", "How fast"), h("label.fxr-side", "♩", lock)),
    beats ? h("p.muted.small", "Follows the tempo in the top bar.")
      : secs ? knob({ label: "Seconds for a turn", unit: "s / turn", value, min: 0.5, max: 200, presets: TURN_PRESETS, invert: true,
        minusTitle: "Faster (fewer seconds)", plusTitle: "Slower (more seconds)", onSet: onSpeed })
        : knob({ label: "Speed", unit, value, min: 0.01, max: 20, presets: SPEED_PRESETS, minusTitle: "Slower", plusTitle: "Faster", onSet: onSpeed }));
}

const WORDS = [[0, "All together"], [180, "Half a wave"], [360, "One wave"], [720, "Two waves"]];
export const spreadWord = (deg) => (WORDS.find(([d]) => d === Math.round(deg)) || [0, `${Math.round(deg)}°`])[1];

/** How it spreads: a bar for each light, as high as it is in the wave at one
 *  moment.  Drag across: from all together to two whole waves over them. */
export function spreadGraph({ value, count, onSet }) {
  const n = Math.max(2, Math.min(24, count || 8));
  const bars = Array.from({ length: n }, () => h("i"));
  const word = h("span.sg-word");
  let deg = +value || 0;
  const el = h("div.sgraph", { role: "slider", tabindex: 0, "aria-label": "Spread: how far each light is behind the one before",
    "aria-valuemin": 0, "aria-valuemax": 720, title: "Drag across to spread the effect over the lights · double-click: all together" },
  h("div.sg-bars", ...bars), h("b.sg-at"));
  const draw = () => {
    bars.forEach((b, i) => { b.style.height = `${18 + 82 * (0.5 - 0.5 * Math.cos(2 * Math.PI * (0.35 + (deg / 360) * (i / n))))}%`; });
    el.style.setProperty("--at", `${(deg / 720) * 100}%`);
    el.setAttribute("aria-valuenow", String(Math.round(deg)));
    el.setAttribute("aria-valuetext", spreadWord(deg));
    word.textContent = spreadWord(deg);
  };
  let t = 0;
  const set = (v, now) => {
    deg = Math.max(0, Math.min(720, v));
    draw();
    clearTimeout(t);
    t = setTimeout(() => onSet(Math.round(deg)), now ? 0 : 50);
  };
  // (the round ones hold: a drag settles on half a wave, one, two)
  const snap = (v) => { const near = WORDS.find(([d]) => Math.abs(d - v) < 14); return near ? near[0] : Math.round(v / 5) * 5; };
  el.addEventListener("pointerdown", (e) => {
    if (e.button !== 0) return;
    e.preventDefault(); el.focus({ preventScroll: true });
    el.setPointerCapture(e.pointerId);
    const go = (ev) => { const r = el.getBoundingClientRect(); set(snap(((ev.clientX - r.left) / r.width) * 720)); };
    const up = () => { el.removeEventListener("pointermove", go); el.classList.remove("on"); };
    el.classList.add("on");
    go(e);
    el.addEventListener("pointermove", go);
    el.addEventListener("lostpointercapture", up, { once: true });
  });
  el.addEventListener("dblclick", () => set(0, true));
  el.addEventListener("keydown", (e) => {
    const d = { ArrowRight: 15, ArrowUp: 15, ArrowLeft: -15, ArrowDown: -15, PageUp: 90, PageDown: -90 }[e.key];
    if (e.key === "Home") set(0, true); else if (e.key === "End") set(720, true); else if (d) set(deg + d); else return;
    e.preventDefault();
  });
  draw();
  return { el, word, set: (v) => { if (!el.classList.contains("on")) { deg = +v || 0; draw(); } } };
}

/** The Spread row.  No onSpread: the effect steps light by light by itself. */
export function spreadRow({ value, count, space, onSpread, onSpace, extra }) {
  const g = onSpread ? spreadGraph({ value, count, onSet: onSpread }) : null;
  return h("div.fxr", h("div.fxr-h", h("span.k", "Spread"), g ? g.word : h("span.muted.small", "a step each light")),
    g ? g.el : null,
    onSpace ? h("label.fxr-way", h("span.muted.small", "Runs"), picker(SPACES, space || "", "Which way it runs through the room, by where the lights are", (v) => onSpace(v || null))) : null,
    extra || null);
}
