// The Copilot: one box to ask in, and the chats that came of it.
//
// A chat is kept with the show it was had in (app/aichats.py) and drawn from
// what the desk keeps, so it looks the same on every screen and after a
// restart (aicards.js draws what is said).  The job a chat is about stays on
// top of it; what the AI changed stands in the 3D only until it is kept (the
// bar over the box).
import { post } from "./api.js";
import { state, on, outputState } from "./store.js";
import { run } from "./actions.js";
import { $, h, toast, menu, confirmBox, promptBox, hintBar, closeHintBar } from "./ui.js";
import { aiModes, setAiMode } from "./aisettings.js";
import { stagePanel } from "./view3d.js";
import { currentPage, lastButton } from "./quickbuttons.js";
import { rigThumb } from "./rigthumb.js";
import { icon } from "./icons.js";
import { itemView, workingView, jobView, chatRow } from "./aicards.js";

const ask = (body) => post("/api/console/assistant", body);
const op = (what, more = {}) => ask({ chats: what, session: chat.id, ...more }).catch((e) => ({ ok: false, error: e.message }));

// What the operator is looking at, for "this button", "this page", "here":
// the screen, the tab, the buttons page, the last button touched, open windows
function screenContext() {
  const tab = document.querySelector("#prog-tabs button[aria-selected='true']");
  const names = (state.snap && state.snap.quick && state.snap.quick.names) || {};
  const pg = currentPage();
  const wins = [...document.querySelectorAll(".modal[aria-label]")].map((m) => m.getAttribute("aria-label")).filter(Boolean).slice(0, 3);
  const out = { screen: ((document.querySelector("#nav [aria-current]") || {}).textContent || "Program").trim() };
  if (tab) out.programmer_tab = tab.textContent.trim();
  out.buttons_page = pg + (names[pg] || names[String(pg)] ? ` (${names[pg] || names[String(pg)]})` : "");
  const b = lastButton();
  if (b) out.last_button = b;
  if (wins.length) out.open_windows = wins;
  return out;
}


// -------------------------------------------------------------- the pictures
// a small JPEG: the 3D view, or a photo, shrunk to at most `side` pixels
function shrink(url, side = 768) {
  return new Promise((ok) => {
    const img = new Image();
    img.onload = () => {
      const k = Math.min(1, side / Math.max(img.width, img.height));
      const c = document.createElement("canvas");
      c.width = Math.max(1, Math.round(img.width * k)); c.height = Math.max(1, Math.round(img.height * k));
      c.getContext("2d").drawImage(img, 0, 0, c.width, c.height);
      ok(c.toDataURL("image/jpeg", 0.72));
    };
    img.onerror = () => ok(null);
    img.src = url;
  });
}

async function viewShot() {
  try {
    const m = await stagePanel();
    const st = m && m.getStage();
    return st ? await shrink(st.photo(1024)) : null;
  } catch (e) { return null; }
}

// light readings in lux (measure_light): once the lights have got where the
// AI sent them (a head still moving would be read on its way)
async function lightReadings(spots) {
  try {
    const m = await stagePanel();
    const st = m && m.getStage();
    if (!st || !st.luxReport) return null;
    for (let i = 0; i < 30 && st.lightsSettled && !st.lightsSettled(); i++) await new Promise((ok) => setTimeout(ok, 100));
    return st.luxReport(Array.isArray(spots) ? spots : null);
  } catch (e) { return null; }
}

// Can the AI answering now see a picture?  (The desk's offline AI: only a
// model that came with its picture part.  The desk never sends a picture to
// one that can't - it tells it one was there - so this is just to say so.)
export function aiSees() {
  const ai = state.status && state.status.ai;
  return !(ai && ai.can_see === false);
}
const BLIND = "The AI answering now can't see pictures - choose one that does in Settings → AI (the online AI, or an offline model marked \"sees pictures\").";


// ------------------------------------------------------------- the open chat
const newId = () => "c" + Array.from(crypto.getRandomValues(new Uint8Array(8)), (b) => b.toString(16).padStart(2, "0")).join("");
const fresh = () => ({ id: newId(), title: "", show: showNow(), job: null, items: [], running: false });
const showNow = () => String((state.snap && state.snap.show_file) || "");
let chat = { id: "", title: "", show: "", job: null, items: [], running: false };
const mine = new Map();                  // chats this screen waits for an answer in: id -> what was asked
let talk = [];                           // what was said out loud (not kept)
let working = null;                      // the lines of what it is doing now
let jobOpen = false, listOpen = false, seenRev = -1, justSaid = "";
const DAY_PART = 12 * 3600;              // a chat this fresh is gone on with after a restart

const isBusy = () => chat.running || mine.has(chat.id);
const assistantOn = () => !!(state.status && state.status.llm_configured);

function remember() {
  try { sessionStorage.setItem("haze.ai.chat", chat.id); localStorage.setItem("haze.ai.chat", chat.id); } catch (e) { /* a private window */ }
}

