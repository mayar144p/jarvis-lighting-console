// The show timeline: tracks of timed clips under a playhead, with the
// song's waveform, a beat grid and snapping.  The engine owns the clock
// (lights stay in time even if this tab stutters); this panel draws it,
// edits it, and keeps the audio following the engine.
import { fxPicture, wake } from "../program/fxpicture.js";
import { post, token } from "../core/api.js";
import { state, on } from "../core/store.js";
import { run } from "../core/actions.js";
import { count, $, h, menu, modal, toast, promptBox, typingInField, cssVar, pressNow } from "../core/ui.js";
import { songParts, loudness, musicTraits } from "./songparts.js";
import { icon } from "../core/icons.js";
import { cards, keys, num, top } from "../core/menuparts.js";
import { hasExtra } from "../shell/extras.js";
import { timecodeItems } from "./timecode.js";
import { groupColour, GROUP_TINTS } from "../play/groupcolour.js";
import { shortcutsOn } from "../core/shortcuts.js";
import { rigThumb } from "../rig/rigthumb.js";
import { peekAlong } from "../rig/peek.js";
import { listName } from "../play/cuedialogs.js";

const LANE_H = 46;
const KINDS = [["cue", "Cues", "a cue list's cues, each at its moment"],
  ["button", "Buttons", "flashes, strobes and hits, held as drawn"],
  ["fx", "Effects", "an effect on a group or a kind of light"],
  ["level", "Level", "a cue list's fader or the master, up and down along the song"]];
const FX = [["rainbow", "Rainbow"], ["circle", "Circle"], ["figure_eight", "Figure 8"], ["pan_sweep", "Pan sweep"],
  ["breathe", "Breathe"], ["dimmer_chase", "Dimmer chase"], ["sparks", "Sparks"]];
const TARGETS = [["all", "All lights"], ["spot", "Moving spots"], ["beam", "Beams"], ["wash", "Washes"], ["par", "PARs"], ["bar", "Bars"]];

let pxs = 24;                         // pixels per second
let fitted = true;                    // the whole song in sight, until zoomed by hand
let snap = "beat";
let transport = { playing: false, pos: 0, length: 120, loop: false };
let stamp = 0;                        // performance.now() of the last transport
let docSig = "";
let audio = null;                     // {el, id, peaks, rate, url}
let taps = [];
let selectedClip = null;
let visible = false;

const doc = () => (state.snap && state.snap.timeline) || { length: 120, bpm: 120, tracks: [], markers: [], audio: null };
const beat = () => 60 / (doc().bpm || 120);

function snapT(t, free = false) {
  if (free || snap === "off") return Math.max(0, Math.round(t * 100) / 100);
  const step = snap === "beat" ? beat() : snap === "bar" ? beat() * 4 : +snap;
  return Math.max(0, Math.round(t / step) * step);
}

function fmt(t) {
  const m = Math.floor(t / 60), s = t - m * 60;
  return `${m}:${s.toFixed(1).padStart(4, "0")}`;
}

// the ruler names every Nth bar - 1, 2, 4, 8, 16... - at least 72 px apart,
// and the lanes' grid lines fall on those bars
function barsEvery() {
  const barPx = beat() * 4 * pxs;
  let every = 1;
  while (every * barPx < 72 && every < 1024) every *= 2;
  return every;
}

// a track's colour: an effect track takes its group's (as on its fader),
// or one of the group colours by its place; cues and hits are quiet, a
// level is the dimmer's gold
function trackColour(tr, i) {
  if (tr.kind === "level") return "var(--f-dim)";
  if (tr.kind !== "fx") return "var(--text-2)";
  const groups = (state.snap && state.snap.groups) || [];
  const used = new Set(tr.clips.map((c) => c.target && c.target.group).filter((x) => x !== undefined && x !== null && x !== ""));
  const bare = String(tr.name || "").replace(/^Auto · /, "");
  const gi = used.size === 1 ? groups.findIndex((g) => g.n === [...used][0] || g.name === [...used][0]) : groups.findIndex((g) => g.name === bare);
  return gi >= 0 ? groupColour(groups[gi], gi) : GROUP_TINTS[i % GROUP_TINTS.length];
}
const listOf = (tr) => ((state.snap && state.snap.playbacks) || []).find((p) => p.n === tr.playback) || { n: tr.playback };
// a track nobody named is called what it plays
const trackName = (tr) => { const s = String(tr.name || "").replace(/^Auto · /, ""); return tr.kind === "cue" && (!s || /^cue( list \d+)?$/i.test(s)) ? listName(listOf(tr)) : s; };
const KIND_LINE = { cue: (tr) => `Cues, list ${tr.playback}`, button: () => "Button presses", fx: () => "Effects",
  level: (tr) => (tr.target === "master" ? "Level, the master" : `Level, cue list ${String(tr.target || "").replace("pb", "")}`) };

// (Mute is a key on the track itself)
const KIND_PIC = { cue: "cues", button: "button", fx: "wave", level: "sliders" };
function trackMenu(anchor, tr) {
  menu(anchor, [
    top({ pic: KIND_PIC[tr.kind] || "music", name: trackName(tr), small: `${(KIND_LINE[tr.kind] || (() => ""))(tr)} · ${tr.clips.length ? count(tr.clips.length, "clip") : "empty"}`, rename: (name) => run("timeline_track", { id: tr.id, name }) }),
    { icon: "bin", label: "Delete the track", danger: true, hint: "Undo brings it back", run: () => run("timeline_track", { id: tr.id, remove: true }) },
  ]);
}

function pos() {
  if (!transport.playing) return transport.pos;
  return Math.min(transport.length, transport.pos + (performance.now() - stamp) / 1000 * (transport.rate || 1));
}

// ------------------------------------------------------------ drawing
/** Zoom about the playhead (or the middle, when it is out of sight). */
function zoom(to) {
  const sc = $("#tl-scroll"), head = pos() * pxs - sc.scrollLeft;
  const x = head > 0 && head < sc.clientWidth ? head : sc.clientWidth / 2, t = (sc.scrollLeft + x) / pxs;
  fitted = false;
  pxs = Math.max(2, Math.min(240, to));
  docSig = ""; render();
  sc.scrollLeft = t * pxs - x;
}
function fit() {
  const w = $("#tl-scroll").clientWidth;
  if (w > 100) pxs = Math.max(2, Math.min(60, (w - 24) / Math.max(1, doc().length)));
}

