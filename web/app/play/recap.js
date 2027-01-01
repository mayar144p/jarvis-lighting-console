// The night's recap: what happened while the output was live - how long,
// how many cues and button presses, the songs, the busiest hour, and what
// didn't work.  Offered as a bar when the output stops; Desk / output menu
// -> The night's recap… any time (the night still running, or the last).
import { run } from "../core/actions.js";
import { count, h, modal, hintBar, toast } from "../core/ui.js";

export function offerRecap(rec) {
  if (!rec || !rec.lines) return;
  const errs = (rec.errors || []).length;
  hintBar("recap", "The night: " + rec.lines[0].replace(/\.$/, ""),
    [{ label: "See the recap", primary: true, run: () => openRecap(rec.file) }],
    { detail: [errs ? `${count(errs, "thing")} didn't work` : "nothing failed", rec.fix ? `${count(rec.fix, "thing")} to fix on the Checklist` : ""].filter(Boolean).join(" · "), kind: errs ? "warn" : "" });
}

// a thing that didn't work, called by what was pressed
const DID = [[/^quick/, "A button"], [/^cue|_cue$|^playback|^release/, "A cue"], [/^timeline/, "The timeline"], [/^song/, "A song"], [/^sound/, "Sound"], [/^tempo/, "The tempo"], [/^(prog|set_|select|apply|color|beam|position)/, "A change by hand"],
  [/show|backup/, "A show file"], [/^(fx|sfx|special|laser|fog)/, "An effect"], [/^media|^pix|^video/, "A picture or film"]];
const didWhat = (a) => (DID.find(([re]) => re.test(a)) || [0, a.replace(/_/g, " ").replace(/^./, (x) => x.toUpperCase())])[1];
const lasted = (s) => { const m = Math.floor(s / 60); return m < 1 ? `${Math.floor(s)} s` : m < 60 ? `${m} min` : `${Math.floor(m / 60)} h ${m % 60} min`; };
const nightOf = (k, hour = true) => { const m = /^(\d{4})-(\d\d)-(\d\d)-(\d\d)(\d\d)/.exec(k);
  return m ? new Date(+m[1], +m[2] - 1, +m[3], +m[4], +m[5]).toLocaleString([], { weekday: "long", day: "numeric", month: "long", ...(hour ? { hour: "2-digit", minute: "2-digit" } : {}) }) : k; };

export async function openRecap(name) {
  const r = await run("recap", name ? { name } : {});
  if (!r.ok) return;
  const rec = r.recap, kept = r.kept || [], errs = (rec && rec.errors) || [], c = (rec && rec.counts) || {};
  const pick = kept.length > 1 ? h("select.select", { "aria-label": "Which night", onchange: () => { close(); openRecap(pick.value); } },
    ...kept.map((k) => h("option", { value: k, selected: rec && k === rec.file }, nightOf(k)))) : null;
  const num = (v, t) => (v ? h("div", h("b", String(v)), h("small", t)) : null);
  const top = (title, rows) => (rows && rows.length ? h("section", h("h3", title), ...rows.slice(0, 5).map(([n, k]) => {
    const bar = h("i"); bar.style.width = `${k / rows[0][1] * 100}%`;
    return h("div.recap-row", h("span", n), h("small", `${k}×`), bar);
  })) : null);
  // how busy the desk was, hour by hour
  const hours = (() => {
    const by = (rec && rec.hours) || {}, keys = Object.keys(by);
    if (keys.length < 2) return null;
    const from = +(rec.start || "").slice(11, 13), n = Math.min(24, Math.max(...keys.map((k) => (+k.slice(0, 2) - from + 24) % 24)) + 1), most = Math.max(...Object.values(by));
    return h("div.recap-hours", ...Array.from({ length: n }, (_, i) => {
      const k = `${String((from + i) % 24).padStart(2, "0")}:00`, v = by[k] || 0, bar = h("i"); bar.style.height = `${v / most * 100}%`;
      return h("div" + (v === most ? ".most" : ""), { title: `${k}: ${v} things done` }, h("span", bar), h("small", k.slice(0, 2)));
    }));
  })();
  const body = !rec ? h("div.empty-note", h("b", "No night yet"), h("p", "The recap starts when you go live, and is kept when you stop."))
    : h("div.recap",
      h("div.recap-head", h("div", pick && !rec.running ? pick : h("b", rec.running ? "Tonight, so far" : nightOf(rec.file || "", false)), h("small", [rec.show, `${rec.start.slice(11, 16)} to ${rec.end ? rec.end.slice(11, 16) : "now"}`].filter(Boolean).join(" · "))), rec.running ? pick : null),
      h("div.recap-nums", num(lasted(+rec.seconds || 0), "live"), num(c.cues, c.cues === 1 ? "cue" : "cues"), num(c.buttons, "button presses"), num(c.songs, "songs"), num(c.blackouts, c.blackouts === 1 ? "blackout" : "blackouts")),
      hours,
      Object.values(rec.top || {}).some((x) => x && x.length) ? h("div.recap-cols", top("Most used buttons", rec.top && rec.top.buttons), top("Most played cues", rec.top && rec.top.cues), top("Songs", rec.top && rec.top.songs)) : null,
      errs.length ? h("section.recap-bad", h("h3", `${errs.length} thing${errs.length === 1 ? "" : "s"} didn't work`),
        ...errs.map((e) => h("div", h("small", e.at), h("span", `${didWhat(e.action)}: ${e.error}`))))
        : h("p.out-ok", "Everything worked."));
  const copy = rec ? h("button.btn", { onclick: () => {
    const text = [...(rec.lines || []), ...errs.map((e) => `${e.at} ${didWhat(e.action)}: ${e.error}`)].join("\n");
    navigator.clipboard && navigator.clipboard.writeText(text).then(() => toast("Copied", "ok"));
  } }, "Copy as text") : null;
  const close = modal({ title: "The night's recap", body, wide: true,
    foot: [copy, h("span.grow"), h("button.btn.primary", { onclick: () => close() }, "Close")] });
}
