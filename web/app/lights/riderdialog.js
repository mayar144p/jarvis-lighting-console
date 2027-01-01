// Tonight's rider: paste the DJ's or artist's rider and the desk finds what
// it asks of the lights (no strobes, no haze, keep the booth dark, it's
// being filmed...), says what each means here, and offers the setting that
// does it where there is one.  The AI operator is told it too.  Kept for
// tonight only - not in the show.
import { run } from "../core/actions.js";
import { h, modal, toast } from "../core/ui.js";
import { dropZone } from "../core/dropzone.js";
import { icon } from "../core/icons.js";

export async function openRider() {
  const now = await run("rider", {}, { silentError: true });
  const ta = h("textarea", { rows: 12, spellcheck: "false",
    placeholder: "Or paste it here. All of it is fine: the desk picks out the lines about the lights." });
  const file = dropZone({ accept: ".txt,.md,.text", title: "Drop the rider here", hint: "a text file; from a PDF, select all, copy, and paste below",
    onFile: async (f) => { ta.value = await f.text(); read(); return ""; } });
  const out = h("div.rider-out");
  const paint = (rd) => {
    const found = (rd && rd.found) || [];
    if (!rd) { out.replaceChildren(h("div.empty-note", h("b", "What it asks of the lights"), h("p", "Shows here once the rider is read: no strobes, no haze, keep the booth dark, being filmed... with the setting that does it."))); return; }
    out.replaceChildren(h("h3", "For the lights tonight"),
      ...found.map((f) => {
        const b = f.fix ? h("button.btn.small.primary", { onclick: async () => {
          const r = await run(f.fix.action, f.fix.params, { toast: true });
          if (r.ok) { b.disabled = true; b.textContent = "Done"; }
        } }, f.fix.label) : null;
        return h("div.rider-item", icon("bulb"), h("div", h("b", f.say), h("q", f.line)), b);
      }),
      h("p.muted.small", "The AI follows these too when it picks the looks. Nothing changes until you press a button."));
  };
  const read = async () => {
    const r = await run("rider", { text: ta.value });
    if (!r.ok) return;
    if (!r.rider) toast("Nothing in this rider is about the lights", "");
    paint(r.rider);
  };
  paint(now.ok ? now.rider : null);
  const close = modal({
    title: "Tonight's rider", wide: true,
    body: h("div.rider", h("div", file, ta), out),
    foot: [h("button.btn", { onclick: async () => { await run("rider", { clear: true }); ta.value = ""; paint(null); } }, "Clear tonight's rider"),
      h("span.grow"), h("button.btn", { onclick: () => close() }, "Close"),
      h("button.btn.primary", { onclick: () => {
        read();
      } }, "Read it")],
  });
}