function render() {
  if (fitted) fit();
  const d = doc();
  const sig = JSON.stringify([d, pxs]);
  $("#tl-len").textContent = fmt(d.length);
  $("#tl-loop").classList.toggle("on", !!d.loop);
  if (sig === docSig) return;
  docSig = sig;
  const width = Math.max(600, Math.ceil(d.length * pxs) + (fitted ? 20 : 40));
  const canvas = $("#tl-canvas");
  canvas.style.width = width + "px";
  // the lanes' faint lines fall on the bars the ruler names
  canvas.style.setProperty("--bar-px", `${Math.max(4, beat() * 4 * pxs * barsEvery())}px`);
  // headers and lanes
  const heads = [h("div.tl-head.ruler-head", h("label.tl-tempo", { title: "The timeline's tempo, for its bars: type it here, or find or tap it in Music…" }, "Bars at",
    tempoField(+(+d.bpm || 120).toFixed(1)), "BPM"))];
  const lanes = [];
  if (d.audio) {
    heads.push(h("div.tl-head.audio-head", h("b", "♪ " + d.audio.name),
      h("button.icon-x", { title: "Remove the audio", onclick: () => run("timeline_set", { clear_audio: true }) }, "×")));
    lanes.push(h("div.tl-lane.audio-lane", h("canvas.wave", { width, height: LANE_H })));
  }
  // the light itself, along the song
  if (d.tracks.some((tr) => tr.clips.length)) {
    heads.push(h("div.tl-head.light-head", h("div.tl-head-text", h("b", "The light"), h("small", "Every light, highest first"))));
    lanes.push(lightLane());
    askColours();
  }
  // each track: its colour down the edge, its name, what it plays, Mute, ⋯
  d.tracks.forEach((tr, i) => {
    const colour = trackColour(tr, i);
    const bare = trackName(tr);
    heads.push(h("div.tl-head" + (tr.mute ? ".muted" : ""), { dataset: { track: tr.id, kind: tr.kind }, style: `--k:${colour}` },
      h("div.tl-head-text", h("b", { title: tr.name.startsWith("Auto · ") ? `${bare} (made by the show builder)` : bare }, bare),
        h("small", (KIND_LINE[tr.kind] || (() => ""))(tr))),
      h("button.tl-mute" + (tr.mute ? ".on" : ""), { type: "button", "aria-pressed": String(!!tr.mute),
        title: tr.mute ? "Muted: click to play this track again" : "Mute this track", onclick: () => run("timeline_track", { id: tr.id, mute: !tr.mute }) }, "Mute"),
      h("button.tl-more", { type: "button", "aria-label": `${bare}: more`, title: "Its name, delete it", onclick: (e) => trackMenu(e.currentTarget, tr) }, "⋯")));
    lanes.push(lane(tr, width, colour));
  });
  $("#tl-heads").replaceChildren(...heads);
  $("#tl-lanes").replaceChildren(...lanes);
  // a word on how, while it is new: no tracks yet, or no clips on them
  const hint = $("#tl-hint");
  const clips = d.tracks.some((tr) => tr.clips.length);
  hint.hidden = clips || !d.tracks.length;
  hint.textContent = "Double-click a track to add · drag a clip to move it, its edge to resize · right-click to edit · Alt: no snap";
  drawStart(d);
  $("#tl").classList.toggle("has-parts", !!(d.markers || []).length);
  drawRuler(width);
  drawWave();
  drawLight();
  drawHead();
}

// ------------------------------------------------------------ the light
// What every light does along the song, worked out by the desk on a copy of
// itself (app/engine/peek.py song_colours): a row a light, the highest hung
// first, its colour from left to right.  The pointer on it shows that moment
// on the live picture; a click puts the playhead there.
let light = { v: "", rows: 0, cols: 0, dt: 1, rgb: "" }, lightCv = null, lightTimer = 0, lightAsk = 0;

function askColours(ms = 350) {
  clearTimeout(lightTimer);
  lightTimer = setTimeout(async () => {
    const mine = ++lightAsk;
    let more = true;
    while (more && visible && mine === lightAsk) {
      let r;
      try { r = await post("/api/console/song_colours", { v: light.v, have: light.rows ? light.rgb.length / 6 / light.rows : 0 }); } catch (e) { return; }
      if (mine !== lightAsk) return;
      if (r.v !== light.v || r.start === 0) light = { v: r.v, rows: r.rows, cols: r.cols, dt: r.dt || 1, rgb: r.rgb };
      else if (r.rgb) light.rgb += r.rgb;
      else if (!r.more) return;                       // (nothing new)
      lightCv = null;
      more = r.more;
      drawLight();
      drawWave();
    }
  }, ms);
}

// the colours, a dot a light and moment: stretched over the lane
function lightPicture() {
  if (lightCv || !light.rows || !light.rgb) return lightCv;
  lightCv = document.createElement("canvas");
  lightCv.width = light.cols; lightCv.height = light.rows;
  const g = lightCv.getContext("2d"), im = g.createImageData(light.cols, light.rows), n = light.rgb.length / 6;
  for (let i = 0; i < n; i++) {
    const v = parseInt(light.rgb.substr(i * 6, 6), 16), at = ((i % light.rows) * light.cols + Math.floor(i / light.rows)) * 4;
    im.data[at] = v >> 16; im.data[at + 1] = v >> 8 & 255; im.data[at + 2] = v & 255; im.data[at + 3] = 255;
  }
  g.putImageData(im, 0, 0);
  return lightCv;
}

function lightLane() {
  const cv = h("canvas.tl-light", { "aria-hidden": "true" });
  const el = h("div.tl-lane.light-lane", { title: "Click to go there" }, cv);
  const at = (e) => Math.max(0, Math.min(doc().length, (e.clientX - el.getBoundingClientRect().left) / pxs));
  el.dataset.peek = JSON.stringify({ at: 0 });
  el.addEventListener("pointermove", (e) => { if (!e.buttons) peekAlong(el, { at: +at(e).toFixed(2) }); });
  el.addEventListener("click", (e) => {
    const t = snapT(at(e), e.altKey);
    transport = { ...transport, pos: t }; stamp = performance.now(); drawHead();
    run("timeline_seek", { t });
  });
  return el;
}

function drawLight() {
  const cv = $("#tl-lanes .tl-light"), pic = lightPicture();
  if (!cv) return;
  const w = Math.round(doc().length * pxs), hh = cv.clientHeight || 60, dpr = Math.min(2, window.devicePixelRatio || 1);
  cv.style.width = w + "px";
  cv.width = Math.min(8192, w); cv.height = hh * dpr;
  const g = cv.getContext("2d");
  if (!pic) return;
  // soft from one moment to the next, sharp from one light to the next
  const wide = document.createElement("canvas");
  wide.width = cv.width; wide.height = light.rows;
  wide.getContext("2d").drawImage(pic, 0, 0, light.cols, light.rows, 0, 0, cv.width, light.rows);
  g.imageSmoothingEnabled = false;
  g.drawImage(wide, 0, 0, cv.width, cv.height);
  // a hair between the rows, so each light can be told from the next
  const row = cv.height / light.rows;
  if (row >= 3 * dpr) {
    g.fillStyle = cssVar("--base");
    for (let i = 1; i < light.rows; i++) g.fillRect(0, Math.round(i * row), cv.width, Math.max(1, dpr * 0.75));
  }
}