function take(d) {
  chat = { id: d.id, title: d.title || "", show: d.show || "", job: d.job || null, items: d.items || [], running: !!d.running };
  let asked = "";
  for (const x of chat.items) {
    if (x.k === "you") asked = x.text; else x.asked = asked;
    if (x.versions && x.versions.turn) x.usedState = ((chat.items.find((y) => y.pv && y.pv.id === x.versions.turn) || {}).pv || {}).state;
  }
}

async function load(id = chat.id) {
  const d = await ask({ chats: "chat", session: id }).catch(() => null);
  if (!d || !d.ok) return false;
  if (id !== chat.id && d.items.length === 0) return false;
  take(d);
  remember();
  render();
  return true;
}

async function openChat(id) {
  showList(false);
  talk = [];
  jobOpen = false;
  chat = { ...fresh(), id };
  drawn.clear();
  $("#ai-log").replaceChildren();
  if (!(await load(id))) { chat = fresh(); render(); toast("That chat is no longer here", "bad"); }
}

function newChat(focus = true) {
  showList(false);
  talk = [];
  jobOpen = false;
  chat = fresh();
  drawn.clear();
  $("#ai-log").replaceChildren();
  render();
  if (focus) $("#ai-text").focus();
}

// the chat to come back to: this window's own, else one from the last hours
async function pickUp() {
  let here = "", last = "";
  try { here = sessionStorage.getItem("haze.ai.chat") || ""; last = localStorage.getItem("haze.ai.chat") || ""; } catch (e) { /* a private window */ }
  chat = fresh();
  for (const id of new Set([here, last])) {
    if (!id) continue;
    const d = await ask({ chats: "chat", session: id }).catch(() => null);
    const at = d && d.ok && d.items.length ? d.at || 0 : 0;
    if (!at || d.show !== showNow()) continue;
    if (id !== here && Date.now() / 1000 - at > DAY_PART && !(d.job && d.job.state === "going")) continue;
    take(d);
    remember();
    break;
  }
  render();
}

// ------------------------------------------------------------ drawing it
const drawn = new Map();                 // item -> {sig, el}
const taps = {
  say: (text) => send(text),
  chat: (id) => openChat(id),
  window: (key) => import("./cmdbar.js").then((m) => m.openWindow(key)),
  option: (x, o) => {
    if (x.plan && /^change/i.test(o)) { const ta = $("#ai-text"); ta.placeholder = "What should be different in the plan?"; ta.focus(); return; }
    send(o);
  },
  use: async (x, n) => {
    const id = chat.id;
    mine.set(id, "");
    render();
    say("Building it");
    const r = await op("use", { id: x.id, n });
    mine.delete(id);
    if (!r.ok) toast(r.error || r.reply || "It couldn't be built", "bad");
    await load(id);
  },
  confirm: async (id, yes) => {
    const r = await ask({ confirm: id, yes }).catch((e) => ({ error: e.message }));
    if (r.error) toast(r.error, "bad");
    await load();
  },
  learn: async (id, keep) => { await ask({ learning: true, op: keep ? "keep" : "drop", id }).catch(() => {}); if (keep) toast("Remembered", "ok"); await load(); },
  saveLight: async (x, draft) => {
    const r = await op("save_light", { id: x.id, draft });
    if (r.ok) toast(r.summary || "In your library", "ok"); else toast(r.error || "It couldn't be saved", "bad");
    await load();
    return r;
  },
  savedLight: () => load(),
  take: async (x) => {
    const r = await op("take_back", { id: x.pv.id });
    if (r.later) {
      if (!(await confirmBox("Take it back", `After it you did more: ${r.later.slice(0, 5).join(", ")}${r.later.length > 5 ? "…" : ""}. Undo goes one step at a time, so ${r.later.length === 1 ? "that goes" : "those go"} too.`, { ok: "Undo all of it" }))) return;
      for (let i = 0; i <= r.later.length; i++) if (!(await run("undo", {}, { silentError: true })).ok) break;
      toast("Taken back. Redo brings it back", "ok");
    } else if (!r.ok) toast(r.error || "It couldn't be taken back", "bad");
    else toast("Taken back", "ok");
    await load();
  },
};

function atBottom(log) { return log.scrollHeight - log.scrollTop - log.clientHeight < 90; }

