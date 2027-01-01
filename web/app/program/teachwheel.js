// Teach the wheel: a light whose file doesn't list its colour wheel (or
// gobo / prism) positions.  Step through it on the real light, and at each
// colour give it a name (and a swatch); saved with the fixture, so every
// light of that model gets real named buttons instead of guesses.
import { act } from "../core/api.js";
import { run } from "../core/actions.js";
import { selectionHeads } from "../core/store.js";
import { h, modal, toast, throttle } from "../core/ui.js";
import { lightFace, notLive } from "../lights/lightwin.js";

const WHAT = { wheel: "colour wheel", wheel2: "colour wheel 2", gobo: "gobo wheel", gobo2: "gobo wheel 2", prism: "prism" };
const SWATCH = ["#ffffff", "#ff0000", "#ff7f00", "#ffd000", "#00c000", "#00d0d0", "#0040ff", "#8000ff", "#ff00c0", "#ffb070", "#b0d0ff"];

export function openTeachWheel(role = "wheel", onDone = null) {
  const sel = selectionHeads().filter((x) => (x.map || []).includes(role));
  if (!sel.length) { toast(`Select a light with a ${WHAT[role] || role}`); return; }
  const first = sel[0];
  const same = sel.filter((x) => x.model === first.model && x.mode === first.mode).map((x) => x.head_no);
  let value = 0;
  const found = [];
  const push = throttle((v) => run("set_attribute", { attribute: role, value: v, heads: same }, { silentError: true }), 80);
  const colours = role.startsWith("wheel");
  const out = h("output.tw-val", "0");
  // the wheel itself: what has been named sits round it where it was found,
  // and it turns so that what the light shows now is at the top
  const disc = h("div.tw-disc"), marks = h("div.tw-marks");
  const slider = h("input", { type: "range", min: 0, max: 255, value: 0, "aria-label": "Where the wheel is, 0 to 255" });
  const setV = (v) => { value = Math.max(0, Math.min(255, Math.round(v))); slider.value = value; out.textContent = value; disc.style.transform = `rotate(${-value / 256 * 360}deg)`; push(value); };
  slider.addEventListener("input", () => setV(+slider.value));
  const step = (d, label) => h("button.btn", { type: "button", onclick: () => setV(value + d) }, label);
  const name = h("input", { type: "text", placeholder: colours ? "Its colour, e.g. Red" : "What it is, e.g. Stars", "aria-label": "Name of this position" });
  let hex = "";
  const sw = colours ? h("div.tw-colours", ...SWATCH.map((c) => {
    const b = h("button.swatch-mini", { style: { background: c }, title: c, onclick: () => { hex = c; for (const x of sw.children) x.classList.toggle("on", x === b); } });
    return b;
  })) : null;
  const list = h("div.tw-list");
  const draw = () => {
    found.sort((a, b) => a.value - b.value);
    disc.replaceChildren(...found.map((f) => { const i = h("i", { style: { background: f.hex || "" } }); i.style.setProperty("--at", `${f.value / 256 * 360}deg`); return i; }));
    marks.replaceChildren(...found.map((f) => h("button", { type: "button", title: `${f.name}: go there`, "aria-label": `Go to ${f.name}`, style: { left: `${f.value / 2.55}%`, background: f.hex || "" }, onclick: () => setV(f.value) })));
    list.replaceChildren(...(found.length ? found.map((f, i) => h("div.tw-row",
      h("i", { style: { background: f.hex || "" } }), h("b", f.name), h("small", `at ${f.value}`),
      h("button.btn.small.ghost", { type: "button", onclick: () => setV(f.value) }, "Show"),
      h("button.icon-x", { type: "button", title: "Take it off the list", "aria-label": `Take ${f.name} off the list`, onclick: () => { found.splice(i, 1); draw(); } }, "×")))
      : [h("p.muted", "Nothing named yet.")]));
  };
  const add = () => {
    const n = name.value.trim();
    if (!n) { toast("Give it a name"); name.focus(); return; }
    const at = found.findIndex((f) => f.value === value);
    const row = { name: n, value, ...(hex ? { hex } : {}) };
    if (at >= 0) found[at] = row; else found.push(row);
    name.value = "";
    hex = "";
    if (sw) for (const x of sw.children) x.classList.remove("on");
    draw();
    setV(value + 8);                           // on towards the next one
  };
  name.addEventListener("keydown", (e) => { if (e.key === "Enter") add(); });
  const body = h("div.lw",
    h("aside", lightFace(first, same.length > 1 ? `${same.length} of them follow along` : ""), h("h3", "Named so far"), list),
    h("div.lw-main", notLive(),
      h("p.lw-q", `Turn the wheel until the real light shows the next ${colours ? "colour" : "picture"}, name it, and add it.`),
      h("div.tw-turn", h("div.tw-wheel", disc, out), h("div.tw-move", h("div.tw-track", marks, slider),
        h("div.tw-steps", step(-8, "−8"), step(-1, "−1"), step(1, "+1"), step(8, "+8")))),
      h("div.tw-name", name, h("button.btn.primary", { type: "button", onclick: add }, "Add it")), sw,
      h("p.muted.small", `The file of the ${first.model} (${first.mode}) doesn't say where these are. Saved for every light of this model.`)));
  draw();
  const close = modal({
    title: `Teach the ${WHAT[role] || role}`, body, wide: true,
    foot: [h("button.btn.ghost", { onclick: async () => {
      await run("teach_slots", { head: first.head_no, role, clear: true }, { toast: true });
      close(); onDone && onDone();
    } }, "Forget what it was taught"), h("span.grow"),
    h("button.btn", { onclick: () => close() }, "Cancel"),
    h("button.btn.primary", { onclick: async () => {
      const r = await act("teach_slots", { head: first.head_no, role, slots: found });
      if (!r.ok) { toast(r.error || "Couldn't save", "bad"); return; }
      toast(r.summary, "ok");
      close(); onDone && onDone();
    } }, "Save")],
  });
  setV(0);
}
