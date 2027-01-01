// Adding to a page of buttons: ready-made ones, drawn as they will be, for
// the lights picked at the top - carried onto the page, or tapped to go to
// the next empty place (or the one that was pressed).  And whole pages made
// for this rig.  Everything a ready-made one is can be changed afterwards in
// its settings; "Set one up myself" opens those empty.
import { $, h, modal, toast } from "../core/ui.js";
import { run } from "../core/actions.js";
import { state } from "../core/store.js";
import { icon } from "../core/icons.js";
import { desk } from "./quickbuttons.js";
import { carry } from "./qbdrag.js";

const snap = () => state.snap || {};
const COLOURS = [["#ff0000", "Red"], ["#ff5a00", "Orange"], ["#ffb000", "Amber"], ["#ffe600", "Yellow"], ["#00ff40", "Green"], ["#00ffcc", "Turquoise"],
  ["#00c8ff", "Cyan"], ["#0033ff", "Blue"], ["#7a00ff", "Purple"], ["#ff00cc", "Magenta"], ["#ff3c8c", "Pink"], ["#ffffff", "White"]];
const EFFECTS = [["dimmer_chase", "Chase"], ["sparks", "Sparks"], ["pulse", "Pulse"], ["breathe", "Breathe"], ["strobe_random", "Random strobe"],
  ["rainbow", "Rainbow"], ["colour_chase", "Colour chase"], ["alternate", "Two colours"]];
const MOVES = [["circle", "Circle"], ["pan_sweep", "Sweep"], ["tilt_bounce", "Bounce"], ["figure_eight", "Figure 8"], ["fan_pan", "Open and close"]];
const LIGHT = /^(dim|dimmer|intensity|red|green|blue|white|amber|r|g|b|w|a|color|colour|shutter|strobe)/;
const short = (s, n = 24) => String(s).slice(0, n).trim();

// who a button can be for: everyone, the groups, then the kinds of light
function whos() {
  const s = snap(), out = [{ key: "all", name: "All lights", target: { all: true }, heads: (s.patch || []).map((x) => x.head_no) }];
  for (const g of s.groups || []) out.push({ key: `g${g.n}`, name: g.name || `Group ${g.n}`, target: { group: g.n }, group: g.n, colour: g.colour, heads: g.heads || [] });
  const had = new Set(out.map((w) => [...w.heads].sort((a, b) => a - b).join()));
  // (nothing to flash or colour on a fog machine or a flame: those are in More)
  const lamps = new Set((s.patch || []).filter((x) => (x.map || []).some((r) => LIGHT.test(r))).map((x) => x.head_no));
  for (const g of s.auto_groups || []) {
    if (/^type:.*(haze|fog|smoke|laser|spark|flame|co2|confetti)/i.test(g.key) || !(g.heads || []).some((n) => lamps.has(n))) continue;
    if (had.has([...(g.heads || [])].sort((a, b) => a - b).join())) continue;
    out.push({ key: `a${g.key}`, name: String(g.name || g.key).replace(/ · \d+$/, ""), target: { auto: g.key }, heads: g.heads || [] });
  }
  return out;
}
const mapOf = (n) => ((snap().patch || []).find((x) => x.head_no === n) || {}).map || [];
const some = (who, test) => who.heads.some((n) => mapOf(n).some(test));
const isMover = (r) => r === "pan" || r === "tilt";
const lists = () => (snap().playbacks || []).filter((p) => (p.stack || []).length);
const tag = (who) => (who.key === "all" ? "" : ` ${who.name}`);

