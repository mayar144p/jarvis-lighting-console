// The dock and the master rail.  The dock shows one thing at a time - the
// buttons, the cue lists (ten to a page, always in their place, each with
// its fader and GO / Flash / Back / Stop, and the cues of the one in hand),
// the timeline, the group faders.  (In the code and the files a cue list on
// its fader is a "playback".)  The rail on the right has the
// grand master, Release all and Blackout: the same place in every mode.
import { state, on } from "./store.js";
import { run } from "./actions.js";
import { act } from "./api.js";
import { $, h, vfader, throttle, menu, promptBox, confirmBox, modal, toast, grab, pressNow } from "./ui.js";
import { onNote, onCC } from "./webmidi.js";
import { icon } from "./icons.js";
import { rigThumb } from "./rigthumb.js";
import { drawCueStrip } from "./cuestrip.js";
import { liveLights } from "./rigfeed.js";
import { openCueList, openCueDialog, cueEditor, listName } from "./cuedialogs.js";
import { setTimelineVisible } from "./timeline.js";
import { groupColour } from "./groupcolour.js";
import { groupColourMenu } from "./groupcolourmenu.js";
import { shortcutsOn } from "./shortcuts.js";

const cards = new Map();
let gm = null;
let focusPb = 1;
const PER_PAGE = 10;
let pbPage = 1;
try { pbPage = Math.max(1, parseInt(localStorage.getItem("haze.pbpage") || "1", 10) || 1); } catch (e) { /* private window */ }

export const focusedPlayback = () => focusPb;

// Shift+click a Record: the next cue at the end, straight away (the
// programmer stays, so the next cue builds on it); a plain click asks
function quickRecord(e, n) {
  if (!e.shiftKey) return openCueDialog(n);
  let keep = true;
  try { keep = localStorage.getItem("haze.clearAfterRecord") !== "1"; } catch (err) { /* fine */ }
  return run("record_cue", { playback: n, keep }, { toast: true });
}

function cueLabel(c) { return c ? (c.name || `Cue ${c.n}`) : ""; }

// Now and next of a cue list, as pictures of the rig (rigthumb.js): the cue
// that is on with the time it has left, and the one GO brings - or, before
// the first GO, that one alone.  Rest the pointer on either to see it large.
const secs = (s) => (s >= 60 ? `${Math.floor(s / 60)}:${String(Math.floor(s % 60)).padStart(2, "0")}` : s >= 10 ? `${Math.round(s)} s` : `${(+s).toFixed(1)} s`);
export function cueShots(n) {
  const el = h("div.pb-shots");
  let key = "", bar = null, left = null;
  const shot = (cls, cue, label) => h("div.pb-shot." + cls, cue ? { dataset: { peek: JSON.stringify({ cue: cue.n, playback: n }) } } : {},
    cue ? rigThumb({ cue: cue.n, playback: n }) : null, h("div.pb-cap", h("small", label), cue ? h("b", { title: cueLabel(cue) }, cueLabel(cue)) : null));
  return { el, set(pb) {
    const stack = pb.stack || [], cur = pb.index >= 0 ? stack[pb.index] : null, f = pb.follow || {};
    const next = stack[pb.index + 1] || (f.loop && cur ? stack[0] : null);
    const k = JSON.stringify([stack.length, cur && [cur.n, cur.name], next && [next.n, next.name], !!pb.active, !!f.loop]);
    if (k !== key) {
      key = k;
      bar = h("i.pb-time"); left = h("span.pb-left");
      const lone = stack.length === 1;         // (a list of one look: its picture, no "next")
      el.classList.toggle("one", !cur || lone);
      const now = cur ? shot("now", cur, lone ? (pb.active ? "On" : "Off") : pb.active ? `Now, ${pb.index + 1} of ${stack.length}` : `Stopped at ${pb.index + 1} of ${stack.length}`) : null;
      if (now) now.append(left, bar);
      el.replaceChildren(...(lone && now ? [now] : stack.length ? [now, shot("next" + (next ? "" : ".end"), next, next ? (cur ? "Next" : lone ? "Ready" : `First of ${stack.length}`) : "End of the list")] : []).filter(Boolean));
    }
    // the time bar: the fade while the cue comes in, then the wait until the
    // next one comes by itself
    const fade = pb.fading, wait = pb.active && f.on && typeof f.in === "number" && f.in > 0 ? f.in : 0;
    const all = wait ? Math.max(f.cue_follow_s || f.delay || 0, wait) : 0;
    const share = fade ? fade[0] / fade[1] : all ? 1 - wait / all : 0;
    const text = fade ? `fade ${secs(Math.max(0, fade[1] - fade[0]))}` : wait ? `next in ${secs(wait)}` : "";
    bar.style.width = `${(Math.max(0, Math.min(1, share)) * 100).toFixed(1)}%`;
    bar.classList.toggle("fade", !!fade);
    if (left.textContent !== text) left.textContent = text;
  } };
}

