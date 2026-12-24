// The fixture list: what is patched, where, and what is selected.
import { state, on, patch, selected } from "./store.js";
import { deleteSaved, usedItem } from "./whereused.js";
import { run, select } from "./actions.js";
import { in3d, tell3d } from "./view3d.js";
import { count, $, h, menu, promptBox, confirmBox, toast, modal } from "./ui.js";
import { openAddDialog, openChannels, openProfileEditor, openMotionCalibration, openLightTest } from "./dialogs.js";
import { post, get } from "./api.js";
import { isDrawn, modelDefs } from "./real3d.js";
import { openBugReport } from "./bugreport.js";
import { groupColour } from "./groupcolour.js";
import { initSelBar, renderSelBar } from "./selbar.js";
import { lightPic } from "./lightpics.js";
import { icon } from "./icons.js";
import { choice, keys, sw, top, typed } from "./menuparts.js";
import { groupSwatches } from "./groupcolourmenu.js";
import { askingLights, foundRow, lightFace } from "./lightwin.js";

let anchor = null;                 // last plain-clicked head, for shift ranges
let filterText = "";
let lastSig = "";

// each kind of light's line drawing (18 x 18): a moving head's yoke and head,
// a wash's lens rings, a laser's beam, a bar's cells, a PAR's lens...
const ICONS = {
  spot: '<path d="M4 15.5V9a5 5 0 0 1 10 0v6.5"/><circle cx="9" cy="9.5" r="2.4"/><path d="M6 15.5h6"/>',
  wash: '<path d="M4 15.5V9a5 5 0 0 1 10 0v6.5"/><circle cx="9" cy="9.5" r="2.8"/><circle cx="9" cy="9.5" r="1.1"/><path d="M6 15.5h6"/>',
  beam: '<path d="M4 15.5V9a5 5 0 0 1 10 0v6.5"/><circle cx="9" cy="9.5" r="1.5"/><path d="M6 15.5h6"/>',
  laser: '<path d="M2.5 15.5h6M4.5 15.5L15.5 4"/><path d="M9 15.5l6.5-4" opacity=".55"/>',
  par: '<circle cx="9" cy="9" r="5.5"/><circle cx="9" cy="9" r="2.2"/>',
  bar: '<rect x="1.5" y="6.5" width="15" height="5" rx="1.3"/><path d="M4.5 9h.01M7.5 9h.01M10.5 9h.01M13.5 9h.01"/>',
  profile: '<path d="M3 7h6l5-3v10l-5-3H3z"/>',
  strobe: '<rect x="2.5" y="5.5" width="13" height="7" rx="1.2"/><path d="M5 9h8"/>',
  tube: '<path d="M9 2v14"/><circle cx="9" cy="16" r="1"/>',
  confetti: '<path d="M3 15.5l3.2-8.6 5.4 5.4z"/><path d="M11 3.2l.6 1.6M14.6 6.2l1.6-.5M12.6 4.8l1.7-1.7"/>',
  cloud: '<path d="M5.2 13.5h7.6a3 3 0 0 0 .3-6 4.1 4.1 0 0 0-7.8-1.1 3.5 3.5 0 0 0-.1 7.1z"/>',
  other: '<rect x="4" y="4" width="10" height="10" rx="2"/>',
};

export function iconFor(body) {
  const t = (body && body.type) || "";
  const k = t === "moving_wash" ? "wash" : t === "moving_beam" ? "beam" : t.startsWith("moving") ? "spot"
    : t.startsWith("laser") ? "laser"
      : t === "par" || t === "par_can" || t === "fresnel" || t === "wash_panel" || t === "cyc" ? "par"
        : t === "bar" || t === "matrix" ? "bar"
          : t === "profile" || t === "followspot" ? "profile"
            : t === "strobe" || t === "blinder" ? "strobe"
              : t === "tube" ? "tube"
                : t === "confetti" || t === "spark" || t === "flame" ? "confetti"
                  : t === "co2" || t === "fog" || t === "atmos" || t === "bubble" ? "cloud" : "other";
  const svg = document.createElementNS("http://www.w3.org/2000/svg", "svg");
  svg.setAttribute("viewBox", "0 0 18 18");
  svg.setAttribute("class", "type-ic");
  svg.innerHTML = ICONS[k];
  return svg;
}

function matches(hd, words) {
  if (!words.length) return true;
  const b = hd.body || {};
  const hay = [hd.head_no, hd.name, hd.manufacturer, hd.model, hd.mode, b.label, b.brand_name,
    b.type, hd.kind, `u${hd.universe}`, `${hd.universe}.${hd.address}`].join(" ").toLowerCase();
  return words.every((w) => hay.includes(w));
}

function visible() {
  const words = filterText.toLowerCase().split(/\s+/).filter(Boolean);
  return patch().filter((hd) => matches(hd, words));
}

// Lights of the same model patched one after another fold into ONE row
// ("LED PARty RGBW × 8 · 1.001-1.043"): tap it to select them all, open it
// to pick single lights.  Forty lights fit on one screen.
const FOLD_MIN = 3;
const expanded = new Set();          // first head of each opened fold

function clusters(rows) {
  const out = [];
  for (const hd of rows) {
    const last = out[out.length - 1];
    const key = [hd.model, hd.mode, hd.manufacturer].join("|");
    if (last && last.key === key) last.heads.push(hd);
    else out.push({ key, heads: [hd] });
  }
  return out;
}

const addr = (hd) => `${hd.universe}.${String(hd.address).padStart(3, "0")}`;

// a light whose 3D is a standard model (none came with its profile)
// - its type icon gets a dashed amber frame, so the narrow list keeps its width
const DRAWN_TIP = "A standard model: the 3D draws this kind of light, not this exact one (none came with its file). Show ▾ → More… → Standard models, in the 3D view, fetches the maker's own.";
export function typeIcon(body, n) {
  const ic = iconFor(body);
  if (!isDrawn(n)) return ic;
  ic.classList.add("drawn");
  const t = document.createElementNS("http://www.w3.org/2000/svg", "title");
  t.textContent = DRAWN_TIP;
  ic.prepend(t);
  return ic;
}

// a light's own name, less the number the desk put on the end (the number has a column of its own)
export const shortName = (hd) => {
  const nm = hd.name || hd.model || "";
  const cut = nm.replace(new RegExp(`\\s*#?${hd.head_no}$`), "");
  return cut || nm;
};

