// A new desk's first minute: a welcome with the demo
// show (lights moving in seconds), a show template (a room, real lights,
// groups, palettes, buttons and cues - the show starts 80 % done) or an
// empty show; New show… under the show's name; and a short tour of the desk.
import { state, on } from "../core/store.js";
import { run } from "../core/actions.js";
import { $, h, modal, toast } from "../core/ui.js";

const SEEN = "haze.welcomed";
const seen = () => { try { return localStorage.getItem(SEEN) === "1"; } catch { return true; } };
const markSeen = () => { try { localStorage.setItem(SEEN, "1"); } catch { /* private window */ } };

async function templates() {
  const r = await run("show_templates", {}, { silentError: true });
  return (r && r.templates) || [];
}

async function startFrom(id, demo = false) {
  toast(demo ? "Opening the demo…" : "Building the show…", "", 1800);
  const r = await run("show_template", { name: id, demo });
  if (!r.ok) return false;
  toast(`${r.summary}${demo ? " - playing" : ""}. One Undo brings back what was there.`, "ok", 5000);
  return true;
}

// each with a photograph of its own room and rig (tools/roompics.mjs takes them)
const show = (id) => h("img", { src: `/img/rooms/show-${id}.webp`, alt: "", width: 480, height: 300, draggable: false });
function cards(list, pick) {
  return h("div.tpl-grid", ...list.map((t) => h("button.tpl-card", { type: "button", onclick: () => pick(t.id) },
    show(t.id), h("div", h("b", t.label), h("small", `${t.lights} lights in a ${t.venue.replace("_", " ")}`), h("p", t.blurb)))));
}

/** The show's name -> New show…: a template, or empty. */
export async function openNewShow() {
  const list = await templates();
  const patched = ((state.snap && state.snap.patch) || []).length;
  let close = null;
  const pick = async (id) => { close(); await startFrom(id); };
  close = modal({
    title: "New show", wide: true,
    body: h("div.tpl",
      h("p.muted.small", patched ? "Takes the place of the show that is open. Save that first to keep it; one Undo also brings it back." : "The room, the lights, colours, buttons and cues, ready to change."),
      cards(list, pick)),
    foot: [h("button.btn", { onclick: async () => { close(); const r = await run("show_new", {}); if (r.ok) toast("An empty show", "ok"); } }, "Empty show"),
      h("span.grow"), h("button.btn", { onclick: () => close() }, "Cancel")],
  });
}

/** The first time a desk opens with nothing patched. */
function welcome() {
  markSeen();
  let close = null;
  const go = async (fn) => { close(); await fn(); offerTour(); };
  templates().then((list) => {
    close = modal({
      title: "Welcome to Haze", wide: true,
      body: h("div.tpl",
        h("button.tpl-hero", { type: "button", onclick: () => go(() => startFrom("club", true)) }, show("club"),
          h("span", h("b", "▶ Show me the demo"), h("small", "A club night, programmed and playing in the 3D. Nothing leaves this computer."))),
        h("h3", "Or start from one of these"),
        cards(list, (id) => go(() => startFrom(id))),
        h("p.muted.small", "Each is a normal show: change, add or delete anything.")),
      foot: [h("button.btn", { onclick: () => { close(); offerTour(); } }, "Start empty"), h("span.grow"),
        h("button.btn.ghost", { onclick: () => { close(); startTour(); } }, "Take the tour first")],
    });
  });
}

function offerTour() {
  try { if (localStorage.getItem("haze.toured") === "1") return; } catch { return; }
  toast("New here? A minute shows you round.", "", 9000, { label: "Take the tour", run: () => startTour() });
}

// ---------------------------------------------------------------- the tours
// one per job: what is on screen in Set up, on the Program page and in Play
const NAV = ["#nav", "The pages", "Set up gets the rig ready, Build makes the show, Play runs it. Each page is one press away."];
const HAZE = ["#haze-btn", "HAZE", "Your phone as a remote, the settings, and help: this tour is there too."];
const OUTPUT = ["#output", "Output", "Blind means nothing reaches the real lights. Go live… when the rig is connected. It stands here on every page."];
const SETUP_STEPS = [
  NAV,
  [".ck-next", "The next step", "What to do now. The checklist keeps itself up to date: come back any time."],
  [".ck-groups", "Before the show", "Everything there is to do - the lights, the room, the connections, the show, the day - each with how it stands and its key."],
  [".su-patch", "The patch", "Every light: its number, maker, kind, mode, address and groups, each universe drawn under it. + Add lights finds any light in the library."],
  [".su-insp", "The light picked", "Click a light in the patch: its name, mode and address, and which way it is hung."],
  [".rm-plan", "The room", "From above, with every light on it. Move the lights: drag each to where it hangs."],
  OUTPUT,
  HAZE,
];
const LIVE_STEPS = [
  ["#qb", "Your buttons", "Flashes, colours, moves, effects. The page tabs are above them; a ring in a corner: it works while held. A dot: it stays on."],
  ["#grp-dock", "Group faders", "A fader for each group. The key at their end puts them on every page, at the side or upright, and sets their order and colours."],
  ["#rail", "Output, master, blackout", "What reaches the lights, the grand master, Release all (hold it) and BLACKOUT: here on every page."],
  ["#nav", "Back to building", "Program to change looks and record cues, Buttons to set the buttons up."],
];
const STEPS = [
  NAV,
  ["#fixtures-panel", "Groups and lights", "Your groups at the top, every light below. Click to select; hold a group to flash it."],
  ["#programmer", "Programmer", "Level, colour, position, beam and effects for the selected lights. Save… keeps them as a button or a cue."],
  ["#playbacks", "Also show", "The buttons, the cue lists, the timeline or the group faders under the programmer, when you want them."],
  OUTPUT,
  ["#rail", "Master", "The grand master, Release all and BLACKOUT: in the same place on every page."],
  ["#show-btn", "Shows", "Open, save and start shows here. New show… has the templates; plots and other computers are under Bring in, send out."],
  HAZE,
  ["#palette-btn", "Ask or find", "Type what you want: a colour, a look, a light, a setting - or a whole sentence for the Copilot."],
];

