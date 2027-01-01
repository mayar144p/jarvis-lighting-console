// Connect -> Video (NDI): the 3D view out as an NDI source (a media
// server, an LED processor, OBS for a stream can take it), and what NDI
// video is on the network to show on the screens and the lights.
import { ndiHere, ndiSources, ndiStatus, ndiSetOut, ndiOnOut } from "/js/ndi.js";
import { NDI_HOWTO } from "./ndipick.js";
import { h, toast } from "../core/ui.js";
import { icon } from "../core/icons.js";
import { wire } from "./connectpanes.js";

const SIZES = [["960x540", "960 × 540 (light on the computer)"], ["1280x720", "1280 × 720 (HD)"], ["1920x1080", "1920 × 1080 (Full HD)"]];
const RATES = [25, 30, 50, 60];

export function ndiPanel() {
  const box = h("div.ndi-panel.out-box");
  const does = h("section", h("h3", "What it does"), h("div.ow-tools",
    h("div.ow-tool", icon("cube"), h("b", "The 3D view, out"), h("small", "OBS, Resolume, vMix or a media server takes it like a camera")),
    h("div.ow-tool", icon("eye"), h("b", "Live video, in"), h("small", "on an LED screen in the 3D, or laid over your lights"))));
  const path = (on) => wire(["cube", "The 3D view", "sent as a camera"], ["NDI", "", on ? "on" : ""], ["node", "The network", ""], ["NDI", "", on ? "on" : ""], ["computer", "OBS, Resolume, vMix", "or their video onto the lights"]);
  if (!ndiHere) {
    box.append(path(), does, h("section", h("h3", "How to get it"), h("ol.rq-steps",
      h("li", h("b", "Work in the Haze desktop app"), "You have the desk open in a web browser, and a browser can't send or take NDI."),
      h("li", h("b", "Install NDI Tools on that computer"), "Free, from ndi.video/tools. Then start Haze again."),
      h("li", h("b", "Come back to this page"), "The switch to send the 3D is here then, and every video on the network."))));
    return box;
  }
  const line = h("p.ow-word", "Checking NDI on this computer…");
  const on = h("input", { type: "checkbox" });
  const name = h("input", { type: "text", maxlength: 60, placeholder: "Haze 3D" });
  const size = h("select.select", ...SIZES.map(([v, l]) => h("option", { value: v }, l)));
  const fps = h("select.select", ...RATES.map((r) => h("option", { value: String(r) }, `${r} a second`)));
  const live = h("p.ow-word"), drawn = h("div", path());
  const srcs = h("div.ndi-srcs");
  let timer = 0;

  const apply = async (cfg) => {
    const r = await ndiSetOut(cfg);
    if (r && r.ok === false && cfg.on !== false) toast(`NDI out: ${r.why}`, "bad");
    refresh();
  };
  on.addEventListener("change", () => apply({ on: on.checked, name: name.value.trim() || "Haze 3D", size: size.value, fps: +fps.value }));
  name.addEventListener("change", () => apply({ name: name.value.trim() || "Haze 3D" }));
  size.addEventListener("change", () => apply({ size: size.value }));
  fps.addEventListener("change", () => apply({ fps: +fps.value }));

  async function refresh() {
    if (!box.isConnected && timer) { clearInterval(timer); timer = 0; return; }
    const st = await ndiStatus();
    if (!st.ok) {
      line.className = "ow-word bad";
      line.replaceChildren(icon("warn"), `NDI isn't ready: ${st.why}. ${NDI_HOWTO}`);
      on.disabled = true;
      return;
    }
    on.disabled = false;
    line.className = "ow-word";
    drawn.replaceChildren(path(st.sending));
    line.textContent = `${st.version || "NDI"} is on this computer. NDI® is a registered trademark of Vizrt NDI AB.`;
    const s = st.settings || {};
    if (document.activeElement !== name) name.value = s.name || "Haze 3D";
    on.checked = !!s.on;
    size.value = s.size || "1280x720";
    fps.value = String(s.fps || 30);
    if (st.out) {
      live.textContent = st.sending
        ? `Sending “${st.out.name}”${st.out.size ? ` at ${st.out.size[0]} × ${st.out.size[1]}` : ""} · ${st.out.watching ? `${st.out.watching} watching` : "no one watching yet"} · ${st.out.frames} frames`
        : `“${st.out.name}” is on the network - open a 3D view (the 3D window, or the 3D in a desk window) and it sends what that shows.`;
    } else live.textContent = s.on ? "Starting…" : "";
    const list = await ndiSources();
    const inUse = new Set((st.inputs || []).map((i) => i.name));
    srcs.replaceChildren(...(list.length
      ? list.map((x) => h("div.ndi-src-row", h("span", x.name), inUse.has(x.name) ? h("span.chip", "in use") : null))
      : [h("p.ow-word", "None on the network right now.")]));
  }

  box.append(h("section", drawn, line),
    h("section", h("h3", "The 3D out"),
      h("label.check", on, h("span", "Send the 3D view as an NDI source")),
      h("div.ow-set",
        h("label.field", h("span", "Its name on the network"), name),
        h("label.field", h("span", "Size"), size),
        h("label.field", h("span", "Pictures"), fps)),
      live,
      h("p.ow-word", "It sends what the 3D window shows, without its labels and buttons.")),
    h("section", h("h3", "NDI video on the network"), srcs,
      h("p.ow-word", "On an LED screen: Room → Arrange in the 3D, then the screen's Shows → Live video from the network. Over the lights: Effects → Paint the rig → + NDI source.")));
  ndiOnOut(() => refresh());
  refresh();
  timer = setInterval(refresh, 2000);
  return box;
}
