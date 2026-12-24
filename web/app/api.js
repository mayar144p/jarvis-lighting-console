// Talking to the engine: JSON calls, and one live stream for state.
//
// The token (needed once the desk is reachable from other machines) is kept
// for this browser tab only, and asked for at most once at a time - a
// credential that can drive real lights does not belong in long-lived
// storage.

import { promptBox } from "./ui.js";

const TOKEN_KEY = "haze.token";
let asking = null;
let snoozeUntil = 0;

// a pairing code from the desktop app (HAZE -> Phones and other computers): typed on
// a phone it may come in lower case or with its dash
const clean = (t) => {
  const s = String(t || "").trim();
  const c = s.replace(/[\s-]/g, "");
  return /^[a-z0-9]{8,12}$/i.test(c) ? c.toUpperCase() : s;
};
// ...or in the address the desk shows (?code=...): kept, then taken out of the bar
try {
  const u = new URL(location.href);
  if (u.searchParams.get("code")) {
    sessionStorage.setItem("haze.token", clean(u.searchParams.get("code")));
    u.searchParams.delete("code");
    history.replaceState(null, "", u.pathname + u.search + u.hash);
  }
} catch (e) { /* no storage: it will be asked for */ }

export function token() {
  try { return sessionStorage.getItem(TOKEN_KEY) || ""; } catch (e) { return ""; }
}

function setToken(t) {
  try {
    if (t) sessionStorage.setItem(TOKEN_KEY, t);
    else sessionStorage.removeItem(TOKEN_KEY);
  } catch (e) { /* storage blocked: we will ask again */ }
}

// this screen's own id: another screen editing the same cue / button at
// the same time gets a heads-up (app/editors.py)
let clientId = "";
try { clientId = sessionStorage.getItem("haze.client") || ""; if (!clientId) { clientId = Math.random().toString(36).slice(2, 12); sessionStorage.setItem("haze.client", clientId); } } catch (e) { clientId = Math.random().toString(36).slice(2, 12); }

function headers(json) {
  const h = {};
  if (json) h["Content-Type"] = "application/json";
  h["X-Haze-Client"] = clientId;
  const t = token();
  if (t) h["X-Haze-Token"] = t;
  return h;
}

// The desk's own box (not the browser's grey prompt): one at a time,
// every request that needs the code waits for the same answer.  Skipped,
// it isn't asked again for 30 s.
function askToken() {
  if (Date.now() < snoozeUntil) return Promise.resolve(false);
  if (asking) return asking;
  // (a code was sent and refused: say so, or it looks as if nothing happened)
  asking = promptBox("Join this desk",
    (token() ? "That code isn't right, or it was changed. " : "Type the code to use this desk from here. ") + "It is on the main computer, under HAZE → Phones and other computers.",
    "", { ok: "Join", placeholder: "ABCDE-12345", big: true })
    .then((t) => {
      if (t) { setToken(clean(t)); return true; }
      snoozeUntil = Date.now() + 30000;
      return false;
    })
    .finally(() => { asking = null; });
  return asking;
}

export class ApiError extends Error {}

// Nothing on the screen may wait for ever (a desk step that hangs used to
// leave a button or a dialog "working…" until the page was reloaded).
// Every request gives up in time; the slow ones get longer.
export const DEFAULT_WAIT_MS = 30000;
const SLOW = /^\/api\/(ai|console\/(assistant|ai|autoshow|generate|doctor|scan|rdm|import_show|load|save|models|network|underlay|media_frame|bug_report)|gdtf\/|fixtures\/(from_manual|import|library\/install|real_model))/;
export const waitFor = (path) => (SLOW.test(path) ? 300000 : DEFAULT_WAIT_MS);

export async function request(path, body, opts = {}) {
  const init = body === undefined
    ? { headers: headers(false) }
    : { method: "POST", headers: headers(true), body: JSON.stringify(body) };
  const ms = opts.timeout || waitFor(path);
  const own = new AbortController();
  const timer = setTimeout(() => own.abort(), ms);
  if (opts.signal) {
    if (opts.signal.aborted) own.abort();
    else opts.signal.addEventListener("abort", () => own.abort(), { once: true });
  }
  init.signal = own.signal;
  let resp;
  try {
    resp = await fetch(path, init);
  } catch (e) {
    if (e && e.name === "AbortError") {
      if (opts.signal && opts.signal.aborted) throw e;          // the caller cancelled it
      noteError(`no answer in ${Math.round(ms / 1000)} s: ${path}`);
      throw new ApiError(`The desk didn't answer in ${Math.round(ms / 1000)} seconds (it may still finish). Try again - if it keeps happening, Report a bug.`);
    }
    // the browser's own words for this are "Failed to fetch"
    throw new ApiError("No contact with Haze: nothing was sent.");
  } finally {
    clearTimeout(timer);
  }
  if (resp.status === 401) {
    if (await askToken()) return request(path, body, opts);
    throw new ApiError("this desk needs its access token");
  }
  const data = await resp.json().catch(() => ({}));
  if (!resp.ok) {
    if (resp.status >= 500) noteError(`${path}: ${data.error || "HTTP " + resp.status}`);
    throw new ApiError(data.error || `HTTP ${resp.status}`);
  }
  return data;
}

