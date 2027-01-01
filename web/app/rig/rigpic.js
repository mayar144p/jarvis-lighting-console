// The rig as a picture, seen from the audience: the truss, every light in its
// own place, and its beam in the colour, the level and the direction it has.
// Drawn flat on a canvas - the live picture over the pages (rigview.js) and
// the small ones on cues, looks and buttons (rigthumb.js) - from the same
// numbers the 3D is drawn from, without loading the 3D.
import { DEFAULT_PAN, DEFAULT_TILT, DEG, HANG_BASE, hangOf, lerp } from "../../js/stage/lightmath.js";

const add = (a, b, k = 1) => [a[0] + b[0] * k, a[1] + b[1] * k, a[2] + b[2] * k];
const norm = (v) => { const n = Math.hypot(...v) || 1; return [v[0] / n, v[1] / n, v[2] / n]; };
const turn = (m, v) => m.map((r) => r[0] * v[0] + r[1] * v[1] + r[2] * v[2]);

/** The family a light is drawn as. */
export function familyOf(body) {
  const t = (body && body.type) || "";
  if (t.startsWith("moving") || t === "scanner") return t === "moving_bar" ? "bar" : "mover";
  if (/^(bar|tube|matrix|cyc)$/.test(t)) return "bar";
  if (/^(strobe|blinder|wash_panel)$/.test(t)) return "panel";
  if (t.startsWith("laser")) return "laser";
  if (/^(profile|followspot|fresnel)$/.test(t)) return "profile";
  if (/^(par|par_can)$/.test(t)) return "par";
  if (/^(confetti|spark|flame|co2|fog|atmos|bubble|sfx)$/.test(t)) return "machine";
  return "par";
}

/** Where a light's beam comes from: a moving light turns above its foot (below
 *  it, hung), and in a big room that half metre is metres on the floor. */
export function lensOf(hd) {
  const body = hd.body || {}, at = [+hd.x || 0, +hd.y || 0, +hd.z || 0];
  if (!body.moving || !body.pivot) return at;
  const o = turn(HANG_BASE[hangOf(hd)] || HANG_BASE.standing, [0, body.pivot, body.type === "scanner" ? 0.14 : 0]);
  const yaw = (+hd.yaw || 0) * DEG, c = Math.cos(yaw), s = Math.sin(yaw);
  return [at[0] + o[0] * c + o[2] * s, at[1] + o[1], at[2] - o[0] * s + o[2] * c];
}

/** Which way a light points (a unit vector in the room; +z is towards the
 *  audience): a moving light from its pan and tilt (0..1 of its travel, as
 *  the desk aims it: app/engine/zones.py _beam_ray), any other its own aim
 *  or where such a light usually shines (as the 3D: stage.js _aimStatic). */
export function aimOf(hd, pan, tilt, span, room) {
  const body = hd.body || {};
  if (body.moving) {
    const [p0, p1, t0, t1] = span || [...DEFAULT_PAN, ...DEFAULT_TILT];
    const p = (pan === null || pan === undefined ? 0 : lerp(p0, p1, pan)) * DEG;
    const t = (tilt === null || tilt === undefined ? 0 : lerp(t0, t1, tilt)) * DEG;
    const local = body.type === "scanner" ? [Math.cos(t) * Math.sin(p), -Math.sin(t), Math.cos(t) * Math.cos(p)]
      : [Math.sin(t) * Math.sin(p), Math.cos(t), Math.sin(t) * Math.cos(p)];
    const d = turn(HANG_BASE[hangOf(hd)] || HANG_BASE.standing, local);
    const yaw = (+hd.yaw || 0) * DEG, c = Math.cos(yaw), s = Math.sin(yaw);
    return [d[0] * c + d[2] * s, d[1], -d[0] * s + d[2] * c];
  }
  if (Array.isArray(hd.rot) && hd.rot.length === 2) {
    const yaw = hd.rot[0] * DEG, pitch = hd.rot[1] * DEG;
    return [Math.sin(yaw) * Math.cos(pitch), Math.sin(pitch), Math.cos(yaw) * Math.cos(pitch)];
  }
  const p = [+hd.x || 0, +hd.y || 0, +hd.z || 0], hang = hangOf(hd), t = body.type;
  const front = (room && room.front) || 0, h = (room && room.height) || 5;
  let to;
  if (hang !== "hung" && hang !== "standing") {
    const d = turn(HANG_BASE[hang], [0, 1, 0]), yaw = (+hd.yaw || 0) * DEG;
    return [d[0] * Math.cos(yaw) + d[2] * Math.sin(yaw), d[1], -d[0] * Math.sin(yaw) + d[2] * Math.cos(yaw)];
  }
  if (t === "tube") to = [p[0] * 1.2, p[1], p[2] + 6];
  else if (t === "followspot") to = [0, 1.4, front * 0.6];
  else if (t === "blinder") to = [p[0], 1.6, p[2] + 8];
  else if (t === "laser") to = hang === "hung" ? [p[0] * 0.8, 0, Math.max(p[2], front) + 4] : [p[0] * 0.8, Math.max(p[1] + 0.6, 2.6), Math.max(p[2], front) + 10];
  else if (hang === "standing") to = p[2] < front - 1.2 || t === "cyc" ? [p[0] * 1.1, h * 0.8, p[2] - 2.5] : [p[0] * 0.9, h * 0.75, p[2] + 3];
  else if (p[2] > front + 0.5) to = [p[0] * 0.8, 0, p[2] + 2.5];
  else to = [p[0] * 0.9, 0, Math.max(p[2] + 1.2, front * 0.6)];
  return norm(add(to, p, -1));
}

