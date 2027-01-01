// Several things in a row (app/engine/several.py): the list of steps a
// button plays, and what a cue does beside its own look - press a button,
// GO a cue list, put on a look, wait two seconds, type a command.  One
// editor for both: a line of numbered steps, each with its picture and its
// own few controls, in the order they happen; a wait stands on the line
// between them.
import { state } from "../core/store.js";
import { h } from "../core/ui.js";
import { icon } from "../core/icons.js";
import { rigThumb } from "../rig/rigthumb.js";

const snap = (k) => (state.snap && state.snap[k]) || [];
const buttons = () => ((state.snap && state.snap.quick) || {}).buttons || [];
const pageName = (p) => ((((state.snap && state.snap.quick) || {}).names || {})[p] || `Page ${p}`);
const lists = () => snap("playbacks").filter((p) => (p.stack || []).length);
const listName = (n) => { const p = snap("playbacks").find((x) => x.n === +n) || {}; return p.name || ((p.stack || []).length === 1 && p.stack[0].name) || `Cue list ${n || 1}`; };   // (as cuedialogs.js names them)
const buttonOf = (id) => buttons().find((b) => b.id === id);
// a button that stays on: the step says whether it goes on or off
const stays = (b) => b && ["latch", "hold"].includes(b.mode) && !["page", "folder", "label", "go", "release", "preset", "several", "arm", "fxkill", "estop", "tempo", "cuelist"].includes(b.kind);

// what can be added: [action, name, what it is, its icon, what it starts with]
const CAN = [
  ["quick_press", "Press a button", "one of yours: on, off or once", "button", () => { const b = buttons().find((x) => !["label", "page", "folder", "fader", "xy"].includes(x.kind)); return { id: b ? b.id : "", ...(stays(b) ? { to: "on" } : {}) }; }],
  ["cue_go", "Play a cue", "the next one, or one you choose", "cues", () => ({ playback: (lists()[0] || { n: 1 }).n })],
  ["include_preset", "Put on a look", "one of your saved looks", "eye", () => ({ preset: (snap("presets")[0] || {}).n || "" })],
  ["wait", "Wait", "before the next thing", "delay", () => ({ s: 2 })],
  ["master", "Set the master", "everything brighter or darker", "up", () => ({ level: 100 })],
  ["tempo_set", "Set the tempo", "for chases and movements", "music", () => ({ bpm: Math.round(((state.snap && state.snap.tempo) || {}).bpm || 120) })],
  ["playback_release", "Let a cue list go", "its lights go back", "back", () => ({ playback: (lists()[0] || { n: 1 }).n })],
  ["quick_release_all", "Turn off every button", "all that are on", "none", () => ({})],
  ["timeline_play", "Play the timeline", "from where it stands", "play", () => ({})],
  ["timeline_pause", "Pause the timeline", "it stays where it is", "pause", () => ({})],
  ["timeline_seek", "Move the timeline", "to a moment in the song", "caretr", () => ({ t: 0 })],
  ["step_fx_run", "Start a step effect", "one of yours", "bolt", () => ({ id: (snap("step_fx")[0] || {}).id || "" })],
  ["autopilot", "Autopilot", "on or off", "headphones", () => ({ state: true })],
  ["osc_send", "Tell another program", "QLab, Resolume… over OSC", "send", () => ({ address: "" })],
  ["command", "Type a command", "1-4 red   ·   all at 50", "enter", () => ({ text: "" })],
];
const canOf = (a) => CAN.find((c) => c[0] === a.action) || [a.action, a.action, "", "bolt"];
// (only what this show has: no step effect to start, no offer to start one)
const offered = () => CAN.filter(([k]) => (k !== "step_fx_run" || snap("step_fx").length) && (k !== "include_preset" || snap("presets").length)
  && (!["cue_go", "playback_release"].includes(k) || lists().length) && (k !== "quick_press" || buttons().length));

/** A step in a few words ("Strobe hit on", "wait 2 s"). */
export function stepSays(a) {
  const x = a.args || {};
  switch (a.action) {
    case "quick_press": { const b = buttonOf(x.id); return b ? `${b.label}${x.to ? ` ${x.to}` : ""}` : "a button that is gone"; }
    case "cue_go": return x.cue ? `cue ${x.cue} of ${listName(x.playback)}` : `the next cue of ${listName(x.playback)}`;
    case "playback_release": return `let ${listName(x.playback)} go`;
    case "include_preset": return (snap("presets").find((p) => p.n === +x.preset) || {}).name || "a look that is gone";
    case "wait": return `wait ${x.s} s`;
    case "master": return `master ${x.level ?? 100}%`;
    case "tempo_set": return `${x.bpm} BPM`;
    case "timeline_seek": return `timeline to ${x.t || 0} s`;
    case "autopilot": return `autopilot ${x.state === false ? "off" : "on"}`;
    case "osc_send": return `send ${x.address || "OSC"}`;
    case "command": return x.text || "a command";
    default: return canOf(a)[1].toLowerCase();
  }
}

