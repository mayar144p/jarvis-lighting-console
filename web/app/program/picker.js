// Colour picker: a disc with every hue round its edge and white in its
// middle.  Drag anywhere on it; arrow keys nudge (left / right the hue, up /
// down how strong; Shift = bigger steps).  The selected lights stand on it
// where their own colours are, so a mix of colours is a picture, not "mix".
// How dark a colour is, is not on the disc (that is the Level's job): it
// keeps the darkness a colour came with, and `shade` sets it.

export function hsvToRgb(h, s, v) {
  const f = (n) => {
    const k = (n + h / 60) % 6;
    return v - v * s * Math.max(0, Math.min(k, 4 - k, 1));
  };
  return [f(5), f(3), f(1)].map((x) => Math.round(x * 255));
}

export function rgbToHsv(r, g, b) {
  r /= 255; g /= 255; b /= 255;
  const max = Math.max(r, g, b), min = Math.min(r, g, b), d = max - min;
  let hh = 0;
  if (d) {
    if (max === r) hh = ((g - b) / d) % 6;
    else if (max === g) hh = (b - r) / d + 2;
    else hh = (r - g) / d + 4;
    hh *= 60;
    if (hh < 0) hh += 360;
  }
  return [hh, max ? d / max : 0, max];
}

export const hexToRgb = (hex) => {
  const s = String(hex || "").replace("#", "");
  const full = s.length === 3 ? s.split("").map((c) => c + c).join("") : s;
  if (!/^[0-9a-f]{6}$/i.test(full)) return null;
  const n = parseInt(full, 16);
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
};

export const rgbToHex = (r, g, b) => "#" + [r, g, b].map((x) => x.toString(16).padStart(2, "0")).join("");