/** The colour most of the light has at `t`, or null: the music is drawn in it. */
function lightAt(t) {
  if (!light.rows || !light.rgb) return null;
  const i = Math.floor(t / light.dt) * light.rows * 6;
  if (i < 0 || i + light.rows * 6 > light.rgb.length) return null;
  let r = 0, g = 0, b = 0;
  for (let k = i; k < i + light.rows * 6; k += 6) { const v = parseInt(light.rgb.substr(k, 6), 16); r += v >> 16; g += v >> 8 & 255; b += v & 255; }
  const top = Math.max(r, g, b) / light.rows;
  if (top < 6) return null;
  const up = Math.max(1, 150 / top) / light.rows;                  // (a dim moment is still seen)
  return `rgb(${[r, g, b].map((x) => Math.min(255, Math.round(x * up))).join(" ")})`;
}

function lane(tr, width, colour) {
  const el = h("div.tl-lane" + (tr.mute ? ".muted" : ""), { dataset: { track: tr.id, kind: tr.kind } });
  el.style.width = width + "px";
  if (colour) el.style.setProperty("--k", colour);
  if (tr.kind === "level") {
    const svgNS = "http://www.w3.org/2000/svg";
    const svg = document.createElementNS(svgNS, "svg");
    svg.setAttribute("width", width);
    svg.setAttribute("height", LANE_H);
    const pts = tr.clips.map((c) => [c.t * pxs, (1 - c.v / 100) * (LANE_H - 8) + 4]);
    if (pts.length) {
      const all = [[0, pts[0][1]], ...pts, [width, pts[pts.length - 1][1]]];
      // the level filled under its line, the dimmer's gold
      const fill = document.createElementNS(svgNS, "polygon");
      fill.setAttribute("points", [...all, [width, LANE_H], [0, LANE_H]].map((p) => p.join(",")).join(" "));
      fill.setAttribute("class", "lvl-fill");
      svg.appendChild(fill);
      const line = document.createElementNS(svgNS, "polyline");
      line.setAttribute("points", all.map((p) => p.join(",")).join(" "));
      line.setAttribute("class", "lvl-line");
      svg.appendChild(line);
    }
    el.appendChild(svg);
    for (const c of tr.clips) {
      const dot = h("div.lvl-key", { title: `${c.v}% at ${fmt(c.t)} · drag to move, right-click to delete`, dataset: { clip: c.id } });
      dot.style.left = c.t * pxs + "px";
      dot.style.top = (1 - c.v / 100) * (LANE_H - 8) + 4 + "px";
      dragKey(dot, tr, c);
      dot.addEventListener("contextmenu", (e) => { e.preventDefault(); run("timeline_clip", { id: c.id, remove: true }); });
      el.appendChild(dot);
    }
  } else {
    tr.clips.forEach((c, i) => el.appendChild(clipEl(tr, c, tr.clips[i + 1])));
  }
  el.addEventListener("dblclick", (e) => {
    if (e.target !== el && !e.target.closest("svg")) return;
    const r = el.getBoundingClientRect();
    const t = snapT((e.clientX - r.left) / pxs, e.altKey);
    if (tr.kind === "level") {
      const v = Math.round(Math.max(0, Math.min(100, (1 - (e.clientY - r.top - 4) / (LANE_H - 8)) * 100)));
      run("timeline_clip", { track: tr.id, t, v });
    } else {
      addClip(tr, t, e);
    }
  });
  return el;
}

function clipLabel(tr, c) {
  if (c.label) return c.label;
  if (tr.kind === "cue") {
    const pb = ((state.snap && state.snap.playbacks) || []).find((p) => p.n === tr.playback);
    const cue = c.cue === "next" ? null : ((pb && pb.stack) || []).find((x) => x.n === c.cue);
    return c.cue === "next" ? "GO" : (cue && cue.name) || `Cue ${c.cue}`;
  }
  if (tr.kind === "button") {
    const b = (((state.snap && state.snap.quick) || {}).buttons || []).find((x) => x.id === c.button);
    return b ? b.label : c.button;
  }
  if (tr.kind === "fx") {
    const step = c.step && ((state.snap && state.snap.step_fx) || []).find((x) => x.id === c.step);
    const mv = c.move && ((state.snap && state.snap.moves) || []).find((x) => x.id === c.move);
    const name = c.step ? (c.label || (step && step.name) || "Step effect")
      : c.move ? (c.label || (mv && mv.name) || "Move") : (FX.find(([k]) => k === c.fx) || [c.fx, c.fx])[1];
    const t = c.target || {};
    const who = t.type ? (TARGETS.find(([k]) => k === t.type) || [0, t.type])[1] : t.group ? `group ${t.group}` : t.heads ? `${count(t.heads.length, "light")}` : "all";
    return `${name} · ${who}`;
  }
  return "";
}

// what a clip looks like, when it has a picture: a cue (up to the next one)
// or a button
function clipPic(tr, c) {
  if (tr.kind === "cue" && c.cue !== "next") return { cue: c.cue, playback: tr.playback };
  if (tr.kind === "button") return { button: c.button };
  return null;
}

function clipEl(tr, c, after) {
  const span = c.dur !== undefined, pic = clipPic(tr, c);
  // a cue stands until the next one on its track
  const until = tr.kind === "cue" ? ((after ? after.t : doc().length) - c.t) * pxs : 0;
  const wide = Math.max(until, (c.dur || 0) * pxs);
  const el = h("div.tl-clip." + tr.kind + (selectedClip === c.id ? ".sel" : "") + (span ? (wide < 30 ? ".thin" : "") : ".point"), {
    title: `${clipLabel(tr, c)} · ${fmt(c.t)}${span ? " for " + c.dur.toFixed(2) + " s" : ""}\nDrag to move · right-click for options`,
    dataset: { clip: c.id },
  }, pic && wide > 60 ? rigThumb(pic, wide > 230 ? ".by" : ".over") : null, h("span", clipLabel(tr, c)));
  if (pic) el.dataset.peek = JSON.stringify(pic);
  el.style.left = c.t * pxs + "px";
  if (until) el.style.width = Math.max(10, until - 1) + "px";
  if (span) {
    el.style.width = Math.max(6, c.dur * pxs) + "px";
    // (a short hit is moved here; its length is changed zoomed in, or with its Edit…)
    if (wide >= 18) {
      const grip = h("i.grip");
      el.appendChild(grip);
      dragClip(grip, tr, c, "dur");
    }
  }
  dragClip(el, tr, c, "t");
  el.addEventListener("contextmenu", (e) => {
    e.preventDefault();
    selectedClip = c.id;
    menu(el, [
      top({ pic: clipPic(tr, c) ? rigThumb(clipPic(tr, c)) : KIND_PIC[tr.kind] || "music", name: clipLabel(tr, c), small: `At ${fmt(c.t)}${c.dur !== undefined ? ` for ${c.dur.toFixed(1)} s` : ""}` }),
      keys([{ icon: "pen", label: "Edit…", run: () => addClip(tr, c.t, e, c) },
        { icon: "copy", label: "Duplicate after it", run: () => run("timeline_clip", { track: tr.id, ...c, id: undefined, t: c.t + (c.dur || beat() * 4) }) },
        { icon: "bin", label: "Delete", danger: true, title: "Undo brings it back", run: () => run("timeline_clip", { id: c.id, remove: true }) }]),
    ]);
  });
  return el;
}

