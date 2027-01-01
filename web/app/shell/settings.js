// Settings, in two places: what is about this desk (the screen, safety, the
// backups, the AI) in the Settings window, and what the desk talks to (the
// output, MIDI, OSC, phones, video, Hue, a spare desk) on the Connect page.
// (The room's own settings are on the Room page, the fixture library's on
// Lights.)

import { peekOff, setPeek } from "../rig/peek.js";
import { timecodePanel } from "../music/timecode.js";
import { get, post, token } from "../core/api.js";
import { aiPanel } from "../copilot/aisettings.js";
import { themeNow, setTheme, resetTheme, ACCENTS, ACCENT_NAMES, DENSITIES, TEXT_SCALE } from "../core/theme.js";
import { tipsOn, setTips } from "./help.js";
import { openNodeMonitor, virtualNodeOn } from "../connect/monitors.js";
import { state } from "../core/store.js";
import { HAS_3D, set3d, stagePanel } from "../view3d/view3d.js";
import { run } from "../core/actions.js";
import { icon } from "../core/icons.js";
import { othersPane } from "../connect/remotepanel.js";
import { huePane, midiPane, oscPane, standbyPane, tempoPane, wire } from "../connect/connectpanes.js";
import { requestsPane } from "../connect/djreq.js";
import { ndiPanel } from "../connect/ndisettings.js";
import { count, h, modal, toast } from "../core/ui.js";
import { setShortcuts, shortcutsOn } from "../core/shortcuts.js";

