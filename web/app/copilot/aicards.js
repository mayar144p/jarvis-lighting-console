// One thing said in a Copilot chat, drawn: what was asked, or an answer with
// everything that goes with it.  The same whether it was said a second or a
// month ago (the items come from app/ai/aichats.py, which says what is in one).
//
// `on` is what the taps do, from copilot.js: say(text), chat(id), use(item, n),
// confirm(id, yes), take(item), saveLight(item, draft), learn(id, keep).
import { h, count, menu, plain, toast } from "../core/ui.js";
import { icon } from "../core/icons.js";
import { run } from "../core/actions.js";
import { post } from "../core/api.js";
import { state } from "../core/store.js";
import { guideCard, replyView } from "./guidecard.js";
import { lightPic } from "../lights/lightpics.js";
import { rigThumb, lookThumb, playThumb } from "../rig/rigthumb.js";

const cap = (t) => t.slice(0, 1).toUpperCase() + t.slice(1);
const btn = (label, run2, cls = "") => h("button.btn.small" + cls, { type: "button", onclick: run2 }, label);

// ------------------------------------------------- a designed show, drawn
/** The song's shape: a block per part, as long as it lasts, as high as its
 *  energy, in the colours the lights have in it. */
export function sectionBar(sections) {
  return h("div.auto-bar", ...sections.map((s) => {
    const cols = [...new Set((s.looks || []).filter((lk) => lk.intensity > 0).sort((x, y) => y.intensity - x.intensity).map((lk) => lk.colour).filter(Boolean))].slice(0, 3);
    return h("div.auto-part", { title: s.name, style: { flexGrow: String(Math.max(0.5, s.bars)) } },
      h("i", { style: { height: `${Math.round(18 + s.energy * 82)}%`, background: cols.length > 1 ? `linear-gradient(90deg, ${cols.join(", ")})` : cols[0] || "var(--text-3)" } }),
      h("span", s.name));
  }));
}

/** A part of a designed show as a picture of the rig. */
export function sectionPic(sec, groups, cls = "") {
  const by = new Map();
  for (const lk of sec.looks || []) for (const n of (groups[lk.group] || {}).heads || []) by.set(n, [n, (+lk.intensity || 0) / 100, lk.colour || "#ffffff"]);
  return lookThumb([...by.values()], cls);
}

function partsList(design, groups, changed) {
  return h("ol.auto-sections", ...design.sections.map((s) => h("li" + (changed.has(s.name) ? ".changed" : ""), sectionPic(s, groups),
    h("b", s.name), h("span.muted.small", ` ${count(s.bars, "bar")}`), changed.has(s.name) ? h("span.auto-changed", "changed") : null,
    h("ul", ...s.looks.map((lk) => h("li", h("i.dot" + (lk.colour ? "" : ".none"), lk.colour ? { style: { background: lk.colour } } : {}),
      `${(groups[lk.group] || {}).name || lk.group}: ${lk.intensity}%` + (lk.aim ? `, at the ${lk.aim.replace("_", " ")}` : "") + (lk.fx ? `, ${lk.fx.replace("_", " ")}` : "")
      + (lk.gobo ? ", gobo" : "") + (lk.zoom ? `, ${lk.zoom}` : ""))),
    ...(s.hits || []).map((x) => h("li.hit", `${cap(x.kind)} on ${(groups[x.group] || {}).name || x.group} every ${x.every}` + (x.last_bars ? ` in the last ${count(x.last_bars, "bar")}` : "")))))));
}

