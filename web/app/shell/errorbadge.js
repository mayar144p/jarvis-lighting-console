// A warning badge in the title bar the moment the desk hits a problem: an
// error in the page, a desk error, a request that got no answer.  They used
// to be collected quietly for a bug report and nobody knew until a
// screenshot.  Click: what happened, Report it (attached), or Clear.
import { count, $, h, hintBar, menu, modal } from "../core/ui.js";
import { icon } from "../core/icons.js";
import { act, noteError, recentErrors, clearErrors, onErrors } from "../core/api.js";
import { on } from "../core/store.js";
import { openBugReport } from "./bugreport.js";

// noise that isn't the desk's (the browser's own resize loop, extensions)
const NOISE = /ResizeObserver loop|chrome-extension:|moz-extension:|Script error\.?$/i;

function note(text, where) {
  const t = String(text || "");
  if (!t || NOISE.test(t) || NOISE.test(String(where || ""))) return;
  noteError("page: " + t);
}

function paint() {
  const b = $("#err-btn");
  if (!b) return;
  const n = recentErrors().length;
  b.hidden = !n;
  $("#err-count").textContent = String(n);
  b.title = n ? `${count(n, "problem")} since you looked - click to see what, report it or clear it` : "";
}

// Something the desk found while starting (an autosave it couldn't read, a
// spare desk that took over): said once on screen, not only in the log.
// Its key clears it for every screen.
let noticeShown = "";
const hm = (t) => new Date(t).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });
async function showNotice(n) {
  if (!n || !n.id || noticeShown === n.id) return;
  noticeShown = n.id;
  if (n.id === "carried_on") {                 // (the show runs: a line at the top, nothing in the way)
    hintBar("carried", `Haze stopped at ${hm(n.at * 1000)} and started again ${n.away > 1 ? `${n.away} seconds` : "a second"} later.`, [{ label: "OK", primary: true }],
      { detail: n.text || "", onClose: () => act("notice_seen", {}).catch(() => {}) });
    return;
  }
  const spare = n.id === "standby_took_over", empty = n.id === "autosave_broken";
  let way = null;
  if (spare) {
    // the drawing of Connect -> Spare desk: the main desk out, this one to the lights
    const { wire } = await import("../connect/connectpanes.js"), gone = n.by_hand ? "stop its output" : n.at ? `quiet since ${hm(n.at * 1000)}` : "not heard";
    way = wire(["computer", "The main desk", gone], ["", "", "bad"], ["computer", "This desk", "same cue, same levels"], n.sends === false ? ["output off", "", "bad"] : ["sending", "", "on"], ["bulb", "The lights", n.sends === false ? "" : "carry on"]);
  }
  const close = modal({
    title: n.title || "Good to know", pic: spare ? null : empty ? "warn" : "bulb",
    body: h("div.small-win", way, h("p", n.text || ""), spare ? h("p.ow-word.bad", icon("warn"), n.by_hand ? "If the main desk is still sending, stop its output now: only one of them may send." : "If the main desk comes back, stop its output: only one of them may send.") : null),
    foot: empty ? [h("button.btn", { onclick: () => close() }, "Start empty"), h("span.grow"),
      h("button.btn.primary", { onclick: () => { close(); import("./dialogs.js").then((m) => m.openShowFiles()); } }, "Open a saved show…")]
      : [h("button.btn.primary", { onclick: () => close() }, "OK")],
    onClose: () => act("notice_seen", {}).catch(() => {}),
  });
}

// what a problem means, in words, and the one thing that puts it right.
// The rest is the desk's own trouble: its raw words are for the report.
const FIXES = [
  [/needs the AI|no AI|AI is not set up|no key/i, "The AI isn't set up", "This needs it. It takes a minute, and only once.",
    "Set up the AI", () => import("./settings.js").then((m) => m.openSettingsAt("ai"))],
  [/no answer in \d+ s/i, "The desk didn't answer", "It may have been busy with something long. Try it again.", "", null],
  [/patch some lights|nothing to design/i, "No lights yet", "Add the lights first, then try it again.",
    "Open Lights", () => import("./workspaces.js").then((m) => m.usePage("lights"))],
  [/./, "Something in Haze went wrong", "The lights carry on as they were.", "", null],
];
const fixOf = (x) => FIXES.find(([re]) => re.test(String(x.text || ""))) || FIXES[FIXES.length - 1];

export function explain(x) {
  const [, what, says, doIt, go] = fixOf(x);
  const close = modal({
    title: what, pic: "warn",
    body: h("div.small-win", h("p", says), h("p.quiet", `At ${hm(x.t)}.`),
      h("details.out-more", h("summary.small", "Details for the report"), h("p.err-raw", String(x.text || "")))),
    foot: [
      h("button.btn", { onclick: () => close() }, "Close"), h("span.grow"),
      h("button.btn" + (doIt ? "" : ".primary"), { onclick: () => { close(); openBugReport(); } }, "Report it…"),
      doIt ? h("button.btn.primary", { onclick: () => { close(); go(); } }, doIt) : null,
    ].filter(Boolean),
  });
}

export function initErrorBadge() {
  on("snapshot", (snap) => showNotice(snap && snap.notice));
  window.addEventListener("error", (e) => note(e.message, e.filename));
  window.addEventListener("unhandledrejection", (e) => note((e.reason && e.reason.message) || e.reason));
  onErrors(paint);
  const b = $("#err-btn");
  if (!b) return;
  b.addEventListener("click", () => {
    // the same trouble again is one line: how often, and when last
    const kinds = new Map();
    for (const x of recentErrors()) { const k = fixOf(x)[1], was = kinds.get(k); kinds.delete(k); kinds.set(k, { x, n: was ? was.n + 1 : 1 }); }
    menu(b, [
      ...[...kinds].reverse().map(([k, { x, n }]) => ({ icon: "warn", label: k, hint: `${n > 1 ? `×${n} · ` : ""}${hm(x.t)}`, run: () => explain(x) })),
      "-",
      { icon: "send", label: "Report it…", hint: "all of it goes along", run: () => openBugReport() },
      { icon: "clear", label: "Clear the list", run: () => clearErrors() },
    ]);
  });
  paint();
}
