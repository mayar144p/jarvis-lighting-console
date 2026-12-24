// Make the room: drawing it is one way among several.  A shape with its
// sizes typed in, a room described in words (read offline, or by the AI
// when there is a key), a ready-made one picked by its picture, a floor plan to trace, or drawing the
// walls.  Every way shows the room before it is made, drawn from exactly
// what the engine will build (venue_preview), so there is no second copy
// of the shape maths here.
import { act, post } from "./api.js";
import { run } from "./actions.js";
import { state } from "./store.js";
import { count, h, toast } from "./ui.js";
import { sheet } from "./arrangepanel.js";
import { needs3d } from "./view3d.js";
import { finishPicker } from "./finishes.js";
import { dropZone } from "./dropzone.js";

const SHAPES = [
  ["rectangle", "Rectangle"], ["l", "L-shape"], ["t", "T-shape"], ["u", "U-shape"],
  ["octagon", "Octagon"], ["round", "Round / oval"], ["wedge", "Fan / wedge"],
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
const esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]));

/** The plan of a venue as SVG (top-down, stage end at the top). */
export function planSvg(p, { w = 420, hgt = 300 } = {}) {
  if (!p || !p.room) return "";
  const pts = p.room.outline && p.room.outline.length ? p.room.outline
    : [[-p.room.width / 2, p.room.back], [p.room.width / 2, p.room.back], [p.room.width / 2, p.room.back + p.room.depth], [-p.room.width / 2, p.room.back + p.room.depth]];
  const xs = pts.map((q) => q[0]), zs = pts.map((q) => q[1]);
  const x0 = Math.min(...xs), x1 = Math.max(...xs), z0 = Math.min(...zs), z1 = Math.max(...zs);
  const pad = 26;
  const k = Math.min((w - 2 * pad) / Math.max(1, x1 - x0), (hgt - 2 * pad) / Math.max(1, z1 - z0));
  const ox = (w - (x1 - x0) * k) / 2, oz = (hgt - (z1 - z0) * k) / 2;
  const X = (x) => (ox + (x - x0) * k).toFixed(1), Z = (z) => (oz + (z - z0) * k).toFixed(1);
  const poly = (q) => q.map(([a, b]) => `${X(a)},${Z(b)}`).join(" ");
  const ZONE = { dancefloor: "#38bdf8", bar: "#f59e0b", dj: "#a78bfa", seating: "#22c55e", stage: "#94a3b8" };
  let s = `<svg viewBox="0 0 ${w} ${hgt}" class="room-plan" role="img" aria-label="Room plan">`;
  s += `<polygon points="${poly(pts)}" class="rp-room"/>`;
  for (const zn of p.zones || []) {
    const c = ZONE[zn.kind] || "#64748b";
    s += `<polygon points="${poly(zn.points)}" fill="${c}" fill-opacity=".14" stroke="${c}" stroke-opacity=".6" stroke-dasharray="4 3"/>`;
  }
  if (p.stage) {
    const st = p.stage;
    s += `<rect x="${X(st.x - st.width / 2)}" y="${Z(st.z)}" width="${(st.width * k).toFixed(1)}" height="${(st.depth * k).toFixed(1)}" fill="#334155" stroke="#94a3b8"/>`;
  }
  for (const o of p.objects || []) {
    if (o.kind === "mark") continue;
    const col = { bar: "#f59e0b", dj_booth: "#a78bfa", speaker: "#475569", pillar: "#cbd5e1", riser: "#3f3f58", balcony: "#64748b", screen: "#38bdf8", door: "#22c55e",
      bar_curve: "#f59e0b", couch: "#a855f7", vip_booth: "#a855f7", armchair: "#a855f7", rope: "#e11d48", plant: "#22c55e" }[o.kind] || "#64748b";
    const cx = +X(o.x), cz = +Z(o.z);
    s += `<rect x="${(cx - o.w * k / 2).toFixed(1)}" y="${(cz - o.d * k / 2).toFixed(1)}" width="${Math.max(2, o.w * k).toFixed(1)}" height="${Math.max(2, o.d * k).toFixed(1)}" fill="${col}" fill-opacity="${o.kind === "riser" || o.kind === "balcony" ? 0.35 : 0.85}" transform="rotate(${o.rot || 0} ${cx} ${cz})"><title>${esc(o.name || o.kind)}</title></rect>`;
  }
  for (const r of p.rigging || []) {
    s += `<line x1="${X(r.a[0])}" y1="${Z(r.a[2])}" x2="${X(r.b[0])}" y2="${Z(r.b[2])}" stroke="#e2e8f0" stroke-width="${r.kind === "truss" ? 4 : 2}" stroke-linecap="round" opacity=".8"><title>${esc(r.name)}</title></line>`;
  }
  // sizes along two walls, and which end is which
  s += `<text x="${w / 2}" y="${(+Z(z0) - 8).toFixed(1)}" text-anchor="middle" class="rp-dim">DJ / stage end · ${(x1 - x0).toFixed(1)} m</text>`;
  s += `<text x="${w / 2}" y="${(+Z(z1) + 16).toFixed(1)}" text-anchor="middle" class="rp-dim">audience end</text>`;
  s += `<text x="${(+X(x0) - 8).toFixed(1)}" y="${hgt / 2}" class="rp-dim" transform="rotate(-90 ${(+X(x0) - 8).toFixed(1)} ${hgt / 2})" text-anchor="middle">left (looking at the DJ)</text>`;
  s += `<text x="${(+X(x1) + 8).toFixed(1)}" y="${hgt / 2}" class="rp-dim" transform="rotate(90 ${(+X(x1) + 8).toFixed(1)} ${hgt / 2})" text-anchor="middle">${(z1 - z0).toFixed(1)} m</text>`;
  s += "</svg>";
  return s;
}

