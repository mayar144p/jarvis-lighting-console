// Arrange: the plot check (what is wrong with the rig, each with a Show and,
// where there is one, a Fix), the step-by-step room set-up, and the venue's
// settings in one place.
import { finishPicker } from "./finishes.js";
import { outlineOf } from "/js/stage/venue.js";
import { state } from "./store.js";
import { run, select } from "./actions.js";
import { count, h } from "./ui.js";
import { icon } from "./icons.js";
import { sheet } from "./arrangepanel.js";
import { drawn } from "./itemform.js";

const r2 = (v) => Math.round(v * 100) / 100;

function inside(pts, x, z) {
  let c = false;
  for (let i = 0, j = pts.length - 1; i < pts.length; j = i++) {
    const [xi, zi] = pts[i], [xj, zj] = pts[j];
    if ((zi > z) !== (zj > z) && x < ((xj - xi) * (z - zi)) / (zj - zi) + xi) c = !c;
  }
  return c;
}

/** The nearest point on a rig (a straight piece) to p, and how far. */
function nearOnRig(r, p) {
  const [ax, ay, az] = r.a, [bx, by, bz] = r.b;
  const dx = bx - ax, dy = by - ay, dz = bz - az;
  const L = dx * dx + dy * dy + dz * dz || 1;
  const t = Math.max(0, Math.min(1, ((p.x - ax) * dx + (p.y - ay) * dy + (p.z - az) * dz) / L));
  const q = { x: ax + dx * t, y: ay + dy * t, z: az + dz * t };
  return { q, d: Math.hypot(q.x - p.x, q.z - p.z), t };
}

/** Everything the check finds: [{kind, what, text, head|id, fix?}] - `what`
 *  is the light or the truss, `text` what is wrong with it. */
