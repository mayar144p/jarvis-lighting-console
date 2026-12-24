// The 3D stage in the middle of the desk, and its HUD.
import { icon } from "./icons.js";
import { shortcutsOn } from "./shortcuts.js";
import { Stage } from "/js/stage/stage.js";
import { setScreenMediaLoader } from "/js/stage/venue.js";
import { modelBytes, post, token } from "./api.js";
import { modelDefs } from "./real3d.js";
import { initVenuePanel } from "./venuepanel.js";
import { state, on, emit, patch } from "./store.js";
import { run, select } from "./actions.js";
import { $, $$, h, menu, modal, promptBox, toast, confirmBox } from "./ui.js";
import { atPointer, rowMenu } from "./fixtures.js";
import { openVideoDialog, stopVideo, recording } from "./videorec.js";
import { toggleLightMap, lightMapOn } from "./lightmap.js";
import { aimPoints, initLightCard } from "./lightcard.js";
import { vrSupported } from "/js/stage/vr.js";
import { showNo3d } from "./view3d.js";
import { pics } from "./itemform.js";

// a VR headset this browser can use (asked once, and again when one is plugged in)
let vrOK = false;
const askVR = () => vrSupported().then((ok) => { vrOK = ok; });
askVR();
try { if (navigator.xr) navigator.xr.addEventListener("devicechange", askVR); } catch (e) { /* no WebXR */ }

/** Into the headset: the 3D's room, rig and lights live, walked with the
 *  sticks.  Where this browser's VR needs the 3D on WebGL 2, it offers to
 *  switch (and reload). */
async function startVR() {
  if (stage.xrOn) { stage.exitVR(); return; }
  try {
    await stage.enterVR(() => toast("Out of VR", "", 2500));
    toast("In VR: the left stick walks the way you look, the right one turns you. The headset's menu button leaves.", "", 7000);
  } catch (e) {
    if (e && e.webgl) {
      const ok = await confirmBox("VR needs a different way of drawing",
        "Haze reloads the 3D once for it. Then choose Walk round in VR again.",
        { ok: "Reload the 3D" });
      if (ok) { try { localStorage.setItem("haze.renderer", "webgl"); } catch (err) { /* private */ } location.reload(); }
    } else toast("VR couldn't start: " + ((e && e.message) || e), "bad", 7000);
  }
}

let stage = null;
let rigSig = "";
let modelSig = "";

export function getStage() { return stage; }

function fixturesFor(p) {
  return p.map((h) => ({
    head_no: h.head_no, name: h.name || "", manufacturer: h.manufacturer || "",
    model: h.model || "", mode: h.mode || "", kind: h.kind,
    x: +h.x || 0, y: +h.y || 0, z: +h.z || 0, body: h.body || null,
    stance: h.stance || null, hang: h.hang || null, mount: h.mount || null, rot: h.rot || null, gobos: h.gobos || null, gobos2: h.gobos2 || null,
    yaw: +h.yaw || 0,                      // which way its base faces (turns with its truss)
    photo: h.photo || null,                // its light output and lens (lumens, degrees) for the 3D
  }));
}

// Lights whose own 3D didn't come with their file show a standard model of
// their kind: the picked one's tag says so, and Show ▾ counts them (and
// fetches the makers' own from GDTF Share).
const standardCount = () => (state.drawn3d ? patch().filter((h) => state.drawn3d.has(h.head_no)).length : 0);
const showDrawn = () => { if (stage) stage.setDrawn(state.drawn3d); };

let syncLater = 0;
function syncRig() {
  if (!stage || !state.snap) return;
  // not in the middle of a drag in Arrange: a rebuild would put the piece
  // being dragged back where it was until the drag ends (it "snapped back")
  if (stage.editor && stage.editor.busy) {
    clearTimeout(syncLater);
    syncLater = setTimeout(syncRig, 120);
    return;
  }
  const p = patch();
  const sig = JSON.stringify([p.map((h) => [h.head_no, h.model, h.mode, h.kind, h.x, h.y, h.z,
    h.body && h.body.type, h.stance, h.hang, h.rot, h.yaw, h.photo]), state.snap.venue]);
  if (sig !== rigSig) {
    rigSig = sig;
    stage.setRig({ fixtures: fixturesFor(p), venue: state.snap.venue || {} });
    stage.setLooks(state.looks, 0);
  }
  const mSig = p.map((h) => h.manufacturer + "/" + h.model + "/" + h.mode).sort().join("|");
  if (mSig !== modelSig) {
    const force = modelSig === "";                 // "the makers' 3D bodies" asks again
    modelSig = mSig;
    modelDefs(force).then((defs) => stage.setGdtf(defs, modelBytes));
  }
  showDrawn();
  stage.setSelected(state.snap.selected || []);
  const empty = !p.length;
  $("#stage-hint").classList.toggle("must", empty || document.body.classList.contains("arranging"));
  $("#stage-hint").textContent = empty
    ? "The stage is empty - add lights and they appear here, modelled for their type and brand."
    : document.body.classList.contains("arranging")
      ? `Arrange: click a light, truss, object or zone to move it${shortcutsOn() ? " · W move · E rotate · Del delete" : ""} · Esc done`
      : "Drag to turn · right-drag to slide · scroll to zoom · click a light to select it";
}

