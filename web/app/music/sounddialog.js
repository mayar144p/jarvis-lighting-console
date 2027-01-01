// Sound: listen to the room and let it play the lights.  The picture is the
// last seconds of the music as a DJ reads it (bass, mids and highs over each
// other, a tick for each beat, a line for each drop) and the tempo beside
// it.  Under it, in sentences: what the music moves (a brightness, the
// effects' speed or size) and which button a beat, a bar or a drop presses.
// Both are saved with the show; the listening happens on whichever screen
// switched it on.
import { run } from "../core/actions.js";
import { state, on, selected } from "../core/store.js";
import { h, modal, toast } from "../core/ui.js";
import { rigThumb } from "../rig/rigthumb.js";
import { listening, startListening, stopListening, soundSupported, onSound, listInputs, chosenInput, chooseInput, inputLabel, practiseWith, practising } from "./soundin.js";

const SOURCES = [["bass", "The bass"], ["mid", "The mids"], ["high", "The highs"], ["level", "The loudness"], ["beat", "Each beat"]];
const EVENTS = [["drop", "a drop"], ["beat", "a beat"], ["bar", "the 1 of a bar"]];
const SENS = [[0.25, "Very low"], [0.5, "Low"], [1, "Normal"], [1.5, "Raised"], [2, "High"], [4, "Very high"]];
// the links and triggers from the snapshot (it follows every edit); whether
// someone is listening from the live feed
const snd = () => {
  const cfg = (state.snap && state.snap.sound) || { links: [], triggers: [] };
  const live = state.lite && state.lite.sound;
  return live ? { ...cfg, listening: live.listening, from: live.from } : cfg;
};
const buttons = () => ((state.snap && state.snap.quick) || {}).buttons || [];
const groups = () => (state.snap && state.snap.groups) || [];
const pick = (list, value, label, extra) => {
  const el = h("select.select", { "aria-label": label }, ...list.map(([v, l]) => h("option", { value: v }, l)));
  if (extra && !list.some(([v]) => String(v) === String(value))) el.append(h("option", { value }, extra));
  el.value = String(value);
  return el;
};
const lightsWord = (n) => `${n} light${n === 1 ? "" : "s"}`;

// ------------------------------------------------- the picture of the music
const SECONDS = 9, KEEP = Math.round(SECONDS * 25);
/** {el, push(reading), clear()}: the last seconds, newest at the right. */
function scope() {
  const cv = h("canvas.snd-wave", { role: "img", "aria-label": "The last seconds of the music: bass, mids and highs, a tick for each beat" });
  let past = [], beatAt = -1e9, dropAt = -1e9;
  const css = getComputedStyle(document.documentElement), col = (n) => css.getPropertyValue(n).trim();
  const C = { bass: col("--s-blue"), mid: col("--s-amber"), high: col("--text"), line: col("--line-strong"), beat: col("--text-3"), drop: col("--lit") };
  const font = getComputedStyle(document.body).fontFamily;
  const draw = () => {
    const w = cv.clientWidth, hh = cv.clientHeight, dpr = window.devicePixelRatio || 1;
    if (!w || !hh) return;
    if (cv.width !== Math.round(w * dpr) || cv.height !== Math.round(hh * dpr)) { cv.width = Math.round(w * dpr); cv.height = Math.round(hh * dpr); }
    const g = cv.getContext("2d");
    g.setTransform(dpr, 0, 0, dpr, 0, 0);
    g.clearRect(0, 0, w, hh);
    const mid = (hh - 10) / 2, step = w / KEEP;
    g.fillStyle = C.line;
    g.fillRect(0, Math.round(mid), w, 1);
    for (const [k, tall] of [["bass", 1], ["mid", 0.72], ["high", 0.46]]) {
      g.fillStyle = C[k];
      past.forEach((r, i) => { const a = Math.max(0, Math.min(1, r[k])) * tall * (mid - 6); if (a > 0.5) g.fillRect(w - (past.length - i) * step, mid - a, Math.max(1, step - 1), a * 2); });
    }
    past.forEach((r, i) => {
      const x = w - (past.length - i) * step;
      if (r.beat) { g.fillStyle = C.beat; g.fillRect(x, hh - 6, 2, 6); }
      if (r.drop) { g.fillStyle = C.drop; g.fillRect(x, 0, 2, hh); g.font = `600 12px ${font}`; const right = w - x < 44; g.textAlign = right ? "right" : "left"; g.fillText("Drop", x + (right ? -6 : 8), 13); }
    });
  };
  const size = new ResizeObserver(draw);
  size.observe(cv);
  return { el: cv, stop: () => size.disconnect(),
    push: (r) => {
      past.push({ bass: r.bass, mid: r.mid, high: r.high, beat: r.beatAt !== beatAt && r.beatAt > 0, drop: r.dropAt !== dropAt && r.dropAt > 0 });
      beatAt = r.beatAt; dropAt = r.dropAt;
      if (past.length > KEEP) past = past.slice(-KEEP);
      draw();
    },
    clear: () => { if (past.length) { past = []; draw(); } } };
}