function render() {
  const log = $("#ai-log"), was = atBottom(log), items = [...chat.items, ...talk], talked = items.length > 0 || isBusy();
  $("#ai-pane").classList.toggle("talked", talked);
  $("#ai-title").textContent = listOpen ? "Chats" : chat.title || "Copilot";
  $("#ai-new").hidden = !talked && !listOpen;
  // the job on top
  const top = $("#ai-top"), job = chat.job && chat.job.state !== "plan" ? chat.job : null;
  top.hidden = !job || listOpen;
  top.replaceChildren(...(job ? [jobView(job, { open: jobOpen, toggle: () => { jobOpen = !jobOpen; render(); }, drop: async () => { await op("job_end"); jobOpen = false; await load(); } })] : []));
  // what was said: only what changed is drawn again (its pictures and what is folded open stay)
  const undo = ((state.snap || {}).ai || {}).undo || [], keep = new Set(), last = items[items.length - 1];
  let at = null, grew = null;
  for (const x of items) {
    keep.add(x.id);
    const newest = x === last && !isBusy();
    const sig = JSON.stringify([x, newest, x.pv && undo.includes(x.pv.id)]);
    let row = drawn.get(x.id);
    if (!row || row.sig !== sig) {
      const el = itemView(x, taps, { last: newest, fresh: x === last });
      if (row) row.el.replaceWith(el); else grew = el;
      if (!row && x.k === "ai" && drawn.size) el.classList.add("new");
      row = { sig, el };
      drawn.set(x.id, row);
    }
    if (at ? at.nextSibling !== row.el : log.firstChild !== row.el) { if (at) at.after(row.el); else log.prepend(row.el); }
    at = row.el;
  }
  for (const [id, row] of drawn) if (!keep.has(id)) { row.el.remove(); drawn.delete(id); }
  if (isBusy()) { if (!working) working = workingView(); log.append(working.el); tick(); } else if (working) { working.el.remove(); working = null; }
  // (a long answer is read from its top, with the question over it)
  const asked = [...log.querySelectorAll(".msg.user")].pop();
  if (grew && grew.offsetHeight > log.clientHeight - 60 && asked) log.scrollTop += asked.getBoundingClientRect().top - log.getBoundingClientRect().top - 8;
  else if (grew || was || justSaid) log.scrollTop = log.scrollHeight;
  justSaid = "";
  $("#ai-suggest").hidden = talked || listOpen;
  log.hidden = !talked || listOpen;
  renderBox();
  renderPreview();
  renderSuggest();
}

const say = (now) => { if (working) working.set({ now, steps: [], seconds: 0 }); };

// while it works: what it does now, its steps, the job's ticks
let ticking = 0;
function tick() {
  if (ticking) return;
  ticking = setTimeout(async () => {
    const id = chat.id, waiting = mine.has(id);
    const p = await ask({ progress: true, session: id }).catch(() => null);
    ticking = 0;
    if (id !== chat.id || !isBusy()) return;
    if (p && p.running) {
      const log = $("#ai-log"), down = atBottom(log);
      if (working) working.set(p);
      if (down) log.scrollTop = log.scrollHeight;
      if (p.job && JSON.stringify(p.job) !== JSON.stringify(chat.job)) { chat.job = p.job; render(); }
    } else if (!waiting) { chat.running = false; await load(id); return; }          // (asked from another screen, or before a reload)
    tick();
  }, 700);
}

// ------------------------------------------------------------- the box
let given = null;                        // {name, url, image, file}: what goes with the next message
let stopTalk = null, hearing = false;

function renderBox() {
  const busy = isBusy(), ta = $("#ai-text"), empty = !ta.value.trim() && !given, stop = busy && empty;
  const key = $("#ai-send");
  key.classList.toggle("stop", stop);
  key.title = stop ? "Stop: it ends at its next step, and what it did so far stays in the preview" : busy ? "Add this while it works (Enter)" : "Send (Enter)";
  key.setAttribute("aria-label", stop ? "Stop" : "Send");
  if (key.dataset.is !== (stop ? "stop" : "send")) { key.dataset.is = stop ? "stop" : "send"; key.replaceChildren(icon(key.dataset.is)); }
  if (document.activeElement !== ta || !ta.placeholder.startsWith("What should be different")) {
    ta.placeholder = hearing ? "Listening…" : busy ? "Add something while it works" : given ? "What should it do with it?"
      : chat.items.length ? "Ask, or say what to change" : assistantOn() ? "Ask, or give it a job" : "Say what you want the lights to do";
  }
}
function grow() {
  const ta = $("#ai-text");
  ta.style.height = "auto";
  ta.style.height = `${Math.min(200, ta.scrollHeight)}px`;
  renderBox();
}
function write(text) { const ta = $("#ai-text"); ta.value = text; grow(); ta.focus(); ta.setSelectionRange(text.length, text.length); }

const isPhoto = (f) => f.type.startsWith("image/");
const dataUrl = (f) => new Promise((ok, no) => { const r = new FileReader(); r.onload = () => ok(r.result); r.onerror = () => no(r.error); r.readAsDataURL(f); });