export async function loadUnderlay(id) {
  const t = token();
  const r = await fetch("/api/console/underlay?id=" + encodeURIComponent(id),
    { headers: t ? { "X-Haze-Token": t } : {} });
  if (!r.ok) throw new Error("floor plan " + r.status);
  return r.blob();
}

async function loadShell(id) {
  const t = token();
  const r = await fetch("/api/console/shell?id=" + encodeURIComponent(id),
    { headers: t ? { "X-Haze-Token": t } : {} });
  if (!r.ok) throw new Error("room model " + r.status);
  return r.arrayBuffer();
}

async function loadGobo(ref) {
  const t = token();
  const r = await fetch("/api/console/gobo?ref=" + encodeURIComponent(ref),
    { headers: t ? { "X-Haze-Token": t } : {} });
  if (!r.ok) throw new Error("gobo " + r.status);
  return r.blob();
}

async function loadScreenMedia(id) {
  const t = token();
  const r = await fetch("/api/console/screen_media?id=" + encodeURIComponent(id),
    { headers: t ? { "X-Haze-Token": t } : {} });
  if (!r.ok) throw new Error("screen clip " + r.status);
  return r.blob();
}

/** Right-click a light in a flat view with several selected: lay them
 *  out - in a line, evenly spaced, mirrored, centred - in the view's own
 *  two directions.  Anywhere else (or one light): the light's own menu. */
// Copy / paste on the plan: the lights copied (their numbers); a paste makes
// new lights of the same types at the next free addresses (duplicate_heads)
let plotClip = [];
const key = (k) => (shortcutsOn() ? k : "");      // (a key is named only while the keys are on)

function plotEdit(what, at) {
  const sel = (state.snap && state.snap.selected) || [];
  if (what === "copy") {
    if (!sel.length) { toast("Select the lights to copy first", "bad"); return; }
    plotClip = [...sel];
    toast(`${sel.length} light${sel.length === 1 ? "" : "s"} copied: right-click the plan ${shortcutsOn() ? "(or Ctrl+V) " : ""}to paste`);
    return;
  }
  const heads = what === "duplicate" ? sel : plotClip;
  if (!heads.length) { toast(what === "paste" ? "Copy some lights first" : "Select the lights to duplicate first", "bad"); return; }
  const [u, v] = stage._plotAxes();
  const d = { x: 0, y: 0, z: 0 };
  let rig = null;
  const lead = stage.fixtures.get(heads[0]);
  if (what === "paste" && at && lead) {
    // the first copied light lands under the pointer (hung there if a truss is)
    for (const k of [u, v]) d[k] = Math.round((at[k] - lead.holder.position[k]) * 20) / 20;
    const drop = lead.holder.position.clone();
    drop[u] += d[u]; drop[v] += d[v];
    const near = stage._plotRigNear(drop);
    rig = near ? near.rig.id : null;
  } else {
    d[u] = 0.5;                                  // a duplicate: half a metre along
    const lm = lead && lead.data.mount;
    if (lm && v !== "y") rig = lm.rig;           // beside it on the same truss
  }
  run("duplicate_heads", { heads, dx: d.x, dy: d.y, dz: d.z, rig }, { toast: true });
}

function planMenu(anchor, at) {
  menu(anchor, [
    { label: plotClip.length ? `Paste ${plotClip.length} light${plotClip.length === 1 ? "" : "s"} here` : "Paste here", hint: key("Ctrl+V"), disabled: !plotClip.length, run: () => plotEdit("paste", at) },
    "-",
    { label: "Fit the whole room", run: () => stage.fitRoom() },
  ]);
}

