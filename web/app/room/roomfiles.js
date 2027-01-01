// Files the room is made from: a photo or a floor plan, a 3D model of the room,
// and clips for the LED screens.

import { run } from "../core/actions.js";
import { post } from "../core/api.js";
import { confirmBox, h, toast } from "../core/ui.js";
import { venuePic } from "../core/winparts.js";
import { r2, venue } from "./addtab.js";
import { sheet } from "./arrangepanel.js";
import { drawRoom, startMeasure, toPlan } from "./drawtab.js";
import { amount, ends, field, oneOf, pair, three } from "./itemform.js";
import { stage } from "./venuepanel.js";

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

export function roomFromPhoto() {
  const inp = h("input", { type: "file", accept: "image/*" });
  inp.addEventListener("change", async () => {
    const f = inp.files[0];
    if (!f) return;
    const m = await import("../copilot/copilot.js");
    const went = await m.askWithPhoto(f, PHOTO_ASK);
    if (went === "blind") {
      toast("The AI answering now can't see pictures: choose one that does in Settings → AI, or trace it: Draw → A floor plan to trace.", "bad");
    } else if (!went) {
      toast("Reading a picture needs an AI that sees (Settings → AI). Or trace it: Draw → A floor plan to trace.", "bad");
    }
  });
  inp.click();
}

export function pickShellFile() {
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
export function openShell() {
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

export async function uploadPlan(file) {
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
      const yes = await confirmBox("Make this the room's walls?", `The drawing has a closed outline with ${got.outline.length} corners. Undo brings the old walls back.`, { ok: "Use it", pic: venuePic({ plan: { outline: got.outline, stage: null, rigs: [], lights: [] } }) });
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