/** The room's box and its front, from the show's venue. */
function roomOf(venue, patch) {
  const r = (venue && venue.room) || {}, st = venue && venue.stage;
  const xs = patch.map((h) => +h.x || 0), zs = patch.map((h) => +h.z || 0), ys = patch.map((h) => +h.y || 0);
  const w = +r.width || Math.max(8, Math.max(0, ...xs) - Math.min(0, ...xs) + 4), cx = +r.cx || 0;
  const z0 = +r.back || Math.min(0, ...zs) - 0.5;
  return { x0: Math.min(cx - w / 2, ...xs), x1: Math.max(cx + w / 2, ...xs), z0: Math.min(z0, ...zs), z1: z0 + (+r.depth || Math.max(6, ...zs) + 4),
    height: Math.max(+r.height || 4, ...ys), front: st ? st.z + st.depth : Math.max(0, ...zs) * 0.5 };
}

/**
 * Where everything stands on a picture of `w` x `h` pixels: {heads, at(p),
 * ...}.  Seen from the audience, a little raised; stretched to fill the strip
 * sideways and up-and-down each on its own, as a stage drawing is.  Lights
 * that would lie on top of each other are moved apart.
 */
export function rigScene(patch, venue, w, h, { mini = false, near = false } = {}) {
  const lights = (patch || []).filter((x) => x && x.map);
  const room = roomOf(venue, lights);
  const xs = lights.map((l) => +l.x || 0), zs = lights.map((l) => +l.z || 0), ys = lights.map((l) => +l.y || 0);
  const rig = ((venue && venue.rigging) || []).filter((r) => r.a && r.b);
  const x0 = Math.min(...xs, -2), x1 = Math.max(...xs, 2), z0 = Math.min(...zs, 0), z1 = Math.max(...zs, 2);
  const cx = (x0 + x1) / 2, eye = 2.1, ez = z1 + Math.max(10, (x1 - x0) * 0.85);
  const raw = (p) => { const k = 10 / Math.max(1.2, ez - p[2]); return [(p[0] - cx) * k, (p[1] - eye) * k, k]; };
  const top = Math.max(2.6, ...ys);
  const probe = [];
  lights.forEach((l) => probe.push(raw([+l.x || 0, +l.y || 0, +l.z || 0])));
  // (sideways: the lights, whatever the room; the truss runs on past the edges)
  probe.push(raw([cx, top, (z0 + z1) / 2]), raw([cx, 0, z0 + (z1 - z0) * 0.7]));
  const lo = [Math.min(...probe.map((p) => p[0])), Math.min(...probe.map((p) => p[1]))];
  const hi = [Math.max(...probe.map((p) => p[0])), Math.max(...probe.map((p) => p[1]))];
  // a light's size: as many as there are side by side, never tiny, never huge
  const rows = new Map();
  lights.forEach((l) => { const k = Math.round((+l.y || 0) * 2) + ":" + Math.round((+l.z || 0) / 1.5); rows.set(k, (rows.get(k) || 0) + 1); });
  const most = Math.max(1, ...rows.values());
  const size = mini ? Math.max(3, Math.min(h * 0.15, (w / most) * 0.6)) : near ? Math.max(11, Math.min(h * 0.3, 34, (w / most) * 0.6)) : Math.max(13, Math.min(h * 0.15, 32, (w / most) * 0.62));
  const mx = size * (mini ? 1.3 : 1.1) + (mini ? 2 : near ? 4 : 14), mt = size * (mini ? 0.9 : 0.75) + (mini ? 0 : 6), mb = mini ? size * 0.7 : size * 0.8 + (near ? 2 : 12);
  let sx = Math.max(w * 0.4, w - 2 * mx) / Math.max(0.5, hi[0] - lo[0]);   // (a sliver of a picture still has a width)
  const sy = (h - mt - mb) / Math.max(0.5, hi[1] - lo[1]);
  sx = Math.min(sx, sy * (near ? 9 : 4.5));
  const ox = w / 2 - ((lo[0] + hi[0]) / 2) * sx, oy = mt + hi[1] * sy, up = near && lights.length && lights.every((l) => hangOf(l) !== "standing");
  let lift = 0;
  const at = (p) => { const q = raw(p); return [ox + q[0] * sx, oy - q[1] * sy - lift, q[2]]; };
  // (a group that hangs: right under the top, its beams get the room)
  if (up) lift = Math.min(...lights.map((l) => at([+l.x || 0, +l.y || 0, +l.z || 0])[1])) - size * 0.35;
  const heads = lights.map((l) => {
    const hung = hangOf(l) !== "standing", [x, y, k] = at([+l.x || 0, +l.y || 0, +l.z || 0]);
    const photo = l.photo || {}, bm = (l.body || {}).beam || {};
    const min = photo.beam || (photo.lens && photo.lens[0]) || bm.min || 20, max = photo.beam || (photo.lens && photo.lens[1]) || bm.max || min;
    return { n: l.head_no, hd: l, x, y, k, hung, fam: familyOf(l.body), s: size * Math.max(0.8, Math.min(1.15, k / raw([0, 0, (z0 + z1) / 2])[2])),
      p: [+l.x || 0, +l.y || 0, +l.z || 0], min, max, w: 0 };
  });
  for (const o of heads) o.w = o.fam === "bar" ? 1.9 : o.fam === "panel" ? 1.25 : 1;
  spread(heads, w, mini ? 1 : 1.22, mini);
  return { w, h, mini, near, room, far: z1, heads, at, sx, sy, ez, rig, venue: venue || {}, size, by: new Map(heads.map((o) => [o.n, o])) };
}

