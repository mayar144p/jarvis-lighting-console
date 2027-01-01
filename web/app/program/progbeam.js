// The Beam tab and every other channel of a light: gobos, prism, strobe, zoom,
// and each channel by its own name.

import { run } from "../core/actions.js";
import { get } from "../core/api.js";
import { icon } from "../core/icons.js";
import { patch, selected, selectionHeads, state } from "../core/store.js";
import { $, count, h, menu, throttle, toast } from "../core/ui.js";
import { openLightTest } from "../shell/dialogs.js";
import { filled, focusPic, frostPic, irisPic, prismPic, zoomPic } from "./beampic.js";
import { goboIcon, goboRef } from "./goboicon.js";
import { renderWheel, slotLabel } from "./progcolour.js";
import { hasSel, sel, tab } from "./programmer.js";

export let attrState = null;                            // every channel of the picked lights, as the desk tells it
let attrTimer = 0;

export const BEAM_ROLES = ["zoom", "focus", "iris", "gobo", "gobo_rot", "prism", "frost", "shutter", "strobe", "prism_rot", "gobo2"];

// ---------------------------------------------------------- attributes
// A mixed selection (movers and PARs...) shows one section per kind of
// light - that model's own controls, sent to those lights only - instead of
// every control any of them has in one list.
let attrKinds = null;          // [{label, heads, state}] when the selection mixes models

function kindsOf(heads) {
  const by = new Map();
  for (const x of heads) {
    const k = `${x.manufacturer}|${x.model}|${x.mode}`;
    if (!by.has(k)) by.set(k, { model: x.model || "Light", label: (x.body && x.body.label) || "", heads: [] });
    by.get(k).heads.push(x.head_no);
  }
  return [...by.values()];
}

export async function loadAttributes() {
  clearTimeout(attrTimer);
  if (!hasSel()) { attrState = null; attrKinds = null; renderAttributes(); return; }
  attrTimer = setTimeout(async () => {
    try {
      attrState = await get("/api/console/attributes?heads=" + sel().join(","));
      const kinds = kindsOf(selectionHeads());
      attrKinds = kinds.length > 1
        ? await Promise.all(kinds.map(async (k) => ({ ...k, state: await get("/api/console/attributes?heads=" + k.heads.join(",")) })))
        : null;
      renderAttributes();
    } catch (e) { /* the grid just stays as it was */ }
  }, 60);
}

const sendAttrNow = (attribute, value, heads) => run("set_attribute", heads ? { attribute, value, heads } : { attribute, value }, { silentError: true });

const sendAttrs = new Map();

const sendAttr = (attribute, value, heads) => {
  const k = attribute + "|" + (heads || []).join(",");
  if (!sendAttrs.has(k)) sendAttrs.set(k, throttle((v, hs) => sendAttrNow(attribute, v, hs), 70));
  sendAttrs.get(k)(value, heads);
};

// ------------------------------------------------------------ the Beam tab
// A block for each thing a beam can do, its choices as pictures: how wide,
// where it is sharp, iris, frost, the strobe; the light's own gobos and
// prism; its other channels.  (The exact values are in the bar along the
// foot, wheels.js.)  Lights of several kinds together: the shape and the
// strobe go to all of them, each with its own values; what only one kind has
// is under that kind's name.
const kindStates = () => (attrKinds && attrKinds.length > 1 ? attrKinds : attrState && attrState.pages ? [{ heads: null, state: attrState }] : []);

const attrsOf = (st) => (st.pages || []).flatMap((p) => p.attrs || []);

// one role on every kind that has it: [{heads, a}] (`role` may be a function of the kind's state)
const eachKind = (role) => kindStates().map((k) => {
  const r = typeof role === "function" ? role(k.state) : role;
  return { heads: k.heads, a: r && attrsOf(k.state).find((x) => x.role === r) };
}).filter((x) => x.a);

const setEach = (rows, valueOf) => Promise.all(rows.map(({ heads, a }) =>
  run("set_attribute", { attribute: a.role, value: valueOf(a), ...(heads ? { heads } : {}) }))).then(loadAttributes);

const clearEach = (rows) => Promise.all(rows.map(({ heads, a }) =>
  run("set_attr_range", { attribute: a.role, clear: true, ...(heads ? { heads } : {}) }))).then(loadAttributes);

const holds = (rows, valueOf) => rows.length > 0 && rows.every(({ a }) => a.set && !a.mixed && a.value === valueOf(a));

const beamTile = (pic, label, on, title, onclick) => h("button.bm-tile" + (on ? ".on" : ""), { type: "button", title, "aria-pressed": String(on), onclick }, pic, h("b", label));

