// Tonight's rider: paste the DJ's or artist's rider and the desk finds what
// it asks of the lights (no strobes, no haze, keep the booth dark, it's
// being filmed...), says what each means here, and offers the setting that
// does it where there is one.  The AI operator is told it too.  Kept for
// tonight only - not in the show.
import { run } from "./actions.js";
import { h, modal, toast } from "./ui.js";

export async function openRider() {
  const now = await run("rider", {}, { silentError: true });
  const ta = h("textarea", { rows: 8, spellcheck: "false",
    placeholder: "Paste the rider here (all of it is fine: the desk picks out the lines about the lights)." });
  const file = h("input", { type: "file", accept: ".txt,.md,.text,text/plain" });
  file.addEventListener("change", async () => { if (file.files[0]) ta.value = await file.files[0].text(); });
  const out = h("div.rider-out");
  const paint = (rd) => {
    const found = (rd && rd.found) || [];
    if (!rd) { out.replaceChildren(); return; }
    out.replaceChildren(h("h3", "For the lights tonight"),
      ...found.map((f) => {
        const b = f.fix ? h("button.btn.small.primary", { onclick: async () => {
          const r = await run(f.fix.action, f.fix.params, { toast: true });
          if (r.ok) { b.disabled = true; b.textContent = "✓ Done"; }
        } }, f.fix.label) : null;
        return h("div.rider-item",
          h("div", h("b", f.say)),
          h("div.muted.small", "The rider: “", f.line, "”"),
          b);
      }),
      h("p.muted.small", "The AI follows these too when it picks the looks. Nothing changes until you press a button."));
  };
  paint(now.ok ? now.rider : null);
  const close = modal({
    title: "Tonight's rider", wide: true,
    body: h("div.rider", h("p.muted.small", "From a PDF: open it, select all, copy, and paste here. Or open a text file: "), file, ta, out),
    foot: [h("button.btn", { onclick: async () => { await run("rider", { clear: true }); ta.value = ""; paint(null); } }, "Clear tonight's rider"),
      h("span.grow"), h("button.btn", { onclick: () => close() }, "Close"),
      h("button.btn.primary", { onclick: async () => {
        const r = await run("rider", { text: ta.value });
        if (!r.ok) return;
        if (!r.rider) toast("Nothing in this rider is about the lights", "");
        paint(r.rider);
      } }, "Read it")],
  });
}
