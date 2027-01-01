// The Saved tab: what the show has saved, in five fixed pools, one
// under the other - the looks (everything at once), the colours, the
// positions, the beams and the effects (savedfx.js).  A tile is numbered and named (a colour shows
// its colour, a beam its gobo); tap one and the selection takes it; it is
// lit while the selected lights hold it; right-click to update, rename or
// delete.  Nothing to arrange: each pool has its place.
import { lookThumb, rigThumb } from "../rig/rigthumb.js";
import { state, selected, patch } from "../core/store.js";
import { run } from "../core/actions.js";
import { $, h, menu, modal, toast } from "../core/ui.js";
import { top } from "../core/menuparts.js";
import { changeSaved, deleteSaved, usedItem } from "./whereused.js";
import { goboIcon } from "./goboicon.js";

const POOLS = [["colour", "Colours", "C"], ["position", "Positions", "P"], ["beam", "Beams", "B"]];
const DEFAULTS_LABEL = { colour: "Make the usual colours", position: "Make the usual positions", beam: "Make Narrow / Mid / Wide" };

const snap = () => state.snap || {};
const progVals = () => ((snap().programmer || {}).values) || {};

// Can the selected lights take this palette?  A per-light palette only on
// the lights it was recorded on; any palette only on lights that have its
// channels (no gobo wheel: no gobo palette).  null: nothing selected.
export function paletteFits(p) {
  const sel = selected();
  if (!sel.length) return null;
  const roles = (o) => Object.keys(o || {}).map((r) => r.replace(/@\d+$/, "").replace(/_fine$/, ""));
  for (const n of sel) {
    const head = patch().find((x) => x.head_no === n);
    if (!head) continue;
    const own = p.per ? p.per[String(n)] : p.values;
    if (!own) continue;
    const map = head.map || [];
    if (roles(own).some((r) => map.includes(r)) || (p.hex && map.some((r) => ["red", "cyan", "wheel", "colour_macro"].includes(r)))) return true;
  }
  return false;
}

// a palette is lit when every selected light that it has values for holds them
export function paletteOn(kind, p) {
  const sel = selected();
  if (!sel.length) return false;
  // (the desk knows it for lights that make the colour another way)
  if (((state.snap && state.snap.palettes_on) || []).some(([k, n]) => k === kind && n === p.n)) return true;
  const vals = progVals();
  let any = false;
  for (const n of sel) {
    const head = patch().find((x) => x.head_no === n);
    if (!head) continue;
    const own = (p.per || {})[String(n)] || p.values || {};
    const row = Object.entries(own).filter(([r]) => (head.map || []).includes(r));
    if (!row.length) continue;
    any = true;
    const pv = vals[String(n)] || {};
    if (!row.every(([r, v]) => pv[r] === v)) return false;
  }
  return any;
}

// a beam palette with a gobo in it shows that gobo: its picture on the
// first light it was recorded on that has gobo pictures
function goboOf(p) {
  const rows = Object.entries(p.per || {}).map(([n, v]) => [+n, v]);
  if (!rows.length) rows.push(...patch().map((x) => [x.head_no, p.values || {}]));
  for (const [n, v] of rows) {
    if (!v || !("gobo" in v)) continue;
    const hd = patch().find((x) => x.head_no === n);
    if (!hd || !(hd.gobos || []).length) continue;
    const g = hd.gobos.find((r) => v.gobo >= r[0] && v.gobo <= r[1]);
    // the light's gobo list names only the gobos with a picture: a value
    // on none of them is the open slot (or a spin range) - a clear disc
    return g ? g[2] : "";
  }
  return null;
}

/** What a palette tile shows of it: a colour's colour, a beam's gobo. */
export function paletteSwatch(kind, p) {
  if (kind === "beam") {
    const ref = goboOf(p);
    return ref === null ? null : goboIcon(ref);
  }
  if (kind !== "colour") return null;
  const hex = mixedHex(p.values || {}) || p.hex;
  return hex ? h("i.pool-sw", { style: { background: hex } }) : null;
}

