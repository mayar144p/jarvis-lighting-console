// The windows about one light (Test this light, Calibrate movement speed,
// DMX channels, Teach the wheel ...) share a face: the light's own picture,
// its name and number, where it is addressed, and - when nothing is being
// sent - a line that says so with the button that puts it right.
import { outputState, on } from "./store.js";
import { h } from "./ui.js";
import { icon } from "./icons.js";
import { lightPic } from "./lightpics.js";

export const addressOf = (hd) => `${hd.universe}.${String(hd.address).padStart(3, "0")}`;
/** What a light is called: its own name, else its model. */
export const nameOf = (hd) => hd.name || hd.model || `Light ${hd.head_no}`;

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
    h("button.btn.small", { type: "button", onclick: () => import("./topbar.js").then((m) => m.goLive()) }, "Go live…"));
  const show = () => { el.hidden = outputState() === "live"; };
  show();
  const off = on("snapshot", () => { if (!el.isConnected && el._was) { off && off(); return; } el._was = el.isConnected; show(); });
  return el;
}

/** One light found (or not) when the lights are asked: `mark` ok, different,
 *  new or silent; `hd` its patch entry, for the picture. */
export function foundRow(mark, hd, name, lines, ...buttons) {
  return h("li.fr." + mark, lightPic(hd || { body: { type: "" } }, "fr-pic"),
    h("div", h("b", name), ...[lines].flat().filter(Boolean).map((x) => h("small", x))),
    h("div.row-btns", ...buttons.filter(Boolean)));
}
/** While they are being asked. */
export const askingLights = (text) => h("div.fr-ask", h("span", h("i"), h("i"), h("i")), h("b", text), h("small", "This takes a few seconds."));
