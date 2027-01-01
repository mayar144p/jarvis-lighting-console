// Starter looks: a dozen looks the desk worked out for the lights that are
// here (app/shows/starters.py), each a picture of your own rig that plays while the
// pointer rests on it.  All are ticked: untick the ones you don't want, Keep.
// Nothing reaches the lights.
import { run } from "../core/actions.js";
import { h, hintBar, modal, toast } from "../core/ui.js";
import { setPage } from "../buttons/quickbuttons.js";
import { state } from "../core/store.js";
import { playThumb, rigThumb } from "../rig/rigthumb.js";
import { usePage } from "../shell/workspaces.js";

/** The first lights of a new show: offered, in the title bar. */
export function offerStarters() {
  if (((state.snap && state.snap.presets) || []).length) return;
  hintBar("starters", "Want a dozen looks for these lights?", [{ label: "Show me", primary: true, run: openStarters }], { detail: "Keep the ones you like." });
}

export async function openStarters() {
  const got = await run("starter_looks", {}, { silentError: true });
  const looks = (got && got.looks) || [];
  if (!looks.length) { toast("Add some lights first: the starter looks are worked out for the lights you have", "bad", 5000); return; }
  const again = looks.some((x) => x.kept);
  // (some kept before: those are ticked, to make them anew for the rig as it is)
  const keep = new Set(looks.filter((x) => !again || x.kept).map((x) => x.key));
  const buttons = h("input", { type: "checkbox", checked: true });
  const cues = h("input", { type: "checkbox" });
  const go = h("button.btn.primary", { type: "button" });
  const all = h("button.btn.ghost", { type: "button" });
  const cards = looks.map((x) => {
    const el = h("button.room-card.starter", { type: "button", dataset: { starter: x.key } }, rigThumb({ starter: x.key }),
      h("span.room-card-text", h("b", x.name, x.kept ? h("i", "saved") : null), h("small", x.about)), h("span.starter-tick", { "aria-hidden": "true" }));
    el.addEventListener("click", () => { if (keep.has(x.key)) keep.delete(x.key); else keep.add(x.key); draw(); });
    let stop = null;
    const on = () => { off(); stop = playThumb(el.querySelector("canvas"), { starter: x.key }); };
    const off = () => { if (stop) stop(); stop = null; };
    for (const ev of ["pointerenter", "focus"]) el.addEventListener(ev, on);
    for (const ev of ["pointerleave", "blur"]) el.addEventListener(ev, off);
    return el;
  });
  const draw = () => {
    for (const el of cards) el.setAttribute("aria-pressed", keep.has(el.dataset.starter));
    go.textContent = keep.size ? `Keep ${keep.size === looks.length ? `all ${keep.size}` : keep.size}` : "Keep";
    go.disabled = !keep.size;
    all.textContent = keep.size === looks.length ? "None" : "All";
  };
  all.addEventListener("click", () => { const every = keep.size === looks.length; keep.clear(); if (!every) looks.forEach((x) => keep.add(x.key)); draw(); });
  let close = null;
  go.addEventListener("click", async () => {
    go.disabled = true;
    const r = await run("starter_keep", { keys: looks.map((x) => x.key).filter((k) => keep.has(k)), buttons: buttons.checked, cues: cues.checked });
    if (!r.ok) { draw(); return; }
    close();
    toast(`${r.summary}. They are on Program, Saved.`, "ok", 6000);
    if (r.page) { usePage("play"); setPage(r.page); }
  });
  draw();
  close = modal({
    title: "Starter looks for your lights", wide: true,
    body: h("div.rooms", h("p.muted", again ? "The ticked ones are made again for the room and the lights as they are now. Rest the pointer on one to see it move."
      : "Made for the lights and the room you have. Rest the pointer on one to see it move; untick the ones you don't want."), h("div.room-cards.starters", ...cards)),
    foot: [h("label.starter-btns", buttons, h("span", "A button each, on a page called Looks")),
      h("label.starter-btns", { title: "In the order of the night, in the first empty cue list: GO plays them one after another" }, cues, h("span", "A cue each")), h("span.grow"), all, go],
  });
}
