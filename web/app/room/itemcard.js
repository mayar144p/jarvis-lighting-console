// Arrange, the picked thing: its size, place and height, several at once, and its
// copies.

import { pickNdiSource } from "../connect/ndipick.js";
import { run } from "../core/actions.js";
import { token } from "../core/api.js";
import { head as headOf, state } from "../core/store.js";
import { $, count, h, promptBox, toast } from "../core/ui.js";
import { litPic } from "../core/winparts.js";
import { hasExtra } from "../shell/extras.js";
import { CURVED, inWords, kindName, openZones, r2, SETS, venue } from "./addtab.js";
import { itemPicked, sheet } from "./arrangepanel.js";
import { djWhere } from "./djplan.js";
import { drawRoom, hint, startMeasure, toPlan } from "./drawtab.js";
import { amount, ends, field, fold, fromWalls, howItHangs, num, oneOf, pair, pics, stepper, three, whichWay } from "./itemform.js";
import { arranging, askTurned, editor, stage } from "./venuepanel.js";
import { ZONE_KINDS, zoneOf } from "./zoneshape.js";

// ------------------------------------------------------------ inspector
function rigOptions(current) {
  const s = h("select.select.small");
  s.append(h("option", { value: "" }, "Nothing"));
  for (const r of venue().rigging || []) {
    s.append(h("option", { value: r.id }, r.name || kindName(r.kind)));
  }
  s.value = current || "";
  return s;
}

// Several rigs / objects picked with Shift+click: line them up, spread them.
const ALIGN = [
  ["Across", [["left", "Left", "Their middles in line with the leftmost"], ["centre-x", "Centre", "In line across, at their middle"],
    ["right", "Right", "In line with the rightmost"], ["spread-x", "Spread", "Evenly between the outermost two"]]],
  ["In depth", [["back", "Back", "In line with the one nearest the back wall"], ["centre-z", "Centre", "In line in depth, at their middle"],
    ["front", "Front", "In line with the one nearest the audience"], ["spread-z", "Spread", "Evenly between the outermost two"]]],
  ["Height", [["height", "Same", "All at the same height (their middle)"], ["spread-height", "Spread", "Evenly between the lowest and the highest"]]],
];

export function renderMulti(ids) {
  const box = $("#venue-inspector");
  if (!arranging || !ids.length) { itemPicked(false); return; }
  const v = venue();
  const names = ids.map((id) => {
    const it = [...(v.rigging || []), ...(v.objects || [])].find((x) => x.id === id);
    return it ? it.name || kindName(it.kind) : id;
  });
  box.replaceChildren(
    h("div.vi-title", `${ids.length} picked`),
    h("div.vi-sub", names.join(", ")),
    ...ALIGN.map(([label, ways]) => h("div.vi-align", h("span.k", label), ...ways.map(([how, text, tip]) => h("button.btn.small", {
      title: tip, disabled: ids.length < (how.startsWith("spread") ? 3 : 2),
      onclick: () => run("venue_align", { ids, how }, { toast: true }),
    }, text)))),
    h("p.muted.small", ids.length < 2 ? "Shift+click more rigging or objects to line them up." : "Shift+click to add or take out. A piece of a shape moves the whole shape; lights on a rig go with it."),
    h("div.row-btns", h("button.btn.small.ghost", { onclick: () => editor.clearMulti() }, "Done")));
  itemPicked(true);
}