// what lights do now, on their rows and groups: a lamp each in the light's own
// colour, as bright as it is (paintLamps).  More than fit: every so many.
const LAMPS = 24;
function lamps(heads, cls = "") {
  const step = Math.max(1, heads.length / LAMPS);
  const some = Array.from({ length: Math.min(LAMPS, heads.length) }, (_, i) => heads[Math.floor(i * step)]);
  return h("span.f-lamps" + cls, { "aria-hidden": "true" }, ...some.map((x) => h("i.lamp", { dataset: { h: x } })));
}
// its picture, and on its corner a warning when its channels are a guess
const picture = (hd, bad) => h("span.f-pic", lightPic(hd), bad && bad.unverified
  ? h("span.warn-ic", { title: "Standard channels: check they match the real light" }, icon("warn")) : null);

function headRow(hd, child = false) {
  const b = hd.body || {};
  return h("tr" + (child ? ".fold-child" : "") + (parked().includes(hd.head_no) ? ".parked" : ""),
    { dataset: { head: hd.head_no }, draggable: "true" },
    h("td.c-no", h("span", hd.head_no)),
    h("td.c-name", h("div.f-name",
      child ? null : picture(hd, hd),
      h("div.f-text",
        h("b", { title: [hd.name || hd.model, ...[b.brand_name && b.brand_name !== "Generic" ? b.brand_name : hd.manufacturer, b.label, hd.mode]
          .filter(Boolean)].join(" · ") }, shortName(hd)),
        h("small", { title: `DMX: universe ${hd.universe}, address ${hd.address}` }, addr(hd))),
      h("button.btn.ghost.small.icon.row-menu", { title: "This light: test, match, limits, rename, change type…", "aria-label": "This light's menu" }, "⋯"))),
    h("td.c-now", h("div.f-now", { dataset: { h: hd.head_no } }, h("b"), h("i.lamp", { dataset: { h: hd.head_no } }))));
}

function foldRow(c) {
  const first = c.heads[0], lastHd = c.heads[c.heads.length - 1];
  const b = first.body || {};
  const open = expanded.has(first.head_no);
  return h("tr.fold" + (open ? ".open" : ""), { dataset: { fold: c.heads.map((x) => x.head_no).join(","), head: first.head_no }, draggable: "true" },
    h("td.c-no", h("button.fold-btn", { title: open ? "Fold" : "Show each light", "aria-label": open ? "Fold" : "Show each light",
        "aria-expanded": open ? "true" : "false" }, icon("caretr"), h("span", `${first.head_no}–${lastHd.head_no}`))),
    h("td.c-name", h("div.f-name",
      picture(first, c.heads.find((x) => x.unverified)),
      h("div.f-text",
        h("b", { title: [first.model, b.brand_name && b.brand_name !== "Generic" ? b.brand_name : first.manufacturer, b.label, first.mode]
          .filter(Boolean).join(" · ") }, first.model),
        h("small", { title: `DMX: ${addr(first)} to ${addr(lastHd)}` }, `${addr(first)}–${addr(lastHd)}`)))),
    h("td.c-now", h("div.f-now", h("em.f-qty", `×${c.heads.length}`), lamps(c.heads.map((x) => x.head_no)))));
}

// The groups, a list of their own above the lights: each with its colour
// (as on its fader and on the phone), its name and how many lights.  A tap
// selects its lights (Ctrl / Shift adds them or takes them out), holding
// flashes them, hovering points them out in the 3D view and a double-click
// frames them there, a right-click changes it, and lights dropped on it
// join it.  Your own groups first; the show builder's "Auto ·" ones after.
const userGroups = () => (state.snap && state.snap.groups) || [];
const isAuto = (g) => /^auto\s*·/i.test(g.name || "");
let groupSig = "";
const rowHeads = (row) => (row.dataset.heads ? row.dataset.heads.split(",").map(Number) : []);

function renderGroups(sel) {
  const list = $("#grp-list");
  const all = userGroups();
  const groups = [...all.filter((g) => !isAuto(g)), ...all.filter(isAuto)];
  const sig = JSON.stringify([groups.map((g) => [g.n, g.name, g.heads, g.colour])]);
  if (sig !== groupSig) {
    groupSig = sig;
    list.replaceChildren(...(groups.length ? groups.map((g) => {
      const sq = h("i.grp-sq", { "aria-hidden": "true" });
      sq.style.setProperty("--c", groupColour(g, all.indexOf(g)));
      const n = (g.heads || []).length;
      return h("div.grp-row" + (isAuto(g) ? ".auto" : ""), { role: "listitem", dataset: { group: g.n, heads: (g.heads || []).join(",") },
        title: `${g.name}: ${n} light${n === 1 ? "" : "s"} - tap to select them, hold to flash them, right-click to change the group` },
        sq, h("span.grp-name", g.name), h("span.grp-n", String(n)), lamps(g.heads || []));
    }) : [h("p.grp-empty", "Select some lights, then + to make a group of them.")]));
    $("#grp-count").textContent = String(groups.length);
    list.classList.toggle("many", groups.length > 8);
    lampEls = null;
  }
  for (const row of list.querySelectorAll(".grp-row")) {
    const heads = rowHeads(row);
    row.classList.toggle("sel", heads.length > 0 && heads.every((x) => sel.has(x)));
  }
}

function wireGroups() {
  const list = $("#grp-list");
  list.addEventListener("click", (e) => {
    const row = e.target.closest(".grp-row");
    if (!row) return;
    const heads = rowHeads(row);
    if (!heads.length) return;
    const cur = new Set(selected());
    const all = heads.every((x) => cur.has(x));
    if (e.ctrlKey || e.metaKey || e.shiftKey) {
      if (all) select([...cur].filter((x) => !heads.includes(x))); else select(heads, { add: true });
    } else {
      select(all && cur.size === heads.length ? [] : heads);
    }
  });
  list.addEventListener("contextmenu", (e) => {
    // (a finger held on a group flashes it: no menu over the flash)
    if (e.target.closest(".grp-row.flashing")) { e.preventDefault(); return; }
    const row = e.target.closest(".grp-row");
    const g = row && userGroups().find((x) => x.n === +row.dataset.group);
    if (g) { e.preventDefault(); groupMenu(atPointer(e), g); }
  });
  list.addEventListener("dblclick", (e) => {
    const row = e.target.closest(".grp-row");
    if (row) tell3d("frame", rowHeads(row));
  });
  // a group under the pointer: its lights pointed out in the 3D view
  let peeking = null;
  const peek = (row) => {
    if (row === peeking) return;
    peeking = row;
    tell3d("peek", row ? rowHeads(row) : []);
  };
  list.addEventListener("pointerover", (e) => peek(e.target.closest(".grp-row")));
  list.addEventListener("pointerleave", () => peek(null));
  holdToFlash(list);
  list.addEventListener("dragover", dragOver);
  list.addEventListener("drop", drop);
}

