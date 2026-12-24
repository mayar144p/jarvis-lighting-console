// Connect's pages, each a picture of what is connected to what, the choice
// to make, and how it stands now: the tempo and the DJ's decks, the songs,
// MIDI controllers, a phone or tablet, requests from the DJ, OSC and the
// Stream Deck, Philips Hue, a spare desk.  (Output is in settings.js, video
// in ndisettings.js, timecode in timecode.js.)
import { run } from "./actions.js";
import { get, token } from "./api.js";
import { connectedControllers } from "./controllers.js";
import { PROFILES } from "./ctrlprofiles.js";
import { icon } from "./icons.js";
import { openMidiMonitor } from "./monitors.js";
import { rigThumb } from "./rigthumb.js";
import { on, state } from "./store.js";
import { downbeat, tap, tempo } from "./tempo.js";
import { h, confirmBox, promptBox, toast } from "./ui.js";
import { onMidiChange, setWebMidi, webMidiError, webMidiInputs, webMidiOn, webMidiSupported } from "./webmidi.js";

const snap = () => state.snap || {};

/** What is connected to what: stops [icon, name, more] with a line between
 *  each two [words over it, words under it, "on" | "bad" | ""]. */
export function wire(...parts) {
  return h("ol.ow-path", ...parts.map((p, i) => (i % 2 ? h("li.ow-line" + (p[2] ? `.${p[2]}` : ""), h("small", p[0]), h("i"), h("small", p[1]))
    : h("li", icon(p[0]), h("b", p[1]), h("small", p[2] || "\u00a0")))));
}

/** A choice as large keys: [key, icon, name, what it is]. */
export function ways(label, list, pick) {
  return h("div.ow-ways", { role: "group", "aria-label": label }, ...list.map(([k, ic, name, says]) =>
    h("button", { type: "button", dataset: { k }, "aria-pressed": "false", onclick: () => pick(k) }, icon(ic), h("b", name), h("small", says))));
}
const light = (el, k, yes, says) => {
  const b = el.querySelector(`[data-k="${k}"]`);
  b.classList.toggle("on", !!yes);
  b.setAttribute("aria-pressed", String(!!yes));
  if (says && b.lastChild.textContent !== says) b.lastChild.textContent = says;
};

// the page on screen follows the desk: one at a time, let go when it is gone
let live = null;
const follow = (el, paint) => { live = { el, paint }; paint(); };
const tick = () => { if (!live) return; if (live.el.isConnected) live.paint(); else if (live.seen) live = null; if (live && live.el.isConnected) live.seen = true; };
on("snapshot", tick);
on("lite", tick);

const wordLine = (text, bad) => h(bad ? "p.ow-word.bad" : "p.ow-word", bad ? icon("warn") : null, text);

