// Test tools: the virtual node's monitor (what the desk is really sending,
// byte by byte, and the RDM lights it pretends to be) and the MIDI monitor
// (every message from a controller and what it did).
import { get } from "../core/api.js";
import { run } from "../core/actions.js";
import { state, patch } from "../core/store.js";
import { h, modal } from "../core/ui.js";
import { icon } from "../core/icons.js";
import { lightPic } from "../lights/lightpics.js";
import { onAnyMidi, setWebMidi, webMidiOn, webMidiSupported } from "./webmidi.js";

// ------------------------------------------------------------ node monitor
export function openNodeMonitor() {
  let universe = null;
  let timer = 0;
  const toggle = h("button.btn.primary", "…");
  // blind sends nothing at all; to the virtual node (loopback) going live is safe
  const live = h("button.btn.hidden", {
    onclick: async () => {
      if (state.snap && state.snap.dry_run) await run("set_dry_run", { state: false, confirm: true });
      await run("set_output", { state: 1, confirm: true }, { toast: true });
      tick();
    },
  }, "Send to it");
  const where = h("p"), counts = h("div.nm-counts"), lamp = h("i.nm-lamp");
  const unis = h("div.nm-unis");
  const grid = h("canvas.nm-grid", { width: 1280, height: 640 });
  const hover = h("p.nm-hover", "Point at a channel to see whose it is.");
  const lights = h("div.nm-lights");
  let frame = null;
  const owner = (u, ch) => patch().find((p) => p.universe === u && ch >= p.address && ch < p.address + p.channels);

  const css = (v) => getComputedStyle(document.documentElement).getPropertyValue(v).trim();
  const ink = { well: css("--well"), mine: css("--raised"), none: css("--panel"), lit: css("--lit"), dark: css("--lit-ink"), text: css("--text") };
  const draw = () => {
    const ctx = grid.getContext("2d");
    const cw = grid.width / 32, chh = grid.height / 16;
    ctx.fillStyle = ink.well;
    ctx.fillRect(0, 0, grid.width, grid.height);
    ctx.font = "600 20px 'Barlow Semi Condensed', sans-serif";
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    for (let i = 0; i < 512; i++) {
      const v = frame ? frame[i] : 0;
      const x = (i % 32) * cw, y = Math.floor(i / 32) * chh;
      const mine = universe && owner(universe, i + 1);
      ctx.fillStyle = mine ? ink.mine : ink.none;
      ctx.fillRect(x + 1, y + 1, cw - 2, chh - 2);
      if (v) {
        ctx.globalAlpha = 0.12 + 0.88 * v / 255;
        ctx.fillStyle = ink.lit;
        ctx.fillRect(x + 1, y + 1, cw - 2, chh - 2);
        ctx.globalAlpha = 1;
        ctx.fillStyle = v > 110 ? ink.dark : ink.text;
        ctx.fillText(String(v), x + cw / 2, y + chh / 2 + 1);
      }
    }
  };
  grid.addEventListener("mousemove", (e) => {
    const r = grid.getBoundingClientRect();
    const i = Math.floor((e.clientY - r.top) / (r.height / 16)) * 32 + Math.floor((e.clientX - r.left) / (r.width / 32));
    if (i < 0 || i > 511 || !universe) return;
    const p = owner(universe, i + 1);
    hover.replaceChildren(h("b", `${universe}.${String(i + 1).padStart(3, "0")}`), ` is at ${frame ? frame[i] : 0}: `,
      p ? `light ${p.head_no} ${p.name || p.model}, its channel ${i + 2 - p.address} (${String((p.map || [])[i + 1 - p.address] || "no name").replace(/_/g, " ")})` : "no light here");
  });

  const tick = async () => {
    let s;
    try { s = await get("/api/console/vnode" + (universe ? `?universe=${universe}` : "")); } catch (e) { s = { running: false, error: e.message }; }
    toggle.textContent = s.running ? "Turn off" : "Turn on";
    const out = (state.snap && state.snap.output) || {};
    live.classList.toggle("hidden", !(s.running && (state.snap?.dry_run || !out.running)));
    toggle.classList.toggle("primary", !s.running);
    lamp.className = `nm-lamp${s.running ? " on" : ""}`;
    where.replaceChildren(h("b", s.running ? "On: the desk is sending to it" : "Off"), h("small", s.running ? `nothing goes to the real lights · it listens at ${s.host}:${s.port}`
      : s.error || "Turn it on and the output goes to it instead of the network: nothing reaches real lights."));
    counts.replaceChildren(...(s.running ? [["DMX frames", s.counts.dmx], ["syncs", s.counts.sync], ["RDM questions", s.counts.rdm]].map(([t, v]) => h("span", h("b", String(v)), h("small", t))) : []));
    const list = s.universes || [];
    if (universe == null && list.length) universe = list[0].universe;
    unis.replaceChildren(...(list.length ? list.map((u) => h("button.chip" + (u.universe === universe ? ".on" : ""), {
      onclick: () => { universe = u.universe; tick(); },
      title: `${u.used} channels above 0 · last frame ${u.age_ms ?? "?"} ms ago`,
    }, `Universe ${u.universe} · ${u.fps} a second`)) : [h("span.muted.small", s.running ? "Nothing has come in yet: press Send to it." : "")]));
    frame = s.frame || null;
    draw();
    const key = JSON.stringify(s.lights || []);
    if (key === lights._k) return;                 // (only when they changed: the pictures stay put)
    lights._k = key;
    lights.replaceChildren(...((s.lights || []).length ? s.lights.slice(0, 60).map((l) => h("div.nm-light",
      lightPic(patch().find((p) => p.head_no === l.head) || l), h("span", h("b", `${l.head} ${l.model}`), h("small", `${l.universe}.${String(l.address).padStart(3, "0")} · ${l.uid}`)))) : [h("p.muted.small", "Every light in the show, once it is on.")]));
  };
  toggle.addEventListener("click", async () => {
    await run("virtual_node", {}, { toast: true });
    tick();
  });
  const body = h("div.nm",
    h("div.nm-top", lamp, where, counts, live, toggle),
    h("div.nm-cols", h("div", unis, grid, hover), h("aside", h("h3", "It pretends to be"), lights)),
    h("p.muted.small", "A pretend Art-Net node inside the desk: try the whole output, and Ask the lights, with no hardware."));
  const close = modal({ title: "Virtual node", body, wide: true, onClose: () => clearInterval(timer) });
  timer = setInterval(() => { if (!document.body.contains(body)) { clearInterval(timer); return; } tick(); }, 250);
  tick();
  return close;
}