// a list to choose from, in groups; keeps a value that is no longer there
function pick(groups, value, set, label) {
  const box = h("select.select", { "aria-label": label });
  let hit = false;
  for (const [name, opts] of groups) {
    if (!opts.length) continue;
    const to = name ? h("optgroup", { label: name }) : box;
    for (const [v, text] of opts) {
      const o = h("option", { value: String(v) }, text);
      if (String(v) === String(value ?? "")) { o.selected = true; hit = true; }
      to.append(o);
    }
    if (name) box.append(to);
  }
  if (!hit) box.prepend(h("option", { value: String(value ?? ""), selected: true }, "Pick one…"));
  box.addEventListener("change", () => set(box.value));
  return box;
}
const number = (value, set, { min = 0, max = 999, step = 1, unit = "", label }) => {
  const el = h("input", { type: "number", min, max, step, value, "aria-label": label });
  el.addEventListener("input", () => { if (el.value !== "") set(Math.max(min, Math.min(max, +el.value))); });
  return h("label.st-num", el, unit ? h("span", unit) : null);
};
const words = (value, set, { label, placeholder, wide = true }) => {
  const el = h("input" + (wide ? ".st-words" : ""), { type: "text", value: value ?? "", placeholder, "aria-label": label, spellcheck: "false" });
  el.addEventListener("input", () => set(el.value));
  return el;
};
const two = (options, value, set) => h("div.seg", { role: "radiogroup" }, ...options.map(([v, l]) =>
  h("button" + (v === value ? ".on" : ""), { type: "button", role: "radio", "aria-checked": String(v === value), onclick: () => set(v) }, l)));

function controls(a, redraw, self) {
  const x = a.args, put = (k) => (v) => { x[k] = v; }, again = (k, f = (v) => v) => (v) => { x[k] = f(v); redraw(); };
  switch (a.action) {
    case "quick_press": {
      const pages = [...new Set(buttons().map((b) => b.page))].sort((p, q) => p - q);
      const b = buttonOf(x.id);
      return [pick(pages.map((p) => [pageName(p), buttons().filter((y) => y.page === p && y.id !== self && !["label", "page", "folder", "fader", "xy"].includes(y.kind)).map((y) => [y.id, y.label])]),
        x.id, (v) => { x.id = v; const to = buttonOf(v); if (stays(to)) x.to = x.to || "on"; else delete x.to; redraw(); }, "Which button"),
      stays(b) ? two([["on", "On"], ["off", "Off"]], x.to || "on", again("to")) : null];
    }
    case "cue_go": {
      const pb = snap("playbacks").find((p) => p.n === +(x.playback || 1)) || {};
      return [pick([[null, lists().map((p) => [p.n, listName(p.n)])]], x.playback || 1, (v) => { x.playback = +v; delete x.cue; redraw(); }, "Which cue list"),
        pick([[null, [["", "The next cue"]]], ["Or this one", (pb.stack || []).map((c) => [c.n, `${c.n}  ${c.name || ""}`])]], x.cue || "",
          (v) => { if (v) x.cue = +v; else delete x.cue; redraw(); }, "Which cue")];
    }
    case "playback_release": return [pick([[null, lists().map((p) => [p.n, listName(p.n)])]], x.playback || 1, again("playback", Number), "Which cue list")];
    case "include_preset": return [pick([[null, snap("presets").map((p) => [p.n, p.name])]], x.preset, again("preset", Number), "Which look")];
    case "master": return [number(x.level ?? 100, put("level"), { max: 100, unit: "%", label: "The master" })];
    case "tempo_set": return [number(x.bpm ?? 120, put("bpm"), { min: 20, max: 300, unit: "BPM", label: "The tempo" })];
    case "timeline_seek": return [number(x.t ?? 0, put("t"), { max: 36000, step: 0.1, unit: "s", label: "Seconds from the start" })];
    case "step_fx_run": return [pick([[null, snap("step_fx").map((f) => [f.id, f.name])]], x.id, again("id"), "Which step effect")];
    case "autopilot": return [two([[true, "On"], [false, "Off"]], x.state !== false, again("state"))];
    case "osc_send": return [words(x.address, (v) => { x.address = v.trim(); }, { label: "The address", placeholder: "/cue/5/start" }),
      words(x.value, (v) => { if (v.trim() === "") delete x.value; else x.value = Number.isNaN(+v) ? v : +v; }, { label: "What to send with it", placeholder: "a value, if any", wide: false })];
    case "command": return [words(x.text, put("text"), { label: "The command", placeholder: "1-4 red" })];
    default: return [];
  }
}
// the picture beside a step that shows on the lights
const pictureOf = (a) => {
  const x = a.args;
  if (a.action === "quick_press" && x.to !== "off") { const b = buttonOf(x.id); return b && !["estop", "fxkill", "tempo", "cuelist", "arm", "release", "blackout", "sfx", "fog", "laser", "kill"].includes(b.kind) ? { button: b.id } : null; }
  if (a.action === "include_preset") return snap("presets").some((p) => p.n === +x.preset) ? { look: +x.preset } : null;
  if (a.action === "cue_go" && x.cue) return { cue: x.cue, playback: x.playback || 1 };
  return null;
};

