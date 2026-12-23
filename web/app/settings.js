// Settings: output, the venue, MIDI and OSC, controllers, the theme, AI.

import { get, post, token } from "./api.js";
import { aiPanel, trainingBlock } from "./aisettings.js";
import { connectedControllers } from "./controllers.js";
import { themeNow, setTheme, resetTheme, ACCENTS, ACCENT_NAMES, DENSITIES, TEXT_SCALE } from "./theme.js";
import { tipsOn, setTips } from "./help.js";
import { webMidiOn, setWebMidi, webMidiSupported, webMidiInputs, webMidiError } from "./webmidi.js";
import { openNodeMonitor, openMidiMonitor, virtualNodeOn } from "./monitors.js";
import { state } from "./store.js";
import { HAS_3D, set3d, stagePanel } from "./view3d.js";
import { run } from "./actions.js";
import { remotePanel } from "./remotepanel.js";
import { ndiPanel } from "./ndisettings.js";
import { h, modal, toast, confirmBox } from "./ui.js";
import { shortcutsOn } from "./shortcuts.js";

// ============================================================== settings
const VENUE_TEMPLATES = [["club", "Club"], ["small_club", "Small club / bar"], ["warehouse", "Warehouse rave"],
  ["concert", "Concert stage"], ["theatre", "Theatre"], ["ballroom", "Ballroom / event"], ["outdoor", "Outdoor stage"]];
