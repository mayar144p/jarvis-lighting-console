// The sums of the room's drawing board: corners in metres, [x, z], going
// round.  No page in here, so the self-test runs them on their own.
const r3 = (v) => Math.round(v * 1000) / 1000;
export const lengthOf = (a, b) => Math.hypot(b[0] - a[0], b[1] - a[1]);
export const boxOf = (pts) => {
  const xs = pts.map((p) => p[0]), zs = pts.map((p) => p[1]);
  return { x0: Math.min(...xs), x1: Math.max(...xs), z0: Math.min(...zs), z1: Math.max(...zs) };
};
export function areaOf(pts) {
  let a = 0;
  pts.forEach((p, i) => { const q = pts[(i + 1) % pts.length]; a += p[0] * q[1] - q[0] * p[1]; });
  return Math.abs(a / 2);
}

/** Where the pointer puts a corner: on the grid, square (or at 45 degrees)
 *  to the corner before it, in line with the others.  Gives the point and
 *  the lines it caught on, to be drawn.  `near`: how close counts, metres. */
export function snap(raw, { from = null, others = [], step = 0.1, near = 0.3, square = true } = {}) {
  const on = (v) => Math.round(v / step) * step;
  let [x, z] = raw, free = "xz";
  const lines = [];
  if (from && square) {
    const dx = x - from[0], dz = z - from[1], len = Math.hypot(dx, dz);
    const ang = Math.atan2(dz, dx) * 180 / Math.PI, near45 = Math.round(ang / 45) * 45;
    if (len > 0.05 && Math.abs(ang - near45) < 9) {
      const k = ((near45 % 180) + 180) % 180;
      if (k === 0) { z = from[1]; free = "x"; } else if (k === 90) { x = from[0]; free = "z"; } else {
        const d = Math.max(step, Math.round(((Math.abs(dx) + Math.abs(dz)) / 2) / step) * step);
        return { p: [r3(from[0] + Math.sign(dx) * d), r3(from[1] + Math.sign(dz) * d)], lines };
      }
    }
  }
  const catchOn = (k, v) => {
    let best = null;
    for (const o of others) if (Math.abs(o[k] - v) <= near && (!best || Math.abs(o[k] - v) < Math.abs(best[k] - v))) best = o;
    return best;
  };
  if (free.includes("x")) { const o = catchOn(0, x); if (o) { x = o[0]; lines.push({ k: "x", at: x, to: o }); } else x = on(x); }
  if (free.includes("z")) { const o = catchOn(1, z); if (o) { z = o[1]; lines.push({ k: "z", at: z, to: o }); } else z = on(z); }
  return { p: [r3(x), r3(z)], lines };
}

/** The corner a wall of `len` metres from `from` towards `to` ends at. */
export function along(from, to, len) {
  const d = lengthOf(from, to);
  const [ux, uz] = d > 0.001 ? [(to[0] - from[0]) / d, (to[1] - from[1]) / d] : [1, 0];
  return [r3(from[0] + ux * len), r3(from[1] + uz * len)];
}

const square = (a, b, c, d) => {                              // wall a-b, then wall c-d: at right angles?
  const l = lengthOf(a, b) * lengthOf(c, d);
  return l > 0 && Math.abs((b[0] - a[0]) * (d[0] - c[0]) + (b[1] - a[1]) * (d[1] - c[1])) / l < 0.02;
};

/** Wall `i` made `len` metres long: the wall after it moves along, so a
 *  square room stays square. */
export function setLength(pts, i, len) {
  const n = pts.length, a = pts[i], j = (i + 1) % n, k = (i + 2) % n, b = pts[j];
  const to = along(a, b, len), dx = to[0] - b[0], dz = to[1] - b[1];
  const out = pts.map((p) => [...p]);
  out[j] = to;
  if (n > 3 && square(a, b, b, pts[k])) out[k] = [r3(pts[k][0] + dx), r3(pts[k][1] + dz)];
  return out;
}

/** Wall `i` pushed in or out by `d` metres (its neighbours follow). */
export function pushWall(pts, i, d) {
  const j = (i + 1) % pts.length, a = pts[i], b = pts[j], l = lengthOf(a, b) || 1;
  const nx = -(b[1] - a[1]) / l, nz = (b[0] - a[0]) / l;
  const out = pts.map((p) => [...p]);
  for (const k of [i, j]) out[k] = [r3(pts[k][0] + nx * d), r3(pts[k][1] + nz * d)];
  return out;
}

