// Run by the clock: the desk does things at set times of day by itself (the
// house look at 18:00, the autopilot from 23:00, blackout at 03:00) - for a
// bar or a venue with nobody at the desk.  The engine keeps it with the show
// (app/engine/clock.py); this is its part of the page Runs by itself.
import { run } from "../core/actions.js";
import { state } from "../core/store.js";
import { h, menu, toast } from "../core/ui.js";
import { openAuto } from "./runsby.js";
import { listName } from "./cuedialogs.js";

const DAYS = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"];
const sched = () => (state.snap && state.snap.schedule) || { on: true, entries: [], does: {} };

export const openSchedule = () => openAuto("clock");

/** What the clock does next: the big line and the small one. */
export function nextText() {
  const s = sched();
  return s.next ? [`${cap(when(s.next.at))}: ${s.next.what}`, s.last ? `last: ${s.last.text}${s.last.ok ? "" : " - didn't work: " + s.last.error}` : ""] : ["Nothing to do yet", ""];
}

const cap = (t) => t[0].toUpperCase() + t.slice(1);

// The night on a line, noon to noon: every time on it, and now.
const share = (hm) => { const [a, b] = hm.split(":").map(Number); return ((((a - 12) * 60 + b) + 1440) % 1440) / 1440; };
const night = (s) => [...s.entries].sort((a, b) => share(a.time) - share(b.time));   // (as the night goes)
function nightLine(s) {
  const now = new Date();
  const pct = (x) => `${(100 * x).toFixed(2)}%`;
  let last = -1;
  const marks = night(s).map((e) => {
    const x = share(e.time), room = x - last > 0.09;
    if (room) last = x;
    return h("i.sched-mark" + (e.on === false ? ".off" : "") + (s.next && s.next.id === e.id ? ".next" : ""), { style: { left: pct(x) }, title: e.text }, room ? h("span", e.time) : null);
  });
  return h("div.sched-line", { role: "img", "aria-label": "The night, noon to noon" },
    ...[["12:00", 0], ["18:00", 0.25], ["00:00", 0.5], ["06:00", 0.75]].map(([t, x]) => h("em", { style: { left: pct(x) } }, t)),
    h("b.sched-now", { style: { left: pct(share(`${now.getHours()}:${now.getMinutes()}`)) }, title: "Now" }), ...marks);
}

/** The clock's part of the page Runs by itself. */
export function clockCard() {
  const box = h("input", { type: "checkbox", role: "switch", onchange: () => run("schedule", { on: box.checked }, { toast: true }) });
  const line = h("div"), list = h("div.sched-list"), form = h("div.sched-add", { hidden: true });
  const add = h("button.btn", { type: "button", "aria-expanded": "false", onclick: () => open(form.hidden) }, "Add a time…");
  const open = (yes) => { form.hidden = !yes; add.setAttribute("aria-expanded", String(yes)); if (yes) form.replaceChildren(entryForm(() => open(false))); };
  const el = h("section.ra-card", { id: "ra-clock", "aria-label": "By the clock" },
    h("header", h("h3", "By the clock"), h("label.check", box, h("span", "On")), h("span.grow"), add),
    h("p.ra-what", { title: "This computer's clock. If the desk starts in the evening, the last thing that would have run today runs once." },
      "The desk does something at a set time. It never goes live by itself: leave the output Live."),
    line, form, list);
  let key = "";
  const draw = () => {
    const s = sched();
    const k = JSON.stringify([s.on, s.entries, s.next, new Date().getHours(), Math.floor(new Date().getMinutes() / 5)]);
    if (k === key) return;
    key = k;
    box.checked = s.on !== false;
    el.classList.toggle("is-off", s.on === false);
    line.replaceChildren(nightLine(s));
    list.replaceChildren(...(s.entries.length ? night(s).map((e) => h("div.sched-row" + (e.on === false ? ".off" : ""),
      h("b.sched-time", e.time),
      h("span.grow", cap(e.what), h("small", e.when)),
      s.next && s.next.id === e.id ? h("span.su-tag", "Next") : null,
      h("button.btn.ghost.icon", { type: "button", "aria-label": `${e.text}: more`, "aria-haspopup": "menu", onclick: (ev) => menu(ev.currentTarget, [
        { icon: "play", label: "Do it now", hint: "to try it", run: () => run("schedule", { run_now: e.id }, { toast: true }) },
        { icon: e.on === false ? "itself" : "pause", label: e.on === false ? "Turn it on" : "Skip it for now", run: () => run("schedule", { update: { id: e.id, on: e.on === false } }) },
        "-",
        { icon: "bin", label: "Remove", danger: true, run: () => run("schedule", { remove: e.id }) },
      ]) }, "⋯")))
      : [h("p.muted", "Nothing yet. For example: 18:00 the house look, 23:00 the autopilot, 03:00 blackout.")]));
  };
  return { el, draw };
}