let pbHint = null;
function build() {
  const strip = $("#pb-strip");
  const count = ((state.snap && state.snap.playbacks) || []).length || 10;
  if (cards.size === count) return;
  strip.replaceChildren();
  cards.clear();
  for (let n = 1; n <= count; n++) {
    // an executor: its number and name, what is on and what is next, its
    // fader, and GO / Flash / Back / Stop - always in the same place
    const fader = h("div.vfader", { "aria-label": `Cue list ${n} level` });
    const name = h("span.name", { title: "Cue list" });
    const lvl = h("output.pb-lvl", { title: "Fader level" });
    const keys = h("kbd.pb-keys", { hidden: true, title: "Its MIDI pads and fader (⋯, MIDI)" });
    const shots = cueShots(n);
    const flash = h("button.flash", { title: "Flash: full while held" }, "Flash");
    // an empty one is a "+" after the last one used: it records the
    // look in Program as a new cue list (the next "+" then sits beside it)
    const rec = h("button.pb-rec", { title: "A new cue list: record the look in Program as its first cue (Shift+click: straight away, no questions)",
      "aria-label": `New cue list (${n})`, onclick: (e) => quickRecord(e, n) }, h("b.pb-plus", "+"));
    // its options as buttons on the card, a sign alone where there is no room for the words
    const opt = (ic, label, title, fn) => h("button.pb-opt", { type: "button", title, "aria-label": label, onclick: (e) => { e.stopPropagation(); fn(); } }, icon(ic), h("span", label));
    const pbNow = () => allPbs().find((p) => p.n === n) || {};
    const loopB = opt("loop", "Loops", "Loops: after the last cue, the first again", () => run("follow_set", { playback: n, loop: !(pbNow().follow || {}).loop }, { toast: true }));
    const autoB = opt("itself", "By itself", "Plays by itself: each cue starts the next one, without GO", () => run("follow_set", { playback: n, on: !(pbNow().follow || {}).on }, { toast: true }));
    const opts = h("div.pb-opts",
      opt("plus", "Cue", "Record the look in Program as the next cue of this list", () => openCueDialog(n)),
      opt("cues", "Cues", "Its cues: names, times, order", () => openCueList(n)),
      loopB, autoB);
    const card = h("div.pb", { dataset: { pb: n } }, h("div.pb-card",
      fader,
      lvl,
      h("div.pb-top", h("span.n", String(n)), name,
        h("button.btn.ghost.small.icon", { "aria-label": `Cue list ${n}: more`, title: "More: MIDI, how it plays, delete…", onclick: (e) => pbMenu(e.currentTarget, n) }, "⋯")),
      h("div.pb-mid", shots.el, keys),
      opts,
      h("div.pb-btns",
        pressNow(h("button.go", { title: "GO: next cue" }, "GO"), () => { setFocus(n); run("cue_go", { playback: n }); }),
        flash,
        pressNow(h("button", { title: "Back one cue", "aria-label": "Back one cue" }, icon("back")), () => { setFocus(n); run("cue_back", { playback: n }); }),
        h("button", { title: "Stop: release this cue list", "aria-label": "Stop", onclick: () => run("playback_release", { playback: n }) }, icon("stop")))),
      rec);
    wireFlash(flash, n);
    name.addEventListener("click", () => openCueList(n));
    card.addEventListener("pointerdown", () => setFocus(n));
    const send = throttle((level) => run("playback_level", { playback: n, level }, { silentError: true }), 60);
    const fd = vfader(fader, { min: 0, max: 100, onInput: send });
    cards.set(n, { card, fd, name, shots, lvl, keys, flash, loopB, autoB });
    strip.append(card);
  }
  // a page with no cues yet says what a cue list is and how one starts
  pbHint = h("div.pb-hint", { hidden: true }, icon("cues"), h("b", "No cue lists yet"),
    h("p", "A cue list is played one cue after another with GO. Make a look in Program, then record it as the first cue."),
    h("div.row-btns", h("button.btn.primary", { type: "button", onclick: () => openCueDialog(1) }, "Record the first cue…"),
      h("button.btn", { type: "button", onclick: () => import("./workspaces.js").then((m) => m.usePage("program")) }, "Open Program")));
  strip.append(pbHint);
  setFocus(focusPb);
  if (!build.told) {                                  // the engine learns it once it is there
    build.told = true;
    on("snapshot", () => tellFocus(focusPb));
  }
}

// Flash: held, the cue list runs at full; let go, it goes back to where it
// was (and stops again if it wasn't running).  A playback set to Swop also
// takes the other running playbacks out while it is held.
const allPbs = () => (state.snap && state.snap.playbacks) || [];
function flashDown(n) {
  const pb = allPbs().find((p) => p.n === n) || {};
  if (!(pb.stack || []).length) return null;
  const was = { active: !!pb.active, level: pb.level ?? 100, others: [] };
  if (pb.bind && pb.bind.swop) {
    for (const o of allPbs()) {
      if (o.n !== n && o.active && (o.level ?? 100) > 0) {
        was.others.push([o.n, o.level ?? 100]);
        run("playback_level", { playback: o.n, level: 0 }, { silentError: true });
      }
    }
  }
  if (!was.active) run("playback_activate", { playback: n }, { silentError: true });
  run("playback_level", { playback: n, level: 100 }, { silentError: true });
  return was;
}
function flashUp(n, w) {
  run("playback_level", { playback: n, level: w.level }, { silentError: true });
  if (!w.active) run("playback_release", { playback: n }, { silentError: true });
  for (const [o, level] of w.others) run("playback_level", { playback: o, level }, { silentError: true });
}
function wireFlash(btn, which) {
  let n = 0;                                     // (which: a number, or the mini row's slot)
  let was = null, finger = null;                 // one finger per Flash: a second can't undo the first
  const down = (e) => {
    e.preventDefault();
    if (finger !== null) return;
    n = typeof which === "function" ? which() : which;
    was = flashDown(n);
    if (!was) return;
    finger = e.pointerId;
    grab(btn, e.pointerId);
    btn.classList.add("on");
  };
  const up = (e) => {
    if (!was || (e && e.pointerId !== finger)) return;
    const w = was;
    was = null;
    finger = null;
    btn.classList.remove("on");
    flashUp(n, w);
  };
  btn.addEventListener("pointerdown", down);
  btn.addEventListener("pointerup", up);
  btn.addEventListener("pointercancel", up);
  btn.addEventListener("lostpointercapture", up);
}

function setFocus(n) {
  const moved = focusPb !== n;
  focusPb = n;
  for (const [k, c] of cards) c.card.classList.toggle("focus", k === n);
  if (moved) renderCues();
  tellFocus(n);
}

// the 3D's Next GO previews the playback you are working with: the desk is
// told whenever the focus moves (the 3D may be in a window of its own)
function tellFocus(n) {
  // (only the window with the playbacks on it: the 3D's own window has none)
  if (document.documentElement.dataset.window === "stage") return;
  const vis = (state.snap && state.snap.vis_source) || {};
  if (!state.snap || vis.focus === n) return;
  vis.focus = n;
  act("vis_source", { focus: n }).catch(() => { /* the next change tells it again */ });
}