export function renderInspector(sel) {
  const box = $("#venue-inspector");
  if (!arranging || !sel) { shown = ""; itemPicked(false); return; }
  const body = [];
  const del = (id) => h("button.btn.small.danger", {
    onclick: async () => { await run("venue_remove", { id }, { toast: true }); editor.select(null); },
  }, "Delete");
  const s = sel.type === "vertex" ? sel.parent : sel;
  if (s.type === "light") {
    const hd = headOf(s.head);
    if (!hd) { gone(); return; }
    const moving = hd.body && hd.body.moving;
    const mount = hd.mount || {};
    const put = (changes) => run("set_place", { head: s.head, ...changes });
    const on = mount.rig ? { rig: mount.rig, t: mount.t } : {};
    const rigSel = rigOptions(mount.rig);
    rigSel.addEventListener("change", () => put(rigSel.value ? { rig: rigSel.value } : { rig: "", y: hd.y }));
    const now = hd.hang || ((hd.stance || (hd.kind === "truss" ? "hang" : "stand")) === "hang" ? "hung" : "standing");
    const rot = hd.rot || null;
    const sel = (state.snap && state.snap.selected) || [];
    const what = (hd.body && hd.body.label) || hd.model;
    body.push(h("div.vi-title", `Light ${hd.head_no}`), h("div.vi-sub", [...new Set([(hd.name || hd.model || "").replace(new RegExp(`\\s*#?${hd.head_no}$`), ""), what])].filter(Boolean).join(" · ")),
      field("Hangs on", rigSel),
      mount.rig ? field("Along it", ends("One end", "The other", mount.t ?? 0.5, (t) => put({ rig: mount.rig, t }), { step: 0.01 })) : null,
      h("div.row-btns",
        h("button.btn.small", { onclick: () => run("set_place", { head: s.head, x: hd.x, y: hd.y, z: hd.z, snap: true }, { toast: true }) }, "To the nearest truss"),
        mount.rig && sel.length > 1 ? h("button.btn.small", {
          onclick: () => run("attach_heads", { heads: sel, rig: mount.rig }, { toast: true }),
        }, `Spread ${sel.length} lights along it`) : null),
      ...howItHangs(now, (hang) => put({ hang, ...on })),
      pair(...fromWalls(stage.room, hd, put, "the light"), amount("Off the floor", hd.y, (y) => put({ y }), { min: 0 })),
      moving ? null : pair(
        amount("Turned", rot ? rot[0] : "", (v) => put({ rot: [v, rot ? rot[1] : -45] }), { unit: "°", step: 5, placeholder: "by itself", tip: "Which way it points, seen from above: 0 is to the audience. Or press Rotate and turn it in the room" }),
        amount("Up / down", rot ? rot[1] : "", (v) => put({ rot: [rot ? rot[0] : 180, v] }), { unit: "°", step: 5, placeholder: "by itself", tip: "How far it is tipped: minus is down" })),
      h("div.row-btns.vi-acts",
        moving ? null : h("button.btn.small", { title: "Let the 3D aim it at the stage", onclick: () => put({ rot: "auto" }) }, "Point it at the stage"),
        h("button.btn.small", { title: "A copy 50 cm along (a new light at the next free address)", onclick: () => run("duplicate_heads", { heads: [s.head], select: true }, { toast: true }) }, "Duplicate"),
        h("button.btn.small.ghost", { title: "Bring it into view", onclick: () => stage.frame([s.head]) }, "Show it")));
  } else if (s.type === "rig") {
    const found = (venue().rigging || []).find((r) => r.id === s.id);
    if (!found) { gone(); return; }
    const upd = (changes) => run("venue_update", { id: s.id, changes }).then((r) => { askTurned(r); return r; });
    let len = Math.hypot(found.b[0] - found.a[0], found.b[1] - found.a[1], found.b[2] - found.a[2]);
    if (found.bend) {                          // along the curve (as the desk measures it)
      const th = Math.abs(found.bend) * Math.PI / 180, chord = Math.hypot(found.b[0] - found.a[0], found.b[2] - found.a[2]);
      len = Math.hypot(chord * (th / 2) / Math.sin(th / 2), found.b[1] - found.a[1]);
    }
    const riders = (state.snap.patch || []).filter((x) => (x.mount || {}).rig === s.id).length;
    const name = h("input", { type: "text", value: found.name || "", placeholder: found.kind });
    name.addEventListener("change", () => upd({ name: name.value }));
    const midY = (found.a[1] + found.b[1]) / 2;
    const sel = (state.snap && state.snap.selected) || [];
    const bent = !!found.bend;                // a piece of a curve: the whole shape turns and grows
    const [dx, dy, dz] = [0, 1, 2].map((i) => found.b[i] - found.a[i]);
    const stands = Math.abs(dy) > Math.max(Math.abs(dx), Math.abs(dz));
    const shift = (d) => upd({ a: found.a.map((v, i) => r2(v + (d[i] || 0))), b: found.b.map((v, i) => r2(v + (d[i] || 0))) });
    const mid = { x: (found.a[0] + found.b[0]) / 2, z: (found.a[2] + found.b[2]) / 2 };
    // seen from above; a truss has no front, so half a turn is the same again
    const turned = Math.round(((Math.atan2(dz, dx) * 180 / Math.PI + 270) % 180 - 90) * 10) / 10;
    const turn = (deg) => run("venue_rig", { id: s.id, turn: deg }, { toast: true });
    const end = (label, key) => [h("span", label), ...[0, 2, 1].map((i) => h("span.vi-unit", num(r2(found[key][i] - [stage.room.x0, 0, stage.room.z0][i]), (v) => {
      const p = [...found[key]]; p[i] = r2(v + [stage.room.x0, 0, stage.room.z0][i]); upd({ [key]: p });
    })))];
    body.push(h("div.vi-title", found.name || kindName(found.kind)), h("div.vi-sub", `${kindName(found.kind)} · ${count(riders, "light")} on it`),
      field("Name", name),
      bent ? h("p.muted.small", "A piece of a curve: its length, height and turn change the whole shape.") : null,
      pair(amount("Length", r2(len), (v) => run("venue_rig", { id: s.id, length: v }, { toast: true }), { min: 0.2, step: 0.5 }),
        amount("Off the floor", r2(midY), (v) => shift([0, v - midY, 0]), { min: 0, tip: "To its middle" }),
        ...fromWalls(stage.room, mid, (to) => shift([to.x === undefined ? 0 : to.x - mid.x, 0, to.z === undefined ? 0 : to.z - mid.z]))),
      stands ? null : h("div.vi-turn", amount("Turned", turned, (v) => { if (v !== turned) turn(v - turned); }, { unit: "°", step: 15 }),
        h("button.btn.small", { title: "An eighth of a turn about its middle", onclick: () => turn(45) }, "+ 45°"),
        h("button.btn.small", { title: "A quarter turn about its middle", onclick: () => turn(90) }, "+ 90°")),
      bent ? null : oneOf("Lying or standing", [["horizontal", "Lies flat"], ["vertical", "Stands upright", "As a pole or a tower, on the floor"]], stands ? "vertical" : Math.abs(dy) < 0.01 ? "horizontal" : "",
        (orient) => run("venue_rig", { id: s.id, orient }, { toast: true })),
      stands ? null : amount("Its underside", r2(Math.min(found.a[1], found.b[1]) - (found.size || 0.3) / 2), (v) => run("rig_trim", { id: s.id, trim: v }, { toast: true }), { min: 0, step: 0.1, tip: "How high it hangs, as riggers give it; the rest of its shape comes along" }),
      h("div.row-btns",
        h("button.btn.small", { title: "Hang it just under the ceiling", onclick: () => run("venue_rig", { id: s.id, ceiling: true }, { toast: true }) }, "To the ceiling"),
        h("button.btn.small", { title: "Loads and pick-up points for every piece", onclick: () => import("./rigdialog.js").then((m) => m.openRigReport()) }, "What it carries…")),
      bent ? null : fold("Exact ends", h("div.vi-ends-grid", h("span"), h("span", "Left wall"), h("span", "Back wall"), h("span", "Floor"), ...end("One end", "a"), ...end("Other end", "b"))),
      h("div.row-btns.vi-acts",
        sel.length ? h("button.btn.small", { onclick: () => run("attach_heads", { heads: sel, rig: s.id }, { toast: true }) }, `Put ${sel.length === 1 ? "the light" : `the ${sel.length} lights`} you picked on it`) : null,
        copiesBtn(s.id, found.kind, Math.abs(dx) >= Math.abs(dz) ? "z" : "x", mid),
        dupBtn(s.id, Math.abs(dx) >= Math.abs(dz) ? "z" : "x"),
        podBtn(s.id, found),
        h("button.btn.small.ghost", { title: "Bring it into view", onclick: () => editor && editor.frameRigById(s.id) }, "Show it"),
        del(s.id)),
      h("p.muted.small", `Drag the arrows in the room to move it${bent ? "" : ", the yellow ends to make it longer"}; Rotate turns it. Shift+click more to line them up.`));
  } else if (s.type === "object") {
    const o = (venue().objects || []).find((x) => x.id === s.id);
    if (!o) { gone(); return; }
    const mates = s.alone ? [] : editor.setOf(s.id);
    if (mates.length) { box.replaceChildren(...setBody(s, mates)); itemPicked(true); return; }
    const upd = (changes) => run("venue_update", { id: s.id, changes }).then((r) => { askTurned(r); return r; });
    const name = h("input", { type: "text", value: o.name || "", placeholder: o.kind });
    name.addEventListener("change", () => upd({ name: name.value }));
    const kind = kindName(o.kind), shows = o.kind === "screen" || o.kind === "projector";
    body.push(h("div.vi-title", o.name || kind), (o.name || kind) === kind ? null : h("div.vi-sub", kind),
      o.kind === "screen" || o.kind === "projector" ? screenContent(o, upd) : null,
      o.kind === "projector" ? projectorFields(o, upd) : null,
      o.kind === "dj_booth" ? djWhere() : null,
      field("Name", name),
      three(amount("Wide", o.w, (v) => upd({ w: v }), { min: 0.05, tip: CURVED.has(o.kind) ? "Across its straight side" : "" }),
        amount("Deep", o.d, (v) => upd({ d: v }), { min: 0.05, tip: CURVED.has(o.kind) ? "How deep the counter or the seat is" : "" }),
        amount("High", o.h, (v) => upd({ h: v }), { min: 0.01 })),
      pair(...fromWalls(stage.room, o, upd), amount("Off the floor", o.y || 0, (v) => upd({ y: v }), { min: 0, tip: "To its underside" }),
        amount("Turned", o.rot || 0, (v) => upd({ rot: v }), { unit: "°", step: 15 })),
      CURVED.has(o.kind) ? field("Curve°", num(o.arc || 180, (v) => upd({ arc: v }), { min: 60, max: 300, step: 15 })) : null,
      o.kind === "haze" ? field("Thicker", ends("A little", "A lot", o.density ?? 0.6, (v) => upd({ density: v }),
        { min: 0.05, tip: "How much thicker the haze is in here than in the rest of the room (the beams show it)" })) : null,
      o.kind === "haze" ? h("p.muted.small", "Nothing solid: the beams show the thicker haze in here. Its box shows only while arranging.") : null,
      shows || o.kind === "panels" || o.kind === "mark" || o.kind === "haze" ? null : field("Colour", (() => {
        const c = h("input", { type: "color", value: o.colour || "#4a2a55", title: "Its colour (a couch's fabric, a bar's wood)" });
        c.addEventListener("change", () => upd({ colour: c.value }));
        return c;
      })()),
      h("div.row-btns.vi-acts", copiesBtn(s.id, o.kind, "x", o),
        h("button.btn.small", { title: "A copy 1 m across", onclick: async () => {
          const r = await run("venue_duplicate", { id: s.id, dx: 1, dz: 0 }, { toast: true });
          if (r.ok && r.id) setTimeout(() => editor.select({ type: "item", id: r.id }), 250);
        } }, "Duplicate"),
        del(s.id)),
      h("p.muted.small", "Shift+click more things to line them up."));
  } else if (s.type === "zone") {
    const z = (venue().zones || []).find((x) => x.id === s.id);
    if (!z) { gone(); return; }
    const upd = (changes) => run("venue_update", { id: s.id, changes }).then((r) => { askTurned(r); return r; });
    const zoneName = (k) => zoneOf(k)[1];
    const kind = h("select.select.small", ...ZONE_KINDS.map(([k, l]) => h("option", { value: k }, l)));
    kind.value = z.kind;
    kind.addEventListener("change", () => upd({ kind: kind.value }));
    const name = h("input", { type: "text", value: z.name || "", placeholder: "name" });
    name.addEventListener("change", () => upd({ name: name.value }));
    const area = Math.abs(z.points.reduce((a, p, i) => { const q = z.points[(i + 1) % z.points.length]; return a + p[0] * q[1] - q[0] * p[1]; }, 0)) / 2;
    body.push(h("div.vi-title", z.name || zoneName(z.kind)), h("div.vi-sub", `${zoneName(z.kind)} · ${Math.round(area)} m²`), field("Name", name), field("What it is", kind),
      field("How full of people", ends("Empty", "Packed", z.density >= 0 ? z.density : 0.5, (v) => upd({ density: v }))),
      h("p.muted.small", `${zoneOf(z.kind)[3]}. Drag its corners to change its shape.`),
      h("div.row-btns.vi-acts", h("button.btn.small", { type: "button", onclick: () => openZones() }, "All zones…"), del(s.id)));
  } else if (s.type === "stage") {
    const st = venue().stage;
    if (!st) { gone(); return; }
    const upd = (changes) => run("venue_stage", changes);
    body.push(h("div.vi-title", "Stage"),
      three(amount("Wide", st.width, (v) => upd({ width: v }), { min: 0.5 }), amount("Deep", st.depth, (v) => upd({ depth: v }), { min: 0.5 }), amount("High", st.height, (v) => upd({ height: v }), { min: 0 })),
      pair(...fromWalls(stage.room, st, upd, st.x === undefined ? "it" : "the middle of its back edge")),
      h("div.row-btns.vi-acts", h("button.btn.small.danger", { onclick: () => { run("venue_stage", { remove: true }, { toast: true }); editor.select(null); } }, "Take the stage away")));
  } else if (s.type === "underlay") {
    const u = venue().underlay;
    if (!u) { gone(); return; }
    body.push(h("div.vi-title", "Floor plan"),
      pair(amount("Wide", u.width, (v) => run("venue_underlay", { width: v }), { min: 0.5, step: 0.5 }),
        amount("Turned", u.rot, (v) => run("venue_underlay", { rot: v }), { unit: "°", step: 1 })),
      field("See-through", ends("Faint", "Solid", u.opacity, (v) => run("venue_underlay", { opacity: v }), { min: 0.1 })),
      h("div.row-btns",
        h("button.btn.small", { onclick: startMeasure }, "Set scale…"),
        h("button.btn.small", { onclick: () => drawRoom() }, "Trace the walls"),
        h("button.btn.small.danger", { onclick: () => { run("venue_underlay", { remove: true }); editor.select(null); } }, "Take it away")));
  }
  box.replaceChildren(...body.filter(Boolean));
  const id = `${s.type}/${s.id || s.head || ""}`;
  itemPicked(id !== shown);                    // another item: its settings come to the front
  shown = id;
  missing = false;
}