// ============================================================== settings
// ---- Connect -> Output: where the DMX goes at this venue -------------
// Every venue's lighting network is different, so the node is chosen
// here and saved with the show: Auto (this computer's lighting network),
// one node's IP, or a broadcast address.  Find nodes polls every adapter.
function outputSection(con) {
  const box = h("div.out-box");
  // where the DMX goes: one of four, each saying when it is the right one
  const WAYS = [["auto", "My lighting network", "reaches every node on it", "cable"], ["node", "One node", "only the one you choose", "node"],
    ["broadcast", "Another network", "every node there, by its broadcast address", "cable"], ["usb", "A USB DMX box", "one universe, no network", "usb"]];
  const mode = { value: "auto" };
  const ways = h("div.ow-ways", { role: "radiogroup", "aria-label": "Send DMX to" }, ...WAYS.map(([k, l, d, ic]) => h("button", { type: "button", role: "radio", dataset: { k },
    onclick: () => { mode.value = k; ip.value = net0 && net0.target.mode === k ? net0.target.host || "" : ""; syncIp(); changed(); } }, icon(ic), h("b", l), h("small", d))));
  // a USB box shows up as a serial port (COM3, /dev/ttyUSB0): one universe
  const usbPort = h("select.select", { "aria-label": "USB interface port" });
  const usbField = h("label.field", h("span", "USB interface"), usbPort);
  // two kinds of box: one with its own processor (Enttec Pro protocol), or
  // a bare FTDI chip the computer drives itself (the cheap "Open DMX" kind)
  const usbKind = h("select.select", { "aria-label": "Kind of USB box" },
    h("option", { value: "usbpro" }, "Enttec DMX USB Pro and alike (DMXking ultraDMX…)"),
    h("option", { value: "opendmx" }, "Open DMX, or a cheap box (~20 EUR)"));
  const kindField = h("label.field", h("span", "Kind of box"), usbKind);
  const usbHint = h("p.muted.small");
  const syncHint = () => {
    usbHint.textContent = usbKind.value === "opendmx"
      ? "Enttec Open DMX USB and the cheap clones: this computer makes the DMX signal itself (~30 times a second). "
        + "On Windows the box must show up as a COM port: Device Manager -> the USB Serial Converter -> Advanced -> tick Load VCP. "
        + "One box is one universe: universe 1."
      : "Boxes with their own processor: Enttec DMX USB Pro / Mk2, DMXking ultraDMX and clones. One box is one universe: universe 1. "
        + "Not in the list? Plug it in, then Check again.";
  };
  usbKind.addEventListener("change", syncHint);
  const ip = h("input", { type: "text", inputmode: "decimal", placeholder: "e.g. 2.0.0.10", spellcheck: "false", autocomplete: "off" });
  const proto = h("select.select",
    h("option", { value: "" }, `The usual one (${(con.transport || "artnet") === "sacn" ? "sACN" : "Art-Net"})`),
    h("option", { value: "artnet" }, "Art-Net"),
    h("option", { value: "sacn" }, "sACN (E1.31)"));
  const status = h("div.out-status");
  const findBtn = h("button.btn", { onclick: (e) => find(e.currentTarget) }, "Find nodes");
  const adapters = h("div.out-list");
  const nodes = h("div.out-list");
  const syncIp = () => {
    const usb = mode.value === "usb";
    for (const b of ways.children) { b.classList.toggle("on", b.dataset.k === mode.value); b.setAttribute("aria-checked", String(b.dataset.k === mode.value)); }
    ip.parentElement.hidden = usb || mode.value === "auto";
    ip.previousElementSibling.textContent = mode.value === "node" ? "The node's IP address (often on its label)" : "The network's broadcast address";
    ip.placeholder = mode.value === "node" ? "e.g. 2.0.0.10" : "e.g. 2.255.255.255";
    proto.parentElement.hidden = usb;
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
  // Use this: only when something here is not what the desk uses now
  let used = "";
  const useBtn = h("button.btn.primary", { type: "button", onclick: () => apply(target()) }, "Use this");
  let net0 = null;                        // the network as it was last asked
  const changed = () => { if (net0) verdict(net0); useBtn.disabled = JSON.stringify(target()) === used || (["node", "broadcast"].includes(mode.value) && !ip.value.trim()) || (mode.value === "usb" && !usbPort.value); };
  for (const x of [ip, proto, usbPort, usbKind]) x.addEventListener("input", () => changed());

  // the way it goes, drawn: as it is now, or as the way chosen here would be
  const verdict = (net) => {
    const now = JSON.stringify(target()) === used, how = mode.value;
    const r = now ? net.resolved || {} : how === "usb" ? { transport: usbKind.value, host: usbPort.value || "none plugged in" }
      : { transport: proto.value || con.transport || "artnet", host: how === "auto" ? net.env_host || "" : ip.value.trim() };
    const usbOut = r.transport === "usbpro" || r.transport === "opendmx";
    const c = now ? net.check : null, cap = (t) => t.charAt(0).toUpperCase() + t.slice(1);
    const home = /^(127\.|localhost$)/.test(r.host || ""), test = home && virtualNodeOn();
    const lost = now && !c && r.host === "255.255.255.255", bad = lost || (home && !test) || (c && !c.ok);
    const where = usbOut ? "The USB box" : home ? "This same computer" : how === "node" ? "The node" : how === "auto" && net.env_host ? "The usual address" : "Every node on the network";
    const at = usbOut ? `${r.host} · universe 1` : r.host === "multicast" ? "sACN multicast" : r.host === "255.255.255.255" ? "on every network" : r.host || (how === "auto" ? "found by itself" : "type its address");
    const need = now || how === "auto" ? "" : how === "usb" ? (usbPort.value ? "" : "Plug the box in, press Check again, then Use this.")
      : ip.value.trim() ? "" : "Type its address, then press Use this.";
    const word = need ? `Not in use yet. ${need}` : !now ? "Not in use yet: press Use this to send it this way." : test ? "The virtual node on this computer shows everything that is sent."
      : home ? "Only a program on this computer hears it, no real light. Choose One node, or another way below."
        : lost ? "It leaves by one network only. Choose the node, or connect to the lighting network." : c ? cap(c.message) : "";
    const here = (net.interfaces || [])[0], unis = new Set(((state.snap && state.snap.patch) || []).map((x) => x.universe));
    const stop = (ic, name, more, cls = "") => h("li" + cls, icon(ic), h("b", name), h("small", more));
    status.replaceChildren(
      h("ol.ow-path", stop("computer", "This computer", usbOut ? "no network needed" : here ? here.ip : "no network"),
        h("li.ow-line" + (bad ? ".bad" : now && state.snap && state.snap.live ? ".on" : ""), h("small", usbOut ? "USB" : r.transport === "sacn" ? "sACN" : "Art-Net"), h("i"), h("small", `${con.hz || 40} a second`)),
        stop(usbOut ? "usb" : home ? "computer" : "node", where, at),
        h("li.ow-line" + (bad ? ".bad" : now && state.snap && state.snap.live ? ".on" : ""), h("small", "DMX"), h("i"), h("small", "cable")),
        stop("bulb", `${((state.snap && state.snap.patch) || []).length} lights`, unis.size > 1 ? `${unis.size} universes` : "one universe")),
      word ? h(bad ? "p.ow-word.bad" : "p.ow-word", bad ? icon("warn") : null, word) : null);
  };
  const showAdapters = (net) => {
    const rows = net.interfaces || [];
    adapters.replaceChildren(h("h3", "This computer's networks"),
      ...(rows.length ? rows.map((i) => h("div.out-row", icon("cable"), h("b", i.ip), h("small", [i.name, i.mask].filter(Boolean).join(" · ")),
        i.ip.startsWith("2.") ? h("span.out-tag", "lighting network") : null))
        : [h("div.out-bad", "No network found. Plug in the lighting network's cable.")]));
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
      // (an address set up for this computer goes before the network it finds
      // by itself: the first card says so)
      const first = ways.firstElementChild;
      first.querySelector("b").textContent = net.env_host ? "The usual address" : WAYS[0][1];
      first.querySelector("small").textContent = net.env_host ? `${net.env_host}, set up for this computer` : WAYS[0][2];
      showPorts(net); syncIp(); showAdapters(net); drawRoutes();
      net0 = net;
      used = JSON.stringify(target());
      changed();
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
    nodes.replaceChildren(h("h3", "Nodes"), h("p.muted.small", "Asking every network…"));
    try {
      const d = await post("/api/console/scan", { import: false });
      const r = d.result || {};
      const found = r.nodes || [];
      if (!found.length) {
        nodes.replaceChildren(h("h3", "Nodes"), h("p", r.message || r.scan_error || "No node answered."),
          h("p.muted.small", "Some never answer. If you know the node's address (often on its label), choose One node and type it."));
        return;
      }
      nodes.replaceChildren(h("h3", "Nodes"),
        ...found.map((n) => h("div.out-row", icon("node"), h("b", n.long_name || n.name || "Art-Net node"),
          h("small", [n.ip, (n.output_ports || []).length ? `universe${n.output_ports.length > 1 ? "s" : ""} ${n.output_ports.map((pa) => pa + 1).join(", ")}` : ""].filter(Boolean).join(" · ")),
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
  const tool = (ic, name, says, fn) => h("button.ow-tool", { type: "button", onclick: fn }, icon(ic), h("b", name), h("small", says));
  box.append(status,
    h("section", h("h3", "Send DMX to"), ways,
      h("div.ow-set", h("label.field", h("span", "Address"), ip), h("label.field", h("span", "Protocol"), proto), kindField, usbField, useBtn), usbHint),
    h("div.out-two", h("section.ow-found", nodes, adapters, h("div.row-btns", findBtn, h("button.btn", { onclick: refresh }, "Check again"))),
      h("section", h("h3", "Try it"), h("div.ow-tools",
        tool("node", virtualNodeOn() ? "Virtual node (on)…" : "Virtual node…", "see everything that is sent, with no lights plugged in", () => openNodeMonitor())))),
    h("details.out-more", h("summary.small", "More universes: a node per universe, sACN priority"),
      routesBox, h("div.form-grid", priField)),
    h("p.muted.small", "Kept with the show, so each venue has its own. A change counts straight away."));
  ip.addEventListener("keydown", (e) => { if (e.key === "Enter") apply({ mode: mode.value === "auto" ? "node" : mode.value, host: ip.value.trim(), transport: proto.value }); });
  status.append(h("p.muted.small", "Checking the network…"));
  refresh();
  return box;
}

// The Settings window's pages (each fits its window: nothing to scroll), and Connect's own settings, with the words
// the command box finds them by
export const SETTINGS_PAGES = [
  ["look", "Look", "look text size density gig mode big buttons theme colour accent brightness show dark red reduce motion"],
  ["screen", "Screen & 3D", "screen 3d window monitor hover help live picture number keys touch swipes updates"],
  ["safety", "Safety", "strobe flashes epilepsy photosensitive calm flashing safe start fade up lock going live"],
  ["backup", "Show backups", "backup show copy usb onedrive dropbox cloud folder"],
  ["ai", "AI", "ai copilot key model memory"],
];
export const CONNECT_PAGES = [
  ["output", "Output", "output dmx node art-net sacn usb universe ip network send"],
  ["decks", "Tempo and DJ decks", "tempo bpm tap beat cdj xdj pro dj link ableton decks"],
  ["midi", "MIDI controllers", "midi controller monitor learn launchpad apc pads faders"],
  ["osc", "Stream Deck and OSC", "osc stream deck touchosc companion qlab resolume"],
  ["phone", "Phones and other computers", "phone tablet remote qr code other computer laptop network pairing"],
  ["requests", "Requests from the DJ", "dj host requests phone link ask"],
  ["video", "Video (NDI)", "ndi video network led screen wall media server resolume obs vmix send out stream camera"],
  ["hue", "Philips Hue", "hue lamps smart bridge"],
  ["timecode", "Timecode", "timecode mtc ltc smpte follow timeline clock"],
  ["standby", "Spare desk", "spare desk standby second computer take over failover backup desk"],
];
const LIBRARY = ["library", "Fixture library"];
const nameOf = (key) => ([...SETTINGS_PAGES, ...CONNECT_PAGES, LIBRARY].find(([k]) => k === key) || [])[1];

/** One page's controls (the Settings window and the Connect page show them). */
export async function settingsPane(key) {
  const status = ["output", "midi", "library"].includes(key) ? await get("/api/status").catch(() => ({})) : {};
  const make = {
    output: () => [outputSection(status.console || {})],
    midi: () => midiPane(status.midi || {}),
    decks: () => [tempoPane()],
    osc: () => [oscPane()],
    phone: () => [othersPane()],
    requests: requestsPane,
    video: () => [ndiPanel()],
    hue: () => [huePane()],
    timecode: () => [timecodePanel()],
    standby: () => [standbyPane()],
    library: () => libraryPane(status),
    look: () => [themeRow()],
    screen: screenPane,
    safety: () => [h("div.out-box.out-two", strobeSafetyRow(), safeStartRow(), h("section", h("h3", "On this screen"), calmRow()),
      h("section", h("h3", "The lock"), offerLockRow()))],
    backup: () => [backupPanel()],
    ai: () => [aiPanel()],
  }[key];
  return make ? (await make()).filter(Boolean) : [];
}

/** Where a setting lives, opened: a page of Settings, Connect's own, the
 *  Room page.  While playing, or in a window that is only a part of the
 *  desk, a small window instead: the buttons stay where they are. */
export async function openSettingsAt(tab) {
  if (tab === "venue") return import("./workspaces.js").then((m) => m.usePage("room"));
  if (SETTINGS_PAGES.some(([k]) => k === tab)) return openSettings(tab);
  if (tab !== "library" && document.body.dataset.mode !== "live" && !document.documentElement.dataset.window) {
    return import("./setuppages.js").then((m) => m.openConnection(tab));
  }
  const pane = await settingsPane(tab);
  if (!pane.length) return null;
  let close = () => {};
  close = modal({ title: nameOf(tab), wide: true, body: h("div.set-pane", ...pane),
    foot: [h("span.muted.small", "Changes apply straight away."), h("span.grow"), h("button.btn", { onclick: () => close() }, "Close")] });
  return close;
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
  return sw(box, "Calm flashing", "strobes in the 3D shimmer slowly; the real lights strobe as programmed");
}

// A switch: its name, what it does under it, the switch at the end of the row
const sw = (box, name, says) => h("label.check", box, h("span", name, says ? h("small", says) : null));

/** Going live with the show open for editing offers the lock (workspaces.js). */
function offerLockRow() {
  const box = h("input", { type: "checkbox", checked: true });
  try { box.checked = localStorage.getItem("haze.noLockAsk") !== "1"; } catch (e) { /* private window */ }
  box.addEventListener("change", () => { try { localStorage.setItem("haze.noLockAsk", box.checked ? "0" : "1"); } catch (e) { /* private window */ } });
  return sw(box, "Offer to lock when I go live", "so stray taps can't change the show while it plays");
}

/** Resting the pointer on a cue, a look or a button shows it in the live
 *  picture (peek.js).  Kept on this computer. */
function peekRow() {
  const box = h("input", { type: "checkbox", checked: !peekOff(), onchange: () => setPeek(box.checked) });
  return sw(box, "Try a look by resting on it", "a cue, look or button shows in the live picture; the lights don't change");
}

function screenPane() {
  const swipes = window.hazeDesk && window.hazeDesk.swipes ? h("div") : null;
  if (swipes) import("./screens.js").then((m) => m.swipesRow()).then((r) => { if (r) swipes.replaceWith(r); });
  const tips = h("input", { type: "checkbox", checked: tipsOn(), onchange: () => setTips(tips.checked) });
  // the keys that play the show, and with them what the number keys do
  const play = h("input", { type: "checkbox", checked: shortcutsOn(), onchange: () => { setShortcuts(play.checked); digits.hidden = !play.checked; } });
  const digits = (() => {
    const box = h("input", { type: "checkbox" });
    try { box.checked = localStorage.getItem("haze.digitsSelect") === "1"; } catch (e) { /* fine */ }
    box.addEventListener("change", () => { try { localStorage.setItem("haze.digitsSelect", box.checked ? "1" : "0"); } catch (e) { /* fine */ } });
    const row = sw(box, "Number keys pick lights 1 to 9", "normally they start a command: 1 THRU 4 @ 70");
    row.hidden = !shortcutsOn();
    return row;
  })();
  const where = (k, name, says) => h("button" + ((k === "in") === HAS_3D ? ".on" : ""), { type: "button", "aria-pressed": String((k === "in") === HAS_3D), onclick: () => { if ((k === "in") !== HAS_3D) set3d(k === "in"); } },
    h("span.scr-ex", { dataset: { k }, "aria-hidden": "true" }, h("i"), h("i")), h("b", name), h("small", says));
  return [h("div.out-box",
    h("div.scr-pair", h("section", h("h3", "Where the 3D shows"),
      h("div.ow-ways.look-pick.two", { role: "group", "aria-label": "Where the 3D shows" }, where("own", "In a window of its own", "3D view opens it"), where("in", "In this window too", "beside the pages")),
      window.hazeDesk && window.hazeDesk.screens ? h("div.row-btns",
        h("button.btn", { type: "button", onclick: () => import("./screens.js").then((m) => m.openScreens()) }, "Screens…"),
        h("span.muted.small", "put it on a second monitor, or in front of the desk")) : null),
    h("section", h("h3", "Master and Blackout"),
      h("div.ow-ways.look-pick.two.scr-side", { role: "group", "aria-label": "Master and Blackout" }, ...[["right", "On the right"], ["left", "On the left"]].map(([k, name]) => {
        const on = () => (k === "left") === document.body.classList.contains("rail-left");
        return h("button" + (on() ? ".on" : ""), { type: "button", "aria-pressed": String(on()), onclick: (e) => import("../play/playbacks.js").then((m) => { m.setSide(k === "left");
          for (const b of e.target.closest(".scr-side").children) { const lit = b.contains(e.target); b.classList.toggle("on", lit); b.setAttribute("aria-pressed", String(lit)); } }) },
        h("span.scr-ex", { dataset: { k }, "aria-hidden": "true" }, h("i"), h("i")), h("b", name), h("small", k === "left" ? "for the left hand" : "for the right hand"));
      })))),
    swipes,
    h("section", h("h3", "While you work"), h("div.look-checks",
      peekRow(),
      sw(tips, "Hover help", "rest the pointer on any control for what it does"),
      sw(play, "Play from the keyboard", "Space is GO, X is Blackout, T taps the tempo. Undo, save and copy always work"),
      digits,
      updateRow())))];
}

function libraryPane(status) {
  return [
    h("p.muted.small", `${status.fixtures ?? "?"} fixture types installed.`),
    h("div.row-btns", h("button.btn", {
      onclick: async () => {
        const r = await post("/api/fixtures/import", {}).catch((e) => ({ error: e.message }));
        if (r.error) toast(r.error, "bad");
        else toast(`Imported ${count((r.imported || []).length, "file")} from fixtures_inbox/` + ((r.errors || []).length ? ` · ${(r.errors || []).length} failed` : ""), (r.errors || []).length ? "bad" : "ok");
      },
    }, "Import fixture files from fixtures_inbox/"), h("span.muted.small", ".gdtf, .qxf or OFL .json"))];
}

/** The Settings window, on one of its pages (else the one it was left on). */
export async function openSettings(at) {
  const keys = SETTINGS_PAGES.map(([k]) => k);
  let last = typeof at === "string" ? at : "";
  try { last = last || localStorage.getItem("haze.settingsTab") || ""; } catch (e) { /* fine */ }
  if (!keys.includes(last)) last = "look";
  const panes = {};
  const nav = h("nav.set-nav", { role: "tablist", "aria-orientation": "vertical", "aria-label": "Settings sections" });
  const pane = h("div.set-pane");
  let shown = "";
  const show = async (key) => {
    shown = key;
    for (const b of nav.children) b.setAttribute("aria-selected", String(b.dataset.k === key));
    try { localStorage.setItem("haze.settingsTab", key); } catch (e) { /* fine */ }
    panes[key] = panes[key] || await settingsPane(key);
    if (shown === key) pane.replaceChildren(...panes[key]);
  };
  nav.append(...SETTINGS_PAGES.map(([k, name]) => h("button", { role: "tab", dataset: { k }, onclick: () => show(k) }, name)));
  await show(last);
  let close = () => {};
  close = modal({ title: "Settings", body: h("div.settings", nav, pane), wide: true, foot: [
    h("span.muted.small", "Changes apply straight away. What the desk is connected to is on the Connect page."),
    h("span.grow"), h("button.btn", { onclick: () => close() }, "Close")] });
}

// Strobe safety: nothing the desk sends flashes faster than 3 a second
// (photosensitive epilepsy guidance) - buttons, the desk strobe, and a
// light's own strobe channel in a cue.  Kept for this desk.
function strobeSafetyRow() {
  // one second of a strobe, drawn: every flash of it, or three
  const pic = h("div.safe-second", { "aria-hidden": "true" }, ...Array.from({ length: 24 }, () => h("i")));
  const paint = (on) => [...pic.children].forEach((x, i) => x.classList.toggle("on", on ? i % 8 === 0 : i % 2 === 0));
  const box = h("input", { type: "checkbox", checked: !!(state.snap && state.snap.strobe_cap),
    onchange: () => { paint(box.checked); run("strobe_limit", { safe: box.checked }, { toast: true }); } });
  paint(box.checked);
  return h("section",
    h("h3", "Strobe safety"),
    h("div.safe-pic", pic, h("small", "one second of a strobe")),
    sw(box, "At most 3 flashes a second", "every strobe, also in cues: safer for people with epilepsy, and many venues ask for it"));
}

// Safe start: going live (or opening a show while live) fades the lights up
// from black instead of putting the whole look on in one frame.
function safeStartRow() {
  let now = state.snap && state.snap.safe_start != null ? +state.snap.safe_start : 3;
  const NS = "http://www.w3.org/2000/svg", ramp = document.createElementNS(NS, "svg"), shape = document.createElementNS(NS, "path");
  ramp.setAttribute("viewBox", "0 0 120 30");
  ramp.setAttribute("preserveAspectRatio", "none");
  ramp.setAttribute("aria-hidden", "true");
  ramp.append(shape);
  const seg = h("div.seg", { role: "radiogroup", "aria-label": "Fade up over" }, ...[[0, "At once"], [1, "1 s"], [3, "3 s"], [5, "5 s"], [10, "10 s"]]
    .map(([v, t]) => h("button", { type: "button", role: "radio", dataset: { v }, onclick: () => { now = v; paint(); run("safe_start", { seconds: v }, { toast: true }); } }, t)));
  const paint = () => {
    for (const b of seg.children) { b.classList.toggle("on", +b.dataset.v === now); b.setAttribute("aria-checked", String(+b.dataset.v === now)); }
    shape.setAttribute("d", `M0 30H10L${10 + now * 9} 1H120V30Z`);
  };
  paint();
  return h("section",
    h("h3", "Safe start"),
    h("div.safe-pic", h("div.safe-ramp", ramp), h("small", "the lights when you go live, over 12 seconds")),
    h("p.safe-line", "Going live, or opening a show while live, the lights fade up from black over"), seg);
}

// Backup: every saved show copied off this computer (a dead laptop at a
// gig must not take the show with it) - a cloud folder or a USB stick.
// a folder by its own name (the whole path is in the box under it)
const inFolder = (path) => { const name = String(path || "").split(/[\\/]+/).filter(Boolean).pop() || path; return name.length > 34 ? `${name.slice(0, 33)}…` : name; };
function backupPanel() {
  const browse = window.hazeDesk && window.hazeDesk.pickFolder;
  const folder = h("input", { type: "text", placeholder: "e.g. C:\\Users\\you\\OneDrive or E:\\", spellcheck: "false" });
  const path = h("div"), places = h("div.ow-tools"), note = h("p.ow-word");
  const own = h("details.out-more", h("summary.small", "Another folder"),
    h("div.ow-set.bk-own", h("label.field", h("span", "Where it is"), folder),
      // (the desktop app has the system's own folder box: no path to type)
      browse && h("button.btn", { type: "button", onclick: async () => { const p = await browse("Where the copies go"); if (p) { folder.value = p; set(p); } } }, icon("folder"), "Browse…"),
      h("button.btn" + (browse ? ".ghost" : ""), { type: "button", onclick: () => set(folder.value.trim()) }, "Use this folder")));
  const now = h("button.btn", { type: "button", onclick: async () => { const r = await run("backup_now", {}, { toast: true }); if (r.ok) load(); } }, "Back up all shows now");
  const off = h("button.btn.ghost", { type: "button", onclick: () => set("") }, "Turn off");
  const paint = (r) => {
    const n = ((state.snap && state.snap.shows) || []).length, bad = r.on && r.last_error, list = r.places || [];
    if (document.activeElement !== folder) folder.value = r.folder || "";
    path.replaceChildren(wire(["computer", "This computer", count(n, "saved show")], [r.on ? "every save" : "", "", bad ? "bad" : r.on ? "on" : "bad"],
      [r.on ? "folder" : "none", r.on ? "Haze shows" : "No copy yet", r.on ? `in ${inFolder(r.folder)}` : "a dead laptop takes them with it"]));
    note.className = "ow-word" + (bad ? " bad" : "");
    note.replaceChildren(...(bad ? [icon("warn")] : []), bad ? `The last copy failed: ${r.last_error}` : r.on ? `${r.last ? `Last copy ${r.age}.` : "The first copy is on its way."} Earlier versions of a show are kept too.` : list.length ? "Choose where the copies go. From then on, every time you save a show it is copied there, with its earlier versions."
      : "No OneDrive, Dropbox or USB stick found here. Plug a stick in and open this page again, or give any other folder.");
    places.hidden = !list.length;
    places.replaceChildren(...list.map((p) => h("button.ow-tool" + (r.on && r.folder === p.path ? ".on" : ""), { type: "button", title: p.path, onclick: () => set(p.path) },
      icon(/drive|dropbox|cloud/i.test(p.label) ? "upload" : "usb"), h("b", p.label), h("small", r.on && r.folder === p.path ? "copies go here" : /drive|dropbox|cloud/i.test(p.label) ? "goes online by itself" : "a stick or disk that goes home with you"))));
    if (!list.length) own.open = true;
    off.hidden = !r.on;
    now.disabled = !r.on;
    // locked for tonight: the copies can be made, where they go stays as it is
    const shut = ((state.snap && state.snap.lock) || "design") !== "design";
    where.hidden = back.hidden = shut;
    if (shut) { off.hidden = true; if (!bad) note.append(" The show is locked: the folder stays as it is, and no show can be brought back until you unlock it."); }
  };
  const load = async () => {
    const r = await run("backup", {}, { silentError: true });
    if (r.ok) { paint(r); return; }
    note.className = "ow-word";
    note.replaceChildren(icon("lock"), (r.error || "Haze didn't answer. Open this page again.").replace("top right -> Design", "top right, then Design"));
    for (const s of box.children) s.hidden = !s.contains(note);
  };
  const set = async (value) => { const r = await run("backup", { folder: value }, { toast: true }); if (r.ok) paint(r); };
  const where = h("section", h("h3", "Where the copies go"), places, own);
  const back = h("button.btn", { type: "button", onclick: () => import("./dialogs.js").then((m) => m.openBackupRestore()) }, "Restore from backup…");
  const box = h("div.out-box.backup-box",
    h("section", path, note), where,
    h("section", h("h3", "Now"), h("div.row-btns", now, back, h("span.grow"), off)));
  load();
  return box;
}

// A room from words ("a 12 x 8 m club, bar on the left, DJ booth on a
// 40 cm riser"): first what the desk understood, then build it.
// The sky over a venue with no roof (web/js/stage/sky.js): night, a city
// night, sunset, overcast, daylight, or a 360-degree photo of the real
// place; turned to where the sun sets (or the photo's view is).
const SKY_NAMES = [["night", "Night, with stars"], ["city", "Night in a city (an orange glow, few stars)"],
  ["dusk", "Sunset"], ["overcast", "Overcast"], ["day", "Daylight (the lights hardly show)"], ["picture", "Your own 360° picture…"]];

export function skyRow(v) {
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
  return sw(box, "Tell me when a newer Haze is out", `you have ${u.version || "this version"}; nothing installs by itself`);
}

function themeRow() {
  const box = h("div.out-box.look-page");
  const paint = () => {
    const t = themeNow();
    // three small screens to choose from: the same rows, larger or closer
    const seg = (label, items, now, draw, pick) => h("div.ow-ways.look-pick", { role: "group", "aria-label": label }, ...items.map(([k, name]) =>
      h("button" + (k === now ? ".on" : ""), { type: "button", "aria-pressed": String(k === now), onclick: () => { pick(k); paint(); } }, draw(k), h("b", name))));
    const letters = (k) => h("span.look-ex.letters", { dataset: { k }, "aria-hidden": "true" }, "Aa");
    const rows = (k) => h("span.look-ex.rows", { dataset: { k }, "aria-hidden": "true" }, ...Array.from({ length: { compact: 5, standard: 4, roomy: 3 }[k] }, () => h("i")));
    const dark = h("input", { type: "checkbox", checked: t.mode === "showdark" });
    dark.addEventListener("change", () => setTheme({ mode: dark.checked ? "showdark" : "normal" }));
    const bright = h("input", { type: "range", min: 30, max: 100, step: 5, value: Math.round(t.bright * 100), "aria-label": "Panel brightness" });
    bright.addEventListener("input", () => setTheme({ bright: +bright.value / 100 }));
    const custom = /^#/.test(t.accent);
    const pickColour = h("input", { type: "color", value: custom ? t.accent : (ACCENTS[t.accent] || ACCENTS.lit)[0], "aria-label": "Your own accent colour", title: "Your own colour" });
    pickColour.addEventListener("change", () => { setTheme({ accent: pickColour.value }); paint(); });
    const sw2 = h("div.qe-swatches", ...Object.entries(ACCENTS).map(([k, [c]]) => h("button.qe-sw" + (t.accent === k ? ".on" : ""), {
      type: "button", title: ACCENT_NAMES[k] || k, "aria-label": `Accent: ${ACCENT_NAMES[k] || k}`, style: { background: c }, onclick: () => { setTheme({ accent: k }); paint(); },
    })), h("label.qe-sw-custom" + (custom ? ".on" : ""), pickColour));
    const motion = h("input", { type: "checkbox", checked: t.motion === "reduced" });
    motion.addEventListener("change", () => setTheme({ motion: motion.checked ? "reduced" : "full" }));
    const gig = h("input", { type: "checkbox", checked: document.body.classList.contains("gig"), onchange: () => {
      document.body.classList.toggle("gig", gig.checked);
      try { localStorage.setItem("haze.gig", gig.checked ? "1" : "0"); } catch (e) { /* ignore */ }
    } });
    box.replaceChildren(
      h("div.out-two",
        h("section", h("h3", "Text size", h("small", "buttons and rows grow with it")), seg("Text size", Object.entries(TEXT_SCALE), t.text, letters, (k) => setTheme({ text: k }))),
        h("section", h("h3", "Density", h("small", "more on screen, or more room around it")), seg("Density", Object.entries(DENSITIES), t.density, rows, (k) => setTheme({ density: k }))),
        h("section", h("h3", "Accent", h("small", "what is chosen or on")), sw2),
        h("section", h("h3", "Panel brightness"), bright)),
      h("div.look-checks",
        sw(gig, "Gig mode", "big buttons and text everywhere, for a touch screen or a dark booth"),
        sw(dark, "Show dark", "the panels in dim red, so your eyes stay used to the dark; the 3D keeps its colours"),
        sw(motion, "Reduce motion", "nothing slides, fades or pulses")),
      h("div.row-btns", h("span.muted.small", "For this computer only."), h("span.grow"), h("button.btn.ghost", { type: "button", onclick: () => { resetTheme(); paint(); } }, "Put the look back")));
  };
  paint();
  return box;
}

