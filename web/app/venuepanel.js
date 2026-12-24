// Arrange: what its side panel holds (arrangepanel.js) - Add, Draw, Room and
// the settings of whatever is picked - and the floor-plan upload with its
// two-point scale.  Every change is one engine action, so Undo takes it back.
import { cards, venuePic } from "./winparts.js";
import { openRoomDialog } from "./roomdialog.js";
import { VenueEditor } from "/js/stage/editor.js";
import { outlineOf } from "/js/stage/venue.js";
import { fillet, sharpCorners } from "/js/stage/fillet.js";
import { doorFrom, balconyFrom, pillarAt } from "./drafting.js";
import { post, token } from "./api.js";
import { pickNdiSource } from "./ndipick.js";
import { hasExtra } from "./extras.js";
import { state, on, head as headOf } from "./store.js";
import { run, select } from "./actions.js";
import { count, $, h, menu, toast, promptBox, confirmBox, choiceBox, typingInField, anyModal, modal } from "./ui.js";
import { sheet, showTab, itemPicked, repaint, arrangeBack, setPanel, initArrangePanel } from "./arrangepanel.js";
import { shortcutsOn } from "./shortcuts.js";
import { openPlotCheck, openSetup, openVenueSettings } from "./plotcheck.js";

let stage = null;
let editor = null;
let arranging = false;

const RIG_ADD = [
  ["truss", "Truss - horizontal", "A 6 m box truss, flown"],
  ["pole", "Pole - vertical", "A 3 m upright pipe to hang lights on"],
  ["pipe", "Pipe / bar - horizontal", "A 4 m pipe near the ceiling"],
  ["tower", "Tower - vertical truss", "A vertical truss tower on a base"],
  ["ladder", "Ladder", "A flat ladder truss"],
  ["stand", "Stand", "A tripod stand with a T-bar"],
  ["base", "Floor base", "A plate for a light on the floor"],
];
const OBJECT_ADD = [
  ["dj_booth", "DJ booth"], ["bar", "Bar"], ["speaker", "Speaker"], ["sub", "Sub"],
  ["pillar", "Pillar"], ["screen", "LED screen"], ["riser", "Riser"], ["table", "Table"],
  ["balcony", "Balcony"], ["wall", "Wall"], ["mark", "Performer mark"],
  ["drape", "Drape (pleated curtain)"], ["panels", "LED panels (a grid)"],
  "-",                                              // club furniture
  ["bar_curve", "Half-round bar"], ["high_table", "High table (poseur)"], ["half_table", "Half-round table"],
  ["couch", "VIP couch"], ["vip_booth", "VIP booth (curved, with its table)"], ["armchair", "Armchair"],
  ["stool", "Bar stool"], ["rope", "VIP rope and posts"], ["plant", "Plant"],
  "-",
  ["haze", "Haze area (thicker haze here)"],
  ["projector", "Projector (throws a video or picture)"],
];
const CURVED = new Set(["bar_curve", "vip_booth", "half_table"]);
// a pro desk's hang types: [value, name, what it means]
const HANG_TYPES = [
  ["hung", "Hung", "Upside down under a bar (normal for a light on a truss)."],
  ["standing", "Standing", "On the floor or on top of a truss, its base down."],
  ["bottom_front", "Bottom front", "On its back on an upright, its head towards the audience, the display at the bottom."],
  ["top_front", "Top front", "On its back on an upright, its head towards the audience, the display at the top."],
  ["bottom_rear", "Bottom rear", "On its back, its head towards the back of the stage, the display at the bottom."],
  ["top_rear", "Top rear", "On its back, its head towards the back of the stage, the display at the top."],
  ["boom_left", "Boom left", "On its side on a boom, its head to the left as the audience sees it: at rest it points sideways."],
  ["boom_right", "Boom right", "On its side on a boom, its head to the right as the audience sees it: at rest it points sideways."],
];
export const ZONE_KINDS = [
  ["dancefloor", "Dance floor"], ["standing", "Standing"], ["seating", "Seating"], ["bar", "Bar"],
  ["vip", "VIP"], ["dj", "DJ / stage area"], ["foh", "FOH / tech"], ["backstage", "Backstage"],
  ["keepout", "Keep out (no beams)"],
];

// the engine's venue as soon as a snapshot brings it (the 3D rebuilds a
// moment later); the drawn one (an automatic room) when there is none yet
const venue = () => {
  const v = state.snap && state.snap.venue;
  return (v && v.room && v.room.width ? v : null) || (stage && stage.built && stage.built.venue) || v || {};
};
const r2 = (v) => Math.round(v * 100) / 100;

function where() {
  // new things appear in front of the stage, in the middle of the room
  const R = stage.room;
  return { x: R.cx || 0, z: Math.min(R.z1 - 1, (stage.stageFront || 0) + 2), h: R.h };
}

function defaults(kind) {
  const { x, z, h: H } = where();
  switch (kind) {
    case "truss": return { a: [x - 3, r2(H - 0.8), z], b: [x + 3, r2(H - 0.8), z] };
    case "pipe": return { a: [x - 2, r2(H - 0.3), z], b: [x + 2, r2(H - 0.3), z] };
    case "tower": case "ladder": return { a: [x, 0, z], b: [x, r2(Math.min(4, H - 0.5)), z] };
    case "stand": return { a: [x, 0, z], b: [x, 2.6, z] };
    case "pole": return { a: [x, 0, z], b: [x, r2(Math.min(3, H - 0.3)), z] };
    case "base": return { a: [x, 0, z], b: [x, 0, z] };
    case "dj_booth": return { x, z, w: 2.5, d: 0.9, h: 1.05 };
    case "bar": return { x, z, w: 6, d: 0.8, h: 1.1 };
    case "speaker": return { x, z, w: 0.7, d: 0.7, h: 1.6 };
    case "sub": return { x, z, w: 1.2, d: 0.9, h: 0.8 };
    case "pillar": return { x, z, w: 0.5, d: 0.5, h: H };
    case "screen": return { x, z: z - 1, w: 4, d: 0.12, h: 2.25, y: 1.2 };
    case "riser": return { x, z, w: 2, d: 2, h: 0.4 };
    case "table": return { x, z, w: 1.6, d: 1.6, h: 0.75 };
    case "balcony": return { x, z, w: 6, d: 2, h: 0.25, y: 3 };
    case "wall": return { x, z, w: 4, d: 0.15, h: Math.min(3, H) };
    case "mark": return { x, z: Math.max(0.5, (stage.stageFront || 2) - 1.5), w: 0.5, d: 0.5, h: 0.02, y: 0 };
    case "drape": return { x, z: z - 2, w: 8, d: 0.25, h: Math.min(6, H - 0.5), fold: 0.45, colour: "#6e7076" };
    case "panels": return { x, z: z - 2, w: 6, d: 0.1, h: 3, y: 1, tile: 0.5, gap: 0.5 };
    case "bar_curve": return { x, z: z + 3, w: 6, d: 0.8, h: 1.1, arc: 180 };
    case "high_table": return { x, z, w: 0.7, d: 0.7, h: 1.1 };
    case "half_table": return { x, z, w: 1.2, d: 0.6, h: 0.75, arc: 180 };
    case "couch": return { x, z, w: 2.2, d: 0.9, h: 0.8 };
    case "vip_booth": return { x, z, w: 2.6, d: 0.6, h: 0.95, arc: 180 };
    case "armchair": return { x, z, w: 0.9, d: 0.85, h: 0.8 };
    case "stool": return { x, z, w: 0.4, d: 0.4, h: 0.75 };
    case "rope": return { x, z, w: 5, d: 0.3, h: 1.0 };
    case "plant": return { x, z, w: 0.6, d: 0.6, h: 1.6 };
    case "haze": return { x, z, w: 4, d: 4, h: Math.min(3, H), density: 0.6 };
    // a projector at the back of the room, throwing onto the stage
    case "projector": return { x, z: r2(Math.max(z, stage.room.z1 - 2)), w: 0.5, d: 0.45, h: 0.22, y: r2(Math.min(3, H - 0.5)), rot: 180,
      content: "rig", lm: 10000, throw: 1.6, aspect: r2(16 / 9 * 1000) / 1000, tilt: 0 };
    default: return { x, z };
  }
}

async function addItem(kind, label, at) {
  // a pole is a pipe standing up: its two ends differ in height
  const item = { kind: kind === "pole" ? "pipe" : kind, name: (label || "").replace(/ - .*/, ""), ...defaults(kind) };
  if (at && item.a) {                                   // dropped there: its middle under the pointer
    const dx = at.x - (item.a[0] + item.b[0]) / 2, dz = at.z - (item.a[2] + item.b[2]) / 2;
    for (const e of [item.a, item.b]) { e[0] = r2(e[0] + dx); e[2] = r2(e[2] + dz); }
  } else if (at) Object.assign(item, at);
  const r = await run("venue_add", { item }, { toast: `${item.name || "It"} added` });
  if (r.ok && r.id) setTimeout(() => editor.select({ type: "item", id: r.id }), 250);
}

// ------------------------------------------------------------ sets
// A corner of the room in one go (app/roomsets.py): [key, name, what is in
// it, how much floor it takes]
const SETS = [
  ["vip", "VIP corner", "couches, a table, a rope", 5.2, 4.2],
  ["couch", "Couch and table", "a small VIP spot", 2.4, 2.1],
  ["bar", "Bar with stools", "a 5 m bar, six stools", 5, 1.5],
  ["dj", "DJ booth and speakers", "a riser, the booth, speakers on subs", 6.6, 2.4],
];
async function addSet(kind, at) {
  const r = await run("venue_set", { kind, ...(at || {}) }, { toast: `${SETS.find((x) => x[0] === kind)[1]} added` });
  if (r.ok && r.id) setTimeout(() => editor.select({ type: "item", id: r.id }), 250);
}