function pbMenu(btn, n) {
  const pb = ((state.snap && state.snap.playbacks) || []).find((p) => p.n === n) || {};
  const f = pb.follow || {};
  const b = pb.bind || {};
  menu(btn, [
    { label: "Record a cue…", hint: "the look in Program", run: () => openCueDialog(n) },
    { label: "Its cues…", hint: "names, times, order", run: () => openCueList(n) },
    "-",
    { label: shortcutsOn() ? "Keys and MIDI…" : "MIDI…", hint: bindText(b) || (shortcutsOn() ? "a key or a pad for GO, Flash, the fader" : "a pad for GO, Flash, the fader"), run: () => openBind(n) },
    { label: b.swop ? "Flash button: back to Flash" : "Flash button works as Swop", hint: b.swop ? "" : "this one alone while held",
      run: () => run("playback_bind", { playback: n, ...b, swop: !b.swop }, { toast: true }) },
    "-",
    { label: (f.on ? "✓ " : "") + "Plays by itself", hint: "each cue starts the next one, without GO", run: () => run("follow_set", { playback: n, on: !f.on }, { toast: true }) },
    { label: (f.loop ? "✓ " : "") + "Loops", hint: "after the last cue, the first again", run: () => run("follow_set", { playback: n, loop: !f.loop }, { toast: true }) },
    { label: "Fader fade time…", hint: pb.xfade_s ? `${pb.xfade_s} s` : "straight away", run: async () => {
      const v = await promptBox("Fader fade time", "Seconds the lights take to follow its fader (0 = straight away)", String(pb.xfade_s ?? 0));
      if (v !== null) run("playback_level", { playback: n, level: pb.level ?? 100, xfade: +v || 0 });
    } },
    "-",
    { label: "Stop", disabled: !pb.active, run: () => run("playback_release", { playback: n }) },
    { label: "Delete this cue list", danger: true, disabled: !(pb.stack || []).length, run: async () => {
      if (!(await confirmBox("Delete this cue list?", `${listName(pb)} and its ${(pb.stack || []).length} cue${(pb.stack || []).length === 1 ? "" : "s"} go. Undo brings them back.`, { ok: "Delete", danger: true }))) return;
      for (let i = (pb.stack || []).length; i >= 1; i--) await run("delete_cue", { playback: n, cue: i }, { silentError: true });
    } },
  ]);
}

const bindText = (b) => [b.key && shortcutsOn() ? `${b.key.toUpperCase()}` : "", b.go != null ? `♪${b.go}` : "",
  b.flash != null ? `F♪${b.flash}` : "", b.fader != null ? `CC${b.fader}` : ""].filter(Boolean).join(" ");

// A cue list's own controls: a keyboard key for GO, a MIDI pad for GO and
// one for Flash, a MIDI fader (CC) for its level.  Learn listens for the
// next pad or fader moved.
export async function openBind(n) {
  const { learnMidi, RESERVED } = await import("./quickbuttons.js");
  const pb = allPbs().find((p) => p.n === n) || {};
  const s = { key: "", go: "", flash: "", fader: "", swop: false, ...(pb.bind || {}) };
  const note = h("p.muted.small", "Learn listens for 10 seconds: hit the pad or move the fader.");
  const keyIn = h("input.qe-num.qe-key", { type: "text", maxlength: 1, value: s.key, placeholder: "none",
    oninput: (e) => {
      const k = e.target.value.toLowerCase();
      s.key = /^[a-z0-9]$/.test(k) && !RESERVED.has(k) ? k : "";
      e.target.value = s.key;
      note.textContent = k && !s.key ? `“${k}” is one of the desk's own keys - pick another` : "Press the key: GO on this cue list.";
    } });
  const num = (field, kind) => {
    const inp = h("input.qe-num.qe-key", { type: "number", min: 0, max: 127, value: s[field] ?? "", placeholder: "—",
      oninput: (e) => { const v = e.target.value; s[field] = v === "" ? "" : Math.max(0, Math.min(127, Math.round(+v))); } });
    const learn = h("button.chip", { onclick: () => learnMidi(learn, inp, note, (v) => { s[field] = v; }, kind) }, "Learn");
    return h("div.chip-row", inp, learn);
  };
  const row = (label, el, help) => h("div.bind-row", h("label", label), el, h("small.muted", help));
  const close = modal({
    title: `${listName(pb)}: ${shortcutsOn() ? "keys and MIDI" : "MIDI"}`,
    body: h("div.bind-box",
      shortcutsOn() ? row("GO key", keyIn, "a key on the keyboard") : null,
      row("GO pad", num("go", "note"), "a MIDI note"),
      row("Flash pad", num("flash", "note"), s.swop ? "held: this one alone (Swop)" : "held: full"),
      row("Fader", num("fader", "cc"), "a MIDI fader or knob (CC)"),
      note),
    foot: [
      h("button.btn", { onclick: () => { run("playback_bind", { playback: n, swop: s.swop }, { toast: true }); close(); } }, "Clear all"),
      h("button.btn.primary", { onclick: () => { run("playback_bind", { playback: n, ...s }, { toast: true }); close(); } }, "Save"),
    ],
  });
}

