// Where the picked lights hang, in one press: in a row, evenly spaced,
// flipped over.  The light card in the 3D and the plans have the same keys,
// each drawn as the lights would stand.
import { h } from "../core/ui.js";
import { choice, line } from "../core/menuparts.js";

const dot = (x, y) => `M${x} ${y - 1.5}a1.500 1.500 0 1 0 .01 0`;
// seen from above, the stage at the top; heights from the front, over the floor
const STAGE = "M5 3h14";
const FLOOR = "M3 20.500h18";
const ROW = { z: ["Across the stage", "In a row across the stage: the same distance from the front", `${STAGE} ${dot(5, 13)} ${dot(12, 13)} ${dot(19, 13)} M7 13h3 M14 13h3`],
  x: ["Front to back", "In a row front to back: the same place left to right", `${STAGE} ${dot(12, 8)} ${dot(12, 14)} ${dot(12, 20)} M12 10v2 M12 16v2`],
  y: ["Same height", "All at the same height", `${FLOOR} ${dot(5, 7)} ${dot(12, 7)} ${dot(19, 7)} M7 7h3 M14 7h3 M5 11v6 M12 11v6 M19 11v6`] };
const EVEN = { x: ["Left to right", "Evenly spaced left to right, between the outermost two", `${STAGE} ${dot(4, 9)} ${dot(12, 16)} ${dot(20, 11)} M4 20.500h16 M4 19v3 M12 19v3 M20 19v3`],
  z: ["Front to back", "Evenly spaced front to back, between the outermost two", `${STAGE} ${dot(9, 7)} ${dot(16, 13)} ${dot(11, 19)} M4 7v12 M2.500 7h3 M2.500 13h3 M2.500 19h3`],
  y: ["In height", "Evenly spaced in height, between the lowest and the highest", `${FLOOR} ${dot(9, 4)} ${dot(13, 10)} ${dot(17, 16)} M4 4v12 M2.500 4h3 M2.500 10h3 M2.500 16h3`] };
const FLIP = { x: ["Left and right", "Flipped left to right", "M12 3v3 M12 8v3 M12 13v3 M12 18v3 M9 7L3 17h6z M15 7l6 10h-6z"],
  z: ["Front and back", "Flipped front to back", "M3 12h3 M8 12h3 M13 12h3 M18 12h3 M7 9L17 3v6z M7 15l10 6v-6z"],
  mid: ["To the middle", "Moved so their middle is on the room's centre line", "M12 3v18 M3 12h5 M6 9.500l2.500 2.500L6 14.500 M21 12h-5 M18 9.500L15.500 12l2.500 2.500"] };

const keysOf = (label, set, ks, go, cols, off) => {
  const c = choice(label, ks.map((k) => [k, set[k][0], line(set[k][2]), set[k][1]]), null, go, { cols, keep: false });
  return off ? { el: (close) => { const el = c.el(close); for (const b of el.querySelectorAll("button")) b.disabled = true; return el; } } : c;
};
/** The menu's rows.  `n` lights; `axes`: which ways count here (a plan has
 *  two); `row(axis)`, `even(axis)`, `flip(axis | "mid")`. */
export const arrangeItems = ({ n, rows = ["z", "x", "y"], evens = ["x", "z", "y"], flips = ["x", "z"], row, even, flip }) => [
  keysOf("In a row", ROW, rows, row, rows.length),
  keysOf("Evenly spaced", EVEN, evens, even, rows.length, n < 3),
  flips.length ? keysOf("Flipped over", FLIP, flips, flip, rows.length) : null,
];

/** Your room in small, as the audience sees it (the same size however deep it
 *  is), a beam from each light to where it would point: `points` = [[from x,
 *  z, to x, z], ...] (metres). */
export function aimPic(room, points) {
  const own = (room.outline || []).filter((p) => Array.isArray(p) && p.length >= 2);
  const w = room.width || 12, d = room.depth || 10, box = [[(room.cx || 0) - w / 2, room.back || 0], [(room.cx || 0) + w / 2, (room.back || 0) + d]];
  const walls = own.length > 2 ? own : box, xs = walls.map((p) => p[0]), zs = walls.map((p) => p[1]), lx = Math.min(...xs), lz = Math.min(...zs), bw = Math.max(...xs) - lx || 1, bd = Math.max(...zs) - lz || 1;
  const part = (v) => Math.max(0.03, Math.min(0.97, v)), n = (v) => v.toFixed(1);
  // the floor runs from the back wall down to you; what hangs is over it
  const at = (x, z, up = 0) => { const u = part((x - lx) / bw), v = part((z - lz) / bd), half = 17 + 14 * v; return [n(32 + (u - 0.5) * 2 * half), n(17 + 21 * v - up * (13 + 9 * v))]; };
  const beams = points.map((q) => { const a = at(q[0], q[1], 1), b = at(q[2], q[3]); return `<path class="b" d="M${a[0]} ${a[1]}L${n(+b[0] - 2.6)} ${b[1]}h5.2z"/>`; }).join("");
  const ends = [...new Set(points.map((q) => at(q[2], q[3]).join(" ")))].map((e) => { const [x, y] = e.split(" "); return `<ellipse class="t" cx="${x}" cy="${y}" rx="3.4" ry="1.7"/>`; }).join("");
  const lights = points.map((q) => { const [x, y] = at(q[0], q[1], 1); return `<circle class="l" cx="${x}" cy="${y}" r="1.4"/>`; }).join("");
  return h("span.ar-aim", { "aria-hidden": "true", html: `<svg viewBox="0 0 64 40"><path class="w" d="M15 2h34v15H15z"/><path class="f" d="M15 17h34l14 21H1z"/>${beams}${ends}${lights}</svg>` });
}
