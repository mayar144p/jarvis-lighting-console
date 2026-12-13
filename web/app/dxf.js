// A CAD floor plan (DXF, the text format AutoCAD, DraftSight, LibreCAD and
// most architects' tools save): its lines, polylines, circles and arcs
// drawn at their real size - so the plan needs no "set the scale" step -
// and the biggest closed shape in it, offered as the room's walls.
// (DWG, AutoCAD's own binary format, has no open reader: save as DXF.)

const UNIT_M = { 1: 0.0254, 2: 0.3048, 4: 0.001, 5: 0.01, 6: 1 };   // $INSUNITS

function pairs(text) {
  const lines = text.split(/\r?\n/);
  const out = [];
  for (let i = 0; i + 1 < lines.length; i += 2) out.push([parseInt(lines[i], 10), lines[i + 1].trim()]);
  return out;
}

/** -> {segs: [[x0,y0,x1,y1]...], closed: [[[x,y]...]...], unit (m per unit)} */
export function parseDxf(text) {
  const P = pairs(text);
  let unit = 0;
  for (let i = 0; i < P.length; i++) {
    if (P[i][0] === 9 && P[i][1] === "$INSUNITS" && P[i + 1]) unit = UNIT_M[parseInt(P[i + 1][1], 10)] || 0;
  }
  const segs = [], closed = [];
  let i = P.findIndex(([c, v]) => c === 2 && v === "ENTITIES");
  if (i < 0) i = 0;
  const arc = (cx, cy, r, a0, a1) => {
    let sweep = a1 - a0;
    while (sweep <= 0) sweep += 360;
    const n = Math.max(8, Math.ceil(sweep / 10));
    let px = cx + r * Math.cos(a0 * Math.PI / 180), py = cy + r * Math.sin(a0 * Math.PI / 180);
    const pts = [[px, py]];
    for (let k = 1; k <= n; k++) {
      const a = (a0 + sweep * k / n) * Math.PI / 180;
      const x = cx + r * Math.cos(a), y = cy + r * Math.sin(a);
      segs.push([px, py, x, y]);
      pts.push([x, y]);
      px = x; py = y;
    }
    return pts;
  };
  let poly = null;                         // an old-style POLYLINE being read
  while (i < P.length) {
    const [c, v] = P[i];
    if (c === 0 && v === "ENDSEC") break;
    if (c !== 0) { i++; continue; }
    const type = v;
    const f = {};
    const xs = [], ys = [], bulges = [];
    i++;
    while (i < P.length && P[i][0] !== 0) {
      const [cc, vv] = P[i];
      if (cc === 10) xs.push(+vv);
      else if (cc === 20) ys.push(+vv);
      else if (cc === 42) bulges[xs.length - 1] = +vv;
      else f[cc] = vv;
      i++;
    }
    if (type === "LINE") segs.push([xs[0], ys[0], +f[11], +f[21]]);
    else if (type === "LWPOLYLINE") {
      const pts = xs.map((x, k) => [x, ys[k]]);
      const shut = (parseInt(f[70] || "0", 10) & 1) === 1;
      for (let k = 0; k + 1 < pts.length; k++) segs.push([...pts[k], ...pts[k + 1]]);
      if (shut && pts.length > 2) { segs.push([...pts[pts.length - 1], ...pts[0]]); closed.push(pts); }
    } else if (type === "POLYLINE") {
      poly = { pts: [], shut: (parseInt(f[70] || "0", 10) & 1) === 1 };
    } else if (type === "VERTEX" && poly) {
      poly.pts.push([xs[0], ys[0]]);
    } else if (type === "SEQEND" && poly) {
      const pts = poly.pts;
      for (let k = 0; k + 1 < pts.length; k++) segs.push([...pts[k], ...pts[k + 1]]);
      if (poly.shut && pts.length > 2) { segs.push([...pts[pts.length - 1], ...pts[0]]); closed.push(pts); }
      poly = null;
    } else if (type === "CIRCLE") arc(xs[0], ys[0], +f[40], 0, 360);
    else if (type === "ARC") arc(xs[0], ys[0], +f[40], +f[50], +f[51]);
  }
  const good = segs.filter((s) => s.every(Number.isFinite));
  if (!unit) {
    // no units saved: a plan hundreds of units across is in millimetres
    let w = 0;
    for (const s of good) w = Math.max(w, Math.abs(s[0]), Math.abs(s[2]), Math.abs(s[1]), Math.abs(s[3]));
    unit = w > 400 ? 0.001 : 1;
  }
  return { segs: good, closed, unit };
}

const area = (pts) => Math.abs(pts.reduce((a, p, k) => { const q = pts[(k + 1) % pts.length]; return a + p[0] * q[1] - q[0] * p[1]; }, 0) / 2);

/** The DXF drawn on a canvas (black on white), its real width in metres,
 *  and its biggest closed shape in plan metres about the picture's middle
 *  ([x, z], z towards the bottom of the drawing). */
export function dxfToPlan(text) {
  const { segs, closed, unit } = parseDxf(text);
  if (!segs.length) throw new Error("no lines found in that DXF");
  let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
  for (const s of segs) {
    x0 = Math.min(x0, s[0], s[2]); x1 = Math.max(x1, s[0], s[2]);
    y0 = Math.min(y0, s[1], s[3]); y1 = Math.max(y1, s[1], s[3]);
  }
  const w = Math.max(1e-6, x1 - x0), hgt = Math.max(1e-6, y1 - y0);
  const k = 3000 / Math.max(w, hgt), pad = 20;
  const c = document.createElement("canvas");
  c.width = Math.round(w * k) + pad * 2;
  c.height = Math.round(hgt * k) + pad * 2;
  const g = c.getContext("2d");
  g.fillStyle = "#fff";
  g.fillRect(0, 0, c.width, c.height);
  g.strokeStyle = "#000";
  g.lineWidth = 2;
  g.beginPath();
  for (const s of segs) {
    g.moveTo(pad + (s[0] - x0) * k, pad + (y1 - s[1]) * k);
    g.lineTo(pad + (s[2] - x0) * k, pad + (y1 - s[3]) * k);
  }
  g.stroke();
  const metres = (c.width / k) * unit;           // the picture's width, padding and all
  const big = closed.length ? closed.reduce((a, b) => (area(b) > area(a) ? b : a)) : null;
  const mx = (x0 + x1) / 2, my = (y0 + y1) / 2;
  const outline = big && area(big) * unit * unit > 4
    ? big.map(([x, y]) => [Math.round((x - mx) * unit * 100) / 100, Math.round((my - y) * unit * 100) / 100]) : null;
  return { canvas: c, type: "image/png", metres, outline };
}
