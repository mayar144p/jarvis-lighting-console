// The programmer: what the selected heads are being told to do.
import { run } from "../core/actions.js";
import { get } from "../core/api.js";
import { icon } from "../core/icons.js";
import { on, selected, selectionHeads, state } from "../core/store.js";
import { $, $$, h, pressNow, throttle, toast, vfader } from "../core/ui.js";
import { openLightTest } from "../shell/dialogs.js";
import { initEffects, loadFx, renderRunning } from "./effects.js";
import { wake } from "./fxpicture.js";
import { renderPools } from "./palettes.js";
import { attrState, BEAM_ROLES, loadAttributes } from "./progbeam.js";
import { renderProgCells, wireCells } from "./progcells.js";
import { COLOUR_ROLES, LED_ROLES, renderColour, wireColour } from "./progcolour.js";
import { GROUP_OF, renderProgIn, wireActs } from "./progin.js";
import { renderLooks } from "./progsave.js";
import { renderSavedFx } from "./savedfx.js";
import { openStarters } from "./starters.js";
import { initWheels, renderWheels } from "./wheels.js";

export let tab = "desk";
let intFader = null;

export const sel = () => selected();
export const hasSel = () => sel().length > 0;

export function capabilities(heads = selectionHeads()) {
  // a laser's or an effect machine's own colour / beam channels are in the
  // Laser and Special FX tabs (colour and level don't reach them): the light tabs
  // count real lights only.  Moving counts anything that pans or tilts (a
  // CO2 jet that tilts).
  const roles = new Set(), lightRoles = new Set();
  for (const hd of heads) {
    // (an effects machine with LEDs of its own - an LED CO2 jet - counts for colour and level)
    const isLight = !hd.body || !hd.body.class || hd.body.class === "light"
      || (hd.body.class === "sfx" && (hd.map || []).some((r) => LED_ROLES.has(r)));
    for (const r of hd.map || []) { roles.add(r); if (isLight) lightRoles.add(r); }
  }
  return {
    roles, lightRoles,
    position: roles.has("pan") || roles.has("tilt"),
    colour: COLOUR_ROLES.some((r) => lightRoles.has(r)),
    // mixes ANY colour: all three of red / green / blue (or of cyan /
    // magenta / yellow).  A red + green light makes red, green and yellow,
    // and nothing else: it gets its own colours, not the picker.
    mixing: ["red", "green", "blue"].every((r) => lightRoles.has(r)) || ["cyan", "magenta", "yellow"].every((r) => lightRoles.has(r)),
    beam: BEAM_ROLES.some((r) => lightRoles.has(r)),
  };
}

function applyTabVisibility() {
  const any = hasSel();
  // nothing selected: the tabs the rig can use at all (no moving heads in
  // the patch, no Position tab); an empty show shows them all
  const rig = (state.snap && state.snap.patch) || [];
  const cap = any ? capabilities() : capabilities(rig);
  const none = !any && !rig.length;
  // only SFX machines / hazers / lasers selected: no Level or colour-effect
  // tabs (they did nothing for a confetti cannon)
  const LIGHTISH = new Set(["dimmer", "shutter", "strobe", ...COLOUR_ROLES]);
  const light = [...cap.lightRoles].some((r) => LIGHTISH.has(r));
  const show = { intensity: none || light, fx: none || light || cap.position,
    position: none || cap.position, colour: none || cap.colour, beam: none || cap.beam,
    laser: any && [...cap.roles].some((r) => r.startsWith("laser_")),
    // (light by light: a laser has fx_ channels too, a fogger picked with it still gets its tab)
    sfx: any && selectionHeads().some((x) => { const m = x.map || []; return m.some((r) => r.startsWith("fx_") || r === "fog") && !m.some((r) => r.startsWith("laser_")); }) };
  $$("#prog-tabs button").forEach((b) => {
    const t = b.dataset.tab;
    const visible = show[t] === undefined ? true : show[t];
    if (b.dataset.title === undefined) b.dataset.title = b.title;   // kept while hidden
    b.hidden = !visible;
    b.title = visible ? b.dataset.title : "";
  });
  // the level strip: for lights that have a level (not a confetti cannon)
  const lvl = $("#level");
  if (lvl) lvl.hidden = !show.intensity;
  if (show[tab] === false) showTab(show.laser ? "laser" : show.sfx ? "sfx" : show.colour ? "colour" : "desk");
}