// ------------------------------------------------- the tempo and the decks
export function tempoPane() {
  const bpm = h("b"), lamps = h("div.tp-lamps", h("i"), h("i"), h("i"), h("i")), from = h("small");
  const nudge = (d) => run("tempo_nudge", { bpm: d });
  const times = (k) => run("tempo_set", { bpm: ((tempo() || {}).bpm || 120) * k }, { toast: true });
  const key = (label, title, fn) => h("button.btn", { type: "button", title, onclick: fn }, label);
  const face = h("div.tp-face",
    h("div.tp-now", h("button.tp-bpm", { type: "button", title: "Type the tempo", onclick: async () => {
      const v = await promptBox("Tempo", "BPM", ((tempo() || {}).bpm || 120).toFixed(1), { ok: "Set" });
      if (v) run("tempo_set", { bpm: +v }, { toast: true });
    } }, bpm, h("span", "BPM")), lamps, from),
    h("button.tp-tap", { type: "button", onpointerdown: (e) => { e.preventDefault(); tap(); }, onkeydown: (e) => { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); if (!e.repeat) tap(); } } }, h("b", "Tap"), h("small", "on the beat")),
    h("div.tp-keys", key("−0.5", "A little slower", () => nudge(-0.5)), key("+0.5", "A little faster", () => nudge(0.5)),
      key("Half", "It counts twice as fast as the music", () => times(0.5)), key("Double", "It counts half as fast as the music", () => times(2)),
      key("This is the 1", "The bar starts now", downbeat)));
  const src = ways("Where the tempo comes from", [
    ["manual", "hand", "By hand", "tap it, or type it"],
    ["prodj", "headphones", "The DJ's decks", "CDJs and XDJs on the same network (Pro DJ Link)"],
    ["link", "computer", "Ableton Link", "Live, Traktor, rekordbox or djay on this network"],
    ["sound", "mic", "The music in the room", "this computer listens for the beat"]], async (k) => {
    const t = tempo() || {}, s = snap().sound || {};
    if (k === "prodj") run("tempo_prodj", { state: !t.prodj }, { toast: true });
    else if (k === "link") run("tempo_link", { state: !t.link }, { toast: true });
    else if (k === "sound") {
      await run("sound_tempo", { state: !s.tempo }, { toast: true });
      if (!s.tempo) import("./sounddialog.js").then((m) => m.openSoundDialog());
    } else {
      if (t.prodj) await run("tempo_prodj", { state: false });
      if (t.link) await run("tempo_link", { state: false });
      if (s.tempo) await run("sound_tempo", { state: false });
    }
  });
  const speed = h("input", { type: "checkbox", onchange: () => run("tempo_set", { follow: speed.checked }, { toast: true }) });
  const el = h("div.out-box", face,
    h("section", h("h3", "Where it comes from"), src, h("p.ow-word", "More than one can be on. MIDI clock works too, from any controller or program on MIDI.")),
    h("section", h("h3", "What follows it"),
      h("label.check", speed, h("span", "Every effect runs faster and slower with the tempo (120 BPM is as set)")),
      h("p.ow-word", "Buttons and effects set to the beat always follow it.")),
    h("section", h("h3", "Also"), h("div.ow-tools",
      h("button.ow-tool", { type: "button", onclick: () => import("./sounddialog.js").then((m) => m.openSoundDialog()) }, icon("mic"), h("b", "Sound…"), h("small", "the music moves lights and plays buttons")),
      h("button.ow-tool", { type: "button", onclick: () => import("./runsby.js").then((m) => m.openAuto()) }, icon("music"), h("b", "Runs by itself…"), h("small", "the autopilot, songs and the clock")))));
  follow(el, () => {
    const t = tempo() || {}, s = snap().sound || {}, d = t.deck;
    const show = (t.bpm || 120).toFixed(1);
    if (bpm.textContent !== show) bpm.textContent = show;
    [...lamps.children].forEach((x, i) => x.classList.toggle("on", i === ((Math.round(t.beat || 1) - 1) % 4)));
    from.textContent = d && t.prodj ? `from ${d.name || `deck ${d.device}`}${d.master ? ", the master deck" : ""}` : t.source === "link" ? "from Ableton Link" : t.source === "audio" ? "heard in the room"
      : t.source === "midi" || t.source === "browser" ? "from MIDI clock" : t.source === "tap" ? "as you tapped it" : "set by hand";
    light(src, "manual", !t.prodj && !t.link && !s.tempo);
    light(src, "prodj", t.prodj, !t.prodj ? "CDJs and XDJs on the same network (Pro DJ Link)" : t.decks ? `${t.decks} deck${t.decks === 1 ? "" : "s"} heard` : "listening, none heard yet");
    light(src, "link", t.link, !t.link ? "Live, Traktor, rekordbox or djay on this network" : t.link.peers ? `${t.link.peers} in the session` : "listening, none heard yet");
    light(src, "sound", s.tempo, !s.tempo ? "this computer listens for the beat" : s.listening ? "listening" : "on: press Listen in Sound");
    speed.checked = !!t.follow;
  });
  return el;
}