let shown = "", missing = false;

// picked, but not in the room: just added (the desk is about to say so), or
// taken away (an undo) - then it is let go
function gone() {
  const sel = editor.sel;
  $("#venue-inspector").replaceChildren();
  missing = true;
  setTimeout(() => { if (missing && editor.sel === sel) editor.select(null); }, 900);
}

// A projector: how wide its picture is, the picture's shape, how bright, and
// how far it tips up or down.  It points the way it is turned (its picture
// lands on whatever is in front of it); what it shows is chosen above.
const ASPECTS = [[16 / 9, "16:9 (HD video)"], [16 / 10, "16:10"], [4 / 3, "4:3"], [21 / 9, "21:9 (wide)"], [1, "Square"]];

function projectorFields(o, upd) {
  const shape = h("select.select.small", { "aria-label": "Picture shape" },
    ...ASPECTS.map(([a, label]) => h("option", { value: String(a) }, label)));
  const near = ASPECTS.reduce((b, x) => (Math.abs(x[0] - (o.aspect || 16 / 9)) < Math.abs(b[0] - (o.aspect || 16 / 9)) ? x : b), ASPECTS[0]);
  shape.value = String(near[0]);
  shape.addEventListener("change", () => upd({ aspect: +shape.value }));
  // the picture's width from 6 m away says more than the lens's ratio (which
  // stands beside it); the slider goes by the same step anywhere along it
  const dist = 6, throwNow = o.throw || 1.6;
  const says = h("output.vi-says"), say = (t) => { says.textContent = `Picture ${(dist / t).toFixed(1)} m wide from ${dist} m`; };
  say(throwNow);
  return h("div.vi-form",
    h("div.vi-field", says, ends("Small", "Big", -Math.log(throwNow), (v) => upd({ throw: r2(Math.exp(-v)) }),
      { min: -Math.log(8), max: -Math.log(0.3), step: 0.01, oninput: (v) => say(r2(Math.exp(-v))) })),
    pair(amount("Lens (throw)", throwNow, (v) => upd({ throw: v }), { unit: ": 1", min: 0.3, max: 8, step: 0.1, tip: "The distance over the picture's width, as its lens says" }),
      field("Picture shape", shape),
      amount("Brightness", o.lm || 10000, (v) => upd({ lm: v }), { unit: "lm", min: 300, max: 60000, step: 500, tip: "In lumens, as on its data sheet" }),
      amount("Up / down", o.tilt || 0, (v) => upd({ tilt: v }), { unit: "°", min: -89, max: 89, step: 5, tip: "How far it is tipped: minus is down" })));
}

