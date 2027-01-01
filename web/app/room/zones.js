// Zones: what each part of the room is for.  They are laid on the room's
// plan, or on a picture of it, and pulled into shape (zoneboard.js); a real
// light can mark them out too, by being pointed at the corners.  Keep out
// holds for every light (app/engine/zones.py); the AI, the ready-made shows
// and roaming beams go by all of them (app/room/roomsense.py).
import { count, h, menu, modal, toast } from "../core/ui.js";
import { icon } from "../core/icons.js";
import { run, select } from "../core/actions.js";
import { on, patch, selected, state } from "../core/store.js";
import { areaOf, boxOf, curved } from "./roomgeo.js";
import { zoneBoard } from "./zoneboard.js";
import { ZONES, boxPoints, isBox, ovalPoints, zoneOf, zoneTint } from "./zoneshape.js";
import { ends, num } from "./itemform.js";

const GLYPH = {
  dancefloor: '<rect x="4" y="4" width="24" height="24" rx="1.5"/><path class="f" d="M4 5.5A1.5 1.5 0 0 1 5.5 4H12v8H4zM12 12h8v8h-8zM20 4h6.5A1.5 1.5 0 0 1 28 5.5V12h-8zM4 20h8v8H5.5A1.5 1.5 0 0 1 4 26.5zM20 20h8v6.500a1.500 1.500 0 0 1-1.500 1.500H20z"/>',
  standing: '<g class="f"><circle cx="8" cy="9" r="3"/><circle cx="17" cy="7" r="3"/><circle cx="25" cy="11" r="3"/><circle cx="6" cy="19" r="3"/><circle cx="15" cy="17" r="3"/><circle cx="24" cy="21" r="3"/><circle cx="13" cy="26" r="3"/></g>',
  vip: '<path d="M4 8a3 3 0 0 1 3-3h18a3 3 0 0 1 3 3v16a2.500 2.500 0 0 1-5 0V10H9v14a2.500 2.500 0 0 1-5 0z"/><circle class="f" cx="16" cy="19" r="4"/>',
  seating: '<circle class="f" cx="16" cy="16" r="5"/><circle cx="16" cy="5.500" r="2.600"/><circle cx="16" cy="26.500" r="2.600"/><circle cx="5.500" cy="16" r="2.600"/><circle cx="26.500" cy="16" r="2.600"/>',
  dj: '<rect x="2.500" y="8" width="27" height="16" rx="2"/><circle class="f" cx="9.500" cy="16" r="4.200"/><circle class="f" cx="22.500" cy="16" r="4.200"/><path d="M16 12v8"/>',
  stage: '<path d="M7 7h18l4 15H3z"/><path class="f" d="M3 22h26v4H3z"/>',
  bar: '<path class="f" d="M4 9h24v5H4z"/><path d="M4 9h24v5H4z"/><circle cx="8" cy="21" r="2.400"/><circle cx="16" cy="21" r="2.400"/><circle cx="24" cy="21" r="2.400"/>',
  foh: '<rect x="4" y="6" width="24" height="20" rx="2"/><path d="M10 10v12M16 10v12M22 10v12"/><path class="f" d="M8 17h4v3H8zM14 12h4v3h-4zM20 15h4v3h-4z"/>',
  backstage: '<path d="M3 5h26"/><path class="f" d="M5 5h5c0 9-1 15-5 22zM27 5h-5c0 9 1 15 5 22z"/><path d="M5 5v22c4-7 5-13 5-22M27 5v22c-4-7-5-13-5-22M16 5v14"/>',
  keepout: '<circle cx="16" cy="16" r="11"/><path d="M8.300 23.700 23.700 8.300"/>',
};
const glyph = (kind) => { const el = h("span.zk-pic", { style: zoneTint(kind), "aria-hidden": "true" }); el.innerHTML = `<svg viewBox="0 0 32 32">${GLYPH[kind] || GLYPH.standing}</svg>`; return el; };

const movers = () => patch().filter((x) => (x.map || []).includes("pan") && (x.map || []).includes("tilt"));
const known = (x) => !!(x && (x.match || x.align));
const venue = () => (state.snap && state.snap.venue) || {};
const nameOf = (z) => z.name || zoneOf(z.kind)[1];
const m1 = (v) => (Math.round(v * 10) / 10).toString();
const copy = (z) => JSON.parse(JSON.stringify(z));

