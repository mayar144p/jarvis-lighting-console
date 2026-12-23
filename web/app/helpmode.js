// Help wherever you are:
//   * What's this?        click anything - its card from the guide
//   * Explain this screen the card for the screen / tab / window you're on
//   * Hints when you look stuck - one line, a one-tap fix, once each
import { state, on } from "./store.js";
import { run } from "./actions.js";
import { toast, hintBar, closeHintBar } from "./ui.js";
import { openGuide } from "./guidecard.js";
import { shortcutsOn } from "./shortcuts.js";

// -- What's this? -------------------------------------------------------------
let picking = false;

function nameOf(el) {
  // a button / tab by its name; else the panel it is in, by its heading
  const ctl = el.closest("button, [role=tab], summary, label, a, .tb-btn");
  const text = (x) => (x ? (x.getAttribute("aria-label") || x.textContent || x.title || "").replace(/\s+/g, " ").trim() : "");
  if (ctl && text(ctl) && text(ctl).length <= 50) return text(ctl);
  const panel = el.closest("[data-title], [aria-label], section, .panel, .modal, .dock, .prog");
  if (panel) {
    const head = panel.querySelector("h2, h3, h4, .panel-title, .modal-title");
    return panel.dataset.title || text(head) || panel.getAttribute("aria-label") || "";
  }
  return el.title || "";
}

export function whatsThis() {
  if (picking) return;
  picking = true;
  document.body.classList.add("whats-this");
  toast("What's this? Click anything to see what it is (Esc to stop)", "", 4000);
  const stop = () => {
    picking = false;
    document.body.classList.remove("whats-this");
    document.removeEventListener("click", pick, true);
    document.removeEventListener("keydown", esc, true);
  };
  const pick = (e) => {
    e.preventDefault();
    e.stopPropagation();
    stop();
    const name = nameOf(e.target).replace(/[▶▾…✓]+/g, "").trim();
    if (!name) { toast("Nothing to explain there - try a button or a panel", "", 3000); return; }
    openGuide(`how do I use ${name}`);
  };
  const esc = (e) => { if (e.key === "Escape") { e.preventDefault(); stop(); } };
  setTimeout(() => {           // (not the click that started it)
    document.addEventListener("click", pick, true);
    document.addEventListener("keydown", esc, true);
  }, 0);
}

// -- Explain this screen: the window open, else the page, else the programmer tab
const TAB_TOPIC = { FX: "Effects", Looks: "Palettes and looks", SFX: "Lasers and special effects", Laser: "Lasers and special effects",
  Position: "point the lights at a spot", Saved: "Palettes and looks", Colour: "colour palettes",
  Dimmer: "cues level", Beam: "gobos beam palettes" };
export function explainScreen() {
  const win = [...document.querySelectorAll(".modal[aria-label]")].pop();
  if (win) return openGuide(`how do I use ${win.getAttribute("aria-label")}`);
  // (each page that is one thing has its own topic in the guide)
  const PAGE = { check: "set up the venue and the lights", lights: "patch the lights", room: "use the Room page", connect: "connect a rig",
    cues: "use cue lists", buttons: "use quick buttons", timeline: "use the timeline", play: "run the show live", auto: "let the show run by itself" };
  const page = document.body.dataset.page;
  if (PAGE[page]) return openGuide(`how do I ${PAGE[page]}`);
  const tab = document.querySelector("#prog-tabs button[aria-selected='true']");
  if (tab) {
    const t = tab.textContent.trim();
    return openGuide(`how do I use ${TAB_TOPIC[t] || t}`);
  }
  return openGuide("how do I use the pages");
}

// -- hints when you look stuck: what's wrong, in one line, and the fix ---------
// Each says itself once (until the situation clears and comes back), and
// never while a window is open.  (Playing while Blind: Play says so itself -
// workspaces.js.)
const said = new Set();
let up = "";                  // the one on screen
let since = {};

const RULES = [
  { id: "blackout", when: (s) => s.blackout && (anyLevel(s) || anyPlaying(s)),
    text: "Blackout is on: nothing lights up until you release it.",
    fix: ["Release blackout", () => run("blackout", { state: 0 }, { toast: true })] },
  { id: "master", when: (s) => Number(s.master) === 0 && (anyLevel(s) || anyPlaying(s)),
    text: "The master is at 0: every light is dark.",
    fix: ["Master to full", () => run("master", { level: 100 }, { toast: true })] },
  { id: "fader", when: (s) => (s.playbacks || []).some((p) => p.active && p.cue && Number(p.level) === 0),
    text: () => { const p = (state.snap.playbacks || []).find((x) => x.active && x.cue && Number(x.level) === 0); return `Cue list ${p.n} is playing ${p.cue.name || "a cue"}, but its fader is down.`; },
    fix: ["Raise it", () => { const p = (state.snap.playbacks || []).find((x) => x.active && x.cue && Number(x.level) === 0); if (p) run("playback_level", { playback: p.n, level: 100 }, { toast: true }); }] },
  { id: "node", when: (s) => !s.dry_run && s.output && s.output.recent_error,
    text: "The lights can't be reached: the network or the node isn't answering.",
    fix: ["Output settings", () => import("./settings.js").then((m) => m.openSettingsAt("output"))] },
];
function anyLevel(s) {
  const vals = (s.programmer && s.programmer.values) || {};
  return Object.values(vals).some((row) => Number(row.dimmer || row.intensity || 0) > 0);
}
function anyPlaying(s) { return (s.playbacks || []).some((p) => p.active && Number(p.level) > 0); }

function check() {
  const s = state.snap;
  if (!s || document.querySelector(".modal")) return;
  const now = Date.now();
  for (const r of RULES) {
    let on = false;
    try { on = !!r.when(s); } catch (e) { on = false; }
    if (!on) { delete since[r.id]; said.delete(r.id); if (up === r.id) clearHint(); continue; }
    since[r.id] = since[r.id] || now;
    // a moment first: a blackout pressed on purpose isn't "stuck"
    if (now - since[r.id] < 6000 || said.has(r.id) || up) continue;
    said.add(r.id);
    showHint(r);
    break;
  }
}

function clearHint() { if (up) closeHintBar("stuck-" + up); up = ""; }

// (the one place notices have: in the title bar - ui.js hintBar)
function showHint(r) {
  const text = typeof r.text === "function" ? r.text() : r.text;
  const [label, fn] = r.fix;
  up = r.id;
  hintBar("stuck-" + r.id, text, [{ label, primary: true, run: fn }], { kind: "warn", onClose: () => { if (up === r.id) up = ""; } });
  setTimeout(() => { if (up === r.id) clearHint(); }, 20000);
}

export function initHints() {
  on("snapshot", check);
  setInterval(check, 2000);
  // Shift+F1: What's this?
  document.addEventListener("keydown", (e) => { if (shortcutsOn() && e.key === "F1" && e.shiftKey) { e.preventDefault(); whatsThis(); } });
}
export const _rules = RULES;          // (tests)