// What an LED screen shows: the lights (a live mirror of the rig's colours),
// a clip or a picture from this computer (kept on the desk) or by link, or
// nothing.
async function uploadScreenFile(file) {
  const t = token();
  toast(`Sending ${file.name}…`, "", 1600);
  const r = await fetch("/api/console/screen_media", {
    method: "POST", body: file,
    headers: { "Content-Type": "application/x-haze-upload", ...(t ? { "X-Haze-Token": t } : {}) },
  });
  const d = await r.json().catch(() => ({}));
  if (!r.ok || !d.id) throw new Error(d.error || `upload failed (${r.status})`);
  return d;
}

function screenContent(o, upd) {
  const c = o.content || "rig";
  const uploaded = /^(clip|image):upload:/.test(c);
  const now = uploaded ? "file" : c.split(":")[0];
  const file = h("input", { type: "file", accept: "video/mp4,video/webm,video/quicktime,image/png,image/jpeg,image/webp", hidden: true });
  file.addEventListener("change", async () => {
    const f = file.files[0];
    file.value = "";
    if (!f) return;
    try {
      const d = await uploadScreenFile(f);
      upd({ content: `${d.kind}:upload:${d.id}` });
    } catch (e) {
      toast(e.message || String(e), "bad");
    }
  });
  const pick = async (k) => {
    if (k === "file") file.click();
    else if (k === "ndi") {
      const name = await pickNdiSource(c.startsWith("ndi:") ? c.slice(4) : "");
      if (name) upd({ content: `ndi:${name}` });
    } else if (k === "clip" || k === "image") {
      const clip = k === "clip";
      const url = await promptBox(clip ? "Show a video from the web" : "Show a picture from the web", "", now === k ? c.slice(k.length + 1) : "", { ok: "Show it", pic: clip ? "play" : "camera", placeholder: "https://…", note: clip ? "Its link: it ends in .mp4 or .webm." : "Its link: it ends in .png or .jpg.", say: (v) => (v && !/^https?:\/\/./i.test(v) ? { text: "A link starts with https://", bad: true } : null) });
      if (url) upd({ content: `${k}:${url.trim()}` });
    } else upd({ content: k });
  };
  const from = now === "ndi" ? `“${c.slice(4)}”, live in the desktop app's 3D. Press it to change it.`
    : now === "file" ? `${c.startsWith("clip:") ? "A video" : "A picture"} kept on the desk. Press it to change it.`
      : now === "clip" || now === "image" ? c.slice(now.length + 1) : "";
  return h("div.vi-field", h("span", "Shows"), pics("Shows", [
    ["rig", "bulb", "The lights", "Your lights' colours, live"],
    ["file", "computer", "Video or picture", "A clip or picture from this computer"],
    hasExtra("video") ? ["ndi", "cable", "Live video", "Live video from the network (NDI)"] : null,
    ["clip", "play", "Video link", "A video on the web"], ["image", "camera", "Picture link", "A picture on the web"],
    ["off", "none", "Nothing", "Switched off"]], now, pick),
    from ? h("p.muted.small", from) : null, file);
}

