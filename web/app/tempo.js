// The beat clock in the title bar: the tempo, where the beat is (four lamps,
// one per beat of the bar, the one for this beat lit), and where it comes from - taps,
// a typed BPM, MIDI clock, the CDJs (Pro DJ Link) or this browser's MIDI.
// Tap the pill (or T) on the beat; Shift+T says "this is the 1".
import { run } from "./actions.js";
import { state, on } from "./store.js";
import { $, menu, promptBox } from "./ui.js";

const SRC = { manual: "", tap: "tap", midi: "MIDI", prodj: "CDJ", browser: "MIDI", audio: "audio", link: "Link" };
let recv = { t: 0, beats: 0, bpm: 120 };        // the last word from the desk, in this page's clock
let raf = 0;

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
function speedMenu(anchor) {
  const now = speedPct();
  const set = (pct) => run("speed_master", { pct }, { toast: true });
  menu(anchor, [
    ...[[50, "Half speed", "½×"], [75, "A little slower", "¾×"], [100, "As set", "1×"], [150, "A little faster", "1½×"], [200, "Twice as fast", "2×"]]
      .map(([pct, label, hint]) => ({ label: (now === pct ? "✓ " : "") + label, hint, run: () => set(pct) })),
    "-",
    { label: "Type a percentage…", run: async () => {
      const v = await promptBox("Speed of every effect", "Per cent (100 = as set, 5 to 400)", String(now), { ok: "Set" });
      if (v && +v > 0) set(+v);
    } },
  ]);
}

export function openMenu(anchor) {
  const t = tempo() || {};
  menu(anchor, [
    { label: "Tap on the beat", run: tap },
    { label: "This is the 1 (downbeat)", run: downbeat },
    { label: `Phrase starts here (bar ${t.bar_in_phrase || 1} of 8 now)`, hint: "buttons \"on the phrase\" fire 8 bars on", run: () => run("tempo_phrase", {}, { toast: true }) },
    { label: "Type the BPM…", run: async () => {
      const v = await promptBox("Tempo", "BPM", (t.bpm || 120).toFixed(1), { ok: "Set" });
      if (v) run("tempo_set", { bpm: +v }, { toast: true });
    } },
    { label: "Double  ×2", hint: "it heard half-time", run: () => run("tempo_set", { bpm: (t.bpm || 120) * 2 }, { toast: true }) },
    { label: "Half  ÷2", run: () => run("tempo_set", { bpm: (t.bpm || 120) / 2 }, { toast: true }) },
    { label: "Faster  +0.5", run: () => run("tempo_nudge", { bpm: 0.5 }) },
    { label: "Slower  −0.5", run: () => run("tempo_nudge", { bpm: -0.5 }) },
    "-",
    { label: `Speed of every effect: ${speedPct()}%…`, hint: "the Speed master: all that runs, faster or slower", run: () => speedMenu(anchor) },
    { label: (t.follow ? "✓ " : "") + "Speed master follows the tempo", hint: "120 BPM = 1×", run: () => run("tempo_set", { follow: !t.follow }, { toast: true }) },
    { label: (t.prodj ? "✓ " : "") + "Listen to the CDJs (Pro DJ Link)",
      hint: t.prodj && t.deck ? `following ${t.deck.name || "deck " + t.deck.device}${t.deck.master ? " (master)" : ""}` : "tempo + the bar from the master deck",
      run: () => run("tempo_prodj", { state: !t.prodj }, { toast: true }) },
    { label: (t.link ? "✓ " : "") + "Follow Ableton Link",
      hint: t.link ? (t.link.peers ? `${t.link.peers} app(s) in the session${t.link.synced ? ", in time" : ", measuring…"}` : "no Link app found yet")
        : "tempo + the bar from Live, Traktor, rekordbox, djay… on this network",
      run: () => run("tempo_link", { state: !t.link }, { toast: true }) },
    { label: "MIDI clock", hint: "from the desk's MIDI, or Connect → MIDI controllers", disabled: true },
    "-",
    { label: "Sound: listen to the room…", hint: "the music plays the lights", run: () => import("./sounddialog.js").then((m) => m.openSoundDialog()) },
    { label: "Autopilot…", hint: "a cue list plays itself on the phrase", run: () => import("./autopilot.js").then((m) => m.openAutopilot()) },
    { label: "Run by the clock…", hint: "looks, the autopilot, blackout at set times", run: () => import("./schedule.js").then((m) => m.openSchedule()) },
  ]);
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
