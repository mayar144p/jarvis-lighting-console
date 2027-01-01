// Runs by itself: everything that plays with no hand on the desk, on one
// page - the autopilot (a cue list's looks, or the AI), a show for each song
// and the clock - with what runs now on top and one Stop for all of it.
import { run } from "../core/actions.js";
import { state, on } from "../core/store.js";
import { $, h, menu } from "../core/ui.js";
import { autopilotCard, ap, TIER } from "./autopilot.js";
import { songsCard, songNow } from "../music/songs.js";
import { clockCard, nextText } from "./schedule.js";

const by = () => (state.lite && state.lite.by_itself) || (state.snap && state.snap.by_itself) || { on: [], stopped: [] };
const NAMES = { autopilot: "the autopilot", ai: "the AI", songs: "the songs", clock: "the clock" };
const listed = (ks) => ks.map((k) => NAMES[k]).join(", ").replace(/, ([^,]*)$/, " and $1");
/** The one Stop: the autopilot, the AI, the songs and the clock; the lights stay as they are. */
export const stopAll = () => run("by_itself", { state: false }, { toast: true });
const again = () => run("by_itself", { state: true }, { toast: true });

let page = null;
/** Open the page, on one of its parts: "autopilot", "songs" or "clock". */
export async function openAuto(part) {
  const m = await import("../shell/workspaces.js");
  m.usePage("auto");
  const card = part && document.getElementById("ra-" + part);
  if (!card) return;
  card.scrollIntoView({ block: "nearest" });
  card.classList.add("found");
  setTimeout(() => card.classList.remove("found"), 1200);
}

export function paintAuto(box) {
  if (page && page.el.isConnected) { page.draw(); return; }
  const parts = [autopilotCard(), songsCard(), clockCard()];
  const now = h("div.ra-now", { "aria-live": "off" });
  const stop = h("button.btn.ra-stop", { type: "button" });
  let key = "";
  const draw = () => {
    const b = by();
    const rows = nowRows(b);
    const k = JSON.stringify([rows.map((r) => [r.k, r.big, r.small, r.bars, r.left, r.keys.map(([l]) => l)]), b]);
    if (k !== key) {
      key = k;
      now.replaceChildren(...(rows.length ? rows.map(nowRow) : [h("div.ra-row1.idle", h("i.lamp"),
        h("div.ra-text", h("b", "Nothing runs by itself: you have the lights"),
          h("small", b.stopped.length ? `You stopped ${listed(b.stopped)}.` : "Start one of these, or all of them: a song plays when the DJ plays it, the autopilot fills in between.")))]));
      const any = b.on.length > 0;
      stop.hidden = !any && !b.stopped.length;
      stop.textContent = any ? "Stop everything" : "Start again";
      stop.title = any ? `Stops ${listed(b.on)}. The lights stay as they are.` : `Starts ${listed(b.stopped)} again`;
      stop.classList.toggle("hot", any);
      stop.onclick = any ? stopAll : again;
    }
    for (const p of parts) p.draw();
  };
  page = { draw, el: h("div.ra",
    h("header.ra-head", h("h2.page-title", "Runs by itself"), h("p", "What plays with no hand on the desk."), stop),
    now,
    h("div.ra-cards", parts[0].el, h("div.ra-side", parts[1].el, parts[2].el))) };
  box.replaceChildren(page.el);
  draw();
}

// what runs now, a line each: what it is, what it does, how long to the next
function nowRows(b) {
  const rows = [], a = ap(), ai = (state.lite && state.lite.ai_operator) || {};
  const next = () => run("autopilot_next", {}, { toast: true });
  if (b.on.includes("ai")) {
    rows.push({ k: "The AI", big: ai.busy ? "Thinking about the next change…" : ai.last || "Listening", bars: a.bars, left: a.bars_left,
      small: "Touch the desk and the lights are yours", keys: [["Change it now", next], ["I've got it", () => run("autopilot", { state: false }, { toast: true })]] });
  } else if (b.on.includes("autopilot")) {
    const l = a.last;
    rows.push({ k: "Autopilot", big: l ? l.name : "Waiting for the next phrase", bars: a.bars, left: a.bars_left,
      small: [l ? `a ${TIER[l.tier] || l.tier} look` : "", a.room ? `the room is ${TIER[a.room]}` : ""].filter(Boolean).join(" · "),
      keys: [["Next look", next], ["Biggest look", () => run("autopilot_next", { biggest: true }, { toast: true })]] });
  }
  if (b.on.includes("songs")) { const [big, small] = songNow(); rows.push({ k: "Songs", big, small, keys: [] }); }
  if (b.on.includes("clock")) { const [big, small] = nextText(); rows.push({ k: "The clock", big, small, keys: [] }); }
  return rows;
}
const nowRow = (r) => h("div.ra-row1", h("i.lamp.go"), h("span.ra-k", r.k),
  h("div.ra-text", h("b", r.big), r.small ? h("small", r.small) : null),
  r.bars && r.left !== undefined ? h("div.ra-bars", { title: `A change every ${r.bars} bars` },
    h("div", ...Array.from({ length: r.bars }, (_, i) => h("i" + (i < r.bars - r.left ? ".on" : "")))),
    h("small", r.left ? `next in ${r.left} bar${r.left === 1 ? "" : "s"}` : "now")) : null,
  ...r.keys.map(([label, fn]) => h("button.btn", { type: "button", onclick: fn }, label)));

// -- the bar at the top: something plays by itself, whatever page you are on
function paintPill() {
  const el = $("#op-pill");
  if (!el) return;
  const b = by(), run1 = b.on.filter((k) => k !== "clock"), ai = (state.lite && state.lite.ai_operator) || {};
  el.hidden = !run1.length;
  el.textContent = run1.includes("ai") ? (ai.busy ? "The AI is thinking…" : "The AI has the lights")
    : run1.includes("autopilot") ? "Autopilot" : "Songs follow the DJ";
  el.title = "The lights change by themselves. Click to stop it.";
}
export function initRunsBy() {
  on("lite", () => { paintPill(); if (page && page.el.isConnected) page.draw(); });
  on("snapshot", () => { paintPill(); if (page && page.el.isConnected) page.draw(); });
  const pill = $("#op-pill");
  if (pill) pill.addEventListener("click", () => menu(pill, [
    { icon: "stop", label: "Stop: I've got the lights", hint: `stops ${listed(by().on)}; the lights stay as they are`, run: stopAll },
    { icon: "itself", label: "Open Runs by itself", run: () => openAuto() },
  ]));
}