/** A ceiling from the side: the room's, the lower part at `v` metres, and a
 *  person for its height. */
export function ceilPic(v, roomH) {
  const top = Math.max(v, roomH, 2.4) * 1.12, y = (m) => +(112 - m / top * 104).toFixed(1), p = y(1.75), u = 104 / top;
  return h("div", { html: `<svg class="ceil-pic" viewBox="0 0 184 124" aria-hidden="true"><path class="c-room" d="M8 112V${y(roomH)}H52V${y(v)}H132V${y(roomH)}H176V112Z"/><path class="c-low" d="M52 ${y(v)}H132"/>`
    + `<path class="c-dim" d="M92 ${y(v) + 2}V110M88 ${y(v) + 7}l4-5 4 5M88 105l4 5 4-5"/><circle class="c-man" cx="28" cy="${p + u * 0.13}" r="${(u * 0.13).toFixed(1)}"/><path class="c-man" d="M${28 - u * 0.22} ${p + u * 0.32}h${u * 0.44}v${u * 0.6}h-${u * 0.09}V112h-${u * 0.26}V${p + u * 0.92}h-${u * 0.09}Z"/><path class="c-floor" d="M8 112H176"/></svg>` });
}

// Copies of one truss / object in a row: "4 trusses 2 m apart".
/** One copy of a truss 2 m along, with the lights hung on it (new lights at
 *  the next free addresses): build a rig by repeating a pod. */
