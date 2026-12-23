// Cue dialogs: record / update a cue, its fade, hold, follow and part times,
// cue actions, and a cue list with everything about its cues (cueEditor: the
// Cues page, and a window of its own from everywhere else).

import { state, on, emit } from "./store.js";
import { run } from "./actions.js";
import { h, modal, promptBox, menu } from "./ui.js";
import { icon } from "./icons.js";
import { rigThumb } from "./rigthumb.js";

/** What a cue list is called: its own name, else its number. */
export const listName = (pb) => (pb && pb.name) || `Cue list ${pb ? pb.n : 1}`;

// ================================================================ cues
export function openCueDialog(playback) {
  const pbs = (state.snap && state.snap.playbacks) || [];
  const pbSel = h("select.select", ...pbs.map((p) => h("option", { value: p.n },
    `${listName(p)} (${(p.stack || []).length ? `${p.stack.length} cue${p.stack.length === 1 ? "" : "s"}` : "empty"})`)));
  pbSel.value = String(playback || 1);
  const name = h("input", { type: "text", placeholder: "e.g. Verse 1" });
  const fade = h("input", { type: "number", min: 0, step: 0.5, value: 2 });
  const hold = h("input", { type: "number", min: 0, step: 0.5, placeholder: "none" });
  // where it goes: a new cue at the end, or over / before an existing one
  const where = h("select.select");
  const modeBox = h("div.chip-row");
  let mode = "replace";
  const drawWhere = () => {
    const pb = pbs.find((p) => p.n === +pbSel.value) || { stack: [] };
    const stack = pb.stack || [];
    where.replaceChildren(h("option", { value: "" }, `New cue ${stack.length + 1} at the end`),
      ...stack.map((c) => h("option", { value: c.n }, `Cue ${c.n}: ${c.name || ""}`)));
    drawMode();
  };
  const drawMode = () => {
    const over = where.value !== "";
    modeBox.hidden = !over;
    modeBox.replaceChildren(...[["replace", "Replace", "The cue becomes exactly what the programmer holds"],
      ["merge", "Merge", "Add the programmer's changes into the cue, keep the rest of it"],
      ["insert", "Insert before", "A new cue at this number; the later cues move down"]].map(([v, label, title]) =>
      h("button.chip" + (mode === v ? ".on" : ""), { type: "button", title, onclick: () => { mode = v; drawMode(); } }, label)));
    fade.placeholder = over ? "keep" : "";
  };
  pbSel.addEventListener("change", drawWhere);
  where.addEventListener("change", drawMode);
  drawWhere();
  // Records what the programmer holds (over a cue, its name and times stay
  // unless new ones are typed); clearing after is the operator's choice
  // what goes into it: the programmer, at a glance
  const vals = ((state.snap && state.snap.programmer) || {}).values || {};
  const lights = Object.keys(vals).length;
  const FAM = [["Dimmer", /^(dimmer|zone_dimmer|shutter|strobe)$/], ["Colour", /^(red|green|blue|white|amber|uv|cyan|magenta|yellow|wheel)/],
    ["Position", /^(pan|tilt)/], ["Beam", /^(gobo|zoom|focus|prism|iris|frost)/]];
  const fams = FAM.filter(([, re]) => Object.values(vals).some((v) => Object.keys(v || {}).some((k) => re.test(k)))).map(([n]) => n);
  const holds = h("div.rec-holds" + (lights ? "" : ".empty"),
    lights ? [h("b", `${lights} light${lights === 1 ? "" : "s"}`), ...fams.map((x) => h("span.chip", x))]
      : "The programmer is empty: set a look first (or record an empty cue to fill later).");
  // a fade in one tap
  const fadeChips = h("div.rec-fades", ...[0, 1, 2, 5, 10].map((v) => h("button.chip", { type: "button",
    onclick: () => { fade.value = String(v); fadeChips.querySelectorAll(".chip").forEach((c) => c.classList.toggle("on", c.textContent === `${v}s`)); } }, `${v}s`)));
  const clearBox = h("input", { type: "checkbox" });
  try { clearBox.checked = localStorage.getItem("haze.clearAfterRecord") === "1"; } catch (e) { /* fine */ }
  const close = modal({
    title: "Record cue",
    // three tidy rows: where it goes, its name, its times - then what
    // happens to the programmer
    body: h("div.rec-cue",
      holds,
      h("div.rec-row.two", h("label.field", h("span", "Cue list"), pbSel), h("label.field", h("span", "Where"), where)),
      h("div.rec-mode", modeBox),
      h("label.field", h("span", "Name"), name),
      h("div.rec-row.two",
        h("label.field", h("span", icon("fadein"), "Fade in"), h("div.rec-unit", fade, h("i", "s")), fadeChips),
        h("label.field", { title: "With auto-follow on, how long it holds before the next cue starts by itself" },
          h("span", icon("delay"), "Then next cue after"), h("div.rec-unit", hold, h("i", "s")))),
      h("label.check.rec-clear", clearBox, h("span", "Clear the programmer after recording", h("small.muted", " - off: build the next cue from this one")))),
    foot: [h("span.grow"),
      h("button.btn", { onclick: () => close() }, "Cancel"),
      h("button.btn.primary", {
        onclick: async () => {
          const params = { playback: +pbSel.value, name: name.value.trim() };
          if (where.value !== "") { params.cue = +where.value; params.mode = mode; }
          if (fade.value !== "") params.fade = +fade.value || 0;
          if (hold.value !== "") params.hold = +hold.value;
          params.keep = !clearBox.checked;
          try { localStorage.setItem("haze.clearAfterRecord", clearBox.checked ? "1" : "0"); } catch (e) { /* fine */ }
          const r = await run("record_cue", params, { toast: true });
          if (r.ok) close();
        },
      }, "Record")],
  });
}

