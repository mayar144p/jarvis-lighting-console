// Dialogs about one light: movement-speed calibration, a light test,
// requesting a fixture, and a fixture made by hand.

import { get, post } from "../core/api.js";
import { patch, outputState } from "../core/store.js";
import { run } from "../core/actions.js";
import { h, modal, toast, confirmBox } from "../core/ui.js";
import { openChannels } from "../shell/dialogs.js";
import { dropZone } from "../core/dropzone.js";
import { lightFace, notLive, roleWord } from "./lightwin.js";
import { fold } from "../room/itemform.js";
import { lightPic } from "./lightpics.js";
import { icon } from "../core/icons.js";

// ===================================================== movement speed
// Time the REAL light, so the visualiser moves it at the same pace: the
// light sweeps pan (then tilt) end to end at top speed and you tap when
// it stops.  Saved per fixture model, so every head of it matches.
const REACTION_S = 0.2;          // a tap lands about this late
export async function openMotionCalibration(hd) {
  const head = hd.head_no;
  const got = await run("motion_get", { head }, { silentError: true });
  if (!got.ok) { toast(got.error || "This fixture cannot be calibrated", "bad"); return; }
  const axes = got.axes || [];
  if (!axes.length) { toast("This fixture has no pan or tilt", "bad"); return; }
  const taps = { pan: [], tilt: [] };
  const inputs = {};
  let t0 = 0;
  let axis = axes[0];
  let phase = "idle";                       // idle -> ready -> timing
  const stepText = h("p.lw-q");
  const count = h("small.lw-step");
  const big = h("button.btn.primary.cal-big");
  const result = h("div.muted.small");
  const fields = h("div.cal-times", ...axes.map((ax) => {
    inputs[ax] = h("input.num", { type: "number", min: 0.2, max: 60, step: 0.1,
      value: got.motion && got.motion[ax + "_s"] ? got.motion[ax + "_s"] : "", placeholder: "usual" });
    return h("label.field", h("span", `All the way ${ax === "pan" ? "round" : "over"}`), h("div.rec-unit", inputs[ax], h("i", "s")));
  }));
  const axisPick = h("div.seg", ...axes.map((ax) => h("button", {
    type: "button", dataset: { ax }, onclick: () => { axis = ax; reset(); },
  }, ax === "pan" ? "Side to side" : "Up and down")));
  // the sweep, drawn: the needle waits at one end, goes over while it is
  // being timed, and rests where it stopped
  const needle = h("i"), dial = h("div.cal-dial", needle, h("span"));

  const avg = (list) => list.reduce((a, b) => a + b, 0) / list.length;
  function render() {
    [...axisPick.children].forEach((b) => b.classList.toggle("on", b.dataset.ax === axis));
    dial.dataset.phase = phase;
    needle.style.transitionDuration = phase === "timing" ? `${+inputs[axis].value || (axis === "pan" ? 3 : 2)}s` : ".3s";
    dial.lastChild.textContent = taps[axis].length ? `${avg(taps[axis]).toFixed(1)} s` : "";
    count.textContent = `Step ${{ idle: 1, ready: 2, timing: 3 }[phase]} of 3`;
    if (phase === "idle") {
      stepText.textContent = "Send the light to one end, and wait until the real one has stopped moving.";
      big.textContent = "Go to the start";
    } else if (phase === "ready") {
      stepText.textContent = "Press Go and watch the real light: it goes all the way to the other end, as fast as it can.";
      big.textContent = "Go";
    } else {
      stepText.textContent = "Tap the moment the real light stops.";
      big.textContent = "It stopped";
    }
    const n = taps[axis].length;
    result.textContent = n ? `Timed at ${taps[axis].map((x) => x.toFixed(2)).join(" s and ")} s${n < 2 ? ": once more makes it surer" : `, so ${avg(taps[axis]).toFixed(2)} s`}.` : "";
  }
  function reset() { phase = "idle"; render(); }
  big.addEventListener("click", async () => {
    if (phase === "idle") {
      const r = await run("motion_test", { head, axis, to: "start" });
      if (r.ok) { phase = "ready"; render(); }
    } else if (phase === "ready") {
      phase = "timing";
      render();
      t0 = performance.now();
      const r = await run("motion_test", { head, axis, to: "end" });
      if (!r.ok) reset();
    } else {
      const s = Math.max(0.2, (performance.now() - t0) / 1000 - REACTION_S);
      taps[axis].push(s);
      inputs[axis].value = avg(taps[axis]).toFixed(2);
      reset();
    }
  });
  const body = h("div.lw",
    h("aside", lightFace(hd, `saved for every ${hd.model}`), fields),
    h("div.lw-main", notLive("Nothing is being sent, so the real light won't move. Or type the times in from a stopwatch."),
      axisPick, h("div.cal-now", dial, h("div", count, stepText)), big, result,
      h("p.muted.small", "So the 3D moves this light at the pace of the real one. It goes back to what it was doing when you close this.")));
  const close = modal({
    title: "Calibrate movement speed", body, wide: true,
    foot: [
      h("button.btn", { onclick: async () => { await run("motion_set", { head, clear: true }, { toast: true }); close(); } }, "Back to the usual"),
      h("span.grow"),
      h("button.btn", { onclick: () => close() }, "Cancel"),
      h("button.btn.primary", { onclick: async () => {
        const params = { head };
        for (const ax of axes) if (inputs[ax].value) params[ax + "_s"] = +inputs[ax].value;
        const r = await run("motion_set", params, { toast: true });
        if (r.ok) close();
      } }, "Save"),
    ],
    onClose: () => run("motion_test_end", { head }, { silentError: true }),
  });
  render();
}

