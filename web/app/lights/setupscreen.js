// The Lights page: the patch, as pictures (each kind of light once, with its
// lights by number and address) or as a table (every light on one line), with
// each universe drawn under it - and on the right the selected light: what
// it is, where it hangs, its name, mode, address and which way it is hung.
import { h, menu, toast, confirmBox } from "../core/ui.js";
import { state, on, selected } from "../core/store.js";
import { run } from "../core/actions.js";
import { get } from "../core/api.js";
import { rowMenu, foldMenu, selGroupMenu, atPointer, shortName, patchCleanup, isFx } from "./fixtures.js";
import { groupColour } from "../play/groupcolour.js";
import { cards } from "../core/menuparts.js";
import { lightPic } from "./lightpics.js";
import { rigScene, drawRoom, drawLights } from "../rig/rigpic.js";

const snap = () => state.snap || {};
const patch = () => snap().patch || [];
const sel = () => new Set(selected());
const addr = (hd) => `${hd.universe}.${String(hd.address).padStart(3, "0")}`;
const lastAddr = (hd) => `${hd.universe}.${String(hd.address + Math.max(1, hd.channels || 1) - 1).padStart(3, "0")}`;
const lazy = (mod, fn, ...args) => () => import(mod).then((m) => m[fn](...args));
const maker = (hd) => { const b = hd.body || {}; return b.brand_name && b.brand_name !== "Generic" ? b.brand_name : hd.manufacturer || ""; };
const kindOf = (hd) => (hd.body && hd.body.label) || "";
const moving = (hd) => (hd.map || []).includes("pan") || (hd.map || []).includes("tilt");

/** Draw the Lights page (again whenever the show changes). */
export function paintSetupScreen(box) {
  let grid = box.querySelector(":scope > .su-grid");
  if (!grid) {
    grid = h("div.su-grid",
      h("section.su-patch", { "aria-label": "Patch" },
        h("div.su-head",
          h("h2.page-title", "Lights"),
          h("button.btn.primary", { type: "button", onclick: lazy("../shell/dialogs.js", "openAddDialog") }, "+ Add lights"),
          h("button.btn", { type: "button", "aria-haspopup": "menu", onclick: (e) => importMenu(e.currentTarget) }, "Import ▾"),
          h("button.btn", { type: "button", title: "Every light from 1.001 on, no gaps or overlaps (Undo takes it back)", onclick: autoAddress }, "Auto-address"),
          h("span.grow"),
          h("div.seg.su-view", { role: "group", "aria-label": "How the lights are shown" }, ...VIEWS.map(([k, label, tip]) =>
            h("button", { type: "button", title: tip, dataset: { view: k }, onclick: () => setView(k) }, label))),
          h("button.btn.ghost.icon", { type: "button", "aria-label": "More for the patch", title: "Ask the lights, match colours, the library, export", onclick: (e) => patchMenu(e.currentTarget) }, "⋯")),
        h("div.su-kindlist#su-kindlist", { "aria-label": "The lights, kind by kind" }),
        h("div.su-table-wrap", h("table.su-table",
          h("thead", h("tr", ...["No.", "Light", "Maker", "Kind", "Mode", "Address", "Channels", "Groups"].map((t, i) =>
            h("th" + (i === 0 ? ".c-no" : i === 5 ? ".c-addr" : i === 6 ? ".c-ch" : ""), t)))),
          h("tbody#su-rows"))),
        // (beside the table, not in it: the table hides while there are no lights)
        h("div.su-empty", h("b", "No lights yet"), h("span.muted", "Add the lights that are hung, or import a plot or a patch.")),
        h("div.su-unis#su-unis")),
      h("aside.su-side",
        h("section.su-insp#su-insp", { "aria-label": "The selected light" })));
    box.replaceChildren(grid);
    rowsKey = unisKey = inspKey = "";
    for (const list of grid.querySelectorAll("#su-rows, #su-kindlist")) wireRows(list);
    setView(view);
  }
  paintRows(grid);
  paintUniverses(grid.querySelector("#su-unis"));
  paintInspector(grid.querySelector("#su-insp"));
}