function dupBtn(id, axis) {
  return h("button.btn.small", {
    title: "A copy 2 m along with its lights (new lights, next free addresses)",
    onclick: async () => {
      const r = await run("venue_duplicate", { id, dx: axis === "x" ? 2 : 0, dz: axis === "z" ? 2 : 0 }, { toast: true });
      if (r.ok && r.id) setTimeout(() => editor.select({ type: "item", id: r.id }), 250);
    },
  }, "Duplicate with lights");
}

/** Save a truss with its lights as a pod, to put into any venue: Add → Pods. */
function podBtn(id, found) {
  if (found.bend) return null;
  return h("button.btn.small", {
    title: "Keep this truss and the lights on it, to drop into any venue (Add → Your saved trusses)",
    onclick: async () => {
      const on = ((state.snap && state.snap.patch) || []).filter((x) => (x.mount || {}).rig === id).map((x) => x.head_no);
      const name = await promptBox(on.length ? "Save this truss with its lights" : "Save this truss", "", found.name || "Front truss", { ok: "Save", pic: on.length ? litPic(on) : "save",
        note: `${on.length ? `With ${on.length === 1 ? "its light" : `its ${on.length} lights`}. ` : "No lights hang on it yet. "}It goes in Add, under Your saved trusses, for any venue.` });
      if (name) run("pod_save", { id, name }, { toast: true });
    },
  }, "Save for later…");
}

