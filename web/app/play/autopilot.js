// The autopilot: the lights change by themselves, a change every phrase on
// the beat clock.  One setting says who picks: a cue list's looks (calmer or
// bigger with the room, the biggest on a drop), or the AI, told in a few
// words what kind of night it is.  Its part of the page Runs by itself.
import { run } from "../core/actions.js";
import { post } from "../core/api.js";
import { state } from "../core/store.js";
import { h } from "../core/ui.js";
import { listName } from "./cuedialogs.js";
import { rigThumb } from "../rig/rigthumb.js";
import { openAuto } from "./runsby.js";

const snap = () => state.snap || {};
export const ap = () => (state.lite && state.lite.autopilot) || snap().autopilot || {};
export const TIER = { low: "calm", mid: "medium", high: "big" };
const WHY = { on: "Started", start: "Start", phrase: "Phrase", drop: "Drop", now: "Now", stop: "Stopped" };

export const openAutopilot = () => openAuto("autopilot");

const seg = (label, list, onpick) => h("div.seg", { role: "group", "aria-label": label },
  ...list.map(([k, t, title]) => h("button", { type: "button", dataset: { k }, title: title || null, onclick: () => onpick(k) }, t)));
const press = (box, k) => box.querySelectorAll("button").forEach((b) => {
  b.classList.toggle("on", b.dataset.k === String(k));
  b.setAttribute("aria-pressed", String(b.dataset.k === String(k)));
});