function dragClip(handle, tr, c, what) {
  handle.addEventListener("pointerdown", (e) => {
    if (e.button !== 0) return;
    e.stopPropagation();
    e.preventDefault();
    selectedClip = c.id;
    const el = handle.closest(".tl-clip");
    el.classList.add("sel");
    handle.setPointerCapture(e.pointerId);
    const x0 = e.clientX;
    const start = what === "t" ? c.t : c.dur;
    let value = start;
    const move = (ev) => {
      const dt = (ev.clientX - x0) / pxs;
      if (what === "t") {
        value = snapT(start + dt, ev.altKey);
        el.style.left = value * pxs + "px";
      } else {
        value = Math.max(0.05, snapT(c.t + start + dt, ev.altKey) - c.t);
        el.style.width = Math.max(6, value * pxs) + "px";
      }
    };
    const up = () => {
      handle.removeEventListener("pointermove", move);
      handle.removeEventListener("pointerup", up);
      if (Math.abs(value - start) > 1e-3) run("timeline_clip", { id: c.id, [what]: +value.toFixed(3) });
    };
    handle.addEventListener("pointermove", move);
    handle.addEventListener("pointerup", up);
  });
}

function dragKey(dot, tr, c) {
  dot.addEventListener("pointerdown", (e) => {
    if (e.button !== 0) return;
    e.stopPropagation();
    dot.setPointerCapture(e.pointerId);
    const x0 = e.clientX, y0 = e.clientY;
    let t = c.t, v = c.v;
    const move = (ev) => {
      t = snapT(c.t + (ev.clientX - x0) / pxs, ev.altKey);
      v = Math.round(Math.max(0, Math.min(100, c.v - (ev.clientY - y0) / (LANE_H - 8) * 100)));
      dot.style.left = t * pxs + "px";
      dot.style.top = (1 - v / 100) * (LANE_H - 8) + 4 + "px";
    };
    const up = () => {
      dot.removeEventListener("pointermove", move);
      dot.removeEventListener("pointerup", up);
      if (t !== c.t || v !== c.v) run("timeline_clip", { id: c.id, t, v });
    };
    dot.addEventListener("pointermove", move);
    dot.addEventListener("pointerup", up);
  });
}

// The ruler: every Nth bar its number and its time ("17  0:32"), a line
// down to the lanes there, short ticks for the bars between (when there is
// room); the song's markers in amber.  As tall as the head beside it.
function drawRuler(width) {
  const cv = $("#tl-ruler");
  const head = $(".tl-head.ruler-head");
  const H = Math.max(18, Math.round(head ? head.getBoundingClientRect().height : 30) || 30);
  const k = H / ((doc().markers || []).length ? 50 : 30), dpr = window.devicePixelRatio || 1;
  cv.width = Math.round(width * dpr);
  cv.height = Math.round(H * dpr);
  cv.style.width = width + "px";             // (its height is the head's, in CSS: they line up whenever it is drawn)
  const g = cv.getContext("2d");
  g.setTransform(dpr, 0, 0, dpr, 0, 0);
  g.clearRect(0, 0, width, H);
  const font = cssVar("--font") || "system-ui, sans-serif";
  const ink = { bar: cssVar("--text-2"), time: cssVar("--text-3"), major: cssVar("--line-strong"), minor: cssVar("--line"), mark: cssVar("--blind") };
  const d = doc();
  const barS = beat() * 4, barPx = barS * pxs, every = barsEvery();
  const parts = [...(d.markers || [])].sort((a, b) => a.t - b.t);
  const low = parts.length ? Math.round(H * 20 / 50) : 0, top = H - low;     // the song's parts, under the bars
  const mid = Math.round(top / 2 + 4 * k);
  for (let i = 0; i * barS <= d.length + 1e-6; i++) {
    const x = Math.round(i * barPx) + 0.5;
    const major = i % every === 0;
    if (!major && barPx < 8) continue;
    g.strokeStyle = major ? ink.major : ink.minor;
    g.beginPath(); g.moveTo(x, major ? 0 : top - 5 * k); g.lineTo(x, top); g.stroke();
    if (!major) continue;
    const num = String(i + 1);
    g.font = `500 ${Math.round(12 * k)}px ${font}`;
    g.fillStyle = ink.bar;
    g.fillText(num, x + 6, mid);
    const w = g.measureText(num).width;
    g.font = `400 ${Math.round(12 * k)}px ${font}`;
    g.fillStyle = ink.time;
    const at = fmt(i * barS).replace(/\.0$/, ""), tx = x + 6 + w + 7 * k;
    if (i && tx + g.measureText(at).width <= width) g.fillText(at, tx, mid);      // (0:00 is on the playhead; none cut off at the end)
  }
  g.font = `600 ${Math.round(12 * k)}px ${font}`;
  parts.forEach((m, i) => {
    const x = m.t * pxs, w = Math.max(3, (parts[i + 1] ? parts[i + 1].t : d.length) * pxs - x - 1);
    g.fillStyle = cssVar("--raised");
    g.fillRect(x, top, w, low);
    g.fillStyle = ink.mark;
    g.fillRect(x, top, 2, low);
    g.save();
    g.beginPath(); g.rect(x, top, w - 2, low); g.clip();
    g.fillStyle = cssVar("--text");
    g.fillText(m.name, x + 8, top + low / 2 + 4 * k);
    g.restore();
  });
}

