// Where a button lands on a page of buttons.  Everything is counted in the
// page's own places: [across, down, wide, high], [2.5, 0, 1, 1] is halfway
// between the third and the fourth.  A place includes the gap after it, so
// two that lie side by side in these numbers always have the page's gap
// between them on the screen: nothing ever lands touching another, and a
// finger can't press two at once.  No page and no screen in here (run by the
// tests as it is).
const EPS = 0.02;
const round = (v) => Math.round(v * 1000) / 1000;
const whole = (v) => Math.abs(v - Math.round(v)) < 0.004;
/** Two places lie over each other. */
export const clash = ([ax, ay, aw, ah], [bx, by, bw, bh]) => ax + aw > bx + EPS && bx + bw > ax + EPS && ay + ah > by + EPS && by + bh > ay + EPS;
const inside = ([x, y, w, h], cols, rows) => x > -0.004 && y > -0.004 && x + w < cols + 0.004 && y + h < rows + 0.004;

/** A place on the grid it is, or one of its own: {slot} or {at}. */
export function placed(r, cols) {
  if (r.every(whole)) { const [x, y, w, h] = r.map(Math.round); return { r: [x, y, w, h], slot: y * cols + x + 1, w, h }; }
  return { r: r.map(round), at: r.map(round) };
}

/** Snapping: the nearest place of the grid - or right beside one that stands
 *  free of it.  `want` where it is held now, `free` the places of the free
 *  ones, `taken` those of the ones on the grid; `px` [a place's width, height]. */
export function snapTo(want, { cols, rows, free = [], taken = [], px = [100, 100] }) {
  const [x, y, w, h] = want, W = Math.min(cols, Math.max(1, Math.round(w))), H = Math.min(rows, Math.max(1, Math.round(h)));
  const far = ([a, b]) => Math.hypot((a - x) * px[0], (b - y) * px[1]);
  let best = null, least = Infinity;
  for (let r = 0; r + H <= rows; r++) for (let c = 0; c + W <= cols; c++) {
    const at = [c, r, W, H], d = far(at);
    if (d < least && !free.some((f) => clash(f, at))) { best = at; least = d; }
  }
  for (const f of free) {
    for (const at of [[f[0] + f[2], f[1]], [f[0] - w, f[1]], [f[0], f[1] + f[3]], [f[0], f[1] - h]]) {
      const r = [round(at[0]), round(at[1]), w, h], d = far(r) - Math.min(px[0], px[1]) * 0.12;
      if (d < least && inside(r, cols, rows) && ![...free, ...taken].some((o) => clash(o, r))) { best = r; least = d; }
    }
  }
  return best && placed(best, cols);
}

/** Anywhere: where it is held, with a light pull to line up with the others
 *  and the grid; never on another (it goes right beside that one).
 *  `pull`: how near counts, in places [across, down].  Also gives the lines
 *  it lines up along: `lines` {x: [...], y: [...]}. */
export function freeAt(want, { cols, rows, others = [], pull = [0.08, 0.1] }) {
  let [x, y] = want;
  const w = Math.min(want[2], cols), h = Math.min(want[3], rows);
  const line = (v, size, all, near, axis) => {
    let out = v, best = near;
    for (const c of all) if (Math.abs(c - v) < best) { best = Math.abs(c - v); out = c; }
    return Math.max(0, Math.min((axis ? rows : cols) - size, out));
  };
  const spots = (i, size, n) => [...Array.from({ length: n + 1 }, (_, k) => k), ...Array.from({ length: n + 1 }, (_, k) => k - size),
    ...others.flatMap((o) => [o[i], o[i] + o[i + 2] - size, o[i] + o[i + 2], o[i] - size])];
  x = line(x, w, spots(0, w, cols), pull[0], 0);
  y = line(y, h, spots(1, h, rows), pull[1], 1);
  let r = [x, y, w, h];
  if (others.some((o) => clash(o, r))) {
    // beside whatever is in its way, the shortest way out
    let best = null, least = Infinity;
    const xs = [x, ...others.flatMap((o) => [o[0] + o[2], o[0] - w])], ys = [y, ...others.flatMap((o) => [o[1] + o[3], o[1] - h])];
    for (const a of xs) for (const b of ys) {
      const t = [a, b, w, h], d = Math.hypot(a - want[0], b - want[1]);
      if (d < least && inside(t, cols, rows) && !others.some((o) => clash(o, t))) { best = t; least = d; }
    }
    if (!best) return null;
    r = best;
  }
  const same = (a, b) => Math.abs(a - b) < EPS;
  const out = placed(r, cols);
  out.lines = { x: [r[0], r[0] + w].filter((v) => others.some((o) => same(o[0], v) || same(o[0] + o[2], v))),
    y: [r[1], r[1] + h].filter((v) => others.some((o) => same(o[1], v) || same(o[1] + o[3], v))) };
  return out;
}

/** Sized by its corner: how big, stopping before the one beside it. */
export function sizeTo([x, y, w, h], { cols, rows, others = [], snap = true, pull = [0.08, 0.1], least = [0.3, 0.3] }) {
  const fit = (v, from, end, i, min) => {
    const max = end - from;
    let out = Math.max(min, Math.min(max, v));
    if (snap) return Math.max(Math.min(1, max), Math.min(max, Math.round(from + out) - from || 1));
    for (const c of [...Array.from({ length: Math.ceil(end) + 1 }, (_, k) => k - from), 1, ...others.flatMap((o) => [o[i] - from, o[i] + o[i + 2] - from])]) {
      if (c >= min && c <= max + EPS && Math.abs(c - v) < pull[i]) { out = c; break; }
    }
    return out;
  };
  let W = fit(w, x, cols, 0, least[0]), H = fit(h, y, rows, 1, least[1]);
  if (!snap) {
    // (never over another: it stops at the page's gap before it)
    for (const o of others) {
      if (!clash(o, [x, y, W, H])) continue;
      const a = o[0] - x, b = o[1] - y;
      if (a > least[0] && (b <= least[1] || W - a < H - b)) W = a; else if (b > least[1]) H = b;
    }
  }
  return [x, y, round(W), round(H)];
}

// ---------------------------------------------------------------- titles
const SIZE = { s: 13, m: 16, l: 22, xl: 32 };
const lines = (b) => String(b.label || "").split("\n");
/** Words short enough for a row of their own (a note stands on a button's place). */
export const isTitle = (b) => b.kind === "label" && b.sits !== "side" && (b.h || 1) === 1 && lines(b).length <= 2 && String(b.label || "").length <= 70;
/** The rows and columns that only hold titles: [how high each row is, in
 *  pixels before the desk's own scale (0: like the rest)], [narrow ones]. */
export function slim(list, cols, rows) {
  const high = Array(rows).fill(0), narrow = Array(cols).fill(false);
  for (let r = 0; r < rows; r++) {
    const on = list.filter(({ r: [, y, , h] }) => y < r + 1 - EPS && y + h > r + EPS);
    if (on.length && on.every(({ b, at }) => !at && isTitle(b))) high[r] = Math.max(...on.map(({ b }) => Math.round(SIZE[b.text || "m"] * 1.25 * lines(b).length) + 10));
  }
  for (let c = 0; c < cols; c++) {
    const on = list.filter(({ r: [x, , w] }) => x < c + 1 - EPS && x + w > c + EPS), own = on.filter(({ r: [, , w] }) => w <= 1);
    narrow[c] = own.length > 0 && own.every(({ b, at }) => !at && b.kind === "label" && b.sits === "side") && on.every(({ b }) => b.kind === "label");
  }
  return [high, narrow];
}
