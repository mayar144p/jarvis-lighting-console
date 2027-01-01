// The phone's link to the desk: what it sends, and the live stream it draws from.

import { applySnapDiff, setSnapshot, state } from "../app/core/store.js";
import { picturesFrom } from "../app/rig/rigthumb.js";
import { $, banner, code, connected, drag, headers, NO_LINK, note, setConnected } from "./base.js";
import { dropFaders } from "./fader.js";
import { lightNow, wake as wakeRig } from "./livepic.js";
import { keepAwake, moveToName } from "./phonemenu.js";
import { askCode, live } from "./remote.js";
import { render } from "./tiles.js";

export async function act(action, params = {}) {
  const r = await fetch("/api/console", { method: "POST", headers: headers(true), body: JSON.stringify({ action, params, stroke: performance.now() < drag.till ? drag.id : "" }) });
  if (r.status === 401) { askCode("That code didn't work - type the one the desk shows now."); throw new Error("code"); }
  const d = await r.json().catch(() => ({}));
  const res = d.result || {};
  if (!r.ok || res.ok === false || res.error) note((res.error || d.error || `the desk said no (${r.status})`).replace("(on the right, above the master)", "(under ⋯ at the top)"));   // (where it is here)
  return res;
}

// the pictures on the buttons and the cues: the rig as it looks with each,
// as on the desk
picturesFrom(async (path, body) => {
  const r = await fetch(path, { method: "POST", headers: headers(true), body: JSON.stringify(body) });
  if (!r.ok) throw new Error("HTTP " + r.status);
  return r.json();
});

// --------------------------------------------------------------- live state
export let snap = null, lite = {};

export const quick = () => (snap && snap.quick) || { buttons: [], names: {}, layout: {}, faders: {} };

export const activeIds = () => new Set(lite.quick_active || quick().active || []);

export const snapOr = (k, dflt) => (lite[k] !== undefined ? lite[k] : snap && snap[k] !== undefined ? snap[k] : dflt);

export function stream() {
  let delay = 500, ctrl = null, last = 0;
  setInterval(() => { if (ctrl && last && performance.now() - last > 3000) ctrl.abort(); }, 1000);
  const wake = () => { if (ctrl && (!connected || performance.now() - last > 1500)) ctrl.abort(); };
  document.addEventListener("visibilitychange", () => { if (document.visibilityState === "visible") { wake(); keepAwake(); } });
  window.addEventListener("online", wake);
  (async () => {
    for (;;) {
      ctrl = new AbortController();
      last = 0;
      try {
        const r = await fetch("/api/console/stream", { headers: headers(false), signal: ctrl.signal });
        if (r.status === 401) { askCode(code ? "The desk has a new code - type the one it shows now." : ""); return; }
        if (!r.ok || !r.body) throw new Error("HTTP " + r.status);
        delay = 500;
        last = performance.now();
        const reader = r.body.getReader(), dec = new TextDecoder();
        let buf = "";
        for (;;) {
          const { value, done } = await reader.read();
          if (done) break;
          last = performance.now();
          buf += dec.decode(value, { stream: true });
          let i;
          while ((i = buf.indexOf("\n\n")) >= 0) {
            const block = buf.slice(0, i);
            buf = buf.slice(i + 2);
            let ev = "message", data = "";
            for (const line of block.split("\n")) {
              if (line.startsWith("event: ")) ev = line.slice(7);
              else if (line.startsWith("data: ")) data += line.slice(6);
            }
            if (ev === "look") { if (data) lightNow(data); } else if (data) { try { onEvent(ev, JSON.parse(data)); } catch (e) { console.error(ev, e); } }
          }
        }
        throw new Error("stream ended");
      } catch (e) {
        setLink(false);
        await new Promise((res) => setTimeout(res, delay));
        delay = Math.min(delay * 1.8, 2000);
      }
    }
  })();
}

function onEvent(ev, d) {
  if (ev === "snapshot") { setSnapshot(d); snap = state.snap; }
  else if (ev === "snapdiff" && snap) { applySnapDiff(d); snap = state.snap; }
  else if (ev === "lite") { lite = d; if (!connected) setLink(true); live(); return; }
  else return;
  if (!connected) setLink(true);
  render();
  wakeRig();
}

export function setLink(on) {
  if (on && !connected) setTimeout(moveToName, 400);
  setConnected(on);
  $("#rm-dot").classList.toggle("on", on);
  $("#rm-dot").title = on ? "Connected to the desk" : "Not connected";
  document.body.classList.toggle("offline", !on);
  if (!on) dropFaders();
  banner(on ? "" : NO_LINK);
}