/** Put a saved pod in: click on the plan where its middle goes. */
export async function insertPod(p) {
  toPlan();
  hint(`${p.name}: click where its middle goes`);
  const at = await new Promise((res) => {
    const esc = (e) => { if (e.key === "Escape") { e.stopPropagation(); off(); res(null); } };
    const off = () => window.removeEventListener("keydown", esc, true);
    window.addEventListener("keydown", esc, true);
    stage.pickPoint((p) => { off(); res(p); });
  });
  hint(null);
  if (!at) return;
  const r = await run("pod_insert", { key: p.key, x: at.x, z: at.z }, { toast: true });
  if (r.ok && r.id) setTimeout(() => editor.select({ type: "item", id: r.id }), 250);
}

/** A picked set: moved, turned, copied and taken away as one; each piece can
 *  still be picked by itself to change it. */
function setBody(s, mates) {
  const dj = mates.find((o) => o.kind === "dj_booth");
  const names = mates.map((o) => o.name || kindName(o.kind));
  const has = (k) => mates.some((o) => o.kind === k), kind = has("dj_booth") ? "dj" : has("rope") ? "vip" : has("couch") ? "couch" : has("bar") ? "bar" : "";
  const turn = (deg) => run("venue_set_move", { id: s.id, turn: deg });
  const act = async (name, params) => { await run(name, { id: s.id, ...params }, { toast: true }); };
  return [
    h("div.vi-title", kind ? SETS.find((x) => x[0] === kind)[1] : "A set of furniture"),
    h("div.vi-sub", `${mates.length} pieces, moved as one. Drag the arrows, or the ring to turn it.`),
    dj ? djWhere() : null,
    h("div.row-btns",
      h("button.btn.small", { onclick: () => turn(-45) }, "Turn left"),
      h("button.btn.small", { onclick: () => turn(45) }, "Turn right"),
      h("button.btn.small", { title: "The same set beside this one", onclick: async () => {
        const r = await run("venue_duplicate", { id: s.id, dx: 0, dz: r2((s.set ? s.set.d : 3) + 0.4), whole: true }, { toast: true });
        if (r.ok && r.id) setTimeout(() => editor.select({ type: "item", id: r.id }), 250);
      } }, "Duplicate")),
    h("div.lib-head", "Pick one piece to change it"),
    h("div.arr-chips", ...mates.map((o, i) => h("button.chip", { type: "button", onclick: () => editor.select({ type: "item", id: o.id, alone: true }) }, names[i]))),
    h("div.row-btns",
      h("button.btn.small", { title: "Each piece on its own again", onclick: () => act("venue_set_apart") }, "Take apart"),
      h("button.btn.small.danger", { onclick: async () => { await act("venue_remove", { whole: true }); editor.select(null); } }, "Delete the set")),
  ].filter(Boolean);
}

