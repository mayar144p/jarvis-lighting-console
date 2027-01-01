// Pick an NDI source on the network (OBS, Resolume, vMix, a camera...):
// the LED screens in the 3D and Paint the rig use it.  The list refreshes
// while open; a name can be typed for a source that isn't on yet.
import { ndiHere, ndiSources, ndiStatus } from "/js/ndi.js";
import { icon } from "../core/icons.js";
import { h, modal } from "../core/ui.js";

export const NDI_HOWTO = "NDI comes with the free NDI Tools (ndi.video/tools). Install them on this computer, then start Haze again.";

/** Resolves the source's name, or null (cancelled). */
export function pickNdiSource(current = "") {
  return new Promise((resolve) => {
    let done = false, timer = 0;
    const finish = (v) => { if (done) return; done = true; clearInterval(timer); resolve(v); close(); };
    const list = h("div.ndi-list", h("p.muted.small", "Looking on the network…"));
    const typed = h("input", { type: "text", value: current, placeholder: "COMPUTER (Source name)", });
    typed.addEventListener("keydown", (e) => { if (e.key === "Enter" && typed.value.trim()) finish(typed.value.trim()); });
    const note = h("p.muted.small");
    const refresh = async () => {
      if (!ndiHere) {
        byName.hidden = true;
        use.hidden = true;
        list.replaceChildren(h("div.empty-note", icon("computer"), h("b", "Only in the Haze app"), h("p", "A web browser can't receive NDI. Open this show in the Haze app on this computer, then pick the source here.")));
        return;
      }
      const st = await ndiStatus();
      if (!st.ok) {
        list.replaceChildren(h("div.empty-note", icon("cable"), h("b", `NDI isn't ready: ${st.why}.`), h("p", NDI_HOWTO)));
        return;
      }
      const srcs = await ndiSources();
      if (done) return;
      list.replaceChildren(...(srcs.length
        ? srcs.map((s) => { const m = /^(.*?) \((.*)\)$/.exec(s.name); return h("button.ndi-src" + (s.name === current ? ".on" : ""), {
          type: "button", title: s.url ? `at ${s.url}` : "", onclick: () => finish(s.name) }, icon("camera"), h("span", h("b", m ? m[2] : s.name), m ? h("small", `on ${m[1]}`) : null)); })
        : [h("div.empty-note", icon("cable"), h("b", "Nothing sends NDI yet"), h("p", "Start it in OBS, Resolume, vMix or on the camera: it shows up here by itself."))]));
      note.textContent = st.version ? `${st.version}. NDI® is a registered trademark of Vizrt NDI AB.` : "";
    };
    const byName = h("label.field", h("span", "Or its name, as the other computer shows it"), typed);
    const use = h("button.btn.primary", { onclick: () => typed.value.trim() && finish(typed.value.trim()) }, "Use this name");
    const close = modal({
      title: "Live video from the network (NDI)",
      body: h("div.small-win", list, byName, note),
      foot: [h("span.grow"),
        h("button.btn", { onclick: () => finish(null) }, "Cancel"),
        use,
      ],
      onClose: () => finish(null),
    });
    refresh();
    timer = setInterval(refresh, 2000);
  });
}