function drawWave() {
  const d = doc();
  const cv = $("#tl-lanes .wave");
  if (!cv || !d.audio || !audio || audio.id !== d.audio.id || !audio.peaks) return;
  const g = cv.getContext("2d");
  const W = cv.width, H = cv.height;
  g.clearRect(0, 0, W, H);
  const grey = cssVar("--text-3");
  let ink = grey, inkFor = -1;
  const off = d.audio.offset || 0;
  for (let x = 0; x < W; x++) {
    const t0 = x / pxs - off, t1 = (x + 1) / pxs - off;
    if (t1 < 0 || t0 > audio.duration) continue;
    const i0 = Math.max(0, Math.floor(t0 * audio.rate)), i1 = Math.min(audio.peaks.length, Math.ceil(t1 * audio.rate) + 1);
    let peak = 0;
    for (let i = i0; i < i1; i++) peak = Math.max(peak, audio.peaks[i]);
    const hh = Math.max(1, peak * (H - 4));
    // the music in the colour of the light on it
    if (Math.floor(x / pxs / light.dt) !== inkFor) { inkFor = Math.floor(x / pxs / light.dt); ink = lightAt(x / pxs) || grey; g.fillStyle = ink; }
    g.fillRect(x, (H - hh) / 2, 1, hh);
  }
}

function drawHead() {
  const p = pos();
  $("#tl-pos").textContent = fmt(p);
  const head = $("#tl-playhead");
  head.style.transform = `translateX(${p * pxs}px)`;
  const m = Math.floor(p / 60);
  const tag = $("#tl-ph-tag");
  tag.textContent = `${m}:${String(Math.floor(p - m * 60)).padStart(2, "0")}`;
  tag.style.transform = p * pxs < 24 ? "none" : "";              // (at the start: beside the line, not half off)
  const play = $("#tl-play");
  if (play.dataset.playing !== String(transport.playing)) {
    play.dataset.playing = String(transport.playing);
    play.replaceChildren(icon(transport.playing ? "pause" : "play"), h("span", transport.playing ? "Pause" : "Play"));
  }
  if (transport.playing) {
    const sc = $("#tl-scroll");
    const x = p * pxs;
    if (x < sc.scrollLeft + 40 || x > sc.scrollLeft + sc.clientWidth - 80) sc.scrollLeft = Math.max(0, x - 80);
  }
}

// ------------------------------------------------------ nothing on it yet
/** The cue lists that have cues, as ways to fill the timeline. */
const fromLists = () => ((state.snap && state.snap.playbacks) || []).filter((p) => (p.stack || []).length)
  .map((p) => ({ icon: rigThumb({ cue: p.stack[0].n, playback: p.n }), label: `Cues from ${listName(p)}`, hint: `${count(p.stack.length, "cue")}, timed by their fades`,
    run: () => run("timeline_from_playback", { playback: p.n }, { toast: true }) }));

// An empty timeline offers three ways to start it.  With music on it but no
// tracks, the music's own way is done and the other two stay.
function drawStart(d) {
  const box = $("#tl-start");
  const empty = !d.tracks.length;
  box.hidden = !empty;
  $("#tl").classList.toggle("is-empty", empty && !d.audio);
  if (!empty) { box.replaceChildren(); return; }
  const lists = fromLists();
  const way = (ic, title, text, label, fn, off = "") => h("div.tl-way", icon(ic), h("b", title), h("p", off || text),
    h("button.btn", { type: "button", disabled: !!off, onclick: fn }, label));
  box.replaceChildren(
    h("h3", d.audio ? "The music is on. Now the light:" : "Start the timeline"),
    h("div.tl-ways", ...[
      d.audio ? null : way("music", "From the music", "Add the song. The desk finds its tempo and its parts, and you place cues against them.", "Add music…", () => $("#tl-audio-file").click()),
      way("cues", "From a cue list", "Every cue in a row, timed by its own fades. Then drag them where you want them.", "Use a cue list…",
        (e) => (lists.length === 1 ? lists[0].run() : menu(e.currentTarget, lists)), lists.length ? "" : "No cue list has cues yet. Record one on the Cues page first."),
      way("spark", "With the Copilot", d.audio ? "It listens to the parts of this song and builds a show for it. You change what you like." : "Say what the show should be and it builds one. You change what you like.", "Ask for a show…",
        () => import("../copilot/copilot.js").then((m) => m.openCopilot(d.audio ? "Design a show for the song on the timeline: " : "Design me a show: "))),
    ].filter(Boolean)),
    h("p.muted.small", "Or add an empty track with + Track."));
}

// ------------------------------------------------------------ editing
const lists = () => ((state.snap && state.snap.playbacks) || []);
function addTrackMenu(btn) {
  menu(btn, [
    { head: "An empty track" },
    cards(KINDS.map(([k, l, hint]) => ({ icon: KIND_PIC[k], label: l + (k === "cue" || k === "level" ? "…" : ""), hint, run: () => addTrack(k, btn) }))),
    fromLists().length ? { head: "Or all the cues of a list, in a row" } : null,
    // (a few lists: straight here; many: behind one line)
    ...(fromLists().length > 4 ? [{ icon: "cues", label: "Pick the list…", hint: "timed by their fades", sub: fromLists() }] : fromLists()),
  ]);
}

function addTrack(kind, btn) {
  const add = (fields) => run("timeline_track", { kind, ...fields });
  if (kind === "cue") {
    const full = lists().filter((p) => (p.stack || []).length);
    if (!full.length) { toast("No cue list has cues yet. Record one on the Cues page first."); return; }
    if (full.length === 1) { add({ playback: full[0].n, name: listName(full[0]) }); return; }
    menu(btn, full.map((p) => ({ icon: rigThumb({ cue: p.stack[0].n, playback: p.n }), label: listName(p), hint: `${p.stack.length} cue${p.stack.length === 1 ? "" : "s"}`, run: () => add({ playback: p.n, name: listName(p) }) })));
  } else if (kind === "level") {
    menu(btn, [{ icon: "sliders", label: "The master", hint: "everything, up and down together", run: () => add({ target: "master", name: "Grand master" }) }, "-",
      ...lists().filter((p) => (p.stack || []).length).map((p) => ({ icon: rigThumb({ cue: p.stack[0].n, playback: p.n }), label: listName(p), hint: "its fader", run: () => add({ target: `pb${p.n}`, name: listName(p) }) }))]);
  } else {
    add({ name: kind === "button" ? "Hits" : "Effects" });
  }
}

