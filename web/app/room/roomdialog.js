// Make the room: a ready-made one picked by its picture, one drawn on the
// board (from a shape, corner by corner, or over a floor plan), or one
// described in words (read offline, or by the AI when there is a key) that
// lands on the same board.  What a new room would hold is drawn from exactly
// what the engine will build (venue_preview), so there is no second copy of
// the shape maths here.
import { act, post } from "../core/api.js";
import { run } from "../core/actions.js";
import { state } from "../core/store.js";
import { count, h, modal, toast } from "../core/ui.js";
import { icon } from "../core/icons.js";
import { finishPicker } from "./finishes.js";
import { roomBoard } from "./roomboard.js";
import { boxOf } from "./roomgeo.js";

const SHAPES = [
  ["rectangle", "Rectangle"], ["l", "L-shape"], ["t", "T-shape"], ["u", "U-shape"],
  ["octagon", "Octagon"], ["round", "Round"], ["wedge", "Fan"],
];
const KINDS = [["club", "Club"], ["small_club", "Small club / bar"], ["warehouse", "Warehouse"], ["concert", "Concert"],
  ["theatre", "Theatre"], ["ballroom", "Ballroom / event"], ["outdoor", "Outdoor"]];
const EXAMPLES = [
  "a 12 x 8 m club, bar on the left, DJ booth on a 40 cm riser",
  "L-shaped warehouse 30 by 20 m, 8 m ceiling, 4 pillars, stage 10 x 5 m at the back",
  "small bar 40 ft x 25 ft, 3.2 m ceiling, DJ in the corner, no truss",
  "round ballroom 24 m across, 6 m high, tables, balcony at the back, screen",
];
// thumbnails for the shape cards (a 40 x 40 box, stage end at the top)
const THUMB = {
  rectangle: "4,6 36,6 36,34 4,34", l: "4,6 36,6 36,20 22,20 22,34 4,34", t: "4,6 36,6 36,17 27,17 27,34 13,34 13,17 4,17",
  u: "4,6 36,6 36,34 26,34 26,21 14,21 14,34 4,34", octagon: "12,6 28,6 36,14 36,26 28,34 12,34 4,26 4,14",
  round: [...Array(20)].map((_, i) => `${20 + 16 * Math.cos(i * Math.PI / 10)},${20 + 14 * Math.sin(i * Math.PI / 10)}`).join(" "),
  wedge: "13,6 27,6 36,34 4,34",
};
function numField(label, value, opts = {}) {
  const input = h("input", { type: "number", step: opts.step || 0.5, min: opts.min ?? 0.5, value: value ?? "", placeholder: opts.placeholder || "" });
  return [h("label.field", h("span", label), input), input];
}

// the room there is: its corners, stage end first
function wallsNow(room) {
  if ((room.outline || []).length > 2) return room.outline.map((p) => [+p[0], +p[1]]);
  if (!(+room.width > 0)) return null;
  const cx = +room.cx || 0, w = +room.width, z = +room.back || 0, d = +room.depth || w;
  return [[cx - w / 2, z], [cx + w / 2, z], [cx + w / 2, z + d], [cx - w / 2, z + d]];
}

