// A picture of a light, wherever the desk lists lights: its own 3D
// photographed once (web/js/stage/portrait.js) and kept in the browser, so
// the pages that show it never load the 3D again.  Until it is there, and on
// a computer that can't make one, the drawn icon stands in its place.
import { h } from "../core/ui.js";
import { iconFor } from "./fixtures.js";
import { modelDefs } from "./real3d.js";
import { modelBytes } from "../core/api.js";

const V = 3;                                       // (how a picture is taken changed: they are all taken again)
const pics = new Map();                            // key -> Promise of an address, or null
const keyOf = (x, real) => JSON.stringify([V, x.body && [x.body.type, x.body.cells, x.body.heads, x.body.beams, x.body.style], x.manufacturer, x.model, real]);

const db = () => new Promise((ok) => {
  try {
    const r = indexedDB.open("haze-light-pics", 1);
    r.onupgradeneeded = () => r.result.createObjectStore("pics");
    r.onsuccess = () => ok(r.result);
    r.onerror = r.onblocked = () => ok(null);
  } catch (e) { ok(null); }
});
let store = null;
async function kept(key, blob) {
  const d = await (store = store || db());
  if (!d) return null;
  return new Promise((ok) => {
    const t = d.transaction("pics", blob ? "readwrite" : "readonly"), s = t.objectStore("pics");
    const q = blob ? s.put(blob, key) : s.get(key);
    q.onsuccess = () => ok(blob ? null : q.result || null);
    q.onerror = () => ok(null);
  });
}

// one at a time, when the page has nothing better to do
let line = Promise.resolve();
const idle = () => new Promise((ok) => (window.requestIdleCallback ? requestIdleCallback(ok, { timeout: 400 }) : setTimeout(ok, 30)));
async function take(x, def, key) {
  const old = await kept(key);
  if (old) return URL.createObjectURL(old);
  const mine = line.then(idle).then(() => import("/js/stage/portrait.js"))
    .then((m) => m.portrait(x.body, `${x.manufacturer || ""} ${x.model || ""}`, def, modelBytes)).catch(() => null);
  line = mine.then(() => {});
  const blob = await mine;
  if (!blob) return null;
  kept(key, blob);
  return URL.createObjectURL(blob);
}

/** The picture's address, or null: `x` is a light of the patch, or of the library. */
export async function picOf(x) {
  const defs = await modelDefs();
  const def = (defs || []).find((d) => d.ok && (d.heads || []).includes(x.head_no)) || null;
  const key = keyOf(x, def ? def.id || def.name || true : null);
  if (!pics.has(key)) pics.set(key, take(x, def, key));
  return pics.get(key);
}

// (only the ones on the screen are taken: a search can find hundreds)
const eye = typeof IntersectionObserver === "undefined" ? null : new IntersectionObserver((seen) => {
  for (const e of seen) if (e.isIntersecting) { eye.unobserve(e.target); e.target._show(); }
});

/** The picture in its frame; the icon until it is there. */
export function lightPic(x, cls = "") {
  const el = h("span.lp" + (cls ? "." + cls : ""), iconFor(x.body || {}));
  el._show = () => picOf(x).then((url) => {
    if (!url) return;
    const img = new Image();
    img.alt = ""; img.draggable = false;
    img.onload = () => { el.classList.add("got"); el.replaceChildren(img); };
    img.src = url;
  }).catch(() => {});
  if (eye) eye.observe(el); else el._show();
  return el;
}