// the page buttons beside the faders: 1-10, 11-20...; on each, how many
// of its cue lists are running (a page you can't see still plays)
function renderPages(pbs) {
  const pages = Math.max(1, Math.ceil(pbs.length / PER_PAGE));
  if (pbPage > pages) pbPage = 1;
  const box = $("#pb-pages");
  if (!box) return;
  // (no cue list anywhere: how to make one, in place of the "+" and the pages)
  const bare = !pbs.some((pb) => (pb.stack || []).length);
  box.hidden = pages < 2 || bare || $("#pb-strip").hidden;
  box.replaceChildren(...Array.from({ length: pages }, (_, i) => {
    const p = i + 1;
    const on = pbs.slice(i * PER_PAGE, p * PER_PAGE);
    const live = on.filter((pb) => pb.active).length;
    const used = on.some((pb) => (pb.stack || []).length);
    return h("button" + (p === pbPage ? ".on" : "") + (live ? ".live" : "") + (used ? "" : ".unused"), {
      title: `Cue lists ${i * PER_PAGE + 1} to ${p * PER_PAGE}` + (live ? ` (${live} running)` : ""),
      onclick: () => { pbPage = p; try { localStorage.setItem("haze.pbpage", String(p)); } catch (e) { /* ignore */ } render(); },
    }, `${i * PER_PAGE + 1}–${p * PER_PAGE}`, live ? h("span.pg-run", String(live)) : null);
  }));
  // the playbacks in use, in their places, and one "+" after the last one
  // used (no row of empty numbered slots); a page with none: just the "+"
  const page = pbs.slice((pbPage - 1) * PER_PAGE, pbPage * PER_PAGE);
  const lastUsed = page.reduce((m, pb) => ((pb.stack || []).length ? Math.max(m, pb.n) : m), 0);
  const plus = (page.find((pb) => pb.n > lastUsed && !(pb.stack || []).length)
    || page.find((pb) => !(pb.stack || []).length) || {}).n;
  const shown = new Set(page.filter((pb) => (pb.stack || []).length || pb.n === plus).map((pb) => pb.n));
  for (const [n, c] of cards) c.card.hidden = !shown.has(n);
  if (pbHint) pbHint.hidden = !bare;
  const strip = $("#pb-strip");
  if (strip) {
    strip.classList.toggle("bare", bare);
    const cols = bare ? "minmax(0, 1fr)" : page.filter((pb) => shown.has(pb.n))
      .map((pb) => ((pb.stack || []).length ? "minmax(calc(196px * var(--ctl)), calc(460px * var(--ctl)))" : "calc(64px * var(--ctl))")).join(" ");
    if (strip.style.gridTemplateColumns !== cols) strip.style.gridTemplateColumns = cols;
  }
}

function render() {
  build();
  const pbs = (state.snap && state.snap.playbacks) || [];
  renderPages(pbs);
  // every executor stays in its place (muscle memory); an empty one is a
  // quiet "Record here"
  for (const pb of pbs) {
    const c = cards.get(pb.n);
    if (!c) continue;
    const stack = pb.stack || [];
    c.card.classList.toggle("active", !!pb.active);
    c.card.classList.toggle("empty", !stack.length);
    c.name.textContent = listName(pb);
    c.card.title = "";
    c.shots.set(pb);
    c.fd.set(pb.level ?? 100);
    c.lvl.textContent = `${Math.round(pb.level ?? 100)}%`;
    const bt = bindText(pb.bind || {});
    c.keys.hidden = !bt;
    c.keys.textContent = bt;
    const swop = !!(pb.bind && pb.bind.swop);
    for (const [b, is] of [[c.loopB, !!(pb.follow && pb.follow.loop)], [c.autoB, !!(pb.follow && pb.follow.on)]]) { b.classList.toggle("on", is); b.setAttribute("aria-pressed", String(is)); }
    c.flash.textContent = swop ? "Swop" : "Flash";
    c.flash.title = swop ? "Swop: this one alone, at full, while held" : "Flash: full while held";
  }
  renderGroupMasters();
  renderCues();
  renderMini(pbs);
  renderRail(pbs);
  const s = state.snap || {};
  // the live feed's GM (the full snapshot isn't sent again for a GM move:
  // read from it, the GM jumped back to its old place - often 100 - the
  // next time anything else on the dock was touched)
  const m = state.lite && state.lite.master != null ? state.lite.master : s.master ?? 100;
  gm.set(m);
  $("#gm-num").textContent = m;
  $("#gm-num").classList.toggle("low", m < 100);
  paintBlackout(blackoutShown());
}

// BLACKOUT shows what was pressed at once, and each tap flips what was
// pressed last - not what the last snapshot said (up to a quarter second
// old: fast taps sent "on" twice and the lights stayed out).  The desk's
// own word takes over once it has caught up.
let boWant = null, boUntil = 0;
const boDesk = () => !!(state.lite && state.lite.blackout != null ? state.lite.blackout : state.snap && state.snap.blackout);
function blackoutShown() {
  if (boWant !== null && (performance.now() < boUntil)) return boWant;
  boWant = null;
  return boDesk();
}
// (two keys, one BLACKOUT: the output column's, and the 3D window's)
const paintBlackout = (on) => { for (const id of ["#bo-btn", "#vis-bo"]) { const b = $(id); if (b) b.classList.toggle("on", on); } };
function pressBlackout() {
  const next = !blackoutShown();
  boWant = next;
  boUntil = performance.now() + 800;
  paintBlackout(next);
  run("blackout", { state: next ? 1 : 0 }).then((r) => {
    if (r && r.ok === false && boWant === next) { boWant = null; paintBlackout(boDesk()); }
  });
}

// The rail's Release all: how many things it would let go of - the running
// playbacks (on every page) and the latched buttons.
let releasedAt = -1e9;          // (a feed from before the release doesn't light it again)
function renderRail(pbs) {
  const rel = $("#pb-relall");
  if (!rel) return;
  if (performance.now() - releasedAt < 600) return;
  const q = (state.lite && state.lite.quick) || (state.snap && state.snap.quick) || {};
  const running = pbs.filter((pb) => pb.active).length, latched = (q.active || []).length;
  const n = running + latched;
  rel.disabled = !n;
  $("#pb-relall-n").textContent = n ? `${n} running` : "";
  const parts = [running ? `${running} cue list${running === 1 ? "" : "s"}` : "", latched ? `${latched} button${latched === 1 ? "" : "s"}` : ""].filter(Boolean);
  rel.title = n ? `Hold (or tap twice quickly) to release everything that is running: ${parts.join(" and ")}` : "Nothing is running";
}