/** What goes with the next message: a photo, or a file with words in it. */
async function give(f) {
  if (!f) { given = null; renderGiven(); return; }
  if (f.size > 24e6) { toast("That file is too big: up to 24 MB", "bad"); return; }
  if (isPhoto(f)) {
    const url = URL.createObjectURL(f);
    const [image, sharp] = [await shrink(url, 1024), await shrink(url, 2000)];
    URL.revokeObjectURL(url);
    if (!image) { toast("Couldn't read that picture", "bad"); return; }
    given = { name: f.name || "photo.jpg", image, file: { name: f.name || "photo.jpg", data: sharp } };
    if (!aiSees()) toast(BLIND, "bad", 6000);
  } else if (/\.(pdf|txt)$/i.test(f.name) || f.type === "application/pdf") {
    given = { name: f.name, file: { name: f.name, data: await dataUrl(f) } };
  } else { toast("It takes a photo, a PDF or a text file", "bad"); return; }
  renderGiven();
  $("#ai-text").focus();
}
const GIVEN = {
  photo: [["Match this look", "Make the lights look like this photo, with my lights."], ["Set up these lights", "Set up the lights you see in this photo: how many, what kind and where they hang."], ["Read its DMX chart", "Make this light from the DMX chart in the picture."]],
  file: [["Make this light", "Make this light from its manual."], ["Read this rider", "Read this rider: what does it ask of the lights tonight?"]],
};
function renderGiven() {
  const el = $("#ai-att");
  el.hidden = !given;
  el.replaceChildren(...(given ? [
    h("div.ai-att-row", given.image ? h("img", { src: given.image, alt: "" }) : h("span.ai-att-ic", icon("file")), h("span.grow", given.name),
      h("button.icon-x", { type: "button", title: "Take it out", "aria-label": "Take it out", onclick: () => give(null) }, "×")),
    h("div.chip-row", ...GIVEN[given.image ? "photo" : "file"].map(([t, words]) => h("button.chip", { type: "button", onclick: () => send(words) }, t)))] : []));
  renderBox();
}

async function send(text) {
  text = String(text || "").trim();
  const with_ = given;
  if (!text && with_) text = GIVEN[with_.image ? "photo" : "file"][0][1];
  if (!text) return;
  showList(false);
  const id = chat.id;
  if (isBusy() && !with_) {                       // said while it works: it hears it at its next step
    const r = await op("more", { text });
    if (!r.over) { if (!r.ok) toast(r.error || r.reply || "It didn't hear that", "bad"); justSaid = text; await load(id); return; }
    for (let i = 0; i < 60 && mine.has(id); i++) await new Promise((ok) => setTimeout(ok, 100));      // (it had just finished)
  } else if (isBusy()) { toast("It is still working: send the file when it is done", "bad"); return; }
  if (given === with_) await give(null);
  chat.items.push({ id: "tmp" + Date.now(), k: "you", text, photo: !!(with_ && with_.image) || undefined, file: with_ && !with_.image ? with_.name : undefined });
  mine.set(id, text);
  justSaid = text;
  if (!chat.show) chat.show = showNow();
  remember();
  render();
  let r;
  try {
    const eyes = assistantOn() && aiSees();
    const shot = !with_ && eyes && seesView() ? await viewShot() : null;
    r = await ask({ message: text, session: id, image: with_ ? with_.image || null : shot, view: !with_ && !!shot, file: with_ ? with_.file : null, preview: true,
      can_see: eyes && !!(window.hazeStage && !window.hazeStage.failed), screen: screenContext() });
    // it asked to see its changes, or to measure the light: the 3D takes them in first
    while (r.ok && (r.need_view || r.need_light)) {
      if (id === chat.id) say(r.need_light ? "Measuring the light" : "Looking at the 3D view");
      await new Promise((ok) => setTimeout(ok, 900));
      const image = r.need_view ? await viewShot().catch(() => null) : null;
      const light = r.need_light ? await lightReadings(r.spots).catch(() => null) : null;
      r = await ask({ resume: r.turn, image, light });
    }
  } catch (e) { r = { ok: false, error: `Couldn't reach the desk: ${e.message}` }; }
  mine.delete(id);
  if (r.ai_note) toast(r.ai_note, "", 6000);                // "Gemini limit reached - using the offline AI"
  if (!r.item) {                                            // it never got as far as an answer: the words go back in the box
    toast(r.error || "No answer", "bad", 6000);
    if (id === chat.id && !$("#ai-text").value) write(text);
  }
  if (id !== chat.id) { if (r.item) toast(`“${(r.item.text || "The Copilot is done").slice(0, 60)}”`, r.ok ? "ok" : "", 6000, { label: "Open the chat", run: () => { openCopilot(); openChat(r.moved || id); } }); return; }
  if (r.moved) await openChat(r.moved); else await load(id);
  if (r.item && r.item.open) taps.window(r.item.open.key);
  if (!copilotOpen() && r.item) toast(r.item.question || r.item.text || "The Copilot is done", "", 6000, { label: "Open the Copilot", run: () => openCopilot() });
}

const seesView = () => { try { return localStorage.getItem("haze.ai.view") !== "off"; } catch (e) { return true; } };