// --------------------------------------------------------------- the songs
export function songsPane(card) {
  const el = h("div.out-box.cn-songs", card.el);
  follow(el, () => card.draw());
  return el;
}

// ------------------------------------------------------- MIDI controllers
const NS = "http://www.w3.org/2000/svg", INK = { blue: "#2f6bff", cyan: "#22c7e8", pink: "#f03fb4" };
/** A controller from above: its pads, faders and keys where they are. */
export function controllerPic(p, id) {
  const svg = document.createElementNS(NS, "svg"), put = (tag, a) => { const e = document.createElementNS(NS, tag); for (const [k, v] of Object.entries(a)) e.setAttribute(k, v); svg.append(e); };
  svg.setAttribute("viewBox", "0 0 120 84");
  svg.setAttribute("class", "ctl-pic");
  svg.setAttribute("aria-hidden", "true");
  const strips = p.pads < 16, rows = strips ? 3 : Math.ceil(p.pads / p.cols), fad = p.faders ? (strips ? 34 : 17) : 0;
  const cols = p.cols + 1, w = 100 / cols, padH = (68 - fad) / rows;
  put("rect", { x: 4, y: 2, width: 112, height: 80, rx: 5, class: "case" });
  if (/launchpad/.test(id)) { put("rect", { x: 7, y: 5, width: 106, height: 74, rx: 3, class: "deck" }); }
  // what lies on them: a few pads lit, as a page of buttons does
  const lit = { 0: "red", 1: "red", 2: "amber", 8: "blue", 9: "blue", 10: "cyan", 11: "cyan", 17: "pink", 18: "pink", 24: "green", 27: "lit", 34: "red", 36: "blue", 44: "cyan", 51: "amber", 58: "pink" };
  for (let r = 0; r < rows; r++) {
    for (let c = 0; c < cols; c++) {
      const side = c === p.cols, i = r * p.cols + c, x = 10 + c * w, y = 8 + r * padH;
      if (side || strips) put("circle", { cx: x + w / 2, cy: y + padH / 2, r: Math.min(w, padH) * 0.2, class: strips && !side && r === 0 ? `pad ${["red", "amber", "green"][c % 3]}` : "key" });
      else put("rect", { x: x + 0.8, y: y + 0.8, width: w - 1.6, height: padH - 1.6, rx: 1.2, class: `pad ${lit[i] || ""}`, ...(INK[lit[i]] ? { style: `fill:${INK[lit[i]]}` } : {}) });
    }
  }
  if (fad) {
    for (let c = 0; c < cols; c++) {
      const x = 10 + c * w + w / 2, top = 78 - fad + 4, k = [0.2, 0.55, 0.35, 0.75, 0.5, 0.3, 0.65, 0.45, 0.1][c % 9];
      put("rect", { x: x - 0.6, y: top, width: 1.2, height: fad - 5, class: "slot" });
      put("rect", { x: x - w * 0.27, y: top + (fad - 8) * k, width: w * 0.54, height: 3.4, rx: 0.8, class: "cap" });
    }
  }
  return svg;
}