// pictures or a table: as this screen was left
const VIEWS = [["pictures", "Pictures", "Each kind of light once, with its lights"], ["table", "Table", "Every light on one line, with all its columns"]];
let view = "pictures";
try { view = localStorage.getItem("haze.lightsView") === "table" ? "table" : "pictures"; } catch (e) { /* as it comes */ }
function setView(k) {
  view = k;
  try { localStorage.setItem("haze.lightsView", k); } catch (e) { /* this visit only */ }
  const grid = document.querySelector(".su-grid");
  if (!grid) return;
  grid.dataset.view = k;
  for (const b of grid.querySelectorAll(".su-view button")) { b.classList.toggle("on", b.dataset.view === k); b.setAttribute("aria-pressed", String(b.dataset.view === k)); }
}

// ------------------------------------------------------------- the patch
function importMenu(anchor) {
  menu(anchor, [cards([
    { icon: "plot", label: "A plot (MVR)…", hint: "from Capture, Vectorworks, grandMA…", run: lazy("../shell/dialogs.js", "importMvr") },
    { icon: "rows", label: "A patch (CSV)…", hint: "number, model, mode, address", run: lazy("../shell/dialogs.js", "openCsvImport") },
  ])]);
}

function patchMenu(anchor) {
  menu(anchor, [
    { icon: "talk", label: "Ask the lights…", hint: "over RDM: what is here, against the show", run: lazy("./checkin.js", "openCheckin") },
    { icon: "colour", label: "Match colours across brands…", hint: "LEDs differ: make one model's red the others' red", run: lazy("../program/colourmatch.js", "openColourMatch") },
    "-",
    { icon: "book", label: "Fixture library…", hint: "every light type there is, and your own files", run: lazy("../shell/settings.js", "openSettingsAt", "library") },
    { icon: "rows", label: "Export the patch (CSV)", hint: "for a spreadsheet", run: lazy("./fixtures.js", "exportCsv") },
    { icon: "plot", label: "Export the plot (MVR)", hint: "the lights and the rigging, for other programs", run: lazy("../shell/dialogs.js", "exportMvr") },
    "-",
    ...patchCleanup(),
  ]);
}

export async function autoAddress() {
  if (await confirmBox("Give every light a new address?", "From 1.001, one after the other, with no gaps or overlaps. Set the same addresses on the lights themselves. Undo takes it back.", { ok: "Re-address", pic: "patch" })) run("auto_patch", {}, { toast: true });
}

function groupsOf(n) {
  return (snap().groups || []).map((g, i) => [g, i]).filter(([g]) => (g.heads || []).includes(n) && !/^auto\s*·/i.test(g.name || ""));
}

let rowsKey = "";
function paintRows(grid) {
  const list = patch();
  const groups = snap().groups || [];
  const key = JSON.stringify([list.map((x) => [x.head_no, x.name, x.model, x.mode, x.universe, x.address, x.channels, kindOf(x), maker(x)]),
    groups.map((g) => [g.n, g.name, g.colour, g.heads])]);
  grid.classList.toggle("is-empty", !list.length);
  if (key !== rowsKey) {
    rowsKey = key;
    grid.querySelector("#su-rows").replaceChildren(...list.map((hd) => {
      const gs = groupsOf(hd.head_no);
      return h("tr", { dataset: { head: hd.head_no }, title: [hd.model, maker(hd), hd.mode].filter(Boolean).join(" · ") },
        h("td.c-no", String(hd.head_no)),
        h("td.c-name", h("div.su-name", lightPic(hd), h("b", shortName(hd)))),
        h("td.c-maker", maker(hd)),
        h("td.c-kind", kindOf(hd)),
        h("td.c-mode", hd.mode || ""),
        h("td.c-addr", addr(hd)),
        h("td.c-ch", String(hd.channels || "")),
        h("td.c-groups", { title: gs.map(([g]) => g.name).join(", ") },
          ...gs.slice(0, 2).map(([g, i]) => h("span.su-grp", h("i", { style: `--c:${groupColour(g, i)}` }), h("span", g.name))),
          gs.length > 2 ? h("span.su-more", "…") : null));
    }));
    grid.querySelector("#su-kindlist").replaceChildren(...kindsOf(list).map(kindCard));
  }
  markSelected();
}

