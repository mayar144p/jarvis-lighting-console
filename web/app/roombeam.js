// One beam of light in a picture of the room (web/js/stage/roomphoto.js): on
// the Position tab where the lights point now, in "Draw a path" where they
// would go.
import { aimOf } from "./rigpic.js";
import { DEG, lerp } from "../js/stage/lightmath.js";

const RAYS = 20;
export const rgba = (c, a) => `rgba(${c[0] | 0},${c[1] | 0},${c[2] | 0},${Math.max(0, Math.min(1, a)).toFixed(3)})`;

/** Where a light lands in the picture's room: {p: the light, d: its way, at}. */
export const landing = (photo, hd, look) => {
  const p = [+hd.x || 0, +hd.y || 0, +hd.z || 0], d = look.to ? toward(p, look.to) : aimOf(hd, look.pan, look.tilt, look.span, photo.room);
  return { p, d, ...photo.land(p, d) };
};
const toward = (p, to) => { const d = to.map((v, i) => v - p[i]), l = Math.hypot(...d) || 1; return d.map((v) => v / l); };

/** A beam as it is in the room: from its light to where each edge of it lands
 *  (a round on the floor, bent over the edge of the stage, up a wall). */
export function beam(photo, ctx, px, hd, look, k) {
  const { p, d, at } = landing(photo, hd, look), ph = hd.photo || {}, bm = (hd.body || {}).beam || {};
  const min = ph.beam || (ph.lens && ph.lens[0]) || bm.min || 20, max = ph.beam || (ph.lens && ph.lens[1]) || bm.max || min;
  const zoom = look.zoom === undefined || look.zoom === null ? (max > min ? 0.25 : 0) : look.zoom;
  const half = Math.min(1.0, (lerp(min, max, zoom) / 2) * DEG), s = Math.tan(half);
  const u0 = Math.abs(d[1]) < 0.9 ? [0, 1, 0] : [1, 0, 0];
  const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
  const norm = (v) => { const n = Math.hypot(...v) || 1; return v.map((x) => x / n); };
  const u = norm(cross(d, u0)), v = cross(d, u);
  const a = px(p), edge = [];
  for (let i = 0; i < RAYS; i++) {
    const t = (i / RAYS) * Math.PI * 2, c = Math.cos(t) * s, q = Math.sin(t) * s;
    const hit = photo.land(p, norm([d[0] + u[0] * c + v[0] * q, d[1] + u[1] * c + v[1] * q, d[2] + u[2] * c + v[2] * q]));
    edge.push(px(hit.at));
  }
  const mid = px(at);
  if (a[2] <= 0.1 || mid[2] <= 0.1 || edge.some((e) => e[2] <= 0.1)) return;
  const c = look.rgb, A = Math.pow(look.a, 0.75) * k, narrow = Math.max(0.5, Math.min(1.5, 0.22 / Math.max(0.05, half)));
  // the haze it goes through: its outline seen from here
  const g = ctx.createLinearGradient(a[0], a[1], mid[0], mid[1]);
  g.addColorStop(0, rgba(c, 0.5 * A * narrow)); g.addColorStop(0.3, rgba(c, 0.24 * A * narrow)); g.addColorStop(1, rgba(c, 0.05 * A * narrow));
  ctx.fillStyle = g;
  for (const f of [1, 0.62]) {
    const hull = outline([[a[0], a[1]], ...edge.map((e) => [mid[0] + (e[0] - mid[0]) * f, mid[1] + (e[1] - mid[1]) * f])]);
    ctx.beginPath(); hull.forEach((q, i) => (i ? ctx.lineTo(q[0], q[1]) : ctx.moveTo(q[0], q[1]))); ctx.closePath(); ctx.fill();
  }
  // its pool where it lands
  const R = Math.max(4, ...edge.map((e) => Math.hypot(e[0] - mid[0], e[1] - mid[1])));
  const gr = ctx.createRadialGradient(mid[0], mid[1], 0, mid[0], mid[1], R);
  const B = A * Math.max(0.3, Math.min(1, Math.sqrt(45 / R)));                   // the wider it is spread, the thinner
  gr.addColorStop(0, rgba(c, 0.6 * B)); gr.addColorStop(0.6, rgba(c, 0.36 * B)); gr.addColorStop(1, rgba(c, 0.1 * B));
  ctx.fillStyle = gr;
  ctx.beginPath(); edge.forEach((q, i) => (i ? ctx.lineTo(q[0], q[1]) : ctx.moveTo(q[0], q[1]))); ctx.closePath(); ctx.fill();
  const gl = ctx.createRadialGradient(a[0], a[1], 0, a[0], a[1], 9);
  gl.addColorStop(0, rgba(c.map((x) => x + (255 - x) * 0.7), 0.9 * A)); gl.addColorStop(1, rgba(c, 0));
  ctx.fillStyle = gl; ctx.beginPath(); ctx.arc(a[0], a[1], 9, 0, 7); ctx.fill();
}

// the smallest shape round some points
function outline(pts) {
  const p = [...pts].sort((a, b) => a[0] - b[0] || a[1] - b[1]);
  const turn = (o, a, b) => (a[0] - o[0]) * (b[1] - o[1]) - (a[1] - o[1]) * (b[0] - o[0]);
  const half = (list) => { const out = []; for (const q of list) { while (out.length > 1 && turn(out[out.length - 2], out[out.length - 1], q) <= 0) out.pop(); out.push(q); } out.pop(); return out; };
  return [...half(p), ...half([...p].reverse())];
}
