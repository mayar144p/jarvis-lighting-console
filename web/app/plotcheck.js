// Arrange: the plot check (what is wrong with the rig, each with a Show and,
// where there is one, a Fix), the step-by-step room set-up, and the venue's
// settings in one place.
import { finishPicker } from "./finishes.js";
import { outlineOf } from "/js/stage/venue.js";
import { state } from "./store.js";
import { run, select } from "./actions.js";
import { h } from "./ui.js";
import { sheet } from "./arrangepanel.js";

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

/** Everything the check finds: [{kind, text, head|id, fix?}]. */
export function checkPlot(stage) {
  const v = (state.snap && state.snap.venue) || (stage.built && stage.built.venue) || {};
  const room = v.room || {};
  const out = [];
  const pts = outlineOf(v.room ? v : null) || [];
  const rigs = (v.rigging || []).filter((r) => !r.bend);
  const st = v.stage;
  const name = (inst) => `${inst.head}${inst.data.name ? ` (${inst.data.name})` : ""}`;
  const lights = [...stage.fixtures.values()];
  let dark = 0;
  for (const inst of lights) {
    const p = inst.holder.position;
    const mount = inst.data.mount || {};
    if (pts.length > 2 && !inside(pts, p.x, p.z)) {
      const xs = pts.map((q) => q[0]), zs = pts.map((q) => q[1]);
      const x = Math.max(Math.min(...xs) + 0.4, Math.min(Math.max(...xs) - 0.4, p.x));
      const z = Math.max(Math.min(...zs) + 0.4, Math.min(Math.max(...zs) - 0.4, p.z));
      out.push({ kind: "outside", head: inst.head, text: `Light ${name(inst)} is outside the room`,
        fix: ["Bring it in", () => run("place_many", { moves: [{ head: inst.head, x: r2(x), y: r2(p.y), z: r2(z) }] }, { toast: true })] });
    }
    if (room.height && room.ceiling !== "none" && p.y > room.height + 0.05) {
      out.push({ kind: "ceiling", head: inst.head, text: `Light ${name(inst)} is above the ceiling (${r2(p.y)} m, the room is ${room.height} m)`,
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
      out.push({ kind: "floating", head: inst.head, text: `Light ${name(inst)} is ${r2(p.y)} m up but not on any truss or pipe`, fix });
    }
    const b = inst.beams && inst.beams.find((x) => x.reach && x.hitN);
    if (!b) dark++;
    else if (b.reach < 1.2 && Math.abs(b.hitN.y) < 0.5) {
      out.push({ kind: "wall", head: inst.head, text: `Light ${name(inst)} points into a wall ${r2(b.reach)} m away` });
    }
  }
  // two lights in the same place
  for (let i = 0; i < lights.length; i++) {
    for (let j = i + 1; j < lights.length; j++) {
      if (lights[i].holder.position.distanceTo(lights[j].holder.position) < 0.15) {
        out.push({ kind: "overlap", head: lights[j].head, text: `Lights ${lights[i].head} and ${lights[j].head} are in the same place` });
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
        out.push({ kind: "headroom", id: r.id, text: `${r.name || r.id} is ${r2(low)} m up over the stage: under ${r2(need)} m (stage + 2 m) people hit it`,
          fix: [`Raise to ${r2(need)} m`, () => run("rig_trim", { id: r.id, trim: r2(need) }, { toast: true })] });
      }
    }
    if (room.height && room.ceiling !== "none" && Math.max(r.a[1], r.b[1]) > room.height + 0.05) {
      out.push({ kind: "ceiling", id: r.id, text: `${r.name || r.id} goes through the ceiling`,
        fix: ["Hang it under the ceiling", () => run("venue_rig", { id: r.id, ceiling: true }, { toast: true })] });
    }
  }
  return { problems: out, dark, lights: lights.length };
}

const KIND = { outside: "Outside", ceiling: "Ceiling", floating: "Not hung", wall: "Into a wall", overlap: "Same place", headroom: "Headroom" };

/** Plot check: the list, each with Show and Fix; checks again after a fix. */
export function openPlotCheck(stage, editor) {
  const list = h("div.pc-list");
  const sum = h("p.small");
  const draw = () => {
    const { problems, dark, lights } = checkPlot(stage);
    sum.textContent = !lights ? "There are no lights to check yet."
      : problems.length ? `${problems.length} thing${problems.length === 1 ? "" : "s"} to look at.`
        : "Nothing wrong: every light is in the room, hung, and clear of the walls.";
    if (dark) sum.textContent += ` (${dark} light${dark === 1 ? " is" : "s are"} dark, so where ${dark === 1 ? "it points" : "they point"} isn't checked.)`;
    list.replaceChildren(...problems.map((p) => h("div.pc-row",
      h("span.pc-kind", KIND[p.kind] || p.kind),
      h("span.pc-text", p.text),
      h("span.pc-btns",
        h("button.btn.small.ghost", { onclick: () => {
          if (p.head) { select([p.head]); stage.frame([p.head]); } else if (editor) { editor.select({ type: "item", id: p.id }); editor.frameRigById(p.id); }
        } }, "Show"),
        p.fix ? h("button.btn.small", { onclick: async () => { await p.fix[1](); setTimeout(draw, 500); } }, p.fix[0]) : null))));
  };
  draw();
  const close = sheet({
    title: "Check the plot",
    body: h("div.pc", sum, list),
    foot: [h("button.btn", { onclick: draw }, "Check again"), h("span.grow"), h("button.btn.primary", { onclick: () => close() }, "Done")],
    wide: true,
  });
}

// ------------------------------------------------------------ set-up
const STEPS = [
  { t: "The room", d: "Choose a ready-made room by its picture, draw the walls by clicking the corners (type a length for an exact wall, R for rounded corners), trace a floor plan (a picture, PDF or DXF), or bring in a 3D model of the room (SketchUp's .dae, .glb, .obj, .stl)." },
  { t: "Stage and DJ", d: "Put in the stage deck and the DJ booth, then say which way round the room is: where the DJ stands and which way the crowd is." },
  { t: "Rigging", d: "Draw the trusses and pipes (two clicks, at their height), use the rigging library for frames and circles, or drop in a pod you saved." },
  { t: "Lights", d: "Drag lights from the list of lights onto a truss in the plan: they hang along it 50 cm apart. Drag them in the plan to move them; arrow keys nudge." },
  { t: "Check", d: "Look for lights outside the room or not hung, trusses too low over the stage, and lights pointing into walls." },
];

/** Set the room up step by step: each step opens the tools for it; the
 *  guide remembers where you got to (Room → Set up step by step). */
export function openSetup(tools) {
  let step = 0;
  try { step = Math.min(STEPS.length - 1, +localStorage.getItem("haze.setupStep") || 0); } catch (e) { /* first time */ }
  const nav = h("ol.su-steps");
  const body = h("div.su-body");
  let close = null;
  const go = (fn) => () => { close(); fn(); };
  const acts = [
    [["Choose a room…", tools.templates], ["Draw the walls…", tools.walls], ["Room size…", tools.room], ["Trace a floor plan…", tools.plan],
      ["From a photo or sketch…", tools.photo], ["3D model of the room…", tools.model]],
    [["Add the stage", tools.stage], ["Add the DJ booth", tools.booth], ["Which way round…", tools.whichWay]],
    [["Draw a truss…", tools.truss], ["Draw a pipe…", tools.pipe], ["Rigging library…", tools.rigging], ["Add…", tools.add]],
    [["Show me", tools.lights]],
    [["Check the plot…", tools.check]],
  ];
  const draw = () => {
    try { localStorage.setItem("haze.setupStep", String(step)); } catch (e) { /* private */ }
    nav.replaceChildren(...STEPS.map((s, i) => h("li" + (i === step ? ".on" : i < step ? ".done" : ""), { onclick: () => { step = i; draw(); } }, s.t)));
    body.replaceChildren(h("h3", `${step + 1}. ${STEPS[step].t}`), h("p", STEPS[step].d),
      h("div.row-btns", ...acts[step].map(([l, fn], i) => h(i ? "button.btn" : "button.btn.primary", { onclick: go(fn) }, l))));
  };
  draw();
  close = sheet({
    title: "Set up the room",
    body: h("div.su", nav, body),
    foot: [h("button.btn", { onclick: () => { step = Math.max(0, step - 1); draw(); } }, "Step before"), h("span.grow"),
      h("button.btn", { onclick: () => { if (step < STEPS.length - 1) { step++; draw(); } else close(); } }, "Next step"),
      h("button.btn.primary", { onclick: () => close() }, "Close")],
    wide: true,
  });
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