// ===================================================== light output
// How much light a model puts out decides how bright its beam and its pool
// are in the 3D (a small LED PAR next to a big spot).  From its fixture
// file when the file says; otherwise an estimate from its wattage - this
// is where it gets corrected from the data sheet.  Saved per model.
export async function openLightOutput(hd) {
  const head = hd.head_no;
  const got = await run("output_get", { head }, { silentError: true });
  if (!got.ok) { toast(got.error || "This light has no output to set", "bad"); return; }
  const p = got.photo || {};
  const from = { file: "from its fixture file", yours: "as you set it", estimate: p.watts ? `worked out from its ${p.watts} W` : "the usual for its kind" }[p.lm_from] || "";
  const lm = h("input.num", { type: "number", min: 50, max: 80000, step: 50, value: p.lm || "" });
  const deg = (r) => `${r[0]}°${r[1] !== r[0] ? ` to ${r[1]}°` : ""}`;
  const beam = h("input.num", { type: "number", min: 0.5, max: 170, step: 0.5, value: p.beam || "", placeholder: "file" });
  // where it stands among lights people know, on a scale that doubles
  const place = (v) => Math.max(0, Math.min(100, Math.log(v / 500) / Math.log(80) * 100));
  const mark = h("i"), scale = h("div.lo-scale", mark, ...[[1000, "small PAR"], [4000, "club spot"], [12000, "touring wash"], [35000, "arena beam"]].map(([v, t]) => h("span", { style: { left: `${place(v)}%` } }, h("small", t))));
  const show = () => { mark.style.width = `${place(+lm.value || p.lm || 500)}%`; };
  lm.addEventListener("input", show);
  show();
  const close = modal({
    title: `Light output: ${hd.model}`,
    wide: true,
    body: h("div.lw", h("aside", lightFace(hd, `now ${p.lm} lumens, ${from}`)),
      h("div.lw-main", h("p.lw-q", `How bright every ${hd.model} is in the 3D: its beam in the haze, and the light it puts on the floor.`),
        h("label.field", h("span", "Light output"), h("div.rec-unit", lm, h("i", "lumens"))), scale,
        h("label.field", h("span", "Beam angle"), h("div.rec-unit", beam, h("i", `degrees. ${p.lens ? `Its file says ${deg(p.lens)}` : `Usual for a ${got.kind.toLowerCase()}: ${deg(got.type_beam)}`}`))),
        h("p.muted.small", "The maker's data sheet has the lumens, as \"luminous flux\". A light with a zoom follows its zoom, unless you set an angle here."))),
    foot: [
      h("button.btn", { onclick: async () => { await run("output_set", { head, clear: true }, { toast: true }); close(); } }, "Back to the fixture file"),
      h("span.grow"),
      h("button.btn", { onclick: () => close() }, "Cancel"),
      h("button.btn.primary", { onclick: async () => {
        const r = await run("output_set", { head, lumens: lm.value ? +lm.value : null, beam: beam.value ? +beam.value : null }, { toast: true });
        if (r.ok) close();
      } }, "Save"),
    ],
  });
}

// ================================================= fixture from a manual
// Any light or effect no library has: paste the DMX chart or drop the
// manual's PDF, check the table, save.  Nothing is stored until Save.
const FIXTURE_FUNCTIONS = ["dimmer", "dimmer fine", ...["red", "green", "blue", "white", "amber", "uv", "cyan", "magenta", "yellow"].flatMap((c) => [c, `${c} fine`]),
  "pan", "pan fine", "tilt", "tilt fine", "pan/tilt speed", "shutter", "strobe", "colour wheel", "colour macro",
  "gobo wheel", "gobo rotation", "gobo rotation fine", "prism", "zoom", "zoom fine", "focus", "focus fine", "frost", "iris", "iris fine",
  "fx fire", "fx arm", "fx fan", "fog output", "fx height", "fx mode",
  "laser output", "laser pattern", "laser size", "laser rotation", "laser x", "laser y", "laser speed", "laser colour", "laser beam",
  "setting", "unused"];
const FIXTURE_TYPES = [["light", "Light"], ["laser", "Laser"], ["confetti", "Confetti"], ["co2", "CO2 jet"],
  ["flame", "Flame"], ["spark", "Spark fountain"], ["fog", "Fog"], ["haze", "Haze"], ["bubble", "Bubbles"],
  ["snow", "Snow"], ["other", "Other effect"]];

async function pdfText(file) {
  const pdfjs = await import("/vendor/pdfjs/pdf.min.mjs");
  pdfjs.GlobalWorkerOptions.workerSrc = "/vendor/pdfjs/pdf.worker.min.mjs";
  const doc = await pdfjs.getDocument({ data: await file.arrayBuffer() }).promise;
  const pages = [];
  for (let i = 1; i <= Math.min(doc.numPages, 60); i++) {
    const page = await doc.getPage(i);
    const tc = await page.getTextContent();
    // rebuild lines from the text runs' y positions
    const rows = new Map();
    for (const it of tc.items) {
      const y = Math.round(it.transform[5]);
      rows.set(y, (rows.get(y) || "") + (rows.has(y) ? " " : "") + it.str);
    }
    pages.push([...rows.entries()].sort((a, b) => b[0] - a[0]).map(([, t]) => t).join("\n"));
  }
  return pages.join("\n");
}

/** "Request a fixture": a light no library has yet.  Fills in the desk's
 *  GitHub request form (brand, model, mode, the manual's link) and opens
 *  it - pressing Submit there needs a GitHub account. */
export function requestFixture(q = "") {
  const words = String(q || "").trim().split(/\s+/).filter(Boolean);
  const maker = h("input", { type: "text", placeholder: "Chauvet", value: words[0] || "" });
  const model = h("input", { type: "text", placeholder: "Intimidator Wave 360 IRC", value: words.slice(1).join(" ") });
  const mode = h("input", { type: "text", placeholder: "14-channel" });
  const link = h("input", { type: "url", placeholder: "https://... (the manual or DMX chart)", style: { width: "100%" } });
  const note = h("textarea", { rows: 3, placeholder: "Anything else: a similar light that almost works, what it's for" });
  const go = async () => {
    if (!maker.value.trim() && !model.value.trim()) { toast("Say which light: its brand and model", "bad"); return; }
    const qs = new URLSearchParams({ maker: maker.value, model: model.value, mode: mode.value, link: link.value, note: note.value });
    const d = await get("/api/fixtures/request?" + qs).catch((e) => ({ error: e.message }));
    if (d.error) { toast(d.error, "bad"); return; }
    window.open(d.url, "_blank", "noopener");
    toast("The request opened in your browser: press Submit there. The manual's PDF can be dragged in.", "ok");
    close();
  };
  const close = modal({
    title: "Request a fixture",
    body: h("div.form-grid",
      h("p.muted.small", { style: { gridColumn: "1 / -1", margin: 0 } },
        "For a light none of the libraries has. This opens a filled-in request on the desk's GitHub page; once it is added, it arrives with the next update. Can't wait? ",
        h("b", "From its manual…"), " adds it yourself now."),
      h("label.field", h("span", "Brand"), maker),
      h("label.field", h("span", "Model"), model),
      h("label.field", h("span", "DMX mode"), mode),
      h("label.field", { style: { gridColumn: "1 / -1" } }, h("span", "Link to the manual"), link),
      h("label.field", { style: { gridColumn: "1 / -1" } }, h("span", "Note"), note)),
    foot: [h("button.btn", { onclick: () => close() }, "Cancel"), h("button.btn.primary", { onclick: go }, "Open the request")],
  });
  setTimeout(() => (maker.value ? model : maker).focus(), 50);
}


