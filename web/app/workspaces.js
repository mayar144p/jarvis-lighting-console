// The pages on screen, and the navigation on the left that opens them.
// One frame for every page - the navigation, the page, the output column
// on the right - and each page shows what its job needs (wslayouts.js says
// what).  Where each job was left - its page, the tray under the
// programmer, Play's view - and the side panel's width are kept per
// computer (each operator's own), not in the show.
import { $, $$, h, toast, hintBar, closeHintBar } from "./ui.js";
import { clean, frameFor, jobOf, MIN_W, MAX_W, MODES, PAGE_IDS, PAGE_NAMES } from "./wslayouts.js";
import { renderHub } from "./modehub.js";
import { state, on, emit, outputState } from "./store.js";
import { HAS_3D } from "./view3d.js";

const KEY = "haze.modes";

let saved = clean({});
let applying = false;

function load() {
  try {
    const raw = JSON.parse(localStorage.getItem(KEY) || "null");
    if (raw) { saved = clean(raw); return; }
    // a desk from before the three modes kept "workspaces": the mode it was
    // left in carries over, the rest starts as the desk comes
    const old = JSON.parse(localStorage.getItem("haze.workspaces") || "null");
    const was = old && Array.isArray(old.list) && old.list.find((w) => w && w.id === old.active);
    if (was) saved = clean({ mode: was.mode });
    localStorage.removeItem("haze.workspaces");
  } catch (e) { /* private window or a damaged entry: how the desk comes */ }
}
function store() {
  try { localStorage.setItem(KEY, JSON.stringify(saved)); } catch (e) { /* private window */ }
}

/** The page on screen: its id, its name and the job it belongs to. */
export const activeWorkspace = () => {
  const { page, mode } = frameFor(saved);
  return { id: page, name: PAGE_NAMES[page], mode };
};

const ws = () => $(".workspace");
const px = (name) => parseInt(ws().style.getPropertyValue(name), 10) || 0;

// the screen as it is now, kept for the page in use
function remember() {
  if (applying) return;
  const b = document.body, f = frameFor(saved);
  const sel = $("#prog-tabs button[aria-selected=\"true\"]");
  const next = clean({ ...saved, sideW: px("--side-w"), workW: px("--work-w"), tab: sel ? sel.dataset.tab : saved.tab });
  // (a page that is one thing - Cues, Buttons, Timeline - doesn't change what the tray shows)
  if (f.page === "program" || f.page === "play") next.by[f.mode].bottom = b.dataset.bottom || next.by[f.mode].bottom;
  saved = clean(next);
  store();
}

function paintNav() {
  const f = frameFor(saved);
  for (const nb of $$("#nav [data-page]")) {
    const lit = nb.dataset.page === f.page;
    nb.classList.toggle("on", lit);
    if (lit) nb.setAttribute("aria-current", "page"); else nb.removeAttribute("aria-current");
  }
  const title = $("#dock-title");
  if (title) title.textContent = PAGE_NAMES[f.page];
  const tray = $("#dock-fold");
  if (tray) {
    tray.hidden = f.page !== "program";
    tray.setAttribute("aria-expanded", String(!f.fold));
    tray.title = f.fold ? "Open the tray under the programmer" : "Close the tray: the programmer gets the room";
    tray.classList.toggle("on", !f.fold);
  }
}

function apply() {
  const f = frameFor(saved);
  applying = true;
  try {
    const b = document.body, el = ws();
    b.dataset.mode = f.mode;
    b.dataset.page = f.page;
    b.classList.toggle("ws-nostage", !HAS_3D);
    b.classList.toggle("hub-page", f.hub);
    b.classList.toggle("dock-max", f.max);
    b.classList.toggle("dock-fold", f.fold);
    if (saved.sideW && f.side) el.style.setProperty("--side-w", saved.sideW + "px"); else el.style.removeProperty("--side-w");
    if (saved.workW) el.style.setProperty("--work-w", saved.workW + "px"); else el.style.removeProperty("--work-w");
    const dockTab = f.dock && $(`#pb-mode button[data-mode="${f.bottom}"]`);
    if (dockTab) dockTab.click();
    const tab = saved.tab && f.programmer && $(`#prog-tabs button[data-tab="${saved.tab}"]`);
    if (tab && !tab.hidden && tab.getAttribute("aria-selected") !== "true") tab.click();
  } finally {
    applying = false;
  }
  paintNav();
  renderHub(f.mode, f.page);
  emit("page", f);                                // (the buttons page is set up there, played everywhere else)
  import("./welcome.js").then((m) => m.offerModeTour(f.mode)).catch(() => {});
  window.dispatchEvent(new Event("resize"));      // what is drawn to fit (the 3D, the timeline) fits its new room
}

/** Open a page. */
export function usePage(page) {
  if (!PAGE_IDS.includes(page)) return false;
  const was = frameFor(saved).page;
  remember();                                     // the page we leave keeps how it was
  saved.mode = jobOf(page);
  saved.by[saved.mode].page = page;
  store();
  apply();
  if (page === "play" && was !== "play") playOpened();
  if (page !== "play") { closeHintBar("blind-play"); closeHintBar("lock"); }
  return true;
}

/** Go to a job - Set up, Build or Play - on the page it was left on. */
export function useMode(m) {
  return MODES.includes(m) && usePage(saved.by[m].page);
}