export function openRoomDialog(start = "template") {
  start = { shape: "draw", plan: "draw" }[start] || start;
  const now = (state.snap && state.snap.venue) || {};
  const patch = (state.snap && state.snap.patch) || [];
  const lights = patch.length;
  const cur = now.room || {}, had = wallsNow(cur);
  const holds = (now.rigging || []).length + (now.objects || []).length + (now.stage ? 1 : 0);
  const tabs = h("div.seg.room-tabs"), side = h("div.room-side"), pane = h("div.room-pane");
  let close = () => {};
  // the lit button in the window's foot is the open tab's own
  const lit = h("span");
  const act1 = (label, onclick, off = false) => { const b = h("button.btn.primary", { type: "button", disabled: off, onclick }, label); lit.replaceChildren(b); return b; };
  const done = (res) => { if (res && res.ok) close(); };

  // ----------------------------------------------------------- ready-made
  const templatePane = () => {
    const box = h("div.rooms");
    const now = (state.snap && state.snap.venue && state.snap.venue.template) || "";
    let make = () => {};
    const use = act1("Use this room", () => make(), true);
    (async () => {
      const info = await run("venue_info", {}, { silentError: true });
      const list = (info && info.templates) || [];
      let t = null;
      const [wF, w] = numField("Width (m)", "", { min: 4 }), [dF, d] = numField("Depth (m)", "", { min: 4 }), [hF, ht] = numField("Ceiling (m)", "", { min: 2.2, step: 0.1 });
      const walls = finishPicker("wall", "plaster");
      const wallF = h("div.rooms-walls", h("span", "Walls"), walls);
      const name = h("b");
      const foot = h("div.rooms-foot", h("div.rooms-pick", name,
        h("span.muted", lights ? `Your ${lights} light${lights === 1 ? " goes" : "s go"} with it. Undo brings your room back.` : "The lights you add hang on its trusses.")),
      h("div.rooms-size", wF, dF, hF), wallF);
      make = async () => done(await run("venue_template", {
        name: t.key, width: +w.value || null, depth: +d.value || null, height: +ht.value || null, wall: t.wall ? walls.value : null }, { toast: true }));
      const pick = (one) => {
        t = one;
        box.querySelectorAll(".room-card").forEach((el) => el.setAttribute("aria-pressed", String(el.dataset.room === t.key)));
        [w.value, d.value, ht.value] = t.size;
        name.textContent = t.name;
        wallF.hidden = !t.wall;
        if (t.wall) walls.set(t.wall);
        foot.hidden = false;
        use.disabled = false;
      };
      foot.hidden = true;
      box.replaceChildren(h("div.room-cards", ...list.map((one) => h("button.room-card", { type: "button", dataset: { room: one.key }, "aria-pressed": "false",
        onclick: () => pick(one), ondblclick: () => { pick(one); make(); } },
      h("img", { src: `/img/rooms/${one.key}.webp`, alt: "", width: 720, height: 450, draggable: false }),
      h("span.room-card-text", h("b", one.name, one.key === now ? h("i", "now") : null),
        h("small", `${one.size[0]} × ${one.size[1]} m, ${one.size[2]} m high`), h("small", one.about))))), foot);
    })();
    return box;
  };

  // ----------------------------------------------------------- the board
  // One board for a room that is drawn and one that is described: what is
  // read lands on it, and is pulled right by hand.
  const room = { height: +cur.height || 5, inside: holds ? "keep" : "layout", kind: "club", said: null, name: "" };
  let make = null, timer = 0, asked = 0, paintSide = () => {};
  const board = roomBoard({ onDrop: (f) => { show("draw"); planFrom(f); }, onChange: (why) => { if (why === "walls") room.name = ""; changed(); } });
  const spec = () => ({ ...(room.inside === "said" && room.said ? room.said : { kind: room.kind, layout: true, bar: { side: "front" } }), height: room.height, outline: board.walls, ...(room.name ? { name: room.name } : {}) });
  const changed = () => {
    if (make) make.disabled = !board.ok();
    paintSide();
    clearTimeout(timer);
    if (!board.walls) return;
    if (room.inside === "keep") { board.setThings(holds || lights ? now : null, patch); return; }
    timer = setTimeout(async () => {
      const mine = ++asked, r = await act("venue_preview", { spec: spec() });
      if (mine === asked && r.ok && board.walls && room.inside !== "keep") board.setThings(r.preview, [], r.preview.room.outline);
    }, 90);
  };
  const shape = async (key) => {
    const b = board.size() || (had ? boxOf(had) : null), w = b ? b.x1 - b.x0 : 16, d = b ? b.z1 - b.z0 : 20;
    const r = await act("venue_preview", { spec: { shape: key, width: w, depth: d, height: room.height, layout: false } });
    if (!r.ok) { toast(r.error || "Couldn't draw it", "bad"); return; }
    // (where the room stands now, so what is in it stays inside)
    const to = r.preview.room.outline, a = boxOf(to), o = had ? boxOf(had) : a;
    const dx = (o.x0 + o.x1) / 2 - (a.x0 + a.x1) / 2, dz = o.z0 - a.z0;
    room.name = "";
    board.setWalls(to.map(([x, z]) => [x + dx, z + dz]));
    changed();
  };
  const makeIt = async () => {
    if (!board.ok()) return;
    let plan = board.plan;
    if (plan && !plan.id) {
      try { plan = { ...plan, id: (await post("/api/console/underlay", { data: plan.src })).id }; } catch (e) { toast(e.message, "bad"); return; }
    }
    if (plan) plan = { id: plan.id, x: plan.x, z: plan.z, width: plan.width, aspect: plan.aspect, rot: plan.rot || 0, opacity: plan.opacity, show: true };
    done(room.inside === "keep" ? await run("venue_room", { outline: board.walls, height: room.height, plan }, { toast: true })
      : await run("venue_build", { spec: spec(), plan }, { toast: true }));
  };
  // ------------------------------------------------------ the floor plan
  const planFrom = async (f) => {
    let got;
    planKey.textContent = "Reading the plan…";
    try { got = await (await import("./venuepanel.js")).fileToImage(f); } catch (e) { toast(`Couldn't read that file: ${e.message || e}`, "bad"); paintSide(); return; }
    const c = got.canvas, width = got.metres || 20;
    // (black on white: turned dark for the board; a drawing that is dark already stays)
    const tiny = h("canvas", { width: 16, height: 16 }), g = tiny.getContext("2d");
    g.drawImage(c, 0, 0, 16, 16);
    const dark = g.getImageData(0, 0, 16, 16).data.reduce((a, v, i) => a + (i % 4 < 3 ? v : 0), 0) / 768 < 120;
    const plan = { dark, src: c.toDataURL(got.type, 0.9), width, aspect: c.width / c.height, x: 0, z: width / (c.width / c.height) / 2, opacity: 0.65 };
    board.setPlan(plan, { ask: !got.metres });
    if (got.metres && got.outline) { board.setWalls(got.outline.map(([x, z]) => [x + plan.x, z + plan.z])); toast("The walls are the ones in the drawing", "ok"); } else if (got.metres) board.drawNew();
    changed();
  };
  const planFile = h("input", { type: "file", accept: ".png,.jpg,.jpeg,.webp,.gif,.svg,.pdf,.dxf,.dwg", hidden: true, onchange: () => { if (planFile.files[0]) planFrom(planFile.files[0]); planFile.value = ""; } });
  const planKey = h("span");

  // --------------------------------------------------------------- draw it
  const drawSide = () => {
    const num = (label, value, min, go, step = 0.1) => { const [f, i] = numField(label, value, { min, step }); i.addEventListener("change", () => { const v = +i.value; if (v >= min) go(v); else paintSide(); }); return [f, i]; };
    const across = () => { const b = board.size(); return b ? [b.x1 - b.x0, b.z1 - b.z0].map((v) => Math.round(v * 100) / 100) : ["", ""]; };
    const [wF, w] = num("Wide (m)", "", 1, (v) => { board.resize(v, across()[1]); room.name = ""; changed(); });
    const [dF, d] = num("Deep (m)", "", 1, (v) => { board.resize(across()[0], v); room.name = ""; changed(); });
    const [hF, ht] = num("High (m)", room.height, 2.2, (v) => { room.height = v; changed(); });
    const cards = h("div.shape-cards", ...SHAPES.map(([key, label]) => h("button.shape-card", { type: "button", dataset: { shape: key }, onclick: () => shape(key),
      html: `<svg viewBox="0 0 40 40"><polygon points="${THUMB[key]}"/></svg><span>${label}</span>` })),
    h("button.shape-card.own", { type: "button", dataset: { shape: "own" }, onclick: () => { board.drawNew(); changed(); },
      html: '<svg viewBox="0 0 40 40"><path d="M7 31V9h20v9"/><circle cx="7" cy="31" r="2.6"/><circle cx="7" cy="9" r="2.6"/><circle cx="27" cy="9" r="2.6"/><circle cx="27" cy="18" r="2.6"/><path class="to" d="M27 21v10H10"/></svg><span>Corner by corner</span>' }));
    const inside = h("div.room-choice"), note = h("p.muted.small"), kind = h("select.select", { "aria-label": "Kind of room", onchange: () => { room.kind = kind.value; changed(); } }, ...KINDS.map(([v, l]) => h("option", { value: v }, l)));
    kind.value = room.kind;
    const planBox = h("div.room-plankeys");
    paintSide = () => {
      const [a, b] = across();
      for (const [i, v] of [[w, a], [d, b], [ht, room.height]]) if (document.activeElement !== i) i.value = v;
      w.disabled = d.disabled = a === "";
      inside.replaceChildren(...[holds ? ["keep", "Keep what is in it", "stage, trusses, furniture and lights"] : null, room.said ? ["said", "What you described", "from your words"] : null,
        ["layout", "Fill it for me", "stage, dance floor, bar and trusses"], holds ? null : ["keep", "Leave it empty", "only the walls"]].filter(Boolean).map(([key, label, sub]) =>
        h("button", { type: "button", role: "radio", "aria-checked": String(room.inside === key), onclick: () => { room.inside = key; changed(); } }, h("b", label), h("small", sub))));
      kind.parentNode.hidden = room.inside !== "layout";
      note.textContent = room.inside === "keep" ? (holds ? "Anything left outside the new walls is moved in, with the lights on it." : "")
        : holds ? `What is in the room now is replaced.${lights ? ` Your ${count(lights, "light")} move onto the new trusses.` : ""}` : "";
      note.hidden = !note.textContent;
      const p = board.plan;
      planKey.textContent = p ? "Another plan…" : "Put a floor plan under it…";
      planBox.replaceChildren(h("button.btn", { type: "button", title: "A picture, a PDF or a CAD drawing (DXF). You can drop it on the board too.", onclick: () => planFile.click() }, icon("upload"), planKey),
        ...(p ? [h("label.room-fade", h("span", "Strength"), h("input", { type: "range", min: 10, max: 100, value: Math.round(p.opacity * 100), oninput: (e) => board.fade(e.target.value / 100) })),
          h("div.room-planrow", h("button.btn.small", { type: "button", onclick: () => board.planSize() }, "Set its size"), h("button.btn.small", { type: "button", onclick: () => { board.drawNew(); changed(); } }, "Trace the walls"),
            h("button.btn.small", { type: "button", onclick: () => { board.setPlan(null); changed(); } }, "Take it away"))] : []));
    };
    side.replaceChildren(
      h("section", h("h3", "Start from"), cards),
      h("section", h("h3", "Size"), h("div.room-nums", wF, dF, hF)),
      h("section", h("h3", "What stands in it"), inside, h("label.field", h("span", "Kind of room"), kind), note),
      h("section", h("h3", "Floor plan"), planBox, planFile));
    paintSide();
  };

  // ------------------------------------------------------------ describe it
  let words = "", heard = null;
  const describeSide = () => {
    const ai = !!(state.status && state.status.llm_configured);
    const text = h("textarea.room-words", { rows: 4, placeholder: EXAMPLES[0], oninput: () => { words = text.value; } });
    text.value = words;
    const out = h("div.room-read"), go = h("button.btn", { type: "button", onclick: () => read() }, "Draw it from this");
    const tell = () => out.replaceChildren(...(heard ? [h("p.small", h("b", heard.by === "ai" ? "The AI read: " : "Read: "), (heard.understood || []).join(" · ") || "nothing I know yet"),
      (heard.unsure || []).length ? h("p.muted.small", `Guessed: ${heard.unsure.join(", ")}. Add them to the words, or change them on the board.`) : null,
      heard.note ? h("p.muted.small", heard.note) : null].filter(Boolean) : []));
    const read = async () => {
      if (!text.value.trim()) text.value = words = text.placeholder;
      go.disabled = true;
      out.replaceChildren(h("p.muted.small", ai ? "Asking the AI…" : "Reading…"));
      try {
        const d = await post("/api/console/room", { text: text.value.trim(), apply: false }), res = d.result || d;
        if (!res.ok || !res.spec) throw new Error(res.error || "Nothing in it that makes a room");
        const p = await act("venue_preview", { spec: res.spec });
        if (!p.ok) throw new Error(p.error || "That room can't be made");
        heard = res;
        Object.assign(room, { said: res.spec, inside: "said", height: res.spec.height, name: p.preview.name });
        board.setPlan(null);
        board.setWalls(p.preview.room.outline);
        board.setThings(p.preview, []);
        changed();
        tell();
      } catch (e) { out.replaceChildren(h("p.out-bad", e.message)); }
      go.disabled = false;
    };
    paintSide = () => {};
    side.replaceChildren(
      h("section", h("h3", "What it is like"), text, h("p.muted.small", "Its size and shape, the ceiling, where the DJ, the bar and the stage are."), h("div", go), out),
      h("section", h("h3", "Or start from one of these"), h("div.room-says", ...EXAMPLES.map((e) => h("button", { type: "button", onclick: () => { text.value = words = e; read(); } }, e)))));
    tell();
  };

  const TABS = [["template", "Ready-made"], ["draw", "Draw it"], ["describe", "Describe it"]];
  const split = h("div.room-split", side, board.el);
  let first = true;
  const show = (key) => {
    tabs.querySelectorAll("button").forEach((b) => b.classList.toggle("on", b.dataset.k === key));
    if (key === "template") { paintSide = () => {}; pane.replaceChildren(templatePane()); return; }
    if (split.parentNode !== pane) pane.replaceChildren(split);
    make = act1("Make this room", makeIt, !board.ok());
    if (key === "draw") drawSide(); else describeSide();
    if (first) {
      first = false;
      if (now.underlay && now.underlay.id && now.underlay.show !== false) import("../view3d/stagepanel.js").then((m) => m.loadUnderlay(now.underlay.id)).then((b) => { board.setPlan({ ...now.underlay, src: URL.createObjectURL(b) }); paintSide(); }).catch(() => {});
      if (had) { board.setWalls(had, { remember: false }); changed(); } else shape("rectangle");
    }
  };
  tabs.append(...TABS.map(([k, label]) => h("button", { type: "button", dataset: { k }, onclick: () => show(k) }, label)));
  close = modal({ title: "Make the room", body: h("div.room-dlg", tabs, pane),
    foot: [h("button.btn", { type: "button", onclick: () => close() }, "Cancel"), lit], wide: true });
  show(start);
  return close;
}