/** The ready-made ones, by what they are: [[heading, [{button, w, h}]]]. */
function pieces(tab, who) {
  const t = { target: { ...who.target } }, one = (button, w = 1, hgt = 1, row = false) => ({ button, w, h: hgt, row }), tall = Math.max(1, Math.min(3, desk.layout().rows));
  const lvl = who.group ? { what: "group", n: who.group } : who.key === "all" ? { what: "master" } : { what: "lights", mode: "level" };
  const s = snap();
  if (tab === "hits") return [
    ["While held", [one({ kind: "flash", label: short(`Flash${tag(who)}`), level: 100, colour: "#ffffff", ...t }), one({ kind: "strobe", label: short(`Strobe${tag(who)}`), hz: 10, ...t }),
      one({ kind: "strobe", label: short(`Slow strobe${tag(who)}`), hz: 4, ...t }), one({ kind: "kill", label: short(`${who.key === "all" ? "All" : who.name} dark`), ...t })]],
    ["On and off", [one({ kind: "strobe", mode: "latch", label: short(`Strobe${tag(who)} on`), hz: 10, ...t }), one({ kind: "kill", mode: "latch", label: short(`${who.key === "all" ? "All" : who.name} off`), ...t })]],
    ["Every other light", [one({ kind: "flash", label: short(`Flash odd${tag(who)}`), level: 100, colour: "#ffffff", target: { ...who.target, split: "odd" } }), one({ kind: "flash", label: short(`Flash even${tag(who)}`), level: 100, colour: "#ffffff", target: { ...who.target, split: "even" } })]]];
  if (tab === "colours") return [
    ["Stays on: a tap changes to it", COLOURS.map(([c, n]) => one({ kind: "colour", mode: "latch", colour: c, label: short(n + (who.key === "all" ? "" : ` ${who.name}`)), ...t }))],
    ["While held, at full", COLOURS.filter(([, n]) => ["Red", "Blue", "Green", "Magenta", "Amber", "White"].includes(n)).map(([c, n]) => one({ kind: "flash", level: 100, colour: c, label: short(`${n} hit${tag(who)}`), ...t }))]];
  if (tab === "effects") return [
    ["Brightness and colour", EFFECTS.map(([k, n]) => one({ kind: "fx", mode: "latch", fx: k, label: short(n + tag(who)), ...t }))],
    some(who, isMover) ? ["Movement", MOVES.map(([k, n]) => one({ kind: "fx", mode: "latch", fx: k, label: short(n + tag(who)), ...t }))] : null,
    (s.moves || []).length ? ["Your saved effects", s.moves.slice(0, 24).map((m) => one({ kind: "move", mode: "latch", move: m.id, label: short(m.name), ...t }))] : null];
  if (tab === "looks") return [
    (s.presets || []).length ? ["Your saved looks", s.presets.slice(0, 60).map((p) => one({ kind: "preset", preset: p.n, label: short(p.name || `Look ${p.n}`) }))] : null];
  if (tab === "sliders") return [
    [who.key === "all" ? "For everything" : `For ${who.name}`, [one({ kind: "fader", label: short(who.key === "all" ? "Master" : who.name), control: lvl, ...t, ...(who.colour ? { tint: who.colour } : {}) }, 1, tall),
      one({ kind: "fader", label: short(`${who.key === "all" ? "Effect" : who.name} speed`), control: who.key === "all" ? { what: "speed" } : { what: "lights", mode: "speed" }, default: 50, ...t }, 1, tall),
      one({ kind: "fader", label: short(`${who.key === "all" ? "Strobe" : who.name + " strobe"} speed`), control: { what: "lights", mode: "strobe" }, default: 31, ...t }, 1, tall)]],
    who.key === "all" && (s.groups || []).length ? ["Every group", whos().filter((w) => w.group).map((w) => one({ kind: "fader", label: short(w.name), control: { what: "group", n: w.group }, ...(w.colour ? { tint: w.colour } : {}) }, 1, tall))] : null,
    lists().length ? ["Cue lists", lists().map((p) => one({ kind: "fader", label: short(p.name || `Cue list ${p.n}`), control: { what: "playback", n: p.n } }, 1, tall))] : null];
  if (tab === "cues") return [
    ["GO", (lists().length ? lists() : [{ n: 1 }]).map((p) => one({ kind: "go", playback: p.n, label: short(p.name ? `GO ${p.name}` : `GO list ${p.n}`) }))],
    ["What is on, and what comes next", (lists().length ? lists() : [{ n: 1 }]).map((p) => one({ kind: "cuelist", playback: p.n, label: short(p.name || `Cue list ${p.n}`) }, 2, 1))],
    ["Let it go", (lists().length ? lists() : [{ n: 1 }]).map((p) => one({ kind: "release", playback: p.n, label: short(`Release ${p.name || `list ${p.n}`}`) }))]];
  if (tab === "text") {
    const cols = desk.layout().cols, gs = whos().filter((w) => w.group);
    return [
      ["Over some buttons: it gets a low row of its own", [one({ kind: "label", label: "Title", text: "l" }, Math.min(cols, 3), 1, true), one({ kind: "label", label: "Title across the page", text: "l", align: "center" }, cols, 1, true),
        one({ kind: "label", label: "Title on a band", align: "center", fill: "solid", tint: "#3b82f6" }, cols, 1, true)]],
      ["A note, anywhere", [one({ kind: "label", label: "A note: what to watch for, who is on next…", text: "s" }, 2, 1)]],
      ["The name of a row, beside it", [one({ kind: "label", label: "Row", sits: "side" }), ...gs.map((w) => one({ kind: "label", label: short(w.name), sits: "side", ...(w.colour ? { tint: w.colour } : {}) }))]]];
  }
  // more: the pads, what stops things, the special effects, the page's own
  const has = (test) => (s.patch || []).some((x) => (x.map || []).some(test));
  const fx = [];
  if (has((r) => r.startsWith("fx_"))) fx.push(one({ kind: "sfx", mode: "tap", seconds: 1, label: "Fire 1 s", target: { all: true } }), one({ kind: "sfx", label: "Fire (hold)", target: { all: true } }));
  if (has((r) => r === "fog" || r === "fx_fog")) fx.push(one({ kind: "fog", mode: "tap", seconds: 10, label: "Fog 10 s", target: { all: true } }));
  if (has((r) => r.startsWith("laser_"))) fx.push(one({ kind: "laser", label: "Laser (hold)", target: { all: true } }));
  if (fx.length) fx.unshift(one({ kind: "arm", label: "Arm FX" }));
  return [
    ["Pads", [some(who, isMover) ? one({ kind: "xy", label: short(`Aim${tag(who)}`), ...t }, 2, Math.min(2, desk.layout().rows)) : null, one({ kind: "tempo", label: "Tempo" })]],
    ["Stops", [one({ kind: "blackout", label: "Blackout (hold)" }), one({ kind: "estop", label: "Stop effects" })]],
    fx.length ? ["Special effects", fx] : null,
    desk.pages().length > 1 ? ["Other pages", desk.pages().filter(([p]) => p !== desk.page()).slice(0, 12).map(([p, n]) => one({ kind: "page", to_page: p, label: short(n) }))] : null];
}
const TABS = [["hits", "Hits", "flash"], ["colours", "Colours", "drop"], ["effects", "Effects", "wave"], ["looks", "Looks", "bulb"], ["sliders", "Sliders", "sliders"], ["cues", "Cues", "cues"], ["text", "Text", "text"], ["more", "More", "all"]];