// a block: its name, what it is now, × takes it back
function beamBlock(title, rows, now, ...kids) {
  const set = rows.some(({ a }) => a.set);
  return h("section.bm", h("header.bm-h", h("h3.col-h", title), now ? h("output", now) : null,
    set ? h("button.clr", { type: "button", title: `Take the ${title.toLowerCase()} back`, "aria-label": `Clear ${title.toLowerCase()}`, onclick: () => clearEach(rows) }, "×") : null), ...kids);
}

const isOpenSlot = (s) => /\bopen\b|\bout\b|\boff\b|\bno (function|prism|gobo)\b/i.test(s.name || "") || s.from === 0;

const prismOut = (a) => { const s = (a.slots || []).find(isOpenSlot); return s ? s.value : 0; };

const prismIn = (a) => { const s = (a.slots || []).find((x) => !isOpenSlot(x)); return s ? s.value : 128; };

const share = (f) => (a) => Math.round((a.full || 255) * f);

const SHAPE = [
  ["zoom", "Zoom", [["Narrow", 0], ["Half", 0.5], ["Wide", 1]], zoomPic],
  ["focus", "Focus", [["Near", 0], ["Half", 0.5], ["Far", 1]], focusPic],
  ["iris", "Iris", [["Open", 0], ["Half", 0.5], ["Closed", 1]], irisPic],
  ["frost", "Frost", [["Off", 0], ["Half", 0.5], ["Full", 1]], frostPic]];

function shapeNow(rows) {
  const v = [...new Set(rows.filter(({ a }) => a.set).map(({ a }) => (a.mixed ? "several" : `${Math.round(a.value / (a.full || 255) * 100)}%`)))];
  return v.length > 1 ? "several" : v[0] || "";
}

function strobeSteps(a) {
  const open = a.open ?? 0, lo = Math.max(open + 8, 64);
  return a.steps || { off: open, slow: lo, medium: Math.round((lo + 255) / 2), fast: 250 };
}

// how it strobes: the light's own channel, or the desk switching the light
// on and off - which works on any light, even one whose file is wrong
function strobeBlock() {
  const own = eachKind(strobeRole);
  const seg = (label, title, ...keys) => h("div.bm-line", { title }, h("span.k", label), h("span.seg", ...keys.map(([text, on, onclick, tip]) =>
    h("button" + (on ? ".on" : ""), { type: "button", title: tip || "", "aria-pressed": String(!!on), onclick }, text))));
  const rows = [];
  if (own.length) {
    const off = own.every(({ a }) => !a.set) || holds(own, (a) => strobeSteps(a).off);
    rows.push(seg("Its own", "The light's own strobe channel", ...[["off", "Off"], ["slow", "Slow"], ["medium", "Medium"], ["fast", "Fast"]].map(([k, label]) =>
      [label, k === "off" ? off : !off && holds(own, (a) => strobeSteps(a)[k]), () => setEach(own, (a) => strobeSteps(a)[k])])));
  }
  // (flashes the level, like the Strobe all button)
  const at = (state.snap && state.snap.desk_strobe) || {};
  const now = selectionHeads().map((x) => at[String(x.head_no)] || 0);
  const hz = now.every((v) => v === now[0]) ? now[0] : -1;
  const from = seg("From Haze", "Haze flashes the light's level: works on any light, also when its own strobe doesn't", ...[[0, "Off"], [3, "Slow"], [8, "Medium"], [14, "Fast"]].map(([v, label]) =>
    [label, hz === v, () => run("desk_strobe", { hz: v }).then(loadAttributes), v ? `${v} flashes a second` : ""]));
  if (!own.length) from.querySelector(".k").textContent = "Flashes";
  rows.push(from);
  const first = own.length === 1 && "own_strobe" in own[0].a ? own[0].a : null, head = selectionHeads()[0];
  if (first && head) {
    const use = (v) => () => run("own_strobe", { head: head.head_no, on: v }, { toast: true }).then(loadAttributes);
    const top = first.own_hz ? `up to ${first.own_hz} flashes a second` : "as fast as it goes";
    rows.push(seg("Buttons use", "What a Strobe button (and a strobe-speed fader) uses on every light of this model",
      ["From Haze", !first.own_strobe, use(false), "Haze switches the light on and off: works on any light, 20 flashes a second at most"],
      ["Its own", !!first.own_strobe, use(true), `The light's own strobe, ${top}. Pick it only if Slow, Medium and Fast above really strobe the light`]));
  }
  if (own.length === 1 && head) rows.push(byHand(own[0].a, head));
  return beamBlock("Strobe", own, "", ...rows);
}

// The strobe channel by hand, and the value that opens the shutter: a light
// that stays dark at Full (the line over the tabs says which) is put right
// here once, for every light of its model.
let handOpen = false;

