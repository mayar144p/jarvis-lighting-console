// Arrange, Draw: the room's outline, trusses, areas, the ceiling and measuring.

import { fillet, sharpCorners } from "/js/stage/fillet.js";
import { outlineOf } from "/js/stage/venue.js";
import { run } from "../core/actions.js";
import { $, count, h, promptBox, toast } from "../core/ui.js";
import { venuePic } from "../core/winparts.js";
import { openZones, r2, venue } from "./addtab.js";
import { repaint, sheet } from "./arrangepanel.js";
import { balconyFrom, doorFrom, pillarAt } from "./drafting.js";
import { ceilPic } from "./itemcard.js";
import { drawn as icon, field } from "./itemform.js";
import { openShell, pickShellFile, roomFromPhoto } from "./roomfiles.js";
import { editor, stage } from "./venuepanel.js";

export function startMeasure() {
  if (!venue().underlay) { toast("Upload a floor plan first", "bad"); return; }
  draw("measure", {}, "Click two points on the plan whose real distance you know", "", [["Shift", "straight"]]);
}

export async function onMeasure(len, pts) {
  hint(null);
  if (len < 0.05) return;
  const real = await promptBox("How far apart are they really?", "", "", { ok: "Set the scale", unit: "m", min: 0.1, max: 500, pic: "limits", note: `The two points you clicked. On the plan it is ${len.toFixed(2)} m now.` });
  if (real === null) return;
  const m = real;
  const u = venue().underlay;
  const k = m / len;
  // scale about the first point, so it stays where it was clicked
  const [px, pz] = pts[0];
  await run("venue_underlay", {
    width: r2(u.width * k), x: r2(px + (u.x - px) * k), z: r2(pz + (u.z - pz) * k),
  }, { toast: `Scale set: ${m} m. Now trace the walls over the plan.` });
  setTimeout(() => drawRoom(), 600);               // straight on to the walls
}

// ------------------------------------------------------------ drawing
export async function onDrawn(kind, pts, opts) {
  hint(null);
  if (kind === "outline") {
    const heightNow = (venue().room || {}).height || 5;
    await run("venue_room", { outline: pts, height: heightNow }, { toast: "Room outline traced" });
  } else if (kind === "dim") {
    // a measurement that stays on the plan (this computer remembers it)
    const list = [...(stage.measures || []), { a: pts[0], b: pts[1] }];
    stage.setMeasures(list);
    try { localStorage.setItem("haze.measures", JSON.stringify(list)); } catch (e) { /* private */ }
    toast(`${Math.hypot(pts[1][0] - pts[0][0], pts[1][1] - pts[0][1]).toFixed(2)} m: it stays on the plan (Draw → Clear measurements)`);
    return;
  } else if (kind === "truss" || kind === "pipe") {
    // drawn in two clicks: at the height it was asked for (a truss's usual trim)
    const [a, b] = pts;
    if (Math.hypot(b[0] - a[0], b[1] - a[1]) < 0.5) { toast("Draw it at least half a metre long", "bad"); return; }
    const y = opts.y;
    const n = (venue().rigging || []).filter((r) => r.kind === kind).length + 1;
    const r = await run("venue_add", { item: { kind, name: `${kind === "pipe" ? "Pipe" : "Truss"} ${n}`, a: [a[0], y, a[1]], b: [b[0], y, b[1]] } }, { toast: true });
    if (r.ok && r.id) setTimeout(() => editor.select({ type: "item", id: r.id }), 250);
    return;
  } else if (kind === "door" || kind === "balcony" || kind === "pillar") {
    const H = (venue().room || {}).height || stage.room.h || 5;
    const made = kind === "door" ? doorFrom(pts[0], pts[1], outlineOf(venue()))
      : kind === "balcony" ? balconyFrom(pts[0], pts[1], H) : pillarAt(pts[0], H);
    if (!made) { toast(kind === "balcony" ? "A balcony is at least 0.5 × 0.5 m" : "Draw it inside the room", "bad"); return; }
    if (kind === "balcony" && H < 4.6) toast(`The ceiling is ${H} m: a balcony here leaves little head room`);
    const n = (venue().objects || []).filter((o) => o.kind === kind).length + 1;
    const label = { door: "Door", balcony: "Balcony", pillar: "Pillar" }[kind];
    const r = await run("venue_add", { item: { kind, name: `${label} ${n}`, ...made } }, { toast: kind !== "pillar" });
    if (kind === "pillar") {
      hint(`Click where each pillar stands: ${count(n, "pillar")} so far`, "pillar", [], "Done");
      return;
    }
    if (r.ok && r.id) setTimeout(() => editor.select({ type: "item", id: r.id }), 250);
  } else if (kind === "zone" && opts.kind === "ceiling") {
    const roomH = (venue().room || {}).height || stage.room.h || 5;
    const got = await promptBox("How high is the ceiling here?", "", String(Math.max(2.4, r2(roomH - 1.5))), { ok: "Set", unit: "m", min: 1.5, max: 60, step: 0.1, pic: (v) => ceilPic(v || roomH, roomH), note: `The rest of the room is ${roomH} m high.` });
    if (got === null) return;
    const hgt = got;
    await run("venue_ceiling", { points: pts, height: hgt }, { toast: true });
  }
}