function plotMenu(anchor, head) {
  const sel = (state.snap && state.snap.selected) || [];
  if (!stage.wire) return rowMenu(anchor, head);
  const edit = [
    { label: sel.includes(head) && sel.length > 1 ? `Duplicate ${sel.length} lights` : "Duplicate", hint: key("Ctrl+D"), run: () => {
      if (!sel.includes(head)) select([head]).then(() => plotEdit("duplicate")); else plotEdit("duplicate");
    } },
    { label: "Copy", hint: key("Ctrl+C"), run: () => { if (!sel.includes(head)) { plotClip = [head]; toast("Light copied"); } else plotEdit("copy"); } },
  ];
  if (sel.length < 2 || !sel.includes(head)) {
    menu(anchor, [...edit, "-", { label: `Light ${head}…`, hint: "its own menu", run: () => setTimeout(() => rowMenu(anchor, head), 0) }]);
    return;
  }
  const insts = sel.map((h) => stage.fixtures.get(h)).filter(Boolean);
  const [u, v] = stage._plotAxes();
  // (the light card's Arrange says the same things in the same words)
  const say = { x: "left to right", y: "in height", z: "front to back" };
  const same = { x: ["In a row front to back", "same left-right place"], y: ["All at the same height", ""], z: ["In a row across the stage", "same distance from the front"] };
  const r2 = (n) => Math.round(n * 100) / 100;
  const at = (i) => i.holder.position;
  const mean = (k) => insts.reduce((a, i) => a + at(i)[k], 0) / insts.length;
  // all on one truss: they stay hung on it (moved along it)
  const rigs = new Set(insts.map((i) => (i.data.mount || {}).rig || ""));
  const shared = rigs.size === 1 && [...rigs][0] ? [...rigs][0] : null;
  const send = (k, fn, label) => {
    const moves = insts.map((i) => {
      const q = at(i).clone();
      fn(i, q);
      return { head: i.head, x: r2(q.x), y: r2(Math.max(0, q.y)), z: r2(q.z) };
    });
    run("place_many", { moves, rig: k === "y" ? null : shared }, { toast: label });
  };
  const line = (k) => { const m = mean(k); send(k, (i, q) => { q[k] = m; }, `${insts.length} lights in line`); };
  const spread = (k) => {
    const order = [...insts].sort((a, b) => at(a)[k] - at(b)[k]);
    const lo = at(order[0])[k], hi = at(order[order.length - 1])[k];
    const spot = new Map(order.map((i, n) => [i.head, lo + (hi - lo) * n / (order.length - 1)]));
    send(k, (i, q) => { q[k] = spot.get(i.head); }, `${insts.length} lights spaced evenly`);
  };
  const cx = stage.room.cx || 0;
  const items = [
    { label: same[v][0], hint: same[v][1], run: () => line(v) },
    { label: same[u][0], hint: same[u][1], run: () => line(u) },
    "-",
    { label: `Space evenly ${say[u]}`, hint: "between the outermost two", disabled: insts.length < 3, run: () => spread(u) },
    { label: `Space evenly ${say[v]}`, disabled: insts.length < 3, run: () => spread(v) },
  ];
  if (u === "x") {
    items.push("-",
      { label: "Mirror left and right", hint: "about the room's centre line", run: () => send("x", (i, q) => { q.x = 2 * cx - q.x; }, "Mirrored") },
      { label: "Centre on the centre line", run: () => { const d = cx - mean("x"); send("x", (i, q) => { q.x += d; }, "Centred"); } });
  }
  items.push("-", ...edit, "-", { label: `Light ${head}…`, hint: "its own menu", run: () => setTimeout(() => rowMenu(anchor, head), 0) });
  menu(anchor, items);
}

// Lights dragged from the fixture list (this window's or the desk's) onto
// the view: dropped on a truss or pipe they hang on it, side by side round
// where they were dropped; anywhere else they stand there, in a row.
const DRAG_HEADS = "application/x-haze-heads";
function wireListDrop(el) {
  const pointOf = (ev) => (stage.wire ? stage.planPointAt(ev.clientX, ev.clientY) : stage.surfacePoint(ev));
  el.addEventListener("dragover", (ev) => {
    if (!ev.dataTransfer || ![...ev.dataTransfer.types].includes(DRAG_HEADS)) return;
    ev.preventDefault();
    ev.dataTransfer.dropEffect = "copy";
    const p = pointOf(ev);
    const near = p && stage._plotRigNear(p);
    stage.dropPreview(near ? near.point : p, !!near);
  });
  el.addEventListener("dragleave", () => stage.dropPreview(null));
  el.addEventListener("drop", (ev) => {
    stage.dropPreview(null);
    let d = null;
    try { d = JSON.parse(ev.dataTransfer.getData(DRAG_HEADS)); } catch (e) { return; }
    if (!d || !d.heads || !d.heads.length) return;
    ev.preventDefault();
    const p = pointOf(ev);
    if (!p) return;
    const near = stage._plotRigNear(p);
    const heads = d.heads;
    const gap = 0.5;
    // along the truss (or across the room): centred where it was dropped
    let ux = 1, uz = 0;
    if (near) {
      const r = near.rig, dx = r.b[0] - r.a[0], dz = r.b[2] - r.a[2], n = Math.hypot(dx, dz);
      if (n > 1e-3) { ux = dx / n; uz = dz / n; }
    }
    const at = near ? near.point : p;
    const moves = heads.map((head, i) => {
      const off = (i - (heads.length - 1) / 2) * gap;
      const inst = stage.fixtures.get(head);
      const y = near ? at.y : inst ? inst.holder.position.y : 0;
      return { head, x: Math.round((at.x + ux * off) * 100) / 100, y: Math.round(Math.max(0, y) * 100) / 100, z: Math.round((at.z + uz * off) * 100) / 100 };
    });
    run("place_many", { moves, rig: near ? near.rig.id : null }, { toast: true });
  });
}

