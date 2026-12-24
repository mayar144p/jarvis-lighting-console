// Arrange: what its side panel holds (arrangepanel.js) - Add, Draw, Room and
// the settings of whatever is picked - and the floor-plan upload with its
// two-point scale.  Every change is one engine action, so Undo takes it back.
import { cards, venuePic } from "./winparts.js";
import { openRoomDialog } from "./roomdialog.js";
import { ZONE_KINDS, zoneOf, zoneTint } from "./zoneshape.js";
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
import { num, field, amount, pair, three, fromWalls, ends, oneOf, pics, fold, howItHangs, whichWay, stepper, drawn as icon } from "./itemform.js";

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
const openZones = (at) => import("./zones.js").then((m) => m.openZones(at));
// a kind in the words of the library: "dj_booth" is a DJ booth
const kindName = (k) => ([...RIG_ADD, ...OBJECT_ADD, ["door", "Door"]].find((x) => x[0] === k) || [0, String(k).replace(/_/g, " ").replace(/^./, (c) => c.toUpperCase())])[1].replace(/ [-(].*/, "");
const inWords = (k) => kindName(k).replace(/^[A-Z](?=[a-z])/, (c) => c.toLowerCase());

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
export async function fileToImage(file) {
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

// what a model's numbers were drawn in: metres to one of them
const DRAWN_IN = [[1, "Metres"], [0.01, "Centimetres"], [0.001, "Millimetres"], [0.0254, "Inches"]];

/** The room model's settings: where, turned, its size, see-through, fit. */
function openShell() {
  const sh = venue().shell;
  if (!sh) { pickShellFile(); return; }
  const set = (changes) => run("venue_shell", changes, {});
  const again = async (what) => { await what; close(); openShell(); };
  const info = stage.shellInfo();
  const size = h("div.arr-room", h("b", sh.name), h("span", info && info.ready ? `${info.size[0].toFixed(1)} m wide, ${info.size[2].toFixed(1)} m deep, ${info.size[1].toFixed(1)} m high`
    : info && info.error ? `It could not be shown: ${info.error}` : "Loading…"));
  const tick = (label, key) => {
    const el = h("input", { type: "checkbox", checked: sh[key] });
    el.addEventListener("change", () => set({ [key]: el.checked }));
    return h("label.check.vi-check", el, label);
  };
  const close = sheet({
    title: "3D model of the room",
    body: h("div.vi-form",
      size,
      h("div.vi-field", h("span", "Drawn in"), oneOf("Drawn in", DRAWN_IN.map(([k, l]) => [k, l]), (DRAWN_IN.find(([k]) => Math.abs(k / sh.scale - 1) < 0.001) || [0])[0],
        (k) => again(set({ scale: k }).then(() => shellReady())))),
      h("div.vi-checks", tick("It lies on its back: stand it up", "upright"), tick("Show it", "show")),
      h("div.row-btns",
        h("button.btn.small", { onclick: () => again(fitShell("centre")) }, "Middle of the floor"),
        h("button.btn.small", { title: "The room's width, depth and height become the model's", onclick: () => again(fitShell("room")) }, "Make the room its size")),
      h("div.vi-field", h("span", "Moved"), three(
        amount("To the right", sh.x, (v) => set({ x: v }), { tip: "As the audience sees it; minus is to the left" }),
        amount("To the audience", sh.z, (v) => set({ z: v }), { tip: "Minus is to the stage" }),
        amount("Up", sh.y, (v) => set({ y: v })))),
      pair(amount("Turned", sh.rot, (v) => set({ rot: v }), { unit: "°", step: 15 }),
        amount("Exact scale", sh.scale, (v) => set({ scale: v }), { unit: "×", step: 0.01, min: 0.00001, tip: "Drawn to another scale: 1 is metres, as drawn" })),
      field("See-through", ends("Faint", "Solid", sh.opacity, (v) => set({ opacity: v }), { min: 0.1 })),
      h("div.row-btns",
        h("button.btn.small", { onclick: () => { close(); pickShellFile(); } }, "Another file…"),
        h("button.btn.small.danger", { onclick: async () => { await run("venue_shell", { remove: true }, { toast: true }); close(); } }, "Take it away"))),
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
  draw("measure", {}, "Click two points on the plan whose real distance you know", "", [["Shift", "straight"]]);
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
      hint(`Click where each pillar stands: ${count(n, "pillar")} so far`, "pillar", [], "Done");
      return;
    }
    if (r.ok && r.id) setTimeout(() => editor.select({ type: "item", id: r.id }), 250);
  } else if (kind === "zone" && opts.kind === "ceiling") {
    const roomH = (venue().room || {}).height || stage.room.h || 5;
    const got = await promptBox("Ceiling here", `How high is the ceiling over this part, in metres? (The room's is ${roomH} m.)`, String(Math.max(2.4, r2(roomH - 1.5))), { ok: "Set" });
    const hgt = parseFloat(String(got || "").replace(",", "."));
    if (!(hgt > 0)) return;
    await run("venue_ceiling", { points: pts, height: hgt }, { toast: true });
  }
}

/** Drawing happens on the plan: the flat Top view, the whole room in it. */
function toPlan() {
  if (stage.proj !== "top") stage.setProjection("top");
}

// What to do next, over the foot of the plan, with the keys that help and a
// way out; `tool` is lit in the panel.
let drawing = "";
function hint(text, tool = "", keys = [], end = "Cancel") {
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
function draw(kind, opts, text, tool, keys, end) {
  editor.startDraw(kind, opts);
  hint(text, tool, keys, end);
}
const EXACT = ["8.5 ↵", "exact length"], ANY = ["Shift", "any angle"], UNDO = ["⌫", "one back"];

function drawRoom(radius = 0) {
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

function renderMulti(ids) {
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

function renderInspector(sel) {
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
      h("div.row-btns",
        h("button.btn.small", { title: "Hang it just under the ceiling", onclick: () => run("venue_rig", { id: s.id, ceiling: true }, { toast: true }) }, "To the ceiling"),
        h("button.btn.small", { title: "Hang it (and the rest of its shape) with its underside at a height you type", onclick: async () => {
          const v = await promptBox("How high it hangs", "Underside, in metres", String(r2(Math.min(found.a[1], found.b[1]) - (found.size || 0.3) / 2)), { ok: "Set" });
          if (v !== null && v !== "") run("rig_trim", { id: s.id, trim: +v }, { toast: true });
        } }, "Underside at…"),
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
      const url = await promptBox(clip ? "Show a video" : "Show a picture", clip ? "Link to the video (it ends in .mp4 or .webm)" : "Link to the picture (it ends in .png or .jpg)", now === k ? c.slice(k.length + 1) : "", { ok: "Show it" });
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
      const name = await promptBox("Save this truss with its lights", "Name", found.name || "Front truss", { ok: "Save" });
      if (name) run("pod_save", { id, name }, { toast: true });
    },
  }, "Save for later…");
}

/** Put a saved pod in: click on the plan where its middle goes. */
async function insertPod(p) {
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

// Where the DJ stands: a plan of the room with a place at every wall, in every
// corner and in the middle.  The lights that point at the DJ go along.
const DJ_AT = [["back-left", "Back left corner"], ["back", "Back wall"], ["back-right", "Back right corner"], ["left", "Left wall"], ["middle", "In the middle"], ["right", "Right wall"],
  ["front-left", "Front left corner"], ["front", "Front wall, at the audience end"], ["front-right", "Front right corner"]];
const DJ_TURN = { "back-left": -45, back: 0, "back-right": 45, left: -90, middle: 0, right: 90, "front-left": -135, front: 180, "front-right": 135 };
function djSpot() {
  const o = (venue().objects || []).find((x) => x.kind === "dj_booth"), R = stage.room;
  if (!o || !R) return "";
  const col = (o.x - R.x0) / (R.x1 - R.x0), row = (o.z - R.z0) / (R.z1 - R.z0), k = (f) => (f < 0.38 ? 0 : f > 0.62 ? 2 : 1);
  const [name] = DJ_AT[k(row) * 3 + k(col)], off = Math.abs((((o.rot || 0) - DJ_TURN[name] + 540) % 360) - 180);
  return off < 20 ? name : "";
}
export function djWhere(done) {
  const now = djSpot();
  return h("div.vi-field", h("span", "Where the DJ stands"),
    h("div.dj-at", { role: "group", "aria-label": "Where the DJ stands" }, ...DJ_AT.map(([k, label]) => h("button" + (k === now ? ".on" : ""), {
      type: "button", title: `${label}. The lights that point at the DJ go along`, "aria-label": label, "aria-pressed": String(k === now),
      onclick: async () => { const r = await run("dj_place", { at: k }, { toast: true }); if (r.ok && done) done(); },
    }, (() => {
      // the booth with the DJ behind it, against its wall, and what the DJ looks at
      const NS = "http://www.w3.org/2000/svg", svg = document.createElementNS(NS, "svg"), g = document.createElementNS(NS, "g");
      const [ud, lr] = [k.startsWith("back") ? -1 : k.startsWith("front") ? 1 : 0, k.endsWith("left") ? -1 : k.endsWith("right") ? 1 : 0], c = ud && lr ? 16 : 0;
      svg.setAttribute("viewBox", "-42 -26 84 52"); svg.setAttribute("aria-hidden", "true");
      g.setAttribute("transform", `translate(${lr * (c ? 42 - c : 29)} ${ud * (c ? 26 - c : 13)}) rotate(${DJ_TURN[k]})`);
      for (const [cls, d] of [["see", "M-9 3L-20 24H20L9 3Z"], ["", "M-10 -2.5a1.500 1.500 0 0 1 1.500-1.500h17a1.500 1.500 0 0 1 1.500 1.500v4a1.500 1.500 0 0 1-1.500 1.500h-17a1.500 1.500 0 0 1-1.500-1.500z M-2.800 -8a2.800 2.800 0 1 0 5.600 0a2.800 2.800 0 1 0-5.600 0"]]) {
        const p = document.createElementNS(NS, "path");
        p.setAttribute("d", d); if (cls) p.setAttribute("class", cls);
        g.append(p);
      }
      svg.append(g);
      return svg;
    })()))),
    h("p.muted.small", "Or drag it: near a wall it turns its back to it, in a corner it looks out of it. Hold Alt to put it down exactly as it is."));
}
/** What went along with a moved thing ("4 lights that pointed at the DJ..."), with a way back. */
function followed(r) {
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

// ------------------------------------------------------------ Add
// One library, searched by typing, each thing with its picture; the shapes
// of truss (the rigging library) under Shapes of truss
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
  const special = [...(split[2] || []), { k: "zones", l: "Zones…", hint: "Dance floor, bar, VIP, keep out", run: () => openZones() }];
  let pods = [];
  const find = h("input.lib-find", { type: "search", value: findText, placeholder: "Search: truss, bar, screen…", "aria-label": "Search the library" });
  const list = h("div.arr-lib");
  const draw = () => {
    findText = find.value;
    const q = findText.trim().toLowerCase();
    const groups = [["Rigging", rig], ["Shapes of truss", shapes], ["Your saved trusses, with their lights", pods], ["The room", [st, ...split[0]]], ["Club furniture", split[1] || []], ["Special", special]];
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
  pods = ((got && got.pods) || []).map((p) => ({ k: p.kind === "pipe" ? "pipe" : "truss", l: p.name, hint: `With ${count(p.lights, "light")}`, run: () => insertPod(p) }));
  if (pods.length && list.isConnected) draw();
}

// ------------------------------------------------------------ Draw
// Everything that is drawn on the plan, each with its own setting beside it
let cornerRadius = 1;
function paintDraw(box) {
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
  if (!pts || pts.length < 3) { toast("Make the room first (Draw → Walls, or Room → Draw the room…)", "bad"); return; }
  const got = await promptBox("Round the corners", "How round (metres)", "1", { ok: "Next" });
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
    lights: () => { toPlan(); hint("Drag lights from the list onto a truss in the plan, or drag them in the plan to move them", "", [["← →", "a little"]], "Done"); },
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
    line("Draw the room…", "its walls on a board, over a floor plan if you have one", () => openRoomDialog("shape")),
    line("Name, floor, walls and sky…", "how it looks", (e) => openVenueSettings(tools(e))),
    line("Which way round…", "where the DJ is: the names on the floor follow it", () => openWhichWay()),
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
    line("Empty the room…", "the stage, trusses, objects and zones go; the lights stay", resetVenue, { danger: true }));
}

// Clear the venue to design it again (an old show's room, say): the
// walls can stay or go; the lights stay where they hang.  One Ctrl+Z.
export async function resetVenue() {
  const v = venue();
  const some = [[v.stage ? 1 : 0, "the stage"], [(v.rigging || []).length, "truss and pipes"], [(v.objects || []).length, "furniture"], [(v.zones || []).length, "zones"]].filter((x) => x[0]);
  const n = some.reduce((a, x) => a + x[0], 0);
  let keep = "keep";
  const close = modal({
    title: "Empty the room?",
    body: h("div.small-win",
      h("p", n ? `${count(n, "thing")} go${n === 1 ? "es" : ""}: ${some.map((x) => x[1]).join(", ")}.` : "There is nothing in it but its walls."),
      cards("The walls", [["keep", "plot", "Keep the walls", "Everything in the room goes, the room stays"], ["all", "clear", "The walls too", "Start again from nothing"]], keep, (k) => { keep = k; }),
      h("p.muted.small", "Your lights stay where they are. Undo brings it all back.")),
    foot: [h("button.btn", { dataset: { first: "1" }, onclick: () => close() }, "Cancel"),
      h("button.btn.danger", { onclick: () => { close(); run("venue_reset", { keep_room: keep === "keep" }, { toast: true }); } }, "Empty it")],
  });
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
      svg.append(el("polygon", { points: z.points.map((p) => p.join(",")).join(" "), class: "ww-zone", style: zoneTint(z.kind) }));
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
  const booth = (v.objects || []).some((o) => o.kind === "dj_booth");
  const side = async (k) => {
    if (booth) { await run("dj_place", { at: { top: "back", bottom: "front" }[k] || k }, { toast: true }); draw(); return; }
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
      h("p.small", booth ? "Where is the DJ? The booth goes there in the 3D and on every map, and the lights that point at the DJ go along. Left, right, front and back go by it everywhere." : "Where is the DJ? Left, right, front and back go by it everywhere: the 3D, the Position tab, matching the real room."),
      h("div.ww-map", ...[["top", "The DJ is at this end"], ["left", "The DJ is on this side"], ["right", "The DJ is on this side"], ["bottom", "The DJ is at this end"]].map(([k, l]) =>
        h(`button.ww-side.${k}`, { type: "button", title: `The DJ is at the ${k} of the plan`, onclick: () => side(k) }, l)), svg,
        ...(booth ? ["back-left", "back-right", "front-left", "front-right"] : []).map((k) => h(`button.ww-side.${k}`, { type: "button", title: `The DJ is in the ${k.replace("-", " ")} corner`, "aria-label": `${k.replace("-", " ")} corner`, onclick: () => side(k) }))),
      h("div.ww-foot", modeRow, h("button.btn.small.ghost", { title: "From the DJ booth, a DJ zone or the stage, and the dance floor", onclick: async () => { await run("venue_orient", { clear: "all" }, { toast: true }); draw(); } }, "Work it out for me"))),
    foot: [h("span.grow"), h("button.btn.primary", { onclick: () => close() }, "Done")],
  });
}

function saveVenue() {
  const lights = (state.snap && state.snap.patch || []).length;
  let what = lights ? "both" : "room";
  const name = h("input", { type: "text", value: venue().name || "", placeholder: "e.g. Club Nova", maxlength: 60, autocomplete: "off", spellcheck: "false" });
  const save = () => {
    if (!name.value.trim()) { name.focus(); return; }
    close();
    run("venue_save", { name: name.value.trim(), lights: what === "both" }, { toast: true });
  };
  name.addEventListener("keydown", (e) => { if (e.key === "Enter") save(); });
  const close = modal({
    title: "Save this venue",
    body: h("div.small-win", h("label.field", h("span", "Name"), name),
      lights ? cards("What to save", [["both", "bulb", "Room and lights", `${count(lights, "light")} with ${lights === 1 ? "its address and place" : "their addresses and places"}`],
        ["room", "plot", "Room only", "The room, its trusses and zones"]], what, (k) => { what = k; }) : null),
    foot: [h("button.btn", { onclick: () => close() }, "Cancel"), h("button.btn.primary", { onclick: save }, "Save")],
  });
  setTimeout(() => name.select(), 40);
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
    updateItem: (id, changes) => run("venue_update", { id, changes }).then((r) => { askTurned(r); return followed(r); }),
    moveSet: (id, by) => run("venue_set_move", { id, ...by }).then(followed),
    updateStage: (changes) => run("venue_stage", changes),
    updateUnderlay: (changes) => run("venue_underlay", changes),
    onMeasure,
    onDrawn,
    onDrawProgress: (kind, n, len, typed, extra) => {
      if (!kind) { hint(null); return; }
      const live = $("#draw-hint output");
      if (live) live.textContent = [typed ? `${typed}▏m ↵` : len ? `${len.toFixed(2)} m` : "", extra].filter(Boolean).join(" · ");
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

