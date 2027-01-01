// Faders and speed knobs on a button page: their values, and the tile itself.

import { run } from "../core/actions.js";
import { state } from "../core/store.js";
import { $$, grab, h, throttle, toast } from "../core/ui.js";
import { groupColour } from "../play/groupcolour.js";
import { cueShots } from "../play/playbacks.js";
import { icon } from "./qbkinds.js";
import { slide } from "./qbslide.js";
import { groups, press, quick } from "./quickbuttons.js";

// ---------------------------------------------------------------- control tiles
// A fader, an XY pad, the tempo and a cue list live on the page as tiles:
// drawn once, their numbers kept current from the live feed.
const snapOrLite = (k) => (state.lite && state.lite[k] !== undefined ? state.lite[k] : state.snap && state.snap[k]);

function faderValue(c, b) {
  if (c.what === "lights") return ((quick().faders || {})[b && b.id]) ?? (c.mode === "speed" ? 50 : c.mode === "strobe" ? 31 : 0);
  if (c.what === "master") return snapOrLite("master") ?? 100;
  if (c.what === "speed") return Math.round(Math.min(100, (snapOrLite("speed_master") || 1) * 50));
  if (c.what === "playback") {
    const pb = ((state.snap && state.snap.playbacks) || []).find((x) => x.n === c.n);
    return pb ? pb.level : 0;
  }
  const g = groups().find((x) => x.n === c.n);
  return g ? (g.master ?? 100) : 100;
}

// where a fader's ↺ puts it: the operator's own default, else the natural one
// (speed 1x, the masters full, a brightness fader down)
export const faderHome = (c, b) => (b && b.default != null ? b.default
  : c.what === "speed" || c.mode === "speed" ? 50 : c.mode === "strobe" ? 31 : c.what === "lights" && (c.mode || "level") === "level" ? 0 : 100);

const faderText = (c, v) => c.what === "speed" || c.mode === "speed" ? `${Math.max(0.1, v / 50).toFixed(2).replace(/0$/, "")}×`
  : c.mode === "strobe" ? `${(1 + v * 0.29).toFixed(1).replace(/\.0$/, "")} Hz` : `${Math.round(v)}%`;