// Problems the operator should hear about, not find later in a report:
// errors in the page, desk errors, requests that got no answer.  The top
// bar's warning badge (errorbadge.js) shows them.
const problems = [];
const listeners = new Set();
export function noteError(text) {
  problems.push({ t: Date.now(), text: String(text).slice(0, 300) });
  if (problems.length > 30) problems.shift();
  for (const fn of listeners) { try { fn(); } catch (e) { /* a listener's own trouble */ } }
}
export const recentErrors = () => problems.slice();
export function clearErrors() { problems.length = 0; for (const fn of listeners) fn(); }
export function onErrors(fn) { listeners.add(fn); }

export const get = (path) => request(path);
export const post = (path, body = {}) => request(path, body);

// The drag under way: from the finger or the mouse button going down until just
// after it is let go.  The desk makes all of one drag a single Undo, also when
// it rests on the way.
const drag = { id: "", till: 0 };
const page = Math.random().toString(36).slice(2, 8);
let drags = 0;
addEventListener("pointerdown", () => { drag.id = `${page}.${++drags}`; drag.till = Infinity; }, true);
for (const t of ["pointerup", "pointercancel"]) addEventListener(t, () => { drag.till = performance.now() + 2500; }, true);
addEventListener("pointermove", (e) => { if (!e.buttons && drag.till === Infinity) drag.till = 0; }, true);   // (let go outside the window)
const stroke = () => (performance.now() < drag.till ? drag.id : "");

/** One engine action. Resolves to the result object ({ok, error, ...}). */
export async function act(action, params = {}) {
  const d = await post("/api/console", { action, params, ...(stroke() ? { stroke: stroke() } : {}) });
  return d.result || {};
}

export async function modelBytes(defId, entry) {
  const url = "/api/console/model?id=" + encodeURIComponent(defId)
    + "&name=" + encodeURIComponent(entry.name);
  const r = await fetch(url, { headers: headers(false) });
  if (!r.ok) throw new Error("model " + r.status);
  return r.arrayBuffer();
}

/**
 * The live stream: `snapshot`, `lite` and `look` events.  Reconnects with
 * backoff; `onStatus(connected, error)` reports the link.
 */
export function openStream(handlers, onStatus) {
  let stopped = false;
  let delay = 500;
  let ctrl = null;
  let lastData = 0;
  let wakeWait = null;           // cuts a reconnect back-off short

  // A computer that slept or changed Wi-Fi keeps a dead connection that
  // never errors.  The server sends something at least every 100 ms
  // (lite), so 3 s of silence means the link is gone: drop it and
  // reconnect (the new connection starts with a full snapshot).
  const watchdog = setInterval(() => {
    if (ctrl && lastData && performance.now() - lastData > 3000) ctrl.abort();
  }, 1000);
  const now = () => {
    if (stopped) return;
    delay = 500;
    if (wakeWait) wakeWait();                       // retry right away
    else if (ctrl && lastData && performance.now() - lastData > 1500) ctrl.abort();
  };
  const onVisible = () => { if (document.visibilityState === "visible") now(); };
  window.addEventListener("online", now);
  document.addEventListener("visibilitychange", onVisible);

  const run = async () => {
    while (!stopped) {
      ctrl = new AbortController();
      lastData = 0;
      try {
        const resp = await fetch("/api/console/stream", { headers: headers(false), signal: ctrl.signal });
        if (resp.status === 401) {
          await askToken();
          throw new Error("needs the access token");
        }
        if (!resp.ok || !resp.body) throw new Error("HTTP " + resp.status);
        onStatus(true, null);
        delay = 500;
        lastData = performance.now();
        const reader = resp.body.getReader();
        const dec = new TextDecoder();
        let buf = "";
        for (;;) {
          const { value, done } = await reader.read();
          if (done) break;
          lastData = performance.now();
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
            if (!data || !handlers[ev]) continue;
            try { handlers[ev](JSON.parse(data)); } catch (e) { console.error(ev, e); }
          }
        }
        throw new Error("stream ended");
      } catch (err) {
        if (stopped) return;
        onStatus(false, err.name === "AbortError" ? "link went quiet" : (err.message || String(err)));
        await new Promise((r) => { wakeWait = r; setTimeout(r, delay); });
        wakeWait = null;
        delay = Math.min(delay * 1.8, 2000);   // the desk back = the screen back, within 2 s
      }
    }
  };
  run();
  return () => {
    stopped = true;
    clearInterval(watchdog);
    window.removeEventListener("online", now);
    document.removeEventListener("visibilitychange", onVisible);
    if (ctrl) ctrl.abort();
  };
}