// ------------------------------------------------------------ the sentences
const targets = (t) => [["master", "everything"], ...groups().map((g) => [`group:${g.n}`, g.name]),
  ["heads", t && t.type === "heads" ? lightsWord(t.heads.length) : `the selected lights (${selected().length})`],
  ["fx_speed", "how fast effects run"], ["fx_size", "how big effects are"]]
  .filter(([v]) => v !== "heads" || (t && t.type === "heads") || selected().length);
const targetOf = (v, t) => {
  const [type, g] = v.split(":");
  return type === "group" ? { type, group: +g } : type === "heads" ? { type, heads: t && t.type === "heads" ? t.heads : selected() } : { type };
};

function linkRow(lk, live) {
  const t = lk.target;
  const src = pick(SOURCES, lk.source, "What in the music");
  const tgt = pick(targets(t), t.type === "group" ? `group:${t.group}` : t.type, "What it moves", t.type === "group" ? "a group that is gone" : "");
  const depth = h("input", { type: "range", min: 0, max: 100, value: lk.depth, "aria-label": "How much it moves", title: "How much it moves: 100% goes from dark to full with the music, 30% breathes" });
  const pct = h("output", `${lk.depth}%`);
  depth.addEventListener("input", () => { pct.textContent = `${depth.value}%`; });
  const sens = pick(SENS, lk.gain, "How sensitive", `${lk.gain} ×`);
  const onBox = h("input", { type: "checkbox", checked: lk.on !== false, title: "On / off", "aria-label": "This link is on" });
  const save = () => run("sound_link", { id: lk.id, link: { source: src.value, target: targetOf(tgt.value, t), depth: +depth.value, gain: +sens.value, on: onBox.checked, name: lk.name } });
  [src, tgt, depth, sens, onBox].forEach((c) => c.addEventListener("change", save));
  const now = h("i");
  live.push((r) => { const v = src.value === "beat" ? Math.max(0, 1 - (performance.now() - r.beatAt) / 300) : r[src.value] || 0; now.style.width = `${onBox.checked ? Math.round(Math.min(1, v * sens.value) * 100) : 0}%`; });
  return h("div.snd-card" + (lk.on === false ? ".off" : ""),
    h("div.snd-says", onBox, src, h("span", "moves"), tgt, h("button.btn.small.ghost.snd-x", { title: "Remove", "aria-label": "Remove this link", onclick: () => run("sound_link", { id: lk.id, remove: true }) }, "×")),
    h("div.snd-how", h("label", h("span", "By"), depth, pct), h("label", h("span", "Sensitivity"), sens)),
    h("div.snd-now", { "aria-hidden": "true" }, now));
}

const nth = (n) => (n === 1 ? "every time" : `every ${n}${n % 10 === 2 && n !== 12 ? "nd" : n % 10 === 3 && n !== 13 ? "rd" : n % 10 === 1 && n !== 11 ? "st" : "th"} time`);
function triggerRow(tr) {
  const ev = pick(EVENTS, tr.on, "When");
  const every = pick([1, 2, 3, 4, 6, 8, 12, 16, 32, 64].map((n) => [n, nth(n)]), tr.every, "How often", nth(tr.every));
  const btn = pick(buttons().map((b) => [b.id, b.label || b.id]), tr.button, "Which button", "a button that is gone");
  const save = () => run("sound_trigger", { id: tr.id, trigger: { on: ev.value, every: +every.value || 1, button: btn.value } });
  [ev, every, btn].forEach((c) => c.addEventListener("change", save));
  return h("div.snd-card.press", rigThumb({ button: tr.button }, ".snd-pic"),
    h("div.snd-says", h("span", "On"), ev, every, h("span", "press"), btn),
    h("button.btn.small.ghost.snd-x", { title: "Remove", "aria-label": "Remove this", onclick: () => run("sound_trigger", { id: tr.id, remove: true }) }, "×"));
}

