// The beat clock in the title bar: the tempo, where the beat is (four lamps,
// one per beat of the bar, the one for this beat lit), and where it comes from - taps,
// a typed BPM, MIDI clock, the CDJs (Pro DJ Link) or this browser's MIDI.
// Tap the pill (or T) on the beat; Shift+T says "this is the 1".
import { run } from "../core/actions.js";
import { state, on } from "../core/store.js";
import { icon } from "../core/icons.js";
import { rateKeys } from "../program/ratepick.js";
import { $, h, popup } from "../core/ui.js";

const SRC = { manual: "", tap: "tap", midi: "MIDI", prodj: "CDJ", browser: "MIDI", audio: "audio", link: "Link" };
let recv = { t: 0, beats: 0, bpm: 120 };        // the last word from the desk, in this page's clock
let raf = 0;
const lampRows = new Set();                      // every drawn row of four lamps, lit with the pill's

export const tempo = () => (state.lite && state.lite.tempo) || (state.snap && state.snap.tempo) || null;

function sync() {
  const t = tempo();
  if (!t) return;
  // beats since some zero, at the moment the lite arrived: the pill counts on
  // from there by itself, so the light flashes on the beat between updates
  recv = { t: performance.now(), beats: (t.beat - 1) + (t.phase || 0), bpm: t.bpm };
  $("#tempo-bpm").textContent = t.bpm.toFixed(1);                 // 120.0, as a DJ reads it
  const src = SRC[t.source] || "";
  $("#tempo-src").textContent = src && (t.live || t.source === "tap") ? src : "";
  $("#tempo").classList.toggle("live", !!t.live);
  const snd = (state.lite && state.lite.sound) || (state.snap && state.snap.sound) || {};
  $("#tempo").classList.toggle("hearing", !!snd.listening);
  const auto = (state.lite && state.lite.autopilot) || (state.snap && state.snap.autopilot) || {};
  $("#tempo").classList.toggle("auto", !!auto.on);
  $("#tempo").title = `${t.bpm.toFixed(1)} BPM${src ? " from " + (t.source === "prodj" && t.deck ? (t.deck.name || "the CDJs") + (t.deck.master ? " (master)" : "") : src) : ""}`
    + ` · tap it on the beat · effects locked to the beat follow it`
    + (t.follow ? " · the Speed master follows it" : "");
}

function tick() {
  raf = requestAnimationFrame(tick);
  const beats = recv.beats + (performance.now() - recv.t) / 1000 * recv.bpm / 60;
  const phase = beats - Math.floor(beats);
  // the lamp of this beat is lit, brightest just after the beat falls
  const dots = $("#tempo-dot").children, at = ((Math.floor(beats) % 4) + 4) % 4;
  for (const row of lampRows) {
    if (row.isConnected) { row.seen = true; [...row.children].forEach((x, i) => x.classList.toggle("on", i === at)); } else if (row.seen) lampRows.delete(row);
  }
  for (let i = 0; i < dots.length; i++) {
    const on = i === at;
    if (dots[i].classList.contains("on") !== on) dots[i].classList.toggle("on", on);
    const hit = on && phase < 0.18;
    if (dots[i].classList.contains("hit") !== hit) dots[i].classList.toggle("hit", hit);
  }
}

export function tap() {
  const el = $("#tempo");
  el.classList.add("tapped");
  setTimeout(() => el.classList.remove("tapped"), 90);
  return run("tempo_tap", {}, { silentError: true });
}

export const downbeat = () => run("tempo_sync", { beat: 1 }, { toast: "Beat 1 is now" });

// the desk's Speed master: every running effect and button at once (one
// effect's own speed is with its knobs, on the Effects tab)
const speedPct = () => Math.round(100 * ((state.lite && state.lite.speed_master) || (state.snap && state.snap.speed_master) || 1));

const from = (t) => {
  const d = t.deck;
  return d && t.prodj ? `from ${d.name || `deck ${d.device}`}${d.master ? ", the master deck" : ""}` : t.source === "link" ? "from Ableton Link" : t.source === "audio" ? "heard in the room"
    : t.source === "midi" || t.source === "browser" ? "from MIDI clock" : t.source === "tap" ? "as you tapped it" : "set by hand";
};

/** A number to read and to type over: `read()` gives it, `write(v)` sets it. */
function numberBox(label, read, write) {
  const el = h("input", { type: "text", inputmode: "decimal", autocomplete: "off", "aria-label": label, title: `${label}: press and type it`, value: read(),
    onfocus: () => el.select(),
    onkeydown: (e) => { if (e.key === "Enter") el.blur(); else if (e.key === "Escape") { e.stopPropagation(); el.value = read(); el.blur(); } },
    onblur: () => { const v = parseFloat(el.value.replace(",", ".")); if (v > 0 && el.value !== read()) write(v); else el.value = read(); } });
  el.paint = () => { if (document.activeElement !== el && el.value !== read()) el.value = read(); };
  return el;
}