// ---- Settings -> Output: where the DMX goes at this venue -------------
// Every venue's lighting network is different, so the node is chosen
// here and saved with the show: Auto (this computer's lighting network),
// one node's IP, or a broadcast address.  Find nodes polls every adapter.
function outputSection(con) {
  const box = h("div.out-box");
  const mode = h("select.select",
    h("option", { value: "auto", title: "Broadcast on this computer's lighting network" }, "Auto (my lighting network)"),
    h("option", { value: "node" }, "One node: send to its IP"),
    h("option", { value: "broadcast" }, "Broadcast address I choose"),
    h("option", { value: "usb" }, "A USB DMX box"));
  // a USB box shows up as a serial port (COM3, /dev/ttyUSB0): one universe
  const usbPort = h("select.select", { "aria-label": "USB interface port" });
  const usbField = h("label.field", h("span", "USB interface"), usbPort);
  // two kinds of box: one with its own processor (Enttec Pro protocol), or
  // a bare FTDI chip the computer drives itself (the cheap "Open DMX" kind)
  const usbKind = h("select.select", { "aria-label": "Kind of USB box" },
    h("option", { value: "usbpro" }, "Enttec DMX USB Pro and compatible (DMXking ultraDMX…)"),
    h("option", { value: "opendmx" }, "Open DMX / cheap FTDI box (~20 EUR)"));
  const kindField = h("label.field", h("span", "Kind of box"), usbKind);
  const usbHint = h("p.muted.small");
  const syncHint = () => {
    usbHint.textContent = usbKind.value === "opendmx"
      ? "Enttec Open DMX USB and the cheap clones: this computer makes the DMX signal itself (~30 times a second). "
        + "On Windows the box must show up as a COM port: Device Manager -> the USB Serial Converter -> Advanced -> tick Load VCP. "
        + "One box is one universe: universe 1."
      : "Boxes with their own processor: Enttec DMX USB Pro / Mk2, DMXking ultraDMX and clones. One box is one universe: universe 1. "
        + "Not in the list? Plug it in, then Re-check network.";
  };
  usbKind.addEventListener("change", syncHint);
  const ip = h("input", { type: "text", inputmode: "decimal", placeholder: "e.g. 2.0.0.10", spellcheck: "false", autocomplete: "off" });
  const proto = h("select.select",
    h("option", { value: "" }, `Default (${(con.transport || "artnet") === "sacn" ? "sACN" : "Art-Net"})`),
    h("option", { value: "artnet" }, "Art-Net"),
    h("option", { value: "sacn" }, "sACN (E1.31)"));
  const status = h("div.out-status");
  const findBtn = h("button.btn", { onclick: (e) => find(e.currentTarget) }, "Find nodes");
  const adapters = h("div.out-list");
  const nodes = h("div.out-list");
  const syncIp = () => {
    const usb = mode.value === "usb";
    ip.disabled = mode.value === "auto";
    ip.parentElement.style.opacity = ip.disabled ? 0.5 : 1;
    ip.parentElement.hidden = proto.parentElement.hidden = usb;
    usbField.hidden = usbHint.hidden = kindField.hidden = !usb;
    syncHint();
    findBtn.hidden = usb;
  };
  const showPorts = (net) => {
    const ports = net.usb_ports || [];
    const cur = net.target.mode === "usb" ? net.target.host : "";
    usbPort.replaceChildren(...(ports.length ? ports : [""]).concat(cur && !ports.includes(cur) ? [cur] : [])
      .map((p) => h("option", { value: p, selected: p === cur }, p || "None found")));
  };
  const target = () => mode.value === "usb" ? { mode: "usb", host: usbPort.value, transport: usbKind.value } :
    { mode: mode.value, host: mode.value === "auto" ? "" : ip.value.trim(), transport: proto.value };
  mode.addEventListener("change", syncIp);

  const verdict = (net) => {
    const r = net.resolved || {};
    const usbOut = r.transport === "usbpro" || r.transport === "opendmx";
    const lines = [h("div", h("b", "Sending to "), h("span.mono", usbOut ? r.host : `${r.host}:${r.port}`),
      ` · ${r.transport === "opendmx" ? "Open DMX box, universe 1" : usbOut ? "USB interface, universe 1" : r.transport === "sacn" ? "sACN" : "Art-Net"}`,
      net.target.mode === "auto" && net.env_host ? " (set in the desk's settings file)" : "",
      ` · ${con.hz || 40} Hz`)];
    const c = net.check;
    const cap = (t) => t.charAt(0).toUpperCase() + t.slice(1);
    if (c) lines.push(h(c.ok ? "div.out-ok" : "div.out-bad", `${c.ok ? "✓" : "⚠"} ${cap(c.message)}`));
    else if (r.host === "255.255.255.255") lines.push(h("div.out-bad", "⚠ Global broadcast: it leaves by one network only. Pick the node or connect to the lighting network."));
    status.replaceChildren(...lines);
  };
  const showAdapters = (net) => {
    const rows = net.interfaces || [];
    adapters.replaceChildren(h("div.muted.small", "This computer's networks"),
      ...(rows.length ? rows.map((i) => h("div.out-row",
        h("span.mono", `${i.ip}${i.mask ? " / " + i.mask : ""}`),
        h("span.muted.small", i.name || ""),
        i.ip.startsWith("2.") ? h("span.out-tag", "Art-Net range") : null))
        : [h("div.out-bad", "No network found. Plug in the lighting network cable.")]));
  };
  const refresh = async () => {
    try {
      const net = await get("/api/console/network");
      mode.value = net.target.mode;
      ip.value = net.target.host || "";
      proto.value = net.target.mode === "usb" ? "" : net.target.transport || "";
      if (net.target.mode === "usb") usbKind.value = net.target.transport || "usbpro";
      routes = { ...(net.target.routes || {}) };
      priority.value = net.target.priority ?? "";
      priField.hidden = (net.resolved || {}).transport !== "sacn";
      showPorts(net); syncIp(); verdict(net); showAdapters(net); drawRoutes();
      return net;
    } catch (err) {
      status.replaceChildren(h("div.out-bad", err.message));
      return null;
    }
  };
  const apply = async (params) => {
    const res = await run("set_dmx_target", params, { toast: true });
    if (res.ok) await refresh();
  };
  const find = async (btn) => {
    btn.disabled = true;
    nodes.replaceChildren(h("div.muted.small", "Asking every network for Art-Net nodes…"));
    try {
      const d = await post("/api/console/scan", { import: false });
      const r = d.result || {};
      const found = r.nodes || [];
      if (!found.length) {
        nodes.replaceChildren(h("div.out-bad", r.message || r.scan_error || "No node answered."),
          h("div.muted.small", "Some nodes don't answer polls. If you know the node's IP (it is often on a label), type it above and choose \u201cOne node\u201d."));
        return;
      }
      nodes.replaceChildren(h("div.muted.small", `${found.length} node(s) answered`),
        ...found.map((n) => h("div.out-row",
          h("span.mono", n.ip),
          h("span", n.long_name || n.name || "Art-Net node"),
          h("span.muted.small", (n.output_ports || []).length ? `universes ${n.output_ports.map((pa) => pa + 1).join(", ")}` : ""),
          h("button.btn.small", { onclick: () => apply({ mode: "node", host: n.ip }) }, "Use this node"))));
    } catch (err) {
      nodes.replaceChildren(h("div.out-bad", err.message));
    } finally {
      btn.disabled = false;
    }
  };
  // a big rig: a universe goes to a node of its own (one node per truss)
  const routesBox = h("div.out-routes");
  const priority = h("input", { type: "number", min: 0, max: 200, step: 1, placeholder: "100" });
  const priField = h("label.field", { title: "When two desks send the same universe, the higher number wins (default 100)" },
    h("span", "sACN priority (0-200)"), priority);
  let routes = {};
  const drawRoutes = () => {
    const rows = Object.entries(routes).sort((a, b) => +a[0] - +b[0]);
    routesBox.replaceChildren(
      h("div.muted.small", "Universes to a node of their own (the rest go to the target above):"),
      ...rows.map(([u, ip]) => h("div.out-row",
        h("span.mono", `Universe ${u}`), h("span", "→"), h("span.mono", ip),
        h("button.btn.small.ghost", { "aria-label": `Stop sending universe ${u} to its own node`,
          onclick: () => { delete routes[u]; apply({ routes }); } }, "Remove"))),
      (() => {
        const uni = h("input", { type: "number", min: 1, max: 4096, placeholder: "universe", "aria-label": "Universe" });
        const node = h("input", { type: "text", inputmode: "decimal", placeholder: "node IP, e.g. 2.0.0.12", "aria-label": "Node IP" });
        return h("div.row-btns", uni, node, h("button.btn.small", { onclick: () => {
          const u = parseInt(uni.value, 10);
          if (!(u >= 1 && u <= 4096) || !node.value.trim()) { toast("A universe (1-4096) and the node's IP", "bad"); return; }
          apply({ routes: { ...routes, [u]: node.value.trim() } });
        } }, "Add"));
      })());
  };
  priority.addEventListener("change", () => apply({ priority: priority.value.trim() }));
  box.append(
    h("div.form-grid.out-grid",
      h("label.field", h("span", "Send DMX to"), mode),
      h("label.field", h("span", "Node / broadcast IP"), ip),
      h("label.field", h("span", "Protocol"), proto), usbField, kindField),
    usbHint,
    h("div.row-btns",
      h("button.btn.primary", { onclick: () => apply(target()) }, "Apply"),
      findBtn,
      h("button.btn", { onclick: refresh }, "Re-check network")),
    status, nodes, adapters,
    h("details.out-more", h("summary.small", "More universes: a node per universe, sACN priority"),
      routesBox, h("div.form-grid", priField)),
    h("p.muted.small", "Saved with the show, so each venue keeps its own node. Changes apply straight away, no restart."),
    h("div.row-btns",
      h("button.btn", { onclick: () => openNodeMonitor() }, virtualNodeOn() ? "Virtual node (on)…" : "Virtual node…"),
      h("span.muted.small", "test the whole output and RDM with no hardware")));
  ip.addEventListener("keydown", (e) => { if (e.key === "Enter") apply({ mode: mode.value === "auto" ? "node" : mode.value, host: ip.value.trim(), transport: proto.value }); });
  status.append(h("div.muted.small", "Checking the network…"));
  refresh();
  return box;
}

