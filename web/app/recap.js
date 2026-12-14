// The night's recap: what happened while the output was live - how long,
// how many cues and button presses, the songs, the busiest hour, and what
// didn't work.  Offered as a bar when the output stops; Desk / output menu
// -> The night's recap… any time (the night still running, or the last).
import { run } from "./actions.js";
import { h, modal, hintBar } from "./ui.js";

export function offerRecap(rec) {
  if (!rec || !rec.lines) return;
  const errs = (rec.errors || []).length;
  hintBar("recap", "The night: " + rec.lines[0].replace(/\.$/, ""),
    [{ label: "See the recap", primary: true, run: () => openRecap(rec.file) }],
    { detail: errs ? `${errs} thing(s) didn't work` : "nothing failed", kind: errs ? "warn" : "" });
}

export async function openRecap(name) {
  const r = await run("recap", name ? { name } : {});
  if (!r.ok) return;
  const rec = r.recap;
  const kept = r.kept || [];
  const pick = kept.length > 1 ? h("select", { onchange: () => { close(); openRecap(pick.value); } },
    ...kept.map((k) => h("option", { value: k, selected: rec && k === rec.file }, k.replace(/^(\d{4}-\d\d-\d\d)-(\d\d)(\d\d)$/, "$1 $2:$3")))) : null;
  const top = (title, rows) => (rows && rows.length ? h("div.recap-top", h("b", title),
    h("ol.small", ...rows.slice(0, 8).map(([n, k]) => h("li", `${n} `, h("span.muted", `×${k}`))))) : null);
  const errs = (rec && rec.errors) || [];
  const body = !rec ? h("p.muted", "No night yet: the recap starts counting when the output goes live, and is kept when it stops.")
    : h("div.recap",
      pick ? h("label.small", "Night: ", pick) : null,
      rec.running ? h("p.muted.small", "Still live: this is the night so far.") : null,
      rec.show ? h("p.small", `Show: ${rec.show}`) : null,
      ...(rec.lines || []).map((t) => h("p", t)),
      h("div.recap-cols", top("Buttons", rec.top && rec.top.buttons), top("Cues", rec.top && rec.top.cues), top("Songs", rec.top && rec.top.songs)),
      errs.length ? h("div", h("b", "What didn't work"),
        h("ul.small", ...errs.map((e) => h("li", h("span.mono", e.at), ` ${e.action.replace(/_/g, " ")}: ${e.error}`)))) : null);
  const copy = rec ? h("button.btn", { onclick: () => {
    const text = [...(rec.lines || []), ...errs.map((e) => `${e.at} ${e.action}: ${e.error}`)].join("\n");
    navigator.clipboard && navigator.clipboard.writeText(text);
  } }, "Copy as text") : null;
  const close = modal({ title: "The night's recap", body, wide: true,
    foot: [copy, h("span.grow"), h("button.btn.primary", { onclick: () => close() }, "Close")] });
}