/** Lights on top of each other moved apart sideways, a little each time. */
function spread(heads, w, gap, mini) {
  for (let it = 0; it < 14; it++) {
    let moved = false;
    for (let i = 0; i < heads.length; i++) {
      for (let j = i + 1; j < heads.length; j++) {
        const a = heads[i], b = heads[j];
        const need = ((a.s * a.w + b.s * b.w) / 2) * gap, dx = b.x - a.x;
        const tall = a.hung && b.hung && !mini ? 0.95 : 0.55;      // (a hung light has its number under it)
        if (Math.abs(a.y - b.y) > (a.s + b.s) * tall || Math.abs(dx) >= need) continue;
        const push = (need - Math.abs(dx)) / 2, dir = dx === 0 ? (a.p[0] <= b.p[0] ? 1 : -1) : Math.sign(dx);
        a.x -= push * dir; b.x += push * dir; moved = true;
      }
    }
    for (const o of heads) o.x = Math.max(o.s * o.w * 0.55, Math.min(w - o.s * o.w * 0.55, o.x));
    if (!moved) break;
  }
}

// how far a beam goes: to the floor, a wall, or as far as it is worth drawing
function reach(scene, o, d) {
  const R = scene.room;
  let t = 16;
  const wall = (a, v, lim) => { if (v !== 0) { const k = (lim - a) / v; if (k > 0.05 && k < t) t = k; } };
  if (d[1] < -1e-3) wall(o[1], d[1], 0);
  if (d[1] > 1e-3) wall(o[1], d[1], Math.max(R.height, o[1] + 0.5));
  wall(o[0], d[0], d[0] > 0 ? R.x1 + 1 : R.x0 - 1);
  wall(o[2], d[2], d[2] > 0 ? Math.min(R.z1, scene.ez - 3) : R.z0);
  return t;
}