// Settings' pages, grouped, with the words the command bar finds them by
export const SETTINGS_PAGES = [
  ["output", "Output", "output dmx node art-net sacn usb universe ip network send"],
  ["venue", "Venue", "venue room size template width depth ceiling describe"],
  ["screen", "Screen & 3D", "screen gig mode theme dark show dark 3d quality window number keys calm flashing strobe flashes epilepsy photosensitive"],
  ["video", "Video (NDI)", "ndi video network led screen wall media server resolume obs vmix send out stream camera"],
  ["midi", "MIDI & OSC", "midi osc controller stream deck monitor learn launchpad apc"],
  ["hue", "Philips Hue", "hue lamps smart bridge"],
  ["standby", "Spare desk", "spare desk standby second computer take over failover backup desk"],
  ["library", "Fixture library", "fixture library import gdtf qxf ofl inbox types"],
  ["backup", "Show backups", "backup show copy usb onedrive dropbox cloud folder"],
  ["ai", "AI", "ai copilot key model memory"],
];
const SETTINGS_GROUPS = [
  ["The show", ["output", "venue"]],
  ["This computer", ["screen"]],
  ["Plugged in", ["phone", "video", "midi", "hue", "standby"]],
  ["Files and AI", ["library", "backup", "ai"]],
];

/** Settings, opened on one of its pages ("ai", "output"...). */
export function openSettingsAt(tab) {
  try { localStorage.setItem("haze.settingsTab", tab); } catch (e) { /* fine */ }
  return openSettings();
}

/** Calm flashing: strobes in the 3D shimmer instead of flashing the
 *  screen (for anyone who mustn't watch flashing light); the real lights
 *  strobe as programmed.  Kept on this computer, every 3D window follows. */
function calmRow() {
  const box = h("input", { type: "checkbox" });
  try { box.checked = localStorage.getItem("haze.calm") === "1"; } catch (e) { /* private */ }
  box.addEventListener("change", () => {
    try { localStorage.setItem("haze.calm", box.checked ? "1" : "0"); } catch (e) { /* private */ }
    stagePanel().then((m) => { const st = m && m.getStage(); if (st) st.setOptions({ calm: box.checked }); }).catch(() => {});
  });
  return h("label.check", { title: "For anyone who mustn't watch flashing light: in the 3D a strobing light glows and shimmers slowly instead of flashing. The real lights strobe as programmed." },
    box, h("span", "Calm flashing: strobes in the 3D shimmer instead of flashing the screen"));
}

