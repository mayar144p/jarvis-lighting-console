// The windows about one light (Test this light, Calibrate movement speed,
// DMX channels, Teach the wheel ...) share a face: the light's own picture,
// its name and number, where it is addressed, and - when nothing is being
// sent - a line that says so with the button that puts it right.
import { outputState, on } from "../core/store.js";
import { h } from "../core/ui.js";
import { icon } from "../core/icons.js";
import { lightPic } from "./lightpics.js";
import { get } from "../core/api.js";

export const addressOf = (hd) => `${hd.universe}.${String(hd.address).padStart(3, "0")}`;
/** What a light is called: its own name, else its model. */
export const nameOf = (hd) => hd.name || hd.model || `Light ${hd.head_no}`;

/** What a channel does, in words (its code name in: pan_fine, aux1, wheel). */
const ROLES = { dimmer: "Level", intensity: "Level", wheel: "Colour wheel", colour: "Colour wheel", speed: "Movement speed", uv: "UV", ww: "Warm white", cw: "Cool white",
  fx_fire: "Fire", fx_arm: "Safety", gobo_rot: "Gobo, turning", prism_rot: "Prism, turning", unused: "Nothing yet", raw: "Nothing yet" };
export function roleWord(role) {
  const r = String(role || "");
  if (!r) return "Nothing yet";
  if (ROLES[r]) return ROLES[r];
  const fine = r.match(/^(.+)_fine$/), aux = r.match(/^aux(\d+)$/);
  if (fine) return `${roleWord(fine[1])}, fine`;
  if (aux) return `Extra ${aux[1]}`;
  return r.replace(/_/g, " ").replace(/^./, (c) => c.toUpperCase());
}

/** The light: its picture, name, number and address (`more`: a line of its own). */
export function lightFace(hd, more = "", cls = "") {
  return h("div.lw-face" + cls, lightPic(hd, "lw-pic"),
    h("div.lw-says", h("b", nameOf(hd)),
      h("small", [`Light ${hd.head_no}`, addressOf(hd), hd.mode].filter(Boolean).join(" · ")),
      more ? h("small", more) : null));
}

/** Nothing reaches the real light yet: says it, and goes live from here.
 *  Goes away by itself once the desk is sending. */
export function notLive(text = "Nothing is being sent yet, so the real light won't react.") {
  const el = h("div.lw-note", icon("warn"), h("span", text),
    h("button.btn.small", { type: "button", onclick: () => import("../shell/topbar.js").then((m) => m.goLive()) }, "Go live…"));
  const show = () => { el.hidden = outputState() === "live"; };
  show();
  const off = on("snapshot", () => { if (!el.isConnected && el._was) { off && off(); return; } el._was = el.isConnected; show(); });
  return el;
}

/** One light found (or not) when the lights are asked: `mark` ok, different,
 *  new or silent; `hd` its patch entry, for the picture. */
export function foundRow(mark, hd, name, lines, ...buttons) {
  const pic = hd ? lightPic(hd, "fr-pic") : h("span.lp.fr-pic", icon("bulb"));
  // (not in the show: the library's own picture of that model, when it has it)
  if (!hd && name) get("/api/fixtures?q=" + encodeURIComponent(name)).then((d) => { const x = (d.results || [])[0]; if (x && x.body) pic.replaceWith(lightPic(x, "fr-pic")); }).catch(() => {});
  return h("li.fr." + mark, pic,
    h("div", h("b", name), ...[lines].flat().filter(Boolean).map((x) => h("small", x))),
    h("div.row-btns", ...buttons.filter(Boolean)));
}
/** While they are being asked. */
export const askingLights = (text) => h("div.fr-ask", h("span", h("i"), h("i"), h("i")), h("b", text), h("small", "This takes a few seconds."));