const rgbCache = new Map();
export function rgbOf(hex) {
  let c = rgbCache.get(hex);
  if (!c) {
    const m = /^#?([0-9a-f]{6})$/i.exec(hex || "");
    const v = m ? parseInt(m[1], 16) : 0xffffff;
    c = [(v >> 16) & 255, (v >> 8) & 255, v & 255];
    // as light, not as paint: a deep blue still shows as a beam
    const top = Math.max(...c, 1), k = top < 150 ? 150 / top : 1;
    c = c.map((x) => Math.min(255, x * k));
    if (rgbCache.size > 4000) rgbCache.clear();
    rgbCache.set(hex, c);
  }
  return c;
}
const rgba = (c, a) => `rgba(${c[0] | 0},${c[1] | 0},${c[2] | 0},${Math.max(0, Math.min(1, a)).toFixed(3)})`;

/** The room and the truss: what stays while the lights play. */
export function drawRoom(ctx, scene) {
  const { w, h, at, room: R, venue, mini } = scene;
  const g = ctx.createLinearGradient(0, 0, 0, h);
  g.addColorStop(0, "#0b0c0d"); g.addColorStop(0.62, "#101113"); g.addColorStop(1, "#0a0b0c");
  ctx.fillStyle = g; ctx.fillRect(0, 0, w, h);
  // the floor, from the back wall towards you
  const fy = at([0, 0, R.z0])[1], x0 = at([R.x0, 0, R.z0])[0], x1 = at([R.x1, 0, R.z0])[0];
  const near = Math.max(R.z0 + 1, scene.ez - 5), n0 = at([R.x0, 0, near]), n1 = at([R.x1, 0, near]);
  const f = ctx.createLinearGradient(0, fy, 0, h);
  f.addColorStop(0, mini ? "#121315" : "#17181a"); f.addColorStop(1, mini ? "#17181a" : "#1f2123");
  ctx.fillStyle = f;
  ctx.beginPath(); ctx.moveTo(x0, fy); ctx.lineTo(x1, fy); ctx.lineTo(n1[0], Math.max(h, n1[1])); ctx.lineTo(n0[0], Math.max(h, n0[1])); ctx.fill();
  if (mini) return;
  ctx.strokeStyle = "rgba(255,255,255,.07)"; ctx.lineWidth = 1;
  ctx.beginPath(); ctx.moveTo(0, fy + 0.5); ctx.lineTo(w, fy + 0.5); ctx.stroke();
  // the stage, and what stands in the room: plain dark shapes, to know where you are
  const box = (x, y, z, bw, bh, bd, fill, line) => {
    const F = z + bd / 2, B = z - bd / 2;
    const p = [[x - bw / 2, y + bh, B], [x + bw / 2, y + bh, B], [x + bw / 2, y + bh, F], [x - bw / 2, y + bh, F]].map(at);
    const q = [[x - bw / 2, y, F], [x + bw / 2, y, F]].map(at);
    ctx.fillStyle = fill[0]; ctx.beginPath(); p.forEach((v, i) => (i ? ctx.lineTo(v[0], v[1]) : ctx.moveTo(v[0], v[1]))); ctx.closePath(); ctx.fill();
    ctx.fillStyle = fill[1]; ctx.beginPath(); ctx.moveTo(p[3][0], p[3][1]); ctx.lineTo(p[2][0], p[2][1]); ctx.lineTo(q[1][0], q[1][1]); ctx.lineTo(q[0][0], q[0][1]); ctx.closePath(); ctx.fill();
    if (line) { ctx.strokeStyle = line; ctx.beginPath(); ctx.moveTo(p[3][0], p[3][1]); ctx.lineTo(p[2][0], p[2][1]); ctx.stroke(); }
  };
  if (scene.near) {
    // a group's own picture: just what its lights hang from
    const rows = new Set(scene.heads.filter((o) => o.hung).map((o) => Math.round((o.y - o.s * 0.08) / 8) * 8));
    for (const y of rows) truss(ctx, [0, y], [w, y], Math.max(4, scene.size * 0.24));
    return;
  }
  const things = [];
  const st = venue.stage;
  if (st && st.width) things.push([st.z, () => box(st.x || 0, 0, st.z + st.depth / 2, st.width, Math.max(0.12, st.height || 0.3), st.depth, ["#212326", "#191a1c"], "rgba(255,255,255,.14)")]);
  for (const o of venue.objects || []) {
    if (!["dj_booth", "bar", "speaker", "sub", "pillar", "riser", "screen", "panels", "bar_curve", "couch", "vip_booth", "table", "high_table"].includes(o.kind)) continue;
    if ((+o.z || 0) + (+o.d || 0) > scene.far + 1.5) continue;               // behind where you look from
    const side = Math.abs((((+o.rot || 0) % 180) + 180) % 180 - 90) < 45;
    things.push([+o.z || 0, () => box(+o.x || 0, +o.y || 0, +o.z || 0, side ? o.d : o.w, o.h, side ? o.w : o.d, ["#26282b", "#1c1e20"], "rgba(255,255,255,.08)")]);
  }
  things.sort((a, b) => a[0] - b[0]).forEach((t) => t[1]());
  // the truss and pipes: two chords and the lacing between them
  for (const r of [...scene.rig].sort((a, b) => a.a[2] - b.a[2])) {
    const n = r.bend ? Math.max(2, Math.ceil(Math.abs(r.bend) / 12)) : 1;
    const pts = [];
    for (let i = 0; i <= n; i++) pts.push(at(bendAt(r, i / n)));
    const th = Math.max(2.4, Math.min(8, (+r.size || 0.3) * scene.sy * pts[0][2] * 0.55));
    for (let i = 0; i < n; i++) truss(ctx, pts[i], pts[i + 1], (+r.size || 0.3) < 0.12 ? 1.6 : th);
  }
}