/** Drawing happens on the plan: the flat Top view, the whole room in it. */
export function toPlan() {
  if (stage.proj !== "top") stage.setProjection("top");
}

// What to do next, over the foot of the plan, with the keys that help and a
// way out; `tool` is lit in the panel.
let drawing = "";

export function hint(text, tool = "", keys = [], end = "Cancel") {
  const box = $("#draw-hint");
  drawing = text ? tool : "";
  document.querySelectorAll("#arr-tab .arr-tool").forEach((b) => b.classList.toggle("on", !!drawing && b.dataset.tool === drawing));
  box.hidden = !text;
  if (!text) { box.replaceChildren(); return; }
  box.replaceChildren(h("div.dh-say", h("b", text), h("output")),
    ...keys.map(([k, what]) => h("span.dh-key", h("kbd", k), what)),
    h("button.btn.small", { type: "button", onclick: () => {
      if (editor.drawing) editor.cancelDraw();
      else window.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape" }));    // (a point being picked)
      hint(null);
    } }, end));
}

/** A drawing tool and what it asks for (a tool in hand is put down first). */
export function draw(kind, opts, text, tool, keys, end) {
  editor.startDraw(kind, opts);
  hint(text, tool, keys, end);
}

const EXACT = ["8.5 ↵", "exact length"], ANY = ["Shift", "any angle"], UNDO = ["⌫", "one back"];

export function drawRoom(radius = 0) {
  toPlan();
  draw("outline", radius > 0 ? { radius } : {}, "Click each corner, then the first one again to close the room", radius > 0 ? "round" : "walls",
    [EXACT, ANY, ["R", radius > 0 ? "sharp corners" : "round corners"], UNDO]);
}

const DRAFT_HINT = {
  door: "Click where the door starts on a wall, then where it ends",
  balcony: "Click one corner of the balcony, then the opposite one",
  pillar: "Click where each pillar stands",
};

function drawDraft(kind) {
  toPlan();
  draw(kind, {}, DRAFT_HINT[kind], kind, [], kind === "pillar" ? "Done" : "Cancel");
}

// the height a truss or pipe is drawn at: typed in the Draw tab, else the usual
const drawAt = {};

const usualHeight = (kind) => {
  const H = (venue().room || {}).height || stage.room.h || 5;
  return r2(Math.max(2.5, H - (kind === "pipe" ? 0.3 : 0.8)));
};

function drawRig(kind) {
  const H = (venue().room || {}).height || stage.room.h || 5;
  const y = Math.max(0, Math.min(drawAt[kind] ?? usualHeight(kind), H));
  toPlan();
  draw(kind, { y }, `Click where the ${kind} starts, then where it ends: it hangs ${y} m up`, kind, [EXACT, ANY]);
}

function drawMeasure() {
  toPlan();
  draw("dim", {}, "Click one end, then the other", "dim", [["Shift", "straight"]]);
}

function drawCeiling() {
  toPlan();
  draw("zone", { kind: "ceiling", label: "Ceiling area" }, "Click the corners of the part with its own ceiling, then the first one again", "ceiling", [UNDO]);
}