/** The editor of `list` (changed in place).  `self`: the button it is on
 *  (it can't press itself); `max`: the most steps. */
export function stepEditor(list, { self = "", max = 24, onchange = () => {} } = {}) {
  const box = h("div.steps");
  let adding = !list.length, from = -1;
  const move = (i, to) => { if (to >= 0 && to < list.length && to !== i) { list.splice(to, 0, ...list.splice(i, 1)); draw(); } };
  const draw = () => {
    onchange();
    let n = 0;
    const rows = list.map((a, i) => {
      a.args = a.args || {};
      const def = canOf(a), wait = a.action === "wait", pic = pictureOf(a);
      const gone = (a.action === "quick_press" && !buttonOf(a.args.id)) || (a.action === "include_preset" && !snap("presets").some((p) => p.n === +a.args.preset));
      const grip = h("button.st-grip", { type: "button", draggable: "true", title: "Drag to move it - or the up and down keys", "aria-label": `Move step ${i + 1}: ${stepSays(a)}` }, wait ? icon("delay") : String(++n));
      grip.addEventListener("keydown", (e) => {
        const d = { ArrowUp: -1, ArrowDown: 1 }[e.key];
        if (!d) return;
        e.preventDefault(); e.stopPropagation();
        move(i, i + d);
        const g = box.querySelectorAll(".st-grip")[Math.max(0, Math.min(list.length - 1, i + d))];
        if (g) g.focus();
      });
      const el = h("div.st-row" + (wait ? ".wait" : "") + (gone ? ".gone" : ""), { role: "listitem" }, grip,
        pic ? h("span.st-pic", rigThumb(pic)) : wait ? null : h("span.st-pic.st-ic", icon(def[3])),
        wait ? h("span.st-say", "Then wait") : h("span.st-say", def[1]),
        h("div.st-ctl", ...(wait ? [number(a.args.s ?? 1, (v) => { a.args.s = v; onchange(); }, { min: 0.1, max: 600, step: 0.5, unit: "s", label: "Seconds to wait" })] : controls(a, draw, self))),
        h("button.icon-x", { type: "button", title: "Take it out", "aria-label": `Take out ${stepSays(a)}`, onclick: () => { list.splice(i, 1); adding = !list.length; draw(); } }, "×"));
      grip.addEventListener("dragstart", (e) => { from = i; e.dataTransfer.setData("text/plain", String(i)); e.dataTransfer.setDragImage(el, 12, 12); el.classList.add("dragging"); });
      grip.addEventListener("dragend", () => { from = -1; el.classList.remove("dragging"); });
      el.addEventListener("dragover", (e) => { if (from < 0) return; e.preventDefault(); el.classList.toggle("before", from > i); el.classList.toggle("after", from < i); });
      el.addEventListener("dragleave", () => el.classList.remove("before", "after"));
      el.addEventListener("drop", (e) => { if (from < 0) return; e.preventDefault(); const f = from; from = -1; move(f, i); draw(); });
      return el;
    });
    const add = adding && list.length < max
      ? h("div.st-adds", h("div.st-add-head", h("b", list.length ? "What happens next?" : "What happens first?"),
        list.length ? h("button.link", { type: "button", onclick: () => { adding = false; draw(); } }, "Nothing more") : null),
      h("div.st-add-list", ...offered().map(([k, name, what, ic, start]) => h("button.st-can", { type: "button", onclick: () => {
        list.push({ action: k, args: start() });
        adding = k === "wait";                  // (a wait is for something: what is asked for next)
        draw();
        const last = box.querySelectorAll(".st-row")[list.length - 1];
        const field = last && last.querySelector(".st-ctl select, .st-ctl input");
        if (field && !adding) field.focus();
      } }, icon(ic), h("b", name), h("small", what)))))
      : list.length < max ? h("button.btn.st-more", { type: "button", onclick: () => { adding = true; draw(); const c = box.querySelector(".st-can"); if (c) c.focus(); } }, icon("plus"), "Add another") : null;
    box.replaceChildren(...(rows.length ? [h("div.st-list", { role: "list" }, ...rows)] : []), ...(add ? [add] : []));
  };
  draw();
  return box;
}

/** What is not filled in yet, in words ("" = all there). */
export function stepsMissing(list) {
  if (!list.length) return "Add at least one thing for it to do";
  const i = list.findIndex((a) => (a.action === "quick_press" && !buttonOf(a.args.id)) || (a.action === "include_preset" && !a.args.preset)
    || (a.action === "command" && !String(a.args.text || "").trim()) || (a.action === "osc_send" && !String(a.args.address || "").startsWith("/")));
  if (i < 0) return list.every((a) => a.action === "wait") ? "It only waits: add something to do" : "";
  const a = list[i];
  return { quick_press: "Pick the button it presses", include_preset: "Pick the look it puts on", command: "Type the command, or take that step out",
    osc_send: "The address starts with a slash, like /cue/5/start" }[a.action];
}
