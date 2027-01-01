// Colour tab -> Match colours…: LEDs differ between brands, so the same
// "red" looks orange on one and pink on another.  Put a reference light and
// this model side by side on the same colour, then take each emitter down
// until they match.  Saved with the fixture: every light of this model (and
// mode) comes out matched, in cues, effects and buttons alike.
import { act } from "../core/api.js";
import { run } from "../core/actions.js";
import { on, patch, selectionHeads } from "../core/store.js";
import { h, modal, toast, throttle } from "../core/ui.js";
import { lightPic } from "../lights/lightpics.js";

const LABEL = { red: "Red", green: "Green", blue: "Blue", white: "White", amber: "Amber", uv: "UV", lime: "Lime", cyan: "Cyan", magenta: "Magenta", yellow: "Yellow" };
const TESTS = [["#ffffff", "White"], ["#ff0000", "Red"], ["#ff8000", "Orange"], ["#00ff00", "Green"], ["#0000ff", "Blue"], ["#ff00ff", "Magenta"], ["#00ffff", "Cyan"]];

// the colour a slider takes down, at its full and at its least
const SHOWS = { red: "#ff2020", green: "#1fe04a", blue: "#2f5bff", white: "#ffffff", amber: "#ffb020", uv: "#7a3cff", lime: "#b8ff30", cyan: "#20e6ff", magenta: "#ff30d8", yellow: "#ffe020" };

export async function openColourMatch() {
  const sel = selectionHeads();
  if (!sel.length) { toast("Select a light of the model to match"); return; }
  const first = sel[0];
  const r = await act("colour_cal_get", { head: first.head_no });
  if (!r.ok) { toast(r.error || "Can't match this light", "bad"); return; }
  if (!r.emitters.length) { toast("This light has no colour emitters to match", "bad"); return; }
  const cal = { ...r.cal };
  const alike = (x) => x.manufacturer === first.manufacturer && x.model === first.model && x.mode === first.mode;
  const all = patch().filter(alike).length;
  // one throttle per colour: a shared one dropped Red's last value when
  // Green was moved straight after
  const senders = {};
  const send = (role, v) => {
    if (!senders[role]) senders[role] = throttle((x) => run("colour_cal", { head: first.head_no, [role]: x }, { silentError: true }), 120);
    senders[role](v);
  };
  const rows = r.emitters.map((role) => {
    const out = h("output", `${cal[role]}%`);
    const s = h("input", { type: "range", min: 40, max: 100, step: 1, value: cal[role] });
    s.style.setProperty("--c", SHOWS[role] || SHOWS.white);
    s.addEventListener("input", () => { cal[role] = +s.value; out.textContent = `${s.value}%`; send(role, +s.value); });
    return h("label.cm-row", h("span", LABEL[role] || role), s, out);
  });
  const lit = h("div.cm-shows");
  const tests = h("div.cm-tests", { role: "group", "aria-label": "The colour both show" }, ...TESTS.map(([hex, name]) =>
    h("button", { type: "button", title: `Every selected light on ${name.toLowerCase()}`, onclick: (e) => {
      run("set_colour", { hex });
      for (const b of tests.children) b.classList.toggle("on", b === e.currentTarget);
    } }, h("i", { style: { background: hex } }), name)));
  // (one light of each other model that makes colours: picked here, it is selected too)
  const besides = () => {
    const seen = new Set(), list = patch().filter((x) => !alike(x) && (x.map || []).some((k) => /^(red|green|blue|cyan|magenta|yellow|wheel)/.test(k)) && !seen.has(x.model) && seen.add(x.model));
    const el = h("select.select", h("option", { value: "" }, list.length ? "Pick a light…" : "No other brand in this show"), ...list.map((x) => h("option", { value: x.head_no }, `${x.head_no}  ${x.model}`)));
    el.addEventListener("change", () => { if (el.value) run("select_heads", { heads: [...selectionHeads().map((x) => x.head_no), +el.value] }); });
    return el;
  };
  // the light being matched, and what stands beside it: another model in the selection
  let was = "";
  const pics = () => {
    const now = selectionHeads(), key = JSON.stringify([now.map((x) => x.head_no), all]);
    if (key === was) return;
    was = key;
    const other = now.find((x) => !alike(x));
    lit.replaceChildren(h("div", lightPic(first), h("b", first.model), h("small", `Changes all ${all} of them in this show`)),
      h("span.cm-to", "to match"),
      other ? h("div", lightPic(other), h("b", other.model), h("small", `Light ${other.head_no}, stays as it is`))
        : h("div.none", h("label.field", h("span", "The light beside it, of another brand"), besides())));
  };
  // mixed colours (orange, purple, pink, warm white) came out yellowish or
  // pale on LEDs: the screen's colours are gamma-coded, an LED's light isn't
  const screenBox = h("input", { type: "checkbox", checked: !!r.screen,
    onchange: () => run("colour_cal", { head: first.head_no, screen: screenBox.checked }, { toast: true }) });
  const body = h("div.colour-match", lit,
    h("ol.cm-steps",
      h("li", h("h3", "Show the same colour on both"), h("p", "Point them at the same white wall, side by side. Start with white."), tests),
      h("li", h("h3", "Take down what is too strong"), h("p", "Looks pink next to the other? Take the red down a little. Then try the other colours."), h("div", ...rows)),
      h("li", h("h3", "Orange, purple and pink look pale?"), h("label.check", screenBox, h("span", "Mix colours the way the screen shows them")))),
    h("p.muted", "Every cue, effect and button comes out matched on the real lights. The 3D view keeps showing the colour you ask for."));
  pics();
  const off = on("snapshot", pics);
  const close = modal({
    title: "Match colours", body, onClose: off,
    foot: [h("button.btn.ghost", { onclick: async () => {
      await run("colour_cal", { head: first.head_no, reset: true }, { toast: true });
      close();
    } }, "Back to as it comes"), h("span.grow"), h("button.btn.primary", { onclick: () => close() }, "Done")],
  });
}