// the same light in the same mode, together, in the order they are numbered
function kindsOf(list) {
  const out = new Map();
  for (const x of list) {
    const k = [x.manufacturer, x.model, x.mode].join("|");
    if (!out.has(k)) out.set(k, []);
    out.get(k).push(x);
  }
  return [...out.values()];
}
// what most of them are called; a light with a name of its own shows it on its key
const nameOf = (of) => {
  const n = new Map();
  for (const x of of) n.set(shortName(x), (n.get(shortName(x)) || 0) + 1);
  return [...n].sort((a, b) => b[1] - a[1])[0][0];
};
const groupTag = ([g, i]) => h("span.su-grp", h("i", { style: `--c:${groupColour(g, i)}` }), h("span", g.name));

function kindCard(of) {
  const x = of[0], name = nameOf(of), mk = maker(x), all = of.map((y) => y.head_no);
  // the groups they all are in: said once, for all of them
  const each = of.map((y) => groupsOf(y.head_no)), shared = each[0].filter(([g]) => each.every((gs) => gs.some(([q]) => q === g)));
  const facts = [mk, kindOf(x), x.mode && x.mode !== name ? x.mode : "", x.channels && !/\d\s*-?\s*ch/i.test(x.mode || "") ? `${x.channels} channels` : ""].filter(Boolean);
  return h("section.su-card" + (of.length > 12 ? ".many" : of.length === 1 ? ".one" : ""), { "aria-label": `${of.length} × ${name}` },
    h("button.su-card-head", { type: "button", title: "Select them all", onclick: (e) => pick(all, e.ctrlKey || e.metaKey || e.shiftKey),
      oncontextmenu: (e) => { e.preventDefault(); foldMenu(atPointer(e), all); } },
    lightPic(x, "big"),
    h("span.su-card-text", h("b", name), h("small", [...new Set(facts)].join(" · ")),
      shared.length ? h("span.su-card-groups", { title: shared.map(([g]) => g.name).join(", ") }, ...shared.slice(0, 2).map(groupTag),
        shared.length > 2 ? h("span.su-more", `+${shared.length - 2}`) : null) : null),
    of.length > 1 ? h("span.su-count", `×${of.length}`) : null),
    h("div.su-keys", ...of.map((y, i) => {
      const own = shortName(y) !== name, gs = each[i].filter(([g]) => !shared.some(([q]) => q === g));
      return h("button.su-light" + (own ? ".named" : ""), { type: "button", dataset: { head: y.head_no },
        title: `${y.head_no} ${y.name || y.model}: ${addr(y)} to ${lastAddr(y)}${gs.length ? ` · ${gs.map(([g]) => g.name).join(", ")}` : ""}` },
      h("b", String(y.head_no)), h("span", own ? shortName(y) : addr(y)),
      gs.length ? h("i.su-dots", ...gs.slice(0, 4).map(([g, k]) => h("i", { style: `--c:${groupColour(g, k)}` }))) : null);
    })));
}

function markSelected() {
  const s = sel();
  for (const el of document.querySelectorAll("#su-rows tr, #su-kindlist .su-light")) el.classList.toggle("sel", s.has(+el.dataset.head));
  for (const c of document.querySelectorAll("#su-kindlist .su-card")) c.classList.toggle("has-sel", !!c.querySelector(".su-light.sel"));
}

