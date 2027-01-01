// Cues under the programmer (Program -> Also show -> Cues): one slim row, so
// a cue can be played and the next one recorded without leaving the
// programmer.  The list in hand by name, its cues as pictures in a row (the
// one that is on lit, the one GO brings marked; a tap goes to it), and Back,
// Stop and GO.  Faders, Flash, loops and times are on the Cues page.
import { run } from "../core/actions.js";
import { h, menu, pressNow } from "../core/ui.js";
import { icon } from "../core/icons.js";
import { rigThumb } from "../rig/rigthumb.js";

const label = (c) => c.name || `Cue ${c.n}`;
let key = "", bar = null, says = null;

/** Draw it for the list `pb`.  `lists`: the ones that hold cues; `name(pb)`;
 *  `pick(n)`: another list; `record(event, n)`: the programmer as its next cue. */
export function drawCueStrip(box, { pb, lists, name, pick, record, open }) {
  const stack = pb.stack || [], cur = pb.index, f = pb.follow || {};
  const nextAt = stack[cur + 1] ? cur + 1 : f.loop && stack.length ? 0 : -1, next = stack[nextAt];
  const k = JSON.stringify([pb.n, cur, !!pb.active, nextAt, stack.map((c) => [c.n, c.name, c.note]), lists.map((x) => [x.n, name(x), !!x.active])]);
  if (k !== key || !box.firstChild) {
    key = k;
    const had = box.querySelector(".cs-cues"), left = had && had.dataset.pb === String(pb.n) ? had.scrollLeft : 0;
    bar = h("i.cs-time"); says = h("small");
    const list = h("button.cs-list", { type: "button", "aria-haspopup": "menu", title: "Which cue list", onclick: (e) => menu(e.currentTarget, [
      ...lists.map((x) => ({ label: `${x.n}  ${name(x)}`, icon: rigThumb({ cue: x.stack[0].n, playback: x.n }), hint: x.active ? "running" : `${x.stack.length} cue${x.stack.length === 1 ? "" : "s"}`, run: () => pick(x.n) })),
      "-", { icon: "cues", label: "Open the Cues page", hint: "faders, times, loops", run: open }]) },
    h("small", `List ${pb.n}`), h("b", name(pb)), icon("caret"));
    const cues = h("ol.cs-cues", { "aria-label": `The cues of ${name(pb)}`, dataset: { pb: pb.n } }, ...stack.map((c, i) => h("li" + (i === cur ? pb.active ? ".on" : ".was" : i === nextAt ? ".next" : ""),
      h("button", { type: "button", title: `Go to ${label(c)}${c.note ? `\n${c.note}` : ""}`, dataset: { peek: JSON.stringify({ cue: c.n, playback: pb.n }) }, onclick: () => run("cue_go", { playback: pb.n, cue: i + 1 }) },
        rigThumb({ cue: c.n, playback: pb.n }), h("span", h("i", String(i + 1)), label(c), c.note ? icon("note") : null), i === cur ? bar : null))),
    h("li.cs-add", h("button", { type: "button", title: "Record this look as the next cue of this list (Shift+click: straight away, no questions)", onclick: (e) => record(e, pb.n) }, h("b", "+"), h("span", "Record a cue"))));
    box.replaceChildren(list, cues, h("div.cs-keys",
      pressNow(h("button", { type: "button", title: "Back one cue", "aria-label": "Back one cue" }, icon("back")), () => run("cue_back", { playback: pb.n })),
      h("button", { type: "button", title: "Stop: release this cue list", "aria-label": "Stop", disabled: !pb.active, onclick: () => run("playback_release", { playback: pb.n }) }, icon("stop")),
      pressNow(h("button.go", { type: "button", title: next ? `GO: ${label(next)}` : "GO: the end of the list" }, h("b", "GO"), says), () => run("cue_go", { playback: pb.n }))));
    // the cue that is on stays in view, the ones after it beside it
    cues.scrollLeft = left;
    const on = cues.querySelector(".on, .was") || cues.querySelector(".next");
    if (on) { const a = on.offsetLeft - cues.offsetLeft, w = on.offsetWidth; if (a < cues.scrollLeft || a + w * 2 > cues.scrollLeft + cues.clientWidth) cues.scrollLeft = Math.max(0, a - w * 0.5); }
  }
  const fade = pb.fading;
  bar.style.width = fade ? `${Math.max(0, Math.min(1, fade[0] / fade[1])) * 100}%` : "0";
  const t = fade ? `fading ${Math.max(0, fade[1] - fade[0]).toFixed(1)} s` : pb.active && f.on && f.in > 0 ? `by itself in ${Math.round(f.in)} s` : next ? next.note || label(next) : "the last cue";
  if (says.textContent !== t) says.textContent = t;
}