export async function openSettings() {
  const status = await get("/api/status").catch(() => ({}));
  const con = status.console || {};
  const v = (state.snap && state.snap.venue) || {};
  const room = v.room || {};
  const auto = v.auto || !room.width;
  const w = h("input", { type: "number", min: 4, step: 0.5, value: auto ? "" : room.width, placeholder: "auto" });
  const d = h("input", { type: "number", min: 4, step: 0.5, value: auto ? "" : room.depth, placeholder: "auto" });
  const ht = h("input", { type: "number", min: 2.2, step: 0.1, value: auto ? "" : room.height, placeholder: "auto" });
  const tpl = h("select.select", ...VENUE_TEMPLATES.map(([k, label]) => h("option", { value: k }, label)));
  tpl.value = v.template || "club";
  const view3d = h("input", { type: "checkbox", checked: HAS_3D });
  view3d.addEventListener("change", () => set3d(view3d.checked));
  const gigBox = h("input", { type: "checkbox" });
  gigBox.checked = document.body.classList.contains("gig");
  gigBox.addEventListener("change", () => {
    document.body.classList.toggle("gig", gigBox.checked);
    try { localStorage.setItem("haze.gig", gigBox.checked ? "1" : "0"); } catch (e) { /* ignore */ }
  });
  const midi = status.midi || {};
  // one section at a time, its name down the side: output first, it is
  // what matters at a gig
  const sections = [
    ["output", "Output", [outputSection(con), strobeSafetyRow(), safeStartRow()]],
    ["venue", "Venue", [
      h("p.muted.small", auto ? "No room drawn yet: the 3D view sizes one around your lights."
        : `${v.name || "Room"}: ${room.width} × ${room.depth} m, ${room.height} m ceiling · ${(v.rigging || []).length} rigging · ${(v.zones || []).length} zones`),
      h("div.row-btns", h("button.btn.primary", { onclick: () => import("./roomdialog.js").then((m) => m.openRoomDialog()) }, "Make the room…"),
        h("span.muted.small", "a shape and its sizes, described in words, a template, a floor plan, or drawn")),
      h("div.row-btns", h("button.btn", { onclick: () => import("./venuepanel.js").then((m) => m.resetVenue()) }, "Clear the venue…"),
        h("span.muted.small", "everything out of the room to design it again; the lights stay")),
      h("h3", "Start from a template"),
      h("div.form-grid",
        h("label.field", h("span", "Template"), tpl),
        h("div.field", h("span", " "), h("button.btn", {
          onclick: async () => {
            if (!(await confirmBox("Replace the venue", "Start from this template? The room, rigging and zones are replaced; your lights stay where they are (Undo takes it back).", { ok: "Replace" }))) return;
            run("venue_template", { name: tpl.value, width: +w.value || null, depth: +d.value || null, height: +ht.value || null }, { toast: true });
          },
        }, "Use template"))),
      h("h3", "Room size"),
      h("div.form-grid",
        h("label.field", h("span", "Width (m)"), w), h("label.field", h("span", "Depth (m)"), d), h("label.field", h("span", "Ceiling (m)"), ht),
        h("div.field", h("span", " "), h("button.btn", {
          onclick: () => run("venue_room", { width: +w.value || null, depth: +d.value || null, height: +ht.value || null }, { toast: true }),
        }, "Resize room"))),
      describeRoomRow(),
      skyRow(v)]],
    ["screen", "Screen & 3D", [
      h("label.check", gigBox, h("span", "Gig mode: big buttons and text everywhere")),
      // (a choice about the number keys: only while the keyboard shortcuts are on - shortcuts.js)
      !shortcutsOn() ? null : (() => {
        const box = h("input", { type: "checkbox" });
        try { box.checked = localStorage.getItem("haze.digitsSelect") === "1"; } catch (e) { /* fine */ }
        box.addEventListener("change", () => { try { localStorage.setItem("haze.digitsSelect", box.checked ? "1" : "0"); } catch (e) { /* fine */ } });
        return h("label.check", box, h("span", "Number keys pick lights 1-9 directly (the old way; normally they start a command: 1 THRU 4 @ 70)"));
      })(),
      themeRow(),
      updateRow(),
      h("h3", "3D view"),
      window.hazeDesk && window.hazeDesk.win ? h("div.row-btns",
        h("button.btn.primary", { onclick: () => window.hazeDesk.win.pick("stage") }, "Open the 3D window"),
        h("button.btn", { onclick: () => window.hazeDesk.win.pick("ontop") }, "Keep it on top / not"),
        h("span.muted.small", "its own window: put it on a second screen, or full screen")) : null,
      h("label.check", view3d, h("span", "Also show the 3D in this window (the desk reloads)")),
      h("p.muted.small", "The 3D always draws at its best, on any computer: beams as light in the haze, 16 lights casting shadows, "
        + "mirror floors, smooth edges - on the screen, in films and in VR."),
      calmRow()]],
    ["video", "Video (NDI)", [ndiPanel()]],
    ["midi", "MIDI & OSC", [
      h("p.muted.small", "On the desk computer: " + (midi.enabled ? (midi.open ? `listening to ${midi.device}` : (midi.error || "no MIDI device found")) : "MIDI is off (MIDI_ENABLED=false).")),
      webMidiRow(),
      h("div.row-btns", h("button.btn", { onclick: () => openMidiMonitor() }, "MIDI monitor…"),
        h("span.muted.small", "see what a controller sends and what it did")),
      h("h3", "OSC"),
      oscRow(),
      h("h3", "OSC out"),
      oscOutRow(),
      h("h3", "Stream Deck"),
      streamDeckRow()]],
    ["library", "Fixture library", [
      h("p.muted.small", `${status.fixtures ?? "?"} fixture types installed.`),
      h("div.row-btns", h("button.btn", {
        onclick: async () => {
          const r = await post("/api/fixtures/import", {}).catch((e) => ({ error: e.message }));
          if (r.error) toast(r.error, "bad");
          else toast(`Imported ${(r.imported || []).length} file(s) from fixtures_inbox/` + ((r.errors || []).length ? ` · ${(r.errors || []).length} failed` : ""), (r.errors || []).length ? "bad" : "ok");
        },
      }, "Import fixture files from fixtures_inbox/"), h("span.muted.small", ".gdtf, .qxf or OFL .json"))]],
    ["backup", "Show backups", [backupPanel()]],
    ["hue", "Philips Hue", [huePanel()]],
    ["standby", "Spare desk", [standbyPanel()]],
    ["phone", "Phone & tablet", [remotePanel()]],
    ["ai", "AI", [aiPanel(), trainingBlock()]],
  ];
  let last = "output";
  try { last = localStorage.getItem("haze.settingsTab") || last; } catch (e) { /* fine */ }
  if (!sections.some(([k]) => k === last)) last = "output";
  const nav = h("nav.set-nav", { role: "tablist", "aria-orientation": "vertical", "aria-label": "Settings sections" });
  const pane = h("div.set-pane");
  const show = (key) => {
    for (const b of nav.children) b.setAttribute("aria-selected", String(b.dataset.k === key));
    const sec = sections.find(([k]) => k === key);
    pane.replaceChildren(h("h2.set-title", sec[1]), ...sec[2]);
    try { localStorage.setItem("haze.settingsTab", key); } catch (e) { /* fine */ }
  };
  // grouped: the show, this computer, what plugs in, files and the AI
  for (const [title, keys] of SETTINGS_GROUPS) {
    nav.append(h("div.set-group", title));
    for (const k of keys) {
      const sec = sections.find(([x]) => x === k);
      if (sec) nav.append(h("button", { role: "tab", dataset: { k }, onclick: () => show(k) }, sec[1]));
    }
  }
  show(last);
  const body = h("div.settings", nav, pane);
  let close = () => {};
  close = modal({ title: "Settings", body, wide: true, foot: [
    h("span.muted.small", "Changes apply straight away - the show's settings are kept with the show, this computer's on this computer."),
    h("span.grow"), h("button.btn", { onclick: () => close() }, "Close")] });
}

// Backup: every saved show copied off this computer (a dead laptop at a
// gig must not take the show with it) - a cloud folder or a USB stick.
// Strobe safety: nothing the desk sends flashes faster than 3 a second
// (photosensitive epilepsy guidance) - buttons, the desk strobe, and a
// light's own strobe channel in a cue.  Kept for this desk.
function strobeSafetyRow() {
  const on = !!(state.snap && state.snap.strobe_cap);
  const box = h("input", { type: "checkbox", checked: on,
    onchange: () => run("strobe_limit", { safe: box.checked }, { toast: true }) });
  return h("div.field",
    h("h4", "Strobe safety"),
    h("label.check", box, " Strobes at most 3 flashes a second (safe for people with photosensitive epilepsy)"),
    h("p.muted.small", "Buttons, the desk's strobe and every light's own strobe channel are slowed to it - even a cue that asks for faster. "
      + "Venues and events with a strobe warning policy often require it."));
}