function byHand(a, head, heads = null) {
  const row = attrRow(a, heads), bar = row.querySelector(".hbar");
  return h("details.open-find", { open: handOpen, ontoggle: (e) => { handOpen = e.currentTarget.open; } },
    h("summary", "Stays dark at Full? Set its shutter by hand"), row,
    h("p", a.open_known ? `Haze opens it at ${a.open ?? 0}. If the real light stays dark at Full: put the level up, move the slider until the light comes on, then “This is open”.`
      : "Haze doesn't know what opens its shutter. Put the level up, move the slider until the real light comes on, then “This is open”."),
    h("div.row-btns", h("button.btn.small", { type: "button", title: "Keep this value: every light of this model opens at it",
      onclick: () => run("remember_open", { head: head.head_no, value: +bar.getAttribute("aria-valuenow") }, { toast: true }).then(loadAttributes) }, "This is open"),
    h("button.btn.small", { type: "button", title: "Haze steps through it with you", onclick: () => openLightTest(head) }, "Test this light…")));
}

function renderBeamQuick() {
  const box = $("#beam-quick");
  if (!hasSel()) {
    box.replaceChildren(h("div.bm-none", h("h3", "Select some lights first"),
      h("p.muted", "Zoom, focus, gobos, prism and strobe: what the lights you pick can do comes here."),
      h("div.bm-tiles", { "aria-hidden": "true" }, ...[0.05, 0.35, 0.7, 1].map((f) => h("span.bm-tile", zoomPic(f))))));
    return;
  }
  const blocks = [];
  for (const [role, label, steps, pic] of SHAPE) {
    const rows = eachKind(role);
    if (rows.length) blocks.push(beamBlock(label, rows, shapeNow(rows), h("div.bm-tiles", ...steps.map(([name, f]) =>
      beamTile(pic(f), name, holds(rows, share(f)), "", () => setEach(rows, share(f)))))));
  }
  // a prism: in or out (one kind of light whose file names its facets has them beside its gobos)
  const prism = eachKind("prism").filter(({ heads, a }) => heads || !(a.slots || []).length);
  if (prism.length) blocks.push(beamBlock("Prism", prism, "", h("div.bm-tiles",
    beamTile(prismPic(false), "Out", holds(prism, prismOut), "", () => setEach(prism, prismOut)),
    beamTile(prismPic(true), "In", holds(prism, prismIn), "", () => setEach(prism, prismIn)))));
  box.replaceChildren(...(blocks.length ? [h("div.bm-shapes", ...blocks)] : []), strobeBlock());
}

// a slot's name as a gobo's: "GoboShake Wheel Slot 3" and "Gobo 3 shake" -> "3 shake"
const goboName = (s) => { const t = slotLabel(s.name).replace(/^gobo\s+(?=\d)/i, ""); return t.length > 24 ? `${t.slice(0, 23)}…` : t; };

// (the wheel turning by itself: words, not a gobo's picture)
const TURN_RE = /rotat|continuous|\bstop\b|\bspin|scroll|rainbow/i;

const GOBO_TITLE = { gobo: "Gobo", gobo2: "Gobo 2", gobo_rot: "Rotating gobo", gobo2_rot: "Rotating gobo 2" };