// ------------------------------------------------------------ floor plan
async function fileToImage(file) {
  if (/\.dxf$/i.test(file.name)) {
    const { dxfToPlan } = await import("./dxf.js");
    return dxfToPlan(await file.text());
  }
  if (/\.dwg$/i.test(file.name)) throw new Error("DWG can't be read here: save it as DXF from your CAD program and upload that");
  if (/\.pdf$/i.test(file.name) || file.type === "application/pdf") {
    const pdfjs = await import("/vendor/pdfjs/pdf.min.mjs");
    pdfjs.GlobalWorkerOptions.workerSrc = "/vendor/pdfjs/pdf.worker.min.mjs";
    const doc = await pdfjs.getDocument({ data: await file.arrayBuffer() }).promise;
    const page = await doc.getPage(1);
    const base = page.getViewport({ scale: 1 });
    const scale = Math.min(4, 2400 / Math.max(base.width, base.height));
    const vp = page.getViewport({ scale });
    const c = document.createElement("canvas");
    c.width = Math.round(vp.width);
    c.height = Math.round(vp.height);
    const g = c.getContext("2d");
    g.fillStyle = "#fff";
    g.fillRect(0, 0, c.width, c.height);
    await page.render({ canvasContext: g, viewport: vp }).promise;
    return { canvas: c, type: "image/png" };
  }
  const url = URL.createObjectURL(file);
  try {
    const img = await new Promise((res, rej) => {
      const i = new Image();
      i.onload = () => res(i);
      i.onerror = () => rej(new Error("that file is not an image or a PDF"));
      i.src = url;
    });
    const k = Math.min(1, 3000 / Math.max(img.width, img.height));
    const c = document.createElement("canvas");
    c.width = Math.round(img.width * k);
    c.height = Math.round(img.height * k);
    c.getContext("2d").drawImage(img, 0, 0, c.width, c.height);
    return { canvas: c, type: /png/i.test(file.type) ? "image/png" : "image/jpeg" };
  } finally {
    URL.revokeObjectURL(url);
  }
}

// ------------------------------------------------------------ room model
// A 3D model of the room from SketchUp (File → Export → 3D Model →
// COLLADA .dae), Blender, a CAD program or a scan: shown around the rig,
// sat on the floor in the middle of the room, its units guessed.
const SHELL_EXT = { glb: "glb", gltf: "gltf", obj: "obj", stl: "stl", dae: "dae" };

// A room from a photo or sketch: the picture goes to the Copilot, which
// reads its sizes and builds the walls, the stage, the bar...
const PHOTO_ASK = "Make this room from the picture: its walls, height, the stage or DJ, the bar, pillars and doors. Tell me which sizes you read and which you guessed.";
function roomFromPhoto() {
  const inp = h("input", { type: "file", accept: "image/*" });
  inp.addEventListener("change", async () => {
    const f = inp.files[0];
    if (!f) return;
    const m = await import("./copilot.js");
    const went = await m.askWithPhoto(f, PHOTO_ASK);
    if (went === "blind") {
      toast("The AI answering now can't see pictures: choose one that does in Settings → AI, or trace it: Draw → A floor plan to trace.", "bad");
    } else if (!went) {
      toast("Reading a picture needs an AI that sees (Settings → AI). Or trace it: Draw → A floor plan to trace.", "bad");
    }
  });
  inp.click();
}

function pickShellFile() {
  const inp = h("input", { type: "file", accept: ".glb,.gltf,.obj,.stl,.dae,.skp,.dwg,.fbx,.3ds" });
  inp.addEventListener("change", () => { if (inp.files[0]) uploadShell(inp.files[0]); });
  inp.click();
}

const readB64 = (file) => new Promise((ok, bad) => {
  const r = new FileReader();
  r.onload = () => ok(String(r.result));
  r.onerror = () => bad(r.error || new Error("could not read the file"));
  r.readAsDataURL(file);
});

/** Wait until the stage has the model loaded (or failed). */
async function shellReady(ms = 20000) {
  const t0 = performance.now();
  for (;;) {
    const info = stage.shellInfo();
    if (info && (info.ready || info.error)) return info;
    if (performance.now() - t0 > ms) return null;
    await new Promise((r) => setTimeout(r, 150));
  }
}

async function uploadShell(file) {
  const ext = (file.name.split(".").pop() || "").toLowerCase();
  if (ext === "skp") { toast("SketchUp: File → Export → 3D Model → COLLADA (.dae), then use that file", "bad"); return; }
  if (!SHELL_EXT[ext]) { toast("A room model is a .glb / .gltf, .obj, .stl or .dae (export it as one of those)", "bad"); return; }
  if (file.size > 20 * 1024 * 1024) { toast("Under 20 MB, please: export it with less detail, or as a .glb", "bad"); return; }
  toast("Reading the room model…");
  let res;
  try {
    res = await post("/api/console/shell", { data: await readB64(file) });
  } catch (err) {
    toast(err.message || String(err), "bad");
    return;
  }
  const r = await run("venue_shell", { id: res.id, type: res.type, name: file.name.replace(/\.[^.]+$/, ""), x: 0, y: 0, z: 0, rot: 0,
    scale: 1, upright: false, opacity: 1, show: true }, {});
  if (!r.ok) return;
  let info = await shellReady();
  if (!info || info.error) { toast("Could not show that model: " + ((info && info.error) || "it took too long"), "bad"); return; }
  // its units: a room is a few metres to a couple of hundred
  const { guessScale } = await import("/js/stage/shell.js");
  const THREE = await import("three");
  const raw = new THREE.Box3(new THREE.Vector3(), new THREE.Vector3(...info.raw));
  const scale = guessScale(raw, res.type);
  // a model much taller than it is wide was drawn Z-up (OBJ / STL often are)
  const [sx, sy, sz] = info.raw;
  // (a room is lower than it is long: "up" much longer than the depth was Z)
  const upright = (res.type === "obj" || res.type === "stl") && sy > sz * 1.5 && sy >= sx * 0.5;
  if (scale !== 1 || upright) await run("venue_shell", { scale, upright }, {});
  info = await shellReady();
  await fitShell("centre");
  toPlan();
  setTimeout(() => stage.fitRoom(), 300);
  toast(`${file.name}: ${info.size.map((v) => v.toFixed(1)).join(" × ")} m. To move or scale it: Draw → Room model…`);
  setTimeout(openShell, 400);
}

/** Move the model: "centre" sits it on the floor in the middle of the room;
 *  "room" makes the room the model's size around it instead. */
async function fitShell(how) {
  const sh = venue().shell;
  const info = stage.shellInfo();
  if (!sh || !info || !info.ready) return;
  const [x0, y0, z0] = info.min, [x1, , z1] = info.max;
  const mx = (x0 + x1) / 2, mz = (z0 + z1) / 2;
  if (how === "room") {
    const R = stage.room;
    const [w, hgt, d] = info.size;
    await run("venue_room", { width: +w.toFixed(2), depth: +d.toFixed(2), height: +hgt.toFixed(2), back: R.z0 }, { toast: true });
    const back = R.z0;
    await run("venue_shell", { x: +(sh.x + (R.cx || 0) - mx).toFixed(3), y: +(sh.y - y0).toFixed(3), z: +(sh.z + back - z0).toFixed(3) }, {});
    return;
  }
  const R = stage.room;
  const cx = (R.x0 + R.x1) / 2, cz = (R.z0 + R.z1) / 2;
  await run("venue_shell", { x: +(sh.x + cx - mx).toFixed(3), y: +(sh.y - y0).toFixed(3), z: +(sh.z + cz - mz).toFixed(3) }, {});
}

/** The room model's settings: where, turned, scale, see-through, fit. */
function openShell() {
  const sh = venue().shell;
  if (!sh) { pickShellFile(); return; }
  const set = (changes) => run("venue_shell", changes, {});
  const n = (val, key, o = {}) => num(val, (v) => set({ [key]: v }), o);
  const info = stage.shellInfo();
  const size = h("p.muted.small", info && info.ready ? `As placed: ${info.size.map((v) => v.toFixed(2)).join(" × ")} m (wide × high × deep).`
    : info && info.error ? `It could not be shown: ${info.error}` : "Loading…");
  const op = h("input", { type: "range", min: 0.1, max: 1, step: 0.05, value: sh.opacity });
  op.addEventListener("change", () => set({ opacity: +op.value }));
  const up = h("input", { type: "checkbox", checked: sh.upright });
  up.addEventListener("change", () => set({ upright: up.checked }));
  const shown = h("input", { type: "checkbox", checked: sh.show });
  shown.addEventListener("change", () => set({ show: shown.checked }));
  const close = sheet({
    title: `Room model: ${sh.name}`,
    body: h("div.vi-form",
      size,
      h("div.vi-row", field("X", n(sh.x, "x")), field("Up", n(sh.y, "y")), field("Z", n(sh.z, "z"))),
      h("div.vi-row", field("Rotate°", n(sh.rot, "rot", { step: 15 })), field("Scale", n(sh.scale, "scale", { step: 0.01, min: 0.00001 }))),
      h("p.muted.small", "Scale: 1 if it was drawn in metres, 0.001 in millimetres, 0.01 in centimetres, 0.0254 in inches."),
      field("Stand it up", up), h("p.muted.small", "Tick it if the model lies on its back (drawn with Z as up)."),
      field("See-through", op), field("Show it", shown),
      h("div.row-btns",
        h("button.btn.small", { onclick: async () => { await fitShell("centre"); close(); openShell(); } }, "Centre it on the floor"),
        h("button.btn.small", { title: "The room's width, depth and height become the model's", onclick: async () => { await fitShell("room"); close(); openShell(); } }, "Make the room its size"),
        h("button.btn.small", { onclick: () => { close(); pickShellFile(); } }, "Another file…"),
        h("button.btn.small.danger", { onclick: async () => { await run("venue_shell", { remove: true }, { toast: true }); close(); } }, "Remove"))),
    foot: [h("span.grow"), h("button.btn.primary", { onclick: () => close() }, "Done")],
  });
}

async function uploadPlan(file) {
  toast("Reading the floor plan…");
  let got;
  try {
    got = await fileToImage(file);
  } catch (err) {
    toast("Could not read that file: " + (err.message || err), "bad");
    return;
  }
  const data = got.canvas.toDataURL(got.type, 0.9);
  let res;
  try {
    res = await post("/api/console/underlay", { data });
  } catch (err) {
    toast(err.message || String(err), "bad");
    return;
  }
  const R = stage.room;
  const width = got.metres || R.w || 20;
  const cx = R.cx || 0, cz = (R.z0 + R.z1) / 2;
  await run("venue_underlay", {
    id: res.id, x: cx, z: cz, width,
    aspect: got.canvas.width / got.canvas.height, opacity: 0.65, show: true, rot: 0,
  });
  toPlan();
  if (got.metres) {
    // a CAD plan is at its real size already: no scale step
    if (got.outline) {
      const yes = await confirmBox("Walls from the drawing", `The drawing has a closed outline (${got.outline.length} corners). Make it the room's walls?`, { ok: "Use it" });
      if (yes) {
        await run("venue_room", { outline: got.outline.map(([x, z]) => [r2(x + cx), r2(z + cz)]), height: (venue().room || {}).height || 5 }, { toast: "Walls from the drawing" });
        return;
      }
    }
    toast("CAD plan placed at its real size. Trace the walls over it.", "ok", 6000);
    setTimeout(() => drawRoom(), 600);
    return;
  }
  toast("Floor plan placed. Now set its scale: click two points whose real distance you know.", "ok", 6000);
  setTimeout(() => startMeasure(), 700);
}

