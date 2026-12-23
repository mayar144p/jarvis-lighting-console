// Run by the clock: the desk does things at set times of day by itself (the
// house look at 18:00, the autopilot from 23:00, blackout at 03:00) - for a
// bar or a venue with nobody at the desk.  The engine keeps it with the show
// (app/engine_clock.py); this is its list and its form.
import { run } from "./actions.js";
import { state, on } from "./store.js";
import { h, modal, toast } from "./ui.js";

const DAYS = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"];
const sched = () => (state.snap && state.snap.schedule) || { on: true, entries: [], does: {} };

export function openSchedule() {
  const list = h("div.sched-list");
  const head = h("div.sched-head");
  const form = entryForm();
  const draw = () => {
    const s = sched();
    head.replaceChildren(
      h("label.check", h("input", { type: "checkbox", checked: s.on, onchange: (e) => run("schedule", { on: e.target.checked }, { toast: true }) }),
        " The desk follows the clock"),
      h("span.muted.small", s.on && s.next ? `Next: ${when(s.next.at)} - ${s.next.text.replace(/^\d\d:\d\d /, "")}` : s.on ? "Nothing to do yet." : "Off: nothing runs by itself."),
      s.last ? h("span.small" + (s.last.ok ? ".muted" : ".warn"), `Last: ${s.last.text}${s.last.ok ? "" : " - didn't work: " + s.last.error}`) : null);
    list.replaceChildren(...(s.entries.length ? s.entries.map((e) => h("div.sched-row" + (e.on === false ? ".off" : ""),
      h("b.sched-time", e.time),
      h("span.grow", e.text.replace(/^\d\d:\d\d /, "")),
      h("button.btn.small", { title: "Do it now, to try it", onclick: () => run("schedule", { run_now: e.id }, { toast: true }) }, "Try"),
      h("button.btn.small", { onclick: () => run("schedule", { update: { id: e.id, on: e.on === false } }) }, e.on === false ? "Turn on" : "Pause"),
      h("button.btn.small.danger", { "aria-label": `Remove ${e.text}`, onclick: () => run("schedule", { remove: e.id }) }, "×")))
      : [h("p.muted.small", "Nothing yet. E.g. 18:00 every day: GO the house look · 23:00 Fri, Sat: autopilot on · 03:00: blackout.")]));
  };
  draw();
  const off = on("snapshot", draw);
  modal({
    title: "Run by the clock", wide: true, onClose: off,
    body: h("div.sched", head, list, h("h3", "Add a time"), form,
      h("p.muted.small", "This computer's clock. It plays what the show has (cues, buttons, the autopilot) and never goes live by itself: "
        + "leave the output Live. If the desk starts in the evening, the last thing that would have run today runs once.")),
  });
}

function entryForm() {
  const s = sched();
  const time = h("input", { type: "time", value: "22:00", required: true });
  const days = new Set([0, 1, 2, 3, 4, 5, 6]);
  const dayBox = h("div.chip-row");
  const drawDays = () => dayBox.replaceChildren(...DAYS.map((d, i) => h("button.chip" + (days.has(i) ? ".on" : ""), { type: "button",
    onclick: () => { if (days.has(i)) days.delete(i); else days.add(i); drawDays(); } }, d)),
  h("button.linkish.small", { type: "button", onclick: () => { days.clear(); [0, 1, 2, 3, 4, 5, 6].forEach((d) => days.add(d)); drawDays(); } }, "every day"),
  h("button.linkish.small", { type: "button", onclick: () => { days.clear(); [4, 5].forEach((d) => days.add(d)); drawDays(); } }, "Fri, Sat"));
  drawDays();
  const does = s.does && Object.keys(s.does).length ? s.does : { cue: "GO a cue", button: "Press a button", autopilot_on: "Autopilot on", autopilot_off: "Autopilot off",
    master: "Master to a level", blackout: "Blackout", blackout_off: "Blackout off", release: "Release everything" };
  const what = h("select.select", ...Object.entries(does).map(([k, label]) => h("option", { value: k }, label)));
  const extra = h("span.sched-extra");
  let pick = {};
  const drawExtra = () => {
    pick = {};
    const pbs = (state.snap && state.snap.playbacks) || [];
    if (what.value === "cue" || what.value === "autopilot_on") {
      const cues = pbs.flatMap((p) => (what.value === "cue" ? (p.stack || []).map((c) => [`${p.n}:${c.n}`, `List ${p.n} cue ${c.n}${c.name ? " · " + c.name : ""}`])
        : [[`${p.n}:1`, `${p.name || "Cue list " + p.n} · ${(p.stack || []).length} cues`]]));
      const sel = h("select.select", ...(cues.length ? cues : [["", "no cues yet: record some first"]]).map(([v, l]) => h("option", { value: v }, l)));
      const set = () => { const [p, c] = sel.value.split(":").map(Number); pick = { playback: p || 1, cue: c || 1 }; };
      sel.addEventListener("change", set);
      set();
      extra.replaceChildren(sel);
    } else if (what.value === "button") {
      const btns = (((state.snap && state.snap.quick) || {}).buttons || []).filter((b) => b.label);
      const sel = h("select.select", ...(btns.length ? btns.map((b) => [b.id, b.label]) : [["", "no buttons yet"]]).map(([v, l]) => h("option", { value: v }, l)));
      const set = () => { pick = { button: sel.value }; };
      sel.addEventListener("change", set);
      set();
      extra.replaceChildren(sel);
    } else if (what.value === "master") {
      const lvl = h("input", { type: "number", min: 0, max: 100, value: 60, style: { width: "5em" } });
      const set = () => { pick = { level: +lvl.value }; };
      lvl.addEventListener("input", set);
      set();
      extra.replaceChildren(lvl, h("span.muted.small", " %"));
    } else {
      extra.replaceChildren();
    }
  };
  what.addEventListener("change", drawExtra);
  drawExtra();
  const name = h("input", { type: "text", maxlength: 40, placeholder: "a name (optional), e.g. Doors open" });
  const add = h("button.btn.primary", { type: "button", onclick: async () => {
    if (!time.value) { toast("Pick a time", "bad"); return; }
    const r = await run("schedule", { add: { time: time.value, days: [...days].sort(), do: what.value, name: name.value.trim(), ...pick } }, { toast: true });
    if (r && r.ok !== false) name.value = "";
  } }, "Add");
  return h("div.sched-form", h("div.row-btns", time, what, extra), dayBox, h("div.row-btns", name, add));
}

function when(iso) {
  const d = new Date(iso);
  const today = new Date();
  const same = d.toDateString() === today.toDateString();
  const tomorrow = new Date(today.getTime() + 864e5).toDateString() === d.toDateString();
  const hm = iso.slice(11, 16);
  return same ? `today ${hm}` : tomorrow ? `tomorrow ${hm}` : `${DAYS[(d.getDay() + 6) % 7]} ${hm}`;
}