function bendAt(r, t) {
  const [ax, ay, az] = r.a, [bx, by, bz] = r.b, dx = bx - ax, dz = bz - az, chord = Math.hypot(dx, dz), th = (+r.bend || 0) * DEG;
  if (Math.abs(th) < 1e-6 || chord < 1e-9) return [ax + dx * t, ay + (by - ay) * t, az + dz * t];
  const rad = chord / (2 * Math.sin(th / 2)), p0 = Math.atan2(dz, dx) - th / 2;
  return [ax + rad * (Math.sin(p0 + th * t) - Math.sin(p0)), ay + (by - ay) * t, az + rad * (Math.cos(p0) - Math.cos(p0 + th * t))];
}

function truss(ctx, a, b, th) {
  const len = Math.hypot(b[0] - a[0], b[1] - a[1]);
  if (len < 1) return;
  const ux = (b[0] - a[0]) / len, uy = (b[1] - a[1]) / len, nx = -uy * th / 2, ny = ux * th / 2;
  ctx.strokeStyle = "#4a4d52"; ctx.lineWidth = 1.2;
  if (th < 2) { ctx.beginPath(); ctx.moveTo(a[0], a[1]); ctx.lineTo(b[0], b[1]); ctx.stroke(); return; }
  ctx.beginPath();
  ctx.moveTo(a[0] + nx, a[1] + ny); ctx.lineTo(b[0] + nx, b[1] + ny); ctx.moveTo(a[0] - nx, a[1] - ny); ctx.lineTo(b[0] - nx, b[1] - ny); ctx.stroke();
  ctx.strokeStyle = "rgba(255,255,255,.13)"; ctx.lineWidth = 0.8;
  ctx.beginPath(); ctx.moveTo(a[0] + nx, a[1] + ny);
  const n = Math.max(1, Math.round(len / (th * 1.5)));
  for (let i = 1; i <= n; i++) { const t = (i / n) * len, s = i % 2 ? -1 : 1; ctx.lineTo(a[0] + ux * t + nx * s, a[1] + uy * t + ny * s); }
  ctx.stroke();
}

/** Where a light's beam starts and ends on the picture, its half-widths, and
 *  how side-on it is seen (1: across the picture, 0: straight at you). */