// ----------------------------------------------- the preview, over the box
let notNow = "";
async function keepIt(id) {
  const r = await op("keep", { id });
  if (r.ok) toast(r.summary || "Kept", (r.failed || []).length ? "bad" : "ok"); else toast(r.error, "bad");
  await load();
}
async function throwIt(id, last) {
  let r = await op("throw", { id, last });
  if (r.later) {
    if (!(await confirmBox("Throw it away", `You did more after it: ${r.later.slice(0, 5).join(", ")}${r.later.length > 5 ? "…" : ""}. ${r.later.length === 1 ? "That goes" : "Those go"} too.`, { ok: "Throw it all away", danger: true }))) return;
    r = await op("throw", { id, last, anyway: true });
  }
  if (r.ok) toast(r.summary || "Thrown away", "ok"); else toast(r.error, "bad");
  await load();
}
function renderPreview() {
  const pv = ((state.snap || {}).ai || {}).preview, box = $("#ai-pv"), busy = isBusy();
  const live = outputState() === "live", n = pv ? pv.ids.length : 0;
  const words = live ? "Only in the 3D so far" : n > 1 ? `${n} changes to try` : "A change to try";
  const more = pv && pv.held.length ? `Keep also does: ${pv.held.join(", ")}` : live ? "The real lights haven't changed" : "";
  const drop = (e) => (n > 1 ? menu(e.currentTarget, [
    { label: "Only the last change", run: () => throwIt(pv.id, true) }, { label: `All ${n} changes`, run: () => throwIt(pv.id, false) }]) : throwIt(pv.id, false));
  box.hidden = !pv || listOpen;
  const sig = pv ? JSON.stringify([pv, words, more, busy]) : "";
  if (box.dataset.sig !== sig) {
    box.dataset.sig = sig;
    box.replaceChildren(...(pv ? [icon("eye"), h("div.grow", h("b", words), more ? h("small", more) : null),
      h("button.btn.primary", { type: "button", disabled: busy, onclick: () => keepIt(pv.id) }, n > 1 ? `Keep all ${n}` : "Keep"),
      h("button.btn", { type: "button", disabled: busy, ...(n > 1 ? { "aria-haspopup": "menu" } : {}), onclick: drop }, "Throw away")] : []));
  }
  // with the Copilot closed it is said over the page
  if (pv && !copilotOpen() && !busy && notNow !== pv.id) {
    hintBar("ai-preview", live ? "The Copilot's change is only in the 3D so far" : "The Copilot's change is a preview", [
      { label: "Keep", primary: true, run: () => keepIt(pv.id) }, { label: "Throw away", run: () => throwIt(pv.id, false) }, { label: "Open", run: () => openCopilot() }], { onClose: () => { notNow = pv.id; } });
  } else if (!pv || copilotOpen()) { notNow = ""; closeHintBar("ai-preview"); if (!pv || copilotOpen()) notNow = ""; }
}

// ------------------------------------------------------------- the chats
async function showList(open) {
  if (listOpen === open) return;
  listOpen = open;
  $("#ai-chats").setAttribute("aria-expanded", String(open));
  $("#ai-list").hidden = !open;
  render();
  if (open) await drawList();
}
let find = "";
async function drawList() {
  const box = $("#ai-list"), d = await op("list"), all = d.chats || [];
  if (!listOpen) return;
  const paint = () => {
    const hits = all.filter((c) => c.title.toLowerCase().includes(find.toLowerCase()));
    const here = hits.filter((c) => c.here), rest = hits.filter((c) => !c.here), name = showNow();
    rows.replaceChildren(...[
      here.length ? h("h3", name ? `In “${name}”` : "In this show") : null, ...here.map((c) => chatRow(c, chat.id, rowTaps)),
      rest.length ? h("h3", "In other shows") : null, ...rest.map((c) => h("div.ai-chat-far", chatRow(c, chat.id, rowTaps), h("small", c.show || "A show with no name yet"))),
      hits.length ? null : h("p.ai-note", all.length ? "No chat with that name." : "Nothing here yet. What you ask is kept with the show.")].filter(Boolean));
  };
  const rows = h("div.ai-rows");
  const q = h("input.input", { type: "search", placeholder: "Find a chat", "aria-label": "Find a chat", value: find, oninput: () => { find = q.value; paint(); } });
  box.replaceChildren(...(all.length > 7 ? [q, rows] : [rows]));
  if (all.length <= 7) find = "";
  paint();
}
const rowTaps = {
  open: (c) => openChat(c.id),
  more: (e, c) => menu(e.currentTarget, [
    { label: "Rename…", icon: "pen", run: async () => {
      const t = await promptBox("Rename the chat", "Name", c.title, { ok: "Rename" });
      if (t && (await ask({ chats: "rename", session: c.id, title: t })).ok) { if (c.id === chat.id) await load(); drawList(); }
    } },
    { label: "Delete", icon: "clear", danger: true, run: async () => {
      const r = await ask({ chats: "delete", session: c.id }).catch((x) => ({ error: x.message }));
      if (!r.ok) { toast(r.error || "It couldn't be deleted", "bad"); return; }
      if (c.id === chat.id) { chat = fresh(); drawn.clear(); $("#ai-log").replaceChildren(); render(); }
      drawList();
      toast(`“${c.title}” deleted`, "", 6000, { label: "Undo", run: async () => { await ask({ chats: "restore", session: c.id }); if (listOpen) drawList(); else render(); } });
    } }]),
};