export function controlTile(b) {
  const el = h("div.qbtn.qctl.q" + b.kind, { dataset: { id: b.id } });
  const head = h("span.qline", b.icon ? icon(b.icon) : null, h("b", b.label));
  if (b.kind === "fader") {
    const c = b.control || { what: "master" };
    const v = faderValue(c, b);
    const out = h("output.qval", faderText(c, v));
    const send = throttle((x) => run("quick_fader", { id: b.id, level: x }, { silentError: true }), 60);
    let quiet = 0;                               // (the desk's own word is a moment behind the finger)
    const go = (x) => { out.textContent = faderText(c, x); quiet = performance.now() + 400; send(x); };
    // (a group's fader in the group's colour, as in the strip under the buttons)
    const gi = c.what === "group" ? groups().findIndex((g) => g.n === c.n) : -1;
    if (gi >= 0) el.style.setProperty("--k", groupColour(groups()[gi], gi));
    const fader = slide(el, { label: b.label, value: v, onInput: go, onHome: () => to(faderHome(c, b)) });
    const to = (x) => { fader.set(x); go(x); };
    el.fromDesk = (x) => { if (fader.busy() || performance.now() < quiet) return; fader.set(x); out.textContent = faderText(c, x); };
    // ↺ back to its default; ◉ makes where it is now the default
    const home = h("button.qmini", { title: `Back to ${faderText(c, faderHome(c, b))} (its default) - twice quickly on the fader does it too`,
      onclick: (e) => { e.stopPropagation(); to(faderHome(c, b)); } }, "↺");
    const pin = h("button.qmini", { title: "Make where it is now its default",
      onclick: async (e) => {
        e.stopPropagation();
        const x = fader.get();
        const r = await run("quick_set", { page: b.page, slot: b.slot, button: { ...b, default: x } }, { silentError: true });
        if (r && r.ok !== false) toast(`${b.label}: ↺ now goes back to ${faderText(c, x)}`, "ok");
      } }, "◉");
    // the name on the value's line: a one-row tile has room for two lines, not three
    el.append(h("span.qfader-top", h("b.qfader-name", { title: b.label }, b.label), out, h("span.qminis", home, pin)), fader.el);
    void head;
  } else if (b.kind === "xy") {
    const dot = h("i.qxy-dot");
    const pad = h("div.qxy", h("i.qxy-x"), h("i.qxy-y"), dot);
    const send = throttle((pan, tilt) => run("quick_xy", { id: b.id, pan, tilt }, { silentError: true }), 70);
    let down = null;                             // the finger on the pad
    const at = (e) => {
      const r = pad.getBoundingClientRect();
      const x = Math.max(0, Math.min(1, (e.clientX - r.left) / r.width)), y = Math.max(0, Math.min(1, (e.clientY - r.top) / r.height));
      pad.style.setProperty("--x", x);
      pad.style.setProperty("--y", y);
      send(Math.round(x * 255), Math.round((1 - y) * 255));
    };
    pad.addEventListener("pointerdown", (e) => { if (down !== null) return; down = e.pointerId; grab(pad, e.pointerId); at(e); });
    pad.addEventListener("pointermove", (e) => { if (down === e.pointerId) at(e); });
    for (const ev of ["pointerup", "pointercancel", "lostpointercapture"]) pad.addEventListener(ev, (e) => { if (down === e.pointerId) down = null; });
    el.append(head, pad);
  } else if (b.kind === "tempo") {
    el.append(head, h("output.qval.qbpm", "–"), h("small.qsub", "tap on the beat"));
    el.addEventListener("pointerdown", (e) => { e.preventDefault(); el.classList.add("down"); press(b, true); setTimeout(() => el.classList.remove("down"), 90); });
  } else if (b.kind === "cuelist") {
    const back = h("button.chip.qback", { title: "Back a cue", onclick: (e) => { e.stopPropagation(); run("cue_back", { playback: b.playback }); } }, "◀");
    // what is on and what GO brings, as pictures; a low one says it in words
    const shots = cueShots(b.playback);
    el.shots = shots;
    el.append(h("div.qcl-shots.pbm-shots", shots.el), head, h("output.qval.qcue", "–"), h("small.qsub.qnext", ""), back);
    el.addEventListener("pointerdown", (e) => {
      if (e.target.closest(".qback")) return;
      e.preventDefault(); el.classList.add("down"); press(b, true); setTimeout(() => el.classList.remove("down"), 120);
    });
  }
  return el;
}

export function updateControls() {
  for (const el of $$("#qb-grid .qctl")) {
    const b = quick().buttons.find((x) => x.id === el.dataset.id);
    if (!b) continue;
    if (b.kind === "fader") {
      const c = b.control || { what: "master" }, v = faderValue(c, b);
      if (el.fromDesk) { el.fromDesk(v); continue; }
      // (being set up it is only a picture of itself)
      el.querySelector(".qslide").style.setProperty("--v", v / 100);
      el.querySelector(".qval").textContent = faderText(c, v);
    } else if (b.kind === "tempo") {
      const t = snapOrLite("tempo") || {};
      el.querySelector(".qbpm").textContent = t.bpm ? `${t.bpm.toFixed(t.bpm % 1 ? 1 : 0)} BPM` : "–";
    } else if (b.kind === "cuelist") {
      const pb = ((state.snap && state.snap.playbacks) || []).find((x) => x.n === b.playback) || { stack: [] };
      const cur = pb.index >= 0 ? pb.stack[pb.index] : null, nxt = pb.stack[(pb.index ?? -1) + 1];
      if (el.shots && pb.stack.length) el.shots.set(pb);
      el.classList.toggle("active", !!pb.active);
      el.querySelector(".qcue").textContent = cur && pb.active ? `${cur.n} · ${cur.name}` : pb.stack.length ? "ready" : "no cues";
      el.querySelector(".qnext").textContent = nxt ? `next: ${nxt.n} · ${nxt.name}` : pb.stack.length ? "last cue" : "";
    }
  }
}