// The fixture's modes as an editable table: each channel's name, what it
// does and its values; channels added, removed and moved, modes added and
// removed.  Edits the draft in place (manual review and Build it yourself).
function parseRanges(text) {
  return String(text || "").split("\n").map((ln) => /^\s*(\d{1,3})\s*[-–]\s*(\d{1,3})\s*(.*)$/.exec(ln)).filter(Boolean)
    .map((x) => [+x[1], +x[2], x[3].trim()]);
}
const FN_LABEL = (f) => ({ "fx fire": "fire / shoot (effect)", "fx arm": "arm / safety (effect)", "fog output": "fog output",
  "setting": "a setting (own values)", "unused": "nothing", "dimmer": "level (dimmer)" }[f] || f);
const fnWord = (f) => { const w = FN_LABEL(f); return w === "uv" ? "UV" : w.replace(/^./, (x) => x.toUpperCase()); };
const QUICK = [["Level", "dimmer"], ["Red", "red"], ["Green", "green"], ["Blue", "blue"], ["White", "white"], ["Pan", "pan"], ["Tilt", "tilt"], ["Strobe", "strobe"]];

/** `kinds`: the kind is asked here too; `changed`: after a channel or a mode came or went. */
export function modesEditor(draft, { kinds = true, changed = null } = {}) {
  const box = h("div.man-editor");
  const paint = () => {
    const type = h("select.select", { "aria-label": "Kind of fixture" }, ...FIXTURE_TYPES.map(([k, l]) => h("option", { value: k }, l)));
    type.value = draft.type || "light";
    type.addEventListener("change", () => { draft.type = type.value; });
    const modes = draft.modes.map((m, mi) => {
      const name = h("input", { type: "text", value: m.name, style: { width: "160px" }, "aria-label": "Mode name" });
      name.addEventListener("input", () => { m.name = name.value; });
      const rows = m.channels.map((c, i) => {
        const nm = h("input", { type: "text", value: c.name, placeholder: "e.g. Dimmer", "aria-label": `Channel ${i + 1} name` });
        nm.addEventListener("input", () => { c.name = nm.value; });
        const fn = h("select.select", { "aria-label": `Channel ${i + 1} does` }, ...FIXTURE_FUNCTIONS.map((f) => h("option", { value: f }, fnWord(f))));
        fn.value = c.function;
        fn.addEventListener("change", () => { c.function = fn.value; if (!nm.value.trim()) { nm.value = c.name = fn.value.replace(/\b\w/g, (x) => x.toUpperCase()); } });
        const rg = h("textarea", { rows: Math.min(4, Math.max(1, (c.ranges || []).length)), placeholder: "all of it", title: "Only where the numbers matter: one range a line, e.g. 0-9 Off",
          "aria-label": `Channel ${i + 1} values` });
        rg.value = (c.ranges || []).map(([lo, hi, l]) => `${lo}-${hi} ${l}`).join("\n");
        rg.addEventListener("change", () => { c.ranges = parseRanges(rg.value); });
        const move = (d) => { const j = i + d; if (j < 0 || j >= m.channels.length) return; [m.channels[i], m.channels[j]] = [m.channels[j], m.channels[i]]; paint(); };
        return h("tr", h("td.mono", i + 1), h("td", nm), h("td", fn), h("td", rg),
          h("td.man-rowbtns",
            h("button.btn.small.ghost", { type: "button", title: "Move up", "aria-label": `Move channel ${i + 1} up`, disabled: i === 0, onclick: () => move(-1) }, "▲"),
            h("button.btn.small.ghost", { type: "button", title: "Move down", "aria-label": `Move channel ${i + 1} down`, disabled: i === m.channels.length - 1, onclick: () => move(1) }, "▼"),
            h("button.btn.small.ghost", { type: "button", title: "Remove this channel", "aria-label": `Remove channel ${i + 1}`, onclick: () => { m.channels.splice(i, 1); paint(); } }, "✕")));
      });
      return h("div.man-mode",
        h("div.man-mode-head", h("label.field.inline", h("span", "Mode"), name),
          h("span.muted.small", `${m.channels.length} channel${m.channels.length === 1 ? "" : "s"}`),
          draft.modes.length > 1 ? h("button.btn.small.ghost", { type: "button", onclick: () => { draft.modes.splice(mi, 1); paint(); } }, "Remove this mode") : null),
        m.channels.length ? h("table.chan-table", h("thead", h("tr", h("th", ""), h("th", "Name"), h("th", "What it does"), h("th", "Values, if they matter"), h("th", ""))),
          h("tbody", ...rows)) : h("div.empty-note", h("b", "Add the first channel"), h("p", "In the order of the light's manual, its menu or the sticker on it.")),
        h("div.man-add", h("button.btn.small", { type: "button", onclick: () => { m.channels.push({ name: "", function: "dimmer", ranges: [] }); paint(); } }, "+ Add a channel"),
          ...QUICK.map(([l, f]) => h("button.chip", { type: "button", title: `Add a channel: ${l}`, onclick: () => { m.channels.push({ name: l, function: f, ranges: [] }); paint(); } }, l))));
    });
    box.replaceChildren(
      kinds ? h("div.form-grid", h("label.field", h("span", "Kind of fixture"), type)) : "",
      ...modes,
      h("div.row-btns", h("button.btn.small.ghost", { type: "button", title: "Another DMX mode of the same light (set on the light's own menu)",
        onclick: () => { draft.modes.push({ name: `Mode ${draft.modes.length + 1}`, channels: [] }); paint(); } }, "+ Add another mode")));
    if (changed) changed();
  };
  paint();
  return box;
}