// ------------------------------------------------------------ MIDI monitor
const NAMES = ["C", "C#", "D", "D#", "E", "F", "F#", "G", "G#", "A", "A#", "B"];
const noteName = (n) => `${NAMES[n % 12]}${Math.floor(n / 12) - 1}`;

// a message, in words: what kind, its number, and how far (0 to 127) as a bar
function said(kind, what, value, extra) {
  const bar = h("i.mm-bar", h("i"));
  bar.firstChild.style.width = `${Math.max(0, Math.min(127, value || 0)) / 1.27}%`;
  return [h("span.mm-kind", kind), h("b", what), value === null ? h("span") : bar, h("small", value === null ? "" : String(value)), extra];
}
function describe(bytes) {
  const [st, a, b] = bytes;
  const kind = st & 0xf0, ch = (st & 0x0f) + 1, on = h("small.mm-ch", `channel ${ch}`);
  if (kind === 0x90 || kind === 0x80) { const down = kind === 0x90 && b > 0; return said(down ? "Note on" : "Note off", `${a} (${noteName(a)})`, down ? b : 0, on); }
  if (kind === 0xb0) return said("CC", String(a), b, on);
  if (kind === 0xe0) return said("Pitch bend", "", b, on);
  if (kind === 0xc0) return said("Program", String(a), null, on);
  if (st === 0xf8) return said("Clock", "", null, "");
  return said("Other", bytes.map((x) => x.toString(16).padStart(2, "0")).join(" "), null, "");
}
const at = (ms) => h("small.mm-at", new Date(ms).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit", second: "2-digit" }));

export function openMidiMonitor() {
  let timer = 0;
  const desk = h("div.mm-list");
  const here = h("div.mm-list");
  const deskState = h("small", ""), deskLamp = h("i.nm-lamp"), hereSays = h("small"), hereLamp = h("i.nm-lamp");
  const hereRows = [];
  let lastClock = 0;
  const off = onAnyMidi((m) => {
    if (m.data[0] === 0xf8) { if (m.at - lastClock < 1000) return; lastClock = m.at; }   // clock: one line a second
    hereRows.unshift(h("div.mm-row", { title: m.input }, at(m.at), ...describe(m.data)));
    hereRows.splice(30);
    here.replaceChildren(...hereRows);
  });
  const tick = async () => {
    let st;
    try { st = (await get("/api/status")).midi || {}; } catch (e) { st = { error: e.message }; }
    deskState.textContent = !st.enabled ? "MIDI is off in this computer's settings file"
      : st.open ? `${st.device}: ${st.events} messages, ${st.mapped} did something` : (st.error || "nothing plugged in");
    deskLamp.className = `nm-lamp${st.open ? " on" : ""}`;
    const rows = (st.recent || []).slice().reverse();
    desk.replaceChildren(...(rows.length ? rows.map((r) => h("div.mm-row", at(r.at * 1000),
      ...(r.kind === "cc" ? said("CC", String(r.number), r.value, "") : said(r.on ? "Note on" : "Note off", `${r.number} (${noteName(r.number)})`, r.on ? r.velocity || 127 : 0, "")),
      h("small.mm-did" + (r.did ? ".yes" : ""), r.did || "does nothing yet"))) : [waiting()]));
  };
  const waiting = () => h("div.empty-note", icon("sliders"), h("p", "Press a pad or move a fader."));
  const paintHere = () => {
    const on = webMidiOn(), can = webMidiSupported();
    hereSays.textContent = on ? "listening" : can ? "off" : "has no MIDI";
    hereLamp.className = `nm-lamp${on ? " on" : ""}`;
    here.replaceChildren(on ? waiting() : h("div.empty-note", icon("sliders"), h("p", can ? "It doesn't listen to controllers yet." : "Use the Haze app, Chrome or Edge."),
      can ? h("button.btn", { type: "button", onclick: async () => { await setWebMidi(true); paintHere(); } }, "Listen here too") : null));
  };
  paintHere();
  const body = h("div.mm",
    h("section", h("div.mm-head", deskLamp, h("b", "The desk computer"), deskState), desk),
    h("section", h("div.mm-head", hereLamp, h("b", window.hazeDesk ? "This window" : "This browser"), hereSays), here),
    h("p.muted.small", "To put a pad on a button or a fader on a cue list, use Learn on the button or the list itself."));
  const close = modal({ title: "MIDI monitor", body, wide: true, onClose: () => { clearInterval(timer); off(); } });
  timer = setInterval(() => { if (!document.body.contains(body)) { clearInterval(timer); off(); return; } tick(); }, 300);
  tick();
  return close;
}

export const virtualNodeOn = () => !!(state.snap && state.snap.output && state.snap.output.virtual_node);