export function checkPlot(stage) {
  const v = (state.snap && state.snap.venue) || (stage.built && stage.built.venue) || {};
  const room = v.room || {};
  const out = [];
  const pts = outlineOf(v.room ? v : null) || [];
  const rigs = (v.rigging || []).filter((r) => !r.bend);
  const st = v.stage;
  // "Light 11 · MAC Aura": a name that ends in the light's number says it once
  const name = (inst) => [`Light ${inst.head}`, (inst.data.name || "").replace(new RegExp(`\\s*#?${inst.head}$`), "")].filter(Boolean).join(" · ");
  const lights = [...stage.fixtures.values()];
  let dark = 0;
  for (const inst of lights) {
    const p = inst.holder.position;
    const mount = inst.data.mount || {};
    if (pts.length > 2 && !inside(pts, p.x, p.z)) {
      const xs = pts.map((q) => q[0]), zs = pts.map((q) => q[1]);
      const x = Math.max(Math.min(...xs) + 0.4, Math.min(Math.max(...xs) - 0.4, p.x));
      const z = Math.max(Math.min(...zs) + 0.4, Math.min(Math.max(...zs) - 0.4, p.z));
      out.push({ kind: "outside", head: inst.head, what: name(inst), text: "It is outside the room",
        fix: ["Bring it in", () => run("place_many", { moves: [{ head: inst.head, x: r2(x), y: r2(p.y), z: r2(z) }] }, { toast: true })] });
    }
    if (room.height && room.ceiling !== "none" && p.y > room.height + 0.05) {
      out.push({ kind: "ceiling", head: inst.head, what: name(inst), text: `It is ${r2(p.y - room.height)} m above the ceiling`,
        fix: ["Bring it down", () => run("place_many", { moves: [{ head: inst.head, x: r2(p.x), y: r2(room.height - 0.4), z: r2(p.z) }] }, { toast: true })] });
    }
    // (standing on the floor, the stage or a riser is fine: not hung is
    // more than 1.5 m above what is under it, and not standing)
    const onStage = st && p.x > st.x - st.width / 2 && p.x < st.x + st.width / 2 && p.z > st.z && p.z < st.z + st.depth;
    const under = onStage ? st.height : 0;
    if (!mount.rig && inst.data.stance !== "stand" && p.y - under > 1.5) {
      let best = null;
      for (const r of rigs) {
        const n = nearOnRig(r, p);
        if (!best || n.d < best.d) best = { ...n, r };
      }
      const fix = best && best.d < 2
        ? [`Hang it on ${best.r.name || best.r.id}`, () => run("place_many", { moves: [{ head: inst.head, x: r2(best.q.x), y: r2(best.q.y - 0.3), z: r2(best.q.z) }], rig: best.r.id }, { toast: true })]
        : null;
      out.push({ kind: "floating", head: inst.head, what: name(inst), text: `It is ${r2(p.y)} m up, but not on a truss or a pipe`, fix });
    }
    const b = inst.beams && inst.beams.find((x) => x.reach && x.hitN);
    if (!b) dark++;
    else if (b.reach < 1.2 && Math.abs(b.hitN.y) < 0.5) {
      out.push({ kind: "wall", head: inst.head, what: name(inst), text: `It points into a wall ${r2(b.reach)} m away` });
    }
  }
  // two lights in the same place
  for (let i = 0; i < lights.length; i++) {
    for (let j = i + 1; j < lights.length; j++) {
      if (lights[i].holder.position.distanceTo(lights[j].holder.position) < 0.15) {
        out.push({ kind: "overlap", head: lights[j].head, what: name(lights[j]), text: `It is in the same place as light ${lights[i].head}` });
      }
    }
  }
  for (const r of rigs) {
    const low = Math.min(r.a[1], r.b[1]) - (r.size || 0.3) / 2;
    if (st) {
      const x0 = st.x - st.width / 2, x1 = st.x + st.width / 2, z0 = st.z, z1 = st.z + st.depth;
      const over = [r.a, r.b, [(r.a[0] + r.b[0]) / 2, 0, (r.a[2] + r.b[2]) / 2]]
        .some(([x, , z]) => x > x0 && x < x1 && z > z0 && z < z1);
      const need = st.height + 2;
      if (over && low < need - 0.01) {
        out.push({ kind: "headroom", id: r.id, what: r.name || "A truss", text: `It is ${r2(low)} m up over the stage: under ${r2(need)} m people walk into it`,
          fix: [`Raise to ${r2(need)} m`, () => run("rig_trim", { id: r.id, trim: r2(need) }, { toast: true })] });
      }
    }
    if (room.height && room.ceiling !== "none" && Math.max(r.a[1], r.b[1]) > room.height + 0.05) {
      out.push({ kind: "ceiling", id: r.id, what: r.name || "A truss", text: "It goes through the ceiling",
        fix: ["To the ceiling", () => run("venue_rig", { id: r.id, ceiling: true }, { toast: true })] });
    }
  }
  return { problems: out, dark, lights: lights.length };
}

/** Plot check: a card for each light or truss with everything wrong with it,
 *  a fix where there is one, and Show; it checks again after a fix. */