// ------------------------------------------------------------- header
function renderHeader() {
  const heads = selectionHeads();
  const box = $("#prog-sel");
  if (!heads.length) {
    box.textContent = "";
    box.title = "";
    box.classList.remove("has");
  } else {
    const types = [...new Set(heads.map((x) => (x.body && x.body.label) || x.model))];
    box.textContent = `${heads.length} light${heads.length === 1 ? "" : "s"} selected`;
    box.title = types.length === 1 ? types[0] : `${types.length} kinds: ${types.join(", ")}`;
    box.classList.add("has");
  }
  $("#prog-body").classList.toggle("disabled", !heads.length && !["fx", "desk", "position", "beam"].includes(tab));
  applyTabVisibility();
  const attrs = new Set(((state.snap && state.snap.programmer) || {}).attrs || []);
  // the same kinds as the "In the programmer" bar (GROUP_OF): a shutter is
  // Level in both, so the dot and the bar never disagree
  const pages = { intensity: "intensity", colour: "colour", position: "position", beam: "beam" };
  $$("#prog-tabs button").forEach((b) => {
    const dot = b.querySelector(".dotmark");
    const want = pages[b.dataset.tab];
    const on = !!want && [...attrs].some((r) => (GROUP_OF[r.replace(/@\d+$/, "").replace(/_fine$/, "")] || "other") === want);
    if (on && !dot) b.prepend(h("span.dotmark", { title: "The programmer holds values here" }));
    if (!on && dot) dot.remove();
  });
}

export function progValue(role) {
  const vals = ((state.snap && state.snap.programmer) || {}).values || {};
  const out = [];
  for (const n of sel()) {
    const row = vals[n] || vals[String(n)];
    if (row && row[role] !== undefined) out.push(row[role]);
  }
  return out;
}

// ---------------------------------------------------------- intensity
const sendIntensity = throttle((level) => {
  run("set_intensity", { level }, { silentError: false });
}, 60);

// A selected light whose shutter "open" value nobody knows moves and takes
// its colour but may give no light at Full: said in a line of its own, with
// the way to put it right (by hand: the Beam tab's Strobe).
function renderMayStayDark() {
  const line = $("#prog-dark");
  if (!line) return;
  const bad = selectionHeads().filter((x) => x.gate && !x.gate.known && !x.tested);
  line.hidden = !bad.length;
  const key = bad.map((x) => x.head_no).join();
  if (line.dataset.key === key) return;
  line.dataset.key = key;
  if (!bad.length) { line.replaceChildren(); return; }
  const kinds = [...new Set(bad.map((x) => x.model))];
  line.replaceChildren(icon("warn"),
    h("span", h("b", kinds.length > 2 ? `${kinds.length} kinds of light` : kinds.join(" and ")), " may stay dark at Full", h("i", ": Haze doesn't know what opens the shutter. "
      + (kinds.length > 1 ? "Test each kind once." : "One test on the real light settles it."))),
    h("button.btn.small", { type: "button", title: "Haze doesn't know what opens its shutter: one test on the real light settles it", onclick: () => openLightTest(bad[0]) }, kinds.length > 1 ? `Test the ${bad[0].model}…` : "Find what opens it…"));
}

function renderGate() {
  renderMayStayDark();
  const box = $("#int-gate");
  const sel = selectionHeads();
  const heads = sel.filter((x) => !(x.map || []).includes("dimmer")
    && (x.map || []).some((r) => r === "shutter" || r === "strobe"));
  // every selected light is one whose brightness is only its shutter (no
  // dimmer, no colour mixing to dim with): the fader would do nothing, so
  // the shutter leads, as big buttons
  const gateOnly = heads.length > 0 && heads.length === sel.length
    && sel.every((x) => !(x.map || []).some((r) => ["red", "green", "blue", "white", "zone_dimmer"].includes(r)));
  $(".big-fader-row").hidden = gateOnly;
  box.classList.toggle("gate-only", gateOnly);
  box.hidden = !heads.length;
  if (!heads.length) { box.dataset.key = ""; return; }
  const role = (heads[0].map || []).includes("shutter") ? "shutter" : "strobe";
  const vals = heads.map((x) => (((state.snap && state.snap.programmer) || {}).values || {})[x.head_no]).map((r) => r && r[role]);
  const now = vals.every((v) => v === undefined) ? "" : vals.every((v) => v === 0) ? "closed" : vals.every((v) => v > 0) ? "open" : "mixed";
  const key = [heads.map((x) => x.head_no).join(","), gateOnly, now].join("|");
  if (box.dataset.key === key) return;
  box.dataset.key = key;
  const nums = heads.map((x) => x.head_no);
  const cls = gateOnly ? "button.btn.gate-btn" : "button.chip";
  const what = role === "shutter" ? "shutter" : "strobe channel";
  // (the column is narrow: a word over the two keys, the sentence on hover)
  const why = gateOnly
    ? `${heads.length === 1 ? "This light has" : "These lights have"} no dimmer: its ${what} turns it on and off.`
    : `${heads.length === 1 ? "1 light has" : `${heads.length} lights have`} no dimmer - the fader dims ${heads.length === 1 ? "its" : "their"} colour. ${heads.length === 1 ? "Its" : "Their"} ${what}:`;
  box.title = why;
  box.replaceChildren(h("span.muted.small", gateOnly ? why : (role === "shutter" ? "Shutter" : "Strobe ch.")),
    h(cls + (now === "open" ? ".on" : ""), { onclick: async () => {
      const a = await get("/api/console/attributes?heads=" + nums.join(","));
      const at = (a.pages || []).flatMap((p) => p.attrs || []).find((x) => x.role === role);
      run("set_attribute", { attribute: role, value: at && at.open !== undefined ? at.open : 255, heads: nums });
    } }, gateOnly ? "On (open)" : "Open"),
    h(cls + (now === "closed" ? ".on" : ""), { onclick: () => run("set_attribute", { attribute: role, value: 0, heads: nums }) },
      gateOnly ? "Off (closed)" : "Closed"),
    gateOnly ? h("span.muted.small", "Strobe speeds and effects are on the Beam tab.") : null);
}