function addClip(tr, t, ev, existing = null) {
  const anchor = ev.target instanceof Element ? ev.target : $("#tl-lanes");
  if (tr.kind === "cue") {
    const pb = ((state.snap && state.snap.playbacks) || []).find((p) => p.n === tr.playback);
    const cues = (pb && pb.stack) || [];
    menu(anchor, [
      { icon: "go", label: "GO (next cue)", run: () => save({ cue: "next" }) },
      ...cues.map((c) => ({ icon: rigThumb({ cue: c.n, playback: tr.playback }), label: `Cue ${c.n}${c.name ? " · " + c.name : ""}`, run: () => save({ cue: c.n }) })),
    ]);
  } else if (tr.kind === "button") {
    const buttons = (((state.snap && state.snap.quick) || {}).buttons || []);
    if (!buttons.length) { toast("There are no buttons yet: make some on the Buttons page first"); return; }
    import("../buttons/quickbuttons.js").then((m) => m.pickButton(existing ? "Another button here" : "Which button plays here?", existing ? existing.button : "",
      (b) => save({ button: b.id, dur: existing ? existing.dur : +(beat()).toFixed(3) })));
  } else if (tr.kind === "fx") {
    // the effects, and the show's own saved effects with their settings
    const moves = (state.snap && state.snap.moves) || [];
    let pick = existing ? (existing.move ? "move:" + existing.move : existing.fx) : FX[0][0], who = "all";
    if (existing) { const t0 = existing.target || {}; who = t0.group !== undefined ? "g" + t0.group : t0.type || "all"; }
    const tile = (v, name, lib) => h("button.fxc" + (pick === v ? ".on" : ""), { type: "button", "aria-pressed": String(pick === v), dataset: { v },
      onclick: (e) => { pick = v; for (const x of e.currentTarget.closest(".fxc-all").querySelectorAll(".fxc")) { x.classList.toggle("on", x.dataset.v === v); x.setAttribute("aria-pressed", String(x.dataset.v === v)); } } },
      fxPicture(lib, () => true), h("span", name));
    const tiles = h("div.fxc-all", { onpointermove: () => wake() }, h("div.fxc-grid", ...FX.map(([k, l]) => tile(k, l, k))),
      moves.length ? h("h3", "Your saved effects") : null, moves.length ? h("div.fxc-grid", ...moves.map((m) => tile("move:" + m.id, m.name, m.lib))) : null);
    const on = h("div.fxc-on"), groups = ((state.snap && state.snap.groups) || []).map((g) => ["g" + g.n, g.name]);
    const chips = (list) => h("div.chip-row", ...list.map(([k, l]) => h("button.chip" + (who === k ? ".on" : ""), { type: "button", onclick: () => { who = k; drawOn(); } }, l)));
    const drawOn = () => on.replaceChildren(chips(TARGETS), ...(groups.length ? [h("small", "or a group"), chips(groups)] : []));
    drawOn();
    // its length in bars of the song, or in seconds
    const bar = beat() * 4, dur = h("input.num", { type: "number", min: 0.1, step: 0.5, value: existing ? existing.dur : +(bar * 4).toFixed(2), "aria-label": "Length in seconds" });
    const bars = h("div.seg"), drawBars = () => bars.replaceChildren(...[1, 2, 4, 8, 16].map((b) => h("button" + (Math.abs(+dur.value - b * bar) < 0.03 ? ".on" : ""), { type: "button",
      onclick: () => { dur.value = String(+(b * bar).toFixed(2)); drawBars(); } }, `${b} bar${b > 1 ? "s" : ""}`)));
    dur.addEventListener("input", drawBars);
    drawBars();
    const close = modal({
      title: existing ? "Change the effect" : "An effect here", wide: true,
      body: h("div.fxc-body", tiles, h("div.field", h("span", "On"), on), h("div.field", h("span", "For"), h("div.rec-fade", bars, h("div.rec-unit", dur, h("i", "s"))))),
      foot: [h("span.grow"), h("button.btn", { onclick: () => close() }, "Cancel"), h("button.btn.primary", { onclick: () => {
        save({ ...(pick.startsWith("move:") ? { move: pick.slice(5), fx: "" } : { fx: pick, move: "" }), dur: +dur.value || 4,
          target: who === "all" ? { all: true } : who[0] === "g" ? { group: +who.slice(1) } : { type: who } });
        close();
      } }, existing ? "Change it" : "Add it")],
    });
    wake(20000);
  }
  function save(fields) {
    if (existing) run("timeline_clip", { id: existing.id, ...fields });
    else run("timeline_clip", { track: tr.id, t, ...fields });
  }
}

// ------------------------------------------------------------ audio
async function loadAudio(meta) {
  if (!meta) { if (audio) { audio.el.pause(); } audio = null; return; }
  if (audio && audio.id === meta.id) return;
  if (audio) audio.el.pause();
  const t = token();
  const r = await fetch("/api/console/audio?id=" + encodeURIComponent(meta.id), { headers: t ? { "X-Haze-Token": t } : {} });
  if (!r.ok) { toast("Could not load the timeline audio", "bad"); return; }
  const buf = await r.arrayBuffer();
  const url = URL.createObjectURL(new Blob([buf]));
  const el = new Audio(url);
  el.preload = "auto";
  audio = { id: meta.id, el, url, peaks: null, rate: 200, duration: meta.duration || 0 };
  try {
    const ctx = new (window.AudioContext || window.webkitAudioContext)();
    const decoded = await ctx.decodeAudioData(buf.slice(0));
    audio.duration = decoded.duration;
    audio.decoded = decoded;
    const ch = decoded.getChannelData(0);
    const per = Math.max(1, Math.floor(decoded.sampleRate / audio.rate));
    const peaks = new Float32Array(Math.ceil(ch.length / per));
    let max = 0;
    for (let i = 0; i < peaks.length; i++) {
      let p = 0;
      for (let j = i * per, e = Math.min(ch.length, j + per); j < e; j += 4) p = Math.max(p, Math.abs(ch[j]));
      peaks[i] = p;
      max = Math.max(max, p);
    }
    if (max > 0) for (let i = 0; i < peaks.length; i++) peaks[i] /= max;
    audio.peaks = peaks;
    ctx.close();
    docSig = "";
    render();
  } catch (e) { /* plays without a waveform */ }
}

/** Tempo from the audio: onset energy, autocorrelated over 70-180 BPM. */
function detectBpm() {
  if (!audio || !audio.decoded) { toast("Load audio first"); return null; }
  const ch = audio.decoded.getChannelData(0), sr = audio.decoded.sampleRate;
  const hop = Math.floor(sr / 100);                   // 100 Hz envelope
  const env = [];
  for (let i = 0; i + hop < ch.length && env.length < 100 * 90; i += hop) {
    let e = 0;
    for (let j = i; j < i + hop; j += 2) e += ch[j] * ch[j];
    env.push(Math.sqrt(e));
  }
  const on = env.map((v, i) => Math.max(0, v - (env[i - 1] || 0)));
  let best = 0, bestLag = 0;
  for (let lag = Math.floor(6000 / 180); lag <= Math.ceil(6000 / 70); lag++) {
    let s = 0;
    for (let i = lag; i < on.length; i++) s += on[i] * on[i - lag];
    if (s > best) { best = s; bestLag = lag; }
  }
  return bestLag ? Math.round(6000 / bestLag * 10) / 10 : null;
}