export function initStage() {
  const el = $("#stage");
  stage = new Stage(el, {
    onMenu: (head, ev) => plotMenu(atPointer(ev), head),       // right-click a light
    onBox: (heads, mods) => {
      if (!heads.length) { if (!mods.add) select([]); return; }
      select(heads, { add: mods.add });
    },
    onPick: (head, mods) => {
      const cur = new Set((state.snap && state.snap.selected) || []);
      if (mods.toggle) {
        if (cur.has(head)) { cur.delete(head); select([...cur]); } else select([head], { add: true });
      } else if (mods.shift && cur.size) {
        const nums = patch().map((h) => h.head_no);
        const last = [...cur].pop();
        const a = nums.indexOf(last), b = nums.indexOf(head);
        select(nums.slice(Math.min(a, b), Math.max(a, b) + 1), { add: true });
      } else {
        select([head]);
      }
    },
    onElement: (head, cell, mods) => pickElement(head, cell, mods),
    // a light dragged in a flat view (Plan / Front / Side): one undo
    // step; dropped on a truss or pipe it hangs there
    onMoveLights: (moves, rig) => run("place_many", { moves, rig }, rig ? { toast: true } : {}),
    // a ring dragged where a light's beam lands: the lights follow
    onAim: (points, final) => aimPoints(points, final),
    onPlotEdit: (what, at) => plotEdit(what, at),
    onPlanMenu: (at, ev) => planMenu(atPointer(ev), at),
    onProjection: (kind) => showProjection(kind),
    onFail: showNo3d,                                    // its graphics didn't start: the plan stands there instead
    loadUnderlay,
    loadShell,
    loadGobo,
  });
  setScreenMediaLoader(loadScreenMedia);
  wireListDrop(el);
  window.hazeStage = stage;          // for the browser console and tests
  initVenuePanel(stage);

  on("snapshot", syncRig);
  on("snapshot", (s) => { stage.djView = s && s.venue_orient; stage.setSides(stage.djView); });
  on("models3d", showDrawn);
  on("selection", (sel) => stage.setSelected(sel));
  on("lite", (l) => { if (l.selected) stage.setSelected(l.selected); });
  // (a cue or look the pointer rests on is shown instead: peek.js)
  on("looks", (looks) => { if (!state.peek) stage.setLooks(looks, 90); });
  on("peek", (pk) => stage.setLooks(pk ? pk.looks : state.looks, 120));

  initVisBar();
  initLightCard(stage);
  const haze = $("#haze");
  try { haze.value = localStorage.getItem("haze.haze") ?? haze.value; } catch (e) { /* ignore */ }
  stage.setOptions({ haze: +haze.value });
  haze.addEventListener("input", () => {
    stage.setOptions({ haze: +haze.value });
    try { localStorage.setItem("haze.haze", haze.value); } catch (e) { /* ignore */ }
  });
  const pref = (key, fallback) => { try { return localStorage.getItem("haze." + key) ?? fallback; } catch (e) { return fallback; } };
  const keep = (key, value) => { try { localStorage.setItem("haze." + key, value); } catch (e) { /* ignore */ } };
  const house = $("#house");
  house.value = pref("house", house.value);
  stage.setOptions({ house: +house.value });
  house.addEventListener("input", () => { stage.setOptions({ house: +house.value }); keep("house", house.value); });
  // the picture's exposure (stops): double-click puts it back to the middle
  // Auto haze: the haze follows the hazers in the rig (the label shows how much there is now)
  const autoBtn = $("#haze-auto");
  if (autoBtn) {
    const auto = pref("hazeAuto", "0") === "1";
    autoBtn.classList.toggle("on", auto);
    stage.setOptions({ hazeAuto: auto });
    autoBtn.addEventListener("click", () => {
      const now = !autoBtn.classList.contains("on");
      autoBtn.classList.toggle("on", now);
      stage.setOptions({ hazeAuto: now });
      keep("hazeAuto", now ? "1" : "0");
    });
    const label = $("#haze-label");
    setInterval(() => {
      if (document.hidden || !label) return;
      const t = stage.options.hazeAuto && stage._hasHazers ? `Haze ${Math.round(stage.hazeLevel() * 100)}%` : "Haze";
      if (label.textContent !== t) label.textContent = t;
    }, 700);
  }
  const exposure = $("#exposure");
  if (exposure) {
    exposure.value = pref("exposure", "0");
    stage.setOptions({ exposure: +exposure.value, calm: pref("calm", "0") === "1" });
    exposure.addEventListener("input", () => { stage.setOptions({ exposure: +exposure.value }); keep("exposure", exposure.value); });
    exposure.addEventListener("dblclick", () => { exposure.value = "0"; stage.setOptions({ exposure: 0 }); keep("exposure", "0"); });
  }
  // what is drawn (Show ▾), remembered on this computer
  const turn = (key, now) => { stage.setOptions({ [key]: now }); keep(key, now ? "1" : "0"); };
  stage.setOptions({ zones: pref("zones", "0") === "1", lightsOnly: pref("lightsOnly", "0") === "1" });
  // arranging the room needs the room: Lights only goes off
  $("#arrange-btn").addEventListener("click", () => { if (stage.options.lightsOnly) turn("lightsOnly", false); });
  const dance = pref("dance", "1") === "1";
  // the crowd is off until asked for: it hid the rig (the choice is remembered)
  stage.setOptions({ people: pref("people", "0") === "1", dance, shadows: pref("shadows", "1") === "1", aimRings: pref("aimRings", "1") === "1" });
  // the mouse hint shows until the 3D view has been used once (empty and
  // arrange hints always show)
  try { if (localStorage.getItem("haze.stagehint")) document.body.classList.add("hint-seen"); } catch (e) { /* private */ }
  $("#stage").addEventListener("pointerdown", () => {
    document.body.classList.add("hint-seen");
    try { localStorage.setItem("haze.stagehint", "1"); } catch (e) { /* private */ }
  }, { once: true });
  $("#vis-camera").addEventListener("click", (e) => cameraMenu(e.currentTarget));
  // Show ▾: what the 3D draws, ticked
  $("#vis-show").addEventListener("click", (e) => {
    const btn = e.currentTarget;
    const O = stage.options;
    // a switch: it stays open, so several can be turned at once; `more` opens its own choices
    const sw = (label, tip, now, flip, more) => {
      const paint = (b) => b.setAttribute("aria-checked", String(!!now()));
      const key = h("button.mi-switch", { type: "button", role: "menuitemcheckbox", title: tip, onclick: () => { flip(); paint(key); } }, h("span.mi-label", label), h("i"));
      paint(key);
      return { el: more ? h("div.mi-two", key, h("button.mi-more", { type: "button", title: more[0], "aria-label": more[0], onclick: more[1] }, icon("sliders"))) : key };
    };
    const own = (label, tip, name, usual = true) => sw(label, tip, () => (usual ? O[name] !== false : !!O[name]), () => turn(name, usual ? O[name] === false : !O[name]));
    const drawn = standardCount(), fps = $("#vis-fps");
    const close = menu(btn, [
      { head: "In the room" },
      sw("The crowd", "People on the dance floor, lit by the rig", () => O.people, () => turn("people", !O.people), ["The crowd: how many, dancing, simple or varied", () => { close(); crowdMenu(btn, keep); }]),
      own("Shadows", "The crowd, the stage and objects block the beams", "shadows"),
      own("Zones", "Dance floor, bar, VIP: each area on the floor", "zones", false),
      own("Lights only", "No room, truss, stage or crowd: just the lights and their beams", "lightsOnly", false),
      { head: "Written on it" },
      sw("Light numbers", "Every light's on the plans; the selected ones in 3D", () => O.labels !== false, () => {
        const now = O.labels === false;
        stage.setOptions({ labels: now });
        keep("plotLabels", now ? "1" : "0");
      }),
      own("Room sizes", "How wide, deep and high, on the plans", "roomSizes", false),
      own("Throw and beam size", "One light selected: how far it throws, how wide it lands", "beamInfo"),
      own("Rings to aim by", "Where a selected light points: drag its ring to aim it", "aimRings"),
      sw("Light map (lux)", "How much light lands where, in colours", () => lightMapOn(stage), () => toggleLightMap(stage)),
      "-",
      { label: "More…", sub: [
        { label: "Open a second view…", hint: "the plan in its own window (put it on another screen), the 3D here", run: () => {
          const other = stage.proj === "top" ? "per" : "top";
          window.open(`${location.pathname}?window=stage&view=${other}`, `haze-view-${other}`, "popup,width=1100,height=760");
        } },
        { label: "Layers…", hint: "hide or lock a part of the room", run: () => openLayers() },
        { label: "Colour the lights on the plans…", hint: { type: "by type", universe: "by universe" }[O.plotColour] || "one colour", run: () => colourMenu(btn, keep) },
        drawn ? { label: `Standard models (${drawn})…`, hint: `${drawn === 1 ? "1 light is" : `${drawn} lights are`} drawn by kind: get the makers' own 3D and gobos`, run: () => realBodies() }
          : { label: "The makers' 3D and gobos…", hint: "from GDTF Share, for the 3D only", run: () => realBodies() },
        sw("Frames per second", "How many pictures a second the 3D draws", () => !fps.hidden, () => { fps.hidden = !fps.hidden; keep("fps", fps.hidden ? "0" : "1"); }),
      ] },
    ]);
  });
  $("#vis-capture").addEventListener("click", (e) => menu(e.currentTarget, captureItems()));
  $("#fullscreen-btn").addEventListener("click", toggleFull);
  on("lite", updateNowPlaying);
  on("snapshot", updateNowPlaying);
}

