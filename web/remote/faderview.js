// The phone's Faders and Timeline.

import { icon } from "../app/core/icons.js";
import { faderGroups, groupColour } from "../app/play/groupcolour.js";
import { connected, h, pressNow } from "./base.js";
import { fader } from "./fader.js";
import { act, lite, snap, snapOr } from "./link.js";
import { lamps } from "./livepic.js";
import { groupsThere } from "./remote.js";
import { capture, ink, paint } from "./tiles.js";

// ------------------------------------------------------------- faders
// Channel strips, standing side by side: the grand master first (it stays
// while the others scroll sideways), then a fader per group (its lights at
// that share of whatever they are doing, as on the desk's group masters).
const groupLevel = (g) => ((lite.group_masters || {})[g.n] ?? g.master ?? 100);

function strip({ key, name, value, send, colour, heads }) {
  const out = h("output"), inp = h("input", { type: "range", min: 0, max: 100, value, "aria-label": `${name} level` });
  const rail = h("div.rm-fd.up", h("i.rm-fd-rail"), h("i.rm-fd-fill"), h("i.rm-fd-cap"), inp);
  const dots = heads && heads.length ? h("canvas.rm-lamps", { "aria-hidden": "true" }) : null;
  const el = h("section.rm-fader" + (key === "master" ? ".lead" : ""), { dataset: { key } }, out, rail, dots, h("b", name));
  paint(el, colour);
  el.live = fader({ box: el, rail, input: inp, stands: () => true, twice: true, send, show: (v) => { out.textContent = `${v}%`; el.classList.toggle("down", v < 100); } }).live;
  if (dots) lamps(dots, heads);
  return el;
}

export function renderFaders(play) {
  const key = JSON.stringify(groupsThere().map((g) => [g.n, g.name, g.colour, g.heads, g.at, g.off]));
  if (play.dataset.faders === key && play.querySelector(".rm-strips")) return;
  play.dataset.faders = key;
  play.replaceChildren(h("div.rm-strips",
    strip({ key: "master", name: "Grand master", value: Math.round(snapOr("master", 100)), colour: ink("--lit", "#f1ede2"), send: (x) => act("master", { level: x }).catch(() => {}) }),
    ...faderGroups(groupsThere()).map(([g, i]) => strip({ key: `g${g.n}`, name: g.name || `Group ${g.n}`, value: Math.round(groupLevel(g)), colour: groupColour(g, i), heads: g.heads,
      send: (x) => act("group_master", { group: g.n, level: x }).catch(() => {}) }))),
  h("p.rm-hint", "Tap twice for 100%. Slide off sideways to move finer."));
}

export function liveFaders() {
  for (const el of document.querySelectorAll(".rm-fader[data-key]")) {
    const k = el.dataset.key, g = k === "master" ? null : groupsThere().find((x) => `g${x.n}` === k);
    if (k === "master") el.live(Math.round(snapOr("master", 100))); else if (g) el.live(Math.round(groupLevel(g)));
  }
}

