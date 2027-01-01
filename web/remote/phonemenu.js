// The phone's ⋯ menu: full screen, the home screen, effects, arming, the desk's name.

import { icon } from "../app/core/icons.js";
import { $, banner, code, h, headers, KEY, note } from "./base.js";
import { act, snapOr } from "./link.js";
import { draw, setArranging } from "./plan.js";
import { forget, hidden, setHidden, view, VIEW_ICON, viewsInShow } from "./remote.js";
import { render } from "./tiles.js";

// ----------------------------------------------------- awake and full screen
// The screen stays on while the remote is open.  The browser's wake lock
// only works on a secure (https) address; on the desk's Wi-Fi address a
// silent, invisible video loop does the same job (started by a first tap:
// phones only play media after one).
let lock = null;

export async function keepAwake() {
  if (document.visibilityState !== "visible") return;
  try {
    if ("wakeLock" in navigator && window.isSecureContext) {
      if (!lock) { lock = await navigator.wakeLock.request("screen"); lock.addEventListener("release", () => { lock = null; }); }
      return;
    }
  } catch (e) { /* fall through to the video */ }
  const v = $("#rm-awake");
  if (v.paused) v.play().catch(() => {});
}

window.addEventListener("pointerdown", keepAwake, { capture: true, passive: true });

const standalone = () => matchMedia("(display-mode: standalone), (display-mode: fullscreen)").matches || navigator.standalone === true;

const canFull = () => !!(document.fullscreenEnabled || document.webkitFullscreenEnabled);

function toggleFull() {
  const d = document;
  if (d.fullscreenElement || d.webkitFullscreenElement) (d.exitFullscreen || d.webkitExitFullscreen).call(d);
  else {
    const el = d.documentElement;
    const p = (el.requestFullscreen || el.webkitRequestFullscreen).call(el, { navigationUI: "hide" });
    if (p && p.catch) p.catch(() => note("No full screen here: put it on the home screen instead"));
  }
}

// Full screen by itself: a browser only allows it after a touch, so the
// first touch on the remote (and the next one after leaving full screen)
// takes it - the touch still does what it touched.  From the iPhone home
// screen it's full screen already; an Android home-screen icon opens a
// browser tab (Chrome makes an app only for an https site), so this is what
// takes the bars away there.  Off in ⋯ for this phone.
const AUTOFULL = "haze.remote.autofull";

const autoFull = () => { try { return localStorage.getItem(AUTOFULL) !== "0"; } catch (e) { return true; } };

const isFull = () => !!(document.fullscreenElement || document.webkitFullscreenElement);

window.addEventListener("pointerup", () => {
  if (!autoFull() || !canFull() || isFull() || standalone() && matchMedia("(display-mode: fullscreen)").matches) return;
  if (!matchMedia("(pointer: coarse)").matches) return;   // (a phone or tablet - not a computer with a mouse)
  if (!$("#rm-connect").hidden) return;                // (typing the code: the keyboard first)
  const el = document.documentElement;
  try {
    const p = (el.requestFullscreen || el.webkitRequestFullscreen).call(el, { navigationUI: "hide" });
    if (p && p.catch) p.catch(() => {});
  } catch (e) { /* not here */ }
}, { capture: true, passive: true });

// (an iPad says it is a Mac, one you can touch)
const apple = /iPhone|iPod|iPad/.test(navigator.userAgent) || (/Macintosh/.test(navigator.userAgent) && navigator.maxTouchPoints > 1);

// ------------------------------------------------------- what opens over it
// The ⋯ menu, the question before it arms and the way to the home screen:
// each a sheet that comes up from the bottom, where the thumb is.  A touch
// outside closes it, and only closes it - it doesn't also press what is under
// the finger.
function sheet(cls, attrs, ...kids) {
  const m = h("div" + cls, attrs, ...kids), scrim = h("div.rm-scrim", m);
  const outside = (e) => {
    if (m.contains(e.target)) return;
    e.preventDefault(); e.stopPropagation();
    m.close();
  };
  m.close = () => { scrim.remove(); document.removeEventListener("pointerdown", outside, true); };
  document.body.append(scrim);
  setTimeout(() => { if (scrim.isConnected) document.addEventListener("pointerdown", outside, true); }, 0);
  return m;
}

const plusBox = () => draw('<rect x="2.500" y="2.500" width="11" height="11" rx="2.500"/><path d="M8 5.500v5M5.500 8h5"/>');