// A cue's follow has three states: null goes by the list, 0 waits
// for GO, a positive number auto-advances after that many seconds.
function followState(c) {
  if (c.follow_s === null || c.follow_s === undefined) return "inherit";
  return c.follow_s > 0 ? "auto" : "wait";
}

// The cue in time, to the scale of the longest one in the list: its fade as
// a ramp, then how long it stands before the next comes by itself.  (That
// wait counts from the start of the cue, as the desk does, fade included.)
const lasts = (pb, c) => (onItsOwn(pb, c) ? waitsFor(pb, c) : +c.fade_s || 0);
function cueTimeline(pb, c, longest) {
  const all = lasts(pb, c), f = Math.min(+c.fade_s || 0, all);
  const part = (cls, secs, title) => (secs > 0 ? h("i." + cls, { title, style: { width: (secs / longest) * 100 + "%" } }) : null);
  return all ? h("div.cue-tl", part("seg-fade", f, `Fades in over ${c.fade_s} s`), part("seg-follow", all - f, `The next cue starts ${all} s after this one`)) : null;
}

// after this cue: GO, or the next one by itself.  (The list has to be playing
// by itself for that: setting it on one cue switches the list to it and
// leaves the others waiting for GO, as they were.)
const onItsOwn = (pb, c) => !!(pb.follow || {}).on && followState(c) !== "wait";
const waitsFor = (pb, c) => (c.follow_s > 0 ? c.follow_s : +(pb.follow || {}).delay || +c.hold_s || 2);
const firstWait = (pb, c) => +(pb.follow || {}).delay || +c.hold_s || (+c.fade_s || 0) + 2;   // when it is switched on here
function followCell(n, pb, c, refresh) {
  const auto = onItsOwn(pb, c);
  const sel = h("select.select", { "aria-label": `After cue ${c.n}` },
    h("option", { value: "wait" }, "Waits for GO"), h("option", { value: "auto" }, "Next by itself after"));
  sel.value = auto ? "auto" : "wait";
  const secs = seconds(waitsFor(pb, c), `Seconds from the start of cue ${c.n} to the next cue`, (v) => run("edit_cue", { playback: n, cue: c.n, follow: Math.max(0.1, v) }).then(refresh));
  secs.hidden = !auto;
  sel.addEventListener("change", async () => {
    if (sel.value === "auto" && !(pb.follow || {}).on) {
      for (const x of pb.stack) if (x.n !== c.n && followState(x) !== "wait") await run("edit_cue", { playback: n, cue: x.n, follow: 0 });
      await run("follow_set", { playback: n, on: true });
    }
    await run("edit_cue", { playback: n, cue: c.n, follow: sel.value === "wait" ? 0 : firstWait(pb, c) });
    refresh();
  });
  return h("div.cue-then", sel, secs);
}