// ------------------------------------------------------------- timeline
const clock = (s) => { s = Math.max(0, Math.round(s || 0)); return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}`; };

const TRACK_SAYS = { cue: "Cues", button: "Buttons", fx: "Effects", level: "Level" };

export function renderTimeline(play) {
  const doc = (snap && snap.timeline) || {}, key = JSON.stringify([doc.length, doc.bpm, doc.loop, doc.markers, doc.tracks]);
  if (play.dataset.timeline === key && play.querySelector(".rm-tl")) return;
  play.dataset.timeline = key;
  const len = doc.length || 1, pct = (t) => `${100 * Math.max(0, Math.min(1, t / len))}%`;
  const tracks = (doc.tracks || []).filter((t) => (t.clips || []).length);
  const marks = (doc.markers || []).map((m) => ({ t: m.t ?? m.at ?? 0, name: m.name || "" }));
  const parts = marks.map((m, i) => { const el = h("span.rm-tl-part", m.name); el.style.left = pct(m.t); el.style.width = `calc(${pct((marks[i + 1] ? marks[i + 1].t : len) - m.t)} - 1px)`; return el; });
  const lanes = tracks.map((t) => h("div.rm-tl-lane", { title: t.name || TRACK_SAYS[t.kind] || "" }, ...t.clips.map((c, i) => {
    const el = h("i" + (c.dur || t.kind === "cue" ? "" : ".at")), end = c.dur ? c.t + c.dur : t.kind === "cue" && t.clips[i + 1] ? t.clips[i + 1].t : t.kind === "cue" ? len : c.t;
    el.style.left = pct(c.t); el.style.width = `calc(${pct(end - c.t)} - 1px)`;
    return el;
  })));
  const bar = h("div.rm-tl-bar", h("i.rm-tl-pos"), parts.length ? h("div.rm-tl-parts", ...parts) : null, ...lanes, h("i.rm-tl-now-line"));
  // tap or drag on it: go to that point (while the finger slides only the line and the clock move)
  let finger = null, at = 0;
  const where = (e) => { const r = bar.getBoundingClientRect(); at = Math.round(Math.max(0, Math.min(1, (e.clientX - r.left) / r.width)) * (doc.length || 0) * 10) / 10; bar.dataset.to = at; liveTimeline(); };
  const seek = () => act("timeline_seek", { t: at }).catch(() => {});
  bar.addEventListener("pointerdown", (e) => { if (finger !== null || !connected) return; finger = e.pointerId; capture(bar, finger); where(e); seek(); });
  bar.addEventListener("pointermove", (e) => { if (e.pointerId === finger) where(e); });
  const done = (e) => { if (e.pointerId !== finger) return; finger = null; if (e.type === "pointerup") seek(); setTimeout(() => { if (finger === null) delete bar.dataset.to; }, 300); };
  for (const ev of ["pointerup", "pointercancel"]) bar.addEventListener(ev, done);
  const play1 = h("button.rm-tl-play", { type: "button" }, icon("play"), h("b", "Play")), stop = h("button", { type: "button" }, icon("stop"), h("b", "Stop"));
  pressNow(play1, () => act(tlNow().playing ? "timeline_pause" : "timeline_play").catch(() => {}));
  pressNow(stop, () => act("timeline_stop").catch(() => {}));
  play.replaceChildren(h("section.rm-tl",
    h("div.rm-tl-time", h("small.rm-tl-in", ""), h("b.rm-tl-now", "0:00"), h("span", `of ${clock(doc.length)}`)),
    bar,
    h("p.rm-tl-note", `${tracks.length} track${tracks.length === 1 ? "" : "s"} · ${doc.bpm ? Math.round(doc.bpm) + " BPM · " : ""}${doc.loop ? "loops" : "plays once"}`),
    h("div.rm-tl-btns", stop, play1)));
}

const tlNow = () => lite.timeline || ((snap && snap.timeline) || {}).transport || {};

export const put = (node, t) => { if (node.textContent !== t) node.textContent = t; };

export function liveTimeline() {
  const el = document.querySelector(".rm-tl");
  if (!el) return;
  const t = tlNow(), bar = el.querySelector(".rm-tl-bar"), pos = bar.dataset.to !== undefined ? +bar.dataset.to : t.pos || 0, k = Math.min(1, pos / (t.length || 1));
  put(el.querySelector(".rm-tl-now"), clock(pos));
  const part = (((snap && snap.timeline) || {}).markers || []).filter((m) => (m.t ?? m.at ?? 0) <= pos + 0.05).pop();
  put(el.querySelector(".rm-tl-in"), (part && part.name) || (t.playing ? "Playing" : "Stopped"));
  el.querySelector(".rm-tl-pos").style.transform = `scaleX(${k.toFixed(4)})`;
  el.querySelector(".rm-tl-now-line").style.left = `${(k * 100).toFixed(2)}%`;
  const play = el.querySelector(".rm-tl-play");
  if (play.classList.contains("on") !== !!t.playing) { play.classList.toggle("on", !!t.playing); play.replaceChildren(icon(t.playing ? "pause" : "play"), h("b", t.playing ? "Pause" : "Play")); }
}