// Play: the cue lists of this page above the buttons.  One of them large -
// what is on with the time it has left, what GO brings, GO as tall as the
// strip, to be read from across the booth - and the others beside it, small:
// a tap on one makes it the large one.  Only the lists that hold cues.
// (Which one is large never changes by itself, nor with a GO: a key that
// moved under the finger would fire the wrong list.)
const minis = [];
let hero = null;
const BIG_KEY = "haze.bigList";
let bigPb = 0;
try { bigPb = +localStorage.getItem(BIG_KEY) || 0; } catch (e) { /* private window */ }
function makeBig(n) {
  bigPb = n;
  try { localStorage.setItem(BIG_KEY, String(n)); } catch (e) { /* private window */ }
  setFocus(n);
  renderMini((state.snap && state.snap.playbacks) || []);
}
// the keys of a list: GO, Flash and, on the large one, Back
function miniKeys(slot, big) {
  const flash = h("button.pbm-flash", { title: "Flash: full while held" }, "Flash");
  const go = pressNow(h("button.pbm-go", { title: "GO: next cue" }, icon("go"), "GO"), () => { setFocus(slot.n); run("cue_go", { playback: slot.n }); });
  wireFlash(flash, () => slot.n);
  return h("div.pbm-btns", go, flash, big ? pressNow(h("button.pbm-back", { title: "Back one cue", "aria-label": "Back one cue" }, icon("back")),
    () => { setFocus(slot.n); run("cue_back", { playback: slot.n }); }) : null);
}
function heroCard() {
  const slot = { n: 0, shotsOf: 0 };
  slot.tag = h("div.pbm-tag", h("span.pbm-n"), h("b"), h("span.pbm-level"));
  slot.shots = h("div.pbm-shots");
  slot.el = h("div.pbm.big", slot.shots, slot.tag, miniKeys(slot, true));
  return slot;
}
function renderMini(pbs) {
  const row = $("#pb-mini");
  if (!row) return;
  if (!minis.length) {
    hero = heroCard();
    const rest = h("div.pbm-rest");
    for (let i = 0; i < PER_PAGE; i++) {
      const slot = { n: 0 };
      const name = h("b"), cue = h("small"), lvl = h("i.pbm-lvl"), pic = h("div.pbm-pic");
      const pick = h("button.pbm-pick", { title: "Show this list large", onclick: () => makeBig(slot.n) });
      const el = h("div.pbm", h("div.pbm-in", pic, h("div.pbm-top", h("span.pbm-n"), name), cue, h("div.pbm-bar", lvl), pick, miniKeys(slot)));
      minis.push(Object.assign(slot, { el, name, cue, lvl, pic, pick, key: "" }));
      rest.append(el);
    }
    row.append(hero.el, rest);
  }
  const page = pbs.slice((pbPage - 1) * PER_PAGE, pbPage * PER_PAGE).filter((pb) => (pb.stack || []).length);
  // the large one: the one picked, or the first that is a real list of cues
  const main = page.find((pb) => pb.n === bigPb) || page.find((pb) => pb.stack.length > 1) || page[0];
  row.hidden = !main;
  if (!main) return;
  if (hero.shotsOf !== main.n) {
    hero.shotsOf = hero.n = main.n;
    hero.cues = cueShots(main.n);
    hero.shots.replaceChildren(hero.cues.el);
  }
  hero.cues.set(main);
  hero.el.classList.toggle("active", !!main.active);
  hero.tag.children[0].textContent = String(main.n);
  hero.tag.children[1].textContent = listName(main);
  hero.tag.children[2].textContent = (main.level ?? 100) < 100 ? `at ${main.level}%` : "";
  const others = page.filter((pb) => pb !== main);
  row.classList.toggle("alone", !others.length);
  const cols = Math.ceil(others.length / 2) || 1;
  row.dataset.cols = cols > 2 ? "many" : String(cols);
  row.style.setProperty("--pbm-cols", String(cols));
  minis.forEach((m, i) => {
    const pb = others[i];
    m.el.hidden = !pb;
    if (!pb) return;
    m.n = pb.n;
    const stack = pb.stack, cur = pb.index >= 0 ? stack[pb.index] : null;
    m.el.querySelector(".pbm-n").textContent = String(pb.n);
    m.name.textContent = listName(pb);
    // the picture and the words: what GO brings next, or, at the end, what is on
    const next = stack[pb.index + 1] || (cur && pb.follow && pb.follow.loop ? stack[0] : null), show = next || cur;
    const k = JSON.stringify([pb.n, show && show.n, next && next.name, cur && cur.name, pb.index, stack.length]);
    if (k !== m.key) {
      m.key = k;
      m.pic.replaceChildren(rigThumb({ cue: show.n, playback: pb.n }));
      m.el.dataset.peek = JSON.stringify({ cue: show.n, playback: pb.n });
      m.pick.setAttribute("aria-label", `Show ${listName(pb)} large`);
      m.cue.replaceChildren(...(cur ? [h("b", cueLabel(cur)), h("span", next ? `then ${cueLabel(next)}` : stack.length > 1 ? "the last one" : "")] : [h("span", stack.length > 1 ? `GO starts ${cueLabel(next)}` : "Off")]));
    }
    m.lvl.style.width = `${pb.level ?? 100}%`;
    m.el.classList.toggle("active", !!pb.active);
  });
}