// what lights of one kind have of their own: {pics: gobos and prism, rows:
// the other channels} - `heads` when there are other kinds in the selection
function kindBlocks(st, heads) {
  const attrs = placed(st).beam, pics = [], rows = [], one = (a) => [{ heads, a }];
  const send = (a, v) => () => setEach(one(a), () => v);
  const at = (a, s) => a.set && !a.mixed && a.value >= s.from && a.value <= s.to;
  const done = new Set(["zoom", "focus", "iris", "frost", strobeRole(st)]);
  for (const a of attrs) {
    const slots = a.slots || [];
    // (some files put a wheel of turning gobos on the channel that turns them)
    const wheel = /^gobo2?$/.test(a.role) || (/^gobo2?_rot$/.test(a.role) && slots.filter((s) => /^gobo\s*\d/i.test(s.name || "")).length > 2);
    if (wheel) {
      done.add(a.role);
      const own = a.role, turns = slots.filter((s) => TURN_RE.test(s.name || "")), tiles = slots.length
        ? slots.filter((s) => !turns.includes(s)).map((s) => beamTile(goboIcon(/_rot$/.test(own) ? s.img || (isOpenSlot(s) ? "" : "-") : goboRef(a.role, s)), goboName(s), at(a, s), `${s.name} - DMX ${s.from}-${s.to}`, send(a, s.value)))
        : Array.from({ length: 8 }, (_, i) => beamTile(goboIcon(i ? "-" : ""), i ? String(i) : "Open", a.set && a.value === i * 16 + 8, `DMX ${i * 16 + 8}: the file doesn't list this light's gobos, so these are guesses`, send(a, i * 16 + 8)));
      pics.push(beamBlock(GOBO_TITLE[a.role], one(a), a.mixed ? "several" : "", h("div.bm-tiles.gobos", ...tiles),
        turns.length ? h("div.chip-row.bm-turns", ...turns.map((s) => h("button.chip" + (at(a, s) ? ".on" : ""), { type: "button", title: `DMX ${s.from}-${s.to}`, onclick: send(a, s.value) }, s.name))) : null,
        !slots.length && !heads ? h("div.wheel-teach", h("span", "The fixture file doesn't name these gobos."),
          h("button.linkish", { type: "button", title: "Step through them on the real light and name each one (once for this model)",
            onclick: () => import("./teachwheel.js").then((m) => m.openTeachWheel(a.role, loadAttributes)) }, "Name them…")) : null));
      if (a.role === "gobo") pics.push(goboStandin(heads));
    } else if (a.role === "prism") {
      done.add(a.role);
      if (!heads && slots.length) pics.push(beamBlock("Prism", one(a), "", h("div.bm-tiles", ...slots.map((s) => beamTile(prismPic(!isOpenSlot(s)), slotLabel(s.name), at(a, s), `${s.name} - DMX ${s.from}-${s.to}`, send(a, s.value))))));
    } else if (/^(gobo2?|prism)_rot$/.test(a.role)) {
      // which way and how fast when its file says; else the bar along the foot has it
      const r = rotateRow(a, heads);
      if (r) { done.add(a.role); pics.push(r); } else if (a.role !== "gobo2_rot") done.add(a.role);
    }
  }
  const rest = attrs.filter((a) => !done.has(a.role)), main = rest.filter((a) => !isAdvanced(a)), adv = rest.filter(isAdvanced);
  if (main.some((a) => /program|auto|macro|show|sound/i.test(a.name || ""))) rows.push(PROGRAM_NOTE());
  rows.push(...main.map((a) => attrRow(a, heads)));
  const gate = heads && attrs.find((a) => a.role === strobeRole(st));
  if (gate && !gate.open_known) rows.push(byHand(gate, patch().find((x) => x.head_no === heads[0]), heads));
  if (adv.length) rows.push(foldOf(`adv|${(heads || []).join()}`, "details.attr-adv", h("summary", { title: adv.map((a) => a.name || attrName(a.role)).join(", ") }, "Advanced", h("small", count(adv.length, "channel"))), ...adv.map((a) => attrRow(a, heads))));
  return { pics: pics.filter(Boolean), rows };
}

const PROGRAM_NOTE = () => h("p.attr-note", "The light runs its own programs itself: the 3D can't know what they do, so it shows a slow colour cycle and marks the light ▶ with the program's name.");

// its file has no gobo pictures: the 3D draws stand-ins - the maker's own
// GDTF (GDTF Share) usually has them
function goboStandin(heads) {
  const nums = new Set(heads || selected());
  const drawn = patch().filter((x) => nums.has(x.head_no) && (x.gobos || []).some((g) => g[2] === "-"));
  return drawn.length ? h("div.wheel-teach.gobo-standin", h("span", { title: `${[...new Set(drawn.map((x) => x.model))].join(", ")}: the 3D draws stand-ins` }, "Its fixture file has no gobo pictures."),
    h("button.linkish", { type: "button", onclick: () => import("../view3d/stagepanel.js").then((m) => m.realBodies()) }, "Get the maker's gobos")) : null;
}

// Which tab a channel is on: by what it does, not by where the fixture file
// lists it (a second colour wheel on Colour, how fast it moves on Position)
const COLOUR_RE = /colou?r|\bct[obc]\b|\bcmy\b|\bhue\b/i, MOVE_RE = /\bpan\b|\btilt\b|\bp\/t\b|movement|move speed/i;

function placed(st) {
  const out = { colour: [], position: [], beam: [] };
  for (const page of st.pages || []) {
    if (page.page === "intensity") continue;
    for (const a of page.attrs || []) {
      if (["red", "green", "blue", "pan", "tilt", "pan_fine", "tilt_fine"].includes(a.role) || /^(laser|fx)_|^fog$/.test(a.role)) continue;
      const name = a.name || "";
      const to = /^gobo/.test(a.role) || isAdvanced(a) ? "beam" : page.page === "colour" || ["cto", "wheel2", "macro", "lime"].includes(a.role) ? "colour" : page.page === "position" ? "position"
        : page.page === "other" && MOVE_RE.test(name) ? "position" : page.page === "other" && COLOUR_RE.test(name) ? "colour" : "beam";
      out[to].push(a);
    }
  }
  return out;
}

