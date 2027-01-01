// What most desks never have: Philips Hue, video over the network (NDI),
// timecode, lasers.  None of it stands on the screen until it is there: a
// paired bridge, NDI on this computer or in the show, timecode being
// followed, a laser in the patch - or until it is asked for, in Connect's
// "Something else…" (remembered on this computer).
import { state, patch, emit } from "../core/store.js";
import { ndiHere, ndiStatus } from "/js/ndi.js";

const KEY = "haze.connect.extra";
let asked = new Set();
try { asked = new Set(JSON.parse(localStorage.getItem(KEY) || "[]")); } catch { /* private window */ }
let ndiReady = false;
if (ndiHere) ndiStatus().then((st) => { ndiReady = !!(st && st.ok); if (ndiReady) emit("extras"); }).catch(() => {});

const snap = () => state.snap || {};
const usesNdi = () => ((snap().venue || {}).objects || []).some((o) => String(o.content || "").startsWith("ndi:"))
  || (snap().media || []).some((m) => m.kind === "ndi");

const THERE = {
  hue: () => !!(snap().hue || {}).paired,
  video: () => ndiReady || usesNdi(),
  timecode: () => !!(((snap().timeline || {}).transport || {}).timecode || {}).follow,
};

/** Is it on this desk (set up, or asked for)?  "hue", "video", "timecode". */
export const hasExtra = (key) => asked.has(key) || THERE[key]();

/** Somebody has one: its line and its keys show from now on. */
export function addExtra(key) {
  if (asked.has(key) || !THERE[key]) return;
  asked.add(key);
  try { localStorage.setItem(KEY, JSON.stringify([...asked])); } catch { /* private window */ }
  emit("extras");
}

/** A laser in the patch: the laser's button and choices show. */
export const hasLaser = () => patch().some((x) => (x.body || {}).class === "laser" || (x.map || []).some((r) => r.startsWith("laser_")));
