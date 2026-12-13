// Rounded corners for a room's outline.  A room is kept as a polygon (the
// engine's walls, the beams' hits and the 3D all read the same list of
// corners), so a rounded corner is a short run of corners along its arc:
// a wall every ~15 degrees reads as a curve and costs nothing.

const STEP = Math.PI / 12;          // one wall per 15 degrees of arc

/** `pts` [[x, z], ...]; `radii[i]` the radius at corner i (0: sharp).
 *  `closed`: the last corner joins the first.  A radius too big for the
 *  walls beside it shrinks to fit (half of the shorter wall).
 *  Returns the new corner list. */
export function fillet(pts, radii, closed = true) {
  const n = pts.length;
  if (n < 3) return pts.map((p) => [p[0], p[1]]);
  const out = [];
  for (let i = 0; i < n; i++) {
    const p = pts[i];
    const r = +(radii[i] || 0);
    const ends = !closed && (i === 0 || i === n - 1);
    if (r <= 0 || ends) { out.push([p[0], p[1]]); continue; }
    const a = pts[(i - 1 + n) % n], b = pts[(i + 1) % n];
    let ux = a[0] - p[0], uz = a[1] - p[1], vx = b[0] - p[0], vz = b[1] - p[1];
    const lu = Math.hypot(ux, uz), lv = Math.hypot(vx, vz);
    if (lu < 1e-6 || lv < 1e-6) { out.push([p[0], p[1]]); continue; }
    ux /= lu; uz /= lu; vx /= lv; vz /= lv;
    const th = Math.acos(Math.max(-1, Math.min(1, ux * vx + uz * vz)));   // the corner's inside angle
    if (th > Math.PI - 0.02 || th < 0.02) { out.push([p[0], p[1]]); continue; }
    const tanH = Math.tan(th / 2);
    let t = r / tanH;                                   // how far back from the corner the curve starts
    t = Math.min(t, lu / 2, lv / 2);
    const rr = t * tanH;
    // the arc's middle: along the corner's bisector
    let bx = ux + vx, bz = uz + vz;
    const lb = Math.hypot(bx, bz);
    bx /= lb; bz /= lb;
    const dc = rr / Math.sin(th / 2);
    const cx = p[0] + bx * dc, cz = p[1] + bz * dc;
    const A = [p[0] + ux * t, p[1] + uz * t], B = [p[0] + vx * t, p[1] + vz * t];
    let a0 = Math.atan2(A[1] - cz, A[0] - cx), a1 = Math.atan2(B[1] - cz, B[0] - cx);
    let sweep = a1 - a0;
    while (sweep > Math.PI) sweep -= 2 * Math.PI;
    while (sweep < -Math.PI) sweep += 2 * Math.PI;
    const k = Math.max(2, Math.ceil(Math.abs(sweep) / STEP));
    for (let j = 0; j <= k; j++) {
      const ang = a0 + sweep * (j / k);
      out.push([cx + Math.cos(ang) * rr, cz + Math.sin(ang) * rr]);
    }
  }
  return out.map(([x, z]) => [Math.round(x * 1000) / 1000, Math.round(z * 1000) / 1000]);
}

/** The corners of an outline that are real corners (turning more than
 *  `deg`): the ones "round the corners" rounds - an already rounded corner's
 *  little steps are left alone. */
export function sharpCorners(pts, deg = 25) {
  const n = pts.length, out = [];
  for (let i = 0; i < n; i++) {
    const a = pts[(i - 1 + n) % n], p = pts[i], b = pts[(i + 1) % n];
    const h1 = Math.atan2(p[1] - a[1], p[0] - a[0]), h2 = Math.atan2(b[1] - p[1], b[0] - p[0]);
    let d = Math.abs(h2 - h1);
    if (d > Math.PI) d = 2 * Math.PI - d;
    if (d * 180 / Math.PI >= deg) out.push(i);
  }
  return out;
}