/** A short tour of what is on screen (Set up, Build or Play): a
 *  highlight round each part, Next / Back. */
export function startTour(mode = document.body.dataset.mode, wait = 0) {
  if (mode === "setup" && !$("#mode-hub-body").firstChild && wait < 10) { setTimeout(() => startTour(mode, wait + 1), 150); return; }
  try { localStorage.setItem("haze.toured", "1"); localStorage.setItem("haze.toured." + mode, "1"); } catch { /* private */ }
  const list = mode === "setup" ? SETUP_STEPS : mode === "live" ? LIVE_STEPS : STEPS;
  const steps = list.filter(([sel]) => { const el = $(sel); return el && el.getClientRects().length; });
  if (!steps.length) return;
  let i = 0;
  const ring = h("div.tour-ring", { "aria-hidden": "true" });
  const bubble = h("div.tour-bubble", { role: "dialog", "aria-live": "polite" });
  const shade = h("div.tour-shade");
  const end = () => { shade.remove(); ring.remove(); bubble.remove(); removeEventListener("keydown", keys, true); removeEventListener("resize", show); };
  const keys = (e) => {
    if (e.key === "Escape") { e.preventDefault(); e.stopPropagation(); end(); }
    else if (e.key === "ArrowRight" || e.key === "Enter") { e.preventDefault(); e.stopPropagation(); next(1); }
    else if (e.key === "ArrowLeft") { e.preventDefault(); e.stopPropagation(); next(-1); }
  };
  const next = (d) => { i += d; if (i >= steps.length) end(); else { i = Math.max(0, i); show(); } };
  function show() {
    const [sel, title, text] = steps[i];
    const r = $(sel).getBoundingClientRect();
    Object.assign(ring.style, { left: `${r.left - 6}px`, top: `${r.top - 6}px`, width: `${r.width + 12}px`, height: `${r.height + 12}px` });
    bubble.replaceChildren(h("small.muted", `${i + 1} of ${steps.length}`), h("b", title), h("p", text),
      h("div.row-btns", h("button.btn.small.ghost", { onclick: end }, "Skip"), h("span.grow"),
        i ? h("button.btn.small", { onclick: () => next(-1) }, "Back") : null,
        h("button.btn.small.primary", { onclick: () => next(1) }, i === steps.length - 1 ? "Done" : "Next")));
    // beside the part, inside the window
    const bw = 300, bh = bubble.offsetHeight || 150;
    let left = r.right + 14, top = r.top;
    if (left + bw > innerWidth - 8) left = r.left - bw - 14;
    if (left < 8) { left = Math.min(Math.max(8, r.left), innerWidth - bw - 8); top = r.bottom + 14; }
    if (top + bh > innerHeight - 8) top = Math.max(8, r.top - bh - 14);
    Object.assign(bubble.style, { left: `${left}px`, top: `${Math.max(8, Math.min(top, innerHeight - bh - 8))}px`, width: `${bw}px` });
    bubble.querySelector("button.primary").focus();
  }
  document.body.append(shade, ring, bubble);
  addEventListener("keydown", keys, true);
  addEventListener("resize", show);
  show();
}

/** The first time in a mode (after the first visit): offer its tour, once. */
export function offerModeTour(mode) {
  try {
    if (localStorage.getItem("haze.toured") !== "1" || localStorage.getItem("haze.toured." + mode) === "1") return;
    localStorage.setItem("haze.toured." + mode, "1");
  } catch { return; }
  if (navigator.webdriver) return;
  const name = { setup: "Set up", program: "Build", live: "Play" }[mode] || mode;
  toast(`First time in ${name}? A minute shows you round.`, "", 9000, { label: "Take the tour", run: () => startTour() });
}

/** Called once at boot: the welcome on a desk that's new and empty. */
export function initWelcome() {
  const q = new URLSearchParams(location.search);
  // not in another window of the desktop app, and not under the automated
  // screen checks (they start empty every time) unless they ask for it
  if (q.get("window") || (navigator.webdriver && !q.has("welcome")) || (seen() && !q.has("welcome"))) return;
  const off = on("snapshot", () => {
    off && off();
    const s = state.snap || {};
    if (!(s.patch || []).length && !s.show_file) setTimeout(welcome, 400);
    else markSeen();                    // a desk already in use: never
  });
}