function editArea(ar) {
  const name = h("input", { type: "text", value: ar.name, maxlength: 40 });
  const hgt = h("input", { type: "number", step: 0.1, min: 1.8, value: ar.height });
  const close = sheet({
    title: ar.name,
    body: h("div.form-grid", field("Name", name), field("Ceiling height (m)", hgt),
      h("p.muted.small", "Rigging under a lower ceiling comes down below it, the lights on it too.")),
    foot: [h("button.btn.danger", { onclick: async () => { await run("venue_ceiling", { id: ar.id, remove: true }, { toast: true }); close(); } }, "Take it away"),
      h("span.grow"), h("button.btn", { onclick: () => close() }, "Cancel"),
      h("button.btn.primary", { onclick: async () => {
        const r = await run("venue_ceiling", { id: ar.id, name: name.value, height: +hgt.value }, { toast: true });
        if (r.ok) close();
      } }, "Set")],
  });
}

// ------------------------------------------------------------ Draw
// Everything that is drawn on the plan, each with its own setting beside it
let cornerRadius = 1;

export function paintDraw(box) {
  const u = venue().underlay;
  // a tile with its drawing: pressed, the tool is in hand
  const tool = (id, pic, label, tip, fn, extra) => h("div.arr-cell", h("button.lib-tile.arr-tool" + (drawing === id ? ".on" : ""), { type: "button", title: tip, dataset: { tool: id }, onclick: fn },
    icon(pic), h("span", label)), extra || null);
  const small = (value, before, set, label) => {
    const el = h("input.num", { type: "number", step: 0.1, min: 0, value, "aria-label": label });
    el.addEventListener("change", () => { if (el.value !== "" && +el.value >= 0) set(+el.value); });
    return h("label.arr-num", { title: label }, h("span", before), el, h("span", "m"));
  };
  const line = (label, hintText, fn, o = {}) => h("button.arr-link" + (o.danger ? ".danger" : ""), { type: "button", disabled: o.disabled, onclick: fn }, h("b", label), hintText ? h("span", hintText) : null);
  const areas = (venue().room || {}).areas || [];
  box.replaceChildren(...[
    h("h3", "Walls"),
    h("div.arr-grid",
      tool("walls", "walls", "Walls", "Click the corners; type a length for an exact wall", () => drawRoom()),
      tool("round", "roundwalls", "Rounded walls", "The same, every corner rounded", () => drawRoom(cornerRadius || 1), small(cornerRadius, "Radius", (v) => { cornerRadius = v; }, "How round: the corner's radius in metres"))),
    line("Round the room's corners…", "every corner, or just the ones you pick", () => roundCorners()),
    h("h3", "Truss and pipes"),
    h("div.arr-grid",
      tool("truss", "truss", "Truss", "Two clicks: where it starts and where it ends", () => drawRig("truss"), small(drawAt.truss ?? usualHeight("truss"), "Height", (v) => { drawAt.truss = v; }, "How high the truss hangs, in metres")),
      tool("pipe", "pipe", "Pipe", "Two clicks: where it starts and where it ends", () => drawRig("pipe"), small(drawAt.pipe ?? usualHeight("pipe"), "Height", (v) => { drawAt.pipe = v; }, "How high the pipe hangs, in metres"))),
    h("h3", "Zones"),
    line("Zones…", ((n) => (n ? `${count(n, "zone")}: what each part of the room is for` : "dance floor, bar, VIP, keep out: what each part is for"))((venue().zones || []).length), () => openZones()),
    h("h3", "Parts of the room"),
    h("div.arr-grid",
      tool("door", "door", "Door", "Two clicks along a wall", () => drawDraft("door")),
      tool("pillar", "pillar", "Pillars", "Click where each one stands", () => drawDraft("pillar")),
      tool("balcony", "balcony", "Balcony", "Two corners", () => drawDraft("balcony")),
      tool("ceiling", "ceiling", "Other ceiling", "A lower or higher ceiling over part of the room", () => drawCeiling())),
    ...areas.map((ar) => line(`${ar.name} · ${ar.height} m…`, "change its height, or take it away", () => editArea(ar))),
    h("h3", "Measure"),
    h("div.arr-grid", tool("dim", "dim", "Measure", "Two clicks: the distance stays on the plan", () => drawMeasure()),
      (stage.measures || []).length ? h("div.arr-cell", h("button.lib-tile", { type: "button", onclick: () => {
        stage.setMeasures([]);
        try { localStorage.removeItem("haze.measures"); } catch (e) { /* private */ }
        repaint();
      } }, icon("nodim"), h("span", "Clear measurements"))) : null),
    h("h3", "From a drawing or a picture"),
    line(u ? "Another floor plan…" : "A floor plan to trace…", "a picture, a PDF or a CAD drawing (DXF)", () => $("#plan-file").click()),
    u ? h("div.arr-sub",
      h("button.btn.small", { type: "button", title: "Two points whose real distance you know", onclick: startMeasure }, "Set scale…"),
      h("button.btn.small", { type: "button", onclick: () => drawRoom() }, "Trace the walls"),
      h("button.btn.small", { type: "button", onclick: () => editor.select({ type: "underlay" }) }, "Move or turn it"),
      h("button.btn.small", { type: "button", onclick: () => run("venue_underlay", { show: u.show === false }).then(repaint) }, u.show === false ? "Show it" : "Hide it")) : null,
    line("Room from a photo or sketch…", "the Copilot reads it and builds the walls, stage, bar…", roomFromPhoto),
    line(venue().shell ? "Room model…" : "3D model of the room…", "SketchUp (.dae), .glb, .obj or .stl: shown around the rig", () => (venue().shell ? openShell() : pickShellFile())),
  ].filter(Boolean));
}