export function openPlotCheck(stage, editor) {
  const box = h("div.pc");
  const draw = () => {
    const { problems, dark, lights } = checkPlot(stage);
    const of = new Map();                      // one card a thing, whatever is wrong with it
    for (const p of problems) {
      const k = p.head ? `l${p.head}` : `r${p.id}`;
      of.set(k, [...(of.get(k) || []), p]);
    }
    const unseen = dark ? h("p.muted.small", `${dark === 1 ? "One light is" : `${dark} lights are`} dark, so where ${dark === 1 ? "it points" : "they point"} isn't checked.`) : null;
    if (!problems.length) {
      box.replaceChildren(h("div.pc-well" + (lights ? "" : ".none"), icon(lights ? "thumbup" : "bulb"), h("div", h("b", lights ? "All well" : "No lights yet"),
        h("p", lights ? "Every light is in the room, hung, and clear of the walls." : "Put your lights in the room, then check it."), unseen)));
      return;
    }
    box.replaceChildren(h("b.pc-sum", `${count(of.size, "thing")} to look at`), ...[...of.values()].map((list) => {
      const p = list[0], fixes = list.filter((x) => x.fix);
      return h("div.pc-row", h("b", p.what), ...list.map((x) => h("span.pc-text", x.text)),
        h("div.pc-btns", ...fixes.map((x) => h("button.btn.small", { onclick: async () => { await x.fix[1](); setTimeout(draw, 500); } }, x.fix[0])),
          h("button.btn.small.ghost", { onclick: () => {
            if (p.head) { select([p.head]); stage.frame([p.head]); } else if (editor) { editor.select({ type: "item", id: p.id }); editor.frameRigById(p.id); }
          } }, "Show")));
    }), ...(unseen ? [unseen] : []));
  };
  draw();
  const close = sheet({
    title: "Check the plot",
    body: box,
    foot: [h("button.btn", { onclick: draw }, "Check again"), h("span.grow"), h("button.btn.primary", { onclick: () => close() }, "Done")],
    wide: true,
  });
}

// ------------------------------------------------------------ set-up
// each step: its name, one line, and the ways to do it [drawing, name, tool, what it means]
const STEPS = [
  ["The room", "Pick a room like yours, or draw it.", [
    ["library", "Choose a room", "templates", "Ready-made rooms, picked by picture"], ["walls", "Draw the walls", "walls", "Click the corners on the plan; type a length for an exact wall"],
    ["dim", "Type its size", "room", "How wide, deep and high"], ["plan", "Trace a floor plan", "plan", "A picture, a PDF or a CAD drawing (DXF)"],
    ["photo", "Photo or sketch", "photo", "The Copilot reads it and builds the room"], ["model", "3D model", "model", "SketchUp (.dae), .glb, .obj or .stl"]]],
  ["Stage and DJ", "Put them in, then say which way round the room is.", [
    ["stage", "Add the stage", "stage", "8 × 4 m, 60 cm high: change it after"], ["dj_booth", "Add the DJ booth", "booth", "Then drag it to where it stands"],
    ["round", "Which way round", "whichWay", "Where the DJ stands, and which way the crowd is"]]],
  ["Truss and pipes", "Draw them where they hang, or take a ready shape.", [
    ["truss", "Draw a truss", "truss", "Two clicks: where it starts and where it ends"], ["pipe", "Draw a pipe", "pipe", "Two clicks: where it starts and where it ends"],
    ["ring", "Corner, circle, frame", "rigging", "Truss in a shape, each as a picture"], ["more", "Everything else", "add", "Stands, towers, ladders, and the trusses you saved"]]],
  ["Lights", "Drag them from the list onto a truss in the plan: they hang along it, 50 cm apart.", [
    ["point", "Show me on the plan", "lights", "Opens the plan; drag lights in it to move them"]]],
  ["Check", "Find what is outside the room, not hung, too low, or pointing into a wall.", [
    ["check", "Check the plot", "check", "Each thing found has a fix"]]],
];

/** Set the room up step by step: each step opens the tools for it; the
 *  guide remembers where you got to (Room → Set up step by step). */
export function openSetup(tools) {
  let step = 0;
  try { step = Math.min(STEPS.length - 1, +localStorage.getItem("haze.setupStep") || 0); } catch (e) { /* first time */ }
  const nav = h("ol.su-steps"), body = h("div.su-body");
  const back = h("button.btn", { onclick: () => { step = Math.max(0, step - 1); draw(); } }, "Back");
  const next = h("button.btn.primary", { onclick: () => { if (step < STEPS.length - 1) { step++; draw(); } else close(); } });
  const draw = () => {
    try { localStorage.setItem("haze.setupStep", String(step)); } catch (e) { /* private */ }
    const [title, says, ways] = STEPS[step];
    nav.replaceChildren(...STEPS.map(([t], i) => h("li" + (i === step ? ".on" : i < step ? ".done" : ""),
      h("button", { type: "button", title: t, "aria-label": `Step ${i + 1}: ${t}`, "aria-current": i === step ? "step" : null, onclick: () => { step = i; draw(); } }, i < step ? "✓" : String(i + 1)))));
    body.replaceChildren(h("h3", title), h("p", says),
      h("div.arr-grid", ...ways.map(([pic, name, tool, tip]) => h("button.lib-tile", { type: "button", title: tip, onclick: () => { close(); tools[tool](); } }, drawn(pic), h("span", name)))));
    back.disabled = step === 0;
    next.textContent = step < STEPS.length - 1 ? `Next: ${STEPS[step + 1][0]}` : "Done";
  };
  const close = sheet({ title: "Set up the room", body: h("div.su", nav, body), foot: [back, h("span.grow"), next] });
  draw();
}