// The cues of the list in hand.  On the Cues page: under the cards, with
// everything about each of them (cuedialogs.js).  In the tray and in Play:
// beside the cards, one line each, the one live marked, a tap jumps there.
// (Nothing to list until a list holds cues.)
let cuesKey = "", editorFor = 0;
function renderCues() {
  const box = $("#pb-cues");
  if (!box) return;
  const pbs = (state.snap && state.snap.playbacks) || [];
  const used = pbs.filter((x) => (x.stack || []).length);
  const pb = used.find((x) => x.n === focusPb) || used[0];
  if (document.body.dataset.page === "cues") {
    box.hidden = !state.snap;
    const n = pb ? pb.n : focusPb;
    if (editorFor !== n || !box.querySelector(".cl")) { editorFor = n; cuesKey = ""; box.replaceChildren(cueEditor(n)); }
    return;
  }
  editorFor = 0;
  // under the programmer: one slim row (cuestrip.js); a list of its own first
  const slim = $("#pb-slim");
  if (slim && document.body.dataset.page === "program" && !document.documentElement.dataset.window) {
    if (document.body.dataset.bottom !== "faders") return;
    if (pb) drawCueStrip(slim, { pb, lists: used, name: listName, pick: setFocus, record: quickRecord, open: () => import("./workspaces.js").then((m) => m.usePage("cues")) });
    else if (!slim.querySelector(".cs-none")) slim.replaceChildren(h("p.cs-none", "No cues yet. Make a look above, then "), h("button.btn", { type: "button", onclick: (e) => quickRecord(e, 1) }, "Record it as the first cue…"));
    return;
  }
  box.hidden = !pb || document.body.dataset.bottom !== "faders";
  if (!pb) { cuesKey = ""; return; }
  const stack = pb.stack || [];
  const key = JSON.stringify([pb.n, pb.index, stack.map((c) => [c.name, c.fade])]);
  if (key === cuesKey) return;
  cuesKey = key;
  box.replaceChildren(
    h("div.pb-cues-head", h("b", listName(pb)), h("span.muted.small", ` ${stack.length} cue${stack.length === 1 ? "" : "s"}`),
      h("button.btn.small.ghost", { title: "Edit the cue list", onclick: () => openCueList(pb.n) }, "Edit…")),
    stack.length ? h("ol.pb-cues-list", ...stack.map((c, i) => h("li" + (i === pb.index ? ".on" : ""), {
      title: `GO to cue ${i + 1}`, dataset: { peek: JSON.stringify({ cue: c.n, playback: pb.n }) }, onclick: () => run("cue_go", { playback: pb.n, cue: i + 1 }),
    }, h("span.pb-cue-n", String(i + 1)), h("span.pb-cue-pic", rigThumb({ cue: c.n, playback: pb.n })), h("span.pb-cue-name", cueLabel(c)), h("small.muted", c.fade != null ? `${c.fade}s` : ""))))
      : h("p.muted.small", "No cues yet: make a look in Program, then record it here."));
  const on = box.querySelector("li.on");
  if (on) on.scrollIntoView({ block: "nearest" });
}

// A fader per group: its lights at that share of whatever they are doing,
// like the grand master for one group.  The dock's Group faders tab in
// Program; in Live, a strip under the dock whatever its tab.  Each wears
// its group's colour - the name's strip and the fader's fill.
let grpKey = "";
const grpFaders = new Map();
function renderGroupMasters() {
  const groups = (state.snap && state.snap.groups) || [];
  const box = $("#grp-masters");
  const dock = $("#grp-dock");
  if (dock) dock.classList.toggle("none", !groups.length);
  const key = JSON.stringify(groups.map((g) => [g.n, g.name, g.colour, (g.heads || []).length]));
  if (key !== grpKey) {
    grpKey = key;
    grpFaders.clear();
    box.replaceChildren(...groups.map((g, i) => {
      const el = h("div.vfader", { "aria-label": `${g.name} master` });
      const num = h("output", String(g.master ?? 100));
      const f = vfader(el, { min: 0, max: 100, onInput: throttle((v) => {
        num.textContent = v;
        // kept here too: the fader stays where it was put until the next snapshot says otherwise
        const sg = ((state.snap && state.snap.groups) || []).find((x) => x.n === g.n);
        if (sg) { if (v >= 100) delete sg.master; else sg.master = v; }
        if (state.lite && state.lite.group_masters) state.lite.group_masters[g.n] = v;
        run("group_master", { group: g.n, level: v }, { silentError: true });
      }, 60) });
      grpFaders.set(g.n, { f, num });
      // a fader on its scale; beside it the group's own lights, live, and
      // under them its name and its level, to be read across a dark room
      // (the square is its colour: click it, or right-click / hold a finger
      // on the name, to change it)
      const colour = groupColour(g, i);
      const dot = h("button.m-colour", { type: "button", title: `${g.name}'s colour (on the desk and the phone remote) - click to change`,
        "aria-label": `${g.name} colour`, onclick: (e) => groupColourMenu(e.currentTarget, g, i) });
      const count = (g.heads || []).length, name = h("span.m-name", { title: g.name }, g.name);
      name.addEventListener("contextmenu", (e) => { e.preventDefault(); groupColourMenu(dot.offsetParent ? dot : name, g, i); });
      const wrap = h("div.master.grp", { title: `${g.name}: a master for this group, ${count} light${count === 1 ? "" : "s"}` },
        h("div.m-card", el, h("div.m-pic", liveLights(g.heads || [])),
          h("div.m-foot", dot, name, h("span.m-num", num, h("i", "%")))));
      wrap.style.setProperty("--c", colour);
      return wrap;
    }));
    if (!groups.length) box.replaceChildren(h("p.dock-empty.muted", "No groups yet. Select some lights and press Group: each group gets a fader here."));
    scrollHints();
  }
  const live = (state.lite && state.lite.group_masters) || {};
  for (const g of groups) {
    const it = grpFaders.get(g.n);
    const v = live[g.n] ?? g.master ?? 100;            // the live feed first: it is always current
    if (it) { it.f.set(v); it.num.textContent = v; }
  }
}

// More than fit side by side (group faders, cue lists, button pages): the row
// scrolls (wheel, finger) and fades at the side where more are waiting
const SIDEWAYS = ["#grp-masters", "#pb-strip", "#pb-mini .pbm-rest", "#qb-pages"];
function scrollHints() {
  for (const box of SIDEWAYS.map((s) => $(s)).filter(Boolean)) {
    const l = box.scrollLeft > 2, r = box.scrollLeft + box.clientWidth < box.scrollWidth - 2;
    box.classList.toggle("more-l", l);
    box.classList.toggle("more-r", r);
  }
}
function wireSideways() {
  for (const box of SIDEWAYS.map((s) => $(s)).filter((x) => x && !x.dataset.sideways)) {
    box.dataset.sideways = "1";
    box.addEventListener("wheel", (e) => {
      if (e.target.closest(".vfader") || box.scrollWidth <= box.clientWidth) return;
      if (Math.abs(e.deltaY) > Math.abs(e.deltaX)) { box.scrollLeft += e.deltaY; e.preventDefault(); }
    }, { passive: false });
    box.addEventListener("scroll", scrollHints, { passive: true });
  }
  scrollHints();
}