export function createPicker(canvas, onPick) {
  const ctx = canvas.getContext("2d");
  const W = canvas.width, C = W / 2, R = W * 0.455;
  let hsv = [0, 0, 1], drag = false, lights = [];

  // the disc, drawn once: the hues round it (red at the top), white over them towards the middle
  const disc = document.createElement("canvas");
  disc.width = disc.height = W;
  {
    const g = disc.getContext("2d"), hue = g.createConicGradient(-Math.PI / 2, C, C);
    for (let a = 0; a <= 360; a += 15) hue.addColorStop(a / 360, `rgb(${hsvToRgb(a % 360, 1, 1).join(",")})`);
    g.fillStyle = hue;
    g.beginPath(); g.arc(C, C, R, 0, Math.PI * 2); g.fill();
    const white = g.createRadialGradient(C, C, 0, C, C, R);
    white.addColorStop(0, "rgba(255,255,255,1)"); white.addColorStop(0.06, "rgba(255,255,255,1)"); white.addColorStop(0.97, "rgba(255,255,255,0)");
    g.fillStyle = white;
    g.beginPath(); g.arc(C, C, R, 0, Math.PI * 2); g.fill();
    g.strokeStyle = "rgba(0,0,0,.35)"; g.lineWidth = W * 0.004;
    g.beginPath(); g.arc(C, C, R - W * 0.002, 0, Math.PI * 2); g.stroke();
  }
  const place = (hh, sat) => { const a = (hh - 90) * Math.PI / 180, r = Math.max(0, Math.min(1, sat)) * R; return [C + Math.cos(a) * r, C + Math.sin(a) * r]; };
  const spot = (px, py, r, fill, line) => {
    const lim = (v) => Math.max(r + 4, Math.min(W - r - 4, v)), x = lim(px), y = lim(py);      // (never cut off at the edge)
    ctx.save();
    ctx.shadowColor = "rgba(0,0,0,.55)"; ctx.shadowBlur = W * 0.018; ctx.shadowOffsetY = W * 0.004;
    ctx.fillStyle = "#fff"; ctx.beginPath(); ctx.arc(x, y, r, 0, Math.PI * 2); ctx.fill();
    ctx.restore();
    ctx.fillStyle = fill; ctx.beginPath(); ctx.arc(x, y, r - line, 0, Math.PI * 2); ctx.fill();
    return [x, y];
  };
  function draw() {
    ctx.clearRect(0, 0, W, W);
    ctx.drawImage(disc, 0, 0);
    // the lights in more than one colour: each colour a spot, its light's number or how many
    if (!drag && lights.length > 1) {
      const px = W / (canvas.clientWidth || W);      // (a small disc: the numbers stay readable)
      const r = Math.max(W * 0.036, 11 * px);
      for (const l of lights) {
        const [x, y] = spot(...place(l.hsv[0], l.hsv[1]), r, `rgb(${hsvToRgb(l.hsv[0], l.hsv[1], 1).join(",")})`, 2 * px);
        ctx.fillStyle = "#000"; ctx.font = `600 ${Math.round(r * 0.95)}px ${getComputedStyle(document.body).fontFamily}`;
        ctx.textAlign = "center"; ctx.textBaseline = "middle";
        ctx.fillText(l.text, x, y + W * 0.002);
      }
      return;
    }
    const [x, y] = place(hsv[0], hsv[1]);
    spot(x, y, W * (drag ? 0.052 : 0.04), `rgb(${hsvToRgb(...hsv).join(",")})`, W * 0.009);
  }
  const emit = (final) => {
    draw();
    onPick(rgbToHex(...hsvToRgb(...hsv)), final);
  };
  function apply(e) {
    const q = canvas.getBoundingClientRect();
    const x = (e.clientX - q.left) * W / q.width - C, y = (e.clientY - q.top) * W / q.height - C;
    const s = Math.hypot(x, y) / R;
    if (s > 0.02) hsv[0] = (Math.atan2(y, x) * 180 / Math.PI + 450) % 360;
    hsv[1] = s < 0.06 ? 0 : s > 0.96 ? 1 : (s - 0.06) / 0.9;       // (the middle is white, the edge full: no need to hit a pixel)
    if (hsv[2] < 0.02) hsv[2] = 1;                                 // (from black: a picked colour is seen)
  }
  canvas.addEventListener("pointerdown", (e) => {
    const q = canvas.getBoundingClientRect();
    if (e.button || Math.hypot(e.clientX - q.left - q.width / 2, e.clientY - q.top - q.height / 2) > q.width / 2 + 4) return;
    drag = true;
    canvas.setPointerCapture(e.pointerId);
    apply(e);
    emit(false);
  });
  canvas.addEventListener("pointermove", (e) => { if (drag) { apply(e); emit(false); } });
  const end = () => { if (drag) { drag = false; lights = []; emit(true); } };
  canvas.addEventListener("pointerup", end);
  canvas.addEventListener("pointercancel", end);
  canvas.tabIndex = 0;
  canvas.addEventListener("keydown", (e) => {
    const k = e.shiftKey ? 10 : 2;
    if (e.key === "ArrowLeft") hsv[0] = (hsv[0] - k + 360) % 360;
    else if (e.key === "ArrowRight") hsv[0] = (hsv[0] + k) % 360;
    else if (e.key === "ArrowUp") hsv[1] = Math.min(1, hsv[1] + k / 100);
    else if (e.key === "ArrowDown") hsv[1] = Math.max(0, hsv[1] - k / 100);
    else return;
    e.preventDefault();
    e.stopPropagation();
    lights = [];
    emit(true);
  });
  draw();
  const api = {
    set(hex) {
      const rgb = hexToRgb(hex);
      if (!rgb || drag) return;
      const next = rgbToHsv(...rgb);
      if (next[1] < 0.01) next[0] = hsv[0];         // keep the hue for greys
      hsv = next;
      draw();
    },
    /** The selected lights' own colours, [{n, hex}]: spots on the disc when they differ. */
    lights(list) {
      if (drag) return;
      const spots = [];
      for (const { n, hex } of list) {
        const rgb = hexToRgb(hex);
        if (!rgb || !Math.max(...rgb)) continue;
        const c = rgbToHsv(...rgb), at = place(c[0], c[1]);
        const near = spots.find((q) => Math.hypot(q.at[0] - at[0], q.at[1] - at[1]) < W * 0.05);
        if (near) near.n.push(n); else spots.push({ n: [n], hsv: c, at });
      }
      for (const q of spots) q.text = q.n.length === 1 ? String(q.n[0]) : `${q.n.length}×`;
      lights = spots;
      draw();
    },
    /** How many colours the selected lights are in (0 or 1: one marker). */
    get spots() { return lights.length; },
    /** How dark: 0 (black) to 1. */
    get shade() { return hsv[2]; },
    set shade(v) { hsv[2] = Math.max(0, Math.min(1, v)); lights = []; emit(false); },
    /** The colour at its brightest (what the darkness slider runs up to). */
    get full() { return rgbToHex(...hsvToRgb(hsv[0], hsv[1], 1)); },
  };
  return api;
}
