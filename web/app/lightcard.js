// The light you clicked in the 3D: a small card with its name, address and
// level, and the three keys you want while looking at it - Full, Out and
// Locate.  Several selected: the same keys for all of them, and Arrange -
// where they hang, in a line, evenly spaced or mirrored.
import { state, on, patch } from "./store.js";
import { run, select } from "./actions.js";
import { $, h, menu, pressNow } from "./ui.js";
import { typeIcon } from "./fixtures.js";

const addr = (hd) => `${hd.universe}.${String(hd.address).padStart(3, "0")}`;
const keyOf = (heads) => heads.map((x) => [x.head_no, x.name, x.model, x.universe, x.address].join()).join("|");

const isLight = (x) => !["sfx", "laser"].includes((x.body || {}).class);

/** Where the picked lights are: each line one move, Undo takes it back. */
function arrangeMenu(anchor, heads) {
  const go = (action, axis) => () => run(action, { heads, axis }, { toast: true });
  const three = heads.length < 3;
  menu(anchor, [
    { label: "In a row across the stage", hint: "same distance from the front", run: go("align", "z") },
    { label: "In a row front to back", hint: "same left-right place", run: go("align", "x") },
    { label: "All at the same height", run: go("align", "y") },
    "-",
    { label: "Space evenly left to right", hint: "between the outermost two", disabled: three, run: go("distribute", "x") },
    { label: "Space evenly front to back", disabled: three, run: go("distribute", "z") },
    { label: "Space evenly in height", disabled: three, run: go("distribute", "y") },
    "-",
    { label: "Flip left ↔ right", hint: "about their own middle", run: go("mirror", "x") },
    { label: "Flip front ↔ back", run: go("mirror", "z") },
  ]);
}

let drawn = "";
let swatch = null, level = null, bar = null;

const lit = () => {
  const set = new Set((state.snap && state.snap.selected) || []);
  return patch().filter((x) => set.has(x.head_no));
};

/** The level and the colour, as the 3D shows them (often: only what changed). */
function paintLevel(heads = lit()) {
  if (!level || !heads.length) return;
  // (a hazer or a laser among them has no level of its own to show; a light
  // that is out is simply not in the looks)
  const lights = heads.filter(isLight);
  const rows = lights.map((x) => (state.looks || {})[x.head_no]);
  const pct = rows.map((r) => Math.round(((r && r.a) || 0) * 100));
  const lo = lights.length ? Math.min(...pct) : 0, hi = lights.length ? Math.max(...pct) : 0;
  const text = !lights.length ? "no level" : lo === hi ? `${lo}%` : `${lo} - ${hi}%`;
  if (level.textContent !== text) level.textContent = text;
  bar.style.width = `${hi}%`;
  const first = rows.find((r) => r && r.a > 0);
  swatch.style.background = first && first.hex ? first.hex : "";
}

function draw() {
  const box = $("#light-card");
  if (!box) return;
  const heads = lit();
  const cells = heads.length === 1 && state.cells && state.cells.length ? [...state.cells] : [];
  const sig = keyOf(heads) + "/" + cells.join();
  if (sig === drawn) { paintLevel(heads); return; }
  drawn = sig;
  box.hidden = !heads.length;
  if (!heads.length) { box.replaceChildren(); level = null; return; }
  const one = heads.length === 1 ? heads[0] : null;
  box.classList.toggle("many", !one);
  swatch = h("i.lc-dot", { "aria-hidden": "true" });
  level = h("b.lc-level", "0%");
  bar = h("i");
  const key = (label, title, fn) => pressNow(h("button.btn", { type: "button", title, disabled: !heads.some(isLight) }, label), fn);
  const where = one ? `${addr(one)} · ${(one.body && one.body.label) || one.model || one.kind}` : `Lights ${heads.slice(0, 8).map((x) => x.head_no).join(", ")}${heads.length > 8 ? "…" : ""}`;
  box.replaceChildren(
    h("div.lc-head", one ? typeIcon(one.body, one.head_no) : null,
      h("div.lc-name", h("b", one ? one.name || one.model : `${heads.length} lights`),
        h("span", { title: one ? `Light ${one.head_no}, universe and address ${addr(one)}` : "" }, one ? `#${one.head_no} · ${where}` : where)),
      h("button.icon-x", { type: "button", "aria-label": "Let go of the selection", title: "Let go of the selection", onclick: () => select([]) }, "×")),
    cells.length ? h("p.lc-cells", `Head${cells.length > 1 ? "s" : ""} ${cells.join(", ")} picked: colour goes to ${cells.length > 1 ? "them" : "it"} only. Click it again for the whole light.`) : null,
    h("div.lc-row", swatch, h("span.lc-bar", { "aria-hidden": "true" }, bar), level),
    h("div.lc-keys",
      key("Full", "Level to 100%", () => run("set_intensity", { level: 100 })),
      key("Out", "Level to 0%", () => run("set_intensity", { level: 0 })),
      key("Locate", "Open white at full, so you can see which one it is", () => run("locate"))),
    one ? null : h("button.btn.lc-arr", { type: "button", "aria-haspopup": "menu", title: "In a line, evenly spaced or mirrored, in the room", onclick: (e) => arrangeMenu(e.currentTarget, heads.map((x) => x.head_no)) }, "Arrange ▾"));
  paintLevel(heads);
}

export function initLightCard() {
  on("snapshot", draw);
  on("selection", draw);
  on("cells", () => setTimeout(draw));
  on("looks", () => paintLevel());
  draw();
}