// Safe start: going live (or opening a show while live) fades the lights up
// from black instead of putting the whole look on in one frame.
function safeStartRow() {
  const now = state.snap && state.snap.safe_start != null ? +state.snap.safe_start : 3;
  const pick = h("select", { onchange: () => run("safe_start", { seconds: +pick.value }, { toast: true }) },
    ...[[0, "Off: at once"], [1, "1 second"], [3, "3 seconds"], [5, "5 seconds"], [10, "10 seconds"]]
      .map(([v, t]) => h("option", { value: v, selected: v === now }, t)));
  return h("div.field",
    h("h4", "Safe start"),
    h("label", "Going live, the lights fade up from black over ", pick),
    h("p.muted.small", "So the whole rig doesn't slam on at full in front of a waiting room. The same when you open a show while live. Blind is never slowed. Kept for this desk."));
}

function backupPanel() {
  const box = h("div.backup-box");
  const folder = h("input", { type: "text", placeholder: "e.g. C:\\Users\\you\\OneDrive or E:\\", spellcheck: "false", style: { width: "100%" } });
  const places = h("div.chip-row");
  const status = h("div.out-status");
  const paint = (r) => {
    folder.value = r.folder || "";
    status.replaceChildren(r.on
      ? h(r.last_error ? "div.out-bad" : "div.out-ok", r.last_error ? `⚠ The last copy failed: ${r.last_error}` : `✓ Every saved show is copied to ${r.where} · last copy ${r.age}`)
      : h("div.out-bad", "Off: shows live only on this computer."));
    places.replaceChildren(...(r.places || []).map((p) => h("button.chip", { title: p.path, onclick: () => { folder.value = p.path; } }, p.label)));
  };
  const load = async () => { const r = await run("backup", {}, { silentError: true }); if (r.ok) paint(r); };
  const set = async (value) => { const r = await run("backup", { folder: value }, { toast: true }); if (r.ok) paint(r); };
  box.append(
    h("p.muted.small", "Every time a show is saved, it (and its earlier versions) is copied here too, under “Haze shows”. "
      + "A OneDrive, Dropbox or Google Drive folder syncs it to the cloud by itself; a USB stick goes home with you."),
    h("label.field", h("span", "Backup folder"), folder),
    places,
    h("div.row-btns",
      h("button.btn.primary", { onclick: () => set(folder.value.trim()) }, "Use this folder"),
      h("button.btn", { onclick: async () => { const r = await run("backup_now", {}, { toast: true }); if (r.ok) load(); } }, "Back up all shows now"),
      h("button.btn", { onclick: () => import("./dialogs.js").then((m) => m.openBackupRestore()) }, "Restore from backup…"),
      h("button.btn.ghost", { onclick: () => set("") }, "Turn off")),
    status);
  load();
  return box;
}

// Philips Hue: smart lamps follow desk lights (a party room, a small bar).
// Pair once with the bridge's round button; each lamp then picks the desk
// light it copies.  The bridge's key never comes to this page.
function huePanel() {
  const box = h("div.hue-box");
  const host = h("input", { type: "text", placeholder: "e.g. 192.168.1.20", spellcheck: "false", autocomplete: "off", style: { width: "180px" } });
  const found = h("div.chip-row");
  const status = h("div.out-status");
  const lampsBox = h("div");
  const heads = () => ((state.snap && state.snap.patch) || []).map((x) => [x.head_no, `${x.head_no} · ${x.name}`]);
  let st = (state.snap && state.snap.hue) || {};
  const paint = () => {
    host.value = host.value || st.host || "";
    status.replaceChildren(st.paired
      ? h(st.error ? "div.out-bad" : "div.out-ok", st.error ? `⚠ ${st.error}` : `✓ Paired with the bridge at ${st.host} · ${st.links} lamp(s) follow the desk`)
      : h("div.out-bad", "Not paired: press the round button on top of the Hue bridge, then Pair within 30 seconds."));
  };
  const refresh = async () => { const r = await run("hue", {}, { silentError: true }); if (r.ok) { st = r.hue; paint(); } };
  const lamps = async () => {
    const r = await run("hue_lights", {}, { toast: true });
    if (!r.ok) return;
    const byLamp = {};
    for (const [hd, lp] of Object.entries(st.map || {})) byLamp[lp] = hd;
    lampsBox.replaceChildren(h("table.hue-lamps",
      h("tr", h("th", "Hue lamp"), h("th", "Follows desk light"), h("th", "")),
      ...r.lamps.map((lp) => {
        const pick = h("select", { "aria-label": `Desk light for ${lp.name}` },
          h("option", { value: "" }, "-"),
          ...heads().map(([n, label]) => h("option", { value: n, selected: String(byLamp[lp.id]) === String(n) }, label)));
        pick.addEventListener("change", async () => {
          const was = byLamp[lp.id];
          const res = pick.value ? await run("hue_link", { head: +pick.value, lamp: lp.id }, { toast: true })
            : was ? await run("hue_link", { head: +was, lamp: "" }, { toast: true }) : { ok: true };
          if (res.ok && res.hue) { st = res.hue; paint(); }
          lamps();
        });
        return h("tr",
          h("td", lp.name, lp.colour ? "" : h("span.muted.small", " (white only)"), lp.reachable ? "" : h("span.muted.small", " · not reachable")),
          h("td", pick),
          h("td", h("button.btn.small", { onclick: () => run("hue_flash", { lamp: lp.id }, { toast: true }) }, "Blink")));
      })));
  };
  box.append(
    h("p.muted.small", "Hue lamps copy a desk light's colour and brightness, so a room with smart bulbs needs no DMX. "
      + "The bridge takes about ten changes a second in all: fine for looks and slow fades, too slow for chases and strobes."),
    h("div.row-btns",
      h("label.field", h("span", "Bridge address"), host),
      h("button.btn", { onclick: async () => {
        const r = await run("hue_find", {}, { toast: true });
        found.replaceChildren(...((r.ok && r.bridges) || []).map((b) => h("button.chip", { onclick: () => { host.value = b.host; } }, `${b.name} ${b.host}`)));
      } }, "Find"),
      h("button.btn.primary", { onclick: async () => {
        const r = await run("hue_pair", { host: host.value.trim() }, { toast: true });
        if (r.ok) { st = r.hue; paint(); lamps(); }
      } }, "Pair")),
    found,
    status,
    h("div.row-btns",
      h("button.btn", { onclick: lamps }, "Show the lamps"),
      h("button.btn.ghost", { onclick: async () => {
        if (!(await confirmBox("Forget the Hue bridge", "Its lamps stop following the desk until you pair again.", { ok: "Forget" }))) return;
        const r = await run("hue", { forget: true }, { toast: true });
        if (r.ok) { st = r.hue; paint(); lampsBox.replaceChildren(); }
      } }, "Forget the bridge")),
    lampsBox);
  paint();
  refresh().then(() => { if (st.paired) lamps(); });
  return box;
}