// While a bar is held, a live update must not rebuild the list: the bar
// under the pointer would be replaced and the drag would stop mid-way.
let attrHeld = false;

let attrKey = "";

// a fold keeps open or closed while the values under it change
const folds = new Map();

const foldOf = (key, tag, summary, ...kids) => h(tag, { open: folds.get(key) ?? false, ontoggle: (e) => folds.set(key, e.currentTarget.open) }, summary, ...kids);

function renderAttributes() {
  if (attrHeld) return;
  // (each channel's own full: the bar along the foot shows its share of it)
  state.attrFull = Object.fromEntries(attrState && attrState.pages ? attrsOf(attrState).map((a) => [a.role, a.full || 255]) : []);
  if (tab === "laser" || tab === "sfx") import("./fxpanel.js").then((m) => m.renderFxPane(tab, attrState));
  renderWheel();
  const key = JSON.stringify([tab, sel(), attrState, attrKinds, (state.snap && state.snap.desk_strobe) || {}, handOpen,
    selectionHeads().map((x) => (x.gobos || []).map((g) => g[2])), ((state.snap && state.snap.venue) || {}).zones || []]);
  if (key === attrKey) return;                     // (the same: the key under the pointer stays)
  attrKey = key;
  if (tab === "colour") $("#colour-attrs").replaceChildren(...placeRows("colour"));
  if (tab === "position") $("#pos-attrs").replaceChildren(...placeRows("position"));
  if (tab !== "beam") return;
  renderBeamQuick();
  const gobos = $("#beam-gobo"), box = $("#attr-list");
  if (!attrState || !attrState.pages) { gobos.replaceChildren(); box.replaceChildren(); return; }
  if (!(attrKinds && attrKinds.length > 1)) {
    const k = kindBlocks(attrState, null);
    gobos.replaceChildren(...k.pics);
    box.replaceChildren(...(k.rows.length ? [h("h3.col-h", "More channels"), ...k.rows] : []));
    return;
  }
  // several kinds of light: each kind's own under its name (its gobos, its other channels)
  const kinds = attrKinds.map((k) => ({ ...k, ...kindBlocks(k.state, k.heads) })), some = kinds.filter((k) => k.pics.length || k.rows.length), none = kinds.filter((k) => !some.includes(k));
  gobos.replaceChildren();
  box.replaceChildren(...(some.length ? [h("h3.col-h", "Only on some of them")] : []), ...some.map((k, i) => {
    const key2 = `kind|${k.model}`;
    if (!folds.has(key2)) folds.set(key2, some.length < 3 && !i);
    return foldOf(key2, "details.attr-kind", h("summary", h("b", `${k.heads.length} × ${k.model}`),
      h("small", [k.pics.length ? "gobos, prism" : "", k.rows.length ? "channels" : ""].filter(Boolean).join(", "))), ...k.pics, ...k.rows);
  }), some.length && none.length ? h("p.attr-note", `Nothing more on ${none.map((k) => `${k.heads.length} × ${k.model}`).join(", ")}.`) : "");
}

// a light's other colour channels (Colour), its own movement channels (Position)
function placeRows(where) {
  const out = [], kinds = kindStates();
  for (const k of kinds) {
    // (what the tab has already: the added white, amber, UV; the flags in the bar at the foot)
    const has = new Set(["white", "amber", "uv", "lime", "cyan", "magenta", "yellow"]);
    const list = placed(k.state)[where].filter((a) => !has.has(a.role) && !/_fine$/.test(a.role));
    if (!list.length) continue;
    const keep = where === "position" ? zoneKeepRow(list, k.heads) : null;
    if (kinds.length > 1) out.push(h("div.attr-page", `${k.heads.length} × ${k.model}`));
    if (list.some((a) => a.name && /program|auto|macro|show|sound/i.test(a.name))) out.push(PROGRAM_NOTE());
    if (keep) out.push(keep);
    out.push(...list.map((a) => attrRow(a, k.heads)));
  }
  if (!out.length) return [];
  return [h("h3.col-h", where === "colour" ? "More colour channels" : "How they move"), ...out];
}

// A light's own movement program (Built-In Auto Tilt...) moves the head
// by itself - the desk can't keep that on a zone.  "Keep it on" hands the
// movement to the desk: the light's own movement program goes to its "no
// function", and the desk moves the light inside the zone (roam for a light
// that pans and tilts, a bounce across the floor for one that only tilts).
// Its other programs (heads on / off, colour programs) keep running.
const OWN_MOVE_RE = /auto ?(tilt|pan)|continuous (pan|tilt)|(pan|tilt) (rotat|spin)|built.?in.*(tilt|pan|move)|(pan|tilt).*(auto|program|macro)|movement (program|macro)/i;