let at = 0, whoKey = "all", tabKey = "hits", redraw = null;
/** The Add panel beside the page.  `slot`: where a tapped one goes (0: the
 *  next empty place). */
export function openAdd(slot = 0) {
  at = slot;
  if (redraw) { redraw(); return; }
  const body = h("div.qa"), draw = () => {
    if (!body.isConnected && redraw) return;
    const all = whos(), who = all.find((w) => w.key === whoKey) || all[0], tabs = TABS.filter(([k]) => k !== "looks" || (snap().presets || []).length);
    if (!tabs.some(([k]) => k === tabKey)) tabKey = "hits";
    const old = $(".qa-list", body), top = old && old.dataset.tab === tabKey ? old.scrollTop : 0;
    const noWho = ["looks", "cues", "text"].includes(tabKey);
    body.replaceChildren(
      h("div.qa-tabs", { role: "tablist", "aria-label": "What to add" }, ...tabs.map(([k, n, ic]) => h("button" + (k === tabKey ? ".on" : ""), { type: "button", role: "tab", "aria-selected": String(k === tabKey), onclick: () => { tabKey = k; draw(); } }, icon(ic), h("span", n)))),
      noWho ? null : h("div.qa-who", { role: "group", "aria-label": "For which lights" }, ...all.map((w) => h("button" + (w === who ? ".on" : ""), { type: "button", "aria-pressed": String(w === who), onclick: () => { whoKey = w.key; draw(); },
        style: w.colour ? { "--c": w.colour } : {} }, w.colour ? h("i") : null, w.name))),
      h("div.qa-list", { dataset: { tab: tabKey } }, ...pieces(tabKey, who).filter(Boolean).map(([name, list]) => h("section", h("h4", name), h("div.qa-pieces", ...list.filter(Boolean).map(piece))))),
      h("button.btn.qa-own", { type: "button", onclick: () => desk.openEditor(at || nextFree(), null) }, icon("plus"), "Set one up myself…"));
    $(".qa-list", body).scrollTop = top;
  };
  desk.dockPanel({ title: "Add to this page", body, foot: [], onClose: () => { redraw = null; at = 0; desk.mark(0); }, cls: "adding", stays: true });
  redraw = draw;
  draw();
}
/** The Add panel is open: a press on an empty place only says where. */
export const adding = () => !!redraw;
export const refreshAdd = () => { if (redraw) redraw(); };