// Starting points for Build it yourself: the usual layouts, to adjust
const R = (...rows) => rows;
const pixels = (n) => Array.from({ length: n }, (_, i) => [["Red", "red"], ["Green", "green"], ["Blue", "blue"]]
  .map(([c, f]) => [`Zone ${i + 1} ${c}`, `zone ${i + 1} ${f}`])).flat();
const STARTS = [
  ["empty", "Nothing: I'll add every channel", "light", []],
  ["dim", "Dimmer only (1 ch)", "light", [["Dimmer", "dimmer"]]],
  ["rgb", "RGB PAR (3 ch)", "light", [["Red", "red"], ["Green", "green"], ["Blue", "blue"]]],
  ["rgbw", "RGBW PAR (4 ch)", "light", [["Red", "red"], ["Green", "green"], ["Blue", "blue"], ["White", "white"]]],
  ["drgbs", "Dimmer + RGB + strobe (5 ch)", "light", [["Dimmer", "dimmer"], ["Red", "red"], ["Green", "green"], ["Blue", "blue"],
    ["Strobe", "strobe", R([0, 9, "No strobe"], [10, 255, "Strobe slow to fast"])]]],
  ["hex", "RGBWA+UV (6 ch)", "light", [["Red", "red"], ["Green", "green"], ["Blue", "blue"], ["White", "white"], ["Amber", "amber"], ["UV", "uv"]]],
  ["spot", "Moving head spot (10 ch)", "light", [["Pan", "pan"], ["Pan fine", "pan fine"], ["Tilt", "tilt"], ["Tilt fine", "tilt fine"],
    ["Pan/tilt speed", "pan/tilt speed"], ["Dimmer", "dimmer"],
    ["Shutter", "shutter", R([0, 7, "Closed"], [8, 15, "Open"], [16, 255, "Strobe slow to fast"])],
    ["Colour wheel", "colour wheel"], ["Gobo wheel", "gobo wheel"], ["Prism", "prism"]]],
  ["wash", "Moving head wash (12 ch)", "light", [["Pan", "pan"], ["Pan fine", "pan fine"], ["Tilt", "tilt"], ["Tilt fine", "tilt fine"],
    ["Pan/tilt speed", "pan/tilt speed"], ["Dimmer", "dimmer"],
    ["Shutter", "shutter", R([0, 7, "Closed"], [8, 15, "Open"], [16, 255, "Strobe slow to fast"])],
    ["Red", "red"], ["Green", "green"], ["Blue", "blue"], ["White", "white"], ["Zoom", "zoom"]]],
  // pixel panels and bars: a red, green and blue per cell (Zone 1 Red...)
  ["px5", "LED panel 5 x 5 pixels, RGB (75 ch)", "light", pixels(25)],
  ["px6", "LED panel 6 x 6 pixels, RGB (108 ch)", "light", pixels(36)],
  ["px8", "LED panel 8 x 8 pixels, RGB (192 ch)", "light", pixels(64)],
  ["pxbar", "Pixel bar, 16 cells RGB (48 ch)", "light", pixels(16)],
  ["strobe", "Strobe (2 ch)", "light", [["Dimmer", "dimmer"], ["Strobe", "strobe", R([0, 9, "No strobe"], [10, 255, "Strobe slow to fast"])]]],
  ["fog", "Fog / haze machine (1 ch)", "fog", [["Fog output", "fog output", R([0, 9, "Off"], [10, 255, "Output low to high"])]]],
  ["fx", "Confetti / CO2 / sparks (1 ch)", "confetti", [["Fire", "fx fire", R([0, 9, "Off"], [10, 255, "Fire"])]]],
  // the usual cold spark machine: heater (its own switch), spray low / high, cleaning (never fired by a show)
  ["spark3", "Cold spark machine (3 ch: preheat, spray, clean)", "spark", [
    ["Preheating", "fx arm", R([0, 99, "Preheating Off"], [100, 255, "Preheating On"])],
    ["Spraying", "fx fire", R([0, 50, "Stop Spraying Effect"], [51, 180, "Low-Level Spraying"], [181, 255, "High-Level Spraying"])],
    ["Remove Preheating Consumables", "setting", R([0, 99, "No Function"], [100, 255, "Remove Preheating Consumables"])]]],
];

/** Build it yourself: a fixture no library has and with no manual to read -
 *  its brand, model, kind and every channel typed in (or a starting point
 *  adjusted).  Saved through the same checks as one read from a manual. */
/** `from`: a light to go on with.  `doubts`: what to look at in it; `save(draft)`:
 *  who keeps it (the Copilot's chat, which then says so). */