// ------------------------------------------------- nothing said yet
// What it can do for this desk as it is now (no lights yet: add some; no
// room: draw it; no show: design one...), and the chats to go on with.
let sugKey = "";
async function renderSuggest() {
  const box = $("#ai-suggest");
  if (box.hidden) return;
  const s = state.snap || {}, ai = assistantOn();
  const lights = (s.patch || []).length, movers = (s.patch || []).some((x) => (x.map || []).includes("pan"));
  const zones = ((s.venue || {}).zones || []).length;
  const shows = (s.playbacks || []).some((p) => (p.stack || []).length) || ((s.quick || {}).buttons || []).length > 12;
  const key = JSON.stringify([ai, !!lights, movers, !!zones, shows, showNow(), (s.ai || {}).rev]);
  if (key === sugKey && box.firstChild) return;                       // (its pictures stay)
  sugKey = key;
  const d = await op("list"), before = (d.chats || []).filter((c) => c.here).slice(0, 3);
  // looks, each as a picture of this rig: [what is asked, what its picture shows]
  const looks = !lights ? [] : ai ? [["Warm and calm for the speeches", "everything warm white at 60%"], ["The drop needs to hit harder", "chase red and white fast across the rig"],
    ["Slow purple movement on the dance floor", movers ? "movers circle slowly in purple" : "breathe in purple across the rig"], ["Rainbow across the rig", "rainbow across the rig"]]
    : [["Everything warm white at 60%"], ["Chase red and white across the rig"], [movers ? "Movers circle slowly in blue" : "Pars breathe in blue"], ["Rainbow across the rig"]];
  const jobs = [];
  if (!lights) jobs.push(["bulb", "Hang the lights", ai ? "Add 4 moving heads and 8 LED PARs on the truss" : "Add 8 LED PARs"]);
  if (ai && !lights) jobs.push(["camera", "Set up my rig from a photo", null]);
  if (ai && lights) jobs.push(["spark", shows ? "Another show like this one" : "Build a whole show", shows ? "Christmas, programmed the same way as this show" : "Design me a show: "]);
  if (ai && lights && shows) jobs.push(["update", "Change one part, in three versions", "Give me three versions of the drop: "]);
  if (ai && lights && !zones) jobs.push(["cube", "Draw the room", "Draw the dance floor, the VIP, the bar and the DJ booth"]);
  if (ai) jobs.push(["file", "Make a light from its manual", null]);
  if (!ai && lights) jobs.push(["button", "Make 8 colour buttons", "Make 8 colour buttons"]);
  if (ai && lights) jobs.push(["check", "Check the show before doors", "Check the show before doors"]);
  else jobs.push(["help", "How do I record a cue?", "How do I record a cue?"], ["help", "How do I match the lights to the real room?", "How do I match the lights to the real room?"]);
  const row = ([ic, t, words]) => h("button.ai-ask", { type: "button", onclick: () => (words === null ? $("#ai-photo").click() : write(words)) }, icon(ic), h("span", t));
  if (key !== sugKey) return;
  box.replaceChildren(...[
    h("div.ai-can", h("h3", ai ? "What are we doing tonight?" : "What should the lights do?"),
      h("p", ai ? "Ask for a look, or give it a whole job. You see it in the 3D first, and keep it or throw it away."
        : "Say it in a few plain words. You see it in the 3D first, and keep it or throw it away.")),
    before.length ? h("div.ai-before", h("h4", "Go on with"), ...before.map((c) => chatRow(c, "", { open: rowTaps.open }))) : null,
    looks.length ? h("div.ai-looks", ...looks.map(([t, pic]) => h("button.ai-look", { type: "button", onclick: () => write(t) }, rigThumb({ ask: pic || t }), h("span", t)))) : null,
    h("div.ai-asks", ...jobs.map(row),
      ai ? null : h("button.ai-ask.set", { type: "button", onclick: () => import("./settings.js").then((m) => m.openSettingsAt("ai")) },
        icon("talk"), h("span", "Set up an AI: it designs whole shows, reads a manual or a photo of your rig, and talks with you…")))].filter(Boolean));
}

// --------------------------------------------------------- which AI answers
function showAi() {
  const st = state.status || {}, ai = st.ai || {}, mode = { online: "Online", local: "On this computer", auto: "Both" }[ai.mode] || "", yes = assistantOn();
  $("#ai-status").replaceChildren(h("span.lamp" + (yes ? ".go" : "")), h("span", yes ? mode || st.model : "No AI: short requests only"), icon("caret"));
  $("#ai-status").title = yes ? `Which AI answers: ${st.model || ""}` : "Which AI answers";
  const mic = $("#ai-mic");
  mic.hidden = !yes && !(window.SpeechRecognition || window.webkitSpeechRecognition);
  mic.title = yes ? "Tap to talk with it out loud, or hold it to say one thing" : "Hold it and say what you want";
}