// Hold a group's line to flash its lights - full, over everything else -
// until you let go (a tap still selects them).  The release is caught on
// the window: the list may be redrawn while it is held.
function holdToFlash(list) {
  let timer = 0, row = null;
  const stop = () => { clearTimeout(timer); row = null; };
  list.addEventListener("pointerdown", (e) => {
    const tr = e.target.closest(".grp-row");
    if (!tr || e.button !== 0) return;
    stop();
    row = tr;
    const group = +tr.dataset.group;
    timer = setTimeout(() => {
      if (row !== tr) return;
      tr.classList.add("flashing");
      run("group_flash", { group, down: true }, { silentError: true });
      const swallow = (ev) => { ev.stopImmediatePropagation(); ev.preventDefault(); };
      const up = (ev) => {
        window.removeEventListener("pointerup", up, true);
        window.removeEventListener("pointercancel", up, true);
        tr.classList.remove("flashing");
        run("group_flash", { down: false }, { silentError: true });
        // the click that follows a hold is not a tap
        if (ev.type === "pointerup") {
          window.addEventListener("click", swallow, { capture: true, once: true });
          setTimeout(() => window.removeEventListener("click", swallow, { capture: true }), 0);
        }
      };
      window.addEventListener("pointerup", up, true);
      window.addEventListener("pointercancel", up, true);
    }, 350);
  });
  list.addEventListener("pointerup", stop);
  list.addEventListener("pointercancel", stop);
  list.addEventListener("pointerout", (e) => { if (row && !row.contains(e.relatedTarget)) stop(); });
}

function render() {
  const rows = visible();
  const sel = new Set(selected());
  const stale = new Set(((state.snap && state.snap.stale_heads) || []).map(Number));
  const tbody = $("#fx-rows");
  const sig = JSON.stringify([rows.map((r) => [r.head_no, r.name, r.universe, r.address, r.model, r.mode, r.body && r.body.type, r.unverified]),
    [...stale], [...expanded], parked(), filterText, [...(state.drawn3d || [])]]);
  if (sig !== lastSig) {
    lastSig = sig;
    const out = [];
    for (const c of clusters(rows)) {
      if (c.heads.length < FOLD_MIN) { out.push(...c.heads.map((hd) => headRow(hd))); continue; }
      out.push(foldRow(c));
      if (expanded.has(c.heads[0].head_no)) out.push(...c.heads.map((hd) => headRow(hd, true)));
    }
    tbody.replaceChildren(...out);
    // a long list: one line each, so more of it is on the screen
    $("#fx-table").classList.toggle("tight", out.length > 18);
    lampEls = null;
  }
  for (const tr of tbody.children) {
    if (tr.dataset.fold) {
      const members = tr.dataset.fold.split(",").map(Number);
      const n = members.filter((x) => sel.has(x)).length;
      tr.classList.toggle("sel", n === members.length);
      tr.classList.toggle("part", n > 0 && n < members.length);
    } else tr.classList.toggle("sel", sel.has(+tr.dataset.head));
  }
  const n = patch().length;
  $("#fx-count").textContent = n;
  $(".fx-table-wrap").classList.toggle("is-empty", n === 0);
  renderGroups(sel);
  renderSelBar([...userGroups(), ...((state.snap && state.snap.auto_groups) || [])]);
  paintLamps();
  snugSoon();
}

// A list that ALMOST fits (a few pixels short - the last row's padding and
// border) got a scrollbar to scroll those few pixels: it doesn't now.  (A
// list that really doesn't fit scrolls as before.)
let snugQueued = false;
function snugSoon() {
  if (snugQueued) return;
  snugQueued = true;
  requestAnimationFrame(() => { snugQueued = false; snug(); });
}
function snug() {
  const wrap = $(".fx-table-wrap");
  if (!wrap) return;
  const over = wrap.scrollHeight - wrap.clientHeight;
  // (measured with the scrollbar allowed, so a list that grows past it scrolls again)
  if (wrap.classList.contains("snug")) {
    wrap.classList.remove("snug");
    const real = wrap.scrollHeight - wrap.clientHeight;
    wrap.classList.toggle("snug", real > 0 && real <= 8);
    return;
  }
  wrap.classList.toggle("snug", over > 0 && over <= 8);
}
if (typeof ResizeObserver !== "undefined") {
  requestAnimationFrame(() => { const w = $(".fx-table-wrap"); if (w) new ResizeObserver(snugSoon).observe(w); });
}

// The groups some lights can join, and the ones they are in
const groupAdds = (heads) => userGroups().filter((g) => !isAuto(g) && heads.some((x) => !(g.heads || []).includes(x)))
  .map((g) => ({ label: g.name, swatch: groupColour(g, userGroups().indexOf(g)), hint: lights((g.heads || []).length),
    run: () => run("group_edit", { group: g.n, add: heads }, { toast: true }) }));
const groupOuts = (heads) => userGroups().filter((g) => !isAuto(g) && heads.some((x) => (g.heads || []).includes(x)))
  .map((g) => ({ label: g.name, swatch: groupColour(g, userGroups().indexOf(g)), hint: lights((g.heads || []).length),
    run: () => run("group_edit", { group: g.n, remove: heads.filter((x) => (g.heads || []).includes(x)) }, { toast: true }) }));

// The selection's Group…: a new group of them, or add them to one, or take
// them out of one (more groups than fit at a glance: each in a list of its own)
export function selGroupMenu(anchor) {
  const sel = selected();
  if (!sel.length) { toast("Select lights first"); return; }
  const add = groupAdds(sel), out = groupOuts(sel), n = lights(sel.length);
  const few = add.length + out.length <= 10;
  menu(anchor, [
    { icon: "plus", label: `Make a group of ${sel.length === 1 ? "it" : `these ${n}`}…`, run: makeGroup },
    ...(few ? [...(add.length ? ["-", { head: "Add to" }, ...add] : []), ...(out.length ? ["-", { head: "Take out of" }, ...out] : [])]
      : ["-", add.length ? { icon: "group", label: "Add to a group", sub: add } : null, out.length ? { icon: "clear", label: "Take out of a group", sub: out } : null]),
  ]);
}

