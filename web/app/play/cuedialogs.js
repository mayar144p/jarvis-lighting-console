// Cue dialogs: record / update a cue, its fade, hold, follow and part times,
// cue actions, and a cue list with everything about its cues (cueEditor: the
// Cues page, and a window of its own from everywhere else).

import { state, on, emit } from "../core/store.js";
import { run } from "../core/actions.js";
import { count, h, modal, menu, promptBox, toast, typingInField } from "../core/ui.js";
import { icon } from "../core/icons.js";
import { choice, keys, line, num, sw, top } from "../core/menuparts.js";
import { lookThumb, rigThumb } from "../rig/rigthumb.js";
import { openSwapColour, partKeys } from "../program/wholeshow.js";
import { stepEditor, stepSays, stepsMissing } from "./steplist.js";

/** What a cue list is called everywhere: its own name, a single cue's name, else its number. */
export const listName = (pb) => (pb && (pb.name || ((pb.stack || []).length === 1 && pb.stack[0].name))) || `Cue list ${pb ? pb.n : 1}`;

// ================================================================ cues
// Record a cue: on the left what goes into it, as your rig shows it; on the
// right its name and times; under them the list's cues as pictures, to put it
// at the end, over one of them or before one.
export function openCueDialog(playback) {
  const snap = state.snap || {}, pbs = snap.playbacks || [];
  let n = pbs.some((p) => p.n === +playback) ? +playback : 1, over = null, mode = "replace";
  const listOf = () => pbs.find((p) => p.n === n) || { n, stack: [] };
  const vals = (snap.programmer || {}).values || {}, heads = Object.keys(vals);
  const FAM = [["Level", /^(dimmer|zone_dimmer|shutter|strobe)$/], ["Colour", /^(red|green|blue|white|amber|uv|cyan|magenta|yellow|wheel)/],
    ["Position", /^(pan|tilt)/], ["Beam", /^(gobo|zoom|focus|prism|iris|frost)/]];
  const fams = FAM.filter(([, re]) => Object.values(vals).some((v) => Object.keys(v || {}).some((k) => re.test(k)))).map(([x]) => x);

  const holds = h("div.rec-holds", lookThumb(heads.map((x) => state.looks[x]).filter(Boolean).map((l) => [l.n, l.a, l.hex, l.pan, l.tilt, (l.beam || {}).zoom])),
    heads.length ? h("p", h("b", `${heads.length} light${heads.length === 1 ? "" : "s"}`), h("small", fams.map((x, i) => (i ? x.toLowerCase() : x)).join(", ") || "What is set on the lights now"))
      : h("p", h("b", "Nothing is set yet"), h("small", "Set a look on Program first, or record an empty cue to fill in later")));
  const name = h("input", { type: "text", placeholder: "e.g. Verse 1", "data-first": "" });
  const secs = (value, placeholder, label) => h("input.num", { type: "number", min: 0, step: 0.5, value, placeholder, "aria-label": label });
  const fade = secs(2, "", "Fades in over, seconds"), hold = secs("", "-", "The next cue by itself after, seconds");
  const fades = h("div.seg", ...[0, 1, 2, 5, 10].map((v) => h("button", { type: "button", onclick: () => { fade.value = String(v); lit(); } }, v ? `${v} s` : "Snap")));
  const lit = () => [...fades.children].forEach((b, i) => b.classList.toggle("on", fade.value !== "" && +fade.value === [0, 1, 2, 5, 10][i]));
  fade.addEventListener("input", lit);

  // where it goes
  const strip = h("ol.cs-cues.rec-strip"), way = h("div.rec-way"), pick = h("button.rec-list", { type: "button", "aria-haspopup": "menu" });
  // the lists that hold something, then a new one (the first free; any other
  // empty number a step further)
  pick.addEventListener("click", () => {
    const item = (p, label = listName(p)) => ({ label: `${p.n === n ? "✓ " : ""}${label}`, icon: (p.stack || []).length ? rigThumb({ cue: p.stack[0].n, playback: p.n }) : "plus", hint: (p.stack || []).length ? count(p.stack.length, "cue") : "empty", run: () => { n = p.n; over = null; draw(); } });
    const bare = (p) => !(p.stack || []).length && !p.name, free = pbs.filter(bare);
    menu(pick, [...pbs.filter((p) => !bare(p)).map((p) => item(p)), ...(free.length ? ["-", { ...item(free[0], "A new cue list"), hint: `number ${free[0].n}` }] : []),
      ...(free.length > 1 ? [{ label: "Another number", sub: free.slice(1).map((p) => item(p)) }] : [])]);
  });
  const WAYS = [["replace", "Replace it", "The cue becomes exactly this look"], ["merge", "Add to it", "This look goes into the cue; the rest of the cue stays"],
    ["insert", "Put it before", "A new cue here; the later ones move down"]];
  function draw() {
    const pb = listOf(), stack = pb.stack || [];
    pick.replaceChildren(h("small", "Into"), h("b", listName(pb)), icon("caret"));
    strip.replaceChildren(...stack.map((c, i) => h("li" + (over === c.n ? ".here" : ""), h("button", { type: "button", "aria-pressed": String(over === c.n), title: `${c.name || `Cue ${c.n}`}: over it, into it or before it`,
      onclick: () => { over = over === c.n ? null : c.n; draw(); } }, rigThumb({ cue: c.n, playback: n }), h("span", h("i", String(i + 1)), c.name || `Cue ${c.n}`)))),
    h("li.cs-add" + (over === null ? ".here" : ""), h("button", { type: "button", "aria-pressed": String(over === null), onclick: () => { over = null; draw(); } }, h("b", String(stack.length + 1)), h("span", "New, at the end"))));
    const c = stack.find((x) => x.n === over);
    way.replaceChildren(...(c ? [h("div.seg", ...WAYS.map(([k, l]) => h("button" + (mode === k ? ".on" : ""), { type: "button", onclick: () => { mode = k; draw(); } }, l))),
      h("small", WAYS.find(([k]) => k === mode)[2] + (mode === "insert" ? "." : ". Its name and times stay unless you set new ones."))] : [h("small", stack.length ? "Or pick a cue to replace it, add to it, or go before it." : "The first cue of this list.")]));
    const keeps = !!c && mode !== "insert";
    if (keeps && fade.value === "2") fade.value = ""; else if (!keeps && fade.value === "") fade.value = "2";
    fade.placeholder = keeps ? String(c.fade_s ?? 0) : "";
    name.placeholder = keeps ? c.name || `Cue ${c.n}` : "e.g. Verse 1";
    lit();
    go.textContent = !c ? `Record cue ${stack.length + 1}` : mode === "replace" ? `Replace cue ${stack.indexOf(c) + 1}` : mode === "merge" ? `Add to cue ${stack.indexOf(c) + 1}` : `Record before cue ${stack.indexOf(c) + 1}`;
  }
  const clearBox = h("input", { type: "checkbox" });
  try { clearBox.checked = localStorage.getItem("haze.clearAfterRecord") === "1"; } catch (e) { /* fine */ }
  // Over a cue, its name and times stay unless new ones are typed; clearing
  // after is the operator's choice.
  const record = async () => {
    const params = { playback: n, name: name.value.trim() };
    if (over !== null) { params.cue = over; params.mode = mode; }
    if (fade.value !== "") params.fade = +fade.value || 0;
    // by itself after so long: the list has to be playing by itself for it,
    // and its other cues go on waiting for GO (as on the Cues page)
    const pb = listOf();
    if (+hold.value > 0) {
      params.follow = +hold.value;
      if (!(pb.follow || {}).on) {
        for (const x of pb.stack || []) if (followState(x) !== "wait") await run("edit_cue", { playback: n, cue: x.n, follow: 0 });
        await run("follow_set", { playback: n, on: true });
      }
    }
    params.keep = !clearBox.checked;
    try { localStorage.setItem("haze.clearAfterRecord", clearBox.checked ? "1" : "0"); } catch (e) { /* fine */ }
    const r = await run("record_cue", params, { toast: true });
    if (r.ok) close();
  };
  const go = h("button.btn.primary.rec-go", { type: "button", onclick: record }, "Record");
  name.addEventListener("keydown", (e) => { if (e.key === "Enter") { e.preventDefault(); record(); } });
  const close = modal({
    title: "Record cue", wide: true,
    body: h("div.rec-cue", holds,
      h("div.rec-says", h("label.field", h("span", "Name"), name),
        h("div.field", h("span", icon("fadein"), "Fades in over"), h("div.rec-fade", fades, h("div.rec-unit", fade, h("i", "s")))),
        h("label.field", { title: "Counted from the start of this cue. Empty: it waits for GO" }, h("span", icon("delay"), "Then the next cue by itself, after"), h("div.rec-unit", hold, h("i", "s (empty: it waits for GO)")))),
      h("div.rec-where", h("div.rec-where-head", pick, way), strip)),
    foot: [h("label.check.rec-clear", clearBox, h("span", "Clear the lights I set after recording")), h("span.grow"),
      h("button.btn", { type: "button", onclick: () => close() }, "Cancel"), go],
  });
  draw();
  strip.scrollLeft = strip.scrollWidth;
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
  sel.addEventListener("change", () => run("cues_edit", { playback: n, cues: [c.n], follow: sel.value === "wait" ? 0 : firstWait(pb, c) }).then(refresh));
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
// its timing beside its fade: it waits after GO, its lights start one after
// another across the stage, or its parts fade in times of their own
const FAN_DIRS = [["left", "Left to right", "M4 12h15M14 7l5 5-5 5"], ["right", "Right to left", "M20 12H5M10 7l-5 5 5 5"], ["centre", "Middle out", "M10 12H3M6 8.500l-3.500 3.500 3.500 3.500M14 12h7M18 8.500l3.500 3.500-3.500 3.500"], ["edges", "Edges in", "M2.500 12h7M6.500 8.500l3.500 3.500-3.500 3.500M21.500 12h-7M17.500 8.500l-3.500 3.500 3.500 3.500"]];
function timing(n, c, refresh) {
  const t = c.times || {}, set = (what) => run("edit_cue", { playback: n, cue: c.n, ...what }).then(refresh);
  const dir = (FAN_DIRS.find(([k]) => k === c.fan_dir) || FAN_DIRS[0])[1].toLowerCase();
  return {
    said: [c.delay_s ? `Starts ${c.delay_s} s after GO` : "", c.fan_s ? `Light by light over ${c.fan_s} s, ${dir}` : "", ...PARTS.filter(([k]) => k in t).map(([k, l]) => `${l} in ${t[k]} s`)].filter(Boolean).join(", "),
    items: [
      num("Start later", "it waits this long after GO", c.delay_s || 0, "s", (v) => set({ delay: v })),
      num("Light by light", "from the first light to the last", c.fan_s || 0, "s", (v) => set({ fan: v })),
      choice("Which way it runs", FAN_DIRS.map(([k, l, d]) => [k, l, line(d)]), c.fan_dir || "left", (k) => set({ fan_dir: k }), { head: false }),
      { head: "Its parts in times of their own" },
      ...PARTS.map(([k, l]) => num(l, "", t[k], "s", (v) => set({ times: { [k]: v } }), { empty: String(c.fade_s ?? 0) })),
    ],
  };
}

/** What a cue does beside its own look: the same steps as a button that
 *  does several things (steplist.js). */
export function openCueActions(n, c, done) {
  const list = JSON.parse(JSON.stringify(c.actions || []));
  const close = modal({
    title: `When cue ${c.n}${c.name ? ` “${c.name}”` : ""} plays`, wide: true,
    body: h("div.steps", h("p.muted.small", "The cue brings its own look; this happens with it, in this order."), stepEditor(list)),
    foot: [h("button.btn", { onclick: () => close() }, "Cancel"),
      h("button.btn.primary", { onclick: async () => {
        const lacks = list.length ? stepsMissing(list) : "";
        if (lacks) { toast(lacks, "bad"); return; }
        const r = await run("cue_set", { playback: n, cue: c.n, actions: list }, { toast: true });
        if (r.ok) { close(); done && done(); }
      } }, "Save")],
  });
}

// A cue once more: right after itself, or at the end of another list.
function copyTo(n, cues, done) {
  const pbs = (state.snap || {}).playbacks || [], used = pbs.filter((p) => p.n !== n && ((p.stack || []).length || p.name)), free = pbs.find((p) => !(p.stack || []).length && !p.name);
  const go = (to) => run("copy_cue", { playback: n, cues, ...(to ? { to } : {}) }, { toast: true }).then(done);
  return [{ icon: "copy", label: cues.length > 1 ? "Right after them" : "Right after it", run: () => go() },
    ...used.map((p) => ({ icon: (p.stack || []).length ? rigThumb({ cue: p.stack[0].n, playback: p.n }) : "cues", label: `To ${listName(p)}`, hint: `at the end, after ${count((p.stack || []).length, "cue")}`, run: () => go(p.n) })),
    free ? { icon: "plus", label: "To a new cue list", hint: `number ${free.n}`, run: () => go(free.n) } : null];
}

let cueClip = null;                       // cues copied with Ctrl+C: {playback, cues}

// Several cues picked: the bar that changes them all at once.
function pickedBar(n, pb, picked, refresh) {
  const cues = [...picked].sort((a, b) => a - b), rows = pb.stack.filter((c) => picked.has(c.n)), held = Object.keys((((state.snap || {}).programmer) || {}).values || {}).length;
  const set = (what) => run("cues_edit", { playback: n, cues, ...what }, { toast: true }).then(refresh);
  const same = new Set(rows.map((c) => +c.fade_s || 0));
  const fade = h("input.num", { type: "number", min: 0, step: 0.5, value: same.size === 1 ? [...same][0] : "", placeholder: "-", "aria-label": "Seconds they fade in", onchange: () => { if (fade.value !== "") set({ fade: Math.max(0, +fade.value || 0) }); } });
  const gone = () => { picked.clear(); refresh(); };
  return h("div.cl-head.cl-picked", { role: "toolbar", "aria-label": "The cues you picked" },
    h("b", count(cues.length, "cue")),
    h("button.btn.ghost", { type: "button", onclick: () => { if (cues.length === pb.stack.length) picked.clear(); else pb.stack.forEach((c) => picked.add(c.n)); refresh(); } }, cues.length === pb.stack.length ? "None" : "All"),
    h("label.cue-secs", { title: "All of them fade in over this long" }, h("small", "Fade in"), fade, h("i", "s")),
    h("button.btn", { type: "button", onclick: (e) => menu(e.currentTarget, [{ head: "After each of them" },
      { icon: "go", label: "Wait for GO", run: () => set({ follow: 0 }) }, num("The next one by itself", "from the start of the cue", 4, "s", (v) => set({ follow: Math.max(0.1, v) }), { icon: "itself" })]) }, "Then…"),
    h("button.btn", { type: "button", disabled: !held, title: held ? `What is set on ${count(held, "light")} in Program goes into all of them; the rest of each cue stays` : "Set something in Program first: it goes into all of them", onclick: () => set({ do: "add" }) }, "Add the look in Program"),
    h("button.btn", { type: "button", onclick: (e) => { const sel = (state.snap || {}).selected || []; menu(e.currentTarget, [{ head: sel.length ? `Out of these cues, for the ${count(sel.length, "selected light")}` : "Out of these cues, for every light" },
      partKeys("Take out", (k) => set({ do: "take", parts: [k], ...(sel.length ? { heads: sel } : {}) })),
      sel.length ? { icon: "clear", label: "All they do", hint: `the ${count(sel.length, "selected light")} no longer in these cues`, run: () => set({ do: "take", heads: sel }) } : null]); } }, "Take out…"),
    h("button.btn", { type: "button", onclick: () => openSwapColour({ playback: n, cues }) }, "Change a colour…"),
    h("button.btn", { type: "button", onclick: (e) => menu(e.currentTarget, copyTo(n, cues, gone)) }, "Copy…"),
    h("button.btn.danger", { type: "button", title: "Undo brings them back", onclick: () => run("cues_edit", { playback: n, cues, do: "delete" }, { toast: true }).then(gone) }, "Delete"),
    h("span.grow"), h("button.icon-x", { type: "button", title: "Done with them", "aria-label": "Done with these cues", onclick: gone }, "×"));
}

/** A cue list with everything about its cues, kept up to date while it is
 *  on screen: how it plays, and a row per cue. */
export function cueEditor(n) {
  const picked = new Set();
  let lastPick = 0;
  const pick = (c, far) => {
    const on = !picked.has(c);
    for (let k = far && lastPick ? Math.min(c, lastPick) : c; k <= (far && lastPick ? Math.max(c, lastPick) : c); k++) { if (on) picked.add(k); else picked.delete(k); }
    lastPick = c;
    refresh();
  };
  const list = () => ((state.snap && state.snap.playbacks) || []).find((p) => p.n === n) || { n, stack: [] };
  const render = () => {
    const pb = list();
    const stack = pb.stack || [];
    for (const k of picked) if (k > stack.length) picked.delete(k);
    const longest = Math.max(1, ...stack.map((c) => lasts(pb, c)));
    const now = pb.index, next = now >= 0 && now + 1 < stack.length ? now + 1 : now >= 0 && (pb.follow || {}).loop ? 0 : -1;
    const rows = stack.map((c, i) => {
      const nm = h("input", { type: "text", value: c.name || "", placeholder: `Cue ${c.n}`, "aria-label": `The name of cue ${c.n}` });
      nm.addEventListener("change", () => run("rename_cue", { playback: n, cue: c.n, name: nm.value }));
      const when = timing(n, c, () => refresh()), acts = (c.actions || []).length;
      // what is set on this cue and not on most: said, and pressed to change
      const said = (text, items) => h("button.cue-said", { type: "button", onclick: (e) => (typeof items === "function" ? items() : menu(e.currentTarget, items)) }, text);
      const note = async () => { const t = await promptBox(`A note on ${c.name || `cue ${c.n}`}`, "", c.note || "", { ok: "Save", placeholder: "wait for the singer", note: "Whoever plays the show sees it when this cue is next: on Play and on the phone.", maxlength: 200, pic: h("div", rigThumb({ cue: c.n, playback: n })) }); if (t != null) run("cue_set", { playback: n, cue: c.n, note: t }).then(refresh); };
      const more = [
        c.note ? h("button.cue-note", { type: "button", title: "Change the note", onclick: note }, c.note) : null,
        (c.fx || []).length ? h("span.cue-fx", { title: "Effects this cue runs: they stop at the next cue" }, icon("bolt"), c.fx.join(", ")) : null,
        when.said ? said(when.said, [{ head: `Cue ${c.n}: its timing` }, ...when.items]) : null,
        acts ? said(`Also: ${c.actions.map(stepSays).join(", ")}`, () => openCueActions(n, c, refresh)) : null,
        onItsOwn(pb, c) && waitsFor(pb, c) < (+c.fade_s || 0) ? h("span.warn", "The next cue comes before this one has faded in") : null,
        c.block ? h("span", { title: "Nothing carries on from the cues before it" }, "Starts afresh") : null].filter(Boolean);
      const tr = h("tr" + (i === now ? ".sel" : i === next ? ".next" : "") + (picked.has(c.n) ? ".picked" : ""), { draggable: "true", dataset: { cue: c.n, peek: JSON.stringify({ cue: c.n, playback: n }) } },
        h("td.cue-grip", { title: "Press to pick it (Shift: all up to here), drag to move it", onclick: (e) => { if (!e.target.closest("input")) pick(c.n, e.shiftKey); } }, h("input", { type: "checkbox", checked: picked.has(c.n), "aria-label": `Pick cue ${c.n}`, onclick: (e) => pick(c.n, e.shiftKey) }), h("b", c.n),
          i === now ? h("small", "On now") : i === next ? h("small", "Next") : null),
        h("td.cue-pic", rigThumb({ cue: c.n, playback: n })),
        h("td.cue-name", nm, more.length ? h("div.cue-more", ...more) : null, cueTimeline(pb, c, longest)),
        h("td", seconds(c.fade_s ?? 0, `Seconds cue ${c.n} fades in`, (v) => run("edit_cue", { playback: n, cue: c.n, fade: v }).then(refresh))),
        h("td", followCell(n, pb, c, () => refresh())),
        h("td", h("div.row-btns",
          h("button.btn", { type: "button", title: "Play this cue now", onclick: () => run("cue_go", { playback: n, cue: c.n }) }, "Go"),
          // everything else about the cue in one menu
          h("button.btn.ghost.icon", { type: "button", title: "Change, move, time it, delete…", "aria-label": `Cue ${c.n} options`, onclick: (e) => {
            const rec = (mode, more = {}) => () => run("record_cue", { playback: n, cue: c.n, mode, ...more }, { toast: true });
            menu(e.currentTarget, [
              top({ pic: rigThumb({ cue: c.n, playback: n }), name: c.name || `Cue ${c.n}`, small: `Cue ${i + 1} of ${stack.length} · fades in ${c.fade_s ?? 0} s` }),
              { head: "The look in Program" },
              keys([{ icon: "plus", label: "Add to it", title: "What is set there goes in, the rest of the cue stays", run: rec("merge") },
                { icon: "update", label: "Replace it", title: "The cue becomes exactly that look", run: rec("replace") },
                { icon: "before", label: "New cue before", title: "A new cue with that look; the later ones move down", run: rec("insert") },
                pb.tracking ? { icon: "tag", label: "This cue only", title: "It goes in here and doesn't carry on into the next cues", run: rec("merge", { cue_only: true }) } : null]),
              "-",
              { head: "Only a part of it, on the lights in Program" },
              partKeys(c.name || `Cue ${c.n}`, (k) => run("include_cue", { playback: n, cue: c.n, parts: [k] }, { toast: true })),
              "-",
              { icon: "eye", label: "Edit it unseen…", hint: "in the 3D only: the real lights keep what they have", run: () => run("blind", { playback: n, cue: c.n }, { toast: true }) },
              { icon: "note", label: "Note…", hint: c.note || "“wait for the singer”: shown when it is next", run: note },
              { icon: "delay", label: "Its timing…", hint: when.said || "start later, light by light, its parts apart", sub: when.items },
              { icon: "bolt", label: "Do something else with it…", hint: acts ? c.actions.map(stepSays).join(", ") : "press a button, start the timeline, set the tempo", run: () => openCueActions(n, c, refresh) },
              pb.tracking ? sw("Start afresh here", "nothing carries on from the cues before", c.block, (v) => run("cue_set", { playback: n, cue: c.n, block: v }, { toast: true }).then(refresh), { icon: "clear" }) : null,
              "-",
              keys([{ icon: "up", label: "Move up", disabled: i === 0, run: () => run("move_cue", { playback: n, cue: c.n, to: c.n - 1 }).then(refresh) },
                { icon: "caret", label: "Move down", disabled: i === stack.length - 1, run: () => run("move_cue", { playback: n, cue: c.n, to: c.n + 1 }).then(refresh) },
                { icon: "both", label: "Empty cue below", run: () => run("insert_cue", { playback: n, at: c.n + 1 }).then(refresh) },
                { icon: "copy", label: "Copy…", title: "Once more here, or in another cue list", keep: true, run: (b) => menu(b, copyTo(n, [c.n], refresh)) },
                { icon: "bin", label: "Delete", danger: true, title: "Undo brings it back", run: () => run("delete_cue", { playback: n, cue: c.n }).then(refresh) }]),
            ]);
          } }, "⋯"))));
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
    const own = h("input.cl-name", { type: "text", value: pb.name || "", placeholder: listName({ ...pb, name: "" }), maxlength: 40, "aria-label": "The name of this cue list", title: "Its name: click to change it" });
    own.addEventListener("change", () => run("playback_mode", { playback: n, name: own.value.trim() }, { toast: true }));
    return h("div.cl" + (picked.size ? ".picking" : ""),
      picked.size ? pickedBar(n, pb, picked, () => refresh()) : h("div.cl-head", own, h("span.cl-count", `${stack.length} cue${stack.length === 1 ? "" : "s"}`),
        h("div.cl-modes",
          mode("Plays by itself", f.on, "Each cue starts the next one, without GO, after the time beside it", () => set({ on: !f.on }, "follow_set")),
          mode("Loops", f.loop, "After the last cue, the first again", () => set({ loop: !f.loop }, "follow_set")),
          ...[track, dark].filter((x) => x[1]).map((x) => mode(...x)),
          h("button.btn.ghost.icon", { type: "button", title: "More about how it plays", "aria-label": "More about how this list plays", onclick: (e) => menu(e.currentTarget,
            [...[track, dark].map(([label, on, hint, fn]) => sw(label, hint, on, fn)), "-", looks().length ? { icon: "save", label: "Make cues of your looks…", hint: "tap them in the order you play them", run: () => fromLooks(n) } : null, stack.length ? { icon: "colour", label: "Change a colour in the whole show…", hint: "every blue becomes turquoise, seen before and after", run: () => openSwapColour() } : null]) }, "⋯")),
        h("button.btn.primary", { type: "button", title: "The look in Program, as a cue in this list", onclick: () => openCueDialog(n) }, "Record a cue…")),
      rows.length ? h("div.cl-table", h("table.chan-table.cue-table", h("thead", h("tr", h("th.cue-grip", "Cue"), h("th.cue-pic", "Look"), h("th", "Name"), h("th", "Fades in"), h("th", "Then"), h("th", ""))),
        h("tbody", ...rows)))
        : h("div.cl-none", icon("cues"), h("b", "No cues in this list yet"),
          h("span.muted", "Make a look in Program, then record it here. GO plays the cues one after another."),
          h("div.row-btns", looks().length ? h("button.btn.primary", { type: "button", onclick: () => fromLooks(n) }, "Make cues of your looks…") : null, h("button.btn", { type: "button", onclick: () => import("../shell/workspaces.js").then((m) => m.usePage("program")) }, "Open Program"))));
  };
  const body = h("div.cl-box", render());
  // the usual keys, on the cues that are picked (Esc: none of them)
  const onKey = (e) => {
    if (!body.offsetParent || typingInField(e) || document.querySelector(".menu") || [...document.querySelectorAll(".modal-scrim")].some((m) => !m.contains(body))) return;
    const k = e.key.toLowerCase(), ctrl = e.ctrlKey || e.metaKey, cues = [...picked].sort((a, b) => a - b), all = list().stack || [];
    const did = ctrl && k === "a" && all.length ? () => { all.forEach((c) => picked.add(c.n)); refresh(); }
      : ctrl && k === "c" && cues.length ? () => { cueClip = { playback: n, cues }; toast(`${count(cues.length, "cue")} copied: Ctrl+V puts ${cues.length > 1 ? "them" : "it"} in the list you have open`); }
      : ctrl && k === "v" && cueClip ? () => run("copy_cue", { ...cueClip, to: n, at: cues.length ? cues[cues.length - 1] + 1 : all.length + 1 }, { toast: true }).then(refresh)
      : ctrl && k === "d" && cues.length ? () => run("copy_cue", { playback: n, cues }, { toast: true }).then(refresh)
      : !ctrl && (k === "delete" || k === "backspace") && cues.length ? () => run("cues_edit", { playback: n, cues, do: "delete" }, { toast: true }).then(() => { picked.clear(); refresh(); })
      : k === "escape" && cues.length ? () => { picked.clear(); refresh(); } : null;
    if (did) { e.preventDefault(); e.stopImmediatePropagation(); did(); }
  };
  document.addEventListener("keydown", onKey, true);
  // live: redraw when the cue list changes (not while typing in it)
  const sig = () => { const rest = { ...list() }; delete rest.level; const f = { ...(rest.follow || {}) }; delete f.in; return JSON.stringify({ ...rest, follow: f }); };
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
  const offs = [on("snapshot", again), on("lite", again), () => document.removeEventListener("keydown", onKey, true)];
  return body;
}

/** The Cues page at one cue: in sight, and lit for a moment. */
export async function showCue(n, cue) {
  await import("../shell/workspaces.js").then((m) => m.usePage("cues"));
  emit("cuelist", n);
  for (let i = 0; i < 20; i++) {
    const tr = document.querySelector(`#pb-cues tr[data-cue="${cue}"]`);
    if (tr && (tr.dataset.peek || "").includes(`"playback":${n}`)) { tr.scrollIntoView({ block: "center" }); tr.classList.add("found"); setTimeout(() => tr.classList.remove("found"), 2500); return; }
    await new Promise((ok) => setTimeout(ok, 60));
  }
}

/** A cue list in full: on the Build pages it is the Cues page, in Play (and
 *  in the desktop app's windows) a window over the show. */
const looks = () => (state.snap && state.snap.presets) || [];
const fromLooks = (n) => import("../program/wholeshow.js").then((m) => m.openCuesFromLooks(n));
export function openCueList(n) {
  const page = document.body.dataset.page;
  if (page && page !== "play") {
    emit("cuelist", n);
    import("../shell/workspaces.js").then((m) => m.usePage("cues"));
    return;
  }
  const pb = ((state.snap && state.snap.playbacks) || []).find((p) => p.n === n) || { n };
  const close = modal({
    title: listName(pb), wide: true, body: cueEditor(n),
    foot: [h("span.grow"), h("button.btn.primary", { onclick: () => close() }, "Done")],
  });
}
