// "Where is this used?" - asked of anything saved (a look, a palette, an
// effect, a path, a group): every cue, button, song and step that plays it,
// each a tap away.  Before one is deleted or changed, the same answer says
// what would change with it.
import { act } from "../core/api.js";
import { state } from "../core/store.js";
import { h, modal, confirmBox, toast } from "../core/ui.js";
import { icon } from "../core/icons.js";
import { litPic } from "../core/winparts.js";
import { rigThumb } from "../rig/rigthumb.js";

const usesOf = (kind, id) => act("where_used", { kind, id }).catch(() => ({ ok: false }));

// (the places are pages of the main window)
async function open(u) {
  const { usePage } = await import("../shell/workspaces.js");
  if (u.what === "button") {
    usePage("buttons");
    (await import("../buttons/quickbuttons.js")).setPage(u.page);
  } else if (u.what === "cue") {
    usePage("cues");
    (await import("../play/cuedialogs.js")).openCueList(u.playback);
  } else if (u.what === "timeline") usePage("timeline");
  else if (u.what === "steps") {
    const f = ((state.snap && state.snap.step_fx) || []).find((x) => x.id === u.id);
    if (f) (await import("./stepfx.js")).openStepEditor(f);
  }
}

export async function openWhereUsed(kind, id, name) {
  const r = await usesOf(kind, id);
  if (!r.ok) { toast(r.error || "The desk didn't answer", "bad"); return; }
  let close = () => {};
  const row = (u) => h("button.wu-row", { type: "button", title: "Go there", onclick: () => { close(); open(u); } },
    h("span.wu-pic", u.what === "cue" ? rigThumb({ cue: u.cue, playback: u.playback }) : icon({ button: "button", timeline: "music" }[u.what] || "wave")),
    h("span.wu-name", h("b", u.name), h("small", u.where[0].toUpperCase() + u.where.slice(1))), h("span.wu-go", "›"));
  close = modal({
    title: `Where “${name}” is used`, pic: savedPic(kind, id),
    body: r.uses.length ? h("div.wu", ...r.uses.map(row))
      : h("p", "Nowhere yet: no cue, button or song plays it, so nothing else changes with it."),
    foot: h("button.btn.primary", { onclick: () => close() }, "Close"),
  });
}

/** The menu line. */
export const usedItem = (kind, id, name) => ({ icon: "links", label: "Where is this used?", hint: "every cue, button and song that plays it", run: () => openWhereUsed(kind, id, name) });

/** Its picture, for a question about it. */
function savedPic(kind, id) {
  if (kind === "look") return h("div", rigThumb({ look: id }));
  if (kind === "group") return litPic((((state.snap && state.snap.groups) || []).find((g) => g.n === id) || {}).heads || []);
  if (kind === "effect" || kind === "steps" || kind === "shape") return "wave";
  return h("div", rigThumb({ palette: id, kind }));
}

const KEEPS = {                       // what is left of it in what used it
  look: "will have nothing to play", effect: "will play nothing in its place", steps: "will play nothing in its place",
  shape: "will play nothing in its place", group: "will have no lights",
};
/** Delete something saved, once the operator knows what plays it. */
export async function deleteSaved(kind, id, name, del) {
  const r = await usesOf(kind, id);
  const used = r.ok && r.uses.length;
  const text = !used ? (r.ok ? "Nothing uses it. Undo brings it back." : "Undo brings it back.")
    : KEEPS[kind] ? `It is used by ${r.summary}, which ${KEEPS[kind]}. Undo brings it back.`
      : `It is used by ${r.summary}. The cues keep the values they have now; they no longer follow it. Undo brings it back.`;
  if (await confirmBox(`Delete “${name}”?`, text, { ok: "Delete", danger: true, pic: savedPic(kind, id) })) del();
}
/** Change something saved: straight away when nothing uses it, else after a yes. */
export async function changeSaved(kind, id, name, change) {
  const r = await usesOf(kind, id);
  if (r.ok && r.uses.length && !await confirmBox(`Change “${name}” everywhere?`, `It is used by ${r.summary}: they will play the new one too. Undo brings the old one back.`, { ok: "Change it", pic: savedPic(kind, id) })) return;
  change();
}