function numField(label, value, opts = {}) {
  const input = h("input", { type: "number", step: opts.step || 0.5, min: opts.min ?? 0.5, value: value ?? "", placeholder: opts.placeholder || "" });
  return [h("label.field", h("span", label), input), input];
}

export function openRoomDialog(start = "template") {
  const hasRig = ((state.snap && state.snap.venue && state.snap.venue.rigging) || []).length > 0;
  const lights = ((state.snap && state.snap.patch) || []).length;
  const cur = (state.snap && state.snap.venue && state.snap.venue.room) || {};
  const tabs = h("div.seg.room-tabs");
  const pane = h("div.room-pane");
  let close = () => {};
  // the lit button in the window's foot is the open tab's own
  const lit = h("span");
  const act1 = (label, onclick, off = false) => { const b = h("button.btn.primary", { type: "button", disabled: off, onclick }, label); lit.replaceChildren(b); return b; };
  const done = (res) => { if (res && res.ok) close(); };

  // ---------------------------------------------------------------- shape
  const shapePane = () => {
    let shape = "rectangle";
    const [wF, w] = numField("Width (m)", cur.width || 16, { min: 3 });
    const [dF, d] = numField("Depth (m)", cur.depth || 20, { min: 3 });
    const [hF, ht] = numField("Ceiling (m)", cur.height || 5, { min: 2.2, step: 0.1 });
    const [cwF, cw] = numField("", "", { placeholder: "auto" });
    const [cdF, cd] = numField("", "", { placeholder: "auto" });
    const corner = h("select.select");
    const cornerF = h("label.field", h("span", ""), corner);
    const layout = h("input", { type: "checkbox" });
    layout.checked = !hasRig;
    const kind = h("select.select", ...KINDS.map(([k, l]) => h("option", { value: k }, l)));
    const kindF = h("label.field", h("span", "Kind of room"), kind);
    const preview = h("div.room-preview");
    const note = h("p.muted.small", "");
    const cards = h("div.shape-cards", ...SHAPES.map(([k, label]) => h("button.shape-card" + (k === shape ? ".on" : ""), {
      type: "button", dataset: { shape: k }, onclick: () => { shape = k; sync(); },
      html: `<svg viewBox="0 0 40 40"><polygon points="${THUMB[k]}"/></svg><span>${label}</span>`,
    })));
    const EXTRA = {
      l: [["Cut-out width (m)", "Cut-out depth (m)"], [["front-right", "Missing corner: far right"], ["front-left", "far left"], ["back-right", "stage end, right"], ["back-left", "stage end, left"]]],
      t: [["Narrow part width (m)", "Wide part depth (m)"], [["back", "Wide part at the stage end"], ["front", "Wide part at the far end"]]],
      u: [["Notch width (m)", "Notch depth (m)"], [["front", "Notch in the far wall"], ["back", "Notch in the stage wall"]]],
      octagon: [["Corner cut (m)", null], null],
      wedge: [["Narrow end width (m)", null], [["", "Narrow at the stage end"], ["back", "Narrow at the far end"]]],
    };
    const spec = () => ({
      shape, width: +w.value || 16, depth: +d.value || 20, height: +ht.value || 5,
      cut_w: cw.value ? +cw.value : null, cut_d: cd.value ? +cd.value : null, corner: corner.value || "",
      kind: kind.value, layout: layout.checked, bar: { side: "front" },
    });
    let timer = 0;
    const draw = () => {
      clearTimeout(timer);
      timer = setTimeout(async () => {
        const r = await act("venue_preview", { spec: spec() });
        if (r.ok) preview.innerHTML = planSvg(r.preview);
        else preview.textContent = r.error || "";
      }, 120);
    };
    const sync = () => {
      cards.querySelectorAll(".shape-card").forEach((c) => c.classList.toggle("on", c.dataset.shape === shape));
      const ex = EXTRA[shape];
      cwF.hidden = !ex; cdF.hidden = !(ex && ex[0][1]); cornerF.hidden = !(ex && ex[1]);
      if (ex) {
        cwF.querySelector("span").textContent = ex[0][0];
        if (ex[0][1]) cdF.querySelector("span").textContent = ex[0][1];
        if (ex[1]) {
          const keep = corner.value;
          corner.replaceChildren(...ex[1].map(([v, l]) => h("option", { value: v }, l)));
          if ([...corner.options].some((o) => o.value === keep)) corner.value = keep;
          cornerF.querySelector("span").textContent = shape === "l" ? "Which corner" : "Which way";
        }
      }
      kindF.hidden = !layout.checked;
      note.textContent = layout.checked
        ? (lights ? `Replaces the rigging, objects and zones; your ${count(lights, "light")} hang on the new trusses by themselves.` : "Replaces the rigging, objects and zones with a starter layout that fits this shape.")
        : "Only the walls change: rigging and objects you have are moved inside, with the lights on them.";
      draw();
    };
    [w, d, ht, cw, cd].forEach((i) => i.addEventListener("input", draw));
    [corner, kind].forEach((i) => i.addEventListener("change", draw));
    layout.addEventListener("change", sync);
    act1("Make this room", async () => done(await run("venue_shape", { ...spec(), keep_mounts: false }, { toast: true })));
    const box = h("div.room-step",
      cards,
      h("div.room-cols",
        h("div.room-step",
          h("div.form-grid", wF, dF, hF),
          h("div.form-grid", cwF, cdF, cornerF),
          h("div", h("label.check", layout, h("span", "Starter layout: DJ / stage, dance floor, bar, trusses wall to wall")), note),
          h("div.form-grid", kindF)),
        preview));
    sync();
    return box;
  };

  // ------------------------------------------------------------- describe
  const describePane = () => {
    const text = h("textarea.room-words", { rows: 3, placeholder: EXAMPLES[0] });
    const out = h("div.room-read");
    const preview = h("div.room-preview", h("p.room-empty", "The room shows here"));
    const ai = !!(state.status && state.status.llm_configured);
    const read = async (apply) => {
      const words = text.value.trim() || text.placeholder;
      if (!text.value.trim()) text.value = words;
      out.replaceChildren(h("p.muted.small", ai ? "Asking the AI…" : "Reading…"));
      let res;
      try {
        const d = await post("/api/console/room", { text: words, apply: !!apply });
        res = d.result || d;
      } catch (e) {
        res = { ok: false, error: e.message };
      }
      if (!res.ok && res.error) { out.replaceChildren(h("p.out-bad", res.error)); return res; }
      make.disabled = false;
      out.replaceChildren(
        h("p.small", h("b", res.by === "ai" ? "The AI read: " : "Read: "), (res.understood || []).join(" · ") || "nothing I know yet"),
        (res.unsure || []).length ? h("p.muted.small", `Guessed: ${res.unsure.join(", ")}. Add them to the words to change them.`) : null,
        res.note ? h("p.muted.small", res.note) : null);
      if (!apply && res.spec) {
        const p = await act("venue_preview", { spec: res.spec });
        if (p.ok) preview.innerHTML = planSvg(p.preview);
      }
      if (apply && res.ok) toast(res.summary || "Room made", "ok");
      return res;
    };
    const make = act1("Make this room", async () => done(await read(true)), true);
    return h("div.room-cols",
      h("div.room-step",
        h("label.field", h("span", "What it is like: its size and shape, the ceiling, where the DJ, the bar and the stage are"), text),
        h("div", h("button.btn", { type: "button", onclick: () => read(false) }, "Read it")),
        out,
        h("div.room-says", h("span", "Or start from one of these"), ...EXAMPLES.map((e) => h("button", { type: "button", onclick: () => { text.value = e; read(false); } }, e)))),
      preview);
  };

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

  // ----------------------------------------------------------- draw / plan
  const drawPane = () => {
    act1("Draw the walls", () => { if (!needs3d("Drawing the walls")) return; close(); import("./venuepanel.js").then((m) => m.startDrawRoom()); });
    // a room being drawn: corner by corner, and round to the first one
    const at = [[60, 30], [240, 30], [240, 104], [174, 104], [174, 160], [60, 160]];
    return h("div.room-cols",
      h("div.room-step",
        h("p.room-lead", "Click the corners of the room. Click the first one again to close it."),
        h("p.muted", "The plan opens with everything you need: walls stay square by themselves, and a length you type makes the next wall exactly that long.")),
      h("div.room-preview.room-draws", { html: `<svg viewBox="0 0 300 190" aria-hidden="true"><path pathLength="100" d="M${at.map((p) => p.join(" ")).join("L")}Z"/>${at.map(([x, y], i) => `<circle cx="${x}" cy="${y}" r="5" style="--i:${i}"/>`).join("")}</svg>` }));
  };
  const planPane = () => {
    lit.replaceChildren();
    return h("div.room-step",
      dropZone({ accept: ".png,.jpg,.jpeg,.webp,.gif,.svg,.pdf,.dxf,.dwg", title: "Drop the floor plan here", hint: "a picture, a PDF or a CAD drawing (DXF)", onFile: async (f) => {
        if (!needs3d("A floor plan")) return "";
        close();
        (await import("./venuepanel.js")).startPlanUpload(f);
        return "";
      } }),
      h("p.muted", "Then click two points whose real distance you know, and trace the walls over it."));
  };

  const PANES = [["template", "Ready-made", templatePane], ["shape", "Shape and size", shapePane], ["describe", "Describe it", describePane],
    ["draw", "Draw it", drawPane], ["plan", "Floor plan", planPane]];
  const show = (key) => {
    tabs.querySelectorAll("button").forEach((b) => b.classList.toggle("on", b.dataset.k === key));
    pane.replaceChildren(PANES.find((p) => p[0] === key)[2]());
  };
  tabs.append(...PANES.map(([k, label]) => h("button", { type: "button", dataset: { k }, onclick: () => show(k) }, label)));
  close = sheet({ title: "Make the room", body: h("div.room-dlg", tabs, pane),
    foot: [h("button.btn", { type: "button", onclick: () => close() }, "Cancel"), lit], wide: true });
  show(start);
  return close;
}