function nextFree() {
  const taken = desk.taken();
  for (let s = 1; s <= desk.slots(); s++) if (!taken.has(s)) return s;
  return 0;
}
function piece({ button, w, h: hgt, row }) {
  const el = h("button.qa-piece" + (row ? ".band" : w > 1 ? ".wide" : "") + (hgt > 1 ? ".high" : ""), { type: "button", title: `${button.label}: carry it onto the page, or tap to add it` }, desk.tileOf(button));
  const add = async () => {
    const cols = desk.layout().cols, slot = row ? Math.floor(((at || 1) - 1) / cols) * cols + 1 : at || undefined;     // (a title: over the row picked, else over the first)
    if (!slot && !nextFree()) { toast("This page is full: add a row, or start a new page", "bad"); return; }
    const drawn = desk.next(), r = await run("quick_place", { page: desk.page(), buttons: [{ slot, row, button: { ...button, ...(w > 1 || hgt > 1 ? { w, h: hgt } : {}) } }] });
    at = 0;
    if (r.ok) await drawn;
    desk.placed(r);
    if (r.ok) desk.landed(r.ids[0], true);
  };
  el.addEventListener("pointerdown", (e) => {
    if (e.button !== 0) return;
    // (a finger along the list scrolls it; across, towards the page, carries)
    const s = { x: e.clientX, y: e.clientY };
    if (e.pointerType !== "touch") { e.preventDefault(); carry(e, { el: el.firstChild, w, h: hgt, piece: button, row, tap: add }); return; }
    const look = (ev) => {
      if (ev.pointerId !== e.pointerId) return;
      const dx = Math.abs(ev.clientX - s.x), dy = Math.abs(ev.clientY - s.y);
      if (ev.type !== "pointermove") { off(); if (ev.type === "pointerup") add(); return; }
      if (dx > 8 && dx >= dy) { off(); carry(e, { el: el.firstChild, w, h: hgt, piece: button, row }); } else if (dy > 10) off();
    };
    const off = () => { for (const k of ["pointermove", "pointerup", "pointercancel"]) window.removeEventListener(k, look, true); };
    for (const k of ["pointermove", "pointerup", "pointercancel"]) window.addEventListener(k, look, true);
  });
  el.addEventListener("click", (e) => { if (e.detail === 0) add(); });
  return el;
}

