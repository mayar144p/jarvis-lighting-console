// "Fix later": something looks wrong in the middle of the show and there is
// no time for it.  One tap keeps what is on (the cue, what ran with it, the
// time); the Checklist lists it the next day, with the cue one press away
// (app/engine/fixlater.py).
import { state } from "../core/store.js";
import { run } from "../core/actions.js";
import { count, h, promptBox, toast } from "../core/ui.js";
import { icon } from "../core/icons.js";
import { rigThumb } from "../rig/rigthumb.js";
import { showCue } from "./cuedialogs.js";

const list = () => (state.snap && state.snap.fix_later) || [];
const pbOf = (n) => ((state.snap && state.snap.playbacks) || []).find((p) => p.n === n);
/** How many things wait, for the Checklist's key. */
export const fixCount = () => list().length;

/** The key's own press: keep what is on now; what was wrong with it can be
 *  said straight away, or tomorrow. */
export async function fixNow() {
  const r = await run("fix_later", {});
  if (!r.ok) return;
  toast(`${r.summary.replace(/^to fix/, "To fix")}. It waits on the Checklist.`, "ok", 9000, { label: "Say what…", run: async () => {
    const t = await promptBox("What was wrong?", "", "", { ok: "Save", placeholder: "the movers were too bright", maxlength: 200, pic: h("div", r.cue ? rigThumb({ cue: r.cue, playback: r.playback }) : icon("flag")) });
    if (t) run("fix_later", { id: r.id, text: t }, { toast: true });
  } });
}

const when = (at) => {
  const d = new Date(at), days = Math.round((new Date().setHours(0, 0, 0, 0) - new Date(d).setHours(0, 0, 0, 0)) / 864e5);
  const day = days === 0 ? "Today" : days === 1 ? "Yesterday" : d.toLocaleDateString([], days < 7 ? { weekday: "long" } : { day: "numeric", month: "short" });
  return `${day} ${d.toLocaleTimeString([], { hour: "2-digit", minute: "2-digit", hourCycle: "h23" })}`;
};
function row(x) {
  const pb = pbOf(x.playback), gone = !!x.name && !x.cue;
  const said = h("input", { type: "text", value: x.text || "", placeholder: "What was wrong?", maxlength: 200, "aria-label": `What was wrong with ${x.name || "it"}`,
    onchange: () => run("fix_later", { id: x.id, text: said.value }), onkeydown: (e) => { if (e.key === "Enter") said.blur(); } });
  const where = [x.name && (pb && (pb.name || `Cue list ${pb.n}`) || x.list), x.song, (x.also || []).length ? `with ${x.also.join(", ")}` : "", gone ? "this cue is gone from the list" : ""].filter(Boolean).join(" · ");
  return h("li.fix-row", { dataset: { fix: x.id } },
    h("div.fix-pic", x.cue ? rigThumb({ cue: x.cue, playback: x.playback }) : icon("flag")),
    h("div.fix-text", h("div", h("b", x.name || (x.also || [])[0] || "No cue was on"), h("small", when(x.at))), where ? h("small", where) : null, said),
    h("div.fix-keys", x.cue ? h("button.btn", { type: "button", onclick: () => showCue(x.playback, x.cue) }, "Open the cue") : null,
      h("button.btn.ghost", { type: "button", onclick: async () => {
        const r = await run("fix_later", { id: x.id, done: true });
        if (r.ok) toast("Off the list", "ok", 6000, { label: "Put it back", run: () => run("fix_later", { id: x.id, done: false }) });
      } }, icon("check"), "Fixed")));
}
/** The list on the Checklist: nothing at all while it is empty. */
export function fixBox() {
  const box = h("section.ck-group.fix", { id: "ck-fix", "aria-label": "To fix later" });
  paintFixes(box);
  return box;
}
export function paintFixes(box) {
  if (!box || box.contains(document.activeElement)) return;
  const all = list(), key = JSON.stringify(all);
  if (box.dataset.key === key) return;
  box.dataset.key = key;
  box.hidden = !all.length;
  box.replaceChildren(h("div.ck-group-head", h("h3", `${count(all.length, "thing")} to fix from the show`), h("span.muted", "Kept with Fix later while you played")),
    h("ul.fix-list", ...all.map(row)));
}