export function autopilotCard() {
  const toggle = h("button.btn", { type: "button", onclick: () => run("autopilot", { state: !ap().on, brief: brief.value }, { toast: true }) });
  const by = seg("Who picks the looks", [["looks", "Your looks", "The cues of a cue list"], ["ai", "The AI", "It makes one change at a time, to suit the music"]],
    (k) => run("autopilot", { by: k }).then(draw));
  const bars = seg("How often", [4, 8, 16, 32].map((b) => [String(b), String(b)]), (k) => run("autopilot", { bars: +k }).then(draw));

  // your looks: which list, and its looks from calm to big
  const pb = h("select.select", { "aria-label": "Looks from", onchange: () => run("autopilot", { playback: +pb.value }).then(draw) });
  const pool = h("div.ap-pool");
  const follow = h("input", { type: "checkbox", onchange: () => run("autopilot", { follow_sound: follow.checked }) });
  const sound = h("div.ap-sound");
  const looks = h("div.ap-part",
    h("label.field.ap-list", h("span", "Looks from"), pb), pool,
    h("label.check", follow, h("span", "Calm when the room is quiet, big when it is loud")), sound);

  // the AI: what kind of night, and what it did
  const brief = h("textarea.input", { rows: 2, maxlength: 400, "aria-label": "What kind of night",
    placeholder: "e.g. techno, dark and cold; strobes only on the drops; never on the bar",
    onchange: () => run("autopilot", { brief: brief.value }) });
  const log = h("div.ap-log", { "aria-label": "What the AI did" });
  const ai = h("div.ap-part",
    h("label.field", h("span", "What kind of night"), brief),
    h("p.muted.small", "Touch the desk - a cue, a button, a fader, a light - and you have the lights back at once. "
      + "It never arms or fires effects. With no AI set up, the desk plays your buttons by rules of its own."), log);

  const drop = h("input", { type: "checkbox", onchange: () => run("autopilot", { on_drop: drop.checked }) });
  const dropText = h("span");
  const el = h("section.ra-card", { id: "ra-autopilot", "aria-label": "Autopilot" },
    h("header", h("h3", "Autopilot"), h("span.grow"), toggle),
    h("p.ra-what", "A new look every phrase, in time with the music."),
    h("div.ra-row", h("span", "Who picks"), by),
    looks, ai,
    h("div.ra-row", h("span", "A change every"), bars, h("span.muted", "bars")),
    h("label.check", drop, dropText));

  let lists = "", pooled = "", asked = 0, logged = "";
  function draw() {
    const a = ap(), isAi = a.by === "ai";
    toggle.textContent = a.on ? "Stop" : "Start";
    // your looks: with fewer than two there is nothing to go round
    const few = !a.on && !isAi && (snap().autopilot_looks || []).length < 2;
    toggle.classList.toggle("primary", !a.on && !few);
    toggle.disabled = few;
    toggle.title = few ? "It needs at least two looks to go round" : "";
    press(by, a.by || "looks");
    press(bars, a.on ? a.bars : isAi ? Math.max(8, a.bars) : a.bars);
    bars.querySelector('[data-k="4"]').disabled = isAi;       // (the AI needs time to think)
    looks.hidden = isAi;
    ai.hidden = !isAi;
    dropText.textContent = isAi ? "React to a drop straight away" : "On a drop, the biggest look straight away";
    drop.checked = a.on_drop !== false;
    follow.checked = a.follow_sound !== false;
    if (document.activeElement !== brief && a.brief !== undefined) brief.value = a.brief;
    const pbs = snap().playbacks || [];
    const key = JSON.stringify(pbs.map((p) => [p.n, p.name, (p.stack || []).length]));
    if (key !== lists) {
      lists = key;
      pb.replaceChildren(...pbs.map((p) => h("option", { value: p.n }, `${listName(p)} · ${(p.stack || []).length} look${(p.stack || []).length === 1 ? "" : "s"}`)));
    }
    if (document.activeElement !== pb) pb.value = String(a.playback || 1);
    drawPool(a);
    const deaf = a.follow_sound !== false && (a.room === null || a.room === undefined);
    if (sound.dataset.deaf !== String(deaf)) {
      sound.dataset.deaf = String(deaf);
      sound.replaceChildren(...(deaf ? [h("span.muted.small", "The desk can't hear the room: it goes round the list in order. "),
        h("button.link", { type: "button", onclick: () => import("../music/sounddialog.js").then((m) => m.openSoundDialog()) }, "Let it listen…")] : []));
    }
    if (isAi && Date.now() - asked > 1500) { asked = Date.now(); askLog(); }
  }
  // the looks it picks from, calm to big: the one on now is lit, a tap plays one
  function drawPool(a) {
    const list = snap().autopilot_looks || [];
    const pbk = (snap().playbacks || []).find((p) => p.n === (a.playback || 1)) || {};
    const now = pbk.active ? pbk.index + 1 : 0;
    const key = JSON.stringify([list, now, a.playback, a.room]);
    if (key === pooled) return;
    pooled = key;
    if (list.length < 2) {
      pool.replaceChildren(h("div.ap-none", h("b", list.length ? "One look is not enough" : "No looks in this list yet"),
        h("p", "It needs at least two to go round; six or more make a good night. Record them as cues of this list, or choose another list above."),
        h("button.btn", { type: "button", onclick: () => import("../shell/workspaces.js").then((m) => m.usePage("cues")) }, "Open Cues")));
      return;
    }
    pool.replaceChildren(...["low", "mid", "high"].map((t) => h("div.ap-tier" + (a.on && a.room === t ? ".now" : ""),
      h("span", { title: a.room === t ? "How loud the room is now" : null }, TIER[t][0].toUpperCase() + TIER[t].slice(1)),
      h("div.ap-looks", ...list.filter((l) => l.tier === t).map((l) => h("button.ap-look" + (l.cue === now ? ".on" : ""), { type: "button", title: `${l.name}: play it now`,
        onclick: () => run("cue_go", { playback: a.playback || 1, cue: l.cue }, { toast: true }) },
      (pbk.stack || [])[l.cue - 1] ? rigThumb({ cue: pbk.stack[l.cue - 1].n, playback: a.playback || 1 }) : null, h("span", l.name)))))));
  }
  async function askLog() {
    let o = null;
    try { o = (await post("/api/console/assistant", { operator: "status" })).operator; } catch { return; }
    if (!o) return;
    const lines = [...(o.on || !o.stopped ? [] : [["stop", o.stopped === "stopped" ? "By hand." : `${o.stopped[0].toUpperCase()}${o.stopped.slice(1)}.`]]), ...(o.error ? [["stop", o.error]] : []),
      ...(o.log || []).filter((e) => e.why !== "stop").slice(0, 6).map((e) => [e.why, (e.ok ? "" : "✕ ") + e.text])];
    const key = JSON.stringify(lines);
    if (key === logged) return;
    logged = key;
    log.replaceChildren(...lines.map(([why, text]) => h("div", h("span", WHY[why] || why), text)));
  }
  return { el, draw };
}