export function openFixtureBuilder(onSaved, from = null, { title = "Build a fixture yourself", doubts = [], save: keeps = null } = {}) {
  const draft = from ? JSON.parse(JSON.stringify(from)) : { manufacturer: "", model: "", type: "light", modes: [{ name: "Mode 1", channels: [] }] };
  // (names the manual didn't give are left to be filled in)
  if (draft.manufacturer === "Unknown") draft.manufacturer = "";
  if (draft.model === "Fixture") draft.model = "";
  const maker = h("input", { type: "text", placeholder: "e.g. Generic", value: draft.manufacturer || "" });
  const model = h("input", { type: "text", placeholder: "e.g. 7x10W RGBW PAR", value: draft.model || "" });
  const start = h("select.select", ...STARTS.map(([k, l]) => h("option", { value: k }, l)));
  const save = h("button.btn.primary", { type: "button", onclick: async () => {
    if (!maker.value.trim() || !model.value.trim()) { toast("Give the maker and the name, so you can find it later", "bad"); (maker.value.trim() ? model : maker).focus(); return; }
    const empty = draft.modes.findIndex((m) => !m.channels.length);
    if (empty >= 0) { toast(`${draft.modes[empty].name || "A mode"} has no channels: add one, or remove the mode`, "bad"); return; }
    draft.manufacturer = maker.value.trim();
    draft.model = model.value.trim();
    const d = keeps ? await keeps(draft) : await post("/api/fixtures/from_manual/save", { draft }).catch((e) => ({ error: e.message }));
    if (d.error) { if (!keeps) toast(d.error, "bad"); return; }
    if (!keeps) toast(d.summary, "ok");
    close();
    if (onSaved) onSaved(d.fixture);
  } }, "Save to library");
  const editorBox = h("div");
  const paintEditor = () => editorBox.replaceChildren(modesEditor(draft, { kinds: false, changed: () => { save.disabled = !draft.modes.some((m) => m.channels.length); } }));
  // what it is, by its picture
  const kinds = h("div.kind-tiles", { role: "group", "aria-label": "Kind of fixture" });
  const paintKinds = () => { for (const b of kinds.children) { const on = b.dataset.k === draft.type; b.classList.toggle("on", on); b.setAttribute("aria-pressed", String(on)); } };
  kinds.append(...FIXTURE_TYPES.map(([k, l]) => h("button", { type: "button", dataset: { k }, onclick: () => { draft.type = k; paintKinds(); } },
    lightPic({ body: { type: { light: "par", fog: "atmos", haze: "atmos", bubble: "atmos", snow: "atmos", other: "sfx" }[k] || k } }), h("span", l))));
  start.addEventListener("change", async () => {
    const [, label, type, chans] = STARTS.find((s) => s[0] === start.value);
    const m = draft.modes[0];
    if (m.channels.length && !(await confirmBox("Start from this?", `Mode 1's channels are replaced with ${label}.`, { ok: "Replace", pic: "sliders" }))) { start.value = "empty"; return; }
    draft.type = type;
    m.channels = chans.map(([name, fn, ranges]) => ({ name, function: fn, ranges: (ranges || []).map((r) => [...r]) }));
    if (/^Mode \d+$/.test(m.name) || !m.name) m.name = chans.length ? `${chans.length}-channel` : "Mode 1";
    paintKinds();
    paintEditor();
  });
  paintKinds();
  paintEditor();
  const close = modal({
    title, wide: true,
    body: h("div.build",
      doubts.length ? h("div.ai-doubts", h("b", icon("warn"), "Look at these before you save it"), h("ul", ...doubts.map((t) => h("li", t)))) : null,
      h("div.build-what",
        h("label.field", h("span", "Maker"), maker), h("label.field", h("span", "Name"), model),
        h("div.field", h("span", "Kind"), kinds)),
      h("div.build-chans", from ? null : h("label.field", h("span", "Start from the nearest layout"), start), editorBox)),
    foot: [h("span.muted.small.grow", "Saved to your library like any other fixture; then add it to the rig."),
      h("button.btn", { onclick: () => close() }, "Cancel"), save],
  });
  setTimeout(() => maker.focus(), 50);
}

export function openManualFixture(onSaved) {
  const maker = h("input", { type: "text", placeholder: "e.g. Chauvet DJ" });
  const model = h("input", { type: "text", placeholder: "e.g. Funfetti Shot" });
  const text = h("textarea", { rows: 7, placeholder: "Or paste its DMX chart here, e.g.\n1 Off/On\n000-009 Off\n010-255 On" });
  const status = h("div.muted.small");
  const review = h("div.man-review");
  let draft = null;
  let given = null;                                       // {f, data}: a PDF, or a photo of the chart
  const file = dropZone({ accept: ".pdf,.txt,image/*", title: "Drop its manual here", hint: "a PDF, or a photo of the page with the DMX chart", onFile: async (f) => {
    if (/\.txt$/i.test(f.name)) { given = null; text.value = await f.text(); }
    else {
      given = { f, data: await new Promise((ok, no) => { const r = new FileReader(); r.onload = () => ok(r.result); r.onerror = () => no(r.error); r.readAsDataURL(f); }) };
      text.value = "";
    }
    readBtn.click();
    return "Press to choose another";
  } });
  const readBtn = h("button.btn.primary", {
    onclick: async () => {
      status.textContent = "Reading the DMX chart…";
      const read = () => post("/api/fixtures/from_manual", { text: text.value, file: text.value.trim() || !given ? null : given.data, manufacturer: maker.value, model: model.value }).catch((e) => ({ error: e.message }));
      let d = await read();
      if (d.error && given && /\.pdf$/i.test(given.f.name) && !text.value.trim()) {
        // (a PDF the desk can't get words out of: this browser may)
        const words = await pdfText(given.f).catch(() => "");
        if (words.trim().length > 40) { text.value = words; d = await read(); }
      }
      if (d.error) { status.textContent = d.error; return; }
      draft = d.draft;
      status.textContent = (draft.via === "ai" ? "Read by the AI." : "Read by the offline reader.")
        + " Check every channel against the manual before saving.";
      renderReview();
      readBtn.classList.remove("primary");
      check.hidden = false;
      save.disabled = false;
      check.scrollIntoView({ block: "nearest", behavior: "smooth" });
    },
  }, "Read the chart");

  const save = h("button.btn.primary", { type: "button", disabled: true, onclick: async () => {
    if (!draft) { toast("Read the chart first", "bad"); return; }
    if (!maker.value.trim() || !model.value.trim()) { toast("Give the maker and the model, so you can find it later", "bad"); return; }
    draft.manufacturer = maker.value.trim();
    draft.model = model.value.trim();
    const d = await post("/api/fixtures/from_manual/save", { draft }).catch((e) => ({ error: e.message }));
    if (d.error) { toast(d.error, "bad"); return; }
    toast(d.summary, "ok");
    close();
    if (onSaved) onSaved(d.fixture);
  } }, "Save to library");

  function renderReview() {
    if (!draft || !(draft.modes || []).length) { review.replaceChildren(); return; }
    if (draft.manufacturer && draft.manufacturer !== "Unknown" && !maker.value) maker.value = draft.manufacturer;
    if (draft.model && draft.model !== "Fixture" && !model.value) model.value = draft.model;
    const doubts = draft.doubts || [];
    review.replaceChildren(...(doubts.length ? [h("div.ai-doubts", h("b", icon("warn"), "Look at these first"), h("ul", ...doubts.map((t) => h("li", t))))] : []), modesEditor(draft));
  }

  // (its name comes from the manual where it says it, so it is asked with the rest, once read)
  const check = h("section", { hidden: true }, h("h3", h("i", "2"), "Check it against the manual"),
    h("div.form-grid", h("label.field", h("span", "Maker"), maker), h("label.field", h("span", "Model"), model)), review);
  const close = modal({
    title: "A light from its manual", wide: true,
    body: h("div.man", h("section", h("h3", h("i", "1"), "Its manual, or its DMX chart"), h("div.man-in", file, text), h("div.row-btns", readBtn, status)), check),
    foot: [h("span.muted.small.grow", "It is kept exactly as the table shows. Effects still fire only while armed."),
      h("button.btn", { onclick: () => close() }, "Cancel"),
      save],
  });
}