export function toggleFull(force) {
  const on = typeof force === "boolean" ? force : !document.body.classList.contains("stage-full");
  document.body.classList.toggle("stage-full", on);
  if (stage) setTimeout(() => stage.resize(), 30);
}

function updateNowPlaying() {
  const s = state.snap;
  const box = $("#now-playing");
  if (!s) return;
  const active = (s.playbacks || []).filter((p) => p.active && p.index >= 0);
  if (!active.length) { box.hidden = true; return; }
  box.hidden = false;
  box.replaceChildren(...active.slice(0, 3).map((p) => {
    const cue = (p.stack || [])[p.index];
    const span = document.createElement("span");
    span.innerHTML = `Cue list ${p.n} <b>▶ ${cue ? (cue.name || "cue " + cue.n) : ""}</b>`;
    return span;
  }));
}

function colourMenu(btn, keep) {
  const cur = stage.options.plotColour || "plain";
  menu(btn, [["plain", "Lights in one colour"], ["type", "Colour the lights by type"], ["universe", "Colour the lights by universe"]].map(([m, l]) => ({
    label: (cur === m ? "✓ " : "   ") + l, hint: m === "plain" ? "" : "with a key",
    run: () => { stage.setPlotColour(m); keep("plotColour", m); } })));
}

const DENSITY = [["Light", 0.2], ["Medium", 0.45], ["Packed", 0.8]];

