// Phones and other computers: who is let in, the address, the code and the
// QR code to scan (HAZE's window and the Connect page).
// The code in the QR is the desk's pairing code, so the phone signs in by
// itself - anyone who scans it can play the show, so it shows only here.

import { get } from "../core/api.js";
import { confirmBox, h, toast } from "../core/ui.js";
import { icon } from "../core/icons.js";
import { state } from "../core/store.js";
import { nowPic } from "../core/winparts.js";
import { phonePic } from "./connectpanes.js";

let loading = null;
// the QR maker (web/vendor/qrcode, MIT): a plain script, loaded on first use
function qrLib() {
  if (window.qrcode) return Promise.resolve(window.qrcode);
  if (!loading) {
    loading = new Promise((resolve, reject) => {
      const s = document.createElement("script");
      s.src = "/vendor/qrcode/qrcode.js";
      s.onload = () => resolve(window.qrcode);
      s.onerror = () => { loading = null; reject(new Error("the QR maker didn't load")); };
      document.head.append(s);
    });
  }
  return loading;
}

/** A QR code for `text`, as an <svg> element (black on white: what phones read best). */
export async function qrSvg(text, cell = 5) {
  const qrcode = await qrLib();
  const qr = qrcode(0, "M");
  qr.addData(text);
  qr.make();
  const n = qr.getModuleCount(), m = 4, size = (n + m * 2) * cell;
  const NS = "http://www.w3.org/2000/svg";
  const svg = document.createElementNS(NS, "svg");
  svg.setAttribute("viewBox", `0 0 ${n + m * 2} ${n + m * 2}`);
  svg.setAttribute("width", size);
  svg.setAttribute("height", size);
  svg.setAttribute("role", "img");
  svg.setAttribute("aria-label", "QR code for the phone remote");
  let d = "";
  for (let r = 0; r < n; r++) for (let c = 0; c < n; c++) if (qr.isDark(r, c)) d += `M${c + m} ${r + m}h1v1h-1z`;
  const bg = document.createElementNS(NS, "rect");
  bg.setAttribute("width", "100%"); bg.setAttribute("height", "100%"); bg.setAttribute("fill", "#fff");
  const path = document.createElementNS(NS, "path");
  path.setAttribute("d", d); path.setAttribute("fill", "#000"); path.setAttribute("shape-rendering", "crispEdges");
  svg.append(bg, path);
  return svg;
}

const showCode = (c) => (c && c.length === 10 ? `${c.slice(0, 5)}-${c.slice(5)}` : c);

// How others get in: from the desktop app (which can let them in and stop
// it), else as the engine says.
const app = () => (window.hazeDesk && window.hazeDesk.others) || null;
async function standing() {
  if (app()) return { ...(await app().get()), can: true };
  const r = await get("/api/remote").catch(() => ({}));
  return { on: !!r.network, code: r.code || "", port: r.port, firewall: true, addresses: r.addresses || [], can: false };
}
const netName = (a) => (a.tailscale ? "From anywhere (Tailscale)" : a.vpn ? "Over the VPN" : "This network");

/** A computer with the desk on it: the lights as they are, and the address
 *  to open in its bar. */
function computerPic(where) {
  return h("div.lap", { "aria-hidden": "true" }, h("div.lap-screen",
    h("div.lap-bar", h("i"), h("span", where || "")),
    h("div.lap-desk", h("div.lap-side", ...Array.from({ length: 6 }, () => h("i"))),
      h("div.lap-main", nowPic(Object.keys(state.looks)), h("div.lap-tiles", ...Array.from({ length: 5 }, () => h("i")))))), h("div.lap-foot"));
}

/** Phones and other computers, drawn: whether they are let in, how a phone
 *  gets in and how another computer does.  In its window (HAZE) and on the
 *  Connect page. */