// The row lamps follow the light feed (30 times a second), so only a
// lamp whose colour or level actually changed is written: restyling every
// row every frame is what made the list the busiest thing on the page.
let lampQueued = false, lampEls = null;
function paintLamps() {
  if (lampQueued) return;
  lampQueued = true;
  requestAnimationFrame(() => {
    lampQueued = false;
    const looks = state.looks || {};
    if (!lampEls) lampEls = [...document.querySelectorAll("#grp-list .lamp, #fx-rows .lamp")];
    for (const lamp of lampEls) {
      const lk = looks[lamp.dataset.h];
      const key = lk && lk.a > 0 ? lk.hex + (Math.round(lk.a * 20) / 20) : "";
      if ((lamp.dataset.k || "") === key) continue;
      lamp.dataset.k = key;
      lamp.style.background = key ? lk.hex : "";
      lamp.style.opacity = key ? String(0.35 + lk.a * 0.65) : "";
    }
    // the level in figures, on a light's own row
    for (const b of document.querySelectorAll("#fx-rows .f-now[data-h] > b")) {
      const lk = looks[b.parentNode.dataset.h], t = lk && lk.a > 0.004 ? `${Math.round(lk.a * 100)}%` : "";
      if (b.textContent !== t) b.textContent = t;
    }
  });
}

const autoCopies = () => userGroups().filter((g) => /^auto\s*·/i.test(g.name || ""));

// One group's menu (a right-click on it in the Groups list):
// change the lights in it from the selection, rename, delete.
export function groupMenu(anchor, g) {
  const sel = selected();
  const inG = new Set(g.heads);
  const add = sel.filter((x) => !inG.has(x));
  const out = sel.filter((x) => inG.has(x));
  const same = sel.length === g.heads.length && !add.length;
  const all = out.length === g.heads.length, first = patch().find((x) => x.head_no === g.heads[0]), at = userGroups().indexOf(g), edit = (what) => () => run("group_edit", { group: g.n, ...what }, { toast: true });
  menu(anchor, [
    top({ pic: first ? lightPic(first) : "group", name: g.name, small: `Group · ${lights(g.heads.length)}`, rename: (name) => run("group_edit", { group: g.n, name }, { toast: true }) }),
    { el: (close) => groupSwatches(g, Math.max(0, at), close) },
    { head: sel.length ? `The ${count(sel.length, "selected light")}` : "Select lights to change what is in it" },
    keys([{ icon: "plus", label: add.length && add.length !== sel.length ? `Add ${add.length} of them` : "Add", title: sel.length && !add.length ? "All already in it" : "Add the selected lights", disabled: !add.length, run: edit({ add }) },
      { icon: "clear", label: out.length && out.length !== sel.length ? `Take ${out.length} out` : "Take out", title: all && out.length ? "That is all of them: delete the group instead" : "Take the selected lights out", disabled: !out.length || all, run: edit({ remove: out }) },
      { icon: "both", label: "Only these", title: "Make it exactly the selection", disabled: !sel.length || same, run: edit({ heads: sel }) }]),
    "-",
    { icon: "pick", label: "Select its lights", run: () => select(g.heads) },
    { icon: "sliders", label: "Faders on the buttons page", hint: "effect speed, strobe, strobe speed",
      run: () => import("./quickbuttons.js").then((m) => run("quick_group_controls", { group: g.n, page: m.currentPage() }, { toast: true })) },
    usedItem("group", g.n, g.name),
    "-",
    { icon: "bin", label: "Delete group…", danger: true, run: () => deleteSaved("group", g.n, g.name, () => run("group_delete", { group: g.n })) },
  ]);
}

function rowClick(e) {
  const tr = e.target.closest("tr[data-head]");
  if (!tr) return;
  if (tr.dataset.fold) {
    const members = tr.dataset.fold.split(",").map(Number);
    if (e.target.closest(".fold-btn")) {
      const first = members[0];
      if (expanded.has(first)) expanded.delete(first); else expanded.add(first);
      render();
      return;
    }
    const cur = new Set(selected());
    const all = members.every((x) => cur.has(x));
    if (e.ctrlKey || e.metaKey || e.shiftKey) {
      if (all) select([...cur].filter((x) => !members.includes(x))); else select(members, { add: true });
    } else {
      select(all && cur.size === members.length ? [] : members);
    }
    return;
  }
  const head = +tr.dataset.head;
  if (e.target.closest(".row-menu")) return rowMenu(e.target.closest(".row-menu"), head);
  const cur = new Set(selected());
  if (e.shiftKey && anchor !== null) {
    const nums = visible().map((x) => x.head_no);
    const a = nums.indexOf(anchor), b = nums.indexOf(head);
    if (a >= 0 && b >= 0) {
      select(nums.slice(Math.min(a, b), Math.max(a, b) + 1), { add: e.ctrlKey || e.metaKey });
      return;
    }
  }
  anchor = head;
  if (e.ctrlKey || e.metaKey) {
    if (cur.has(head)) { cur.delete(head); select([...cur]); } else select([head], { add: true });
  } else if (cur.size === 1 && cur.has(head)) {
    select([]);
  } else {
    select([head]);
  }
}

// the row's light, or the whole selection when the row is part of it
function sameSelection(head) {
  const sel = selected();
  return sel.includes(head) ? sel : [head];
}

// Change the fixture type of patched lights: their number, place,
// groups, cues and looks stay; the address stays if the new one fits.
export function openChangeType(heads) {
  const search = h("input", { type: "search", placeholder: "Find a light in your library…", "aria-label": "Find a light" });
  const list = h("div.ct-list");
  const now = patch().find((x) => x.head_no === heads[0]) || {};
  let close = null, seq = 0;
  const pick = async (r, mode) => {
    const res = await run("change_type", { heads, fixture_id: r.id, mode: mode ? mode.name : undefined }, { toast: true });
    if (res.ok) close();
  };
  const find = async () => {
    const my = ++seq;
    const d = await get("/api/fixtures?q=" + encodeURIComponent(search.value.trim())).catch(() => ({}));
    if (my !== seq) return;
    const rows = (d.results || []).slice(0, 40);
    list.replaceChildren(...(rows.length ? rows.map((r) => h("div.ct-item", lightPic(r),
      h("div", h("b", `${r.manufacturer} ${r.model}`),
        h("div.chip-row", ...((r.modes || []).length ? r.modes : [null]).map((m) => h("button.chip", { type: "button", title: "Change to this",
          onclick: () => pick(r, m) }, m ? `${m.name}${m.name.includes(String(m.channel_count)) ? "" : ` · ${m.channel_count} ch`}` : "Use this"))))))
      : [h("div.empty-note", h("b", "Not in your library"), h("p", "Add it once with + Add lights, then it is here."),
        h("button.btn", { type: "button", onclick: () => { close(); import("./addlights.js").then((m) => m.openAddDialog(search.value.trim())); } }, "+ Add lights…"))]));
  };
  let t = 0;
  search.addEventListener("input", () => { clearTimeout(t); t = setTimeout(find, 150); });
  close = modal({ title: heads.length > 1 ? "Change their type" : "Change its type", wide: true, body: h("div.lw", h("aside", lightFace(now, heads.length > 1 ? `and ${heads.length - 1} more: they all change` : "")),
    h("div.lw-main", h("p.lw-q", "Change to which light, in which mode?"), search, list,
      h("p.muted.small", "Its number, its groups and its cues stay. Undo brings the old type back."))) });
  find();
  search.focus();
}

