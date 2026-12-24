// A button as one solid colour with its name on it - for who would rather
// read than look at pictures of the lights.  Its colour is the one it was
// given; else the light it makes; else what kind of thing it does.  Off it
// is the colour held back, on it is all of it, with a white edge.  The words
// are always the ones that read best on it.
const KIND = { flash: "#dfe7f1", strobe: "#45a7ff", kill: "#e5484d", blackout: "#e5484d", estop: "#e5484d", fxkill: "#e5484d", fx: "#8b5cf6", move: "#14b8a6",
  custom: "#5b7cfa", preset: "#5b7cfa", several: "#ec4899", go: "#22c55e", cuelist: "#16a34a", release: "#f97316", sfx: "#f59e0b", fog: "#f59e0b", laser: "#f59e0b", arm: "#f59e0b",
  page: "#64748b", folder: "#64748b", label: "#334155" };
const MOVING = new Set(["circle", "pan_sweep", "tilt_bounce", "figure_eight", "fan_pan", "range"]);
// (these are known by what they light: the colour comes with the picture's own data)
const LIT = new Set(["custom", "preset", "several"]);
/** [its colour, whether the light it makes says it better]. */
export function solidColour(b) {
  const own = b.kind === "colour" ? b.colour || "#ffffff" : b.tint || (["flash", "strobe", "custom"].includes(b.kind) ? b.colour : "");
  if (own) return [own.toLowerCase() === "#ffffff" ? KIND.flash : own, false];
  return [b.kind === "fx" && MOVING.has(b.fx) ? KIND.move : KIND[b.kill ? "kill" : b.kind] || KIND.custom, LIT.has(b.kind) && !b.kill];
}
const rgb = (hex) => { const n = parseInt(String(hex).slice(1), 16) || 0; return [n >> 16, (n >> 8) & 255, n & 255]; };
const lum = (c) => { const [r, g, b] = c.map((v) => { v /= 255; return v <= 0.04 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4; }); return 0.2126 * r + 0.7152 * g + 0.0722 * b; };
const DARK = [14, 16, 20];
const on = (c, ink) => { const a = lum(c), b = lum(ink); return (Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05); };
const css = (c) => `rgb(${c.map(Math.round).join(" ")})`;
const inkOn = (c) => (on(c, DARK) > on(c, [255, 255, 255]) ? DARK : [255, 255, 255]);
/** Paint it: `hex` or [r, g, b]. */
export function solidTile(el, hex) {
  const full = Array.isArray(hex) ? hex : rgb(hex);
  let off = full;
  for (const k of [0.6, 0.54, 0.48, 0.42, 0.36]) { off = full.map((v, i) => v * k + DARK[i] * (1 - k)); if (on(off, inkOn(off)) >= 5) break; }
  for (const [k, v] of [["--s", css(full)], ["--s-ink", css(inkOn(full))], ["--s-off", css(off)], ["--s-off-ink", css(inkOn(off))]]) el.style.setProperty(k, v);
}