const OFF_SLOT_RE = /no function|\boff\b|\bstop\b|disabled?|^0$/i;

function zoneKeepRow(attrs, heads) {
  const zones = [...new Map((((state.snap && state.snap.venue) || {}).zones || []).map((z) => [z.kind, z.name || z.kind])).entries()];
  const moving = attrs.filter((a) => OWN_MOVE_RE.test(a.name || "") && !/speed|sens/i.test(a.name || ""));
  const nums = heads || selected();
  const lights = patch().filter((x) => nums.includes(x.head_no));
  const both = lights.some((x) => x.map.includes("pan") && x.map.includes("tilt"));
  const tilt = lights.some((x) => x.map.includes("tilt"));
  if (!zones.length || !moving.length || !(both || tilt)) return null;
  const go = async (kind, name) => {
    for (const a of moving) {
      const off = (a.slots || []).find((sl) => OFF_SLOT_RE.test(sl.name || ""));
      await sendAttrNow(a.role, off ? off.from : 0, heads);
    }
    if (both) await run("roam", { zones: [kind], heads: nums, speed: 1 }, { toast: true });
    else {
      const across = lights.some((x) => x.map.filter((r) => r === "tilt").length > 1);
      await run("run_fx", { name: "tilt_bounce", heads: nums, across, params: { zone: kind, size: 40, speed: 0.125 } }, { toast: true });
    }
    toast(`${name}: Haze moves ${nums.length === 1 ? "this light" : "these lights"} there now. Stop it on the Effects tab.`);
    loadAttributes();
  };
  return h("div.attr-keep",
    h("div.bm-line", h("span.k", "Keep it on"), h("span.chip-row", ...zones.map(([k, name]) => h("button.chip", {
      title: `Turn the light's own ${moving.map((a) => (a.name || "").toLowerCase()).join(" / ")} off and let Haze move it inside the ${name}`,
      onclick: () => go(k, name) }, name)))),
    h("p.attr-note", `${moving.map((a) => a.name).join(", ")} moves the light by itself, anywhere. “Keep it on” lets Haze move it instead, `
      + "inside the zone you pick; its other programs keep running."));
}

// What an operator calls each role (the raw role name is the tooltip).
const ATTR_NAMES = {
  wheel: "Colour wheel", wheel2: "Colour wheel 2", gobo: "Gobo", gobo2: "Gobo 2", gobo_rot: "Gobo rotate",
  gobo2_rot: "Gobo 2 rotate", prism: "Prism", prism_rot: "Prism rotate", focus: "Focus", zoom: "Zoom",
  iris: "Iris", frost: "Frost", speed: "Move speed", shutter: "Shutter", strobe: "Strobe", cto: "Colour temp",
  white: "White", amber: "Amber", uv: "UV", lime: "Lime", cyan: "Cyan", magenta: "Magenta", yellow: "Yellow",
  control: "Control", fx_mode: "Mode", fx_param: "Setting", macro: "Macro", animation: "Animation",
};

const attrName = (role) => ATTR_NAMES[role] || (/^aux\d+$/.test(role) ? `Unnamed channel ${role.slice(3)}` : "") || role.replace(/_/g, " ").replace(/^./, (c) => c.toUpperCase());

const slotAt = (a, v) => (a.slots || []).find((s) => v >= s.from && v <= s.to) || null;

// a wheel of whites (warm, cold, CTO...) is white presets, not a colour wheel
export function whitesOnly(slots) {
  return (slots || []).length > 1 && slots.every((s) => /white|open|\bk\b|\d{4}\s*k|cto|ctb|warm|cool|cold|daylight|tungsten/i.test(s.name || "")
    || (s.hex && (() => { const n = parseInt(s.hex.slice(1), 16); const r = n >> 16, g = (n >> 8) & 255, b = n & 255; return Math.min(r, g, b) > 150; })()));
}

const TEACHABLE = new Set(["wheel", "wheel2", "gobo", "gobo2", "prism"]);

const ADVANCED_RE = /lamp|reset|fan|maint|display|dimmer ?curve|dim(mer)? mode|control|service|auto ?test|pan\/tilt ?mode|blackout while/i;

const isAdvanced = (a) => a.role === "control" || /_fine$/.test(a.role) || ADVANCED_RE.test(a.name || "");

// a rotation channel (gobo / prism spin) as ↺ ■ ↻ and slow -> fast, when
// its ranges say which way; else null and it stays a plain slider
const slowFirstName = (text) => !/decreas|fast\s*(to|->|→|-)\s*slow/i.test(text || "");