/** Somewhere for a menu to open: where the mouse is. */
export const atPointer = (e) => ({ getBoundingClientRect: () => ({ left: e.clientX, top: e.clientY, bottom: e.clientY }) });

// what a light's menu has about groups: join one (or a new one), leave one
function groupItems(heads, name) {
  const out = groupOuts(heads);
  return [
    { icon: "group", label: "Add to a group", sub: [{ icon: "plus", label: "New group…", run: async () => {
      const said = await promptBox("New group", "Name", name, { ok: "Make group" });
      if (said && said.trim()) run("group_create", { name: said.trim(), heads }, { toast: true });
    } }, "-", ...groupAdds(heads)] },
    out.length ? { icon: "clear", label: "Take out of a group", sub: out } : null,
  ];
}

// how they move: matched with the real ones, the way they turn, how far
function moveItems(heads, first) {
  const o = first.orient || {}, one = heads.length === 1, flip = (k) => (v) => run("set_orient", { heads, [k]: v }, { toast: true });
  return { icon: "aim", label: "Movement", hint: `match the real light${one ? "" : "s"}, invert, limits`, sub: [
    { icon: "match", label: `Match with the real light${one ? "" : "s"}…`, hint: one && first.match ? "matched" : `so ${one ? "it lands" : "they land"} where the 3D shows`, run: () => import("./matchroom.js").then((m) => m.openMatchRoom(heads)) },
    sw("Invert pan", one ? "it pans the other way" : "all of them pan the other way", o.invert_pan, flip("invert_pan"), { icon: "swap" }),
    sw("Invert tilt", one ? "it tilts the other way" : "all of them tilt the other way", o.invert_tilt, flip("invert_tilt"), { icon: "swapv" }),
    limitsItem(heads),
    one ? { icon: "gauge", label: "Calibrate movement speed…", hint: "so the 3D moves as fast as the real one", run: () => openMotionCalibration(first) } : null,
  ] };
}
const limitsItem = (heads) => ({ icon: "limits", label: "Limits and orientation…", hint: heads.length > 1 ? "how far they may go, which way up" : "how far it may go, which way up", run: () => import("./rigtools.js").then((m) => m.openLimits(heads)) });
const movesOf = (x) => (x.map || []).some((r) => r === "pan" || r === "tilt");
const colourRow = (heads) => ({ icon: "colour", label: "Make a colour row of buttons…", hint: "one button per colour, one at a time", run: () => import("./quickbuttons.js").then((m) => m.makeColourRow(heads)) });

/** A light's menu (its ⋯ button, a right-click here or on the stage): what
 *  is done with it every day; moving it, and its patch, one step in. */
export function rowMenu(btn, head) {
  const hd = patch().find((x) => x.head_no === head);
  if (!hd) return;
  const heads = sameSelection(head);
  menu(btn, [
    top({ pic: lightPic(hd), name: hd.name || shortName(hd), small: `Light ${head} · ${shortName(hd)} · ${addr(hd)}`, rename: (name) => run("rename_head", { head, name }) }),
    keys([{ icon: "bulb", label: "Test this light…", title: "Does it answer, and does it do the right things", run: () => openLightTest(hd) },
      { icon: "locate", label: "Show it in the 3D", run: () => in3d("frame", [head]) },
      { icon: "pick", label: "Select all of this type", run: () => run("select_similar", { head }) }]),
    "-",
    ...groupItems(heads, (hd.body && hd.body.label) || hd.model || ""),
    colourRow(heads),
    "-",
    movesOf(hd) ? moveItems(heads, hd) : limitsItem(heads),
    { icon: "patch", label: "Address, type and channels", hint: `DMX ${addr(hd)}, ${count(hd.channels || (hd.map || []).length, "channel")}`, sub: [
      typed("DMX address", "universe.address", addr(hd), (v) => {
        const m = /^(\d+)[.:/ ](\d+)$/.exec(v);
        if (!m) { toast("Use universe.address, e.g. 2.1", "bad"); return false; }
        run("set_address", { head, universe: +m[1], address: +m[2] }, { toast: true });
        return true;
      }, { icon: "patch" }),
      { icon: "tag", label: "Change type…", hint: "another model or mode; its cues stay", run: () => openChangeType(heads) },
      "-",
      { icon: "sliders", label: "Show DMX channels", hint: "what each one sends now", run: () => openChannels([head]) },
      { icon: "pen", label: "What each channel does…", hint: "put a wrong one right", run: () => openProfileEditor(hd) },
      hd.photo ? { icon: "beam", label: "Light output in the 3D…", hint: `${hd.photo.lm} lm${hd.photo.lm_from === "estimate" ? " (estimated)" : hd.photo.lm_from === "yours" ? " (yours)" : ""}`,
        run: () => import("./lightdialogs.js").then((m) => m.openLightOutput(hd)) } : null,
    ] },
    "-",
    { icon: "warn", label: "Report a problem with this light…", hint: "its file, DMX and 3D go with it", run: () => openBugReport(head) },
    { icon: "bin", label: "Remove from the patch…", danger: true, run: async () => {
      if (await confirmBox(`Remove light ${head}, ${shortName(hd)}?`, "Undo brings it back.", { ok: "Remove", danger: true })) {
        run("remove_heads", { heads: [head] });
      }
    } },
  ]);
}

