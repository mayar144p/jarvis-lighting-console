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

// Fade, hold and auto-follow wait as proportional segments, scaled to the
// longest cue in the list so short and long shows both read.
function cueTimeline(c, longest) {
  const f = Math.max(0, +(c.fade_s || 0));
  const hd = Math.max(0, +(c.hold_s || 0));
  const mode = followState(c);
  const w = mode === "auto" ? c.follow_s : 0;
  const seg = (cls, secs, title) => secs > 0
    ? h("i." + cls, { title, style: { width: (secs / longest) * 100 + "%" } }) : null;
  const how = mode === "auto" ? `auto after ${w}s` : mode === "wait" ? "waits for GO" : "as the list is set";
  return h("div.cue-tl." + mode, { title: `fade ${f}s · hold ${hd}s · ${how}` },
    seg("seg-fade", f, `fade ${f}s`), seg("seg-hold", hd, `hold ${hd}s`), seg("seg-follow", w, how));
}

function followCell(n, c, refresh) {
  const mode = followState(c);
  const sel = h("select.select.small", { title: "What happens after this cue" },
    h("option", { value: "inherit" }, "As the list"), h("option", { value: "wait" }, "Waits for GO"),
    h("option", { value: "auto" }, "By itself after"));
  sel.value = mode;
  const secs = h("input.num", { type: "number", min: 0, step: 0.5, title: "Seconds before the next cue runs",
    value: mode === "auto" ? c.follow_s : "", placeholder: "s", disabled: mode !== "auto" });
  const send = () => {
    const follow = sel.value === "inherit" ? null : sel.value === "wait" ? 0 : Math.max(0.1, +secs.value || 2);
    run("edit_cue", { playback: n, cue: c.n, follow }).then(refresh);
  };
  sel.addEventListener("change", () => {
    secs.disabled = sel.value !== "auto";
    secs.hidden = secs.disabled;
    if (sel.value === "auto" && !secs.value) secs.value = 2;
    send();
  });
  secs.addEventListener("change", send);
  secs.hidden = mode !== "auto";
  return h("div.row-btns.cue-then", sel, secs);
}

// A cue's own fade per part ("colour snaps, movers glide 4 s"): the chip
// shows how many parts are timed, the menu sets one.
const PARTS = [["intensity", "Level"], ["colour", "Colour"], ["position", "Position"], ["beam", "Beam"]];
function partTimes(n, c, refresh) {
  const t = c.times || {};
  const set = Object.keys(t).length;
  return h("button.chip.cue-parts" + (set ? ".on" : ""), {
    title: set ? PARTS.filter(([k]) => k in t).map(([k, l]) => `${l} ${t[k]} s`).join(" · ")
      : "Give level, colour, position or beam a fade of its own",
    onclick: (e) => menu(e.currentTarget, PARTS.map(([k, l]) => ({
      label: `${l}: ${k in t ? t[k] + " s" : `same as the cue (${c.fade_s ?? 0} s)`}`,
      run: async () => {
        const v = await promptBox(`${l} fade`, "Seconds (empty = same as the cue)", k in t ? String(t[k]) : "", { ok: "Set" });
        if (v === null) return;
        run("edit_cue", { playback: n, cue: c.n, times: { [k]: v.trim() === "" ? null : +v } }).then(refresh);
      },
    }))),
  }, set ? `${set} part${set > 1 ? "s" : ""} timed` : "By part");
}