export function midiPane(midi) {
  const box = h("input", { type: "checkbox", checked: webMidiOn(), disabled: !webMidiSupported() });
  const path = h("div"), found = h("div.ctl-list");
  const paint = () => {
    const ins = webMidiInputs(), ready = connectedControllers(), names = [...new Set([...(midi.open ? [midi.device] : []), ...ins])];
    path.replaceChildren(wire(["sliders", names.length ? names[0] : "Your controller", names.length > 1 ? `and ${names.length - 1} more` : names.length ? "plugged in" : "none plugged in"],
      ["USB", "MIDI", names.length ? "on" : ""], ["computer", "This desk", ready.length ? "knows its layout" : names.length ? "listening" : "waiting"],
      ["pads", "faders", names.length ? "on" : ""], ["button", "Buttons and cue lists", ""]),
    ...(webMidiError() && box.checked ? [wordLine(webMidiError(), true)] : []));
    found.replaceChildren(...Object.entries(PROFILES).map(([id, p]) => {
      const here = ready.some((c) => c.layout === p.name);
      return h("div.ctl-card" + (here ? ".on" : ""), controllerPic(p, id), h("b", p.name.replace(/^Mackie Control \((.*)\)$/, "$1")),
        h("small", here ? "plugged in, ready" : `${p.pads < 16 ? `${p.pads} strips` : `${p.pads} pads`}${p.faders ? `, ${p.faders + 1} ${p.motor ? "motor " : ""}faders` : ""}`));
    }));
  };
  box.addEventListener("change", async () => { if (!(await setWebMidi(box.checked))) box.checked = false; paint(); });
  const el = h("div.out-box", path,
    h("section", h("label.check", box, h("span", "Listen to controllers plugged into this computer")),
      webMidiSupported() ? null : wordLine("This browser has no MIDI: use the Haze app, Chrome or Edge.", true)),
    h("section", h("h3", "Work by themselves"), h("p.ow-word", "Plug one in: the pads light up in the colours of the page of buttons, the faders move the cue lists."), found),
    h("section", h("h3", "Any other"), h("p.ow-word", "Use Learn on a button or a cue list, then press the pad or move the fader."),
      h("div.ow-tools", h("button.ow-tool", { type: "button", onclick: () => openMidiMonitor() }, icon("eye"), h("b", "MIDI monitor…"), h("small", "see what a controller sends, and what it did")))));
  paint();
  const off = onMidiChange(() => { if (el.isConnected) paint(); else if (el.dataset.seen) off(); });
  setTimeout(() => { el.dataset.seen = "1"; }, 1000);
  return [el];
}

// ------------------------------------------------------- a phone or tablet
/** A phone with this show's first page of buttons on it, as it looks there. */
export function phonePic() {
  const q = snap().quick || { buttons: [] }, first = Math.min(...q.buttons.map((b) => b.page || 1), 9);
  const bs = q.buttons.filter((b) => (b.page || 1) === first && !["label", "fader", "xy", "page"].includes(b.kind)).sort((a, b) => a.slot - b.slot).slice(0, 15);
  return h("div.ph", { "aria-hidden": "true" }, h("div.ph-screen",
    h("div.ph-top", h("i"), h("span.on", "Buttons"), h("span", "Faders"), h("span", "Cues")),
    h("div.ph-grid", ...(bs.length ? bs.map((b) => h("div", { style: { "--c": b.colour || "var(--line-strong)" } }, rigThumb({ button: b.id }), h("b", b.label || "")))
      : Array.from({ length: 12 }, () => h("div")))),
    h("div.ph-foot", h("span.bo", "Blackout"), h("i"), h("span", "Release"))));
}
// ------------------------------------------------------ OSC, Stream Deck
const HEARS = [["/haze/go 1", "GO on cue list 1"], ["/haze/cue 1 3", "cue 3 of list 1"], ["/haze/master 0.8", "the master at 80%"], ["/haze/blackout 1", "blackout on (0 = off)"],
  ["/haze/button \"Walk-in\"", "press a button, by name"], ["/haze/song \"Track A\"", "play a song's show"], ["/haze/bpm 128", "the tempo (/haze/tap taps it)"], ["/haze/cmd \"1-4 red\"", "anything the command box takes"]];
const SAYS = [["/haze/go <list> <cue>", "a cue went"], ["/haze/master 0-1", "the master moved"], ["/haze/blackout", "blackout, on or off"], ["/haze/button <id>", "a button was pressed"]];
const words = (rows) => h("dl.osc-words", ...rows.flatMap(([a, b]) => [h("dt", a), h("dd", b)]));