// A folded row (8 movers shown as one): the same tools, for all of them
export function foldMenu(anchor, heads) {
  const first = patch().find((x) => x.head_no === heads[0]);
  if (!first) return;
  const n = lights(heads.length);
  menu(anchor, [
    top({ pic: lightPic(first), name: shortName(first), small: [n, first.mode].filter(Boolean).join(" · ") }),
    keys([{ icon: "bulb", label: "Test them…", run: () => openLightTest(first) }, { icon: "locate", label: "Show them in the 3D", run: () => in3d("frame", heads) }, { icon: "pick", label: `Select these ${n}`, run: () => select(heads) }]),
    "-",
    ...groupItems(heads, `${first.body && first.body.label ? first.body.label : first.model} ×${heads.length}`),
    colourRow(heads),
    "-",
    movesOf(first) ? moveItems(heads, first) : limitsItem(heads),
    { icon: "tag", label: "Change their type…", hint: "another model or mode; their cues stay", run: () => openChangeType(heads) },
    { icon: "sliders", label: "Show their DMX channels", hint: "what each one sends now", run: () => openChannels(heads) },
    "-",
    { icon: "bin", label: `Remove ${n} from the patch…`, danger: true, run: async () => {
      if (await confirmBox("Remove from the patch", `Remove ${n} from the patch? Their cues and palettes forget them. Undo brings them back.`, { ok: `Remove ${n}`, danger: true })) run("remove_heads", { heads }, { toast: true });
    } },
  ]);
}

// ---------------------------------------------------------- DMX map
// Who owns which channels, universe by universe; clashes in red, each with
// a one-tap "move to the next free address".
const clashes = () => (state.snap && state.snap.clashes) || [];

function renderClashes() {
  const box = $("#fx-clash");
  const list = clashes();
  const key = JSON.stringify(list);
  if (box.dataset.key === key) return;
  box.dataset.key = key;
  box.hidden = !list.length;
  box.replaceChildren(...(list.length ? [
    h("b", `⚠ ${list.length} address clash${list.length > 1 ? "es" : ""}`),
    ...list.slice(0, 3).map((c) => h("div.clash-row",
      h("span", `#${c.a} and #${c.b} share ${c.universe}.${String(c.from).padStart(3, "0")}–${String(c.to).padStart(3, "0")}`),
      h("button.btn.small", { title: `Move #${c.b} to the first free block of addresses`,
        onclick: () => run("patch_move_free", { head: c.b }, { toast: true }) }, `Move #${c.b}`))),
    h("button.btn.small.ghost", { onclick: openDmxMap }, "Open the DMX map"),
  ] : []));
}

/** A laser, or a machine that makes smoke, sparks, confetti ... */
export const isFx = (hd) => (hd.map || []).some((r) => r.startsWith("laser_") || r.startsWith("fx_") || r === "fog") || (hd.body || {}).class === "sfx";

// Every channel of every universe: 32 to a row, each light a block across
// the channels it listens to, its number in it.  Pointing at a light, here
// or in the list beside it, lights it up in both.
export function openDmxMap(atUniverse = null) {
  const COLS = 32;
  const lenOf = (x) => x.channels || (x.map || []).length || 1;
  const hold = (n) => { for (const el of body.querySelectorAll("[data-of]")) el.classList.toggle("hot", n !== null && el.dataset.of === String(n)); };
  const point = (n) => ({ onmouseenter: () => hold(n), onmouseleave: () => hold(null) });
  const draw = () => {
    const heads = patch().slice().sort((a, b) => a.universe - b.universe || a.address - b.address);
    const bad = new Set(clashes().flatMap((c) => [c.a, c.b]));
    const unis = [...new Set(heads.map((x) => x.universe))].sort((a, b) => a - b);
    if (!unis.length) unis.push(1);
    return unis.map((u) => {
      const own = heads.filter((x) => x.universe === u), times = new Array(513).fill(0), blocks = [];
      own.forEach((x, k) => {
        const from = x.address, to = Math.min(512, x.address + lenOf(x) - 1);
        for (let c = from; c <= to; c++) times[c]++;
        const kind = (bad.has(x.head_no) ? ".clash" : isFx(x) ? ".fx" : k % 2 ? ".b" : ".a");
        // (a light over the end of a row goes on in the next)
        for (let c = from; c <= to;) {
          const row = Math.floor((c - 1) / COLS), end = Math.min(to, (row + 1) * COLS), n = end - c + 1;
          blocks.push(h("i.dmx-of" + kind + (c === from ? ".start" : "") + (end === to ? ".end" : ""), { dataset: { of: x.head_no }, ...point(x.head_no),
            title: `${x.head_no} ${x.name || x.model}: ${u}.${String(from).padStart(3, "0")} to ${String(to).padStart(3, "0")}`,
            style: { gridArea: `${row + 1} / ${((c - 1) % COLS) + 1} / span 1 / span ${n}` } }, c === from || (n > 5 && to - from + 1 - n < n) ? String(x.head_no) : ""));
          c = end + 1;
        }
      });
      const used = times.filter(Boolean).length;
      const rows = own.map((x) => h("div.dmx-row" + (bad.has(x.head_no) ? ".bad" : ""), { dataset: { of: x.head_no }, ...point(x.head_no) },
        h("b", String(x.head_no)), lightPic(x), h("span", x.name || x.model),
        bad.has(x.head_no) ? h("button.btn.small", { title: "To the first free addresses", onclick: () => run("patch_move_free", { head: x.head_no }, { toast: true }) }, "Move to free") : null,
        h("small", `${String(x.address).padStart(3, "0")}–${String(x.address + lenOf(x) - 1).padStart(3, "0")}`)));
      return h("section.dmx-uni", { dataset: { uni: u } },
        h("h4", `Universe ${u}`, h("small", used ? `${used} of 512 channels used` : "nothing on it yet")),
        h("div.dmx-grid", h("div.dmx-side", ...Array.from({ length: 16 }, (_, i) => h("small", String(i * COLS + 1)))),
          h("div.dmx-cells", { title: "" }, ...blocks)),
        h("div.dmx-list", ...rows));
    });
  };
  const body = h("div.dmx-map", ...draw());
  const close = modal({ title: "DMX map", wide: true, body,
    foot: [h("span.dmx-key", h("i.dmx-of.a.start.end"), "a light", h("i.dmx-of.fx.start.end"), "a laser or effect", h("i.dmx-of.clash.start.end"), "two on the same channels"),
      h("span.grow"), h("span.muted.small", "After moving a light here, set the same address on the light itself."), h("button.btn", { onclick: () => close() }, "Close")] });
  const off = on("snapshot", () => { if (!document.body.contains(body)) { off && off(); return; }
    const k = JSON.stringify([state.snap && state.snap.patch_rev, clashes()]);
    if (k !== body._k) { if (body._k) body.replaceChildren(...draw()); body._k = k; } });
  // (from a universe's strip in Set up: that universe in view)
  if (Number.isInteger(atUniverse)) {             // (an onclick hands it the event: ignored)
    const blk = body.querySelector(`.dmx-uni[data-uni="${atUniverse}"]`);
    if (blk) blk.scrollIntoView({ block: "start" });
  }
}