function rotateRow(a, heads) {
  const slots = a.slots || [];
  const ccw = slots.find((x) => /counter|anti|ccw|left/i.test(x.name));
  const cw = slots.find((x) => x !== ccw && /clockwise|\bcw\b|right/i.test(x.name));
  if (!ccw || !cw) return null;
  const stop = slots.find((x) => /stop|no rot|off|index|^0$/i.test(x.name));
  const cur = a.value;
  const dir = cur == null ? 0 : cur >= ccw.from && cur <= ccw.to ? -1 : cur >= cw.from && cur <= cw.to ? 1 : 0;
  const speed = h("input", { type: "range", min: 0, max: 100, value: 40, title: "Speed" });
  const inRange = (slot, s01) => { const f = slowFirstName(slot.name) ? s01 : 1 - s01; return Math.round(slot.from + f * (slot.to - slot.from)); };
  let d = dir;
  const send = (to) => {
    d = to;
    const v = to === 0 ? (stop ? stop.value : 0) : inRange(to < 0 ? ccw : cw, +speed.value / 100);
    sendAttrNow(a.role, v, heads);
    for (const b of row.querySelectorAll(".seg button")) b.classList.toggle("on", +b.dataset.d === to);
  };
  speed.addEventListener("input", () => { if (d) sendAttr(a.role, inRange(d < 0 ? ccw : cw, +speed.value / 100), heads); });
  const b = (label, to, title) => h("button" + (dir === to ? ".on" : ""), { type: "button", title, "aria-label": title, "data-d": to, onclick: () => send(to) }, label);
  const row = h("div.attr-rot", h("label", { title: a.role }, a.name || attrName(a.role)),
    h("span.seg", b("↺", -1, "Turn counter-clockwise"), b("■", 0, "Stop"), b("↻", 1, "Turn clockwise")),
    h("span.attr-speed", h("small", "Slow"), filled(speed), h("small", "Fast")));
  return row;
}

const strobeRole = (st) => {
  const roles = (st.pages || []).flatMap((p) => (p.attrs || []).map((a) => a.role));
  return ["strobe", "shutter"].find((x) => roles.includes(x)) || "";
};

const RANGE_RE = /rotat|speed|slow|fast|index|adjust|%|°|\bto\b|->|→|\d\s*-\s*\d/i;