function startMeasure() {
  if (!venue().underlay) { toast("Upload a floor plan first", "bad"); return; }
  hint("Set the scale: click the first point on the plan, then the second (Esc cancels).");
  editor.startDraw("measure");
}

async function onMeasure(len, pts) {
  hint(null);
  if (len < 0.05) return;
  const real = await promptBox("Floor plan scale", `You measured ${len.toFixed(2)} m on the plan. What is the real distance between those points, in metres?`, "");
  const m = parseFloat(String(real || "").replace(",", "."));
  if (!(m > 0)) return;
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
async function onDrawn(kind, pts, opts) {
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
      hint(`Pillars: click where each one stands (${n} so far); Enter or Esc when done.`);
      return;
    }
    if (r.ok && r.id) setTimeout(() => editor.select({ type: "item", id: r.id }), 250);
  } else if (kind === "zone" && opts.kind === "ceiling") {
    const roomH = (venue().room || {}).height || stage.room.h || 5;
    const got = await promptBox("Ceiling here", `How high is the ceiling over this part, in metres? (The room's is ${roomH} m.)`, String(Math.max(2.4, r2(roomH - 1.5))), { ok: "Set" });
    const hgt = parseFloat(String(got || "").replace(",", "."));
    if (!(hgt > 0)) return;
    await run("venue_ceiling", { points: pts, height: hgt }, { toast: true });
  } else if (kind === "zone") {
    const r = await run("venue_add", { item: { kind: opts.kind, name: opts.label || "", points: pts } }, { toast: true });
    if (r.ok && r.id) setTimeout(() => editor.select({ type: "item", id: r.id }), 250);
  }
}

/** Drawing happens on the plan: the flat Top view, the whole room in it. */
function toPlan() {
  if (stage.proj !== "top") stage.setProjection("top");
}

// What to do next, over the foot of the plan; `tool` is lit in the panel.
let drawing = "";
function hint(text, tool = "") {
  const box = $("#draw-hint");
  drawing = text ? tool : "";
  document.querySelectorAll("#arr-tab .arr-tool").forEach((b) => b.classList.toggle("on", !!drawing && b.dataset.tool === drawing));
  box.hidden = !text;
  delete box.dataset.base;              // the live length is added to THIS text
  if (text) box.textContent = text;
}

function drawRoom(radius = 0) {
  toPlan();
  const how = radius > 0 ? "round" : "walls";
  hint("Draw the walls: click each corner; click the first corner (or Enter) to close. Square and 45° walls on a 10 cm grid (Shift: any angle); type a length + Enter for an exact wall; R rounds the corners from here on (type a radius); Backspace undoes a corner.", how);
  editor.startDraw("outline", radius > 0 ? { radius } : {});
}

/** From the room dialog: draw the walls / upload a plan, in Arrange. */
export function startDrawRoom() {
  if (!arranging) setArranging(true);
  drawRoom();
}

export function startPlanUpload() {
  if (!arranging) setArranging(true);
  $("#plan-file").click();
}

const DRAFT_HINT = {
  door: "Draw a door: click where it starts on a wall, then where it ends (it goes in the nearest wall). Esc cancels.",
  balcony: "Draw a balcony: click one corner, then the opposite corner. Its deck goes high enough to walk under. Esc cancels.",
  pillar: "Pillars: click where each one stands; Enter or Esc when done.",
};

function drawDraft(kind) {
  toPlan();
  hint(DRAFT_HINT[kind], kind);
  editor.startDraw(kind);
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
  hint(`Draw the ${kind} (${y} m up): click where it starts, then where it ends (square unless Shift; type a length + Enter). Esc cancels.`, kind);
  editor.startDraw(kind, { y });
}

function drawMeasure() {
  toPlan();
  hint("Measure: click one end, then the other (Shift: square). Esc cancels.", "dim");
  editor.startDraw("dim");
}

