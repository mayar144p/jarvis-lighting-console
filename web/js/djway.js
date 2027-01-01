// Where the DJ is and which way the room goes from there: one answer for the
// 3D, the maps and the camera (the desk's own is app/room/djplace.py).  Seen from
// above x goes right and z down; something turned by `rot` looks along
// (-sin rot, cos rot): at 0 down the plan, to the audience.
const RAD = Math.PI / 180;

export const facing = (rot) => [-Math.sin((rot || 0) * RAD), Math.cos((rot || 0) * RAD)];
const turned = (x, z, deg) => { const c = Math.cos(deg * RAD), s = Math.sin(deg * RAD); return [x * c - z * s, x * s + z * c]; };
const norm = (deg) => ((Math.round(deg * 10) / 10 + 540) % 360) - 180;

/** The way the DJ faces in this room, degrees (0 down the plan, 90 to the
 *  right): the booth's own turn, else as set, else down the plan. */
export function djFront(v) {
  const b = (v && v.objects || []).find((o) => o.kind === "dj_booth");
  if (b) {
    const deg = (x, z) => (Math.atan2(x, z) / RAD + 360) % 360, R = v.room || {}, dx = (R.cx || 0) - b.x, dz = (R.back || 0) + (R.depth || 0) / 2 - b.z;
    const way = deg(...facing(b.rot)), mid = deg(dx, dz);
    // (a booth of an older show: drawn deep along a side wall, or never turned from the wall it stood at)
    if (b.d > b.w * 1.2 && Math.abs(dx) > 0.3) return dx > 0 ? 90 : 270;
    return R.depth && Math.hypot(dx, dz) >= 2 && Math.abs(((way - mid + 540) % 360) - 180) > 100 ? mid : way;
  }
  return (v && v.orient && +v.orient.front) || 0;
}

/** The end of the room the audience is at, as one of its four sides: [0, 1]
 *  is the bottom of the plan.  A DJ in a corner keeps the plan's own ends. */
export function crowdWay(front) {
  const x = Math.sin((front || 0) * RAD), z = Math.cos((front || 0) * RAD);
  return Math.abs(x) > Math.abs(z) * 1.9 ? [Math.sign(x), 0] : [0, z < -1e-6 ? -1 : 1];
}

// ------------------------------------------------- its back to the wall
const inPoly = (x, z, pts) => {
  let on = false;
  for (let i = 0, j = pts.length - 1; i < pts.length; j = i++) {
    const [xi, zi] = pts[i], [xj, zj] = pts[j];
    if ((zi > z) !== (zj > z) && x < ((xj - xi) * (z - zi)) / (zj - zi) + xi) on = !on;
  }
  return on;
};
const allIn = (pts, x, z, rot, b) => {
  for (let i = 0; i <= 6; i++) {
    const t = i / 6, u = b.x0 + (b.x1 - b.x0) * t, w = b.z0 + (b.z1 - b.z0) * t;
    for (const [lx, lz] of [[u, b.z0], [u, b.z1], [b.x0, w], [b.x1, w]]) { const [px, pz] = turned(lx, lz, rot); if (!inPoly(x + px, z + pz, pts)) return false; }
  }
  return true;
};

/** Something with a back, dragged near a wall: it turns its back to it; the DJ
 *  dragged into a corner (`corners`) looks out of it.  `b`: how far it reaches
 *  from its own middle, unturned, looking along +z: {x0, x1, z0, z1}.
 *  {x, z, rot}, or null in the open floor. */
export function toWall(pts, b, x, z, { corners = false } = {}) {
  const side = Math.max(-b.x0, b.x1), back = -b.z0, near = [];
  for (let i = 0; i < pts.length; i++) {
    const p = pts[i], q = pts[(i + 1) % pts.length], ex = q[0] - p[0], ez = q[1] - p[1], len = Math.hypot(ex, ez);
    if (len < 0.3) continue;
    const t = ((x - p[0]) * ex + (z - p[1]) * ez) / (len * len);
    let nx = -ez / len, nz = ex / len;
    if (!inPoly((p[0] + q[0]) / 2 + nx * 0.02, (p[1] + q[1]) / 2 + nz * 0.02, pts)) { nx = -nx; nz = -nz; }
    if (t < -0.15 || t > 1.15) continue;
    near.push({ n: [nx, nz], far: (x - p[0]) * nx + (z - p[1]) * nz, p, q });
  }
  near.sort((a, c) => a.far - c.far);
  const a = near[0];
  if (!a || a.far < -2) return null;
  const c = corners && near.find((w) => w !== a && Math.abs(w.n[0] * a.n[0] + w.n[1] * a.n[1]) < 0.8);
  if (c && a.far < side + 0.4 && c.far < side + 0.4) {
    // where the two walls meet, and out of there until all of it is inside
    const ax = a.q[0] - a.p[0], az = a.q[1] - a.p[1], cx = c.q[0] - c.p[0], cz = c.q[1] - c.p[1], den = ax * cz - az * cx;
    const k = ((c.p[0] - a.p[0]) * cz - (c.p[1] - a.p[1]) * cx) / den, at = [a.p[0] + ax * k, a.p[1] + az * k];
    const l = Math.hypot(a.n[0] + c.n[0], a.n[1] + c.n[1]), f = [(a.n[0] + c.n[0]) / l, (a.n[1] + c.n[1]) / l], rot = norm(Math.atan2(-f[0], f[1]) / RAD);
    for (let t = back; t < back + 9; t += 0.05) if (allIn(pts, at[0] + f[0] * t, at[1] + f[1] * t, rot, b)) return { x: at[0] + f[0] * (t + 0.1), z: at[1] + f[1] * (t + 0.1), rot };
  }
  if (a.far > back + 1.1) return null;
  const rot = norm(Math.atan2(-a.n[0], a.n[1]) / RAD), out = a.far < back + 0.6 ? back + 0.1 - a.far : 0;
  let px = x + a.n[0] * out, pz = z + a.n[1] * out;
  // along the wall it stops at the next one
  for (const w of near) if (w !== a && Math.abs(w.n[0] * a.n[0] + w.n[1] * a.n[1]) < 0.3) {
    const d = (px - w.p[0]) * w.n[0] + (pz - w.p[1]) * w.n[1], room = side + 0.05;
    if (d < room) { px += w.n[0] * (room - d); pz += w.n[1] * (room - d); }
  }
  return { x: px, z: pz, rot };
}

/** How far these pieces reach round one of them as it is turned (its middle
 *  0,0, looking along +z); `behind`: room for whoever stands there. */
export function reach(pieces, one, behind = 0) {
  const b = { x0: Infinity, x1: -Infinity, z0: Infinity, z1: -Infinity };
  for (const p of pieces) {
    if (p.kind === "mark") continue;
    const [x, z] = turned(p.x - one.x, p.z - one.z, -(one.rot || 0)), a = ((p.rot || 0) - (one.rot || 0)) * RAD, c = Math.abs(Math.cos(a)), s = Math.abs(Math.sin(a));
    const w = (p.w * c + p.d * s) / 2, d = (p.w * s + p.d * c) / 2;
    b.x0 = Math.min(b.x0, x - w); b.x1 = Math.max(b.x1, x + w); b.z0 = Math.min(b.z0, z - d); b.z1 = Math.max(b.z1, z + d);
  }
  b.z0 = Math.min(b.z0, -one.d / 2 - behind);
  return b;
}
export { turned };