/** Rounded corners for the room there is: a radius, then every corner or
 *  only the ones clicked on the plan. */
async function roundCorners() {
  const pts = outlineOf(venue());
  if (!pts || pts.length < 3) { toast("Make the room first (Draw → Walls, or Room → Make the room…)", "bad"); return; }
  const corners = sharpCorners(pts);
  const shape = (v) => venuePic({ plan: { outline: v ? fillet(pts, pts.map((_, i) => (corners.includes(i) ? v : 0)), true) : pts, stage: null, rigs: [], lights: [] } });
  const got = await promptBox("How round are the corners?", "", "1", { ok: "Every corner", alt: "Only the ones I click", unit: "m", min: 0.1, max: 20, step: 0.5, pic: shape });
  if (got === null) return;
  const which = typeof got === "object" ? "pick" : "all", r = which === "pick" ? got.alt : got;
  const apply = (idx) => {
    const radii = pts.map((_, i) => (idx.includes(i) ? r : 0));
    return run("venue_room", { outline: fillet(pts, radii, true), height: (venue().room || {}).height || stage.room.h }, { toast: "Corners rounded" });
  };
  if (which === "all") { apply(corners); return; }
  toPlan();
  const picked = [];
  const ask = () => hint(picked.length ? `${count(picked.length, "corner")} picked: click more, or round them` : "Click each corner to round", "", [["↵", "round them"]]);
  ask();
  const nearCorner = (p) => {
    let best = -1, bd = 1.2;
    for (const i of corners) {
      const dd = Math.hypot(pts[i][0] - p.x, pts[i][1] - p.z);
      if (dd < bd) { bd = dd; best = i; }
    }
    return best;
  };
  stage.pickPoint(function again(p) {
    const i = nearCorner(p);
    if (i >= 0 && !picked.includes(i)) picked.push(i);
    ask();
    stage.pickPoint(again);
  });
  const key = (e) => {
    if (e.key !== "Enter" && e.key !== "Escape") return;
    e.stopPropagation();
    window.removeEventListener("keydown", key, true);
    stage.pickOnce = null;
    stage.renderer.domElement.classList.remove("picking");
    hint(null);
    if (e.key === "Enter" && picked.length) apply(picked);
  };
  window.addEventListener("keydown", key, true);
}

// a shape of truss from the rigging library
export const rigShapes = (shape) => import("./rigdialog.js").then((m) => m.openRigShapes(shape));