function drawCeiling() {
  toPlan();
  hint("Draw the part of the room with a ceiling of its own (under a mezzanine, over the dance floor): click its corners, then the first one again (or Enter).", "ceiling");
  editor.startDraw("zone", { kind: "ceiling", label: "Ceiling area" });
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

function drawZone(kind, label) {
  toPlan();
  stage.setOptions({ zones: true });
  hint(`Draw the ${label.toLowerCase()}: click its corners, then click the first one again (or press Enter).`, `zone-${kind}`);
  editor.startDraw("zone", { kind, label });
}

// ------------------------------------------------------------ inspector
function num(value, onchange, opts = {}) {
  const el = h("input.num", { type: "number", step: opts.step || 0.05, value: value ?? "", min: opts.min, max: opts.max });
  el.addEventListener("change", () => { if (el.value !== "") onchange(+el.value); });
  return el;
}

function field(label, ...ctl) {
  return h("label.vi-field", h("span", label), ...ctl);
}

function rigOptions(current) {
  const s = h("select.select.small");
  s.append(h("option", { value: "" }, "Free-standing"));
  for (const r of venue().rigging || []) {
    s.append(h("option", { value: r.id }, (r.name || r.kind) + " · " + r.kind));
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

function renderMulti(ids) {
  const box = $("#venue-inspector");
  if (!arranging || !ids.length) { itemPicked(false); return; }
  const v = venue();
  const names = ids.map((id) => {
    const it = [...(v.rigging || []), ...(v.objects || [])].find((x) => x.id === id);
    return it ? it.name || it.kind : id;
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

function renderInspector(sel) {
  const box = $("#venue-inspector");
  if (!arranging || !sel) { shown = ""; itemPicked(false); return; }
  const body = [];
  const del = (id, what) => h("button.btn.small.danger", {
    onclick: async () => { await run("venue_remove", { id }, { toast: true }); editor.select(null); },
  }, "Delete " + what);
  const s = sel.type === "vertex" ? sel.parent : sel;
  if (s.type === "light") {
    const hd = headOf(s.head);
    if (!hd) { gone(); return; }
    const moving = hd.body && hd.body.moving;
    const mount = hd.mount || {};
    const rigSel = rigOptions(mount.rig);
    rigSel.addEventListener("change", () => run("set_place", rigSel.value
      ? { head: s.head, rig: rigSel.value } : { head: s.head, rig: "", y: hd.y }, { silentError: false }));
    const along = h("input", { type: "range", min: 0, max: 1, step: 0.01, value: mount.t ?? 0.5, disabled: !mount.rig });
    along.addEventListener("change", () => run("set_place", { head: s.head, rig: mount.rig, t: +along.value }));
    const stance = h("div.seg.small",
      ...["hang", "stand"].map((k) => h("button" + ((hd.stance || (hd.kind === "truss" ? "hang" : "stand")) === k ? ".on" : ""), {
        onclick: () => run("set_place", { head: s.head, stance: k, ...(mount.rig ? { rig: mount.rig, t: mount.t } : {}) }),
      }, k === "hang" ? "Hang" : "Stand")));
    // how it is mounted, as on a pro desk (the aim and the 3D turn it so)
    const cur = hd.hang || ((hd.stance || (hd.kind === "truss" ? "hang" : "stand")) === "hang" ? "hung" : "standing");
    const hangSel = h("select.select", { title: "How the light is mounted: which way its base faces" },
      ...HANG_TYPES.map(([k, l]) => h("option", { value: k, selected: k === cur }, l)));
    hangSel.addEventListener("change", () => run("set_place", { head: s.head, hang: hangSel.value, ...(mount.rig ? { rig: mount.rig, t: mount.t } : {}) }));
    const hangHint = h("p.muted.small", (HANG_TYPES.find((x) => x[0] === cur) || [])[2] || "");
    body.push(h("div.vi-title", `#${hd.head_no} ${hd.name || hd.model}`),
      h("div.vi-sub", (hd.body && hd.body.label) || hd.model),
      h("div.vi-row", field("X", num(hd.x, (v) => run("set_place", { head: s.head, x: v }))),
        field("Y", num(hd.y, (v) => run("set_place", { head: s.head, y: v }), { min: 0 })),
        field("Z", num(hd.z, (v) => run("set_place", { head: s.head, z: v })))),
      field("On", rigSel),
      field("Along", along),
      field("Mount", stance),
      field("Hang", hangSel), hangHint);
    if (!moving) {
      const rot = hd.rot || null;
      body.push(h("div.vi-row",
        field("Aim yaw°", num(rot ? rot[0] : "", (v) => run("set_place", { head: s.head, rot: [v, rot ? rot[1] : -45] }), { step: 5 })),
        field("Tilt°", num(rot ? rot[1] : "", (v) => run("set_place", { head: s.head, rot: [rot ? rot[0] : 180, v] }), { step: 5 })),
        h("button.btn.small.ghost", { title: "Let the visualiser aim it at the stage", onclick: () => run("set_place", { head: s.head, rot: "auto" }) }, "Auto")));
      body.push(h("p.muted.small", "Rotate to aim it with the gizmo."));
    }
    const sel = (state.snap && state.snap.selected) || [];
    body.push(h("div.row-btns",
      h("button.btn.small", { onclick: () => run("set_place", { head: s.head, x: hd.x, y: hd.y, z: hd.z, snap: true }, { toast: true }) }, "Snap to nearest rig"),
      mount.rig && sel.length > 1 ? h("button.btn.small", {
        onclick: () => run("attach_heads", { heads: sel, rig: mount.rig }, { toast: true }),
      }, `Spread ${sel.length} selected here`) : null),
      h("div.row-btns",
        h("button.btn.small", { title: "A copy 50 cm along (a new light at the next free address)", onclick: () => run("duplicate_heads", { heads: [s.head], select: true }, { toast: true }) }, "Duplicate"),
        h("button.btn.small.ghost", { title: "Bring it into view", onclick: () => stage.frame([s.head]) }, "Frame")));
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
    body.push(h("div.vi-title", found.name || found.kind), h("div.vi-sub", `${found.kind} · ${len.toFixed(2)} m · ${riders} light${riders === 1 ? "" : "s"}`),
      field("Name", name),
      bent ? h("p.muted.small", "A piece of a curve: Turn, Length and Trim change the whole shape, so the curve stays a curve.") : null,
      bent ? null : h("div.vi-row", h("span.vi-k", "End A"), ...[0, 1, 2].map((i) => num(found.a[i], (v) => { const a = [...found.a]; a[i] = v; upd({ a }); }))),
      bent ? null : h("div.vi-row", h("span.vi-k", "End B"), ...[0, 1, 2].map((i) => num(found.b[i], (v) => { const b = [...found.b]; b[i] = v; upd({ b }); }))),
      field("Height", num(r2(midY), (v) => {
        const d = v - midY;
        upd({ a: [found.a[0], r2(found.a[1] + d), found.a[2]], b: [found.b[0], r2(found.b[1] + d), found.b[2]] });
      }, { min: 0 })),
      h("div.vi-row",
        field("Length m", num(r2(len), (v) => run("venue_rig", { id: s.id, length: v }, { toast: true }), { min: 0.2, step: 0.5 })),
        field("Centre X", num(r2((found.a[0] + found.b[0]) / 2), (v) => {
          const d = v - (found.a[0] + found.b[0]) / 2;
          upd({ a: [r2(found.a[0] + d), found.a[1], found.a[2]], b: [r2(found.b[0] + d), found.b[1], found.b[2]] });
        })),
        field("Centre Z", num(r2((found.a[2] + found.b[2]) / 2), (v) => {
          const d = v - (found.a[2] + found.b[2]) / 2;
          upd({ a: [found.a[0], found.a[1], r2(found.a[2] + d)], b: [found.b[0], found.b[1], r2(found.b[2] + d)] });
        }))),
      h("div.row-btns",
        h("button.btn.small", { title: "Turn it a quarter turn about its middle", onclick: () => run("venue_rig", { id: s.id, turn: 90 }, { toast: true }) }, "Turn 90°"),
        h("button.btn.small", { title: "Turn it 45° about its middle", onclick: () => run("venue_rig", { id: s.id, turn: 45 }, { toast: true }) }, "Turn 45°"),
        bent ? null : Math.abs(found.a[1] - found.b[1]) > Math.max(Math.abs(found.a[0] - found.b[0]), Math.abs(found.a[2] - found.b[2]))
          ? h("button.btn.small", { onclick: () => run("venue_rig", { id: s.id, orient: "horizontal" }, { toast: true }) }, "Lay it flat")
          : h("button.btn.small", { title: "Stand it up as a pole / tower on the floor", onclick: () => run("venue_rig", { id: s.id, orient: "vertical" }, { toast: true }) }, "Stand it up"),
        h("button.btn.small", { title: "Hang it just under the ceiling", onclick: () => run("venue_rig", { id: s.id, ceiling: true }, { toast: true }) }, "Hang from ceiling"),
        h("button.btn.small", { title: "Hang it (and the rest of its shape) with its underside at this height", onclick: async () => {
          const v = await promptBox("Trim height", "Height of its underside (m)", String(r2(Math.min(found.a[1], found.b[1]) - (found.size || 0.3) / 2)), { ok: "Trim" });
          if (v !== null && v !== "") run("rig_trim", { id: s.id, trim: +v }, { toast: true });
        } }, "Trim…"),
        h("button.btn.small.ghost", { title: "Loads and pick-up points for every piece", onclick: () => import("./rigdialog.js").then((m) => m.openRigReport()) }, "Report"),
        h("button.btn.small.ghost", { title: "Bring it into view", onclick: () => editor && editor.frameRigById(s.id) }, "Frame")),
      h("p.muted.small", found.bend
        ? "Drag the arrows to move the whole curve, or press Rotate and drag the ring to turn it. Shift+click other rigging to line them up."
        : "Drag the arrows to move it (it stays inside the room and snaps up to the ceiling), the yellow ends to change its length and angle, or press Rotate and drag the ring to turn it. Shift+click other rigging to line them up."),
      h("div.row-btns",
        sel.length ? h("button.btn.small", { onclick: () => run("attach_heads", { heads: sel, rig: s.id }, { toast: true }) }, `Put ${sel.length} selected light${sel.length === 1 ? "" : "s"} on it`) : null,
        copiesBtn(s.id, found.kind, Math.abs(found.a[0] - found.b[0]) >= Math.abs(found.a[2] - found.b[2]) ? "z" : "x"),
        dupBtn(s.id, Math.abs(found.a[0] - found.b[0]) >= Math.abs(found.a[2] - found.b[2]) ? "z" : "x"),
        podBtn(s.id, found),
        del(s.id, found.kind)));
  } else if (s.type === "object") {
    const o = (venue().objects || []).find((x) => x.id === s.id);
    if (!o) { gone(); return; }
    const mates = s.alone ? [] : editor.setOf(s.id);
    if (mates.length) { box.replaceChildren(...setBody(s, mates)); itemPicked(true); return; }
    const upd = (changes) => run("venue_update", { id: s.id, changes }).then((r) => { askTurned(r); return r; });
    const name = h("input", { type: "text", value: o.name || "", placeholder: o.kind });
    name.addEventListener("change", () => upd({ name: name.value }));
    body.push(h("div.vi-title", o.name || o.kind.replace("_", " ")),
      h("div.vi-sub", `${o.kind.replace("_", " ")} · ${o.w} × ${o.d} m, ${o.h} m high`),
      field("Name", name),
      h("div.vi-row", field("X", num(o.x, (v) => upd({ x: v }))), field("Z", num(o.z, (v) => upd({ z: v }))), field("Up", num(o.y, (v) => upd({ y: v }), { min: 0 }))),
      h("div.vi-row", field("W", num(o.w, (v) => upd({ w: v }), { min: 0.05 })), field("D", num(o.d, (v) => upd({ d: v }), { min: 0.05 })), field("H", num(o.h, (v) => upd({ h: v }), { min: 0.01 }))),
      field("Rotate°", num(o.rot, (v) => upd({ rot: v }), { step: 15 })),
      CURVED.has(o.kind) ? field("Curve°", num(o.arc || 180, (v) => upd({ arc: v }), { min: 60, max: 300, step: 15 })) : null,
      o.kind === "haze" ? field("Thicker", (() => {
        const r = h("input", { type: "range", min: 0.05, max: 1, step: 0.05, value: o.density ?? 0.6,
          title: "How much thicker the haze is in here than in the rest of the room (the beams show it)" });
        r.addEventListener("change", () => upd({ density: +r.value }));
        return r;
      })()) : null,
      o.kind === "haze" ? h("p.muted.small", "Nothing solid: the beams show the thicker haze in here. Its box shows only while arranging.") : null,
      o.kind === "screen" || o.kind === "panels" || o.kind === "mark" || o.kind === "haze" ? null : field("Colour", (() => {
        const c = h("input", { type: "color", value: o.colour || "#4a2a55", title: "Its colour (a couch's fabric, a bar's wood)" });
        c.addEventListener("change", () => upd({ colour: c.value }));
        return c;
      })()),
      CURVED.has(o.kind) ? h("p.muted.small", "W is across its straight side; D how deep the counter or seat is.") : null,
      o.kind === "screen" || o.kind === "projector" ? screenContent(o, upd) : null,
      o.kind === "projector" ? projectorFields(o, upd) : null,
      h("p.muted.small", "Shift+click other objects or rigging to line them up."),
      h("div.row-btns", copiesBtn(s.id, o.kind.replace("_", " "), "x"),
        h("button.btn.small", { title: "A copy 1 m across", onclick: async () => {
          const r = await run("venue_duplicate", { id: s.id, dx: 1, dz: 0 }, { toast: true });
          if (r.ok && r.id) setTimeout(() => editor.select({ type: "item", id: r.id }), 250);
        } }, "Duplicate"),
        del(s.id, o.kind === "mark" ? "mark" : "object")));
  } else if (s.type === "zone") {
    const z = (venue().zones || []).find((x) => x.id === s.id);
    if (!z) { gone(); return; }
    const upd = (changes) => run("venue_update", { id: s.id, changes }).then((r) => { askTurned(r); return r; });
    const kind = h("select.select.small", ...ZONE_KINDS.map(([k, l]) => h("option", { value: k }, l)));
    kind.value = z.kind;
    kind.addEventListener("change", () => upd({ kind: kind.value }));
    const name = h("input", { type: "text", value: z.name || "", placeholder: "name" });
    name.addEventListener("change", () => upd({ name: name.value }));
    const dens = h("input", { type: "range", min: 0, max: 1, step: 0.05, value: z.density >= 0 ? z.density : 0.5 });
    dens.addEventListener("change", () => upd({ density: +dens.value }));
    const area = Math.abs(z.points.reduce((a, p, i) => { const q = z.points[(i + 1) % z.points.length]; return a + p[0] * q[1] - q[0] * p[1]; }, 0)) / 2;
    body.push(h("div.vi-title", z.name || z.kind), h("div.vi-sub", `${z.kind} zone · ${area.toFixed(1)} m²`), field("Name", name), field("Kind", kind), field("Crowd", dens),
      h("p.muted.small", "Drag the yellow corners to reshape it."),
      h("div.row-btns", del(s.id, "zone")));
  } else if (s.type === "stage") {
    const st = venue().stage;
    if (!st) { gone(); return; }
    const upd = (changes) => run("venue_stage", changes);
    body.push(h("div.vi-title", "Stage"), h("div.vi-sub", `${st.width} × ${st.depth} m, ${st.height} m high`),
      h("div.vi-row", field("X", num(st.x, (v) => upd({ x: v }))), field("Back Z", num(st.z, (v) => upd({ z: v })))),
      h("div.vi-row", field("W", num(st.width, (v) => upd({ width: v }), { min: 0.5 })), field("D", num(st.depth, (v) => upd({ depth: v }), { min: 0.5 })), field("H", num(st.height, (v) => upd({ height: v }), { min: 0 }))),
      h("div.row-btns", h("button.btn.small.danger", { onclick: () => { run("venue_stage", { remove: true }, { toast: true }); editor.select(null); } }, "Remove stage")));
  } else if (s.type === "underlay") {
    const u = venue().underlay;
    if (!u) { gone(); return; }
    const op = h("input", { type: "range", min: 0.1, max: 1, step: 0.05, value: u.opacity });
    op.addEventListener("change", () => run("venue_underlay", { opacity: +op.value }));
    body.push(h("div.vi-title", "Floor plan"),
      h("div.vi-sub", `${u.width} m wide`),
      field("Opacity", op),
      h("div.vi-row", field("Width m", num(u.width, (v) => run("venue_underlay", { width: v }), { min: 0.5, step: 0.5 })),
        field("Rotate°", num(u.rot, (v) => run("venue_underlay", { rot: v }), { step: 1 }))),
      h("div.row-btns",
        h("button.btn.small", { onclick: startMeasure }, "Set scale…"),
        h("button.btn.small", { onclick: () => drawRoom() }, "Trace room"),
        h("button.btn.small.danger", { onclick: () => { run("venue_underlay", { remove: true }); editor.select(null); } }, "Remove")));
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

// A projector: how bright, how wide it throws (the distance over the
// picture's width), the picture's shape, and how far it tips up or down.
// It points the way Rotate turns it; what it shows is chosen above.
const ASPECTS = [[16 / 9, "16:9 (HD video)"], [16 / 10, "16:10"], [4 / 3, "4:3"], [21 / 9, "21:9 (wide)"], [1, "Square"]];
function projectorFields(o, upd) {
  const shape = h("select.select.small", { "aria-label": "Picture shape" },
    ...ASPECTS.map(([a, label]) => h("option", { value: String(a) }, label)));
  const near = ASPECTS.reduce((b, x) => (Math.abs(x[0] - (o.aspect || 16 / 9)) < Math.abs(b[0] - (o.aspect || 16 / 9)) ? x : b), ASPECTS[0]);
  shape.value = String(near[0]);
  shape.addEventListener("change", () => upd({ aspect: +shape.value }));
  const dist = 6, wide = r2(dist / (o.throw || 1.6));
  return h("div",
    h("div.vi-row",
      field("Lumens", num(o.lm || 10000, (v) => upd({ lm: v }), { min: 300, max: 60000, step: 500 })),
      field("Throw", num(o.throw || 1.6, (v) => upd({ throw: v }), { min: 0.3, max: 8, step: 0.1 })),
      field("Tilt°", num(o.tilt || 0, (v) => upd({ tilt: v }), { min: -89, max: 89, step: 5 }))),
    field("Picture", shape),
    h("p.muted.small", `Throw: the distance over the picture's width (${o.throw || 1.6}: ${wide} m wide from ${dist} m). `
      + "It throws the way Rotate points it, Tilt tips it up (+) or down (-). Its picture lands on whatever is in front of it, "
      + "with the shadows of what stands in the way, and shows in haze."));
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
  const sel = h("select.select.small",
    h("option", { value: "rig" }, "The lights (live mirror)"),
    h("option", { value: "file" }, "A clip or picture from this computer…"),
    h("option", { value: "clip" }, "A video clip by link…"),
    h("option", { value: "image" }, "A picture by link…"),
    hasExtra("video") ? h("option", { value: "ndi" }, "Live video from the network (NDI)…") : null, h("option", { value: "off" }, "Nothing (off)"));
  const uploaded = /^(clip|image):upload:/.test(c);
  const back = () => uploaded ? "file" : c.split(":")[0];
  sel.value = uploaded ? "file" : c.startsWith("clip:") ? "clip" : c.startsWith("image:") ? "image" : c.startsWith("ndi:") ? "ndi" : c;
  const file = h("input", { type: "file", accept: "video/mp4,video/webm,video/quicktime,image/png,image/jpeg,image/webp", hidden: true });
  file.addEventListener("change", async () => {
    const f = file.files[0];
    file.value = "";
    if (!f) { sel.value = c.split(":")[0]; return; }
    try {
      const d = await uploadScreenFile(f);
      upd({ content: `${d.kind}:upload:${d.id}` });
    } catch (e) {
      toast(e.message || String(e), "bad");
      sel.value = uploaded ? "file" : c.split(":")[0];
    }
  });
  sel.addEventListener("change", async () => {
    if (sel.value === "file") { file.click(); return; }
    if (sel.value === "ndi") {
      const name = await pickNdiSource(c.startsWith("ndi:") ? c.slice(4) : "");
      if (name) upd({ content: `ndi:${name}` }); else sel.value = back();
      return;
    }
    if (sel.value === "clip" || sel.value === "image") {
      const cur = c.startsWith(sel.value + ":") && !uploaded ? c.slice(sel.value.length + 1) : "";
      const url = await promptBox(sel.value === "clip" ? "Video clip" : "Picture", "A link to it (mp4 / webm, or png / jpg)", cur, { ok: "Show it" });
      if (url) upd({ content: `${sel.value}:${url.trim()}` }); else sel.value = uploaded ? "file" : c.split(":")[0];
    } else upd({ content: sel.value });
  });
  return h("div", field("Shows", sel), file,
    c.startsWith("ndi:") ? h("p.muted.small", `NDI: ${c.slice(4)} `, h("a", { href: "#", onclick: async (e) => {
      e.preventDefault();
      const name = await pickNdiSource(c.slice(4));
      if (name) upd({ content: `ndi:${name}` });
    } }, "Change…"), h("br"), "Shown in the desktop app's 3D, live.") : null,
    uploaded ? h("p.muted.small", (c.startsWith("clip:") ? "A clip" : "A picture") + " kept on the desk. ",
      h("a", { href: "#", onclick: (e) => { e.preventDefault(); file.click(); } }, "Change…")) : null);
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
    title: "Keep this truss and the lights on it, to drop into any venue (Add → Pods)",
    onclick: async () => {
      const name = await promptBox("Save as a pod", "Name of the pod", found.name || "Front truss pod", { ok: "Save" });
      if (name) run("pod_save", { id, name }, { toast: true });
    },
  }, "Save as pod…");
}

/** Put a saved pod in: click on the plan where its middle goes. */
async function insertPod(p) {
  toPlan();
  hint(`${p.name}: click where its middle goes. Esc cancels.`);
  const at = await new Promise((res) => stage.pickPoint(res));
  hint(null);
  if (!at) return;
  const r = await run("pod_insert", { key: p.key, x: at.x, z: at.z }, { toast: true });
  if (r.ok && r.id) setTimeout(() => editor.select({ type: "item", id: r.id }), 250);
}

/** A picked set: moved, turned, copied and taken away as one; each piece can
 *  still be picked by itself to change it. */
function setBody(s, mates) {
  const names = mates.map((o) => o.name || o.kind.replace("_", " "));
  const has = (k) => mates.some((o) => o.kind === k), kind = has("dj_booth") ? "dj" : has("rope") ? "vip" : has("couch") ? "couch" : has("bar") ? "bar" : "";
  const turn = (deg) => run("venue_set_move", { id: s.id, turn: deg });
  const act = async (name, params) => { await run(name, { id: s.id, ...params }, { toast: true }); };
  return [
    h("div.vi-title", kind ? SETS.find((x) => x[0] === kind)[1] : "A set of furniture"),
    h("div.vi-sub", `${mates.length} pieces, moved as one. Drag the arrows, or the ring to turn it.`),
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
  ];
}

function copiesBtn(id, what, axis) {
  return h("button.btn.small", {
    title: `Make copies of this ${what} in a row`,
    onclick: () => {
      const n = h("input", { type: "number", min: 2, max: 24, value: 4 });
      const gap = h("input", { type: "number", step: 0.25, value: 2 });
      const dir = h("select.select", h("option", { value: "z" }, "towards the audience (Z)"), h("option", { value: "x" }, "across (X)"));
      dir.value = axis;
      const close = sheet({
        title: `Copies of this ${what}`,
        body: h("div.form-grid", field("How many in all", n), field("Apart (m, − for the other way)", gap), field("Direction", dir)),
        foot: [h("button.btn", { onclick: () => close() }, "Cancel"),
          h("button.btn.primary", { onclick: async () => {
            const r = await run("venue_array", { id, count: +n.value || 2, step: +gap.value || 2, axis: dir.value }, { toast: true });
            if (r.ok) close();
          } }, "Make copies")],
      });
    },
  }, "Copies…");
}

// ------------------------------------------------------------ Add
// One library, searched by typing, each thing with its picture; the shapes
// of truss (the rigging library) under Shapes of truss
const ICON = {
  truss: "M2 6h20M2 12h20M2 6l4 6 4-6 4 6 4-6 4 6", pipe: "M2 9h20v2H2z", pole: "M11 2h2v20h-2z",
  tower: "M8 2v20M16 2v20M8 6l8 4-8 4 8 4", ladder: "M8 2v20M16 2v20M8 6h8M8 11h8M8 16h8", stand: "M12 4v12M6 4h12M12 16l-6 6M12 16l6 6M12 16v6",
  base: "M4 18h16v2H4z", stage: "M2 10h20v6H2zM2 10l3-3h14l3 3", dj_booth: "M3 9h18v9H3zM6 6h4v3H6zM14 6h4v3h-4z",
  bar: "M2 10h20v3H2zM4 13v7M20 13v7", bar_curve: "M3 18a9 9 0 0 1 18 0", speaker: "M7 3h10v18H7zM12 8a2 2 0 1 0 .01 0M12 15a3 3 0 1 0 .01 0",
  sub: "M5 8h14v12H5zM12 14a3 3 0 1 0 .01 0", pillar: "M9 2h6v20H9z", screen: "M2 4h20v12H2zM10 16h4v4h-4z", riser: "M3 14h18v6H3z",
  table: "M4 10h16M6 10v8M18 10v8", high_table: "M7 6h10M12 6v14M8 20h8", half_table: "M4 14a8 8 0 0 1 16 0z", couch: "M3 10h18v8H3zM3 10V7h18v3",
  vip_booth: "M4 18a8 8 0 0 1 16 0M9 16h6", armchair: "M6 10h12v8H6zM4 10v8M20 10v8", stool: "M8 6h8M12 6v14M9 20h6", rope: "M4 8v12M20 8v12M4 10q8 6 16 0",
  plant: "M12 22v-8M12 14c-4 0-6-4-6-8 4 0 6 4 6 8zM12 14c4 0 6-4 6-8-4 0-6 4-6 8z", balcony: "M2 8h20v3H2zM4 11v9M20 11v9", wall: "M2 6h20v12H2z",
  mark: "M12 4l2 6h6l-5 4 2 6-5-4-5 4 2-6-5-4h6z", drape: "M3 3v18M7 3v18M11 3v18M15 3v18M19 3v18", panels: "M3 3h8v8H3zM13 3h8v8h-8zM3 13h8v8H3zM13 13h8v8h-8z",
  haze: "M3 12q3-3 6 0t6 0 6 0M3 17q3-3 6 0t6 0 6 0", projector: "M3 9h10v6H3zM13 12l8-5v10z", arc: "M3 18a9 9 0 0 1 18 0", library: "M4 4h6v16H4zM14 4h6v16h-6z",
  ring: "M12 4a8 8 0 1 0 .01 0M12 7a5 5 0 1 0 .01 0", spiral: "M12 12a2 2 0 0 1 4 0 4.5 4.5 0 0 1-9 0 6.5 6.5 0 0 1 13 0 8.5 8.5 0 0 1-14 6",
  scurve: "M4 19c10 0 4-14 16-14", point: "M12 2l3 9H9zM12 11v11",
};
function icon(kind) {
  return h("span.lib-ic", { "aria-hidden": "true", html: `<svg viewBox="0 0 24 24"><path d="${ICON[kind] || ICON.wall}"/></svg>` });
}

/** A tile of the library that can also be dragged into the room: its size
 *  shows on the floor under the pointer, and it is put where it is let go.
 *  (Pointer events, so a finger or a pen drags too.) */
function dragIn(el, it) {
  if (!it.size) return el;
  let dragged = false;
  el.addEventListener("click", (e) => { if (dragged) e.stopImmediatePropagation(); }, true);
  el.addEventListener("pointerdown", (ev) => {
    if (ev.button !== 0 || el.disabled) return;
    const dom = stage.renderer.domElement, from = [ev.clientX, ev.clientY];
    let tag = null, at = null;
    const move = (e) => {
      if (!tag) {
        if (Math.hypot(e.clientX - from[0], e.clientY - from[1]) < 8) return;
        // a finger going up or down scrolls the list; sideways takes the thing out
        if (e.pointerType === "touch" && Math.abs(e.clientY - from[1]) > Math.abs(e.clientX - from[0])) return stop();
        tag = h("div.lib-drag", (el.querySelector("b") || el.querySelector("span:last-child")).textContent);
        document.body.append(tag);
      }
      e.preventDefault();
      tag.style.left = `${e.clientX + 14}px`;
      tag.style.top = `${e.clientY + 14}px`;
      at = editor.showDrop(document.elementFromPoint(e.clientX, e.clientY) === dom ? e : null, ...it.size);
      tag.classList.toggle("on", !!at);
    };
    const stop = () => {
      window.removeEventListener("pointermove", move);
      window.removeEventListener("pointerup", up);
      window.removeEventListener("pointercancel", stop);
      editor.showDrop(null);
      if (tag) tag.remove();
    };
    const up = () => {
      const put = at, moved = !!tag;
      stop();
      if (!moved) return;                              // a tap: the click does it
      dragged = true;
      setTimeout(() => { dragged = false; }, 0);         // (a click that follows letting go is not a tap)
      if (put) it.run(put);
    };
    window.addEventListener("pointermove", move);
    window.addEventListener("pointerup", up);
    window.addEventListener("pointercancel", stop);
  });
  return el;
}

let findText = "";
async function paintAdd(box) {
  const rig = RIG_ADD.map(([k, l, hint]) => ({ k, l, hint, run: (at) => addItem(k, l, at), size: [defaults(k).b[0] - defaults(k).a[0] || 0.6, 0.4] }));
  const split = OBJECT_ADD.reduce((a, x) => { if (x === "-") a.push([]); else a[a.length - 1].push({ k: x[0], l: x[1], run: (at) => addItem(x[0], x[1], at), size: [defaults(x[0]).w || 1, defaults(x[0]).d || 1] }); return a; }, [[]]);
  const st = { k: "stage", l: "Stage deck", hint: "8 × 4 m, 60 cm high", disabled: !!venue().stage,
    run: () => run("venue_stage", { x: 0, z: 0, width: 8, depth: 4, height: 0.6 }, { toast: true }).then((r) => { if (r.ok) setTimeout(() => editor.select({ type: "stage" }), 250); }) };
  const shapes = [
    { k: "ring", l: "Circle", run: () => rigShapes("circle") },
    { k: "arc", l: "Arc", run: () => rigShapes("arc") },
    { k: "spiral", l: "Spiral", run: () => rigShapes("spiral") },
    { k: "scurve", l: "S curve", run: () => rigShapes("scurve") },
    { k: "library", l: "Corner, frame, goal post", hint: "the rigging library: real pieces, sizes and trim", run: () => rigShapes("frame") },
  ];
  const special = [...(split[2] || []), { k: "point", l: "Mark out by pointing a light…", run: () => import("./roomteach.js").then((m) => m.openRoomTeach()) }];
  let pods = [];
  const find = h("input.lib-find", { type: "search", value: findText, placeholder: "Search: truss, bar, screen…", "aria-label": "Search the library" });
  const list = h("div.arr-lib");
  const draw = () => {
    findText = find.value;
    const q = findText.trim().toLowerCase();
    const groups = [["Rigging", rig], ["Shapes of truss", shapes], ["Pods (saved trusses with their lights)", pods], ["The room", [st, ...split[0]]], ["Club furniture", split[1] || []], ["Special", special]];
    const sets = SETS.filter(([, l, d]) => !q || `${l} ${d} set`.toLowerCase().includes(q));
    const cards = !sets.length ? [] : [h("div.lib-head", "Ready-made corners"), h("div.lib-sets", ...sets.map(([k, l, d, w, dp]) => dragIn(h("button.lib-set", { type: "button", dataset: { set: k }, onclick: () => addSet(k) },
      h("img", { src: `/img/rooms/set-${k}.webp`, alt: "", loading: "lazy", draggable: false }), h("span", h("b", l), h("em", d))), { size: [w, dp], run: (at) => addSet(k, at) })))];
    list.replaceChildren(...cards, ...groups.flatMap(([name, items]) => {
      const hit = items.filter((it) => !q || (it.l + " " + (it.hint || "") + " " + it.k).toLowerCase().includes(q));
      if (!hit.length) return [];
      return [h("div.lib-head", name), h("div.lib-grid", ...hit.map((it) => dragIn(h("button.lib-tile", {
        type: "button", disabled: it.disabled, title: it.disabled ? "There is one already: click it in the room" : it.hint || it.l, onclick: () => it.run(),
      }, icon(it.k), h("span", it.l.replace(/ [-(].*/, ""))), it)))];
    }));
    if (!list.children.length) list.append(h("p.muted.small", "Nothing by that name: try another word."));
  };
  find.addEventListener("input", draw);
  find.addEventListener("keydown", (e) => {
    if (e.key === "Enter") { const first = list.querySelector(".lib-set, .lib-tile:not([disabled])"); if (first) first.click(); }
  });
  draw();
  box.replaceChildren(h("p.muted.small", "Drag a thing to where it goes, or tap it: it is put in the room, picked, ready to move."), find, list);
  const got = await run("pod_list", {}, { silentError: true });
  pods = ((got && got.pods) || []).map((p) => ({ k: p.kind === "pipe" ? "pipe" : "truss", l: p.name, hint: `pod · ${p.lights} light${p.lights === 1 ? "" : "s"}`, run: () => insertPod(p) }));
  if (pods.length && list.isConnected) draw();
}

// ------------------------------------------------------------ Draw
// Everything that is drawn on the plan, each with its own setting beside it
let cornerRadius = 1;
function paintDraw(box) {
  const u = venue().underlay;
  const tool = (id, label, hintText, fn, extra) => h("div.arr-row", h("button.arr-tool" + (drawing === id ? ".on" : ""), { type: "button", dataset: { tool: id }, onclick: fn },
    h("b", label), hintText ? h("span", hintText) : null), extra || null);
  const small = (value, unit, set, label) => {
    const el = h("input.num", { type: "number", step: 0.1, min: 0, value, "aria-label": label, title: label });
    el.addEventListener("change", () => { if (el.value !== "" && +el.value >= 0) set(+el.value); });
    return h("label.arr-num", el, h("span", unit));
  };
  const line = (label, hintText, fn, o = {}) => h("button.arr-link" + (o.danger ? ".danger" : ""), { type: "button", disabled: o.disabled, onclick: fn }, h("b", label), hintText ? h("span", hintText) : null);
  const areas = (venue().room || {}).areas || [];
  box.replaceChildren(
    h("h3", "Walls"),
    tool("walls", "Walls", "click the corners; type a length for an exact wall", () => drawRoom()),
    tool("round", "Walls with rounded corners", "the same, every corner rounded", () => drawRoom(cornerRadius || 1), small(cornerRadius, "m", (v) => { cornerRadius = v; }, "How round: the corner's radius in metres")),
    line("Round the room's corners…", "every corner, or just the ones you pick", () => roundCorners()),
    h("h3", "Truss and pipes"),
    tool("truss", "Truss", "two clicks, this high", () => drawRig("truss"), small(drawAt.truss ?? usualHeight("truss"), "m", (v) => { drawAt.truss = v; }, "How high the truss hangs, in metres")),
    tool("pipe", "Pipe / bar", "two clicks, this high", () => drawRig("pipe"), small(drawAt.pipe ?? usualHeight("pipe"), "m", (v) => { drawAt.pipe = v; }, "How high the pipe hangs, in metres")),
    h("h3", "Zones"),
    h("div.arr-chips", ...ZONE_KINDS.map(([k, l]) => h("button.chip.arr-tool" + (drawing === `zone-${k}` ? ".on" : ""), { type: "button", dataset: { tool: `zone-${k}` }, onclick: () => drawZone(k, l) }, l))),
    h("h3", "Parts of the room"),
    tool("door", "Door", "two clicks along a wall", () => drawDraft("door")),
    tool("pillar", "Pillars", "click where each one stands", () => drawDraft("pillar")),
    tool("balcony", "Balcony", "two corners", () => drawDraft("balcony")),
    tool("ceiling", "Ceiling area", "a lower or higher ceiling over part of the room", () => drawCeiling()),
    ...areas.map((ar) => line(`${ar.name} · ${ar.height} m…`, "change its height, or take it away", () => editArea(ar))),
    h("h3", "Measure"),
    tool("dim", "Measure", "two clicks: the distance stays on the plan", () => drawMeasure()),
    (stage.measures || []).length ? line("Clear measurements", "", () => {
      stage.setMeasures([]);
      try { localStorage.removeItem("haze.measures"); } catch (e) { /* private */ }
      repaint();
    }) : null,
    h("h3", "From a drawing or a picture"),
    line(u ? "Another floor plan…" : "A floor plan to trace…", "image, PDF or CAD (DXF)", () => $("#plan-file").click()),
    u ? h("div.arr-sub",
      h("button.btn.small", { type: "button", title: "Two points whose real distance you know", onclick: startMeasure }, "Set scale…"),
      h("button.btn.small", { type: "button", onclick: () => drawRoom() }, "Trace the walls"),
      h("button.btn.small", { type: "button", onclick: () => editor.select({ type: "underlay" }) }, "Move or turn it"),
      h("button.btn.small", { type: "button", onclick: () => run("venue_underlay", { show: u.show === false }).then(repaint) }, u.show === false ? "Show it" : "Hide it")) : null,
    line("Room from a photo or sketch…", "the Copilot reads it and builds the walls, stage, bar…", roomFromPhoto),
    line(venue().shell ? "Room model…" : "3D model of the room…", "SketchUp (.dae), .glb, .obj or .stl: shown around the rig", () => (venue().shell ? openShell() : pickShellFile())));
}

/** Rounded corners for the room there is: a radius, then every corner or
 *  only the ones clicked on the plan. */
async function roundCorners() {
  const pts = outlineOf(venue());
  if (!pts || pts.length < 3) { toast("Make the room first (Draw → Walls, or Room → Shape and size…)", "bad"); return; }
  const got = await promptBox("Round the corners", "How round, as the corner's radius in metres? (Drawing new walls, press R to round as you go.)", "1", { ok: "Next" });
  const r = parseFloat(String(got || "").replace(",", "."));
  if (!(r > 0)) return;
  const i = await choiceBox("Which corners?", { message: `Round them at ${r} m:`,
    buttons: ["Cancel", "Only the ones I click", "Every corner"], cancel: 0, primary: 2 });
  if (!i) return;
  const which = i === 2 ? "all" : "pick";
  const corners = sharpCorners(pts);
  const apply = (idx) => {
    const radii = pts.map((_, i) => (idx.includes(i) ? r : 0));
    return run("venue_room", { outline: fillet(pts, radii, true), height: (venue().room || {}).height || stage.room.h }, { toast: "Corners rounded" });
  };
  if (which === "all") { apply(corners); return; }
  toPlan();
  const picked = [];
  hint(`Click each corner to round (${corners.length} in the room), then Enter. Esc cancels.`);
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
    hint(`${picked.length} corner${picked.length === 1 ? "" : "s"} picked: click more, then Enter. Esc cancels.`);
    stage.pickPoint(again);
  });
  const key = (e) => {
    if (e.key !== "Enter" && e.key !== "Escape") return;
    window.removeEventListener("keydown", key, true);
    stage.pickOnce = null;
    stage.renderer.domElement.classList.remove("picking");
    hint(null);
    if (e.key === "Enter" && picked.length) apply(picked);
  };
  window.addEventListener("keydown", key, true);
}

// a shape of truss from the rigging library
const rigShapes = (shape) => import("./rigdialog.js").then((m) => m.openRigShapes(shape));

// ------------------------------------------------------------ My venues
// A venue saved on its own - room, rigging, zones, objects and (if wanted)
// the lights hung in it - to open again at the next gig there.
const venues = () => (state.snap && state.snap.venues) || [];

// what the set-up guide and venue settings open
function venueTools(btn) {
  return {
    templates: () => openRoomDialog(), walls: () => drawRoom(), room: () => openRoomDialog("shape"), plan: () => $("#plan-file").click(),
    model: () => (venue().shell ? openShell() : pickShellFile()), photo: roomFromPhoto,
    stage: () => run("venue_stage", { x: 0, z: 0, width: 8, depth: 4, height: 0.6 }, { toast: true }),
    booth: () => addItem("dj_booth", "DJ booth"), whichWay: () => openWhichWay(),
    truss: () => drawRig("truss"), pipe: () => drawRig("pipe"), add: () => showTab("add"),
    rigging: () => import("./rigdialog.js").then((m) => m.openRigShapes()),
    lights: () => { toPlan(); hint("Drag lights from the list of lights onto a truss in the plan. Drag them in the plan to move them; arrow keys nudge."); },
    check: () => openPlotCheck(stage, editor), save: saveVenue,
  };
}

// ------------------------------------------------------------ Room
// The room itself, the step-by-step set-up and the checks, and My venues
function paintRoom(box) {
  const v = venue();
  const R = v.room || {};
  const list = venues();
  const line = (label, hintText, fn, o = {}) => h("button.arr-link" + (o.danger ? ".danger" : ""), { type: "button", onclick: fn }, h("b", label), hintText ? h("span", hintText) : null);
  const n = (k) => (v[k] || []).length;
  const tools = (e) => venueTools(e.currentTarget);
  const size = stage.room ? `${r2(stage.room.w)} × ${r2(stage.room.d)} m, ${r2(R.height || stage.room.h)} m high` : "";
  box.replaceChildren(
    h("div.arr-room", h("b", v.name || "This room"), h("span", size),
      h("span", `${n("rigging")} rigging · ${n("objects")} object${n("objects") === 1 ? "" : "s"} · ${n("zones")} zone${n("zones") === 1 ? "" : "s"} · ${((state.snap && state.snap.patch) || []).length} lights`)),
    h("h3", "The room"),
    line("Choose a room…", "ten ready-made rooms, picked by picture", () => openRoomDialog()),
    line("Shape and size…", "type its sizes, describe it in words, draw it or trace a plan", () => openRoomDialog("shape")),
    line("Name, floor, walls and sky…", "how it looks", (e) => openVenueSettings(tools(e))),
    line("Which way round…", "where the DJ is: the floor's DJ / back / left / right follow it", () => openWhichWay()),
    h("h3", "Set up and check"),
    line("Set up step by step…", "room, stage, rigging, lights, check", (e) => openSetup(tools(e))),
    line("Check the plot…", "lights outside the room or not hung, low trusses, lights into walls", () => openPlotCheck(stage, editor)),
    line("Rigging report…", "loads, pick-up points, a parts list", () => import("./rigdialog.js").then((m) => m.openRigReport())),
    h("h3", "My venues"),
    ...list.map((x) => h("div.arr-venue",
      h("button.arr-link", { type: "button", title: `Open ${x.name}`, onclick: () => openVenue(x) }, h("b", x.name),
        h("span", venueSays(x))),
      h("button.icon-x", { type: "button", title: `Delete ${x.name}`, "aria-label": `Delete ${x.name}`, onclick: async () => {
        if (await confirmBox("Delete venue", `Delete the saved venue “${x.name}”? The show you have open is not changed.`, { ok: "Delete", danger: true })) {
          run("venue_delete", { name: x.name }, { toast: true });
        }
      } }, "×"))),
    h("div.row-btns", h("button.btn.small", { type: "button", title: "The room, rigging, zones and, if you want, the lights", onclick: saveVenue }, "Save this venue…")),
    h("h3", "Start again"),
    line("Clear the venue to start again…", "the stage, trusses, objects and zones go; the lights stay", resetVenue, { danger: true }));
}

// Clear the venue to design it again (an old show's room, say): the
// walls can stay or go; the lights stay where they hang.  One Ctrl+Z.
export async function resetVenue() {
  const v = venue();
  const n = (v.rigging || []).length + (v.objects || []).length + (v.zones || []).length + (v.stage ? 1 : 0);
  const i = await choiceBox("Clear the venue", {
    message: `Take everything out of the room to design it again: ${n} thing${n === 1 ? "" : "s"} - the stage, trusses, poles, furniture and zones.`,
    detail: "Your lights stay where they are (unhooked from the trusses that go), and the show, cues and buttons are not touched. Undo brings it all back.",
    buttons: ["Cancel", "Clear the room too", "Clear, keep the walls"], primary: 2, cancel: 0, danger: 1, focus: 0,
  });
  if (i === 1 || i === 2) run("venue_reset", { keep_room: i === 2 }, { toast: true });
}

// Which way round: after the room is modelled, say where the DJ is - a
// side of the plan, or a tap where the DJ stands - and the desk turns
// everything that goes by it: the floor's DJ / back / left / right, the
// Position tab's map and spots, "left" and "right" in Match the real room.
export function openWhichWay() {
  const v = venue();
  const pts = outlineOf(v.room ? v : { room: { width: 16, depth: 20, back: -1 } });
  const xs = pts.map((p) => p[0]), zs = pts.map((p) => p[1]);
  const x0 = Math.min(...xs), x1 = Math.max(...xs), z0 = Math.min(...zs), z1 = Math.max(...zs);
  const W = x1 - x0, D = z1 - z0, pad = Math.max(W, D) * 0.08;
  const NS = "http://www.w3.org/2000/svg";
  const el = (t, a = {}) => { const e = document.createElementNS(NS, t); for (const [k, val] of Object.entries(a)) e.setAttribute(k, val); return e; };
  const svg = el("svg", { viewBox: `${x0 - pad} ${z0 - pad} ${W + pad * 2} ${D + pad * 2}`, class: "ww-plan" });
  const or = () => (state.snap && state.snap.venue_orient) || null;
  let mode = "booth";
  const draw = () => {
    const o = or();
    svg.replaceChildren(el("polygon", { points: pts.map((p) => p.join(",")).join(" "), class: "ww-room" }));
    for (const z of v.zones || []) if (z.points && z.points.length > 2) {
      svg.append(el("polygon", { points: z.points.map((p) => p.join(",")).join(" "), class: "ww-zone" }));
      const [cx, cz] = [z.points.reduce((a, p) => a + p[0], 0) / z.points.length, z.points.reduce((a, p) => a + p[1], 0) / z.points.length];
      const t = el("text", { x: cx, y: cz, class: "ww-zt", "font-size": Math.max(W, D) / 30 });
      t.textContent = z.name || z.kind;
      svg.append(t);
    }
    if (o) {
      const [bx, , bz] = o.booth, f = (o.front * Math.PI) / 180, L = Math.max(W, D) / 6;
      svg.append(el("line", { x1: bx, y1: bz, x2: bx + Math.sin(f) * L, y2: bz + Math.cos(f) * L, class: "ww-face", "stroke-width": Math.max(W, D) / 120 }),
        el("circle", { cx: bx, cy: bz, r: Math.max(W, D) / 40, class: "ww-dj" }));
      const t = el("text", { x: bx, y: bz - Math.max(W, D) / 25, class: "ww-djt", "font-size": Math.max(W, D) / 26 });
      t.textContent = "DJ";
      svg.append(t);
    }
  };
  const at = (ev) => { const m = svg.getScreenCTM().inverse(); const p = new DOMPoint(ev.clientX, ev.clientY).matrixTransform(m); return [+p.x.toFixed(2), +p.y.toFixed(2)]; };
  svg.addEventListener("click", async (ev) => {
    const [x, z] = at(ev);
    if (mode === "booth") await run("venue_orient", { booth: [x, z], front: "centre" }, { toast: true });
    else {
      const o = or();
      if (o) await run("venue_orient", { front: (Math.atan2(x - o.booth[0], z - o.booth[2]) * 180 / Math.PI + 360) % 360 }, { toast: true });
    }
    draw();
  });
  // a side of the plan: the DJ at the middle of that wall, facing the room
  const side = async (k) => {
    const cx = (x0 + x1) / 2, cz = (z0 + z1) / 2;
    const b = { top: [cx, z0 + D * 0.08], bottom: [cx, z1 - D * 0.08], left: [x0 + W * 0.08, cz], right: [x1 - W * 0.08, cz] }[k];
    await run("venue_orient", { booth: b, front: "centre" }, { toast: true });
    draw();
  };
  const modeRow = h("div.chip-row", ...[["booth", "Tap where the DJ stands"], ["front", "Tap the way the DJ faces"]].map(([k, l]) =>
    h("button.chip" + (mode === k ? ".on" : ""), { onclick: (e) => { mode = k; for (const c of e.currentTarget.parentNode.children) c.classList.toggle("on", c === e.currentTarget); } }, l)));
  draw();
  const close = sheet({
    title: "Which way round is the room?",
    body: h("div.ww",
      h("p.small", "Where is the DJ? Left, right, front and back go by it everywhere: the 3D, the Position tab, matching the real room."),
      h("div.ww-map", ...[["top", "The DJ is at this end"], ["left", "The DJ is on this side"], ["right", "The DJ is on this side"], ["bottom", "The DJ is at this end"]].map(([k, l]) =>
        h(`button.ww-side.${k}`, { type: "button", title: `The DJ is at the ${k} of the plan`, onclick: () => side(k) }, l)), svg),
      h("div.ww-foot", modeRow, h("button.btn.small.ghost", { title: "From the DJ booth, a DJ zone or the stage, and the dance floor", onclick: async () => { await run("venue_orient", { clear: "all" }, { toast: true }); draw(); } }, "Work it out for me"))),
    foot: [h("span.grow"), h("button.btn.primary", { onclick: () => close() }, "Done")],
  });
}

async function saveVenue() {
  const cur = venue().name || "";
  const name = await promptBox("Save venue", "Venue name", cur, { ok: "Save", placeholder: "e.g. Club Nova" });
  if (!name) return;
  const lights = (state.snap && state.snap.patch || []).length;
  const withLights = lights ? await confirmBox("Save the lights too?",
    `Keep the ${count(lights, "light")} hung in ${name} - their addresses and positions - with the venue? (Choose Cancel to save just the room and rigging.)`,
    { ok: "Save with lights" }) : false;
  run("venue_save", { name, lights: withLights }, { toast: true });
}

const venueSays = (v) => [v.size && v.size[0] ? `${Math.round(v.size[0] * 10) / 10} × ${Math.round(v.size[1] * 10) / 10} m` : "", v.lights ? `${v.lights} light${v.lights === 1 ? "" : "s"}` : "no lights saved"].filter(Boolean).join(" · ");

export function openVenue(v) {
  let how = "both";
  const close = modal({
    title: `Open ${v.name}`,
    body: h("div.small-win", venuePic(v),
      v.lights ? cards("What to open", [["both", "bulb", "Room and its lights", `The ${v.lights === 1 ? "light" : `${v.lights} lights`} saved with it take the place of yours`],
        ["room", "plot", "The room only", "Room and trusses; your lights stay as they are"]], how, (k) => { how = k; })
        : h("p", "It takes the place of this room, its trusses and areas. Your lights stay as they are.")),
    foot: [
      h("button.btn", { onclick: () => close() }, "Cancel"),
      h("button.btn.primary", { onclick: () => { run("venue_open", { name: v.name, lights: how === "both" }, { toast: true }); close(); } }, "Open"),
    ],
  });
}

// At start-up, on an empty desk with saved venues: "Where are you playing
// tonight?" - once per browser session, never over a show in progress.
function venuePicker() {
  const s = state.snap || {};
  const list = venues();
  if (!list.length || (s.patch || []).length || s.show_file || anyModal()) return false;
  try {
    if (sessionStorage.getItem("haze.venuepick")) return true;
    sessionStorage.setItem("haze.venuepick", "1");
  } catch (e) { /* ask anyway */ }
  venueList();
  return true;
}
/** The saved venues to pick from, each as its plan. */
export function venueList() {
  const list = venues();
  const close = modal({
    title: "Where are you playing tonight?", wide: true,
    body: h("div.vp-list",
      ...list.map((v) => h("button.vp-item", { onclick: () => { close(); openVenue(v); } },
        venuePic(v), h("b", v.name), h("small", venueSays(v))))),
    foot: [h("button.btn", { onclick: () => { close(); openRoomDialog(); } }, "Make a new room…"), h("span.grow"),
      h("button.btn", { onclick: () => close() }, "Start empty")],
  });
}

export function setArranging(on) {
  arranging = !!on;
  document.body.classList.toggle("arranging", arranging);
  $("#arrange-btn").classList.toggle("on", arranging);
  $("#arrange-btn").setAttribute("aria-pressed", String(arranging));
  setPanel(arranging);
  stage.setEditing(arranging, editor);
  if (arranging) {
    const v = venue();
    const empty = !(v.rigging || []).length && !((v.room || {}).outline || []).length && !(v.objects || []).length;
    let seen = false;
    try { seen = !!localStorage.getItem("haze.setupSeen"); localStorage.setItem("haze.setupSeen", "1"); } catch (e) { seen = true; }
    if (empty && !seen) setTimeout(() => openSetup(venueTools($("#arr-tabs"))), 300);
  }
  if (!arranging) { hint(null); renderInspector(null); }
  $("#stage-hint").textContent = arranging
    ? `Arrange: click a light, truss, object or zone to move it${shortcutsOn() ? " · W move · E rotate · Del delete" : ""} · Esc done`
    : "Drag to turn · right-drag to slide · scroll to zoom · click a light to select it";
}


export function initVenuePanel(theStage) {
  const offPick = on("snapshot", () => { offPick(); venuePicker(); });   // the first snapshot only
  stage = theStage;
  editor = new VenueEditor(stage, {
    onSelect: (sel) => renderInspector(sel),
    onMulti: (ids) => renderMulti(ids),
    pickLight: (head, ev) => select([head], { add: ev.shiftKey || ev.ctrlKey || ev.metaKey }),
    selectedHeads: () => (state.snap && state.snap.selected) || [],
    moveLights: (moves, snap) => run("place_many", { moves, rig: snap ? snap.rig : null }, snap ? { toast: true } : {}),
    moveLight: (head, changes) => run("set_place", { head, ...changes }),
    updateItem: (id, changes) => run("venue_update", { id, changes }).then((r) => { askTurned(r); return r; }),
    moveSet: (id, by) => run("venue_set_move", { id, ...by }),
    updateStage: (changes) => run("venue_stage", changes),
    updateUnderlay: (changes) => run("venue_underlay", changes),
    onMeasure,
    onDrawn,
    onDrawProgress: (kind, n, len, typed, extra) => {
      if (!kind) { hint(null); return; }
      const box = $("#draw-hint");
      const base = box.dataset.base || box.textContent;
      box.dataset.base = base;
      box.textContent = base + (typed ? `  ·  length: ${typed}▏ (Enter)` : len ? `  ·  ${len.toFixed(2)} m` : "")
        + (extra ? `  ·  ${extra}` : "");
    },
  });
  window.hazeEditor = editor;
  initArrangePanel({
    paint: (k) => ({ add: paintAdd, draw: paintDraw, room: paintRoom }[k])($("#arr-tab")),
    item: () => !!(editor.sel || editor.multi.length),
    letGo: () => editor.select(null),
  });

  $("#arrange-btn").addEventListener("click", () => setArranging(!arranging));
  $("#vt-move").addEventListener("click", () => { editor.setMode("translate"); modeButtons(); });
  $("#vt-rotate").addEventListener("click", () => { editor.setMode("rotate"); modeButtons(); });
  $("#vt-done").addEventListener("click", () => setArranging(false));
  $("#plan-file").addEventListener("change", (e) => {
    const f = e.target.files && e.target.files[0];
    e.target.value = "";
    if (f) uploadPlan(f);
  });
  const modeButtons = () => {
    $("#vt-move").classList.toggle("on", editor.mode === "translate");
    $("#vt-rotate").classList.toggle("on", editor.mode === "rotate");
  };
  modeButtons();

  document.addEventListener("keydown", (ev) => {
    if (!arranging || typingInField(ev) || anyModal()) return;
    if (document.querySelector(".menu")) return;    // Esc closes the open menu first
    if (editor.drawing) return;                      // the editor takes its own keys
    const k = ev.key.toLowerCase();
    if (!shortcutsOn() && ev.key !== "Escape") return;     // (off for now - shortcuts.js; Esc still leaves)
    if (k === "w") { editor.setMode("translate"); modeButtons(); ev.stopImmediatePropagation(); }
    else if (k === "e") { editor.setMode("rotate"); modeButtons(); ev.stopImmediatePropagation(); }
    else if ((ev.key === "Delete" || ev.key === "Backspace") && editor.sel) {
      const s = editor.sel.type === "vertex" ? editor.sel.parent : editor.sel;
      if (s.type === "rig" || s.type === "object" || s.type === "zone") {
        ev.preventDefault();
        ev.stopImmediatePropagation();
        const whole = !!s.set;
        confirmBox("Delete", whole ? "Delete the whole set? Undo brings it back." : "Delete this from the venue? Undo brings it back.", { ok: "Delete", danger: true })
          .then((yes) => { if (yes) { run("venue_remove", { id: s.id, whole }, { toast: true }); editor.select(null); } });
      }
    } else if (ev.key === "Escape") {
      if (!arrangeBack(() => editor.select(null))) setArranging(false);
      ev.stopImmediatePropagation();
    }
  }, true);

  // keep the inspector in step with the engine
  let venueSig = "";
  on("snapshot", (snap) => {
    if (!arranging) return;
    if (editor.sel) renderInspector(editor.sel);
    setTimeout(() => itemPicked(false), 300);          // (what was picked may have gone with an undo)
    const sig = JSON.stringify([snap.venue, snap.venues]);
    if (sig === venueSig) return;
    venueSig = sig;
    if (!typingInField({ target: document.activeElement })) repaint();
  });
}

// A truss turned on screen turns its lights - and an aimed look then swings
// the REAL lights round to match.  Right when the real truss was turned too;
// wrong when only the drawing was off, so ask (B1: "rotating a truss
// inverts the lighting in real life").
function askTurned(r) {
  const turned = r && r.turned;
  const n = turned ? Object.keys(turned).length : 0;
  if (!n) return;
  const box = $("#toasts");
  if (!box) return;
  box.querySelectorAll(".toast.turned").forEach((t) => t.remove());
  const t = h("div.toast.turned",
    h("div", `${n} light${n > 1 ? "s" : ""} turned with the truss. Did the real truss turn too?`),
    h("div.row-btns",
      h("button.btn.small.primary", { onclick: () => t.remove() }, "Yes, it turned"),
      h("button.btn.small", { title: "The real lights keep pointing where they did: only the drawing turns",
        onclick: async () => { t.remove(); await run("keep_facing", { heads: turned }, { toast: true }); } }, "No, only in the app")));
  box.append(t);
  setTimeout(() => t.remove(), 15000);
}