function crowdMenu(btn, keep) {
  const v = (state.snap && state.snap.venue) || {};
  const c = v.crowd || { style: "varied", density: 0.45, show: true };
  const shown = stage.options.people;
  const show = (on) => { stage.setOptions({ people: on }); keep("people", on ? "1" : "0"); };
  const pick = (what) => { if (!stage.options.people) show(true); run("venue_crowd", what); };
  const tick = (on) => (on ? "✓ " : "   ");
  menu(btn, [
    { label: tick(shown) + "Show the crowd", run: () => show(!shown) },
    { label: tick(stage.options.dance) + "Dancing", run: () => {
      stage.setOptions({ dance: !stage.options.dance });
      keep("dance", stage.options.dance ? "1" : "0");
    } },
    "-",
    // (choosing what the crowd is shows it)
    { label: tick(c.style === "simple") + "Simple figures", hint: "Plain grey, lightest to draw", run: () => pick({ style: "simple" }) },
    { label: tick(c.style !== "simple") + "Varied crowd", hint: "Clothes, heights, arms up", run: () => pick({ style: "varied" }) },
    "-",
    ...DENSITY.map(([label, d]) => ({
      label: tick(Math.abs((c.density ?? 0.45) - d) < 0.1) + label, run: () => pick({ density: d }),
    })),
  ]);
}

/** Each light model's real body from GDTF Share (the maker's 3D model,
 *  and its own gobo pictures); the profile and its channels stay exactly
 *  as they are. */
export async function realBodies(again = false) {
  toast("Looking the rig up on GDTF Share…", "", 4000);
  const d = await post("/api/gdtf/bodies", {}).catch((e) => ({ error: e.message }));
  if (d.error) {
    if ((d.code === "no_session" || d.code === "unauthorized") && !again) {
      // sign in right here, then go on (a free gdtf-share.com account)
      const { gdtfSignIn } = await import("./gdtfsignin.js");
      const ok = await gdtfSignIn(d.code === "unauthorized"
        ? "Your GDTF Share session has ended. Sign in again and the desk fetches the makers' own 3D bodies and gobos for the lights that need them."
        : "The makers' own 3D bodies and gobos come from their GDTF files on GDTF Share. Sign in and the desk fetches them for the lights that need them.");
      if (ok) return realBodies(true);
      return;
    }
    toast(d.error, "bad", 7000);
    return;
  }
  const got = (d.done || []).filter((x) => x.ok), miss = (d.done || []).filter((x) => !x.ok);
  modelSig = "";                                   // load the new bodies
  syncRig();
  toast(!(d.done || []).length ? "Every light already uses its own GDTF file"
    : `${got.length} of ${d.done.length} models now look like the real light`
      + (miss.length ? ` · not available: ${miss.map((x) => `${x.model} (${x.reason})`).join(", ")}` : ""),
  got.length ? "ok" : "", 9000);
}