// A room from words ("a 12 x 8 m club, bar on the left, DJ booth on a
// 40 cm riser"): first what the desk understood, then build it.
// The sky over a venue with no roof (web/js/stage/sky.js): night, a city
// night, sunset, overcast, daylight, or a 360-degree photo of the real
// place; turned to where the sun sets (or the photo's view is).
const SKY_NAMES = [["night", "Night, with stars"], ["city", "Night in a city (an orange glow, few stars)"],
  ["dusk", "Sunset"], ["overcast", "Overcast"], ["day", "Daylight (the lights hardly show)"], ["picture", "Your own 360° picture…"]];

function skyRow(v) {
  const room = (v && v.room) || {};
  const outdoor = room.ceiling === "none";
  const cur = String(room.sky || "night");
  const sel = h("select.select", { "aria-label": "Sky" }, ...SKY_NAMES.map(([id, label]) => h("option", { value: id }, label)));
  sel.value = cur.startsWith("picture:") ? "picture" : cur;
  const file = h("input", { type: "file", accept: "image/jpeg,image/png,image/webp", hidden: true });
  const set = (sky) => run("venue_room", { sky }, { toast: true });
  file.addEventListener("change", async () => {
    const f = file.files[0];
    file.value = "";
    if (!f) { sel.value = cur.startsWith("picture:") ? "picture" : cur; return; }
    try {
      const t = token();
      toast(`Sending ${f.name}…`, "", 1600);
      const r = await fetch("/api/console/screen_media", { method: "POST", body: f,
        headers: { "Content-Type": "application/x-haze-upload", ...(t ? { "X-Haze-Token": t } : {}) } });
      const d = await r.json().catch(() => ({}));
      if (!r.ok || !d.id) throw new Error(d.error || `upload failed (${r.status})`);
      set(`picture:upload:${d.id}`);
    } catch (e) {
      toast(e.message || String(e), "bad");
      sel.value = cur.startsWith("picture:") ? "picture" : cur;
    }
  });
  sel.addEventListener("change", () => { if (sel.value === "picture") file.click(); else set(sel.value); });
  const turn = h("input", { type: "range", min: 0, max: 359, step: 1, value: Math.round(+room.sky_turn || 0), "aria-label": "Turn the sky" });
  turn.addEventListener("change", () => run("venue_room", { sky_turn: +turn.value }, { silentError: true }));
  return h("div",
    h("h3", "Sky"),
    h("p.muted.small", outdoor
      ? "Over this venue (no roof): what the audience sees above the stage, and the light it gives. In daylight the lights hardly show - worth seeing before an early slot."
      : "Shows over a venue with no roof (the Outdoor template, or a room with no ceiling)."),
    h("div.form-grid",
      h("label.field", h("span", "Sky"), sel),
      h("label.field", h("span", "Turn it (where the sun sets, or your picture's view)"), turn)),
    file);
}

function describeRoomRow() {
  const text = h("textarea", { rows: 2, placeholder: "e.g. a 12 x 8 m club, 4 m ceiling, bar on the left, DJ booth on a 40 cm riser", style: { width: "100%" } });
  const said = h("p.muted.small", "");
  const check = async () => {
    const r = await run("venue_describe", { text: text.value, apply: false }, { silentError: true });
    said.textContent = r.ok ? `Understood: ${(r.understood || []).join(", ") || "nothing yet"}` + ((r.unsure || []).length ? ` · guessed: ${r.unsure.join(", ")}` : "") : (r.error || "");
    return r;
  };
  return h("div",
    h("h3", "Describe the room"),
    text, said,
    h("div.row-btns",
      h("button.btn", { onclick: check }, "What would it build?"),
      h("button.btn.primary", { onclick: async () => {
        if (!(await confirmBox("Build the room", "Replace the room with this one? Your lights stay patched (Undo takes it back).", { ok: "Build" }))) return;
        run("venue_describe", { text: text.value }, { toast: true });
      } }, "Build it")));
}