// Versions to pick from: each a card - its pictures, its colours, its shape
function versionsView(x, on) {
  const v = x.versions, groups = (v.analysis && v.analysis.groups) || {}, show = v.kind === "show";
  if (!(v.list || []).length) return h("p.ai-note", "Those versions are no longer kept. Ask for them again.");
  return h("div.auto-takes", ...v.list.map((d, i) => {
    const secs = d.design.sections, changed = new Set(d.changed || []);
    // a show: its calm, its middle and its biggest part; a change: the parts it changes
    const by = [...secs].sort((a, b) => a.energy - b.energy);
    const shown = show ? [...new Set([0, Math.floor((by.length - 1) / 2), by.length - 1])].map((k) => by[k]).sort((a, b) => secs.indexOf(a) - secs.indexOf(b)) : secs.filter((s) => changed.has(s.name)).slice(0, 3);
    const used = v.used === i, went = used && v.turn && x.usedState;
    const inUse = used && went !== "thrown" && went !== "undone" && went !== "over";
    const all = h("details.auto-all", h("summary", "Every part of it"));
    all.addEventListener("toggle", () => { if (all.open && all.children.length < 2) all.append(partsList(d.design, groups, changed)); });
    return h("div.auto-take" + (inUse ? ".used" : ""),
      h("div.auto-take-head", h("b", String.fromCharCode(65 + i)), h("span", d.title),
        h("div.sw", ...(d.design.palette || []).slice(0, 6).map((c) => h("i", { style: { background: c } })))),
      h("div.auto-pics", { style: { "--n": String(Math.max(1, shown.length)) } }, ...shown.map((s) => h("figure", sectionPic(s, groups), h("figcaption", s.name)))),
      show ? sectionBar(secs) : d.summary ? h("p", cap(d.summary)) : null,
      h("div.auto-take-foot", all, inUse ? h("span.ai-done", icon("check"), "This one") : btn(v.used !== undefined && v.used !== null ? "Use this instead" : "Use this one", () => on.use(x, i), ".primary")));
  }));
}

// ---------------------------------------------- a light from its manual
const FROM = { pdf: "From its manual", picture: "From a photo of its chart", web: "From its manual, found online", text: "From its DMX chart" };
function draftView(x, on) {
  const d = x.draft, f = d.draft || {}, modes = f.modes || [];
  const saved = d.state === "saved";
  const mode = (m) => {
    const det = h("details.ai-mode", h("summary", h("b", m.name), h("span", count((m.channels || []).length, "channel"))));
    det.addEventListener("toggle", () => {
      if (det.open && det.children.length < 2) det.append(h("ol", ...(m.channels || []).map((c) => h("li", h("span", c.name || "Channel"), h("small", c.function || "")))));
    });
    return det;
  };
  const edit = () => import("../lights/lightdialogs.js").then((m) => m.openFixtureBuilder((fx) => on.savedLight(x, fx), f, { title: "Check the light", doubts: d.doubts || [], save: (draft) => on.saveLight(x, draft) }));
  const maker = f.manufacturer === "Unknown" ? "" : f.manufacturer || "", model = f.model === "Fixture" ? "" : f.model || "";
  const fns = new Set(modes.flatMap((m) => (m.channels || []).map((c) => c.function)));
  const type = f.type !== "light" ? ({ fog: "atmos", haze: "atmos", bubble: "atmos", snow: "atmos", other: "sfx" }[f.type] || f.type)
    : fns.has("pan") || fns.has("tilt") ? (fns.has("gobo wheel") ? "moving_spot" : "moving_wash") : "par";
  return h("div.ai-card",
    h("div.ai-light", lightPic({ body: { type, moving: type.startsWith("moving") } }), h("div", h("b", model ? `${maker} ${model}`.trim() : maker ? `A light by ${maker}` : "A light without a name"), h("small", FROM[d.from] || "From its manual"))),
    h("div.ai-modes", ...modes.map(mode)),
    (d.doubts || []).length && !saved ? h("div.ai-doubts", h("b", icon("warn"), "Look at these before you save it"), h("ul", ...d.doubts.map((t) => h("li", t)))) : null,
    saved ? h("div.ai-row", h("span.ai-done.grow", icon("check"), "In your library"),
      btn("Add it to the rig…", () => import("../shell/dialogs.js").then((m) => m.openAddDialog(`${maker} ${model}`.trim())), ".primary"))
      : maker && model ? h("div.ai-row", btn("Save to the library", () => on.saveLight(x, null), ".primary"), btn("Check every channel…", edit))
        : h("div.ai-row", btn("Name it and check it…", edit, ".primary")));
}