export function oscPane() {
  const o = snap().osc || {}, t = snap().osc_out || {};
  const inOn = h("input", { type: "checkbox", checked: !!o.on }), inPort = h("input", { type: "number", min: 1024, max: 65535, value: o.port || 8000 });
  const applyIn = async () => { const r = await run("osc", { state: inOn.checked, port: +inPort.value || 8000 }, { toast: true }); if (!r.ok) inOn.checked = false; };
  inOn.addEventListener("change", applyIn);
  inPort.addEventListener("change", () => { if (inOn.checked) applyIn(); });
  const host = h("input", { type: "text", value: t.host || "", placeholder: "e.g. 192.168.1.20", spellcheck: "false", autocomplete: "off" });
  const port = h("input", { type: "number", min: 1, max: 65535, value: t.port || 53000 }), fb = h("input", { type: "checkbox", checked: !!t.feedback });
  const applyOut = () => run("osc_out", { host: host.value.trim(), port: +port.value || 53000, feedback: fb.checked }, { toast: true });
  for (const x of [host, port, fb]) x.addEventListener("change", applyOut);
  const path = h("div");
  const el = h("div.out-box", path,
    h("section", h("h3", "Let them play this desk"), h("label.check", inOn, h("span", "Listen for OSC")),
      h("div.ow-set", h("label.field", h("span", "Port"), inPort)), words(HEARS),
      h("p.ow-word", "While it is on, anyone on this network can play the show.")),
    h("section", h("h3", "Stream Deck"), h("ol.rq-steps", h("li", h("b", "Listen for OSC, above"), "the keys reach the desk that way"),
      h("li", h("b", "Get the plugin and double-click it"), "Stream Deck app 6.4 or newer, on Windows or Mac"),
      h("li", h("b", "Drag Haze's keys onto the Stream Deck"), "GO, Blackout, a button by name, Tap tempo; the master or a cue list on a dial. On another computer, put this desk's address in a key's settings.")),
    h("div.row-btns", h("button.btn", { type: "button", onclick: streamDeckPlugin }, "Get the Stream Deck plugin"))),
    h("section", h("h3", "Tell another program what this desk does"),
      h("div.ow-set", h("label.field", h("span", "Its address"), host), h("label.field", h("span", "Port"), port),
        h("button.btn", { type: "button", title: "Sends /haze/hello: see it arrive there", onclick: () => run("osc_send", { address: "/haze/hello", value: 1 }, { toast: true }) }, "Send a test")),
      h("p.ow-word", "QLab listens on 53000, Resolume on 7000."),
      h("label.check", fb, h("span", "Tell it every GO, button and fader")), words(SAYS),
      h("p.ow-word", "A cue can send a message of its own: the cue's ⋯, Actions…, Send OSC.")));
  follow(el, () => {
    const a = snap().osc || {}, b = snap().osc_out || {}, k = JSON.stringify([a, b]);
    if (path.dataset.k === k) return;
    path.dataset.k = k;
    path.replaceChildren(wire(["phone", "Stream Deck, TouchOSC", "Companion, QLab"], ["OSC", a.on ? `${a.count || 0} heard` : "off", a.error ? "bad" : a.on ? "on" : ""],
      ["computer", "This desk", a.on ? `port ${a.port}` : "not listening"], ["OSC", b.host ? `${b.sent || 0} sent` : "off", b.error ? "bad" : b.host ? "on" : ""],
      ["node", b.host || "Another program", b.host ? `port ${b.port}` : "QLab, Resolume"]),
    ...(a.error || b.error ? [wordLine(a.error || b.error, true)] : a.last ? [wordLine(`Heard last: ${a.last.address}`)] : []));
  });
  return el;
}

async function streamDeckPlugin() {
  const t = token();
  const r = await fetch("/api/console/streamdeck_plugin", { headers: t ? { "X-Haze-Token": t } : {} });
  if (!r.ok) { toast(`It didn't download (${r.status})`, "bad"); return; }
  const name = (/filename="([^"]+)"/.exec(r.headers.get("Content-Disposition") || "") || [0, "com.haze.desk.streamDeckPlugin"])[1];
  const url = URL.createObjectURL(await r.blob());
  const a = h("a", { href: url, download: name });
  document.body.append(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
  toast("Saved. Double-click it to add Haze to the Stream Deck app.");
}

