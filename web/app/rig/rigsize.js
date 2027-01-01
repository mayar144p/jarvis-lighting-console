// The live picture's height: drag its lower edge, double-click for the usual
// height, or put it away and bring it back.  Kept on this computer.
import { h } from "../core/ui.js";

const KEY = "haze.rig";
const MIN = 90, MAX = 560;
const read = () => { try { return JSON.parse(localStorage.getItem(KEY) || "{}") || {}; } catch (e) { return {}; } };
const keep = (v) => { try { localStorage.setItem(KEY, JSON.stringify(v)); } catch (e) { /* private window */ } };

export function setHeight(box, changed) {
  let v = read();
  const apply = () => {
    if (+v.h) box.style.setProperty("--rig-h", Math.max(MIN, Math.min(MAX, +v.h)) + "px"); else box.style.removeProperty("--rig-h");
    document.body.classList.toggle("rig-away", !!v.off);
    fold.title = v.off ? "Show your lights, live" : "Put the live picture away";
    fold.setAttribute("aria-label", fold.title);
    fold.setAttribute("aria-expanded", String(!v.off));
    changed();
  };
  const fold = h("button.rig-fold", { type: "button", onclick: () => { v = { ...v, off: !v.off }; keep(v); apply(); } });
  fold.innerHTML = '<svg class="ic" viewBox="0 0 16 16" aria-hidden="true"><path d="M4 9.5l4-4 4 4"/></svg><span>Your lights</span>';
  const grip = h("div.rig-grip", { role: "separator", "aria-orientation": "horizontal", title: "Drag to make the picture taller or lower - double-click for the usual height" });
  let y0 = 0, h0 = 0, held = false;
  grip.addEventListener("pointerdown", (e) => { e.preventDefault(); held = true; y0 = e.clientY; h0 = box.clientHeight; grip.setPointerCapture(e.pointerId); });
  grip.addEventListener("pointermove", (e) => { if (held) { v = { ...v, h: Math.max(MIN, Math.min(MAX, Math.round(h0 + e.clientY - y0))) }; apply(); } });
  const end = () => { if (held) { held = false; keep(v); } };
  grip.addEventListener("pointerup", end);
  grip.addEventListener("pointercancel", end);
  grip.addEventListener("dblclick", () => { v = { ...v, h: 0 }; keep(v); apply(); });
  box.append(grip, fold);
  apply();
}