// RDM: the lights say what they are, where they're addressed and in which
// mode; the list compares that with the patch (needs an RDM node).
export async function openRdm() {
  const body = h("div.rdm");
  const close = modal({ title: "Ask the lights (RDM)", wide: true, body });
  const by = (n) => patch().find((x) => x.head_no === n);
  const at = (d) => (d.universe && d.address ? `${d.universe}.${String(d.address).padStart(3, "0")}` : "");
  async function ask() {
    body.replaceChildren(askingLights("Asking the lights what they are"));
    const d = await post("/api/console/rdm", {}).catch((e) => ({ error: e.message }));
    const r = d.result || {}, devs = r.devices || [], bad = d.error || (r.ok ? "" : r.error || "It didn't work");
    const setAddr = async (dev) => {
      const v = await promptBox("Set the light's address", `DMX address on universe ${dev.universe} (1-512)`, dev.address ? String(dev.address) : "", { ok: "Send to the light" });
      if (!v) return;
      const res = await post("/api/console/rdm", { set_address: { uid: dev.uid, universe: dev.universe, address: +v } }).catch((e) => ({ error: e.message }));
      const rr = res.result || {};
      toast(res.error || rr.error || `The light is now at ${dev.universe}.${v}`, res.error || rr.error ? "bad" : "ok");
    };
    const row = (dev) => foundRow(dev.status, by(dev.head), dev.name || `Light ${dev.head}`,
      [[at(dev), dev.footprint ? `${dev.footprint} channels` : "", dev.mode].filter(Boolean).join(" · "), dev.status === "ok" ? "" : dev.note],
      dev.status === "new" ? h("button.btn.small.primary", { onclick: () => { close(); run("add_heads", { query: dev.name, universe: dev.universe, address: dev.address }, { toast: true }); } }, "Add it") : null,
      dev.status === "different" ? h("button.btn.small.primary", { onclick: () => { close(); openChangeType([dev.head]); } }, "Change type…") : null,
      dev.uid ? h("button.btn.small.ghost", { title: dev.uid, onclick: () => setAddr(dev) }, "Set address…") : null);
    const part = (title, rows) => (rows.length ? [h("h3", title, h("small", rows.length)), h("ul", ...rows.map(row))] : []);
    const is = (k) => devs.filter((x) => x.status === k);
    body.replaceChildren(...(devs.length
      ? [...part("Not as patched", is("different")), ...part("Here, but not in the show", is("new")), ...part("Patched, but no answer", r.silent || []), ...part("As patched", is("ok"))]
      : [h("div.empty-note", icon("cable"), h("b", bad ? "The lights couldn't be asked" : "No light answered"),
        h("p", bad || `It needs a node with RDM switched on, and lights that support it${r.tried && r.tried !== "255.255.255.255" ? ` (asked ${r.tried})` : ""}. Many smaller lights don't: they work all the same.`),
        h("button.btn", { type: "button", onclick: ask }, "Ask again"))]));
  }
  await ask();
}

const parked = () => (state.snap && state.snap.parked) || [];
const lights = (n) => `${n} light${n === 1 ? "" : "s"}`;

/** The rest of the patch's tools (the Lights page ⋯): old copies and an empty rig. */
export const patchCleanup = () => [
  ...(autoCopies().length ? [{ icon: "clear", label: `Tidy ${autoCopies().length} auto group copies`,
    hint: "old “Auto ·” copies the show builder made", run: async () => {
      const n = autoCopies().length;
      if (await confirmBox("Tidy auto groups", `Delete the ${n} “Auto ·” group copies the show builder made? Your own groups, cues and buttons stay. Undo brings them back.`, { ok: "Tidy away", danger: true })) {
        run("group_delete", { auto: true }, { toast: true });
      }
    } }] : []),
  // takes every light out of the show: last, in red, the count said here and
  // again on the button that does it
  { icon: "bin", label: `Clear the whole patch${patch().length ? ` (${lights(patch().length)})` : ""}`, danger: true, disabled: !patch().length, run: async () => {
    const n = patch().length;
    if (await confirmBox("Remove every light?", "Every cue and palette loses them. Undo brings them back.", { ok: `Remove all ${lights(n)}`, danger: true })) post("/api/console/patch", { action: "clear" }).then(() => toast("Patch cleared - Undo brings it back"));
  } },
];

// the picked lights, and only them: the patch's own tools are on the Lights page
function toolsMenu(btn) {
  const sel = selected();
  const hl = (state.snap && state.snap.highlight) || {};
  const n = sel.length, held = parked(), mine = sel.filter((x) => held.includes(x)), every = (ic, label, role) => ({ icon: ic, label, run: () => run("select_query", { role }, { toast: true }) });
  menu(btn, [
    { head: "Select" },
    keys([every("aim", "Every moving light", "pan"), every("plot", "Every light with gobos", "gobo")]),
    { head: n ? `The ${count(n, "light")} selected` : "Select lights first" },
    n || hl.on ? choice("Find them on the rig", [["off", "Off", "bulb"], ["on", "Highlight", "highlight", "Full and white, to see which they are"], ["solo", "Solo", "solo", "Lit, and the rest dark"]], !hl.on ? "off" : hl.solo ? "solo" : "on",
      (k) => run("highlight", { state: k !== "off", solo: k === "solo" }, { toast: true }), { head: false }) : null,
    { icon: "rubout", label: "Clear their values", hint: "the rest of the programmer stays", disabled: !n, run: () => run("clear_heads", { heads: sel }, { toast: true }) },
    { head: "Park: held, whatever runs" },
    keys([{ icon: "dark", label: "Dark", title: "Park the selection dark", disabled: !n, run: () => run("park", { heads: sel, mode: "dark" }, { toast: true }) },
      { icon: "freeze", label: "As they are", title: "Park the selection as it is: frozen", disabled: !n, run: () => run("park", { heads: sel, mode: "hold" }, { toast: true }) },
      { icon: "undo", label: mine.length || !held.length ? "Let go" : `Let go all ${held.length}`, title: mine.length ? "Unpark the selection" : "Unpark every light", disabled: !held.length, run: () => run("unpark", mine.length ? { heads: sel } : { all: true }, { toast: true }) }]),
    mine.length && held.length > mine.length ? { icon: "undo", label: `Let go all ${held.length} parked`, run: () => run("unpark", { all: true }, { toast: true }) } : null,
    "-",
    { icon: "patch", label: "Open the Lights page", hint: "addresses, DMX, import", run: () => import("./workspaces.js").then((m) => m.usePage("lights")) },
  ]);
}