// --------------------------------------------------------------- the parts
/** A step in the desk's words: "colour #ff6a00 on 19 head(s)" as a swatch and 19 lights. */
function stepWords(s) {
  const text = cap(plain(s.summary || "").trim()).replace(/^Intensity\b/, "Level");
  return h("span", ...text.split(/(#[0-9a-f]{6}\b)/i).filter(Boolean).map((t) => (/^#[0-9a-f]{6}$/i.test(t) ? h("i.ai-sw", { title: t, style: { background: t } }) : t)),
    s.held ? h("small", "when you keep it") : null);
}
// what it did, one line until it is opened
function stepsView(steps) {
  const did = steps.filter((s) => !s.look), n = did.filter((s) => s.ok && !s.held).length, bad = did.filter((s) => !s.ok).length;
  if (!did.length) return null;
  const rows = did.map((s) => h("li" + (s.ok ? s.held ? ".held" : ".ok" : ".bad"), h("i", icon(s.ok ? s.held ? "pause" : "check" : "clear")), stepWords(s)));
  if (did.length <= 2) return h("ul.ai-did", ...rows);
  return h("details.ai-steps", h("summary", icon("caretr"), h("span", !n && bad ? `${count(bad, "step")} didn't work` : `${count(n, "step")} done${bad ? `, ${bad} didn't work` : ""}`)), h("ul.ai-did", ...rows));
}

function planView(p) {
  return h("div.ai-card.ai-plan", h("div.ai-plan-head", h("b", p.summary || "The plan"), (p.colours || []).length ? h("div.sw", ...p.colours.map((c) => h("i", { style: { background: c } }))) : null),
    h("ol", ...(p.steps || []).map((s) => h("li", s))));
}

const CONFIRM = { done: "Done", no: "Not done", failed: "It didn't work", over: "No longer waiting" };
function confirmView(c, on) {
  if (c.state !== "waiting") return h("div.ai-row.ai-confirm.past", h("span.ai-done.grow" + (c.state === "done" ? "" : ".off"), icon(c.state === "done" ? "check" : "clear"), c.label), h("small", c.state === "failed" && c.said ? c.said : CONFIRM[c.state] || ""));
  const row = h("div.ai-row.ai-confirm", h("span.grow", c.label), btn("Do it", () => tap(true), ".primary"), btn("No", () => tap(false)));
  const tap = (yes) => { for (const b of row.querySelectorAll("button")) b.disabled = true; on.confirm(c.id, yes); };
  return row;
}

function sourcesView(list) {
  const host = (u) => { try { return new URL(u).hostname.replace(/^www\./, ""); } catch (e) { return u; } };
  return h("div.ai-sources", h("h4", "Where it read this"), ...list.map((s) => {
    const u = typeof s === "string" ? s : s.url;
    return h("a", { href: u, target: "_blank", rel: "noopener noreferrer", title: u }, h("b", (typeof s === "object" && s.title) || host(u)), h("small", host(u)));
  }));
}

// What became of its changes, in a word (the preview's own keys stand over
// the box: copilot.js)
const BECAME = { open: ["eye", "In the preview"], kept: ["check", "Kept"], thrown: ["clear", "Thrown away"], undone: ["undo", "Undone"], over: ["clear", "No longer in the preview"], live: ["check", "Done"] };

function moreMenu(e, x, on) {
  const words = [x.text, x.question].filter(Boolean).join("\n");
  const good = (yes) => post("/api/console/assistant", { example: x.example, good: yes }).then(() => toast(yes ? "Kept as an example: it does more like it" : "Noted: not a good example", "ok")).catch(() => {});
  menu(e.currentTarget, [
    words ? { label: "Copy", icon: "copy", run: () => navigator.clipboard.writeText(words).then(() => toast("Copied", "ok")).catch(() => toast("Couldn't copy it here", "bad")) } : null,
    x.asked ? { label: "Ask it again", icon: "update", run: () => on.say(x.asked) } : null,
    x.example ? { label: "Keep as an example", icon: "save", hint: "a good answer: it does more like it", run: () => good(true) } : null,
    x.example ? { label: "Not a good example", icon: "clear", hint: "it learns not to answer like this", run: () => good(false) } : null,
  ].filter(Boolean));
}

function askAbout(on) { return (t) => on.say(t); }

/** The answer (or what was asked) as it is drawn. `last`: the newest one. */
export function itemView(x, on, { last = false, fresh = false } = {}) {
  if (x.k === "from" || x.k === "on") {
    return h("button.ai-link", { type: "button", onclick: () => on.chat(x.chat) }, icon(x.k === "on" ? "next" : "prev"), h("span", x.k === "on" ? "Goes on in its own chat:" : "Carried on from:"), h("b", x.title || "a chat"));
  }
  if (x.k === "you") {
    return h("div.msg.user", x.photo || x.file ? h("span.ai-gave", icon(x.file ? "file" : "camera"), x.file || "Photo") : null, x.text);
  }
  const pv = x.pv || {}, steps = x.steps || [], out = [];
  const add = (...els) => out.push(...els.filter(Boolean));
  // what it says; a guide answer is the guide's own card
  const bare = !x.text && x.guide_card;
  if (x.gloss) add(h("div.guide-card", h("h3.gc-topic", x.gloss.term), h("p.gc-summary", x.gloss.text)));
  else if (bare) add(guideCard(x.guide_card, x.also || [], askAbout(on), x.asked || ""));
  if (x.text) add(replyView(x.text));
  if (x.trouble && x.trouble !== x.text) add(h("p.ai-note.bad", icon("warn"), cap(x.trouble)));
  // the rig as it left it
  if (x.shown) {
    const pic = rigThumb({ steps: x.shown }, ".ai-pic");
    pic.dataset.peek = JSON.stringify({ steps: x.shown });
    if (fresh) requestAnimationFrame(() => playThumb(pic, { steps: x.shown }));
    add(pic);
  } else if (x.pic) add(lookThumb(x.pic, ".ai-pic"));
  if (x.versions) add(versionsView(x, on));
  if (x.draft) add(draftView(x, on));
  if (x.plan) add(planView(x.plan));
  // (a card says itself what was done for it)
  if (!x.plan) add(stepsView(steps.filter((s) => !(s.ok && (x.versions && /_show$/.test(s.action) || x.draft && s.action === "light_from_manual")))));
  for (const c of x.confirm || []) add(confirmView(c, on));
  for (const n of x.learned || []) {
    add(n.status !== "pending" ? h("p.ai-note", icon("book"), h("span", `Remembered${n.show ? ` for “${n.show}”` : " for every show"}: ${n.note}${n.replaces ? `, instead of: ${n.replaces}` : ""}`))
      : h("div.ai-row.ai-confirm", h("span.grow", h("b", "Remember this? "), n.note, n.replaces || n.show ? h("small", [n.show ? `only in “${n.show}”` : "", n.replaces ? `instead of: ${n.replaces}` : ""].filter(Boolean).join(", ")) : null), btn("Remember", () => on.learn(n.id, true), ".primary"), btn("No", () => on.learn(n.id, false))));
  }
  if (x.guide_card && !bare) {
    const det = h("details.gc-from", h("summary", icon("book"), h("span", `In the guide: ${x.guide_card.topic}`)));
    det.addEventListener("toggle", () => { if (det.open && det.children.length < 2) det.append(guideCard(x.guide_card, [], askAbout(on), x.asked || "")); });
    add(det);
  }
  if ((x.sources || []).length) add(sourcesView(x.sources));
  if (x.open) add(h("button.ai-link", { type: "button", onclick: () => on.window(x.open.key) }, icon("full"), h("span", "Open"), h("b", x.open.label)));
  if (x.needs_ai && last) add(h("button.ai-link", { type: "button", onclick: () => on.window("ai") }, icon("setup"), h("span", "Set up"), h("b", "an AI")));
  // what goes with a show that was built
  if (x.song && pv.state !== "thrown" && pv.state !== "undone") add(h("div.ai-row", btn(`Keep it in the song “${x.song.name}”`, (e) => { e.currentTarget.disabled = true; run("song_save", { id: x.song.id }, { toast: true }); })));
  if (x.copies && last) {
    add(h("div.ai-row", btn(`Tidy away ${count(x.copies, "group")} an earlier build made`, (e) => { e.currentTarget.disabled = true; run("group_delete", { auto: true }, { toast: true }); })));
  }
  if (x.question) {
    add(h("div.ai-q", h("b", x.question), last ? h("div.chip-row", ...(x.options || []).map((o) => h("button.chip", { type: "button", onclick: () => on.option(x, o) }, o))) : null));
  }
  if (x.back && last) add(h("button.btn.small.ai-back", { type: "button", onclick: () => on.say("Go on with the job") }, icon("play"), h("span", `Go on with the job: ${x.back.text}`)));
  // the last line: what became of it, and more to do with it
  const became = pv.state && BECAME[pv.state];
  const can = (pv.state === "kept" || pv.state === "live") && (((state.snap || {}).ai || {}).undo || []).includes(pv.id);
  add(h("div.ai-foot" + (became && !(pv.state === "live" && x.direct) || can ? "" : ".bare"), became && !(pv.state === "live" && x.direct) ? h("span.ai-became." + pv.state, icon(became[0]), became[1]) : null,
    pv.said && pv.state === "kept" && pv.said !== "Kept." ? h("span.muted.small", pv.said.replace(/^Kept:\s*/, "").replace(/^Kept\.\s*/, "")) : null,
    can ? h("button.ai-take", { type: "button", onclick: () => on.take(x) }, "Take it back") : null,
    h("span.grow"),
    x.text || x.example ? h("button.btn.ghost.icon.ai-dots", { type: "button", title: "Copy it, ask again, keep it as an example", "aria-label": "More for this answer", "aria-haspopup": "menu", onclick: (e) => moreMenu(e, x, on) }, "⋯") : null));
  return h("div.msg.bot", ...out);
}

/** What it is doing now: its steps ticked off as they are done. */
export function workingView() {
  const now = h("span.ai-now", "Thinking"), secs = h("span.ai-secs"), list = h("ul.ai-did");
  const el = h("div.msg.bot.ai-working", { role: "status" }, h("div.ai-now-row", h("i.ai-pulse"), now, secs), list);
  let shown = 0;
  return { el, set(p) {
    now.textContent = p.now || "Thinking";
    if (p.seconds > 3) secs.textContent = p.seconds < 60 ? `${Math.round(p.seconds)} s` : `${Math.floor(p.seconds / 60)} min ${Math.round(p.seconds % 60)} s`;
    const steps = p.steps || [];
    if (steps.length !== shown) {
      shown = steps.length;
      list.replaceChildren(...steps.slice(-6).map((s) => h("li" + (s.ok ? ".ok" : ".bad"), h("i", icon(s.ok ? "check" : "clear")), stepWords(s))));
    }
  } };
}

/** The job the chat is about: a bar of its steps, opened: each of them. */
export function jobView(job, { open, toggle, drop }) {
  const steps = job.steps || [], done = steps.filter((s) => s.state === "done" || s.state === "skipped").length;
  const at = steps.findIndex((s) => s.state === "now"), all = job.state === "done";
  const MARK = { done: "check", skipped: "clear" };
  return h("section.ai-job" + (open ? ".open" : "") + (all ? ".all" : ""), { "aria-label": "The job" },
    h("button.ai-job-head", { type: "button", "aria-expanded": String(open), title: open ? "Fold the steps away" : "Show every step", onclick: toggle },
      h("span.ai-job-t", h("b", job.title), h("small", all ? "All done" : at >= 0 ? `${at + 1} of ${steps.length}: ${steps[at].text}` : `${done} of ${steps.length} done`)), icon("caret")),
    h("div.ai-job-bar", { role: "progressbar", "aria-valuemin": 0, "aria-valuemax": steps.length, "aria-valuenow": done }, ...steps.map((s) => h("i." + s.state))),
    open ? h("div.ai-job-list", h("ol", ...steps.map((s, i) => h("li." + s.state, h("i", MARK[s.state] ? icon(MARK[s.state]) : String(i + 1)), h("span", s.text, s.note ? h("small", s.note) : null)))),
      h("button.btn.small.ghost", { type: "button", onclick: drop }, all ? "Put it away" : "Drop this job")) : null);
}

// ------------------------------------------------------------- the chats
export function when(at) {
  const d = new Date(at * 1000), day = (x) => new Date(x.getFullYear(), x.getMonth(), x.getDate()), ago = Math.round((day(new Date()) - day(d)) / 864e5);
  return ago === 0 ? d.toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" }) : ago === 1 ? "Yesterday" : ago < 7 ? d.toLocaleDateString([], { weekday: "long" }) : d.toLocaleDateString([], { day: "numeric", month: "short" });
}

export function chatRow(c, now, { open, more }) {
  const j = c.job;
  return h("div.ai-chat" + (c.id === now ? ".on" : ""),
    h("button.ai-chat-go", { type: "button", onclick: () => open(c) },
      h("b", c.title), h("span.ai-chat-when", when(c.at)),
      j && j.state !== "done" ? h("span.ai-chat-job", h("span.ai-job-bar", ...Array.from({ length: j.of }, (_, i) => h("i" + (i < j.done ? ".done" : "")))), h("small", j.state === "plan" ? "A plan, not started" : `${j.done} of ${j.of} steps done`)) : null),
    more ? h("button.btn.ghost.icon", { type: "button", "aria-label": `More for “${c.title}”`, title: "Rename or delete", "aria-haspopup": "menu", onclick: (e) => more(e, c) }, "⋯") : null);
}