export function beamOf(scene, o, look) {
  const d = aimOf(o.hd, look.pan, look.tilt, look.span, scene.room);
  const start = [o.x, o.y + (o.fam === "mover" ? (o.hung ? 1 : -1) * o.s * 0.62 : 0)];
  const L = reach(scene, o.p, d), end = add(o.p, d, L), e = scene.at(end);
  const zoom = look.zoom === undefined || look.zoom === null ? (o.max > o.min ? 0.25 : 0) : look.zoom;
  const half = (lerp(o.min, o.max, zoom) / 2) * DEG, r = Math.min(4, L * Math.tan(Math.min(1.1, half)));
  // (the light may have been moved apart from the next one: its beam goes with it)
  const shift = o.x - scene.at(o.p)[0];
  const kx = scene.sx * e[2], ky = scene.sy * e[2];
  e[0] += shift * 0.5;
  const dx = e[0] - start[0], dy = e[1] - start[1], len = Math.hypot(dx, dy);
  const unit = scene.at(add(o.p, d, 1)), base = scene.at(o.p);
  const vx = (unit[0] - base[0]) / (scene.sx * base[2]), vy = (unit[1] - base[1]) / (scene.sy * base[2]);
  return { d, start, end: e, len, r: r * Math.sqrt(kx * ky), rx: r * kx, half, L, onFloor: end[1] < 0.02, side: Math.min(1, Math.hypot(vx, vy)),
    dir: len > 0.5 ? [dx / len, dy / len] : [0, o.hung ? 1 : -1] };
}

function drawBeam(ctx, scene, o, b, look, k) {
  const c = look.rgb, A = Math.pow(look.a, 0.75) * k;
  const narrow = Math.max(0.55, Math.min(1.5, 0.22 / Math.max(0.05, b.half)));
  const nx = -b.dir[1], ny = b.dir[0], w0 = o.s * (o.fam === "bar" ? 0.7 : o.fam === "panel" ? 0.42 : 0.15);
  if (b.len > 2) {
    const g = (af) => {
      const gr = ctx.createLinearGradient(b.start[0], b.start[1], b.end[0], b.end[1]);
      gr.addColorStop(0, rgba(c, af * A * 1.25)); gr.addColorStop(0.25, rgba(c, af * A * 0.8)); gr.addColorStop(0.7, rgba(c, af * A * 0.34)); gr.addColorStop(1, rgba(c, b.onFloor ? af * A * 0.05 : 0));
      return gr;
    };
    // (many lights: narrow beams close together, two layers look the same as four)
    for (const [wf, af] of scene.mini ? [[0.95, 0.32], [0.45, 0.4]] : scene.heads.length > 60 ? [[0.95, 0.24], [0.42, 0.32]] : [[1.05, 0.13], [0.74, 0.15], [0.44, 0.17], [0.2, 0.2]]) {
      ctx.fillStyle = g(af * narrow);
      const s = w0 * Math.min(1, wf + 0.25), e = Math.max(1, b.r * wf);
      ctx.beginPath();
      ctx.moveTo(b.start[0] + nx * s, b.start[1] + ny * s); ctx.lineTo(b.end[0] + nx * e, b.end[1] + ny * e);
      ctx.lineTo(b.end[0] - nx * e, b.end[1] - ny * e); ctx.lineTo(b.start[0] - nx * s, b.start[1] - ny * s);
      ctx.closePath(); ctx.fill();
    }
  }
  if (b.onFloor) {
    // its pool on the floor: an ellipse, longer the flatter it comes in
    const rx = Math.max(3, b.rx * 1.25), ry = Math.max(1.5, rx * 0.2);
    ctx.save(); ctx.translate(b.end[0], b.end[1]); ctx.scale(1, ry / rx);
    const gr = ctx.createRadialGradient(0, 0, 0, 0, 0, rx);
    gr.addColorStop(0, rgba(c, 0.5 * A * narrow)); gr.addColorStop(0.55, rgba(c, 0.26 * A * narrow)); gr.addColorStop(1, rgba(c, 0));
    ctx.fillStyle = gr; ctx.beginPath(); ctx.arc(0, 0, rx, 0, 7); ctx.fill(); ctx.restore();
  }
  // the lens as it hits the eye: brighter the more it looks at you
  const facing = Math.max(0, b.d[2]) ** 2, R = o.s * (0.5 + 0.55 * facing + 0.2 * look.a);
  const [lx, ly] = lensAt(o, b);
  const gl = ctx.createRadialGradient(lx, ly, 0, lx, ly, R);
  gl.addColorStop(0, rgba(c.map((x) => x + (255 - x) * 0.6), (0.55 + 0.4 * facing) * A * (scene.mini ? 1.2 : 1))); gl.addColorStop(0.3, rgba(c, 0.34 * A)); gl.addColorStop(1, rgba(c, 0));
  ctx.fillStyle = gl; ctx.beginPath(); ctx.arc(lx, ly, R, 0, 7); ctx.fill();
}