// a number of seconds, with its unit
function seconds(value, label, set) {
  const f = h("input.num", { type: "number", min: 0, step: 0.5, value: +(+value).toFixed(2), "aria-label": label, title: label });
  f.addEventListener("change", () => set(Math.max(0, +f.value || 0)));
  f.addEventListener("focus", () => f.select());
  return h("label.cue-secs", f, h("i", "s"));
}

// Settings few cues need: they sit in the cue's ⋯ menu, and on the cue itself
// as a line of words once they are set (press it to change them).

// a fade of its own per part ("colour snaps, movers glide 4 s")
const PARTS = [["intensity", "Level"], ["colour", "Colour"], ["position", "Position"], ["beam", "Beam"]];
function partTimes(n, c, refresh) {
  const t = c.times || {};
  return {
    said: PARTS.filter(([k]) => k in t).map(([k, l]) => `${l} in ${t[k]} s`).join(", "),
    items: PARTS.map(([k, l]) => ({
      label: `${l}: ${k in t ? t[k] + " s" : `with the cue (${c.fade_s ?? 0} s)`}`,
      run: async () => {
        const v = await promptBox(`${l} fade`, "Seconds (empty = with the cue)", k in t ? String(t[k]) : "", { ok: "Set" });
        if (v === null) return;
        run("edit_cue", { playback: n, cue: c.n, times: { [k]: v.trim() === "" ? null : +v } }).then(refresh);
      },
    })),
  };
}

// a delay (it waits before fading) and a fan (the lights start one after
// another, across the stage)
const FAN_DIRS = [["left", "Left to right"], ["right", "Right to left"], ["centre", "Middle out"], ["edges", "Edges in"]];
function delayFan(n, c, refresh) {
  const dir = (FAN_DIRS.find(([k]) => k === c.fan_dir) || FAN_DIRS[0])[1].toLowerCase();
  return {
    said: [c.delay_s ? `Starts ${c.delay_s} s after GO` : "", c.fan_s ? `Light by light over ${c.fan_s} s, ${dir}` : ""].filter(Boolean).join(", "),
    items: [
      { label: `Start after: ${c.delay_s || 0} s`, hint: "it waits this long after GO", run: async () => {
        const v = await promptBox("Start later", "Seconds it waits after GO before fading", String(c.delay_s || 0), { ok: "Set" });
        if (v !== null) run("edit_cue", { playback: n, cue: c.n, delay: +v || 0 }).then(refresh);
      } },
      { label: `Light by light over: ${c.fan_s || 0} s`, hint: "the last light starts this much after the first", run: async () => {
        const v = await promptBox("Light by light", "Seconds between the first light starting and the last (0 = all together)", String(c.fan_s || 0), { ok: "Set" });
        if (v !== null) run("edit_cue", { playback: n, cue: c.n, fan: +v || 0 }).then(refresh);
      } },
      "-",
      ...FAN_DIRS.map(([k, l]) => ({ label: (k === (c.fan_dir || "left") ? "✓ " : "  ") + l,
        run: () => run("edit_cue", { playback: n, cue: c.n, fan_dir: k }).then(refresh) })),
    ],
  };
}

const CUE_ACTS = [
  ["quick_press", "Press a button", "id", "button id or name"],
  ["macro_run", "Run a macro", "id", "macro name"],
  ["cue_go", "GO a cue list", "playback", "its number"],
  ["playback_release", "Release a cue list", "playback", "its number"],
  ["timeline_play", "Play the timeline", "", ""],
  ["timeline_pause", "Pause the timeline", "", ""],
  ["timeline_seek", "Timeline to (s)", "t", "seconds"],
  ["tempo_set", "Set the tempo", "bpm", "BPM"],
  ["step_fx_run", "Run a step effect", "id", "step effect id"],
  ["master", "Set the master", "level", "0-100"],
  ["osc_send", "Send OSC", "address", "/go  or  /cue/5/start 1"],
];