// Practice at home: a recorded set (an MP3 of a DJ set, a mix) plays out
// of this computer and the desk listens to it as it would the room - so the
// beat, the drops, the links and the triggers all run, on the 3D, in blind.
function practiceRow(redraw) {
  const row = h("div.snd-practice");
  const file = h("input", { type: "file", accept: "audio/*", hidden: true });
  file.addEventListener("change", async () => {
    const f = file.files && file.files[0];
    file.value = "";
    if (!f) return;
    try { await practiseWith(f); } catch (e) { toast(e.message || String(e), "bad"); }
    paint(); redraw();
  });
  const paint = () => {
    const p = practising();
    row.replaceChildren(file, ...(p
      ? [h("span", "Practising with ", h("b", p.name)),
        h("button.btn.small", { onclick: () => { if (p.audio.paused) p.audio.play(); else p.audio.pause(); paint(); } }, p.audio.paused ? "Play" : "Pause"),
        h("button.btn.small", { onclick: () => { stopListening(); paint(); redraw(); } }, "Stop")]
      : [h("button.btn", { onclick: () => file.click(), title: "A recorded set or a mix plays on this computer and the desk listens to it as it would the room: beats, drops and everything below. Stay in Blind and watch the 3D." }, "Practise with a recorded set…")]));
  };
  paint();
  // the track can end or be stopped elsewhere (Stop listening): follow it
  let was = "";
  const t = setInterval(() => {
    if (!row.isConnected) { clearInterval(t); return; }
    const p = practising();
    const now = p ? p.name + (p.audio.paused ? "|p" : "") : "";
    if (now !== was) { was = now; paint(); }
  }, 1000);
  return row;
}

// ------------------------------------------------------------- suggestions
const named = (list, re, of) => list.find((x) => re.test(of(x) || ""));
function linkIdeas(have) {
  const gs = groups(), name = (g) => g.name;
  const wash = named(gs, /par|wash|floor/i, name), hit = named(gs, /strobe|blind|spot|beam/i, name);
  const to = (g) => (g ? { type: "group", group: g.n } : { type: "master" });
  return [
    { t: `The bass moves ${wash ? wash.name : "everything"}`, link: { source: "bass", target: to(wash), depth: 60, gain: 1 } },
    hit ? { t: `The highs move ${hit.name}`, link: { source: "high", target: to(hit), depth: 80, gain: 1 } } : null,
    { t: "Louder music, faster effects", link: { source: "level", target: { type: "fx_speed" }, depth: 40, gain: 1 } },
  ].filter((x) => x && !have.some((l) => l.source === x.link.source && l.target.type === x.link.target.type && l.target.group === x.link.target.group));
}
function pressIdeas(have) {
  const bs = buttons(), name = (b) => b.label;
  const big = named(bs, /drop|strobe|blind|full|white|co2/i, name) || bs[0], small = named(bs, /next|colou?r|chase|flash|bump/i, name) || bs[1];
  return [
    big ? { t: `A drop presses “${big.label || big.id}”`, trigger: { on: "drop", button: big.id, every: 1 } } : null,
    small && small !== big ? { t: `Every 4th bar presses “${small.label || small.id}”`, trigger: { on: "bar", button: small.id, every: 4 } } : null,
  ].filter((x) => x && !have.some((t) => t.on === x.trigger.on && t.button === x.trigger.button));
}
const ideas = (list, go) => h("div.snd-ideas", ...list.map((x) => h("button.btn", { type: "button", onclick: () => go(x) }, h("i", "+"), x.t)));