/** The song's parts (intro, build, drop, breakdown, outro) as markers, from
 * its loudness phrase by phrase - Design the show then follows this song. */
function findParts() {
  if (!audio || !audio.decoded) { toast("The audio is still loading - try again in a moment"); return; }
  const d = doc();
  let bpm = d.bpm;
  if (!bpm || bpm === 120) bpm = detectBpm() || bpm || 120;   // 120 is the default, not a measurement
  const env = loudness(audio.decoded.getChannelData(0), audio.decoded.sampleRate, 20);
  const off = (d.audio && d.audio.offset) || 0;
  const raw = songParts(env, 20, bpm);
  // what each part sounds like (drums, bass, a lead, how bright): the show designer reads it
  const hear = musicTraits(audio.decoded.getChannelData(0), audio.decoded.sampleRate, raw, bpm);
  const parts = raw.map((p, i) => ({ t: +(p.t + off).toFixed(2), name: p.name, hear: (hear[i] || {}).hear || "" }));
  if (parts.length < 2) { toast("No clear parts in this song: add markers by hand (Add a marker at the playhead)"); return; }
  run("timeline_set", { bpm, markers: parts }, { toast: `${parts.length} parts: ${parts.map((p) => p.name).join(", ")}` });
}

async function uploadAudio(file) {
  if (file.size > 22 * 1024 * 1024) { toast("Audio must be under 22 MB", "bad"); return; }
  toast("Uploading audio…");
  const data = await new Promise((res, rej) => {
    const r = new FileReader();
    r.onload = () => res(r.result);
    r.onerror = () => rej(r.error);
    r.readAsDataURL(file);
  });
  let got;
  try {
    got = await post("/api/console/audio", { data });
  } catch (err) { toast(err.message || String(err), "bad"); return; }
  let duration = 0;
  try {
    const ctx = new (window.AudioContext || window.webkitAudioContext)();
    duration = (await ctx.decodeAudioData(await file.arrayBuffer())).duration;
    ctx.close();
  } catch (e) { toast("The browser could not decode that audio", "bad"); }
  const d = doc();
  await run("timeline_set", { audio: { id: got.id, name: file.name, duration, offset: 0 },
    length: Math.max(d.length, Math.ceil(duration) + 2) }, { toast: `Audio "${file.name}" on the timeline` });
}

function syncAudio() {
  const d = doc();
  if (!audio || !d.audio || audio.id !== d.audio.id) return;
  const want = pos() - (d.audio.offset || 0);
  const el = audio.el;
  // a song following a DJ deck: the deck plays the music, the desk stays quiet
  if (transport.playing && !transport.deck && want >= 0 && want < audio.duration) {
    if (el.playbackRate !== (transport.rate || 1)) el.playbackRate = transport.rate || 1;
    if (Math.abs(el.currentTime - want) > 0.08) el.currentTime = want;
    if (el.paused) el.play().catch(() => { /* needs a click first */ });
  } else if (!el.paused) {
    el.pause();
  }
}

// ------------------------------------------------------------ wiring
// what a Play / Stop tap just showed: a feed that left the desk before the
// tap arrived doesn't flip it back for a moment
let tWant = null, tUntil = 0;
function onTransport(t) {
  if (!t) return;
  if (tWant !== null && performance.now() < tUntil && !!t.playing !== tWant) return;
  tWant = null;
  transport = t;
  const tc = t.timecode || {};
  const b = $("#tl-tc");
  if (b) {
    b.classList.toggle("on", !!tc.follow);
    const kind = tc.source || "MTC";
    b.textContent = tc.follow ? (tc.running ? `${kind} ${tc.time}` : "TC · waiting") : "TC";
  }
  stamp = performance.now();
  if (visible) drawHead();
  syncAudio();
}

function loop() {
  if (visible && transport.playing) { drawHead(); }
  requestAnimationFrame(loop);
}

/** The timeline's music as a stream for the video recorder (it plays as
 *  the timeline plays), or null when there's none or the browser can't. */
/** The timeline's music as sound to put in a film drawn frame by frame
 *  (movierender.js): {buffer (decoded), offset (s: where on the timeline
 *  it starts)}, or null - none, or not decoded yet. */
export function timelineMusic() {
  if (!audio || !audio.decoded) return null;
  const d = doc();
  return { buffer: audio.decoded, offset: (d.audio && d.audio.offset) || 0 };
}

export function timelineAudioStream() {
  if (!audio || !audio.el) return null;
  try {
    const s = audio.el.captureStream ? audio.el.captureStream() : audio.el.mozCaptureStream ? audio.el.mozCaptureStream() : null;
    return s && s.getAudioTracks().length ? s : null;
  } catch (e) {
    return null;
  }
}

export function setTimelineVisible(on) {
  visible = on;
  if (on) { docSig = ""; render(); loadAudio(doc().audio); }
}

