// Venue check-in: the show was made for one rig, the venue has its own.
// Ask the lights (RDM), line them up against the show, and for each light
// of the show that isn't here offer the one that is ("your #5 wash: use the
// SlimPAR at 1.033") - it takes the light's place: its number, groups, cues
// and songs stay, its type and address change (one Ctrl+Z each).
import { h, modal, toast } from "./ui.js";
import { post } from "./api.js";
import { run } from "./actions.js";
import { state } from "./store.js";
import { pairUp } from "./rigmatch.js";
import { icon } from "./icons.js";
import { askingLights, foundRow } from "./lightwin.js";
import { shortName } from "./fixtures.js";

export async function openCheckin() {
  const body = h("div.rdm", askingLights("Asking the lights here what they are"));
  const done = h("button.btn.primary", { type: "button", hidden: true, onclick: () => close() }, "Done");
  const close = modal({ title: "Venue check-in", wide: true, body, foot: [h("span.grow"), done] });
  const d = await post("/api/console/rdm", {}).catch((e) => ({ error: e.message }));
  const r = d.result || {};
  const patch = (state.snap && state.snap.patch) || [];
  const byNo = new Map(patch.map((x) => [x.head_no, x]));
  if (d.error || !r.ok || !(r.devices || []).length) {
    body.replaceChildren(h("div.empty-note", icon("cable"), h("b", d.error || r.error ? "The lights here couldn't be asked" : "No light answered"),
      h("p", d.error || r.error || "Check-in needs a node with RDM switched on, and lights that support it."),
      h("p", "By hand: a light's ⋯ menu → Address, type and channels → Change type… makes it the venue's model. Its cues and songs carry over."),
      h("div.row-btns",
        h("button.btn", { onclick: () => { close(); openCheckin(); } }, "Ask again"),
        h("button.btn", { onclick: () => import("./fixtures.js").then((m) => m.openDmxMap()) }, "DMX map…"),
        h("button.btn", { onclick: () => import("./fixtures.js").then((m) => m.scanRig()) }, "Find nodes"),
        h("button.btn", { onclick: () => { close(); import("./addlights.js").then((m) => m.openAddDialog()); } }, "Add lights…"))));
    return;
  }
  const devs = r.devices || [];
  const ok = devs.filter((x) => x.status === "ok");
  const differ = devs.filter((x) => x.status === "different");
  const found = devs.filter((x) => x.status === "new");
  const silent = (r.silent || []).map((s) => ({ ...s, ...(byNo.get(s.head) || {}), head: s.head }));
  const pairs = pairUp(silent, found);
  const paired = new Set(pairs.map((p) => p.dev.uid));
  const loose = found.filter((x) => !paired.has(x.uid));
  const alone = silent.filter((s) => !pairs.some((p) => p.head.head === s.head));
  // (many lights are called after their number: it isn't said twice)
  const called = (no, x) => { const hd = byNo.get(no) || x || {}, nm = shortName({ ...hd, head_no: no }); return nm && nm !== `Light ${no}` ? `Light ${no} · ${nm}` : `Light ${no}`; };
  const addr = (x) => `${x.universe}.${String(x.address).padStart(3, "0")}`;
  const use = (s, dev) => run("stand_in", { head: s.head, query: dev.name, universe: dev.universe, address: dev.address }, { toast: true });
  const choose = (s) => {
    const pick = h("select.select.small", h("option", { value: "" }, "…another light found here"),
      ...found.map((x, i) => h("option", { value: i }, `${x.name} at ${addr(x)}`)));
    pick.addEventListener("change", () => { if (pick.value !== "") use(s, found[+pick.value]); });
    return pick;
  };
  const part = (title, rows) => (rows.length ? [h("h3", title, h("small", rows.length)), h("ul", ...rows)] : []);
  done.hidden = false;
  body.replaceChildren(
    h("div.recap-nums", ...[[`${ok.length} of ${patch.length}`, "of the show's lights are here"], [found.length, "other lights here"], [silent.length, "of the show's not heard"]].map(([n, l]) => h("div", h("b", String(n)), h("small", l)))),
    ...part("Lights to swap in", pairs.map(({ head: s, dev }) => foundRow("different", byNo.get(s.head), called(s.head, s),
      `Isn't here. ${dev.name} at ${addr(dev)} is the same kind of light.`, h("button.btn.small.primary", { onclick: () => use(s, dev) }, "Use it"), choose(s)))),
    ...part("Here, but a different light", differ.map((x) => foundRow("different", byNo.get(x.head), byNo.has(x.head) ? called(x.head) : x.name, [`${x.name} is at ${addr(x)}.`, x.note],
      h("button.btn.small.primary", { onclick: () => use({ head: x.head }, x) }, "Change it to this light")))),
    ...part("The show's lights not heard here", alone.map((s) => foundRow("silent", byNo.get(s.head), called(s.head, s),
      "No answer, and none of its kind found. It may have no RDM, be off, or be at another address.", found.length ? choose(s) : null,
      h("button.btn.small.ghost", { onclick: () => run("park", { heads: [s.head], mode: "dark" }, { toast: true }) }, "Park it dark")))),
    ...part("Other lights here", loose.map((x) => foundRow("new", null, x.name, `${addr(x)}${x.footprint ? ` · ${x.footprint} channels` : ""}`,
      h("button.btn.small", { onclick: () => run("add_heads", { query: x.name, universe: x.universe, address: x.address }, { toast: true }) }, "Add it")))),
    h("div.row-btns",
      h("button.btn", { onclick: () => { close(); import("./showcheck.js").then((m) => m.openShowCheck()); } }, "Open the checklist"),
      h("span.muted.small", "A light swapped in keeps the number, groups, cues and songs. Undo takes each back.")));
  if (!pairs.length && !differ.length && !alone.length && !loose.length) toast("Every light here is as the show expects", "ok");
}