// ------------------------------------------------------------- out loud
async function startTalk() {
  if (stopTalk) { endTalk(); return; }
  const bar = $("#ai-talking"), says = h("b", "Connecting…");
  bar.replaceChildren(h("i.ai-pulse"), h("div.grow", says, h("small", "What you ask out loud happens at once, on the lights")), h("button.btn", { type: "button", onclick: endTalk }, "End"));
  bar.hidden = false;
  $("#ai-mic").classList.add("on");
  let n = 0;
  const line = (k, text, steps = []) => { if (!text && !steps.length) return; talk.push({ id: `t${Date.now()}.${n++}`, k, text, steps }); justSaid = text; render(); };
  stopTalk = () => {};
  try {
    const m = await import("./voicelive.js");
    stopTalk = await m.startLive({
      state: (t) => { if (t) says.textContent = t; }, heard: (t) => line("you", t), said: (t) => line("ai", t), did: (x) => line("ai", x.text || "", x.steps),
      error: (t) => { toast(`The talk stopped: ${t}`, "bad", 6000); endTalk(); },
    });
  } catch (e) { toast(`Couldn't start talking: ${e.message}. Hold the microphone to say one thing instead.`, "bad", 7000); endTalk(); }
}
function endTalk() {
  const stop = stopTalk;
  stopTalk = null;
  if (stop) stop();
  $("#ai-talking").hidden = true;
  $("#ai-mic").classList.remove("on");
}

// ------------------------------------------------------------ from elsewhere
/** A picture sent with a request (a room or a look from a photo).  False when
 *  no AI is set up, "blind" when it can't see pictures. */
export async function askWithPhoto(file, text) {
  if (!assistantOn()) return false;
  if (!aiSees()) return "blind";
  openCopilot();
  if (chat.items.length && !isBusy()) newChat(false);
  await give(file);
  send(text);
  return true;
}

export function askCopilot(text) { openCopilot(); send(text); }

/** Open it; `words` go in the box, for you to finish. */
export function openCopilot(words = "") {
  $("#copilot").classList.remove("hidden");
  settle();
  window.dispatchEvent(new Event("resize"));
  $("#ai-btn").classList.add("on");
  render();
  if (words && typeof words === "string") write(words);
  else setTimeout(() => { if (copilotOpen() && !listOpen) $("#ai-text").focus(); }, 20);
}

/** A column of its own beside the page (shell.css) - or, with the big touch
 *  controls on a small screen, over it: the page keeps its room. */
function settle() {
  const open = copilotOpen(), over = open && document.body.classList.contains("gig") && innerWidth < 1800;
  document.body.classList.toggle("cop-open", open && !over);
  document.body.classList.toggle("cop-over", over);
}

function shut() {
  $("#copilot").classList.add("hidden");
  settle();
  window.dispatchEvent(new Event("resize"));
  $("#ai-btn").classList.remove("on");
  renderPreview();
}
/** Esc: the list of chats first, then the Copilot. */
export function closeCopilot() { if (listOpen) showList(false); else shut(); }

export const copilotOpen = () => !$("#copilot").classList.contains("hidden");

// its left edge sizes it (kept on this computer); double-click: back to normal
function wireCopilotWidth() {
  const box = $("#copilot");
  window.addEventListener("resize", settle);
  new MutationObserver(settle).observe(document.body, { attributes: true, attributeFilter: ["class"] });
  const keep = (w) => { try { if (w) localStorage.setItem("haze.copilotW", String(w)); else localStorage.removeItem("haze.copilotW"); } catch (e) { /* private window */ } };
  // (on the page, so the work area's grid gives its column the same width)
  const root = document.documentElement.style;
  const set = (w) => { if (w) root.setProperty("--copilot-w", `${w}px`); else root.removeProperty("--copilot-w"); };
  try { set(+localStorage.getItem("haze.copilotW") || 0); } catch (e) { /* private window */ }
  const grip = h("div.copilot-grip", { title: "Drag to make the Copilot wider or narrower (double-click: back to normal)" });
  box.append(grip);
  let x0 = 0, w0 = 0, on = false;
  grip.addEventListener("pointerdown", (e) => { on = true; x0 = e.clientX; w0 = box.getBoundingClientRect().width; grip.setPointerCapture(e.pointerId); grip.classList.add("on"); });
  grip.addEventListener("pointermove", (e) => { if (on) set(Math.round(Math.max(340, Math.min(window.innerWidth * 0.5, w0 + (x0 - e.clientX))))); });
  const end = () => { if (!on) return; on = false; grip.classList.remove("on"); keep(Math.round(box.getBoundingClientRect().width)); };
  grip.addEventListener("pointerup", end);
  grip.addEventListener("pointercancel", end);
  grip.addEventListener("dblclick", () => { set(0); keep(0); });
}