function openCueActions(n, c, done) {
  const list = JSON.parse(JSON.stringify(c.actions || []));
  const box = h("div");
  const draw = () => box.replaceChildren(...(list.length ? list.map((a, i) => {
    const def = CUE_ACTS.find((d) => d[0] === a.action) || [a.action, a.action, "", ""];
    const osc = a.action === "osc_send";
    const shown = osc ? [a.args.address, a.args.value].filter((x) => x !== undefined && x !== "").join(" ") : a.args[def[2]];
    const inp = def[2] ? h("input", { type: "text", value: shown ?? "", placeholder: def[3] }) : null;
    if (inp) inp.addEventListener("change", () => {
      const v = inp.value.trim();
      if (osc) {
        // "/address value": the address, then one value (a number when it is one)
        const [addr, ...rest] = v.split(/\s+/);
        const val = rest.join(" ");
        a.args = { address: addr || "", ...(val !== "" ? { value: !isNaN(+val) ? +val : val } : {}) };
        return;
      }
      a.args[def[2]] = v !== "" && !isNaN(+v) ? +v : v;
    });
    return h("div.row-btns", h("b", def[1]), inp, h("button.btn.small.ghost", { onclick: () => { list.splice(i, 1); draw(); } }, "×"));
  }) : [h("p.muted.small", "Nothing yet: add what this cue does as it plays.")]));
  const add = h("select.select", h("option", { value: "" }, "+ add…"), ...CUE_ACTS.map((d) => h("option", { value: d[0] }, d[1])));
  add.addEventListener("change", () => { if (add.value) list.push({ action: add.value, args: {} }); add.value = ""; draw(); });
  draw();
  const close = modal({
    title: `Cue ${c.n} · actions`, body: h("div", box, add),
    foot: [h("button.btn", { onclick: () => close() }, "Cancel"),
      h("button.btn.primary", { onclick: async () => {
        const r = await run("cue_set", { playback: n, cue: c.n, actions: list }, { toast: true });
        if (r.ok) { close(); done && done(); }
      } }, "Save")],
  });
}

/** A cue list with everything about its cues, kept up to date while it is
 *  on screen: how it plays, and a row per cue. */