function attrRow(a, heads = null) {
  if (/_rot$/.test(a.role) || (/^aux\d+$/.test(a.role) && /rotat/i.test(a.name || ""))) {
    const r = rotateRow(a, heads);
    if (r) return r;
  }
  const full = a.full || 255, slots = a.slots || [];
  const val = a.value === null || a.value === undefined ? null : a.value;
  const pct = (v) => (v / full * 100) + "%";
  const fill = h("div.fill", { style: { width: val === null ? "0%" : pct(val) } });
  const knob = h("div.knob", { style: { left: val === null ? "0%" : pct(val) }, hidden: val === null });
  const bar = h("div.hbar", { tabindex: 0, role: "slider", "aria-label": attrName(a.role), "aria-valuemin": 0,
    "aria-valuemax": full, "aria-valuenow": val ?? 0, title: "Drag, or use the arrow keys (Shift = 10). Double-click to clear." }, fill, knob);
  // two or three plain positions (a mode, a prism in or out): a key for each
  const few = slots.length > 1 && slots.length <= 3 && !slots.some((s) => RANGE_RE.test(s.name || ""));
  const show = (v) => (slots.length ? (slotAt(a, v) || {}).name || `DMX ${Math.round(v)}` : full > 255 ? `${Math.round(v / full * 100)}%` : String(Math.round(v)));
  const out = h("output", { title: val === null ? "" : `DMX ${Math.round(val)}` },
    val === null ? "–" : a.mixed ? "several" : show(val));
  const clear = () => run("set_attr_range", heads ? { attribute: a.role, clear: true, heads } : { attribute: a.role, clear: true }).then(loadAttributes);
  const row = h("div.attr" + (a.set ? ".set" : "") + (a.partial ? ".partial" : ""), { dataset: { role: a.role } },
    h("label", { title: a.partial ? `${a.role}: only ${a.heads} of the selection have it` : a.role },
      a.role === "wheel" && whitesOnly(a.slots) ? "White presets" : a.name && a.name !== a.role ? a.name : attrName(a.role)),
    few ? null : bar, few ? h("span.seg.attr-seg", ...slots.map((s) => h("button" + (val !== null && !a.mixed && val >= s.from && val <= s.to ? ".on" : ""), { type: "button",
      title: `DMX ${s.from}-${s.to}`, onclick: () => { sendAttrNow(a.role, s.value, heads).then(loadAttributes); } }, s.name))) : slots.length ? h("button.attr-pick", { type: "button", title: "Pick what the light does here", onclick: (e) => pickSlot(e.currentTarget) }, out, icon("caret")) : out,
    h("button.clr", { title: "Remove from the programmer", onclick: clear }, "×"));
  let cur = val ?? 0;
  const apply = (v) => {
    cur = Math.max(0, Math.min(full, Math.round(v)));
    fill.style.width = pct(cur);
    knob.style.left = pct(cur);
    knob.hidden = false;
    out.textContent = show(cur);
    out.title = `DMX ${cur}`;
    bar.setAttribute("aria-valuenow", cur);
    row.classList.add("set");
    sendAttr(a.role, cur, heads);
  };
  const fromPointer = (e) => {
    const r = bar.getBoundingClientRect();
    apply(Math.max(0, Math.min(1, (e.clientX - r.left) / r.width)) * full);
  };
  let dragging = false;
  // a finger: the bar only takes over once it moves sideways (8 px) - a
  // finger scrolling the list up or down passes through and changes nothing
  // (these values go straight to the lights); a tap still sets the value
  let touch = null;
  const start = (e) => {
    dragging = true;
    attrHeld = true;
    bar.setPointerCapture(e.pointerId);
    row.classList.add("drag");
    fromPointer(e);
  };
  bar.addEventListener("pointerdown", (e) => {
    if (e.pointerType === "touch") { touch = { id: e.pointerId, x: e.clientX, y: e.clientY }; return; }
    e.preventDefault();                     // no text selection, and keep focus for the arrow keys
    bar.focus({ preventScroll: true });
    start(e);
  });
  bar.addEventListener("pointermove", (e) => {
    if (dragging) { fromPointer(e); return; }
    if (!touch || e.pointerId !== touch.id) return;
    const dx = Math.abs(e.clientX - touch.x), dy = Math.abs(e.clientY - touch.y);
    if (dy > 8 && dy > dx) { touch = null; return; }       // a scroll
    if (dx > 8) { touch = null; start(e); }
  });
  bar.addEventListener("pointerup", (e) => {
    if (touch && e.pointerId === touch.id && !dragging) { touch = null; fromPointer(e); setTimeout(loadAttributes, 250); }
  });
  bar.addEventListener("pointercancel", () => { touch = null; });
  const end = () => {
    if (!dragging) return;
    dragging = false;
    attrHeld = false;
    attrKey = "";
    row.classList.remove("drag");
    setTimeout(loadAttributes, 250);
  };
  bar.addEventListener("pointerup", end);
  bar.addEventListener("pointercancel", end);
  bar.addEventListener("lostpointercapture", end);
  bar.addEventListener("dblclick", clear);
  let keyT = 0;
  bar.addEventListener("keydown", (e) => {
    const step = e.shiftKey ? 10 : 1;
    const d = { ArrowRight: step, ArrowUp: step, ArrowLeft: -step, ArrowDown: -step }[e.key];
    if (e.key === "Home") apply(0);
    else if (e.key === "End") apply(full);
    else if (d) apply(cur + d);
    else return;
    e.preventDefault();
    clearTimeout(keyT);
    keyT = setTimeout(loadAttributes, 600);
  });
  // a channel the file names the steps of: pick one by name, or slide through them
  function pickSlot(anchor) {
    const lit = (s) => row.classList.contains("set") && !a.mixed && cur >= s.from && cur <= s.to, dots = slots.some((s) => s.hex), gobos = /^gobo/.test(a.role) && !/_rot$/.test(a.role);
    menu(anchor, slots.map((s) => ({ label: `${lit(s) ? "✓ " : "  "}${s.name}`, hint: s.from === s.to ? `${s.from}` : `${s.from}–${s.to}`, icon: gobos ? goboIcon(goboRef(a.role, s)) : null, swatch: dots ? s.hex || "transparent" : null,
      run: () => { apply(s.value); attrKey = ""; setTimeout(loadAttributes, 150); } })));
  }
  if (slots.length) row.classList.add(few ? "choice" : "named");
  if (TEACHABLE.has(a.role) && !slots.length && !a.mixed) {
    return h("div.attr-wrap", row, h("div.wheel-teach", h("span", "The fixture file doesn't name its steps."), h("button.linkish", {
      type: "button", title: "Step through it on the real light and name each one (once for this model)",
      onclick: () => import("./teachwheel.js").then((m) => m.openTeachWheel(a.role, loadAttributes)),
    }, "Name them…")));
  }
  return row;
}