export function initCopilot() {
  wireCopilotWidth();
  $("#ai-btn").addEventListener("click", () => (copilotOpen() ? shut() : openCopilot()));
  $("#copilot-close").addEventListener("click", shut);
  $("#ai-chats").append(icon("caret"));
  $("#ai-chats").addEventListener("click", () => showList(!listOpen));
  $("#ai-new").append(icon("newchat"));
  $("#ai-new").addEventListener("click", () => newChat());
  $("#ai-attach").append(icon("clip"));
  $("#ai-mic").append(icon("mic"));
  const box = $("#ai-text");
  $("#ai-form").addEventListener("submit", (e) => {
    e.preventDefault();
    const text = box.value.trim();
    if (!text && !given && isBusy()) { say("Stopping"); ask({ stop: true, session: chat.id }).catch(() => {}); return; }
    if (!text && !given) return;
    box.value = "";
    grow();
    send(text);
  });
  box.addEventListener("input", grow);
  box.addEventListener("focus", renderBox);
  box.addEventListener("keydown", (e) => {
    if (e.key === "Enter" && !e.shiftKey && !e.isComposing) { e.preventDefault(); if (box.value.trim() || given) $("#ai-form").requestSubmit(); }
  });
  // a photo or a PDF: picked, pasted, or dropped anywhere on the Copilot
  $("#ai-attach").addEventListener("click", () => $("#ai-photo").click());
  $("#ai-photo").addEventListener("change", (e) => { const f = e.target.files[0]; e.target.value = ""; if (f) give(f); });
  const fileOf = (list) => [...(list || [])].find((f) => isPhoto(f) || f.type === "application/pdf" || /\.(pdf|txt)$/i.test(f.name));
  box.addEventListener("paste", (e) => { const f = fileOf(e.clipboardData && e.clipboardData.files); if (f) { e.preventDefault(); give(f); } });
  const panel = $("#copilot");
  panel.addEventListener("dragover", (e) => { if ([...e.dataTransfer.types].includes("Files")) { e.preventDefault(); panel.classList.add("dropping"); } });
  panel.addEventListener("dragleave", (e) => { if (!panel.contains(e.relatedTarget)) panel.classList.remove("dropping"); });
  panel.addEventListener("drop", (e) => { panel.classList.remove("dropping"); if (!e.dataTransfer.files.length) return; e.preventDefault(); const f = fileOf(e.dataTransfer.files); if (f) give(f); else toast("It takes a photo, a PDF or a text file", "bad"); });
  // one microphone: held, one thing said and done; tapped, a talk back and forth
  import("./voice.js").then((m) => m.wireMic($("#ai-mic"), (text) => send(text), {
    tap: () => (assistantOn() && ((state.status.ai || {}).mode !== "local") ? startTalk : stopTalk ? endTalk : null),
    hearing: (on2) => { hearing = on2; renderBox(); } }));
  $("#ai-more").addEventListener("click", (e) => menu(e.currentTarget, [
    { label: "Let it run the lights…", icon: "itself", hint: "it changes them live with the music; touch the desk to take over", disabled: !assistantOn(),
      run: () => { if (!((state.lite || {}).autopilot || {}).on) run("autopilot", { by: "ai" }, { silentError: true }); import("./autopilot.js").then((m) => m.openAutopilot()); } },
    { label: "DJ requests…", icon: "phone", hint: "a link for the DJ or the host to ask for things from their phone", disabled: !assistantOn(), run: () => import("./djreq.js").then((m) => m.openRequestsLink()) },
    "-",
    { label: "What it has learned…", icon: "book", hint: "how you like things: tell it, change it or take it away", run: () => import("./ailearning.js").then((m) => m.openLearning()) },
    { label: seesView() ? "Stop showing it the 3D view" : "Show it the 3D view", icon: "eye", hint: seesView() ? "each message takes a small picture of it along" : "it answers better when it sees what you see", disabled: !assistantOn() || !aiSees(),
      run: () => { try { localStorage.setItem("haze.ai.view", seesView() ? "off" : "on"); } catch (x) { /* a private window */ } } },
    { label: "AI settings…", icon: "setup", run: () => import("./settings.js").then((m) => m.openSettingsAt("ai")) },
  ]));
  // Online / On this computer / Both
  $("#ai-status").addEventListener("click", (e) => {
    const cur = (state.status && state.status.ai && state.status.ai.mode) || "";
    menu(e.currentTarget, [
      ...aiModes.map(([k, label, hint]) => ({ label, hint, icon: k === cur ? "check" : "blank", run: async () => {
        const d = await setAiMode(k);
        if (d && state.status) { state.status.ai = d; state.status.llm_configured = d.available; showAi(); render(); }
      } })),
      "-",
      { label: "AI settings…", icon: "setup", run: () => import("./settings.js").then((m) => m.openSettingsAt("ai")) },
    ]);
  });
  // the desk's news: an answer from another screen, a preview kept or undone, another show
  let hadAi = null, show = null, sayingFor = "";
  on("snapshot", async () => {
    if (hadAi !== assistantOn()) { hadAi = assistantOn(); showAi(); renderBox(); }
    const rev = ((state.snap || {}).ai || {}).rev, now = showNow();
    if (show === null) { show = now; seenRev = rev; await pickUp(); return; }
    if (show !== now) {
      show = now;
      const d = chat.items.length ? await ask({ chats: "chat", session: chat.id }).catch(() => null) : null;
      if (d && d.ok && d.show === now) take(d);              // (the show got its name: its chat went with it)
      else if (!isBusy()) { newChat(false); }
      seenRev = rev;
      render();
      return;
    }
    renderPreview();
    if (rev !== seenRev && !mine.has(chat.id) && sayingFor !== chat.id) {
      seenRev = rev;
      sayingFor = chat.id;
      if (chat.items.length) await load(chat.id);
      else renderSuggest();
      if (listOpen) drawList();
      sayingFor = "";
    } else if (copilotOpen() && !chat.items.length) renderSuggest();
  });
  showAi();
  grow();
}