function renderIntensity() {
  renderGate();
  const vals = progValue("dimmer");
  const num = $("#int-num");
  num.classList.remove("mix");
  if (!vals.length) {
    intFader.set(0, { idle: true });
    num.textContent = "–";
    return;
  }
  const mixed = new Set(vals).size > 1;
  intFader.set(vals[0], { mixed });
  num.textContent = mixed ? `${Math.min(...vals)}–${Math.max(...vals)}` : String(vals[0]);
  num.classList.toggle("mix", mixed);
}

// ------------------------------------------------------------------ tabs
function showTab(name) {
  tab = name;
  renderWheels(name);
  $$("#prog-tabs button").forEach((b) => b.setAttribute("aria-selected", String(b.dataset.tab === name)));
  $$("#prog-body .tab-pane").forEach((p) => { p.hidden = p.dataset.pane !== name; });
  renderHeader();
  renderProgCells();                               // (the tilt per head shows on Position)
  if (["beam", "colour", "position"].includes(name)) loadAttributes();
  renderMayStayDark();
  if (name === "fx") { loadFx(); wake(); }
  if (["colour", "position", "beam"].includes(name)) renderLooks(true);   // (each family's palettes)
  if (name === "desk") { renderLooks(true); renderPools(true); renderSavedFx(true); wake(); }
  if (name === "colour") renderColour();
  if (name === "laser" || name === "sfx") {
    loadAttributes();
    import("./fxpanel.js").then((m) => m.renderFxPane(name, attrState));
  }
  try { localStorage.setItem("haze.progtab", name); } catch (e) { /* ignore */ }
}

export function initProgrammer() {
  // every tab sizes its big parts (fader, colour wheel, map, pad) from the
  // height there is: app.css --ph
  const body = $("#prog-body");
  if (body && window.ResizeObserver) new ResizeObserver(() => body.style.setProperty("--ph", `${body.clientHeight}px`)).observe(body);
  wireActs();
  intFader = vfader($("#int-fader"), { min: 0, max: 100, onInput: (v) => { $("#int-num").textContent = String(v); sendIntensity(v); } });
  // Full and Out under the level
  // (they act when touched, and the level shows it at once)
  const level = (v) => { if (!hasSel()) { toast("Select lights first"); return; } intFader.set(v); $("#int-num").textContent = String(v); sendIntensity(v); };
  pressNow($("#int-full"), () => level(100));
  pressNow($("#int-out"), () => level(0));
  // double-click the level bar: full (drag it for the rest)
  $("#int-fader").addEventListener("dblclick", () => { if (!hasSel()) { toast("Select lights first"); return; } sendIntensity(100); });
  $("#locate-btn").addEventListener("click", () => run("locate"));
  const hl = $("#hl-btn");
  hl.addEventListener("click", (e) => {
    const cur = (state.snap && state.snap.highlight) || {};
    run("highlight", { state: !cur.on, solo: e.shiftKey || (cur.on ? cur.solo : false) }, { toast: true });
  });
  // (shown only while it is on, lit, to turn it off: the Lights ⋯ and H turn it on)
  const syncHl = () => {
    const cur = (state.snap && state.snap.highlight) || {};
    hl.hidden = !cur.on;
    hl.textContent = cur.on && cur.solo ? "Solo" : "Highlight";
  };
  on("snapshot", syncHl);

  wireColour();
  $("#look-search").addEventListener("input", () => renderLooks(true));
  $("#starters-btn").addEventListener("click", openStarters);
  $$("#prog-tabs button").forEach((b) => b.addEventListener("click", () => showTab(b.dataset.tab)));
  initWheels();
  initEffects();
  // the desk opens on Saved (looks, colours, positions, beams) every time
  showTab("desk");

  const refresh = () => {
    renderHeader();
    renderProgIn();
    renderProgCells();
    renderIntensity();
    if (tab === "colour") renderColour();
    if (tab === "fx") renderRunning();
    if (["colour", "position", "beam", "desk"].includes(tab)) renderLooks();
    if (tab === "desk") { renderPools(); renderSavedFx(); }
  };
  on("snapshot", () => {
    refresh();
    if (["beam", "colour", "position", "laser", "sfx"].includes(tab)) loadAttributes();
  });
  on("lite", refresh);
  on("selection", () => {
    refresh();
    if (["beam", "colour", "position", "laser", "sfx"].includes(tab)) loadAttributes();
  });
  on("looks", () => { renderProgCells(); });
  wireCells();
}