// a click picks a light (Ctrl adds or takes it out, Shift a run of them);
// a right-click is the light's menu
let anchorHead = null;
function wireRows(tbody) {
  tbody.addEventListener("click", (e) => {
    const tr = e.target.closest("[data-head]");
    if (!tr) return;
    const n = +tr.dataset.head;
    const cur = sel();
    if (e.shiftKey && anchorHead !== null) {
      const nums = view === "table" ? patch().map((x) => x.head_no) : [...document.querySelectorAll("#su-kindlist .su-light")].map((x) => +x.dataset.head);
      const a = nums.indexOf(anchorHead), b = nums.indexOf(n);
      if (a >= 0 && b >= 0) { pick(nums.slice(Math.min(a, b), Math.max(a, b) + 1), e.ctrlKey || e.metaKey); return; }
    }
    anchorHead = n;
    if (e.ctrlKey || e.metaKey) {
      if (cur.has(n)) { cur.delete(n); pick([...cur]); } else pick([n], true);
    } else pick([n]);
  });
  // a light pointed at shows where its channels are, too
  const hot = (n) => { for (const el of document.querySelectorAll(".su-uni-bar i")) el.classList.toggle("hot", n !== null && +el.dataset.head === n); };
  tbody.addEventListener("pointerover", (e) => { const el = e.target.closest("[data-head]"); hot(el ? +el.dataset.head : null); });
  tbody.addEventListener("pointerleave", () => hot(null));
  tbody.addEventListener("contextmenu", (e) => {
    const tr = e.target.closest("[data-head]");
    if (!tr) return;
    e.preventDefault();
    rowMenu(atPointer(e), +tr.dataset.head);
  });
}
function pick(heads, add = false) {
  const now = add ? [...new Set([...selected(), ...heads])] : heads;
  run("select_heads", { heads: now });
}

// each universe: its channels in use, a block per light (the selected
// ones lit, lasers and effects in amber, a clash in red)
let unisKey = "";
function paintUniverses(box) {
  const list = patch();
  const s = sel();
  const clashes = snap().clashes || [];
  const key = JSON.stringify([list.map((x) => [x.head_no, x.universe, x.address, x.channels]), [...s], clashes, (snap().groups || []).map((g) => [g.colour, g.heads])]);
  if (key === unisKey) return;
  unisKey = key;
  const unis = [...new Set(list.map((x) => x.universe || 1))].sort((a, b) => a - b);
  const tint = new Map();
  (snap().groups || []).forEach((g, i) => { if (!/^auto\s*·/i.test(g.name || "")) for (const n of g.heads || []) if (!tint.has(n)) tint.set(n, groupColour(g, i)); });
  const clashHeads = new Set(clashes.flatMap((c) => [c.a, c.b, c.head, ...(c.heads || [])].filter((x) => x !== undefined)));
  // several universes: slimmer strips, the key once at the top, the scale under the last
  box.classList.toggle("many", unis.length > 1);
  box.replaceChildren(...unis.map((u, ui) => {
    const on = list.filter((x) => (x.universe || 1) === u);
    const used = on.reduce((n, x) => n + Math.max(1, x.channels || 1), 0);
    const nClash = clashes.filter((c) => (c.universe || u) === u).length;
    const blocks = on.map((x) => h("i" + (s.has(x.head_no) ? ".sel" : "") + (clashHeads.has(x.head_no) ? ".clash" : isFx(x) ? ".fx" : ""), {
      dataset: { head: x.head_no },
      style: `left:${((x.address - 1) / 512) * 100}%;width:${(Math.max(1, x.channels || 1) / 512) * 100}%${tint.has(x.head_no) ? `;--c:${tint.get(x.head_no)}` : ""}`,
      title: `${x.head_no} ${x.name || x.model}: ${addr(x)}-${lastAddr(x).split(".")[1]}`,
      onclick: (e) => pick([x.head_no], e.ctrlKey || e.metaKey) },
    (x.channels || 1) > 11 ? h("b", String(x.head_no)) : null));
    return h("div.su-uni",
      h("div.su-uni-head", h("b", `Universe ${u}`),
        h("span", `${used} of 512 channels used, ${nClash ? `${nClash} clash${nClash === 1 ? "" : "es"}` : "no clashes"}`),
        h("span.grow"),
        ui === 0 ? h("span.su-key", h("i.sel"), "selected") : null, ui === 0 ? h("span.su-key", h("i.fx"), "lasers and effects") : null,
        h("button.btn.ghost.small", { type: "button", title: `Universe ${u}: every channel, light by light, and any clash`,
          onclick: () => import("./fixtures.js").then((m) => m.openDmxMap(u)) }, "DMX map…")),
      h("div.su-uni-bar", ...blocks),
      ui === unis.length - 1 ? h("div.su-uni-axis", ...["1", "128", "256", "384", "512"].map((t) => h("span", t))) : null);
  }));
}