/** The colour a palette's values make on a light that mixes: red, green and
 *  blue, with its white, amber and UV on top (UV reads as violet) - so Pink
 *  is pink beside Magenta, and UV violet beside Blue.  null when it holds
 *  no mix (a colour wheel's step only: its stored colour stands). */
export function mixedHex(v) {
  if (!["red", "green", "blue"].some((r) => typeof v[r] === "number")) {
    // (cyan, magenta and yellow flags: the colour they leave)
    const cmy = ["cyan", "magenta", "yellow"];
    return !cmy.some((r) => typeof v[r] === "number") ? null
      : "#" + cmy.map((r) => (255 - Math.max(0, Math.min(255, +v[r] || 0))).toString(16).padStart(2, "0")).join("");
  }
  const n = (r) => Math.max(0, Math.min(255, +v[r] || 0));
  const w = n("white"), a = n("amber"), u = n("uv");
  const rgb = [n("red") + w + a + u * 0.35, n("green") + w + a * 0.7, n("blue") + w + u];
  const top = Math.max(...rgb);
  const k = top > 255 ? 255 / top : 1;
  return "#" + rgb.map((c) => Math.round(c * k).toString(16).padStart(2, "0")).join("");
}

// the usual palettes, offered only when a light here can do them (no
// "Narrow / Mid / Wide" for a rig with no zoom) - its x puts the offer away
const OFFER_ATTRS = { colour: ["red", "wheel", "cyan", "colour_macro"], beam: ["zoom"], position: ["pan"] };
const canMake = (kind) => patch().some((x) => (x.map || []).some((r) => (OFFER_ATTRS[kind] || []).includes(r))
  && (kind !== "position" || (x.map || []).includes("tilt")));
const noOffer = () => { try { return JSON.parse(localStorage.getItem("haze.dvNoOffer") || "[]"); } catch (e) { return []; } };
const setNoOffer = (v) => { try { localStorage.setItem("haze.dvNoOffer", JSON.stringify(v)); } catch (e) { /* private window */ } };

function paletteMenu(anchor, kind, p) {
  menu(anchor, [
    top({ pic: rigThumb({ palette: p.n, kind }), name: p.name, small: `Saved ${kind}`, rename: (name) => run("palette_edit", { kind, palette: p.n, name }, { toast: true }) }),
    { icon: "update", label: "Update to what the lights do now", hint: "the cues that use it follow", run: () => {
      if (!selected().length) { toast("Select the lights and set them first"); return; }
      changeSaved(kind, p.n, p.name, () => run("record_palette", { kind, palette: p.n, name: p.name }, { toast: true }));
    } },
    usedItem(kind, p.n, p.name),
    "-",
    { icon: "bin", label: "Delete…", danger: true, run: () => deleteSaved(kind, p.n, p.name, () => run("palette_edit", { kind, palette: p.n, delete: true }, { toast: true })) },
  ]);
}

/** Save the selection's colour, position or beam by name (Save…). */
export async function savePalette(kind) {
  if (!selected().length) { toast("Select lights and set them first"); return; }
  // what goes in, as it looks now
  const heads = selected(), rows = heads.map((n) => ({ n, ...(state.looks[n] || {}) }));
  const pic = kind === "beam" ? null : lookThumb(rows.map((x) => [x.n, 1, kind === "colour" ? x.hex || "#ffffff" : "#ffffff", x.pan, x.tilt]));
  const name = h("input", { type: "text", placeholder: { colour: "e.g. Deep blue", position: "e.g. On the crowd", beam: "e.g. Tight" }[kind] || "" });
  const save = async () => {
    if (!name.value.trim()) { name.focus(); return; }
    const r = await run("record_palette", { kind, name: name.value.trim() }, { toast: true });
    if (r.ok) close();
  };
  name.addEventListener("keydown", (e) => { if (e.key === "Enter") save(); });
  const close = modal({ title: `Save this ${kind}`,
    body: h("div.svp", pic, h("p.muted.small", `Of the ${heads.length} light${heads.length === 1 ? "" : "s"} selected. Change it later and every cue that uses it follows.`), h("label.field", h("span", "Name"), name)),
    foot: [h("button.btn", { onclick: () => close() }, "Cancel"), h("button.btn.primary", { onclick: save }, "Save")] });
  setTimeout(() => name.focus(), 30);
}