// ------------------------------------------------------------- whole pages
const put = (rowsOf, cols) => rowsOf.flatMap((r, i) => r.map((b, c) => (b ? { slot: i * cols + c + 1, button: b } : null)).filter(Boolean));
function readyPages() {
  const all = whos(), gs = all.filter((w) => w.group), use = (gs.length ? gs : all.slice(1)).slice(0, 7), every = all[0], ls = lists();
  const heading = (w) => ({ kind: "label", label: short(w.name), sits: "side", ...(w.colour ? { tint: w.colour } : {}) });
  const out = [];
  const cs = COLOURS.filter(([, n]) => ["Red", "Amber", "Green", "Cyan", "Blue", "Magenta", "White"].includes(n));
  const colourRow = (w) => [heading(w), ...cs.map(([c, n]) => ({ kind: "colour", mode: "latch", colour: c, label: n, target: { ...w.target } }))];
  out.push({ name: "Colours", says: "a row for everything, and one for each group", cols: 8, rows: Math.max(3, use.length + 1), buttons: put([colourRow(every), ...use.map(colourRow)], 8) });
  const hit = (w) => [heading(w), { kind: "flash", label: "Flash", level: 100, colour: "#ffffff", target: w.target }, { kind: "flash", label: "Odd", level: 100, colour: "#ffffff", target: { ...w.target, split: "odd" } },
    { kind: "flash", label: "Even", level: 100, colour: "#ffffff", target: { ...w.target, split: "even" } }, { kind: "strobe", label: "Strobe", hz: 10, target: w.target }, { kind: "kill", label: "Dark", target: w.target }];
  out.push({ name: "Hits", says: "flash, strobe and dark, a row for each group", cols: 6, rows: Math.max(3, use.length + 1), buttons: put([hit(every), ...use.map(hit)], 6) });
  const slid = [{ kind: "fader", label: "Master", control: { what: "master" } }, ...use.map((w) => ({ kind: "fader", label: short(w.name), control: w.group ? { what: "group", n: w.group } : { what: "lights", mode: "level" }, target: w.target, ...(w.colour ? { tint: w.colour } : {}) })),
    { kind: "fader", label: "Effect speed", control: { what: "speed" }, default: 50 }];
  const sc = Math.max(4, Math.min(12, slid.length));
  out.push({ name: "Sliders", says: "the master, every group, the effects' speed, and a flash under each", cols: sc, rows: 4,
    buttons: [...slid.slice(0, sc).map((b, i) => ({ slot: i + 1, button: { ...b, w: 1, h: 3 } })), { slot: 3 * sc + 1, button: { kind: "flash", label: "Flash all", level: 100, colour: "#ffffff", target: { all: true } } },
      ...use.map((w, i) => ({ slot: 3 * sc + 2 + i, button: { kind: "flash", label: short(`Flash ${w.name}`), level: 100, colour: "#ffffff", target: w.target } })), { slot: 4 * sc, button: { kind: "tempo", label: "Tempo" } }] });
  const fx = [...EFFECTS, ...(some(every, isMover) ? MOVES : [])].map(([k, n]) => ({ kind: "fx", mode: "latch", fx: k, label: n, target: { all: true } }));
  out.push({ name: "Effects", says: "every effect, for all the lights", cols: 5, rows: Math.ceil(fx.length / 5), buttons: fx.map((b, i) => ({ slot: i + 1, button: b })) });
  const ps = (snap().presets || []).slice(0, 12);
  if (ls.length || ps.length) {
    const top = ls.slice(0, 2).flatMap((p, i) => [{ slot: i * 4 + 1, button: { kind: "cuelist", playback: p.n, label: short(p.name || `Cue list ${p.n}`), w: 2, h: 1 } }, { slot: i * 4 + 3, button: { kind: "go", playback: p.n, label: "GO", w: 2, h: 1 } }]);
    const from = top.length ? 8 : 0, n = ps.length;
    out.push({ name: "Cues and looks", says: "your cue lists with their GO, and your saved looks", cols: 8, rows: Math.max(2, (from + Math.ceil(n / 8) * 8) / 8), buttons: [...top, ...ps.map((p, i) => ({ slot: from + i + 1, button: { kind: "preset", preset: p.n, label: short(p.name || `Look ${p.n}`) } }))] });
  }
  return out;
}
/** A new page: empty, made for this rig, or this one again. */
export function openNewPage() {
  const mine = desk.quick().buttons.filter((b) => b.page === desk.page()), lay = desk.layout();
  const list = [{ name: "", title: "Empty", says: "your own, from nothing", cols: lay.cols, rows: lay.rows, buttons: [] },
    ...((snap().patch || []).length ? readyPages() : []),
    ...(mine.length ? [{ copy: true, title: `${desk.pageName(desk.page())} again`, says: "a copy of this page, to change", cols: lay.cols, rows: lay.rows, buttons: mine.map((b) => ({ slot: b.slot, button: b })) }] : [])];
  let pick = list[Math.min(1, list.length - 1)];
  const name = h("input", { type: "text", maxlength: 16, "aria-label": "Name of the page" }), cards = h("div.np-cards", { role: "radiogroup", "aria-label": "What is on it" });
  let typed = false;
  name.addEventListener("input", () => { typed = !!name.value.trim(); });
  const choose = (x) => {
    pick = x;
    [...cards.children].forEach((c, i) => { const on = list[i] === x; c.classList.toggle("on", on); c.setAttribute("aria-checked", String(on)); });
    if (!typed) { name.value = x.name || ""; name.placeholder = x.copy ? `${desk.pageName(desk.page()).slice(0, 11)} copy` : "e.g. Show"; }
  };
  cards.append(...list.map((x) => h("button", { type: "button", role: "radio", onclick: () => choose(x), ondblclick: () => make() },
    desk.pagePic(x.buttons.map(({ slot, button }) => ({ ...button, slot, id: x.copy ? button.id : undefined })), x), h("b", x.title || x.name), h("small", x.says))));
  const make = async () => {
    const n = name.value.trim();
    let r;
    if (pick.copy) { r = await run("quick_page", { page: desk.page(), copy: true }); if (r.ok && n) await run("quick_page", { page: r.page, name: n }); }
    else if (pick.buttons.length) r = await run("quick_place", { new: true, name: n || pick.name, cols: pick.cols, rows: pick.rows, buttons: pick.buttons });
    else { const p = desk.freePage(); r = await run("quick_page", { page: p, name: n || `Page ${p}` }); }
    if (!r.ok) return;
    close();
    desk.setPage(r.page);
  };
  const close = modal({ title: "New page", wide: true, body: h("div.np", cards, h("label.np-name", h("span", "Name"), name)),
    foot: [h("span.grow"), h("button.btn", { type: "button", onclick: () => close() }, "Cancel"), h("button.btn.primary", { type: "button", onclick: make }, "Add this page")] });
  choose(pick);
}