// ------------------------------------------------------ the light picked
let inspKey = "";
function paintInspector(box) {
  const s = sel();
  const hds = patch().filter((x) => s.has(x.head_no));
  const hd = hds.length === 1 ? hds[0] : null;
  const key = !hds.length ? overviewKey() : JSON.stringify(hd ? [hd.head_no, hd.name, hd.model, hd.mode, hd.universe, hd.address, hd.channels, hd.orient, hd.x, hd.z, !!hd.match] : hds.map((x) => [x.head_no, x.name, x.x, x.z, !!x.match]));
  if (key === inspKey && box.firstChild) return;
  inspKey = key;
  if (!hds.length) {
    paintOverview(box);
    return;
  }
  if (!hd) {
    const mv = hds.filter(moving);
    // what they are, a line for each kind with its addresses; the row's
    // own menu, for all of them, under the ⋯
    const kinds = [...hds.reduce((m, x) => m.set(shortName(x), [...(m.get(shortName(x)) || []), x]), new Map())];
    const all = hds.map((x) => x.head_no);
    box.replaceChildren(
      h("div.su-insp-head", h("h3", `${hds.length} lights selected`),
        h("button.btn.ghost.small.icon", { type: "button", "aria-label": "More for these lights", onclick: (e) => foldMenu(e.currentTarget, all) }, "⋯")),
      h("div.su-kinds", ...kinds.map(([name, of]) => h("button.su-kind", { type: "button", title: "Select only these",
        onclick: () => run("select_heads", { heads: of.map((x) => x.head_no) }) },
      lightPic(of[0]), h("b", name), h("span", `×${of.length}`), h("small", of.length > 1 ? `${addr(of[0])} to ${lastAddr(of[of.length - 1])}` : `${addr(of[0])} to ${lastAddr(of[0])}`)))),
      whereBox(hds),
      h("div.su-insp-keys", findBtn(),
        h("button.btn.small", { type: "button", title: "Make a group of them, or add them to one", onclick: (e) => selGroupMenu(e.currentTarget) }, "Group…"),
        h("button.btn.small", { type: "button", onclick: () => import("./rigtools.js").then((m) => m.openLimits(hds.map((x) => x.head_no))) }, "Limits…"),
        mv.length ? h("button.btn.small", { type: "button", onclick: () => import("../room/matchroom.js").then((m) => m.openMatchRoom(mv.map((x) => x.head_no))) }, "Match…") : null));
    return;
  }
  const n = hd.head_no;
  const name = h("input.input", { value: hd.name || hd.model, "aria-label": "Name" });
  const saveName = () => { const v = name.value.trim(); if (v && v !== (hd.name || hd.model)) run("rename_head", { head: n, name: v }, { toast: true }); };
  name.addEventListener("change", saveName);
  name.addEventListener("keydown", (e) => { if (e.key === "Enter") name.blur(); });
  const mode = h("select.select", { "aria-label": "Mode" }, h("option", { value: hd.mode }, hd.mode || "—"));
  modesFor(hd).then((found) => {
    if (!found || !found.modes.length || inspKey !== key) return;
    // (a mode named for its channels - "33 ch" - isn't told them twice)
    mode.replaceChildren(...found.modes.map((m) => h("option", { value: m.name },
      `${m.name}${m.channel_count && !/\d\s*-?\s*ch/i.test(m.name) ? ` · ${m.channel_count} ch` : ""}`)));
    mode.value = hd.mode;
    mode.onchange = async () => {
      const want = mode.value;
      if (want === hd.mode) return;
      const ok = await confirmBox(`Use “${want}”?`, "Then set the same mode in the menu on the light itself. Its address may move. Undo takes it back.", { ok: "Use it", pic: h("div", lightPic(hd)) });
      if (ok) run("change_type", { heads: [n], fixture_id: found.id, mode: want }, { toast: true });
      else mode.value = hd.mode;
    };
  });
  const at = h("input.input.su-addr", { value: addr(hd), "aria-label": "Address (universe.address)" });
  at.addEventListener("change", () => {
    const m = /^(\d+)[.:/ ](\d+)$/.exec(at.value.trim()) || (/^\d+$/.test(at.value.trim()) ? [0, hd.universe, at.value.trim()] : null);
    if (!m) { toast("Use universe.address, e.g. 1.101", "bad"); at.value = addr(hd); return; }
    run("set_address", { head: n, universe: +m[1], address: +m[2] }, { toast: true }).then((r) => { if (!r.ok) at.value = addr(hd); });
  });
  at.addEventListener("keydown", (e) => { if (e.key === "Enter") at.blur(); });
  const o = hd.orient || {};
  const sw = (key2, label) => h("label.su-switch", h("input", { type: "checkbox", checked: !!o[key2],
    onchange: (e) => run("set_orient", { heads: [n], [key2]: e.target.checked }, { toast: true }) }), h("span", label));
  box.replaceChildren(
    lightPic(hd, "hero"),
    h("div.su-insp-head", h("h3", `${n} ${shortName(hd)}`, h("small", [...new Set([maker(hd), kindOf(hd)].filter(Boolean))].join(" · "))),
      h("button.btn.ghost.small.icon", { type: "button", "aria-label": "More for this light", onclick: (e) => rowMenu(e.currentTarget, n) }, "⋯")),
    h("div.su-form",
      h("span.su-k", "Name"), name,
      h("span.su-k", "Mode"), mode,
      h("span.su-k", "Address"), h("div.su-addr-row", at, h("span.muted", `to ${lastAddr(hd)}`)),
      moving(hd) ? h("span.su-k", "Invert") : null,
      moving(hd) ? h("div.su-inv", sw("invert_pan", "Pan"), sw("invert_tilt", "Tilt")) : null),
    whereBox([hd]),
    h("div.su-insp-keys", findBtn(),
      h("button.btn.small", { type: "button", onclick: () => import("./lightdialogs.js").then((m) => m.openLightTest(hd)) }, "Test this light…"),
      moving(hd) ? h("button.btn.small", { type: "button", onclick: () => import("../room/matchroom.js").then((m) => m.openMatchRoom([n])) }, "Match…") : null,
      h("button.btn.small", { type: "button", onclick: () => import("./rigtools.js").then((m) => m.openLimits([n])) }, "Limits…")));
}