const threeDots = () => draw('<path class="fill" d="M8 2a1.300 1.300 0 1 0 0 2.600A1.300 1.300 0 0 0 8 2zM8 6.700a1.300 1.300 0 1 0 0 2.600 1.300 1.300 0 0 0 0-2.600zM8 11.400a1.300 1.300 0 1 0 0 2.600 1.300 1.300 0 0 0 0-2.600z"/>');

function showTip() {
  tipSeen();
  const step = (n, ic, ...says) => h("li", h("i", n), h("span", ...says), ic);
  const m = sheet(".rm-sheet.rm-tip", { id: "rm-tip", role: "dialog", "aria-label": "Put Haze on this phone" },
    h("img", { src: "remote/icon-180.png", alt: "", width: 56, height: 56 }),
    h("h2", "Put Haze on this phone"),
    h("p", "It opens from its own icon, with the whole screen to play on."),
    h("ol", step("1", apple ? icon("upload") : threeDots(), "Tap ", h("b", apple ? "Share" : "the three dots"), apple ? "" : " at the top"),
      step("2", plusBox(), "Tap ", h("b", apple ? "Add to Home Screen" : "Add to Home screen"))),
    h("div.rm-sheet-btns.one", h("button", { type: "button", onclick: () => m.close() }, "Got it")));
}

// a first visit in a browser: a dot on ⋯ says there is something in it, and
// nothing lies over the page
const TIP = "haze.remote.tip";

export const tipNew = () => { try { return !standalone() && localStorage.getItem(TIP) !== "1"; } catch (e) { return false; } };

function tipSeen() { try { localStorage.setItem(TIP, "1"); } catch (e) { /* this visit only */ } $("#rm-more").classList.remove("new"); }

$("#rm-more").addEventListener("click", () => {
  const old = $(".rm-menu");
  if (old) { old.close(); return; }
  const close = () => m.close();
  // a switch says for itself whether it is on
  const toggle = (label, ic, isOn, set) => h("button.rm-tabtoggle" + (isOn() ? ".on" : ""), { type: "button", role: "switch", "aria-checked": String(isOn()),
    onclick: (e) => { const b = e.currentTarget; set(!isOn()); b.classList.toggle("on", isOn()); b.setAttribute("aria-checked", String(isOn())); } }, icon(ic), h("b", label), h("i.rm-switch"));
  const item = (label, ic, run, cls = "") => h("button" + cls, { type: "button", onclick: () => { close(); run(); } }, icon(ic), h("b", label));
  const m = sheet(".rm-menu", { role: "dialog", "aria-label": "More" }, h("i.rm-grab"),
    ...fxMenuItems(close),
    view === "buttons" ? item("Arrange the buttons", "all", () => setArranging(true)) : null,
    canFull() ? item(isFull() ? "Leave full screen" : "Full screen", "full", toggleFull) : null,
    standalone() ? null : item("Put it on the home screen", "phone", showTip, tipNew() ? ".new" : ""),
    // a big tablet can run the whole desk (patch, programmer, the 3D)
    Math.min(screen.width, screen.height) >= 600 ? item("Full desk", "computer", () => { location.href = "/?desk=1" + (code ? "&code=" + encodeURIComponent(code) : ""); }) : null,
    h("div.rm-menu-head", "On this phone"),
    // the show's other tabs, each shown or hidden on this phone
    ...viewsInShow().filter(([k]) => k !== "buttons").map(([k, label]) => toggle(`${label} tab`, VIEW_ICON[k] || "pages", () => !hidden.includes(k), (on) => setHidden(k, !on))),
    canFull() ? toggle("Full screen at the first touch", "full", autoFull, (on) => { try { localStorage.setItem(AUTOFULL, on ? "1" : "0"); } catch (err) { /* this visit only */ } }) : null,
    item("Load again", "update", () => render(true)),
    item("Sign out of this desk", "back", forget, ".rm-out"));
});