// ------------------------------------------------------------- Philips Hue
export function huePane() {
  let st = snap().hue || {}, lamps = null;
  const host = h("input", { type: "text", placeholder: "e.g. 192.168.1.20", spellcheck: "false", autocomplete: "off", "aria-label": "The bridge's address" });
  const found = h("div.chip-row"), el = h("div.out-box");
  const pair = async () => {
    const r = await run("hue_pair", { host: host.value.trim() }, { toast: true });
    if (r.ok) { st = r.hue; look(); }
  };
  const find = async () => {
    const r = await run("hue_find", {}, { toast: true }), list = (r.ok && r.bridges) || [];
    if (list.length === 1) host.value = list[0].host;
    found.replaceChildren(...list.map((b) => h("button.chip", { type: "button", onclick: () => { host.value = b.host; } }, `${b.name} ${b.host}`)));
  };
  const look = async () => {
    const r = await run("hue_lights", {}, { toast: true });
    lamps = r.ok ? r.lamps : null;
    paint();
  };
  const lampRow = (lp, byLamp) => {
    const pick = h("select.select", { "aria-label": `The light ${lp.name} follows` }, h("option", { value: "" }, "Follows no light"),
      ...(snap().patch || []).map((x) => h("option", { value: x.head_no, selected: String(byLamp[lp.id]) === String(x.head_no) }, `${x.head_no}  ${x.name}`)));
    pick.addEventListener("change", async () => {
      const was = byLamp[lp.id];
      const r = pick.value ? await run("hue_link", { head: +pick.value, lamp: lp.id }, { toast: true }) : was ? await run("hue_link", { head: +was, lamp: "" }, { toast: true }) : { ok: true };
      if (r.ok && r.hue) st = r.hue;
      look();
    });
    return h("div.hue-lamp" + (byLamp[lp.id] ? ".on" : ""), icon("bulb"), h("div", h("b", lp.name), h("small", [lp.colour ? "colour" : "white only", lp.reachable ? "" : "not answering"].filter(Boolean).join(", "))), pick,
      h("button.btn.ghost", { type: "button", onclick: () => run("hue_flash", { lamp: lp.id }, { toast: true }) }, "Blink"));
  };
  const paint = () => {
    host.value = host.value || st.host || "";
    const byLamp = {};
    for (const [hd, lp] of Object.entries(st.map || {})) byLamp[lp] = hd;
    el.replaceChildren(
      h("div", wire(["computer", "This desk", ""], ["network", "", st.paired ? (st.error ? "bad" : "on") : ""], ["node", "The Hue bridge", st.paired ? st.host : "not paired"],
        ["Zigbee", "", st.paired && !st.error ? "on" : ""], ["bulb", st.links ? `${st.links} lamp${st.links === 1 ? "" : "s"}` : "The room's lamps", st.links ? "follow the desk" : "none follow yet"]),
      st.error ? wordLine(st.error, true) : wordLine("Each lamp copies the colour and brightness of a light on the desk. Good for looks and slow fades; the bridge is too slow for chases and strobes.")),
      st.paired ? h("section", h("h3", "The lamps"), ...(lamps ? lamps.map((lp) => lampRow(lp, byLamp)) : [wordLine("Asking the bridge…")]),
        h("div.row-btns", h("button.btn", { type: "button", onclick: look }, "Ask again"), h("button.btn.ghost", { type: "button", onclick: async () => {
          if (!(await confirmBox("Forget the Hue bridge", "Its lamps stop following the desk until you pair again.", { ok: "Forget" }))) return;
          const r = await run("hue", { forget: true }, { toast: true });
          if (r.ok) { st = r.hue; lamps = null; paint(); }
        } }, "Forget the bridge")))
        : h("section", h("h3", "Pair it"), h("ol.rq-steps",
          h("li", h("b", "Find the bridge"), h("div.ow-set", host, h("button.btn", { type: "button", onclick: find }, "Find it")), found),
          h("li", h("b", "Press the round button on top of it"), "you have 30 seconds"),
          h("li", h("b", "Then pair, while it waits"), h("div.ow-set", h("button.btn.primary", { type: "button", onclick: pair }, "Pair"))))));
  };
  paint();
  run("hue", {}, { silentError: true }).then((r) => { if (r.ok) { st = r.hue; paint(); if (st.paired) look(); } });
  return el;
}