// A model the desk hasn't seen pass the test: offer it while the real light
// is there to look at (only when the output is live - otherwise it can't
// react).  Most "it doesn't move / wrong colours" turns out to be the mode
// set on the light, and that is the first question.
export async function offerLightTest(headNo) {
  if (!headNo) return;
  await new Promise((r) => setTimeout(r, 500));          // the new patch arrives
  const hd = patch().find((x) => x.head_no === headNo);
  if (!hd || hd.tested) return;
  if (outputState() !== "live") {
    toast(`When the real ${hd.model} is connected: right-click it -> Test this light (30 s: mode, light, move, colour, strobe)`, "", 8000);
    return;
  }
  if (await confirmBox(`Test the new ${hd.model}?`,
    `30 seconds with the real light in front of you: is it in the right mode, does it light, move, change colour and strobe as the desk expects. `
    + `Every ${hd.model} is ready after one test.`, { ok: "Test it now", pic: h("div", lightPic(hd)) })) openLightTest(hd);
}

// ====================================================== test this light
// A fixture file can be wrong in ways no code can see: a shutter "open"
// value it never states, a channel order that does not match the light's
// mode.  So a new model gets a 30-second test with the operator watching
// the REAL light: lit? (and if not, find the open value) - moving? - the
// right colours?  A model that passes is not asked about again.
export async function openLightTest(hd) {
  const head = hd.head_no;
  const st = await run("light_test", { head, step: "start" }, { silentError: true });
  if (!st.ok) { toast(st.error || "This light cannot be tested", "bad"); return; }
  const res = { light: null, move: true, colour: true, strobe: true };
  const findings = [];                         // what the step-by-step checks found
  const many = (st.heads || 1) > 1 ? ` (all ${st.heads} heads)` : "";
  let closed = false;
  // what the test goes through, beside the light: where it is now, and how
  // each one went
  const STEPS = [["mode", "Its mode and address"], ["light", "It lights up"], ...(st.pan || st.tilt ? [["move", "It moves"]] : []),
    ...(st.colour ? [["colour", "Its colours"]] : []), ...(st.strobe ? [["strobe", "It strobes"]] : [])];
  const how = {};                              // step -> now | ok | bad
  let at = "mode";
  const steps = h("ol.lw-steps");
  const mark = (k, to) => {
    how[k] = to;
    if (to === "now") at = k;
    steps.replaceChildren(...STEPS.map(([key, text], i) => h("li" + (how[key] ? `.${how[key]}` : ""),
      h("i", how[key] === "ok" ? "✓" : how[key] === "bad" ? "!" : String(i + 1)), text)));
  };
  const area = h("div.lt");
  const box = h("div.lw", h("aside", lightFace(hd, "", ".tall"), steps), h("div.lw-main", notLive(), area));
  const wait = (ms) => new Promise((r) => setTimeout(r, ms));
  // `pic`: what the real light should show, drawn
  const ask = (text, buttons, pic = null) => new Promise((resolve) => {
    area.replaceChildren(
      h("small.lw-step", `Step ${STEPS.findIndex(([k]) => k === at) + 1} of ${STEPS.length}`),
      pic || "", h("p.lw-q", text),
      h("div.lt-answers", ...buttons.map(([label, value, cls]) => h("button.btn" + (cls ? "." + cls : ""), { type: "button", onclick: () => resolve(value) }, label))));
  });
  // the light's own little display, as it should read
  const display = () => h("div.lt-lcd", h("span", h("small", "Addr"), h("b", String(st.address).split(".").pop().padStart(3, "0"))),
    h("span", h("small", "Mode"), h("b", `${st.channels} ch`)));

  // Every DMX channel of the light on its own fader, written straight to
  // the wire: finds what the REAL light needs even when the file (or the
  // mode it describes) is wrong.  "It's on" keeps what was found.
  function faders() {
    return new Promise((resolve) => {
      const row = (c) => {
        const name = /^[a-z0-9_]+$/.test(c.label || "") ? roleWord(c.role || c.label) : c.label;
        const input = h("input", { type: "range", min: 0, max: 255, value: c.value });
        const out = h("span.mono.small.lt-v", String(c.value));
        let t = 0;
        input.addEventListener("input", () => {
          out.textContent = input.value;
          clearTimeout(t);
          t = setTimeout(() => run("light_test", { head, step: "raw", slot: c.n, value: +input.value }, { silentError: true }), 40);
        });
        const quick = (v) => h("button.chip", { onclick: () => { input.value = v; input.dispatchEvent(new Event("input")); } }, String(v));
        return h("div.lt-ch",
          h("span.lt-n", { title: `DMX address ${c.abs}` }, `${c.n}`),
          h("span.lt-l", { title: `${name}: DMX address ${c.abs}` }, name),
          input, out, h("span.lt-q2", quick(0), quick(128), quick(255)));
      };
      // the ones that light most lights first, the rest folded under them
      const likely = (st.slots || []).filter((c) => /^(dimmer|intensity|shutter|strobe)$/.test(c.role)), rest = (st.slots || []).filter((c) => !likely.includes(c));
      area.replaceChildren(
        h("small.lw-step", "By hand"),
        h("p.lw-q", likely.length ? `Move them until the light comes on. Start with ${[...new Set(likely.map((c) => roleWord(c.role)))].join(" and ")}.` : "Move them until the light comes on."),
        h("div.lt-chs", ...likely.map(row)),
        rest.length ? likely.length ? fold("Its other channels", h("p.muted.small", "If one of these lights it, the light is set to another mode than the one added."), h("div.lt-chs", ...rest.map(row))) : h("div.lt-chs", ...rest.map(row)) : null,
        h("div.lt-answers",
          h("button.btn.primary", { onclick: async () => {
            const r = await run("light_test", { head, step: "keep" }, { silentError: true });
            if (r.ok) toast(r.summary, "ok");
            resolve(true);
          } }, "It's on - keep these"),
          h("button.btn", { onclick: () => resolve(false) }, "Still dark")));
    });
  }

  // a beam from above as the real one should look: its colour, and moving
  // or flashing as it does
  const beam = (hex, cls = "") => { const el = h("div.lt-beam" + cls, h("i")); el.style.setProperty("--beam", hex); return el; };

  async function lightStep() {
    const first = await ask("It should be on now: full, white, and pointing straight. Is the real light on?",
      [["Yes, it's on", "yes", "primary"], ["No, it's dark", "no"], ["Set channels by hand", "hand"]], beam("#ffffff"));
    if (first === "yes") return true;
    if (first === "hand") return faders();
    const cands = st.gate ? st.candidates || [] : [];
    let stopped = false;
    for (let i = 0; i < cands.length && !closed; i++) {
      await run("light_test", { head, step: "open", value: cands[i] }, { silentError: true });
      const a = await ask(`Trying shutter value ${cands[i]} (${i + 1} of ${cands.length}). Is the real light on now?`,
        [["It's on!", "on", "primary"], ["Still dark", "next"], ["Set channels by hand", "stop"]]);
      if (a === "on") {
        await run("remember_open", { head, value: cands[i] }, { toast: true });
        return true;
      }
      if (a === "stop") { stopped = true; break; }
    }
    if (st.gate) await run("light_test", { head, step: "open", value: st.open }, { silentError: true });
    // still dark: the file may not have named the channel that opens it
    // (a lamp / "control" channel, or a mode whose channels sit elsewhere)
    const hunt = st.hunt || [];
    if (!stopped && hunt.length && !closed && await ask("None of the shutter values lit it. Try each of its other channels in turn? (Some lights need a control channel set before they light.)",
      [["Try them", true, "primary"], ["Set channels by hand", false]])) {
      for (let i = 0; i < hunt.length && !closed; i++) {
        const c = hunt[i];
        await run("light_test", { head, step: "channel", role: c.role, value: c.value }, { silentError: true });
        const a = await ask(`Trying ${c.label} at ${c.value} (${i + 1} of ${hunt.length}). Is the real light on now?`,
          [["It's on!", "on", "primary"], ["Still dark", "next"], ["Set channels by hand", "stop"]]);
        if (a === "on") {
          await run("remember_open", { head, role: c.role, value: c.value }, { toast: true });
          return true;
        }
        if (a === "stop") break;
      }
      await run("light_test", { head, step: "channel" }, { silentError: true });
    }
    if (closed) return false;
    return faders();
  }

  // The desk can't see what is set on the light itself: the mode (how many
  // channels it listens to) and its address.  A mismatch makes some heads
  // not move and colours land wrong - so it's the first question.
  async function modeStep() {
    const modes = st.modes || [];
    const a = await ask(`Look at the light's own display, or its switches. Does it say address ${String(st.address).split(".").pop()} and ${st.channels} channels ("${st.mode}")?`,
      [["Yes, it matches", "yes", "primary"], ...(modes.length > 1 ? [["It shows another mode", "other"]] : []), ["I can't see it", "skip"]], display());
    if (a !== "other") { res.mode = a === "yes"; return false; }
    const pick = await ask("Which mode does the light show?",
      [...modes.filter((m) => m.name !== st.mode).map((m) => [`${m.name} (${m.channels} ch)`, m.name, "primary"]), ["Back", ""]]);
    if (!pick) return modeStep();
    // every light of this model in the old mode: they're set the same way
    const same = patch().filter((x) => x.model === hd.model && x.manufacturer === hd.manufacturer && x.mode === st.mode).map((x) => x.head_no);
    const r = await run("change_type", { heads: same, fixture_id: st.fixture_id, mode: pick }, { silentError: true });
    if (!r.ok) { toast(r.error || "Couldn't change the mode", "bad"); return false; }
    toast(r.summary + (/moved/.test(r.summary || "") ? " - set those lights' addresses to match" : ""), "ok", 9000);
    return true;
  }

  // A light whose colour-macro channel is its on / off, and whose file
  // calls 0 only "No function": dark on an LED light, open white on a
  // lamp's wheel.  Asked once, on the real light; kept for the model.
  async function zeroStep() {
    const z = st.zero;
    await run("light_test", { head, step: "channel", role: z.role, value: 0 }, { silentError: true });
    const a = await ask(`Its colour channel is at 0 now ("${z.name}" in its file). Is the real light dark, or lit?`,
      [["Dark", "dark", "primary"], ["Lit", "lit"], ["Can't tell", "skip"]]);
    await run("light_test", { head, step: "channel" }, { silentError: true });
    if (a !== "skip") await run("zero_dark", { head, dark: a === "dark" }, { toast: true });
  }

  async function strobeStep() {
    await run("light_test", { head, step: "strobe", value: "fast" }, { silentError: true });
    const a = await ask(`It should be strobing fast now${many}. Is it?`, [["Yes", true, "primary"], ["No", false]], beam("#ffffff", ".fast"));
    await run("light_test", { head, step: "strobe", value: "slow" }, { silentError: true });
    const b = a && await ask("Now it should strobe slowly. Is it?", [["Yes", true, "primary"], ["No", false]], beam("#ffffff", ".slow"));
    await run("light_test", { head, step: "strobe", value: "off" }, { silentError: true });
    return !!(a && b);
  }

  async function sweep(axis) {
    await run("light_test", { head, step: axis, value: 0.3 }, { silentError: true });
    await wait(1200);
    await run("light_test", { head, step: axis, value: 0.7 }, { silentError: true });
    // "all 4 heads" only for an axis each head has (a Wave 360's pan turns the whole body)
    const n = (hd.map || []).filter((r) => r === axis).length;
    const a = await ask(`It should ${axis === "pan" ? "turn left and right (pan)" : "tip down and up (tilt)"} now${n > 1 ? ` (all ${n} heads)` : ""}. Did the real light do that?`,
      [["Yes", "yes", "primary"], ["Again", "again"], ["No, or something else moved", "no"]], beam("#ffffff", `.${axis}`));
    if (a === "again") return sweep(axis);
    await run("light_test", { head, step: axis, value: 0.5 }, { silentError: true });
    return a === "yes";
  }

  async function colours() {
    for (const [hex, name] of [["#ff0000", "red"], ["#00ff00", "green"], ["#0000ff", "blue"]]) {
      await run("light_test", { head, step: "colour", hex }, { silentError: true });
      const a = await ask(`It should be ${name} now${many}${st.mixing ? "" : " (or the closest colour on its wheel)"}. Is it?`,
        [["Yes", true, "primary"], ["No", false]], beam(hex));
      if (!a) {
        if (st.mixing && !closed) await colourChannels();
        return false;
      }
    }
    await run("light_test", { head, step: "colour", hex: "#ffffff" }, { silentError: true });
    return true;
  }

  // Wrong colours on a mixing light (#106: "red shows red plus green and
  // blue"): light its colour channels one at a time, every other one at 0,
  // and ask what the real light shows.  One channel lighting more than one
  // colour, or the wrong head, means the light listens to a different
  // channel list (its mode or address) - or its file is wrong.
  const COLOUR_ROLES = ["red", "green", "blue", "white", "amber", "uv", "lime", "cyan", "magenta", "yellow"];
  async function colourChannels() {
    const slots = (st.slots || []).filter((c) => COLOUR_ROLES.includes(c.role));
    if (!slots.length || !await ask("Find out which colour is wrong? Each colour channel lights on its own, the rest at 0.",
      [["Check each colour channel", true, "primary"], ["Skip", false]])) return;
    const per = {}, wrong = [];
    for (const c of slots) per[c.role] = (per[c.role] || 0) + 1;
    const seen = {};
    for (const c of slots) {
      if (closed) break;
      seen[c.role] = (seen[c.role] || 0) + 1;
      for (const o of slots) await run("light_test", { head, step: "raw", slot: o.n, value: o === c ? 255 : 0 }, { silentError: true });
      const which = per[c.role] > 1 ? ` on head ${seen[c.role]} only` : "";
      const a = await ask(`Channel ${c.n} (${c.label}): only ${c.role.toUpperCase()}${which} should be lit. What does the real light show?`,
        [["Just that", "ok", "primary"], ["Other colours too", "more"], ["A different colour or head", "other"], ["Nothing", "none"], ["Stop", "stop"]]);
      if (a === "stop") break;
      if (a !== "ok") wrong.push({ c, a });
    }
    await run("light_test", { head, step: "raw" }, { silentError: true });
    if (closed) return;
    const words = { more: "lit other colours too", other: "lit a different colour or head", none: "lit nothing" };
    findings.push(wrong.length
      ? `Colour channels that were wrong: ${wrong.map((w) => `ch ${w.c.n} ${w.c.label} ${words[w.a]}`).join("; ")}. `
        + (wrong.some((w) => w.a === "more") ? "One channel lighting several colours usually means the light's own menu is in another mode, "
          + "or its file's colour layout is wrong - check the mode, then report the light so its file is fixed. " : "")
        + "Run the test again and pick Set channels by hand to try each channel."
      : "Every colour channel lit only its own colour: the mix is right on its own, so another channel (a colour macro or program) "
        + "is adding colours - run the test again and pick Set channels by hand to find it.");
  }

  const close = modal({
    title: `Test ${hd.model}`, body: box, wide: true,
    foot: [h("span.muted.small.grow", "The light goes back to what it was doing afterwards."),
      h("button.btn", { onclick: () => close() }, "Close")],
    onClose: () => { closed = true; run("light_test", { head, step: "end" }, { silentError: true }); },
  });

  mark("mode", "now");
  if (await modeStep()) {
    // the light is re-patched in the mode it really is in: test that
    close();
    const again = patch().find((x) => x.head_no === head);
    if (again) openLightTest(again);
    return;
  }
  if (closed) return;
  mark("mode", res.mode ? "ok" : "");
  mark("light", "now");
  res.light = await lightStep();
  if (!closed && res.light && st.zero) await zeroStep();
  if (closed) return;
  mark("light", res.light ? "ok" : "bad");
  if (res.light && (st.pan || st.tilt)) {
    mark("move", "now");
    if (st.pan) res.move = await sweep("pan");
    if (!closed && st.tilt && res.move) res.move = await sweep("tilt");
    mark("move", res.move ? "ok" : "bad");
  }
  if (!closed && res.light && st.colour) { mark("colour", "now"); res.colour = await colours(); mark("colour", res.colour ? "ok" : "bad"); }
  if (!closed && res.light && st.strobe) { mark("strobe", "now"); res.strobe = await strobeStep(); mark("strobe", res.strobe ? "ok" : "bad"); }
  if (closed) return;
  const r = await run("light_tested", { head, light: !!res.light, move: res.move, colour: res.colour, strobe: res.strobe }, { silentError: true });
  const ok = r.ok && r.tested;
  area.replaceChildren(
    h("small.lw-step", "Done"),
    h("p.lw-q", ok ? `Every ${hd.model} is ready.` : `${hd.model} needs a look.`),
    ok ? h("p.muted", "It does what the desk expects. You won't be asked about this model again.") : "",
    ...[...findings, ...(r.advice || [])].map((t) => h("p.small", t)),
    h("div.lt-answers", ok ? h("button.btn.primary", { onclick: () => close() }, "Done")
      : h("button.btn", { onclick: () => { close(); openChannels([head]); } }, "Show its DMX channels")));
}
