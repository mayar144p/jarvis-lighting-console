// The rig tools, each where it is wanted rather than on a tab of its own:
//  * Limits and orientation - each light's menu and the side panel's tools:
//    how far an attribute may go, which way pan and tilt run, match with the real light.
//  * The selection's shortcuts - the Lights ⋯: the same type as the
//    first, the movers, the lights with gobos, one light at a time.
import { run } from "./actions.js";
import { patch, selected } from "./store.js";
import { h, modal, toast } from "./ui.js";
import { lightFace } from "./lightwin.js";

// the attributes these lights have (not the fine halves or unused channels)
function rolesOf(heads) {
  const want = new Set(heads);
  const roles = new Set();
  for (const hd of patch()) {
    if (!want.has(hd.head_no)) continue;
    for (const r of hd.map || []) if (!["raw", "unused"].includes(r) && !r.endsWith("_fine")) roles.add(r);
  }
  return [...roles].sort();
}
const NS = "http://www.w3.org/2000/svg";
const words = (r) => ({ dimmer: "Level", pan: "Pan", tilt: "Tilt", ww: "Warm white", cw: "Cold white" }[r] || r.replace(/_/g, " ").replace(/^./, (c) => c.toUpperCase()));

/** Limits and orientation of some lights (the selection by default): each
 *  attribute's allowed stretch between two handles, drawn as the arc a head
 *  may turn through; which way pan and tilt run, as switches. */
export function openLimits(heads = selected()) {
  if (!heads.length) { toast("Select the lights first"); return; }
  const roles = rolesOf(heads), moving = roles.includes("pan") || roles.includes("tilt");
  const first = ["tilt", "pan", "dimmer"].filter((r) => roles.includes(r));
  const order = [...first, ...roles.filter((r) => !first.includes(r))];
  let role = order[0];
  const rows = () => patch().filter((x) => heads.includes(x.head_no));
  const top = () => (role === "dimmer" ? 100 : (rows().find((x) => (x.map || []).includes(`${role}_fine`)) ? 65535 : 255));
  const kept = (r) => { const x = rows().map((y) => (y.limits || {})[r]).find(Boolean); return x || null; };
  const lo = h("input#lim-lo", { type: "range", min: 0, max: 100, step: 0.5, "aria-label": "Lowest" }), hi = h("input#lim-hi", { type: "range", min: 0, max: 100, step: 0.5, "aria-label": "Highest" });
  const track = h("div.lim-track", h("i"), lo, hi), says = h("b"), arc = document.createElementNS(NS, "svg");
  arc.setAttribute("viewBox", "0 0 120 66"); arc.setAttribute("class", "lim-arc");
  const tabs = h("div.chip-row#lim-role"), offs = h("button.btn.ghost", { type: "button", onclick: async () => { await run("clear_limits", { heads, role }, { toast: true }); setTimeout(load, 250); } }, "No limit");
  const sector = (a, b) => { const p = (f) => { const t = Math.PI * (1 - f); return `${(60 + 54 * Math.cos(t)).toFixed(1)} ${(60 - 54 * Math.sin(t)).toFixed(1)}`; };
    return `<path class="all" d="M60 60L${p(0)}A54 54 0 0 1 ${p(1)}Z"/><path class="may" d="M60 60L${p(a)}A54 54 0 0 1 ${p(b)}Z"/>`; };
  const paint = () => {
    const a = +lo.value / 100, b = +hi.value / 100, free = a <= 0 && b >= 1;
    track.firstChild.style.left = `${a * 100}%`; track.firstChild.style.right = `${(1 - b) * 100}%`;
    says.textContent = free ? "No limit" : `${Math.round(a * 100)} to ${Math.round(b * 100)}%`;
    arc.innerHTML = sector(a, b);
    arc.style.display = role === "pan" || role === "tilt" ? "" : "none";
    offs.hidden = !kept(role);
  };
  const load = () => {
    const k = kept(role), t = top();
    lo.value = k && k[0] != null ? (k[0] / t) * 100 : 0; hi.value = k && k[1] != null ? (k[1] / t) * 100 : 100;
    tabs.replaceChildren(...order.map((r) => h("button.chip" + (r === role ? ".on" : ""), { type: "button", onclick: () => { role = r; load(); } }, words(r), kept(r) ? h("i.lim-dot", { title: "It has a limit" }) : null)));
    paint();
  };
  for (const [el, other, sign] of [[lo, hi, 1], [hi, lo, -1]]) {
    el.addEventListener("input", () => { if ((+other.value - +el.value) * sign < 1) el.value = +other.value - sign; paint(); });
    el.addEventListener("change", async () => { const t = top(); await run("set_limits", { heads, role, low: Math.round(+lo.value / 100 * t), high: Math.round(+hi.value / 100 * t) }); setTimeout(load, 250); });
  }
  const turn = (k, label, title) => {
    const box = h("input", { type: "checkbox", checked: rows().length > 0 && rows().every((x) => (x.orient || {})[k]), onchange: () => run("set_orient", { heads, [k]: box.checked }, { toast: true }) });
    return h("label.lim-turn", box, h("b", label), h("small", title));
  };
  load();
  const hd = rows()[0];
  const close = modal({
    title: "Limits and orientation", wide: true,
    body: h("div.lw", h("aside", hd ? lightFace(hd, heads.length > 1 ? `and ${heads.length - 1} more: the same for all` : "") : null),
      h("div.lw-main",
        h("section", h("h3", "How far it may go"), tabs, h("div.lim-set", arc, h("div", h("div.lim-says", says, offs), track,
          h("small", "It holds whatever plays: a cue, a button, an effect.")))),
        moving ? h("section", h("h3", "Which way it runs"),
          turn("invert_pan", "Pan the other way round", "it turns left when it should turn right"), turn("invert_tilt", "Tilt the other way round", "it goes up when it should go down"),
          turn("swap", "Pan and tilt swapped", "it tilts when it should turn")) : null,
        moving ? h("p.muted.small", "Matching works this out by itself: point the real light at a few crosses on the floor, and it lands where the 3D shows.") : null)),
    foot: [moving ? h("button.btn#match-btn", { onclick: () => { close(); import("./matchroom.js").then((m) => m.openMatchRoom(heads)); } }, "Match with the real light…") : null,
      h("span.grow"), h("button.btn", { onclick: () => close() }, "Done")].filter(Boolean),
  });
}

/** Select by kind, one light at a time (the Lights ⋯). */
export function selectItems() {
  const sel = selected();
  return [
    { label: "The same type as the first", hint: sel.length ? "" : "select one first", disabled: !sel.length, run: () => run("select_similar", { head: sel[0] }) },
    { label: "Every moving light", run: () => run("select_query", { role: "pan" }, { toast: true }) },
    { label: "Every light with gobos", run: () => run("select_query", { role: "gobo" }, { toast: true }) },
    "-",
    { label: "One at a time: the next light", disabled: sel.length < 2, run: () => run("select_step", { step: "next" }, { toast: true }) },
    { label: "One at a time: the light before", disabled: sel.length < 2, run: () => run("select_step", { step: "prev" }, { toast: true }) },
    { label: "All of them again", run: () => run("select_step", { step: "all" }, { toast: true }) },
    "-",
  ];
}