export function cueEditor(n) {
  const list = () => ((state.snap && state.snap.playbacks) || []).find((p) => p.n === n) || { n, stack: [] };
  const render = () => {
    const pb = list();
    const stack = pb.stack || [];
    const longest = Math.max(1, ...stack.map((c) => lasts(pb, c)));
    const now = pb.index, next = now >= 0 && now + 1 < stack.length ? now + 1 : now >= 0 && (pb.follow || {}).loop ? 0 : -1;
    const rows = stack.map((c, i) => {
      const nm = h("input", { type: "text", value: c.name || "", placeholder: `Cue ${c.n}`, "aria-label": `The name of cue ${c.n}` });
      nm.addEventListener("change", () => run("rename_cue", { playback: n, cue: c.n, name: nm.value }));
      const parts = partTimes(n, c, () => refresh()), late = delayFan(n, c, () => refresh()), acts = (c.actions || []).length;
      // what is set on this cue and not on most: said, and pressed to change
      const said = (text, items) => h("button.cue-said", { type: "button", onclick: (e) => (typeof items === "function" ? items() : menu(e.currentTarget, items)) }, text);
      const more = [
        (c.fx || []).length ? h("span.cue-fx", { title: "Effects this cue runs: they stop at the next cue" }, icon("bolt"), c.fx.join(", ")) : null,
        parts.said ? said(parts.said, parts.items) : null,
        late.said ? said(late.said, late.items) : null,
        acts ? said(`Also does ${acts} thing${acts > 1 ? "s" : ""}: ${c.actions.map((a) => ((CUE_ACTS.find((d) => d[0] === a.action) || [0, a.action])[1]).toLowerCase()).join(", ")}`, () => openCueActions(n, c, refresh)) : null,
        onItsOwn(pb, c) && waitsFor(pb, c) < (+c.fade_s || 0) ? h("span.warn", "The next cue comes before this one has faded in") : null,
        c.block ? h("span", { title: "Nothing carries on from the cues before it" }, "Starts afresh") : null].filter(Boolean);
      const tr = h("tr" + (i === now ? ".sel" : i === next ? ".next" : ""), { draggable: "true", dataset: { peek: JSON.stringify({ cue: c.n, playback: n }) } },
        h("td.cue-grip", { title: "Drag to move it" }, h("span.cue-grip-h", { "aria-hidden": "true" }, "⋮⋮"), h("b", c.n),
          i === now ? h("small", "On now") : i === next ? h("small", "Next") : null),
        h("td.cue-pic", rigThumb({ cue: c.n, playback: n })),
        h("td.cue-name", nm, more.length ? h("div.cue-more", ...more) : null, cueTimeline(pb, c, longest)),
        h("td", seconds(c.fade_s ?? 0, `Seconds cue ${c.n} fades in`, (v) => run("edit_cue", { playback: n, cue: c.n, fade: v }).then(refresh))),
        h("td", followCell(n, pb, c, () => refresh())),
        h("td", h("div.row-btns",
          h("button.btn", { type: "button", title: "Play this cue now", onclick: () => run("cue_go", { playback: n, cue: c.n }) }, "Go"),
          // everything else about the cue in one menu
          h("button.btn.ghost.icon", { type: "button", title: "Change, move, time it, delete…", "aria-label": `Cue ${c.n} options`, onclick: (e) => { const at = e.currentTarget; menu(at, [
            { label: "Add the programmer to it", hint: "the changes go in, the rest stays", run: () => run("record_cue", { playback: n, cue: c.n, mode: "merge" }, { toast: true }) },
            { label: "Replace it with the programmer", hint: "exactly what the programmer holds", run: () => run("record_cue", { playback: n, cue: c.n, mode: "replace" }, { toast: true }) },
            { label: "Record a new cue before it", run: () => run("record_cue", { playback: n, cue: c.n, mode: "insert" }, { toast: true }) },
            { label: "Edit it unseen…", hint: "in the 3D only: the real lights keep what they have", run: () => run("blind", { playback: n, cue: c.n }, { toast: true }) },
            "-",
            { label: "Fade its parts apart…", hint: "colour at once, movement in 4 s", run: () => menu(at, parts.items) },
            { label: "Start later, or light by light…", hint: "a wait after GO, or a run across the stage", run: () => menu(at, late.items) },
            { label: "Do something else with it…", hint: "press a button, start the timeline, set the tempo", run: () => openCueActions(n, c, refresh) },
            ...(pb.tracking ? [
              { label: "Add the programmer, this cue only", hint: "the change doesn't carry on into the next cues", run: () => run("record_cue", { playback: n, cue: c.n, mode: "merge", cue_only: true }, { toast: true }) },
              { label: (c.block ? "✓ " : "") + "Start afresh here", hint: "nothing carries on from the cues before", run: () => run("cue_set", { playback: n, cue: c.n, block: !c.block }, { toast: true }).then(refresh) }] : []),
            "-",
            { label: "Move up", disabled: i === 0, run: () => run("move_cue", { playback: n, cue: c.n, to: c.n - 1 }).then(refresh) },
            { label: "Move down", disabled: i === stack.length - 1, run: () => run("move_cue", { playback: n, cue: c.n, to: c.n + 1 }).then(refresh) },
            { label: "Add an empty cue below", run: () => run("insert_cue", { playback: n, at: c.n + 1 }).then(refresh) },
            { label: "Delete", danger: true, hint: "Undo brings it back", run: () => run("delete_cue", { playback: n, cue: c.n }).then(refresh) },
          ]); } }, "⋯"))));
      // drag a row onto another to move the cue there
      tr.addEventListener("dragstart", (e) => { e.dataTransfer.setData("text/plain", String(c.n)); tr.classList.add("dragging"); });
      tr.addEventListener("dragend", () => tr.classList.remove("dragging"));
      tr.addEventListener("dragover", (e) => { e.preventDefault(); tr.classList.add("drop"); });
      tr.addEventListener("dragleave", () => tr.classList.remove("drop"));
      tr.addEventListener("drop", (e) => {
        e.preventDefault();
        tr.classList.remove("drop");
        const from = +e.dataTransfer.getData("text/plain");
        if (from && from !== c.n) run("move_cue", { playback: n, cue: from, to: c.n }, { toast: true }).then(refresh);
      });
      return tr;
    });
    const f = pb.follow || {};
    const set = (params, action = "playback_mode") => run(action, { playback: n, ...params }, { toast: true }).then(refresh);
    const mode = (label, on, title, fn) => h("button.chip" + (on ? ".on" : ""), { type: "button", "aria-pressed": String(!!on), title, onclick: fn }, label);
    // two few lists need: in ⋯, and in sight once they are on
    const track = [ "Carry on from the cues before", pb.tracking, "A cue holds only what it changes, the rest carries on (tracking). Off: each cue is the whole look.", () => set({ tracking: !pb.tracking }) ];
    const dark = [ "Move while dark", pb.mib, "Lights that are dark now and on in the next cue go to their place unseen (move in black)", () => set({ mib: !pb.mib }) ];
    const own = h("input.cl-name", { type: "text", value: pb.name || "", placeholder: `Cue list ${n}`, maxlength: 40, "aria-label": "The name of this cue list", title: "Its name: click to change it" });
    own.addEventListener("change", () => run("playback_mode", { playback: n, name: own.value.trim() }, { toast: true }));
    return h("div.cl",
      h("div.cl-head", own, h("span.cl-count", `${stack.length} cue${stack.length === 1 ? "" : "s"}`),
        h("div.cl-modes",
          mode("Plays by itself", f.on, "Each cue starts the next one, without GO, after the time beside it", () => set({ on: !f.on }, "follow_set")),
          mode("Loops", f.loop, "After the last cue, the first again", () => set({ loop: !f.loop }, "follow_set")),
          ...[track, dark].filter((x) => x[1]).map((x) => mode(...x)),
          h("button.btn.ghost.icon", { type: "button", title: "More about how it plays", "aria-label": "More about how this list plays", onclick: (e) => menu(e.currentTarget,
            [track, dark].map(([label, on, hint, fn]) => ({ label: (on ? "✓ " : "") + label, hint, run: fn }))) }, "⋯")),
        h("button.btn.primary", { type: "button", title: "What the programmer holds, as a cue in this list", onclick: () => openCueDialog(n) }, "Record a cue…")),
      rows.length ? h("div.cl-table", h("table.chan-table.cue-table", h("thead", h("tr", h("th.cue-grip", "Cue"), h("th.cue-pic", "Look"), h("th", "Name"), h("th", "Fades in"), h("th", "Then"), h("th", ""))),
        h("tbody", ...rows)))
        : h("div.cl-none", h("b", "No cues in this list yet"),
          h("span.muted", "Make a look in Program, then record it here. GO plays the cues one after another."),
          h("div.row-btns", h("button.btn", { type: "button", onclick: () => import("./workspaces.js").then((m) => m.usePage("program")) }, "Open Program"))));
  };
  const body = h("div.cl-box", render());
  // live: redraw when the cue list changes (not while typing in it)
  const sig = () => { const { level: _l, ...rest } = list(); const f = { ...(rest.follow || {}) }; delete f.in; return JSON.stringify({ ...rest, follow: f }); };
  let last = sig(), seen = false;
  const refresh = () => {
    last = sig();
    const at = body.querySelector(".cl-table"), y = at ? at.scrollTop : 0;
    body.replaceChildren(render());
    const now = body.querySelector(".cl-table");
    if (now) now.scrollTop = y;
  };
  // (the short reports say which cue is on: a list that plays by itself moves on between the full ones)
  const again = () => {
    if (!document.body.contains(body)) { if (seen) offs.forEach((f) => f()); return; }
    seen = true;
    if (body.contains(document.activeElement) && /^(INPUT|SELECT)$/.test(document.activeElement.tagName)) return;
    if (sig() !== last) refresh();
  };
  const offs = [on("snapshot", again), on("lite", again)];
  return body;
}

/** A cue list in full: on the Build pages it is the Cues page, in Play (and
 *  in the desktop app's windows) a window over the show. */
export function openCueList(n) {
  const page = document.body.dataset.page;
  if (page && page !== "play") {
    emit("cuelist", n);
    import("./workspaces.js").then((m) => m.usePage("cues"));
    return;
  }
  const pb = ((state.snap && state.snap.playbacks) || []).find((p) => p.n === n) || { n };
  const close = modal({
    title: listName(pb), wide: true, body: cueEditor(n),
    foot: [h("span.grow"), h("button.btn.primary", { onclick: () => close() }, "Done")],
  });
}
