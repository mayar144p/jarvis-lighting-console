// Ask the lights: over RDM each one says what it is, where it is addressed
// and in which mode.  Lined up against the show: for a light of the show that
// isn't here the one that is ("your #5 wash: use the SlimPAR at 1.033") takes
// its place - its number, groups, cues and songs stay, its type and address
// change (one Undo each) - and an address is set from here.
import { h, modal, promptBox, toast } from "../core/ui.js";
import { post } from "../core/api.js";
import { run } from "../core/actions.js";
import { state } from "../core/store.js";
import { pairUp } from "../room/rigmatch.js";
import { icon } from "../core/icons.js";
import { askingLights, foundRow } from "./lightwin.js";
import { shortName } from "./fixtures.js";

export async function openCheckin() {
  const body = h("div.rdm");
  const again = h("button.btn", { type: "button", hidden: true, onclick: () => ask() }, "Ask again");
  const close = modal({ title: "Ask the lights", wide: true, body, foot: [again, h("span.grow"), h("button.btn.primary", { type: "button", onclick: () => close() }, "Done")] });
  const addr = (x) => `${x.universe}.${String(x.address).padStart(3, "0")}`;
  async function ask() {
    again.hidden = true;
    body.replaceChildren(askingLights("Asking the lights what they are"));
    const d = await post("/api/console/rdm", {}).catch((e) => ({ error: e.message }));
    if (!body.isConnected) return;
    again.hidden = false;
    draw(d.result || {}, d.error || (d.result || {}).error || "");
  }
  async function setAddress(dev) {
    const v = await promptBox(`Which address for the ${dev.name}?`, "", dev.address ? String(dev.address) : "", { ok: "Send it", unit: `on universe ${dev.universe}`, min: 1, max: 512, pic: "patch", note: "The light itself changes: its display shows the new address." });
    if (v === null) return;
    const res = await post("/api/console/rdm", { set_address: { uid: dev.uid, universe: dev.universe, address: Math.round(v) } }).catch((e) => ({ error: e.message }));
    const bad = res.error || (res.result || {}).error;
    toast(bad || `The light is now at ${dev.universe}.${String(Math.round(v)).padStart(3, "0")}`, bad ? "bad" : "ok");
    if (!bad) ask();
  }
  function draw(r, bad) {
    const devs = r.devices || [], patch = (state.snap && state.snap.patch) || [], byNo = new Map(patch.map((x) => [x.head_no, x]));
    if (!devs.length) {
      body.replaceChildren(h("div.empty-note", icon("cable"), h("b", bad ? "The lights couldn't be asked" : "No light answered"),
        h("p", bad || `It needs a node with RDM switched on, and lights that support it${r.tried && r.tried !== "255.255.255.255" ? ` (asked ${r.tried})` : ""}. Many smaller lights don't: they work all the same.`),
        h("p", "By hand: a light's ⋯ menu → Address, type and channels → Change type… makes it the venue's model. Its cues and songs carry over."),
        h("div.row-btns", h("button.btn", { type: "button", onclick: () => import("./fixtures.js").then((m) => m.scanRig()) }, "Find nodes"))));
      return;
    }
    const ok = devs.filter((x) => x.status === "ok"), differ = devs.filter((x) => x.status === "different"), found = devs.filter((x) => x.status === "new");
    const silent = (r.silent || []).map((s) => ({ ...s, ...(byNo.get(s.head) || {}), head: s.head }));
    const pairs = pairUp(silent, found), paired = new Set(pairs.map((p) => p.dev.uid));
    const loose = found.filter((x) => !paired.has(x.uid)), alone = silent.filter((s) => !pairs.some((p) => p.head.head === s.head));
    // (many lights are called after their number: it isn't said twice)
    const called = (no, x) => { const hd = byNo.get(no) || x || {}, nm = shortName({ ...hd, head_no: no }); return nm && nm !== `Light ${no}` ? `Light ${no} · ${nm}` : `Light ${no}`; };
    const use = (s, dev) => run("stand_in", { head: s.head, query: dev.name, universe: dev.universe, address: dev.address }, { toast: true });
    const move = (dev) => (dev.uid ? h("button.btn.small.ghost", { type: "button", title: "Give the light itself another address", onclick: () => setAddress(dev) }, "Set address…") : null);
    const says = (x) => [addr(x), x.footprint ? `${x.footprint} channels` : "", x.mode].filter(Boolean).join(" · ");
    const choose = (s) => {
      const pick = h("select.select.small", { "aria-label": "Another light found here" }, h("option", { value: "" }, "Another one…"), ...found.map((x, i) => h("option", { value: i }, `${x.name} at ${addr(x)}`)));
      pick.addEventListener("change", () => { if (pick.value !== "") use(s, found[+pick.value]); });
      return pick;
    };
    const part = (title, rows) => (rows.length ? [h("h3", title, h("small", rows.length)), h("ul", ...rows)] : []);
    const tile = (n, words, mark) => h("div." + mark, h("b", String(n)), h("small", words));
    body.replaceChildren(
      h("div.rdm-sum", tile(`${ok.length} of ${patch.length}`, "of the show's lights are here", ok.length === patch.length ? "good" : "some"), tile(silent.length + differ.length, "not here, or not the same", silent.length + differ.length ? "bad" : "none"), tile(found.length, "here, not in the show", found.length ? "some" : "none")),
      ...part("Lights to swap in", pairs.map(({ head: s, dev }) => foundRow("different", byNo.get(s.head), called(s.head, s),
        `Isn't here. ${dev.name} at ${addr(dev)} is the same kind of light.`, h("button.btn.small.primary", { type: "button", onclick: () => use(s, dev) }, "Use it"), found.length > 1 ? choose(s) : null))),
      ...part("Here, but a different light", differ.map((x) => foundRow("different", byNo.get(x.head), byNo.has(x.head) ? called(x.head) : x.name, [`${x.name} is at ${addr(x)}.`, x.note],
        h("button.btn.small.primary", { type: "button", onclick: () => use({ head: x.head }, x) }, "Change it to this light"), move(x)))),
      ...part("In the show, no answer", alone.map((s) => foundRow("silent", byNo.get(s.head), called(s.head, s),
        "None of its kind found. It may have no RDM, be off, or be at another address.", found.length ? choose(s) : null,
        h("button.btn.small.ghost", { type: "button", title: "Nothing that plays lights it", onclick: () => run("park", { heads: [s.head], mode: "dark" }, { toast: true }) }, "Park it dark")))),
      ...part("Here, but not in the show", loose.map((x) => foundRow("new", null, x.name, says(x),
        h("button.btn.small.primary", { type: "button", onclick: () => run("add_heads", { query: x.name, universe: x.universe, address: x.address }, { toast: true }) }, "Add it"), move(x)))),
      ...part("As the show expects", ok.map((x) => foundRow("ok", byNo.get(x.head), byNo.has(x.head) ? called(x.head) : x.name, says(x), move(x)))));
  }
  await ask();
}