// The dock's height under the programmer: drag its top edge (double-click:
// back to the default), remembered per tab - the buttons want room, the
// cues less
const DOCK_MIN = 140;
function dockHeight(mode, px) {
  const ws = document.querySelector("#work");
  if (!ws) return;
  const key = "haze.dockh." + mode;
  if (px === undefined) {
    try { px = +localStorage.getItem(key) || 0; } catch (e) { px = 0; }
  } else {
    try { if (px) localStorage.setItem(key, String(px)); else localStorage.removeItem(key); } catch (e) { /* private window */ }
  }
  if (px) ws.style.setProperty("--dock-h", Math.max(DOCK_MIN, Math.min(window.innerHeight * 0.75, px)) + "px");
  else ws.style.removeProperty("--dock-h");
}

function wireGrip() {
  const grip = $("#pb-grip");
  if (!grip) return;
  const pb = grip.parentElement;
  let y0 = 0, h0 = 0, on = false;
  grip.addEventListener("pointerdown", (e) => {
    e.preventDefault();
    on = true;
    y0 = e.clientY;
    h0 = pb.getBoundingClientRect().height;
    grip.setPointerCapture(e.pointerId);
    grip.classList.add("on");
  });
  grip.addEventListener("pointermove", (e) => {
    if (!on) return;
    dockHeight(document.body.dataset.bottom || "buttons", Math.round(h0 + (y0 - e.clientY)));
  });
  const end = () => { if (on) { on = false; grip.classList.remove("on"); window.dispatchEvent(new Event("resize")); } };
  grip.addEventListener("pointerup", end);
  grip.addEventListener("pointercancel", end);
  grip.addEventListener("dblclick", () => { dockHeight(document.body.dataset.bottom || "buttons", 0); window.dispatchEvent(new Event("resize")); });
}

function wireModes() {
  wireGrip();
  const modes = [...document.querySelectorAll("#pb-mode button")];
  const tools = [...document.querySelectorAll("#dock-bar .dock-tools")];
  const set = (mode) => {
    modes.forEach((b) => { const lit = b.dataset.mode === mode; b.classList.toggle("on", lit); b.setAttribute("aria-pressed", String(lit)); });
    // each tab's own tools, beside the tabs
    tools.forEach((t) => { t.hidden = t.dataset.for !== mode; });
    $("#pb-strip").hidden = mode !== "faders";
    $("#pb-pages").hidden = mode !== "faders" || ((state.snap && state.snap.playbacks) || []).length <= PER_PAGE;
    $("#qb").hidden = mode !== "buttons";
    $("#tl").hidden = mode !== "timeline";
    setTimelineVisible(mode === "timeline");
    document.body.dataset.bottom = mode;
    try { localStorage.setItem("haze.bottom", mode); } catch (e) { /* ignore */ }
    dockHeight(mode);
    renderCues();
    window.dispatchEvent(new Event("resize"));
  };
  modes.forEach((b) => b.addEventListener("click", () => set(b.dataset.mode)));
  let saved = "buttons";
  try { saved = localStorage.getItem("haze.bottom") || saved; } catch (e) { /* ignore */ }
  set(modes.some((b) => b.dataset.mode === saved) ? saved : "buttons");
}

/** Show one of the dock's tabs: buttons, faders (Cues), timeline or groups. */
export function setBottom(mode) {
  const b = document.querySelector(`#pb-mode button[data-mode="${mode}"]`);
  if (b) b.click();
}

// A playback's key (GO) and, from a controller on this device, its pads
// and fader.  (The desk's own MIDI input plays them in the engine.)
function wireBindings() {
  if (document.documentElement.dataset.window === "stage") return;
  const typing = (t) => t && (t.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(t.tagName));
  document.addEventListener("keydown", (e) => {
    if (!shortcutsOn()) return;                 // (off for now - shortcuts.js)
    if (e.ctrlKey || e.metaKey || e.altKey || e.repeat || typing(e.target) || document.querySelector(".modal-scrim")) return;
    const k = (e.key || "").toLowerCase();
    if (k.length !== 1) return;
    const pb = allPbs().find((p) => p.bind && p.bind.key === k);
    if (!pb) return;
    e.preventDefault();
    e.stopImmediatePropagation();
    setFocus(pb.n);
    run("cue_go", { playback: pb.n });
  }, true);
  const flashing = new Map();
  onNote((ev) => {
    for (const pb of allPbs()) {
      const b = pb.bind || {};
      if (b.go === ev.number && ev.on) run("cue_go", { playback: pb.n });
      if (b.flash === ev.number) {
        if (ev.on && !flashing.has(pb.n)) { const w = flashDown(pb.n); if (w) flashing.set(pb.n, w); }
        if (!ev.on && flashing.has(pb.n)) { flashUp(pb.n, flashing.get(pb.n)); flashing.delete(pb.n); }
      }
    }
  });
  const senders = new Map();                     // one per playback: two faders moved together both land
  onCC((ev) => {
    const pb = allPbs().find((p) => p.bind && p.bind.fader === ev.number);
    if (!pb) return;
    if (!senders.has(pb.n)) senders.set(pb.n, throttle((level) => run("playback_level", { playback: pb.n, level }, { silentError: true }), 60));
    senders.get(pb.n)(Math.round((ev.value * 100) / 127));
  });
}