// A backup desk: this computer follows the main desk live and takes over
// the lights if the main one stops.  The main desk's pairing code stays on
// this computer and never comes back to this page.
function standbyPanel() {
  const box = h("div.standby-box");
  let st = (state.snap && state.snap.standby) || {};
  const host = h("input", { type: "text", placeholder: "e.g. 192.168.1.20:8787", spellcheck: "false", autocomplete: "off", style: { width: "200px" }, value: st.host || "" });
  const code = h("input", { type: "password", placeholder: st.has_code ? "(kept)" : "ABCDE-23456", autocomplete: "off", style: { width: "150px" } });
  const after = h("input", { type: "number", min: 1, max: 30, step: 1, value: st.after || 3, style: { width: "70px" } });
  const auto = h("input", { type: "checkbox", checked: st.auto !== false });
  const status = h("div.out-status");
  const paint = () => {
    status.replaceChildren(
      st.took_over ? h("div.out-bad", `⚠ This desk took over the lights (${st.took_over.why}).` + (st.main_back ? " The main desk is back: only one of them should send - stop the other one's output." : ""))
        : st.following ? h(st.error ? "div.out-bad" : "div.out-ok", st.error ? `⚠ ${st.error}` : `✓ Following ${st.host}${st.show_file ? ` (show “${st.show_file}”)` : ""} · seen ${st.seen_s ?? "?"} s ago · this desk's output is off`)
          : h("div.muted.small", "Not following a main desk."));
  };
  const act = async (name, params) => { const r = await run(name, params, { toast: true }); if (r.ok && r.standby) { st = r.standby; paint(); } return r; };
  box.append(
    h("p.muted.small", "Run a second computer as a spare: it copies the main desk's show and what is live (cues, faders, master, programmer, timeline, buttons) "
      + "twice a second with its own output off. If the main desk stops answering, this one takes over the lights where the main one was. "
      + "On the main desk, allow other computers (the desktop app: Desk → Other computers, phones and tablets) to see its address and pairing code."),
    h("div.row-btns",
      h("label.field", h("span", "Main desk address"), host),
      h("label.field", h("span", "Its pairing code"), code)),
    h("div.row-btns",
      h("label.check", auto, h("span", "Take over by itself when the main desk is quiet for")), after, h("span.muted.small", "seconds")),
    h("div.row-btns",
      h("button.btn.primary", { onclick: () => act("standby", { host: host.value.trim(), ...(code.value.trim() ? { code: code.value.trim() } : {}), after: +after.value || 3, auto: auto.checked }) }, "Follow the main desk"),
      h("button.btn.danger", { onclick: async () => {
        if (await confirmBox("Take over the lights", "This desk's output goes on and it carries on from the main desk's last state. Stop the main desk's output if it is still running.", { ok: "Take over", danger: true })) act("standby_take", {});
      } }, "Take over now"),
      h("button.btn.ghost", { onclick: () => act("standby_stop", {}) }, "Stop following")),
    status);
  paint();
  return box;
}

// OSC in: TouchOSC, Bitfocus Companion, QLab ... play the show.
function oscRow() {
  const o = (state.snap && state.snap.osc) || {};
  const box = h("input", { type: "checkbox" });
  box.checked = !!o.on;
  const port = h("input", { type: "number", min: 1024, max: 65535, value: o.port || 8000, style: { width: "90px" } });
  const note = h("span.muted.small", o.on ? `listening on UDP ${o.port} · ${o.count} message(s)` + (o.last ? ` · last ${o.last.address}` : "") : (o.error || ""));
  const apply = async () => {
    const r = await run("osc", { state: box.checked, port: +port.value || 8000 }, { toast: true });
    if (!r.ok) box.checked = false;
  };
  box.addEventListener("change", apply);
  port.addEventListener("change", () => { if (box.checked) apply(); });
  return h("div",
    h("label.check", box, h("span", "OSC in (TouchOSC, Companion, QLab) on UDP port "), port),
    note,
    h("p.muted.small", "/haze/go 1 · /haze/cue 1 3 · /haze/master 0.8 · /haze/blackout 1 · /haze/button/q1-3 1 · /haze/macro Walk-in · /haze/song \"Track A\" · /haze/cmd \"1-4 red\" · /haze/tap · /haze/bpm 128. Anyone on this network can play the show while it is on."));
}

// The Stream Deck plugin: GO, blackout, buttons, tap and macros on the
// keys; the grand master and playback faders on the dials (Stream Deck +).
// It talks OSC, so OSC in has to be on.
function streamDeckRow() {
  const o = (state.snap && state.snap.osc) || {};
  const download = async () => {
    const t = token();
    const r = await fetch("/api/console/streamdeck_plugin", { headers: t ? { "X-Haze-Token": t } : {} });
    if (!r.ok) { toast(`download failed (${r.status})`, "bad"); return; }
    const name = (/filename="([^"]+)"/.exec(r.headers.get("Content-Disposition") || "") || [0, "com.haze.desk.streamDeckPlugin"])[1];
    const url = URL.createObjectURL(await r.blob());
    const a = h("a", { href: url, download: name });
    document.body.append(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
    toast("Saved. Double-click it to add Haze to the Stream Deck app.");
  };
  return h("div",
    h("div.row-btns", h("button.btn", { onclick: download }, "Get the Stream Deck plugin"),
      h("span.muted.small", "Stream Deck app 6.4 or newer, on Windows or Mac")),
    h("p.muted.small", "Double-click the file to install it, then drag GO, Blackout, Desk button, Tap tempo or Macro onto keys, and Grand master or Playback fader onto the dials. "
      + (o.on ? `It talks to OSC in on port ${o.port}: if you change the port, change it in a key's settings too.`
        : "Turn on OSC in above first: the plugin talks to it (port 8000 unless you change it in a key's settings).")
      + " On another computer, put this desk's address in a key's settings."));
}

// OSC out: where the desk's OSC goes (QLab, Resolume, a video server), and
// whether it reports GO, the master, blackout and buttons there.  Saved
// with the show.  A cue sends its own with Actions -> Send OSC.
function oscOutRow() {
  const o = (state.snap && state.snap.osc_out) || {};
  const host = h("input", { type: "text", value: o.host || "", placeholder: "e.g. 192.168.1.20", spellcheck: "false", autocomplete: "off", style: { width: "160px" } });
  const port = h("input", { type: "number", min: 1, max: 65535, value: o.port || 53000, style: { width: "90px" } });
  const fb = h("input", { type: "checkbox", checked: !!o.feedback });
  const note = h("span.muted.small", o.error || (o.host ? `${o.sent || 0} message(s) sent` : "off"));
  const apply = () => run("osc_out", { host: host.value.trim(), port: +port.value || 53000, feedback: fb.checked }, { toast: true });
  host.addEventListener("change", apply);
  port.addEventListener("change", apply);
  fb.addEventListener("change", apply);
  return h("div",
    h("div.row-btns", h("span", "Send to"), host, h("span", "port"), port,
      h("button.btn.small", { title: "Sends /haze/hello - see it arrive in QLab / Resolume", onclick: () => run("osc_send", { address: "/haze/hello", value: 1 }, { toast: true }) }, "Test"), note),
    h("label.check", fb, h("span", "Tell it what the desk does: /haze/go <list> <cue> · /haze/master 0-1 · /haze/blackout · /haze/button <id>")),
    h("p.muted.small", "A cue sends its own: Cue list → ⋯ → Actions… → Send OSC (QLab: /go, Resolume: /composition/layers/1/clips/2/connect 1). QLab listens on 53000, Resolume on 7000."));
}