// Arm FX and Kill FX, kept in the ⋯ menu (not on the page, where a stray
// touch could stop the show).  ARM works as the desk's does (its box, then
// armed until you disarm); KILL FX stops every effect and laser at once and
// disarms - a second tap within 3 s.  Only when the show has them.
function fxMenuItems(close) {
  const sfx = snapOr("sfx", {}) || {};
  if (!Object.keys(sfx.heads || {}).length) return [];
  const confirmBtn = (cls, label, again, run) => {
    let armedAt = -Infinity;                     // (not 0: the page's clock starts at 0 - a first tap is never the second)
    const el = h("button.rm-fxbtn" + cls, { type: "button" }, icon("stop"), h("b", label));
    const say = el.lastChild;
    el.addEventListener("click", () => {
      if (performance.now() - armedAt < 3000) { close(); run(); return; }
      armedAt = performance.now();
      say.textContent = again;
      el.classList.add("confirm");
      setTimeout(() => { if (el.isConnected && performance.now() - armedAt >= 2900) { say.textContent = label; el.classList.remove("confirm"); } }, 3000);
    });
    return el;
  };
  const armed = !!sfx.armed;
  return [h("div.rm-fxbox",
    // armed until you disarm, as on the desk; disarming is one tap
    armed
      ? h("button.rm-fxbtn.arm.on", { type: "button", onclick: () => { close(); act("fx_arm", { state: false }).then(() => note("Effects disarmed")); } }, icon("bolt"), "Armed: tap to disarm")
      : h("button.rm-fxbtn.arm", { type: "button", onclick: () => { close(); armBox(); } }, icon("bolt"), "Arm FX…"),
    confirmBtn(".kill", "Kill FX: stop every effect", "Tap again to stop them all", () => act("fx_kill", {}).then(() => note("Every effect stopped, disarmed"))))];
}

// the desk's question before it arms (web/app/program/fxpanel.js toggleArm), as short
// as a phone needs it
function armBox() {
  const box = sheet(".rm-sheet", { role: "dialog", "aria-label": "Arm fire, CO2, confetti and lasers" },
    h("h2", "Arm fire, CO2, confetti and lasers?"),
    h("p", "Look first: nobody in front of them, no laser into the crowd."),
    h("div.rm-sheet-btns",
      h("button", { type: "button", onclick: () => box.close() }, "Cancel"),
      h("button.rm-sheet-arm", { type: "button", onclick: () => { box.close(); act("fx_arm", { state: true, minutes: "until" }).then((r) => note(r.summary || "Effects armed")); } }, "Arm")),
    h("p.rm-sheet-small", "Armed until you disarm."));
}

// ----------------------------------------------- one icon for every venue
// The desk answers to a name as well as its address (haze.local, app/connect/mdns.py).
// The address changes from venue to venue; the name doesn't.  Opened at the
// address (the QR code), the remote checks this phone can reach the same desk
// by its name, and moves there - so the home-screen icon, made after that,
// opens the desk at any venue.  A phone that can't (some Android browsers
// don't look names up this way) stays on the address and says so once.
let moveTried = false;

export async function moveToName() {
  if (moveTried) return;
  moveTried = true;
  let info;
  try { info = await (await fetch("/api/remote", { headers: headers(false) })).json(); } catch (e) { return; }
  const name = info && info.name;
  if (!name || location.hostname.toLowerCase() === name.toLowerCase()) return;
  const base = `http://${name}:${location.port || info.port}`;
  let hello = null;
  try {
    const ctl = new AbortController();
    const t = setTimeout(() => ctl.abort(), 3000);
    hello = await (await fetch(base + "/hello.json", { signal: ctl.signal, cache: "no-store" })).json();
    clearTimeout(t);
  } catch (e) { hello = null; }
  if (!hello || hello.id !== info.id) {
    let told = false;
    try { told = localStorage.getItem("haze.remote.noname") === "1"; localStorage.setItem("haze.remote.noname", "1"); } catch (e) { /* ignore */ }
    if (!told) note("At another venue, scan the desk's QR code again.", 8000);
    return;
  }
  // this phone's own settings come along (they're kept per address)
  const carry = {};
  try {
    for (let i = 0; i < localStorage.length; i++) {
      const k = localStorage.key(i);
      if (k && k.startsWith("haze.remote.") && k !== KEY) carry[k] = localStorage.getItem(k);
    }
  } catch (e) { /* nothing to carry */ }
  let hash = "";
  try {
    const packed = btoa(unescape(encodeURIComponent(JSON.stringify(carry)))).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
    if (packed.length < 12000) hash = "#carry=" + packed;
  } catch (e) { hash = ""; }
  const url = `${base}/remote.html?code=${encodeURIComponent(code)}${hash}`;
  if (standalone()) {
    // (an icon made at the address: it can't change where it points - make it once more from the name)
    banner("This icon works on this Wi-Fi only. Tap here for one that works at any venue.");
    $("#rm-banner").classList.add("link");
    $("#rm-banner").onclick = () => { location.href = url; };
    return;
  }
  location.replace(url);
}