// Play is a screen, Live is the output: on Play with the output still Blind
// (or stopped), a bar says the lights don't see it; once it is live, the
// lock is offered.
function playOpened() {
  if (document.documentElement.dataset.window === "stage") return;
  if (outputState() === "live") { offerLock(); return; }
  hintBar("blind-play", outputState() === "blind" ? "Blind: the real lights don't react yet." : "The output is stopped: the real lights don't react.", [
    { label: "Go live…", primary: true, run: () => import("./topbar.js").then((m) => m.goLive()) },
  ], { kind: "warn" });
}
let wasLive = false;
on("snapshot", () => {
  const live = state.snap ? outputState() === "live" : false;
  if (live && !wasLive && frameFor(saved).page === "play") { closeHintBar("blind-play"); offerLock(); }
  wasLive = live;
});

/** The jobs by their older names and places (the checks and saved
 *  shortcuts use them): "programming" is Build, 1..3 are the jobs in order. */
export function useWorkspace(which) {
  const m = typeof which === "number" ? MODES[which - 1] : which === "programming" ? "program" : which;
  return PAGE_IDS.includes(m) && m !== "program" ? usePage(m) : useMode(m);
}

/** Program: the tray under the programmer closed, or open. */
export function setDockFold(folded) {
  if (frameFor(saved).page !== "program") return;
  remember();
  saved.by.program.tray = !folded;
  store();
  apply();
}

// Into Live with the show still open for editing: offer the lock, once a
// session (a stray drag on a busy night can't move a cue or a light).
// "Don't ask again" is kept on this computer.
let lockAsked = false;
async function offerLock() {
  const s = state.snap || {};
  if (lockAsked || (s.lock || "design") !== "design" || document.documentElement.dataset.window === "stage") return;
  try { if (localStorage.getItem("haze.noLockAsk") === "1") return; } catch (e) { /* private window */ }
  lockAsked = true;
  // (a bar, not a dialog: the show can be played while it asks)
  const lock = (st) => import("./actions.js").then(({ run }) => run("set_lock", { state: st }, { quiet: true }));
  hintBar("lock", "Lock the show for tonight?", [
    { label: "Lock", primary: true, run: () => lock("operate") },
    { label: "Playing only", run: () => lock("locked") },
    { label: "Don't ask again", run: () => { try { localStorage.setItem("haze.noLockAsk", "1"); } catch (e) { /* private window */ } } },
  ], { detail: "A stray tap can't change anything. The lock at the top undoes it." });
}

// Drag a panel's inner edge to make it wider or narrower; double-click
// puts it back.  `sign`: +1 when dragging right widens it (the side panel),
// -1 when dragging left does (the work area beside the 3D).
function wireGrip(panel, cssVar, sign) {
  const grip = h("div.ws-grip", { role: "separator", "aria-orientation": "vertical", title: "Drag to resize - double-click for the normal width" });
  panel.append(grip);
  let x0 = 0, w0 = 0, held = false;
  grip.addEventListener("pointerdown", (e) => {
    e.preventDefault();
    held = true;
    x0 = e.clientX;
    w0 = panel.getBoundingClientRect().width;
    grip.setPointerCapture(e.pointerId);
    grip.classList.add("on");
  });
  grip.addEventListener("pointermove", (e) => {
    if (!held) return;
    const w = Math.max(MIN_W, Math.min(MAX_W, Math.round(w0 + sign * (e.clientX - x0))));
    ws().style.setProperty(cssVar, w + "px");
    window.dispatchEvent(new Event("resize"));
  });
  const end = () => { if (held) { held = false; grip.classList.remove("on"); remember(); } };
  grip.addEventListener("pointerup", end);
  grip.addEventListener("pointercancel", end);
  grip.addEventListener("dblclick", () => {
    ws().style.removeProperty(cssVar);
    remember();
    window.dispatchEvent(new Event("resize"));
  });
}

export function initWorkspaces() {
  const win = document.documentElement.dataset.window;
  if (win) {                                        // a second window keeps its own fixed layout
    // (what is played: Play's own frame, its cue lists over the buttons and
    // the group faders under them)
    if (win === "playbacks") {
      document.body.dataset.page = "play";
      document.body.dataset.mode = "live";
      document.body.classList.add("dock-max");
      if (document.body.dataset.bottom === "groups") $('#pb-mode [data-mode="buttons"]').click();
    }
    return;
  }
  load();
  wireGrip($("#fixtures-panel"), "--side-w", 1);
  if (HAS_3D) wireGrip($("#work"), "--work-w", -1);
  for (const nb of $$("#nav [data-page]")) nb.addEventListener("click", () => usePage(nb.dataset.page));
  const fd = $("#dock-fold");
  if (fd) fd.addEventListener("click", () => setDockFold(!frameFor(saved).fold));
  // a closed tray opens when one of its tabs is picked
  for (const t of $$("#pb-mode button")) t.addEventListener("click", () => { if (!applying && frameFor(saved).fold) setDockFold(false); });
  // a new, empty show starts where it needs to: the checklist (once per visit)
  let checked = false;
  on("snapshot", () => {
    if (checked || !state.snap) return;
    checked = true;
    if (!(state.snap.patch || []).length && saved.mode !== "setup") {
      usePage("check");
      toast("No lights in this show yet: the checklist starts with them");
    }
  });
  // whatever changes the screen is kept for the mode in use
  const later = () => setTimeout(remember, 0);
  for (const sel of ["#pb-mode", "#prog-tabs"]) { const el = $(sel); if (el) el.addEventListener("click", later); }
  apply();
}