// nothing picked: the rig as a whole, and what it still needs
const unmatched = () => patch().filter((x) => (x.map || []).includes("pan") && !x.match && !x.align);
const overviewKey = () => JSON.stringify(["all", patch().map((x) => [x.head_no, x.x, x.z, x.channels, x.universe]), (snap().clashes || []).length, unmatched().length]);
function paintOverview(box) {
  const list = patch();
  if (!list.length) { box.replaceChildren(); return; }
  const s = (n, one, many = one + "s") => `${n} ${n === 1 ? one : many}`;
  const nClash = (snap().clashes || []).length, todo = unmatched().length;
  const line = (ok, text, label, fn) => h("div.su-state" + (ok ? ".ok" : ""), h("span.lamp" + (ok ? ".go" : ".blind")), h("span", text),
    label ? h("button.btn.small", { type: "button", onclick: fn }, label) : null);
  box.replaceChildren(
    h("div.su-insp-head", h("h3", s(list.length, "light"), h("small", [s(kindsOf(list).length, "kind"),
      s(list.reduce((n, x) => n + Math.max(1, x.channels || 1), 0), "channel"), s(new Set(list.map((x) => x.universe || 1)).size, "universe")].join(" · ")))),
    whereBox(list, "Where they hang"),
    h("div.su-states",
      nClash ? line(false, `${s(nClash, "address clash", "address clashes")}`, "DMX map…", lazy("./fixtures.js", "openDmxMap")) : line(true, "No two lights share an address"),
      list.some((x) => (x.map || []).includes("pan")) ? (todo ? line(false, `${s(todo, "moving light")} not matched with the real room`, "Match…", lazy("../room/matchroom.js", "openMatchRoom"))
        : line(true, "The moving lights land where the 3D shows")) : null),
    h("p.su-insp-none", "Pick a light for its name, mode and address, or a kind for all of its lights."));
}

