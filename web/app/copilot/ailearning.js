// What the AI has learned about you (app/ai/ailearn.py), with your say over every
// bit of it: what you told it (in every show, or only in this one), what it
// noticed (waiting for your yes), habits worked out from your changes to its
// shows, the examples you kept and what you undid.  Learning can be switched off.
import { state } from "../core/store.js";
import { post } from "../core/api.js";
import { h, menu, modal, toast, confirmBox } from "../core/ui.js";

const call = (body) => post("/api/console/assistant", { learning: true, ...body });
// a start for an empty list: tapped, it is in the box to change
const STARTS = ["Warm white for speeches", "Never strobe the audience", "Keep the bar low and calm"];

export async function openLearning() {
  let d = await call({}).catch((e) => ({ error: e.message }));
  if (d.error) { toast(d.error, "bad"); return; }
  let editing = "";                                       // the note whose words are being changed
  const act = async (b) => {
    const r = await call(b).catch((e) => ({ error: e.message }));
    if (r.error) { toast(r.error, "bad"); return null; }
    d = r; draw();
    return r;
  };
  const btn = (label, title, b, cls = "") => h("button.btn.small" + cls, { type: "button", title, onclick: () => act(b) }, label);
  const row = (text, sub, ...buttons) => h("div.ai-learn-row", h("div.grow", h("b", text), sub ? h("small", sub) : null), ...buttons);
  // a kind of thing it knows; one with nothing in it isn't shown
  const part = (title, hint, rows) => (rows.length ? h("section.ai-learn-sec", h("h4", title), hint ? h("p", hint) : null, h("div.ai-learn-list", ...rows)) : null);
  const forget = async (n) => { if (await act({ op: "drop", id: n.id })) toast(`Forgotten: ${n.text}`, "", 6000, { label: "Undo", run: () => act({ op: "put_back", note: n }) }); };

  // ---- one thing it was told
  function note(n) {
    if (editing === n.id) {
      const box = h("input.input.grow", { type: "text", maxlength: 200, value: n.text, "aria-label": "The words of this note", onkeydown: (e) => { if (e.key === "Escape") { e.stopPropagation(); e.preventDefault(); editing = ""; draw(); } } });
      const f = h("form.ai-learn-row.editing", { onsubmit: (e) => { e.preventDefault(); const t = box.value.trim(); editing = ""; if (t && t !== n.text) act({ op: "change", id: n.id, text: t }); else draw(); } },
        box, h("button.btn.small.primary", { type: "submit" }, "Save"), h("button.btn.small", { type: "button", onclick: () => { editing = ""; draw(); } }, "Cancel"));
      requestAnimationFrame(() => { box.focus(); box.select(); });
      return f;
    }
    const other = n.show && n.show !== d.show, like = n.like && d.notes.find((x) => x.id === n.like);
    const change = () => { editing = n.id; draw(); };
    const r = h("div.ai-learn-row", h("button.ai-learn-words.grow", { type: "button", title: "Change the words", onclick: change }, h("b", n.text), other || n.source !== "you" ? h("small", [other ? `Only in “${n.show}”` : "", n.source !== "you" ? "It noticed this, you said yes" : ""].filter(Boolean).join(" · ")) : null),
      h("button.btn.small", { type: "button", title: "Take this away", onclick: () => forget(n) }, "Forget"),
      h("button.btn.small.ghost", { type: "button", "aria-label": `More for “${n.text}”`, title: "Change the words, or where it counts", onclick: (e) => menu(e.currentTarget, [
        { icon: "pen", label: "Change the words…", run: change }, "-",
        n.show ? { icon: "both", label: "In every show", hint: "not only in that one", run: () => act({ op: "change", id: n.id, here: false }) } : null,
        n.show && !other ? null : { icon: "folder", label: "Only in this show", hint: d.show ? `“${d.show}”` : "save the show first", disabled: !d.show, run: () => act({ op: "change", id: n.id, here: true }) },
      ].filter(Boolean)) }, "⋯"));
    if (!like) return r;
    return h("div.ai-learn-two", r, h("div.ai-learn-like", h("span.grow", "You also told it “", like.text, "”. Which counts?"), btn("Only the new one", `Forget “${like.text}”`, { op: "only_new", id: n.id }), btn("Both", "They are about different things", { op: "both", id: n.id })));
  }

  // ---- telling it something
  const text = h("input.input.grow", { type: "text", maxlength: 200, placeholder: "Warm white for speeches", "aria-label": "Tell it how you like things", oninput: () => { add.disabled = !text.value.trim(); } });
  const add = h("button.btn.primary", { type: "submit", disabled: true }, "Remember");
  const here = h("select.select", { "aria-label": "Where it counts", title: "Where it counts" });
  const tell = h("form.ai-learn-tell", { onsubmit: async (e) => {
    e.preventDefault();
    const t = text.value.trim();
    if (!t) return;
    const r = await act({ op: "add", text: t, here: here.value === "here" });
    if (!r) return;
    text.value = ""; add.disabled = true; text.focus();
    const s = r.said || {};
    if (s.was) toast(`This takes the place of “${s.replaces}”`, "", 7000, { label: "Keep both", run: () => act({ op: "put_back", note: s.was }) });
    else if (s.status === "already") toast("It already knows that");
  } }, h("label", "Tell it how you like things"), h("div.ai-learn-box", text, here, add), h("p", (state.status || {}).llm_configured
    ? "It keeps to this in the chat, in the shows it designs, and when it runs the lights."
    : "There is no AI set up yet. Once there is, it keeps to what you tell it here."));
  const list = h("div.ai-learn-all");
  const on = h("input", { type: "checkbox", onchange: () => act({ op: "pause", on: !on.checked }) });

  function draw() {
    on.checked = !d.paused;
    const was = here.value;
    here.replaceChildren(h("option", { value: "all" }, "In every show"), h("option", { value: "here", disabled: !d.show }, d.show ? "Only in this show" : "Only in this show (save it first)"));
    here.value = was === "here" && d.show ? "here" : "all";
    const notes = d.notes || [], mine = (f) => notes.filter(f).map(note);
    const parts = [
      part("It noticed this. Should it remember?", "", (d.pending || []).map((n) => row(n.text, [n.show ? `Only in “${n.show}”` : "", n.replaces ? `instead of: ${(notes.find((x) => x.id === n.replaces) || {}).text || "an older one"}` : ""].filter(Boolean).join(" · "),
        btn("Remember", "It counts from now on", { op: "keep", id: n.id }, ".primary"), btn("No", "Don't remember this", { op: "drop", id: n.id })))),
      part("In every show", "", mine((n) => !n.show)),
      part(d.show ? `Only in “${d.show}”` : "Only in this show", "", mine((n) => n.show && n.show === d.show)),
      part("In your other shows", "These don't count in the show that is open.", mine((n) => n.show && n.show !== d.show)),
      part("Your habits", "You changed the same thing in two or more of its shows, so it does it your way in new ones.",
        (d.habits || []).map((x) => row(x.text, `${x.shows.join(", ")}${(x.against || []).length ? `, but not in ${x.against.join(", ")}` : ""}`, btn("Forget", "Not a habit: don't do this in new shows", { op: "forget_habit", id: x.text })))),
      part("Changes you made to one show", "It asks you before it does these in another.", (d.one_off || []).slice(0, 12).map((x) => row(x.text, x.show))),
      part("Good examples", "It looks at these when you ask for something like them.", (d.examples || []).map((x) => row(`“${x.prompt}”`, (x.how || []).slice(0, 3).join(", "), btn("Forget", "Not a good example after all", { op: "unkeep", id: x.id })))),
      part("You took these back", "Asked for something like them, it does it differently.", (d.undone || []).map((x) => row(`“${x.prompt}”`, x.at || "", btn("Forget", "That had nothing to do with what the AI did", { op: "forget_undo", id: x.id })))),
    ].filter(Boolean);
    list.replaceChildren(...(parts.length ? parts : [h("div.ai-learn-none", h("p", "Nothing yet. It also learns from what you keep, change and take back. Start with one of these, in your own words:"),
      h("div.chips", ...STARTS.map((t) => h("button.chip", { type: "button", onclick: () => { text.value = t; add.disabled = false; text.focus(); text.select(); } }, t))))]));
    all.disabled = !(d.pending || []).length && !notes.length;
  }
  const all = h("button.btn.ghost.danger", { type: "button", onclick: async () => {
    if (await confirmBox("Forget everything it learned?", "What you told it and what it noticed go, for every show. The examples you kept and your shows stay.", { ok: "Forget everything", danger: true, pic: "spark", forever: "Undo can't bring this back." })) act({ op: "forget_all" });
  } }, "Forget everything…");
  draw();
  modal({
    title: "What the AI has learned",
    body: h("div.ai-learn", tell, list),
    foot: [h("label.check.grow", { title: "Off: it notices nothing new by itself. What is in the list still counts, and you can still tell it things here" }, on, " Learn from what I do"), all],
  });
}
