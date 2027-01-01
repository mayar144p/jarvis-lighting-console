// What every part of the phone page uses: finding and making things on the page, the
// desk's code kept on this phone, and short messages.

// (it needs none of the others, so it is there before any of them starts)

export const $ = (s) => document.querySelector(s);

export const h = (tag, attrs = {}, ...kids) => {
  // (no attributes: the second argument is already a child)
  if (attrs === null || typeof attrs !== "object" || attrs instanceof Node || Array.isArray(attrs)) { kids.unshift(attrs); attrs = {}; }
  const [name, ...cls] = tag.split(".");
  const el = document.createElement(name);
  if (cls.length) el.className = cls.join(" ");
  for (const [k, v] of Object.entries(attrs || {})) {
    if (v === null || v === undefined || v === false) continue;
    if (k === "dataset") Object.assign(el.dataset, v);
    else if (k.startsWith("on")) el.addEventListener(k.slice(2), v);
    else if (k === "style") Object.assign(el.style, v);
    else el.setAttribute(k, v === true ? "" : v);
  }
  for (const k of kids.flat()) if (k !== null && k !== undefined && k !== false) el.append(k);
  return el;
};

// ------------------------------------------------------------------ the code
// The pairing code: kept on this device when asked (a phone on the home
// screen opens fresh each time - typing it at every gig is no remote).
// "New code" on the desk signs every device out.
export const KEY = "haze.remote.code";

export const clean = (t) => { const c = String(t || "").trim().replace(/[\s-]/g, ""); return /^[a-z0-9]{8,12}$/i.test(c) ? c.toUpperCase() : String(t || "").trim(); };

export let code = "";
export const setCode = (c) => { code = c; };

try { code = localStorage.getItem(KEY) || sessionStorage.getItem(KEY) || ""; } catch (e) { /* private window */ }

try {
  const u = new URL(location.href);
  if (u.searchParams.get("code")) {
    code = clean(u.searchParams.get("code"));
    try { localStorage.setItem(KEY, code); } catch (e) { /* ignore */ }
    u.searchParams.delete("code");
    history.replaceState(null, "", u.pathname + u.search + u.hash);
  }
} catch (e) { /* ignore */ }

// The pictures (rigthumb.js) bring the desk's api.js along, and imports run
// before this file: it has already taken the link's code out of the address
// and put it in its own place.  Taken over from there, not copied: left
// behind, an old one would win over a code typed here later.
try {
  const t = sessionStorage.getItem("haze.token");
  if (t) {
    code = clean(t);
    try { localStorage.setItem(KEY, code); } catch (e) { /* this visit only */ }
    sessionStorage.removeItem("haze.token");
  }
} catch (e) { /* no storage: the code was still in the address, above */ }

// moved here from the desk's address (see moveToName): this phone's layout,
// hidden tabs and switches come along in the link, once
try {
  if (location.hash.startsWith("#carry=")) {
    const got = JSON.parse(decodeURIComponent(escape(atob(location.hash.slice(7).replace(/-/g, "+").replace(/_/g, "/")))));
    for (const [k, v] of Object.entries(got || {})) {
      if (typeof k === "string" && k.startsWith("haze.remote.") && typeof v === "string" && localStorage.getItem(k) === null) localStorage.setItem(k, v);
    }
    history.replaceState(null, "", location.pathname + location.search);
  }
} catch (e) { /* nothing to carry */ }

export const CLIENT = Math.random().toString(36).slice(2, 10);

export const headers = (json) => ({ ...(json ? { "Content-Type": "application/json" } : {}), "X-Haze-Client": "remote-" + CLIENT, ...(code ? { "X-Haze-Token": code } : {}) });

// (one drag of a finger is one Undo on the desk, also when it rests on the way)
export const drag = { id: "", till: 0, n: 0 };

addEventListener("pointerdown", () => { drag.id = `${CLIENT}.${++drag.n}`; drag.till = Infinity; }, true);

for (const t of ["pointerup", "pointercancel"]) addEventListener(t, () => { drag.till = performance.now() + 2500; }, true);

export const NO_LINK = "No contact with the desk. Same Wi-Fi? Trying again…";
export let connected = false;
export const setConnected = (on) => { connected = on; };

// what it has to say lies over the page, so nothing moves under a finger
export function banner(text) { const b = $("#rm-banner"); b.textContent = text; b.hidden = !text; b.classList.toggle("bad", text === NO_LINK); b.classList.remove("link"); b.onclick = null; }

let noteTimer = 0;

export function note(text, ms = 3500) {
  banner(text);
  clearTimeout(noteTimer);
  noteTimer = setTimeout(() => banner(connected ? "" : NO_LINK), ms);
}

/** Act as the finger lands (a click only fires as it lifts); a keyboard still works. */
export function pressNow(el, fn) {
  el.addEventListener("pointerdown", (e) => { if (e.button > 0 || el.disabled || !connected) return; el.classList.add("down"); fn(); });
  const up = () => el.classList.remove("down");
  for (const ev of ["pointerup", "pointercancel", "pointerleave", "lostpointercapture"]) el.addEventListener(ev, up);
  el.addEventListener("click", (e) => { if (e.detail === 0 && connected) fn(); });
  el.addEventListener("contextmenu", (e) => e.preventDefault());
}