export function initTimeline() {
  // the transport acts when touched, and shows it before the desk answers
  // (each tap flips what the screen shows, so fast taps never send Play twice)
  pressNow($("#tl-play"), () => {
    const playing = !transport.playing;
    run(playing ? "timeline_play" : "timeline_pause");
    transport = { ...transport, pos: pos(), playing };
    tWant = playing; tUntil = performance.now() + 600;
    stamp = performance.now();
    drawHead();
  });
  pressNow($("#tl-stop"), () => {
    run("timeline_stop");
    transport = { ...transport, playing: false, pos: 0 };
    tWant = false; tUntil = performance.now() + 600;
    stamp = performance.now();
    drawHead();
  });
  $("#tl-tc").addEventListener("click", (e) => menu(e.currentTarget, timecodeItems()));
  $("#tl-loop").addEventListener("click", () => run("timeline_set", { loop: !doc().loop }));
  $("#tl-snap").addEventListener("change", (e) => { snap = e.target.value; });
  $("#tl-zoom-in").addEventListener("click", () => zoom(pxs * 1.5));
  $("#tl-zoom-out").addEventListener("click", () => zoom(pxs / 1.5));
  $("#tl-fit").addEventListener("click", () => { fitted = true; docSig = ""; render(); });
  if (typeof ResizeObserver !== "undefined") new ResizeObserver(() => { if (visible && fitted) render(); }).observe($("#tl-scroll"));
  $("#tl-length").addEventListener("click", async () => {
    const song = Math.ceil((doc().audio && audio && audio.duration) || 0), clock = (s) => `${Math.floor(s / 60)}:${String(Math.round(s % 60)).padStart(2, "0")}`;
    const read = (v) => (/^\d+:\d{1,2}(\.\d+)?$/.test(v) ? +v.split(":")[0] * 60 + +v.split(":")[1] : /^\d+([.,]\d+)?$/.test(v) ? +v.replace(",", ".") : 0);
    const v = await promptBox("How long is the timeline?", "", clock(doc().length), { ok: "Set", pic: "gauge", picks: [...(song ? [[clock(song), "As long as the music"]] : []), ["1:00", "1 min"], ["3:00", "3 min"], ["5:00", "5 min"], ["60:00", "1 hour"]],
      say: (x) => (read(x) >= 1 ? { text: "Minutes and seconds." } : { text: "Minutes and seconds, like 3:30", bad: !!x }) });
    if (v && read(v) >= 1) run("timeline_set", { length: read(v) });
  });
  // Music…: the song, its tempo and parts, timecode, the songs
  $("#tl-audio").addEventListener("click", (e) => {
    const btn = e.currentTarget;
    const has = !!doc().audio, bpm = num("Tempo", "", +doc().bpm || 120, "BPM", (v) => run("timeline_set", { bpm: v }), { min: 20, max: 300, step: 0.1, icon: "music" });
    menu(btn, [
      has ? top({ pic: "music", name: String((doc().audio || {}).name || "The song").replace(/\.\w{2,4}$/, ""), small: `${fmt(doc().length)} · ${(doc().markers || []).length ? count(doc().markers.length, "marker") : "no parts marked yet"}` })
        : { icon: "music", label: "Add music…", hint: "MP3, WAV, OGG, FLAC, M4A", run: () => $("#tl-audio-file").click() },
      "-",
      bpm,
      keys([{ icon: "gauge", label: "Find the tempo", title: "Out of the music itself", disabled: !has, run: () => {
        const found = detectBpm();
        if (found) run("timeline_set", { bpm: found }, { toast: `Tempo ${found} BPM` });
      } }, { icon: "hand", label: "Tap the tempo", title: "Tap here along with the music: three taps or more", keep: true, run: () => { const t = tapTempo(); if (t) bpm.el.querySelector("input").value = String(t); } },
      { icon: "spark", label: "Find its parts", title: "Intro, build, drop… as markers", disabled: !has, run: findParts },
      { icon: "marker", label: "Marker here…", title: "At the playhead", run: async () => {
        const name = await promptBox(`Marker at ${fmt(pos())}`, "", "", { ok: "Add it", pic: "marker", placeholder: "Its name", picks: ["Intro", "Verse", "Build", "Drop", "Chorus", "Break", "Outro"].map((x) => [x, x]) });
        if (name) run("timeline_set", { markers: [...(doc().markers || []), { t: +pos().toFixed(2), name }] });
      } }]),
      ...(hasExtra("timecode") ? ["-", ...timecodeItems()] : []),
      ...(has ? ["-", { icon: "update", label: "Replace the music…", run: () => $("#tl-audio-file").click() },
        { icon: "bin", label: "Remove the music", danger: true, run: () => run("timeline_set", { clear_audio: true }) }] : []),
    ]);
  });
  $("#tl-add").addEventListener("click", (e) => addTrackMenu(e.currentTarget));
  $("#tl-audio-file").addEventListener("change", (e) => {
    const f = e.target.files && e.target.files[0];
    e.target.value = "";
    if (f) uploadAudio(f);
  });
  wireLanes();
}

// the timeline's tempo: typed over its bars, or tapped along with the music
function tempoField(now) {
  const f = h("input", { type: "number", min: 20, max: 300, step: 0.1, value: now, "aria-label": "The timeline's tempo, BPM", onfocus: () => f.select(),
    onkeydown: (e) => { e.stopPropagation(); if (e.key === "Enter") f.blur(); if (e.key === "Escape") { f.value = String(now); f.blur(); } },
    onchange: () => { if (+f.value >= 20 && +f.value <= 300) run("timeline_set", { bpm: +(+f.value).toFixed(1) }); else { toast("A tempo between 20 and 300 BPM", "bad"); f.value = String(now); } } });
  return f;
}
function tapTempo() {
  const now = performance.now();
  taps = taps.filter((t) => now - t < 3000);
  taps.push(now);
  if (taps.length >= 3) {
    const gaps = taps.slice(1).map((t, i) => t - taps[i]);
    const bpm = Math.round(60000 / (gaps.reduce((x, y) => x + y, 0) / gaps.length) * 10) / 10;
    run("timeline_set", { bpm });
    return bpm;
  }
  return 0;
}

// the ruler, the lanes' scrolling and zoom, the keys, and the feed
function wireLanes() {
  // click or drag on the ruler to move the playhead
  const ruler = $("#tl-ruler");
  const seekAt = (ev) => {
    const r = ruler.getBoundingClientRect();
    return snapT((ev.clientX - r.left) / pxs, ev.altKey || snap === "off");
  };
  ruler.addEventListener("pointerdown", (e) => {
    ruler.setPointerCapture(e.pointerId);
    const move = (ev) => { transport = { ...transport, pos: seekAt(ev), playing: transport.playing }; stamp = performance.now(); drawHead(); };
    const up = (ev) => {
      ruler.removeEventListener("pointermove", move);
      ruler.removeEventListener("pointerup", up);
      run("timeline_seek", { t: seekAt(ev) });
    };
    ruler.addEventListener("pointermove", move);
    ruler.addEventListener("pointerup", up);
    move(e);
  });
  // horizontal scroll with the wheel, zoom with ctrl/cmd + wheel
  $("#tl-scroll").addEventListener("wheel", (e) => {
    if (e.ctrlKey || e.metaKey) {
      e.preventDefault();
      zoom(pxs * (e.deltaY < 0 ? 1.15 : 1 / 1.15));
    }
  }, { passive: false });
  document.addEventListener("keydown", (e) => {
    if (!visible || typingInField(e)) return;
    if (e.key === " " && e.shiftKey && shortcutsOn()) { e.preventDefault(); e.stopImmediatePropagation(); run(transport.playing ? "timeline_pause" : "timeline_play"); }
    if ((e.key === "Delete" || e.key === "Backspace") && selectedClip && !document.querySelector(".modal-scrim")) {
      e.preventDefault(); e.stopImmediatePropagation();
      run("timeline_clip", { id: selectedClip, remove: true });
      selectedClip = null;
    }
  }, true);
  // keep the heads column scrolled with the lanes
  $("#tl-scroll").addEventListener("scroll", () => { $("#tl-heads").scrollTop = $("#tl-scroll").scrollTop; });

  on("snapshot", (s) => {
    onTransport(s.timeline && s.timeline.transport);
    loadAudio(doc().audio);
    if (visible) render();
  });
  on("lite", (l) => onTransport(l.timeline));
  // (a cue or a button changed: what the tracks play looks different)
  on("action", ({ action, res }) => { if (visible && res && res.ok !== false && doc().tracks.length && !/^timeline_(play|pause|stop|seek)|^select|^cue_go/.test(action)) askColours(700); });
  requestAnimationFrame(loop);
}