/** The window.  `start`: "light" (point one at the room), "keepout" (the
 *  same, for what no beam may hit) or "stay" (which lights are kept in). */
export function openZones(start = "") {
  let zones = copy(venue().zones || []), past = [], sending = null, again = false, tab = start === "light" || start === "keepout" ? "light" : "plan";
  let suggested = [], open = true;

  // ------------------------------------------------------------- the board
  const board = zoneBoard({
    onPick: () => side(),
    onChange(why, was, i) {
      if (why === "remove") { remove(i); return; }
      const before = copy(zones); before[i].points = was;
      keep(before, why); send();
    },
    onDraw(pts, made, was) {
      if (pts !== null) { side(); return; }
      if (made) {
        const before = copy(zones);
        if (was.zone !== null) zones[was.zone].points = made; else zones.push({ kind: was.kind, name: freeName(was.kind), points: made });
        keep(before); lay();
        if (was.zone === null) board.pick(zones.length - 1);
        send();
        if (tab === "light") { corners = []; board.point(true, job === "area" ? kind : ""); }
      }
      side();
    },
    onPoint(p, dragging) { aim(p, dragging); },
    getPhoto: (w, hh) => import("../../js/stage/roomphoto.js").then((m) => m.photoRoom(venue(), patch().filter((x) => typeof x.x === "number"), { w, h: hh, view: "high" })),
  });
  board.past = () => past.length > 0;
  board.undo = () => { const last = past.pop(); if (!last) return; zones = JSON.parse(last.zones); lay(); send(); side(); };
  board.menuFor = (i) => [
    { icon: "pen", label: "Draw its shape again", disabled: !!zones[i].wall, run: () => board.draw(zones[i].kind, i) },
    { icon: "lock", label: "Keep lights in it…", disabled: zones[i].kind === "keepout" || !movers().length, run: () => { const b = panel.querySelector(".zl-stay"); if (b) b.click(); } },
    { icon: "bin", label: "Take it out", danger: true, run: () => remove(i) },
  ];
  let sized = "";
  const lay = () => {
    const v = venue(), room = v.room || {};
    // (laid out afresh only when the room itself changed)
    const key = JSON.stringify([room, v.stage, v.objects, v.rigging, patch().map((x) => [x.x, x.z])]);
    if (key !== sized) { sized = key; shown = { ...v }; lamps = patch().filter((x) => typeof x.x === "number").map((x) => ({ x: x.x, z: x.z })); }
    const own = (room.outline || []).filter((p) => Array.isArray(p) && p.length >= 2);
    walls = own.length > 2 ? own : room.width ? boxPoints((room.cx || 0) - room.width / 2, room.back || 0, (room.cx || 0) + room.width / 2, (room.back || 0) + room.depth) : [];
    board.set(zones, shown, lamps, walls);
  };
  let shown = {}, lamps = [], walls = [];

  // ----------------------------------------------- what changes is sent whole
  let lastWhy = "", lastAt = 0;
  const keep = (before, why = "") => {
    // (an arrow key held down is one step back)
    if (why === "nudge" && lastWhy === "nudge" && performance.now() - lastAt < 900) { lastAt = performance.now(); return; }
    lastWhy = why; lastAt = performance.now();
    past.push({ zones: JSON.stringify(before) }); if (past.length > 60) past.shift();
  };
  async function send() {
    if (sending) { again = true; return; }
    const mine = copy(zones);
    sending = run("venue_zones", { zones: mine }, { silentError: true });
    const r = await sending;
    sending = null;
    if (!r.ok) { toast(r.error || "The desk didn't answer", "bad"); past.pop(); zones = copy(venue().zones || []); again = false; lay(); side(); return; }
    // the desk's numbers for the new ones
    (r.ids || []).forEach((id, i) => { if (zones[i] && !zones[i].id && zones.length === mine.length) zones[i].id = id; });
    if (again) { again = false; send(); return; }
    find();
  }
  const off = on("snapshot", () => {
    if (!open || sending || again || board.busy || board.drawing) return;
    const now = venue().zones || [], id = board.picked !== null && zones[board.picked] ? zones[board.picked].id : null;
    if (JSON.stringify(now) !== JSON.stringify(zones)) { zones = copy(now); lay(); const i = zones.findIndex((z) => z.id === id); board.pick(i < 0 ? null : i); side(); } else lay();
  });
  const freeName = (k) => { const l = zoneOf(k)[1], used = new Set(zones.map((z) => z.name)); if (!used.has(l)) return l; for (let n = 2; ; n++) if (!used.has(`${l} ${n}`)) return `${l} ${n}`; };
  const change = (i, more, why = "") => { const before = copy(zones); Object.assign(zones[i], more); keep(before, why); lay(); send(); };
  const remove = (i) => { const before = copy(zones); zones.splice(i, 1); keep(before); board.pick(null); lay(); send(); side(); };
  const find = async () => { const r = await run("zones_suggest", {}, { silentError: true, quiet: true }); if (!open || !r.ok) return; suggested = r.zones || []; if (tab === "plan") finder(); };
  const missing = () => suggested.filter((z) => !z.there && !zones.some((q) => q.kind === z.kind && overlap(q.points, z.points)));

  // ------------------------------------------------------ putting one down
  const place = (k, at = null) => {
    const b = board.middle(), ready = missing().find((z) => z.kind === k);
    let points = !at && ready ? ready.points : null;
    if (!points) {
      const w = Math.min(k === "dancefloor" || k === "standing" ? 6 : 3, (b.x1 - b.x0) * 0.5), d = Math.min(k === "dancefloor" || k === "standing" ? 5 : 2.5, (b.z1 - b.z0) * 0.4);
      // the middle of the room, or the next free place beside it
      const spots = at ? [at] : [[0.5, 0.5], [0.25, 0.5], [0.75, 0.5], [0.5, 0.8], [0.25, 0.8], [0.75, 0.8], [0.25, 0.25], [0.75, 0.25]].map(([x, z]) => [b.x0 + (b.x1 - b.x0) * x, b.z0 + (b.z1 - b.z0) * z]);
      const box = (c) => { const x0 = Math.max(b.x0, Math.min(b.x1 - w, c[0] - w / 2)), z0 = Math.max(b.z0, Math.min(b.z1 - d, c[1] - d / 2)); return boxPoints(Math.round(x0 * 10) / 10, Math.round(z0 * 10) / 10, Math.round((x0 + w) * 10) / 10, Math.round((z0 + d) * 10) / 10); };
      points = box(spots.find((c) => !zones.some((q) => !q.wall && overlap(q.points, box(c)))) || spots[0]);
    }
    const before = copy(zones);
    zones.push({ kind: k, name: !at && ready ? ready.name : freeName(k), points: copy(points) });
    keep(before); lay(); board.pick(zones.length - 1); send(); side();
  };
  const card = (k) => {
    const [, label, , what] = zoneOf(k);
    const el = h("button.zk", { type: "button", title: what, style: zoneTint(k), dataset: { kind: k } }, glyph(k), h("span", k === "foh" ? "Sound desk" : k === "seating" ? "Tables" : label));
    // pressed: it is put where it belongs; carried: where it is let go
    el.addEventListener("pointerdown", (e) => {
      if (e.button !== 0) return;
      const from = [e.clientX, e.clientY]; let ghost = null;
      const move = (m) => {
        if (!ghost && Math.hypot(m.clientX - from[0], m.clientY - from[1]) > 6) { ghost = h("div.zk-ghost", { style: zoneTint(k) }, zoneOf(k)[1]); document.body.append(ghost); }
        if (ghost) { ghost.style.left = `${m.clientX}px`; ghost.style.top = `${m.clientY}px`; }
      };
      const end = (u) => {
        window.removeEventListener("pointermove", move); window.removeEventListener("pointerup", end); window.removeEventListener("pointercancel", end);
        if (!ghost) return;
        ghost.remove();
        el.dataset.carried = "1"; setTimeout(() => delete el.dataset.carried, 0);
        const p = u.type === "pointerup" ? board.dropAt(u.clientX, u.clientY) : null;
        if (p) place(k, p);
      };
      window.addEventListener("pointermove", move); window.addEventListener("pointerup", end); window.addEventListener("pointercancel", end);
    });
    el.addEventListener("click", () => { if (!el.dataset.carried) place(k); });
    return el;
  };

  // --------------------------------------------------------- the left side
  const panel = h("div.room-side.zs"), findRow = h("div.zs-find");
  function finder() {
    const m = missing();
    findRow.hidden = !m.length;
    if (!m.length) return;
    findRow.replaceChildren(h("button.btn.zs-go", { type: "button", onclick: () => {
      const before = copy(zones);
      for (const z of m) zones.push({ kind: z.kind, name: zones.some((q) => q.name === z.name) ? freeName(z.kind) : z.name, points: copy(z.points) });
      keep(before); board.pick(null); lay(); send(); side();
      toast(m.length === 1 ? `${m[0].name} is in` : `${count(m.length, "zone")} put in from what stands in the room. Pull them into shape where you like.`, "ok", 4000);
    } }, "Find them for me"), h("p.muted.small", `From what stands in the room: ${list(m.map((z) => z.name))}.`));
  }
  const list = (names) => (names.length < 2 ? names.join("") : `${names.slice(0, -1).join(", ")} and ${names[names.length - 1]}`);

  const size = (z) => { if (z.wall) return "the whole wall"; const b = boxOf(z.points); return isBox(z.points) ? `${m1(b.x1 - b.x0)} × ${m1(b.z1 - b.z0)} m` : `${Math.round(areaOf(z.points))} m²`; };
  const stays = (z) => patch().filter((x) => (x.stay || []).includes(z.id));

  function row(z, i) {
    const on = board.picked === i, held = stays(z);
    const li = h("li" + (on ? ".on" : ""), { style: zoneTint(z.kind) });
    li.append(h("button.zl-row", { type: "button", "aria-expanded": String(on), onclick: () => board.pick(on ? null : i) }, h("i.zl-dot" + (z.kind === "keepout" ? ".no" : "")), h("b", nameOf(z)), h("span", size(z)), held.length && !on ? h("em", { title: `${count(held.length, "light")} kept in here` }, icon("lock"), String(held.length)) : null));
    if (on) li.append(more(z, i, held));
    return li;
  }
  function more(z, i, held) {
    const kindSel = h("select.select", { "aria-label": "What it is" }, ...ZONES.map(([k, l]) => h("option", { value: k }, l)));
    kindSel.value = z.kind;
    kindSel.addEventListener("change", () => { const std = ZONES.some((q) => z.name === q[1] || !z.name); change(i, { kind: kindSel.value, ...(std ? { name: freeName(kindSel.value) } : {}), density: -1 }); side(); });
    const name = h("input", { type: "text", value: z.name || "", placeholder: zoneOf(z.kind)[1], maxlength: 40, "aria-label": "Its name" });
    name.addEventListener("change", () => { change(i, { name: name.value.trim() || zoneOf(z.kind)[1] }); side(); });
    const b = boxOf(z.points), box = isBox(z.points), round = curved(z.points).filter(Boolean).length > 5;
    const to = (w, d) => { const n = { x0: (b.x0 + b.x1 - w) / 2, x1: (b.x0 + b.x1 + w) / 2, z0: (b.z0 + b.z1 - d) / 2, z1: (b.z0 + b.z1 + d) / 2 }; const kx = w / (b.x1 - b.x0), kz = d / (b.z1 - b.z0); change(i, { points: z.points.map(([x, y]) => [Math.round((n.x0 + (x - b.x0) * kx) * 100) / 100, Math.round((n.z0 + (y - b.z0) * kz) * 100) / 100]) }); side(); };
    const wide = num(m1(b.x1 - b.x0), (v) => v >= 0.3 && to(v, b.z1 - b.z0), { min: 0.3, step: 0.1 }), deep = num(m1(b.z1 - b.z0), (v) => v >= 0.3 && to(b.x1 - b.x0, v), { min: 0.3, step: 0.1 });
    wide.setAttribute("aria-label", "Wide, metres"); deep.setAttribute("aria-label", "Deep, metres");
    const shapes = h("div.seg.zl-shape", h("button" + (box ? ".on" : ""), { type: "button", onclick: () => { change(i, { points: boxPoints(b.x0, b.z0, b.x1, b.z1) }); side(); } }, "Box"), h("button" + (round ? ".on" : ""), { type: "button", onclick: () => { change(i, { points: ovalPoints(b) }); side(); } }, "Round"),
      h("button" + (box || round ? "" : ".on"), { type: "button", title: "Corner by corner, any shape", onclick: () => board.draw(z.kind, i) }, "Draw it"));
    const crowd = !["keepout", "backstage", "stage", "dj"].includes(z.kind);
    return h("div.zl-more", h("p", zoneOf(z.kind)[3] + "."),
      h("div.zl-line.two", z.wall ? null : kindSel, name),
      z.wall ? null : shapes, z.wall ? null : h("div.zl-line.nums", wide, h("span", "by"), deep, h("span", "metres")),
      crowd ? h("div.zl-line.people", h("span", "People"), ends("Empty", "Packed", z.density >= 0 ? z.density : 0.5, (v) => change(i, { density: v }, "density"))) : null,
      h("div.zl-line", z.kind !== "keepout" && movers().length ? h("button.btn.small.zl-stay", { type: "button", title: "Whatever they play, these beams stay inside", onclick: (e) => stayMenu(e.currentTarget, z, held) }, icon("lock"), held.length ? `${count(held.length, "light")} kept in here` : "Keep lights in it…") : null,
        h("button.btn.small.zl-out", { type: "button", onclick: () => remove(i) }, "Take it out")));
  }
  function stayMenu(btn, z, held) {
    const all = movers().map((x) => x.head_no), sel = selected().filter((n) => all.includes(n)), said = async (heads, more = {}) => { await run("stay_in", { heads, zones: [z.id], ...more }, { toast: true }); setTimeout(side, 200); };
    const groups = ((state.snap && state.snap.groups) || []).map((g) => [g.name, (g.heads || g.members || []).filter((n) => all.includes(n))]).filter((g) => g[1].length && g[1].length < all.length);
    menu(btn, [
      sel.length ? { icon: "pick", label: `The ${sel.length === 1 ? "light" : `${sel.length} lights`} selected now`, run: () => said(sel, { add: true }) } : null,
      { icon: "aim", label: "Every moving light", hint: String(all.length), run: () => said(all, { add: true }) },
      ...groups.slice(0, 10).map(([n, heads]) => ({ icon: "group", label: n, hint: String(heads.length), run: () => said(heads, { add: true }) })),
      held.length ? "-" : null,
      held.length ? { icon: "undo", label: "Let them go anywhere", run: () => said(held.map((x) => x.head_no), { clear: true }) } : null,
    ].filter(Boolean));
  }
  const drawBar = () => {
    const d = board.drawing;
    return h("section.zs-draw", { style: zoneTint(d.kind) }, h("h3", glyph(d.kind), d.zone === null ? zoneOf(d.kind)[1] : nameOf(zones[d.zone])),
      h("p", "Drag a box, or click its corners one after the other. It ends at the first corner."),
      h("div.zl-line", h("button.btn.primary", { type: "button", disabled: d.pts.length < 3, onclick: () => board.finish() }, "That's it"), h("button.btn", { type: "button", onclick: () => board.cancel() }, "Cancel")));
  };
  function planSide() {
    if (board.drawing) { panel.replaceChildren(drawBar()); return; }
    const had = panel.querySelector(".zl"), top = panel.scrollTop;
    finder();
    panel.replaceChildren(
      h("section", h("h3", zones.length ? "Add a zone" : "What is where in this room?"), findRow, h("div.zk-grid", ...ZONES.map(([k]) => card(k)))),
      zones.length ? h("section", h("h3", "In this room"), h("ul.zl", ...zones.map(row))) : h("section", h("p.muted", "The AI, the ready-made shows and roaming beams go by the zones: the show on the dance floor, soft light on the VIP, nothing in the DJ's eyes. Keep out holds for every light, whatever it plays.")));
    if (had) panel.scrollTop = top;
    const li = panel.querySelector(".zl li.on");
    if (li) li.scrollIntoView({ block: "nearest" });
  }

  // -------------------------------------------------- pointing a real light
  let light = null, fine = false, spot = null, corners = [], kind = "dancefloor", job = start === "keepout" ? "keepout" : "area", whereT = 0, aimT = 0, aimTo = null;
  const wall = h("p.zs-spot");
  const useLight = async (n) => {
    light = n;
    await select([light]);
    run("highlight", { state: true, solo: true }, { silentError: true });
    where(); side();
  };
  const where = () => {
    clearTimeout(whereT);
    whereT = setTimeout(async () => {
      if (tab !== "light" || !open) return;
      const r = await run("beam_spot", { head: light }, { silentError: true, quiet: true }), x = patch().find((q) => q.head_no === light);
      if (tab !== "light" || !open) return;
      spot = r.ok ? { x: r.x, z: r.z, in_room: r.in_room } : null;
      wall.textContent = spot ? spot.in_room ? "" : job === "keepout" ? "The beam is on a wall: the whole wall will be kept out." : "The beam lands outside the room as drawn." : "The beam doesn't come down on the floor. Aim it lower.";
      board.beam(spot && spot.in_room ? { spot: [spot.x, spot.z], light: x && typeof x.x === "number" ? [x.x, x.y || 0, x.z || 0] : null } : null);
      const go = panel.querySelector(".zs-put"); if (go) go.disabled = !spot;
    }, 160);
  };
  const aim = (p, dragging) => {
    // the light follows a finger on the plan; the arrows do the last bit
    aimTo = p;
    if (aimT) return;
    aimT = setTimeout(async () => { const q = aimTo; aimT = 0; const r = await run("aim_at", { x: Math.round(q[0] * 100) / 100, y: 0, z: Math.round(q[1] * 100) / 100, heads: [light], glide: 0 }, { silentError: true }); if (!r.ok && !dragging) toast(r.error, "bad"); where(); }, dragging ? 90 : 0);
  };
  const nudge = (axis, dir) => run("nudge", { axis, step: dir * (fine ? 0.002 : 0.02) }).then(where);
  const ARROW = { up: "M3 10.5l5-5 5 5", down: "M3 5.5l5 5 5-5", left: "M10.5 3l-5 5 5 5", right: "M5.5 3l5 5-5 5" };
  const arrow = (dir, axis, sign, label) => { const b = h("button.btn.lineup-arrow." + dir, { type: "button", "aria-label": label, title: label, onclick: () => nudge(axis, sign) }); b.innerHTML = `<svg viewBox="0 0 16 16" class="ic" aria-hidden="true"><path d="${ARROW[dir]}"/></svg>`; return b; };
  const trouble = () => {
    const st = state.snap || {}, l = state.lite || {};
    if (l.blackout ?? st.blackout) return ["Blackout is on, so the light is dark.", "Blackout off", () => run("blackout", { state: 0 })];
    if ((l.master ?? st.master ?? 100) < 15) return ["The master is almost at zero, so the light is dark.", "Master to full", () => run("master", { level: 100 })];
    if (!st.live) return ["The desk isn't live: only the light in the 3D moves.", "Go live…", () => import("../shell/topbar.js").then((m) => m.goLive())];
    return null;
  };
  function lightSide() {
    const all = movers(), x = all.find((q) => q.head_no === light), t = trouble();
    const pickL = h("select.select", { "aria-label": "The light that points" }, ...all.map((q) => h("option", { value: q.head_no }, `${q.head_no}  ${q.name || "Light"}${known(q) ? "" : " (not matched)"}`)));
    pickL.value = String(light);
    pickL.addEventListener("change", () => useLight(+pickL.value));
    const pad = h("div.lineup-pad", arrow("up", "tilt", 1, "Tilt one way"), arrow("left", "pan", -1, "Pan one way"),
      h("button.btn.small.lineup-fine" + (fine ? ".on" : ""), { type: "button", "aria-pressed": String(fine), onclick: (e) => { fine = !fine; e.currentTarget.classList.toggle("on", fine); e.currentTarget.setAttribute("aria-pressed", String(fine)); } }, "Fine"),
      arrow("right", "pan", 1, "Pan the other way"), arrow("down", "tilt", -1, "Tilt the other way"));
    const jobs = h("div.seg.zs-jobs", ...[["area", "Mark a zone"], ["keepout", "Keep beams off"]].map(([k, l]) => h("button" + (job === k ? ".on" : ""), { type: "button", onclick: () => { job = k; corners = []; board.point(false); board.point(true, k === "area" ? kind : ""); side(); where(); } }, l)));
    const out = corners.filter((c) => !c.in_room).length;
    const kindSel = h("select.select", { "aria-label": "What it is" }, ...ZONES.filter((z) => z[0] !== "keepout").map(([k, l]) => h("option", { value: k }, l)));
    kindSel.value = kind;
    kindSel.addEventListener("change", () => { kind = kindSel.value; board.point(true, kind); });
    panel.replaceChildren(
      h("section", h("h3", "The light that points"), pickL,
        x && !known(x) ? h("p.zs-note", "Not matched with the real light yet, so what it marks may be off. ", h("button.linkish", { type: "button", onclick: () => { close(); import("./matchroom.js").then((m) => m.openMatchRoom([light])); } }, "Match it first")) : null,
        t ? h("div.mr-note", h("span", t[0]), h("button.btn.small", { type: "button", onclick: async () => { await t[2](); setTimeout(side, 400); } }, t[1])) : null),
      h("section", h("p", "Press the room and the light goes there. The arrows do the last bit."), pad, wall),
      h("section", jobs, ...(job === "area" ? [
        h("p", corners.length ? `${count(corners.length, "corner")}. Go on round its edge.` : "Point at each corner, going round its edge."), h("div.zl-line", kindSel),
        h("button.btn.primary.zs-put", { type: "button", disabled: !spot, onclick: () => { if (!spot) return; corners.push({ ...spot }); board.put([spot.x, spot.z]); side(); } }, `Corner ${corners.length + 1} is here`),
        out ? h("p.zs-note", `${count(out, "corner")} outside the room as drawn: it must be bigger. `, h("button.linkish", { type: "button", onclick: async () => { await run("room_fit", { points: corners.map((c) => [c.x, c.z]) }, { toast: true }); corners = corners.map((c) => ({ ...c, in_room: true })); setTimeout(() => { lay(); side(); }, 300); } }, "Make the room fit")) : null,
        corners.length ? h("div.zl-line", h("button.btn", { type: "button", disabled: corners.length < 3, onclick: () => board.finish() }, "That's all of them"), h("button.btn.ghost", { type: "button", onclick: () => { corners.pop(); board.takeBack(); side(); } }, "One back")) : null,
      ] : [
        h("p", "Point at what no beam may hit: a mirror, a camera, the bar staff. Do it again close by and the area grows. On a wall, the whole wall is kept out."),
        h("button.btn.primary.zs-put.no", { type: "button", disabled: !spot, onclick: async () => {
          const before = copy(zones), r = await run("keep_out_here", { head: light }, { toast: true });
          if (r.ok) { keep(before); zones = copy((r.venue || venue()).zones || zones); lay(); side(); }
        } }, "Keep beams off here"),
      ])));
    if (spot === null && !wall.textContent) wall.textContent = "";
  }
  const side = () => { if (!open) return; if (tab === "light") lightSide(); else planSide(); };

  // ------------------------------------------------------------ the window
  const tabs = h("div.seg.room-tabs", ...[["plan", "Draw them"], ["light", "Point a light"]].map(([k, l]) => h("button", { type: "button", dataset: { k }, onclick: () => show(k) }, l)));
  const show = (k) => {
    const all = movers();
    if (k === "light" && !all.length) { toast("Add a moving light first: it is what points at the room"); k = "plan"; }
    if (tab === "light" && k !== "light") run("highlight", { state: false }, { silentError: true });
    tab = k;
    tabs.querySelectorAll("button").forEach((b) => b.classList.toggle("on", b.dataset.k === k));
    if (board.drawing) board.cancel();
    corners = [];
    if (k === "light") {
      board.pick(null); board.point(true, job === "area" ? kind : "");
      const sel = selected();
      useLight(light ?? (all.find((x) => sel.includes(x.head_no) && known(x)) || all.find(known) || all.find((x) => sel.includes(x.head_no)) || all[0]).head_no);
    } else board.point(false);
    side();
  };
  const close = modal({ title: "Zones", wide: true, body: h("div.room-dlg.zones-dlg", tabs, h("div.room-split", panel, board.el)),
    foot: [h("span.muted.small.grow", "Every change is in at once."), h("button.btn.primary", { type: "button", onclick: () => close() }, "Done")],
    onClose: () => { open = false; if (typeof off === "function") off(); clearTimeout(whereT); if (tab === "light") run("highlight", { state: false }, { silentError: true }); } });
  lay();
  show(tab);
  find();
  if (start === "stay") { const i = zones.findIndex((z) => z.kind !== "keepout"); if (i >= 0) board.pick(i); }
  return close;
}

function overlap(a, b) {
  const p = boxOf(a), q = boxOf(b);
  return Math.min(p.x1, q.x1) - Math.max(p.x0, q.x0) > 0.4 && Math.min(p.z1, q.z1) - Math.max(p.z0, q.z0) > 0.4;
}