export function othersPane() {
  const el = h("div.oth", h("p.ow-word", "Looking up this computer's address…"));
  let pick = 0;
  // (it starts the engine again: said first, and asked while the lights follow it)
  const change = async (what, title, word, ok, danger) => {
    const live = state.snap && state.snap.live;
    if ((live || danger) && !(await confirmBox(title, live ? `${word} The desk starts again for this: the lights hold their look for a few seconds, then the same cue plays on.` : word, { ok, danger, pic: "phone" }))) { draw(); return; }
    el.replaceChildren(h("p.ow-word", "The desk is starting again. This takes a few seconds…"));
    await app().do(what);
  };
  async function draw() {
    const s = await standing().catch(() => null);
    if (!s) { el.replaceChildren(h("p.ow-word", "This computer's address can't be read right now.")); return; }
    const list = s.addresses.some((a) => !a.vpn) ? s.addresses.filter((a) => !a.vpn) : s.addresses, vpns = s.addresses.filter((a) => a.vpn && !list.includes(a));
    const at = list[Math.min(pick, list.length - 1)], host = at ? `${at.address}:${s.port}` : "";
    const toggle = s.can ? h("input", { type: "checkbox", checked: s.on, "aria-label": "Let other devices in", onchange: (e) => (e.target.checked
      ? change("on", "Let other devices in", "Anyone on this network who has the code can use the desk.", "Let them in")
      : change("off", "Stop letting others in", "Every phone and computer that is using this desk is signed out.", "Stop letting them in", true)) }) : null;
    const top = h(s.can ? "label.oth-top" : "div.oth-top", icon(s.on ? "node" : "lock"), h("span", h("b", s.on ? "Other devices are let in" : "Only this computer can use the desk"),
      h("small", s.on ? "Anyone on this network who has the code can join." : s.can ? "Let others in to play from a phone, or to work from another computer." : "This desk was started by hand: put HOST=0.0.0.0 and a CONSOLE_TOKEN (the code) in its .env file, then start it again.")), toggle);
    const card = (pic, name, says, ...how) => h("section.oth-card", h("div.oth-pic", pic), h("h3", name), h("p", says), ...how);
    const PHONE = ["A phone or tablet", "Plays the show: buttons, cues, faders and Blackout. It can't change it."], PC = ["Another computer", "The whole desk, working on the same show at the same time."];
    if (!s.on) {
      el.replaceChildren(top, h("div.oth-cards.off", card(phonePic(), ...PHONE), card(computerPic(), ...PC)));
      return;
    }
    if (!at) {
      el.replaceChildren(top, h("div.empty-note", icon("node"), h("b", "This computer isn't on a network"), h("p", "Join the same Wi-Fi, or plug in the same network, as the other device. Then open this again.")));
      return;
    }
    const url = `http://${host}/remote.html`, code = showCode(s.code);
    const qr = await qrSvg(`${url}?code=${encodeURIComponent(s.code)}`, 8).catch(() => null);
    if (qr) { qr.setAttribute("role", "img"); qr.setAttribute("aria-label", "QR code that opens the phone remote"); }
    const copy = h("button.btn.small", { type: "button", onclick: async () => { try { await navigator.clipboard.writeText(`http://${host}`); toast("Address copied", "ok"); } catch { toast("Select the address and copy it", ""); } } }, "Copy");
    el.replaceChildren(top,
      list.length > 1 ? h("div.oth-net", h("span", "They come in over"), h("div.seg", ...list.map((a, i) => h("button" + (a === at ? ".on" : ""), { type: "button", title: a.address, onclick: () => { pick = i; draw(); } }, `${netName(a)}${list.filter((b) => netName(b) === netName(a)).length > 1 ? ` ${a.address}` : ""}`)))) : null,
      s.firewall ? null : h("div.oth-warn", icon("warn"), h("span", h("b", "Windows Firewall is in the way"), h("small", "The page may never load on the other device. Windows asks you once.")),
        h("button.btn", { type: "button", onclick: async (e) => { e.target.disabled = true; const ok = await app().do("firewall"); toast(ok ? "Windows lets the desk in now" : "Windows wasn't changed: the permission was declined", ok ? "ok" : "bad"); draw(); } }, "Let Haze through…")),
      h("div.oth-cards", card(qr || h("p.muted.small", "(no QR code: type the address)"), ...PHONE,
        h("ol.rq-steps", h("li", h("b", "Scan it with the camera"), "it opens signed in, with nothing to type"),
          h("li", h("b", "Keep it like an app"), "iPhone: Share, then Add to Home Screen. Android: the browser's menu, then Add to Home screen")),
        h("p.oth-by", "Or type ", h("code.remote-url", `${host}/remote.html`))),
      card(computerPic(host), ...PC,
        h("ol.rq-steps", h("li", h("b", "Open this in its browser"), h("div.oth-say", h("code", host), copy)), h("li", h("b", "Type the code, once"), h("div.oth-say.code", h("code", code)))))),
      vpns.length ? h("p.ow-word", `Not for phones: ${vpns.map((a) => a.address).join(", ")}, which belongs to a VPN on this computer (Radmin VPN, Hamachi…).`) : null,
      h("div.oth-foot", s.can ? h("button.btn", { type: "button", onclick: () => change("code", "New code", "Every phone and computer that is using this desk is signed out, and joins again with the new code.", "Make a new code", true) }, "New code…") : null,
        h("small", at.tailscale ? "The other device needs Tailscale too, signed in to the same account." : "The other device must be on the same Wi-Fi or network. From another town, use Tailscale on both.")));
  }
  draw();
  return el;
}

/** HAZE -> Phones and other computers. */
let openNow = null;
export async function openOthers() {
  if (openNow) openNow();
  const { modal } = await import("../core/ui.js");
  const close = modal({ title: "Phones and other computers", wide: true, body: othersPane(), onClose: () => { openNow = null; }, foot: [h("span.grow"), h("button.btn.primary", { onclick: () => close() }, "Done")] });
  openNow = close;
}