/** The tempo now, large: the BPM (type over it), the beat, where it comes from. */
export function readout() {
  const bpm = numberBox("BPM", () => ((tempo() || {}).bpm || 120).toFixed(1), (v) => run("tempo_set", { bpm: v }, { toast: true }));
  const lamps = h("div.tp-lamps", h("i"), h("i"), h("i"), h("i")), src = h("small");
  lampRows.add(lamps);
  const el = h("div.tp-now", h("label.tp-bpm", bpm, h("span", "BPM")), lamps, src);
  el.paint = () => { bpm.paint(); src.textContent = from(tempo() || {}); };
  el.paint();
  return el;
}

/** The tempo, under its key in the title bar: everything done to it by hand.
 *  (What it listens to - decks, Link, the room - is set once, in Connect.) */
export function openMenu(anchor) {
  const now = readout();
  const set = (p, o) => run("tempo_set", p, o || { toast: true }), bpm = () => (tempo() || {}).bpm || 120;
  const key = (label, title, fn) => h("button.btn", { type: "button", title, onclick: fn }, label);
  const bars = h("div.tp-bars", { "aria-hidden": "true" }, ...Array.from({ length: 8 }, () => h("i"))), bar = h("small");
  const pct = numberBox("Speed of every effect, per cent", () => String(speedPct()), (v) => run("speed_master", { pct: Math.max(5, Math.min(400, v)) }, { toast: true }));
  const speeds = rateKeys("Speed of every effect", speedPct() / 100, (v) => run("speed_master", { pct: v * 100 }), [0.5, 0.75, 1, 1.5, 2]);
  const follow = h("input", { type: "checkbox", onchange: () => set({ follow: follow.checked }, {}) });
  const el = h("div.tp",
    h("div.tp-face", now, h("button.tp-tap", { type: "button", onpointerdown: (e) => { e.preventDefault(); tap(); },
      onkeydown: (e) => { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); if (!e.repeat) tap(); } } }, h("b", "Tap"), h("small", "on the beat"))),
    h("div.tp-keys", key("−0.5", "A little slower", () => run("tempo_nudge", { bpm: -0.5 })), key("+0.5", "A little faster", () => run("tempo_nudge", { bpm: 0.5 })),
      key("Half", "It counts twice as fast as the music", () => set({ bpm: bpm() / 2 })), key("Double", "It counts half as fast as the music", () => set({ bpm: bpm() * 2 }))),
    h("div.tp-phrase", h("div.tp-where", bars, bar),
      h("button.btn", { type: "button", title: "The bar starts now", onclick: downbeat }, "This is the 1"),
      h("button.btn", { type: "button", title: "Eight bars count from now: buttons set to the phrase wait for the next one", onclick: () => run("tempo_phrase", {}, { toast: true }) }, "Phrase starts here")),
    h("div.tp-speed", h("div.pop-head", h("b", "Speed of every effect"), h("label.tp-pct", pct, h("span", "%"))), speeds,
      h("label.sw-row", h("span", "Faster and slower with the tempo", h("small", "as they were made at 120 BPM")), follow)),
    h("button.pop-go", { type: "button", onclick: () => { close(); import("../shell/settings.js").then((m) => m.openSettingsAt("decks")); } },
      icon("headphones"), h("span", "Where the tempo comes from…", h("small", "the DJ's decks, Ableton Link, MIDI clock or the music")), icon("caretr")));
  const paint = () => {
    const t = tempo() || {}, n = t.bar_in_phrase || 1;
    now.paint(); pct.paint();
    [...bars.children].forEach((x, i) => { x.classList.toggle("on", i === n - 1); x.classList.toggle("past", i < n - 1); });
    bar.textContent = `bar ${n} of 8`;
    speeds.set(speedPct() / 100);
    follow.checked = !!t.follow;
  };
  paint();
  const close = popup(anchor, "Tempo", el);
  const offs = [on("snapshot", step), on("lite", step)];
  function step() { if (el.isConnected) paint(); else for (const off of offs) off(); }
}

export function initTempo() {
  const box = $("#tempo");
  $("#tempo-tap").addEventListener("pointerdown", (e) => { e.preventDefault(); tap(); });
  $("#tempo-more").addEventListener("click", (e) => openMenu(e.currentTarget));
  box.hidden = false;
  on("snapshot", sync);
  on("lite", sync);
  sync();
  cancelAnimationFrame(raf);
  tick();
}
