// What a zone is for and what it shows on the floor (no page and no three.js
// in here: the 3D, the plans and the zones window share it).

/** kind, its name, its duty (its colour on every plan), and what the lights
 *  do there (as app/room/roomsense.py has it). */
export const ZONES = [
  ["dancefloor", "Dance floor", "show", "The show: beams, colour, hits on the drops"],
  ["standing", "Standing crowd", "show", "The show reaches them too"],
  ["vip", "VIP", "gentle", "Soft and slow, no strobes"],
  ["seating", "Tables, seating", "gentle", "Soft and slow, no strobes"],
  ["dj", "DJ", "face", "Nothing in the DJ's eyes"],
  ["stage", "Stage", "face", "Lit from the front, never in their eyes"],
  ["bar", "Bar", "work", "Steady light, nothing sweeping over it"],
  ["foh", "Sound and light desk", "work", "No beams, no strobes"],
  ["backstage", "Backstage", "dark", "Left dark"],
  ["keepout", "Keep out", "never", "No beam ever lands here"],
];
export const zoneOf = (kind) => ZONES.find((z) => z[0] === kind) || [kind, String(kind || "Zone").replace(/^./, (c) => c.toUpperCase()), "dark", ""];
/** [kind, name] for a list to choose from. */
export const ZONE_KINDS = ZONES.map(([k, l]) => [k, k === "keepout" ? "Keep out (no beams)" : l]);
/** Its colour in the 3D (the same as on the plans: tokens.css). */
export const DUTY_HEX = { show: 0x8a70d2, gentle: 0xd9a32e, face: 0x4a8dd6, work: 0x3aa29a, dark: 0x686b70, never: 0xf0483e };
/** The colour's name, for a style: `--zc: var(...)`. */
export const DUTY_VAR = { show: "--s-violet", gentle: "--s-amber", face: "--s-blue", work: "--s-teal", dark: "--s-grey", never: "--live" };
export const zoneTint = (kind) => `--zc: var(${DUTY_VAR[zoneOf(kind)[2]]})`;

/** What a zone shows on the floor: a wall's keep-out reaches far beyond the
 *  room (a beam aimed at the wall lands out there) - drawn as a band along
 *  that wall instead. */
export function zoneOutline(z, room) {
  if (z.kind !== "keepout" || !z.wall || !room || !room.width) return z.points;
  const x0 = (room.cx || 0) - room.width / 2, x1 = (room.cx || 0) + room.width / 2;
  const z0 = room.back || 0, z1 = z0 + (room.depth || 0), b = 0.35;
  return { left: [[x0, z0], [x0 + b, z0], [x0 + b, z1], [x0, z1]], right: [[x1 - b, z0], [x1, z0], [x1, z1], [x1 - b, z1]],
    back: [[x0, z0], [x1, z0], [x1, z0 + b], [x0, z0 + b]], front: [[x0, z1 - b], [x1, z1 - b], [x1, z1], [x0, z1]] }[z.wall] || z.points;
}

const r2 = (v) => Math.round(v * 100) / 100;
/** An upright box, corner by corner (as the board draws one)? */
export function isBox(pts) {
  if (pts.length !== 4) return false;
  const same = (i, k) => Math.abs(pts[i][k] - pts[(i + 1) % 4][k]) < 0.02;
  return [0, 1, 2, 3].every((i) => same(i, 0) !== same(i, 1)) && same(0, 0) !== same(1, 0);
}
export const boxPoints = (x0, z0, x1, z1) => [[r2(x0), r2(z0)], [r2(x1), r2(z0)], [r2(x1), r2(z1)], [r2(x0), r2(z1)]];
/** The same place as an oval (24 corners). */
export function ovalPoints(b) {
  const cx = (b.x0 + b.x1) / 2, cz = (b.z0 + b.z1) / 2, rx = (b.x1 - b.x0) / 2, rz = (b.z1 - b.z0) / 2;
  return Array.from({ length: 24 }, (_, i) => { const a = (i / 24) * Math.PI * 2; return [r2(cx + Math.sin(a) * rx), r2(cz - Math.cos(a) * rz)]; });
}
/** Where a move (or an edge pulled) comes to rest: `edges` of the thing in
 *  the hand, the `lines` of what is there, `near` how close counts.  Gives
 *  what to add, and the line it caught on. */
export function rest(edges, lines, near, step) {
  let best = null;
  for (const e of edges) for (const l of lines) { const d = l - e; if (Math.abs(d) <= near && (!best || Math.abs(d) < Math.abs(best.d))) best = { d, line: l }; }
  return best || { d: Math.round(edges[0] / step) * step - edges[0], line: null };
}