/** A palette's tile, the same wherever it shows (the Saved pools, the
 *  Colour, Position and Beam tabs): its colour or gobo, its number and name;
 *  lit while the selected lights hold it (a tap takes it off), faded when
 *  they can't take it; right-click: update, rename, delete. */
export function paletteTile(kind, p) {
  const fits = paletteFits(p);
  const on = paletteOn(kind, p);
  const per = p.per ? " (each light keeps its own)" : "";
  return h("button.pool-tile" + (on ? ".on" : "") + (fits === false ? ".na" : ""), {
    type: "button", dataset: { kind, peek: JSON.stringify({ palette: p.n, kind }) }, "aria-pressed": String(on),
    title: fits === false ? `${p.name}${per}: the selected lights can't take it (${p.per ? "it was saved on other lights" : "they have nothing it could change"}) · right-click for more`
      : on ? `${p.name}${per}: on the selected lights - tap to take it off · right-click for more`
        : `${p.name}${per}: tap to put it on the selected lights · right-click for more`,
    onclick: () => {
      if (!selected().length) { toast("Select lights first"); return; }
      if (fits === false) { toast(`${p.name} isn't for the selected lights`); return; }
      if (on) run("clear_attrs", { group: kind, heads: selected() });
      else run("include_palette", { kind, palette: p.n });
    },
    oncontextmenu: (e) => { e.preventDefault(); paletteMenu(e.currentTarget, kind, p); },
  }, kind === "position" ? h("span.pool-pic", rigThumb({ palette: p.n, kind })) : paletteSwatch(kind, p), h("small.pool-n", String(p.n)), h("b", p.name));
}

/** What a pool with nothing in it says. */
export const noneYet = (kind) => h("p.muted.small.pool-none", `None yet: set the ${kind} on some lights, then Save…`);

function poolTiles(kind) {
  const pals = (snap().palettes || {})[kind] || [];
  const tiles = pals.map((p) => paletteTile(kind, p));
  if (!pals.length && canMake(kind) && !noOffer().includes(kind)) {
    const t = h("button.pool-tile.pool-add.pool-offer", { type: "button", title: "For this rig, each light its own values",
      onclick: () => run("palette_defaults", { kind }, { toast: true }) }, DEFAULTS_LABEL[kind]);
    t.append(h("span.pool-x", { role: "button", title: "Don't offer this here", "aria-label": "Don't offer this",
      onclick: (e) => { e.stopPropagation(); setNoOffer([...noOffer(), kind]); t.remove(); } }, "×"));
    tiles.push(t);
  }
  return tiles.length ? tiles : [noneYet(kind)];
}

let lastKey = "";
/** Draw the colour, position and beam pools (the looks pool is the
 *  programmer's: renderLooks). */
export function renderPools(force = false) {
  const box = $("#pools");
  if (!box || box.closest("[hidden]")) return;
  const pals = snap().palettes || {};
  const key = JSON.stringify([pals, selected(), progVals(), noOffer(), patch().length]);
  if (!force && key === lastKey) return;            // the same: tiles stay put under the pointer
  lastKey = key;
  for (const [kind] of POOLS) {
    const tiles = $(`#pool-${kind}`);
    if (tiles) tiles.replaceChildren(...poolTiles(kind));
    const n = $(`#pool-${kind}-n`);
    if (n) n.textContent = String((pals[kind] || []).length);
  }
}