/** What went along with a moved thing ("4 lights that pointed at the DJ..."), with a way back. */
export function followed(r) {
  if (r && r.ok && r.followed) toast(r.followed[0].toUpperCase() + r.followed.slice(1), "ok", 7000, { label: "Undo", run: () => run("undo") });
  return r;
}

/** Copies in a row: how many, how far apart, which way (`axis` to start
 *  with, on the side of `at` that has more room). */
function copiesBtn(id, kind, axis, at) {
  return h("button.btn.small", {
    title: `Copies of this ${inWords(kind)} in a row`,
    onclick: () => {
      const R = stage.room;
      let n = 4, apart = 2;
      let way = axis === "x" ? (at.x > (R.x0 + R.x1) / 2 ? "left" : "right") : (at.z > (R.z0 + R.z1) / 2 ? "up" : "down");
      const make = h("button.btn.primary", { onclick: async () => {
        const back = way === "left" || way === "up";
        const r = await run("venue_array", { id, count: n, step: back ? -apart : apart, axis: way === "left" || way === "right" ? "x" : "z" }, { toast: true });
        if (r.ok) close();
      } });
      const say = () => { make.textContent = n === 2 ? "Make 1 copy" : `Make ${n - 1} copies`; };
      say();
      const close = sheet({
        title: `Copies of this ${inWords(kind)}`,
        body: h("div.vi-form",
          pair(field("How many in all", stepper(n, (v) => { n = v; say(); }, { min: 2, max: 24, label: "How many in all" })),
            amount("Apart", apart, (v) => { apart = Math.abs(v) || 2; }, { step: 0.25, min: 0.05 })),
          h("div.vi-field", h("span", "Which way"), whichWay(way, (k) => { way = k; }))),
        foot: [h("button.btn", { onclick: () => close() }, "Cancel"), h("span.grow"), make],
      });
    },
  }, "Copies…");
}
