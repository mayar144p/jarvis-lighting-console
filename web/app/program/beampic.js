// Small pictures of what a beam does: how wide, where it is sharp, how much
// the iris leaves, the frost, a prism, how fast it strobes - on the Beam
// tab's keys (programmer.js) and a saved beam without a gobo (palettes.js).
const svg = (inner) => {
  const el = document.createElement("span");
  el.className = "bm-pic";
  el.setAttribute("aria-hidden", "true");
  el.innerHTML = `<svg viewBox="0 0 72 44">${inner}</svg>`;
  return el;
};
const n = (v) => Math.round(v * 10) / 10;

/** `f`: 0 narrow - 1 wide. */
export function zoomPic(f) {
  const w = 4 + f * 26;
  return svg(`<path class="b-lamp" d="M31 3h10v5H31z"/><path class="b-cone" d="M33 9h6L${n(36 + w)} 38H${n(36 - w)}z"/><ellipse class="b-spot" cx="36" cy="38" rx="${n(w)}" ry="${n(1.6 + f * 1.4)}"/>`);
}
/** `f`: 0 sharp near the light - 1 sharp far away. */
export function focusPic(f) {
  const at = 0.18 + f * 0.72;
  const ring = (t, sharp) => `<ellipse class="${sharp ? "b-ring" : "b-soft"}" cx="${n(12 + t * 52)}" cy="22" rx="${n(1.5 + t * 2.4)}" ry="${n(4 + t * 14)}"/>`;
  return svg(`<path class="b-lamp" d="M4 17h7v10H4z"/><path class="b-cone" d="M12 18.500L64 4v36L12 25.500z"/>` + [0.18, 0.54, 0.9].map((t) => ring(t, Math.abs(t - at) < 0.1)).join(""));
}
/** `f`: 0 open - 1 closed. */
export const irisPic = (f) => svg(`<circle class="b-rim" cx="36" cy="22" r="17"/><circle class="b-spot" cx="36" cy="22" r="${n(17 - f * 14)}"/>`);
/** `f`: 0 a hard edge - 1 a soft wash. */
export const frostPic = (f) => svg(f < 0.05 ? '<circle class="b-spot" cx="36" cy="22" r="13"/>'
  : [1, 0.8, 0.6, 0.4, 0.2].map((k) => `<circle class="b-haze" cx="36" cy="22" r="${n(13 + f * 7 * (2 * k - 0.7))}"/>`).join(""));
export const prismPic = (on) => svg(on ? [[36, 12], [27, 28], [45, 28]].map(([x, y]) => `<circle class="b-haze" cx="${x}" cy="${y}" r="9.500"/><circle class="b-line" cx="${x}" cy="${y}" r="9.500"/>`).join("")
  : '<circle class="b-spot" cx="36" cy="22" r="11"/>');

// a laser's pattern, as its fixture file calls it
const LASER = [[/off|black|clos/i, '<circle class="b-rim" cx="36" cy="22" r="12"/>'],
  [/dot|point|star(s|field)|sky/i, [[18, 12], [30, 28], [42, 14], [54, 30], [24, 36], [50, 8]].map(([x, y]) => `<circle class="b-spot" cx="${x}" cy="${y}" r="1.800"/>`).join("")],
  [/circle|ring|tunnel|round|oval/i, '<ellipse class="b-line2" cx="36" cy="22" rx="16" ry="16"/>'],
  [/wave|sine|snake/i, '<path class="b-line2" d="M8 22c5-14 9-14 14 0s9 14 14 0 9-14 14 0 9 14 14 0"/>'],
  [/tri/i, '<path class="b-line2" d="M36 6l17 30H19z"/>'], [/square|rect|box|quad/i, '<path class="b-line2" d="M22 8h28v28H22z"/>'],
  [/grid|net/i, '<path class="b-line2" d="M16 10h40M16 22h40M16 34h40M22 6v32M36 6v32M50 6v32"/>'], [/cross|plus/i, '<path class="b-line2" d="M12 22h48M36 4v36"/>'],
  [/star/i, '<path class="b-line2" d="M36 5l5 12h13l-10 8 4 13-12-8-12 8 4-13-10-8h13z"/>'], [/vert/i, '<path class="b-line2" d="M36 4v36"/>'],
  [/fan|beam|ray|sheet/i, '<path class="b-line2" d="M36 40L10 8M36 40L23 5M36 40V4M36 40L49 5M36 40L62 8"/>'], [/line|horiz|bar|scan/i, '<path class="b-line2" d="M8 22h56"/>'],
  [/text|letter|word/i, '<path class="b-line2" d="M26 36L36 8l10 28M30 27h12"/>']];
export const laserPic = (name) => svg((LASER.find(([re]) => re.test(name || "")) || [0, '<path class="b-line2" d="M12 30C20 2 30 2 36 22s16 20 24-8"/>'])[1]);

/** A slider filled up to where it stands (.fl, .attr-rot in program.css). */
export function filled(input) {
  const draw = () => input.style.setProperty("--p", `${Math.round(((+input.value - +input.min) / ((+input.max - +input.min) || 1)) * 100)}%`);
  input.addEventListener("input", draw);
  draw();
  return input;
}