// A cue's delay (it waits before fading) and fan (the lights start one
// after another, across the stage) - as on a pro desk
const FAN_DIRS = [["left", "Left to right"], ["right", "Right to left"], ["centre", "Middle out"], ["edges", "Edges in"]];
function delayFan(n, c, refresh) {
  const on = (+c.delay_s || 0) > 0 || (+c.fan_s || 0) > 0;
  const dir = (FAN_DIRS.find(([k]) => k === c.fan_dir) || FAN_DIRS[0])[1];
  return h("button.chip.cue-parts" + (on ? ".on" : ""), {
    title: on ? `Delay ${c.delay_s || 0} s · fan ${c.fan_s || 0} s, ${dir.toLowerCase()}` : "Wait before it fades, or start the lights one after another",
    onclick: (e) => menu(e.currentTarget, [
      { label: `Delay: ${c.delay_s || 0} s`, hint: "it waits this long after GO", run: async () => {
        const v = await promptBox("Delay", "Seconds it waits after GO before fading", String(c.delay_s || 0), { ok: "Set" });
        if (v !== null) run("edit_cue", { playback: n, cue: c.n, delay: +v || 0 }).then(refresh);
      } },
      { label: `Fan: ${c.fan_s || 0} s`, hint: "the last light starts this much after the first", run: async () => {
        const v = await promptBox("Fan", "Seconds between the first light starting and the last (0 = all together)", String(c.fan_s || 0), { ok: "Set" });
        if (v !== null) run("edit_cue", { playback: n, cue: c.n, fan: +v || 0 }).then(refresh);
      } },
      "-",
      ...FAN_DIRS.map(([k, l]) => ({ label: (k === (c.fan_dir || "left") ? "✓ " : "  ") + l,
        run: () => run("edit_cue", { playback: n, cue: c.n, fan_dir: k }).then(refresh) })),
    ]),
  }, icon(c.fan_s && !c.delay_s ? "fan" : "delay"), on ? `${c.delay_s ? `wait ${c.delay_s}s ` : ""}${c.fan_s ? `fan ${c.fan_s}s` : ""}`.trim() : "Delay, fan");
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
    const longest = Math.max(1, ...stack.map((c) =>
      (+c.fade_s || 0) + (+c.hold_s || 0) + (c.follow_s > 0 ? c.follow_s : 0)));
    const rows = stack.map((c, i) => {
      const nm = h("input", { type: "text", value: c.name || "", placeholder: `Cue ${c.n}` });
      const fd = h("input.num", { type: "number", min: 0, step: 0.5, value: c.fade_s ?? 0 });
      const hd = h("input.num", { type: "number", min: 0, step: 0.5, value: c.hold_s ?? 0 });
      nm.addEventListener("change", () => run("rename_cue", { playback: n, cue: c.n, name: nm.value }));
      fd.addEventListener("change", () => run("edit_cue", { playback: n, cue: c.n, fade: +fd.value }).then(refresh));
      hd.addEventListener("change", () => run("edit_cue", { playback: n, cue: c.n, hold: +hd.value }).then(refresh));
      const tr = h("tr" + (i === pb.index ? ".sel" : ""), { draggable: "true", dataset: { peek: JSON.stringify({ cue: c.n, playback: n }) } },
        h("td.mono.cue-grip", { title: i === pb.index ? "Playing now - drag to reorder" : "Drag to reorder" },
          h("span.cue-grip-h", i === pb.index ? "▶" : "⋮⋮"), " ", c.n, c.block ? h("span.chip", { title: "Block: starts afresh" }, "B") : null,
          (c.actions || []).length ? h("span.chip", { title: c.actions.map((a) => a.action).join(", ") }, "▶" + c.actions.length) : null),
        h("td.cue-pic", rigThumb({ cue: c.n, playback: n })), h("td", nm, cueTimeline(c, longest),
          (c.fx || []).length ? h("div.cue-fx", { title: "Effects this cue runs (they stop at the next cue or on release)" },
            "⚡ " + c.fx.join(", ")) : null),
        h("td", h("div.cue-fadecell", fd, partTimes(n, c, () => refresh()))), h("td", delayFan(n, c, () => refresh())), h("td", hd),
        h("td", followCell(n, c, () => refresh())),
        h("td", h("div.row-btns",
          h("button.btn.small", { title: "Go to this cue", onclick: () => run("cue_go", { playback: n, cue: c.n }) }, "Go"),
          // everything else about the cue in one menu (drag the ⋮⋮ to move it)
          h("button.btn.small.ghost.icon", { title: "Update, move, insert, delete…", "aria-label": `Cue ${c.n} options`, onclick: (e) => menu(e.currentTarget, [
            { label: "Merge the programmer into it", hint: "adds the changes, keeps the rest", run: () => run("record_cue", { playback: n, cue: c.n, mode: "merge" }, { toast: true }) },
            { label: "Replace it with the programmer", hint: "exactly what the programmer holds", run: () => run("record_cue", { playback: n, cue: c.n, mode: "replace" }, { toast: true }) },
            { label: "Record a new cue before it", run: () => run("record_cue", { playback: n, cue: c.n, mode: "insert" }, { toast: true }) },
            { label: "Merge, cue only", hint: "tracking: the change stops at this cue", disabled: !pb.tracking, run: () => run("record_cue", { playback: n, cue: c.n, mode: "merge", cue_only: true }, { toast: true }) },
            "-",
            { label: "Move up", disabled: i === 0, run: () => run("move_cue", { playback: n, cue: c.n, to: c.n - 1 }).then(refresh) },
            { label: "Move down", disabled: i === stack.length - 1, run: () => run("move_cue", { playback: n, cue: c.n, to: c.n + 1 }).then(refresh) },
            { label: "Insert an empty cue below", run: () => run("insert_cue", { playback: n, at: c.n + 1 }).then(refresh) },
            "-",
            { label: "Preview edit…", hint: "edit it in 3D only - the rig doesn't see", run: () => run("blind", { playback: n, cue: c.n }, { toast: true }) },
            { label: (c.block ? "✓ " : "") + "Block", hint: "tracking: start afresh here", disabled: !pb.tracking, run: () => run("cue_set", { playback: n, cue: c.n, block: !c.block }, { toast: true }).then(refresh) },
            { label: `Actions… ${(c.actions || []).length ? "(" + c.actions.length + ")" : ""}`, hint: "buttons, macros, other lists, timeline, tempo", run: () => openCueActions(n, c, refresh) },
            "-",
            { label: "Delete", danger: true, hint: "Undo brings it back", run: () => run("delete_cue", { playback: n, cue: c.n }).then(refresh) },
          ]) }, "⋯"))));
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
    const f = pb.follow || {}, delay = f.delay;
    const mode = (label, on, title, params, action = "playback_mode") => h("button.chip" + (on ? ".on" : ""), { type: "button", "aria-pressed": String(!!on), title,
      onclick: () => run(action, { playback: n, ...params }, { toast: true }).then(refresh) }, label);
    const own = h("input.cl-name", { type: "text", value: pb.name || "", placeholder: `Cue list ${n}`, maxlength: 40, "aria-label": "The name of this cue list", title: "Its name: click to change it" });
    own.addEventListener("change", () => run("playback_mode", { playback: n, name: own.value.trim() }, { toast: true }));
    return h("div.cl",
      h("div.cl-head", own, h("span.cl-count", `${stack.length} cue${stack.length === 1 ? "" : "s"}`),
        h("div.cl-modes",
          mode("Auto-follow", f.on, `Each cue starts the next one${delay ? ` after ${delay} s` : ""}, without GO`, { on: !f.on }, "follow_set"),
          mode("Loop", f.loop, "After the last cue, the first again", { loop: !f.loop }, "follow_set"),
          mode("Tracking", pb.tracking, "On: a cue holds only what it changes, the rest carries on from the cues before. Off (cue only): each cue is the whole look.", { tracking: !pb.tracking }),
          mode("Move in black", pb.mib, "Lights that are dark now and on in the next cue move there while they are dark", { mib: !pb.mib })),
        h("button.btn.primary", { type: "button", title: "What the programmer holds, as a cue in this list", onclick: () => openCueDialog(n) }, "Record a cue…")),
      rows.length ? h("div.cl-table", h("table.chan-table.cue-table", h("thead", h("tr", h("th", "No."), h("th.cue-pic", "Look"), h("th", "Name"), h("th", icon("fadein"), " Fade, s"), h("th", "Delay"), h("th", icon("delay"), " Hold, s"),
        h("th", { title: "As the list: by itself if the list is on Auto-follow, else it waits for GO" }, "Then the next cue"), h("th", ""))),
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
  const off = on("snapshot", () => {
    if (!document.body.contains(body)) { if (seen) off(); return; }
    seen = true;
    if (body.contains(document.activeElement) && /^(INPUT|SELECT)$/.test(document.activeElement.tagName)) return;
    if (sig() !== last) refresh();
  });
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