// Release all: every running playback and every latched button.  It takes
// a half-second hold (the key fills while held) - a stray tap beside
// BLACKOUT can't drop the whole look.  From the keyboard it asks.
function wireRelease(btn) {
  // One stray tap mid-show must not drop everything, so a single tap only
  // says how: hold it (half a second) or tap it twice quickly - the second
  // tap releases at once (tapping it fast used to do nothing at all: it
  // only ever answered a hold, so it felt like it lagged).
  let timer = 0, held = false, byPointer = false, lastTap = -1e9;
  const fire = () => {
    clearTimeout(timer);
    btn.classList.remove("holding");
    lastTap = -1e9;
    run("playback_release_all", {}, { silentError: true });
    run("quick_release_all", {}, { silentError: true });
    // shown at once: nothing is running now
    releasedAt = performance.now();
    btn.disabled = true;
    $("#pb-relall-n").textContent = "";
    toast("Released everything that was running", "ok");
  };
  const cancel = () => { clearTimeout(timer); btn.classList.remove("holding"); };
  btn.addEventListener("pointerdown", (e) => {
    byPointer = true;
    if (btn.disabled || e.button !== 0) return;
    const now = performance.now();
    if (now - lastTap < 450) { held = true; fire(); return; }       // the second quick tap
    lastTap = now;
    held = false;
    btn.classList.add("holding");
    timer = setTimeout(() => { held = true; fire(); }, 500);
  });
  for (const ev of ["pointerup", "pointerleave", "pointercancel"]) btn.addEventListener(ev, cancel);
  btn.addEventListener("click", async () => {
    const pointer = byPointer;
    byPointer = false;
    if (held) { held = false; return; }
    if (pointer) { toast("Hold to release everything that is running, or tap twice quickly"); return; }
    if (await confirmBox("Release all", "Release every running cue list and every latched button?", { ok: "Release", danger: true })) fire();
  });
}

export function initPlaybacks() {
  wireModes();
  on("page", () => renderCues());
  // a cue list opened from elsewhere: it is the one in hand, its page in front
  on("cuelist", (n) => { pbPage = Math.ceil(n / PER_PAGE); render(); setFocus(n); const c = cards.get(n); if (c) c.card.scrollIntoView({ block: "nearest", inline: "nearest" }); });
  gm = vfader($("#gm-fader"), {
    min: 0, max: 100,
    onInput: throttle((v) => {
      $("#gm-num").textContent = v;
      $("#gm-num").classList.toggle("low", v < 100);
      if (state.snap) state.snap.master = v;
      if (state.lite) state.lite.master = v;
      run("master", { level: v }, { silentError: true });
    }, 60),
  });
  for (const id of ["#bo-btn", "#vis-bo"]) if ($(id)) pressNow($(id), pressBlackout);
  wireRelease($("#pb-relall"));
  // the rail on the left or the right of the screen (right-click it, or hold
  // a finger on it): kept on this computer
  const keep = (k, v) => { try { localStorage.setItem(k, v); } catch (e) { /* private window */ } };
  const read = (k) => { try { return localStorage.getItem(k); } catch (e) { return null; } };
  const rail = $("#rail");
  const setSide = (left) => { document.body.classList.toggle("rail-left", left); keep("haze.mastersSide", left ? "left" : ""); window.dispatchEvent(new Event("resize")); };
  setSide(read("haze.mastersSide") === "left");
  const sideMenu = (anchor) => menu(anchor, [
    { label: document.body.classList.contains("rail-left") ? "Master on the right of the screen" : "Master on the left of the screen",
      run: () => setSide(!document.body.classList.contains("rail-left")) },
  ]);
  rail.addEventListener("contextmenu", (e) => { if (e.target.closest(".vfader, button")) return; e.preventDefault(); sideMenu(rail.querySelector(".m-name")); });
  // Live: the group faders' strip under the dock - drag its top edge to make
  // it taller or shorter (nearly shut folds it away), double-click folds /
  // shows it.  Kept on this computer.
  const gdock = $("#grp-dock"), fold = $("#grp-fold-btn");
  const setFold = (folded) => {
    gdock.classList.toggle("folded", folded);
    fold.setAttribute("aria-expanded", String(!folded));
    keep("haze.grpFold", folded ? "1" : "");
    window.dispatchEvent(new Event("resize"));
  };
  const setHeight = (px) => {
    if (px) gdock.style.setProperty("--strip-h", `${Math.round(px)}px`); else gdock.style.removeProperty("--strip-h");
    keep("haze.grpH", px ? String(Math.round(px)) : "");
  };
  setFold(read("haze.grpFold") === "1");
  if (+read("haze.grpH")) gdock.style.setProperty("--strip-h", `${+read("haze.grpH")}px`);
  let drag = null;
  fold.addEventListener("pointerdown", (e) => {
    if (e.button !== 0) return;
    e.preventDefault();
    fold.setPointerCapture(e.pointerId);
    drag = { y: e.clientY, h: gdock.classList.contains("folded") ? 0 : gdock.getBoundingClientRect().height, moved: false };
    fold.classList.add("on");
  });
  fold.addEventListener("pointermove", (e) => {
    if (!drag) return;
    const dy = drag.y - e.clientY;
    if (Math.abs(dy) > 4) drag.moved = true;
    if (!drag.moved) return;
    const tall = Math.max(0, Math.min(window.innerHeight * 0.5, drag.h + dy));
    if (tall < 56) { if (!gdock.classList.contains("folded")) setFold(true); return; }
    if (gdock.classList.contains("folded")) setFold(false);
    setHeight(Math.max(104, tall));
  });
  const endDrag = () => { if (!drag) return; drag = null; fold.classList.remove("on"); window.dispatchEvent(new Event("resize")); };
  fold.addEventListener("pointerup", endDrag);
  fold.addEventListener("pointercancel", endDrag);
  fold.addEventListener("dblclick", () => { if (gdock.classList.contains("folded")) setFold(false); else { setHeight(0); setFold(true); } });
  fold.addEventListener("keydown", (e) => { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); setFold(!gdock.classList.contains("folded")); } });
  window.addEventListener("resize", scrollHints);
  on("page", () => requestAnimationFrame(scrollHints));
  // the page of buttons picked is in sight among its tabs
  on("qbpage", () => requestAnimationFrame(() => { const t = document.querySelector("#qb-pages .on"); if (t) t.scrollIntoView({ block: "nearest", inline: "nearest" }); scrollHints(); }));
  wireBindings();
  on("snapshot", () => { render(); wireSideways(); });
  on("lite", render);
}