// ------------------------------------------------------------ the toolbar
// The view (3D, Plan, Front, Side), Select box, what the 3D shows, and the
// menus: Camera (where you look from), Show (what is drawn), Capture.
function initVisBar() {
  const bar = $("#vis-bar");
  const wrap = $("#stage-wrap");
  // the 3D sits under the toolbar, however many rows it wraps to
  // (on the page too: a window over the 3D leaves the toolbar, and its BLACKOUT, free)
  const fit = () => { for (const el of [wrap, document.documentElement]) el.style.setProperty("--vis-h", `${Math.ceil(bar.getBoundingClientRect().height)}px`); };
  new ResizeObserver(fit).observe(bar);
  fit();
  const keep = (k, v) => { try { localStorage.setItem("haze." + k, v); } catch (e) { /* private */ } };
  const pref = (k, d) => { try { return localStorage.getItem("haze." + k) || d; } catch (e) { return d; } };
  const box = $("#vis-box");
  box.addEventListener("click", () => {
    const now = stage.setBoxSelect(!stage.boxSelect);
    box.classList.toggle("on", now);
    box.setAttribute("aria-pressed", String(now));
  });
  $$("#vis-cams button").forEach((b) => b.addEventListener("click", () => {
    stage.setProjection(b.dataset.cam);          // (Arrange works in every view)
    keep("visCam", stage.proj);
  }));
  // what the 3D shows (the engine's setting: every 3D window follows it)
  const src = $("#vis-source");
  // (Next GO: the playback in focus on the desk, which the desk window tells the engine)
  src.addEventListener("change", () => run("vis_source", { source: src.value }, { toast: true }));
  const showSource = () => {
    const v = (state.snap && state.snap.vis_source) || { source: "output" };
    if (src.value !== v.source) src.value = v.source;
    src.classList.toggle("preview", v.source !== "output");      // not what the lights do: say so
    // which playback Next GO shows: the one in focus on the dock (or a fixed one)
    const pbN = v.playback || v.focus;
    const opt = src.querySelector('option[value="next"]');
    if (opt) opt.textContent = pbN ? `Next GO (cue list ${pbN})` : "Next GO";
  };
  on("snapshot", showSource);
  showSource();
  try { stage.setLayers(JSON.parse(pref("layers", "{}"))); } catch (e) { /* none saved */ }
  stage.setPlotColour(pref("plotColour", "plain"));
  stage.setOptions({ roomSizes: pref("roomSizes", "0") === "1", beamInfo: pref("beamInfo", "1") === "1" });
  try { stage.setMeasures(JSON.parse(pref("measures", "[]"))); } catch (e) { /* none */ }
  if (pref("plotLabels", "1") === "0") stage.setOptions({ labels: false });
  // a second view (Show ▾ → Open a second view): ?window=stage&view=top
  const asked = new URLSearchParams(location.search).get("view");
  const cam = ["per", "top", "front", "side"].includes(asked) ? asked : pref("visCam", "per");
  if (cam !== "per") setTimeout(() => stage.setProjection(cam), 600);   // once the room is in
  showProjection(stage.proj);
  // pictures a second (Show ▾ → Frames per second), twice a second, dimmed while nothing moves
  const fps = $("#vis-fps");
  fps.hidden = pref("fps", "0") !== "1";
  setInterval(() => {
    if (document.hidden || fps.hidden) return;
    const idle = performance.now() - (stage._lastDraw || 0) > 1200;
    const text = `FPS: ${idle ? 0 : stage.fps}`;
    if (fps.textContent !== text) fps.textContent = text;
    fps.classList.toggle("idle", idle);
    fps.title = idle ? "Nothing is moving, so the 3D isn't drawing: it draws again the moment anything changes"
      : "How many pictures a second the 3D is drawing";
  }, 500);
}

const LAYERS = [["room", "The room", "walls, floor, stage", "plot"], ["rigging", "Trusses and stands", "truss, pipes, towers", "all"],
  ["objects", "Furniture and gear", "booth, bar, speakers, screens", "cube"], ["zones", "Areas", "dance floor, bar, keep clear", "centre"],
  ["lights", "Lights", "lock them for the show", "bulb"], ["grid", "The metre grid", "on the floor and the plan", "odd"]];

/** Layers: each part of the room shown or hidden, and locked so a click
 *  or a drag can't move it (remembered on this computer). */
export function openLayers() {
  const cur = () => stage.layers || {};
  const save = () => { try { localStorage.setItem("haze.layers", JSON.stringify(cur())); } catch (e) { /* private */ } };
  const row = ([k, label, hint, ic]) => {
    const L = { show: true, lock: false, ...(cur()[k] || {}) };
    const li = h("li", { dataset: { k } });
    const key = (what, name, says) => h("button.layer-key", { type: "button", "aria-label": `${name} ${label}`, title: says, onclick: () => { L[what] = !L[what]; stage.setLayers({ [k]: { show: L.show, lock: L.lock } }); save(); paint(); } }, icon(what === "show" ? "eye" : "lock"));
    const show = key("show", "Show", "Show or hide it"), lock = k === "grid" ? null : key("lock", "Lock", "Locked: a click or a drag can't move it");
    const paint = () => { for (const [b, w] of [[show, "show"], [lock, "lock"]]) if (b) { b.classList.toggle("on", !!L[w]); b.setAttribute("aria-pressed", String(!!L[w])); } li.classList.toggle("off", !L.show); };
    li.append(icon(ic), h("div", h("b", label), h("small", hint)), ...[show, lock].filter(Boolean));
    paint();
    return li;
  };
  modal({ title: "Layers", body: h("div.small-win", h("p", "Hide a part of the room to see past it, or lock it so it can't be moved by mistake."), h("ul.layer-list", ...LAYERS.map(row))) });
}

function showProjection(kind) {
  $$("#vis-cams button").forEach((b) => b.classList.toggle("on", b.dataset.cam === kind));
  $("#stage-wrap").dataset.cam = kind;            // (House, Haze and Exposure are for the 3D only)
}

/** A second click on the selected light: one head of a multi-head light.
 *  The programmer's Heads row picks that head (in this window and in the
 *  desk's other windows).  The same head again: the whole light. */