const lensAt = (o, b) => (o.fam === "mover" ? [b.start[0] + b.dir[0] * o.s * 0.3 * b.side, b.start[1] + b.dir[1] * o.s * 0.3 * b.side] : [b.start[0], b.start[1]]);

const BODY = "#2f3235", EDGE = "#5c6066", DARK = "#141517";
function rr(ctx, x, y, w, h, r) { ctx.beginPath(); if (ctx.roundRect) ctx.roundRect(x, y, w, h, r); else ctx.rect(x, y, w, h); }

/** The light itself, by its kind, its glass in the colour it shows. */
function drawBody(ctx, scene, o, b, look) {
  const s = o.s, lit = look.a > 0.01, c = look.rgb;
  const glass = lit ? rgba(c.map((x) => x * (0.35 + 0.65 * look.a) + 90 * look.a), 1) : "#0c0d0e";
  if (scene.mini) {
    ctx.fillStyle = lit ? glass : "#3b3e42";
    if (o.fam === "bar") { rr(ctx, o.x - s * 0.8, o.y - s * 0.16, s * 1.6, s * 0.32, s * 0.12); ctx.fill(); } else { ctx.beginPath(); ctx.arc(o.x, o.y, s * (lit ? 0.3 : 0.26), 0, 7); ctx.fill(); }
    return;
  }
  ctx.lineWidth = 1; ctx.strokeStyle = EDGE; ctx.fillStyle = BODY;
  const up = o.hung ? 1 : -1;                                // which way it hangs off its clamp
  if (o.fam === "mover") {
    const [hx, hy] = b.start;
    rr(ctx, o.x - s * 0.34, o.y - (o.hung ? 0 : s * 0.2), s * 0.68, s * 0.2, 2); ctx.fill(); ctx.stroke();
    // the yoke's two arms
    ctx.lineWidth = Math.max(1.6, s * 0.085); ctx.strokeStyle = "#3f4247";
    ctx.beginPath();
    for (const q of [-1, 1]) { ctx.moveTo(o.x + q * s * 0.3, o.y + up * s * 0.18); ctx.lineTo(o.x + q * s * 0.36, hy); }
    ctx.stroke();
    ctx.save(); ctx.translate(hx, hy); ctx.rotate(Math.atan2(b.dir[1], b.dir[0]));
    const L = s * (0.3 + 0.34 * b.side), W = s * 0.25;
    ctx.lineWidth = 1; ctx.strokeStyle = EDGE; ctx.fillStyle = "#383b3f";
    rr(ctx, -L * 0.8, -W, L * 1.55, W * 2, W * 0.75); ctx.fill(); ctx.stroke();
    // its glass, seen from the side as a sliver, from the front as a disc
    const rx = W * (0.32 + 0.62 * (1 - b.side)), gx = L * 0.75 * b.side;
    ctx.fillStyle = DARK; ctx.beginPath(); ctx.ellipse(gx, 0, rx + 1.4, W * 0.92, 0, 0, 7); ctx.fill();
    if (b.d[2] > -0.35 || lit) { ctx.fillStyle = b.d[2] > -0.55 ? glass : DARK; ctx.beginPath(); ctx.ellipse(gx, 0, rx, W * 0.78, 0, 0, 7); ctx.fill(); }
    ctx.restore();
  } else if (o.fam === "bar") {
    const w = s * 1.8, h = s * 0.42, tall = (o.hd.body || {}).type === "tube";
    ctx.save(); ctx.translate(o.x, o.y); if (tall) ctx.rotate(Math.PI / 2);
    rr(ctx, -w / 2, -h / 2, w, h, 3); ctx.fill(); ctx.stroke();
    const cells = look.cells && look.cells.length > 1 ? look.cells : null, n = cells ? cells.length : Math.max(4, Math.min(12, (o.hd.body || {}).cells || 6));
    const cw = (w - 6) / n;
    for (let i = 0; i < n; i++) {
      const cc = cells ? rgbOf(cells[i]) : c, on = lit && (!cells || !/^#0{6}$/.test(cells[i]));
      ctx.fillStyle = on ? rgba(cc.map((x) => x * (0.35 + 0.65 * look.a) + 60 * look.a), 1) : "#0c0d0e";
      rr(ctx, -w / 2 + 3 + i * cw + cw * 0.12, -h * 0.26, cw * 0.76, h * 0.52, 1.2); ctx.fill();
    }
    ctx.restore();
  } else if (o.fam === "panel") {
    const w = s * 1.15, h = s * 0.62;
    rr(ctx, o.x - w / 2, o.y - h / 2, w, h, 3); ctx.fill(); ctx.stroke();
    ctx.fillStyle = glass;
    if ((o.hd.body || {}).type === "blinder") { for (const q of [-0.26, 0.26]) { ctx.beginPath(); ctx.arc(o.x + w * q, o.y, h * 0.34, 0, 7); ctx.fill(); } } else { rr(ctx, o.x - w * 0.42, o.y - h * 0.3, w * 0.84, h * 0.6, 2); ctx.fill(); }
  } else if (o.fam === "machine") {
    rr(ctx, o.x - s * 0.4, o.y - s * 0.26, s * 0.8, s * 0.52, 3); ctx.fill(); ctx.stroke();
    ctx.fillStyle = lit ? glass : DARK; ctx.beginPath(); ctx.arc(o.x + s * 0.18, o.y, s * 0.11, 0, 7); ctx.fill();
  } else if (o.fam === "laser" || o.fam === "profile") {
    ctx.save(); ctx.translate(o.x, o.y); ctx.rotate(Math.atan2(b.dir[1], b.dir[0]));
    rr(ctx, -s * 0.42, -s * 0.22, s * 0.84, s * 0.44, 3); ctx.fill(); ctx.stroke();
    ctx.fillStyle = glass; rr(ctx, s * 0.28, -s * 0.14, s * 0.14, s * 0.28, 1.5); ctx.fill(); ctx.restore();
  } else {
    // a PAR: its yoke, its can, its ring of glass
    ctx.lineWidth = Math.max(1.4, s * 0.07); ctx.strokeStyle = "#3f4247";
    ctx.beginPath(); ctx.arc(o.x, o.y, s * 0.46, up > 0 ? Math.PI * 1.08 : Math.PI * 0.08, up > 0 ? Math.PI * 1.92 : Math.PI * 0.92); ctx.stroke();
    ctx.lineWidth = 1; ctx.strokeStyle = EDGE; ctx.fillStyle = "#383b3f";
    ctx.beginPath(); ctx.arc(o.x, o.y, s * 0.36, 0, 7); ctx.fill(); ctx.stroke();
    ctx.fillStyle = glass; ctx.beginPath(); ctx.arc(o.x, o.y, s * 0.26, 0, 7); ctx.fill();
  }
}

/** The lights over the room: beams first, then the lights in front of them.
 *  `looks`: Map head -> {a, rgb, pan, tilt, zoom, span, cells}. */
export function drawLights(ctx, scene, looks, { only = null } = {}) {
  const items = [];
  // the eye's own exposure: the more of the picture is full of light, the
  // less each beam adds, so a full white look keeps its beams apart
  let load = 0;
  for (const o of scene.heads) {
    const look = looks.get(o.n) || DARK_LOOK, b = beamOf(scene, o, look);
    if (look.a > 0.01) load += look.a * Math.min(b.len, scene.h * 1.5) * (b.r + o.s * 0.3) * (0.35 + 0.65 * (look.rgb[0] + look.rgb[1] + look.rgb[2]) / 765) / (scene.w * scene.h);
    items.push([o, b, look]);
  }
  const k = 1 / (1 + Math.max(0, load - 0.12) * (scene.mini ? 0.42 : 0.25));
  ctx.save();
  ctx.globalCompositeOperation = "screen";
  for (const [o, b, look] of items) if (look.a > 0.01 && o.fam !== "machine") drawBeam(ctx, scene, o, b, look, k * (only && !only.has(o.n) ? 0.4 : 1));
  ctx.restore();
  for (const [o, b, look] of items) {
    if (only && !only.has(o.n)) ctx.globalAlpha = 0.72;
    drawBody(ctx, scene, o, b, look);
    ctx.globalAlpha = 1;
  }
}
const DARK_LOOK = { a: 0, rgb: [255, 255, 255], pan: null, tilt: null };