// MIDI on this device: a controller plugged into the computer the
// browser runs on plays the buttons given its notes.
// How the screen looks on this computer: density, size, accent, panels'
// brightness, Show dark, motion and hover help.  Kept per computer.
// a newer Haze: told about it, or not (the installed app only)
function updateRow() {
  const u = (state.status && state.status.update) || {};
  if (!u.installed) return null;
  const box = h("input", { type: "checkbox", checked: !u.off,
    onchange: () => post("/api/update", { off: !box.checked }).then(() => toast(box.checked ? "You'll hear when a new Haze is out" : "No more update checks", "ok")).catch(() => {}) });
  return h("label.check", box, h("span", `Tell me when a newer Haze is out (you have ${u.version || "this version"}; it's never installed by itself)`));
}

function themeRow() {
  const box = h("div");
  const paint = () => {
    const t = themeNow();
    const seg = (items, now, pick, fits = () => true) => h("div.seg", ...items.map(([k, label]) =>
      h("button" + (k === now ? ".on" : ""), { type: "button", "aria-pressed": String(k === now), disabled: !fits(k),
        title: fits(k) ? null : "Needs a wider screen", onclick: () => { pick(k); paint(); } }, label)));
    const dark = h("input", { type: "checkbox", checked: t.mode === "showdark" });
    dark.addEventListener("change", () => setTheme({ mode: dark.checked ? "showdark" : "normal" }));
    const bright = h("input", { type: "range", min: 30, max: 100, step: 5, value: Math.round(t.bright * 100), "aria-label": "Panel brightness" });
    bright.addEventListener("input", () => setTheme({ bright: +bright.value / 100 }));
    const custom = /^#/.test(t.accent);
    const pickColour = h("input", { type: "color", value: custom ? t.accent : (ACCENTS[t.accent] || ACCENTS.lit)[0], "aria-label": "Your own accent colour", title: "Your own colour" });
    pickColour.addEventListener("change", () => { setTheme({ accent: pickColour.value }); paint(); });
    const sw = h("div.qe-swatches", ...Object.entries(ACCENTS).map(([k, [c]]) => h("button.qe-sw" + (t.accent === k ? ".on" : ""), {
      type: "button", title: ACCENT_NAMES[k] || k, "aria-label": `Accent: ${ACCENT_NAMES[k] || k}`, style: { background: c }, onclick: () => { setTheme({ accent: k }); paint(); },
    })), h("label.qe-sw-custom" + (custom ? ".on" : ""), pickColour));
    const motion = h("input", { type: "checkbox", checked: t.motion === "reduced" });
    motion.addEventListener("change", () => setTheme({ motion: motion.checked ? "reduced" : "full" }));
    const tips = h("input", { type: "checkbox", checked: tipsOn() });
    tips.addEventListener("change", () => setTips(tips.checked));
    box.replaceChildren(
      h("h3", "Look"),
      h("p.muted.small", "This computer only. The side panel's width and the dock's height: drag their edges. Set up, Program and Live each keep how they were left."),
      h("div.look-rows",
        h("div.look-row", h("span", "Text size"), seg(Object.entries(TEXT_SCALE), t.text, (k) => setTheme({ text: k })),
          h("span.muted.small", "every text on the desk bigger - buttons and rows grow with it, nothing gets cut off")),
        h("div.look-row", h("span", "Density"), seg(Object.entries(DENSITIES), t.density, (k) => setTheme({ density: k })),
          h("span.muted.small", "more on screen, or more room around it")),
        h("div.look-row", h("span", "Accent"), sw),
        h("div.look-row", h("span", "Panel brightness"), bright)),
      h("div.look-checks",
        h("label.check", dark, h("span", "Show dark: the panels in dim red for a dark venue (the 3D view keeps its colours)")),
        h("label.check", motion, h("span", "Reduce motion: no sliding, fading or pulsing")),
        h("label.check", tips, h("span", "Hover help: hold the pointer on any control for what it does"))),
      h("div.row-btns", h("button.btn.ghost", { onclick: () => { resetTheme(); paint(); } }, "Look back to how it came")));
  };
  paint();
  return box;
}

function webMidiRow() {
  const box = h("input", { type: "checkbox" });
  box.checked = webMidiOn();
  const note = h("span.muted.small", "");
  const show = () => {
    const ins = webMidiInputs();
    const ctl = connectedControllers();
    note.textContent = !webMidiSupported() ? "This browser has no MIDI (use Chrome or Edge)."
      : !box.checked ? "" : webMidiError() || (ins.length ? `Listening to ${ins.join(", ")}` : "No controller plugged in yet.")
        + (ctl.length ? ` · Ready layout: ${ctl.map((c) => c.layout).join(", ")} - pads play the buttons page, faders the cue lists.` : "");
  };
  box.disabled = !webMidiSupported();
  box.addEventListener("change", async () => {
    const ok = await setWebMidi(box.checked);
    if (!ok) box.checked = false;
    show();
  });
  show();
  return h("div", h("label.check", box, h("span", "MIDI in the browser: a controller plugged into the computer this screen runs on plays the buttons")), note,
    h("p.muted.small", "Ready layouts with lit pads and moving faders: Akai APC mini / mk2, APC40 / mkII, Novation Launchpad Mini MK3 / X, Behringer X-Touch (Mackie Control mode). Plug one in - it is recognised by name."));
}