// ------------------------------------------------------------ a spare desk
export function standbyPane() {
  let st = snap().standby || {};
  const host = h("input", { type: "text", placeholder: "e.g. 192.168.1.20:8787", spellcheck: "false", autocomplete: "off", value: st.host || "" });
  const code = h("input", { type: "password", placeholder: st.has_code ? "(kept)" : "ABCDE-23456", autocomplete: "off" });
  const after = h("input", { type: "number", min: 1, max: 30, step: 1, value: st.after || 3, "aria-label": "Seconds" }), auto = h("input", { type: "checkbox", checked: st.auto !== false });
  const path = h("div"), stop = h("button.btn.ghost", { type: "button", onclick: () => act("standby_stop", {}) }, "Stop following");
  const take = h("button.btn.danger", { type: "button", onclick: async () => {
    if (await confirmBox("Take over the lights", "This desk's output goes on and it carries on from the main desk's last state. Stop the main desk's output if it is still running.", { ok: "Take over", danger: true })) act("standby_take", {});
  } }, "Take over now");
  const paint = () => {
    const mine = !!st.took_over, ok = st.following && !st.error;
    path.replaceChildren(wire(["computer", "The main desk", st.host || "no address yet"], [mine ? "stopped" : "copies the show", mine ? "" : "twice a second", mine || st.error ? "bad" : ok ? "on" : ""],
      ["computer", "This desk", mine ? "plays the lights" : st.following ? "ready, sends nothing" : "not following"], ["takes over", `after ${st.after || 3} s`, mine ? "on" : ""], ["bulb", "The lights", ""]),
    st.took_over ? wordLine(`This desk took over the lights (${st.took_over.why}).${st.main_back ? " The main desk is back: only one of them should send, so stop the other one's output." : ""}`, true)
      : st.error ? wordLine(st.error, true)
        : st.following ? wordLine(`Following${st.show_file ? ` “${st.show_file}”` : ""}, heard ${st.seen_s ?? "?"} s ago.`)
          : wordLine("If the main desk stops, a second computer carries on from the same cue, with the same levels."));
    take.hidden = stop.hidden = !st.following && !st.took_over;
  };
  const act = async (name, params) => { const r = await run(name, params, { toast: true }); if (r.ok && r.standby) { st = r.standby; paint(); } return r; };
  const el = h("div.out-box", path,
    h("section", h("h3", "Set it up"), h("ol.rq-steps",
      h("li", h("b", "On the main desk, let other computers in"), "in the Haze app: HAZE → Phones and other computers. It shows an address and a code."),
      h("li", h("b", "Type them here, on the spare"), h("div.ow-set", h("label.field", h("span", "Main desk address"), host), h("label.field", h("span", "Its pairing code"), code))),
      h("li", h("b", "Follow it"), h("div.sb-auto", auto, h("span", "Take over by itself when the main desk is quiet for"), after, h("span", "seconds")),
        h("div.row-btns", h("button.btn.primary", { type: "button", onclick: () => act("standby", { host: host.value.trim(), ...(code.value.trim() ? { code: code.value.trim() } : {}), after: +after.value || 3, auto: auto.checked }) }, "Follow the main desk"), take, stop)))));
  follow(el, () => { const k = JSON.stringify(snap().standby || {}); if (el.dataset.k === k) return; el.dataset.k = k; st = snap().standby || st; paint(); });
  return el;
}