/** Corner `i` made round, `r` metres (less where a wall is too short). */
export function roundCorner(pts, i, r) {
  const n = pts.length, p = pts[i], a = pts[(i - 1 + n) % n], b = pts[(i + 1) % n];
  const la = lengthOf(p, a), lb = lengthOf(p, b);
  const cos = ((a[0] - p[0]) * (b[0] - p[0]) + (a[1] - p[1]) * (b[1] - p[1])) / (la * lb || 1);
  const half = Math.acos(Math.max(-1, Math.min(1, cos))) / 2;
  if (!(half > 0.05) || half > 1.54) return pts;
  const cut = Math.min(r / Math.tan(half), la * 0.98, lb * 0.98), rad = cut * Math.tan(half);
  const s = along(p, a, cut), e = along(p, b, cut);
  const mid = [(a[0] - p[0]) / la + (b[0] - p[0]) / lb, (a[1] - p[1]) / la + (b[1] - p[1]) / lb], ml = Math.hypot(...mid) || 1;
  const c = [p[0] + mid[0] / ml * (rad / Math.sin(half)), p[1] + mid[1] / ml * (rad / Math.sin(half))];
  let a0 = Math.atan2(s[1] - c[1], s[0] - c[0]), a1 = Math.atan2(e[1] - c[1], e[0] - c[0]);
  if (a1 - a0 > Math.PI) a1 -= 2 * Math.PI; if (a0 - a1 > Math.PI) a1 += 2 * Math.PI;
  const steps = Math.max(3, Math.min(12, Math.round(Math.abs(a1 - a0) * rad / 0.4)));
  const arc = Array.from({ length: steps + 1 }, (_, k) => [r3(c[0] + rad * Math.cos(a0 + (a1 - a0) * k / steps)), r3(c[1] + rad * Math.sin(a0 + (a1 - a0) * k / steps))]);
  return [...pts.slice(0, i), ...arc, ...pts.slice(i + 1)];
}

/** The room made `w` by `d` metres as a whole (its middle and stage end stay). */
export function resize(pts, w, d) {
  const b = boxOf(pts), cx = (b.x0 + b.x1) / 2, kx = w / Math.max(0.01, b.x1 - b.x0), kz = d / Math.max(0.01, b.z1 - b.z0);
  return pts.map(([x, z]) => [r3(cx + (x - cx) * kx), r3(b.z0 + (z - b.z0) * kz)]);
}

/** Two walls that cross: their numbers, or null. */
export function crossing(pts, closed = true) {
  const n = pts.length, last = closed ? n : n - 1;
  const side = (a, b, c) => Math.sign(Math.round(((b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0])) * 1e6));
  for (let i = 0; i < last; i++) for (let j = i + 2; j < last; j++) {
    if (closed && i === 0 && j === n - 1) continue;
    const [a, b, c, d] = [pts[i], pts[(i + 1) % n], pts[j], pts[(j + 1) % n]];
    if (side(a, b, c) !== side(a, b, d) && side(c, d, a) !== side(c, d, b)) return [i, j];
  }
  return null;
}

/** Which corners are bits of a curve (a round room, a rounded corner): no
 *  handle of their own.  A lone slight bend is a corner like any other. */
export function curved(pts) {
  const n = pts.length;
  if (n < 5) return pts.map(() => false);
  const turn = pts.map((p, i) => {
    const a = pts[(i - 1 + n) % n], b = pts[(i + 1) % n];
    let t = Math.atan2(b[1] - p[1], b[0] - p[0]) - Math.atan2(p[1] - a[1], p[0] - a[0]);
    while (t > Math.PI) t -= 2 * Math.PI; while (t < -Math.PI) t += 2 * Math.PI;
    return t;
  });
  const soft = (i) => Math.abs(turn[i]) < 0.62;
  const like = (i, j) => { const w = lengthOf(pts[Math.min(i, j) === 0 && Math.max(i, j) === n - 1 ? n - 1 : Math.min(i, j)], pts[Math.min(i, j) === 0 && Math.max(i, j) === n - 1 ? 0 : Math.max(i, j)]); const o = lengthOf(pts[i], pts[(i + (j === (i + 1) % n ? n - 1 : 1)) % n]); return Math.sign(turn[i]) === Math.sign(turn[j]) && w < o * 1.6; };
  return turn.map((_, i) => soft(i) && [(i + 1) % n, (i - 1 + n) % n].some((j) => soft(j) && like(i, j)));
}

/** The corners without the ones that do nothing (two on one spot, one in a
 *  straight wall). */
export function tidy(pts) {
  const out = pts.filter((p, i) => lengthOf(p, pts[(i + 1) % pts.length]) > 0.02);
  return out.length > 3 ? out.filter((p, i) => {
    const a = out[(i - 1 + out.length) % out.length], b = out[(i + 1) % out.length];
    return Math.abs((p[0] - a[0]) * (b[1] - p[1]) - (p[1] - a[1]) * (b[0] - p[0])) > 0.004 * lengthOf(a, p) * lengthOf(p, b);
  }) : out;
}