export function openSoundDialog() {
  const wave = scope();
  const beat = h("i.snd-beat"), bpm = h("b", "–"), sure = h("small", "BPM");
  const none = h("p.snd-none");
  const status = h("p.snd-status");
  const toggle = h("button.btn.primary", "Listen");
  const tempoBox = h("input", { type: "checkbox" });
  // the input: a line in from the mixer is steadier than a microphone
  const input = h("select.select.snd-input", { "aria-label": "What to listen to", title: "What to listen to: a microphone, or a line in from the DJ mixer (an audio interface), which is steadier" });
  const fillInputs = async () => {
    const list = await listInputs().catch(() => []);
    const want = chosenInput();
    input.replaceChildren(h("option", { value: "" }, "The computer's microphone"),
      ...list.map((d) => h("option", { value: d.id }, d.label)));
    input.value = list.some((d) => d.id === want) ? want : "";
  };
  input.addEventListener("change", async () => {
    try { await chooseInput(input.value); } catch (e) { toast(e.message || String(e), "bad"); }
    draw();
  });
  const onDevices = () => fillInputs();
  if (navigator.mediaDevices && navigator.mediaDevices.addEventListener) navigator.mediaDevices.addEventListener("devicechange", onDevices);
  fillInputs();
  const links = h("div.snd-list"), triggers = h("div.snd-list");
  let key = "", live = [], close = null;
  const draw = () => {
    const s = snd(), here = listening();
    tempoBox.checked = !!s.tempo;
    toggle.textContent = here ? "Stop listening" : "Listen";
    toggle.classList.toggle("primary", !here);
    toggle.hidden = input.hidden = !!practising();       // (the track has its own Pause and Stop)
    none.hidden = here;
    none.textContent = s.listening ? `${s.from || "Another screen"} is listening: the picture is on that screen.` : soundSupported() ? "Press Listen: the music is drawn here."
      : window.isSecureContext ? "This browser can't use a microphone. A recorded set works." : "The microphone only works on the desk computer itself, or over https. Listen from there.";
    status.textContent = practising() ? "The desk hears it as it would the room." : here ? `Listening${inputLabel() ? `: ${inputLabel()}` : ""}` : s.listening ? "" : "Not listening: nothing below moves until it is. The lights are never left dark by it.";
    if (!here) { wave.clear(); bpm.textContent = "–"; sure.textContent = "BPM"; }
    const k = JSON.stringify([s.links, s.triggers, buttons().map((b) => [b.id, b.label]), groups().map((g) => [g.n, g.name])]);
    if (k === key) return;
    key = k; live = [];
    links.replaceChildren(...(s.links || []).map((lk) => linkRow(lk, live)));
    triggers.replaceChildren(...(s.triggers || []).map(triggerRow));
    moreLinks.replaceChildren(ideas([...linkIdeas(s.links || []).slice(0, (s.links || []).length ? 1 : 3), { t: "Something else…", link: null }], addLink));
    morePress.replaceChildren(buttons().length ? ideas([...pressIdeas(s.triggers || []).slice(0, (s.triggers || []).length ? 1 : 2), { t: "Something else…", trigger: null }], addTrigger)
      : h("p.muted", "A beat or a drop presses one of your buttons, and there are none yet. ", h("button.link", { type: "button", onclick: () => { close(); import("../buttons/quickbuttons.js").then((m) => m.newButton()); } }, "Make a button…")));
  };
  const addLink = (x) => run("sound_link", { link: x.link || { source: "level", target: selected().length ? { type: "heads", heads: selected() } : { type: "master" }, depth: 60, gain: 1 } });
  const addTrigger = (x) => run("sound_trigger", { trigger: x.trigger || { on: "beat", button: buttons()[0].id, every: 4 } });
  const moreLinks = h("div"), morePress = h("div");
  toggle.addEventListener("click", async () => {
    try {
      if (listening()) stopListening(); else { await startListening(); fillInputs(); }   // the names show once allowed
    } catch (e) {
      toast(e.message || String(e), "bad");
    }
    draw();
  });
  tempoBox.addEventListener("change", () => run("sound_tempo", { state: tempoBox.checked }, { toast: true }));
  const offSound = onSound((r) => {
    wave.push(r);
    beat.classList.toggle("on", performance.now() - r.beatAt < 120);
    bpm.textContent = r.bpm ? String(Math.round(r.bpm * 10) / 10) : "–";
    sure.textContent = !r.bpm ? "BPM · finding the beat" : r.confidence > 0.6 ? "BPM · steady" : "BPM · not sure yet";
    for (const fn of live) fn(r);
  });
  const offSnap = on("snapshot", draw);
  const offLite = on("lite", draw);
  const body = h("div.snd",
    h("div.snd-top",
      h("div.snd-scope", wave.el, none, h("div.snd-key", { "aria-hidden": "true" }, h("span.bass", "Bass"), h("span.mid", "Mids"), h("span.high", "Highs"))),
      h("div.snd-tempo", h("div", beat, bpm), sure,
        h("label.check", { title: "When no MIDI clock and no CDJ gives the tempo" }, tempoBox, h("span", "Use it as the desk's tempo")))),
    h("div.snd-bar", toggle, input, practiceRow(draw), status),
    h("div.snd-cols",
      h("section", h("h3", "What the music moves"), links, moreLinks),
      h("section", h("h3", "What the music presses"), triggers, morePress)));
  close = modal({ title: "Sound", body, wide: true, onClose: () => {
    offSound(); offSnap(); offLite(); wave.stop();
    if (navigator.mediaDevices && navigator.mediaDevices.removeEventListener) navigator.mediaDevices.removeEventListener("devicechange", onDevices);
  } });
  draw();
  return close;
}