// ------------------------------------------------------------ settings
const CEILINGS = [["flat", "Flat ceiling"], ["open", "Open roof (beams)"], ["none", "No roof (outdoors)"]];
const SKIES = [["night", "Night"], ["city", "City at night"], ["dusk", "Dusk"], ["overcast", "Overcast"], ["day", "Day"]];

/** The venue's settings in one place: name, size, surfaces, which way round. */
export function openVenueSettings(tools) {
  const v = (state.snap && state.snap.venue) || {};
  const room = v.room || {};
  const sel = (opts, val) => { const s = h("select.select", ...opts.map(([k, l]) => h("option", { value: k }, l))); s.value = val; return s; };
  const num = (val, step = 0.1) => h("input", { type: "number", step, min: 1, value: val });
  const name = h("input", { type: "text", value: v.name || "", placeholder: "e.g. Club Nova" });
  const w = num(room.width), d = num(room.depth), ht = num(room.height);
  const floor = finishPicker("floor", room.floor || "concrete");
  const ceiling = sel(CEILINGS, room.ceiling || "flat");
  const sky = sel(SKIES, SKIES.some(([k]) => k === room.sky) ? room.sky : "night");
  const walls = h("input", { type: "color", value: room.wall_colour || "#3a3d45" });
  let painted = false;                          // (a finish comes in its own colour until one is picked)
  walls.addEventListener("input", () => { painted = true; });
  const wall = finishPicker("wall", room.wall || "plaster");
  const shaped = (room.outline || []).length > 2;
  const f = (label, el) => h("label.vi-field", h("span", label), el);
  const close = sheet({
    title: "Name, floor, walls and sky",
    body: h("div.form-grid",
      f("Name", name),
      shaped ? h("p.muted.small", "The room has a drawn shape: change it with Draw → Walls, or Shape and size… for its height.") : null,
      shaped ? null : f("Width (m)", w), shaped ? null : f("Depth (m)", d), f("Height (m)", ht),
      f("Ceiling", ceiling), f("Sky (no roof)", sky), f("Colour of the walls", walls),
      h("div.fin-field", h("span", "Walls"), wall), h("div.fin-field", h("span", "Floor"), floor),
      h("div.row-btns", { style: { gridColumn: "1 / -1" } },
        h("button.btn.small", { onclick: () => { close(); tools.whichWay(); } }, "Which way round…"),
        h("button.btn.small", { onclick: () => { close(); tools.room(); } }, "Shape and size…"),
        h("button.btn.small", { onclick: () => { close(); tools.save(); } }, "Save the venue…"))),
    foot: [h("button.btn", { onclick: () => close() }, "Cancel"), h("span.grow"),
      h("button.btn.primary", { onclick: async () => {
        const p = { name: name.value.trim() || undefined, height: +ht.value || undefined, floor: floor.value, ceiling: ceiling.value, wall: wall.value };
        if (painted) p.wall_colour = walls.value;
        if (ceiling.value === "none") p.sky = sky.value;
        if (!shaped) Object.assign(p, { width: +w.value || undefined, depth: +d.value || undefined });
        const r = await run("venue_room", p, { toast: true });
        if (r.ok) close();
      } }, "Apply")],
  });
}