function pickElement(head, cell, mods) {
  const sel = (state.snap && state.snap.selected) || [];
  const same = sel.length === 1 && sel[0] === head;
  const now = (same && state.cells) || [];
  let cells = now.length === 1 && now[0] === cell ? [] : [cell];
  if (mods.add && same && state.cells && state.cells.length) {
    const cur = new Set(state.cells);
    if (cur.has(cell)) cur.delete(cell); else cur.add(cell);
    cells = [...cur].sort((a, b) => a - b);
  }
  state.pendingCells = { head, cells };
  if (!same) select([head]);
  state.cells = cells;
  stage.setCells(head, cells);
  emit("cells", { head, cells });
  try { new BroadcastChannel("haze.cells").postMessage({ head, cells }); } catch (e) { /* an old browser */ }
  if (!cells.length) { toast(`#${head}: the whole light`, "", 2500); return; }
  toast(`#${head}: head${cells.length > 1 ? "s" : ""} ${cells.join(", ")} picked - colour and settings go to ${cells.length > 1 ? "them" : "it"} only`, "", 3500);
}

// a photo of the view, or a video (Capture ▾)
function captureItems() {
  return [
    { label: "Take a photo", hint: "the view at 4K, as a PNG", run: () => {
      const url = stage.photo(3840);
      const a = document.createElement("a");
      a.href = url;
      a.download = `haze-${new Date().toISOString().slice(0, 16).replace(/[:T]/g, "-")}.png`;
      a.click();
      toast("Photo saved", "ok");
    } },
    { label: recording() ? "■ Stop recording" : "Record a video…", hint: recording() ? "and save it" : "the 3D view for the client (MP4)",
      run: () => (recording() ? stopVideo() : openVideoDialog(stage)) },
  ];
}

// the places to look from, each drawn from above: the stage at the top, the
// arrow the way you look
const ROOM = "M4 4h16v16H4z M7 4v3h10V4";
const VIEWS = [["front", `${ROOM} M12 23v-10 M9 16l3-3 3 3`, "Front", "From the front"], ["left", `${ROOM} M1 13h11 M9 10l3 3-3 3`, "House left", "From the left, as the audience sees it"],
  ["right", `${ROOM} M23 13H12 M15 10l-3 3 3 3`, "House right", "From the right, as the audience sees it"], ["back", `${ROOM} M12 1v13 M9 11l3 3 3-3`, "Back", "From behind the stage"],
  ["top", `${ROOM} M12 13.5m-3 0a3 3 0 1 0 6 0a3 3 0 1 0-6 0 M12 13.4v.2`, "Above", "Straight down, from above"], ["overview", `${ROOM} M22 22l-9-9 M13 17.5v-4.5h4.5`, "Corner", "The whole room, from a corner"],
  ["crowd", `${ROOM} M12 18.5a1.5 1.5 0 1 0 .01 0 M12 16v-5 M9.5 13l2.5-2.5 2.5 2.5`, "The crowd", "Eye level on the dance floor"], ["dj", `${ROOM} M12 8.5a1.5 1.5 0 1 0 .01 0 M12 12.5v5 M9.5 15.5l2.5 2.5 2.5-2.5`, "DJ booth", "From the DJ booth"]];

/** Camera ▾: every place to look from. */
function cameraMenu(btn) {
  const v = (state.snap && state.snap.venue) || {};
  const sel = (state.snap && state.snap.selected) || [];
  const cams = v.cameras || [];
  const vr = vrOK || stage.xrOn;
  const close = menu(btn, [
    { el: h("div.mi-views", pics("Look from", VIEWS, "", (k) => { close(); if (k === "crowd") stage.viewCrowd(); else if (k === "dj") stage.viewStage(); else stage.view(k); })) },
    { label: "Fit the whole room", run: () => stage.fitRoom() },
    { label: "Frame the selection", hint: sel.length ? "" : "the whole rig", run: () => stage.frame(sel.length ? sel : null) },
    "-",
    { label: "Through the selected light", hint: sel.length ? `light ${sel[0]}` : "pick one first",
      disabled: !sel.length, run: () => stage.lookThrough(sel[0]) },
    { label: stage.walking ? "Stop walking" : "Walk around", hint: "W A S D", run: () => {
      if (stage.walking) { stage.walk(false); return; }
      stage.walk(true, () => toast("Stopped walking"));
      toast("Walking: W A S D (or arrows) to move, Shift to run, drag to look round, Esc to stop", "", 5000);
    } },
    { label: stage.xrOn ? "Leave VR" : "Walk round in VR", disabled: !vr, hint: vr ? "" : "no headset", run: startVR },
    "-",
    ...cams.map((c) => ({ label: "★ " + c.name, run: () => stage.setCamera({ pos: c.pos, target: c.target }) })),
    { label: "Save this view…", run: async () => {
      const name = await promptBox("Save view", "Name this view", "");
      if (!name) return;
      const cam = stage.cameraState();
      const r = await run("venue_camera", { name: name.trim(), pos: cam.pos.map((n) => +n.toFixed(2)), target: cam.target.map((n) => +n.toFixed(2)) });
      if (r.ok) toast(`Saved view "${name.trim()}"`, "ok");
    } },
    cams.length ? { label: "Delete a saved view…", run: () => setTimeout(() => menu(btn, cams.map((c) => ({
      label: `Delete ${c.name}`, danger: true, run: () => run("venue_camera", { name: c.name, remove: true }, { toast: true }) }))), 0) } : null,
  ]);
}