export async function exportCsv() {
  const r = await run("export_patch", {});
  if (!r.ok) return;
  const text = r.csv || "";
  if (!text) { toast(r.summary || "Exported", "ok"); return; }
  const blob = new Blob([text], { type: "text/csv" });
  const a = h("a", { href: URL.createObjectURL(blob), download: ((state.snap && state.snap.show_file) || "patch") + ".csv" });
  document.body.append(a);
  a.click();
  a.remove();
}

export async function scanRig() {
  toast("Scanning the network for Art-Net nodes…");
  try {
    const d = await post("/api/console/scan", { import: false });
    const r = d.result || {};
    const nodes = r.nodes || [];
    if (!nodes.length) {
      toast(r.message || r.scan_error || "No Art-Net nodes answered. Check the network cable and that the node is on the same subnet.", "bad", 7000);
      return;
    }
    toast(`${count(nodes.length, "node")} found: ${nodes.map((n) => (n.name || n.short_name || n.ip)).join(", ")}`, "ok", 7000);
  } catch (err) {
    toast(err.message, "bad");
  }
}

// ---------------------------------------------------------- drag and drop
// Drag a light (the selection when it is selected, or a folded run) onto a
// group to put it in.  (A group's menu takes lights out.)
const DRAG = "application/x-haze-heads";
let dragging = null;                     // {heads}
function dragStart(e) {
  const tr = e.target.closest && e.target.closest("tr[data-head]");
  if (!tr) return;
  let heads = tr.dataset.fold ? tr.dataset.fold.split(",").map(Number) : [+tr.dataset.head];
  const sel = selected();
  if (!tr.dataset.fold && sel.includes(heads[0]) && sel.length > 1) heads = [...sel];
  dragging = { heads };
  e.dataTransfer.setData(DRAG, JSON.stringify(dragging));
  e.dataTransfer.setData("text/plain", heads.map((n) => "#" + n).join(" "));
  e.dataTransfer.effectAllowed = "copy";
  document.body.classList.add("dragging-heads");
}
function dragEnd() {
  dragging = null;
  document.body.classList.remove("dragging-heads");
  for (const el of document.querySelectorAll(".drop-on")) el.classList.remove("drop-on");
}
// where a drop would go: a group's row
function dropTarget(el) {
  if (!dragging || !el || !el.closest) return null;
  const row = el.closest(".grp-row");
  return row ? { el: row, to: +row.dataset.group } : null;
}
function dragOver(e) {
  const t = dropTarget(e.target);
  for (const el of document.querySelectorAll(".drop-on")) if (!t || el !== t.el) el.classList.remove("drop-on");
  if (!t) return;
  e.preventDefault();
  e.dataTransfer.dropEffect = "copy";
  t.el.classList.add("drop-on");
}
async function drop(e) {
  const t = dropTarget(e.target);
  const d = dragging;
  dragEnd();
  if (!t || !d) return;
  e.preventDefault();
  run("group_edit", { group: t.to, add: d.heads }, { toast: true });
}
function wireDrag() {
  $("#fx-rows").addEventListener("dragstart", dragStart);
  $("#fx-rows").addEventListener("dragend", dragEnd);
}

async function makeGroup() {
  const sel = selected();
  if (!sel.length) { toast("Select lights first, then make a group"); return; }
  const name = await promptBox("New group", sel.length === 1 ? "Name" : `Name for these ${count(sel.length, "light")}`, "", { ok: "Create group", placeholder: "e.g. Back truss spots" });
  if (name) run("group_create", { name, heads: sel });
}

export function initFixtures() {
  $("#fx-rows").addEventListener("click", rowClick);
  wireDrag();
  wireGroups();
  $("#fx-rows").addEventListener("contextmenu", (e) => {
    const tr = e.target.closest("tr[data-head]");
    if (!tr) return;
    e.preventDefault();
    if (tr.dataset.fold) foldMenu(atPointer(e), tr.dataset.fold.split(",").map(Number));
    else rowMenu(atPointer(e), +tr.dataset.head);
  });
  $("#fx-rows").addEventListener("dblclick", (e) => {
    const tr = e.target.closest("tr[data-head]");
    if (!tr) return;
    tell3d("frame", tr.dataset.fold ? tr.dataset.fold.split(",").map(Number) : [+tr.dataset.head]);
  });
  // find a light: the field opens under the heading, Esc closes it
  const findBox = $("#fx-toolbar"), find = $("#fx-filter"), findBtn = $("#fx-find");
  const showFind = (on) => {
    findBox.hidden = !on;
    findBtn.classList.toggle("on", on);
    findBtn.setAttribute("aria-expanded", String(on));
    if (on) find.focus();
    else if (find.value) { find.value = ""; filterText = ""; render(); }
  };
  findBtn.addEventListener("click", () => showFind(findBox.hidden));
  find.addEventListener("input", (e) => { filterText = e.target.value; render(); });
  find.addEventListener("keydown", (e) => {
    if (e.key === "Enter") {
      const heads = visible().map((x) => x.head_no);
      if (heads.length) select(heads);
    }
    if (e.key === "Escape") { e.stopPropagation(); showFind(false); }
  });
  $("#add-btn").addEventListener("click", () => openAddDialog());
  $("#add-btn-2").addEventListener("click", () => openAddDialog());
  $("#fx-more").addEventListener("click", (e) => toolsMenu(e.currentTarget));
  $("#group-btn").addEventListener("click", makeGroup);
  $("#sel-group").addEventListener("click", (e) => selGroupMenu(e.currentTarget));
  initSelBar();
  on("snapshot", () => { modelDefs(); render(); renderClashes(); });
  on("models3d", render);
  on("selection", () => { render(); });
  on("lite", render);
  on("looks", paintLamps);
  void get;
}

export { makeGroup };