function entryForm(done) {
  const s = sched();
  const time = h("input", { type: "time", value: "22:00", required: true, "aria-label": "At what time" });
  const days = new Set([0, 1, 2, 3, 4, 5, 6]);
  const dayBox = h("div.chip-row");
  const drawDays = () => dayBox.replaceChildren(...DAYS.map((d, i) => h("button.chip" + (days.has(i) ? ".on" : ""), { type: "button",
    onclick: () => { if (days.has(i)) days.delete(i); else days.add(i); drawDays(); } }, d)),
  h("button.btn.small.sched-all", { type: "button", onclick: () => { days.clear(); [0, 1, 2, 3, 4, 5, 6].forEach((d) => days.add(d)); drawDays(); } }, "Every day"),
  h("button.btn.small", { type: "button", onclick: () => { days.clear(); [4, 5].forEach((d) => days.add(d)); drawDays(); } }, "Fri + Sat"));
  drawDays();
  const does = s.does && Object.keys(s.does).length ? s.does : { cue: "GO a cue", button: "Press a button", autopilot_on: "Autopilot on", autopilot_off: "Autopilot off",
    master: "Master to a level", blackout: "Blackout", blackout_off: "Blackout off", release: "Release everything" };
  const what = h("select.select", { "aria-label": "What it does" }, ...Object.entries(does).map(([k, label]) => h("option", { value: k }, label)));
  const extra = h("span.sched-extra");
  let pick = {};
  const drawExtra = () => {
    pick = {};
    const pbs = (state.snap && state.snap.playbacks) || [];
    if (what.value === "cue" || what.value === "autopilot_on") {
      // (a list's cues under its name)
      const cues = what.value === "cue" ? pbs.filter((p) => (p.stack || []).length).map((p) => h("optgroup", { label: listName(p) },
        ...p.stack.map((c) => h("option", { value: `${p.n}:${c.n}` }, `${c.n} · ${c.name || "Cue " + c.n}`))))
        : pbs.map((p) => h("option", { value: `${p.n}:1` }, `${listName(p)} · ${(p.stack || []).length} look${(p.stack || []).length === 1 ? "" : "s"}`));
      const sel = h("select.select", { "aria-label": what.value === "cue" ? "Which cue" : "Which cue list" }, ...(cues.length ? cues : [h("option", { value: "" }, "no cues yet: record some first")]));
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
  const name = h("input", { type: "text", maxlength: 40, placeholder: "e.g. Doors", "aria-label": "Its name (optional)" });
  const add = h("button.btn.primary", { type: "button", onclick: async () => {
    if (!time.value) { toast("Pick a time", "bad"); return; }
    const r = await run("schedule", { add: { time: time.value, days: [...days].sort(), do: what.value, name: name.value.trim(), ...pick } }, { toast: true });
    if (r && r.ok !== false) done();
  } }, "Add");
  setTimeout(() => time.focus(), 0);
  return h("div.sched-form", h("div.row-btns", time, what, extra), dayBox, h("label.field", h("span", "Name (you can leave it empty)"), name), h("div.row-btns", add, h("button.btn.ghost", { type: "button", onclick: done }, "Cancel")));
}

function when(iso) {
  const d = new Date(iso);
  const today = new Date();
  const same = d.toDateString() === today.toDateString();
  const tomorrow = new Date(today.getTime() + 864e5).toDateString() === d.toDateString();
  const hm = iso.slice(11, 16);
  return same ? `today ${hm}` : tomorrow ? `tomorrow ${hm}` : `${DAYS[(d.getDay() + 6) % 7]} ${hm}`;
}
