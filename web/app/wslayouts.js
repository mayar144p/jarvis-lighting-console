// The pages' data (workspaces.js has the screen): every page of the desk,
// which job it belongs to, what it puts in the frame, and the check that
// keeps what a computer saved sane.  No screen here, so the selftest loads
// it in node.

export const MIN_W = 220, MAX_W = 620;
// what the tray under the programmer (and Play) can show; "faders" is the
// cue lists with their faders
export const BOTTOMS = ["buttons", "faders", "timeline", "groups"];
export const BOTTOM_NAMES = { buttons: "Buttons", faders: "Cues", timeline: "Timeline", groups: "Group faders" };

// Three jobs, in the order a show is made: get the rig ready, build the
// show, play it.
export const MODES = ["setup", "program", "live"];
export const MODE_NAMES = { setup: "Set up", program: "Build", live: "Play" };   // ("Live" is only the output)

// The pages, each one press away in the navigation on the left:
//   [id, its name, the job it belongs to, what it is for]
export const PAGES = [
  ["check", "Checklist", "setup", "What is still to do before the show, in order"],
  ["lights", "Lights", "setup", "The patch: every light, its mode and its address"],
  ["room", "Room", "setup", "The room from above: where the lights hang, the zones, lining up"],
  ["connect", "Connect", "setup", "Output, DJ gear, controllers, phones, a spare desk"],
  ["program", "Program", "program", "Pick lights and set their level, colour, position, beam and effects"],
  ["cues", "Cues", "program", "The cue lists, and every cue of the one picked"],
  ["buttons", "Buttons", "program", "Set up the button pages you play from"],
  ["timeline", "Timeline", "program", "The show against the music"],
  ["play", "Play", "live", "The show running: your buttons, cue lists and group faders"],
  ["auto", "By itself", "live", "What plays with no hand on the desk: the autopilot, songs, the clock"],
];
export const PAGE_IDS = PAGES.map(([id]) => id);
export const PAGE_NAMES = Object.fromEntries(PAGES.map(([id, name]) => [id, name]));
export const jobOf = (page) => (PAGES.find(([id]) => id === page) || PAGES[4])[2];
// the page a job opens on the first time
const FIRST = { setup: "check", program: "program", live: "play" };
// the Build pages that have the whole work area, and what each shows there
const WHOLE = { cues: "faders", buttons: "buttons", timeline: "timeline" };

const width = (v) => { v = Math.round(+v || 0); return v ? Math.max(MIN_W, Math.min(MAX_W, v)) : 0; };
const bottom = (v) => (BOTTOMS.includes(v) ? v : "buttons");
const pageOf = (v, mode) => (PAGE_IDS.includes(v) && jobOf(v) === mode ? v : FIRST[mode]);

/** What this computer keeps about the screen, every field the right type
 *  (a damaged entry can't break the screen): the job and the page it was
 *  left on, the side panel's width, the programmer's tab, what the tray
 *  under the programmer shows and whether it is open, and Play's view. */
export function clean(raw) {
  const r = raw && typeof raw === "object" ? raw : {};
  const by = r.by && typeof r.by === "object" ? r.by : {};
  const of = (m) => (by[m] && typeof by[m] === "object" ? by[m] : {});
  return {
    mode: MODES.includes(r.mode) ? r.mode : "program",
    sideW: width(r.sideW),
    workW: width(r.workW),
    tab: /^[a-z]{1,20}$/.test(r.tab || "") ? r.tab : "",
    by: {
      setup: { page: pageOf(of("setup").page, "setup") },
      program: { page: pageOf(of("program").page, "program"), bottom: bottom(of("program").bottom), tray: of("program").tray === true },
      live: { page: pageOf(of("live").page, "live"), bottom: bottom(of("live").bottom) },
    },
  };
}

/** What a page puts in the frame (the same frame everywhere: the
 *  navigation, the page, the output column):
 *    side        the lights on the left - only while programming
 *    programmer  the programmer
 *    hub         a page of its own in the work area: Set up's, By itself
 *    now         Play: what plays by itself, above the buttons
 *    dock        buttons / cue lists / timeline / group faders
 *    max         the dock is the page (Cues, Buttons, Timeline, Play)
 *    fold        Program: the tray under the programmer is closed (it
 *                comes closed: the programmer gets the room)
 *    bottom      what the dock shows
 *    edit        the button page is being set up, not played
 *    strip       Play: the group faders under every view
 *    rail        the output column: on every page, always */
export function frameFor(saved, mode, page) {
  const s = clean(saved);
  const m = MODES.includes(mode) ? mode : s.mode;
  const pg = PAGE_IDS.includes(page) && jobOf(page) === m ? page : s.by[m].page;
  const live = pg === "play", hub = m === "setup" || pg === "auto", whole = WHOLE[pg];
  let tab = whole || bottom((s.by[m] || {}).bottom);
  if (live && tab === "groups") tab = "buttons";
  return {
    mode: m, page: pg, side: pg === "program", programmer: pg === "program", hub, now: live,
    dock: !hub, max: live || !!whole, fold: pg === "program" && !s.by.program.tray, bottom: tab,
    edit: pg === "buttons", strip: live, rail: true,
  };
}
