// One beam of light in a picture of the room (web/js/stage/roomphoto.js): on
// the Position tab where the lights point now, in "Draw a path" where they
// would go.
import { aimOf, lensOf } from "../rig/rigpic.js";
import { DEG, lerp } from "../../js/stage/lightmath.js";

const RAYS = 28;
export const rgba = (c, a) => `rgba(${c[0] | 0},${c[1] | 0},${c[2] | 0},${Math.max(0, Math.min(1, a)).toFixed(3)})`;

/** Where a light lands in the picture's room: {p: the light, d: its way, at}. */
export const landing = (photo, hd, look) => {
  const p = lensOf(hd), d = look.to ? toward(p, look.to) : aimOf(hd, look.pan, look.tilt, look.span, photo.room);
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
  const a = px(p), edge = [], foot = [];
  for (let i = 0; i < RAYS; i++) {
    const t = (i / RAYS) * Math.PI * 2, c = Math.cos(t) * s, q = Math.sin(t) * s;
    const hit = photo.land(p, norm([d[0] + u[0] * c + v[0] * q, d[1] + u[1] * c + v[1] * q, d[2] + u[2] * c + v[2] * q]));
    foot.push(hit.cut);
    edge.push(px(hit.cut ? [hit.at[0], 0, hit.at[2]] : hit.at));   // (not up a wall you look through: it ends at its foot)
  }
  const mid = px(at);
  if (a[2] <= 0.1 || mid[2] <= 0.1 || edge.some((e) => e[2] <= 0.1)) return;
  const c = look.rgb, A = Math.pow(look.a, 0.75) * k, narrow = Math.max(0.5, Math.min(1.5, 0.22 / Math.max(0.05, half)));
  // The haze it goes through: its outline seen from here.  It thins out by the
  // metre, as a real beam does - so a long throw through a big room doesn't
  // come at you as a white wedge - and melts into the pool where it lands.
  const far = Math.hypot(at[0] - p[0], at[1] - p[1], at[2] - p[2]) || 0.1, sx = mid[0] - a[0], sy = mid[1] - a[1], len = sx * sx + sy * sy;
  if (len > 4) {
    const g = ctx.createLinearGradient(a[0], a[1], mid[0], mid[1]);
    let last = 0;
    for (const f of [0, 0.03, 0.08, 0.16, 0.3, 0.5, 0.75, 1]) {
      const m = far * f, q = px([p[0] + d[0] * m, p[1] + d[1] * m, p[2] + d[2] * m]);
      const t = f === 1 ? 1 : Math.max(last, Math.min(1, ((q[0] - a[0]) * sx + (q[1] - a[1]) * sy) / len));
      last = t;
      g.addColorStop(t, rgba(c, ((0.23 * A * narrow) / (1 + Math.pow(m / 3, 1.35))) * (f === 1 ? 0.12 : f === 0.75 ? 0.75 : 1)));
    }
    ctx.fillStyle = g;
    for (const f of [1, 0.82, 0.62, 0.4]) {
      const hull = outline([[a[0], a[1]], ...edge.map((e) => [mid[0] + (e[0] - mid[0]) * f, mid[1] + (e[1] - mid[1]) * f])]);
      ctx.beginPath(); hull.forEach((q, i) => (i ? ctx.lineTo(q[0], q[1]) : ctx.moveTo(q[0], q[1]))); ctx.closePath(); ctx.fill();
    }
  }
  // Its pool where it lands: as bright as the light has metres to spread over,
  // soft to its edge, and the edge itself, so that you see how big it is.
  const B = A * Math.max(0.14, Math.min(0.62, 0.62 * Math.pow(1.3 / Math.max(0.1, far * s), 0.8)));
  const n = edge.length, mx = edge.reduce((v, e) => v + e[0], 0) / n, my = edge.reduce((v, e) => v + e[1], 0) / n;
  let xx = 0, yy = 0, xy = 0;
  for (const e of edge) { xx += (e[0] - mx) ** 2; yy += (e[1] - my) ** 2; xy += (e[0] - mx) * (e[1] - my); }
  const turn = Math.atan2(2 * xy, xx - yy) / 2, root = Math.hypot((xx - yy) / 2, xy), big = Math.sqrt((2 * ((xx + yy) / 2 + root)) / n), small = Math.sqrt(Math.max(0, (2 * ((xx + yy) / 2 - root)) / n));
  const path = () => { ctx.beginPath(); edge.forEach((q, i) => (i ? ctx.lineTo(q[0], q[1]) : ctx.moveTo(q[0], q[1]))); ctx.closePath(); };
  if (big > 0.5) {
    ctx.save();
    path(); ctx.clip();
    ctx.translate(mx, my); ctx.rotate(turn); ctx.scale(1, Math.max(0.04, small / big));
    const gr = ctx.createRadialGradient(0, 0, 0, 0, 0, big * 1.05);
    gr.addColorStop(0, rgba(c, B)); gr.addColorStop(0.55, rgba(c, 0.62 * B)); gr.addColorStop(1, rgba(c, 0.16 * B));
    ctx.fillStyle = gr; ctx.fillRect(-big * 3, -big * 60, big * 6, big * 120);
    ctx.restore();
    if (big > 9) {                                         // (no edge along the foot of a wall you look through)
      ctx.beginPath();
      for (let i = 0; i < n; i++) { const j = (i + 1) % n; if (!(foot[i] && foot[j])) { ctx.moveTo(edge[i][0], edge[i][1]); ctx.lineTo(edge[j][0], edge[j][1]); } }
      ctx.lineWidth = 1; ctx.strokeStyle = rgba(c, Math.min(0.4 * A, 0.7 * B)); ctx.stroke();
    }
  }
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