// the rig as it hangs, the picked lights lit; pressed, the room's own page
function whereBox(hds, label = "Where it hangs") {
  const cv = h("canvas", { "aria-hidden": "true" }), on2 = new Set(hds.map((x) => x.head_no));
  const el = h("button.su-where", { type: "button", title: "Open the room", "aria-label": hds.length > 1 ? "Where they hang" : label, onclick: () => import("../shell/workspaces.js").then((m) => m.usePage("room")) }, cv);
  const draw = () => {
    const w = el.clientWidth, hh = el.clientHeight, dpr = Math.min(2, window.devicePixelRatio || 1);
    if (!w || !hh) return;
    cv.width = w * dpr; cv.height = hh * dpr;
    const ctx = cv.getContext("2d"), scene = rigScene(patch(), snap().venue, w, hh);
    ctx.scale(dpr, dpr);
    drawRoom(ctx, scene);
    drawLights(ctx, scene, new Map([...on2].map((n) => [n, { a: hds.length > 12 ? 0.4 : 0.8, rgb: [255, 226, 176], pan: null, tilt: null }])), hds.length < patch().length ? { only: on2 } : {});
  };
  new ResizeObserver(draw).observe(el);
  return el;
}

// the real light full up, to see which one it is
function findBtn() {
  const lit = () => !!(((state.lite || {}).highlight || snap().highlight || {}).on);
  const b = h("button.btn.small" + (lit() ? ".on" : ""), { type: "button", "aria-pressed": String(lit()), title: "The real light goes full up, white, to see which one it is. Press again to let it go.",
    onclick: () => { const now = !lit(); run("highlight", { state: now }); b.classList.toggle("on", now); b.setAttribute("aria-pressed", String(now)); } }, "Light it up");
  return b;
}

// the installed fixture a patched light comes from, with its modes
const modeCache = new Map();
async function modesFor(hd) {
  const k = `${hd.manufacturer}|${hd.model}`;
  if (modeCache.has(k)) return modeCache.get(k);
  const d = await get("/api/fixtures?q=" + encodeURIComponent(`${hd.manufacturer} ${hd.model}`)).catch(() => ({}));
  const r = (d.results || []).find((x) => x.model === hd.model && x.manufacturer === hd.manufacturer) || null;
  const out = r ? { id: r.id, modes: r.modes || [] } : null;
  modeCache.set(k, out);
  return out;
}

// the selection changes many times a second while dragging in the 3D:
// only the highlight and the inspector follow it, not the whole table
let liteSel = "";
on("lite", () => {
  const grid = document.querySelector(".su-grid");
  if (!grid) return;
  const now = selected().join(",");
  if (now === liteSel) return;                  // (the feed is many times a second: only a new selection matters)
  liteSel = now;
  markSelected();
  paintInspector(grid.querySelector(".su-insp"));
  paintUniverses(grid.querySelector(".su-unis"));
});
